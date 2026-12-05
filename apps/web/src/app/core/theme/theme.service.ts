import { Injectable, computed, effect, signal } from '@angular/core';

export type ThemeMode = 'light' | 'dark' | 'system';

const STORAGE_KEY = 'cadgpt.theme';

function readStoredTheme(): ThemeMode {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  } catch {
    // Storage unavailable
  }
  return 'system';
}

function prefersDarkScheme(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  );
}

/**
 * Manages the workbench light/dark theme preference, persisting user overrides
 * in `localStorage` and applying `data-theme` to `document.documentElement`.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly mode = signal<ThemeMode>(readStoredTheme());

  readonly resolvedTheme = computed<'light' | 'dark'>(() => {
    const current = this.mode();
    if (current === 'system') return prefersDarkScheme() ? 'dark' : 'light';
    return current;
  });

  readonly isDark = computed(() => this.resolvedTheme() === 'dark');

  constructor() {
    effect(() => {
      const current = this.mode();
      if (typeof document !== 'undefined') {
        const root = document.documentElement;
        if (current === 'system') {
          root.removeAttribute('data-theme');
        } else {
          root.setAttribute('data-theme', current);
        }
      }
      try {
        localStorage.setItem(STORAGE_KEY, current);
      } catch {
        // Storage unavailable
      }
    });
  }

  setMode(mode: ThemeMode): void {
    this.mode.set(mode);
  }

  toggle(): void {
    this.mode.set(this.isDark() ? 'light' : 'dark');
  }
}
