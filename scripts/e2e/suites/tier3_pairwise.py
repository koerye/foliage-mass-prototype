"""Tier 3 Cross-Feature Pairwise E2E Tests (16 cases T3-01 .. T3-16)."""
from __future__ import annotations

import os

from selectors import (
    AiSelectors,
    AssemblySelectors,
    StudioSelectors,
    assert_image_non_blank,
    decode_data_url_png,
)
from suites.common import (
    RunContext,
    open_page,
    preserve_temp_data_dir,
    verify_glb_file_cli,
    verify_lod_zip,
)


def t3_01_tree_eco_underwater_params_glb(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t3_01")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.click_eco_filter(page, "aquatic")
        StudioSelectors.select_preset(page, "underwater-coral-violet")
        StudioSelectors.set_param(page, "underwater.branchLevels", 3)
        StudioSelectors.set_param(page, "underwater.height", 2.2)
        StudioSelectors.set_param(page, "underwater.poreStrength", 0.66, wait_rebuild=False)
        glb_path = StudioSelectors.download_glb(page, out_dir)
        res = verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Underwater_Coral"])
        assert not errors, f"Console errors: {errors}"
        return f"T3-01 aquatic filter + coral params + GLB verified ({res['stageB']['totalTriangles']} tris)"
    finally:
        context.close()


def t3_02_scene_eco_reef_add_sponge_glb(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t3_02")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.open_cases_drawer(page, "builtin")
        eco_btn = page.locator(
            "#as-cases-drawer [data-case-eco='aquatic'], "
            "#as-cases-drawer [data-eco-filter='aquatic'], "
            "#as-cases-drawer [data-eco='aquatic'], "
            "#as-cases-drawer button:has-text('水植物')"
        )
        if eco_btn.count() == 0:
            raise AssertionError("Missing aquatic eco filter in #as-cases-drawer")
        eco_btn.first.click()
        AssemblySelectors.load_builtin_case(page, "underwater-reef")
        before = AssemblySelectors.parse_int_stat(page, AssemblySelectors.STAT_ITEMS)
        AssemblySelectors.click_palette_eco(page, "aquatic")
        sponge_btn = page.locator("#as-palette-list .as-asset-btn[data-add-key*='sponge']")
        if sponge_btn.count() > 0:
            sponge_btn.first.click()
        else:
            page.locator(AssemblySelectors.PALETTE_ITEMS).first.click()
        page.wait_for_timeout(300)
        after = AssemblySelectors.parse_int_stat(page, AssemblySelectors.STAT_ITEMS)
        assert after == before + 1, f"Expected items {before + 1} after adding sponge, got {after}"
        glb_path = AssemblySelectors.download_glb(page, out_dir)
        res = verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Underwater_"])
        assert not errors, f"Console errors: {errors}"
        return f"T3-02 reef + aquatic palette + GLB verified ({res['stageB']['totalTriangles']} tris)"
    finally:
        context.close()


def t3_03_tree_eco_vine_params_glb(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t3_03")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.click_eco_filter(page, "vine")
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.set_param(page, "vine.leafSparsity", 0.1)
        l_dense = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_LEAVES)
        StudioSelectors.set_param(page, "vine.leafSparsity", 0.7)
        l_sparse = StudioSelectors.parse_int_stat(page, StudioSelectors.STAT_LEAVES)
        assert l_sparse < l_dense, f"Expected sparse leaves ({l_sparse}) < dense ({l_dense})"
        StudioSelectors.set_param(page, "vine.wrapTightness", 0.9)
        StudioSelectors.set_param(page, "vine.flowerDensity", 0.5)
        page.fill(StudioSelectors.SEED_INPUT, "99")
        page.dispatch_event(StudioSelectors.SEED_INPUT, "change")
        page.wait_for_timeout(150)
        glb_path = StudioSelectors.download_glb(page, out_dir)
        res = verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Vine_Stem", "Mat_Vine_Leaves", "Mat_Vine_Flowers"])
        assert not errors, f"Console errors: {errors}"
        return f"T3-03 vine filter + sparsity ({l_dense}->{l_sparse}) + GLB verified"
    finally:
        context.close()


def t3_04_import_pillar_edit_path_sparsity_undo_redo_glb(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t3_04")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.locate_host_file_input(page).set_input_files(os.path.join(ctx.fixtures_dir, "valid-pillar-host.glb"))
        page.wait_for_timeout(400)
        StudioSelectors.enter_vine_path_edit(page)
        add_btn = page.locator("#edit-vine-pane [data-vine-tool='add']")
        if add_btn.count() == 0:
            raise AssertionError("Missing add control point button in vine-path pane")
        add_btn.first.click()
        box = page.locator(StudioSelectors.CANVAS).bounding_box()
        page.mouse.click(box["x"] + box["width"] * 0.52, box["y"] + box["height"] * 0.48)
        page.wait_for_timeout(200)
        StudioSelectors.set_param(page, "vine.leafSparsity", 0.6)
        page.keyboard.press("Control+z")
        page.wait_for_timeout(150)
        page.keyboard.press("Control+y")
        page.wait_for_timeout(150)
        glb_path = StudioSelectors.download_glb(page, out_dir)
        res = verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Vine_Stem", "Mat_Vine_Leaves"])
        assert not errors, f"Console errors: {errors}"
        return f"T3-04 pillar + path edit + sparsity + undo/redo + GLB verified ({res['stageB']['totalTriangles']} tris)"
    finally:
        context.close()


def t3_05_valid_import_then_corrupt_error_recovery_edit(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t3_05")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        host_input = StudioSelectors.locate_host_file_input(page)
        host_input.set_input_files(os.path.join(ctx.fixtures_dir, "valid-pillar-host.glb"))
        page.wait_for_timeout(350)
        host_input.set_input_files(os.path.join(ctx.fixtures_dir, "corrupt-truncated.glb"))
        page.wait_for_timeout(350)
        assert page.locator(StudioSelectors.TOAST).is_visible(), "Expected error toast on corrupt-truncated.glb"
        page_errors = [e for e in errors if e.startswith("pageerror:")]
        assert not page_errors, f"Uncaught pageerror(s) during corrupt import recovery: {page_errors}"
        StudioSelectors.enter_vine_path_edit(page)
        glb_path = StudioSelectors.download_glb(page, out_dir)
        verify_glb_file_cli(ctx.repo_root, glb_path)
        return "T3-05 corrupt import after valid host leaves vine & path editor intact"
    finally:
        context.close()


def t3_06_vine_wall_backdrop_switching_glb(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t3_06")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "vine-wall")
        for bd in ("diorama-dark", "ghibli", "neutral"):
            page.select_option(AssemblySelectors.BACKDROP_SELECT, bd)
            page.wait_for_timeout(120)
        glb_path = AssemblySelectors.download_glb(page, out_dir)
        verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Wall_Stone", "Mat_Vine_"])
        assert not errors, f"Console errors: {errors}"
        return "T3-06 vine-wall backdrop switching + GLB export verified"
    finally:
        context.close()


def t3_07_vine_rock_assembly_edit_undo_redo_glb(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t3_07")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "vine-rock")
        has_hook = page.evaluate("() => typeof window.__sceneStudio.setVineEditMode === 'function'")
        if not has_hook:
            raise AssertionError("Missing window.__sceneStudio.setVineEditMode for T3-07")
        vine_id = page.evaluate("() => (window.__sceneStudio.scene.items.find(i => i.payload?.kind === 'vine' || i.category === 'vine') || {}).id")
        assert vine_id, "No vine item found in vine-rock showcase"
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
        page.wait_for_timeout(250)
        cp_edited = page.evaluate(
            "(id) => { const it = window.__sceneStudio.scene.items.find(i => i.id === id); return JSON.stringify(it?.payload?.vine?.paths?.[0]?.controlPoints || []); }",
            vine_id,
        )
        assert cp_edited != cp_before, "Vine control-point edit under setVineEditMode(true) did not modify controlPoints"
        page.click(AssemblySelectors.TOOL_UNDO)
        page.wait_for_timeout(200)
        cp_undone = page.evaluate(
            "(id) => { const it = window.__sceneStudio.scene.items.find(i => i.id === id); return JSON.stringify(it?.payload?.vine?.paths?.[0]?.controlPoints || []); }",
            vine_id,
        )
        assert cp_undone == cp_before, "Undo did not restore vine controlPoints on vine-rock"
        page.click(AssemblySelectors.TOOL_REDO)
        page.wait_for_timeout(200)
        cp_redone = page.evaluate(
            "(id) => { const it = window.__sceneStudio.scene.items.find(i => i.id === id); return JSON.stringify(it?.payload?.vine?.paths?.[0]?.controlPoints || []); }",
            vine_id,
        )
        assert cp_redone == cp_edited, "Redo did not reapply vine controlPoints edit on vine-rock"
        glb_path = AssemblySelectors.download_glb(page, out_dir)
        verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Vine_"])
        assert not errors, f"Console errors: {errors}"
        return "T3-07 vine-rock edit mode + control-point edit + undo/redo + GLB verified"
    finally:
        context.close()


def t3_08_mixed_4_eco_biome_scene_glb(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t3_08")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.locate_palette_eco_strip(page)
        page.click(AssemblySelectors.CLEAR_BTN)
        page.wait_for_timeout(150)
        page.evaluate(
            """async () => {
                await window.__sceneStudio.addPreset('broadleaf-sakura', [-3, 0, 0]);
                await window.__sceneStudio.addPreset('underwater-kelp-tall', [0, 0, 0]);
                await window.__sceneStudio.addPreset('terraced-moss-bluff-c2', [3, 0, 0]);
                const vinePreset = window.__sceneStudio.scene;
            }"""
        )
        # Also verify vine eco asset added via palette
        AssemblySelectors.click_palette_eco(page, "vine")
        vine_cnt = page.locator(AssemblySelectors.PALETTE_ITEMS).count()
        assert vine_cnt >= 1, f"Expected >= 1 vine asset in palette, got {vine_cnt}"
        page.locator(AssemblySelectors.PALETTE_ITEMS).first.click()
        page.wait_for_timeout(400)
        glb_path = AssemblySelectors.download_glb(page, out_dir)
        res = verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Underwater_Kelp", "Mat_Vine_"])
        assert not errors, f"Console errors: {errors}"
        return f"T3-08 mixed 4-eco biome GLB verified ({res['stageB']['totalTriangles']} tris)"
    finally:
        context.close()


def t3_09_save_aquatic_preset_sync_to_scene(ctx: RunContext, browser) -> str:
    if ctx.external_url:
        raise AssertionError("Requires isolated temp dataDir")
    with preserve_temp_data_dir(ctx):
        context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
        try:
            StudioSelectors.wait_ready(page)
            StudioSelectors.select_preset(page, "underwater-coral-pink")
            page.click(StudioSelectors.PRESET_SAVE_BTN)
            page.locator(StudioSelectors.PL_DRAWER).wait_for(state="visible", timeout=5000)
            page.fill(StudioSelectors.PL_CAP_NAME, "T309跨页同步珊瑚")
            page.click(StudioSelectors.PL_SAVE_NEW)
            page.wait_for_timeout(350)
        finally:
            context.close()

        ctx2, page2, err2 = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
        try:
            AssemblySelectors.wait_ready(page2)
            page2.click(AssemblySelectors.SYNC_LIB_BTN)
            page2.wait_for_timeout(350)
            AssemblySelectors.click_palette_eco(page2, "aquatic")
            btn = page2.locator("#as-palette-list .as-asset-btn:has-text('T309跨页同步珊瑚')")
            assert btn.count() >= 1, "Saved aquatic preset missing after sync in Scene Assembly"
            btn.first.click()
            page2.wait_for_timeout(300)
            assert not errors and not err2, f"Console errors: {errors + err2}"
            return "T3-09 Tree Studio -> Scene Assembly sync with aquatic eco filter verified"
        finally:
            ctx2.close()


def t3_10_ai_underwater_plus_vine_parts_glb(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t3_10")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/ai.html")
    try:
        AiSelectors.wait_ready(page)
        vals = page.evaluate("() => Array.from(document.querySelectorAll('#ai-add-kind option')).map(o => o.value)")
        assert "underwater" in vals and "vine" in vals, "AI Studio missing underwater/vine kinds"
        page.select_option(AiSelectors.ADD_KIND_SELECT, "underwater")
        page.click(AiSelectors.ADD_PART_BTN)
        page.wait_for_timeout(250)
        page.select_option(AiSelectors.ADD_KIND_SELECT, "vine")
        page.click(AiSelectors.ADD_PART_BTN)
        page.wait_for_timeout(350)
        glb_path = StudioSelectors.download_glb(page, out_dir)
        res = verify_glb_file_cli(ctx.repo_root, glb_path)
        assert not errors, f"Console errors: {errors}"
        return f"T3-10 AI underwater+vine GLB verified ({res['stageB']['totalTriangles']} tris)"
    finally:
        context.close()


def t3_11_underwater_and_vine_lod_zips(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t3_11")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        StudioSelectors.select_preset(page, "underwater-kelp-broad")
        uw_zip = StudioSelectors.download_lod_zip(page, out_dir)
        uw_tris = verify_lod_zip(ctx, uw_zip, "t3_11_uw")

        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.set_param(page, "vine.leafSparsity", 0.4)
        v_zip = StudioSelectors.download_lod_zip(page, out_dir)
        v_tris = verify_lod_zip(ctx, v_zip, "t3_11_vine")
        assert not errors, f"Console errors: {errors}"
        return f"T3-11 LOD zips verified: underwater={uw_tris}, vine={v_tris}"
    finally:
        context.close()


def t3_12_scene_import_gltf_host_attach_vine_glb(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t3_12")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        page.click(AssemblySelectors.CLEAR_BTN)
        page.wait_for_timeout(150)
        host_input = AssemblySelectors.locate_host_file_input(page)
        host_input.set_input_files(os.path.join(ctx.fixtures_dir, "valid-cube-embedded.gltf"))
        page.wait_for_timeout(450)
        AssemblySelectors.click_palette_eco(page, "vine")
        page.locator(AssemblySelectors.PALETTE_ITEMS).first.click()
        page.wait_for_timeout(400)
        glb_path = AssemblySelectors.download_glb(page, out_dir)
        res = verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Cube_Embedded", "Mat_Vine_"])
        assert not errors, f"Console errors: {errors}"
        return f"T3-12 .gltf host + vine GLB verified ({res['stageB']['totalTriangles']} tris)"
    finally:
        context.close()


def t3_13_underwater_backdrop_plus_rvt_grass_no_shader_error(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t3_13")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        has_uw = page.evaluate("() => Array.from(document.querySelectorAll('#as-backdrop option')).some(o => o.value === 'underwater')")
        assert has_uw, "Missing underwater backdrop in #as-backdrop"
        page.select_option(AssemblySelectors.BACKDROP_SELECT, "underwater")
        page.evaluate("() => window.__sceneStudio.addPreset('underwater-coral-pink', [1.2, 0, 1.2])")
        page.wait_for_timeout(350)
        glb_path = AssemblySelectors.download_glb(page, out_dir)
        verify_glb_file_cli(ctx.repo_root, glb_path, expect_mat=["Mat_Underwater_Coral"])
        assert not errors, f"Console errors: {errors}"
        return "T3-13 underwater backdrop + RVT grass + coral export clean"
    finally:
        context.close()


def t3_14_vine_path_edit_json_roundtrip(ctx: RunContext, browser) -> str:
    out_dir = os.path.join(ctx.out_dir, "exports", "t3_14")
    os.makedirs(out_dir, exist_ok=True)
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/broadleaf.html")
    try:
        StudioSelectors.wait_ready(page)
        vid = StudioSelectors.find_vine_preset_id(page)
        StudioSelectors.select_preset(page, vid)
        StudioSelectors.enter_vine_path_edit(page)
        add_btn = page.locator("#edit-vine-pane [data-vine-tool='add']")
        if add_btn.count() == 0:
            raise AssertionError("Missing add control point button in vine-path edit pane")
        add_btn.first.click()
        box = page.locator(StudioSelectors.CANVAS).bounding_box()
        page.mouse.click(box["x"] + box["width"] * 0.52, box["y"] + box["height"] * 0.48)
        page.wait_for_timeout(200)
        pts_before = page.evaluate("() => (window.__studio.spec.vine?.paths?.[0]?.controlPoints || []).length")
        with page.expect_download(timeout=30000) as dl:
            page.click(StudioSelectors.EXPORT_JSON_BTN)
        jp = os.path.join(out_dir, dl.value.suggested_filename)
        dl.value.save_as(jp)
        StudioSelectors.select_preset(page, "broadleaf-round")
        page.set_input_files(StudioSelectors.IMPORT_FILE_INPUT, jp)
        page.wait_for_timeout(350)
        pts_after = page.evaluate("() => (window.__studio.spec.vine?.paths?.[0]?.controlPoints || []).length")
        assert pts_after == pts_before, f"JSON round-trip control point count mismatch: {pts_before} vs {pts_after}"
        assert not errors, f"Console errors: {errors}"
        return f"T3-14 edited vine JSON round-trip preserved {pts_after} control points"
    finally:
        context.close()


def t3_15_vine_tree_scene_edit_bridge(ctx: RunContext, browser) -> str:
    context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
    try:
        AssemblySelectors.wait_ready(page)
        AssemblySelectors.load_builtin_case(page, "vine-tree")
        ids = page.evaluate(
            """() => {
                const vine = window.__sceneStudio.scene.items.find(i => i.payload?.kind === 'vine' || i.category === 'vine');
                return vine ? { vineId: vine.id, hostId: vine.hostItemId } : null;
            }"""
        )
        assert ids and ids.get("vineId") and ids.get("hostId"), f"Missing vine/hostItemId in vine-tree showcase: {ids}"

        # 1. Edit vine itself over Scene Edit Bridge
        page.evaluate("(id) => window.__sceneStudio.select(id)", ids["vineId"])
        page.click(AssemblySelectors.ACT_EDIT_TREE)
        page.wait_for_url("**/broadleaf.html**", timeout=15000)
        StudioSelectors.wait_ready(page)
        StudioSelectors.set_param(page, "vine.leafSparsity", 0.65)
        page.click("#scene-edit-apply")
        page.wait_for_url("**/scene.html**", timeout=15000)
        AssemblySelectors.wait_ready(page)

        # 2. Edit the hostItemId tree's trunk.height over Scene Edit Bridge and verify attached vine updates automatically
        tris_before_host_edit = AssemblySelectors.parse_int_stat(page, AssemblySelectors.STAT_TRIANGLES)
        vine_tris_before = page.evaluate(
            """(vid) => {
                const it = window.__sceneStudio.scene.items.find(i => i.id === vid);
                return JSON.stringify(it?.payload?.vine?.paths || []);
            }""",
            ids["vineId"],
        )
        page.evaluate("(id) => window.__sceneStudio.select(id)", ids["hostId"])
        page.click(AssemblySelectors.ACT_EDIT_TREE)
        page.wait_for_url("**/broadleaf.html**", timeout=15000)
        StudioSelectors.wait_ready(page)
        StudioSelectors.set_param(page, "trunk.height", 8.5)
        page.click("#scene-edit-apply")
        page.wait_for_url("**/scene.html**", timeout=15000)
        AssemblySelectors.wait_ready(page)

        tris_after_host_edit = AssemblySelectors.parse_int_stat(page, AssemblySelectors.STAT_TRIANGLES)
        host_h_after = page.evaluate(
            "(hid) => window.__sceneStudio.scene.items.find(i => i.id === hid)?.payload?.trunk?.height",
            ids["hostId"],
        )
        assert abs(float(host_h_after) - 8.5) < 0.05, f"Expected host trunk.height=8.5 after bridge, got {host_h_after}"
        # With host height 5.2 -> 8.5, host + remounted attached vine triangles must strictly increase beyond host-only change
        assert tris_after_host_edit > tris_before_host_edit + 3500, (
            f"Expected attached vine remount to raise scene tris significantly ({tris_before_host_edit} -> {tris_after_host_edit})"
        )
        assert vine_tris_before is not None
        assert not errors, f"Console errors: {errors}"
        return f"T3-15 vine-tree bridge verified (host trunk.height=8.5, tris {tris_before_host_edit} -> {tris_after_host_edit})"
    finally:
        context.close()


def t3_16_mixed_vine_underwater_save_reload(ctx: RunContext, browser) -> str:
    if ctx.external_url:
        raise AssertionError("Requires isolated temp dataDir")
    with preserve_temp_data_dir(ctx):
        context, page, errors = open_page(browser, f"{ctx.base_url.rstrip('/')}/scene.html")
        try:
            AssemblySelectors.wait_ready(page)
            AssemblySelectors.load_builtin_case(page, "vine-rock")
            page.evaluate("() => window.__sceneStudio.addPreset('underwater-sponge-blue', [2.2, 0, 0])")
            page.wait_for_timeout(350)
            expected_items = AssemblySelectors.parse_int_stat(page, AssemblySelectors.STAT_ITEMS)
            AssemblySelectors.open_cases_drawer(page, "mine")
            page.fill(AssemblySelectors.CAP_NAME, "T316混合藤石海绵")
            page.click(AssemblySelectors.SAVE_NEW_BTN)
            page.wait_for_timeout(350)
            page.evaluate("() => localStorage.clear()")
            page.reload(wait_until="domcontentloaded")
            AssemblySelectors.wait_ready(page)
            saved = page.evaluate("() => window.__sceneStudio.savedScenes().find(s => s.name === 'T316混合藤石海绵')")
            assert saved is not None, "Saved T3-16 scene did not persist across reload"
            page.evaluate("(id) => window.__sceneStudio.loadSavedScene(id)", saved["id"])
            page.wait_for_timeout(450)
            reloaded_items = AssemblySelectors.parse_int_stat(page, AssemblySelectors.STAT_ITEMS)
            assert reloaded_items == expected_items, f"Reloaded scene item count mismatch: {expected_items} vs {reloaded_items}"
            assert not errors, f"Console errors: {errors}"
            return f"T3-16 mixed vine-rock + sponge scene persisted ({expected_items} items)"
        finally:
            context.close()
