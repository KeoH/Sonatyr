mod commands;
mod config;

use std::sync::{Arc, RwLock};

use commands::AppState;
use config::AppDirs;
use sonatyr_core::audio_engine::AudioEngine;
use sonatyr_core::midi_input::MidiInputEngine;
use sonatyr_core::sf2_builder;
use sonatyr_core::soundfont;
use tauri::{Emitter, Manager};

pub const EVENT_PLAYBACK_PROGRESS: &str = "playback-progress";
pub const EVENT_MIDI_LIVE_NOTE: &str = "midi-live-note";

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
            engine.set_live_synth(true);

            let engine_midi = Arc::clone(&engine);
            let app_handle_midi = app.handle().clone();
            let midi_input = Arc::new(MidiInputEngine::new(Arc::new(move |raw, note_ev| {
                engine_midi.send_live_midi(raw);
                if let Some(ev) = note_ev {
                    let _ = app_handle_midi.emit(EVENT_MIDI_LIVE_NOTE, ev);
                }
            })));

            app.manage(AppState {
                dirs,
                engine,
                midi_input,
                machine_config: RwLock::new(machine_config),
                active_project_root: RwLock::new(None),
            });

            if let Some(win) = app.get_webview_window("main") {
                if let Some(icon) = app.default_window_icon().cloned() {
                    let _ = win.set_icon(icon);
                }
            }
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
            commands::list_midi_ports,
            commands::get_midi_input_status,
            commands::connect_midi_port,
            commands::disconnect_midi_port,
            commands::set_midi_monitoring,
            commands::start_midi_recording,
            commands::stop_midi_recording_to_pattern,
            commands::cancel_midi_recording,
            commands::play_metronome_click,
            commands::configure_midi_monitor_track,
            commands::get_atelyr_status,
            commands::sync_atelyr_assets,
            commands::export_score_pdf,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Sonatyr");
}
