import { TestBed } from '@angular/core/testing';
import { CodeSnippet } from './code-snippet';

describe('CodeSnippet', () => {
  it('renders code text and copies to clipboard on click', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const fixture = TestBed.createComponent(CodeSnippet);
    fixture.componentRef.setInput('code', 'cadengine status');
    fixture.componentRef.setInput('ariaLabel', 'Copy status command');
    fixture.detectChanges();

    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('pre code')?.textContent).toBe('cadengine status');

    const btn = root.querySelector('button[aria-label="Copy status command"]') as HTMLButtonElement;
    expect(btn).toBeTruthy();
    btn.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(writeText).toHaveBeenCalledWith('cadengine status');
    expect(btn.textContent).toContain('Copied');

    fixture.destroy();
  });
});
