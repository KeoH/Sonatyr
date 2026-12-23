import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AudioStore } from '../../core/audio.store';
import { CHIPTUNE_PRESETS, clonePatch, DEFAULT_CHIPTUNE_PATCH } from '../../core/chiptune-presets';
import { GM_PROGRAMS } from '../../core/gm';
import { I18nService } from '../../core/i18n/i18n.service';
import { MidiInputStore } from '../../core/midi-input.store';
import { ClipDef, SfxVariationConfig, TrackDef } from '../../core/models';
import { KEY_SIGNATURES } from '../../core/music-theory';
import { SfxStore } from '../../core/sfx.store';
import { SongStore } from '../../core/song.store';
import { SettingsTab, UiLayoutStore } from '../../core/ui-layout.store';
import { IconComponent } from '../icon/icon.component';

@Component({
  selector: 'app-right-dock',
  standalone: true,
  imports: [FormsModule, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aside class="right-dock studio-scroll" [attr.aria-label]="i18n.t('dock.title')">
      <header class="dock-header">
        <div class="head-left">
          <app-icon name="sliders" [size]="14" />
          <span>{{ headerTitle() }}</span>
        </div>
        <button
          type="button"
          class="icon-btn"
          [title]="i18n.t('menu.settings')"
          (click)="layout.openSettings(contextSettingsTab())"
        >
          <app-icon name="settings" [size]="13" />
        </button>
      </header>

      @switch (layout.activeMode()) {
        <!-- ARRANGE & STEMS -->
        @case ('stems') {
          @if (songStore.selectedTrack(); as trk) {
            <section class="dock-section">
              <h3>{{ i18n.t('inspector.track') }}</h3>
              <label class="field">
                <span>{{ i18n.t('inspector.name') }}</span>
                <input
                  type="text"
                  [ngModel]="trk.name"
                  (ngModelChange)="songStore.updateTrack(trk.id, { name: $event }, false)"
                />
              </label>

              @if (songStore.song(); as song) {
                <label class="field">
                  <span>{{ i18n.t('inspector.stem') }}</span>
                  <select
                    [ngModel]="trk.stem_id"
                    (ngModelChange)="songStore.updateTrack(trk.id, { stem_id: $event })"
                  >
                    @for (st of song.stems; track st.id) {
                      <option [value]="st.id">{{ st.name }}</option>
                    }
                  </select>
                </label>
              }

              <div class="row-2">
                <button
                  type="button"
                  class="btn-dock"
                  [class.active]="trk.engine === 'soundfont'"
                  (click)="setTrackEngine(trk, 'soundfont')"
                >
                  SF2
                </button>
                <button
                  type="button"
                  class="btn-dock"
                  [class.active-cyan]="trk.engine === 'chiptune'"
                  (click)="setTrackEngine(trk, 'chiptune')"
                >
                  CHIP
                </button>
              </div>

              @if (trk.engine === 'soundfont' && !trk.is_percussion) {
                <label class="field">
                  <span>{{ i18n.t('studio.instrument') }}</span>
                  <select
                    [ngModel]="trk.gm_program"
                    (ngModelChange)="songStore.updateTrack(trk.id, { gm_program: +$event })"
                  >
                    @for (gp of gmPrograms; track gp.program) {
                      <option [ngValue]="gp.program">{{ gp.program }} · {{ gp.name }}</option>
                    }
                  </select>
                </label>
              } @else if (trk.engine === 'chiptune') {
                <label class="field">
                  <span>{{ i18n.t('chip.presets') }}</span>
                  <select
                    [ngModel]="''"
                    (ngModelChange)="applyChipPreset(trk, $event)"
                  >
                    <option value="">{{ i18n.t('chip.presets') }}…</option>
                    @for (cp of chipPresets; track cp.id) {
                      <option [value]="cp.id">{{ cp.name }}</option>
                    }
                  </select>
                </label>
              }

              <label class="field">
                <span class="lbl-row">
                  <span>{{ i18n.t('inspector.volume') }}</span>
                  <span class="mono">{{ trk.volume }}</span>
                </span>
                <input
                  type="range"
                  min="0"
                  max="127"
                  [ngModel]="trk.volume"
                  (ngModelChange)="songStore.updateTrack(trk.id, { volume: +$event })"
                />
              </label>

              <label class="field">
                <span class="lbl-row">
                  <span>{{ i18n.t('inspector.pan') }}</span>
                  <span class="mono">{{ trk.pan }}</span>
                </span>
                <input
                  type="range"
                  min="-64"
                  max="63"
                  [ngModel]="trk.pan"
                  (ngModelChange)="songStore.updateTrack(trk.id, { pan: +$event })"
                />
              </label>

              <div class="row-2">
                <button
                  type="button"
                  class="btn-dock"
                  [class.muted-on]="trk.muted"
                  (click)="songStore.updateTrack(trk.id, { muted: !trk.muted })"
                >
                  {{ i18n.t('arrange.mute') }}
                </button>
                <button
                  type="button"
                  class="btn-dock"
                  [class.solo-on]="trk.solo"
                  (click)="songStore.updateTrack(trk.id, { solo: !trk.solo })"
                >
                  Solo
                </button>
              </div>
            </section>
          }

          @if (selectedClipInfo(); as info) {
            <section class="dock-section">
              <h3>{{ i18n.t('inspector.clip') }}</h3>
              <div class="kv-grid mono">
                <span class="k">{{ i18n.t('editor.pattern') }}</span>
                <span class="v">{{ info.patternName }}</span>
                <span class="k">{{ i18n.t('arrange.bar') }}</span>
                <span class="v">{{ info.clip.start_bar + 1 }}</span>
              </div>

              <div class="row-2">
                <label class="field">
                  <span>{{ i18n.t('arrange.repeats') }}</span>
                  <input
                    type="number"
                    min="1"
                    max="32"
                    [ngModel]="info.clip.repeats"
                    (ngModelChange)="songStore.updateClip(info.track.id, info.clip.id, { repeats: +$event })"
                  />
                </label>
                @if (!info.track.is_percussion) {
                  <label class="field">
                    <span>{{ i18n.t('arrange.transpose') }}</span>
                    <input
                      type="number"
                      min="-24"
                      max="24"
                      [ngModel]="info.clip.transpose"
                      (ngModelChange)="songStore.updateClip(info.track.id, info.clip.id, { transpose: +$event })"
                    />
                  </label>
                }
              </div>

              <button
                type="button"
                class="btn-dock primary"
                (click)="editClipPattern(info.track, info.clip)"
              >
                <app-icon name="piano" [size]="12" />
                <span>{{ i18n.t('arrange.editNotes') }}</span>
              </button>
            </section>
          }

          @if (songStore.song(); as song) {
            <section class="dock-section">
              <h3>{{ i18n.t('inspector.songOverview') }}</h3>
              <div class="kv-grid mono">
                <span class="k">BPM</span>
                <span class="v">{{ song.bpm }}</span>
                <span class="k">{{ i18n.t('arrange.meter') }}</span>
                <span class="v">{{ song.time_sig_num }}/{{ song.time_sig_den }}</span>
                <span class="k">{{ i18n.t('studio.bars') }}</span>
                <span class="v">{{ songStore.totalBars() }}</span>
                <span class="k">{{ i18n.t('studio.loopLabel') }}</span>
                <span class="v">{{ song.loop_start_bar }}–{{ song.loop_end_bar }}</span>
              </div>
              <button type="button" class="btn-dock" (click)="layout.exportOpen.set(true)">
                <app-icon name="export" [size]="12" />
                <span>{{ i18n.t('arrange.export') }}</span>
              </button>
            </section>
          }
        }

        <!-- PIANO ROLL & DRUMS -->
        @case ('pianoroll') {
          @if (songStore.selectedPattern(); as pat) {
            <section class="dock-section">
              <h3>{{ i18n.t('inspector.pattern') }}</h3>
              <div class="kv-grid mono">
                <span class="k">{{ i18n.t('inspector.name') }}</span>
                <span class="v">{{ pat.name }}</span>
                <span class="k">{{ i18n.t('editor.clef') }}</span>
                <span class="v">{{ pat.clef }}</span>
                <span class="k">{{ i18n.t('studio.bars') }}</span>
                <span class="v">{{ pat.bars }}</span>
                <span class="k">{{ i18n.t('inspector.notes') }}</span>
                <span class="v">{{ pat.notes.length }}</span>
              </div>

              @if (pat.clef !== 'percussion') {
                <div class="field">
                  <span>{{ i18n.t('arrange.transpose') }}</span>
                  <div class="row-4">
                    <button type="button" class="btn-dock mono" (click)="transposePattern(pat.id, -12)">-12</button>
                    <button type="button" class="btn-dock mono" (click)="transposePattern(pat.id, -1)">-1</button>
                    <button type="button" class="btn-dock mono" (click)="transposePattern(pat.id, 1)">+1</button>
                    <button type="button" class="btn-dock mono" (click)="transposePattern(pat.id, 12)">+12</button>
                  </div>
                </div>
              }

              <button
                type="button"
                class="btn-dock danger"
                [disabled]="pat.notes.length === 0"
                (click)="clearPattern(pat.id)"
              >
                <app-icon name="trash" [size]="12" />
                <span>{{ i18n.t('inspector.clearNotes') }}</span>
              </button>
            </section>
          }

          <section class="dock-section">
            <div class="section-head">
              <h3>{{ i18n.t('inspector.midiCapture') }}</h3>
              <button
                type="button"
                class="link-btn"
                (click)="layout.openSettings('midi')"
              >
                {{ i18n.t('inspector.configure') }}
              </button>
            </div>

            <div class="kv-grid mono">
              <span class="k">{{ i18n.t('inspector.armedTarget') }}</span>
              <span class="v cyan">{{ songStore.selectedPattern()?.name ?? '—' }}</span>
              <span class="k">{{ i18n.t('inspector.track') }}</span>
              <span class="v">{{ songStore.selectedTrack()?.name ?? '—' }}</span>
            </div>

            <div class="row-2">
              @if (!midi.isConnected()) {
                <button type="button" class="btn-dock primary" (click)="midi.connect()">
                  {{ i18n.t('midi.connect') }}
                </button>
              } @else {
                <button type="button" class="btn-dock" (click)="midi.disconnect()">
                  {{ i18n.t('midi.disconnect') }}
                </button>
              }
              <button
                type="button"
                class="btn-dock"
                [class.active-cyan]="midi.metronomeEnabled()"
                (click)="midi.metronomeEnabled.update(v => !v)"
              >
                {{ i18n.t('midi.metronome') }}
              </button>
            </div>

            <div class="midi-status mono">
              <span
                class="midi-dot"
                [class.connected]="midi.isConnected()"
                [class.recording]="midi.recording()"
              ></span>
              @if (midi.recording()) {
                <span class="rec-label">{{ i18n.t('midi.barBeat', { bar: midi.recordingBar(), beat: midi.recordingBeat() }) }}</span>
              } @else if (midi.activeKeys().length > 0) {
                <span class="live-keys">{{ midi.activeKeysLabel() }}</span>
              } @else if (midi.isConnected()) {
                <span class="ok-label">{{ i18n.t('midi.connected') }}</span>
              } @else {
                <span class="idle-label">{{ i18n.t('midi.disconnected') }}</span>
              }
            </div>
          </section>
        }

        <!-- SCORE STAFF -->
        @case ('score') {
          @if (songStore.selectedPattern(); as pat) {
            <section class="dock-section">
              <h3>{{ i18n.t('inspector.notation') }}</h3>
              <div class="kv-grid mono">
                <span class="k">{{ i18n.t('editor.pattern') }}</span>
                <span class="v">{{ pat.name }}</span>
                <span class="k">{{ i18n.t('editor.clef') }}</span>
                <span class="v">{{ pat.clef }}</span>
                <span class="k">{{ i18n.t('studio.bars') }}</span>
                <span class="v">{{ pat.bars }}</span>
                <span class="k">{{ i18n.t('inspector.notes') }}</span>
                <span class="v">{{ pat.notes.length }}</span>
                @if (songStore.song(); as song) {
                  <span class="k">{{ i18n.t('arrange.key') }}</span>
                  <span class="v">{{ keyLabel(song.key_fifths) }}</span>
                  <span class="k">{{ i18n.t('arrange.meter') }}</span>
                  <span class="v">{{ song.time_sig_num }}/{{ song.time_sig_den }}</span>
                }
              </div>
              <p class="dock-note">{{ i18n.t('score.hint') }}</p>
            </section>
          }

          <section class="dock-section">
            <div class="section-head">
              <h3>{{ i18n.t('inspector.midiCapture') }}</h3>
              <button type="button" class="link-btn" (click)="layout.openSettings('midi')">
                {{ i18n.t('inspector.configure') }}
              </button>
            </div>
            <div class="row-2">
              @if (!midi.isConnected()) {
                <button type="button" class="btn-dock primary" (click)="midi.connect()">
                  {{ i18n.t('midi.connect') }}
                </button>
              } @else {
                <button type="button" class="btn-dock" (click)="midi.disconnect()">
                  {{ i18n.t('midi.disconnect') }}
                </button>
              }
              <button
                type="button"
                class="btn-dock"
                [class.active-cyan]="midi.metronomeEnabled()"
                (click)="midi.metronomeEnabled.update(v => !v)"
              >
                {{ i18n.t('midi.metronome') }}
              </button>
            </div>
            <div class="midi-status mono">
              <span
                class="midi-dot"
                [class.connected]="midi.isConnected()"
                [class.recording]="midi.recording()"
              ></span>
              @if (midi.recording()) {
                <span class="rec-label">{{ i18n.t('midi.barBeat', { bar: midi.recordingBar(), beat: midi.recordingBeat() }) }}</span>
              } @else if (midi.activeKeys().length > 0) {
                <span class="live-keys">{{ midi.activeKeysLabel() }}</span>
              } @else if (midi.isConnected()) {
                <span class="ok-label">{{ i18n.t('midi.connected') }}</span>
              } @else {
                <span class="idle-label">{{ i18n.t('midi.disconnected') }}</span>
              }
            </div>
          </section>
        }

        <!-- SFX STUDIO -->
        @case ('sfx') {
          @if (sfx.active(); as doc) {
            <section class="dock-section">
              <h3>{{ i18n.t('inspector.sfxOutput') }}</h3>
              <label class="field">
                <span class="lbl-row">
                  <span>Master Gain</span>
                  <span class="mono">{{ (doc.master_gain * 100).toFixed(0) }}%</span>
                </span>
                <input
                  type="range"
                  min="0.1"
                  max="1.5"
                  step="0.05"
                  [ngModel]="doc.master_gain"
                  (ngModelChange)="sfx.updateActive(d => ({ ...d, master_gain: +$event }))"
                />
              </label>

              <div class="row-2">
                <div class="kv-box mono">
                  <span class="k">Seed</span>
                  <span class="v">{{ doc.seed }}</span>
                </div>
                <button type="button" class="btn-dock" (click)="sfx.mutate(0.18)">
                  <app-icon name="sparkles" [size]="12" />
                  <span>{{ i18n.t('sfx.mutate') }}</span>
                </button>
              </div>

              <label class="field">
                <span>{{ i18n.t('export.subpath') }}</span>
                <input
                  type="text"
                  class="mono"
                  [ngModel]="doc.export_subpath"
                  (ngModelChange)="sfx.updateActive(d => ({ ...d, export_subpath: $event }))"
                />
              </label>
            </section>

            <section class="dock-section">
              <h3>{{ i18n.t('inspector.soundbank') }}</h3>
              <div class="row-2">
                <label class="field">
                  <span>Count</span>
                  <input
                    type="number"
                    min="2"
                    max="12"
                    [ngModel]="doc.variation.count"
                    (ngModelChange)="patchVariation({ count: clampInt(+$event, 2, 12) })"
                  />
                </label>
                <label class="field">
                  <span>Max Voices</span>
                  <input
                    type="number"
                    min="1"
                    max="16"
                    [ngModel]="doc.variation.max_voices"
                    (ngModelChange)="patchVariation({ max_voices: clampInt(+$event, 1, 16) })"
                  />
                </label>
              </div>

              <label class="field">
                <span class="lbl-row"><span>Pitch Jitter</span><span class="mono">{{ doc.variation.pitch_jitter_pct.toFixed(0) }}%</span></span>
                <input type="range" min="0" max="30" [ngModel]="doc.variation.pitch_jitter_pct" (ngModelChange)="patchVariation({ pitch_jitter_pct: +$event })" />
              </label>
              <label class="field">
                <span class="lbl-row"><span>Duration Jitter</span><span class="mono">{{ doc.variation.duration_jitter_pct.toFixed(0) }}%</span></span>
                <input type="range" min="0" max="30" [ngModel]="doc.variation.duration_jitter_pct" (ngModelChange)="patchVariation({ duration_jitter_pct: +$event })" />
              </label>
              <label class="field">
                <span class="lbl-row"><span>Cutoff Jitter</span><span class="mono">{{ doc.variation.cutoff_jitter_pct.toFixed(0) }}%</span></span>
                <input type="range" min="0" max="40" [ngModel]="doc.variation.cutoff_jitter_pct" (ngModelChange)="patchVariation({ cutoff_jitter_pct: +$event })" />
              </label>
              <label class="field">
                <span class="lbl-row"><span>Volume Jitter</span><span class="mono">{{ doc.variation.volume_jitter_pct.toFixed(0) }}%</span></span>
                <input type="range" min="0" max="35" [ngModel]="doc.variation.volume_jitter_pct" (ngModelChange)="patchVariation({ volume_jitter_pct: +$event })" />
              </label>
              <label class="field">
                <span>Cooldown (ms)</span>
                <input
                  type="number"
                  min="0"
                  max="2000"
                  [ngModel]="doc.variation.cooldown_ms"
                  (ngModelChange)="patchVariation({ cooldown_ms: clampInt(+$event, 0, 2000) })"
                />
              </label>
            </section>
          } @else {
            <section class="dock-section">
              <p class="dock-note">{{ i18n.t('sfx.pickPreset') }}</p>
            </section>
          }
        }

        <!-- AUDIO PAD -->
        @case ('studio') {
          <section class="dock-section">
            <div class="section-head">
              <h3>{{ i18n.t('dock.soundfontSection') }}</h3>
              <button type="button" class="link-btn" (click)="layout.openSettings('audio')">
                {{ i18n.t('inspector.configure') }}
              </button>
            </div>
            @if (audio.status(); as st) {
              <div class="kv-grid mono">
                <span class="k">{{ i18n.t('dock.activeSf2') }}</span>
                <span class="v">{{ st.soundfont_name }}</span>
                <span class="k">{{ i18n.t('dock.sampleRate') }}</span>
                <span class="v">{{ st.sample_rate }} Hz</span>
                <span class="k">{{ i18n.t('dock.programs') }}</span>
                <span class="v">{{ st.gm_programs.length }}</span>
              </div>
            }
          </section>

          <section class="dock-section">
            <div class="section-head">
              <h3>{{ i18n.t('midi.title') }}</h3>
              <button type="button" class="link-btn" (click)="layout.openSettings('midi')">
                {{ i18n.t('inspector.configure') }}
              </button>
            </div>
            <div class="midi-status mono">
              <span
                class="midi-dot"
                [class.connected]="midi.isConnected()"
                [class.recording]="midi.recording()"
              ></span>
              @if (midi.activeKeys().length > 0) {
                <span class="live-keys">{{ midi.activeKeysLabel() }}</span>
              } @else if (midi.isConnected()) {
                <span class="ok-label">{{ i18n.t('midi.connected') }}</span>
              } @else {
                <span class="idle-label">{{ i18n.t('midi.disconnected') }}</span>
              }
            </div>
          </section>
        }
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
      justify-content: space-between;
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--text-secondary);
      flex-shrink: 0;
    }

    .head-left {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
    }

    .dock-section {
      padding: 13px 12px;
      border-bottom: 1px solid var(--border-subtle);
      display: flex;
      flex-direction: column;
      gap: 9px;
    }

    .section-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    h3 {
      margin: 0;
      font-size: 11.5px;
      font-weight: 600;
      color: var(--text-primary);
    }

    .dock-note {
      margin: 0;
      font-size: 11px;
      line-height: 1.45;
      color: var(--text-muted);
    }

    .icon-btn {
      width: 24px;
      height: 24px;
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

    .link-btn {
      padding: 0;
      border: 0;
      background: transparent;
      color: var(--cyan);
      font-size: 11px;
      font-weight: 500;
    }

    .link-btn:hover {
      text-decoration: underline;
    }

    .kv-grid,
    .kv-box {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 4px 10px;
      padding: 7px 9px;
      border-radius: var(--radius-sm);
      background: var(--bg-input);
      border: 1px solid var(--border-subtle);
      font-size: 11px;
      align-items: center;
    }

    .kv-grid .k,
    .kv-box .k {
      color: var(--text-muted);
    }

    .kv-grid .v,
    .kv-box .v {
      color: var(--text-secondary);
      font-weight: 600;
      text-align: right;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .kv-grid .v.cyan {
      color: var(--cyan);
    }

    .field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-size: 11px;
      color: var(--text-secondary);
    }

    .lbl-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
    }

    .field input[type='text'],
    .field input[type='number'],
    .field select {
      height: 28px;
      padding: 0 8px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--bg-input);
      font-size: 11.5px;
      min-width: 0;
    }

    .field input[type='range'] {
      width: 100%;
      margin: 0;
    }

    .row-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 7px;
    }

    .row-4 {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 5px;
    }

    .btn-dock {
      height: 28px;
      padding: 0 8px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--bg-surface);
      color: var(--text-primary);
      font-size: 11.5px;
      font-weight: 500;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
    }

    .btn-dock:hover:not(:disabled) {
      background: var(--bg-surface-hover);
      border-color: var(--accent-border);
    }

    .btn-dock:disabled {
      opacity: 0.4;
      cursor: default;
    }

    .btn-dock.primary,
    .btn-dock.active {
      background: var(--accent);
      border-color: var(--accent);
      color: var(--accent-text);
      font-weight: 600;
    }

    .btn-dock.active-cyan {
      border-color: var(--cyan-border);
      background: var(--cyan-dim);
      color: var(--cyan);
      font-weight: 600;
    }

    .btn-dock.muted-on {
      border-color: rgba(239, 68, 68, 0.45);
      background: var(--danger-dim);
      color: #fca5a5;
    }

    .btn-dock.solo-on {
      border-color: rgba(245, 158, 11, 0.5);
      background: var(--amber-dim);
      color: #fcd34d;
    }

    .btn-dock.danger:hover:not(:disabled) {
      border-color: rgba(239, 68, 68, 0.5);
      background: var(--danger-dim);
      color: #fecaca;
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
      box-shadow: 0 0 6px rgba(56, 217, 169, 0.6);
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

    .live-keys { color: var(--cyan); font-weight: 700; }
    .ok-label { color: var(--emerald); }
    .rec-label { color: #f87171; font-weight: 700; }
    .idle-label { color: var(--text-muted); }
  `,
})
export class RightDockComponent {
  readonly i18n = inject(I18nService);
  readonly layout = inject(UiLayoutStore);
  readonly songStore = inject(SongStore);
  readonly audio = inject(AudioStore);
  readonly midi = inject(MidiInputStore);
  readonly sfx = inject(SfxStore);

  readonly gmPrograms = GM_PROGRAMS;
  readonly chipPresets = CHIPTUNE_PRESETS;

  readonly headerTitle = computed(() => {
    const mode = this.layout.activeMode();
    const labelMap: Record<typeof mode, string> = {
      stems: this.i18n.t('toolbar.stems'),
      pianoroll: this.i18n.t('toolbar.pianoroll'),
      score: this.i18n.t('toolbar.score'),
      sfx: this.i18n.t('toolbar.sfx'),
      studio: this.i18n.t('toolbar.studio'),
    };
    return `${this.i18n.t('dock.title')} · ${labelMap[mode]}`;
  });

  readonly contextSettingsTab = computed<SettingsTab>(() => {
    const mode = this.layout.activeMode();
    if (mode === 'pianoroll' || mode === 'score') return 'midi';
    if (mode === 'studio') return 'audio';
    return 'general';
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

  keyLabel(fifths: number): string {
    return KEY_SIGNATURES.find((k) => k.fifths === fifths)?.label ?? `${fifths}`;
  }

  setTrackEngine(trk: TrackDef, engine: 'soundfont' | 'chiptune'): void {
    this.songStore.updateTrack(trk.id, {
      engine,
      chiptune_patch:
        engine === 'chiptune'
          ? (trk.chiptune_patch ?? clonePatch(DEFAULT_CHIPTUNE_PATCH))
          : trk.chiptune_patch,
    });
  }

  applyChipPreset(trk: TrackDef, presetId: string): void {
    const found = this.chipPresets.find((p) => p.id === presetId);
    if (!found) return;
    this.songStore.updateTrack(trk.id, {
      engine: 'chiptune',
      chiptune_patch: clonePatch(found.patch),
    });
  }

  editClipPattern(track: TrackDef, clip: ClipDef): void {
    this.songStore.selectedTrackId.set(track.id);
    this.songStore.selectedPatternId.set(clip.pattern_id);
    this.layout.setMode('pianoroll');
  }

  transposePattern(patternId: string, semitones: number): void {
    this.songStore.mutatePattern(patternId, (p) => ({
      ...p,
      notes: p.notes.map((n) => ({
        ...n,
        key: Math.max(24, Math.min(108, n.key + semitones)),
      })),
    }));
  }

  clearPattern(patternId: string): void {
    this.songStore.mutatePattern(patternId, (p) => ({ ...p, notes: [] }));
  }

  patchVariation(patch: Partial<SfxVariationConfig>): void {
    this.sfx.updateActive((d) => ({
      ...d,
      variation: { ...d.variation, ...patch },
    }));
  }

  clampInt(value: number, min: number, max: number): number {
    if (!Number.isFinite(value)) return min;
    return Math.min(max, Math.max(min, Math.round(value)));
  }
}
