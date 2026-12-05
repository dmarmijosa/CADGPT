"""Enterprise CLI entry point and foreground agent daemon lifecycle.

Delegates configuration, HTTP transport, pairing, logging, diagnostics, and
self-updating to focused submodules while keeping a clean CLI surface.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import sys
import time
from typing import Any
import urllib.error
import webbrowser

import keyring
from platformdirs import user_data_dir

from .config import (
    DEFAULT_SERVER,
    SERVICE,
    delete_credential,
    load_config,
    load_file_credential_strict,
    lookup_credential,
    require_credential_backend,
    save_config,
)
from .diagnostics import (
    build_status_report,
    format_status_report,
    provision_headless_freecad as _provision_headless_freecad,
    run_doctor_checks as _run_doctor_checks,
    run_smoke_tests,
)
from .discovery import discover
from .executor import execute
from .http_client import MAX_RESPONSE_BYTES as MAX_RESPONSE, post_json, server_url
from .logging_utils import get_log_path, setup_logging, tail_file
from .pairing import (
    execute_pairing_flow,
    execute_unpair_flow,
    open_connect_step as _open_connect_step,
)
from .service import (
    get_agent_executable,
    get_service_status,
    install_service,
    restart_service,
    start_service,
    stop_service,
    uninstall_service,
)
from .updater import (
    GITHUB_RELEASES_URL,
    VERSION,
    check_latest_release,
    parse_semver,
    perform_update,
)
from .upload import upload_mesh


def open_connect_step(server: str, device_id: str, headless: bool) -> str:
    """After pairing completes, guide the user to the post-pairing connect step."""
    return _open_connect_step(
        server, device_id, headless, open_browser_fn=webbrowser.open
    )


def request(
    server: str,
    route: str,
    payload: dict[str, Any],
    credential: str | None = None,
) -> Any:
    """POST JSON payload to the CAD Engine server without following redirects."""
    return post_json(server, route, payload, credential=credential)


def _note_preview_unavailable(result: str, exc: Exception) -> str:
    """Append a preview-unavailable note without flipping a successful job to ok=False."""
    note = "preview unavailable (upload failed: " + type(exc).__name__ + ")"
    try:
        payload = json.loads(result)
    except (TypeError, ValueError):
        payload = None
    if isinstance(payload, dict) and "message" in payload:
        payload["message"] = payload["message"] + " " + note
        return json.dumps(payload)
    return result + " " + note


def run_job(
    job: dict[str, Any],
    cads: list[dict[str, Any]],
    root: Path,
    server: str,
    credential: str,
    upload: Any = upload_mesh,
    allowed_roots: list[str] | None = None,
) -> tuple[bool, str]:
    """Execute one job, then upload its STL preview (if produced) before returning."""
    try:
        if allowed_roots is not None:
            result = execute(job, cads, root, allowed_roots=allowed_roots)
        else:
            result = execute(job, cads, root)
    except Exception as exc:
        return False, str(exc)[:4000]
    preview = root / "jobs" / job["id"] / "preview.stl"
    if preview.is_file():
        try:
            upload(server, job["id"], credential, preview)
        except Exception as exc:
            print("Preview upload failed: " + type(exc).__name__, flush=True)
            result = _note_preview_unavailable(result, exc)
    return True, result


def _data_root() -> Path:
    return Path(user_data_dir(SERVICE, appauthor=False))


def _resolve_server_and_save_config(
    args: Any,
    root: Path,
) -> tuple[dict[str, Any], str, str | None, str | None]:
    """Load config, merge CLI overrides, validate server origin, and persist config."""
    root.mkdir(parents=True, mode=0o700, exist_ok=True)
    config = load_config(root)
    raw_server = getattr(args, "server", None) or config.get("server") or DEFAULT_SERVER
    server = server_url(raw_server)
    manual = getattr(args, "cad_path", None) or config.get("cadPath")
    blender_manual = getattr(args, "blender_path", None) or config.get("blenderPath")
    config["server"] = server
    if manual:
        config["cadPath"] = manual
    if blender_manual:
        config["blenderPath"] = blender_manual
    save_config(root, config)
    return config, server, manual, blender_manual


# ---------------------------------------------------------------------------
# Subcommand Handlers
# ---------------------------------------------------------------------------


def cmd_version(args: Any) -> int:
    """Handle version subcommand and --check flag."""
    print(f"cadengine v{VERSION}")
    if getattr(args, "check", False):
        latest = check_latest_release(timeout=2.5)
        if latest and parse_semver(latest) > parse_semver(VERSION):
            print(
                f"An update is available: v{latest} (current: v{VERSION}). Run"
                " 'cadengine update' to upgrade."
            )
    return 0


def cmd_status(args: Any) -> int:
    """Handle status subcommand, supporting human-readable and --json output."""
    root = _data_root()
    cfg = load_config(root)
    server = getattr(args, "server", None) or cfg.get("server")
    cad_path = getattr(args, "cad_path", None) or cfg.get("cadPath")
    blender_path = getattr(args, "blender_path", None) or cfg.get("blenderPath")
    cads = discover(
        cad_path,
        enable_autocad=getattr(args, "enable_autocad", False),
        blender_path=blender_path,
        enable_solidworks=getattr(args, "enable_solidworks", False),
    )
    service_info = get_service_status()
    report, healthy = build_status_report(
        root,
        cfg,
        server=server,
        cads=cads,
        service_info=service_info,
    )
    if getattr(args, "json", False):
        print(json.dumps(report, indent=2))
    else:
        print(format_status_report(report))
    return 0 if healthy else 1


def cmd_pair(args: Any) -> int:
    """Handle interactive or headless pairing flow."""
    root = _data_root()
    config, server, manual, blender_manual = _resolve_server_and_save_config(args, root)
    cads = discover(
        manual,
        enable_autocad=getattr(args, "enable_autocad", False),
        blender_path=blender_manual,
        enable_solidworks=getattr(args, "enable_solidworks", False),
    )
    delete_credential(root, server)
    use_file = require_credential_backend(
        server, allow_file_credentials=getattr(args, "allow_file_credentials", False)
    )
    credential = execute_pairing_flow(
        root,
        server,
        config,
        cads,
        use_file=use_file,
        headless=getattr(args, "headless", False),
        request_fn=request,
        open_connect_fn=open_connect_step,
        sleep_fn=time.sleep,
        open_browser_fn=webbrowser.open,
    )
    if not credential:
        print("Pairing expired. Try again.", file=sys.stderr)
        return 1
    print("Pairing successful!")
    return 0


def cmd_unpair(args: Any) -> int:
    """Handle unpair subcommand: POST /api/agent/unpair, then unconditional wipe."""
    return execute_unpair_flow(
        _data_root(),
        server_override=getattr(args, "server", None),
        request_fn=request,
    )


def cmd_service(args: Any) -> int:
    """Handle service management commands (install, start, stop, status, uninstall)."""
    action = getattr(args, "action", None)
    if action == "install":
        exe = getattr(args, "exe", None)
        extra: list[str] = []
        if getattr(args, "allow_file_credentials", False):
            extra.append("--allow-file-credentials")
        else:
            cred_file = _data_root() / "credential.json"
            if cred_file.is_file():
                try:
                    keyring.get_password(SERVICE, "test")
                except Exception:
                    extra.append("--allow-file-credentials")
        kwargs: dict[str, Any] = {"exe_path": exe}
        if extra:
            kwargs["extra_args"] = extra
        install_service(**kwargs)
        print("Service installed successfully.")
    elif action == "start":
        start_service()
        print("Service started.")
    elif action == "stop":
        stop_service()
        print("Service stopped.")
    elif action == "status":
        status = get_service_status()
        if getattr(args, "json", False):
            print(json.dumps(status, indent=2))
        else:
            print(f"Service: {status['name']}")
            print(f"Installed: {status['installed']}")
            print(f"Active: {status['active']}")
            print(f"Status: {status['status']}")
    elif action == "uninstall":
        uninstall_service()
        print("Service uninstalled.")
    else:
        print(f"Unknown service action: {action}", file=sys.stderr)
        return 1
    return 0


def cmd_logs(args: Any) -> int:
    """Handle logs inspection with line count and follow support."""
    log_file = get_log_path(_data_root())
    if not log_file.is_file():
        print(f"Log file not found at {log_file}")
        return 0
    tail_file(
        log_file,
        n=getattr(args, "lines", 50),
        follow=getattr(args, "follow", False),
    )
    return 0


def cmd_test(args: Any) -> int:
    """Handle offline smoke test against discovered CAD binaries."""
    cfg = load_config(_data_root())
    return run_smoke_tests(
        cfg,
        target_cad=getattr(args, "cad", None),
        discover_fn=discover,
        execute_fn=execute,
    )


def provision_headless_freecad() -> None:
    """Auto-provision headless FreeCAD via conda/mamba/micromamba or OS package manager."""
    _provision_headless_freecad(home_dir=Path.home())


def run_doctor_checks(
    args: Any,
    root: Path,
    config_file: Path,
    cfg: dict[str, Any],
) -> tuple[dict[str, bool], list[dict[str, Any]]]:
    """Run all doctor diagnostic checks."""
    return _run_doctor_checks(
        args,
        root,
        config_file,
        cfg,
        discover_fn=discover,
        service_status_fn=get_service_status,
    )


def cmd_doctor(args: Any) -> int:
    """Handle doctor diagnostic roadmap with --fix auto-remediation."""
    root = _data_root()
    config_file = root / "config.json"
    cfg = load_config(root)

    print("=== CAD Engine Doctor Diagnostics ===")
    results, _ = run_doctor_checks(args, root, config_file, cfg)

    if not results["cad"]:
        fix = getattr(args, "fix", False)
        if not fix and sys.stdin.isatty():
            try:
                choice = input("Auto-provision headless FreeCAD? [y/N]: ").strip().lower()
                fix = choice in ("y", "yes")
            except Exception:
                fix = False
        if fix:
            print("\nAuto-provisioning headless FreeCAD...")
            try:
                provision_headless_freecad()
                print("Re-running doctor checks after provisioning...")
                results, _ = run_doctor_checks(args, root, config_file, cfg)
            except Exception as exc:
                print(f"[FAIL] Auto-provisioning failed: {exc}", file=sys.stderr)

    if all(results.values()):
        print("\nAll doctor checks passed!")
        return 0
    print("\nSome doctor checks failed. See diagnostics above.")
    return 1


def cmd_update(args: Any) -> int:
    """Handle update subcommand: check GitHub release, verify SHA256, atomic replace, restart."""
    return perform_update(
        current_version=VERSION,
        get_executable_fn=get_agent_executable,
        restart_service_fn=restart_service,
    )


def cmd_gui(args: Any) -> int:
    """Handle gui subcommand: launch 4-step wizard if needed, then run system tray daemon."""
    from .gui import (
        PYSTRAY_AVAILABLE,
        TK_AVAILABLE,
        OnboardingController,
        OnboardingWizard,
        SystemTrayDaemon,
    )

    root = _data_root()
    config_file = root / "config.json"
    cfg = load_config(root)
    server = getattr(args, "server", None) or cfg.get("server")
    has_cred = lookup_credential(root, server).found
    tray_only = getattr(args, "tray_only", False)

    if not has_cred and not tray_only:
        if not TK_AVAILABLE:
            print(
                "Error: Graphical interface (tkinter) is not available in this environment.",
                file=sys.stderr,
            )
            return 1
        controller = OnboardingController(config_path=config_file)
        wizard = OnboardingWizard(controller=controller)
        wizard.run()

    if PYSTRAY_AVAILABLE:
        daemon = SystemTrayDaemon(server=server, config_path=config_file)
        daemon.run()
    return 0


# ---------------------------------------------------------------------------
# Default Foreground Polling Loop
# ---------------------------------------------------------------------------


def _load_or_reset_foreground_credential(
    args: Any,
    root: Path,
    server: str,
) -> tuple[str | None, bool]:
    """Load existing credential (or clear it if `--pair`) and determine storage mode."""
    re_pair = getattr(args, "pair", False)
    allow_file = getattr(args, "allow_file_credentials", False)
    try:
        if re_pair:
            try:
                keyring.delete_password(SERVICE, server)
            except keyring.errors.PasswordDeleteError:
                pass
            return None, False
        return keyring.get_password(SERVICE, server), False
    except keyring.errors.KeyringError:
        if not allow_file:
            raise RuntimeError(
                "OS keyring unavailable. Configure a keyring, or explicitly"
                " use --allow-file-credentials on a trusted single-user host."
            )
        if os.name == "nt":
            raise RuntimeError(
                "File credential fallback is disabled on Windows; configure"
                " Windows Credential Manager."
            )
        if re_pair:
            return None, True
        return load_file_credential_strict(root, server), True


def run_foreground_loop(args: Any) -> int:
    """Foreground daemon loop connecting to server, pairing if needed, and polling jobs."""
    root = _data_root()
    root.mkdir(parents=True, mode=0o700, exist_ok=True)
    setup_logging(root)
    config, server, manual, blender_manual = _resolve_server_and_save_config(args, root)
    cads = discover(
        manual,
        enable_autocad=getattr(args, "enable_autocad", False),
        blender_path=blender_manual,
        enable_solidworks=getattr(args, "enable_solidworks", False),
    )

    credential, use_file = _load_or_reset_foreground_credential(args, root, server)
    if not credential:
        credential = execute_pairing_flow(
            root,
            server,
            config,
            cads,
            use_file=use_file,
            headless=getattr(args, "headless", False),
            request_fn=request,
            open_connect_fn=open_connect_step,
            sleep_fn=time.sleep,
            open_browser_fn=webbrowser.open,
        )
        if not credential:
            raise RuntimeError("Pairing expired. Restart the agent to try again.")

    (root / "jobs").mkdir(mode=0o700, exist_ok=True)
    print("Connected. Keep this agent running. Press Ctrl+C to stop.", flush=True)
    while True:
        try:
            state = request(server, "/api/agent/poll", {"cads": cads}, credential)
            allowed_roots: list[str] = state.get("allowedRoots", [])
            if state["job"]:
                ok, result = run_job(
                    state["job"],
                    cads,
                    root,
                    server,
                    credential,
                    allowed_roots=allowed_roots,
                )
                request(
                    server,
                    "/api/agent/results/" + state["job"]["id"],
                    {"ok": ok, "result": result[:16000]},
                    credential,
                )
        except urllib.error.HTTPError as exc:
            if exc.code in (401, 403):
                raise RuntimeError(
                    "Device access revoked or invalid. Stop and re-pair explicitly."
                ) from exc
            print(
                "Server unavailable. No local operation will be replayed.",
                flush=True,
            )
        except (urllib.error.URLError, TimeoutError):
            print(
                "Connection lost. Waiting to reconnect; jobs are not replayed.",
                flush=True,
            )
        time.sleep(5)


# ---------------------------------------------------------------------------
# CLI Argument Parser & Entry Point
# ---------------------------------------------------------------------------


def create_parser() -> argparse.ArgumentParser:
    """Create and return the top-level CLI argument parser with subparsers."""
    parent_parser = argparse.ArgumentParser(add_help=False)
    parent_parser.add_argument("--server", default=argparse.SUPPRESS, help="CAD Engine HTTPS server origin")
    parent_parser.add_argument("--cad-path", default=argparse.SUPPRESS, help="Manual FreeCADCmd or AutoCAD executable path")
    parent_parser.add_argument("--blender-path", default=argparse.SUPPRESS, help="Manual Blender executable path")
    parent_parser.add_argument(
        "--enable-autocad",
        action="store_true",
        default=argparse.SUPPRESS,
        help="Opt in to running full AutoCAD and Civil 3D via Core Console (accoreconsole.exe)",
    )
    parent_parser.add_argument(
        "--enable-solidworks",
        action="store_true",
        default=argparse.SUPPRESS,
        help="Opt in to running SOLIDWORKS through its COM API (Windows only)",
    )

    parser = argparse.ArgumentParser(
        prog="cadengine",
        parents=[parent_parser],
        description="Connect this CAD computer to your CAD Engine server.",
    )
    parser.add_argument("--version", action="store_true", help="Show cadengine version")
    parser.add_argument("--headless", action="store_true", help="Print pairing URL instead of opening a browser")
    parser.add_argument(
        "--allow-file-credentials",
        action="store_true",
        help="Explicitly allow owner-only file storage when no OS keyring exists",
    )
    parser.add_argument("--pair", action="store_true", help="Discard saved credential and pair again")

    subparsers = parser.add_subparsers(dest="subcommand")

    p_status = subparsers.add_parser(
        "status",
        parents=[parent_parser],
        help="Inspect local environment, server reachability, credentials, CADs, and service",
    )
    p_status.add_argument("--json", action="store_true", help="Emit raw JSON")

    p_version = subparsers.add_parser("version", help="Show version and check for updates")
    p_version.add_argument("--check", action="store_true", help="Check GitHub Releases for newer version")

    p_pair = subparsers.add_parser("pair", parents=[parent_parser], help="Pair this workstation with the server")
    p_pair.add_argument("--headless", action="store_true", help="Headless pairing flow")
    p_pair.add_argument("--allow-file-credentials", action="store_true", help="Allow fallback file credentials")

    p_unpair = subparsers.add_parser(
        "unpair",
        parents=[parent_parser],
        help="Revoke device on server and purge local credentials",
    )
    p_unpair.add_argument("--force", action="store_true", help="Force unpair locally even if server is offline")

    p_service = subparsers.add_parser("service", help="Manage background daemon service")
    p_service.add_argument(
        "action",
        choices=["install", "start", "stop", "status", "uninstall"],
        help="Service action",
    )
    p_service.add_argument("--exe", default=None, help="Custom executable path for background service")
    p_service.add_argument(
        "--allow-file-credentials",
        action="store_true",
        help="Include --allow-file-credentials in service definition",
    )
    p_service.add_argument("--json", action="store_true", help="Output service status in JSON format")

    p_logs = subparsers.add_parser("logs", help="View or follow agent logs")
    p_logs.add_argument("-n", "--lines", type=int, default=50, help="Number of lines to output")
    p_logs.add_argument("-f", "--follow", action="store_true", help="Follow log entries in real time")

    p_test = subparsers.add_parser("test", help="Run local offline CAD smoke test")
    p_test.add_argument(
        "--cad",
        choices=["freecad", "autocad", "civil3d", "blender", "solidworks"],
        type=str.lower,
        help="Specific CAD/3D engine to test",
    )

    p_doctor = subparsers.add_parser("doctor", parents=[parent_parser], help="Run end-to-end diagnostic roadmap")
    p_doctor.add_argument(
        "--fix",
        action="store_true",
        help="Auto-remediate missing dependencies (e.g. provision headless FreeCAD)",
    )

    subparsers.add_parser("update", help="Update cadengine to latest GitHub release")

    p_gui = subparsers.add_parser("gui", parents=[parent_parser], help="Launch onboarding wizard and system tray")
    p_gui.add_argument(
        "--tray-only",
        action="store_true",
        help="Launch system tray daemon directly without onboarding wizard",
    )

    return parser


_COMMAND_DISPATCH = {
    "status": cmd_status,
    "version": cmd_version,
    "pair": cmd_pair,
    "unpair": cmd_unpair,
    "service": cmd_service,
    "logs": cmd_logs,
    "test": cmd_test,
    "doctor": cmd_doctor,
    "update": cmd_update,
    "gui": cmd_gui,
}


def main(argv: list[str] | None = None) -> int:
    if argv is None:
        argv = sys.argv[1:]

    parser = create_parser()
    args = parser.parse_args(argv)

    if getattr(args, "version", False) and not args.subcommand:
        print(f"cadengine v{VERSION}")
        return 0

    handler = _COMMAND_DISPATCH.get(args.subcommand)
    if handler is not None:
        return handler(args)

    # Subcommand is None: execute backward-compatible foreground loop
    return run_foreground_loop(args)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        pass
