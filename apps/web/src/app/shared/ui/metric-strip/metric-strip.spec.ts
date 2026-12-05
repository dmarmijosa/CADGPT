import { TestBed } from '@angular/core/testing';
import { MetricStrip } from './metric-strip';

describe('MetricStrip', () => {
  it('renders metric cards with label, value, and tone', () => {
    const fixture = TestBed.createComponent(MetricStrip);
    fixture.componentRef.setInput('items', [
      { label: 'Total Devices', value: 3 },
      { label: 'Online', value: 2, tone: 'positive' },
    ]);
    fixture.detectChanges();

    const cards = fixture.nativeElement.querySelectorAll('.metric-card');
    expect(cards.length).toBe(2);
    expect(cards[0].textContent).toContain('Total Devices');
    expect(cards[0].textContent).toContain('3');
    expect(cards[1].getAttribute('data-tone')).toBe('positive');

    fixture.destroy();
  });
});
