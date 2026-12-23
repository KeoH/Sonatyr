import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { I18nService } from '../../core/i18n/i18n.service';
import {
  AtelyrAssetStatus,
  AtelyrSyncSummary,
  EncoderCapabilities,
  ExportFormat,
  ExportMode,
  ExportSongResult,
} from '../../core/models';
import { ProjectStore } from '../../core/project.store';
import { SongStore } from '../../core/song.store';
import { TauriApiService } from '../../core/tauri-api.service';
import { UiLayoutStore } from '../../core/ui-layout.store';
import { IconComponent } from '../icon/icon.component';

@Component({
  selector: 'app-export-modal',
  standalone: true,
  imports: [FormsModule, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (layout.exportOpen()) {
      <div class="modal-backdrop" (click)="close()">
        <section class="export-dialog" role="dialog" aria-modal="true" (click)="$event.stopPropagation()">
          <header>
            <div class="head-title">
              <app-icon name="export" [size]="18" />
              <h2>{{ i18n.t('export.title') }}</h2>
            </div>
            <button type="button" class="close-btn" (click)="close()">
              <app-icon name="close" [size]="15" />
            </button>
          </header>

          @if (songStore.song(); as song) {
            <div class="body">
              <div class="field">
                <span>{{ i18n.t('export.mode') }}</span>
                <select [(ngModel)]="mode">
                  <option value="adaptive_stems">{{ i18n.t('export.modeStems') }}</option>
                  <option value="full_mix">{{ i18n.t('export.modeFull') }}</option>
                  <option value="midi">{{ i18n.t('export.modeMidi') }}</option>
                </select>
              </div>

              @if (mode !== 'midi') {
                <div class="field">
                  <span>{{ i18n.t('export.format') }}</span>
                  <div class="fmt-row">
                    <button type="button" class="fmt-pill" [class.active]="format === 'wav'" (click)="format = 'wav'">
                      WAV (PCM 16-bit)
                    </button>
                    <button
                      type="button"
                      class="fmt-pill"
                      [class.active]="format === 'ogg'"
                      [disabled]="!caps().ogg"
                      (click)="format = 'ogg'"
                    >
                      OGG Vorbis @if (!caps().ogg) { <span>(no ffmpeg)</span> }
                    </button>
                    <button
                      type="button"
                      class="fmt-pill"
                      [class.active]="format === 'mp3'"
                      [disabled]="!caps().mp3"
                      (click)="format = 'mp3'"
                    >
                      MP3 @if (!caps().mp3) { <span>(no ffmpeg)</span> }
                    </button>
                  </div>
                </div>

                <label class="chk">
                  <input type="checkbox" [(ngModel)]="seamlessLoop" />
                  <span>{{ i18n.t('export.seamlessLoop') }}</span>
                </label>

                <label class="chk">
                  <input type="checkbox" [(ngModel)]="includeIntro" />
                  <span>{{ i18n.t('export.includeIntro') }}</span>
                </label>
              }

              @if (mode === 'adaptive_stems') {
                <label class="chk">
                  <input type="checkbox" [(ngModel)]="writeManifest" />
                  <span>{{ i18n.t('export.writeManifest') }}</span>
                </label>
              }

              <div class="field">
                <span>{{ i18n.t('export.subpath') }}</span>
                <input type="text" class="mono" [(ngModel)]="subpath" />
                <small class="mono muted">
                  {{ project.activeProject()?.config?.export_dir }}/{{ subpath }}
                </small>
              </div>

              @if (atelyrStatus()?.has_atelyr) {
                <div class="field">
                  <span>{{ i18n.t('atelyr.exportSyncLabel') }}</span>
                  <select [(ngModel)]="atelyrSyncChoice">
                    <option value="none">{{ i18n.t('atelyr.syncNone') }}</option>
                    <option value="Placeholder">{{ i18n.t('atelyr.statusPlaceholder') }}</option>
                    <option value="Final">{{ i18n.t('atelyr.statusFinal') }}</option>
                  </select>
                </div>
              }

              @if (error(); as err) {
                <div class="err-box">{{ err }}</div>
              }

              @if (result(); as res) {
                <div class="ok-box">
                  <div class="ok-head">
                    <app-icon name="check" [size]="14" />
                    <strong>{{ i18n.t('export.done') }}</strong>
                  </div>
                  <div class="mono small">
                    loop: {{ res.loop_start_sample }}..{{ res.loop_end_sample }} @ {{ res.sample_rate }} Hz
                  </div>
                  <ul class="mono file-list">
                    @for (f of res.files; track f) {
                      <li>{{ f }}</li>
                    }
                    @if (res.manifest_path) {
                      <li class="manifest">{{ res.manifest_path }}</li>
                    }
                  </ul>
                </div>
              }
            </div>

            <footer>
              <button type="button" class="btn-ghost" (click)="close()">
                {{ i18n.t('welcome.cancel') }}
              </button>
              <button
                type="button"
                class="btn-primary"
                [disabled]="busy()"
                (click)="runExport()"
              >
                <app-icon name="export" [size]="13" />
                <span>{{ busy() ? i18n.t('export.exporting') : i18n.t('export.run') }}</span>
              </button>
            </footer>
          }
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
      z-index: 110;
    }

    .export-dialog {
      width: min(94vw, 520px);
      background: var(--bg-panel);
      border: 1px solid var(--border-strong);
      border-radius: var(--radius-lg);
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.65);
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    header {
      padding: 14px 18px;
      border-bottom: 1px solid var(--border-subtle);
      display: flex;
      align-items: center;
      justify-content: space-between;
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

    .body {
      padding: 16px 18px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .field {
      display: flex;
      flex-direction: column;
      gap: 5px;
      font-size: 12px;
      color: var(--text-secondary);
    }

    .field input,
    .field select {
      height: 32px;
      padding: 0 10px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--bg-input);
      font-size: 12.5px;
    }

    .muted {
      color: var(--text-muted);
      font-size: 11px;
    }

    .fmt-row {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
    }

    .fmt-pill {
      height: 30px;
      padding: 0 12px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--bg-surface);
      font-size: 12px;
      color: var(--text-secondary);
    }

    .fmt-pill.active {
      background: var(--accent-dim);
      border-color: var(--accent-border);
      color: var(--accent-hover);
      font-weight: 600;
    }

    .fmt-pill:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    .chk {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 12.5px;
      color: var(--text-primary);
    }

    .err-box {
      padding: 9px 12px;
      border-radius: var(--radius-sm);
      background: var(--danger-dim);
      border: 1px solid rgba(239, 68, 68, 0.45);
      color: #fecaca;
      font-size: 12px;
    }

    .ok-box {
      padding: 10px 12px;
      border-radius: var(--radius-sm);
      background: var(--emerald-dim);
      border: 1px solid var(--emerald-border);
      color: var(--emerald);
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .ok-head {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12.5px;
    }

    .small {
      font-size: 11px;
      color: var(--text-primary);
    }

    .file-list {
      margin: 0;
      padding-left: 16px;
      font-size: 10.5px;
      color: var(--text-primary);
      word-break: break-all;
    }

    .file-list .manifest {
      color: var(--cyan);
    }

    footer {
      padding: 12px 18px;
      border-top: 1px solid var(--border-subtle);
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }

    .btn-ghost,
    .btn-primary {
      height: 32px;
      padding: 0 14px;
      border-radius: var(--radius-sm);
      font-size: 12px;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }

    .btn-ghost {
      border: 1px solid var(--border-strong);
      background: var(--bg-surface);
      color: var(--text-secondary);
    }

    .btn-primary {
      border: 1px solid var(--accent);
      background: var(--accent);
      color: var(--accent-text);
    }

    .btn-primary:hover:not(:disabled) {
      background: var(--accent-hover);
    }
  `,
})
export class ExportModalComponent {
  readonly i18n = inject(I18nService);
  readonly layout = inject(UiLayoutStore);
  readonly project = inject(ProjectStore);
  readonly songStore = inject(SongStore);
  private readonly api = inject(TauriApiService);

  mode: ExportMode = 'adaptive_stems';
  format: ExportFormat = 'wav';
  seamlessLoop = true;
  includeIntro = false;
  writeManifest = true;
  subpath = 'music/main_theme';
  atelyrSyncChoice: 'none' | AtelyrAssetStatus = 'Final';

  readonly caps = signal<EncoderCapabilities>({ wav: true, midi: true, ogg: true, mp3: true });
  readonly atelyrStatus = signal<AtelyrSyncSummary | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly result = signal<ExportSongResult | null>(null);

  constructor() {
    effect(() => {
      if (this.layout.exportOpen()) {
        this.result.set(null);
        this.error.set(null);
        const s = this.songStore.song();
        if (s) this.subpath = s.export_subpath;
        const defFmt = this.project.activeProject()?.config.default_export_format;
        if (defFmt) this.format = defFmt;
        if (this.api.available) {
          this.api
            .getEncoderCapabilities()
            .then((c) => {
              this.caps.set(c);
              if (this.format === 'ogg' && !c.ogg) this.format = 'wav';
              if (this.format === 'mp3' && !c.mp3) this.format = 'wav';
            })
            .catch(() => {});
          if (!this.project.isDemoMode()) {
            this.api
              .getAtelyrStatus()
              .then((st) => this.atelyrStatus.set(st))
              .catch(() => this.atelyrStatus.set(null));
          } else {
            this.atelyrStatus.set(null);
          }
        }
      }
    });
  }

  close(): void {
    this.layout.exportOpen.set(false);
  }

  async runExport(): Promise<void> {
    const song = this.songStore.song();
    if (!song) return;
    this.songStore.flushSave();
    this.busy.set(true);
    this.error.set(null);
    this.result.set(null);

    if (!this.api.available || this.project.isDemoMode()) {
      this.result.set({
        output_dir: `/demo/starfall-rpg/assets/audio/${this.subpath}`,
        files:
          this.mode === 'midi'
            ? [`${song.slug}.mid`]
            : this.mode === 'full_mix'
              ? [`${song.slug}.${this.format}`]
              : song.stems.map((st) => `${st.id}.${this.format}`),
        manifest_path:
          this.mode === 'adaptive_stems' && this.writeManifest ? 'manifest.json' : null,
        sample_rate: 44100,
        loop_start_sample: 0,
        loop_end_sample: 44100 * 8,
      });
      this.busy.set(false);
      return;
    }

    try {
      const res = await this.api.exportSong({
        slug: song.slug,
        format: this.format,
        mode: this.mode,
        seamless_loop: this.seamlessLoop,
        include_intro: this.includeIntro,
        write_manifest: this.writeManifest,
        target_subpath: this.subpath,
        atelyr_status:
          this.atelyrStatus()?.has_atelyr && this.atelyrSyncChoice !== 'none'
            ? this.atelyrSyncChoice
            : null,
      });
      this.result.set(res);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    } finally {
      this.busy.set(false);
    }
  }
}
