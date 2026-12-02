// Data model, presets, and built-in demo sketches for 3D Sketch-to-Tree Studio.
import type { BarkStyle, PresetId } from '../tree/spec'
import type { LightingPreset } from '../viewport'

export type Vec3Tuple = [number, number, number]

export interface SketchStroke {
  id: string
  role: 'trunk' | 'branch'
  /** ID of the parent stroke this branch snapped onto (undefined for trunk). */
  parentId?: string
  /** Normalized parameter t in [0, 1] along the parent stroke where this branch attaches. */
  parentT?: number
  /** Ordered 3D control points from base/root to tip. */
  points: Vec3Tuple[]
  /** Per-stroke thickness scale multiplier (0.35..2.2). */
  thicknessScale: number
  /** If true, omit foliage clusters on this stroke (exposed sculpted branch). */
  bare?: boolean
  /** Unit normal of the camera view plane used when drawing this stroke. */
  drawPlaneNormal?: Vec3Tuple
}

export type SketchStyleId =
  | 'sakura'
  | 'broadleaf'
  | 'maple'
  | 'poplar'
  | 'bonsai'
  | 'conifer'
  | 'celestial'

export interface SketchStyleMeta {
  id: SketchStyleId
  label: string
  icon: string
  basePreset: PresetId
  lighting: LightingPreset
  defaultBarkStyle: BarkStyle
  defaultColorMass: number
  defaultPadFlatten: number
  defaultFlowers: boolean
  defaultMoss: number
}

export const SKETCH_STYLES: Record<SketchStyleId, SketchStyleMeta> = {
  sakura: {
    id: 'sakura',
    label: '樱花古树',
    icon: '🌸',
    basePreset: 'broadleaf-sakura',
    lighting: 'sakura',
    defaultBarkStyle: 'default',
    defaultColorMass: 0.72,
    defaultPadFlatten: 0.22,
    defaultFlowers: true,
    defaultMoss: 0.12,
  },
  broadleaf: {
    id: 'broadleaf',
    label: '阔叶青冠',
    icon: '🌳',
    basePreset: 'broadleaf-round',
    lighting: 'ghibli',
    defaultBarkStyle: 'default',
    defaultColorMass: 0.25,
    defaultPadFlatten: 0.08,
    defaultFlowers: false,
    defaultMoss: 0.18,
  },
  maple: {
    id: 'maple',
    label: '红枫秋树',
    icon: '🍁',
    basePreset: 'broadleaf-maple',
    lighting: 'ghibli',
    defaultBarkStyle: 'driftwood',
    defaultColorMass: 0.42,
    defaultPadFlatten: 0.28,
    defaultFlowers: false,
    defaultMoss: 0.15,
  },
  poplar: {
    id: 'poplar',
    label: '羽叶高冠',
    icon: '🌿',
    basePreset: 'broadleaf-poplar',
    lighting: 'neutral',
    defaultBarkStyle: 'birch',
    defaultColorMass: 0.18,
    defaultPadFlatten: 0.14,
    defaultFlowers: false,
    defaultMoss: 0.08,
  },
  bonsai: {
    id: 'bonsai',
    label: '云片盆景',
    icon: '🪴',
    basePreset: 'broadleaf-bonsai-tier',
    lighting: 'celestial',
    defaultBarkStyle: 'moss',
    defaultColorMass: 0.36,
    defaultPadFlatten: 0.76,
    defaultFlowers: false,
    defaultMoss: 0.42,
  },
  conifer: {
    id: 'conifer',
    label: '风格针叶',
    icon: '🌲',
    basePreset: 'conifer-standard',
    lighting: 'forest',
    defaultBarkStyle: 'driftwood',
    defaultColorMass: 0.12,
    defaultPadFlatten: 0.20,
    defaultFlowers: false,
    defaultMoss: 0.22,
  },
  celestial: {
    id: 'celestial',
    label: '仙韵古木',
    icon: '✨',
    basePreset: 'broadleaf-twisted-trunk',
    lighting: 'celestial',
    defaultBarkStyle: 'moss',
    defaultColorMass: 0.64,
    defaultPadFlatten: 0.34,
    defaultFlowers: true,
    defaultMoss: 0.35,
  },
}

export const SKETCH_STYLE_IDS = Object.keys(SKETCH_STYLES) as SketchStyleId[]

export interface SketchSettings {
  styleId: SketchStyleId
  seed: number
  lighting: LightingPreset
  trunkThickness: number
  barkStyle: BarkStyle
  barkMoss: number
  autoSubBranches: number
  autoDepthSpread: number
  foliageDensity: number
  leafSize: number
  colorMass: number
  padFlatten: number
  flowersEnabled: boolean
  snapEnabled: boolean
  snapRadiusPx: number
  autoAttachGap: boolean
  maxAttachDistance: number
  autoGenerate: boolean
}

export interface SketchDocument {
  version: 1
  name: string
  strokes: SketchStroke[]
  settings: SketchSettings
}

export function defaultSketchSettings(styleId: SketchStyleId = 'sakura'): SketchSettings {
  const m = SKETCH_STYLES[styleId] ?? SKETCH_STYLES.sakura
  return {
    styleId: m.id,
    seed: 2026,
    lighting: m.lighting,
    trunkThickness: 1.0,
    barkStyle: m.defaultBarkStyle,
    barkMoss: m.defaultMoss,
    autoSubBranches: 0.65,
    autoDepthSpread: 0.32,
    foliageDensity: 1.0,
    leafSize: 1.0,
    colorMass: m.defaultColorMass,
    padFlatten: m.defaultPadFlatten,
    flowersEnabled: m.defaultFlowers,
    snapEnabled: true,
    snapRadiusPx: 52,
    autoAttachGap: true,
    maxAttachDistance: 2.0,
    autoGenerate: false,
  }
}

export interface SketchDemo {
  id: string
  name: string
  icon: string
  styleId: SketchStyleId
  strokes: SketchStroke[]
}

/** Curated 3D demo sketches so users can immediately test generation or draw over a starting curve. */
export const SKETCH_DEMOS: SketchDemo[] = [
  {
    id: 's-sakura',
    name: 'S 弯樱花草图',
    icon: '🌸',
    styleId: 'sakura',
    strokes: [
      {
        id: 'trunk-1',
        role: 'trunk',
        thicknessScale: 1.08,
        drawPlaneNormal: [0, 0, 1],
        points: [
          [0.0, 0.0, 0.0],
          [-0.42, 0.92, 0.06],
          [-0.64, 1.85, 0.08],
          [-0.20, 2.78, -0.02],
          [0.34, 3.68, -0.06],
          [0.36, 4.55, 0.02],
          [0.12, 5.45, 0.06],
        ],
      },
      {
        id: 'branch-1',
        role: 'branch',
        parentId: 'trunk-1',
        parentT: 0.36,
        thicknessScale: 0.92,
        drawPlaneNormal: [0, 0, 1],
        points: [
          [-0.56, 2.02, 0.06],
          [0.05, 2.38, 0.34],
          [0.72, 2.66, 0.52],
          [1.42, 2.74, 0.62],
        ],
      },
      {
        id: 'branch-2',
        role: 'branch',
        parentId: 'trunk-1',
        parentT: 0.66,
        thicknessScale: 0.96,
        drawPlaneNormal: [0, 0, 1],
        points: [
          [0.32, 3.64, -0.06],
          [-0.28, 4.18, -0.32],
          [-0.96, 4.66, -0.44],
          [-1.58, 4.92, -0.40],
        ],
      },
      {
        id: 'branch-3',
        role: 'branch',
        parentId: 'trunk-1',
        parentT: 0.78,
        thicknessScale: 0.94,
        drawPlaneNormal: [0, 0, 1],
        points: [
          [0.35, 4.30, 0.0],
          [0.88, 4.74, 0.24],
          [1.48, 5.06, 0.36],
          [2.05, 5.18, 0.32],
        ],
      },
    ],
  },
  {
    id: 'bonsai-pine',
    name: '迎客云片盆景',
    icon: '🪴',
    styleId: 'bonsai',
    strokes: [
      {
        id: 'trunk-1',
        role: 'trunk',
        thicknessScale: 1.25,
        drawPlaneNormal: [0, 0, 1],
        points: [
          [0.0, 0.0, 0.0],
          [-0.52, 0.85, 0.05],
          [-0.85, 1.72, 0.10],
          [-0.35, 2.55, 0.02],
          [0.45, 3.22, -0.05],
          [0.82, 3.85, -0.02],
        ],
      },
      {
        id: 'branch-1',
        role: 'branch',
        parentId: 'trunk-1',
        parentT: 0.44,
        thicknessScale: 1.0,
        drawPlaneNormal: [0, 0, 1],
        points: [
          [-0.75, 1.92, 0.08],
          [-1.52, 2.10, 0.35],
          [-2.35, 2.08, 0.46],
        ],
      },
      {
        id: 'branch-2',
        role: 'branch',
        parentId: 'trunk-1',
        parentT: 0.74,
        thicknessScale: 0.95,
        drawPlaneNormal: [0, 0, 1],
        points: [
          [0.24, 3.04, -0.04],
          [1.15, 3.28, -0.32],
          [2.12, 3.26, -0.45],
        ],
      },
      {
        id: 'branch-3',
        role: 'branch',
        parentId: 'trunk-1',
        parentT: 0.92,
        thicknessScale: 0.85,
        drawPlaneNormal: [0, 0, 1],
        points: [
          [0.72, 3.68, -0.02],
          [0.22, 4.18, 0.25],
          [-0.45, 4.42, 0.32],
        ],
      },
    ],
  },
  {
    id: 'twin-oak',
    name: '双叉古橡树',
    icon: '🌳',
    styleId: 'broadleaf',
    strokes: [
      {
        id: 'trunk-1',
        role: 'trunk',
        thicknessScale: 1.15,
        drawPlaneNormal: [0, 0, 1],
        points: [
          [0.0, 0.0, 0.0],
          [0.08, 1.15, 0.02],
          [0.14, 2.35, -0.02],
          [0.52, 3.65, 0.16],
          [0.95, 4.95, 0.28],
        ],
      },
      {
        id: 'branch-1',
        role: 'branch',
        parentId: 'trunk-1',
        parentT: 0.48,
        thicknessScale: 1.05,
        drawPlaneNormal: [0, 0, 1],
        points: [
          [0.14, 2.35, -0.02],
          [-0.65, 3.22, -0.24],
          [-1.35, 4.18, -0.38],
          [-1.78, 4.82, -0.32],
        ],
      },
      {
        id: 'branch-2',
        role: 'branch',
        parentId: 'trunk-1',
        parentT: 0.68,
        thicknessScale: 0.9,
        drawPlaneNormal: [0, 0, 1],
        points: [
          [0.42, 3.35, 0.12],
          [1.25, 3.85, -0.36],
          [2.05, 4.22, -0.62],
        ],
      },
      {
        id: 'branch-3',
        role: 'branch',
        parentId: 'branch-1',
        parentT: 0.56,
        thicknessScale: 0.82,
        drawPlaneNormal: [0, 0, 1],
        points: [
          [-0.98, 3.68, -0.31],
          [-0.62, 4.35, 0.48],
          [-0.38, 4.92, 0.95],
        ],
      },
    ],
  },
]

export function parseSketchDocument(raw: unknown): SketchDocument {
  if (!raw || typeof raw !== 'object') {
    throw new Error('无效的草图 JSON 文件')
  }
  const obj = raw as Record<string, unknown>
  const rawSettings = (obj.settings && typeof obj.settings === 'object' ? obj.settings : {}) as Record<string, unknown>
  const styleId: SketchStyleId = typeof rawSettings.styleId === 'string' && rawSettings.styleId in SKETCH_STYLES
    ? (rawSettings.styleId as SketchStyleId)
    : 'sakura'
  const base = defaultSketchSettings(styleId)
  const settings: SketchSettings = {
    ...base,
    seed: Number.isFinite(Number(rawSettings.seed)) ? Math.round(Number(rawSettings.seed)) : base.seed,
    lighting: typeof rawSettings.lighting === 'string' ? (rawSettings.lighting as LightingPreset) : base.lighting,
    trunkThickness: Number.isFinite(Number(rawSettings.trunkThickness)) ? Math.max(0.4, Math.min(2.0, Number(rawSettings.trunkThickness))) : base.trunkThickness,
    barkStyle: typeof rawSettings.barkStyle === 'string' ? (rawSettings.barkStyle as BarkStyle) : base.barkStyle,
    barkMoss: Number.isFinite(Number(rawSettings.barkMoss)) ? Math.max(0, Math.min(1, Number(rawSettings.barkMoss))) : base.barkMoss,
    autoSubBranches: Number.isFinite(Number(rawSettings.autoSubBranches)) ? Math.max(0, Math.min(1, Number(rawSettings.autoSubBranches))) : base.autoSubBranches,
    autoDepthSpread: Number.isFinite(Number(rawSettings.autoDepthSpread)) ? Math.max(0, Math.min(1, Number(rawSettings.autoDepthSpread))) : base.autoDepthSpread,
    foliageDensity: Number.isFinite(Number(rawSettings.foliageDensity)) ? Math.max(0.2, Math.min(2.0, Number(rawSettings.foliageDensity))) : base.foliageDensity,
    leafSize: Number.isFinite(Number(rawSettings.leafSize)) ? Math.max(0.5, Math.min(1.8, Number(rawSettings.leafSize))) : base.leafSize,
    colorMass: Number.isFinite(Number(rawSettings.colorMass)) ? Math.max(0, Math.min(1, Number(rawSettings.colorMass))) : base.colorMass,
    padFlatten: Number.isFinite(Number(rawSettings.padFlatten)) ? Math.max(0, Math.min(0.85, Number(rawSettings.padFlatten))) : base.padFlatten,
    flowersEnabled: typeof rawSettings.flowersEnabled === 'boolean' ? rawSettings.flowersEnabled : base.flowersEnabled,
    snapEnabled: typeof rawSettings.snapEnabled === 'boolean' ? rawSettings.snapEnabled : base.snapEnabled,
    snapRadiusPx: Number.isFinite(Number(rawSettings.snapRadiusPx)) ? Math.max(16, Math.min(120, Number(rawSettings.snapRadiusPx))) : base.snapRadiusPx,
    autoAttachGap: typeof rawSettings.autoAttachGap === 'boolean' ? rawSettings.autoAttachGap : base.autoAttachGap,
    maxAttachDistance: Number.isFinite(Number(rawSettings.maxAttachDistance)) ? Math.max(0.3, Math.min(4.0, Number(rawSettings.maxAttachDistance))) : base.maxAttachDistance,
    autoGenerate: typeof rawSettings.autoGenerate === 'boolean' ? rawSettings.autoGenerate : base.autoGenerate,
  }

  const rawStrokes = Array.isArray(obj.strokes) ? obj.strokes : []
  const strokes: SketchStroke[] = []
  for (let i = 0; i < rawStrokes.length; i++) {
    const s = rawStrokes[i] as Record<string, unknown>
    if (!s || typeof s !== 'object' || !Array.isArray(s.points) || s.points.length < 2) continue
    const pts: Vec3Tuple[] = []
    for (const p of s.points) {
      if (Array.isArray(p) && p.length >= 3 && p.slice(0, 3).every(n => typeof n === 'number' && Number.isFinite(n))) {
        pts.push([p[0], Math.max(0, p[1]), p[2]])
      }
    }
    if (pts.length < 2) continue
    strokes.push({
      id: typeof s.id === 'string' && s.id.trim() ? s.id.trim() : `stroke-${i + 1}`,
      role: s.role === 'trunk' ? 'trunk' : 'branch',
      parentId: typeof s.parentId === 'string' ? s.parentId : undefined,
      parentT: typeof s.parentT === 'number' && Number.isFinite(s.parentT) ? Math.max(0, Math.min(1, s.parentT)) : undefined,
      points: pts,
      thicknessScale: typeof s.thicknessScale === 'number' && Number.isFinite(s.thicknessScale) ? Math.max(0.35, Math.min(2.2, s.thicknessScale)) : 1.0,
      bare: Boolean(s.bare),
      drawPlaneNormal: Array.isArray(s.drawPlaneNormal) && s.drawPlaneNormal.length === 3
        ? [Number(s.drawPlaneNormal[0]) || 0, Number(s.drawPlaneNormal[1]) || 0, Number(s.drawPlaneNormal[2]) || 1]
        : undefined,
    })
  }

  return {
    version: 1,
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : '我的 3D 画线树木',
    strokes,
    settings,
  }
}
