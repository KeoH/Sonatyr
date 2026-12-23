import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { AudioStore } from '../../core/audio.store';
import { I18nService } from '../../core/i18n/i18n.service';
import { formatTimeMs } from '../../core/music-theory';
import { SongStore } from '../../core/song.store';
import { IconComponent } from '../icon/icon.component';

@Component({
  selector: 'app-bottom-timeline',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <footer class="timeline-shell" [attr.aria-label]="i18n.t('timeline.transport')">
      <div class="transport-bar">
        <div class="transport-left">
          <button type="button" class="tp-btn primary" (click)="songStore.playSong()">
            <app-icon name="play" [size]="12" />
            <span>{{ i18n.t('timeline.playSong') }}</span>
          </button>
          <button type="button" class="tp-btn" (click)="songStore.pause()">
            <span>{{ i18n.t('timeline.pause') }}</span>
          </button>
          <button type="button" class="tp-btn" (click)="songStore.stop()">
            <app-icon name="stop" [size]="11" />
            <span>{{ i18n.t('timeline.stop') }}</span>
          </button>
          <button
            type="button"
            class="tp-btn"
            [class.toggled]="songStore.loopEnabled()"
            (click)="songStore.toggleLoop()"
          >
            <span>{{ i18n.t('timeline.loop') }}</span>
          </button>

          <div class="readouts mono">
            <span class="readout">
              <strong>{{ timeLabel() }}</strong>
            </span>
            <span class="readout">
              <span class="lbl">{{ i18n.t('timeline.bpm') }}</span>
              <strong>{{ songStore.song()?.bpm ?? 120 }}</strong>
            </span>
            <span class="readout">
              <span class="lbl">{{ i18n.t('timeline.meter') }}</span>
              <strong>
                {{ songStore.song()?.time_sig_num ?? 4 }}/{{
                  songStore.song()?.time_sig_den ?? 4
                }}
              </strong>
            </span>
            @if (activeSceneName(); as sname) {
              <span class="scene-tag">{{ sname }}</span>
            }
          </div>
        </div>

        <span class="state-pill mono" [class.playing]="audio.isPlaying()">
          @if (songStore.saving()) {
            {{ i18n.t('timeline.saving') }}
          } @else {
            {{ audio.isPlaying() ? i18n.t('timeline.playing') : i18n.t('timeline.ready') }}
          }
        </span>
      </div>

      <div class="timeline-lane">
        <div class="progress-track" (pointerdown)="seek($event)">
          <div class="progress-fill" [style.width.%]="audio.progressRatio() * 100"></div>
        </div>
        @if (songStore.song(); as song) {
          <div class="bar-ruler mono">
            @for (bar of bars(songStore.totalBars()); track bar) {
              <span
                class="bar-tick"
                [class.in-loop]="bar - 1 >= song.loop_start_bar && bar - 1 < song.loop_end_bar"
              >
                {{ bar }}
              </span>
            }
          </div>
        }
      </div>
    </footer>
  `,
  styles: `
    :host {
      display: flex;
      flex-shrink: 0;
      width: 100%;
    }

    .timeline-shell {
      width: 100%;
      height: var(--timeline-height, 140px);
      flex-shrink: 0;
      background: var(--bg-panel);
      border-top: 1px solid var(--border-subtle);
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    .transport-bar {
      height: 38px;
      padding: 0 12px;
      border-bottom: 1px solid var(--border-subtle);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-shrink: 0;
    }

    .transport-left {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .tp-btn {
      height: 24px;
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

    .tp-btn.primary {
      background: var(--accent);
      border-color: var(--accent);
      color: var(--accent-text);
      font-weight: 600;
    }

    .tp-btn.toggled {
      background: var(--cyan-dim);
      border-color: var(--cyan-border);
      color: var(--cyan);
    }

    .readouts {
      display: inline-flex;
      align-items: center;
      gap: 12px;
      margin-left: 8px;
      font-size: 11.5px;
    }

    .readout {
      display: inline-flex;
      align-items: baseline;
      gap: 5px;
    }

    .readout .lbl {
      color: var(--text-muted);
      font-size: 10px;
      text-transform: uppercase;
    }

    .readout strong {
      color: var(--text-primary);
    }

    .scene-tag {
      padding: 1px 7px;
      border-radius: 999px;
      background: var(--accent-dim);
      border: 1px solid var(--accent-border);
      color: var(--accent-hover);
      font-size: 10px;
      font-weight: 600;
    }

    .state-pill {
      padding: 2px 8px;
      border-radius: 999px;
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      color: var(--text-muted);
      font-size: 10.5px;
    }

    .state-pill.playing {
      background: var(--cyan-dim);
      border-color: var(--cyan-border);
      color: var(--cyan);
    }

    .timeline-lane {
      flex: 1;
      padding: 12px;
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 8px;
      background: var(--bg-input);
    }

    .progress-track {
      height: 10px;
      border-radius: 999px;
      background: var(--bg-surface);
      overflow: hidden;
      cursor: pointer;
    }

    .progress-fill {
      height: 100%;
      background: linear-gradient(90deg, var(--accent), var(--cyan));
      transition: width 50ms linear;
    }

    .bar-ruler {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(36px, 1fr));
      gap: 4px;
    }

    .bar-tick {
      padding: 3px 6px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-subtle);
      background: rgba(26, 32, 48, 0.55);
      color: var(--text-muted);
      font-size: 10px;
    }

    .bar-tick.in-loop {
      border-color: var(--accent-border);
      color: var(--accent-hover);
    }
  `,
})
export class BottomTimelineComponent {
  readonly i18n = inject(I18nService);
  readonly songStore = inject(SongStore);
  readonly audio = inject(AudioStore);

  readonly timeLabel = computed(() => {
    const pb = this.audio.playback();
    const cur = pb?.position_ms ?? 0;
    const dur = pb?.duration_ms ?? this.songStore.durationMs();
    return `${formatTimeMs(cur)} / ${formatTimeMs(dur)}`;
  });

  readonly activeSceneName = computed(() => {
    const sid = this.songStore.activeSceneId();
    return this.songStore.song()?.scenes.find((s) => s.id === sid)?.name ?? null;
  });

  bars(count: number): number[] {
    const n = Math.min(16, Math.max(4, count));
    return Array.from({ length: n }, (_, i) => i + 1);
  }

  seek(event: PointerEvent): void {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width)));
    const dur = this.audio.playback()?.duration_ms ?? this.songStore.durationMs();
    void this.songStore.seek(dur * ratio);
  }
}
