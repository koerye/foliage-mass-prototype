// Hand-authored architectural composition blueprint for the Mondstadt half-timbered gable facade.
// Composition BEFORE growth: explicit breathing zones, asymmetric primary apex-left crown,
// asymmetric right-eave shoulder & staggered hero curtains, and grounded asymmetric corner climbers.
import { Box3, CatmullRomCurve3, MathUtils, Vector3 } from 'three'
import { rng, seedFor } from '../shape'
import type { HostMeshIndex } from '../tree/vine-host'
import type {
  BreathingZone, CurtainSpec, EnvelopeSpec, FocalBudSpec, VineV2Path,
} from './types'

export interface FacadeBlueprint {
  paths: VineV2Path[]
  envelopes: EnvelopeSpec[]
  curtains: CurtainSpec[]
  focalBuds: FocalBudSpec[]
  breathingZones: BreathingZone[]
}

const INWARD_Z = new Vector3(0, 0, -1)

/**
 * Exact conservative pitched-gable ceiling height at lateral coordinate `x` (meters),
 * staying strictly below both `buildTimberFacadeHost()` terracotta roof tiles (`3.76 - |x|*0.6325`)
 * and the spec roof envelope (`3.84 - |x|*0.687`) so ZERO vine geometry pokes through roof shingles.
 */
export function mondstadtGableCeilingY(x: number, hostBounds?: Box3): number {
  const maxY = hostBounds ? hostBounds.max.y : 3.90
  const halfW = hostBounds ? Math.max(1.4, (hostBounds.max.x - hostBounds.min.x) * 0.5) : 2.13
  const scaleY = maxY / 3.90
  const ax = Math.abs(x)
  const tileUnder = (3.76 - ax * 0.6325) * scaleY
  const specUnder = (3.84 - ax * (1.34 / Math.min(2.15, Math.max(1.85, halfW)))) * scaleY
  return Math.min(tileUnder, specUnder)
}

function round4(n: number): number {
  return Number(n.toFixed(4))
}

function isInsideZone(x: number, y: number, z: number, zone: BreathingZone): boolean {
  return (
    x >= zone.minX && x <= zone.maxX &&
    y >= zone.minY && y <= zone.maxY &&
    z >= zone.minZ && z <= zone.maxZ
  )
}

function pushOutsideZones(
  pt: Vector3,
  zones: readonly BreathingZone[],
  hostBounds: Box3,
  margin = 0.015,
): Vector3 {
  const ceilY = mondstadtGableCeilingY(pt.x, hostBounds) - margin
  if (pt.y > ceilY) pt.y = ceilY
  if (pt.y < hostBounds.min.y + 0.02) pt.y = hostBounds.min.y + 0.02

  for (const z of zones) {
    if (!isInsideZone(pt.x, pt.y, pt.z, z)) continue
    const dLeft = Math.abs(pt.x - z.minX)
    const dRight = Math.abs(z.maxX - pt.x)
    const dTop = Math.abs(z.maxY - pt.y)
    const dBot = Math.abs(pt.y - z.minY)
    const best = Math.min(dLeft, dRight, dTop, dBot)
    if (best === dTop && z.maxY + margin <= mondstadtGableCeilingY(pt.x, hostBounds) - 0.01) {
      pt.y = z.maxY + margin
    } else if (best === dLeft) {
      pt.x = z.minX - margin
    } else if (best === dRight) {
      pt.x = z.maxX + margin
    } else {
      pt.y = Math.max(hostBounds.min.y + 0.02, z.minY - margin)
    }
  }
  return pt
}

function samplePathCurve(path: VineV2Path, t: number): Vector3 {
  const pts = path.points.map(p => new Vector3(p[0], p[1], p[2]))
  if (pts.length < 2) return pts[0] ?? new Vector3()
  if (pts.length === 2) return pts[0].clone().lerp(pts[1], MathUtils.clamp(t, 0, 1))
  const curve = new CatmullRomCurve3(pts, false, 'centripetal', 0.5)
  return curve.getPoint(MathUtils.clamp(t, 0, 1))
}

/**
 * Creates a deterministic, hand-composed asymmetric vine blueprint tailored to the Mondstadt
 * half-timbered European gable facade (`3.8×3.9×0.50 m`, plaster front `z≈+0.22`, Gothic arched
 * window `x∈[-0.45,0.45], y∈[0.90,2.20]`, attic archlet `x∈[-0.26,0.26], y∈[2.82,3.31]`).
 */
export function createMondstadtFacadeBlueprint(
  hostBounds: Box3,
  hostIndex: HostMeshIndex,
  seed = 5110,
): FacadeBlueprint {
  const random = rng(seedFor(seed, 8209))
  const jitter = (amp: number) => (random() - 0.5) * 2 * amp

  const minY = Number.isFinite(hostBounds.min.y) ? hostBounds.min.y : 0
  const maxY = Number.isFinite(hostBounds.max.y) ? hostBounds.max.y : 3.90
  const hScale = MathUtils.clamp((maxY - minY) / 3.90, 0.72, 1.35)
  const maxZ = Number.isFinite(hostBounds.max.z) ? hostBounds.max.z : 0.52
  const frontRayZ = maxZ + 0.65
  const frontRayDist = Math.max(1.8, (maxZ - hostBounds.min.z) + 1.2)

  // Explicit architectural breathing zones kept 100% unobstructed by stems & foliage
  const breathingZones: BreathingZone[] = [
    {
      name: 'gothic-window',
      minX: -0.45,
      maxX: 0.45,
      minY: minY + 0.90 * hScale,
      maxY: minY + 2.20 * hScale,
      minZ: 0.05,
      maxZ: maxZ + 0.35,
    },
    {
      name: 'attic-archlet',
      minX: -0.26,
      maxX: 0.26,
      minY: minY + 2.82 * hScale,
      maxY: minY + 3.31 * hScale,
      minZ: 0.05,
      maxZ: maxZ + 0.35,
    },
  ]

  const snapPt = (
    x: number,
    yNorm: number,
    radius: number,
    minFrontZ = 0.22,
    extraZ = 0,
  ): [number, number, number] => {
    const yRaw = minY + yNorm * hScale
    const probe = new Vector3(x, yRaw, frontRayZ)
    const hit = hostIndex.triangleCount > 0
      ? hostIndex.raycast(probe, INWARD_Z, frontRayDist)
      : undefined

    let pt: Vector3
    if (hit) {
      const nOut = hit.normal.clone()
      if (nOut.z < 0.30) nOut.lerp(new Vector3(0, 0, 1), 0.72).normalize()
      pt = hit.point.clone().addScaledVector(nOut, radius + 0.005)
      if (pt.z < minFrontZ + radius + 0.004) pt.z = minFrontZ + radius + 0.004
    } else {
      const fallback = new Vector3(x, yRaw, minFrontZ + radius + 0.006)
      const cp = hostIndex.triangleCount > 0 ? hostIndex.closestPoint(fallback, 0.85) : undefined
      if (cp) {
        const nOut = cp.normal.clone()
        if (nOut.z < 0.30) nOut.lerp(new Vector3(0, 0, 1), 0.72).normalize()
        pt = cp.point.clone().addScaledVector(nOut, radius + 0.005)
      } else {
        pt = fallback
      }
    }
    pt.z += extraZ
    pushOutsideZones(pt, breathingZones, hostBounds, 0.02)
    return [round4(pt.x), round4(pt.y), round4(pt.z)]
  }

  const paths: VineV2Path[] = []

  // =========================================================================
  // A. Ground-to-Wall Climbing Skeleton (Paths 1–5) — Bold Right/Left Asymmetry
  // =========================================================================

  // Path 1 (Order 0): Right Hero Main Climber — grounded at stone plinth, hugging right corner
  // post & curving organically onto the right curved Mondstadt knee-brace (stops cleanly at y≈2.22)
  const path1: VineV2Path = {
    id: 1,
    role: 'climb',
    baseRadius: 0.023,
    tipRadius: 0.005,
    points: [
      snapPt(1.52 + jitter(0.02), 0.04, 0.023, 0.27),
      snapPt(1.62 + jitter(0.02), 0.36, 0.021, 0.27),
      snapPt(1.68 + jitter(0.02), 0.78, 0.018, 0.27),
      snapPt(1.64 + jitter(0.02), 1.18, 0.015, 0.26),
      snapPt(1.50 + jitter(0.02), 1.56, 0.012, 0.25),
      snapPt(1.36 + jitter(0.02), 1.92, 0.009, 0.25),
      snapPt(1.24 + jitter(0.02), 2.22, 0.005, 0.24),
    ],
  }
  paths.push(path1)

  // Path 2 (Order 1): Right Hero Mid-Wall Branch along waist rail & lower sweeping knee-brace
  const p2Root = samplePathCurve(path1, 0.36)
  const path2: VineV2Path = {
    id: 2,
    role: 'climb',
    parentId: 1,
    parentT: 0.36,
    baseRadius: 0.013,
    tipRadius: 0.004,
    points: [
      [round4(p2Root.x), round4(p2Root.y), round4(p2Root.z)],
      snapPt(1.42 + jitter(0.02), 1.02, 0.011, 0.24),
      snapPt(1.16 + jitter(0.02), 1.30, 0.009, 0.24),
      snapPt(0.95 + jitter(0.02), 1.56, 0.006, 0.24),
      snapPt(0.84 + jitter(0.02), 1.78, 0.004, 0.23),
    ],
  }
  paths.push(path2)

  // Path 3 (Order 1): Right Hero Outer Upper Searching Shoot hugging corner post toward eave
  const p3Root = samplePathCurve(path1, 0.66)
  const path3: VineV2Path = {
    id: 3,
    role: 'climb',
    parentId: 1,
    parentT: 0.66,
    baseRadius: 0.011,
    tipRadius: 0.0038,
    points: [
      [round4(p3Root.x), round4(p3Root.y), round4(p3Root.z)],
      snapPt(1.66 + jitter(0.02), 1.82, 0.009, 0.26),
      snapPt(1.74 + jitter(0.02), 2.10, 0.006, 0.26),
      snapPt(1.68 + jitter(0.02), 2.34, 0.0038, 0.26),
    ],
  }
  paths.push(path3)

  // Path 4 (Order 0): Left Subtle Secondary Climber — shorter (~38% height), organic inward bend
  const path4: VineV2Path = {
    id: 4,
    role: 'climb',
    baseRadius: 0.019,
    tipRadius: 0.0045,
    points: [
      snapPt(-1.54 + jitter(0.02), 0.04, 0.019, 0.27),
      snapPt(-1.62 + jitter(0.02), 0.38, 0.016, 0.27),
      snapPt(-1.60 + jitter(0.02), 0.76, 0.013, 0.26),
      snapPt(-1.42 + jitter(0.02), 1.12, 0.009, 0.25),
      snapPt(-1.20 + jitter(0.02), 1.46, 0.0045, 0.24),
    ],
  }
  paths.push(path4)

  // Path 5 (Order 1): Left Base Searching Side Shoot along lower plaster plinth/sill
  const p5Root = samplePathCurve(path4, 0.34)
  const path5: VineV2Path = {
    id: 5,
    role: 'climb',
    parentId: 4,
    parentT: 0.34,
    baseRadius: 0.011,
    tipRadius: 0.0038,
    points: [
      [round4(p5Root.x), round4(p5Root.y), round4(p5Root.z)],
      snapPt(-1.34 + jitter(0.02), 0.68, 0.009, 0.24),
      snapPt(-1.08 + jitter(0.02), 0.90, 0.006, 0.24),
      snapPt(-0.92 + jitter(0.02), 1.12, 0.0038, 0.23),
    ],
  }
  paths.push(path5)

  // =========================================================================
  // B. Primary Gable Crown Skeleton (Paths 6–7) — Apex-Left Lush Mantle
  // =========================================================================

  // Path 6 (Order 0): Primary Crown Woody Spine hugging bargeboard underside from upper-right
  // across the gable apex (strictly above attic archlet, strictly below terracotta roof tiles)
  // and sweeping down the left bargeboard to the left eave shoulder.
  const path6: VineV2Path = {
    id: 6,
    role: 'crown',
    baseRadius: 0.023,
    tipRadius: 0.006,
    points: [
      snapPt(0.60, 3.24, 0.022, 0.36, 0.01),
      snapPt(0.32, 3.44, 0.022, 0.38, 0.01),
      snapPt(0.04, 3.58, 0.023, 0.40, 0.01),
      snapPt(-0.24, 3.48, 0.021, 0.40, 0.01),
      snapPt(-0.62, 3.24, 0.018, 0.38, 0.01),
      snapPt(-1.02, 2.98, 0.014, 0.37, 0.01),
      snapPt(-1.40, 2.74, 0.010, 0.36, 0.01),
      snapPt(-1.68, 2.54, 0.006, 0.34, 0.01),
    ],
  }
  paths.push(path6)

  // Path 7 (Order 1): Primary Crown Front Bargeboard Spur branching at apex-left focal knot
  const p7Root = samplePathCurve(path6, 0.42)
  const path7: VineV2Path = {
    id: 7,
    role: 'crown',
    parentId: 6,
    parentT: 0.42,
    baseRadius: 0.016,
    tipRadius: 0.005,
    points: [
      [round4(p7Root.x), round4(p7Root.y), round4(p7Root.z)],
      snapPt(-0.46, 3.30, 0.014, 0.40, 0.02),
      snapPt(-0.80, 3.06, 0.011, 0.39, 0.02),
      snapPt(-1.14, 2.82, 0.008, 0.38, 0.02),
      snapPt(-1.38, 2.66, 0.005, 0.36, 0.01),
    ],
  }
  paths.push(path7)

  // =========================================================================
  // C. Asymmetric Right-Upper Eave Shoulder & Curtain Backbone (Paths 8–9)
  //    Clean continuous bargeboard sweep + wall-hugging brace branch (ZERO floating clothesline!)
  // =========================================================================

  // Path 8 (Order 0): Right-Upper Eave Shoulder Runner sweeping smoothly down the right bargeboard
  // all the way to the right eave corner, feeding the mid & outer right hero curtains cleanly.
  const path8: VineV2Path = {
    id: 8,
    role: 'drape',
    baseRadius: 0.021,
    tipRadius: 0.0055,
    points: [
      snapPt(0.50, 3.28, 0.021, 0.36, 0.01),
      snapPt(0.84, 3.06, 0.019, 0.37, 0.01),
      snapPt(1.18, 2.84, 0.017, 0.38, 0.01),
      snapPt(1.48, 2.64, 0.013, 0.37, 0.01),
      snapPt(1.74, 2.47, 0.0055, 0.34, 0.01),
    ],
  }
  paths.push(path8)

  // Path 9 (Order 1): Right Shoulder Inner Brace Branch descending organically along the plaster &
  // upper brace onto the heavy right eave tie-beam to feed the tall inner-right hero curtain.
  const p9Root = samplePathCurve(path8, 0.28)
  const path9: VineV2Path = {
    id: 9,
    role: 'drape',
    parentId: 8,
    parentT: 0.28,
    baseRadius: 0.014,
    tipRadius: 0.005,
    points: [
      [round4(p9Root.x), round4(p9Root.y), round4(p9Root.z)],
      snapPt(0.92, 2.86, 0.012, 0.28, 0.01),
      snapPt(0.90, 2.66, 0.009, 0.27, 0.01),
      snapPt(0.86, 2.50, 0.005, 0.27, 0.01),
    ],
  }
  paths.push(path9)

  // =========================================================================
  // D. 3D Sculptural Ellipsoidal Envelopes (Big -> Medium -> Small Mondstadt Pillows)
  //    6 overlapping crown & shoulder masses anchored directly on parent spines (<= 0.04m).
  //    (Climbers use smooth tapered pyramidal phyllotaxis — NO isolated plinth ball!)
  // =========================================================================
  const envCenterOn = (path: VineV2Path, t: number, dz = 0.03): [number, number, number] => {
    const p = samplePathCurve(path, t)
    p.z += dz
    return [round4(p.x), round4(p.y), round4(p.z)]
  }

  const envelopes: EnvelopeSpec[] = [
    // Primary Crown (主冠): thick sculpted Mondstadt pillow spanning gable apex & biased slightly left
    {
      id: 'env-crown-hero',
      pathId: 6,
      center: envCenterOn(path6, 0.34, 0.035),
      radii: [0.50, 0.26, 0.24],
      yaw: 0.03,
      pitch: 0.10,
      roll: 0.26,
      taperTip: 0.22,
      density: 1.08,
      isPrimary: true,
    },
    {
      id: 'env-crown-left-mid',
      pathId: 6,
      center: envCenterOn(path6, 0.58, 0.032),
      radii: [0.43, 0.22, 0.21],
      yaw: -0.04,
      pitch: 0.09,
      roll: 0.52,
      taperTip: 0.30,
      density: 0.96,
      isPrimary: true,
    },
    {
      id: 'env-crown-left-tail',
      pathId: 7,
      center: envCenterOn(path7, 0.68, 0.028),
      radii: [0.33, 0.18, 0.18],
      yaw: -0.05,
      pitch: 0.08,
      roll: 0.54,
      taperTip: 0.40,
      density: 0.82,
      isPrimary: false,
    },
    {
      id: 'env-crown-right-cap',
      pathId: 6,
      center: envCenterOn(path6, 0.14, 0.032),
      radii: [0.36, 0.20, 0.20],
      yaw: 0.05,
      pitch: 0.09,
      roll: -0.48,
      taperTip: 0.34,
      density: 0.90,
      isPrimary: false,
    },
    // Asymmetric Right-Upper Eave Shoulder (偏一侧次冠) bridging smoothly into right hero curtains
    {
      id: 'env-shoulder-right-hero',
      pathId: 8,
      center: envCenterOn(path8, 0.48, 0.035),
      radii: [0.44, 0.23, 0.22],
      yaw: 0.06,
      pitch: 0.10,
      roll: -0.52,
      taperTip: 0.28,
      density: 0.98,
      isPrimary: true,
    },
    {
      id: 'env-shoulder-right-eave',
      pathId: 8,
      center: envCenterOn(path8, 0.80, 0.030),
      radii: [0.32, 0.18, 0.18],
      yaw: 0.05,
      pitch: 0.10,
      roll: -0.48,
      taperTip: 0.38,
      density: 0.84,
      isPrimary: false,
    },
  ]

  // =========================================================================
  // E. Balanced Asymmetric Hanging Curtains (3 Right Hero + 2 Left Shoulder Tongues + 1 Left Catenary)
  //    Every curtain anchor lies directly on its parent woody spine (0.0m offset!).
  // =========================================================================
  const anchorOn = (path: VineV2Path, t: number): [number, number, number] => {
    const p = samplePathCurve(path, t)
    return [round4(p.x), round4(p.y), round4(p.z)]
  }

  const curtains: CurtainSpec[] = [
    // 3 staggered hero curtains framing the RIGHT side of the Gothic window (wide open plaster breathing!)
    {
      id: 'curt-right-hero-long',
      pathId: 9,
      anchor: anchorOn(path9, 0.92), // x ≈ +0.86, y ≈ 2.52 (flush on right eave tie-beam)
      outDir: [-0.04, -0.10, 0.99],
      length: 1.18,
      shoulderWidth: 0.26,
      tipWidth: 0.06,
      stiffness: 0.30,
      sway: 0.042,
      twistRad: 0.48,
      hasSideShoot: true,
    },
    {
      id: 'curt-right-hero-mid',
      pathId: 8,
      anchor: anchorOn(path8, 0.56), // x ≈ +1.25, y ≈ 2.79 (cantilevering smoothly from right shoulder mass)
      outDir: [0.05, -0.10, 0.99],
      length: 0.88,
      shoulderWidth: 0.23,
      tipWidth: 0.055,
      stiffness: 0.34,
      sway: -0.038,
      twistRad: -0.44,
      hasSideShoot: true,
    },
    {
      id: 'curt-right-hero-short',
      pathId: 8,
      anchor: anchorOn(path8, 0.84), // x ≈ +1.56, y ≈ 2.58 (outer right eave corner)
      outDir: [0.10, -0.08, 0.99],
      length: 0.58,
      shoulderWidth: 0.19,
      tipWidth: 0.05,
      stiffness: 0.38,
      sway: 0.030,
      twistRad: 0.38,
      hasSideShoot: false,
    },
    // 2 staggered feathered drape tongues on the LEFT gable shoulder for Mondstadt silhouette balance
    {
      id: 'curt-left-accent',
      pathId: 7,
      anchor: anchorOn(path7, 0.50), // x ≈ -0.82, y ≈ 3.04
      outDir: [-0.08, -0.10, 0.99],
      length: 0.78,
      shoulderWidth: 0.21,
      tipWidth: 0.052,
      stiffness: 0.32,
      sway: -0.036,
      twistRad: -0.46,
      hasSideShoot: true,
    },
    {
      id: 'curt-left-outer',
      pathId: 6,
      anchor: anchorOn(path6, 0.82), // x ≈ -1.38, y ≈ 2.75
      outDir: [-0.10, -0.08, 0.99],
      length: 0.54,
      shoulderWidth: 0.18,
      tipWidth: 0.048,
      stiffness: 0.34,
      sway: 0.028,
      twistRad: 0.40,
      hasSideShoot: false,
    },
    // 1 gentle arched catenary festoon looping cleanly beneath left bargeboard eave
    {
      id: 'curt-left-catenary',
      pathId: 6,
      anchor: anchorOn(path6, 0.76), // x ≈ -1.24, y ≈ 2.84
      catenaryEnd: anchorOn(path7, 0.42), // x ≈ -0.74, y ≈ 3.10
      outDir: [-0.04, -0.08, 0.99],
      length: 0.66,
      shoulderWidth: 0.16,
      tipWidth: 0.072,
      stiffness: 0.26,
      sway: 0.022,
      twistRad: 0.36,
      hasSideShoot: false,
    },
  ]

  // =========================================================================
  // F. 5 Subtle Hand-Composed Focal Warm Amber Buds (Nestled INSIDE Sunlit Front Upper Crown!)
  //    Shrunk ~38% (0.088–0.112m) and kept >= 0.14m below terracotta roof ridge.
  // =========================================================================
  const makeFocalBud = (tOnPath6: number, dx: number, dy: number, dz: number, scale: number, bSeed: number): FocalBudSpec => {
    const p = samplePathCurve(path6, tOnPath6)
    p.x += dx
    p.y += dy
    p.z += dz
    // Strictly nestle >= 0.13m below terracotta roof slope so buds bloom inside the crown, never above ridge
    const budMaxY = mondstadtGableCeilingY(p.x, hostBounds) - 0.13
    if (p.y > budMaxY) p.y = budMaxY
    pushOutsideZones(p, breathingZones, hostBounds, 0.03)
    const n = new Vector3(dx * 0.5, 0.26, 0.94).normalize()
    return {
      position: [round4(p.x), round4(p.y), round4(p.z)],
      normal: [round4(n.x), round4(n.y), round4(n.z)],
      scale,
      seed: bSeed,
    }
  }

  const focalBuds: FocalBudSpec[] = [
    makeFocalBud(0.32, -0.04, -0.04, 0.17, 0.110, seed + 101),
    makeFocalBud(0.42, -0.10, -0.06, 0.18, 0.102, seed + 102),
    makeFocalBud(0.24, 0.05, -0.04, 0.16, 0.098, seed + 103),
    makeFocalBud(0.51, -0.08, -0.04, 0.16, 0.094, seed + 104),
    makeFocalBud(0.18, 0.04, -0.05, 0.15, 0.088, seed + 105),
  ]

  return {
    paths,
    envelopes,
    curtains,
    focalBuds,
    breathingZones,
  }
}
