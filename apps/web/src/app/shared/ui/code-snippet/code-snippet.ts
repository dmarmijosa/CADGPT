import { Component, DestroyRef, inject, input, signal } from '@angular/core';

/**
 * Presentational copyable code/command snippet block. Manages its own
 * clipboard feedback timer and cleans it up automatically on destroy.
 */
@Component({
  selector: 'app-code-snippet',
  template: `
    <div class="snippet-box">
      <pre><code>{{ code() }}</code></pre>
      <button
        type="button"
        class="quiet snippet-copy-btn"
        [class.is-copied]="copied()"
        (click)="copy()"
        [attr.aria-label]="ariaLabel()"
      >
        @if (copied()) {
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="13"
            height="13"
            fill="none"
            stroke="currentColor"
            stroke-width="2.4"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <polyline points="20 6 9 17 4 12" />
          </svg>
          <span>{{ copiedLabel() }}</span>
        } @else {
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="13"
            height="13"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
          </svg>
          <span>{{ copyLabel() }}</span>
        }
      </button>
    </div>
  `,
})
export class CodeSnippet {
  private readonly destroyRef = inject(DestroyRef);
  private resetTimer: ReturnType<typeof setTimeout> | undefined;

  readonly code = input.required<string>();
  readonly copyLabel = input<string>('Copy');
  readonly copiedLabel = input<string>('Copied');
  readonly ariaLabel = input<string>('Copy snippet');

  readonly copied = signal(false);

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.resetTimer) clearTimeout(this.resetTimer);
    });
  }

  async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.code());
      this.copied.set(true);
      if (this.resetTimer) clearTimeout(this.resetTimer);
      this.resetTimer = setTimeout(() => {
        this.copied.set(false);
        this.resetTimer = undefined;
      }, 2000);
    } catch {
      // Clipboard API unavailable
    }
  }
}
