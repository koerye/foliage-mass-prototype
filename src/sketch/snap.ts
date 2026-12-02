// 3D magnetic spline snapping, view-aligned sketch planes, smoothing, and gap-bridging auto-attachment.
import { Camera, CatmullRomCurve3, Plane, Raycaster, Vector2, Vector3 } from 'three'
import type { SketchStroke, Vec3Tuple } from './types'

export interface PolylineClosestHit {
  point: Vector3
  t: number
  distance: number
}

export interface SnapTarget {
  kind: 'stroke' | 'origin' | 'ground' | 'plane'
  point: Vector3
  parentId?: string
  parentT?: number
  screenDistPx: number
  /** Nearest existing stroke reference used to lock Z-depth even when outside hard snap ring. */
  depthAnchor?: Vector3
}

export function tupleToVec3(t: Vec3Tuple): Vector3 {
  return new Vector3(t[0], t[1], t[2])
}

export function vec3ToTuple(v: Vector3): Vec3Tuple {
  return [
    Math.round(v.x * 10000) / 10000,
    Math.round(Math.max(0, v.y) * 10000) / 10000,
    Math.round(v.z * 10000) / 10000,
  ]
}

export function polylineLength(pts: Vector3[]): number {
  let len = 0
  for (let i = 1; i < pts.length; i++) {
    len += pts[i].distanceTo(pts[i - 1])
  }
  return len
}

/** Exact closest point projection onto a 3D polyline, returning normalized arc-length parameter t in [0, 1]. */
export function closestPointOnPolyline3D(query: Vector3, pts: Vector3[]): PolylineClosestHit {
  if (pts.length === 0) {
    return { point: new Vector3(), t: 0, distance: Infinity }
  }
  if (pts.length === 1) {
    return { point: pts[0].clone(), t: 0, distance: query.distanceTo(pts[0]) }
  }

  const segLens: number[] = []
  let totalLen = 0
  for (let i = 0; i < pts.length - 1; i++) {
    const d = pts[i].distanceTo(pts[i + 1])
    segLens.push(d)
    totalLen += d
  }
  if (totalLen < 1e-7) {
    return { point: pts[0].clone(), t: 0, distance: query.distanceTo(pts[0]) }
  }

  let bestDistSq = Infinity
  const bestPt = new Vector3()
  let bestT = 0
  let accum = 0
  const ab = new Vector3()
  const ap = new Vector3()
  const proj = new Vector3()

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]
    const b = pts[i + 1]
    const segLen = segLens[i]
    ab.subVectors(b, a)
    const abLenSq = ab.lengthSq()
    let u = 0
    if (abLenSq > 1e-10) {
      ap.subVectors(query, a)
      u = Math.max(0, Math.min(1, ap.dot(ab) / abLenSq))
    }
    proj.copy(a).addScaledVector(ab, u)
    const dSq = query.distanceToSquared(proj)
    if (dSq < bestDistSq) {
      bestDistSq = dSq
      bestPt.copy(proj)
      bestT = (accum + segLen * u) / totalLen
    }
    accum += segLen
  }

  return { point: bestPt, t: bestT, distance: Math.sqrt(bestDistSq) }
}

export function sampleStrokeCurve(stroke: SketchStroke, samples = 24): Vector3[] {
  const raw = stroke.points.map(tupleToVec3)
  if (raw.length < 2) return raw
  if (raw.length === 2) {
    return Array.from({ length: samples }, (_, i) => raw[0].clone().lerp(raw[1], i / (samples - 1)))
  }
  const curve = new CatmullRomCurve3(raw, false, 'centripetal', 0.5)
  return curve.getPoints(Math.max(2, samples - 1))
}

/** Smooth jittery hand-drawn strokes via Chaikin corner cutting + uniform arc-length resampling,
 *  strictly preserving exact start & end anchor positions. */
export function smoothAndResample3D(rawPoints: Vector3[], targetCount: number, smoothPasses = 2): Vector3[] {
  if (rawPoints.length < 2) return rawPoints.map(p => p.clone())

  // Deduplicate near-identical consecutive samples
  let pts: Vector3[] = [rawPoints[0].clone()]
  for (let i = 1; i < rawPoints.length; i++) {
    if (rawPoints[i].distanceToSquared(pts[pts.length - 1]) > 1e-6) {
      pts.push(rawPoints[i].clone())
    }
  }
  if (pts.length < 2) return [rawPoints[0].clone(), rawPoints[rawPoints.length - 1].clone()]

  const startAnchor = pts[0].clone()
  const endAnchor = pts[pts.length - 1].clone()

  // Endpoint-preserving Chaikin smoothing
  for (let pass = 0; pass < smoothPasses && pts.length >= 3; pass++) {
    const next: Vector3[] = [startAnchor.clone()]
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]
      const b = pts[i + 1]
      if (i > 0) next.push(a.clone().lerp(b, 0.25))
      if (i < pts.length - 2) next.push(a.clone().lerp(b, 0.75))
    }
    next.push(endAnchor.clone())
    pts = next
  }

  // Uniform arc-length resampling
  const n = Math.max(3, Math.round(targetCount))
  const cum: number[] = [0]
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]))
  }
  const total = cum[cum.length - 1]
  if (total < 1e-6) return [startAnchor, endAnchor]

  const out: Vector3[] = [startAnchor]
  let seg = 0
  for (let k = 1; k < n - 1; k++) {
    const target = (k / (n - 1)) * total
    while (seg < cum.length - 2 && cum[seg + 1] < target) seg++
    const span = Math.max(1e-7, cum[seg + 1] - cum[seg])
    const u = Math.max(0, Math.min(1, (target - cum[seg]) / span))
    out.push(pts[seg].clone().lerp(pts[seg + 1], u))
  }
  out.push(endAnchor)
  return out
}

function projectToScreenPx(pt: Vector3, camera: Camera, width: number, height: number): { x: number; y: number; ndcZ: number; inFront: boolean } {
  const v = pt.clone().project(camera)
  return {
    x: (v.x * 0.5 + 0.5) * width,
    y: (-v.y * 0.5 + 0.5) * height,
    ndcZ: v.z,
    inFront: v.z >= -1 && v.z <= 1,
  }
}

/** Find the best screen-space magnetic snap point on existing 3D strokes (or origin when empty). */
export function findScreenSpaceSnapTarget(
  pointerPx: { x: number; y: number },
  viewport: { width: number; height: number },
  camera: Camera,
  strokes: SketchStroke[],
  options: {
    snapEnabled: boolean
    snapRadiusPx: number
    forceTrunk?: boolean
  },
): SnapTarget {
  const ndc = new Vector2(
    (pointerPx.x / Math.max(1, viewport.width)) * 2 - 1,
    -(pointerPx.y / Math.max(1, viewport.height)) * 2 + 1,
  )
  const raycaster = new Raycaster()
  raycaster.setFromCamera(ndc, camera)

  const groundPlane = new Plane(new Vector3(0, 1, 0), 0)
  const groundHit = new Vector3()
  const hasGroundHit = raycaster.ray.intersectPlane(groundPlane, groundHit) !== null

  // 1. Drawing the first trunk stroke: snap magnetically to world origin (0, 0, 0) or ground plane
  if (strokes.length === 0 || options.forceTrunk) {
    const origin = new Vector3(0, 0, 0)
    const origPx = projectToScreenPx(origin, camera, viewport.width, viewport.height)
    const distOrig = Math.hypot(pointerPx.x - origPx.x, pointerPx.y - origPx.y)
    if (options.snapEnabled && origPx.inFront && distOrig <= options.snapRadiusPx) {
      return { kind: 'origin', point: origin, screenDistPx: distOrig, depthAnchor: origin }
    }
    if (hasGroundHit) {
      // Clamp extreme horizon ray hits to keep sketch centered in studio grid
      const r = Math.hypot(groundHit.x, groundHit.z)
      if (r > 9) {
        groundHit.x *= 9 / r
        groundHit.z *= 9 / r
      }
      groundHit.y = 0
      return { kind: 'ground', point: groundHit, screenDistPx: Infinity, depthAnchor: groundHit }
    }
    return { kind: 'origin', point: origin, screenDistPx: distOrig, depthAnchor: origin }
  }

  // 2. Existing strokes present: test every curve segment in screen pixel space for crisp magnetic snap
  let bestStrokeHit: {
    parentId: string
    parentT: number
    point: Vector3
    screenDistPx: number
    ndcZ: number
  } | null = null

  let nearestAnyAnchor: { point: Vector3; screenDistPx: number } | null = null

  for (const stroke of strokes) {
    const samples = sampleStrokeCurve(stroke, 28)
    if (samples.length < 2) continue
    const proj = samples.map(p => projectToScreenPx(p, camera, viewport.width, viewport.height))
    const segCount = samples.length - 1

    for (let i = 0; i < segCount; i++) {
      const a2 = proj[i]
      const b2 = proj[i + 1]
      if (!a2.inFront && !b2.inFront) continue

      const dx = b2.x - a2.x
      const dy = b2.y - a2.y
      const lenSq = dx * dx + dy * dy
      let u = 0
      if (lenSq > 1e-6) {
        u = Math.max(0, Math.min(1, ((pointerPx.x - a2.x) * dx + (pointerPx.y - a2.y) * dy) / lenSq))
      }
      const cx = a2.x + dx * u
      const cy = a2.y + dy * u
      const distPx = Math.hypot(pointerPx.x - cx, pointerPx.y - cy)
      const pt3 = samples[i].clone().lerp(samples[i + 1], u)
      const t = (i + u) / segCount
      const ndcZ = a2.ndcZ + (b2.ndcZ - a2.ndcZ) * u

      if (!nearestAnyAnchor || distPx < nearestAnyAnchor.screenDistPx) {
        nearestAnyAnchor = { point: pt3.clone(), screenDistPx: distPx }
      }

      // Avoid snapping branches right into the ground dirt at t < 0.08 of the trunk
      if (stroke.role === 'trunk' && t < 0.08) continue

      if (options.snapEnabled && distPx <= options.snapRadiusPx) {
        const better = !bestStrokeHit
          || distPx < bestStrokeHit.screenDistPx - 4
          || (Math.abs(distPx - bestStrokeHit.screenDistPx) <= 4 && ndcZ < bestStrokeHit.ndcZ)
        if (better) {
          bestStrokeHit = { parentId: stroke.id, parentT: t, point: pt3, screenDistPx: distPx, ndcZ }
        }
      }
    }
  }

  if (bestStrokeHit) {
    return {
      kind: 'stroke',
      parentId: bestStrokeHit.parentId,
      parentT: bestStrokeHit.parentT,
      point: bestStrokeHit.point,
      screenDistPx: bestStrokeHit.screenDistPx,
      depthAnchor: bestStrokeHit.point,
    }
  }

  // Fallback: lock drawing plane depth to the closest existing trunk/branch point so strokes NEVER drift away in Z!
  const anchor = nearestAnyAnchor?.point ?? new Vector3(0, 1.5, 0)
  const plane = buildSketchPlane(anchor, camera, false)
  const hit = new Vector3()
  if (raycaster.ray.intersectPlane(plane, hit)) {
    hit.y = Math.max(0.05, hit.y)
    return { kind: 'plane', point: hit, screenDistPx: nearestAnyAnchor?.screenDistPx ?? Infinity, depthAnchor: anchor }
  }
  return { kind: 'plane', point: anchor.clone(), screenDistPx: Infinity, depthAnchor: anchor }
}

/** Build a camera-facing 3D sketching plane passing strictly through `anchorPoint`.
 *  For upright trunk drawing, keeps plane vertical (normal horizontal) so upward strokes stay grounded & upright. */
export function buildSketchPlane(anchorPoint: Vector3, camera: Camera, upright = false): Plane {
  const camDir = new Vector3()
  camera.getWorldDirection(camDir)
  // Plane normal points toward the camera
  const normal = camDir.clone().negate()
  if (upright) {
    normal.y = 0
    if (normal.lengthSq() < 1e-4) normal.set(0, 0, 1)
  }
  normal.normalize()
  return new Plane().setFromNormalAndCoplanarPoint(normal, anchorPoint)
}

/** Find the single closest point across all existing strokes for a 3D query point. */
export function findClosestStrokePoint3D(
  query: Vector3,
  strokes: SketchStroke[],
  excludeIds?: Set<string>,
): { parentId: string; parentT: number; point: Vector3; distance: number } | null {
  let best: { parentId: string; parentT: number; point: Vector3; distance: number } | null = null
  for (const s of strokes) {
    if (excludeIds?.has(s.id)) continue
    const samples = sampleStrokeCurve(s, 28)
    const hit = closestPointOnPolyline3D(query, samples)
    // Prefer attaching above ground collar on trunk
    const clampedT = s.role === 'trunk' ? Math.max(0.08, Math.min(0.98, hit.t)) : Math.max(0.05, Math.min(0.98, hit.t))
    if (!best || hit.distance < best.distance) {
      best = { parentId: s.id, parentT: clampedT, point: hit.point, distance: hit.distance }
    }
  }
  return best
}

export interface CommitStrokeResult {
  stroke: SketchStroke
  snapped: boolean
  autoPulled: boolean
  pullDistance: number
}

/** Normalize, smooth, magnetically attach, and commit a newly sketched 3D stroke. */
export function commitStrokeWithMagneticSnap(
  rawPoints: Vector3[],
  initialSnap: SnapTarget,
  existingStrokes: SketchStroke[],
  options: {
    id: string
    forceTrunk?: boolean
    snapEnabled: boolean
    autoAttachGap: boolean
    maxAttachDistance: number
    drawPlaneNormal?: Vector3
  },
): CommitStrokeResult | null {
  if (rawPoints.length < 2) return null
  const rawLen = polylineLength(rawPoints)
  if (rawLen < 0.18) return null

  const isTrunk = existingStrokes.length === 0 || Boolean(options.forceTrunk)
  const planeNorm: Vec3Tuple = options.drawPlaneNormal
    ? [
        Math.round(options.drawPlaneNormal.x * 1000) / 1000,
        Math.round(options.drawPlaneNormal.y * 1000) / 1000,
        Math.round(options.drawPlaneNormal.z * 1000) / 1000,
      ]
    : [0, 0, 1]

  if (isTrunk) {
    let ordered = rawPoints.map(p => p.clone())
    // If user drew top-to-bottom, flip so trunk always grows from ground upward
    if (ordered[ordered.length - 1].y < ordered[0].y) {
      ordered.reverse()
    }
    // Ground base firmly at y = 0
    const baseY = ordered[0].y
    if (baseY > 0.001 && baseY < 0.85) {
      ordered = ordered.map((p, i) => {
        const w = Math.pow(1 - i / Math.max(1, ordered.length - 1), 2)
        return new Vector3(p.x, Math.max(0, p.y - baseY * w), p.z)
      })
    }
    ordered[0].y = 0
    for (const p of ordered) p.y = Math.max(0, p.y)

    const sampleCount = Math.max(8, Math.min(16, Math.round(rawLen * 2.4)))
    const clean = smoothAndResample3D(ordered, sampleCount, 2)
    clean[0].y = 0
    return {
      stroke: {
        id: options.id,
        role: 'trunk',
        points: clean.map(vec3ToTuple),
        thicknessScale: 1.0,
        drawPlaneNormal: planeNorm,
      },
      snapped: initialSnap.kind === 'origin',
      autoPulled: false,
      pullDistance: 0,
    }
  }

  // Branch stroke
  let pts = rawPoints.map(p => new Vector3(p.x, Math.max(0.05, p.y), p.z))
  let parentId: string | undefined = initialSnap.kind === 'stroke' ? initialSnap.parentId : undefined
  let parentT: number | undefined = initialSnap.kind === 'stroke' ? initialSnap.parentT : undefined
  let snapped = initialSnap.kind === 'stroke'
  let autoPulled = false
  let pullDistance = 0

  if (snapped && parentId) {
    pts[0].copy(initialSnap.point)
  } else if (options.snapEnabled && options.autoAttachGap) {
    // Check BOTH endpoints so even strokes drawn tip->trunk snap cleanly at the trunk end!
    const hitStart = findClosestStrokePoint3D(pts[0], existingStrokes)
    const hitEnd = findClosestStrokePoint3D(pts[pts.length - 1], existingStrokes)
    let chosen = hitStart
    if (hitEnd && (!hitStart || hitEnd.distance < hitStart.distance * 0.92)) {
      pts.reverse()
      chosen = hitEnd
    }

    if (chosen) {
      parentId = chosen.parentId
      parentT = chosen.parentT
      pullDistance = chosen.distance
      const delta = chosen.point.clone().sub(pts[0])
      if (chosen.distance <= options.maxAttachDistance) {
        // Smooth C1 root pull: snaps root strictly onto parent while preserving artist's tip silhouette
        const lastIdx = Math.max(1, pts.length - 1)
        for (let i = 0; i < pts.length; i++) {
          const u = i / lastIdx
          const blend = Math.pow(Math.max(0, 1 - u / 0.55), 2.1)
          pts[i].addScaledVector(delta, blend)
          pts[i].y = Math.max(0.05, pts[i].y)
        }
        pts[0].copy(chosen.point)
      } else {
        // Drawn far off-trunk: rigidly pull stroke root onto nearest trunk point so branches NEVER float detached!
        for (const p of pts) {
          p.add(delta)
          p.y = Math.max(0.05, p.y)
        }
        pts[0].copy(chosen.point)
      }
      snapped = true
      autoPulled = pullDistance > 0.03
    }
  }

  const sampleCount = Math.max(6, Math.min(12, Math.round(rawLen * 2.8)))
  const clean = smoothAndResample3D(pts, sampleCount, 2)
  if (snapped && parentId) {
    const parent = existingStrokes.find(s => s.id === parentId)
    if (parent && parentT !== undefined) {
      const parentSamples = sampleStrokeCurve(parent, 28)
      const curve = new CatmullRomCurve3(parentSamples, false, 'centripetal', 0.5)
      clean[0].copy(curve.getPoint(Math.max(0.05, Math.min(0.98, parentT))))
    }
  }

  return {
    stroke: {
      id: options.id,
      role: 'branch',
      parentId,
      parentT,
      points: clean.map(vec3ToTuple),
      thicknessScale: 1.0,
      drawPlaneNormal: planeNorm,
    },
    snapped,
    autoPulled,
    pullDistance,
  }
}
