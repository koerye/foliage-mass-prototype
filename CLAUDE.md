# CLAUDE.md — Vegetation Studio Mandatory Agent Rules

All agents working in this repository MUST read and strictly enforce:

1. **[`AGENTS.md`](./AGENTS.md)** — Mandatory repository rules, protected user-data boundaries, and verification commands.
2. **[`docs/growth-animation-algorithm.md`](./docs/growth-animation-algorithm.md)** — **Mandatory Dual Plant Growth Animation & `桃花岛`-Grade 3-Channel PBR Specification**.
3. **[`PROJECT_STATE.md`](./PROJECT_STATE.md)** — Current runnable architecture, core files, and verified capabilities.

## Non-Negotiable Rule: Every Tree & Crop Must Include Growth Animation
- **Every tree, shrub, flower, grass, fern, vine, underwater plant, clay plant, sketch tree, AI tree, or farm crop** generated, added, or exported in this project **MUST support and export growth animation by default** (`exportGrowthAnimation: true`):
  - **Trees / Shrubs / Vines / Underwater / Clay / Scene Plants**: 60fps Q-Bouncy Continuous Growth (`bouncy-build`, `12` Morph Targets + `Root` bone skinning; `SpineWoodBinding` + `TubeSweepBinding` + `ComponentPopBinding`).
  - **Farm Crops (`kind === 'crop'`)**: 6-Stage Botanical Phytomer + 5-Layer Q-Bouncy MG + `桃花岛`-grade 1024×1024 3-channel sculpted PBR Multi-Clip Growth (`farm-stages` + `multi-clip`, `30` shared Morph Targets + `6` named clips `01_Sprout`..`06_FullLifecycle`, locked hypocotyl `< 1.5 mm`, in-place moving-UV leaf chlorosis, analytical plush normals).
  - **Botanical Bauplan & Spatial Aesthetics (`src/tree/crop-architecture.ts`)**: All existing and new farm crops MUST use `CROP_BAUPLANS`, `resolveStylizedLeafBudget`, `planRosetteLeafMosaic`, `relaxCropSpatialLayout`, and `applyCropSpatialColorHierarchy`, and pass `auditCropSpatialQuality` in `tests/growth.test.ts` (`severeCollisionPairs === 0`, breathable `topPorosity`, 3D tier stratification, unobstructed Hero-Window fruits, physically socketed compound leaflets, and 12-vertex chiral-pinwheel rounded blossoms).
- Verify `nanCount === 0` and `restMaxResidual === 0` via `tree_growth_control({ action: 'probe' })` / `createPlantGrowthRig(group).probe(...)` and run `npx tsc --noEmit`, `npm test`, and `npm run build` before finishing any code change.
