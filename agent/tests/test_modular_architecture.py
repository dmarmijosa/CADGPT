"""Unit tests for modularized agent packages and hardened CAD worker geometry validation."""
from __future__ import annotations

import io
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import MagicMock, patch
import uuid

from cadgpt_agent import blender_worker, freecad_worker
from cadgpt_agent.backup import create_timestamped_backup, restore_backup
from cadgpt_agent.config import (
    CredentialLookup,
    delete_credential,
    load_config,
    load_file_credential_strict,
    lookup_credential,
    save_config,
    save_credential,
)
from cadgpt_agent.executor import execute, validate
from cadgpt_agent.gui_assets import (
    get_blender_install_guide_for_system,
    get_install_guide_for_system,
)
from cadgpt_agent.http_client import NoRedirect, check_server_health, server_url
from cadgpt_agent.logging_utils import get_log_path, tail_file
from cadgpt_agent.updater import extract_expected_sha256, select_platform_asset


class BackupHelpersTests(unittest.TestCase):
    def test_create_backup_returns_none_when_file_missing(self):
        with tempfile.TemporaryDirectory() as td:
            self.assertIsNone(create_timestamped_backup(Path(td) / "missing.FCStd"))

    def test_create_and_restore_backup_with_collision_avoidance(self):
        with tempfile.TemporaryDirectory() as td:
            target = Path(td) / "part.FCStd"
            target.write_bytes(b"original-cad-bytes")
            with patch("cadgpt_agent.backup.time.time", return_value=1700000000):
                bak1 = create_timestamped_backup(target)
                bak2 = create_timestamped_backup(target)
            self.assertIsNotNone(bak1)
            self.assertIsNotNone(bak2)
            self.assertNotEqual(bak1, bak2)
            self.assertTrue(bak1.name.endswith(".1700000000.bak"))
            self.assertTrue(bak2.name.endswith(".1700000000_1.bak"))

            target.write_bytes(b"corrupted")
            self.assertTrue(restore_backup(bak1, target))
            self.assertEqual(target.read_bytes(), b"original-cad-bytes")
            self.assertFalse(restore_backup(None, target))


class HttpClientTests(unittest.TestCase):
    def test_server_url_validation(self):
        self.assertEqual(server_url("https://cad.example.com/"), "https://cad.example.com")
        self.assertEqual(server_url("http://127.0.0.1:3000"), "http://127.0.0.1:3000")
        for bad in ("", "   ", "http://remote.example.com", "https://user:pass@cad.example.com", "https://cad.example.com/path"):
            with self.assertRaises(ValueError):
                server_url(bad)

    def test_no_redirect_refuses_all_redirects(self):
        handler = NoRedirect()
        self.assertIsNone(handler.redirect_request(None, None, 302, "Found", {}, "https://evil.example"))

    def test_check_server_health_handles_none_and_reachable(self):
        empty = check_server_health(None)
        self.assertFalse(empty["reachable"])
        self.assertIsNone(empty["url"])

        mock_resp = MagicMock()
        mock_resp.status = 200
        mock_resp.read.return_value = b'{"status": "ok"}'
        mock_resp.__enter__.return_value = mock_resp
        with patch("urllib.request.urlopen", return_value=mock_resp):
            info = check_server_health("https://cad.example.com")
        self.assertTrue(info["reachable"])
        self.assertTrue(info["tls"])
        self.assertEqual(info["status"], "ok")


class ConfigAndCredentialTests(unittest.TestCase):
    def test_config_roundtrip_and_corrupt_recovery(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            self.assertEqual(load_config(root), {})
            save_config(root, {"server": "https://cad.example.com", "deviceId": "dev-1"})
            self.assertEqual(load_config(root)["deviceId"], "dev-1")
            (root / "config.json").write_text("{corrupt-json", encoding="utf-8")
            self.assertEqual(load_config(root), {})

    def test_credential_file_permissions_lookup_and_delete(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            server = "https://cad.example.com"
            save_credential(root, server, "secret-token", use_file=True)
            cred_file = root / "credential.json"
            self.assertTrue(cred_file.is_file())
            self.assertEqual(load_file_credential_strict(root, server), "secret-token")

            with patch("cadgpt_agent.config.keyring.get_password", return_value=None):
                res = lookup_credential(root, server)
            self.assertEqual(res, CredentialLookup(credential="secret-token", source="file"))
            self.assertTrue(res.found)

            if os.name != "nt":
                cred_file.chmod(0o644)
                with self.assertRaises(RuntimeError):
                    load_file_credential_strict(root, server)

            with patch("cadgpt_agent.config.keyring.delete_password"):
                delete_credential(root, server)
            self.assertFalse(cred_file.exists())


class LoggingUtilsTests(unittest.TestCase):
    def test_get_log_path_legacy_and_default(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            self.assertEqual(get_log_path(root), root / "logs" / "cadengine.log")
            (root / "logs").mkdir()
            (root / "logs" / "agent.log").write_text("legacy\n", encoding="utf-8")
            self.assertEqual(get_log_path(root), root / "logs" / "agent.log")

    def test_tail_file_prints_last_n_lines(self):
        with tempfile.TemporaryDirectory() as td:
            log = Path(td) / "cadengine.log"
            log.write_text("l1\nl2\nl3\nl4\n", encoding="utf-8")
            out = io.StringIO()
            with patch("sys.stdout", out):
                tail_file(log, n=2, follow=False)
            self.assertEqual(out.getvalue(), "l3\nl4\n")


class UpdaterHelpersTests(unittest.TestCase):
    def test_select_platform_asset_and_sha256_parsing(self):
        assets = [
            {"name": "SHA256SUMS.txt", "browser_download_url": "https://example/sums"},
            {"name": "cadengine-linux-x64", "browser_download_url": "https://example/linux"},
            {"name": "cadengine-macos-arm64", "browser_download_url": "https://example/mac"},
            {"name": "cadengine-windows-x64.exe", "browser_download_url": "https://example/win"},
        ]
        self.assertEqual(select_platform_asset(assets, "Darwin")["name"], "cadengine-macos-arm64")
        self.assertEqual(select_platform_asset(assets, "Linux")["name"], "cadengine-linux-x64")
        self.assertEqual(select_platform_asset(assets, "Windows")["name"], "cadengine-windows-x64.exe")

        sums = "abc123  cadengine-linux-x64\ndef456  *cadengine-macos-arm64\n"
        self.assertEqual(extract_expected_sha256(sums, "cadengine-linux-x64"), "abc123")
        self.assertEqual(extract_expected_sha256(sums, "cadengine-macos-arm64"), "def456")
        self.assertIsNone(extract_expected_sha256(sums, "missing"))


class ExecutorValidationAndDiagnosticsTests(unittest.TestCase):
    def test_validate_rejects_non_dict_missing_id_and_bad_expires(self):
        with self.assertRaises(ValueError):
            validate("not-a-dict")  # type: ignore[arg-type]
        with self.assertRaises(ValueError):
            validate({"expires": time.time() * 1000 + 60000, "confirmed": True})
        with self.assertRaises(ValueError):
            validate({"id": str(uuid.uuid4()), "expires": "soon", "confirmed": True})
        with self.assertRaises(ValueError):
            validate({"id": str(uuid.uuid4()), "expires": True, "confirmed": True})

    def test_execute_reports_custom_timeout_and_missing_output_reason(self):
        cads = [{"id": "fc-1", "name": "FreeCAD", "path": "/bin/FreeCADCmd", "executable": True}]
        job = {
            "id": str(uuid.uuid4()),
            "cadId": "fc-1",
            "type": "create_box",
            "length": 10,
            "width": 10,
            "height": 10,
            "confirmed": True,
            "expires": time.time() * 1000 + 60000,
        }
        with tempfile.TemporaryDirectory() as td:
            mock_proc = MagicMock()
            mock_proc.stdout.read.return_value = b""
            mock_proc.wait.side_effect = [subprocess.TimeoutExpired(cmd=["FreeCADCmd"], timeout=30), -9]
            with patch("cadgpt_agent.executor.subprocess.Popen", return_value=mock_proc):
                with self.assertRaises(RuntimeError) as ctx:
                    execute(job, cads, td, timeout=30)
            self.assertIn("30-second", str(ctx.exception))

        job["id"] = str(uuid.uuid4())
        with tempfile.TemporaryDirectory() as td:
            mock_proc = MagicMock()
            mock_proc.stdout.read.return_value = b""
            mock_proc.wait.return_value = 0  # Exited 0 without creating design.FCStd
            with patch("cadgpt_agent.executor.subprocess.Popen", return_value=mock_proc):
                with self.assertRaises(RuntimeError) as ctx:
                    execute(job, cads, td)
            self.assertIn("expected output design.FCStd not produced", str(ctx.exception))


class FreecadWorkerGeometryHardeningTests(unittest.TestCase):
    def test_clean_2d_loop_deduplicates_and_rejects_degenerate_polygons(self):
        cleaned = freecad_worker._clean_2d_loop(
            [(0, 0), (0, 0), (10, 0), (10, 10), (0, 10), (0, 0)],
            "points",
        )
        self.assertEqual(cleaned, [(0, 0), (10, 0), (10, 10), (0, 10)])

        with self.assertRaises(ValueError):
            freecad_worker._clean_2d_loop([(0, 0), (5, 0), (10, 0)], "points")
        with self.assertRaises(ValueError):
            freecad_worker._clean_2d_loop([(1, 1), (1, 1), (2, 2)], "points")

    def test_clean_3d_loop_deduplicates_and_rejects_too_few_points(self):
        cleaned = freecad_worker._clean_3d_loop(
            [(0, 0, 0), (10, 0, 0), (10, 0, 0), (0, 10, 0), (0, 0, 0)],
            "sections[0]",
        )
        self.assertEqual(cleaned, [(0, 0, 0), (10, 0, 0), (0, 10, 0)])
        with self.assertRaises(ValueError):
            freecad_worker._clean_3d_loop([(0, 0, 0), (0, 0, 0), (1, 0, 0)], "sections[0]")

    def test_validate_edge_indices_deduplicates_and_rejects_bools(self):
        self.assertEqual(freecad_worker._validate_edge_indices([3, 1, 3, 2, 1]), [3, 1, 2])
        self.assertIsNone(freecad_worker._validate_edge_indices(None))
        with self.assertRaises(ValueError):
            freecad_worker._validate_edge_indices([True, 1])

    def test_extrude_polygon_rejects_collinear_points_before_freecad_import(self):
        with self.assertRaises(ValueError) as ctx:
            freecad_worker._extrude_polygon(
                {"points": [[0, 0], [5, 0], [10, 0]], "depth": 5, "plane": "XY"},
                None,
            )
        self.assertIn("degenerate", str(ctx.exception))


class BlenderWorkerHardeningTests(unittest.TestCase):
    def test_bool_subdivisions_and_self_boolean_rejected(self):
        with self.assertRaises(ValueError):
            blender_worker.create_blender_mesh(
                {"confirmed": True, "primitive_type": "cube", "subdivisions": True},
                None,
                Path("."),
            )
        with self.assertRaises(ValueError):
            blender_worker.extrude_subdivide_mesh(
                {
                    "confirmed": True,
                    "object_name": "Cube",
                    "extrude_distance": 1.0,
                    "subdivision_levels": True,
                },
                None,
                Path("."),
            )
        with self.assertRaises(ValueError) as ctx:
            blender_worker.boolean_blender_mesh(
                {
                    "confirmed": True,
                    "target_object": "Cube",
                    "tool_object": "Cube",
                    "operation": "union",
                },
                None,
                Path("."),
            )
        self.assertIn("different objects", str(ctx.exception))

    def test_compute_world_normal_unit_length_and_degenerate_fallback(self):
        n = blender_worker._compute_world_normal(
            (0.0, 0.0, 0.0), (10.0, 0.0, 0.0), (0.0, 10.0, 0.0), (1.0, 0.0, 0.0)
        )
        self.assertAlmostEqual(n[0], 0.0)
        self.assertAlmostEqual(n[1], 0.0)
        self.assertAlmostEqual(n[2], 1.0)
        self.assertAlmostEqual(math.sqrt(sum(c * c for c in n)), 1.0)

        deg = blender_worker._compute_world_normal(
            (0.0, 0.0, 0.0), (5.0, 0.0, 0.0), (10.0, 0.0, 0.0), (0.0, 1.0, 0.0)
        )
        self.assertEqual(deg, (0.0, 1.0, 0.0))


class GuiAssetsTests(unittest.TestCase):
    def test_install_guides_across_platforms(self):
        for os_name in ("Windows", "Darwin", "Linux"):
            with patch("cadgpt_agent.gui_assets.platform.system", return_value=os_name):
                fc = get_install_guide_for_system()
                bl = get_blender_install_guide_for_system()
                self.assertIn("cmd", fc)
                self.assertIn("url", fc)
                self.assertIn("cmd", bl)
                self.assertIn("url", bl)


if __name__ == "__main__":
    unittest.main()
