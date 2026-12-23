//! Shared DTOs and `.sonatyr/` project schemas (mirrored verbatim in `src/app/core/models.ts`).
//! All fields use `snake_case` on both Rust and TypeScript sides.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

pub const PROJECT_SCHEMA_VERSION: u32 = 1;
pub const SONG_SCHEMA_VERSION: u32 = 1;
pub const PATTERN_SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum ExportFormat {
    #[default]
    Wav,
    Mp3,
    Ogg,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectConfig {
    pub schema_version: u32,
    pub name: String,
    pub export_dir: String,
    pub default_export_format: ExportFormat,
    pub default_bpm: u32,
    pub default_soundfont: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SongSummary {
    pub id: String,
    pub slug: String,
    pub title: String,
    pub bpm: u32,
    pub time_sig_num: u8,
    pub time_sig_den: u8,
    pub track_count: usize,
    pub stem_count: usize,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectOverview {
    pub root_path: String,
    pub config: ProjectConfig,
    pub songs: Vec<SongSummary>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StemDef {
    pub id: String,
    pub name: String,
    pub color: String,
    pub default_volume: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SceneDef {
    pub id: String,
    pub name: String,
    pub stem_volumes: BTreeMap<String, f32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum TrackEngine {
    #[default]
    Soundfont,
    Chiptune,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ClipDef {
    pub id: String,
    pub pattern_id: String,
    pub start_bar: u32,
    pub repeats: u32,
    pub transpose: i8,
    #[serde(default)]
    pub muted: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ChipWaveform {
    Pulse12,
    #[default]
    Pulse25,
    Pulse50,
    Triangle,
    Sawtooth,
    Sine,
    Noise,
    Fm2Op,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChiptunePatch {
    pub waveform: ChipWaveform,
    pub attack_ms: f32,
    pub decay_ms: f32,
    pub sustain: f32,
    pub release_ms: f32,
    pub vibrato_rate_hz: f32,
    pub vibrato_depth_cents: f32,
    #[serde(default)]
    pub arp_semitones: Vec<i8>,
    pub arp_rate_hz: f32,
    pub fm_ratio: f32,
    pub fm_index: f32,
    pub bitcrush_bits: u8,
    pub sample_hold: u8,
}

impl Default for ChiptunePatch {
    fn default() -> Self {
        Self {
            waveform: ChipWaveform::Pulse25,
            attack_ms: 4.0,
            decay_ms: 90.0,
            sustain: 0.65,
            release_ms: 110.0,
            vibrato_rate_hz: 5.5,
            vibrato_depth_cents: 10.0,
            arp_semitones: Vec::new(),
            arp_rate_hz: 30.0,
            fm_ratio: 2.0,
            fm_index: 1.8,
            bitcrush_bits: 0,
            sample_hold: 1,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChiptunePreset {
    pub id: String,
    pub name: String,
    pub patch: ChiptunePatch,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub enum ChannelEngine {
    #[default]
    Soundfont,
    Chiptune(ChiptunePatch),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TrackDef {
    pub id: String,
    pub name: String,
    pub stem_id: String,
    pub engine: TrackEngine,
    pub gm_program: u8,
    pub is_percussion: bool,
    pub volume: u8,
    pub pan: i8,
    pub muted: bool,
    pub solo: bool,
    pub pattern_ids: Vec<String>,
    #[serde(default)]
    pub clips: Vec<ClipDef>,
    #[serde(default)]
    pub chiptune_patch: Option<ChiptunePatch>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SongDocument {
    pub schema_version: u32,
    pub id: String,
    pub slug: String,
    pub title: String,
    pub bpm: u32,
    pub time_sig_num: u8,
    pub time_sig_den: u8,
    pub key_fifths: i8,
    pub intro_bars: u32,
    pub loop_start_bar: u32,
    pub loop_end_bar: u32,
    pub export_subpath: String,
    pub stems: Vec<StemDef>,
    pub scenes: Vec<SceneDef>,
    pub tracks: Vec<TrackDef>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum PatternClef {
    #[default]
    Treble,
    Bass,
    Grand,
    Percussion,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PatternNote {
    pub id: String,
    pub tick: u32,
    pub duration: u32,
    pub key: u8,
    pub velocity: u8,
    pub voice: u8,
    #[serde(default)]
    pub accidental: Option<String>,
    #[serde(default)]
    pub tie_next: bool,
    #[serde(default)]
    pub arpeggio: bool,
    #[serde(default)]
    pub staff: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SongBundle {
    pub song: SongDocument,
    pub patterns: BTreeMap<String, PatternDocument>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ExportMode {
    FullMix,
    #[default]
    AdaptiveStems,
    Midi,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum AtelyrAssetStatus {
    #[default]
    Placeholder,
    Final,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AtelyrSyncSummary {
    pub has_atelyr: bool,
    pub meta_path: String,
    pub tracked_audio_count: usize,
    pub placeholder_count: usize,
    pub final_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExportSongRequest {
    pub slug: String,
    pub format: ExportFormat,
    pub mode: ExportMode,
    pub seamless_loop: bool,
    pub include_intro: bool,
    pub write_manifest: bool,
    pub target_subpath: Option<String>,
    #[serde(default)]
    pub atelyr_status: Option<AtelyrAssetStatus>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExportSongResult {
    pub output_dir: String,
    pub files: Vec<String>,
    pub manifest_path: Option<String>,
    pub sample_rate: u32,
    pub loop_start_sample: u64,
    pub loop_end_sample: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DivyrManifest {
    pub schema_version: u32,
    pub name: String,
    pub title: String,
    pub bpm: u32,
    pub time_signature: [u8; 2],
    pub sample_rate: u32,
    pub loop_start_sample: u64,
    pub loop_end_sample: u64,
    pub stems: BTreeMap<String, String>,
    pub scenes: BTreeMap<String, BTreeMap<String, f32>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EncoderCapabilities {
    pub wav: bool,
    pub midi: bool,
    pub ogg: bool,
    pub mp3: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PatternDocument {
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    pub bars: u32,
    pub clef: PatternClef,
    pub notes: Vec<PatternNote>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SoundfontCandidate {
    pub path: String,
    pub name: String,
    pub size_bytes: u64,
    pub is_builtin: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlaybackProgress {
    pub key: String,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub is_playing: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AudioStatus {
    pub soundfont_path: String,
    pub soundfont_name: String,
    pub is_builtin: bool,
    pub gm_programs: Vec<u8>,
    pub sample_rate: u32,
    pub has_audio_device: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecentProject {
    pub path: String,
    pub name: String,
    pub last_opened_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct MachineConfig {
    pub recent_projects: Vec<RecentProject>,
    pub soundfont_path: Option<String>,
    pub language: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub description: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FolderCheckResult {
    pub path: String,
    pub exists: bool,
    pub has_project: bool,
    pub project_name: Option<String>,
    pub suggested_name: String,
}

// ---------------------------------------------------------------------------
// Procedural SFX Studio (Phase 2B)
// ---------------------------------------------------------------------------

pub const SFX_SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum SfxWaveform {
    #[default]
    Square,
    Sine,
    Saw,
    Triangle,
    Noise,
    Metallic,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum SfxCategory {
    Jump,
    Coin,
    Laser,
    Hit,
    Explosion,
    Powerup,
    UiClick,
    Footstep,
    Door,
    #[default]
    Custom,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SfxLayer {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub waveform: SfxWaveform,
    pub duty_cycle: f32,
    pub delay_ms: f32,
    pub duration_ms: f32,
    pub start_freq_hz: f32,
    pub end_freq_hz: f32,
    pub freq_curve: f32, // 0.25..4.0 (1.0 = linear)
    pub attack_ms: f32,
    pub decay_ms: f32,
    pub sustain: f32,
    pub release_ms: f32,
    pub vibrato_hz: f32,
    pub vibrato_depth: f32,
    pub lowpass_hz: f32,
    pub highpass_hz: f32,
    pub bitcrush_bits: u8,
    pub gain: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SfxVariationConfig {
    pub count: u8,
    pub pitch_jitter_pct: f32,
    pub duration_jitter_pct: f32,
    pub cutoff_jitter_pct: f32,
    pub volume_jitter_pct: f32,
    pub cooldown_ms: u32,
    pub max_voices: u8,
}

impl Default for SfxVariationConfig {
    fn default() -> Self {
        Self {
            count: 5,
            pitch_jitter_pct: 6.0,
            duration_jitter_pct: 5.0,
            cutoff_jitter_pct: 10.0,
            volume_jitter_pct: 8.0,
            cooldown_ms: 40,
            max_voices: 4,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SfxDocument {
    pub schema_version: u32,
    pub id: String,
    pub slug: String,
    pub name: String,
    pub category: SfxCategory,
    pub seed: u64,
    pub master_gain: f32,
    pub layers: Vec<SfxLayer>,
    pub variation: SfxVariationConfig,
    pub export_subpath: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SfxSummary {
    pub id: String,
    pub slug: String,
    pub name: String,
    pub category: SfxCategory,
    pub layer_count: usize,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SfxPreviewResult {
    pub duration_ms: u64,
    pub peak: f32,
    pub waveform: Vec<f32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExportSfxRequest {
    pub slug: String,
    pub format: ExportFormat,
    pub batch_variations: bool,
    pub write_soundbank: bool,
    pub target_subpath: Option<String>,
    #[serde(default)]
    pub atelyr_status: Option<AtelyrAssetStatus>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExportSfxResult {
    pub output_dir: String,
    pub files: Vec<String>,
    pub soundbank_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DivyrSoundbank {
    pub schema_version: u32,
    pub name: String,
    pub strategy: String,
    pub files: Vec<String>,
    pub volume_range: [f32; 2],
    pub pitch_range: [f32; 2],
    pub cooldown_ms: u32,
    pub max_voices: u8,
}

// ---------------------------------------------------------------------------
// USB-MIDI Input & Live Recording (Phase 2C)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MidiPortInfo {
    pub id: String,
    pub name: String,
    pub is_virtual: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MidiLiveNoteEvent {
    pub key: u8,
    pub velocity: u8,
    pub is_note_on: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct MidiInputStatus {
    pub connected_port: Option<String>,
    pub monitoring: bool,
    pub recording: bool,
}
