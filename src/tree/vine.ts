import {
  Box3, BufferAttribute, BufferGeometry, CatmullRomCurve3, Color, MathUtils, Vector3,
} from 'three'
import { rng, seedFor } from '../shape'
import type { HostMeshIndex, HostSurfaceHit } from './vine-host'
import { defaultVine, type TreeSpec, type VineGrowthMode, type VinePathSpec, type VineStyle } from './spec'

const UP = new Vector3(0, 1, 0)

export interface BuildVineOptions {
  hostIndex?: HostMeshIndex
  /** Optional fallback dimensions when hostIndex is absent ('none'). */
  fallbackHeight?: number
  fallbackRadius?: number
}

export interface VineBuildResult {
  stemGeometry: BufferGeometry
  leafGeometry?: BufferGeometry
  flowerGeometry?: BufferGeometry
  /** Resolved paths used to build geometry (equals spec.vine.paths if non-empty, else auto-generated paths). */
  resolvedPaths: VinePathSpec[]
  strandCount: number
  tendrilCount: number
  leafCount: number
  flowerCount: number
  /** Candidate counts before leafSparsity / flowerDensity filtering (useful for tests/UI). */
  maxLeafCandidates: number
  maxFlowerCandidates: number
}

interface MeshBuf {
  pos: number[]
  nor: number[]
  uv: number[]
  col: number[]
  idx: number[]
}

function makeBuf(): MeshBuf {
  return { pos: [], nor: [], uv: [], col: [], idx: [] }
}

function finishBuf(b: MeshBuf): BufferGeometry | undefined {
  if (b.idx.length === 0) return undefined
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(b.pos), 3))
  g.setAttribute('normal', new BufferAttribute(new Float32Array(b.nor), 3))
  g.setAttribute('uv', new BufferAttribute(new Float32Array(b.uv), 2))
  g.setAttribute('color', new BufferAttribute(new Float32Array(b.col), 3))
  g.setIndex(b.idx)
  g.computeBoundingBox()
  g.computeBoundingSphere()
  return g
}

function computeParallelTransportFrames(points: Vector3[]): {
  tangents: Vector3[]
  normals: Vector3[]
  binormals: Vector3[]
} {
  const nPts = points.length
  const tangents: Vector3[] = []
  const normals: Vector3[] = []
  const binormals: Vector3[] = []

  for (let i = 0; i < nPts; i++) {
    const prev = points[Math.max(0, i - 1)]
    const next = points[Math.min(nPts - 1, i + 1)]
    const t = new Vector3().subVectors(next, prev)
    if (t.lengthSq() < 1e-10) t.copy(UP)
    else t.normalize()
    tangents.push(t)
  }

  const t0 = tangents[0] ?? UP
  const ref = Math.abs(t0.y) < 0.9 ? UP : new Vector3(1, 0, 0)
  let n = new Vector3().crossVectors(ref, t0)
  if (n.lengthSq() < 1e-10) n = new Vector3(1, 0, 0)
  else n.normalize()

  const axis = new Vector3()
  for (let i = 0; i < nPts; i++) {
    if (i > 0) {
      axis.crossVectors(tangents[i - 1], tangents[i])
      const s = axis.length()
      if (s > 1e-6) {
        axis.divideScalar(s)
        const angle = Math.atan2(s, MathUtils.clamp(tangents[i - 1].dot(tangents[i]), -1, 1))
        n = n.clone().applyAxisAngle(axis, angle)
      }
      n.addScaledVector(tangents[i], -n.dot(tangents[i]))
      if (n.lengthSq() < 1e-10) {
        const alt = Math.abs(tangents[i].y) < 0.9 ? UP : new Vector3(1, 0, 0)
        n = new Vector3().crossVectors(alt, tangents[i]).normalize()
      } else {
        n.normalize()
      }
    }
    normals.push(n.clone())
    binormals.push(new Vector3().crossVectors(tangents[i], n).normalize())
  }
  return { tangents, normals, binormals }
}

function appendParallelTransportTube(
  buf: MeshBuf,
  spine: Vector3[],
  radii: number[],
  radialSegs: number,
  twistStrength: number,
  colBase: Color,
  colTip: Color,
  creviceMask?: number[],
): void {
  const rings = spine.length
  if (rings < 2) return
  const { normals, binormals } = computeParallelTransportFrames(spine)
  const baseVert = buf.pos.length / 3
  const dir = new Vector3(), p = new Vector3(), c = new Color()
  const stride = radialSegs + 1

  for (let i = 0; i < rings; i++) {
    const f = i / (rings - 1)
    const rCenter = radii[i]
    const nVec = normals[i]
    const bVec = binormals[i]
    const twistAngle = twistStrength * f * 8.5
    const crease = creviceMask ? creviceMask[i] : 0

    for (let s = 0; s <= radialSegs; s++) {
      const u = s / radialSegs
      const theta = u * Math.PI * 2
      const flute = 1 + 0.08 * MathUtils.clamp(twistStrength, 0, 1.5) * Math.sin(3 * theta + twistAngle)
      const r = rCenter * flute
      dir.copy(nVec).multiplyScalar(Math.cos(theta)).addScaledVector(bVec, Math.sin(theta)).normalize()
      p.copy(spine[i]).addScaledVector(dir, r)

      c.copy(colBase).lerp(colTip, f)
      const ridgeShade = 0.92 + 0.12 * Math.max(0, dir.y) - 0.10 * crease
      c.multiplyScalar(ridgeShade)

      buf.pos.push(p.x, p.y, p.z)
      buf.nor.push(dir.x, dir.y, dir.z)
      buf.uv.push(u, f * 4)
      buf.col.push(Math.min(1.15, c.r), Math.min(1.15, c.g), Math.min(1.15, c.b))
    }
  }

  for (let i = 0; i < rings - 1; i++) {
    for (let s = 0; s < radialSegs; s++) {
      const a = baseVert + i * stride + s
      const b = a + 1
      const d = a + stride
      const e = d + 1
      // Outward CCW winding matching computeParallelTransportFrames (tan x n = b, so b x tan = +n)
      buf.idx.push(a, b, e, a, e, d)
    }
  }

  // Cap tip cleanly with a blunt terminal vertex
  const tipCenterIdx = buf.pos.length / 3
  const lastPt = spine[rings - 1]
  const prevPt = spine[rings - 2]
  const tipTan = new Vector3().subVectors(lastPt, prevPt)
  if (tipTan.lengthSq() < 1e-10) tipTan.copy(UP)
  else tipTan.normalize()
  const tipPt = lastPt.clone().addScaledVector(tipTan, Math.max(0.002, radii[rings - 1] * 0.8))
  buf.pos.push(tipPt.x, tipPt.y, tipPt.z)
  buf.nor.push(tipTan.x, tipTan.y, tipTan.z)
  buf.uv.push(0.5, 4)
  buf.col.push(colTip.r, colTip.g, colTip.b)
  const lastRingStart = baseVert + (rings - 1) * stride
  for (let s = 0; s < radialSegs; s++) {
    buf.idx.push(lastRingStart + s, lastRingStart + s + 1, tipCenterIdx)
  }
}

/**
 * Emits a curved/cupped UV-atlas leaf card anchored at `socket`, using the strict
 * right-handed upward normal formula: `rawSide = cross(fwd, UP)`, `rawUp = cross(rawSide, fwd)`.
 */
function appendVineLeafCard(
  buf: MeshBuf,
  socket: Vector3,
  dir: Vector3,
  surfN: Vector3,
  length: number,
  width: number,
  arch: number,
  droop: number,
  cup: number,
  rollRad: number,
  segU: number,
  segV: number,
  quadrant: number,
  colBase: Color,
  colTip: Color,
  minY = 0.01,
  normalSmooth = 0.30,
  useWallFrame = false,
  clusterNormal?: Vector3,
): void {
  const fwd = dir.clone()
  if (fwd.lengthSq() < 1e-8) fwd.set(0, 0, 1)
  else fwd.normalize()

  let rawSide: Vector3
  let rawUp: Vector3
  if (useWallFrame) {
    // Wall-tangent orthonormal frame: card face (+up) stays aligned with outward surface normal
    // whether fwd hangs straight down (-UP), climbs straight up (+UP), or hugs a pitched gable.
    rawUp = surfN.clone().addScaledVector(fwd, -surfN.dot(fwd))
    if (rawUp.lengthSq() < 1e-5) {
      rawUp = UP.clone().addScaledVector(fwd, -UP.dot(fwd))
      if (rawUp.lengthSq() < 1e-5) rawUp.set(1, 0, 0)
    }
    rawUp.normalize()
    rawSide = new Vector3().crossVectors(fwd, rawUp)
    if (rawSide.lengthSq() < 1e-5) rawSide.set(1, 0, 0)
    else rawSide.normalize()
  } else {
    rawSide = new Vector3().crossVectors(fwd, UP)
    if (rawSide.lengthSq() < 1e-5) {
      rawSide = new Vector3().crossVectors(fwd, new Vector3(1, 0, 0))
      if (rawSide.lengthSq() < 1e-5) rawSide.set(1, 0, 0)
    }
    rawSide.normalize()
    rawUp = new Vector3().crossVectors(rawSide, fwd).normalize()
  }
  const side = rawSide.clone().multiplyScalar(Math.cos(rollRad)).addScaledVector(rawUp, Math.sin(rollRad)).normalize()
  const up = new Vector3().crossVectors(side, fwd).normalize()

  const colCell = quadrant % 2
  const rowCell = Math.floor(quadrant / 2) % 2
  const u0 = colCell * 0.5 + 0.015, u1 = (colCell + 1) * 0.5 - 0.015
  const v0 = rowCell * 0.5 + 0.015, v1 = (rowCell + 1) * 0.5 - 0.015

  const colsU = segU + 1
  const rowsV = segV + 1
  const baseVert = buf.pos.length / 3
  const pts: Vector3[] = []

  for (let rv = 0; rv < rowsV; rv++) {
    const v = rv / segV
    const along = v * length
    const lift = Math.sin(Math.PI * v) * arch * length * 0.32 - v * v * droop * length * 0.42
    for (let cu = 0; cu < colsU; cu++) {
      const u = cu / segU
      const s = 2 * u - 1
      const cLift = cup * length * 0.22 * (s * s - 0.32) * Math.sin(Math.PI * v)
      const p = socket.clone()
        .addScaledVector(fwd, along)
        .addScaledVector(side, s * width * 0.5)
        .addScaledVector(up, lift + cLift)
      if (p.y < minY) p.y = minY
      pts.push(p)
    }
  }

  const skyBias = clusterNormal
    ? clusterNormal.clone().normalize()
    : surfN.clone().multiplyScalar(0.68).addScaledVector(UP, 0.42).normalize()
  const vA = new Vector3(), vB = new Vector3(), nL = new Vector3(), tmpC = new Color()
  for (let rv = 0; rv < rowsV; rv++) {
    const v = rv / segV
    tmpC.copy(colBase).lerp(colTip, v)
    for (let cu = 0; cu < colsU; cu++) {
      const u = cu / segU
      const p = pts[rv * colsU + cu]
      const pL = pts[rv * colsU + Math.max(0, cu - 1)]
      const pR = pts[rv * colsU + Math.min(segU, cu + 1)]
      const pD = pts[Math.max(0, rv - 1) * colsU + cu]
      const pU = pts[Math.min(segV, rv + 1) * colsU + cu]
      vA.subVectors(pR, pL)
      vB.subVectors(pU, pD)
      nL.crossVectors(vB, vA)
      if (nL.lengthSq() < 1e-8) nL.copy(up)
      else {
        nL.normalize()
        if (nL.dot(up) < 0) nL.negate()
      }
      nL.lerp(skyBias, normalSmooth)
      if (nL.lengthSq() < 1e-8) nL.copy(skyBias)
      else nL.normalize()

      buf.pos.push(p.x, p.y, p.z)
      buf.nor.push(nL.x, nL.y, nL.z)
      buf.uv.push(MathUtils.lerp(u0, u1, u), MathUtils.lerp(v0, v1, v))
      buf.col.push(Math.min(1.16, tmpC.r), Math.min(1.16, tmpC.g), Math.min(1.16, tmpC.b))
    }
  }

  for (let rv = 0; rv < segV; rv++) {
    for (let cu = 0; cu < segU; cu++) {
      const a = baseVert + rv * colsU + cu
      const b = a + 1
      const d = a + colsU
      const e = d + 1
      buf.idx.push(a, b, e, a, e, d)
    }
  }
}

/** Emits a 3D cupped 5-petal blossom quad sampling 1 quadrant of `vine-flowers-2x2.png`. */
function appendVineFlowerCard(
  buf: MeshBuf,
  center: Vector3,
  surfN: Vector3,
  size: number,
  cupDepth: number,
  spinRad: number,
  quadrant: number,
  colCenter: Color,
  colRim: Color,
  seg: number,
): void {
  const n = surfN.clone().multiplyScalar(0.75).addScaledVector(UP, 0.45).normalize()
  const ref = Math.abs(n.y) < 0.9 ? UP : new Vector3(1, 0, 0)
  const tU = new Vector3().crossVectors(ref, n).normalize()
  const tV = new Vector3().crossVectors(n, tU).normalize()
  const cs = Math.cos(spinRad), ss = Math.sin(spinRad)
  const axU = tU.clone().multiplyScalar(cs).addScaledVector(tV, ss)
  const axV = tV.clone().multiplyScalar(cs).addScaledVector(tU, -ss)

  const colCell = quadrant % 2
  const rowCell = Math.floor(quadrant / 2) % 2
  const u0 = colCell * 0.5 + 0.015, u1 = (colCell + 1) * 0.5 - 0.015
  const v0 = rowCell * 0.5 + 0.015, v1 = (rowCell + 1) * 0.5 - 0.015

  const stride = seg + 1
  const baseVert = buf.pos.length / 3
  const tmpC = new Color()
  for (let ry = 0; ry <= seg; ry++) {
    const ly = ry / seg
    const sy = ly * 2 - 1
    for (let rx = 0; rx <= seg; rx++) {
      const lx = rx / seg
      const sx = lx * 2 - 1
      const r2 = Math.min(1, (sx * sx + sy * sy) * 0.5)
      const lift = r2 * cupDepth
      const p = center.clone()
        .addScaledVector(axU, sx * size * 0.5)
        .addScaledVector(axV, sy * size * 0.5)
        .addScaledVector(n, lift)
      if (p.y < 0.008) p.y = 0.008
      const nv = n.clone()
        .addScaledVector(axU, sx * -0.18)
        .addScaledVector(axV, sy * -0.18)
        .normalize()
      tmpC.copy(colCenter).lerp(colRim, Math.sqrt(r2))
      buf.pos.push(p.x, p.y, p.z)
      buf.nor.push(nv.x, nv.y, nv.z)
      buf.uv.push(MathUtils.lerp(u0, u1, lx), MathUtils.lerp(v0, v1, ly))
      buf.col.push(Math.min(1.16, tmpC.r), Math.min(1.16, tmpC.g), Math.min(1.16, tmpC.b))
    }
  }
  for (let ry = 0; ry < seg; ry++) {
    for (let rx = 0; rx < seg; rx++) {
      const a = baseVert + ry * stride + rx
      const b = a + 1
      const d = a + stride
      const e = d + 1
      buf.idx.push(a, b, e, a, e, d)
    }
  }
}

interface LeafCandidate {
  socket: Vector3
  dir: Vector3
  surfN: Vector3
  length: number
  width: number
  arch: number
  droop: number
  cup: number
  rollRad: number
  quadrant: number
  colBase: Color
  colTip: Color
  priorityScore: number
  tieOrder: number
  normalSmooth?: number
  useWallFrame?: boolean
  clusterNormal?: Vector3
}

interface FlowerCandidate {
  center: Vector3
  surfN: Vector3
  size: number
  cupDepth: number
  spinRad: number
  quadrant: number
  colCenter: Color
  colRim: Color
  priorityScore: number
  tieOrder: number
}

function pickLeafQuadrant(style: VineStyle, r: number): number {
  if (style === 'mixed-creeper') {
    if (r < 0.45) return 2 // 5-lobed accent leaf
    if (r < 0.90) return r < 0.675 ? 0 : 1 // cordate leaves
    return 3 // ovate teal-friendly leaf
  }
  if (style === 'sparse-tendril') {
    if (r < 0.25) return 3 // teal-friendly accent leaf
    return r < 0.625 ? 0 : 1
  }
  // 'lush-ivy'
  if (r < 0.16) return 3
  if (r < 0.26) return 2
  return r < 0.63 ? 0 : 1
}

function generateAutoPaths(
  strandCount: number,
  stemRadius: number,
  stemTwist: number,
  surfaceClearance: number,
  hostIndex: HostMeshIndex | undefined,
  fallbackHeight: number,
  fallbackRadius: number,
  random: () => number,
): VinePathSpec[] {
  const count = Math.round(MathUtils.clamp(strandCount, 1, 6))
  const paths: VinePathSpec[] = []

  const hasHost = Boolean(hostIndex && hostIndex.triangleCount > 0)
  const bounds = hasHost ? hostIndex!.bounds : undefined
  const size = bounds ? bounds.getSize(new Vector3()) : new Vector3(fallbackRadius * 2, fallbackHeight, fallbackRadius * 2)
  const center = bounds ? hostIndex!.center.clone() : new Vector3(0, fallbackHeight * 0.5, 0)
  const minY = bounds ? bounds.min.y : 0
  const hSpan = Math.max(0.45, size.y)
  const rEst = Math.max(0.18, Math.hypot(size.x, size.z) * 0.5)
  const xzMin = Math.max(0.18, Math.min(size.x, size.z))
  const xzMax = Math.max(size.x, size.z)
  const isWallSlab = hasHost && xzMax / xzMin > 2.1

  const kPts = isWallSlab ? 12 : 16
  const clearanceOffset = stemRadius * (0.95 + surfaceClearance)

  // Estimate core trunk/base radius near the bottom 20% of the host so wide upper branches don't skew ray probes
  let rCore = Math.min(rEst, 0.55)
  if (hasHost && !isWallSlab) {
    const yBaseProbe = minY + Math.min(0.5, hSpan * 0.20)
    let rSum = 0
    let rHits = 0
    for (let a = 0; a < 8; a++) {
      const ang = (a / 8) * Math.PI * 2
      const pOut = new Vector3(center.x + Math.cos(ang) * (rEst + 0.6), yBaseProbe, center.z + Math.sin(ang) * (rEst + 0.6))
      const dirIn = new Vector3(-Math.cos(ang), 0, -Math.sin(ang))
      const h = hostIndex!.raycast(pOut, dirIn, rEst * 2.2 + 1.0)
      if (h) {
        rSum += Math.hypot(h.point.x - center.x, h.point.z - center.z)
        rHits++
      }
    }
    if (rHits > 0) rCore = MathUtils.clamp(rSum / rHits, 0.16, 0.95)
  }

  for (let s = 0; s < count; s++) {
    const controlPoints: [number, number, number][] = []
    const yStart = minY + 0.02 + random() * 0.04 * hSpan
    const yEnd = minY + hSpan * MathUtils.lerp(0.76, 0.94, random())

    if (isWallSlab && bounds) {
      // Broad wall slab: weave sinuously across the front (+Z) and back (-Z) faces
      const onXLong = size.x >= size.z
      const faceSign = s % 2 === 0 ? 1 : -1
      const faceSpan = (onXLong ? size.x : size.z) * 0.38
      const basePos = MathUtils.lerp(-faceSpan, faceSpan, count <= 1 ? 0.5 : s / (count - 1)) + (random() - 0.5) * 0.28
      const waveAmp = Math.min(faceSpan * 0.55, 0.25 + stemTwist * 0.35)
      const waveFreq = 1.25 + stemTwist * 1.1
      const phase = random() * Math.PI * 2
      const probeDist = (onXLong ? size.z : size.x) * 0.5 + 0.65

      for (let k = 0; k < kPts; k++) {
        const u = k / (kPts - 1)
        const y = MathUtils.lerp(yStart, yEnd, u)
        const lateral = MathUtils.clamp(
          basePos + Math.sin(u * Math.PI * waveFreq + phase) * waveAmp,
          -faceSpan * 1.1,
          faceSpan * 1.1,
        )
        const probe = onXLong
          ? new Vector3(center.x + lateral, y, center.z + faceSign * probeDist)
          : new Vector3(center.x + faceSign * probeDist, y, center.z + lateral)
        const target = onXLong
          ? new Vector3(center.x + lateral, y, center.z)
          : new Vector3(center.x, y, center.z + lateral)
        const inDir = target.clone().sub(probe).normalize()
        const hit = hostIndex!.raycast(probe, inDir, probeDist * 2.2) ?? hostIndex!.closestPoint(probe)
        const pt = hit
          ? hit.point.clone().addScaledVector(hit.normal, clearanceOffset)
          : probe
        controlPoints.push([
          Number(pt.x.toFixed(4)),
          Number(Math.max(minY + 0.01, pt.y).toFixed(4)),
          Number(pt.z.toFixed(4)),
        ])
      }
    } else {
      const az0 = (s / count) * Math.PI * 2 + (random() - 0.5) * 0.50
      const turnDir = s % 2 === 0 ? 1 : -1
      const turns = (0.75 + 0.70 * MathUtils.clamp(stemTwist, 0, 1.5)) * (0.85 + random() * 0.28)
      const dy = (yEnd - yStart) / (kPts - 1)

      let prevPt: Vector3 | undefined
      let prevN = new Vector3(Math.cos(az0), 0, Math.sin(az0))

      for (let k = 0; k < kPts; k++) {
        const u = k / (kPts - 1)
        const y = MathUtils.lerp(yStart, yEnd, u)
        const az = az0 + turnDir * turns * Math.PI * 2 * u + 0.22 * Math.sin(u * Math.PI * 2.4 + s)
        const cosA = Math.cos(az), sinA = Math.sin(az)

        if (hasHost) {
          let pt: Vector3
          if (k === 0 || !prevPt) {
            const probe = new Vector3(center.x + cosA * (rCore + 0.85), y, center.z + sinA * (rCore + 0.85))
            const inDir = new Vector3(center.x - probe.x, 0, center.z - probe.z)
            if (inDir.lengthSq() < 1e-6) inDir.set(-cosA, 0, -sinA)
            else inDir.normalize()
            const hit = hostIndex!.raycast(probe, inDir, rCore * 2.5 + 1.4) ?? hostIndex!.closestPoint(probe)
            if (hit) {
              prevN = hit.normal.clone()
              pt = hit.point.clone().addScaledVector(hit.normal, clearanceOffset)
            } else {
              pt = new Vector3(center.x + cosA * fallbackRadius, y, center.z + sinA * fallbackRadius)
            }
          } else {
            // Sequential surface-hugging walk along the host trunk/surface (prevents chords across empty air)
            const wrapTan = new Vector3().crossVectors(UP, prevN)
            if (wrapTan.lengthSq() < 0.04) {
              wrapTan.set(-sinA, 0, cosA)
            } else {
              wrapTan.y = 0
              if (wrapTan.lengthSq() < 1e-6) wrapTan.set(-sinA, 0, cosA)
              else wrapTan.normalize()
            }
            const rLocal = MathUtils.clamp(Math.hypot(prevPt.x - center.x, prevPt.z - center.z), 0.16, 0.55)
            const arcStep = turnDir * (turns * Math.PI * 2 * rLocal) / (kPts - 1)
            const cand = prevPt.clone()
              .addScaledVector(UP, dy)
              .addScaledVector(wrapTan, arcStep * (0.88 + 0.24 * Math.sin(u * Math.PI * 2 + s)))
              .addScaledVector(prevN, 0.015)

            const snapRadius = Math.max(0.45, Math.hypot(dy, arcStep) * 2.4)
            const hit = hostIndex!.closestPoint(cand, snapRadius) ?? hostIndex!.closestPoint(cand)
            if (hit) {
              prevN = hit.normal.clone()
              pt = hit.point.clone().addScaledVector(hit.normal, clearanceOffset)
            } else {
              pt = cand
            }
          }
          prevPt = pt.clone()
          controlPoints.push([
            Number(pt.x.toFixed(4)),
            Number(Math.max(minY + 0.01, pt.y).toFixed(4)),
            Number(pt.z.toFixed(4)),
          ])
        } else {
          const rCyl = fallbackRadius * (1 + 0.16 * Math.exp(-(y - minY) * 2.4))
          controlPoints.push([
            Number((cosA * rCyl).toFixed(4)),
            Number(Math.max(minY + 0.01, y).toFixed(4)),
            Number((sinA * rCyl).toFixed(4)),
          ])
        }
      }
    }

    paths.push({
      id: s + 1,
      controlPoints,
      radiusScale: Number(MathUtils.lerp(0.86, 1.14, s === 0 ? 1 : random()).toFixed(3)),
      autoGenerated: true,
    })
  }

  return paths
}

interface TopProfileSample {
  lat: number
  topY: number
  frontOut: number
  normal: Vector3
}

export interface ArchitecturalOpeningInfo {
  minLat: number
  maxLat: number
  centerLat: number
  halfW: number
  minY: number
  topY: number
}

export interface ArchitecturalHostInfo {
  isFacade: boolean
  bounds: Box3
  center: Vector3
  size: Vector3
  minY: number
  maxY: number
  hSpan: number
  latAxis: Vector3
  outAxis: Vector3
  centerLat: number
  halfW: number
  halfD: number
  wallMinLat: number
  wallMaxLat: number
  wallHalfW: number
  maxOut: number
  frontPlaneOut: number
  isPitchedGable: boolean
  apexY: number
  eaveY: number
  topProfile: TopProfileSample[]
  opening?: ArchitecturalOpeningInfo
  pointAt(lat: number, y: number, outCoord: number): Vector3
  raycastFront(lat: number, y: number): HostSurfaceHit | undefined
  sampleTopProfile(lat: number): { topY: number; frontOut: number; normal: Vector3 }
  isRecessedOpening(lat: number, y: number): boolean
}

export function analyzeArchitecturalHost(hostIndex: HostMeshIndex): ArchitecturalHostInfo {
  const bounds = hostIndex.bounds.clone()
  const size = bounds.getSize(new Vector3())
  const center = hostIndex.center.clone()
  const minY = bounds.min.y
  const maxY = bounds.max.y
  const hSpan = Math.max(0.45, size.y)

  const xLong = size.x >= size.z * 1.45
  const zLong = !xLong && size.z >= size.x * 1.45
  const isFacade = xLong || zLong

  const latAxis = xLong ? new Vector3(1, 0, 0) : zLong ? new Vector3(0, 0, 1) : new Vector3(1, 0, 0)
  const outAxis = xLong ? new Vector3(0, 0, 1) : zLong ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1)
  const inDir = outAxis.clone().negate()
  const centerLat = center.dot(latAxis)
  const halfW = Math.max(0.25, (xLong ? size.x : size.z) * 0.5)
  const halfD = Math.max(0.15, (xLong ? size.z : size.x) * 0.5)
  const maxOut = xLong ? bounds.max.z : bounds.max.x
  const minOut = xLong ? bounds.min.z : bounds.min.x
  const rayStartOut = maxOut + 0.75
  const rayMaxDist = Math.max(1.5, (maxOut - minOut) + 1.6)

  const pointAt = (lat: number, y: number, outCoord: number): Vector3 =>
    new Vector3()
      .addScaledVector(latAxis, centerLat + lat)
      .addScaledVector(UP, y)
      .addScaledVector(outAxis, outCoord)

  const raycastFront = (lat: number, y: number): HostSurfaceHit | undefined =>
    hostIndex.raycast(pointAt(lat, y, rayStartOut), inDir, rayMaxDist)

  // 1. Reference main wall plane via 7x5 inward ray grid (65th percentile)
  const frontHits: number[] = []
  for (let ix = 0; ix < 7; ix++) {
    const lat = MathUtils.lerp(-0.82 * halfW, 0.82 * halfW, ix / 6)
    for (let iy = 0; iy < 5; iy++) {
      const y = minY + MathUtils.lerp(0.18, 0.65, iy / 4) * hSpan
      const hit = raycastFront(lat, y)
      if (hit) frontHits.push(hit.point.dot(outAxis))
    }
  }
  frontHits.sort((a, b) => a - b)
  const frontPlaneOut = frontHits.length > 0
    ? frontHits[Math.floor((frontHits.length - 1) * 0.65)]
    : maxOut

  const openRayStart = Math.max(maxOut, frontPlaneOut) + 0.75
  const isRecessedOpening = (lat: number, y: number): boolean => {
    const hit = hostIndex.raycast(pointAt(lat, y, openRayStart), inDir, rayMaxDist)
    return !hit || hit.point.dot(outAxis) < frontPlaneOut - 0.055
  }

  // 2. Measure actual solid wall lateral span (distinguishes wall piers from wider overhanging roof eaves)
  let wallMinLat = Infinity
  let wallMaxLat = -Infinity
  if (isFacade) {
    for (let c = 0; c < 25; c++) {
      const lat = MathUtils.lerp(-0.98 * halfW, 0.98 * halfW, c / 24)
      let solid = false
      for (const yf of [0.34, 0.50]) {
        const hit = raycastFront(lat, minY + yf * hSpan)
        if (hit && hit.point.dot(outAxis) >= frontPlaneOut - 0.055) {
          solid = true
          break
        }
      }
      if (solid) {
        if (lat < wallMinLat) wallMinLat = lat
        if (lat > wallMaxLat) wallMaxLat = lat
      }
    }
  }
  if (!Number.isFinite(wallMinLat) || !Number.isFinite(wallMaxLat) || wallMaxLat - wallMinLat < 0.4) {
    wallMinLat = -0.88 * halfW
    wallMaxLat = 0.88 * halfW
  }
  const wallHalfW = Math.max(0.35, Math.min(halfW, (wallMaxLat - wallMinLat) * 0.5))

  // 3. Top roofline / gable profile (17 samples across [-0.92*halfW, +0.92*halfW])
  const nProf = 17
  const rawProfile: (TopProfileSample | undefined)[] = []
  for (let i = 0; i < nProf; i++) {
    const lat = MathUtils.lerp(-0.92 * halfW, 0.92 * halfW, i / (nProf - 1))
    let found: TopProfileSample | undefined
    for (let y = maxY - 0.02; y >= minY + 0.25 * hSpan; y -= 0.06) {
      const hit = raycastFront(lat, y)
      if (hit) {
        found = {
          lat,
          topY: y,
          frontOut: hit.point.dot(outAxis),
          normal: hit.normal.clone(),
        }
        break
      }
    }
    rawProfile.push(found)
  }
  const topProfile: TopProfileSample[] = []
  for (let i = 0; i < nProf; i++) {
    const cur = rawProfile[i]
    if (cur) {
      topProfile.push(cur)
      continue
    }
    const lat = MathUtils.lerp(-0.92 * halfW, 0.92 * halfW, i / (nProf - 1))
    let fallback: TopProfileSample | undefined
    for (let d = 1; d < nProf; d++) {
      if (i - d >= 0 && rawProfile[i - d]) { fallback = rawProfile[i - d]; break }
      if (i + d < nProf && rawProfile[i + d]) { fallback = rawProfile[i + d]; break }
    }
    topProfile.push({
      lat,
      topY: fallback ? fallback.topY : minY + 0.72 * hSpan,
      frontOut: fallback ? fallback.frontOut : frontPlaneOut,
      normal: fallback ? fallback.normal.clone() : outAxis.clone(),
    })
  }

  const sampleTopProfile = (lat: number): { topY: number; frontOut: number; normal: Vector3 } => {
    if (lat <= topProfile[0].lat) {
      return { topY: topProfile[0].topY, frontOut: topProfile[0].frontOut, normal: topProfile[0].normal.clone() }
    }
    const last = topProfile[topProfile.length - 1]
    if (lat >= last.lat) {
      return { topY: last.topY, frontOut: last.frontOut, normal: last.normal.clone() }
    }
    for (let i = 0; i < topProfile.length - 1; i++) {
      const a = topProfile[i]
      const b = topProfile[i + 1]
      if (lat >= a.lat && lat <= b.lat) {
        const f = MathUtils.clamp((lat - a.lat) / Math.max(1e-6, b.lat - a.lat), 0, 1)
        const n = a.normal.clone().lerp(b.normal, f)
        if (n.lengthSq() < 1e-6) n.copy(outAxis)
        else n.normalize()
        return {
          topY: MathUtils.lerp(a.topY, b.topY, f),
          frontOut: MathUtils.lerp(a.frontOut, b.frontOut, f),
          normal: n,
        }
      }
    }
    return { topY: maxY - 0.08, frontOut: frontPlaneOut, normal: outAxis.clone() }
  }

  const apexY = sampleTopProfile(0).topY
  const leftEaveY = sampleTopProfile(-0.85 * halfW).topY
  const rightEaveY = sampleTopProfile(0.85 * halfW).topY
  const eaveY = Math.min(leftEaveY, rightEaveY)
  const isPitchedGable = isFacade && (apexY - eaveY > 0.35)

  // 4. Estimate central recessed window / opening span in y in [0.20H, 0.72H]
  let opening: ArchitecturalOpeningInfo | undefined
  if (isFacade && wallMaxLat - wallMinLat >= 0.8) {
    const cols = 21
    const rows = 15
    const latLo = wallMinLat + 0.10
    const latHi = wallMaxLat - 0.10
    const yLo = minY + 0.20 * hSpan
    const yHi = minY + 0.72 * hSpan
    const lats: number[] = []
    const ys: number[] = []
    for (let c = 0; c < cols; c++) lats.push(MathUtils.lerp(latLo, latHi, c / (cols - 1)))
    for (let r = 0; r < rows; r++) ys.push(MathUtils.lerp(yLo, yHi, r / (rows - 1)))

    const recessed: boolean[][] = Array.from({ length: rows }, (_, r) =>
      Array.from({ length: cols }, (_, c) => isRecessedOpening(lats[c], ys[r])),
    )
    // Interior recessed cells must have solid wall on BOTH left and right in the same row
    const interior: boolean[][] = Array.from({ length: rows }, () => Array<boolean>(cols).fill(false))
    for (let r = 0; r < rows; r++) {
      let firstSolid = -1
      let lastSolid = -1
      for (let c = 0; c < cols; c++) {
        if (!recessed[r][c]) {
          if (firstSolid < 0) firstSolid = c
          lastSolid = c
        }
      }
      if (firstSolid >= 0 && lastSolid > firstSolid + 1) {
        for (let c = firstSolid + 1; c < lastSolid; c++) {
          if (recessed[r][c]) interior[r][c] = true
        }
      }
    }

    const visited: boolean[][] = Array.from({ length: rows }, () => Array<boolean>(cols).fill(false))
    let bestComp: [number, number][] = []
    const dirs: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]]
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (!interior[r][c] || visited[r][c]) continue
        const comp: [number, number][] = []
        const q: [number, number][] = [[r, c]]
        visited[r][c] = true
        while (q.length > 0) {
          const [cr, cc] = q.pop()!
          comp.push([cr, cc])
          for (const [dr, dc] of dirs) {
            const nr = cr + dr
            const nc = cc + dc
            if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && interior[nr][nc] && !visited[nr][nc]) {
              visited[nr][nc] = true
              q.push([nr, nc])
            }
          }
        }
        if (comp.length > bestComp.length) bestComp = comp
      }
    }

    if (bestComp.length >= 4) {
      let oMinLat = Infinity, oMaxLat = -Infinity, oMinY = Infinity, oTopY = -Infinity
      for (const [r, c] of bestComp) {
        if (lats[c] < oMinLat) oMinLat = lats[c]
        if (lats[c] > oMaxLat) oMaxLat = lats[c]
        if (ys[r] < oMinY) oMinY = ys[r]
        if (ys[r] > oTopY) oTopY = ys[r]
      }
      const stepLat = (latHi - latLo) / (cols - 1)
      const stepY = (yHi - yLo) / (rows - 1)
      oMinLat -= stepLat * 0.35
      oMaxLat += stepLat * 0.35
      oMinY -= stepY * 0.35
      oTopY += stepY * 0.35
      if (oMaxLat - oMinLat >= 0.22 && oTopY - oMinY >= 0.28) {
        opening = {
          minLat: oMinLat,
          maxLat: oMaxLat,
          centerLat: (oMinLat + oMaxLat) * 0.5,
          halfW: (oMaxLat - oMinLat) * 0.5,
          minY: oMinY,
          topY: oTopY,
        }
      }
    }
  }

  return {
    isFacade,
    bounds,
    center,
    size,
    minY,
    maxY,
    hSpan,
    latAxis,
    outAxis,
    centerLat,
    halfW,
    halfD,
    wallMinLat,
    wallMaxLat,
    wallHalfW,
    maxOut,
    frontPlaneOut,
    isPitchedGable,
    apexY,
    eaveY,
    topProfile,
    opening,
    pointAt,
    raycastFront,
    sampleTopProfile,
    isRecessedOpening,
  }
}

function generateArchitecturalIvyPaths(
  strandCount: number,
  growthMode: VineGrowthMode,
  drapeLength: number,
  avoidOpenings: boolean,
  stemRadius: number,
  stemTwist: number,
  surfaceClearance: number,
  hostIndex: HostMeshIndex | undefined,
  hostInfo: ArchitecturalHostInfo | undefined,
  fallbackHeight: number,
  fallbackRadius: number,
  random: () => number,
): VinePathSpec[] {
  const count = Math.round(MathUtils.clamp(strandCount, 1, 6))
  const drapeCount =
    growthMode === 'drape' ? count
      : growthMode === 'climb' ? 0
        : Math.max(1, Math.ceil(count * 0.5))
  const climbCount = count - drapeCount

  const hasHost = Boolean(hostIndex && hostIndex.triangleCount > 0 && hostInfo)
  const minY = hasHost ? hostInfo!.minY : 0
  const maxY = hasHost ? hostInfo!.maxY : fallbackHeight
  const hSpan = hasHost ? hostInfo!.hSpan : Math.max(0.45, fallbackHeight)
  const clearance = stemRadius * (0.95 + surfaceClearance)
  const paths: VinePathSpec[] = []
  let nextId = 1

  const toTuple = (pt: Vector3): [number, number, number] => [
    Number(pt.x.toFixed(4)),
    Number(Math.max(minY + 0.012, pt.y).toFixed(4)),
    Number(pt.z.toFixed(4)),
  ]

  if (hasHost && hostInfo!.isFacade) {
    const hi = hostInfo!
    const safeMinLat = hi.wallMinLat + 0.08
    const safeMaxLat = hi.wallMaxLat - 0.08
    const wallCenterLat = (hi.wallMinLat + hi.wallMaxLat) * 0.5

    const pushAvoidOpening = (lat: number, y: number, sidePref: number): number => {
      if (!avoidOpenings) return MathUtils.clamp(lat, safeMinLat, safeMaxLat)
      let outLat = MathUtils.clamp(lat, safeMinLat, safeMaxLat)
      const op = hi.opening
      if (op && y >= op.minY - 0.14 && y <= op.topY + 0.08) {
        const pad = 0.16
        if (outLat > op.minLat - pad && outLat < op.maxLat + pad) {
          const dir = sidePref !== 0 ? Math.sign(sidePref) : (outLat < op.centerLat ? -1 : 1)
          outLat = dir < 0 ? op.minLat - pad : op.maxLat + pad
        }
      }
      outLat = MathUtils.clamp(outLat, safeMinLat, safeMaxLat)
      if (hi.isRecessedOpening(outLat, y)) {
        const dir = sidePref !== 0 ? Math.sign(sidePref) : (outLat < (op?.centerLat ?? wallCenterLat) ? -1 : 1)
        for (let step = 1; step <= 8; step++) {
          const cand = MathUtils.clamp(outLat + dir * step * 0.075, safeMinLat, safeMaxLat)
          if (!hi.isRecessedOpening(cand, y)) {
            outLat = cand
            break
          }
        }
      }
      return outLat
    }

    const snapFacadePoint = (lat: number, y: number, clampFrontPlane = true): Vector3 => {
      const hit = hi.raycastFront(lat, y)
      if (hit) {
        const nOut = hit.normal.clone()
        if (nOut.dot(hi.outAxis) < 0.28) {
          nOut.lerp(hi.outAxis, 0.72).normalize()
        }
        const pt = hit.point.clone().addScaledVector(nOut, clearance)
        if (clampFrontPlane) {
          const outProj = pt.dot(hi.outAxis)
          const minFront = hi.frontPlaneOut + clearance
          if (outProj < minFront) {
            pt.addScaledVector(hi.outAxis, minFront - outProj)
          }
        }
        return pt
      }
      const probe = hi.pointAt(lat, y, hi.frontPlaneOut + 0.14)
      const cp = hostIndex!.closestPoint(probe, 1.2)
      if (cp) {
        const nOut = cp.normal.clone()
        if (nOut.dot(hi.outAxis) < 0.28) nOut.lerp(hi.outAxis, 0.72).normalize()
        return cp.point.clone().addScaledVector(nOut, clearance)
      }
      return hi.pointAt(lat, y, hi.frontPlaneOut + clearance)
    }

    // --- 1. Drape strands on architectural facade (top-down gable/eave cascades) ---
    const eaveH = Math.max(0.85, hi.eaveY - minY)
    const isBothMode = growthMode === 'both'
    const drapeScalePath = MathUtils.lerp(0.35, 1.15, MathUtils.clamp(drapeLength, 0, 1))

    for (let dIdx = 0; dIdx < drapeCount; dIdx++) {
      const controlPoints: [number, number, number][] = []
      if (hi.isPitchedGable) {
        if (dIdx === 0) {
          // Hero left gable mantle -> left window shoulder cascade (asymmetric, stops at upper/mid window shoulder)
          const startLat = MathUtils.lerp(0.22, 0.30, random()) * hi.wallHalfW
          const eaveTurnLat = -MathUtils.lerp(0.74, 0.84, random()) * hi.wallHalfW
          const pierLatBase = pushAvoidOpening(eaveTurnLat * 0.90, hi.eaveY - 0.50, -1)
          const shoulderDrop = isBothMode
            ? MathUtils.lerp(0.58, 0.92, random()) * drapeScalePath
            : MathUtils.lerp(0.92, 1.38, random()) * drapeScalePath
          const minDropY = isBothMode ? minY + eaveH * 0.56 : minY + eaveH * 0.38
          const dropEndY = Math.max(minDropY, hi.eaveY - shoulderDrop)

          const gablePts = 9
          for (let k = 0; k < gablePts; k++) {
            const u = k / (gablePts - 1)
            const lat = MathUtils.lerp(startLat, eaveTurnLat, u)
            const prof = hi.sampleTopProfile(lat)
            const y = prof.topY - MathUtils.lerp(0.08, 0.18, u) - Math.sin(u * Math.PI) * 0.05
            controlPoints.push(toTuple(snapFacadePoint(lat, y, true)))
          }
          const pierPts = 5
          const pierTopY = hi.sampleTopProfile(eaveTurnLat).topY - 0.18
          const swayPhase = random() * Math.PI * 2
          for (let k = 1; k <= pierPts; k++) {
            const u = k / pierPts
            const y = MathUtils.lerp(pierTopY, dropEndY, u)
            const rawLat = MathUtils.lerp(eaveTurnLat, pierLatBase, Math.min(1, u * 1.25))
              + Math.sin(u * Math.PI * 1.4 + swayPhase) * 0.06 * Math.sin(u * Math.PI)
            const lat = pushAvoidOpening(rawLat, y, -1)
            controlPoints.push(toTuple(snapFacadePoint(lat, y, true)))
          }
        } else if (dIdx === 1) {
          // Asymmetric right gable crown -> bushy mid-right eave shoulder swag (higher than left, breaks twin columns!)
          const startLat = -MathUtils.lerp(0.14, 0.22, random()) * hi.wallHalfW
          const midSlopeLat = MathUtils.lerp(0.36, 0.48, random()) * hi.wallHalfW
          const eaveOuterLat = MathUtils.lerp(0.76, 0.88, random()) * hi.wallHalfW
          const shoulderDrop = isBothMode
            ? MathUtils.lerp(0.34, 0.62, random()) * drapeScalePath
            : MathUtils.lerp(0.72, 1.18, random()) * drapeScalePath
          const minDropY = isBothMode ? minY + eaveH * 0.68 : minY + eaveH * 0.44
          const dropEndY = Math.max(minDropY, hi.eaveY - shoulderDrop)

          const gablePts = 7
          for (let k = 0; k < gablePts; k++) {
            const u = k / (gablePts - 1)
            const lat = MathUtils.lerp(startLat, midSlopeLat, u)
            const prof = hi.sampleTopProfile(lat)
            const y = prof.topY - MathUtils.lerp(0.16, 0.24, u)
            controlPoints.push(toTuple(snapFacadePoint(lat, y, true)))
          }
          // Sweep across right eave shoulder into a lush cantilevered swag above the right knee-brace
          const swagPts = 4
          for (let k = 1; k <= swagPts; k++) {
            const u = k / swagPts
            const lat = MathUtils.lerp(midSlopeLat, eaveOuterLat, u)
            const prof = hi.sampleTopProfile(lat)
            const y = Math.min(prof.topY - 0.14, hi.eaveY - 0.04 - 0.16 * Math.sin(u * Math.PI * 0.85))
            controlPoints.push(toTuple(snapFacadePoint(lat, y, true)))
          }
          const dropPts = 3
          const dropStartY = Math.min(hi.sampleTopProfile(eaveOuterLat).topY - 0.16, hi.eaveY - 0.12)
          for (let k = 1; k <= dropPts; k++) {
            const u = k / dropPts
            const y = MathUtils.lerp(dropStartY, dropEndY, u)
            const rawLat = eaveOuterLat - 0.14 * u + Math.sin(u * Math.PI) * 0.04
            const lat = pushAvoidOpening(rawLat, y, 1)
            controlPoints.push(toTuple(snapFacadePoint(lat, y, true)))
          }
        } else if (dIdx === 2) {
          // Thick triangular upper gable mantle hugging tightly beneath pitched fascia
          const spanL = MathUtils.lerp(0.56, 0.66, random()) * hi.wallHalfW
          const spanR = MathUtils.lerp(0.46, 0.58, random()) * hi.wallHalfW
          const kPts = 12
          for (let k = 0; k < kPts; k++) {
            const u = k / (kPts - 1)
            const lat = MathUtils.lerp(-spanL, spanR, u)
            const prof = hi.sampleTopProfile(lat)
            const archDrop = MathUtils.lerp(0.20, 0.38, 1 - Math.abs(2 * u - 1) * 0.45)
            const y = prof.topY - archDrop
            controlPoints.push(toTuple(snapFacadePoint(lat, y, true)))
          }
        } else {
          // Asymmetric mid-eave shoulder cluster framing window flank (never a full-height vertical post)
          const side = dIdx % 2 === 1 ? 1 : -1
          const latStart = side * MathUtils.lerp(0.26, 0.42, random()) * hi.wallHalfW
          const latOuter = side * MathUtils.lerp(0.68, 0.84, random()) * hi.wallHalfW
          const shoulderDrop = MathUtils.lerp(0.55, 1.05, random()) * drapeScalePath
          const dropEndY = Math.max(minY + eaveH * 0.46, hi.eaveY - shoulderDrop)
          const eavePts = 6
          for (let k = 0; k < eavePts; k++) {
            const u = k / (eavePts - 1)
            const lat = MathUtils.lerp(latStart, latOuter, u)
            const prof = hi.sampleTopProfile(lat)
            const y = Math.min(prof.topY - 0.14, hi.eaveY + 0.20 * (1 - u))
            controlPoints.push(toTuple(snapFacadePoint(lat, y, true)))
          }
          const dropPts = 4
          const dropTopY = Math.min(hi.sampleTopProfile(latOuter).topY - 0.16, hi.eaveY - 0.04)
          for (let k = 1; k <= dropPts; k++) {
            const u = k / dropPts
            const y = MathUtils.lerp(dropTopY, dropEndY, u)
            const rawLat = latOuter - side * (0.08 * u) + Math.sin(u * Math.PI + dIdx) * 0.05
            const lat = pushAvoidOpening(rawLat, y, side)
            controlPoints.push(toTuple(snapFacadePoint(lat, y, true)))
          }
        }
      } else {
        // Flat eave / coping facade: traverse horizontally along top overhang, then cascade downward on +outAxis
        const slot = drapeCount <= 1 ? 0 : MathUtils.lerp(-0.74, 0.74, dIdx / (drapeCount - 1))
        const dirSign = slot < 0 ? -1 : 1
        const startLat = MathUtils.clamp(slot * hi.wallHalfW - dirSign * 0.22, safeMinLat, safeMaxLat)
        const turnLat = MathUtils.clamp(slot * hi.wallHalfW + dirSign * MathUtils.lerp(0.28, 0.56, random()), safeMinLat, safeMaxLat)
        const topY = hi.sampleTopProfile(startLat).topY - (0.05 + random() * 0.05)
        const dropEndY = Math.max(
          minY + 0.36,
          topY - (0.34 + 0.46 * MathUtils.clamp(drapeLength, 0, 1)) * hSpan * MathUtils.lerp(0.75, 1.02, random()),
        )
        const topPts = 5
        for (let k = 0; k < topPts; k++) {
          const u = k / (topPts - 1)
          const lat = MathUtils.lerp(startLat, turnLat, u)
          const y = hi.sampleTopProfile(lat).topY - MathUtils.lerp(0.06, 0.12, u)
          controlPoints.push(toTuple(snapFacadePoint(lat, y, true)))
        }
        const dropPts = 7
        const swayPhase = random() * Math.PI * 2
        for (let k = 1; k <= dropPts; k++) {
          const u = k / dropPts
          const y = MathUtils.lerp(topY - 0.12, dropEndY, u)
          const rawLat = turnLat + Math.sin(u * Math.PI * 1.5 + swayPhase) * 0.09
          const lat = pushAvoidOpening(rawLat, y, dirSign)
          controlPoints.push(toTuple(snapFacadePoint(lat, y, true)))
        }
      }

      paths.push({
        id: nextId++,
        controlPoints,
        radiusScale: Number(MathUtils.lerp(0.88, 1.12, dIdx === 0 ? 0.9 : random()).toFixed(3)),
        autoGenerated: true,
        role: 'drape',
      })
    }

    // --- 2. Climb strands on architectural facade (bottom-heavy rising wall creepers) ---
    const climbSlotFracs =
      climbCount === 1 ? [0.74]
        : climbCount === 2 ? [-0.74, 0.78]
          : climbCount === 3 ? [-0.80, 0.58, 0.84]
            : [-0.84, -0.58, 0.58, 0.84, -0.70, 0.70]
    const localTop = hi.isPitchedGable ? hi.eaveY : (maxY - 0.14)
    const climbSpanY = Math.max(0.75, localTop - minY)

    for (let cIdx = 0; cIdx < climbCount; cIdx++) {
      const slotFrac = climbSlotFracs[cIdx % climbSlotFracs.length]
      const side = slotFrac < 0 ? -1 : 1
      const yStart = minY + 0.02 + random() * 0.04
      // Asymmetric Mondstadt silhouette: in 'both' mode keep left compact (~45-55%) & right vigorous (~68-80%)
      // so cream plaster & curved walnut knee-braces breathe cleanly between crown and creepers
      const climbFrac = isBothMode
        ? (cIdx % 2 === 0 ? MathUtils.lerp(0.45, 0.55, random()) : MathUtils.lerp(0.68, 0.80, random()))
        : (cIdx % 2 === 0 ? MathUtils.lerp(0.54, 0.68, random()) : MathUtils.lerp(0.72, 0.86, random()))
      const yEnd = Math.min(localTop - 0.10, minY + climbSpanY * climbFrac)
      const baseLat = pushAvoidOpening(slotFrac * hi.wallHalfW + (random() - 0.5) * 0.08, yStart + 0.4, side)
      const waveAmp = Math.min(hi.wallHalfW * 0.14, 0.09 + stemTwist * 0.09)
      const waveFreq = 1.45 + random() * 0.55
      const phase = random() * Math.PI * 2
      const kPts = 12
      const controlPoints: [number, number, number][] = []

      for (let k = 0; k < kPts; k++) {
        const u = k / (kPts - 1)
        const y = MathUtils.lerp(yStart, yEnd, u)
        // Gently lean slightly toward outer timber corner or inward arch curve
        const drift = -side * 0.06 * Math.sin(u * Math.PI * 0.85)
        const rawLat = baseLat + drift + Math.sin(u * Math.PI * waveFreq + phase) * waveAmp * Math.sin(u * Math.PI * 0.9)
        const lat = pushAvoidOpening(rawLat, y, side)
        controlPoints.push(toTuple(snapFacadePoint(lat, y, true)))
      }

      paths.push({
        id: nextId++,
        controlPoints,
        radiusScale: Number(MathUtils.lerp(0.86, 1.12, random()).toFixed(3)),
        autoGenerated: true,
        role: 'climb',
      })
    }

    return paths
  }

  // --- Non-facade hosts (pillar, tree, rock, none): top-down drapes & bottom-up climbs ---
  const center = hasHost ? hostInfo!.center : new Vector3(0, fallbackHeight * 0.5, 0)
  const rEst = hasHost ? Math.max(0.18, Math.hypot(hostInfo!.size.x, hostInfo!.size.z) * 0.5) : fallbackRadius
  let rCore = Math.min(rEst, 0.55)
  if (hasHost) {
    const yBaseProbe = minY + Math.min(0.5, hSpan * 0.22)
    let rSum = 0
    let rHits = 0
    for (let a = 0; a < 8; a++) {
      const ang = (a / 8) * Math.PI * 2
      const pOut = new Vector3(center.x + Math.cos(ang) * (rEst + 0.6), yBaseProbe, center.z + Math.sin(ang) * (rEst + 0.6))
      const h = hostIndex!.raycast(pOut, new Vector3(-Math.cos(ang), 0, -Math.sin(ang)), rEst * 2.2 + 1.0)
      if (h) {
        rSum += Math.hypot(h.point.x - center.x, h.point.z - center.z)
        rHits++
      }
    }
    if (rHits > 0) rCore = MathUtils.clamp(rSum / rHits, 0.16, 0.95)
  }

  const buildRadialStrand = (idx: number, total: number, role: 'drape' | 'climb'): VinePathSpec => {
    const kPts = 14
    const az0 = (idx / Math.max(1, total)) * Math.PI * 2 + (role === 'drape' ? 0.35 : 0) + (random() - 0.5) * 0.42
    const turnDir = idx % 2 === 0 ? 1 : -1
    const turns = (role === 'drape' ? 0.42 : 0.72) + 0.45 * MathUtils.clamp(stemTwist, 0, 1.5)
    const yStart = role === 'drape'
      ? minY + hSpan * MathUtils.lerp(0.85, 0.96, random())
      : minY + 0.02 + random() * 0.04 * hSpan
    const yEnd = role === 'drape'
      ? minY + hSpan * MathUtils.lerp(0.46, 0.18, MathUtils.clamp(drapeLength, 0, 1) * (0.78 + random() * 0.22))
      : minY + hSpan * MathUtils.lerp(0.68, 0.90, random())
    const dy = (yEnd - yStart) / (kPts - 1)
    const controlPoints: [number, number, number][] = []
    let prevPt: Vector3 | undefined
    let prevN = new Vector3(Math.cos(az0), 0, Math.sin(az0))

    for (let k = 0; k < kPts; k++) {
      const u = k / (kPts - 1)
      const y = MathUtils.lerp(yStart, yEnd, u)
      const az = az0 + turnDir * turns * Math.PI * 2 * u + 0.18 * Math.sin(u * Math.PI * 2.2 + idx)
      const cosA = Math.cos(az)
      const sinA = Math.sin(az)

      if (hasHost) {
        let pt: Vector3
        if (k === 0 || !prevPt) {
          const probe = new Vector3(center.x + cosA * (rCore + 0.85), y, center.z + sinA * (rCore + 0.85))
          const inD = new Vector3(center.x - probe.x, 0, center.z - probe.z)
          if (inD.lengthSq() < 1e-6) inD.set(-cosA, 0, -sinA)
          else inD.normalize()
          const hit = hostIndex!.raycast(probe, inD, rCore * 2.5 + 1.4) ?? hostIndex!.closestPoint(probe)
          if (hit) {
            prevN = hit.normal.clone()
            pt = hit.point.clone().addScaledVector(hit.normal, clearance)
          } else {
            pt = new Vector3(center.x + cosA * fallbackRadius, y, center.z + sinA * fallbackRadius)
          }
        } else {
          const wrapTan = new Vector3().crossVectors(UP, prevN)
          if (wrapTan.lengthSq() < 0.04) wrapTan.set(-sinA, 0, cosA)
          else {
            wrapTan.y = 0
            if (wrapTan.lengthSq() < 1e-6) wrapTan.set(-sinA, 0, cosA)
            else wrapTan.normalize()
          }
          const rLocal = MathUtils.clamp(Math.hypot(prevPt.x - center.x, prevPt.z - center.z), 0.16, 0.55)
          const arcStep = turnDir * (turns * Math.PI * 2 * rLocal) / (kPts - 1)
          const cand = prevPt.clone()
            .addScaledVector(UP, dy)
            .addScaledVector(wrapTan, arcStep * (0.90 + 0.20 * Math.sin(u * Math.PI * 2 + idx)))
            .addScaledVector(prevN, 0.015)
          const snapRadius = Math.max(0.45, Math.hypot(dy, arcStep) * 2.4)
          const hit = hostIndex!.closestPoint(cand, snapRadius) ?? hostIndex!.closestPoint(cand)
          if (hit) {
            prevN = hit.normal.clone()
            pt = hit.point.clone().addScaledVector(hit.normal, clearance)
          } else {
            pt = cand
          }
        }
        prevPt = pt.clone()
        controlPoints.push(toTuple(pt))
      } else {
        const rCyl = fallbackRadius * (1 + 0.12 * Math.exp(-(y - minY) * 2.2))
        controlPoints.push(toTuple(new Vector3(cosA * rCyl, y, sinA * rCyl)))
      }
    }

    return {
      id: nextId++,
      controlPoints,
      radiusScale: Number(MathUtils.lerp(0.86, 1.12, random()).toFixed(3)),
      autoGenerated: true,
      role,
    }
  }

  for (let d = 0; d < drapeCount; d++) paths.push(buildRadialStrand(d, Math.max(1, drapeCount), 'drape'))
  for (let c = 0; c < climbCount; c++) paths.push(buildRadialStrand(c, Math.max(1, climbCount), 'climb'))
  return paths
}

export function buildVine(spec: TreeSpec, options: BuildVineOptions = {}): VineBuildResult {
  const vRaw = spec.vine ?? defaultVine
  const clampFinite = (val: number, lo: number, hi: number, fallback: number): number => {
    if (!Number.isFinite(val)) return fallback
    return MathUtils.clamp(val, lo, hi)
  }
  const resolvedGrowthMode: VineGrowthMode =
    vRaw.growthMode === 'drape' || vRaw.growthMode === 'climb' || vRaw.growthMode === 'both'
      ? vRaw.growthMode
      : defaultVine.growthMode
  const v = {
    ...vRaw,
    strandCount: Math.round(clampFinite(vRaw.strandCount, 1, 16, defaultVine.strandCount)),
    stemRadius: clampFinite(vRaw.stemRadius, 0.0025, 0.5, defaultVine.stemRadius),
    tipTaper: clampFinite(vRaw.tipTaper, 0.05, 1.5, defaultVine.tipTaper),
    stemTwist: clampFinite(vRaw.stemTwist, -6, 6, defaultVine.stemTwist),
    stemWobble: clampFinite(vRaw.stemWobble, 0, 2, defaultVine.stemWobble),
    wrapTightness: clampFinite(vRaw.wrapTightness, 0, 1, defaultVine.wrapTightness),
    surfaceClearance: clampFinite(vRaw.surfaceClearance, 0, 4, defaultVine.surfaceClearance),
    tendrilCount: Math.round(clampFinite(vRaw.tendrilCount, 0, 24, defaultVine.tendrilCount)),
    tendrilLength: clampFinite(vRaw.tendrilLength, 0.05, 2, defaultVine.tendrilLength),
    tendrilCurl: clampFinite(vRaw.tendrilCurl, 0, 2, defaultVine.tendrilCurl),
    leafSparsity: clampFinite(vRaw.leafSparsity, 0, 1, defaultVine.leafSparsity),
    leafSize: clampFinite(vRaw.leafSize, 0.02, 1, defaultVine.leafSize),
    leafSizeVariance: clampFinite(vRaw.leafSizeVariance, 0, 1, defaultVine.leafSizeVariance),
    clumpiness: clampFinite(vRaw.clumpiness, 0, 1, defaultVine.clumpiness),
    leafScaleEndRatio: clampFinite(vRaw.leafScaleEndRatio, 0.1, 2, defaultVine.leafScaleEndRatio),
    flowerDensity: clampFinite(vRaw.flowerDensity, 0, 1, defaultVine.flowerDensity),
    flowerSize: clampFinite(vRaw.flowerSize, 0.01, 0.5, defaultVine.flowerSize),
    tintVariance: clampFinite(vRaw.tintVariance, 0, 1, defaultVine.tintVariance),
    growthMode: resolvedGrowthMode,
    drapeLength: clampFinite(vRaw.drapeLength ?? defaultVine.drapeLength, 0, 1, defaultVine.drapeLength),
    layerDepth: clampFinite(vRaw.layerDepth ?? defaultVine.layerDepth, 0, 1.5, defaultVine.layerDepth),
    crownAccent: clampFinite(vRaw.crownAccent ?? defaultVine.crownAccent, 0, 1, defaultVine.crownAccent),
    avoidOpenings: vRaw.avoidOpenings === undefined ? defaultVine.avoidOpenings : Boolean(vRaw.avoidOpenings),
  }
  const isIvyCascade = v.style === 'ivy-cascade'
  const opt = spec.optimize
  const hostIndex = options.hostIndex && options.hostIndex.triangleCount > 0 ? options.hostIndex : undefined
  const hostInfo = isIvyCascade && hostIndex ? analyzeArchitecturalHost(hostIndex) : undefined
  const fallbackHeight = Number.isFinite(options.fallbackHeight) ? options.fallbackHeight! : 2.6
  const fallbackRadius = Number.isFinite(options.fallbackRadius) ? options.fallbackRadius! : 0.28

  const random = rng(seedFor(Number.isFinite(spec.seed) ? spec.seed : 1, 5107))

  const sanitizeControlPoints = (pts: unknown): [number, number, number][] => {
    if (!Array.isArray(pts)) return []
    const out: [number, number, number][] = []
    for (const pt of pts) {
      if (!Array.isArray(pt) || pt.length < 3) continue
      const x = pt[0], y = pt[1], z = pt[2]
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue
      if (out.length > 0) {
        const prev = out[out.length - 1]
        if (Math.hypot(x - prev[0], y - prev[1], z - prev[2]) < 1e-5) continue
      }
      out.push([x, y, z])
    }
    return out
  }

  const validInputPaths: VinePathSpec[] = []
  if (Array.isArray(v.paths)) {
    for (let idx = 0; idx < v.paths.length; idx++) {
      const p = v.paths[idx]
      const cleanPts = sanitizeControlPoints(p?.controlPoints)
      if (cleanPts.length < 2) continue
      const entry: VinePathSpec = {
        id: typeof p.id === 'number' && Number.isFinite(p.id) ? p.id : idx + 1,
        controlPoints: cleanPts,
        radiusScale: typeof p.radiusScale === 'number' && Number.isFinite(p.radiusScale) ? p.radiusScale : undefined,
        autoGenerated: p.autoGenerated,
      }
      if (p.role === 'climb' || p.role === 'drape') entry.role = p.role
      validInputPaths.push(entry)
    }
  }

  const resolvedPaths: VinePathSpec[] =
    validInputPaths.length > 0
      ? validInputPaths
      : isIvyCascade
        ? generateArchitecturalIvyPaths(
          v.strandCount,
          v.growthMode,
          v.drapeLength,
          v.avoidOpenings,
          v.stemRadius,
          v.stemTwist,
          v.surfaceClearance,
          hostIndex,
          hostInfo,
          fallbackHeight,
          fallbackRadius,
          random,
        )
        : generateAutoPaths(
          v.strandCount,
          v.stemRadius,
          v.stemTwist,
          v.surfaceClearance,
          hostIndex,
          fallbackHeight,
          fallbackRadius,
          random,
        )

  const stemBuf = makeBuf()
  const leafBuf = makeBuf()
  const flowerBuf = makeBuf()

  const stemBaseCol = new Color(v.stemColorBase)
  const stemTipCol = new Color(v.stemColorTip)
  const leafInnerCol = new Color(v.leafTintInner)
  const leafOuterCol = new Color(v.leafTintOuter)
  const tealAccentCol = new Color('#2d7a72')
  const flowerRimCol = new Color(v.flowerColor)
  const flowerCenterCol = new Color(v.flowerCenterColor).lerp(new Color('#ffffff'), 0.28)

  const radialSegs = isIvyCascade
    ? (opt.woodDetail < 0.45 ? 4 : opt.woodDetail < 0.75 ? 5 : 6)
    : (opt.woodDetail < 0.45 ? 4 : opt.woodDetail < 0.75 ? 6 : 8)
  const cardSegU = opt.flatCards ? 1 : 2
  const cardSegV = opt.flatCards ? 1 : 2

  const hostBounds = hostIndex?.bounds
  const hostCenter = hostIndex?.center ?? new Vector3(0, fallbackHeight * 0.5, 0)
  const hostSize = hostBounds ? hostBounds.getSize(new Vector3()) : new Vector3(fallbackRadius * 2, fallbackHeight, fallbackRadius * 2)
  const rEst = Math.max(0.2, Math.hypot(hostSize.x, hostSize.z) * 0.5)
  const maxProjDist = Math.max(1.4, rEst * 1.8)

  interface StrandData {
    spine: Vector3[]
    radii: number[]
    surfNormals: Vector3[]
    tangents: Vector3[]
    arcLen: number
    role: 'climb' | 'drape'
  }
  const strands: StrandData[] = []

  // 1. Primary stems: Catmull-Rom spline + wobble + catenary bridging + surface clinging + anti-clipping
  for (let sIdx = 0; sIdx < resolvedPaths.length; sIdx++) {
    const path = resolvedPaths[sIdx]
    const rawPts = path.controlPoints
      .filter(pt => Number.isFinite(pt[0]) && Number.isFinite(pt[1]) && Number.isFinite(pt[2]))
      .map(pt => new Vector3(pt[0], pt[1], pt[2]))
    if (rawPts.length < 2) continue

    const strandRole: 'climb' | 'drape' = path.role
      ?? (isIvyCascade
        ? (v.growthMode === 'drape'
          ? 'drape'
          : v.growthMode === 'climb'
            ? 'climb'
            : rawPts[0].y > rawPts[rawPts.length - 1].y + 0.15 ? 'drape' : 'climb')
        : 'climb')

    const curve = rawPts.length >= 3
      ? new CatmullRomCurve3(rawPts, false, 'centripetal', 0.5)
      : undefined
    const approxLen = curve ? curve.getLength() : rawPts[0].distanceTo(rawPts[1])
    const ringsPerMeter = isIvyCascade
      ? MathUtils.lerp(11.5, 4.5, MathUtils.clamp(opt.level, 0, 1))
      : MathUtils.lerp(18, 6, MathUtils.clamp(opt.level, 0, 1))
    const rings = Math.round(MathUtils.clamp(approxLen * ringsPerMeter, isIvyCascade ? 12 : 14, isIvyCascade ? 40 : 52))

    const spine: Vector3[] = []
    const radii: number[] = []
    const surfNormals: Vector3[] = []
    const crevices: number[] = []
    const rScale = path.radiusScale ?? 1.0
    const wobblePhase = random() * Math.PI * 2
    const wobbleFreq = 6.5 + random() * 4.5

    for (let i = 0; i < rings; i++) {
      const t = i / (rings - 1)
      const q = curve
        ? curve.getPoint(t)
        : rawPts[0].clone().lerp(rawPts[1], t)
      const tan = curve
        ? curve.getTangent(t).normalize()
        : rawPts[1].clone().sub(rawPts[0]).normalize()

      const r = Math.max(0.0025, v.stemRadius * rScale * MathUtils.lerp(1.0, v.tipTaper, Math.pow(t, 0.85)))
      radii.push(r)

      // Local segment fraction for catenary bridging sag when wrapTightness < 1
      const segPos = t * (rawPts.length - 1)
      const localT = segPos - Math.floor(segPos)
      const sagY = -(1 - v.wrapTightness) * 0.14 * Math.sin(Math.PI * localT)

      // Organic perpendicular wobble attenuated at endpoints
      const perpRef = Math.abs(tan.y) < 0.9 ? UP : new Vector3(1, 0, 0)
      const sideDir = new Vector3().crossVectors(tan, perpRef).normalize()
      const wobbleAmp = v.stemWobble * v.stemRadius * 2.2 * Math.sin(Math.PI * t)
      const qOrg = q.clone()
        .addScaledVector(sideDir, Math.sin(t * wobbleFreq + wobblePhase) * wobbleAmp)
      qOrg.y += sagY

      // Architectural opening avoidance along facade splines
      if (isIvyCascade && hostInfo?.isFacade && v.avoidOpenings && hostInfo.opening) {
        const op = hostInfo.opening
        const curLat = qOrg.clone().sub(hostInfo.center).dot(hostInfo.latAxis)
        if (
          strandRole === 'climb'
          && qOrg.y >= op.minY - 0.10
          && qOrg.y <= op.topY + 0.06
          && curLat > op.minLat - 0.12
          && curLat < op.maxLat + 0.12
        ) {
          const targetLat = curLat < op.centerLat ? op.minLat - 0.12 : op.maxLat + 0.12
          qOrg.addScaledVector(hostInfo.latAxis, targetLat - curLat)
        }
      }

      let surfN = isIvyCascade && hostInfo?.isFacade
        ? hostInfo.outAxis.clone()
        : new Vector3(qOrg.x - hostCenter.x, 0.18, qOrg.z - hostCenter.z)
      if (surfN.lengthSq() < 1e-6) surfN.set(0, 0, 1)
      else surfN.normalize()

      let pos = qOrg
      let creviceVal = 0
      if (hostIndex) {
        const hit = hostIndex.closestPoint(qOrg, maxProjDist)
        if (hit) {
          surfN = hit.normal.clone()
          const target = hit.point.clone().addScaledVector(hit.normal, r + v.surfaceClearance * v.stemRadius)
          pos = qOrg.clone().lerp(target, MathUtils.clamp(v.wrapTightness, 0, 1))
          if (v.wrapTightness > 0.15) {
            const postHit = hostIndex.closestPoint(pos, r * 3 + 0.25) ?? hit
            const signedD = pos.clone().sub(postHit.point).dot(postHit.normal)
            const minClear = r * 0.85 + v.surfaceClearance * v.stemRadius * 0.5
            if (signedD < minClear) {
              pos.copy(postHit.point).addScaledVector(postHit.normal, minClear)
            }
            surfN = postHit.normal.clone()
          }
          creviceVal = MathUtils.clamp(v.wrapTightness * 0.7, 0, 1)
        }
      }

      if (isIvyCascade && hostInfo?.isFacade) {
        if (surfN.dot(hostInfo.outAxis) < 0.28) {
          surfN.lerp(hostInfo.outAxis, 0.72).normalize()
        }
        const outProj = pos.dot(hostInfo.outAxis)
        const minFront = hostInfo.frontPlaneOut + r + v.surfaceClearance * v.stemRadius * 0.5
        if (outProj < minFront) {
          pos.addScaledVector(hostInfo.outAxis, minFront - outProj)
        }
      }

      if (pos.y < 0.008) pos.y = 0.008
      spine.push(pos)
      surfNormals.push(surfN)
      crevices.push(creviceVal)
    }

    const { tangents } = computeParallelTransportFrames(spine)
    appendParallelTransportTube(
      stemBuf,
      spine,
      radii,
      radialSegs,
      v.stemTwist,
      stemBaseCol,
      stemTipCol,
      crevices,
    )
    strands.push({ spine, radii, surfNormals, tangents, arcLen: approxLen, role: strandRole })
  }

  // 2. Secondary filaments: curling tendrils (legacy) OR architectural gravity streamers & searching shoots (ivy-cascade)
  const tendrilTotal = Math.round(MathUtils.clamp(v.tendrilCount, 0, 24) * MathUtils.lerp(1, 0.4, opt.cardReduction))
  const tendrilSpines: {
    spine: Vector3[]
    surfNormals: Vector3[]
    tangents: Vector3[]
    kind?: 'drape-streamer' | 'climb-shoot'
    isLowerPlume?: boolean
  }[] = []

  if (strands.length > 0 && tendrilTotal > 0) {
    if (isIvyCascade) {
      const D = MathUtils.clamp(v.layerDepth, 0.15, 1.5)
      const drapeStrands = strands.filter(st => st.role === 'drape')
      const climbStrands = strands.filter(st => st.role === 'climb')
      const drapeFilaments =
        drapeStrands.length === 0 ? 0
          : climbStrands.length === 0 ? tendrilTotal
            : Math.max(1, Math.min(tendrilTotal - 1, Math.round(tendrilTotal * 0.62)))
      const climbFilaments = tendrilTotal - drapeFilaments
      const tRings = opt.woodDetail < 0.5 ? 8 : 12
      const drapeScale = MathUtils.lerp(0.28, 1.24, MathUtils.clamp(v.drapeLength, 0, 1))
      const hostMinY = hostInfo ? hostInfo.minY : 0
      const isBothModeBuild = v.growthMode === 'both'

      // 2a. Variable-length vertical hanging gravity streamers on drape strands
      for (let di = 0; di < drapeFilaments; di++) {
        const st = drapeStrands[di % drapeStrands.length]
        const perStrandIdx = Math.floor(di / drapeStrands.length)
        const perStrandTot = Math.max(1, Math.ceil((drapeFilaments - (di % drapeStrands.length)) / drapeStrands.length))
        const tFrac = MathUtils.lerp(
          0.06,
          0.80,
          MathUtils.clamp((perStrandIdx + 0.25 + random() * 0.5) / perStrandTot, 0, 1),
        )
        const i0 = Math.min(st.spine.length - 1, Math.floor(tFrac * (st.spine.length - 1)))
        const rootPt = st.spine[i0].clone()
        const rootSurfN = st.surfNormals[i0].clone()
        const outN = hostInfo?.isFacade
          ? rootSurfN.clone().lerp(hostInfo.outAxis, 0.65).normalize()
          : rootSurfN.clone()
        const swayAxis = hostInfo?.isFacade
          ? hostInfo.latAxis.clone()
          : (() => {
            const c = new Vector3().crossVectors(UP, outN)
            return c.lengthSq() < 1e-6 ? new Vector3(1, 0, 0) : c.normalize()
          })()

        // Multi-harmonic feathered drop rhythm: hero / mid / short valance wisps
        const rhythm = di % 3
        let dropLen = (
          rhythm === 0 ? MathUtils.lerp(0.95, 1.56, random())
            : rhythm === 1 ? MathUtils.lerp(0.52, 0.88, random())
              : MathUtils.lerp(0.24, 0.48, random())
        ) * drapeScale

        // Attic-archlet & Gothic window framing when avoidOpenings is active
        if (v.avoidOpenings && hostInfo?.isFacade) {
          const rootLat = rootPt.clone().sub(hostInfo.center).dot(hostInfo.latAxis)
          const wallCenter = (hostInfo.wallMinLat + hostInfo.wallMaxLat) * 0.5
          // Center gable zone: cap into a short lush crown eyebrow framing ABOVE the attic archlet
          if (hostInfo.isPitchedGable && Math.abs(rootLat - wallCenter) < 0.48 && rootPt.y > hostInfo.eaveY + 0.10) {
            dropLen = Math.min(dropLen, MathUtils.lerp(0.25, 0.52, random()))
          } else if (hostInfo.opening) {
            const op = hostInfo.opening
            const distFromWin = Math.abs(rootLat - op.centerLat)
            if (distFromWin < op.halfW * 0.68 && rootPt.y > op.topY - 0.15) {
              const eyebrowDrop = Math.max(0.18, (rootPt.y - op.topY) + MathUtils.lerp(0.12, 0.30, random()))
              dropLen = Math.min(dropLen, eyebrowDrop)
            } else if (distFromWin >= op.halfW * 0.68 && distFromWin <= op.halfW * 1.65) {
              dropLen *= MathUtils.lerp(1.06, 1.24, random())
            }
          }
          // In 'both' mode, keep hanging tips cleanly in the upper/mid facade so plaster & knee-braces breathe
          if (isBothModeBuild && hostInfo.isPitchedGable) {
            const minTipY = rootLat >= 0 ? (hostMinY + 1.48) : (hostMinY + 1.24)
            const maxModeDrop = Math.max(0.22, rootPt.y - minTipY)
            dropLen = Math.min(dropLen, maxModeDrop)
          }
        }
        const maxGroundDrop = Math.max(0.16, rootPt.y - (hostMinY + 0.24))
        dropLen = MathUtils.clamp(dropLen, 0.16, maxGroundDrop)

        const swayAmp = MathUtils.lerp(0.028, 0.064, random()) * (di % 2 === 0 ? 1 : -1)
        const swayFreq = 1.15 + random() * 0.70
        const swayPhase = random() * Math.PI * 2
        const launchOut = 0.025 + 0.020 * D
        const peakOut = 0.055 + 0.130 * D

        const tSpine: Vector3[] = []
        const tSurfN: Vector3[] = []
        for (let k = 0; k < tRings; k++) {
          const kf = k / (tRings - 1)
          const cantilever = launchOut + peakOut * Math.sin(Math.min(1, kf * 1.35) * Math.PI * 0.55)
          const sway = Math.sin(kf * Math.PI * swayFreq + swayPhase) * swayAmp * kf
          const p = rootPt.clone()
            .addScaledVector(outN, cantilever)
            .addScaledVector(UP, -dropLen * Math.pow(kf, 1.04))
            .addScaledVector(swayAxis, sway)

          // Prevent hanging streamer from clipping behind plaster/sill/bargeboard
          if (hostIndex) {
            const hit = hostIndex.closestPoint(p, 0.25)
            if (hit) {
              const minC = 0.032 * D
              const d = p.clone().sub(hit.point).dot(hit.normal)
              if (d < minC) {
                p.addScaledVector(outN, minC - d)
              }
            }
          }
          if (hostInfo?.isFacade) {
            const minOutCoord = hostInfo.frontPlaneOut + 0.045 * D
            const curOut = p.dot(hostInfo.outAxis)
            if (curOut < minOutCoord) p.addScaledVector(hostInfo.outAxis, minOutCoord - curOut)
          }
          if (p.y < hostMinY + 0.04) p.y = hostMinY + 0.04
          tSpine.push(p)
          tSurfN.push(outN.clone())
        }

        // Taper & terminate the visible streamer stem at ~76% length so trailing sprigs form the airy tip (zero bare wires!)
        const stemEndIdx = Math.max(2, Math.min(tSpine.length, Math.round(tSpine.length * 0.76)))
        const stemSubSpine = tSpine.slice(0, stemEndIdx)
        const stemSubRadii: number[] = []
        for (let k = 0; k < stemSubSpine.length; k++) {
          const sf = stemSubSpine.length <= 1 ? 1 : k / (stemSubSpine.length - 1)
          stemSubRadii.push(MathUtils.lerp(0.0042, 0.0014, sf))
        }

        const { tangents: tTans } = computeParallelTransportFrames(tSpine)
        appendParallelTransportTube(
          stemBuf,
          stemSubSpine,
          stemSubRadii,
          4,
          v.stemTwist * 0.35,
          stemBaseCol.clone().lerp(stemTipCol, 0.42),
          stemTipCol,
        )
        tendrilSpines.push({ spine: tSpine, surfNormals: tSurfN, tangents: tTans, kind: 'drape-streamer' })
      }

      // 2b. Bottom-heavy climbing plume runners & outward-cantilevering searching side-shoots
      for (let ci = 0; ci < climbFilaments; ci++) {
        const st = climbStrands[ci % climbStrands.length]
        const isLowerPlume = (ci / Math.max(1, climbFilaments)) < 0.60
        const tFrac = isLowerPlume
          ? MathUtils.lerp(0.06, 0.45, random())
          : MathUtils.lerp(0.46, 0.88, random())
        const i0 = Math.min(st.spine.length - 1, Math.floor(tFrac * (st.spine.length - 1)))
        const rootPt = st.spine[i0].clone()
        const rootTan = st.tangents[i0].clone()
        const rootSurfN = st.surfNormals[i0].clone()
        const outN = hostInfo?.isFacade
          ? rootSurfN.clone().lerp(hostInfo.outAxis, 0.65).normalize()
          : rootSurfN.clone()
        let lat = new Vector3().crossVectors(UP, outN)
        if (lat.lengthSq() < 1e-6) lat.set(1, 0, 0)
        else lat.normalize()

        let sideSign = ci % 2 === 0 ? 1 : -1
        if (v.avoidOpenings && hostInfo?.isFacade && hostInfo.opening) {
          const rootLat = rootPt.clone().sub(hostInfo.center).dot(hostInfo.latAxis)
          // Angle shoots slightly away from the central window opening
          if (Math.abs(rootLat - hostInfo.opening.centerLat) < hostInfo.opening.halfW + 0.45) {
            const awaySign = rootLat < hostInfo.opening.centerLat ? -1 : 1
            if (lat.dot(hostInfo.latAxis) * awaySign < 0) sideSign = -1
            else sideSign = 1
          }
        }

        const shootAngleRad = MathUtils.degToRad(isLowerPlume ? MathUtils.lerp(24, 52, random()) : MathUtils.lerp(32, 65, random()))
        const shootLen = (isLowerPlume ? MathUtils.lerp(0.38, 0.72, random()) : MathUtils.lerp(0.24, 0.52, random()))
          * MathUtils.clamp(v.tendrilLength / 0.55, 0.55, 1.45)
        const baseDir = UP.clone().multiplyScalar(Math.cos(shootAngleRad))
          .addScaledVector(lat, sideSign * Math.sin(shootAngleRad))
          .addScaledVector(rootTan, 0.16)
          .normalize()

        const tSpine: Vector3[] = []
        const tRadii: number[] = []
        const tSurfN: Vector3[] = []
        const curPos = rootPt.clone()
        const stepLen = Math.max(0.025, shootLen / (tRings - 1))
        const curvePhase = random() * Math.PI * 2

        for (let k = 0; k < tRings; k++) {
          const kf = k / (tRings - 1)
          tSpine.push(curPos.clone())
          tRadii.push(MathUtils.lerp(0.0064, 0.0022, kf))
          tSurfN.push(outN.clone())

          if (k < tRings - 1) {
            const cantFrac = kf > 0.55 ? (kf - 0.55) / 0.45 : 0
            const stepDir = baseDir.clone()
              .addScaledVector(outN, 0.08 + cantFrac * (0.34 + 0.24 * D))
              .addScaledVector(UP, Math.sin(kf * Math.PI + curvePhase) * 0.18 + (isLowerPlume ? 0.14 : -0.06 * cantFrac))
              .normalize()
            curPos.addScaledVector(stepDir, stepLen * (1 - kf * 0.18))

            if (hostInfo?.isFacade && v.avoidOpenings && hostInfo.opening) {
              const op = hostInfo.opening
              const curLat = curPos.clone().sub(hostInfo.center).dot(hostInfo.latAxis)
              if (
                curPos.y >= op.minY - 0.08
                && curPos.y <= op.topY + 0.04
                && curLat > op.minLat - 0.10
                && curLat < op.maxLat + 0.10
              ) {
                const pushLat = curLat < op.centerLat ? op.minLat - 0.10 : op.maxLat + 0.10
                curPos.addScaledVector(hostInfo.latAxis, pushLat - curLat)
              }
            }

            if (hostIndex && kf < 0.55) {
              const hit = hostIndex.closestPoint(curPos, 0.28)
              if (hit) {
                const desired = hit.point.clone().addScaledVector(hit.normal, 0.014 + 0.022 * D)
                curPos.lerp(desired, 0.72)
              }
            }
            if (hostInfo?.isFacade) {
              const minOutCoord = hostInfo.frontPlaneOut + (0.018 + cantFrac * 0.11 * D)
              const curOut = curPos.dot(hostInfo.outAxis)
              if (curOut < minOutCoord) curPos.addScaledVector(hostInfo.outAxis, minOutCoord - curOut)
            }
            if (curPos.y < hostMinY + 0.02) curPos.y = hostMinY + 0.02
          }
        }

        const { tangents: tTans } = computeParallelTransportFrames(tSpine)
        appendParallelTransportTube(
          stemBuf,
          tSpine,
          tRadii,
          4,
          v.stemTwist * 0.4,
          stemBaseCol.clone().lerp(stemTipCol, 0.35),
          stemTipCol,
        )
        tendrilSpines.push({
          spine: tSpine,
          surfNormals: tSurfN,
          tangents: tTans,
          kind: 'climb-shoot',
          isLowerPlume,
        })
      }
    } else {
      const tRings = opt.woodDetail < 0.5 ? 6 : 9
      for (let ti = 0; ti < tendrilTotal; ti++) {
        const st = strands[ti % strands.length]
        const tFrac = MathUtils.lerp(0.18, 0.90, (ti + 0.35 + random() * 0.35) / Math.max(1, tendrilTotal))
        const idxF = MathUtils.clamp(tFrac * (st.spine.length - 1), 0, st.spine.length - 1.001)
        const i0 = Math.floor(idxF)
        const rootPt = st.spine[i0].clone()
        const rootTan = st.tangents[i0].clone()
        const rootSurfN = st.surfNormals[i0].clone()
        const rootR = st.radii[i0]
        const sideSign = ti % 2 === 0 ? 1 : -1
        const lat = new Vector3().crossVectors(rootTan, rootSurfN)
        if (lat.lengthSq() < 1e-6) lat.set(1, 0, 0)
        else lat.normalize()

        const launchDir = rootSurfN.clone().multiplyScalar(0.28)
          .addScaledVector(lat, sideSign * 0.84)
          .addScaledVector(UP, 0.34)
          .normalize()

        const tSpine: Vector3[] = []
        const tRadii: number[] = []
        const tSurfN: Vector3[] = []
        const stepLen = Math.max(0.025, v.tendrilLength / (tRings - 1))
        const curPos = rootPt.clone()
        const curDir = launchDir.clone()
        let curlAngle = 0
        const curlAxis = rootSurfN.clone()

        for (let k = 0; k < tRings; k++) {
          const kf = k / (tRings - 1)
          tSpine.push(curPos.clone())
          tRadii.push(Math.max(0.0022, rootR * MathUtils.lerp(0.55, 0.20, kf)))
          tSurfN.push(rootSurfN.clone())

          if (k < tRings - 1) {
            curlAngle = v.tendrilCurl * (0.28 + kf * 0.95) * sideSign
            curDir.applyAxisAngle(curlAxis, curlAngle)
            // Slight outward cantilever curl away from host near the tip
            curDir.addScaledVector(rootSurfN, kf * 0.22).addScaledVector(UP, -0.08 * kf).normalize()
            curPos.addScaledVector(curDir, stepLen * (1 - kf * 0.28))
            if (hostIndex && kf < 0.45 && v.wrapTightness > 0.3) {
              const hit = hostIndex.closestPoint(curPos, 0.25)
              if (hit) {
                const d = curPos.clone().sub(hit.point).dot(hit.normal)
                const minC = tRadii[k] + v.surfaceClearance * v.stemRadius * 0.5
                if (d < minC) {
                  curPos.copy(hit.point).addScaledVector(hit.normal, minC)
                }
              }
            }
            if (curPos.y < 0.01) curPos.y = 0.01
          }
        }

        const { tangents: tTans } = computeParallelTransportFrames(tSpine)
        appendParallelTransportTube(
          stemBuf,
          tSpine,
          tRadii,
          Math.max(4, radialSegs - 2),
          v.stemTwist * 0.5,
          stemBaseCol.clone().lerp(stemTipCol, 0.35),
          stemTipCol,
        )
        tendrilSpines.push({ spine: tSpine, surfNormals: tSurfN, tangents: tTans })
      }
    }
  }

  // 3. Pre-ranked Candidate Foliage & Flower Pools (100% independent of leafSparsity & flowerDensity!)
  const leafCandidates: LeafCandidate[] = []
  const flowerCandidates: FlowerCandidate[] = []
  let tieCounter = 0

  if (isIvyCascade) {
    const D = MathUtils.clamp(v.layerDepth, 0.15, 1.5)
    const minYRef = hostInfo ? hostInfo.minY : 0
    const hSpanRef = hostInfo ? hostInfo.hSpan : Math.max(0.45, fallbackHeight)
    // Warm-neutral cream-ivory VC for Q3 so red/orange amber-bud channels stay crisp & vivid
    const amberBaseCol = new Color('#f4efe2')
    const amberTipCol = new Color('#fffaf0')
    const drapeStrandTotal = strands.reduce((acc, st) => acc + (st.role === 'drape' ? 1 : 0), 0)
    const crownDensityNorm = drapeStrandTotal > 2 ? 0.62 : 1.0
    const q3Rate = v.crownAccent <= 0.001 ? 0 : Math.min(0.68, v.crownAccent * 1.15 * crownDensityNorm)

    const aspectForArchQuad = (q: number): number =>
      q === 0 ? 1.0 : q === 1 ? 0.96 : q === 2 ? 1.0 : 0.98

    const isBlockedByOpening = (pt: Vector3, allowEyebrow: boolean): boolean => {
      if (!v.avoidOpenings || !hostInfo?.isFacade || !hostInfo.opening) return false
      const op = hostInfo.opening
      const lat = pt.clone().sub(hostInfo.center).dot(hostInfo.latAxis)
      if (lat > op.minLat - 0.03 && lat < op.maxLat + 0.03) {
        const yCap = allowEyebrow ? op.topY - 0.34 : op.topY - 0.08
        if (pt.y >= op.minY - 0.05 && pt.y <= yCap) return true
      }
      return false
    }

    const addArchSprigCandidate = (
      layer: 1 | 2 | 3,
      anchor: Vector3,
      flowDir: Vector3,
      surfN: Vector3,
      latVec: Vector3,
      scaleFactor: number,
      heightNorm: number,
      allowQ3: boolean,
      sideSign: number,
      priorityScore: number,
      preOffset = false,
      allowEyebrow = false,
      forcedQuadrant?: number,
    ) => {
      let q: number
      if (forcedQuadrant !== undefined) {
        q = forcedQuadrant
      } else if (layer === 1) {
        q = random() < 0.65 ? 2 : 0
      } else if (layer === 2) {
        if (allowQ3 && q3Rate > 0 && random() < q3Rate) {
          q = 3
        } else {
          const r = random()
          q = r < 0.65 ? 0 : r < 0.85 ? 2 : 1
        }
      } else {
        q = random() < 0.72 ? 1 : 0
      }

      const baseOffset = preOffset
        ? MathUtils.lerp(0.012, 0.042, random()) * D
        : layer === 1
          ? MathUtils.lerp(0.020, 0.050, random()) * D
          : layer === 2
            ? MathUtils.lerp(0.055, 0.135, random()) * D
            : MathUtils.lerp(0.080, 0.215, random()) * D
      // Push Q3 amber-bud sprigs slightly forward on sunlit outer upper crown so golden buds read cleanly
      const offset = baseOffset + (q === 3 ? 0.035 * D : 0)

      const socket = anchor.clone().addScaledVector(surfN, offset)
      if (isBlockedByOpening(socket, allowEyebrow)) return

      const sizeVar = 1 + (random() - 0.5) * 2 * v.leafSizeVariance
      const layerScale =
        q === 3 ? MathUtils.lerp(1.12, 1.28, random())
          : layer === 1 ? MathUtils.lerp(1.14, 1.32, random())
            : layer === 2 ? MathUtils.lerp(0.96, 1.16, random())
              : preOffset ? MathUtils.lerp(0.84, 1.06, random()) : MathUtils.lerp(0.68, 0.96, random())
      const length = Math.max(0.048, v.leafSize * sizeVar * scaleFactor * layerScale)
      const width = length * aspectForArchQuad(q)

      const dir = new Vector3()
      let arch: number
      let droop: number
      let cup: number
      let rollRad: number
      if (layer === 1) {
        dir.copy(flowDir).multiplyScalar(0.78)
          .addScaledVector(surfN, 0.22)
          .addScaledVector(latVec, sideSign * (0.08 + random() * 0.16))
        arch = 0.12 + random() * 0.05
        droop = 0.04 + random() * 0.03
        cup = 0.12 + random() * 0.04
        rollRad = (random() - 0.5) * 0.28
      } else if (layer === 2) {
        dir.copy(surfN).multiplyScalar(0.45)
          .addScaledVector(flowDir, 0.45)
          .addScaledVector(latVec, sideSign * (0.14 + random() * 0.20))
        arch = 0.22 + random() * 0.06
        droop = 0.20 + random() * 0.10
        cup = 0.18 + random() * 0.06
        rollRad = (random() - 0.5) * 0.44
      } else {
        dir.copy(flowDir).multiplyScalar(0.74)
          .addScaledVector(surfN, 0.26)
          .addScaledVector(latVec, sideSign * (0.06 + random() * 0.16))
        arch = 0.24 + random() * 0.08
        droop = 0.26 + random() * 0.12
        cup = 0.14 + random() * 0.06
        rollRad = (random() - 0.5) * 0.36
      }
      if (dir.lengthSq() < 1e-6) dir.copy(surfN)
      else dir.normalize()

      const shadeJit = (random() - 0.5) * 2 * v.tintVariance
      let colBase: Color
      let colTip: Color
      if (q === 3) {
        colBase = amberBaseCol.clone()
        colTip = amberTipCol.clone()
        colBase.offsetHSL(shadeJit * 0.01, shadeJit * 0.015, shadeJit * 0.015)
        colTip.offsetHSL(shadeJit * 0.01, shadeJit * 0.015, shadeJit * 0.015)
      } else if (layer === 1) {
        const darkB = MathUtils.lerp(0.74, 0.86, random())
        const darkT = MathUtils.lerp(0.86, 0.98, random())
        colBase = leafInnerCol.clone().multiplyScalar(darkB).offsetHSL(0.015, 0.04, -0.02)
        colTip = leafInnerCol.clone().multiplyScalar(darkT).offsetHSL(0.010, 0.03, 0.0)
      } else if (layer === 2) {
        const midW = MathUtils.clamp(0.30 + heightNorm * 0.42 + (random() - 0.5) * 0.16, 0.14, 0.88)
        colBase = leafInnerCol.clone().lerp(leafOuterCol, midW * 0.60)
        colTip = leafInnerCol.clone().lerp(leafOuterCol, Math.min(1, midW * 0.96 + 0.08))
        colBase.offsetHSL(shadeJit * 0.03, shadeJit * 0.05, shadeJit * 0.04)
        colTip.offsetHSL(shadeJit * 0.03, shadeJit * 0.05, shadeJit * 0.04)
      } else {
        colBase = leafInnerCol.clone().lerp(leafOuterCol, 0.72)
        colTip = leafOuterCol.clone().multiplyScalar(MathUtils.lerp(1.04, 1.14, random()))
        colBase.offsetHSL(shadeJit * 0.025, shadeJit * 0.04, shadeJit * 0.03)
        colTip.offsetHSL(shadeJit * 0.025, shadeJit * 0.04, shadeJit * 0.03)
      }

      const lateralOut = latVec.clone().multiplyScalar(sideSign)
      const clusterNormal = surfN.clone().multiplyScalar(0.74)
        .addScaledVector(UP, 0.52)
        .addScaledVector(lateralOut, 0.22)
      if (clusterNormal.lengthSq() < 1e-6) clusterNormal.copy(surfN)
      else clusterNormal.normalize()

      const finalPriority = q === 3 ? Math.min(0.95, priorityScore + 0.14) : priorityScore

      leafCandidates.push({
        socket,
        dir,
        surfN: surfN.clone(),
        length,
        width,
        arch,
        droop,
        cup,
        rollRad,
        quadrant: q,
        colBase,
        colTip,
        priorityScore: finalPriority,
        tieOrder: tieCounter++,
        normalSmooth: 0.82,
        useWallFrame: true,
        clusterNormal,
      })
    }

    // 3a. Primary strand 3-layer foliage (thick triangular upper gable crowns & bottom-heavy climb plumes)
    for (let sIdx = 0; sIdx < strands.length; sIdx++) {
      const st = strands[sIdx]
      const isDrape = st.role === 'drape'
      const nNodes = Math.max(10, Math.min(34, Math.round(st.arcLen / 0.11)))
      const clumpPhase = random() * Math.PI * 2
      const clumpFreq = 2.0 + random() * 1.2

      for (let ni = 0; ni < nNodes; ni++) {
        const f = (ni + 0.5) / nNodes
        const idx = Math.min(st.spine.length - 1, Math.round(f * (st.spine.length - 1)))
        const pos = st.spine[idx]
        const surfN = st.surfNormals[idx]
        const tan = st.tangents[idx]
        let lat = new Vector3().crossVectors(tan, surfN)
        if (lat.lengthSq() < 1e-6) lat = hostInfo?.isFacade ? hostInfo.latAxis.clone() : new Vector3(1, 0, 0)
        else lat.normalize()

        const heightNorm = MathUtils.clamp((pos.y - minYRef) / hSpanRef, 0, 1)
        const wave = 0.5 + 0.5 * Math.sin(f * Math.PI * clumpFreq + clumpPhase)
        const clumpVal = MathUtils.lerp(0.72, Math.pow(wave, 1.55), MathUtils.clamp(v.clumpiness, 0, 1))
        const isGableCrown = isDrape && (
          (hostInfo?.isPitchedGable ? pos.y >= hostInfo.eaveY - 0.22 : heightNorm > 0.68)
        )
        const isSunlitUpperCrown = heightNorm > 0.65

        // Drape flows downward along cascade/gravity; climb flows upward along ascending plume
        const flowDir = isDrape
          ? tan.clone().multiplyScalar(0.42).addScaledVector(UP, -0.82).normalize()
          : tan.clone().multiplyScalar(0.72).addScaledVector(UP, 0.34).normalize()

        const isDenseZone = isDrape ? (isGableCrown || f < 0.60) : f < 0.44
        const taperScale = isDrape
          ? (isGableCrown ? MathUtils.lerp(1.12, 1.04, f * 0.7) : MathUtils.lerp(1.02, v.leafScaleEndRatio, Math.max(0, (f - 0.52) / 0.48)))
          : (f < 0.42 ? MathUtils.lerp(1.12, 0.96, f / 0.42) : MathUtils.lerp(0.96, v.leafScaleEndRatio, (f - 0.42) / 0.58))

        const latSpread = isGableCrown
          ? MathUtils.lerp(0.22, 0.34, clumpVal)
          : isDenseZone
            ? (isDrape ? 0.16 : 0.22) * (0.55 + 0.45 * clumpVal)
            : 0.08 * (0.55 + 0.45 * clumpVal)

        // Layer 1: Deep wall-hugging shadow backing cushion (extra lush across upper gable mantle)
        const l1Count = isGableCrown ? (ni % 2 === 0 ? 2 : 1) : (isDenseZone || ni % 2 === 0 ? 1 : 0)
        for (let b = 0; b < l1Count; b++) {
          const sideSign = (ni + b) % 2 === 0 ? 1 : -1
          const crownDrop = isGableCrown ? (0.04 + random() * 0.20) : 0
          const a1 = pos.clone()
            .addScaledVector(lat, sideSign * (0.02 + random() * latSpread * 0.78))
            .addScaledVector(UP, -crownDrop)
            .addScaledVector(tan, (random() - 0.5) * 0.05)
          addArchSprigCandidate(
            1, a1, flowDir, surfN, lat, taperScale, heightNorm, false, sideSign,
            0.66 + 0.24 * clumpVal - b * 0.05, false, false,
          )
        }

        // Layer 2: Sunlit outward-cupped mid sprigs (+ Q3 warm amber buds on sunlit outer upper crown)
        const midCount = isGableCrown ? (ni % 2 === 0 ? 3 : 2) : (isDenseZone ? (ni % 2 === 0 ? 2 : 1) : 1)
        for (let m = 0; m < midCount; m++) {
          const sideSign = (ni + m) % 2 === 0 ? 1 : -1
          const crownDrop = isGableCrown ? (0.03 + random() * 0.22) : 0
          const a2 = pos.clone()
            .addScaledVector(lat, sideSign * (0.03 + random() * latSpread))
            .addScaledVector(UP, -crownDrop)
            .addScaledVector(tan, (random() - 0.5) * 0.06)
          const allowQ3OnCard = isSunlitUpperCrown && m === 0
          addArchSprigCandidate(
            2, a2, flowDir, surfN, lat, taperScale, heightNorm, allowQ3OnCard, sideSign,
            0.44 + 0.44 * clumpVal + (m === 0 ? 0.06 : -0.06 * m), false, false,
          )
        }

        // Layer 3: Outer airy silhouette tips (crown overhang spills & climber apex tips)
        const isTerminal = ni >= nNodes - 2
        if (isTerminal || (isGableCrown && ni % 3 === 1) || (!isDrape && f > 0.62 && ni % 2 === 0)) {
          const sideSign = ni % 2 === 0 ? -1 : 1
          const a3 = pos.clone().addScaledVector(lat, sideSign * (0.02 + random() * 0.08))
          addArchSprigCandidate(
            3, a3, flowDir, surfN, lat,
            taperScale * (isTerminal ? 0.88 : 0.96),
            heightNorm, false, sideSign,
            isTerminal ? (0.84 + random() * 0.14) : (0.36 + 0.36 * clumpVal),
            false, isDrape,
          )
        }

        // Optional legacy flower support if user explicitly turns flowerDensity > 0
        if (ni % 4 === 1) {
          flowerCandidates.push({
            center: pos.clone().addScaledVector(surfN, 0.05 * D),
            surfN: surfN.clone(),
            size: v.flowerSize * (0.85 + random() * 0.30),
            cupDepth: v.flowerSize * 0.22,
            spinRad: random() * Math.PI * 2,
            quadrant: Math.floor(random() * 4) % 4,
            colCenter: flowerCenterCol.clone(),
            colRim: flowerRimCol.clone(),
            priorityScore: 0.45 + 0.45 * heightNorm,
            tieOrder: tieCounter++,
          })
        }
      }
    }

    // 3b. Hanging gravity streamers & searching climbing shoots:
    //     dense overlapping feathered sprigs every ~0.10-0.12m (Q0/Q2 upper 60% -> Q0+Q1 feathered lower 40%)
    for (let ti = 0; ti < tendrilSpines.length; ti++) {
      const ts = tendrilSpines[ti]
      const nPts = ts.spine.length
      if (nPts < 2) continue
      const isStreamer = ts.kind === 'drape-streamer'
      let arcLen = 0
      for (let k = 1; k < nPts; k++) arcLen += ts.spine[k].distanceTo(ts.spine[k - 1])
      const cardNodes = isStreamer
        ? Math.max(5, Math.min(18, Math.round(arcLen / 0.105) + 1))
        : Math.max(4, Math.min(12, Math.round(arcLen / 0.105) + 1))

      for (let ci = 0; ci < cardNodes; ci++) {
        const sf = cardNodes <= 1 ? 1 : ci / (cardNodes - 1)
        const fIdx = sf * (nPts - 1)
        const k0 = Math.min(nPts - 1, Math.floor(fIdx))
        const k1 = Math.min(nPts - 1, k0 + 1)
        const frac = fIdx - k0
        const pos = ts.spine[k0].clone().lerp(ts.spine[k1], frac)
        const surfN = ts.surfNormals[k0].clone().lerp(ts.surfNormals[k1], frac).normalize()
        const tan = ts.tangents[k0].clone().lerp(ts.tangents[k1], frac)
        if (tan.lengthSq() < 1e-6) tan.copy(isStreamer ? UP.clone().negate() : UP)
        else tan.normalize()
        let lat = new Vector3().crossVectors(tan, surfN)
        if (lat.lengthSq() < 1e-6) lat = hostInfo?.isFacade ? hostInfo.latAxis.clone() : new Vector3(1, 0, 0)
        else lat.normalize()

        const heightNorm = MathUtils.clamp((pos.y - minYRef) / hSpanRef, 0, 1)
        const isSunlitUpperCrown = heightNorm > 0.65
        const isTip = ci >= cardNodes - 2
        const streamerTaper = isStreamer
          ? MathUtils.lerp(1.12, 0.76, Math.pow(sf, 0.85))
          : MathUtils.lerp(1.04, 0.64, Math.pow(sf, 0.90))
        // Crucial: on hanging streamers, flowDir points strictly DOWNWARD so v=0 attaches at top & v=1 hangs down!
        const flowDir = isStreamer
          ? tan.clone().multiplyScalar(0.75).addScaledVector(UP, -0.35).normalize()
          : tan.clone().multiplyScalar(0.84).addScaledVector(UP, 0.20).normalize()
        const sideSign = (ti + ci) % 2 === 0 ? 1 : -1

        let layer: 2 | 3
        let forcedQuad: number | undefined
        if (isStreamer) {
          layer = sf < 0.42 ? 2 : 3
          if (sf < 0.30 && isSunlitUpperCrown && q3Rate > 0 && random() < q3Rate * 0.42) {
            forcedQuad = 3
          } else if (sf < 0.60) {
            forcedQuad = random() < 0.65 ? 0 : 2
          } else if (sf < 0.86) {
            forcedQuad = random() < 0.48 ? 0 : 1
          } else {
            forcedQuad = random() < 0.78 ? 1 : 0
          }
        } else {
          layer = sf < 0.30 ? 2 : 3
          forcedQuad = sf < 0.50 ? (random() < 0.68 ? 0 : 2) : (random() < 0.75 ? 1 : 0)
        }

        const prio = isTip
          ? MathUtils.lerp(0.86, 0.96, sf)
          : MathUtils.lerp(0.56, 0.82, 1 - sf * 0.35 + random() * 0.16)

        addArchSprigCandidate(
          layer,
          pos.clone().addScaledVector(lat, sideSign * (0.010 + random() * 0.028)),
          flowDir,
          surfN,
          lat,
          streamerTaper,
          heightNorm,
          false,
          sideSign,
          prio,
          true, // streamer/shoot spine already carries 3D wall relief offset!
          isStreamer,
          forcedQuad,
        )
      }
    }
  } else {
    const addLeafCandidate = (
      anchor: Vector3,
      tan: Vector3,
      surfN: Vector3,
      lateral: Vector3,
      scaleAlong: number,
      isTuft: boolean,
      tuftBoost: number,
      clumpVal: number,
      sideSign: number,
      extraJitter: number,
    ) => {
      const q = pickLeafQuadrant(v.style, random())
      const isTealAccent = q === 3
      const sizeVar = 1 + (random() - 0.5) * 2 * v.leafSizeVariance
      const baseLen = v.leafSize * sizeVar * scaleAlong * (isTealAccent ? 1.28 : q === 2 ? 1.18 : 1.0)
      const leafLen = Math.max(0.032, baseLen)
      // Vine 2x2 inkAspect = 0.914 -> keep leafWidth near 0.92 * leafLen
      const leafWidth = leafLen * (isTealAccent ? 0.78 : q === 2 ? 0.98 : 0.92)

      const dir = surfN.clone().multiplyScalar(0.55 + random() * 0.25)
        .addScaledVector(lateral, sideSign * (0.65 + random() * 0.35))
        .addScaledVector(tan, (random() - 0.65) * 0.45)
        .addScaledVector(UP, -0.35 - random() * 0.25)
        .normalize()

      const tintMix = random()
      const shadeJit = (random() - 0.5) * 2 * v.tintVariance
      const colBase = leafInnerCol.clone().lerp(leafOuterCol, tintMix * 0.45)
      const colTip = leafOuterCol.clone().lerp(leafInnerCol, (1 - tintMix) * 0.25)
      if (isTealAccent) {
        colBase.lerp(tealAccentCol, 0.72)
        colTip.lerp(tealAccentCol, 0.55)
      } else if (q === 2) {
        // Warm olive-lime accent for lobed creeper leaves
        colTip.offsetHSL(-0.025, 0.05, 0.04)
      }
      colBase.offsetHSL(shadeJit * 0.04, shadeJit * 0.08, shadeJit * 0.06)
      colTip.offsetHSL(shadeJit * 0.04, shadeJit * 0.08, shadeJit * 0.06)

      const priorityScore = isTuft
        ? 0.72 + tuftBoost * 0.26 + extraJitter * 0.02
        : 0.05 + clumpVal * 0.58 + random() * 0.06

      leafCandidates.push({
        socket: anchor.clone().addScaledVector(surfN, 0.004),
        dir,
        surfN: surfN.clone(),
        length: leafLen,
        width: leafWidth,
        arch: 0.20 + random() * 0.14,
        droop: 0.24 + random() * 0.16,
        cup: 0.16 + random() * 0.12,
        rollRad: (random() - 0.5) * 0.55,
        quadrant: q,
        colBase,
        colTip,
        priorityScore,
        tieOrder: tieCounter++,
      })
    }

    for (let sIdx = 0; sIdx < strands.length; sIdx++) {
      const st = strands[sIdx]
      const nNodes = Math.max(10, Math.round(st.arcLen / 0.062))
      const clumpPhase = random() * Math.PI * 2
      const clumpFreq = 2.2 + random() * 1.4

      for (let ni = 0; ni < nNodes; ni++) {
        const f = (ni + 0.5) / nNodes
        const idx = Math.min(st.spine.length - 1, Math.round(f * (st.spine.length - 1)))
        const pos = st.spine[idx]
        const surfN = st.surfNormals[idx]
        const tan = st.tangents[idx]
        const lat = new Vector3().crossVectors(tan, surfN)
        if (lat.lengthSq() < 1e-6) lat.set(1, 0, 0)
        else lat.normalize()

        // Clumpiness modulates mat pockets vs bare bark channels
        const wave = 0.5 + 0.5 * Math.sin(f * Math.PI * clumpFreq + clumpPhase)
        const clumpVal = MathUtils.lerp(0.75, Math.pow(wave, 1.8), MathUtils.clamp(v.clumpiness, 0, 1))
        const scaleAlong = MathUtils.lerp(1.0, v.leafScaleEndRatio, f)

        // Well-spaced primary 2-3 leaf node tufts (retain clean structure when leafSparsity -> 0.85!)
        const isPrimaryTuftNode = ni % 4 === 1
        if (isPrimaryTuftNode) {
          const tuftRank = 0.25 + 0.75 * wave
          const tuftSize = 2 + (ni % 2)
          for (let k = 0; k < tuftSize; k++) {
            const sideSign = k % 2 === 0 ? 1 : -1
            addLeafCandidate(pos, tan, surfN, lat, scaleAlong, true, tuftRank, clumpVal, sideSign, (tuftSize - k) / tuftSize)
          }
        }

        // Secondary cascading mat fill leaves around the node
        const matLeaves = v.style === 'sparse-tendril' ? 2 : 4
        for (let m = 0; m < matLeaves; m++) {
          const sideSign = m % 2 === 0 ? 1 : -1
          const offsetAnchor = pos.clone()
            .addScaledVector(lat, sideSign * (0.015 + random() * 0.065 * clumpVal))
            .addScaledVector(tan, (random() - 0.5) * 0.05)
          addLeafCandidate(offsetAnchor, tan, surfN, lat, scaleAlong, false, 0, clumpVal, sideSign, random())
        }

        // Candidate flower sites at root forks (f < 0.24) and upper loop nodes
        const isRootFork = f >= 0.04 && f <= 0.24
        if (isRootFork || ni % 3 === 0) {
          const fAnchor = pos.clone()
            .addScaledVector(surfN, st.radii[idx] + 0.008)
            .addScaledVector(lat, (ni % 2 === 0 ? 1 : -1) * (0.01 + random() * 0.035))
          flowerCandidates.push({
            center: fAnchor,
            surfN: surfN.clone(),
            size: v.flowerSize * (0.85 + random() * 0.35),
            cupDepth: v.flowerSize * 0.22,
            spinRad: random() * Math.PI * 2,
            quadrant: Math.floor(random() * 4) % 4,
            colCenter: flowerCenterCol.clone(),
            colRim: flowerRimCol.clone().offsetHSL((random() - 0.5) * 0.03, 0, (random() - 0.5) * 0.06),
            priorityScore: (isRootFork ? 0.85 : 0.40) + random() * 0.35,
            tieOrder: tieCounter++,
          })
        }
      }
    }

    // Tendril node tufts + occasional tendril blossoms
    for (let ti = 0; ti < tendrilSpines.length; ti++) {
      const ts = tendrilSpines[ti]
      const nPts = ts.spine.length
      for (let k = 1; k < nPts - 1; k += 2) {
        const pos = ts.spine[k]
        const surfN = ts.surfNormals[k]
        const tan = ts.tangents[k]
        const lat = new Vector3().crossVectors(tan, surfN)
        if (lat.lengthSq() < 1e-6) lat.set(1, 0, 0)
        else lat.normalize()
        const isBaseTuft = k <= 2
        addLeafCandidate(pos, tan, surfN, lat, 0.78, isBaseTuft, 0.65, 0.6, k % 2 === 0 ? 1 : -1, random())
      }
      if (nPts >= 3 && ti % 2 === 0) {
        const fPos = ts.spine[Math.min(2, nPts - 1)].clone().addScaledVector(ts.surfNormals[0], 0.006)
        flowerCandidates.push({
          center: fPos,
          surfN: ts.surfNormals[0].clone(),
          size: v.flowerSize * (0.88 + random() * 0.25),
          cupDepth: v.flowerSize * 0.20,
          spinRad: random() * Math.PI * 2,
          quadrant: Math.floor(random() * 4) % 4,
          colCenter: flowerCenterCol.clone(),
          colRim: flowerRimCol.clone(),
          priorityScore: 0.65 + random() * 0.30,
          tieOrder: tieCounter++,
        })
      }
    }
  }

  // Deterministic descending sort (invariant to leafSparsity & flowerDensity!)
  leafCandidates.sort((a, b) => (b.priorityScore - a.priorityScore) || (a.tieOrder - b.tieOrder))
  flowerCandidates.sort((a, b) => (b.priorityScore - a.priorityScore) || (a.tieOrder - b.tieOrder))

  const maxLeafCandidates = leafCandidates.length
  const maxFlowerCandidates = flowerCandidates.length

  const s = MathUtils.clamp(v.leafSparsity, 0, 1)
  const rawKeepLeaves =
    maxLeafCandidates === 0 || s >= 0.999
      ? 0
      : Math.max(1, Math.round(maxLeafCandidates * Math.pow(1 - s, 1.45)))
  const leafKeepCount =
    opt.cardReduction > 0 && rawKeepLeaves > 0
      ? Math.max(1, Math.round(rawKeepLeaves * (1 - opt.cardReduction * 0.75)))
      : rawKeepLeaves

  for (let i = 0; i < leafKeepCount; i++) {
    const lc = leafCandidates[i]
    appendVineLeafCard(
      leafBuf,
      lc.socket,
      lc.dir,
      lc.surfN,
      lc.length,
      lc.width,
      lc.arch,
      lc.droop,
      lc.cup,
      lc.rollRad,
      cardSegU,
      cardSegV,
      lc.quadrant,
      lc.colBase,
      lc.colTip,
      0.01,
      lc.normalSmooth ?? 0.30,
      lc.useWallFrame ?? false,
      lc.clusterNormal,
    )
  }

  const fd = MathUtils.clamp(v.flowerDensity, 0, 1)
  const rawKeepFlowers =
    maxFlowerCandidates === 0 || fd <= 0.001
      ? 0
      : Math.max(1, Math.round(maxFlowerCandidates * fd))
  const flowerKeepCount =
    opt.cardReduction > 0 && rawKeepFlowers > 0
      ? Math.max(1, Math.round(rawKeepFlowers * (1 - opt.cardReduction * 0.6)))
      : rawKeepFlowers

  for (let i = 0; i < flowerKeepCount; i++) {
    const fc = flowerCandidates[i]
    appendVineFlowerCard(
      flowerBuf,
      fc.center,
      fc.surfN,
      fc.size,
      fc.cupDepth,
      fc.spinRad,
      fc.quadrant,
      fc.colCenter,
      fc.colRim,
      cardSegU,
    )
  }

  const stemGeometry = finishBuf(stemBuf) ?? new BufferGeometry()
  const leafGeometry = finishBuf(leafBuf)
  const flowerGeometry = finishBuf(flowerBuf)

  return {
    stemGeometry,
    leafGeometry,
    flowerGeometry,
    resolvedPaths,
    strandCount: strands.length,
    tendrilCount: tendrilSpines.length,
    leafCount: leafKeepCount,
    flowerCount: flowerKeepCount,
    maxLeafCandidates,
    maxFlowerCandidates,
  }
}
