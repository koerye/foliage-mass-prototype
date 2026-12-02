# E2E Test Suite Ready (`TEST_READY.md`)

## Test Runner
- **Full 4-Tier Suite Command**: `node scripts/e2e/run_e2e.mjs --tier=1,2,3,4`
- **Tier-by-Tier Sequential Commands (Recommended for M5 Phase 1)**:
  - Baseline: `node scripts/e2e/run_e2e.mjs --baseline` (`6` checks: `B1`–`B6`)
  - Tier 1: `node scripts/e2e/run_e2e.mjs --tier=1` (`72` checks)
  - Tier 2: `node scripts/e2e/run_e2e.mjs --tier=2` (`68` checks)
  - Tier 3: `node scripts/e2e/run_e2e.mjs --tier=3` (`16` checks)
  - Tier 4 (App Server): `node scripts/e2e/run_e2e.mjs --tier=4 --case=T4-01,T4-02,T4-03,T4-04,T4-05,T4-06,T4-07` (`7` checks)
  - Tier 4 (Packaged `.exe` + Blender): `node scripts/e2e/run_e2e.mjs --exe --tier=4 --case=T4-08 --blender` (`1` check)
- **Discovery / Dry-Run Commands**:
  - `node scripts/e2e/run_e2e.mjs --list --json`
  - `node scripts/e2e/run_e2e.mjs --dry-run --tier=all`
- **Expected**: All selected tests pass with exit code `0` and `SHA-256 User-Data Guard: PASS (user-presets, user-textures, release/win-unpacked/data untouched)`.

## Coverage Summary
| Tier | Count | Description |
|------|------:|-------------|
| 0. Baseline (`B1`–`B6`) | 6 | Existing app boot, HTTP security, drawers, `birch-meadow`, GLB/LOD-ZIP, AI showcase |
| 1. Feature Coverage | 72 | >=5 isolated happy-path cases per feature (`N = 13` features: `F0`, `F2`–`F13`) |
| 2. Boundary & Corner | 68 | >=5 boundary, edge, and negative error-handling cases per feature |
| 3. Cross-Feature | 16 | Pairwise feature interactions (`T3-01`..`T3-16`) across R1/R2/R3 |
| 4. Real-World Application | 8 | End-to-end user journeys (`T4-01`..`T4-08`) including `.exe` & preservation |
| **Total (Tiers 1–4)** | **164** | **170 total cases including 6 Baseline checks** |

## Feature Checklist
| Feature | Description | Tier 1 | Tier 2 | Tier 3 | Tier 4 |
|---------|-------------|-------:|-------:|:------:|:------:|
| `F0` | Baseline & Packaging Smoke | 5 | 5 | ✓ (`T3-*` shared) | ✓ (`T4-08`) |
| `F2` | Shared Ecological Taxonomy & Data Preservation | 5 | 5 | ✓ (`T3-08`, `T3-09`, `T3-16`) | ✓ (`T4-01`, `T4-07`) |
| `F3` | Tree Studio Ecological Filtering | 6 | 5 | ✓ (`T3-01`, `T3-03`, `T3-09`) | ✓ (`T4-01`) |
| `F4` | Scene Assembly Ecological Filtering | 6 | 5 | ✓ (`T3-02`, `T3-06`..`T3-09`, `T3-16`) | ✓ (`T4-01`) |
| `F5` | AI Studio & MCP Compat + User Data Guard | 5 | 5 | ✓ (`T3-10`) | ✓ (`T4-07`, `T4-08`) |
| `F6` | Underwater Procedural Geometry & PBR Textures | 6 | 5 | ✓ (`T3-01`, `T3-10`) | ✓ (`T4-02`) |
| `F7` | Underwater Schema, 10 Presets, UI, LOD & GLB | 6 | 6 | ✓ (`T3-01`..`T3-03`, `T3-11`) | ✓ (`T4-01`, `T4-02`, `T4-06`) |
| `F8` | Underwater Community Showcase & Lighting | 5 | 5 | ✓ (`T3-02`, `T3-06`, `T3-08`, `T3-13`) | ✓ (`T4-02`) |
| `F9` | Climbing Vine Geometry & Host Clinging | 5 | 5 | ✓ (`T3-03`, `T3-10`) | ✓ (`T4-03`, `T4-05`) |
| `F10` | Monotonic `leafSparsity` & Vine Parameters | 6 | 6 | ✓ (`T3-03`, `T3-04`, `T3-11`) | ✓ (`T4-03`, `T4-06`) |
| `F11` | Validated `.glb`/`.gltf` Host Importer & Errors | 5 | 6 | ✓ (`T3-04`, `T3-05`, `T3-12`) | ✓ (`T4-03`, `T4-04`) |
| `F12` | Interactive 3D Vine Path Editing & Undo/Redo | 6 | 5 | ✓ (`T3-04`, `T3-05`, `T3-07`, `T3-14`) | ✓ (`T4-03`, `T4-04`) |
| `F13` | Three Vine Showcases (Tree/Rock/Wall) & GLB | 6 | 5 | ✓ (`T3-04`..`T3-08`, `T3-12`, `T3-15`) | ✓ (`T4-05`) |

## Verification Gate Sign-Off (Iteration 3 — PASS)
- **Forensic Auditor (`auditor_1_r3`)**: `CLEAN` — zero cheating/shortcuts, `49/49` protected user-data/release files SHA-256 unchanged, verified 3000ms delay & 1500ms timeout probes + `T4-07` pass (`1/1`) + `T1-F6-01` honest fail (`0/1`).
- **Primary Reviewer (`reviewer_1_r3`)**: `APPROVE` — `--list --json`, `--dry-run --tier=all`, `--baseline` (`6/6`), `T2-F2-03,T4-07` (`2/2`), `npm test` (`31/31` files, `437/437` tests), 2500ms delay & 1500ms timeout probes.
- **Secondary Reviewer (`reviewer_2_r3`)**: `APPROVE` — `T4-07` (`1/1`), `T2-F2-03,T4-07` (`2/2`), 4000ms delay probe, clean `git status`.
- **Challenger 1 (`challenger_1_r3`)**: `APPROVE` — CLI exit codes (`2` on unknown/missing/mismatch), `T1-F0-05` (`1/1`), back-to-back M2/R1 (`5/5` x2), `verify_glb.mjs` valid/corrupt/adversarial NaN/0-tris/0-span probes.
- **Challenger 2 (`challenger_2_r3`)**: `APPROVE` — 4000ms `/api/presets`+`/api/textures` delay probe, 6000ms timeout rejection, `T2-F2-03,T4-07` (`2/2`), `T4-07` (`1/1`), `T1-F0` (`5/5`), `T1-F6-01,T1-F11-01,T2-F11-01` (`0/3` honest fail on unmerged M3/M4).
