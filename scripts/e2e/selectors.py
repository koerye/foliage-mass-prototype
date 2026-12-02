"""Centralized opaque-box DOM selector & interaction adapter for Vegetation Studio E2E.

All selectors derive from existing verified DOM contracts (broadleaf.html, scene.html,
ai.html, glb-export-ui.ts, preset-library.ts, editor-ui.ts) and PROJECT.md Interface
Contracts. Never bypasses UI contracts or mutates source files.
"""
from __future__ import annotations

import base64
import io
import json
import os
import re
import time
from typing import Any, Dict, List, Optional, Tuple

from PIL import Image


ECO_LABELS = {
    "all": "全部",
    "forest": "森林",
    "terrestrial": "陆地",
    "aquatic": "水植物",
    "vine": "藤蔓",
    "rock": "岩石",
}

UNDERWATER_PRESET_IDS = [
    "underwater-kelp-tall",
    "underwater-kelp-broad",
    "underwater-kelp-sand",
    "underwater-coral-green",
    "underwater-coral-pink",
    "underwater-coral-violet",
    "underwater-coral-vermilion",
    "underwater-sponge-blue",
    "underwater-sponge-orange",
    "underwater-sponge-purple",
]

VINE_SHOWCASE_IDS = ["vine-tree", "vine-rock", "vine-wall"]


def decode_data_url_png(data_url: str) -> Image.Image:
    if not isinstance(data_url, str) or not data_url.startswith("data:image/png;base64,"):
        raise AssertionError(f"Expected PNG data URL, got: {str(data_url)[:80]!r}")
    raw = base64.b64decode(data_url.split(",", 1)[1])
    if raw[:8] != b"\x89PNG\r\n\x1a\n":
        raise AssertionError("Decoded snapshot does not start with PNG magic bytes")
    return Image.open(io.BytesIO(raw))


def assert_image_non_blank(img: Image.Image, label: str = "canvas", min_unique_colors: int = 8) -> Dict[str, Any]:
    w, h = img.size
    if w <= 0 or h <= 0:
        raise AssertionError(f"{label} image has zero dimensions: {w}x{h}")
    rgb = img.convert("RGB")
    extrema = rgb.getextrema()
    channel_spans = [hi - lo for lo, hi in extrema]
    if max(channel_spans) < 5:
        raise AssertionError(f"{label} appears uniform/blank (RGB channel spans={channel_spans})")
    colors = rgb.getcolors(maxcolors=256)
    if colors is not None and len(colors) < min_unique_colors:
        raise AssertionError(f"{label} has too few distinct colors ({len(colors)} < {min_unique_colors})")
    return {"width": w, "height": h, "channelSpans": channel_spans}


def images_differ(img_a: Image.Image, img_b: Image.Image, threshold: float = 1.5) -> Tuple[bool, float]:
    a = img_a.convert("RGB").resize((160, 120))
    b = img_b.convert("RGB").resize((160, 120))
    pa = list(a.getdata())
    pb = list(b.getdata())
    total = 0.0
    for (r1, g1, b1), (r2, g2, b2) in zip(pa, pb):
        total += abs(r1 - r2) + abs(g1 - g2) + abs(b1 - b2)
    mean_diff = total / (len(pa) * 3.0)
    return mean_diff >= threshold, mean_diff


class StudioSelectors:
    """Opaque-box selectors & helpers for Tree Studio (/broadleaf.html)."""

    PRESET_SELECT = "#preset"
    SEED_INPUT = "#seed"
    RESEED_BTN = "#reseed"
    RESET_BTN = "#reset"
    WEBGL_ERROR = "#webgl"
    CANVAS = "#canvas canvas"
    TREE_TITLE = "#tree-title"
    TOAST = "#toast"

    STAT_BRANCHES = "#stat-branches"
    STAT_TWIGS = "#stat-twigs"
    STAT_LEAVES = "#stat-leaves"
    STAT_TRIANGLES = "#stat-triangles"
    STAT_MS = "#stat-ms"
    STAT_CALLS = "#stat-calls"

    WIND_TOGGLE = "#wind-toggle"
    LIGHTING_SELECT = "#lighting"
    PRESET_LIB_BTN = "#preset-lib"
    PRESET_LIB_COUNT = "#preset-lib-count"
    PRESET_SAVE_BTN = "#preset-save"
    TEX_LIB_BTN = "#tex-lib"
    TEX_LIB_COUNT = "#tex-lib-count"

    IMPORT_FILE_INPUT = "#file"
    IMPORT_BTN = "#import"
    EXPORT_JSON_BTN = "#json"
    EXPORT_PNG_BTN = "#png"
    EXPORT_PNG_ALPHA_BTN = "#png-alpha"
    EXPORT_GLB_BTN = "#glb"

    EDIT_TOGGLE = "#edit-toggle"
    EDIT_GROUP = "#edit-group"
    EDIT_UNDO_BTN = "#st-undo"

    # Preset Library drawer
    PL_DRAWER = "#preset-library-drawer"
    PL_CLOSE = "#pl-close"
    PL_SEARCH = "#pl-search"
    PL_COUNT = "#pl-count"
    PL_GRID = "#pl-grid"
    PL_EMPTY = "#pl-empty"
    PL_CAP_NAME = "#pl-cap-name"
    PL_SAVE_NEW = "#pl-save-new"
    PL_RESTORE_ORIG = "#pl-restore-orig"

    # GLB export popover
    GLB_POPOVER = "#glb-export-popover"
    GLB_OPT_MERGED = "#glb-opt-merged"
    GLB_OPT_SEPARATE = "#glb-opt-separate"
    GLB_OPT_NO_DECOR = "#glb-opt-no-decor"
    GLB_OPT_SUMMARY = "#glb-opt-summary"
    GLB_OPT_CONFIRM = "#glb-opt-confirm"
    GLB_OPT_LOD_ZIP = "#glb-opt-lod-zip"
    GLB_POP_CLOSE = "#glb-pop-close"

    @staticmethod
    def wait_ready(page, timeout_ms: int = 30000):
        page.wait_for_selector(StudioSelectors.CANVAS, state="visible", timeout=timeout_ms)
        page.wait_for_function(
            """() => {
                const s = window.__studio;
                if (!s || !s.stats || !(s.buildCount >= 1) || !(s.stats.triangles > 0)) return false;
                const el = document.querySelector('#stat-triangles');
                return el && el.textContent && el.textContent.trim() !== '—';
            }""",
            timeout=timeout_ms,
        )
        # Wait for async preset/texture/default-override stores and flush DOM subscribers
        page.evaluate(
            """async (timeoutMs) => {
                const s = window.__studio;
                if (!s) return;
                const tasks = [];
                if (s.presets?.store?.ready) tasks.push(s.presets.store.ready());
                if (s.textures?.store?.ready) tasks.push(s.textures.store.ready());
                if (s.presets?.defaultOverridesReady) tasks.push(s.presets.defaultOverridesReady());
                if (tasks.length > 0) {
                    let timer;
                    try {
                        await Promise.race([
                            Promise.all(tasks),
                            new Promise((_, reject) => {
                                timer = setTimeout(() => reject(new Error(`Studio store readiness timed out after ${timeoutMs}ms`)), timeoutMs);
                            }),
                        ]);
                    } finally {
                        clearTimeout(timer);
                    }
                }
                await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            }""",
            timeout_ms,
        )
        # Ensure WebGL banner is hidden
        if page.locator(StudioSelectors.WEBGL_ERROR).is_visible():
            raise AssertionError("WebGL error banner #webgl is visible on Tree Studio")

    @staticmethod
    def parse_int_stat(page, selector: str) -> int:
        raw = page.locator(selector).inner_text().strip()
        digits = re.sub(r"[^\d]", "", raw)
        if not digits:
            raise AssertionError(f"Expected numeric stat in {selector}, got {raw!r}")
        return int(digits)

    @staticmethod
    def get_preset_options(page, include_custom: bool = True) -> List[Dict[str, str]]:
        return page.evaluate(
            """(includeCustom) => {
                const sel = document.querySelector('#preset');
                if (!sel) return [];
                const out = [];
                for (const opt of sel.querySelectorAll('option')) {
                    if (!includeCustom && opt.value.startsWith('custom:')) continue;
                    const cs = getComputedStyle(opt);
                    if (opt.hidden || opt.disabled || cs.display === 'none') continue;
                    const grp = opt.parentElement && opt.parentElement.tagName === 'OPTGROUP' ? opt.parentElement : null;
                    if (grp && (grp.hidden || getComputedStyle(grp).display === 'none')) continue;
                    out.push({ value: opt.value, label: (opt.textContent || '').trim(), group: grp ? grp.label : '' });
                }
                return out;
            }""",
            include_custom,
        )

    @staticmethod
    def locate_eco_filter_bar(page):
        """Find R1 ecological filter buttons above #preset in Tree Studio."""
        candidates = [
            "#eco-filter-bar [data-eco-filter]",
            "#form [data-eco-filter]",
            "#form [data-eco]",
            "#panel [data-eco-filter]",
            "#panel [data-eco]",
            ".eco-filter-bar button",
            "[aria-label*='生态'] button",
        ]
        for sel in candidates:
            loc = page.locator(sel)
            if loc.count() >= 4:
                return loc
        # Fallback: inspect buttons inside #form/#panel matching eco labels
        found = page.evaluate(
            """() => {
                const labels = new Set(['全部', '森林', '陆地', '水植物', '藤蔓']);
                const panel = document.querySelector('#panel') || document.querySelector('#form');
                if (!panel) return 0;
                let hits = 0;
                for (const b of panel.querySelectorAll('button')) {
                    const txt = (b.textContent || '').trim();
                    for (const l of labels) {
                        if (txt === l || txt.endsWith(l) || txt.includes(l)) { hits++; break; }
                    }
                }
                return hits;
            }"""
        )
        if found >= 4:
            return page.locator("#panel button, #form button")
        raise AssertionError(
            "Missing R1 ecological filter bar in Tree Studio (#panel/#form above #preset); "
            "expected filter controls for 全部/森林/陆地/水植物/藤蔓"
        )

    @staticmethod
    def click_eco_filter(page, eco_key: str):
        label = ECO_LABELS[eco_key]
        # Try explicit data attributes first
        for attr in ("data-eco-filter", "data-eco", "data-category"):
            loc = page.locator(f"#form [{attr}='{eco_key}'], #panel [{attr}='{eco_key}']")
            if loc.count() > 0:
                loc.first.click()
                page.wait_for_timeout(120)
                return
        # Ensure bar exists at all before text match
        StudioSelectors.locate_eco_filter_bar(page)
        btn = page.locator("#panel button, #form button").filter(has_text=label)
        if btn.count() == 0:
            raise AssertionError(f"R1 Tree Studio ecological filter button for '{label}' ({eco_key}) not found")
        btn.first.click()
        page.wait_for_timeout(120)

    @staticmethod
    def locate_drawer_eco_filter(page, eco_key: str):
        label = ECO_LABELS[eco_key]
        for attr in ("data-pl-eco", "data-eco-filter", "data-eco"):
            loc = page.locator(f"#preset-library-drawer [{attr}='{eco_key}']")
            if loc.count() > 0:
                return loc.first
        loc = page.locator("#preset-library-drawer button").filter(has_text=label)
        if loc.count() > 0:
            return loc.first
        raise AssertionError(
            f"Missing R1 ecological filter chip '{label}' ({eco_key}) inside #preset-library-drawer"
        )

    @staticmethod
    def select_preset(page, preset_id: str):
        has_opt = page.evaluate(
            """(pid) => {
                const sel = document.querySelector('#preset');
                return Boolean(sel && Array.from(sel.options).some(o => o.value === pid));
            }""",
            preset_id,
        )
        if not has_opt:
            raise AssertionError(f"Preset '{preset_id}' is not present in Tree Studio #preset dropdown")
        prev_builds = page.evaluate("() => window.__studio?.buildCount || 0")
        page.select_option(StudioSelectors.PRESET_SELECT, preset_id)
        page.wait_for_function(
            """(prev) => window.__studio && window.__studio.buildCount > prev && window.__studio.stats?.triangles > 0""",
            arg=prev_builds,
            timeout=15000,
        )

    @staticmethod
    def find_vine_preset_id(page) -> str:
        opts = StudioSelectors.get_preset_options(page, include_custom=False)
        for o in opts:
            if "vine" in o["value"].lower() or "藤" in o["label"]:
                return o["value"]
        # Also check via window.__studio.listPresets()
        listed = page.evaluate("() => window.__studio?.listPresets?.() || []")
        for item in listed:
            if item.get("kind") == "vine" or "vine" in str(item.get("id", "")).lower():
                return item["id"]
        raise AssertionError("Missing R3 climbing vine preset (kind='vine') in Tree Studio #preset")

    @staticmethod
    def _read_spec_path(page, path: str):
        return page.evaluate(
            """(p) => {
                let cur = window.__studio?.spec;
                for (const k of p.split('.')) {
                    if (cur == null) return undefined;
                    cur = cur[k];
                }
                return cur;
            }""",
            path,
        )

    @staticmethod
    def set_param(page, path: str, value: Any, wait_rebuild: bool = True):
        loc = page.locator(f"#panel [data-path='{path}']:is(input, select)")
        if loc.count() == 0:
            raise AssertionError(f"Inspector control [data-path='{path}'] not found in #panel")
        prev_builds = page.evaluate("() => window.__studio?.buildCount || 0")
        el = loc.first
        tag = el.evaluate("e => e.tagName.toLowerCase()")
        itype = el.evaluate("e => (e.getAttribute('type') || '').toLowerCase()")
        if tag == "select":
            el.select_option(str(value))
        elif itype == "checkbox":
            checked = bool(value)
            if el.is_checked() != checked:
                el.click()
        else:
            # Range / number / color input: set value and dispatch input + change
            el.evaluate(
                """(node, val) => {
                    node.value = String(val);
                    node.dispatchEvent(new Event('input', { bubbles: true }));
                    node.dispatchEvent(new Event('change', { bubbles: true }));
                }""",
                value,
            )
        if wait_rebuild:
            page.wait_for_function(
                """(prev) => window.__studio && window.__studio.buildCount > prev""",
                arg=prev_builds,
                timeout=10000,
            )
        else:
            page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
        page.wait_for_timeout(120)
        actual = StudioSelectors._read_spec_path(page, path)
        if isinstance(value, bool):
            if bool(actual) is not value:
                raise AssertionError(f"Spec param '{path}' did not update to {value!r} (got {actual!r})")
        elif isinstance(value, (int, float)):
            if actual is None or abs(float(actual) - float(value)) > max(1e-3, abs(float(value)) * 1e-3):
                raise AssertionError(f"Spec param '{path}' did not update to {value!r} (got {actual!r})")
        else:
            if str(actual).lower() != str(value).lower():
                raise AssertionError(f"Spec param '{path}' did not update to {value!r} (got {actual!r})")

    @staticmethod
    def locate_host_file_input(page):
        selectors = [
            "#vine-host-file",
            "#host-glb-file",
            "input[type='file'][data-vine-host]",
            "input[type='file'][accept*='.glb']",
            "input[type='file'][accept*='gltf']",
        ]
        for sel in selectors:
            loc = page.locator(sel)
            if loc.count() > 0:
                return loc.first
        raise AssertionError(
            "Missing R3 .glb/.gltf host upload input (expected input[type='file'][accept*='.glb']) in Tree Studio"
        )

    @staticmethod
    def enter_vine_path_edit(page):
        edit_btn = page.locator(StudioSelectors.EDIT_TOGGLE)
        if edit_btn.count() == 0:
            raise AssertionError("Missing #edit-toggle button in Tree Studio")
        if edit_btn.get_attribute("aria-pressed") != "true":
            edit_btn.click()
            page.wait_for_timeout(120)
        tab_selectors = [
            "[data-edit-sub='vine-path']",
            "[data-edit-sub='vine']",
            "#edit-group button:has-text('藤蔓路径')",
            "#edit-group button:has-text('路径')",
        ]
        for sel in tab_selectors:
            loc = page.locator(sel)
            if loc.count() > 0:
                loc.first.click()
                page.wait_for_timeout(150)
                return loc.first
        raise AssertionError(
            "Missing R3 interactive vine-path edit sub-mode tab ([data-edit-sub='vine-path']) in #edit-group"
        )

    @staticmethod
    def open_glb_popover(page):
        pop = page.locator(StudioSelectors.GLB_POPOVER)
        if not pop.is_visible():
            page.click(StudioSelectors.EXPORT_GLB_BTN)
            pop.wait_for(state="visible", timeout=5000)

    @staticmethod
    def download_glb(page, out_dir: str, separate: bool = False, no_decor: bool = False, fmt: str = "glb") -> str:
        StudioSelectors.open_glb_popover(page)
        if fmt != "glb":
            page.click(f"#glb-export-popover [data-exp-fmt='{fmt}']")
            page.wait_for_timeout(100)
        if separate:
            cb = page.locator(StudioSelectors.GLB_OPT_SEPARATE)
            if not cb.is_checked():
                cb.click()
        else:
            cb = page.locator(StudioSelectors.GLB_OPT_MERGED)
            if not cb.is_checked():
                cb.click()
        decor_cb = page.locator(StudioSelectors.GLB_OPT_NO_DECOR)
        if decor_cb.is_checked() != no_decor:
            decor_cb.click()
        page.wait_for_timeout(100)
        with page.expect_download(timeout=30000) as dl_info:
            page.click(StudioSelectors.GLB_OPT_CONFIRM)
        dl = dl_info.value
        dest = os.path.join(out_dir, dl.suggested_filename)
        dl.save_as(dest)
        return dest

    @staticmethod
    def download_lod_zip(page, out_dir: str) -> str:
        StudioSelectors.open_glb_popover(page)
        btn = page.locator(StudioSelectors.GLB_OPT_LOD_ZIP)
        if btn.count() == 0 or not btn.is_visible():
            raise AssertionError("Missing #glb-opt-lod-zip button in GLB export popover")
        with page.expect_download(timeout=60000) as dl_info:
            btn.click()
        dl = dl_info.value
        dest = os.path.join(out_dir, dl.suggested_filename)
        dl.save_as(dest)
        return dest


class AssemblySelectors:
    """Opaque-box selectors & helpers for Scene Assembly Studio (/scene.html)."""

    CANVAS = ".as-stage #canvas canvas, #canvas canvas"
    WEBGL_ERROR = "#webgl"
    SCENE_TITLE = "#as-scene-title"
    TOAST = "#toast"

    STAT_ITEMS = "#stat-items"
    STAT_PLANTS = "#stat-plants"
    STAT_ROCKS = "#stat-rocks"
    STAT_TRIANGLES = "#stat-triangles"
    STAT_CALLS = "#stat-calls"

    SYNC_LIB_BTN = "#as-sync-lib-btn"
    PALETTE_SEARCH = "#as-palette-search"
    PALETTE_LIST = "#as-palette-list"
    PALETTE_ITEMS = "#as-palette-list .as-asset-btn"

    CASES_BTN = "#as-cases-btn"
    CASES_DRAWER = "#as-cases-drawer"
    CASES_CLOSE = "#as-cases-close"
    CASES_GRID = "#as-cases-grid"
    CASES_MINE_CNT = "#as-mine-cnt"
    CAP_NAME = "#as-cap-name"
    SAVE_NEW_BTN = "#as-save-new"

    SAVE_BTN = "#as-save-btn"
    CLEAR_BTN = "#as-clear-btn"
    WIND_BTN = "#as-wind-btn"
    DISTANT_LOD_BTN = "#as-distant-lod-btn"
    BACKDROP_SELECT = "#as-backdrop"

    TOOL_GROUND = "#as-tool-ground"
    TOOL_DUP = "#as-tool-dup"
    TOOL_FOCUS = "#as-tool-focus"
    TOOL_DEL = "#as-tool-del"
    TOOL_UNDO = "#as-tool-undo"
    TOOL_REDO = "#as-tool-redo"

    HIER_LIST = "#as-hier-list"
    HIER_ITEMS = "#as-hier-list .as-hier-item"
    SEL_CONTROLS = "#as-sel-controls"
    ACT_EDIT_TREE = "#as-act-edit-tree"
    ACT_DEL = "#as-act-del"
    EXPORT_GLB_BTN = "#glb"

    @staticmethod
    def wait_ready(page, timeout_ms: int = 30000):
        page.wait_for_selector(AssemblySelectors.CANVAS, state="visible", timeout=timeout_ms)
        page.wait_for_function(
            """async () => {
                if (!window.__sceneStudio || !window.__sceneStudio.ready) return false;
                await window.__sceneStudio.ready();
                const lp = document.querySelector('#as-load-progress');
                if (lp && !lp.hidden) return false;
                return Boolean(document.querySelector('#as-scene-title'));
            }""",
            timeout=timeout_ms,
        )
        page.wait_for_timeout(300)
        if page.locator(AssemblySelectors.WEBGL_ERROR).is_visible():
            raise AssertionError("WebGL error banner #webgl is visible on Scene Assembly")

    @staticmethod
    def parse_int_stat(page, selector: str) -> int:
        raw = page.locator(selector).inner_text().strip()
        digits = re.sub(r"[^\d]", "", raw)
        if not digits:
            raise AssertionError(f"Expected numeric stat in {selector}, got {raw!r}")
        return int(digits)

    @staticmethod
    def locate_palette_eco_strip(page):
        candidates = [
            ".as-panel [data-palette-eco]",
            ".as-panel [data-eco-filter]",
            ".as-panel [data-eco]",
            "[data-as-eco]",
        ]
        for sel in candidates:
            loc = page.locator(sel)
            if loc.count() >= 5:
                return loc
        found = page.evaluate(
            """() => {
                const labels = ['全部', '森林', '陆地', '水植物', '藤蔓', '岩石'];
                const panel = document.querySelector('.as-panel');
                if (!panel) return 0;
                let hits = 0;
                for (const b of panel.querySelectorAll('button')) {
                    if (b.hasAttribute('data-ptab')) continue;
                    const txt = (b.textContent || '').trim();
                    if (labels.some(l => txt === l || txt.includes(l))) hits++;
                }
                return hits;
            }"""
        )
        if found >= 5:
            return page.locator(".as-panel button:not([data-ptab])")
        raise AssertionError(
            "Missing R1 ecological filter strip (全部/森林/陆地/水植物/藤蔓/岩石) in Scene Assembly .as-panel"
        )

    @staticmethod
    def click_palette_eco(page, eco_key: str):
        label = ECO_LABELS[eco_key]
        for attr in ("data-palette-eco", "data-eco-filter", "data-eco", "data-as-eco"):
            loc = page.locator(f".as-panel [{attr}='{eco_key}']")
            if loc.count() > 0:
                loc.first.click()
                page.wait_for_timeout(120)
                return
        AssemblySelectors.locate_palette_eco_strip(page)
        btn = page.locator(".as-panel button:not([data-ptab])").filter(has_text=label)
        if btn.count() == 0:
            raise AssertionError(f"Missing Scene Assembly palette eco filter button '{label}' ({eco_key})")
        btn.first.click()
        page.wait_for_timeout(120)

    @staticmethod
    def open_cases_drawer(page, tab: str = "builtin"):
        drawer = page.locator(AssemblySelectors.CASES_DRAWER)
        if not drawer.is_visible():
            page.click(AssemblySelectors.CASES_BTN)
            drawer.wait_for(state="visible", timeout=5000)
        page.click(f"#as-cases-drawer [data-ctab='{tab}']")
        page.wait_for_timeout(150)

    @staticmethod
    def load_builtin_case(page, case_id: str):
        # Try quick pill first if visible
        pill = page.locator(f".as-case-pills button[data-quick-scene='{case_id}']")
        if pill.count() > 0 and pill.first.is_visible():
            pill.first.click()
        else:
            AssemblySelectors.open_cases_drawer(page, "builtin")
            card_btn = page.locator(f"#as-cases-grid [data-builtin-case='{case_id}'] button[data-cact='load-builtin']")
            if card_btn.count() == 0:
                raise AssertionError(
                    f"Built-in showcase '{case_id}' not found in #as-cases-drawer or .as-case-pills"
                )
            card_btn.first.click()
        page.wait_for_function(
            """() => {
                const lp = document.querySelector('#as-load-progress');
                return !lp || lp.hidden;
            }""",
            timeout=30000,
        )
        page.wait_for_timeout(450)

    @staticmethod
    def locate_host_file_input(page):
        selectors = [
            "#as-glb-host-file",
            "#as-host-file",
            ".as-panel input[type='file'][accept*='.glb']",
            "input[type='file'][accept*='.glb']",
        ]
        for sel in selectors:
            loc = page.locator(sel)
            if loc.count() > 0:
                return loc.first
        raise AssertionError(
            "Missing R3 .glb/.gltf host upload input (input[type='file'][accept*='.glb']) in Scene Assembly"
        )

    @staticmethod
    def download_glb(page, out_dir: str, separate: bool = False, no_decor: bool = False) -> str:
        return StudioSelectors.download_glb(page, out_dir, separate=separate, no_decor=no_decor, fmt="glb")


class AiSelectors:
    """Opaque-box selectors & helpers for AI Mode (/ai.html)."""

    CANVAS = "#canvas canvas"
    WEBGL_ERROR = "#webgl"
    DROP_EMPTY = "#ai-drop-empty"
    SHOWCASE_TOP_BTN = "#ai-showcase-top"
    CLEAR_BTN = "#ai-clear"
    PRESET_LIB_BTN = "#preset-lib"
    ADD_KIND_SELECT = "#ai-add-kind"
    ADD_PART_BTN = "#ai-add-part"
    JSON_TEXT = "#ai-json-text"
    APPLY_JSON_BTN = "#ai-apply-json"
    EXPORT_GLB_BTN = "#glb"
    TOAST = "#toast"

    @staticmethod
    def wait_ready(page, timeout_ms: int = 30000):
        page.wait_for_selector(AiSelectors.CANVAS, state="visible", timeout=timeout_ms)
        page.wait_for_function("() => Boolean(window.__aiStudio && window.__aiStudio.schema)", timeout=timeout_ms)
        page.evaluate(
            """async (timeoutMs) => {
                const ai = window.__aiStudio;
                if (!ai) return;
                const tasks = [];
                if (ai.presets?.store?.ready) tasks.push(ai.presets.store.ready());
                if (ai.presets?.showcaseStore?.ready) tasks.push(ai.presets.showcaseStore.ready());
                if (ai.textures?.store?.ready) tasks.push(ai.textures.store.ready());
                if (tasks.length > 0) {
                    let timer;
                    try {
                        await Promise.race([
                            Promise.all(tasks),
                            new Promise((_, reject) => {
                                timer = setTimeout(() => reject(new Error(`AI Studio store readiness timed out after ${timeoutMs}ms`)), timeoutMs);
                            }),
                        ]);
                    } finally {
                        clearTimeout(timer);
                    }
                }
                await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            }""",
            timeout_ms,
        )
        if page.locator(AiSelectors.WEBGL_ERROR).is_visible():
            raise AssertionError("WebGL error banner #webgl is visible on AI Mode")
