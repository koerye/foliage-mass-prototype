"""Tier 4 Real-World Application Scenarios E2E Tests (8 full journeys T4-01 .. T4-08)."""
from __future__ import annotations

import json
import os

from selectors import (
    AssemblySelectors,
    StudioSelectors,
    assert_image_non_blank,
    decode_data_url_png,
)
from suites.common import (
    RunContext,
    http_request,
    open_page,
    preserve_temp_data_dir,
    verify_glb_blender_cli,
    verify_glb_file_cli,
    verify_lod_zip,
    verify_split_gltf_zip,
)


def t4_01_biome_artist_eco_browse_and_mixed_scene(ctx: RunContext, browser) -> str:
    if ctx.external_url:
        raise AssertionError("T4-01 requires isolated temp dataDir")
    out_dir = os.path.join(ctx.out_dir, "exports", "t4_01")
    os.makedirs(out_dir, exist_ok=True)
    with preserve_temp_data_dir(ctx):
        ctx1, p1, e1 = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
        try:
            StudioSelectors.wait_ready(p1)
            for eco in ("forest", "terrestrial", "aquatic", "vine"):
                StudioSelectors.click_eco_filter(p1, eco)
            StudioSelectors.select_preset(p1, "underwater-kelp-tall")
            p1.click(StudioSelectors.PRESET_SAVE_BTN)
            p1.locator(StudioSelectors.PL_DRAWER).wait_for(state="visible", timeout=5000)
            p1.fill(StudioSelectors.PL_CAP_NAME, "T401水草")
            p1.click(StudioSelectors.PL_SAVE_NEW)
            p1.wait_for_timeout(300)
            assert not e1, f"Console errors in Tree Studio: {e1}"
        finally:
            ctx1.close()

        ctx2, p2, e2 = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
        try:
            AssemblySelectors.wait_ready(p2)
            p2.click(AssemblySelectors.SYNC_LIB_BTN)
            p2.wait_for_timeout(300)
            p2.click(AssemblySelectors.CLEAR_BTN)
            p2.wait_for_timeout(150)
            p2.evaluate(
                """async () => {
                    await window.__sceneStudio.addPreset('broadleaf-sakura', [-3, 0, 0]);
                    await window.__sceneStudio.addPreset('terraced-moss-bluff-c2', [3, 0, 0]);
                    await window.__sceneStudio.addPreset('underwater-coral-pink', [0, 0, 2]);
                }"""
            )
            AssemblySelectors.click_palette_eco(p2, "vine")
            p2.locator(AssemblySelectors.PALETTE_ITEMS).first.click()
            p2.wait_for_timeout(400)
            glb_path = AssemblySelectors.download_glb(p2, out_dir)
            res = verify_glb_file_cli(ctx.repo_root, glb_path)
            blender_res = verify_glb_blender_cli(ctx, glb_path, "t4_01")
            assert not e2, f"Console errors in Scene Assembly: {e2}"
            return f"T4-01 biome artist mixed scene GLB verified ({res['stageB']['totalTriangles']} tris, blender={bool(blender_res)})"
        finally:
            ctx2.close()


def t4_02_underwater_diorama_reef_production(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t4_02")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "underwater-reef")
        for cam in ("iso", "front", "side", "top"):
            page.click(f"[data-camera='{cam}']")
            page.wait_for_timeout(120)
            assert_image_non_blank(decode_data_url_png(page.evaluate("() => window.__sceneStudio.snapshotCanvas()")), f"t4_02-{cam}")
        page.evaluate(
            """async () => {
                await window.__sceneStudio.addPreset('underwater-kelp-sand', [-2, 0, 1]);
                await window.__sceneStudio.addPreset('underwater-coral-vermilion', [2, 0, 1]);
                await window.__sceneStudio.addPreset('underwater-sponge-purple', [0, 0, -2]);
            }"""
        )
        page.wait_for_timeout(350)
        glb_path = AssemblySelectors.download_glb(page, out_dir)
        res = verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Underwater_"])
        blender_res = verify_glb_blender_cli(ctx, glb_path, "t4_02")
        assert not errors, f"Console errors: {errors}"
        return f"T4-02 underwater reef production verified ({res['stageB']['totalTriangles']} tris, blender={bool(blender_res)})"
    finally:
        context.close()


def t4_03_level_designer_custom_glb_sculpt_vine(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t4_03")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.locate_host_file_input(page).set_input_files(os.path.join(ctx.fixtures_dir, "valid-pillar-host.glb"))
        page.wait_for_timeout(450)
        StudioSelectors.enter_vine_path_edit(page)
        add_btn = page.locator("#edit-vine-pane [data-vine-tool='add']")
        if add_btn.count() == 0:
            raise AssertionError("Missing add control point button in vine-path edit pane")
        add_btn.first.click()
        box = page.locator(StudioSelectors.CANVAS).bounding_box()
        page.mouse.click(box["x"] + box["width"] * 0.52, box["y"] + box["height"] * 0.45)
        page.wait_for_timeout(200)
        StudioSelectors.set_param(page, "vine.leafSparsity", 0.55)
        StudioSelectors.set_param(page, "vine.flowerDensity", 0.4)
        for cam in ("front", "angle", "side", "top"):
            page.click(f"[data-camera='{cam}']")
            page.wait_for_timeout(120)
            assert_image_non_blank(decode_data_url_png(page.evaluate("() => window.__studio.snapshotCanvas()")), f"t4_03-{cam}")
        glb_path = StudioSelectors.download_glb(page, out_dir)
        res = verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Vine_Stem", "Mat_Vine_Leaves", "Mat_Vine_Flowers"])
        assert not errors, f"Console errors: {errors}"
        return f"T4-03 sculpted pillar+vine GLB verified ({res['stageB']['totalTriangles']} tris)"
    finally:
        context.close()


def t4_04_error_recovery_bad_imports_under_pressure(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t4_04")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        host_input = StudioSelectors.locate_host_file_input(page)
        host_input.set_input_files(os.path.join(ctx.fixtures_dir, "valid-pillar-host.glb"))
        page.wait_for_timeout(400)
        pre_tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
        bad_files = [
            "empty-zero.glb",
            "wrong-ext.txt",
            "corrupt-truncated.glb",
            "corrupt-bad-magic.glb",
            "external-uri.gltf",
            "degenerate-empty-mesh.glb",
        ]
        for bf in bad_files:
            host_input.set_input_files(os.path.join(ctx.fixtures_dir, bf))
            page.wait_for_timeout(250)
            toast = page.locator(StudioSelectors.TOAST)
            assert toast.is_visible() and "is-error" in (toast.get_attribute("class") or ""), f"Missing error toast for {bf}"
            post_tris = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_TRIANGLES)
            assert post_tris == pre_tris, f"Triangle count changed after {bf}: {pre_tris} -> {post_tris}"
        page_errors = [e for e in errors if e.startswith("pageerror:")]
        assert not page_errors, f"Uncaught pageerror(s) during bad host imports: {page_errors}"
        glb_path = StudioSelectors.download_glb(page, out_dir)
        verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Vine_Stem", "Mat_Vine_Leaves"])
        return f"T4-04 survived all {len(bad_files)} bad host imports & exported valid GLB"
    finally:
        context.close()


def t4_05_vine_tree_rock_wall_showcases_audit(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t4_05")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        tris_report = {}
        for cid in ("vine-tree", "vine-rock", "vine-wall"):
            AssemblySelectors.load_builtin_case(page, cid)
            assert_image_non_blank(decode_data_url_png(page.evaluate("() => window.__sceneStudio.snapshotCanvas()")), cid)
            glb_path = AssemblySelectors.download_glb(page, out_dir)
            expect = ["Mat_Wall_Stone", "Mat_Vine_"] if cid == "vine-wall" else ["Mat_Vine_"]
            res = verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=expect)
            tris_report[cid] = res["stageB"]["totalTriangles"]
            if cid == "vine-wall":
                verify_glb_blender_cli(ctx, glb_path, "t4_05_vine_wall")
        assert not errors, f"Console errors: {errors}"
        return f"T4-05 all 3 vine showcases & GLBs verified: {tris_report}"
    finally:
        context.close()


def t4_06_multi_lod_and_split_gltf_pipeline(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t4_06")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-coral-green")
        uw_zip = StudioSelectors.download_lod_zip(page, out_dir)
        uw_tris = verify_lod_zip(ctx, uw_zip, "t4_06_uw_lod")
        split_zip = StudioSelectors.download_glb(page, out_dir, fmt="gltf-split")
        split_info = verify_split_gltf_zip(ctx, split_zip, "t4_06_uw_split")
        assert not errors, f"Console errors: {errors}"
        return f"T4-06 LOD zip {uw_tris} & split glTF+PNG ({split_info['pngCount']} PNGs) verified"
    finally:
        context.close()


def t4_07_user_data_preservation_regression(ctx: RunContext, browser) -> str:
    st, _, raw = http_request(f"{ctx.base_url.rstrip('/')}/api/presets")
    assert st == 200, f"GET /api/presets expected 200, got {st}"
    all_items = json.loads(raw.decode("utf-8")).get("items", [])
    assert len(all_items) >= 19, f"Expected >= 19 total presets in /api/presets (18 tree + 1 rock), got {len(all_items)}"

    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.locate_eco_filter_bar(page)
        tree_cnt = page.evaluate("() => window.__studio.presets.list().length")
        assert tree_cnt >= 18, f"Expected >= 18 tree-scoped presets in Tree Studio, got {tree_cnt}"
        tex_cnt = int(page.locator(StudioSelectors.TEX_LIB_COUNT).inner_text().strip())
        assert tex_cnt >= 12, f"Expected >= 12 user textures, got {tex_cnt}"
        assert not errors, f"Console errors in Tree Studio: {errors}"
    finally:
        context.close()

    ctx2, p2, e2 = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(p2)
        scenes_cnt = p2.evaluate("() => window.__sceneStudio.savedScenes().length")
        assert scenes_cnt >= 4, f"Expected >= 4 saved user scenes, got {scenes_cnt}"
        assert not e2, f"Console errors in Scene Assembly: {e2}"
        return f"T4-07 user-presets (tree={tree_cnt}, total={len(all_items)}), scenes ({scenes_cnt}), textures ({tex_cnt}) preserved"
    finally:
        ctx2.close()


def t4_08_packaged_exe_smoke_workflow(ctx: RunContext, browser) -> str:
    if not ctx.cdp_url:
        raise AssertionError("T4-08 requires packaged .exe mode (--exe) with CDP bridge")
    # Verify bridge health + live packaged pages over CDP
    st, _, body = http_request(f"{ctx.base_url.rstrip('/')}/mcp-bridge/health")
    assert st == 200, f"GET /mcp-bridge/health expected 200, got {st}"
    health = json.loads(body.decode("utf-8"))
    assert health.get("ok") is True, f"Unexpected bridge health payload: {health}"

    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "underwater-reef")
        AssemblySelectors.load_builtin_case(page, "vine-wall")
        assert not errors, f"Console errors in packaged .exe: {errors}"
        return f"T4-08 packaged .exe smoke workflow verified on {ctx.base_url}"
    finally:
        context.close()
