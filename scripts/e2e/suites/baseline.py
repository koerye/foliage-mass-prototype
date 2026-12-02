"""Baseline E2E checks (B1 - B6) validating current Vegetation Studio functionality."""
from __future__ import annotations

import json
import os
import urllib.parse

from selectors import (
    AiSelectors,
    AssemblySelectors,
    StudioSelectors,
    assert_image_non_blank,
    decode_data_url_png,
)
from suites.common import (
    RunContext,
    http_request,
    open_page,
    verify_glb_file_cli,
    verify_lod_zip,
)


def run_b1_http_security(ctx: RunContext, browser=None) -> str:
    base = ctx.base_url.rstrip("/")

    # 1. GET /api/presets
    status, hdrs, body = http_request(f"{base}/api/presets")
    assert status == 200, f"GET /api/presets expected 200, got {status}"
    assert "application/json" in hdrs.get("content-type", ""), f"Unexpected content-type: {hdrs}"
    data = json.loads(body.decode("utf-8"))
    assert data.get("schemaVersion") == 1 and isinstance(data.get("items"), list), "Invalid /api/presets payload"

    # 2. GET /api/default-presets?scope=tree
    status, _, body = http_request(f"{base}/api/default-presets?scope=tree")
    assert status == 200, f"GET /api/default-presets?scope=tree expected 200, got {status}"
    defs = json.loads(body.decode("utf-8"))
    assert isinstance(defs.get("tree"), dict), "Missing tree object in /api/default-presets"

    # 3. GET /api/scenes & /api/textures?summary=1
    status, _, body = http_request(f"{base}/api/scenes")
    assert status == 200 and isinstance(json.loads(body.decode("utf-8")).get("items"), list), "Invalid /api/scenes"
    status, _, body = http_request(f"{base}/api/textures?summary=1")
    assert status == 200 and json.loads(body.decode("utf-8")).get("summary") is True, "Invalid /api/textures?summary=1"

    # 4. Malformed URI GET /% -> 400 and server stays alive
    status, _, _ = http_request(f"{base}/%")
    assert status == 400, f"GET /% expected 400, got {status}"
    status, _, _ = http_request(f"{base}/broadleaf.html")
    assert status == 200, f"Server failed health check after GET /%: status={status}"

    # 5. Method gate: POST /api/presets -> 405
    status, hdrs, _ = http_request(
        f"{base}/api/presets",
        method="POST",
        headers={"Content-Type": "application/json"},
        body=b"{}",
    )
    assert status == 405, f"POST /api/presets expected 405, got {status}"

    # 6. Content-Type gate: PUT /api/presets text/plain -> 415
    status, _, _ = http_request(
        f"{base}/api/presets",
        method="PUT",
        headers={"Content-Type": "text/plain"},
        body=b"{}",
    )
    assert status == 415, f"PUT text/plain expected 415, got {status}"

    # 7. Origin CSRF gate: PUT /api/presets with evil Origin -> 403
    status, _, _ = http_request(
        f"{base}/api/presets",
        method="PUT",
        headers={"Content-Type": "application/json", "Origin": "https://evil.example"},
        body=b'{"items":[]}',
    )
    assert status == 403, f"PUT evil Origin expected 403, got {status}"

    return f"HTTP security gates verified (200/400/403/405/415) on {base}"


def run_b2_tree_studio_boot(ctx: RunContext, browser) -> str:
    url = f"{ctx.base_url.rstrip('/')}/broadleaf.html"
    context, page, errors = open_page(browser, url)
    try:
        StudioSelectors.wait_ready(page)
        tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert tris > 0, f"Expected triangles > 0, got {tris}"

        snap = page.evaluate("() => window.__studio.snapshotCanvas()")
        img = decode_data_url_png(snap)
        img_info = assert_image_non_blank(img, "TreeStudio boot")

        opts = StudioSelectors.get_preset_options(page, include_custom=False)
        assert len(opts) >= 47, f"Expected >= 47 built-in presets, got {len(opts)}"

        # Switch preset to conifer-standard and botanical-fern-a
        StudioSelectors.select_preset(page, "conifer-standard")
        conifer_tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert conifer_tris > 0

        StudioSelectors.select_preset(page, "botanical-fern-a")
        fern_tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        assert fern_tris > 0

        assert not errors, f"Console/page errors on Tree Studio: {errors}"
        return f"Tree Studio boot ok ({len(opts)} built-in presets, snapshot {img_info['width']}x{img_info['height']}, conifer={conifer_tris}, fern={fern_tris})"
    finally:
        context.close()


def run_b3_preset_library_drawer(ctx: RunContext, browser) -> str:
    url = f"{ctx.base_url.rstrip('/')}/broadleaf.html"
    context, page, errors = open_page(browser, url)
    try:
        StudioSelectors.wait_ready(page)
        drawer = page.locator(StudioSelectors.PL_DRAWER)
        assert drawer.get_attribute("hidden") is not None or not drawer.is_visible(), "Drawer should start hidden"

        page.click(StudioSelectors.PRESET_LIB_BTN)
        drawer.wait_for(state="visible", timeout=5000)
        assert page.evaluate("() => document.body.classList.contains('pl-open')"), "body.pl-open missing"

        initial_cards = page.locator(f"{StudioSelectors.PL_GRID} .pl-card").count()
        page.fill(StudioSelectors.PL_SEARCH, "__nonexistent_filter_zzz__")
        page.wait_for_timeout(120)
        filtered_cards = page.locator(f"{StudioSelectors.PL_GRID} .pl-card").count()
        assert filtered_cards == 0, f"Expected 0 cards for nonexistent search, got {filtered_cards}"

        page.fill(StudioSelectors.PL_SEARCH, "")
        page.wait_for_timeout(120)
        restored_cards = page.locator(f"{StudioSelectors.PL_GRID} .pl-card").count()
        assert restored_cards == initial_cards

        page.click(StudioSelectors.PL_CLOSE)
        drawer.wait_for(state="hidden", timeout=5000)
        assert not errors, f"Console/page errors in Preset Library drawer: {errors}"
        return f"Preset Library drawer open/search/close verified ({initial_cards} cards)"
    finally:
        context.close()


def run_b4_scene_assembly_birch_meadow(ctx: RunContext, browser) -> str:
    url = f"{ctx.base_url.rstrip('/')}/scene.html"
    context, page, errors = open_page(browser, url)
    try:
        AssemblySelectors.wait_ready(page)
        title = page.locator(AssemblySelectors.SCENE_TITLE).inner_text().strip()
        assert "林间白桦孤树地块" in title, f"Expected '林间白桦孤树地块', got {title!r}"

        stats = page.evaluate("() => window.__sceneStudio.stats()")
        assert stats["items"] == 12, f"Expected 12 items in birch-meadow, got {stats['items']}"
        assert stats["paintedGrass"] == 772, f"Expected 772 grass clusters, got {stats['paintedGrass']}"
        assert stats["triangles"] > 10000, f"Expected > 10000 triangles, got {stats['triangles']}"

        snap = page.evaluate("() => window.__sceneStudio.snapshotCanvas()")
        img = decode_data_url_png(snap)
        assert_image_non_blank(img, "SceneAssembly birch-meadow")

        for tab in ("mine", "featured", "trees", "plants", "rocks"):
            btn = page.locator(f"[data-ptab='{tab}']")
            btn.click()
            page.wait_for_timeout(100)
            assert btn.get_attribute("aria-pressed") == "true", f"Tab {tab} did not activate"

        AssemblySelectors.open_cases_drawer(page, "builtin")
        assert page.locator("#as-cases-grid [data-builtin-case='birch-meadow']").count() == 1
        page.click(AssemblySelectors.CASES_CLOSE)
        page.locator(AssemblySelectors.CASES_DRAWER).wait_for(state="hidden", timeout=5000)

        assert not errors, f"Console/page errors on Scene Assembly: {errors}"
        return f"birch-meadow verified (items={stats['items']}, grass={stats['paintedGrass']}, tris={stats['triangles']})"
    finally:
        context.close()


def run_b5_glb_and_lod_exports(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "b5")
    os.makedirs(out_dir, exist_ok=True)

    # 1. Tree Studio GLB + LOD-ZIP
    ctx1, page1, err1 = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page1)
        tree_glb = StudioSelectors.download_glb(page1, out_dir)
        tree_res = verify_glb_file_cli(ctx.repo_root, tree_glb, expect_images=True)
        lod_zip = StudioSelectors.download_lod_zip(page1, out_dir)
        lod_tris = verify_lod_zip(ctx, lod_zip, "b5_tree_lod")
        assert not err1, f"Console/page errors during Tree Studio GLB export: {err1}"
    finally:
        ctx1.close()

    # 2. Scene Assembly GLB
    ctx2, page2, err2 = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page2)
        scene_glb = AssemblySelectors.download_glb(page2, out_dir)
        scene_res = verify_glb_file_cli(ctx.repo_root, scene_glb)
        assert not err2, f"Console/page errors during Scene Assembly GLB export: {err2}"
    finally:
        ctx2.close()

    return (
        f"GLB/LOD exports validated: tree={tree_res['stageB']['totalTriangles']} tris, "
        f"LOD={lod_tris}, scene={scene_res['stageB']['totalTriangles']} tris"
    )


def run_b6_ai_studio_showcase(ctx: RunContext, browser) -> str:
    url = f"{ctx.base_url.rstrip('/')}/ai.html"
    context, page, errors = open_page(browser, url)
    try:
        AiSelectors.wait_ready(page)
        assert page.locator(AiSelectors.DROP_EMPTY).is_visible(), "#ai-drop-empty should be visible on boot"

        page.click(AiSelectors.SHOWCASE_TOP_BTN)
        drawer = page.locator(StudioSelectors.PL_DRAWER)
        drawer.wait_for(state="visible", timeout=5000)

        cards = page.locator("#preset-library-drawer .pl-card[data-showcase-id]")
        count = cards.count()
        assert count >= 1, "Expected at least 1 visible AI showcase card"
        sakura = page.locator("#preset-library-drawer .pl-card[data-showcase-id='sakura']")
        if sakura.count() > 0:
            sakura.first.click()
        else:
            cards.first.click()

        page.wait_for_function(
            "() => window.__aiStudio && window.__aiStudio.stats.parts >= 1 && window.__aiStudio.stats.triangles > 0",
            timeout=15000,
        )
        stats = page.evaluate("() => window.__aiStudio.stats")
        assert not page.locator(AiSelectors.DROP_EMPTY).is_visible(), "#ai-drop-empty should hide after loading showcase"
        snap = page.evaluate("() => window.__aiStudio.snapshotCanvas()")
        assert_image_non_blank(decode_data_url_png(snap), "AI Studio showcase")
        assert not errors, f"Console/page errors on AI Studio: {errors}"
        return f"AI Studio showcase loaded (parts={stats['parts']}, tris={stats['triangles']})"
    finally:
        context.close()
