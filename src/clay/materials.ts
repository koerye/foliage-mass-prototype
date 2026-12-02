import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshStandardMaterial,
  NoColorSpace,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
  Vector2,
} from 'three'
import { clamp, clamp01, hexToSrgbRgb01, lerp, mulberry32, smoothstep } from './geometry-kit'
import { CLAY_PALETTE, type ClayAssetSpec } from './spec'

// ============================================================================
// Deterministic Seamless Periodic 2D Noise (Pure TS, Zero DOM Dependency)
// ============================================================================

function hash2Periodic(ix: number, iy: number, period: number, seed: number): number {
  const px = ((ix % period) + period) % period
  const py = ((iy % period) + period) % period
  let h = Math.imul(px | 0, 374761393)
  h = (h + Math.imul(py | 0, 668265263)) | 0
  h = (h + Math.imul(seed | 0, 1442695041)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h = h ^ (h >>> 16)
  return (h >>> 0) / 4294967295
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10)
}

function periodicNoise2(u: number, v: number, period: number, seed: number): number {
  const x = u * period
  const y = v * period
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = fade(x - ix)
  const fy = fade(y - iy)

  const n00 = hash2Periodic(ix, iy, period, seed)
  const n10 = hash2Periodic(ix + 1, iy, period, seed)
  const n01 = hash2Periodic(ix, iy + 1, period, seed)
  const n11 = hash2Periodic(ix + 1, iy + 1, period, seed)

  const nx0 = n00 + (n10 - n00) * fx
  const nx1 = n01 + (n11 - n01) * fx
  return nx0 + (nx1 - nx0) * fy
}

function periodicFbm2(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0
  let amp = 1
  let norm = 0
  let period = Math.max(2, Math.round(basePeriod))
  for (let o = 0; o < octaves; o++) {
    sum += amp * periodicNoise2(u, v, period, seed + o * 97)
    norm += amp
    period *= 2
    amp *= 0.5
  }
  return norm > 0 ? sum / norm : 0.5
}

function finalizeDataTexture(
  data: Uint8Array,
  size: number,
  opts: {
    name: string
    srgb: boolean
    repeat: boolean
  },
): DataTexture {
  const tex = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType)
  tex.name = opts.name
  tex.colorSpace = opts.srgb ? SRGBColorSpace : NoColorSpace
  tex.wrapS = opts.repeat ? RepeatWrapping : ClampToEdgeWrapping
  tex.wrapT = opts.repeat ? RepeatWrapping : ClampToEdgeWrapping
  tex.flipY = false
  tex.generateMipmaps = true
  tex.minFilter = LinearMipmapLinearFilter
  tex.magFilter = LinearFilter
  tex.userData.rawRgba = { bytes: data, width: size, height: size }
  tex.needsUpdate = true
  return tex
}

function heightFieldToNormalRgba(
  heights: Float32Array,
  size: number,
  slopeScale: number,
  wrap: boolean,
): Uint8Array {
  const out = new Uint8Array(size * size * 4)
  const sample = (x: number, y: number): number => {
    const sx = wrap ? ((x % size) + size) % size : clamp(x, 0, size - 1)
    const sy = wrap ? ((y % size) + size) % size : clamp(y, 0, size - 1)
    return heights[sy * size + sx]
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const hL = sample(x - 1, y)
      const hR = sample(x + 1, y)
      const hD = sample(x, y - 1)
      const hU = sample(x, y + 1)

      const dx = (hR - hL) * 0.5 * slopeScale
      const dy = (hU - hD) * 0.5 * slopeScale

      // OpenGL tangent-space normal (+Y up, glTF 2.0 standard)
      let nx = -dx
      let ny = -dy
      let nz = 1.0
      const invLen = 1 / Math.hypot(nx, ny, nz)
      nx *= invLen
      ny *= invLen
      nz *= invLen

      const o = (y * size + x) * 4
      out[o] = Math.round(clamp01(nx * 0.5 + 0.5) * 255)
      out[o + 1] = Math.round(clamp01(ny * 0.5 + 0.5) * 255)
      out[o + 2] = Math.round(clamp01(nz * 0.5 + 0.5) * 255)
      out[o + 3] = 255
    }
  }
  return out
}

// ============================================================================
// Procedural Soft-Clay Micro-Grain Normal & Roughness DataTextures (256px)
// ============================================================================

/**
 * Generates a deterministic, seamlessly tileable 256×256 OpenGL normal DataTexture
 * capturing velvety hand-smoothed matte polymer-clay micro-grain (zero DOM dependency).
 */
export function createClayNormalTexture(size = 256, seed = 101, strength = 1.65): DataTexture {
  const dim = clamp(Math.round(size), 64, 512)
  const heights = new Float32Array(dim * dim)

  for (let y = 0; y < dim; y++) {
    const v = y / dim
    for (let x = 0; x < dim; x++) {
      const u = x / dim
      const macro = periodicFbm2(u, v, 4, 2, seed) * 0.45
      const medium = periodicFbm2(u, v, 12, 2, seed + 313) * 0.35
      const fine = periodicNoise2(u, v, 36, seed + 709) * 0.20
      heights[y * dim + x] = macro + medium + fine
    }
  }

  const rgba = heightFieldToNormalRgba(heights, dim, strength, true)
  return finalizeDataTexture(rgba, dim, {
    name: 'ClayMicroGrain_Normal',
    srgb: false,
    repeat: true,
  })
}

/**
 * Generates a deterministic, seamlessly tileable 256×256 glTF-compliant roughness DataTexture.
 * Packs R=255 (neutral AO), G=[234..255] (matte clay micro-roughness), B=0 (metalness=0), A=255.
 */
export function createClayRoughnessTexture(size = 256, seed = 202): DataTexture {
  const dim = clamp(Math.round(size), 64, 512)
  const data = new Uint8Array(dim * dim * 4)

  for (let y = 0; y < dim; y++) {
    const v = y / dim
    for (let x = 0; x < dim; x++) {
      const u = x / dim
      const n = periodicFbm2(u, v, 6, 3, seed)
      const grain = periodicNoise2(u, v, 32, seed + 521)
      const roughFactor = clamp(0.918 + n * 0.058 + grain * 0.024, 0.90, 1.0)
      const gByte = Math.round(roughFactor * 255)

      const o = (y * dim + x) * 4
      data[o] = 255
      data[o + 1] = gByte
      data[o + 2] = 0
      data[o + 3] = 255
    }
  }

  return finalizeDataTexture(data, dim, {
    name: 'ClayMicroGrain_Roughness',
    srgb: false,
    repeat: true,
  })
}

// ============================================================================
// Procedural Carved Sinuous Vertical Clay-Bark Albedo + Normal DataTextures
// ============================================================================

export interface ClayTexturePair {
  map: DataTexture
  normalMap: DataTexture
}

/**
 * Generates a rich seamless 256×256 carved sinuous vertical clay-bark Albedo + Normal
 * DataTexture pair. The albedo is white-anchored for `vertexColors: true` (preserving warm
 * chestnut midtones without double-darkening while lifting ridges into golden-ochre streaks
 * and carving deep umber vertical bark grooves). Pure Uint8Array, zero DOM dependency.
 */
export function createCarvedBarkTextures(size = 256, seed = 404): ClayTexturePair {
  const dim = clamp(Math.round(size), 64, 512)
  const albedo = new Uint8Array(dim * dim * 4)
  const heights = new Float32Array(dim * dim)

  const TAU = Math.PI * 2

  for (let y = 0; y < dim; y++) {
    const v = y / dim
    const sinV1 = Math.sin(v * TAU)
    const cosV2 = Math.cos(v * TAU * 2 + 0.5)

    for (let x = 0; x < dim; x++) {
      const u = x / dim

      // Calm, gentle vertical wood-grain flow (zero busy horizontal zebra squiggles!)
      const warpFlow =
        0.012 * sinV1 +
        0.006 * cosV2 +
        (periodicFbm2(u, v, 2, 2, seed + 17) - 0.5) * 0.032
      const uWarped = u + warpFlow

      // Broad, calm hand-carved vertical bark flutes (4–5 gentle ribs per tile)
      const pWave = Math.sin(uWarped * TAU * 4 + periodicNoise2(u, v, 3, seed + 41) * 0.45)
      const sWave = Math.sin((uWarped + 0.11) * TAU * 5 - 0.8) * 0.28
      const primaryRidge = clamp01((pWave + sWave) * 0.42 + 0.52)

      // Soft sculpted shallow flutes rather than harsh dark tiger stripes
      const groove = Math.pow(1 - primaryRidge, 2.3)

      // Broad warm sunlit wood warmth across rib crests
      const ridgeCrest = Math.pow(primaryRidge, 1.6) * (0.72 + 0.28 * periodicNoise2(u, v, 4, seed + 223))

      // Subtle velvety matte-clay micro-grain
      const micro = (periodicNoise2(u, v, 24, seed + 307) - 0.5) * 0.035

      const hVal = clamp01(0.76 - groove * 0.46 + ridgeCrest * 0.18 + micro)
      heights[y * dim + x] = hVal

      // Soft, luminous white-anchored clay modulation (keeps honey-chestnut trunks & stumps warm & bright!):
      //   Groove -> sRGB(186, 168, 148) (readable calm carved clay flute, zero burnt-black stripes)
      //   Mid    -> sRGB(246, 240, 232) (luminous warm clay body)
      //   Ridge  -> sRGB(255, 250, 240) (gentle sunlit golden-ochre highlight)
      let mr = lerp(246, 255, ridgeCrest)
      let mg = lerp(240, 250, ridgeCrest)
      let mb = lerp(232, 240, ridgeCrest)

      mr = lerp(mr, 186, groove) + micro * 16
      mg = lerp(mg, 168, groove) + micro * 14
      mb = lerp(mb, 148, groove) + micro * 12

      const o = (y * dim + x) * 4
      albedo[o] = Math.round(clamp(mr, 0, 255))
      albedo[o + 1] = Math.round(clamp(mg, 0, 255))
      albedo[o + 2] = Math.round(clamp(mb, 0, 255))
      albedo[o + 3] = 255
    }
  }

  const normalRgba = heightFieldToNormalRgba(heights, dim, 1.65, true)
  return {
    map: finalizeDataTexture(albedo, dim, {
      name: 'ClayCarvedBark_BaseColor',
      srgb: true,
      repeat: true,
    }),
    normalMap: finalizeDataTexture(normalRgba, dim, {
      name: 'ClayCarvedBark_Normal',
      srgb: false,
      repeat: true,
    }),
  }
}

// ============================================================================
// Procedural Foliage Sub-Clump Swirl Albedo + Normal DataTextures (256px)
// ============================================================================

/**
 * Generates a subtle seamless 256×256 organic sub-clump clay foliage swirl Albedo + Normal
 * DataTexture pair. Adds painterly hand-sculpted sub-clump depth & matte tactile relief
 * without shifting species vertex-color hues or introducing noisy grit. Pure Uint8Array.
 */
export function createFoliageSwirlTextures(size = 256, seed = 505): ClayTexturePair {
  const dim = clamp(Math.round(size), 64, 512)
  const albedo = new Uint8Array(dim * dim * 4)
  const heights = new Float32Array(dim * dim)

  for (let y = 0; y < dim; y++) {
    const v = y / dim
    for (let x = 0; x < dim; x++) {
      const u = x / dim

      // Gentle domain-warped organic clay swirl eddies (periodic in [0..1] -> seamless!)
      const wX = (periodicFbm2(u, v, 3, 2, seed + 13) - 0.5) * 0.16
      const wY = (periodicFbm2(u + 0.37, v + 0.19, 3, 2, seed + 59) - 0.5) * 0.16
      const su = u + wX
      const sv = v + wY

      // Broad soft clay sub-clump pillows + secondary finger-smoothed billows + velvety grain
      const clump = periodicFbm2(su, sv, 4, 2, seed + 101)
      const swirl = periodicNoise2(su, sv, 8, seed + 193)
      const grain = periodicNoise2(u, v, 32, seed + 317)

      // Smooth pillowed clump height (broad gentle crests, soft shallow sub-clump pockets)
      const pillow = smoothstep(0.18, 0.84, clump * 0.65 + swirl * 0.35)
      const hVal = clamp01(pillow * 0.72 + grain * 0.16 + 0.12)
      heights[y * dim + x] = hVal

      // High-key gentle albedo swirl modulation (sRGB 228..255 -> velvety matte clay depth, zero dark blotches)
      const r = lerp(228, 255, pillow) + (grain - 0.5) * 5
      const g = lerp(234, 255, pillow) + (grain - 0.5) * 5
      const b = lerp(216, 250, pillow) + (grain - 0.5) * 4

      const o = (y * dim + x) * 4
      albedo[o] = Math.round(clamp(r, 0, 255))
      albedo[o + 1] = Math.round(clamp(g, 0, 255))
      albedo[o + 2] = Math.round(clamp(b, 0, 255))
      albedo[o + 3] = 255
    }
  }

  const normalRgba = heightFieldToNormalRgba(heights, dim, 1.45, true)
  return {
    map: finalizeDataTexture(albedo, dim, {
      name: 'ClayFoliageSwirl_BaseColor',
      srgb: true,
      repeat: true,
    }),
    normalMap: finalizeDataTexture(normalRgba, dim, {
      name: 'ClayFoliageSwirl_Normal',
      srgb: false,
      repeat: true,
    }),
  }
}

// ============================================================================
// Procedural Cut-Wood Concentric Growth-Ring Albedo + Normal DataTextures
// ============================================================================

export interface CutWoodTextureOptions {
  /** Texture resolution (default 256) */
  size?: number
  /** Number of crisp concentric growth rings (2..10, default 5) */
  rings?: number
  /** Pale cream heartwood color hex (default CLAY_PALETTE.cutWood '#e6bc85') */
  cutWoodColor?: string
  /** Warm tan growth-ring pigment hex (default CLAY_PALETTE.cutWoodRing '#b7834c') */
  ringColor?: string
  /** Deterministic seed (default 303) */
  seed?: number
}

export interface CutWoodTexturePair {
  map: DataTexture
  normalMap: DataTexture
}

/**
 * Generates crisp, organic 256×256 concentric tree-ring albedo + subtle carved-groove
 * normal DataTextures for planar radial-UV stump & log top caps (zero DOM dependency).
 */
export function createCutWoodTextures(opts: CutWoodTextureOptions = {}): CutWoodTexturePair {
  const dim = clamp(Math.round(opts.size ?? 256), 64, 512)
  const rings = clamp(Math.round(opts.rings ?? 5), 2, 10)
  const cutWoodHex = opts.cutWoodColor ?? CLAY_PALETTE.cutWood
  const ringHex = opts.ringColor ?? CLAY_PALETTE.cutWoodRing
  const seed = opts.seed ?? 303

  const [baseR, baseG, baseB] = hexToSrgbRgb01(cutWoodHex, CLAY_PALETTE.cutWood)
  const [ringR, ringG, ringB] = hexToSrgbRgb01(ringHex, CLAY_PALETTE.cutWoodRing)

  const hiR = clamp01(baseR * 1.07 + 0.025)
  const hiG = clamp01(baseG * 1.06 + 0.020)
  const hiB = clamp01(baseB * 1.04 + 0.015)

  const albedo = new Uint8Array(dim * dim * 4)
  const heights = new Float32Array(dim * dim)

  const pithX = 0.512
  const pithY = 0.488
  const p1 = (seed % 37) * 0.17
  const p2 = ((seed * 3) % 53) * 0.19

  for (let y = 0; y < dim; y++) {
    const v = (y + 0.5) / dim
    for (let x = 0; x < dim; x++) {
      const u = (x + 0.5) / dim
      const dx = u - pithX
      const dy = v - pithY
      const dist = Math.hypot(dx, dy)
      const ang = Math.atan2(dy, dx)

      const wobble =
        0.012 * Math.sin(ang * 2 + p1) +
        0.008 * Math.cos(ang * 3 - p2) +
        0.005 * Math.sin(ang * 5 + p1 * 1.7) +
        (periodicNoise2(u, v, 8, seed + 19) - 0.5) * 0.016

      const rNorm = clamp01((dist + wobble * smoothstep(0.02, 0.22, dist)) / 0.485)

      const ringCoord = rNorm * rings
      const frac = ringCoord - Math.floor(ringCoord)
      const distToRing = Math.abs(frac - 0.58)
      const ringLine = smoothstep(0.145, 0.028, distToRing) * smoothstep(0.03, 0.12, rNorm) * smoothstep(0.99, 0.91, rNorm)

      const pithSpot = smoothstep(0.085, 0.015, rNorm) * 0.55
      const bandTone = Math.sin(ringCoord * Math.PI * 2) * 0.5 + 0.5
      const radialRay = (Math.sin(ang * 19 + p1) * 0.5 + 0.5) * 0.035 * smoothstep(0.15, 0.75, rNorm)
      const micro = (periodicNoise2(u, v, 24, seed + 83) - 0.5) * 0.045
      const rimShade = smoothstep(0.84, 1.0, rNorm) * 0.36

      const lineStrength = clamp01(ringLine * 0.78 + pithSpot * 0.52 + rimShade)

      const woodR = lerp(baseR, hiR, bandTone * 0.55) + micro - radialRay
      const woodG = lerp(baseG, hiG, bandTone * 0.55) + micro - radialRay
      const woodB = lerp(baseB, hiB, bandTone * 0.55) + micro * 0.8 - radialRay

      const outR = clamp01(lerp(woodR, ringR, lineStrength))
      const outG = clamp01(lerp(woodG, ringG, lineStrength))
      const outB = clamp01(lerp(woodB, ringB, lineStrength))

      const o = (y * dim + x) * 4
      albedo[o] = Math.round(outR * 255)
      albedo[o + 1] = Math.round(outG * 255)
      albedo[o + 2] = Math.round(outB * 255)
      albedo[o + 3] = 255

      heights[y * dim + x] = 0.65 - ringLine * 0.36 - pithSpot * 0.18 + micro * 0.8
    }
  }

  const normalRgba = heightFieldToNormalRgba(heights, dim, 2.2, false)

  return {
    map: finalizeDataTexture(albedo, dim, {
      name: `ClayCutWood_BaseColor_r${rings}`,
      srgb: true,
      repeat: false,
    }),
    normalMap: finalizeDataTexture(normalRgba, dim, {
      name: `ClayCutWood_Normal_r${rings}`,
      srgb: false,
      repeat: false,
    }),
  }
}

// ============================================================================
// Procedural Birch Bark, Mushroom Cap/Stalk & Cattail Velvet DataTextures
// ============================================================================

/**
 * Generates a seamless 256×256 matte cream-white birch bark Albedo + Normal DataTexture pair
 * (`#eee7d9` luminous papery ivory base with crisp staggered dark `#3c3229` horizontal lenticel
 * bands and gentle clay micro-grain). Pure Uint8Array, zero DOM dependency.
 */
export function createBirchBarkTextures(size = 256, seed = 606): ClayTexturePair {
  const dim = clamp(Math.round(size), 64, 512)
  const albedo = new Uint8Array(dim * dim * 4)
  const heights = new Float32Array(dim * dim)

  const rand = mulberry32(seed * 4127 + 29)

  // Deterministic staggered horizontal dark birch lenticel dashes (wraps seamlessly in u & v)
  interface BirchBand {
    u0: number
    v0: number
    halfW: number
    halfH: number
    darkness: number
  }
  const bands: BirchBand[] = []
  const rowCount = 12
  for (let r = 0; r < rowCount; r++) {
    const dashesInRow = 2 + Math.floor(rand() * 2) // 2..3 dashes per horizontal tier
    for (let d = 0; d < dashesInRow; d++) {
      const u0 = (d / dashesInRow + rand() * (0.65 / dashesInRow)) % 1
      const v0 = ((r + 0.5 + (rand() - 0.5) * 0.42) / rowCount + 1) % 1
      const isLong = rand() < 0.38
      bands.push({
        u0,
        v0,
        halfW: isLong ? lerp(0.11, 0.21, rand()) : lerp(0.05, 0.11, rand()),
        halfH: isLong ? lerp(0.011, 0.019, rand()) : lerp(0.008, 0.014, rand()),
        darkness: lerp(0.76, 1.0, rand()),
      })
    }
  }

  const [baseR, baseG, baseB] = [248, 243, 232] // Luminous matte birch cream (pairs cleanly with white or #eee7d9 vertex colors)
  const [peelR, peelG, peelB] = [228, 219, 204] // Subtle warm papery horizontal variation
  const [markR, markG, markB] = [60, 50, 41]    // Crisp #3c3229 dark lenticel dash

  for (let y = 0; y < dim; y++) {
    const v = y / dim
    const peelBand = smoothstep(0.32, 0.72, periodicNoise2(0.15, v, 8, seed + 17))
    for (let x = 0; x < dim; x++) {
      const u = x / dim

      const grain = (periodicNoise2(u, v, 24, seed + 91) - 0.5) * 0.05
      const softCloud = periodicFbm2(u, v, 4, 2, seed + 151)

      // Evaluate closest periodic horizontal lenticel dash
      let markMask = 0
      for (let k = 0; k < bands.length; k++) {
        const b = bands[k]
        let du = Math.abs(u - b.u0)
        if (du > 0.5) du = 1 - du
        let dv = Math.abs(v - b.v0)
        if (dv > 0.5) dv = 1 - dv
        // Slight organic horizontal wobble along dash centerline
        const wobble = (periodicNoise2(u, b.v0, 6, seed + k * 13) - 0.5) * 0.006
        const nx = du / b.halfW
        const ny = Math.abs(dv + wobble) / b.halfH
        if (nx < 1.15 && ny < 1.35) {
          // Rounded tapered lenticel capsule profile
          const cap = nx * nx + ny * ny * (1 + nx * 0.45)
          const m = smoothstep(1.05, 0.28, cap) * b.darkness
          if (m > markMask) markMask = m
        }
      }

      const paperMix = clamp01(peelBand * 0.45 + (softCloud - 0.5) * 0.35)
      let cr = lerp(baseR, peelR, paperMix) + grain * 18
      let cg = lerp(baseG, peelG, paperMix) + grain * 16
      let cb = lerp(baseB, peelB, paperMix) + grain * 14

      cr = lerp(cr, markR, markMask)
      cg = lerp(cg, markG, markMask)
      cb = lerp(cb, markB, markMask)

      const o = (y * dim + x) * 4
      albedo[o] = Math.round(clamp(cr, 0, 255))
      albedo[o + 1] = Math.round(clamp(cg, 0, 255))
      albedo[o + 2] = Math.round(clamp(cb, 0, 255))
      albedo[o + 3] = 255

      // Lenticel bands recess gently into the smooth matte birch clay surface
      heights[y * dim + x] = clamp01(0.76 - markMask * 0.32 + (softCloud - 0.5) * 0.14 + grain)
    }
  }

  const normalRgba = heightFieldToNormalRgba(heights, dim, 1.55, true)
  return {
    map: finalizeDataTexture(albedo, dim, {
      name: 'ClayBirchBark_BaseColor',
      srgb: true,
      repeat: true,
    }),
    normalMap: finalizeDataTexture(normalRgba, dim, {
      name: 'ClayBirchBark_Normal',
      srgb: false,
      repeat: true,
    }),
  }
}

/**
 * Generates a seamless 256×256 matte warm terracotta-orange clay Albedo + Normal pair
 * for `Mat_Clay_MushroomCap` (`#bc6934` base with gentle organic clay mottling).
 */
export function createMushroomCapTextures(size = 256, seed = 707): ClayTexturePair {
  const dim = clamp(Math.round(size), 64, 512)
  const albedo = new Uint8Array(dim * dim * 4)
  const heights = new Float32Array(dim * dim)
  const [br, bg, bb] = hexToSrgbRgb01(CLAY_PALETTE.mushroomCap, '#bc6934')

  for (let y = 0; y < dim; y++) {
    const v = y / dim
    for (let x = 0; x < dim; x++) {
      const u = x / dim
      const mottle = periodicFbm2(u, v, 5, 3, seed)
      const grain = periodicNoise2(u, v, 28, seed + 131)
      const lift = lerp(0.92, 1.08, mottle) + (grain - 0.5) * 0.03

      const o = (y * dim + x) * 4
      albedo[o] = Math.round(clamp01(br * lift) * 255)
      albedo[o + 1] = Math.round(clamp01(bg * lift * 0.99) * 255)
      albedo[o + 2] = Math.round(clamp01(bb * lift * 0.97) * 255)
      albedo[o + 3] = 255

      heights[y * dim + x] = clamp01(0.55 + (mottle - 0.5) * 0.25 + (grain - 0.5) * 0.14)
    }
  }

  const normalRgba = heightFieldToNormalRgba(heights, dim, 1.4, true)
  return {
    map: finalizeDataTexture(albedo, dim, {
      name: 'ClayMushroomCap_BaseColor',
      srgb: true,
      repeat: true,
    }),
    normalMap: finalizeDataTexture(normalRgba, dim, {
      name: 'ClayMushroomCap_Normal',
      srgb: false,
      repeat: true,
    }),
  }
}

/**
 * Generates a seamless 256×256 matte pale cream clay Albedo + Normal pair
 * for `Mat_Clay_MushroomStalk` (`#ede4d2` base with gentle soft vertical striations).
 */
export function createMushroomStalkTextures(size = 256, seed = 808): ClayTexturePair {
  const dim = clamp(Math.round(size), 64, 512)
  const albedo = new Uint8Array(dim * dim * 4)
  const heights = new Float32Array(dim * dim)
  const [br, bg, bb] = hexToSrgbRgb01(CLAY_PALETTE.mushroomStalk, '#ede4d2')

  for (let y = 0; y < dim; y++) {
    const v = y / dim
    for (let x = 0; x < dim; x++) {
      const u = x / dim
      const rib = periodicNoise2(u, v * 0.25, 10, seed + 19)
      const grain = periodicNoise2(u, v, 28, seed + 173)
      const lift = lerp(0.95, 1.03, rib) + (grain - 0.5) * 0.025

      const o = (y * dim + x) * 4
      albedo[o] = Math.round(clamp01(br * lift) * 255)
      albedo[o + 1] = Math.round(clamp01(bg * lift) * 255)
      albedo[o + 2] = Math.round(clamp01(bb * lift) * 255)
      albedo[o + 3] = 255

      heights[y * dim + x] = clamp01(0.55 + (rib - 0.5) * 0.22 + (grain - 0.5) * 0.14)
    }
  }

  const normalRgba = heightFieldToNormalRgba(heights, dim, 1.35, true)
  return {
    map: finalizeDataTexture(albedo, dim, {
      name: 'ClayMushroomStalk_BaseColor',
      srgb: true,
      repeat: true,
    }),
    normalMap: finalizeDataTexture(normalRgba, dim, {
      name: 'ClayMushroomStalk_Normal',
      srgb: false,
      repeat: true,
    }),
  }
}

/**
 * Generates a seamless 256×256 matte cocoa velvet Albedo + Normal pair
 * for `Mat_Clay_Cattail` (`#6c4024` base with fine velvety cattail-spike stipple).
 */
export function createCattailTextures(size = 256, seed = 909): ClayTexturePair {
  const dim = clamp(Math.round(size), 64, 512)
  const albedo = new Uint8Array(dim * dim * 4)
  const heights = new Float32Array(dim * dim)
  const [br, bg, bb] = hexToSrgbRgb01(CLAY_PALETTE.cattail, '#6c4024')

  for (let y = 0; y < dim; y++) {
    const v = y / dim
    for (let x = 0; x < dim; x++) {
      const u = x / dim
      const plush = periodicFbm2(u, v, 8, 2, seed + 23)
      const fuzz = periodicNoise2(u, v, 44, seed + 211)
      const lift = lerp(0.88, 1.12, plush * 0.6 + fuzz * 0.4)

      const o = (y * dim + x) * 4
      albedo[o] = Math.round(clamp01(br * lift) * 255)
      albedo[o + 1] = Math.round(clamp01(bg * lift) * 255)
      albedo[o + 2] = Math.round(clamp01(bb * lift) * 255)
      albedo[o + 3] = 255

      heights[y * dim + x] = clamp01(0.5 + (plush - 0.5) * 0.28 + (fuzz - 0.5) * 0.34)
    }
  }

  const normalRgba = heightFieldToNormalRgba(heights, dim, 2.0, true)
  return {
    map: finalizeDataTexture(albedo, dim, {
      name: 'ClayCattail_BaseColor',
      srgb: true,
      repeat: true,
    }),
    normalMap: finalizeDataTexture(normalRgba, dim, {
      name: 'ClayCattail_Normal',
      srgb: false,
      repeat: true,
    }),
  }
}

// ============================================================================
// Shared Texture Cache & Matte Soft-Clay PBR Material Set
// ============================================================================

let sharedClayNormal: DataTexture | null = null
let sharedClayRoughness: DataTexture | null = null
let sharedBarkPair: ClayTexturePair | null = null
let sharedFoliagePair: ClayTexturePair | null = null
let sharedBirchBarkPair: ClayTexturePair | null = null
let sharedMushroomCapPair: ClayTexturePair | null = null
let sharedMushroomStalkPair: ClayTexturePair | null = null
let sharedCattailPair: ClayTexturePair | null = null
const cutWoodCache = new Map<string, CutWoodTexturePair>()

function getSharedClayMaps(): {
  normalMap: DataTexture
  roughnessMap: DataTexture
  barkPair: ClayTexturePair
  foliagePair: ClayTexturePair
  birchBarkPair: ClayTexturePair
  mushroomCapPair: ClayTexturePair
  mushroomStalkPair: ClayTexturePair
  cattailPair: ClayTexturePair
} {
  if (!sharedClayNormal) sharedClayNormal = createClayNormalTexture(256, 101, 1.65)
  if (!sharedClayRoughness) sharedClayRoughness = createClayRoughnessTexture(256, 202)
  if (!sharedBarkPair) sharedBarkPair = createCarvedBarkTextures(256, 404)
  if (!sharedFoliagePair) sharedFoliagePair = createFoliageSwirlTextures(256, 505)
  if (!sharedBirchBarkPair) sharedBirchBarkPair = createBirchBarkTextures(256, 606)
  if (!sharedMushroomCapPair) sharedMushroomCapPair = createMushroomCapTextures(256, 707)
  if (!sharedMushroomStalkPair) sharedMushroomStalkPair = createMushroomStalkTextures(256, 808)
  if (!sharedCattailPair) sharedCattailPair = createCattailTextures(256, 909)
  return {
    normalMap: sharedClayNormal,
    roughnessMap: sharedClayRoughness,
    barkPair: sharedBarkPair,
    foliagePair: sharedFoliagePair,
    birchBarkPair: sharedBirchBarkPair,
    mushroomCapPair: sharedMushroomCapPair,
    mushroomStalkPair: sharedMushroomStalkPair,
    cattailPair: sharedCattailPair,
  }
}

function getCachedCutWoodMaps(
  rings: number,
  cutWoodColor: string,
  ringColor: string,
): CutWoodTexturePair {
  const key = `${rings}|${cutWoodColor.toLowerCase()}|${ringColor.toLowerCase()}`
  let pair = cutWoodCache.get(key)
  if (!pair) {
    pair = createCutWoodTextures({
      size: 256,
      rings,
      cutWoodColor,
      ringColor,
      seed: 303 + rings * 17,
    })
    if (cutWoodCache.size >= 16) {
      const oldestKey = cutWoodCache.keys().next().value
      if (oldestKey !== undefined) {
        const old = cutWoodCache.get(oldestKey)
        old?.map.dispose()
        old?.normalMap.dispose()
        cutWoodCache.delete(oldestKey)
      }
    }
    cutWoodCache.set(key, pair)
  }
  return pair
}

/** Disposes all internally cached procedural Clay Studio DataTextures (useful for test teardown). */
export function disposeClayTextureCache(): void {
  sharedClayNormal?.dispose()
  sharedClayNormal = null
  sharedClayRoughness?.dispose()
  sharedClayRoughness = null
  sharedBarkPair?.map.dispose()
  sharedBarkPair?.normalMap.dispose()
  sharedBarkPair = null
  sharedFoliagePair?.map.dispose()
  sharedFoliagePair?.normalMap.dispose()
  sharedFoliagePair = null
  sharedBirchBarkPair?.map.dispose()
  sharedBirchBarkPair?.normalMap.dispose()
  sharedBirchBarkPair = null
  sharedMushroomCapPair?.map.dispose()
  sharedMushroomCapPair?.normalMap.dispose()
  sharedMushroomCapPair = null
  sharedMushroomStalkPair?.map.dispose()
  sharedMushroomStalkPair?.normalMap.dispose()
  sharedMushroomStalkPair = null
  sharedCattailPair?.map.dispose()
  sharedCattailPair?.normalMap.dispose()
  sharedCattailPair = null
  for (const pair of cutWoodCache.values()) {
    pair.map.dispose()
    pair.normalMap.dispose()
  }
  cutWoodCache.clear()
}

export interface ClayMaterialSet {
  /** Matte clay foliage with subtle organic sub-clump swirl albedo + normal maps */
  foliage: MeshStandardMaterial
  /** Warm chestnut clay bark with carved sinuous vertical bark albedo + normal maps */
  bark: MeshStandardMaterial
  /** Smooth velvety soft-clay bark without deep carved bark grooves (`Mat_Clay_SmoothBark`) */
  smoothBark: MeshStandardMaterial
  /** Pale cream concentric growth-ring cut-wood top discs (stumps & logs) */
  cutWood: MeshStandardMaterial
  /** Soft matte warm-gray river stone / pebbles */
  stone: MeshStandardMaterial
  /** Crisp velvety 3D clay flowers (petals + golden core via linear vertex colors) */
  flower: MeshStandardMaterial
  /** Plump matte-satin 3D clay berries / apples / fruits (`Mat_Clay_Berry`) */
  berry: MeshStandardMaterial
  /** Matte cream-white birch bark with crisp dark horizontal lenticel bands (`Mat_Clay_BirchBark`) */
  birchBark: MeshStandardMaterial
  /** Matte warm terracotta-orange mushroom cap clay (`Mat_Clay_MushroomCap`) */
  mushroomCap: MeshStandardMaterial
  /** Matte pale cream mushroom stalk clay (`Mat_Clay_MushroomStalk`) */
  mushroomStalk: MeshStandardMaterial
  /** Matte cocoa velvet cattail spike clay (`Mat_Clay_Cattail`) */
  cattail: MeshStandardMaterial
  /** Disposes all material instances (leaves shared procedural DataTexture cache intact). */
  dispose(): void
}

/**
 * Creates all 9 standard glTF-2.0-ready matte soft-clay PBR materials for a ClayAssetSpec:
 * `Mat_Clay_Foliage`, `Mat_Clay_Bark`, `Mat_Clay_CutWood`, `Mat_Clay_Stone`, `Mat_Clay_Flower`,
 * `Mat_Clay_BirchBark`, `Mat_Clay_MushroomCap`, `Mat_Clay_MushroomStalk`, `Mat_Clay_Cattail`.
 * All materials enforce `metalness: 0`, matte roughness (`0.78–0.94`), `vertexColors: true`,
 * and pure-TS seamless `DataTexture` maps (zero plastic glare, zero DOM dependency).
 */
export function createClayMaterialSet(spec: ClayAssetSpec): ClayMaterialSet {
  const {
    normalMap,
    roughnessMap,
    barkPair,
    foliagePair,
    birchBarkPair,
    mushroomCapPair,
    mushroomStalkPair,
    cattailPair,
  } = getSharedClayMaps()
  const cutWoodPair = getCachedCutWoodMaps(
    spec.stump.rings,
    spec.colors.cutWood,
    spec.colors.cutWoodRing,
  )

  const baseRough = clamp(spec.material.roughness, 0.76, 0.94)
  const grain = clamp01(spec.material.microGrain)
  const foliageNormalAmt = 0.12 + grain * 0.20
  const barkNormalAmt = 0.20 + grain * 0.24
  const stoneNormalAmt = 0.12 + grain * 0.24
  const flowerNormalAmt = 0.06 + grain * 0.14
  const cutWoodNormalAmt = 0.22 + grain * 0.24
  const birchNormalAmt = 0.14 + grain * 0.20
  const mushroomNormalAmt = 0.10 + grain * 0.18
  const cattailNormalAmt = 0.22 + grain * 0.28

  const foliage = new MeshStandardMaterial({
    name: 'Mat_Clay_Foliage',
    color: 0xffffff,
    vertexColors: true,
    metalness: 0.0,
    roughness: clamp(baseRough - 0.015, 0.78, 0.92),
    map: foliagePair.map,
    normalMap: foliagePair.normalMap,
    normalScale: new Vector2(foliageNormalAmt, foliageNormalAmt),
    roughnessMap,
    envMapIntensity: 0.50,
  })

  const bark = new MeshStandardMaterial({
    name: 'Mat_Clay_Bark',
    color: 0xffffff,
    vertexColors: true,
    metalness: 0.0,
    roughness: clamp(baseRough + 0.015, 0.78, 0.94),
    map: barkPair.map,
    normalMap: barkPair.normalMap,
    normalScale: new Vector2(barkNormalAmt, barkNormalAmt),
    roughnessMap,
    envMapIntensity: 0.48,
  })

  const smoothBark = new MeshStandardMaterial({
    name: 'Mat_Clay_SmoothBark',
    color: 0xffffff,
    vertexColors: true,
    metalness: 0.0,
    roughness: clamp(baseRough - 0.01, 0.78, 0.92),
    normalMap,
    normalScale: new Vector2(0.08 + grain * 0.14, 0.08 + grain * 0.14),
    roughnessMap,
    envMapIntensity: 0.50,
  })

  const cutWood = new MeshStandardMaterial({
    name: 'Mat_Clay_CutWood',
    color: 0xffffff,
    vertexColors: true,
    metalness: 0.0,
    roughness: clamp(baseRough, 0.78, 0.92),
    map: cutWoodPair.map,
    normalMap: cutWoodPair.normalMap,
    normalScale: new Vector2(cutWoodNormalAmt, cutWoodNormalAmt),
    roughnessMap,
    envMapIntensity: 0.50,
  })

  const stone = new MeshStandardMaterial({
    name: 'Mat_Clay_Stone',
    color: 0xffffff,
    vertexColors: true,
    metalness: 0.0,
    roughness: clamp(baseRough + 0.02, 0.78, 0.94),
    normalMap,
    normalScale: new Vector2(stoneNormalAmt, stoneNormalAmt),
    roughnessMap,
    envMapIntensity: 0.46,
  })

  const flower = new MeshStandardMaterial({
    name: 'Mat_Clay_Flower',
    color: 0xffffff,
    vertexColors: true,
    metalness: 0.0,
    roughness: clamp(baseRough - 0.035, 0.78, 0.90),
    normalMap,
    normalScale: new Vector2(flowerNormalAmt, flowerNormalAmt),
    roughnessMap,
    envMapIntensity: 0.52,
  })

  const berry = new MeshStandardMaterial({
    name: 'Mat_Clay_Berry',
    color: 0xffffff,
    vertexColors: true,
    metalness: 0.0,
    roughness: clamp(baseRough - 0.05, 0.76, 0.88),
    normalMap,
    normalScale: new Vector2(flowerNormalAmt * 0.8, flowerNormalAmt * 0.8),
    roughnessMap,
    envMapIntensity: 0.54,
  })

  const birchBark = new MeshStandardMaterial({
    name: 'Mat_Clay_BirchBark',
    color: 0xffffff,
    vertexColors: true,
    metalness: 0.0,
    roughness: clamp(baseRough, 0.78, 0.92),
    map: birchBarkPair.map,
    normalMap: birchBarkPair.normalMap,
    normalScale: new Vector2(birchNormalAmt, birchNormalAmt),
    roughnessMap,
    envMapIntensity: 0.48,
  })

  const mushroomCap = new MeshStandardMaterial({
    name: 'Mat_Clay_MushroomCap',
    color: 0xffffff,
    vertexColors: true,
    metalness: 0.0,
    roughness: clamp(baseRough - 0.02, 0.78, 0.88),
    map: mushroomCapPair.map,
    normalMap: mushroomCapPair.normalMap,
    normalScale: new Vector2(mushroomNormalAmt, mushroomNormalAmt),
    roughnessMap,
    envMapIntensity: 0.50,
  })

  const mushroomStalk = new MeshStandardMaterial({
    name: 'Mat_Clay_MushroomStalk',
    color: 0xffffff,
    vertexColors: true,
    metalness: 0.0,
    roughness: clamp(baseRough + 0.01, 0.80, 0.92),
    map: mushroomStalkPair.map,
    normalMap: mushroomStalkPair.normalMap,
    normalScale: new Vector2(mushroomNormalAmt, mushroomNormalAmt),
    roughnessMap,
    envMapIntensity: 0.48,
  })

  const cattail = new MeshStandardMaterial({
    name: 'Mat_Clay_Cattail',
    color: 0xffffff,
    vertexColors: true,
    metalness: 0.0,
    roughness: clamp(baseRough + 0.05, 0.84, 0.94),
    map: cattailPair.map,
    normalMap: cattailPair.normalMap,
    normalScale: new Vector2(cattailNormalAmt, cattailNormalAmt),
    roughnessMap,
    envMapIntensity: 0.44,
  })

  const all = [
    foliage,
    bark,
    smoothBark,
    cutWood,
    stone,
    flower,
    berry,
    birchBark,
    mushroomCap,
    mushroomStalk,
    cattail,
  ]
  return {
    foliage,
    bark,
    smoothBark,
    cutWood,
    stone,
    flower,
    berry,
    birchBark,
    mushroomCap,
    mushroomStalk,
    cattail,
    dispose() {
      for (const m of all) m.dispose()
    },
  }
}

/** Resolves the effective bark material respecting orthogonal `style.barkType` overrides. */
export function resolveClayBarkMaterial(
  mats: ClayMaterialSet,
  barkType: ClayAssetSpec['style']['barkType'],
  defaultBirch = false,
): { mat: MeshStandardMaterial; isBirch: boolean; isSmooth: boolean } {
  if (barkType === 'birch' || (barkType === 'auto' && defaultBirch)) {
    return { mat: mats.birchBark, isBirch: true, isSmooth: false }
  }
  if (barkType === 'smooth') {
    return { mat: mats.smoothBark, isBirch: false, isSmooth: true }
  }
  return { mat: mats.bark, isBirch: false, isSmooth: false }
}

/** Creates a warm neutral studio-clay grey material for the UI `灰模` inspection view mode. */
export function createClayGreyMaterial(roughness = 0.84): MeshStandardMaterial {
  const { normalMap, roughnessMap } = getSharedClayMaps()
  return new MeshStandardMaterial({
    name: 'Mat_Clay_GreyPreview',
    color: 0xd9d6cd,
    vertexColors: false,
    metalness: 0.0,
    roughness: clamp(roughness, 0.76, 0.94),
    normalMap,
    normalScale: new Vector2(0.16, 0.16),
    roughnessMap,
    envMapIntensity: 0.48,
  })
}
