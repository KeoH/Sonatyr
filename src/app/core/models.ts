/**
 * Exact snake_case mirror of `crates/sonatyr-core/src/models.ts` (Rust).
 */

export type ExportFormat = 'wav' | 'mp3' | 'ogg';
export type ExportMode = 'full_mix' | 'adaptive_stems' | 'midi';
export type TrackEngine = 'soundfont' | 'chiptune';
export type PatternClef = 'treble' | 'bass' | 'grand' | 'percussion';
export type ChipWaveform =
  | 'pulse12'
  | 'pulse25'
  | 'pulse50'
  | 'triangle'
  | 'sawtooth'
  | 'sine'
  | 'noise'
  | 'fm2_op';

export interface ChiptunePatch {
  waveform: ChipWaveform;
  attack_ms: number;
  decay_ms: number;
  sustain: number;
  release_ms: number;
  vibrato_rate_hz: number;
  vibrato_depth_cents: number;
  arp_semitones: number[];
  arp_rate_hz: number;
  fm_ratio: number;
  fm_index: number;
  bitcrush_bits: number;
  sample_hold: number;
}

export interface ChiptunePreset {
  id: string;
  name: string;
  patch: ChiptunePatch;
}

export interface ProjectConfig {
  schema_version: number;
  name: string;
  export_dir: string;
  default_export_format: ExportFormat;
  default_bpm: number;
  default_soundfont: string | null;
  created_at: string;
  updated_at: string;
}

export interface SongSummary {
  id: string;
  slug: string;
  title: string;
  bpm: number;
  time_sig_num: number;
  time_sig_den: number;
  track_count: number;
  stem_count: number;
  updated_at: string;
}

export interface ProjectOverview {
  root_path: string;
  config: ProjectConfig;
  songs: SongSummary[];
}

export interface StemDef {
  id: string;
  name: string;
  color: string;
  default_volume: number;
}

export interface SceneDef {
  id: string;
  name: string;
  stem_volumes: Record<string, number>;
}

export interface ClipDef {
  id: string;
  pattern_id: string;
  start_bar: number;
  repeats: number;
  transpose: number;
  muted: boolean;
}

export interface TrackDef {
  id: string;
  name: string;
  stem_id: string;
  engine: TrackEngine;
  gm_program: number;
  is_percussion: boolean;
  volume: number;
  pan: number;
  muted: boolean;
  solo: boolean;
  pattern_ids: string[];
  clips: ClipDef[];
  chiptune_patch?: ChiptunePatch | null;
}

export interface SongDocument {
  schema_version: number;
  id: string;
  slug: string;
  title: string;
  bpm: number;
  time_sig_num: number;
  time_sig_den: number;
  key_fifths: number;
  intro_bars: number;
  loop_start_bar: number;
  loop_end_bar: number;
  export_subpath: string;
  stems: StemDef[];
  scenes: SceneDef[];
  tracks: TrackDef[];
  updated_at: string;
}

export interface PatternNote {
  id: string;
  tick: number;
  duration: number;
  key: number;
  velocity: number;
  voice: number;
  accidental: string | null;
  tie_next: boolean;
  arpeggio: boolean;
  staff?: string | null;
}

export interface PatternDocument {
  schema_version: number;
  id: string;
  name: string;
  bars: number;
  clef: PatternClef;
  notes: PatternNote[];
}

export interface SongBundle {
  song: SongDocument;
  patterns: Record<string, PatternDocument>;
}

export interface ExportSongRequest {
  slug: string;
  format: ExportFormat;
  mode: ExportMode;
  seamless_loop: boolean;
  include_intro: boolean;
  write_manifest: boolean;
  target_subpath: string | null;
}

export interface ExportSongResult {
  output_dir: string;
  files: string[];
  manifest_path: string | null;
  sample_rate: number;
  loop_start_sample: number;
  loop_end_sample: number;
}

export interface DivyrManifest {
  schema_version: number;
  name: string;
  title: string;
  bpm: number;
  time_signature: [number, number];
  sample_rate: number;
  loop_start_sample: number;
  loop_end_sample: number;
  stems: Record<string, string>;
  scenes: Record<string, Record<string, number>>;
}

export interface EncoderCapabilities {
  wav: boolean;
  midi: boolean;
  ogg: boolean;
  mp3: boolean;
}

export interface SoundfontCandidate {
  path: string;
  name: string;
  size_bytes: number;
  is_builtin: boolean;
}

export interface PlaybackProgress {
  key: string;
  position_ms: number;
  duration_ms: number;
  is_playing: boolean;
}

export interface AudioStatus {
  soundfont_path: string;
  soundfont_name: string;
  is_builtin: boolean;
  gm_programs: number[];
  sample_rate: number;
  has_audio_device: boolean;
}

export interface RecentProject {
  path: string;
  name: string;
  last_opened_at: string;
}

export interface MachineConfig {
  recent_projects: RecentProject[];
  soundfont_path: string | null;
  language: string | null;
}

export interface AppInfo {
  name: string;
  version: string;
  description: string;
}

export interface FolderCheckResult {
  path: string;
  exists: boolean;
  has_project: boolean;
  project_name: string | null;
  suggested_name: string;
}

export const EVENT_PLAYBACK_PROGRESS = 'playback-progress';
