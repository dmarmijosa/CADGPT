"""Status reporting, doctor diagnostics, FreeCAD provisioning, and CAD smoke tests."""
from __future__ import annotations

from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tempfile
import time
from typing import Any, Callable
import uuid

from .config import SERVICE, lookup_credential
from .http_client import check_server_health


def build_status_report(
    root: Path,
    cfg: dict[str, Any],
    *,
    server: str | None,
    cads: list[dict[str, Any]],
    service_info: dict[str, Any],
) -> tuple[dict[str, Any], bool]:
    """Assemble the structured diagnostic status report and overall health flag."""
    config_file = root / "config.json"
    host_info = {
        "os": platform.system(),
        "arch": platform.machine(),
        "python": platform.python_version(),
    }
    config_info = {
        "exists": config_file.is_file(),
        "path": str(config_file),
        "server": server,
        "cadPath": cfg.get("cadPath"),
        "deviceId": cfg.get("deviceId"),
    }
    cred_lookup = lookup_credential(root, server)
    keyring_info = {
        "service": SERVICE,
        "hasCredential": cred_lookup.found,
        "source": cred_lookup.source,
    }
    server_info = check_server_health(server, user_agent="cadengine-status", timeout=5.0)
    report = {
        "host": host_info,
        "config": config_info,
        "keyring": keyring_info,
        "server": server_info,
        "cads": cads,
        "service": service_info,
    }
    healthy = bool(cred_lookup.found and server_info["reachable"])
    return report, healthy


def format_status_report(report: dict[str, Any]) -> str:
    """Format a status report dictionary for human-readable terminal output."""
    host = report["host"]
    cfg = report["config"]
    server_info = report["server"]
    keyring_info = report["keyring"]
    service_info = report["service"]
    cads = report["cads"]

    lines = [
        "=== CAD Engine Diagnostic Status ===",
        f"Host:      {host['os']} {host['arch']} (Python {host['python']})",
        f"Config:    {'Found' if cfg['exists'] else 'Missing'} ({cfg['path']})",
        f"Server:    {cfg['server'] or 'Not configured'}",
    ]
    if server_info["reachable"]:
        lines.append(
            f"           Reachable ({server_info['latencyMs']} ms, TLS: {server_info['tls']})"
        )
    else:
        err = server_info.get("error", "Unreachable")
        lines.append(f"           [FAIL] {err}")

    if keyring_info["hasCredential"]:
        lines.append(f"Auth:      [OK] Stored in {keyring_info['source']}")
    else:
        lines.append("Auth:      [FAIL] No credentials found")

    lines.append(
        f"Service:   {service_info['status'].capitalize()} ({service_info['name']})"
    )
    exec_cads = [c for c in cads if c.get("executable")]
    lines.append(f"CADs:      {len(exec_cads)} executable engine(s) detected")
    for cad in cads:
        status_tag = "[EXEC]" if cad.get("executable") else "[DETECTED]"
        lines.append(f"  - {status_tag} {cad['name']} ({cad['path']})")
    return "\n".join(lines)


def provision_headless_freecad(home_dir: Path | None = None) -> None:
    """Auto-provision headless FreeCAD via conda/mamba/micromamba or OS package manager."""
    conda_bin = (
        shutil.which("micromamba")
        or shutil.which("mamba")
        or shutil.which("conda")
    )
    home = home_dir if home_dir is not None else Path.home()
    env_dir = home / ".conda" / "envs" / "cadengine-freecad"

    if conda_bin:
        print(
            f"Found package manager at {conda_bin}. Creating environment at {env_dir}..."
        )
        cmd = [
            conda_bin,
            "create",
            "-y",
            "-p",
            str(env_dir),
            "-c",
            "conda-forge",
            "freecad",
        ]
        res = subprocess.run(cmd, capture_output=True, text=True)
        if res.returncode != 0:
            raise RuntimeError(
                f"Conda environment creation failed: {res.stderr or res.stdout}"
            )
    else:
        system = platform.system()
        if system == "Darwin" and shutil.which("brew"):
            print("Provisioning FreeCAD via Homebrew...")
            res = subprocess.run(
                ["brew", "install", "--cask", "freecad"],
                capture_output=True,
                text=True,
            )
            if res.returncode != 0:
                raise RuntimeError(
                    f"Homebrew installation failed: {res.stderr or res.stdout}"
                )
        elif system == "Linux" and shutil.which("apt-get"):
            print("Provisioning FreeCAD via apt-get...")
            subprocess.run(["sudo", "apt-get", "update"], capture_output=True, text=True)
            res2 = subprocess.run(
                ["sudo", "apt-get", "install", "-y", "freecad"],
                capture_output=True,
                text=True,
            )
            if res2.returncode != 0:
                raise RuntimeError(
                    f"apt-get installation failed: {res2.stderr or res2.stdout}"
                )
        else:
            raise RuntimeError(
                "No supported package manager (conda, mamba, micromamba, brew,"
                " apt-get) available for automated FreeCAD provisioning."
            )

    conda_dir = home / ".conda"
    conda_dir.mkdir(parents=True, exist_ok=True)
    env_txt = conda_dir / "environments.txt"
    lines = (
        env_txt.read_text(encoding="utf-8").splitlines()
        if env_txt.is_file()
        else []
    )
    if str(env_dir) not in lines:
        lines.append(str(env_dir))
        env_txt.write_text("\n".join(lines) + "\n", encoding="utf-8")
        print(f"Registered {env_dir} in {env_txt}")


def run_doctor_checks(
    args: Any,
    root: Path,
    config_file: Path,
    cfg: dict[str, Any],
    *,
    discover_fn: Callable[..., list[dict[str, Any]]],
    service_status_fn: Callable[[], dict[str, Any]],
) -> tuple[dict[str, bool], list[dict[str, Any]]]:
    """Run all 4 doctor diagnostic checks and return (results_map, discovered_cads)."""
    server = getattr(args, "server", None) or cfg.get("server")
    results: dict[str, bool] = {}

    # 1. Network & TLS
    print("1. Checking Server & Network...")
    if server:
        health = check_server_health(server, user_agent="cadengine-doctor", timeout=5.0)
        net_ok = bool(health["reachable"])
        if net_ok:
            print(
                f"   [OK] Server reachable at {server} ({health['latencyMs']}ms, TLS: {health['tls']})"
            )
        else:
            print(f"   [FAIL] Server unreachable: {health.get('error', 'HTTP error')}")
    else:
        net_ok = False
        print("   [FAIL] No server configured.")
    results["network"] = net_ok

    # 2. Authentication / Credentials
    print("2. Checking Credentials...")
    cred_lookup = lookup_credential(root, server)
    if cred_lookup.found:
        dev_id = cfg.get("deviceId", "paired")
        print(f"   [OK] Credentials verified (Device: {dev_id})")
    else:
        print("   [FAIL] Device is unpaired. Run 'cadengine pair'.")
    results["auth"] = cred_lookup.found

    # 3. Background Service
    print("3. Checking Background Service...")
    svc = service_status_fn()
    if svc["active"]:
        print(f"   [OK] Service active ({svc['name']})")
    elif svc["installed"]:
        print(f"   [WARN] Service installed but stopped ({svc['name']})")
    else:
        print(f"   [WARN] Service not installed ({svc['name']})")
    results["service"] = bool(svc["installed"] or svc["active"])

    # 4. CAD Engine Discovery
    print("4. Checking CAD Backends...")
    cads = discover_fn(
        cfg.get("cadPath"),
        enable_autocad=True,
        blender_path=cfg.get("blenderPath"),
        enable_solidworks=True,
    )
    exec_cads = [c for c in cads if c.get("executable")]
    if exec_cads:
        for c in exec_cads:
            print(f"   [OK] CAD backend detected: {c['name']} at {c['path']}")
        results["cad"] = True
    else:
        print("   [FAIL] No CAD backend detected (FreeCADCmd or accoreconsole.exe).")
        results["cad"] = False

    return results, cads


def _build_smoke_job(cad: dict[str, Any]) -> tuple[dict[str, Any], str]:
    """Construct a minimal smoke-test job payload and expected native extension for `cad`."""
    job_id = str(uuid.uuid4())
    expires = time.time() * 1000 + 60000
    if cad["name"] == "Blender":
        return (
            {
                "id": job_id,
                "cadId": cad["id"],
                "type": "create_blender_mesh",
                "primitive_type": "cube",
                "size": 10.0,
                "confirmed": True,
                "expires": expires,
            },
            ".blend",
        )
    native_ext = {
        "AutoCAD": ".dwg",
        "Civil3D": ".dwg",
        "SolidWorks": ".SLDPRT",
    }.get(cad["name"], ".FCStd")
    return (
        {
            "id": job_id,
            "cadId": cad["id"],
            "type": "create_box",
            "length": 10.0,
            "width": 10.0,
            "height": 10.0,
            "confirmed": True,
            "expires": expires,
        },
        native_ext,
    )


def run_smoke_tests(
    cfg: dict[str, Any],
    *,
    target_cad: str | None,
    discover_fn: Callable[..., list[dict[str, Any]]],
    execute_fn: Callable[..., Any],
) -> int:
    """Run offline CAD smoke tests against discovered executable CAD engines."""
    cads = discover_fn(
        cfg.get("cadPath"),
        enable_autocad=True,
        blender_path=cfg.get("blenderPath"),
        enable_solidworks=True,
    )
    candidates = [c for c in cads if c.get("executable")]
    if target_cad:
        candidates = [
            c for c in candidates if c["name"].lower() == target_cad.lower()
        ]

    if not candidates:
        print(
            "No executable CAD engine found"
            f"{' matching ' + target_cad if target_cad else ''}.",
            file=sys.stderr,
        )
        return 1

    all_passed = True
    for cad in candidates:
        print(f"Running smoke test on {cad['name']} ({cad['path']})...", flush=True)
        t0 = time.time()
        job, native_ext = _build_smoke_job(cad)
        with tempfile.TemporaryDirectory() as d:
            try:
                # SOLIDWORKS needs a full application start before the COM call.
                execute_fn(
                    job,
                    [cad],
                    d,
                    timeout=120 if cad["name"] == "SolidWorks" else 30,
                )
                native_candidates = list(Path(d).glob(f"**/*{native_ext}"))
                if not native_candidates:
                    raise RuntimeError(
                        f"Native project file *{native_ext} not found in output."
                    )

                preview_candidates = list(Path(d).glob("**/preview.stl"))
                if not preview_candidates or preview_candidates[0].stat().st_size <= 84:
                    raise RuntimeError(
                        "Non-empty binary preview.stl not found in output."
                    )

                elapsed = round(time.time() - t0, 3)
                print(f"[PASS] {cad['name']} smoke test succeeded in {elapsed}s.")
            except Exception as exc:
                all_passed = False
                print(
                    f"[FAIL] {cad['name']} smoke test failed: {exc}",
                    file=sys.stderr,
                )

    return 0 if all_passed else 1
