# Architectural Climbing & Draping Ivy Vine System — Technical Breakdown Spec

> Target visual reference: `C:/Users/Administrator/.gemini/antigravity/brain/06722ed6-e76c-4758-81d2-b5cefa5eae6c/.user_uploaded/media_1796212088527_b878882b.jpg` (Genshin Impact / Mondstadt half-timbered manor facade with gable/eave draping ivy curtains and wall-hugging ascending creepers).
> Stage 2 approved concept sheets:
> - Architectural showcase target: `docs/references/vine/ivy-concept-sheet.png` (1200×896)
> - 2×2 hand-painted ivy sprig atlas source: `docs/references/vine/ivy-atlas-concept.png` (1024×1024, uniform dark forest background RGB `(33, 50, 32)` with clean gutters)

---

## 1. Visual Breakdown vs. Concrete Codebase Gaps

### 1.1 Reference Visual Signatures
Inspecting the reference facade reveals 5 core aesthetic pillars:

1. **Dual Architectural Growth Modes**:
   - **Mode A — Eave / Gable Draping Curtains (`drape`)**: A dense leafy crown hugs pitched gable bargeboards and overhanging timber eaves, cascading downward via gravity into **variable-length feathered hanging streamers** (`0.35–1.65 m`) that **frame** Gothic arched windows rather than blindly blanketing the glass.
   - **Mode B — Wall-Hugging Ascending Creepers (`climb`)**: **Bottom-heavy rising plumes** emerging from lush base bushes along cream plaster piers and dark vertical corner timbers, splitting into sinuous runners with searching side shoots and tapering gracefully at the top into airy individual ivy sprigs.
   - **Mode C — Combined Dual-Origin Facade (`both`)**: Both behaviors coexist on a single architectural bay, creating visual dialogue between hanging eave streamers above and rising corner creepers below.
2. **Multi-Lobed Ivy Sprig Morphology**:
   - Every visible foliage element is a **3-to-5 lobed English ivy / Virginia creeper multi-leaf sprig cluster** (5–10 overlapping palmate leaves along slender stems), giving jagged star-like botanical silhouettes against cream stucco and sky — **never** sparse single oval/heart leaves.
3. **3-Layer Depth Relief off the Wall**:
   - **Layer 1 (Wall-Hugging Shadow Backing, `2–5 cm`)**: Broad dense wall-pad sprig clusters nearly parallel to the plaster, shaded in deep cool forest emerald (`#254d27`–`#305e2e`) to carve rich shadow relief.
   - **Layer 2 (Sunlit Outward-Cupped Mid Sprigs & Runners, `5.5–13.5 cm`)**: Outward-tilting cupped multi-leaf sprigs in saturated ivy midtone (`#4c8733`–`#6ba63b`) anchored to subtle woody-olive runner stems (`#3d4a26`–`#6b9a38`).
   - **Layer 3 (Free-Hanging Gravity Streamers & Airy Outer Tips, `8–24 cm`)**: Slender cantilevered/hanging filaments carrying smaller sunlit yellow-green trailing tip sprigs (`#7ab842`–`#92cb54`), plus **very sparse tiny warm amber/marigold bud accents (`#e89428`–`#f7c548`)** tucked solely in the upper gable/eave crown.
4. **Stylized Genshin / Ghibli Shading**:
   - Smooth outward/skyward biased vertex normals with **non-flipped backface normals** (`keepNormal: true`) so double-sided cards have zero black geometric crease facets.
   - Crisp soft shadows cast by ivy onto cream stucco (`castShadow = true`) while avoiding harsh card-on-card self-shadow noise (`receiveShadow = false`, `userData.noReceiveShadow = true`).
5. **Matching Architectural Facade Context**:
   - Warm cream stucco plaster (`#d9d2bf`), dark walnut half-timber framing with curved knee-braces (`#594233`), terracotta pitched roof trim (`#cc6b52`), and recessed Gothic pointed-arch diamond-pane windows (`#5d80a6`–`#84a9cc`).

### 1.2 Concrete Codebase Gaps

| Area | Current Implementation | Exact Gap vs. Reference |
|---|---|---|
| **Leaf Atlas** (`src/tree/assets/vine-leaves-2x2.png`) | 4 **single isolated leaves** (2 cordate, 1 single 5-lobed lime leaf, 1 pale ovate teal leaf). | Single-leaf cards look sparse/stiff on buildings, lack multi-leaf sprig fullness, and force high card counts without lobed sprig silhouettes. |
| **Floral Accents** (`src/tree/assets/vine-flowers-2x2.png`) | Large pink 5-petal hibiscus blossoms (`flowerDensity`). | Reference uses sparse tiny warm amber/orange-gold buds integrated into upper crown foliage, not giant pink flowers. |
| **Growth Paths** (`src/tree/vine.ts:392-560`) | `generateAutoPaths` only climbs bottom-up (`yStart = 0.02..0.06H` -> `0.76..0.94H`), splits wall slabs 50/50 front/back, ignores roofs/gables, and crosses straight over openings. | Missing top-down gable/eave draping, front-facade staging, recessed window detection & arch-framing, and bottom-heavy ascending plume taper. |
| **Secondary Filaments** (`src/tree/vine.ts:765-837`) | Rigid corkscrew tendrils curling horizontally (`tendrilCurl`). | Missing gravity-driven vertical hanging streamers (with variable feathered drop lengths) and wall-hugging -> cantilevering searching shoots. |
| **Depth Stratification** (`src/tree/vine.ts:844-999`) | Single flat depth (`socket = anchor + surfN * 0.004`, 4 mm off stem), uniform mat density (`matLeaves = 4`). | Missing 3-layer wall offset relief (`2–5cm` / `5.5–13.5cm` / `8–24cm`), layer-specific quadrant selection, and depth AO vs. sunlit tip color ramp. |
| **Card Shading & Normals** (`src/tree/vine.ts:242-267`, `src/tree/assemble.ts:827-846`) | Normals blend only `0.30` toward `skyBias`; raw `MeshStandardMaterial` flips backface normals and lacks SSS/rim/cool shadow shift. | Causes harsh dark card facets at grazing angles and muddy shadows instead of luminous Genshin cel-painterly shading. |
| **Showcase Host** (`src/tree/vine-wall.ts`, `src/tree/vine-host.ts`) | Only builds a weathered gray stone masonry wall (`3.4×2.6×0.45m`, `Mat_Wall_Stone`). | Needs a half-timbered cream plaster gable + Gothic arched window + overhanging eave host while keeping `buildVineWallHost()` 100% backward compatible. |

---

## 2. Texture Atlas Specification (`vine-ivy-sprig-2x2.png`)

### 2.1 Asset & Registry Contract
- **File path**: `src/tree/assets/vine-ivy-sprig-2x2.png`
- **Resolution & Format**: `512 × 512` PNG, 8-bit RGBA, non-interlaced, sRGB (`SRGBColorSpace`), `flipY = true`.
- **Registry (`src/tree/vine-textures.ts`)**:
  - Extend `vineTextureKeys = ['vine-leaves-2x2', 'vine-flowers-2x2', 'vine-ivy-sprig-2x2'] as const`.
  - Register `'vine-ivy-sprig-2x2'` with `name: 'Vine_Ivy_Sprig_2x2'`, `fallbackRgba: [118, 176, 76, 255]`.
  - Existing `vine-leaves-2x2.png` and `vine-flowers-2x2.png` remain **untouched** for legacy styles.
  - Headless Node/Vitest fallback keeps `4×4 DataTexture` with `userData.rawRgba` so `tests/vine.test.ts` and Node GLB/glTF/FBX export tests pass automatically.

### 2.2 Exact UV ↔ Pixel Mapping (`flipY = true`)
`appendVineLeafCard` (`src/tree/vine.ts:215-218`) maps `quadrant ∈ {0, 1, 2, 3}` via:
- `colCell = quadrant % 2`, `rowCell = Math.floor(quadrant / 2) % 2`
- `u ∈ [colCell * 0.5 + 0.015, (colCell + 1) * 0.5 - 0.015]`
- `v ∈ [rowCell * 0.5 + 0.015, (rowCell + 1) * 0.5 - 0.015]`
- **`v = 0` is the attachment base/petiole (`socket`); `v = 1` is the growing/trailing tip (`along = length`).**

Because Three.js sets `tex.flipY = true`, `v = 0` maps to the **bottom** of the PNG (`py = 511`) and `v = 1` maps to the **top** (`py = 0`). Therefore, inside every `256 × 256` cell (in standard top-down PNG coordinates):
- **Stem/attachment base** sits near the **bottom-center** of the cell (`localX ≈ 128`, `localY ≈ 240`).
- **Sprig tip** extends toward the **top** of the cell (`localY ≈ 14..22`).
- **Safety gutter**: minimum `10 px` transparent margin (`alpha = 0`) around all 4 inner edges of every `256 × 256` cell (`localX, localY ∈ [10, 245]`).

| Quadrant | UV (`u, v`) | PNG Pixel Rect (`x, y`) | Role & Botanical Content | Opaque Fill | `inkAspect` (W/H) |
|---|---|---|---|---|---|
| **`Q0`** | `[0..0.5, 0..0.5]` | **Bottom-Left** `x:[0,255], y:[256,511]` | **Wide Fanned Cascade Cluster** (Layer 2 primary): 6–8 asymmetric 3–5 lobed ivy leaves fanning off a curved green runner stem, crisp painted palmate veins, sunlit outer lobes `#a6d964`, shaded overlap bases `#4d853c`. | `48–58%` | `0.92` |
| **`Q1`** | `[0.5..1, 0..0.5]` | **Bottom-Right** `x:[256,511], y:[256,511]` | **Delicate Trailing Tip Sprig** (Layer 3 hanging streamers & climb tips): S-curved slender runner bearing 5–7 alternating 3–5 lobed ivy leaves tapering sharply from medium base (`~150 px`) to 2 tiny sunlit tip leaves (`~36 px`, `#b4e272`–`#cce988`). | `32–42%` | `0.74` |
| **`Q2`** | `[0..0.5, 0.5..1]` | **Top-Left** `x:[0,255], y:[0,255]` | **Dense Wall-Pad Cluster** (Layer 1 backing & crown core): 8–10 broad overlapping 5-lobed ivy leaves forming a scalloped botanical cushion; deeper rich greens (`#4a823c`–`#84bc52`) with strong leaf-to-leaf overlap AO. | `60–70%` | `0.98` |
| **`Q3`** | `[0.5..1, 0.5..1]` | **Top-Right** `x:[256,511], y:[0,255]` | **Crown Sprig with Warm Amber Buds** (Upper gable/eave accent): 6–7 rich saturated ivy leaves (`#5c963d`–`#8ec454`) tucked with 3–5 tiny clusters of marigold-amber buds (`#e8821e` -> `#f7b234` -> `#ffe066`, `12–22 px` clusters, ~3–5% of opaque area). | `50–60%` | `0.94` |

### 2.3 Multiplicative Color Calibration & Zero-Halo EDT Dilation Rules
- **Why multiplicative calibration matters**: `assemble.ts` disables HSL texture recoloring (`uTexRecolor = 0`) for `ivy-cascade` so `Q3`'s warm amber buds are **never** recolored green and GLB/FBX exports match the live viewport 1:1.
  - Painted mid-leaf albedo around sRGB `#9ecc66`–`#b4dc76` guarantees exact reference tones after vertex-color multiplication:
    - Layer 1 VC `#3b6248` × texture `#9ecc66` ≈ `#254f20` / `#254d27` (deep cool forest emerald).
    - Layer 2 VC `#79aa70` × texture `#9ecc66` ≈ `#4c8733` (saturated ivy midtone).
    - Layer 3 VC `#c8df96` × texture `#b4dc76` ≈ `#8ec64a` (`#7ab842`–`#90c954` sunlit yellow-green tips).
    - `Q3` amber-bud sprigs use warm-neutral VC `#dce7ca -> #f5f6e0` so amber buds stay `#e89624`–`#f8ca4e` while leaves stay lush ivy green.
- **Per-Quadrant Zero-Halo EDT Dilation & Production Pipeline from Stage 2 Concept Art (Mandatory)**:
  - `texture-maker` builds `scripts/generate-ivy-sprig-atlas.mjs` (using `scripts/png-node.mjs`, zero extra npm dependencies) reading the Stage 2 approved `docs/references/vine/ivy-atlas-concept.png` (`1024×1024`, uniform dark background RGB `(33, 50, 32)`):
    1. **Clean border-seeded alpha extraction** per 512×512 source quadrant (BFS flood-fill from cell edges against background RGB `(33, 50, 32)` with soft edge feathering + morphological outline softening so dark comic contour pixels don't darken mipmaps).
    2. **Canonical UV-orientation & quadrant remapping** so EVERY runtime cell in `vine-ivy-sprig-2x2.png` has its stem/attachment base at the **bottom** (`v=0`) and growing/trailing tip at the **top** (`v=1`), centered inside `[10, 245]` (`10 px` gutter at 512×512):
       - Source **Top-Right** (arching asymmetrical 6–8 lobed sprig, stem bottom-left → tip top-right) → rotate/center upright → runtime **`Q0`** (PNG Bottom-Left, Wide Fanned Cascade / Side-Sprig Cluster).
       - Source **Bottom-Left** (delicate trailing vertical streamer tip, stem top → fine tip bottom) → **flip vertically** → runtime **`Q1`** (PNG Bottom-Right, Delicate Trailing Tip Sprig).
       - Source **Top-Left** (dense fanned 8–11 lobed cascade cluster, top-heavy → tapering down) → **flip vertically** (so broad base anchors at `v=0` and multi-lobed tips fan outward to `v=1`) → runtime **`Q2`** (PNG Top-Left, Dense Wall-Pad Backing Cluster).
       - Source **Bottom-Right** (lush crown cluster with tiny warm golden-amber buds & berries) → **flip vertically** (base at `v=0`, sunlit crown leaves & amber buds at `v=1`) → runtime **`Q3`** (PNG Top-Right, Crown Sprig with Warm Amber Buds).
    3. **Albedo Lift & Calibration**: Gently lift leaf green luminance into the `#86bf52`–`#c2e47e` multiplicative sweet spot (preserving rich hue contrast and keeping `Q3`'s warm amber/gold pixels untouched in saturation/hue!).
    4. **High-quality premultiplied downsample (`1024→512`)** followed by **unpremultiplication + exact per-quadrant 2D Euclidean Distance Transform (EDT)** independently on each `256 × 256` cell so every pixel with `alpha < 255` inherits the exact RGB of its nearest opaque (`alpha >= 220`) pixel **within the same quadrant** — zero cross-quadrant color bleed, zero black `(0,0,0)` or white `(255,255,255)` transparent halo pixels!
    5. Script prints verification metrics (per-quadrant opaque coverage, `10 px` gutter alpha === 0 check, zero black/white halo pixels), and `texture-maker` inspects `src/tree/assets/vine-ivy-sprig-2x2.png` via `read_file`.

---

## 3. TypeScript Data Model & Presets (`src/tree/spec.ts`)

### 3.1 Exact Type Additions (100% Backward Compatible)
```ts
export const vineStyles = ['lush-ivy', 'mixed-creeper', 'sparse-tendril', 'ivy-cascade'] as const
export type VineStyle = typeof vineStyles[number]

export const vineGrowthModes = ['climb', 'drape', 'both'] as const
export type VineGrowthMode = typeof vineGrowthModes[number]

export const vineHostPresetKinds = ['none', 'pillar', 'tree', 'rock', 'wall', 'timber-facade', 'custom-glb'] as const
export type VineHostPresetKind = typeof vineHostPresetKinds[number]

export interface VinePathSpec {
  id: number
  controlPoints: XYZ[]
  radiusScale?: number
  autoGenerated?: boolean
  /** Optional architectural strand role ('climb' | 'drape'); omitted on legacy paths for exact round-trip parity. */
  role?: 'climb' | 'drape'
}
```

Add 5 fields to `VineSpec` (and populate defaults in `defaultVine` + clamp/validate in `parseTreeSpec`):

```ts
export interface VineSpec {
  // ... all existing 27 fields unchanged ...
  growthMode: VineGrowthMode  // default: 'climb'
  drapeLength: number         // 0..1 hanging streamer drop intensity, default: 0.72
  layerDepth: number          // 0..1.5 3-layer wall relief thickness multiplier, default: 0.72
  crownAccent: number         // 0..1 sparse warm amber bud ratio in upper crown, default: 0.22
  avoidOpenings: boolean      // true = detect recessed windows/openings & frame edges, default: true
}
```

**Backward-compatibility invariants (MUST preserve for existing tests)**:
- `parseTreeSpec` MUST keep `rawVine.strandCount` clamped to **`1..6`** (`tests/vine.test.ts:262` asserts `strandCount: 99` clamps to `6`).
- `parseTreeSpec` validates `growthMode` against `vineGrowthModes`, clamps `drapeLength ∈ [0, 1]`, `layerDepth ∈ [0, 1.5]`, `crownAccent ∈ [0, 1]`, coerces `avoidOpenings` boolean (default `true`), and preserves optional `path.role` (`'climb' | 'drape'`) only when explicitly valid.
- `cloneVinePaths` in `src/tree/vine-path-edit.ts` preserves `...(p.role ? { role: p.role } : {})`.

### 3.2 New Built-In Presets (60 → 63 Total, 3 → 6 Vine Presets)

Register in `src/tree/spec.ts` (`presets`) AND `src/ecology.ts` (`presetEcoCategoryMap` → `'vine'`):

| Preset ID | Display Name | `growthMode` | `hostKind` | Key Parameters |
|---|---|---|---|---|
| `vine-architectural-ivy` | `常春藤 · 欧式山墙垂藤` | `'both'` | `'timber-facade'` | `style: 'ivy-cascade'`, `strandCount: 4`, `stemRadius: 0.018`, `tipTaper: 0.20`, `wrapTightness: 0.90`, `tendrilCount: 16`, `drapeLength: 0.78`, `layerDepth: 0.75`, `crownAccent: 0.28`, `avoidOpenings: true`, `leafSparsity: 0.06`, `leafSize: 0.26`, `clumpiness: 0.76`, `leafScaleEndRatio: 0.54`, `flowerDensity: 0`, `stemColorBase: '#3d4a26'`, `stemColorTip: '#6b9a38'`, `leafTintInner: '#3b6446'`, `leafTintOuter: '#cee298'`, `alphaCutoff: 0.36` |
| `vine-gable-drape` | `常春藤 · 檐下垂瀑` | `'drape'` | `'timber-facade'` | Same palette; `strandCount: 4`, `tendrilCount: 18`, `drapeLength: 0.85`, `layerDepth: 0.78`, `crownAccent: 0.32`, `leafSparsity: 0.05`, `leafSize: 0.27`, `leafScaleEndRatio: 0.50`, `flowerDensity: 0` |
| `vine-wall-creeper` | `常春藤 · 攀墙爬藤` | `'climb'` | `'timber-facade'` | Same palette; `strandCount: 4`, `tendrilCount: 12`, `drapeLength: 0.35`, `layerDepth: 0.70`, `crownAccent: 0.12`, `leafSparsity: 0.08`, `leafSize: 0.25`, `leafScaleEndRatio: 0.48`, `flowerDensity: 0` |

All 3 presets configure `shading: { translucency: 0.48, rimLight: 0.36, shadowShift: 0.44, topWarmth: 0.46, softSelfShadow: true, petals: 0 }`.

---

## 4. Architectural Ivy Geometry & Growth Algorithm (`src/tree/vine.ts`)

All legacy styles (`lush-ivy`, `mixed-creeper`, `sparse-tendril`) retain their exact existing code paths. When `v.style === 'ivy-cascade'`, `buildVine()` executes the architectural ivy pipeline:

### 4.1 Pure-Geometry Architectural Host Analyzer (`analyzeArchitecturalHost`)
Works identically on `timber-facade`, `wall`, `pillar`, `tree`, `rock`, and arbitrary user-imported `.glb` buildings using only `HostMeshIndex`:
1. **Facade Orientation**: If `hostSize.x >= hostSize.z * 1.45` (or `hostSize.z >= hostSize.x * 1.45`), classify as architectural facade with `latAxis` = long horizontal axis and `outAxis` = front outward normal (`+Z` when X-wide, `+X` when Z-wide).
2. **Reference Wall Plane (`frontPlaneOut`)**: Cast a `7 × 5` inward ray grid across the mid-wall (`lat ∈ [-0.82*halfW, 0.82*halfW]`, `y ∈ [minY + 0.18H, minY + 0.65H]`) and take the 65th-percentile frontmost hit coordinate along `outAxis`. This locks onto the main plaster surface while ignoring recessed windows and proud beams.
3. **Top Roofline / Gable Profile (`sampleTopProfile(lat)`)**: At 17 samples across `[-0.92*halfW, +0.92*halfW]`, step downward from `bounds.max.y - 0.04` in `0.08 m` increments with inward rays to capture `topY(lat)` and `frontOut(lat)`.
   - Automatically detects a **pitched gable** when `topY(0) - min(topY(±0.85*halfW)) > 0.35 m` vs. a **flat eave/coping wall**.
4. **Recessed Opening / Window Detection (`isRecessedOpening(lat, y)`)**:
   - Cast an inward ray from `frontPlaneOut + 0.75` along `-outAxis`.
   - Classified as recessed opening iff `!hit || (hit.point.dot(outAxis) < frontPlaneOut - 0.055)`.
   - Estimates central opening horizontal span `[openMinLat, openMaxLat]` and top arch `openTopY` in `y ∈ [0.22H, 0.72H]` so draping streamers and climbers frame the opening smoothly.

### 4.2 Dual-Origin Auto-Path Generation (`generateArchitecturalIvyPaths`)
- **Role Allocation** across `count ∈ [1, 6]`:
  - `growthMode === 'drape'`: all `count` strands get `role: 'drape'`.
  - `growthMode === 'climb'`: all `count` strands get `role: 'climb'`.
  - `growthMode === 'both'`: `drapeCount = Math.max(1, Math.ceil(count * 0.5))`, `climbCount = count - drapeCount` (e.g., for `count = 4`: 2 `drape` + 2 `climb`; `count = 5`: 3 `drape` + 2 `climb`).
- **`role === 'drape'` Strands (Top-Down Gable / Eave Curtains on Front Face)**:
  - **Pitched Gable**:
    - Strand 0: Starts near gable apex (`lat ≈ -0.06*halfW, y ≈ topY - 0.08`), hugs the left gable bargeboard down to `lat ≈ -0.68*halfW`, then turns downward framing the left window pier (`y` descending to `eaveY - (0.38 + 0.55 * drapeLength) * eaveH`).
    - Strand 1: Right-side mirror along right gable slope -> right window pier.
    - Strand 2: High crown valance hugging tightly across the gable apex (`lat: -0.44*halfW -> 0 -> +0.44*halfW`, arching `0.12–0.28 m` below the pitched fascia) for lush upper density.
    - Strand 3+: Outer eave corner drops hugging `lat ≈ ±0.84*halfW`.
  - **Flat Wall**: Strands start along the top coping overhang (`y ≈ maxY - 0.06`), traverse horizontally `0.5–1.1 m`, and cascade downward on `+outAxis` face.
  - **Non-Facade Hosts (`pillar`, `tree`, `rock`, `none`)**: Strands originate near `y ≈ 0.85..0.96H` and drape/spiral downward to `0.18..0.48H`.
- **`role === 'climb'` Strands (Bottom-Up Wall-Hugging Creepers on Front Face)**:
  - Start near ground (`yStart = minY + 0.02..0.05`) at left/right piers & timber corners (avoiding the center window column when an opening is detected).
  - Climb sinuously upward to `yEnd ∈ [0.54, 0.86] * localEaveY` with lateral repulsion steering away from `isRecessedOpening(lat, y)` when `avoidOpenings === true`, converging into airy searching leader tips.

### 4.3 Gravity Streamers & Searching Side Shoots
In `ivy-cascade`, secondary filaments (`tendrilCount`) become **architectural ivy sub-runners**:
- **On `role === 'drape'` strands — Hanging Gravity Streamers**:
  - Spawned along the upper crown/eave arc (`t ∈ [0.06, 0.78]`) of draping strands.
  - Multi-harmonic drop length rhythm (`hero` long streamers `0.85–1.55 m` alternating with `mid` `0.50–0.85 m` and `short` valance wisps `0.22–0.45 m`, scaled by `drapeLength`).
  - **Window-Arch Framing**: When `avoidOpenings` detects a recessed opening directly beneath a streamer:
    - Center core of window (`|lat - openCenter| < openHalfW * 0.62`): cap drop so streamer forms a feathered eyebrow valance (`0.16–0.38 m` past arch top) without blocking the glass.
    - Window flanks (`0.62..1.35 * openHalfW`): boost drop `1.15–1.35×` so dramatic feathered streamers frame both sides of the Gothic window!
  - **3D Relief Curve**: Launches at Layer 1/2 (`+0.03–0.05 m`), cantilevers gently outward (`+surfN * (0.06 + 0.14 * layerDepth)` = `8–20 cm` relief off wall), hangs along `-UP` with organic lateral sine sway (`±0.03–0.07 m`), tapering radius `0.006 m -> 0.0022 m`.
- **On `role === 'climb'` strands — Bottom-Heavy Plume Runners & Searching Shoots**:
  - `60%` of shoots launch from the lower `45%` of the climber (`y` near ground base bushes), `40%` from upper sections angling `+30°..+65°` off vertical.
  - First `55%` hugs the wall (`avoidOpenings` steered); final `45%` cantilevers outward (`6–16 cm` relief) into delicate searching tips.

### 4.4 3-Layer Depth Stratification, Outward Normals & Monotonic Sparsity
All sprig cards enter the **same pre-ranked deterministic candidate pool** (`leafCandidates`, sorted strictly descending by `priorityScore`, then `tieOrder`) BEFORE applying `leafSparsity` and `opt.cardReduction` — guaranteeing **100% strict monotonicity** of `leafSparsity ∈ [0..1]`!

Let `D = clamp(v.layerDepth, 0.15, 1.5)` and `heightNorm = clamp((y - minY) / hSpan, 0, 1)`:

1. **Layer 1 — Deep Wall-Hugging Backing Pads (`offset = (0.020..0.050) * D` m)**:
   - Quadrants: `65% Q2`, `35% Q0`.
   - Orientation: `78%` flow tangent (downward on drape, upward on climb) + `22% surfN`, mild `cup = 0.12`, low roll variance `±0.28 rad`.
   - Scale: `1.12–1.30 × leafSize × taperScale`.
   - Vertex color: Deep cool emerald wall-AO tint (`leafTintInner` darkened `0.62–0.76`, shifted subtly cool cyan-green -> renders `#254d27`–`#305e2e`).
   - Priority: `0.66–0.90` (strong backing retention).
2. **Layer 2 — Mid Sunlit Outward-Cupped Sprigs (`offset = (0.055..0.135) * D` m)**:
   - Quadrants: If `heightNorm > 0.62` (or upper gable crown) and `random() < v.crownAccent * 0.48`, select **`Q3` (amber-bud crown sprig)**; else `65% Q0`, `20% Q2`, `15% Q1`.
   - Orientation: `45% surfN` + `45%` cascade/climb flow + `10%` outward fan, `arch = 0.24`, `droop = 0.28`, `cup = 0.20`.
   - Scale: `0.92–1.12 × leafSize × taperScale`.
   - Vertex color:
     - Standard ivy sprigs: `leafTintInner -> leafTintOuter` lerp weighted by outward relief & vertical height -> renders `#4c8733`–`#6ba63b`.
     - **`Q3` amber-bud sprigs**: Bright warm-neutral VC (`#dce7ca` base -> `#f5f6e0` tip) so the painted warm amber buds pop cleanly (`#e89624`–`#f8ca4e`)!
   - Priority: `0.40–0.86`.
3. **Layer 3 — Hanging Streamer & Outer Silhouette Tips (`offset = (0.080..0.240) * D` m)**:
   - Quadrants: `78% Q1` (tapered trailing tip sprig), `22% Q0`.
   - Orientation: Aligned with hanging gravity streamer tangent (`drape`) or outward/upward searching shoot (`climb`), `arch = 0.28`, `droop = 0.36`, `cup = 0.16`.
   - Scale: `0.52–0.86 × leafSize × streamerTaper` (tapering smoothly along streamer `sf: 0 -> 1` or climber top `f: 0.65 -> 1.0`).
   - Vertex color: Sunlit yellow-green tip highlight (`leafTintOuter` boosted `1.04–1.14` -> renders `#7ab842`–`#92cb54`).
   - Priority: Terminal tip cards receive `0.80–0.98` (preserving feathered silhouettes even at high `leafSparsity`), inner streamer fill cards receive `0.15–0.62`.
4. **Outward-Spherized Stylized Normals**:
   - Extend `appendVineLeafCard` with optional `normalSmooth = 0.30` (legacy stays `0.30`, `ivy-cascade` passes `0.82`).
   - Compute `clusterOut = normalize(surfN * 0.74 + UP * 0.52 + lateralOut * 0.22)` and blend `nL.lerp(clusterOut, normalSmooth).normalize()`.
   - Eliminates harsh per-card facet lighting jumps while retaining soft painterly leaf cupping.

### 4.5 Material, LOD0–3 & Export Integration (`src/tree/assemble.ts`)
- In `buildTree`, `remeshForOptimize`, and `buildLodClone`:
  - Helper `createVineLeafMaterial(vSpec, sh)`:
    - If `vSpec.style === 'ivy-cascade'`: calls `makeLeafMaterial(getVineTexture('vine-ivy-sprig-2x2'), vSpec.alphaCutoff, 0.85, 0, { materialName: 'Mat_Vine_Leaves', translucency: Math.max(0.38, sh.translucency), rimLight: Math.max(0.28, sh.rimLight), shadowShift: Math.max(0.42, sh.shadowShift), topWarmth: Math.max(0.42, sh.topWarmth), shadowFrom: vSpec.leafTintInner, keepNormal: true, roughness: 0.72, paintedLight: 0.16, emissiveFloor: 0.08 })`, then **immediately sets `mat.userData.leafUniforms.uTexRecolor.value = 0`**.
    - Else: creates the existing `MeshStandardMaterial` using `getVineTexture('vine-leaves-2x2')` unchanged.
  - `remeshForOptimize` & `buildLodClone` invalidate / rebuild cleanly when `(nextV.style === 'ivy-cascade') !== (curV.style === 'ivy-cascade')`.
  - Geometry stays strictly standard (`position`, `normal`, `uv`, `color`, `index`; zero `aCenter`, `aCorner`, `COLOR_1`, `_LEAFCENTER`).
  - `Mat_Vine_Stem`, `Mat_Vine_Leaves`, `Mat_Vine_Flowers` pass through `exportGlb`, `exportSplitGltfBundle`, and `exportFbx` with zero modifications needed in `src/export-glb.ts` or `src/export-fbx.ts`.
  - **LOD0–3 Triangle Budget (`vine-architectural-ivy`)**: LOD0 ~`4,000–5,600` tris (`2×2` curved sprig cards) → LOD1 ~`2,600` tris → LOD2 (`flatCards=true`) ~`1,000` tris → LOD3 ~`550` tris.

---

## 5. Stylized Half-Timbered Architectural Facade Host (`src/tree/vine-wall.ts`)

### 5.1 Backward Compatibility Guarantee
- `buildVineWallHost(options?: WallHostOptions)` MUST keep its **exact** default weathered masonry wall (`3.4 × 2.6 × 0.45 m`, neutral `VineWall*` names, single `Mat_Wall_Stone`) so all assertions in `tests/vine.test.ts:572-611` and `tests/assembly.test.ts:955` remain 100% green.
- Add a new sibling export in `src/tree/vine-wall.ts`:
  ```ts
  export interface TimberFacadeHostOptions {
    width?: number      // default 3.8 m (clamped 2.4..6.4)
    height?: number     // default 3.9 m total gable peak height (clamped 2.6..6.0)
    thickness?: number  // default 0.50 m (clamped 0.30..1.2)
    seed?: number       // default 5110
    lodDrop?: number    // 0..1
  }
  export function buildTimberFacadeHost(options?: TimberFacadeHostOptions): BuiltWallHost
  ```

### 5.2 Architectural Anatomy & Materials
All meshes are watertight bevelled geometry, grounded to exact `minY = 0` and centered XZ, tagged with `userData = { isWallHost: true, role: 'wall-host', kind: 'wall-host' }`, and named `VineFacade*` (avoiding `VineWall*` and `/stone|rock|pebble|ground/i` so `export-glb.ts` preserves every distinct `Mat_Facade_*` material slot and never strips them under `excludeDecorations: true`):

1. **`VineFacadePlaster` (`Mat_Facade_Plaster`, `roughness: 0.90`, `vertexColors: true`)**:
   - Stepped warm stone base plinth (`y ∈ [0.00, 0.34]`, `#928b7e` with subtle ground AO).
   - Main cream stucco wall (`y ∈ [0.34, 2.65]`, front face at `z = +0.22`) constructed cleanly **around** the Gothic arched window bay (left pier, right pier, lower sill spandrel, arched upper spandrel) + pitched triangular gable wall (`y ∈ [2.65, 3.82]`) with recessed attic archlet (`y ∈ [2.86, 3.28]`).
   - Painterly vertex-colored warm stucco (`#dbd4c2` sunlit mid, `#c4bba6` variation, `#979b8e` cool under-eave shadow band).
2. **`VineFacadeTimber` (`Mat_Facade_Timber`, `roughness: 0.82`, `vertexColors: true`)**:
   - Dark Mondstadt walnut beams (`#594233` base, `#6e533f` sunlit bevel highlights, `#38281e` underside shadow) proud `+0.055 m` off plaster:
     - Left/right vertical corner posts (`x = ±1.76`, `y ∈ [0.34, 2.65]`), sill beam (`y = 0.36`), heavy eave tie-beam (`y = 2.58`), upper gable king-post & collar beam.
     - **Curved Mondstadt knee-braces** (segmented bevelled arcs) connecting corner posts into the horizontal eave tie-beam.
     - **Pitched overhanging gable bargeboards / rafters** (`33°` pitch from `(±2.06, 2.48)` to apex `(0, 3.88)`, projecting `+0.24 m` forward in `+Z`) creating the crisp shadow eave that draping ivy crowns hug.
     - Proud pointed-arch window casing (`z = +0.245`), projecting window sill (`y = 0.94`, `z = +0.28`), internal diamond-lattice window mullions (`z = +0.135`), and attic archlet frame.
3. **`VineFacadeRoof` (`Mat_Facade_Roof`, `roughness: 0.84`, `vertexColors: true`)**:
   - Twin pitched terracotta roof slopes (`#cc6b52`–`#dc8066`) resting on the gable bargeboards with stepped shingle courses and projecting ridge cap (`z` overhang `+0.28 m`), dark warm under-soffit.
4. **`VineFacadeWindow` (`Mat_Facade_Window`, `roughness: 0.28`, `metalness: 0.12`, `vertexColors: true`)**:
   - Gothic pointed-arch glass pane recessed **`0.11 m` behind the plaster surface (`z = +0.11`)** (plus recessed attic glass at `z = +0.12`) so `vine.ts`'s depth-discontinuity detector (`< frontPlaneOut - 0.055`) automatically detects and frames BOTH windows!
   - Stylized cool Mondstadt sky-reflection gradient (`#54779c` lower pane -> `#89afd4` upper arch).

### 5.3 Host Wiring, UI & Scene Assembly Showcase
- **`src/tree/vine-host.ts`**: Add `if (hostKind === 'timber-facade')` branch returning `buildTimberFacadeHost({ seed })` + `buildHostMeshIndexFromObject(facade.group, new Matrix4(), { roleFilter: 'all' })`.
- **`src/studio/panel.ts`**:
  - Add `['ivy-cascade', '建筑常春藤 · 垂瀑/攀墙（多叶枝簇）']` to `vine.style`.
  - Add `['timber-facade', '欧式半木构山墙（拱窗/屋檐）']` to `vine.hostKind`.
  - Add 5 architectural controls (shown when `s.vine?.style === 'ivy-cascade'`):
    - `vine.growthMode` select (`both` / `drape` / `climb`)
    - `vine.drapeLength` range (`0..1`, step `0.01`, `'垂帘长度'`)
    - `vine.layerDepth` range (`0..1.5`, step `0.01`, `'三层立体厚度'`)
    - `vine.crownAccent` range (`0..1`, step `0.01`, `'檐顶暖橙芽点'`)
    - `vine.avoidOpenings` checkbox (`'绕开窗洞（框饰拱窗）'`)
- **`src/studio/main.ts`**:
  - Update vine preset optgroup label `'藤蔓植物 · 6 套高精库'`.
  - Add `'timber-facade': '欧式半木构山墙'` to `vineHostKindLabels`.
  - Reset auto-generated `paths: []` when `path === 'vine.style' || path === 'vine.growthMode'` (matching `vine.hostKind` at lines 859–864).
- **`src/assembly/spec.ts` & `src/assembly/builder.ts`**:
  - Add `export type WallHostStyle = 'masonry' | 'timber-facade'` and optional `style?: WallHostStyle` to `WallHostSpec` (`parseWallHostSpec` preserves `'timber-facade'`, omits on `'masonry'` so existing `defaultWallHostSpec()` stays byte-identical).
  - `builder.ts` dispatches `wallSpec.style === 'timber-facade' ? buildTimberFacadeHost(wallSpec) : buildVineWallHost(wallSpec)`.
- **`src/assembly/showcases.ts` & `src/assembly/main.ts`**:
  - Add curated templates: `curated-vine-architectural-ivy`, `curated-vine-gable-drape`, `curated-vine-timber-facade`.
  - Add 6th built-in showcase **`vine-manor-facade`** (`buildVineManorFacadeCase()`, `蒙德木构爬藤庄园`, `backdrop: 'ghibli'`, `lighting: 'ghibli'`):
    - `timber-facade` wall host (`3.8 × 3.9 × 0.50 m`)
    - Attached `vine-gable-drape` (draping from gable apex & framing Gothic window) + attached `vine-wall-creeper` (rising from lower corners)
    - Base flanking `makeDioramaShrubSpec('ghibli-lime')`, meadow grass tufts, and low warm wildflowers along the stone plinth.
  - Add `id === 'timber-facade'` quick-spawn branch in `src/assembly/main.ts`.

---

## 6. Stage 3 Worker File Ownership (Strict Zero-Overlap Matrix)

All 3 workers can implement in parallel with **zero file conflicts** because every cross-file interface is frozen in Sections 2–5 above:

| Worker | Exclusively Owned Files (Write Scope) | Key Deliverables & Verification |
|---|---|---|
| **`texture-maker`** | • `scripts/generate-ivy-sprig-atlas.mjs` *(new)*<br>• `src/tree/assets/vine-ivy-sprig-2x2.png` *(new)*<br>• `src/tree/vine-textures.ts` | Author reproducible `2048→512` 2×2 multi-leaf 3–5 lobed ivy sprig atlas with exact `Q0..Q3` layout, `v=0` base at cell bottom, `10px` inner gutters, calibrated multiplicative greens + `Q3` warm amber buds, and per-quadrant Zero-Halo EDT RGB dilation. Visually inspect final PNG via `read_file`. |
| **`vine-engine`** | • `src/tree/spec.ts`<br>• `src/tree/vine-path-edit.ts`<br>• `src/tree/vine.ts`<br>• `src/tree/assemble.ts`<br>• `src/ecology.ts`<br>• `tests/vine.test.ts`<br>• `tests/ecology.test.ts` | Add `ivy-cascade` style, `growthMode` (`climb`/`drape`/`both`), 3 new presets, host architectural analyzer (gable/eave & recessed window detection), dual-origin paths, gravity streamers, 3-layer depth stratification, outward-spherized normals, `makeLeafMaterial` (`keepNormal: true`, `uTexRecolor = 0`), and unit tests (monotonic `leafSparsity`, LOD0–3, GLB/split-glTF/FBX parity, updated `63` preset / `6` vine ecology counts). |
| **`facade-ui`** | • `src/tree/vine-wall.ts`<br>• `src/tree/vine-host.ts`<br>• `src/studio/panel.ts`<br>• `src/studio/main.ts`<br>• `src/assembly/spec.ts`<br>• `src/assembly/builder.ts`<br>• `src/assembly/showcases.ts`<br>• `src/assembly/main.ts`<br>• `tests/assembly.test.ts` | Build `buildTimberFacadeHost()` (plaster gable, walnut half-timbers & knee-braces, overhanging terracotta roof, recessed Gothic arched window) while keeping `buildVineWallHost()` untouched; wire `'timber-facade'` preview host, Tree Studio vine controls, Scene Assembly `WallHostStyle`, `vine-manor-facade` 6th showcase case, and update `tests/assembly.test.ts` (`builtInAssemblyCases` length `6` + `vine-manor-facade` build & GLB export test). |

### Integration Verification Gate (Post-Stage 3)
1. `npx tsc --noEmit` — zero type errors across all 3 worker slices.
2. `npx vitest run tests/vine.test.ts tests/ecology.test.ts tests/assembly.test.ts tests/presets.test.ts` — 100% pass.
3. Visual verification in live Studio (Tree Studio on `vine-architectural-ivy`, `vine-gable-drape`, `vine-wall-creeper` + Scene Assembly on `vine-manor-facade`) confirming multi-lobed ivy sprigs, 3-layer wall relief, Gothic window arch-framing, warm amber crown buds, zero black card facets, and zero alpha edge halos.
