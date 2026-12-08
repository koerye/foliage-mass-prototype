// Curated reusable diorama assets & built-in Scene Assembly Showcase Case:
//   1. 林间白桦孤树地块 (birch-meadow — updated to user's saved customized scene)
import type { AssemblyEcoFilter } from '../ecology'
import { rockPresetSpec, type RockSpec } from '../rock/spec'
import { presetSpec, type TreeSpec } from '../tree/spec'
import case1BirchMeadowRaw from './case1-birch-meadow.json'
import {
  createRockC2Item, createRockItem, createTreeItem, createWallHostItem, defaultGrassRvtSpec, defaultGroundSpec,
  defaultPolyCRockSpec, defaultWallHostSpec, parseAssemblyScene,
  type AssemblyCategory, type AssemblyItem, type AssemblySceneSpec,
} from './spec'

export interface CuratedAssetTemplate {
  id: string
  name: string
  subtitle: string
  category: AssemblyCategory
  ecoCategory?: AssemblyEcoFilter
  create: () => AssemblyItem
}

export interface BuiltInAssemblyCase {
  id: string
  name: string
  subtitle: string
  tag: string
  thumbnail?: string
  ecoCategories?: AssemblyEcoFilter[]
  build: () => AssemblySceneSpec
}

// ============================================================================
// Reusable Stylized Assets (Ref 1 & Ref 2)
// ============================================================================

/** Ref 1 Hero Tree: tall open-crowned woodland broadleaf with bright birch-white lower trunk,
 *  visible dark mossy Y-fork branches, and 4-lobe sunlit Ghibli emerald cloud clusters. */
export function makeBirchHeroTreeSpec(seed = 4108): TreeSpec {
  const s = presetSpec('broadleaf-open', seed)
  s.name = '林间白桦孤树'
  s.trunk = {
    ...s.trunk,
    height: 7.35,
    radius: .235,
    taper: 1.15,
    flare: .29,
    flareHeight: 0.68,
    gnarl: 0.26,
    surfaceRoots: 0,
    lean: .18,
    wobble: .12,
    barkColor: '#4a5747',
    barkStyle: 'birch',
    treeForm: 'meadow-birch',
    barkScale: 1.05,
    barkDetail: 0.72,
    barkMoss: 0.47,
    barkMossColor: '#5ea142',
    barkRootAO: 0.06,
    forkHeight: .46,
    spine: [
      [0, 0, 0],
      [-0.03, 0.72, 0.02],
      [-0.08, 1.52, 0.04],
      [-0.12, 2.38, 0.03],
      [-.17, 3.25, -.02],
      [-.24, 4.15, .06],
    ],
  }
  s.crown = {
    base: .46,
    top: 1.0,
    width: 1.98,
    depth: 0.88,
    roundness: 2.25,
    topBias: 1.22,
    coneShape: 1.08,
    irregularity: 0.42,
    canopyLift: 0.08,
    padFlatten: 0.31,
  }
  s.branches = {
    ...s.branches,
    count: 5,
    startHeight: 0.48,
    heightSpan: 0.50,
    azimuthOffset: 18,
    angle: 34,
    angleTop: 70,
    reach: 1.06,
    lengthVariance: 0.26,
    curvature: 0.34,
    droop: 0.08,
    radiusRatio: .76,
    childCount: 2,
    childStart: 0.42,
    childAngle: 46,
    childLength: 0.4,
    childDroop: 0.06,
    deadCount: 1,
  }
  s.leaves = {
    ...s.leaves,
    cardType: 'cross',
    leafSize: .73,
    leafSizeVariance: 0.26,
    leafAspect: 1.04,
    leafPivot: 0.50,
    twigFrequency: 2.1,
    twigStart: 0.42,
    twigEnd: 1.0,
    twigLength: 0.46,
    leavesPerTwig: 5,
    tipLeaves: 2,
    limbLeafFrequency: 0.65,
    clumpFill: 7.4,
    clumpFillScale: 1.0,
    clumpFillDepth: 0.44,
    clumpScale: .96,
    pruneOuter: 1.35,
    pruneInner: 0,
    faceOutward: 0.78,
    upAlign: 0.14,
    randomRoll: 55,
    randomTilt: 24,
    leafFold: 0.22,
    leafCurl: -0.10,
    normalSource: 'clumps',
    normalSpherize: 0.90,
    tintInner: '#3a5647',
    tintOuter: '#70bb5a',
    tintVariance: 0.09,
    aoStrength: 0.25,
    alphaCutoff: 0.40,
    leafSeed: seed + 17,
  }
  s.shading = {
    ...s.shading,
    leafStyle: 'painted',
    colorMass: 0.98,
    translucency: 0.20,
    rimLight: 0.12,
    shadowShift: 0.38,
    topWarmth: 0.32,
    softSelfShadow: true,
    petals: 0,
  }
  // A small lift at the tip and the two exposed sides stagger the paint masses.
  s.handles = [
    { id: 1, kind: 'shape', anchor: [-.42, 6.95, -.35], offset: [-.08, .17, .04], radius: 1.45 },
    { id: 2, kind: 'shape', anchor: [-1.65, 5.7, -.18], offset: [-.12, .07, .13], radius: 1.20 },
    { id: 3, kind: 'shape', anchor: [.91, 4.22, .30], offset: [.08, .04, .02], radius: 1.15 },
  ]
  return s
}

/** Ref 2 Hero Deadwood Snag: zero-leaf gaunt split trunk with sharp angular dry forks. */
export function makeDeadSnagSpec(seed = 7321, tall = true): TreeSpec {
  const s = presetSpec('broadleaf-open', seed)
  s.name = tall ? '枯木分叉残桩' : '斜伸矮枯枝'
  s.trunk = {
    ...s.trunk,
    height: tall ? 3.15 : 1.85,
    radius: tall ? .26 : .11,
    taper: .72,
    flare: tall ? 0.45 : 0.24,
    flareHeight: 0.44,
    gnarl: 0.48,
    surfaceRoots: tall ? 3 : 0,
    barkColor: '#796653',
    barkScale: 1.25,
    barkDetail: 0.85,
    barkMoss: 0.08,
    barkRootAO: 0.32,
    forkHeight: 0.38,
  }
  s.crown = {
    base: 0.38,
    top: 1.0,
    width: tall ? 1.55 : 1.15,
    depth: 0.82,
    roundness: 1.6,
    topBias: 1.0,
    coneShape: 1.0,
    irregularity: 0.55,
    canopyLift: 0.3,
    padFlatten: 0.0,
  }
  s.branches = {
    ...s.branches,
    count: tall ? 5 : 3,
    startHeight: 0.36,
    heightSpan: 0.56,
    azimuthOffset: tall ? 24 : 58,
    angle: 34,
    angleTop: 56,
    reach: 0.96,
    lengthVariance: 0.34,
    curvature: 0.32,
    droop: -0.05,
    radiusRatio: 0.54,
    childCount: 0,
    childStart: 0.44,
    childAngle: 42,
    childLength: 0.52,
    childDroop: -0.06,
    deadCount: tall ? 1 : 0,
  }
  // Zero leaves -> pure crisp deadwood skeleton!
  s.leaves = {
    ...s.leaves,
    twigFrequency: 0,
    twigLength: 0.05,
    leavesPerTwig: 0,
    tipLeaves: 0,
    limbLeafFrequency: 0,
    clumpFill: 0,
  }
  s.shading = {
    ...s.shading,
    petals: 0,
  }
  return s
}

/** Lush stylized shrub (variant: 'deep-forest' for Ref 1 backdrop or 'ghibli-lime' for Ref 2 hero bush). */
export function makeDioramaShrubSpec(variant: 'deep-forest' | 'ghibli-lime', seed = 2241): TreeSpec {
  const s = presetSpec('shrub-round', seed)
  const isDeep = variant === 'deep-forest'
  s.name = isDeep ? '林下暗绿灌丛' : '岩前鲜绿灌木丛'
  s.trunk = {
    ...s.trunk,
    height: isDeep ? 1.38 : 1.58,
    radius: 0.055,
    flare: 0.20,
    barkColor: '#4e4234',
  }
  s.crown = {
    ...s.crown,
    base: 0.05,
    top: 1.0,
    width: isDeep ? 1.25 : 1.38,
    depth: 0.92,
    roundness: 2.15,
    topBias: 1.15,
    irregularity: 0.42,
    canopyLift: 0.14,
    padFlatten: 0.22,
  }
  s.branches = {
    ...s.branches,
    count: 6,
    childCount: 2,
    angle: 38,
    angleTop: 64,
  }
  s.leaves = {
    ...s.leaves,
    cardType: 'cross',
    leafSize: isDeep ? 0.56 : 0.62,
    leafSizeVariance: 0.28,
    leafPivot: 0.22,
    twigFrequency: 4.0,
    twigLength: 0.34,
    leavesPerTwig: 5,
    pruneOuter: 1.32,
    pruneInner: 0,
    clumpFill: isDeep ? 6.8 : 7.4,
    clumpFillScale: 1.18,
    clumpFillDepth: 0.48,
    clumpScale: 1.05,
    normalSource: 'clumps',
    normalSpherize: 0.88,
    tintInner: isDeep ? '#263e36' : '#254a2f',
    tintOuter: isDeep ? '#4f7c54' : '#7eb04e',
    tintVariance: 0.14,
    aoStrength: 0.32,
    alphaCutoff: 0.40,
    leafSeed: seed + 9,
  }
  s.shading = {
    ...s.shading,
    leafStyle: 'bush',
    translucency: isDeep ? 0.22 : 0.38,
    rimLight: isDeep ? 0.20 : 0.34,
    shadowShift: isDeep ? 0.55 : 0.32,
    topWarmth: isDeep ? 0.22 : 0.48,
    softSelfShadow: true,
    petals: 0,
  }
  return s
}

/** Ref 1 Pale Cool-Gray Faceted Boulder (sharp planar faces, bright cool top, soft teal-gray shadow). */
export function makePaleMeadowBoulderSpec(seed = 5012, flat = false): RockSpec {
  const r = rockPresetSpec('boulder-slab')
  r.seed = seed
  r.name = flat ? '路边冷灰踏石板' : '冷灰白切面主石'
  r.style = 'painterly'
  r.shape = {
    width: flat ? 1.35 : 1.62,
    height: flat ? 0.26 : 0.84,
    depth: flat ? 0.96 : 1.18,
    facetCount: flat ? 10 : 12,
    flatness: flat ? 0.88 : 0.78,
    bevel: 0.042,
    asymmetry: 0.48,
    taperTop: flat ? 0.08 : 0.24,
    bottomFlat: 0.92,
  }
  r.detail = {
    subdivisions: 1,
    chisel: 0.22,
    undulation: 0.16,
    cracks: 0.14,
    sharpness: 0.78,
  }
  r.shading = {
    baseColor: '#b3c3b9',
    shadowColor: '#526c5c',
    edgeColor: '#f5f8f9',
    edgeWear: 0.44,
    edgeBreakup: 0.34,
    cavityAO: .46,
    facetVariation: 0.36,
    roughness: 0.86,
    grain: 0.16,
  }
  r.top = { mode: 'none', color: '#cbb67b', coverage: 0, softness: 0.2 }
  r.cluster = { count: 1, spread: 0.8, scaleDecay: 0.5 }
  return r
}

/** Ref 2 Heavy Blocky Warm-Gray Monolith Boulder (crisp stratified planes, sculpted cracks). */
export function makeWarmMonolithRockSpec(
  seed = 8401,
  variant: 'monolith' | 'slab' | 'accent' = 'monolith',
): RockSpec {
  const r = rockPresetSpec('boulder-chiseled')
  r.seed = seed
  r.name = variant === 'monolith' ? '方正暖灰主巨岩' : variant === 'slab' ? '草径长扁石板' : '灰褐草地配石'
  r.style = 'painterly'
  r.shape = variant === 'monolith'
    ? {
        width: 2.55,
        height: 1.68,
        depth: 2.15,
        facetCount: 9,
        flatness: 0.86,
        bevel: 0.045,
        asymmetry: 0.38,
        taperTop: 0.16,
        bottomFlat: 0.94,
      }
    : variant === 'slab'
      ? {
          width: 1.68,
          height: 0.52,
          depth: 0.96,
          facetCount: 10,
          flatness: 0.84,
          bevel: 0.04,
          asymmetry: 0.44,
          taperTop: 0.14,
          bottomFlat: 0.92,
        }
      : {
          width: 1.05,
          height: 0.58,
          depth: 0.82,
          facetCount: 11,
          flatness: 0.74,
          bevel: 0.05,
          asymmetry: 0.52,
          taperTop: 0.22,
          bottomFlat: 0.88,
        }
  r.detail = {
    subdivisions: variant === 'monolith' ? 2 : 1,
    chisel: 0.36,
    undulation: 0.22,
    cracks: variant === 'monolith' ? 0.52 : 0.34,
    sharpness: 0.82,
  }
  r.shading = {
    baseColor: '#a9a699',
    shadowColor: '#5c5c55',
    edgeColor: '#d4d2c7',
    edgeWear: 0.46,
    edgeBreakup: 0.40,
    cavityAO: 0.48,
    facetVariation: 0.42,
    roughness: 0.90,
    grain: 0.34,
  }
  r.top = { mode: 'none', color: '#8f9e52', coverage: 0, softness: 0.25 }
  r.cluster = { count: 1, spread: 0.9, scaleDecay: 0.55 }
  return r
}

/** Stylized painterly grass clump (for tucking around tree roots, boulder bases & path borders). */
export function makeMeadowGrassSpec(seed = 3102, lush = true): TreeSpec {
  const s = presetSpec('grass-clump', seed)
  s.name = lush ? '翠绿林间细草簇' : '路缘短草簇'
  s.ground = {
    ...s.ground,
    mode: 'blade',
    count: lush ? 56 : 38,
    length: lush ? .34 : .26,
    lengthVariance: 0.46,
    width: 0.055,
    spread: lush ? 0.68 : 0.54,
    lean: 28,
    arch: 0.36,
    tintBase: '#276d38',
    tintTip: '#8be05c',
    tintVariance: 0.16,
    aoStrength: 0.18,
  }
  return s
}

/** Stylized meadow wildflower cluster (white daisies or warm yellow buttercups, with alpha stem leaves). */
export function makeMeadowFlowersSpec(
  variant: 'tall-white' | 'low-white' | 'low-yellow',
  seed = 6201,
  count = 18,
  spread = 0.85,
): TreeSpec {
  const s = presetSpec('flowerbed-stemmed', seed)
  const isTall = variant === 'tall-white'
  const isYellow = variant === 'low-yellow'
  s.name = isTall ? '高茎野白花簇' : isYellow ? '草径小黄花簇' : '野白花带'
  s.flowerbed = {
    ...s.flowerbed,
    withStems: true,
    layout: 'cluster',
    count,
    spread,
    height: isTall ? 0.44 : isYellow ? 0.11 : 0.16,
    heightVariance: 0.42,
    lean: 22,
    bend: 0.28,
    stemRadius: isTall ? 0.011 : 0.0085,
    stemLeaves: isTall ? 2 : 1,
    stemLeafSize: isTall ? 0.13 : 0.09,
    flowerSize: isTall ? 0.14 : isYellow ? 0.105 : 0.115,
    flowerSizeVariance: 0.32,
    headTilt: 32,
    tintInner: isYellow ? '#f5b828' : '#e6efe4',
    tintOuter: isYellow ? '#fff068' : '#ffffff',
    stemTint: isTall ? '#2f7240' : '#409146',
    tintVariance: 0.08,
    alphaCutoff: 0.38,
  }
  s.shading = {
    ...s.shading,
    petals: 0,
  }
  return s
}

// ============================================================================
// Reusable Asset Palette Catalog (available for unlimited placement in Assembly Studio)
// ============================================================================

export const curatedAssemblyAssets: CuratedAssetTemplate[] = [
  {
    id: 'curated-birch-hero',
    name: '林间白桦孤树',
    subtitle: '参考图1主树 · 灰白下干 Y 叉翠绿云冠',
    category: 'tree',
    create: () => createTreeItem(makeBirchHeroTreeSpec(4108), {
      name: '林间白桦孤树',
      category: 'tree',
      barkStyle: 'birch',
      treeForm: 'meadow-birch',
    }),
  },
  {
    id: 'curated-dead-snag',
    name: '枯木分叉残桩',
    subtitle: '参考图2枯木 · 无叶硬朗分叉树桩',
    category: 'deadwood',
    create: () => createTreeItem(makeDeadSnagSpec(7321, true), {
      name: '枯木分叉残桩',
      category: 'deadwood',
    }),
  },
  {
    id: 'curated-dead-twig',
    name: '斜伸矮枯枝',
    subtitle: '参考图2配景 · 纤细斜出枯枝',
    category: 'deadwood',
    create: () => createTreeItem(makeDeadSnagSpec(7399, false), {
      name: '斜伸矮枯枝',
      category: 'deadwood',
    }),
  },
  {
    id: 'curated-ghibli-shrub',
    name: '岩前鲜绿灌木丛',
    subtitle: '参考图2灌木 · 亮黄绿吉卜力蓬松灌丛',
    category: 'shrub',
    create: () => createTreeItem(makeDioramaShrubSpec('ghibli-lime', 2241), {
      name: '岩前鲜绿灌木丛',
      category: 'shrub',
    }),
  },
  {
    id: 'curated-forest-shrub',
    name: '林下暗绿灌丛',
    subtitle: '参考图1配景 · 深青绿低矮背景灌丛',
    category: 'shrub',
    create: () => createTreeItem(makeDioramaShrubSpec('deep-forest', 2109), {
      name: '林下暗绿灌丛',
      category: 'shrub',
    }),
  },
  {
    id: 'curated-pale-boulder',
    name: '冷灰白切面主石',
    subtitle: '参考图1主石 · 亮冷灰赛璐璐切面岩',
    category: 'rock',
    create: () => createRockItem(makePaleMeadowBoulderSpec(5012, false), {
      name: '冷灰白切面主石',
    }),
  },
  {
    id: 'curated-warm-monolith',
    name: '方正暖灰主巨岩',
    subtitle: '参考图2主岩 · 块面硬朗厚重方岩',
    category: 'rock',
    create: () => createRockItem(makeWarmMonolithRockSpec(8401, 'monolith'), {
      name: '方正暖灰主巨岩',
    }),
  },
  {
    id: 'curated-path-slab',
    name: '草径长扁石板',
    subtitle: '参考图2配石 · 嵌草长条灰褐石板',
    category: 'rock',
    create: () => createRockItem(makeWarmMonolithRockSpec(8422, 'slab'), {
      name: '草径长扁石板',
    }),
  },
  {
    id: 'curated-tall-white-flowers',
    name: '高茎野白花簇',
    subtitle: '参考图1花卉 · 灌木旁高挑细茎小白花',
    category: 'flower',
    create: () => createTreeItem(makeMeadowFlowersSpec('tall-white', 6201, 14, 0.58), {
      name: '高茎野白花簇',
      category: 'flower',
    }),
  },
  {
    id: 'curated-low-white-flowers',
    name: '草径野白花带',
    subtitle: '参考图1/2 · 岩脚与路缘点缀白花',
    category: 'flower',
    create: () => createTreeItem(makeMeadowFlowersSpec('low-white', 6240, 24, 1.15), {
      name: '草径野白花带',
      category: 'flower',
    }),
  },
  {
    id: 'curated-low-yellow-flowers',
    name: '路边小黄花簇',
    subtitle: '参考图1/2 · 明亮暖黄草地小花',
    category: 'flower',
    create: () => createTreeItem(makeMeadowFlowersSpec('low-yellow', 6288, 16, 0.82), {
      name: '路边小黄花簇',
      category: 'flower',
    }),
  },
  {
    id: 'curated-meadow-grass',
    name: '翠绿林间细草簇',
    subtitle: '参考图1/2 · 柔和修长实体草叶片',
    category: 'grass',
    create: () => createTreeItem(makeMeadowGrassSpec(3102, true), {
      name: '翠绿林间细草簇',
      category: 'grass',
    }),
  },
  {
    id: 'curated-vine-lush',
    name: '常春藤 · 浓密垂蔓',
    subtitle: '攀爬藤蔓 · 紧贴宿主 · 瀑布叠叶与卷须',
    category: 'vine',
    ecoCategory: 'vine',
    create: () => createTreeItem(presetSpec('vine-lush-ivy', 5101), {
      name: '常春藤 · 浓密垂蔓',
      category: 'vine',
    }),
  },
  {
    id: 'curated-vine-creeper',
    name: '花叶交织攀爬藤',
    subtitle: '攀爬藤蔓 · 翠叶与粉红五瓣小花点缀',
    category: 'vine',
    ecoCategory: 'vine',
    create: () => createTreeItem(presetSpec('vine-mixed-creeper', 5202), {
      name: '花叶交织攀爬藤',
      category: 'vine',
    }),
  },
  {
    id: 'curated-vine-wall-host',
    name: '风化砖石老墙',
    subtitle: '攀爬宿主 · 错缝石块 · 阶梯基座与压顶石板',
    category: 'scene',
    ecoCategory: 'vine',
    create: () => createWallHostItem(defaultWallHostSpec({ seed: 4107 }), {
      name: '风化砖石老墙',
      category: 'scene',
    }),
  },
  {
    id: 'curated-vine-architectural-ivy',
    name: '常春藤 · 欧式山墙垂藤',
    subtitle: '建筑常春藤 · 檐垂+攀墙双源 · 多叶枝簇与拱窗框饰',
    category: 'vine',
    ecoCategory: 'vine',
    create: () => createTreeItem(presetSpec('vine-architectural-ivy', 5501), {
      name: '常春藤 · 欧式山墙垂藤',
      category: 'vine',
    }),
  },
  {
    id: 'curated-vine-gable-drape',
    name: '常春藤 · 檐下垂瀑',
    subtitle: '建筑常春藤 · 自山墙屋檐自然垂挂的错落常春藤垂帘',
    category: 'vine',
    ecoCategory: 'vine',
    create: () => createTreeItem(presetSpec('vine-gable-drape', 5502), {
      name: '常春藤 · 檐下垂瀑',
      category: 'vine',
    }),
  },
  {
    id: 'curated-vine-timber-facade',
    name: '欧式半木构山墙',
    subtitle: '蒙德建筑宿主 · 奶油灰泥 · 弧形木撑 · 陶瓦屋檐与哥特拱窗',
    category: 'scene',
    ecoCategory: 'vine',
    create: () => createWallHostItem(defaultWallHostSpec({
      style: 'timber-facade',
      name: '欧式半木构山墙',
      width: 3.8,
      height: 3.9,
      thickness: 0.50,
      seed: 5110,
    }), {
      name: '欧式半木构山墙',
      category: 'scene',
    }),
  },
]

// ============================================================================
// Built-in Diorama Showcase Case (Ref 1 — User-Saved Edition)
// ============================================================================

export function buildBirchMeadowCase(): AssemblySceneSpec {
  return parseAssemblyScene(case1BirchMeadowRaw)
}

export function buildUnderwaterReefCase(): AssemblySceneSpec {
  const kelpTall = presetSpec('underwater-kelp-tall', 4101)
  const kelpBroad = presetSpec('underwater-kelp-broad', 4102)
  const kelpSand = presetSpec('underwater-kelp-sand', 4103)
  const coralPink = presetSpec('underwater-coral-pink', 4202)
  const coralViolet = presetSpec('underwater-coral-violet', 4203)
  const coralVermilion = presetSpec('underwater-coral-vermilion', 4204)
  const coralGreen = presetSpec('underwater-coral-green', 4201)
  const spongeBlue = presetSpec('underwater-sponge-blue', 4301)
  const spongeOrange = presetSpec('underwater-sponge-orange', 4302)
  const spongePurple = presetSpec('underwater-sponge-purple', 4303)

  const rockMain = makePaleMeadowBoulderSpec(9101, false)
  rockMain.name = '浅海礁石主岩'
  rockMain.shading = {
    ...rockMain.shading,
    baseColor: '#5f6f7c',
    shadowColor: '#263644',
    edgeColor: '#92a5b4',
  }
  const rockAccent = makePaleMeadowBoulderSpec(9102, true)
  rockAccent.name = '海床平卧礁石'
  rockAccent.shading = {
    ...rockAccent.shading,
    baseColor: '#6a7882',
    shadowColor: '#2e3c48',
    edgeColor: '#9eb0bc',
  }

  return parseAssemblyScene({
    version: 1,
    name: '珊瑚海草水底群落',
    description: '暖沙海床上由带状海草、分枝珊瑚与管状海绵构成的浅海珊瑚礁水底生态展示场景',
    backdrop: 'underwater',
    lighting: 'underwater',
    wind: true,
    cameraPreset: 'illustration',
    ground: defaultGroundSpec({
      style: 'diorama-meadow',
      size: 6.4,
      thickness: 0.24,
      grassColor: '#d9b574',
      grassHighlight: '#f3d89c',
      grassShadow: '#8c6b42',
      pathLayout: 'none',
      seed: 3042,
      builtInTurf: false,
    }),
    rvt: defaultGrassRvtSpec({ mode: 'off' }),
    items: [
      createTreeItem(kelpTall, {
        id: 'reef-kelp-rear-left',
        name: '高挑带状海带丛',
        category: 'aquatic',
        position: [-1.85, 0, -1.45],
        rotation: [0, 0.35, 0],
        scale: [1.55, 1.65, 1.55],
      }),
      createTreeItem(kelpBroad, {
        id: 'reef-kelp-rear-right',
        name: '阔叶波纹海带丛',
        category: 'aquatic',
        position: [1.85, 0, -1.25],
        rotation: [0, -0.45, 0],
        scale: [1.45, 1.50, 1.45],
      }),
      createTreeItem(kelpSand, {
        id: 'reef-kelp-sand-left',
        name: '金沙丘海草簇',
        category: 'aquatic',
        position: [-1.65, 0, 1.05],
        rotation: [0, 0.55, 0],
        scale: [1.30, 1.30, 1.30],
      }),
      createTreeItem(coralPink, {
        id: 'reef-coral-pink-hero',
        name: '主景珊瑚粉枝',
        category: 'aquatic',
        position: [-0.10, 0, -0.25],
        rotation: [0, 0.15, 0],
        scale: [1.60, 1.60, 1.60],
      }),
      createTreeItem(coralViolet, {
        id: 'reef-coral-violet',
        name: '紫罗兰鹿角珊瑚',
        category: 'aquatic',
        position: [-1.35, 0, -0.35],
        rotation: [0, 0.55, 0],
        scale: [1.35, 1.35, 1.35],
      }),
      createTreeItem(coralVermilion, {
        id: 'reef-coral-vermilion',
        name: '朱红密枝珊瑚',
        category: 'aquatic',
        position: [1.35, 0, -0.10],
        rotation: [0, -0.42, 0],
        scale: [1.38, 1.38, 1.38],
      }),
      createTreeItem(coralGreen, {
        id: 'reef-coral-green',
        name: '翠绿分枝珊瑚',
        category: 'aquatic',
        position: [0.65, 0, -1.35],
        rotation: [0, -0.20, 0],
        scale: [1.42, 1.42, 1.42],
      }),
      createTreeItem(spongeBlue, {
        id: 'reef-sponge-blue',
        name: '蔚蓝管状海绵簇',
        category: 'aquatic',
        position: [0.85, 0, 1.15],
        rotation: [0, -0.32, 0],
        scale: [1.40, 1.40, 1.40],
      }),
      createTreeItem(spongeOrange, {
        id: 'reef-sponge-orange',
        name: '暖橙管状海绵簇',
        category: 'aquatic',
        position: [-0.55, 0, 1.25],
        rotation: [0, 0.25, 0],
        scale: [1.32, 1.32, 1.32],
      }),
      createTreeItem(spongePurple, {
        id: 'reef-sponge-purple',
        name: '紫晶管状海绵簇',
        category: 'aquatic',
        position: [1.95, 0, 0.95],
        rotation: [0, -0.75, 0],
        scale: [1.26, 1.26, 1.26],
      }),
      createRockItem(rockMain, {
        id: 'reef-rock-rear',
        name: '浅海礁石主岩',
        position: [-0.75, 0, -1.65],
        rotation: [0, 0.42, 0],
        scale: [1.10, 1.00, 1.05],
      }),
      createRockItem(rockAccent, {
        id: 'reef-rock-front',
        name: '海床平卧礁石',
        position: [0.20, 0, 1.85],
        rotation: [0, -0.28, 0],
        scale: [1.05, 0.85, 0.95],
      }),
    ],
  })
}

export function makeVineHeroTreeSpec(seed = 5201): TreeSpec {
  const s = presetSpec('broadleaf-open', seed)
  s.name = '盘根暖棕古树'
  s.trunk = {
    ...s.trunk,
    height: 5.2,
    radius: 0.42,
    taper: 1.05,
    flare: 0.95,
    flareLobes: 6,
    flareHeight: 1.05,
    surfaceRoots: 6,
    wobble: 0.16,
    lean: 0.08,
    gnarl: 0.32,
    forkHeight: 0.62,
    barkColor: '#69472b',
    barkDetail: 0.72,
    barkRootAO: 0.42,
    barkMoss: 0.18,
    barkMossColor: '#4a6e32',
    barkStyle: 'driftwood',
  }
  s.crown = {
    ...s.crown,
    base: 0.56,
    top: 1.06,
    width: 1.55,
    canopyLift: 0.24,
  }
  s.branches = {
    ...s.branches,
    count: 5,
    reach: 0.56,
    childCount: 2,
  }
  s.leaves = {
    ...s.leaves,
    clumpFill: 0.72,
    tintInner: '#285c30',
    tintOuter: '#6fb54b',
  }
  s.shading = {
    ...s.shading,
    leafStyle: 'painted',
    colorMass: 0.85,
  }
  return s
}

export function buildVineTreeCase(): AssemblySceneSpec {
  const hostTree = makeVineHeroTreeSpec(5201)
  const vineSpec = presetSpec('vine-mixed-creeper', 5202)
  vineSpec.name = '古树盘根攀爬藤'
  vineSpec.vine = {
    ...vineSpec.vine!,
    hostKind: 'none',
    strandCount: 5,
    stemRadius: 0.025,
    tipTaper: 0.26,
    stemTwist: 0.84,
    wrapTightness: 0.92,
    surfaceClearance: 0.36,
    tendrilCount: 8,
    leafSparsity: 0.12,
    leafSize: 0.15,
    clumpiness: 0.78,
    flowerDensity: 0.24,
    flowerSize: 0.095,
    flowerColor: '#e8487c',
    flowerCenterColor: '#ffd44d',
    stemColorBase: '#355c24',
    stemColorTip: '#7dc744',
    leafTintInner: '#2e6b34',
    leafTintOuter: '#d9f298',
  }

  return parseAssemblyScene({
    version: 1,
    name: '古树盘根缠藤',
    description: '暖棕宽根古树与多股盘绕攀爬藤蔓、错落翠绿叶簇与洋红小花点缀（对照参考风格图）',
    backdrop: 'diorama-dark',
    lighting: 'ghibli',
    wind: true,
    cameraPreset: 'illustration',
    ground: defaultGroundSpec({
      style: 'diorama-meadow',
      size: 6.2,
      thickness: 0.22,
      grassColor: '#365838',
      grassHighlight: '#5f8a48',
      grassShadow: '#1e3322',
      pathLayout: 'none',
      seed: 5201,
      builtInTurf: false,
    }),
    rvt: defaultGrassRvtSpec({ mode: 'root-blend', strength: 0.85 }),
    items: [
      createTreeItem(hostTree, {
        id: 'vine-tree-host',
        name: '盘根暖棕古树',
        category: 'tree',
        barkStyle: 'driftwood',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      }),
      createTreeItem(vineSpec, {
        id: 'vine-tree-creeper',
        name: '古树盘根攀爬藤',
        category: 'vine',
        hostItemId: 'vine-tree-host',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      }),
      createTreeItem(makeMeadowGrassSpec(5211, true), {
        id: 'vine-tree-grass-l',
        name: '根际细草丛左',
        category: 'grass',
        position: [-1.15, 0, 0.85],
        rotation: [0, 0.4, 0],
        scale: [0.95, 0.95, 0.95],
      }),
      createTreeItem(makeMeadowGrassSpec(5212, false), {
        id: 'vine-tree-grass-r',
        name: '根际细草丛右',
        category: 'grass',
        position: [1.10, 0, 0.78],
        rotation: [0, -0.5, 0],
        scale: [0.90, 0.90, 0.90],
      }),
      createTreeItem(makeMeadowFlowersSpec('low-white', 5213, 14, 0.72), {
        id: 'vine-tree-flowers',
        name: '林下野白花簇',
        category: 'flower',
        position: [-0.85, 0, 1.35],
        rotation: [0, 0.25, 0],
        scale: [0.85, 0.85, 0.85],
      }),
    ],
  })
}

export function buildVineRockCase(): AssemblySceneSpec {
  const rockHost = defaultPolyCRockSpec('terraced-moss-bluff-c2', {
    seed: 7301,
    mode: 'photocraft-pbr',
  })
  const vineSpec = presetSpec('vine-lush-ivy', 5302)
  vineSpec.name = '岩壁层叠攀爬藤'
  vineSpec.vine = {
    ...vineSpec.vine!,
    hostKind: 'none',
    strandCount: 4,
    stemRadius: 0.020,
    tipTaper: 0.24,
    stemTwist: 0.76,
    wrapTightness: 0.88,
    surfaceClearance: 0.40,
    tendrilCount: 8,
    leafSparsity: 0.16,
    leafSize: 0.125,
    clumpiness: 0.78,
    flowerDensity: 0.18,
    flowerSize: 0.085,
  }

  return parseAssemblyScene({
    version: 1,
    name: '苍岩层叠爬藤',
    description: '路线 C2 苔藓层叠方巨岩与顺阶攀缘的常春藤蔓及悬垂卷须',
    backdrop: 'ghibli',
    lighting: 'ghibli',
    wind: true,
    cameraPreset: 'illustration',
    ground: defaultGroundSpec({
      style: 'diorama-path',
      size: 5.8,
      thickness: 0.22,
      pathLayout: 'boulder-trail',
      seed: 5301,
      builtInTurf: false,
    }),
    rvt: defaultGrassRvtSpec({ mode: 'root-blend', strength: 0.88 }),
    items: [
      createRockC2Item(rockHost, {
        id: 'vine-rock-host',
        name: '层叠苔藓方巨岩',
        position: [0, 0, 0],
        rotation: [0, 0.22, 0],
        scale: [1.35, 1.35, 1.35],
      }),
      createTreeItem(vineSpec, {
        id: 'vine-rock-creeper',
        name: '岩壁层叠攀爬藤',
        category: 'vine',
        hostItemId: 'vine-rock-host',
        position: [0, 0, 0],
        rotation: [0, 0.22, 0],
        scale: [1.35, 1.35, 1.35],
      }),
      createRockC2Item(defaultPolyCRockSpec('limestone-pebble-c2', { seed: 6204, mode: 'shallow-detail' }), {
        id: 'vine-rock-pebble',
        name: '岩脚配石',
        position: [1.55, 0, 1.10],
        rotation: [0, -0.4, 0],
        scale: [0.75, 0.75, 0.75],
      }),
      createTreeItem(makeMeadowGrassSpec(5311, true), {
        id: 'vine-rock-grass-1',
        name: '岩脚青草丛',
        category: 'grass',
        position: [-1.45, 0, 1.05],
        rotation: [0, 0.35, 0],
        scale: [0.9, 0.9, 0.9],
      }),
      createTreeItem(makeMeadowGrassSpec(5312, false), {
        id: 'vine-rock-grass-2',
        name: '岩侧草丛',
        category: 'grass',
        position: [1.20, 0, -0.95],
        rotation: [0, -0.45, 0],
        scale: [0.85, 0.85, 0.85],
      }),
    ],
  })
}

export function buildVineWallCase(): AssemblySceneSpec {
  const wallHost = defaultWallHostSpec({
    name: '风化砖石老墙',
    width: 3.4,
    height: 2.6,
    thickness: 0.45,
    seed: 4107,
  })
  const vineSpec = presetSpec('vine-lush-ivy', 5401)
  vineSpec.name = '古墙爬山虎'
  vineSpec.vine = {
    ...vineSpec.vine!,
    hostKind: 'none',
    strandCount: 5,
    stemRadius: 0.022,
    tipTaper: 0.25,
    stemTwist: 0.72,
    wrapTightness: 0.94,
    surfaceClearance: 0.36,
    tendrilCount: 10,
    leafSparsity: 0.12,
    leafSize: 0.145,
    clumpiness: 0.76,
    flowerDensity: 0.16,
    flowerSize: 0.085,
  }

  return parseAssemblyScene({
    version: 1,
    name: '古墙爬山虎',
    description: '风化砖石墙体与多股攀墙爬山虎藤蔓，自基座向上攀爬并垂悬于压顶石板边缘',
    backdrop: 'ghibli',
    lighting: 'ghibli',
    wind: true,
    cameraPreset: 'illustration',
    ground: defaultGroundSpec({
      style: 'diorama-meadow',
      size: 6.0,
      thickness: 0.22,
      pathLayout: 'none',
      seed: 5401,
      builtInTurf: false,
    }),
    rvt: defaultGrassRvtSpec({ mode: 'root-blend', strength: 0.88 }),
    items: [
      createWallHostItem(wallHost, {
        id: 'vine-wall-host',
        name: '风化砖石老墙',
        category: 'scene',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      }),
      createTreeItem(vineSpec, {
        id: 'vine-wall-creeper',
        name: '古墙爬山虎',
        category: 'vine',
        hostItemId: 'vine-wall-host',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      }),
      createTreeItem(makeMeadowGrassSpec(5411, true), {
        id: 'vine-wall-grass-l',
        name: '墙角青草左',
        category: 'grass',
        position: [-1.45, 0, 0.55],
        rotation: [0, 0.28, 0],
        scale: [0.85, 0.85, 0.85],
      }),
      createTreeItem(makeMeadowGrassSpec(5412, false), {
        id: 'vine-wall-grass-r',
        name: '墙角青草右',
        category: 'grass',
        position: [1.45, 0, 0.55],
        rotation: [0, -0.32, 0],
        scale: [0.82, 0.82, 0.82],
      }),
    ],
  })
}

export function buildVineManorFacadeCase(): AssemblySceneSpec {
  const facadeHost = defaultWallHostSpec({
    style: 'timber-facade',
    name: '欧式半木构山墙',
    width: 3.8,
    height: 3.9,
    thickness: 0.50,
    seed: 5110,
  })
  const drapeSpec = presetSpec('vine-gable-drape', 5511)
  drapeSpec.name = '檐下垂瀑常春藤'
  drapeSpec.vine = {
    ...drapeSpec.vine!,
    hostKind: 'none',
  }
  const creeperSpec = presetSpec('vine-wall-creeper', 5512)
  creeperSpec.name = '墙脚攀爬常春藤'
  creeperSpec.vine = {
    ...creeperSpec.vine!,
    hostKind: 'none',
  }

  return parseAssemblyScene({
    version: 1,
    name: '蒙德木构爬藤庄园',
    description: '欧式半木构奶油灰泥山墙与哥特拱窗，搭配屋檐垂瀑常春藤、墙角攀墙爬藤与石基座暖阳花灌',
    backdrop: 'ghibli',
    lighting: 'ghibli',
    wind: true,
    cameraPreset: 'illustration',
    ground: defaultGroundSpec({
      style: 'diorama-meadow',
      size: 5.2,
      thickness: 0.22,
      grassColor: '#4eb349',
      grassHighlight: '#86d256',
      grassShadow: '#2c6c3b',
      pathLayout: 'none',
      seed: 5510,
      builtInTurf: false,
    }),
    rvt: defaultGrassRvtSpec({ mode: 'root-blend', strength: 0.88 }),
    items: [
      createWallHostItem(facadeHost, {
        id: 'vine-manor-host',
        name: '欧式半木构山墙',
        category: 'scene',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      }),
      createTreeItem(drapeSpec, {
        id: 'vine-manor-drape',
        name: '檐下垂瀑常春藤',
        category: 'vine',
        hostItemId: 'vine-manor-host',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      }),
      createTreeItem(creeperSpec, {
        id: 'vine-manor-creeper',
        name: '墙脚攀爬常春藤',
        category: 'vine',
        hostItemId: 'vine-manor-host',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      }),
      createTreeItem(makeDioramaShrubSpec('ghibli-lime', 5521), {
        id: 'vine-manor-shrub-l',
        name: '左墙脚鲜绿灌丛',
        category: 'shrub',
        position: [-1.48, 0, 0.68],
        rotation: [0, 0.4, 0],
        scale: [0.64, 0.56, 0.64],
      }),
      createTreeItem(makeDioramaShrubSpec('ghibli-lime', 5522), {
        id: 'vine-manor-shrub-cl',
        name: '石基前低矮灌丛',
        category: 'shrub',
        position: [-0.58, 0, 0.64],
        rotation: [0, -0.25, 0],
        scale: [0.52, 0.44, 0.52],
      }),
      createTreeItem(makeDioramaShrubSpec('ghibli-lime', 5523), {
        id: 'vine-manor-shrub-r',
        name: '右墙脚鲜绿灌丛',
        category: 'shrub',
        position: [1.46, 0, 0.66],
        rotation: [0, -0.45, 0],
        scale: [0.66, 0.58, 0.66],
      }),
      createTreeItem(makeMeadowGrassSpec(5531, true), {
        id: 'vine-manor-grass-l',
        name: '庄园草丛左',
        category: 'grass',
        position: [-1.82, 0, 0.82],
        rotation: [0, 0.35, 0],
        scale: [0.88, 0.86, 0.88],
      }),
      createTreeItem(makeMeadowGrassSpec(5532, false), {
        id: 'vine-manor-grass-r',
        name: '庄园草丛右',
        category: 'grass',
        position: [1.80, 0, 0.80],
        rotation: [0, -0.30, 0],
        scale: [0.85, 0.84, 0.85],
      }),
      createTreeItem(makeMeadowFlowersSpec('low-yellow', 5541, 18, 0.82), {
        id: 'vine-manor-flowers',
        name: '墙前暖黄小花簇',
        category: 'flower',
        position: [0.38, 0, 0.74],
        rotation: [0, 0.18, 0],
        scale: [0.88, 0.88, 0.88],
      }),
    ],
  })
}

export const builtInAssemblyCases: BuiltInAssemblyCase[] = [
  {
    id: 'birch-meadow',
    name: '林间白桦孤树地块',
    subtitle: '参考图1 · 自定义精修版 · 白桦孤树 · 林下灌丛 · 冷灰石组 · 手绘地形 · 772 簇刷草',
    tag: '12 资产 · 参考案例1',
    thumbnail: './showcases/scene-birch-meadow.jpg',
    build: buildBirchMeadowCase,
  },
  {
    id: 'underwater-reef',
    name: '珊瑚海草水底群落',
    subtitle: '水底生态 · 暖沙海床 · 带状海草 · 多彩分枝珊瑚 · 管状海绵 · 礁石群落',
    tag: '12 资产 · 水底生态',
    thumbnail: './showcases/scene-underwater-reef.jpg',
    ecoCategories: ['aquatic', 'rock'],
    build: buildUnderwaterReefCase,
  },
  {
    id: 'vine-tree',
    name: '古树盘根缠藤',
    subtitle: '藤蔓生态 · 盘根暖棕古树 · 多股缠绕藤蔓与花叶簇',
    tag: '5 资产 · 树木缠藤',
    thumbnail: './showcases/scene-vine-tree.jpg',
    ecoCategories: ['vine', 'forest'],
    build: buildVineTreeCase,
  },
  {
    id: 'vine-rock',
    name: '苍岩层叠爬藤',
    subtitle: '藤蔓生态 · C2 苔藓层叠方巨岩 · 贴岩攀缘藤蔓与卷须',
    tag: '5 资产 · 石头爬藤',
    thumbnail: './showcases/scene-vine-rock.jpg',
    ecoCategories: ['vine', 'rock'],
    build: buildVineRockCase,
  },
  {
    id: 'vine-wall',
    name: '古墙爬山虎',
    subtitle: '藤蔓生态 · 风化砖石老墙 · 多股爬墙藤蔓与压顶垂蔓',
    tag: '4 资产 · 爬墙藤蔓',
    thumbnail: './showcases/scene-vine-wall.jpg',
    ecoCategories: ['vine'],
    build: buildVineWallCase,
  },
  {
    id: 'vine-manor-facade',
    name: '蒙德木构爬藤庄园',
    subtitle: '藤蔓生态 · 欧式半木构山墙 · 檐下垂瀑常春藤 · 拱窗框饰与攀墙爬藤',
    tag: '9 资产 · 建筑常春藤',
    ecoCategories: ['vine'],
    build: buildVineManorFacadeCase,
  },
]

export function getBuiltInAssemblyCase(id: string): BuiltInAssemblyCase | undefined {
  return builtInAssemblyCases.find(c => c.id === id)
}
