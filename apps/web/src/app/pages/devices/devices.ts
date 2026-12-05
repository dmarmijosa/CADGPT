import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiClient } from '../../core/api/api-client';
import { TranslatePipe } from '../../core/i18n';
import { WorkspaceStore } from '../../core/state/workspace.store';
import { formatErrorMessage, relativeTime } from '../../core/utils/format';
import { ConfirmAction } from '../../shared/ui/confirm-action/confirm-action';
import { MetricItem, MetricStrip } from '../../shared/ui/metric-strip/metric-strip';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { AllowedRootsPanel } from './allowed-roots-panel/allowed-roots-panel';

export { relativeTime };

const RELEASES_URL = 'https://github.com/dmarmijosa/CADGPT/releases';

/**
 * Guarded devices list: status, last seen, detected CADs, and revoke — all
 * backed by `WorkspaceStore.devices`. Delegates allowed-folder allowlist
 * management to `AllowedRootsPanel`.
 */
@Component({
  selector: 'app-devices-page',
  imports: [
    DatePipe,
    RouterLink,
    TranslatePipe,
    PageHeader,
    MetricStrip,
    ConfirmAction,
    AllowedRootsPanel,
  ],
  templateUrl: './devices.html',
  styleUrl: './devices.css',
})
export class DevicesPage {
  readonly workspace = inject(WorkspaceStore);
  private readonly api = inject(ApiClient);

  readonly releasesUrl = RELEASES_URL;
  readonly confirmingRevoke = signal<string | null>(null);
  readonly revoking = signal(false);
  readonly revokeError = signal('');

  readonly selectedDeviceId = signal<string | null>(null);

  readonly activeDevice = computed(() => {
    if (!this.workspace.devices.hasValue()) return null;
    const devs = this.workspace.devices.value();
    const sel = this.selectedDeviceId();
    if (sel) {
      const found = devs.find((d) => d.id === sel);
      if (found) return found;
    }
    return devs.find((d) => !d.revoked) ?? null;
  });

  readonly metrics = computed<MetricItem[]>(() => {
    if (!this.workspace.devices.hasValue()) return [];
    const devs = this.workspace.devices.value();
    const onlineCount = devs.filter((d) => d.online && !d.revoked).length;
    const executableCads = devs.reduce(
      (sum, d) => sum + d.cads.filter((c) => c.executable).length,
      0,
    );
    return [
      { label: 'Linked devices', value: devs.length },
      { label: 'Online now', value: onlineCount, tone: onlineCount > 0 ? 'positive' : 'default' },
      { label: 'Executable CADs', value: executableCads, tone: 'accent' },
    ];
  });

  readonly addingRoot = signal(false);
  readonly addRootError = signal('');
  readonly removingRootId = signal<string | null>(null);
  readonly removeRootError = signal('');

  get roots() {
    return this.workspace.roots;
  }

  constructor() {
    effect(() => {
      const dev = this.activeDevice();
      if (dev && this.workspace.selectedDeviceId) {
        this.workspace.selectedDeviceId.set(dev.id);
      }
    });
  }

  relativeLastSeen(lastSeen: number): string {
    return relativeTime(Date.now() - lastSeen);
  }

  errorMessage(error: unknown): string {
    return formatErrorMessage(error);
  }

  selectDevice(id: string): void {
    this.selectedDeviceId.set(id);
    this.workspace.selectedDeviceId?.set(id);
  }

  askRevoke(id: string): void {
    this.revokeError.set('');
    this.confirmingRevoke.set(id);
  }

  cancelRevoke(): void {
    this.confirmingRevoke.set(null);
  }

  async confirmRevoke(id: string): Promise<void> {
    this.revoking.set(true);
    this.revokeError.set('');
    try {
      await this.api.revokeDevice(id);
      this.confirmingRevoke.set(null);
      this.workspace.devices.reload();
    } catch (e) {
      this.revokeError.set(formatErrorMessage(e));
    } finally {
      this.revoking.set(false);
    }
  }

  async addRoot(path: string): Promise<void> {
    const dev = this.activeDevice();
    if (!dev || !path.trim()) return;
    this.addingRoot.set(true);
    this.addRootError.set('');
    try {
      await this.api.addRoot(dev.id, path.trim());
      this.workspace.roots?.reload();
    } catch (e) {
      this.addRootError.set(formatErrorMessage(e));
    } finally {
      this.addingRoot.set(false);
    }
  }

  async removeRoot(rootId: string): Promise<void> {
    this.removingRootId.set(rootId);
    this.removeRootError.set('');
    try {
      await this.api.removeRoot(rootId);
      this.workspace.roots?.reload();
    } catch (e) {
      this.removeRootError.set(formatErrorMessage(e));
    } finally {
      this.removingRootId.set(null);
    }
  }
}
