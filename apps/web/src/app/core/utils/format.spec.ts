import { formatErrorMessage, jobResultSummary, jobTypeLabel, relativeTime } from './format';

describe('format utilities', () => {
  it('formats relativeTime across seconds, minutes, hours, and days', () => {
    expect(relativeTime(5_000)).toBe('just now');
    expect(relativeTime(120_000)).toBe('2 min ago');
    expect(relativeTime(3_600_000)).toBe('1 hour ago');
    expect(relativeTime(7_200_000)).toBe('2 hours ago');
    expect(relativeTime(86_400_000)).toBe('1 day ago');
    expect(relativeTime(172_800_000)).toBe('2 days ago');
  });

  it('extracts Error message or falls back cleanly', () => {
    expect(formatErrorMessage(new Error('Network down'))).toBe('Network down');
    expect(formatErrorMessage(new Error(''))).toBe('Could not connect. Try again.');
    expect(formatErrorMessage('unexpected', 'Custom fallback')).toBe('Custom fallback');
  });

  it('formats snake_case job types into readable labels', () => {
    expect(jobTypeLabel('boolean_cut')).toBe('Boolean cut');
    expect(jobTypeLabel('create_box')).toBe('Create box');
  });

  it('parses JSON job results and truncates long messages', () => {
    expect(jobResultSummary(null)).toEqual({ text: '', full: '' });
    expect(jobResultSummary(JSON.stringify({ message: 'Created solid.' }))).toEqual({
      text: 'Created solid.',
      full: 'Created solid.',
    });
    const longMsg = 'x'.repeat(200);
    const summary = jobResultSummary(longMsg);
    expect(summary.full).toBe(longMsg);
    expect(summary.text.length).toBe(141);
    expect(summary.text.endsWith('…')).toBe(true);
  });
});
