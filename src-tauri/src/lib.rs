mod commands;
mod config;

use std::sync::{Arc, RwLock};

use commands::AppState;
use config::AppDirs;
use sonatyr_core::audio_engine::AudioEngine;
use sonatyr_core::sf2_builder;
use sonatyr_core::soundfont;
use tauri::{Emitter, Manager};

pub const EVENT_PLAYBACK_PROGRESS: &str = "playback-progress";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let dirs = AppDirs::default_location();
            if let Err(e) = dirs.ensure_dirs() {
                log::error!("Failed to initialize app dirs: {e}");
            }
            if let Err(e) = sf2_builder::ensure_soundfont(&dirs.builtin_sf2) {
                log::error!("Failed to ensure built-in SoundFont: {e}");
            }
            let machine_config = config::load_config(&dirs);
            let preferred_sf2 = soundfont::preferred(
                &dirs.assets_dir,
                &dirs.builtin_sf2,
                machine_config.soundfont_path.as_deref(),
            );

            let app_handle = app.handle().clone();
            let emitter = Arc::new(move |progress| {
                let _ = app_handle.emit(EVENT_PLAYBACK_PROGRESS, progress);
            });
            let engine = Arc::new(AudioEngine::new(&preferred_sf2, emitter));

            app.manage(AppState {
                dirs,
                engine,
                machine_config: RwLock::new(machine_config),
                active_project_root: RwLock::new(None),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_app_info,
            commands::get_machine_config,
            commands::set_language,
            commands::remove_recent_project,
            commands::list_soundfonts,
            commands::get_audio_status,
            commands::select_soundfont,
            commands::preview_note,
            commands::preview_instrument,
            commands::stop_playback,
            commands::export_test_wav,
            commands::check_game_folder,
            commands::init_game_project,
            commands::open_game_project,
            commands::close_game_project,
            commands::update_project_config,
            commands::list_songs,
            commands::create_song,
            commands::get_song,
            commands::delete_song,
            commands::get_song_bundle,
            commands::save_song_doc,
            commands::save_pattern_doc,
            commands::delete_pattern_doc,
            commands::play_song,
            commands::update_song_mix,
            commands::play_pattern,
            commands::list_chiptune_presets,
            commands::preview_chiptune_note,
            commands::pause_playback,
            commands::seek_playback,
            commands::get_encoder_capabilities,
            commands::export_song,
            commands::list_sfx,
            commands::get_sfx,
            commands::create_sfx_from_preset,
            commands::save_sfx_doc,
            commands::delete_sfx_doc,
            commands::preview_sfx,
            commands::mutate_sfx_doc,
            commands::export_sfx_doc,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Sonatyr");
}
