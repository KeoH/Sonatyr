import { computed, inject, Injectable, signal } from '@angular/core';
import { UnlistenFn } from '@tauri-apps/api/event';
import { MidiLiveNoteEvent, MidiPortInfo, PatternNote } from './models';
import { barTicks, midiNoteName, uid } from './music-theory';
import { SongStore } from './song.store';
import { TauriApiService } from './tauri-api.service';

export const SIMULATOR_PORT_ID = 'simulator';

const TICKS_PER_QUARTER = 480;

const DEMO_PORTS: MidiPortInfo[] = [
  { id: SIMULATOR_PORT_ID, name: 'MIDI Simulator (no keyboard)', is_virtual: true },
];

export interface LiveRecordedNote {
  tempId: string;
  key: number;
  startTick: number;
  durationTicks: number;
  velocity: number;
  active: boolean;
}

@Injectable({ providedIn: 'root' })
export class MidiInputStore {
  private readonly api = inject(TauriApiService);
  private readonly songStore = inject(SongStore);

  private unlisten: UnlistenFn | null = null;
  private initialized = false;
  private rafId: number | null = null;
  private recStartPerfMs = 0;
  private recBpm = 120;
  private recGridTicks = 120;
  private recBeatsPerBar = 4;
  private recBeatTicks = 480;
  private recLastBeatIndex = -1;
  private recPatternId: string | null = null;
  private commitFlashTimer: ReturnType<typeof setTimeout> | null = null;
  private highlightTimer: ReturnType<typeof setTimeout> | null = null;
  private demoAutoTimers: ReturnType<typeof setTimeout>[] = [];
  private webAudioCtx: AudioContext | null = null;

  readonly ports = signal<MidiPortInfo[]>(DEMO_PORTS);
  readonly selectedPortId = signal<string>(SIMULATOR_PORT_ID);
  readonly connectedPort = signal<string | null>(null);
  readonly monitoring = signal<boolean>(true);
  readonly metronomeEnabled = signal<boolean>(true);
  readonly recording = signal<boolean>(false);
  readonly activeKeys = signal<number[]>([]);
  readonly lastNoteCount = signal<number | null>(null);
  readonly lastCommitSummary = signal<string | null>(null);
  readonly error = signal<string | null>(null);

  // Live recording feedback state
  readonly recordingTick = signal<number>(0);
  readonly recordingTotalTicks = signal<number>(1920);
  readonly recordingBar = signal<number>(1);
  readonly recordingBeat = signal<number>(1);
  readonly recordingTargetPatternName = signal<string>('');
  readonly recordingTargetTrackName = signal<string>('');
  readonly livePreviewNotes = signal<LiveRecordedNote[]>([]);
  readonly recentlyCommittedIds = signal<ReadonlySet<string>>(new Set());

  readonly isConnected = computed(() => this.connectedPort() !== null);
  readonly activeKeysLabel = computed(() =>
    this.activeKeys()
      .map((k) => midiNoteName(k))
      .join(' '),
  );
  readonly activeKeyNames = computed(() => this.activeKeys().map((k) => midiNoteName(k)));
  readonly recordingProgressPct = computed(() => {
    const total = Math.max(1, this.recordingTotalTicks());
    return Math.min(100, Math.max(0, (this.recordingTick() / total) * 100));
  });

  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    await this.refreshPorts();
    if (!this.api.available) return;

    try {
      const status = await this.api.getMidiInputStatus();
      this.connectedPort.set(status.connected_port);
      this.monitoring.set(status.monitoring);
      this.recording.set(status.recording);
      if (status.connected_port) {
        this.selectedPortId.set(status.connected_port);
      }
      this.unlisten = await this.api.onMidiLiveNote((ev) => this.handleLiveNote(ev));
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }

  private handleLiveNote(ev: MidiLiveNoteEvent): void {
    this.activeKeys.update((keys) => {
      if (ev.is_note_on) {
        return keys.includes(ev.key) ? keys : [...keys, ev.key].sort((a, b) => a - b);
      }
      return keys.filter((k) => k !== ev.key);
    });

    if (!this.recording()) return;

    const rawTick = this.currentElapsedTicks();
    const grid = Math.max(1, this.recGridTicks);
    const snappedTick = Math.round(rawTick / grid) * grid;
    const total = Math.max(grid, this.recordingTotalTicks());

    if (ev.is_note_on) {
      if (snappedTick >= total) return;
      const temp: LiveRecordedNote = {
        tempId: uid('live'),
        key: ev.key,
        startTick: snappedTick,
        durationTicks: grid,
        velocity: ev.velocity,
        active: true,
      };
      this.livePreviewNotes.update((notes) => [...notes, temp]);
    } else {
      this.livePreviewNotes.update((notes) => {
        const idx = notes.findIndex((n) => n.active && n.key === ev.key);
        if (idx === -1) return notes;
        const copy = [...notes];
        const target = copy[idx];
        const dur = Math.max(grid, Math.min(total - target.startTick, snappedTick - target.startTick));
        copy[idx] = { ...target, durationTicks: dur, active: false };
        return copy;
      });
    }
  }

  private currentElapsedTicks(): number {
    if (!this.recStartPerfMs) return 0;
    const elapsedMs = Math.max(0, performance.now() - this.recStartPerfMs);
    return (elapsedMs * this.recBpm * TICKS_PER_QUARTER) / 60_000;
  }

  private playClick(accent: boolean): void {
    if (!this.metronomeEnabled()) return;
    if (this.api.available) {
      void this.api.playMetronomeClick(accent).catch(() => {});
      return;
    }
    try {
      const Ctx = window.AudioContext;
      if (!Ctx) return;
      if (!this.webAudioCtx) this.webAudioCtx = new Ctx();
      const ctx = this.webAudioCtx;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = accent ? 1320 : 880;
      gain.gain.setValueAtTime(accent ? 0.14 : 0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.04);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.045);
    } catch {
      // ignore audio context failures in headless environments
    }
  }

  private startClockLoop(): void {
    this.stopClockLoop();
    const tick = () => {
      if (!this.recording()) return;
      const rawTicks = this.currentElapsedTicks();
      const total = this.recordingTotalTicks();
      const clamped = Math.min(total, rawTicks);

      this.recordingTick.set(clamped);
      const beatIdx = Math.floor(clamped / Math.max(1, this.recBeatTicks));
      const barIdx = Math.floor(beatIdx / Math.max(1, this.recBeatsPerBar));
      const beatInBar = beatIdx % Math.max(1, this.recBeatsPerBar);
      this.recordingBar.set(barIdx + 1);
      this.recordingBeat.set(beatInBar + 1);

      if (beatIdx !== this.recLastBeatIndex && rawTicks < total) {
        this.recLastBeatIndex = beatIdx;
        this.playClick(beatInBar === 0);
      }

      // Grow still-held preview notes smoothly with the playhead
      const grid = Math.max(1, this.recGridTicks);
      this.livePreviewNotes.update((notes) => {
        if (!notes.some((n) => n.active)) return notes;
        return notes.map((n) => {
          if (!n.active) return n;
          const dur = Math.max(grid, Math.min(total - n.startTick, clamped - n.startTick));
          return dur === n.durationTicks ? n : { ...n, durationTicks: dur };
        });
      });

      if (rawTicks >= total) {
        void this.stopAndCommitToPattern(this.recGridTicks);
        return;
      }

      if (typeof requestAnimationFrame === 'function') {
        this.rafId = requestAnimationFrame(tick);
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      this.rafId = requestAnimationFrame(tick);
    }
  }

  private stopClockLoop(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    for (const t of this.demoAutoTimers) clearTimeout(t);
    this.demoAutoTimers = [];
  }

  async refreshPorts(): Promise<void> {
    this.error.set(null);
    if (!this.api.available) {
      this.ports.set(DEMO_PORTS);
      if (!this.selectedPortId()) {
        this.selectedPortId.set(SIMULATOR_PORT_ID);
      }
      return;
    }
    try {
      const found = await this.api.listMidiPorts();
      this.ports.set(found.length > 0 ? found : DEMO_PORTS);
      const current = this.selectedPortId();
      if (!found.some((p) => p.id === current)) {
        this.selectedPortId.set(found[0]?.id ?? SIMULATOR_PORT_ID);
      }
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }

  async connect(portId?: string): Promise<boolean> {
    const target = portId ?? this.selectedPortId() ?? SIMULATOR_PORT_ID;
    this.selectedPortId.set(target);
    this.error.set(null);

    if (!this.api.available) {
      this.connectedPort.set(target);
      return true;
    }
    try {
      const status = await this.api.connectMidiPort(target);
      this.connectedPort.set(status.connected_port);
      this.monitoring.set(status.monitoring);
      this.recording.set(status.recording);
      return true;
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
      return false;
    }
  }

  async disconnect(): Promise<void> {
    this.error.set(null);
    this.stopClockLoop();
    this.activeKeys.set([]);
    this.livePreviewNotes.set([]);
    if (!this.api.available) {
      this.connectedPort.set(null);
      this.recording.set(false);
      return;
    }
    try {
      const status = await this.api.disconnectMidiPort();
      this.connectedPort.set(status.connected_port);
      this.recording.set(status.recording);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }

  async setMonitoring(enabled: boolean): Promise<void> {
    this.monitoring.set(enabled);
    if (!this.api.available) return;
    try {
      const status = await this.api.setMidiMonitoring(enabled);
      this.monitoring.set(status.monitoring);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }

  async toggleRecording(gridTicks = 120): Promise<number> {
    if (this.recording()) {
      return this.stopAndCommitToPattern(gridTicks);
    }
    await this.startRecording(gridTicks);
    return 0;
  }

  async startRecording(gridTicks = 120): Promise<boolean> {
    this.error.set(null);
    this.lastNoteCount.set(null);
    this.lastCommitSummary.set(null);
    if (!this.isConnected()) {
      const ok = await this.connect(this.selectedPortId() || SIMULATOR_PORT_ID);
      if (!ok) return false;
    }

    const song = this.songStore.song();
    const trk = this.songStore.selectedTrack();
    const pat = this.songStore.selectedPattern();
    this.recBpm = song?.bpm ?? 120;
    this.recGridTicks = Math.max(1, gridTicks);
    const tsNum = song?.time_sig_num ?? 4;
    const tsDen = song?.time_sig_den ?? 4;
    const bTicks = barTicks(tsNum, tsDen);
    const totalTicks = (pat?.bars ?? 1) * bTicks;
    this.recBeatsPerBar = Math.max(1, tsNum);
    this.recBeatTicks = Math.max(1, bTicks / this.recBeatsPerBar);
    this.recLastBeatIndex = -1;
    this.recPatternId = pat?.id ?? null;

    this.recordingTotalTicks.set(totalTicks);
    this.recordingTick.set(0);
    this.recordingBar.set(1);
    this.recordingBeat.set(1);
    this.recordingTargetPatternName.set(pat?.name ?? 'Pattern');
    this.recordingTargetTrackName.set(trk?.name ?? 'Track');
    this.livePreviewNotes.set([]);
    this.recStartPerfMs = performance.now();

    if (this.api.available && trk) {
      void this.api
        .configureMidiMonitorTrack(
          trk.gm_program,
          trk.is_percussion,
          trk.engine,
          trk.chiptune_patch ?? null,
        )
        .catch(() => {});
    }

    if (!this.api.available) {
      this.recording.set(true);
      this.activeKeys.set([]);
      // Emit subtle demo preview notes if user lets recording run
      const stepMs = 280;
      const demoKeys = [60, 64, 67, 72];
      demoKeys.forEach((key, idx) => {
        const tOn = setTimeout(() => {
          if (this.recording()) this.handleLiveNote({ key, velocity: 92 + idx * 4, is_note_on: true });
        }, idx * stepMs + 40);
        const tOff = setTimeout(() => {
          if (this.recording()) this.handleLiveNote({ key, velocity: 0, is_note_on: false });
        }, idx * stepMs + 220);
        this.demoAutoTimers.push(tOn, tOff);
      });
      this.startClockLoop();
      return true;
    }

    try {
      const status = await this.api.startMidiRecording();
      this.recording.set(status.recording);
      if (status.recording) {
        this.startClockLoop();
      }
      return status.recording;
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
      return false;
    }
  }

  async cancelRecording(): Promise<void> {
    this.stopClockLoop();
    this.recording.set(false);
    this.livePreviewNotes.set([]);
    this.activeKeys.set([]);
    this.recordingTick.set(0);
    if (!this.api.available) return;
    try {
      await this.api.cancelMidiRecording();
    } catch {
      // ignore
    }
  }

  async stopAndCommitToPattern(gridTicks = 120): Promise<number> {
    this.stopClockLoop();
    const song = this.songStore.song();
    const pat =
      (this.recPatternId ? this.songStore.bundle()?.patterns[this.recPatternId] : null) ??
      this.songStore.selectedPattern();
    const bpm = song?.bpm ?? this.recBpm;
    const totalTicks = pat
      ? pat.bars * barTicks(song?.time_sig_num ?? 4, song?.time_sig_den ?? 4)
      : this.recordingTotalTicks();

    let recorded: PatternNote[] = [];
    if (!this.api.available) {
      this.recording.set(false);
      this.activeKeys.set([]);
      const preview = this.livePreviewNotes();
      if (preview.length > 0) {
        recorded = preview
          .map((n) => ({
            id: uid('midi'),
            tick: n.startTick,
            duration: Math.max(gridTicks, Math.min(n.durationTicks, totalTicks - n.startTick)),
            key: n.key,
            velocity: n.velocity,
            voice: 0,
            accidental: null,
            tie_next: false,
            arpeggio: false,
            staff: null,
          }))
          .filter((n) => n.tick < totalTicks && n.duration > 0);
      } else {
        const step = Math.max(gridTicks, 240);
        recorded = [60, 64, 67, 72]
          .map((key, idx) => ({
            id: uid('midi'),
            tick: idx * step,
            duration: Math.min(step, totalTicks - idx * step),
            key,
            velocity: 92 + idx * 4,
            voice: 0,
            accidental: null,
            tie_next: false,
            arpeggio: false,
            staff: null,
          }))
          .filter((n) => n.tick < totalTicks && n.duration > 0);
      }
    } else {
      try {
        recorded = await this.api.stopMidiRecordingToPattern(bpm, gridTicks, totalTicks);
        this.recording.set(false);
        this.activeKeys.set([]);
      } catch (e) {
        this.recording.set(false);
        this.livePreviewNotes.set([]);
        this.error.set(e instanceof Error ? e.message : String(e));
        return 0;
      }
    }

    this.livePreviewNotes.set([]);
    this.recordingTick.set(0);
    this.lastNoteCount.set(recorded.length);

    if (pat && recorded.length > 0) {
      this.songStore.mutatePattern(pat.id, (p) => ({
        ...p,
        notes: [...p.notes, ...recorded].sort((a, b) => a.tick - b.tick || a.key - b.key),
      }));
      this.recentlyCommittedIds.set(new Set(recorded.map((n) => n.id)));
      this.lastCommitSummary.set(`${recorded.length} → ${pat.name}`);
      if (this.highlightTimer) clearTimeout(this.highlightTimer);
      this.highlightTimer = setTimeout(() => this.recentlyCommittedIds.set(new Set()), 3000);
      if (this.commitFlashTimer) clearTimeout(this.commitFlashTimer);
      this.commitFlashTimer = setTimeout(() => this.lastCommitSummary.set(null), 4000);
    }
    return recorded.length;
  }

  dispose(): void {
    this.stopClockLoop();
    if (this.highlightTimer) clearTimeout(this.highlightTimer);
    if (this.commitFlashTimer) clearTimeout(this.commitFlashTimer);
    if (this.unlisten) {
      this.unlisten();
      this.unlisten = null;
    }
    this.initialized = false;
  }
}
