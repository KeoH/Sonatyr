import { computed, inject, Injectable, signal } from '@angular/core';
import { UnlistenFn } from '@tauri-apps/api/event';
import { MidiLiveNoteEvent, MidiPortInfo, PatternNote } from './models';
import { barTicks, midiNoteName, uid } from './music-theory';
import { SongStore } from './song.store';
import { TauriApiService } from './tauri-api.service';

export const SIMULATOR_PORT_ID = 'simulator';

const DEMO_PORTS: MidiPortInfo[] = [
  { id: SIMULATOR_PORT_ID, name: 'MIDI Simulator (no keyboard)', is_virtual: true },
];

@Injectable({ providedIn: 'root' })
export class MidiInputStore {
  private readonly api = inject(TauriApiService);
  private readonly songStore = inject(SongStore);

  private unlisten: UnlistenFn | null = null;
  private initialized = false;

  readonly ports = signal<MidiPortInfo[]>(DEMO_PORTS);
  readonly selectedPortId = signal<string>(SIMULATOR_PORT_ID);
  readonly connectedPort = signal<string | null>(null);
  readonly monitoring = signal<boolean>(true);
  readonly recording = signal<boolean>(false);
  readonly activeKeys = signal<number[]>([]);
  readonly lastNoteCount = signal<number | null>(null);
  readonly error = signal<string | null>(null);

  readonly isConnected = computed(() => this.connectedPort() !== null);
  readonly activeKeysLabel = computed(() =>
    this.activeKeys()
      .map((k) => midiNoteName(k))
      .join(' '),
  );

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
    this.activeKeys.set([]);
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
    await this.startRecording();
    return 0;
  }

  async startRecording(): Promise<boolean> {
    this.error.set(null);
    this.lastNoteCount.set(null);
    if (!this.isConnected()) {
      const ok = await this.connect(this.selectedPortId() || SIMULATOR_PORT_ID);
      if (!ok) return false;
    }

    if (!this.api.available) {
      this.recording.set(true);
      this.activeKeys.set([60, 64, 67]);
      return true;
    }
    try {
      const status = await this.api.startMidiRecording();
      this.recording.set(status.recording);
      return status.recording;
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
      return false;
    }
  }

  async stopAndCommitToPattern(gridTicks = 120): Promise<number> {
    const song = this.songStore.song();
    const pat = this.songStore.selectedPattern();
    const bpm = song?.bpm ?? 120;
    const totalTicks = pat
      ? pat.bars * barTicks(song?.time_sig_num ?? 4, song?.time_sig_den ?? 4)
      : 1920;

    let recorded: PatternNote[] = [];
    if (!this.api.available) {
      this.recording.set(false);
      this.activeKeys.set([]);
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
    } else {
      try {
        recorded = await this.api.stopMidiRecordingToPattern(bpm, gridTicks, totalTicks);
        this.recording.set(false);
        this.activeKeys.set([]);
      } catch (e) {
        this.recording.set(false);
        this.error.set(e instanceof Error ? e.message : String(e));
        return 0;
      }
    }

    this.lastNoteCount.set(recorded.length);
    if (pat && recorded.length > 0) {
      this.songStore.mutatePattern(pat.id, (p) => ({
        ...p,
        notes: [...p.notes, ...recorded].sort((a, b) => a.tick - b.tick || a.key - b.key),
      }));
    }
    return recorded.length;
  }

  dispose(): void {
    if (this.unlisten) {
      this.unlisten();
      this.unlisten = null;
    }
    this.initialized = false;
  }
}
