import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormField, form, max, min } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { ApiClient } from '../../core/api/api-client';
import { createBoxPayloadSchema } from '../../core/api/schemas';
import { TranslatePipe } from '../../core/i18n';
import { WorkspaceStore } from '../../core/state/workspace.store';
import { formatErrorMessage } from '../../core/utils/format';
import { MetricItem, MetricStrip } from '../../shared/ui/metric-strip/metric-strip';
import { PageHeader } from '../../shared/ui/page-header/page-header';

/**
 * Guarded designs list (`GET /api/designs`, owner-scoped by the server).
 */
@Component({
  selector: 'app-designs-page',
  imports: [FormField, RouterLink, DatePipe, TranslatePipe, PageHeader, MetricStrip],
  templateUrl: './designs.html',
})
export class DesignsPage {
  readonly workspace = inject(WorkspaceStore);
  private readonly api = inject(ApiClient);

  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly model = signal({
    deviceId: '',
    cadId: '',
    length: 10,
    width: 10,
    height: 10,
    confirmed: false,
  });
  readonly fields = form(this.model, (p) => {
    for (const dimension of [p.length, p.width, p.height]) {
      min(dimension, 0.01);
      max(dimension, 10000);
    }
  });
  readonly freecadOptions = computed(() =>
    this.workspace
      .onlineDevices()
      .flatMap((d) =>
        d.cads
          .filter((c) => c.name === 'FreeCAD' && c.executable)
          .map((c) => ({ deviceId: d.id, cadId: c.id, label: d.name + ' — ' + c.name })),
      ),
  );

  readonly metrics = computed<MetricItem[]>(() => {
    if (!this.workspace.designs.hasValue()) return [];
    const designs = this.workspace.designs.value();
    const withMesh = designs.filter((d) => d.hasMesh).length;
    return [
      { label: 'Total designs', value: designs.length },
      { label: '3D previews ready', value: withMesh, tone: withMesh > 0 ? 'positive' : 'default' },
      {
        label: 'Online FreeCAD targets',
        value: this.freecadOptions().length,
        tone: this.freecadOptions().length > 0 ? 'accent' : 'default',
      },
    ];
  });

  errorMessage(error: unknown): string {
    return formatErrorMessage(error);
  }

  selectOption(value: string): void {
    const [deviceId, cadId] = value.split('|');
    this.model.update((m) => ({ ...m, deviceId, cadId }));
  }

  async createBox(): Promise<void> {
    const parsed = createBoxPayloadSchema.safeParse(this.model());
    if (!parsed.success) {
      this.error.set(parsed.error.issues[0]?.message ?? 'Invalid box dimensions.');
      return;
    }

    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      await this.api.createBoxJob(parsed.data);
      this.notice.set('Job queued for that device. Check Jobs for the result.');
      this.model.update((m) => ({ ...m, confirmed: false }));
      this.workspace.refreshAll();
    } catch (e) {
      this.error.set(formatErrorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }
}
