import { computed, inject, Injectable, signal } from '@angular/core';
import { UnlistenFn } from '@tauri-apps/api/event';
import { AudioStatus, PlaybackProgress, SoundfontCandidate } from './models';
import { TauriApiService } from './tauri-api.service';

@Injectable({ providedIn: 'root' })
export class AudioStore {
  private readonly api = inject(TauriApiService);
  private unlisten: UnlistenFn | null = null;
  private webAudioCtx: AudioContext | null = null;

  readonly status = signal<AudioStatus | null>(null);
  readonly soundfonts = signal<SoundfontCandidate[]>([]);
  readonly selectedProgram = signal<number>(0);
  readonly playback = signal<PlaybackProgress | null>(null);
  readonly lastExportedPath = signal<string | null>(null);
  readonly exporting = signal<boolean>(false);
  readonly error = signal<string | null>(null);

  readonly isPlaying = computed(() => this.playback()?.is_playing ?? false);
  readonly progressRatio = computed(() => {
    const p = this.playback();
    if (!p || p.duration_ms <= 0) return 0;
    return Math.min(1, Math.max(0, p.position_ms / p.duration_ms));
  });

  async init(): Promise<void> {
    if (!this.api.available) {
      this.status.set({
        soundfont_path: 'web-synth',
        soundfont_name: 'Web Audio Fallback (Demo)',
        is_builtin: true,
        gm_programs: [0],
        sample_rate: 44100,
        has_audio_device: typeof AudioContext !== 'undefined',
      });
      return;
    }
    this.unlisten = await this.api.onPlaybackProgress((p) => {
      this.playback.set(p);
    });
    await this.refresh();
  }

  destroy(): void {
    if (this.unlisten) {
      this.unlisten();
      this.unlisten = null;
    }
  }

  async refresh(): Promise<void> {
    if (!this.api.available) return;
    try {
      const [status, soundfonts] = await Promise.all([
        this.api.getAudioStatus(),
        this.api.listSoundfonts(),
      ]);
      this.status.set(status);
      this.soundfonts.set(soundfonts);
      if (
        status.gm_programs.length > 0 &&
        !status.gm_programs.includes(this.selectedProgram())
      ) {
        this.selectedProgram.set(status.gm_programs[0]);
      }
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }

  async selectSoundfont(path: string): Promise<void> {
    if (!this.api.available) return;
    this.error.set(null);
    try {
      const status = await this.api.selectSoundfont(path);
      this.status.set(status);
      if (
        status.gm_programs.length > 0 &&
        !status.gm_programs.includes(this.selectedProgram())
      ) {
        this.selectedProgram.set(status.gm_programs[0]);
      }
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }

  async browseAndSelectSoundfont(): Promise<void> {
    if (!this.api.available) return;
    const picked = await this.api.pickSoundfontFile('Select .sf2 SoundFont');
    if (picked) {
      await this.selectSoundfont(picked);
    }
  }

  setProgram(program: number): void {
    this.selectedProgram.set(Math.max(0, Math.min(127, program)));
  }

  async previewNote(key: number, velocity = 96): Promise<void> {
    this.error.set(null);
    if (!this.api.available) {
      this.playWebTone(key, 0.35);
      return;
    }
    try {
      await this.api.previewNote(key, this.selectedProgram(), velocity);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }

  async previewInstrument(): Promise<void> {
    this.error.set(null);
    if (!this.api.available) {
      [60, 64, 67, 72].forEach((k, idx) => {
        setTimeout(() => this.playWebTone(k, 0.28), idx * 220);
      });
      return;
    }
    try {
      await this.api.previewInstrument(this.selectedProgram());
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }

  async stop(): Promise<void> {
    if (!this.api.available) {
      this.playback.set(null);
      return;
    }
    try {
      await this.api.stopPlayback();
    } catch {
      // ignore
    }
  }

  async exportTestWav(): Promise<string | null> {
    if (!this.api.available) {
      this.lastExportedPath.set('/demo/starfall-rpg/assets/audio/sonatyr_test.wav (demo)');
      return this.lastExportedPath();
    }
    this.exporting.set(true);
    this.error.set(null);
    try {
      const path = await this.api.exportTestWav(this.selectedProgram(), 'sonatyr_test.wav');
      this.lastExportedPath.set(path);
      return path;
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      this.exporting.set(false);
    }
  }

  private playWebTone(midiKey: number, durationSec: number): void {
    if (typeof AudioContext === 'undefined') return;
    try {
      this.webAudioCtx ??= new AudioContext();
      const ctx = this.webAudioCtx;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const freq = 440 * Math.pow(2, (midiKey - 69) / 12);
      osc.type = 'triangle';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.16, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + durationSec);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + durationSec);
    } catch {
      // ignore audio context restrictions in headless browsers
    }
  }
}
