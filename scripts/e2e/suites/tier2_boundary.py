"""Tier 2 Boundary & Corner Cases E2E Tests (68 cases across N=13 features F0, F2-F13)."""
from __future__ import annotations

import json
import math
import os
import subprocess

from selectors import (
    AiSelectors,
    AssemblySelectors,
    StudioSelectors,
    assert_image_non_blank,
    decode_data_url_png,
    images_differ,
)
from suites.common import (
    RunContext,
    http_request,
    open_page,
    preserve_temp_data_dir,
    verify_glb_file_cli,
    verify_lod_zip,
)


# ---------------------------------------------------------------------------
# F0 Boundary (5)
# ---------------------------------------------------------------------------

def t2_f0_01_unknown_preset_query(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html?preset=nonexistent-id-xyz")
    try:
        StudioSelectors.wait_ready(page)
        tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert tris > 0, f"Expected fallback triangles > 0, got {tris}"
        assert not errors, f"Console errors: {errors}"
        return "Unknown ?preset= fallback verified"
    finally:
        context.close()


def t2_f0_02_unknown_case_query(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html?case=nonexistent-case-xyz")
    try:
        AssemblySelectors.wait_ready(page)
        items = AssemblySelectors.parse_int_stat(page, AssemblySelectors.STAT_ITEMS)
        assert items >= 1, f"Expected fallback scene items >= 1, got {items}"
        assert not errors, f"Console errors: {errors}"
        return "Unknown ?case= fallback verified"
    finally:
        context.close()


def t2_f0_03_malformed_http_uri(ctx: RunContext, browser=None) -> str:
    base = ctx.base_url.rstrip("/")
    st, _, _ = http_request(f"{base}/%")
    assert st == 400, f"Expected 400 on GET /%, got {st}"
    st2, _, _ = http_request(f"{base}/broadleaf.html")
    assert st2 == 200, f"Expected server alive (200) after GET /%, got {st2}"
    return "Malformed URI 400 + server liveness verified"


def t2_f0_04_empty_scene_glb_blocked(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        page.click(AssemblySelectors.CLEAR_BTN)
        page.wait_for_timeout(200)
        page.select_option("#as-g-style", "none")
        page.wait_for_timeout(200)
        page.click(AssemblySelectors.EXPORT_GLB_BTN)
        page.wait_for_timeout(150)
        pop = page.locator(StudioSelectors.GLB_POPOVER)
        # Either popover stays hidden with warning toast, or confirm button is disabled
        if pop.is_visible():
            assert page.locator(StudioSelectors.GLB_OPT_CONFIRM).is_disabled(), "Empty scene GLB confirm should be disabled"
        else:
            assert page.locator(AssemblySelectors.TOAST).is_visible(), "Expected warning toast when exporting empty scene GLB"
        assert not errors, f"Console errors: {errors}"
        return "Empty scene GLB export safely blocked"
    finally:
        context.close()


def t2_f0_05_rapid_double_reseed_and_export(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t2_f0_05")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        page.click(StudioSelectors.RESEED_BTN)
        page.click(StudioSelectors.RESEED_BTN)
        page.wait_for_timeout(250)
        glb_path = StudioSelectors.download_glb(page, out_dir)
        verify_glb_file_cli(ctx.repo_root, glb_path)
        assert not errors, f"Console errors: {errors}"
        return "Rapid double reseed + GLB export survived cleanly"
    finally:
        context.close()


# ---------------------------------------------------------------------------
# F2 Boundary (5)
# ---------------------------------------------------------------------------

def t2_f2_01_legacy_preset_missing_eco_category(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.locate_eco_filter_bar(page)
        # Verify presets without explicit ecoCategory in user-presets still resolve cleanly
        inferred = page.evaluate(
            """() => window.__studio.presets.list().map(p => ({
                id: p.id,
                kind: p.kind,
                eco: p.ecoCategory || null,
                inferredEco: typeof window.__studio.inferPresetEcoCategory === 'function'
                    ? window.__studio.inferPresetEcoCategory(p)
                    : (p.ecoCategory || null),
            }))"""
        )
        assert len(inferred) >= 18, f"Expected >= 18 tree-scoped seeded user presets, got {len(inferred)}"
        bad = [x["id"] for x in inferred if x["inferredEco"] not in ("forest", "terrestrial", "aquatic", "vine")]
        assert not bad, f"Legacy user presets failed ecological inference: {bad}"
        assert not errors, f"Console errors: {errors}"
        return f"Legacy user presets without ecoCategory handled safely ({len(inferred)} tree items)"
    finally:
        context.close()


def t2_f2_02_import_single_aquatic_vine_json(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t2_f2_02")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-kelp-tall")
        with page.expect_download(timeout=30000) as dl:
            page.click(StudioSelectors.EXPORT_JSON_BTN)
        jp = os.path.join(out_dir, dl.value.suggested_filename)
        dl.value.save_as(jp)
        StudioSelectors.select_preset(page, "broadleaf-round")
        page.set_input_files(StudioSelectors.IMPORT_FILE_INPUT, jp)
        page.wait_for_timeout(300)
        kind = page.evaluate("() => window.__studio.spec.kind")
        assert kind == "underwater", f"Expected imported kind='underwater', got {kind!r}"
        assert not errors, f"Console errors: {errors}"
        return "Single underwater JSON import inferred & rendered"
    finally:
        context.close()


def t2_f2_03_save_preset_unicode_special_chars(ctx: RunContext, browser) -> str:
    if ctx.external_url:
        raise AssertionError("Requires isolated temp dataDir")
    with preserve_temp_data_dir(ctx):
        context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
        try:
            StudioSelectors.wait_ready(page)
            name = "水草 & 藤蔓 #1 [测试]"
            page.click(StudioSelectors.PRESET_SAVE_BTN)
            page.locator(StudioSelectors.PL_DRAWER).wait_for(state="visible", timeout=5000)
            page.fill(StudioSelectors.PL_CAP_NAME, name)
            page.click(StudioSelectors.PL_SAVE_NEW)
            page.wait_for_timeout(350)
            page.reload(wait_until="domcontentloaded")
            StudioSelectors.wait_ready(page)
            found = page.evaluate("(n) => window.__studio.presets.list().some(p => p.name === n)", name)
            assert found, f"Unicode special-char preset {name!r} did not persist"
            assert not errors, f"Console errors: {errors}"
            return "Unicode & special-char preset save/reload verified"
        finally:
            context.close()


def t2_f2_04_hidden_showcases_respected(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/ai.html")
    try:
        AiSelectors.wait_ready(page)
        hidden_ids = page.evaluate("() => window.__aiStudio.presets.hiddenShowcases()")
        visible_ids = page.evaluate("() => window.__aiStudio.showcases().map(s => s.id)")
        for hid in hidden_ids:
            assert hid not in visible_ids, f"Hidden showcase {hid} appeared in visible showcases"
        assert not errors
        return f"Hidden showcases respected ({len(hidden_ids)} hidden, {len(visible_ids)} visible)"
    finally:
        context.close()


def t2_f2_05_put_presets_invalid_content_type(ctx: RunContext, browser=None) -> str:
    base = ctx.base_url.rstrip("/")
    st, _, _ = http_request(
        f"{base}/api/presets",
        method="PUT",
        headers={"Content-Type": "text/plain"},
        body=b'{"items":[]}',
    )
    assert st == 415, f"Expected 415, got {st}"
    return "PUT /api/presets text/plain rejected with 415"


# ---------------------------------------------------------------------------
# F3 Boundary (5)
# ---------------------------------------------------------------------------

def t2_f3_01_eco_filter_does_not_reset_active_plant(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-kelp-tall")
        active_kind = page.evaluate("() => window.__studio.spec.kind")
        StudioSelectors.click_eco_filter(page, "forest")
        after_kind = page.evaluate("() => window.__studio.spec.kind")
        assert after_kind == active_kind, f"Eco filter click unexpectedly reset active plant from {active_kind} to {after_kind}"
        assert not errors
        return "Switching eco filter preserves active viewport plant"
    finally:
        context.close()


def t2_f3_02_switch_eco_back_to_all(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        full_count = len(StudioSelectors.get_preset_options(page, include_custom=False))
        StudioSelectors.click_eco_filter(page, "forest")
        StudioSelectors.click_eco_filter(page, "all")
        restored_count = len(StudioSelectors.get_preset_options(page, include_custom=False))
        assert restored_count == full_count, f"Expected {full_count} options restored, got {restored_count}"
        assert not errors
        return f"Switching back to 全部 restored all {restored_count} presets"
    finally:
        context.close()


def t2_f3_03_drawer_search_plus_eco_empty_state(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        page.click(StudioSelectors.PRESET_LIB_BTN)
        page.locator(StudioSelectors.PL_DRAWER).wait_for(state="visible", timeout=5000)
        StudioSelectors.locate_drawer_eco_filter(page, "aquatic").click()
        page.fill(StudioSelectors.PL_SEARCH, "zzzzzz_no_match_xyz")
        page.wait_for_timeout(120)
        assert page.locator(f"{StudioSelectors.PL_GRID} .pl-card").count() == 0, "Expected 0 cards for aquatic + unmatched search"
        assert not errors, f"Console errors: {errors}"
        return "PresetLibrary search + eco intersection empty state verified"
    finally:
        context.close()


def t2_f3_04_rapid_eco_filter_clicks(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        for eco in ("forest", "vine", "aquatic", "terrestrial", "forest", "aquatic", "all"):
            StudioSelectors.click_eco_filter(page, eco)
        opts = StudioSelectors.get_preset_options(page, include_custom=False)
        assert len(opts) >= 47, f"Expected >= 47 presets after settling on 'all', got {len(opts)}"
        assert not errors, f"Console errors: {errors}"
        return f"Rapid eco filter switching settled cleanly ({len(opts)} presets)"
    finally:
        context.close()


def t2_f3_05_drawer_preview_and_restore(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.locate_eco_filter_bar(page)
        orig_name = page.evaluate("() => window.__studio.spec.name")
        page.click(StudioSelectors.PRESET_LIB_BTN)
        page.locator(StudioSelectors.PL_DRAWER).wait_for(state="visible", timeout=5000)
        cards = page.locator(f"{StudioSelectors.PL_GRID} .pl-card")
        assert cards.count() >= 1, "Expected >= 1 card in PresetLibrary drawer"
        cards.first.click()
        page.wait_for_timeout(200)
        restore_btn = page.locator(StudioSelectors.PL_RESTORE_ORIG)
        if restore_btn.is_visible():
            restore_btn.click()
            page.wait_for_timeout(200)
        restored_name = page.evaluate("() => window.__studio.spec.name")
        assert restored_name == orig_name, f"Expected restored spec name {orig_name!r}, got {restored_name!r}"
        assert not errors, f"Console errors: {errors}"
        return "PresetLibrary preview + restore verified"
    finally:
        context.close()


# ---------------------------------------------------------------------------
# F4 Boundary (5)
# ---------------------------------------------------------------------------

def t2_f4_01_rocks_ptab_plus_aquatic_eco_empty(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.locate_palette_eco_strip(page)
        AssemblySelectors.click_palette_eco(page, "aquatic")
        page.fill(AssemblySelectors.PALETTE_SEARCH, "zzzz_none")
        page.wait_for_timeout(120)
        empty_cnt = page.locator(AssemblySelectors.PALETTE_ITEMS).count()
        assert empty_cnt == 0, f"Expected 0 items for aquatic eco + unmatched search 'zzzz_none', got {empty_cnt}"
        page.fill(AssemblySelectors.PALETTE_SEARCH, "")
        page.wait_for_timeout(120)
        page.click("[data-ptab='rocks']")
        page.wait_for_timeout(120)
        all_btn = page.locator(".as-panel [data-palette-eco='all']")
        if all_btn.count() > 0:
            assert all_btn.first.get_attribute("aria-pressed") == "true", (
                "Clicking [data-ptab='rocks'] should reset palette eco filter to 'all'"
            )
        rock_cnt = page.locator(AssemblySelectors.PALETTE_ITEMS).count()
        assert rock_cnt >= 3, f"Expected >= 3 rock items under [data-ptab='rocks'], got {rock_cnt}"
        assert not errors, f"Console errors: {errors}"
        return f"Aquatic empty search + rocks tab eco reset verified ({rock_cnt} rocks)"
    finally:
        context.close()


def t2_f4_02_palette_search_plus_vine_eco(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.click_palette_eco(page, "vine")
        base_cnt = page.locator(AssemblySelectors.PALETTE_ITEMS).count()
        assert base_cnt >= 1, f"Expected >= 1 vine palette item, got {base_cnt}"
        page.fill(AssemblySelectors.PALETTE_SEARCH, "zzzz_none")
        page.wait_for_timeout(120)
        assert page.locator(AssemblySelectors.PALETTE_ITEMS).count() == 0, "Expected 0 vine items for 'zzzz_none' search"
        page.fill(AssemblySelectors.PALETTE_SEARCH, "")
        page.wait_for_timeout(120)
        restored = page.locator(AssemblySelectors.PALETTE_ITEMS).count()
        assert restored == base_cnt, f"Expected {base_cnt} vine items restored after clearing search, got {restored}"
        assert not errors, f"Console errors: {errors}"
        return "Palette search + vine eco intersection verified"
    finally:
        context.close()


def t2_f4_03_palette_search_regex_metachars(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.locate_palette_eco_strip(page)
        page.click("[data-ptab='trees']")
        page.fill(AssemblySelectors.PALETTE_SEARCH, "[.*+?^${}()|[\\]\\]")
        page.wait_for_timeout(120)
        assert not errors, f"Regex metachars in search triggered error: {errors}"
        return "Palette search special regex metachars safe"
    finally:
        context.close()


def t2_f4_04_cases_drawer_tab_switch_preserves_counts(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.open_cases_drawer(page, "builtin")
        forest_btn = page.locator(
            "#as-cases-drawer [data-case-eco='forest'], "
            "#as-cases-drawer [data-eco-filter='forest'], "
            "#as-cases-drawer [data-eco='forest'], "
            "#as-cases-drawer button:has-text('森林')"
        )
        assert forest_btn.count() >= 1, "Missing 'forest' eco filter chip in #as-cases-drawer"
        forest_btn.first.click()
        page.wait_for_timeout(120)
        assert forest_btn.first.get_attribute("aria-pressed") == "true", "Forest eco filter chip did not activate"
        forest_builtin = page.locator("#as-cases-grid [data-builtin-case]").count()
        assert forest_builtin >= 1, f"Expected >= 1 forest built-in case, got {forest_builtin}"

        AssemblySelectors.open_cases_drawer(page, "mine")
        assert forest_btn.first.get_attribute("aria-pressed") == "true", (
            "Switching builtin -> mine did not preserve non-'all' eco filter state"
        )
        forest_mine = page.locator("#as-cases-grid [data-saved-scene]").count()
        assert forest_mine >= 1, f"Expected >= 1 forest saved scene, got {forest_mine}"

        all_btn = page.locator(
            "#as-cases-drawer [data-case-eco='all'], "
            "#as-cases-drawer [data-eco-filter='all'], "
            "#as-cases-drawer [data-eco='all'], "
            "#as-cases-drawer button:has-text('全部')"
        )
        assert all_btn.count() >= 1, "Missing 'all' eco filter chip in #as-cases-drawer"
        all_btn.first.click()
        page.wait_for_timeout(120)
        mine_all_cnt = page.locator("#as-cases-grid [data-saved-scene]").count()
        assert mine_all_cnt >= 4, f"Expected >= 4 saved scenes under 'all', got {mine_all_cnt}"

        AssemblySelectors.open_cases_drawer(page, "builtin")
        builtin_all_cnt = page.locator("#as-cases-grid [data-builtin-case]").count()
        assert builtin_all_cnt >= 5, (
            f"Expected >= 5 built-in showcases (including underwater-reef & vine-*), got {builtin_all_cnt}"
        )
        assert not errors, f"Console errors: {errors}"
        return f"Cases drawer builtin <-> mine switch preserved eco filter (forest={forest_builtin}/{forest_mine}, all={builtin_all_cnt}/{mine_all_cnt})"
    finally:
        context.close()


def t2_f4_05_eco_filter_preserves_viewport_selection(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.locate_palette_eco_strip(page)
        first_id = page.evaluate("() => window.__sceneStudio.scene.items[0]?.id")
        page.evaluate("(id) => window.__sceneStudio.select(id)", first_id)
        AssemblySelectors.click_palette_eco(page, "aquatic")
        sel_after = page.evaluate("() => window.__sceneStudio.selectedId")
        assert sel_after == first_id, f"Expected selectedId={first_id!r} preserved, got {sel_after!r}"
        assert page.locator(AssemblySelectors.SEL_CONTROLS).is_visible(), "Selection controls hidden after eco filter click"
        assert not errors, f"Console errors: {errors}"
        return "Palette eco filter preserves active viewport selection"
    finally:
        context.close()


# ---------------------------------------------------------------------------
# F5 Boundary (5)
# ---------------------------------------------------------------------------

def t2_f5_01_ai_empty_canvas_eco_toggle(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/ai.html")
    try:
        AiSelectors.wait_ready(page)
        page.click(AiSelectors.PRESET_LIB_BTN)
        page.locator(StudioSelectors.PL_DRAWER).wait_for(state="visible", timeout=5000)
        StudioSelectors.locate_drawer_eco_filter(page, "terrestrial").click()
        assert not errors, f"Console errors: {errors}"
        return "AI Studio empty canvas eco toggle safe"
    finally:
        context.close()


def t2_f5_02_ai_invalid_json_kind_rejected(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/ai.html")
    try:
        AiSelectors.wait_ready(page)
        # Ensure underwater/vine R2/R3 support exists in AI mode first
        vals = page.evaluate("() => Array.from(document.querySelectorAll('#ai-add-kind option')).map(o => o.value)")
        assert "underwater" in vals and "vine" in vals, "AI Studio missing underwater/vine kinds"
        if not page.locator(AiSelectors.JSON_TEXT).is_visible():
            page.click("#ai-bridge > summary")
        page.fill(AiSelectors.JSON_TEXT, '{"parts":[{"id":"bad","kind":"unknown-kind-xyz"}]}')
        page.click(AiSelectors.APPLY_JSON_BTN)
        page.wait_for_timeout(200)
        assert page.locator(AiSelectors.TOAST).is_visible(), "Expected #toast error banner for unknown AI JSON kind"
        page_errors = [e for e in errors if e.startswith("pageerror:")]
        assert not page_errors, f"Uncaught pageerror(s) during invalid AI JSON rejection: {page_errors}"
        return "AI Studio invalid JSON kind rejected cleanly"
    finally:
        context.close()


def t2_f5_03_ai_clear_after_underwater_vine(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/ai.html")
    try:
        AiSelectors.wait_ready(page)
        vals = page.evaluate("() => Array.from(document.querySelectorAll('#ai-add-kind option')).map(o => o.value)")
        assert "underwater" in vals and "vine" in vals, "AI Studio missing underwater/vine kinds"
        page.select_option(AiSelectors.ADD_KIND_SELECT, "underwater")
        page.click(AiSelectors.ADD_PART_BTN)
        page.wait_for_timeout(250)
        page.select_option("#lighting", "underwater")
        assert page.locator("#lighting").input_value() == "underwater"
        page.click(AiSelectors.CLEAR_BTN)
        page.wait_for_timeout(250)
        parts_after = page.evaluate("() => window.__aiStudio.stats.parts")
        assert parts_after == 0, f"Expected 0 parts after #ai-clear, got {parts_after}"
        assert page.locator(AiSelectors.DROP_EMPTY).is_visible(), "#ai-drop-empty should be visible after #ai-clear"
        lighting_after = page.locator("#lighting").input_value()
        assert lighting_after == "neutral", f"Expected #lighting reset to 'neutral' after #ai-clear, got {lighting_after!r}"
        assert not errors, f"Console errors: {errors}"
        return "AI Studio #ai-clear cleans underwater+vine state and restores neutral lighting"
    finally:
        context.close()


def t2_f5_04_mcp_invalid_preset_error(ctx: RunContext, browser=None) -> str:
    base = ctx.base_url.rstrip("/")
    if ctx.cdp_url and ctx.bridge_token:
        st, _, raw = http_request(
            f"{base}/mcp",
            method="POST",
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {ctx.bridge_token}"},
            body=json.dumps({
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {"name": "tree_load_preset", "arguments": {"presetId": "invalid-xyz"}},
            }).encode("utf-8"),
        )
        assert st == 200, f"POST /mcp expected 200, got {st}"
        resp = json.loads(raw.decode("utf-8"))
        assert resp.get("error") or resp.get("result", {}).get("isError"), f"Expected MCP error for invalid presetId: {resp}"
        return "Live Electron MCP invalid presetId structured error verified"

    assert browser is not None, "Playwright browser required for T2-F5-04 in startAppServer mode"
    context, page, errors = open_page(browser, f"{base}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        thrown = page.evaluate(
            """() => {
                try {
                    window.__studio.loadPreset('invalid-xyz');
                    return null;
                } catch (e) {
                    return e && e.message ? e.message : String(e);
                }
            }"""
        )
        assert thrown and "invalid-xyz" in thrown, f"Expected window.__studio.loadPreset('invalid-xyz') to throw, got {thrown!r}"
        assert StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES) > 0, "Studio broken after invalid loadPreset"
        page_errors = [e for e in errors if e.startswith("pageerror:")]
        assert not page_errors, f"Uncaught pageerror(s) after invalid loadPreset: {page_errors}"
    finally:
        context.close()

    probe_js = (
        "import { handleMcpJsonRpc } from './mcp/tools.mjs';"
        "const msg = process.env.E2E_ERR_MSG;"
        "const bridgeCall = async (action) => {"
        "  if (action === 'status') return { workbench: 'broadleaf' };"
        "  if (action === 'eval') throw new Error(msg);"
        "  return { ok: true };"
        "};"
        "const rpc = await handleMcpJsonRpc({ jsonrpc:'2.0', id:2, method:'tools/call', params:{ name:'tree_load_preset', arguments:{ presetId:'invalid-xyz' } } }, bridgeCall);"
        "console.log(JSON.stringify(rpc));"
    )
    env = dict(os.environ)
    env["E2E_ERR_MSG"] = thrown
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", probe_js],
        cwd=ctx.repo_root,
        env=env,
        capture_output=True,
        text=True,
        timeout=15,
    )
    assert proc.returncode == 0, f"MCP error probe failed: {proc.stderr}"
    resp = json.loads(proc.stdout)
    assert resp.get("result", {}).get("isError") is True, f"Expected isError=true in MCP error wrapper: {resp}"
    err_text = resp["result"]["content"][0]["text"]
    assert "invalid-xyz" in err_text, f"Expected 'invalid-xyz' in wrapped MCP error text: {err_text!r}"
    return "MCP invalid presetId structured error verified (Playwright + mcp/tools.mjs)"


def t2_f5_05_mcp_scene_load_case_showcases(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "underwater-reef")
        AssemblySelectors.load_builtin_case(page, "vine-wall")
        page.click(AssemblySelectors.CLEAR_BTN)
        page.wait_for_timeout(150)
        items_after = AssemblySelectors.parse_int_stat(page, AssemblySelectors.STAT_ITEMS)
        assert items_after == 0, f"Expected 0 items after clear, got {items_after}"
        assert not errors, f"Console errors: {errors}"
        return "Scene showcase underwater-reef / vine-wall / clear cycle verified"
    finally:
        context.close()


# ---------------------------------------------------------------------------
# F6 Boundary (5)
# ---------------------------------------------------------------------------

def t2_f6_01_kelp_count_min_max(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-kelp-tall")
        StudioSelectors.set_param(page, "underwater.count", 1)
        t_min = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        StudioSelectors.set_param(page, "underwater.count", 16)
        t_max = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert t_max >= t_min > 0, f"Expected kelp tris t_max ({t_max}) >= t_min ({t_min}) > 0"
        assert not errors, f"Console errors: {errors}"
        return f"Kelp count boundary verified ({t_min}..{t_max} tris)"
    finally:
        context.close()


def t2_f6_02_coral_branch_levels_min_max(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-coral-green")
        StudioSelectors.set_param(page, "underwater.branchLevels", 1)
        t1 = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        StudioSelectors.set_param(page, "underwater.branchLevels", 4)
        t4 = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert t4 >= t1 > 0, f"Expected coral tris t4 ({t4}) >= t1 ({t1}) > 0"
        assert not errors, f"Console errors: {errors}"
        return f"Coral branchLevels boundary verified ({t1}..{t4} tris)"
    finally:
        context.close()


def t2_f6_03_sponge_pore_strength_0_vs_1(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-sponge-blue")
        StudioSelectors.set_param(page, "underwater.poreStrength", 0.0, wait_rebuild=False)
        img0 = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        StudioSelectors.set_param(page, "underwater.poreStrength", 1.0, wait_rebuild=False)
        img1 = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        assert_image_non_blank(img0, "sponge pore=0")
        assert_image_non_blank(img1, "sponge pore=1")
        assert not errors, f"Console errors: {errors}"
        return "Sponge poreStrength 0 vs 1 rendered cleanly"
    finally:
        context.close()


def t2_f6_04_base_none_and_basal_grass_zero(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-coral-pink")
        StudioSelectors.set_param(page, "underwater.baseStyle", "none")
        StudioSelectors.set_param(page, "underwater.basalGrass", 0)
        tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert tris > 0, f"Expected triangles > 0 with baseStyle=none & basalGrass=0, got {tris}"
        assert not errors, f"Console errors: {errors}"
        return "Underwater baseStyle=none & basalGrass=0 rendered cleanly"
    finally:
        context.close()


def t2_f6_05_extreme_thickness_and_wave_zero(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-kelp-broad")
        StudioSelectors.set_param(page, "underwater.thickness", 0.02)
        StudioSelectors.set_param(page, "underwater.wave", 0.0)
        tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert tris > 0, f"Expected triangles > 0 at thickness=0.02 & wave=0, got {tris}"
        assert not errors, f"Console errors: {errors}"
        return "Underwater thickness=0.02 & wave=0 safe"
    finally:
        context.close()


# ---------------------------------------------------------------------------
# F7 Boundary (6 cases — includes T2-F7-06)
# ---------------------------------------------------------------------------

def t2_f7_01_extreme_height_all_morphs(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        for pid in ("underwater-kelp-tall", "underwater-coral-green", "underwater-sponge-blue"):
            StudioSelectors.select_preset(page, pid)
            StudioSelectors.set_param(page, "underwater.height", 0.4)
            t_min = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
            assert t_min > 0, f"{pid} height=0.4 produced {t_min} tris"
            StudioSelectors.set_param(page, "underwater.height", 4.0)
            t_max = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
            assert t_max > 0, f"{pid} height=4.0 produced {t_max} tris"
        assert not errors, f"Console errors: {errors}"
        return "Underwater height min/max safe across all 3 morphs"
    finally:
        context.close()


def t2_f7_02_coral_tip_roundness_0_vs_1(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-coral-vermilion")
        StudioSelectors.set_param(page, "underwater.tipRoundness", 0.0)
        t0 = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        img0 = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        StudioSelectors.set_param(page, "underwater.tipRoundness", 1.0)
        t1 = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        img1 = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        assert t0 > 0 and t1 > 0, f"Invalid triangle counts for tipRoundness 0 vs 1: {t0}, {t1}"
        diff, score = images_differ(img0, img1, threshold=0.05)
        assert t1 != t0 or diff, f"Coral tipRoundness 0 vs 1 caused neither triangle change ({t0} vs {t1}) nor visual diff ({score:.2f})"
        assert not errors, f"Console errors: {errors}"
        return f"Coral tipRoundness 0 vs 1 verified ({t0} -> {t1} tris, diff={score:.2f})"
    finally:
        context.close()


def t2_f7_03_underwater_separate_and_no_decor_glb(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t2_f7_03")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-kelp-sand")
        glb_path = StudioSelectors.download_glb(page, out_dir, separate=True, no_decor=True)
        res = verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Underwater_Kelp"])
        assert not errors
        return f"Underwater separate+noDecor GLB verified ({res['stageB']['meshCount']} meshes)"
    finally:
        context.close()


def t2_f7_04_underwater_lod_zip(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t2_f7_04")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-sponge-purple")
        zip_path = StudioSelectors.download_lod_zip(page, out_dir)
        tris = verify_lod_zip(ctx, zip_path, "t2_f7_04_sponge")
        assert not errors
        return f"Underwater sponge LOD zip verified: {tris}"
    finally:
        context.close()


def t2_f7_05_out_of_range_underwater_json_clamped(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t2_f7_05")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-kelp-tall")
        spec = page.evaluate("() => window.__studio.spec")
        spec["underwater"]["height"] = 9999
        spec["underwater"]["count"] = -5
        jp = os.path.join(out_dir, "clamped_uw.json")
        with open(jp, "w", encoding="utf-8") as f:
            json.dump(spec, f)
        page.set_input_files(StudioSelectors.IMPORT_FILE_INPUT, jp)
        page.wait_for_timeout(300)
        clamped = page.evaluate("() => window.__studio.spec.underwater")
        assert 0 < clamped["height"] < 100 and clamped["count"] >= 1, f"Out-of-range underwater spec not clamped: {clamped}"
        assert not errors
        return f"Out-of-range underwater JSON clamped safely: height={clamped['height']}, count={clamped['count']}"
    finally:
        context.close()


def t2_f7_06_underwater_roughness_ao_bounds(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-sponge-orange")
        StudioSelectors.set_param(page, "underwater.roughness", 0.05, wait_rebuild=False)
        StudioSelectors.set_param(page, "underwater.aoStrength", 0.0, wait_rebuild=False)
        img_low = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        assert_image_non_blank(img_low, "sponge roughness=0.05 ao=0")
        StudioSelectors.set_param(page, "underwater.roughness", 1.0, wait_rebuild=False)
        StudioSelectors.set_param(page, "underwater.aoStrength", 1.0, wait_rebuild=False)
        img_high = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        assert_image_non_blank(img_high, "sponge roughness=1.0 ao=1.0")
        diff, score = images_differ(img_low, img_high, threshold=0.05)
        assert diff, f"roughness/aoStrength 0..1 bounds caused no visual difference (diff={score:.2f})"
        tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert tris > 0, f"Expected triangles > 0, got {tris}"
        assert not errors, f"Console errors: {errors}"
        return f"Underwater roughness & aoStrength 0..1 bounds verified (diff={score:.2f})"
    finally:
        context.close()


# ---------------------------------------------------------------------------
# F8 Boundary (5)
# ---------------------------------------------------------------------------

def t2_f8_01_clear_and_reload_underwater_reef(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "underwater-reef")
        init_items = AssemblySelectors.parse_int_stat(page, AssemblySelectors.STAT_ITEMS)
        page.click(AssemblySelectors.CLEAR_BTN)
        page.wait_for_timeout(150)
        AssemblySelectors.load_builtin_case(page, "underwater-reef")
        re_items = AssemblySelectors.parse_int_stat(page, AssemblySelectors.STAT_ITEMS)
        assert re_items == init_items, f"Re-loaded underwater-reef item mismatch: {init_items} vs {re_items}"
        assert not errors, f"Console errors: {errors}"
        return f"underwater-reef clear & reload match ({re_items} items)"
    finally:
        context.close()


def t2_f8_02_reef_wind_toggle(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "underwater-reef")
        page.click(AssemblySelectors.WIND_BTN)
        page.wait_for_timeout(120)
        page.click(AssemblySelectors.WIND_BTN)
        page.wait_for_timeout(120)
        assert not errors, f"Console errors: {errors}"
        return "underwater-reef wind toggle off/on verified"
    finally:
        context.close()


def t2_f8_03_reef_distant_lod_keeps_lod0_export(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t2_f8_03")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "underwater-reef")
        lod0 = page.evaluate("() => window.__sceneStudio.stats().lod0Triangles")
        page.click(AssemblySelectors.DISTANT_LOD_BTN)
        page.evaluate("() => window.__sceneStudio.setCameraDistance(46)")
        page.wait_for_timeout(200)
        glb_path = AssemblySelectors.download_glb(page, out_dir)
        res = verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Underwater_"])
        assert res["stageB"]["totalTriangles"] >= lod0 * 0.8, (
            f"Expected LOD0 export tris >= {lod0 * 0.8}, got {res['stageB']['totalTriangles']}"
        )

        # Also verify toggling distant LOD while vineEditMode is active keeps vineEditTarget synced to new wrapper
        page.click(AssemblySelectors.DISTANT_LOD_BTN)
        page.wait_for_timeout(200)
        AssemblySelectors.load_builtin_case(page, "vine-tree")
        vine_id = page.evaluate("() => (window.__sceneStudio.scene.items.find(i => i.payload?.kind === 'vine') || {}).id")
        assert vine_id, "Missing vine item in vine-tree"
        page.evaluate("(id) => { window.__sceneStudio.select(id); window.__sceneStudio.setVineEditMode(true, id); }", vine_id)
        page.wait_for_timeout(200)
        page.click(AssemblySelectors.DISTANT_LOD_BTN)
        page.wait_for_timeout(350)
        h_before = page.evaluate("() => window.__sceneStudio.vineHandleScreen(0)")
        assert h_before and isinstance(h_before.get("x"), (int, float)) and isinstance(h_before.get("y"), (int, float)), f"Expected visible vine handle after distant LOD toggle, got {h_before}"
        page.evaluate("(id) => window.__sceneStudio.setItemTransform(id, { position: [2.0, 0, 0] })", vine_id)
        page.wait_for_timeout(150)
        h_after = page.evaluate("() => window.__sceneStudio.vineHandleScreen(0)")
        assert h_after and isinstance(h_after.get("x"), (int, float)) and isinstance(h_after.get("y"), (int, float)), f"Expected visible vine handle after transform, got {h_after}"
        delta = ((h_after["x"] - h_before["x"]) ** 2 + (h_after["y"] - h_before["y"]) ** 2) ** 0.5
        assert delta > 10.0, f"vineHandleScreen(0) froze after distant LOD toggle (delta={delta:.2f}px)"
        assert not errors, f"Console errors: {errors}"
        return f"Distant LOD keeps LOD0 GLB ({res['stageB']['totalTriangles']} tris) & preserves live vineEditTarget (delta={delta:.1f}px)"
    finally:
        context.close()


def t2_f8_04_save_and_reload_custom_reef(ctx: RunContext, browser) -> str:
    if ctx.external_url:
        raise AssertionError("Requires isolated temp dataDir")
    with preserve_temp_data_dir(ctx):
        context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
        try:
            AssemblySelectors.wait_ready(page)
            AssemblySelectors.load_builtin_case(page, "underwater-reef")
            AssemblySelectors.open_cases_drawer(page, "mine")
            page.fill(AssemblySelectors.CAP_NAME, "E2E海底礁石保存")
            page.click(AssemblySelectors.SAVE_NEW_BTN)
            page.wait_for_timeout(400)
            page.reload(wait_until="domcontentloaded")
            AssemblySelectors.wait_ready(page)
            saved = page.evaluate("() => window.__sceneStudio.savedScenes().find(s => s.name === 'E2E海底礁石保存')")
            assert saved is not None, "Saved custom underwater-reef scene did not persist across reload"
            page.evaluate("(id) => window.__sceneStudio.loadSavedScene(id)", saved["id"])
            page.wait_for_timeout(450)
            bd = page.locator(AssemblySelectors.BACKDROP_SELECT).input_value()
            assert bd == "underwater", f"Expected reloaded scene backdrop='underwater', got {bd!r}"
            assert not errors, f"Console errors: {errors}"
            return "Custom underwater-reef save & reload persisted with underwater backdrop"
        finally:
            context.close()


def t2_f8_05_single_item_reef_glb(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t2_f8_05")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "underwater-reef")
        page.evaluate(
            """() => {
                const items = [...window.__sceneStudio.scene.items];
                for (let i = 1; i < items.length; i++) {
                    window.__sceneStudio.select(items[i].id);
                    window.__sceneStudio.deleteSelected();
                }
            }"""
        )
        page.wait_for_timeout(200)
        glb_path = AssemblySelectors.download_glb(page, out_dir)
        res = verify_glb_file_cli(ctx.repo_root, glb_path)
        assert not errors, f"Console errors: {errors}"
        return f"Single-item reef GLB exported ({res['stageB']['totalTriangles']} tris)"
    finally:
        context.close()


# ---------------------------------------------------------------------------
# F9 Boundary (5)
# ---------------------------------------------------------------------------

def t2_f9_01_vine_host_kind_none(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.set_param(page, "vine.hostKind", "none")
        tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert tris > 0, f"Expected triangles > 0 for hostKind='none', got {tris}"
        assert not errors, f"Console errors: {errors}"
        return "Free-standing vine hostKind='none' builds cleanly"
    finally:
        context.close()


def t2_f9_02_vine_strand_count_min_max(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.set_param(page, "vine.strandCount", 1)
        t1 = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        StudioSelectors.set_param(page, "vine.strandCount", 5)
        t5 = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert t5 >= t1 > 0, f"Expected strandCount 5 tris ({t5}) >= 1 ({t1}) > 0"
        assert not errors, f"Console errors: {errors}"
        return f"Vine strandCount 1..5 verified ({t1}..{t5} tris)"
    finally:
        context.close()


def t2_f9_03_vine_surface_clearance_bounds(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.set_param(page, "vine.surfaceClearance", 0.0)
        img0 = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        StudioSelectors.set_param(page, "vine.surfaceClearance", 0.08)
        img1 = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert tris > 0, f"Expected triangles > 0 for surfaceClearance=0.08, got {tris}"
        diff, score = images_differ(img0, img1, threshold=0.05)
        assert diff, f"surfaceClearance 0.0 vs 0.08 produced no visual change (diff={score:.2f})"
        assert not errors, f"Console errors: {errors}"
        return f"Vine surfaceClearance bounds verified (diff={score:.2f})"
    finally:
        context.close()


def t2_f9_04_vine_flower_density_zero_omits_flower_mat(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t2_f9_04")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.set_param(page, "vine.flowerDensity", 0.0)
        glb_path = StudioSelectors.download_glb(page, out_dir)
        res = verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Vine_Stem", "Mat_Vine_Leaves"])
        assert "Mat_Vine_Flowers" not in res["stageA"]["materials"], "Expected no Mat_Vine_Flowers when flowerDensity=0"
        assert not errors, f"Console errors: {errors}"
        return "flowerDensity=0 cleanly omits Mat_Vine_Flowers"
    finally:
        context.close()


def t2_f9_05_vine_alpha_cutoff_extremes(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.set_param(page, "vine.alphaCutoff", 0.05, wait_rebuild=False)
        img0 = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        StudioSelectors.set_param(page, "vine.alphaCutoff", 0.9, wait_rebuild=False)
        img1 = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        assert_image_non_blank(img0, "vine alphaCutoff=0.05")
        assert_image_non_blank(img1, "vine alphaCutoff=0.9")
        diff, score = images_differ(img0, img1, threshold=0.1)
        assert diff, f"vine.alphaCutoff 0.05 vs 0.9 produced no visual difference (diff={score:.2f})"
        assert StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES) > 0, "Expected vine triangles > 0"
        assert not errors, f"Console errors: {errors}"
        return f"Vine alphaCutoff 0.05..0.9 verified (diff={score:.2f})"
    finally:
        context.close()


# ---------------------------------------------------------------------------
# F10 Boundary (6 cases — includes T2-F10-06)
# ---------------------------------------------------------------------------

def t2_f10_01_leaf_sparsity_zero_max_foliage(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.set_param(page, "vine.leafSparsity", 0.0)
        leaves = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_LEAVES)
        assert leaves > 0, f"Expected leaves > 0 at leafSparsity=0.0, got {leaves}"
        assert not errors, f"Console errors: {errors}"
        return f"leafSparsity=0.0 max foliage ({leaves} leaves)"
    finally:
        context.close()


def t2_f10_02_leaf_sparsity_one_bare_stem_intact(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.set_param(page, "vine.leafSparsity", 0.0)
        l0 = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_LEAVES)
        StudioSelectors.set_param(page, "vine.leafSparsity", 1.0)
        l1 = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_LEAVES)
        tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert l1 < l0 and tris > 0, f"Expected leafSparsity=1.0 leaves ({l1}) < 0.0 ({l0}) with stem tris ({tris}) > 0"
        assert not errors, f"Console errors: {errors}"
        return f"leafSparsity=1.0 reduced leaves {l0}->{l1} with stem intact (tris={tris})"
    finally:
        context.close()


def t2_f10_03_leaf_sparsity_fine_step(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.set_param(page, "vine.leafSparsity", 0.50)
        l50 = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_LEAVES)
        StudioSelectors.set_param(page, "vine.leafSparsity", 0.55)
        l55 = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_LEAVES)
        assert l55 <= l50, f"Monotonicity violated at fine step 0.50->0.55: {l50} vs {l55}"
        assert not errors, f"Console errors: {errors}"
        return f"Fine step 0.50->0.55 monotonic ({l50} >= {l55})"
    finally:
        context.close()


def t2_f10_04_wrap_tightness_0_vs_1(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.set_param(page, "vine.wrapTightness", 0.0)
        t0 = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        img0 = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        StudioSelectors.set_param(page, "vine.wrapTightness", 1.0)
        t1 = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        img1 = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        assert t0 > 0 and t1 > 0, f"Expected triangles > 0 for wrapTightness 0..1, got {t0}, {t1}"
        diff, score = images_differ(img0, img1, threshold=0.1)
        assert diff, f"wrapTightness 0.0 vs 1.0 produced no visual difference (diff={score:.2f})"
        assert not errors, f"Console errors: {errors}"
        return f"wrapTightness 0.0..1.0 verified (diff={score:.2f})"
    finally:
        context.close()


def t2_f10_05_stem_radius_min_tip_taper_max(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        img_before = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        StudioSelectors.set_param(page, "vine.stemRadius", 0.008)
        StudioSelectors.set_param(page, "vine.tipTaper", 1.0)
        img_after = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        assert_image_non_blank(img_after, "vine min stemRadius + tipTaper=1.0")
        tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert tris > 0, f"Expected triangles > 0 for min stemRadius + tipTaper=1.0, got {tris}"
        diff, score = images_differ(img_before, img_after, threshold=0.05)
        assert diff, f"Minimal stemRadius + tipTaper=1.0 produced no visual difference (diff={score:.2f})"
        assert not errors, f"Console errors: {errors}"
        return f"Minimal stemRadius + max tipTaper=1.0 verified (diff={score:.2f})"
    finally:
        context.close()


def t2_f10_06_leaf_scale_end_ratio_bounds(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.set_param(page, "vine.leafScaleEndRatio", 0.25)
        img0 = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        StudioSelectors.set_param(page, "vine.leafScaleEndRatio", 1.0)
        img1 = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert tris > 0, f"Expected triangles > 0 for leafScaleEndRatio bounds, got {tris}"
        diff, score = images_differ(img0, img1, threshold=0.05)
        assert diff, f"leafScaleEndRatio 0.25 vs 1.0 produced no visual difference (diff={score:.2f})"
        assert not errors, f"Console errors: {errors}"
        return f"leafScaleEndRatio 0.25..1.0 bounds verified (diff={score:.2f})"
    finally:
        context.close()


# ---------------------------------------------------------------------------
# F11 Boundary (6 cases — includes T2-F11-06)
# ---------------------------------------------------------------------------

def _assert_rejected_host_fixture(ctx: RunContext, browser, fixture_name: str) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        pre_tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        host_input = StudioSelectors.locate_host_file_input(page)
        host_input.set_input_files(os.path.join(ctx.fixtures_dir, fixture_name))
        page.wait_for_timeout(400)
        toast = page.locator(StudioSelectors.TOAST)
        assert toast.is_visible() and "is-error" in (toast.get_attribute("class") or ""), f"Expected error toast for {fixture_name}"
        post_tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert post_tris == pre_tris and post_tris > 0, f"Vine tris changed/lost after {fixture_name}: {pre_tris} -> {post_tris}"
        page_errors = [e for e in errors if e.startswith("pageerror:")]
        assert not page_errors, f"Uncaught pageerror(s) while rejecting {fixture_name}: {page_errors}"
        return f"{fixture_name} rejected cleanly: {toast.inner_text().strip()}"
    finally:
        context.close()


def t2_f11_01_reject_empty_zero_glb(ctx: RunContext, browser) -> str:
    return _assert_rejected_host_fixture(ctx, browser, "empty-zero.glb")


def t2_f11_02_reject_wrong_ext_txt(ctx: RunContext, browser) -> str:
    return _assert_rejected_host_fixture(ctx, browser, "wrong-ext.txt")


def t2_f11_03_reject_bad_magic_glb(ctx: RunContext, browser) -> str:
    return _assert_rejected_host_fixture(ctx, browser, "corrupt-bad-magic.glb")


def t2_f11_04_reject_external_uri_gltf(ctx: RunContext, browser) -> str:
    return _assert_rejected_host_fixture(ctx, browser, "external-uri.gltf")


def t2_f11_05_reject_degenerate_empty_mesh_glb(ctx: RunContext, browser) -> str:
    return _assert_rejected_host_fixture(ctx, browser, "degenerate-empty-mesh.glb")


def t2_f11_06_valid_import_after_rejected_fixture(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        host_input = StudioSelectors.locate_host_file_input(page)
        host_input.set_input_files(os.path.join(ctx.fixtures_dir, "corrupt-bad-magic.glb"))
        page.wait_for_timeout(300)
        host_input.set_input_files(os.path.join(ctx.fixtures_dir, "valid-pillar-host.glb"))
        page.wait_for_timeout(450)
        tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert tris > 12, f"Expected valid host + vine tris > 12 after recovery, got {tris}"
        page_errors = [e for e in errors if e.startswith("pageerror:")]
        assert not page_errors, f"Uncaught pageerror(s) during error->valid recovery: {page_errors}"
        return "Valid host import succeeded immediately after error fixture"
    finally:
        context.close()


# ---------------------------------------------------------------------------
# F12 Boundary (5)
# ---------------------------------------------------------------------------

def t2_f12_01_delete_at_min_2_points_blocked(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.enter_vine_path_edit(page)
        # Try deleting until clamped at >= 2
        del_btn = page.locator("#edit-vine-pane [data-vine-tool='delete']")
        for _ in range(8):
            if del_btn.count() > 0 and not del_btn.first.is_disabled():
                del_btn.first.click()
            else:
                page.keyboard.press("Delete")
            page.wait_for_timeout(80)
        pts = page.evaluate("() => (window.__studio.spec.vine?.paths?.[0]?.controlPoints || []).length")
        assert pts >= 2, f"Control points dropped below minimum 2 ({pts})"
        assert not errors
        return f"Minimum 2 vine control points preserved (count={pts})"
    finally:
        context.close()


def t2_f12_02_undo_stack_empty_noop(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.enter_vine_path_edit(page)
        page.keyboard.press("Control+z")
        page.wait_for_timeout(120)
        assert not errors
        return "Empty vine-path undo stack Ctrl+Z safe no-op"
    finally:
        context.close()


def t2_f12_03_drag_control_point_far_off_host(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.enter_vine_path_edit(page)
        box = page.locator(StudioSelectors.CANVAS).bounding_box()
        pos = page.evaluate("() => window.__studio.handleScreen ? window.__studio.handleScreen(0) : null")
        cx = pos["x"] if pos else box["x"] + box["width"] * 0.5
        cy = pos["y"] if pos else box["y"] + box["height"] * 0.5
        page.mouse.move(cx, cy)
        page.mouse.down()
        page.mouse.move(box["x"] + box["width"] - 20, box["y"] + 20, steps=5)
        page.mouse.up()
        page.wait_for_timeout(200)
        all_finite = page.evaluate(
            "() => (window.__studio.spec.vine?.paths?.[0]?.controlPoints || []).every(p => p.every(Number.isFinite))"
        )
        assert all_finite, "Control point became non-finite after far drag"
        assert not errors, f"Console errors: {errors}"
        return "Far off-host control point drag remains finite"
    finally:
        context.close()


def t2_f12_04_toggle_edit_off_hides_gizmos(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.enter_vine_path_edit(page)
        page.click(StudioSelectors.EDIT_TOGGLE)
        page.wait_for_timeout(150)
        pressed = page.locator(StudioSelectors.EDIT_TOGGLE).get_attribute("aria-pressed")
        assert pressed == "false", f"Expected #edit-toggle aria-pressed='false', got {pressed!r}"
        assert not errors, f"Console errors: {errors}"
        return "Toggling #edit-toggle off exits vine-path cleanly"
    finally:
        context.close()


def t2_f12_05_switch_preset_while_in_vine_edit(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.enter_vine_path_edit(page)
        StudioSelectors.select_preset(page, "broadleaf-round")
        tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert tris > 0, f"Expected triangles > 0 after preset switch during vine edit, got {tris}"

        # Edit a branch in broadleaf mode, then import a GLB host (broadleaf -> vine) and press Ctrl+Z:
        # stale broadleaf branchEdits undo stack must be cleared and never mutated by Ctrl+Z
        if page.locator(StudioSelectors.EDIT_TOGGLE).get_attribute("aria-pressed") != "true":
            page.click(StudioSelectors.EDIT_TOGGLE)
            page.wait_for_timeout(120)
        nodes_tab = page.locator("button[data-edit-sub='nodes']")
        if nodes_tab.is_visible() and nodes_tab.get_attribute("aria-pressed") != "true":
            nodes_tab.click()
            page.wait_for_timeout(120)
        page.click("#st-pick-trunk")
        page.wait_for_timeout(100)
        page.click("#st-next-branch")
        page.wait_for_timeout(120)
        page.click("#st-bare-branch")
        page.wait_for_timeout(200)
        bare_edits = page.evaluate("() => (window.__studio.spec.branchEdits || []).length")
        assert bare_edits >= 1, f"Expected branchEdits >= 1 after #st-bare-branch, got {bare_edits}"

        host_input = StudioSelectors.locate_host_file_input(page)
        prev_builds = page.evaluate("() => window.__studio.buildCount || 0")
        host_input.set_input_files(os.path.join(ctx.fixtures_dir, "valid-pillar-host.glb"))
        page.wait_for_function(
            "(prev) => window.__studio && window.__studio.buildCount > prev && window.__studio.spec?.kind === 'vine'",
            arg=prev_builds,
            timeout=15000,
        )
        page.wait_for_timeout(150)
        assert page.locator("#st-vine-undo").is_disabled(), "#st-vine-undo must be disabled after GLB host import"
        page.keyboard.press("Control+z")
        page.wait_for_timeout(150)
        edits_after_undo = page.evaluate("() => (window.__studio.spec.branchEdits || []).length")
        assert edits_after_undo == bare_edits, (
            f"Stale broadleaf branchEdits mutated by Ctrl+Z after GLB host import: {bare_edits} -> {edits_after_undo}"
        )
        assert not errors, f"Console errors: {errors}"
    finally:
        context.close()

    # Also verify AI Studio #part-kind switch 'vine' -> 'broadleaf' while in edit mode clears CrownEditor undo
    ai_ctx, ai_page, ai_errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/ai.html")
    try:
        AiSelectors.wait_ready(ai_page)
        ai_page.select_option(AiSelectors.ADD_KIND_SELECT, "vine")
        ai_page.click(AiSelectors.ADD_PART_BTN)
        ai_page.wait_for_timeout(300)
        ai_page.click(StudioSelectors.EDIT_TOGGLE)
        ai_page.wait_for_selector("#edit-vine-pane", state="visible", timeout=5000)
        ai_page.click("#st-vine-add-strand")
        ai_page.wait_for_timeout(200)
        assert ai_page.evaluate("() => window.__aiStudio.scene.parts[0]?.spec?.kind") == "vine"
        ai_page.select_option("#part-kind", "broadleaf")
        ai_page.wait_for_timeout(300)
        ai_page.evaluate("() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); }")
        ai_page.locator(AiSelectors.CANVAS).click()
        ai_page.wait_for_timeout(100)
        ai_page.keyboard.press("Control+z")
        ai_page.wait_for_timeout(250)
        spec_after = ai_page.evaluate("() => window.__aiStudio.scene.parts[0]?.spec")
        assert spec_after is not None, "Missing AI part spec after Ctrl+Z"
        assert not (spec_after.get("kind") == "broadleaf" and spec_after.get("vine") is not None), (
            f"Stale vine undo corrupted broadleaf spec in ai.html: {spec_after}"
        )
        assert not ai_errors, f"AI Console errors: {ai_errors}"
    finally:
        ai_ctx.close()

    # Also verify multi-part AI Studio part deletion during edit mode + Ctrl+Z
    # never corrupts selectedId or overwrites surviving sibling part's branchEdits
    ai_ctx2, ai_page2, ai_errors2 = open_page(browser, f"{ctx.base_url.rstrip('/')}/ai.html")
    try:
        AiSelectors.wait_ready(ai_page2)
        ai_page2.select_option(AiSelectors.ADD_KIND_SELECT, "broadleaf")
        ai_page2.click(AiSelectors.ADD_PART_BTN)
        ai_page2.wait_for_timeout(250)
        ai_page2.click(AiSelectors.ADD_PART_BTN)
        ai_page2.wait_for_timeout(300)
        part_ids = ai_page2.evaluate("() => window.__aiStudio.scene.parts.map(p => p.id)")
        assert len(part_ids) == 2, f"Expected 2 AI broadleaf parts, got {part_ids}"
        p1_id, p2_id = part_ids[0], part_ids[1]

        ai_page2.click(f"#ai-part-list [data-part='{p2_id}']")
        ai_page2.wait_for_timeout(150)
        ai_page2.click(StudioSelectors.EDIT_TOGGLE)
        ai_page2.wait_for_selector("#edit-nodes-pane", state="visible", timeout=5000)
        ai_page2.click("#st-pick-trunk")
        ai_page2.wait_for_timeout(100)
        ai_page2.click("#st-next-branch")
        ai_page2.wait_for_timeout(120)
        ai_page2.click("#st-bare-branch")
        ai_page2.wait_for_timeout(200)
        p2_edits_before = ai_page2.evaluate(
            "(pid) => window.__aiStudio.scene.parts.find(p => p.id === pid)?.spec?.branchEdits",
            p2_id,
        )
        assert isinstance(p2_edits_before, list) and len(p2_edits_before) >= 1, (
            f"Expected p2 branchEdits >= 1, got {p2_edits_before}"
        )

        ai_page2.click(f"#ai-part-list [data-part='{p1_id}']")
        ai_page2.wait_for_timeout(150)
        ai_page2.click("#st-pick-trunk")
        ai_page2.wait_for_timeout(100)
        ai_page2.click("#st-next-branch")
        ai_page2.wait_for_timeout(120)
        ai_page2.click("#st-bare-branch")
        ai_page2.wait_for_timeout(200)
        p1_edits = ai_page2.evaluate(
            "(pid) => window.__aiStudio.scene.parts.find(p => p.id === pid)?.spec?.branchEdits",
            p1_id,
        )
        assert isinstance(p1_edits, list) and len(p1_edits) >= 1, (
            f"Expected p1 branchEdits >= 1, got {p1_edits}"
        )

        ai_page2.click(f"#ai-part-list [data-del='{p1_id}']")
        ai_page2.wait_for_timeout(300)
        ai_page2.evaluate("() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); }")
        ai_page2.locator(AiSelectors.CANVAS).click()
        ai_page2.wait_for_timeout(100)
        ai_page2.keyboard.press("Control+z")
        ai_page2.wait_for_timeout(300)

        after_undo = ai_page2.evaluate(
            """(pid2) => ({
                selRows: document.querySelectorAll('#ai-part-list .ai-part-item.is-selected').length,
                partsLen: window.__aiStudio.scene.parts.length,
                p2Edits: window.__aiStudio.scene.parts.find(p => p.id === pid2)?.spec?.branchEdits ?? null,
            })""",
            p2_id,
        )
        assert after_undo["selRows"] >= 1, f"Selected row lost after delete + Ctrl+Z: {after_undo}"
        assert after_undo["p2Edits"] == p2_edits_before, (
            f"Surviving sibling p2 branchEdits corrupted after delete + Ctrl+Z: {p2_edits_before} -> {after_undo['p2Edits']}"
        )
        assert after_undo["partsLen"] == 2, f"Expected aiHistory Ctrl+Z to restore deleted p1 cleanly, got {after_undo}"

        # Surviving sibling p2 also kept its own CrownEditor undo history
        ai_page2.keyboard.press("Control+z")
        ai_page2.wait_for_timeout(250)
        p2_edits_after_second_undo = ai_page2.evaluate(
            "(pid2) => window.__aiStudio.scene.parts.find(p => p.id === pid2)?.spec?.branchEdits ?? null",
            p2_id,
        )
        assert p2_edits_after_second_undo is None, (
            f"Expected 2nd Ctrl+Z to undo surviving sibling p2's own branch edit, got {p2_edits_after_second_undo}"
        )
        assert not ai_errors2, f"AI multi-part delete+undo console errors: {ai_errors2}"
    finally:
        ai_ctx2.close()

    return "Switching preset, GLB host import & AI #part-kind / multi-part delete during edit mode safely preserve undo integrity"


# ---------------------------------------------------------------------------
# F13 Boundary (5)
# ---------------------------------------------------------------------------

def t2_f13_01_delete_host_item_in_vine_showcase(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "vine-wall")
        info = page.evaluate(
            """() => {
                const items = window.__sceneStudio.scene.items;
                const vine = items.find(i => Boolean(i.hostItemId));
                return vine ? { vineId: vine.id, hostId: vine.hostItemId } : null;
            }"""
        )
        assert info and info.get("hostId"), "Missing hostItemId in vine-wall showcase"
        page.evaluate(
            "(d) => { window.__sceneStudio.select(d.vineId); window.__sceneStudio.setVineEditMode(true, d.vineId); }",
            info,
        )
        page.wait_for_timeout(150)
        page.click(f"#as-hier-list button[data-hact='del'][data-hid='{info['hostId']}']")
        page.wait_for_timeout(250)
        tris = AssemblySelectors.parse_int_stat(page, AssemblySelectors.STAT_TRIANGLES)
        assert tris > 0, f"Expected triangles > 0 after host deletion, got {tris}"
        h = page.evaluate("() => window.__sceneStudio.vineHandleScreen(0)")
        assert h and isinstance(h.get("x"), (int, float)) and isinstance(h.get("y"), (int, float)), f"Expected active vine handle to remain valid after host deletion, got {h}"

        # Reset paths after host deletion: regenerated vine must use free-standing bounds (NOT deleted 3.2m wall footprint)
        reset_btn = page.locator("#as-vine-reset-paths")
        if reset_btn.is_enabled():
            reset_btn.click()
            page.wait_for_timeout(300)
        h_reset = page.evaluate("() => window.__sceneStudio.vineHandleScreen(0)")
        assert h_reset and math.isfinite(float(h_reset.get("x", float("nan")))) and math.isfinite(float(h_reset.get("y", float("nan")))), (
            f"Expected finite vineHandleScreen(0) after #as-vine-reset-paths, got {h_reset}"
        )
        vine_bounds = page.evaluate("(vid) => window.__sceneStudio.itemBounds(vid)", info["vineId"])
        assert vine_bounds and vine_bounds.get("size"), f"Missing detached vine bounds: {vine_bounds}"
        sx, _, sz = vine_bounds["size"]
        assert sx < 1.5 and sz < 1.5, (
            f"Detached vine after #as-vine-reset-paths still wrapped to deleted 3.2m wall footprint (size={vine_bounds['size']})"
        )
        assert not errors, f"Console errors: {errors}"
        return f"Deleting host item & resetting paths keeps vine free-standing (size={sx:.2f}x{sz:.2f}m)"
    finally:
        context.close()


def t2_f13_02_duplicate_vine_item(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "vine-tree")
        before = AssemblySelectors.parse_int_stat(page, AssemblySelectors.STAT_ITEMS)
        vine_id = page.evaluate("() => (window.__sceneStudio.scene.items.find(i => i.payload?.kind === 'vine' || i.category === 'vine') || {}).id")
        assert vine_id, "No vine item found in vine-tree showcase"
        page.evaluate("(id) => window.__sceneStudio.select(id)", vine_id)
        page.click(AssemblySelectors.TOOL_DUP)
        page.wait_for_timeout(300)
        after = AssemblySelectors.parse_int_stat(page, AssemblySelectors.STAT_ITEMS)
        assert after == before + 1, f"Expected items {before + 1} after duplicate, got {after}"
        assert not errors, f"Console errors: {errors}"
        return f"Duplicated vine item in vine-tree ({before} -> {after})"
    finally:
        context.close()


def t2_f13_03_non_uniform_scale_host_export_glb(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t2_f13_03")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "vine-rock")
        page.evaluate(
            """() => {
                const items = window.__sceneStudio.scene.items;
                const vine = items.find(i => Boolean(i.hostItemId));
                if (vine) window.__sceneStudio.setItemTransform(vine.hostItemId, { scale: [1.5, 0.8, 1.2] });
            }"""
        )
        page.wait_for_timeout(250)
        glb_path = AssemblySelectors.download_glb(page, out_dir)
        res = verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Vine_"])
        assert not errors, f"Console errors: {errors}"
        return f"Non-uniform scaled vine-rock GLB exported ({res['stageB']['totalTriangles']} tris)"
    finally:
        context.close()


def t2_f13_04_vine_wall_no_decor_glb_retains_wall_and_vine(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t2_f13_04")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "vine-wall")
        glb_path = AssemblySelectors.download_glb(page, out_dir, no_decor=True)
        res = verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Wall_Stone", "Mat_Vine_Stem", "Mat_Vine_Leaves"])
        assert not errors, f"Console errors: {errors}"
        return f"vine-wall excludeDecorations retains wall+vine ({res['stageB']['totalTriangles']} tris)"
    finally:
        context.close()


def t2_f13_05_rapid_showcase_switching(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        for cid in ("vine-tree", "vine-rock", "vine-wall", "underwater-reef"):
            AssemblySelectors.load_builtin_case(page, cid)
        bd = page.locator(AssemblySelectors.BACKDROP_SELECT).input_value()
        assert bd == "underwater", f"Expected backdrop='underwater' after switching to underwater-reef, got {bd!r}"
        assert not errors, f"Console errors: {errors}"
        return "Rapid showcase switching vine-tree -> vine-rock -> vine-wall -> underwater-reef clean"
    finally:
        context.close()
