import { Component, inject, signal } from '@angular/core';
import { FormField, form, maxLength } from '@angular/forms/signals';
import { Router } from '@angular/router';
import { ApiClient } from '../../core/api/api-client';
import { pairingCodeSchema } from '../../core/api/schemas';
import { TranslatePipe } from '../../core/i18n';
import { formatErrorMessage } from '../../core/utils/format';

/** Pairing-code approval (guarded — requires a signed-in owner). */
@Component({
  selector: 'app-pair-page',
  imports: [FormField, TranslatePipe],
  templateUrl: './pair.html',
})
export class PairPage {
  private readonly api = inject(ApiClient);
  private readonly router = inject(Router);

  readonly busy = signal(false);
  readonly error = signal('');
  readonly model = signal({ code: '' });
  readonly fields = form(this.model, (p) => maxLength(p.code, 12));

  async approve(): Promise<void> {
    const parsed = pairingCodeSchema.safeParse(this.model().code);
    if (!parsed.success) {
      this.error.set(parsed.error.issues[0]?.message ?? 'Invalid pairing code.');
      return;
    }

    this.busy.set(true);
    this.error.set('');
    try {
      await this.api.approvePairing(parsed.data);
      await this.router.navigateByUrl('/connect');
    } catch (e) {
      this.error.set(formatErrorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }
}
