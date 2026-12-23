import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { StudioMode, UiLayoutStore } from '../../core/ui-layout.store';
import { IconComponent, IconName } from '../icon/icon.component';

interface ToolItem {
  mode: StudioMode;
  icon: IconName;
  labelKey: string;
  phase?: string;
}

const TOOLS: readonly ToolItem[] = [
  { mode: 'stems', icon: 'layers', labelKey: 'toolbar.stems' },
  { mode: 'pianoroll', icon: 'piano', labelKey: 'toolbar.pianoroll' },
  { mode: 'score', icon: 'staff', labelKey: 'toolbar.score' },
  { mode: 'studio', icon: 'music', labelKey: 'toolbar.studio' },
  { mode: 'sfx', icon: 'waveform', labelKey: 'toolbar.sfx' },
];

@Component({
  selector: 'app-studio-toolbar',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aside class="tool-rail" role="toolbar" aria-orientation="vertical" aria-label="Studio modes">
      @for (tool of tools; track tool.mode) {
        <button
          type="button"
          class="rail-btn"
          [class.active]="layout.activeMode() === tool.mode"
          [title]="i18n.t(tool.labelKey)"
          [attr.aria-label]="i18n.t(tool.labelKey)"
          [attr.aria-pressed]="layout.activeMode() === tool.mode"
          (click)="layout.setMode(tool.mode)"
        >
          <app-icon [name]="tool.icon" [size]="18" />
          @if (tool.phase) {
            <span class="phase-dot">{{ tool.phase }}</span>
          }
        </button>
      }
      <div class="rail-spacer"></div>
      <button
        type="button"
        class="rail-btn"
        [title]="i18n.t('menu.settings')"
        [attr.aria-label]="i18n.t('menu.settings')"
        (click)="layout.openSettings('general')"
      >
        <app-icon name="settings" [size]="17" />
      </button>
    </aside>
  `,
  styles: `
    :host {
      display: flex;
      flex-shrink: 0;
    }

    .tool-rail {
      width: 46px;
      flex-shrink: 0;
      background: var(--bg-panel);
      border-right: 1px solid var(--border-subtle);
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 8px 0;
      gap: 6px;
    }

    .rail-btn {
      position: relative;
      width: 34px;
      height: 34px;
      padding: 0;
      border-radius: var(--radius-md);
      border: 1px solid transparent;
      background: transparent;
      color: var(--text-secondary);
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    .rail-btn:hover {
      background: var(--bg-surface-hover);
      color: var(--text-primary);
    }

    .rail-btn.active {
      background: var(--accent-dim);
      border-color: var(--accent-border);
      color: var(--accent-hover);
    }

    .rail-spacer {
      flex: 1;
    }

    .phase-dot {
      position: absolute;
      right: -2px;
      bottom: -2px;
      padding: 0 3px;
      border-radius: 3px;
      background: var(--bg-surface-active);
      border: 1px solid var(--border-strong);
      color: var(--text-muted);
      font-size: 8px;
      font-weight: 700;
      line-height: 11px;
    }
  `,
})
export class StudioToolbarComponent {
  readonly i18n = inject(I18nService);
  readonly layout = inject(UiLayoutStore);
  readonly tools = TOOLS;
}
