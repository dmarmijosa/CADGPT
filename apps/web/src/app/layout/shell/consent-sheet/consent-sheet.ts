import { Component, HostListener, input, output, signal } from '@angular/core';
import { TranslatePipe } from '../../../core/i18n';

/**
 * Presentational GDPR & ISO/IEC 27001 data-governance consent bottom sheet.
 * Supports mandatory first-time acceptance as well as read-only review mode.
 */
@Component({
  selector: 'app-consent-sheet',
  imports: [TranslatePipe],
  templateUrl: './consent-sheet.html',
  styleUrl: './consent-sheet.css',
})
export class ConsentSheet {
  readonly open = input<boolean>(false);
  readonly reviewMode = input<boolean>(false);

  readonly accepted = output<void>();
  readonly closed = output<void>();

  readonly checkboxChecked = signal(false);

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.open() && this.reviewMode()) {
      this.closed.emit();
    }
  }

  onBackdropClick(): void {
    if (this.reviewMode()) {
      this.closed.emit();
    }
  }

  onConsentCheckChange(event: Event): void {
    const target = event.target as HTMLInputElement;
    this.checkboxChecked.set(Boolean(target?.checked));
  }

  submitAccept(): void {
    if (!this.checkboxChecked()) return;
    this.checkboxChecked.set(false);
    this.accepted.emit();
  }
}
