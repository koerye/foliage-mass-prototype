# Vegetation Studio — Opaque-Box E2E Test Infrastructure (`TEST_INFRA.md`)

## 1. Test Philosophy & Design Principles
- **Requirement-Driven Opaque-Box Verification**: Every test case derives directly from `ORIGINAL_REQUEST.md` (R1–R3) and `PROJECT.md § Interface Contracts`, exercising Vegetation Studio strictly through user-visible browser UI (`broadleaf.html`, `scene.html`, `ai.html`), `/api/*` HTTP endpoints, `/mcp` JSON-RPC, exported `.glb` / `.gltf` / `.zip` artifacts, and packaged `.exe` bridges.
- **Zero-Mutation Isolation Guarantee**: Every run starts an isolated `startAppServer` on ephemeral port `127.0.0.1:0` (or `Vegetation Studio.exe` with `VEG_DATA_DIR=<tempDir>`) seeded read-only from `user-presets/` and `user-textures/`. Pre-run and post-run SHA-256 checksums verify that `user-presets/`, `user-textures/`, and `release/win-unpacked/data/` remain 100% untouched.
- **Independent Multi-Engine GLB Audit**: Exported `.glb` files are validated independently of `src/` via:
  1. `scripts/e2e/verify_glb.mjs` Stage A (raw glTF 2.0 binary header, chunk bounds, finite `POSITION` `min`/`max`, embedded `PNG`/`JPEG`/`WEBP` magic bytes, semantic material names)
  2. `scripts/e2e/verify_glb.mjs` Stage B (Three.js `GLTFLoader().parseAsync` mesh/triangle/normal/Box3 verification)
  3. `scripts/e2e/verify_glb_blender.py` (optional headless Blender 4.2.0 Cycles import & hero/top render verification).
- **No Fake-Passing or Stub Tests**: Every test executes real browser/HTTP/GLB steps and asserts observable outputs. Missing R1/R2/R3 controls fail cleanly with descriptive diagnostics until implemented.

---

## 2. Feature Inventory (`N = 13`) & Tier Coverage Counts

| # | Feature | Req | Tier 1 (Feature) | Tier 2 (Boundary) | Tier 3 (Pairwise Refs) |
|---|---|---|---|---|---|
| **F0** | Baseline & Packaging Smoke | BASE | 5 | 5 | `T4-08` |
| **F2** | Shared Ecological Taxonomy & Data Preservation | R1 | 5 | 5 | `T3-08`, `T3-09`, `T3-16` |
| **F3** | Tree Studio Ecological Filtering | R1 | 6 | 5 | `T3-01`, `T3-03`, `T3-09` |
| **F4** | Scene Assembly Ecological Filtering | R1 | 6 | 5 | `T3-02`, `T3-06`, `T3-07`, `T3-08`, `T3-09`, `T3-16` |
| **F5** | AI Studio & MCP Compat + User Data Guard | R1 | 5 | 5 | `T3-10` |
| **F6** | Underwater Procedural Geometry & PBR Textures | R2 | 6 | 5 | `T3-01`, `T3-10` |
| **F7** | Underwater Schema, 10 Presets, UI, LOD & GLB | R2 | 6 | 6 | `T3-01`, `T3-02`, `T3-03`, `T3-11` |
| **F8** | Underwater Community Showcase & Lighting | R2 | 5 | 5 | `T3-02`, `T3-06`, `T3-08`, `T3-13` |
| **F9** | Climbing Vine Geometry & Host Clinging | R3 | 5 | 5 | `T3-03`, `T3-10` |
| **F10** | Monotonic `leafSparsity` & Vine Parameters | R3 | 6 | 6 | `T3-03`, `T3-04`, `T3-11` |
| **F11** | Validated `.glb`/`.gltf` Host Importer & Errors | R3 | 5 | 6 | `T3-04`, `T3-05`, `T3-12` |
| **F12** | Interactive 3D Vine Path Editing & Undo/Redo | R3 | 6 | 5 | `T3-04`, `T3-05`, `T3-07`, `T3-14` |
| **F13** | Three Vine Showcases (Tree/Rock/Wall) & GLB | R3 | 6 | 5 | `T3-04`..`T3-08`, `T3-12`, `T3-15` |
| **Total** | **`N = 13` Features + `6` Baseline (`B1`–`B6`)** | — | **72** | **68** | **16** (+ **8** Tier 4) |

### Coverage Thresholds Check
- **Baseline (`B1`–`B6`)**: `6` live checks against current `dist/` (HTTP 400/403/405/415, Tree Studio 47 presets, Preset Library drawer, `birch-meadow` 12 items / 772 grass clusters, GLB + LOD-ZIP export, AI Studio showcase).
- **Tier 1 (Feature Coverage)**: `72 >= 5 × N (65)` — **PASS**
- **Tier 2 (Boundary & Corner)**: `68 >= 5 × N (65)` — **PASS**
- **Tier 3 (Cross-Feature Pairwise)**: `16 >= N (13)` — **PASS**
- **Tier 4 (Real-World Scenarios)**: `8 >= max(5, ceil(N / 2)) (7)` — **PASS**
- **Total 4-Tier Cases**: `72 + 68 + 16 + 8 = 164` (`170` including `6` Baseline checks).

---

## 3. Test Architecture (`scripts/e2e/`)

```
scripts/e2e/
├── run_e2e.mjs               # Node ESM orchestrator: CLI, SHA-256 guard, startAppServer / --exe, async Python spawn
├── generate_fixtures.mjs     # Zero-dependency deterministic generator for 9 synthetic host fixtures
├── verify_glb.mjs            # Standalone GLB 2.0 validator (Stage A binary + Stage B Three.js GLTFLoader)
├── verify_glb_blender.py     # Optional headless Blender 4.2.0 Cycles GLB audit & render script
├── selectors.py              # Centralized opaque-box DOM selector & Pillow pixel-check adapter
├── pw_runner.py              # Python Playwright (bundled Chromium + SwiftShader WebGL2) test executor
├── TEST_INFRA.md             # This document
├── fixtures/                 # 9 deterministic synthetic fixtures (generated at runtime / on demand)
└── suites/
    ├── __init__.py
    ├── common.py             # HTTP helpers, GLB/ZIP/Blender verification wrappers, console error listeners
    ├── registry.py           # Single source of truth for all 6 baseline + 164 4-tier cases
    ├── baseline.py           # B1 - B6 baseline checks
    ├── tier1_coverage.py     # 72 Tier 1 feature coverage checks
    ├── tier2_boundary.py     # 68 Tier 2 boundary & corner checks
    ├── tier3_pairwise.py     # 16 Tier 3 cross-feature pairwise checks
    └── tier4_scenarios.py    # 8 Tier 4 end-to-end user journeys
```

### Synthetic Test Fixtures (`scripts/e2e/fixtures/`)
1. `valid-pillar-host.glb` — `0.6m × 3.0m × 0.6m` stone pillar (`Mat_Pillar_Stone`)
2. `valid-wall-host.glb` — `3.2m × 2.8m × 0.35m` wall slab (`Mat_Wall_Host`)
3. `valid-cube-embedded.gltf` — `1.0m³` glTF 2.0 with embedded `data:application/octet-stream;base64,...` buffer
4. `corrupt-truncated.glb` — 36-byte truncated GLB header claiming 4096 bytes
5. `corrupt-bad-magic.glb` — 64-byte file with `0xDEADBEEF` magic
6. `empty-zero.glb` — 0-byte empty file
7. `wrong-ext.txt` — plain text file
8. `external-uri.gltf` — glTF 2.0 referencing missing external `.bin`/`.png` URIs
9. `degenerate-empty-mesh.glb` — valid glTF 2.0 binary with 0 meshes

---

## 4. Real-World Application Scenarios (Tier 4 Summary)
- `T4-01`: Biome Environment Artist — ecological browsing across all 4 categories, saving custom underwater preset, syncing to Scene Assembly, building mixed biome diorama, exporting & auditing GLB.
- `T4-02`: Underwater Diorama Builder — loading `underwater-reef`, multi-camera verification (`iso`/`front`/`side`/`top`), adding kelp/coral/sponge items, exporting & auditing `Mat_Underwater_*` GLB.
- `T4-03`: Level Designer — importing `valid-pillar-host.glb`, entering `vine-path` 3D edit mode, sculpting control points, adjusting `leafSparsity`/`flowerDensity`, capturing 4 camera angles, exporting GLB.
- `T4-04`: Error Recovery Journey — uploading all 6 invalid host fixtures sequentially during active vine sculpting without crashing or losing scene state, then exporting valid GLB.
- `T4-05`: Architectural & Nature Showcases — loading and auditing `vine-tree`, `vine-rock`, and `vine-wall` showcases and combined GLBs (`Mat_Wall_Stone`, `Mat_Vine_*`).
- `T4-06`: Game Asset Pipeline — exporting & unzipping `LOD0~LOD3.zip` (monotonic triangle reduction) and split `glTF + 贴图 (.zip)` (valid PNGs & non-broken URIs).
- `T4-07`: User Data Preservation & Upgrade Regression — verifying all 19 user presets, 4 user scenes, and >=12 user textures remain intact with zero repo mutation.
- `T4-08`: Packaged Desktop `.exe` Smoke Workflow — launching `Vegetation Studio.exe` with isolated `VEG_DATA_DIR`, `--user-data-dir`, free bridge/CDP ports, verifying R1/R2/R3 live over CDP.

---

## 5. CLI Usage

```bash
# List all 6 baseline + 164 4-tier cases (human-readable or JSON)
node scripts/e2e/run_e2e.mjs --list
node scripts/e2e/run_e2e.mjs --list --json

# Dry-run: generate 9 fixtures, print plan, verify SHA-256 user-data guard
node scripts/e2e/run_e2e.mjs --dry-run --tier=all

# Run baseline B1-B6 against isolated dist/ server
node scripts/e2e/run_e2e.mjs --baseline

# Run specific tier(s), case IDs, or grep filter
node scripts/e2e/run_e2e.mjs --tier=1,2 --grep=F10
node scripts/e2e/run_e2e.mjs --case=T1-F0-01,B4

# Run against packaged .exe with isolated VEG_DATA_DIR + optional Blender Cycles audit
node scripts/e2e/run_e2e.mjs --exe --tier=4 --case=T4-08 --blender

# Standalone GLB validation
node scripts/e2e/verify_glb.mjs scripts/e2e/fixtures/valid-pillar-host.glb --expect-mat=Mat_Pillar_Stone
```
