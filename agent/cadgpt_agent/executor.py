"""Fixed allowlisted jobs; no shell, arbitrary Python, or caller-controlled paths."""
from __future__ import annotations

import json
import math
import os
from pathlib import Path
import subprocess
import threading
import time
from typing import Any
import uuid

from .backup import create_timestamped_backup, restore_backup
from .strategies.autocad import AutoCadStrategy
from .strategies.base import Artifacts, CadStrategy
from .strategies.blender import BlenderStrategy
from .strategies.civil3d import Civil3DStrategy
from .strategies.freecad import FreeCadStrategy
from .strategies.solidworks import SolidWorksStrategy

# Keyed by cad["name"].
STRATEGIES: dict[str, CadStrategy] = {
    "FreeCAD": FreeCadStrategy(),
    "AutoCAD": AutoCadStrategy(),
    "Civil3D": Civil3DStrategy(),
    "Blender": BlenderStrategy(),
    "SolidWorks": SolidWorksStrategy(),
}

# Mirrors the server-side re-enforcement in `apps/api/src/tools.ts`.
SCENE_CAP_BYTES = 12_000
MAX_OUTPUT_TAIL_BYTES = 4096
_ENVELOPE_KEYS = frozenset({"id", "cadId", "expires", "confirmed", "type", "documentId", "deviceId"})
_SANITIZED_ENV_KEYS = frozenset({"PYTHONHOME", "PYTHONPATH", "LD_LIBRARY_PATH", "DYLD_LIBRARY_PATH"})


def _is_finite_number(value: Any) -> bool:
    return not isinstance(value, bool) and isinstance(value, (int, float)) and math.isfinite(value)


def _cap_scene(scene: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], bool]:
    """Drop trailing scene entries once the JSON-encoded prefix would exceed
    the <=12 kB contract (design "MCP Tool Catalog")."""
    kept: list[dict[str, Any]] = []
    size = 2  # "[]"
    for entry in scene:
        chunk_size = len(json.dumps(entry).encode("utf-8")) + 1
        if size + chunk_size > SCENE_CAP_BYTES:
            break
        size += chunk_size
        kept.append(entry)
    return kept, len(kept) < len(scene)


def _decode_tail(tail: bytearray | bytes, cad_kind: str) -> str:
    """Decode a captured stdout/stderr tail for inclusion in an error message.

    AutoCAD Core Console emits UTF-16LE on stdout (a documented quirk), and
    Civil 3D runs on that same console; every other CAD strategy emits UTF-8.
    """
    encoding = "utf-16-le" if cad_kind in ("AutoCAD", "Civil3D") else "utf-8"
    return bytes(tail).decode(encoding, errors="replace").strip()


def validate(job: dict[str, Any]) -> None:
    """Validate job envelope fields, expiration, confirmation, and create_box bounds."""
    if not isinstance(job, dict):
        raise ValueError("Job payload must be a JSON object")
    job_id = job.get("id")
    if not isinstance(job_id, str) or str(uuid.UUID(job_id)) != job_id:
        raise ValueError("Invalid job identifier")
    expires = job.get("expires")
    if not _is_finite_number(expires):
        raise ValueError("Invalid job expiration")
    if expires <= time.time() * 1000:
        raise ValueError("Job expired")

    # Only the legacy/default op has agent-level dimension bounds here; every
    # other op's params are re-validated inside the worker before touching CAD.
    op = job.get("type") or "create_box"
    if op == "create_box":
        for key in ("length", "width", "height"):
            n = job.get(key)
            if not _is_finite_number(n) or not 0 < n <= 10000:
                raise ValueError("Dimensions must be finite and between 0 and 10000 mm")

    if op == "analyze_image_to_cad":
        if job.get("create_solid") is True:
            if job.get("confirmed") is not True:
                raise ValueError("Explicit confirmation required")
            depth = job.get("depth")
            if not _is_finite_number(depth) or not 0 < depth <= 10000:
                raise ValueError("depth must be finite and between 0 and 10000 mm when create_solid is true")
    else:
        if job.get("confirmed") is not True:
            raise ValueError("Explicit confirmation required")


def resolve_document_dir(root: Path | str, document_id: Any) -> Path | None:
    """Validate `document_id` and return its containment-checked directory, or None.

    Rejects anything that is not a canonical UUID (round-trip through
    `uuid.UUID`), and rejects any path — including one reached only through a
    symlink — that resolves outside `root`. No directory is created here.
    """
    if document_id is None:
        return None
    if not isinstance(document_id, str) or str(uuid.UUID(document_id)) != document_id:
        raise ValueError("Invalid document identifier")
    root_resolved = Path(root).resolve()
    doc_dir = root_resolved / "documents" / document_id
    if not doc_dir.resolve().is_relative_to(root_resolved):
        raise ValueError("Document path escapes the allowed root")
    return doc_dir


def resolve_external_path(requested: str, allowed_roots: list[str]) -> Path:
    """Validate `requested` path against `allowed_roots` and return its canonical Path.

    Canonicalizes the caller-supplied path, resolves symlinks and junctions via
    `.resolve()`, normalizes Windows UNC forms, and authorizes it only when the
    fully resolved path is inside at least one currently-allowlisted root.
    """
    if not requested or not isinstance(requested, str):
        raise ValueError("Invalid path")
    if "\0" in requested:
        raise ValueError("Path contains NUL byte")
    if not allowed_roots:
        raise ValueError("Path outside allowed roots")

    norm_requested = requested.replace("\\", "/") if requested.startswith(r"\\") else requested
    target = Path(norm_requested).resolve()

    for root_str in allowed_roots:
        if not root_str or not isinstance(root_str, str) or "\0" in root_str:
            continue
        norm_root = root_str.replace("\\", "/") if root_str.startswith(r"\\") else root_str
        root_resolved = Path(norm_root).resolve()
        try:
            if target.is_relative_to(root_resolved):
                return target
        except (ValueError, AttributeError):
            continue

    raise ValueError("Path outside allowed roots")


def _select_cad_strategy(
    job: dict[str, Any],
    cads: list[dict[str, Any]],
) -> tuple[dict[str, Any], CadStrategy, str]:
    """Resolve the executable CAD entry and strategy for `job`, verifying op support."""
    cad = next(
        (
            c
            for c in cads
            if c["id"] == job["cadId"] and c["executable"] and c["name"] in STRATEGIES
        ),
        None,
    )
    if not cad:
        raise ValueError("Compatible CAD executable not found")
    strategy = STRATEGIES[cad["name"]]
    op = job.get("type") or "create_box"
    if not strategy.supports(op):
        raise ValueError("Unsupported operation for this CAD strategy")
    return cad, strategy, op


def _prepare_request_file(
    job: dict[str, Any],
    op: str,
    directory: Path,
    contained_path: Path | None,
) -> tuple[str, str | None]:
    """Serialize `request.json` for the worker, or return an early JSON result for inspection-only vision."""
    request_file = directory / "request.json"
    if op == "analyze_image_to_cad":
        from .vision import process_image

        image_base64 = job.get("image_base64")
        if not image_base64 or not isinstance(image_base64, str):
            raise ValueError("image_base64 is required for analyze_image_to_cad")
        vision_result = process_image(
            image_base64=image_base64,
            threshold_mode=job.get("threshold_mode", "otsu"),
            invert=bool(job.get("invert", False)),
            tolerance=float(job.get("tolerance", 0.0025)),
            reference_dimension=job.get("reference_dimension"),
        )
        if not bool(job.get("create_solid", False)):
            inspection_path = directory / "inspection.json"
            encoded = json.dumps(vision_result)
            inspection_path.write_text(encoded, encoding="utf-8")
            return op, encoded

        worker_op = "extrude_polygon"
        extrude_params: dict[str, Any] = {
            "op": worker_op,
            "document_id": job.get("documentId"),
            "name": job.get("name", "ImageToCad"),
            "points": vision_result["outer_boundary"],
            "holes": vision_result["holes"],
            "depth": job["depth"],
            "plane": job.get("plane", "XY"),
        }
        if job.get("position") is not None:
            extrude_params["position"] = job["position"]
        if contained_path is not None:
            extrude_params["native_path"] = str(contained_path)
        request_file.write_text(json.dumps(extrude_params), encoding="utf-8")
        return worker_op, None

    params = {k: v for k, v in job.items() if k not in _ENVELOPE_KEYS}
    if contained_path is not None:
        params["native_path"] = str(contained_path)
    payload = {
        "op": op,
        "document_id": job.get("documentId"),
        "confirmed": job.get("confirmed", True),
        **params,
    }
    request_file.write_text(json.dumps(payload), encoding="utf-8")
    return op, None


def _build_subprocess_env(
    strategy: CadStrategy,
    directory: Path,
    doc_dir: Path | None,
    contained_path: Path | None,
) -> dict[str, str]:
    """Construct the sanitized environment passed to the CAD worker subprocess."""
    base_env = {k: v for k, v in os.environ.items() if k not in _SANITIZED_ENV_KEYS}
    base_env["CADGPT_JOB_DIR"] = str(directory.resolve())
    if doc_dir is not None:
        base_env["CADGPT_DOC_DIR"] = str(doc_dir.resolve())
    if contained_path is not None:
        base_env["CADGPT_NATIVE_PATH"] = str(contained_path.resolve())
    return strategy.env(base_env)


def _run_worker_subprocess(
    argv: list[str],
    cwd: Path,
    env: dict[str, str],
    timeout: int,
) -> tuple[int, bytearray]:
    """Spawn a CAD worker with shell=False and drain stdout/stderr into a bounded 4 KB tail."""
    process = subprocess.Popen(
        argv,
        cwd=cwd,
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        shell=False,
    )
    tail = bytearray()

    def _drain() -> None:
        assert process.stdout is not None
        while True:
            chunk = process.stdout.read(1024)
            if not chunk:
                break
            tail.extend(chunk)
            if len(tail) > MAX_OUTPUT_TAIL_BYTES:
                del tail[:-MAX_OUTPUT_TAIL_BYTES]

    reader = threading.Thread(target=_drain, daemon=True)
    reader.start()
    try:
        code = process.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()
        raise
    finally:
        reader.join(timeout=5)
        if process.stdout is not None:
            process.stdout.close()
    return code, tail


def _format_execution_result(
    op: str,
    job: dict[str, Any],
    artifacts: Artifacts,
    output: Path,
    directory: Path,
    doc_dir: Path | None,
) -> str:
    """Format the post-execution response string for scene reads, exports, or document writes."""
    scene_path = artifacts.get("scene")
    if scene_path is not None and scene_path.is_file():
        scene, truncated = _cap_scene(json.loads(scene_path.read_text(encoding="utf-8")))
        payload: dict[str, Any] = {
            "message": "Read scene from " + str(output) + ".",
            "scene": scene,
        }
        if truncated:
            payload["truncated"] = True
        return json.dumps(payload)

    if op == "export_design":
        export_path = (doc_dir or directory) / ("export." + str(job.get("format")))
        if not export_path.is_file():
            raise RuntimeError("The CAD engine failed to export the design.")
        size = export_path.stat().st_size
        return f"Exported {export_path.name} ({size} bytes). CAD files remain on this device."

    return f"Created {output}. CAD files remain on this device."


def execute(
    job: dict[str, Any],
    cads: list[dict[str, Any]],
    root: Path | str,
    allowed_roots: list[str] | None = None,
    timeout: int = 120,
) -> str:
    """Validate, prepare, execute, and verify one allowlisted CAD job."""
    validate(job)
    cad, strategy, op = _select_cad_strategy(job, cads)

    native_path_raw = job.get("native_path") or job.get("nativePath") or job.get("path")
    contained_path: Path | None = None
    backup_path: Path | None = None
    if native_path_raw:
        contained_path = resolve_external_path(native_path_raw, allowed_roots or [])
        backup_path = create_timestamped_backup(contained_path)

    # Reject a malformed or path-shaped document_id before any directory or subprocess exists.
    doc_dir = resolve_document_dir(root, job.get("documentId"))
    directory = Path(root) / "jobs" / job["id"]
    # Exclusive creation of the leaf directory provides local replay protection.
    directory.mkdir(mode=0o700, parents=True, exist_ok=False)
    if doc_dir is not None:
        doc_dir.mkdir(mode=0o700, parents=True, exist_ok=True)

    worker_op, early_result = _prepare_request_file(job, op, directory, contained_path)
    if early_result is not None:
        return early_result

    environment = _build_subprocess_env(strategy, directory, doc_dir, contained_path)
    argv = strategy.build_argv(Path(cad["path"]), directory, doc_dir)

    try:
        code, tail = _run_worker_subprocess(argv, directory, environment, timeout=timeout)
    except subprocess.TimeoutExpired:
        restore_backup(backup_path, contained_path)
        raise RuntimeError(f"The CAD engine exceeded the {timeout}-second execution limit")

    artifacts = strategy.artifacts(worker_op, directory, doc_dir)
    output = contained_path if contained_path else artifacts["native"]
    if code != 0 or not output.is_file():
        restore_backup(backup_path, contained_path)
        detail = _decode_tail(tail, cad["name"])[-500:]
        reason = f"exit code {code}" if code != 0 else f"expected output {output.name} not produced"
        message = (
            f"The CAD engine failed to create the document ({reason}). "
            "Check local installation compatibility."
        )
        raise RuntimeError(message + (" " + detail if detail else ""))

    return _format_execution_result(op, job, artifacts, output, directory, doc_dir)
