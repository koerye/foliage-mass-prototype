// Round 1 Controlled Prototype Geometry Builder (src/vine-v2/builder.ts).
// Implements identical woody skeleton, hanging curtains (shallow-arc curved ribbons + shoulder flare
// + side shoots + exposed tips), strict arc-length climbing phyllotaxis, and 5 focal crown buds
// across Variant B1 ('foliage-volume') and Variant B2 ('proxy-shell') at matched triangle budget.
import {
  Box3, BufferGeometry, CatmullRomCurve3, Euler, Float32BufferAttribute,
  Group, MathUtils, Mesh, Quaternion, Vector3,
} from 'three'
import { rng, seedFor } from '../shape'
import type { HostMeshIndex } from '../tree/vine-host'
import { mondstadtGableCeilingY, type FacadeBlueprint } from './blueprint'
import { createVineV2Materials, disposeVineV2ViewModeCache } from './materials'
import type {
  BreathingZone, CurtainSpec, EnvelopeSpec, FocalBudSpec,
  VineV2Path, VineV2Stats, VineV2Variant,
} from './types'

export interface BuiltVineV2 {
  group: Group
  stemMesh: Mesh
  leafMesh: Mesh
  shellMesh?: Mesh
  budMesh?: Mesh
  stats: VineV2Stats
  dispose(): void
}

export interface BuildVineV2Options {
  blueprint: FacadeBlueprint
  hostIndex: HostMeshIndex
  variant: VineV2Variant
  seed?: number
  lodDrop?: number
  coldHostMs?: number
}

interface MeshAccumulator {
  pos: number[]
  norm: number[]
  uv: number[]
  col: number[]
  idx: number[]
}

function makeAccumulator(): MeshAccumulator {
  return { pos: [], norm: [], uv: [], col: [], idx: [] }
}

function accVertexCount(acc: MeshAccumulator): number {
  return acc.pos.length / 3
}

function accTriCount(acc: MeshAccumulator): number {
  return acc.idx.length / 3
}

function pushVertex(
  acc: MeshAccumulator,
  x: number, y: number, z: number,
  nx: number, ny: number, nz: number,
  u: number, v: number,
  r: number, g: number, b: number,
): number {
  const i = acc.pos.length / 3
  acc.pos.push(x, y, z)
  const nl = Math.hypot(nx, ny, nz) || 1
  acc.norm.push(nx / nl, ny / nl, nz / nl)
  acc.uv.push(u, v)
  acc.col.push(
    MathUtils.clamp(r, 0, 1),
    MathUtils.clamp(g, 0, 1),
    MathUtils.clamp(b, 0, 1),
  )
  return i
}

function finalizeGeometry(acc: MeshAccumulator): BufferGeometry {
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(acc.pos, 3))
  geo.setAttribute('normal', new Float32BufferAttribute(acc.norm, 3))
  geo.setAttribute('uv', new Float32BufferAttribute(acc.uv, 2))
  geo.setAttribute('color', new Float32BufferAttribute(acc.col, 3))
  geo.setIndex(acc.idx)
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}

// ---------------------------------------------------------------------------
// UV Quadrants for vine-v2-leaves-2x2.png (512x512, flipY=true, v=0 base -> v=1 tip)
// Q0 BL: single mature 5-lobed ivy leaf
// Q1 BR: single sleek 3-lobed young pointed ivy leaf
// Q2 TL: clean 3-leaf small twig
// Q3 TR: clean 4-leaf slender trailing tip twig
// ---------------------------------------------------------------------------
type LeafQuadrant = 0 | 1 | 2 | 3

const UV_PAD = 0.014
const QUAD_UV: Record<LeafQuadrant, readonly [number, number, number, number]> = {
  0: [0.0 + UV_PAD, 0.5 - UV_PAD, 0.0 + UV_PAD, 0.5 - UV_PAD],
  1: [0.5 + UV_PAD, 1.0 - UV_PAD, 0.0 + UV_PAD, 0.5 - UV_PAD],
  2: [0.0 + UV_PAD, 0.5 - UV_PAD, 0.5 + UV_PAD, 1.0 - UV_PAD],
  3: [0.5 + UV_PAD, 1.0 - UV_PAD, 0.5 + UV_PAD, 1.0 - UV_PAD],
}

const UP = new Vector3(0, 1, 0)
const FRONT_Z = new Vector3(0, 0, 1)

function smoothstep(e0: number, e1: number, x: number): number {
  const t = MathUtils.clamp((x - e0) / (e1 - e0 || 1e-6), 0, 1)
  return t * t * (3 - 2 * t)
}

// ---------------------------------------------------------------------------
// Strict Breathing-Zone & Terracotta Roof-Ceiling Safety Guards
// ---------------------------------------------------------------------------
function pointViolatesSafety(
  x: number, y: number, z: number,
  zones: readonly BreathingZone[],
  hostBounds: Box3,
  pad = 0.005,
): boolean {
  if (y > mondstadtGableCeilingY(x, hostBounds) - pad) return true
  if (y < hostBounds.min.y + 0.008) return true
  for (let i = 0; i < zones.length; i++) {
    const bz = zones[i]
    if (
      x >= bz.minX - pad && x <= bz.maxX + pad &&
      y >= bz.minY - pad && y <= bz.maxY + pad &&
      z >= bz.minZ - pad && z <= bz.maxZ + pad
    ) {
      return true
    }
  }
  return false
}

function clampPointSafe(
  pt: Vector3,
  zones: readonly BreathingZone[],
  hostBounds: Box3,
  pad = 0.008,
): Vector3 {
  const ceilY = mondstadtGableCeilingY(pt.x, hostBounds) - pad
  if (pt.y > ceilY) pt.y = ceilY
  if (pt.y < hostBounds.min.y + 0.012) pt.y = hostBounds.min.y + 0.012

  for (let i = 0; i < zones.length; i++) {
    const bz = zones[i]
    if (
      pt.x >= bz.minX - pad && pt.x <= bz.maxX + pad &&
      pt.y >= bz.minY - pad && pt.y <= bz.maxY + pad &&
      pt.z >= bz.minZ - pad && pt.z <= bz.maxZ + pad
    ) {
      const dL = pt.x - (bz.minX - pad)
      const dR = (bz.maxX + pad) - pt.x
      const dB = pt.y - (bz.minY - pad)
      const dT = (bz.maxY + pad) - pt.y
      const best = Math.min(dL, dR, dB, dT)
      if (best === dT && bz.maxY + pad <= mondstadtGableCeilingY(pt.x, hostBounds) - pad) {
        pt.y = bz.maxY + pad
      } else if (best === dL) {
        pt.x = bz.minX - pad
      } else if (best === dR) {
        pt.x = bz.maxX + pad
      } else {
        pt.y = Math.max(hostBounds.min.y + 0.012, bz.minY - pad)
      }
    }
  }

  const ceilAfter = mondstadtGableCeilingY(pt.x, hostBounds) - pad
  if (pt.y > ceilAfter) pt.y = ceilAfter
  return pt
}

// ---------------------------------------------------------------------------
// Relight-Safe Contact & Occlusion AO Sampling (COLOR_0 stays strictly in ~0.64..0.99)
// ---------------------------------------------------------------------------
function sampleClusterAo(
  pt: Vector3,
  hostIndex: HostMeshIndex,
  radialDepth: number,
): number {
  let gapFactor = 0.72
  let topFactor = 0.85

  if (hostIndex.triangleCount > 0) {
    const cp = hostIndex.closestPoint(pt, 0.48)
    if (cp) {
      gapFactor = smoothstep(0.012, 0.22, cp.distance)
    }
    const rayOrigin = new Vector3(pt.x, pt.y + 0.025, pt.z)
    const upHit = hostIndex.raycast(rayOrigin, UP, 0.55)
    if (upHit) {
      topFactor = smoothstep(0.03, 0.45, upHit.distance)
    } else {
      topFactor = 1.0
    }
  }

  return MathUtils.clamp(
    0.68 + 0.13 * gapFactor + 0.08 * topFactor + 0.10 * MathUtils.clamp(radialDepth, 0, 1),
    0.66,
    0.99,
  )
}

function makeLeafColor(ao: number, microJitter: number, warmShift = 0): [number, number, number] {
  // Keep per-leaf random variation < 3% and strictly within relight-safe [0.64, 1.00]
  const j = MathUtils.clamp(microJitter, -0.014, 0.014)
  const r = MathUtils.clamp(ao * (0.985 + warmShift * 0.03 + j), 0.64, 1.0)
  const g = MathUtils.clamp(ao * (1.0 + j), 0.65, 1.0)
  const b = MathUtils.clamp(ao * (0.955 - warmShift * 0.02 + j), 0.62, 1.0)
  return [r, g, b]
}

// ---------------------------------------------------------------------------
// Doubly-Curved 7-Vertex (6-Triangle) Botanical Card Primitive
// Guarantees front face (+up) aligns with outward macro normal (zero flipped backfaces),
// smooth longitudinal arch + transverse cup, and clean rigid safety nudging without deformation.
// ---------------------------------------------------------------------------
interface CurvedCardParams {
  origin: Vector3
  dir: Vector3
  macroNormal: Vector3
  length: number
  width: number
  cup: number
  droop: number
  normalBlend: number
  uvBounds: readonly [number, number, number, number]
  flipU: boolean
  color: readonly [number, number, number]
  minFrontZ?: number
}

const _cardPts: Vector3[] = Array.from({ length: 7 }, () => new Vector3())
const _cardNorms: Vector3[] = Array.from({ length: 7 }, () => new Vector3())

function appendCurvedCard(
  acc: MeshAccumulator,
  params: CurvedCardParams,
  zones: readonly BreathingZone[],
  hostBounds: Box3,
): boolean {
  const dir = params.dir.clone().normalize()
  const macroN = params.macroNormal.clone().normalize()

  // Wall/ellipsoid tangent frame: +up aligns with outward macroNormal, right = cross(dir, up)
  // Right-hand rule verification: cross(+right, +dir) = +up -> front face ALWAYS faces +macroN!
  const up = macroN.clone().addScaledVector(dir, -macroN.dot(dir))
  if (up.lengthSq() < 1e-4) {
    up.copy(FRONT_Z).addScaledVector(dir, -FRONT_Z.dot(dir))
    if (up.lengthSq() < 1e-4) up.copy(UP).addScaledVector(dir, -UP.dot(dir))
  }
  up.normalize()
  if (up.dot(macroN) < 0) up.negate()
  const right = new Vector3().crossVectors(dir, up).normalize()

  const hw = params.width * 0.5
  const len = params.length
  const cup = params.cup * hw
  const droop = params.droop * len
  const o = params.origin

  // 7-vertex symmetric layout:
  // 0: bl (-1, 0)     1: br (+1, 0)
  // 2: ml (-1, 0.5)   3: mc (0, 0.5)   4: mr (+1, 0.5)
  // 5: tl (-1, 1.0)   6: tr (+1, 1.0)
  _cardPts[0].copy(o).addScaledVector(right, -hw * 0.82).addScaledVector(up, -cup * 0.20)
  _cardPts[1].copy(o).addScaledVector(right, hw * 0.82).addScaledVector(up, -cup * 0.20)
  _cardPts[2].copy(o).addScaledVector(dir, len * 0.5).addScaledVector(right, -hw).addScaledVector(up, -cup * 0.38)
  _cardPts[3].copy(o).addScaledVector(dir, len * 0.5).addScaledVector(up, cup * 0.65)
  _cardPts[4].copy(o).addScaledVector(dir, len * 0.5).addScaledVector(right, hw).addScaledVector(up, -cup * 0.38)
  _cardPts[5].copy(o).addScaledVector(dir, len).addScaledVector(right, -hw * 0.86).addScaledVector(up, -droop - cup * 0.25)
  _cardPts[6].copy(o).addScaledVector(dir, len).addScaledVector(right, hw * 0.86).addScaledVector(up, -droop - cup * 0.25)

  // Keep front-facade cards cleanly in front of wall plaster so nothing bleeds through rear
  if (params.minFrontZ !== undefined) {
    let minZ = Infinity
    for (let i = 0; i < 7; i++) if (_cardPts[i].z < minZ) minZ = _cardPts[i].z
    if (minZ < params.minFrontZ) {
      const dz = params.minFrontZ - minZ
      for (let i = 0; i < 7; i++) _cardPts[i].z += dz
    }
  }

  // Strict breathing-zone & terracotta roof-ceiling safety check with rigid non-deforming shift
  let shiftX = 0
  let shiftY = 0
  for (let i = 0; i < 7; i++) {
    const p = _cardPts[i]
    const ceilY = mondstadtGableCeilingY(p.x + shiftX, hostBounds) - 0.008
    if (p.y + shiftY > ceilY) {
      shiftY = Math.min(shiftY, ceilY - p.y)
    }
    if (p.y + shiftY < hostBounds.min.y + 0.015) {
      shiftY = Math.max(shiftY, hostBounds.min.y + 0.015 - p.y)
    }
    for (let zi = 0; zi < zones.length; zi++) {
      const bz = zones[zi]
      const px = p.x + shiftX
      const py = p.y + shiftY
      const pad = 0.008
      if (
        px >= bz.minX - pad && px <= bz.maxX + pad &&
        py >= bz.minY - pad && py <= bz.maxY + pad &&
        p.z >= bz.minZ - pad && p.z <= bz.maxZ + pad
      ) {
        const dL = px - (bz.minX - pad)
        const dR = (bz.maxX + pad) - px
        const dB = py - (bz.minY - pad)
        const dT = (bz.maxY + pad) - py
        const best = Math.min(dL, dR, dB, dT)
        if (best === dT && bz.maxY + pad <= mondstadtGableCeilingY(px, hostBounds) - pad) {
          shiftY += (bz.maxY + pad) - py
        } else if (best === dL) {
          shiftX -= dL
        } else if (best === dR) {
          shiftX += dR
        } else {
          shiftY -= dB
        }
      }
    }
  }

  if (shiftX !== 0 || shiftY !== 0) {
    // Reject overly large displacement so we never teleport leaves far from their stems
    if (Math.hypot(shiftX, shiftY) > Math.max(len * 0.95, 0.16)) return false
    for (let i = 0; i < 7; i++) {
      _cardPts[i].x += shiftX
      _cardPts[i].y += shiftY
    }
  }

  // Final strict audit on all 7 vertices
  for (let i = 0; i < 7; i++) {
    if (pointViolatesSafety(_cardPts[i].x, _cardPts[i].y, _cardPts[i].z, zones, hostBounds, 0.005)) {
      return false
    }
  }

  // Smooth vertex normals blended between cupped leaf normal & macro ellipsoid/arc normal
  const nb = MathUtils.clamp(params.normalBlend, 0, 1)
  const sideTilt = 0.24
  const tipTilt = 0.16
  for (let i = 0; i < 7; i++) {
    const sx = (i === 0 || i === 2 || i === 5) ? -1 : (i === 1 || i === 4 || i === 6) ? 1 : 0
    const vy = (i >= 5) ? 1 : (i <= 1) ? -0.4 : 0
    _cardNorms[i]
      .copy(up)
      .addScaledVector(right, sx * sideTilt)
      .addScaledVector(dir, vy * tipTilt)
      .normalize()
      .lerp(macroN, nb)
      .normalize()
  }

  const [uMin, uMax, vMin, vMax] = params.uvBounds
  const uL = params.flipU ? uMax : uMin
  const uR = params.flipU ? uMin : uMax
  const uM = (uMin + uMax) * 0.5
  const vM = (vMin + vMax) * 0.5
  const [cr, cg, cb] = params.color

  const uvs: readonly [number, number][] = [
    [uL, vMin], [uR, vMin],
    [uL, vM], [uM, vM], [uR, vM],
    [uL, vMax], [uR, vMax],
  ]

  const base = accVertexCount(acc)
  for (let i = 0; i < 7; i++) {
    const p = _cardPts[i]
    const n = _cardNorms[i]
    // Ultra-subtle root-to-tip shading lift (+2% toward sunlit tip) keeping relight-safety intact
    const tipLift = i >= 5 ? 1.015 : i <= 1 ? 0.985 : 1.0
    pushVertex(
      acc,
      p.x, p.y, p.z,
      n.x, n.y, n.z,
      uvs[i][0], uvs[i][1],
      cr * tipLift, cg * tipLift, cb * tipLift,
    )
  }

  // 6 symmetric triangles (CCW facing +up):
  // Lower 3: (0,1,3), (0,3,2), (1,4,3)
  // Upper 3: (2,3,5), (3,4,6), (3,6,5)
  acc.idx.push(
    base + 0, base + 1, base + 3,
    base + 0, base + 3, base + 2,
    base + 1, base + 4, base + 3,
    base + 2, base + 3, base + 5,
    base + 3, base + 4, base + 6,
    base + 3, base + 6, base + 5,
  )
  return true
}

// ---------------------------------------------------------------------------
// Woody Skeleton Tube Mesh Builder (Murray-style taper + host snapping)
// ---------------------------------------------------------------------------
function appendStemTube(
  acc: MeshAccumulator,
  points: readonly Vector3[],
  baseRadius: number,
  tipRadius: number,
  radialSegs: number,
  zones: readonly BreathingZone[],
  hostBounds: Box3,
  hostIndex: HostMeshIndex,
): void {
  if (points.length < 2) return

  const rings: Vector3[][] = []
  const ringNormals: Vector3[][] = []
  const ringT: number[] = []
  const ringAo: number[] = []

  // Parallel-transport frame along polyline so stems never twist/pinch
  let prevTan = new Vector3().subVectors(points[1], points[0]).normalize()
  let frameN = FRONT_Z.clone().addScaledVector(prevTan, -FRONT_Z.dot(prevTan))
  if (frameN.lengthSq() < 1e-4) frameN.copy(UP).addScaledVector(prevTan, -UP.dot(prevTan))
  frameN.normalize()
  let frameB = new Vector3().crossVectors(prevTan, frameN).normalize()

  const nPts = points.length
  for (let i = 0; i < nPts; i++) {
    const t = i / (nPts - 1)
    const p = points[i]
    const tan = new Vector3()
    if (i === 0) tan.subVectors(points[1], points[0]).normalize()
    else if (i === nPts - 1) tan.subVectors(points[i], points[i - 1]).normalize()
    else tan.subVectors(points[i + 1], points[i - 1]).normalize()

    if (i > 0) {
      const q = new Quaternion().setFromUnitVectors(prevTan, tan)
      frameN.applyQuaternion(q).normalize()
      frameB.crossVectors(tan, frameN).normalize()
      frameN.crossVectors(frameB, tan).normalize()
      prevTan.copy(tan)
    }

    // Murray-inspired organic radius taper
    const r = MathUtils.lerp(baseRadius, tipRadius, Math.pow(t, 0.88))
    const cp = hostIndex.triangleCount > 0 ? hostIndex.closestPoint(p, 0.28) : undefined
    const gap = cp ? smoothstep(0.005, 0.14, cp.distance) : 0.7
    const ao = 0.86 + 0.14 * gap

    const ringPts: Vector3[] = []
    const ringNs: Vector3[] = []
    for (let s = 0; s < radialSegs; s++) {
      const ang = (s / radialSegs) * Math.PI * 2
      const ca = Math.cos(ang)
      const sa = Math.sin(ang)
      const n = new Vector3()
        .addScaledVector(frameN, ca)
        .addScaledVector(frameB, sa)
        .normalize()
      const v = p.clone().addScaledVector(n, r)
      clampPointSafe(v, zones, hostBounds, 0.006)
      ringPts.push(v)
      ringNs.push(n)
    }
    rings.push(ringPts)
    ringNormals.push(ringNs)
    ringT.push(t)
    ringAo.push(ao)
  }

  const baseIdx = accVertexCount(acc)
  for (let i = 0; i < nPts; i++) {
    const t = ringT[i]
    const ao = ringAo[i]
    // Woody-brown base (#544c28) -> fresh olive tip (#5a7434) when multiplied by Mat_VineV2_Stem (#687436),
    // keeping EVERY COLOR_0 channel strictly in [0.43, 1.00]!
    const cr = MathUtils.lerp(0.76, 0.76, t) * ao
    const cg = MathUtils.lerp(0.50, 1.00, t) * ao
    const cb = MathUtils.lerp(0.68, 0.92, t) * ao

    for (let s = 0; s < radialSegs; s++) {
      const v = rings[i][s]
      const n = ringNormals[i][s]
      pushVertex(acc, v.x, v.y, v.z, n.x, n.y, n.z, s / radialSegs, t * 4, cr, cg, cb)
    }
  }

  for (let i = 0; i < nPts - 1; i++) {
    const r0 = baseIdx + i * radialSegs
    const r1 = baseIdx + (i + 1) * radialSegs
    for (let s = 0; s < radialSegs; s++) {
      const sn = (s + 1) % radialSegs
      acc.idx.push(
        r0 + s, r0 + sn, r1 + sn,
        r0 + s, r1 + sn, r1 + s,
      )
    }
  }
}

function buildCurveFromPath(
  path: VineV2Path,
  segCount: number,
  hostIndex: HostMeshIndex,
  zones: readonly BreathingZone[],
  hostBounds: Box3,
): { curve: CatmullRomCurve3; sampled: Vector3[] } {
  const ctrl = path.points.map(p => new Vector3(p[0], p[1], p[2]))
  const curve = new CatmullRomCurve3(ctrl, false, 'centripetal', 0.5)
  const sampled: Vector3[] = []
  for (let i = 0; i <= segCount; i++) {
    const t = i / segCount
    const pt = curve.getPoint(t)
    const r = MathUtils.lerp(path.baseRadius, path.tipRadius, Math.pow(t, 0.88))
    // Keep intermediate curve points cleanly outside host surface without pulling them off the spline
    if (i > 0 && i < segCount && hostIndex.triangleCount > 0) {
      const cp = hostIndex.closestPoint(pt, 0.18)
      if (cp) {
        const signed = pt.clone().sub(cp.point).dot(cp.normal)
        if (signed < r + 0.004) {
          pt.copy(cp.point).addScaledVector(cp.normal, r + 0.005)
        }
      }
    }
    clampPointSafe(pt, zones, hostBounds, 0.010)
    sampled.push(pt)
  }
  return { curve, sampled }
}

// ---------------------------------------------------------------------------
// Arc-Length Phyllotaxis along Climbing Runners (Decision 5)
// ---------------------------------------------------------------------------
function buildArcLengthTable(curve: CatmullRomCurve3, samples = 64): { ts: number[]; lens: number[]; total: number } {
  const ts: number[] = new Array(samples + 1)
  const lens: number[] = new Array(samples + 1)
  ts[0] = 0
  lens[0] = 0
  const prev = curve.getPoint(0)
  let accLen = 0
  for (let i = 1; i <= samples; i++) {
    const t = i / samples
    const cur = curve.getPoint(t)
    accLen += cur.distanceTo(prev)
    ts[i] = t
    lens[i] = accLen
    prev.copy(cur)
  }
  return { ts, lens, total: accLen }
}

function tAtArcLength(table: { ts: number[]; lens: number[]; total: number }, s: number): number {
  const clamped = MathUtils.clamp(s, 0, table.total)
  const n = table.lens.length
  let lo = 0
  let hi = n - 1
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (table.lens[mid] <= clamped) lo = mid
    else hi = mid
  }
  const l0 = table.lens[lo]
  const l1 = table.lens[hi]
  const frac = l1 > l0 ? (clamped - l0) / (l1 - l0) : 0
  return MathUtils.lerp(table.ts[lo], table.ts[hi], frac)
}

function emitClimbingPhyllotaxis(
  leafAcc: MeshAccumulator,
  path: VineV2Path,
  curve: CatmullRomCurve3,
  hostIndex: HostMeshIndex,
  zones: readonly BreathingZone[],
  hostBounds: Box3,
  random: () => number,
  lodDrop: number,
): number {
  const table = buildArcLengthTable(curve, 64)
  if (table.total < 0.12) return 0

  const isOrder0 = path.parentId === undefined
  const stepBase = (isOrder0 ? 0.072 : 0.084) / (1 - lodDrop * 0.35)
  let s = isOrder0 ? 0.04 : 0.06
  let nodeIdx = 0
  let emitted = 0

  while (s <= table.total - 0.03) {
    const u = s / table.total
    const t = tAtArcLength(table, s)
    const pt = curve.getPoint(t)
    const tan = curve.getTangent(t).normalize()
    const cp = hostIndex.triangleCount > 0 ? hostIndex.closestPoint(pt, 0.35) : undefined
    const wallN = cp ? cp.normal.clone() : FRONT_Z.clone()
    if (wallN.z < 0.35) wallN.lerp(FRONT_Z, 0.70).normalize()

    const lat = new Vector3().crossVectors(wallN, tan)
    if (lat.lengthSq() < 1e-4) lat.set(1, 0, 0)
    lat.normalize()

    const sideSign = nodeIdx % 2 === 0 ? 1 : -1
    // Phototropism: alternating left/right away from stem, gently upward & outward toward daylight
    const dir = new Vector3()
      .addScaledVector(lat, sideSign * (0.72 + (random() - 0.5) * 0.16))
      .addScaledVector(tan, 0.46 + (random() - 0.5) * 0.12)
      .addScaledVector(wallN, 0.36 + (random() - 0.5) * 0.10)
      .normalize()

    const macroN = new Vector3()
      .addScaledVector(wallN, 0.78)
      .addScaledVector(UP, 0.36)
      .addScaledVector(lat, sideSign * 0.26)
      .normalize()

    // Smooth tapered pyramidal scale progression: lush Q2/Q0 lower foot (1.22x) -> delicate Q1 searching tip (0.50x)
    const scaleFactor = MathUtils.lerp(1.22, 0.50, Math.pow(u, 0.80)) * (isOrder0 ? 1.0 : 0.88)
    let quad: LeafQuadrant
    if (u < 0.42 && (isOrder0 || nodeIdx % 2 === 0)) quad = nodeIdx % 3 === 1 ? 0 : 2
    else if (u < 0.68) quad = nodeIdx % 3 === 0 ? 2 : 0
    else if (u < 0.82) quad = nodeIdx % 2 === 0 ? 0 : 1
    else quad = 1

    const baseLen = quad === 2 ? 0.178 : quad === 0 ? 0.152 : 0.130
    const len = baseLen * scaleFactor * (0.93 + random() * 0.14)
    const wid = len * (quad === 2 ? 0.94 : quad === 0 ? 0.94 : 0.78)

    const ao = sampleClusterAo(pt, hostIndex, 0.34 + u * 0.52)
    const origin = pt.clone().addScaledVector(wallN, 0.012)
    const ok = appendCurvedCard(
      leafAcc,
      {
        origin,
        dir,
        macroNormal: macroN,
        length: len,
        width: wid,
        cup: 0.28,
        droop: 0.15,
        normalBlend: 0.50,
        uvBounds: QUAD_UV[quad],
        flipU: sideSign < 0,
        color: makeLeafColor(ao, (random() - 0.5) * 0.024, u * 0.35),
        minFrontZ: 0.218,
      },
      zones,
      hostBounds,
    )
    if (ok) emitted++

    // Smoothly tapered pyramidal lower skirt on grounded Order-0 trunks (replaces isolated plinth ball!)
    if (isOrder0 && u < 0.44 && lodDrop < 0.50) {
      const pyramidWeight = 1 - smoothstep(0.06, 0.44, u)
      if (nodeIdx % 2 === 0 || (u < 0.22 && random() < pyramidWeight)) {
        const oppDir = new Vector3()
          .addScaledVector(lat, -sideSign * (0.58 + (random() - 0.5) * 0.24))
          .addScaledVector(tan, 0.18 + (random() - 0.5) * 0.20)
          .addScaledVector(wallN, 0.68)
          .normalize()
        const oppN = new Vector3()
          .addScaledVector(wallN, 0.82)
          .addScaledVector(UP, 0.36)
          .addScaledVector(lat, -sideSign * 0.22)
          .normalize()
        const skirtQuad: LeafQuadrant = u < 0.26 ? 2 : 0
        const skirtLen = (skirtQuad === 2 ? 0.195 : 0.162) * MathUtils.lerp(0.68, 1.08, pyramidWeight)
        const ok2 = appendCurvedCard(
          leafAcc,
          {
            origin: pt.clone()
              .addScaledVector(wallN, 0.022 + pyramidWeight * 0.035)
              .addScaledVector(lat, -sideSign * pyramidWeight * 0.045),
            dir: oppDir,
            macroNormal: oppN,
            length: skirtLen,
            width: skirtLen * 0.94,
            cup: 0.30,
            droop: 0.18,
            normalBlend: 0.62,
            uvBounds: QUAD_UV[skirtQuad],
            flipU: sideSign > 0,
            color: makeLeafColor(ao * 0.97, (random() - 0.5) * 0.022, 0.06),
            minFrontZ: 0.218,
          },
          zones,
          hostBounds,
        )
        if (ok2) emitted++
      }
    }

    s += stepBase * (0.88 + random() * 0.24)
    nodeIdx++
  }

  // Delicate terminal young searching Q1 leaf right at tip
  const tipPt = curve.getPoint(1)
  const tipTan = curve.getTangent(1).normalize()
  const tipDir = tipTan.clone().addScaledVector(FRONT_Z, 0.38).normalize()
  const tipAo = sampleClusterAo(tipPt, hostIndex, 0.90)
  const okTip = appendCurvedCard(
    leafAcc,
    {
      origin: tipPt.clone().addScaledVector(FRONT_Z, 0.008),
      dir: tipDir,
      macroNormal: new Vector3(0, 0.35, 0.94).normalize(),
      length: 0.072,
      width: 0.056,
      cup: 0.22,
      droop: 0.12,
      normalBlend: 0.42,
      uvBounds: QUAD_UV[1],
      flipU: random() > 0.5,
      color: makeLeafColor(tipAo, (random() - 0.5) * 0.02, 0.45),
      minFrontZ: 0.218,
    },
    zones,
    hostBounds,
  )
  if (okTip) emitted++

  return emitted
}

// ---------------------------------------------------------------------------
// Hanging Curtains (Decision 3: Shallow-Arc Cupped Ribbon + Shingles + Shoulder Flare
// + Staggered Side Shoot + Slender Exposed Tip — ZERO X-Cross Ribbons!)
// ---------------------------------------------------------------------------
function evalCurtainCurve(curtain: CurtainSpec, t: number, out: Vector3): Vector3 {
  const a = curtain.anchor
  if (curtain.catenaryEnd) {
    const b = curtain.catenaryEnd
    const arch = 4 * t * (1 - t)
    const sag = curtain.length * 0.29 * arch
    const bow = 0.11 * Math.sin(t * Math.PI)
    out.set(
      MathUtils.lerp(a[0], b[0], t) + curtain.outDir[0] * bow,
      MathUtils.lerp(a[1], b[1], t) - sag + curtain.outDir[1] * bow,
      MathUtils.lerp(a[2], b[2], t) + curtain.outDir[2] * bow,
    )
    return out
  }

  // Gravity droop + bending stiffness cubic Bezier (bold initial cantilever -> smooth gravity drape)
  const od = new Vector3(curtain.outDir[0], curtain.outDir[1], curtain.outDir[2]).normalize()
  const cant = curtain.stiffness * 0.40
  const p0x = a[0], p0y = a[1], p0z = a[2]
  const p1x = a[0] + od.x * cant * 0.90
  const p1y = a[1] + od.y * cant * 0.65 - curtain.length * 0.14
  const p1z = a[2] + od.z * cant * 0.90
  const p2x = a[0] + od.x * cant * 1.15 + curtain.sway * 0.90
  const p2y = a[1] - curtain.length * 0.58
  const p2z = a[2] + od.z * cant * 1.15 + 0.018
  const p3x = a[0] + od.x * cant * 1.02 - curtain.sway * 0.45
  const p3y = a[1] - curtain.length
  const p3z = a[2] + od.z * cant * 1.02 - 0.014

  const mt = 1 - t
  const b0 = mt * mt * mt
  const b1 = 3 * mt * mt * t
  const b2 = 3 * mt * t * t
  const b3 = t * t * t
  out.set(
    b0 * p0x + b1 * p1x + b2 * p2x + b3 * p3x,
    b0 * p0y + b1 * p1y + b2 * p2y + b3 * p3y,
    b0 * p0z + b1 * p1z + b2 * p2z + b3 * p3z,
  )
  return out
}

function appendShallowArcRibbon(
  acc: MeshAccumulator,
  pts: readonly Vector3[],
  shoulderW: number,
  tipW: number,
  twistRad: number,
  outBias: Vector3,
  uvBounds: readonly [number, number, number, number],
  flipU: boolean,
  aoTop: number,
  aoBot: number,
  isCatenary: boolean,
  zones: readonly BreathingZone[],
  hostBounds: Box3,
): void {
  const rings = pts.length
  if (rings < 2) return
  const base = accVertexCount(acc)
  const [uMin, uMax, vMin, vMax] = uvBounds
  const uL = flipU ? uMax : uMin
  const uR = flipU ? uMin : uMax
  const uM = (uMin + uMax) * 0.5

  for (let i = 0; i < rings; i++) {
    const f = i / (rings - 1)
    const p = pts[i]
    const tan = new Vector3()
    if (i === 0) tan.subVectors(pts[1], pts[0]).normalize()
    else if (i === rings - 1) tan.subVectors(pts[i], pts[i - 1]).normalize()
    else tan.subVectors(pts[i + 1], pts[i - 1]).normalize()

    // Base outward direction perpendicular to tangent
    const out = outBias.clone().addScaledVector(tan, -outBias.dot(tan))
    if (out.lengthSq() < 1e-4) out.copy(FRONT_Z).addScaledVector(tan, -FRONT_Z.dot(tan))
    out.normalize()
    if (out.z < 0) out.negate()

    // Smooth longitudinal twist (20°–35°) so 80° side views stay full & sculptural
    const angle = (f - 0.18) * twistRad
    const qTwist = new Quaternion().setFromAxisAngle(tan, angle)
    out.applyQuaternion(qTwist).normalize()

    // Right-hand rule: side = cross(tan, out) => cross(+side, +tan) = +out!
    const side = new Vector3().crossVectors(tan, out).normalize()

    const widthProfile = isCatenary
      ? MathUtils.lerp(shoulderW, tipW, Math.sin(f * Math.PI))
      : MathUtils.lerp(shoulderW, tipW, Math.pow(f, 0.85))
    const hw = widthProfile * 0.5
    const cupDepth = hw * 0.36
    const ao = MathUtils.lerp(aoTop, aoBot, f)
    const [cr, cg, cb] = makeLeafColor(ao, 0, f * 0.25)
    const vCoord = MathUtils.lerp(vMin, vMax, f)

    const cols: readonly [number, number][] = [
      [-1, uL],
      [0, uM],
      [1, uR],
    ]
    for (let c = 0; c < 3; c++) {
      const s = cols[c][0]
      const uCoord = cols[c][1]
      const vp = p.clone()
        .addScaledVector(side, s * hw)
        .addScaledVector(out, (1 - s * s) * cupDepth)
      clampPointSafe(vp, zones, hostBounds, 0.008)
      // Smooth arc vertex normal (sideTilt + outward + gentle skyward lift)
      const vn = out.clone()
        .multiplyScalar(0.84)
        .addScaledVector(side, s * 0.48)
        .addScaledVector(UP, 0.18)
        .normalize()
      pushVertex(acc, vp.x, vp.y, vp.z, vn.x, vn.y, vn.z, uCoord, vCoord, cr, cg, cb)
    }
  }

  for (let i = 0; i < rings - 1; i++) {
    const r0 = base + i * 3
    const r1 = base + (i + 1) * 3
    for (let c = 0; c < 2; c++) {
      acc.idx.push(
        r0 + c, r0 + c + 1, r1 + c + 1,
        r0 + c, r1 + c + 1, r1 + c,
      )
    }
  }
}

function emitCurtain(
  stemAcc: MeshAccumulator,
  leafAcc: MeshAccumulator,
  curtain: CurtainSpec,
  hostIndex: HostMeshIndex,
  zones: readonly BreathingZone[],
  hostBounds: Box3,
  random: () => number,
  lodDrop: number,
): { curtainTris: number; curtainCards: number } {
  const trisBefore = accTriCount(leafAcc)
  let cards = 0
  const isCatenary = Boolean(curtain.catenaryEnd)
  const outBias = new Vector3(curtain.outDir[0], curtain.outDir[1], curtain.outDir[2]).normalize()

  // 1. Visible slender tapered woody-olive hanging stem directly from parent anchor
  const stemSteps = lodDrop > 0.4 ? 5 : 6
  const stemPts: Vector3[] = []
  for (let i = 0; i <= stemSteps; i++) {
    const p = evalCurtainCurve(curtain, i / stemSteps, new Vector3())
    clampPointSafe(p, zones, hostBounds, 0.008)
    stemPts.push(p)
  }
  appendStemTube(stemAcc, stemPts, 0.0056, 0.0014, 4, zones, hostBounds, hostIndex)

  const anchorPt = stemPts[0]
  const midPt = evalCurtainCurve(curtain, 0.5, new Vector3())
  const tipPt = stemPts[stemPts.length - 1]
  const aoTop = sampleClusterAo(anchorPt, hostIndex, 0.42)
  const aoMid = sampleClusterAo(midPt, hostIndex, 0.72)
  const aoBot = sampleClusterAo(tipPt, hostIndex, 0.88)

  // 2. Aspect-preserved shallow-arc cupped curved main ribbon(s) (Q3 4-leaf trailing tip twig, NO X-cross!)
  // Split longer curtains into 2–3 gently shingled shallow-arc segments so Q3's botanical aspect (0.77) stays
  // crisp and unstretched while creating genuine layered cascading relief in 78° side views.
  const ribStart = isCatenary ? 0.05 : 0.04
  const ribEnd = isCatenary ? 0.95 : 0.83
  const ribSpanLen = curtain.length * (ribEnd - ribStart)
  const segCount = isCatenary ? 2 : MathUtils.clamp(Math.round(ribSpanLen / 0.34), 1, 3)
  const ringsPerSeg = lodDrop > 0.4 ? 3 : 4
  for (let sg = 0; sg < segCount; sg++) {
    const f0 = Math.max(0, (sg / segCount) - (sg > 0 ? 0.14 : 0))
    const f1 = Math.min(1, ((sg + 1) / segCount) + (sg < segCount - 1 ? 0.06 : 0))
    const t0 = MathUtils.lerp(ribStart, ribEnd, f0)
    const t1 = MathUtils.lerp(ribStart, ribEnd, f1)
    const segPts: Vector3[] = []
    for (let i = 0; i < ringsPerSeg; i++) {
      const t = MathUtils.lerp(t0, t1, i / (ringsPerSeg - 1))
      const p = evalCurtainCurve(curtain, t, new Vector3())
      // Gentle shingled stagger outward on upper overlapping segments
      p.addScaledVector(outBias, (segCount - 1 - sg) * 0.008)
      segPts.push(p)
    }
    const segShoulderW = MathUtils.lerp(curtain.shoulderWidth, curtain.tipWidth * 1.35, f0 * 0.82)
    const segTipW = MathUtils.lerp(curtain.shoulderWidth * 0.86, curtain.tipWidth, Math.pow(f1, 0.85))
    const segAoTop = MathUtils.lerp(aoTop, aoBot, f0)
    const segAoBot = MathUtils.lerp(aoTop, aoBot, f1)
    appendShallowArcRibbon(
      leafAcc,
      segPts,
      segShoulderW,
      segTipW,
      curtain.twistRad * (0.75 + sg * 0.18),
      outBias,
      QUAD_UV[3],
      (curtain.twistRad < 0) !== (sg % 2 === 1),
      segAoTop,
      segAoBot,
      isCatenary,
      zones,
      hostBounds,
    )
  }

  // 3. Shoulder flare: 5 outward-tilted Q0/Q2 leaves fanning at varied pitch/yaw for lush shoulder & side-view depth
  const flareCount = lodDrop > 0.45 ? 3 : 5
  for (let fi = 0; fi < flareCount; fi++) {
    const t = isCatenary ? (fi < 2 ? 0.08 + fi * 0.08 : 0.80 + (fi - 2) * 0.06) : 0.02 + fi * 0.052
    const p = evalCurtainCurve(curtain, t, new Vector3())
    const yawSpread = ((fi / Math.max(1, flareCount - 1)) - 0.5) * 1.32
    const flareDir = new Vector3(
      Math.sin(yawSpread) * 0.58 + outBias.x * 0.25,
      -0.68 - random() * 0.14,
      0.56 + Math.cos(yawSpread) * 0.26,
    ).normalize()
    const flareN = new Vector3(
      Math.sin(yawSpread) * 0.52,
      0.34,
      0.78,
    ).normalize()
    const quad: LeafQuadrant = fi % 2 === 0 ? 2 : 0
    const scale = (quad === 2 ? 0.205 : 0.172) * (0.92 + random() * 0.16)
    const ok = appendCurvedCard(
      leafAcc,
      {
        origin: p.clone().addScaledVector(outBias, 0.015),
        dir: flareDir,
        macroNormal: flareN,
        length: scale,
        width: scale * 0.92,
        cup: 0.34,
        droop: 0.22,
        normalBlend: 0.50,
        uvBounds: QUAD_UV[quad],
        flipU: fi % 2 === 1,
        color: makeLeafColor(aoTop, (random() - 0.5) * 0.024, 0.15),
        minFrontZ: 0.218,
      },
      zones,
      hostBounds,
    )
    if (ok) cards++
  }

  // 4. Tiered overlapping Q2/Q0 shingles cascading along the curved arc
  const shingleCount = lodDrop > 0.45 ? 3 : 5
  for (let si = 0; si < shingleCount; si++) {
    const f = (si + 0.5) / shingleCount
    const t = MathUtils.lerp(0.18, isCatenary ? 0.84 : 0.76, f)
    const p = evalCurtainCurve(curtain, t, new Vector3())
    const pNext = evalCurtainCurve(curtain, Math.min(1, t + 0.04), new Vector3())
    const tan = pNext.sub(p).normalize()
    const sideSign = si % 2 === 0 ? 1 : -1
    const sideVec = new Vector3().crossVectors(tan, outBias).normalize()

    const shDir = (isCatenary
      ? new Vector3(sideSign * 0.28, -0.88, 0.38)
      : tan.clone().multiplyScalar(0.84).addScaledVector(outBias, 0.42).addScaledVector(sideVec, sideSign * 0.30)
    ).normalize()
    const shN = outBias.clone()
      .multiplyScalar(0.76)
      .addScaledVector(sideVec, sideSign * 0.42)
      .addScaledVector(UP, 0.26)
      .normalize()

    const quad: LeafQuadrant = si < 2 ? 2 : 0
    const taper = MathUtils.lerp(1.0, 0.68, f)
    const len = (quad === 2 ? 0.185 : 0.150) * taper * (0.94 + random() * 0.12)
    const ok = appendCurvedCard(
      leafAcc,
      {
        origin: p.clone().addScaledVector(outBias, 0.012).addScaledVector(sideVec, sideSign * 0.025 * taper),
        dir: shDir,
        macroNormal: shN,
        length: len,
        width: len * 0.88,
        cup: 0.30,
        droop: 0.20,
        normalBlend: 0.58,
        uvBounds: QUAD_UV[quad],
        flipU: sideSign < 0,
        color: makeLeafColor(MathUtils.lerp(aoTop, aoMid, f), (random() - 0.5) * 0.024, 0.20),
        minFrontZ: 0.218,
      },
      zones,
      hostBounds,
    )
    if (ok) cards++
  }

  // 5. Staggered shorter side shoot branching off at t ≈ 0.32..0.38
  if (curtain.hasSideShoot && !isCatenary) {
    const branchT = 0.33 + (random() - 0.5) * 0.06
    const bStart = evalCurtainCurve(curtain, branchT, new Vector3())
    const sideDirX = curtain.sway >= 0 ? 1 : -1
    const subLen = curtain.length * (0.39 + random() * 0.06)
    const subPts: Vector3[] = []
    for (let i = 0; i <= 4; i++) {
      const u = i / 4
      const sp = new Vector3(
        bStart.x + sideDirX * (0.14 * Math.sin(u * Math.PI * 0.65) + 0.03 * u),
        bStart.y - subLen * Math.pow(u, 1.12),
        bStart.z + 0.045 * Math.sin(u * Math.PI * 0.85),
      )
      clampPointSafe(sp, zones, hostBounds, 0.008)
      subPts.push(sp)
    }
    appendStemTube(stemAcc, subPts, 0.0038, 0.0012, 4, zones, hostBounds, hostIndex)

    // Small cupped mini-ribbon along upper 65% of side shoot
    const subRibPts = subPts.slice(0, 4)
    appendShallowArcRibbon(
      leafAcc,
      subRibPts,
      curtain.shoulderWidth * 0.55,
      curtain.tipWidth * 0.72,
      -curtain.twistRad * 0.70,
      outBias,
      QUAD_UV[3],
      sideDirX > 0,
      aoMid,
      aoBot,
      false,
      zones,
      hostBounds,
    )

    // 4 alternating sleek Q1 leaves tapering down the side shoot
    const subLeaves = lodDrop > 0.45 ? 3 : 4
    for (let li = 0; li < subLeaves; li++) {
      const f = (li + 0.4) / subLeaves
      const idxF = f * (subPts.length - 1)
      const i0 = Math.min(subPts.length - 2, Math.floor(idxF))
      const lp = subPts[i0].clone().lerp(subPts[i0 + 1], idxF - i0)
      const sgn = li % 2 === 0 ? 1 : -1
      const lDir = new Vector3(sgn * 0.42 + sideDirX * 0.16, -0.82, 0.34).normalize()
      const lN = new Vector3(sgn * 0.36, 0.25, 0.90).normalize()
      const len = MathUtils.lerp(0.115, 0.062, f)
      const ok = appendCurvedCard(
        leafAcc,
        {
          origin: lp,
          dir: lDir,
          macroNormal: lN,
          length: len,
          width: len * 0.78,
          cup: 0.24,
          droop: 0.16,
          normalBlend: 0.48,
          uvBounds: QUAD_UV[1],
          flipU: sgn < 0,
          color: makeLeafColor(MathUtils.lerp(aoMid, aoBot, f), (random() - 0.5) * 0.022, 0.35),
          minFrontZ: 0.218,
        },
        zones,
        hostBounds,
      )
      if (ok) cards++
    }
  }

  // 6. Slender exposed tip stem carrying alternating shrinking Q1 3-lobed leaves down to tiny terminal leaf
  if (!isCatenary) {
    const tipLeafCount = lodDrop > 0.45 ? 3 : 5
    for (let ti = 0; ti < tipLeafCount; ti++) {
      const f = ti / Math.max(1, tipLeafCount - 1)
      const t = MathUtils.lerp(0.76, 0.99, f)
      const p = evalCurtainCurve(curtain, t, new Vector3())
      const isLast = ti === tipLeafCount - 1
      const sgn = ti % 2 === 0 ? 1 : -1
      const tDir = isLast
        ? new Vector3(curtain.sway * 0.6, -0.95, 0.28).normalize()
        : new Vector3(sgn * 0.48, -0.80, 0.34).normalize()
      const tN = new Vector3(isLast ? 0 : sgn * 0.35, 0.24, 0.90).normalize()
      const len = MathUtils.lerp(0.122, 0.058, f)
      const ok = appendCurvedCard(
        leafAcc,
        {
          origin: p,
          dir: tDir,
          macroNormal: tN,
          length: len,
          width: len * 0.76,
          cup: 0.22,
          droop: 0.14,
          normalBlend: 0.44,
          uvBounds: QUAD_UV[1],
          flipU: sgn < 0,
          color: makeLeafColor(aoBot, (random() - 0.5) * 0.020, 0.42),
          minFrontZ: 0.218,
        },
        zones,
        hostBounds,
      )
      if (ok) cards++
    }
  } else {
    // Graceful downward-dangling accent Q1 sprigs along the bottom belly of the catenary arch
    for (let ci = 0; ci < 3; ci++) {
      const t = 0.32 + ci * 0.18
      const p = evalCurtainCurve(curtain, t, new Vector3())
      const len = ci === 1 ? 0.125 : 0.095
      const ok = appendCurvedCard(
        leafAcc,
        {
          origin: p,
          dir: new Vector3((ci - 1) * 0.22, -0.92, 0.32).normalize(),
          macroNormal: new Vector3((ci - 1) * 0.25, 0.22, 0.94).normalize(),
          length: len,
          width: len * 0.80,
          cup: 0.24,
          droop: 0.16,
          normalBlend: 0.48,
          uvBounds: QUAD_UV[1],
          flipU: ci % 2 === 1,
          color: makeLeafColor(aoBot, (random() - 0.5) * 0.02, 0.32),
          minFrontZ: 0.218,
        },
        zones,
        hostBounds,
      )
      if (ok) cards++
    }
  }

  return {
    curtainTris: accTriCount(leafAcc) - trisBefore,
    curtainCards: cards,
  }
}

// ---------------------------------------------------------------------------
// 3D Sculpted Ellipsoid Helper (True Gradient Macro Normals + Tapered Cushion)
// ---------------------------------------------------------------------------
function evalEnvelopePointAndNormal(
  env: EnvelopeSpec,
  qEnv: Quaternion,
  lx: number, ly: number, lz: number,
  radialScale: number,
  outPos: Vector3,
  outNormal: Vector3,
): void {
  const [a, b, c] = env.radii
  const taper = 1 - env.taperTip * Math.max(0, lx) * 0.48 - env.taperTip * Math.max(0, -lx) * 0.16
  // Compress rear flank slightly so cushions hug the wall/bargeboard without poking through rear
  const zScale = lz < 0 ? 0.52 : 1.0

  outPos
    .set(lx * a * radialScale, ly * b * taper * radialScale, lz * c * taper * zScale * radialScale)
    .applyQuaternion(qEnv)
  outPos.x += env.center[0]
  outPos.y += env.center[1]
  outPos.z += env.center[2]

  // Analytical outward ellipsoid gradient: (lx/a², ly/b², lz/c²) rotated to world space + gentle sky lift
  const effB = Math.max(0.06, b * taper)
  const effC = Math.max(0.06, c * taper)
  outNormal
    .set(lx / (a * a), ly / (effB * effB), lz / (effC * effC))
    .normalize()
    .applyQuaternion(qEnv)
    .addScaledVector(UP, 0.16)
    .normalize()
}

// ---------------------------------------------------------------------------
// Variant B1 ('foliage-volume'): 3-Shell Volumetric Layered Leaf Cards
// ---------------------------------------------------------------------------
function emitEnvelopeVolumeCards(
  leafAcc: MeshAccumulator,
  env: EnvelopeSpec,
  targetCards: number,
  isProxyOuterOnly: boolean,
  hostIndex: HostMeshIndex,
  zones: readonly BreathingZone[],
  hostBounds: Box3,
  random: () => number,
): number {
  const qEnv = new Quaternion().setFromEuler(new Euler(env.pitch, env.yaw, env.roll, 'YXZ'))
  const centerVec = new Vector3(env.center[0], env.center[1], env.center[2])

  // Fast per-envelope AO anchors (front, core, left, right, top) -> 5 BVH queries total per envelope!
  const aoCore = sampleClusterAo(centerVec, hostIndex, 0.12)
  const aoMid = sampleClusterAo(centerVec.clone().add(new Vector3(0, 0.04, env.radii[2] * 0.65)), hostIndex, 0.62)
  const aoRim = sampleClusterAo(centerVec.clone().add(new Vector3(0, 0.06, env.radii[2] * 0.95)), hostIndex, 0.96)

  // Rafter cascade drift direction so shingles flow organically along gable slope + gravity
  const rafterDrift = new Vector3(env.roll >= 0 ? -0.32 : 0.32, -0.84, 0.18).normalize()

  // R2 low-discrepancy quasi-random sequence so EVERY prefix covers the FULL front face + top crest + flanks
  // (guarantees zero hollow front donut holes even when loop exits early at targetCards!).
  const maxAttempts = Math.ceil(targetCards * 1.65)
  let emitted = 0

  const posTmp = new Vector3()
  const normTmp = new Vector3()
  const seedOffU = random()
  const seedOffV = random()

  for (let i = 0; i < maxAttempts && emitted < targetCards; i++) {
    const u = (seedOffU + (i + 1) * 0.7548776662466927) % 1
    const v = (seedOffV + (i + 1) * 0.5698402909980532) % 1
    // Front-and-top weighted hemisphere + wrap-around flanks (lz ∈ [-0.16, +1.00])
    const lz = MathUtils.lerp(-0.16, 1.0, Math.pow(u, 0.68))
    const ringR = Math.sqrt(Math.max(0, 1 - lz * lz))
    const theta = v * Math.PI * 2
    const lx = Math.cos(theta) * ringR
    const ly = Math.sin(theta) * ringR

    // Choose depth shell:
    // B1 (foliage-volume): 28% volumetric inner core [0.14..0.56], 40% lush mid pillow [0.56..0.88], 32% crisp rim [0.88..1.05]
    // B2 (proxy-shell outer wrap): 52% dense front+top core blanket [0.62..0.86], 48% silhouette-breaking rim [0.86..1.06]
    let shellTier: 0 | 1 | 2
    let rScale: number
    let normalBlend: number
    let quad: LeafQuadrant
    let baseScale: number
    let outTilt: number
    let ao: number

    const tierPick = (i * 0.6180339887) % 1
    if (!isProxyOuterOnly) {
      if (tierPick < 0.28) {
        shellTier = 0
        rScale = MathUtils.lerp(0.14, 0.56, random())
        normalBlend = 0.88
        quad = random() < 0.70 ? 2 : 0
        baseScale = quad === 2 ? 0.238 : 0.196
        outTilt = 0.08 + random() * 0.10
        ao = MathUtils.lerp(aoCore, aoMid, 0.30)
      } else if (tierPick < 0.68) {
        shellTier = 1
        rScale = MathUtils.lerp(0.56, 0.88, random())
        normalBlend = 0.82
        quad = random() < 0.56 ? 2 : 0
        baseScale = quad === 2 ? 0.212 : 0.176
        outTilt = 0.15 + random() * 0.14
        ao = MathUtils.lerp(aoCore, aoMid, 0.78)
      } else {
        shellTier = 2
        rScale = MathUtils.lerp(0.88, 1.05, random())
        normalBlend = 0.48
        quad = random() < 0.56 ? 0 : 1
        baseScale = quad === 0 ? 0.156 : 0.136
        outTilt = 0.26 + random() * 0.18
        ao = MathUtils.lerp(aoMid, aoRim, 0.84)
      }
    } else {
      if (tierPick < 0.52) {
        shellTier = 1
        rScale = MathUtils.lerp(0.62, 0.86, random())
        normalBlend = 0.82
        quad = random() < 0.68 ? 2 : 0
        baseScale = quad === 2 ? 0.224 : 0.186
        outTilt = 0.14 + random() * 0.14
        ao = MathUtils.lerp(aoCore, aoMid, 0.76)
      } else {
        shellTier = 2
        rScale = MathUtils.lerp(0.86, 1.06, random())
        normalBlend = 0.48
        quad = random() < 0.56 ? 0 : 1
        baseScale = quad === 0 ? 0.158 : 0.138
        outTilt = 0.26 + random() * 0.18
        ao = MathUtils.lerp(aoMid, aoRim, 0.85)
      }
    }

    evalEnvelopePointAndNormal(env, qEnv, lx, ly, lz, rScale, posTmp, normTmp)

    // Project shingle cascade direction onto local ellipsoid tangent plane + organic fan jitter
    const dir = rafterDrift.clone().addScaledVector(normTmp, -rafterDrift.dot(normTmp))
    if (dir.lengthSq() < 1e-4) dir.set(0, -1, 0).addScaledVector(normTmp, normTmp.y)
    dir.normalize()
    const yawJitter = (random() - 0.5) * (shellTier === 2 ? 1.10 : 0.72)
    dir.applyAxisAngle(normTmp, yawJitter)
    // Outer silhouette leaves tilt cleanly outward from the mass for crisp thin botanical edges
    dir.addScaledVector(normTmp, outTilt).normalize()

    // Offset origin slightly back along -dir so card center straddles its ellipsoid sample cleanly
    const len = baseScale * (env.isPrimary ? 1.04 : 0.94) * (0.88 + random() * 0.24)
    const wid = len * (quad === 2 ? 0.92 : quad === 0 ? 0.94 : 0.78)
    const origin = posTmp.clone().addScaledVector(dir, -len * 0.36)

    // Subtle elevation freshness on upper sunlit crest of ellipsoid (purely radial/vertical, relight-safe!)
    const crestLift = smoothstep(-0.6, 0.85, ly) * 0.05
    const cardAo = MathUtils.clamp(ao + crestLift, 0.66, 0.99)

    const ok = appendCurvedCard(
      leafAcc,
      {
        origin,
        dir,
        macroNormal: normTmp,
        length: len,
        width: wid,
        cup: shellTier === 2 ? 0.32 : 0.26,
        droop: shellTier === 2 ? 0.20 : 0.14,
        normalBlend,
        uvBounds: QUAD_UV[quad],
        flipU: random() > 0.5,
        color: makeLeafColor(cardAo, (random() - 0.5) * 0.026, shellTier === 2 ? 0.30 : 0.05),
        minFrontZ: 0.218,
      },
      zones,
      hostBounds,
    )
    if (ok) emitted++
  }

  return emitted
}

// ---------------------------------------------------------------------------
// Variant B2 ('proxy-shell'): Sculpted Low-Poly Organic Bumpy Cushion Mesh
// ---------------------------------------------------------------------------
function appendSculptedProxyShell(
  shellAcc: MeshAccumulator,
  env: EnvelopeSpec,
  hostIndex: HostMeshIndex,
  zones: readonly BreathingZone[],
  hostBounds: Box3,
  lodDrop: number,
  phaseSeed: number,
): void {
  const qEnv = new Quaternion().setFromEuler(new Euler(env.pitch, env.yaw, env.roll, 'YXZ'))
  const uSegs = env.isPrimary ? (lodDrop > 0.4 ? 8 : 10) : (lodDrop > 0.4 ? 7 : 8)
  const vSegs = env.isPrimary ? (lodDrop > 0.4 ? 5 : 6) : (lodDrop > 0.4 ? 4 : 5)

  const centerVec = new Vector3(env.center[0], env.center[1], env.center[2])
  const aoCenter = sampleClusterAo(centerVec, hostIndex, 0.14)
  const aoFront = sampleClusterAo(centerVec.clone().add(new Vector3(0, 0.04, env.radii[2] * 0.54)), hostIndex, 0.58)

  // Compact occluded interior volume core (~54% of envelope radius) with strong multi-lobe organic displacement
  const baseR = 0.54
  const verts: Vector3[] = []
  const ellipNorms: Vector3[] = []
  const uvs: [number, number][] = []
  const cols: [number, number, number][] = []

  const posTmp = new Vector3()
  const normTmp = new Vector3()

  const addShellPoint = (theta: number, phi: number, uCoord: number, vCoord: number) => {
    const cPhi = Math.cos(phi)
    const lx = Math.cos(theta) * cPhi
    const ly = Math.sin(phi)
    const lz = -Math.sin(theta) * cPhi

    // Strong multi-lobe botanical clump undulation (±16%) so any interior glimpse reads as organic foliage
    const bump = 1
      + 0.115 * Math.sin(3 * theta + phaseSeed) * Math.cos(2 * phi)
      + 0.075 * Math.cos(5 * theta - 3 * phi + phaseSeed * 1.7)
      + 0.050 * Math.sin(4 * theta + 4 * phi + phaseSeed * 0.6)

    evalEnvelopePointAndNormal(env, qEnv, lx, ly, lz, baseR * bump, posTmp, normTmp)
    if (posTmp.z < 0.215) posTmp.z = 0.215
    clampPointSafe(posTmp, zones, hostBounds, 0.010)

    verts.push(posTmp.clone())
    ellipNorms.push(normTmp.clone())
    uvs.push([uCoord, vCoord])

    // Relight-safe AO strictly in [0.64, 0.96]
    const frontness = smoothstep(-0.4, 0.85, lz)
    const crest = smoothstep(-0.6, 0.8, ly) * 0.06
    const ao = MathUtils.clamp(MathUtils.lerp(aoCenter, aoFront, frontness) + crest, 0.65, 0.96)
    cols.push([
      MathUtils.clamp(ao * 0.95, 0.62, 0.96),
      MathUtils.clamp(ao * 1.00, 0.65, 0.96),
      MathUtils.clamp(ao * 0.92, 0.60, 0.96),
    ])
  }

  // Bottom pole (index 0)
  addShellPoint(0, -Math.PI * 0.5, 0.5, 0)
  // Interior latitude rings (vSegs - 1 rings of uSegs vertices)
  for (let iv = 1; iv < vSegs; iv++) {
    const vf = iv / vSegs
    const phi = MathUtils.lerp(-Math.PI * 0.5, Math.PI * 0.5, vf)
    for (let iu = 0; iu < uSegs; iu++) {
      const uf = iu / uSegs
      const theta = uf * Math.PI * 2
      addShellPoint(theta, phi, uf, vf)
    }
  }
  // Top pole (last index)
  const topPoleLocal = verts.length
  addShellPoint(0, Math.PI * 0.5, 0.5, 1)

  // Assemble triangle index list (CCW outward)
  const localTris: number[] = []
  // Bottom cap
  for (let iu = 0; iu < uSegs; iu++) {
    const iNext = (iu + 1) % uSegs
    localTris.push(0, 1 + iNext, 1 + iu)
  }
  // Middle quad bands
  for (let iv = 0; iv < vSegs - 2; iv++) {
    const r0 = 1 + iv * uSegs
    const r1 = 1 + (iv + 1) * uSegs
    for (let iu = 0; iu < uSegs; iu++) {
      const iNext = (iu + 1) % uSegs
      localTris.push(
        r0 + iu, r0 + iNext, r1 + iNext,
        r0 + iu, r1 + iNext, r1 + iu,
      )
    }
  }
  // Top cap
  const lastRing = 1 + (vSegs - 2) * uSegs
  for (let iu = 0; iu < uSegs; iu++) {
    const iNext = (iu + 1) % uSegs
    localTris.push(lastRing + iu, lastRing + iNext, topPoleLocal)
  }

  // Compute sculpted face-averaged normals, then blend 0.72 toward smooth ellipsoid gradient normal
  const smoothNs: Vector3[] = Array.from({ length: verts.length }, () => new Vector3())
  const e1 = new Vector3()
  const e2 = new Vector3()
  const fn = new Vector3()
  for (let ti = 0; ti < localTris.length; ti += 3) {
    const a = localTris[ti], b = localTris[ti + 1], c = localTris[ti + 2]
    e1.subVectors(verts[b], verts[a])
    e2.subVectors(verts[c], verts[a])
    fn.crossVectors(e1, e2)
    smoothNs[a].add(fn)
    smoothNs[b].add(fn)
    smoothNs[c].add(fn)
  }

  const baseIdx = accVertexCount(shellAcc)
  for (let i = 0; i < verts.length; i++) {
    const n = smoothNs[i]
    if (n.lengthSq() > 1e-8) n.normalize()
    else n.copy(ellipNorms[i])
    n.lerp(ellipNorms[i], 0.72).normalize()

    const v = verts[i]
    const [u, vUv] = uvs[i]
    const [cr, cg, cb] = cols[i]
    pushVertex(shellAcc, v.x, v.y, v.z, n.x, n.y, n.z, u, vUv, cr, cg, cb)
  }

  for (let ti = 0; ti < localTris.length; ti++) {
    shellAcc.idx.push(baseIdx + localTris[ti])
  }
}

// ---------------------------------------------------------------------------
// Focal Warm Amber Buds (5 hand-composed sunlit upper primary crown spots ONLY!)
// ---------------------------------------------------------------------------
const BUD_UV: readonly [number, number, number, number] = [0.02, 0.98, 0.02, 0.98]

function emitFocalBuds(
  budAcc: MeshAccumulator,
  focalBuds: readonly FocalBudSpec[],
  zones: readonly BreathingZone[],
  hostBounds: Box3,
): number {
  let cards = 0
  for (let i = 0; i < focalBuds.length; i++) {
    const bud = focalBuds[i]
    const rBud = rng(seedFor(bud.seed, 3107))
    const pos = new Vector3(bud.position[0], bud.position[1], bud.position[2])
    const n = new Vector3(bud.normal[0], bud.normal[1], bud.normal[2]).normalize()

    // 2 gently splayed delicate sprays blooming forward out of the sunlit front crown (never poking above ridge)
    for (let k = 0; k < 2; k++) {
      const sgn = k === 0 ? -1 : 1
      const dir = new Vector3(
        sgn * 0.48 + (rBud() - 0.5) * 0.16,
        0.34 + (rBud() - 0.5) * 0.14,
        0.80 + (rBud() - 0.5) * 0.10,
      ).normalize()
      const macroN = n.clone().add(new Vector3(sgn * 0.22, 0.24, 0.30)).normalize()
      const len = bud.scale * (k === 0 ? 1.0 : 0.86)
      const ok = appendCurvedCard(
        budAcc,
        {
          origin: pos.clone().addScaledVector(dir, -len * 0.32),
          dir,
          macroNormal: macroN,
          length: len,
          width: len * 0.88,
          cup: 0.26,
          droop: 0.10,
          normalBlend: 0.55,
          uvBounds: BUD_UV,
          flipU: k === 1,
          color: [0.99, 0.97, 0.92],
          minFrontZ: 0.22,
        },
        zones,
        hostBounds,
      )
      if (ok) cards++
    }
  }
  return cards
}

// ---------------------------------------------------------------------------
// Public Entry: buildVineV2Prototype
// ---------------------------------------------------------------------------
export function buildVineV2Prototype(opts: BuildVineV2Options): BuiltVineV2 {
  const tStart = performance.now()
  const { blueprint, hostIndex, variant } = opts
  const seed = opts.seed ?? 5110
  const lodDrop = MathUtils.clamp(opts.lodDrop ?? 0, 0, 0.75)
  const coldHostMs = opts.coldHostMs ?? 0
  const random = rng(seedFor(seed, 9041))

  const zones = blueprint.breathingZones
  const hostBounds = hostIndex.bounds

  const stemAcc = makeAccumulator()
  const leafAcc = makeAccumulator()
  const shellAcc = variant === 'proxy-shell' ? makeAccumulator() : undefined
  const budAcc = makeAccumulator()

  // 1. Bare Woody Skeleton (Paths 1–9) — identical across B1 and B2!
  const pathCurves = new Map<number, CatmullRomCurve3>()
  for (let i = 0; i < blueprint.paths.length; i++) {
    const path = blueprint.paths[i]
    const isOrder0 = path.parentId === undefined
    const segCount = Math.max(
      4,
      Math.round((isOrder0 ? 9 : 5) * (1 - lodDrop * 0.35)),
    )
    const radialSegs = isOrder0 ? (lodDrop > 0.45 ? 4 : 5) : 4
    const { curve, sampled } = buildCurveFromPath(path, segCount, hostIndex, zones, hostBounds)
    pathCurves.set(path.id, curve)
    appendStemTube(stemAcc, sampled, path.baseRadius, path.tipRadius, radialSegs, zones, hostBounds, hostIndex)
  }

  // 2. Strict Arc-Length Climbing Phyllotaxis (Paths with role === 'climb') — identical across B1 and B2!
  let climbCards = 0
  for (let i = 0; i < blueprint.paths.length; i++) {
    const path = blueprint.paths[i]
    if (path.role !== 'climb') continue
    const curve = pathCurves.get(path.id)
    if (!curve) continue
    climbCards += emitClimbingPhyllotaxis(leafAcc, path, curve, hostIndex, zones, hostBounds, random, lodDrop)
  }

  // 3. Hanging Curtains (Decision 3 — identical across B1 and B2!)
  let totalCurtainTris = 0
  let totalCurtainCards = 0
  for (let i = 0; i < blueprint.curtains.length; i++) {
    const res = emitCurtain(stemAcc, leafAcc, blueprint.curtains[i], hostIndex, zones, hostBounds, random, lodDrop)
    totalCurtainTris += res.curtainTris
    totalCurtainCards += res.curtainCards
  }

  // 4. Sculpted 3D Ellipsoidal Envelopes — Controlled A/B Split at Matched Triangle Budget (~4,800–5,100 tris)!
  //    B1 ('foliage-volume'): ~372 volumetric 3-shell curved cards (~2,232 tris), ZERO shellMesh.
  //    B2 ('proxy-shell'): ~492 compact 0.54x organic bumpy shell tris + ~290 dense front+top wrapping cards (~1,740 tris) = ~2,232 tris.
  const totalEnvWeight = blueprint.envelopes.reduce((acc, e) => {
    const vol = Math.pow(e.radii[0] * e.radii[1] * e.radii[2], 0.55)
    return acc + vol * e.density
  }, 0) || 1

  const targetEnvelopeCards = Math.max(
    48,
    Math.round((variant === 'foliage-volume' ? 372 : 290) * (1 - lodDrop)),
  )

  let envCards = 0
  for (let i = 0; i < blueprint.envelopes.length; i++) {
    const env = blueprint.envelopes[i]
    const w = Math.pow(env.radii[0] * env.radii[1] * env.radii[2], 0.55) * env.density
    const envTarget = Math.max(12, Math.round(targetEnvelopeCards * (w / totalEnvWeight)))

    if (shellAcc) {
      appendSculptedProxyShell(shellAcc, env, hostIndex, zones, hostBounds, lodDrop, seed * 0.01 + i * 1.37)
    }

    envCards += emitEnvelopeVolumeCards(
      leafAcc,
      env,
      envTarget,
      variant === 'proxy-shell',
      hostIndex,
      zones,
      hostBounds,
      random,
    )
  }

  // 5. Independent Focal Warm Amber Buds (5 sunlit upper primary crown spots ONLY!)
  const budCards = emitFocalBuds(budAcc, blueprint.focalBuds, zones, hostBounds)

  // 6. Commit Three.js Meshes & Standard PBR Materials
  const tCommitStart = performance.now()
  const mats = createVineV2Materials(variant === 'proxy-shell')

  const group = new Group()
  group.name = `VineV2_${variant}`

  const stemGeo = finalizeGeometry(stemAcc)
  const stemMesh = new Mesh(stemGeo, mats.stem)
  stemMesh.name = 'VineV2_Stems'
  stemMesh.castShadow = true
  stemMesh.receiveShadow = true
  group.add(stemMesh)

  const leafGeo = finalizeGeometry(leafAcc)
  const leafMesh = new Mesh(leafGeo, mats.leaves)
  leafMesh.name = 'VineV2_Leaves'
  leafMesh.castShadow = true
  leafMesh.receiveShadow = false
  leafMesh.userData.noReceiveShadow = true
  group.add(leafMesh)

  let shellMesh: Mesh | undefined
  if (shellAcc && mats.shell) {
    const shellGeo = finalizeGeometry(shellAcc)
    shellMesh = new Mesh(shellGeo, mats.shell)
    shellMesh.name = 'VineV2_ProxyShell'
    shellMesh.castShadow = true
    shellMesh.receiveShadow = true
    group.add(shellMesh)
  }

  let budMesh: Mesh | undefined
  if (accTriCount(budAcc) > 0) {
    const budGeo = finalizeGeometry(budAcc)
    budMesh = new Mesh(budGeo, mats.buds)
    budMesh.name = 'VineV2_FocalBuds'
    budMesh.castShadow = true
    budMesh.receiveShadow = false
    budMesh.userData.noReceiveShadow = true
    group.add(budMesh)
  } else {
    mats.buds.dispose()
  }

  const tEnd = performance.now()
  const meshCommitMs = Number((tEnd - tCommitStart).toFixed(2))
  const hotRebuildMs = Number((tEnd - tStart).toFixed(2))
  const totalMs = Number((coldHostMs + hotRebuildMs).toFixed(2))

  const stemTris = accTriCount(stemAcc)
  const shellTris = shellAcc ? accTriCount(shellAcc) : 0
  const allLeafMeshTris = accTriCount(leafAcc)
  const curtainTris = totalCurtainTris
  const leafTris = allLeafMeshTris - curtainTris
  const budTris = accTriCount(budAcc)
  const totalTris = stemTris + shellTris + curtainTris + leafTris + budTris
  const vertices =
    accVertexCount(stemAcc)
    + accVertexCount(leafAcc)
    + (shellAcc ? accVertexCount(shellAcc) : 0)
    + accVertexCount(budAcc)
  const drawCalls = 2 + (shellMesh ? 1 : 0) + (budMesh ? 1 : 0)

  const stats: VineV2Stats = {
    variant,
    stemTris,
    shellTris,
    curtainTris,
    leafTris,
    budTris,
    totalTris,
    vertices,
    leafCards: climbCards + envCards + totalCurtainCards + budCards,
    curtains: blueprint.curtains.length,
    drawCalls,
    timings: {
      coldHostMs: Number(coldHostMs.toFixed(2)),
      hotRebuildMs,
      meshCommitMs,
      totalMs,
    },
  }

  const built: BuiltVineV2 = {
    group,
    stemMesh,
    leafMesh,
    shellMesh,
    budMesh,
    stats,
    dispose() {
      disposeVineV2ViewModeCache(built)
      stemMesh.geometry.dispose()
      mats.stem.dispose()
      leafMesh.geometry.dispose()
      mats.leaves.dispose()
      if (shellMesh) {
        shellMesh.geometry.dispose()
        mats.shell?.dispose()
      }
      if (budMesh) {
        budMesh.geometry.dispose()
        mats.buds.dispose()
      }
    },
  }

  return built
}
