import { computed, inject, Injectable, signal } from '@angular/core';
import { AudioStore } from './audio.store';
import {
  ClipDef,
  PatternClef,
  PatternDocument,
  SceneDef,
  SongBundle,
  SongDocument,
  StemDef,
  TrackDef,
} from './models';
import { barTicks, STEM_PALETTE, ticksToMs, uid } from './music-theory';
import { ProjectStore } from './project.store';
import { TauriApiService } from './tauri-api.service';

const MAX_UNDO = 50;
const AUTOSAVE_DELAY_MS = 350;

function makeDemoBundle(song: SongDocument): SongBundle {
  const mkNote = (id: string, tick: number, duration: number, key: number, velocity: number, staff?: string) => ({
    id,
    tick,
    duration,
    key,
    velocity,
    voice: 0,
    accidental: null,
    tie_next: false,
    arpeggio: false,
    staff: staff ?? null,
  });

  const chords: PatternDocument = {
    schema_version: 1,
    id: 'pat_base_chords',
    name: 'Base Chords',
    bars: 4,
    clef: 'grand',
    notes: [
      mkNote('c1', 0, 1920, 45, 78, 'bass'),
      mkNote('c2', 0, 1920, 57, 74, 'treble'),
      mkNote('c3', 0, 1920, 60, 74, 'treble'),
      mkNote('c4', 0, 1920, 64, 74, 'treble'),
      mkNote('c5', 1920, 1920, 41, 78, 'bass'),
      mkNote('c6', 1920, 1920, 53, 74, 'treble'),
      mkNote('c7', 1920, 1920, 57, 74, 'treble'),
      mkNote('c8', 1920, 1920, 60, 74, 'treble'),
      mkNote('c9', 3840, 1920, 48, 78, 'bass'),
      mkNote('c10', 3840, 1920, 55, 74, 'treble'),
      mkNote('c11', 3840, 1920, 60, 74, 'treble'),
      mkNote('c12', 3840, 1920, 64, 74, 'treble'),
      mkNote('c13', 5760, 1920, 43, 78, 'bass'),
      mkNote('c14', 5760, 1920, 55, 74, 'treble'),
      mkNote('c15', 5760, 1920, 59, 74, 'treble'),
      mkNote('c16', 5760, 1920, 62, 74, 'treble'),
    ],
  };

  const lead: PatternDocument = {
    schema_version: 1,
    id: 'pat_combat_lead',
    name: 'Combat Motif',
    bars: 4,
    clef: 'treble',
    notes: [
      mkNote('l1', 0, 480, 69, 92, 'treble'),
      mkNote('l2', 480, 480, 72, 96, 'treble'),
      mkNote('l3', 960, 480, 76, 98, 'treble'),
      mkNote('l4', 1440, 480, 74, 90, 'treble'),
      mkNote('l5', 1920, 960, 72, 92, 'treble'),
      mkNote('l6', 2880, 480, 69, 88, 'treble'),
      mkNote('l7', 3360, 480, 72, 90, 'treble'),
      mkNote('l8', 3840, 960, 76, 98, 'treble'),
      mkNote('l9', 4800, 960, 79, 100, 'treble'),
      mkNote('l10', 5760, 960, 74, 94, 'treble'),
      mkNote('l11', 6720, 960, 71, 88, 'treble'),
    ],
  };

  const drumNotes = [];
  for (let beat = 0; beat < 4; beat++) {
    const t = beat * 480;
    drumNotes.push(mkNote(`d_${beat}`, t, 120, beat % 2 === 0 ? 36 : 38, beat % 2 === 0 ? 112 : 102));
    drumNotes.push(mkNote(`hh_${beat}_a`, t, 120, 42, 78));
    drumNotes.push(mkNote(`hh_${beat}_b`, t + 240, 120, 42, 64));
  }
  const drums: PatternDocument = {
    schema_version: 1,
    id: 'pat_combat_drums',
    name: 'Combat Beat',
    bars: 1,
    clef: 'percussion',
    notes: drumNotes,
  };

  const enrichedSong: SongDocument = {
    ...song,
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
        clips: [{ id: 'clip_base_1', pattern_id: 'pat_base_chords', start_bar: 0, repeats: 1, transpose: 0, muted: false }],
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
        clips: [{ id: 'clip_lead_1', pattern_id: 'pat_combat_lead', start_bar: 0, repeats: 1, transpose: 0, muted: false }],
      },
      {
        id: 'trk_drums',
        name: 'Combat Drums',
        stem_id: 'combat',
        engine: 'soundfont',
        gm_program: 0,
        is_percussion: true,
        volume: 96,
        pan: 0,
        muted: false,
        solo: false,
        pattern_ids: ['pat_combat_drums'],
        clips: [{ id: 'clip_drums_1', pattern_id: 'pat_combat_drums', start_bar: 0, repeats: 4, transpose: 0, muted: false }],
      },
    ],
  };

  return {
    song: enrichedSong,
    patterns: {
      pat_base_chords: chords,
      pat_combat_lead: lead,
      pat_combat_drums: drums,
    },
  };
}

function cloneBundle(b: SongBundle): SongBundle {
  return JSON.parse(JSON.stringify(b)) as SongBundle;
}

@Injectable({ providedIn: 'root' })
export class SongStore {
  private readonly api = inject(TauriApiService);
  private readonly project = inject(ProjectStore);
  private readonly audio = inject(AudioStore);

  private undoStack: SongBundle[] = [];
  private redoStack: SongBundle[] = [];
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private dirtyPatternIds = new Set<string>();
  private songDirty = false;
  private crossfadeRaf: number | null = null;

  readonly bundle = signal<SongBundle | null>(null);
  readonly selectedTrackId = signal<string | null>(null);
  readonly selectedPatternId = signal<string | null>(null);
  readonly selectedClipId = signal<string | null>(null);
  readonly activeSceneId = signal<string | null>(null);
  readonly stemVolumes = signal<Record<string, number>>({});
  readonly loopEnabled = signal<boolean>(true);
  readonly saving = signal<boolean>(false);
  readonly canUndo = signal<boolean>(false);
  readonly canRedo = signal<boolean>(false);
  readonly error = signal<string | null>(null);

  readonly song = computed(() => this.bundle()?.song ?? null);
  readonly patternsList = computed<PatternDocument[]>(() => {
    const b = this.bundle();
    return b ? Object.values(b.patterns) : [];
  });
  readonly selectedTrack = computed<TrackDef | null>(() => {
    const b = this.bundle();
    const id = this.selectedTrackId();
    if (!b) return null;
    return b.song.tracks.find((t) => t.id === id) ?? b.song.tracks[0] ?? null;
  });
  readonly selectedPattern = computed<PatternDocument | null>(() => {
    const b = this.bundle();
    const id = this.selectedPatternId();
    if (!b) return null;
    if (id && b.patterns[id]) return b.patterns[id];
    const trk = this.selectedTrack();
    if (trk && trk.pattern_ids[0] && b.patterns[trk.pattern_ids[0]]) {
      return b.patterns[trk.pattern_ids[0]];
    }
    return Object.values(b.patterns)[0] ?? null;
  });
  readonly totalBars = computed<number>(() => {
    const b = this.bundle();
    if (!b) return 4;
    let total = Math.max(4, b.song.loop_end_bar, b.song.intro_bars);
    for (const trk of b.song.tracks) {
      for (const clip of trk.clips ?? []) {
        const patBars = b.patterns[clip.pattern_id]?.bars ?? 1;
        total = Math.max(total, clip.start_bar + patBars * Math.max(1, clip.repeats));
      }
    }
    return total;
  });
  readonly durationMs = computed<number>(() => {
    const s = this.song();
    if (!s) return 0;
    return ticksToMs(this.totalBars() * barTicks(s.time_sig_num, s.time_sig_den), s.bpm);
  });

  async loadForSong(song: SongDocument | null): Promise<void> {
    this.flushSave();
    this.cancelCrossfade();
    this.undoStack = [];
    this.redoStack = [];
    this.syncUndoFlags();
    this.error.set(null);

    if (!song) {
      this.bundle.set(null);
      this.selectedTrackId.set(null);
      this.selectedPatternId.set(null);
      this.selectedClipId.set(null);
      this.activeSceneId.set(null);
      this.stemVolumes.set({});
      return;
    }

    let loaded: SongBundle;
    if (this.project.isDemoMode() || !this.api.available) {
      loaded = makeDemoBundle(song);
    } else {
      try {
        loaded = await this.api.getSongBundle(song.slug);
        // Ensure tracks always have a clips array for older Phase 0 files
        loaded.song.tracks = loaded.song.tracks.map((t) => ({ ...t, clips: t.clips ?? [] }));
      } catch (e) {
        this.error.set(e instanceof Error ? e.message : String(e));
        return;
      }
    }

    this.bundle.set(loaded);
    const firstTrack = loaded.song.tracks[0] ?? null;
    this.selectedTrackId.set(firstTrack?.id ?? null);
    this.selectedPatternId.set(firstTrack?.pattern_ids[0] ?? Object.keys(loaded.patterns)[0] ?? null);
    this.selectedClipId.set(firstTrack?.clips?.[0]?.id ?? null);

    const firstScene = loaded.song.scenes[0] ?? null;
    this.activeSceneId.set(firstScene?.id ?? null);
    const initialVols: Record<string, number> = {};
    for (const st of loaded.song.stems) {
      initialVols[st.id] = firstScene?.stem_volumes[st.id] ?? st.default_volume;
    }
    this.stemVolumes.set(initialVols);
  }

  private pushUndo(): void {
    const current = this.bundle();
    if (!current) return;
    this.undoStack.push(cloneBundle(current));
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
    this.redoStack = [];
    this.syncUndoFlags();
  }

  private syncUndoFlags(): void {
    this.canUndo.set(this.undoStack.length > 0);
    this.canRedo.set(this.redoStack.length > 0);
  }

  undo(): void {
    const prev = this.undoStack.pop();
    const cur = this.bundle();
    if (!prev || !cur) return;
    this.redoStack.push(cloneBundle(cur));
    this.bundle.set(prev);
    this.syncUndoFlags();
    this.songDirty = true;
    for (const id of Object.keys(prev.patterns)) this.dirtyPatternIds.add(id);
    this.scheduleSave();
  }

  redo(): void {
    const next = this.redoStack.pop();
    const cur = this.bundle();
    if (!next || !cur) return;
    this.undoStack.push(cloneBundle(cur));
    this.bundle.set(next);
    this.syncUndoFlags();
    this.songDirty = true;
    for (const id of Object.keys(next.patterns)) this.dirtyPatternIds.add(id);
    this.scheduleSave();
  }

  private mutateSong(fn: (s: SongDocument) => SongDocument, recordUndo = true): void {
    const cur = this.bundle();
    if (!cur) return;
    if (recordUndo) this.pushUndo();
    const nextSong = fn(cloneBundle(cur).song);
    this.bundle.set({ ...cur, song: nextSong });
    this.songDirty = true;
    this.scheduleSave();
  }

  mutatePattern(patternId: string, fn: (p: PatternDocument) => PatternDocument, recordUndo = true): void {
    const cur = this.bundle();
    const pat = cur?.patterns[patternId];
    if (!cur || !pat) return;
    if (recordUndo) this.pushUndo();
    const nextPat = fn(JSON.parse(JSON.stringify(pat)) as PatternDocument);
    this.bundle.set({
      ...cur,
      patterns: { ...cur.patterns, [patternId]: nextPat },
    });
    this.dirtyPatternIds.add(patternId);
    this.scheduleSave();
  }

  private scheduleSave(): void {
    if (this.project.isDemoMode() || !this.api.available) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flushSave(), AUTOSAVE_DELAY_MS);
  }

  flushSave(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    const cur = this.bundle();
    if (!cur || this.project.isDemoMode() || !this.api.available) return;
    if (!this.songDirty && this.dirtyPatternIds.size === 0) return;

    const saveSongNow = this.songDirty;
    const patIds = [...this.dirtyPatternIds];
    this.songDirty = false;
    this.dirtyPatternIds.clear();
    this.saving.set(true);

    const tasks: Promise<void>[] = [];
    if (saveSongNow) {
      tasks.push(this.api.saveSongDoc(cur.song));
    }
    for (const id of patIds) {
      const p = cur.patterns[id];
      if (p) tasks.push(this.api.savePatternDoc(cur.song.slug, p));
    }
    Promise.all(tasks)
      .catch((e) => this.error.set(e instanceof Error ? e.message : String(e)))
      .finally(() => this.saving.set(false));
  }

  updateSongMeta(patch: Partial<Pick<SongDocument, 'title' | 'bpm' | 'time_sig_num' | 'time_sig_den' | 'key_fifths' | 'intro_bars' | 'loop_start_bar' | 'loop_end_bar' | 'export_subpath'>>): void {
    this.mutateSong((s) => ({
      ...s,
      ...patch,
      bpm: Math.max(30, Math.min(240, Math.round(patch.bpm ?? s.bpm))),
      intro_bars: Math.max(0, Math.round(patch.intro_bars ?? s.intro_bars)),
      loop_start_bar: Math.max(0, Math.round(patch.loop_start_bar ?? s.loop_start_bar)),
      loop_end_bar: Math.max(1, Math.round(patch.loop_end_bar ?? s.loop_end_bar)),
    }));
  }

  addTrack(isPercussion = false): void {
    const cur = this.bundle();
    if (!cur) return;
    const idx = cur.song.tracks.length + 1;
    const stemId = cur.song.stems[0]?.id ?? 'base';
    const trkId = uid('trk');
    const patId = uid('pat');
    const newPat: PatternDocument = {
      schema_version: 1,
      id: patId,
      name: isPercussion ? `Drums ${idx}` : `Pattern ${idx}`,
      bars: isPercussion ? 1 : 4,
      clef: isPercussion ? 'percussion' : 'treble',
      notes: [],
    };
    const newTrack: TrackDef = {
      id: trkId,
      name: isPercussion ? `Drums ${idx}` : `Track ${idx}`,
      stem_id: stemId,
      engine: 'soundfont',
      gm_program: isPercussion ? 0 : 0,
      is_percussion: isPercussion,
      volume: 96,
      pan: 0,
      muted: false,
      solo: false,
      pattern_ids: [patId],
      clips: [
        {
          id: uid('clip'),
          pattern_id: patId,
          start_bar: 0,
          repeats: isPercussion ? 4 : 1,
          transpose: 0,
          muted: false,
        },
      ],
    };
    this.pushUndo();
    this.bundle.set({
      song: { ...cur.song, tracks: [...cur.song.tracks, newTrack] },
      patterns: { ...cur.patterns, [patId]: newPat },
    });
    this.selectedTrackId.set(trkId);
    this.selectedPatternId.set(patId);
    this.songDirty = true;
    this.dirtyPatternIds.add(patId);
    this.scheduleSave();
  }

  updateTrack(trackId: string, patch: Partial<TrackDef>, pushMix = true): void {
    this.mutateSong((s) => ({
      ...s,
      tracks: s.tracks.map((t) => (t.id === trackId ? { ...t, ...patch } : t)),
    }), false);
    if (pushMix) void this.pushLiveMix();
  }

  deleteTrack(trackId: string): void {
    this.mutateSong((s) => ({
      ...s,
      tracks: s.tracks.filter((t) => t.id !== trackId),
    }));
    if (this.selectedTrackId() === trackId) {
      this.selectedTrackId.set(this.song()?.tracks[0]?.id ?? null);
    }
  }

  createPattern(trackId?: string, name?: string, clef?: PatternClef, bars = 4): PatternDocument | null {
    const cur = this.bundle();
    if (!cur) return null;
    const trk = cur.song.tracks.find((t) => t.id === (trackId ?? this.selectedTrackId())) ?? cur.song.tracks[0];
    const patId = uid('pat');
    const resolvedClef: PatternClef = clef ?? (trk?.is_percussion ? 'percussion' : 'treble');
    const pat: PatternDocument = {
      schema_version: 1,
      id: patId,
      name: name?.trim() || `Pattern ${Object.keys(cur.patterns).length + 1}`,
      bars: Math.max(1, Math.min(16, bars)),
      clef: resolvedClef,
      notes: [],
    };
    this.pushUndo();
    const tracks = trk
      ? cur.song.tracks.map((t) =>
          t.id === trk.id ? { ...t, pattern_ids: [...t.pattern_ids, patId] } : t,
        )
      : cur.song.tracks;
    this.bundle.set({
      song: { ...cur.song, tracks },
      patterns: { ...cur.patterns, [patId]: pat },
    });
    this.selectedPatternId.set(patId);
    this.songDirty = true;
    this.dirtyPatternIds.add(patId);
    this.scheduleSave();
    return pat;
  }

  placeClip(trackId: string, patternId: string, startBar: number): void {
    const clipId = uid('clip');
    const clip: ClipDef = {
      id: clipId,
      pattern_id: patternId,
      start_bar: Math.max(0, Math.round(startBar)),
      repeats: 1,
      transpose: 0,
      muted: false,
    };
    this.mutateSong((s) => ({
      ...s,
      tracks: s.tracks.map((t) =>
        t.id === trackId ? { ...t, clips: [...(t.clips ?? []), clip] } : t,
      ),
    }));
    this.selectedTrackId.set(trackId);
    this.selectedClipId.set(clipId);
    this.selectedPatternId.set(patternId);
  }

  updateClip(trackId: string, clipId: string, patch: Partial<ClipDef>): void {
    this.mutateSong((s) => ({
      ...s,
      tracks: s.tracks.map((t) =>
        t.id === trackId
          ? {
              ...t,
              clips: (t.clips ?? []).map((c) =>
                c.id === clipId
                  ? {
                      ...c,
                      ...patch,
                      start_bar: Math.max(0, Math.round(patch.start_bar ?? c.start_bar)),
                      repeats: Math.max(1, Math.min(32, Math.round(patch.repeats ?? c.repeats))),
                      transpose: Math.max(-24, Math.min(24, Math.round(patch.transpose ?? c.transpose))),
                    }
                  : c,
              ),
            }
          : t,
      ),
    }));
  }

  duplicateClip(trackId: string, clipId: string): void {
    const cur = this.bundle();
    const trk = cur?.song.tracks.find((t) => t.id === trackId);
    const clip = trk?.clips?.find((c) => c.id === clipId);
    if (!cur || !trk || !clip) return;
    const patBars = cur.patterns[clip.pattern_id]?.bars ?? 1;
    const nextStart = clip.start_bar + patBars * Math.max(1, clip.repeats);
    const copy: ClipDef = { ...clip, id: uid('clip'), start_bar: nextStart };
    this.mutateSong((s) => ({
      ...s,
      tracks: s.tracks.map((t) =>
        t.id === trackId ? { ...t, clips: [...(t.clips ?? []), copy] } : t,
      ),
    }));
    this.selectedClipId.set(copy.id);
  }

  deleteClip(trackId: string, clipId: string): void {
    this.mutateSong((s) => ({
      ...s,
      tracks: s.tracks.map((t) =>
        t.id === trackId ? { ...t, clips: (t.clips ?? []).filter((c) => c.id !== clipId) } : t,
      ),
    }));
    if (this.selectedClipId() === clipId) this.selectedClipId.set(null);
  }

  addStem(name: string): void {
    const cur = this.bundle();
    if (!cur) return;
    const clean = name.trim();
    if (!clean) return;
    const id = clean.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || uid('stem');
    if (cur.song.stems.some((s) => s.id === id)) return;
    const color = STEM_PALETTE[cur.song.stems.length % STEM_PALETTE.length];
    const stem: StemDef = { id, name: clean, color, default_volume: 1.0 };
    this.mutateSong((s) => ({
      ...s,
      stems: [...s.stems, stem],
      scenes: s.scenes.map((sc) => ({
        ...sc,
        stem_volumes: { ...sc.stem_volumes, [id]: 0.0 },
      })),
    }));
    this.stemVolumes.update((m) => ({ ...m, [id]: 1.0 }));
  }

  setStemVolume(stemId: string, volume: number): void {
    const clamped = Math.max(0, Math.min(1, volume));
    this.stemVolumes.update((m) => ({ ...m, [stemId]: clamped }));
    void this.pushLiveMix();
  }

  addScene(name: string): void {
    const cur = this.bundle();
    if (!cur) return;
    const clean = name.trim();
    if (!clean) return;
    const id = clean.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || uid('scene');
    const scene: SceneDef = { id, name: clean, stem_volumes: { ...this.stemVolumes() } };
    this.mutateSong((s) => ({ ...s, scenes: [...s.scenes, scene] }));
    this.activeSceneId.set(id);
  }

  saveCurrentMixToScene(sceneId: string): void {
    const vols = { ...this.stemVolumes() };
    this.mutateSong((s) => ({
      ...s,
      scenes: s.scenes.map((sc) => (sc.id === sceneId ? { ...sc, stem_volumes: vols } : sc)),
    }));
  }

  selectScene(sceneId: string, fadeMs = 350): void {
    const cur = this.bundle();
    const targetScene = cur?.song.scenes.find((s) => s.id === sceneId);
    if (!cur || !targetScene) return;
    this.activeSceneId.set(sceneId);
    this.cancelCrossfade();

    const startVols = { ...this.stemVolumes() };
    const endVols: Record<string, number> = {};
    for (const st of cur.song.stems) {
      endVols[st.id] = targetScene.stem_volumes[st.id] ?? st.default_volume;
    }

    if (fadeMs <= 0 || typeof requestAnimationFrame === 'undefined') {
      this.stemVolumes.set(endVols);
      void this.pushLiveMix();
      return;
    }

    const t0 = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / fadeMs);
      const next: Record<string, number> = {};
      for (const st of cur.song.stems) {
        const a = startVols[st.id] ?? 0;
        const b = endVols[st.id] ?? 0;
        next[st.id] = a + (b - a) * p;
      }
      this.stemVolumes.set(next);
      void this.pushLiveMix();
      if (p < 1) {
        this.crossfadeRaf = requestAnimationFrame(step);
      } else {
        this.crossfadeRaf = null;
      }
    };
    this.crossfadeRaf = requestAnimationFrame(step);
  }

  private cancelCrossfade(): void {
    if (this.crossfadeRaf !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this.crossfadeRaf);
      this.crossfadeRaf = null;
    }
  }

  async pushLiveMix(): Promise<void> {
    const cur = this.bundle();
    if (!cur || !this.api.available || this.project.isDemoMode()) return;
    try {
      await this.api.updateSongMix(cur.song, this.stemVolumes());
    } catch {
      // ignore if engine isn't playing a song yet
    }
  }

  async playSong(startMs?: number): Promise<void> {
    const cur = this.bundle();
    if (!cur) return;
    if (!this.api.available || this.project.isDemoMode()) {
      await this.audio.previewInstrument();
      return;
    }
    try {
      await this.api.playSong(
        cur,
        this.stemVolumes(),
        startMs ?? this.audio.playback()?.position_ms ?? 0,
        this.loopEnabled(),
      );
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }

  async playSelectedPattern(): Promise<void> {
    const cur = this.bundle();
    const pat = this.selectedPattern();
    const trk = this.selectedTrack();
    if (!cur || !pat) return;
    if (!this.api.available || this.project.isDemoMode()) {
      await this.audio.previewInstrument();
      return;
    }
    try {
      await this.api.playPattern(
        pat,
        cur.song.bpm,
        cur.song.time_sig_num,
        cur.song.time_sig_den,
        trk?.gm_program ?? 0,
        trk?.is_percussion ?? pat.clef === 'percussion',
        this.loopEnabled(),
        trk?.engine,
        trk?.chiptune_patch,
      );
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }

  async pause(): Promise<void> {
    if (!this.api.available || this.project.isDemoMode()) return;
    try {
      await this.api.pausePlayback();
    } catch {
      // ignore
    }
  }

  async stop(): Promise<void> {
    await this.audio.stop();
  }

  async seek(ms: number): Promise<void> {
    if (!this.api.available || this.project.isDemoMode()) return;
    try {
      await this.api.seekPlayback(Math.max(0, Math.round(ms)));
    } catch {
      // ignore
    }
  }

  toggleLoop(): void {
    this.loopEnabled.update((v) => !v);
  }
}
