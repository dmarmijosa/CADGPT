import { Component, input, output } from '@angular/core';

/**
 * Shared dashboard page header with optional eyebrow, title, subtitle, and
 * refresh action button with an inline SVG spinner indicator.
 */
@Component({
  selector: 'app-page-header',
  template: `
    <section class="page-head">
      <div class="section-title">
        <div class="page-head-copy">
          @if (eyebrow()) {
            <p class="eyebrow">{{ eyebrow() }}</p>
          }
          <h1>{{ title() }}</h1>
          @if (subtitle()) {
            <p>{{ subtitle() }}</p>
          }
        </div>
        @if (showRefresh()) {
          <button
            class="quiet refresh-btn"
            type="button"
            (click)="refresh.emit()"
            [disabled]="loading()"
          >
            <svg
              aria-hidden="true"
              class="refresh-icon"
              [class.is-spinning]="loading()"
              viewBox="0 0 24 24"
              width="14"
              height="14"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M21 12a9 9 0 1 1-2.64-6.36" />
              <polyline points="21 3 21 9 15 9" />
            </svg>
            <span>{{ refreshLabel() }}</span>
          </button>
        }
      </div>
    </section>
  `,
})
export class PageHeader {
  readonly eyebrow = input<string>('');
  readonly title = input.required<string>();
  readonly subtitle = input<string>('');
  readonly showRefresh = input<boolean>(false);
  readonly loading = input<boolean>(false);
  readonly refreshLabel = input<string>('Refresh');

  readonly refresh = output<void>();
}
