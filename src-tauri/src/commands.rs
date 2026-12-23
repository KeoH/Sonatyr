//! Tauri IPC command surface for Sonatyr Phase 0.

use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};

use sonatyr_core::audio_engine::{render_events_to_wav, AudioEngine};
use sonatyr_core::midi::{instrument_preview_events, note_preview_events};
use sonatyr_core::models::{
    AppInfo, AudioStatus, FolderCheckResult, MachineConfig, ProjectConfig, ProjectOverview,
    SongDocument, SongSummary, SoundfontCandidate,
};
use sonatyr_core::project;
use sonatyr_core::soundfont;
use tauri::State;

use crate::config::{self, AppDirs};

pub struct AppState {
    pub dirs: AppDirs,
    pub engine: Arc<AudioEngine>,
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
) -> Result<(), String> {
    let (events, duration_us) = note_preview_events(key, program, velocity, 420);
    state
        .engine
        .play_sequence(&format!("note:{key}"), events, duration_us, 0)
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
