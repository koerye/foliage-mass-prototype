// Pure TypeScript ecological taxonomy & classification helpers (zero DOM, zero Three.js).
import type { AiSceneSpec } from './ai/scene'
import type { AssemblyCategory, AssemblyItem, AssemblySceneSpec } from './assembly/spec'
import type { SavedPreset } from './studio/preset-store'
import type { PresetId, TreeKind, TreeSpec } from './tree/spec'

export const ecologicalCategories = ['forest', 'terrestrial', 'aquatic', 'vine'] as const
export type EcologicalCategory = typeof ecologicalCategories[number]

export const assemblyEcoFilters = ['all', 'forest', 'terrestrial', 'aquatic', 'vine', 'rock'] as const
export type AssemblyEcoFilter = typeof assemblyEcoFilters[number]

export interface EcologicalMeta {
  id: EcologicalCategory | 'rock'
  label: string
  icon: string
  tags: readonly string[]
}

export const ecologicalMeta: Record<EcologicalCategory | 'rock', EcologicalMeta> = {
  forest: {
    id: 'forest',
    label: '森林',
    icon: '🌲',
    tags: ['乔木', '阔叶', '针叶', '松树', '棕榈', '竹子', '古树', '盆景', '森林', '枯木'],
  },
  terrestrial: {
    id: 'terrestrial',
    label: '陆地',
    icon: '🌿',
    tags: ['灌木', '草丛', '蕨类', '花卉', '花丛', '地被', '陆地'],
  },
  aquatic: {
    id: 'aquatic',
    label: '水植物',
    icon: '🪷',
    tags: ['荷花', '睡莲', '水生', '水底', '海草', '珊瑚', '海绵', '水植物'],
  },
  vine: {
    id: 'vine',
    label: '藤蔓',
    icon: '🪴',
    tags: ['藤蔓', '攀爬', '爬墙', '缠绕'],
  },
  rock: {
    id: 'rock',
    label: '岩石',
    icon: '🪨',
    tags: ['石头', '岩石', '巨岩', '砂岩', '石灰岩'],
  },
}

export function isValidEcoCategory(v: unknown): v is EcologicalCategory | 'rock' {
  return v === 'forest' || v === 'terrestrial' || v === 'aquatic' || v === 'vine' || v === 'rock'
}

export function getEcoFilterLabel(filter: AssemblyEcoFilter): string {
  return filter === 'all' ? '全部' : ecologicalMeta[filter].label
}

export function getEcoFilterIcon(filter: AssemblyEcoFilter): string {
  return filter === 'all' ? '✦' : ecologicalMeta[filter].icon
}

const presetEcoCategoryMap: Record<PresetId, EcologicalCategory> = {
  // Forest (18): canopy trees, palms, bamboo, bonsai/ancient trees
  'broadleaf-round': 'forest',
  'broadleaf-open': 'forest',
  'broadleaf-sakura': 'forest',
  'broadleaf-maple': 'forest',
  'broadleaf-willow': 'forest',
  'broadleaf-wishing': 'forest',
  'broadleaf-driftwood': 'forest',
  'broadleaf-twisted-trunk': 'forest',
  'broadleaf-poplar': 'forest',
  'broadleaf-bonsai-tier': 'forest',
  'conifer-standard': 'forest',
  'conifer-dense': 'forest',
  'conifer-tall': 'forest',
  'palm-tropical': 'forest',
  'palm-stout': 'forest',
  'palm-curved': 'forest',
  'bamboo-realistic': 'forest',
  'bamboo-chibi': 'forest',

  // Terrestrial (27): shrubs, grasses, ferns, flowerbeds, botanical groundcovers/shrubs
  'shrub-round': 'terrestrial',
  'shrub-spread': 'terrestrial',
  'shrub-flower': 'terrestrial',
  'conifer-shrub': 'terrestrial',
  'grass-clump': 'terrestrial',
  'grass-narrow': 'terrestrial',
  'grass-dense': 'terrestrial',
  'grass-tall': 'terrestrial',
  'fern': 'terrestrial',
  'flowerbed-stemmed': 'terrestrial',
  'flowerbed-pure': 'terrestrial',
  'botanical-fern-a': 'terrestrial',
  'botanical-large-grass-a': 'terrestrial',
  'botanical-fern-b': 'terrestrial',
  'botanical-shrub-a': 'terrestrial',
  'botanical-shrub-b': 'terrestrial',
  'botanical-grass-a': 'terrestrial',
  'botanical-grass-b': 'terrestrial',
  'botanical-grass-c': 'terrestrial',
  'botanical-small-grass': 'terrestrial',
  'botanical-hydrangea': 'terrestrial',
  'botanical-purple-shrub': 'terrestrial',
  'botanical-flower-cover': 'terrestrial',
  'botanical-clover-cover': 'terrestrial',
  'botanical-creeping-cover': 'terrestrial',
  'botanical-fine-herb-a': 'terrestrial',
  'botanical-fine-herb-b': 'terrestrial',

  // Aquatic (12): lotus + underwater
  'lotus-stemmed': 'aquatic',
  'lotus-floating': 'aquatic',
  'underwater-kelp-tall': 'aquatic',
  'underwater-kelp-broad': 'aquatic',
  'underwater-kelp-sand': 'aquatic',
  'underwater-coral-green': 'aquatic',
  'underwater-coral-pink': 'aquatic',
  'underwater-coral-violet': 'aquatic',
  'underwater-coral-vermilion': 'aquatic',
  'underwater-sponge-blue': 'aquatic',
  'underwater-sponge-orange': 'aquatic',
  'underwater-sponge-purple': 'aquatic',

  // Vine (6): climbing & draping vines
  'vine-lush-ivy': 'vine',
  'vine-mixed-creeper': 'vine',
  'vine-sparse-tendril': 'vine',
  'vine-architectural-ivy': 'vine',
  'vine-gable-drape': 'vine',
  'vine-wall-creeper': 'vine',

  // Farm Crops (9): 6-stage lifecycle farm crops
  'crop-tomato': 'terrestrial',
  'crop-strawberry': 'terrestrial',
  'crop-sunflower': 'terrestrial',
  'crop-chili': 'terrestrial',
  'crop-corn': 'terrestrial',
  'crop-carrot': 'terrestrial',
  'crop-cabbage': 'terrestrial',
  'crop-pumpkin': 'terrestrial',
  'crop-eggplant': 'terrestrial',
}

export function classifyPresetId(id: PresetId): EcologicalCategory {
  if (typeof id === 'string' && Object.prototype.hasOwnProperty.call(presetEcoCategoryMap, id)) {
    return presetEcoCategoryMap[id]
  }
  const raw = typeof id === 'string' ? id : ''
  if (raw.startsWith('underwater-') || raw.startsWith('lotus-')) return 'aquatic'
  if (raw.startsWith('vine-')) return 'vine'
  if (
    raw.startsWith('shrub-') ||
    raw.startsWith('grass-') ||
    raw.startsWith('fern') ||
    raw.startsWith('flowerbed-') ||
    raw.startsWith('botanical-') ||
    raw.startsWith('crop-') ||
    raw === 'conifer-shrub'
  ) {
    return 'terrestrial'
  }
  return 'forest'
}

export function inferTreeKindEcoCategory(kind: TreeKind | string): EcologicalCategory {
  if (kind === 'lotus' || kind === 'underwater') return 'aquatic'
  if (kind === 'vine') return 'vine'
  if (kind === 'grass' || kind === 'fern' || kind === 'flowerbed' || kind === 'botanical' || kind === 'crop') return 'terrestrial'
  return 'forest'
}

export function inferTreeEcoCategory(spec: TreeSpec, presetIdHint?: string): EcologicalCategory {
  if (presetIdHint && Object.prototype.hasOwnProperty.call(presetEcoCategoryMap, presetIdHint)) {
    return presetEcoCategoryMap[presetIdHint as PresetId]
  }
  const rawKind = (spec?.kind ?? 'broadleaf') as string
  if (rawKind === 'underwater' || rawKind === 'lotus') return 'aquatic'
  if (rawKind === 'vine') return 'vine'
  if (rawKind === 'grass' || rawKind === 'fern' || rawKind === 'flowerbed' || rawKind === 'botanical' || rawKind === 'crop') {
    return 'terrestrial'
  }
  const trunkHeight = typeof spec?.trunk?.height === 'number' && Number.isFinite(spec.trunk.height)
    ? spec.trunk.height
    : Infinity
  const crownBase = typeof spec?.crown?.base === 'number' && Number.isFinite(spec.crown.base)
    ? spec.crown.base
    : Infinity
  if (rawKind === 'broadleaf' && trunkHeight <= 2.3 && crownBase <= 0.18) {
    return 'terrestrial'
  }
  if (rawKind === 'conifer' && trunkHeight <= 2.5) {
    return 'terrestrial'
  }
  return 'forest'
}

export function inferAiSceneEcoCategory(scene: AiSceneSpec): EcologicalCategory {
  const rawParts = Array.isArray(scene?.parts) ? scene.parts : []
  const enabled = rawParts.filter(p => p?.enabled)
  const parts = enabled.length > 0 ? enabled : rawParts
  if (!parts.length) return 'forest'
  const cats = parts.map(p => inferTreeEcoCategory(p?.spec))
  if (cats.includes('vine')) return 'vine'
  if (cats.every(c => c === 'aquatic')) return 'aquatic'
  if (cats.includes('forest')) return 'forest'
  if (cats.includes('aquatic')) return 'aquatic'
  return cats[0] ?? 'terrestrial'
}

export function inferSavedPresetEcoCategory(preset: SavedPreset): EcologicalCategory | 'rock' {
  if (isValidEcoCategory(preset?.ecoCategory)) return preset.ecoCategory
  if (preset?.scope === 'rock' || preset?.kind === 'rock' || preset?.kind === 'rock-c2') return 'rock'
  if (preset?.scope === 'tree') return inferTreeEcoCategory(preset.payload as TreeSpec)
  return inferAiSceneEcoCategory(preset?.payload as AiSceneSpec)
}

export function inferAssemblyItemEcoCategory(
  item: Pick<AssemblyItem, 'kind' | 'category' | 'payload'>,
): Exclude<AssemblyEcoFilter, 'all'> {
  if (item.kind === 'rock' || item.kind === 'rock-c2' || item.category === 'rock') return 'rock'
  const rawCat = item.category as AssemblyCategory | string
  if (rawCat === 'aquatic') return 'aquatic'
  if (rawCat === 'vine') return 'vine'
  if (item.kind === 'wall-host' || item.kind === 'glb-host') return 'terrestrial'
  if (item.kind === 'tree') return inferTreeEcoCategory(item.payload as TreeSpec)
  if (item.kind === 'ai') return inferAiSceneEcoCategory(item.payload as AiSceneSpec)
  return 'terrestrial'
}

export function inferAssemblyCaseEcoCategories(
  scene: AssemblySceneSpec,
  builtInId?: string,
): AssemblyEcoFilter[] {
  const found = new Set<Exclude<AssemblyEcoFilter, 'all'>>()
  let hasStructuralHost = false
  const items = Array.isArray(scene?.items) ? scene.items : []
  for (const item of items) {
    if (item.kind === 'wall-host' || item.kind === 'glb-host') {
      hasStructuralHost = true
      continue
    }
    found.add(inferAssemblyItemEcoCategory(item))
    if (item.kind === 'ai') {
      const ai = item.payload as AiSceneSpec
      const rawParts = Array.isArray(ai?.parts) ? ai.parts : []
      const parts = rawParts.filter(p => p?.enabled)
      for (const p of parts.length > 0 ? parts : rawParts) {
        found.add(inferTreeEcoCategory(p?.spec))
      }
    }
  }
  if (scene?.grassPaint && scene.grassPaint.length > 0) {
    found.add('terrestrial')
  }
  if ((scene?.backdrop as string) === 'underwater' || builtInId?.includes('underwater')) {
    found.add('aquatic')
  }
  if (builtInId?.startsWith('vine-')) {
    found.add('vine')
  }
  if (found.size === 0 && hasStructuralHost) {
    found.add('terrestrial')
  }
  const order: Exclude<AssemblyEcoFilter, 'all'>[] = ['forest', 'terrestrial', 'aquatic', 'vine', 'rock']
  return order.filter(c => found.has(c))
}
