import { TestBed } from '@angular/core/testing';
import { ConsentSheet } from './consent-sheet';

describe('ConsentSheet', () => {
  it('requires checking consent before emitting accepted', () => {
    const fixture = TestBed.createComponent(ConsentSheet);
    fixture.componentRef.setInput('open', true);
    fixture.componentRef.setInput('reviewMode', false);
    const onAccepted = vi.fn();
    fixture.componentInstance.accepted.subscribe(onAccepted);
    fixture.detectChanges();

    const root: HTMLElement = fixture.nativeElement;
    const btn = root.querySelector('#consent-accept-btn') as HTMLButtonElement;
    const checkbox = root.querySelector('#consent-accept-check') as HTMLInputElement;
    expect(btn.disabled).toBe(true);

    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    expect(btn.disabled).toBe(false);
    btn.click();
    expect(onAccepted).toHaveBeenCalledTimes(1);

    fixture.destroy();
  });

  it('closes on Escape key when in review mode', () => {
    const fixture = TestBed.createComponent(ConsentSheet);
    fixture.componentRef.setInput('open', true);
    fixture.componentRef.setInput('reviewMode', true);
    const onClosed = vi.fn();
    fixture.componentInstance.closed.subscribe(onClosed);
    fixture.detectChanges();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(onClosed).toHaveBeenCalledTimes(1);

    fixture.destroy();
  });
});
