import { Component, DestroyRef, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { deviceQuerySchema } from '../../core/api/schemas';
import { TranslatePipe } from '../../core/i18n';
import { WorkspaceStore } from '../../core/state/workspace.store';
import { CodeSnippet } from '../../shared/ui/code-snippet/code-snippet';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import {
  API_KEY_HEADER_SNIPPET,
  CLI_REFERENCE_ROWS,
  ENGINE_INSTALL_GUIDES,
  MCP_CLIENT_PATHS,
  QUICK_COMMANDS,
  SERVICE_INSTALL_COMMAND,
  buildGeminiPythonSnippet,
  buildGenericMcpSnippet,
  buildLinuxSystemdSnippet,
  buildMacosLaunchdSnippet,
  buildWindowsTaskSnippet,
} from './connect-snippets';

const POLL_INTERVAL_MS = 10_000;

/**
 * Post-pairing "connect your MCP client" step (design "Onboarding"; spec
 * mcp-client-onboarding). Includes keep-alive configuration for Linux (systemd),
 * macOS (launchd), and Windows (Task Scheduler).
 */
@Component({
  selector: 'app-connect-page',
  imports: [RouterLink, TranslatePipe, CodeSnippet, PageHeader],
  templateUrl: './connect.html',
  styleUrl: './connect.css',
})
export class ConnectPage {
  readonly workspace = inject(WorkspaceStore);
  private readonly destroyRef = inject(DestroyRef);
  private timer: ReturnType<typeof setInterval> | undefined;
  private copiedTimer: ReturnType<typeof setTimeout> | undefined;

  readonly device = input<string>('');
  readonly resourceUrl = location.origin + '/mcp';
  readonly serverOrigin = location.origin;
  readonly copied = signal(false);

  readonly apiKeyHeaderSnippet = API_KEY_HEADER_SNIPPET;
  readonly serviceInstallCommand = SERVICE_INSTALL_COMMAND;
  readonly engineGuides = ENGINE_INSTALL_GUIDES;
  readonly quickCommands = QUICK_COMMANDS;
  readonly cliReferenceRows = CLI_REFERENCE_ROWS;
  readonly mcpClientPaths = MCP_CLIENT_PATHS;

  readonly geminiPythonSnippet = computed(() => buildGeminiPythonSnippet(this.resourceUrl));
  readonly genericMcpSnippet = computed(() => buildGenericMcpSnippet(this.resourceUrl));
  readonly linuxSnippet = computed(() => buildLinuxSystemdSnippet(this.serverOrigin));
  readonly macosSnippet = computed(() => buildMacosLaunchdSnippet(this.serverOrigin));
  readonly windowsSnippet = computed(() => buildWindowsTaskSnippet(this.serverOrigin));

  readonly validatedDeviceId = computed(() => {
    const res = deviceQuerySchema.safeParse(this.device());
    return res.success ? res.data : undefined;
  });

  /** The device this page was linked to, once `WorkspaceStore.devices` loads. */
  readonly boundDevice = computed(() => {
    const id = this.validatedDeviceId();
    if (!id || !this.workspace.devices.hasValue()) return undefined;
    return this.workspace.devices.value().find((d) => d.id === id);
  });

  private readonly boundDeviceOnline = computed(() => this.boundDevice()?.online ?? false);

  constructor() {
    effect(() => {
      if (this.validatedDeviceId() && !this.boundDeviceOnline()) {
        this.timer ??= setInterval(() => this.workspace.devices.reload(), POLL_INTERVAL_MS);
      } else if (this.timer) {
        clearInterval(this.timer);
        this.timer = undefined;
      }
    });
    this.destroyRef.onDestroy(() => {
      if (this.timer) clearInterval(this.timer);
      if (this.copiedTimer) clearTimeout(this.copiedTimer);
    });
  }

  async copyResourceUrl(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.resourceUrl);
      this.copied.set(true);
      if (this.copiedTimer) clearTimeout(this.copiedTimer);
      this.copiedTimer = setTimeout(() => this.copied.set(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  }
}
