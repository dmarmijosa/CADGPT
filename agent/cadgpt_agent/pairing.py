"""Device pairing and unpairing workflows shared by CLI commands and foreground daemon."""
from __future__ import annotations

from pathlib import Path
import platform
import sys
import time
from typing import Any, Callable
import webbrowser

from .config import (
    delete_credential,
    load_config,
    lookup_credential,
    save_config,
    save_credential,
)


def open_connect_step(
    server: str,
    device_id: str,
    headless: bool,
    open_browser_fn: Callable[[str], Any] = webbrowser.open,
) -> str:
    """Guide the user to the post-pairing MCP client onboarding URL.

    The URL carries only the device UUID -- never the device secret/credential --
    so it is always safe to print or open in a browser.
    """
    url = server + "/connect?device=" + device_id
    print("Next: connect your MCP client at " + url, flush=True)
    if not headless:
        open_browser_fn(url)
    return url


def _maybe_show_macos_pairing_dialog(server: str, user_code: str) -> None:
    """Show a native macOS dialog when running as a frozen app bundle."""
    if platform.system() != "Darwin" or not getattr(sys, "frozen", False):
        return
    try:
        import tkinter as tk
        from tkinter.messagebox import showinfo

        window = tk.Tk()
        window.withdraw()
        showinfo(
            "Link this CAD computer",
            f"Open {server}/pair\n\nPairing code: {user_code}\n\n"
            "Enter this code in the dashboard, then click OK here.",
        )
        window.destroy()
    except Exception:
        pass


def execute_pairing_flow(
    root: Path,
    server: str,
    config: dict[str, Any],
    cads: list[dict[str, Any]],
    *,
    use_file: bool,
    headless: bool,
    request_fn: Callable[..., Any],
    open_connect_fn: Callable[[str, str, bool], str],
    sleep_fn: Callable[[float], None] = time.sleep,
    open_browser_fn: Callable[[str], Any] = webbrowser.open,
    max_polls: int = 120,
    poll_interval: float = 5.0,
) -> str | None:
    """Run the device pairing handshake, persisting deviceId and credential on success.

    Returns the paired bearer credential on success, or None if pairing expired.
    """
    pair = request_fn(
        server,
        "/api/pairings",
        {"name": platform.node()[:80] or "CAD computer", "cads": cads},
    )
    print(f"Open {server}/pair")
    print(f"Confirm this pairing code: {pair['userCode']}", flush=True)

    if not headless:
        open_browser_fn(server + "/pair")
        _maybe_show_macos_pairing_dialog(server, pair["userCode"])

    for _ in range(max_polls):
        sleep_fn(poll_interval)
        state = request_fn(
            server,
            "/api/pairings/poll",
            {"deviceSecret": pair["deviceSecret"]},
        )
        if not state["pending"]:
            credential = str(state["credential"])
            device_id = str(state["deviceId"])
            config["deviceId"] = device_id
            save_config(root, config)
            save_credential(root, server, credential, use_file=use_file)
            open_connect_fn(server, device_id, headless)
            return credential

    return None


def execute_unpair_flow(
    root: Path,
    server_override: str | None,
    request_fn: Callable[..., Any],
) -> int:
    """Revoke device on server (best-effort) and unconditionally wipe local credentials."""
    config = load_config(root)
    server = server_override or config.get("server")
    lookup = lookup_credential(root, server)

    if server and lookup.credential:
        try:
            request_fn(server, "/api/agent/unpair", {}, credential=lookup.credential)
            print("Device successfully revoked on server.")
        except Exception as exc:
            print(f"Warning: Server unpair request failed: {exc}", file=sys.stderr)

    delete_credential(root, server)

    if "deviceId" in config:
        del config["deviceId"]
        try:
            save_config(root, config)
        except Exception:
            pass

    print("Local device credentials and configuration wiped.")
    return 0
