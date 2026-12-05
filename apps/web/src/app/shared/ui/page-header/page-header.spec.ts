import { TestBed } from '@angular/core/testing';
import { PageHeader } from './page-header';

describe('PageHeader', () => {
  it('renders title, subtitle, and emits refresh when button is clicked', () => {
    const fixture = TestBed.createComponent(PageHeader);
    fixture.componentRef.setInput('title', 'Jobs');
    fixture.componentRef.setInput('subtitle', 'Recent CAD runs');
    fixture.componentRef.setInput('showRefresh', true);
    const onRefresh = vi.fn();
    fixture.componentInstance.refresh.subscribe(onRefresh);
    fixture.detectChanges();

    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('h1')?.textContent?.trim()).toBe('Jobs');
    expect(root.textContent).toContain('Recent CAD runs');

    const btn = root.querySelector('button.refresh-btn') as HTMLButtonElement;
    btn.click();
    expect(onRefresh).toHaveBeenCalledTimes(1);

    fixture.destroy();
  });
});
