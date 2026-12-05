import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { ApiClient } from '../../core/api/api-client';
import { PairPage } from './pair';

describe('PairPage', () => {
  it('validates pairing code with Zod before calling ApiClient.approvePairing', async () => {
    const approvePairing = vi.fn().mockResolvedValue({ approved: true });
    TestBed.configureTestingModule({
      providers: [{ provide: ApiClient, useValue: { approvePairing } }, provideRouter([])],
    });

    const router = TestBed.inject(Router);
    const navSpy = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);

    const fixture = TestBed.createComponent(PairPage);
    fixture.detectChanges();

    // Invalid short code is rejected client-side
    fixture.componentInstance.model.set({ code: 'SHORT' });
    await fixture.componentInstance.approve();
    expect(approvePairing).not.toHaveBeenCalled();
    expect(fixture.componentInstance.error()).toContain('12 characters');

    // Valid 12-character code approves and navigates to /connect
    fixture.componentInstance.model.set({ code: 'ABCD-1234-EF' });
    await fixture.componentInstance.approve();
    expect(approvePairing).toHaveBeenCalledWith('ABCD-1234-EF');
    expect(navSpy).toHaveBeenCalledWith('/connect');

    fixture.destroy();
  });
});
