import { ChangeDetectionStrategy, Component, input } from '@angular/core';

export type IconName =
  | 'music'
  | 'folder'
  | 'folderPlus'
  | 'sparkles'
  | 'play'
  | 'stop'
  | 'plus'
  | 'trash'
  | 'sliders'
  | 'layers'
  | 'piano'
  | 'staff'
  | 'waveform'
  | 'export'
  | 'check'
  | 'close'
  | 'minimize'
  | 'maximize'
  | 'refresh'
  | 'info'
  | 'globe'
  | 'settings'
  | 'volume';

@Component({
  selector: 'app-icon',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg
      [attr.width]="size()"
      [attr.height]="size()"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.85"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      @switch (name()) {
        @case ('music') {
          <path d="M9 18V5l12-2v13" />
          <circle cx="6" cy="18" r="3" />
          <circle cx="18" cy="16" r="3" />
        }
        @case ('folder') {
          <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
        }
        @case ('folderPlus') {
          <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
          <path d="M12 10v6M9 13h6" />
        }
        @case ('sparkles') {
          <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" />
          <path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z" />
        }
        @case ('play') {
          <polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none" />
        }
        @case ('stop') {
          <rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor" stroke="none" />
        }
        @case ('plus') {
          <path d="M12 5v14M5 12h14" />
        }
        @case ('trash') {
          <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
        }
        @case ('sliders') {
          <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
          <circle cx="16" cy="6" r="2" />
          <circle cx="10" cy="12" r="2" />
          <circle cx="18" cy="18" r="2" />
        }
        @case ('layers') {
          <polygon points="12 3 2 8 12 13 22 8 12 3" />
          <polyline points="2 13 12 18 22 13" />
          <polyline points="2 17.5 12 22 22 17.5" />
        }
        @case ('piano') {
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="M8 5v9M12 5v9M16 5v9M9 14v5M15 14v5" />
        }
        @case ('staff') {
          <path d="M3 6h18M3 10h18M3 14h18M3 18h18" />
          <circle cx="10" cy="14" r="2.2" fill="currentColor" />
          <path d="M12.2 14V5.5" />
        }
        @case ('waveform') {
          <path d="M3 12h3l2-6 4 12 3-9 2 3h4" />
        }
        @case ('export') {
          <path d="M12 3v12M8 7l4-4 4 4" />
          <path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
        }
        @case ('check') {
          <polyline points="5 12 10 17 19 7" />
        }
        @case ('close') {
          <path d="M6 6l12 12M18 6L6 18" />
        }
        @case ('minimize') {
          <path d="M6 12h12" />
        }
        @case ('maximize') {
          <rect x="6" y="6" width="12" height="12" rx="1.5" />
        }
        @case ('refresh') {
          <path d="M21 12a9 9 0 1 1-2.64-6.36L21 8" />
          <polyline points="21 3 21 8 16 8" />
        }
        @case ('info') {
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5M12 8h.01" />
        }
        @case ('globe') {
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" />
        }
        @case ('settings') {
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        }
        @case ('volume') {
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
          <path d="M15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14" />
        }
      }
    </svg>
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      line-height: 0;
      flex-shrink: 0;
    }
  `,
})
export class IconComponent {
  readonly name = input.required<IconName>();
  readonly size = input<number>(16);
}
