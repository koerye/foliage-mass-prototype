import {
  CanvasTexture,
  ClampToEdgeWrapping,
  DataTexture,
  NoColorSpace,
  RGBAFormat,
  RepeatWrapping,
  SRGBColorSpace,
  type Texture,
} from 'three'

export interface UnderwaterTextureSet {
  map?: Texture
  normalMap: Texture
  roughnessMap?: Texture
}

const cache = new Map<string, UnderwaterTextureSet>()

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / Math.max(1e-6, edge1 - edge0))
  return t * t * (3 - 2 * t)
}

function makeRng(seed: number): () => number {
  let s = (seed >>> 0) || 1
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

function hash2i(ix: number, iy: number, seed: number): number {
  let h = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0
  h = ((h ^ (h >>> 13)) * 1274126177) | 0
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function periodicNoise(u: number, v: number, px: number, py: number, seed: number): number {
  const x = u * px
  const y = v * py
  const ix0 = Math.floor(x)
  const iy0 = Math.floor(y)
  const fx = x - ix0
  const fy = y - iy0
  const sx = fx * fx * (3 - 2 * fx)
  const sy = fy * fy * (3 - 2 * fy)
  const wx0 = ((ix0 % px) + px) % px
  const wx1 = (wx0 + 1) % px
  const wy0 = ((iy0 % py) + py) % py
  const wy1 = (wy0 + 1) % py
  const n00 = hash2i(wx0, wy0, seed)
  const n10 = hash2i(wx1, wy0, seed)
  const n01 = hash2i(wx0, wy1, seed)
  const n11 = hash2i(wx1, wy1, seed)
  const nx0 = n00 + (n10 - n00) * sx
  const nx1 = n01 + (n11 - n01) * sx
  return nx0 + (nx1 - nx0) * sy
}

function makeRgbaTexture(
  bytes: Uint8Array,
  width: number,
  height: number,
  name: string,
  srgb: boolean,
  clampT = false,
): Texture {
  const wrapS = RepeatWrapping
  const wrapT = clampT ? ClampToEdgeWrapping : RepeatWrapping
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (ctx) {
      const img = ctx.createImageData(width, height)
      img.data.set(bytes)
      ctx.putImageData(img, 0, 0)
      const tex = new CanvasTexture(canvas)
      tex.colorSpace = srgb ? SRGBColorSpace : NoColorSpace
      tex.wrapS = wrapS
      tex.wrapT = wrapT
      tex.anisotropy = 8
      tex.generateMipmaps = true
      tex.name = name
      tex.userData.rawRgba = { bytes, width, height }
      return tex
    }
  }
  const tex = new DataTexture(bytes, width, height, RGBAFormat)
  tex.colorSpace = srgb ? SRGBColorSpace : NoColorSpace
  tex.flipY = true
  tex.wrapS = wrapS
  tex.wrapT = wrapT
  tex.needsUpdate = true
  tex.name = name
  tex.userData.rawRgba = { bytes, width, height }
  return tex
}

interface PoreSpec {
  cu: number
  cv: number
  rx: number
  ry: number
  cosA: number
  sinA: number
  depth: number
}

/**
 * Tube sponge PBR textures:
 * - map (SRGBColorSpace): neutral near-white base with smoothstep dark-tinted oval pores (r_y/r_x ≈ 1.6)
 *   confined to v ∈ [0.03, 0.85]; v ∈ [0.88, 1.0] is 100% pore-free for beveled rim lip & inner cavity.
 * - normalMap (NoColorSpace): analytical smoothstep pore normals with nz > 0.65 everywhere.
 * - roughnessMap (NoColorSpace): R=G=roughness, B=0 (metalness=0).
 */
export function getUnderwaterSpongeTextures(poreStrength = 0.78, seed = 101): UnderwaterTextureSet {
  const safeSeed = Number.isFinite(seed) ? Math.round(seed) : 101
  const qStrength = Math.round(clamp01(poreStrength) * 20) / 20
  const key = `sponge:${qStrength.toFixed(2)}:${safeSeed}`
  const existing = cache.get(key)
  if (existing) return existing

  const w = 256
  const h = 256
  const nPixels = w * h
  const mapBytes = new Uint8Array(nPixels * 4)
  const normBytes = new Uint8Array(nPixels * 4)
  const roughBytes = new Uint8Array(nPixels * 4)

  // Deterministic staggered oval pore layout in v ∈ [0.07, 0.81]
  const rng = makeRng(safeSeed * 97 + 13)
  const pores: PoreSpec[] = []
  const cols = 7
  const rows = 6
  for (let ir = 0; ir < rows; ir++) {
    for (let ic = 0; ic < cols; ic++) {
      if (rng() < 0.14) continue
      const cu = (ic + 0.25 + 0.5 * rng() + (ir % 2) * 0.35) / cols
      const cuWrapped = cu - Math.floor(cu)
      const cv = 0.08 + ((ir + 0.25 + 0.5 * rng()) / rows) * 0.72
      const rx = 0.022 + rng() * 0.014
      const ry = rx * (1.52 + rng() * 0.32) // r_y / r_x ≈ 1.52..1.84 (crisp vertical ovals)
      let overlap = false
      for (const op of pores) {
        let du = cuWrapped - op.cu
        du -= Math.round(du)
        const dv = cv - op.cv
        const sx = du / (rx + op.rx + 0.015)
        const sy = dv / (ry + op.ry + 0.015)
        if (sx * sx + sy * sy < 1.0) {
          overlap = true
          break
        }
      }
      if (overlap) continue
      const ang = (rng() - 0.5) * 0.28
      pores.push({
        cu: cuWrapped,
        cv,
        rx,
        ry,
        cosA: Math.cos(ang),
        sinA: Math.sin(ang),
        depth: 0.78 + rng() * 0.22,
      })
    }
  }

  for (let py = 0; py < h; py++) {
    // Canvas/DataTexture with flipY=true: py=0 is v=1 (top), py=h-1 is v=0 (bottom)
    const v = 1 - (py + 0.5) / h
    // Keep v ∈ [0.88, 1.0] 100% pore-free for beveled lip, inner cavity, and floor
    const topFade = 1 - smoothstep(0.81, 0.875, v)
    const botFade = smoothstep(0.015, 0.055, v)
    const poreMask = topFade * botFade

    for (let px = 0; px < w; px++) {
      const u = (px + 0.5) / w
      const idx = (py * w + px) * 4

      let maxP = 0
      let dhDu = 0
      let dhDv = 0

      if (poreMask > 0.001 && qStrength > 0.001) {
        for (let i = 0; i < pores.length; i++) {
          const p = pores[i]
          let du = u - p.cu
          du -= Math.round(du) // periodic horizontal wrap
          const dv = v - p.cv
          if (Math.abs(du) > p.rx * 1.4 || Math.abs(dv) > p.ry * 1.4) continue
          const rxRot = (du * p.cosA + dv * p.sinA) / p.rx
          const ryRot = (-du * p.sinA + dv * p.cosA) / p.ry
          const d2 = rxRot * rxRot + ryRot * ryRot
          if (d2 >= 1.0) continue
          const d = Math.sqrt(d2 + 1e-8)
          const t = clamp01((1.0 - d) / 0.44)
          const pVal = t * t * (3.0 - 2.0 * t) * p.depth
          if (pVal > maxP) {
            maxP = pVal
          }
          if (d > 1e-4 && t < 1.0) {
            const dpDt = (6.0 * t * (1.0 - t) / 0.44) * p.depth
            const ddDrx = rxRot / (d * p.rx)
            const ddDry = ryRot / (d * p.ry)
            const ddDu = ddDrx * p.cosA - ddDry * p.sinA
            const ddDv = ddDrx * p.sinA + ddDry * p.cosA
            dhDu += dpDt * ddDu
            dhDv += dpDt * ddDv
          }
        }
      }

      // Subtle organic sponge micro-grain outside pores
      const grain = (periodicNoise(u, v, 24, 24, safeSeed + 5) - 0.5) * 0.03
      const pEff = clamp01(maxP * poreMask * qStrength)

      // Neutral near-white albedo (#f9fbfd) darkened to #485464 inside pores so vertex colors dye cleanly
      const baseAlbedo = 0.975 + grain * 0.4
      const poreToneR = 0.24
      const poreToneG = 0.28
      const poreToneB = 0.34
      const rCol = clamp01(baseAlbedo * (1 - 0.78 * pEff) + poreToneR * 0.78 * pEff)
      const gCol = clamp01(baseAlbedo * (1 - 0.78 * pEff) + poreToneG * 0.78 * pEff)
      const bCol = clamp01(baseAlbedo * (1 - 0.78 * pEff) + poreToneB * 0.78 * pEff)

      mapBytes[idx] = Math.round(rCol * 255)
      mapBytes[idx + 1] = Math.round(gCol * 255)
      mapBytes[idx + 2] = Math.round(bCol * 255)
      mapBytes[idx + 3] = 255

      // Analytical normal with guaranteed nz > 0.65 (zero negative Z normals)
      const scale = 0.0085 * poreMask * qStrength
      let nx = -dhDu * scale
      let ny = -dhDv * scale
      let nz = 1.0
      const len = Math.hypot(nx, ny, nz)
      nx /= len
      ny /= len
      nz /= len
      if (nz < 0.68) {
        const horiz = Math.hypot(nx, ny)
        const targetHoriz = Math.sqrt(1 - 0.68 * 0.68)
        if (horiz > 1e-6) {
          nx = (nx / horiz) * targetHoriz
          ny = (ny / horiz) * targetHoriz
        }
        nz = 0.68
      }
      normBytes[idx] = Math.round((0.5 + 0.5 * nx) * 255)
      normBytes[idx + 1] = Math.round((0.5 + 0.5 * ny) * 255)
      normBytes[idx + 2] = Math.round((0.5 + 0.5 * nz) * 255)
      normBytes[idx + 3] = 255

      // Roughness map: B=0 (metalness=0), G=roughness multiplier (wall ~0.88, pore pit ~1.0)
      const roughVal = clamp01(0.86 + 0.14 * pEff + grain * 0.3)
      const rByte = Math.round(roughVal * 255)
      roughBytes[idx] = rByte
      roughBytes[idx + 1] = rByte
      roughBytes[idx + 2] = 0
      roughBytes[idx + 3] = 255
    }
  }

  const set: UnderwaterTextureSet = {
    map: makeRgbaTexture(mapBytes, w, h, 'UnderwaterSpongePoreMap', true, true),
    normalMap: makeRgbaTexture(normBytes, w, h, 'UnderwaterSpongeNormalMap', false, true),
    roughnessMap: makeRgbaTexture(roughBytes, w, h, 'UnderwaterSpongeRoughnessMap', false, true),
  }
  cache.set(key, set)
  return set
}

/**
 * Branching coral PBR textures: micro-dimple normalMap + roughnessMap (no milky albedo map washout).
 */
export function getUnderwaterCoralTextures(seed = 203): UnderwaterTextureSet {
  const key = `coral:${seed}`
  const existing = cache.get(key)
  if (existing) return existing

  const w = 256
  const h = 256
  const nPixels = w * h
  const normBytes = new Uint8Array(nPixels * 4)
  const roughBytes = new Uint8Array(nPixels * 4)

  const heightField = new Float32Array(nPixels)
  for (let py = 0; py < h; py++) {
    const v = 1 - (py + 0.5) / h
    for (let px = 0; px < w; px++) {
      const u = (px + 0.5) / w
      const n1 = periodicNoise(u, v, 18, 18, seed)
      const n2 = periodicNoise(u, v, 36, 36, seed + 31)
      // Organic polyp micro-dimples
      const dimple = smoothstep(0.32, 0.72, n1 * 0.65 + n2 * 0.35)
      heightField[py * w + px] = dimple
    }
  }

  for (let py = 0; py < h; py++) {
    const pyU = (py - 1 + h) % h
    const pyD = (py + 1) % h
    for (let px = 0; px < w; px++) {
      const pxL = (px - 1 + w) % w
      const pxR = (px + 1) % w
      const idx = (py * w + px) * 4

      const hL = heightField[py * w + pxL]
      const hR = heightField[py * w + pxR]
      const hU = heightField[pyU * w + px]
      const hD = heightField[pyD * w + px]
      // Note pyU is higher v, pyD is lower v (flipY=true canvas coordinates)
      const dhDu = (hR - hL) * 0.5
      const dhDv = (hU - hD) * 0.5
      let nx = -dhDu * 0.85
      let ny = -dhDv * 0.85
      let nz = 1.0
      const len = Math.hypot(nx, ny, nz)
      nx /= len
      ny /= len
      nz /= len

      normBytes[idx] = Math.round((0.5 + 0.5 * nx) * 255)
      normBytes[idx + 1] = Math.round((0.5 + 0.5 * ny) * 255)
      normBytes[idx + 2] = Math.round((0.5 + 0.5 * nz) * 255)
      normBytes[idx + 3] = 255

      const dimp = heightField[py * w + px]
      const rByte = Math.round(clamp01(0.84 + 0.16 * (1 - dimp)) * 255)
      roughBytes[idx] = rByte
      roughBytes[idx + 1] = rByte
      roughBytes[idx + 2] = 0
      roughBytes[idx + 3] = 255
    }
  }

  const set: UnderwaterTextureSet = {
    normalMap: makeRgbaTexture(normBytes, w, h, 'UnderwaterCoralNormalMap', false, false),
    roughnessMap: makeRgbaTexture(roughBytes, w, h, 'UnderwaterCoralRoughnessMap', false, false),
  }
  cache.set(key, set)
  return set
}

/**
 * Kelp ribbon PBR textures: subtle longitudinal striations normalMap + wet waxy sheen roughnessMap.
 */
export function getUnderwaterKelpTextures(seed = 307): UnderwaterTextureSet {
  const key = `kelp:${seed}`
  const existing = cache.get(key)
  if (existing) return existing

  const w = 128
  const h = 256
  const nPixels = w * h
  const normBytes = new Uint8Array(nPixels * 4)
  const roughBytes = new Uint8Array(nPixels * 4)

  const heightField = new Float32Array(nPixels)
  for (let py = 0; py < h; py++) {
    const v = 1 - (py + 0.5) / h
    for (let px = 0; px < w; px++) {
      const u = (px + 0.5) / w
      // Fine longitudinal blade veins + gentle organic ripple
      const striation = periodicNoise(u, v, 24, 4, seed)
      const ripple = periodicNoise(u, v, 8, 14, seed + 17)
      heightField[py * w + px] = striation * 0.65 + ripple * 0.35
    }
  }

  for (let py = 0; py < h; py++) {
    const pyU = (py - 1 + h) % h
    const pyD = (py + 1) % h
    for (let px = 0; px < w; px++) {
      const pxL = (px - 1 + w) % w
      const pxR = (px + 1) % w
      const idx = (py * w + px) * 4

      const dhDu = (heightField[py * w + pxR] - heightField[py * w + pxL]) * 0.5
      const dhDv = (heightField[pyU * w + px] - heightField[pyD * w + px]) * 0.5
      let nx = -dhDu * 0.55
      let ny = -dhDv * 0.35
      let nz = 1.0
      const len = Math.hypot(nx, ny, nz)
      nx /= len
      ny /= len
      nz /= len

      normBytes[idx] = Math.round((0.5 + 0.5 * nx) * 255)
      normBytes[idx + 1] = Math.round((0.5 + 0.5 * ny) * 255)
      normBytes[idx + 2] = Math.round((0.5 + 0.5 * nz) * 255)
      normBytes[idx + 3] = 255

      const hv = heightField[py * w + px]
      const rByte = Math.round(clamp01(0.78 + 0.22 * hv) * 255)
      roughBytes[idx] = rByte
      roughBytes[idx + 1] = rByte
      roughBytes[idx + 2] = 0
      roughBytes[idx + 3] = 255
    }
  }

  const set: UnderwaterTextureSet = {
    normalMap: makeRgbaTexture(normBytes, w, h, 'UnderwaterKelpNormalMap', false, false),
    roughnessMap: makeRgbaTexture(roughBytes, w, h, 'UnderwaterKelpRoughnessMap', false, false),
  }
  cache.set(key, set)
  return set
}

/**
 * Shared underwater base (pebbles / sand-mound) PBR textures:
 * neutral mineral-speckled map (SRGBColorSpace, tinted by vertex colors) + subtle grain normalMap.
 */
export function getUnderwaterBaseTextures(style: 'pebbles' | 'sand-mound', seed = 409): UnderwaterTextureSet {
  const key = `base:${style}:${seed}`
  const existing = cache.get(key)
  if (existing) return existing

  const w = 256
  const h = 256
  const nPixels = w * h
  const mapBytes = new Uint8Array(nPixels * 4)
  const normBytes = new Uint8Array(nPixels * 4)
  const roughBytes = new Uint8Array(nPixels * 4)
  const heightField = new Float32Array(nPixels)

  const freq = style === 'sand-mound' ? 42 : 28
  for (let py = 0; py < h; py++) {
    const v = 1 - (py + 0.5) / h
    for (let px = 0; px < w; px++) {
      const u = (px + 0.5) / w
      const idx = (py * w + px) * 4

      const nMacro = periodicNoise(u, v, 8, 8, seed)
      const nGrain = periodicNoise(u, v, freq, freq, seed + 19)
      const nMicro = periodicNoise(u, v, freq * 2, freq * 2, seed + 53)
      heightField[py * w + px] = nGrain * 0.65 + nMicro * 0.35

      let lum = 0.90 + (nMacro - 0.5) * 0.08
      if (nGrain < 0.24) {
        lum -= (0.24 - nGrain) * (style === 'sand-mound' ? 0.55 : 0.72)
      } else if (nMicro > 0.78) {
        lum += (nMicro - 0.78) * 0.35
      }
      const b = Math.round(clamp01(lum) * 255)
      mapBytes[idx] = b
      mapBytes[idx + 1] = b
      mapBytes[idx + 2] = b
      mapBytes[idx + 3] = 255

      const rByte = Math.round(clamp01(style === 'sand-mound' ? 0.88 + 0.12 * nGrain : 0.76 + 0.22 * (1 - nGrain)) * 255)
      roughBytes[idx] = rByte
      roughBytes[idx + 1] = rByte
      roughBytes[idx + 2] = 0
      roughBytes[idx + 3] = 255
    }
  }

  for (let py = 0; py < h; py++) {
    const pyU = (py - 1 + h) % h
    const pyD = (py + 1) % h
    for (let px = 0; px < w; px++) {
      const pxL = (px - 1 + w) % w
      const pxR = (px + 1) % w
      const idx = (py * w + px) * 4
      const dhDu = (heightField[py * w + pxR] - heightField[py * w + pxL]) * 0.5
      const dhDv = (heightField[pyU * w + px] - heightField[pyD * w + px]) * 0.5
      const amp = style === 'sand-mound' ? 0.65 : 0.45
      let nx = -dhDu * amp
      let ny = -dhDv * amp
      let nz = 1.0
      const len = Math.hypot(nx, ny, nz)
      nx /= len
      ny /= len
      nz /= len
      normBytes[idx] = Math.round((0.5 + 0.5 * nx) * 255)
      normBytes[idx + 1] = Math.round((0.5 + 0.5 * ny) * 255)
      normBytes[idx + 2] = Math.round((0.5 + 0.5 * nz) * 255)
      normBytes[idx + 3] = 255
    }
  }

  const set: UnderwaterTextureSet = {
    map: makeRgbaTexture(mapBytes, w, h, `UnderwaterBaseMap_${style}`, true, false),
    normalMap: makeRgbaTexture(normBytes, w, h, `UnderwaterBaseNormal_${style}`, false, false),
    roughnessMap: makeRgbaTexture(roughBytes, w, h, `UnderwaterBaseRough_${style}`, false, false),
  }
  cache.set(key, set)
  return set
}
