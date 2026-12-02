import { Vector3 } from 'three'
import { clamp, clamp01, lerp, mulberry32 } from './geometry-kit'
import { type ClayAssetSpec } from './spec'

// ============================================================================
// Shared Botanical Tree Skeleton Types (V3 Tripo-Calibrated Smooth-Union Era)
// ============================================================================

export type BroadleafSkeletonMode = 'oak' | 'spreading' | 'linden' | 'birch' | 'autumn'

export interface SkeletonBranch {
  id: string
  /** 1 = primary scaffold bough off trunk, 2 = secondary sub-branch off primary */
  level: 1 | 2
  /** 'trunk' for primary boughs, or parent primary branch id for secondary sub-branches */
  parentId: string
  /** Normalized attachment height/length [0..1] along parent centerline */
  attachT: number
  /** Horizontal heading angle in radians */
  azimuth: number
  /** Smooth Catmull-Rom control spine from exact parent centerline to branch terminal */
  points: Vector3[]
  /** Nominal radius right past crotch collar */
  startRadius: number
  /** Radius at terminal tip (tucked into canopy underside) */
  endRadius: number
  /** Approximate arc length in meters */
  length: number
}

export interface CrownPadAnchor {
  id: string
  /** Hull group ID: anchors sharing a hullGroupId fuse into ONE smooth-union SDF clay hull! */
  hullGroupId: string
  /** Exact skeleton branch id supporting this crown lobe */
  branchId: string
  /** 3D center of ellipsoidal crown lobe */
  center: Vector3
  /** Horizontal base radius */
  radius: number
  /** Vertical aspect ry / radius */
  flatness: number
  /** Subtle horizontal oval ratio Z/X */
  aspectZ: number
  /** Underside flattening [0..0.5] for lobes resting snugly over branches */
  flattenBottom: number
  /** Yaw rotation around +Y */
  yaw: number
  /** Graceful pitch/roll tilt [tiltX, tiltZ] */
  tilt: [number, number]
  /** Broad organic macro-lobe count */
  lobeCount: number
  /** Structural canopy tier role */
  tierRole: 'crown' | 'upper' | 'mid' | 'lower'
  /** Primary cluster hero vs fused shoulder lobe */
  isClusterPrimary: boolean
}

export interface BroadleafSkeleton {
  mode: BroadleafSkeletonMode
  trunkHeight: number
  trunkBaseRadius: number
  trunkTopRadius: number
  lean: [number, number]
  midCurve: [number, number]
  /** Evaluates exact trunk centerline position at normalized height t in [0..1] */
  sampleTrunkCenter: (t: number) => Vector3
  /** Evaluates exact nominal trunk body radius at normalized height t in [0..1] */
  sampleTrunkRadius: (t: number) => number
  /** Ordered hierarchical branches (level 1 primary scaffolds, then level 2 secondary forks) */
  branches: SkeletonBranch[]
  /** Fused smooth-union crown lobe anchors grouped by `hullGroupId` */
  crownAnchors: CrownPadAnchor[]
  /** Approximate geometric center of the foliage canopy */
  canopyCenter: Vector3
  /** Tracked edit metadata for 3D Viewport Editor & MCP introspection */
  editedBranchIds?: Set<string>
  editedLobeIds?: Set<string>
  newLobeIds?: Set<string>
}

export interface ConiferBough {
  id: string
  whorlIndex: number
  boughIndex: number
  azimuth: number
  /** 3D curved steeply draped conifer bough spine from collar outward to drooping finger tip */
  points: Vector3[]
  length: number
  /** Horizontal width of bough finger */
  width: number
  /** Volumetric clay thickness */
  thickness: number
  /** Steep conifer drape angle in radians (~44°) */
  slopeAngle: number
  /** Subtle tip sweep */
  tipLift: number
}

export interface ConiferWhorl {
  index: number
  /** Normalized tier progression [0 = bottom .. 1 = uppermost apex tier] */
  u: number
  /** True for the topmost tier that flows seamlessly into the slender conifer apex peak */
  isApex: boolean
  /** Upper collar attachment height (tucked inside upper tier, or apexTipY when isApex) */
  yCollar: number
  /** Nominal outer rim elevation before finger droop */
  y: number
  /** Outer finger-tip horizontal reach */
  radius: number
  /** Inner pinched valley radius between elongated finger-tips */
  valleyRadius: number
  /** Upper collar radius tucked inside tier above */
  collarRadius: number
  /** Vertical finger-tip droop relative to valleys */
  droopDrop: number
  /** Thick closed clay rim cushion radius at lobe peaks */
  rimThickPeak: number
  /** Azimuthal stagger phase in radians */
  phase: number
  /** Radiating draped conifer finger boughs in this whorl */
  boughs: ConiferBough[]
}

export interface ConiferSkeleton {
  trunkHeight: number
  trunkBaseRadius: number
  trunkTopRadius: number
  exposedTrunkHeight: number
  totalHeight: number
  baseRadius: number
  lean: [number, number]
  midCurve: [number, number]
  sampleTrunkCenter: (t: number) => Vector3
  sampleTrunkRadius: (t: number) => number
  /** Vertical draped scalloped whorl tiers from bottom (0) to seamless apex tier (tiers - 1) */
  whorls: ConiferWhorl[]
  apexBaseY: number
  apexTipY: number
  apexBaseRadius: number
}

// ============================================================================
// Spline & Trunk Curve Evaluation Helpers
// ============================================================================

function evalTrunkCenterAt(
  t: number,
  height: number,
  leanX: number,
  leanZ: number,
  midX: number,
  midZ: number,
): Vector3 {
  const ct = clamp01(t)
  const s = Math.sin(ct * Math.PI)
  return new Vector3(
    leanX * ct * ct + midX * s,
    ct * height,
    leanZ * ct * ct + midZ * s,
  )
}

function evalTrunkRadiusAt(t: number, bottomRadius: number, topRadius: number): number {
  const ct = clamp01(t)
  const waist = Math.sin(ct * Math.PI) * -0.055 * bottomRadius
  return Math.max(0.02, lerp(bottomRadius, topRadius, Math.pow(ct, 0.85)) + waist)
}

function sampleCatmullRom(points: readonly Vector3[], t: number): Vector3 {
  if (points.length === 0) return new Vector3()
  if (points.length === 1) return points[0].clone()
  const u = clamp01(t) * (points.length - 1)
  const i1 = Math.min(points.length - 2, Math.floor(u))
  const f = u - i1
  const p0 = points[Math.max(0, i1 - 1)]
  const p1 = points[i1]
  const p2 = points[i1 + 1]
  const p3 = points[Math.min(points.length - 1, i1 + 2)]
  const f2 = f * f
  const f3 = f2 * f
  return new Vector3(
    0.5 * (2 * p1.x + (-p0.x + p2.x) * f + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * f2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * f3),
    0.5 * (2 * p1.y + (-p0.y + p2.y) * f + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * f2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * f3),
    0.5 * (2 * p1.z + (-p0.z + p2.z) * f + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * f2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * f3),
  )
}

function polylineLength(pts: readonly Vector3[]): number {
  let len = 0
  for (let i = 1; i < pts.length; i++) {
    len += pts[i].distanceTo(pts[i - 1])
  }
  return len
}

function computePadTilt(azimuth: number, tiltAmount: number): [number, number] {
  const tiltX = Math.sin(azimuth) * tiltAmount
  const tiltZ = -Math.cos(azimuth) * tiltAmount
  return [clamp(tiltX, -0.22, 0.22), clamp(tiltZ, -0.22, 0.22)]
}

// ============================================================================
// Broadleaf Hierarchical Botanical Skeleton (V3 Tripo-Calibrated Oak & Spreading)
// ============================================================================

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))

/**
 * Generates a Tripo-calibrated hierarchical broadleaf skeleton:
 * - **Oak (`mode: 'oak'`)**: Slender dignified `H/W ~ 1.27`, `D/W ~ 0.83`, slim `6.8% H` waist
 *   rising to `~51% H` with tight `35°–48°` stout Y-boughs tucked into canopy underside
 *   (`canopyBot ~ 31% H`), grouping all crown lobes under ONE `'oak_crown'` smooth-union hull!
 * - **Spreading (`mode: 'spreading'`)**: Graceful `H/W ~ 1.42`, full-3D `D/W ~ 0.88`, winding
 *   S-trunk rising to `~75% H` (`6.1% H` waist) throwing off SHORT stout staggered limbs
 *   hugged tightly by `4–5` grouped smooth-union cloud hulls!
 */
export function generateBroadleafSkeleton(
  spec: ClayAssetSpec,
  mode: BroadleafSkeletonMode,
): BroadleafSkeleton {
  const rand = mulberry32(spec.seed * (mode === 'spreading' ? 9187 : 7411) + 53)

  const trunkH = clamp(spec.trunk.height, 0.25, 3.0)
  const trunkBaseR = clamp(spec.trunk.radius, 0.08, 1.2)
  const forkHeight = clamp(spec.trunk.forkHeight, 0.35, 0.75)
  const leanParam = clamp(spec.trunk.lean, 0, 0.35)

  const levels = clamp(Math.round(spec.branches.levels), 1, 2)
  const primaryCount = clamp(Math.round(spec.branches.count), 3, 7)
  const branchSpread = clamp(spec.branches.spread, 0.35, 1.0)
  const branchArch = clamp01(spec.branches.arch)
  const branchTaper = clamp(spec.branches.taper, 0.45, 0.82)

  const canopySpread = clamp(spec.canopy.spread, 0.5, 1.6)
  const canopyHeight = clamp(spec.canopy.height, 0.45, 1.6)
  const baseFlatness = clamp(spec.canopy.padFlatness, 0.45, 1.0)

  const isSpreading = mode === 'spreading'
  const isLinden = mode === 'linden'
  const isBirch = mode === 'birch'
  const isAutumn = mode === 'autumn'
  const flipX = rand() > 0.5 ? 1 : -1

  // 1. Slim, dignified curved trunk matching Tripo #60 & Phase 2 Row-1 silhouettes:
  //    Oak: rises cleanly to ~47% H (forking visibly at 30..48% H into stout Y-boughs!)
  //    Spreading: balanced upright S-wave trunk rising smoothly into the underside of the grand top crown
  //    Linden: tall dignified upright trunk rising smoothly into compact trefoil Y-fork (~51% H)
  //    Birch: tall slender matte-white trunk rising ~76% H with subtle organic sway & alternating side-branches
  //    Autumn: stout warm curved trunk rising ~52% H with wide exposed multi-level Y-boughs
  const trunkLoftMul = isBirch ? 1.04 : isLinden ? 0.92 : isAutumn ? 0.90 : 0.92
  const trunkLoftH = trunkH * trunkLoftMul
  const trunkTopMul = isBirch ? 0.42 : isLinden ? 0.60 : isAutumn ? 0.54 : isSpreading ? 0.48 : 0.64
  const trunkTopR = trunkBaseR * trunkTopMul

  const leanScale = trunkLoftH * leanParam
  const leanXMul = isSpreading ? 0.14 : isBirch ? 0.24 : isLinden ? 0.18 : isAutumn ? 0.18 : 0.22
  const midXMul = isSpreading ? 0.64 : isBirch ? 0.30 : isLinden ? 0.14 : isAutumn ? 0.46 : 0.18
  const leanX = flipX * leanScale * leanXMul * lerp(0.86, 1.12, rand())
  const leanZ = (rand() - 0.5) * leanScale * (isSpreading ? 0.12 : 0.20)
  const midX = -flipX * leanScale * midXMul * lerp(0.90, 1.10, rand())
  const midZ = -leanZ * 0.45 + (rand() - 0.5) * leanScale * (isSpreading || isAutumn ? 0.16 : 0.06)

  const sampleTrunkCenter = (t: number): Vector3 =>
    evalTrunkCenterAt(t, trunkLoftH, leanX, leanZ, midX, midZ)
  const sampleTrunkRadius = (t: number): number =>
    evalTrunkRadiusAt(t, trunkBaseR, trunkTopR)

  const branches: SkeletonBranch[] = []
  const crownAnchors: CrownPadAnchor[] = []

  const buildStoutBranchSpine = (
    origin: Vector3,
    azimuth: number,
    horizReach: number,
    riseY: number,
    archAmt: number,
  ): Vector3[] => {
    const dirX = Math.cos(azimuth)
    const dirZ = Math.sin(azimuth)
    const perpX = -dirZ
    const perpZ = dirX
    const sway = (rand() - 0.5) * horizReach * (0.06 + archAmt * 0.06)

    const p0 = origin.clone()
    const p1 = new Vector3(
      origin.x + dirX * horizReach * 0.32 + perpX * sway * 0.3,
      origin.y + riseY * lerp(0.48, 0.36, archAmt * 0.55),
      origin.z + dirZ * horizReach * 0.32 + perpZ * sway * 0.3,
    )
    const p2 = new Vector3(
      origin.x + dirX * horizReach * 0.72 + perpX * sway,
      origin.y + riseY * lerp(0.80, 0.68, archAmt * 0.45),
      origin.z + dirZ * horizReach * 0.72 + perpZ * sway,
    )
    const p3 = new Vector3(
      origin.x + dirX * horizReach + perpX * sway * 0.4,
      origin.y + riseY,
      origin.z + dirZ * horizReach + perpZ * sway * 0.4,
    )
    return [p0, p1, p2, p3]
  }

  const addSecondarySubBranch = (
    parent: SkeletonBranch,
    subIdx: number,
    attachT: number,
    azOffset: number,
    reachFactor: number,
    riseExtra: number,
  ): SkeletonBranch => {
    const pAttach = sampleCatmullRom(parent.points, attachT)
    const parentRAtAttach = lerp(parent.startRadius, parent.endRadius, Math.pow(attachT, 0.88))
    const subAz = parent.azimuth + azOffset
    const subReach = parent.length * reachFactor
    const subRise = Math.max(0.12, subReach * lerp(0.55, 0.85, rand()) + riseExtra)

    const dirX = Math.cos(subAz)
    const dirZ = Math.sin(subAz)
    const s0 = pAttach.clone()
    const s1 = new Vector3(
      pAttach.x + dirX * subReach * 0.48,
      pAttach.y + subRise * 0.52,
      pAttach.z + dirZ * subReach * 0.48,
    )
    const s2 = new Vector3(
      pAttach.x + dirX * subReach,
      pAttach.y + subRise,
      pAttach.z + dirZ * subReach,
    )

    const startR = clamp(parentRAtAttach * Math.max(0.62, branchTaper * 0.94), 0.028, parentRAtAttach * 0.84)
    const endR = Math.max(0.020, startR * 0.58)

    const sub: SkeletonBranch = {
      id: `${parent.id}_sub${subIdx}`,
      level: 2,
      parentId: parent.id,
      attachT,
      azimuth: subAz,
      points: [s0, s1, s2],
      startRadius: startR,
      endRadius: endR,
      length: polylineLength([s0, s1, s2]),
    }
    branches.push(sub)
    return sub
  }

  if (isSpreading) {
    // =========================================================================
    // V3.1 SPREADING ANCIENT TREE (Tripo #60 Tree #6 · 展枝古树)
    // Calibrated: H ≈ 2.52m, W ≈ 1.80m (H/W ≈ 1.40), full-3D D ≈ 1.52m (D/W ≈ 0.84)!
    // Balanced upright S-wave trunk over wide smooth roots throwing off stout curving Y-boughs
    // hugged closely by 4–5 lush, plump billowing multi-puff clouds + grand billowing top crown dome!
    // =========================================================================

    const spreadScale = lerp(0.76, 1.24, clamp01((canopySpread - 0.5) / 1.1))
    const reachScale = (0.29 + branchSpread * 0.42) * spreadScale
    const yawJitter = (rand() - 0.5) * 0.08
    // Map padFlatness cleanly into plump billowing clay cloud ratios (0.66..0.92, zero flat saucers & zero rigid balls!)
    const plumpFlatBase = clamp(lerp(0.64, 0.92, clamp01((baseFlatness - 0.45) / 0.55)), 0.64, 0.92)

    // 5 lush plump billowing cloud groups matching Tripo Tree #6 Front + full 3D depth!
    // Each side cloud sits cleanly at the end of a visible curved stout bough with breathing windows.
    const spreadingSlots: Array<{
      az: number
      attachT: number
      reachMul: number
      rise: number
      cloudR: number
      tierRole: 'crown' | 'upper' | 'mid' | 'lower'
    }> = [
      // 0: Plump Lower-Left Multi-Lobe Cloud hugging stout lower bough (~35..52% H, broad 4-puff cushion!)
      { az: Math.PI - 0.14, attachT: clamp(forkHeight * 0.86, 0.30, 0.42), reachMul: 0.74, rise: 0.24, cloudR: 0.25, tierRole: 'lower' },
      // 1: Lush Mid-Right Prominent Cloud cradling stout right bough (~48..68% H, Tripo #6 signature!)
      { az: -0.10, attachT: lerp(forkHeight, 0.88, 0.24), reachMul: 0.92, rise: 0.30, cloudR: 0.28, tierRole: 'mid' },
      // 2: Lush Rear-Mid Depth Cloud giving genuine full-3D D/W ~ 0.84 in Side & Top views (~52..72% H)
      { az: -1.52, attachT: lerp(forkHeight, 0.88, 0.44), reachMul: 0.84, rise: 0.30, cloudR: 0.28, tierRole: 'mid' },
      // 3: Plump Upper-Left Sweeping Cloud framing trunk cleanly below crown shoulder (~60..79% H)
      { az: Math.PI + 0.14, attachT: lerp(forkHeight, 0.88, 0.64), reachMul: 0.86, rise: 0.28, cloudR: 0.28, tierRole: 'upper' },
      // 4: GRAND BILLOWING MULTI-PUFF TOP CROWN DOME crowning the centered S-trunk (~68..100% H!)
      { az: 0.24, attachT: 0.86, reachMul: 0.18, rise: 0.28, cloudR: 0.36, tierRole: 'crown' },
    ]

    for (let i = 0; i < primaryCount; i++) {
      let az: number
      let attachT: number
      let reachMul: number
      let riseY: number
      let cloudR: number
      let tierRole: 'crown' | 'upper' | 'mid' | 'lower'

      if (i < spreadingSlots.length) {
        const slot = spreadingSlots[i]
        const mirroredAz = flipX > 0 ? slot.az : Math.PI - slot.az
        az = mirroredAz + yawJitter + (rand() - 0.5) * 0.10
        attachT = clamp(primaryCount === 3 && i === 2 ? 0.94 : slot.attachT, 0.30, 0.96)
        reachMul = slot.reachMul
        riseY = slot.rise * canopyHeight
        cloudR = slot.cloudR
        tierRole = primaryCount === 3 && i === 2 ? 'crown' : slot.tierRole
      } else {
        az = i * GOLDEN_ANGLE + yawJitter + rand() * 0.20
        attachT = clamp(lerp(forkHeight, 0.88, (i - spreadingSlots.length + 0.5) / Math.max(1, primaryCount - spreadingSlots.length)), 0.34, 0.92)
        reachMul = 0.84
        riseY = 0.30 * canopyHeight
        cloudR = 0.28
        tierRole = attachT > 0.70 ? 'upper' : 'mid'
      }

      const origin = sampleTrunkCenter(attachT)
      const parentR = sampleTrunkRadius(attachT)
      const hReach = Math.max(0.12, reachScale * reachMul * lerp(0.95, 1.05, rand()))
      const pts = buildStoutBranchSpine(origin, az, hReach, riseY, branchArch * 0.75)

      const isCrown = tierRole === 'crown'
      const startR = clamp(
        parentR * (isCrown ? 0.88 : Math.max(0.74, branchTaper * 1.22)),
        0.056,
        parentR * 0.92,
      )
      const endR = Math.max(0.038, startR * 0.64)

      const bough: SkeletonBranch = {
        id: `primary_${i}`,
        level: 1,
        parentId: 'trunk',
        attachT,
        azimuth: az,
        points: pts,
        startRadius: startR,
        endRadius: endR,
        length: polylineLength(pts),
      }
      branches.push(bough)

      // Stout visible Y-fork sub-branches cradling the grand top crown & major mid clouds
      if (levels >= 2 && (isCrown || i === 1 || i === 3)) {
        const sideSign = isCrown ? -flipX : (i % 2 === 0 ? 1 : -1)
        addSecondarySubBranch(
          bough,
          0,
          isCrown ? 0.36 : 0.54,
          sideSign * (isCrown ? 2.15 : lerp(0.48, 0.68, rand())),
          isCrown ? 0.95 : 0.44,
          isCrown ? 0.14 : 0.08,
        )
      }

      // Build ONE fused smooth-union billowing clay cloud hull (`hullGroupId`) hugging this bough!
      const tip = pts[pts.length - 1]
      const hullId = `spreading_cloud_${i}`
      const rMain = cloudR * lerp(0.92, 1.08, spreadScale - 0.08) * lerp(0.96, 1.04, rand())
      const cosA = Math.cos(az)
      const sinA = Math.sin(az)
      const perpX = -sinA
      const perpZ = cosA

      if (isCrown) {
        // GRAND BILLOWING 6-PUFF TOP CROWN DOME (centered gracefully over trunk top, Tripo #6 Hero!)
        const crownFlat = clamp(plumpFlatBase * 1.08, 0.78, 0.98)
        const crownHub = new Vector3(
          tip.x * 0.45,
          tip.y + rMain * crownFlat * 0.32,
          tip.z * 0.45,
        )
        const crownPuffs: Array<{
          suffix: string
          dx: number
          dy: number
          dz: number
          rMul: number
          flatMul: number
          fb: number
          primary: boolean
        }> = [
          // Prominent front-center plump pillow above the upper Y-fork
          { suffix: 'main', dx: 0.04 * flipX, dy: 0.02, dz: 0.56, rMul: 0.94, flatMul: 1.02, fb: 0.22, primary: true },
          // Tall proud rounded crown peak dome (gives Tripo #6's lush towering silhouette!)
          { suffix: 'dome', dx: -0.02 * flipX, dy: 0.84, dz: -0.02, rMul: 0.95, flatMul: 1.06, fb: 0.0, primary: true },
          // Lush left billowing shoulder puff
          { suffix: 'left', dx: -0.96 * flipX, dy: 0.16, dz: 0.08, rMul: 0.88, flatMul: 0.98, fb: 0.24, primary: false },
          // Lush right billowing shoulder puff
          { suffix: 'right', dx: 0.94 * flipX, dy: 0.10, dz: -0.04, rMul: 0.86, flatMul: 0.98, fb: 0.24, primary: false },
          // Full rear crown shoulder puff (keeps 3D volume lush from Side & Back!)
          { suffix: 'rear', dx: -0.08 * flipX, dy: 0.28, dz: -0.74, rMul: 0.90, flatMul: 1.02, fb: 0.18, primary: false },
          // Asymmetric upper-shoulder accent billow for hand-sculpted organic charm
          { suffix: 'upper', dx: 0.52 * flipX, dy: 0.62, dz: 0.24, rMul: 0.76, flatMul: 1.02, fb: 0.06, primary: false },
        ]

        for (const p of crownPuffs) {
          const rP = rMain * p.rMul * lerp(0.96, 1.04, rand())
          const fP = clamp(crownFlat * p.flatMul, 0.76, 1.02)
          crownAnchors.push({
            id: `${hullId}_${p.suffix}`,
            hullGroupId: hullId,
            branchId: bough.id,
            center: new Vector3(
              crownHub.x + p.dx * rMain + (rand() - 0.5) * 0.03,
              crownHub.y + p.dy * rMain * crownFlat + (rand() - 0.5) * 0.02,
              crownHub.z + p.dz * rMain + (rand() - 0.5) * 0.03,
            ),
            radius: rP,
            flatness: fP,
            aspectZ: lerp(0.94, 1.06, rand()),
            flattenBottom: p.fb,
            yaw: az,
            tilt: [0, 0],
            lobeCount: 5,
            tierRole: 'crown',
            isClusterPrimary: p.primary,
          })
        }
      } else {
        // LUSH PLUMP 4-PUFF SIDE CLOUD CUSHION (broad multi-lobe cloud — never a flat UFO & never a single ball!)
        const sideFlat = clamp(plumpFlatBase * lerp(0.92, 1.00, rand()), 0.68, 0.90)
        const mainCenter = new Vector3(
          tip.x + cosA * rMain * 0.08,
          tip.y + rMain * sideFlat * 0.28,
          tip.z + sinA * rMain * 0.08,
        )

        // 1. Core cushion base puff resting cleanly on bough tip
        crownAnchors.push({
          id: `${hullId}_main`,
          hullGroupId: hullId,
          branchId: bough.id,
          center: mainCenter,
          radius: rMain,
          flatness: sideFlat,
          aspectZ: lerp(0.92, 1.06, rand()),
          flattenBottom: 0.28,
          yaw: az,
          tilt: computePadTilt(az, 0.04),
          lobeCount: 5,
          tierRole,
          isClusterPrimary: true,
        })

        // 2. Plump lifted crown dome puff (turns every side cloud into a puffy cloud billow!)
        crownAnchors.push({
          id: `${hullId}_cap`,
          hullGroupId: hullId,
          branchId: bough.id,
          center: new Vector3(
            mainCenter.x - cosA * rMain * 0.06 + perpX * (rand() - 0.5) * 0.04,
            mainCenter.y + rMain * sideFlat * 0.58,
            mainCenter.z - sinA * rMain * 0.06 + perpZ * (rand() - 0.5) * 0.04,
          ),
          radius: rMain * 0.80,
          flatness: clamp(sideFlat * 1.06, 0.72, 0.96),
          aspectZ: lerp(0.94, 1.06, rand()),
          flattenBottom: 0.04,
          yaw: az,
          tilt: [0, 0],
          lobeCount: 5,
          tierRole,
          isClusterPrimary: false,
        })

        // 3 & 4. Outer-forward + inward-back cheek puffs so EVERY side cloud reads as a broad multi-puff cloud
        // from Front, Hero 3/4, Side, AND Top views without exploding overall horizontal span!
        const cheekAngles = [-0.92, 1.92]
        for (let s = 0; s < cheekAngles.length; s++) {
          const lobeAz = az + cheekAngles[s] + (rand() - 0.5) * 0.16
          const dist = rMain * lerp(0.76, 0.88, rand())
          const subR = rMain * lerp(0.75, 0.84, rand())
          const subFlat = clamp(sideFlat * lerp(0.94, 1.04, rand()), 0.68, 0.92)
          const dy = (s === 0 ? 0.04 : -0.04) * rMain * sideFlat

          crownAnchors.push({
            id: `${hullId}_lobe_${s}`,
            hullGroupId: hullId,
            branchId: bough.id,
            center: new Vector3(
              mainCenter.x + Math.cos(lobeAz) * dist,
              mainCenter.y + dy,
              mainCenter.z + Math.sin(lobeAz) * dist,
            ),
            radius: subR,
            flatness: subFlat,
            aspectZ: lerp(0.94, 1.06, rand()),
            flattenBottom: 0.24,
            yaw: lobeAz,
            tilt: [0, 0],
            lobeCount: 5,
            tierRole,
            isClusterPrimary: false,
          })
        }
      }
    }
  } else if (isLinden) {
    // =========================================================================
    // PHASE 2 LINDEN TREE (Row 1 #3 · 三球乔木)
    // Calibrated: H ≈ 2.48m, W ≈ 1.66m (H/W ≈ 1.49), D ≈ 1.48m (D/W ≈ 0.89)!
    // Tall slender trunk + smooth 6-root base + compact tight Y-fork supporting ONE
    // continuous smooth-union vertical trefoil/3-globe + tall dome crown!
    // =========================================================================

    const spreadScale = lerp(0.76, 1.24, clamp01((canopySpread - 0.5) / 1.1))
    const lindenReach = (0.18 + branchSpread * 0.28) * spreadScale
    const lindenRise = 0.34 + canopyHeight * 0.20
    const yawStart = (rand() - 0.5) * 0.12

    const lindenAzimuths: number[] = []
    if (primaryCount === 3) {
      lindenAzimuths.push(Math.PI - 0.32, 0.32, -Math.PI * 0.5)
    } else if (primaryCount === 4) {
      lindenAzimuths.push(Math.PI - 0.34, 0.34, -Math.PI + 0.58, -0.58)
    } else {
      for (let i = 0; i < primaryCount; i++) {
        lindenAzimuths.push(i * ((Math.PI * 2) / primaryCount) + 0.28)
      }
    }

    for (let i = 0; i < primaryCount; i++) {
      const baseAz = lindenAzimuths[i]
      const mirroredAz = flipX > 0 ? baseAz : Math.PI - baseAz
      const az = mirroredAz + yawStart + (rand() - 0.5) * 0.10
      const frac = primaryCount > 1 ? i / (primaryCount - 1) : 0.5
      const attachT = clamp(lerp(Math.max(0.52, forkHeight * 1.18), 0.80, frac * 0.48), 0.48, 0.84)
      const origin = sampleTrunkCenter(attachT)
      const parentR = sampleTrunkRadius(attachT)

      const isFrontFlank = i < 2
      const hReach = lindenReach * (isFrontFlank ? 1.04 : 0.86) * lerp(0.95, 1.05, rand())
      const riseY = lindenRise * (isFrontFlank ? 0.96 : 1.08) * lerp(0.95, 1.05, rand())
      const pts = buildStoutBranchSpine(origin, az, hReach, riseY, branchArch * 0.48)

      const startR = clamp(
        parentR * Math.max(0.70, branchTaper * (isFrontFlank ? 1.12 : 0.98)),
        0.056,
        parentR * 0.86,
      )
      const endR = Math.max(0.036, startR * 0.62)

      const bough: SkeletonBranch = {
        id: `primary_${i}`,
        level: 1,
        parentId: 'trunk',
        attachT,
        azimuth: az,
        points: pts,
        startRadius: startR,
        endRadius: endR,
        length: polylineLength(pts),
      }
      branches.push(bough)

      if (levels >= 2 && i < 2) {
        addSecondarySubBranch(
          bough,
          0,
          0.52,
          (i % 2 === 0 ? 1 : -1) * lerp(0.42, 0.60, rand()),
          0.42,
          0.10,
        )
      }
    }

    // Iconic Row 1 #3 vertical 3-globe trefoil + tall proud crown dome inside ONE continuous hull!
    const forkTop = sampleTrunkCenter(0.96)
    const hullId = 'linden_crown'
    const cW = spreadScale
    const cH = canopyHeight
    const baseY = forkTop.y + 0.14

    const lindenTemplates: Array<{
      id: string
      branchIdx: number
      x: number
      y: number
      z: number
      rx: number
      ry: number
      rz: number
      flattenBottom: number
      tierRole: 'crown' | 'upper' | 'mid' | 'lower'
      primary: boolean
    }> = [
      // 0: Tall proud rounded upper dome giving slender upright H/W ~ 1.49 silhouette!
      { id: 'linden_top_dome', branchIdx: -1, x: -0.01, y: 0.64, z: -0.02, rx: 0.45, ry: 0.48, rz: 0.44, flattenBottom: 0.0, tierRole: 'crown', primary: true },
      // 1: Big charismatic front-center round globe sitting directly over the compact Y-fork!
      { id: 'linden_center_front', branchIdx: 0, x: 0.02, y: 0.12, z: 0.28, rx: 0.45, ry: 0.45, rz: 0.43, flattenBottom: 0.22, tierRole: 'mid', primary: true },
      // 2: Plump left shoulder globe framing the iconic Row 1 #3 trefoil silhouette!
      { id: 'linden_left_cheek', branchIdx: 0, x: -0.47, y: 0.20, z: -0.03, rx: 0.39, ry: 0.40, rz: 0.38, flattenBottom: 0.18, tierRole: 'lower', primary: true },
      // 3: Plump right shoulder globe balancing the trefoil silhouette!
      { id: 'linden_right_cheek', branchIdx: 1, x: 0.47, y: 0.16, z: 0.03, rx: 0.39, ry: 0.39, rz: 0.38, flattenBottom: 0.18, tierRole: 'lower', primary: true },
      // 4: Plump rear fullness globe maintaining full 3D depth (D/W ~ 0.88) in Side & Top views!
      { id: 'linden_rear_full', branchIdx: 2, x: -0.02, y: 0.30, z: -0.34, rx: 0.42, ry: 0.43, rz: 0.40, flattenBottom: 0.14, tierRole: 'upper', primary: false },
    ]

    const cosY = Math.cos(yawStart)
    const sinY = Math.sin(yawStart)
    for (const tpl of lindenTemplates) {
      const lx = tpl.x * flipX * cW + (rand() - 0.5) * 0.04
      const lz = tpl.z * cW + (rand() - 0.5) * 0.04
      const ly = tpl.y * cH + (rand() - 0.5) * 0.03
      const wx = forkTop.x + lx * cosY - lz * sinY
      const wz = forkTop.z + lx * sinY + lz * cosY
      const wy = baseY + ly

      const rx = tpl.rx * lerp(0.92, 1.08, spreadScale - 0.08) * lerp(0.96, 1.04, rand())
      const ry = tpl.ry * lerp(0.90, 1.10, clamp01((cH - 0.45) / 1.15)) * lerp(0.96, 1.04, rand()) * lerp(0.84, 1.05, clamp01((baseFlatness - 0.45) / 0.55))
      const rz = tpl.rz * lerp(0.92, 1.08, spreadScale - 0.08) * lerp(0.96, 1.04, rand())

      const bId =
        tpl.branchIdx >= 0 && tpl.branchIdx < branches.length
          ? branches[tpl.branchIdx].id
          : 'trunk'

      crownAnchors.push({
        id: tpl.id,
        hullGroupId: hullId,
        branchId: bId,
        center: new Vector3(wx, wy, wz),
        radius: rx,
        flatness: clamp(ry / Math.max(0.05, rx), 0.55, 1.25),
        aspectZ: clamp(rz / Math.max(0.05, rx), 0.72, 1.28),
        flattenBottom: tpl.flattenBottom,
        yaw: yawStart,
        tilt: [0, 0],
        lobeCount: 5,
        tierRole: tpl.tierRole,
        isClusterPrimary: tpl.primary,
      })
    }

    const targetLobes = clamp(Math.round(spec.canopy.puffCount), 3, 18)
    const extraLobes = Math.max(0, Math.min(6, targetLobes - crownAnchors.length))
    for (let k = 0; k < extraLobes; k++) {
      const ang = k * GOLDEN_ANGLE + yawStart + rand() * 0.3
      const frac = (k + 0.5) / Math.max(1, extraLobes)
      const rad = lerp(0.40, 0.22, frac) * cW
      const yOff = lerp(0.18, 0.58, frac) * cH
      const r = lerp(0.32, 0.26, frac) * lerp(0.95, 1.05, rand())
      const host = branches[k % Math.max(1, branches.length)]
      crownAnchors.push({
        id: `linden_extra_${k}`,
        hullGroupId: hullId,
        branchId: host ? host.id : 'trunk',
        center: new Vector3(forkTop.x + Math.cos(ang) * rad, baseY + yOff, forkTop.z + Math.sin(ang) * rad * 0.88),
        radius: r,
        flatness: clamp(baseFlatness * lerp(0.94, 1.06, rand()), 0.62, 1.08),
        aspectZ: lerp(0.94, 1.06, rand()),
        flattenBottom: 0.12,
        yaw: ang,
        tilt: [0, 0],
        lobeCount: 5,
        tierRole: 'upper',
        isClusterPrimary: false,
      })
    }
  } else if (isBirch) {
    // =========================================================================
    // PHASE 2 SILVER BIRCH TREE (Row 1 #4 · 白桦球冠树)
    // Calibrated: H ≈ 2.48m, W ≈ 1.48m (H/W ≈ 1.66), D ≈ 1.26m (D/W ≈ 0.85)!
    // Tall slender matte-white lenticel birch trunk + 5–6 crisp upward-angled slender side branches
    // each terminating in its own plump round sculpted smooth-union clay puff crown!
    // =========================================================================

    const spreadScale = lerp(0.76, 1.24, clamp01((canopySpread - 0.5) / 1.1))
    const reachScale = (0.24 + branchSpread * 0.40) * spreadScale
    const yawJitter = (rand() - 0.5) * 0.08
    const puffFlat = clamp(lerp(0.78, 1.02, clamp01((baseFlatness - 0.45) / 0.55)), 0.78, 1.04)

    // 6 iconic staggered birch puffs matching Row 1 #4 Front + balanced 3D depth (D/W ~ 0.82)!
    const birchSlots: Array<{
      az: number
      attachT: number
      reachMul: number
      rise: number
      puffR: number
      tierRole: 'crown' | 'upper' | 'mid' | 'lower'
    }> = [
      // 0: Lower-left cute round puff on slender ascending V-twig (~48..62% H)
      { az: Math.PI - 0.16, attachT: clamp(forkHeight * 1.06, 0.44, 0.56), reachMul: 0.84, rise: 0.28, puffR: 0.21, tierRole: 'lower' },
      // 1: Mid-right round puff balancing slightly higher (~54..70% H)
      { az: 0.18, attachT: lerp(forkHeight, 0.90, 0.24), reachMul: 0.92, rise: 0.30, puffR: 0.23, tierRole: 'mid' },
      // 2: Mid-rear depth puff ensuring authentic 3D D/W ~ 0.82 in Side & Top views (~60..76% H)
      { az: -1.52, attachT: lerp(forkHeight, 0.90, 0.42), reachMul: 1.06, rise: 0.30, puffR: 0.23, tierRole: 'mid' },
      // 3: Upper-left crisp prominent puff flanking upper trunk (~68..84% H)
      { az: Math.PI + 0.22, attachT: lerp(forkHeight, 0.90, 0.62), reachMul: 0.92, rise: 0.28, puffR: 0.24, tierRole: 'upper' },
      // 4: Upper-right-front crisp prominent puff balancing depth & framing crown (~72..88% H)
      { az: 0.42, attachT: lerp(forkHeight, 0.90, 0.72), reachMul: 0.94, rise: 0.26, puffR: 0.235, tierRole: 'upper' },
      // 5: GRAND PLUMP ROUND TOP BIRCH CROWN capping the tall white stem (~78..100% H!)
      { az: 0.10, attachT: 0.95, reachMul: 0.08, rise: 0.22, puffR: 0.36, tierRole: 'crown' },
    ]

    for (let i = 0; i < primaryCount; i++) {
      let az: number
      let attachT: number
      let reachMul: number
      let riseY: number
      let puffR: number
      let tierRole: 'crown' | 'upper' | 'mid' | 'lower'

      if (i < birchSlots.length) {
        const slot = birchSlots[i]
        const mirroredAz = flipX > 0 ? slot.az : Math.PI - slot.az
        az = mirroredAz + yawJitter + (rand() - 0.5) * 0.10
        attachT = clamp(primaryCount === 3 && i === 2 ? 0.95 : slot.attachT, 0.38, 0.96)
        reachMul = slot.reachMul
        riseY = slot.rise * canopyHeight
        puffR = slot.puffR
        tierRole = primaryCount === 3 && i === 2 ? 'crown' : slot.tierRole
      } else {
        az = i * GOLDEN_ANGLE + yawJitter + rand() * 0.20
        attachT = clamp(lerp(forkHeight, 0.88, (i - birchSlots.length + 0.5) / Math.max(1, primaryCount - birchSlots.length)), 0.42, 0.92)
        reachMul = 0.86
        riseY = 0.26 * canopyHeight
        puffR = 0.21
        tierRole = attachT > 0.68 ? 'upper' : 'mid'
      }

      const origin = sampleTrunkCenter(attachT)
      const parentR = sampleTrunkRadius(attachT)
      const hReach = Math.max(0.06, reachScale * reachMul * lerp(0.95, 1.05, rand()))
      const pts = buildStoutBranchSpine(origin, az, hReach, riseY, branchArch * 0.42)

      const isCrown = tierRole === 'crown'
      const startR = clamp(
        parentR * (isCrown ? 0.82 : Math.max(0.50, branchTaper * 0.84)),
        0.032,
        parentR * 0.82,
      )
      const endR = Math.max(0.022, startR * 0.58)

      const bough: SkeletonBranch = {
        id: `primary_${i}`,
        level: 1,
        parentId: 'trunk',
        attachT,
        azimuth: az,
        points: pts,
        startRadius: startR,
        endRadius: endR,
        length: polylineLength(pts),
      }
      branches.push(bough)

      if (levels >= 2 && !isCrown && i % 2 === 1) {
        addSecondarySubBranch(bough, 0, 0.56, (i % 2 === 0 ? 1 : -1) * 0.52, 0.42, 0.08)
      }

      const tip = pts[pts.length - 1]
      const hullId = `birch_puff_${i}`
      const rMain = puffR * lerp(0.92, 1.08, spreadScale - 0.08) * lerp(0.96, 1.04, rand())
      const cosA = Math.cos(az)
      const sinA = Math.sin(az)

      if (isCrown) {
        // Lush, clean velvety rounded top birch dome (1 broad hero dome + 2 soft tucked basal cushions,
        // matching Row 1 #4's luminous sunlit-green birch crown without harsh crease stripes!)
        const crownHub = new Vector3(tip.x * 0.32, tip.y + rMain * puffFlat * 0.56, tip.z * 0.32)
        const topPuffs = [
          { suffix: 'main', dx: 0.0, dy: 0.14, dz: 0.0, rMul: 1.06, flatMul: 1.02, fb: 0.12, primary: true },
          { suffix: 'left', dx: -0.42 * flipX, dy: -0.18, dz: 0.10, rMul: 0.70, flatMul: 0.94, fb: 0.18, primary: false },
          { suffix: 'right', dx: 0.40 * flipX, dy: -0.16, dz: -0.08, rMul: 0.68, flatMul: 0.94, fb: 0.18, primary: false },
        ]
        for (const p of topPuffs) {
          crownAnchors.push({
            id: `${hullId}_${p.suffix}`,
            hullGroupId: hullId,
            branchId: bough.id,
            center: new Vector3(
              crownHub.x + p.dx * rMain,
              crownHub.y + p.dy * rMain * puffFlat,
              crownHub.z + p.dz * rMain,
            ),
            radius: rMain * p.rMul,
            flatness: clamp(puffFlat * p.flatMul, 0.84, 1.06),
            aspectZ: lerp(0.95, 1.05, rand()),
            flattenBottom: p.fb,
            yaw: az,
            tilt: [0, 0],
            lobeCount: 5,
            tierRole: 'crown',
            isClusterPrimary: p.primary,
          })
        }
      } else {
        // Clean, plump, velvety sunlit-green sculpted clay ball-puff (1 pure organic ovoid per birch twig,
        // zero internal inter-lobe seam stripes -> matches Row 1 #4's fresh toy-clay birch spheres!)
        const mainCenter = new Vector3(
          tip.x + cosA * rMain * 0.40,
          tip.y + rMain * puffFlat * 0.48,
          tip.z + sinA * rMain * 0.40,
        )
        crownAnchors.push({
          id: `${hullId}_main`,
          hullGroupId: hullId,
          branchId: bough.id,
          center: mainCenter,
          radius: rMain * 1.08,
          flatness: clamp(puffFlat * lerp(0.96, 1.04, rand()), 0.84, 1.04),
          aspectZ: lerp(0.94, 1.06, rand()),
          flattenBottom: 0.14,
          yaw: az,
          tilt: [0, 0],
          lobeCount: 5,
          tierRole,
          isClusterPrimary: true,
        })
      }
    }
  } else if (isAutumn) {
    // =========================================================================
    // PHASE 2 GOLDEN AUTUMN MAPLE TREE (Row 1 #7 · 金秋枫树)
    // Calibrated: H ≈ 2.42m, W ≈ 1.84m (H/W ≈ 1.32), D ≈ 1.54m (D/W ≈ 0.84)!
    // Curved warm buttress trunk + exposed multi-level Y-branches cradling 5 rich,
    // closely-layered golden-amber smooth-union billowing cloud hulls!
    // =========================================================================

    const spreadScale = lerp(0.76, 1.24, clamp01((canopySpread - 0.5) / 1.1))
    const reachScale = (0.24 + branchSpread * 0.36) * spreadScale
    const yawJitter = (rand() - 0.5) * 0.08
    const autumnFlat = clamp(lerp(0.72, 0.96, clamp01((baseFlatness - 0.45) / 0.55)), 0.72, 0.96)

    // 5 lush layered golden cloud tiers matching Row 1 #7's full warm maple dome (H/W ~ 1.32, D/W ~ 0.82)!
    const autumnSlots: Array<{
      az: number
      attachT: number
      reachMul: number
      rise: number
      cloudR: number
      tierRole: 'crown' | 'upper' | 'mid' | 'lower'
    }> = [
      // 0: Lush lower-left golden cloud framing the left exposed Y-bough (~38..58% H)
      { az: Math.PI - 0.32, attachT: clamp(forkHeight * 1.05, 0.38, 0.54), reachMul: 0.86, rise: 0.28, cloudR: 0.27, tierRole: 'lower' },
      // 1: Lush lower-right golden cloud framing the right exposed Y-bough (~40..60% H)
      { az: 0.32, attachT: clamp(forkHeight * 1.14, 0.42, 0.58), reachMul: 0.88, rise: 0.30, cloudR: 0.275, tierRole: 'lower' },
      // 2: Full mid-left billowing amber shoulder cloud (~56..78% H)
      { az: Math.PI + 0.18, attachT: lerp(forkHeight, 0.88, 0.50), reachMul: 0.90, rise: 0.42, cloudR: 0.30, tierRole: 'mid' },
      // 3: Full mid-right-rear billowing amber shoulder cloud giving full 3D D/W ~ 0.82 (~58..80% H)
      { az: -0.78, attachT: lerp(forkHeight, 0.88, 0.58), reachMul: 0.96, rise: 0.42, cloudR: 0.30, tierRole: 'upper' },
      // 4: Grand radiant honey-gold top crown dome (~70..100% H!)
      { az: -1.48, attachT: 0.92, reachMul: 0.16, rise: 0.42, cloudR: 0.37, tierRole: 'crown' },
    ]

    for (let i = 0; i < primaryCount; i++) {
      let az: number
      let attachT: number
      let reachMul: number
      let riseY: number
      let cloudR: number
      let tierRole: 'crown' | 'upper' | 'mid' | 'lower'

      if (i < autumnSlots.length) {
        const slot = autumnSlots[i]
        const mirroredAz = flipX > 0 ? slot.az : Math.PI - slot.az
        az = mirroredAz + yawJitter + (rand() - 0.5) * 0.10
        attachT = clamp(primaryCount === 3 && i === 2 ? 0.92 : slot.attachT, 0.36, 0.95)
        reachMul = slot.reachMul
        riseY = slot.rise * canopyHeight
        cloudR = slot.cloudR
        tierRole = primaryCount === 3 && i === 2 ? 'crown' : slot.tierRole
      } else {
        az = i * GOLDEN_ANGLE + yawJitter + rand() * 0.18
        attachT = clamp(lerp(forkHeight, 0.88, (i - autumnSlots.length + 0.5) / Math.max(1, primaryCount - autumnSlots.length)), 0.42, 0.92)
        reachMul = 0.86
        riseY = 0.30 * canopyHeight
        cloudR = 0.28
        tierRole = attachT > 0.68 ? 'upper' : 'mid'
      }

      const origin = sampleTrunkCenter(attachT)
      const parentR = sampleTrunkRadius(attachT)
      const hReach = Math.max(0.12, reachScale * reachMul * lerp(0.95, 1.05, rand()))
      const pts = buildStoutBranchSpine(origin, az, hReach, riseY, branchArch * 0.72)

      const isCrown = tierRole === 'crown'
      const startR = clamp(
        parentR * (isCrown ? 0.86 : Math.max(0.72, branchTaper * 1.20)),
        0.056,
        parentR * 0.90,
      )
      const endR = Math.max(0.036, startR * 0.62)

      const bough: SkeletonBranch = {
        id: `primary_${i}`,
        level: 1,
        parentId: 'trunk',
        attachT,
        azimuth: az,
        points: pts,
        startRadius: startR,
        endRadius: endR,
        length: polylineLength(pts),
      }
      branches.push(bough)

      if (levels >= 2 && (isCrown || i === 0 || i === 1 || i === 2)) {
        const sideSign = isCrown ? flipX : (i % 2 === 0 ? 1 : -1)
        addSecondarySubBranch(
          bough,
          0,
          isCrown ? 0.38 : 0.54,
          sideSign * (isCrown ? 1.95 : lerp(0.46, 0.66, rand())),
          isCrown ? 0.88 : 0.44,
          isCrown ? 0.14 : 0.08,
        )
      }

      const tip = pts[pts.length - 1]
      const hullId = `autumn_cloud_${i}`
      const rMain = cloudR * lerp(0.92, 1.08, spreadScale - 0.08) * lerp(0.96, 1.04, rand())
      const cosA = Math.cos(az)
      const sinA = Math.sin(az)
      const perpX = -sinA
      const perpZ = cosA

      if (isCrown) {
        // Grand lush 6-puff radiant golden top maple crown (with strong rear volume for D/W ~ 0.84!)
        const crownFlat = clamp(autumnFlat * 1.06, 0.76, 0.98)
        const crownHub = new Vector3(tip.x * 0.32, tip.y + rMain * crownFlat * 0.34, tip.z * 0.32)
        const crownPuffs = [
          { suffix: 'main', dx: 0.02 * flipX, dy: 0.04, dz: 0.58, rMul: 0.94, flatMul: 1.0, fb: 0.20, primary: true },
          { suffix: 'dome', dx: -0.02 * flipX, dy: 0.86, dz: -0.04, rMul: 0.96, flatMul: 1.06, fb: 0.0, primary: true },
          { suffix: 'left', dx: -0.92 * flipX, dy: 0.18, dz: 0.10, rMul: 0.88, flatMul: 0.98, fb: 0.22, primary: false },
          { suffix: 'right', dx: 0.92 * flipX, dy: 0.14, dz: 0.02, rMul: 0.88, flatMul: 0.98, fb: 0.22, primary: false },
          { suffix: 'rear', dx: -0.06 * flipX, dy: 0.24, dz: -0.84, rMul: 0.94, flatMul: 1.02, fb: 0.18, primary: false },
          { suffix: 'upper', dx: 0.44 * flipX, dy: 0.60, dz: 0.26, rMul: 0.78, flatMul: 1.02, fb: 0.06, primary: false },
        ]
        for (const p of crownPuffs) {
          crownAnchors.push({
            id: `${hullId}_${p.suffix}`,
            hullGroupId: hullId,
            branchId: bough.id,
            center: new Vector3(
              crownHub.x + p.dx * rMain + (rand() - 0.5) * 0.03,
              crownHub.y + p.dy * rMain * crownFlat + (rand() - 0.5) * 0.02,
              crownHub.z + p.dz * rMain + (rand() - 0.5) * 0.03,
            ),
            radius: rMain * p.rMul * lerp(0.96, 1.04, rand()),
            flatness: clamp(crownFlat * p.flatMul, 0.74, 1.02),
            aspectZ: lerp(0.94, 1.06, rand()),
            flattenBottom: p.fb,
            yaw: az,
            tilt: [0, 0],
            lobeCount: 5,
            tierRole: 'crown',
            isClusterPrimary: p.primary,
          })
        }
      } else {
        // Lush 4-puff golden side cloud with cozy pillowy silhouette & glowing crown cap!
        const sideFlat = clamp(autumnFlat * lerp(0.94, 1.02, rand()), 0.70, 0.92)
        const mainCenter = new Vector3(
          tip.x + cosA * rMain * 0.06,
          tip.y + rMain * sideFlat * 0.30,
          tip.z + sinA * rMain * 0.06,
        )
        crownAnchors.push({
          id: `${hullId}_main`,
          hullGroupId: hullId,
          branchId: bough.id,
          center: mainCenter,
          radius: rMain,
          flatness: sideFlat,
          aspectZ: lerp(0.92, 1.06, rand()),
          flattenBottom: 0.24,
          yaw: az,
          tilt: computePadTilt(az, 0.04),
          lobeCount: 5,
          tierRole,
          isClusterPrimary: true,
        })
        crownAnchors.push({
          id: `${hullId}_cap`,
          hullGroupId: hullId,
          branchId: bough.id,
          center: new Vector3(
            mainCenter.x - cosA * rMain * 0.06 + perpX * (rand() - 0.5) * 0.04,
            mainCenter.y + rMain * sideFlat * 0.58,
            mainCenter.z - sinA * rMain * 0.06 + perpZ * (rand() - 0.5) * 0.04,
          ),
          radius: rMain * 0.82,
          flatness: clamp(sideFlat * 1.06, 0.74, 0.98),
          aspectZ: lerp(0.94, 1.06, rand()),
          flattenBottom: 0.04,
          yaw: az,
          tilt: [0, 0],
          lobeCount: 5,
          tierRole,
          isClusterPrimary: false,
        })
        const cheekAngles = [-0.94, 1.88]
        for (let s = 0; s < cheekAngles.length; s++) {
          const lobeAz = az + cheekAngles[s] + (rand() - 0.5) * 0.16
          const dist = rMain * lerp(0.76, 0.88, rand())
          crownAnchors.push({
            id: `${hullId}_lobe_${s}`,
            hullGroupId: hullId,
            branchId: bough.id,
            center: new Vector3(
              mainCenter.x + Math.cos(lobeAz) * dist,
              mainCenter.y + (s === 0 ? 0.05 : -0.04) * rMain * sideFlat,
              mainCenter.z + Math.sin(lobeAz) * dist,
            ),
            radius: rMain * lerp(0.76, 0.86, rand()),
            flatness: clamp(sideFlat * lerp(0.94, 1.04, rand()), 0.70, 0.94),
            aspectZ: lerp(0.94, 1.06, rand()),
            flattenBottom: 0.22,
            yaw: lobeAz,
            tilt: [0, 0],
            lobeCount: 5,
            tierRole,
            isClusterPrimary: false,
          })
        }
      }
    }
  } else {
    // =========================================================================
    // V3.1 BROADLEAF CLAY OAK (Tripo #60 Tree #1 · 胖云团圆冠橡树)
    // Calibrated: H ≈ 2.42m, W ≈ 1.88m (H/W ≈ 1.29), D ≈ 1.56m (D/W ≈ 0.83)!
    // Smooth 6-root buttress trunk splitting visibly at ~30..48% H into stout 360° Y-boughs
    // (clearly readable in BOTH Front & Hero 3/4!), crowned by ONE continuous crisp multi-puff hull!
    // =========================================================================

    const spreadScale = lerp(0.76, 1.24, clamp01((canopySpread - 0.5) / 1.1))
    // Stout ascending ~34°–46° Y-boughs fanning visibly out from the crotch right into flanking puffs!
    const oakReach = (0.24 + branchSpread * 0.34) * spreadScale
    const oakRise = (0.36 + canopyHeight * 0.22)
    const yawStart = (rand() - 0.5) * 0.14

    // 4-quadrant balanced azimuths so EVERY view (Front 0°, Hero 3/4 30°, Side 90°) shows proud Y-forks!
    const oakAzimuths: number[] = []
    if (primaryCount === 3) {
      oakAzimuths.push(Math.PI - 0.34, 0.34, -Math.PI * 0.5)
    } else if (primaryCount === 4) {
      oakAzimuths.push(Math.PI - 0.36, 0.36, -Math.PI + 0.56, -0.56)
    } else {
      for (let i = 0; i < primaryCount; i++) {
        oakAzimuths.push(i * ((Math.PI * 2) / primaryCount) + 0.32)
      }
    }

    for (let i = 0; i < primaryCount; i++) {
      const baseAz = oakAzimuths[i]
      const mirroredAz = flipX > 0 ? baseAz : Math.PI - baseAz
      const az = mirroredAz + yawStart + (rand() - 0.5) * 0.12
      const frac = primaryCount > 1 ? i / (primaryCount - 1) : 0.5
      // Fork cleanly at ~54%..74% of trunkLoftH (~0.60..0.83m = 25..35% H) so open V/Y-crotch pops!
      const attachT = clamp(lerp(Math.max(0.46, forkHeight * 1.15), 0.76, frac * 0.55), 0.44, 0.80)
      const origin = sampleTrunkCenter(attachT)
      const parentR = sampleTrunkRadius(attachT)

      const isFrontFlank = i < 2
      const hReach = oakReach * (isFrontFlank ? 1.08 : 0.90) * lerp(0.95, 1.05, rand())
      const riseY = oakRise * (isFrontFlank ? 0.96 : 1.06) * lerp(0.95, 1.05, rand())
      const pts = buildStoutBranchSpine(origin, az, hReach, riseY, branchArch * 0.52)

      const startR = clamp(
        parentR * Math.max(0.74, branchTaper * (isFrontFlank ? 1.18 : 1.04)),
        0.062,
        parentR * 0.88,
      )
      const endR = Math.max(0.040, startR * 0.62)

      const bough: SkeletonBranch = {
        id: `primary_${i}`,
        level: 1,
        parentId: 'trunk',
        attachT,
        azimuth: az,
        points: pts,
        startRadius: startR,
        endRadius: endR,
        length: polylineLength(pts),
      }
      branches.push(bough)

      if (levels >= 2 && i < 2) {
        addSecondarySubBranch(
          bough,
          0,
          0.52,
          (i % 2 === 0 ? 1 : -1) * lerp(0.45, 0.65, rand()),
          0.46,
          0.10,
        )
      }
    }

    // Build ONE continuous fused billowing clay oak crown (`hullGroupId = 'oak_crown'`)
    // with wider inter-lobe separation so all 7 plump rounded puffs read with crisp concave creases
    // while arching cleanly over the exposed Y-fork crotch (Tripo Tree #1 Front, Hero 3/4, Side & Top)!
    const forkTop = sampleTrunkCenter(0.96)
    const hullId = 'oak_crown'
    const cW = spreadScale
    const cH = canopyHeight
    // Lift crown center slightly above forkTop (~1.29m) so open Y-crotch reads proudly in Front & Hero 3/4!
    const baseY = forkTop.y + 0.19

    const oakLobeTemplates: Array<{
      id: string
      branchIdx: number
      x: number
      y: number
      z: number
      rx: number
      ry: number
      rz: number
      flattenBottom: number
      tierRole: 'crown' | 'upper' | 'mid' | 'lower'
      primary: boolean
    }> = [
      // 0: Tall proud rounded crown peak dome peaking cleanly above shoulders (~2.42m!)
      { id: 'oak_crown_peak', branchIdx: -1, x: 0.01, y: 0.70, z: 0.01, rx: 0.44, ry: 0.43, rz: 0.43, flattenBottom: 0.0, tierRole: 'crown', primary: true },
      // 1: Charismatic rounded front-center billowing pillow arching cleanly over the visible Y-crotch!
      { id: 'oak_front_belly', branchIdx: 0, x: 0.03, y: 0.21, z: 0.41, rx: 0.43, ry: 0.42, rz: 0.40, flattenBottom: 0.26, tierRole: 'mid', primary: true },
      // 2: Lower-left protruding billowing puff cradling the left Y-bough (W ~ 1.88m -> H/W ~ 1.29!)
      { id: 'oak_lower_left', branchIdx: 0, x: -0.55, y: 0.09, z: 0.04, rx: 0.40, ry: 0.39, rz: 0.38, flattenBottom: 0.24, tierRole: 'lower', primary: true },
      // 3: Lower-right protruding billowing puff cradling the right Y-bough
      { id: 'oak_lower_right', branchIdx: 1, x: 0.55, y: 0.08, z: -0.02, rx: 0.40, ry: 0.39, rz: 0.38, flattenBottom: 0.24, tierRole: 'lower', primary: true },
      // 4: Upper-left distinct plump shoulder billow (smooth curved diagonal crease, zero horizontal pinch!)
      { id: 'oak_upper_left', branchIdx: 2, x: -0.43, y: 0.49, z: 0.04, rx: 0.41, ry: 0.40, rz: 0.39, flattenBottom: 0.06, tierRole: 'upper', primary: false },
      // 5: Upper-right distinct plump shoulder billow (matched forward fullness -> velvety smooth crease!)
      { id: 'oak_upper_right', branchIdx: 3, x: 0.42, y: 0.47, z: 0.05, rx: 0.40, ry: 0.39, rz: 0.39, flattenBottom: 0.06, tierRole: 'upper', primary: false },
      // 6: Full rear billowing depth lobe giving authentic 3-puff Side View depth (D/W ~ 0.84!)
      { id: 'oak_rear_full', branchIdx: 2, x: -0.03, y: 0.28, z: -0.40, rx: 0.43, ry: 0.42, rz: 0.40, flattenBottom: 0.16, tierRole: 'mid', primary: false },
    ]

    const cosY = Math.cos(yawStart)
    const sinY = Math.sin(yawStart)

    for (const tpl of oakLobeTemplates) {
      const lx = tpl.x * flipX * cW + (rand() - 0.5) * 0.05
      const lz = tpl.z * cW + (rand() - 0.5) * 0.05
      const ly = tpl.y * cH + (rand() - 0.5) * 0.04
      const wx = forkTop.x + lx * cosY - lz * sinY
      const wz = forkTop.z + lx * sinY + lz * cosY
      const wy = baseY + ly

      const rx = tpl.rx * lerp(0.92, 1.08, spreadScale - 0.08) * lerp(0.95, 1.05, rand())
      const ry = tpl.ry * lerp(0.88, 1.12, clamp01((cH - 0.45) / 1.15)) * lerp(0.95, 1.05, rand()) * lerp(0.78, 1.06, clamp01((baseFlatness - 0.45) / 0.55))
      const rz = tpl.rz * lerp(0.92, 1.08, spreadScale - 0.08) * lerp(0.95, 1.05, rand())

      const bId =
        tpl.branchIdx >= 0 && tpl.branchIdx < branches.length
          ? branches[tpl.branchIdx].id
          : 'trunk'

      crownAnchors.push({
        id: tpl.id,
        hullGroupId: hullId,
        branchId: bId,
        center: new Vector3(wx, wy, wz),
        radius: rx,
        flatness: clamp(ry / Math.max(0.05, rx), 0.45, 1.25),
        aspectZ: clamp(rz / Math.max(0.05, rx), 0.65, 1.35),
        flattenBottom: tpl.flattenBottom,
        yaw: yawStart,
        tilt: [0, 0],
        lobeCount: 5,
        tierRole: tpl.tierRole,
        isClusterPrimary: tpl.primary,
      })
    }

    // Extra billowing oak lobes if user dials canopy.puffCount > 7 (fused inside the SAME smooth-union hull!)
    const targetLobes = clamp(Math.round(spec.canopy.puffCount), 3, 20)
    const extraLobes = Math.max(0, Math.min(8, targetLobes - crownAnchors.length))
    for (let k = 0; k < extraLobes; k++) {
      const ang = k * GOLDEN_ANGLE + yawStart + rand() * 0.35
      const frac = (k + 0.5) / Math.max(1, extraLobes)
      const rad = lerp(0.46, 0.24, frac) * cW
      const yOff = lerp(0.14, 0.58, frac) * cH
      const r = lerp(0.34, 0.28, frac) * lerp(0.94, 1.06, rand())
      const host = branches[k % Math.max(1, branches.length)]
      crownAnchors.push({
        id: `oak_extra_${k}`,
        hullGroupId: hullId,
        branchId: host ? host.id : 'trunk',
        center: new Vector3(
          forkTop.x + Math.cos(ang) * rad,
          baseY + yOff,
          forkTop.z + Math.sin(ang) * rad * 0.85,
        ),
        radius: r,
        flatness: clamp(baseFlatness * lerp(0.92, 1.08, rand()), 0.55, 1.05),
        aspectZ: lerp(0.92, 1.08, rand()),
        flattenBottom: 0.12,
        yaw: ang,
        tilt: [0, 0],
        lobeCount: 5,
        tierRole: 'upper',
        isClusterPrimary: false,
      })
    }
  }

  const canopyCenter = new Vector3()
  for (const a of crownAnchors) canopyCenter.add(a.center)
  if (crownAnchors.length > 0) canopyCenter.divideScalar(crownAnchors.length)

  return {
    mode,
    trunkHeight: trunkLoftH,
    trunkBaseRadius: trunkBaseR,
    trunkTopRadius: trunkTopR,
    lean: [leanX, leanZ],
    midCurve: [midX, midZ],
    sampleTrunkCenter,
    sampleTrunkRadius,
    branches,
    crownAnchors,
    canopyCenter,
  }
}

/**
 * Applies non-destructive orthogonal `style.crownMode` regrouping and explicit 3D
 * `spec.edits` (`branches` + `lobes`) onto a generated `BroadleafSkeleton`.
 * When `crownMode === 'auto'` and `edits` are empty, returns `skel` unmodified so
 * all 23 Phase 2 presets stay bit-for-bit identical.
 */
export function applyBroadleafEdits(
  skel: BroadleafSkeleton,
  spec: ClayAssetSpec,
): BroadleafSkeleton {
  const crownMode = spec.style?.crownMode ?? 'auto'
  const bEdits = spec.edits?.branches ?? []
  const lEdits = spec.edits?.lobes ?? []
  if (crownMode === 'auto' && bEdits.length === 0 && lEdits.length === 0) {
    return skel
  }

  const branchEditMap = new Map(bEdits.filter(e => !e.isNew).map(e => [e.id, e]))
  const lobeEditMap = new Map(lEdits.filter(e => !e.isNew).map(e => [e.id, e]))
  const editedBranchIds = new Set<string>()
  const editedLobeIds = new Set<string>()
  const newLobeIds = new Set<string>()

  const removedBranchIds = new Set<string>()
  for (const e of bEdits) {
    if (e.removed) removedBranchIds.add(e.id)
  }

  // Cascade removal to child secondary branches of removed primary branches
  for (const br of skel.branches) {
    if (removedBranchIds.has(br.parentId)) removedBranchIds.add(br.id)
  }

  const branchTipDeltas = new Map<string, Vector3>()
  const nextBranches: SkeletonBranch[] = []

  const transformBranchPoints = (
    pts: readonly Vector3[],
    originShift: Vector3,
    azDelta: number,
    pitchDelta: number,
    lenScale: number,
    archDelta: number,
    tipOffset?: [number, number, number],
  ): Vector3[] => {
    const base = pts[0].clone().add(originShift)
    const cosAz = Math.cos(azDelta)
    const sinAz = Math.sin(azDelta)
    const lastIdx = Math.max(1, pts.length - 1)
    const tipDx = tipOffset ? tipOffset[0] : 0
    const tipDy = tipOffset ? tipOffset[1] : 0
    const tipDz = tipOffset ? tipOffset[2] : 0

    return pts.map((pt, idx) => {
      const f = idx / lastIdx
      const rel = pt.clone().sub(pts[0]).multiplyScalar(lenScale)
      // Yaw around +Y
      let rx = rel.x * cosAz - rel.z * sinAz
      let rz = rel.x * sinAz + rel.z * cosAz
      let ry = rel.y
      // Pitch in vertical radial plane
      if (Math.abs(pitchDelta) > 1e-5) {
        const horiz = Math.hypot(rx, rz)
        const cosP = Math.cos(pitchDelta)
        const sinP = Math.sin(pitchDelta)
        const newH = horiz * cosP - ry * sinP
        const newY = horiz * sinP + ry * cosP
        const hRatio = horiz > 1e-5 ? newH / horiz : 1
        rx *= hRatio
        rz *= hRatio
        ry = newY
      }
      // Mid-arch bow
      ry += Math.sin(f * Math.PI) * archDelta * 0.35
      // Smoothly distribute direct 3D tip drag along spline (zero kinks at crotch!)
      const dragWeight = f * (0.35 + 0.65 * f)
      return new Vector3(
        base.x + rx + tipDx * dragWeight,
        base.y + ry + tipDy * dragWeight,
        base.z + rz + tipDz * dragWeight,
      )
    })
  }

  const parentById = new Map<string, SkeletonBranch>()

  for (const br of skel.branches) {
    if (removedBranchIds.has(br.id)) continue
    const ed = branchEditMap.get(br.id)
    let originShift = new Vector3()
    if (br.parentId !== 'trunk') {
      const parent = parentById.get(br.parentId)
      if (parent) {
        const newAttach = sampleCatmullRom(parent.points, br.attachT)
        originShift = newAttach.sub(br.points[0])
      }
    } else if (ed && ed.attachT !== undefined) {
      const newAttach = skel.sampleTrunkCenter(clamp(ed.attachT, 0.15, 0.98))
      originShift = newAttach.sub(br.points[0])
    }

    const oldTip = br.points[br.points.length - 1]
    const points = ed
      ? transformBranchPoints(
          br.points,
          originShift,
          ed.azimuthDelta ?? 0,
          ed.pitchDelta ?? 0,
          ed.lengthScale ?? 1,
          ed.archDelta ?? 0,
          ed.tipOffset,
        )
      : originShift.lengthSq() > 1e-8
        ? br.points.map(p => p.clone().add(originShift))
        : br.points.map(p => p.clone())

    const rScale = ed?.radiusScale ?? 1
    const updated: SkeletonBranch = {
      ...br,
      attachT: ed?.attachT !== undefined ? clamp(ed.attachT, 0.15, 0.98) : br.attachT,
      azimuth: br.azimuth + (ed?.azimuthDelta ?? 0),
      points,
      startRadius: Math.max(0.015, br.startRadius * rScale),
      endRadius: Math.max(0.01, br.endRadius * rScale),
      length: polylineLength(points),
    }

    if (ed) editedBranchIds.add(br.id)
    const newTip = points[points.length - 1]
    const tipDelta = newTip.clone().sub(oldTip)
    if (tipDelta.lengthSq() > 1e-8) {
      branchTipDeltas.set(br.id, tipDelta)
    }

    nextBranches.push(updated)
    parentById.set(updated.id, updated)
  }

  // Append brand-new user/Agent custom branches (`isNew: true`)
  for (const ed of bEdits) {
    if (!ed.isNew || ed.removed) continue
    const parentId = ed.parentId && (ed.parentId === 'trunk' || parentById.has(ed.parentId))
      ? ed.parentId
      : 'trunk'
    const attachT = clamp(ed.attachT ?? 0.62, 0.18, 0.96)
    let origin: Vector3
    let parentR: number
    let level: 1 | 2 = 1

    if (parentId === 'trunk') {
      origin = skel.sampleTrunkCenter(attachT)
      parentR = skel.sampleTrunkRadius(attachT)
    } else {
      const pBr = parentById.get(parentId)!
      origin = sampleCatmullRom(pBr.points, attachT)
      parentR = lerp(pBr.startRadius, pBr.endRadius, attachT)
      level = 2
    }

    const az = ed.azimuthDelta ?? 0.45
    const pitch = clamp(0.55 + (ed.pitchDelta ?? 0), -0.45, 1.35)
    const baseLen = (level === 1 ? skel.trunkHeight * 0.46 : skel.trunkHeight * 0.28) * (ed.lengthScale ?? 1)
    const reach = Math.cos(pitch) * baseLen
    const rise = Math.sin(pitch) * baseLen
    const dx = Math.cos(az)
    const dz = Math.sin(az)
    const archLift = (ed.archDelta ?? 0.15) * baseLen * 0.25
    const tipDx = ed.tipOffset ? ed.tipOffset[0] : 0
    const tipDy = ed.tipOffset ? ed.tipOffset[1] : 0
    const tipDz = ed.tipOffset ? ed.tipOffset[2] : 0

    const points = [
      origin.clone(),
      new Vector3(origin.x + dx * reach * 0.34 + tipDx * 0.18, origin.y + rise * 0.42 + archLift * 0.6 + tipDy * 0.18, origin.z + dz * reach * 0.34 + tipDz * 0.18),
      new Vector3(origin.x + dx * reach * 0.72 + tipDx * 0.60, origin.y + rise * 0.78 + archLift + tipDy * 0.60, origin.z + dz * reach * 0.72 + tipDz * 0.60),
      new Vector3(origin.x + dx * reach + tipDx, origin.y + rise + tipDy, origin.z + dz * reach + tipDz),
    ]
    const startR = Math.max(0.02, parentR * (level === 1 ? 0.54 : 0.62) * (ed.radiusScale ?? 1))
    const endR = Math.max(0.012, startR * 0.44)

    const customBr: SkeletonBranch = {
      id: ed.id,
      level,
      parentId,
      attachT,
      azimuth: az,
      points,
      startRadius: startR,
      endRadius: endR,
      length: polylineLength(points),
    }
    editedBranchIds.add(ed.id)
    nextBranches.push(customBr)
    parentById.set(customBr.id, customBr)
  }

  // Transform / regroup / prune / add SDF crown lobes
  const nextAnchors: CrownPadAnchor[] = []
  if (crownMode !== 'bare') {
    for (const a of skel.crownAnchors) {
      const ed = lobeEditMap.get(a.id)
      if (ed?.removed) continue
      // If supporting branch was explicitly removed (and lobe wasn't explicitly re-homed), drop lobe
      if (removedBranchIds.has(a.branchId) && !ed?.center && !ed?.offset) continue

      const center = a.center.clone()
      const tipShift = branchTipDeltas.get(a.branchId)
      if (tipShift) center.add(tipShift)

      if (ed?.center) {
        center.set(ed.center[0], ed.center[1], ed.center[2])
      } else if (ed?.offset) {
        center.x += ed.offset[0]
        center.y += ed.offset[1]
        center.z += ed.offset[2]
      }

      let rx = a.radius
      let ry = a.radius * a.flatness
      let rz = a.radius * a.aspectZ
      if (ed?.radii) {
        rx = ed.radii[0]
        ry = ed.radii[1]
        rz = ed.radii[2]
      } else if (ed?.scale) {
        rx *= ed.scale[0]
        ry *= ed.scale[1]
        rz *= ed.scale[2]
      }
      rx = clamp(rx, 0.06, 2.5)
      ry = clamp(ry, 0.06, 2.5)
      rz = clamp(rz, 0.06, 2.5)

      let hullGroupId = a.hullGroupId
      if (crownMode === 'fused') {
        hullGroupId = 'fused_crown'
      } else if (crownMode === 'clustered') {
        hullGroupId = a.branchId === 'trunk' ? 'cluster_crown' : `cluster_${a.branchId}`
      }
      if (ed?.hullGroupId) hullGroupId = ed.hullGroupId
      if (ed) editedLobeIds.add(a.id)

      nextAnchors.push({
        ...a,
        hullGroupId,
        branchId: ed?.branchId ?? a.branchId,
        center,
        radius: rx,
        flatness: clamp(ry / Math.max(0.04, rx), 0.35, 1.8),
        aspectZ: clamp(rz / Math.max(0.04, rx), 0.35, 1.8),
        flattenBottom: ed?.flattenBottom !== undefined ? ed.flattenBottom : a.flattenBottom,
      })
    }

    // Append brand-new user/Agent sculpted SDF lobes (`isNew: true`)
    const defaultHullGroup =
      crownMode === 'fused'
        ? 'fused_crown'
        : nextAnchors[0]?.hullGroupId ?? 'custom_crown'

    for (const ed of lEdits) {
      if (!ed.isNew || ed.removed) continue
      const c = ed.center ?? [0, skel.trunkHeight * 1.15, 0]
      const off = ed.offset ?? [0, 0, 0]
      const r = ed.radii ?? [0.36, 0.32, 0.36]
      const sc = ed.scale ?? [1, 1, 1]
      const rx = clamp(r[0] * sc[0], 0.06, 2.5)
      const ry = clamp(r[1] * sc[1], 0.06, 2.5)
      const rz = clamp(r[2] * sc[2], 0.06, 2.5)
      editedLobeIds.add(ed.id)
      newLobeIds.add(ed.id)
      nextAnchors.push({
        id: ed.id,
        hullGroupId: ed.hullGroupId ?? defaultHullGroup,
        branchId: ed.branchId ?? 'trunk',
        center: new Vector3(c[0] + off[0], c[1] + off[1], c[2] + off[2]),
        radius: rx,
        flatness: clamp(ry / Math.max(0.04, rx), 0.35, 1.8),
        aspectZ: clamp(rz / Math.max(0.04, rx), 0.35, 1.8),
        flattenBottom: ed.flattenBottom ?? 0.14,
        yaw: 0,
        tilt: [0, 0],
        lobeCount: 5,
        tierRole: 'mid',
        isClusterPrimary: true,
      })
    }
  }

  const canopyCenter = new Vector3()
  for (const a of nextAnchors) canopyCenter.add(a.center)
  if (nextAnchors.length > 0) canopyCenter.divideScalar(nextAnchors.length)
  else canopyCenter.copy(skel.canopyCenter)

  return {
    ...skel,
    branches: nextBranches,
    crownAnchors: nextAnchors,
    canopyCenter,
    editedBranchIds,
    editedLobeIds,
    newLobeIds,
  }
}

// ============================================================================
// Conifer Steeply-Draped Fluted Whorl Skeleton (V3 Tripo-Calibrated Pine)
// ============================================================================

/**
 * Generates a Tripo-calibrated slender conifer whorl skeleton (Tree #2 Pine):
 * - Slender stately `H/W ~ 1.80`, `D/W ~ 0.99`, slim `5.8% H` trunk + 6–8 splayed root toes
 * - `5–6` continuous steeply draped (`~44°`) fluted scalloped conical tiers (`9–11` elongated
 *   radially-grooved drooping finger-tips per tier) flowing seamlessly into a crisp slender apex peak!
 */
export function generateConiferSkeleton(spec: ClayAssetSpec): ConiferSkeleton {
  const rand = mulberry32(spec.seed * 6131 + 43)

  const tierCount = clamp(Math.round(spec.pine.tiers), 3, 8)
  const baseLobes = clamp(Math.round(spec.pine.lobes), 5, 12)
  const droopAmt = clamp01(spec.pine.droop)
  const taper = clamp(spec.pine.taper, 0.35, 1.0)
  const taperNorm = clamp01((taper - 0.35) / 0.65)
  const boughFlare = clamp(spec.pine.boughFlare, 0.3, 1.0)
  const tierGap = clamp(spec.pine.tierGap, 0.2, 0.8)
  const lobePlump = clamp(spec.pine.lobePlumpness, 0.25, 1.0)

  const trunkBaseR = clamp(spec.trunk.radius, 0.08, 1.2)
  const leanParam = clamp(spec.trunk.lean, 0, 0.35)

  // Slender stately Tripo #2 Pine proportions: H ≈ 2.40m, W ≈ 1.32m -> H/W ≈ 1.82, canopyBot ≈ 17% H!
  const exposedTrunkH = clamp(spec.trunk.height, 0.25, 3.0) * 0.42
  const canopySpan =
    lerp(1.86, 2.04, taperNorm) *
    lerp(0.92, 1.06, clamp01((tierCount - 3) / 5))
  // boughFlare cleanly widens/narrows bottom skirt radius while default (0.62, taper 0.82) hits R ≈ 0.67m -> W ≈ 1.34m (H/W ≈ 1.82)!
  const baseRadius =
    lerp(0.52, 0.88, clamp01((boughFlare - 0.3) / 0.7)) *
    lerp(1.14, 0.97, taperNorm)
  const totalHeight = exposedTrunkH + canopySpan

  // Central trunk rises safely up inside lower-mid whorls (~54% H, well inside skirts)
  const trunkHeight = exposedTrunkH + canopySpan * 0.48
  const trunkTopR = Math.max(0.036, trunkBaseR * 0.36)

  const leanX = (rand() - 0.5) * trunkHeight * leanParam * 0.26
  const leanZ = (rand() - 0.5) * trunkHeight * leanParam * 0.26
  const midX = -leanX * 0.28
  const midZ = -leanZ * 0.28

  const sampleTrunkCenter = (t: number): Vector3 =>
    evalTrunkCenterAt(t, trunkHeight, leanX, leanZ, midX, midZ)
  const sampleTrunkRadius = (t: number): number =>
    evalTrunkRadiusAt(t, trunkBaseR, trunkTopR)

  // Vertical rim progression: bottom tier sits around ~20% H (drooping finger-tips hit ~16.5% H!),
  // stepping smoothly up to the seamless slender pointed apex tier at `y = totalHeight`!
  const apexTierFrac = clamp(0.24 + (6 - tierCount) * 0.018, 0.19, 0.31)
  const lowerSpan = canopySpan * (1 - apexTierFrac)
  const yFirstRim = exposedTrunkH + 0.09

  const rimYs: number[] = []
  if (tierCount === 1) {
    rimYs.push(yFirstRim)
  } else {
    const weights: number[] = []
    let wSum = 0
    for (let i = 0; i < tierCount - 1; i++) {
      const f = tierCount > 2 ? i / (tierCount - 2) : 0
      const w = lerp(1.10, 0.90, f)
      weights.push(w)
      wSum += w
    }
    let curY = yFirstRim
    rimYs.push(curY)
    for (let i = 0; i < tierCount - 1; i++) {
      curY += lowerSpan * (weights[i] / wSum)
      rimYs.push(curY)
    }
  }

  const basePhase = rand() * Math.PI * 2
  const whorls: ConiferWhorl[] = []
  const topRimRatio = lerp(0.35, 0.26, taperNorm)
  // Deeply scalloped rounded U-finger valleys matching Tripo #2 Top View & Front View!
  const valleyRatio = lerp(0.68, 0.58, lobePlump)

  for (let w = 0; w < tierCount; w++) {
    const u = tierCount > 1 ? w / (tierCount - 1) : 1
    const isApex = w === tierCount - 1
    const yRim = rimYs[w]
    const whorlRadius = baseRadius * lerp(1.0, topRimRatio, Math.pow(u, 0.92))
    const valleyRadius = whorlRadius * valleyRatio

    let yCollar: number
    let collarRadius: number
    let stepH: number

    if (isApex) {
      yCollar = totalHeight
      stepH = Math.max(0.30, totalHeight - yRim)
      collarRadius = 0.014
    } else {
      const nextYRim = rimYs[w + 1]
      stepH = Math.max(0.18, nextYRim - yRim)
      const nextU = (w + 1) / (tierCount - 1)
      const nextRadius = baseRadius * lerp(1.0, topRimRatio, Math.pow(nextU, 0.92))
      // Distinct stepped conifer overhang: collar tucks cleanly inside & narrower than upper tier's skirt
      // so every tier flares outward with a crisp deep cast shadow step (Tripo #2 Pine!)
      yCollar = Math.min(totalHeight - 0.14, nextYRim + stepH * lerp(0.56, 0.34, (tierGap - 0.2) / 0.6))
      collarRadius = Math.min(nextRadius * valleyRatio * 0.52, whorlRadius * 0.34)
    }

    const tierH = Math.max(0.22, yCollar - yRim)
    // Outward-sweeping drooping spruce fingers (graceful flared taper + plush tip droop!)
    const droopDrop = Math.min(
      stepH * 0.31,
      tierH * lerp(0.08, 0.24, droopAmt),
    )
    const rimThickPeak = clamp(
      Math.min(whorlRadius * lerp(0.090, 0.138, lobePlump), tierH * 0.17),
      0.028,
      0.104,
    )

    // Naturally taper bough count from baseLobes (10) on wide lower skirts -> 9/8/7 mid -> 6 on slender apex!
    const boughCount = isApex
      ? Math.max(5, Math.min(6, baseLobes - 4))
      : Math.max(5, Math.round(lerp(baseLobes, Math.max(6, baseLobes - 3), u)))
    const phase = basePhase + w * (Math.PI / boughCount) + (rand() - 0.5) * 0.08

    const trunkT = clamp01(yRim / Math.max(0.2, trunkHeight))
    const hubCenter = sampleTrunkCenter(trunkT)
    const slopeAngle = Math.atan2(Math.max(0.12, tierH + droopDrop), Math.max(0.12, whorlRadius - collarRadius))

    // Populate skeleton `boughs` representing each radially grooved drooping finger in this tier
    const boughs: ConiferBough[] = []
    for (let b = 0; b < boughCount; b++) {
      const az = phase + (b / boughCount) * Math.PI * 2
      const cosA = Math.cos(az)
      const sinA = Math.sin(az)
      const p0 = new Vector3(hubCenter.x + cosA * collarRadius * 0.5, yCollar, hubCenter.z + sinA * collarRadius * 0.5)
      const p1 = new Vector3(hubCenter.x + cosA * lerp(collarRadius, whorlRadius, 0.55), lerp(yCollar, yRim, 0.56), hubCenter.z + sinA * lerp(collarRadius, whorlRadius, 0.55))
      const p2 = new Vector3(hubCenter.x + cosA * whorlRadius, yRim - droopDrop, hubCenter.z + sinA * whorlRadius)
      const arcSlot = (Math.PI * 2 * whorlRadius) / boughCount

      boughs.push({
        id: `whorl_${w}_bough_${b}`,
        whorlIndex: w,
        boughIndex: b,
        azimuth: az,
        points: [p0, p1, p2],
        length: Math.max(0.12, whorlRadius),
        width: Math.max(0.06, arcSlot * 0.82),
        thickness: Math.max(0.036, rimThickPeak * 1.4),
        slopeAngle,
        tipLift: 0,
      })
    }

    whorls.push({
      index: w,
      u,
      isApex,
      yCollar,
      y: yRim,
      radius: whorlRadius,
      valleyRadius,
      collarRadius,
      droopDrop,
      rimThickPeak,
      phase,
      boughs,
    })
  }

  const topWhorl = whorls[whorls.length - 1]
  return {
    trunkHeight,
    trunkBaseRadius: trunkBaseR,
    trunkTopRadius: trunkTopR,
    exposedTrunkHeight: exposedTrunkH,
    totalHeight,
    baseRadius,
    lean: [leanX, leanZ],
    midCurve: [midX, midZ],
    sampleTrunkCenter,
    sampleTrunkRadius,
    whorls,
    apexBaseY: topWhorl.y,
    apexTipY: totalHeight,
    apexBaseRadius: topWhorl.radius,
  }
}
