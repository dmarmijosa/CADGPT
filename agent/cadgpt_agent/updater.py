"""SemVer parsing, GitHub Releases lookup, and SHA-256 verified self-update."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import platform
import sys
import tempfile
from typing import Any, Callable
import urllib.request

VERSION = "0.2.0-alpha.3"
GITHUB_RELEASES_URL = "https://api.github.com/repos/dmarmijosa/CADGPT/releases"


def parse_semver(version_str: str) -> tuple[int, int, int, int, tuple[tuple[int, int | str], ...]]:
    """Parse a SemVer string into a comparable tuple supporting prereleases."""
    cleaned = version_str.lstrip("v").strip()
    if "-" in cleaned:
        base, prerelease = cleaned.split("-", 1)
    else:
        base, prerelease = cleaned, None

    parts: list[int] = []
    for part in base.split("."):
        try:
            parts.append(int(part))
        except ValueError:
            parts.append(0)
    while len(parts) < 3:
        parts.append(0)

    major, minor, patch = parts[:3]
    if prerelease is None:
        return (major, minor, patch, 1, ())

    pre_tokens: list[tuple[int, int | str]] = []
    for token in prerelease.split("."):
        if token.isdigit():
            pre_tokens.append((0, int(token)))
        else:
            pre_tokens.append((1, token))
    return (major, minor, patch, 0, tuple(pre_tokens))


def _extract_first_published_release(data: Any) -> dict[str, Any] | None:
    """Return the first non-draft release object from a GitHub API response."""
    if isinstance(data, list):
        for rel in data:
            if isinstance(rel, dict) and not rel.get("draft", False):
                return rel
        return None
    if isinstance(data, dict):
        return None if data.get("draft", False) else data
    return None


def check_latest_release(timeout: float = 2.5) -> str | None:
    """Fetch the latest non-draft release tag from GitHub Releases API."""
    try:
        req = urllib.request.Request(
            GITHUB_RELEASES_URL,
            headers={
                "User-Agent": "cadengine",
                "Accept": "application/vnd.github.v3+json",
            },
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        release = _extract_first_published_release(data)
        if not release:
            return None
        tag = str(release.get("tag_name", "")).lstrip("v").strip()
        return tag if tag else None
    except Exception:
        return None


def select_platform_asset(
    assets: list[dict[str, Any]],
    system_name: str | None = None,
) -> dict[str, Any] | None:
    """Select the release binary asset matching the current operating system."""
    sys_name = (system_name or platform.system()).lower()
    for asset in assets:
        name = str(asset.get("name", "")).lower()
        if name == "sha256sums.txt":
            continue
        if sys_name == "windows" and ("windows" in name or "win64" in name or name.endswith(".exe")):
            return asset
        if sys_name == "darwin" and ("darwin" in name or "macos" in name or "osx" in name):
            return asset
        if sys_name == "linux" and "linux" in name:
            return asset

    non_sums = [a for a in assets if a.get("name") != "SHA256SUMS.txt"]
    return non_sums[0] if non_sums else None


def extract_expected_sha256(sums_text: str, asset_name: str) -> str | None:
    """Parse a SHA256SUMS.txt file and return the expected hex digest for `asset_name`."""
    for line in sums_text.splitlines():
        parts = line.strip().split()
        if len(parts) >= 2 and (parts[1] == asset_name or parts[1] == f"*{asset_name}"):
            return parts[0]
    return None


def perform_update(
    current_version: str,
    get_executable_fn: Callable[[], str],
    restart_service_fn: Callable[[], Any],
) -> int:
    """Check GitHub Releases, verify SHA-256, atomically replace binary, and restart service."""
    print("Checking for updates on GitHub Releases...")
    try:
        req = urllib.request.Request(
            GITHUB_RELEASES_URL,
            headers={
                "User-Agent": "cadengine-updater",
                "Accept": "application/vnd.github.v3+json",
            },
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except Exception as exc:
        print(f"Failed to check for updates: {exc}", file=sys.stderr)
        return 1

    if not isinstance(data, (list, dict)):
        print("Invalid release data received.", file=sys.stderr)
        return 1

    release = _extract_first_published_release(data)
    if not release:
        print("No published releases found.", file=sys.stderr)
        return 1

    remote_tag = str(release.get("tag_name", "")).lstrip("v").strip()
    if not remote_tag or parse_semver(remote_tag) <= parse_semver(current_version):
        print(f"cadengine is already up to date (v{current_version}).")
        return 0

    print(f"Found new release v{remote_tag} (current: v{current_version}).")
    assets = release.get("assets", [])

    sums_asset = next((a for a in assets if a.get("name") == "SHA256SUMS.txt"), None)
    if not sums_asset:
        print("Error: Release missing SHA256SUMS.txt asset.", file=sys.stderr)
        return 1

    target_asset = select_platform_asset(assets)
    if not target_asset:
        print("Error: No release binary found for this platform.", file=sys.stderr)
        return 1

    print(f"Downloading {target_asset['name']}...")
    with tempfile.TemporaryDirectory() as td:
        td_path = Path(td)
        sums_path = td_path / "SHA256SUMS.txt"

        sums_req = urllib.request.Request(
            sums_asset["browser_download_url"],
            headers={"User-Agent": "cadengine-updater"},
        )
        with urllib.request.urlopen(sums_req, timeout=30) as r:
            sums_path.write_bytes(r.read())

        asset_req = urllib.request.Request(
            target_asset["browser_download_url"],
            headers={"User-Agent": "cadengine-updater"},
        )
        with urllib.request.urlopen(asset_req, timeout=60) as r:
            asset_bytes = r.read()

        computed_sha = hashlib.sha256(asset_bytes).hexdigest()
        expected_sha = extract_expected_sha256(
            sums_path.read_text(encoding="utf-8"),
            target_asset["name"],
        )
        if not expected_sha or computed_sha.lower() != expected_sha.lower():
            print(
                "Error: SHA-256 verification failed"
                f" (computed {computed_sha}, expected {expected_sha}).",
                file=sys.stderr,
            )
            return 1

        print("SHA-256 verified successfully.")

        target_bin = Path(get_executable_fn())
        temp_bin = target_bin.parent / (target_bin.name + ".new")
        temp_bin.write_bytes(asset_bytes)
        try:
            temp_bin.chmod(0o755)
        except Exception:
            pass
        os.replace(temp_bin, target_bin)
        print(f"Replaced binary at {target_bin}")

        try:
            restart_service_fn()
            print("Restarted background service.")
        except Exception as exc:
            print(f"Note: Background service restart skipped or failed: {exc}")

    print(f"Successfully updated to v{remote_tag}")
    return 0
