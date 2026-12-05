import { DatePipe } from '@angular/common';
import { Component, DestroyRef, computed, effect, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '../../core/i18n';
import { WorkspaceStore } from '../../core/state/workspace.store';
import {
  JobResultSummary,
  formatErrorMessage,
  jobResultSummary,
  jobTypeLabel,
  relativeTime,
} from '../../core/utils/format';
import { MetricItem, MetricStrip } from '../../shared/ui/metric-strip/metric-strip';
import { PageHeader } from '../../shared/ui/page-header/page-header';

export { jobResultSummary, jobTypeLabel };
export type { JobResultSummary };

const POLL_INTERVAL_MS = 10_000;

/**
 * Guarded jobs history (design D16, spec dashboard-routing / job-lifecycle).
 * Polls `jobs.reload()` every 10s only while at least one job is `queued`/`running`.
 */
@Component({
  selector: 'app-jobs-page',
  imports: [RouterLink, DatePipe, TranslatePipe, PageHeader, MetricStrip],
  templateUrl: './jobs.html',
})
export class JobsPage {
  readonly workspace = inject(WorkspaceStore);
  private readonly destroyRef = inject(DestroyRef);
  private timer: ReturnType<typeof setInterval> | undefined;

  readonly typeLabel = jobTypeLabel;
  readonly resultSummary = jobResultSummary;

  readonly hasActiveJobs = computed(
    () =>
      this.workspace.jobs.hasValue() &&
      this.workspace.jobs.value().some((j) => j.status === 'queued' || j.status === 'running'),
  );

  readonly metrics = computed<MetricItem[]>(() => {
    if (!this.workspace.jobs.hasValue()) return [];
    const jobs = this.workspace.jobs.value();
    const active = jobs.filter((j) => j.status === 'queued' || j.status === 'running').length;
    const succeeded = jobs.filter((j) => j.status === 'succeeded').length;
    const failed = jobs.filter((j) => j.status === 'failed').length;
    return [
      { label: 'Total jobs', value: jobs.length },
      { label: 'Active', value: active, tone: active > 0 ? 'accent' : 'default' },
      { label: 'Succeeded', value: succeeded, tone: succeeded > 0 ? 'positive' : 'default' },
      { label: 'Failed', value: failed, tone: failed > 0 ? 'danger' : 'default' },
    ];
  });

  constructor() {
    effect(() => {
      if (this.hasActiveJobs()) {
        this.timer ??= setInterval(() => this.workspace.jobs.reload(), POLL_INTERVAL_MS);
      } else if (this.timer) {
        clearInterval(this.timer);
        this.timer = undefined;
      }
    });
    this.destroyRef.onDestroy(() => {
      if (this.timer) clearInterval(this.timer);
    });
  }

  errorMessage(error: unknown): string {
    return formatErrorMessage(error);
  }

  relativeCreated(created: number): string {
    return relativeTime(Date.now() - created);
  }

  deviceName(deviceId: string): string {
    const devices = this.workspace.devices;
    const match = devices.hasValue() ? devices.value().find((d) => d.id === deviceId) : undefined;
    return match?.name ?? deviceId.slice(0, 8);
  }

  designLabel(documentId: string): string {
    const designs = this.workspace.designs;
    const match = designs.hasValue() ? designs.value().find((d) => d.id === documentId) : undefined;
    return match?.name ?? documentId.slice(0, 8);
  }
}
