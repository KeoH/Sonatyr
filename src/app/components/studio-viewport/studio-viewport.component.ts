import {
  ChangeDetectionStrategy,
  Component,
  computed,
  HostListener,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AudioStore } from '../../core/audio.store';
import { GM_PROGRAMS, gmProgramName } from '../../core/gm';
import { I18nService } from '../../core/i18n/i18n.service';
import { ProjectStore } from '../../core/project.store';
import { UiLayoutStore } from '../../core/ui-layout.store';
import { ArrangeViewComponent } from '../arrange-view/arrange-view.component';
import { IconComponent } from '../icon/icon.component';
import { PianoRollViewComponent } from '../piano-roll-view/piano-roll-view.component';
import { ScoreViewComponent } from '../score-view/score-view.component';
import { SfxStudioViewComponent } from '../sfx-studio-view/sfx-studio-view.component';

interface PianoKey {
  midi: number;
  label: string;
  isBlack: boolean;
  shortcut?: string;
  whiteIndex: number;
}

const WHITE_KEYS: readonly PianoKey[] = [
  { midi: 60, label: 'C4', isBlack: false, shortcut: 'A', whiteIndex: 0 },
  { midi: 62, label: 'D4', isBlack: false, shortcut: 'S', whiteIndex: 1 },
  { midi: 64, label: 'E4', isBlack: false, shortcut: 'D', whiteIndex: 2 },
  { midi: 65, label: 'F4', isBlack: false, shortcut: 'F', whiteIndex: 3 },
  { midi: 67, label: 'G4', isBlack: false, shortcut: 'G', whiteIndex: 4 },
  { midi: 69, label: 'A4', isBlack: false, shortcut: 'H', whiteIndex: 5 },
  { midi: 71, label: 'B4', isBlack: false, shortcut: 'J', whiteIndex: 6 },
  { midi: 72, label: 'C5', isBlack: false, shortcut: 'K', whiteIndex: 7 },
  { midi: 74, label: 'D5', isBlack: false, whiteIndex: 8 },
  { midi: 76, label: 'E5', isBlack: false, whiteIndex: 9 },
  { midi: 77, label: 'F5', isBlack: false, whiteIndex: 10 },
  { midi: 79, label: 'G5', isBlack: false, whiteIndex: 11 },
  { midi: 81, label: 'A5', isBlack: false, whiteIndex: 12 },
  { midi: 83, label: 'B5', isBlack: false, whiteIndex: 13 },
];

const BLACK_KEYS: readonly PianoKey[] = [
  { midi: 61, label: 'C#4', isBlack: true, shortcut: 'W', whiteIndex: 0 },
  { midi: 63, label: 'D#4', isBlack: true, shortcut: 'E', whiteIndex: 1 },
  { midi: 66, label: 'F#4', isBlack: true, shortcut: 'T', whiteIndex: 3 },
  { midi: 68, label: 'G#4', isBlack: true, shortcut: 'Y', whiteIndex: 4 },
  { midi: 70, label: 'A#4', isBlack: true, shortcut: 'U', whiteIndex: 5 },
  { midi: 73, label: 'C#5', isBlack: true, whiteIndex: 7 },
  { midi: 75, label: 'D#5', isBlack: true, whiteIndex: 8 },
  { midi: 78, label: 'F#5', isBlack: true, whiteIndex: 10 },
  { midi: 80, label: 'G#5', isBlack: true, whiteIndex: 11 },
  { midi: 82, label: 'A#5', isBlack: true, whiteIndex: 12 },
];

const SHORTCUT_MAP: Readonly<Record<string, number>> = {
  a: 60,
  w: 61,
  s: 62,
  e: 63,
  d: 64,
  f: 65,
  t: 66,
  g: 67,
  y: 68,
  h: 69,
  u: 70,
  j: 71,
  k: 72,
};

@Component({
  selector: 'app-studio-viewport',
  standalone: true,
  imports: [FormsModule, IconComponent, ArrangeViewComponent, PianoRollViewComponent, ScoreViewComponent, SfxStudioViewComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="viewport studio-scroll">
      <!-- Song strip -->
      <section class="song-strip">
        <div class="song-tabs">
          <span class="strip-label">{{ i18n.t('studio.songs') }}</span>
          @if (project.activeProject(); as p) {
            @for (song of p.songs; track song.slug) {
              <div class="song-chip" [class.active]="project.activeSong()?.slug === song.slug">
                <button
                  type="button"
                  class="song-chip-btn"
                  (click)="project.selectSong(song.slug)"
                >
                  <app-icon name="music" [size]="12" />
                  <span>{{ song.title }}</span>
                  <span class="chip-bpm mono">{{ song.bpm }}</span>
                </button>
                <button
                  type="button"
                  class="song-chip-del"
                  [title]="i18n.t('studio.deleteSong')"
                  (click)="project.deleteSong(song.slug)"
                >
                  <app-icon name="close" [size]="11" />
                </button>
              </div>
            }
          }
          @if (addingSong()) {
            <form class="add-song-form" (ngSubmit)="submitNewSong()">
              <input
                type="text"
                name="songTitle"
                [placeholder]="i18n.t('studio.songTitlePlaceholder')"
                [(ngModel)]="newSongTitle"
              />
              <button type="submit" class="btn-xs primary">{{ i18n.t('studio.create') }}</button>
              <button type="button" class="btn-xs" (click)="addingSong.set(false)">
                <app-icon name="close" [size]="12" />
              </button>
            </form>
          } @else {
            <button type="button" class="btn-new-song" (click)="openAddSong()">
              <app-icon name="plus" [size]="13" />
              <span>{{ i18n.t('studio.newSong') }}</span>
            </button>
          }
        </div>
        @if (project.isDemoMode()) {
          <span class="runtime-badge demo">{{ i18n.t('studio.demoBadge') }}</span>
        }
      </section>

      @if (layout.activeMode() === 'stems') {
        <app-arrange-view />
      } @else if (layout.activeMode() === 'pianoroll') {
        <app-piano-roll-view />
      } @else if (layout.activeMode() === 'score') {
        <app-score-view />
      } @else if (layout.activeMode() === 'sfx') {
        <app-sfx-studio-view />
      } @else {
      <div class="viewport-body">
        @if (layout.activeMode() === 'studio') {
          <!-- Active Song Structure & Stems -->
          @if (project.activeSong(); as song) {
            <section class="studio-card">
              <div class="card-head">
                <div>
                  <h2>{{ song.title }}</h2>
                  <p class="card-sub mono">
                    {{ i18n.t('studio.stemsSubtitle', { slug: song.slug }) }}
                  </p>
                </div>
                <div class="meta-pills mono">
                  <span class="pill">{{ song.bpm }} BPM</span>
                  <span class="pill">{{ song.time_sig_num }}/{{ song.time_sig_den }}</span>
                  <span class="pill">
                    {{ i18n.t('studio.introLabel') }}: {{ song.intro_bars }}
                  </span>
                  <span class="pill cyan">
                    {{ i18n.t('studio.loopLabel') }}: {{ song.loop_start_bar }}–{{
                      song.loop_end_bar
                    }}
                    {{ i18n.t('studio.bars') }}
                  </span>
                </div>
              </div>

              <div class="stem-grid">
                @for (stem of song.stems; track stem.id) {
                  <div class="stem-card">
                    <span class="stem-swatch" [style.background]="stem.color"></span>
                    <div class="stem-info">
                      <span class="stem-name">{{ stem.name }}</span>
                      <span class="stem-meta mono">
                        {{ trackCountForStem(stem.id) }} track(s) · vol
                        {{ (stem.default_volume * 100).toFixed(0) }}%
                      </span>
                    </div>
                  </div>
                }
              </div>
            </section>
          }

          <!-- Phase 0 Interactive Audio Engine Pad -->
          <section class="studio-card">
            <div class="card-head">
              <div>
                <h2>{{ i18n.t('studio.padTitle') }}</h2>
                <p class="card-sub">{{ i18n.t('studio.padSubtitle') }}</p>
              </div>
              <div class="pad-actions">
                <label class="inst-label">
                  <span>{{ i18n.t('studio.instrument') }}</span>
                  <select
                    [ngModel]="audio.selectedProgram()"
                    (ngModelChange)="audio.setProgram(+$event)"
                  >
                    @for (prog of availablePrograms(); track prog) {
                      <option [ngValue]="prog">{{ programLabel(prog) }}</option>
                    }
                  </select>
                </label>

                <button type="button" class="btn-action" (click)="audio.previewInstrument()">
                  <app-icon name="play" [size]="12" />
                  <span>{{ i18n.t('studio.previewArp') }}</span>
                </button>
                <button type="button" class="btn-action" (click)="audio.stop()">
                  <app-icon name="stop" [size]="12" />
                  <span>{{ i18n.t('studio.stop') }}</span>
                </button>
                <button
                  type="button"
                  class="btn-action primary"
                  [disabled]="audio.exporting()"
                  (click)="audio.exportTestWav()"
                >
                  <app-icon name="export" [size]="13" />
                  <span>{{ i18n.t('studio.exportWav') }}</span>
                </button>
              </div>
            </div>

            @if (audio.status()?.is_builtin) {
              <div class="hint-bar">{{ i18n.t('studio.noSoundfontFallback') }}</div>
            }

            @if (audio.lastExportedPath(); as expPath) {
              <div class="success-bar">
                <app-icon name="check" [size]="14" />
                <span>{{ i18n.t('studio.exportedTo') }}:</span>
                <code class="mono">{{ expPath }}</code>
              </div>
            }

            @if (audio.error(); as err) {
              <div class="error-bar" role="alert">{{ err }}</div>
            }

            <!-- 2-Octave Playable Keyboard (C4 - B5) -->
            <div class="keyboard-wrap">
              <div class="keyboard">
                @for (k of whiteKeys; track k.midi) {
                  <button
                    type="button"
                    class="key white"
                    [class.active]="activeKey() === k.midi"
                    (pointerdown)="playKey(k.midi)"
                  >
                    @if (k.shortcut) {
                      <span class="kbd mono">{{ k.shortcut }}</span>
                    }
                    <span class="note-label">{{ k.label }}</span>
                  </button>
                }
                @for (k of blackKeys; track k.midi) {
                  <button
                    type="button"
                    class="key black"
                    [class.active]="activeKey() === k.midi"
                    [style.left.%]="((k.whiteIndex + 0.68) / 14) * 100"
                    (pointerdown)="playKey(k.midi)"
                  >
                    @if (k.shortcut) {
                      <span class="kbd mono">{{ k.shortcut }}</span>
                    }
                  </button>
                }
              </div>
            </div>
          </section>
        } @else {
          <!-- Clean placeholder for Phase 1 / Phase 2 modes -->
          <section class="placeholder-card">
            <div class="placeholder-icon">
              <app-icon [name]="placeholderIcon()" [size]="28" />
            </div>
            <h2>{{ i18n.t('studio.comingSoonTitle', { phase: placeholderPhase() }) }}</h2>
            <p>
              {{
                i18n.t('studio.comingSoonBody', {
                  module: placeholderLabel(),
                })
              }}
            </p>
            <button type="button" class="btn-action primary" (click)="layout.setMode('stems')">
              <app-icon name="layers" [size]="13" />
              <span>{{ i18n.t('toolbar.stems') }}</span>
            </button>
          </section>
        }
      </div>
      }
    </main>
  `,
  styles: `
    :host {
      flex: 1;
      min-width: 0;
      min-height: 0;
      display: flex;
      flex-direction: column;
    }

    .viewport {
      flex: 1;
      min-width: 0;
      min-height: 0;
      display: flex;
      flex-direction: column;
      background:
        radial-gradient(540px 260px at 50% 0%, rgba(139, 92, 246, 0.06), transparent 70%),
        var(--bg-app);
      overflow-y: auto;
    }

    .song-strip {
      min-height: 40px;
      padding: 6px 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      background: rgba(19, 23, 34, 0.72);
      border-bottom: 1px solid var(--border-subtle);
      flex-shrink: 0;
      flex-wrap: wrap;
    }

    .song-tabs {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }

    .strip-label {
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--text-muted);
      margin-right: 4px;
    }

    .song-chip {
      display: inline-flex;
      align-items: center;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-subtle);
      background: var(--bg-surface);
      overflow: hidden;
    }

    .song-chip.active {
      border-color: var(--accent-border);
      background: var(--accent-dim);
    }

    .song-chip-btn {
      height: 24px;
      padding: 0 8px;
      border: 0;
      background: transparent;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-size: 12px;
      color: var(--text-secondary);
    }

    .song-chip.active .song-chip-btn {
      color: var(--text-primary);
      font-weight: 600;
    }

    .chip-bpm {
      font-size: 10.5px;
      color: var(--text-muted);
    }

    .song-chip-del {
      width: 20px;
      height: 24px;
      padding: 0;
      border: 0;
      background: transparent;
      color: var(--text-muted);
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    .song-chip-del:hover {
      background: var(--danger-dim);
      color: #fca5a5;
    }

    .btn-new-song {
      height: 24px;
      padding: 0 8px;
      border-radius: var(--radius-sm);
      border: 1px dashed var(--border-strong);
      background: transparent;
      color: var(--text-secondary);
      font-size: 11.5px;
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }

    .btn-new-song:hover {
      border-color: var(--accent-border);
      color: var(--accent-hover);
    }

    .add-song-form {
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }

    .add-song-form input {
      height: 24px;
      width: 190px;
      padding: 0 8px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--accent-border);
      background: var(--bg-input);
      font-size: 12px;
    }

    .btn-xs {
      height: 24px;
      padding: 0 8px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--bg-surface);
      font-size: 11px;
      display: inline-flex;
      align-items: center;
    }

    .btn-xs.primary {
      background: var(--accent);
      border-color: var(--accent);
      color: var(--accent-text);
      font-weight: 600;
    }

    .runtime-badge {
      padding: 2px 8px;
      border-radius: 999px;
      background: var(--emerald-dim);
      border: 1px solid var(--emerald-border);
      color: var(--emerald);
      font-size: 10.5px;
      font-weight: 600;
    }

    .runtime-badge.demo {
      background: var(--amber-dim);
      border-color: rgba(245, 158, 11, 0.45);
      color: var(--amber);
    }

    .viewport-body {
      padding: 18px;
      display: flex;
      flex-direction: column;
      gap: 16px;
      max-width: 1080px;
      width: 100%;
      margin: 0 auto;
    }

    .studio-card {
      padding: 16px 18px;
      border-radius: var(--radius-lg);
      background: var(--bg-panel);
      border: 1px solid var(--border-subtle);
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    .card-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
    }

    .card-head h2 {
      margin: 0;
      font-size: 15px;
      font-weight: 600;
      color: var(--text-primary);
    }

    .card-sub {
      margin: 2px 0 0;
      font-size: 12px;
      color: var(--text-secondary);
    }

    .meta-pills {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }

    .pill {
      padding: 2px 8px;
      border-radius: var(--radius-sm);
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      font-size: 11px;
      color: var(--text-secondary);
    }

    .pill.cyan {
      background: var(--cyan-dim);
      border-color: var(--cyan-border);
      color: var(--cyan);
    }

    .stem-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
      gap: 10px;
    }

    .stem-card {
      padding: 10px 12px;
      border-radius: var(--radius-md);
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .stem-swatch {
      width: 10px;
      height: 28px;
      border-radius: 999px;
      flex-shrink: 0;
    }

    .stem-info {
      display: flex;
      flex-direction: column;
      min-width: 0;
    }

    .stem-name {
      font-weight: 600;
      font-size: 12.5px;
      color: var(--text-primary);
    }

    .stem-meta {
      font-size: 11px;
      color: var(--text-muted);
    }

    .pad-actions {
      display: flex;
      align-items: flex-end;
      gap: 8px;
      flex-wrap: wrap;
    }

    .inst-label {
      display: flex;
      flex-direction: column;
      gap: 3px;
      font-size: 10.5px;
      color: var(--text-muted);
    }

    .inst-label select {
      height: 30px;
      min-width: 190px;
      padding: 0 8px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--bg-input);
      font-size: 12px;
    }

    .btn-action {
      height: 30px;
      padding: 0 11px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--bg-surface);
      color: var(--text-primary);
      font-size: 12px;
      font-weight: 500;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }

    .btn-action:hover:not(:disabled) {
      background: var(--bg-surface-hover);
      border-color: var(--accent-border);
    }

    .btn-action.primary {
      background: var(--accent);
      border-color: var(--accent);
      color: var(--accent-text);
      font-weight: 600;
    }

    .btn-action.primary:hover:not(:disabled) {
      background: var(--accent-hover);
    }

    .hint-bar {
      padding: 7px 10px;
      border-radius: var(--radius-sm);
      background: var(--amber-dim);
      border: 1px solid rgba(245, 158, 11, 0.32);
      color: #fde68a;
      font-size: 11.5px;
    }

    .success-bar {
      padding: 7px 10px;
      border-radius: var(--radius-sm);
      background: var(--emerald-dim);
      border: 1px solid var(--emerald-border);
      color: var(--emerald);
      font-size: 11.5px;
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }

    .success-bar code {
      color: var(--text-primary);
    }

    .error-bar {
      padding: 7px 10px;
      border-radius: var(--radius-sm);
      background: var(--danger-dim);
      border: 1px solid rgba(239, 68, 68, 0.4);
      color: #fecaca;
      font-size: 11.5px;
    }

    /* Interactive 2-octave keyboard */
    .keyboard-wrap {
      padding: 10px;
      border-radius: var(--radius-md);
      background: var(--bg-input);
      border: 1px solid var(--border-subtle);
      overflow-x: auto;
    }

    .keyboard {
      position: relative;
      display: flex;
      min-width: 560px;
      height: 152px;
      user-select: none;
    }

    .key.white {
      flex: 1;
      height: 100%;
      padding: 8px 2px;
      border: 1px solid #262e40;
      border-radius: 0 0 6px 6px;
      background: linear-gradient(180deg, #dde3ec 0%, #c8d1de 100%);
      color: #364152;
      display: flex;
      flex-direction: column;
      justify-content: flex-end;
      align-items: center;
      gap: 2px;
      transition: background 60ms ease;
    }

    .key.white:hover {
      background: linear-gradient(180deg, #eef2f7 0%, #d8e0eb 100%);
    }

    .key.white.active {
      background: linear-gradient(180deg, #c4b5fd 0%, #8b5cf6 100%);
      color: #fff;
    }

    .key.black {
      position: absolute;
      top: 0;
      width: 4.5%;
      height: 60%;
      z-index: 2;
      padding: 0 0 8px;
      border: 1px solid #0b0e14;
      border-radius: 0 0 5px 5px;
      background: linear-gradient(180deg, #252c3b 0%, #10141e 100%);
      color: var(--text-secondary);
      display: flex;
      flex-direction: column;
      justify-content: flex-end;
      align-items: center;
      box-shadow: 0 4px 10px rgba(0, 0, 0, 0.55);
    }

    .key.black:hover {
      background: linear-gradient(180deg, #323c52 0%, #1a2030 100%);
    }

    .key.black.active {
      background: linear-gradient(180deg, #22d3ee 0%, #0891b2 100%);
      color: #062129;
    }

    .kbd {
      font-size: 9.5px;
      font-weight: 700;
      opacity: 0.72;
    }

    .note-label {
      font-size: 9.5px;
      font-weight: 600;
    }

    .placeholder-card {
      margin: 40px auto;
      max-width: 480px;
      padding: 36px 28px;
      border-radius: var(--radius-lg);
      background: var(--bg-panel);
      border: 1px dashed var(--border-strong);
      text-align: center;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 12px;
    }

    .placeholder-icon {
      width: 56px;
      height: 56px;
      border-radius: 14px;
      background: var(--accent-dim);
      border: 1px solid var(--accent-border);
      color: var(--accent-hover);
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    .placeholder-card h2 {
      margin: 0;
      font-size: 16px;
    }

    .placeholder-card p {
      margin: 0;
      color: var(--text-secondary);
      font-size: 12.5px;
      max-width: 380px;
    }
  `,
})
export class StudioViewportComponent {
  readonly i18n = inject(I18nService);
  readonly project = inject(ProjectStore);
  readonly audio = inject(AudioStore);
  readonly layout = inject(UiLayoutStore);

  readonly whiteKeys = WHITE_KEYS;
  readonly blackKeys = BLACK_KEYS;
  readonly activeKey = signal<number | null>(null);
  readonly addingSong = signal(false);
  newSongTitle = '';

  readonly availablePrograms = computed<number[]>(() => {
    const progs = this.audio.status()?.gm_programs ?? [];
    if (progs.length === 0) return [0];
    const curated = GM_PROGRAMS.map((g) => g.program).filter((p) => progs.includes(p));
    return curated.length > 0 ? curated : progs.slice(0, 32);
  });

  programLabel(program: number): string {
    return gmProgramName(program);
  }

  trackCountForStem(stemId: string): number {
    return this.project.activeSong()?.tracks.filter((t) => t.stem_id === stemId).length ?? 0;
  }

  openAddSong(): void {
    this.newSongTitle = '';
    this.addingSong.set(true);
  }

  submitNewSong(): void {
    const title = this.newSongTitle.trim();
    if (!title) return;
    const bpm = this.project.activeProject()?.config.default_bpm ?? 120;
    this.addingSong.set(false);
    void this.project.createSong(title, bpm);
  }

  playKey(midi: number): void {
    this.activeKey.set(midi);
    void this.audio.previewNote(midi);
    setTimeout(() => {
      if (this.activeKey() === midi) {
        this.activeKey.set(null);
      }
    }, 240);
  }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
    const midi = SHORTCUT_MAP[event.key.toLowerCase()];
    if (midi !== undefined && this.layout.activeMode() === 'studio') {
      this.playKey(midi);
    }
  }

  placeholderPhase(): string {
    return this.layout.activeMode() === 'sfx' ? 'Phase 2' : 'Phase 1';
  }

  placeholderLabel(): string {
    return this.i18n.t(`toolbar.${this.layout.activeMode()}`);
  }

  placeholderIcon() {
    switch (this.layout.activeMode()) {
      case 'stems':
        return 'layers' as const;
      case 'pianoroll':
        return 'piano' as const;
      case 'score':
        return 'staff' as const;
      default:
        return 'waveform' as const;
    }
  }
}
