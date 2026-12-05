import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { TranslationService, TranslatePipe } from '../../core/i18n';
import { ThemeService } from '../../core/theme/theme.service';
import { ConsentSheet } from './consent-sheet/consent-sheet';

/** App shell: header, persistent left rail nav, `<router-outlet>`, footer. */
@Component({
  selector: 'app-shell',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, TranslatePipe, ConsentSheet],
  templateUrl: './shell.html',
  styleUrl: './shell.css',
})
export class Shell {
  readonly auth = inject(AuthService);
  readonly i18n = inject(TranslationService);
  readonly theme = inject(ThemeService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  readonly currentUrl = signal(this.router.url);
  readonly isHome = computed(() => {
    const url = this.currentUrl();
    return url === '/' || url === '' || url.startsWith('/?');
  });

  readonly isDismissed = signal(false);
  readonly isReviewingConsent = signal(false);

  readonly isConsentRequired = computed(() => {
    if (this.isDismissed()) return false;
    const user = this.auth.user();
    if (!user) return false;
    return !this.auth.hasConsent();
  });

  readonly showConsentSheet = computed(() => this.isConsentRequired() || this.isReviewingConsent());
  readonly isConsentVisible = this.showConsentSheet;
  readonly consentReviewMode = computed(() => this.isReviewingConsent() && this.auth.hasConsent());

  constructor() {
    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((event) => {
        this.currentUrl.set(event.urlAfterRedirects);
      });
  }

  signIn(): void {
    this.auth.login(this.router.url);
  }

  signOut(): void {
    void this.auth.logout();
  }

  openConsentReview(): void {
    this.isReviewingConsent.set(true);
  }

  closeConsentReview(): void {
    this.isReviewingConsent.set(false);
  }

  acceptConsent(): void {
    this.auth.recordConsent();
    this.isDismissed.set(true);
    this.isReviewingConsent.set(false);
  }
}
