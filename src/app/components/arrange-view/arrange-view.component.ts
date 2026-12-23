import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AudioStore } from '../../core/audio.store';
import {
  CHIP_WAVEFORMS,
  CHIPTUNE_PRESETS,
  clonePatch,
  DEFAULT_CHIPTUNE_PATCH,
} from '../../core/chiptune-presets';
import { GM_PROGRAMS } from '../../core/gm';
import { I18nService } from '../../core/i18n/i18n.service';
import { ChiptunePatch, ClipDef, TrackDef } from '../../core/models';
import { TauriApiService } from '../../core/tauri-api.service';
import {
  barTicks,
  KEY_SIGNATURES,
  msToTicks,
  ticksToMs,
  TIME_SIGNATURES,
} from '../../core/music-theory';
import { SongStore } from '../../core/song.store';
import { UiLayoutStore } from '../../core/ui-layout.store';
import { IconComponent } from '../icon/icon.component';

const BAR_PX = 96;

interface ClipDrag {
  trackId: string;
  clipId: string;
  startX: number;
  origBar: number;
}

@Component({
  selector: 'app-arrange-view',
  standalone: true,
  imports: [DecimalPipe, FormsModule, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(window:pointermove)': 'onDragMove($event)',
    '(window:pointerup)': 'onDragEnd()',
  },
  template: `
    @if (songStore.bundle(); as b) {
      @let song = b.song;
      <div class="arrange-root">
        <!-- Song settings & quick actions -->
        <section class="toolbar-strip">
          <div class="group">
            <label class="inline-field">
              <span>BPM</span>
              <input
                type="number"
                min="30"
                max="240"
                [ngModel]="song.bpm"
                (ngModelChange)="songStore.updateSongMeta({ bpm: +$event })"
              />
            </label>
            <label class="inline-field">
              <span>{{ i18n.t('arrange.meter') }}</span>
              <select
                [ngModel]="song.time_sig_num + '/' + song.time_sig_den"
                (ngModelChange)="onMeterChange($event)"
              >
                @for (m of timeSigs; track m.label) {
                  <option [value]="m.label">{{ m.label }}</option>
                }
              </select>
            </label>
            <label class="inline-field">
              <span>{{ i18n.t('arrange.key') }}</span>
              <select
                [ngModel]="song.key_fifths"
                (ngModelChange)="songStore.updateSongMeta({ key_fifths: +$event })"
              >
                @for (k of keySigs; track k.fifths) {
                  <option [ngValue]="k.fifths">{{ k.label }}</option>
                }
              </select>
            </label>
            <label class="inline-field">
              <span>{{ i18n.t('studio.introLabel') }}</span>
              <input
                type="number"
                class="narrow"
                min="0"
                max="32"
                [ngModel]="song.intro_bars"
                (ngModelChange)="songStore.updateSongMeta({ intro_bars: +$event })"
              />
            </label>
            <label class="inline-field">
              <span>{{ i18n.t('studio.loopLabel') }}</span>
              <input
                type="number"
                class="narrow"
                min="0"
                max="64"
                [ngModel]="song.loop_start_bar"
                (ngModelChange)="songStore.updateSongMeta({ loop_start_bar: +$event })"
              />
              <span class="dash">–</span>
              <input
                type="number"
                class="narrow"
                min="1"
                max="128"
                [ngModel]="song.loop_end_bar"
                (ngModelChange)="songStore.updateSongMeta({ loop_end_bar: +$event })"
              />
            </label>
          </div>

          <div class="group">
            <button type="button" class="btn-sm" [disabled]="!songStore.canUndo()" (click)="songStore.undo()">
              {{ i18n.t('arrange.undo') }}
            </button>
            <button type="button" class="btn-sm" [disabled]="!songStore.canRedo()" (click)="songStore.redo()">
              {{ i18n.t('arrange.redo') }}
            </button>
            <button type="button" class="btn-sm" (click)="songStore.addTrack(false)">
              <app-icon name="plus" [size]="12" />
              <span>{{ i18n.t('arrange.addTrack') }}</span>
            </button>
            <button type="button" class="btn-sm" (click)="songStore.addTrack(true)">
              <app-icon name="plus" [size]="12" />
              <span>{{ i18n.t('arrange.addDrums') }}</span>
            </button>
            <button type="button" class="btn-sm primary" (click)="layout.exportOpen.set(true)">
              <app-icon name="export" [size]="12" />
              <span>{{ i18n.t('arrange.export') }}</span>
            </button>
          </div>
        </section>

        <!-- Adaptive Stems & Scene Crossfade Mixer -->
        <section class="stems-strip">
          <div class="scenes-col">
            <span class="mini-title">{{ i18n.t('arrange.scenes') }}</span>
            <div class="scene-buttons">
              @for (sc of song.scenes; track sc.id) {
                <button
                  type="button"
                  class="scene-pill"
                  [class.active]="songStore.activeSceneId() === sc.id"
                  (click)="songStore.selectScene(sc.id)"
                >
                  {{ sc.name }}
                </button>
              }
              <button type="button" class="scene-add" (click)="promptAddScene()">
                <app-icon name="plus" [size]="11" />
              </button>
            </div>
          </div>

          <div class="stem-faders">
            @for (stem of song.stems; track stem.id) {
              <div class="stem-fader">
                <span class="swatch" [style.background]="stem.color"></span>
                <span class="sname">{{ stem.name }}</span>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.02"
                  [ngModel]="songStore.stemVolumes()[stem.id] ?? stem.default_volume"
                  (ngModelChange)="songStore.setStemVolume(stem.id, +$event)"
                />
                <span class="sval mono">
                  {{ (((songStore.stemVolumes()[stem.id] ?? stem.default_volume) * 100) | number: '1.0-0') }}%
                </span>
              </div>
            }
            <button type="button" class="scene-add" [title]="i18n.t('arrange.addStem')" (click)="promptAddStem()">
              <app-icon name="plus" [size]="11" />
            </button>
          </div>
        </section>

        <!-- Arrangement Grid -->
        <div class="grid-scroll studio-scroll">
          <div class="grid-table" [style.--bars]="displayBars()">
            <!-- Header Row -->
            <div class="grid-row header-row">
              <div class="track-header-cell sticky-left">
                <span>{{ i18n.t('arrange.tracks') }}</span>
              </div>
              <div
                class="ruler-cell"
                [style.width.px]="displayBars() * barPx"
                (pointerdown)="seekFromRuler($event)"
              >
                @for (bar of barIndices(); track bar) {
                  <div
                    class="bar-head mono"
                    [class.intro]="bar < song.intro_bars"
                    [class.in-loop]="bar >= song.loop_start_bar && bar < song.loop_end_bar"
                    [style.width.px]="barPx"
                  >
                    {{ bar + 1 }}
                  </div>
                }
                @if (playheadLeftPx() !== null) {
                  <div class="playhead-head" [style.left.px]="playheadLeftPx()"></div>
                }
              </div>
            </div>

            <!-- Track Rows -->
            @for (trk of song.tracks; track trk.id) {
              <div
                class="grid-row track-row"
                [class.selected]="songStore.selectedTrackId() === trk.id"
                (click)="songStore.selectedTrackId.set(trk.id)"
              >
                <div class="track-header-cell sticky-left">
                  <div class="trk-top">
                    <span class="trk-dot" [style.background]="stemColor(trk.stem_id)"></span>
                    <input
                      type="text"
                      class="trk-name"
                      [ngModel]="trk.name"
                      (ngModelChange)="songStore.updateTrack(trk.id, { name: $event }, false)"
                    />
                    <button
                      type="button"
                      class="ms-btn"
                      [class.muted]="trk.muted"
                      title="Mute"
                      (click)="$event.stopPropagation(); songStore.updateTrack(trk.id, { muted: !trk.muted })"
                    >
                      M
                    </button>
                    <button
                      type="button"
                      class="ms-btn"
                      [class.solo]="trk.solo"
                      title="Solo"
                      (click)="$event.stopPropagation(); songStore.updateTrack(trk.id, { solo: !trk.solo })"
                    >
                      S
                    </button>
                    <button
                      type="button"
                      class="del-btn"
                      title="Delete Track"
                      (click)="$event.stopPropagation(); songStore.deleteTrack(trk.id)"
                    >
                      <app-icon name="trash" [size]="11" />
                    </button>
                  </div>

                  <div class="trk-bottom">
                    <select
                      class="mini-sel"
                      [ngModel]="trk.stem_id"
                      (ngModelChange)="songStore.updateTrack(trk.id, { stem_id: $event })"
                    >
                      @for (st of song.stems; track st.id) {
                        <option [value]="st.id">{{ st.name }}</option>
                      }
                    </select>

                    @if (trk.is_percussion) {
                      <span class="drum-tag mono">CH10</span>
                    } @else {
                      <button
                        type="button"
                        class="eng-btn mono"
                        [class.chip]="trk.engine === 'chiptune'"
                        [title]="i18n.t('chip.toggleEngine')"
                        (click)="$event.stopPropagation(); toggleTrackEngine(trk)"
                      >
                        {{ trk.engine === 'chiptune' ? 'CHIP' : 'SF2' }}
                      </button>
                      @if (trk.engine === 'soundfont') {
                        <select
                          class="mini-sel inst"
                          [ngModel]="trk.gm_program"
                          (ngModelChange)="songStore.updateTrack(trk.id, { gm_program: +$event })"
                        >
                          @for (g of gmOptions(); track g.program) {
                            <option [ngValue]="g.program">{{ g.name }}</option>
                          }
                        </select>
                      } @else {
                        <span class="chip-tag mono">
                          {{ trk.chiptune_patch?.waveform ?? 'pulse25' }}
                        </span>
                      }
                    }

                    <input
                      type="range"
                      class="vol-mini"
                      min="0"
                      max="127"
                      [ngModel]="trk.volume"
                      (ngModelChange)="songStore.updateTrack(trk.id, { volume: +$event })"
                    />
                  </div>
                </div>

                <div
                  class="lane-cell"
                  [style.width.px]="displayBars() * barPx"
                >
                  @for (bar of barIndices(); track bar) {
                    <div
                      class="bar-slot"
                      [class.in-loop]="bar >= song.loop_start_bar && bar < song.loop_end_bar"
                      [style.width.px]="barPx"
                      (dblclick)="onEmptySlotDblClick(trk, bar)"
                    ></div>
                  }

                  @for (clip of trk.clips ?? []; track clip.id) {
                    @let pat = b.patterns[clip.pattern_id];
                    @let patBars = pat?.bars ?? 1;
                    @let spanBars = patBars * (clip.repeats || 1);
                    <div
                      class="clip-block"
                      [class.selected]="songStore.selectedClipId() === clip.id"
                      [class.muted]="clip.muted"
                      [style.left.px]="clip.start_bar * barPx + 2"
                      [style.width.px]="spanBars * barPx - 4"
                      [style.--clip-color]="stemColor(trk.stem_id)"
                      (pointerdown)="startClipDrag($event, trk.id, clip)"
                      (dblclick)="$event.stopPropagation(); openClipInEditor(trk, clip)"
                    >
                      <div class="clip-head">
                        <span class="clip-title">{{ pat?.name ?? clip.pattern_id }}</span>
                        @if (clip.repeats > 1) {
                          <span class="clip-badge mono">×{{ clip.repeats }}</span>
                        }
                        @if (clip.transpose !== 0) {
                          <span class="clip-badge mono">
                            {{ clip.transpose > 0 ? '+' + clip.transpose : clip.transpose }}st
                          </span>
                        }
                      </div>
                      <div class="clip-preview">
                        @for (dot of previewDots(pat?.id, patBars, trk.is_percussion); track $index) {
                          <span
                            class="ndot"
                            [style.left.%]="dot.x"
                            [style.top.%]="dot.y"
                            [style.width.%]="dot.w"
                          ></span>
                        }
                      </div>
                    </div>
                  }

                  @if (playheadLeftPx() !== null) {
                    <div class="playhead-line" [style.left.px]="playheadLeftPx()"></div>
                  }
                </div>
              </div>
            }
          </div>
        </div>

        <!-- Inline Chiptune Patch Editor when selected track uses Chiptune -->
        @if (songStore.selectedTrack(); as strk) {
          @if (strk.engine === 'chiptune') {
            @let patch = currentChipPatch(strk);
            <section class="chip-strip">
              <span class="chip-badge mono">CHIPTUNE</span>
              <select
                class="chip-sel"
                [ngModel]="''"
                (ngModelChange)="applyChipPreset(strk, $event)"
              >
                <option value="">{{ i18n.t('chip.presets') }}…</option>
                @for (cp of chipPresets; track cp.id) {
                  <option [value]="cp.id">{{ cp.name }}</option>
                }
              </select>

              <select
                class="chip-sel"
                [ngModel]="patch.waveform"
                (ngModelChange)="patchChip(strk, { waveform: $event })"
              >
                @for (wf of chipWaveforms; track wf.id) {
                  <option [value]="wf.id">{{ wf.label }}</option>
                }
              </select>

              <label class="inline-field">
                <span>A</span>
                <input type="range" min="1" max="300" [ngModel]="patch.attack_ms" (ngModelChange)="patchChip(strk, { attack_ms: +$event })" />
              </label>
              <label class="inline-field">
                <span>D</span>
                <input type="range" min="10" max="500" [ngModel]="patch.decay_ms" (ngModelChange)="patchChip(strk, { decay_ms: +$event })" />
              </label>
              <label class="inline-field">
                <span>S</span>
                <input type="range" min="0" max="1" step="0.05" [ngModel]="patch.sustain" (ngModelChange)="patchChip(strk, { sustain: +$event })" />
              </label>
              <label class="inline-field">
                <span>R</span>
                <input type="range" min="10" max="600" [ngModel]="patch.release_ms" (ngModelChange)="patchChip(strk, { release_ms: +$event })" />
              </label>
              <label class="inline-field">
                <span>Crush</span>
                <input type="number" class="narrow" min="0" max="12" [ngModel]="patch.bitcrush_bits" (ngModelChange)="patchChip(strk, { bitcrush_bits: +$event })" />
              </label>
              @if (patch.waveform === 'fm2_op') {
                <label class="inline-field">
                  <span>FM</span>
                  <input type="range" min="0" max="8" step="0.2" [ngModel]="patch.fm_index" (ngModelChange)="patchChip(strk, { fm_index: +$event })" />
                </label>
              }
              <button
                type="button"
                class="btn-sm"
                [class.primary]="patch.arp_semitones.length > 0"
                (click)="toggleChipArp(strk)"
              >
                Arp
              </button>
              <button type="button" class="btn-sm primary" (click)="testChipPatch(strk)">
                <app-icon name="play" [size]="11" />
                <span>{{ i18n.t('chip.test') }}</span>
              </button>
            </section>
          }
        }

        <!-- Selected Clip Inspector Strip -->
        @if (selectedClipInfo(); as info) {
          <footer class="clip-bar">
            <span class="clip-bar-label">
              <strong>{{ info.patternName }}</strong>
              <span class="mono muted">{{ i18n.t('arrange.bar') }} {{ info.clip.start_bar + 1 }}</span>
            </span>
            <label class="inline-field">
              <span>{{ i18n.t('arrange.repeats') }}</span>
              <input
                type="number"
                class="narrow"
                min="1"
                max="32"
                [ngModel]="info.clip.repeats"
                (ngModelChange)="songStore.updateClip(info.track.id, info.clip.id, { repeats: +$event })"
              />
            </label>
            @if (!info.track.is_percussion) {
              <label class="inline-field">
                <span>{{ i18n.t('arrange.transpose') }}</span>
                <input
                  type="number"
                  class="narrow"
                  min="-24"
                  max="24"
                  [ngModel]="info.clip.transpose"
                  (ngModelChange)="songStore.updateClip(info.track.id, info.clip.id, { transpose: +$event })"
                />
              </label>
            }
            <button
              type="button"
              class="btn-sm"
              (click)="openClipInEditor(info.track, info.clip)"
            >
              <app-icon name="piano" [size]="12" />
              <span>{{ i18n.t('arrange.editNotes') }}</span>
            </button>
            <button
              type="button"
              class="btn-sm"
              (click)="songStore.duplicateClip(info.track.id, info.clip.id)"
            >
              {{ i18n.t('arrange.duplicate') }}
            </button>
            <button
              type="button"
              class="btn-sm"
              (click)="songStore.updateClip(info.track.id, info.clip.id, { muted: !info.clip.muted })"
            >
              {{ info.clip.muted ? i18n.t('arrange.unmute') : i18n.t('arrange.mute') }}
            </button>
            <button
              type="button"
              class="btn-sm danger"
              (click)="songStore.deleteClip(info.track.id, info.clip.id)"
            >
              <app-icon name="trash" [size]="12" />
            </button>
          </footer>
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

    .arrange-root {
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
      background: var(--bg-app);
      overflow: hidden;
    }

    .toolbar-strip {
      padding: 8px 14px;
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

    .inline-field input,
    .inline-field select {
      height: 25px;
      padding: 0 6px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--bg-input);
      font-size: 11.5px;
      color: var(--text-primary);
    }

    .inline-field input[type='number'] {
      width: 58px;
    }

    .inline-field input.narrow {
      width: 46px;
    }

    .btn-sm {
      height: 26px;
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

    .btn-sm:hover:not(:disabled) {
      background: var(--bg-surface-hover);
      border-color: var(--accent-border);
    }

    .btn-sm:disabled {
      opacity: 0.4;
      cursor: default;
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

    .stems-strip {
      padding: 8px 14px;
      background: rgba(19, 23, 34, 0.65);
      border-bottom: 1px solid var(--border-subtle);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
      flex-shrink: 0;
    }

    .scenes-col {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .mini-title {
      font-size: 10.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--text-muted);
    }

    .scene-buttons {
      display: flex;
      align-items: center;
      gap: 5px;
    }

    .scene-pill {
      height: 24px;
      padding: 0 10px;
      border-radius: 999px;
      border: 1px solid var(--border-strong);
      background: var(--bg-surface);
      color: var(--text-secondary);
      font-size: 11.5px;
      font-weight: 500;
    }

    .scene-pill.active {
      background: var(--accent-dim);
      border-color: var(--accent-border);
      color: var(--accent-hover);
      font-weight: 600;
    }

    .scene-add {
      width: 24px;
      height: 24px;
      padding: 0;
      border-radius: 999px;
      border: 1px dashed var(--border-strong);
      background: transparent;
      color: var(--text-muted);
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    .scene-add:hover {
      border-color: var(--accent-border);
      color: var(--accent-hover);
    }

    .stem-faders {
      display: flex;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
    }

    .stem-fader {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 8px;
      border-radius: var(--radius-sm);
      background: var(--bg-input);
      border: 1px solid var(--border-subtle);
      font-size: 11px;
    }

    .stem-fader .swatch {
      width: 8px;
      height: 8px;
      border-radius: 50%;
    }

    .stem-fader input[type='range'] {
      width: 68px;
    }

    .sval {
      width: 32px;
      text-align: right;
      color: var(--text-muted);
      font-size: 10.5px;
    }

    .grid-scroll {
      flex: 1;
      min-height: 0;
      overflow: auto;
    }

    .grid-table {
      display: flex;
      flex-direction: column;
      min-width: max-content;
    }

    .grid-row {
      display: flex;
      border-bottom: 1px solid var(--border-subtle);
    }

    .sticky-left {
      position: sticky;
      left: 0;
      z-index: 6;
      background: var(--bg-panel);
      border-right: 1px solid var(--border-strong);
    }

    .track-header-cell {
      width: 248px;
      flex-shrink: 0;
      padding: 7px 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      justify-content: center;
    }

    .header-row .track-header-cell {
      height: 30px;
      padding: 0 10px;
      font-size: 10.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--text-muted);
    }

    .track-row.selected .track-header-cell {
      background: #181d2c;
    }

    .trk-top,
    .trk-bottom {
      display: flex;
      align-items: center;
      gap: 5px;
    }

    .trk-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      flex-shrink: 0;
    }

    .trk-name {
      flex: 1;
      min-width: 0;
      height: 22px;
      padding: 0 5px;
      border: 1px solid transparent;
      border-radius: 3px;
      background: transparent;
      font-size: 12px;
      font-weight: 600;
    }

    .trk-name:focus {
      background: var(--bg-input);
      border-color: var(--accent-border);
      outline: none;
    }

    .ms-btn {
      width: 20px;
      height: 20px;
      padding: 0;
      border-radius: 3px;
      border: 1px solid var(--border-strong);
      background: var(--bg-surface);
      color: var(--text-muted);
      font-size: 10px;
      font-weight: 700;
    }

    .ms-btn.muted {
      background: var(--danger-dim);
      border-color: rgba(239, 68, 68, 0.5);
      color: #fca5a5;
    }

    .ms-btn.solo {
      background: var(--amber-dim);
      border-color: rgba(245, 158, 11, 0.55);
      color: var(--amber);
    }

    .del-btn {
      width: 20px;
      height: 20px;
      padding: 0;
      border: 0;
      border-radius: 3px;
      background: transparent;
      color: var(--text-muted);
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    .del-btn:hover {
      background: var(--danger-dim);
      color: #fca5a5;
    }

    .mini-sel {
      height: 21px;
      max-width: 72px;
      padding: 0 4px;
      border-radius: 3px;
      border: 1px solid var(--border-subtle);
      background: var(--bg-input);
      font-size: 10.5px;
      color: var(--text-secondary);
    }

    .mini-sel.inst {
      max-width: 96px;
      flex: 1;
    }

    .drum-tag {
      padding: 1px 6px;
      border-radius: 3px;
      background: var(--cyan-dim);
      border: 1px solid var(--cyan-border);
      color: var(--cyan);
      font-size: 10px;
      font-weight: 700;
    }

    .eng-btn {
      height: 21px;
      padding: 0 5px;
      border-radius: 3px;
      border: 1px solid var(--border-strong);
      background: var(--bg-surface);
      color: var(--text-secondary);
      font-size: 9.5px;
      font-weight: 700;
    }

    .eng-btn.chip {
      background: var(--accent-dim);
      border-color: var(--accent-border);
      color: var(--accent-hover);
    }

    .chip-tag {
      flex: 1;
      font-size: 10px;
      color: var(--accent-hover);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .chip-strip {
      padding: 6px 14px;
      background: #171528;
      border-top: 1px solid var(--accent-border);
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      flex-shrink: 0;
    }

    .chip-strip input[type='range'] {
      width: 56px;
    }

    .chip-badge {
      padding: 2px 6px;
      border-radius: 3px;
      background: var(--accent);
      color: var(--accent-text);
      font-size: 9.5px;
      font-weight: 700;
    }

    .chip-sel {
      height: 24px;
      padding: 0 6px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--bg-input);
      color: var(--text-primary);
      font-size: 11px;
    }

    .vol-mini {
      width: 52px;
    }

    .ruler-cell {
      position: relative;
      display: flex;
      height: 30px;
      background: #10141e;
      cursor: pointer;
    }

    .bar-head {
      flex-shrink: 0;
      padding: 6px 8px;
      border-right: 1px solid var(--border-subtle);
      font-size: 11px;
      color: var(--text-muted);
    }

    .bar-head.in-loop {
      background: rgba(139, 92, 246, 0.12);
      color: var(--accent-hover);
      border-bottom: 2px solid var(--accent);
    }

    .bar-head.intro {
      background: rgba(245, 158, 11, 0.1);
      color: var(--amber);
    }

    .lane-cell {
      position: relative;
      display: flex;
      height: 64px;
      background: var(--bg-input);
    }

    .bar-slot {
      flex-shrink: 0;
      border-right: 1px solid #1b2232;
    }

    .bar-slot.in-loop {
      background: rgba(139, 92, 246, 0.03);
    }

    .clip-block {
      position: absolute;
      top: 5px;
      bottom: 5px;
      border-radius: 5px;
      background: color-mix(in srgb, var(--clip-color, #8b5cf6) 24%, #131722);
      border: 1px solid color-mix(in srgb, var(--clip-color, #8b5cf6) 65%, transparent);
      display: flex;
      flex-direction: column;
      overflow: hidden;
      cursor: grab;
      z-index: 2;
    }

    .clip-block:active {
      cursor: grabbing;
    }

    .clip-block.selected {
      box-shadow: 0 0 0 2px var(--accent-hover);
      z-index: 3;
    }

    .clip-block.muted {
      opacity: 0.42;
    }

    .clip-head {
      padding: 2px 6px;
      background: rgba(0, 0, 0, 0.25);
      display: flex;
      align-items: center;
      gap: 5px;
      font-size: 10.5px;
      font-weight: 600;
      color: var(--text-primary);
      white-space: nowrap;
      overflow: hidden;
    }

    .clip-title {
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .clip-badge {
      padding: 0 4px;
      border-radius: 3px;
      background: rgba(0, 0, 0, 0.35);
      color: var(--cyan);
      font-size: 9.5px;
    }

    .clip-preview {
      position: relative;
      flex: 1;
      overflow: hidden;
    }

    .ndot {
      position: absolute;
      height: 3px;
      border-radius: 2px;
      background: rgba(255, 255, 255, 0.65);
    }

    .playhead-head,
    .playhead-line {
      position: absolute;
      top: 0;
      bottom: 0;
      width: 2px;
      background: var(--cyan);
      pointer-events: none;
      z-index: 5;
    }

    .clip-bar {
      padding: 7px 14px;
      background: var(--bg-panel);
      border-top: 1px solid var(--border-subtle);
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
      font-size: 12px;
      flex-shrink: 0;
    }

    .clip-bar-label {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      margin-right: 6px;
    }

    .muted {
      color: var(--text-muted);
    }
  `,
})
export class ArrangeViewComponent {
  readonly i18n = inject(I18nService);
  readonly songStore = inject(SongStore);
  readonly audio = inject(AudioStore);
  readonly layout = inject(UiLayoutStore);
  private readonly api = inject(TauriApiService);

  readonly barPx = BAR_PX;
  readonly timeSigs = TIME_SIGNATURES;
  readonly keySigs = KEY_SIGNATURES;
  readonly chipWaveforms = CHIP_WAVEFORMS;
  readonly chipPresets = CHIPTUNE_PRESETS;
  private drag = signal<ClipDrag | null>(null);

  readonly displayBars = computed(() => Math.max(8, this.songStore.totalBars() + 2));
  readonly barIndices = computed(() => Array.from({ length: this.displayBars() }, (_, i) => i));

  readonly gmOptions = computed(() => {
    const available = this.audio.status()?.gm_programs ?? [0];
    const filtered = GM_PROGRAMS.filter((g) => available.includes(g.program));
    return filtered.length > 0 ? filtered : [GM_PROGRAMS[0]];
  });

  readonly playheadLeftPx = computed<number | null>(() => {
    const pb = this.audio.playback();
    const song = this.songStore.song();
    if (!pb || !song || !pb.key.startsWith('song:')) return null;
    const bt = barTicks(song.time_sig_num, song.time_sig_den);
    const barPos = msToTicks(pb.position_ms, song.bpm) / bt;
    return barPos * BAR_PX;
  });

  readonly selectedClipInfo = computed(() => {
    const b = this.songStore.bundle();
    const clipId = this.songStore.selectedClipId();
    if (!b || !clipId) return null;
    for (const track of b.song.tracks) {
      const clip = (track.clips ?? []).find((c) => c.id === clipId);
      if (clip) {
        return {
          track,
          clip,
          patternName: b.patterns[clip.pattern_id]?.name ?? clip.pattern_id,
        };
      }
    }
    return null;
  });

  stemColor(stemId: string): string {
    return this.songStore.song()?.stems.find((s) => s.id === stemId)?.color ?? '#8b5cf6';
  }

  onMeterChange(val: string): void {
    const [n, d] = val.split('/').map(Number);
    if (n && d) this.songStore.updateSongMeta({ time_sig_num: n, time_sig_den: d });
  }

  previewDots(patId: string | undefined, patBars: number, isDrum: boolean) {
    if (!patId) return [];
    const pat = this.songStore.bundle()?.patterns[patId];
    const song = this.songStore.song();
    if (!pat || !song) return [];
    const totalTicks = Math.max(1, patBars * barTicks(song.time_sig_num, song.time_sig_den));
    const minK = isDrum ? 34 : 36;
    const maxK = isDrum ? 54 : 84;
    return pat.notes.slice(0, 48).map((n) => ({
      x: (n.tick / totalTicks) * 100,
      w: Math.max(2, (n.duration / totalTicks) * 100),
      y: Math.max(5, Math.min(90, (1 - (n.key - minK) / (maxK - minK)) * 85 + 5)),
    }));
  }

  startClipDrag(event: PointerEvent, trackId: string, clip: ClipDef): void {
    if (event.button !== 0) return;
    event.stopPropagation();
    this.songStore.selectedTrackId.set(trackId);
    this.songStore.selectedClipId.set(clip.id);
    this.songStore.selectedPatternId.set(clip.pattern_id);
    this.drag.set({ trackId, clipId: clip.id, startX: event.clientX, origBar: clip.start_bar });
  }

  onDragMove(event: PointerEvent): void {
    const d = this.drag();
    if (!d) return;
    const deltaBars = Math.round((event.clientX - d.startX) / BAR_PX);
    const nextBar = Math.max(0, d.origBar + deltaBars);
    this.songStore.updateClip(d.trackId, d.clipId, { start_bar: nextBar });
  }

  onDragEnd(): void {
    this.drag.set(null);
  }

  onEmptySlotDblClick(track: TrackDef, bar: number): void {
    const existingPat = track.pattern_ids[0];
    if (existingPat) {
      this.songStore.placeClip(track.id, existingPat, bar);
    } else {
      const created = this.songStore.createPattern(track.id);
      if (created) this.songStore.placeClip(track.id, created.id, bar);
    }
  }

  openClipInEditor(track: TrackDef, clip: ClipDef): void {
    this.songStore.selectedTrackId.set(track.id);
    this.songStore.selectedClipId.set(clip.id);
    this.songStore.selectedPatternId.set(clip.pattern_id);
    this.layout.setMode('pianoroll');
  }

  seekFromRuler(event: PointerEvent): void {
    const song = this.songStore.song();
    if (!song) return;
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const x = Math.max(0, event.clientX - rect.left);
    const barPos = x / BAR_PX;
    const ms = ticksToMs(barPos * barTicks(song.time_sig_num, song.time_sig_den), song.bpm);
    void this.songStore.seek(ms);
  }

  promptAddStem(): void {
    const name = window.prompt(this.i18n.t('arrange.newStemPrompt'));
    if (name) this.songStore.addStem(name);
  }

  promptAddScene(): void {
    const name = window.prompt(this.i18n.t('arrange.newScenePrompt'));
    if (name) this.songStore.addScene(name);
  }

  toggleTrackEngine(trk: TrackDef): void {
    const next = trk.engine === 'chiptune' ? 'soundfont' : 'chiptune';
    this.songStore.updateTrack(trk.id, {
      engine: next,
      chiptune_patch: next === 'chiptune' ? clonePatch(trk.chiptune_patch) : trk.chiptune_patch,
    });
  }

  currentChipPatch(trk: TrackDef): ChiptunePatch {
    return trk.chiptune_patch ?? DEFAULT_CHIPTUNE_PATCH;
  }

  patchChip(trk: TrackDef, patch: Partial<ChiptunePatch>): void {
    const next = { ...clonePatch(trk.chiptune_patch), ...patch };
    this.songStore.updateTrack(trk.id, { chiptune_patch: next }, false);
  }

  applyChipPreset(trk: TrackDef, presetId: string): void {
    const found = CHIPTUNE_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    this.songStore.updateTrack(trk.id, { chiptune_patch: clonePatch(found.patch) }, false);
    this.testChipPatch({ ...trk, chiptune_patch: clonePatch(found.patch) });
  }

  toggleChipArp(trk: TrackDef): void {
    const cur = clonePatch(trk.chiptune_patch);
    const nextArp = cur.arp_semitones.length > 0 ? [] : [0, 3, 7];
    this.patchChip(trk, { arp_semitones: nextArp, arp_rate_hz: 30 });
  }

  testChipPatch(trk: TrackDef): void {
    const patch = clonePatch(trk.chiptune_patch);
    if (this.api.available) {
      void this.api.previewChiptuneNote(60, patch, 102).catch(() => {});
    } else {
      void this.audio.previewNote(60, 96);
    }
  }
}
