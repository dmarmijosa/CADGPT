import { Component, input } from '@angular/core';

export interface MetricItem {
  label: string;
  value: string | number;
  tone?: 'default' | 'positive' | 'accent' | 'danger';
  hint?: string;
}

/**
 * Compact precision telemetry/KPI strip rendered at the top of workspace views.
 */
@Component({
  selector: 'app-metric-strip',
  template: `
    @if (items().length) {
      <section class="metric-strip" [attr.aria-label]="ariaLabel()">
        @for (item of items(); track item.label) {
          <article class="metric-card" [attr.data-tone]="item.tone ?? 'default'">
            <span class="metric-label">{{ item.label }}</span>
            <strong class="metric-value tabular-nums">{{ item.value }}</strong>
            @if (item.hint) {
              <span class="metric-hint">{{ item.hint }}</span>
            }
          </article>
        }
      </section>
    }
  `,
})
export class MetricStrip {
  readonly items = input.required<readonly MetricItem[]>();
  readonly ariaLabel = input<string>('Summary metrics');
}
