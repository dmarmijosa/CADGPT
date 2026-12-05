import { TestBed } from '@angular/core/testing';
import { ConfirmAction } from './confirm-action';

describe('ConfirmAction', () => {
  it('renders trigger button initially and confirmation controls when confirming is true', () => {
    const fixture = TestBed.createComponent(ConfirmAction);
    fixture.componentRef.setInput('triggerLabel', 'Revoke');
    fixture.componentRef.setInput('prompt', 'Revoke this key?');
    fixture.componentRef.setInput('confirming', false);

    const requested = vi.fn();
    const confirmed = vi.fn();
    const cancelled = vi.fn();
    fixture.componentInstance.requested.subscribe(requested);
    fixture.componentInstance.confirmed.subscribe(confirmed);
    fixture.componentInstance.cancelled.subscribe(cancelled);
    fixture.detectChanges();

    const root: HTMLElement = fixture.nativeElement;
    const trigger = root.querySelector('button') as HTMLButtonElement;
    expect(trigger.textContent?.trim()).toBe('Revoke');
    trigger.click();
    expect(requested).toHaveBeenCalledTimes(1);

    fixture.componentRef.setInput('confirming', true);
    fixture.detectChanges();

    const buttons = Array.from(root.querySelectorAll('button'));
    expect(root.textContent).toContain('Revoke this key?');
    buttons[0].click();
    buttons[1].click();
    expect(confirmed).toHaveBeenCalledTimes(1);
    expect(cancelled).toHaveBeenCalledTimes(1);

    fixture.destroy();
  });
});
