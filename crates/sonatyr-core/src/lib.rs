//! `sonatyr-core` — Tauri-independent audio synthesis, MIDI, SoundFont, WAV export,
//! and modular `.sonatyr/` JSON project storage for Sonatyr.
//!
//! Designed to be reused by:
//! - the Sonatyr Tauri desktop studio (`src-tauri`),
//! - a future headless CLI / MCP server,
//! - and future direct runtime playback in Divyr.

pub mod audio_engine;
pub mod fs_util;
pub mod midi;
pub mod models;
pub mod project;
pub mod sf2_builder;
pub mod soundfont;
pub mod wav;

pub use audio_engine::{
    render_events_offline, render_events_to_wav, render_file_offline, AudioEngine, ProgressEmitter,
    MAX_PLAYBACK_RATE, MIN_PLAYBACK_RATE,
};
pub use midi::{
    instrument_preview_events, midi_duration_ms, note_preview_events, read_initial_bpm,
    read_timed_events, write_smf, write_smf_multitrack, TimedMidiEvent, TICKS_PER_QUARTER,
};
pub use models::*;
pub use project::{
    create_song, delete_song, has_sonatyr_project, init_project, list_songs, load_pattern,
    load_song, open_project, resolve_export_path, save_pattern, save_song, slugify,
    update_project_config, CACHE_DIR, PROJECT_FILE, SFX_DIR, SONATYR_DIR, SONGS_DIR,
};
