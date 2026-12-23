//! `sonatyr-core` — Tauri-independent audio synthesis (SoundFont + Chiptune), MIDI,
//! WAV/OGG/MP3 export, adaptive song sequencing, and modular `.sonatyr/` JSON project storage.

pub mod atelyr;
pub mod audio_engine;
pub mod chiptune;
pub mod exporter;
pub mod fs_util;
pub mod midi;
pub mod midi_input;
pub mod models;
pub mod project;
pub mod sequencer;
pub mod sf2_builder;
pub mod sfx;
pub mod soundfont;
pub mod wav;

pub use atelyr::{
    has_atelyr_workspace, inspect_atelyr_audio, mark_exported_assets, sync_export_dir,
    AtelyrAssetRecord, AtelyrAssetsMetaFile, ASSETS_META_FILE, ATELYR_DIR,
};
pub use audio_engine::{
    render_events_offline, render_events_offline_with_engines, render_events_to_wav,
    render_file_offline, AudioEngine, ProgressEmitter, MAX_PLAYBACK_RATE, MIN_PLAYBACK_RATE,
};
pub use chiptune::{chiptune_presets, ChiptuneSynth};
pub use exporter::{
    detect_encoder_capabilities, export_song_bundle, render_linear_pcm,
    render_linear_pcm_with_engines, render_loop_wrapped_pcm,
    render_loop_wrapped_pcm_with_engines, write_audio_file,
};
pub use midi::{
    instrument_preview_events, midi_duration_ms, note_preview_events,
    note_preview_events_on_channel, read_initial_bpm, read_timed_events, write_smf,
    write_smf_multitrack, TimedMidiEvent, TICKS_PER_QUARTER,
};
pub use midi_input::{
    list_ports as list_midi_ports, parse_live_note_event, quantize_events_to_notes,
    MidiInputEngine, SIMULATOR_PORT_ID, SIMULATOR_PORT_NAME,
};
pub use models::*;
pub use project::{
    create_song, delete_pattern, delete_song, has_sonatyr_project, init_project, list_songs,
    load_pattern, load_song, load_song_bundle, open_project, resolve_export_path, save_pattern,
    save_song, slugify, update_project_config, CACHE_DIR, PROJECT_FILE, SFX_DIR, SONATYR_DIR,
    SONGS_DIR,
};
pub use sequencer::{
    assign_track_channels, bar_ticks, build_channel_engines, build_channel_mix,
    build_multitrack_midi, build_pattern_events, build_song_events, song_loop_range_us,
    song_total_bars, ticks_to_us, GM_PERCUSSION_CHANNEL,
};
pub use sfx::{
    delete_sfx, export_sfx, list_sfx, load_sfx, mutate_sfx, preset_sfx, save_sfx, synthesize_sfx,
    waveform_peaks,
};
