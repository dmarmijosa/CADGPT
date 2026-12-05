/**
 * Shared pure formatting utilities used across dashboard pages.
 */

const RESULT_PREVIEW_LENGTH = 140;

/** Renders an elapsed millisecond duration as relative time ("just now", "2 min ago"). */
export function relativeTime(msAgo: number): string {
  if (msAgo < 30_000) return 'just now';
  const minutes = Math.round(msAgo / 60_000);
  if (minutes < 60) return minutes + ' min ago';
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours + (hours === 1 ? ' hour ago' : ' hours ago');
  const days = Math.round(hours / 24);
  return days + (days === 1 ? ' day ago' : ' days ago');
}

/** Extracts a user-facing message from an unknown error value. */
export function formatErrorMessage(
  error: unknown,
  fallback = 'Could not connect. Try again.',
): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** Human label for a job's `type` discriminator, e.g. `boolean_cut` -> "Boolean cut". */
export function jobTypeLabel(type: string): string {
  const words = type.split('_').join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export interface JobResultSummary {
  text: string;
  full: string;
}

/**
 * Parses a job's `result` JSON string (`{ message, scene? }`) defensively and
 * returns a truncated summary for table cells alongside the full message.
 */
export function jobResultSummary(raw: string | null | undefined): JobResultSummary {
  if (!raw) return { text: '', full: '' };
  let text = raw;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const message = (parsed as { message?: unknown }).message;
      if (typeof message === 'string') text = message;
    }
  } catch {
    // Not JSON — render the raw text as-is.
  }
  return text.length > RESULT_PREVIEW_LENGTH
    ? { text: text.slice(0, RESULT_PREVIEW_LENGTH) + '…', full: text }
    : { text, full: text };
}
