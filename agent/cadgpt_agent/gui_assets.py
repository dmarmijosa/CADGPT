"""OS installation guides, Blender path registration, and tray icon generation for GUI."""
from __future__ import annotations

import json
from pathlib import Path
import platform
import sys
from typing import Any, Callable, Optional

from platformdirs import user_data_dir

from .config import SERVICE

try:
    from PIL import Image, ImageDraw
    PILLOW_AVAILABLE = True
except ImportError:
    Image = None  # type: ignore[assignment]
    ImageDraw = None  # type: ignore[assignment]
    PILLOW_AVAILABLE = False

if platform.system() == "Windows":
    try:
        import winreg
    except ImportError:
        winreg = None
else:
    winreg = None

INSTALL_COMMANDS: dict[str, dict[str, str]] = {
    "Windows": {
        "cmd": "winget install FreeCAD.FreeCAD",
        "url": "https://www.freecad.org/downloads.php",
    },
    "Darwin": {
        "cmd": "brew install --cask freecad",
        "url": "https://www.freecad.org/downloads.php",
    },
    "Linux": {
        "cmd": "sudo apt install freecad",
        "url": "https://flathub.org/apps/org.freecad.FreeCAD",
    },
}

BLENDER_DOWNLOAD_URL = "https://www.blender.org/download/"


def get_install_guide_for_system() -> dict[str, str]:
    """Return OS-specific installation command and download URL for FreeCAD."""
    os_name = platform.system()
    return INSTALL_COMMANDS.get(
        os_name,
        {
            "cmd": "sudo apt install freecad",
            "url": "https://flathub.org/apps/org.freecad.FreeCAD",
        },
    )


def get_blender_install_guide_for_system() -> dict[str, str]:
    """Return OS-specific installation command and download URL for Blender."""
    system = platform.system()
    if system == "Windows":
        return {
            "cmd": "winget install BlenderFoundation.Blender",
            "url": BLENDER_DOWNLOAD_URL,
        }
    if system == "Darwin":
        return {
            "cmd": "brew install --cask blender",
            "url": BLENDER_DOWNLOAD_URL,
        }
    return {
        "cmd": "sudo apt install blender",
        "url": BLENDER_DOWNLOAD_URL,
    }


def register_user_blender_path(
    blender_path: str,
    config_path: Optional[Path] = None,
) -> bool:
    """Register blender executable path in config.json and HKCU Environment Path on Windows."""
    resolved = str(Path(blender_path).resolve())
    if config_path is None:
        root = Path(user_data_dir(SERVICE, appauthor=False))
        config_path = root / "config.json"

    try:
        config_path.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
        cfg: dict[str, Any] = {}
        if config_path.is_file():
            try:
                loaded = json.loads(config_path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    cfg = loaded
            except Exception:
                cfg = {}
        cfg["blenderPath"] = resolved
        config_path.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
    except Exception:
        return False

    if platform.system() == "Windows" and winreg is not None:
        try:
            parent_dir = str(Path(resolved).parent)
            with winreg.OpenKey(
                winreg.HKEY_CURRENT_USER,
                r"Environment",
                0,
                winreg.KEY_READ | winreg.KEY_SET_VALUE,
            ) as key:
                try:
                    current_path, _ = winreg.QueryValueEx(key, "Path")
                except FileNotFoundError:
                    current_path = ""
                parts = [p.strip() for p in current_path.split(";") if p.strip()]
                if parent_dir not in parts:
                    parts.append(parent_dir)
                    new_path = ";".join(parts)
                    winreg.SetValueEx(key, "Path", 0, winreg.REG_EXPAND_SZ, new_path)
        except Exception:
            pass

    return True


def create_cube_icon_image(size: int = 64) -> Any:
    """Generate a 3D isometric cube icon with distinct facet shading using Pillow."""
    if not PILLOW_AVAILABLE:
        return None

    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    cx = size / 2.0
    cy = size / 2.0
    r = size * 0.42

    p_top = (cx, cy - r)
    p_top_right = (cx + r * 0.866, cy - r * 0.5)
    p_center = (cx, cy)
    p_top_left = (cx - r * 0.866, cy - r * 0.5)
    p_bot_left = (cx - r * 0.866, cy + r * 0.5)
    p_bottom = (cx, cy + r)
    p_bot_right = (cx + r * 0.866, cy + r * 0.5)

    draw.polygon([p_top, p_top_right, p_center, p_top_left], fill=(99, 102, 241, 255))
    draw.polygon([p_top_left, p_center, p_bottom, p_bot_left], fill=(55, 48, 163, 255))
    draw.polygon([p_center, p_top_right, p_bot_right, p_bottom], fill=(67, 56, 202, 255))

    outline_color = (30, 27, 75, 240)
    draw.line(
        [p_top, p_top_right, p_bot_right, p_bottom, p_bot_left, p_top_left, p_top],
        fill=outline_color,
        width=2,
    )
    draw.line([p_center, p_top], fill=outline_color, width=2)
    draw.line([p_center, p_bot_left], fill=outline_color, width=2)
    draw.line([p_center, p_bottom], fill=outline_color, width=2)

    return img


def get_tray_icon_image(
    size: int = 64,
    fallback_icon_fn: Callable[[int], Any] = create_cube_icon_image,
) -> Any:
    """Return tray icon image, attempting to load from disk or generating isometric cube."""
    candidates: list[Path] = []
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        candidates.append(Path(sys._MEIPASS) / "cadgpt_agent" / "assets" / "favicon.ico")
    candidates.append(Path(__file__).resolve().parent / "assets" / "favicon.ico")
    candidates.append(
        Path(__file__).resolve().parent.parent.parent / "apps" / "web" / "public" / "favicon.ico"
    )
    candidates.append(Path(__file__).resolve().parent / "icon.png")

    for cand in candidates:
        if cand.is_file() and PILLOW_AVAILABLE:
            try:
                with Image.open(str(cand)) as loaded:
                    return loaded.copy().resize((size, size))
            except Exception:
                pass
    return fallback_icon_fn(size)
