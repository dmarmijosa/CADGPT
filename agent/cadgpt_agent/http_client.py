"""HTTP transport, server origin validation, and health-check helpers.

Enforces HTTPS (except loopback development) and refuses HTTP redirects so
device bearer credentials can never be forwarded to another origin.
"""
from __future__ import annotations

import json
import time
from typing import Any
import urllib.error
import urllib.parse
import urllib.request

MAX_RESPONSE_BYTES = 65536


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """Refuse redirects so device credentials cannot be forwarded to another origin."""

    def redirect_request(self, req: Any, fp: Any, code: int, msg: str, headers: Any, newurl: str) -> None:
        return None


def server_url(value: str) -> str:
    """Validate and normalize a server origin URL (no credentials, path, query, or fragment)."""
    if not isinstance(value, str) or not value.strip():
        raise ValueError("Server URL must be a non-empty string")
    u = urllib.parse.urlsplit(value)
    if (
        u.username
        or u.password
        or u.query
        or u.fragment
        or u.path not in ("", "/")
    ):
        raise ValueError(
            "Use a server origin, without credentials, path, query, or fragment"
        )
    if u.scheme != "https" and not (
        u.scheme == "http" and u.hostname in ("localhost", "127.0.0.1", "::1")
    ):
        raise ValueError("HTTPS is required except for loopback development")
    return value.rstrip("/")


def post_json(
    server: str,
    route: str,
    payload: dict[str, Any],
    credential: str | None = None,
    timeout: float = 20.0,
) -> Any:
    """POST a JSON payload to `<server><route>` without following redirects."""
    headers: dict[str, str] = {"Content-Type": "application/json"}
    if credential:
        headers["Authorization"] = "Bearer " + credential
    req = urllib.request.Request(
        server + route,
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    with urllib.request.build_opener(NoRedirect).open(req, timeout=timeout) as response:
        raw = response.read(MAX_RESPONSE_BYTES + 1)
        if len(raw) > MAX_RESPONSE_BYTES:
            raise ValueError("Server response exceeds limit")
        return json.loads(raw)


def check_server_health(
    server: str | None,
    user_agent: str = "cadengine-status",
    timeout: float = 5.0,
) -> dict[str, Any]:
    """Probe `<server>/api/health` and return structured reachability & latency info."""
    info: dict[str, Any] = {
        "url": server,
        "reachable": False,
        "latencyMs": None,
        "tls": False,
    }
    if not server:
        return info
    try:
        u = urllib.parse.urlsplit(server)
        info["tls"] = u.scheme == "https"
        t0 = time.time()
        req = urllib.request.Request(
            f"{server}/api/health",
            headers={"User-Agent": user_agent},
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            info["latencyMs"] = round((time.time() - t0) * 1000, 2)
            info["reachable"] = resp.status == 200
            try:
                data = json.loads(resp.read().decode("utf-8"))
                if isinstance(data, dict):
                    info["status"] = data.get("status")
            except Exception:
                pass
    except Exception as exc:
        info["error"] = str(exc)
    return info
