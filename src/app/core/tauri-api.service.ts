import { Injectable } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { listen, UnlistenFn } from '@tauri-apps/api/event';
import { open, save } from '@tauri-apps/plugin-dialog';
import {
  AppInfo,
  AtelyrAssetStatus,
  AtelyrSyncSummary,
  AudioStatus,
  ChiptunePatch,
  ChiptunePreset,
  EncoderCapabilities,
  EVENT_MIDI_LIVE_NOTE,
  EVENT_PLAYBACK_PROGRESS,
  ExportSfxRequest,
  ExportSfxResult,
  ExportSongRequest,
  ExportSongResult,
  FolderCheckResult,
  MachineConfig,
  MidiInputStatus,
  MidiLiveNoteEvent,
  MidiPortInfo,
  PatternDocument,
  PatternNote,
  PlaybackProgress,
  ProjectConfig,
  ProjectOverview,
  SfxCategory,
  SfxDocument,
  SfxPreviewResult,
  SfxSummary,
  SongBundle,
  SongDocument,
  SongSummary,
  SoundfontCandidate,
  TrackEngine,
} from './models';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

@Injectable({ providedIn: 'root' })
export class TauriApiService {
  readonly available = isTauriRuntime();

  private call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
    if (!this.available) {
      return Promise.reject(new Error('Tauri runtime is not available'));
    }
    return invoke<T>(cmd, args);
  }

  getAppInfo(): Promise<AppInfo> {
    return this.call<AppInfo>('get_app_info');
  }

  getMachineConfig(): Promise<MachineConfig> {
    return this.call<MachineConfig>('get_machine_config');
  }

  setLanguage(language: string | null): Promise<MachineConfig> {
    return this.call<MachineConfig>('set_language', { language });
  }

  removeRecentProject(path: string): Promise<MachineConfig> {
    return this.call<MachineConfig>('remove_recent_project', { path });
  }

  listSoundfonts(): Promise<SoundfontCandidate[]> {
    return this.call<SoundfontCandidate[]>('list_soundfonts');
  }

  getAudioStatus(): Promise<AudioStatus> {
    return this.call<AudioStatus>('get_audio_status');
  }

  selectSoundfont(path: string): Promise<AudioStatus> {
    return this.call<AudioStatus>('select_soundfont', { path });
  }

  previewNote(key: number, program: number, velocity = 96, isPercussion = false): Promise<void> {
    return this.call<void>('preview_note', { key, program, velocity, isPercussion });
  }

  previewInstrument(program: number): Promise<void> {
    return this.call<void>('preview_instrument', { program });
  }

  stopPlayback(): Promise<void> {
    return this.call<void>('stop_playback');
  }

  exportTestWav(program: number, fileName?: string): Promise<string> {
    return this.call<string>('export_test_wav', { program, fileName: fileName ?? null });
  }

  checkGameFolder(path: string): Promise<FolderCheckResult> {
    return this.call<FolderCheckResult>('check_game_folder', { path });
  }

  initGameProject(
    path: string,
    name: string,
    exportDir: string,
    createStarterSong: boolean,
  ): Promise<ProjectOverview> {
    return this.call<ProjectOverview>('init_game_project', {
      path,
      name,
      exportDir,
      createStarterSong,
    });
  }

  openGameProject(path: string): Promise<ProjectOverview> {
    return this.call<ProjectOverview>('open_game_project', { path });
  }

  closeGameProject(): Promise<void> {
    return this.call<void>('close_game_project');
  }

  updateProjectConfig(config: ProjectConfig): Promise<ProjectConfig> {
    return this.call<ProjectConfig>('update_project_config', { config });
  }

  listSongs(): Promise<SongSummary[]> {
    return this.call<SongSummary[]>('list_songs');
  }

  createSong(title: string, bpm: number): Promise<SongDocument> {
    return this.call<SongDocument>('create_song', { title, bpm });
  }

  getSong(slug: string): Promise<SongDocument> {
    return this.call<SongDocument>('get_song', { slug });
  }

  deleteSong(slug: string): Promise<void> {
    return this.call<void>('delete_song', { slug });
  }

  getSongBundle(slug: string): Promise<SongBundle> {
    return this.call<SongBundle>('get_song_bundle', { slug });
  }

  saveSongDoc(song: SongDocument): Promise<void> {
    return this.call<void>('save_song_doc', { song });
  }

  savePatternDoc(slug: string, pattern: PatternDocument): Promise<void> {
    return this.call<void>('save_pattern_doc', { slug, pattern });
  }

  deletePatternDoc(slug: string, patternId: string): Promise<void> {
    return this.call<void>('delete_pattern_doc', { slug, patternId });
  }

  playSong(
    bundle: SongBundle,
    sceneVolumes: Record<string, number> | null,
    startMs = 0,
    loopEnabled = true,
  ): Promise<void> {
    return this.call<void>('play_song', {
      bundle,
      sceneVolumes,
      startMs,
      loopEnabled,
    });
  }

  updateSongMix(song: SongDocument, sceneVolumes: Record<string, number> | null): Promise<void> {
    return this.call<void>('update_song_mix', { song, sceneVolumes });
  }

  listChiptunePresets(): Promise<ChiptunePreset[]> {
    return this.call<ChiptunePreset[]>('list_chiptune_presets');
  }

  previewChiptuneNote(key: number, patch: ChiptunePatch, velocity = 100): Promise<void> {
    return this.call<void>('preview_chiptune_note', { key, patch, velocity });
  }

  playPattern(
    pattern: PatternDocument,
    bpm: number,
    timeSigNum: number,
    timeSigDen: number,
    gmProgram: number,
    isPercussion: boolean,
    loopEnabled = true,
    engine?: TrackEngine,
    chiptunePatch?: ChiptunePatch | null,
  ): Promise<void> {
    return this.call<void>('play_pattern', {
      pattern,
      bpm,
      timeSigNum,
      timeSigDen,
      gmProgram,
      isPercussion,
      loopEnabled,
      engine: engine ?? null,
      chiptunePatch: chiptunePatch ?? null,
    });
  }

  pausePlayback(): Promise<void> {
    return this.call<void>('pause_playback');
  }

  seekPlayback(positionMs: number): Promise<void> {
    return this.call<void>('seek_playback', { positionMs });
  }

  getEncoderCapabilities(): Promise<EncoderCapabilities> {
    return this.call<EncoderCapabilities>('get_encoder_capabilities');
  }

  exportSong(request: ExportSongRequest): Promise<ExportSongResult> {
    return this.call<ExportSongResult>('export_song', { request });
  }

  listSfx(): Promise<SfxSummary[]> {
    return this.call<SfxSummary[]>('list_sfx');
  }

  getSfx(slug: string): Promise<SfxDocument> {
    return this.call<SfxDocument>('get_sfx', { slug });
  }

  createSfxFromPreset(category: SfxCategory, name?: string): Promise<SfxDocument> {
    return this.call<SfxDocument>('create_sfx_from_preset', { category, name: name ?? null });
  }

  saveSfxDoc(doc: SfxDocument): Promise<void> {
    return this.call<void>('save_sfx_doc', { doc });
  }

  deleteSfxDoc(slug: string): Promise<void> {
    return this.call<void>('delete_sfx_doc', { slug });
  }

  previewSfx(doc: SfxDocument): Promise<SfxPreviewResult> {
    return this.call<SfxPreviewResult>('preview_sfx', { doc });
  }

  mutateSfxDoc(doc: SfxDocument, amount?: number): Promise<SfxDocument> {
    return this.call<SfxDocument>('mutate_sfx_doc', { doc, amount: amount ?? null });
  }

  exportSfxDoc(request: ExportSfxRequest): Promise<ExportSfxResult> {
    return this.call<ExportSfxResult>('export_sfx_doc', { request });
  }

  getAtelyrStatus(): Promise<AtelyrSyncSummary> {
    return this.call<AtelyrSyncSummary>('get_atelyr_status');
  }

  syncAtelyrAssets(status: AtelyrAssetStatus): Promise<AtelyrSyncSummary> {
    return this.call<AtelyrSyncSummary>('sync_atelyr_assets', { status });
  }

  exportScorePdf(
    pdfBytes: Uint8Array,
    fileName: string,
    destPath: string | null = null,
  ): Promise<string> {
    return this.call<string>('export_score_pdf', {
      destPath,
      fileName,
      pdfBytes: Array.from(pdfBytes),
    });
  }

  async pickSavePdfPath(title: string, defaultName: string): Promise<string | null> {
    if (!this.available) {
      return null;
    }
    const result = await save({
      title,
      defaultPath: defaultName,
      filters: [{ name: 'PDF Score', extensions: ['pdf'] }],
    });
    return typeof result === 'string' ? result : null;
  }

  listMidiPorts(): Promise<MidiPortInfo[]> {
    return this.call<MidiPortInfo[]>('list_midi_ports');
  }

  getMidiInputStatus(): Promise<MidiInputStatus> {
    return this.call<MidiInputStatus>('get_midi_input_status');
  }

  connectMidiPort(portId: string): Promise<MidiInputStatus> {
    return this.call<MidiInputStatus>('connect_midi_port', { portId });
  }

  disconnectMidiPort(): Promise<MidiInputStatus> {
    return this.call<MidiInputStatus>('disconnect_midi_port');
  }

  setMidiMonitoring(enabled: boolean): Promise<MidiInputStatus> {
    return this.call<MidiInputStatus>('set_midi_monitoring', { enabled });
  }

  startMidiRecording(): Promise<MidiInputStatus> {
    return this.call<MidiInputStatus>('start_midi_recording');
  }

  stopMidiRecordingToPattern(
    bpm: number,
    gridTicks: number,
    totalTicks: number,
  ): Promise<PatternNote[]> {
    return this.call<PatternNote[]>('stop_midi_recording_to_pattern', {
      bpm,
      gridTicks,
      totalTicks,
    });
  }

  cancelMidiRecording(): Promise<MidiInputStatus> {
    return this.call<MidiInputStatus>('cancel_midi_recording');
  }

  playMetronomeClick(accent: boolean): Promise<void> {
    return this.call<void>('play_metronome_click', { accent });
  }

  configureMidiMonitorTrack(
    program: number,
    isPercussion: boolean,
    engine: TrackEngine,
    chiptunePatch: ChiptunePatch | null,
  ): Promise<void> {
    return this.call<void>('configure_midi_monitor_track', {
      program,
      isPercussion,
      engine,
      chiptunePatch,
    });
  }

  async pickFolder(title: string): Promise<string | null> {
    if (!this.available) {
      return null;
    }
    const result = await open({ directory: true, multiple: false, title });
    return typeof result === 'string' ? result : null;
  }

  async pickSoundfontFile(title: string): Promise<string | null> {
    if (!this.available) {
      return null;
    }
    const result = await open({
      directory: false,
      multiple: false,
      title,
      filters: [{ name: 'SoundFont 2', extensions: ['sf2'] }],
    });
    return typeof result === 'string' ? result : null;
  }

  async onPlaybackProgress(handler: (p: PlaybackProgress) => void): Promise<UnlistenFn | null> {
    if (!this.available) {
      return null;
    }
    return listen<PlaybackProgress>(EVENT_PLAYBACK_PROGRESS, (event) => handler(event.payload));
  }

  async onMidiLiveNote(handler: (ev: MidiLiveNoteEvent) => void): Promise<UnlistenFn | null> {
    if (!this.available) {
      return null;
    }
    return listen<MidiLiveNoteEvent>(EVENT_MIDI_LIVE_NOTE, (event) => handler(event.payload));
  }
}
