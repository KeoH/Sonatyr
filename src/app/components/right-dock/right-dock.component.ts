import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AudioStore } from '../../core/audio.store';
import { I18nService } from '../../core/i18n/i18n.service';
import { MidiInputStore } from '../../core/midi-input.store';
import { AtelyrSyncSummary, ExportFormat } from '../../core/models';
import { ProjectStore } from '../../core/project.store';
import { TauriApiService } from '../../core/tauri-api.service';
import { IconComponent } from '../icon/icon.component';

@Component({
  selector: 'app-right-dock',
  standalone: true,
  imports: [FormsModule, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aside class="right-dock studio-scroll" [attr.aria-label]="i18n.t('dock.title')">
      <header class="dock-header">
        <app-icon name="sliders" [size]="14" />
        <span>{{ i18n.t('dock.title') }}</span>
      </header>

      <!-- SoundFont & Synth section -->
      <section class="dock-section">
        <div class="section-head">
          <h3>{{ i18n.t('dock.soundfontSection') }}</h3>
          <button
            type="button"
            class="icon-btn"
            [title]="i18n.t('menu.reloadSoundfonts')"
            (click)="audio.refresh()"
          >
            <app-icon name="refresh" [size]="12" />
          </button>
        </div>

        @if (audio.status(); as st) {
          <div class="kv-grid mono">
            <span class="k">{{ i18n.t('dock.sampleRate') }}</span>
            <span class="v">{{ st.sample_rate }} Hz</span>
            <span class="k">{{ i18n.t('dock.programs') }}</span>
            <span class="v">{{ st.gm_programs.length }}</span>
            <span class="k">{{ i18n.t('dock.audioDevice') }}</span>
            <span class="v" [class.ok]="st.has_audio_device">
              {{ st.has_audio_device ? i18n.t('dock.deviceActive') : i18n.t('dock.deviceNull') }}
            </span>
          </div>

          <label class="field">
            <span>{{ i18n.t('dock.activeSf2') }}</span>
            <select
              [ngModel]="st.soundfont_path"
              (ngModelChange)="audio.selectSoundfont($event)"
            >
              @for (sf of audio.soundfonts(); track sf.path) {
                <option [value]="sf.path">{{ sf.name }}</option>
              }
              @if (audio.soundfonts().length === 0) {
                <option [value]="st.soundfont_path">{{ st.soundfont_name }}</option>
              }
            </select>
          </label>
        }

        <button
          type="button"
          class="btn-dock"
          (click)="audio.browseAndSelectSoundfont()"
        >
          <app-icon name="folder" [size]="13" />
          <span>{{ i18n.t('dock.browseSf2') }}</span>
        </button>
      </section>

      <!-- USB-MIDI Input section -->
      <section class="dock-section">
        <div class="section-head">
          <h3>{{ i18n.t('midi.title') }}</h3>
          <button
            type="button"
            class="icon-btn"
            [title]="i18n.t('midi.refresh')"
            (click)="midi.refreshPorts()"
          >
            <app-icon name="refresh" [size]="12" />
          </button>
        </div>

        <label class="field">
          <span>{{ i18n.t('midi.port') }}</span>
          <select
            [ngModel]="midi.selectedPortId()"
            [disabled]="midi.isConnected()"
            (ngModelChange)="midi.selectedPortId.set($event)"
          >
            @for (port of midi.ports(); track port.id) {
              <option [value]="port.id">{{ port.name }}</option>
            }
          </select>
        </label>

        <div class="row-2">
          @if (!midi.isConnected()) {
            <button type="button" class="btn-dock primary" (click)="midi.connect()">
              <span>{{ i18n.t('midi.connect') }}</span>
            </button>
          } @else {
            <button type="button" class="btn-dock" (click)="midi.disconnect()">
              <span>{{ i18n.t('midi.disconnect') }}</span>
            </button>
          }

          <button
            type="button"
            class="btn-dock"
            [class.monitor-on]="midi.monitoring()"
            (click)="midi.setMonitoring(!midi.monitoring())"
          >
            <span>{{ i18n.t('midi.monitor') }}</span>
          </button>
        </div>

        <div class="midi-status mono">
          <span
            class="midi-dot"
            [class.connected]="midi.isConnected()"
            [class.recording]="midi.recording()"
          ></span>
          @if (midi.recording()) {
            <span class="rec-label">{{ i18n.t('midi.recording') }}</span>
          } @else if (midi.activeKeys().length > 0) {
            <span class="live-keys">{{ midi.activeKeysLabel() }}</span>
          } @else if (midi.isConnected()) {
            <span class="ok-label">{{ i18n.t('midi.connected') }}</span>
          } @else {
            <span class="idle-label">{{ i18n.t('midi.disconnected') }}</span>
          }
        </div>

        @if (midi.lastNoteCount(); as count) {
          <div class="midi-hint">{{ i18n.t('midi.recordedNotes').replace('{n}', '' + count) }}</div>
        }
        @if (midi.error(); as err) {
          <div class="midi-error">{{ err }}</div>
        }
      </section>

      <!-- Game Project Paths section -->
      @if (project.activeProject(); as p) {
        <section class="dock-section">
          <h3>{{ i18n.t('dock.projectSection') }}</h3>

          <div class="path-box">
            <span class="path-label">{{ i18n.t('dock.gameRoot') }}</span>
            <code class="mono">{{ p.root_path }}</code>
          </div>

          <div class="path-box">
            <span class="path-label">{{ i18n.t('dock.sourceDir') }}</span>
            <code class="mono">.sonatyr/</code>
          </div>

          <label class="field">
            <span>{{ i18n.t('dock.exportDir') }}</span>
            <input type="text" class="mono" [(ngModel)]="exportDir" />
          </label>

          <div class="row-2">
            <label class="field">
              <span>{{ i18n.t('dock.defaultFormat') }}</span>
              <select [(ngModel)]="exportFormat">
                <option value="wav">WAV</option>
                <option value="mp3">MP3</option>
                <option value="ogg">OGG</option>
              </select>
            </label>

            <label class="field">
              <span>{{ i18n.t('dock.defaultBpm') }}</span>
              <input type="number" min="30" max="240" [(ngModel)]="defaultBpm" />
            </label>
          </div>

          <button type="button" class="btn-dock primary" (click)="saveConfig()">
            <app-icon name="check" [size]="13" />
            <span>{{ savedFlash() ? i18n.t('dock.saved') : i18n.t('dock.saveConfig') }}</span>
          </button>

          @if (atelyrStatus(); as at) {
            @if (at.has_atelyr) {
              <div class="atelyr-badge mono">
                <div class="atelyr-head">
                  <span>{{ i18n.t('atelyr.badge') }}</span>
                  <button
                    type="button"
                    class="icon-btn"
                    [title]="i18n.t('midi.refresh')"
                    (click)="refreshAtelyr()"
                  >
                    <app-icon name="refresh" [size]="11" />
                  </button>
                </div>
                <div class="atelyr-counts">
                  <span class="pill-ok">{{ at.final_count }} {{ i18n.t('atelyr.final') }}</span>
                  <span class="pill-warn">{{ at.placeholder_count }} {{ i18n.t('atelyr.placeholder') }}</span>
                </div>
              </div>
            }
          }
        </section>
      }
    </aside>
  `,
  styles: `
    :host {
      display: flex;
      flex-shrink: 0;
    }

    .right-dock {
      width: var(--right-dock-width, 304px);
      flex-shrink: 0;
      background: var(--bg-panel);
      border-left: 1px solid var(--border-subtle);
      display: flex;
      flex-direction: column;
      overflow-y: auto;
    }

    .dock-header {
      height: 36px;
      padding: 0 12px;
      border-bottom: 1px solid var(--border-subtle);
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 11.5px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--text-secondary);
      flex-shrink: 0;
    }

    .dock-section {
      padding: 14px 12px;
      border-bottom: 1px solid var(--border-subtle);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .section-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    h3 {
      margin: 0;
      font-size: 11.5px;
      font-weight: 600;
      color: var(--text-primary);
    }

    .icon-btn {
      width: 22px;
      height: 22px;
      padding: 0;
      border: 0;
      border-radius: var(--radius-sm);
      background: transparent;
      color: var(--text-muted);
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    .icon-btn:hover {
      background: var(--bg-surface-hover);
      color: var(--text-primary);
    }

    .kv-grid {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 4px 10px;
      padding: 8px 10px;
      border-radius: var(--radius-sm);
      background: var(--bg-input);
      border: 1px solid var(--border-subtle);
      font-size: 11px;
    }

    .kv-grid .k {
      color: var(--text-muted);
    }

    .kv-grid .v {
      color: var(--text-secondary);
      font-weight: 600;
    }

    .kv-grid .v.ok {
      color: var(--emerald);
    }

    .field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-size: 11px;
      color: var(--text-secondary);
    }

    .field input,
    .field select {
      height: 28px;
      padding: 0 8px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--bg-input);
      font-size: 11.5px;
      min-width: 0;
    }

    .row-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }

    .path-box {
      padding: 6px 8px;
      border-radius: var(--radius-sm);
      background: var(--bg-input);
      border: 1px solid var(--border-subtle);
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .path-label {
      font-size: 10px;
      color: var(--text-muted);
    }

    .path-box code {
      font-size: 11px;
      color: var(--cyan);
      word-break: break-all;
    }

    .btn-dock {
      height: 29px;
      padding: 0 10px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--bg-surface);
      color: var(--text-primary);
      font-size: 11.5px;
      font-weight: 500;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
    }

    .btn-dock:hover {
      background: var(--bg-surface-hover);
      border-color: var(--accent-border);
    }

    .btn-dock.primary {
      background: var(--accent);
      border-color: var(--accent);
      color: var(--accent-text);
      font-weight: 600;
    }

    .btn-dock.primary:hover {
      background: var(--accent-hover);
    }

    .btn-dock.monitor-on {
      border-color: var(--cyan-border);
      background: var(--cyan-dim);
      color: var(--cyan);
    }

    .midi-status {
      display: flex;
      align-items: center;
      gap: 7px;
      padding: 6px 8px;
      border-radius: var(--radius-sm);
      background: var(--bg-input);
      border: 1px solid var(--border-subtle);
      font-size: 11px;
      min-height: 28px;
    }

    .midi-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--text-muted);
      flex-shrink: 0;
    }

    .midi-dot.connected {
      background: var(--emerald);
      box-shadow: 0 0 6px rgba(16, 185, 129, 0.6);
    }

    .midi-dot.recording {
      background: #ef4444;
      box-shadow: 0 0 8px rgba(239, 68, 68, 0.85);
      animation: midi-pulse 1s ease-in-out infinite;
    }

    @keyframes midi-pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.35; }
    }

    .live-keys {
      color: var(--cyan);
      font-weight: 700;
    }

    .ok-label {
      color: var(--emerald);
    }

    .rec-label {
      color: #f87171;
      font-weight: 700;
    }

    .idle-label {
      color: var(--text-muted);
    }

    .midi-hint {
      font-size: 10.5px;
      color: var(--text-secondary);
    }

    .midi-error {
      font-size: 10.5px;
      color: #f87171;
    }

    .atelyr-badge {
      margin-top: 2px;
      padding: 8px;
      border-radius: var(--radius-sm);
      background: var(--bg-input);
      border: 1px solid var(--border-subtle);
      display: flex;
      flex-direction: column;
      gap: 6px;
      font-size: 11px;
    }

    .atelyr-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      color: var(--text-secondary);
      font-weight: 600;
    }

    .atelyr-counts {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
    }

    .pill-ok,
    .pill-warn {
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 10.5px;
      font-weight: 600;
    }

    .pill-ok {
      background: var(--emerald-dim);
      color: var(--emerald);
      border: 1px solid var(--emerald-border);
    }

    .pill-warn {
      background: rgba(245, 158, 11, 0.14);
      color: #fbbf24;
      border: 1px solid rgba(245, 158, 11, 0.35);
    }
  `,
})
export class RightDockComponent {
  readonly i18n = inject(I18nService);
  readonly project = inject(ProjectStore);
  readonly audio = inject(AudioStore);
  readonly midi = inject(MidiInputStore);
  private readonly api = inject(TauriApiService);

  exportDir = 'assets/audio';
  exportFormat: ExportFormat = 'wav';
  defaultBpm = 120;
  readonly savedFlash = signal(false);
  readonly atelyrStatus = signal<AtelyrSyncSummary | null>(null);

  private _lastProjectKey = '';

  constructor() {
    effect(() => {
      const p = this.project.activeProject();
      if (p) {
        const key = `${p.root_path}:${p.config.updated_at}`;
        if (key !== this._lastProjectKey) {
          this._lastProjectKey = key;
          this.exportDir = p.config.export_dir;
          this.exportFormat = p.config.default_export_format;
          this.defaultBpm = p.config.default_bpm;
          untracked(() => {
            void this.refreshAtelyr();
          });
        }
      } else {
        untracked(() => this.atelyrStatus.set(null));
      }
    });
  }

  async refreshAtelyr(): Promise<void> {
    if (!this.api.available || this.project.isDemoMode() || !this.project.activeProject()) {
      this.atelyrStatus.set(null);
      return;
    }
    try {
      this.atelyrStatus.set(await this.api.getAtelyrStatus());
    } catch {
      this.atelyrStatus.set(null);
    }
  }

  async saveConfig(): Promise<void> {
    const p = this.project.activeProject();
    if (!p) return;
    const ok = await this.project.updateConfig({
      ...p.config,
      export_dir: this.exportDir,
      default_export_format: this.exportFormat,
      default_bpm: Number(this.defaultBpm) || 120,
    });
    if (ok) {
      this.savedFlash.set(true);
      setTimeout(() => this.savedFlash.set(false), 1800);
    }
  }
}
