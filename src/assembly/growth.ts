// Scene Assembly Community Staggered Growth Engine.
// Coordinates multi-plant staggered growth waves (radial-wave / eco-layers / random-pop / sync)
// across all placed vegetation items AND UE-style painted grass clusters, plus unified Morph Target
// GLB baking (`ScenePlantGrowth` AnimationClip).
import { MathUtils, type InstancedMesh, type Mesh, type Object3D } from 'three'
import type { GrowthExportBakedData } from '../export-glb'
import type { SceneGrowthConfig, SceneStaggerMode } from '../studio/growth-ui'
import {
  createPlantGrowthRig, evalGrowthSpring, type GrowthAnimSpec, type PlantGrowthRig,
} from '../tree/growth'
import type { BuiltAssemblyInstance } from './builder'
import type { PaintedGrassLayer } from './grass-brush'
import type { AssemblyItem, GrassPaintCluster } from './spec'

const CLAY_STATIC_PROPS = new Set(['clay-pebbles', 'clay-stump', 'clay-log', 'clay-log-pile'])

function isGrowingAssemblyItem(item: AssemblyItem): boolean {
  if (!item.visible) return false
  if (item.kind === 'rock' || item.kind === 'rock-c2' || item.kind === 'wall-host' || item.kind === 'glb-host') {
    return false
  }
  if (item.kind === 'clay') {
    const arch = (item.payload as { archetype?: string } | undefined)?.archetype ?? ''
    if (CLAY_STATIC_PROPS.has(arch)) return false
  }
  return true
}

function ecoTierOfItem(item: AssemblyItem): number {
  if (item.kind === 'tree') {
    const kind = (item.payload as { kind?: string } | undefined)?.kind
    if (kind === 'grass' || kind === 'fern' || kind === 'flowerbed') return 0.08
    if (kind === 'botanical' || kind === 'lotus' || kind === 'underwater' || kind === 'vine' || kind === 'crop') return 0.42
    if (item.category === 'shrub' || item.category === 'flower' || item.category === 'grass') return 0.36
    return 0.85
  }
  if (item.kind === 'clay') {
    if (item.category === 'tree') return 0.82
    if (item.category === 'shrub') return 0.44
    return 0.18
  }
  if (item.kind === 'ai') return 0.72
  return 0.5
}

function hashString01(s: string): number {
  let h = 2166136261 >>> 0
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0) / 4294967296
}

function hashCluster01(c: GrassPaintCluster, idx: number): number {
  let x = (Math.round(c.x * 1000) * 374761393 + Math.round(c.z * 1000) * 668265263 + idx * 1442695041) | 0
  x = Math.imul(x ^ (x >>> 15), 0x85ebca6b)
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v
}

interface CompiledScenePlantEntry {
  id: string
  item: AssemblyItem
  inst: BuiltAssemblyInstance
  rig: PlantGrowthRig
  /** Center position in world XZ for radial wave calculation. */
  x: number
  z: number
  /** Ecological height tier in [0..1] (groundcover -> shrub -> tall tree). */
  ecoTier: number
  /** Deterministic random rank in [0..1]. */
  randRank: number
  /** Restores distant LOD visibility when growth stops. */
  lodPinned: boolean
}

export class SceneGrowthRig {
  private readonly entries: CompiledScenePlantEntry[] = []
  private readonly centerX: number
  private readonly centerZ: number
  private readonly maxRadius: number
  private active = false

  constructor(
    items: readonly AssemblyItem[],
    instances: ReadonlyMap<string, BuiltAssemblyInstance>,
    private readonly paintedGrass?: PaintedGrassLayer,
  ) {
    let sumX = 0, sumZ = 0, cnt = 0

    for (const item of items) {
      if (!isGrowingAssemblyItem(item)) continue
      const inst = instances.get(item.id)
      if (!inst) continue
      const rig = createPlantGrowthRig(inst.lod0Group, {
        spec: inst.resolvedTreeSpec,
        skeleton: inst.treeAsset?.skeleton,
      })
      if (rig.meshCount === 0) continue
      const x = item.position[0]
      const z = item.position[2]
      sumX += x; sumZ += z; cnt++
      this.entries.push({
        id: item.id,
        item,
        inst,
        rig,
        x,
        z,
        ecoTier: ecoTierOfItem(item),
        randRank: hashString01(item.id + ':' + item.name),
        lodPinned: false,
      })
    }

    const grassMeshes = paintedGrass?.getGrowthInstanceMeshes() ?? []
    for (const gm of grassMeshes) {
      for (let i = 0; i < gm.clusters.length; i += Math.max(1, Math.floor(gm.clusters.length / 40))) {
        sumX += gm.clusters[i].x
        sumZ += gm.clusters[i].z
        cnt++
      }
    }

    this.centerX = cnt > 0 ? sumX / cnt : 0
    this.centerZ = cnt > 0 ? sumZ / cnt : 0

    let maxR = 0.5
    for (const e of this.entries) {
      const r = Math.hypot(e.x - this.centerX, e.z - this.centerZ)
      if (r > maxR) maxR = r
    }
    for (const gm of grassMeshes) {
      for (let i = 0; i < gm.clusters.length; i++) {
        const r = Math.hypot(gm.clusters[i].x - this.centerX, gm.clusters[i].z - this.centerZ)
        if (r > maxR) maxR = r
      }
    }
    this.maxRadius = maxR
  }

  get plantCount(): number {
    return this.entries.length
  }

  private pinLod0(pin: boolean) {
    for (const e of this.entries) {
      const lod = e.inst.lod
      if (!lod) continue
      if (pin && !e.lodPinned) {
        lod.autoUpdate = false
        for (let i = 0; i < lod.levels.length; i++) {
          lod.levels[i].object.visible = i === 0
        }
        e.lodPinned = true
      } else if (!pin && e.lodPinned) {
        lod.autoUpdate = true
        e.lodPinned = false
      }
    }
  }

  private computeItemLocalProgress(
    e: CompiledScenePlantEntry,
    globalP: number,
    mode: SceneStaggerMode,
    spread: number,
  ): number {
    if (globalP >= 0.9999) return 1
    if (globalP <= 0.0001) return 0
    const s = MathUtils.clamp(spread, 0, 0.72)
    if (mode === 'sync' || s < 1e-4) return globalP

    let rank = 0
    if (mode === 'radial-wave') {
      rank = clamp01(Math.hypot(e.x - this.centerX, e.z - this.centerZ) / this.maxRadius)
    } else if (mode === 'eco-layers') {
      rank = clamp01(e.ecoTier * 0.78 + e.randRank * 0.22)
    } else {
      rank = e.randRank
    }
    const launchSpan = s * 0.75
    const start = rank * launchSpan
    const dur = Math.max(0.42, 1 - launchSpan)
    return clamp01((globalP - start) / dur)
  }

  private computeGrassScale(
    cluster: GrassPaintCluster,
    index: number,
    globalP: number,
    spec: GrowthAnimSpec,
    sceneCfg: SceneGrowthConfig,
  ): [number, number, number] {
    if (!sceneCfg.includeGrass || globalP >= 0.9999) return [1, 1, 1]
    if (globalP <= 0.0001) return [0, 0, 0]

    const s = MathUtils.clamp(sceneCfg.staggerSpread, 0, 0.72)
    let rank = 0
    if (sceneCfg.staggerMode === 'radial-wave') {
      rank = clamp01(Math.hypot(cluster.x - this.centerX, cluster.z - this.centerZ) / this.maxRadius)
    } else if (sceneCfg.staggerMode === 'eco-layers') {
      // Painted grass bursts first across the meadow before shrubs & trees!
      rank = clamp01(hashCluster01(cluster, index) * 0.34)
    } else if (sceneCfg.staggerMode === 'random-pop') {
      rank = hashCluster01(cluster, index)
    } else {
      rank = 0
    }

    const launchSpan = s * 0.72
    const start = rank * launchSpan
    const grassDur = Math.max(0.28, (1 - launchSpan) * 0.76)
    const u = clamp01((globalP - start) / grassDur)
    if (u <= 0) return [0, 0, 0]
    if (u >= 0.9999) return [1, 1, 1]

    const pop = evalGrowthSpring(u, spec.overshoot * 1.05)
    const squash = Math.sin(Math.PI * u) * (1 - u) * Math.min(0.55, spec.overshoot + 0.14)
    const sy = Math.max(0, pop * (1 + squash * 0.48))
    const sxz = Math.max(0, pop * (1 - squash * 0.18))
    return [sxz, sy, sxz]
  }

  apply(globalProgress: number, spec: GrowthAnimSpec, sceneCfg: SceneGrowthConfig): void {
    const p = clamp01(globalProgress)
    const isStaged = spec.preset === 'farm-stages' || spec.fromStage !== undefined || spec.toStage !== undefined
    const isRestAtEnd = !isStaged || Math.abs((spec.toStage ?? 5) - 4) < 1e-4
    if (p >= 0.9999 && isRestAtEnd) {
      this.reset()
      return
    }
    this.active = true
    this.pinLod0(true)

    for (let i = 0; i < this.entries.length; i++) {
      const e = this.entries[i]
      const localP = this.computeItemLocalProgress(e, p, sceneCfg.staggerMode, sceneCfg.staggerSpread)
      e.rig.apply(localP, spec)
    }

    if (this.paintedGrass) {
      if (sceneCfg.includeGrass) {
        this.paintedGrass.applyGrowthScales((_mesh, idx, cluster) =>
          this.computeGrassScale(cluster, idx, p, spec, sceneCfg),
        )
      } else {
        this.paintedGrass.resetGrowthScales()
      }
    }
  }

  reset(): void {
    if (!this.active) return
    this.active = false
    for (let i = 0; i < this.entries.length; i++) {
      this.entries[i].rig.reset()
    }
    this.pinLod0(false)
    this.paintedGrass?.resetGrowthScales()
  }

  /**
   * Non-mutating community growth telemetry for automated Agent verification:
   * reports staggered plant launch windows, active plant counts across `[0..1]`, and per-plant probe invariants.
   */
  probe(spec: GrowthAnimSpec, sceneCfg: SceneGrowthConfig, sampleCount = 9) {
    const N = Math.max(3, Math.min(25, Math.round(sampleCount)))
    const grassMeshes = this.paintedGrass?.getGrowthInstanceMeshes() ?? []
    let grassClusters = 0
    for (const gm of grassMeshes) grassClusters += gm.clusters.length

    let totalNanCount = 0
    let maxRestResidual = 0
    const plantSummaries = this.entries.map(e => {
      const p = e.rig.probe(spec, 5)
      totalNanCount += p.invariants.nanCount
      if (p.invariants.restMaxResidual > maxRestResidual) {
        maxRestResidual = p.invariants.restMaxResidual
      }
      return {
        id: e.id,
        name: e.item.name,
        kind: e.item.kind,
        ecoTier: Number(e.ecoTier.toFixed(2)),
        radialDist: Number(Math.hypot(e.x - this.centerX, e.z - this.centerZ).toFixed(3)),
        height: p.restBounds.height,
        overshootPeakHeightRatio: p.invariants.overshootPeakHeightRatio,
      }
    })

    const timeline = Array.from({ length: N }, (_, idx) => {
      const gp = idx / (N - 1)
      let startedPlants = 0
      let completedPlants = 0
      let meanLocalProgress = 0
      for (const e of this.entries) {
        const lp = this.computeItemLocalProgress(e, gp, sceneCfg.staggerMode, sceneCfg.staggerSpread)
        if (lp > 0.001) startedPlants++
        if (lp >= 0.999) completedPlants++
        meanLocalProgress += lp
      }
      let activeGrass = 0
      if (sceneCfg.includeGrass && grassClusters > 0) {
        for (const gm of grassMeshes) {
          for (let c = 0; c < gm.clusters.length; c++) {
            const [, sy] = this.computeGrassScale(gm.clusters[c], c, gp, spec, sceneCfg)
            if (sy > 0.01) activeGrass++
          }
        }
      }
      return {
        progress: Number(gp.toFixed(4)),
        startedPlants,
        completedPlants,
        meanPlantProgress: this.entries.length > 0 ? Number((meanLocalProgress / this.entries.length).toFixed(4)) : 1,
        activeGrassClusters: activeGrass,
      }
    })

    return {
      plantCount: this.entries.length,
      paintedGrassClusters: grassClusters,
      staggerMode: sceneCfg.staggerMode,
      staggerSpread: sceneCfg.staggerSpread,
      includeGrass: sceneCfg.includeGrass,
      centerXZ: [Number(this.centerX.toFixed(3)), Number(this.centerZ.toFixed(3))],
      maxRadius: Number(this.maxRadius.toFixed(3)),
      plants: plantSummaries,
      timeline,
      invariants: {
        nanCount: totalNanCount,
        restMaxResidual: Number(maxRestResidual.toFixed(6)),
      },
    }
  }

  /** Creates a unified Morph Target GLB baker for `exportGlb` capturing EVERY staggered plant + painted grass tuft. */
  createExportBakeProvider(sceneCfg: SceneGrowthConfig) {
    return (_root: Object3D, keyframes: number, spec: GrowthAnimSpec): GrowthExportBakedData | undefined => {
      const K = Math.max(4, Math.min(24, Math.round(keyframes)))
      const targetNames = Array.from({ length: K }, (_, k) => `growth_${String(k).padStart(2, '0')}`)
      const meshDeltas = new Map<Mesh, Float32Array[]>()

      for (const e of this.entries) {
        const baked = e.rig.bakeMorphTargets(spec, K, globalT =>
          this.computeItemLocalProgress(e, globalT, sceneCfg.staggerMode, sceneCfg.staggerSpread),
        )
        for (const bm of baked) {
          meshDeltas.set(bm.mesh, bm.deltas)
        }
      }

      const grassLookup = new Map<InstancedMesh, GrassPaintCluster[]>()
      if (sceneCfg.includeGrass && this.paintedGrass) {
        for (const gm of this.paintedGrass.getGrowthInstanceMeshes()) {
          grassLookup.set(gm.mesh, gm.clusters)
        }
      }

      if (meshDeltas.size === 0 && grassLookup.size === 0) return undefined

      return {
        meshDeltas,
        ...(grassLookup.size > 0 ? {
          instanceScaleAt: (instMesh: InstancedMesh, instanceIndex: number, globalT: number): [number, number, number] => {
            const list = grassLookup.get(instMesh)
            const cluster = list?.[instanceIndex]
            if (!cluster) return [1, 1, 1]
            return this.computeGrassScale(cluster, instanceIndex, globalT, spec, sceneCfg)
          },
        } : {}),
        targetNames,
        duration: spec.duration,
        clipName: 'ScenePlantGrowth',
      }
    }
  }
}
