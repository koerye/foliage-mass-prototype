export type ClayCategory = 'tree' | 'shrub' | 'plant' | 'prop' | 'diorama'

export const CLAY_PHASE1_ARCHETYPES = [
  'clay-pine',
  'clay-oak',
  'clay-spreading',
  'clay-floor-vignette',
  'clay-stump',
  'clay-blossom-bush',
  'clay-grass-sprig',
  'clay-pebbles',
] as const

export const CLAY_PHASE2_ARCHETYPES = [
  'clay-forest-diorama',
  'clay-linden',
  'clay-birch',
  'clay-cypress',
  'clay-autumn-tree',
  'clay-round-bush',
  'clay-yellow-bush',
  'clay-moss-mound',
  'clay-rosette',
  'clay-cattails',
  'clay-fern',
  'clay-sprout',
  'clay-log',
  'clay-log-pile',
  'clay-mushrooms',
] as const

export const CLAY_ARCHETYPES = [
  ...CLAY_PHASE1_ARCHETYPES,
  ...CLAY_PHASE2_ARCHETYPES,
] as const

export type ClayArchetype = (typeof CLAY_ARCHETYPES)[number]

export type ClaySubdivision = 'low' | 'medium' | 'high'

export type ClaySpecMode = 'parametric' | 'blueprint'
export type ClayBarkType = 'auto' | 'carved' | 'birch' | 'smooth'
export type ClayCrownMode = 'auto' | 'fused' | 'clustered' | 'conifer' | 'cypress' | 'bare'

export const CLAY_PRIMITIVE_TYPES = [
  'trunk',
  'branch',
  'sdfHull',
  'coniferTier',
  'cypressBody',
  'leafCluster',
  'flowerScatter',
  'log',
  'pebble',
  'mushroom',
] as const

export type ClayPrimitiveType = (typeof CLAY_PRIMITIVE_TYPES)[number]

export type ClayMaterialSlot =
  | 'foliage'
  | 'bark'
  | 'birchBark'
  | 'smoothBark'
  | 'cutWood'
  | 'stone'
  | 'flower'
  | 'berry'
  | 'mushroomCap'
  | 'mushroomStalk'
  | 'cattail'

/** Locked matte-clay palette calibrated from the user reference sheet & Tripo 2.0 V3 scan. */
export const CLAY_PALETTE = {
  foliageTop: '#90c73d',
  foliageMid: '#5a9629',
  foliageDeep: '#2c581c',
  oakTop: '#829c08',
  oakMid: '#6e8703',
  oakDeep: '#456500',
  pineTop: '#5c8426',
  pineMid: '#4c7021',
  pineDeep: '#354a1c',
  spreadingTop: '#7f990a',
  spreadingMid: '#6b8504',
  spreadingDeep: '#4e6800',
  birchTop: '#8ca914',
  birchMid: '#708e0c',
  birchDeep: '#456404',
  bark: '#84542a',
  treeBark: '#8c5a24',
  pineBark: '#8f5d27',
  spreadingBark: '#905f28',
  barkGroove: '#5c3612',
  cutWood: '#e6bc85',
  cutWoodRing: '#b7834c',
  stone: '#8f9296',
  stoneShade: '#5d6166',
  flowerWhite: '#f7f5ee',
  flowerCore: '#f2c230',
  autumnTop: '#f2b830',
  autumnMid: '#d98a1e',
  autumnDeep: '#8f4c12',
  birchBark: '#eee7d9',
  birchMark: '#3c3229',
  cypressTop: '#4e8a33',
  cypressMid: '#376c26',
  cypressDeep: '#1f4416',
  mushroomCap: '#bc6934',
  mushroomStalk: '#ede4d2',
  cattail: '#6c4024',
  yellowFlower: '#f6d23b',
  yellowFlowerCore: '#d9861c',
  berryRed: '#d94b3d',
  sakuraPink: '#f4b8c8',
} as const

export interface ClayPineParams {
  /** Number of overlapping conifer bough whorl tiers (3..8) */
  tiers: number
  /** Number of outward-sweeping boughs/lobes per whorl (5..12) */
  lobes: number
  /** Gentle tip droop of conifer boughs (0..1) */
  droop: number
  /** Overall conical silhouette taper ratio (0.35..1.0) */
  taper: number
  /** Cushion thickness & softness of each conifer bough pad (0.25..1.0) */
  lobePlumpness: number
  /** Outward horizontal sweep/flare of conifer whorl boughs (0.3..1.0) */
  boughFlare: number
  /** Clean vertical shadow gap spacing between whorl tiers (0.2..0.8) */
  tierGap: number
}

export interface ClayCanopyParams {
  /** Primary sculpted foliage cushion/cluster count (3..28) */
  puffCount: number
  /** Optional tuck-in accent sub-lobes for shrubs/bushes (0..14) */
  accentBeads: number
  /** Soft sculpted organic surface undulation / thumb-dimple strength (0..1) */
  dimpleStrength: number
  /** Horizontal canopy breadth multiplier (0.5..1.6) */
  spread: number
  /** Vertical canopy crown height multiplier (0.45..1.6) */
  height: number
  /** Vertical flatness ratio of sculpted clay foliage pads (0.45..1.0; lower = flatter layered pads) */
  padFlatness: number
  /** Soft macro-scalloped silhouette lobing along foliage pads (0..1) */
  lobeSoftness: number
  /** Smooth-union SDF valley fillet blend ratio relative to tree height (0.02..0.14, default 0.06) */
  fusionSmoothness: number
}

export interface ClayTrunkParams {
  /** Trunk/stump height in meters (0.25..3.0) */
  height: number
  /** Base body radius before root flare (0.08..1.2) */
  radius: number
  /** Number of sweeping buttress roots (4..7) */
  rootCount: number
  /** Outward flare extension of buttress roots (0..1.4) */
  rootSpread: number
  /** Soft vertical hand-carved bark flute depth (0..1) */
  fluteDepth: number
  /** Normalized trunk height where primary scaffold boughs fork (0.35..0.75) */
  forkHeight: number
  /** Gentle organic trunk curvature / lean (0..0.35) */
  lean: number
}

export interface ClayBranchParams {
  /** Hierarchical branching depth: 1 = primary scaffolds, 2 = primary + secondary sub-branches (1..2) */
  levels: number
  /** Number of primary scaffold boughs emerging from trunk (3..7) */
  count: number
  /** Outward horizontal reach / divergence angle of primary boughs (0.35..1.0) */
  spread: number
  /** Graceful curved arching of scaffold boughs (0..1) */
  arch: number
  /** Child-to-parent limb radius taper ratio (0.45..0.82) */
  taper: number
}

export interface ClayFoliageParams {
  /** 3D solid cushion thickness for grass blades & sprig leaves (0.2..1.0) */
  leafThickness: number
  /** Number of arched 3D grass blades (4..32) */
  bladeCount: number
  /** Number of arched opposite-leaf 3D sprigs (0..5) */
  sprigCount: number
}

export interface ClayFlowerParams {
  /** Surface flower coverage density (0..1) */
  density: number
  /** Flower scale multiplier (0.5..1.6) */
  size: number
  /** Petal count per 3D flower (4..7) */
  petalCount: number
}

export interface ClayStumpParams {
  /** Number of crisp concentric growth rings on the top cut-wood disc (2..10) */
  rings: number
  /** Outer bark bevel lip thickness ratio (0.06..0.24) */
  topBevel: number
}

export interface ClayPebbleParams {
  /** Number of smooth rounded boulders/pebbles (1..7) */
  count: number
  /** Vertical flattening ratio for grounded river stones (0.35..0.95) */
  flatness: number
}

export interface ClayMaterialParams {
  /** Matte soft-clay roughness (0.76..0.94, default 0.84 — zero plastic glare) */
  roughness: number
  /** Analytical pairwise inter-lobe & overhang crevice AO intensity (0..1) */
  aoStrength: number
  /** Subtle tactile polymer-clay micro-grain normal strength (0..1) */
  microGrain: number
  /** Geometry smoothness tier */
  subdivision: ClaySubdivision
}

/** Real-time QEM edge-collapse decimation & LOD budget configuration for Clay Studio. */
export interface ClayOptimizeSpec {
  /** Decimation strength [0..0.90]: 0 = high detail, 0.42 = game, 0.68 = mobile, 0.85 = distant */
  level: number
  /** Target triangle budget for one-click auto-solver (100..100000) */
  targetTriangles: number
  /** Protect UV seams from texture drift during QEM collapse (default true) */
  preserveSeams: boolean
  /** 0 = smooth welded clay normals; 0..1 blends toward crisp low-poly clay facets */
  facetStyle: number
}

export interface ClayColorParams {
  /** Sunlit top foliage / highlight hue (default #90c73d) */
  primary: string
  /** Rich midtone foliage hue (default #5a9629) */
  secondary: string
  /** Deep underside & crevice shadow hue (default #2c581c) */
  deep: string
  /** Warm chestnut bark hue (default #84542a) */
  bark: string
  /** Bark groove & root crevice dark brown (default #5c3612) */
  barkGroove: string
  /** Pale cream cut-wood top face (default #e6bc85) */
  cutWood: string
  /** Concentric tree ring pigment (default #b7834c) */
  cutWoodRing: string
  /** Matte river pebble gray (default #8f9296) */
  stone: string
  /** Sculpted 3D flower petal color (default #f7f5ee) */
  flowerPetal: string
  /** Sculpted 3D flower center button color (default #f2c230) */
  flowerCore: string
  /** Matte 3D clay fruit / berry / mushroom-accent color (default #d94b3d) */
  berry: string
  /** Soft accent pigment (e.g. sakura pink / alternate blossom tint, default #f4b8c8) */
  accent: string
}

/** Orthogonal structural & species-prop controls decoupled from hardcoded presets. */
export interface ClayStyleParams {
  /** Bark surface mode: 'auto' uses archetype default; override freely across any tree/stump/log */
  barkType: ClayBarkType
  /** Crown topology mode: 'auto' uses archetype default; mix & match fused/clustered/conifer/cypress/bare */
  crownMode: ClayCrownMode
  /** Cypress spiral ridge twist (-1..1, default 0.25) */
  cypressTwist: number
  /** Pyramid stack tier count for clay-log-pile (1..4, default 3 -> 6 logs) */
  woodLayers: number
  /** Mushroom cluster count for clay-mushrooms (1..6, default 3) */
  mushroomCount: number
  /** Mushroom cap plumpness / radius multiplier (0.6..1.6, default 1.0) */
  mushroomCapScale: number
  /** Cattail reed count for clay-cattails (1..7, default 3) */
  cattailCount: number
  /** Arched frond count for clay-fern (3..12, default 6) */
  fernFronds: number
}

/** Cross-cutting 3D surface & ground decorations attachable to ANY tree, shrub, or prop. */
export interface ClayDecorationParams {
  /** Surface 3D blossom coverage on tree/shrub crowns (0..1, default 0) */
  canopyFlowers: number
  /** Surface 3D clay berries / apples / fruits on tree/shrub crowns (0..1, default 0) */
  canopyBerries: number
  /** Scale multiplier for canopy berries / fruits (0.5..1.8, default 1.0) */
  berrySize: number
  /** Rounded clay pebbles nested around trunk roots / prop base (0..6, default 0) */
  basePebbles: number
  /** Miniature clay mushrooms nested around trunk roots / prop base (0..4, default 0) */
  baseMushrooms: number
  /** Plump 3D clay grass blades nested around trunk roots / prop base (0..12, default 0) */
  baseGrass: number
}

/** Explicit non-destructive override for a single skeleton branch (3D editor & Agent MCP). */
export interface ClayBranchEdit {
  id: string
  isNew?: boolean
  parentId?: string
  attachT?: number
  azimuthDelta?: number
  pitchDelta?: number
  lengthScale?: number
  radiusScale?: number
  archDelta?: number
  tipOffset?: [number, number, number]
  removed?: boolean
}

/** Explicit non-destructive override for a single SDF clay crown lobe (3D editor & Agent MCP). */
export interface ClayLobeEdit {
  id: string
  isNew?: boolean
  hullGroupId?: string
  branchId?: string
  /** Absolute center for new lobes (meters) */
  center?: [number, number, number]
  /** Additive translation offset for existing lobes (meters) */
  offset?: [number, number, number]
  /** Relative [sx, sy, sz] scale multiplier for existing lobes */
  scale?: [number, number, number]
  /** Explicit [rx, ry, rz] ellipsoid radii for new lobes */
  radii?: [number, number, number]
  flattenBottom?: number
  removed?: boolean
}

export interface ClayEditOverrides {
  branches: ClayBranchEdit[]
  lobes: ClayLobeEdit[]
}

/** Single declarative clay modeling primitive node for Agent/User no-code blueprints. */
export interface ClayBlueprintNode {
  id: string
  type: ClayPrimitiveType
  label?: string
  visible?: boolean
  position?: [number, number, number]
  rotation?: [number, number, number]
  scale?: [number, number, number]
  material?: ClayMaterialSlot
  colors?: {
    primary?: string
    secondary?: string
    deep?: string
    accent?: string
  }
  params: Record<string, unknown>
}

export interface ClayBlueprintSpec {
  name: string
  description?: string
  nodes: ClayBlueprintNode[]
}

export interface ClayAssetSpec {
  archetype: ClayArchetype
  /** 'parametric' runs the enhanced 23-preset + orthogonal + edits engine; 'blueprint' runs the free 10-primitive node graph */
  mode: ClaySpecMode
  seed: number
  scale: number
  pine: ClayPineParams
  canopy: ClayCanopyParams
  trunk: ClayTrunkParams
  branches: ClayBranchParams
  foliage: ClayFoliageParams
  flowers: ClayFlowerParams
  stump: ClayStumpParams
  pebbles: ClayPebbleParams
  material: ClayMaterialParams
  optimize: ClayOptimizeSpec
  colors: ClayColorParams
  style: ClayStyleParams
  decorations: ClayDecorationParams
  edits: ClayEditOverrides
  blueprint?: ClayBlueprintSpec
}

export interface ClayPresetMeta {
  id: ClayArchetype
  name: string
  enName: string
  category: ClayCategory
  /** True when the dedicated sculpted builder is active (all 23 Phase 1 + Phase 2 presets are ready!) */
  phase1Ready: boolean
  benchmarkTag?: string
  description: string
  defaultSpec: ClayAssetSpec
}

function baseColors(overrides: Partial<ClayColorParams> = {}): ClayColorParams {
  return {
    primary: CLAY_PALETTE.foliageTop,
    secondary: CLAY_PALETTE.foliageMid,
    deep: CLAY_PALETTE.foliageDeep,
    bark: CLAY_PALETTE.bark,
    barkGroove: CLAY_PALETTE.barkGroove,
    cutWood: CLAY_PALETTE.cutWood,
    cutWoodRing: CLAY_PALETTE.cutWoodRing,
    stone: CLAY_PALETTE.stone,
    flowerPetal: CLAY_PALETTE.flowerWhite,
    flowerCore: CLAY_PALETTE.flowerCore,
    berry: CLAY_PALETTE.berryRed,
    accent: CLAY_PALETTE.sakuraPink,
    ...overrides,
  }
}

function makeBaseSpec(
  archetype: ClayArchetype,
  overrides: {
    mode?: ClaySpecMode
    seed?: number
    scale?: number
    pine?: Partial<ClayPineParams>
    canopy?: Partial<ClayCanopyParams>
    trunk?: Partial<ClayTrunkParams>
    branches?: Partial<ClayBranchParams>
    foliage?: Partial<ClayFoliageParams>
    flowers?: Partial<ClayFlowerParams>
    stump?: Partial<ClayStumpParams>
    pebbles?: Partial<ClayPebbleParams>
    material?: Partial<ClayMaterialParams>
    optimize?: Partial<ClayOptimizeSpec>
    colors?: Partial<ClayColorParams>
    style?: Partial<ClayStyleParams>
    decorations?: Partial<ClayDecorationParams>
    edits?: Partial<ClayEditOverrides>
    blueprint?: ClayBlueprintSpec
  } = {},
): ClayAssetSpec {
  return {
    archetype,
    mode: overrides.mode ?? 'parametric',
    seed: overrides.seed ?? 1024,
    scale: overrides.scale ?? 1.0,
    pine: {
      tiers: 5,
      lobes: 7,
      droop: 0.24,
      taper: 0.72,
      lobePlumpness: 0.58,
      boughFlare: 0.78,
      tierGap: 0.46,
      ...overrides.pine,
    },
    canopy: {
      puffCount: 6,
      accentBeads: 0,
      dimpleStrength: 0.20,
      spread: 1.0,
      height: 1.0,
      padFlatness: 0.76,
      lobeSoftness: 0.58,
      fusionSmoothness: 0.06,
      ...overrides.canopy,
    },
    trunk: {
      height: 1.10,
      radius: 0.24,
      rootCount: 5,
      rootSpread: 0.62,
      fluteDepth: 0.48,
      forkHeight: 0.54,
      lean: 0.08,
      ...overrides.trunk,
    },
    branches: {
      levels: 2,
      count: 4,
      spread: 0.64,
      arch: 0.48,
      taper: 0.64,
      ...overrides.branches,
    },
    foliage: {
      leafThickness: 0.56,
      bladeCount: 15,
      sprigCount: 2,
      ...overrides.foliage,
    },
    flowers: {
      density: 0.68,
      size: 1.0,
      petalCount: 5,
      ...overrides.flowers,
    },
    stump: {
      rings: 5,
      topBevel: 0.14,
      ...overrides.stump,
    },
    pebbles: {
      count: 3,
      flatness: 0.68,
      ...overrides.pebbles,
    },
    material: {
      roughness: 0.84,
      aoStrength: 0.78,
      microGrain: 0.44,
      subdivision: 'medium',
      ...overrides.material,
    },
    optimize: {
      level: 0,
      targetTriangles: 1500,
      preserveSeams: true,
      facetStyle: 0,
      ...overrides.optimize,
    },
    colors: baseColors(overrides.colors),
    style: {
      barkType: 'auto',
      crownMode: 'auto',
      cypressTwist: 0.25,
      woodLayers: 3,
      mushroomCount: 3,
      mushroomCapScale: 1.0,
      cattailCount: 3,
      fernFronds: 6,
      ...overrides.style,
    },
    decorations: {
      canopyFlowers: 0,
      canopyBerries: 0,
      berrySize: 1.0,
      basePebbles: 0,
      baseMushrooms: 0,
      baseGrass: 0,
      ...overrides.decorations,
    },
    edits: {
      branches: overrides.edits?.branches ? overrides.edits.branches.map(b => ({ ...b })) : [],
      lobes: overrides.edits?.lobes ? overrides.edits.lobes.map(l => ({ ...l })) : [],
    },
    ...(overrides.blueprint ? { blueprint: cloneClayBlueprint(overrides.blueprint) } : {}),
  }
}

/**
 * Full 23-preset Clay Studio catalog (all 23 ready):
 * - 乔木 tree (7): clay-pine, clay-oak, clay-spreading, clay-linden, clay-birch, clay-cypress, clay-autumn-tree
 * - 灌木 shrub (3): clay-blossom-bush, clay-round-bush, clay-yellow-bush
 * - 草蕨 plant (5): clay-grass-sprig, clay-rosette, clay-cattails, clay-fern, clay-sprout
 * - 小品 prop (6): clay-stump, clay-pebbles, clay-moss-mound, clay-log, clay-log-pile, clay-mushrooms
 * - 展示台 diorama (2): clay-floor-vignette, clay-forest-diorama
 */
export const CLAY_PRESETS: readonly ClayPresetMeta[] = [
  // ===================== HERO BENCHMARKS & DIORAMAS =====================
  {
    id: 'clay-pine',
    name: '层叠云瓣松树',
    enName: 'Scalloped Clay Pine',
    category: 'tree',
    phase1Ready: true,
    benchmarkTag: '标杆 1',
    description: '修长优雅的六层斜垂沟槽松裙与尖锐无缝树顶，配深松绿渐变与六爪板根雕纹树干。',
    defaultSpec: makeBaseSpec('clay-pine', {
      seed: 108,
      pine: { tiers: 6, lobes: 10, droop: 0.68, taper: 0.82, lobePlumpness: 0.52, boughFlare: 0.62, tierGap: 0.34 },
      trunk: { height: 1.06, radius: 0.145, rootCount: 6, rootSpread: 1.02, fluteDepth: 0.54, forkHeight: 0.36, lean: 0.02 },
      branches: { levels: 1, count: 5, spread: 0.58, arch: 0.18, taper: 0.56 },
      canopy: { puffCount: 6, accentBeads: 0, dimpleStrength: 0.16, spread: 0.92, height: 1.05, padFlatness: 0.72, lobeSoftness: 0.54, fusionSmoothness: 0.075 },
      material: { roughness: 0.82, aoStrength: 0.84, microGrain: 0.46 },
      colors: {
        primary: CLAY_PALETTE.pineTop,
        secondary: CLAY_PALETTE.pineMid,
        deep: CLAY_PALETTE.pineDeep,
        bark: CLAY_PALETTE.pineBark,
        barkGroove: CLAY_PALETTE.barkGroove,
      },
    }),
  },
  {
    id: 'clay-oak',
    name: '胖云团圆冠橡树',
    enName: 'Broadleaf Clay Oak',
    category: 'tree',
    phase1Ready: true,
    benchmarkTag: '标杆 2',
    description: '修长六爪板根雕纹树干与紧致 Y 型主枝托起一体平滑融合云冠，无拼接硬缝与多余圆豆。',
    defaultSpec: makeBaseSpec('clay-oak', {
      seed: 204,
      canopy: { puffCount: 6, accentBeads: 0, dimpleStrength: 0.18, spread: 0.92, height: 1.04, padFlatness: 0.86, lobeSoftness: 0.54, fusionSmoothness: 0.06 },
      trunk: { height: 1.22, radius: 0.165, rootCount: 6, rootSpread: 0.92, fluteDepth: 0.56, forkHeight: 0.44, lean: 0.05 },
      branches: { levels: 2, count: 4, spread: 0.48, arch: 0.34, taper: 0.64 },
      material: { roughness: 0.82, aoStrength: 0.82, microGrain: 0.48 },
      colors: {
        primary: CLAY_PALETTE.oakTop,
        secondary: CLAY_PALETTE.oakMid,
        deep: CLAY_PALETTE.oakDeep,
        bark: CLAY_PALETTE.treeBark,
        barkGroove: CLAY_PALETTE.barkGroove,
      },
    }),
  },
  {
    id: 'clay-spreading',
    name: '展枝古树',
    enName: 'Spreading Clay Tree',
    category: 'tree',
    phase1Ready: true,
    benchmarkTag: '标杆 2B',
    description: '高挑蜿蜒 S 型雕纹主干伸出错落粗壮短枝，由多组平滑融合粘土云团紧密包覆。',
    defaultSpec: makeBaseSpec('clay-spreading', {
      seed: 268,
      canopy: { puffCount: 5, accentBeads: 0, dimpleStrength: 0.20, spread: 0.94, height: 0.96, padFlatness: 0.78, lobeSoftness: 0.58, fusionSmoothness: 0.055 },
      trunk: { height: 1.80, radius: 0.155, rootCount: 5, rootSpread: 1.15, fluteDepth: 0.54, forkHeight: 0.42, lean: 0.08 },
      branches: { levels: 2, count: 5, spread: 0.64, arch: 0.56, taper: 0.60 },
      material: { roughness: 0.82, aoStrength: 0.82, microGrain: 0.46 },
      colors: {
        primary: CLAY_PALETTE.spreadingTop,
        secondary: CLAY_PALETTE.spreadingMid,
        deep: CLAY_PALETTE.spreadingDeep,
        bark: CLAY_PALETTE.spreadingBark,
        barkGroove: CLAY_PALETTE.barkGroove,
      },
    }),
  },
  {
    id: 'clay-forest-diorama',
    name: '粘土森林微缩展示台',
    enName: 'Clay Forest Diorama',
    category: 'diorama',
    phase1Ready: true,
    benchmarkTag: '森林全景',
    description: '复刻参考图完整粘土微缩森林舞台：双松树、圆冠橡树、年轮树桩、双柴堆、卵石堆与嫩枝草丛。',
    defaultSpec: makeBaseSpec('clay-forest-diorama', {
      seed: 360,
      pine: { tiers: 6, lobes: 10, droop: 0.68, taper: 0.82, lobePlumpness: 0.52, boughFlare: 0.62, tierGap: 0.34 },
      canopy: { puffCount: 6, accentBeads: 0, dimpleStrength: 0.18, spread: 0.94, height: 1.02, padFlatness: 0.84, lobeSoftness: 0.56, fusionSmoothness: 0.06 },
      trunk: { height: 1.15, radius: 0.16, rootCount: 6, rootSpread: 0.92, fluteDepth: 0.54, forkHeight: 0.44, lean: 0.05 },
      branches: { levels: 2, count: 4, spread: 0.50, arch: 0.36, taper: 0.64 },
      foliage: { leafThickness: 0.58, bladeCount: 14, sprigCount: 2 },
      stump: { rings: 5, topBevel: 0.14 },
      pebbles: { count: 3, flatness: 0.68 },
      material: { roughness: 0.82, aoStrength: 0.82, microGrain: 0.46 },
      colors: {
        primary: CLAY_PALETTE.oakTop,
        secondary: CLAY_PALETTE.oakMid,
        deep: CLAY_PALETTE.oakDeep,
        bark: CLAY_PALETTE.treeBark,
        barkGroove: CLAY_PALETTE.barkGroove,
      },
    }),
  },
  {
    id: 'clay-floor-vignette',
    name: '林地小品组合',
    enName: 'Forest-Floor Vignette',
    category: 'diorama',
    phase1Ready: true,
    benchmarkTag: '标杆 3',
    description: '宽根年轮树桩、白花球灌木、厚叶草丛与羽状嫩枝、圆润灰卵石组成的林地微缩展示组。',
    defaultSpec: makeBaseSpec('clay-floor-vignette', {
      seed: 312,
      canopy: { puffCount: 18, accentBeads: 6, dimpleStrength: 0.22, spread: 1.0, height: 1.0, padFlatness: 0.86, lobeSoftness: 0.50, fusionSmoothness: 0.06 },
      trunk: { height: 0.62, radius: 0.34, rootCount: 6, rootSpread: 0.82, fluteDepth: 0.52, forkHeight: 0.50, lean: 0.0 },
      foliage: { leafThickness: 0.58, bladeCount: 14, sprigCount: 2 },
      flowers: { density: 0.72, size: 1.0, petalCount: 5 },
      stump: { rings: 5, topBevel: 0.14 },
      pebbles: { count: 2, flatness: 0.66 },
      material: { roughness: 0.84, aoStrength: 0.80, microGrain: 0.44 },
    }),
  },

  // ===================== PHASE 2 TREES (4 MORE -> 7 TOTAL) =====================
  {
    id: 'clay-linden',
    name: '三球乔木',
    enName: 'Tall Linden Clay Tree',
    category: 'tree',
    phase1Ready: true,
    description: '修长板根主干配紧凑 Y 叉，托起高挑饱满的三至四瓣平滑融合竖向云冠。',
    defaultSpec: makeBaseSpec('clay-linden', {
      seed: 801,
      canopy: { puffCount: 4, accentBeads: 0, dimpleStrength: 0.18, spread: 0.84, height: 1.18, padFlatness: 0.88, lobeSoftness: 0.54, fusionSmoothness: 0.055 },
      trunk: { height: 1.32, radius: 0.16, rootCount: 6, rootSpread: 0.88, fluteDepth: 0.52, forkHeight: 0.50, lean: 0.04 },
      branches: { levels: 2, count: 4, spread: 0.44, arch: 0.32, taper: 0.64 },
      material: { roughness: 0.82, aoStrength: 0.82, microGrain: 0.46 },
      colors: {
        primary: CLAY_PALETTE.oakTop,
        secondary: CLAY_PALETTE.oakMid,
        deep: CLAY_PALETTE.oakDeep,
        bark: CLAY_PALETTE.treeBark,
        barkGroove: CLAY_PALETTE.barkGroove,
      },
    }),
  },
  {
    id: 'clay-birch',
    name: '白桦球冠树',
    enName: 'Clay Birch Tree',
    category: 'tree',
    phase1Ready: true,
    description: '奶白黑纹修长桦木树干伸出错落斜枝，承托清爽圆润的独立粘土小云球冠。',
    defaultSpec: makeBaseSpec('clay-birch', {
      seed: 802,
      canopy: { puffCount: 6, accentBeads: 0, dimpleStrength: 0.14, spread: 0.88, height: 1.16, padFlatness: 0.86, lobeSoftness: 0.46, fusionSmoothness: 0.05 },
      trunk: { height: 1.72, radius: 0.125, rootCount: 5, rootSpread: 0.72, fluteDepth: 0.22, forkHeight: 0.46, lean: 0.05 },
      branches: { levels: 1, count: 6, spread: 0.62, arch: 0.34, taper: 0.56 },
      material: { roughness: 0.83, aoStrength: 0.80, microGrain: 0.42 },
      colors: {
        primary: CLAY_PALETTE.birchTop,
        secondary: CLAY_PALETTE.birchMid,
        deep: CLAY_PALETTE.birchDeep,
        bark: CLAY_PALETTE.birchBark,
        barkGroove: CLAY_PALETTE.birchMark,
      },
    }),
  },
  {
    id: 'clay-cypress',
    name: '锥形柏树',
    enName: 'Clay Cypress Spire',
    category: 'tree',
    phase1Ready: true,
    description: '高挑修长火焰纺锤形深绿柏冠，带柔和竖向手捏棱纹与紧凑板根栗棕短干。',
    defaultSpec: makeBaseSpec('clay-cypress', {
      seed: 803,
      pine: { tiers: 5, lobes: 8, droop: 0.16, taper: 0.44, lobePlumpness: 0.62, boughFlare: 0.38, tierGap: 0.26 },
      trunk: { height: 0.62, radius: 0.135, rootCount: 5, rootSpread: 0.86, fluteDepth: 0.48, forkHeight: 0.36, lean: 0.02 },
      branches: { levels: 1, count: 4, spread: 0.38, arch: 0.16, taper: 0.56 },
      canopy: { puffCount: 5, accentBeads: 0, dimpleStrength: 0.16, spread: 0.62, height: 1.38, padFlatness: 0.92, lobeSoftness: 0.52, fusionSmoothness: 0.065 },
      material: { roughness: 0.83, aoStrength: 0.84, microGrain: 0.46 },
      colors: {
        primary: CLAY_PALETTE.cypressTop,
        secondary: CLAY_PALETTE.cypressMid,
        deep: CLAY_PALETTE.cypressDeep,
        bark: CLAY_PALETTE.treeBark,
        barkGroove: CLAY_PALETTE.barkGroove,
      },
    }),
  },
  {
    id: 'clay-autumn-tree',
    name: '金秋枫树',
    enName: 'Golden Autumn Clay Tree',
    category: 'tree',
    phase1Ready: true,
    description: '弯曲板根树干与外露二级主枝托起饱满暖金蜜糖至琥珀橙的多层融合秋云冠。',
    defaultSpec: makeBaseSpec('clay-autumn-tree', {
      seed: 805,
      canopy: { puffCount: 6, accentBeads: 0, dimpleStrength: 0.20, spread: 1.06, height: 1.0, padFlatness: 0.78, lobeSoftness: 0.58, fusionSmoothness: 0.055 },
      trunk: { height: 1.48, radius: 0.16, rootCount: 5, rootSpread: 1.05, fluteDepth: 0.54, forkHeight: 0.44, lean: 0.07 },
      branches: { levels: 2, count: 5, spread: 0.68, arch: 0.54, taper: 0.60 },
      material: { roughness: 0.82, aoStrength: 0.82, microGrain: 0.46 },
      colors: {
        primary: CLAY_PALETTE.autumnTop,
        secondary: CLAY_PALETTE.autumnMid,
        deep: CLAY_PALETTE.autumnDeep,
        bark: CLAY_PALETTE.treeBark,
        barkGroove: CLAY_PALETTE.barkGroove,
      },
    }),
  },

  // ===================== SHRUBS (3 TOTAL) =====================
  {
    id: 'clay-blossom-bush',
    name: '白花球灌木',
    enName: 'White-Blossom Puff Bush',
    category: 'shrub',
    phase1Ready: true,
    description: '18-22 颗圆胖绿云球层叠隆起，表面镶嵌立体五瓣小白花与暖金花蕊，零纸片卡片。',
    defaultSpec: makeBaseSpec('clay-blossom-bush', {
      seed: 518,
      canopy: { puffCount: 20, accentBeads: 6, dimpleStrength: 0.20, spread: 1.05, height: 0.96, padFlatness: 0.88, lobeSoftness: 0.45, fusionSmoothness: 0.06 },
      flowers: { density: 0.74, size: 1.04, petalCount: 5 },
      material: { roughness: 0.82, aoStrength: 0.82, microGrain: 0.40 },
    }),
  },
  {
    id: 'clay-round-bush',
    name: '圆胖绿灌木',
    enName: 'Round Puff Bush',
    category: 'shrub',
    phase1Ready: true,
    description: '平滑融合圆拱绿云灌木，轮廓柔和饱满，适配树脚与草地过渡。',
    defaultSpec: makeBaseSpec('clay-round-bush', {
      seed: 806,
      canopy: { puffCount: 10, accentBeads: 0, dimpleStrength: 0.18, spread: 1.02, height: 0.86, padFlatness: 0.82, lobeSoftness: 0.54, fusionSmoothness: 0.065 },
      flowers: { density: 0, size: 1.0, petalCount: 5 },
      material: { roughness: 0.82, aoStrength: 0.82, microGrain: 0.44 },
      colors: {
        primary: '#8ab824',
        secondary: '#5c9122',
        deep: '#2f5b18',
      },
    }),
  },
  {
    id: 'clay-yellow-bush',
    name: '黄花球灌木',
    enName: 'Yellow-Blossom Puff Bush',
    category: 'shrub',
    phase1Ready: true,
    description: '点缀暖黄立体五瓣小花与琥珀花蕊的蓬松圆球灌木，零纸片卡片。',
    defaultSpec: makeBaseSpec('clay-yellow-bush', {
      seed: 807,
      canopy: { puffCount: 18, accentBeads: 6, dimpleStrength: 0.20, spread: 1.02, height: 0.92, padFlatness: 0.88, lobeSoftness: 0.46, fusionSmoothness: 0.06 },
      flowers: { density: 0.72, size: 1.02, petalCount: 5 },
      material: { roughness: 0.82, aoStrength: 0.82, microGrain: 0.40 },
      colors: {
        primary: '#8ab824',
        secondary: '#5c9122',
        deep: '#2f5b18',
        flowerPetal: CLAY_PALETTE.yellowFlower,
        flowerCore: CLAY_PALETTE.yellowFlowerCore,
      },
    }),
  },

  // ===================== PLANTS & FERNS (5 TOTAL) =====================
  {
    id: 'clay-grass-sprig',
    name: '厚叶草丛与嫩枝',
    enName: 'Plump Grass & Leafy Sprig',
    category: 'plant',
    phase1Ready: true,
    description: '饱满厚实的三维弯曲粘土草叶丛，搭配一两支优雅弧线羽状对生嫩枝。',
    defaultSpec: makeBaseSpec('clay-grass-sprig', {
      seed: 622,
      foliage: { leafThickness: 0.60, bladeCount: 16, sprigCount: 2 },
      material: { roughness: 0.82, aoStrength: 0.74, microGrain: 0.38 },
    }),
  },
  {
    id: 'clay-rosette',
    name: '宽叶莲座草',
    enName: 'Clay Broadleaf Rosette',
    category: 'plant',
    phase1Ready: true,
    description: '7-10 片放射状舒展的肥厚圆润匙形三维粘土阔叶，带柔和叶脉凹槽。',
    defaultSpec: makeBaseSpec('clay-rosette', {
      seed: 809,
      foliage: { leafThickness: 0.68, bladeCount: 9, sprigCount: 0 },
      material: { roughness: 0.82, aoStrength: 0.76, microGrain: 0.40 },
    }),
  },
  {
    id: 'clay-cattails',
    name: '香蒲水草丛',
    enName: 'Clay Cattail Reeds',
    category: 'plant',
    phase1Ready: true,
    description: '修长弯曲厚叶水草丛配 3-4 支绒感可可棕立体香蒲棒与尖顶穗针。',
    defaultSpec: makeBaseSpec('clay-cattails', {
      seed: 810,
      foliage: { leafThickness: 0.52, bladeCount: 16, sprigCount: 3 },
      material: { roughness: 0.84, aoStrength: 0.76, microGrain: 0.42 },
    }),
  },
  {
    id: 'clay-fern',
    name: '立体厚叶蕨',
    enName: 'Sculpted 3D Clay Fern',
    category: 'plant',
    phase1Ready: true,
    description: '5-7 支优雅外弯立体主茎，对称排布饱满水滴形三维粘土羽状小叶。',
    defaultSpec: makeBaseSpec('clay-fern', {
      seed: 811,
      foliage: { leafThickness: 0.56, bladeCount: 12, sprigCount: 5 },
      material: { roughness: 0.82, aoStrength: 0.78, microGrain: 0.40 },
    }),
  },
  {
    id: 'clay-sprout',
    name: '迷你双叶嫩芽',
    enName: 'Tiny Clay Sprout',
    category: 'plant',
    phase1Ready: true,
    description: 'Q 弹弯曲嫩茎托起两至三片倾斜肥厚水滴叶，伴生迷你小芽丛。',
    defaultSpec: makeBaseSpec('clay-sprout', {
      seed: 812,
      scale: 0.85,
      foliage: { leafThickness: 0.72, bladeCount: 5, sprigCount: 1 },
      material: { roughness: 0.81, aoStrength: 0.72, microGrain: 0.36 },
    }),
  },

  // ===================== FOREST-FLOOR PROPS (6 TOTAL) =====================
  {
    id: 'clay-stump',
    name: '宽根年轮树桩',
    enName: 'Flared Ringed Stump',
    category: 'prop',
    phase1Ready: true,
    description: '六向宽展软糯板根紧贴地面，外圈手雕树皮竖沟，顶面内嵌奶黄年轮切木截面。',
    defaultSpec: makeBaseSpec('clay-stump', {
      seed: 405,
      trunk: { height: 0.64, radius: 0.36, rootCount: 6, rootSpread: 0.84, fluteDepth: 0.52, forkHeight: 0.50, lean: 0.0 },
      stump: { rings: 5, topBevel: 0.14 },
      material: { roughness: 0.85, aoStrength: 0.76, microGrain: 0.46 },
    }),
  },
  {
    id: 'clay-pebbles',
    name: '圆润卵石堆',
    enName: 'Smooth Gray Pebbles',
    category: 'prop',
    phase1Ready: true,
    description: '2-3 颗柔和磨砂暖灰河卵石高低错落，底面平顺贴地并带柔和接地阴影。',
    defaultSpec: makeBaseSpec('clay-pebbles', {
      seed: 731,
      pebbles: { count: 3, flatness: 0.68 },
      material: { roughness: 0.86, aoStrength: 0.72, microGrain: 0.48 },
    }),
  },
  {
    id: 'clay-moss-mound',
    name: '苔藓卵石堆',
    enName: 'Mossy Clay Stones',
    category: 'prop',
    phase1Ready: true,
    description: '圆润暖灰粘土河石与丝绒平滑融合青苔垫紧贴相依，富有林地层次感。',
    defaultSpec: makeBaseSpec('clay-moss-mound', {
      seed: 808,
      canopy: { puffCount: 7, accentBeads: 0, dimpleStrength: 0.16, spread: 1.08, height: 0.58, padFlatness: 0.64, lobeSoftness: 0.50, fusionSmoothness: 0.065 },
      pebbles: { count: 3, flatness: 0.66 },
      flowers: { density: 0, size: 1.0, petalCount: 5 },
      material: { roughness: 0.85, aoStrength: 0.78, microGrain: 0.46 },
      colors: {
        primary: '#84b226',
        secondary: '#5c8e22',
        deep: '#305a18',
      },
    }),
  },
  {
    id: 'clay-log',
    name: '倾倒年轮原木',
    enName: 'Fallen Clay Log',
    category: 'prop',
    phase1Ready: true,
    description: '横向卧地粗壮雕纹原木，配双端奶黄年轮切面与可爱侧生截断枝节。',
    defaultSpec: makeBaseSpec('clay-log', {
      seed: 813,
      trunk: { height: 1.18, radius: 0.28, rootCount: 4, rootSpread: 0.10, fluteDepth: 0.52, forkHeight: 0.50, lean: 0.0 },
      stump: { rings: 5, topBevel: 0.14 },
      material: { roughness: 0.84, aoStrength: 0.78, microGrain: 0.46 },
      colors: {
        bark: CLAY_PALETTE.treeBark,
        barkGroove: CLAY_PALETTE.barkGroove,
      },
    }),
  },
  {
    id: 'clay-log-pile',
    name: '堆叠木柴堆',
    enName: 'Stacked Firewood Pile',
    category: 'prop',
    phase1Ready: true,
    description: '六根小圆木 3+2+1 稳妥金字塔叠放，露清晰奶黄年轮端面与小枝节。',
    defaultSpec: makeBaseSpec('clay-log-pile', {
      seed: 814,
      trunk: { height: 0.88, radius: 0.135, rootCount: 4, rootSpread: 0.08, fluteDepth: 0.44, forkHeight: 0.50, lean: 0.0 },
      stump: { rings: 4, topBevel: 0.13 },
      material: { roughness: 0.84, aoStrength: 0.78, microGrain: 0.46 },
      colors: {
        bark: CLAY_PALETTE.treeBark,
        barkGroove: CLAY_PALETTE.barkGroove,
      },
    }),
  },
  {
    id: 'clay-mushrooms',
    name: '双生粘土蘑菇',
    enName: 'Clay Forest Mushrooms',
    category: 'prop',
    phase1Ready: true,
    description: '大小错落的 2-3 朵林地玩具蘑菇，圆润暖陶橙菇伞配软糯奶白胖菇柄。',
    defaultSpec: makeBaseSpec('clay-mushrooms', {
      seed: 815,
      material: { roughness: 0.82, aoStrength: 0.76, microGrain: 0.40 },
      colors: {
        bark: CLAY_PALETTE.mushroomCap,
        cutWood: CLAY_PALETTE.mushroomStalk,
      },
    }),
  },
] as const

const PRESET_MAP = new Map<ClayArchetype, ClayPresetMeta>(
  CLAY_PRESETS.map(p => [p.id, p]),
)

const ARCHETYPE_SET = new Set<string>(CLAY_ARCHETYPES)
const PRIMITIVE_TYPE_SET = new Set<string>(CLAY_PRIMITIVE_TYPES)
const MATERIAL_SLOT_SET = new Set<string>([
  'foliage', 'bark', 'birchBark', 'smoothBark', 'cutWood', 'stone',
  'flower', 'berry', 'mushroomCap', 'mushroomStalk', 'cattail',
])
const LEGACY_ARCHETYPE_ALIAS: Record<string, ClayArchetype> = {
  'clay-spreading-oak': 'clay-spreading',
}
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/

export function isClayArchetype(value: unknown): value is ClayArchetype {
  return typeof value === 'string' && ARCHETYPE_SET.has(value)
}

export function isClayPrimitiveType(value: unknown): value is ClayPrimitiveType {
  return typeof value === 'string' && PRIMITIVE_TYPE_SET.has(value)
}

export function getClayPreset(archetype: ClayArchetype): ClayPresetMeta {
  return PRESET_MAP.get(archetype) ?? CLAY_PRESETS[0]
}

function deepCloneJson<T>(val: T): T {
  if (val === null || typeof val !== 'object') return val
  if (Array.isArray(val)) return val.map(item => deepCloneJson(item)) as unknown as T
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    out[k] = deepCloneJson(v)
  }
  return out as T
}

export function cloneClayBlueprint(bp: ClayBlueprintSpec): ClayBlueprintSpec {
  return {
    name: bp.name,
    ...(bp.description !== undefined ? { description: bp.description } : {}),
    nodes: bp.nodes.map(n => ({
      id: n.id,
      type: n.type,
      ...(n.label !== undefined ? { label: n.label } : {}),
      ...(n.visible !== undefined ? { visible: n.visible } : {}),
      ...(n.position ? { position: [...n.position] as [number, number, number] } : {}),
      ...(n.rotation ? { rotation: [...n.rotation] as [number, number, number] } : {}),
      ...(n.scale ? { scale: [...n.scale] as [number, number, number] } : {}),
      ...(n.material !== undefined ? { material: n.material } : {}),
      ...(n.colors ? { colors: { ...n.colors } } : {}),
      params: deepCloneJson(n.params ?? {}),
    })),
  }
}

export function cloneClaySpec(spec: ClayAssetSpec): ClayAssetSpec {
  return {
    archetype: spec.archetype,
    mode: spec.mode ?? 'parametric',
    seed: spec.seed,
    scale: spec.scale,
    pine: { ...spec.pine },
    canopy: { ...spec.canopy },
    trunk: { ...spec.trunk },
    branches: { ...spec.branches },
    foliage: { ...spec.foliage },
    flowers: { ...spec.flowers },
    stump: { ...spec.stump },
    pebbles: { ...spec.pebbles },
    material: { ...spec.material },
    optimize: { ...spec.optimize },
    colors: { ...spec.colors },
    style: { ...spec.style },
    decorations: { ...spec.decorations },
    edits: {
      branches: (spec.edits?.branches ?? []).map(b => ({
        ...b,
        ...(b.tipOffset ? { tipOffset: [...b.tipOffset] as [number, number, number] } : {}),
      })),
      lobes: (spec.edits?.lobes ?? []).map(l => ({
        ...l,
        ...(l.center ? { center: [...l.center] as [number, number, number] } : {}),
        ...(l.offset ? { offset: [...l.offset] as [number, number, number] } : {}),
        ...(l.scale ? { scale: [...l.scale] as [number, number, number] } : {}),
        ...(l.radii ? { radii: [...l.radii] as [number, number, number] } : {}),
      })),
    },
    ...(spec.blueprint ? { blueprint: cloneClayBlueprint(spec.blueprint) } : {}),
  }
}

export function defaultClaySpec(archetype: ClayArchetype = 'clay-pine'): ClayAssetSpec {
  return cloneClaySpec(getClayPreset(archetype).defaultSpec)
}

function clampFinite(val: unknown, fallback: number, min: number, max: number): number {
  const n = typeof val === 'number' ? val : typeof val === 'string' && val.trim() !== '' ? Number(val) : NaN
  if (!Number.isFinite(n)) return fallback
  return n < min ? min : n > max ? max : n
}

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  return Math.round(clampFinite(val, fallback, min, max))
}

function safeHex(val: unknown, fallback: string): string {
  if (typeof val !== 'string') return fallback
  const trimmed = val.trim()
  if (HEX_COLOR_RE.test(trimmed)) return trimmed.toLowerCase()
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const r = trimmed[1], g = trimmed[2], b = trimmed[3]
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase()
  }
  return fallback
}

function safeSubdivision(val: unknown, fallback: ClaySubdivision): ClaySubdivision {
  if (val === 'low' || val === 'medium' || val === 'high') return val
  return fallback
}

function safeBarkType(val: unknown, fallback: ClayBarkType): ClayBarkType {
  if (val === 'auto' || val === 'carved' || val === 'birch' || val === 'smooth') return val
  return fallback
}

function safeCrownMode(val: unknown, fallback: ClayCrownMode): ClayCrownMode {
  if (val === 'auto' || val === 'fused' || val === 'clustered' || val === 'conifer' || val === 'cypress' || val === 'bare') {
    return val
  }
  return fallback
}

function safeVec3(
  val: unknown,
  min: number,
  max: number,
): [number, number, number] | undefined {
  if (!Array.isArray(val) || val.length < 3) return undefined
  const x = clampFinite(val[0], NaN, min, max)
  const y = clampFinite(val[1], NaN, min, max)
  const z = clampFinite(val[2], NaN, min, max)
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return undefined
  return [x, y, z]
}

function asRecord(val: unknown): Record<string, unknown> {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : {}
}

function parseBranchEdits(raw: unknown): ClayBranchEdit[] {
  if (!Array.isArray(raw)) return []
  const out: ClayBranchEdit[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    const r = asRecord(item)
    const id = typeof r.id === 'string' ? r.id.trim() : ''
    if (!id || seen.has(id)) continue
    seen.add(id)
    const edit: ClayBranchEdit = { id }
    if (r.isNew === true) edit.isNew = true
    if (typeof r.parentId === 'string' && r.parentId.trim()) edit.parentId = r.parentId.trim()
    if (r.attachT !== undefined) edit.attachT = clampFinite(r.attachT, 0.55, 0.12, 0.98)
    if (r.azimuthDelta !== undefined) edit.azimuthDelta = clampFinite(r.azimuthDelta, 0, -Math.PI * 2, Math.PI * 2)
    if (r.pitchDelta !== undefined) edit.pitchDelta = clampFinite(r.pitchDelta, 0, -1.25, 1.25)
    if (r.lengthScale !== undefined) edit.lengthScale = clampFinite(r.lengthScale, 1, 0.25, 2.5)
    if (r.radiusScale !== undefined) edit.radiusScale = clampFinite(r.radiusScale, 1, 0.3, 2.5)
    if (r.archDelta !== undefined) edit.archDelta = clampFinite(r.archDelta, 0, -0.85, 0.85)
    const tipOffset = safeVec3(r.tipOffset, -3.5, 3.5)
    if (tipOffset) edit.tipOffset = tipOffset
    if (r.removed === true) edit.removed = true
    out.push(edit)
    if (out.length >= 48) break
  }
  return out
}

function parseLobeEdits(raw: unknown): ClayLobeEdit[] {
  if (!Array.isArray(raw)) return []
  const out: ClayLobeEdit[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    const r = asRecord(item)
    const id = typeof r.id === 'string' ? r.id.trim() : ''
    if (!id || seen.has(id)) continue
    seen.add(id)
    const edit: ClayLobeEdit = { id }
    if (r.isNew === true) edit.isNew = true
    if (typeof r.hullGroupId === 'string' && r.hullGroupId.trim()) edit.hullGroupId = r.hullGroupId.trim()
    if (typeof r.branchId === 'string' && r.branchId.trim()) edit.branchId = r.branchId.trim()
    const center = safeVec3(r.center, -8, 8)
    if (center) edit.center = center
    const offset = safeVec3(r.offset, -5, 5)
    if (offset) edit.offset = offset
    const scale = safeVec3(r.scale, 0.25, 3.0)
    if (scale) edit.scale = scale
    const radii = safeVec3(r.radii, 0.06, 2.5)
    if (radii) edit.radii = radii
    if (r.flattenBottom !== undefined) edit.flattenBottom = clampFinite(r.flattenBottom, 0.14, 0, 0.55)
    if (r.removed === true) edit.removed = true
    out.push(edit)
    if (out.length >= 64) break
  }
  return out
}

export function parseClayBlueprint(raw: unknown): ClayBlueprintSpec | undefined {
  const obj = asRecord(raw)
  if (!Array.isArray(obj.nodes)) return undefined
  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim().slice(0, 80) : '自定义粘土蓝图'
  const description = typeof obj.description === 'string' && obj.description.trim()
    ? obj.description.trim().slice(0, 240)
    : undefined
  const nodes: ClayBlueprintNode[] = []
  const seen = new Set<string>()
  for (let i = 0; i < obj.nodes.length && nodes.length < 64; i++) {
    const r = asRecord(obj.nodes[i])
    if (!isClayPrimitiveType(r.type)) continue
    let id = typeof r.id === 'string' && r.id.trim() ? r.id.trim().slice(0, 48) : `${r.type}_${i + 1}`
    while (seen.has(id)) id = `${id}_${nodes.length + 1}`
    seen.add(id)
    const node: ClayBlueprintNode = {
      id,
      type: r.type,
      params: deepCloneJson(asRecord(r.params)),
    }
    if (typeof r.label === 'string' && r.label.trim()) node.label = r.label.trim().slice(0, 48)
    if (r.visible === false) node.visible = false
    const pos = safeVec3(r.position, -12, 12)
    if (pos) node.position = pos
    const rot = safeVec3(r.rotation, -Math.PI * 2, Math.PI * 2)
    if (rot) node.rotation = rot
    const sc = safeVec3(r.scale, 0.1, 6.0)
    if (sc) node.scale = sc
    if (typeof r.material === 'string' && MATERIAL_SLOT_SET.has(r.material)) {
      node.material = r.material as ClayMaterialSlot
    }
    const cols = asRecord(r.colors)
    const parsedCols: NonNullable<ClayBlueprintNode['colors']> = {}
    if (typeof cols.primary === 'string') parsedCols.primary = safeHex(cols.primary, CLAY_PALETTE.foliageTop)
    if (typeof cols.secondary === 'string') parsedCols.secondary = safeHex(cols.secondary, CLAY_PALETTE.foliageMid)
    if (typeof cols.deep === 'string') parsedCols.deep = safeHex(cols.deep, CLAY_PALETTE.foliageDeep)
    if (typeof cols.accent === 'string') parsedCols.accent = safeHex(cols.accent, CLAY_PALETTE.flowerCore)
    if (Object.keys(parsedCols).length > 0) node.colors = parsedCols
    nodes.push(node)
  }
  return {
    name,
    ...(description ? { description } : {}),
    nodes,
  }
}

/**
 * Machine-readable schema of all 55+ Clay Studio parameters, used by BOTH the dynamic
 * inspector UI and `clay_list_presets` MCP introspection so AI Agents know every valid
 * path, type, range, and relevant asset category.
 */
export interface ClayParamMeta {
  path: string
  label: string
  section: string
  kind: 'range' | 'color' | 'select'
  min?: number
  max?: number
  step?: number
  options?: readonly { value: string; label: string }[]
  /** Empty / undefined means applicable to all archetypes */
  appliesTo?: readonly (ClayCategory | ClayArchetype)[]
}

export const CLAY_PARAM_SCHEMA: readonly ClayParamMeta[] = [
  // 0. 面数优化 · LOD（实时保型 QEM 减面）
  { path: 'optimize.level', label: 'QEM 减面强度', section: '面数优化 · LOD', kind: 'range', min: 0.0, max: 0.90, step: 0.01 },
  { path: 'optimize.facetStyle', label: '低模硬面晶面感', section: '面数优化 · LOD', kind: 'range', min: 0.0, max: 1.0, step: 0.02 },

  // 1. 通用比例与架构混搭
  { path: 'scale', label: '整体缩放', section: '通用与风格混搭', kind: 'range', min: 0.25, max: 3.0, step: 0.05 },
  {
    path: 'style.barkType', label: '树皮材质', section: '通用与风格混搭', kind: 'select',
    options: [
      { value: 'auto', label: '自动(随预设)' },
      { value: 'carved', label: '雕刻木皮' },
      { value: 'birch', label: '白桦横纹' },
      { value: 'smooth', label: '柔和光滑粘土' },
    ],
    appliesTo: ['tree', 'prop', 'diorama'],
  },
  {
    path: 'style.crownMode', label: '树冠拓扑', section: '通用与风格混搭', kind: 'select',
    options: [
      { value: 'auto', label: '自动(随预设)' },
      { value: 'fused', label: '一体融合云冠' },
      { value: 'clustered', label: '多簇云团盆景' },
      { value: 'conifer', label: '阶梯松裙' },
      { value: 'cypress', label: '火焰柏柱' },
      { value: 'bare', label: '无冠枯木' },
    ],
    appliesTo: ['tree'],
  },
  {
    path: 'material.subdivision', label: '网格细分', section: '通用与风格混搭', kind: 'select',
    options: [
      { value: 'low', label: '低模 (轻量)' },
      { value: 'medium', label: '标准粘土' },
      { value: 'high', label: '高精圆润' },
    ],
  },

  // 2. 树干与板根
  { path: 'trunk.height', label: '树干高度', section: '树干与板根', kind: 'range', min: 0.25, max: 3.0, step: 0.02, appliesTo: ['tree', 'clay-stump', 'clay-log', 'clay-log-pile', 'diorama'] },
  { path: 'trunk.radius', label: '树干粗细', section: '树干与板根', kind: 'range', min: 0.08, max: 1.2, step: 0.01, appliesTo: ['tree', 'clay-stump', 'clay-log', 'clay-log-pile', 'diorama'] },
  { path: 'trunk.forkHeight', label: '分叉高度', section: '树干与板根', kind: 'range', min: 0.35, max: 0.75, step: 0.01, appliesTo: ['tree', 'diorama'] },
  { path: 'trunk.lean', label: '主干弯曲倾角', section: '树干与板根', kind: 'range', min: 0.0, max: 0.35, step: 0.01, appliesTo: ['tree', 'diorama'] },
  { path: 'trunk.rootCount', label: '板根爪数', section: '树干与板根', kind: 'range', min: 4, max: 7, step: 1, appliesTo: ['tree', 'clay-stump', 'diorama'] },
  { path: 'trunk.rootSpread', label: '板根外展', section: '树干与板根', kind: 'range', min: 0.0, max: 1.4, step: 0.02, appliesTo: ['tree', 'clay-stump', 'diorama'] },
  { path: 'trunk.fluteDepth', label: '树干沟槽', section: '树干与板根', kind: 'range', min: 0.0, max: 1.0, step: 0.02, appliesTo: ['tree', 'clay-stump', 'clay-log', 'clay-log-pile', 'diorama'] },

  // 3. 分枝骨架
  { path: 'branches.levels', label: '分枝层级', section: '分枝骨架', kind: 'range', min: 1, max: 2, step: 1, appliesTo: ['tree', 'diorama'] },
  { path: 'branches.count', label: '主枝数量', section: '分枝骨架', kind: 'range', min: 3, max: 7, step: 1, appliesTo: ['tree', 'diorama'] },
  { path: 'branches.spread', label: '展枝张角', section: '分枝骨架', kind: 'range', min: 0.35, max: 1.0, step: 0.01, appliesTo: ['tree', 'diorama'] },
  { path: 'branches.arch', label: '枝条弧弯', section: '分枝骨架', kind: 'range', min: 0.0, max: 1.0, step: 0.01, appliesTo: ['tree', 'diorama'] },
  { path: 'branches.taper', label: '子枝收细比', section: '分枝骨架', kind: 'range', min: 0.45, max: 0.82, step: 0.01, appliesTo: ['tree', 'diorama'] },

  // 4. 树冠云团与 SDF 融合
  { path: 'canopy.spread', label: '树冠宽幅', section: '树冠云团 (SDF)', kind: 'range', min: 0.5, max: 1.6, step: 0.02, appliesTo: ['tree', 'shrub', 'clay-moss-mound', 'diorama'] },
  { path: 'canopy.height', label: '树冠高度', section: '树冠云团 (SDF)', kind: 'range', min: 0.45, max: 1.6, step: 0.02, appliesTo: ['tree', 'shrub', 'clay-moss-mound', 'diorama'] },
  { path: 'canopy.puffCount', label: '云团数量', section: '树冠云团 (SDF)', kind: 'range', min: 3, max: 28, step: 1, appliesTo: ['tree', 'shrub', 'clay-moss-mound', 'diorama'] },
  { path: 'canopy.fusionSmoothness', label: 'SDF 融合圆角', section: '树冠云团 (SDF)', kind: 'range', min: 0.02, max: 0.14, step: 0.005, appliesTo: ['tree', 'shrub', 'clay-moss-mound', 'diorama'] },
  { path: 'canopy.padFlatness', label: '云片扁平度', section: '树冠云团 (SDF)', kind: 'range', min: 0.45, max: 1.0, step: 0.01, appliesTo: ['tree', 'shrub', 'diorama'] },
  { path: 'canopy.dimpleStrength', label: '手捏凹凸肌理', section: '树冠云团 (SDF)', kind: 'range', min: 0.0, max: 1.0, step: 0.02, appliesTo: ['tree', 'shrub', 'clay-moss-mound', 'diorama'] },
  { path: 'canopy.lobeSoftness', label: '轮廓柔圆度', section: '树冠云团 (SDF)', kind: 'range', min: 0.0, max: 1.0, step: 0.02, appliesTo: ['tree', 'shrub', 'diorama'] },
  { path: 'canopy.accentBeads', label: '外围小云珠', section: '树冠云团 (SDF)', kind: 'range', min: 0, max: 14, step: 1, appliesTo: ['shrub', 'clay-floor-vignette'] },

  // 5. 松树与柏树形态
  { path: 'pine.tiers', label: '松树层数', section: '针叶松裙与柏柱', kind: 'range', min: 3, max: 8, step: 1, appliesTo: ['clay-pine', 'clay-forest-diorama', 'tree'] },
  { path: 'pine.lobes', label: '云瓣/棱条数', section: '针叶松裙与柏柱', kind: 'range', min: 5, max: 12, step: 1, appliesTo: ['clay-pine', 'clay-cypress', 'clay-forest-diorama', 'tree'] },
  { path: 'pine.boughFlare', label: '松裙外展', section: '针叶松裙与柏柱', kind: 'range', min: 0.3, max: 1.0, step: 0.02, appliesTo: ['clay-pine', 'clay-cypress', 'clay-forest-diorama', 'tree'] },
  { path: 'pine.droop', label: '松枝垂落度', section: '针叶松裙与柏柱', kind: 'range', min: 0.0, max: 1.0, step: 0.02, appliesTo: ['clay-pine', 'clay-forest-diorama', 'tree'] },
  { path: 'pine.taper', label: '锥尖收束比', section: '针叶松裙与柏柱', kind: 'range', min: 0.35, max: 1.0, step: 0.02, appliesTo: ['clay-pine', 'clay-forest-diorama', 'tree'] },
  { path: 'pine.lobePlumpness', label: '松瓣饱满度', section: '针叶松裙与柏柱', kind: 'range', min: 0.25, max: 1.0, step: 0.02, appliesTo: ['clay-pine', 'clay-forest-diorama', 'tree'] },
  { path: 'pine.tierGap', label: '层间阴影距', section: '针叶松裙与柏柱', kind: 'range', min: 0.2, max: 0.8, step: 0.02, appliesTo: ['clay-pine', 'clay-forest-diorama', 'tree'] },
  { path: 'style.cypressTwist', label: '柏柱螺旋扭转', section: '针叶松裙与柏柱', kind: 'range', min: -1.0, max: 1.0, step: 0.05, appliesTo: ['clay-cypress', 'tree'] },

  // 6. 树冠花果与底座生态配饰
  { path: 'decorations.canopyFlowers', label: '树冠 3D 花朵', section: '生态花果与底座配饰', kind: 'range', min: 0.0, max: 1.0, step: 0.02, appliesTo: ['tree', 'shrub'] },
  { path: 'decorations.canopyBerries', label: '树冠 3D 浆果', section: '生态花果与底座配饰', kind: 'range', min: 0.0, max: 1.0, step: 0.02, appliesTo: ['tree', 'shrub'] },
  { path: 'decorations.berrySize', label: '浆果大小', section: '生态花果与底座配饰', kind: 'range', min: 0.5, max: 1.8, step: 0.05, appliesTo: ['tree', 'shrub'] },
  { path: 'decorations.basePebbles', label: '底座卵石数', section: '生态花果与底座配饰', kind: 'range', min: 0, max: 6, step: 1, appliesTo: ['tree', 'shrub', 'prop'] },
  { path: 'decorations.baseMushrooms', label: '底座小蘑菇', section: '生态花果与底座配饰', kind: 'range', min: 0, max: 4, step: 1, appliesTo: ['tree', 'shrub', 'prop'] },
  { path: 'decorations.baseGrass', label: '底座草叶簇', section: '生态花果与底座配饰', kind: 'range', min: 0, max: 12, step: 1, appliesTo: ['tree', 'shrub', 'prop'] },

  // 7. 草蕨花朵与林地小品参数
  { path: 'foliage.leafThickness', label: '3D 叶片厚度', section: '草蕨与小品细调', kind: 'range', min: 0.2, max: 1.0, step: 0.02, appliesTo: ['plant', 'diorama'] },
  { path: 'foliage.bladeCount', label: '草叶/莲座片数', section: '草蕨与小品细调', kind: 'range', min: 4, max: 32, step: 1, appliesTo: ['plant', 'diorama'] },
  { path: 'foliage.sprigCount', label: '嫩枝株数', section: '草蕨与小品细调', kind: 'range', min: 0, max: 5, step: 1, appliesTo: ['clay-grass-sprig', 'clay-sprout', 'diorama'] },
  { path: 'style.fernFronds', label: '蕨叶羽枝数', section: '草蕨与小品细调', kind: 'range', min: 3, max: 12, step: 1, appliesTo: ['clay-fern'] },
  { path: 'style.cattailCount', label: '香蒲棒数', section: '草蕨与小品细调', kind: 'range', min: 1, max: 7, step: 1, appliesTo: ['clay-cattails'] },
  { path: 'flowers.density', label: '灌木花朵密度', section: '草蕨与小品细调', kind: 'range', min: 0.0, max: 1.0, step: 0.02, appliesTo: ['shrub', 'clay-floor-vignette', 'tree'] },
  { path: 'flowers.size', label: '花朵尺寸', section: '草蕨与小品细调', kind: 'range', min: 0.5, max: 1.6, step: 0.05, appliesTo: ['shrub', 'clay-floor-vignette', 'tree'] },
  { path: 'flowers.petalCount', label: '花瓣数量', section: '草蕨与小品细调', kind: 'range', min: 4, max: 7, step: 1, appliesTo: ['shrub', 'clay-floor-vignette', 'tree'] },
  { path: 'stump.rings', label: '截面年轮圈数', section: '草蕨与小品细调', kind: 'range', min: 2, max: 10, step: 1, appliesTo: ['clay-stump', 'clay-log', 'clay-log-pile', 'diorama'] },
  { path: 'stump.topBevel', label: '树桩皮缘厚度', section: '草蕨与小品细调', kind: 'range', min: 0.06, max: 0.24, step: 0.01, appliesTo: ['clay-stump', 'diorama'] },
  { path: 'style.woodLayers', label: '原木堆层数', section: '草蕨与小品细调', kind: 'range', min: 1, max: 4, step: 1, appliesTo: ['clay-log-pile'] },
  { path: 'pebbles.count', label: '卵石数量', section: '草蕨与小品细调', kind: 'range', min: 1, max: 7, step: 1, appliesTo: ['clay-pebbles', 'diorama'] },
  { path: 'pebbles.flatness', label: '卵石扁平度', section: '草蕨与小品细调', kind: 'range', min: 0.35, max: 0.95, step: 0.02, appliesTo: ['clay-pebbles', 'diorama'] },
  { path: 'style.mushroomCount', label: '蘑菇数量', section: '草蕨与小品细调', kind: 'range', min: 1, max: 6, step: 1, appliesTo: ['clay-mushrooms'] },
  { path: 'style.mushroomCapScale', label: '菇伞胖度', section: '草蕨与小品细调', kind: 'range', min: 0.6, max: 1.6, step: 0.05, appliesTo: ['clay-mushrooms'] },

  // 8. 粘土材质与全套色板
  { path: 'material.roughness', label: '哑光粗糙度', section: '粘土材质与全色板', kind: 'range', min: 0.76, max: 0.94, step: 0.01 },
  { path: 'material.aoStrength', label: '凹缝 AO 强度', section: '粘土材质与全色板', kind: 'range', min: 0.0, max: 1.0, step: 0.02 },
  { path: 'material.microGrain', label: '软陶微颗粒', section: '粘土材质与全色板', kind: 'range', min: 0.0, max: 1.0, step: 0.02 },
  { path: 'colors.primary', label: '叶面顶光色', section: '粘土材质与全色板', kind: 'color' },
  { path: 'colors.secondary', label: '叶面中调色', section: '粘土材质与全色板', kind: 'color' },
  { path: 'colors.deep', label: '叶底深影色', section: '粘土材质与全色板', kind: 'color' },
  { path: 'colors.bark', label: '树皮 / 菇帽色', section: '粘土材质与全色板', kind: 'color' },
  { path: 'colors.barkGroove', label: '树皮凹槽色', section: '粘土材质与全色板', kind: 'color' },
  { path: 'colors.cutWood', label: '截木 / 菇柄色', section: '粘土材质与全色板', kind: 'color' },
  { path: 'colors.cutWoodRing', label: '年轮纹色', section: '粘土材质与全色板', kind: 'color' },
  { path: 'colors.stone', label: '卵石灰度色', section: '粘土材质与全色板', kind: 'color' },
  { path: 'colors.flowerPetal', label: '花瓣主色', section: '粘土材质与全色板', kind: 'color' },
  { path: 'colors.flowerCore', label: '花蕊金黄色', section: '粘土材质与全色板', kind: 'color' },
  { path: 'colors.berry', label: '浆果 / 果实色', section: '粘土材质与全色板', kind: 'color' },
  { path: 'colors.accent', label: '樱粉 / 点缀色', section: '粘土材质与全色板', kind: 'color' },
] as const

/**
 * Strictly parses & clamps any JSON string or untrusted partial object into a valid,
 * NaN-free ClayAssetSpec. 100% backward-compatible with older ClayAssetSpec JSONs:
 * missing newer style/decorations/edits/blueprint fields safely inherit defaults,
 * and `archetype: 'clay-custom'` automatically activates `mode: 'blueprint'`.
 */
export function parseClaySpec(raw: unknown): ClayAssetSpec {
  let obj: Record<string, unknown>
  if (typeof raw === 'string') {
    try {
      obj = asRecord(JSON.parse(raw))
    } catch {
      return defaultClaySpec('clay-pine')
    }
  } else {
    obj = asRecord(raw)
  }

  const rawArch = typeof obj.archetype === 'string' ? obj.archetype : ''
  const isCustomAlias = rawArch === 'clay-custom'
  const aliased = LEGACY_ARCHETYPE_ALIAS[rawArch] ?? rawArch
  const archetype: ClayArchetype = isClayArchetype(aliased) ? aliased : 'clay-pine'
  const base = defaultClaySpec(archetype)

  const pine = asRecord(obj.pine)
  const canopy = asRecord(obj.canopy)
  const trunk = asRecord(obj.trunk)
  const branches = asRecord(obj.branches)
  const foliage = asRecord(obj.foliage)
  const flowers = asRecord(obj.flowers)
  const stump = asRecord(obj.stump)
  const pebbles = asRecord(obj.pebbles)
  const material = asRecord(obj.material)
  const optimize = asRecord(obj.optimize)
  const colors = asRecord(obj.colors)
  const style = asRecord(obj.style)
  const decorations = asRecord(obj.decorations)
  const edits = asRecord(obj.edits)
  const parsedBlueprint = parseClayBlueprint(obj.blueprint)
  const requestedMode: ClaySpecMode =
    obj.mode === 'blueprint' || (isCustomAlias && parsedBlueprint)
      ? 'blueprint'
      : 'parametric'

  return {
    archetype,
    mode: requestedMode === 'blueprint' && parsedBlueprint ? 'blueprint' : 'parametric',
    seed: clampInt(obj.seed, base.seed, 1, 999999),
    scale: clampFinite(obj.scale, base.scale, 0.25, 3.0),
    pine: {
      tiers: clampInt(pine.tiers, base.pine.tiers, 3, 8),
      lobes: clampInt(pine.lobes, base.pine.lobes, 5, 12),
      droop: clampFinite(pine.droop, base.pine.droop, 0.0, 1.0),
      taper: clampFinite(pine.taper, base.pine.taper, 0.35, 1.0),
      lobePlumpness: clampFinite(pine.lobePlumpness, base.pine.lobePlumpness, 0.25, 1.0),
      boughFlare: clampFinite(pine.boughFlare, base.pine.boughFlare, 0.3, 1.0),
      tierGap: clampFinite(pine.tierGap, base.pine.tierGap, 0.2, 0.8),
    },
    canopy: {
      puffCount: clampInt(canopy.puffCount, base.canopy.puffCount, 3, 28),
      accentBeads: clampInt(canopy.accentBeads, base.canopy.accentBeads, 0, 14),
      dimpleStrength: clampFinite(canopy.dimpleStrength, base.canopy.dimpleStrength, 0.0, 1.0),
      spread: clampFinite(canopy.spread, base.canopy.spread, 0.5, 1.6),
      height: clampFinite(canopy.height, base.canopy.height, 0.45, 1.6),
      padFlatness: clampFinite(canopy.padFlatness, base.canopy.padFlatness, 0.45, 1.0),
      lobeSoftness: clampFinite(canopy.lobeSoftness, base.canopy.lobeSoftness, 0.0, 1.0),
      fusionSmoothness: clampFinite(canopy.fusionSmoothness, base.canopy.fusionSmoothness, 0.02, 0.14),
    },
    trunk: {
      height: clampFinite(trunk.height, base.trunk.height, 0.25, 3.0),
      radius: clampFinite(trunk.radius, base.trunk.radius, 0.08, 1.2),
      rootCount: clampInt(trunk.rootCount, base.trunk.rootCount, 4, 7),
      rootSpread: clampFinite(trunk.rootSpread, base.trunk.rootSpread, 0.0, 1.4),
      fluteDepth: clampFinite(trunk.fluteDepth, base.trunk.fluteDepth, 0.0, 1.0),
      forkHeight: clampFinite(trunk.forkHeight, base.trunk.forkHeight, 0.35, 0.75),
      lean: clampFinite(trunk.lean, base.trunk.lean, 0.0, 0.35),
    },
    branches: {
      levels: clampInt(branches.levels, base.branches.levels, 1, 2),
      count: clampInt(branches.count, base.branches.count, 3, 7),
      spread: clampFinite(branches.spread, base.branches.spread, 0.35, 1.0),
      arch: clampFinite(branches.arch, base.branches.arch, 0.0, 1.0),
      taper: clampFinite(branches.taper, base.branches.taper, 0.45, 0.82),
    },
    foliage: {
      leafThickness: clampFinite(foliage.leafThickness, base.foliage.leafThickness, 0.2, 1.0),
      bladeCount: clampInt(foliage.bladeCount, base.foliage.bladeCount, 4, 32),
      sprigCount: clampInt(foliage.sprigCount, base.foliage.sprigCount, 0, 5),
    },
    flowers: {
      density: clampFinite(flowers.density, base.flowers.density, 0.0, 1.0),
      size: clampFinite(flowers.size, base.flowers.size, 0.5, 1.6),
      petalCount: clampInt(flowers.petalCount, base.flowers.petalCount, 4, 7),
    },
    stump: {
      rings: clampInt(stump.rings, base.stump.rings, 2, 10),
      topBevel: clampFinite(stump.topBevel, base.stump.topBevel, 0.06, 0.24),
    },
    pebbles: {
      count: clampInt(pebbles.count, base.pebbles.count, 1, 7),
      flatness: clampFinite(pebbles.flatness, base.pebbles.flatness, 0.35, 0.95),
    },
    material: {
      roughness: clampFinite(material.roughness, base.material.roughness, 0.76, 0.94),
      aoStrength: clampFinite(material.aoStrength, base.material.aoStrength, 0.0, 1.0),
      microGrain: clampFinite(material.microGrain, base.material.microGrain, 0.0, 1.0),
      subdivision: safeSubdivision(material.subdivision, base.material.subdivision),
    },
    optimize: {
      level: clampFinite(optimize.level, base.optimize.level, 0.0, 0.90),
      targetTriangles: clampInt(optimize.targetTriangles, base.optimize.targetTriangles, 100, 100000),
      preserveSeams: typeof optimize.preserveSeams === 'boolean' ? optimize.preserveSeams : base.optimize.preserveSeams,
      facetStyle: clampFinite(optimize.facetStyle, base.optimize.facetStyle, 0.0, 1.0),
    },
    colors: {
      primary: safeHex(colors.primary, base.colors.primary),
      secondary: safeHex(colors.secondary, base.colors.secondary),
      deep: safeHex(colors.deep, base.colors.deep),
      bark: safeHex(colors.bark, base.colors.bark),
      barkGroove: safeHex(colors.barkGroove, base.colors.barkGroove),
      cutWood: safeHex(colors.cutWood, base.colors.cutWood),
      cutWoodRing: safeHex(colors.cutWoodRing, base.colors.cutWoodRing),
      stone: safeHex(colors.stone, base.colors.stone),
      flowerPetal: safeHex(colors.flowerPetal, base.colors.flowerPetal),
      flowerCore: safeHex(colors.flowerCore, base.colors.flowerCore),
      berry: safeHex(colors.berry, base.colors.berry),
      accent: safeHex(colors.accent, base.colors.accent),
    },
    style: {
      barkType: safeBarkType(style.barkType, base.style.barkType),
      crownMode: safeCrownMode(style.crownMode, base.style.crownMode),
      cypressTwist: clampFinite(style.cypressTwist, base.style.cypressTwist, -1.0, 1.0),
      woodLayers: clampInt(style.woodLayers, base.style.woodLayers, 1, 4),
      mushroomCount: clampInt(style.mushroomCount, base.style.mushroomCount, 1, 6),
      mushroomCapScale: clampFinite(style.mushroomCapScale, base.style.mushroomCapScale, 0.6, 1.6),
      cattailCount: clampInt(style.cattailCount, base.style.cattailCount, 1, 7),
      fernFronds: clampInt(style.fernFronds, base.style.fernFronds, 3, 12),
    },
    decorations: {
      canopyFlowers: clampFinite(decorations.canopyFlowers, base.decorations.canopyFlowers, 0.0, 1.0),
      canopyBerries: clampFinite(decorations.canopyBerries, base.decorations.canopyBerries, 0.0, 1.0),
      berrySize: clampFinite(decorations.berrySize, base.decorations.berrySize, 0.5, 1.8),
      basePebbles: clampInt(decorations.basePebbles, base.decorations.basePebbles, 0, 6),
      baseMushrooms: clampInt(decorations.baseMushrooms, base.decorations.baseMushrooms, 0, 4),
      baseGrass: clampInt(decorations.baseGrass, base.decorations.baseGrass, 0, 12),
    },
    edits: {
      branches: parseBranchEdits(edits.branches),
      lobes: parseLobeEdits(edits.lobes),
    },
    ...(parsedBlueprint ? { blueprint: parsedBlueprint } : {}),
  }
}
