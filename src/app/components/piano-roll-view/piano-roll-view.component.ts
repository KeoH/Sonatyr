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
import { I18nService } from '../../core/i18n/i18n.service';
import { MidiInputStore } from '../../core/midi-input.store';
import { PatternClef, PatternNote } from '../../core/models';
import {
  barTicks,
  buildChordKeys,
  ChordStamp,
  GM_DRUM_ROWS,
  isBlackKey,
  isInScale,
  midiNoteName,
  msToTicks,
  NOTE_NAMES,
  ScaleId,
  SCALES,
  snapToScale,
  uid,
} from '../../core/music-theory';
import { SongStore } from '../../core/song.store';
import { TauriApiService } from '../../core/tauri-api.service';
import { IconComponent } from '../icon/icon.component';

const MIN_MIDI = 36; // C2
const MAX_MIDI = 84; // C6
const ROW_H = 18;
const STEP_PX = 24;
const TICK_MIN_STEP = 120; // 1/16 note at 480 TPQ

interface NoteDrag {
  mode: 'move' | 'resize';
  noteId: string;
  startX: number;
  startY: number;
  origTick: number;
  origKey: number;
  origDur: number;
}

@Component({
  selector: 'app-piano-roll-view',
  standalone: true,
  imports: [FormsModule, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(window:pointermove)': 'onPointerMove($event)',
    '(window:pointerup)': 'onPointerUp()',
  },
  template: `
    @if (songStore.bundle()) {
      @let pat = songStore.selectedPattern();
      <div class="pr-root">
        <!-- Pattern Header Bar -->
        <section class="pr-bar">
          <div class="group">
            <label class="inline-field">
              <span>{{ i18n.t('editor.pattern') }}</span>
              <select
                [ngModel]="pat?.id ?? ''"
                (ngModelChange)="songStore.selectedPatternId.set($event)"
              >
                @for (p of songStore.patternsList(); track p.id) {
                  <option [value]="p.id">{{ p.name }} ({{ p.bars }}b)</option>
                }
              </select>
            </label>
            <button type="button" class="btn-sm" (click)="newPattern()">
              <app-icon name="plus" [size]="12" />
              <span>{{ i18n.t('editor.newPattern') }}</span>
            </button>

            @if (pat) {
              <input
                type="text"
                class="pat-rename"
                [ngModel]="pat.name"
                (ngModelChange)="renamePattern($event)"
              />
              <label class="inline-field">
                <span>{{ i18n.t('studio.bars') }}</span>
                <input
                  type="number"
                  class="narrow"
                  min="1"
                  max="16"
                  [ngModel]="pat.bars"
                  (ngModelChange)="setBars(+$event)"
                />
              </label>
              <label class="inline-field">
                <span>{{ i18n.t('editor.clef') }}</span>
                <select [ngModel]="pat.clef" (ngModelChange)="setClef($event)">
                  <option value="treble">Treble</option>
                  <option value="bass">Bass</option>
                  <option value="grand">Grand</option>
                  <option value="percussion">Percussion</option>
                </select>
              </label>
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
              (click)="midi.toggleRecording(gridTicks())"
            >
              <span class="rec-dot"></span>
              <span>{{ midi.recording() ? i18n.t('midi.stopRec') : i18n.t('midi.rec') }}</span>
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
              <button type="button" class="btn-sm rec-stop" (click)="midi.stopAndCommitToPattern(gridTicks())">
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

        @if (pat) {
          @if (isPercussionMode()) {
            <!-- PERCUSSION STEP SEQUENCER -->
            <section class="pr-subbar">
              <span class="badge-cyan mono">GM CH 10 · 16th Step Sequencer</span>
              <span class="hint">{{ i18n.t('editor.drumHint') }}</span>
            </section>

            <div class="drum-scroll studio-scroll">
              <div class="drum-grid">
                <div class="drum-row header">
                  <div class="drum-label sticky-left">Kit</div>
                  @for (step of drumSteps(); track step) {
                    <div
                      class="step-head mono"
                      [class.beat]="step % 4 === 0"
                      [class.bar]="step % stepsPerBar() === 0"
                    >
                      {{ step % 4 === 0 ? Math.floor(step / 4) + 1 : '·' }}
                    </div>
                  }
                </div>

                @for (row of drumRows; track row.key) {
                  <div class="drum-row">
                    <button
                      type="button"
                      class="drum-label sticky-left"
                      (click)="auditionKey(row.key, 108, true)"
                    >
                      <span class="short mono">{{ row.short }}</span>
                      <span class="full">{{ row.label }}</span>
                    </button>

                    @for (step of drumSteps(); track step) {
                      @let hit = findDrumNote(row.key, step * 120);
                      <button
                        type="button"
                        class="step-cell"
                        [class.alt]="Math.floor(step / 4) % 2 === 1"
                        [class.bar-start]="step % stepsPerBar() === 0"
                        [class.on]="hit !== null"
                        [class.accent]="hit && hit.velocity >= 110"
                        [class.ghost]="hit && hit.velocity <= 65"
                        (click)="toggleDrumStep(row.key, step * 120)"
                        (contextmenu)="cycleDrumVelocity($event, row.key, step * 120)"
                      >
                        @if (hit) {
                          <span class="vel-bar" [style.height.%]="(hit.velocity / 127) * 100"></span>
                        }
                      </button>
                    }
                  </div>
                }
              </div>
            </div>
          } @else {
            <!-- MELODIC PIANO ROLL -->
            <section class="pr-subbar">
              <div class="group">
                <label class="inline-field">
                  <span>{{ i18n.t('editor.grid') }}</span>
                  <select [ngModel]="gridTicks()" (ngModelChange)="gridTicks.set(+$event)">
                    <option [ngValue]="480">1/4</option>
                    <option [ngValue]="240">1/8</option>
                    <option [ngValue]="120">1/16</option>
                    <option [ngValue]="60">1/32</option>
                    <option [ngValue]="160">1/8T</option>
                  </select>
                </label>

                <label class="inline-field">
                  <span>{{ i18n.t('editor.scale') }}</span>
                  <select [ngModel]="scaleRoot()" (ngModelChange)="scaleRoot.set(+$event)">
                    @for (n of noteNames; track n; let i = $index) {
                      <option [ngValue]="i">{{ n }}</option>
                    }
                  </select>
                  <select [ngModel]="scaleId()" (ngModelChange)="scaleId.set($event)">
                    @for (sc of scales; track sc.id) {
                      <option [value]="sc.id">{{ sc.label }}</option>
                    }
                  </select>
                </label>

                <label class="chk-mini">
                  <input type="checkbox" [ngModel]="lockScale()" (ngModelChange)="lockScale.set($event)" />
                  <span>{{ i18n.t('editor.scaleLock') }}</span>
                </label>

                <label class="inline-field">
                  <span>{{ i18n.t('editor.chord') }}</span>
                  <select [ngModel]="chordStamp()" (ngModelChange)="chordStamp.set($event)">
                    <option value="single">Single</option>
                    <option value="power">Power 5th</option>
                    <option value="triad">Triad</option>
                    <option value="seventh">7th</option>
                  </select>
                </label>
              </div>
              <span class="hint">{{ i18n.t('editor.pianoHint') }}</span>
            </section>

            <div class="roll-scroll studio-scroll">
              <div class="roll-canvas" [style.width.px]="56 + rollWidthPx()">
                <!-- Top tick ruler -->
                <div class="roll-ruler-row">
                  <div class="key-corner sticky-left">Key</div>
                  <div class="ruler-ticks" [style.width.px]="rollWidthPx()">
                    @for (bar of barIndices(); track bar) {
                      <div class="r-bar mono" [style.width.px]="barWidthPx()">{{ bar + 1 }}</div>
                    }
                  </div>
                </div>

                <!-- Pitch rows -->
                <div class="roll-body">
                  <div class="keys-col sticky-left">
                    @for (midi of pitchRows(); track midi) {
                      <button
                        type="button"
                        class="piano-label mono"
                        [class.black]="isBlackKey(midi)"
                        [class.c-note]="midi % 12 === 0"
                        [class.in-scale]="inScale(midi)"
                        [class.midi-live]="this.midi.activeKeys().includes(midi)"
                        (click)="auditionKey(midi, 96, false)"
                      >
                        {{ noteName(midi) }}
                      </button>
                    }
                  </div>

                  <div
                    class="grid-area"
                    [style.width.px]="rollWidthPx()"
                    [style.height.px]="pitchRows().length * rowH"
                    (pointerdown)="onGridPointerDown($event)"
                  >
                    @for (midi of pitchRows(); track midi; let r = $index) {
                      <div
                        class="pitch-lane"
                        [class.black]="isBlackKey(midi)"
                        [class.out-scale]="scaleId() !== 'chromatic' && !inScale(midi)"
                        [style.top.px]="r * rowH"
                        [style.height.px]="rowH"
                      ></div>
                    }

                    @for (bar of barIndices(); track bar) {
                      <div
                        class="v-bar"
                        [style.left.px]="bar * barWidthPx()"
                      ></div>
                    }

                    @for (note of pat.notes; track note.id) {
                      @if (note.key >= minMidi && note.key <= maxMidi) {
                        <div
                          class="pr-note"
                          [class.selected]="selectedNoteId() === note.id"
                          [class.just-recorded]="midi.recentlyCommittedIds().has(note.id)"
                          [style.left.px]="tickToPx(note.tick)"
                          [style.top.px]="(maxMidi - note.key) * rowH + 1"
                          [style.width.px]="Math.max(10, tickToPx(note.duration) - 1)"
                          [style.height.px]="rowH - 2"
                          [style.--vel]="0.45 + (note.velocity / 127) * 0.55"
                          (pointerdown)="startNoteDrag($event, note, 'move')"
                          (contextmenu)="deleteNote($event, note.id)"
                        >
                          <span class="n-lbl mono">{{ noteName(note.key) }}</span>
                          <span
                            class="resize-handle"
                            (pointerdown)="startNoteDrag($event, note, 'resize')"
                          ></span>
                        </div>
                      }
                    }

                    @if (midi.recording()) {
                      @for (ln of midi.livePreviewNotes(); track ln.tempId) {
                        @if (ln.key >= minMidi && ln.key <= maxMidi) {
                          <div
                            class="pr-note live-rec"
                            [style.left.px]="tickToPx(ln.startTick)"
                            [style.top.px]="(maxMidi - ln.key) * rowH + 1"
                            [style.width.px]="Math.max(10, tickToPx(ln.durationTicks) - 1)"
                            [style.height.px]="rowH - 2"
                          >
                            <span class="n-lbl mono">{{ noteName(ln.key) }}</span>
                          </div>
                        }
                      }
                      <div class="pr-playhead rec" [style.left.px]="tickToPx(midi.recordingTick())"></div>
                    } @else if (playheadPx() !== null) {
                      <div class="pr-playhead" [style.left.px]="playheadPx()"></div>
                    }
                  </div>
                </div>
              </div>
            </div>

            <!-- Velocity Lane -->
            <div class="vel-lane">
              <span class="vel-title mono">VEL</span>
              <div class="vel-bars">
                @for (note of pat.notes; track note.id) {
                  <button
                    type="button"
                    class="vel-stem"
                    [class.selected]="selectedNoteId() === note.id"
                    [style.left.%]="(note.tick / totalPatternTicks()) * 100"
                    [style.height.%]="(note.velocity / 127) * 100"
                    [title]="noteName(note.key) + ' vel ' + note.velocity"
                    (click)="bumpVelocity(note)"
                  ></button>
                }
              </div>
            </div>
          }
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

    .pr-root {
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
      background: var(--bg-app);
      overflow: hidden;
    }

    .pr-bar,
    .pr-subbar {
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

    .pr-subbar {
      background: rgba(19, 23, 34, 0.72);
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

    .inline-field select,
    .inline-field input,
    .pat-rename {
      height: 25px;
      padding: 0 7px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--bg-input);
      font-size: 11.5px;
      color: var(--text-primary);
    }

    .pat-rename {
      width: 150px;
    }

    .narrow {
      width: 48px;
    }

    .chk-mini {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-size: 11.5px;
      color: var(--text-secondary);
    }

    .btn-sm {
      height: 25px;
      padding: 0 9px;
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

    .btn-sm.primary {
      background: var(--accent);
      border-color: var(--accent);
      color: var(--accent-text);
      font-weight: 600;
    }

    .btn-sm:disabled {
      opacity: 0.4;
      cursor: default;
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

    .badge-cyan {
      padding: 2px 8px;
      border-radius: 999px;
      background: var(--cyan-dim);
      border: 1px solid var(--cyan-border);
      color: var(--cyan);
      font-size: 10.5px;
      font-weight: 700;
    }

    .hint {
      font-size: 11px;
      color: var(--text-muted);
    }

    /* Drum Sequencer */
    .drum-scroll {
      flex: 1;
      min-height: 0;
      overflow: auto;
      padding: 14px;
    }

    .drum-grid {
      display: inline-flex;
      flex-direction: column;
      border: 1px solid var(--border-strong);
      border-radius: var(--radius-md);
      overflow: hidden;
      background: var(--bg-input);
    }

    .drum-row {
      display: flex;
      border-bottom: 1px solid #1b2232;
    }

    .drum-row:last-child {
      border-bottom: 0;
    }

    .drum-row.header {
      background: var(--bg-panel);
    }

    .sticky-left {
      position: sticky;
      left: 0;
      z-index: 4;
    }

    .drum-label {
      width: 146px;
      flex-shrink: 0;
      height: 34px;
      padding: 0 10px;
      border: 0;
      border-right: 1px solid var(--border-strong);
      background: var(--bg-panel);
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 11.5px;
      color: var(--text-secondary);
      text-align: left;
    }

    .drum-label:hover {
      background: var(--bg-surface);
      color: var(--text-primary);
    }

    .drum-label .short {
      font-size: 10px;
      font-weight: 700;
      color: var(--cyan);
      width: 22px;
    }

    .step-head {
      width: 30px;
      flex-shrink: 0;
      height: 26px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 10px;
      color: var(--text-muted);
      border-right: 1px solid #1b2232;
    }

    .step-head.beat {
      color: var(--text-primary);
      font-weight: 700;
    }

    .step-head.bar {
      border-left: 2px solid var(--accent-border);
    }

    .step-cell {
      width: 30px;
      height: 34px;
      flex-shrink: 0;
      padding: 3px;
      border: 0;
      border-right: 1px solid #1b2232;
      background: #10141f;
      display: flex;
      align-items: flex-end;
      justify-content: center;
    }

    .step-cell.alt {
      background: #141926;
    }

    .step-cell.bar-start {
      border-left: 2px solid var(--accent-border);
    }

    .step-cell:hover {
      background: #1f273b;
    }

    .step-cell.on .vel-bar {
      width: 100%;
      border-radius: 3px;
      background: var(--cyan);
    }

    .step-cell.on.accent .vel-bar {
      background: var(--accent-hover);
    }

    .step-cell.on.ghost .vel-bar {
      background: #475569;
    }

    /* Melodic Piano Roll */
    .roll-scroll {
      flex: 1;
      min-height: 0;
      overflow: auto;
    }

    .roll-canvas {
      display: flex;
      flex-direction: column;
    }

    .roll-ruler-row {
      position: sticky;
      top: 0;
      z-index: 6;
      display: flex;
      background: var(--bg-panel);
      border-bottom: 1px solid var(--border-strong);
    }

    .key-corner {
      width: 56px;
      height: 24px;
      flex-shrink: 0;
      border-right: 1px solid var(--border-strong);
      background: var(--bg-panel);
      font-size: 10px;
      color: var(--text-muted);
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .ruler-ticks {
      display: flex;
      height: 24px;
    }

    .r-bar {
      flex-shrink: 0;
      padding: 4px 6px;
      border-right: 1px solid var(--border-strong);
      font-size: 10.5px;
      color: var(--text-secondary);
    }

    .roll-body {
      display: flex;
    }

    .keys-col {
      width: 56px;
      flex-shrink: 0;
      display: flex;
      flex-direction: column;
      border-right: 1px solid var(--border-strong);
      background: var(--bg-panel);
    }

    .piano-label {
      height: 18px;
      padding: 0 6px;
      border: 0;
      border-bottom: 1px solid #1b2232;
      background: #1a2030;
      color: var(--text-secondary);
      font-size: 9.5px;
      text-align: right;
    }

    .piano-label.black {
      background: #0f131c;
      color: var(--text-muted);
    }

    .piano-label.c-note {
      color: var(--cyan);
      font-weight: 700;
    }

    .piano-label.in-scale {
      border-left: 2px solid var(--accent);
    }

    .piano-label.midi-live {
      background: rgba(34, 211, 238, 0.28);
      color: #cffafe;
      border-left: 3px solid var(--cyan);
      font-weight: 700;
    }

    .grid-area {
      position: relative;
      flex-shrink: 0;
      background: #0d1119;
      cursor: crosshair;
    }

    .pitch-lane {
      position: absolute;
      left: 0;
      right: 0;
      border-bottom: 1px solid #182030;
      pointer-events: none;
    }

    .pitch-lane.black {
      background: rgba(0, 0, 0, 0.24);
    }

    .pitch-lane.out-scale {
      background: rgba(0, 0, 0, 0.45);
    }

    .v-bar {
      position: absolute;
      top: 0;
      bottom: 0;
      width: 1px;
      background: #2f3952;
      pointer-events: none;
    }

    .pr-note {
      position: absolute;
      border-radius: 3px;
      background: rgba(139, 92, 246, var(--vel, 0.85));
      border: 1px solid #c4b5fd;
      color: #fff;
      display: flex;
      align-items: center;
      padding: 0 4px;
      overflow: hidden;
      cursor: grab;
      z-index: 2;
    }

    .pr-note.selected {
      background: var(--cyan);
      border-color: #cffafe;
      color: #062129;
      z-index: 3;
    }

    .pr-note.live-rec {
      background: rgba(239, 68, 68, 0.72);
      border-color: #fca5a5;
      color: #fff;
      box-shadow: 0 0 10px rgba(239, 68, 68, 0.6);
      pointer-events: none;
      z-index: 3;
    }

    .pr-note.just-recorded {
      box-shadow: 0 0 10px rgba(56, 217, 169, 0.85);
      border-color: var(--emerald);
      z-index: 3;
    }

    .n-lbl {
      font-size: 9px;
      font-weight: 700;
      pointer-events: none;
    }

    .resize-handle {
      position: absolute;
      right: 0;
      top: 0;
      bottom: 0;
      width: 6px;
      cursor: ew-resize;
    }

    .pr-playhead {
      position: absolute;
      top: 0;
      bottom: 0;
      width: 2px;
      background: var(--cyan);
      pointer-events: none;
      z-index: 4;
    }

    .pr-playhead.rec {
      background: #ef4444;
      box-shadow: 0 0 8px rgba(239, 68, 68, 0.9);
      z-index: 5;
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

    .vel-lane {
      height: 54px;
      padding: 4px 12px 6px;
      background: var(--bg-panel);
      border-top: 1px solid var(--border-subtle);
      display: flex;
      align-items: center;
      gap: 10px;
      flex-shrink: 0;
    }

    .vel-title {
      width: 34px;
      font-size: 10px;
      font-weight: 700;
      color: var(--text-muted);
    }

    .vel-bars {
      position: relative;
      flex: 1;
      height: 100%;
      background: var(--bg-input);
      border: 1px solid var(--border-subtle);
      border-radius: 4px;
      overflow: hidden;
    }

    .vel-stem {
      position: absolute;
      bottom: 0;
      width: 6px;
      padding: 0;
      border: 0;
      border-radius: 2px 2px 0 0;
      background: var(--accent);
    }

    .vel-stem.selected {
      background: var(--cyan);
    }
  `,
})
export class PianoRollViewComponent {
  readonly i18n = inject(I18nService);
  readonly songStore = inject(SongStore);
  readonly audio = inject(AudioStore);
  readonly midi = inject(MidiInputStore);
  private readonly api = inject(TauriApiService);

  readonly Math = Math;
  readonly rowH = ROW_H;
  readonly minMidi = MIN_MIDI;
  readonly maxMidi = MAX_MIDI;
  readonly noteNames = NOTE_NAMES;
  readonly scales = SCALES;
  readonly drumRows = GM_DRUM_ROWS;

  readonly gridTicks = signal<number>(240);
  readonly scaleRoot = signal<number>(9); // A
  readonly scaleId = signal<ScaleId>('minor');
  readonly lockScale = signal<boolean>(true);
  readonly chordStamp = signal<ChordStamp>('single');
  readonly selectedNoteId = signal<string | null>(null);

  private drag = signal<NoteDrag | null>(null);

  readonly pitchRows = computed(() =>
    Array.from({ length: MAX_MIDI - MIN_MIDI + 1 }, (_, i) => MAX_MIDI - i),
  );

  readonly isPercussionMode = computed(() => {
    const pat = this.songStore.selectedPattern();
    return pat?.clef === 'percussion';
  });

  readonly ticksPerBar = computed(() => {
    const s = this.songStore.song();
    return s ? barTicks(s.time_sig_num, s.time_sig_den) : 1920;
  });

  readonly stepsPerBar = computed(() => Math.max(4, Math.round(this.ticksPerBar() / TICK_MIN_STEP)));

  readonly totalPatternTicks = computed(() => {
    const pat = this.songStore.selectedPattern();
    return Math.max(1, (pat?.bars ?? 1) * this.ticksPerBar());
  });

  readonly drumSteps = computed(() => {
    const pat = this.songStore.selectedPattern();
    const count = Math.max(1, pat?.bars ?? 1) * this.stepsPerBar();
    return Array.from({ length: count }, (_, i) => i);
  });

  readonly barIndices = computed(() => {
    const pat = this.songStore.selectedPattern();
    return Array.from({ length: Math.max(1, pat?.bars ?? 1) }, (_, i) => i);
  });

  readonly barWidthPx = computed(() => (this.ticksPerBar() / TICK_MIN_STEP) * STEP_PX);
  readonly rollWidthPx = computed(() => this.barWidthPx() * Math.max(1, this.songStore.selectedPattern()?.bars ?? 1));

  readonly playheadPx = computed<number | null>(() => {
    const pb = this.audio.playback();
    const song = this.songStore.song();
    const pat = this.songStore.selectedPattern();
    if (!pb || !song || !pat || pb.key !== `pattern:${pat.id}`) return null;
    return this.tickToPx(msToTicks(pb.position_ms, song.bpm));
  });

  tickToPx(ticks: number): number {
    return (ticks / TICK_MIN_STEP) * STEP_PX;
  }

  noteName(midi: number): string {
    return midiNoteName(midi);
  }

  isBlackKey(midi: number): boolean {
    return isBlackKey(midi);
  }

  inScale(midi: number): boolean {
    return isInScale(midi, this.scaleRoot(), this.scaleId());
  }

  newPattern(): void {
    this.songStore.createPattern(this.songStore.selectedTrackId() ?? undefined);
  }

  renamePattern(name: string): void {
    const pat = this.songStore.selectedPattern();
    if (!pat) return;
    this.songStore.mutatePattern(pat.id, (p) => ({ ...p, name }), false);
  }

  setBars(bars: number): void {
    const pat = this.songStore.selectedPattern();
    if (!pat) return;
    this.songStore.mutatePattern(pat.id, (p) => ({ ...p, bars: Math.max(1, Math.min(16, bars || 1)) }));
  }

  setClef(clef: PatternClef): void {
    const pat = this.songStore.selectedPattern();
    if (!pat) return;
    this.songStore.mutatePattern(pat.id, (p) => ({ ...p, clef }));
  }

  auditionKey(key: number, velocity: number, isPercussion: boolean): void {
    const prog = this.songStore.selectedTrack()?.gm_program ?? this.audio.selectedProgram();
    if (!this.api.available) {
      void this.audio.previewNote(key, velocity);
      return;
    }
    void this.api.previewNote(key, prog, velocity, isPercussion).catch(() => {});
  }

  findDrumNote(key: number, tick: number): PatternNote | null {
    const pat = this.songStore.selectedPattern();
    return pat?.notes.find((n) => n.key === key && n.tick === tick) ?? null;
  }

  toggleDrumStep(key: number, tick: number): void {
    const pat = this.songStore.selectedPattern();
    if (!pat) return;
    const existing = this.findDrumNote(key, tick);
    if (existing) {
      this.songStore.mutatePattern(pat.id, (p) => ({
        ...p,
        notes: p.notes.filter((n) => n.id !== existing.id),
      }));
    } else {
      const note: PatternNote = {
        id: uid('d'),
        tick,
        duration: 120,
        key,
        velocity: 96,
        voice: 0,
        accidental: null,
        tie_next: false,
        arpeggio: false,
        staff: null,
      };
      this.songStore.mutatePattern(pat.id, (p) => ({ ...p, notes: [...p.notes, note] }));
      this.auditionKey(key, 96, true);
    }
  }

  cycleDrumVelocity(event: MouseEvent, key: number, tick: number): void {
    event.preventDefault();
    const pat = this.songStore.selectedPattern();
    const existing = this.findDrumNote(key, tick);
    if (!pat || !existing) return;
    const nextVel = existing.velocity >= 110 ? 55 : existing.velocity <= 65 ? 92 : 118;
    this.songStore.mutatePattern(pat.id, (p) => ({
      ...p,
      notes: p.notes.map((n) => (n.id === existing.id ? { ...n, velocity: nextVel } : n)),
    }));
    this.auditionKey(key, nextVel, true);
  }

  onGridPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    const pat = this.songStore.selectedPattern();
    if (!pat) return;
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const x = Math.max(0, event.clientX - rect.left);
    const y = Math.max(0, event.clientY - rect.top);
    const grid = this.gridTicks();
    const rawTick = (x / STEP_PX) * TICK_MIN_STEP;
    const tick = Math.min(
      Math.max(0, this.totalPatternTicks() - grid),
      Math.floor(rawTick / grid) * grid,
    );
    const rowIdx = Math.floor(y / ROW_H);
    const rawMidi = Math.max(MIN_MIDI, Math.min(MAX_MIDI, MAX_MIDI - rowIdx));
    const baseMidi = this.lockScale()
      ? snapToScale(rawMidi, this.scaleRoot(), this.scaleId())
      : rawMidi;
    const keys = buildChordKeys(baseMidi, this.scaleRoot(), this.scaleId(), this.chordStamp());
    const created: PatternNote[] = keys.map((k) => ({
      id: uid('n'),
      tick,
      duration: grid,
      key: k,
      velocity: 92,
      voice: 0,
      accidental: null,
      tie_next: false,
      arpeggio: false,
      staff: k >= 60 ? 'treble' : 'bass',
    }));
    this.songStore.mutatePattern(pat.id, (p) => ({ ...p, notes: [...p.notes, ...created] }));
    this.selectedNoteId.set(created[0]?.id ?? null);
    if (keys[0] !== undefined) this.auditionKey(keys[0], 92, false);
  }

  startNoteDrag(event: PointerEvent, note: PatternNote, mode: 'move' | 'resize'): void {
    if (event.button !== 0) return;
    event.stopPropagation();
    this.selectedNoteId.set(note.id);
    this.drag.set({
      mode,
      noteId: note.id,
      startX: event.clientX,
      startY: event.clientY,
      origTick: note.tick,
      origKey: note.key,
      origDur: note.duration,
    });
  }

  onPointerMove(event: PointerEvent): void {
    const d = this.drag();
    const pat = this.songStore.selectedPattern();
    if (!d || !pat) return;
    const grid = this.gridTicks();
    const dxTicks = ((event.clientX - d.startX) / STEP_PX) * TICK_MIN_STEP;
    const snappedDx = Math.round(dxTicks / grid) * grid;

    if (d.mode === 'resize') {
      const nextDur = Math.max(grid, d.origDur + snappedDx);
      this.songStore.mutatePattern(
        pat.id,
        (p) => ({
          ...p,
          notes: p.notes.map((n) => (n.id === d.noteId ? { ...n, duration: nextDur } : n)),
        }),
        false,
      );
    } else {
      const dyRows = Math.round((event.clientY - d.startY) / ROW_H);
      const nextTick = Math.max(0, Math.min(this.totalPatternTicks() - grid, d.origTick + snappedDx));
      const rawKey = Math.max(MIN_MIDI, Math.min(MAX_MIDI, d.origKey - dyRows));
      const nextKey = this.lockScale()
        ? snapToScale(rawKey, this.scaleRoot(), this.scaleId())
        : rawKey;
      this.songStore.mutatePattern(
        pat.id,
        (p) => ({
          ...p,
          notes: p.notes.map((n) =>
            n.id === d.noteId ? { ...n, tick: nextTick, key: nextKey } : n,
          ),
        }),
        false,
      );
    }
  }

  onPointerUp(): void {
    this.drag.set(null);
  }

  deleteNote(event: MouseEvent | null, noteId: string): void {
    event?.preventDefault();
    const pat = this.songStore.selectedPattern();
    if (!pat) return;
    this.songStore.mutatePattern(pat.id, (p) => ({
      ...p,
      notes: p.notes.filter((n) => n.id !== noteId),
    }));
    if (this.selectedNoteId() === noteId) this.selectedNoteId.set(null);
  }

  bumpVelocity(note: PatternNote): void {
    const pat = this.songStore.selectedPattern();
    if (!pat) return;
    const next = note.velocity >= 115 ? 48 : note.velocity + 20;
    this.songStore.mutatePattern(pat.id, (p) => ({
      ...p,
      notes: p.notes.map((n) => (n.id === note.id ? { ...n, velocity: Math.min(127, next) } : n)),
    }));
  }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
    const sel = this.selectedNoteId();
    if ((event.key === 'Delete' || event.key === 'Backspace') && sel) {
      this.deleteNote(null, sel);
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) this.songStore.redo();
      else this.songStore.undo();
    }
  }
}
