import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { AudioStore } from '../../core/audio.store';
import { I18nService } from '../../core/i18n/i18n.service';
import { ProjectStore } from '../../core/project.store';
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
          <button type="button" class="tp-btn primary" (click)="audio.previewInstrument()">
            <app-icon name="play" [size]="12" />
            <span>{{ i18n.t('timeline.playPreview') }}</span>
          </button>
          <button type="button" class="tp-btn" (click)="audio.stop()">
            <app-icon name="stop" [size]="11" />
            <span>{{ i18n.t('timeline.stop') }}</span>
          </button>

          <div class="readouts mono">
            <span class="readout">
              <span class="lbl">{{ i18n.t('timeline.bpm') }}</span>
              <strong>{{ project.activeSong()?.bpm ?? 120 }}</strong>
            </span>
            <span class="readout">
              <span class="lbl">{{ i18n.t('timeline.meter') }}</span>
              <strong>
                {{ project.activeSong()?.time_sig_num ?? 4 }}/{{
                  project.activeSong()?.time_sig_den ?? 4
                }}
              </strong>
            </span>
          </div>
        </div>

        <span class="state-pill mono" [class.playing]="audio.isPlaying()">
          {{ audio.isPlaying() ? i18n.t('timeline.playing') : i18n.t('timeline.ready') }}
        </span>
      </div>

      <div class="timeline-lane">
        <div class="progress-track">
          <div class="progress-fill" [style.width.%]="audio.progressRatio() * 100"></div>
        </div>
        @if (project.activeSong(); as song) {
          <div class="bar-ruler mono">
            @for (bar of bars(song.loop_end_bar); track bar) {
              <span class="bar-tick">{{ bar }}</span>
            }
          </div>
        }
      </div>
    </footer>
  `,
  styles: `
    .timeline-shell {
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
      gap: 8px;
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
      height: 8px;
      border-radius: 999px;
      background: var(--bg-surface);
      overflow: hidden;
    }

    .progress-fill {
      height: 100%;
      background: linear-gradient(90deg, var(--accent), var(--cyan));
      transition: width 60ms linear;
    }

    .bar-ruler {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(40px, 1fr));
      gap: 4px;
    }

    .bar-tick {
      padding: 4px 6px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-subtle);
      background: rgba(26, 32, 48, 0.55);
      color: var(--text-muted);
      font-size: 10.5px;
    }
  `,
})
export class BottomTimelineComponent {
  readonly i18n = inject(I18nService);
  readonly project = inject(ProjectStore);
  readonly audio = inject(AudioStore);

  bars(count: number): number[] {
    const n = Math.min(16, Math.max(4, count));
    return Array.from({ length: n }, (_, i) => i + 1);
  }
}
