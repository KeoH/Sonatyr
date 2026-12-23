import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  HostListener,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AudioStore } from '../../core/audio.store';
import { I18nService } from '../../core/i18n/i18n.service';
import { MidiInputStore } from '../../core/midi-input.store';
import { PatternClef } from '../../core/models';
import { midiNoteName } from '../../core/music-theory';
import {
  activeStaves,
  buildScoreDraw,
  drawKeySignature,
  durationTicks,
  hitTestScore,
  layoutPattern,
  LINE_SPACING,
  NoteDraw,
  NoteKind,
  nudgeScoreNote,
  PALETTE_KINDS,
  pitchAt,
  placeScoreNote,
  ScoreHit,
  Spelling,
  staffStep,
  systemAtTick,
  xOfTick,
  yOfStep,
} from '../../core/score/pattern-score';
import { buildPatternScorePdf } from '../../core/score/score-pdf';
import { SongStore } from '../../core/song.store';
import { TauriApiService } from '../../core/tauri-api.service';
import { IconComponent } from '../icon/icon.component';

const VALUE_LABELS: Record<NoteKind, string> = {
  whole: '1/1',
  half: '1/2',
  quarter: '1/4',
  eighth: '1/8',
  sixteenth: '1/16',
};

@Component({
  selector: 'app-score-view',
  standalone: true,
  imports: [FormsModule, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (songStore.bundle(); as b) {
      @let song = b.song;
      @let pat = songStore.selectedPattern();
      <div class="score-root">
        <section class="score-toolbar">
          <div class="group">
            <label class="inline-field">
              <span>{{ i18n.t('editor.pattern') }}</span>
              <select
                [ngModel]="pat?.id ?? ''"
                (ngModelChange)="songStore.selectedPatternId.set($event)"
              >
                @for (p of melodicPatterns(); track p.id) {
                  <option [value]="p.id">{{ p.name }} ({{ p.bars }}b)</option>
                }
              </select>
            </label>

            @if (pat && pat.clef !== 'percussion') {
              <label class="inline-field">
                <span>{{ i18n.t('editor.clef') }}</span>
                <select [ngModel]="pat.clef" (ngModelChange)="setClef($event)">
                  <option value="treble">Treble</option>
                  <option value="bass">Bass</option>
                  <option value="grand">Grand Staff</option>
                </select>
              </label>

              <div class="seg-group">
                @for (kind of paletteKinds; track kind) {
                  <button
                    type="button"
                    class="seg-btn mono"
                    [class.active]="noteKind() === kind"
                    (click)="noteKind.set(kind)"
                  >
                    {{ labelOf(kind) }}
                  </button>
                }
                <button
                  type="button"
                  class="seg-btn mono"
                  [class.active]="dotted()"
                  title="Dotted (.)"
                  (click)="dotted.update(v => !v)"
                >
                  ·
                </button>
              </div>

              <div class="seg-group">
                <button
                  type="button"
                  class="seg-btn"
                  [class.active]="spelling() === null"
                  (click)="spelling.set(null)"
                >
                  Key
                </button>
                <button
                  type="button"
                  class="seg-btn music"
                  [class.active]="spelling() === 'sharp'"
                  (click)="spelling.set('sharp')"
                >
                  ♯
                </button>
                <button
                  type="button"
                  class="seg-btn music"
                  [class.active]="spelling() === 'flat'"
                  (click)="spelling.set('flat')"
                >
                  ♭
                </button>
                <button
                  type="button"
                  class="seg-btn music"
                  [class.active]="spelling() === 'natural'"
                  (click)="spelling.set('natural')"
                >
                  ♮
                </button>
              </div>

              @if (selectedNoteId(); as selId) {
                <button type="button" class="btn-sm" (click)="toggleTie(selId)">
                  {{ i18n.t('score.tie') }}
                </button>
                <button type="button" class="btn-sm danger" (click)="deleteNote(selId)">
                  <app-icon name="trash" [size]="12" />
                </button>
              }
            }
          </div>

          <div class="group">
            <button type="button" class="btn-sm" [disabled]="!songStore.canUndo()" (click)="songStore.undo()">
              {{ i18n.t('arrange.undo') }}
            </button>
            <button type="button" class="btn-sm" [disabled]="!songStore.canRedo()" (click)="songStore.redo()">
              {{ i18n.t('arrange.redo') }}
            </button>
            <button
              type="button"
              class="btn-sm rec-btn"
              [class.recording]="midi.recording()"
              [title]="midi.recording() ? i18n.t('midi.stopRec') : i18n.t('midi.rec')"
              (click)="midi.toggleRecording(120)"
            >
              <span class="rec-dot"></span>
              <span>{{ midi.recording() ? i18n.t('midi.stopRec') : i18n.t('midi.rec') }}</span>
            </button>
            <button
              type="button"
              class="btn-sm"
              [disabled]="!pat || pat.clef === 'percussion' || exportingPdf()"
              (click)="exportPdf()"
            >
              <app-icon name="export" [size]="12" />
              <span>{{
                exportingPdf()
                  ? i18n.t('score.exportingPdf')
                  : pdfSavedFlash()
                    ? i18n.t('score.pdfSaved')
                    : i18n.t('score.exportPdf')
              }}</span>
            </button>
            <button type="button" class="btn-sm primary" (click)="songStore.playSelectedPattern()">
              <app-icon name="play" [size]="12" />
              <span>{{ i18n.t('editor.playPattern') }}</span>
            </button>
            <button type="button" class="btn-sm" (click)="songStore.stop()">
              <app-icon name="stop" [size]="11" />
            </button>
          </div>
        </section>

        @if (midi.recording()) {
          <section class="rec-hud mono">
            <div class="rec-hud-left">
              <span class="rec-dot pulse"></span>
              <strong>{{ i18n.t('midi.recordingInto', { pattern: midi.recordingTargetPatternName(), track: midi.recordingTargetTrackName() }) }}</strong>
              <span class="hud-pill">{{ i18n.t('midi.barBeat', { bar: midi.recordingBar(), beat: midi.recordingBeat() }) }}</span>
              <span class="hud-pill">{{ i18n.t('midi.capturedNotes', { n: midi.livePreviewNotes().length }) }}</span>
              @for (kn of midi.activeKeyNames(); track kn) {
                <span class="key-pill">{{ kn }}</span>
              }
            </div>
            <div class="rec-hud-right">
              <button
                type="button"
                class="btn-sm"
                [class.metro-on]="midi.metronomeEnabled()"
                (click)="midi.metronomeEnabled.update(v => !v)"
              >
                {{ i18n.t('midi.metronome') }}
              </button>
              <button type="button" class="btn-sm" (click)="midi.cancelRecording()">
                {{ i18n.t('midi.cancelRec') }}
              </button>
              <button type="button" class="btn-sm rec-stop" (click)="midi.stopAndCommitToPattern(120)">
                {{ i18n.t('midi.stopAndSave') }}
              </button>
            </div>
          </section>
        } @else if (midi.lastCommitSummary(); as summary) {
          <div class="commit-toast mono">
            <app-icon name="check" [size]="12" />
            <span>{{ summary }}</span>
          </div>
        }

        @if (pat && pat.clef !== 'percussion') {
          <div class="staff-scroll studio-scroll">
            @let layout = scoreLayout();
            @let draw = scoreDraw();
            <svg
              #svgEl
              class="score-svg"
              [attr.width]="layout.width"
              [attr.height]="layout.height"
              [attr.viewBox]="'0 0 ' + layout.width + ' ' + layout.height"
              (pointermove)="onPointerMove($event)"
              (pointerleave)="hoverHit.set(null)"
              (pointerdown)="onPointerDown($event)"
            >
              <!-- Systems -->
              @for (sys of layout.systems; track sys.index) {
                <!-- Grand staff brace line -->
                @if (sys.staves.treble && sys.staves.bass) {
                  <line
                    [attr.x1]="18"
                    [attr.y1]="sys.staves.treble.top"
                    [attr.x2]="18"
                    [attr.y2]="sys.staves.bass.bottom"
                    stroke="#8b5cf6"
                    stroke-width="3"
                    stroke-linecap="round"
                  />
                }

                <!-- Staff lines & clefs -->
                @if (sys.staves.treble; as tb) {
                  @for (i of [0, 1, 2, 3, 4]; track i) {
                    <line
                      x1="20"
                      [attr.y1]="tb.top + i * lineSpacing"
                      [attr.x2]="sys.right"
                      [attr.y2]="tb.top + i * lineSpacing"
                      stroke="#333d54"
                      stroke-width="1"
                    />
                  }
                  <text class="music clef" x="26" [attr.y]="tb.bottom - 1" font-size="38" fill="#e6edf3">
                    &#x1D11E;
                  </text>
                }

                @if (sys.staves.bass; as bb) {
                  @for (i of [0, 1, 2, 3, 4]; track i) {
                    <line
                      x1="20"
                      [attr.y1]="bb.top + i * lineSpacing"
                      [attr.x2]="sys.right"
                      [attr.y2]="bb.top + i * lineSpacing"
                      stroke="#333d54"
                      stroke-width="1"
                    />
                  }
                  <text class="music clef" x="26" [attr.y]="bb.top + 28" font-size="34" fill="#e6edf3">
                    &#x1D122;
                  </text>
                }

                <!-- Time signature on first system -->
                @if (sys.index === 0) {
                  @for (staff of stavesForPattern(); track staff) {
                    @if (sys.staves[staff]; as sb) {
                      <text class="timesig" x="56" [attr.y]="sb.top + 17" fill="#a78bfa" font-size="16" font-weight="700">
                        {{ song.time_sig_num }}
                      </text>
                      <text class="timesig" x="56" [attr.y]="sb.top + 37" fill="#a78bfa" font-size="16" font-weight="700">
                        {{ song.time_sig_den }}
                      </text>
                    }
                  }
                }

                <!-- Key signature -->
                @for (ks of keySignGlyphs(sys, song.key_fifths); track $index) {
                  <text class="music" [attr.x]="ks.x" [attr.y]="ks.y" font-size="18" fill="#cbd5e1">
                    {{ ks.glyph }}
                  </text>
                }

                <!-- Bar numbers & bar lines -->
                @for (bar of systemBars(sys.firstBar, sys.lastBar); track bar) {
                  @let bx = barX(sys, bar * layout.barTicks);
                  <text [attr.x]="bx + 4" [attr.y]="sys.top + 16" font-size="10" fill="#64748b" class="mono">
                    {{ bar + 1 }}
                  </text>
                  <line
                    [attr.x1]="bx"
                    [attr.y1]="barTop(sys)"
                    [attr.x2]="bx"
                    [attr.y2]="barBottom(sys)"
                    stroke="#475569"
                    stroke-width="1"
                  />
                }
                <line
                  [attr.x1]="sys.right"
                  [attr.y1]="barTop(sys)"
                  [attr.x2]="sys.right"
                  [attr.y2]="barBottom(sys)"
                  stroke="#94a3b8"
                  stroke-width="2"
                />
              }

              <!-- Whole-bar rest markers -->
              @for (rest of draw.rests; track rest.key) {
                <rect [attr.x]="rest.x - 6" [attr.y]="rest.y" width="12" height="5" fill="#475569" rx="1" />
              }

              <!-- Beams -->
              @for (bm of draw.beams; track bm.key) {
                <line
                  [attr.x1]="bm.x1"
                  [attr.y1]="bm.y1"
                  [attr.x2]="bm.x2"
                  [attr.y2]="bm.y2"
                  stroke="#e6edf3"
                  stroke-width="4"
                  stroke-linecap="round"
                />
              }

              <!-- Ties -->
              @for (tie of draw.ties; track tie.key) {
                <path [attr.d]="tie.d" fill="none" stroke="#a78bfa" stroke-width="1.8" />
              }

              <!-- Notes -->
              @for (n of draw.notes; track n.id) {
                <g
                  class="note-group"
                  [class.selected]="selectedNoteId() === n.id"
                  (pointerdown)="onNotePointerDown($event, n)"
                >
                  @for (ly of n.ledgers; track $index) {
                    <line
                      [attr.x1]="n.x - 10"
                      [attr.y1]="ly"
                      [attr.x2]="n.x + 10"
                      [attr.y2]="ly"
                      stroke="#64748b"
                      stroke-width="1"
                    />
                  }

                  @if (n.accidental) {
                    <text
                      class="music"
                      [attr.x]="n.x - 16"
                      [attr.y]="n.y + 5"
                      font-size="18"
                      fill="#22d3ee"
                    >
                      {{ n.accidental }}
                    </text>
                  }

                  <ellipse
                    [attr.cx]="n.x"
                    [attr.cy]="n.y"
                    rx="6.2"
                    ry="4.6"
                    [attr.transform]="'rotate(-18 ' + n.x + ' ' + n.y + ')'"
                    [attr.fill]="n.hollow ? '#0d1017' : (selectedNoteId() === n.id ? '#8b5cf6' : '#e6edf3')"
                    [attr.stroke]="selectedNoteId() === n.id ? '#c4b5fd' : '#e6edf3'"
                    stroke-width="1.7"
                  />

                  @if (n.dotted) {
                    <circle [attr.cx]="n.x + 10" [attr.cy]="n.y - 2" r="2" fill="#e6edf3" />
                  }

                  @if (n.hasStem) {
                    <line
                      [attr.x1]="n.stemX"
                      [attr.y1]="n.y"
                      [attr.x2]="n.stemX"
                      [attr.y2]="n.stemEnd"
                      [attr.stroke]="selectedNoteId() === n.id ? '#c4b5fd' : '#e6edf3'"
                      stroke-width="1.5"
                    />
                  }

                  @if (n.flags >= 1) {
                    <path
                      [attr.d]="flagPath(n)"
                      fill="none"
                      [attr.stroke]="selectedNoteId() === n.id ? '#c4b5fd' : '#e6edf3'"
                      stroke-width="1.8"
                    />
                  }
                </g>
              }

              <!-- Live MIDI recording cursor & ghost notes -->
              @if (midi.recording()) {
                @let recSys = recCursorSystem(layout);
                @let recX = barX(recSys, midi.recordingTick());
                <line
                  [attr.x1]="recX"
                  [attr.y1]="barTop(recSys) - 10"
                  [attr.x2]="recX"
                  [attr.y2]="barBottom(recSys) + 10"
                  stroke="#ef4444"
                  stroke-width="2"
                  pointer-events="none"
                />
                @for (ln of midi.livePreviewNotes(); track ln.tempId) {
                  @let lSys = recNoteSystem(layout, ln.startTick);
                  @let lStaff = pat.clef === 'bass' ? 'bass' : pat.clef === 'treble' ? 'treble' : (ln.key >= 60 ? 'treble' : 'bass');
                  @let lX = barX(lSys, ln.startTick) + 18;
                  @let lY = recNoteY(lSys, lStaff, ln.key);
                  <ellipse
                    [attr.cx]="lX"
                    [attr.cy]="lY"
                    rx="6.2"
                    ry="4.5"
                    [attr.transform]="'rotate(-18 ' + lX + ' ' + lY + ')'"
                    fill="#ef4444"
                    opacity="0.88"
                    pointer-events="none"
                  />
                }
              }

              <!-- Ghost hover preview -->
              @if (hoverHit(); as h) {
                @let gx = ghostX(h);
                @let gy = ghostY(h);
                <g opacity="0.55" pointer-events="none">
                  <ellipse
                    [attr.cx]="gx"
                    [attr.cy]="gy"
                    rx="6.2"
                    ry="4.6"
                    [attr.transform]="'rotate(-18 ' + gx + ' ' + gy + ')'"
                    fill="#22d3ee"
                  />
                  <text [attr.x]="gx + 10" [attr.y]="gy - 8" font-size="10" fill="#22d3ee" class="mono">
                    {{ ghostLabel(h) }}
                  </text>
                </g>
              }
            </svg>
          </div>
          <footer class="score-hint mono">{{ i18n.t('score.hint') }}</footer>
        } @else {
          <div class="empty-msg">{{ i18n.t('score.selectMelodic') }}</div>
        }
      </div>
    }
  `,
  styles: `
    :host {
      flex: 1;
      min-width: 0;
      min-height: 0;
      display: flex;
      flex-direction: column;
    }

    .score-root {
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
      background: var(--bg-app);
      overflow: hidden;
    }

    .score-toolbar {
      padding: 7px 14px;
      background: var(--bg-panel);
      border-bottom: 1px solid var(--border-subtle);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      flex-shrink: 0;
    }

    .group {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .inline-field {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-size: 11px;
      color: var(--text-muted);
    }

    .inline-field select {
      height: 25px;
      padding: 0 7px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--bg-input);
      font-size: 11.5px;
      color: var(--text-primary);
    }

    .seg-group {
      display: inline-flex;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      overflow: hidden;
    }

    .seg-btn {
      height: 25px;
      padding: 0 8px;
      border: 0;
      border-right: 1px solid var(--border-subtle);
      background: var(--bg-surface);
      color: var(--text-secondary);
      font-size: 11.5px;
    }

    .seg-btn:last-child {
      border-right: 0;
    }

    .seg-btn.active {
      background: var(--accent);
      color: var(--accent-text);
      font-weight: 700;
    }

    .btn-sm {
      height: 25px;
      padding: 0 9px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--bg-surface);
      color: var(--text-primary);
      font-size: 11.5px;
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }

    .btn-sm.primary {
      background: var(--accent);
      border-color: var(--accent);
      color: var(--accent-text);
      font-weight: 600;
    }

    .btn-sm.danger:hover {
      background: var(--danger-dim);
      border-color: rgba(239, 68, 68, 0.45);
      color: #fca5a5;
    }

    .staff-scroll {
      flex: 1;
      min-height: 0;
      overflow: auto;
      padding: 18px 20px;
      display: flex;
      justify-content: center;
      align-items: flex-start;
    }

    .score-svg {
      background: #111622;
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-lg);
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.35);
      cursor: crosshair;
      flex-shrink: 0;
    }

    .note-group {
      cursor: pointer;
    }

    .score-hint {
      padding: 6px 14px;
      background: var(--bg-panel);
      border-top: 1px solid var(--border-subtle);
      color: var(--text-muted);
      font-size: 11px;
      flex-shrink: 0;
    }

    .btn-sm.rec-btn {
      border-color: rgba(239, 68, 68, 0.45);
      color: #fca5a5;
    }

    .btn-sm.rec-btn.recording {
      background: rgba(239, 68, 68, 0.22);
      border-color: #ef4444;
      color: #fee2e2;
      font-weight: 700;
    }

    .rec-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #ef4444;
      flex-shrink: 0;
    }

    .btn-sm.rec-btn.recording .rec-dot {
      box-shadow: 0 0 8px rgba(239, 68, 68, 0.9);
      animation: rec-pulse 0.9s ease-in-out infinite;
    }

    @keyframes rec-pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.3; }
    }

    .rec-hud {
      padding: 6px 14px;
      background: rgba(127, 29, 29, 0.28);
      border-bottom: 1px solid rgba(239, 68, 68, 0.5);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      font-size: 11px;
      color: #fee2e2;
      flex-shrink: 0;
    }

    .rec-hud-left,
    .rec-hud-right {
      display: flex;
      align-items: center;
      gap: 7px;
      flex-wrap: wrap;
    }

    .rec-dot.pulse {
      box-shadow: 0 0 8px rgba(239, 68, 68, 0.9);
      animation: rec-pulse 0.85s ease-in-out infinite;
    }

    .hud-pill {
      padding: 1px 7px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.55);
      border: 1px solid rgba(248, 113, 113, 0.35);
      font-size: 10.5px;
    }

    .key-pill {
      padding: 1px 6px;
      border-radius: 4px;
      background: var(--cyan-dim);
      border: 1px solid var(--cyan-border);
      color: var(--cyan);
      font-weight: 700;
    }

    .btn-sm.metro-on {
      border-color: var(--cyan-border);
      background: var(--cyan-dim);
      color: var(--cyan);
    }

    .btn-sm.rec-stop {
      background: #dc2626;
      border-color: #ef4444;
      color: #fff;
      font-weight: 600;
    }

    .commit-toast {
      padding: 4px 14px;
      background: var(--emerald-dim);
      border-bottom: 1px solid var(--emerald-border);
      color: var(--emerald);
      font-size: 11px;
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }

    .empty-msg {
      margin: 48px auto;
      color: var(--text-muted);
      font-size: 13px;
    }
  `,
})
export class ScoreViewComponent {
  readonly i18n = inject(I18nService);
  readonly songStore = inject(SongStore);
  readonly audio = inject(AudioStore);
  readonly midi = inject(MidiInputStore);
  private readonly api = inject(TauriApiService);
  private readonly svgRef = viewChild<ElementRef<SVGSVGElement>>('svgEl');

  readonly lineSpacing = LINE_SPACING;
  readonly paletteKinds = PALETTE_KINDS;

  readonly noteKind = signal<NoteKind>('quarter');
  readonly dotted = signal<boolean>(false);
  readonly spelling = signal<Spelling>(null);
  readonly selectedNoteId = signal<string | null>(null);
  readonly hoverHit = signal<ScoreHit | null>(null);
  readonly exportingPdf = signal<boolean>(false);
  readonly pdfSavedFlash = signal<boolean>(false);

  readonly melodicPatterns = computed(() =>
    this.songStore.patternsList().filter((p) => p.clef !== 'percussion'),
  );

  readonly stavesForPattern = computed(() => {
    const pat = this.songStore.selectedPattern();
    return pat ? activeStaves(pat.clef) : ['treble' as const];
  });

  readonly scoreLayout = computed(() => {
    const pat = this.songStore.selectedPattern();
    const song = this.songStore.song();
    if (!pat || !song) {
      return layoutPattern(
        { schema_version: 1, id: '', name: '', bars: 1, clef: 'treble', notes: [] },
        4,
        4,
        0,
        180,
        880,
      );
    }
    return layoutPattern(pat, song.time_sig_num, song.time_sig_den, song.key_fifths, 180, 900);
  });

  readonly scoreDraw = computed(() => {
    const pat = this.songStore.selectedPattern();
    const song = this.songStore.song();
    if (!pat || !song) return { notes: [], beams: [], ties: [], rests: [] };
    return buildScoreDraw(pat, this.scoreLayout(), song.key_fifths);
  });

  labelOf(kind: NoteKind): string {
    return VALUE_LABELS[kind];
  }

  keySignGlyphs(sys: { index: number; staves: Record<string, { top: number; bottom: number } | undefined> }, fifths: number) {
    return drawKeySignature(sys as any, fifths);
  }

  systemBars(first: number, last: number): number[] {
    return Array.from({ length: last - first + 1 }, (_, i) => first + i);
  }

  barX(sys: any, tick: number): number {
    return xOfTick(sys, tick);
  }

  barTop(sys: any): number {
    return (sys.staves.treble ?? sys.staves.bass).top;
  }

  barBottom(sys: any): number {
    return (sys.staves.bass ?? sys.staves.treble).bottom;
  }

  flagPath(n: NoteDraw): string {
    if (n.up) {
      return `M ${n.stemX} ${n.stemEnd} C ${n.stemX + 8} ${n.stemEnd + 6}, ${n.stemX + 10} ${n.stemEnd + 14}, ${n.stemX + 5} ${n.stemEnd + 20}`;
    }
    return `M ${n.stemX} ${n.stemEnd} C ${n.stemX + 8} ${n.stemEnd - 6}, ${n.stemX + 10} ${n.stemEnd - 14}, ${n.stemX + 5} ${n.stemEnd - 20}`;
  }

  ghostX(h: ScoreHit): number {
    return xOfTick(h.system, h.tick) + 18;
  }

  ghostY(h: ScoreHit): number {
    return yOfStep(h.system, h.staff, h.step);
  }

  ghostLabel(h: ScoreHit): string {
    const fifths = this.songStore.song()?.key_fifths ?? 0;
    return midiNoteName(pitchAt(h.staff, h.step, this.spelling(), fifths).key);
  }

  recCursorSystem(layout: any): any {
    return systemAtTick(layout, this.midi.recordingTick());
  }

  recNoteSystem(layout: any, tick: number): any {
    return systemAtTick(layout, tick);
  }

  recNoteY(sys: any, staff: 'treble' | 'bass', key: number): number {
    return yOfStep(sys, staff, staffStep(staff, key, null));
  }

  setClef(clef: PatternClef): void {
    const pat = this.songStore.selectedPattern();
    if (!pat) return;
    this.songStore.mutatePattern(pat.id, (p) => ({ ...p, clef }));
  }

  private svgPoint(event: PointerEvent): { x: number; y: number } | null {
    const svg = this.svgRef()?.nativeElement;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  onPointerMove(event: PointerEvent): void {
    const pt = this.svgPoint(event);
    if (!pt) return;
    const grid = Math.min(480, durationTicks(this.noteKind(), this.dotted()));
    this.hoverHit.set(hitTestScore(this.scoreLayout(), pt.x, pt.y, grid));
  }

  onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    const pat = this.songStore.selectedPattern();
    const song = this.songStore.song();
    if (!pat || !song) return;
    const pt = this.svgPoint(event);
    if (!pt) return;
    const grid = Math.min(480, durationTicks(this.noteKind(), this.dotted()));
    const hit = hitTestScore(this.scoreLayout(), pt.x, pt.y, grid);
    if (!hit) return;

    const { pattern: nextPat, note } = placeScoreNote(
      pat,
      hit.staff,
      hit.tick,
      hit.step,
      this.noteKind(),
      this.dotted(),
      this.spelling(),
      song.key_fifths,
    );
    this.songStore.mutatePattern(pat.id, () => nextPat);
    this.selectedNoteId.set(note.id);
    const prog = this.songStore.selectedTrack()?.gm_program ?? 0;
    if (this.api.available) {
      void this.api.previewNote(note.key, prog, 92, false).catch(() => {});
    } else {
      void this.audio.previewNote(note.key, 92);
    }
  }

  onNotePointerDown(event: PointerEvent, note: NoteDraw): void {
    event.stopPropagation();
    this.selectedNoteId.set(note.id);
  }

  toggleTie(noteId: string): void {
    const pat = this.songStore.selectedPattern();
    if (!pat) return;
    this.songStore.mutatePattern(pat.id, (p) => ({
      ...p,
      notes: p.notes.map((n) => (n.id === noteId ? { ...n, tie_next: !n.tie_next } : n)),
    }));
  }

  deleteNote(noteId: string): void {
    const pat = this.songStore.selectedPattern();
    if (!pat) return;
    this.songStore.mutatePattern(pat.id, (p) => ({
      ...p,
      notes: p.notes.filter((n) => n.id !== noteId),
    }));
    if (this.selectedNoteId() === noteId) this.selectedNoteId.set(null);
  }

  async exportPdf(): Promise<void> {
    const song = this.songStore.song();
    const pat = this.songStore.selectedPattern();
    if (!song || !pat || pat.clef === 'percussion' || this.exportingPdf()) return;

    this.exportingPdf.set(true);
    try {
      const pdfBytes = buildPatternScorePdf({
        songTitle: song.title,
        bpm: song.bpm,
        timeSigNum: song.time_sig_num,
        timeSigDen: song.time_sig_den,
        keyFifths: song.key_fifths,
        pattern: pat,
      });
      const safeName = `${pat.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'score'}.pdf`;

      if (this.api.available) {
        const dest = await this.api.pickSavePdfPath(this.i18n.t('score.exportPdf'), safeName);
        if (!dest) return;
        await this.api.exportScorePdf(pdfBytes, safeName, dest);
      } else {
        const copy = new Uint8Array(pdfBytes.byteLength);
        copy.set(pdfBytes);
        const blob = new Blob([copy], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = safeName;
        a.click();
        URL.revokeObjectURL(url);
      }

      this.pdfSavedFlash.set(true);
      setTimeout(() => this.pdfSavedFlash.set(false), 1800);
    } finally {
      this.exportingPdf.set(false);
    }
  }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
    const sel = this.selectedNoteId();
    const pat = this.songStore.selectedPattern();
    const fifths = this.songStore.song()?.key_fifths ?? 0;

    if (['1', '2', '3', '4', '5'].includes(event.key)) {
      this.noteKind.set(PALETTE_KINDS[Number(event.key) - 1]);
    } else if (event.key === '.') {
      this.dotted.update((v) => !v);
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && sel) {
      this.deleteNote(sel);
    } else if (event.key === 'ArrowUp' && sel && pat) {
      event.preventDefault();
      this.songStore.mutatePattern(pat.id, (p) => nudgeScoreNote(p, sel, 1, fifths));
    } else if (event.key === 'ArrowDown' && sel && pat) {
      event.preventDefault();
      this.songStore.mutatePattern(pat.id, (p) => nudgeScoreNote(p, sel, -1, fifths));
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) this.songStore.redo();
      else this.songStore.undo();
    }
  }
}
