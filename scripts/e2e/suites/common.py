"""Shared execution helpers for E2E test suites."""
from __future__ import annotations

import json
import os
import subprocess
import urllib.error
import urllib.request
import zipfile
from contextlib import contextmanager
from dataclasses import dataclass
import shutil
import tempfile
from typing import Any, Dict, List, Optional, Tuple


@dataclass
class RunContext:
    base_url: str
    data_dir: str
    out_dir: str
    fixtures_dir: str
    repo_root: str
    headed: bool = False
    cdp_url: Optional[str] = None
    bridge_token: Optional[str] = None
    blender_bin: Optional[str] = None
    require_blender: bool = False
    external_url: bool = False


def http_request(url: str, method: str = "GET", headers: Optional[Dict[str, str]] = None, body: Optional[bytes] = None) -> Tuple[int, Dict[str, str], bytes]:
    req = urllib.request.Request(url, data=body, method=method)
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            hdrs = {k.lower(): v for k, v in resp.headers.items()}
            return resp.status, hdrs, resp.read()
    except urllib.error.HTTPError as err:
        hdrs = {k.lower(): v for k, v in (err.headers.items() if err.headers else [])}
        return err.code, hdrs, err.read()


def verify_glb_file_cli(repo_root: str, glb_path: str, expect_mat: Optional[List[str]] = None, expect_images: bool = False) -> Dict[str, Any]:
    script = os.path.join(repo_root, "scripts", "e2e", "verify_glb.mjs")
    cmd = ["node", script, glb_path, "--json"]
    if expect_mat:
        cmd.append(f"--expect-mat={','.join(expect_mat)}")
    if expect_images:
        cmd.append("--expect-images")
    proc = subprocess.run(cmd, cwd=repo_root, capture_output=True, text=True, timeout=60)
    try:
        parsed = json.loads(proc.stdout) if proc.stdout.strip() else {"ok": False, "errors": [proc.stderr.strip()]}
    except Exception:
        parsed = {"ok": False, "errors": [proc.stdout, proc.stderr]}
    if proc.returncode != 0 or not parsed.get("ok"):
        raise AssertionError(f"GLB verification failed for {glb_path}: {parsed.get('errors')}")
    return parsed


def verify_glb_blender_cli(ctx: RunContext, glb_path: str, tag: str) -> Optional[Dict[str, Any]]:
    if not ctx.blender_bin:
        if ctx.require_blender:
            raise AssertionError("Blender binary requested (--require-blender) but not found")
        return None
    script = os.path.join(ctx.repo_root, "scripts", "e2e", "verify_glb_blender.py")
    out_dir = os.path.join(ctx.out_dir, "blender", tag)
    os.makedirs(out_dir, exist_ok=True)
    cmd = [ctx.blender_bin, "-b", "--factory-startup", "--python", script, "--", glb_path, out_dir]
    proc = subprocess.run(cmd, cwd=ctx.repo_root, capture_output=True, text=True, timeout=180)
    if proc.returncode != 0:
        raise AssertionError(f"Blender GLB audit failed ({glb_path}): {proc.stderr[-600:] or proc.stdout[-600:]}")
    report_path = os.path.join(out_dir, "blender_audit.json")
    if not os.path.exists(report_path):
        raise AssertionError(f"Blender audit report missing at {report_path}")
    with open(report_path, "r", encoding="utf-8") as f:
        return json.load(f)


def verify_lod_zip(ctx: RunContext, zip_path: str, tag: str) -> List[int]:
    with open(zip_path, "rb") as f:
        magic = f.read(2)
    if magic != b"PK":
        raise AssertionError(f"LOD ZIP {zip_path} does not start with PK signature (got {magic!r})")
    extract_dir = os.path.join(ctx.out_dir, "unzipped", tag)
    os.makedirs(extract_dir, exist_ok=True)
    tris_by_lod: List[int] = []
    with zipfile.ZipFile(zip_path, "r") as zf:
        glb_names = sorted([n for n in zf.namelist() if n.lower().endswith(".glb")])
        if len(glb_names) != 4:
            raise AssertionError(f"Expected 4 LOD GLBs in {zip_path}, found {glb_names}")
        for name in glb_names:
            out_glb = zf.extract(name, extract_dir)
            res = verify_glb_file_cli(ctx.repo_root, out_glb)
            tris_by_lod.append(int(res["stageB"]["totalTriangles"]))
    if not (tris_by_lod[0] >= tris_by_lod[1] >= tris_by_lod[2] >= tris_by_lod[3] > 0):
        raise AssertionError(f"LOD triangle counts not monotonically non-increasing: {tris_by_lod}")
    if not (tris_by_lod[0] > tris_by_lod[3]):
        raise AssertionError(f"Expected LOD0 > LOD3 strictly, got {tris_by_lod}")
    return tris_by_lod


def verify_split_gltf_zip(ctx: RunContext, zip_path: str, tag: str) -> Dict[str, Any]:
    with open(zip_path, "rb") as f:
        if f.read(2) != b"PK":
            raise AssertionError(f"Split glTF ZIP {zip_path} missing PK signature")
    extract_dir = os.path.join(ctx.out_dir, "unzipped", tag)
    os.makedirs(extract_dir, exist_ok=True)
    with zipfile.ZipFile(zip_path, "r") as zf:
        zf.extractall(extract_dir)
        names = zf.namelist()
    gltf_files = [n for n in names if n.lower().endswith(".gltf")]
    if not gltf_files:
        raise AssertionError(f"No .gltf file inside split bundle {zip_path}: {names}")
    gltf_path = os.path.join(extract_dir, gltf_files[0])
    gltf_dir = os.path.dirname(gltf_path)
    with open(gltf_path, "r", encoding="utf-8") as f:
        gltf_json = json.load(f)
    for buf in gltf_json.get("buffers", []):
        uri = buf.get("uri")
        if uri and not uri.startswith("data:"):
            target = os.path.join(gltf_dir, uri)
            if not os.path.exists(target) or os.path.getsize(target) == 0:
                raise AssertionError(f"Missing/empty external buffer URI {uri} in split glTF bundle")
    png_count = 0
    for img in gltf_json.get("images", []):
        uri = img.get("uri")
        if uri and not uri.startswith("data:"):
            target = os.path.join(gltf_dir, uri)
            if not os.path.exists(target):
                raise AssertionError(f"Missing external image URI {uri} in split glTF bundle")
            with open(target, "rb") as pf:
                if pf.read(8) != b"\x89PNG\r\n\x1a\n":
                    raise AssertionError(f"Split texture {uri} does not have valid PNG header")
            png_count += 1
    return {"gltf": gltf_files[0], "pngCount": png_count, "files": names}


def attach_error_listeners(page) -> List[str]:
    errors: List[str] = []
    page.on("pageerror", lambda err: errors.append(f"pageerror: {err}"))
    def on_console(msg):
        if msg.type == "error":
            text = msg.text
            # Ignore expected failed resource fetches if testing offline / intentional error cases
            errors.append(f"console.error: {text}")
    page.on("console", on_console)
    return errors


@contextmanager
def preserve_temp_data_dir(ctx: RunContext):
    """Snapshot and restore ctx.data_dir around mutating tests so shared temp dataDir stays clean."""
    if ctx.external_url or not ctx.data_dir or not os.path.isdir(ctx.data_dir):
        yield
        return
    backup_root = tempfile.mkdtemp(prefix="veg-e2e-snap-")
    try:
        for sub in ("user-presets", "user-textures"):
            src = os.path.join(ctx.data_dir, sub)
            if os.path.exists(src):
                shutil.copytree(src, os.path.join(backup_root, sub))
        yield
    finally:
        for sub in ("user-presets", "user-textures"):
            dst = os.path.join(ctx.data_dir, sub)
            snap = os.path.join(backup_root, sub)
            if os.path.exists(dst):
                shutil.rmtree(dst, ignore_errors=True)
            if os.path.exists(snap):
                shutil.copytree(snap, dst)
        shutil.rmtree(backup_root, ignore_errors=True)


class _CdpPageContextWrapper:
    """Wraps Electron CDP default BrowserContext so close() does not kill the Electron app."""

    def __init__(self, page, close_page: bool = True):
        self._page = page
        self._close_page = close_page

    def close(self):
        if self._close_page:
            try:
                self._page.close()
            except Exception:
                pass


def open_page(browser, url: str, viewport: Tuple[int, int] = (1440, 900)):
    is_cdp = bool(getattr(browser, "_is_cdp", False))
    if is_cdp and getattr(browser, "contexts", None):
        ctx0 = browser.contexts[0]
        close_page = True
        try:
            page = ctx0.new_page()
            try:
                page.set_viewport_size({"width": viewport[0], "height": viewport[1]})
            except Exception:
                pass
        except Exception:
            if ctx0.pages:
                page = ctx0.pages[0]
                close_page = False
            else:
                raise
        errors = attach_error_listeners(page)
        page.goto(url, wait_until="domcontentloaded", timeout=30000)
        return _CdpPageContextWrapper(page, close_page=close_page), page, errors

    try:
        context = browser.new_context(viewport={"width": viewport[0], "height": viewport[1]}, accept_downloads=True)
        page = context.new_page()
        errors = attach_error_listeners(page)
        page.goto(url, wait_until="domcontentloaded", timeout=30000)
        return context, page, errors
    except Exception:
        if getattr(browser, "contexts", None):
            ctx0 = browser.contexts[0]
            page = ctx0.pages[0] if ctx0.pages else ctx0.new_page()
            errors = attach_error_listeners(page)
            page.goto(url, wait_until="domcontentloaded", timeout=30000)
            return _CdpPageContextWrapper(page, close_page=False), page, errors
        raise
