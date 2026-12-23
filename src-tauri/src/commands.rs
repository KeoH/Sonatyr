//! Tauri IPC command surface for Sonatyr Phase 0.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};

use sonatyr_core::atelyr;
use sonatyr_core::audio_engine::{render_events_to_wav, AudioEngine};
use sonatyr_core::chiptune::chiptune_presets;
use sonatyr_core::exporter::{detect_encoder_capabilities, export_song_bundle};
use sonatyr_core::fs_util::atomic_write;
use sonatyr_core::midi::{instrument_preview_events, note_preview_events_on_channel};
use sonatyr_core::midi_input::{self, MidiInputEngine};
use sonatyr_core::models::{
    AppInfo, AtelyrAssetStatus, AtelyrSyncSummary, AudioStatus, ChannelEngine, ChiptunePatch,
    ChiptunePreset, EncoderCapabilities, ExportSfxRequest, ExportSfxResult, ExportSongRequest,
    ExportSongResult, FolderCheckResult, MachineConfig, MidiInputStatus, MidiPortInfo,
    PatternDocument, PatternNote, ProjectConfig, ProjectOverview, SfxCategory, SfxDocument,
    SfxPreviewResult, SfxSummary, SongBundle, SongDocument, SongSummary, SoundfontCandidate,
    TrackEngine,
};
use sonatyr_core::project;
use sonatyr_core::sequencer::{
    build_channel_engines, build_channel_mix, build_pattern_events, build_song_events,
    song_loop_range_us,
};
use sonatyr_core::sfx;
use sonatyr_core::soundfont;
use tauri::State;

use crate::config::{self, AppDirs};

pub struct AppState {
    pub dirs: AppDirs,
    pub engine: Arc<AudioEngine>,
    pub midi_input: Arc<MidiInputEngine>,
    pub machine_config: RwLock<MachineConfig>,
    pub active_project_root: RwLock<Option<PathBuf>>,
}

impl AppState {
    fn require_project_root(&self) -> Result<PathBuf, String> {
        self.active_project_root
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
            .ok_or_else(|| "No game project is currently open".to_string())
    }

    fn audio_status(&self) -> AudioStatus {
        let sf_path = self.engine.active_soundfont_path();
        let is_builtin = sf_path == self.dirs.builtin_sf2;
        AudioStatus {
            soundfont_path: sf_path.to_string_lossy().into_owned(),
            soundfont_name: soundfont::display_name(&sf_path, &self.dirs.builtin_sf2),
            is_builtin,
            gm_programs: self.engine.gm_programs(),
            sample_rate: self.engine.sample_rate(),
            has_audio_device: self.engine.has_audio_device(),
        }
    }
}

#[tauri::command]
pub async fn get_app_info() -> AppInfo {
    AppInfo {
        name: "Sonatyr".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        description: env!("CARGO_PKG_DESCRIPTION").to_string(),
    }
}

#[tauri::command]
pub async fn get_machine_config(state: State<'_, AppState>) -> Result<MachineConfig, String> {
    Ok(state
        .machine_config
        .read()
        .unwrap_or_else(|p| p.into_inner())
        .clone())
}

#[tauri::command]
pub async fn set_language(
    state: State<'_, AppState>,
    language: Option<String>,
) -> Result<MachineConfig, String> {
    let updated = {
        let mut cfg = state
            .machine_config
            .write()
            .unwrap_or_else(|p| p.into_inner());
        cfg.language = language;
        config::save_config(&state.dirs, &cfg)?;
        cfg.clone()
    };
    Ok(updated)
}

#[tauri::command]
pub async fn remove_recent_project(
    state: State<'_, AppState>,
    path: String,
) -> Result<MachineConfig, String> {
    let updated = {
        let mut cfg = state
            .machine_config
            .write()
            .unwrap_or_else(|p| p.into_inner());
        config::remove_recent_project(&mut cfg, &path);
        config::save_config(&state.dirs, &cfg)?;
        cfg.clone()
    };
    Ok(updated)
}

#[tauri::command]
pub async fn list_soundfonts(
    state: State<'_, AppState>,
) -> Result<Vec<SoundfontCandidate>, String> {
    Ok(soundfont::discover(
        &state.dirs.assets_dir,
        &state.dirs.builtin_sf2,
    ))
}

#[tauri::command]
pub async fn get_audio_status(state: State<'_, AppState>) -> Result<AudioStatus, String> {
    Ok(state.audio_status())
}

#[tauri::command]
pub async fn select_soundfont(
    state: State<'_, AppState>,
    path: String,
) -> Result<AudioStatus, String> {
    let engine = Arc::clone(&state.engine);
    let sf_path = PathBuf::from(&path);
    tauri::async_runtime::spawn_blocking(move || engine.load_soundfont(&sf_path))
        .await
        .map_err(|e| format!("SoundFont load task failed: {e}"))??;

    {
        let mut cfg = state
            .machine_config
            .write()
            .unwrap_or_else(|p| p.into_inner());
        cfg.soundfont_path = Some(path);
        config::save_config(&state.dirs, &cfg)?;
    }
    Ok(state.audio_status())
}

#[tauri::command]
pub async fn preview_note(
    state: State<'_, AppState>,
    key: u8,
    program: u8,
    velocity: u8,
    is_percussion: Option<bool>,
) -> Result<(), String> {
    let ch = if is_percussion.unwrap_or(false) { 9 } else { 0 };
    let (events, duration_us) = note_preview_events_on_channel(key, program, velocity, 420, ch);
    state
        .engine
        .play_sequence(&format!("note:{ch}:{key}"), events, duration_us, 0)
}

#[tauri::command]
pub async fn preview_instrument(state: State<'_, AppState>, program: u8) -> Result<(), String> {
    let (events, duration_us) = instrument_preview_events(program);
    state
        .engine
        .play_sequence(&format!("preview:{program}"), events, duration_us, 0)
}

#[tauri::command]
pub async fn stop_playback(state: State<'_, AppState>) -> Result<(), String> {
    state.engine.stop()
}

#[tauri::command]
pub async fn export_test_wav(
    state: State<'_, AppState>,
    program: u8,
    file_name: Option<String>,
) -> Result<String, String> {
    let root = state.require_project_root()?;
    let overview = project::open_project(&root)?;
    let name = file_name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "sonatyr_test.wav".to_string());
    let dest = project::resolve_export_path(&root, &overview.config.export_dir, &name)?;
    let sf = state
        .engine
        .sound_font()
        .ok_or_else(|| "No valid SoundFont loaded".to_string())?;
    let sr = state.engine.sample_rate();
    let (events, duration_us) = instrument_preview_events(program);

    let out = tauri::async_runtime::spawn_blocking(move || {
        render_events_to_wav(sf, sr, events, duration_us, &dest)
    })
    .await
    .map_err(|e| format!("WAV export task failed: {e}"))??;
    Ok(out.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn check_game_folder(path: String) -> Result<FolderCheckResult, String> {
    Ok(project::check_folder(Path::new(&path)))
}

#[tauri::command]
pub async fn init_game_project(
    state: State<'_, AppState>,
    path: String,
    name: String,
    export_dir: String,
    create_starter_song: bool,
) -> Result<ProjectOverview, String> {
    let root = PathBuf::from(&path);
    let overview = project::init_project(&root, &name, &export_dir, create_starter_song)?;
    *state
        .active_project_root
        .write()
        .unwrap_or_else(|p| p.into_inner()) = Some(root.clone());
    {
        let mut cfg = state
            .machine_config
            .write()
            .unwrap_or_else(|p| p.into_inner());
        config::record_recent_project(&mut cfg, &root, &overview.config.name);
        config::save_config(&state.dirs, &cfg)?;
    }
    Ok(overview)
}

#[tauri::command]
pub async fn open_game_project(
    state: State<'_, AppState>,
    path: String,
) -> Result<ProjectOverview, String> {
    let root = PathBuf::from(&path);
    let overview = project::open_project(&root)?;
    *state
        .active_project_root
        .write()
        .unwrap_or_else(|p| p.into_inner()) = Some(root.clone());
    {
        let mut cfg = state
            .machine_config
            .write()
            .unwrap_or_else(|p| p.into_inner());
        config::record_recent_project(&mut cfg, &root, &overview.config.name);
        config::save_config(&state.dirs, &cfg)?;
    }
    Ok(overview)
}

#[tauri::command]
pub async fn close_game_project(state: State<'_, AppState>) -> Result<(), String> {
    let _ = state.engine.stop();
    *state
        .active_project_root
        .write()
        .unwrap_or_else(|p| p.into_inner()) = None;
    Ok(())
}

#[tauri::command]
pub async fn update_project_config(
    state: State<'_, AppState>,
    config: ProjectConfig,
) -> Result<ProjectConfig, String> {
    let root = state.require_project_root()?;
    let saved = project::update_project_config(&root, config)?;
    {
        let mut cfg = state
            .machine_config
            .write()
            .unwrap_or_else(|p| p.into_inner());
        config::record_recent_project(&mut cfg, &root, &saved.name);
        config::save_config(&state.dirs, &cfg)?;
    }
    Ok(saved)
}

#[tauri::command]
pub async fn list_songs(state: State<'_, AppState>) -> Result<Vec<SongSummary>, String> {
    let root = state.require_project_root()?;
    project::list_songs(&root)
}

#[tauri::command]
pub async fn create_song(
    state: State<'_, AppState>,
    title: String,
    bpm: u32,
) -> Result<SongDocument, String> {
    let root = state.require_project_root()?;
    project::create_song(&root, &title, bpm)
}

#[tauri::command]
pub async fn get_song(state: State<'_, AppState>, slug: String) -> Result<SongDocument, String> {
    let root = state.require_project_root()?;
    project::load_song(&root, &slug)
}

#[tauri::command]
pub async fn delete_song(state: State<'_, AppState>, slug: String) -> Result<(), String> {
    let root = state.require_project_root()?;
    project::delete_song(&root, &slug)
}

#[tauri::command]
pub async fn get_song_bundle(
    state: State<'_, AppState>,
    slug: String,
) -> Result<SongBundle, String> {
    let root = state.require_project_root()?;
    project::load_song_bundle(&root, &slug)
}

#[tauri::command]
pub async fn save_song_doc(
    state: State<'_, AppState>,
    song: SongDocument,
) -> Result<(), String> {
    let root = state.require_project_root()?;
    project::save_song(&root, &song)
}

#[tauri::command]
pub async fn save_pattern_doc(
    state: State<'_, AppState>,
    slug: String,
    pattern: PatternDocument,
) -> Result<(), String> {
    let root = state.require_project_root()?;
    project::save_pattern(&root, &slug, &pattern)
}

#[tauri::command]
pub async fn delete_pattern_doc(
    state: State<'_, AppState>,
    slug: String,
    pattern_id: String,
) -> Result<(), String> {
    let root = state.require_project_root()?;
    project::delete_pattern(&root, &slug, &pattern_id)
}

#[tauri::command]
pub async fn list_chiptune_presets() -> Vec<ChiptunePreset> {
    chiptune_presets()
}

#[tauri::command]
pub async fn preview_chiptune_note(
    state: State<'_, AppState>,
    key: u8,
    patch: ChiptunePatch,
    velocity: Option<u8>,
) -> Result<(), String> {
    state
        .engine
        .set_channel_engines(&[(0, ChannelEngine::Chiptune(patch))]);
    state.engine.set_channel_mix(&[(0, 108, false)]);
    let (events, duration_us) =
        note_preview_events_on_channel(key, 0, velocity.unwrap_or(100), 380, 0);
    state
        .engine
        .play_sequence(&format!("chip:{key}"), events, duration_us, 0)
}

#[tauri::command]
pub async fn play_song(
    state: State<'_, AppState>,
    bundle: SongBundle,
    scene_volumes: Option<BTreeMap<String, f32>>,
    start_ms: Option<u64>,
    loop_enabled: Option<bool>,
) -> Result<(), String> {
    let engines = build_channel_engines(&bundle.song);
    state.engine.set_channel_engines(&engines);
    let mix = build_channel_mix(&bundle.song, scene_volumes.as_ref());
    state.engine.set_channel_mix(&mix);
    let (events, duration_us) = build_song_events(&bundle.song, &bundle.patterns, None, None, false);
    let key = format!("song:{}", bundle.song.slug);
    state
        .engine
        .play_sequence(&key, events, duration_us, start_ms.unwrap_or(0))?;
    if loop_enabled.unwrap_or(true) {
        let (ls, le) = song_loop_range_us(&bundle.song);
        if le > ls + 100_000 {
            let _ = state.engine.set_loop(Some((ls / 1000, le / 1000)));
        }
    } else {
        let _ = state.engine.set_loop(None);
    }
    Ok(())
}

#[tauri::command]
pub async fn update_song_mix(
    state: State<'_, AppState>,
    song: SongDocument,
    scene_volumes: Option<BTreeMap<String, f32>>,
) -> Result<(), String> {
    let mix = build_channel_mix(&song, scene_volumes.as_ref());
    state.engine.set_channel_mix(&mix);
    Ok(())
}

#[tauri::command]
pub async fn play_pattern(
    state: State<'_, AppState>,
    pattern: PatternDocument,
    bpm: u32,
    time_sig_num: u8,
    time_sig_den: u8,
    gm_program: u8,
    is_percussion: bool,
    loop_enabled: Option<bool>,
    engine: Option<TrackEngine>,
    chiptune_patch: Option<ChiptunePatch>,
) -> Result<(), String> {
    let ch = if is_percussion { 9u8 } else { 0u8 };
    let ch_engine = if matches!(engine, Some(TrackEngine::Chiptune)) {
        ChannelEngine::Chiptune(chiptune_patch.unwrap_or_default())
    } else {
        ChannelEngine::Soundfont
    };
    state.engine.set_channel_engines(&[(ch, ch_engine)]);
    state.engine.set_channel_mix(&[(ch, 108, false)]);
    let (events, duration_us) = build_pattern_events(
        &pattern,
        bpm,
        time_sig_num,
        time_sig_den,
        gm_program,
        is_percussion,
    );
    let key = format!("pattern:{}", pattern.id);
    state.engine.play_sequence(&key, events, duration_us, 0)?;
    if loop_enabled.unwrap_or(true) && duration_us > 100_000 {
        let _ = state.engine.set_loop(Some((0, duration_us / 1000)));
    } else {
        let _ = state.engine.set_loop(None);
    }
    Ok(())
}

#[tauri::command]
pub async fn pause_playback(state: State<'_, AppState>) -> Result<(), String> {
    state.engine.pause()
}

#[tauri::command]
pub async fn seek_playback(state: State<'_, AppState>, position_ms: u64) -> Result<(), String> {
    state.engine.seek(position_ms)
}

#[tauri::command]
pub async fn get_encoder_capabilities() -> EncoderCapabilities {
    detect_encoder_capabilities()
}

#[tauri::command]
pub async fn export_song(
    state: State<'_, AppState>,
    request: ExportSongRequest,
) -> Result<ExportSongResult, String> {
    let root = state.require_project_root()?;
    let overview = project::open_project(&root)?;
    let bundle = project::load_song_bundle(&root, &request.slug)?;
    let sf = state
        .engine
        .sound_font()
        .ok_or_else(|| "No valid SoundFont loaded".to_string())?;
    let sr = state.engine.sample_rate();
    let atelyr_status = request.atelyr_status;
    let root_for_sync = root.clone();

    let result = tauri::async_runtime::spawn_blocking(move || {
        export_song_bundle(&root, &overview.config, &bundle, sf, sr, &request)
    })
    .await
    .map_err(|e| format!("Export task failed: {e}"))??;

    if let Some(status) = atelyr_status {
        let mut all = result.files.clone();
        if let Some(manifest) = &result.manifest_path {
            all.push(manifest.clone());
        }
        let _ = atelyr::mark_exported_assets(&root_for_sync, &all, status)?;
    }

    Ok(result)
}

// ---------------------------------------------------------------------------
// Procedural SFX Studio commands (Phase 2B)
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn list_sfx(state: State<'_, AppState>) -> Result<Vec<SfxSummary>, String> {
    let root = state.require_project_root()?;
    sfx::list_sfx(&root)
}

#[tauri::command]
pub async fn get_sfx(state: State<'_, AppState>, slug: String) -> Result<SfxDocument, String> {
    let root = state.require_project_root()?;
    sfx::load_sfx(&root, &slug)
}

#[tauri::command]
pub async fn create_sfx_from_preset(
    state: State<'_, AppState>,
    category: SfxCategory,
    name: Option<String>,
) -> Result<SfxDocument, String> {
    let root = state.require_project_root()?;
    let seed = chrono::Utc::now().timestamp_nanos_opt().unwrap_or(42) as u64;
    let doc = sfx::preset_sfx(category, name.as_deref(), seed);
    sfx::save_sfx(&root, &doc)?;
    Ok(doc)
}

#[tauri::command]
pub async fn save_sfx_doc(state: State<'_, AppState>, doc: SfxDocument) -> Result<(), String> {
    let root = state.require_project_root()?;
    sfx::save_sfx(&root, &doc)
}

#[tauri::command]
pub async fn delete_sfx_doc(state: State<'_, AppState>, slug: String) -> Result<(), String> {
    let root = state.require_project_root()?;
    sfx::delete_sfx(&root, &slug)
}

#[tauri::command]
pub async fn preview_sfx(
    state: State<'_, AppState>,
    doc: SfxDocument,
) -> Result<SfxPreviewResult, String> {
    let sr = state.engine.sample_rate();
    let pcm = sfx::synthesize_sfx(&doc, sr, 1.0, 1.0, 1.0, None);
    let duration_ms = ((pcm.len() / 2) as u64 * 1000) / u64::from(sr.max(1));
    let (waveform, peak) = sfx::waveform_peaks(&pcm, 128);
    state.engine.play_pcm_oneshot(pcm, sr);
    Ok(SfxPreviewResult {
        duration_ms,
        peak,
        waveform,
    })
}

#[tauri::command]
pub async fn mutate_sfx_doc(doc: SfxDocument, amount: Option<f32>) -> Result<SfxDocument, String> {
    let seed = chrono::Utc::now().timestamp_nanos_opt().unwrap_or(1337) as u64;
    Ok(sfx::mutate_sfx(&doc, amount.unwrap_or(0.22), seed))
}

#[tauri::command]
pub async fn export_sfx_doc(
    state: State<'_, AppState>,
    request: ExportSfxRequest,
) -> Result<ExportSfxResult, String> {
    let root = state.require_project_root()?;
    let overview = project::open_project(&root)?;
    let doc = sfx::load_sfx(&root, &request.slug)?;
    let sr = state.engine.sample_rate();
    let atelyr_status = request.atelyr_status;
    let root_for_sync = root.clone();

    let result = tauri::async_runtime::spawn_blocking(move || {
        sfx::export_sfx(&root, &overview.config, &doc, sr, &request)
    })
    .await
    .map_err(|e| format!("SFX export failed: {e}"))??;

    if let Some(status) = atelyr_status {
        let mut all = result.files.clone();
        if let Some(sb) = &result.soundbank_path {
            all.push(sb.clone());
        }
        let _ = atelyr::mark_exported_assets(&root_for_sync, &all, status)?;
    }

    Ok(result)
}

// ---------------------------------------------------------------------------
// Atelyr `.atelyr/assets-meta.json` Sync commands (Phase 3A)
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn get_atelyr_status(state: State<'_, AppState>) -> Result<AtelyrSyncSummary, String> {
    let root = state.require_project_root()?;
    let overview = project::open_project(&root)?;
    Ok(atelyr::inspect_atelyr_audio(&root, &overview.config.export_dir))
}

#[tauri::command]
pub async fn sync_atelyr_assets(
    state: State<'_, AppState>,
    status: AtelyrAssetStatus,
) -> Result<AtelyrSyncSummary, String> {
    let root = state.require_project_root()?;
    let overview = project::open_project(&root)?;
    let _ = atelyr::sync_export_dir(&root, &overview.config.export_dir, status)?;
    Ok(atelyr::inspect_atelyr_audio(&root, &overview.config.export_dir))
}

// ---------------------------------------------------------------------------
// Vector PDF Score Export command (Phase 3C)
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn export_score_pdf(
    state: State<'_, AppState>,
    dest_path: Option<String>,
    file_name: String,
    pdf_bytes: Vec<u8>,
) -> Result<String, String> {
    if pdf_bytes.is_empty() || !pdf_bytes.starts_with(b"%PDF-") {
        return Err("Invalid PDF payload".to_string());
    }
    let out = if let Some(explicit) = dest_path.filter(|s| !s.trim().is_empty()) {
        PathBuf::from(explicit)
    } else {
        let root = state.require_project_root()?;
        let overview = project::open_project(&root)?;
        let safe_name = file_name
            .replace(['/', '\\'], "_")
            .trim()
            .to_string();
        let name = if safe_name.is_empty() {
            "score.pdf".to_string()
        } else if safe_name.to_ascii_lowercase().ends_with(".pdf") {
            safe_name
        } else {
            format!("{safe_name}.pdf")
        };
        project::resolve_export_path(&root, &overview.config.export_dir, &format!("scores/{name}"))?
    };
    atomic_write(&out, &pdf_bytes)?;
    Ok(out.to_string_lossy().into_owned())
}

// ---------------------------------------------------------------------------
// USB-MIDI Input & Quantized Recording commands (Phase 2C)
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn list_midi_ports() -> Result<Vec<MidiPortInfo>, String> {
    Ok(midi_input::list_ports())
}

#[tauri::command]
pub async fn get_midi_input_status(state: State<'_, AppState>) -> Result<MidiInputStatus, String> {
    Ok(state.midi_input.status())
}

#[tauri::command]
pub async fn connect_midi_port(
    state: State<'_, AppState>,
    port_id: String,
) -> Result<MidiInputStatus, String> {
    let status = state.midi_input.connect(&port_id)?;
    state.engine.set_live_synth(status.monitoring);
    Ok(status)
}

#[tauri::command]
pub async fn disconnect_midi_port(state: State<'_, AppState>) -> Result<MidiInputStatus, String> {
    state.engine.set_live_synth(false);
    Ok(state.midi_input.disconnect())
}

#[tauri::command]
pub async fn set_midi_monitoring(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<MidiInputStatus, String> {
    state.engine.set_live_synth(enabled);
    Ok(state.midi_input.set_monitoring(enabled))
}

#[tauri::command]
pub async fn start_midi_recording(state: State<'_, AppState>) -> Result<MidiInputStatus, String> {
    state.midi_input.start_recording()
}

#[tauri::command]
pub async fn stop_midi_recording_to_pattern(
    state: State<'_, AppState>,
    bpm: u32,
    grid_ticks: u32,
    total_ticks: u32,
) -> Result<Vec<PatternNote>, String> {
    state
        .midi_input
        .stop_recording_quantized(bpm, grid_ticks, total_ticks)
}

#[tauri::command]
pub async fn cancel_midi_recording(state: State<'_, AppState>) -> Result<MidiInputStatus, String> {
    Ok(state.midi_input.cancel_recording())
}

#[tauri::command]
pub async fn play_metronome_click(state: State<'_, AppState>, accent: bool) -> Result<(), String> {
    let sr = state.engine.sample_rate().max(8_000);
    let len_frames = ((sr as f32) * 0.024).round() as usize;
    let freq = if accent { 1320.0f32 } else { 880.0f32 };
    let gain = if accent { 0.42f32 } else { 0.28f32 };
    let mut pcm = Vec::with_capacity(len_frames * 2);
    for i in 0..len_frames {
        let t = (i as f32) / (sr as f32);
        let env = (-t * 160.0).exp() * (i as f32 / 12.0).min(1.0);
        let s = (std::f32::consts::TAU * freq * t).sin() * env * gain;
        pcm.push(s);
        pcm.push(s);
    }
    state.engine.play_pcm_oneshot(pcm, sr);
    Ok(())
}

#[tauri::command]
pub async fn configure_midi_monitor_track(
    state: State<'_, AppState>,
    program: u8,
    is_percussion: bool,
    engine: TrackEngine,
    chiptune_patch: Option<ChiptunePatch>,
) -> Result<(), String> {
    let ch = if is_percussion { 9u8 } else { 0u8 };
    let ch_engine = if matches!(engine, TrackEngine::Chiptune) {
        ChannelEngine::Chiptune(chiptune_patch.unwrap_or_default())
    } else {
        ChannelEngine::Soundfont
    };
    state.engine.set_channel_engines(&[(ch, ch_engine)]);
    state.engine.set_channel_mix(&[(ch, 108, false)]);
    if !is_percussion && !matches!(engine, TrackEngine::Chiptune) {
        state.engine.send_live_midi(&[0xC0 | ch, program.min(127)]);
    }
    Ok(())
}
