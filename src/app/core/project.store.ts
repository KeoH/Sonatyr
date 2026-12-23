import { computed, inject, Injectable, signal } from '@angular/core';
import {
  FolderCheckResult,
  ProjectConfig,
  ProjectOverview,
  RecentProject,
  SongDocument,
} from './models';
import { TauriApiService } from './tauri-api.service';

const DEMO_SONG: SongDocument = {
  schema_version: 1,
  id: 'demo-main-theme',
  slug: 'main_theme',
  title: 'Main Theme',
  bpm: 120,
  time_sig_num: 4,
  time_sig_den: 4,
  key_fifths: 0,
  intro_bars: 0,
  loop_start_bar: 0,
  loop_end_bar: 4,
  export_subpath: 'music/main_theme',
  stems: [
    { id: 'base', name: 'Base', color: '#8b5cf6', default_volume: 1.0 },
    { id: 'combat', name: 'Combat', color: '#22d3ee', default_volume: 0.0 },
  ],
  scenes: [
    { id: 'exploration', name: 'Exploration', stem_volumes: { base: 1.0, combat: 0.0 } },
    { id: 'combat', name: 'Combat', stem_volumes: { base: 1.0, combat: 1.0 } },
  ],
  tracks: [
    {
      id: 'trk_chords',
      name: 'Piano Chords',
      stem_id: 'base',
      engine: 'soundfont',
      gm_program: 0,
      is_percussion: false,
      volume: 96,
      pan: -10,
      muted: false,
      solo: false,
      pattern_ids: ['pat_base_chords'],
      clips: [],
    },
    {
      id: 'trk_lead',
      name: 'Combat Lead',
      stem_id: 'combat',
      engine: 'soundfont',
      gm_program: 48,
      is_percussion: false,
      volume: 90,
      pan: 12,
      muted: false,
      solo: false,
      pattern_ids: ['pat_combat_lead'],
      clips: [],
    },
  ],
  updated_at: new Date().toISOString(),
};

@Injectable({ providedIn: 'root' })
export class ProjectStore {
  private readonly api = inject(TauriApiService);

  readonly activeProject = signal<ProjectOverview | null>(null);
  readonly activeSong = signal<SongDocument | null>(null);
  readonly recentProjects = signal<RecentProject[]>([]);
  readonly pendingInitFolder = signal<FolderCheckResult | null>(null);
  readonly isDemoMode = signal<boolean>(false);
  readonly busy = signal<boolean>(false);
  readonly error = signal<string | null>(null);

  readonly hasActiveProject = computed(() => this.activeProject() !== null);

  async loadMachineConfig(): Promise<string | null> {
    if (!this.api.available) {
      return null;
    }
    try {
      const cfg = await this.api.getMachineConfig();
      this.recentProjects.set(cfg.recent_projects);
      return cfg.language;
    } catch {
      return null;
    }
  }

  async browseAndOpenFolder(): Promise<void> {
    this.error.set(null);
    if (!this.api.available) {
      this.openDemoProject();
      return;
    }
    const picked = await this.api.pickFolder('Select game project folder');
    if (!picked) {
      return;
    }
    await this.openOrPromptInit(picked);
  }

  async openOrPromptInit(path: string): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const check = await this.api.checkGameFolder(path);
      if (check.has_project) {
        await this.openProjectPath(path);
      } else {
        this.pendingInitFolder.set(check);
      }
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    } finally {
      this.busy.set(false);
    }
  }

  cancelPendingInit(): void {
    this.pendingInitFolder.set(null);
  }

  async initProject(name: string, exportDir: string, createStarterSong: boolean): Promise<void> {
    const pending = this.pendingInitFolder();
    if (!pending) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const overview = await this.api.initGameProject(
        pending.path,
        name,
        exportDir,
        createStarterSong,
      );
      this.pendingInitFolder.set(null);
      this.isDemoMode.set(false);
      this.activeProject.set(overview);
      if (overview.songs.length > 0) {
        await this.selectSong(overview.songs[0].slug);
      } else {
        this.activeSong.set(null);
      }
      await this.loadMachineConfig();
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    } finally {
      this.busy.set(false);
    }
  }

  async openProjectPath(path: string): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const overview = await this.api.openGameProject(path);
      this.isDemoMode.set(false);
      this.activeProject.set(overview);
      if (overview.songs.length > 0) {
        await this.selectSong(overview.songs[0].slug);
      } else {
        this.activeSong.set(null);
      }
      await this.loadMachineConfig();
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    } finally {
      this.busy.set(false);
    }
  }

  openDemoProject(): void {
    const now = new Date().toISOString();
    this.pendingInitFolder.set(null);
    this.error.set(null);
    this.isDemoMode.set(true);
    this.activeProject.set({
      root_path: '/demo/starfall-rpg',
      config: {
        schema_version: 1,
        name: 'Starfall RPG (Demo)',
        export_dir: 'assets/audio',
        default_export_format: 'wav',
        default_bpm: 120,
        default_soundfont: null,
        created_at: now,
        updated_at: now,
      },
      songs: [
        {
          id: DEMO_SONG.id,
          slug: DEMO_SONG.slug,
          title: DEMO_SONG.title,
          bpm: DEMO_SONG.bpm,
          time_sig_num: DEMO_SONG.time_sig_num,
          time_sig_den: DEMO_SONG.time_sig_den,
          track_count: DEMO_SONG.tracks.length,
          stem_count: DEMO_SONG.stems.length,
          updated_at: now,
        },
      ],
    });
    this.activeSong.set({ ...DEMO_SONG });
  }

  async closeProject(): Promise<void> {
    if (!this.isDemoMode() && this.api.available) {
      try {
        await this.api.closeGameProject();
      } catch {
        // ignore
      }
    }
    this.isDemoMode.set(false);
    this.activeProject.set(null);
    this.activeSong.set(null);
    this.error.set(null);
  }

  async removeRecent(path: string): Promise<void> {
    if (!this.api.available) return;
    try {
      const cfg = await this.api.removeRecentProject(path);
      this.recentProjects.set(cfg.recent_projects);
    } catch {
      // ignore
    }
  }

  async updateConfig(config: ProjectConfig): Promise<boolean> {
    const current = this.activeProject();
    if (!current) return false;
    if (this.isDemoMode() || !this.api.available) {
      this.activeProject.set({ ...current, config: { ...config, updated_at: new Date().toISOString() } });
      return true;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const saved = await this.api.updateProjectConfig(config);
      this.activeProject.set({ ...current, config: saved });
      await this.loadMachineConfig();
      return true;
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  async createSong(title: string, bpm = 120): Promise<void> {
    const current = this.activeProject();
    if (!current) return;
    const clean = title.trim() || 'Untitled Theme';
    if (this.isDemoMode() || !this.api.available) {
      const slug = clean.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'song';
      const now = new Date().toISOString();
      const doc: SongDocument = {
        ...DEMO_SONG,
        id: `demo-${Date.now()}`,
        slug,
        title: clean,
        bpm,
        export_subpath: `music/${slug}`,
        updated_at: now,
      };
      this.activeProject.set({
        ...current,
        songs: [
          ...current.songs,
          {
            id: doc.id,
            slug: doc.slug,
            title: doc.title,
            bpm: doc.bpm,
            time_sig_num: 4,
            time_sig_den: 4,
            track_count: doc.tracks.length,
            stem_count: doc.stems.length,
            updated_at: now,
          },
        ],
      });
      this.activeSong.set(doc);
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const doc = await this.api.createSong(clean, bpm);
      const songs = await this.api.listSongs();
      this.activeProject.set({ ...current, songs });
      this.activeSong.set(doc);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    } finally {
      this.busy.set(false);
    }
  }

  async selectSong(slug: string): Promise<void> {
    if (this.isDemoMode() || !this.api.available) {
      const current = this.activeProject();
      const found = current?.songs.find((s) => s.slug === slug);
      if (found) {
        this.activeSong.set({
          ...DEMO_SONG,
          id: found.id,
          slug: found.slug,
          title: found.title,
          bpm: found.bpm,
          export_subpath: `music/${found.slug}`,
        });
      }
      return;
    }
    try {
      const doc = await this.api.getSong(slug);
      this.activeSong.set(doc);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }

  async deleteSong(slug: string): Promise<void> {
    const current = this.activeProject();
    if (!current) return;
    if (this.isDemoMode() || !this.api.available) {
      const songs = current.songs.filter((s) => s.slug !== slug);
      this.activeProject.set({ ...current, songs });
      if (this.activeSong()?.slug === slug) {
        this.activeSong.set(songs.length > 0 ? { ...DEMO_SONG, ...songs[0] } : null);
      }
      return;
    }
    try {
      await this.api.deleteSong(slug);
      const songs = await this.api.listSongs();
      this.activeProject.set({ ...current, songs });
      if (this.activeSong()?.slug === slug) {
        if (songs.length > 0) {
          await this.selectSong(songs[0].slug);
        } else {
          this.activeSong.set(null);
        }
      }
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }
}
