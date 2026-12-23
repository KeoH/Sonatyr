//! Multi-format song exporter: seamless loop-tail wrapped WAV, OGG Vorbis (with
//! `LOOPSTART`/`LOOPLENGTH` tags via `ffmpeg`), MP3 (`libmp3lame`), SMF Format 1 MIDI,
//! and phase-locked adaptive stems with a Divyr-compatible `manifest.json`.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, OnceLock};

use rustysynth::SoundFont;

use crate::audio_engine::render_events_offline_with_engines;
use crate::fs_util::write_json_atomic;
use crate::midi::{write_smf_multitrack, TimedMidiEvent};
use crate::models::{
    ChannelEngine, DivyrManifest, EncoderCapabilities, ExportFormat, ExportMode,
    ExportSongRequest, ExportSongResult, ProjectConfig, SongBundle,
};
use crate::project::{resolve_export_path, slugify};
use crate::sequencer::{
    build_channel_engines, build_multitrack_midi, build_song_events, song_loop_range_us,
};
use crate::wav::WavWriter;

const LOOP_TAIL_SECS: f64 = 2.0;

fn ffmpeg_supports(encoder: &str) -> bool {
    let Ok(out) = Command::new("ffmpeg")
        .args(["-hide_banner", "-encoders"])
        .output()
    else {
        return false;
    };
    if !out.status.success() {
        return false;
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    stdout.contains(encoder)
}

/// Detects available export encoders on the host machine (cached).
pub fn detect_encoder_capabilities() -> EncoderCapabilities {
    static CAPS: OnceLock<EncoderCapabilities> = OnceLock::new();
    CAPS.get_or_init(|| EncoderCapabilities {
        wav: true,
        midi: true,
        ogg: ffmpeg_supports("libvorbis"),
        mp3: ffmpeg_supports("libmp3lame"),
    })
    .clone()
}

/// Renders events linearly (with natural reverb tail) into interleaved stereo `f32` PCM.
pub fn render_linear_pcm_with_engines(
    sound_font: Arc<SoundFont>,
    sample_rate: u32,
    events: Vec<TimedMidiEvent>,
    duration_us: u64,
    engines: &[(u8, ChannelEngine)],
) -> Result<Vec<f32>, String> {
    let mut pcm = Vec::new();
    render_events_offline_with_engines(
        sound_font,
        events,
        duration_us,
        sample_rate,
        engines,
        |chunk| {
            pcm.extend_from_slice(chunk);
            Ok(())
        },
    )?;
    Ok(pcm)
}

pub fn render_linear_pcm(
    sound_font: Arc<SoundFont>,
    sample_rate: u32,
    events: Vec<TimedMidiEvent>,
    duration_us: u64,
) -> Result<Vec<f32>, String> {
    render_linear_pcm_with_engines(sound_font, sample_rate, events, duration_us, &[])
}

/// Renders events with sample-exact loop-tail wrapping and per-channel synth engines.
pub fn render_loop_wrapped_pcm_with_engines(
    sound_font: Arc<SoundFont>,
    sample_rate: u32,
    events: Vec<TimedMidiEvent>,
    loop_start_us: u64,
    loop_end_us: u64,
    include_intro: bool,
    engines: &[(u8, ChannelEngine)],
) -> Result<(Vec<f32>, u64, u64), String> {
    let end_us = loop_end_us.max(loop_start_us.saturating_add(100_000));
    let mut trimmed: Vec<TimedMidiEvent> = events
        .into_iter()
        .filter(|e| e.time_us < end_us)
        .collect();
    for ch in 0..16u8 {
        trimmed.push(TimedMidiEvent::new(end_us, vec![0xB0 | ch, 64, 0]));
        trimmed.push(TimedMidiEvent::new(end_us, vec![0xB0 | ch, 123, 0]));
    }

    let raw = render_linear_pcm_with_engines(sound_font, sample_rate, trimmed, end_us, engines)?;
    let total_raw_frames = raw.len() / 2;

    let sr = f64::from(sample_rate);
    let raw_loop_start = ((loop_start_us as f64 * sr) / 1_000_000.0).round() as usize;
    let raw_loop_end = ((end_us as f64 * sr) / 1_000_000.0).round() as usize;
    let loop_len = raw_loop_end.saturating_sub(raw_loop_start).max(1);

    let tail_frames = (LOOP_TAIL_SECS * sr).round() as usize;
    let copy_tail = tail_frames.min(total_raw_frames.saturating_sub(raw_loop_end));

    let (out_start, out_len, src_offset) = if include_intro {
        (raw_loop_start, raw_loop_end, 0usize)
    } else {
        (0usize, loop_len, raw_loop_start)
    };

    let mut out = vec![0.0f32; out_len * 2];
    for f in 0..out_len {
        let src_f = src_offset + f;
        if src_f < total_raw_frames {
            out[f * 2] = raw[src_f * 2];
            out[f * 2 + 1] = raw[src_f * 2 + 1];
        }
    }

    for t in 0..copy_tail {
        let src_f = raw_loop_end + t;
        let dst_f = out_start + (t % loop_len);
        if src_f < total_raw_frames && dst_f < out_len {
            out[dst_f * 2] = (out[dst_f * 2] + raw[src_f * 2]).clamp(-1.0, 1.0);
            out[dst_f * 2 + 1] = (out[dst_f * 2 + 1] + raw[src_f * 2 + 1]).clamp(-1.0, 1.0);
        }
    }

    Ok((out, out_start as u64, (out_start + loop_len) as u64))
}

pub fn render_loop_wrapped_pcm(
    sound_font: Arc<SoundFont>,
    sample_rate: u32,
    events: Vec<TimedMidiEvent>,
    loop_start_us: u64,
    loop_end_us: u64,
    include_intro: bool,
) -> Result<(Vec<f32>, u64, u64), String> {
    render_loop_wrapped_pcm_with_engines(
        sound_font,
        sample_rate,
        events,
        loop_start_us,
        loop_end_us,
        include_intro,
        &[],
    )
}

fn format_ext(format: ExportFormat) -> &'static str {
    match format {
        ExportFormat::Wav => "wav",
        ExportFormat::Ogg => "ogg",
        ExportFormat::Mp3 => "mp3",
    }
}

fn write_wav_direct(pcm: &[f32], sample_rate: u32, dest: &Path) -> Result<PathBuf, String> {
    let mut writer = WavWriter::create(dest, sample_rate, 2)?;
    writer.write(pcm)?;
    writer.finish(sample_rate)
}

fn transcode_with_ffmpeg(
    tmp_wav: &Path,
    dest: &Path,
    format: ExportFormat,
    loop_start: u64,
    loop_end: u64,
) -> Result<PathBuf, String> {
    if let Some(parent) = dest.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Could not create export dir '{}': {e}", parent.display()))?;
        }
    }
    let ext = format_ext(format);
    let tmp_out = dest.with_file_name(format!(
        ".{}.{}.{ext}",
        dest.file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "audio".into()),
        std::process::id()
    ));

    let mut cmd = Command::new("ffmpeg");
    cmd.args(["-y", "-v", "error", "-i"])
        .arg(tmp_wav);

    match format {
        ExportFormat::Ogg => {
            let loop_len = loop_end.saturating_sub(loop_start);
            cmd.args(["-c:a", "libvorbis", "-q:a", "6"]);
            if loop_len > 0 {
                cmd.args([
                    "-metadata",
                    &format!("LOOPSTART={loop_start}"),
                    "-metadata",
                    &format!("LOOPLENGTH={loop_len}"),
                ]);
            }
        }
        ExportFormat::Mp3 => {
            cmd.args(["-c:a", "libmp3lame", "-q:a", "2"]);
        }
        ExportFormat::Wav => unreachable!(),
    }

    cmd.arg(&tmp_out);
    let output = cmd
        .output()
        .map_err(|e| format!("Failed to invoke ffmpeg for {ext} export: {e}"))?;
    if !output.status.success() {
        let _ = std::fs::remove_file(&tmp_out);
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("ffmpeg failed ({ext}): {}", stderr.trim()));
    }
    std::fs::rename(&tmp_out, dest)
        .map_err(|e| format!("Could not move exported file to '{}': {e}", dest.display()))?;
    Ok(dest.to_path_buf())
}

/// Writes stereo interleaved PCM to WAV, OGG Vorbis (with loop metadata), or MP3.
pub fn write_audio_file(
    pcm: &[f32],
    sample_rate: u32,
    format: ExportFormat,
    loop_start_sample: u64,
    loop_end_sample: u64,
    dest: &Path,
) -> Result<PathBuf, String> {
    if format == ExportFormat::Wav {
        return write_wav_direct(pcm, sample_rate, dest);
    }
    let tmp_wav = dest.with_file_name(format!(".sonatyr_tmp_{}.wav", std::process::id()));
    let write_res = write_wav_direct(pcm, sample_rate, &tmp_wav);
    if let Err(e) = write_res {
        let _ = std::fs::remove_file(&tmp_wav);
        return Err(e);
    }
    let transcode_res =
        transcode_with_ffmpeg(&tmp_wav, dest, format, loop_start_sample, loop_end_sample);
    let _ = std::fs::remove_file(&tmp_wav);
    transcode_res
}

/// Exports a song bundle according to `req` into `<game-root>/<export_dir>/<subpath>/`.
pub fn export_song_bundle(
    game_root: &Path,
    config: &ProjectConfig,
    bundle: &SongBundle,
    sound_font: Arc<SoundFont>,
    sample_rate: u32,
    req: &ExportSongRequest,
) -> Result<ExportSongResult, String> {
    let song = &bundle.song;
    let subpath = req
        .target_subpath
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&song.export_subpath);
    let out_dir = resolve_export_path(game_root, &config.export_dir, subpath)?;
    std::fs::create_dir_all(&out_dir)
        .map_err(|e| format!("Could not create export folder '{}': {e}", out_dir.display()))?;

    let (loop_start_us, loop_end_us) = song_loop_range_us(song);
    let engines = build_channel_engines(song);
    let mut files = Vec::new();
    let mut manifest_path = None;
    let mut out_loop_start = 0u64;
    let mut out_loop_end = 0u64;

    match req.mode {
        ExportMode::Midi => {
            let (tracks, end_us) = build_multitrack_midi(song, &bundle.patterns);
            let dest = out_dir.join(format!("{}.mid", song.slug));
            write_smf_multitrack(&dest, &tracks, song.bpm, end_us)?;
            files.push(dest.to_string_lossy().into_owned());
        }
        ExportMode::FullMix => {
            let (events, duration_us) =
                build_song_events(song, &bundle.patterns, None, None, true);
            let (pcm, ls, le) = if req.seamless_loop {
                render_loop_wrapped_pcm_with_engines(
                    sound_font,
                    sample_rate,
                    events,
                    loop_start_us,
                    loop_end_us,
                    req.include_intro,
                    &engines,
                )?
            } else {
                let pcm = render_linear_pcm_with_engines(
                    sound_font,
                    sample_rate,
                    events,
                    duration_us,
                    &engines,
                )?;
                let frames = (pcm.len() / 2) as u64;
                (pcm, 0, frames)
            };
            out_loop_start = ls;
            out_loop_end = le;
            let dest = out_dir.join(format!("{}.{}", song.slug, format_ext(req.format)));
            write_audio_file(&pcm, sample_rate, req.format, ls, le, &dest)?;
            files.push(dest.to_string_lossy().into_owned());
        }
        ExportMode::AdaptiveStems => {
            let ext = format_ext(req.format);
            let mut stem_map: BTreeMap<String, String> = BTreeMap::new();
            for stem in &song.stems {
                let stem_file_slug = slugify(&stem.id);
                let filename = format!("{stem_file_slug}.{ext}");
                let dest = out_dir.join(&filename);
                let (events, duration_us) =
                    build_song_events(song, &bundle.patterns, Some(&stem.id), None, true);
                let (pcm, ls, le) = if req.seamless_loop {
                    render_loop_wrapped_pcm_with_engines(
                        Arc::clone(&sound_font),
                        sample_rate,
                        events,
                        loop_start_us,
                        loop_end_us,
                        req.include_intro,
                        &engines,
                    )?
                } else {
                    let pcm = render_linear_pcm_with_engines(
                        Arc::clone(&sound_font),
                        sample_rate,
                        events,
                        duration_us,
                        &engines,
                    )?;
                    let frames = (pcm.len() / 2) as u64;
                    (pcm, 0, frames)
                };
                out_loop_start = ls;
                out_loop_end = le;
                write_audio_file(&pcm, sample_rate, req.format, ls, le, &dest)?;
                files.push(dest.to_string_lossy().into_owned());
                stem_map.insert(stem.id.clone(), filename);
            }

            if req.write_manifest {
                let mut scenes_map = BTreeMap::new();
                for sc in &song.scenes {
                    scenes_map.insert(sc.id.clone(), sc.stem_volumes.clone());
                }
                let manifest = DivyrManifest {
                    schema_version: 1,
                    name: song.slug.clone(),
                    title: song.title.clone(),
                    bpm: song.bpm,
                    time_signature: [song.time_sig_num, song.time_sig_den],
                    sample_rate,
                    loop_start_sample: out_loop_start,
                    loop_end_sample: out_loop_end,
                    stems: stem_map,
                    scenes: scenes_map,
                };
                let mpath = out_dir.join("manifest.json");
                write_json_atomic(&mpath, &manifest)?;
                manifest_path = Some(mpath.to_string_lossy().into_owned());
            }
        }
    }

    Ok(ExportSongResult {
        output_dir: out_dir.to_string_lossy().into_owned(),
        files,
        manifest_path,
        sample_rate,
        loop_start_sample: out_loop_start,
        loop_end_sample: out_loop_end,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio_engine::AudioEngine;
    use crate::project::{init_project, load_song_bundle};
    use crate::sf2_builder::ensure_soundfont;

    fn test_sf() -> (tempfile::TempDir, Arc<SoundFont>) {
        let dir = tempfile::tempdir().unwrap();
        let sf_path = dir.path().join("piano.sf2");
        ensure_soundfont(&sf_path).unwrap();
        let eng = AudioEngine::new_headless(&sf_path, Arc::new(|_| {}));
        let sf = eng.sound_font().unwrap();
        (dir, sf)
    }

    #[test]
    fn loop_wrapped_pcm_has_exact_sample_length_and_tail_energy() {
        let (_dir, sf) = test_sf();
        let events = vec![
            TimedMidiEvent::new(0, vec![0xC0, 0]),
            TimedMidiEvent::new(0, vec![0x90, 60, 100]),
            TimedMidiEvent::new(950_000, vec![0x80, 60, 0]),
        ];
        let sr = 22_050;
        let (pcm, ls, le) =
            render_loop_wrapped_pcm(sf, sr, events, 0, 1_000_000, false).unwrap();
        assert_eq!(ls, 0);
        assert_eq!(le, sr as u64);
        assert_eq!(pcm.len(), sr as usize * 2);
        let peak = pcm.iter().fold(0.0f32, |m, v| m.max(v.abs()));
        assert!(peak > 0.01);
    }

    #[test]
    fn exports_phase_locked_adaptive_stems_and_manifest() {
        let (sf_dir, sf) = test_sf();
        let _keep = sf_dir;
        let game = tempfile::tempdir().unwrap();
        let overview = init_project(game.path(), "Test Game", "assets/audio", true).unwrap();
        let bundle = load_song_bundle(game.path(), "main_theme").unwrap();

        let req = ExportSongRequest {
            slug: "main_theme".into(),
            format: ExportFormat::Wav,
            mode: ExportMode::AdaptiveStems,
            seamless_loop: true,
            include_intro: false,
            write_manifest: true,
            target_subpath: None,
            atelyr_status: None,
        };
        let res = export_song_bundle(game.path(), &overview.config, &bundle, sf, 22_050, &req).unwrap();
        assert_eq!(res.files.len(), 2);
        assert!(res.manifest_path.is_some());
        let len0 = std::fs::metadata(&res.files[0]).unwrap().len();
        let len1 = std::fs::metadata(&res.files[1]).unwrap().len();
        assert_eq!(len0, len1, "adaptive stems must be phase-locked to identical byte size");
        let manifest_text = std::fs::read_to_string(res.manifest_path.unwrap()).unwrap();
        let manifest: DivyrManifest = serde_json::from_str(&manifest_text).unwrap();
        assert_eq!(manifest.stems.len(), 2);
        assert_eq!(manifest.scenes.len(), 2);
    }

    #[test]
    fn exports_multitrack_midi() {
        let (_sf_dir, sf) = test_sf();
        let game = tempfile::tempdir().unwrap();
        let overview = init_project(game.path(), "Test Game", "assets/audio", true).unwrap();
        let bundle = load_song_bundle(game.path(), "main_theme").unwrap();

        let req = ExportSongRequest {
            slug: "main_theme".into(),
            format: ExportFormat::Wav,
            mode: ExportMode::Midi,
            seamless_loop: false,
            include_intro: true,
            write_manifest: false,
            target_subpath: None,
            atelyr_status: None,
        };
        let res = export_song_bundle(game.path(), &overview.config, &bundle, sf, 22_050, &req).unwrap();
        assert_eq!(res.files.len(), 1);
        assert!(res.files[0].ends_with("main_theme.mid"));
        assert!(std::fs::metadata(&res.files[0]).unwrap().len() > 20);
    }
}
