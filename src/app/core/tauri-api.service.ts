import { Injectable } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { listen, UnlistenFn } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import {
  AppInfo,
  AudioStatus,
  EVENT_PLAYBACK_PROGRESS,
  FolderCheckResult,
  MachineConfig,
  PlaybackProgress,
  ProjectConfig,
  ProjectOverview,
  SongDocument,
  SongSummary,
  SoundfontCandidate,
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

  previewNote(key: number, program: number, velocity = 96): Promise<void> {
    return this.call<void>('preview_note', { key, program, velocity });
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
}
