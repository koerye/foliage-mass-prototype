"""Single source of truth registry for all Baseline (B1-B6) and 4-Tier (164) E2E cases."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Callable, List

from suites import baseline, tier1_coverage as t1, tier2_boundary as t2, tier3_pairwise as t3, tier4_scenarios as t4


@dataclass(frozen=True)
class TestCaseDef:
    id: str
    tier: str          # "baseline" | "1" | "2" | "3" | "4"
    feature: str       # "BASE" | "F0" | "F2".."F13" | "MIX"
    req: str           # "BASE" | "R1" | "R2" | "R3" | "MIX"
    title: str
    fn: Callable
    needs_browser: bool = True
    tags: List[str] = field(default_factory=list)


CASES: List[TestCaseDef] = [
    # --- Baseline (6) ---
    TestCaseDef("B1", "baseline", "BASE", "BASE", "HTTP Read-Only & Security Gate (200/400/403/405/415)", baseline.run_b1_http_security, needs_browser=False, tags=["http", "security"]),
    TestCaseDef("B2", "baseline", "BASE", "BASE", "Tree Studio 47-Preset Boot, WebGL2 Render & Switch", baseline.run_b2_tree_studio_boot, tags=["studio", "webgl"]),
    TestCaseDef("B3", "baseline", "BASE", "BASE", "Preset Library Drawer Open, Search & Close", baseline.run_b3_preset_library_drawer, tags=["studio", "drawer"]),
    TestCaseDef("B4", "baseline", "BASE", "BASE", "Scene Assembly birch-meadow (12 items / 772 grass) & Tabs", baseline.run_b4_scene_assembly_birch_meadow, tags=["scene", "webgl"]),
    TestCaseDef("B5", "baseline", "BASE", "BASE", "GLB & LOD-ZIP Exports Verified by verify_glb.mjs", baseline.run_b5_glb_and_lod_exports, tags=["glb", "lod"]),
    TestCaseDef("B6", "baseline", "BASE", "BASE", "AI Studio Empty Boot & Showcase Load", baseline.run_b6_ai_studio_showcase, tags=["ai", "webgl"]),

    # --- Tier 1: Feature Coverage (72) ---
    # F0 (5)
    TestCaseDef("T1-F0-01", "1", "F0", "BASE", "CLI --list & --dry-run execution", t1.t1_f0_01_cli_list_dry_run, needs_browser=False),
    TestCaseDef("T1-F0-02", "1", "F0", "BASE", "Tree Studio boot & default render", t1.t1_f0_02_tree_studio_boot),
    TestCaseDef("T1-F0-03", "1", "F0", "BASE", "Scene Assembly default birch-meadow", t1.t1_f0_03_scene_birch_meadow),
    TestCaseDef("T1-F0-04", "1", "F0", "BASE", "Baseline JSON & PNG export", t1.t1_f0_04_baseline_json_png_export),
    TestCaseDef("T1-F0-05", "1", "F0", "BASE", "Isolated temp dataDir API write guard", t1.t1_f0_05_isolated_api_write_guard, needs_browser=False),
    # F2 (5)
    TestCaseDef("T1-F2-01", "1", "F2", "R1", "All 47+ built-in presets categorized cleanly", t1.t1_f2_01_presets_categorized),
    TestCaseDef("T1-F2-02", "1", "F2", "R1", "Legacy 19 user presets load with inferred eco badges", t1.t1_f2_02_legacy_user_presets_load),
    TestCaseDef("T1-F2-03", "1", "F2", "R1", "Legacy 4 user scenes load intact", t1.t1_f2_03_legacy_user_scenes_load),
    TestCaseDef("T1-F2-04", "1", "F2", "R1", "User default-overrides.json preserved", t1.t1_f2_04_default_overrides_preserved),
    TestCaseDef("T1-F2-05", "1", "F2", "R1", "User textures library.json preserved", t1.t1_f2_05_user_textures_preserved),
    # F3 (6)
    TestCaseDef("T1-F3-01", "1", "F3", "R1", "Tree Studio eco filter bar visible above #preset", t1.t1_f3_01_tree_eco_bar_visible),
    TestCaseDef("T1-F3-02", "1", "F3", "R1", "Filter #preset by forest", t1.t1_f3_02_tree_filter_forest),
    TestCaseDef("T1-F3-03", "1", "F3", "R1", "Filter #preset by terrestrial", t1.t1_f3_03_tree_filter_terrestrial),
    TestCaseDef("T1-F3-04", "1", "F3", "R1", "Filter #preset by aquatic (lotus + 10 underwater)", t1.t1_f3_04_tree_filter_aquatic),
    TestCaseDef("T1-F3-05", "1", "F3", "R1", "Filter #preset by vine", t1.t1_f3_05_tree_filter_vine),
    TestCaseDef("T1-F3-06", "1", "F3", "R1", "PresetLibrary drawer eco filter chips & badges", t1.t1_f3_06_drawer_eco_chips_and_badges),
    # F4 (6)
    TestCaseDef("T1-F4-01", "1", "F4", "R1", "Scene palette eco strip coexists with data-ptab", t1.t1_f4_01_palette_eco_strip_coexists_with_ptab),
    TestCaseDef("T1-F4-02", "1", "F4", "R1", "Scene palette eco aquatic lists lotus+underwater & adds", t1.t1_f4_02_palette_eco_aquatic),
    TestCaseDef("T1-F4-03", "1", "F4", "R1", "Scene palette eco vine lists vine & host assets", t1.t1_f4_03_palette_eco_vine),
    TestCaseDef("T1-F4-04", "1", "F4", "R1", "Scene palette eco rock lists rock assets", t1.t1_f4_04_palette_eco_rock),
    TestCaseDef("T1-F4-05", "1", "F4", "R1", "Cases drawer builtin eco badges & filter", t1.t1_f4_05_cases_drawer_builtin_eco_filter),
    TestCaseDef("T1-F4-06", "1", "F4", "R1", "Cases drawer saved scenes eco badges & filter", t1.t1_f4_06_cases_drawer_saved_eco_filter),
    # F5 (5)
    TestCaseDef("T1-F5-01", "1", "F5", "R1", "AI Studio PresetLibrary eco chips", t1.t1_f5_01_ai_preset_library_eco_chips),
    TestCaseDef("T1-F5-02", "1", "F5", "R1", "AI Studio #ai-add-kind includes underwater & vine", t1.t1_f5_02_ai_add_kind_includes_underwater_vine),
    TestCaseDef("T1-F5-03", "1", "F5", "R1", "AI Studio add underwater & vine parts", t1.t1_f5_03_ai_add_underwater_and_vine_parts),
    TestCaseDef("T1-F5-04", "1", "F5", "R1", "MCP tree_list_presets exposes additive ecoCategory", t1.t1_f5_04_mcp_tree_list_presets_eco),
    TestCaseDef("T1-F5-05", "1", "F5", "R1", "Save preset round-trip preserves ecoCategory", t1.t1_f5_05_save_preset_preserves_eco),
    # F6 (6)
    TestCaseDef("T1-F6-01", "1", "F6", "R2", "Kelp S-ribbon geometry & basal blades", t1.t1_f6_01_kelp_ribbon_geometry),
    TestCaseDef("T1-F6-02", "1", "F6", "R2", "Coral dichotomous branching & rounded tips", t1.t1_f6_02_coral_branching_geometry),
    TestCaseDef("T1-F6-03", "1", "F6", "R2", "Tube sponge hollow cavity & embedded PBR texture", t1.t1_f6_03_sponge_cavity_and_pbr_texture),
    TestCaseDef("T1-F6-04", "1", "F6", "R2", "Underwater baseStyle pebbles adds stones", t1.t1_f6_04_base_style_pebbles),
    TestCaseDef("T1-F6-05", "1", "F6", "R2", "Underwater baseStyle sand-mound exports Mat_Underwater_Base", t1.t1_f6_05_base_style_sand_mound),
    TestCaseDef("T1-F6-06", "1", "F6", "R2", "Underwater basalGrass toggle adds/removes tufts", t1.t1_f6_06_basal_grass_toggle),
    # F7 (6)
    TestCaseDef("T1-F7-01", "1", "F7", "R2", "Load & render all 10 underwater presets", t1.t1_f7_01_load_all_10_underwater_presets),
    TestCaseDef("T1-F7-02", "1", "F7", "R2", "Underwater count & height parameter sliders", t1.t1_f7_02_underwater_param_sliders),
    TestCaseDef("T1-F7-03", "1", "F7", "R2", "Underwater color, poreStrength & roughness controls", t1.t1_f7_03_underwater_color_roughness_controls),
    TestCaseDef("T1-F7-04", "1", "F7", "R2", "Underwater LOD0-LOD3 monotonic reduction", t1.t1_f7_04_underwater_lod_monotonic),
    TestCaseDef("T1-F7-05", "1", "F7", "R2", "Underwater merged GLB export + Mat_Underwater_*", t1.t1_f7_05_underwater_glb_export),
    TestCaseDef("T1-F7-06", "1", "F7", "R2", "Underwater JSON save & re-import round-trip", t1.t1_f7_06_underwater_json_roundtrip),
    # F8 (5)
    TestCaseDef("T1-F8-01", "1", "F8", "R2", "One-click load underwater-reef showcase", t1.t1_f8_01_load_underwater_reef_showcase),
    TestCaseDef("T1-F8-02", "1", "F8", "R2", "Underwater backdrop selectable in Scene Assembly", t1.t1_f8_02_underwater_backdrop_selectable),
    TestCaseDef("T1-F8-03", "1", "F8", "R2", "Add underwater items to reef from palette", t1.t1_f8_03_add_underwater_items_to_reef),
    TestCaseDef("T1-F8-04", "1", "F8", "R2", "underwater-reef multi-camera views (iso/front/side/top)", t1.t1_f8_04_reef_multi_camera_views),
    TestCaseDef("T1-F8-05", "1", "F8", "R2", "Export underwater-reef scene GLB", t1.t1_f8_05_export_underwater_reef_glb),
    # F9 (5)
    TestCaseDef("T1-F9-01", "1", "F9", "R3", "Load default climbing vine preset", t1.t1_f9_01_load_default_vine_preset),
    TestCaseDef("T1-F9-02", "1", "F9", "R3", "Built-in hostKind presets (pillar/rock/wall/tree)", t1.t1_f9_02_vine_host_presets),
    TestCaseDef("T1-F9-03", "1", "F9", "R3", "Tendril count toggle changes geometry", t1.t1_f9_03_vine_tendrils_toggle),
    TestCaseDef("T1-F9-04", "1", "F9", "R3", "Flower cards render & export Mat_Vine_Flowers", t1.t1_f9_04_vine_flowers),
    TestCaseDef("T1-F9-05", "1", "F9", "R3", "Zero-Halo vine leaf & flower alpha textures", t1.t1_f9_05_vine_zero_halo_alpha_materials),
    # F10 (6)
    TestCaseDef("T1-F10-01", "1", "F10", "R3", "leafSparsity strictly monotonic leaf reduction", t1.t1_f10_01_leaf_sparsity_monotonic),
    TestCaseDef("T1-F10-02", "1", "F10", "R3", "wrapTightness clinging vs loose catenary", t1.t1_f10_02_wrap_tightness_clinging_vs_loose),
    TestCaseDef("T1-F10-03", "1", "F10", "R3", "stemRadius & tipTaper controls", t1.t1_f10_03_stem_radius_and_tip_taper),
    TestCaseDef("T1-F10-04", "1", "F10", "R3", "clumpiness uniform vs clustered leaves", t1.t1_f10_04_clumpiness_distribution),
    TestCaseDef("T1-F10-05", "1", "F10", "R3", "flowerDensity & flowerSize variation", t1.t1_f10_05_flower_density_and_size),
    TestCaseDef("T1-F10-06", "1", "F10", "R3", "Deterministic vine seed reproducibility", t1.t1_f10_06_deterministic_seed),
    # F11 (5)
    TestCaseDef("T1-F11-01", "1", "F11", "R3", "Import valid-pillar-host.glb in Tree Studio", t1.t1_f11_01_import_valid_pillar_glb),
    TestCaseDef("T1-F11-02", "1", "F11", "R3", "Import valid-cube-embedded.gltf in Tree Studio", t1.t1_f11_02_import_valid_cube_gltf),
    TestCaseDef("T1-F11-03", "1", "F11", "R3", "Import valid-wall-host.glb in Scene Assembly", t1.t1_f11_03_import_wall_glb_in_scene_assembly),
    TestCaseDef("T1-F11-04", "1", "F11", "R3", "Re-import valid host replaces cleanly", t1.t1_f11_04_reimport_replaces_cleanly),
    TestCaseDef("T1-F11-05", "1", "F11", "R3", "Reject corrupt-truncated.glb with error toast", t1.t1_f11_05_reject_corrupt_truncated_glb),
    # F12 (6)
    TestCaseDef("T1-F12-01", "1", "F12", "R3", "Enter vine-path edit submode in Tree Studio", t1.t1_f12_01_enter_vine_path_edit_submode),
    TestCaseDef("T1-F12-02", "1", "F12", "R3", "Add 3D vine control point by viewport click", t1.t1_f12_02_add_vine_control_point),
    TestCaseDef("T1-F12-03", "1", "F12", "R3", "Drag 3D vine control point in viewport", t1.t1_f12_03_drag_vine_control_point),
    TestCaseDef("T1-F12-04", "1", "F12", "R3", "Delete vine control point (>2 points)", t1.t1_f12_04_delete_vine_control_point),
    TestCaseDef("T1-F12-05", "1", "F12", "R3", "Vine path Ctrl+Z / Ctrl+Y undo & redo", t1.t1_f12_05_vine_path_undo_redo),
    TestCaseDef("T1-F12-06", "1", "F12", "R3", "Scene Assembly setVineEditMode on vine-wall", t1.t1_f12_06_assembly_vine_edit_mode),
    # F13 (6)
    TestCaseDef("T1-F13-01", "1", "F13", "R3", "Load vine-tree showcase", t1.t1_f13_01_load_vine_tree_showcase),
    TestCaseDef("T1-F13-02", "1", "F13", "R3", "Load vine-rock showcase", t1.t1_f13_02_load_vine_rock_showcase),
    TestCaseDef("T1-F13-03", "1", "F13", "R3", "Load vine-wall showcase", t1.t1_f13_03_load_vine_wall_showcase),
    TestCaseDef("T1-F13-04", "1", "F13", "R3", "Transform host moves attached vine (hostItemId)", t1.t1_f13_04_transform_host_moves_attached_vine),
    TestCaseDef("T1-F13-05", "1", "F13", "R3", "Export vine-wall combined GLB", t1.t1_f13_05_export_vine_wall_glb),
    TestCaseDef("T1-F13-06", "1", "F13", "R3", "Export imported pillar + vine GLB", t1.t1_f13_06_export_imported_pillar_and_vine_glb),

    # --- Tier 2: Boundary & Corner Cases (68) ---
    # F0 (5)
    TestCaseDef("T2-F0-01", "2", "F0", "BASE", "Unknown ?preset= query fallback", t2.t2_f0_01_unknown_preset_query),
    TestCaseDef("T2-F0-02", "2", "F0", "BASE", "Unknown ?case= query fallback", t2.t2_f0_02_unknown_case_query),
    TestCaseDef("T2-F0-03", "2", "F0", "BASE", "Malformed HTTP GET /% returns 400 safely", t2.t2_f0_03_malformed_http_uri, needs_browser=False),
    TestCaseDef("T2-F0-04", "2", "F0", "BASE", "Empty scene GLB export blocked", t2.t2_f0_04_empty_scene_glb_blocked),
    TestCaseDef("T2-F0-05", "2", "F0", "BASE", "Rapid double reseed + GLB export", t2.t2_f0_05_rapid_double_reseed_and_export),
    # F2 (5)
    TestCaseDef("T2-F2-01", "2", "F2", "R1", "Legacy user presets missing ecoCategory safely inferred", t2.t2_f2_01_legacy_preset_missing_eco_category),
    TestCaseDef("T2-F2-02", "2", "F2", "R1", "Import single underwater JSON preset", t2.t2_f2_02_import_single_aquatic_vine_json),
    TestCaseDef("T2-F2-03", "2", "F2", "R1", "Save preset with Unicode & special chars", t2.t2_f2_03_save_preset_unicode_special_chars),
    TestCaseDef("T2-F2-04", "2", "F2", "R1", "hidden-showcases.json respected", t2.t2_f2_04_hidden_showcases_respected),
    TestCaseDef("T2-F2-05", "2", "F2", "R1", "PUT /api/presets text/plain rejected 415", t2.t2_f2_05_put_presets_invalid_content_type, needs_browser=False),
    # F3 (5)
    TestCaseDef("T2-F3-01", "2", "F3", "R1", "Switching eco filter preserves active viewport plant", t2.t2_f3_01_eco_filter_does_not_reset_active_plant),
    TestCaseDef("T2-F3-02", "2", "F3", "R1", "Switch eco filter back to all restores full list", t2.t2_f3_02_switch_eco_back_to_all),
    TestCaseDef("T2-F3-03", "2", "F3", "R1", "PresetLibrary search + eco empty state", t2.t2_f3_03_drawer_search_plus_eco_empty_state),
    TestCaseDef("T2-F3-04", "2", "F3", "R1", "Rapid eco filter clicks settle deterministically", t2.t2_f3_04_rapid_eco_filter_clicks),
    TestCaseDef("T2-F3-05", "2", "F3", "R1", "PresetLibrary preview + restore original", t2.t2_f3_05_drawer_preview_and_restore),
    # F4 (5)
    TestCaseDef("T2-F4-01", "2", "F4", "R1", "Rocks tab + aquatic eco empty intersection", t2.t2_f4_01_rocks_ptab_plus_aquatic_eco_empty),
    TestCaseDef("T2-F4-02", "2", "F4", "R1", "Palette search + vine eco intersection", t2.t2_f4_02_palette_search_plus_vine_eco),
    TestCaseDef("T2-F4-03", "2", "F4", "R1", "Palette search special regex metachars", t2.t2_f4_03_palette_search_regex_metachars),
    TestCaseDef("T2-F4-04", "2", "F4", "R1", "Cases drawer tab switch preserves counts", t2.t2_f4_04_cases_drawer_tab_switch_preserves_counts),
    TestCaseDef("T2-F4-05", "2", "F4", "R1", "Palette eco filter preserves active selection", t2.t2_f4_05_eco_filter_preserves_viewport_selection),
    # F5 (5)
    TestCaseDef("T2-F5-01", "2", "F5", "R1", "AI Studio empty canvas eco toggle", t2.t2_f5_01_ai_empty_canvas_eco_toggle),
    TestCaseDef("T2-F5-02", "2", "F5", "R1", "AI Studio invalid JSON kind rejected", t2.t2_f5_02_ai_invalid_json_kind_rejected),
    TestCaseDef("T2-F5-03", "2", "F5", "R1", "AI Studio #ai-clear cleans underwater+vine", t2.t2_f5_03_ai_clear_after_underwater_vine),
    TestCaseDef("T2-F5-04", "2", "F5", "R1", "MCP tree_load_preset invalid ID structured error", t2.t2_f5_04_mcp_invalid_preset_error),
    TestCaseDef("T2-F5-05", "2", "F5", "R1", "Scene showcase underwater-reef/vine-wall/clear", t2.t2_f5_05_mcp_scene_load_case_showcases),
    # F6 (5)
    TestCaseDef("T2-F6-01", "2", "F6", "R2", "Kelp count min vs max boundary", t2.t2_f6_01_kelp_count_min_max),
    TestCaseDef("T2-F6-02", "2", "F6", "R2", "Coral branchLevels 1 vs 4 boundary", t2.t2_f6_02_coral_branch_levels_min_max),
    TestCaseDef("T2-F6-03", "2", "F6", "R2", "Sponge poreStrength 0 vs 1", t2.t2_f6_03_sponge_pore_strength_0_vs_1),
    TestCaseDef("T2-F6-04", "2", "F6", "R2", "Underwater baseStyle=none & basalGrass=0", t2.t2_f6_04_base_none_and_basal_grass_zero),
    TestCaseDef("T2-F6-05", "2", "F6", "R2", "Underwater extreme thickness=0.02 & wave=0", t2.t2_f6_05_extreme_thickness_and_wave_zero),
    # F7 (6)
    TestCaseDef("T2-F7-01", "2", "F7", "R2", "Underwater extreme height min/max all 3 morphs", t2.t2_f7_01_extreme_height_all_morphs),
    TestCaseDef("T2-F7-02", "2", "F7", "R2", "Coral tipRoundness 0 vs 1", t2.t2_f7_02_coral_tip_roundness_0_vs_1),
    TestCaseDef("T2-F7-03", "2", "F7", "R2", "Underwater separate + excludeDecorations GLB", t2.t2_f7_03_underwater_separate_and_no_decor_glb),
    TestCaseDef("T2-F7-04", "2", "F7", "R2", "Underwater sponge LOD0-LOD3 ZIP", t2.t2_f7_04_underwater_lod_zip),
    TestCaseDef("T2-F7-05", "2", "F7", "R2", "Out-of-range underwater JSON clamped safely", t2.t2_f7_05_out_of_range_underwater_json_clamped),
    TestCaseDef("T2-F7-06", "2", "F7", "R2", "Underwater roughness & aoStrength 0..1 bounds", t2.t2_f7_06_underwater_roughness_ao_bounds),
    # F8 (5)
    TestCaseDef("T2-F8-01", "2", "F8", "R2", "Clear & reload underwater-reef", t2.t2_f8_01_clear_and_reload_underwater_reef),
    TestCaseDef("T2-F8-02", "2", "F8", "R2", "underwater-reef wind toggle off/on", t2.t2_f8_02_reef_wind_toggle),
    TestCaseDef("T2-F8-03", "2", "F8", "R2", "Distant LOD keeps LOD0 GLB export", t2.t2_f8_03_reef_distant_lod_keeps_lod0_export),
    TestCaseDef("T2-F8-04", "2", "F8", "R2", "Save & reload custom underwater-reef", t2.t2_f8_04_save_and_reload_custom_reef),
    TestCaseDef("T2-F8-05", "2", "F8", "R2", "Delete down to 1 item in reef & export GLB", t2.t2_f8_05_single_item_reef_glb),
    # F9 (5)
    TestCaseDef("T2-F9-01", "2", "F9", "R3", "Vine hostKind=none free-standing", t2.t2_f9_01_vine_host_kind_none),
    TestCaseDef("T2-F9-02", "2", "F9", "R3", "Vine strandCount 1 vs max boundary", t2.t2_f9_02_vine_strand_count_min_max),
    TestCaseDef("T2-F9-03", "2", "F9", "R3", "Vine surfaceClearance 0 vs max", t2.t2_f9_03_vine_surface_clearance_bounds),
    TestCaseDef("T2-F9-04", "2", "F9", "R3", "Vine flowerDensity=0 omits Mat_Vine_Flowers", t2.t2_f9_04_vine_flower_density_zero_omits_flower_mat),
    TestCaseDef("T2-F9-05", "2", "F9", "R3", "Vine alphaCutoff 0.05 vs 0.9", t2.t2_f9_05_vine_alpha_cutoff_extremes),
    # F10 (6)
    TestCaseDef("T2-F10-01", "2", "F10", "R3", "leafSparsity=0.0 max foliage", t2.t2_f10_01_leaf_sparsity_zero_max_foliage),
    TestCaseDef("T2-F10-02", "2", "F10", "R3", "leafSparsity=1.0 bare stem intact", t2.t2_f10_02_leaf_sparsity_one_bare_stem_intact),
    TestCaseDef("T2-F10-03", "2", "F10", "R3", "leafSparsity fine step 0.50 vs 0.55", t2.t2_f10_03_leaf_sparsity_fine_step),
    TestCaseDef("T2-F10-04", "2", "F10", "R3", "wrapTightness 0.0 vs 1.0", t2.t2_f10_04_wrap_tightness_0_vs_1),
    TestCaseDef("T2-F10-05", "2", "F10", "R3", "stemRadius min & tipTaper=1.0", t2.t2_f10_05_stem_radius_min_tip_taper_max),
    TestCaseDef("T2-F10-06", "2", "F10", "R3", "leafScaleEndRatio 0.25 vs 1.0 bounds", t2.t2_f10_06_leaf_scale_end_ratio_bounds),
    # F11 (6)
    TestCaseDef("T2-F11-01", "2", "F11", "R3", "Reject empty-zero.glb (0 bytes)", t2.t2_f11_01_reject_empty_zero_glb),
    TestCaseDef("T2-F11-02", "2", "F11", "R3", "Reject wrong-ext.txt", t2.t2_f11_02_reject_wrong_ext_txt),
    TestCaseDef("T2-F11-03", "2", "F11", "R3", "Reject corrupt-bad-magic.glb", t2.t2_f11_03_reject_bad_magic_glb),
    TestCaseDef("T2-F11-04", "2", "F11", "R3", "Reject external-uri.gltf", t2.t2_f11_04_reject_external_uri_gltf),
    TestCaseDef("T2-F11-05", "2", "F11", "R3", "Reject degenerate-empty-mesh.glb", t2.t2_f11_05_reject_degenerate_empty_mesh_glb),
    TestCaseDef("T2-F11-06", "2", "F11", "R3", "Valid host import recovers after rejected fixture", t2.t2_f11_06_valid_import_after_rejected_fixture),
    # F12 (5)
    TestCaseDef("T2-F12-01", "2", "F12", "R3", "Delete clamped at min 2 control points", t2.t2_f12_01_delete_at_min_2_points_blocked),
    TestCaseDef("T2-F12-02", "2", "F12", "R3", "Empty undo stack Ctrl+Z safe no-op", t2.t2_f12_02_undo_stack_empty_noop),
    TestCaseDef("T2-F12-03", "2", "F12", "R3", "Drag control point far off-host stays finite", t2.t2_f12_03_drag_control_point_far_off_host),
    TestCaseDef("T2-F12-04", "2", "F12", "R3", "Toggle #edit-toggle off hides gizmos cleanly", t2.t2_f12_04_toggle_edit_off_hides_gizmos),
    TestCaseDef("T2-F12-05", "2", "F12", "R3", "Switch preset during vine-path edit mode", t2.t2_f12_05_switch_preset_while_in_vine_edit),
    # F13 (5)
    TestCaseDef("T2-F13-01", "2", "F13", "R3", "Delete host item leaves attached vine stable", t2.t2_f13_01_delete_host_item_in_vine_showcase),
    TestCaseDef("T2-F13-02", "2", "F13", "R3", "Duplicate vine item in vine-tree", t2.t2_f13_02_duplicate_vine_item),
    TestCaseDef("T2-F13-03", "2", "F13", "R3", "Non-uniform scaled host + vine GLB export", t2.t2_f13_03_non_uniform_scale_host_export_glb),
    TestCaseDef("T2-F13-04", "2", "F13", "R3", "vine-wall excludeDecorations retains wall+vine", t2.t2_f13_04_vine_wall_no_decor_glb_retains_wall_and_vine),
    TestCaseDef("T2-F13-05", "2", "F13", "R3", "Rapid showcase switching vine->underwater", t2.t2_f13_05_rapid_showcase_switching),

    # --- Tier 3: Cross-Feature Combinations (16) ---
    TestCaseDef("T3-01", "3", "MIX", "R1+R2", "Tree eco aquatic + coral params + GLB", t3.t3_01_tree_eco_underwater_params_glb),
    TestCaseDef("T3-02", "3", "MIX", "R1+R2", "Scene eco aquatic + underwater-reef + add sponge + GLB", t3.t3_02_scene_eco_reef_add_sponge_glb),
    TestCaseDef("T3-03", "3", "MIX", "R1+R3", "Tree eco vine + sparsity/wrap/flower/seed + GLB", t3.t3_03_tree_eco_vine_params_glb),
    TestCaseDef("T3-04", "3", "MIX", "R3", "Import pillar GLB + vine-path edit + sparsity + undo/redo + GLB", t3.t3_04_import_pillar_edit_path_sparsity_undo_redo_glb),
    TestCaseDef("T3-05", "3", "MIX", "R3", "Valid host + corrupt error recovery + path edit + GLB", t3.t3_05_valid_import_then_corrupt_error_recovery_edit),
    TestCaseDef("T3-06", "3", "MIX", "R1+R2+R3", "vine-wall + backdrop switching + GLB", t3.t3_06_vine_wall_backdrop_switching_glb),
    TestCaseDef("T3-07", "3", "MIX", "R3", "vine-rock + setVineEditMode + undo/redo + GLB", t3.t3_07_vine_rock_assembly_edit_undo_redo_glb),
    TestCaseDef("T3-08", "3", "MIX", "R1+R2+R3", "Mixed 4-eco biome scene (forest+aquatic+vine+rock) + GLB", t3.t3_08_mixed_4_eco_biome_scene_glb),
    TestCaseDef("T3-09", "3", "MIX", "R1+R2", "Save aquatic preset in Tree Studio -> sync to Scene Assembly", t3.t3_09_save_aquatic_preset_sync_to_scene),
    TestCaseDef("T3-10", "3", "MIX", "R1+R2+R3", "AI Studio underwater + vine parts + GLB", t3.t3_10_ai_underwater_plus_vine_parts_glb),
    TestCaseDef("T3-11", "3", "MIX", "R2+R3", "Underwater & vine LOD0-LOD3 ZIPs", t3.t3_11_underwater_and_vine_lod_zips),
    TestCaseDef("T3-12", "3", "MIX", "R3", "Scene Assembly import .gltf host + attach vine + GLB", t3.t3_12_scene_import_gltf_host_attach_vine_glb),
    TestCaseDef("T3-13", "3", "MIX", "R2", "Underwater backdrop + RVT grass + coral export", t3.t3_13_underwater_backdrop_plus_rvt_grass_no_shader_error),
    TestCaseDef("T3-14", "3", "MIX", "R3", "Vine path edit JSON save & re-import round-trip", t3.t3_14_vine_path_edit_json_roundtrip),
    TestCaseDef("T3-15", "3", "MIX", "R3", "vine-tree Scene Edit Bridge round-trip", t3.t3_15_vine_tree_scene_edit_bridge),
    TestCaseDef("T3-16", "3", "MIX", "R1+R2+R3", "Mixed vine-rock + sponge save & reload from temp dataDir", t3.t3_16_mixed_vine_underwater_save_reload),

    # --- Tier 4: Real-World Application Scenarios (8) ---
    TestCaseDef("T4-01", "4", "MIX", "R1+R2+R3", "Biome Environment Artist — Eco Browsing & Mixed Assembly", t4.t4_01_biome_artist_eco_browse_and_mixed_scene),
    TestCaseDef("T4-02", "4", "MIX", "R2", "Underwater Diorama Builder — Coral/Kelp/Sponge Reef", t4.t4_02_underwater_diorama_reef_production),
    TestCaseDef("T4-03", "4", "MIX", "R3", "Level Designer — Custom GLB Import & 3D Vine Sculpting", t4.t4_03_level_designer_custom_glb_sculpt_vine),
    TestCaseDef("T4-04", "4", "MIX", "R3", "Error Recovery Journey — All 6 Bad Imports Under Pressure", t4.t4_04_error_recovery_bad_imports_under_pressure),
    TestCaseDef("T4-05", "4", "MIX", "R3", "Architectural & Nature Showcases — Tree/Rock/Wall Vine Audit", t4.t4_05_vine_tree_rock_wall_showcases_audit),
    TestCaseDef("T4-06", "4", "MIX", "R2+R3", "Game Asset Pipeline — Multi-LOD & Split glTF+TEX Export", t4.t4_06_multi_lod_and_split_gltf_pipeline),
    TestCaseDef("T4-07", "4", "MIX", "R1", "User Data Preservation & Upgrade Regression", t4.t4_07_user_data_preservation_regression),
    TestCaseDef("T4-08", "4", "MIX", "BASE+R1+R2+R3", "Packaged Desktop .exe Smoke Workflow", t4.t4_08_packaged_exe_smoke_workflow),
]


def summarize_counts(cases: List[TestCaseDef] = CASES) -> dict:
    by_tier = {"baseline": 0, "1": 0, "2": 0, "3": 0, "4": 0}
    for c in cases:
        by_tier[c.tier] = by_tier.get(c.tier, 0) + 1
    total_4tier = by_tier["1"] + by_tier["2"] + by_tier["3"] + by_tier["4"]
    return {
        "baseline": by_tier["baseline"],
        "tier1": by_tier["1"],
        "tier2": by_tier["2"],
        "tier3": by_tier["3"],
        "tier4": by_tier["4"],
        "total4Tier": total_4tier,
        "totalAll": len(cases),
    }


VALID_TIER_TOKENS = {
    "all", "b", "base", "baseline",
    "1", "2", "3", "4",
    "tier1", "tier2", "tier3", "tier4",
}


def filter_cases(
    tiers: List[str],
    case_ids: List[str],
    grep: str = "",
) -> List[TestCaseDef]:
    norm_tiers = set()
    raw_tokens = [t.strip().lower() for t in tiers if t.strip()]
    if not raw_tokens:
        raise ValueError("Empty --tier specification. Valid tokens: all, b, base, baseline, 1..4, tier1..tier4")
    for t in raw_tokens:
        if t not in VALID_TIER_TOKENS:
            raise ValueError(
                f"Unrecognized --tier token: {t!r}. Valid tokens: all, b, base, baseline, 1..4, tier1..tier4"
            )
        if t == "all":
            norm_tiers.update(["baseline", "1", "2", "3", "4"])
        elif t in ("b", "base", "baseline"):
            norm_tiers.add("baseline")
        elif t.startswith("tier"):
            norm_tiers.add(t[4:])
        else:
            norm_tiers.add(t)

    out: List[TestCaseDef] = []
    cid_set = {c.strip() for c in case_ids if c.strip()}
    grep_l = grep.strip().lower()

    for c in CASES:
        if norm_tiers and c.tier not in norm_tiers:
            continue
        if cid_set and not any(cid.lower() in c.id.lower() for cid in cid_set):
            continue
        if grep_l and grep_l not in c.id.lower() and grep_l not in c.title.lower() and grep_l not in c.feature.lower() and grep_l not in c.req.lower():
            continue
        out.append(c)
    return out
