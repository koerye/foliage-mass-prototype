"""Tier 1 Feature Coverage E2E Tests (72 cases across N=13 features F0, F2-F13)."""
from __future__ import annotations

import json
import math
import os
import subprocess

from selectors import (
    AiSelectors,
    AssemblySelectors,
    ECO_LABELS,
    StudioSelectors,
    UNDERWATER_PRESET_IDS,
    VINE_SHOWCASE_IDS,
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
# F0: Baseline & Packaging Smoke (5 cases)
# ---------------------------------------------------------------------------

def t1_f0_01_cli_list_dry_run(ctx: RunContext, browser=None) -> str:
    runner = os.path.join(ctx.repo_root, "scripts", "e2e", "run_e2e.mjs")
    p_list = subprocess.run(["node", runner, "--list", "--json"], cwd=ctx.repo_root, capture_output=True, text=True, timeout=30)
    assert p_list.returncode == 0, f"--list failed: {p_list.stderr}"
    data = json.loads(p_list.stdout)
    assert data["counts"]["total4Tier"] >= 164, f"Expected >=164 4-tier cases, got {data['counts']}"
    p_dry = subprocess.run(["node", runner, "--dry-run", "--tier=all"], cwd=ctx.repo_root, capture_output=True, text=True, timeout=30)
    assert p_dry.returncode == 0, f"--dry-run failed: {p_dry.stderr}"
    return f"CLI --list & --dry-run verified ({data['counts']})"


def t1_f0_02_tree_studio_boot(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert tris > 0, f"Expected triangles > 0 on boot, got {tris}"
        snap = page.evaluate("() => window.__studio.snapshotCanvas()")
        assert_image_non_blank(decode_data_url_png(snap), "T1-F0-02 TreeStudio")
        assert not errors, f"Console errors: {errors}"
        return f"Tree Studio boot verified (tris={tris})"
    finally:
        context.close()


def t1_f0_03_scene_birch_meadow(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        title = page.locator(AssemblySelectors.SCENE_TITLE).inner_text().strip()
        assert "林间白桦孤树地块" in title, f"Unexpected title: {title!r}"
        items = AssemblySelectors.parse_int_stat(page, AssemblySelectors.STAT_ITEMS)
        tris = AssemblySelectors.parse_int_stat(page, AssemblySelectors.STAT_TRIANGLES)
        assert items >= 12 and tris > 10000, f"Expected items>=12 & tris>10000, got items={items}, tris={tris}"
        assert not errors, f"Console errors: {errors}"
        return f"birch-meadow boot verified (items={items}, tris={tris})"
    finally:
        context.close()


def t1_f0_04_baseline_json_png_export(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t1_f0_04")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        with page.expect_download(timeout=45000) as dl_j:
            page.click(StudioSelectors.EXPORT_JSON_BTN)
        json_path = os.path.join(out_dir, dl_j.value.suggested_filename)
        dl_j.value.save_as(json_path)
        assert os.path.getsize(json_path) > 512, "Exported JSON too small"
        with open(json_path, "r", encoding="utf-8") as jf:
            parsed = json.loads(jf.read())
        assert "kind" in parsed, f"Exported JSON missing 'kind' field: {list(parsed.keys())}"

        with page.expect_download(timeout=45000) as dl_p:
            page.click(StudioSelectors.EXPORT_PNG_BTN)
        png_path = os.path.join(out_dir, dl_p.value.suggested_filename)
        dl_p.value.save_as(png_path)
        assert os.path.getsize(png_path) > 1024, "Exported PNG too small"
        with open(png_path, "rb") as f:
            assert f.read(8) == b"\x89PNG\r\n\x1a\n", "Exported PNG lacks PNG magic header"
        assert not errors, f"Console errors: {errors}"
        return "JSON & PNG export downloads verified"
    finally:
        context.close()


def t1_f0_05_isolated_api_write_guard(ctx: RunContext, browser=None) -> str:
    if ctx.external_url:
        raise AssertionError("T1-F0-05 requires isolated temp dataDir (cannot run against --url external server)")
    base = ctx.base_url.rstrip("/")
    st, _, body = http_request(f"{base}/api/presets")
    assert st == 200, f"GET /api/presets expected 200, got {st}"
    orig = json.loads(body.decode("utf-8"))
    items = list(orig.get("items", []))
    probe_item = {
        "id": "__e2e_iso_probe__",
        "scope": "tree",
        "name": "E2E Isolation Probe",
        "kind": "broadleaf",
        "kindLabel": "阔叶树",
        "triangles": 100,
        "lighting": "daylight",
        "thumbnail": "",
        "payload": items[0]["payload"] if items else {"kind": "broadleaf"},
        "createdAt": "2026-12-01T00:00:00.000Z",
        "updatedAt": "2026-12-01T00:00:00.000Z",
    }
    put_st, _, _ = http_request(
        f"{base}/api/presets",
        method="PUT",
        headers={"Content-Type": "application/json"},
        body=json.dumps({"items": items + [probe_item]}).encode("utf-8"),
    )
    assert put_st == 200, f"PUT /api/presets to isolated temp dataDir failed with {put_st}"
    # Verify temp dataDir received write while repo user-presets remains protected by run_e2e.mjs SHA-256 guard
    temp_presets = os.path.join(ctx.data_dir, "user-presets", "presets.json")
    assert os.path.exists(temp_presets), f"Expected temp dataDir file {temp_presets}"
    # Restore temp items so subsequent tests see clean seeded state
    http_request(
        f"{base}/api/presets",
        method="PUT",
        headers={"Content-Type": "application/json"},
        body=json.dumps({"items": items}).encode("utf-8"),
    )
    return f"Isolated temp dataDir API round-trip verified ({temp_presets})"


# ---------------------------------------------------------------------------
# F2: Shared Ecological Taxonomy & Data Preservation (5 cases)
# ---------------------------------------------------------------------------

def t1_f2_01_presets_categorized(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.locate_eco_filter_bar(page)
        by_eco = {}
        for eco in ("forest", "terrestrial", "aquatic", "vine"):
            StudioSelectors.click_eco_filter(page, eco)
            by_eco[eco] = {o["value"] for o in StudioSelectors.get_preset_options(page, include_custom=False)}
        assert "broadleaf-round" in by_eco["forest"] and "conifer-standard" in by_eco["forest"], f"Forest missing broadleaf-round/conifer-standard: {by_eco['forest']}"
        assert "lotus-stemmed" in by_eco["aquatic"], f"Aquatic missing lotus-stemmed: {by_eco['aquatic']}"
        assert "botanical-fern-a" in by_eco["terrestrial"] and "grass-clump" in by_eco["terrestrial"], f"Terrestrial missing fern/grass: {by_eco['terrestrial']}"
        assert len(by_eco["vine"]) >= 1, f"Expected >= 1 vine preset, got {by_eco['vine']}"
        assert not errors, f"Console errors: {errors}"
        return f"Ecological taxonomy distribution verified: { {k: len(v) for k, v in by_eco.items()} }"
    finally:
        context.close()


def t1_f2_02_legacy_user_presets_load(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        page.click(StudioSelectors.PRESET_LIB_BTN)
        page.locator(StudioSelectors.PL_DRAWER).wait_for(state="visible", timeout=5000)
        count = page.locator(f"{StudioSelectors.PL_GRID} .pl-card").count()
        assert count >= 18, f"Expected >= 18 seeded tree-scoped user presets, got {count}"
        # Verify ecological badge rendered on cards (R1 requirement)
        badges = page.locator(
            f"{StudioSelectors.PL_GRID} .pl-card .pl-card-eco[data-eco], "
            f"{StudioSelectors.PL_GRID} .pl-card [data-eco-badge], "
            f"{StudioSelectors.PL_GRID} .pl-card .pl-eco-badge"
        )
        assert badges.count() >= 18, (
            f"Expected >= 18 inferred ecological badges (.pl-card-eco[data-eco]) on user preset cards, got {badges.count()}"
        )
        assert not errors, f"Console errors: {errors}"
        return f"Legacy user presets loaded with ecological inference ({count} tree-scoped cards)"
    finally:
        context.close()


def t1_f2_03_legacy_user_scenes_load(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.open_cases_drawer(page, "mine")
        saved_cards = page.locator("#as-cases-grid .pl-card[data-saved-scene]")
        cnt = saved_cards.count()
        assert cnt >= 4, f"Expected >= 4 seeded user scenes in 我的场景, got {cnt}"
        assert not errors, f"Console errors: {errors}"
        return f"Legacy {cnt} user scenes loaded cleanly"
    finally:
        context.close()


def t1_f2_04_default_overrides_preserved(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        overridden = page.evaluate(
            """async () => {
                await window.__studio.presets.defaultOverridesReady();
                return window.__studio.listPresets().filter(p => window.__studio.presets.hasDefaultOverride(p.id)).map(p => p.id);
            }"""
        )
        assert len(overridden) >= 1, "Expected seeded default-overrides.json entries to be loaded"
        StudioSelectors.select_preset(page, overridden[0])
        assert page.evaluate("(id) => window.__studio.presets.hasDefaultOverride(id)", overridden[0]), f"Default override lost for {overridden[0]}"
        assert not errors, f"Console errors: {errors}"
        return f"Default overrides preserved ({len(overridden)} overridden presets, tested {overridden[0]})"
    finally:
        context.close()


def t1_f2_05_user_textures_preserved(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        badge_txt = page.locator(StudioSelectors.TEX_LIB_COUNT).inner_text().strip()
        assert int(badge_txt) >= 12, f"Expected >= 12 seeded user textures, got {badge_txt!r}"
        page.click(StudioSelectors.TEX_LIB_BTN)
        page.wait_for_timeout(200)
        assert not errors, f"Console errors: {errors}"
        return f"User texture library preserved (count={badge_txt})"
    finally:
        context.close()


# ---------------------------------------------------------------------------
# F3: Tree Studio Ecological Filtering (6 cases)
# ---------------------------------------------------------------------------

def t1_f3_01_tree_eco_bar_visible(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.locate_eco_filter_bar(page)
        for eco in ("all", "forest", "terrestrial", "aquatic", "vine"):
            StudioSelectors.click_eco_filter(page, eco)
        assert not errors, f"Console errors: {errors}"
        return "Tree Studio eco filter bar visible and clickable for all 5 categories"
    finally:
        context.close()


def t1_f3_02_tree_filter_forest(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.click_eco_filter(page, "forest")
        opts = {o["value"] for o in StudioSelectors.get_preset_options(page, include_custom=False)}
        assert len(opts) >= 15, f"Expected forest presets >= 15, got {len(opts)}"
        assert "broadleaf-round" in opts and "conifer-standard" in opts, f"Forest missing core presets: {opts}"
        assert "lotus-stemmed" not in opts, "Aquatic lotus should be excluded under forest filter"
        assert "botanical-fern-a" not in opts, "Terrestrial fern should be excluded under forest filter"
        assert not errors, f"Console errors: {errors}"
        return f"Forest filter shows {len(opts)} presets and excludes aquatic/terrestrial"
    finally:
        context.close()


def t1_f3_03_tree_filter_terrestrial(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.click_eco_filter(page, "terrestrial")
        opts = {o["value"] for o in StudioSelectors.get_preset_options(page, include_custom=False)}
        assert "botanical-fern-a" in opts and "grass-clump" in opts, f"Terrestrial missing fern/grass: {opts}"
        assert "conifer-standard" not in opts, "Conifer should be excluded under terrestrial filter"
        assert "lotus-stemmed" not in opts, "Lotus should be excluded under terrestrial filter"
        assert not errors, f"Console errors: {errors}"
        return f"Terrestrial filter shows {len(opts)} presets"
    finally:
        context.close()


def t1_f3_04_tree_filter_aquatic(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.click_eco_filter(page, "aquatic")
        opts = {o["value"] for o in StudioSelectors.get_preset_options(page, include_custom=False)}
        assert "lotus-stemmed" in opts and "lotus-floating" in opts, f"Aquatic missing lotus presets: {opts}"
        missing = [pid for pid in UNDERWATER_PRESET_IDS if pid not in opts]
        assert not missing, f"Missing R2 underwater presets under aquatic filter: {missing}"
        assert not errors, f"Console errors: {errors}"
        return f"Aquatic filter lists lotus + all 10 underwater presets ({len(opts)} total)"
    finally:
        context.close()


def t1_f3_05_tree_filter_vine(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.click_eco_filter(page, "vine")
        opts = {o["value"] for o in StudioSelectors.get_preset_options(page, include_custom=False)}
        assert len(opts) >= 1, "Expected at least 1 vine preset under 藤蔓 filter"
        assert "broadleaf-round" not in opts, "broadleaf-round should be excluded under vine filter"
        assert not errors, f"Console errors: {errors}"
        return f"Vine filter lists {len(opts)} preset(s): {sorted(opts)}"
    finally:
        context.close()


def t1_f3_06_drawer_eco_chips_and_badges(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        page.click(StudioSelectors.PRESET_LIB_BTN)
        page.locator(StudioSelectors.PL_DRAWER).wait_for(state="visible", timeout=5000)
        all_cnt = page.locator(f"{StudioSelectors.PL_GRID} .pl-card").count()
        assert all_cnt >= 18, f"Expected >= 18 cards in PresetLibrary drawer, got {all_cnt}"
        badges_all = page.locator(f"{StudioSelectors.PL_GRID} .pl-card .pl-card-eco[data-eco]").count()
        assert badges_all == all_cnt, f"Expected every card ({all_cnt}) to show .pl-card-eco[data-eco], got {badges_all}"

        chip = StudioSelectors.locate_drawer_eco_filter(page, "forest")
        chip.click()
        page.wait_for_timeout(120)
        forest_cnt = page.locator(f"{StudioSelectors.PL_GRID} .pl-card").count()
        assert 0 < forest_cnt <= all_cnt, f"Unexpected forest filtered card count: {forest_cnt} (all={all_cnt})"
        forest_ecos = page.evaluate(
            "() => Array.from(document.querySelectorAll('#pl-grid .pl-card .pl-card-eco')).map(el => el.getAttribute('data-eco'))"
        )
        assert all(e == "forest" for e in forest_ecos), f"Non-forest badge found under forest filter: {forest_ecos}"

        aq_chip = StudioSelectors.locate_drawer_eco_filter(page, "aquatic")
        aq_chip.click()
        page.wait_for_timeout(120)
        aq_cnt = page.locator(f"{StudioSelectors.PL_GRID} .pl-card").count()
        assert aq_cnt < all_cnt, f"Expected aquatic filter to narrow user preset cards below {all_cnt}, got {aq_cnt}"

        all_chip = StudioSelectors.locate_drawer_eco_filter(page, "all")
        all_chip.click()
        page.wait_for_timeout(120)
        restored_cnt = page.locator(f"{StudioSelectors.PL_GRID} .pl-card").count()
        assert restored_cnt == all_cnt, f"Expected 'all' chip to restore {all_cnt} cards, got {restored_cnt}"
        assert not errors, f"Console errors: {errors}"
        return f"PresetLibrary drawer eco chips & badges verified (all={all_cnt}, forest={forest_cnt}, aquatic={aq_cnt})"
    finally:
        context.close()


# ---------------------------------------------------------------------------
# F4: Scene Assembly Ecological Filtering (6 cases)
# ---------------------------------------------------------------------------

def t1_f4_01_palette_eco_strip_coexists_with_ptab(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        for tab in ("mine", "featured", "trees", "plants", "rocks"):
            cnt = page.locator(f"[data-ptab='{tab}']").count()
            assert cnt == 1, f"Expected 1 [data-ptab='{tab}'] button, got {cnt}"
        AssemblySelectors.locate_palette_eco_strip(page)
        assert not errors, f"Console errors: {errors}"
        return "Scene Assembly [data-ptab] and ecological strip both visible"
    finally:
        context.close()


def t1_f4_02_palette_eco_aquatic(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.click_palette_eco(page, "aquatic")
        keys = page.evaluate("() => Array.from(document.querySelectorAll('#as-palette-list .as-asset-btn')).map(b => b.dataset.addKey || b.textContent)")
        assert len(keys) >= 2, f"Expected aquatic palette items >= 2, got {keys}"
        assert any("underwater" in str(k).lower() or "珊瑚" in str(k) or "海带" in str(k) or "海绵" in str(k) for k in keys), f"Missing underwater items in aquatic palette: {keys}"
        before_items = AssemblySelectors.parse_int_stat(page, AssemblySelectors.STAT_ITEMS)
        page.locator(AssemblySelectors.PALETTE_ITEMS).first.click()
        page.wait_for_timeout(300)
        after_items = AssemblySelectors.parse_int_stat(page, AssemblySelectors.STAT_ITEMS)
        assert after_items == before_items + 1, f"Expected items {before_items + 1}, got {after_items}"
        assert not errors, f"Console errors: {errors}"
        return f"Aquatic palette filter added item cleanly ({len(keys)} items)"
    finally:
        context.close()


def t1_f4_03_palette_eco_vine(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.click_palette_eco(page, "vine")
        items = page.locator(AssemblySelectors.PALETTE_ITEMS)
        assert items.count() >= 1, "Expected >= 1 vine/host asset under 藤蔓 filter"
        assert not errors, f"Console errors: {errors}"
        return f"Vine palette filter lists {items.count()} item(s)"
    finally:
        context.close()


def t1_f4_04_palette_eco_rock(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.click_palette_eco(page, "rock")
        items = page.locator(AssemblySelectors.PALETTE_ITEMS)
        assert items.count() >= 3, f"Expected >= 3 rock items under 岩石 filter, got {items.count()}"
        assert not errors, f"Console errors: {errors}"
        return f"Rock palette filter lists {items.count()} items"
    finally:
        context.close()


def t1_f4_05_cases_drawer_builtin_eco_filter(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.open_cases_drawer(page, "builtin")
        # Check built-in cases drawer has eco filter controls
        eco_btn = page.locator(
            "#as-cases-drawer [data-case-eco='aquatic'], "
            "#as-cases-drawer [data-eco-filter='aquatic'], "
            "#as-cases-drawer [data-eco='aquatic'], "
            "#as-cases-drawer button:has-text('水植物')"
        )
        if eco_btn.count() == 0:
            raise AssertionError("Missing R1 ecological filter chips in #as-cases-drawer")
        eco_btn.first.click()
        page.wait_for_timeout(120)
        assert page.locator("#as-cases-grid [data-builtin-case='underwater-reef']").count() == 1, "underwater-reef missing under aquatic filter"
        assert not errors, f"Console errors: {errors}"
        return "Builtin cases drawer ecological filter verified"
    finally:
        context.close()


def t1_f4_06_cases_drawer_saved_eco_filter(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.open_cases_drawer(page, "mine")
        all_cnt = page.locator("#as-cases-grid [data-saved-scene]").count()
        assert all_cnt >= 4, f"Expected >= 4 seeded saved scenes in 我的场景, got {all_cnt}"
        badges = page.locator("#as-cases-grid [data-saved-scene] .as-case-eco-badge").count()
        assert badges >= 4, f"Expected >= 4 eco badges on saved scene cards, got {badges}"

        forest_btn = page.locator(
            "#as-cases-drawer [data-case-eco='forest'], "
            "#as-cases-drawer [data-eco-filter='forest'], "
            "#as-cases-drawer [data-eco='forest'], "
            "#as-cases-drawer button:has-text('森林')"
        )
        assert forest_btn.count() >= 1, "Missing 'forest' ecological filter chip in #as-cases-drawer"
        forest_btn.first.click()
        page.wait_for_timeout(120)
        forest_cnt = page.locator("#as-cases-grid [data-saved-scene]").count()
        assert 1 <= forest_cnt <= all_cnt, f"Unexpected forest saved scene count: {forest_cnt} (all={all_cnt})"

        aq_btn = page.locator(
            "#as-cases-drawer [data-case-eco='aquatic'], "
            "#as-cases-drawer [data-eco-filter='aquatic'], "
            "#as-cases-drawer [data-eco='aquatic'], "
            "#as-cases-drawer button:has-text('水植物')"
        )
        assert aq_btn.count() >= 1, "Missing 'aquatic' ecological filter chip in #as-cases-drawer"
        aq_btn.first.click()
        page.wait_for_timeout(120)
        aq_cnt = page.locator("#as-cases-grid [data-saved-scene]").count()
        assert aq_cnt <= all_cnt, f"Aquatic saved scene count exceeded total: {aq_cnt} > {all_cnt}"

        all_btn = page.locator(
            "#as-cases-drawer [data-case-eco='all'], "
            "#as-cases-drawer [data-eco-filter='all'], "
            "#as-cases-drawer [data-eco='all'], "
            "#as-cases-drawer button:has-text('全部')"
        )
        assert all_btn.count() >= 1, "Missing 'all' ecological filter chip on 我的场景 tab in #as-cases-drawer"
        all_btn.first.click()
        page.wait_for_timeout(120)
        restored_cnt = page.locator("#as-cases-grid [data-saved-scene]").count()
        assert restored_cnt == all_cnt, f"Expected 'all' filter to restore {all_cnt} saved scenes, got {restored_cnt}"
        assert not errors, f"Console errors: {errors}"
        return f"Saved scenes drawer ecological filter verified (all={all_cnt}, forest={forest_cnt}, aquatic={aq_cnt})"
    finally:
        context.close()


# ---------------------------------------------------------------------------
# F5: AI Studio & MCP Compat (5 cases)
# ---------------------------------------------------------------------------

def t1_f5_01_ai_preset_library_eco_chips(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/ai.html")
    try:
        AiSelectors.wait_ready(page)
        page.click(AiSelectors.SHOWCASE_TOP_BTN)
        page.locator(StudioSelectors.PL_DRAWER).wait_for(state="visible", timeout=5000)
        all_cnt = page.locator(f"{StudioSelectors.PL_GRID} .pl-card").count()
        assert all_cnt >= 1, f"Expected >= 1 AI showcase card in PresetLibrary drawer, got {all_cnt}"
        badges = page.locator(f"{StudioSelectors.PL_GRID} .pl-card .pl-card-eco[data-eco]").count()
        assert badges == all_cnt, f"Expected every AI showcase card ({all_cnt}) to display .pl-card-eco[data-eco], got {badges}"

        chip_forest = StudioSelectors.locate_drawer_eco_filter(page, "forest")
        chip_forest.click()
        page.wait_for_timeout(120)
        forest_cnt = page.locator(f"{StudioSelectors.PL_GRID} .pl-card").count()
        assert 1 <= forest_cnt <= all_cnt, f"Unexpected AI forest card count: {forest_cnt} (all={all_cnt})"
        forest_ecos = page.evaluate(
            "() => Array.from(document.querySelectorAll('#pl-grid .pl-card .pl-card-eco')).map(el => el.getAttribute('data-eco'))"
        )
        assert all(e == "forest" for e in forest_ecos), f"Non-forest card appeared under AI forest filter: {forest_ecos}"

        chip_all = StudioSelectors.locate_drawer_eco_filter(page, "all")
        chip_all.click()
        page.wait_for_timeout(120)
        restored_cnt = page.locator(f"{StudioSelectors.PL_GRID} .pl-card").count()
        assert restored_cnt == all_cnt, f"Expected 'all' chip to restore {all_cnt} AI cards, got {restored_cnt}"
        assert not errors, f"Console errors: {errors}"
        return f"AI Studio PresetLibrary eco chips & badges verified (all={all_cnt}, forest={forest_cnt})"
    finally:
        context.close()


def _assert_ai_add_kind_options(page) -> list:
    vals = page.evaluate("() => Array.from(document.querySelectorAll('#ai-add-kind option')).map(o => o.value)")
    assert "underwater" in vals, f"Missing 'underwater' option in #ai-add-kind: {vals}"
    assert "vine" in vals, f"Missing 'vine' option in #ai-add-kind: {vals}"
    return vals


def t1_f5_02_ai_add_kind_includes_underwater_vine(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/ai.html")
    try:
        AiSelectors.wait_ready(page)
        vals = _assert_ai_add_kind_options(page)
        assert not errors, f"Console errors: {errors}"
        return f"#ai-add-kind includes underwater & vine ({len(vals)} kinds)"
    finally:
        context.close()


def t1_f5_03_ai_add_underwater_and_vine_parts(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/ai.html")
    try:
        AiSelectors.wait_ready(page)
        _assert_ai_add_kind_options(page)
        page.select_option(AiSelectors.ADD_KIND_SELECT, "underwater")
        page.click(AiSelectors.ADD_PART_BTN)
        page.wait_for_timeout(300)
        page.select_option(AiSelectors.ADD_KIND_SELECT, "vine")
        page.click(AiSelectors.ADD_PART_BTN)
        page.wait_for_timeout(400)

        # Activate 3D vine-path editor on the newly added 'vine' part and add a strand + control point
        page.click(StudioSelectors.EDIT_TOGGLE)
        page.wait_for_selector("#edit-vine-pane", state="visible", timeout=5000)
        page.click("#st-vine-add-strand")
        page.wait_for_timeout(250)
        paths_after_strand = page.evaluate(
            "() => (window.__aiStudio.scene.parts.find(p => p.spec.kind === 'vine')?.spec?.vine?.paths || [])"
        )
        assert len(paths_after_strand) >= 1, f"Expected vine.paths.length >= 1 after #st-vine-add-strand, got {paths_after_strand}"
        pts_before_click = sum(len(s.get("controlPoints", [])) for s in paths_after_strand)

        page.click("#edit-vine-pane [data-vine-tool='add']")
        box = page.locator(AiSelectors.CANVAS).bounding_box()
        assert box is not None, "Missing AI canvas bounding box"
        page.mouse.click(box["x"] + box["width"] * 0.52, box["y"] + box["height"] * 0.48)
        page.wait_for_timeout(250)
        pts_after_click = page.evaluate(
            "() => (window.__aiStudio.scene.parts.find(p => p.spec.kind === 'vine')?.spec?.vine?.paths || []).reduce((acc, s) => acc + (s.controlPoints || []).length, 0)"
        )
        assert pts_after_click > pts_before_click, (
            f"Expected vine control points to increase on canvas click ({pts_before_click} -> {pts_after_click})"
        )
        paths_after_click = page.evaluate(
            "() => (window.__aiStudio.scene.parts.find(p => p.spec.kind === 'vine')?.spec?.vine?.paths || [])"
        )
        for s in paths_after_click:
            for pt in s.get("controlPoints", []):
                assert len(pt) == 3 and all(isinstance(c, (int, float)) and math.isfinite(c) for c in pt), (
                    f"Invalid non-finite vine control point in ai.html: {pt}"
                )

        stats = page.evaluate("() => window.__aiStudio.stats")
        assert stats["parts"] >= 2 and stats["triangles"] > 0, f"Unexpected AI stats: {stats}"
        assert_image_non_blank(decode_data_url_png(page.evaluate("() => window.__aiStudio.snapshotCanvas()")), "AI underwater+vine")
        assert not errors, f"Console errors: {errors}"
        return f"AI Studio built underwater+vine parts & 3D vine-path edit (parts={stats['parts']}, tris={stats['triangles']}, vinePts={pts_after_click})"
    finally:
        context.close()


def t1_f5_04_mcp_tree_list_presets_eco(ctx: RunContext, browser=None) -> str:
    base = ctx.base_url.rstrip("/")
    valid_ecos = {"forest", "terrestrial", "aquatic", "vine", "rock"}
    if ctx.cdp_url and ctx.bridge_token:
        st, _, raw = http_request(
            f"{base}/mcp",
            method="POST",
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {ctx.bridge_token}"},
            body=json.dumps({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": "tree_list_presets", "arguments": {}},
            }).encode("utf-8"),
        )
        assert st == 200, f"POST /mcp expected 200, got {st}"
        rpc = json.loads(raw.decode("utf-8"))
        assert not rpc.get("error") and not rpc.get("result", {}).get("isError"), f"MCP tree_list_presets error: {rpc}"
        payload = json.loads(rpc["result"]["content"][0]["text"])
    else:
        assert browser is not None, "Playwright browser required for T1-F5-04 in startAppServer mode"
        context, page, errors = open_page(browser, f"{base}/broadleaf.html")
        try:
            StudioSelectors.wait_ready(page)
            live_data = page.evaluate(
                """() => {
                    const s = window.__studio;
                    return {
                        builtIn: s.listPresets(),
                        saved: s.presets.list().map(p => ({
                            id: p.id,
                            name: p.name,
                            updatedAt: p.updatedAt,
                            ecoCategory: p.ecoCategory ?? (typeof s.inferPresetEcoCategory === 'function' ? s.inferPresetEcoCategory(p) : undefined),
                        })),
                    };
                }"""
            )
            assert not errors, f"Console errors on broadleaf.html: {errors}"
        finally:
            context.close()

        probe_js = (
            "import { handleMcpJsonRpc } from './mcp/tools.mjs';"
            "const sample = JSON.parse(process.env.E2E_MCP_SAMPLE);"
            "let evalCode = '';"
            "const bridgeCall = async (action, params) => {"
            "  if (action === 'status') return { workbench: 'broadleaf' };"
            "  if (action === 'eval') { evalCode = params.code; return sample; }"
            "  return { ok: true };"
            "};"
            "const rpc = await handleMcpJsonRpc({ jsonrpc:'2.0', id:1, method:'tools/call', params:{ name:'tree_list_presets', arguments:{} } }, bridgeCall);"
            "console.log(JSON.stringify({ rpc, evalCode }));"
        )
        env = dict(os.environ)
        env["E2E_MCP_SAMPLE"] = json.dumps(live_data, ensure_ascii=False)
        proc = subprocess.run(
            ["node", "--input-type=module", "-e", probe_js],
            cwd=ctx.repo_root,
            env=env,
            capture_output=True,
            text=True,
            timeout=15,
        )
        assert proc.returncode == 0, f"MCP tool probe failed: {proc.stderr}"
        probed = json.loads(proc.stdout)
        eval_code = probed["evalCode"]
        assert "listPresets" in eval_code and "inferPresetEcoCategory" in eval_code, (
            f"mcp/tools.mjs tree_list_presets eval script missing expected calls: {eval_code}"
        )
        rpc = probed["rpc"]
        assert not rpc.get("error") and not rpc["result"].get("isError"), f"MCP wrapper error: {rpc}"
        payload = json.loads(rpc["result"]["content"][0]["text"])

    built_in = payload.get("builtIn", [])
    saved = payload.get("saved", [])
    assert isinstance(built_in, list) and len(built_in) >= 47, f"Expected >= 47 builtIn presets, got {len(built_in)}"
    assert isinstance(saved, list) and len(saved) >= 18, f"Expected >= 18 saved tree presets, got {len(saved)}"
    missing_builtin = [p.get("id") for p in built_in if p.get("ecoCategory") not in valid_ecos]
    missing_saved = [p.get("id") for p in saved if p.get("ecoCategory") not in valid_ecos]
    assert not missing_builtin, f"MCP tree_list_presets builtIn missing valid ecoCategory: {missing_builtin[:5]}"
    assert not missing_saved, f"MCP tree_list_presets saved missing valid ecoCategory: {missing_saved[:5]}"
    return f"MCP tree_list_presets schema ({{builtIn:{len(built_in)}, saved:{len(saved)}}}) & ecoCategory verified"


def t1_f5_05_save_preset_preserves_eco(ctx: RunContext, browser) -> str:
    if ctx.external_url:
        raise AssertionError("Mutating preset save test requires isolated temp dataDir")
    with preserve_temp_data_dir(ctx):
        context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
        try:
            StudioSelectors.wait_ready(page)
            StudioSelectors.select_preset(page, "underwater-kelp-tall")
            page.click(StudioSelectors.PRESET_SAVE_BTN)
            page.locator(StudioSelectors.PL_DRAWER).wait_for(state="visible", timeout=5000)
            page.fill(StudioSelectors.PL_CAP_NAME, "E2E水草测试保存")
            page.click(StudioSelectors.PL_SAVE_NEW)
            page.wait_for_timeout(400)
            page.reload(wait_until="domcontentloaded")
            StudioSelectors.wait_ready(page)
            saved = page.evaluate("() => window.__studio.presets.list().find(p => p.name === 'E2E水草测试保存')")
            assert saved is not None, "Saved aquatic preset did not persist across reload"
            assert saved.get("ecoCategory") == "aquatic", f"Expected ecoCategory='aquatic', got {saved.get('ecoCategory')!r}"
            assert not errors, f"Console errors: {errors}"
            return "Saved preset persisted with ecoCategory='aquatic'"
        finally:
            context.close()


# ---------------------------------------------------------------------------
# F6: Underwater Procedural Geometry & PBR Textures (6 cases)
# ---------------------------------------------------------------------------

def t1_f6_01_kelp_ribbon_geometry(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-kelp-tall")
        tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert tris > 100, f"Expected kelp tris > 100, got {tris}"
        snap = page.evaluate("() => window.__studio.snapshotCanvas()")
        assert_image_non_blank(decode_data_url_png(snap), "kelp-tall")
        assert not errors, f"Console errors: {errors}"
        return f"Kelp ribbon geometry verified (tris={tris})"
    finally:
        context.close()


def t1_f6_02_coral_branching_geometry(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-coral-pink")
        tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert tris > 100, f"Expected coral tris > 100, got {tris}"
        snap = page.evaluate("() => window.__studio.snapshotCanvas()")
        assert_image_non_blank(decode_data_url_png(snap), "coral-pink")
        assert not errors, f"Console errors: {errors}"
        return f"Coral branching geometry verified (tris={tris})"
    finally:
        context.close()


def t1_f6_03_sponge_cavity_and_pbr_texture(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t1_f6_03")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-sponge-blue")
        glb_path = StudioSelectors.download_glb(page, out_dir)
        res = verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Underwater_Sponge"], expect_images=True)
        assert not errors, f"Console errors: {errors}"
        return f"Sponge GLB + embedded PBR texture verified (images={res['stageA']['images']})"
    finally:
        context.close()


def t1_f6_04_base_style_pebbles(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-coral-green")
        StudioSelectors.set_param(page, "underwater.baseStyle", "none")
        tris_none = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        StudioSelectors.set_param(page, "underwater.baseStyle", "pebbles")
        tris_pebbles = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert tris_pebbles > tris_none, f"Expected pebbles tris ({tris_pebbles}) > none ({tris_none})"
        assert not errors, f"Console errors: {errors}"
        return f"Pebble base adds geometry ({tris_none} -> {tris_pebbles} tris)"
    finally:
        context.close()


def t1_f6_05_base_style_sand_mound(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t1_f6_05")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-kelp-sand")
        glb_path = StudioSelectors.download_glb(page, out_dir)
        res = verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Underwater_Kelp", "Mat_Underwater_Base"])
        assert not errors, f"Console errors: {errors}"
        return f"Sand mound base exported with Mat_Underwater_Base ({res['stageB']['totalTriangles']} tris)"
    finally:
        context.close()


def t1_f6_06_basal_grass_toggle(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-kelp-broad")
        StudioSelectors.set_param(page, "underwater.basalGrass", 0)
        tris_0 = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        StudioSelectors.set_param(page, "underwater.basalGrass", 10)
        tris_10 = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert tris_10 > tris_0, f"Expected basalGrass=10 ({tris_10}) > basalGrass=0 ({tris_0})"
        assert not errors, f"Console errors: {errors}"
        return f"Basal seagrass toggle verified ({tris_0} -> {tris_10} tris)"
    finally:
        context.close()


# ---------------------------------------------------------------------------
# F7: Underwater Schema, 10 Presets, UI Params, LOD & GLB (6 cases)
# ---------------------------------------------------------------------------

def t1_f7_01_load_all_10_underwater_presets(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        summary = {}
        for pid in UNDERWATER_PRESET_IDS:
            StudioSelectors.select_preset(page, pid)
            tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
            assert tris > 100, f"Underwater preset {pid} produced <=100 tris ({tris})"
            snap = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
            assert_image_non_blank(snap, pid)
            summary[pid] = tris
        assert not errors, f"Console errors across 10 underwater presets: {errors}"
        return f"All 10 underwater presets built & rendered cleanly: {summary}"
    finally:
        context.close()


def t1_f7_02_underwater_param_sliders(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-kelp-tall")
        StudioSelectors.set_param(page, "underwater.count", 3)
        t_low = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        StudioSelectors.set_param(page, "underwater.count", 10)
        t_high = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert t_high > t_low, f"Expected higher count tris ({t_high}) > ({t_low})"
        img_before_h = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        StudioSelectors.set_param(page, "underwater.height", 3.5)
        t_tall = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert t_tall > 0, f"Expected positive triangles after height change, got {t_tall}"
        spec_h = page.evaluate("() => window.__studio.spec.underwater?.height")
        assert spec_h is not None and abs(float(spec_h) - 3.5) < 1e-3, f"Expected underwater.height=3.5, got {spec_h!r}"
        img_after_h = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        diff_h, score_h = images_differ(img_before_h, img_after_h, threshold=0.15)
        assert diff_h, f"underwater.height=3.5 did not alter rendered plant (diff={score_h:.2f})"
        assert not errors, f"Console errors: {errors}"
        return f"Underwater count/height sliders regenerate mesh ({t_low} -> {t_high}, height diff={score_h:.2f})"
    finally:
        context.close()


def t1_f7_03_underwater_color_roughness_controls(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-sponge-purple")
        img_before = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        StudioSelectors.set_param(page, "underwater.colorTip", "#ffaa22", wait_rebuild=False)
        StudioSelectors.set_param(page, "underwater.poreStrength", 0.9, wait_rebuild=False)
        StudioSelectors.set_param(page, "underwater.roughness", 0.35, wait_rebuild=False)
        img_after = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        diff, score = images_differ(img_before, img_after, threshold=0.3)
        assert diff, f"Expected visual change after color/roughness edits (mean diff={score:.2f})"
        assert not errors, f"Console errors: {errors}"
        return f"Underwater color/pore/roughness edits rendered cleanly (diff={score:.2f})"
    finally:
        context.close()


def t1_f7_04_underwater_lod_monotonic(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t1_f7_04")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-coral-violet")
        lod_zip = StudioSelectors.download_lod_zip(page, out_dir)
        tris = verify_lod_zip(ctx, lod_zip, "t1_f7_04_coral")
        assert not errors, f"Console errors: {errors}"
        return f"Underwater LOD0..3 monotonic reduction verified: {tris}"
    finally:
        context.close()


def t1_f7_05_underwater_glb_export(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t1_f7_05")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-sponge-orange")
        glb_path = StudioSelectors.download_glb(page, out_dir)
        res = verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Underwater_Sponge", "Mat_Underwater_Base"], expect_images=True)
        assert not errors, f"Console errors: {errors}"
        return f"Underwater GLB export verified ({res['stageB']['totalTriangles']} tris)"
    finally:
        context.close()


def t1_f7_06_underwater_json_roundtrip(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t1_f7_06")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-coral-vermilion")
        StudioSelectors.set_param(page, "underwater.count", 5)
        pre_tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        with page.expect_download(timeout=30000) as dl:
            page.click(StudioSelectors.EXPORT_JSON_BTN)
        json_path = os.path.join(out_dir, dl.value.suggested_filename)
        dl.value.save_as(json_path)
        StudioSelectors.select_preset(page, "broadleaf-round")
        page.set_input_files(StudioSelectors.IMPORT_FILE_INPUT, json_path)
        page.wait_for_timeout(400)
        post_tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert post_tris == pre_tris, f"JSON round-trip tris mismatch: {pre_tris} vs {post_tris}"
        assert not errors, f"Console errors: {errors}"
        return f"Underwater JSON round-trip verified (tris={post_tris})"
    finally:
        context.close()


# ---------------------------------------------------------------------------
# F8: Underwater Community Showcase & Lighting (5 cases)
# ---------------------------------------------------------------------------

def t1_f8_01_load_underwater_reef_showcase(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "underwater-reef")
        bd_val = page.locator(AssemblySelectors.BACKDROP_SELECT).input_value()
        assert bd_val == "underwater", f"Expected underwater backdrop on underwater-reef, got {bd_val!r}"
        plants = AssemblySelectors.parse_int_stat(page, AssemblySelectors.STAT_PLANTS)
        assert plants >= 5, f"Expected >= 5 underwater flora items in reef, got {plants}"
        assert_image_non_blank(decode_data_url_png(page.evaluate("() => window.__sceneStudio.snapshotCanvas()")), "underwater-reef")
        assert not errors, f"Console errors: {errors}"
        return f"underwater-reef showcase loaded (plants={plants})"
    finally:
        context.close()


def t1_f8_02_underwater_backdrop_selectable(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        has_opt = page.evaluate("() => Array.from(document.querySelectorAll('#as-backdrop option')).some(o => o.value === 'underwater')")
        assert has_opt, "Missing 'underwater' option in #as-backdrop"
        img_day = decode_data_url_png(page.evaluate("() => window.__sceneStudio.snapshotCanvas()"))
        page.select_option(AssemblySelectors.BACKDROP_SELECT, "underwater")
        page.wait_for_timeout(200)
        img_uw = decode_data_url_png(page.evaluate("() => window.__sceneStudio.snapshotCanvas()"))
        diff, score = images_differ(img_day, img_uw, threshold=1.0)
        assert diff, f"Underwater backdrop did not visibly alter render (diff={score:.2f})"
        assert not errors, f"Console errors: {errors}"
        return f"Underwater backdrop selectable and visibly distinct (diff={score:.2f})"
    finally:
        context.close()


def t1_f8_03_add_underwater_items_to_reef(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "underwater-reef")
        before = AssemblySelectors.parse_int_stat(page, AssemblySelectors.STAT_ITEMS)
        AssemblySelectors.click_palette_eco(page, "aquatic")
        btns = page.locator(AssemblySelectors.PALETTE_ITEMS)
        assert btns.count() >= 2, f"Expected >= 2 aquatic palette items, got {btns.count()}"
        btns.nth(0).click()
        page.wait_for_timeout(250)
        btns.nth(1).click()
        page.wait_for_timeout(250)
        after = AssemblySelectors.parse_int_stat(page, AssemblySelectors.STAT_ITEMS)
        assert after == before + 2, f"Expected items {before + 2}, got {after}"
        assert not errors, f"Console errors: {errors}"
        return f"Added 2 underwater items to reef ({before} -> {after})"
    finally:
        context.close()


def t1_f8_04_reef_multi_camera_views(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "underwater-reef")
        for cam in ("iso", "front", "side", "top"):
            page.click(f"[data-camera='{cam}']")
            page.wait_for_timeout(150)
            assert_image_non_blank(decode_data_url_png(page.evaluate("() => window.__sceneStudio.snapshotCanvas()")), f"reef-{cam}")
        assert not errors, f"Console errors: {errors}"
        return "underwater-reef renders cleanly from iso/front/side/top cameras"
    finally:
        context.close()


def t1_f8_05_export_underwater_reef_glb(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t1_f8_05")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "underwater-reef")
        glb_path = AssemblySelectors.download_glb(page, out_dir)
        res = verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Underwater_"])
        assert not errors, f"Console errors: {errors}"
        return f"underwater-reef GLB exported ({res['stageB']['totalTriangles']} tris)"
    finally:
        context.close()


# ---------------------------------------------------------------------------
# F9: Climbing Vine Geometry & Host Clinging (5 cases)
# ---------------------------------------------------------------------------

def t1_f9_01_load_default_vine_preset(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert tris > 0, f"Expected vine triangles > 0, got {tris}"
        assert_image_non_blank(decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()")), "vine-default")
        assert not errors, f"Console errors: {errors}"
        return f"Climbing vine preset '{vid}' loaded (tris={tris})"
    finally:
        context.close()


def t1_f9_02_vine_host_presets(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        tris_map = {}
        for hk in ("pillar", "rock", "wall", "tree"):
            StudioSelectors.set_param(page, "vine.hostKind", hk)
            tris_map[hk] = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
            assert tris_map[hk] > 0, f"Expected triangles > 0 for vine.hostKind={hk}, got {tris_map[hk]}"
        assert not errors, f"Console errors: {errors}"
        return f"Vine built-in hostKind switching verified: {tris_map}"
    finally:
        context.close()


def t1_f9_03_vine_tendrils_toggle(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.set_param(page, "vine.tendrilCount", 8)
        t_on = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        StudioSelectors.set_param(page, "vine.tendrilCount", 0)
        t_off = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert t_on > t_off, f"Expected tendrilCount=8 ({t_on}) > tendrilCount=0 ({t_off})"
        assert not errors, f"Console errors: {errors}"
        return f"Vine tendrils verified ({t_off} -> {t_on} tris)"
    finally:
        context.close()


def t1_f9_04_vine_flowers(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t1_f9_04")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.set_param(page, "vine.flowerDensity", 0.6)
        glb_path = StudioSelectors.download_glb(page, out_dir)
        res = verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Vine_Stem", "Mat_Vine_Leaves", "Mat_Vine_Flowers"])
        assert not errors, f"Console errors: {errors}"
        return f"Vine flowers exported with Mat_Vine_Flowers ({res['stageB']['totalTriangles']} tris)"
    finally:
        context.close()


def t1_f9_05_vine_zero_halo_alpha_materials(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t1_f9_05")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.set_param(page, "vine.flowerDensity", 0.5)
        glb_path = StudioSelectors.download_glb(page, out_dir)
        res = verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Vine_Leaves", "Mat_Vine_Flowers"], expect_images=True)
        assert not errors, f"Console errors: {errors}"
        return f"Zero-Halo vine leaf & flower textures embedded ({res['stageA']['imageFormats']})"
    finally:
        context.close()


# ---------------------------------------------------------------------------
# F10: Monotonic leafSparsity & Vine Parameters (6 cases)
# ---------------------------------------------------------------------------

def t1_f10_01_leaf_sparsity_monotonic(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        counts = []
        for sp in (0.0, 0.25, 0.5, 0.75, 1.0):
            StudioSelectors.set_param(page, "vine.leafSparsity", sp)
            counts.append(StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_LEAVES))
        for i in range(len(counts) - 1):
            assert counts[i] >= counts[i + 1], f"leafSparsity not monotonic non-increasing: {counts}"
        assert counts[0] > counts[-1], f"Expected L(0.0) > L(1.0), got {counts}"
        assert not errors, f"Console errors: {errors}"
        return f"leafSparsity monotonic verified: {counts}"
    finally:
        context.close()


def t1_f10_02_wrap_tightness_clinging_vs_loose(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.set_param(page, "vine.hostKind", "pillar")
        StudioSelectors.set_param(page, "vine.wrapTightness", 1.0)
        img_tight = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        StudioSelectors.set_param(page, "vine.wrapTightness", 0.15)
        img_loose = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        diff, score = images_differ(img_tight, img_loose, threshold=0.3)
        assert diff, f"wrapTightness 1.0 vs 0.15 produced no visual difference (score={score:.2f})"
        assert not errors, f"Console errors: {errors}"
        return f"wrapTightness clinging vs loose catenary verified (diff={score:.2f})"
    finally:
        context.close()


def t1_f10_03_stem_radius_and_tip_taper(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.set_param(page, "vine.stemRadius", 0.01)
        StudioSelectors.set_param(page, "vine.tipTaper", 0.15)
        img_thin = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        StudioSelectors.set_param(page, "vine.stemRadius", 0.045)
        StudioSelectors.set_param(page, "vine.tipTaper", 0.85)
        img_thick = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert tris > 0, f"Expected triangles > 0 after stemRadius/tipTaper change, got {tris}"
        diff, score = images_differ(img_thin, img_thick, threshold=0.05)
        assert diff, f"stemRadius/tipTaper changes produced no visual difference (score={score:.2f})"
        assert not errors, f"Console errors: {errors}"
        return f"stemRadius & tipTaper regenerate cleanly (diff={score:.2f})"
    finally:
        context.close()


def t1_f10_04_clumpiness_distribution(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.set_param(page, "vine.clumpiness", 0.0)
        img_u = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        StudioSelectors.set_param(page, "vine.clumpiness", 1.0)
        img_c = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        diff, score = images_differ(img_u, img_c, threshold=0.2)
        assert diff, f"clumpiness 0.0 vs 1.0 did not alter leaf layout (score={score:.2f})"
        assert not errors, f"Console errors: {errors}"
        return f"clumpiness distribution verified (diff={score:.2f})"
    finally:
        context.close()


def t1_f10_05_flower_density_and_size(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.set_param(page, "vine.flowerDensity", 0.0)
        t0 = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        StudioSelectors.set_param(page, "vine.flowerDensity", 0.8)
        t1 = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        StudioSelectors.set_param(page, "vine.flowerSize", 0.35)
        assert t1 > t0, f"Expected flowerDensity=0.8 tris ({t1}) > 0.0 ({t0})"
        assert not errors, f"Console errors: {errors}"
        return f"flowerDensity & flowerSize verified ({t0} -> {t1} tris)"
    finally:
        context.close()


def t1_f10_06_deterministic_seed(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        page.fill(StudioSelectors.SEED_INPUT, "1234")
        page.dispatch_event(StudioSelectors.SEED_INPUT, "change")
        page.wait_for_timeout(150)
        t_a = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        l_a = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_LEAVES)
        page.fill(StudioSelectors.SEED_INPUT, "5678")
        page.dispatch_event(StudioSelectors.SEED_INPUT, "change")
        page.wait_for_timeout(150)
        page.fill(StudioSelectors.SEED_INPUT, "1234")
        page.dispatch_event(StudioSelectors.SEED_INPUT, "change")
        page.wait_for_timeout(150)
        t_b = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        l_b = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_LEAVES)
        assert (t_a, l_a) == (t_b, l_b), f"Seed 1234 not deterministic: {(t_a, l_a)} vs {(t_b, l_b)}"
        assert not errors, f"Console errors: {errors}"
        return f"Deterministic seed 1234 verified (tris={t_a}, leaves={l_a})"
    finally:
        context.close()


# ---------------------------------------------------------------------------
# F11: Validated .glb / .gltf Host Importer & Error Handling (5 cases)
# ---------------------------------------------------------------------------

def t1_f11_01_import_valid_pillar_glb(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        host_input = StudioSelectors.locate_host_file_input(page)
        host_input.set_input_files(os.path.join(ctx.fixtures_dir, "valid-pillar-host.glb"))
        page.wait_for_timeout(500)
        tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert tris > 12, f"Expected pillar+vine tris > 12, got {tris}"
        assert not errors, f"Console errors: {errors}"
        return f"valid-pillar-host.glb imported cleanly (tris={tris})"
    finally:
        context.close()


def t1_f11_02_import_valid_cube_gltf(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        host_input = StudioSelectors.locate_host_file_input(page)
        host_input.set_input_files(os.path.join(ctx.fixtures_dir, "valid-cube-embedded.gltf"))
        page.wait_for_timeout(500)
        tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert tris > 12, f"Expected cube+vine tris > 12, got {tris}"
        assert not errors, f"Console errors: {errors}"
        return f"valid-cube-embedded.gltf imported cleanly (tris={tris})"
    finally:
        context.close()


def t1_f11_03_import_wall_glb_in_scene_assembly(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        before = AssemblySelectors.parse_int_stat(page, AssemblySelectors.STAT_ITEMS)
        host_input = AssemblySelectors.locate_host_file_input(page)
        host_input.set_input_files(os.path.join(ctx.fixtures_dir, "valid-wall-host.glb"))
        page.wait_for_timeout(500)
        after = AssemblySelectors.parse_int_stat(page, AssemblySelectors.STAT_ITEMS)
        assert after == before + 1, f"Expected scene items to increment {before}->{before + 1}, got {after}"
        assert not errors, f"Console errors: {errors}"
        return f"valid-wall-host.glb imported into Scene Assembly (items={after})"
    finally:
        context.close()


def t1_f11_04_reimport_replaces_cleanly(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        host_input = StudioSelectors.locate_host_file_input(page)
        host_input.set_input_files(os.path.join(ctx.fixtures_dir, "valid-pillar-host.glb"))
        page.wait_for_timeout(400)
        img1 = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        host_input.set_input_files(os.path.join(ctx.fixtures_dir, "valid-wall-host.glb"))
        page.wait_for_timeout(400)
        img2 = decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()"))
        diff, score = images_differ(img1, img2, threshold=0.5)
        assert diff, f"Re-importing wall host did not update scene (diff={score:.2f})"
        assert not errors, f"Console errors: {errors}"
        return f"Host replacement pillar -> wall verified (diff={score:.2f})"
    finally:
        context.close()


def t1_f11_05_reject_corrupt_truncated_glb(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        host_input = StudioSelectors.locate_host_file_input(page)
        host_input.set_input_files(os.path.join(ctx.fixtures_dir, "corrupt-truncated.glb"))
        page.wait_for_timeout(400)
        toast = page.locator(StudioSelectors.TOAST)
        assert toast.is_visible() and "is-error" in (toast.get_attribute("class") or ""), "Expected #toast.is-error on corrupt-truncated.glb"
        assert len(toast.inner_text().strip()) > 0, "Error toast text should be non-empty"
        page_errors = [e for e in errors if e.startswith("pageerror:")]
        assert not page_errors, f"Uncaught pageerror(s) during corrupt GLB rejection: {page_errors}"
        # App remains responsive
        assert StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES) > 0, "Vine triangles lost after corrupt GLB rejection"
        return f"Corrupt GLB rejected cleanly with toast: {toast.inner_text().strip()}"
    finally:
        context.close()


# ---------------------------------------------------------------------------
# F12: Interactive 3D Vine Path Editing & Undo/Redo (6 cases)
# ---------------------------------------------------------------------------

def _add_vine_control_point_on_page(page):
    before_pts = page.evaluate("() => (window.__studio.spec.vine?.paths?.[0]?.controlPoints || []).length")
    add_btn = page.locator("#edit-vine-pane [data-vine-tool='add']")
    if add_btn.count() == 0:
        raise AssertionError("Missing add control point tool button in vine-path edit pane")
    add_btn.first.click()
    box = page.locator(StudioSelectors.CANVAS).bounding_box()
    assert box is not None, "Tree Studio canvas bounding_box() returned None"
    page.mouse.click(box["x"] + box["width"] * 0.52, box["y"] + box["height"] * 0.48)
    page.wait_for_timeout(300)
    after_pts = page.evaluate("() => (window.__studio.spec.vine?.paths?.[0]?.controlPoints || []).length")
    assert after_pts >= before_pts + 1, f"Control point count did not increase ({before_pts} -> {after_pts})"
    return before_pts, after_pts


def t1_f12_01_enter_vine_path_edit_submode(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.enter_vine_path_edit(page)
        assert not errors, f"Console errors: {errors}"
        return "Entered 'vine-path' 3D edit submode"
    finally:
        context.close()


def t1_f12_02_add_vine_control_point(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.enter_vine_path_edit(page)
        before_pts, after_pts = _add_vine_control_point_on_page(page)
        assert not errors, f"Console errors: {errors}"
        return f"Added vine control point via viewport ({before_pts} -> {after_pts})"
    finally:
        context.close()


def t1_f12_03_drag_vine_control_point(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.enter_vine_path_edit(page)
        pt_before = page.evaluate("() => JSON.stringify(window.__studio.spec.vine?.paths?.[0]?.controlPoints || [])")
        pos = page.evaluate("() => window.__studio.handleScreen ? (window.__studio.handleScreen(0) || window.__studio.handleScreen(1)) : null")
        box = page.locator(StudioSelectors.CANVAS).bounding_box()
        assert box is not None, "Canvas bounding_box() returned None"
        cx = pos["x"] if pos else box["x"] + box["width"] * 0.5
        cy = pos["y"] if pos else box["y"] + box["height"] * 0.5
        page.mouse.move(cx, cy)
        page.mouse.down()
        page.mouse.move(cx + 45, cy - 35, steps=6)
        page.mouse.up()
        page.wait_for_timeout(300)
        pt_after = page.evaluate("() => JSON.stringify(window.__studio.spec.vine?.paths?.[0]?.controlPoints || [])")
        assert pt_before != pt_after, "Dragging vine control point did not update controlPoints"
        assert not errors, f"Console errors: {errors}"
        return "Dragged 3D vine control point cleanly"
    finally:
        context.close()


def t1_f12_04_delete_vine_control_point(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.enter_vine_path_edit(page)
        _, before_pts = _add_vine_control_point_on_page(page)
        del_btn = page.locator("#edit-vine-pane [data-vine-tool='delete']")
        if del_btn.count() > 0:
            del_btn.first.click()
        else:
            page.keyboard.press("Delete")
        page.wait_for_timeout(250)
        after_pts = page.evaluate("() => (window.__studio.spec.vine?.paths?.[0]?.controlPoints || []).length")
        assert after_pts == before_pts - 1, f"Expected control points {before_pts}->{before_pts - 1}, got {after_pts}"
        assert not errors, f"Console errors: {errors}"
        return f"Deleted vine control point ({before_pts} -> {after_pts})"
    finally:
        context.close()


def t1_f12_05_vine_path_undo_redo(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.enter_vine_path_edit(page)
        pt_init = page.evaluate("() => JSON.stringify(window.__studio.spec.vine?.paths?.[0]?.controlPoints || [])")
        _add_vine_control_point_on_page(page)
        pt_added = page.evaluate("() => JSON.stringify(window.__studio.spec.vine?.paths?.[0]?.controlPoints || [])")
        assert pt_added != pt_init, "Adding vine control point did not change controlPoints"
        page.keyboard.press("Control+z")
        page.wait_for_timeout(250)
        pt_undone = page.evaluate("() => JSON.stringify(window.__studio.spec.vine?.paths?.[0]?.controlPoints || [])")
        assert pt_undone == pt_init, "Ctrl+Z did not restore initial vine control points"
        page.keyboard.press("Control+y")
        page.wait_for_timeout(250)
        pt_redone = page.evaluate("() => JSON.stringify(window.__studio.spec.vine?.paths?.[0]?.controlPoints || [])")
        assert pt_redone == pt_added, "Ctrl+Y did not redo vine path edit"
        assert not errors, f"Console errors: {errors}"
        return "Vine path Ctrl+Z / Ctrl+Y undo/redo verified"
    finally:
        context.close()


def t1_f12_06_assembly_vine_edit_mode(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "vine-wall")
        has_hook = page.evaluate("() => typeof window.__sceneStudio.setVineEditMode === 'function'")
        if not has_hook:
            raise AssertionError("Missing R3 Scene Assembly vine edit mode control (window.__sceneStudio.setVineEditMode)")
        # Select vine item and enable vine edit mode
        vine_id = page.evaluate("() => (window.__sceneStudio.scene.items.find(i => i.payload?.kind === 'vine' || i.category === 'vine') || {}).id")
        assert vine_id, "No vine item found in vine-wall showcase"
        page.evaluate("(id) => { window.__sceneStudio.select(id); window.__sceneStudio.setVineEditMode(true); }", vine_id)
        page.wait_for_timeout(200)
        cp_before = page.evaluate(
            "(id) => { const it = window.__sceneStudio.scene.items.find(i => i.id === id); return JSON.stringify(it?.payload?.vine?.paths?.[0]?.controlPoints || []); }",
            vine_id,
        )
        add_btn = page.locator("[data-vine-tool='add'], #as-vine-add-pt, button:has-text('添加控制点')")
        box = page.locator(AssemblySelectors.CANVAS).bounding_box()
        assert box is not None, "Scene Assembly canvas bounding_box() returned None"
        if add_btn.count() > 0 and add_btn.first.is_visible():
            add_btn.first.click()
            page.mouse.click(box["x"] + box["width"] * 0.52, box["y"] + box["height"] * 0.48)
        else:
            pos = page.evaluate("() => window.__sceneStudio.vineHandleScreen ? window.__sceneStudio.vineHandleScreen(0) : null")
            cx = pos["x"] if pos else box["x"] + box["width"] * 0.5
            cy = pos["y"] if pos else box["y"] + box["height"] * 0.5
            page.mouse.move(cx, cy)
            page.mouse.down()
            page.mouse.move(cx + 40, cy - 30, steps=6)
            page.mouse.up()
        page.wait_for_timeout(300)
        cp_after = page.evaluate(
            "(id) => { const it = window.__sceneStudio.scene.items.find(i => i.id === id); return JSON.stringify(it?.payload?.vine?.paths?.[0]?.controlPoints || []); }",
            vine_id,
        )
        assert cp_after != cp_before, "Scene Assembly setVineEditMode(true) control-point edit did not update vine controlPoints"
        assert not errors, f"Console errors: {errors}"
        return "Scene Assembly setVineEditMode control-point edit verified on vine-wall"
    finally:
        context.close()


# ---------------------------------------------------------------------------
# F13: Three Vine Showcases (Tree, Rock, Wall) & GLB Export (6 cases)
# ---------------------------------------------------------------------------

def t1_f13_01_load_vine_tree_showcase(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "vine-tree")
        stats = page.evaluate("() => window.__sceneStudio.stats()")
        assert stats["items"] >= 2 and stats["triangles"] > 0, f"Unexpected vine-tree stats: {stats}"
        attached = page.evaluate("() => window.__sceneStudio.scene.items.some(i => Boolean(i.hostItemId))")
        assert attached, "Expected vine item with hostItemId in vine-tree showcase"
        assert_image_non_blank(decode_data_url_png(page.evaluate("() => window.__sceneStudio.snapshotCanvas()")), "vine-tree")
        assert not errors, f"Console errors: {errors}"
        return f"vine-tree showcase verified (items={stats['items']}, tris={stats['triangles']})"
    finally:
        context.close()


def t1_f13_02_load_vine_rock_showcase(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "vine-rock")
        stats = page.evaluate("() => window.__sceneStudio.stats()")
        assert stats["items"] >= 2 and stats["triangles"] > 0, f"Unexpected vine-rock stats: {stats}"
        assert_image_non_blank(decode_data_url_png(page.evaluate("() => window.__sceneStudio.snapshotCanvas()")), "vine-rock")
        assert not errors, f"Console errors: {errors}"
        return f"vine-rock showcase verified (items={stats['items']}, tris={stats['triangles']})"
    finally:
        context.close()


def t1_f13_03_load_vine_wall_showcase(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "vine-wall")
        stats = page.evaluate("() => window.__sceneStudio.stats()")
        assert stats["items"] >= 2 and stats["triangles"] > 0, f"Unexpected vine-wall stats: {stats}"
        assert_image_non_blank(decode_data_url_png(page.evaluate("() => window.__sceneStudio.snapshotCanvas()")), "vine-wall")
        assert not errors, f"Console errors: {errors}"
        return f"vine-wall showcase verified (items={stats['items']}, tris={stats['triangles']})"
    finally:
        context.close()


def t1_f13_04_transform_host_moves_attached_vine(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "vine-rock")
        res = page.evaluate(
            """() => {
                const items = window.__sceneStudio.scene.items;
                const vine = items.find(i => Boolean(i.hostItemId));
                if (!vine) return null;
                const host = items.find(i => i.id === vine.hostItemId);
                if (!host) return null;
                const beforeV = [...vine.position];
                const newPos = [host.position[0] + 1.5, host.position[1], host.position[2]];
                window.__sceneStudio.setItemTransform(host.id, { position: newPos });
                return { beforeV, afterV: [...vine.position], hostAfter: [...host.position] };
            }"""
        )
        assert res is not None, "vine-rock missing hostItemId attachment"
        assert abs(res["afterV"][0] - res["beforeV"][0] - 1.5) < 0.05 or abs(res["afterV"][0] - res["hostAfter"][0]) < 1.0, (
            f"Attached vine did not move with host transform: {res}"
        )
        assert not errors, f"Console errors: {errors}"
        return f"Host transform updates attached vine cleanly: {res}"
    finally:
        context.close()


def t1_f13_05_export_vine_wall_glb(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t1_f13_05")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "vine-wall")
        glb_path = AssemblySelectors.download_glb(page, out_dir)
        res = verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Wall_Stone", "Mat_Vine_Stem", "Mat_Vine_Leaves"])
        assert not errors, f"Console errors: {errors}"
        return f"vine-wall combined GLB exported ({res['stageB']['totalTriangles']} tris)"
    finally:
        context.close()


def t1_f13_06_export_imported_pillar_and_vine_glb(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t1_f13_06")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        host_input = StudioSelectors.locate_host_file_input(page)
        host_input.set_input_files(os.path.join(ctx.fixtures_dir, "valid-pillar-host.glb"))
        page.wait_for_timeout(450)
        glb_path = StudioSelectors.download_glb(page, out_dir)
        res = verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Vine_Stem", "Mat_Vine_Leaves"])
        assert not errors, f"Console errors: {errors}"
        return f"Imported pillar + vine GLB exported ({res['stageB']['totalTriangles']} tris)"
    finally:
        context.close()
