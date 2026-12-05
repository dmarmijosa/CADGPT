import { DatePipe } from '@angular/common';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FormField, form, maxLength, required } from '@angular/forms/signals';
import { ApiClient } from '../../core/api/api-client';
import type { ApiKeyCreated, ApiKeyScope } from '../../core/api/models';
import { createApiKeySchema } from '../../core/api/schemas';
import { WorkspaceStore } from '../../core/state/workspace.store';
import { formatErrorMessage } from '../../core/utils/format';
import { ConfirmAction } from '../../shared/ui/confirm-action/confirm-action';
import { MetricItem, MetricStrip } from '../../shared/ui/metric-strip/metric-strip';
import { PageHeader } from '../../shared/ui/page-header/page-header';

/**
 * Guarded API key management page. Lists every key this owner has minted
 * (`WorkspaceStore.apiKeys` — redacted, never the hash or full secret),
 * lets them mint a new one, and reveals the full secret exactly once right
 * after creation (never persisted client-side).
 */
@Component({
  selector: 'app-keys-page',
  imports: [FormField, DatePipe, PageHeader, MetricStrip, ConfirmAction],
  templateUrl: './keys.html',
})
export class KeysPage {
  readonly workspace = inject(WorkspaceStore);
  private readonly api = inject(ApiClient);
  private readonly destroyRef = inject(DestroyRef);
  private copiedTimer: ReturnType<typeof setTimeout> | undefined;

  readonly mcpUrl = location.origin + '/mcp';

  readonly busy = signal(false);
  readonly error = signal('');
  readonly model = signal({ name: '' });
  readonly fields = form(this.model, (p) => {
    required(p.name);
    maxLength(p.name, 60);
  });
  readonly scope = signal<'read' | 'read_write'>('read_write');

  readonly createdKey = signal<ApiKeyCreated | null>(null);
  readonly copied = signal(false);

  readonly confirmingRevoke = signal<string | null>(null);
  readonly revoking = signal(false);
  readonly revokeError = signal('');

  readonly metrics = computed<MetricItem[]>(() => {
    if (!this.workspace.apiKeys.hasValue()) return [];
    const keys = this.workspace.apiKeys.value();
    const active = keys.filter((k) => !k.revoked).length;
    const revoked = keys.length - active;
    return [
      { label: 'Active keys', value: active, tone: active > 0 ? 'positive' : 'default' },
      { label: 'Revoked', value: revoked },
    ];
  });

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.copiedTimer) clearTimeout(this.copiedTimer);
    });
  }

  errorMessage(error: unknown): string {
    return formatErrorMessage(error);
  }

  scopeLabel(scopes: ApiKeyScope[]): string {
    return scopes.includes('cad:write') ? 'Read + write' : 'Read only';
  }

  setScope(value: string): void {
    this.scope.set(value === 'read' ? 'read' : 'read_write');
  }

  async createKey(): Promise<void> {
    const scopes: ApiKeyScope[] =
      this.scope() === 'read' ? ['cad:read'] : ['cad:read', 'cad:write'];
    const parsed = createApiKeySchema.safeParse({ name: this.model().name, scopes });
    if (!parsed.success) {
      this.error.set(parsed.error.issues[0]?.message ?? 'Invalid key settings.');
      return;
    }

    this.busy.set(true);
    this.error.set('');
    try {
      const created = await this.api.createApiKey(parsed.data.name, parsed.data.scopes);
      this.createdKey.set(created);
      this.model.set({ name: '' });
      this.scope.set('read_write');
    } catch (e) {
      this.error.set(formatErrorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }

  async copyKey(): Promise<void> {
    const created = this.createdKey();
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.key);
      this.copied.set(true);
      if (this.copiedTimer) clearTimeout(this.copiedTimer);
      this.copiedTimer = setTimeout(() => this.copied.set(false), 2000);
    } catch {
      // Clipboard API unavailable — key remains visible and selectable on page.
    }
  }

  dismissCreatedKey(): void {
    this.createdKey.set(null);
    this.workspace.apiKeys.reload();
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
      await this.api.revokeApiKey(id);
      this.confirmingRevoke.set(null);
      this.workspace.apiKeys.reload();
    } catch (e) {
      this.revokeError.set(formatErrorMessage(e));
    } finally {
      this.revoking.set(false);
    }
  }
}
