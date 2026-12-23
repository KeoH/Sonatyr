import { inject, Injectable, signal } from '@angular/core';
import {
  ExportFormat,
  ExportSfxResult,
  SfxCategory,
  SfxDocument,
  SfxLayer,
  SfxPreviewResult,
  SfxSummary,
} from './models';
import { uid } from './music-theory';
import { ProjectStore } from './project.store';
import { TauriApiService } from './tauri-api.service';

const AUTOSAVE_MS = 300;

function makeDemoSfx(category: SfxCategory, name: string): SfxDocument {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'sfx';
  return {
    schema_version: 1,
    id: uid('sfx'),
    slug,
    name,
    category,
    seed: Math.floor(Math.random() * 999_999) + 1,
    master_gain: 0.85,
    layers: [
      {
        id: uid('l'),
        name: 'Primary Layer',
        enabled: true,
        waveform: category === 'explosion' || category === 'footstep' ? 'noise' : 'square',
        duty_cycle: 0.35,
        delay_ms: 0,
        duration_ms: category === 'ui_click' ? 45 : category === 'explosion' ? 620 : 210,
        start_freq_hz: category === 'jump' ? 220 : category === 'laser' ? 1400 : 520,
        end_freq_hz: category === 'jump' ? 660 : category === 'laser' ? 160 : 240,
        freq_curve: 0.8,
        attack_ms: 2,
        decay_ms: 80,
        sustain: 0.3,
        release_ms: 60,
        vibrato_hz: 0,
        vibrato_depth: 0,
        lowpass_hz: category === 'explosion' ? 1600 : 8000,
        highpass_hz: 20,
        bitcrush_bits: 0,
        gain: 0.85,
      },
    ],
    variation: {
      count: 5,
      pitch_jitter_pct: 6,
      duration_jitter_pct: 5,
      cutoff_jitter_pct: 10,
      volume_jitter_pct: 8,
      cooldown_ms: 40,
      max_voices: 4,
    },
    export_subpath: 'sfx',
    updated_at: new Date().toISOString(),
  };
}

function fakeWaveform(seed: number): SfxPreviewResult {
  const wave: number[] = [];
  let s = seed || 42;
  for (let i = 0; i < 128; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const env = Math.max(0.05, 1 - i / 128);
    wave.push(((s / 0xffffffff) * 0.65 + 0.35) * env);
  }
  return { duration_ms: 220, peak: 0.82, waveform: wave };
}

@Injectable({ providedIn: 'root' })
export class SfxStore {
  private readonly api = inject(TauriApiService);
  private readonly project = inject(ProjectStore);
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  readonly list = signal<SfxSummary[]>([]);
  readonly active = signal<SfxDocument | null>(null);
  readonly preview = signal<SfxPreviewResult | null>(null);
  readonly exporting = signal<boolean>(false);
  readonly exportResult = signal<ExportSfxResult | null>(null);
  readonly error = signal<string | null>(null);

  async refreshList(): Promise<void> {
    if (!this.project.hasActiveProject()) {
      this.list.set([]);
      this.active.set(null);
      return;
    }
    if (this.project.isDemoMode() || !this.api.available) {
      if (this.list().length === 0) {
        const demo = makeDemoSfx('jump', 'Jump');
        this.active.set(demo);
        this.list.set([
          {
            id: demo.id,
            slug: demo.slug,
            name: demo.name,
            category: demo.category,
            layer_count: demo.layers.length,
            updated_at: demo.updated_at,
          },
        ]);
        this.preview.set(fakeWaveform(demo.seed));
      }
      return;
    }
    try {
      const items = await this.api.listSfx();
      this.list.set(items);
      if (items.length > 0 && !this.active()) {
        await this.select(items[0].slug);
      }
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }

  async select(slug: string): Promise<void> {
    this.error.set(null);
    this.exportResult.set(null);
    if (this.project.isDemoMode() || !this.api.available) {
      const found = this.list().find((s) => s.slug === slug);
      if (found) {
        const doc = makeDemoSfx(found.category, found.name);
        this.active.set(doc);
        this.preview.set(fakeWaveform(doc.seed));
      }
      return;
    }
    try {
      const doc = await this.api.getSfx(slug);
      this.active.set(doc);
      await this.playPreview();
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }

  async createFromPreset(category: SfxCategory, label: string): Promise<void> {
    this.error.set(null);
    this.exportResult.set(null);
    if (this.project.isDemoMode() || !this.api.available) {
      const doc = makeDemoSfx(category, label);
      this.active.set(doc);
      this.list.update((arr) => [
        ...arr.filter((s) => s.slug !== doc.slug),
        {
          id: doc.id,
          slug: doc.slug,
          name: doc.name,
          category: doc.category,
          layer_count: doc.layers.length,
          updated_at: doc.updated_at,
        },
      ]);
      this.preview.set(fakeWaveform(doc.seed));
      return;
    }
    try {
      const doc = await this.api.createSfxFromPreset(category, label);
      this.active.set(doc);
      await this.refreshList();
      await this.playPreview();
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }

  updateActive(fn: (doc: SfxDocument) => SfxDocument, autoPlay = false): void {
    const cur = this.active();
    if (!cur) return;
    const next = fn(JSON.parse(JSON.stringify(cur)) as SfxDocument);
    this.active.set(next);
    this.scheduleSave(next);
    if (autoPlay) void this.playPreview();
  }

  updateLayer(layerId: string, patch: Partial<SfxLayer>): void {
    this.updateActive((d) => ({
      ...d,
      layers: d.layers.map((l) => (l.id === layerId ? { ...l, ...patch } : l)),
    }));
  }

  addLayer(): void {
    const cur = this.active();
    if (!cur || cur.layers.length >= 3) return;
    const layer: SfxLayer = {
      id: uid('l'),
      name: `Layer ${cur.layers.length + 1}`,
      enabled: true,
      waveform: 'noise',
      duty_cycle: 0.5,
      delay_ms: 0,
      duration_ms: 140,
      start_freq_hz: 600,
      end_freq_hz: 180,
      freq_curve: 1.0,
      attack_ms: 2,
      decay_ms: 60,
      sustain: 0.1,
      release_ms: 50,
      vibrato_hz: 0,
      vibrato_depth: 0,
      lowpass_hz: 4000,
      highpass_hz: 20,
      bitcrush_bits: 0,
      gain: 0.5,
    };
    this.updateActive((d) => ({ ...d, layers: [...d.layers, layer] }), true);
  }

  removeLayer(layerId: string): void {
    const cur = this.active();
    if (!cur || cur.layers.length <= 1) return;
    this.updateActive((d) => ({ ...d, layers: d.layers.filter((l) => l.id !== layerId) }), true);
  }

  async mutate(amount = 0.22): Promise<void> {
    const cur = this.active();
    if (!cur) return;
    if (this.project.isDemoMode() || !this.api.available) {
      const seed = Math.floor(Math.random() * 999_999) + 1;
      this.updateActive((d) => ({ ...d, seed }), true);
      this.preview.set(fakeWaveform(seed));
      return;
    }
    try {
      const mutated = await this.api.mutateSfxDoc(cur, amount);
      this.active.set(mutated);
      this.scheduleSave(mutated);
      await this.playPreview();
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }

  async playPreview(): Promise<void> {
    const cur = this.active();
    if (!cur) return;
    if (this.project.isDemoMode() || !this.api.available) {
      this.preview.set(fakeWaveform(cur.seed));
      return;
    }
    try {
      const res = await this.api.previewSfx(cur);
      this.preview.set(res);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }

  async deleteActive(): Promise<void> {
    const cur = this.active();
    if (!cur) return;
    if (this.project.isDemoMode() || !this.api.available) {
      this.list.update((arr) => arr.filter((s) => s.slug !== cur.slug));
      this.active.set(null);
      return;
    }
    try {
      await this.api.deleteSfxDoc(cur.slug);
      this.active.set(null);
      this.preview.set(null);
      await this.refreshList();
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }

  async exportActive(
    format: ExportFormat,
    batchVariations: boolean,
    writeSoundbank: boolean,
    targetSubpath: string,
  ): Promise<void> {
    const cur = this.active();
    if (!cur) return;
    this.flushSave();
    this.exporting.set(true);
    this.error.set(null);
    this.exportResult.set(null);

    if (this.project.isDemoMode() || !this.api.available) {
      const count = batchVariations ? cur.variation.count : 1;
      const files = Array.from({ length: count }, (_, i) =>
        batchVariations ? `${cur.slug}_${String(i + 1).padStart(2, '0')}.${format}` : `${cur.slug}.${format}`,
      );
      this.exportResult.set({
        output_dir: `/demo/starfall-rpg/assets/audio/${targetSubpath}`,
        files,
        soundbank_path: batchVariations && writeSoundbank ? `${cur.slug}.soundbank.json` : null,
      });
      this.exporting.set(false);
      return;
    }

    try {
      const res = await this.api.exportSfxDoc({
        slug: cur.slug,
        format,
        batch_variations: batchVariations,
        write_soundbank: writeSoundbank,
        target_subpath: targetSubpath || null,
      });
      this.exportResult.set(res);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    } finally {
      this.exporting.set(false);
    }
  }

  private scheduleSave(doc: SfxDocument): void {
    if (this.project.isDemoMode() || !this.api.available) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flushSave(doc), AUTOSAVE_MS);
  }

  private flushSave(doc?: SfxDocument): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    const target = doc ?? this.active();
    if (!target || this.project.isDemoMode() || !this.api.available) return;
    void this.api.saveSfxDoc(target).catch(() => {});
  }
}
