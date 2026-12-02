import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  type Object3D,
  Vector3,
} from 'three'
import { CLAY_PALETTE } from './spec'

// ============================================================================
// Deterministic RNG & Smooth 3D Noise
// ============================================================================

export function mulberry32(seed: number): () => number {
  let a = (Math.floor(seed) | 0) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const denom = edge1 - edge0
  if (Math.abs(denom) < 1e-8) return x >= edge1 ? 1 : 0
  const t = clamp01((x - edge0) / denom)
  return t * t * (3 - 2 * t)
}

function hash3(ix: number, iy: number, iz: number): number {
  let h = Math.imul(ix | 0, 374761393)
  h = (h + Math.imul(iy | 0, 668265263)) | 0
  h = (h + Math.imul(iz | 0, 2147483647)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h = h ^ (h >>> 16)
  return (h >>> 0) / 4294967295
}

function fadeQuintic(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10)
}

/** Smooth C2 deterministic 3D value noise in [0, 1]. */
export function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const iz = Math.floor(z)
  const fx = fadeQuintic(x - ix)
  const fy = fadeQuintic(y - iy)
  const fz = fadeQuintic(z - iz)

  const n000 = hash3(ix, iy, iz)
  const n100 = hash3(ix + 1, iy, iz)
  const n010 = hash3(ix, iy + 1, iz)
  const n110 = hash3(ix + 1, iy + 1, iz)
  const n001 = hash3(ix, iy, iz + 1)
  const n101 = hash3(ix + 1, iy, iz + 1)
  const n011 = hash3(ix, iy + 1, iz + 1)
  const n111 = hash3(ix + 1, iy + 1, iz + 1)

  const nx00 = n000 + (n100 - n000) * fx
  const nx10 = n010 + (n110 - n010) * fx
  const nx01 = n001 + (n101 - n001) * fx
  const nx11 = n011 + (n111 - n011) * fx

  const nxy0 = nx00 + (nx10 - nx00) * fy
  const nxy1 = nx01 + (nx11 - nx01) * fy

  return nxy0 + (nxy1 - nxy0) * fz
}

/** Deterministic normalized 3D fractal Brownian motion in [0, 1]. */
export function fbm3(
  x: number,
  y: number,
  z: number,
  octaves = 3,
  lacunarity = 2.04,
  gain = 0.5,
): number {
  let sum = 0
  let amp = 1
  let norm = 0
  let px = x
  let py = y
  let pz = z
  const count = Math.max(1, Math.min(8, Math.round(octaves)))
  for (let i = 0; i < count; i++) {
    sum += amp * noise3(px, py, pz)
    norm += amp
    px = px * lacunarity + 17.31
    py = py * lacunarity + 29.17
    pz = pz * lacunarity + 11.83
    amp *= gain
  }
  return norm > 0 ? sum / norm : 0.5
}

// ============================================================================
// Perceptual sRGB -> Linear Color Utilities (glTF 2.0 COLOR_0 compliant)
// ============================================================================

export function srgbChannelToLinear(c: number): number {
  const s = clamp01(c)
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
}

export function hexToSrgbRgb01(hex: string, fallback = '#808080'): [number, number, number] {
  const src = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : fallback
  const n = parseInt(src.slice(1), 16)
  return [
    ((n >> 16) & 0xff) / 255,
    ((n >> 8) & 0xff) / 255,
    (n & 0xff) / 255,
  ]
}

export function hexToLinearRgb(hex: string, fallback = '#808080'): [number, number, number] {
  const [r, g, b] = hexToSrgbRgb01(hex, fallback)
  return [srgbChannelToLinear(r), srgbChannelToLinear(g), srgbChannelToLinear(b)]
}

/** Mixes two hex colors in perceptual sRGB (preventing muddy midtones) then converts to Linear-sRGB. */
export function mixSrgbToLinear(
  hexA: string,
  hexB: string,
  t: number,
): [number, number, number] {
  const k = clamp01(t)
  const [ar, ag, ab] = hexToSrgbRgb01(hexA)
  const [br, bg, bb] = hexToSrgbRgb01(hexB)
  return [
    srgbChannelToLinear(ar + (br - ar) * k),
    srgbChannelToLinear(ag + (bg - ag) * k),
    srgbChannelToLinear(ab + (bb - ab) * k),
  ]
}

/** Evaluates a lush 3-stop perceptual sRGB clay ramp [deep -> mid -> top] and returns Linear-sRGB. */
export function evalThreeStopClayColor(
  deepHex: string,
  midHex: string,
  topHex: string,
  t: number,
): [number, number, number] {
  const k = clamp01(t)
  if (k < 0.5) {
    return mixSrgbToLinear(deepHex, midHex, k * 2)
  }
  return mixSrgbToLinear(midHex, topHex, (k - 0.5) * 2)
}

// ============================================================================
// Seamless Normals, Hygiene, Merging & Grounding
// ============================================================================

/**
 * Welds vertex normals across shared 3D spatial positions (eliminating UV seam
 * shading creases on spheres, fluted trunks, pine shells, and closed lofts).
 * Guarantees unit-length finite normals everywhere.
 */
export function weldSeamlessNormals(geo: BufferGeometry, precision = 1e4): BufferGeometry {
  const pos = geo.getAttribute('position') as BufferAttribute | undefined
  if (!pos || pos.count === 0) return geo

  const count = pos.count
  const index = geo.getIndex()
  const triCount = index ? Math.floor(index.count / 3) : Math.floor(count / 3)

  const accum = new Map<string, [number, number, number]>()
  const keys = new Array<string>(count)

  for (let i = 0; i < count; i++) {
    const x = pos.getX(i)
    const y = pos.getY(i)
    const z = pos.getZ(i)
    const qx = Math.round(x * precision)
    const qy = Math.round(y * precision)
    const qz = Math.round(z * precision)
    const key = `${qx},${qy},${qz}`
    keys[i] = key
    if (!accum.has(key)) accum.set(key, [0, 0, 0])
  }

  for (let t = 0; t < triCount; t++) {
    const i0 = index ? index.getX(t * 3) : t * 3
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2

    const x0 = pos.getX(i0), y0 = pos.getY(i0), z0 = pos.getZ(i0)
    const x1 = pos.getX(i1), y1 = pos.getY(i1), z1 = pos.getZ(i1)
    const x2 = pos.getX(i2), y2 = pos.getY(i2), z2 = pos.getZ(i2)

    const e1x = x1 - x0, e1y = y1 - y0, e1z = z1 - z0
    const e2x = x2 - x0, e2y = y2 - y0, e2z = z2 - z0

    const nx = e1y * e2z - e1z * e2y
    const ny = e1z * e2x - e1x * e2z
    const nz = e1x * e2y - e1y * e2x

    if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) continue
    const areaSq = nx * nx + ny * ny + nz * nz
    if (areaSq < 1e-18) continue

    const a0 = accum.get(keys[i0])!
    a0[0] += nx; a0[1] += ny; a0[2] += nz
    const a1 = accum.get(keys[i1])!
    a1[0] += nx; a1[1] += ny; a1[2] += nz
    const a2 = accum.get(keys[i2])!
    a2[0] += nx; a2[1] += ny; a2[2] += nz
  }

  const normals = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    const a = accum.get(keys[i])!
    const len = Math.hypot(a[0], a[1], a[2])
    if (Number.isFinite(len) && len > 1e-7) {
      normals[i * 3] = a[0] / len
      normals[i * 3 + 1] = a[1] / len
      normals[i * 3 + 2] = a[2] / len
    } else {
      normals[i * 3] = 0
      normals[i * 3 + 1] = 1
      normals[i * 3 + 2] = 0
    }
  }

  geo.setAttribute('normal', new BufferAttribute(normals, 3))
  return geo
}

/**
 * Ensures a BufferGeometry has finite positions, unit normals, valid UVs,
 * linear Float32 vertex colors, and an index buffer (zero NaNs).
 */
export function ensureClayGeometryAttributes(
  geo: BufferGeometry,
  fallbackColorHex = '#ffffff',
): BufferGeometry {
  const posAttr = geo.getAttribute('position') as BufferAttribute | undefined
  if (!posAttr || posAttr.count === 0) return geo
  const n = posAttr.count

  // Sanitize positions against NaN/Infinity
  for (let i = 0; i < n; i++) {
    const x = posAttr.getX(i)
    const y = posAttr.getY(i)
    const z = posAttr.getZ(i)
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      posAttr.setXYZ(i, Number.isFinite(x) ? x : 0, Number.isFinite(y) ? y : 0, Number.isFinite(z) ? z : 0)
    }
  }

  // Ensure index
  if (!geo.getIndex()) {
    const idx = n > 65535 ? new Uint32Array(n) : new Uint16Array(n)
    for (let i = 0; i < n; i++) idx[i] = i
    geo.setIndex(new BufferAttribute(idx, 1))
  }

  // Ensure unit normals
  let normAttr = geo.getAttribute('normal') as BufferAttribute | undefined
  if (!normAttr || normAttr.count !== n) {
    weldSeamlessNormals(geo)
    normAttr = geo.getAttribute('normal') as BufferAttribute
  } else {
    let dirty = false
    for (let i = 0; i < n; i++) {
      const x = normAttr.getX(i), y = normAttr.getY(i), z = normAttr.getZ(i)
      const lenSq = x * x + y * y + z * z
      if (!Number.isFinite(lenSq) || Math.abs(lenSq - 1) > 1e-3) {
        dirty = true
        break
      }
    }
    if (dirty) {
      const clean = new Float32Array(n * 3)
      for (let i = 0; i < n; i++) {
        const x = normAttr.getX(i), y = normAttr.getY(i), z = normAttr.getZ(i)
        const len = Math.hypot(x, y, z)
        if (Number.isFinite(len) && len > 1e-5) {
          clean[i * 3] = x / len
          clean[i * 3 + 1] = y / len
          clean[i * 3 + 2] = z / len
        } else {
          clean[i * 3] = 0
          clean[i * 3 + 1] = 1
          clean[i * 3 + 2] = 0
        }
      }
      geo.setAttribute('normal', new BufferAttribute(clean, 3))
      normAttr = geo.getAttribute('normal') as BufferAttribute
    }
  }

  // Ensure UVs (triplanar fallback if absent)
  let uvAttr = geo.getAttribute('uv') as BufferAttribute | undefined
  if (!uvAttr || uvAttr.count !== n) {
    const uvs = new Float32Array(n * 2)
    for (let i = 0; i < n; i++) {
      const x = posAttr.getX(i), y = posAttr.getY(i), z = posAttr.getZ(i)
      const ax = Math.abs(normAttr.getX(i))
      const ay = Math.abs(normAttr.getY(i))
      const az = Math.abs(normAttr.getZ(i))
      if (ay >= ax && ay >= az) {
        uvs[i * 2] = x
        uvs[i * 2 + 1] = z
      } else if (ax >= az) {
        uvs[i * 2] = z
        uvs[i * 2 + 1] = y
      } else {
        uvs[i * 2] = x
        uvs[i * 2 + 1] = y
      }
    }
    geo.setAttribute('uv', new BufferAttribute(uvs, 2))
  } else {
    for (let i = 0; i < n; i++) {
      const u = uvAttr.getX(i), v = uvAttr.getY(i)
      if (!Number.isFinite(u) || !Number.isFinite(v)) {
        uvAttr.setXY(i, Number.isFinite(u) ? u : 0, Number.isFinite(v) ? v : 0)
      }
    }
  }

  // Ensure linear Float32 vertex colors
  const colAttr = geo.getAttribute('color') as BufferAttribute | undefined
  if (!colAttr || colAttr.count !== n) {
    const [r, g, b] = hexToLinearRgb(fallbackColorHex)
    const cols = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      cols[i * 3] = r
      cols[i * 3 + 1] = g
      cols[i * 3 + 2] = b
    }
    geo.setAttribute('color', new BufferAttribute(cols, 3))
  } else {
    for (let i = 0; i < n; i++) {
      const r = colAttr.getX(i), g = colAttr.getY(i), b = colAttr.getZ(i)
      if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
        colAttr.setXYZ(
          i,
          Number.isFinite(r) ? clamp01(r) : 0.5,
          Number.isFinite(g) ? clamp01(g) : 0.5,
          Number.isFinite(b) ? clamp01(b) : 0.5,
        )
      }
    }
  }

  return geo
}

/**
 * Merges an array of Clay BufferGeometries into one indexed BufferGeometry
 * with guaranteed finite positions, unit normals, valid UVs, and linear RGB vertex colors.
 */
export function mergeClayGeometries(geos: readonly BufferGeometry[]): BufferGeometry {
  const valid: BufferGeometry[] = []
  let totalVerts = 0
  let totalIndices = 0

  for (const g of geos) {
    const pos = g.getAttribute('position') as BufferAttribute | undefined
    if (!pos || pos.count === 0) continue
    ensureClayGeometryAttributes(g)
    const idx = g.getIndex()!
    if (idx.count === 0) continue
    valid.push(g)
    totalVerts += pos.count
    totalIndices += idx.count
  }

  const out = new BufferGeometry()
  if (valid.length === 0) {
    out.setAttribute('position', new BufferAttribute(new Float32Array(0), 3))
    out.setAttribute('normal', new BufferAttribute(new Float32Array(0), 3))
    out.setAttribute('uv', new BufferAttribute(new Float32Array(0), 2))
    out.setAttribute('color', new BufferAttribute(new Float32Array(0), 3))
    out.setIndex(new BufferAttribute(new Uint16Array(0), 1))
    return out
  }

  const positions = new Float32Array(totalVerts * 3)
  const normals = new Float32Array(totalVerts * 3)
  const uvs = new Float32Array(totalVerts * 2)
  const colors = new Float32Array(totalVerts * 3)
  const indices = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices)

  let vOffset = 0
  let iOffset = 0

  for (const g of valid) {
    const pos = g.getAttribute('position') as BufferAttribute
    const norm = g.getAttribute('normal') as BufferAttribute
    const uv = g.getAttribute('uv') as BufferAttribute
    const col = g.getAttribute('color') as BufferAttribute
    const idx = g.getIndex()!
    const vc = pos.count

    for (let i = 0; i < vc; i++) {
      const dst3 = (vOffset + i) * 3
      const dst2 = (vOffset + i) * 2
      positions[dst3] = pos.getX(i)
      positions[dst3 + 1] = pos.getY(i)
      positions[dst3 + 2] = pos.getZ(i)

      const nx = norm.getX(i), ny = norm.getY(i), nz = norm.getZ(i)
      const nLen = Math.hypot(nx, ny, nz)
      if (Number.isFinite(nLen) && nLen > 1e-5) {
        normals[dst3] = nx / nLen
        normals[dst3 + 1] = ny / nLen
        normals[dst3 + 2] = nz / nLen
      } else {
        normals[dst3] = 0
        normals[dst3 + 1] = 1
        normals[dst3 + 2] = 0
      }

      uvs[dst2] = uv.getX(i)
      uvs[dst2 + 1] = uv.getY(i)

      colors[dst3] = clamp01(col.getX(i))
      colors[dst3 + 1] = clamp01(col.getY(i))
      colors[dst3 + 2] = clamp01(col.getZ(i))
    }

    for (let k = 0; k < idx.count; k++) {
      indices[iOffset + k] = idx.getX(k) + vOffset
    }

    vOffset += vc
    iOffset += idx.count
  }

  out.setAttribute('position', new BufferAttribute(positions, 3))
  out.setAttribute('normal', new BufferAttribute(normals, 3))
  out.setAttribute('uv', new BufferAttribute(uvs, 2))
  out.setAttribute('color', new BufferAttribute(colors, 3))
  out.setIndex(new BufferAttribute(indices, 1))
  out.computeBoundingBox()
  out.computeBoundingSphere()
  return out
}

/**
 * Grounds any Three.js Object3D so its exact world bounding box rests cleanly on y = 0.
 * Returns the updated grounded Box3.
 */
export function groundObjectToZero(obj: Object3D): Box3 {
  obj.updateMatrixWorld(true)
  const box = new Box3().setFromObject(obj)
  if (!box.isEmpty() && Number.isFinite(box.min.y)) {
    obj.position.y -= box.min.y
    obj.updateMatrixWorld(true)
    return new Box3().setFromObject(obj)
  }
  return box
}

// ============================================================================
// Primitive 1: buildClayPuff (Sculpted Organic Ellipsoid + Soft Thumb-Dimples)
// ============================================================================

export interface ClayPuffOptions {
  /** Base sphere radius (default 0.5) */
  radius?: number
  /** Ellipsoid XYZ scale multipliers (default [1, 1, 1]) */
  scale?: [number, number, number]
  /** Optional baked center offset in local space (default [0, 0, 0]) */
  center?: [number, number, number]
  /** Horizontal segments around meridian (default 28) */
  widthSegments?: number
  /** Vertical segments pole-to-pole (default 20) */
  heightSegments?: number
  /** Deterministic seed (default 1) */
  seed?: number
  /** Gentle organic low-frequency silhouette warp (0..0.2, default 0.055) */
  warpAmplitude?: number
  /** Spatial frequency of organic warp (default 1.55) */
  warpFrequency?: number
  /** Smoothly flattens underside for pebbles/mounds (0..0.65, default 0) */
  flattenBottom?: number
  /** Number of soft sculpted clay thumb-dimples (default 0) */
  dimpleCount?: number
  /** Fractional depth of thumb-dimples (0..0.14, default 0.052) */
  dimpleDepth?: number
  /** Angular radius of each thumb-dimple in radians (default 0.36) */
  dimpleRadius?: number
  /** Keep dimples mostly on upper/side visible faces (default true) */
  dimpleBiasUpper?: boolean
  /** Initial uniform fill hex color before cluster shading (default #5a9629) */
  colorHex?: string
}

interface DimpleSite {
  x: number
  y: number
  z: number
  angRadius: number
  depth: number
}

/**
 * Builds a watertight, smoothly sculpted soft-clay puff/pebble sphere with gentle
 * organic silhouette warp, optional smooth underside flattening, optional soft
 * hand-pressed thumb-dimples, seamless welded normals, and clean UVs.
 */
export function buildClayPuff(opts: ClayPuffOptions = {}): BufferGeometry {
  const radius = Math.max(0.002, opts.radius ?? 0.5)
  const sx = Math.max(0.01, opts.scale?.[0] ?? 1)
  const sy = Math.max(0.01, opts.scale?.[1] ?? 1)
  const sz = Math.max(0.01, opts.scale?.[2] ?? 1)
  const cx = opts.center?.[0] ?? 0
  const cy = opts.center?.[1] ?? 0
  const cz = opts.center?.[2] ?? 0
  const wSeg = clamp(Math.round(opts.widthSegments ?? 24), 8, 64)
  const hSeg = clamp(Math.round(opts.heightSegments ?? 16), 6, 48)
  const seed = opts.seed ?? 1
  const warpAmp = clamp(opts.warpAmplitude ?? 0.055, 0, 0.25)
  const warpFreq = clamp(opts.warpFrequency ?? 1.55, 0.4, 5.0)
  const flattenBottom = clamp(opts.flattenBottom ?? 0, 0, 0.65)
  const dimpleCount = clamp(Math.round(opts.dimpleCount ?? 0), 0, 14)
  const dimpleDepth = clamp(opts.dimpleDepth ?? 0.052, 0, 0.14)
  const dimpleRadius = clamp(opts.dimpleRadius ?? 0.36, 0.16, 0.72)
  const dimpleBiasUpper = opts.dimpleBiasUpper ?? true
  const colorHex = opts.colorHex ?? CLAY_PALETTE.foliageMid

  const rand = mulberry32(seed * 7919 + 17)
  const ox = (rand() - 0.5) * 40
  const oy = (rand() - 0.5) * 40
  const oz = (rand() - 0.5) * 40

  // Well-spaced organic thumb-dimple directions via angular rejection sampling
  const dimples: DimpleSite[] = []
  const minDot = Math.cos(dimpleRadius * 1.65)
  let attempts = 0
  while (dimples.length < dimpleCount && attempts < dimpleCount * 24) {
    attempts++
    const u = rand() * 2 - 1
    const yRaw = dimpleBiasUpper ? lerp(-0.18, 0.78, rand()) : u
    const y = clamp(yRaw, -0.88, 0.88)
    const rHoriz = Math.sqrt(Math.max(0, 1 - y * y))
    const ang = rand() * Math.PI * 2
    const dx = rHoriz * Math.cos(ang)
    const dz = rHoriz * Math.sin(ang)

    let ok = true
    for (const d of dimples) {
      if (dx * d.x + y * d.y + dz * d.z > minDot) {
        ok = false
        break
      }
    }
    if (ok) {
      dimples.push({
        x: dx,
        y,
        z: dz,
        angRadius: dimpleRadius * lerp(0.84, 1.18, rand()),
        depth: dimpleDepth * lerp(0.78, 1.18, rand()),
      })
    }
  }

  const cols = wSeg + 1
  const rows = hSeg + 1
  const vertCount = rows * cols
  const positions = new Float32Array(vertCount * 3)
  const uvs = new Float32Array(vertCount * 2)
  const colors = new Float32Array(vertCount * 3)
  const dimpleFactors = new Float32Array(vertCount)
  const [cr, cg, cb] = hexToLinearRgb(colorHex)

  for (let iy = 0; iy < rows; iy++) {
    const v = iy / hSeg
    const phi = v * Math.PI
    const sinPhi = Math.sin(phi)
    const cosPhi = Math.cos(phi)

    for (let ix = 0; ix < cols; ix++) {
      const u = ix / wSeg
      // Wrap exact seam theta = 0 at ix === wSeg for bitwise-identical seam position
      const theta = ix === wSeg ? 0 : u * Math.PI * 2
      const dx = sinPhi * Math.cos(theta)
      const dy = cosPhi
      const dz = sinPhi * Math.sin(theta)

      // Smooth sculptural organic silhouette warp
      let disp = 1.0
      if (warpAmp > 1e-5) {
        const n = fbm3(dx * warpFreq + ox, dy * warpFreq + oy, dz * warpFreq + oz, 2) - 0.5
        disp += n * 2.0 * warpAmp
      }

      // Soft hand-pressed clay thumb dimples with subtle displaced outer cushion lip
      let dMask = 0
      if (dimples.length > 0 && dimpleDepth > 1e-5) {
        for (let k = 0; k < dimples.length; k++) {
          const dm = dimples[k]
          const dot = clamp(dx * dm.x + dy * dm.y + dz * dm.z, -1, 1)
          const ang = Math.acos(dot)
          if (ang < dm.angRadius) {
            const t = ang / dm.angRadius
            const omt2 = 1 - t * t
            const bell = omt2 * omt2 * omt2 // C2 smooth indentation
            const rim = Math.sin(t * Math.PI)
            const lip = rim * rim * (1 - t) * 0.14
            disp += -dm.depth * bell + dm.depth * lip
            if (bell > dMask) dMask = bell
          }
        }
      }

      const r = radius * Math.max(0.25, disp)
      let px = dx * r * sx
      let py = dy * r * sy
      let pz = dz * r * sz

      // Smooth C2 underside flattening (ideal for grounded pebbles & low bushes)
      if (flattenBottom > 1e-5 && dy < 0) {
        const flatFloor = -radius * sy * (1 - flattenBottom)
        if (py < flatFloor) {
          const overshoot = flatFloor - py
          const blendSpan = radius * sy * 0.28
          py = flatFloor - blendSpan * (1 - Math.exp(-overshoot / Math.max(1e-4, blendSpan))) * 0.22
          // Gently bulge lower sides outward where clay rests on the surface
          const pressOut = 1 + smoothstep(0, -0.85, dy) * flattenBottom * 0.14
          px *= pressOut
          pz *= pressOut
        }
      }

      const idx = iy * cols + ix
      positions[idx * 3] = px + cx
      positions[idx * 3 + 1] = py + cy
      positions[idx * 3 + 2] = pz + cz

      uvs[idx * 2] = u * 2
      uvs[idx * 2 + 1] = v

      colors[idx * 3] = cr
      colors[idx * 3 + 1] = cg
      colors[idx * 3 + 2] = cb

      dimpleFactors[idx] = dMask
    }
  }

  // Right-handed outward CCW triangles (skipping degenerate pole triangles)
  const indices: number[] = []
  for (let iy = 0; iy < hSeg; iy++) {
    for (let ix = 0; ix < wSeg; ix++) {
      const a = iy * cols + ix
      const b = iy * cols + ix + 1
      const c = (iy + 1) * cols + ix
      const d = (iy + 1) * cols + ix + 1

      if (iy > 0) {
        indices.push(a, b, c)
      }
      if (iy < hSeg - 1) {
        indices.push(b, d, c)
      }
    }
  }

  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(positions, 3))
  geo.setAttribute('uv', new BufferAttribute(uvs, 2))
  geo.setAttribute('color', new BufferAttribute(colors, 3))
  geo.setIndex(indices)
  geo.userData.dimpleFactor = dimpleFactors

  weldSeamlessNormals(geo)
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}

// ============================================================================
// Shading: bakeClayClusterShading (Analytical Inter-Lobe AO + Sunlit Gradient)
// ============================================================================

export interface ClayLobeVolume {
  center: Vector3 | [number, number, number]
  radius: number
  /** Optional ellipsoid semi-axes [rx, ry, rz] for non-spherical lobes/tiers */
  radii?: Vector3 | [number, number, number]
  /** Optional AO contribution weight (default 1.0) */
  weight?: number
}

export interface ClayClusterShadingOptions {
  /** Top sunlit highlight hex color (default CLAY_PALETTE.foliageTop '#90c73d') */
  topColor?: string
  /** Vibrant midtone hex color (default CLAY_PALETTE.foliageMid '#5a9629') */
  midColor?: string
  /** Deep underside & crevice hex color (default CLAY_PALETTE.foliageDeep '#2c581c') */
  deepColor?: string
  /** Inter-lobe analytical crevice AO strength [0..1] (default 0.78) */
  aoStrength?: number
  /** Soft AO reach as a fraction of neighboring lobe radius (default 0.44) */
  aoSpread?: number
  /** Explicit per-geometry index into centersAndRadii to skip self-occlusion (-1 tests all) */
  selfIndices?: number[]
  /** Blend between height gradient (0) and sky/key normal gradient (1) (default 0.52) */
  normalSunWeight?: number
  /** Explicit vertical gradient min Y (auto-computed across geometries when omitted) */
  minY?: number
  /** Explicit vertical gradient max Y (auto-computed across geometries when omitted) */
  maxY?: number
  /** Ground plane elevation for optional contact AO (default 0) */
  groundY?: number
  /** Vertical reach of ground contact AO; 0 disables (default 0) */
  groundAoHeight?: number
  /** Intensity of ground contact AO [0..1] (default 0.36) */
  groundAoStrength?: number
  /** Subtle warm shadow inside sculpted thumb-dimples [0..1] (default 0.24) */
  dimpleShade?: number
  /** Subtle organic low-frequency tonal variation (default 0.04) */
  colorVariation?: number
  /** Seed for organic tonal variation (default 1) */
  seed?: number
}

interface PackedLobe {
  cx: number
  cy: number
  cz: number
  rx: number
  ry: number
  rz: number
  isSphere: boolean
  effRadius: number
  weight: number
}

function packLobeVolume(v: ClayLobeVolume): PackedLobe {
  const cx = Array.isArray(v.center) ? v.center[0] : v.center.x
  const cy = Array.isArray(v.center) ? v.center[1] : v.center.y
  const cz = Array.isArray(v.center) ? v.center[2] : v.center.z
  const r = Math.max(0.01, v.radius)
  if (v.radii) {
    const rx = Math.max(0.01, Array.isArray(v.radii) ? v.radii[0] : v.radii.x)
    const ry = Math.max(0.01, Array.isArray(v.radii) ? v.radii[1] : v.radii.y)
    const rz = Math.max(0.01, Array.isArray(v.radii) ? v.radii[2] : v.radii.z)
    return {
      cx, cy, cz,
      rx, ry, rz,
      isSphere: false,
      effRadius: Math.cbrt(rx * ry * rz),
      weight: v.weight ?? 1.0,
    }
  }
  return {
    cx, cy, cz,
    rx: r, ry: r, rz: r,
    isSphere: true,
    effRadius: r,
    weight: v.weight ?? 1.0,
  }
}

/**
 * Bakes exact analytical pairwise inter-lobe crevice AO, ground contact AO,
 * thumb-dimple shading, and a vibrant 3-stop sunlit-to-deep-shade gradient
 * into Linear-sRGB vertex colors (`color` attribute) across a clay cluster.
 */
export function bakeClayClusterShading(
  geometries: readonly BufferGeometry[],
  centersAndRadii: readonly ClayLobeVolume[],
  opts: ClayClusterShadingOptions = {},
): void {
  if (geometries.length === 0) return

  const topColor = opts.topColor ?? CLAY_PALETTE.foliageTop
  const midColor = opts.midColor ?? CLAY_PALETTE.foliageMid
  const deepColor = opts.deepColor ?? CLAY_PALETTE.foliageDeep
  const aoStrength = clamp01(opts.aoStrength ?? 0.78)
  const aoSpread = clamp(opts.aoSpread ?? 0.44, 0.1, 1.5)
  const normalSunWeight = clamp01(opts.normalSunWeight ?? 0.52)
  const groundY = opts.groundY ?? 0
  const groundAoHeight = Math.max(0, opts.groundAoHeight ?? 0)
  const groundAoStrength = clamp01(opts.groundAoStrength ?? 0.36)
  const dimpleShade = clamp01(opts.dimpleShade ?? 0.24)
  const colorVariation = clamp(opts.colorVariation ?? 0.04, 0, 0.2)
  const seedOff = ((opts.seed ?? 1) % 997) * 0.37

  const lobes = centersAndRadii.map(packLobeVolume)

  // Compute global vertical bounds across all cluster geometries if not supplied
  let minY = opts.minY ?? Infinity
  let maxY = opts.maxY ?? -Infinity
  if (opts.minY === undefined || opts.maxY === undefined) {
    for (const geo of geometries) {
      const pos = geo.getAttribute('position') as BufferAttribute | undefined
      if (!pos) continue
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i)
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (!Number.isFinite(minY)) minY = 0
  if (!Number.isFinite(maxY) || maxY <= minY + 1e-4) maxY = minY + 1

  const invSpanY = 1 / (maxY - minY)

  // Soft studio key-sun direction (top-front-left) for lively upper crown warmth
  const sunLen = Math.hypot(0.28, 0.88, 0.38)
  const sunX = 0.28 / sunLen
  const sunY = 0.88 / sunLen
  const sunZ = 0.38 / sunLen

  const defaultSelfMatch = geometries.length === lobes.length

  for (let gIdx = 0; gIdx < geometries.length; gIdx++) {
    const geo = geometries[gIdx]
    const pos = geo.getAttribute('position') as BufferAttribute | undefined
    if (!pos || pos.count === 0) continue

    let norm = geo.getAttribute('normal') as BufferAttribute | undefined
    if (!norm || norm.count !== pos.count) {
      weldSeamlessNormals(geo)
      norm = geo.getAttribute('normal') as BufferAttribute
    }

    const dimples = geo.userData?.dimpleFactor as Float32Array | undefined
    const selfIdx = opts.selfIndices
      ? (opts.selfIndices[gIdx] ?? -1)
      : defaultSelfMatch
        ? gIdx
        : -1

    const vCount = pos.count
    const colors = new Float32Array(vCount * 3)

    for (let i = 0; i < vCount; i++) {
      const px = pos.getX(i)
      const py = pos.getY(i)
      const pz = pos.getZ(i)
      const nx = norm.getX(i)
      const ny = norm.getY(i)
      const nz = norm.getZ(i)

      // 1. Vertical + sky/key sunlit gradient
      const h = clamp01((py - minY) * invSpanY)
      const up = clamp01(ny * 0.5 + 0.5)
      const keyDot = clamp01((nx * sunX + ny * sunY + nz * sunZ) * 0.5 + 0.5)
      const sunNormal = 0.64 * up + 0.36 * keyDot
      const sunBase = lerp(h, sunNormal, normalSunWeight)
      const sunShaped = smoothstep(0.05, 0.96, sunBase)

      // 2. Exact analytical pairwise inter-lobe crevice AO
      let unoccluded = 1.0
      if (aoStrength > 1e-4 && lobes.length > 0) {
        for (let j = 0; j < lobes.length; j++) {
          if (j === selfIdx) continue
          const lb = lobes[j]
          const dx = px - lb.cx
          const dy = py - lb.cy
          const dz = pz - lb.cz
          const dist = Math.hypot(dx, dy, dz)

          let sd: number
          if (lb.isSphere) {
            sd = dist - lb.rx
          } else {
            const qx = dx / lb.rx
            const qy = dy / lb.ry
            const qz = dz / lb.rz
            const qLen = Math.hypot(qx, qy, qz)
            sd = qLen > 1e-5 ? ((qLen - 1) * dist) / qLen : -lb.effRadius
          }

          const reach = Math.max(0.04, lb.effRadius * aoSpread)
          if (sd < reach) {
            const prox = smoothstep(reach, -0.14 * lb.effRadius, sd)
            let facing = 0.72
            if (dist > 1e-5) {
              const invD = 1 / dist
              const ndu = (nx * dx + ny * dy + nz * dz) * invD
              // Vertices turning into or skimming past the neighboring puff sit deep in the crease
              facing = 0.52 + 0.48 * clamp01(0.58 - 0.58 * ndu)
            }
            const occ = clamp01(prox * facing * lb.weight)
            unoccluded *= 1 - occ * 0.72
          }
        }
      }
      const creviceAo = clamp01((1 - unoccluded) * aoStrength)

      // 3. Optional ground contact AO
      let groundAo = 0
      if (groundAoHeight > 1e-4 && groundAoStrength > 1e-4) {
        const gProx = smoothstep(groundY + groundAoHeight, groundY, py)
        const downBias = 0.45 + 0.55 * clamp01(0.55 - 0.55 * ny)
        groundAo = gProx * downBias * groundAoStrength
      }

      // 4. Optional subtle dimple cavity shade
      const dShade = dimples && i < dimples.length ? dimples[i] * dimpleShade : 0

      // Combine shadow cleanly & evaluate lush 3-stop perceptual sRGB -> Linear color
      const shadow = clamp01(creviceAo + groundAo * 0.75 + dShade)
      let toneVar = 0
      if (colorVariation > 1e-4) {
        toneVar = (noise3(px * 1.45 + seedOff, py * 1.45, pz * 1.45 - seedOff) - 0.5) * 2 * colorVariation
      }

      const rampT = clamp01(sunShaped * (1 - shadow * 0.72) - shadow * 0.14 + toneVar)
      const [lr, lg, lbCol] = evalThreeStopClayColor(deepColor, midColor, topColor, rampT)

      // Gentle linear-space ambient occlusion darkening (never crushes crevices to dead black)
      const aoMul = 1 - shadow * 0.42
      colors[i * 3] = clamp01(lr * aoMul)
      colors[i * 3 + 1] = clamp01(lg * aoMul)
      colors[i * 3 + 2] = clamp01(lbCol * aoMul)
    }

    geo.setAttribute('color', new BufferAttribute(colors, 3))
  }
}

// ============================================================================
// Primitive 2: buildFlutedRootTrunk (Buttress Root Trunk / Ringed Cut Stump)
// ============================================================================

export interface FlutedRootTrunkOptions {
  /** Total height in meters (default 1.0) */
  height?: number
  /** Lower trunk body radius before root flare (default 0.28) */
  bottomRadius?: number
  /** Upper trunk radius (default 0.22) */
  topRadius?: number
  /** Number of sweeping plump buttress roots (4..7, default 5) */
  rootCount?: number
  /** Root flare outward extension multiplier of bottomRadius (0..1.4, default 0.62) */
  rootSpread?: number
  /** Fraction of height over which roots sweep up into the trunk [0.22..0.82] (default 0.50) */
  rootHeight?: number
  /** Plumpness/width of each buttress root ridge (0.5..1.5, default 1.0) */
  rootRoundness?: number
  /** Depth of soft vertical hand-carved bark flutes (0..1, default 0.48) */
  fluteDepth?: number
  /** Number of vertical bark flutes around circumference (default rootCount * 2) */
  fluteCount?: number
  /** Radial subdivision segments (default 56) */
  radialSegments?: number
  /** Vertical subdivision segments (default 24) */
  heightSegments?: number
  /** Gentle organic twist along height in radians (default 0.08) */
  twist?: number
  /** Optional subtle lean [dx, dz] at trunk top (default [0, 0]) */
  lean?: [number, number]
  /** Optional gentle organic mid-trunk S-bend offset [mx, mz] peaking at t = 0.5 (default [0, 0]) */
  midCurve?: [number, number]
  /** Deterministic seed for organic root asymmetry (default 1) */
  seed?: number
  /** Build chamfered top bark lip + separate radial-UV cut-wood cap mesh (default false) */
  withTopCap?: boolean
  /** Width of top bark bevel lip as a fraction of topRadius (default 0.14) */
  topBevel?: number
  /** Close underside smoothly at y = 0 (default true) */
  closeBottom?: boolean
  /** Warm chestnut bark color (default CLAY_PALETTE.bark '#774a28') */
  barkColor?: string
  /** Dark carved groove & crevice color (default CLAY_PALETTE.barkGroove '#412310') */
  barkGrooveColor?: string
  /** Cut wood tint vertex color (default '#ffffff' so Mat_Clay_CutWood map drives exact cream color) */
  cutWoodColor?: string
  /** Overall groove & grounding AO strength [0..1] (default 0.78) */
  aoStrength?: number
  /** Soft overhang shadow right under canopy top (default 0.48 when !withTopCap, 0 when withTopCap) */
  topAoStrength?: number
}

export interface FlutedRootTrunkResult {
  barkGeometry: BufferGeometry
  capGeometry?: BufferGeometry
  rootAngles: number[]
  topCenter: Vector3
  topRadius: number
  bottomSpreadRadius: number
  /** Evaluates the exact trunk centerline position at normalized height t in [0..1] */
  sampleCenter: (t: number) => Vector3
  /** Evaluates the nominal trunk body radius at normalized height t in [0..1] */
  sampleRadius: (t: number) => number
}

/**
 * Builds a watertight, sculpted soft-clay trunk or stump loft with sweeping plump
 * buttress roots resting flat on y = 0, soft vertical hand-carved bark flutes,
 * seamless welded normals, and an optional separate chamfered top cut-wood disc
 * with planar radial UVs for crisp concentric tree-ring textures.
 */
export function buildFlutedRootTrunk(opts: FlutedRootTrunkOptions = {}): FlutedRootTrunkResult {
  const height = Math.max(0.12, opts.height ?? 1.0)
  const bottomRadius = Math.max(0.04, opts.bottomRadius ?? 0.28)
  const topRadius = Math.max(0.03, opts.topRadius ?? 0.22)
  const rootCount = clamp(Math.round(opts.rootCount ?? 5), 3, 10)
  const rootSpread = clamp(opts.rootSpread ?? 0.62, 0, 2.0)
  const rootHeight = clamp(opts.rootHeight ?? 0.50, 0.22, 0.85)
  const rootRoundness = clamp(opts.rootRoundness ?? 1.0, 0.35, 1.6)
  const fluteDepth = clamp(opts.fluteDepth ?? 0.48, 0, 1.0)
  const fluteCount = clamp(Math.round(opts.fluteCount ?? rootCount * 2), 4, 24)
  const rSeg = clamp(Math.round(opts.radialSegments ?? 40), 20, 96)
  const hSeg = clamp(Math.round(opts.heightSegments ?? 16), 8, 48)
  const twist = opts.twist ?? 0.08
  const leanX = opts.lean?.[0] ?? 0
  const leanZ = opts.lean?.[1] ?? 0
  const midX = opts.midCurve?.[0] ?? 0
  const midZ = opts.midCurve?.[1] ?? 0
  const seed = opts.seed ?? 1
  const withTopCap = opts.withTopCap ?? false
  const topBevel = clamp(opts.topBevel ?? 0.14, 0.05, 0.28)
  const closeBottom = opts.closeBottom ?? true
  const barkColor = opts.barkColor ?? CLAY_PALETTE.bark
  const barkGrooveColor = opts.barkGrooveColor ?? CLAY_PALETTE.barkGroove
  const cutWoodColor = opts.cutWoodColor ?? '#ffffff'
  const aoStrength = clamp01(opts.aoStrength ?? 0.78)
  const topAoStrength = clamp01(opts.topAoStrength ?? (withTopCap ? 0.0 : 0.52))

  const rand = mulberry32(seed * 4999 + 31)

  // Generate organically varied buttress root directions & lengths
  const rootAngles: number[] = []
  const rootStrengths: number[] = []
  const rootWidths: number[] = []
  const baseAngleOffset = rand() * Math.PI * 2
  for (let r = 0; r < rootCount; r++) {
    const jitter = (rand() - 0.5) * ((Math.PI * 2) / rootCount) * 0.26
    rootAngles.push(baseAngleOffset + (r / rootCount) * Math.PI * 2 + jitter)
    rootStrengths.push(lerp(0.84, 1.18, rand()))
    rootWidths.push(lerp(0.88, 1.14, rand()) * rootRoundness)
  }

  // Subtle hand-carved vertical flute phases
  const flutePhase = rand() * Math.PI * 2
  const rimWobblePhase = rand() * Math.PI * 2

  // Helper evaluating angular root lobe + vertical bark flute profile at (theta, t)
  // Returns { radius, fluteCrease, rootRidge }
  const evalBarkProfile = (theta: number, t: number): { radius: number; crease: number; ridge: number } => {
    const twistedTheta = theta + twist * t
    // Smooth slight waist curve from bottomRadius to topRadius
    const waist = Math.sin(t * Math.PI) * -0.055 * bottomRadius
    let r = lerp(bottomRadius, topRadius, Math.pow(t, 0.85)) + waist

    // Gentle organic cross-section non-circularity
    r *= 1 + 0.028 * Math.sin(twistedTheta * 2 + rimWobblePhase) + 0.018 * Math.cos(twistedTheta * 3 - rimWobblePhase)

    // Plump sweeping buttress roots flaring down onto y = 0
    const rootEnv = Math.pow(clamp01(1 - t / rootHeight), 1.75)
    let rootLobe = 0
    const angularSpan = (Math.PI / rootCount) * 0.92
    for (let k = 0; k < rootCount; k++) {
      let dAng = theta - rootAngles[k]
      // Wrap delta angle to [-PI, PI]
      dAng = Math.atan2(Math.sin(dAng), Math.cos(dAng))
      const norm = Math.abs(dAng) / Math.max(0.18, angularSpan * rootWidths[k])
      if (norm < 1) {
        // C2 smooth rounded paw-like lobe
        const q = 1 - norm * norm
        const lobe = q * q * rootStrengths[k]
        if (lobe > rootLobe) rootLobe = lobe
      }
    }
    // Slight continuous flare skirt even in valleys between roots
    const baseSkirt = rootSpread * bottomRadius * 0.16 * rootEnv
    const rootBulge = rootSpread * bottomRadius * rootLobe * rootEnv
    r += baseSkirt + rootBulge

    // Soft hand-carved vertical bark flutes (fade out gently near stump top bevel)
    const fluteTopFade = withTopCap ? smoothstep(1.0, 0.86, t) : 1.0
    const fluteBotFade = smoothstep(0.02, 0.16, t)
    const fluteWaveA = Math.sin(twistedTheta * fluteCount + flutePhase)
    const fluteWaveB = Math.sin(twistedTheta * (fluteCount * 0.5) - flutePhase * 0.7) * 0.35
    // Soft rounded channels (deeper inward grooves, smooth rounded ribs)
    const rawFlute = clamp((fluteWaveA + fluteWaveB) * 0.5 + 0.5, 0, 1)
    const grooveMask = Math.pow(1 - rawFlute, 1.65)
    const fluteCut = fluteDepth * bottomRadius * 0.085 * grooveMask * fluteTopFade * fluteBotFade
    r -= fluteCut

    // Combine root valley + bark flute crease metric [0..1] for dark chestnut groove shading
    const rootValley = (1 - clamp01(rootLobe)) * rootEnv * (rootSpread > 0.05 ? 0.85 : 0)
    const crease = clamp01(grooveMask * fluteDepth * 0.78 * fluteTopFade + rootValley * 0.72)

    return { radius: Math.max(0.02, r), crease, ridge: clamp01(rootLobe * rootEnv) }
  }

  // Build ring schedule along height:
  // - Lower toe curve (y = 0 -> 0.06*h): soft rounded clay toe sitting flat on y=0!
  // - Main trunk body (0.06*h -> topLipY)
  // - If withTopCap: rounded bevel lip curving cleanly inward to cradle the cut-wood disc!
  interface RingSpec {
    y: number
    t: number
    radiusMul: number
    inwardOffset: number
    isInnerLip: boolean
  }

  const rings: RingSpec[] = []
  const toeH = Math.min(height * 0.08, bottomRadius * 0.24)

  // Bottom contact edge ring (sits flush at y = 0, tucked slightly under for plump toe bevel)
  rings.push({ y: 0, t: 0, radiusMul: 0.86, inwardOffset: 0, isInnerLip: false })
  rings.push({ y: toeH * 0.28, t: 0.018, radiusMul: 0.965, inwardOffset: 0, isInnerLip: false })
  rings.push({ y: toeH * 0.75, t: 0.045, radiusMul: 1.0, inwardOffset: 0, isInnerLip: false })

  const bodyStartY = toeH
  const lipHeight = withTopCap ? Math.min(height * 0.065, topRadius * topBevel * 0.75) : 0
  const bodyEndY = height - lipHeight

  for (let i = 1; i <= hSeg; i++) {
    const frac = i / hSeg
    const y = lerp(bodyStartY, bodyEndY, frac)
    const t = clamp01(y / height)
    rings.push({ y, t, radiusMul: 1.0, inwardOffset: 0, isInnerLip: false })
  }

  // Chamfered/rounded bark rim around the top cut-wood disc (stump / log)
  const capRadiusRatio = 1 - topBevel
  const capY = height - lipHeight * 0.16
  if (withTopCap) {
    rings.push({
      y: height - lipHeight * 0.15,
      t: 0.98,
      radiusMul: 1 - topBevel * 0.34,
      inwardOffset: 0,
      isInnerLip: false,
    })
    rings.push({
      y: height,
      t: 1.0,
      radiusMul: 1 - topBevel * 0.74,
      inwardOffset: 0,
      isInnerLip: false,
    })
    // Inner lip tucking snugly beneath the cut-wood cap rim (prevents any seam gap!)
    rings.push({
      y: capY - Math.max(0.004, lipHeight * 0.38),
      t: 1.0,
      radiusMul: capRadiusRatio * 0.96,
      inwardOffset: 0,
      isInnerLip: true,
    })
  }

  const cols = rSeg + 1
  const ringCount = rings.length
  const sideVerts = ringCount * cols
  const extraCenterVerts = (closeBottom ? 1 : 0) + (!withTopCap ? 1 : 0)
  const totalVerts = sideVerts + extraCenterVerts

  const positions = new Float32Array(totalVerts * 3)
  const uvs = new Float32Array(totalVerts * 2)
  const colors = new Float32Array(totalVerts * 3)

  // Warm slightly-brighter bark highlight hex derived from barkColor
  const [br0, bg0, bb0] = hexToSrgbRgb01(barkColor)
  const barkTopHex = `#${[
    Math.round(clamp01(br0 * 1.14 + 0.03) * 255),
    Math.round(clamp01(bg0 * 1.12 + 0.025) * 255),
    Math.round(clamp01(bb0 * 1.08 + 0.015) * 255),
  ]
    .map(v => v.toString(16).padStart(2, '0'))
    .join('')}`

  let maxBottomSpread = bottomRadius

  const sampleCenter = (tRaw: number): Vector3 => {
    const t = clamp01(tRaw)
    const sBend = Math.sin(t * Math.PI)
    return new Vector3(
      leanX * t * t + midX * sBend,
      t * height,
      leanZ * t * t + midZ * sBend,
    )
  }

  const sampleRadius = (tRaw: number): number => {
    const t = clamp01(tRaw)
    const waist = Math.sin(t * Math.PI) * -0.055 * bottomRadius
    return Math.max(0.02, lerp(bottomRadius, topRadius, Math.pow(t, 0.85)) + waist)
  }

  for (let iy = 0; iy < ringCount; iy++) {
    const ring = rings[iy]
    const sBend = Math.sin(ring.t * Math.PI)
    const cx = leanX * ring.t * ring.t + midX * sBend
    const cz = leanZ * ring.t * ring.t + midZ * sBend

    for (let ix = 0; ix < cols; ix++) {
      const u = ix / rSeg
      const theta = ix === rSeg ? 0 : u * Math.PI * 2
      const prof = evalBarkProfile(theta, ring.t)
      const rad = Math.max(0.015, prof.radius * ring.radiusMul - ring.inwardOffset)

      if (iy <= 2 && rad > maxBottomSpread) maxBottomSpread = rad

      const px = cx + Math.cos(theta) * rad
      const py = ring.y
      const pz = cz + Math.sin(theta) * rad

      const idx = iy * cols + ix
      positions[idx * 3] = px
      positions[idx * 3 + 1] = py
      positions[idx * 3 + 2] = pz

      uvs[idx * 2] = u * 2
      uvs[idx * 2 + 1] = ring.t * (height / Math.max(0.25, bottomRadius * 2.2))

      // Bake warm chestnut bark shading: groove darkening + ground AO + optional canopy overhang AO
      const groundAo = smoothstep(toeH * 2.6, 0, py) * 0.34 * aoStrength
      const canopyAo = topAoStrength > 0.01 ? smoothstep(0.58, 0.98, ring.t) * topAoStrength : 0
      const lipDark = ring.isInnerLip ? 0.25 : 0
      const creaseShade = prof.crease * 0.62 * aoStrength
      const totalShadow = clamp01(creaseShade + groundAo + canopyAo + lipDark)

      const heightWarmth = smoothstep(0.05, 0.92, ring.t) * 0.45 + prof.ridge * 0.22
      const rampT = clamp01((0.52 + heightWarmth * 0.42) * (1 - totalShadow * 0.82))
      const [lr, lg, lb] = evalThreeStopClayColor(barkGrooveColor, barkColor, barkTopHex, rampT)
      const mul = 1 - totalShadow * 0.32
      colors[idx * 3] = clamp01(lr * mul)
      colors[idx * 3 + 1] = clamp01(lg * mul)
      colors[idx * 3 + 2] = clamp01(lb * mul)
    }
  }

  const indices: number[] = []
  // Side loft strips (outward CCW: (a, c, b) and (b, c, d))
  for (let iy = 0; iy < ringCount - 1; iy++) {
    for (let ix = 0; ix < rSeg; ix++) {
      const a = iy * cols + ix
      const b = iy * cols + ix + 1
      const c = (iy + 1) * cols + ix
      const d = (iy + 1) * cols + ix + 1
      indices.push(a, c, b)
      indices.push(b, c, d)
    }
  }

  let nextExtra = sideVerts
  const [darkR, darkG, darkB] = hexToLinearRgb(barkGrooveColor)

  // Closed watertight flat underside at y = 0
  if (closeBottom) {
    const botCenterIdx = nextExtra++
    positions[botCenterIdx * 3] = 0
    positions[botCenterIdx * 3 + 1] = 0
    positions[botCenterIdx * 3 + 2] = 0
    uvs[botCenterIdx * 2] = 0.5
    uvs[botCenterIdx * 2 + 1] = 0.5
    colors[botCenterIdx * 3] = darkR
    colors[botCenterIdx * 3 + 1] = darkG
    colors[botCenterIdx * 3 + 2] = darkB

    for (let ix = 0; ix < rSeg; ix++) {
      indices.push(botCenterIdx, ix, ix + 1)
    }
  }

  // When no separate cut-wood top cap is requested (trees), smoothly cap top inside canopy
  if (!withTopCap) {
    const topCenterIdx = nextExtra++
    const lastRingStart = (ringCount - 1) * cols
    positions[topCenterIdx * 3] = leanX
    positions[topCenterIdx * 3 + 1] = height + topRadius * 0.12
    positions[topCenterIdx * 3 + 2] = leanZ
    uvs[topCenterIdx * 2] = 0.5
    uvs[topCenterIdx * 2 + 1] = 0.5
    colors[topCenterIdx * 3] = darkR
    colors[topCenterIdx * 3 + 1] = darkG
    colors[topCenterIdx * 3 + 2] = darkB

    for (let ix = 0; ix < rSeg; ix++) {
      indices.push(topCenterIdx, lastRingStart + ix + 1, lastRingStart + ix)
    }
  }

  const barkGeometry = new BufferGeometry()
  barkGeometry.setAttribute('position', new BufferAttribute(positions, 3))
  barkGeometry.setAttribute('uv', new BufferAttribute(uvs, 2))
  barkGeometry.setAttribute('color', new BufferAttribute(colors, 3))
  barkGeometry.setIndex(indices)
  weldSeamlessNormals(barkGeometry)
  barkGeometry.computeBoundingBox()
  barkGeometry.computeBoundingSphere()

  // Optional separate cut-wood concentric-ring top cap mesh (planar radial UVs!)
  let capGeometry: BufferGeometry | undefined
  if (withTopCap) {
    const radialRings = 6
    const capVertCount = 1 + radialRings * cols
    const capPos = new Float32Array(capVertCount * 3)
    const capUv = new Float32Array(capVertCount * 2)
    const capCol = new Float32Array(capVertCount * 3)
    const [cwR, cwG, cwB] = hexToLinearRgb(cutWoodColor)

    const capLift = Math.max(0.006, height * 0.012)
    // Center pith vertex
    capPos[0] = leanX
    capPos[1] = capY + capLift
    capPos[2] = leanZ
    capUv[0] = 0.5
    capUv[1] = 0.5
    capCol[0] = cwR
    capCol[1] = cwG
    capCol[2] = cwB

    for (let ir = 1; ir <= radialRings; ir++) {
      const rFrac = ir / radialRings
      // Gently convex crown dipping smoothly into the recessed bark lip edge
      const dome = Math.cos(rFrac * Math.PI * 0.5) * capLift
      const edgeLipDrop = rFrac > 0.85 ? smoothstep(0.85, 1.0, rFrac) * (lipHeight * 0.24) : 0
      // Soft ambient edge shadow right where cut wood meets the raised chestnut bark rim
      const edgeAo = 1 - smoothstep(0.76, 1.0, rFrac) * 0.16 * aoStrength

      for (let ix = 0; ix < cols; ix++) {
        const u = ix / rSeg
        const theta = ix === rSeg ? 0 : u * Math.PI * 2
        const prof = evalBarkProfile(theta, 1.0)
        // Slightly exceed inner bevel radius by 2% so there is zero hairline crack
        const outerR = prof.radius * (capRadiusRatio * 1.02)
        const r = outerR * rFrac

        const vIdx = 1 + (ir - 1) * cols + ix
        capPos[vIdx * 3] = leanX + Math.cos(theta) * r
        capPos[vIdx * 3 + 1] = capY + dome - edgeLipDrop
        capPos[vIdx * 3 + 2] = leanZ + Math.sin(theta) * r

        // Planar radial UVs centered at (0.5, 0.5) for crisp concentric tree-ring textures
        capUv[vIdx * 2] = 0.5 + 0.48 * rFrac * Math.cos(theta)
        capUv[vIdx * 2 + 1] = 0.5 + 0.48 * rFrac * Math.sin(theta)

        capCol[vIdx * 3] = clamp01(cwR * edgeAo)
        capCol[vIdx * 3 + 1] = clamp01(cwG * edgeAo)
        capCol[vIdx * 3 + 2] = clamp01(cwB * edgeAo)
      }
    }

    const capIndices: number[] = []
    // Center fan (outward +Y)
    for (let ix = 0; ix < rSeg; ix++) {
      capIndices.push(0, 1 + ix + 1, 1 + ix)
    }
    // Concentric quads (outward +Y)
    for (let ir = 0; ir < radialRings - 1; ir++) {
      const rA = 1 + ir * cols
      const rB = 1 + (ir + 1) * cols
      for (let ix = 0; ix < rSeg; ix++) {
        const a = rA + ix
        const b = rA + ix + 1
        const c = rB + ix
        const d = rB + ix + 1
        capIndices.push(a, b, c)
        capIndices.push(b, d, c)
      }
    }

    capGeometry = new BufferGeometry()
    capGeometry.setAttribute('position', new BufferAttribute(capPos, 3))
    capGeometry.setAttribute('uv', new BufferAttribute(capUv, 2))
    capGeometry.setAttribute('color', new BufferAttribute(capCol, 3))
    capGeometry.setIndex(capIndices)
    weldSeamlessNormals(capGeometry)
    capGeometry.computeBoundingBox()
    capGeometry.computeBoundingSphere()
  }

  return {
    barkGeometry,
    capGeometry,
    rootAngles,
    topCenter: new Vector3(leanX, height, leanZ),
    topRadius,
    bottomSpreadRadius: maxBottomSpread,
    sampleCenter,
    sampleRadius,
  }
}

// ============================================================================
// Primitive 3: buildClayTube (Watertight Tapered Clay Branches & Sprig Stems)
// ============================================================================

export interface ClayTubeOptions {
  /** Control polyline points along the tube spine (at least 2 points) */
  points: readonly Vector3[]
  /** Starting radius (default 0.12) */
  startRadius?: number
  /** Ending radius (default 0.06) */
  endRadius?: number
  /** Longitudinal segments (default 14) */
  tubularSegments?: number
  /** Circumferential segments (default 14) */
  radialSegments?: number
  /** Add smooth rounded clay hemisphere caps on both ends (default true) */
  roundedCaps?: boolean
  /** Base/root color hex (default CLAY_PALETTE.bark) */
  startColor?: string
  /** Tip color hex (default CLAY_PALETTE.bark) */
  endColor?: string
  /** Shadow color for underside/junction AO (default CLAY_PALETTE.barkGroove) */
  shadeColor?: string
  /** Ambient occlusion shading intensity [0..1] (default 0.55) */
  aoStrength?: number
}

function samplePolyline(points: readonly Vector3[], t: number, out: Vector3): Vector3 {
  if (points.length === 1) return out.copy(points[0])
  const u = clamp01(t) * (points.length - 1)
  const i1 = Math.min(points.length - 2, Math.floor(u))
  const f = u - i1
  const p0 = points[Math.max(0, i1 - 1)]
  const p1 = points[i1]
  const p2 = points[i1 + 1]
  const p3 = points[Math.min(points.length - 1, i1 + 2)]

  // Catmull-Rom spline interpolation for buttery smooth curved branches & stems
  const f2 = f * f
  const f3 = f2 * f
  out.set(
    0.5 * ((2 * p1.x) + (-p0.x + p2.x) * f + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * f2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * f3),
    0.5 * ((2 * p1.y) + (-p0.y + p2.y) * f + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * f2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * f3),
    0.5 * ((2 * p1.z) + (-p0.z + p2.z) * f + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * f2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * f3),
  )
  return out
}

/**
 * Builds a watertight, smoothly tapered soft-clay tube along a Catmull-Rom curve
 * with rounded hemispherical end-caps (ideal for oak Y-branches, leafy sprig stems,
 * and fallen twigs).
 */
export function buildClayTube(opts: ClayTubeOptions): BufferGeometry {
  const pts = opts.points.length >= 2 ? opts.points : [new Vector3(0, 0, 0), new Vector3(0, 0.5, 0)]
  const startRadius = Math.max(0.005, opts.startRadius ?? 0.12)
  const endRadius = Math.max(0.004, opts.endRadius ?? 0.06)
  const tSeg = clamp(Math.round(opts.tubularSegments ?? 12), 4, 48)
  const rSeg = clamp(Math.round(opts.radialSegments ?? 12), 6, 32)
  const roundedCaps = opts.roundedCaps ?? true
  const startColor = opts.startColor ?? CLAY_PALETTE.bark
  const endColor = opts.endColor ?? startColor
  const shadeColor = opts.shadeColor ?? CLAY_PALETTE.barkGroove
  const aoStrength = clamp01(opts.aoStrength ?? 0.55)

  // Sample spine centers, tangents, and rotation-minimizing parallel transport frames
  const spineCenters: Vector3[] = []
  const spineTangents: Vector3[] = []
  const spineB: Vector3[] = []
  const spineN: Vector3[] = []
  const spineRadii: number[] = []
  const spineT: number[] = []

  const tmpA = new Vector3()
  const tmpB = new Vector3()

  for (let i = 0; i <= tSeg; i++) {
    const t = i / tSeg
    const c = samplePolyline(pts, t, new Vector3())
    const tPrev = Math.max(0, t - 0.01)
    const tNext = Math.min(1, t + 0.01)
    samplePolyline(pts, tPrev, tmpA)
    samplePolyline(pts, tNext, tmpB)
    const tan = tmpB.clone().sub(tmpA)
    if (tan.lengthSq() < 1e-10) tan.set(0, 1, 0)
    else tan.normalize()

    spineCenters.push(c)
    spineTangents.push(tan)
    spineRadii.push(lerp(startRadius, endRadius, t))
    spineT.push(t)
  }

  // Initial orthogonal frame (B, N, T) right-handed: B x N = T
  const refAxis = Math.abs(spineTangents[0].y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
  let curB = new Vector3().crossVectors(refAxis, spineTangents[0]).normalize()
  let curN = new Vector3().crossVectors(spineTangents[0], curB).normalize()
  spineB.push(curB.clone())
  spineN.push(curN.clone())

  for (let i = 1; i <= tSeg; i++) {
    const prevT = spineTangents[i - 1]
    const nextT = spineTangents[i]
    const axis = new Vector3().crossVectors(prevT, nextT)
    const axisLen = axis.length()
    if (axisLen > 1e-6) {
      axis.divideScalar(axisLen)
      const angle = Math.acos(clamp(prevT.dot(nextT), -1, 1))
      curB = curB.clone().applyAxisAngle(axis, angle).normalize()
    }
    curN = new Vector3().crossVectors(nextT, curB).normalize()
    curB = new Vector3().crossVectors(curN, nextT).normalize()
    spineB.push(curB.clone())
    spineN.push(curN.clone())
  }

  // Expand rings with rounded hemispherical caps at start & end
  interface TubeRing {
    center: Vector3
    B: Vector3
    N: Vector3
    radius: number
    t: number
  }
  const rings: TubeRing[] = []
  const capSteps = roundedCaps ? 3 : 1

  // Start cap (from pole at -startRadius along -T0 up to ring 0)
  for (let k = capSteps; k >= 1; k--) {
    const a = (k / capSteps) * (Math.PI * 0.5)
    const c = spineCenters[0].clone().addScaledVector(spineTangents[0], -Math.sin(a) * startRadius * 0.85)
    rings.push({
      center: c,
      B: spineB[0],
      N: spineN[0],
      radius: k === capSteps ? 0 : Math.cos(a) * startRadius,
      t: 0,
    })
  }
  // Main tube rings
  for (let i = 0; i <= tSeg; i++) {
    rings.push({
      center: spineCenters[i],
      B: spineB[i],
      N: spineN[i],
      radius: spineRadii[i],
      t: spineT[i],
    })
  }
  // End cap (from ring tSeg to pole at +endRadius along +Tn)
  for (let k = 1; k <= capSteps; k++) {
    const a = (k / capSteps) * (Math.PI * 0.5)
    const c = spineCenters[tSeg].clone().addScaledVector(spineTangents[tSeg], Math.sin(a) * endRadius * 0.85)
    rings.push({
      center: c,
      B: spineB[tSeg],
      N: spineN[tSeg],
      radius: k === capSteps ? 0 : Math.cos(a) * endRadius,
      t: 1,
    })
  }

  const cols = rSeg + 1
  const rowCount = rings.length
  const vertCount = rowCount * cols
  const positions = new Float32Array(vertCount * 3)
  const uvs = new Float32Array(vertCount * 2)
  const colors = new Float32Array(vertCount * 3)

  for (let it = 0; it < rowCount; it++) {
    const rg = rings[it]
    for (let ip = 0; ip < cols; ip++) {
      const u = ip / rSeg
      const phi = ip === rSeg ? 0 : u * Math.PI * 2
      const cosP = Math.cos(phi)
      const sinP = Math.sin(phi)

      const ox = (rg.B.x * cosP + rg.N.x * sinP) * rg.radius
      const oy = (rg.B.y * cosP + rg.N.y * sinP) * rg.radius
      const oz = (rg.B.z * cosP + rg.N.z * sinP) * rg.radius

      const idx = it * cols + ip
      positions[idx * 3] = rg.center.x + ox
      positions[idx * 3 + 1] = rg.center.y + oy
      positions[idx * 3 + 2] = rg.center.z + oz

      uvs[idx * 2] = u
      uvs[idx * 2 + 1] = rg.t * 2

      // Soft underside & junction shading
      const dirY = rg.radius > 1e-5 ? oy / rg.radius : 0
      const upFactor = clamp01(dirY * 0.5 + 0.5)
      const junctionAo = (smoothstep(0.22, 0.0, rg.t) * 0.28 + smoothstep(0.82, 1.0, rg.t) * 0.25) * aoStrength
      const [br, bg, bb] = mixSrgbToLinear(startColor, endColor, rg.t)
      const [sr, sg, sb] = hexToLinearRgb(shadeColor)
      const shadeMix = clamp01(((1 - upFactor) * 0.36 + junctionAo) * aoStrength)
      colors[idx * 3] = clamp01(lerp(br, sr, shadeMix))
      colors[idx * 3 + 1] = clamp01(lerp(bg, sg, shadeMix))
      colors[idx * 3 + 2] = clamp01(lerp(bb, sb, shadeMix))
    }
  }

  const indices: number[] = []
  for (let it = 0; it < rowCount - 1; it++) {
    const startPole = it === 0
    const endPole = it === rowCount - 2
    for (let ip = 0; ip < rSeg; ip++) {
      const a = it * cols + ip
      const b = it * cols + ip + 1
      const c = (it + 1) * cols + ip
      const d = (it + 1) * cols + ip + 1

      if (!startPole) indices.push(a, b, c)
      if (!endPole) indices.push(b, d, c)
    }
  }

  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(positions, 3))
  geo.setAttribute('uv', new BufferAttribute(uvs, 2))
  geo.setAttribute('color', new BufferAttribute(colors, 3))
  geo.setIndex(indices)
  weldSeamlessNormals(geo)
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}

// ============================================================================
// Primitive 4: buildInflated3DLeaf (True Solid 3D Convex-Cushion Blades & Leaves)
// ============================================================================

export interface Inflated3DLeafOptions {
  /** Leaf/blade length along curved spine (default 0.52) */
  length?: number
  /** Maximum width across belly (default 0.14) */
  width?: number
  /** Real 3D cushion thickness as fraction of width [0.2..0.95] (default 0.56) */
  thickness?: number
  /** Silhouette profile: 'blade' (grass), 'teardrop' (sprig leaf), or 'oval' (default 'blade') */
  shape?: 'blade' | 'teardrop' | 'oval'
  /** Graceful longitudinal arch curving toward +Z in radians (default 0.42) */
  arch?: number
  /** Optional gentle axial twist in radians (default 0) */
  twist?: number
  /** Subtle tactile center midrib ridge/crease strength [0..1] (default 0.28) */
  midribStrength?: number
  /** Spine subdivision count (default 12) */
  lengthSegments?: number
  /** Cross-section circumferential segments (default 10) */
  radialSegments?: number
  /** Deep root/base green hex (default CLAY_PALETTE.foliageDeep) */
  baseColor?: string
  /** Rich midtone green hex (default CLAY_PALETTE.foliageMid) */
  midColor?: string
  /** Sunlit tip green hex (default CLAY_PALETTE.foliageTop) */
  tipColor?: string
  /** Base contact & underside AO strength [0..1] (default 0.65) */
  aoStrength?: number
}

/**
 * Builds a closed, watertight, solid 3D convex-cushion clay leaf or grass blade
 * (ZERO flat 0-thickness alpha cards!) with real volumetric thickness, subtle
 * midrib ridge, curved spine, blunt rounded tip, seamless welded normals, and
 * lush base-to-tip vertex color shading. Base starts at (0, 0, 0), grows up +Y
 * and arches gracefully toward +Z.
 */
export function buildInflated3DLeaf(opts: Inflated3DLeafOptions = {}): BufferGeometry {
  const length = Math.max(0.03, opts.length ?? 0.52)
  const width = Math.max(0.015, opts.width ?? 0.14)
  const thicknessRatio = clamp(opts.thickness ?? 0.56, 0.2, 0.95)
  const shape = opts.shape ?? 'blade'
  const arch = clamp(opts.arch ?? 0.42, -1.4, 1.8)
  const twist = clamp(opts.twist ?? 0, -1.5, 1.5)
  const midribStrength = clamp01(opts.midribStrength ?? 0.28)
  const lSeg = clamp(Math.round(opts.lengthSegments ?? 12), 6, 28)
  const rSeg = clamp(Math.round(opts.radialSegments ?? 10), 6, 24)
  const baseColor = opts.baseColor ?? CLAY_PALETTE.foliageDeep
  const midColor = opts.midColor ?? CLAY_PALETTE.foliageMid
  const tipColor = opts.tipColor ?? CLAY_PALETTE.foliageTop
  const aoStrength = clamp01(opts.aoStrength ?? 0.65)

  const halfW = width * 0.5
  const halfT = halfW * thicknessRatio

  // Width & thickness profile evaluators along t in [0..1]
  // Exact 0 at t=0 and t=1, with smooth rounded square-root tip cap so tips are plump & never razor-sharp!
  const evalProfile = (t: number): { wMul: number; tMul: number } => {
    if (t <= 0 || t >= 1) return { wMul: 0, tMul: 0 }
    // Smooth rounded end envelope (quarter-ellipse at base & plump rounded tip)
    const tipRound = Math.sqrt(clamp01(1 - Math.pow(clamp01((t - 0.72) / 0.28), 2)))
    if (shape === 'teardrop') {
      const baseRound = Math.pow(Math.sin(Math.min(1, t / 0.48) * Math.PI * 0.5), 0.72)
      const belly = Math.sin(Math.pow(t, 0.78) * Math.PI)
      const wMul = Math.max(0, belly * 0.85 + baseRound * tipRound * 0.22)
      const tMul = Math.sin(t * Math.PI) * 0.72 + Math.sqrt(Math.max(0, 4 * t * (1 - t))) * 0.34
      return { wMul, tMul }
    }
    if (shape === 'oval') {
      const s = Math.sqrt(Math.max(0, 4 * t * (1 - t)))
      return { wMul: Math.pow(s, 0.82), tMul: Math.pow(s, 0.75) }
    }
    // 'blade': chunky grass blade — substantial lower stalk tapering smoothly to a plump rounded tip
    const baseCap = Math.sqrt(clamp01(t / 0.08))
    const taper = lerp(1.0, 0.24, Math.pow(t, 1.15))
    const wMul = baseCap * taper * tipRound
    const tMul = baseCap * lerp(1.0, 0.42, Math.pow(t, 1.05)) * tipRound
    return { wMul, tMul }
  }

  // Spine curve (arc in YZ plane starting at origin along +Y, curving toward +Z)
  const spinePts: Vector3[] = []
  const spineTans: Vector3[] = []
  const dt = 1 / lSeg
  let curY = 0
  let curZ = 0
  for (let i = 0; i <= lSeg; i++) {
    const t = i / lSeg
    const pitch = arch * Math.pow(t, 1.35)
    const tanY = Math.cos(pitch)
    const tanZ = Math.sin(pitch)
    spinePts.push(new Vector3(0, curY, curZ))
    spineTans.push(new Vector3(0, tanY, tanZ).normalize())
    if (i < lSeg) {
      const nextPitch = arch * Math.pow((i + 0.5) * dt, 1.35)
      curY += Math.cos(nextPitch) * length * dt
      curZ += Math.sin(nextPitch) * length * dt
    }
  }

  const cols = rSeg + 1
  const rows = lSeg + 1
  const vertCount = rows * cols
  const positions = new Float32Array(vertCount * 3)
  const uvs = new Float32Array(vertCount * 2)
  const colors = new Float32Array(vertCount * 3)

  for (let it = 0; it < rows; it++) {
    const t = it / lSeg
    const center = spinePts[it]
    const T = spineTans[it]

    // Right-handed frame (B, N, T) with optional axial twist
    const tw = twist * t
    const B = new Vector3(Math.cos(tw), -T.z * Math.sin(tw), T.y * Math.sin(tw)).normalize()
    const N = new Vector3().crossVectors(T, B).normalize() // faces upward/back of arched leaf

    const { wMul, tMul } = evalProfile(t)
    const rx = halfW * wMul
    const rz = halfT * tMul

    for (let ip = 0; ip < cols; ip++) {
      const u = ip / rSeg
      const phi = ip === rSeg ? 0 : u * Math.PI * 2
      const cosP = Math.cos(phi)
      const sinP = Math.sin(phi)

      // Cushion cross-section with soft convex belly + subtle sculpted midrib ridge on dorsal side
      const edgeSoft = Math.abs(cosP)
      const midribBell = Math.pow(Math.max(0, 1 - edgeSoft), 2.4)
      // Gentle upper groove + plump lower keel ridge (signature stylized clay leaf!)
      const midribOffset =
        sinP > 0
          ? -midribStrength * 0.22 * midribBell * rz
          : -midribStrength * 0.26 * midribBell * rz

      const localX = cosP * rx
      const localN = sinP * rz + midribOffset

      const idx = it * cols + ip
      positions[idx * 3] = center.x + B.x * localX + N.x * localN
      positions[idx * 3 + 1] = center.y + B.y * localX + N.y * localN
      positions[idx * 3 + 2] = center.z + B.z * localX + N.z * localN

      uvs[idx * 2] = u
      uvs[idx * 2 + 1] = t

      // Vibrant sunlit tip -> mid green -> grounded deep root shading
      const topSide = clamp01(sinP * 0.5 + 0.5)
      const baseAo = smoothstep(0.32, 0.0, t) * 0.55 * aoStrength
      const rampT = clamp01(lerp(0.16, 0.96, Math.pow(t, 0.85)) + (topSide - 0.5) * 0.16 - baseAo * 0.45)
      const [lr, lg, lb] = evalThreeStopClayColor(baseColor, midColor, tipColor, rampT)
      const mul = 1 - baseAo * 0.34
      colors[idx * 3] = clamp01(lr * mul)
      colors[idx * 3 + 1] = clamp01(lg * mul)
      colors[idx * 3 + 2] = clamp01(lb * mul)
    }
  }

  const indices: number[] = []
  for (let it = 0; it < lSeg; it++) {
    const startPole = it === 0
    const endPole = it === lSeg - 1
    for (let ip = 0; ip < rSeg; ip++) {
      const a = it * cols + ip
      const b = it * cols + ip + 1
      const c = (it + 1) * cols + ip
      const d = (it + 1) * cols + ip + 1

      if (!startPole) indices.push(a, b, c)
      if (!endPole) indices.push(b, d, c)
    }
  }

  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(positions, 3))
  geo.setAttribute('uv', new BufferAttribute(uvs, 2))
  geo.setAttribute('color', new BufferAttribute(colors, 3))
  geo.setIndex(indices)
  weldSeamlessNormals(geo)
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}

// ============================================================================
// Primitive 5: buildClay3DFlower (Crisp Sculpted 3D 5-Petal Blossom + Core Button)
// ============================================================================

export interface Clay3DFlowerOptions {
  /** Overall outer flower radius (default 0.12) */
  radius?: number
  /** Number of plump rounded 3D petals (4..7, default 5) */
  petalCount?: number
  /** Plump petal cushion thickness ratio (0.28..0.75, default 0.46) */
  petalThickness?: number
  /** Gentle upward cup tilt of petals in radians (default 0.18) */
  petalCup?: number
  /** Golden center button radius as a fraction of flower radius (default 0.34) */
  coreRadiusRatio?: number
  /** Center button dome height as a fraction of flower radius (default 0.25) */
  coreHeightRatio?: number
  /** Petal top color hex (default CLAY_PALETTE.flowerWhite '#f7f5ee') */
  petalColor?: string
  /** Petal crease/underside warm cream shade hex (default '#d6d1c4') */
  petalShadeColor?: string
  /** Center button sunlit gold hex (default CLAY_PALETTE.flowerCore '#f2c230') */
  coreColor?: string
  /** Center button warm ochre rim hex (default '#c98e16') */
  coreShadeColor?: string
  /** Deterministic seed for subtle hand-made petal charm (default 1) */
  seed?: number
  /** Subdivision smoothness for petals & core (6..16, default 8) */
  segments?: number
}

/**
 * Builds a crisp, plump, watertight 3D sculpted clay blossom (5 rounded pillowy
 * petals + protruding domed golden center button) oriented along local +Y
 * so orienting +Y along any bush surface normal seats the flower cleanly.
 */
export function buildClay3DFlower(opts: Clay3DFlowerOptions = {}): BufferGeometry {
  const radius = Math.max(0.02, opts.radius ?? 0.12)
  const petalCount = clamp(Math.round(opts.petalCount ?? 5), 4, 7)
  const petalThickness = clamp(opts.petalThickness ?? 0.46, 0.25, 0.75)
  const petalCup = clamp(opts.petalCup ?? 0.18, -0.2, 0.65)
  const coreRadius = radius * clamp(opts.coreRadiusRatio ?? 0.34, 0.2, 0.52)
  const coreHeight = radius * clamp(opts.coreHeightRatio ?? 0.26, 0.14, 0.45)
  const petalColor = opts.petalColor ?? CLAY_PALETTE.flowerWhite
  const petalShadeColor = opts.petalShadeColor ?? '#d5d0c3'
  const coreColor = opts.coreColor ?? CLAY_PALETTE.flowerCore
  const coreShadeColor = opts.coreShadeColor ?? '#c88c16'
  const seed = opts.seed ?? 1
  const seg = clamp(Math.round(opts.segments ?? 8), 6, 16)
  const hSeg = Math.max(6, Math.round(seg * 0.75))

  const rand = mulberry32(seed * 3571 + 13)
  const parts: BufferGeometry[] = []

  // Petal dimensions tuned so 5 petals kiss cleanly around the center like clay buttons
  const petalCenterDist = radius * 0.56
  const petalHalfLen = radius * 0.48
  const petalHalfWid = radius * Math.min(0.46, (Math.PI / petalCount) * 0.68)
  const petalHalfThick = petalHalfWid * petalThickness

  const [pTopR, pTopG, pTopB] = hexToLinearRgb(petalColor)
  const [pShR, pShG, pShB] = hexToLinearRgb(petalShadeColor)

  for (let i = 0; i < petalCount; i++) {
    const ang = (i / petalCount) * Math.PI * 2 + (rand() - 0.5) * 0.08
    const lenJit = lerp(0.95, 1.05, rand())
    const widJit = lerp(0.95, 1.05, rand())
    const cup = petalCup + (rand() - 0.5) * 0.05

    const petal = buildClayPuff({
      radius: petalHalfLen,
      scale: [lenJit, petalHalfThick / petalHalfLen, (petalHalfWid * widJit) / petalHalfLen],
      widthSegments: seg,
      heightSegments: hSeg,
      seed: seed + i * 19,
      warpAmplitude: 0.025,
      colorHex: petalColor,
    })

    // Shade inner crevice near flower core + underside subtly for crisp sculptural separation
    const pPos = petal.getAttribute('position') as BufferAttribute
    const pNorm = petal.getAttribute('normal') as BufferAttribute
    const pCol = petal.getAttribute('color') as BufferAttribute

    const cosA = Math.cos(ang)
    const sinA = Math.sin(ang)
    const cosC = Math.cos(cup)
    const sinC = Math.sin(cup)

    for (let v = 0; v < pPos.count; v++) {
      const lx = pPos.getX(v)
      const ly = pPos.getY(v)
      const lz = pPos.getZ(v)

      // Taper slightly narrower toward inner center base (rounded heart/teardrop clay petal)
      const radialFrac = clamp01((lx / Math.max(1e-4, petalHalfLen * lenJit)) * 0.5 + 0.5)
      const pinch = lerp(0.76, 1.08, smoothstep(0.0, 0.72, radialFrac))
      const sx = lx + petalCenterDist
      const sy = ly
      const sz = lz * pinch

      // Apply slight upward cup tilt around radial tangent
      const tx = sx * cosC - sy * sinC
      const ty = sx * sinC + sy * cosC + petalHalfThick * 0.45

      // Rotate around +Y to petal slot angle
      const wx = tx * cosA - sz * sinA
      const wz = tx * sinA + sz * cosA
      pPos.setXYZ(v, wx, ty, wz)

      const lny = pNorm.getY(v)
      const innerCrevice = smoothstep(0.45, 0.0, radialFrac) * 0.52
      const underShade = clamp01(0.5 - lny * 0.5) * 0.35
      const sMix = clamp01(innerCrevice + underShade)
      pCol.setXYZ(
        v,
        lerp(pTopR, pShR, sMix),
        lerp(pTopG, pShG, sMix),
        lerp(pTopB, pShB, sMix),
      )
    }

    weldSeamlessNormals(petal)
    parts.push(petal)
  }

  // Plump domed golden center button nestled cleanly on top of petal bases
  const core = buildClayPuff({
    radius: coreRadius,
    scale: [1, coreHeight / coreRadius, 1],
    center: [0, petalHalfThick * 0.82 + coreHeight * 0.32, 0],
    widthSegments: seg + 2,
    heightSegments: hSeg,
    seed: seed + 701,
    warpAmplitude: 0.02,
    colorHex: coreColor,
  })

  const cNorm = core.getAttribute('normal') as BufferAttribute
  const cCol = core.getAttribute('color') as BufferAttribute
  const [cTopR, cTopG, cTopB] = hexToLinearRgb(coreColor)
  const [cShR, cShG, cShB] = hexToLinearRgb(coreShadeColor)
  for (let v = 0; v < cNorm.count; v++) {
    const up = clamp01(cNorm.getY(v) * 0.5 + 0.5)
    const rimShade = clamp01(1 - smoothstep(0.28, 0.92, up)) * 0.65
    cCol.setXYZ(
      v,
      lerp(cTopR, cShR, rimShade),
      lerp(cTopG, cShG, rimShade),
      lerp(cTopB, cShB, rimShade),
    )
  }
  parts.push(core)

  const merged = mergeClayGeometries(parts)
  for (const p of parts) p.dispose()
  return merged
}

// ============================================================================
// Primitive 6: buildBranchCollarTube (Botanical Curved Branch + Crotch Collar)
// ============================================================================

export interface BranchCollarTubeOptions {
  /** Control polyline points along the branch spine (start at parent attachment -> terminal) */
  points: readonly Vector3[]
  /** Nominal radius right past the flared collar (default 0.12) */
  startRadius?: number
  /** Terminal tip radius (default 0.048) */
  endRadius?: number
  /** Extra radial flare multiplier at the root/crotch collar [0..0.9] (default 0.42) */
  collarFlare?: number
  /** Normalized length along branch over which the crotch collar tapers into the limb [0.08..0.45] (default 0.24) */
  collarLength?: number
  /** Embed extension inward along -tangent (in multiples of startRadius) so collar seats inside parent (default 0.55) */
  embedDepth?: number
  /** Subtle organic hand-carved bark flute undulation along limb [0..1] (default 0.22) */
  fluteDepth?: number
  /** Longitudinal segments (default 14) */
  tubularSegments?: number
  /** Circumferential segments (default 14) */
  radialSegments?: number
  /** Add smooth rounded clay hemisphere end-caps (default true) */
  roundedCaps?: boolean
  /** Base bark color hex (default CLAY_PALETTE.bark) */
  startColor?: string
  /** Tip bark color hex (default CLAY_PALETTE.bark) */
  endColor?: string
  /** Dark groove / underside shade color hex (default CLAY_PALETTE.barkGroove) */
  shadeColor?: string
  /** Overall AO & underside shading intensity [0..1] (default 0.65) */
  aoStrength?: number
  /** Extra soft darkening right inside the crotch collar junction [0..1] (default 0.34) */
  collarAo?: number
  /** Extra soft darkening at tip where branch enters foliage pad [0..1] (default 0.40) */
  tipAo?: number
  /** Deterministic seed for subtle organic bark waviness (default 1) */
  seed?: number
}

/**
 * Builds a watertight, smoothly tapered Catmull-Rom clay tree branch with a plump
 * flared organic crotch collar (including subtle elliptical vertical crotch web and
 * parent embed extension) so primary scaffold boughs and secondary sub-branches seat
 * seamlessly into their parent trunk or limb with zero harsh pinch creases.
 */
export function buildBranchCollarTube(opts: BranchCollarTubeOptions): BufferGeometry {
  const rawPts =
    opts.points.length >= 2
      ? opts.points
      : [new Vector3(0, 0, 0), new Vector3(0.4, 0.5, 0)]

  const startRadius = Math.max(0.005, opts.startRadius ?? 0.12)
  const endRadius = Math.max(0.004, opts.endRadius ?? 0.048)
  const collarFlare = clamp(opts.collarFlare ?? 0.42, 0, 0.9)
  const collarLength = clamp(opts.collarLength ?? 0.24, 0.08, 0.45)
  const embedDepth = clamp(opts.embedDepth ?? 0.55, 0, 1.5)
  const fluteDepth = clamp01(opts.fluteDepth ?? 0.22)
  const tSeg = clamp(Math.round(opts.tubularSegments ?? 14), 6, 48)
  const rSeg = clamp(Math.round(opts.radialSegments ?? 14), 8, 32)
  const roundedCaps = opts.roundedCaps ?? true
  const startColor = opts.startColor ?? CLAY_PALETTE.bark
  const endColor = opts.endColor ?? startColor
  const shadeColor = opts.shadeColor ?? CLAY_PALETTE.barkGroove
  const aoStrength = clamp01(opts.aoStrength ?? 0.65)
  const collarAo = clamp01(opts.collarAo ?? 0.34)
  const tipAo = clamp01(opts.tipAo ?? 0.40)
  const seed = opts.seed ?? 1

  const rand = mulberry32(seed * 6133 + 47)
  const flutePhase = rand() * Math.PI * 2
  const fluteFreq = 5 + Math.floor(rand() * 3)

  // Prepend a clean inward embed anchor along -startTangent so the flared collar
  // seats organically inside the parent trunk or bough with zero gap
  const startTan = rawPts[1].clone().sub(rawPts[0])
  if (startTan.lengthSq() < 1e-10) startTan.set(0, 1, 0)
  else startTan.normalize()

  const pts: Vector3[] =
    embedDepth > 1e-4
      ? [rawPts[0].clone().addScaledVector(startTan, -startRadius * embedDepth), ...rawPts]
      : [...rawPts]

  const spineCenters: Vector3[] = []
  const spineTangents: Vector3[] = []
  const spineB: Vector3[] = []
  const spineN: Vector3[] = []
  const spineT: number[] = []

  const tmpA = new Vector3()
  const tmpB = new Vector3()

  for (let i = 0; i <= tSeg; i++) {
    const t = i / tSeg
    const c = samplePolyline(pts, t, new Vector3())
    const tPrev = Math.max(0, t - 0.01)
    const tNext = Math.min(1, t + 0.01)
    samplePolyline(pts, tPrev, tmpA)
    samplePolyline(pts, tNext, tmpB)
    const tan = tmpB.clone().sub(tmpA)
    if (tan.lengthSq() < 1e-10) tan.copy(startTan)
    else tan.normalize()

    spineCenters.push(c)
    spineTangents.push(tan)
    spineT.push(t)
  }

  // Rotation-minimizing parallel transport frame (B, N, T), right-handed: B x N = T
  const refAxis = Math.abs(spineTangents[0].y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
  let curB = new Vector3().crossVectors(refAxis, spineTangents[0]).normalize()
  let curN = new Vector3().crossVectors(spineTangents[0], curB).normalize()
  spineB.push(curB.clone())
  spineN.push(curN.clone())

  for (let i = 1; i <= tSeg; i++) {
    const prevT = spineTangents[i - 1]
    const nextT = spineTangents[i]
    const axis = new Vector3().crossVectors(prevT, nextT)
    const axisLen = axis.length()
    if (axisLen > 1e-6) {
      axis.divideScalar(axisLen)
      const angle = Math.acos(clamp(prevT.dot(nextT), -1, 1))
      curB = curB.clone().applyAxisAngle(axis, angle).normalize()
    }
    curN = new Vector3().crossVectors(nextT, curB).normalize()
    curB = new Vector3().crossVectors(curN, nextT).normalize()
    spineB.push(curB.clone())
    spineN.push(curN.clone())
  }

  // Smooth C2 collar flare + botanical power taper
  const evalBaseRadius = (t: number): { rad: number; collarBoost: number } => {
    const tapered = lerp(startRadius, endRadius, Math.pow(t, 0.88))
    const collarEnv = t < collarLength ? Math.pow(1 - t / collarLength, 2.2) : 0
    const collarBoost = collarFlare * collarEnv
    return { rad: Math.max(0.003, tapered * (1 + collarBoost)), collarBoost }
  }

  interface CollarRing {
    center: Vector3
    B: Vector3
    N: Vector3
    radius: number
    collarBoost: number
    t: number
    isPole: boolean
  }
  const rings: CollarRing[] = []
  const capSteps = roundedCaps ? 3 : 1
  const rStart = evalBaseRadius(0)
  const rEnd = evalBaseRadius(1)

  for (let k = capSteps; k >= 1; k--) {
    const a = (k / capSteps) * (Math.PI * 0.5)
    const c = spineCenters[0].clone().addScaledVector(spineTangents[0], -Math.sin(a) * rStart.rad * 0.72)
    rings.push({
      center: c,
      B: spineB[0],
      N: spineN[0],
      radius: k === capSteps ? 0 : Math.cos(a) * rStart.rad,
      collarBoost: rStart.collarBoost,
      t: 0,
      isPole: k === capSteps,
    })
  }
  for (let i = 0; i <= tSeg; i++) {
    const ev = evalBaseRadius(spineT[i])
    rings.push({
      center: spineCenters[i],
      B: spineB[i],
      N: spineN[i],
      radius: ev.rad,
      collarBoost: ev.collarBoost,
      t: spineT[i],
      isPole: false,
    })
  }
  for (let k = 1; k <= capSteps; k++) {
    const a = (k / capSteps) * (Math.PI * 0.5)
    const c = spineCenters[tSeg].clone().addScaledVector(spineTangents[tSeg], Math.sin(a) * rEnd.rad * 0.82)
    rings.push({
      center: c,
      B: spineB[tSeg],
      N: spineN[tSeg],
      radius: k === capSteps ? 0 : Math.cos(a) * rEnd.rad,
      collarBoost: 0,
      t: 1,
      isPole: k === capSteps,
    })
  }

  // Warm slightly lifted top-bark highlight hex derived from startColor
  const [br0, bg0, bb0] = hexToSrgbRgb01(startColor)
  const barkHiHex = `#${[
    Math.round(clamp01(br0 * 1.12 + 0.025) * 255),
    Math.round(clamp01(bg0 * 1.10 + 0.02) * 255),
    Math.round(clamp01(bb0 * 1.07 + 0.015) * 255),
  ]
    .map(v => v.toString(16).padStart(2, '0'))
    .join('')}`

  const cols = rSeg + 1
  const rowCount = rings.length
  const vertCount = rowCount * cols
  const positions = new Float32Array(vertCount * 3)
  const uvs = new Float32Array(vertCount * 2)
  const colors = new Float32Array(vertCount * 3)

  for (let it = 0; it < rowCount; it++) {
    const rg = rings[it]
    for (let ip = 0; ip < cols; ip++) {
      const u = ip / rSeg
      const phi = ip === rSeg ? 0 : u * Math.PI * 2
      const cosP = Math.cos(phi)
      const sinP = Math.sin(phi)

      // Unit radial direction in world space
      const rdx = rg.B.x * cosP + rg.N.x * sinP
      const rdy = rg.B.y * cosP + rg.N.y * sinP
      const rdz = rg.B.z * cosP + rg.N.z * sinP

      // Botanical crotch web: flares slightly more along vertical axis (±Y) at the fork
      const vertWeb = 1 + rg.collarBoost * 0.22 * (rdy * rdy)

      // Subtle sculpted bark flute matching buildFlutedRootTrunk
      const fluteWave = Math.sin(phi * fluteFreq + flutePhase + rg.t * 1.6) * 0.5 + 0.5
      const grooveMask = Math.pow(1 - fluteWave, 1.5)
      const fluteMul = rg.isPole ? 1 : 1 - grooveMask * fluteDepth * 0.065 * smoothstep(0.0, 0.2, rg.t) * smoothstep(1.0, 0.85, rg.t)

      const finalRad = rg.radius * vertWeb * fluteMul
      const idx = it * cols + ip
      positions[idx * 3] = rg.center.x + rdx * finalRad
      positions[idx * 3 + 1] = rg.center.y + rdy * finalRad
      positions[idx * 3 + 2] = rg.center.z + rdz * finalRad

      uvs[idx * 2] = u
      uvs[idx * 2 + 1] = rg.t * 2.5

      // Lush chestnut shading: sunlit top edge, warm midtone, groove & crotch/canopy AO
      const upFactor = clamp01(rdy * 0.5 + 0.5)
      const baseAo = smoothstep(collarLength * 1.15, 0.0, rg.t) * collarAo
      const endAo = smoothstep(0.76, 1.0, rg.t) * tipAo
      const underAo = (1 - upFactor) * 0.34
      const fluteAo = grooveMask * fluteDepth * 0.30
      const totalShadow = clamp01((baseAo + endAo + underAo + fluteAo) * aoStrength)

      const midHex = rg.t < 0.5 ? startColor : endColor
      const rampT = clamp01((0.46 + upFactor * 0.44) * (1 - totalShadow * 0.78))
      const [lr, lg, lb] = evalThreeStopClayColor(shadeColor, midHex, barkHiHex, rampT)
      const mul = 1 - totalShadow * 0.30
      colors[idx * 3] = clamp01(lr * mul)
      colors[idx * 3 + 1] = clamp01(lg * mul)
      colors[idx * 3 + 2] = clamp01(lb * mul)
    }
  }

  const indices: number[] = []
  for (let it = 0; it < rowCount - 1; it++) {
    const startPole = it === 0
    const endPole = it === rowCount - 2
    for (let ip = 0; ip < rSeg; ip++) {
      const a = it * cols + ip
      const b = it * cols + ip + 1
      const c = (it + 1) * cols + ip
      const d = (it + 1) * cols + ip + 1

      if (!startPole) indices.push(a, b, c)
      if (!endPole) indices.push(b, d, c)
    }
  }

  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(positions, 3))
  geo.setAttribute('uv', new BufferAttribute(uvs, 2))
  geo.setAttribute('color', new BufferAttribute(colors, 3))
  geo.setIndex(indices)
  weldSeamlessNormals(geo)
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}

// ============================================================================
// Primitive 7: buildSculptedFoliagePad (Generalized Organically Lobed Clay Pad)
// ============================================================================

export interface SculptedFoliagePadOptions {
  /** Horizontal base radius of the foliage cushion/pad (default 0.6) */
  radius?: number
  /** Vertical flatness ratio ry / radius: 0.45 = broad flat spreading pad, 0.85 = plump crown cushion (default 0.65) */
  flatness?: number
  /** Horizontal elliptical Z/X aspect ratio (default 1.0) */
  aspectZ?: number
  /** Optional baked world/local center offset (default [0, 0, 0]) */
  center?: [number, number, number]
  /** Gentle pitch/roll tilt [tiltX, tiltZ] in radians so outer bough pads lean gracefully along their branch (default [0, 0]) */
  tilt?: [number, number]
  /** Yaw rotation around +Y in radians (default 0) */
  yaw?: number
  /** Broad organic macro-lobe count around pad equator (3..9, default 6) */
  lobeCount?: number
  /** Soft macro-scalloped silhouette lobing intensity [0..1] (default 0.62) */
  lobeSoftness?: number
  /** Soft underside flattening cradling over supporting boughs [0..0.65] (default 0.34) */
  bottomFlatten?: number
  /** Gentle low-frequency sculptural clay undulation [0..0.15] (default 0.045) */
  warpAmplitude?: number
  /** Subtle domed upper crown billow [0..0.25] (default 0.08) */
  crownLift?: number
  /** Horizontal mesh subdivision (default 28) */
  widthSegments?: number
  /** Vertical mesh subdivision (default 18) */
  heightSegments?: number
  /** Deterministic seed (default 1) */
  seed?: number
  /** Initial uniform hex color before cluster shading (default CLAY_PALETTE.foliageMid) */
  colorHex?: string
}

/**
 * Builds a cohesive, generalized hand-sculpted matte-clay foliage cushion / cloud pad
 * with broad softly-scalloped macro-lobes, gently domed sunlit crown, softly flattened
 * underside cradling over supporting branches, zero spiky facets, zero marble pimples,
 * seamless welded normals, and a soft lobe-valley mask in `userData.dimpleFactor` so
 * `bakeClayClusterShading` adds subtle painterly depth in lobe valleys.
 */
export function buildSculptedFoliagePad(opts: SculptedFoliagePadOptions = {}): BufferGeometry {
  const radius = Math.max(0.02, opts.radius ?? 0.6)
  const flatness = clamp(opts.flatness ?? 0.65, 0.35, 1.25)
  const aspectZ = clamp(opts.aspectZ ?? 1.0, 0.55, 1.65)
  const cx = opts.center?.[0] ?? 0
  const cy = opts.center?.[1] ?? 0
  const cz = opts.center?.[2] ?? 0
  const tiltX = clamp(opts.tilt?.[0] ?? 0, -0.75, 0.75)
  const tiltZ = clamp(opts.tilt?.[1] ?? 0, -0.75, 0.75)
  const yaw = opts.yaw ?? 0
  const lobeCount = clamp(Math.round(opts.lobeCount ?? 6), 3, 9)
  const lobeSoftness = clamp01(opts.lobeSoftness ?? 0.62)
  const bottomFlatten = clamp(opts.bottomFlatten ?? 0.34, 0, 0.65)
  const warpAmp = clamp(opts.warpAmplitude ?? 0.045, 0, 0.16)
  const crownLift = clamp(opts.crownLift ?? 0.08, 0, 0.25)
  const wSeg = clamp(Math.round(opts.widthSegments ?? 28), 12, 64)
  const hSeg = clamp(Math.round(opts.heightSegments ?? 18), 8, 48)
  const seed = opts.seed ?? 1
  const colorHex = opts.colorHex ?? CLAY_PALETTE.foliageMid

  const rand = mulberry32(seed * 8291 + 59)
  const ox = (rand() - 0.5) * 40
  const oy = (rand() - 0.5) * 40
  const oz = (rand() - 0.5) * 40
  const phase1 = rand() * Math.PI * 2
  const phase2 = rand() * Math.PI * 2
  const phase3 = rand() * Math.PI * 2
  const secCount = Math.max(2, lobeCount - 2)

  const cosY = Math.cos(yaw)
  const sinY = Math.sin(yaw)
  const cosTX = Math.cos(tiltX)
  const sinTX = Math.sin(tiltX)
  const cosTZ = Math.cos(tiltZ)
  const sinTZ = Math.sin(tiltZ)

  const cols = wSeg + 1
  const rows = hSeg + 1
  const vertCount = rows * cols
  const positions = new Float32Array(vertCount * 3)
  const uvs = new Float32Array(vertCount * 2)
  const colors = new Float32Array(vertCount * 3)
  const valleyFactors = new Float32Array(vertCount)
  const [cr, cg, cb] = hexToLinearRgb(colorHex)

  const lobeAmp = 0.03 + lobeSoftness * 0.115

  for (let iy = 0; iy < rows; iy++) {
    const v = iy / hSeg
    const phi = v * Math.PI
    const sinPhi = Math.sin(phi)
    const cosPhi = Math.cos(phi)

    // Smooth equatorial envelope (vanishes cleanly at poles -> zero polar pinch!)
    const eqEnv = Math.pow(sinPhi, 1.35)
    // Gentle fuller shoulder bias slightly below top crown (characteristic clay cloud silhouette!)
    const shoulder = 1 + 0.08 * Math.sin(phi) * smoothstep(0.15, 0.62, v) * smoothstep(0.95, 0.58, v)

    for (let ix = 0; ix < cols; ix++) {
      const u = ix / wSeg
      const theta = ix === wSeg ? 0 : u * Math.PI * 2
      const dx = sinPhi * Math.cos(theta)
      const dy = cosPhi
      const dz = sinPhi * Math.sin(theta)

      // Broad, pillowy macro-scalloping around perimeter (zero sharp spikes or tiny pimples!)
      const rawWave =
        Math.cos(lobeCount * theta + phase1) * 0.68 +
        Math.sin(secCount * theta + phase2) * 0.22 +
        Math.cos(2 * theta + phase3) * 0.10
      const normWave = clamp01(rawWave * 0.5 + 0.5)
      // Broad convex lobe crowns + gentle soft valleys
      const pillowCurve = 1 - Math.pow(1 - normWave, 1.65)
      const scallop = (pillowCurve - 0.55) * 2.0 * lobeAmp * eqEnv

      // Gentle low-frequency 3D sculptural clay undulation
      const macroNoise =
        warpAmp > 1e-5
          ? (fbm3(dx * 1.45 + ox, dy * 1.45 + oy, dz * 1.45 + oz, 2) - 0.5) * 2.0 * warpAmp
          : 0

      // Slight domed sunlit crown swell on upper cap
      const topBillow = dy > 0 ? crownLift * Math.pow(dy, 1.8) * (0.85 + 0.3 * normWave) : 0

      const radHoriz = radius * Math.max(0.35, shoulder + scallop + macroNoise)
      let lx = dx * radHoriz
      let lz = dz * radHoriz * aspectZ
      let ly = dy * radius * flatness * (1 + macroNoise * 0.65 + topBillow)

      // Smooth C2 underside flattening so cushion rests warmly over scaffold boughs
      if (bottomFlatten > 1e-5 && dy < 0) {
        const flatFloor = -radius * flatness * (1 - bottomFlatten)
        if (ly < flatFloor) {
          const overshoot = flatFloor - ly
          const blendSpan = radius * flatness * 0.30
          ly = flatFloor - blendSpan * (1 - Math.exp(-overshoot / Math.max(1e-4, blendSpan))) * 0.24
          const skirtOut = 1 + smoothstep(0, -0.85, dy) * bottomFlatten * 0.10
          lx *= skirtOut
          lz *= skirtOut
        }
      }

      // Apply local yaw, then pitch/roll tilt to match branch sweep
      const rx1 = lx * cosY - lz * sinY
      const rz1 = lx * sinY + lz * cosY
      const ry1 = ly

      // Tilt around X, then Z
      const ry2 = ry1 * cosTX - rz1 * sinTX
      const rz2 = ry1 * sinTX + rz1 * cosTX
      const rx2 = rx1

      const wx = rx2 * cosTZ - ry2 * sinTZ
      const wy = rx2 * sinTZ + ry2 * cosTZ
      const wz = rz2

      const idx = iy * cols + ix
      positions[idx * 3] = wx + cx
      positions[idx * 3 + 1] = wy + cy
      positions[idx * 3 + 2] = wz + cz

      uvs[idx * 2] = u * 2
      uvs[idx * 2 + 1] = v

      colors[idx * 3] = cr
      colors[idx * 3 + 1] = cg
      colors[idx * 3 + 2] = cb

      // Soft valley mask for bakeClayClusterShading subtle crease shading between broad lobes
      valleyFactors[idx] = clamp01((1 - pillowCurve) * eqEnv * (0.35 + 0.65 * lobeSoftness))
    }
  }

  const indices: number[] = []
  for (let iy = 0; iy < hSeg; iy++) {
    for (let ix = 0; ix < wSeg; ix++) {
      const a = iy * cols + ix
      const b = iy * cols + ix + 1
      const c = (iy + 1) * cols + ix
      const d = (iy + 1) * cols + ix + 1

      if (iy > 0) indices.push(a, b, c)
      if (iy < hSeg - 1) indices.push(b, d, c)
    }
  }

  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(positions, 3))
  geo.setAttribute('uv', new BufferAttribute(uvs, 2))
  geo.setAttribute('color', new BufferAttribute(colors, 3))
  geo.setIndex(indices)
  geo.userData.dimpleFactor = valleyFactors

  weldSeamlessNormals(geo)
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}

// ============================================================================
// Primitive 8: buildSmoothUnionClayHull (3D Smooth-Min SDF + Surface Nets Hull)
// ============================================================================

export interface SmoothUnionLobe {
  /** World/local center of this organic crown lobe */
  center: Vector3 | [number, number, number]
  /** Ellipsoid semi-axes [rx, ry, rz] (falls back to uniform `radius`) */
  radii?: Vector3 | [number, number, number]
  /** Uniform sphere radius fallback when `radii` is omitted */
  radius?: number
  /** Smooth underside flattening ratio [0..0.55] on this lobe (default 0) */
  flattenBottom?: number
}

export interface SmoothUnionClayHullOptions {
  /** Polynomial smooth-min blend radius `k` in world units (~0.05–0.07 * treeH, default 0.14) */
  smoothK?: number
  /** Uniform cubic Surface Nets voxel resolution along longest axis (10..36, default 18) */
  resolution?: number
  /** Volume-preserving Taubin smoothing passes (0..4, default 2) */
  smoothPasses?: number
  /** Taubin positive smoothing weight lambda (default 0.46) */
  taubinLambda?: number
  /** Taubin negative inflation weight mu (default -0.48) */
  taubinMu?: number
  /** Subtle low-frequency organic clay macro-cloud noise displacement (0..0.12, default 0.028) */
  noiseAmplitude?: number
  /** Spatial frequency of macro-cloud surface undulation (default 2.1) */
  noiseFrequency?: number
  /** Project vertices gently back onto exact SDF=0 after Taubin smoothing (default true) */
  projectToSurface?: boolean
  /** Sunlit top foliage hex color (default CLAY_PALETTE.oakTop) */
  topColor?: string
  /** Midtone foliage hex color (default CLAY_PALETTE.oakMid) */
  midColor?: string
  /** Deep underside & crevice hex color (default CLAY_PALETTE.oakDeep) */
  deepColor?: string
  /** Analytical SDF crevice & valley fillet AO intensity [0..1] (default 0.82) */
  aoStrength?: number
  /** Blend between height gradient (0) and sky/key normal gradient (1) (default 0.50) */
  normalSunWeight?: number
  /** Optional explicit global Y bounds across multi-hull trees (e.g. Spreading Tree) */
  minY?: number
  maxY?: number
  /** World-space triplanar UV tiling scale (default 0.85) */
  uvScale?: number
  /** Subtle organic low-frequency tonal variation (default 0.035) */
  colorVariation?: number
  /** Deterministic seed (default 1) */
  seed?: number
}

// 12 edges of a unit voxel cube (corner indexing: bit0=X, bit1=Y, bit2=Z)
const CUBE_EDGE_A = [0, 2, 4, 6, 0, 1, 4, 5, 0, 1, 2, 3]
const CUBE_EDGE_B = [1, 3, 5, 7, 2, 3, 6, 7, 4, 5, 6, 7]
const CORNER_DX = [0, 1, 0, 1, 0, 1, 0, 1]
const CORNER_DY = [0, 0, 1, 1, 0, 0, 1, 1]
const CORNER_DZ = [0, 0, 0, 0, 1, 1, 1, 1]

/**
 * Builds ONE continuous, watertight, outward-CCW sculpted low-poly clay hull from
 * overlapping ellipsoidal lobes using exact-metric polynomial smooth-min (`smin`) 3D SDF
 * fusion + Surface Nets isosurface extraction + 2-pass volume-preserving Taubin smoothing
 * + analytical SDF crevice/fillet AO + stretch-free box-triplanar UVs.
 *
 * Eliminates sharp V-crease ball-vs-ball intersections, creating soft concave valley
 * fillets (~5–6% H) and tactile low-poly clay quad rhythm (~800–2,200 tris in <15 ms).
 */
export function buildSmoothUnionClayHull(
  lobesInput: readonly SmoothUnionLobe[],
  opts: SmoothUnionClayHullOptions = {},
): BufferGeometry {
  const safeLobes: SmoothUnionLobe[] =
    lobesInput.length > 0 ? [...lobesInput] : [{ center: [0, 0.5, 0], radius: 0.5 }]

  const smoothK = clamp(opts.smoothK ?? 0.14, 0.005, 0.85)
  const resolution = clamp(Math.round(opts.resolution ?? 18), 10, 36)
  const smoothPasses = clamp(Math.round(opts.smoothPasses ?? 3), 0, 5)
  const taubinLambda = clamp(opts.taubinLambda ?? 0.42, 0.05, 0.75)
  const taubinMu = clamp(opts.taubinMu ?? -0.43, -0.78, -0.05)
  const noiseAmp = clamp(opts.noiseAmplitude ?? 0.014, 0, 0.14)
  const noiseFreq = clamp(opts.noiseFrequency ?? 2.1, 0.4, 6.0)
  const projectToSurface = opts.projectToSurface ?? true
  const topColor = opts.topColor ?? CLAY_PALETTE.oakTop
  const midColor = opts.midColor ?? CLAY_PALETTE.oakMid
  const deepColor = opts.deepColor ?? CLAY_PALETTE.oakDeep
  const aoStrength = clamp01(opts.aoStrength ?? 0.82)
  const normalSunWeight = clamp01(opts.normalSunWeight ?? 0.50)
  const uvScale = clamp(opts.uvScale ?? 0.85, 0.15, 4.0)
  const colorVariation = clamp(opts.colorVariation ?? 0.035, 0, 0.18)
  const seed = opts.seed ?? 1

  const rand = mulberry32(seed * 9157 + 73)
  const noiseOx = (rand() - 0.5) * 40
  const noiseOy = (rand() - 0.5) * 40
  const noiseOz = (rand() - 0.5) * 40

  // Pack lobe geometry into flat TypedArrays for zero-allocation inner-loop SDF evaluation
  const lobeCount = safeLobes.length
  const lCx = new Float32Array(lobeCount)
  const lCy = new Float32Array(lobeCount)
  const lCz = new Float32Array(lobeCount)
  const lRx = new Float32Array(lobeCount)
  const lRy = new Float32Array(lobeCount)
  const lRz = new Float32Array(lobeCount)
  const lInvRx = new Float32Array(lobeCount)
  const lInvRy = new Float32Array(lobeCount)
  const lInvRz = new Float32Array(lobeCount)
  const lFlat = new Float32Array(lobeCount)

  let bMinX = Infinity, bMinY = Infinity, bMinZ = Infinity
  let bMaxX = -Infinity, bMaxY = -Infinity, bMaxZ = -Infinity
  let sumR = 0

  for (let i = 0; i < lobeCount; i++) {
    const lb = safeLobes[i]
    const cx = Array.isArray(lb.center) ? lb.center[0] : lb.center.x
    const cy = Array.isArray(lb.center) ? lb.center[1] : lb.center.y
    const cz = Array.isArray(lb.center) ? lb.center[2] : lb.center.z
    const fallbackR = Math.max(0.03, lb.radius ?? 0.4)
    const rx = Math.max(0.03, lb.radii ? (Array.isArray(lb.radii) ? lb.radii[0] : lb.radii.x) : fallbackR)
    const ry = Math.max(0.03, lb.radii ? (Array.isArray(lb.radii) ? lb.radii[1] : lb.radii.y) : fallbackR)
    const rz = Math.max(0.03, lb.radii ? (Array.isArray(lb.radii) ? lb.radii[2] : lb.radii.z) : fallbackR)
    const fb = clamp(lb.flattenBottom ?? 0, 0, 0.55)

    lCx[i] = cx; lCy[i] = cy; lCz[i] = cz
    lRx[i] = rx; lRy[i] = ry; lRz[i] = rz
    lInvRx[i] = 1 / rx; lInvRy[i] = 1 / ry; lInvRz[i] = 1 / rz
    lFlat[i] = fb
    sumR += Math.cbrt(rx * ry * rz)

    if (cx - rx < bMinX) bMinX = cx - rx
    if (cy - ry < bMinY) bMinY = cy - ry
    if (cz - rz < bMinZ) bMinZ = cz - rz
    if (cx + rx > bMaxX) bMaxX = cx + rx
    if (cy + ry > bMaxY) bMaxY = cy + ry
    if (cz + rz > bMaxZ) bMaxZ = cz + rz
  }

  const avgR = sumR / lobeCount
  const rawSpanX = Math.max(0.08, bMaxX - bMinX)
  const rawSpanY = Math.max(0.08, bMaxY - bMinY)
  const rawSpanZ = Math.max(0.08, bMaxZ - bMinZ)
  const maxRawSpan = Math.max(rawSpanX, rawSpanY, rawSpanZ)

  // Uniform cubic voxel size with generous safety margin so isosurface stays strictly interior
  const h = maxRawSpan / resolution
  const pad = Math.max(smoothK * 0.65, noiseAmp * 1.5, h * 2.2)
  const origX = bMinX - pad
  const origY = bMinY - pad
  const origZ = bMinZ - pad

  const nx = Math.max(6, Math.ceil((rawSpanX + pad * 2) / h))
  const ny = Math.max(6, Math.ceil((rawSpanY + pad * 2) / h))
  const nz = Math.max(6, Math.ceil((rawSpanZ + pad * 2) / h))

  const gx = nx + 1
  const gy = ny + 1
  const gz = nz + 1
  const gxy = gx * gy
  const field = new Float32Array(gx * gy * gz)

  // Fast Inigo Quilez exact-boundary ellipsoid SDF + polynomial smooth-min
  const evalLobeDist = (i: number, x: number, y: number, z: number): number => {
    const dx = x - lCx[i]
    const dy = y - lCy[i]
    const dz = z - lCz[i]
    const invRx = lInvRx[i]
    let invRy = lInvRy[i]
    const invRz = lInvRz[i]

    const fb = lFlat[i]
    if (fb > 1e-4 && dy < 0) {
      const ry0 = lRy[i]
      const downBlend = smoothstep(0, -ry0 * 0.35, dy)
      invRy = 1 / (ry0 * (1 - fb * 0.52 * downBlend))
    }

    const qx = dx * invRx
    const qy = dy * invRy
    const qz = dz * invRz
    const k0 = Math.sqrt(qx * qx + qy * qy + qz * qz)
    if (k0 < 1e-6) return -Math.min(lRx[i], lRy[i], lRz[i])
    const kx = qx * invRx
    const ky = qy * invRy
    const kz = qz * invRz
    const k1 = Math.sqrt(kx * kx + ky * ky + kz * kz)
    return (k0 * (k0 - 1)) / (k1 > 1e-6 ? k1 : 1e-6)
  }

  const evalSdfLobesOnly = (x: number, y: number, z: number): number => {
    let d = evalLobeDist(0, x, y, z)
    for (let i = 1; i < lobeCount; i++) {
      const di = evalLobeDist(i, x, y, z)
      const diff = Math.abs(d - di)
      if (diff < smoothK) {
        const t = (smoothK - diff) / smoothK
        d = (d < di ? d : di) - t * t * smoothK * 0.25
      } else if (di < d) {
        d = di
      }
    }
    return d
  }

  const evalSdfFull = (x: number, y: number, z: number): number => {
    let d = evalSdfLobesOnly(x, y, z)
    if (noiseAmp > 1e-5) {
      const n = noise3(x * noiseFreq + noiseOx, y * noiseFreq + noiseOy, z * noiseFreq + noiseOz) - 0.5
      d += n * 2.0 * noiseAmp
    }
    return d
  }

  // 1. Sample 3D scalar field on uniform grid (narrow-band noise acceleration)
  const noiseBand = noiseAmp + h * 2.4
  for (let iz = 0; iz < gz; iz++) {
    const wz = origZ + iz * h
    const zOff = iz * gxy
    for (let iy = 0; iy < gy; iy++) {
      const wy = origY + iy * h
      const yzOff = zOff + iy * gx
      for (let ix = 0; ix < gx; ix++) {
        const wx = origX + ix * h
        let d = evalSdfLobesOnly(wx, wy, wz)
        if (noiseAmp > 1e-5 && Math.abs(d) < noiseBand) {
          const n = noise3(wx * noiseFreq + noiseOx, wy * noiseFreq + noiseOy, wz * noiseFreq + noiseOz) - 0.5
          d += n * 2.0 * noiseAmp
        }
        field[yzOff + ix] = d
      }
    }
  }

  // 2. Surface Nets vertex placement: 1 dual vertex per active sign-changing voxel cell
  const cxy = nx * ny
  const cellVert = new Int32Array(nx * ny * nz)
  cellVert.fill(-1)

  const vPosX: number[] = []
  const vPosY: number[] = []
  const vPosZ: number[] = []
  const cVals = new Float32Array(8)

  for (let iz = 0; iz < nz; iz++) {
    const z0 = iz * gxy
    const z1 = (iz + 1) * gxy
    const czOff = iz * cxy
    for (let iy = 0; iy < ny; iy++) {
      const y0 = iy * gx
      const y1 = (iy + 1) * gx
      const cyzOff = czOff + iy * nx
      for (let ix = 0; ix < nx; ix++) {
        const v0 = field[z0 + y0 + ix]
        const v1 = field[z0 + y0 + ix + 1]
        const v2 = field[z0 + y1 + ix]
        const v3 = field[z0 + y1 + ix + 1]
        const v4 = field[z1 + y0 + ix]
        const v5 = field[z1 + y0 + ix + 1]
        const v6 = field[z1 + y1 + ix]
        const v7 = field[z1 + y1 + ix + 1]

        const mask =
          (v0 < 0 ? 1 : 0) |
          (v1 < 0 ? 2 : 0) |
          (v2 < 0 ? 4 : 0) |
          (v3 < 0 ? 8 : 0) |
          (v4 < 0 ? 16 : 0) |
          (v5 < 0 ? 32 : 0) |
          (v6 < 0 ? 64 : 0) |
          (v7 < 0 ? 128 : 0)

        if (mask === 0 || mask === 255) continue

        cVals[0] = v0; cVals[1] = v1; cVals[2] = v2; cVals[3] = v3
        cVals[4] = v4; cVals[5] = v5; cVals[6] = v6; cVals[7] = v7

        let sx = 0, sy = 0, sz = 0, hits = 0
        for (let e = 0; e < 12; e++) {
          const a = CUBE_EDGE_A[e]
          const b = CUBE_EDGE_B[e]
          const va = cVals[a]
          const vb = cVals[b]
          if ((va < 0) === (vb < 0)) continue
          const denom = va - vb
          const t = Math.abs(denom) > 1e-8 ? clamp(va / denom, 0.02, 0.98) : 0.5
          sx += CORNER_DX[a] + (CORNER_DX[b] - CORNER_DX[a]) * t
          sy += CORNER_DY[a] + (CORNER_DY[b] - CORNER_DY[a]) * t
          sz += CORNER_DZ[a] + (CORNER_DZ[b] - CORNER_DZ[a]) * t
          hits++
        }

        if (hits === 0) continue
        const invHits = 1 / hits
        const vIdx = vPosX.length
        vPosX.push(origX + (ix + sx * invHits) * h)
        vPosY.push(origY + (iy + sy * invHits) * h)
        vPosZ.push(origZ + (iz + sz * invHits) * h)
        cellVert[cyzOff + ix] = vIdx
      }
    }
  }

  const rawVertCount = vPosX.length
  if (rawVertCount < 4) {
    // Degenerate safety fallback to single puff
    return buildClayPuff({
      radius: avgR,
      center: [lCx[0], lCy[0], lCz[0]],
      colorHex: midColor,
      seed,
    })
  }

  // 3. Emit outward-CCW quads across all sign-changing interior grid edges
  const quads: number[] = []
  const pushQuad = (a: number, b: number, c: number, d: number) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return
    quads.push(a, b, c, d)
  }

  // X-aligned edges: (ix, iy, iz) -> (ix + 1, iy, iz)
  for (let iz = 1; iz < nz; iz++) {
    const gzOff = iz * gxy
    const cz0 = (iz - 1) * cxy
    const cz1 = iz * cxy
    for (let iy = 1; iy < ny; iy++) {
      const gyzOff = gzOff + iy * gx
      const cy0 = (iy - 1) * nx
      const cy1 = iy * nx
      for (let ix = 0; ix < nx; ix++) {
        const va = field[gyzOff + ix]
        const vb = field[gyzOff + ix + 1]
        if ((va < 0) === (vb < 0)) continue
        const c00 = cellVert[cz0 + cy0 + ix]
        const c10 = cellVert[cz0 + cy1 + ix]
        const c11 = cellVert[cz1 + cy1 + ix]
        const c01 = cellVert[cz1 + cy0 + ix]
        if (va < 0) pushQuad(c00, c10, c11, c01)
        else pushQuad(c00, c01, c11, c10)
      }
    }
  }

  // Y-aligned edges: (ix, iy, iz) -> (ix, iy + 1, iz)
  for (let iz = 1; iz < nz; iz++) {
    const gzOff = iz * gxy
    const cz0 = (iz - 1) * cxy
    const cz1 = iz * cxy
    for (let iy = 0; iy < ny; iy++) {
      const y0 = iy * gx
      const y1 = (iy + 1) * gx
      const cy = iy * nx
      for (let ix = 1; ix < nx; ix++) {
        const va = field[gzOff + y0 + ix]
        const vb = field[gzOff + y1 + ix]
        if ((va < 0) === (vb < 0)) continue
        const c00 = cellVert[cz0 + cy + (ix - 1)]
        const c01 = cellVert[cz1 + cy + (ix - 1)]
        const c11 = cellVert[cz1 + cy + ix]
        const c10 = cellVert[cz0 + cy + ix]
        if (va < 0) pushQuad(c00, c01, c11, c10)
        else pushQuad(c00, c10, c11, c01)
      }
    }
  }

  // Z-aligned edges: (ix, iy, iz) -> (ix, iy, iz + 1)
  for (let iz = 0; iz < nz; iz++) {
    const gz0 = iz * gxy
    const gz1 = (iz + 1) * gxy
    const cz = iz * cxy
    for (let iy = 1; iy < ny; iy++) {
      const gyOff = iy * gx
      const cy0 = (iy - 1) * nx
      const cy1 = iy * nx
      for (let ix = 1; ix < nx; ix++) {
        const va = field[gz0 + gyOff + ix]
        const vb = field[gz1 + gyOff + ix]
        if ((va < 0) === (vb < 0)) continue
        const c00 = cellVert[cz + cy0 + (ix - 1)]
        const c10 = cellVert[cz + cy0 + ix]
        const c11 = cellVert[cz + cy1 + ix]
        const c01 = cellVert[cz + cy1 + (ix - 1)]
        if (va < 0) pushQuad(c00, c10, c11, c01)
        else pushQuad(c00, c01, c11, c10)
      }
    }
  }

  // 4. Volume-preserving Taubin smoothing over quad-edge adjacency (eliminates grid stair-stepping)
  const posX = Float32Array.from(vPosX)
  const posY = Float32Array.from(vPosY)
  const posZ = Float32Array.from(vPosZ)

  const neighbors: number[][] = Array.from({ length: rawVertCount }, () => [])
  const tmpX = new Float32Array(rawVertCount)
  const tmpY = new Float32Array(rawVertCount)
  const tmpZ = new Float32Array(rawVertCount)

  const laplacianStep = (weight: number) => {
    for (let i = 0; i < rawVertCount; i++) {
      const nb = neighbors[i]
      const deg = nb.length
      if (deg === 0) {
        tmpX[i] = posX[i]; tmpY[i] = posY[i]; tmpZ[i] = posZ[i]
        continue
      }
      let ax = 0, ay = 0, az = 0
      for (let k = 0; k < deg; k++) {
        const j = nb[k]
        ax += posX[j]; ay += posY[j]; az += posZ[j]
      }
      const inv = 1 / deg
      tmpX[i] = posX[i] + weight * (ax * inv - posX[i])
      tmpY[i] = posY[i] + weight * (ay * inv - posY[i])
      tmpZ[i] = posZ[i] + weight * (az * inv - posZ[i])
    }
    posX.set(tmpX)
    posY.set(tmpY)
    posZ.set(tmpZ)
  }

  if (smoothPasses > 0 && quads.length >= 4) {
    const addEdge = (u: number, v: number) => {
      const list = neighbors[u]
      for (let k = 0; k < list.length; k++) if (list[k] === v) return
      list.push(v)
    }
    for (let q = 0; q < quads.length; q += 4) {
      const a = quads[q], b = quads[q + 1], c = quads[q + 2], d = quads[q + 3]
      addEdge(a, b); addEdge(b, a)
      addEdge(b, c); addEdge(c, b)
      addEdge(c, d); addEdge(d, c)
      addEdge(d, a); addEdge(a, d)
    }

    for (let pass = 0; pass < smoothPasses; pass++) {
      laplacianStep(taubinLambda)
      laplacianStep(taubinMu)
    }
  }

  // Optional 1-step gentle Newton projection back onto SDF=0 + subtle cheek polish pass
  // for crisp exact concave valley fillets and velvety smooth rounded clay cheeks
  if (projectToSurface) {
    const eps = Math.max(1e-3, h * 0.25)
    const inv2Eps = 0.5 / eps
    const maxStep = h * 0.42
    for (let i = 0; i < rawVertCount; i++) {
      const x = posX[i], y = posY[i], z = posZ[i]
      const d = evalSdfFull(x, y, z)
      if (!Number.isFinite(d) || Math.abs(d) < 1e-4) continue
      const gxD = (evalSdfFull(x + eps, y, z) - evalSdfFull(x - eps, y, z)) * inv2Eps
      const gyD = (evalSdfFull(x, y + eps, z) - evalSdfFull(x, y - eps, z)) * inv2Eps
      const gzD = (evalSdfFull(x, y, z + eps) - evalSdfFull(x, y, z - eps)) * inv2Eps
      const gLen = Math.hypot(gxD, gyD, gzD)
      if (gLen > 1e-4) {
        const step = clamp((d / gLen) * 0.56, -maxStep, maxStep)
        posX[i] = x - (gxD / gLen) * step
        posY[i] = y - (gyD / gLen) * step
        posZ[i] = z - (gzD / gLen) * step
      }
    }
    if (smoothPasses > 0 && quads.length >= 4) {
      laplacianStep(0.22)
      laplacianStep(-0.20)
    }
  }

  // 5. Shortest-diagonal quad triangulation for isotropic sculpted clay faces
  const rawTris: number[] = []
  for (let q = 0; q < quads.length; q += 4) {
    const q0 = quads[q], q1 = quads[q + 1], q2 = quads[q + 2], q3 = quads[q + 3]
    const d02 =
      (posX[q0] - posX[q2]) ** 2 + (posY[q0] - posY[q2]) ** 2 + (posZ[q0] - posZ[q2]) ** 2
    const d13 =
      (posX[q1] - posX[q3]) ** 2 + (posY[q1] - posY[q3]) ** 2 + (posZ[q1] - posZ[q3]) ** 2
    if (d02 <= d13) {
      rawTris.push(q0, q1, q2, q0, q2, q3)
    } else {
      rawTris.push(q0, q1, q3, q1, q2, q3)
    }
  }

  // Compute smooth unit normals on raw welded vertices before UV-plane boundary split
  const rawNx = new Float32Array(rawVertCount)
  const rawNy = new Float32Array(rawVertCount)
  const rawNz = new Float32Array(rawVertCount)
  for (let t = 0; t < rawTris.length; t += 3) {
    const i0 = rawTris[t], i1 = rawTris[t + 1], i2 = rawTris[t + 2]
    const e1x = posX[i1] - posX[i0], e1y = posY[i1] - posY[i0], e1z = posZ[i1] - posZ[i0]
    const e2x = posX[i2] - posX[i0], e2y = posY[i2] - posY[i0], e2z = posZ[i2] - posZ[i0]
    const fnx = e1y * e2z - e1z * e2y
    const fny = e1z * e2x - e1x * e2z
    const fnz = e1x * e2y - e1y * e2x
    rawNx[i0] += fnx; rawNy[i0] += fny; rawNz[i0] += fnz
    rawNx[i1] += fnx; rawNy[i1] += fny; rawNz[i1] += fnz
    rawNx[i2] += fnx; rawNy[i2] += fny; rawNz[i2] += fnz
  }
  for (let i = 0; i < rawVertCount; i++) {
    const len = Math.hypot(rawNx[i], rawNy[i], rawNz[i])
    if (len > 1e-6) {
      rawNx[i] /= len; rawNy[i] /= len; rawNz[i] /= len
    } else {
      rawNx[i] = 0; rawNy[i] = 1; rawNz[i] = 0
    }
  }

  // 6. Exact analytical SDF crevice / valley fillet AO + sunlit gradient (Linear-sRGB vertex colors)
  let minY = opts.minY ?? Infinity
  let maxY = opts.maxY ?? -Infinity
  if (opts.minY === undefined || opts.maxY === undefined) {
    for (let i = 0; i < rawVertCount; i++) {
      if (posY[i] < minY) minY = posY[i]
      if (posY[i] > maxY) maxY = posY[i]
    }
  }
  if (!Number.isFinite(minY)) minY = 0
  if (!Number.isFinite(maxY) || maxY <= minY + 1e-4) maxY = minY + 1
  const invSpanY = 1 / (maxY - minY)

  const sunLen = Math.hypot(0.28, 0.88, 0.38)
  const sunX = 0.28 / sunLen
  const sunY = 0.88 / sunLen
  const sunZ = 0.38 / sunLen

  const rawColR = new Float32Array(rawVertCount)
  const rawColG = new Float32Array(rawVertCount)
  const rawColB = new Float32Array(rawVertCount)

  const aoTap1 = Math.max(0.025, avgR * 0.11)
  const aoTap2 = Math.max(0.06, avgR * 0.26)

  for (let i = 0; i < rawVertCount; i++) {
    const px = posX[i], py = posY[i], pz = posZ[i]
    const nxV = rawNx[i], nyV = rawNy[i], nzV = rawNz[i]

    // Vertical + sky/key sunlit gradient (bright luminous convex cheeks!)
    const hFrac = clamp01((py - minY) * invSpanY)
    const up = clamp01(nyV * 0.5 + 0.5)
    const keyDot = clamp01((nxV * sunX + nyV * sunY + nzV * sunZ) * 0.5 + 0.5)
    const sunNormal = 0.60 * up + 0.40 * keyDot
    const sunShaped = smoothstep(0.04, 0.92, lerp(hFrac, sunNormal, normalSunWeight))

    // Exact analytical concave fillet & 2-tap SDF directional AO (tight & crisp in seams, bright on cheeks!)
    let creviceAo = 0
    if (aoStrength > 1e-4) {
      let dFirst = Infinity
      let dSecond = Infinity
      let dSmooth = Infinity
      for (let j = 0; j < lobeCount; j++) {
        const dj = evalLobeDist(j, px, py, pz)
        if (dj < dFirst) {
          dSecond = dFirst
          dFirst = dj
        } else if (dj < dSecond) {
          dSecond = dj
        }
        if (j === 0) {
          dSmooth = dj
        } else {
          const diff = Math.abs(dSmooth - dj)
          if (diff < smoothK) {
            const t = (smoothK - diff) / smoothK
            dSmooth = (dSmooth < dj ? dSmooth : dj) - t * t * smoothK * 0.25
          } else if (dj < dSmooth) {
            dSmooth = dj
          }
        }
      }

      // Concave smooth-union valley fillet depth (peaks sharply inside lobe-junction valleys, 0 on outer cheeks!)
      const filletDelta = Math.max(0, dFirst - dSmooth)
      const filletFactor = Math.pow(smoothstep(smoothK * 0.008, smoothK * 0.19, filletDelta), 0.85)

      // Tight neighbor proximity crease (stays tucked into seam without muddying convex pillow cheeks)
      const neighborFactor =
        lobeCount > 1 ? smoothstep(Math.max(0.08, smoothK * 1.15), -0.02, dSecond) : 0

      // 2-tap analytical SDF ambient occlusion along outward normal (catches concave pockets cleanly)
      const s1 = evalSdfLobesOnly(px + nxV * aoTap1, py + nyV * aoTap1, pz + nzV * aoTap1)
      const s2 = evalSdfLobesOnly(px + nxV * aoTap2, py + nyV * aoTap2, pz + nzV * aoTap2)
      const occ1 = clamp01((1 - s1 / aoTap1) * 1.15)
      const occ2 = clamp01((1 - s2 / aoTap2) * 1.10)
      const sdfOcc = clamp01(occ1 * 0.62 + occ2 * 0.38)

      creviceAo = clamp01((filletFactor * 0.72 + neighborFactor * 0.24 + sdfOcc * 0.74) * aoStrength)
    }

    const toneVar =
      colorVariation > 1e-4
        ? (noise3(px * 1.4 + noiseOx, py * 1.4, pz * 1.4 - noiseOz) - 0.5) * 2 * colorVariation
        : 0

    // Keep bright pillowy lobe cheeks sunlit while pulling concave valleys crisply into deep olive shadow
    const cheekLift = (1 - creviceAo) * smoothstep(0.32, 0.88, sunShaped) * 0.14
    const rampT = clamp01(sunShaped * (1 - creviceAo * 0.78) - creviceAo * 0.18 + cheekLift + toneVar)
    const [lr, lg, lbCol] = evalThreeStopClayColor(deepColor, midColor, topColor, rampT)

    const aoMul = 1 - creviceAo * 0.44
    rawColR[i] = clamp01(lr * aoMul)
    rawColG[i] = clamp01(lg * aoMul)
    rawColB[i] = clamp01(lbCol * aoMul)
  }

  // 7. Zero-stretch per-triangle box-triplanar UVs (splits vertices ONLY at 45° plane transitions,
  //    keeping seamless welded normals!)
  const splitMap = new Int32Array(rawVertCount * 3)
  splitMap.fill(-1)

  const outPos: number[] = []
  const outNorm: number[] = []
  const outUv: number[] = []
  const outCol: number[] = []
  const outIdx: number[] = []

  const getSplitVert = (origV: number, plane: number): number => {
    const key = origV * 3 + plane
    const hit = splitMap[key]
    if (hit >= 0) return hit

    const newIdx = outPos.length / 3
    splitMap[key] = newIdx
    const x = posX[origV], y = posY[origV], z = posZ[origV]
    outPos.push(x, y, z)
    outNorm.push(rawNx[origV], rawNy[origV], rawNz[origV])
    outCol.push(rawColR[origV], rawColG[origV], rawColB[origV])

    if (plane === 0) {
      outUv.push(x * uvScale, z * uvScale)
    } else if (plane === 1) {
      outUv.push(z * uvScale, y * uvScale)
    } else {
      outUv.push(x * uvScale, y * uvScale)
    }
    return newIdx
  }

  for (let t = 0; t < rawTris.length; t += 3) {
    const i0 = rawTris[t], i1 = rawTris[t + 1], i2 = rawTris[t + 2]
    const e1x = posX[i1] - posX[i0], e1y = posY[i1] - posY[i0], e1z = posZ[i1] - posZ[i0]
    const e2x = posX[i2] - posX[i0], e2y = posY[i2] - posY[i0], e2z = posZ[i2] - posZ[i0]
    const ax = Math.abs(e1y * e2z - e1z * e2y)
    const ay = Math.abs(e1z * e2x - e1x * e2z)
    const az = Math.abs(e1x * e2y - e1y * e2x)
    const plane = ay >= ax && ay >= az ? 0 : ax >= az ? 1 : 2

    outIdx.push(getSplitVert(i0, plane), getSplitVert(i1, plane), getSplitVert(i2, plane))
  }

  const finalVertCount = outPos.length / 3
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(new Float32Array(outPos), 3))
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(outNorm), 3))
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(outUv), 2))
  geo.setAttribute('color', new BufferAttribute(new Float32Array(outCol), 3))
  geo.setIndex(
    new BufferAttribute(
      finalVertCount > 65535 ? new Uint32Array(outIdx) : new Uint16Array(outIdx),
      1,
    ),
  )

  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}

// ============================================================================
// Primitive 9: buildClayLog (Horizontal Bark-Fluted Log + Ringed Cut Ends)
// ============================================================================

export interface ClayLogOptions {
  /** Horizontal log length along local X axis (default 1.15) */
  length?: number
  /** Nominal cross-section radius (default 0.26) */
  radius?: number
  /** Optional mild end-to-end taper factor: right radius = radius * taper (default 0.94) */
  taper?: number
  /** Soft longitudinal hand-carved bark flute depth [0..1] (default 0.48) */
  fluteDepth?: number
  /** Number of longitudinal bark flutes around circumference (default 8) */
  fluteCount?: number
  /** Chamfered bark rim bevel width ratio framing each cut-wood end (default 0.14) */
  endBevel?: number
  /** Subtle organic bow/curve vertically along the log (default 0.025) */
  bend?: number
  /** Radial subdivision count (default 28) */
  radialSegments?: number
  /** Longitudinal subdivision count (default 12) */
  lengthSegments?: number
  /** Add a cute sawn side knot/branch stub with ringed cut end (default false) */
  withKnotStub?: boolean
  /** Normalized X offset of knot stub along log [-0.35..0.35] (default 0.16) */
  knotOffset?: number
  /** Angle around log X-axis where knot emerges (0 = straight +Y top, default 0.35) */
  knotAngle?: number
  /** Knot stub outward protrusion length (default radius * 0.72) */
  knotLength?: number
  /** Knot stub base radius (default radius * 0.30) */
  knotRadius?: number
  /** Warm chestnut bark color hex (default CLAY_PALETTE.treeBark) */
  barkColor?: string
  /** Dark carved bark groove color hex (default CLAY_PALETTE.barkGroove) */
  barkGrooveColor?: string
  /** Cut wood vertex tint hex (default '#ffffff' so Mat_Clay_CutWood drives exact cream rings) */
  cutWoodColor?: string
  /** Ground-contact & flute crevice AO strength [0..1] (default 0.76) */
  aoStrength?: number
  /** Deterministic seed (default 1) */
  seed?: number
}

export interface ClayLogResult {
  /** Carved-bark horizontal log shell (plus optional side knot stub bark) */
  barkGeometry: BufferGeometry
  /** Planar radial-UV concentric-ring cut-wood caps on both ends (+ optional knot stub cap) */
  capGeometry: BufferGeometry
  length: number
  radius: number
}

/**
 * Builds a grounded horizontal sculpted matte-clay log along the local X axis
 * (`y = 0` at underside, centered at `x = 0, z = 0`) with longitudinal hand-carved
 * bark flutes, chamfered bark collars at both ends, crisp planar radial-UV concentric-ring
 * cut-wood end caps, and an optional sawn side knot stub with its own flared collar & cut face.
 */
export function buildClayLog(opts: ClayLogOptions = {}): ClayLogResult {
  const length = Math.max(0.18, opts.length ?? 1.15)
  const radius = Math.max(0.04, opts.radius ?? 0.26)
  const taper = clamp(opts.taper ?? 0.94, 0.65, 1.35)
  const fluteDepth = clamp01(opts.fluteDepth ?? 0.48)
  const fluteCount = clamp(Math.round(opts.fluteCount ?? 8), 4, 16)
  const endBevel = clamp(opts.endBevel ?? 0.14, 0.06, 0.26)
  const bend = clamp(opts.bend ?? 0.025, -0.15, 0.15)
  const rSeg = clamp(Math.round(opts.radialSegments ?? 28), 16, 64)
  const lSeg = clamp(Math.round(opts.lengthSegments ?? 12), 4, 32)
  const withKnotStub = opts.withKnotStub ?? false
  const knotOffset = clamp(opts.knotOffset ?? 0.16, -0.35, 0.35)
  const knotAngle = opts.knotAngle ?? 0.35
  const knotLength = Math.max(0.03, opts.knotLength ?? radius * 0.72)
  const knotRadius = Math.max(0.02, opts.knotRadius ?? radius * 0.30)
  const barkColor = opts.barkColor ?? CLAY_PALETTE.treeBark
  const barkGrooveColor = opts.barkGrooveColor ?? CLAY_PALETTE.barkGroove
  const cutWoodColor = opts.cutWoodColor ?? '#ffffff'
  const aoStrength = clamp01(opts.aoStrength ?? 0.76)
  const seed = opts.seed ?? 1

  const rand = mulberry32(seed * 5381 + 43)
  const flutePhase = rand() * Math.PI * 2
  const ovalPhase = rand() * Math.PI * 2
  const twist = (rand() - 0.5) * 0.22

  const halfL = length * 0.5
  const bevelLen = Math.min(length * 0.08, radius * endBevel * 0.85)
  const capRadiusRatio = 1 - endBevel
  const baseCenterY = radius * Math.max(1, taper) * 0.98

  const evalLogProfile = (theta: number, u: number): { rad: number; crease: number } => {
    const rNom = lerp(radius, radius * taper, u)
    const tTheta = theta + twist * u
    const organic =
      1 +
      0.032 * Math.sin(tTheta * 2 + ovalPhase) +
      0.018 * Math.cos(tTheta * 3 - ovalPhase) +
      0.018 * Math.sin(u * Math.PI * 2 + flutePhase)
    const endFade = smoothstep(0.0, 0.14, u) * smoothstep(1.0, 0.86, u)
    const fWave = Math.sin(tTheta * fluteCount + flutePhase) * 0.5 + 0.5
    const groove = Math.pow(1 - fWave, 1.8)
    const rFluted = rNom * organic - groove * fluteDepth * radius * 0.075 * endFade
    return { rad: Math.max(0.015, rFluted), crease: groove * fluteDepth * endFade }
  }

  // Ring schedule along X: left inner lip -> left chamfer -> main barrel -> right chamfer -> right inner lip
  interface LogRing {
    x: number
    u: number
    radMul: number
    isInnerLip: boolean
  }
  const rings: LogRing[] = []
  const leftEndX = -halfL
  const rightEndX = halfL
  const leftCapX = leftEndX + bevelLen * 0.18
  const rightCapX = rightEndX - bevelLen * 0.18

  rings.push({ x: leftCapX + Math.max(0.004, bevelLen * 0.34), u: 0, radMul: capRadiusRatio * 0.95, isInnerLip: true })
  rings.push({ x: leftEndX, u: 0, radMul: 1 - endBevel * 0.72, isInnerLip: false })
  rings.push({ x: leftEndX + bevelLen * 0.22, u: 0.02, radMul: 1 - endBevel * 0.30, isInnerLip: false })

  const bodyStartX = leftEndX + bevelLen
  const bodyEndX = rightEndX - bevelLen
  for (let i = 0; i <= lSeg; i++) {
    const frac = i / lSeg
    const x = lerp(bodyStartX, bodyEndX, frac)
    const u = clamp01((x - leftEndX) / length)
    rings.push({ x, u, radMul: 1.0, isInnerLip: false })
  }

  rings.push({ x: rightEndX - bevelLen * 0.22, u: 0.98, radMul: 1 - endBevel * 0.30, isInnerLip: false })
  rings.push({ x: rightEndX, u: 1, radMul: 1 - endBevel * 0.72, isInnerLip: false })
  rings.push({ x: rightCapX - Math.max(0.004, bevelLen * 0.34), u: 1, radMul: capRadiusRatio * 0.95, isInnerLip: true })

  const [br0, bg0, bb0] = hexToSrgbRgb01(barkColor)
  const barkTopHex = `#${[
    Math.round(clamp01(br0 * 1.12 + 0.025) * 255),
    Math.round(clamp01(bg0 * 1.10 + 0.02) * 255),
    Math.round(clamp01(bb0 * 1.07 + 0.015) * 255),
  ]
    .map(v => v.toString(16).padStart(2, '0'))
    .join('')}`

  const cols = rSeg + 1
  const ringCount = rings.length
  const positions = new Float32Array(ringCount * cols * 3)
  const uvs = new Float32Array(ringCount * cols * 2)
  const colors = new Float32Array(ringCount * cols * 3)

  for (let ix = 0; ix < ringCount; ix++) {
    const rg = rings[ix]
    const bowY = Math.sin(rg.u * Math.PI) * bend * length
    const cy = baseCenterY + bowY

    for (let it = 0; it < cols; it++) {
      const aFrac = it / rSeg
      const theta = it === rSeg ? 0 : aFrac * Math.PI * 2
      const prof = evalLogProfile(theta, rg.u)
      const rad = Math.max(0.01, prof.rad * rg.radMul)
      const cosT = Math.cos(theta)
      const sinT = Math.sin(theta)

      const px = rg.x
      const py = cy + cosT * rad
      const pz = sinT * rad

      const idx = ix * cols + it
      positions[idx * 3] = px
      positions[idx * 3 + 1] = py
      positions[idx * 3 + 2] = pz

      // UV oriented so vertical carved-bark flutes flow cleanly along log length!
      uvs[idx * 2] = aFrac * 2
      uvs[idx * 2 + 1] = rg.u * (length / Math.max(0.2, radius * 2.2))

      const upFactor = clamp01(cosT * 0.5 + 0.5)
      const groundAo = smoothstep(radius * 0.65, 0, py) * 0.42 * aoStrength
      const lipDark = rg.isInnerLip ? 0.24 : 0
      const grooveAo = prof.crease * 0.56 * aoStrength
      const shadow = clamp01(grooveAo + groundAo + (1 - upFactor) * 0.28 * aoStrength + lipDark)

      const rampT = clamp01((0.46 + upFactor * 0.48) * (1 - shadow * 0.78))
      const [lr, lg, lb] = evalThreeStopClayColor(barkGrooveColor, barkColor, barkTopHex, rampT)
      const mul = 1 - shadow * 0.30
      colors[idx * 3] = clamp01(lr * mul)
      colors[idx * 3 + 1] = clamp01(lg * mul)
      colors[idx * 3 + 2] = clamp01(lb * mul)
    }
  }

  // Outward CCW strips along +X: (a, b, c) and (b, d, c)
  const indices: number[] = []
  for (let ix = 0; ix < ringCount - 1; ix++) {
    for (let it = 0; it < rSeg; it++) {
      const a = ix * cols + it
      const b = ix * cols + it + 1
      const c = (ix + 1) * cols + it
      const d = (ix + 1) * cols + it + 1
      indices.push(a, b, c, b, d, c)
    }
  }

  let barkGeo = new BufferGeometry()
  barkGeo.setAttribute('position', new BufferAttribute(positions, 3))
  barkGeo.setAttribute('uv', new BufferAttribute(uvs, 2))
  barkGeo.setAttribute('color', new BufferAttribute(colors, 3))
  barkGeo.setIndex(indices)
  weldSeamlessNormals(barkGeo)

  // Build both planar radial-UV concentric-ring end caps (-X left & +X right)
  const buildEndCap = (isRight: boolean): BufferGeometry => {
    const radialRings = 5
    const vCount = 1 + radialRings * cols
    const capPos = new Float32Array(vCount * 3)
    const capUv = new Float32Array(vCount * 2)
    const capCol = new Float32Array(vCount * 3)
    const [cwR, cwG, cwB] = hexToLinearRgb(cutWoodColor)

    const capX = isRight ? rightCapX : leftCapX
    const dirSign = isRight ? 1 : -1
    const uEnd = isRight ? 1 : 0
    const cy = baseCenterY
    const domeLift = Math.max(0.004, radius * 0.03)

    capPos[0] = capX + dirSign * domeLift
    capPos[1] = cy
    capPos[2] = 0
    capUv[0] = 0.5
    capUv[1] = 0.5
    capCol[0] = cwR
    capCol[1] = cwG
    capCol[2] = cwB

    for (let ir = 1; ir <= radialRings; ir++) {
      const rFrac = ir / radialRings
      const dome = Math.cos(rFrac * Math.PI * 0.5) * domeLift
      const edgeDrop = rFrac > 0.85 ? smoothstep(0.85, 1.0, rFrac) * bevelLen * 0.22 : 0
      const edgeAo = 1 - smoothstep(0.76, 1.0, rFrac) * 0.16 * aoStrength

      for (let it = 0; it < cols; it++) {
        const aFrac = it / rSeg
        const theta = it === rSeg ? 0 : aFrac * Math.PI * 2
        const prof = evalLogProfile(theta, uEnd)
        const r = prof.rad * (capRadiusRatio * 1.03) * rFrac
        const cosT = Math.cos(theta)
        const sinT = Math.sin(theta)

        const vIdx = 1 + (ir - 1) * cols + it
        capPos[vIdx * 3] = capX + dirSign * (dome - edgeDrop)
        capPos[vIdx * 3 + 1] = cy + cosT * r
        capPos[vIdx * 3 + 2] = sinT * r

        capUv[vIdx * 2] = 0.5 + 0.48 * rFrac * cosT
        capUv[vIdx * 2 + 1] = 0.5 + 0.48 * rFrac * sinT

        capCol[vIdx * 3] = clamp01(cwR * edgeAo)
        capCol[vIdx * 3 + 1] = clamp01(cwG * edgeAo)
        capCol[vIdx * 3 + 2] = clamp01(cwB * edgeAo)
      }
    }

    const capIdx: number[] = []
    for (let it = 0; it < rSeg; it++) {
      if (isRight) capIdx.push(0, 1 + it, 1 + it + 1)
      else capIdx.push(0, 1 + it + 1, 1 + it)
    }
    for (let ir = 0; ir < radialRings - 1; ir++) {
      const rA = 1 + ir * cols
      const rB = 1 + (ir + 1) * cols
      for (let it = 0; it < rSeg; it++) {
        const a = rA + it
        const b = rA + it + 1
        const c = rB + it
        const d = rB + it + 1
        if (isRight) capIdx.push(a, c, b, b, c, d)
        else capIdx.push(a, b, c, b, d, c)
      }
    }

    const cap = new BufferGeometry()
    cap.setAttribute('position', new BufferAttribute(capPos, 3))
    cap.setAttribute('uv', new BufferAttribute(capUv, 2))
    cap.setAttribute('color', new BufferAttribute(capCol, 3))
    cap.setIndex(capIdx)
    weldSeamlessNormals(cap)
    return cap
  }

  const leftCap = buildEndCap(false)
  const rightCap = buildEndCap(true)
  const barkParts: BufferGeometry[] = [barkGeo]
  const capParts: BufferGeometry[] = [leftCap, rightCap]

  // Optional sawn side knot stub (flared bark collar + tiny concentric-ring cut face!)
  if (withKnotStub) {
    const stub = buildFlutedRootTrunk({
      height: knotLength + radius * 0.38,
      bottomRadius: knotRadius * 1.15,
      topRadius: knotRadius * 0.88,
      rootCount: 4,
      rootSpread: 0.36,
      rootHeight: 0.42,
      fluteDepth: fluteDepth * 0.65,
      radialSegments: 20,
      heightSegments: 8,
      withTopCap: true,
      topBevel: 0.16,
      closeBottom: false,
      barkColor,
      barkGrooveColor,
      cutWoodColor,
      aoStrength,
      seed: seed + 137,
    })

    const kx = knotOffset * length
    const kU = clamp01((kx - leftEndX) / length)
    const kBowY = Math.sin(kU * Math.PI) * bend * length
    const kBaseR = lerp(radius, radius * taper, kU) * 0.62
    const kCy = baseCenterY + kBowY
    const cosK = Math.cos(knotAngle)
    const sinK = Math.sin(knotAngle)
    // Slight natural forward tilt along log axis
    const tiltZ = -0.22

    const transformStubGeo = (g: BufferGeometry) => {
      g.rotateZ(tiltZ)
      g.rotateX(knotAngle)
      g.translate(kx, kCy + cosK * kBaseR, sinK * kBaseR)
      weldSeamlessNormals(g)
    }

    transformStubGeo(stub.barkGeometry)
    barkParts.push(stub.barkGeometry)
    if (stub.capGeometry) {
      transformStubGeo(stub.capGeometry)
      capParts.push(stub.capGeometry)
    }
  }

  barkGeo = mergeClayGeometries(barkParts)
  const capGeo = mergeClayGeometries(capParts)
  for (const p of barkParts) if (p !== barkGeo) p.dispose()
  for (const p of capParts) p.dispose()

  // Ground cleanly so lowest bark point rests on y = 0
  barkGeo.computeBoundingBox()
  capGeo.computeBoundingBox()
  const minY = Math.min(
    barkGeo.boundingBox?.min.y ?? 0,
    capGeo.boundingBox?.min.y ?? 0,
  )
  if (Number.isFinite(minY) && Math.abs(minY) > 1e-6) {
    barkGeo.translate(0, -minY, 0)
    capGeo.translate(0, -minY, 0)
    barkGeo.computeBoundingBox()
    barkGeo.computeBoundingSphere()
    capGeo.computeBoundingBox()
    capGeo.computeBoundingSphere()
  }

  return {
    barkGeometry: barkGeo,
    capGeometry: capGeo,
    length,
    radius,
  }
}
