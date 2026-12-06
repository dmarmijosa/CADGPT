"""Agent configuration and credential persistence (OS keyring + owner-only file fallback)."""
from __future__ import annotations

from dataclasses import dataclass
import json
import os
from pathlib import Path
from typing import Any

import keyring

# Kept as "CADGPT" for compatibility: this is the OS keyring service name used
# to look up credentials already stored by previously paired devices. Renaming
# it would orphan every existing device's saved credential.
SERVICE = "CADGPT"
DEFAULT_SERVER = "https://cadengine.danny-armijos.com"


@dataclass(frozen=True)
class CredentialLookup:
    """Result of looking up a stored device credential for a server."""

    credential: str | None
    source: str | None  # "keyring", "file", or None

    @property
    def found(self) -> bool:
        return bool(self.credential)


def load_config(root: Path) -> dict[str, Any]:
    """Load `config.json` from `root`, returning an empty dict if missing or invalid."""
    config_file = root / "config.json"
    if not config_file.is_file():
        return {}
    try:
        data = json.loads(config_file.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save_config(root: Path, config: dict[str, Any]) -> Path:
    """Persist `config` dictionary to `<root>/config.json`."""
    root.mkdir(parents=True, mode=0o700, exist_ok=True)
    config_file = root / "config.json"
    config_file.write_text(json.dumps(config), encoding="utf-8")
    return config_file


def lookup_credential(root: Path, server: str | None) -> CredentialLookup:
    """Look up a stored credential from OS keyring first, then owner-only credential.json."""
    if not server:
        return CredentialLookup(credential=None, source=None)

    try:
        cred = keyring.get_password(SERVICE, server)
        if cred:
            return CredentialLookup(credential=cred, source="keyring")
    except Exception:
        pass

    cred_file = root / "credential.json"
    if cred_file.is_file():
        try:
            saved = json.loads(cred_file.read_text(encoding="utf-8"))
            if isinstance(saved, dict) and saved.get("server") == server and saved.get("credential"):
                return CredentialLookup(credential=str(saved["credential"]), source="file")
        except Exception:
            pass

    return CredentialLookup(credential=None, source=None)


def load_file_credential_strict(root: Path, server: str) -> str | None:
    """Load credential from `credential.json`, enforcing chmod 0600 permissions."""
    cred_file = root / "credential.json"
    if not cred_file.exists():
        return None
    # Windows does not expose POSIX permission bits (st_mode always reports
    # 0o666 or 0o444), so the owner-only check only applies on POSIX.
    if os.name != "nt" and cred_file.stat().st_mode & 0o077:
        raise RuntimeError(
            "Credential file must be readable only by its owner (chmod 600)"
        )
    saved = json.loads(cred_file.read_text(encoding="utf-8"))
    if isinstance(saved, dict) and saved.get("server") == server:
        return saved.get("credential")
    return None


def save_credential(root: Path, server: str, credential: str, use_file: bool = False) -> None:
    """Store a device credential in either OS keyring or owner-only credential.json."""
    if use_file:
        cred_file = root / "credential.json"
        fd = os.open(cred_file, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump({"server": server, "credential": credential}, stream)
    else:
        keyring.set_password(SERVICE, server, credential)


def delete_credential(root: Path, server: str | None) -> None:
    """Unconditionally remove any saved credential from keyring and credential.json."""
    if server:
        try:
            keyring.delete_password(SERVICE, server)
        except Exception:
            pass

    cred_file = root / "credential.json"
    if cred_file.is_file():
        try:
            cred_file.unlink()
        except Exception:
            pass


def require_credential_backend(server: str, allow_file_credentials: bool) -> bool:
    """Verify OS keyring availability or authorize file fallback.

    Returns `True` when file-based credential storage should be used, `False` for keyring.
    Raises `RuntimeError` if keyring is unavailable and file fallback is disallowed or on Windows.
    """
    try:
        keyring.get_password(SERVICE, server)
        return False
    except keyring.errors.KeyringError:
        if not allow_file_credentials:
            raise RuntimeError(
                "OS keyring unavailable. Configure a keyring, or explicitly"
                " use --allow-file-credentials on a trusted single-user host."
            )
        if os.name == "nt":
            raise RuntimeError(
                "File credential fallback is disabled on Windows; configure"
                " Windows Credential Manager."
            )
        return True
