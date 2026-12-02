import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Vector3,
} from 'three'
import { defaultUnderwater, type TreeSpec, type UnderwaterBaseStyle, type UnderwaterMorph, type UnderwaterSpec } from './spec'

export interface UnderwaterBuildResult {
  primaryGeometry: BufferGeometry
  baseGeometry?: BufferGeometry
  grassGeometry?: BufferGeometry
  morph: UnderwaterMorph
  partCount: number
  tipCount: number
  grassCount: number
}

interface ColorMeta {
  kind: 'primary' | 'base' | 'grass'
  /** Per-vertex [t0, t1, t2, t3]:
   * - primary kelp/coral: [gradT (0..1), aoWeight (0..1), tierShade, midHighlight]
   * - primary sponge:     [midW, rimW, innerW, aoDepth]
   * - base:               [shade (0..1), topFactor (0..1), 0, 0]
   * - grass:              [u (0..1), tone, 0, 0]
   */
  weights: Float32Array
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo
  return v < lo ? lo : v > hi ? hi : v
}

function clampInt(v: number, lo: number, hi: number, fallback = lo): number {
  if (!Number.isFinite(v)) return clamp(Math.round(fallback), lo, hi)
  const r = Math.round(v)
  return r < lo ? lo : r > hi ? hi : r
}

function finiteOr(v: number, fallback: number): number {
  return Number.isFinite(v) ? v : fallback
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1)
  return t * t * (3 - 2 * t)
}

function makeRng(seed: number): () => number {
  let s = (seed >>> 0) || 1
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

interface MeshAccumulator {
  pos: number[]
  uv: number[]
  col: number[]
  idx: number[]
  meta: number[]
}

function createAcc(): MeshAccumulator {
  return { pos: [], uv: [], col: [], idx: [], meta: [] }
}

function pushVert(
  acc: MeshAccumulator,
  x: number,
  y: number,
  z: number,
  u: number,
  v: number,
  r: number,
  g: number,
  b: number,
  w0: number,
  w1: number,
  w2: number,
  w3: number,
): number {
  const id = acc.pos.length / 3
  acc.pos.push(x, y, z)
  acc.uv.push(u, v)
  acc.col.push(clamp(r, 0, 1), clamp(g, 0, 1), clamp(b, 0, 1))
  acc.meta.push(w0, w1, w2, w3)
  return id
}

function pushTri(acc: MeshAccumulator, a: number, b: number, c: number) {
  acc.idx.push(a, b, c)
}

function pushQuad(acc: MeshAccumulator, a: number, b: number, c: number, d: number) {
  acc.idx.push(a, b, c, a, c, d)
}

function finalizeGeometry(acc: MeshAccumulator, metaKind: ColorMeta['kind']): BufferGeometry {
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(new Float32Array(acc.pos), 3))
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(acc.uv), 2))
  geo.setAttribute('color', new BufferAttribute(new Float32Array(acc.col), 3))
  geo.setIndex(acc.idx)
  geo.computeVertexNormals()
  // Sanitize any degenerate triangle normal so all vertex normals stay finite unit length
  const normAttr = geo.getAttribute('normal') as BufferAttribute
  for (let i = 0; i < normAttr.count; i++) {
    const nx = normAttr.getX(i)
    const ny = normAttr.getY(i)
    const nz = normAttr.getZ(i)
    const len = Math.hypot(nx, ny, nz)
    if (!Number.isFinite(len) || len < 1e-5) {
      normAttr.setXYZ(i, 0, 1, 0)
    } else if (Math.abs(len - 1) > 1e-4) {
      normAttr.setXYZ(i, nx / len, ny / len, nz / len)
    }
  }
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  geo.userData.uwColorMeta = {
    kind: metaKind,
    weights: new Float32Array(acc.meta),
  } satisfies ColorMeta
  return geo
}

function evalThreeStop(cBase: Color, cMid: Color, cTip: Color, t: number, out: Color): Color {
  const u = clamp(t, 0, 1)
  if (u < 0.48) {
    return out.copy(cBase).lerp(cMid, u / 0.48)
  }
  return out.copy(cMid).lerp(cTip, (u - 0.48) / 0.52)
}

/**
 * Recomputes vertex colors in-place in < 0.1 ms when color / aoStrength sliders change live.
 */
export function recolorUnderwaterGeometry(geo: BufferGeometry, uw: UnderwaterSpec): boolean {
  const meta = geo.userData?.uwColorMeta as ColorMeta | undefined
  const colAttr = geo.getAttribute('color') as BufferAttribute | undefined
  if (!meta || !colAttr) return false
  const w = meta.weights
  const n = colAttr.count
  if (w.length < n * 4) return false

  const tmp = new Color()
  const aoStrength = clamp(uw.aoStrength, 0, 1)
  if (meta.kind === 'primary') {
    const cBase = new Color(uw.colorBase)
    const cMid = new Color(uw.colorMid)
    const cTip = new Color(uw.colorTip)
    if (uw.morph === 'sponge') {
      const cDeepBase = cBase.clone().multiplyScalar(lerp(0.55, 0.16, aoStrength))
      for (let i = 0; i < n; i++) {
        const o = i * 4
        const midW = w[o]
        const rimW = w[o + 1]
        const innerW = w[o + 2]
        const aoDepth = w[o + 3]
        if (innerW > 0.5) {
          const depthDark = lerp(1.0, lerp(0.52, 0.14, aoStrength), aoDepth)
          tmp.copy(cTip).lerp(cBase, clamp(aoDepth * 1.4, 0, 1)).lerp(cDeepBase, clamp((aoDepth - 0.25) / 0.75, 0, 1))
          tmp.multiplyScalar(depthDark)
        } else {
          tmp.copy(cBase).lerp(cMid, midW).lerp(cTip, rimW)
          const aoMul = lerp(1.0, 1.0 - 0.34 * aoStrength, aoDepth)
          tmp.multiplyScalar(aoMul)
        }
        colAttr.setXYZ(i, clamp(tmp.r, 0, 1), clamp(tmp.g, 0, 1), clamp(tmp.b, 0, 1))
      }
    } else {
      for (let i = 0; i < n; i++) {
        const o = i * 4
        const gradT = w[o]
        const aoWeight = w[o + 1]
        const tierShade = w[o + 2]
        const midHighlight = w[o + 3]
        evalThreeStop(cBase, cMid, cTip, gradT, tmp)
        const aoMul = lerp(1.0, 1.0 - 0.45 * aoStrength, aoWeight)
        const mul = tierShade * midHighlight * aoMul
        colAttr.setXYZ(i, clamp(tmp.r * mul, 0, 1), clamp(tmp.g * mul, 0, 1), clamp(tmp.b * mul, 0, 1))
      }
    }
  } else if (meta.kind === 'base') {
    const bCol = new Color(uw.baseColor)
    const dark = bCol.clone().multiplyScalar(0.48)
    const light = bCol.clone().lerp(new Color('#ffffff'), 0.26)
    for (let i = 0; i < n; i++) {
      const o = i * 4
      const shade = w[o]
      const topF = w[o + 1]
      tmp.copy(dark).lerp(bCol, smoothstep(0.05, 0.55, topF)).lerp(light, smoothstep(0.60, 1.0, topF) * 0.55)
      tmp.multiplyScalar(shade)
      colAttr.setXYZ(i, clamp(tmp.r, 0, 1), clamp(tmp.g, 0, 1), clamp(tmp.b, 0, 1))
    }
  } else {
    const gCol = new Color(uw.grassColor)
    const gBase = gCol.clone().multiplyScalar(0.46)
    const gTip = gCol.clone().lerp(new Color('#d8ff88'), 0.34)
    for (let i = 0; i < n; i++) {
      const o = i * 4
      const u = w[o]
      const tone = w[o + 1]
      tmp.copy(gBase).lerp(gCol, smoothstep(0.0, 0.55, u)).lerp(gTip, smoothstep(0.45, 1.0, u))
      tmp.multiplyScalar(tone)
      colAttr.setXYZ(i, clamp(tmp.r, 0, 1), clamp(tmp.g, 0, 1), clamp(tmp.b, 0, 1))
    }
  }
  colAttr.needsUpdate = true
  return true
}

function buildKelpMesh(uw: UnderwaterSpec, seed: number, lodDrop: number, flatCards: boolean): { geometry: BufferGeometry; partCount: number } {
  const rng = makeRng(seed * 73 + 19)
  const count = clampInt(uw.count, 1, 24, 1)
  const baseH = Math.max(0.3, finiteOr(uw.height, defaultUnderwater.height))
  const spread = Math.max(0.1, finiteOr(uw.spread, defaultUnderwater.spread))
  const wBase = Math.max(0.02, finiteOr(uw.thickness, defaultUnderwater.thickness))
  const waveAmpScale = clamp(uw.wave, 0, 1)
  const aoStrength = clamp(uw.aoStrength, 0, 1)

  const segV = Math.max(9, Math.round(lerp(24, 9, lodDrop)))
  const sSamples = (!flatCards && lodDrop < 0.30)
    ? [-1.0, -0.68, -0.32, 0.0, 0.32, 0.68, 1.0]
    : (lodDrop < 0.70
        ? [-1.0, -0.50, 0.0, 0.50, 1.0]
        : [-1.0, 0.0, 1.0])
  const nS = sSamples.length

  const cBase = new Color(uw.colorBase)
  const cMid = new Color(uw.colorMid)
  const cTip = new Color(uw.colorTip)
  const tmpC = new Color()
  const acc = createAcc()

  const yRootAnchor = uw.baseStyle === 'none' ? 0.0 : (uw.baseStyle === 'sand-mound' ? 0.025 : 0.035)
  const colSlotW = 1.0 / count
  const uPad = 0.025 * colSlotW

  const crossHeight = (s: number, midThick: number, wRatio: number): number => {
    const ridge = midThick * Math.exp(-((s / 0.16) ** 2))
    const body = 0.0020 * wRatio * (1 - s * s)
    const furrow = -0.0012 * wRatio * Math.exp(-(((Math.abs(s) - 0.32) / 0.14) ** 2)) * (1 - s * s)
    return Math.max(0.00035 * wRatio * (1 - s * s), ridge + body + furrow)
  }

  const bladeSpecs: Array<{
    x0: number; z0: number; y0: number; h: number; wMax: number; leanX: number; depthArc: number;
    amp: number; freq: number; phase: number; twistRad: number; tierDark: number; ruffPh: number
  }> = []

  // First 2-3 rear tall hero blades + mid tier + foreground accent blades
  for (let i = 0; i < count; i++) {
    const frac = count === 1 ? 0.5 : i / (count - 1)
    const isRear = i < Math.ceil(count * 0.35)
    const isFront = i >= Math.floor(count * 0.68)
    const xSpread = lerp(-spread * 0.42, spread * 0.42, (i + 0.5) / count) + (rng() - 0.5) * spread * 0.18
    const zPos = isRear ? (0.04 + rng() * 0.05) : isFront ? (-0.05 - rng() * 0.04) : ((rng() - 0.5) * 0.05)
    const hRatio = isRear ? lerp(0.88, 1.0, rng()) : isFront ? lerp(0.45, 0.72, rng()) : lerp(0.68, 0.90, rng())
    const h = baseH * hRatio
    const wMax = Math.min(h * 0.25, wBase * lerp(0.76, 1.12, hRatio))
    const rawLean = xSpread * (1.08 + rng() * 0.48) + (rng() - 0.5) * spread * 0.34
    const leanX = clamp(rawLean, -h * 0.44, h * 0.44)
    const depthArc = h * ((zPos > 0 ? 0.042 : -0.060) + (rng() - 0.5) * 0.040)
    const freq = 0.95 + rng() * 0.30
    // Keep ribbon curvature radius comfortably larger than half-width (R_curv > 0.5 * wMax) to prevent bowtie self-folds
    const rawAmp = h * (0.048 + 0.068 * waveAmpScale) * (0.85 + 0.30 * rng())
    const maxAmpForCurv = (0.50 * h * h) / (Math.max(0.02, 0.5 * wMax) * ((2 * Math.PI * freq) ** 2))
    const amp = Math.min(rawAmp, maxAmpForCurv)
    const phase = rng() * Math.PI * 2
    const twistDeg = (xSpread >= 0 ? 1 : -1) * (16 + rng() * 16) * (0.4 + 0.6 * waveAmpScale)
    const tierDark = isRear ? lerp(0.60, 0.76, frac) : isFront ? lerp(1.02, 1.12, rng()) : lerp(0.82, 0.96, rng())
    const ruffPh = rng() * Math.PI * 2
    bladeSpecs.push({
      x0: xSpread * 0.36,
      z0: zPos,
      y0: yRootAnchor,
      h,
      wMax,
      leanX,
      depthArc,
      amp,
      freq,
      phase,
      twistRad: (twistDeg * Math.PI) / 180,
      tierDark,
      ruffPh,
    })
  }

  const refN = new Vector3(0, 0, 1) // Front faces +Z in Three.js Y-up
  const tan = new Vector3()
  const lat = new Vector3()
  const nrm = new Vector3()
  const latR = new Vector3()
  const nrmR = new Vector3()

  for (let bIdx = 0; bIdx < bladeSpecs.length; bIdx++) {
    const b = bladeSpecs[bIdx]
    const spine: Vector3[] = []
    for (let j = 0; j <= segV; j++) {
      const t = j / segV
      const px = b.x0 + b.leanX * (t ** 1.15) + b.amp * Math.sin(2 * Math.PI * b.freq * t + b.phase) * Math.sin(Math.PI * 0.88 * t)
      const pz = b.z0 + b.depthArc * Math.sin(Math.PI * t) + 0.32 * b.amp * Math.cos(2 * Math.PI * b.freq * t + b.phase) * t
      const py = b.y0 + b.h * t
      spine.push(new Vector3(px, py, pz))
    }

    const uFront0 = bIdx * colSlotW + uPad
    const uFront1 = (bIdx + 0.48) * colSlotW - uPad
    const uBack0 = (bIdx + 0.52) * colSlotW + uPad
    const uBack1 = (bIdx + 1.0) * colSlotW - uPad
    const uFrontPts = sSamples.map((_, k) => lerp(uFront0, uFront1, k / (nS - 1)))
    const uBackPts = sSamples.map((_, k) => lerp(uBack0, uBack1, k / (nS - 1)))
    const uMidFront = 0.5 * (uFront0 + uFront1)
    const uMidBack = 0.5 * (uBack0 + uBack1)

    // Separate front and back vertex grids so s = ±1.0 knife-edge margins NEVER average ~180° normals!
    const frontRings: number[][] = []
    const backRings: number[][] = []
    const ringV: number[] = []
    const stepLen = Math.max(0.004, b.h / segV)
    const ruffCycles = Math.min(3.6, segV * 0.28)
    const maxAxRuffle = (0.14 * stepLen) / Math.max(0.25, Math.sin(Math.min(Math.PI * 0.5, (Math.PI * ruffCycles) / segV)))
    const lodRuffScale = clamp((segV - 8) / 14, 0.2, 1)
    const bladeVertStart = acc.pos.length / 3

    for (let j = 0; j < segV; j++) {
      const t = j / segV
      tan.subVectors(spine[j + 1], spine[j]).normalize()
      lat.crossVectors(tan, refN)
      if (lat.lengthSq() < 1e-6) lat.set(1, 0, 0)
      else lat.normalize()
      nrm.crossVectors(lat, tan).normalize()

      const tw = b.twistRad * smoothstep(0.08, 0.92, t)
      const ct = Math.cos(tw)
      const st = Math.sin(tw)
      latR.copy(lat).multiplyScalar(ct).addScaledVector(nrm, st)
      nrmR.copy(nrm).multiplyScalar(ct).addScaledVector(lat, -st)

      const w = b.wMax * (0.28 + 0.72 * (Math.sin(Math.PI * (t ** 0.78)) ** 0.65)) * (1.0 - 0.90 * (t ** 4.2))
      const wRatio = Math.min(clamp(w / Math.max(0.02, b.wMax), 0.1, 1.2), Math.max(0.15, w / 0.05))
      const midThick = Math.min(w * 0.075, 0.010 * (1.0 - 0.55 * t) * clamp(b.wMax / 0.12, 0.6, 1.4))
      const ruffleAmp = waveAmpScale * lodRuffScale * Math.min(0.020, w * 0.10, maxAxRuffle)
      const ruffleWave = ruffleAmp * Math.sin(2 * Math.PI * ruffCycles * t + b.ruffPh) * Math.sin(Math.PI * t)
      const vUv = lerp(0.065, 0.955, j / Math.max(1, segV - 1))
      ringV.push(vUv)

      evalThreeStop(cBase, cMid, cTip, t, tmpC)
      const aoWeight = Math.max(0, 1 - t * 3.2)
      const aoMul = lerp(1.0, 1.0 - 0.45 * aoStrength, aoWeight)

      const fRing: number[] = []
      const bRing: number[] = []

      // Front side: s from -1.0 to +1.0
      for (let k = 0; k < nS; k++) {
        const s = sSamples[k]
        const hProf = crossHeight(s, midThick, wRatio)
        const ruffle = ruffleWave * (Math.abs(s) ** 1.6)
        const offsetN = (k === 0 || k === nS - 1) ? ruffle : (hProf + ruffle)
        const vx = spine[j].x + latR.x * (0.5 * w * s) + nrmR.x * offsetN
        const vy = spine[j].y + latR.y * (0.5 * w * s) + nrmR.y * offsetN
        const vz = spine[j].z + latR.z * (0.5 * w * s) + nrmR.z * offsetN
        const midBoost = Math.abs(s) < 0.08 ? 1.14 : (Math.abs(Math.abs(s) - 0.32) < 0.08 ? 0.86 : 1.0)
        const mul = b.tierDark * midBoost * aoMul
        fRing.push(pushVert(acc, vx, vy, vz, uFrontPts[k], vUv, tmpC.r * mul, tmpC.g * mul, tmpC.b * mul, t, aoWeight, b.tierDark, midBoost))
      }

      // Back side: s from +1.0 down to -1.0 (separate vertices at margins for crisp split normals)
      for (let k = 0; k < nS; k++) {
        const s = sSamples[nS - 1 - k]
        const hProf = crossHeight(s, midThick, wRatio)
        const ruffle = ruffleWave * (Math.abs(s) ** 1.6)
        const offsetN = (k === 0 || k === nS - 1) ? ruffle : (-hProf + ruffle)
        const vx = spine[j].x + latR.x * (0.5 * w * s) + nrmR.x * offsetN
        const vy = spine[j].y + latR.y * (0.5 * w * s) + nrmR.y * offsetN
        const vz = spine[j].z + latR.z * (0.5 * w * s) + nrmR.z * offsetN
        const midBoost = Math.abs(s) < 0.08 ? 1.08 : (Math.abs(Math.abs(s) - 0.32) < 0.08 ? 0.88 : 0.96)
        const mul = b.tierDark * 0.92 * midBoost * aoMul
        bRing.push(pushVert(acc, vx, vy, vz, uBackPts[k], vUv, tmpC.r * mul, tmpC.g * mul, tmpC.b * mul, t, aoWeight, b.tierDark * 0.92, midBoost))
      }

      frontRings.push(fRing)
      backRings.push(bRing)
    }

    // Side quads (positive UV winding + CCW outward 3D normals on both front and back sheets)
    for (let j = 0; j < segV - 1; j++) {
      const fa = frontRings[j]
      const fb = frontRings[j + 1]
      const ba = backRings[j]
      const bb = backRings[j + 1]
      for (let k = 0; k < nS - 1; k++) {
        pushQuad(acc, fa[k], fa[k + 1], fb[k + 1], fb[k])
        pushQuad(acc, ba[k], ba[k + 1], bb[k + 1], bb[k])
      }
    }

    // Separate front & back tip apex vertices for split-normal tips and positive UV winding
    const tipP = spine[spine.length - 1]
    const tipY = Math.max(0.0, tipP.y)
    evalThreeStop(cBase, cMid, cTip, 1.0, tmpC)
    const tipMulF = b.tierDark * 1.04
    const tipMulB = b.tierDark * 0.96
    const vTipF = pushVert(acc, tipP.x, tipY, tipP.z, uMidFront, 0.985, tmpC.r * tipMulF, tmpC.g * tipMulF, tmpC.b * tipMulF, 1.0, 0.0, tipMulF, 1.0)
    const vTipB = pushVert(acc, tipP.x, tipY, tipP.z, uMidBack, 0.985, tmpC.r * tipMulB, tmpC.g * tipMulB, tmpC.b * tipMulB, 1.0, 0.0, tipMulB, 1.0)
    const fLast = frontRings[frontRings.length - 1]
    const bLast = backRings[backRings.length - 1]
    for (let k = 0; k < nS - 1; k++) {
      pushTri(acc, fLast[k], fLast[k + 1], vTipF)
      pushTri(acc, bLast[k], bLast[k + 1], vTipB)
    }

    // Preserve planar base ring by lifting the blade rigidly if any vertex dipped below y = 0
    const bladeVertEnd = acc.pos.length / 3
    let bladeMinY = Infinity
    for (let vi = bladeVertStart; vi < bladeVertEnd; vi++) {
      const vy = acc.pos[vi * 3 + 1]
      if (vy < bladeMinY) bladeMinY = vy
    }
    if (bladeMinY < 0) {
      const lift = -bladeMinY
      for (let vi = bladeVertStart; vi < bladeVertEnd; vi++) {
        acc.pos[vi * 3 + 1] += lift
      }
    }
  }

  return { geometry: finalizeGeometry(acc, 'primary'), partCount: count }
}

function buildCoralMesh(uw: UnderwaterSpec, seed: number, lodDrop: number): { geometry: BufferGeometry; partCount: number; tipCount: number } {
  const rng = makeRng(seed * 131 + 7)
  const primaryCount = clampInt(uw.count, 1, 18, 1)
  const branchLevels = clampInt(uw.branchLevels, 1, 4, defaultUnderwater.branchLevels)
  const baseH = Math.max(0.3, finiteOr(uw.height, defaultUnderwater.height))
  const spread = Math.max(0.12, finiteOr(uw.spread, defaultUnderwater.spread))
  const rRoot = Math.max(0.015, finiteOr(uw.thickness, defaultUnderwater.thickness))
  const waveAmp = 0.012 * clamp(uw.wave, 0, 1) * (baseH / 1.0)
  const tipRound = clamp(uw.tipRoundness, 0, 1)
  const aoStrength = clamp(uw.aoStrength, 0, 1)

  const nRad = Math.max(5, Math.round(lerp(12, 5, lodDrop)))
  const nStepsBase = Math.max(4, Math.round(lerp(9, 4, lodDrop)))
  const maxCapRings = tipRound < 0.05 ? 0 : Math.max(1, Math.round(lerp(1 + tipRound * 3, 1, lodDrop)))

  const cBase = new Color(uw.colorBase)
  const cMid = new Color(uw.colorMid)
  const cTip = new Color(uw.colorTip)
  const tmpC = new Color()
  const acc = createAcc()

  const yBase = uw.baseStyle === 'none' ? 0.0 : (uw.baseStyle === 'sand-mound' ? 0.025 : 0.04)
  const refN = new Vector3(0, 0, 1)
  const tan = new Vector3()
  const lat = new Vector3()
  const nrm = new Vector3()
  let limbCount = 0
  let tipCount = 0

  const addSpline = (
    pts: [Vector3, Vector3, Vector3],
    rStart: number,
    rEnd: number,
    tipTStart: number,
    tipTEnd: number,
    addTipCap: boolean,
    wavePh: number,
    depthShade: number,
    nSteps: number,
    isRootCollar: boolean,
  ) => {
    limbCount++
    if (addTipCap) tipCount++
    const [p0, p1, p2] = pts
    const dense: Array<{ u: number; p: Vector3 }> = []
    for (let k = 0; k <= nSteps; k++) {
      const u = k / nSteps
      const om = 1 - u
      // Smooth quadratic Bezier eliminates piecewise-linear branch elbow kinks
      const p = new Vector3(
        om * om * p0.x + 2 * om * u * p1.x + u * u * p2.x,
        om * om * p0.y + 2 * om * u * p1.y + u * u * p2.y,
        om * om * p0.z + 2 * om * u * p1.z + u * u * p2.z,
      )
      p.x += waveAmp * Math.sin(Math.PI * 1.8 * u + wavePh) * Math.sin(Math.PI * u)
      p.z += waveAmp * 0.6 * Math.cos(Math.PI * 1.5 * u + wavePh) * Math.sin(Math.PI * u)
      p.y = Math.max(0.0, p.y)
      dense.push({ u, p })
    }

    const rings: number[][] = []
    const prevTan = new Vector3()
    const rotAxis = new Vector3()
    for (let k = 0; k < dense.length; k++) {
      const { u, p } = dense[k]
      if (k < dense.length - 1) tan.subVectors(dense[k + 1].p, p)
      else tan.subVectors(p, dense[k - 1].p)
      if (tan.lengthSq() < 1e-8) tan.set(0, 1, 0)
      else tan.normalize()

      if (k === 0) {
        lat.crossVectors(refN, tan)
        if (lat.lengthSq() < 1e-6) lat.set(1, 0, 0)
        else lat.normalize()
      } else {
        // Parallel transport frame keeps twist-free rings along any 3D direction
        rotAxis.crossVectors(prevTan, tan)
        const sinA = rotAxis.length()
        if (sinA > 1e-5) {
          rotAxis.multiplyScalar(1 / sinA)
          const cosA = clamp(prevTan.dot(tan), -1, 1)
          const ang = Math.atan2(sinA, cosA)
          lat.applyAxisAngle(rotAxis, ang)
        }
        lat.addScaledVector(tan, -lat.dot(tan))
        if (lat.lengthSq() < 1e-6) lat.set(1, 0, 0)
        else lat.normalize()
      }
      prevTan.copy(tan)
      nrm.crossVectors(tan, lat).normalize()

      let r = lerp(rStart, rEnd, u)
      if (isRootCollar && u < 0.22) r *= lerp(1.22, 1.0, u / 0.22)
      if (addTipCap && u > 0.72 && tipRound > 0.05) {
        const swell = Math.sin(Math.PI * (u - 0.72) / 0.28)
        r *= 1.0 + 0.12 * tipRound * swell
      }
      r = Math.max(0.004, r)

      const tipT = lerp(tipTStart, tipTEnd, u)
      const zNorm = clamp((p.y - yBase) / Math.max(0.2, baseH), 0, 1)
      const gVal = clamp(0.72 * tipT + 0.28 * zNorm, 0, 1)
      const aoWeight = Math.max(0, 1 - tipT * 2.4)
      const aoMul = lerp(1.0, 1.0 - 0.42 * aoStrength, aoWeight)
      evalThreeStop(cBase, cMid, cTip, gVal, tmpC)
      const mul = depthShade * aoMul

      const ring: number[] = []
      for (let ir = 0; ir <= nRad; ir++) {
        const ang = (2 * Math.PI * (ir % nRad)) / nRad
        const ca = Math.cos(ang)
        const sa = Math.sin(ang)
        const vx = p.x + (lat.x * ca + nrm.x * sa) * r
        const vy = Math.max(0.0, p.y + (lat.y * ca + nrm.y * sa) * r)
        const vz = p.z + (lat.z * ca + nrm.z * sa) * r
        ring.push(pushVert(
          acc, vx, vy, vz, ir / nRad, u,
          tmpC.r * mul, tmpC.g * mul, tmpC.b * mul,
          gVal, aoWeight, depthShade, 1.0,
        ))
      }
      rings.push(ring)
    }

    // Bottom cap (avoid degenerate zero-radius cap)
    const cp0 = dense[0].p
    const vBot = pushVert(
      acc, cp0.x, Math.max(0, cp0.y), cp0.z, 0.5, 0.0,
      cBase.r * depthShade * 0.85, cBase.g * depthShade * 0.85, cBase.b * depthShade * 0.85,
      tipTStart, 1.0, depthShade, 1.0,
    )
    for (let ir = 0; ir < nRad; ir++) {
      pushTri(acc, vBot, rings[0][ir + 1], rings[0][ir])
    }

    for (let k = 0; k < rings.length - 1; k++) {
      const r0 = rings[k]
      const r1 = rings[k + 1]
      for (let ir = 0; ir < nRad; ir++) {
        pushQuad(acc, r0[ir], r0[ir + 1], r1[ir + 1], r1[ir])
      }
    }

    if (addTipCap) {
      const pEnd = dense[dense.length - 1].p
      tan.subVectors(pEnd, dense[dense.length - 2].p)
      if (tan.lengthSq() < 1e-8) tan.set(0, 1, 0)
      else tan.normalize()
      lat.addScaledVector(tan, -lat.dot(tan))
      if (lat.lengthSq() < 1e-6) lat.set(1, 0, 0)
      else lat.normalize()
      nrm.crossVectors(tan, lat).normalize()

      const rCap = Math.max(0.004, rEnd * (1.0 + 0.03 * tipRound))
      let prevRing = rings[rings.length - 1]
      if (maxCapRings > 0) {
        for (let ci = 1; ci <= maxCapRings; ci++) {
          const th = (Math.PI * 0.5) * (ci / (maxCapRings + 1))
          const rc = Math.max(0.002, rCap * Math.cos(th))
          const zc = rCap * Math.sin(th) * (0.28 + 0.85 * tipRound)
          const cPos = new Vector3().copy(pEnd).addScaledVector(tan, zc)
          const tipTc = lerp(tipTEnd * 0.96, 1.0, ci / (maxCapRings + 1))
          evalThreeStop(cBase, cMid, cTip, tipTc, tmpC)
          const cRing: number[] = []
          for (let ir = 0; ir <= nRad; ir++) {
            const ang = (2 * Math.PI * (ir % nRad)) / nRad
            const ca = Math.cos(ang)
            const sa = Math.sin(ang)
            const vx = cPos.x + (lat.x * ca + nrm.x * sa) * rc
            const vy = Math.max(0.0, cPos.y + (lat.y * ca + nrm.y * sa) * rc)
            const vz = cPos.z + (lat.z * ca + nrm.z * sa) * rc
            cRing.push(pushVert(
              acc, vx, vy, vz, ir / nRad, 1.0 + ci * 0.1,
              tmpC.r * depthShade, tmpC.g * depthShade, tmpC.b * depthShade,
              tipTc, 0.0, depthShade, 1.0,
            ))
          }
          for (let ir = 0; ir < nRad; ir++) {
            pushQuad(acc, prevRing[ir], prevRing[ir + 1], cRing[ir + 1], cRing[ir])
          }
          prevRing = cRing
        }
      }
      const apexDist = rCap * (0.04 + 0.98 * tipRound)
      const apexPos = new Vector3().copy(pEnd).addScaledVector(tan, apexDist)
      evalThreeStop(cBase, cMid, cTip, 1.0, tmpC)
      const vApex = pushVert(
        acc, apexPos.x, Math.max(0, apexPos.y), apexPos.z, 0.5, 1.0,
        tmpC.r * depthShade, tmpC.g * depthShade, tmpC.b * depthShade,
        1.0, 0.0, depthShade, 1.0,
      )
      for (let ir = 0; ir < nRad; ir++) {
        pushTri(acc, prevRing[ir], prevRing[ir + 1], vApex)
      }
    } else {
      const pEnd = dense[dense.length - 1].p
      evalThreeStop(cBase, cMid, cTip, tipTEnd, tmpC)
      const vEnd = pushVert(
        acc, pEnd.x, Math.max(0, pEnd.y), pEnd.z, 0.5, 1.0,
        tmpC.r * depthShade, tmpC.g * depthShade, tmpC.b * depthShade,
        tipTEnd, 0.1, depthShade, 1.0,
      )
      const rLast = rings[rings.length - 1]
      for (let ir = 0; ir < nRad; ir++) {
        pushTri(acc, rLast[ir], rLast[ir + 1], vEnd)
      }
    }
  }

  const evalBezier = (a: Vector3, b: Vector3, c: Vector3, u: number) => {
    const om = 1 - u
    return new Vector3(
      om * om * a.x + 2 * om * u * b.x + u * u * c.x,
      om * om * a.y + 2 * om * u * b.y + u * u * c.y,
      om * om * a.z + 2 * om * u * b.z + u * u * c.z,
    )
  }

  const growBranch = (
    origin: Vector3,
    dir: Vector3,
    len: number,
    r0: number,
    level: number,
    tipT0: number,
    depthShade: number,
  ) => {
    const isLeafTip = level >= branchLevels
    const tipT1 = lerp(tipT0, 1.0, isLeafTip ? 1.0 : 0.42)
    const r1 = r0 * (isLeafTip ? 0.72 : 0.76)
    // Gentle upward arc control point so coral limbs curve organically like staghorn/candelabra coral
    const pCtrl = new Vector3()
      .copy(origin)
      .addScaledVector(dir, len * 0.54)
      .add(new Vector3((rng() - 0.5) * len * 0.10, -len * 0.04, (rng() - 0.5) * len * 0.10))
    const upCurveDir = new Vector3(dir.x * 0.72, Math.max(0.45, dir.y + 0.32), dir.z * 0.72).normalize()
    const pEnd = new Vector3()
      .copy(origin)
      .addScaledVector(dir, len * 0.52)
      .addScaledVector(upCurveDir, len * 0.50)

    addSpline(
      [origin.clone(), pCtrl, pEnd],
      r0, r1, tipT0, tipT1, isLeafTip, rng() * Math.PI * 2, depthShade,
      Math.max(4, Math.round(nStepsBase * (1 - (level - 1) * 0.15))),
      level === 1,
    )

    if (isLeafTip) return

    const sideAxis = new Vector3(-dir.z, 0, dir.x)
    if (sideAxis.lengthSq() < 1e-4) sideAxis.set(1, 0, 0)
    else sideAxis.normalize()
    const perpAxis = new Vector3().crossVectors(dir, sideAxis).normalize()

    // Optional mid-limb organic side finger bud on level 1 limbs when branchLevels >= 3
    if (level === 1 && branchLevels >= 3) {
      const budSign = rng() > 0.5 ? 1 : -1
      const budOrigin = evalBezier(origin, pCtrl, pEnd, 0.52)
      const budR = lerp(r0, r1, 0.52) * 0.72
      const budDir = new Vector3()
        .copy(upCurveDir)
        .addScaledVector(sideAxis, budSign * (0.52 + 0.16 * rng()))
        .addScaledVector(perpAxis, (rng() - 0.5) * 0.25)
        .add(new Vector3(0, 0.22, 0))
        .normalize()
      growBranch(budOrigin, budDir, len * 0.52, budR, branchLevels, lerp(tipT0, tipT1, 0.52), depthShade)
    }

    // Smoothly tucked fork inside pEnd (avoids visible step joints)
    const forkOrigin = evalBezier(origin, pCtrl, pEnd, 0.88)
    const forkR = lerp(r0, r1, 0.88) * 0.94
    for (let c = 0; c < 2; c++) {
      const sign = c === 0 ? -1 : 1
      const splay = (0.36 + 0.18 * (spread / 0.45)) * (0.85 + 0.30 * rng())
      const zJit = (rng() - 0.5) * 0.30
      const cDir = new Vector3()
        .copy(upCurveDir)
        .addScaledVector(sideAxis, sign * splay)
        .addScaledVector(perpAxis, zJit)
        .add(new Vector3(0, 0.24 + rng() * 0.22, 0))
        .normalize()
      growBranch(
        forkOrigin,
        cDir,
        len * lerp(0.68, 0.84, rng()),
        forkR,
        level + 1,
        tipT1,
        depthShade,
      )
    }
  }

  // Central tall upright coral candelabra stem + surrounding fanning limbs (eliminates empty V-bowl gap)
  const heroStemLen = (baseH * 0.42) * (branchLevels === 1 ? 1.85 : branchLevels === 2 ? 1.25 : 1.0)
  growBranch(
    new Vector3(0, yBase, 0),
    new Vector3((rng() - 0.5) * 0.08, 1.0, (rng() - 0.5) * 0.08).normalize(),
    heroStemLen,
    rRoot * 1.15,
    1,
    0.02,
    1.0,
  )

  const sideCount = Math.max(0, primaryCount - 1)
  for (let i = 0; i < sideCount; i++) {
    const tFan = sideCount === 1 ? -1 : (i / (sideCount - 1)) * 2 - 1
    // Skip dead-center angle since hero central stem occupies it
    const fanSign = tFan >= 0 ? 1 : -1
    const fanMag = Math.max(0.28, Math.abs(tFan))
    const isRear = sideCount >= 3 && i % 3 === 2
    const isFront = sideCount >= 2 && i % 3 === 1
    const az = fanSign * fanMag * 0.95 + (rng() - 0.5) * 0.18
    const zComponent = isRear ? (0.32 + rng() * 0.20) : isFront ? (-0.34 - rng() * 0.16) : ((rng() - 0.5) * 0.18)
    const xComponent = Math.sin(az) * (0.64 + 0.30 * (spread / 0.46))
    const yComponent = isFront ? 0.62 : isRear ? 0.74 : 0.72
    const dir = new Vector3(xComponent, yComponent, zComponent).normalize()
    const origin = new Vector3(
      xComponent * 0.04,
      yBase + 0.015 + rng() * 0.015,
      zComponent * 0.04,
    )
    const lenScale = isFront ? 0.62 : isRear ? 0.74 : lerp(0.78, 0.96, 1 - fanMag * 0.25)
    const primLen = (baseH * 0.36) * lenScale * (branchLevels === 1 ? 1.85 : branchLevels === 2 ? 1.25 : 1.0)
    const depthShade = isRear ? 0.85 : isFront ? 1.04 : 0.98
    growBranch(origin, dir, primLen, rRoot * (isFront || isRear ? 0.84 : 0.96), 1, 0.04, depthShade)
  }

  return { geometry: finalizeGeometry(acc, 'primary'), partCount: limbCount, tipCount }
}

interface SpongeTubeGeom {
  bx: number
  bz: number
  hEff: number
  dx: number
  dz: number
  R: number
  bulge: number
  flare: number
  zBase: number
  rTop: number
  rLip: number
}

interface SpongeFootprint {
  extentR: number
  bases: Array<{ x: number; z: number; r: number }>
  tubes: SpongeTubeGeom[]
}

function buildSpongeMesh(uw: UnderwaterSpec, seed: number, lodDrop: number): { geometry: BufferGeometry; partCount: number; footprint: SpongeFootprint } {
  const rng = makeRng(seed * 197 + 11)
  const count = clampInt(uw.count, 1, 24, 1)
  const baseH = Math.max(0.3, finiteOr(uw.height, defaultUnderwater.height))
  const spread = Math.max(0.12, finiteOr(uw.spread, defaultUnderwater.spread))
  const baseR = Math.max(0.025, finiteOr(uw.thickness, defaultUnderwater.thickness))
  const tiltScale = clamp(uw.wave, 0, 1)
  const tipRound = clamp(uw.tipRoundness, 0, 1)
  const branchLevels = clampInt(uw.branchLevels, 1, 4, defaultUnderwater.branchLevels)
  const staggerAmp = (branchLevels - 1) / 3
  const aoStrength = clamp(uw.aoStrength, 0, 1)

  const nTheta = Math.max(8, Math.round(lerp(28, 8, lodDrop)))
  const nOuter = Math.max(3, Math.round(lerp(12, 3, lodDrop)))
  const nLip = Math.max(2, Math.round(lerp(6, 2, lodDrop)))
  const nInner = Math.max(2, Math.round(lerp(6, 2, lodDrop)))
  const nFloor = Math.max(2, Math.round(lerp(3, 2, lodDrop)))

  const cBase = new Color(uw.colorBase)
  const cMid = new Color(uw.colorMid)
  const cTip = new Color(uw.colorTip)
  const cDeep = cBase.clone().multiplyScalar(lerp(0.55, 0.16, aoStrength))
  const tmpC = new Color()
  const acc = createAcc()

  interface TubeSpec {
    bx: number; bz: number; h: number; R: number; dx: number; dz: number;
    bulge: number; flare: number; wallRatio: number; cavRatio: number
  }
  const tubes: TubeSpec[] = []
  const golden = Math.PI * (3 - Math.sqrt(5))
  const minPackR = Math.sqrt(count) * baseR * 1.45
  const placeSpread = count <= 1 ? 0 : Math.max(spread, count > 4 ? minPackR * 0.65 : spread)
  for (let i = 0; i < count; i++) {
    const tIdx = count === 1 ? 0 : i / (count - 1)
    const ang = i * golden + (rng() - 0.5) * 0.45
    const rPlace = count === 1 ? 0 : placeSpread * (0.14 + 0.56 * Math.sqrt((i + 0.5) / count))
    const bx = Math.cos(ang) * rPlace
    const bz = Math.sin(ang) * rPlace * 0.72
    const h = baseH * lerp(1.0, 0.38 + (1 - staggerAmp) * 0.25, tIdx) * lerp(0.92, 1.06, rng())
    const R = baseR * lerp(1.06, 0.68, tIdx) * lerp(0.92, 1.08, rng())
    const leanMag = (0.04 + 0.14 * tiltScale) * h
    const dx = Math.cos(ang) * leanMag
    const dz = Math.sin(ang) * leanMag * 0.72
    tubes.push({
      bx,
      bz,
      h,
      R,
      dx,
      dz,
      bulge: 0.06 + 0.04 * rng(),
      flare: 1.05 + 0.04 * rng(),
      wallRatio: 0.25 + 0.04 * tipRound,
      cavRatio: 0.46 + 0.12 * (1 - tIdx),
    })
  }

  const zBase = uw.baseStyle === 'none' ? 0.0 : (uw.baseStyle === 'sand-mound' ? 0.03 : 0.045)
  const outerRadAt = (t: TubeSpec, c: number): number =>
    t.R * (1.0 + t.bulge * (Math.sin(Math.PI * c) ** 0.85) + (t.flare - 1.0) * smoothstep(0.55, 1.0, c)) * 1.045

  // Pairwise 3D shaft/cavity/lip & top-rim XZ clearance solver (accounts for orgR wobble & leaning neighbor shafts)
  const minRimGap = 0.026
  const ySamples = [0, 0.12, 0.28, 0.50, 0.75, 1.0]
  for (let iter = 0; iter < 60; iter++) {
    let moved = false
    for (let i = 0; i < tubes.length; i++) {
      for (let j = i + 1; j < tubes.length; j++) {
        const a = tubes[i]
        const b = tubes[j]
        const hA = Math.max(0.18, a.h - zBase)
        const hB = Math.max(0.18, b.h - zBase)

        let worstPen = 0
        let pushUx = 0
        let pushUz = 0

        // 1. Top-rim XZ separation so circular rims never overlap in plan view
        const rax = a.bx + a.dx
        const raz = a.bz + a.dz
        const rbx = b.bx + b.dx
        const rbz = b.bz + b.dz
        const rvx = rbx - rax
        const rvz = rbz - raz
        const rDist = Math.hypot(rvx, rvz)
        const needRim = a.R * a.flare * 1.045 + b.R * b.flare * 1.045 + minRimGap
        if (rDist < needRim) {
          worstPen = needRim - rDist
          if (rDist < 1e-5) {
            pushUx = Math.cos(i * 2.1 + j * 1.7)
            pushUz = Math.sin(i * 2.1 + j * 1.7)
          } else {
            pushUx = rvx / rDist
            pushUz = rvz / rDist
          }
        }

        // 2. Full 3D shaft vs lip/cavity clearance across shared height interval
        const rLipA = 0.5 * a.R * a.wallRatio
        const rLipB = 0.5 * b.R * b.wallRatio
        const yCavMinA = zBase + hA * (1.0 - a.cavRatio) - 0.030
        const yCavMinB = zBase + hB * (1.0 - b.cavRatio) - 0.030
        const yTopA = zBase + hA + rLipA + 0.008 * a.h + a.R * a.flare * 0.22
        const yTopB = zBase + hB + rLipB + 0.008 * b.h + b.R * b.flare * 0.22
        const yLo = zBase
        const yHi = Math.min(yTopA, yTopB)
        if (yHi >= yLo) {
          const minShaftGap = 0.024 + 0.035 * Math.max(a.R, b.R)
          for (let si = 0; si < ySamples.length; si++) {
            const y = lerp(yLo, yHi, ySamples[si])
            const ca = clamp((y - zBase) / hA, 0, 1)
            const cb = clamp((y - zBase) / hB, 0, 1)
            const ax = a.bx + a.dx * (ca ** 1.25)
            const az = a.bz + a.dz * (ca ** 1.25)
            const bx = b.bx + b.dx * (cb ** 1.25)
            const bz = b.bz + b.dz * (cb ** 1.25)
            const vx = bx - ax
            const vz = bz - az
            const dist = Math.hypot(vx, vz)
            const need = outerRadAt(a, ca) + outerRadAt(b, cb) + minShaftGap
            const pen = need - dist
            if (pen > worstPen) {
              worstPen = pen
              if (dist < 1e-5) {
                pushUx = Math.cos(i * 2.1 + j * 1.7)
                pushUz = Math.sin(i * 2.1 + j * 1.7)
              } else {
                pushUx = vx / dist
                pushUz = vz / dist
              }
            }
          }
        }

        if (worstPen > 0) {
          const push = worstPen * 0.56
          a.bx -= pushUx * push
          a.bz -= pushUz * push
          b.bx += pushUx * push
          b.bz += pushUz * push
          moved = true
        }
      }
    }
    if (!moved) break
  }

  let extentR = 0
  const bases: Array<{ x: number; z: number; r: number }> = []
  const tubeGeoms: SpongeTubeGeom[] = []
  for (const t of tubes) {
    const rMaxTube = t.R * Math.max(t.flare, 1 + t.bulge) * 1.05
    const hEff = Math.max(0.18, t.h - zBase)
    const rLip = 0.5 * t.R * t.wallRatio
    const rTop = t.R * t.flare
    extentR = Math.max(extentR, Math.hypot(t.bx, t.bz) + rMaxTube)
    bases.push({
      x: t.bx + t.dx * 0.22,
      z: t.bz + t.dz * 0.22,
      r: rMaxTube + Math.hypot(t.dx, t.dz) * 0.24,
    })
    tubeGeoms.push({
      bx: t.bx,
      bz: t.bz,
      hEff,
      dx: t.dx,
      dz: t.dz,
      R: t.R,
      bulge: t.bulge,
      flare: t.flare,
      zBase,
      rTop,
      rLip,
    })
  }

  const tan = new Vector3()
  const lat = new Vector3()
  const fwd = new Vector3()

  for (let kIdx = 0; kIdx < tubes.length; kIdx++) {
    const t = tubes[kIdx]
    const wallT = t.R * t.wallRatio
    const rLip = 0.5 * wallT
    const hEff = Math.max(0.18, t.h - zBase)
    const rTop = t.R * t.flare
    const rInTop = Math.min(rTop - rLip * 0.5, Math.max(0.008, rTop - 2.0 * rLip))
    const zFloor = hEff * (1.0 - t.cavRatio)

    interface ProfPt {
      rad: number; yRel: number; tag: 'outer' | 'lip' | 'inner' | 'floor'; par: number; vUv: number
    }
    const prof: ProfPt[] = []

    // Outer wall: mapped strictly to v ∈ [0.02, 0.85] (where oval pores reside!)
    for (let i = 0; i <= nOuter; i++) {
      const u = i / nOuter
      let rad = t.R * (1.0 + t.bulge * (Math.sin(Math.PI * u) ** 0.85) + (t.flare - 1.0) * smoothstep(0.55, 1.0, u))
      if (i === 0) rad *= 0.84
      const yRel = u * Math.max(0.04, hEff - rLip)
      prof.push({ rad, yRel, tag: 'outer', par: u, vUv: lerp(0.02, 0.85, u) })
    }

    // Beveled lip, recessed inner cavity wall, and floor: mapped strictly to v ∈ [0.88, 0.99] (100% pore-free strip!)
    for (let i = 1; i <= nLip; i++) {
      const p = i / nLip
      const ang = Math.PI * p
      const rad = (rTop - rLip) + rLip * Math.cos(ang)
      const yRel = Math.max(0.04, hEff - rLip) + rLip * Math.sin(ang) * (0.35 + 0.65 * tipRound)
      prof.push({ rad, yRel, tag: 'lip', par: p, vUv: lerp(0.88, 0.92, p) })
    }
    for (let i = 1; i <= nInner; i++) {
      const d = i / nInner
      const rad = rInTop * (1.0 - 0.18 * d)
      const yRel = lerp(Math.max(0.04, hEff - rLip), zFloor, d)
      prof.push({ rad, yRel, tag: 'inner', par: d, vUv: lerp(0.92, 0.97, d) })
    }
    const rFloorEdge = rInTop * 0.82
    for (let i = 1; i < nFloor; i++) {
      const d = i / nFloor
      const rad = Math.max(0.004, rFloorEdge * (1.0 - d))
      const yRel = zFloor - 0.014 * Math.sin(0.5 * Math.PI * d)
      prof.push({ rad, yRel, tag: 'floor', par: d, vUv: lerp(0.97, 0.99, d) })
    }

    const uRepeat = Math.max(1, Math.round((2 * Math.PI * t.R) / Math.max(0.25, hEff)))
    const spinePos = (zf: number): Vector3 => {
      const c = clamp(zf, 0, 1)
      return new Vector3(
        t.bx + t.dx * (c ** 1.25),
        zBase + hEff * c,
        t.bz + t.dz * (c ** 1.25),
      )
    }

    const ringVerts: number[][] = []
    for (let j = 0; j < prof.length; j++) {
      const pr = prof[j]
      const zf = pr.yRel / hEff
      const cPt = spinePos(zf)
      const cP2 = spinePos(Math.min(1, zf + 0.02))
      const cP1 = spinePos(Math.max(0, zf - 0.02))
      tan.subVectors(cP2, cP1)
      if (tan.lengthSq() < 1e-8) tan.set(0, 1, 0)
      else tan.normalize()
      lat.set(1, 0, 0).addScaledVector(tan, -tan.x)
      if (lat.lengthSq() < 1e-6) lat.set(0, 0, 1)
      else lat.normalize()
      fwd.crossVectors(tan, lat).normalize()

      // Localized rim highlight (smoothstep(0.80, 1.00, t_ext)) + deep cavity AO
      let midW = 0
      let rimW = 0
      let innerW = 0
      let aoDepth = 0
      if (pr.tag === 'outer') {
        midW = clamp((pr.par - 0.04) / 0.28, 0, 1)
        rimW = smoothstep(0.80, 1.0, pr.par)
        aoDepth = Math.max(0, 1 - pr.par * 3.5)
        tmpC.copy(cBase).lerp(cMid, midW).lerp(cTip, rimW)
        tmpC.multiplyScalar(lerp(1.0, 1.0 - 0.34 * aoStrength, aoDepth))
      } else if (pr.tag === 'lip') {
        midW = 1
        rimW = pr.par < 0.65 ? 1.0 : lerp(1.0, 0.35, (pr.par - 0.65) / 0.35)
        innerW = pr.par >= 0.65 ? 1 : 0
        aoDepth = pr.par >= 0.65 ? (pr.par - 0.65) * 0.5 : 0
        if (innerW > 0.5) {
          tmpC.copy(cTip).lerp(cBase, clamp(aoDepth * 1.4, 0, 1))
        } else {
          tmpC.copy(cMid).lerp(cTip, rimW)
        }
      } else {
        innerW = 1
        aoDepth = pr.tag === 'floor' ? 1.0 : clamp(0.18 + pr.par * 0.82, 0, 1)
        const depthDark = lerp(1.0, lerp(0.52, 0.14, aoStrength), aoDepth)
        tmpC.copy(cTip).lerp(cBase, clamp(aoDepth * 1.4, 0, 1)).lerp(cDeep, clamp((aoDepth - 0.25) / 0.75, 0, 1))
        tmpC.multiplyScalar(depthDark)
      }

      const rv: number[] = []
      for (let it = 0; it <= nTheta; it++) {
        const th = (2 * Math.PI * (it % nTheta)) / nTheta
        const orgR = pr.rad * (1.0 + 0.025 * Math.sin(3 * th + kIdx) + 0.018 * Math.cos(2 * th - kIdx * 0.7))
        let rimDy = 0
        if ((pr.tag === 'lip' || pr.tag === 'outer') && zf > 0.65) {
          rimDy = 0.004 * t.h * Math.sin(2 * th + kIdx * 1.1) * smoothstep(0.65, 1.0, zf)
        }
        const ct = Math.cos(th)
        const st = Math.sin(th)
        const vx = cPt.x + (lat.x * ct + fwd.x * st) * orgR + tan.x * rimDy
        const vy = Math.max(0.0, cPt.y + (lat.y * ct + fwd.y * st) * orgR + tan.y * rimDy)
        const vz = cPt.z + (lat.z * ct + fwd.z * st) * orgR + tan.z * rimDy
        const uUv = (it / nTheta) * uRepeat
        rv.push(pushVert(acc, vx, vy, vz, uUv, pr.vUv, tmpC.r, tmpC.g, tmpC.b, midW, rimW, innerW, aoDepth))
      }
      ringVerts.push(rv)
    }

    // Buried bottom cap (UV in pore-free top strip)
    const cBot = spinePos(0)
    const vBotCenter = pushVert(
      acc, cBot.x, Math.max(0, cBot.y), cBot.z, 0.5, 0.985,
      cBase.r * 0.65, cBase.g * 0.65, cBase.b * 0.65,
      0, 0, 0, 1,
    )
    for (let it = 0; it < nTheta; it++) {
      pushTri(acc, vBotCenter, ringVerts[0][it + 1], ringVerts[0][it])
    }

    // Revolution quads (note: CCW outward winding for +Y lat×fwd? Let's verify: ring[0] -> ring[1] goes UP (+Y), it -> it+1 increases angle from +lat (+X) toward +fwd (-Z). Wait: (+X) x (-Z) = +Y! Wait: right-hand rule: (r0[it+1] - r0[it]) = -Z, (r1[it] - r0[it]) = +Y -> (-Z) x (+Y) = +X (OUTWARD)! Wait: pushQuad(a,b,c,d) uses (a,b,c) = (r0[it], r0[it+1], r1[it+1]): (b-a)x(c-a) = (-Z)x(+Y) = +X OUTWARD!)
    for (let j = 0; j < ringVerts.length - 1; j++) {
      const r0 = ringVerts[j]
      const r1 = ringVerts[j + 1]
      for (let it = 0; it < nTheta; it++) {
        pushQuad(acc, r0[it], r0[it + 1], r1[it + 1], r1[it])
      }
    }

    // Recessed dark floor center cap
    const cFloor = spinePos((zFloor - 0.015) / hEff)
    const floorDark = lerp(0.52, 0.14, aoStrength)
    const vFloorCenter = pushVert(
      acc, cFloor.x, Math.max(0.01, cFloor.y), cFloor.z, 0.5, 0.99,
      cDeep.r * floorDark, cDeep.g * floorDark, cDeep.b * floorDark,
      0, 0, 1, 1,
    )
    const rLast = ringVerts[ringVerts.length - 1]
    for (let it = 0; it < nTheta; it++) {
      pushTri(acc, rLast[it], rLast[it + 1], vFloorCenter)
    }
  }

  return { geometry: finalizeGeometry(acc, 'primary'), partCount: count, footprint: { extentR, bases, tubes: tubeGeoms } }
}

function buildIcosphere(sub: number): { verts: Array<[number, number, number]>; faces: Array<[number, number, number]> } {
  const t = (1 + Math.sqrt(5)) / 2
  const verts: Array<[number, number, number]> = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map(([x, y, z]) => {
    const l = Math.hypot(x, y, z)
    return [x / l, y / l, z / l] as [number, number, number]
  })

  let faces: Array<[number, number, number]> = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ]

  for (let s = 0; s < sub; s++) {
    const midCache = new Map<string, number>()
    const getMid = (a: number, b: number): number => {
      const key = a < b ? `${a}:${b}` : `${b}:${a}`
      const hit = midCache.get(key)
      if (hit !== undefined) return hit
      const va = verts[a]
      const vb = verts[b]
      const mx = (va[0] + vb[0]) * 0.5
      const my = (va[1] + vb[1]) * 0.5
      const mz = (va[2] + vb[2]) * 0.5
      const l = Math.hypot(mx, my, mz) || 1
      const id = verts.length
      verts.push([mx / l, my / l, mz / l])
      midCache.set(key, id)
      return id
    }
    const nextFaces: Array<[number, number, number]> = []
    for (const [a, b, c] of faces) {
      const ab = getMid(a, b)
      const bc = getMid(b, c)
      const ca = getMid(c, a)
      nextFaces.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca])
    }
    faces = nextFaces
  }
  return { verts, faces }
}

function buildUnderwaterBase(uw: UnderwaterSpec, seed: number, lodDrop: number, spongeExtentR = 0): BufferGeometry | undefined {
  const style: UnderwaterBaseStyle = uw.baseStyle
  if (style === 'none') return undefined

  const acc = createAcc()
  const baseCol = new Color(uw.baseColor)
  const darkCol = baseCol.clone().multiplyScalar(0.48)
  const lightCol = baseCol.clone().lerp(new Color('#ffffff'), 0.26)
  const tmpC = new Color()
  const rng = makeRng(seed * 251 + 3)

  const spreadVal = Math.max(0.12, finiteOr(uw.spread, defaultUnderwater.spread))
  if (style === 'pebbles') {
    const pCount = clampInt(uw.pebbleCount, 0, 8, 0)
    if (pCount <= 0) return undefined
    const baseScaleXY = clamp(spreadVal / 0.44, 0.72, 1.85) * (uw.morph === 'sponge' ? 1.44 : 1.06)
    const scaleXY = uw.morph === 'sponge' ? Math.max(baseScaleXY, spongeExtentR / 0.27) : baseScaleXY
    const sub = lodDrop < 0.55 ? 2 : 1
    const ico = buildIcosphere(sub)
    const presets: Array<[number, number, number, number, number, number, number]> = [
      [-0.16, -0.07, 0.148, 0.115, 0.092, 0.24, 1.02],
      [0.12, -0.06, 0.158, 0.122, 0.098, -0.31, 0.96],
      [-0.02, -0.11, 0.118, 0.095, 0.078, 0.10, 1.04],
      [0.00, 0.11, 0.152, 0.118, 0.098, 0.07, 0.92],
      [-0.27, -0.08, 0.086, 0.068, 0.056, 0.49, 1.05],
      [0.27, -0.07, 0.092, 0.072, 0.058, -0.42, 0.98],
      [-0.14, 0.14, 0.082, 0.066, 0.054, 0.35, 0.94],
      [0.16, 0.13, 0.088, 0.070, 0.055, -0.28, 1.00],
    ]

    for (let i = 0; i < pCount; i++) {
      const [px0, pz0, rx0, rz0, ry0, yaw, shade] = presets[i % presets.length]
      const px = px0 * scaleXY
      const pz = pz0 * scaleXY
      const rx = rx0 * scaleXY
      const rz = rz0 * scaleXY
      const ry = ry0 * (0.85 + 0.15 * scaleXY)
      const cy = Math.cos(yaw)
      const sy = Math.sin(yaw)
      const ph1 = rng() * Math.PI * 2
      const ph2 = rng() * Math.PI * 2
      const ph3 = rng() * Math.PI * 2

      const localPos: Array<[number, number, number, number]> = []
      let minY = Infinity
      for (const [nx, ny, nz] of ico.verts) {
        const warp = 1.0 + 0.075 * Math.sin(2.1 * nx + ph1) * Math.cos(1.9 * nz + ph2) + 0.045 * Math.sin(2.7 * ny + ph3)
        const lx = nx * rx * warp
        const lz = nz * rz * warp
        let ly = ny * ry * warp
        if (ly < -0.18 * ry) ly = -0.18 * ry + (ly + 0.18 * ry) * 0.12
        const wx = lx * cy - lz * sy + px
        const wz = lx * sy + lz * cy + pz
        minY = Math.min(minY, ly)
        localPos.push([wx, ly, wz, ny])
      }

      const baseIdx = acc.pos.length / 3
      for (const [wx, ly, wz, ny] of localPos) {
        const wy = Math.max(0.0, ly - minY)
        const topF = clamp(ny * 0.5 + 0.5, 0, 1)
        tmpC.copy(darkCol).lerp(baseCol, smoothstep(0.05, 0.55, topF)).lerp(lightCol, smoothstep(0.60, 1.0, topF) * 0.55)
        tmpC.multiplyScalar(shade)
        const u = wx * 2.2 + 0.5
        const v = wz * 2.2 + 0.5
        pushVert(acc, wx, wy, wz, u, v, tmpC.r, tmpC.g, tmpC.b, shade, topF, 0, 0)
      }
      for (const [a, b, c] of ico.faces) {
        pushTri(acc, baseIdx + a, baseIdx + b, baseIdx + c)
      }
    }
    return finalizeGeometry(acc, 'base')
  }

  // 'sand-mound'
  const rx = Math.max(0.28, spreadVal * 0.85)
  const rz = Math.max(0.20, spreadVal * 0.58)
  const h = 0.105
  const nAng = Math.max(16, Math.round(lerp(40, 16, lodDrop)))
  const nRad = Math.max(6, Math.round(lerp(14, 6, lodDrop)))

  const vTop = pushVert(
    acc, 0, h, 0, 0.5, 0.5,
    lightCol.r, lightCol.g, lightCol.b,
    1.0, 1.0, 0, 0,
  )
  const rings: number[][] = []
  for (let ir = 1; ir <= nRad; ir++) {
    const rf = ir / nRad
    const ring: number[] = []
    for (let ia = 0; ia < nAng; ia++) {
      const th = (2 * Math.PI * ia) / nAng
      const scallop = 1.0 + 0.10 * Math.cos(4 * th + 0.4) + 0.05 * Math.sin(7 * th)
      const wx = rx * rf * scallop * Math.cos(th)
      const wz = rz * rf * scallop * Math.sin(th)
      const wy = ir === nRad ? 0.0 : h * Math.max(0, (1.0 - (rf ** 1.85)) ** 1.15)
      const topF = clamp(wy / h, 0, 1)
      tmpC.copy(darkCol).lerp(baseCol, smoothstep(0.05, 0.55, topF)).lerp(lightCol, smoothstep(0.60, 1.0, topF) * 0.55)
      ring.push(pushVert(acc, wx, wy, wz, 0.5 + wx * 1.4, 0.5 + wz * 1.4, tmpC.r, tmpC.g, tmpC.b, 1.0, topF, 0, 0))
    }
    rings.push(ring)
  }

  for (let ia = 0; ia < nAng; ia++) {
    const ib = (ia + 1) % nAng
    pushTri(acc, vTop, rings[0][ib], rings[0][ia])
  }
  for (let ir = 0; ir < nRad - 1; ir++) {
    for (let ia = 0; ia < nAng; ia++) {
      const ib = (ia + 1) % nAng
      pushQuad(acc, rings[ir][ia], rings[ir][ib], rings[ir + 1][ib], rings[ir + 1][ia])
    }
  }
  const vBot = pushVert(acc, 0, 0, 0, 0.5, 0.5, darkCol.r, darkCol.g, darkCol.b, 1.0, 0.0, 0, 0)
  const lastRing = rings[rings.length - 1]
  for (let ia = 0; ia < nAng; ia++) {
    const ib = (ia + 1) % nAng
    pushTri(acc, vBot, lastRing[ia], lastRing[ib])
  }

  return finalizeGeometry(acc, 'base')
}

function buildBasalSeagrass(uw: UnderwaterSpec, seed: number, lodDrop: number, spongeFootprint?: SpongeFootprint): { geometry?: BufferGeometry; grassCount: number } {
  const count = clampInt(uw.basalGrass, 0, 16, 0)
  if (count <= 0) return { grassCount: 0 }

  const rng = makeRng(seed * 313 + 29)
  const spreadVal = Math.max(0.12, finiteOr(uw.spread, defaultUnderwater.spread))
  const heightVal = Math.max(0.3, finiteOr(uw.height, defaultUnderwater.height))
  const baseScaleXY = clamp(spreadVal / 0.44, 0.72, 1.85)
  const scaleXY = uw.morph === 'sponge' && spongeFootprint
    ? Math.max(baseScaleXY * 1.15, spongeFootprint.extentR / 0.34)
    : baseScaleXY
  const yLift = uw.baseStyle === 'none' ? 0.008 : 0.036
  const segUpper = Math.max(4, Math.round(lerp(8, 4, lodDrop)))
  const nProf = lodDrop < 0.65 ? 6 : 4

  const gCol = new Color(uw.grassColor)
  const gBase = gCol.clone().multiplyScalar(0.46)
  const gTip = gCol.clone().lerp(new Color('#d8ff88'), 0.34)
  const tmpC = new Color()
  const acc = createAcc()

  // Left, right, and rear pockets around the base (strictly grounded at y = 0.001)
  const bladeTemplates: Array<[number, number, number, number, number, number, number, number, number]> = [
    [-0.21, 0.01, 166, 0.34, 0.074, 28, 0.055, -8, 1.00],
    [0.21, 0.01, 14, 0.35, 0.074, 26, 0.055, 8, 1.00],
    [-0.25, -0.01, 186, 0.27, 0.066, 36, 0.050, 10, 0.94],
    [0.25, -0.01, -6, 0.28, 0.066, 35, 0.050, -10, 0.94],
    [-0.18, 0.05, 146, 0.36, 0.076, 22, 0.045, 6, 1.04],
    [0.18, 0.05, 34, 0.37, 0.076, 20, 0.045, -6, 1.05],
    [-0.27, 0.02, 174, 0.24, 0.060, 42, 0.048, -12, 0.92],
    [0.27, 0.02, 6, 0.25, 0.060, 40, 0.048, 12, 0.92],
    [-0.07, 0.16, 105, 0.32, 0.066, 22, 0.042, 5, 0.88],
    [0.06, 0.16, 75, 0.33, 0.066, 24, 0.042, -5, 0.88],
    [0.00, 0.18, 90, 0.29, 0.062, 28, 0.038, 0, 0.85],
    [-0.14, 0.12, 124, 0.30, 0.064, 26, 0.040, 4, 0.90],
    [0.14, 0.12, 56, 0.30, 0.064, 26, 0.040, -4, 0.90],
    [-0.23, 0.07, 152, 0.26, 0.062, 32, 0.044, -6, 0.95],
    [0.23, 0.07, 28, 0.26, 0.062, 32, 0.044, 6, 0.95],
    [0.01, -0.14, -90, 0.23, 0.058, 34, 0.040, 0, 1.02],
  ]

  const dirXZ = new Vector3()
  const sideXZ = new Vector3()
  const tan = new Vector3()
  const lat = new Vector3()
  const nrm = new Vector3()

  for (let bi = 0; bi < count; bi++) {
    const [rx0, rz0, azDeg, len0, wMax0, leanDeg, arch, twistDeg, tone0] = bladeTemplates[bi % bladeTemplates.length]
    let rx = rx0 * scaleXY * (0.94 + 0.12 * rng())
    let rz = rz0 * scaleXY * (0.94 + 0.12 * rng())
    if (spongeFootprint) {
      // Keep sponge basal seagrass on the left/right pebble flanks (matching reference) and outside tube walls
      if (Math.abs(rx) < 0.18 * scaleXY) {
        const side = (bi % 2 === 0 ? -1 : 1)
        rx = side * (0.22 + 0.04 * rng()) * scaleXY
        rz = clamp(rz, -0.09 * scaleXY, 0.10 * scaleXY)
      }
      for (let pass = 0; pass < 4; pass++) {
        for (const sb of spongeFootprint.bases) {
          const dx = rx - sb.x
          const dz = rz - sb.z
          const d = Math.hypot(dx, dz)
          const minClear = sb.r + 0.036
          if (d < minClear) {
            const sideX = rx !== 0 ? Math.sign(rx) : (bi % 2 === 0 ? -1 : 1)
            const ux = Math.abs(rx) > 0.12 ? sideX * 0.92 : (d > 1e-4 ? dx / d : sideX)
            const uz = Math.abs(rx) > 0.12 ? clamp(dz / Math.max(0.08, d), -0.4, 0.4) : (d > 1e-4 ? dz / d : 0)
            const ul = Math.hypot(ux, uz) || 1
            rx += (ux / ul) * (minClear - d + 0.008)
            rz += (uz / ul) * (minClear - d + 0.008)
          }
        }
      }
    }
    const L = len0 * clamp(heightVal / 1.05, 0.65, 1.65) * (0.92 + 0.16 * rng())
    const wMax = wMax0 * clamp(scaleXY, 0.8, 1.35)
    const azJitter = spongeFootprint ? (rng() - 0.5) * 0.24 : 0
    let az = spongeFootprint
      ? Math.atan2(rz * 0.65, rx) + azJitter
      : (azDeg * Math.PI) / 180
    const lean = ((spongeFootprint ? Math.max(leanDeg, 40) : leanDeg) * Math.PI) / 180
    const twistRad = (twistDeg * Math.PI) / 180
    const tone = tone0 * (0.95 + 0.10 * rng())

    const rootScale = spongeFootprint ? 0.98 : 0.88
    const pts: Vector3[] = []
    const uVals: number[] = []
    const pTip = new Vector3()
    const rebuildArc = (): void => {
      pts.length = 0
      uVals.length = 0
      dirXZ.set(Math.cos(az), 0, Math.sin(az)).normalize()
      sideXZ.set(-Math.sin(az), 0, Math.cos(az)).normalize()
      // Ring j=0 is anchored cleanly at y = 0.001 m (zero floating blades!)
      pts.push(new Vector3(rx * rootScale, 0.001, rz * rootScale))
      uVals.push(0.0)
      for (let j = 0; j < segUpper; j++) {
        const u = j / segUpper
        const radDist = L * (Math.sin(lean) * u + arch * (u ** 1.65) / Math.max(0.1, L))
        const py = Math.max(0.012, yLift + L * Math.cos(lean * 0.72) * u - 0.04 * (u ** 2.2))
        pts.push(new Vector3(rx + dirXZ.x * radDist, py, rz + dirXZ.z * radDist))
        uVals.push(u)
      }
      const radTip = L * (Math.sin(lean) + arch / Math.max(0.1, L))
      pTip.set(
        rx + dirXZ.x * radTip,
        Math.max(0.018, yLift + L * Math.cos(lean * 0.72) - 0.04),
        rz + dirXZ.z * radTip,
      )
    }
    rebuildArc()

    if (spongeFootprint) {
      const halfW = 0.5 * wMax + 0.022
      for (let guard = 0; guard < 28; guard++) {
        let worstPush = 0
        let pushX = 0
        let pushZ = 0
        const checkPts = [...pts, pTip]
        for (let pi = 0; pi < checkPts.length; pi++) {
          const p = checkPts[pi]
          const wPad = pi === 0 ? halfW * 0.45 : halfW
          for (const t of spongeFootprint.tubes) {
            const yTopTube = t.zBase + t.hEff + t.rLip + 0.008 * (t.hEff + t.zBase) + t.R * t.flare * 0.22
            if (p.y > yTopTube + 0.02) continue
            const c = clamp((p.y - t.zBase) / t.hEff, 0, 1)
            const tx = t.bx + t.dx * (c ** 1.25)
            const tz = t.bz + t.dz * (c ** 1.25)
            const tubeR = t.R * (1.0 + t.bulge * (Math.sin(Math.PI * c) ** 0.85) + (t.flare - 1.0) * smoothstep(0.55, 1.0, c)) * 1.05
            const dx = p.x - tx
            const dz = p.z - tz
            const dist = Math.hypot(dx, dz)
            const need = tubeR + wPad
            if (dist < need) {
              const pen = need - dist + 0.014
              if (pen > worstPush) {
                worstPush = pen
                const rLen = Math.hypot(rx, rz)
                if (rLen > 1e-4) {
                  pushX = rx / rLen
                  pushZ = rz / rLen
                } else {
                  pushX = bi % 2 === 0 ? -1 : 1
                  pushZ = 0
                }
              }
            }
          }
        }
        if (worstPush <= 0) break
        rx += pushX * worstPush
        rz += pushZ * worstPush
        az = Math.atan2(rz, rx) + azJitter
        rebuildArc()
      }
    }

    const rings: number[][] = []
    for (let j = 0; j < pts.length; j++) {
      const u = uVals[j]
      if (j < pts.length - 1) tan.subVectors(pts[j + 1], pts[j]).normalize()
      else tan.subVectors(pTip, pts[j]).normalize()

      lat.copy(sideXZ).addScaledVector(tan, -sideXZ.dot(tan))
      if (lat.lengthSq() < 1e-6) lat.set(1, 0, 0)
      else lat.normalize()
      nrm.crossVectors(lat, tan).normalize()

      const tw = twistRad * u
      const ct = Math.cos(tw)
      const st = Math.sin(tw)
      const lx = lat.x * ct + nrm.x * st
      const ly = lat.y * ct + nrm.y * st
      const lz = lat.z * ct + nrm.z * st
      const nx = nrm.x * ct - lat.x * st
      const ny = nrm.y * ct - lat.y * st
      const nz = nrm.z * ct - lat.z * st

      const w = j === 0
        ? wMax * 0.34
        : wMax * (Math.sin(Math.PI * Math.max(0.05, u * 0.92)) ** 0.68) * (0.58 + 0.42 * Math.min(1, u / 0.25))
      const d = j === 0 ? 0.0045 : 0.0085 * (1 - 0.82 * u)
      const cup = j === 0 ? 0 : 0.0045 * Math.sin(Math.PI * u)
      const hw = 0.5 * w

      const profile: Array<[number, number]> = nProf === 6
        ? [
            [-hw, 0.0012 + cup],
            [-hw * 0.32, d],
            [hw * 0.32, d],
            [hw, 0.0012 + cup],
            [hw * 0.32, -d * 0.85],
            [-hw * 0.32, -d * 0.85],
          ]
        : [
            [-hw, cup],
            [0, d],
            [hw, cup],
            [0, -d * 0.85],
          ]

      tmpC.copy(gBase).lerp(gCol, smoothstep(0.0, 0.55, u)).lerp(gTip, smoothstep(0.45, 1.0, u)).multiplyScalar(tone)
      const rVerts: number[] = []
      for (let k = 0; k < nProf; k++) {
        const [sx, sy] = profile[k]
        const vx = pts[j].x + lx * sx + nx * sy
        let vy = pts[j].y + ly * sx + ny * sy
        const vz = pts[j].z + lz * sx + nz * sy
        vy = j === 0 ? clamp(vy, 0.0005, 0.0016) : Math.max(0.01, vy)
        rVerts.push(pushVert(acc, vx, vy, vz, k / nProf, u, tmpC.r, tmpC.g, tmpC.b, u, tone, 0, 0))
      }
      rings.push(rVerts)
    }

    const vBot = pushVert(
      acc, pts[0].x, 0.001, pts[0].z, 0.5, 0.0,
      gBase.r * tone, gBase.g * tone, gBase.b * tone,
      0, tone, 0, 0,
    )
    for (let k = 0; k < nProf; k++) {
      const kn = (k + 1) % nProf
      pushTri(acc, vBot, rings[0][k], rings[0][kn])
    }
    for (let j = 0; j < rings.length - 1; j++) {
      const r0 = rings[j]
      const r1 = rings[j + 1]
      for (let k = 0; k < nProf; k++) {
        const kn = (k + 1) % nProf
        pushQuad(acc, r0[k], r0[kn], r1[kn], r1[k])
      }
    }
    tmpC.copy(gTip).multiplyScalar(tone)
    const vTip = pushVert(acc, pTip.x, pTip.y, pTip.z, 0.5, 1.0, tmpC.r, tmpC.g, tmpC.b, 1.0, tone, 0, 0)
    const rLast = rings[rings.length - 1]
    for (let k = 0; k < nProf; k++) {
      const kn = (k + 1) % nProf
      pushTri(acc, rLast[k], rLast[kn], vTip)
    }
  }

  return { geometry: finalizeGeometry(acc, 'grass'), grassCount: count }
}

/**
 * Pure-TS procedural underwater flora generator (kelp ribbons, branching coral, hollow tube sponge,
 * shared pebble/sand-mound base, and grounded 3D basal seagrass tufts).
 */
export function buildUnderwater(spec: TreeSpec): UnderwaterBuildResult {
  const uw = spec.underwater ?? defaultUnderwater
  const opt = spec.optimize
  const safeSeed = Number.isFinite(spec.seed) ? Math.round(spec.seed) : 1
  const lodDrop = clamp(opt.level * 0.68 + (1 - opt.woodDetail) * 0.32, 0, 1)

  let primaryGeometry: BufferGeometry
  let partCount = 0
  let tipCount = 0
  let spongeFootprint: SpongeFootprint | undefined

  if (uw.morph === 'kelp') {
    const res = buildKelpMesh(uw, safeSeed, lodDrop, Boolean(opt.flatCards))
    primaryGeometry = res.geometry
    partCount = res.partCount
    tipCount = res.partCount
  } else if (uw.morph === 'coral') {
    const res = buildCoralMesh(uw, safeSeed, lodDrop)
    primaryGeometry = res.geometry
    partCount = res.partCount
    tipCount = res.tipCount
  } else {
    const res = buildSpongeMesh(uw, safeSeed, lodDrop)
    primaryGeometry = res.geometry
    partCount = res.partCount
    tipCount = res.partCount
    spongeFootprint = res.footprint
  }

  const baseGeometry = buildUnderwaterBase(uw, safeSeed, lodDrop, spongeFootprint?.extentR ?? 0)
  const grassRes = buildBasalSeagrass(uw, safeSeed, lodDrop, spongeFootprint)

  return {
    primaryGeometry,
    baseGeometry,
    grassGeometry: grassRes.geometry,
    morph: uw.morph,
    partCount,
    tipCount,
    grassCount: grassRes.grassCount,
  }
}
