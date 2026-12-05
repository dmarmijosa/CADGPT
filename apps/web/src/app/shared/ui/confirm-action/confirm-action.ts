import { Component, input, output } from '@angular/core';

/**
 * Presentational inline destructive-action confirmation control.
 * Replaces native `window.confirm` dialogs across Devices and API Keys tables.
 */
@Component({
  selector: 'app-confirm-action',
  template: `
    @if (confirming()) {
      <div class="confirm-row" role="group" [attr.aria-label]="prompt()">
        <span>{{ prompt() }}</span>
        <button class="danger quiet" type="button" (click)="confirmed.emit()" [disabled]="busy()">
          {{ confirmLabel() }}
        </button>
        <button class="quiet" type="button" (click)="cancelled.emit()" [disabled]="busy()">
          {{ cancelLabel() }}
        </button>
      </div>
    } @else {
      <button
        class="danger quiet"
        type="button"
        (click)="requested.emit()"
        [attr.aria-label]="ariaLabel()"
      >
        {{ triggerLabel() }}
      </button>
    }
  `,
})
export class ConfirmAction {
  readonly confirming = input<boolean>(false);
  readonly busy = input<boolean>(false);
  readonly triggerLabel = input.required<string>();
  readonly prompt = input.required<string>();
  readonly confirmLabel = input<string>('Confirm revoke');
  readonly cancelLabel = input<string>('Cancel');
  readonly ariaLabel = input<string>('');

  readonly requested = output<void>();
  readonly confirmed = output<void>();
  readonly cancelled = output<void>();
}
