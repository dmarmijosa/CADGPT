"""Rotating file logging and log-tailing utilities for the CAD Engine agent."""
from __future__ import annotations

import logging
from logging.handlers import RotatingFileHandler
from pathlib import Path
import sys
import threading
import time

from platformdirs import user_data_dir

from .config import SERVICE


def get_log_path(root_dir: Path | str | None = None) -> Path:
    """Resolve active log file path, preferring cadengine.log unless only agent.log exists."""
    if root_dir is None:
        root_dir = Path(user_data_dir(SERVICE, appauthor=False))
    log_dir = Path(root_dir) / "logs"
    if (log_dir / "agent.log").is_file() and not (log_dir / "cadengine.log").is_file():
        return log_dir / "agent.log"
    return log_dir / "cadengine.log"


def setup_logging(
    root_dir: Path | str | None = None,
    log_filename: str | None = None,
) -> tuple[logging.Logger, Path]:
    """Configure rotating file logging (5 MB cap, 3 backups) under `<root_dir>/logs`."""
    if root_dir is None:
        root_dir = Path(user_data_dir(SERVICE, appauthor=False))
    log_dir = Path(root_dir) / "logs"
    log_dir.mkdir(parents=True, mode=0o700, exist_ok=True)
    log_path = get_log_path(root_dir) if log_filename is None else log_dir / log_filename

    logger = logging.getLogger("cadgpt_agent")
    logger.setLevel(logging.INFO)

    resolved_target = log_path.resolve()
    for handler in logger.handlers:
        if (
            isinstance(handler, RotatingFileHandler)
            and Path(handler.baseFilename) == resolved_target
        ):
            return logger, log_path

    handler = RotatingFileHandler(
        str(log_path),
        maxBytes=5 * 1024 * 1024,  # 5 MB
        backupCount=3,
        encoding="utf-8",
    )
    handler.setFormatter(logging.Formatter("%(asctime)s [%(levelname)s] %(message)s"))
    logger.addHandler(handler)
    return logger, log_path


def tail_file(
    file_path: Path | str,
    n: int = 50,
    follow: bool = False,
    stop_event: threading.Event | None = None,
) -> None:
    """Print the last `n` lines of `file_path`, optionally following appended lines."""
    target = Path(file_path)
    if not target.is_file():
        print(f"Log file not found at {target}")
        return
    with open(target, "r", encoding="utf-8", errors="replace") as stream:
        lines = stream.readlines()
        for line in lines[-n:]:
            sys.stdout.write(line)
        sys.stdout.flush()
        if not follow:
            return
        while True:
            if stop_event and stop_event.is_set():
                break
            line = stream.readline()
            if line:
                sys.stdout.write(line)
                sys.stdout.flush()
            else:
                try:
                    time.sleep(0.5)
                except KeyboardInterrupt:
                    break
