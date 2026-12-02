import {
  BufferAttribute, BufferGeometry, CatmullRomCurve3, Color, MathUtils, Vector3,
} from 'three'
import { rng, seedFor } from '../shape'
import type { HostMeshIndex } from './vine-host'
import { defaultVine, type TreeSpec, type VinePathSpec, type VineStyle } from './spec'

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
): void {
  const fwd = dir.clone()
  if (fwd.lengthSq() < 1e-8) fwd.set(0, 0, 1)
  else fwd.normalize()

  let rawSide = new Vector3().crossVectors(fwd, UP)
  if (rawSide.lengthSq() < 1e-5) {
    rawSide = new Vector3().crossVectors(fwd, new Vector3(1, 0, 0))
    if (rawSide.lengthSq() < 1e-5) rawSide.set(1, 0, 0)
  }
  rawSide.normalize()
  const rawUp = new Vector3().crossVectors(rawSide, fwd).normalize()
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

  const skyBias = surfN.clone().multiplyScalar(0.68).addScaledVector(UP, 0.42).normalize()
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
      nL.lerp(skyBias, 0.30).normalize()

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

export function buildVine(spec: TreeSpec, options: BuildVineOptions = {}): VineBuildResult {
  const vRaw = spec.vine ?? defaultVine
  const clampFinite = (val: number, lo: number, hi: number, fallback: number): number => {
    if (!Number.isFinite(val)) return fallback
    return MathUtils.clamp(val, lo, hi)
  }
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
  }
  const opt = spec.optimize
  const hostIndex = options.hostIndex && options.hostIndex.triangleCount > 0 ? options.hostIndex : undefined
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
      validInputPaths.push({
        id: typeof p.id === 'number' && Number.isFinite(p.id) ? p.id : idx + 1,
        controlPoints: cleanPts,
        radiusScale: typeof p.radiusScale === 'number' && Number.isFinite(p.radiusScale) ? p.radiusScale : undefined,
        autoGenerated: p.autoGenerated,
      })
    }
  }

  const resolvedPaths: VinePathSpec[] =
    validInputPaths.length > 0
      ? validInputPaths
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

  const radialSegs = opt.woodDetail < 0.45 ? 4 : opt.woodDetail < 0.75 ? 6 : 8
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
  }
  const strands: StrandData[] = []

  // 1. Primary stems: Catmull-Rom spline + wobble + catenary bridging + surface clinging + anti-clipping
  for (let sIdx = 0; sIdx < resolvedPaths.length; sIdx++) {
    const path = resolvedPaths[sIdx]
    const rawPts = path.controlPoints
      .filter(pt => Number.isFinite(pt[0]) && Number.isFinite(pt[1]) && Number.isFinite(pt[2]))
      .map(pt => new Vector3(pt[0], pt[1], pt[2]))
    if (rawPts.length < 2) continue

    const curve = rawPts.length >= 3
      ? new CatmullRomCurve3(rawPts, false, 'centripetal', 0.5)
      : undefined
    const approxLen = curve ? curve.getLength() : rawPts[0].distanceTo(rawPts[1])
    const ringsPerMeter = MathUtils.lerp(18, 6, MathUtils.clamp(opt.level, 0, 1))
    const rings = Math.round(MathUtils.clamp(approxLen * ringsPerMeter, 14, 52))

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

      let surfN = new Vector3(qOrg.x - hostCenter.x, 0.18, qOrg.z - hostCenter.z)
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
    strands.push({ spine, radii, surfNormals, tangents, arcLen: approxLen })
  }

  // 2. Secondary curling tendrils (deterministic count & sockets)
  const tendrilTotal = Math.round(MathUtils.clamp(v.tendrilCount, 0, 24) * MathUtils.lerp(1, 0.4, opt.cardReduction))
  const tendrilSpines: { spine: Vector3[]; surfNormals: Vector3[]; tangents: Vector3[] }[] = []

  if (strands.length > 0 && tendrilTotal > 0) {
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

  // 3. Pre-ranked Candidate Foliage & Flower Pools (100% independent of leafSparsity & flowerDensity!)
  const leafCandidates: LeafCandidate[] = []
  const flowerCandidates: FlowerCandidate[] = []
  let tieCounter = 0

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
