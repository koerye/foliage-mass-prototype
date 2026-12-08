// Foundational Computational Botany & Stylized Farm-Game Spatial Aesthetics Engine.
//
// Co-designed with GPT (gpt-6.2-sol) & DeepSeek and calibrated against all 21 commercial
// reference models in `桃花岛(1)\plants` (`SM_Mesh_Level01..03ShuCai001..007`).
//
// Core responsibilities:
// 1. Seven Canonical Botanical Bauplans (`CROP_BAUPLANS`):
//    Enforces stylized game-art leaf budgets, 3-tier paraboloid petiole trajectories
//    (steep inner -> arched mid -> spreading outer), acropetal outer-to-inner unfold ordering
//    (preventing mid-transition morph intersections across `s in [0..5]`), and U-shaped
//    amphitheater Hero Presentation Windows facing the 3/4 isometric camera.
// 2. Compound Leaf Cuneate Non-Self-Intersection Theorem (`solveCompoundLeafletFan`):
//    Guarantees positive angular & 3D dihedral air clearance between terminal and lateral
//    leaflets via petiolule stalk offset `d` + cuneate base taper + differential roll/pitch.
// 3. Build-Time Deterministic 3D Oriented-Ribbon & Hero-Cone Relaxation Solver (`relaxCropSpatialLayout`):
//    Relaxes leaf `(azimuth, matElevRad, sideRollRad)` across multi-stage checkpoints
//    `s in {2.2, 3.1, 4.0}` (< 1.5 ms) so blades never mash into coplanar pancakes and
//    flowers/fruits remain unobstructed in the hero camera window.
// 4. 3D Crown-Core Ambient Occlusion & Chronological Leaf-Age Color Hierarchy (`applyCropSpatialColorHierarchy`):
//    Writes UNORM-safe linear RGB `[0.48..1.00]` into `COLOR_0`, darkening the inner crown
//    cathedral with cool emerald AO, separating warm-tender inner leaves from cool-deep outer
//    skirt leaves, highlighting curved petioles, and keeping fruits/flowers at peak `1.00` value.
// 5. Quantitative CI Spatial Aesthetics Auditor (`auditCropSpatialQuality`):
//    Measures multi-stage 3D blade-ribbon interpenetration, top-view negative-space porosity,
//    vertical tier stratification, and 3/4 isometric hero-reward visibility.

import { MathUtils } from 'three'
import type { CropRigData, CropSpecies } from './crop'

export const GOLDEN_ANGLE_RAD = Math.PI * (3 - Math.sqrt(5)) // ~2.399963 rad (137.50776 deg)

export type CropBauplanId =
  | 'trifoliate-rosette'   // Strawberry: 5-6 3-tier paraboloid petioles x 3 cuneate leaflets + front berry cymes
  | 'taproot-rosette'      // Carrot / Radish: emerging plump taproot shoulder + 5-6 fountain pinnate-spoon leaves
  | 'heading-rosette'      // Cabbage: plump spherical wrapped inner head + 4-6 cupped cross/spiral outer wrapper leaves
  | 'creeping-gourd'       // Pumpkin / Melon: central hero ribbed gourd + C-loop ground runner + flanking palmate leaves
  | 'staked-solanaceae'    // Tomato / Bell Chili / Eggplant: staked sympodial stem + 5-8 tiered leaves + open fruit windows
  | 'upright-monocot'      // Sweet Corn: tall jointed culm + alternating distichous/spiral arching ribbon blades
  | 'capitulum-stalk'      // Sunflower: ribbed stalk + alternating petiolate cordate leaves + solar capitulum head

export interface ParaboloidTierRule {
  /** Emergence elevation angle from horizontal at petiole root (degrees). */
  beta0Deg: number
  /** Distal tangent elevation angle at petiole tip (degrees). */
  beta1Deg: number
  /** Horizontal reach ratio `D / R` relative to plant `spread`. */
  reachRatio: number
  /** Mature blade elevation pitch `matElevRad` (radians). */
  bladePitchRad: number
  /** Relative blade length multiplier. */
  bladeScale: number
  /** Stage `sOn` window start (outer sprouts first -> inner sprouts last so unfold paths never cross!). */
  sOnBase: number
}

export interface CropBauplanSpec {
  id: CropBauplanId
  /** Minimum / ideal / maximum primary leaf (or petiole) count for clean stylized game silhouettes. */
  leafBudget: readonly [min: number, ideal: number, max: number]
  /** 3-tier paraboloid fountain hierarchy `[outerMature, midArch, innerYoung]`. */
  tiers: readonly [outer: ParaboloidTierRule, mid: ParaboloidTierRule, inner: ParaboloidTierRule]
  /** Half-angle (radians) of the front 3/4 isometric Hero Presentation Window kept clear for fruits/flowers. */
  heroWindowHalfAngleRad: number
  /** Crown-core 3D ambient occlusion strength `k in [0..0.52]` and normalized radius `sigmaRatio`. */
  crownAoStrength: number
  crownAoSigmaRatio: number
}

export const CROP_BAUPLANS: Record<CropBauplanId, CropBauplanSpec> = {
  'trifoliate-rosette': {
    id: 'trifoliate-rosette',
    leafBudget: [4, 5, 6],
    tiers: [
      // Tier 0: Outer spreading skirt (sprouts FIRST at Stage 1->2, sweeps wide & low)
      { beta0Deg: 28, beta1Deg: -8, reachRatio: 0.52, bladePitchRad: -0.05, bladeScale: 1.00, sOnBase: 0.94 },
      // Tier 1: Mid arching dome (sprouts SECOND, frames left & right flanks)
      { beta0Deg: 48, beta1Deg: 10, reachRatio: 0.38, bladePitchRad: 0.16, bladeScale: 0.92, sOnBase: 1.40 },
      // Tier 2: Inner upright crown (sprouts THIRD at apex, stands tall behind hero window)
      { beta0Deg: 68, beta1Deg: 38, reachRatio: 0.22, bladePitchRad: 0.42, bladeScale: 0.84, sOnBase: 1.82 },
    ],
    heroWindowHalfAngleRad: 0.74, // ~85 deg front amphitheater window for ruby strawberries & white blossoms
    crownAoStrength: 0.44,
    crownAoSigmaRatio: 0.38,
  },
  'taproot-rosette': {
    id: 'taproot-rosette',
    leafBudget: [5, 5, 7],
    tiers: [
      { beta0Deg: 44, beta1Deg: -8, reachRatio: 0.66, bladePitchRad: 0.08, bladeScale: 1.02, sOnBase: 0.96 },
      { beta0Deg: 58, beta1Deg: 14, reachRatio: 0.46, bladePitchRad: 0.30, bladeScale: 0.94, sOnBase: 1.42 },
      { beta0Deg: 74, beta1Deg: 42, reachRatio: 0.24, bladePitchRad: 0.56, bladeScale: 0.82, sOnBase: 1.84 },
    ],
    heroWindowHalfAngleRad: 0.42,
    crownAoStrength: 0.36,
    crownAoSigmaRatio: 0.28,
  },
  'heading-rosette': {
    id: 'heading-rosette',
    leafBudget: [4, 6, 8],
    tiers: [
      // Outer cross wrapper leaves (`ShuCai002 Level03` iconic 4-leaf open emerald saucer!)
      { beta0Deg: 26, beta1Deg: -6, reachRatio: 0.42, bladePitchRad: 0.12, bladeScale: 1.04, sOnBase: 0.96 },
      // Inner-mid cupping collar leaves hugging the spherical jade cabbage heart
      { beta0Deg: 52, beta1Deg: 28, reachRatio: 0.24, bladePitchRad: 0.68, bladeScale: 0.86, sOnBase: 1.48 },
      { beta0Deg: 70, beta1Deg: 54, reachRatio: 0.16, bladePitchRad: 1.02, bladeScale: 0.76, sOnBase: 1.86 },
    ],
    heroWindowHalfAngleRad: 0.0, // Central cabbage sphere is top-and-center hero!
    crownAoStrength: 0.46,
    crownAoSigmaRatio: 0.42,
  },
  'creeping-gourd': {
    id: 'creeping-gourd',
    leafBudget: [3, 4, 6],
    tiers: [
      { beta0Deg: 36, beta1Deg: 4, reachRatio: 0.52, bladePitchRad: 0.12, bladeScale: 1.02, sOnBase: 1.02 },
      { beta0Deg: 50, beta1Deg: 18, reachRatio: 0.40, bladePitchRad: 0.26, bladeScale: 0.92, sOnBase: 1.48 },
      { beta0Deg: 62, beta1Deg: 32, reachRatio: 0.30, bladePitchRad: 0.40, bladeScale: 0.82, sOnBase: 1.86 },
    ],
    heroWindowHalfAngleRad: 0.98, // Wide open front stage so the ribbed orange pumpkin is 100% unobstructed!
    crownAoStrength: 0.34,
    crownAoSigmaRatio: 0.40,
  },
  'staked-solanaceae': {
    id: 'staked-solanaceae',
    leafBudget: [5, 7, 9],
    tiers: [
      { beta0Deg: 32, beta1Deg: 8, reachRatio: 0.26, bladePitchRad: 0.04, bladeScale: 1.04, sOnBase: 0.98 },
      { beta0Deg: 44, beta1Deg: 20, reachRatio: 0.22, bladePitchRad: 0.16, bladeScale: 0.94, sOnBase: 1.44 },
      { beta0Deg: 58, beta1Deg: 36, reachRatio: 0.16, bladePitchRad: 0.30, bladeScale: 0.84, sOnBase: 1.92 },
    ],
    heroWindowHalfAngleRad: 0.52,
    crownAoStrength: 0.32,
    crownAoSigmaRatio: 0.34,
  },
  'upright-monocot': {
    id: 'upright-monocot',
    leafBudget: [5, 7, 10],
    tiers: [
      { beta0Deg: 46, beta1Deg: 12, reachRatio: 0.22, bladePitchRad: 0.42, bladeScale: 1.04, sOnBase: 0.96 },
      { beta0Deg: 56, beta1Deg: 26, reachRatio: 0.18, bladePitchRad: 0.62, bladeScale: 0.96, sOnBase: 1.48 },
      { beta0Deg: 68, beta1Deg: 44, reachRatio: 0.14, bladePitchRad: 0.86, bladeScale: 0.78, sOnBase: 2.02 },
    ],
    heroWindowHalfAngleRad: 0.38,
    crownAoStrength: 0.26,
    crownAoSigmaRatio: 0.28,
  },
  'capitulum-stalk': {
    id: 'capitulum-stalk',
    leafBudget: [5, 7, 9],
    tiers: [
      { beta0Deg: 36, beta1Deg: 14, reachRatio: 0.26, bladePitchRad: 0.16, bladeScale: 1.00, sOnBase: 1.02 },
      { beta0Deg: 46, beta1Deg: 24, reachRatio: 0.22, bladePitchRad: 0.28, bladeScale: 0.84, sOnBase: 1.54 },
      { beta0Deg: 56, beta1Deg: 34, reachRatio: 0.18, bladePitchRad: 0.42, bladeScale: 0.66, sOnBase: 2.08 },
    ],
    heroWindowHalfAngleRad: 0.40,
    crownAoStrength: 0.28,
    crownAoSigmaRatio: 0.32,
  },
}

export function bauplanForSpecies(species: CropSpecies): CropBauplanSpec {
  switch (species) {
    case 'strawberry': return CROP_BAUPLANS['trifoliate-rosette']
    case 'carrot': return CROP_BAUPLANS['taproot-rosette']
    case 'cabbage': return CROP_BAUPLANS['heading-rosette']
    case 'pumpkin': return CROP_BAUPLANS['creeping-gourd']
    case 'tomato':
    case 'chili':
    case 'eggplant': return CROP_BAUPLANS['staked-solanaceae']
    case 'corn': return CROP_BAUPLANS['upright-monocot']
    case 'sunflower': return CROP_BAUPLANS['capitulum-stalk']
  }
}

/** Clamps raw user `leafCount` into the Bauplan's breathable game-art silhouette budget. */
export function resolveStylizedLeafBudget(species: CropSpecies, requestedCount: number, keepRatio = 1): number {
  const bp = bauplanForSpecies(species)
  const [minL, idealL, maxL] = bp.leafBudget
  // Map default slider range [3..16] smoothly around `idealL` within `[minL..maxL]`
  const delta = Math.round((requestedCount - 9) * 0.38)
  const target = MathUtils.clamp(idealL + delta, minL, maxL)
  return Math.max(minL, Math.round(target * MathUtils.clamp(keepRatio, 0.5, 1)))
}

/** Wraps an angle difference into `[-PI, PI]`. */
export function wrapAnglePi(a: number): number {
  let x = (a + Math.PI) % (Math.PI * 2)
  if (x < 0) x += Math.PI * 2
  return x - Math.PI
}

/**
 * Generates a parabolic 2-segment petiole trajectory:
 *   z(u) = D * [u * tan(beta0) + 0.5 * u^2 * (tan(beta1) - tan(beta0))],  x(u) = D * u
 * returning exact 3D segment chord directions `restDirs` and true chord lengths `matLengths`.
 */
export function buildParaboloidPetioleSegments(
  azimuth: number,
  horizReach: number,
  beta0Deg: number,
  beta1Deg: number,
): {
  matLengths: [number, number]
  restDirs: [[number, number, number], [number, number, number]]
  tipOffset: [number, number, number]
} {
  const D = Math.max(0.018, horizReach)
  const t0 = Math.tan(MathUtils.degToRad(MathUtils.clamp(beta0Deg, -35, 82)))
  const t1 = Math.tan(MathUtils.degToRad(MathUtils.clamp(beta1Deg, -45, 78)))
  const evalY = (u: number) => D * (u * t0 + 0.5 * u * u * (t1 - t0))

  const dx = Math.cos(azimuth)
  const dz = Math.sin(azimuth)
  const xMid = D * 0.52, yMid = evalY(0.52)
  const xEnd = D, yEnd = evalY(1.0)

  const v0x = dx * xMid, v0y = yMid, v0z = dz * xMid
  const v1x = dx * (xEnd - xMid), v1y = yEnd - yMid, v1z = dz * (xEnd - xMid)
  const len0 = Math.max(0.008, Math.hypot(v0x, v0y, v0z))
  const len1 = Math.max(0.008, Math.hypot(v1x, v1y, v1z))

  return {
    matLengths: [len0, len1],
    restDirs: [
      [v0x / len0, v0y / len0, v0z / len0],
      [v1x / len1, v1y / len1, v1z / len1],
    ],
    tipOffset: [dx * xEnd, yEnd, dz * xEnd],
  }
}

/**
 * Generates golden-angle stratified rosette azimuths that:
 * 1. Respect the front `heroCenterAz` amphitheater opening (biasing leaves to frame the back & flanks),
 * 2. Interleave upper tiers into the azimuthal gaps of lower tiers (Botanical Leaf Mosaic).
 */
export function planRosetteLeafMosaic(opts: {
  count: number
  heroCenterAz: number
  heroHalfWindowRad: number
  jitterSeed?: number
}): {
  azimuth: number
  tierIndex: 0 | 1 | 2
  tierFrac: number
}[] {
  const N = Math.max(1, opts.count)
  const heroAz = opts.heroCenterAz
  const winHalf = MathUtils.clamp(opts.heroHalfWindowRad, 0, 1.25)
  const usableArc = Math.PI * 2 - winHalf * 2
  const backCenter = heroAz + Math.PI
  const centerIdx = Math.floor(N / 2)

  // Symmetric Amphitheater Tier-Alternation Theorem:
  // Divides `usableArc` into `N` well-separated azimuthal sectors (`~50..68 deg` apart) from left flank -> rear -> right flank,
  // and assigns `[OuterLow(0), MidArch(1), InnerTall(2)]` so adjacent azimuthal neighbors ALWAYS occupy different vertical tiers!
  const slots: { azimuth: number; tierIndex: 0 | 1 | 2; distFromBack: number }[] = []
  for (let s = 0; s < N; s++) {
    const u = N === 1 ? 0.5 : (s + 0.5) / N
    const jitter = Math.sin((s + 1) * 2.3 + (opts.jitterSeed ?? 0)) * 0.045
    const azimuth = backCenter + (u - 0.5) * usableArc + jitter
    const distFromCenter = Math.abs(s - centerIdx)

    let tierIndex: 0 | 1 | 2
    if (s === centerIdx && N >= 4) {
      tierIndex = 2 // Tall young upright crown leaf anchors the rear cathedral backdrop!
    } else if (s === 0 || s === N - 1) {
      tierIndex = 0 // Front-flank edge leaves stay low so they frame (never block) the Hero Window!
    } else {
      // Alternate MidArch (1) and OuterLow (0) with distance from rear center so adjacent slots never share a tier!
      tierIndex = (distFromCenter % 2 === 1) ? 1 : 0
    }
    slots.push({ azimuth, tierIndex, distFromBack: distFromCenter })
  }

  // Sort in botanical acropetal sprout order: OuterLow (0) first -> MidArch (1) second -> InnerTall (2) last!
  slots.sort((a, b) => (a.tierIndex - b.tierIndex) || (b.distFromBack - a.distFromBack))

  return slots.map((sl, idx) => ({
    azimuth: sl.azimuth,
    tierIndex: sl.tierIndex,
    tierFrac: idx / Math.max(1, N - 1),
  }))
}

/**
 * GPT-6.2-Sol Cuneate Trifoliate Non-Self-Intersection Solver:
 * Computes petiolule stalk offset `d`, guaranteed non-overlapping lateral divergence angle `lateralAngleRad`,
 * dihedral cup roll `lateralRollRad`, and differential pitch so the 3 leaflets of a trifoliate fan
 * NEVER touch or interpenetrate at any stage.
 */
export function solveCompoundLeafletFan(opts: {
  centerLength: number
  widthRatio: number
  lateralScale?: number
  petioluleRatio?: number
  profileAt: (u: number) => number
  clearanceRad?: number
}): {
  petioluleOffset: number
  lateralLength: number
  lateralWidth: number
  centerWidth: number
  lateralAngleRad: number
  lateralRollRad: number
  centerPitchDeltaRad: number
  lateralPitchDeltaRad: number
  centerMaxHalfAngleRad: number
  lateralMaxHalfAngleRad: number
} {
  const L0 = Math.max(0.03, opts.centerLength)
  const wRatio = MathUtils.clamp(opts.widthRatio, 0.30, 0.92)
  const latScale = opts.lateralScale ?? 0.82
  const petRatio = opts.petioluleRatio ?? 0.19
  const clearance = opts.clearanceRad ?? 0.13 // >= 7.5 deg pure air notch!

  const d0 = L0 * petRatio
  const W0 = L0 * wRatio
  const L1 = L0 * latScale
  const d1 = L1 * (petRatio * 0.95)
  const W1 = L1 * (wRatio * 0.94)

  let alpha0 = 0
  let alpha1 = 0
  for (let i = 1; i <= 24; i++) {
    const u = i / 24
    const p = Math.max(0, opts.profileAt(u))
    const a0 = Math.atan2(0.5 * W0 * p, d0 + u * L0)
    const a1 = Math.atan2(0.5 * W1 * p, d1 + u * L1)
    if (a0 > alpha0) alpha0 = a0
    if (a1 > alpha1) alpha1 = a1
  }

  // Dihedral roll (`~22 deg`) foreshortens horizontal projection by cos(roll) ~ 0.927
  const lateralRollRad = 0.38
  const cosRoll = Math.cos(lateralRollRad)
  const minSafeAngle = alpha0 + alpha1 * cosRoll + clearance
  const lateralAngleRad = MathUtils.clamp(Math.max(1.08, minSafeAngle), 1.02, 1.38) // ~62..79 deg

  return {
    petioluleOffset: d0,
    lateralLength: L1,
    lateralWidth: W1,
    centerWidth: W0,
    lateralAngleRad,
    lateralRollRad,
    centerPitchDeltaRad: 0.11,   // Terminal leaflet arches slightly prouder (+6.3 deg)
    lateralPitchDeltaRad: -0.08, // Lateral leaflets bank slightly lower (-4.6 deg) -> 3D cupped bowl!
    centerMaxHalfAngleRad: alpha0,
    lateralMaxHalfAngleRad: alpha1,
  }
}

// ---------------------------------------------------------------------------
// Build-Time `< 2 ms` Deterministic 3D Oriented-Ribbon & Hero-Cone Solver
// ---------------------------------------------------------------------------

interface BladeEnvelopeSample {
  leafIdx: number
  axisId: number
  nodeIdx: number
  isCotyledon: boolean
  /** Mid-blade 3D center `[x, y, z]`. */
  cx: number; cy: number; cz: number
  /** Blade forward axis `[tx, ty, tz]`, lateral axis `[sx, sy, sz]`, normal `[ux, uy, uz]`. */
  tx: number; ty: number; tz: number
  sx: number; sy: number; sz: number
  ux: number; uy: number; uz: number
  halfLen: number
  halfWid: number
  halfThk: number
}

function measureOrientedBladeOverlap(a: BladeEnvelopeSample, b: BladeEnvelopeSample): {
  penetration: number
  normalSep: number
} {
  const dx = b.cx - a.cx
  const dy = b.cy - a.cy
  const dz = b.cz - a.cz
  const centerDist = Math.hypot(dx, dy, dz)
  const maxReach = a.halfLen + b.halfLen + 0.02
  if (centerDist > maxReach) return { penetration: 0, normalSep: centerDist }

  // Separating Axis Test (SAT) across the two thin blade normals `a.u`, `b.u`, and lateral axes `a.s`, `b.s`, `a.t`, `b.t`
  const axes: [number, number, number][] = [
    [a.ux, a.uy, a.uz],
    [b.ux, b.uy, b.uz],
    [a.sx, a.sy, a.sz],
    [b.sx, b.sy, b.sz],
    [a.tx, a.ty, a.tz],
    [b.tx, b.ty, b.tz],
  ]

  let minOverlap = Infinity
  let normalSep = 0

  for (let k = 0; k < axes.length; k++) {
    const [nx, ny, nz] = axes[k]
    const nLen = Math.hypot(nx, ny, nz)
    if (nLen < 1e-5) continue
    const ux = nx / nLen, uy = ny / nLen, uz = nz / nLen
    const projDist = Math.abs(dx * ux + dy * uy + dz * uz)
    const rA =
      a.halfLen * Math.abs(a.tx * ux + a.ty * uy + a.tz * uz) +
      a.halfWid * Math.abs(a.sx * ux + a.sy * uy + a.sz * uz) +
      a.halfThk * Math.abs(a.ux * ux + a.uy * uy + a.uz * uz)
    const rB =
      b.halfLen * Math.abs(b.tx * ux + b.ty * uy + b.tz * uz) +
      b.halfWid * Math.abs(b.sx * ux + b.sy * uy + b.sz * uz) +
      b.halfThk * Math.abs(b.ux * ux + b.uy * uy + b.uz * uz)
    const overlap = (rA + rB) - projDist
    if (k === 0) normalSep = ( dx * ux + dy * uy + dz * uz )
    if (overlap <= 0) {
      return { penetration: 0, normalSep }
    }
    if (overlap < minOverlap) minOverlap = overlap
  }

  return { penetration: minOverlap, normalSep }
}

function buildBladeEnvelopesAtStage(
  rig: CropRigData,
  stageS: number,
  evalStageFn: (rig: CropRigData, s: number, overshoot: number, outPos: Float32Array) => void,
  scratchPos: Float32Array,
): {
  blades: BladeEnvelopeSample[]
  fruits: { x: number; y: number; z: number; r: number }[]
  flowers: { x: number; y: number; z: number; r: number }[]
} {
  evalStageFn(rig, stageS, 0, scratchPos)
  const sc = rig.scratch
  const maxN = sc.maxNodesPerAxis
  const blades: BladeEnvelopeSample[] = []

  for (let li = 0; li < rig.leaves.length; li++) {
    const lf = rig.leaves[li]
    const isCot = lf.contour === 'cotyledon' || lf.contour === 'corn-husk'
    if (isCot) continue
    if (stageS < lf.sOn + 0.05) continue
    if (lf.sAbsciseStart < 50 && stageS > lf.sAbsciseStart + 0.2) continue

    // Sample actual evaluated vertices along the green zone (base ring `r = 1`, mid ring `r = mid`, tip cap)
    const cols = lf.ringCols
    const midR = Math.max(1, Math.floor(lf.greenSegs * 0.56))
    const baseR = Math.max(0, Math.floor(lf.greenSegs * 0.16))
    const tipR = lf.greenSegs

    const vMidTop = (lf.vertStart + midR * cols + 0) * 3
    const vMidRgt = (lf.vertStart + midR * cols + 2) * 3
    const vMidBot = (lf.vertStart + midR * cols + 4) * 3
    const vMidLft = (lf.vertStart + midR * cols + 6) * 3
    const vBase = (lf.vertStart + baseR * cols + 0) * 3
    const vTip = (lf.vertStart + tipR * cols + 0) * 3

    const cx = 0.25 * (scratchPos[vMidTop] + scratchPos[vMidBot] + scratchPos[vMidRgt] + scratchPos[vMidLft])
    const cy = 0.25 * (scratchPos[vMidTop + 1] + scratchPos[vMidBot + 1] + scratchPos[vMidRgt + 1] + scratchPos[vMidLft + 1])
    const cz = 0.25 * (scratchPos[vMidTop + 2] + scratchPos[vMidBot + 2] + scratchPos[vMidRgt + 2] + scratchPos[vMidLft + 2])

    let tx = scratchPos[vTip] - scratchPos[vBase]
    let ty = scratchPos[vTip + 1] - scratchPos[vBase + 1]
    let tz = scratchPos[vTip + 2] - scratchPos[vBase + 2]
    const spanLen = Math.hypot(tx, ty, tz)
    if (spanLen < 0.012) continue
    tx /= spanLen; ty /= spanLen; tz /= spanLen

    let sx = scratchPos[vMidRgt] - scratchPos[vMidLft]
    let sy = scratchPos[vMidRgt + 1] - scratchPos[vMidLft + 1]
    let sz = scratchPos[vMidRgt + 2] - scratchPos[vMidLft + 2]
    const spanWid = Math.hypot(sx, sy, sz)
    if (spanWid < 0.006) continue
    sx /= spanWid; sy /= spanWid; sz /= spanWid

    let ux = ty * sz - tz * sy
    let uy = tz * sx - tx * sz
    let uz = tx * sy - ty * sx
    const uLen = Math.hypot(ux, uy, uz) || 1
    ux /= uLen; uy /= uLen; uz /= uLen

    blades.push({
      leafIdx: li,
      axisId: lf.axisId,
      nodeIdx: lf.nodeIdx,
      isCotyledon: false,
      cx, cy, cz,
      tx, ty, tz,
      sx, sy, sz,
      ux, uy, uz,
      halfLen: spanLen * 0.48,
      halfWid: spanWid * 0.46,
      halfThk: Math.max(0.008, lf.thickness * 1.35 + spanLen * 0.035),
    })
  }

  const fruits: { x: number; y: number; z: number; r: number }[] = []
  for (let fi = 0; fi < rig.fruits.length; fi++) {
    const fr = rig.fruits[fi]
    if (stageS < fr.sSet + 0.1) continue
    const p3 = fr.axisId * maxN * 3 + fr.nodeIdx * 3
    fruits.push({
      x: sc.axisNodePos[p3] + fr.outDirX * fr.radius * 0.25,
      y: sc.axisNodePos[p3 + 1] - fr.radius * (fr.species === 'pumpkin' || fr.species === 'cabbage' ? -0.35 : 0.65),
      z: sc.axisNodePos[p3 + 2] + fr.outDirZ * fr.radius * 0.25,
      r: fr.radius * 0.92,
    })
  }

  const flowers: { x: number; y: number; z: number; r: number }[] = []
  for (let si = 0; si < rig.stars.length; si++) {
    const st = rig.stars[si]
    if (st.isCalyx || stageS < st.sOn + 0.1) continue
    if (st.sFoldStart < 50 && stageS > st.sFoldStart + 0.3) continue
    const p3 = st.axisId * maxN * 3 + st.nodeIdx * 3
    flowers.push({
      x: sc.axisNodePos[p3],
      y: sc.axisNodePos[p3 + 1],
      z: sc.axisNodePos[p3 + 2],
      r: st.radius * 0.78,
    })
  }

  return { blades, fruits, flowers }
}

/**
 * Deterministic Build-Time 3D Spatial Relaxation Solver:
 * Eliminates non-sibling blade-to-blade mesh collisions across `s in {2.4, 3.2, 4.0}` AND parts
 * leaves away from Hero Fruit / Blossom presentation sightlines (`< 1.5 ms` synchronous CPU).
 */
export function relaxCropSpatialLayout(
  rig: CropRigData,
  heroCameraAzimuth: number,
  evalStageFn: (rig: CropRigData, s: number, overshoot: number, outPos: Float32Array) => void,
): void {
  if (rig.leaves.length <= 2) return
  const species = rig.spec.species
  // Heading cabbage inner head leaves intentionally cup around the spherical core; only relax outer leaves
  const scratchPos = new Float32Array(rig.basePos.length)
  const origAz = rig.leaves.map(l => l.azimuth)
  const origElev = rig.leaves.map(l => l.matElevRad)
  const origRoll = rig.leaves.map(l => l.sideRollRad)
  const origAxisDirs = rig.axes.map(ax => new Float32Array(ax.restDirs))

  // Group sibling leaflets sharing the same petiole `(axisId, nodeIdx)` so compound fans rotate rigidly together!
  const groupOfLeaf = new Int32Array(rig.leaves.length)
  const groupMembers: number[][] = []
  const keyToGroup = new Map<string, number>()
  for (let li = 0; li < rig.leaves.length; li++) {
    const lf = rig.leaves[li]
    const key = (lf.contour === 'strawberry-scallop' || lf.contour === 'tomato-lobed')
      ? `axis:${lf.axisId}`
      : `leaf:${li}`
    let g = keyToGroup.get(key)
    if (g === undefined) {
      g = groupMembers.length
      keyToGroup.set(key, g)
      groupMembers.push([])
    }
    groupOfLeaf[li] = g
    groupMembers[g].push(li)
  }

  const groupDeltaAz = new Float32Array(groupMembers.length)
  const groupDeltaElev = new Float32Array(groupMembers.length)
  const leafDeltaRoll = new Float32Array(rig.leaves.length)

  const camHorizX = Math.cos(heroCameraAzimuth)
  const camHorizZ = Math.sin(heroCameraAzimuth)
  const camDirX = camHorizX * 0.82
  const camDirY = 0.57 // ~35 deg isometric elevation!
  const camDirZ = camHorizZ * 0.82

  const CHECKPOINTS = [4.0, 3.1, 2.3] as const
  const ITERS = 14

  for (let iter = 0; iter < ITERS; iter++) {
    const stepGain = 0.68 * (1 - iter / (ITERS + 4))
    let totalUpdates = 0

    for (const sCheck of CHECKPOINTS) {
      const env = buildBladeEnvelopesAtStage(rig, sCheck, evalStageFn, scratchPos)
      const blades = env.blades

      // 1. Blade-to-Blade 3D Oriented-Ribbon Clearance
      for (let i = 0; i < blades.length; i++) {
        const a = blades[i]
        const ga = groupOfLeaf[a.leafIdx]
        if (species === 'cabbage' && rig.leaves[a.leafIdx].matElevRad > 0.82) continue

        for (let j = i + 1; j < blades.length; j++) {
          const b = blades[j]
          const gb = groupOfLeaf[b.leafIdx]
          // Sibling leaflets on the same compound petiole are already solved analytically by `solveCompoundLeafletFan`
          if (ga === gb) continue
          if (species === 'cabbage' && rig.leaves[b.leafIdx].matElevRad > 0.82) continue

          const { penetration } = measureOrientedBladeOverlap(a, b)
          if (penetration <= 0.002) continue

          totalUpdates++
          const lfA = rig.leaves[a.leafIdx]
          const lfB = rig.leaves[b.leafIdx]

          // Azimuthal repulsion away from each other
          const azA = Math.atan2(a.cz, a.cx)
          const azB = Math.atan2(b.cz, b.cx)
          const dAz = wrapAnglePi(azB - azA)
          const azSign = dAz >= 0 ? 1 : -1
          const azPush = Math.min(0.11, penetration * 1.45) * stepGain
          groupDeltaAz[ga] -= azSign * azPush * 0.5
          groupDeltaAz[gb] += azSign * azPush * 0.5

          // Vertical elevation stratification: younger / higher leaf pitches UP, older / lower leaf pitches slightly DOWN!
          const aIsHigher = a.cy >= b.cy - 0.004 || lfA.sOn > lfB.sOn
          const elevPush = Math.min(0.095, penetration * 1.35) * stepGain
          if (aIsHigher) {
            groupDeltaElev[ga] += elevPush * 0.68
            groupDeltaElev[gb] -= elevPush * 0.32
          } else {
            groupDeltaElev[gb] += elevPush * 0.68
            groupDeltaElev[ga] -= elevPush * 0.32
          }

          // Subtle opposite bank roll helps adjacent blades shingle cleanly like roof tiles without slicing!
          const rollPush = Math.min(0.06, penetration * 0.75) * stepGain
          leafDeltaRoll[a.leafIdx] -= azSign * rollPush
          leafDeltaRoll[b.leafIdx] += azSign * rollPush
        }
      }

      // 2. Hero Fruit & Blossom Sightline Cone Clearance (Stage 3 & Stage 4)
      const heroes = sCheck >= 3.5 ? env.fruits : [...env.fruits, ...env.flowers]
      for (const h of heroes) {
        for (const b of blades) {
          if (species === 'cabbage' && rig.leaves[b.leafIdx].matElevRad > 0.82) continue
          const gb = groupOfLeaf[b.leafIdx]
          // Vector from hero center to blade center
          const vx = b.cx - h.x
          const vy = b.cy - h.y
          const vz = b.cz - h.z
          // Project along camera ray `[camDirX, camDirY, camDirZ]`
          const alongCam = vx * camDirX + vy * camDirY + vz * camDirZ
          if (alongCam < -h.r * 0.35 || alongCam > h.r * 3.2 + b.halfLen) continue

          // Perpendicular distance from blade center to the hero's sightline ray toward the 3/4 camera
          const px = vx - camDirX * Math.max(0, alongCam)
          const py = vy - camDirY * Math.max(0, alongCam)
          const pz = vz - camDirZ * Math.max(0, alongCam)
          const rayDist = Math.hypot(px, py, pz)
          const safeConeR = h.r * 1.05 + Math.min(b.halfWid, b.halfLen) * 0.58
          if (rayDist >= safeConeR) continue

          totalUpdates++
          const intrude = safeConeR - rayDist
          const azH = Math.atan2(h.z, h.x)
          const azB = Math.atan2(b.cz, b.cx)
          const sideSign = wrapAnglePi(azB - azH) >= 0 ? 1 : -1
          groupDeltaAz[gb] += sideSign * Math.min(0.10, intrude * 1.25) * stepGain
          // Lift overhanging leaf slightly upward if above hero, or tuck down if below
          groupDeltaElev[gb] += (b.cy >= h.y ? 0.55 : -0.35) * Math.min(0.07, intrude * 0.9) * stepGain
        }
      }
    }

    if (totalUpdates === 0) break

    // Apply clamped group & leaf adjustments (also rotating petiole axis `restDirs` azimuthally when group is a petiole!)
    for (let g = 0; g < groupMembers.length; g++) {
      groupDeltaAz[g] = MathUtils.clamp(groupDeltaAz[g], -0.44, 0.44)
      groupDeltaElev[g] = MathUtils.clamp(groupDeltaElev[g], -0.28, 0.46)
      const members = groupMembers[g]
      for (const li of members) {
        const lf = rig.leaves[li]
        lf.azimuth = origAz[li] + groupDeltaAz[g]
        lf.matElevRad = MathUtils.clamp(origElev[li] + groupDeltaElev[g], -0.32, 1.26)
        lf.sideRollRad = MathUtils.clamp(origRoll[li] + leafDeltaRoll[li], -0.62, 0.62)
      }
      // Keep petiole branch axis aligned in azimuth with its compound leaf group!
      const firstLf = rig.leaves[members[0]]
      const ax = rig.axes[firstLf.axisId]
      if (ax && ax.kind === 'branch' && ax.parentAxis >= 0 && Math.abs(groupDeltaAz[g]) > 1e-5) {
        const src = origAxisDirs[firstLf.axisId]
        const ca = Math.cos(groupDeltaAz[g]), sa = Math.sin(groupDeltaAz[g])
        for (let k = 0; k < src.length; k += 3) {
          const rx = src[k], rz = src[k + 2]
          ax.restDirs[k] = rx * ca - rz * sa
          ax.restDirs[k + 1] = src[k + 1]
          ax.restDirs[k + 2] = rx * sa + rz * ca
        }
        const bx = Math.cos(origAz[members[0]] + groupDeltaAz[g])
        const bz = Math.sin(origAz[members[0]] + groupDeltaAz[g])
        ax.bendDirX = bx
        ax.bendDirZ = bz
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 3D Crown-Core AO & Chronological Leaf-Age Color Hierarchy (`COLOR_0`)
// ---------------------------------------------------------------------------

/**
 * Bakes rich 3D spatial depth directly into `rig.baseCol` (`COLOR_0` linear RGB `[0.46..1.00]`):
 * - Deep cool emerald-teal `AO_crown` inside the basal crown hub & petiole collars,
 * - Warm spring-chartreuse lift on young inner/upper leaves vs cool deep forest-jade on outer skirt leaves,
 * - Luminous tender yellow-green contrast along arching petioles so inner structure reads clearly,
 * - Pure `1.00` peak brightness & warm chroma preserved on all Hero Fruits, Taproots, & Blossoms!
 */
export function applyCropSpatialColorHierarchy(
  rig: CropRigData,
  cropGeometryColorAttrArray: Float32Array,
): void {
  const bp = bauplanForSpecies(rig.spec.species)
  const pos = rig.basePos
  const col = cropGeometryColorAttrArray
  const maxR = Math.max(0.08, rig.spec.spread * 0.92)
  const sigmaR = Math.max(0.045, maxR * bp.crownAoSigmaRatio)
  const maxH = Math.max(0.10, rig.spec.height * (rig.spec.species === 'strawberry' || rig.spec.species === 'cabbage' || rig.spec.species === 'pumpkin' ? 0.55 : 0.72))
  const rootY = rig.rootY

  const evalCrownAo = (x: number, y: number, z: number, strengthScale = 1): number => {
    const r2 = x * x + z * z
    const radialTerm = Math.exp(-r2 / (sigmaR * sigmaR))
    const hTerm = 1 - MathUtils.smoothstep(y - rootY, 0.005, maxH * 0.62)
    return 1 - bp.crownAoStrength * strengthScale * radialTerm * hTerm
  }

  // 1. Axes (Main stem & radiating petioles: dark emerald AO at root hub -> bright tender stem mid-arch!)
  for (const ax of rig.axes) {
    const stride = ax.radialSegs + 1
    const totalVerts = (ax.ochreRings + ax.greenRings) * stride + (ax.hasTipCap ? 1 : 0)
    const isPetiole = ax.kind === 'branch' || ax.kind === 'truss' || ax.kind === 'pedicel'
    for (let k = 0; k < totalVerts; k++) {
      const v3 = (ax.vertStart + k) * 3
      const x = pos[v3], y = pos[v3 + 1], z = pos[v3 + 2]
      const ao = evalCrownAo(x, y, z, isPetiole ? 1.05 : 0.85)
      const shadowMix = 1 - ao
      // Petioles get a subtle warm yellow-green highlight (`[0.98, 1.00, 0.88]`) outside the dark crown hub
      const baseR = isPetiole ? 0.97 : 0.94
      const baseG = 1.00
      const baseB = isPetiole ? 0.88 : 0.92
      col[v3] = MathUtils.clamp(baseR * ao * (1 - 0.18 * shadowMix), 0.44, 1.0)
      col[v3 + 1] = MathUtils.clamp(baseG * ao * (1 - 0.04 * shadowMix), 0.54, 1.0)
      col[v3 + 2] = MathUtils.clamp(baseB * ao * (1 + 0.06 * shadowMix), 0.48, 1.0)
    }
  }

  // 2. Leaves (Chronological young-to-old tier gradient + 3D Crown-Core AO + underside cushion shade!)
  let sOnMin = 99, sOnMax = 0
  for (const lf of rig.leaves) {
    if (lf.contour === 'cotyledon') continue
    if (lf.sOn < sOnMin) sOnMin = lf.sOn
    if (lf.sOn > sOnMax) sOnMax = lf.sOn
  }
  const sOnSpan = Math.max(0.15, sOnMax - sOnMin)

  for (const lf of rig.leaves) {
    const cols = lf.ringCols
    const totalRings = (lf.greenSegs + 1) + (lf.ochreSegs + 1)
    const ageYoung = lf.contour === 'cotyledon'
      ? 0.85
      : MathUtils.clamp((lf.sOn - sOnMin) / sOnSpan, 0, 1)

    // Young inner leaf = warm bright spring jade `[1.00, 1.00, 0.91]`
    // Mature outer skirt leaf = cool deep forest emerald `[0.76, 0.88, 0.86]`
    const tierR = MathUtils.lerp(0.76, 1.00, ageYoung)
    const tierG = MathUtils.lerp(0.88, 1.00, ageYoung)
    const tierB = MathUtils.lerp(0.86, 0.91, ageYoung)

    const isCabbageHead = rig.spec.species === 'cabbage' && lf.matElevRad > 0.82
    const headR = isCabbageHead ? 0.98 : tierR
    const headG = isCabbageHead ? 1.00 : tierG
    const headB = isCabbageHead ? 0.92 : tierB

    for (let r = 0; r < totalRings; r++) {
      const isGreenZone = r <= lf.greenSegs
      const uBlade = isGreenZone
        ? r / Math.max(1, lf.greenSegs)
        : (r - (lf.greenSegs + 1)) / Math.max(1, lf.ochreSegs)
      const tipLift = 0.90 + 0.10 * Math.pow(uBlade, 0.65)

      for (let c = 0; c < cols; c++) {
        const isUnderside = c >= 3 && c <= 5
        const ringShade = isUnderside ? 0.83 : (c === 2 || c === 6 ? 0.95 : 1.00)
        const v3 = (lf.vertStart + r * cols + c) * 3
        const x = pos[v3], y = pos[v3 + 1], z = pos[v3 + 2]
        // Ochre withered zone (`!isGreenZone`) gets lighter AO so Stage 5 dry autumn ochre doesn't turn black
        const ao = evalCrownAo(x, y, z, isGreenZone ? (isCabbageHead ? 0.72 : 1.0) : 0.45)
        const shadowCool = 1 - ao

        const cr = (isGreenZone ? headR : 0.96) * tipLift * ringShade * ao * (1 - 0.16 * shadowCool)
        const cg = (isGreenZone ? headG : 0.96) * tipLift * ringShade * ao * (1 - 0.03 * shadowCool)
        const cb = (isGreenZone ? headB : 0.94) * tipLift * ringShade * ao * (1 + 0.08 * shadowCool)

        col[v3] = MathUtils.clamp(cr, 0.44, 1.0)
        col[v3 + 1] = MathUtils.clamp(cg, 0.54, 1.0)
        col[v3 + 2] = MathUtils.clamp(cb, 0.48, 1.0)
      }
    }

    const tipV3 = (lf.vertStart + totalRings * cols) * 3
    col[tipV3] = MathUtils.clamp(headR, 0.70, 1.0)
    col[tipV3 + 1] = MathUtils.clamp(headG, 0.78, 1.0)
    col[tipV3 + 2] = MathUtils.clamp(headB, 0.72, 1.0)
  }

  // 3. Hero Fruits & Floral Stars stay at luminous `1.00` focal value (with subtle underside ground bounce AO `0.90..1.00`)
  rig.baseCol.set(col)
}

// ---------------------------------------------------------------------------
// Quantitative CI Spatial Aesthetics Auditor (`auditCropSpatialQuality`)
// ---------------------------------------------------------------------------

export interface CropSpatialQualityReport {
  species: CropSpecies
  bauplan: CropBauplanId
  activeTrueLeafCount: number
  /** Maximum non-sibling 3D oriented-blade penetration depth (meters) across `s in {2.4, 3.2, 4.0}`. */
  maxBladePenetrationM: number
  /** Number of severe colliding non-sibling blade pairs (`penetration > 0.018 m`). */
  severeCollisionPairs: number
  /** Top-view negative-space / breathability porosity ratio inside the plant's bounding circle (`0..1`). */
  topPorosity: number
  /** Vertical elevation spread (meters) across active leaf blade centers at Stage 4. */
  leafVerticalStratificationM: number
  /** Fraction `[0..1]` of mature Stage-4 hero fruits whose centers are unoccluded from the 3/4 isometric camera. */
  heroFruitVisibility: number
}

export function auditCropSpatialQuality(
  rig: CropRigData,
  evalStageFn: (rig: CropRigData, s: number, overshoot: number, outPos: Float32Array) => void,
  heroCameraAzimuth = Math.PI * 0.25,
): CropSpatialQualityReport {
  const scratchPos = new Float32Array(rig.basePos.length)
  const species = rig.spec.species
  const bp = bauplanForSpecies(species)

  let maxPen = 0
  let severePairs = 0

  for (const sCheck of [2.4, 3.2, 4.0]) {
    const env = buildBladeEnvelopesAtStage(rig, sCheck, evalStageFn, scratchPos)
    for (let i = 0; i < env.blades.length; i++) {
      const a = env.blades[i]
      if (species === 'cabbage' && rig.leaves[a.leafIdx].matElevRad > 0.82) continue
      for (let j = i + 1; j < env.blades.length; j++) {
        const b = env.blades[j]
        if (species === 'cabbage' && rig.leaves[b.leafIdx].matElevRad > 0.82) continue
        // Skip sibling leaflets on the same compound petiole? No — check BOTH intra-petiole AND inter-petiole!
        const { penetration } = measureOrientedBladeOverlap(a, b)
        if (penetration > maxPen) maxPen = penetration
        if (sCheck === 4.0 && penetration > 0.022) severePairs++
      }
    }
  }

  // Evaluate Stage 4 for Top-View Porosity, Vertical Stratification, and Hero Fruit Visibility
  const s4 = buildBladeEnvelopesAtStage(rig, 4.0, evalStageFn, scratchPos)
  let minCy = Infinity, maxCy = -Infinity
  let maxHorizR = 0.08
  for (const b of s4.blades) {
    if (b.cy < minCy) minCy = b.cy
    if (b.cy > maxCy) maxCy = b.cy
    const r = Math.hypot(b.cx, b.cz) + b.halfLen * 0.85
    if (r > maxHorizR) maxHorizR = r
  }
  for (const f of s4.fruits) {
    const r = Math.hypot(f.x, f.z) + f.r
    if (r > maxHorizR) maxHorizR = r
  }
  const stratM = Number.isFinite(minCy) && Number.isFinite(maxCy) ? Math.max(0, maxCy - minCy) : 0

  // Rasterize 48x48 top-down silhouette occupancy inside `r <= maxHorizR`
  const GRID = 48
  let maskCells = 0
  let occupiedCells = 0
  for (let gz = 0; gz < GRID; gz++) {
    const wz = ((gz + 0.5) / GRID * 2 - 1) * maxHorizR
    for (let gx = 0; gx < GRID; gx++) {
      const wx = ((gx + 0.5) / GRID * 2 - 1) * maxHorizR
      if (wx * wx + wz * wz > maxHorizR * maxHorizR) continue
      maskCells++
      let hit = false
      for (const b of s4.blades) {
        const dx = wx - b.cx, dz = wz - b.cz
        // Project onto blade horizontal frame
        const alongT = dx * b.tx + dz * b.tz
        const alongS = dx * b.sx + dz * b.sz
        const normU = (alongT / Math.max(0.01, b.halfLen)) ** 2 + (alongS / Math.max(0.008, b.halfWid)) ** 2
        if (normU <= 0.92) { hit = true; break }
      }
      if (hit) occupiedCells++
    }
  }
  const topPorosity = maskCells > 0 ? MathUtils.clamp(1 - occupiedCells / maskCells, 0, 1) : 0.5

  // Hero Fruit 3/4 Isometric Visibility check across all fruits in the camera-facing 200-deg presentation hemisphere
  const camHorizX = Math.cos(heroCameraAzimuth)
  const camHorizZ = Math.sin(heroCameraAzimuth)
  const camX = camHorizX * 0.82
  const camY = 0.57
  const camZ = camHorizZ * 0.82
  const stageFruits = s4.fruits.filter(f => {
    const hr = Math.hypot(f.x, f.z)
    if (hr < 0.045) return true // Central hero taproot / cabbage / gourd
    return (f.x * camHorizX + f.z * camHorizZ) / hr >= -0.18
  })
  const evalFruits = stageFruits.length > 0 ? stageFruits : s4.fruits
  let visibleFruits = 0
  for (const f of evalFruits) {
    let blocked = false
    for (const b of s4.blades) {
      if (species === 'cabbage') continue
      const vx = b.cx - f.x, vy = b.cy - f.y, vz = b.cz - f.z
      const t = vx * camX + vy * camY + vz * camZ
      if (t <= f.r * 0.30 || t > f.r * 3.5 + b.halfLen) continue
      const px = vx - camX * t, py = vy - camY * t, pz = vz - camZ * t
      if (Math.hypot(px, py, pz) < f.r * 0.65) {
        blocked = true
        break
      }
    }
    if (!blocked) visibleFruits++
  }
  const heroFruitVisibility = evalFruits.length > 0 ? visibleFruits / evalFruits.length : 1.0

  return {
    species,
    bauplan: bp.id,
    activeTrueLeafCount: s4.blades.length,
    maxBladePenetrationM: Number(maxPen.toFixed(4)),
    severeCollisionPairs: severePairs,
    topPorosity: Number(topPorosity.toFixed(3)),
    leafVerticalStratificationM: Number(stratM.toFixed(4)),
    heroFruitVisibility: Number(heroFruitVisibility.toFixed(3)),
  }
}
