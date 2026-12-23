//! Pure musical sequencer: compiles a `SongDocument` + its `PatternDocument`s into
//! timed MIDI events for live playback, adaptive stem mixing, pattern auditioning,
//! and multitrack SMF export.

use std::collections::{BTreeMap, HashMap};

use crate::midi::{TimedMidiEvent, TICKS_PER_QUARTER};
use crate::models::{
    ChannelEngine, ChiptunePatch, PatternDocument, PatternNote, SongDocument, TrackDef, TrackEngine,
};

pub const GM_PERCUSSION_CHANNEL: u8 = 9;
const CC_VOLUME: u8 = 7;
const CC_PAN: u8 = 10;
const ARPEGGIO_STEP_TICKS: u32 = 30;

/// Length of one bar in ticks at 480 TPQ.
pub fn bar_ticks(time_sig_num: u8, time_sig_den: u8) -> u32 {
    let num = u32::from(time_sig_num.max(1));
    let den = u32::from(time_sig_den.max(1));
    (u32::from(TICKS_PER_QUARTER) * 4 * num / den).max(120)
}

/// Converts musical ticks at 480 TPQ into microseconds for constant `bpm`.
pub fn ticks_to_us(ticks: u64, bpm: u32) -> u64 {
    let tempo = 60_000_000u128 / u128::from(bpm.clamp(20, 400));
    ((u128::from(ticks) * tempo) / u128::from(TICKS_PER_QUARTER)) as u64
}

/// Total bar count covered by a song's clips and loop region (at least 1 bar).
pub fn song_total_bars(song: &SongDocument, patterns: &BTreeMap<String, PatternDocument>) -> u32 {
    let mut total = song.loop_end_bar.max(song.intro_bars).max(1);
    for track in &song.tracks {
        for clip in &track.clips {
            let pat_bars = patterns
                .get(&clip.pattern_id)
                .map(|p| p.bars.max(1))
                .unwrap_or(1);
            let repeats = clip.repeats.max(1);
            total = total.max(clip.start_bar.saturating_add(pat_bars.saturating_mul(repeats)));
        }
    }
    total
}

/// Loop region in microseconds `(loop_start_us, loop_end_us)`.
pub fn song_loop_range_us(song: &SongDocument) -> (u64, u64) {
    let bt = u64::from(bar_ticks(song.time_sig_num, song.time_sig_den));
    let start_bar = u64::from(song.loop_start_bar.max(song.intro_bars));
    let end_bar = u64::from(song.loop_end_bar.max(song.loop_start_bar.max(song.intro_bars) + 1));
    (
        ticks_to_us(start_bar * bt, song.bpm),
        ticks_to_us(end_bar * bt, song.bpm),
    )
}

/// Assigns deterministic MIDI channels: percussion tracks share GM channel 9,
/// melodic tracks take 0..=8 then 10..=15.
pub fn assign_track_channels(tracks: &[TrackDef]) -> Vec<u8> {
    let mut next_melodic: u8 = 0;
    tracks
        .iter()
        .map(|t| {
            if t.is_percussion {
                GM_PERCUSSION_CHANNEL
            } else {
                if next_melodic == GM_PERCUSSION_CHANNEL {
                    next_melodic = 10;
                }
                let ch = next_melodic.min(15);
                next_melodic = next_melodic.saturating_add(1);
                ch
            }
        })
        .collect()
}

fn track_is_audible(tracks: &[TrackDef], index: usize) -> bool {
    let any_solo = tracks.iter().any(|t| t.solo);
    let t = &tracks[index];
    !t.muted && (!any_solo || t.solo)
}

fn event_priority(bytes: &[u8]) -> u8 {
    match bytes.first().map(|s| s & 0xF0) {
        Some(0x80) => 0,
        Some(0x90) if bytes.get(2) == Some(&0) => 0,
        Some(0x90) => 2,
        _ => 1,
    }
}

fn sort_events(events: &mut [TimedMidiEvent]) {
    events.sort_by_key(|e| (e.time_us, event_priority(&e.bytes)));
}

/// Resolves tie chains (`tie_next`) and arpeggio roll offsets within a pattern.
/// Returns `(start_tick, duration_ticks, key, velocity)`.
fn resolve_pattern_notes(pattern: &PatternDocument) -> Vec<(u32, u32, u8, u8)> {
    let mut by_key_voice: Vec<&PatternNote> = pattern.notes.iter().collect();
    by_key_voice.sort_by_key(|n| (n.tick, n.key, n.voice));

    let mut consumed = vec![false; by_key_voice.len()];
    let mut merged: Vec<(u32, u32, u8, u8, bool)> = Vec::with_capacity(by_key_voice.len());

    // Build lookup map of (tick, key, voice) -> index for tie chaining
    let mut by_start: HashMap<(u32, u8, u8), usize> = HashMap::new();
    for (idx, n) in by_key_voice.iter().enumerate() {
        by_start.insert((n.tick, n.key, n.voice), idx);
    }

    for i in 0..by_key_voice.len() {
        if consumed[i] {
            continue;
        }
        consumed[i] = true;
        let root = by_key_voice[i];
        let mut total_dur = root.duration.max(1);
        let mut cursor = root;
        while cursor.tie_next {
            let next_tick = cursor.tick.saturating_add(cursor.duration);
            if let Some(&next_idx) = by_start.get(&(next_tick, cursor.key, cursor.voice)) {
                if !consumed[next_idx] {
                    consumed[next_idx] = true;
                    let nxt = by_key_voice[next_idx];
                    total_dur = total_dur.saturating_add(nxt.duration.max(1));
                    cursor = nxt;
                    continue;
                }
            }
            break;
        }
        merged.push((
            root.tick,
            total_dur,
            root.key.min(127),
            root.velocity.clamp(1, 127),
            root.arpeggio,
        ));
    }

    // Apply arpeggio roll offsets for simultaneous chords marked with `arpeggio`.
    let mut arp_groups: BTreeMap<u32, Vec<usize>> = BTreeMap::new();
    for (idx, item) in merged.iter().enumerate() {
        if item.4 {
            arp_groups.entry(item.0).or_default().push(idx);
        }
    }

    let mut out: Vec<(u32, u32, u8, u8)> = merged
        .iter()
        .map(|&(t, d, k, v, _)| (t, d, k, v))
        .collect();
    for indices in arp_groups.values() {
        if indices.len() < 2 {
            continue;
        }
        let mut ordered = indices.clone();
        ordered.sort_by_key(|&i| out[i].2);
        for (step, &i) in ordered.iter().enumerate() {
            let offset = (step as u32) * ARPEGGIO_STEP_TICKS;
            let orig_dur = out[i].1;
            if offset < orig_dur {
                out[i].0 = out[i].0.saturating_add(offset);
                out[i].1 = orig_dur - offset;
            }
        }
    }
    out
}

/// Maps each track's assigned MIDI channel to either `Soundfont` or its `ChiptunePatch`.
pub fn build_channel_engines(song: &SongDocument) -> Vec<(u8, ChannelEngine)> {
    let channels = assign_track_channels(&song.tracks);
    song.tracks
        .iter()
        .enumerate()
        .map(|(i, track)| {
            let eng = match track.engine {
                TrackEngine::Chiptune => {
                    ChannelEngine::Chiptune(track.chiptune_patch.clone().unwrap_or_else(ChiptunePatch::default))
                }
                TrackEngine::Soundfont => ChannelEngine::Soundfont,
            };
            (channels[i], eng)
        })
        .collect()
}

/// Computes live per-channel `(channel, volume_cc7, muted)` entries for `AudioEngine::set_channel_mix`.
/// When multiple tracks share a channel (e.g. percussion), the loudest audible value wins.
pub fn build_channel_mix(
    song: &SongDocument,
    scene_volumes: Option<&BTreeMap<String, f32>>,
) -> Vec<(u8, u8, bool)> {
    let channels = assign_track_channels(&song.tracks);
    let mut per_ch: BTreeMap<u8, (u8, bool)> = BTreeMap::new();

    for (i, track) in song.tracks.iter().enumerate() {
        let ch = channels[i];
        let stem_gain = scene_volumes
            .and_then(|m| m.get(&track.stem_id).copied())
            .or_else(|| {
                song.stems
                    .iter()
                    .find(|s| s.id == track.stem_id)
                    .map(|s| s.default_volume)
            })
            .unwrap_or(1.0)
            .clamp(0.0, 1.5);
        let audible = track_is_audible(&song.tracks, i) && stem_gain > 0.001;
        let vol = ((f32::from(track.volume.min(127)) * stem_gain).round() as i32).clamp(0, 127)
            as u8;

        let entry = per_ch.entry(ch).or_insert((0, true));
        if audible {
            entry.0 = entry.0.max(vol);
            entry.1 = false;
        }
    }

    per_ch
        .into_iter()
        .map(|(ch, (vol, muted))| (ch, vol, muted))
        .collect()
}

fn compile_track_events(
    track: &TrackDef,
    channel: u8,
    song: &SongDocument,
    patterns: &BTreeMap<String, PatternDocument>,
    volume_override: Option<u8>,
) -> Vec<TimedMidiEvent> {
    let bt = u64::from(bar_ticks(song.time_sig_num, song.time_sig_den));
    let mut events = Vec::new();
    let pan_cc = (i32::from(track.pan) + 64).clamp(0, 127) as u8;
    let vol_cc = volume_override.unwrap_or(track.volume).min(127);

    if !track.is_percussion {
        events.push(TimedMidiEvent::new(0, vec![0xC0 | channel, track.gm_program.min(127)]));
    }
    events.push(TimedMidiEvent::new(0, vec![0xB0 | channel, CC_VOLUME, vol_cc]));
    events.push(TimedMidiEvent::new(0, vec![0xB0 | channel, CC_PAN, pan_cc]));

    for clip in &track.clips {
        if clip.muted {
            continue;
        }
        let Some(pat) = patterns.get(&clip.pattern_id) else {
            continue;
        };
        let notes = resolve_pattern_notes(pat);
        let pat_len_ticks = u64::from(pat.bars.max(1)) * bt;
        let repeats = clip.repeats.max(1);
        let transpose = if track.is_percussion {
            0
        } else {
            i32::from(clip.transpose)
        };

        for r in 0..repeats {
            let clip_offset_ticks = u64::from(clip.start_bar) * bt + u64::from(r) * pat_len_ticks;
            for &(start, dur, key, vel) in &notes {
                let transposed = i32::from(key) + transpose;
                if !(0..=127).contains(&transposed) {
                    continue;
                }
                let t0 = ticks_to_us(clip_offset_ticks + u64::from(start), song.bpm);
                let t1 = ticks_to_us(
                    clip_offset_ticks + u64::from(start) + u64::from(dur),
                    song.bpm,
                );
                let k = transposed as u8;
                events.push(TimedMidiEvent::new(t0, vec![0x90 | channel, k, vel]));
                events.push(TimedMidiEvent::new(t1.max(t0 + 1000), vec![0x80 | channel, k, 0]));
            }
        }
    }
    events
}

/// Compiles a song into timed MIDI events.
///
/// - When `stem_filter` is `Some(id)`, only tracks belonging to that stem are included
///   (used for phase-locked adaptive stem export).
/// - When `bake_mix` is `true`, muted/non-soloed tracks are omitted and stem/scene gain
///   is baked into each track's CC7 volume.
pub fn build_song_events(
    song: &SongDocument,
    patterns: &BTreeMap<String, PatternDocument>,
    stem_filter: Option<&str>,
    scene_volumes: Option<&BTreeMap<String, f32>>,
    bake_mix: bool,
) -> (Vec<TimedMidiEvent>, u64) {
    let channels = assign_track_channels(&song.tracks);
    let bt = u64::from(bar_ticks(song.time_sig_num, song.time_sig_den));
    let total_bars = u64::from(song_total_bars(song, patterns));
    let duration_us = ticks_to_us(total_bars * bt, song.bpm);

    let mut events = Vec::new();
    for (i, track) in song.tracks.iter().enumerate() {
        if let Some(stem_id) = stem_filter {
            if track.stem_id != stem_id {
                continue;
            }
        }
        let vol_override = if bake_mix {
            if !track_is_audible(&song.tracks, i) {
                continue;
            }
            let stem_gain = if stem_filter.is_some() {
                1.0
            } else {
                scene_volumes
                    .and_then(|m| m.get(&track.stem_id).copied())
                    .or_else(|| {
                        song.stems
                            .iter()
                            .find(|s| s.id == track.stem_id)
                            .map(|s| s.default_volume)
                    })
                    .unwrap_or(1.0)
                    .clamp(0.0, 1.5)
            };
            if stem_gain <= 0.001 {
                continue;
            }
            Some(
                ((f32::from(track.volume.min(127)) * stem_gain).round() as i32).clamp(0, 127)
                    as u8,
            )
        } else {
            None
        };

        events.extend(compile_track_events(
            track,
            channels[i],
            song,
            patterns,
            vol_override,
        ));
    }

    sort_events(&mut events);
    (events, duration_us)
}

/// Compiles a single pattern for audition playback in the Piano Roll / Score / Step Sequencer.
pub fn build_pattern_events(
    pattern: &PatternDocument,
    bpm: u32,
    time_sig_num: u8,
    time_sig_den: u8,
    gm_program: u8,
    is_percussion: bool,
) -> (Vec<TimedMidiEvent>, u64) {
    let ch = if is_percussion {
        GM_PERCUSSION_CHANNEL
    } else {
        0
    };
    let bt = u64::from(bar_ticks(time_sig_num, time_sig_den));
    let total_ticks = u64::from(pattern.bars.max(1)) * bt;
    let duration_us = ticks_to_us(total_ticks, bpm);

    let mut events = Vec::new();
    if !is_percussion {
        events.push(TimedMidiEvent::new(0, vec![0xC0 | ch, gm_program.min(127)]));
    }
    events.push(TimedMidiEvent::new(0, vec![0xB0 | ch, CC_VOLUME, 104]));

    for (start, dur, key, vel) in resolve_pattern_notes(pattern) {
        let t0 = ticks_to_us(u64::from(start), bpm);
        let t1 = ticks_to_us(u64::from(start) + u64::from(dur), bpm);
        events.push(TimedMidiEvent::new(t0, vec![0x90 | ch, key, vel]));
        events.push(TimedMidiEvent::new(t1.max(t0 + 1000), vec![0x80 | ch, key, 0]));
    }
    sort_events(&mut events);
    (events, duration_us)
}

/// Builds named track lists for SMF Format 1 multitrack MIDI export.
pub fn build_multitrack_midi(
    song: &SongDocument,
    patterns: &BTreeMap<String, PatternDocument>,
) -> (Vec<(String, Vec<TimedMidiEvent>)>, u64) {
    let channels = assign_track_channels(&song.tracks);
    let bt = u64::from(bar_ticks(song.time_sig_num, song.time_sig_den));
    let total_bars = u64::from(song_total_bars(song, patterns));
    let end_us = ticks_to_us(total_bars * bt, song.bpm);

    let tracks = song
        .tracks
        .iter()
        .enumerate()
        .map(|(i, track)| {
            let mut evs = compile_track_events(track, channels[i], song, patterns, None);
            sort_events(&mut evs);
            (track.name.clone(), evs)
        })
        .collect();
    (tracks, end_us)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{
        ClipDef, PatternClef, SceneDef, StemDef, TrackEngine, PATTERN_SCHEMA_VERSION,
        SONG_SCHEMA_VERSION,
    };

    fn sample_song_and_patterns() -> (SongDocument, BTreeMap<String, PatternDocument>) {
        let mut exp = BTreeMap::new();
        exp.insert("base".into(), 1.0);
        exp.insert("combat".into(), 0.0);
        let mut com = BTreeMap::new();
        com.insert("base".into(), 1.0);
        com.insert("combat".into(), 1.0);

        let song = SongDocument {
            schema_version: SONG_SCHEMA_VERSION,
            id: "s1".into(),
            slug: "test_song".into(),
            title: "Test".into(),
            bpm: 120,
            time_sig_num: 4,
            time_sig_den: 4,
            key_fifths: 0,
            intro_bars: 0,
            loop_start_bar: 0,
            loop_end_bar: 2,
            export_subpath: "music/test_song".into(),
            stems: vec![
                StemDef {
                    id: "base".into(),
                    name: "Base".into(),
                    color: "#8b5cf6".into(),
                    default_volume: 1.0,
                },
                StemDef {
                    id: "combat".into(),
                    name: "Combat".into(),
                    color: "#22d3ee".into(),
                    default_volume: 0.0,
                },
            ],
            scenes: vec![
                SceneDef {
                    id: "exploration".into(),
                    name: "Exploration".into(),
                    stem_volumes: exp,
                },
                SceneDef {
                    id: "combat".into(),
                    name: "Combat".into(),
                    stem_volumes: com,
                },
            ],
            tracks: vec![
                TrackDef {
                    id: "t1".into(),
                    name: "Piano".into(),
                    stem_id: "base".into(),
                    engine: TrackEngine::Soundfont,
                    gm_program: 0,
                    is_percussion: false,
                    volume: 100,
                    pan: 0,
                    muted: false,
                    solo: false,
                    pattern_ids: vec!["p_tied".into()],
                    clips: vec![ClipDef {
                        id: "c1".into(),
                        pattern_id: "p_tied".into(),
                        start_bar: 0,
                        repeats: 2,
                        transpose: 2,
                        muted: false,
                    }],
                    chiptune_patch: None,
                },
                TrackDef {
                    id: "t2".into(),
                    name: "Drums".into(),
                    stem_id: "combat".into(),
                    engine: TrackEngine::Soundfont,
                    gm_program: 0,
                    is_percussion: true,
                    volume: 95,
                    pan: 0,
                    muted: false,
                    solo: false,
                    pattern_ids: vec!["p_drum".into()],
                    clips: vec![ClipDef {
                        id: "c2".into(),
                        pattern_id: "p_drum".into(),
                        start_bar: 0,
                        repeats: 2,
                        transpose: 5, // ignored for percussion
                        muted: false,
                    }],
                    chiptune_patch: None,
                },
            ],
            updated_at: "2026-01-01T00:00:00Z".into(),
        };

        let mut patterns = BTreeMap::new();
        patterns.insert(
            "p_tied".into(),
            PatternDocument {
                schema_version: PATTERN_SCHEMA_VERSION,
                id: "p_tied".into(),
                name: "Tied".into(),
                bars: 1,
                clef: PatternClef::Treble,
                notes: vec![
                    PatternNote {
                        id: "n1".into(),
                        tick: 0,
                        duration: 480,
                        key: 60,
                        velocity: 90,
                        voice: 0,
                        accidental: None,
                        tie_next: true,
                        arpeggio: false,
                    staff: None,
                    },
                    PatternNote {
                        id: "n2".into(),
                        tick: 480,
                        duration: 480,
                        key: 60,
                        velocity: 90,
                        voice: 0,
                        accidental: None,
                        tie_next: false,
                        arpeggio: false,
                        staff: None,
                    },
                ],
            },
        );
        patterns.insert(
            "p_drum".into(),
            PatternDocument {
                schema_version: PATTERN_SCHEMA_VERSION,
                id: "p_drum".into(),
                name: "Kick".into(),
                bars: 1,
                clef: PatternClef::Percussion,
                notes: vec![PatternNote {
                    id: "d1".into(),
                    tick: 0,
                    duration: 120,
                    key: 36,
                    velocity: 110,
                    voice: 0,
                    accidental: None,
                    tie_next: false,
                    arpeggio: false,
                    staff: None,
                }],
            },
        );
        (song, patterns)
    }

    #[test]
    fn percussion_uses_channel_9_and_ignores_transpose() {
        let (song, patterns) = sample_song_and_patterns();
        let channels = assign_track_channels(&song.tracks);
        assert_eq!(channels, vec![0, 9]);

        let (evs, dur) = build_song_events(&song, &patterns, None, None, false);
        assert_eq!(dur, 4_000_000); // 2 bars at 120 BPM = 4s
        // Tied pair becomes ONE note-on per repeat (2 total on channel 0), transposed +2 -> D4 (62)
        let melodic_ons: Vec<_> = evs
            .iter()
            .filter(|e| e.bytes[0] == 0x90)
            .collect();
        assert_eq!(melodic_ons.len(), 2);
        assert_eq!(melodic_ons[0].bytes[1], 62);
        // Drum note-on stays at kick 36 on channel 9 (0x99)
        let drum_ons: Vec<_> = evs
            .iter()
            .filter(|e| e.bytes[0] == 0x99)
            .collect();
        assert_eq!(drum_ons.len(), 2);
        assert_eq!(drum_ons[0].bytes[1], 36);
    }

    #[test]
    fn stem_filter_and_scene_mix_behave_accurately() {
        let (song, patterns) = sample_song_and_patterns();
        let (base_evs, _) = build_song_events(&song, &patterns, Some("base"), None, true);
        assert!(base_evs.iter().any(|e| e.bytes[0] == 0x90));
        assert!(!base_evs.iter().any(|e| e.bytes[0] == 0x99));

        let combat_mix = build_channel_mix(&song, Some(&song.scenes[1].stem_volumes));
        assert_eq!(combat_mix, vec![(0, 100, false), (9, 95, false)]);

        let explore_mix = build_channel_mix(&song, Some(&song.scenes[0].stem_volumes));
        assert_eq!(explore_mix, vec![(0, 100, false), (9, 0, true)]);
    }
}
