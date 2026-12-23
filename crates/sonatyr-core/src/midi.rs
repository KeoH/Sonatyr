//! Standard MIDI File (SMF) read/write and preview event builders (480 TPQ).

use std::path::Path;

use midly::num::{u15, u24, u28, u4, u7};
use midly::{Format, Header, MetaMessage, MidiMessage, Smf, Timing, TrackEvent, TrackEventKind};

use crate::fs_util::atomic_write;

/// Canonical musical resolution shared with `.sonatyr/` pattern notes.
pub const TICKS_PER_QUARTER: u16 = 480;
const DEFAULT_TEMPO_US_PER_QN: u32 = 500_000;

/// Raw MIDI channel message with absolute timestamp in microseconds.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TimedMidiEvent {
    pub time_us: u64,
    pub bytes: Vec<u8>,
}

impl TimedMidiEvent {
    pub fn new(time_us: u64, bytes: Vec<u8>) -> Self {
        Self { time_us, bytes }
    }
}

fn event_priority(bytes: &[u8]) -> u8 {
    match bytes.first().map(|s| s & 0xF0) {
        Some(0x80) => 0,
        Some(0x90) if bytes.get(2) == Some(&0) => 0,
        Some(0x90) => 2,
        _ => 1,
    }
}

/// Builds a single preview note event sequence on the given channel (9 = GM percussion).
/// Returns `(events, duration_us)`.
pub fn note_preview_events_on_channel(
    key: u8,
    program: u8,
    velocity: u8,
    duration_ms: u64,
    channel: u8,
) -> (Vec<TimedMidiEvent>, u64) {
    let ch = channel & 0x0F;
    let key = key.min(127);
    let program = program.min(127);
    let vel = velocity.clamp(1, 127);
    let dur_ms = duration_ms.max(80);
    let mut events = Vec::with_capacity(3);
    if ch != 9 {
        events.push(TimedMidiEvent::new(0, vec![0xC0 | ch, program]));
    }
    events.push(TimedMidiEvent::new(0, vec![0x90 | ch, key, vel]));
    events.push(TimedMidiEvent::new(dur_ms * 1000, vec![0x80 | ch, key, 0]));
    (events, (dur_ms + 350) * 1000)
}

/// Builds a single preview note event sequence on channel 0. Returns `(events, duration_us)`.
pub fn note_preview_events(
    key: u8,
    program: u8,
    velocity: u8,
    duration_ms: u64,
) -> (Vec<TimedMidiEvent>, u64) {
    note_preview_events_on_channel(key, program, velocity, duration_ms, 0)
}

/// Builds a short ascending arpeggio + chord to audition a GM instrument program on channel 0.
pub fn instrument_preview_events(program: u8) -> (Vec<TimedMidiEvent>, u64) {
    const VELOCITY: u8 = 92;
    let mut events = vec![TimedMidiEvent::new(0, vec![0xC0, program.min(127)])];
    let mut note = |key: u8, start_ms: u64, length_ms: u64| {
        events.push(TimedMidiEvent::new(start_ms * 1000, vec![0x90, key, VELOCITY]));
        events.push(TimedMidiEvent::new(
            (start_ms + length_ms) * 1000,
            vec![0x80, key, 0],
        ));
    };
    for (i, key) in [60u8, 64, 67, 72].into_iter().enumerate() {
        note(key, i as u64 * 240, 230);
    }
    for key in [60u8, 64, 67] {
        note(key, 960, 880);
    }
    events.sort_by_key(|e| (e.time_us, event_priority(&e.bytes)));
    (events, 2_100_000)
}

fn encode_message(channel: u8, message: &MidiMessage) -> Vec<u8> {
    let ch = channel & 0x0F;
    match *message {
        MidiMessage::NoteOff { key, vel } => vec![0x80 | ch, key.as_int(), vel.as_int()],
        MidiMessage::NoteOn { key, vel } => vec![0x90 | ch, key.as_int(), vel.as_int()],
        MidiMessage::Aftertouch { key, vel } => vec![0xA0 | ch, key.as_int(), vel.as_int()],
        MidiMessage::Controller { controller, value } => {
            vec![0xB0 | ch, controller.as_int(), value.as_int()]
        }
        MidiMessage::ProgramChange { program } => vec![0xC0 | ch, program.as_int()],
        MidiMessage::ChannelAftertouch { vel } => vec![0xD0 | ch, vel.as_int()],
        MidiMessage::PitchBend { bend } => {
            let v = bend.0.as_int();
            vec![0xE0 | ch, (v & 0x7F) as u8, ((v >> 7) & 0x7F) as u8]
        }
    }
}

fn decode_message(bytes: &[u8]) -> Option<(u8, MidiMessage)> {
    let status = *bytes.first()?;
    if !(0x80..0xF0).contains(&status) {
        return None;
    }
    let ch = status & 0x0F;
    let d = |i: usize| bytes.get(i).map(|b| u7::new(*b));
    let msg = match status & 0xF0 {
        0x80 => MidiMessage::NoteOff {
            key: d(1)?,
            vel: d(2)?,
        },
        0x90 => MidiMessage::NoteOn {
            key: d(1)?,
            vel: d(2)?,
        },
        0xA0 => MidiMessage::Aftertouch {
            key: d(1)?,
            vel: d(2)?,
        },
        0xB0 => MidiMessage::Controller {
            controller: d(1)?,
            value: d(2)?,
        },
        0xC0 => MidiMessage::ProgramChange { program: d(1)? },
        0xD0 => MidiMessage::ChannelAftertouch { vel: d(1)? },
        0xE0 => {
            let lsb = *bytes.get(1)? as u16 & 0x7F;
            let msb = *bytes.get(2)? as u16 & 0x7F;
            MidiMessage::PitchBend {
                bend: midly::PitchBend(midly::num::u14::new((msb << 7) | lsb)),
            }
        }
        _ => return None,
    };
    Some((ch, msg))
}

enum TickClock {
    Metrical {
        tpq: u64,
        changes: Vec<(u64, u32, f64)>,
    },
    Timecode {
        us_per_tick: f64,
    },
}

impl TickClock {
    fn tick_to_us(&self, tick: u64) -> u64 {
        match self {
            TickClock::Timecode { us_per_tick } => (tick as f64 * us_per_tick).round() as u64,
            TickClock::Metrical { tpq, changes } => {
                let idx = match changes.binary_search_by(|c| c.0.cmp(&tick)) {
                    Ok(i) => i,
                    Err(i) => i.saturating_sub(1),
                };
                let (ct, tempo, base) = changes
                    .get(idx)
                    .copied()
                    .unwrap_or((0, DEFAULT_TEMPO_US_PER_QN, 0.0));
                let us = base + (tick.saturating_sub(ct)) as f64 * tempo as f64 / *tpq as f64;
                us.round() as u64
            }
        }
    }
}

/// Parses an SMF (format 0/1/2) applying its tempo map.
/// Returns `(events, duration_ms)`.
pub fn read_timed_events(path: &Path) -> Result<(Vec<TimedMidiEvent>, u64), String> {
    let data = std::fs::read(path)
        .map_err(|e| format!("Could not read MIDI '{}': {e}", path.display()))?;
    let smf = Smf::parse(&data)
        .map_err(|e| format!("Invalid MIDI file '{}': {e}", path.display()))?;

    let clock = match smf.header.timing {
        Timing::Timecode(fps, sub) => {
            let tps = fps.as_f32() as f64 * (sub.max(1)) as f64;
            TickClock::Timecode {
                us_per_tick: 1_000_000.0 / tps,
            }
        }
        Timing::Metrical(tpq) => {
            let tpq = (tpq.as_int() as u64).max(1);
            let mut raw: Vec<(u64, u32)> = Vec::new();
            for track in &smf.tracks {
                let mut tick = 0u64;
                for ev in track {
                    tick += ev.delta.as_int() as u64;
                    if let TrackEventKind::Meta(MetaMessage::Tempo(t)) = ev.kind {
                        raw.push((tick, t.as_int().max(1)));
                    }
                }
            }
            raw.sort_by_key(|c| c.0);
            let mut changes: Vec<(u64, u32, f64)> = vec![(0, DEFAULT_TEMPO_US_PER_QN, 0.0)];
            for (tick, tempo) in raw {
                let (lt, ltempo, lbase) =
                    *changes.last().unwrap_or(&(0, DEFAULT_TEMPO_US_PER_QN, 0.0));
                if tick == lt {
                    if let Some(last) = changes.last_mut() {
                        last.1 = tempo;
                    }
                } else {
                    let base = lbase + (tick - lt) as f64 * ltempo as f64 / tpq as f64;
                    changes.push((tick, tempo, base));
                }
            }
            TickClock::Metrical { tpq, changes }
        }
    };

    let mut events: Vec<(u64, usize, usize, TimedMidiEvent)> = Vec::new();
    let mut max_us = 0u64;
    for (ti, track) in smf.tracks.iter().enumerate() {
        let mut tick = 0u64;
        for (ei, ev) in track.iter().enumerate() {
            tick += ev.delta.as_int() as u64;
            let us = clock.tick_to_us(tick);
            match ev.kind {
                TrackEventKind::Midi { channel, message } => {
                    max_us = max_us.max(us);
                    events.push((
                        us,
                        ti,
                        ei,
                        TimedMidiEvent::new(us, encode_message(channel.as_int(), &message)),
                    ));
                }
                TrackEventKind::Meta(MetaMessage::EndOfTrack) => max_us = max_us.max(us),
                _ => {}
            }
        }
    }
    events.sort_by(|a, b| (a.0, a.1, a.2).cmp(&(b.0, b.1, b.2)));
    let duration_ms = (max_us + 500) / 1000;
    Ok((events.into_iter().map(|e| e.3).collect(), duration_ms))
}

pub fn midi_duration_ms(path: &Path) -> Result<u64, String> {
    read_timed_events(path).map(|(_, d)| d)
}

/// BPM of the earliest tempo meta event in any track (120 if missing or SMPTE).
pub fn read_initial_bpm(path: &Path) -> Result<u32, String> {
    let data = std::fs::read(path)
        .map_err(|e| format!("Could not read MIDI '{}': {e}", path.display()))?;
    let smf = Smf::parse(&data)
        .map_err(|e| format!("Invalid MIDI file '{}': {e}", path.display()))?;
    if !matches!(smf.header.timing, Timing::Metrical(_)) {
        return Ok(60_000_000 / DEFAULT_TEMPO_US_PER_QN);
    }
    let mut first: Option<(u64, u32)> = None;
    for track in &smf.tracks {
        let mut tick = 0u64;
        for ev in track {
            tick += ev.delta.as_int() as u64;
            if let TrackEventKind::Meta(MetaMessage::Tempo(t)) = ev.kind {
                if first.is_none_or(|(ft, _)| tick < ft) {
                    first = Some((tick, t.as_int().max(1)));
                }
                break;
            }
        }
    }
    let us_per_qn = first.map(|(_, t)| t).unwrap_or(DEFAULT_TEMPO_US_PER_QN);
    Ok(((60_000_000.0 / us_per_qn as f64).round() as u32).max(1))
}

fn tempo_for_bpm(bpm: u32) -> u32 {
    60_000_000 / bpm.clamp(4, 1000)
}

fn tick_converter(tempo: u32) -> impl Fn(u64) -> u64 {
    let tempo = tempo as u128;
    move |us: u64| ((us as u128 * TICKS_PER_QUARTER as u128 + tempo / 2) / tempo) as u64
}

fn push_events(
    track: &mut Vec<TrackEvent<'_>>,
    events: &[TimedMidiEvent],
    to_tick: &impl Fn(u64) -> u64,
    end_us: Option<u64>,
) {
    let mut sorted: Vec<&TimedMidiEvent> = events.iter().collect();
    sorted.sort_by_key(|e| e.time_us);
    let mut last_tick = 0u64;
    for ev in sorted {
        let Some((ch, message)) = decode_message(&ev.bytes) else {
            continue;
        };
        let tick = to_tick(ev.time_us).max(last_tick);
        let delta = (tick - last_tick).min(u28::max_value().as_int() as u64) as u32;
        track.push(TrackEvent {
            delta: u28::new(delta),
            kind: TrackEventKind::Midi {
                channel: u4::new(ch),
                message,
            },
        });
        last_tick = tick;
    }
    let end_tick = end_us.map(to_tick).unwrap_or(0).max(last_tick);
    let delta = (end_tick - last_tick).min(u28::max_value().as_int() as u64) as u32;
    track.push(TrackEvent {
        delta: u28::new(delta),
        kind: TrackEventKind::Meta(MetaMessage::EndOfTrack),
    });
}

fn tempo_event(tempo: u32) -> TrackEvent<'static> {
    TrackEvent {
        delta: u28::new(0),
        kind: TrackEventKind::Meta(MetaMessage::Tempo(u24::new(tempo))),
    }
}

fn write_smf_file(path: &Path, smf: &Smf<'_>) -> Result<(), String> {
    let mut buf: Vec<u8> = Vec::new();
    smf.write_std(&mut buf)
        .map_err(|e| format!("Could not serialize MIDI: {e}"))?;
    atomic_write(path, &buf)
}

/// Writes an SMF Format 0 file (480 TPQ) atomically.
pub fn write_smf(path: &Path, events: &[TimedMidiEvent], bpm: u32) -> Result<(), String> {
    let tempo = tempo_for_bpm(bpm);
    let mut track: Vec<TrackEvent<'static>> = Vec::with_capacity(events.len() + 2);
    track.push(tempo_event(tempo));
    push_events(&mut track, events, &tick_converter(tempo), None);
    let mut smf = Smf::new(Header::new(
        Format::SingleTrack,
        Timing::Metrical(u15::new(TICKS_PER_QUARTER)),
    ));
    smf.tracks.push(track);
    write_smf_file(path, &smf)
}

/// Writes an SMF Format 1 multitrack file (480 TPQ) atomically.
pub fn write_smf_multitrack(
    path: &Path,
    tracks: &[(String, Vec<TimedMidiEvent>)],
    bpm: u32,
    end_us: u64,
) -> Result<(), String> {
    let tempo = tempo_for_bpm(bpm);
    let to_tick = tick_converter(tempo);
    let mut smf = Smf::new(Header::new(
        Format::Parallel,
        Timing::Metrical(u15::new(TICKS_PER_QUARTER)),
    ));
    let mut conductor = vec![tempo_event(tempo)];
    push_events(&mut conductor, &[], &to_tick, Some(end_us));
    smf.tracks.push(conductor);
    for (name, events) in tracks {
        let mut track: Vec<TrackEvent<'_>> = Vec::with_capacity(events.len() + 2);
        track.push(TrackEvent {
            delta: u28::new(0),
            kind: TrackEventKind::Meta(MetaMessage::TrackName(name.as_bytes())),
        });
        push_events(&mut track, events, &to_tick, Some(end_us));
        smf.tracks.push(track);
    }
    write_smf_file(path, &smf)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smf_round_trip_preserves_tempo_and_notes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("roundtrip.mid");
        let events = vec![
            TimedMidiEvent::new(0, vec![0xC0, 4]),
            TimedMidiEvent::new(0, vec![0x90, 60, 100]),
            TimedMidiEvent::new(500_000, vec![0x80, 60, 0]),
            TimedMidiEvent::new(500_000, vec![0x90, 64, 96]),
            TimedMidiEvent::new(1_000_000, vec![0x80, 64, 0]),
        ];
        write_smf(&path, &events, 120).unwrap();
        assert_eq!(read_initial_bpm(&path).unwrap(), 120);
        let (read_back, dur_ms) = read_timed_events(&path).unwrap();
        assert_eq!(read_back, events);
        assert_eq!(dur_ms, 1000);
    }

    #[test]
    fn multitrack_smf_round_trips() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("multi.mid");
        let tracks = vec![
            (
                "Lead".to_string(),
                vec![
                    TimedMidiEvent::new(0, vec![0x90, 72, 95]),
                    TimedMidiEvent::new(500_000, vec![0x80, 72, 0]),
                ],
            ),
            (
                "Bass".to_string(),
                vec![
                    TimedMidiEvent::new(0, vec![0x91, 48, 100]),
                    TimedMidiEvent::new(1_000_000, vec![0x81, 48, 0]),
                ],
            ),
        ];
        write_smf_multitrack(&path, &tracks, 120, 1_500_000).unwrap();
        let (events, dur_ms) = read_timed_events(&path).unwrap();
        assert_eq!(events.len(), 4);
        assert_eq!(dur_ms, 1500);
    }

    #[test]
    fn preview_builders_emit_program_and_notes() {
        let (note_evs, note_dur) = note_preview_events(60, 12, 90, 400);
        assert_eq!(note_evs.len(), 3);
        assert_eq!(note_evs[0].bytes, vec![0xC0, 12]);
        assert!(note_dur > 400_000);

        let (arp_evs, arp_dur) = instrument_preview_events(0);
        assert!(arp_evs.len() > 8);
        assert_eq!(arp_evs[0].bytes, vec![0xC0, 0]);
        assert_eq!(arp_dur, 2_100_000);
    }
}
