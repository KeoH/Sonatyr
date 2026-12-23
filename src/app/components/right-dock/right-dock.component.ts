import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AudioStore } from '../../core/audio.store';
import { I18nService } from '../../core/i18n/i18n.service';
import { ExportFormat } from '../../core/models';
import { ProjectStore } from '../../core/project.store';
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
        </section>
      }
    </aside>
  `,
  styles: `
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
  `,
})
export class RightDockComponent {
  readonly i18n = inject(I18nService);
  readonly project = inject(ProjectStore);
  readonly audio = inject(AudioStore);

  exportDir = 'assets/audio';
  exportFormat: ExportFormat = 'wav';
  defaultBpm = 120;
  readonly savedFlash = signal(false);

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
        }
      }
    });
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
