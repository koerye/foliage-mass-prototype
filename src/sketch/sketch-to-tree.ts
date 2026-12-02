// Sketch-to-Tree generator: converts user-sketched 3D strokes into a full Vegetation Studio
// `Skeleton` (with biologically tapered pipe-model wood radii, optional subtle 3D depth expansion
// for single-view sketches, procedural secondary child sub-branches, and tightly fitted crown
// clusters/envelope) and feeds directly into `buildTree(spec, textures, { skeleton })`.
import { CatmullRomCurve3, MathUtils, Vector3 } from 'three'
import type { CrownCluster } from '../broadleaf/leaves'
import { rng, seedFor } from '../shape'
import { buildTree, type TreeAsset, type TreeTextures } from '../tree/assemble'
import { CrownEnvelope } from '../tree/envelope'
import { radiusAt, type Branch, type Skeleton } from '../tree/skeleton'
import { presetSpec, type TreeSpec } from '../tree/spec'
import { closestPointOnPolyline3D, sampleStrokeCurve, tupleToVec3 } from './snap'
import { SKETCH_STYLES, type SketchDocument, type SketchSettings, type SketchStroke } from './types'

const UP = new Vector3(0, 1, 0)

function makeCurve(points: Vector3[]) {
  if (points.length < 2) {
    const p = points[0] ?? new Vector3()
    return new CatmullRomCurve3([p.clone(), p.clone().add(new Vector3(0, 1, 0))], false, 'centripetal', 0.5)
  }
  return new CatmullRomCurve3(points, false, 'centripetal', 0.5)
}

function anyPerpendicular(v: Vector3): Vector3 {
  const ref = Math.abs(v.y) < 0.88 ? UP : new Vector3(1, 0, 0)
  return new Vector3().crossVectors(v, ref).normalize()
}

/** Measure how planar all user branch strokes are along the primary draw plane normal.
 *  Returns 1.0 when strokes were sketched from a single flat angle, ~0.0 when user orbited in 3D. */
function estimateSketchPlanarity(strokes: SketchStroke[]): { planarity: number; planeNormal: Vector3 } {
  const firstNorm = strokes.find(s => s.drawPlaneNormal)?.drawPlaneNormal
  const n = firstNorm ? new Vector3(firstNorm[0], 0, firstNorm[2]) : new Vector3(0, 0, 1)
  if (n.lengthSq() < 1e-4) n.set(0, 0, 1)
  n.normalize()

  const branches = strokes.filter(s => s.role === 'branch')
  if (branches.length === 0) return { planarity: 1, planeNormal: n }

  let maxInPlane = 0.001
  let maxOutPlane = 0
  const origin = tupleToVec3(strokes[0].points[0])
  for (const b of branches) {
    for (const pt of b.points) {
      const v = tupleToVec3(pt).sub(origin)
      const out = Math.abs(v.dot(n))
      const inP = Math.sqrt(Math.max(0, v.x * v.x + v.z * v.z - out * out))
      if (out > maxOutPlane) maxOutPlane = out
      if (inP > maxInPlane) maxInPlane = inP
    }
  }
  const ratio = maxOutPlane / Math.max(0.35, maxInPlane)
  // ratio <= 0.12 => single-view planar (1.0); ratio >= 0.45 => already full 3D (0.0)
  const planarity = 1 - MathUtils.clamp((ratio - 0.12) / 0.33, 0, 1)
  return { planarity, planeNormal: n }
}

/** Build a TreeSpec tuned to the user's sketch dimensions and style settings. */
export function buildTreeSpecFromSketch(strokes: SketchStroke[], settings: SketchSettings): TreeSpec {
  const styleMeta = SKETCH_STYLES[settings.styleId] ?? SKETCH_STYLES.sakura
  const spec = presetSpec(styleMeta.basePreset, settings.seed)
  spec.name = `画线 · ${styleMeta.label}`

  // Measure sketched bounding height & horizontal reach
  let maxY = 4.2
  let maxHoriz = 1.8
  for (const s of strokes) {
    for (const p of s.points) {
      if (p[1] > maxY) maxY = p[1]
      const r = Math.hypot(p[0], p[2])
      if (r > maxHoriz) maxHoriz = r
    }
  }
  const trunkStroke = strokes.find(s => s.role === 'trunk') ?? strokes[0]
  const trunkHeight = trunkStroke
    ? Math.max(1.8, Math.max(...trunkStroke.points.map(p => p[1])))
    : Math.max(2.5, maxY)

  spec.trunk.height = MathUtils.clamp(trunkHeight, 1.8, 12)
  spec.trunk.radius = MathUtils.clamp(trunkHeight * 0.056 * settings.trunkThickness, 0.09, 0.72)
  spec.trunk.barkStyle = settings.barkStyle
  spec.trunk.barkMoss = MathUtils.clamp(settings.barkMoss, 0, 1)

  spec.crown.width = MathUtils.clamp(Math.max(maxHoriz * 1.15, trunkHeight * 0.46), 1.2, 8.0)
  spec.crown.padFlatten = MathUtils.clamp(settings.padFlatten, 0, 0.85)
  spec.crown.canopyLift = 0 // Respect user's exact lower branches!

  const dens = MathUtils.clamp(settings.foliageDensity, 0.25, 2.2)
  spec.leaves.leavesPerTwig = Math.max(1, Math.round(spec.leaves.leavesPerTwig * dens))
  spec.leaves.limbLeafFrequency = MathUtils.clamp(spec.leaves.limbLeafFrequency * dens, 0.2, 16)
  if (spec.leaves.clumpFill > 0) {
    spec.leaves.clumpFill = MathUtils.clamp(spec.leaves.clumpFill * dens, 0.3, 24)
  }
  spec.leaves.leafSize = MathUtils.clamp(spec.leaves.leafSize * settings.leafSize, 0.16, 1.65)
  spec.shading.colorMass = MathUtils.clamp(settings.colorMass, 0, 1)
  spec.flowers.enabled = settings.flowersEnabled
  if (spec.kind === 'conifer') {
    spec.fronds.cardsPerBranch = Math.max(1, Math.min(3, Math.round(spec.fronds.cardsPerBranch * dens)))
    spec.fronds.cardAspect = MathUtils.clamp(spec.fronds.cardAspect * settings.leafSize, 0.25, 1.8)
  }

  return spec
}

/** Convert user-drawn 3D strokes into a complete watertight `Skeleton` ready for `buildWood` & `buildTree`. */
export function buildSkeletonFromSketch(
  strokes: SketchStroke[],
  settings: SketchSettings,
  spec: TreeSpec,
): Skeleton {
  if (strokes.length === 0) {
    throw new Error('请先在 3D 视口中画出主树干线条')
  }

  const random = rng(seedFor(settings.seed, 901))
  const conifer = spec.kind === 'conifer'

  // 1. Order strokes topologically: trunk first, then parent before child
  const trunkSrc = strokes.find(s => s.role === 'trunk') ?? strokes[0]
  const branchSrcs = strokes.filter(s => s.id !== trunkSrc.id)
  const orderedSrcs: SketchStroke[] = [trunkSrc]
  const placedIds = new Set<string>([trunkSrc.id])
  let pending = [...branchSrcs]
  for (let pass = 0; pass < branchSrcs.length + 1 && pending.length > 0; pass++) {
    const nextPending: SketchStroke[] = []
    for (const s of pending) {
      if (!s.parentId || placedIds.has(s.parentId) || pass === branchSrcs.length) {
        orderedSrcs.push(s)
        placedIds.add(s.id)
      } else {
        nextPending.push(s)
      }
    }
    pending = nextPending
  }

  // Detect whether user sketched on a single flat camera plane so we can add gentle optional 3D depth volume
  const { planarity, planeNormal } = estimateSketchPlanarity(orderedSrcs)
  const depthSpreadAmt = MathUtils.clamp(settings.autoDepthSpread, 0, 1) * planarity

  const branches: Branch[] = []
  const strokeIdToBranch = new Map<string, Branch>()

  const addBranch = (b: Omit<Branch, 'id' | 'curve' | 'length'>): Branch => {
    const curve = makeCurve(b.points)
    const length = Math.max(0.05, curve.getLength())
    const branch: Branch = {
      ...b,
      id: branches.length,
      baseSocket: b.socket,
      curve,
      length,
    }
    branches.push(branch)
    return branch
  }

  // 2. Build Trunk Branch
  const trunkPts = trunkSrc.points.map(tupleToVec3)
  if (trunkPts[trunkPts.length - 1].y < trunkPts[0].y) trunkPts.reverse()
  trunkPts[0].y = 0
  const trunkBaseR = spec.trunk.radius * MathUtils.clamp(trunkSrc.thicknessScale, 0.35, 2.2)
  const trunkTipR = Math.max(0.018, trunkBaseR * 0.18)
  const trunkRadii = trunkPts.map((_, i) => {
    const t = i / Math.max(1, trunkPts.length - 1)
    // Gentle biological concave taper with subtle buttress reinforcement at base
    const taper = Math.pow(1 - t, 0.84)
    return MathUtils.lerp(trunkTipR, trunkBaseR, taper)
  })
  const trunk = addBranch({
    kind: 'trunk',
    role: 'trunk',
    level: 0,
    bare: Boolean(trunkSrc.bare),
    points: trunkPts,
    radii: trunkRadii,
    rootRadius: trunkRadii[0],
    tipRadius: trunkRadii[trunkRadii.length - 1],
  })
  strokeIdToBranch.set(trunkSrc.id, trunk)

  // 3. Build User-Sketched Branches (strictly attached to parent curve with pipe-model bounded radii)
  const userBranches: Branch[] = []
  for (let idx = 0; idx < orderedSrcs.length; idx++) {
    const s = orderedSrcs[idx]
    if (s.id === trunkSrc.id) continue

    let pts = s.points.map(tupleToVec3)
    let parent = (s.parentId ? strokeIdToBranch.get(s.parentId) : undefined) ?? trunk
    let socket = s.parentT

    if (socket === undefined || !Number.isFinite(socket)) {
      const hitStart = closestPointOnPolyline3D(pts[0], parent.points)
      const hitEnd = closestPointOnPolyline3D(pts[pts.length - 1], parent.points)
      if (hitEnd.distance < hitStart.distance * 0.92) {
        pts.reverse()
        socket = hitEnd.t
      } else {
        socket = hitStart.t
      }
    }
    socket = MathUtils.clamp(socket, parent.role === 'trunk' ? 0.10 : 0.06, 0.98)

    // Ensure root sits cleanly on the parent spline centerline
    const attachPt = parent.curve.getPoint(socket)
    const rootDelta = attachPt.clone().sub(pts[0])
    if (rootDelta.length() > 0.002) {
      const last = Math.max(1, pts.length - 1)
      for (let i = 0; i < pts.length; i++) {
        const w = Math.pow(Math.max(0, 1 - (i / last) / 0.55), 2.0)
        pts[i].addScaledVector(rootDelta, w)
        pts[i].y = Math.max(0.05, pts[i].y)
      }
      pts[0].copy(attachPt)
    }

    // Optional gentle 3D depth expansion when all strokes were drawn on one flat plane
    if (depthSpreadAmt > 0.02) {
      const sign = (idx % 2 === 0 ? 1 : -1)
      const span = pts[0].distanceTo(pts[pts.length - 1])
      const zPush = sign * span * (0.28 + 0.16 * random()) * depthSpreadAmt
      const last = Math.max(1, pts.length - 1)
      for (let i = 1; i < pts.length; i++) {
        const u = i / last
        pts[i].addScaledVector(planeNormal, zPush * Math.pow(u, 0.85))
      }
    }

    // Pipe-model radius strictly bounded inside parent radius at socket!
    const parentR = radiusAt(parent, socket)
    const branchLen = Math.max(0.25, makeCurve(pts).getLength())
    const thicknessMul = MathUtils.clamp(s.thicknessScale, 0.35, 2.2)
    const desiredR = Math.min(parentR * 0.80, Math.max(0.025, branchLen * 0.052 * settings.trunkThickness * thicknessMul))
    const rootR = Math.min(parentR * 0.84, Math.max(0.022, desiredR))
    const tipR = Math.max(0.012, rootR * 0.22)
    const radii = pts.map((_, i) => {
      const u = i / Math.max(1, pts.length - 1)
      return MathUtils.lerp(rootR, tipR, Math.pow(u, 0.78))
    })

    const level = parent.level + 1
    const br = addBranch({
      kind: level <= 1 ? 'primary' : 'secondary',
      role: level <= 1 ? 'limb' : 'child',
      level,
      parentId: parent.id,
      socket,
      bare: Boolean(s.bare),
      points: pts,
      radii,
      rootRadius: radii[0],
      tipRadius: radii[radii.length - 1],
    })
    strokeIdToBranch.set(s.id, br)
    userBranches.push(br)
  }

  // 4. Procedural Secondary Sub-Branch Enrichment
  //    Strictly obeys every user-drawn branch as the hero frame, while adding natural offshoots so
  //    even a quick 3-4 stroke sketch blossoms into a rich, full 3D tree silhouette!
  const subAmt = MathUtils.clamp(settings.autoSubBranches, 0, 1)

  // If the user drew ONLY a trunk (0 branch strokes), auto-sprout balanced primary limbs near the upper trunk
  // so clicking "生成树木" on a single curved trunk immediately produces a lush tree!
  if (userBranches.length === 0) {
    const autoCount = Math.max(4, Math.round(4 + subAmt * 4))
    const golden = Math.PI * (3 - Math.sqrt(5))
    for (let i = 0; i < autoCount; i++) {
      const socket = MathUtils.clamp(0.46 + (i / Math.max(1, autoCount - 1)) * 0.46, 0.35, 0.94)
      const rootPt = trunk.curve.getPoint(socket)
      const az = i * golden + random() * 0.45
      const dir = new Vector3(Math.cos(az), 0.36 + random() * 0.28, Math.sin(az)).normalize()
      const len = trunk.length * (0.28 + 0.16 * (1 - (socket - 0.45) * 0.6))
      const mid = rootPt.clone().addScaledVector(dir, len * 0.52).add(new Vector3(0, len * 0.08, 0))
      const tip = rootPt.clone().addScaledVector(dir, len).add(new Vector3(0, len * 0.04, 0))
      const pR = radiusAt(trunk, socket)
      const r0 = Math.min(pR * 0.72, Math.max(0.025, len * 0.055))
      const r1 = Math.max(0.012, r0 * 0.24)
      const pts = [rootPt, mid, tip]
      const limb = addBranch({
        kind: 'primary',
        role: 'limb',
        level: 1,
        parentId: trunk.id,
        socket,
        points: pts,
        radii: [r0, MathUtils.lerp(r0, r1, 0.52), r1],
        rootRadius: r0,
        tipRadius: r1,
      })
      userBranches.push(limb)
    }
  } else if (subAmt > 0.05) {
    // Also add 2-3 small apical crown shoots near the trunk apex if no branch attached near top (> 0.84)
    const hasTopBranch = userBranches.some(b => b.parentId === trunk.id && (b.socket ?? 0) > 0.82)
    if (!hasTopBranch && !trunk.bare) {
      const crownShootCount = Math.max(2, Math.round(2 + subAmt * 2))
      for (let i = 0; i < crownShootCount; i++) {
        const socket = MathUtils.clamp(0.84 + (i / crownShootCount) * 0.12, 0.80, 0.96)
        const rootPt = trunk.curve.getPoint(socket)
        const tan = trunk.curve.getTangent(socket).normalize()
        const az = (i * Math.PI * 2) / crownShootCount + random() * 0.5
        const radial = new Vector3(Math.cos(az), 0.55 + random() * 0.25, Math.sin(az)).normalize()
        const dir = tan.clone().lerp(radial, 0.62).normalize()
        const len = Math.max(0.45, trunk.length * (0.16 + subAmt * 0.10))
        const mid = rootPt.clone().addScaledVector(dir, len * 0.52)
        const tip = rootPt.clone().addScaledVector(dir, len).add(new Vector3(0, len * 0.08, 0))
        const pR = radiusAt(trunk, socket)
        const r0 = Math.min(pR * 0.76, Math.max(0.018, len * 0.055))
        const r1 = Math.max(0.01, r0 * 0.25)
        addBranch({
          kind: 'secondary',
          role: 'child',
          level: 1,
          parentId: trunk.id,
          socket,
          points: [rootPt, mid, tip],
          radii: [r0, MathUtils.lerp(r0, r1, 0.5), r1],
          rootRadius: r0,
          tipRadius: r1,
        })
      }
    }

    // Sprout natural child shoots off every non-bare user-sketched branch
    for (const parent of userBranches) {
      if (parent.bare) continue
      const shootCount = Math.max(1, Math.round((1 + parent.length * 0.95) * subAmt))
      const cappedCount = Math.min(6, shootCount)
      for (let k = 0; k < cappedCount; k++) {
        const socket = MathUtils.clamp(0.32 + ((k + 0.4) / cappedCount) * 0.58, 0.25, 0.92)
        const rootPt = parent.curve.getPoint(socket)
        const tan = parent.curve.getTangent(socket).normalize()
        const sideAxis = anyPerpendicular(tan)
        const binorm = new Vector3().crossVectors(tan, sideAxis).normalize()

        // Alternate left/right + forward/backward around parent limb to create lush 3D volume!
        const angle = (k % 2 === 0 ? 1 : -1) * (0.55 + random() * 0.5)
        const depthTilt = ((k % 3) - 1) * (0.45 + 0.35 * settings.autoDepthSpread)
        const dir = tan.clone()
          .addScaledVector(sideAxis, Math.sin(angle) * 0.85)
          .addScaledVector(binorm, depthTilt)
          .add(new Vector3(0, 0.28 + random() * 0.22, 0))
          .normalize()

        const len = Math.max(0.32, parent.length * (0.34 + 0.22 * (1 - socket)) * (0.72 + 0.42 * subAmt))
        const mid = rootPt.clone().addScaledVector(dir, len * 0.52).add(new Vector3(0, len * 0.06, 0))
        const tip = rootPt.clone().addScaledVector(dir, len).add(new Vector3(0, len * 0.02, 0))
        const pR = radiusAt(parent, socket)
        const r0 = Math.min(pR * 0.74, Math.max(0.015, len * 0.048))
        const r1 = Math.max(0.008, r0 * 0.28)
        addBranch({
          kind: 'secondary',
          role: 'child',
          level: parent.level + 1,
          parentId: parent.id,
          socket,
          points: [rootPt, mid, tip],
          radii: [r0, MathUtils.lerp(r0, r1, 0.5), r1],
          rootRadius: r0,
          tipRadius: r1,
        })
      }
    }
  }

  // 5. Fit CrownEnvelope tightly around all crown branches so leaf placement, AO, flowers & petals wrap perfectly
  const crownBranches = branches.filter(b => b.role !== 'trunk' && !b.bare)
  const boundSources = crownBranches.length > 0 ? crownBranches : [trunk]
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity
  for (const b of boundSources) {
    for (const p of b.points) {
      if (p.x < minX) minX = p.x
      if (p.x > maxX) maxX = p.x
      if (p.y < minY) minY = p.y
      if (p.y > maxY) maxY = p.y
      if (p.z < minZ) minZ = p.z
      if (p.z > maxZ) maxZ = p.z
    }
  }
  const pad = Math.max(0.45, spec.crown.width * 0.24)
  const cx = (minX + maxX) * 0.5
  const cz = (minZ + maxZ) * 0.5
  const rx = (maxX - minX) * 0.5 + pad
  const rz = (maxZ - minZ) * 0.5 + pad
  const fittedWidth = Math.max(1.1, Math.max(rx, rz))
  const fittedY0 = Math.max(0.15, minY - pad * 0.35)
  const fittedY1 = Math.max(fittedY0 + 0.8, maxY + pad * 0.65)
  const envelope = new CrownEnvelope(spec, new Vector3(cx, 0, cz), {
    y0: fittedY0,
    y1: fittedY1,
    width: fittedWidth,
  })

  // 6. Generate Crown Clusters locked directly onto branch tips & mid-spans so foliage hugs the sketched curves!
  const clusters: CrownCluster[] = []
  const padFlat = MathUtils.clamp(spec.crown.padFlatten ?? 0, 0, 0.85)
  const addCluster = (b: Branch, t: number, scale: number, rank = 1) => {
    const center = b.curve.getPoint(t)
    const direction = b.curve.getTangent(t).setY(0)
    if (direction.lengthSq() < 1e-4) direction.set(1, 0, 0)
    direction.normalize()
    const rhythm = padFlat > 0 ? MathUtils.lerp(1, rank, padFlat * 0.65) : 1
    const size = Math.min(fittedWidth * 0.62, Math.max(0.38, b.length * scale * rhythm))
    if (padFlat > 0) center.y += size * padFlat * 0.14
    clusters.push({
      center,
      direction,
      width: size * (1.16 + padFlat * 0.36),
      height: size * Math.max(0.28, 0.78 - padFlat * 0.32),
      depth: size * (1.08 + padFlat * 0.30),
    })
  }

  let limbIdx = 0
  for (const b of branches) {
    if (b.bare) continue
    if (b.role === 'limb') {
      const rank = limbIdx++ % 3 === 0 ? 1.22 : limbIdx % 3 === 1 ? 0.96 : 0.78
      addCluster(b, 0.86, 0.54, rank)
      if (!conifer && b.length > 0.9 && padFlat < 0.72) {
        addCluster(b, 0.58, 0.40, 0.9)
      }
    } else if (b.role === 'child') {
      addCluster(b, 0.85, 0.86, 0.88)
    }
  }
  // Ensure trunk apex gets a crown cap if trunk itself isn't bare
  if (!trunk.bare) {
    addCluster(trunk, 0.95, 0.24, 1.05)
  }

  return { branches, trunk, envelope, clusters }
}

export interface GeneratedSketchTree {
  asset: TreeAsset
  spec: TreeSpec
  skeleton: Skeleton
}

export function generateTreeFromSketch(
  doc: SketchDocument,
  textures: TreeTextures,
): GeneratedSketchTree {
  const spec = buildTreeSpecFromSketch(doc.strokes, doc.settings)
  const skeleton = buildSkeletonFromSketch(doc.strokes, doc.settings, spec)
  const asset = buildTree(spec, textures, { skeleton })
  return { asset, spec, skeleton }
}

/** Sample smooth 3D preview curve points for rendering a stroke in the sketch viewport. */
export function buildStrokePreviewPoints(stroke: SketchStroke): Vector3[] {
  return sampleStrokeCurve(stroke, Math.max(12, stroke.points.length * 4))
}
