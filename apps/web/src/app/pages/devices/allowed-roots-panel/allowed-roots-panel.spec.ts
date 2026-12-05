import { TestBed } from '@angular/core/testing';
import type { Device } from '../../../core/api/models';
import { AllowedRootsPanel } from './allowed-roots-panel';

const mockDevice: Device = {
  id: 'dev-1',
  name: 'Workshop PC',
  online: true,
  revoked: false,
  lastSeen: Date.now(),
  cads: [],
};

describe('AllowedRootsPanel', () => {
  it('validates absolute paths via Zod before emitting addPath', () => {
    const fixture = TestBed.createComponent(AllowedRootsPanel);
    fixture.componentRef.setInput('devices', [mockDevice]);
    fixture.componentRef.setInput('activeDevice', mockDevice);
    fixture.componentRef.setInput('roots', []);
    const onAdd = vi.fn();
    fixture.componentInstance.addPath.subscribe(onAdd);
    fixture.detectChanges();

    const root: HTMLElement = fixture.nativeElement;
    const input = root.querySelector('#new-root-path') as HTMLInputElement;
    const form = root.querySelector('form') as HTMLFormElement;

    // Relative path with traversal must be blocked client-side
    input.value = '../secret';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    form.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    expect(onAdd).not.toHaveBeenCalled();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('absolute');

    // Valid absolute path emits cleanly
    input.value = '/home/alice/cad';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    form.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    expect(onAdd).toHaveBeenCalledWith('/home/alice/cad');
    fixture.destroy();
  });
});
