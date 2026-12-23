import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AudioStore } from '../../core/audio.store';
import { I18nService, Language } from '../../core/i18n/i18n.service';
import { MidiInputStore } from '../../core/midi-input.store';
import { AtelyrSyncSummary, ExportFormat } from '../../core/models';
import { ProjectStore } from '../../core/project.store';
import { TauriApiService } from '../../core/tauri-api.service';
import { SettingsTab, UiLayoutStore } from '../../core/ui-layout.store';
import { IconComponent } from '../icon/icon.component';

@Component({
  selector: 'app-settings-modal',
  standalone: true,
  imports: [FormsModule, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (layout.settingsOpen()) {
      <div class="modal-backdrop" (click)="close()">
        <section class="settings-dialog" role="dialog" aria-modal="true" (click)="$event.stopPropagation()">
          <header>
            <div class="head-title">
              <app-icon name="settings" [size]="17" />
              <h2>{{ i18n.t('settings.title') }}</h2>
            </div>
            <button type="button" class="close-btn" (click)="close()">
              <app-icon name="close" [size]="15" />
            </button>
          </header>

          <div class="settings-body">
            <nav class="settings-nav" aria-label="Settings tabs">
              <button
                type="button"
                class="nav-item"
                [class.active]="layout.settingsTab() === 'general'"
                (click)="layout.settingsTab.set('general')"
              >
                <app-icon name="globe" [size]="14" />
                <span>{{ i18n.t('settings.tabGeneral') }}</span>
              </button>
              <button
                type="button"
                class="nav-item"
                [class.active]="layout.settingsTab() === 'audio'"
                (click)="layout.settingsTab.set('audio')"
              >
                <app-icon name="volume" [size]="14" />
                <span>{{ i18n.t('settings.tabAudio') }}</span>
              </button>
              <button
                type="button"
                class="nav-item"
                [class.active]="layout.settingsTab() === 'midi'"
                (click)="layout.settingsTab.set('midi')"
              >
                <app-icon name="piano" [size]="14" />
                <span>{{ i18n.t('settings.tabMidi') }}</span>
              </button>
              <button
                type="button"
                class="nav-item"
                [class.active]="layout.settingsTab() === 'project'"
                [disabled]="!project.hasActiveProject()"
                (click)="layout.settingsTab.set('project')"
              >
                <app-icon name="folder" [size]="14" />
                <span>{{ i18n.t('settings.tabProject') }}</span>
              </button>
            </nav>

            <div class="settings-pane studio-scroll">
              @switch (layout.settingsTab()) {
                @case ('general') {
                  <section class="pane-section">
                    <h3>{{ i18n.t('settings.language') }}</h3>
                    <p class="pane-desc">{{ i18n.t('settings.languageHint') }}</p>
                    <div class="lang-cards">
                      <button
                        type="button"
                        class="lang-card"
                        [class.active]="i18n.language() === 'es'"
                        (click)="setLanguage('es')"
                      >
                        <strong>Español</strong>
                        <span class="mono">ES</span>
                      </button>
                      <button
                        type="button"
                        class="lang-card"
                        [class.active]="i18n.language() === 'en'"
                        (click)="setLanguage('en')"
                      >
                        <strong>English</strong>
                        <span class="mono">EN</span>
                      </button>
                    </div>
                  </section>

                  <section class="pane-section">
                    <h3>{{ i18n.t('settings.application') }}</h3>
                    <div class="kv-box mono">
                      <span class="k">{{ i18n.t('settings.version') }}</span>
                      <span class="v">0.1.0</span>
                      <span class="k">{{ i18n.t('settings.bundleId') }}</span>
                      <span class="v cyan">dev.sonatyr.studio</span>
                    </div>
                  </section>
                }

                @case ('audio') {
                  <section class="pane-section">
                    <div class="section-head">
                      <h3>{{ i18n.t('dock.soundfontSection') }}</h3>
                      <button
                        type="button"
                        class="btn-sm"
                        (click)="audio.refresh()"
                      >
                        <app-icon name="refresh" [size]="12" />
                        <span>{{ i18n.t('menu.reloadSoundfonts') }}</span>
                      </button>
                    </div>

                    @if (audio.status(); as st) {
                      <div class="kv-box mono">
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

                    <button type="button" class="btn-action" (click)="audio.browseAndSelectSoundfont()">
                      <app-icon name="folder" [size]="13" />
                      <span>{{ i18n.t('dock.browseSf2') }}</span>
                    </button>
                  </section>
                }

                @case ('midi') {
                  <section class="pane-section">
                    <div class="section-head">
                      <h3>{{ i18n.t('midi.title') }}</h3>
                      <button type="button" class="btn-sm" (click)="midi.refreshPorts()">
                        <app-icon name="refresh" [size]="12" />
                        <span>{{ i18n.t('midi.refresh') }}</span>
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

                    <div class="btn-row">
                      @if (!midi.isConnected()) {
                        <button type="button" class="btn-action primary" (click)="midi.connect()">
                          {{ i18n.t('midi.connect') }}
                        </button>
                      } @else {
                        <button type="button" class="btn-action" (click)="midi.disconnect()">
                          {{ i18n.t('midi.disconnect') }}
                        </button>
                      }

                      <button
                        type="button"
                        class="btn-action"
                        [class.toggled]="midi.monitoring()"
                        (click)="midi.setMonitoring(!midi.monitoring())"
                      >
                        {{ i18n.t('midi.monitor') }}
                      </button>
                    </div>

                    <label class="chk">
                      <input
                        type="checkbox"
                        [ngModel]="midi.metronomeEnabled()"
                        (ngModelChange)="midi.metronomeEnabled.set($event)"
                      />
                      <span>{{ i18n.t('midi.metronome') }}</span>
                    </label>

                    <div class="midi-status mono">
                      <span
                        class="midi-dot"
                        [class.connected]="midi.isConnected()"
                        [class.recording]="midi.recording()"
                      ></span>
                      @if (midi.recording()) {
                        <span class="rec-label">{{ i18n.t('midi.recording') }}</span>
                      } @else if (midi.activeKeys().length > 0) {
                        <span class="cyan">{{ midi.activeKeysLabel() }}</span>
                      } @else if (midi.isConnected()) {
                        <span class="ok">{{ i18n.t('midi.connected') }}</span>
                      } @else {
                        <span class="muted">{{ i18n.t('midi.disconnected') }}</span>
                      }
                    </div>
                  </section>
                }

                @case ('project') {
                  @if (project.activeProject(); as p) {
                    <section class="pane-section">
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

                      <button type="button" class="btn-action primary" (click)="saveConfig()">
                        <app-icon name="check" [size]="13" />
                        <span>{{ savedFlash() ? i18n.t('dock.saved') : i18n.t('dock.saveConfig') }}</span>
                      </button>

                      @if (atelyrStatus(); as at) {
                        @if (at.has_atelyr) {
                          <div class="atelyr-box mono">
                            <div class="section-head">
                              <strong>{{ i18n.t('atelyr.badge') }}</strong>
                              <button type="button" class="btn-sm" (click)="refreshAtelyr()">
                                <app-icon name="refresh" [size]="11" />
                              </button>
                            </div>
                            <div class="atelyr-pills">
                              <span class="pill-ok">{{ at.final_count }} {{ i18n.t('atelyr.final') }}</span>
                              <span class="pill-warn">{{ at.placeholder_count }} {{ i18n.t('atelyr.placeholder') }}</span>
                            </div>
                          </div>
                        }
                      }
                    </section>
                  }
                }
              }
            </div>
          </div>

          <footer>
            <button type="button" class="btn-ghost" (click)="close()">
              {{ i18n.t('about.close') }}
            </button>
          </footer>
        </section>
      </div>
    }
  `,
  styles: `
    .modal-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(6, 8, 13, 0.72);
      backdrop-filter: blur(4px);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 120;
    }

    .settings-dialog {
      width: min(94vw, 680px);
      height: min(86vh, 520px);
      background: var(--bg-panel);
      border: 1px solid var(--border-strong);
      border-radius: var(--radius-lg);
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.65);
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    header {
      padding: 13px 18px;
      border-bottom: 1px solid var(--border-subtle);
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-shrink: 0;
    }

    .head-title {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      color: var(--accent-hover);
    }

    h2 {
      margin: 0;
      font-size: 15px;
      color: var(--text-primary);
    }

    .close-btn {
      width: 28px;
      height: 28px;
      border: 0;
      border-radius: var(--radius-sm);
      background: transparent;
      color: var(--text-muted);
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    .close-btn:hover {
      background: var(--bg-surface-hover);
      color: var(--text-primary);
    }

    .settings-body {
      flex: 1;
      min-height: 0;
      display: flex;
      overflow: hidden;
    }

    .settings-nav {
      width: 176px;
      flex-shrink: 0;
      padding: 12px 10px;
      background: var(--bg-input);
      border-right: 1px solid var(--border-subtle);
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .nav-item {
      height: 34px;
      padding: 0 10px;
      border: 1px solid transparent;
      border-radius: var(--radius-sm);
      background: transparent;
      color: var(--text-secondary);
      font-size: 12.5px;
      font-weight: 500;
      display: flex;
      align-items: center;
      gap: 8px;
      text-align: left;
    }

    .nav-item:hover:not(:disabled) {
      background: var(--bg-surface-hover);
      color: var(--text-primary);
    }

    .nav-item.active {
      background: var(--accent-dim);
      border-color: var(--accent-border);
      color: var(--accent-hover);
      font-weight: 600;
    }

    .nav-item:disabled {
      opacity: 0.4;
      cursor: not-allowed;
    }

    .settings-pane {
      flex: 1;
      min-width: 0;
      padding: 18px 20px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 20px;
    }

    .pane-section {
      display: flex;
      flex-direction: column;
      gap: 11px;
    }

    .section-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    h3 {
      margin: 0;
      font-size: 12.5px;
      font-weight: 600;
      color: var(--text-primary);
    }

    .pane-desc {
      margin: 0;
      font-size: 12px;
      color: var(--text-secondary);
    }

    .lang-cards {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
    }

    .lang-card {
      padding: 12px 14px;
      border-radius: var(--radius-md);
      border: 1px solid var(--border-strong);
      background: var(--bg-surface);
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 13px;
    }

    .lang-card.active {
      border-color: var(--accent-border);
      background: var(--accent-dim);
      color: var(--accent-hover);
    }

    .kv-box {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 6px 12px;
      padding: 10px 12px;
      border-radius: var(--radius-sm);
      background: var(--bg-input);
      border: 1px solid var(--border-subtle);
      font-size: 11.5px;
    }

    .kv-box .k { color: var(--text-muted); }
    .kv-box .v { color: var(--text-secondary); font-weight: 600; }
    .ok { color: var(--emerald) !important; }
    .cyan { color: var(--cyan) !important; }
    .muted { color: var(--text-muted); }
    .rec-label { color: #f87171; font-weight: 700; }

    .field {
      display: flex;
      flex-direction: column;
      gap: 5px;
      font-size: 12px;
      color: var(--text-secondary);
    }

    .field input,
    .field select {
      height: 31px;
      padding: 0 9px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--bg-input);
      font-size: 12px;
    }

    .row-2,
    .btn-row {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }

    .path-box {
      padding: 8px 10px;
      border-radius: var(--radius-sm);
      background: var(--bg-input);
      border: 1px solid var(--border-subtle);
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .path-label { font-size: 10.5px; color: var(--text-muted); }
    .path-box code { font-size: 11px; color: var(--cyan); word-break: break-all; }

    .btn-sm {
      height: 26px;
      padding: 0 9px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--bg-surface);
      font-size: 11px;
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }

    .btn-action {
      height: 32px;
      padding: 0 12px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--bg-surface);
      color: var(--text-primary);
      font-size: 12px;
      font-weight: 500;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
    }

    .btn-action.primary {
      background: var(--accent);
      border-color: var(--accent);
      color: var(--accent-text);
      font-weight: 600;
    }

    .btn-action.toggled {
      border-color: var(--cyan-border);
      background: var(--cyan-dim);
      color: var(--cyan);
    }

    .chk {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 12px;
      color: var(--text-primary);
    }

    .midi-status {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 10px;
      border-radius: var(--radius-sm);
      background: var(--bg-input);
      border: 1px solid var(--border-subtle);
      font-size: 11.5px;
    }

    .midi-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--text-muted);
    }

    .midi-dot.connected { background: var(--emerald); }
    .midi-dot.recording { background: #ef4444; }

    .atelyr-box {
      padding: 10px;
      border-radius: var(--radius-sm);
      background: var(--bg-input);
      border: 1px solid var(--border-subtle);
      display: flex;
      flex-direction: column;
      gap: 8px;
      font-size: 11.5px;
    }

    .atelyr-pills { display: flex; gap: 6px; flex-wrap: wrap; }
    .pill-ok {
      padding: 2px 8px;
      border-radius: 999px;
      background: var(--emerald-dim);
      color: var(--emerald);
      border: 1px solid var(--emerald-border);
      font-size: 11px;
    }
    .pill-warn {
      padding: 2px 8px;
      border-radius: 999px;
      background: rgba(245, 158, 11, 0.14);
      color: #fbbf24;
      border: 1px solid rgba(245, 158, 11, 0.35);
      font-size: 11px;
    }

    footer {
      padding: 11px 18px;
      border-top: 1px solid var(--border-subtle);
      display: flex;
      justify-content: flex-end;
      flex-shrink: 0;
    }

    .btn-ghost {
      height: 30px;
      padding: 0 14px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--bg-surface);
      color: var(--text-secondary);
      font-size: 12px;
      font-weight: 600;
    }
  `,
})
export class SettingsModalComponent {
  readonly i18n = inject(I18nService);
  readonly layout = inject(UiLayoutStore);
  readonly project = inject(ProjectStore);
  readonly audio = inject(AudioStore);
  readonly midi = inject(MidiInputStore);
  private readonly api = inject(TauriApiService);

  exportDir = 'assets/audio';
  exportFormat: ExportFormat = 'wav';
  defaultBpm = 120;
  readonly savedFlash = signal(false);
  readonly atelyrStatus = signal<AtelyrSyncSummary | null>(null);

  constructor() {
    effect(() => {
      if (this.layout.settingsOpen()) {
        const p = this.project.activeProject();
        if (p) {
          this.exportDir = p.config.export_dir;
          this.exportFormat = p.config.default_export_format;
          this.defaultBpm = p.config.default_bpm;
          untracked(() => {
            void this.refreshAtelyr();
          });
        } else if (this.layout.settingsTab() === 'project') {
          untracked(() => this.layout.settingsTab.set('general' as SettingsTab));
        }
      }
    });
  }

  close(): void {
    this.layout.settingsOpen.set(false);
  }

  setLanguage(lang: Language): void {
    this.i18n.setLanguage(lang);
    if (this.api.available) {
      void this.api.setLanguage(lang);
    }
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
