/**
 * Pure snippet builders and structured reference data for the Connect onboarding page.
 * Keeping template strings and catalog metadata out of `ConnectPage` preserves clean
 * separation between presentation/state and static onboarding content.
 */

export interface EngineInstallGuide {
  readonly id: 'freecad' | 'blender';
  readonly testId: string;
  readonly installLinkTestId: string;
  readonly downloadUrl: string;
  readonly badgeKey: string;
  readonly titleKey: string;
  readonly descKey: string;
  readonly installBtnKey: string;
  readonly packages: readonly {
    readonly labelKey: string;
    readonly command: string;
    readonly ariaSuffix: string;
  }[];
}

export interface QuickCommandItem {
  readonly testId: string;
  readonly command: string;
  readonly descKey: string;
}

export interface CliCommandRow {
  readonly syntax: string;
  readonly descKey: string;
}

export interface McpClientPathRow {
  readonly client: string;
  readonly paths: readonly { readonly code: string; readonly suffix?: string }[];
}

export const SERVICE_INSTALL_COMMAND = 'cadengine service install';
export const API_KEY_HEADER_SNIPPET = 'Authorization: Bearer <your_api_key>';

export const ENGINE_INSTALL_GUIDES: readonly EngineInstallGuide[] = [
  {
    id: 'freecad',
    testId: 'engine-freecad',
    installLinkTestId: 'freecad-install-link',
    downloadUrl: 'https://www.freecad.org/downloads.php',
    badgeKey: 'connect.engine_freecad_badge',
    titleKey: 'connect.engine_freecad_title',
    descKey: 'connect.engine_freecad_desc',
    installBtnKey: 'connect.engine_freecad_install_btn',
    packages: [
      {
        labelKey: 'connect.engine_pkg_windows',
        command: 'winget install FreeCAD.FreeCAD',
        ariaSuffix: ' FreeCAD winget',
      },
      {
        labelKey: 'connect.engine_pkg_macos',
        command: 'brew install --cask freecad',
        ariaSuffix: ' FreeCAD brew',
      },
      {
        labelKey: 'connect.engine_pkg_linux',
        command: 'sudo apt install freecad',
        ariaSuffix: ' FreeCAD apt',
      },
    ],
  },
  {
    id: 'blender',
    testId: 'engine-blender',
    installLinkTestId: 'blender-install-link',
    downloadUrl: 'https://www.blender.org/download/',
    badgeKey: 'connect.engine_blender_badge',
    titleKey: 'connect.engine_blender_title',
    descKey: 'connect.engine_blender_desc',
    installBtnKey: 'connect.engine_blender_install_btn',
    packages: [
      {
        labelKey: 'connect.engine_pkg_windows',
        command: 'winget install BlenderFoundation.Blender',
        ariaSuffix: ' Blender winget',
      },
      {
        labelKey: 'connect.engine_pkg_macos',
        command: 'brew install --cask blender',
        ariaSuffix: ' Blender brew',
      },
      {
        labelKey: 'connect.engine_pkg_linux',
        command: 'sudo apt install blender',
        ariaSuffix: ' Blender apt',
      },
    ],
  },
];

export const QUICK_COMMANDS: readonly QuickCommandItem[] = [
  { testId: 'quick-cmd-gui', command: 'cadengine gui', descKey: 'connect.quick_cmd_gui_desc' },
  { testId: 'quick-cmd-pair', command: 'cadengine pair', descKey: 'connect.quick_cmd_pair_desc' },
  {
    testId: 'quick-cmd-status',
    command: 'cadengine status',
    descKey: 'connect.quick_cmd_status_desc',
  },
  {
    testId: 'quick-cmd-doctor',
    command: 'cadengine doctor',
    descKey: 'connect.quick_cmd_doctor_desc',
  },
];

export const CLI_REFERENCE_ROWS: readonly CliCommandRow[] = [
  { syntax: 'cadengine pair', descKey: 'connect.cli_cmd_pair' },
  { syntax: 'cadengine service [action]', descKey: 'connect.cli_cmd_service' },
  { syntax: 'cadengine status [--json]', descKey: 'connect.cli_cmd_status' },
  { syntax: 'cadengine doctor [--fix]', descKey: 'connect.cli_cmd_doctor' },
  { syntax: 'cadengine test [--cad ...]', descKey: 'connect.cli_cmd_test' },
  { syntax: 'cadengine gui [--tray-only]', descKey: 'connect.cli_cmd_gui' },
  { syntax: 'cadengine logs [-f]', descKey: 'connect.cli_cmd_logs' },
  { syntax: 'cadengine unpair [--force]', descKey: 'connect.cli_cmd_unpair' },
  { syntax: 'cadengine version [--check]', descKey: 'connect.cli_cmd_version' },
];

export const MCP_CLIENT_PATHS: readonly McpClientPathRow[] = [
  { client: 'Cursor', paths: [{ code: '.cursor/mcp.json' }] },
  { client: 'Windsurf', paths: [{ code: '~/.codeium/windsurf/mcp_config.json' }] },
  {
    client: 'Claude Desktop',
    paths: [
      {
        code: '~/Library/Application Support/Claude/claude_desktop_config.json',
        suffix: ' (macOS)',
      },
      { code: '%APPDATA%\\Claude\\claude_desktop_config.json', suffix: ' (Windows)' },
    ],
  },
  { client: 'Antigravity / Gemini CLI', paths: [{ code: '~/.gemini/antigravity-cli/mcp/' }] },
];

export function buildGeminiPythonSnippet(resourceUrl: string): string {
  return `# Google Gemini 2.5 / 1.5 with CAD Engine MCP Integration
import os
from google import genai
from google.genai import types

client = genai.Client()
CAD_API_KEY = os.environ.get("CADENGINE_API_KEY", "cad_sk_your_api_key_here")
CAD_ENDPOINT = "${resourceUrl}"

# Register CAD Engine operations as Gemini function declarations
response = client.models.generate_content(
    model="gemini-2.5-flash",
    contents="Model a mechanical mounting plate 100x50x10mm with 4 M5 corner holes in FreeCAD",
    config=types.GenerateContentConfig(
        tools=[...],  # Auto-mapped from CAD Engine tool schema
    ),
)
print(response.text)`;
}

export function buildGenericMcpSnippet(resourceUrl: string): string {
  return `{
  "mcpServers": {
    "cadengine": {
      "url": "${resourceUrl}",
      "headers": {
        "Authorization": "Bearer YOUR_API_KEY"
      }
    }
  }
}`;
}

export function buildLinuxSystemdSnippet(serverOrigin: string): string {
  return `sudo tee /etc/systemd/system/cadengine.service >/dev/null <<'EOF'
[Unit]
Description=CAD Engine Background Agent
After=network-online.target
Wants=network-online.target

[Service]
User=youruser
ExecStart=/usr/local/bin/cadengine --server ${serverOrigin}
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now cadengine`;
}

export function buildMacosLaunchdSnippet(serverOrigin: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.cadengine.agent</string>
  <key>ProgramArguments</key>
  <array>
    <string>/Applications/CAD Engine.app/Contents/MacOS/cadengine</string>
    <string>--server</string>
    <string>${serverOrigin}</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>/tmp/cadengine.log</string>
  <key>StandardErrorPath</key><string>/tmp/cadengine.log</string>
</dict>
</plist>`;
}

export function buildWindowsTaskSnippet(serverOrigin: string): string {
  return `$exe = "C:\\Program Files\\CAD Engine\\cadengine.exe"
$action  = New-ScheduledTaskAction -Execute $exe -Argument "--server ${serverOrigin}"
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "YOURUSER"
$settings = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable
Register-ScheduledTask -TaskName "CAD Engine" -Action $action -Trigger $trigger -Settings $settings -RunLevel Limited -User "YOURUSER"
Start-ScheduledTask -TaskName "CAD Engine"`;
}
