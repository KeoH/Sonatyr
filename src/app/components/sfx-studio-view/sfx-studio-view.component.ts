import { ChangeDetectionStrategy, Component, inject, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { I18nService } from '../../core/i18n/i18n.service';
import { ExportFormat, SfxCategory, SfxWaveform } from '../../core/models';
import { SfxStore } from '../../core/sfx.store';
import { IconComponent } from '../icon/icon.component';

const PRESETS: readonly { category: SfxCategory; label: string }[] = [
  { category: 'jump', label: 'Jump' },
  { category: 'coin', label: 'Coin' },
  { category: 'laser', label: 'Laser' },
  { category: 'hit', label: 'Hit' },
  { category: 'explosion', label: 'Explosion' },
  { category: 'powerup', label: 'Power-Up' },
  { category: 'ui_click', label: 'UI Click' },
  { category: 'footstep', label: 'Footstep' },
  { category: 'door', label: 'Door' },
];

const WAVEFORMS: readonly SfxWaveform[] = ['square', 'sine', 'saw', 'triangle', 'noise', 'metallic'];

@Component({
  selector: 'app-sfx-studio-view',
  standalone: true,
  imports: [FormsModule, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="sfx-root">
      <!-- Left sidebar: Presets & saved .sonatyr/sfx/ library -->
      <aside class="sfx-sidebar studio-scroll">
        <section class="side-block">
          <h3>{{ i18n.t('sfx.presets') }}</h3>
          <div class="preset-grid">
            @for (p of presets; track p.category) {
              <button
                type="button"
                class="preset-btn"
                (click)="sfx.createFromPreset(p.category, p.label)"
              >
                {{ p.label }}
              </button>
            }
          </div>
        </section>

        <section class="side-block">
          <h3>{{ i18n.t('sfx.library') }}</h3>
          @if (sfx.list().length === 0) {
            <p class="empty-hint">{{ i18n.t('sfx.emptyLibrary') }}</p>
          } @else {
            <ul class="lib-list">
              @for (item of sfx.list(); track item.slug) {
                <li>
                  <button
                    type="button"
                    class="lib-item"
                    [class.active]="sfx.active()?.slug === item.slug"
                    (click)="sfx.select(item.slug)"
                  >
                    <span class="lib-name">{{ item.name }}</span>
                    <span class="lib-meta mono">{{ item.layer_count }}L</span>
                  </button>
                </li>
              }
            </ul>
          }
        </section>
      </aside>

      <!-- Main SFX Workspace -->
      <main class="sfx-main studio-scroll">
        @if (sfx.active(); as doc) {
          <!-- Waveform & Actions Card -->
          <section class="card">
            <div class="card-head">
              <div class="title-col">
                <input
                  type="text"
                  class="sfx-title-input"
                  [ngModel]="doc.name"
                  (ngModelChange)="rename($event)"
                />
                <span class="mono sub">.sonatyr/sfx/{{ doc.slug }}.sfx.json · seed {{ doc.seed }}</span>
              </div>
              <div class="actions">
                <button type="button" class="btn primary" (click)="sfx.playPreview()">
                  <app-icon name="play" [size]="12" />
                  <span>{{ i18n.t('sfx.play') }}</span>
                </button>
                <button type="button" class="btn" (click)="sfx.mutate(0.22)">
                  <app-icon name="sparkles" [size]="12" />
                  <span>{{ i18n.t('sfx.mutate') }}</span>
                </button>
                <button type="button" class="btn danger" (click)="sfx.deleteActive()">
                  <app-icon name="trash" [size]="12" />
                </button>
              </div>
            </div>

            <!-- Live SVG Waveform Oscilloscope -->
            <div class="wave-box">
              @if (sfx.preview(); as pv) {
                <svg class="wave-svg" viewBox="0 0 256 68" preserveAspectRatio="none">
                  <defs>
                    <linearGradient id="sfxGrad" x1="0" y1="0" x2="1" y2="0">
                      <stop offset="0%" stop-color="#8b5cf6" />
                      <stop offset="100%" stop-color="#22d3ee" />
                    </linearGradient>
                  </defs>
                  @for (bar of pv.waveform; track $index) {
                    <rect
                      [attr.x]="$index * 2"
                      [attr.y]="34 - bar * 30"
                      width="1.4"
                      [attr.height]="Math.max(2, bar * 60)"
                      rx="0.7"
                      fill="url(#sfxGrad)"
                    />
                  }
                </svg>
                <div class="wave-meta mono">
                  <span>{{ pv.duration_ms }} ms</span>
                  <span>peak {{ (pv.peak * 100).toFixed(0) }}%</span>
                </div>
              }
            </div>

            <!-- Export & Batch Variation SoundBank Bar -->
            <div class="export-bar">
              <label class="inline">
                <span>{{ i18n.t('export.format') }}</span>
                <select [(ngModel)]="exportFormat">
                  <option value="wav">WAV</option>
                  <option value="ogg">OGG</option>
                  <option value="mp3">MP3</option>
                </select>
              </label>
              <label class="chk">
                <input type="checkbox" [(ngModel)]="batchVariations" />
                <span>{{ i18n.t('sfx.batchVariations') }}</span>
              </label>
              @if (batchVariations) {
                <label class="inline">
                  <span>N</span>
                  <input
                    type="number"
                    class="narrow"
                    min="2"
                    max="12"
                    [ngModel]="doc.variation.count"
                    (ngModelChange)="updateVariationCount(+$event)"
                  />
                </label>
                <label class="chk">
                  <input type="checkbox" [(ngModel)]="writeSoundbank" />
                  <span class="mono">.soundbank.json</span>
                </label>
              }
              <button
                type="button"
                class="btn primary"
                [disabled]="sfx.exporting()"
                (click)="doExport(doc.export_subpath)"
              >
                <app-icon name="export" [size]="12" />
                <span>{{ i18n.t('arrange.export') }}</span>
              </button>
            </div>

            @if (sfx.exportResult(); as res) {
              <div class="ok-box mono">
                <strong>{{ i18n.t('export.done') }}:</strong> {{ res.files.length }} file(s)
                @if (res.soundbank_path) {
                  <span> + soundbank.json</span>
                }
              </div>
            }
          </section>

          <!-- Layered Synth Editor -->
          <section class="card">
            <div class="card-head">
              <h3>{{ i18n.t('sfx.layers') }} ({{ doc.layers.length }}/3)</h3>
              <button
                type="button"
                class="btn"
                [disabled]="doc.layers.length >= 3"
                (click)="sfx.addLayer()"
              >
                <app-icon name="plus" [size]="12" />
                <span>{{ i18n.t('sfx.addLayer') }}</span>
              </button>
            </div>

            @for (layer of doc.layers; track layer.id) {
              <div class="layer-card" [class.disabled]="!layer.enabled">
                <div class="layer-head">
                  <label class="chk">
                    <input
                      type="checkbox"
                      [ngModel]="layer.enabled"
                      (ngModelChange)="sfx.updateLayer(layer.id, { enabled: $event })"
                    />
                    <strong>{{ layer.name }}</strong>
                  </label>
                  <div class="layer-tools">
                    <select
                      [ngModel]="layer.waveform"
                      (ngModelChange)="sfx.updateLayer(layer.id, { waveform: $event })"
                    >
                      @for (wf of waveforms; track wf) {
                        <option [value]="wf">{{ wf }}</option>
                      }
                    </select>
                    <button
                      type="button"
                      class="icon-del"
                      [disabled]="doc.layers.length <= 1"
                      (click)="sfx.removeLayer(layer.id)"
                    >
                      <app-icon name="trash" [size]="12" />
                    </button>
                  </div>
                </div>

                <div class="param-grid">
                  <label class="p">
                    <span>Start Hz ({{ layer.start_freq_hz.toFixed(0) }})</span>
                    <input type="range" min="30" max="3000" [ngModel]="layer.start_freq_hz" (ngModelChange)="sfx.updateLayer(layer.id, { start_freq_hz: +$event })" />
                  </label>
                  <label class="p">
                    <span>End Hz ({{ layer.end_freq_hz.toFixed(0) }})</span>
                    <input type="range" min="20" max="3000" [ngModel]="layer.end_freq_hz" (ngModelChange)="sfx.updateLayer(layer.id, { end_freq_hz: +$event })" />
                  </label>
                  <label class="p">
                    <span>Duration ({{ layer.duration_ms.toFixed(0) }}ms)</span>
                    <input type="range" min="20" max="1500" [ngModel]="layer.duration_ms" (ngModelChange)="sfx.updateLayer(layer.id, { duration_ms: +$event })" />
                  </label>
                  <label class="p">
                    <span>Delay ({{ layer.delay_ms.toFixed(0) }}ms)</span>
                    <input type="range" min="0" max="500" [ngModel]="layer.delay_ms" (ngModelChange)="sfx.updateLayer(layer.id, { delay_ms: +$event })" />
                  </label>
                  <label class="p">
                    <span>Lowpass ({{ layer.lowpass_hz.toFixed(0) }}Hz)</span>
                    <input type="range" min="150" max="12000" [ngModel]="layer.lowpass_hz" (ngModelChange)="sfx.updateLayer(layer.id, { lowpass_hz: +$event })" />
                  </label>
                  <label class="p">
                    <span>Bitcrush ({{ layer.bitcrush_bits }})</span>
                    <input type="range" min="0" max="12" [ngModel]="layer.bitcrush_bits" (ngModelChange)="sfx.updateLayer(layer.id, { bitcrush_bits: +$event })" />
                  </label>
                  <label class="p">
                    <span>Gain ({{ (layer.gain * 100).toFixed(0) }}%)</span>
                    <input type="range" min="0" max="1.2" step="0.05" [ngModel]="layer.gain" (ngModelChange)="sfx.updateLayer(layer.id, { gain: +$event })" />
                  </label>
                  <label class="p">
                    <span>Vibrato ({{ layer.vibrato_hz.toFixed(0) }}Hz)</span>
                    <input type="range" min="0" max="24" [ngModel]="layer.vibrato_hz" (ngModelChange)="sfx.updateLayer(layer.id, { vibrato_hz: +$event })" />
                  </label>
                </div>
              </div>
            }
          </section>
        } @else {
          <div class="empty-stage">
            <app-icon name="waveform" [size]="28" />
            <p>{{ i18n.t('sfx.pickPreset') }}</p>
          </div>
        }
      </main>
    </div>
  `,
  styles: `
    :host {
      flex: 1;
      min-width: 0;
      min-height: 0;
      display: flex;
      flex-direction: column;
    }

    .sfx-root {
      flex: 1;
      min-height: 0;
      display: flex;
      background: var(--bg-app);
      overflow: hidden;
    }

    .sfx-sidebar {
      width: 224px;
      flex-shrink: 0;
      background: var(--bg-panel);
      border-right: 1px solid var(--border-subtle);
      overflow-y: auto;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 18px;
    }

    h3 {
      margin: 0 0 8px;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--text-muted);
    }

    .preset-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px;
    }

    .preset-btn {
      height: 28px;
      padding: 0 8px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-subtle);
      background: var(--bg-surface);
      color: var(--text-secondary);
      font-size: 11.5px;
      font-weight: 500;
    }

    .preset-btn:hover {
      border-color: var(--accent-border);
      color: var(--accent-hover);
      background: var(--accent-dim);
    }

    .lib-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .lib-item {
      width: 100%;
      padding: 7px 9px;
      border-radius: var(--radius-sm);
      border: 1px solid transparent;
      background: transparent;
      display: flex;
      justify-content: space-between;
      align-items: center;
      color: var(--text-secondary);
      font-size: 12px;
    }

    .lib-item.active {
      background: var(--accent-dim);
      border-color: var(--accent-border);
      color: var(--text-primary);
      font-weight: 600;
    }

    .lib-meta {
      font-size: 10px;
      color: var(--cyan);
    }

    .empty-hint {
      margin: 0;
      font-size: 11.5px;
      color: var(--text-muted);
    }

    .sfx-main {
      flex: 1;
      min-width: 0;
      overflow-y: auto;
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    .card {
      padding: 14px 16px;
      border-radius: var(--radius-lg);
      background: var(--bg-panel);
      border: 1px solid var(--border-subtle);
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .card-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }

    .title-col {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .sfx-title-input {
      background: transparent;
      border: 1px solid transparent;
      border-radius: 4px;
      padding: 2px 4px;
      font-size: 16px;
      font-weight: 700;
      color: var(--text-primary);
    }

    .sfx-title-input:focus {
      background: var(--bg-input);
      border-color: var(--accent-border);
      outline: none;
    }

    .sub {
      font-size: 10.5px;
      color: var(--text-muted);
    }

    .actions {
      display: flex;
      gap: 6px;
    }

    .btn {
      height: 28px;
      padding: 0 10px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--bg-surface);
      color: var(--text-primary);
      font-size: 11.5px;
      font-weight: 500;
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }

    .btn.primary {
      background: var(--accent);
      border-color: var(--accent);
      color: var(--accent-text);
      font-weight: 600;
    }

    .btn.danger:hover {
      background: var(--danger-dim);
      border-color: rgba(239, 68, 68, 0.45);
      color: #fca5a5;
    }

    .wave-box {
      padding: 10px 12px;
      border-radius: var(--radius-md);
      background: var(--bg-input);
      border: 1px solid var(--border-subtle);
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .wave-svg {
      width: 100%;
      height: 76px;
      display: block;
    }

    .wave-meta {
      display: flex;
      justify-content: space-between;
      font-size: 10.5px;
      color: var(--text-muted);
    }

    .export-bar {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
      font-size: 11.5px;
      color: var(--text-secondary);
    }

    .inline {
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }

    .inline select,
    .inline input {
      height: 26px;
      padding: 0 6px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--bg-input);
      font-size: 11.5px;
    }

    .narrow {
      width: 48px;
    }

    .chk {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }

    .ok-box {
      padding: 6px 10px;
      border-radius: var(--radius-sm);
      background: var(--emerald-dim);
      border: 1px solid var(--emerald-border);
      color: var(--emerald);
      font-size: 11px;
    }

    .layer-card {
      padding: 10px 12px;
      border-radius: var(--radius-md);
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .layer-card.disabled {
      opacity: 0.48;
    }

    .layer-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    .layer-tools {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }

    .layer-tools select {
      height: 24px;
      padding: 0 6px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--bg-input);
      font-size: 11px;
    }

    .icon-del {
      width: 24px;
      height: 24px;
      border: 0;
      border-radius: var(--radius-sm);
      background: transparent;
      color: var(--text-muted);
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    .icon-del:hover:not(:disabled) {
      background: var(--danger-dim);
      color: #fca5a5;
    }

    .param-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
      gap: 8px 14px;
    }

    .p {
      display: flex;
      flex-direction: column;
      gap: 3px;
      font-size: 10.5px;
      color: var(--text-secondary);
    }

    .empty-stage {
      margin: 60px auto;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
      color: var(--text-muted);
    }
  `,
})
export class SfxStudioViewComponent implements OnInit {
  readonly i18n = inject(I18nService);
  readonly sfx = inject(SfxStore);
  readonly Math = Math;
  readonly presets = PRESETS;
  readonly waveforms = WAVEFORMS;

  exportFormat: ExportFormat = 'wav';
  batchVariations = true;
  writeSoundbank = true;

  ngOnInit(): void {
    void this.sfx.refreshList();
  }

  rename(name: string): void {
    this.sfx.updateActive((d) => ({ ...d, name }));
  }

  updateVariationCount(count: number): void {
    this.sfx.updateActive((d) => ({
      ...d,
      variation: { ...d.variation, count: Math.max(2, Math.min(12, count || 4)) },
    }));
  }

  doExport(subpath: string): void {
    void this.sfx.exportActive(
      this.exportFormat,
      this.batchVariations,
      this.writeSoundbank,
      subpath,
    );
  }
}
