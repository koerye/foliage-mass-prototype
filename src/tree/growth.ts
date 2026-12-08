// Unified Plant Growth Animation Engine (Game-VFX & Botanical Staged Growth).
//
// Supports ALL 11 Vegetation Studio plant kinds (broadleaf, conifer, palm, bamboo, lotus,
// grass, fern, flowerbed, botanical, underwater, vine) plus generic 3D vegetation meshes
// (clay/AI plants) at locked 60fps via precomputed typed-array vertex bindings:
// - SpineWoodBinding: true 3D curved spine elongation, tapered shoot tips, radial squash/plump
//   thickening, and parent->socket->child causal branching cascades.
// - TubeSweepBinding: arc-length/height polyline sweeps (vines zipping along 3D host paths,
//   bamboo culms, lotus/flower/botanical stems, kelp ribbons, coral branches, sponge tubes).
// - ComponentPopBinding: connected-component pivot elastic pop-in with damped overshoot spring,
//   squash-and-stretch, 3D unfurl tilt, leafCorner sync, and tender-sprout highlight flash.
// - Morph Target Baker: samples exact relative POSITION deltas into glTF 2.0 Morph Targets +
//   AnimationClip so exported GLBs play natively in Blender, Unity, Unreal, and Three.js.
import {
  Box3, BufferAttribute, BufferGeometry, Color, MathUtils, Mesh, Vector3, type Object3D,
} from 'three'
import {
  evalCropTelemetryScalars, evaluateCropPartAtStage, evaluateCropRigAtStage, extractPickedCropFruitScene,
  FARM_STAGES, farmStageIds, resolveFarmStageIndex,
  type CropGeometryPartBinding, type CropHarvestFruitInfo, type CropRigData, type FarmStageId, type FarmStageMeta,
} from './crop'
import type { Branch, Skeleton } from './skeleton'
import type { TreeSpec } from './spec'

export {
  evalCropTelemetryScalars, extractPickedCropFruitScene, FARM_STAGES, farmStageIds, resolveFarmStageIndex,
  type CropHarvestFruitInfo, type FarmStageId, type FarmStageMeta,
}

export const growthPresetIds = [
  'bouncy-build',
  'magic-pop',
  'botanical-unfold',
  'spring-bloom',
  'farm-stages',
] as const
export type GrowthPresetId = typeof growthPresetIds[number]

export type StageExportMode = 'multi-clip' | 'transition' | 'static-stage' | 'stage-pack-zip' | 'picked-fruit'

export interface GrowthClipDefinition {
  name: string
  duration: number
  /** Keyframe timestamps in seconds `[t_0, ..., t_{T-1}]` (`t_0 = 0`, `t_{T-1} = duration`). */
  times: number[]
  /** For each morph target `m in [0..M-1]`, an array of `times.length` weights in `[0, 1]`. */
  morphWeights: number[][]
  /** Optional scalar curves (`Stage`, `Ripeness`, `Wither`) of length `times.length` for UE5 Root float curves. */
  scalarCurves?: Record<string, number[]>
}

export interface GrowthAnimSpec {
  preset: GrowthPresetId
  /** Total animation duration in seconds (0.4..16). */
  duration: number
  /** Elastic overshoot amplitude (0..0.65). Higher = punchier game/VFX pop. */
  overshoot: number
  /** Cascade stagger across branches, stems, and foliage clusters (0..1). */
  cascade: number
  /** 3D unfurl tilt & squash-stretch expressiveness (0..1). */
  uncurl: number
  /** Tender-sprout bright highlight tint during pop-in (0..1). */
  sproutTint: number
  /** Keep trunk & main wood mature at 100% (used for spring-bloom leaf/flower bursts). */
  keepWood: boolean
  /** Normalized progress when woody skeleton finishes extending (0.15..0.82). */
  woodRatio: number
  /** Normalized progress when foliage starts popping in (0..0.75). */
  leafStart: number
  /** Normalized progress when flowers/blossoms/accents start popping in (0.12..0.90). */
  flowerStart: number
  /** Vibrant sprout highlight color hex. */
  sproutColor: string
  /** Optional start stage in `[0, 5]` when using `farm-stages` (`0=破土, 1=发芽, 2=成苗, 3=开花, 4=结果, 5=枯萎`). */
  fromStage?: number
  /** Optional end stage in `[0, 5]` when using `farm-stages`. */
  toStage?: number
}

export interface GrowthPresetMeta {
  id: GrowthPresetId
  label: string
  icon: string
  description: string
  spec: GrowthAnimSpec
}

export const GROWTH_PRESETS: Record<GrowthPresetId, GrowthPresetMeta> = {
  'bouncy-build': {
    id: 'bouncy-build',
    label: 'Q弹建造',
    icon: '⚡',
    description: '明快节奏 + 弹性过冲弹出，强调游戏建造与 VFX 交互爽感',
    spec: {
      preset: 'bouncy-build',
      duration: 1.8,
      overshoot: 0.34,
      cascade: 0.72,
      uncurl: 0.50,
      sproutTint: 0.34,
      keepWood: false,
      woodRatio: 0.48,
      leafStart: 0.26,
      flowerStart: 0.64,
      sproutColor: '#d6f868',
    },
  },
  'magic-pop': {
    id: 'magic-pop',
    label: '魔法涌现',
    icon: '✨',
    description: '超快爆发 + 强过冲 Q 弹，适合技能召唤与场景瞬时刷出',
    spec: {
      preset: 'magic-pop',
      duration: 1.15,
      overshoot: 0.50,
      cascade: 0.55,
      uncurl: 0.65,
      sproutTint: 0.50,
      keepWood: false,
      woodRatio: 0.38,
      leafStart: 0.18,
      flowerStart: 0.52,
      sproutColor: '#ecff7a',
    },
  },
  'botanical-unfold': {
    id: 'botanical-unfold',
    label: '舒展生长',
    icon: '🌱',
    description: '舒缓植物学延时节奏，柔和抽枝舒叶与嫩绿转成熟色过渡',
    spec: {
      preset: 'botanical-unfold',
      duration: 3.4,
      overshoot: 0.08,
      cascade: 0.86,
      uncurl: 0.58,
      sproutTint: 0.42,
      keepWood: false,
      woodRatio: 0.58,
      leafStart: 0.36,
      flowerStart: 0.72,
      sproutColor: '#c9ea66',
    },
  },
  'spring-bloom': {
    id: 'spring-bloom',
    label: '春季抽叶',
    icon: '🌸',
    description: '保留成熟树干枝架，嫩叶与花朵沿枝梢弹性绽放',
    spec: {
      preset: 'spring-bloom',
      duration: 2.0,
      overshoot: 0.28,
      cascade: 0.78,
      uncurl: 0.54,
      sproutTint: 0.46,
      keepWood: true,
      woodRatio: 0.20,
      leafStart: 0.02,
      flowerStart: 0.48,
      sproutColor: '#daf878',
    },
  },
  'farm-stages': {
    id: 'farm-stages',
    label: '农场阶段',
    icon: '🌾',
    description: '破土→发芽→成苗→开花→结果→枯萎六阶段农场生命周期，配 Q 弹 MG 节奏过冲与多动画栈自由导出',
    spec: {
      preset: 'farm-stages',
      duration: 6.0,
      overshoot: 0.44,
      cascade: 0.76,
      uncurl: 0.64,
      sproutTint: 0.36,
      keepWood: false,
      woodRatio: 0.44,
      leafStart: 0.20,
      flowerStart: 0.56,
      sproutColor: '#d4f668',
      fromStage: 0,
      toStage: 5,
    },
  },
}

export function defaultGrowthSpec(preset: GrowthPresetId = 'bouncy-build'): GrowthAnimSpec {
  return { ...GROWTH_PRESETS[preset].spec }
}

export function parseGrowthSpec(raw?: Partial<GrowthAnimSpec>): GrowthAnimSpec {
  const preset: GrowthPresetId = raw?.preset && raw.preset in GROWTH_PRESETS ? raw.preset : 'bouncy-build'
  const base = GROWTH_PRESETS[preset].spec
  const num = (v: unknown, lo: number, hi: number, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) ? MathUtils.clamp(v, lo, hi) : fallback
  const hasStages = preset === 'farm-stages' || raw?.fromStage !== undefined || raw?.toStage !== undefined
  return {
    preset,
    duration: num(raw?.duration, 0.4, 12, base.duration),
    overshoot: num(raw?.overshoot, 0, 0.65, base.overshoot),
    cascade: num(raw?.cascade, 0, 1, base.cascade),
    uncurl: num(raw?.uncurl, 0, 1, base.uncurl),
    sproutTint: num(raw?.sproutTint, 0, 1, base.sproutTint),
    keepWood: typeof raw?.keepWood === 'boolean' ? raw.keepWood : base.keepWood,
    woodRatio: num(raw?.woodRatio, 0.15, 0.82, base.woodRatio),
    leafStart: num(raw?.leafStart, 0, 0.75, base.leafStart),
    flowerStart: num(raw?.flowerStart, 0.12, 0.90, base.flowerStart),
    sproutColor: typeof raw?.sproutColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.sproutColor)
      ? raw.sproutColor
      : base.sproutColor,
    ...(hasStages
      ? {
          fromStage: num(raw?.fromStage, 0, 5, base.fromStage ?? 0),
          toStage: num(raw?.toStage, 0, 5, base.toStage ?? 5),
        }
      : {}),
  }
}

/** Metadata emitted cheaply by `buildWood`, `buildPalmWood`, and `buildTwigs` onto `geometry.userData`. */
export interface WoodGrowthSpan {
  kind: 'branch' | 'root' | 'strand' | 'fruit'
  branchId?: number
  startVert: number
  endVert: number
  /** Ordered spine centerline points `[x, y, z][]` for `'branch'` and `'root'`. */
  pts?: [number, number, number][]
  /** Parameter `t in [0, 1]` corresponding to each spine point. */
  ts?: number[]
  /** Vertices per emitted ring row (enables O(1) exact ring binding). */
  cols?: number
  /** Number of ring rows emitted sequentially from `startVert`. */
  rings?: number
  /** Pivot center for discrete sub-objects like palm coconuts. */
  center?: [number, number, number]
  /** Deterministic index among peer roots/fruits. */
  index?: number
}

export interface WoodBranchTimingNode {
  id: number
  role: 'trunk' | 'primary' | 'secondary' | 'dead' | string
  level: number
  parentId?: number
  socket?: number
  length: number
  startDelay?: number
}

export interface TwigGrowthSpan {
  startVert: number
  endVert: number
  parentBranchId?: number
  pts: [number, number, number][]
}

// ---------------------------------------------------------------------------
// Core VFX Easing & Elastic Spring Curves
// ---------------------------------------------------------------------------

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v
}

/** Exact analytical inverse of `tipU(uRaw) = 1 - (1 - uRaw)^2.5`: returns local `uRaw in [0, 1]`
 *  at which an advancing trunk/culm/branch shoot tip physically reaches spine coordinate `socket in [0, 1]`. */
export function tipArrivalRawU(socket: number): number {
  const s = clamp01(socket)
  if (s <= 0) return 0
  if (s >= 0.9999) return 1
  return 1 - Math.pow(1 - s, 0.4)
}

function smoothstep(e0: number, e1: number, x: number): number {
  const span = e1 - e0
  if (Math.abs(span) < 1e-6) return x >= e1 ? 1 : 0
  const t = clamp01((x - e0) / span)
  return t * t * (3 - 2 * t)
}

/**
 * Snappy damped elastic-pop curve strictly anchored at `f(0) = 0` and `f(1) = 1`.
 * - When `overshoot === 0`: smooth monotonic cubic ease-out (`0 -> 1`).
 * - When `overshoot > 0`: calibrated fast rise whose peak accurately hits `~1 + overshoot`
 *   near `u ≈ 0.42`, crisp game-feel recoil near `u ≈ 0.83`, and exact settle to `1.0` at `u = 1.0`.
 */
export function evalGrowthSpring(u: number, overshoot: number): number {
  if (u <= 0) return 0
  if (u >= 1) return 1
  const k = Math.max(0, Math.min(0.70, overshoot))
  const inv = 1 - u
  const cubic = 1 - inv * inv * inv
  if (k < 1e-4) {
    return cubic
  }
  const inv2 = inv * inv
  const fastRise = 1 - inv2 * inv2 * inv2 * inv
  const w = Math.min(1, k / 0.06)
  const carrier = cubic + (fastRise - cubic) * w
  // sin(2π * u^1.58): 0 at 0, +1 at u≈0.42, 0 at u≈0.65, -1 at u≈0.83, 0 at 1.0
  const phase = Math.pow(u, 1.58)
  const osc = Math.sin(Math.PI * 2 * phase)
  const damp = Math.pow(inv, 0.85)
  const val = carrier + (k * 1.63 + w * 0.030) * osc * damp
  return val < 0 ? 0 : val
}

/** Fast deterministic hash in [0, 1] from integer seed. */
function hash01(i: number): number {
  let x = (i * 0x27d4eb2d) | 0
  x = Math.imul(x ^ (x >>> 15), 0x85ebca6b)
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35)
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296
}

// ---------------------------------------------------------------------------
// Connected Component Decomposition (Path-Compressed Union-Find)
// ---------------------------------------------------------------------------

interface ComponentPartition {
  count: number
  /** Component id for each vertex [0..vertCount-1]. */
  compOf: Int32Array
  /** Compacted vertex indices grouped by component. */
  members: Int32Array
  /** Start offset in `members` for component `c`; length is `offsets[c+1] - offsets[c]`. */
  offsets: Int32Array
}

function partitionConnectedComponents(geo: BufferGeometry): ComponentPartition {
  const pos = geo.getAttribute('position')
  const n = pos ? pos.count : 0
  if (n === 0) {
    return {
      count: 0,
      compOf: new Int32Array(0),
      members: new Int32Array(0),
      offsets: new Int32Array(1),
    }
  }
  const parent = new Int32Array(n)
  for (let i = 0; i < n; i++) parent[i] = i

  const find = (a: number): number => {
    let r = a
    while (parent[r] !== r) r = parent[r]
    let cur = a
    while (cur !== r) {
      const nxt = parent[cur]
      parent[cur] = r
      cur = nxt
    }
    return r
  }
  const unite = (a: number, b: number) => {
    if (a < 0 || b < 0 || a >= n || b >= n) return
    const ra = find(a), rb = find(b)
    if (ra !== rb) {
      if (ra < rb) parent[rb] = ra
      else parent[ra] = rb
    }
  }

  const idx = geo.index
  if (idx) {
    const arr = idx.array
    const len = arr.length - (arr.length % 3)
    for (let i = 0; i < len; i += 3) {
      const a = arr[i], b = arr[i + 1], c = arr[i + 2]
      unite(a, b)
      unite(b, c)
    }
  } else {
    const len = n - (n % 3)
    for (let i = 0; i < len; i += 3) {
      unite(i, i + 1)
      unite(i + 1, i + 2)
    }
  }

  const rootToId = new Int32Array(n).fill(-1)
  const compOf = new Int32Array(n)
  let count = 0
  for (let i = 0; i < n; i++) {
    const r = find(i)
    let id = rootToId[r]
    if (id < 0) {
      id = count++
      rootToId[r] = id
    }
    compOf[i] = id
  }

  const counts = new Int32Array(count)
  for (let i = 0; i < n; i++) counts[compOf[i]]++
  const offsets = new Int32Array(count + 1)
  for (let c = 0; c < count; c++) offsets[c + 1] = offsets[c] + counts[c]
  const cursor = offsets.slice(0, count)
  const members = new Int32Array(n)
  for (let i = 0; i < n; i++) {
    const c = compOf[i]
    members[cursor[c]++] = i
  }
  return { count, compOf, members, offsets }
}

// ---------------------------------------------------------------------------
// Spatial Arrival Anchor Table (links wood/stem/vine arrival times to leaves & flowers)
// ---------------------------------------------------------------------------

interface SocketArrivalScratch {
  /** Exact global normalized progress `t in [0, 1]` when the parent tip reaches socket `u`. */
  arrivalProgress: number
  /** True iff the parent tip (and all its ancestors) has physically reached socket `u` at `progress`. */
  arrived: boolean
  /** Live vertical flexion/recoil offset of the parent at socket `u`. */
  dy: number
}

interface LiveParentSocketProvider {
  sampleLiveVerticalOffset(progress: number, spec: GrowthAnimSpec, itemIdx: number, u: number): number
  sampleSocketArrival(
    progress: number,
    spec: GrowthAnimSpec,
    itemIdx: number,
    u: number,
    out: SocketArrivalScratch,
  ): void
  resolveBranchSocket?(
    branchId: number,
    px: number,
    py: number,
    pz: number,
  ): { itemIdx: number; u: number; normTime: number } | undefined
}

interface ArrivalAnchor {
  x: number
  y: number
  z: number
  /** Normalized base arrival factor in [0, 1] along woody/stem growth phase. */
  normTime: number
  provider?: LiveParentSocketProvider
  itemIdx?: number
  itemU?: number
  /** Topological branching depth (`0` = trunk/culm/primary stem, `>= 1` = child branch/tendril/shoot). */
  level?: number
}

interface SampledArrival {
  normTime: number
  provider?: LiveParentSocketProvider
  itemIdx: number
  itemU: number
}

const ARRIVAL_SLABS = 12

class ArrivalField {
  private readonly xs: Float32Array
  private readonly ys: Float32Array
  private readonly zs: Float32Array
  private readonly ts: Float32Array
  private readonly providers: (LiveParentSocketProvider | undefined)[]
  private readonly itemIdxs: Int32Array
  private readonly itemUs: Float32Array
  private readonly levels: Uint8Array
  private readonly slabOffsets?: Int32Array
  private readonly yMin: number
  private readonly invSpanY: number
  readonly hasChildBranchAnchors: boolean
  readonly count: number

  constructor(anchors: ArrivalAnchor[]) {
    this.count = anchors.length
    this.xs = new Float32Array(this.count)
    this.ys = new Float32Array(this.count)
    this.zs = new Float32Array(this.count)
    this.ts = new Float32Array(this.count)
    this.providers = new Array(this.count)
    this.itemIdxs = new Int32Array(this.count).fill(-1)
    this.itemUs = new Float32Array(this.count)
    this.levels = new Uint8Array(this.count)
    let anyChild = false
    for (let i = 0; i < this.count; i++) {
      if ((anchors[i].level ?? 0) >= 1) {
        anyChild = true
        break
      }
    }
    this.hasChildBranchAnchors = anyChild
    if (this.count === 0) {
      this.yMin = 0
      this.invSpanY = 1
      return
    }

    if (this.count <= 48) {
      for (let i = 0; i < this.count; i++) {
        this.xs[i] = anchors[i].x
        this.ys[i] = anchors[i].y
        this.zs[i] = anchors[i].z
        this.ts[i] = anchors[i].normTime
        this.providers[i] = anchors[i].provider
        this.itemIdxs[i] = anchors[i].itemIdx ?? -1
        this.itemUs[i] = anchors[i].itemU ?? 0
        this.levels[i] = Math.min(255, Math.max(0, anchors[i].level ?? 0))
      }
      this.yMin = 0
      this.invSpanY = 1
      return
    }

    // Y-slab spatial bucketing for O(1)-slab exact nearest-anchor lookup on dense trees/corals/vines
    let yLo = Infinity, yHi = -Infinity
    for (let i = 0; i < this.count; i++) {
      const y = anchors[i].y
      if (y < yLo) yLo = y
      if (y > yHi) yHi = y
    }
    this.yMin = yLo
    const span = Math.max(1e-4, yHi - yLo)
    this.invSpanY = 1 / span

    const counts = new Int32Array(ARRIVAL_SLABS)
    const slabOf = new Int32Array(this.count)
    for (let i = 0; i < this.count; i++) {
      const s = Math.min(ARRIVAL_SLABS - 1, Math.max(0, Math.floor((anchors[i].y - yLo) * this.invSpanY * ARRIVAL_SLABS)))
      slabOf[i] = s
      counts[s]++
    }
    const offsets = new Int32Array(ARRIVAL_SLABS + 1)
    for (let s = 0; s < ARRIVAL_SLABS; s++) offsets[s + 1] = offsets[s] + counts[s]
    const cursor = offsets.slice(0, ARRIVAL_SLABS)
    for (let i = 0; i < this.count; i++) {
      const dst = cursor[slabOf[i]]++
      this.xs[dst] = anchors[i].x
      this.ys[dst] = anchors[i].y
      this.zs[dst] = anchors[i].z
      this.ts[dst] = anchors[i].normTime
      this.providers[dst] = anchors[i].provider
      this.itemIdxs[dst] = anchors[i].itemIdx ?? -1
      this.itemUs[dst] = anchors[i].itemU ?? 0
      this.levels[dst] = Math.min(255, Math.max(0, anchors[i].level ?? 0))
    }
    this.slabOffsets = offsets
  }

  /** Returns nearest anchor's normalized arrival time in [0, 1] and parent spine socket reference. */
  sampleDetail(x: number, y: number, z: number, fallback: number, preferChildBranches = false): SampledArrival {
    if (this.count === 0) return { normTime: fallback, itemIdx: -1, itemU: 0 }
    let bestD2 = Infinity
    let bestIdx = -1
    const xs = this.xs, ys = this.ys, zs = this.zs, lvls = this.levels
    const trunkBias = preferChildBranches && this.hasChildBranchAnchors ? 0.022 : 0
    const offsets = this.slabOffsets
    if (!offsets) {
      for (let i = 0; i < this.count; i++) {
        const dx = x - xs[i], dy = y - ys[i], dz = z - zs[i]
        const d2 = dx * dx + dy * dy + dz * dz + (trunkBias > 0 && lvls[i] === 0 ? trunkBias : 0)
        if (d2 < bestD2) {
          bestD2 = d2
          bestIdx = i
        }
      }
      return bestIdx < 0
        ? { normTime: fallback, itemIdx: -1, itemU: 0 }
        : {
            normTime: this.ts[bestIdx],
            provider: this.providers[bestIdx],
            itemIdx: this.itemIdxs[bestIdx],
            itemU: this.itemUs[bestIdx],
          }
    }

    const slabH = 1 / (this.invSpanY * ARRIVAL_SLABS)
    const s0 = Math.min(ARRIVAL_SLABS - 1, Math.max(0, Math.floor((y - this.yMin) * this.invSpanY * ARRIVAL_SLABS)))
    const scanSlab = (s: number) => {
      const a = offsets[s], b = offsets[s + 1]
      for (let i = a; i < b; i++) {
        const dx = x - xs[i], dy = y - ys[i], dz = z - zs[i]
        const d2 = dx * dx + dy * dy + dz * dz + (trunkBias > 0 && lvls[i] === 0 ? trunkBias : 0)
        if (d2 < bestD2) {
          bestD2 = d2
          bestIdx = i
        }
      }
    }
    scanSlab(s0)
    for (let delta = 1; delta < ARRIVAL_SLABS; delta++) {
      const lo = s0 - delta
      const hi = s0 + delta
      let anyPossible = false
      if (lo >= 0) {
        const boundaryY = this.yMin + (lo + 1) * slabH
        const minDy = Math.max(0, y - boundaryY)
        if (minDy * minDy < bestD2) {
          scanSlab(lo)
          anyPossible = true
        }
      }
      if (hi < ARRIVAL_SLABS) {
        const boundaryY = this.yMin + hi * slabH
        const minDy = Math.max(0, boundaryY - y)
        if (minDy * minDy < bestD2) {
          scanSlab(hi)
          anyPossible = true
        }
      }
      if (!anyPossible && lo < 0 && hi >= ARRIVAL_SLABS) break
      if (!anyPossible) break
    }
    return bestIdx < 0
      ? { normTime: fallback, itemIdx: -1, itemU: 0 }
      : {
          normTime: this.ts[bestIdx],
          provider: this.providers[bestIdx],
          itemIdx: this.itemIdxs[bestIdx],
          itemU: this.itemUs[bestIdx],
        }
  }

  /** Returns nearest anchor's normalized arrival time in [0, 1], or `fallback` when empty. */
  sample(x: number, y: number, z: number, fallback: number): number {
    return this.sampleDetail(x, y, z, fallback).normTime
  }
}

// ---------------------------------------------------------------------------
// Polyline Evaluation Helpers
// ---------------------------------------------------------------------------

function evalPolylineInto(
  pts: Float32Array,
  u: number,
  out: [number, number, number],
): void {
  const n = (pts.length / 3) | 0
  if (n === 0) {
    out[0] = 0; out[1] = 0; out[2] = 0
    return
  }
  if (n === 1 || u <= 0) {
    out[0] = pts[0]; out[1] = pts[1]; out[2] = pts[2]
    return
  }
  if (u >= 1) {
    const o = (n - 1) * 3
    out[0] = pts[o]; out[1] = pts[o + 1]; out[2] = pts[o + 2]
    return
  }
  const f = u * (n - 1)
  const i = Math.min(n - 2, Math.floor(f))
  const a = f - i
  const o0 = i * 3, o1 = (i + 1) * 3
  out[0] = pts[o0] + (pts[o1] - pts[o0]) * a
  out[1] = pts[o0 + 1] + (pts[o1 + 1] - pts[o0 + 1]) * a
  out[2] = pts[o0 + 2] + (pts[o1 + 2] - pts[o0 + 2]) * a
}

function projectToPolyline(
  px: number, py: number, pz: number,
  pts: Float32Array,
  outCenter: [number, number, number],
): number {
  const n = (pts.length / 3) | 0
  if (n <= 1) {
    outCenter[0] = n ? pts[0] : px
    outCenter[1] = n ? pts[1] : py
    outCenter[2] = n ? pts[2] : pz
    return 0
  }
  let bestD2 = Infinity
  let bestU = 0
  let bx = pts[0], by = pts[1], bz = pts[2]
  for (let i = 0; i < n - 1; i++) {
    const o0 = i * 3, o1 = (i + 1) * 3
    const ax = pts[o0], ay = pts[o0 + 1], az = pts[o0 + 2]
    const vx = pts[o1] - ax, vy = pts[o1 + 1] - ay, vz = pts[o1 + 2] - az
    const len2 = vx * vx + vy * vy + vz * vz
    let segT = 0
    if (len2 > 1e-10) {
      segT = clamp01(((px - ax) * vx + (py - ay) * vy + (pz - az) * vz) / len2)
    }
    const cx = ax + vx * segT, cy = ay + vy * segT, cz = az + vz * segT
    const dx = px - cx, dy = py - cy, dz = pz - cz
    const d2 = dx * dx + dy * dy + dz * dz
    if (d2 < bestD2) {
      bestD2 = d2
      bestU = (i + segT) / (n - 1)
      bx = cx; by = cy; bz = cz
    }
  }
  outCenter[0] = bx; outCenter[1] = by; outCenter[2] = bz
  return bestU
}

// ---------------------------------------------------------------------------
// Per-Mesh Binding Interfaces & Implementations
// ---------------------------------------------------------------------------

interface MeshGrowthBinding {
  readonly mesh: Mesh
  readonly geometry: BufferGeometry
  readonly basePos: Float32Array
  /** Evaluates animated positions at global `progress in [0, 1]` directly into `outPos` (and optional live `color`/`leafCorner`). */
  evaluate(progress: number, spec: GrowthAnimSpec, outPos: Float32Array, updateLiveExtras: boolean): void
  /** Optional native stage-coordinate (`s in [0, 5]`) biomechanical evaluator (used by `CropStageBinding`). */
  evaluateStage?(stageS: number, spec: GrowthAnimSpec, outPos: Float32Array, updateLiveExtras: boolean): void
  /** Restores exact untouched rest pose (`position`, `color`, `leafCorner`). */
  reset(): void
}

/** Fraction of each `[k, k+1]` stage window spent growing; the remainder holds the finished stage pose. */
const STAGE_ACTIVE_FRAC = 0.72

/**
 * Stage-Beat Rhythm Shaper ("grow -> hold"):
 * Preserves exact integer stage anchors `s in {0, 1, 2, 3, 4, 5}` while each `[k, k+1]` transition
 * plays out in the first `STAGE_ACTIVE_FRAC` of the window with a soft ease, then holds the
 * finished stage pose so every farm stage reads as a distinct beat instead of one continuous morph.
 */
function remapMgStageBeat(stageS: number): number {
  const s = MathUtils.clamp(stageS, 0, 5)
  const k = Math.min(4, Math.floor(s))
  const f = s - k
  if (f <= 1e-5 || f >= 0.99999) return s
  const a = clamp01(f / STAGE_ACTIVE_FRAC)
  const smooth = a * a * (3 - 2 * a)
  return k + MathUtils.lerp(a, smooth, 0.5)
}

class CropStageBinding implements MeshGrowthBinding {
  readonly geometry: BufferGeometry
  readonly basePos: Float32Array
  private readonly baseNorm?: Float32Array
  private readonly partBinding?: CropGeometryPartBinding

  constructor(
    readonly mesh: Mesh,
    private readonly rigData: CropRigData,
  ) {
    this.geometry = mesh.geometry
    this.partBinding = this.geometry.userData?.cropPartBinding as CropGeometryPartBinding | undefined
    const posAttr = this.geometry.getAttribute('position') as BufferAttribute
    this.basePos = new Float32Array(posAttr.array as Float32Array)
    const normAttr = this.geometry.getAttribute('normal') as BufferAttribute | undefined
    if (normAttr && normAttr.array instanceof Float32Array) {
      this.baseNorm = new Float32Array(normAttr.array)
    }
  }

  evaluateStage(stageS: number, spec: GrowthAnimSpec, outPos: Float32Array, updateLiveExtras = false): void {
    const s = MathUtils.clamp(stageS, 0, 5)
    if (Math.abs(s - 4.0) < 1e-5) {
      outPos.set(this.basePos)
      if (updateLiveExtras && this.baseNorm) {
        const normAttr = this.geometry.getAttribute('normal') as BufferAttribute | undefined
        if (normAttr) {
          ;(normAttr.array as Float32Array).set(this.baseNorm)
          normAttr.needsUpdate = true
        }
      }
      return
    }
    const sBeat = remapMgStageBeat(s)
    const normAttr = updateLiveExtras
      ? (this.geometry.getAttribute('normal') as BufferAttribute | undefined)
      : undefined
    const outNorm = normAttr && normAttr.array instanceof Float32Array
      ? (normAttr.array as Float32Array)
      : undefined
    if (this.partBinding) {
      evaluateCropPartAtStage(this.rigData, this.partBinding, sBeat, spec.overshoot, outPos, outNorm)
    } else {
      evaluateCropRigAtStage(this.rigData, sBeat, spec.overshoot, outPos, outNorm)
    }
    if (normAttr) {
      normAttr.needsUpdate = true
    }
  }

  evaluate(progress: number, spec: GrowthAnimSpec, outPos: Float32Array, updateLiveExtras = false): void {
    const p = clamp01(progress)
    const isStaged = spec.preset === 'farm-stages' || spec.fromStage !== undefined || spec.toStage !== undefined
    const s = isStaged
      ? MathUtils.lerp(spec.fromStage ?? 0, spec.toStage ?? 5, p)
      : p * 4.0
    this.evaluateStage(s, spec, outPos, updateLiveExtras)
  }

  reset(): void {
    const posAttr = this.geometry.getAttribute('position') as BufferAttribute | undefined
    if (posAttr) {
      ;(posAttr.array as Float32Array).set(this.basePos)
      posAttr.needsUpdate = true
    }
    if (this.baseNorm) {
      const normAttr = this.geometry.getAttribute('normal') as BufferAttribute | undefined
      if (normAttr) {
        ;(normAttr.array as Float32Array).set(this.baseNorm)
        normAttr.needsUpdate = true
      }
    }
  }
}

interface CompiledSpineItem {
  kind: 'branch' | 'root' | 'fruit'
  startVert: number
  endVert: number
  /** Spine polyline samples `[x0, y0, z0, ...]`. */
  spine: Float32Array
  /** End tangent (unit length) for subtle elastic tip stretch overshoot. */
  endTan: [number, number, number]
  length: number
  /** Normalized schedule within woody phase [0..1]. */
  normStart: number
  normEnd: number
  /** Fruit pivot when `kind === 'fruit'`. */
  pivot: [number, number, number]
  /** Height / level index for uncurl modulation. */
  level: number
  /** Parent item index inside `items` (-1 for trunk/unparented) so unborn child branches ride inside the growing parent tip (zero welded-collar spikes!). */
  parentItemIdx: number
  /** Socket parameter along parent spine in [0..1]. */
  parentSocket: number
  /** Optional external parent binding (e.g. Broadleaf `Twigs` mesh referencing `Trunk and branches` `SpineWoodBinding`). */
  extParentProvider?: LiveParentSocketProvider
  extParentItemIdx: number
}

function buildTopologicalOrder(items: { parentItemIdx: number }[]): Int32Array {
  const n = items.length
  const order = new Int32Array(n)
  if (n === 0) return order
  const visited = new Uint8Array(n)
  let cursor = 0
  const visit = (idx: number) => {
    if (visited[idx] === 2) return
    if (visited[idx] === 1) return
    visited[idx] = 1
    const p = items[idx].parentItemIdx
    if (p >= 0 && p < n && p !== idx) visit(p)
    visited[idx] = 2
    order[cursor++] = idx
  }
  for (let i = 0; i < n; i++) visit(i)
  return order
}

class SpineWoodBinding implements MeshGrowthBinding, LiveParentSocketProvider {
  readonly geometry: BufferGeometry
  readonly basePos: Float32Array
  private readonly items: CompiledSpineItem[]
  private readonly evalOrder: Int32Array
  private readonly vertItem: Int32Array
  private readonly vertU: Float32Array
  private readonly vertRadial: Float32Array
  private readonly branchIdToItemIdx?: Map<number, number>
  private readonly tmpTip: [number, number, number] = [0, 0, 0]
  private readonly tmpRestC: [number, number, number] = [0, 0, 0]
  private readonly tmpProj: [number, number, number] = [0, 0, 0]
  private readonly tmpSock: SocketArrivalScratch = { arrivalProgress: 0, arrived: true, dy: 0 }
  private readonly tmpAncChain = new Int32Array(12)
  private readonly isTwigMesh: boolean
  private readonly scratchURaw: Float32Array
  private readonly scratchTipU: Float32Array
  private readonly scratchThick: Float32Array
  private readonly scratchCurl: Float32Array
  private readonly scratchRecoil: Float32Array
  private readonly scratchBaseDy: Float32Array
  private readonly scratchTipPos: Float32Array

  constructor(
    readonly mesh: Mesh,
    items: CompiledSpineItem[],
    vertItem: Int32Array,
    vertU: Float32Array,
    vertRadial: Float32Array,
    basePos: Float32Array,
    isTwigMesh = false,
    branchIdToItemIdx?: Map<number, number>,
  ) {
    this.geometry = mesh.geometry
    this.basePos = basePos
    this.items = items
    this.evalOrder = buildTopologicalOrder(items)
    this.vertItem = vertItem
    this.vertU = vertU
    this.vertRadial = vertRadial
    this.isTwigMesh = isTwigMesh
    this.branchIdToItemIdx = branchIdToItemIdx
    const nItems = items.length
    this.scratchURaw = new Float32Array(nItems)
    this.scratchTipU = new Float32Array(nItems)
    this.scratchThick = new Float32Array(nItems)
    this.scratchCurl = new Float32Array(nItems)
    this.scratchRecoil = new Float32Array(nItems)
    this.scratchBaseDy = new Float32Array(nItems)
    this.scratchTipPos = new Float32Array(nItems * 3)
  }

  resolveBranchSocket(
    branchId: number,
    px: number,
    py: number,
    pz: number,
  ): { itemIdx: number; u: number; normTime: number } | undefined {
    const itemIdx = this.branchIdToItemIdx?.get(branchId)
    if (itemIdx === undefined || itemIdx < 0 || itemIdx >= this.items.length) return undefined
    const it = this.items[itemIdx]
    const u = projectToPolyline(px, py, pz, it.spine, this.tmpProj)
    return {
      itemIdx,
      u,
      normTime: MathUtils.lerp(it.normStart, it.normEnd, tipArrivalRawU(u)),
    }
  }

  /** Zero-allocation exact causal arrival & live vertical socket query for child twigs, leaves & blossoms. */
  sampleSocketArrival(
    progress: number,
    spec: GrowthAnimSpec,
    itemIdx: number,
    u: number,
    out: SocketArrivalScratch,
  ): void {
    if (spec.keepWood || itemIdx < 0 || itemIdx >= this.items.length) {
      out.arrivalProgress = 0
      out.arrived = true
      out.dy = 0
      return
    }
    const target = this.items[itemIdx]
    if (target.kind === 'fruit') {
      const woodSpan = Math.max(0.16, spec.woodRatio)
      out.arrivalProgress = Math.min(0.86, woodSpan * 0.85 + target.normStart * 0.14)
      out.arrived = progress >= out.arrivalProgress
      out.dy = 0
      return
    }

    // Build root -> ... -> itemIdx ancestor chain in fixed scratch buffer (0 heap allocs)
    const chain = this.tmpAncChain
    let depth = 0
    let cur = itemIdx
    while (cur >= 0 && cur < this.items.length && depth < chain.length) {
      chain[depth++] = cur
      const p = this.items[cur].parentItemIdx
      if (p < 0 || p === cur) break
      cur = p
    }

    const woodSpan = Math.max(0.16, spec.woodRatio)
    let parentArrived = true
    let accDy = 0
    let liveFrontY = this.items[chain[depth - 1]].spine[1]
    let lastTStart = 0
    let lastTEnd = woodSpan
    const sockU = clamp01(u)

    for (let d = depth - 1; d >= 0; d--) {
      const idx = chain[d]
      const it = this.items[idx]
      const nextSocket = d === 0 ? sockU : this.items[chain[d - 1]].parentSocket
      const baseDyHere = accDy
      let tStart: number
      let tEnd: number
      if (it.extParentProvider && it.extParentItemIdx >= 0) {
        it.extParentProvider.sampleSocketArrival(progress, spec, it.extParentItemIdx, it.parentSocket, out)
        tStart = out.arrivalProgress
        tEnd = Math.min(0.97, tStart + Math.max(0.08, 0.20 * woodSpan))
        accDy += out.dy
        if (!out.arrived) {
          parentArrived = false
          evalPolylineInto(it.spine, 0, this.tmpRestC)
          liveFrontY = this.tmpRestC[1] + out.dy
        }
      } else if (this.isTwigMesh) {
        tStart = it.normStart * woodSpan
        tEnd = Math.min(0.95, tStart + Math.max(0.09, (it.normEnd - it.normStart) * woodSpan))
      } else {
        tStart = it.normStart * woodSpan
        tEnd = Math.max(tStart + 0.045, it.normEnd * woodSpan)
      }
      lastTStart = tStart
      lastTEnd = tEnd

      if (!parentArrived) continue

      const uRaw = clamp01((progress - tStart) / Math.max(1e-4, tEnd - tStart))
      let tipU = 0
      if (uRaw >= 0.9999) {
        tipU = 1
        let rec = 0
        if (
          progress < 0.9999
          && !this.isTwigMesh
          && it.kind === 'branch'
          && it.level >= 1
          && spec.overshoot > 0.01
          && tEnd < 0.92
        ) {
          const recSpan = Math.min(0.22, 0.95 - tEnd)
          const rp = (progress - tEnd) / Math.max(0.06, recSpan)
          if (rp > 0 && rp < 1) {
            const env = (1 - rp) * (1 - rp)
            rec = -Math.sin(Math.PI * 2 * rp) * env * spec.overshoot * 0.12 * it.length
            accDy += rec * nextSocket * nextSocket
          }
        }
        const last3 = it.spine.length - 3
        liveFrontY = it.spine[last3 + 1] + baseDyHere + rec
      } else if (uRaw > 0) {
        const inv = 1 - uRaw
        tipU = clamp01(1 - inv * inv * Math.sqrt(inv))
        const curlAmt = progress < 0.9999
          ? inv * inv * spec.uncurl * (it.kind === 'root' ? 0.04 : 0.11) * it.length
          : 0
        accDy += curlAmt * nextSocket * nextSocket
        evalPolylineInto(it.spine, tipU, this.tmpTip)
        liveFrontY = this.tmpTip[1] + baseDyHere + curlAmt * tipU * tipU
      } else {
        liveFrontY = it.spine[1] + baseDyHere
      }
      parentArrived = tipU >= nextSocket - 1e-4
    }

    out.arrivalProgress = lastTStart + (lastTEnd - lastTStart) * tipArrivalRawU(sockU)
    out.arrived = progress >= 0.9999 ? true : parentArrived
    if (progress >= 0.9999) {
      out.dy = 0
    } else if (!parentArrived) {
      evalPolylineInto(target.spine, sockU, this.tmpRestC)
      out.dy = liveFrontY - this.tmpRestC[1]
    } else {
      out.dy = accDy
    }
  }

  /** Stateless O(1) parent-branch vertical flexion/recoil offset so dependent leaves & blossoms stay glued to flexing branches! */
  sampleLiveVerticalOffset(progress: number, spec: GrowthAnimSpec, itemIdx: number, u: number): number {
    if (spec.keepWood || progress >= 0.9999 || itemIdx < 0 || itemIdx >= this.items.length) return 0
    this.sampleSocketArrival(progress, spec, itemIdx, u, this.tmpSock)
    return this.tmpSock.dy
  }

  evaluate(progress: number, spec: GrowthAnimSpec, outPos: Float32Array, _updateLiveExtras: boolean): void {
    const base = this.basePos
    if (spec.keepWood || progress >= 0.9999) {
      outPos.set(base)
      return
    }
    const items = this.items
    const order = this.evalOrder
    const vItem = this.vertItem
    const vU = this.vertU
    const vRad = this.vertRadial
    const woodSpan = Math.max(0.16, spec.woodRatio)
    const tip = this.tmpTip
    const restC = this.tmpRestC
    const ov = spec.overshoot
    const uncurl = spec.uncurl

    const nItems = items.length
    const itemURaw = this.scratchURaw
    const itemTipU = this.scratchTipU
    const itemThick = this.scratchThick
    const itemCurl = this.scratchCurl
    const itemRecoil = this.scratchRecoil
    const itemBaseDy = this.scratchBaseDy
    const itemTipPos = this.scratchTipPos
    const sockScratch = this.tmpSock

    // Single topological pass (parent guaranteed before child at arbitrary branching depth, 0 heap allocs)
    for (let k = 0; k < nItems; k++) {
      const s = order[k]
      const it = items[s]
      let tStart: number
      let tEnd: number
      let baseDy = 0
      let parentReached = true
      const pIdx = it.parentItemIdx

      if (it.kind === 'fruit') {
        tStart = Math.min(0.86, woodSpan * 0.85 + it.normStart * 0.14)
        tEnd = Math.min(0.99, tStart + 0.22)
      } else if (it.extParentProvider && it.extParentItemIdx >= 0) {
        it.extParentProvider.sampleSocketArrival(progress, spec, it.extParentItemIdx, it.parentSocket, sockScratch)
        tStart = sockScratch.arrivalProgress
        tEnd = Math.min(0.97, tStart + Math.max(0.08, 0.20 * woodSpan))
        baseDy = sockScratch.dy
        parentReached = sockScratch.arrived
      } else {
        if (this.isTwigMesh) {
          tStart = it.normStart * woodSpan
          tEnd = Math.min(0.95, tStart + Math.max(0.09, (it.normEnd - it.normStart) * woodSpan))
        } else {
          tStart = it.normStart * woodSpan
          tEnd = Math.max(tStart + 0.045, it.normEnd * woodSpan)
        }
        if (pIdx >= 0) {
          const ps = it.parentSocket
          baseDy = itemBaseDy[pIdx] + (itemCurl[pIdx] + itemRecoil[pIdx]) * ps * ps
          parentReached = itemTipU[pIdx] >= ps - 1e-4
        }
      }
      itemBaseDy[s] = baseDy

      // Hard causal gate: no child branch or twig may sprout 1 frame before its parent tip physically reaches `parentSocket`!
      const uRaw = !parentReached ? 0 : clamp01((progress - tStart) / Math.max(1e-4, tEnd - tStart))
      itemURaw[s] = uRaw
      itemRecoil[s] = 0

      if (it.kind === 'fruit') {
        itemTipU[s] = evalGrowthSpring(uRaw, ov * 1.15)
        continue
      }
      if (uRaw <= 0) {
        itemTipU[s] = 0
        itemThick[s] = 0
        itemCurl[s] = 0
        if (pIdx >= 0 && itemTipU[pIdx] < it.parentSocket) {
          itemTipPos[s * 3] = itemTipPos[pIdx * 3]
          itemTipPos[s * 3 + 1] = itemTipPos[pIdx * 3 + 1]
          itemTipPos[s * 3 + 2] = itemTipPos[pIdx * 3 + 2]
        } else {
          itemTipPos[s * 3] = it.spine[0]
          itemTipPos[s * 3 + 1] = Math.max(0, it.spine[1] + baseDy)
          itemTipPos[s * 3 + 2] = it.spine[2]
        }
        continue
      }
      if (uRaw >= 0.9999) {
        itemTipU[s] = 1
        itemThick[s] = 1
        itemCurl[s] = 0
        // Secondary VFX impulse: subtle vertical tip-dip recoil as child foliage bursts open on branches!
        if (!this.isTwigMesh && it.kind === 'branch' && it.level >= 1 && ov > 0.01 && tEnd < 0.92) {
          const recSpan = Math.min(0.22, 0.95 - tEnd)
          const rp = (progress - tEnd) / Math.max(0.06, recSpan)
          if (rp > 0 && rp < 1) {
            const env = (1 - rp) * (1 - rp)
            itemRecoil[s] = -Math.sin(Math.PI * 2 * rp) * env * ov * 0.12 * it.length
          }
        }
        const last3 = it.spine.length - 3
        itemTipPos[s * 3] = it.spine[last3]
        itemTipPos[s * 3 + 1] = Math.max(0, it.spine[last3 + 1] + baseDy + itemRecoil[s])
        itemTipPos[s * 3 + 2] = it.spine[last3 + 2]
        continue
      }
      const spring = evalGrowthSpring(uRaw, ov * 0.60)
      // Snappy tip travel along spine with subtle overshoot stretch along end tangent
      const inv = 1 - uRaw
      const tipU = clamp01(1 - inv * inv * Math.sqrt(inv))
      const tipOver = Math.max(0, spring - 1) * 0.11 * it.length
      evalPolylineInto(it.spine, tipU, tip)
      const curlAmt = inv * inv * uncurl * (it.kind === 'root' ? 0.04 : 0.11) * it.length
      itemTipU[s] = tipU
      itemTipPos[s * 3] = tip[0] + it.endTan[0] * tipOver
      itemTipPos[s * 3 + 1] = Math.max(0, tip[1] + baseDy + it.endTan[1] * tipOver + curlAmt * tipU * tipU)
      itemTipPos[s * 3 + 2] = tip[2] + it.endTan[2] * tipOver
      // Energetic radial squash-and-stretch plumping (slender shoot -> plump bounce -> exact 1.0)
      const thickBase = Math.pow(uRaw, 0.58)
      itemThick[s] = MathUtils.lerp(thickBase * (0.45 + 0.55 * spring), 1.0, smoothstep(0.86, 1.0, uRaw))
      itemCurl[s] = curlAmt
    }

    const vertCount = (base.length / 3) | 0
    for (let i = 0; i < vertCount; i++) {
      const s = vItem[i]
      const i3 = i * 3
      if (s < 0) {
        outPos[i3] = base[i3]
        outPos[i3 + 1] = base[i3 + 1]
        outPos[i3 + 2] = base[i3 + 2]
        continue
      }
      const it = items[s]
      const uRaw = itemURaw[s]
      if (it.kind === 'fruit') {
        const sc = itemTipU[s]
        const px = it.pivot[0], py = it.pivot[1], pz = it.pivot[2]
        outPos[i3] = px + (base[i3] - px) * sc
        outPos[i3 + 1] = py + (base[i3 + 1] - py) * sc
        outPos[i3 + 2] = pz + (base[i3 + 2] - pz) * sc
        continue
      }
      const baseDy = itemBaseDy[s]
      if (uRaw >= 0.9999) {
        const rec = itemRecoil[s]
        outPos[i3] = base[i3]
        if (rec !== 0 || baseDy !== 0) {
          const u = vU[i]
          const dy = baseDy + rec * u * u
          outPos[i3 + 1] = base[i3 + 1] >= 0 ? Math.max(0, base[i3 + 1] + dy) : base[i3 + 1] + dy
        } else {
          outPos[i3 + 1] = base[i3 + 1]
        }
        outPos[i3 + 2] = base[i3 + 2]
        continue
      }
      if (uRaw <= 0) {
        outPos[i3] = itemTipPos[s * 3]
        outPos[i3 + 1] = itemTipPos[s * 3 + 1]
        outPos[i3 + 2] = itemTipPos[s * 3 + 2]
        continue
      }
      const u = vU[i]
      const tipU = itemTipU[s]
      if (u >= tipU) {
        outPos[i3] = itemTipPos[s * 3]
        outPos[i3 + 1] = itemTipPos[s * 3 + 1]
        outPos[i3 + 2] = itemTipPos[s * 3 + 2]
      } else {
        evalPolylineInto(it.spine, u, restC)
        // Smooth tapered shoot cone ahead of mature girth
        const distFromTip = tipU - u
        const tipCone = uRaw > 0.92
          ? MathUtils.lerp(smoothstep(0, 0.16, distFromTip), 1.0, (uRaw - 0.92) / 0.08)
          : smoothstep(0, 0.18, distFromTip)
        const rScale = itemThick[s] * (0.14 + 0.86 * tipCone)
        const curlY = baseDy + itemCurl[s] * u * u
        outPos[i3] = restC[0] + vRad[i3] * rScale
        outPos[i3 + 1] = Math.max(0, restC[1] + curlY + vRad[i3 + 1] * rScale)
        outPos[i3 + 2] = restC[2] + vRad[i3 + 2] * rScale
      }
    }
  }

  reset(): void {
    const pos = this.geometry.getAttribute('position') as BufferAttribute | undefined
    if (pos) {
      ;(pos.array as Float32Array).set(this.basePos)
      pos.needsUpdate = true
    }
  }
}

// ---------------------------------------------------------------------------
// Binding 2: Causal Topological Tube / Ribbon Sweep
// (Vines + Tendrils, Clay Trunks + Branches, Lotus/Flower/Botanical Stems + Forks, Kelp/Coral/Sponge)
// ---------------------------------------------------------------------------

interface CompiledTubeComp {
  spine: Float32Array
  endTan: [number, number, number]
  length: number
  /** Normalized causal schedule within woody/body timeline [0..1]. */
  normStart: number
  normEnd: number
  /** Normalized stagger offset [0..1] across peer root components. */
  stagger: number
  /** Whether this component is a base/rock holdfast that settles immediately. */
  isBase: boolean
  /** Topological branching depth (`0` = ground stem/trunk/strand, `>= 1` = elevated branch/tendril/fork). */
  level: number
  /** Local parent component index (`-1` if ground-rooted or externally parented). */
  parentItemIdx: number
  /** Normalized socket coordinate `[0..1]` along parent spine. */
  parentSocket: number
  /** Optional external parent binding (e.g. separate `Branch` mesh attached to earlier `Trunk` mesh). */
  extParentProvider?: LiveParentSocketProvider
  extParentItemIdx: number
}

class TubeSweepBinding implements MeshGrowthBinding, LiveParentSocketProvider {
  readonly geometry: BufferGeometry
  readonly basePos: Float32Array
  private readonly comps: CompiledTubeComp[]
  private readonly evalOrder: Int32Array
  private readonly vertComp: Int32Array
  private readonly vertU: Float32Array
  private readonly vertRadial: Float32Array
  private readonly tmpTip: [number, number, number] = [0, 0, 0]
  private readonly tmpRestC: [number, number, number] = [0, 0, 0]
  private readonly tmpSock: SocketArrivalScratch = { arrivalProgress: 0, arrived: true, dy: 0 }
  private readonly tmpAncChain = new Int32Array(12)
  private readonly isPrimaryBody: boolean
  private readonly useFullTimeline: boolean
  private readonly suppressSocketVerticalOffset: boolean
  private readonly scratchURaw: Float32Array
  private readonly scratchTipU: Float32Array
  private readonly scratchThick: Float32Array
  private readonly scratchCurl: Float32Array
  private readonly scratchBaseDy: Float32Array
  private readonly scratchTipPos: Float32Array

  constructor(
    readonly mesh: Mesh,
    comps: CompiledTubeComp[],
    vertComp: Int32Array,
    vertU: Float32Array,
    vertRadial: Float32Array,
    basePos: Float32Array,
    options: { isPrimaryBody?: boolean; useFullTimeline?: boolean; suppressSocketVerticalOffset?: boolean } = {},
  ) {
    this.geometry = mesh.geometry
    this.basePos = basePos
    this.comps = comps
    this.evalOrder = buildTopologicalOrder(comps)
    this.vertComp = vertComp
    this.vertU = vertU
    this.vertRadial = vertRadial
    this.isPrimaryBody = Boolean(options.isPrimaryBody)
    this.useFullTimeline = Boolean(options.useFullTimeline)
    this.suppressSocketVerticalOffset = Boolean(options.suppressSocketVerticalOffset)
    const nC = comps.length
    this.scratchURaw = new Float32Array(nC)
    this.scratchTipU = new Float32Array(nC)
    this.scratchThick = new Float32Array(nC)
    this.scratchCurl = new Float32Array(nC)
    this.scratchBaseDy = new Float32Array(nC)
    this.scratchTipPos = new Float32Array(nC * 3)
  }

  private resolveCompWindow(comp: CompiledTubeComp, woodSpan: number, cascade: number): [number, number] {
    if (comp.isBase) {
      return [0, Math.min(0.24, woodSpan * 0.45)]
    }
    if (comp.level === 0 && comp.parentItemIdx < 0 && !comp.extParentProvider) {
      const cascadeSpread = cascade * 0.24 * woodSpan
      const tStart = comp.stagger * cascadeSpread
      const spanFrac = comp.normEnd - comp.normStart
      const tEnd = Math.min(0.95, tStart + Math.max(0.16, (woodSpan - cascadeSpread * 0.55) * Math.min(1, spanFrac + 0.12)))
      return [tStart, tEnd]
    }
    const tStart = comp.normStart * woodSpan
    const tEnd = Math.min(0.97, Math.max(tStart + 0.05, comp.normEnd * woodSpan))
    return [tStart, tEnd]
  }

  sampleSocketArrival(
    progress: number,
    spec: GrowthAnimSpec,
    itemIdx: number,
    u: number,
    out: SocketArrivalScratch,
  ): void {
    if ((!this.isPrimaryBody && spec.keepWood) || itemIdx < 0 || itemIdx >= this.comps.length) {
      out.arrivalProgress = 0
      out.arrived = true
      out.dy = 0
      return
    }
    const target = this.comps[itemIdx]
    if (target.isBase) {
      out.arrivalProgress = 0
      out.arrived = true
      out.dy = 0
      return
    }

    const chain = this.tmpAncChain
    let depth = 0
    let cur = itemIdx
    while (cur >= 0 && cur < this.comps.length && depth < chain.length) {
      chain[depth++] = cur
      const p = this.comps[cur].parentItemIdx
      if (p < 0 || p === cur) break
      cur = p
    }

    const woodSpan = this.useFullTimeline
      ? Math.max(0.55, Math.min(0.90, spec.woodRatio + 0.34))
      : Math.max(0.24, spec.woodRatio)
    const sockU = clamp01(u)
    let parentArrived = true
    let accDy = 0
    let liveFrontY = this.comps[chain[depth - 1]].spine[1]
    let lastTStart = 0
    let lastTEnd = woodSpan

    for (let d = depth - 1; d >= 0; d--) {
      const idx = chain[d]
      const comp = this.comps[idx]
      const nextSocket = d === 0 ? sockU : this.comps[chain[d - 1]].parentSocket
      const baseDyHere = accDy
      let tStart: number
      let tEnd: number
      if (comp.extParentProvider && comp.extParentItemIdx >= 0) {
        comp.extParentProvider.sampleSocketArrival(progress, spec, comp.extParentItemIdx, comp.parentSocket, out)
        tStart = out.arrivalProgress
        tEnd = Math.min(0.97, tStart + Math.max(0.08, 0.24 * woodSpan))
        accDy += out.dy
        if (!out.arrived) {
          parentArrived = false
          liveFrontY = comp.spine[1] + out.dy
        }
      } else {
        ;[tStart, tEnd] = this.resolveCompWindow(comp, woodSpan, spec.cascade)
      }
      lastTStart = tStart
      lastTEnd = tEnd

      if (!parentArrived) continue

      const uRaw = clamp01((progress - tStart) / Math.max(1e-4, tEnd - tStart))
      let tipU = 0
      if (uRaw >= 0.9999) {
        tipU = 1
        const last3 = comp.spine.length - 3
        liveFrontY = comp.spine[last3 + 1] + baseDyHere
      } else if (uRaw > 0) {
        const inv = 1 - uRaw
        tipU = clamp01(1 - inv * inv * Math.sqrt(inv))
        const curl = (progress < 0.9999 && !this.suppressSocketVerticalOffset)
          ? inv * inv * spec.uncurl * 0.08 * comp.length
          : 0
        accDy += curl * nextSocket
        evalPolylineInto(comp.spine, tipU, this.tmpTip)
        liveFrontY = this.tmpTip[1] + baseDyHere + curl * tipU
      } else {
        liveFrontY = comp.spine[1] + baseDyHere
      }
      parentArrived = tipU >= nextSocket - 1e-4
    }

    out.arrivalProgress = lastTStart + (lastTEnd - lastTStart) * tipArrivalRawU(sockU)
    out.arrived = progress >= 0.9999 ? true : parentArrived
    if (progress >= 0.9999 || this.suppressSocketVerticalOffset) {
      out.dy = 0
    } else if (!parentArrived) {
      evalPolylineInto(target.spine, sockU, this.tmpRestC)
      out.dy = liveFrontY - this.tmpRestC[1]
    } else {
      out.dy = accDy
    }
  }

  sampleLiveVerticalOffset(progress: number, spec: GrowthAnimSpec, itemIdx: number, u: number): number {
    if (
      this.suppressSocketVerticalOffset
      || (!this.isPrimaryBody && spec.keepWood)
      || progress >= 0.9999
      || itemIdx < 0
      || itemIdx >= this.comps.length
    ) {
      return 0
    }
    this.sampleSocketArrival(progress, spec, itemIdx, u, this.tmpSock)
    return this.tmpSock.dy
  }

  evaluate(progress: number, spec: GrowthAnimSpec, outPos: Float32Array, _updateLiveExtras: boolean): void {
    const base = this.basePos
    if ((!this.isPrimaryBody && spec.keepWood) || progress >= 0.9999) {
      outPos.set(base)
      return
    }
    const comps = this.comps
    const order = this.evalOrder
    const nC = comps.length
    const woodSpan = this.useFullTimeline
      ? Math.max(0.55, Math.min(0.90, spec.woodRatio + 0.34))
      : Math.max(0.24, spec.woodRatio)
    const ov = spec.overshoot
    const uncurl = spec.uncurl
    const tip = this.tmpTip
    const restC = this.tmpRestC
    const sockScratch = this.tmpSock

    const cURaw = this.scratchURaw
    const cTipU = this.scratchTipU
    const cThick = this.scratchThick
    const cCurl = this.scratchCurl
    const cBaseDy = this.scratchBaseDy
    const cTipPos = this.scratchTipPos

    for (let k = 0; k < nC; k++) {
      const c = order[k]
      const comp = comps[c]
      let tStart: number
      let tEnd: number
      let baseDy = 0
      let parentReached = true
      const pIdx = comp.parentItemIdx

      if (comp.extParentProvider && comp.extParentItemIdx >= 0) {
        comp.extParentProvider.sampleSocketArrival(progress, spec, comp.extParentItemIdx, comp.parentSocket, sockScratch)
        tStart = sockScratch.arrivalProgress
        tEnd = Math.min(0.97, tStart + Math.max(0.08, 0.24 * woodSpan))
        baseDy = this.suppressSocketVerticalOffset ? 0 : sockScratch.dy
        parentReached = sockScratch.arrived
      } else {
        ;[tStart, tEnd] = this.resolveCompWindow(comp, woodSpan, spec.cascade)
        if (pIdx >= 0) {
          const ps = comp.parentSocket
          baseDy = this.suppressSocketVerticalOffset ? 0 : (cBaseDy[pIdx] + cCurl[pIdx] * ps)
          parentReached = cTipU[pIdx] >= ps - 1e-4
        }
      }
      cBaseDy[c] = baseDy

      // Hard causal gate: elevated lateral branches/tendrils/coral forks stay collapsed inside advancing parent tip!
      const uRaw = !parentReached ? 0 : clamp01((progress - tStart) / Math.max(1e-4, tEnd - tStart))
      cURaw[c] = uRaw
      if (uRaw <= 0) {
        cTipU[c] = 0
        cThick[c] = 0
        cCurl[c] = 0
        if (pIdx >= 0 && cTipU[pIdx] < comp.parentSocket) {
          cTipPos[c * 3] = cTipPos[pIdx * 3]
          cTipPos[c * 3 + 1] = cTipPos[pIdx * 3 + 1]
          cTipPos[c * 3 + 2] = cTipPos[pIdx * 3 + 2]
        } else {
          cTipPos[c * 3] = comp.spine[0]
          cTipPos[c * 3 + 1] = Math.max(0, comp.spine[1] + baseDy)
          cTipPos[c * 3 + 2] = comp.spine[2]
        }
        continue
      }
      if (uRaw >= 0.9999) {
        cTipU[c] = 1
        cThick[c] = 1
        cCurl[c] = 0
        const last3 = comp.spine.length - 3
        cTipPos[c * 3] = comp.spine[last3]
        cTipPos[c * 3 + 1] = Math.max(0, comp.spine[last3 + 1] + baseDy)
        cTipPos[c * 3 + 2] = comp.spine[last3 + 2]
        continue
      }
      const spring = evalGrowthSpring(uRaw, ov * (comp.isBase ? 0.55 : 0.72))
      const inv = 1 - uRaw
      const tipU = clamp01(1 - inv * inv * Math.sqrt(inv))
      const tipOver = Math.max(0, spring - 1) * 0.10 * comp.length
      evalPolylineInto(comp.spine, tipU, tip)
      const curlAmt = (comp.isBase || this.suppressSocketVerticalOffset) ? 0 : inv * inv * uncurl * 0.08 * comp.length
      cTipU[c] = tipU
      cTipPos[c * 3] = tip[0] + comp.endTan[0] * tipOver
      cTipPos[c * 3 + 1] = Math.max(0, tip[1] + baseDy + curlAmt * tipU + comp.endTan[1] * tipOver)
      cTipPos[c * 3 + 2] = tip[2] + comp.endTan[2] * tipOver
      const thickBase = Math.pow(uRaw, 0.52)
      cThick[c] = MathUtils.lerp(thickBase * (0.42 + 0.58 * spring), 1.0, smoothstep(0.86, 1.0, uRaw))
      cCurl[c] = curlAmt
    }

    const vertCount = (base.length / 3) | 0
    const vComp = this.vertComp
    const vU = this.vertU
    const vRad = this.vertRadial

    for (let i = 0; i < vertCount; i++) {
      const c = vComp[i]
      const i3 = i * 3
      const uRaw = cURaw[c]
      const baseDy = cBaseDy[c]
      if (uRaw >= 0.9999) {
        outPos[i3] = base[i3]
        outPos[i3 + 1] = baseDy !== 0 && base[i3 + 1] >= 0 ? Math.max(0, base[i3 + 1] + baseDy) : base[i3 + 1] + baseDy
        outPos[i3 + 2] = base[i3 + 2]
        continue
      }
      if (uRaw <= 0) {
        outPos[i3] = cTipPos[c * 3]
        outPos[i3 + 1] = cTipPos[c * 3 + 1]
        outPos[i3 + 2] = cTipPos[c * 3 + 2]
        continue
      }
      const u = vU[i]
      const tipU = cTipU[c]
      if (u >= tipU) {
        outPos[i3] = cTipPos[c * 3]
        outPos[i3 + 1] = cTipPos[c * 3 + 1]
        outPos[i3 + 2] = cTipPos[c * 3 + 2]
      } else {
        const comp = comps[c]
        evalPolylineInto(comp.spine, u, restC)
        const distFromTip = tipU - u
        const tipCone = uRaw > 0.90
          ? MathUtils.lerp(smoothstep(0, 0.16, distFromTip), 1.0, (uRaw - 0.90) / 0.10)
          : smoothstep(0, 0.18, distFromTip)
        const rScale = cThick[c] * (0.16 + 0.84 * tipCone)
        outPos[i3] = restC[0] + vRad[i3] * rScale
        outPos[i3 + 1] = Math.max(0, restC[1] + baseDy + cCurl[c] * u + vRad[i3 + 1] * rScale)
        outPos[i3 + 2] = restC[2] + vRad[i3 + 2] * rScale
      }
    }
  }

  reset(): void {
    const pos = this.geometry.getAttribute('position') as BufferAttribute | undefined
    if (pos) {
      ;(pos.array as Float32Array).set(this.basePos)
      pos.needsUpdate = true
    }
  }
}

// ---------------------------------------------------------------------------
// Binding 3: Component Elastic Pop + 3D Unfurl + Squash-Stretch + Sprout Flash
// ---------------------------------------------------------------------------

type PopCategory = 'foliage' | 'flower' | 'blade' | 'particle' | 'accent'

interface CompiledPopComp {
  px: number; py: number; pz: number
  /** Horizontal tangent axis perpendicular to outward direction (for 3D pitch unfurl). */
  tx: number; tz: number
  /** Parent wood/stem arrival time in [0..1] (within wood phase) or -1 if unparented. */
  parentArrival: number
  parentProvider?: LiveParentSocketProvider
  parentItemIdx: number
  parentU: number
  /** Normalized spatial cascade rank in [0..1] (bottom-to-top / center-to-rim). */
  cascadeRank: number
  /** Deterministic jitter in [0..1]. */
  jitter: number
}

class ComponentPopBinding implements MeshGrowthBinding {
  readonly geometry: BufferGeometry
  readonly basePos: Float32Array
  private readonly baseNormal?: Float32Array
  private readonly baseColor?: Float32Array
  private readonly baseLeafCorner?: Float32Array
  private readonly comps: CompiledPopComp[]
  private readonly vertComp: Int32Array
  private readonly category: PopCategory
  private readonly hasWoodParent: boolean
  private readonly plantMinY: number
  private readonly sproutRgb: Color = new Color('#d6f868')
  private lastSproutHex = ''
  private readonly tmpSock: SocketArrivalScratch = { arrivalProgress: 0, arrived: true, dy: 0 }
  private readonly scratchScaleLat: Float32Array
  private readonly scratchScaleAxial: Float32Array
  private readonly scratchCornerScale: Float32Array
  private readonly scratchCos: Float32Array
  private readonly scratchSin: Float32Array
  private readonly scratchFlash: Float32Array
  private readonly scratchPivotDy: Float32Array
  private readonly scratchState: Uint8Array

  constructor(
    readonly mesh: Mesh,
    comps: CompiledPopComp[],
    vertComp: Int32Array,
    basePos: Float32Array,
    category: PopCategory,
    hasWoodParent: boolean,
    plantMinY = 0,
  ) {
    this.geometry = mesh.geometry
    this.basePos = basePos
    this.comps = comps
    this.vertComp = vertComp
    this.category = category
    this.hasWoodParent = hasWoodParent
    this.plantMinY = plantMinY

    const nC = comps.length
    this.scratchScaleLat = new Float32Array(nC)
    this.scratchScaleAxial = new Float32Array(nC)
    this.scratchCornerScale = new Float32Array(nC)
    this.scratchCos = new Float32Array(nC)
    this.scratchSin = new Float32Array(nC)
    this.scratchFlash = new Float32Array(nC)
    this.scratchPivotDy = new Float32Array(nC)
    this.scratchState = new Uint8Array(nC)

    const normAttr = this.geometry.getAttribute('normal') as BufferAttribute | undefined
    if (normAttr && normAttr.array instanceof Float32Array) {
      this.baseNormal = new Float32Array(normAttr.array)
    }
    const colAttr = this.geometry.getAttribute('color') as BufferAttribute | undefined
    if (colAttr && colAttr.array instanceof Float32Array) {
      this.baseColor = new Float32Array(colAttr.array)
    }
    const corAttr = this.geometry.getAttribute('leafCorner') as BufferAttribute | undefined
    if (corAttr && corAttr.array instanceof Float32Array) {
      this.baseLeafCorner = new Float32Array(corAttr.array)
    }
  }

  evaluate(progress: number, spec: GrowthAnimSpec, outPos: Float32Array, updateLiveExtras: boolean): void {
    const base = this.basePos
    const normAttr = updateLiveExtras && this.baseNormal
      ? this.geometry.getAttribute('normal') as BufferAttribute | undefined
      : undefined
    const colAttr = updateLiveExtras && this.baseColor
      ? this.geometry.getAttribute('color') as BufferAttribute | undefined
      : undefined
    const corAttr = updateLiveExtras && this.baseLeafCorner
      ? this.geometry.getAttribute('leafCorner') as BufferAttribute | undefined
      : undefined

    if (progress >= 0.9999) {
      outPos.set(base)
      if (normAttr && this.baseNormal) {
        ;(normAttr.array as Float32Array).set(this.baseNormal)
        normAttr.needsUpdate = true
      }
      if (colAttr && this.baseColor) {
        ;(colAttr.array as Float32Array).set(this.baseColor)
        colAttr.needsUpdate = true
      }
      if (corAttr && this.baseLeafCorner) {
        ;(corAttr.array as Float32Array).set(this.baseLeafCorner)
        corAttr.needsUpdate = true
      }
      return
    }

    if (spec.sproutColor !== this.lastSproutHex) {
      this.sproutRgb.set(spec.sproutColor)
      this.lastSproutHex = spec.sproutColor
    }
    const sR = this.category === 'flower' ? Math.min(1, this.sproutRgb.r * 0.45 + 0.65) : this.sproutRgb.r
    const sG = this.category === 'flower' ? Math.min(1, this.sproutRgb.g * 0.45 + 0.60) : this.sproutRgb.g
    const sB = this.category === 'flower' ? Math.min(1, this.sproutRgb.b * 0.45 + 0.62) : this.sproutRgb.b

    const comps = this.comps
    const nC = comps.length
    const woodSpan = spec.keepWood ? 0.04 : Math.max(0.16, spec.woodRatio)
    const cascade = spec.cascade
    const ov = spec.overshoot * (this.category === 'flower' ? 1.24 : this.category === 'accent' ? 1.18 : 1.0)
    const uncurlAmt = spec.uncurl * (this.category === 'particle' ? 0.25 : 0.92)
    const tintAmt = this.category === 'particle' || this.category === 'accent' ? 0 : spec.sproutTint

    // Compute per-component animation state once per frame (0 heap allocations)
    const cScaleLat = this.scratchScaleLat
    const cScaleAxial = this.scratchScaleAxial
    const cCornerScale = this.scratchCornerScale
    const cCos = this.scratchCos
    const cSin = this.scratchSin
    const cFlash = this.scratchFlash
    const cPivotDy = this.scratchPivotDy
    const cState = this.scratchState // 0 = hidden (collapsed), 1 = animating, 2 = mature

    const sockScratch = this.tmpSock

    for (let c = 0; c < nC; c++) {
      const comp = comps[c]
      const hasLiveParent = Boolean(this.hasWoodParent && comp.parentProvider && comp.parentItemIdx >= 0 && !spec.keepWood)
      let parentArriveT = 0
      let parentArrived = true
      if (hasLiveParent) {
        comp.parentProvider!.sampleSocketArrival(progress, spec, comp.parentItemIdx, comp.parentU, sockScratch)
        cPivotDy[c] = sockScratch.dy
        parentArriveT = sockScratch.arrivalProgress
        parentArrived = sockScratch.arrived
      } else {
        cPivotDy[c] = comp.parentProvider && comp.parentItemIdx >= 0
          ? comp.parentProvider.sampleLiveVerticalOffset(progress, spec, comp.parentItemIdx, comp.parentU)
          : 0
        parentArriveT = this.hasWoodParent && comp.parentArrival >= 0 && !spec.keepWood
          ? comp.parentArrival * woodSpan
          : 0
        parentArrived = progress >= parentArriveT - 1e-4
      }

      // Hard causal gate: leaves, fronds, blossoms, lotus pads & clay clouds never pop before their supporting stem/branch arrives!
      if (this.hasWoodParent && !spec.keepWood && !parentArrived) {
        cState[c] = 0
        cCornerScale[c] = 0
        continue
      }

      let tStart: number
      let dur: number

      if (this.category === 'flower') {
        const baseStart = spec.flowerStart
        if (this.hasWoodParent && !spec.keepWood) {
          const wake = 0.014 + comp.cascadeRank * 0.09 * cascade + comp.jitter * 0.035
          tStart = Math.max(parentArriveT, Math.min(0.92, Math.max(baseStart, parentArriveT + wake)))
        } else {
          const span = Math.max(0.08, (0.94 - baseStart) * cascade * 0.68)
          tStart = Math.min(0.86, baseStart + comp.cascadeRank * span + (comp.jitter - 0.5) * 0.05)
        }
        dur = Math.max(0.06, Math.min(0.28, 0.995 - tStart))
      } else if (this.category === 'particle') {
        tStart = Math.min(0.88, Math.max(0.72, spec.flowerStart + 0.12) + comp.jitter * 0.12)
        dur = Math.max(0.08, 1.0 - tStart)
      } else if (this.category === 'accent') {
        tStart = Math.max(parentArriveT, Math.min(0.88, Math.max(0.66, spec.flowerStart, parentArriveT) + comp.cascadeRank * 0.14))
        dur = Math.max(0.08, 0.995 - tStart)
      } else if (this.category === 'blade') {
        // Grass / fern / groundcover / botanical leaves
        if (this.hasWoodParent && !spec.keepWood) {
          const wake = 0.008 + comp.cascadeRank * 0.12 * cascade + comp.jitter * 0.035
          tStart = Math.max(parentArriveT, Math.min(0.91, Math.max(spec.leafStart * 0.60, parentArriveT + wake)))
          dur = Math.max(0.07, Math.min(0.38, (0.995 - tStart) * 0.85))
        } else {
          const baseStart = 0.02
          const span = Math.max(0.06, 0.56 * cascade)
          tStart = Math.min(0.76, baseStart + comp.cascadeRank * span + (comp.jitter - 0.5) * 0.06)
          dur = Math.max(0.18, Math.min(0.42, (1.0 - tStart) * 0.82))
        }
      } else {
        // Tree / bamboo / vine / shrub foliage cards, fronds, lotus pads & clay canopy clouds
        const baseStart = spec.leafStart
        const avail = Math.max(0.12, 0.86 - baseStart)
        if (this.hasWoodParent && !spec.keepWood) {
          const wake = 0.010 + comp.cascadeRank * avail * cascade * 0.24 + comp.jitter * 0.035
          tStart = Math.max(parentArriveT, Math.min(0.91, Math.max(baseStart, parentArriveT + wake)))
        } else {
          tStart = Math.min(0.78, baseStart + comp.cascadeRank * avail * cascade * 0.72 + (comp.jitter - 0.5) * 0.06)
        }
        dur = Math.max(0.07, Math.min(0.36, (0.992 - tStart) * 0.82))
      }

      if (tStart < 0) tStart = 0
      const u = clamp01((progress - tStart) / Math.max(1e-4, dur))
      if (!this.hasWoodParent && !spec.keepWood && (!comp.parentProvider || comp.parentItemIdx < 0)) {
        const riseHold = 1 - smoothstep(0.0, 0.72, u)
        cPivotDy[c] = -Math.max(0, comp.py - this.plantMinY) * 0.85 * riseHold
      }
      if (u <= 0) {
        cState[c] = 0
        cCornerScale[c] = 0
      } else if (u >= 0.9999) {
        cState[c] = 2
        cCornerScale[c] = 1
      } else {
        cState[c] = 1
        const s = evalGrowthSpring(u, ov)
        // Squash-and-stretch impulse peaking early in the pop-in and vanishing cleanly at u=1
        const squash = Math.sin(Math.PI * u) * (1 - u) * Math.min(0.55, ov + 0.14)
        cScaleAxial[c] = s * (1 + squash * 0.42)
        cScaleLat[c] = s * (1 - squash * 0.18)
        cCornerScale[c] = s
        // 3D unfurl pitch tilt: tucked inward at birth, snapping briskly open into rest angle
        const inv = 1 - u
        const ang = -inv * inv * uncurlAmt
        cCos[c] = Math.cos(ang)
        cSin[c] = Math.sin(ang)
        cFlash[c] = tintAmt > 0.001 ? (1 - smoothstep(0.12, 0.92, u)) * tintAmt : 0
      }
    }

    const vComp = this.vertComp
    const vertCount = (base.length / 3) | 0
    const normOut = normAttr ? normAttr.array as Float32Array : undefined
    const baseNorm = this.baseNormal
    const colOut = colAttr ? colAttr.array as Float32Array : undefined
    const baseCol = this.baseColor
    const corOut = corAttr ? corAttr.array as Float32Array : undefined
    const baseCor = this.baseLeafCorner

    for (let i = 0; i < vertCount; i++) {
      const c = vComp[i]
      const st = cState[c]
      const i3 = i * 3
      const dy = cPivotDy[c]
      if (st === 2) {
        outPos[i3] = base[i3]
        outPos[i3 + 1] = dy !== 0 && base[i3 + 1] >= 0 ? Math.max(0, base[i3 + 1] + dy) : base[i3 + 1] + dy
        outPos[i3 + 2] = base[i3 + 2]
        if (normOut && baseNorm) {
          normOut[i3] = baseNorm[i3]
          normOut[i3 + 1] = baseNorm[i3 + 1]
          normOut[i3 + 2] = baseNorm[i3 + 2]
        }
        if (colOut && baseCol) {
          colOut[i3] = baseCol[i3]
          colOut[i3 + 1] = baseCol[i3 + 1]
          colOut[i3 + 2] = baseCol[i3 + 2]
        }
        if (corOut && baseCor) {
          const i2 = i * 2
          corOut[i2] = baseCor[i2]
          corOut[i2 + 1] = baseCor[i2 + 1]
        }
        continue
      }
      const comp = comps[c]
      if (st === 0) {
        outPos[i3] = comp.px
        outPos[i3 + 1] = Math.max(0, comp.py + dy)
        outPos[i3 + 2] = comp.pz
        if (normOut && baseNorm) {
          normOut[i3] = baseNorm[i3]
          normOut[i3 + 1] = baseNorm[i3 + 1]
          normOut[i3 + 2] = baseNorm[i3 + 2]
        }
        if (corOut) {
          const i2 = i * 2
          corOut[i2] = 0
          corOut[i2 + 1] = 0
        }
        continue
      }
      // st === 1: active elastic pop + squash/stretch + Rodrigues unfurl around tangent (tx, 0, tz)
      const rx = (base[i3] - comp.px) * cScaleLat[c]
      const ry = (base[i3 + 1] - comp.py) * cScaleAxial[c]
      const rz = (base[i3 + 2] - comp.pz) * cScaleLat[c]
      const cs = cCos[c], sn = cSin[c]
      const tx = comp.tx, tz = comp.tz
      // Rodrigues rotation of r around horizontal unit axis k = (tx, 0, tz):
      // r' = r*cos + (k x r)*sin + k*(k.r)*(1 - cos)
      const kDotR = tx * rx + tz * rz
      const omc = 1 - cs
      const cx = -tz * ry
      const cy = tz * rx - tx * rz
      const cz = tx * ry
      outPos[i3] = comp.px + rx * cs + cx * sn + tx * kDotR * omc
      outPos[i3 + 1] = Math.max(0, comp.py + dy + ry * cs + cy * sn)
      outPos[i3 + 2] = comp.pz + rz * cs + cz * sn + tz * kDotR * omc

      if (normOut && baseNorm) {
        const nx = baseNorm[i3], ny = baseNorm[i3 + 1], nz = baseNorm[i3 + 2]
        const kDotN = tx * nx + tz * nz
        const ncx = -tz * ny
        const ncy = tz * nx - tx * nz
        const ncz = tx * ny
        normOut[i3] = nx * cs + ncx * sn + tx * kDotN * omc
        normOut[i3 + 1] = ny * cs + ncy * sn
        normOut[i3 + 2] = nz * cs + ncz * sn + tz * kDotN * omc
      }

      if (colOut && baseCol) {
        const fl = cFlash[c]
        if (fl > 0.001) {
          colOut[i3] = baseCol[i3] + (sR - baseCol[i3]) * fl
          colOut[i3 + 1] = baseCol[i3 + 1] + (sG - baseCol[i3 + 1]) * fl
          colOut[i3 + 2] = baseCol[i3 + 2] + (sB - baseCol[i3 + 2]) * fl
        } else {
          colOut[i3] = baseCol[i3]
          colOut[i3 + 1] = baseCol[i3 + 1]
          colOut[i3 + 2] = baseCol[i3 + 2]
        }
      }
      if (corOut && baseCor) {
        const i2 = i * 2
        const sc = cCornerScale[c]
        corOut[i2] = baseCor[i2] * sc
        corOut[i2 + 1] = baseCor[i2 + 1] * sc
      }
    }

    if (normAttr) normAttr.needsUpdate = true
    if (colAttr) colAttr.needsUpdate = true
    if (corAttr) corAttr.needsUpdate = true
  }

  reset(): void {
    const pos = this.geometry.getAttribute('position') as BufferAttribute | undefined
    if (pos) {
      ;(pos.array as Float32Array).set(this.basePos)
      pos.needsUpdate = true
    }
    if (this.baseNormal) {
      const norm = this.geometry.getAttribute('normal') as BufferAttribute | undefined
      if (norm) {
        ;(norm.array as Float32Array).set(this.baseNormal)
        norm.needsUpdate = true
      }
    }
    if (this.baseColor) {
      const col = this.geometry.getAttribute('color') as BufferAttribute | undefined
      if (col) {
        ;(col.array as Float32Array).set(this.baseColor)
        col.needsUpdate = true
      }
    }
    if (this.baseLeafCorner) {
      const cor = this.geometry.getAttribute('leafCorner') as BufferAttribute | undefined
      if (cor) {
        ;(cor.array as Float32Array).set(this.baseLeafCorner)
        cor.needsUpdate = true
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Binding Compilers
// ---------------------------------------------------------------------------

function computeBranchTimings(branches: WoodBranchTimingNode[]): Map<number, { start: number; end: number; level: number }> {
  const timings = new Map<number, { start: number; end: number; level: number }>()

  // Sort parent-before-child by level
  const ordered = [...branches].sort((a, b) => a.level - b.level || a.id - b.id)
  const maxLenByLevel = new Map<number, number>()
  const hasChildrenSet = new Set<number>()
  let maxLevel = 0
  for (const b of ordered) {
    maxLenByLevel.set(b.level, Math.max(maxLenByLevel.get(b.level) ?? 0.2, b.length))
    if (b.parentId !== undefined) hasChildrenSet.add(b.parentId)
    if (b.level > maxLevel) maxLevel = b.level
  }

  for (const b of ordered) {
    if (b.role === 'trunk' || b.parentId === undefined || !timings.has(b.parentId)) {
      const delay = clamp01(b.startDelay ?? 0)
      const rootHasChildren = hasChildrenSet.has(b.id)
      const baseEnd = !rootHasChildren
        ? (ordered.length === 1 ? 1.0 : Math.min(1.0, 0.88 + delay * 0.45))
        : Math.min(0.84, (maxLevel >= 2 ? 0.56 : 0.62) + delay * 0.72)
      timings.set(b.id, { start: delay, end: Math.max(delay + 0.20, baseEnd), level: 0 })
    } else {
      const pt = timings.get(b.parentId)!
      const sock = clamp01(b.socket ?? 0.5)
      // Strict causal launch: starts at the exact analytical timestamp when parent tip physically passes `sock`!
      const uArr = tipArrivalRawU(sock)
      const start = MathUtils.lerp(pt.start, pt.end, uArr)
      const relLen = clamp01(b.length / Math.max(0.15, maxLenByLevel.get(b.level) ?? 1))
      const dur = b.role === 'dead'
        ? 0.16
        : b.level === 1
          ? 0.24 + 0.14 * relLen
          : 0.15 + 0.10 * relLen
      const end = Math.min(1.0, Math.max(start + 0.05, start + dur))
      timings.set(b.id, { start, end, level: b.level })
    }
  }
  return timings
}

function compileSpineWoodBinding(
  mesh: Mesh,
  spans: WoodGrowthSpan[],
  skeleton: Skeleton | undefined,
  anchorsOut: ArrivalAnchor[],
): SpineWoodBinding {
  const anchorStart = anchorsOut.length
  const posAttr = mesh.geometry.getAttribute('position') as BufferAttribute
  const vertCount = posAttr.count
  const basePos = new Float32Array(posAttr.array as Float32Array)
  const vertItem = new Int32Array(vertCount).fill(-1)
  const vertU = new Float32Array(vertCount)
  const vertRadial = new Float32Array(vertCount * 3)

  const customBranches = mesh.geometry.userData?.woodBranches as WoodBranchTimingNode[] | undefined
  const timingNodes: WoodBranchTimingNode[] | undefined = customBranches ?? skeleton?.branches
  const branchTimings = timingNodes ? computeBranchTimings(timingNodes) : new Map()
  const branchById = new Map<number, WoodBranchTimingNode>()
  if (timingNodes) for (const b of timingNodes) branchById.set(b.id, b)
  const items: CompiledSpineItem[] = []
  const trunkSpanIdxByBranchId = new Map<number, number>()
  const itemBranchIds: (number | undefined)[] = []
  const tmpC: [number, number, number] = [0, 0, 0]

  for (const sp of spans) {
    if (sp.kind === 'strand') continue // handled in pass 2 by projecting onto trunk spine
    const itemIdx = items.length

    if (sp.kind === 'fruit') {
      const c = sp.center ?? [0, 0, 0]
      items.push({
        kind: 'fruit',
        startVert: sp.startVert,
        endVert: sp.endVert,
        spine: new Float32Array(c),
        endTan: [0, 1, 0],
        length: 0.2,
        normStart: hash01((sp.index ?? itemIdx) + 13),
        normEnd: 1,
        pivot: [c[0], c[1], c[2]],
        level: 2,
        parentItemIdx: -1,
        parentSocket: 0,
        extParentItemIdx: -1,
      })
      itemBranchIds.push(undefined)
      for (let v = sp.startVert; v < Math.min(vertCount, sp.endVert); v++) {
        vertItem[v] = itemIdx
        vertU[v] = 1
      }
      continue
    }

    const rawPts = sp.pts && sp.pts.length >= 2 ? sp.pts : [[0, 0, 0], [0, 1, 0]] as [number, number, number][]
    const nPts = rawPts.length
    const spine = new Float32Array(nPts * 3)
    let totalLen = 0
    for (let i = 0; i < nPts; i++) {
      spine[i * 3] = rawPts[i][0]
      spine[i * 3 + 1] = rawPts[i][1]
      spine[i * 3 + 2] = rawPts[i][2]
      if (i > 0) {
        totalLen += Math.hypot(
          rawPts[i][0] - rawPts[i - 1][0],
          rawPts[i][1] - rawPts[i - 1][1],
          rawPts[i][2] - rawPts[i - 1][2],
        )
      }
    }
    const e0 = (nPts - 2) * 3, e1 = (nPts - 1) * 3
    let tx = spine[e1] - spine[e0]
    let ty = spine[e1 + 1] - spine[e0 + 1]
    let tz = spine[e1 + 2] - spine[e0 + 2]
    const tLen = Math.hypot(tx, ty, tz)
    if (tLen > 1e-6) { tx /= tLen; ty /= tLen; tz /= tLen }
    else { tx = 0; ty = 1; tz = 0 }

    let normStart = 0
    let normEnd = 0.65
    let level = 0
    if (sp.kind === 'root') {
      const idx = sp.index ?? 0
      normStart = 0.02 + (idx % 5) * 0.03
      normEnd = Math.min(0.42, normStart + 0.24)
      level = 1
    } else if (sp.branchId !== undefined && branchTimings.has(sp.branchId)) {
      const bt = branchTimings.get(sp.branchId)!
      normStart = bt.start
      normEnd = bt.end
      level = bt.level
      trunkSpanIdxByBranchId.set(sp.branchId, itemIdx)
    }

    items.push({
      kind: sp.kind,
      startVert: sp.startVert,
      endVert: sp.endVert,
      spine,
      endTan: [tx, ty, tz],
      length: Math.max(0.05, totalLen),
      normStart,
      normEnd,
      pivot: [spine[0], spine[1], spine[2]],
      level,
      parentItemIdx: -1,
      parentSocket: 0,
      extParentItemIdx: -1,
    })
    itemBranchIds.push(sp.kind === 'branch' ? sp.branchId : undefined)

    // Emit dense arrival anchors along branches (for foliage/twigs to follow exact parent arrival!)
    if (sp.kind === 'branch') {
      const samples = Math.min(12, Math.max(5, Math.ceil(nPts * 0.65)))
      for (let k = 0; k < samples; k++) {
        const u = k / (samples - 1)
        evalPolylineInto(spine, u, tmpC)
        anchorsOut.push({
          x: tmpC[0],
          y: tmpC[1],
          z: tmpC[2],
          normTime: MathUtils.lerp(normStart, normEnd, tipArrivalRawU(u)),
          itemIdx,
          itemU: u,
          level,
        })
      }
    }

    // Bind ring vertices directly in O(1) when rings/cols are given, else project
    const sVert = sp.startVert
    const eVert = Math.min(vertCount, sp.endVert)
    const ringCount = sp.rings ?? 0
    const cols = sp.cols ?? 0
    const ringEnd = sVert + ringCount * cols

    for (let v = sVert; v < eVert; v++) {
      vertItem[v] = itemIdx
      const v3 = v * 3
      const vx = basePos[v3], vy = basePos[v3 + 1], vz = basePos[v3 + 2]
      let u: number
      if (v < ringEnd && ringCount >= 2 && cols > 0) {
        const rIdx = Math.min(ringCount - 1, Math.floor((v - sVert) / cols))
        u = rIdx / (ringCount - 1)
        evalPolylineInto(spine, u, tmpC)
      } else {
        u = projectToPolyline(vx, vy, vz, spine, tmpC)
      }
      vertU[v] = u
      vertRadial[v3] = vx - tmpC[0]
      vertRadial[v3 + 1] = vy - tmpC[1]
      vertRadial[v3 + 2] = vz - tmpC[2]
    }
  }

  // Link parent item indices so unborn child branches ride inside their parent's advancing shoot tip
  for (let s = 0; s < items.length; s++) {
    const bid = itemBranchIds[s]
    if (bid === undefined) continue
    const br = branchById.get(bid)
    if (br && br.parentId !== undefined) {
      const pIdx = trunkSpanIdxByBranchId.get(br.parentId)
      if (pIdx !== undefined && pIdx !== s) {
        items[s].parentItemIdx = pIdx
        items[s].parentSocket = clamp01(br.socket ?? 0.5)
      }
    }
  }

  // Pass 2: Hero strands project onto trunk spine
  const trunkIdx = trunkSpanIdxByBranchId.get(0) ?? 0
  if (items[trunkIdx]) {
    const trunkSpine = items[trunkIdx].spine
    for (const sp of spans) {
      if (sp.kind !== 'strand') continue
      for (let v = sp.startVert; v < Math.min(vertCount, sp.endVert); v++) {
        vertItem[v] = trunkIdx
        const v3 = v * 3
        const vx = basePos[v3], vy = basePos[v3 + 1], vz = basePos[v3 + 2]
        const u = projectToPolyline(vx, vy, vz, trunkSpine, tmpC)
        vertU[v] = u
        vertRadial[v3] = vx - tmpC[0]
        vertRadial[v3 + 1] = vy - tmpC[1]
        vertRadial[v3 + 2] = vz - tmpC[2]
      }
    }
  }

  const binding = new SpineWoodBinding(mesh, items, vertItem, vertU, vertRadial, basePos, false, trunkSpanIdxByBranchId)
  for (let i = anchorStart; i < anchorsOut.length; i++) {
    anchorsOut[i].provider = binding
  }
  return binding
}

function compileTwigBinding(
  mesh: Mesh,
  twigSpans: TwigGrowthSpan[],
  arrivalField: ArrivalField,
  woodProvider?: LiveParentSocketProvider,
  anchorsOut?: ArrivalAnchor[],
): SpineWoodBinding {
  const anchorStart = anchorsOut ? anchorsOut.length : 0
  const posAttr = mesh.geometry.getAttribute('position') as BufferAttribute
  const vertCount = posAttr.count
  const basePos = new Float32Array(posAttr.array as Float32Array)
  const vertItem = new Int32Array(vertCount).fill(-1)
  const vertU = new Float32Array(vertCount)
  const vertRadial = new Float32Array(vertCount * 3)
  const items: CompiledSpineItem[] = []
  const tmpC: [number, number, number] = [0, 0, 0]

  for (let t = 0; t < twigSpans.length; t++) {
    const sp = twigSpans[t]
    const nPts = sp.pts.length
    if (nPts < 2) continue
    const spine = new Float32Array(nPts * 3)
    let len = 0
    for (let i = 0; i < nPts; i++) {
      spine[i * 3] = sp.pts[i][0]
      spine[i * 3 + 1] = sp.pts[i][1]
      spine[i * 3 + 2] = sp.pts[i][2]
      if (i > 0) {
        len += Math.hypot(
          sp.pts[i][0] - sp.pts[i - 1][0],
          sp.pts[i][1] - sp.pts[i - 1][1],
          sp.pts[i][2] - sp.pts[i - 1][2],
        )
      }
    }
    const e0 = (nPts - 2) * 3, e1 = (nPts - 1) * 3
    let tx = spine[e1] - spine[e0]
    let ty = spine[e1 + 1] - spine[e0 + 1]
    let tz = spine[e1 + 2] - spine[e0 + 2]
    const tLen = Math.hypot(tx, ty, tz)
    if (tLen > 1e-6) { tx /= tLen; ty /= tLen; tz /= tLen }
    else { tx = 0; ty = 1; tz = 0 }

    let extParentProvider: LiveParentSocketProvider | undefined
    let extParentItemIdx = -1
    let parentSocket = 0
    let normStart = 0.72

    if (sp.parentBranchId !== undefined && woodProvider?.resolveBranchSocket) {
      const exact = woodProvider.resolveBranchSocket(sp.parentBranchId, spine[0], spine[1], spine[2])
      if (exact) {
        extParentProvider = woodProvider
        extParentItemIdx = exact.itemIdx
        parentSocket = exact.u
        normStart = exact.normTime
      }
    }
    if (!extParentProvider) {
      const sampled = arrivalField.sampleDetail(spine[0], spine[1], spine[2], 0.72, true)
      extParentProvider = sampled.provider
      extParentItemIdx = sampled.itemIdx
      parentSocket = sampled.itemU
      normStart = Math.max(0, sampled.normTime)
    }

    const normEnd = Math.min(1.0, normStart + 0.18)
    const itemIdx = items.length
    items.push({
      kind: 'branch',
      startVert: sp.startVert,
      endVert: sp.endVert,
      spine,
      endTan: [tx, ty, tz],
      length: Math.max(0.04, len),
      normStart,
      normEnd,
      pivot: [spine[0], spine[1], spine[2]],
      level: 3,
      parentItemIdx: -1,
      parentSocket,
      extParentProvider,
      extParentItemIdx,
    })

    if (anchorsOut) {
      for (const u of [0.35, 1.0]) {
        evalPolylineInto(spine, u, tmpC)
        anchorsOut.push({
          x: tmpC[0],
          y: tmpC[1],
          z: tmpC[2],
          normTime: MathUtils.lerp(normStart, normEnd, tipArrivalRawU(u)),
          itemIdx,
          itemU: u,
          level: 3,
        })
      }
    }

    for (let v = sp.startVert; v < Math.min(vertCount, sp.endVert); v++) {
      vertItem[v] = itemIdx
      const v3 = v * 3
      const vx = basePos[v3], vy = basePos[v3 + 1], vz = basePos[v3 + 2]
      const u = projectToPolyline(vx, vy, vz, spine, tmpC)
      vertU[v] = u
      vertRadial[v3] = vx - tmpC[0]
      vertRadial[v3 + 1] = vy - tmpC[1]
      vertRadial[v3 + 2] = vz - tmpC[2]
    }
  }
  const binding = new SpineWoodBinding(mesh, items, vertItem, vertU, vertRadial, basePos, true)
  if (anchorsOut) {
    for (let i = anchorStart; i < anchorsOut.length; i++) {
      anchorsOut[i].provider = binding
    }
  }
  return binding
}

function compileTubeSweepBinding(
  mesh: Mesh,
  mode: 'vine' | 'height' | 'uw-grad',
  isBase: boolean,
  anchorsOut: ArrivalAnchor[],
  options: { isPrimaryBody?: boolean; useFullTimeline?: boolean } = {},
): TubeSweepBinding {
  const anchorStart = anchorsOut.length
  const externalAnchors = anchorStart > 0 ? anchorsOut.slice(0, anchorStart) : []
  const geo = mesh.geometry
  const posAttr = geo.getAttribute('position') as BufferAttribute
  const uvAttr = geo.getAttribute('uv') as BufferAttribute | undefined
  const uwMeta = geo.userData?.uwColorMeta as { kind: string; weights: Float32Array } | undefined
  const vertCount = posAttr.count
  const basePos = new Float32Array(posAttr.array as Float32Array)

  const part = partitionConnectedComponents(geo)
  const nC = Math.max(1, part.count)
  const vertU = new Float32Array(vertCount)
  const vertRadial = new Float32Array(vertCount * 3)
  const tmpC: [number, number, number] = [0, 0, 0]

  // 1. Pre-scan component bounds to distinguish ground-rooted trunks/stems/strands from elevated lateral branches/tendrils/forks
  let meshMinY = Infinity
  let meshMaxY = -Infinity
  const compMinY = new Float32Array(part.count)
  const compMaxY = new Float32Array(part.count)
  const compMinUw = new Float32Array(part.count)
  const compMaxUw = new Float32Array(part.count)
  const compCentroids: [number, number, number][] = new Array(part.count)

  for (let c = 0; c < part.count; c++) {
    const start = part.offsets[c], end = part.offsets[c + 1]
    const mCount = Math.max(1, end - start)
    let cLoY = Infinity, cHiY = -Infinity
    let cLoUw = Infinity, cHiUw = -Infinity
    let cx = 0, cy = 0, cz = 0
    for (let k = start; k < end; k++) {
      const v = part.members[k]
      const v3 = v * 3
      const vx = basePos[v3], vy = basePos[v3 + 1], vz = basePos[v3 + 2]
      cx += vx; cy += vy; cz += vz
      if (vy < cLoY) cLoY = vy
      if (vy > cHiY) cHiY = vy
      if (uwMeta && uwMeta.weights.length >= (v + 1) * 4) {
        const w = uwMeta.weights[v * 4]
        if (w < cLoUw) cLoUw = w
        if (w > cHiUw) cHiUw = w
      }
    }
    compMinY[c] = Number.isFinite(cLoY) ? cLoY : 0
    compMaxY[c] = Number.isFinite(cHiY) ? cHiY : 0
    compMinUw[c] = Number.isFinite(cLoUw) ? cLoUw : 0
    compMaxUw[c] = Number.isFinite(cHiUw) ? cHiUw : 1
    compCentroids[c] = [cx / mCount, cy / mCount, cz / mCount]
    if (compMinY[c] < meshMinY) meshMinY = compMinY[c]
    if (compMaxY[c] > meshMaxY) meshMaxY = compMaxY[c]
  }
  if (!Number.isFinite(meshMinY)) { meshMinY = 0; meshMaxY = 1 }
  const meshSpanY = Math.max(0.10, meshMaxY - meshMinY)
  const groundEps = meshMinY + Math.min(0.18, Math.max(0.045, meshSpanY * 0.14))

  const isRootComp = new Uint8Array(part.count)
  let rootCount = 0
  for (let c = 0; c < part.count; c++) {
    const uwOk = !(mode === 'uw-grad' && uwMeta && compMinUw[c] > 0.11)
    if (isBase || part.count === 1 || (compMinY[c] <= groundEps && uwOk)) {
      isRootComp[c] = 1
      rootCount++
    }
  }
  // If every component in this mesh is elevated (e.g. a standalone Branch mesh without external anchors), ensure at least the lowest component acts as local root
  if (rootCount === 0 && externalAnchors.length === 0 && part.count > 0) {
    let lowestC = 0
    for (let c = 1; c < part.count; c++) {
      if (compMinY[c] < compMinY[lowestC]) lowestC = c
    }
    isRootComp[lowestC] = 1
  }

  // Process ground-rooted components first, then elevated child components from bottom/root to top/tip
  const buildOrder: number[] = Array.from({ length: part.count }, (_, i) => i)
  buildOrder.sort((a, b) => {
    if (isRootComp[a] !== isRootComp[b]) return isRootComp[b] - isRootComp[a]
    if (mode === 'uw-grad' && uwMeta && Math.abs(compMinUw[a] - compMinUw[b]) > 0.03) {
      return compMinUw[a] - compMinUw[b]
    }
    if (Math.abs(compMinY[a] - compMinY[b]) > 0.02) return compMinY[a] - compMinY[b]
    const countA = part.offsets[a + 1] - part.offsets[a]
    const countB = part.offsets[b + 1] - part.offsets[b]
    return countB - countA
  })

  const rawSpines: Float32Array[] = new Array(part.count)
  const rawEndTans: [number, number, number][] = new Array(part.count)
  const compLengths = new Float32Array(part.count)
  const parentItemIdxs = new Int32Array(part.count).fill(-1)
  const parentSockets = new Float32Array(part.count)
  const compLevels = new Int32Array(part.count)
  const extProviders: (LiveParentSocketProvider | undefined)[] = new Array(part.count)
  const extItemIdxs = new Int32Array(part.count).fill(-1)
  const extNormTimes = new Float32Array(part.count)
  const builtLocal: number[] = []

  for (const c of buildOrder) {
    const start = part.offsets[c], end = part.offsets[c + 1]
    const mCount = end - start
    const BINS = mode === 'vine'
      ? Math.max(24, Math.min(128, Math.round(mCount / 6)))
      : mode === 'uw-grad'
        ? Math.max(16, Math.min(48, Math.round(mCount / 12)))
        : 16

    let collarPos: [number, number, number] | undefined
    if (!isRootComp[c]) {
      const sampleStride = Math.max(1, Math.floor(mCount / 36))
      if (builtLocal.length > 0) {
        let bestD2 = Infinity
        let bestP = -1
        let bestU = 0
        let bx = 0, by = 0, bz = 0
        for (let k = start; k < end; k += sampleStride) {
          const v = part.members[k]
          const vx = basePos[v * 3], vy = basePos[v * 3 + 1], vz = basePos[v * 3 + 2]
          for (const p of builtLocal) {
            const uProj = projectToPolyline(vx, vy, vz, rawSpines[p], tmpC)
            const dx = vx - tmpC[0], dy = vy - tmpC[1], dz = vz - tmpC[2]
            const d2 = dx * dx + dy * dy + dz * dz
            if (d2 < bestD2) {
              bestD2 = d2
              bestP = p
              bestU = uProj
              bx = vx; by = vy; bz = vz
            }
          }
        }
        if (bestP >= 0) {
          parentItemIdxs[c] = bestP
          parentSockets[c] = bestU
          compLevels[c] = Math.min(6, compLevels[bestP] + 1)
          collarPos = [bx, by, bz]
        }
      } else if (externalAnchors.length > 0) {
        let bestD2 = Infinity
        let bestAnc: ArrivalAnchor | undefined
        let bx = 0, by = 0, bz = 0
        for (let k = start; k < end; k += sampleStride) {
          const v = part.members[k]
          const vx = basePos[v * 3], vy = basePos[v * 3 + 1], vz = basePos[v * 3 + 2]
          for (let aIdx = 0; aIdx < externalAnchors.length; aIdx++) {
            const anc = externalAnchors[aIdx]
            const dx = vx - anc.x, dy = vy - anc.y, dz = vz - anc.z
            const d2 = dx * dx + dy * dy + dz * dz
            if (d2 < bestD2) {
              bestD2 = d2
              bestAnc = anc
              bx = vx; by = vy; bz = vz
            }
          }
        }
        if (bestAnc && bestAnc.provider && (bestAnc.itemIdx ?? -1) >= 0) {
          extProviders[c] = bestAnc.provider
          extItemIdxs[c] = bestAnc.itemIdx!
          parentSockets[c] = bestAnc.itemU ?? 0
          extNormTimes[c] = bestAnc.normTime
          compLevels[c] = Math.min(6, (bestAnc.level ?? 0) + 1)
          collarPos = [bx, by, bz]
        }
      }
    }

    const useUw = mode === 'uw-grad' && uwMeta && (!collarPos || (compMaxUw[c] - compMinUw[c]) > 0.04)
    const evalRaw = (v: number): number => {
      const v3 = v * 3
      if (mode === 'vine' && uvAttr) return uvAttr.getY(v) * 0.25
      if (useUw && uwMeta!.weights.length >= (v + 1) * 4) return uwMeta!.weights[v * 4]
      if (collarPos) {
        return Math.hypot(basePos[v3] - collarPos[0], basePos[v3 + 1] - collarPos[1], basePos[v3 + 2] - collarPos[2])
      }
      return basePos[v3 + 1]
    }

    let uMin = Infinity, uMax = -Infinity
    for (let k = start; k < end; k++) {
      const uRaw = evalRaw(part.members[k])
      if (uRaw < uMin) uMin = uRaw
      if (uRaw > uMax) uMax = uRaw
    }
    const uSpan = Math.max(1e-4, uMax - uMin)

    const sumX = new Float64Array(BINS)
    const sumY = new Float64Array(BINS)
    const sumZ = new Float64Array(BINS)
    const binCnt = new Int32Array(BINS)

    for (let k = start; k < end; k++) {
      const v = part.members[k]
      const v3 = v * 3
      const uNorm = clamp01((evalRaw(v) - uMin) / uSpan)
      vertU[v] = uNorm
      const b = Math.min(BINS - 1, Math.floor(uNorm * (BINS - 1) + 0.5))
      sumX[b] += basePos[v3]
      sumY[b] += basePos[v3 + 1]
      sumZ[b] += basePos[v3 + 2]
      binCnt[b]++
    }

    const [cx, cy, cz] = compCentroids[c]
    const spine = new Float32Array(BINS * 3)
    let firstValid = -1
    for (let b = 0; b < BINS; b++) {
      if (binCnt[b] > 0) {
        spine[b * 3] = sumX[b] / binCnt[b]
        spine[b * 3 + 1] = sumY[b] / binCnt[b]
        spine[b * 3 + 2] = sumZ[b] / binCnt[b]
        if (firstValid < 0) firstValid = b
      }
    }
    if (firstValid < 0) {
      for (let b = 0; b < BINS; b++) {
        spine[b * 3] = cx; spine[b * 3 + 1] = cy; spine[b * 3 + 2] = cz
      }
    } else {
      for (let b = 0; b < firstValid; b++) {
        spine[b * 3] = spine[firstValid * 3]
        spine[b * 3 + 1] = spine[firstValid * 3 + 1]
        spine[b * 3 + 2] = spine[firstValid * 3 + 2]
      }
      let lastValid = firstValid
      for (let b = firstValid + 1; b < BINS; b++) {
        if (binCnt[b] > 0) {
          if (b - lastValid > 1) {
            const gap = b - lastValid
            for (let g = 1; g < gap; g++) {
              const a = g / gap
              const o0 = lastValid * 3, o1 = b * 3, og = (lastValid + g) * 3
              spine[og] = spine[o0] + (spine[o1] - spine[o0]) * a
              spine[og + 1] = spine[o0 + 1] + (spine[o1 + 1] - spine[o0 + 1]) * a
              spine[og + 2] = spine[o0 + 2] + (spine[o1 + 2] - spine[o0 + 2]) * a
            }
          }
          lastValid = b
        }
      }
      for (let b = lastValid + 1; b < BINS; b++) {
        spine[b * 3] = spine[lastValid * 3]
        spine[b * 3 + 1] = spine[lastValid * 3 + 1]
        spine[b * 3 + 2] = spine[lastValid * 3 + 2]
      }
    }

    // Refine exact parent socket using the compiled root bin `spine[0..2]`
    if (parentItemIdxs[c] >= 0) {
      parentSockets[c] = projectToPolyline(spine[0], spine[1], spine[2], rawSpines[parentItemIdxs[c]], tmpC)
    }

    let len = 0
    for (let b = 1; b < BINS; b++) {
      const o0 = (b - 1) * 3, o1 = b * 3
      len += Math.hypot(spine[o1] - spine[o0], spine[o1 + 1] - spine[o0 + 1], spine[o1 + 2] - spine[o0 + 2])
    }
    const e0 = (BINS - 2) * 3, e1 = (BINS - 1) * 3
    let tx = spine[e1] - spine[e0], ty = spine[e1 + 1] - spine[e0 + 1], tz = spine[e1 + 2] - spine[e0 + 2]
    const tL = Math.hypot(tx, ty, tz)
    if (tL > 1e-6) { tx /= tL; ty /= tL; tz /= tL } else { tx = 0; ty = 1; tz = 0 }

    rawSpines[c] = spine
    rawEndTans[c] = [tx, ty, tz]
    compLengths[c] = Math.max(0.05, len)

    for (let k = start; k < end; k++) {
      const v = part.members[k]
      const v3 = v * 3
      evalPolylineInto(spine, vertU[v], tmpC)
      vertRadial[v3] = basePos[v3] - tmpC[0]
      vertRadial[v3 + 1] = basePos[v3 + 1] - tmpC[1]
      vertRadial[v3 + 2] = basePos[v3 + 2] - tmpC[2]
    }
    builtLocal.push(c)
  }

  // 2. Compute causal schedule [normStart, normEnd] in topological order
  let maxR = 0.05
  for (let c = 0; c < part.count; c++) {
    if (!isRootComp[c]) continue
    const [cx, , cz] = compCentroids[c]
    const r = Math.hypot(cx, cz)
    if (r > maxR) maxR = r
  }
  const hasChildren = new Uint8Array(part.count)
  for (let c = 0; c < part.count; c++) {
    const p = parentItemIdxs[c]
    if (p >= 0) hasChildren[p] = 1
  }

  const staggers = new Float32Array(part.count)
  const normStarts = new Float32Array(part.count)
  const normEnds = new Float32Array(part.count)
  const rootTotal = Math.max(1, rootCount)

  for (const c of buildOrder) {
    const p = parentItemIdxs[c]
    if (isBase) {
      staggers[c] = 0
      normStarts[c] = 0
      normEnds[c] = 0.35
    } else if (p >= 0) {
      const uArr = tipArrivalRawU(parentSockets[c])
      const ns = MathUtils.lerp(normStarts[p], normEnds[p], uArr)
      const dur = compLevels[c] === 1 ? 0.26 : 0.19
      staggers[c] = staggers[p]
      normStarts[c] = ns
      normEnds[c] = Math.min(1.0, Math.max(ns + 0.07, ns + dur))
    } else if (extProviders[c]) {
      const ns = clamp01(extNormTimes[c])
      normStarts[c] = ns
      normEnds[c] = Math.min(1.0, Math.max(ns + 0.08, ns + 0.25))
    } else {
      const [cx, , cz] = compCentroids[c]
      const radialRank = clamp01(Math.hypot(cx, cz) / maxR)
      const stag = rootTotal <= 1 ? 0 : clamp01(radialRank * 0.55 + hash01(c * 17 + 5) * 0.45)
      staggers[c] = stag
      normStarts[c] = stag * 0.20
      normEnds[c] = hasChildren[c]
        ? Math.min(0.84, 0.58 + stag * 0.16)
        : Math.min(1.0, 0.80 + stag * 0.20)
    }
  }

  const comps: CompiledTubeComp[] = new Array(part.count)
  for (let c = 0; c < part.count; c++) {
    comps[c] = {
      spine: rawSpines[c],
      endTan: rawEndTans[c],
      length: compLengths[c],
      normStart: normStarts[c],
      normEnd: normEnds[c],
      stagger: staggers[c],
      isBase,
      level: compLevels[c],
      parentItemIdx: parentItemIdxs[c],
      parentSocket: parentSockets[c],
      extParentProvider: extProviders[c],
      extParentItemIdx: extItemIdxs[c],
    }

    if (!isBase) {
      const samples = mode === 'vine' ? 12 : 7
      for (let k = 0; k < samples; k++) {
        const u = k / (samples - 1)
        evalPolylineInto(rawSpines[c], u, tmpC)
        anchorsOut.push({
          x: tmpC[0],
          y: tmpC[1],
          z: tmpC[2],
          normTime: MathUtils.lerp(normStarts[c], normEnds[c], tipArrivalRawU(u)),
          itemIdx: c,
          itemU: u,
          level: compLevels[c],
        })
      }
    }
  }

  const binding = new TubeSweepBinding(mesh, comps, part.compOf, vertU, vertRadial, basePos, {
    ...options,
    suppressSocketVerticalOffset: mode === 'vine',
  })
  if (nC > 0) {
    for (let i = anchorStart; i < anchorsOut.length; i++) {
      anchorsOut[i].provider = binding
    }
  }
  return binding
}

function compileComponentPopBinding(
  mesh: Mesh,
  category: PopCategory,
  plantBounds: Box3,
  arrivalField: ArrivalField,
  hasWoodParent: boolean,
  plantKind?: TreeSpec['kind'],
): ComponentPopBinding {
  const geo = mesh.geometry
  const posAttr = geo.getAttribute('position') as BufferAttribute
  const uvAttr = geo.getAttribute('uv') as BufferAttribute | undefined
  const leafCenAttr = (geo.getAttribute('leafCenter') ?? geo.getAttribute('aCenter')) as BufferAttribute | undefined
  const vertCount = posAttr.count
  const basePos = new Float32Array(posAttr.array as Float32Array)

  const part = partitionConnectedComponents(geo)
  const centerX = (plantBounds.min.x + plantBounds.max.x) * 0.5
  const centerZ = (plantBounds.min.z + plantBounds.max.z) * 0.5
  const minY = Number.isFinite(plantBounds.min.y) ? plantBounds.min.y : 0
  const maxY = Number.isFinite(plantBounds.max.y) ? plantBounds.max.y : 1
  const heightSpan = Math.max(0.12, maxY - minY)
  const maxRad = Math.max(
    0.15,
    Math.hypot(plantBounds.max.x - centerX, plantBounds.max.z - centerZ),
    Math.hypot(plantBounds.min.x - centerX, plantBounds.min.z - centerZ),
  )

  const useBaseVertexPivot =
    category === 'blade'
    || plantKind === 'grass'
    || plantKind === 'fern'
    || plantKind === 'palm'
    || plantKind === 'conifer'
    || plantKind === 'botanical'
    || !leafCenAttr

  const comps: CompiledPopComp[] = []
  for (let c = 0; c < part.count; c++) {
    const start = part.offsets[c], end = part.offsets[c + 1]
    const mCount = Math.max(1, end - start)

    let px = 0, py = 0, pz = 0
    if (leafCenAttr && !useBaseVertexPivot) {
      const v0 = part.members[start]
      px = leafCenAttr.getX(v0)
      py = leafCenAttr.getY(v0)
      pz = leafCenAttr.getZ(v0)
      // Pull slightly toward lowest vertex so leaf cards unfurl from their stem base
      let minVy = Infinity, lx = px, ly = py, lz = pz
      for (let k = start; k < end; k++) {
        const v = part.members[k]
        const vy = basePos[v * 3 + 1]
        if (vy < minVy) {
          minVy = vy
          lx = basePos[v * 3]; ly = vy; lz = basePos[v * 3 + 2]
        }
      }
      px = px * 0.55 + lx * 0.45
      py = py * 0.55 + ly * 0.45
      pz = pz * 0.55 + lz * 0.45
    } else if (plantKind === 'palm' || plantKind === 'conifer' || (mesh.name || '').toLowerCase().includes('pine_canopy')) {
      // Frond / conifer skirt pivot = vertex closest to trunk centerline (X=centerX, Z=centerZ)
      let bestD2 = Infinity
      for (let k = start; k < end; k++) {
        const v = part.members[k]
        const vx = basePos[v * 3], vy = basePos[v * 3 + 1], vz = basePos[v * 3 + 2]
        const d2 = (vx - centerX) * (vx - centerX) + (vz - centerZ) * (vz - centerZ)
        if (d2 < bestD2) {
          bestD2 = d2
          px = vx; py = vy; pz = vz
        }
      }
    } else {
      // Blade / botanical leaf / generic pivot = average of lowest-Y or lowest-uv.y vertices
      let minKey = Infinity
      for (let k = start; k < end; k++) {
        const v = part.members[k]
        const key = (plantKind === 'botanical' || plantKind === 'grass' || plantKind === 'fern') && uvAttr
          ? uvAttr.getY(v)
          : basePos[v * 3 + 1]
        if (key < minKey) minKey = key
      }
      let pCnt = 0
      const eps = 0.08
      for (let k = start; k < end; k++) {
        const v = part.members[k]
        const key = (plantKind === 'botanical' || plantKind === 'grass' || plantKind === 'fern') && uvAttr
          ? uvAttr.getY(v)
          : basePos[v * 3 + 1]
        if (key <= minKey + eps) {
          px += basePos[v * 3]; py += basePos[v * 3 + 1]; pz += basePos[v * 3 + 2]
          pCnt++
        }
      }
      if (pCnt > 0) {
        px /= pCnt; py /= pCnt; pz /= pCnt
      } else {
        for (let k = start; k < end; k++) {
          const v = part.members[k]
          px += basePos[v * 3]; py += basePos[v * 3 + 1]; pz += basePos[v * 3 + 2]
        }
        px /= mCount; py /= mCount; pz /= mCount
      }
    }

    // Outward vector from plant axis -> horizontal tangent axis for 3D unfurl pitch
    let ox = px - centerX, oz = pz - centerZ
    const oLen = Math.hypot(ox, oz)
    let tx: number, tz: number
    if (oLen > 1e-4) {
      ox /= oLen; oz /= oLen
      // Cross(UP, outward) = (oz, 0, -ox) so negative angle folds inward/upward and opens outward!
      tx = oz; tz = -ox
    } else {
      const a = hash01(c * 31 + 7) * Math.PI * 2
      tx = Math.cos(a); tz = Math.sin(a)
    }

    const hRank = clamp01((py - minY) / heightSpan)
    const rRank = clamp01(oLen / maxRad)
    // Golden-angle phyllotaxis spiral phase (137.508°) adds an organic swirling vortex to the cascade!
    const azim01 = (Math.atan2(pz - centerZ, px - centerX) + Math.PI) / (Math.PI * 2)
    const swirl01 = ((azim01 + hRank * 1.61803398875 + c * 0.61803398875 * 0.25) % 1 + 1) % 1
    // Broadleaf/conifer cascade climbs bottom-to-top + inner-to-outer; ground/botanical ripples center-to-rim!
    const cascadeRank = category === 'blade'
      ? clamp01(rRank * 0.56 + hRank * 0.28 + swirl01 * 0.16)
      : clamp01(hRank * 0.58 + rRank * 0.26 + swirl01 * 0.16)

    const arrDetail = arrivalField.count > 0
      ? arrivalField.sampleDetail(px, py, pz, -1, true)
      : { normTime: -1, itemIdx: -1, itemU: 0 }
    comps.push({
      px, py, pz,
      tx, tz,
      parentArrival: arrDetail.normTime,
      parentProvider: arrDetail.provider,
      parentItemIdx: arrDetail.itemIdx,
      parentU: arrDetail.itemU,
      cascadeRank,
      jitter: hash01(c * 97 + 19),
    })
  }

  return new ComponentPopBinding(mesh, comps, part.compOf, basePos, category, hasWoodParent, minY)
}

// ---------------------------------------------------------------------------
// Unified PlantGrowthRig
// ---------------------------------------------------------------------------

export interface CreateGrowthRigOptions {
  spec?: TreeSpec
  skeleton?: Skeleton
}

export interface BakedMeshMorphTargets {
  mesh: Mesh
  /** Relative POSITION deltas for each keyframe `k in [0..K-1]` (`delta = pos(t_k) - basePos`). */
  deltas: Float32Array[]
  /** Target names (`growth_00`, `growth_01`, ...). */
  targetNames: string[]
  /** Normalized keyframe sample timestamps in `[0, 1)` corresponding to each morph target. */
  sampleFractions: Float32Array
}

export interface GrowthProbeSample {
  progress: number
  minY: number
  maxY: number
  height: number
  radiusXZ: number
  heightRatio: number
  radiusRatio: number
  meanDisplacement: number
}

export interface GrowthProbeReport {
  meshCount: number
  totalVertices: number
  restBounds: {
    min: [number, number, number]
    max: [number, number, number]
    height: number
    radiusXZ: number
  }
  samples: GrowthProbeSample[]
  invariants: {
    nanCount: number
    groundPenetration: number
    overshootPeakHeightRatio: number
    overshootPeakRadiusRatio: number
    collapsedStartRatio: number
    restMaxResidual: number
  }
}

export interface StageProbeEntry {
  stage: number
  id: FarmStageId
  label: string
  enLabel: string
  minY: number
  maxY: number
  height: number
  radiusXZ: number
  heightRatio: number
  radiusRatio: number
  ripeness: number
  wither: number
}

export interface StageProbeReport {
  meshCount: number
  totalVertices: number
  restStage: 4
  restBounds: {
    min: [number, number, number]
    max: [number, number, number]
    height: number
    radiusXZ: number
  }
  stages: StageProbeEntry[]
  invariants: {
    nanCount: number
    groundPenetration: number
    restStage4Residual: number
  }
}

export interface StageBakeOptions {
  mode?: 'multi-clip' | 'transition'
  fromStage?: number
  toStage?: number
  /** Pose samples per stage interval `[i, i+1]` in `'multi-clip'` mode (default 4 -> 20 shared morph targets across `s in [0, 5]`). */
  keyframesPerStage?: number
  /** Pose samples across `[fromStage, toStage]` in `'transition'` mode (default 13). */
  keyframes?: number
}

export interface StageBakeResult {
  meshDeltas: Map<Mesh, Float32Array[]>
  targetNames: string[]
  duration: number
  clipName: string
  clips: GrowthClipDefinition[]
}

export class PlantGrowthRig {
  private readonly bindings: MeshGrowthBinding[] = []
  private readonly wiltBaseColors = new Map<BufferGeometry, Float32Array>()
  private readonly plantMinY: number
  private readonly plantHeight: number
  private currentProgress = 1
  private currentStageValue = 4
  private active = false

  constructor(
    readonly root: Object3D,
    options: CreateGrowthRigOptions = {},
  ) {
    const spec = options.spec
    const skeleton = options.skeleton
    const kind = spec?.kind

    root.updateMatrixWorld(true)
    const plantBounds = new Box3()
    const tmpMeshBox = new Box3()
    const meshes: Mesh[] = []
    root.traverse(obj => {
      if (!(obj instanceof Mesh)) return
      if (obj.userData?.exportIgnore === true || obj.userData?.isHelper === true) return
      const pos = obj.geometry?.getAttribute('position')
      if (!pos || pos.count === 0) return
      if (obj.name === 'Crop soil mound') return
      meshes.push(obj)
      if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox()
      if (obj.geometry.boundingBox) {
        tmpMeshBox.copy(obj.geometry.boundingBox).translate(obj.position)
        plantBounds.union(tmpMeshBox)
      }
    })
    if (plantBounds.isEmpty()) {
      plantBounds.set(new Vector3(-0.5, 0, -0.5), new Vector3(0.5, 1, 0.5))
    }
    this.plantMinY = plantBounds.min.y
    this.plantHeight = Math.max(0.05, plantBounds.max.y - plantBounds.min.y)

    const arrivalAnchors: ArrivalAnchor[] = []
    let hasWoodParent = false
    let primaryWoodProvider: LiveParentSocketProvider | undefined

    // Pass 1: Compile woody skeletons, stems, culms, vine stems, crop rigs, and underwater bodies first
    // so they populate `arrivalAnchors` for dependent twigs, leaves, fronds, and flowers.
    const deferredMeshes: Mesh[] = []

    for (const mesh of meshes) {
      const geo = mesh.geometry
      const role = mesh.userData?.role as string | undefined
      const name = (mesh.name || '').toLowerCase()
      const cropRig = geo.userData?.cropRigData as CropRigData | undefined
      if (cropRig) {
        this.bindings.push(new CropStageBinding(mesh, cropRig))
        continue
      }
      const woodSpans = geo.userData?.woodGrowthSpans as WoodGrowthSpan[] | undefined

      if (woodSpans && woodSpans.length > 0) {
        const wb = compileSpineWoodBinding(mesh, woodSpans, skeleton, arrivalAnchors)
        this.bindings.push(wb)
        if (!primaryWoodProvider) primaryWoodProvider = wb
        hasWoodParent = true
        continue
      }

      if (kind === 'vine' && role === 'wood') {
        this.bindings.push(compileTubeSweepBinding(mesh, 'vine', false, arrivalAnchors, { useFullTimeline: true }))
        hasWoodParent = true
        continue
      }

      if (kind === 'underwater') {
        if (role === 'wood' || name.includes('base') || name.includes('rock') || name.includes('holdfast')) {
          this.bindings.push(compileTubeSweepBinding(mesh, 'height', true, arrivalAnchors))
          continue
        }
        if (name.includes('grass') || name.includes('seagrass')) {
          deferredMeshes.push(mesh)
          continue
        }
        const uwMode = spec?.underwater?.morph === 'sponge' ? 'height' : 'uw-grad'
        this.bindings.push(compileTubeSweepBinding(mesh, uwMode, false, arrivalAnchors, {
          isPrimaryBody: true,
          useFullTimeline: true,
        }))
        hasWoodParent = true
        continue
      }

      const isClayGroup = Boolean(root.userData?.clayArchetype || root.userData?.claySpec)
      if (
        isClayGroup
        && (name.includes('dioramabase') || name.includes('pedestal') || name.includes('plinth') || name.includes('vignettebase'))
      ) {
        this.bindings.push(compileTubeSweepBinding(mesh, 'height', true, arrivalAnchors))
        continue
      }

      if (
        !geo.userData?.twigGrowthSpans
        && (
          (
            role === 'wood'
            && (kind === 'bamboo' || kind === 'lotus' || kind === 'flowerbed' || kind === 'botanical' || name.includes('stem') || name.includes('culm') || name.includes('trunk'))
          )
          || (
            isClayGroup
            && (name.includes('trunk') || name.includes('wood') || name.includes('bark') || name.includes('branch') || name.includes('stem') || name.includes('stalk'))
          )
        )
      ) {
        this.bindings.push(compileTubeSweepBinding(mesh, 'height', false, arrivalAnchors))
        hasWoodParent = true
        continue
      }

      deferredMeshes.push(mesh)
    }

    // Sub-pass 2a: Compile fine twigs first so outer leaf cards can also bind to twig tips!
    const foliageMeshes: Mesh[] = []
    for (const mesh of deferredMeshes) {
      const twigSpans = mesh.geometry.userData?.twigGrowthSpans as TwigGrowthSpan[] | undefined
      if (twigSpans && twigSpans.length > 0) {
        const preTwigField = new ArrivalField(arrivalAnchors)
        this.bindings.push(compileTwigBinding(mesh, twigSpans, preTwigField, primaryWoodProvider, arrivalAnchors))
      } else {
        foliageMeshes.push(mesh)
      }
    }

    const arrivalField = new ArrivalField(arrivalAnchors)

    // Sub-pass 2b: Compile foliage, fronds, grass blades, flowers, petals, and accents
    for (const mesh of foliageMeshes) {
      const role = mesh.userData?.role as string | undefined
      const name = (mesh.name || '').toLowerCase()

      let category: PopCategory = 'foliage'
      if (role === 'particle' || name.includes('petal') && name.includes('ambient')) {
        category = 'particle'
      } else if (name.includes('flower') || name.includes('blossom') || name.includes('petal') || name.includes('center') || name.includes('berry') || name.includes('berries')) {
        category = 'flower'
      } else if (name.includes('ribbon') || name.includes('lantern') || name.includes('charm') || name.includes('accent') || name.includes('wish')) {
        category = 'accent'
      } else if (
        kind === 'grass'
        || kind === 'fern'
        || kind === 'botanical'
        || name.includes('grass')
        || name.includes('fern')
        || name.includes('blade')
      ) {
        category = 'blade'
      }

      this.bindings.push(compileComponentPopBinding(
        mesh,
        category,
        plantBounds,
        arrivalField,
        hasWoodParent,
        kind,
      ))
    }
  }

  get meshCount(): number {
    return this.bindings.length
  }

  get progress(): number {
    return this.currentProgress
  }

  get stage(): number {
    return this.currentStageValue
  }

  get isModified(): boolean {
    return this.active
  }

  private evaluateBindingAtStage(
    b: MeshGrowthBinding,
    stageS: number,
    spec: GrowthAnimSpec,
    outPos: Float32Array,
    updateLiveExtras: boolean,
  ): void {
    const s = MathUtils.clamp(stageS, 0, 5)
    if (b.evaluateStage) {
      b.evaluateStage(s, spec, outPos, updateLiveExtras)
      return
    }
    const innerSpec: GrowthAnimSpec = {
      ...spec,
      preset: 'botanical-unfold',
      keepWood: false,
      woodRatio: 0.44,
      leafStart: 0.20,
      flowerStart: 0.56,
    }
    if (s <= 4.0) {
      if (updateLiveExtras && this.wiltBaseColors.has(b.geometry)) {
        const orig = this.wiltBaseColors.get(b.geometry)!
        const colAttr = b.geometry.getAttribute('color') as BufferAttribute | undefined
        if (colAttr) {
          ;(colAttr.array as Float32Array).set(orig)
          colAttr.needsUpdate = true
        }
      }
      b.evaluate(clamp01(s / 4.0), innerSpec, outPos, updateLiveExtras)
      return
    }
    // Universal Stage 4 -> 5 biomechanical wilt (shepherd's-crook sag + dehydration shrink + autumn ochre tint)
    const w = smoothstep(4.04, 4.98, s)
    const base = b.basePos
    const vc = (base.length / 3) | 0
    const minY = this.plantMinY
    const pH = this.plantHeight
    for (let i = 0; i < vc; i++) {
      const i3 = i * 3
      const bx = base[i3], by = base[i3 + 1], bz = base[i3 + 2]
      const uY = clamp01((by - minY) / pH)
      const sagY = w * 0.22 * pH * Math.pow(uY, 1.55)
      const radScale = 1 - 0.19 * w * Math.pow(uY, 0.72)
      const hookX = w * 0.14 * pH * Math.pow(smoothstep(0.32, 1.0, uY), 1.35)
      outPos[i3] = bx * radScale + hookX
      outPos[i3 + 1] = Math.max(minY, by - sagY)
      outPos[i3 + 2] = bz * radScale
    }
    if (updateLiveExtras) {
      const colAttr = b.geometry.getAttribute('color') as BufferAttribute | undefined
      if (colAttr && colAttr.array instanceof Float32Array) {
        let orig = this.wiltBaseColors.get(b.geometry)
        if (!orig) {
          orig = new Float32Array(colAttr.array)
          this.wiltBaseColors.set(b.geometry, orig)
        }
        const arr = colAttr.array
        const itemSize = colAttr.itemSize
        // Warm autumn dry ochre (#9c753a in linear ~ [0.33, 0.18, 0.04])
        const wr = 0.34, wg = 0.19, wb = 0.045
        const mix = 0.62 * w
        for (let i = 0; i < colAttr.count; i++) {
          const idx = i * itemSize
          arr[idx] = orig[idx] + (wr - orig[idx]) * mix
          arr[idx + 1] = orig[idx + 1] + (wg - orig[idx + 1]) * mix
          arr[idx + 2] = orig[idx + 2] + (wb - orig[idx + 2]) * mix
        }
        colAttr.needsUpdate = true
      }
    }
  }

  private evaluateBindingForSpec(
    b: MeshGrowthBinding,
    progress: number,
    spec: GrowthAnimSpec,
    outPos: Float32Array,
    updateLiveExtras: boolean,
  ): void {
    const p = clamp01(progress)
    const isStaged = spec.preset === 'farm-stages' || spec.fromStage !== undefined || spec.toStage !== undefined
    if (isStaged) {
      const s = MathUtils.lerp(spec.fromStage ?? 0, spec.toStage ?? 5, p)
      this.evaluateBindingAtStage(b, s, spec, outPos, updateLiveExtras)
      return
    }
    b.evaluate(p, spec, outPos, updateLiveExtras)
  }

  /** Applies exact continuous farm stage pose `stageS in [0, 5]` directly to live Three.js geometries. */
  applyStage(stageS: number, spec: GrowthAnimSpec): void {
    const s = MathUtils.clamp(stageS, 0, 5)
    this.currentStageValue = s
    const a = spec.fromStage ?? 0
    const b = spec.toStage ?? 5
    this.currentProgress = Math.abs(b - a) > 1e-4 ? clamp01((s - a) / (b - a)) : (Math.abs(s - 4) < 1e-4 ? 1 : 0)
    if (Math.abs(s - 4.0) < 1e-4) {
      this.reset()
      return
    }
    this.active = true
    for (let i = 0; i < this.bindings.length; i++) {
      const bind = this.bindings[i]
      const posAttr = bind.geometry.getAttribute('position') as BufferAttribute | undefined
      if (!posAttr) continue
      this.evaluateBindingAtStage(bind, s, spec, posAttr.array as Float32Array, true)
      posAttr.needsUpdate = true
    }
  }

  /** Applies growth pose at `progress in [0, 1]` directly to live Three.js geometries (60fps hot path). */
  apply(progress: number, spec: GrowthAnimSpec): void {
    const p = clamp01(progress)
    this.currentProgress = p
    const isStaged = spec.preset === 'farm-stages' || spec.fromStage !== undefined || spec.toStage !== undefined
    if (isStaged) {
      const s = MathUtils.lerp(spec.fromStage ?? 0, spec.toStage ?? 5, p)
      this.currentStageValue = s
      if (Math.abs(s - 4.0) < 1e-4) {
        this.reset()
        return
      }
    } else {
      this.currentStageValue = p * 4.0
      if (p >= 0.9999) {
        this.reset()
        return
      }
    }
    this.active = true
    for (let i = 0; i < this.bindings.length; i++) {
      const b = this.bindings[i]
      const posAttr = b.geometry.getAttribute('position') as BufferAttribute | undefined
      if (!posAttr) continue
      this.evaluateBindingForSpec(b, p, spec, posAttr.array as Float32Array, true)
      posAttr.needsUpdate = true
    }
  }

  /** Restores exact untouched mature rest geometry (`position`, `color`, `leafCorner`). */
  reset(): void {
    this.currentProgress = 1
    this.currentStageValue = 4
    if (!this.active) return
    this.active = false
    for (const [geo, orig] of this.wiltBaseColors) {
      const colAttr = geo.getAttribute('color') as BufferAttribute | undefined
      if (colAttr) {
        ;(colAttr.array as Float32Array).set(orig)
        colAttr.needsUpdate = true
      }
    }
    for (let i = 0; i < this.bindings.length; i++) {
      this.bindings[i].reset()
    }
  }

  /**
   * Bakes `keyframes` relative glTF 2.0 `POSITION` morph targets covering `[0, 1 - 1/K]`
   * (with `t = 1.0` being the exact mature rest pose `weights = [0, 0, ...]`).
   * Automatically omits completely static sub-meshes (`maxAbsDelta < 1e-6`, e.g. mature trunk in `spring-bloom`).
   * Does NOT mutate the live mesh buffers!
   */
  bakeMorphTargets(
    spec: GrowthAnimSpec,
    keyframes = 12,
    sampleProgress?: (globalT: number) => number,
    options?: { adaptiveKeyframes?: boolean },
  ): BakedMeshMorphTargets[] {
    const K = Math.max(2, Math.min(32, Math.round(keyframes)))
    const targetNames = Array.from({ length: K }, (_, k) => `growth_${String(k).padStart(2, '0')}`)
    const sampleFractions = new Float32Array(K)
    const warp = options?.adaptiveKeyframes ? 0.038 : 0
    for (let k = 0; k < K; k++) {
      const s = k / K
      sampleFractions[k] = clamp01(s - warp * Math.sin(Math.PI * s))
    }
    const results: BakedMeshMorphTargets[] = []

    for (const b of this.bindings) {
      const vertFloats = b.basePos.length
      if (vertFloats === 0) continue
      const deltas: Float32Array[] = []
      const scratch = new Float32Array(vertFloats)
      let maxAbs = 0

      for (let k = 0; k < K; k++) {
        const globalT = sampleFractions[k]
        const localP = sampleProgress ? clamp01(sampleProgress(globalT)) : globalT
        this.evaluateBindingForSpec(b, localP, spec, scratch, false)
        const delta = new Float32Array(vertFloats)
        const base = b.basePos
        for (let i = 0; i < vertFloats; i++) {
          const d = scratch[i] - base[i]
          const clean = Number.isFinite(d) ? d : 0
          delta[i] = clean
          const ad = clean < 0 ? -clean : clean
          if (ad > maxAbs) maxAbs = ad
        }
        deltas.push(delta)
      }

      if (maxAbs < 1e-6) continue

      results.push({
        mesh: b.mesh,
        deltas,
        targetNames,
        sampleFractions,
      })
    }
    return results
  }

  /**
   * Evaluates deterministic non-mutating telemetry across the `[0, 1]` timeline so automated
   * AI Agents can inspect silhouette growth curves, elastic overshoot ratios, ground clearance,
   * and zero-residual invariants without needing frame-by-frame video capture.
   */
  probe(spec: GrowthAnimSpec, sampleCount = 9): GrowthProbeReport {
    const N = Math.max(3, Math.min(33, Math.round(sampleCount)))
    let totalVertices = 0
    let rMinX = Infinity, rMinY = Infinity, rMinZ = Infinity
    let rMaxX = -Infinity, rMaxY = -Infinity, rMaxZ = -Infinity
    let maxScratchLen = 0

    for (const b of this.bindings) {
      const base = b.basePos
      const ox = b.mesh.position.x, oy = b.mesh.position.y, oz = b.mesh.position.z
      const vc = (base.length / 3) | 0
      totalVertices += vc
      if (base.length > maxScratchLen) maxScratchLen = base.length
      for (let i = 0; i < vc; i++) {
        const x = base[i * 3] + ox, y = base[i * 3 + 1] + oy, z = base[i * 3 + 2] + oz
        if (x < rMinX) rMinX = x
        if (y < rMinY) rMinY = y
        if (z < rMinZ) rMinZ = z
        if (x > rMaxX) rMaxX = x
        if (y > rMaxY) rMaxY = y
        if (z > rMaxZ) rMaxZ = z
      }
    }

    if (totalVertices === 0) {
      return {
        meshCount: 0,
        totalVertices: 0,
        restBounds: { min: [0, 0, 0], max: [0, 0, 0], height: 0, radiusXZ: 0 },
        samples: [],
        invariants: {
          nanCount: 0,
          groundPenetration: 0,
          overshootPeakHeightRatio: 1,
          overshootPeakRadiusRatio: 1,
          collapsedStartRatio: 0,
          restMaxResidual: 0,
        },
      }
    }

    const rCx = (rMinX + rMaxX) * 0.5
    const rCz = (rMinZ + rMaxZ) * 0.5
    let restRadXZ = 0.01
    for (const b of this.bindings) {
      const base = b.basePos
      const ox = b.mesh.position.x, oz = b.mesh.position.z
      const vc = (base.length / 3) | 0
      for (let i = 0; i < vc; i++) {
        const r = Math.hypot(base[i * 3] + ox - rCx, base[i * 3 + 2] + oz - rCz)
        if (r > restRadXZ) restRadXZ = r
      }
    }
    const restHeight = Math.max(0.01, rMaxY - rMinY)
    const scratch = new Float32Array(maxScratchLen)

    let nanCount = 0
    let minSampledY = rMinY
    let peakHeightRatio = 0
    let peakRadiusRatio = 0
    let restMaxResidual = 0
    const samples: GrowthProbeSample[] = []

    for (let s = 0; s < N; s++) {
      const p = s / (N - 1)
      let sMinY = Infinity, sMaxY = -Infinity, sMaxR = 0, dispSum = 0
      for (const b of this.bindings) {
        const base = b.basePos
        const ox = b.mesh.position.x, oy = b.mesh.position.y, oz = b.mesh.position.z
        const vc = (base.length / 3) | 0
        if (vc === 0) continue
        const sub = scratch.subarray(0, base.length)
        this.evaluateBindingForSpec(b, p, spec, sub, false)
        for (let i = 0; i < vc; i++) {
          const i3 = i * 3
          const lx = sub[i3], ly = sub[i3 + 1], lz = sub[i3 + 2]
          if (!Number.isFinite(lx) || !Number.isFinite(ly) || !Number.isFinite(lz)) {
            nanCount++
            continue
          }
          const x = lx + ox, y = ly + oy, z = lz + oz
          if (y < sMinY) sMinY = y
          if (y > sMaxY) sMaxY = y
          const r = Math.hypot(x - rCx, z - rCz)
          if (r > sMaxR) sMaxR = r
          const dx = lx - base[i3], dy = ly - base[i3 + 1], dz = lz - base[i3 + 2]
          const dist = Math.hypot(dx, dy, dz)
          dispSum += dist
          if (s === N - 1 && dist > restMaxResidual) restMaxResidual = dist
        }
      }
      if (!Number.isFinite(sMinY)) { sMinY = 0; sMaxY = 0 }
      if (sMinY < minSampledY) minSampledY = sMinY
      const h = Math.max(0, sMaxY - sMinY)
      const hRatio = Number((h / restHeight).toFixed(4))
      const rRatio = Number((sMaxR / restRadXZ).toFixed(4))
      if (hRatio > peakHeightRatio) peakHeightRatio = hRatio
      if (rRatio > peakRadiusRatio) peakRadiusRatio = rRatio
      samples.push({
        progress: Number(p.toFixed(4)),
        minY: Number(sMinY.toFixed(4)),
        maxY: Number(sMaxY.toFixed(4)),
        height: Number(h.toFixed(4)),
        radiusXZ: Number(sMaxR.toFixed(4)),
        heightRatio: hRatio,
        radiusRatio: rRatio,
        meanDisplacement: Number((dispSum / totalVertices).toFixed(4)),
      })
    }

    return {
      meshCount: this.bindings.length,
      totalVertices,
      restBounds: {
        min: [Number(rMinX.toFixed(4)), Number(rMinY.toFixed(4)), Number(rMinZ.toFixed(4))],
        max: [Number(rMaxX.toFixed(4)), Number(rMaxY.toFixed(4)), Number(rMaxZ.toFixed(4))],
        height: Number(restHeight.toFixed(4)),
        radiusXZ: Number(restRadXZ.toFixed(4)),
      },
      samples,
      invariants: {
        nanCount,
        groundPenetration: Number(Math.max(0, rMinY - minSampledY).toFixed(4)),
        overshootPeakHeightRatio: peakHeightRatio,
        overshootPeakRadiusRatio: peakRadiusRatio,
        collapsedStartRatio: samples[0]?.heightRatio ?? 0,
        restMaxResidual: Number(restMaxResidual.toFixed(6)),
      },
    }
  }

  /**
   * Non-mutating 6-stage telemetry probe across `s in {0, 1, 2, 3, 4, 5}` (`破土 -> 发芽 -> 成苗 -> 开花 -> 结果 -> 枯萎`).
   */
  probeStages(spec: GrowthAnimSpec): StageProbeReport {
    let totalVertices = 0
    let rMinX = Infinity, rMinY = Infinity, rMinZ = Infinity
    let rMaxX = -Infinity, rMaxY = -Infinity, rMaxZ = -Infinity
    let maxScratchLen = 0

    for (const b of this.bindings) {
      const base = b.basePos
      const ox = b.mesh.position.x, oy = b.mesh.position.y, oz = b.mesh.position.z
      const vc = (base.length / 3) | 0
      totalVertices += vc
      if (base.length > maxScratchLen) maxScratchLen = base.length
      for (let i = 0; i < vc; i++) {
        const x = base[i * 3] + ox, y = base[i * 3 + 1] + oy, z = base[i * 3 + 2] + oz
        if (x < rMinX) rMinX = x
        if (y < rMinY) rMinY = y
        if (z < rMinZ) rMinZ = z
        if (x > rMaxX) rMaxX = x
        if (y > rMaxY) rMaxY = y
        if (z > rMaxZ) rMaxZ = z
      }
    }

    if (totalVertices === 0) {
      return {
        meshCount: 0,
        totalVertices: 0,
        restStage: 4,
        restBounds: { min: [0, 0, 0], max: [0, 0, 0], height: 0, radiusXZ: 0 },
        stages: [],
        invariants: { nanCount: 0, groundPenetration: 0, restStage4Residual: 0 },
      }
    }

    const rCx = (rMinX + rMaxX) * 0.5
    const rCz = (rMinZ + rMaxZ) * 0.5
    let restRadXZ = 0.01
    for (const b of this.bindings) {
      const base = b.basePos
      const ox = b.mesh.position.x, oz = b.mesh.position.z
      const vc = (base.length / 3) | 0
      for (let i = 0; i < vc; i++) {
        const r = Math.hypot(base[i * 3] + ox - rCx, base[i * 3 + 2] + oz - rCz)
        if (r > restRadXZ) restRadXZ = r
      }
    }
    const restHeight = Math.max(0.01, rMaxY - rMinY)
    const scratch = new Float32Array(maxScratchLen)

    let nanCount = 0
    let minSampledY = rMinY
    let restStage4Residual = 0
    const stages: StageProbeEntry[] = []

    for (const meta of FARM_STAGES) {
      const s = meta.index
      let sMinY = Infinity, sMaxY = -Infinity, sMaxR = 0
      for (const b of this.bindings) {
        const base = b.basePos
        const ox = b.mesh.position.x, oy = b.mesh.position.y, oz = b.mesh.position.z
        const vc = (base.length / 3) | 0
        if (vc === 0) continue
        const sub = scratch.subarray(0, base.length)
        this.evaluateBindingAtStage(b, s, spec, sub, false)
        for (let i = 0; i < vc; i++) {
          const i3 = i * 3
          const lx = sub[i3], ly = sub[i3 + 1], lz = sub[i3 + 2]
          if (!Number.isFinite(lx) || !Number.isFinite(ly) || !Number.isFinite(lz)) {
            nanCount++
            continue
          }
          const x = lx + ox, y = ly + oy, z = lz + oz
          if (y < sMinY) sMinY = y
          if (y > sMaxY) sMaxY = y
          const r = Math.hypot(x - rCx, z - rCz)
          if (r > sMaxR) sMaxR = r
          if (s === 4) {
            const dist = Math.hypot(lx - base[i3], ly - base[i3 + 1], lz - base[i3 + 2])
            if (dist > restStage4Residual) restStage4Residual = dist
          }
        }
      }
      if (!Number.isFinite(sMinY)) { sMinY = 0; sMaxY = 0 }
      if (sMinY < minSampledY) minSampledY = sMinY
      const h = Math.max(0, sMaxY - sMinY)
      const scalars = evalCropTelemetryScalars(s)
      stages.push({
        stage: s,
        id: meta.id,
        label: meta.label,
        enLabel: meta.enLabel,
        minY: Number(sMinY.toFixed(4)),
        maxY: Number(sMaxY.toFixed(4)),
        height: Number(h.toFixed(4)),
        radiusXZ: Number(sMaxR.toFixed(4)),
        heightRatio: Number((h / restHeight).toFixed(4)),
        radiusRatio: Number((sMaxR / restRadXZ).toFixed(4)),
        ripeness: Number(scalars.ripeness.toFixed(4)),
        wither: Number(scalars.wither.toFixed(4)),
      })
    }

    return {
      meshCount: this.bindings.length,
      totalVertices,
      restStage: 4,
      restBounds: {
        min: [Number(rMinX.toFixed(4)), Number(rMinY.toFixed(4)), Number(rMinZ.toFixed(4))],
        max: [Number(rMaxX.toFixed(4)), Number(rMaxY.toFixed(4)), Number(rMaxZ.toFixed(4))],
        height: Number(restHeight.toFixed(4)),
        radiusXZ: Number(restRadXZ.toFixed(4)),
      },
      stages,
      invariants: {
        nanCount,
        groundPenetration: Number(Math.max(0, Math.min(0, rMinY) - minSampledY).toFixed(4)),
        restStage4Residual: Number(restStage4Residual.toFixed(6)),
      },
    }
  }

  /**
   * Bakes shared global pose Morph Targets (anchored at Mature Stage 4 rest pose) + named
   * `AnimationClip` / `AnimationStack` definitions for UE5 / Blender farm-game pipelines:
   * - `mode === 'multi-clip'` (default): 20 shared global morph targets across `s in [0, 5]` +
   *   6 named clips (`01_Sprout`, `02_Seedling`, `03_Flowering`, `04_Fruiting`, `05_Withered`, `06_FullLifecycle`),
   *   each explicitly writing ALL morph channels so switching AnimSequences in UE5 leaves zero stale weights!
   * - `mode === 'transition'`: single free transition clip `fromStage -> toStage` (e.g. `Flowering -> Fruiting` or `Fruiting -> Withered`).
   */
  bakeStageAnimations(spec: GrowthAnimSpec, options: StageBakeOptions = {}): StageBakeResult {
    const mode = options.mode ?? 'multi-clip'
    const meshDeltas = new Map<Mesh, Float32Array[]>()

    if (mode === 'transition') {
      const a = MathUtils.clamp(options.fromStage ?? spec.fromStage ?? 0, 0, 5)
      const b = MathUtils.clamp(options.toStage ?? spec.toStage ?? 5, 0, 5)
      const T = Math.max(4, Math.min(32, Math.round(options.keyframes ?? 13)))
      const sampleStages: number[] = []
      const sampleToMorph = new Int32Array(T)
      const morphStages: number[] = []
      const targetNames: string[] = []

      for (let j = 0; j < T; j++) {
        const sj = MathUtils.lerp(a, b, j / (T - 1))
        sampleStages.push(sj)
        if (Math.abs(sj - 4.0) < 1e-4) {
          sampleToMorph[j] = -1
        } else {
          const mIdx = morphStages.length
          sampleToMorph[j] = mIdx
          morphStages.push(sj)
          targetNames.push(`stage_s${String(Math.round(sj * 100)).padStart(3, '0')}_${String(mIdx).padStart(2, '0')}`)
        }
      }

      const M = morphStages.length
      for (const bind of this.bindings) {
        const vertFloats = bind.basePos.length
        if (vertFloats === 0 || M === 0) continue
        const deltas: Float32Array[] = []
        const scratch = new Float32Array(vertFloats)
        let maxAbs = 0
        for (let m = 0; m < M; m++) {
          this.evaluateBindingAtStage(bind, morphStages[m], spec, scratch, false)
          const delta = new Float32Array(vertFloats)
          const base = bind.basePos
          for (let i = 0; i < vertFloats; i++) {
            const d = scratch[i] - base[i]
            const clean = Number.isFinite(d) ? d : 0
            delta[i] = clean
            const ad = clean < 0 ? -clean : clean
            if (ad > maxAbs) maxAbs = ad
          }
          deltas.push(delta)
        }
        if (maxAbs >= 1e-6) meshDeltas.set(bind.mesh, deltas)
      }

      const dur = Math.max(0.2, spec.duration)
      const times = Array.from({ length: T }, (_, j) => Number(((j / (T - 1)) * dur).toFixed(5)))
      const morphWeights: number[][] = Array.from({ length: M }, () => new Array<number>(T).fill(0))
      const stageCurve: number[] = []
      const ripeCurve: number[] = []
      const witherCurve: number[] = []
      for (let j = 0; j < T; j++) {
        const mIdx = sampleToMorph[j]
        if (mIdx >= 0) morphWeights[mIdx][j] = 1
        const sc = evalCropTelemetryScalars(sampleStages[j])
        stageCurve.push(Number(sc.stage.toFixed(4)))
        ripeCurve.push(Number(sc.ripeness.toFixed(4)))
        witherCurve.push(Number(sc.wither.toFixed(4)))
      }

      const fromMeta = FARM_STAGES[Math.round(a)]
      const toMeta = FARM_STAGES[Math.round(b)]
      const clipName = a === 0 && b === 5
        ? '06_FullLifecycle'
        : Math.abs(b - a - 1) < 1e-3 && Number.isInteger(Math.round(b)) && toMeta
          ? toMeta.clipSlug
          : `Stage_${fromMeta?.enLabel ?? a}_to_${toMeta?.enLabel ?? b}`

      return {
        meshDeltas,
        targetNames,
        duration: dur,
        clipName,
        clips: [{
          name: clipName,
          duration: dur,
          times,
          morphWeights,
          scalarCurves: { Stage: stageCurve, Ripeness: ripeCurve, Wither: witherCurve },
        }],
      }
    }

    // Mode: 'multi-clip' — Shared Global Pose Basis across s in [0, 5] + 6 named UE5/Blender AnimStacks
    // Default kps = 6 (29 shared morph targets, delta_s = 0.1667) captures MG anticipation crouch, fast-out burst,
    // Q-bounce overshoot peak, and recoil settle cleanly under linear Morph Target interpolation!
    const kps = Math.max(2, Math.min(8, Math.round(options.keyframesPerStage ?? 6)))
    const gridTotal = 5 * kps + 1
    const restGridIdx = 4 * kps
    const gridToMorph = new Int32Array(gridTotal)
    const morphStages: number[] = []
    const targetNames: string[] = []

    for (let g = 0; g < gridTotal; g++) {
      if (g === restGridIdx) {
        gridToMorph[g] = -1
      } else {
        const sg = g / kps
        const mIdx = morphStages.length
        gridToMorph[g] = mIdx
        morphStages.push(sg)
        targetNames.push(`stage_s${String(Math.round(sg * 100)).padStart(3, '0')}`)
      }
    }

    const M = morphStages.length
    for (const bind of this.bindings) {
      const vertFloats = bind.basePos.length
      if (vertFloats === 0) continue
      const deltas: Float32Array[] = []
      const scratch = new Float32Array(vertFloats)
      let maxAbs = 0
      for (let m = 0; m < M; m++) {
        this.evaluateBindingAtStage(bind, morphStages[m], spec, scratch, false)
        const delta = new Float32Array(vertFloats)
        const base = bind.basePos
        for (let i = 0; i < vertFloats; i++) {
          const d = scratch[i] - base[i]
          const clean = Number.isFinite(d) ? d : 0
          delta[i] = clean
          const ad = clean < 0 ? -clean : clean
          if (ad > maxAbs) maxAbs = ad
        }
        deltas.push(delta)
      }
      if (maxAbs >= 1e-6) meshDeltas.set(bind.mesh, deltas)
    }

    const fullDur = Math.max(1.0, spec.duration)
    const durScale = fullDur / 6.0
    const buildGridClip = (name: string, gStart: number, gEnd: number, clipDur: number): GrowthClipDefinition => {
      const T = gEnd - gStart + 1
      const dur = Math.max(0.25, Number(clipDur.toFixed(3)))
      const times = Array.from({ length: T }, (_, j) => Number(((j / Math.max(1, T - 1)) * dur).toFixed(5)))
      // Every clip writes ALL M morph channels (0 for inactive targets) so UE5 AnimSequence switching has zero residual!
      const morphWeights: number[][] = Array.from({ length: M }, () => new Array<number>(T).fill(0))
      const stageCurve: number[] = []
      const ripeCurve: number[] = []
      const witherCurve: number[] = []
      for (let j = 0; j < T; j++) {
        const g = gStart + j
        const mIdx = gridToMorph[g]
        if (mIdx >= 0) morphWeights[mIdx][j] = 1
        const sc = evalCropTelemetryScalars(g / kps)
        stageCurve.push(Number(sc.stage.toFixed(4)))
        ripeCurve.push(Number(sc.ripeness.toFixed(4)))
        witherCurve.push(Number(sc.wither.toFixed(4)))
      }
      return {
        name,
        duration: dur,
        times,
        morphWeights,
        scalarCurves: { Stage: stageCurve, Ripeness: ripeCurve, Wither: witherCurve },
      }
    }

    const clips: GrowthClipDefinition[] = [
      buildGridClip('01_Sprout', 0 * kps, 1 * kps, FARM_STAGES[1].defaultTransitionSec * durScale),
      buildGridClip('02_Seedling', 1 * kps, 2 * kps, FARM_STAGES[2].defaultTransitionSec * durScale),
      buildGridClip('03_Flowering', 2 * kps, 3 * kps, FARM_STAGES[3].defaultTransitionSec * durScale),
      buildGridClip('04_Fruiting', 3 * kps, 4 * kps, FARM_STAGES[4].defaultTransitionSec * durScale),
      buildGridClip('05_Withered', 4 * kps, 5 * kps, FARM_STAGES[5].defaultTransitionSec * durScale),
      buildGridClip('06_FullLifecycle', 0, 5 * kps, fullDur),
    ]

    return {
      meshDeltas,
      targetNames,
      duration: fullDur,
      clipName: '06_FullLifecycle',
      clips,
    }
  }
}

export function createPlantGrowthRig(root: Object3D, options: CreateGrowthRigOptions = {}): PlantGrowthRig {
  return new PlantGrowthRig(root, options)
}

/**
 * Returns true if `root` is a 6-stage Farm Crop asset (either via `root.userData.spec.kind === 'crop'`
 * or any child mesh geometry carrying `userData.cropRigData`).
 */
export function hasCropGrowthRig(root: Object3D | null | undefined): boolean {
  if (!root) return false
  const treeSpec = root.userData?.spec as TreeSpec | undefined
  if (treeSpec?.kind === 'crop') return true
  let found = false
  root.traverse(obj => {
    if (!found && obj instanceof Mesh && obj.geometry?.userData?.cropRigData) {
      found = true
    }
  })
  return found
}

export interface LiveCropHarvestFruitState extends CropHarvestFruitInfo {
  harvested: boolean
}

function collectCropFruitMeshes(root: Object3D | null | undefined): { mesh: Mesh; info: CropHarvestFruitInfo }[] {
  if (!root) return []
  const items: { mesh: Mesh; info: CropHarvestFruitInfo }[] = []
  root.traverse(obj => {
    if (!(obj instanceof Mesh)) return
    const info = obj.geometry?.userData?.cropFruitInfo as CropHarvestFruitInfo | undefined
    if (info) items.push({ mesh: obj, info })
  })
  items.sort((a, b) => a.info.index - b.info.index)
  return items
}

function matchesFruitSelector(info: CropHarvestFruitInfo, selector: number | string): boolean {
  if (typeof selector === 'number') return info.index === Math.round(selector)
  const clean = selector.trim().toLowerCase()
  if (
    info.id.toLowerCase() === clean
    || info.boneName.toLowerCase() === clean
    || info.meshName.toLowerCase() === clean
  ) {
    return true
  }
  const asNum = Number(clean)
  if (Number.isFinite(asNum)) return info.index === Math.round(asNum)
  return false
}

/**
 * Lists all separable harvestable fruits (`Fruit_01 .. Fruit_0N`) on a Farm Crop `Object3D`,
 * including each fruit's exported child bone name, sub-mesh name, 3D stem socket pivot, bounding center,
 * Stage-4 ripeness flag, triangle count, and live harvested (`!visible`) state.
 */
export function listCropHarvestFruits(root: Object3D | null | undefined): LiveCropHarvestFruitState[] {
  return collectCropFruitMeshes(root).map(({ mesh, info }) => ({
    ...info,
    harvested: !mesh.visible,
  }))
}

/**
 * Interactive & Agent-controllable live fruit harvesting on a Farm Crop `Object3D`:
 * picks (hides), restores, toggles, or resets individual `Fruit_01 .. Fruit_0N` meshes in the 3D scene.
 */
export function updateCropHarvestFruits(
  root: Object3D | null | undefined,
  opts: {
    harvest?: (number | string)[]
    restore?: (number | string)[]
    toggle?: number | string
    harvestAll?: boolean
    resetAll?: boolean
  },
): LiveCropHarvestFruitState[] {
  const entries = collectCropFruitMeshes(root)
  if (opts.resetAll) {
    for (const e of entries) e.mesh.visible = true
  }
  if (opts.harvestAll) {
    for (const e of entries) e.mesh.visible = false
  }
  if (Array.isArray(opts.harvest)) {
    for (const sel of opts.harvest) {
      for (const e of entries) {
        if (matchesFruitSelector(e.info, sel)) e.mesh.visible = false
      }
    }
  }
  if (Array.isArray(opts.restore)) {
    for (const sel of opts.restore) {
      for (const e of entries) {
        if (matchesFruitSelector(e.info, sel)) e.mesh.visible = true
      }
    }
  }
  if (opts.toggle !== undefined) {
    for (const e of entries) {
      if (matchesFruitSelector(e.info, opts.toggle)) e.mesh.visible = !e.mesh.visible
    }
  }
  return entries.map(({ mesh, info }) => ({
    ...info,
    harvested: !mesh.visible,
  }))
}

/**
 * Canonical project-wide default `GrowthAnimSpec` for any generated plant, tree, shrub, vine,
 * underwater plant, clay plant, or farm crop:
 * - Farm Crops (`kind === 'crop'` / `hasCropGrowthRig`) -> `'farm-stages'` (`01_Sprout`..`06_FullLifecycle`)
 * - All Trees / Shrubs / Vines / Underwater / Clay / AI / Sketch plants -> `'bouncy-build'` Q-bouncy elastic growth
 */
export function defaultGrowthSpecForAsset(
  rootOrSpec?: Object3D | Pick<TreeSpec, 'kind'> | null,
): GrowthAnimSpec {
  const isCrop = rootOrSpec && 'isObject3D' in rootOrSpec
    ? hasCropGrowthRig(rootOrSpec as Object3D)
    : (rootOrSpec as Pick<TreeSpec, 'kind'> | null | undefined)?.kind === 'crop'
  return isCrop
    ? parseGrowthSpec({ preset: 'farm-stages', fromStage: 0, toStage: 5 })
    : parseGrowthSpec({ preset: 'bouncy-build' })
}
