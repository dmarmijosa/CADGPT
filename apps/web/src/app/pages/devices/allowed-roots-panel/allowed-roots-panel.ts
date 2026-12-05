import { DatePipe } from '@angular/common';
import { Component, input, output, signal } from '@angular/core';
import type { AllowedRoot, Device } from '../../../core/api/models';
import { allowedRootPathSchema } from '../../../core/api/schemas';
import { formatErrorMessage } from '../../../core/utils/format';

/**
 * Presentational panel for managing the allowlisted local folders on a linked
 * CAD device. Performs client-side Zod path validation before emitting `addPath`.
 */
@Component({
  selector: 'app-allowed-roots-panel',
  imports: [DatePipe],
  templateUrl: './allowed-roots-panel.html',
  styleUrl: './allowed-roots-panel.css',
})
export class AllowedRootsPanel {
  readonly devices = input.required<readonly Device[]>();
  readonly activeDevice = input<Device | null>(null);
  readonly roots = input<readonly AllowedRoot[] | undefined>(undefined);
  readonly loading = input<boolean>(false);
  readonly loadError = input<unknown>(undefined);
  readonly adding = input<boolean>(false);
  readonly addError = input<string>('');
  readonly removingRootId = input<string | null>(null);
  readonly removeError = input<string>('');

  readonly deviceSelected = output<string>();
  readonly addPath = output<string>();
  readonly removePath = output<string>();

  readonly newPath = signal('');
  readonly validationError = signal('');

  errorMessage(error: unknown): string {
    return formatErrorMessage(error);
  }

  onPathInput(value: string): void {
    this.newPath.set(value);
    if (this.validationError()) {
      this.validationError.set('');
    }
  }

  submitPath(): void {
    const parsed = allowedRootPathSchema.safeParse(this.newPath());
    if (!parsed.success) {
      this.validationError.set(parsed.error.issues[0]?.message ?? 'Invalid folder path.');
      return;
    }
    this.validationError.set('');
    this.addPath.emit(parsed.data);
    this.newPath.set('');
  }
}
