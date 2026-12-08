// Deterministic Genshin/Mondstadt 2x2 architectural ivy sprig atlas generator.
// Converts `docs/references/vine/ivy-atlas-concept.png` (1024x1024 on dark forest background)
// into `src/tree/assets/vine-ivy-sprig-2x2.png` (512x512 8-bit RGBA, non-interlaced, zero-halo EDT).
//
// Usage:
//   node scripts/generate-ivy-sprig-atlas.mjs
//   node scripts/generate-ivy-sprig-atlas.mjs --check <path-to-composite-check.png>
import { decodePngFile, encodePngFile, resolveWorkspacePath } from './png-node.mjs'

const SRC_PATH = resolveWorkspacePath('docs', 'references', 'vine', 'ivy-atlas-concept.png')
const OUT_PATH = resolveWorkspacePath('src', 'tree', 'assets', 'vine-ivy-sprig-2x2.png')

const SRC_CELL = 512
const WORK_CELL = 512
const FINAL_CELL = 256
const FINAL_SIZE = FINAL_CELL * 2
const GUTTER_PX = 10

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v
}

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1)
  return t * t * (3 - 2 * t)
}

function rgbLum(r, g, b) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function rgbToHsl(r, g, b) {
  const rn = r / 255, gn = g / 255, bn = b / 255
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn)
  const l = (max + min) * 0.5
  let h = 0, s = 0
  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0)
    else if (max === gn) h = (bn - rn) / d + 2
    else h = (rn - gn) / d + 4
    h /= 6
  }
  return [h, s, l]
}

function hslToRgb(h, s, l) {
  h = ((h % 1) + 1) % 1
  s = clamp(s, 0, 1)
  l = clamp(l, 0, 1)
  if (s === 0) {
    const v = Math.round(l * 255)
    return [v, v, v]
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const hue2rgb = (t) => {
    if (t < 0) t += 1
    if (t > 1) t -= 1
    if (t < 1 / 6) return p + (q - p) * 6 * t
    if (t < 1 / 2) return q
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
    return p
  }
  return [
    Math.round(hue2rgb(h + 1 / 3) * 255),
    Math.round(hue2rgb(h) * 255),
    Math.round(hue2rgb(h - 1 / 3) * 255),
  ]
}

/**
 * Exact O(W*H) 2D Euclidean Voronoi nearest-seed transform (Felzenszwalb-Huttenlocher parabola envelope).
 * Returns Int32Array of length w*h storing the index (sy * w + sx) of the exact nearest seed pixel.
 */
function exactNearestSeed2D(w, h, isSeedMask) {
  const INF = 1e15
  const bestY = new Int32Array(w * h)
  const dy2 = new Float64Array(w * h)
  bestY.fill(-1)
  dy2.fill(INF)

  // Pass 1: exact 1D vertical nearest seed per column
  for (let x = 0; x < w; x++) {
    let last = -1
    for (let y = 0; y < h; y++) {
      const idx = y * w + x
      if (isSeedMask[idx]) last = y
      if (last >= 0) {
        const d = y - last
        bestY[idx] = last
        dy2[idx] = d * d
      }
    }
    last = -1
    for (let y = h - 1; y >= 0; y--) {
      const idx = y * w + x
      if (isSeedMask[idx]) last = y
      if (last >= 0) {
        const d = last - y
        const d2 = d * d
        if (d2 < dy2[idx]) {
          bestY[idx] = last
          dy2[idx] = d2
        }
      }
    }
  }

  // Pass 2: exact 1D horizontal lower envelope of parabolas D_q(x) = (x - q)^2 + dy2[y, q]
  const nearestIdx = new Int32Array(w * h)
  nearestIdx.fill(-1)
  const v = new Int32Array(w)
  const z = new Float64Array(w + 1)

  for (let y = 0; y < h; y++) {
    const rowOff = y * w
    let k = -1
    for (let q = 0; q < w; q++) {
      const fq = dy2[rowOff + q]
      if (fq >= INF * 0.5) continue
      if (k < 0) {
        k = 0
        v[0] = q
        z[0] = -INF
        z[1] = INF
        continue
      }
      let s = 0
      while (k >= 0) {
        const r = v[k]
        const fr = dy2[rowOff + r]
        s = ((fq + q * q) - (fr + r * r)) / (2 * (q - r))
        if (s <= z[k]) k--
        else break
      }
      k++
      v[k] = q
      z[k] = s
      z[k + 1] = INF
    }
    if (k < 0) continue
    let ptr = 0
    for (let x = 0; x < w; x++) {
      while (z[ptr + 1] < x) ptr++
      const bestX = v[ptr]
      const sy = bestY[rowOff + bestX]
      nearestIdx[rowOff + x] = sy >= 0 ? sy * w + bestX : -1
    }
  }

  return nearestIdx
}

/**
 * Exact 2D Euclidean distance squared from a binary feature mask (1 = feature, 0 = outside).
 */
function exactDist2D(w, h, featureMask) {
  const nearest = exactNearestSeed2D(w, h, featureMask)
  const dist = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x
      const ni = nearest[idx]
      if (ni < 0) {
        dist[idx] = 1e6
      } else {
        const sx = ni % w
        const sy = (ni - sx) / w
        dist[idx] = Math.hypot(x - sx, y - sy)
      }
    }
  }
  return dist
}

/**
 * Detect warm amber/orange/gold bud & marigold flower pixels (Q3).
 * Returns smooth mask in [0..1]: 1 = vivid warm amber/gold, 0 = green foliage.
 */
function computeWarmBudMask(r, g, b) {
  // Amber buds/flowers in Src BR have strong R >= G - 8 and R >> B (hue ~ 18..54 deg)
  const rg = (r - g + 10) / 255
  const rb = (r - b) / 255
  const gb = (g - b) / 255
  const m1 = smoothstep(0.015, 0.14, rg)
  const m2 = smoothstep(0.11, 0.26, rb)
  const m3 = smoothstep(0.04, 0.16, gb)
  return m1 * m2 * m3
}

/**
 * Extract one 512x512 quadrant from the 1024x1024 concept sheet:
 *  1. Border-seeded BFS background removal + strict flat enclosed-pocket removal
 *  2. Soft anti-aliased alpha edge + silhouette dark-ink rim softening/brightening
 *  3. Multiplicative leaf albedo calibration (preserving warm amber buds untouched)
 *  4. Pre-warp EDT RGB dilation so subsequent affine transforms never bleed dark BG
 */
function extractSourceQuadrant(srcImg, ox, oy, options) {
  const { width, data } = srcImg
  const W = SRC_CELL, H = SRC_CELL
  const N = W * H
  const rgba = new Uint8ClampedArray(N * 4)

  // Copy raw RGB & measure border background color mean
  let bgR = 0, bgG = 0, bgB = 0, bgC = 0
  for (let ly = 0; ly < H; ly++) {
    for (let lx = 0; lx < W; lx++) {
      const si = ((oy + ly) * width + (ox + lx)) * 4
      const di = (ly * W + lx) * 4
      const r = data[si], g = data[si + 1], b = data[si + 2]
      rgba[di] = r; rgba[di + 1] = g; rgba[di + 2] = b; rgba[di + 3] = 255
      if (lx < 3 || lx >= W - 3 || ly < 3 || ly >= H - 3) {
        bgR += r; bgG += g; bgB += b; bgC++
      }
    }
  }
  bgR /= bgC; bgG /= bgC; bgB /= bgC

  const bgDist = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    const o = i * 4
    bgDist[i] = Math.hypot(rgba[o] - bgR, rgba[o + 1] - bgG, rgba[o + 2] - bgB)
  }

  // 1. Border-seeded 4-connected BFS against uniform dark forest background
  // Tolerance 9.0 cleanly strips 100% of flat dark forest BG without ever entering
  // deeply shaded dark-emerald leaves (e.g. Q2 lower shaded leaves with G >= 54).
  const bgMask = new Uint8Array(N)
  const queue = new Int32Array(N)
  let head = 0, tail = 0
  const BFS_TOL = options.bfsTol ?? 9.0
  const tryPush = (idx) => {
    if (bgMask[idx] || bgDist[idx] > BFS_TOL) return
    bgMask[idx] = 1
    queue[tail++] = idx
  }
  for (let k = 0; k < W; k++) {
    tryPush(k)
    tryPush((H - 1) * W + k)
    tryPush(k * W)
    tryPush(k * W + (W - 1))
  }
  while (head < tail) {
    const cur = queue[head++]
    const lx = cur % W, ly = (cur - lx) / W
    if (lx > 0) tryPush(cur - 1)
    if (lx < W - 1) tryPush(cur + 1)
    if (ly > 0) tryPush(cur - W)
    if (ly < H - 1) tryPush(cur + W)
  }

  // 1b. Optional removal of genuine enclosed flat background pockets trapped between stems & leaves
  // (Strict flat BG core test guarantees ZERO false positives on dark shaded leaf interiors!)
  if (options.removeEnclosedPockets !== false) {
    const isStrictBg = (idx) => {
      const o = idx * 4
      const r = rgba[o], g = rgba[o + 1], b = rgba[o + 2]
      return (
        Math.abs(r - bgR) <= 2.6 &&
        Math.abs(g - bgG) <= 2.6 &&
        Math.abs(b - bgB) <= 2.6 &&
        Math.abs(r - b) <= 2.2
      )
    }
    const seenPocket = new Uint8Array(N)
    const pocketList = new Int32Array(N)
    const minStrictCore = options.minPocketStrictCore ?? 32
    for (let i = 0; i < N; i++) {
      if (bgMask[i] || seenPocket[i] || !isStrictBg(i)) continue
      let ph = 0, pt = 0, strictN = 0
      seenPocket[i] = 1
      pocketList[pt++] = i
      while (ph < pt) {
        const c = pocketList[ph++]
        if (isStrictBg(c)) strictN++
        const cx = c % W, cy = (c - cx) / W
        const nbrs = [
          cx > 0 ? c - 1 : -1,
          cx < W - 1 ? c + 1 : -1,
          cy > 0 ? c - W : -1,
          cy < H - 1 ? c + W : -1,
        ]
        for (let k = 0; k < 4; k++) {
          const ni = nbrs[k]
          if (ni < 0 || bgMask[ni] || seenPocket[ni]) continue
          if (bgDist[ni] <= 7.8) {
            seenPocket[ni] = 1
            pocketList[pt++] = ni
          }
        }
      }
      if (strictN >= minStrictCore && strictN / pt >= 0.38) {
        for (let k = 0; k < pt; k++) bgMask[pocketList[k]] = 1
      }
    }
  }

  // Distance of every foreground pixel from background
  const distFromBg = exactDist2D(W, H, bgMask)

  // 2. Build soft anti-aliased alpha & locate clean interior leaf/bud seed pixels
  const alpha = new Float32Array(N)
  const cleanInteriorMask = new Uint8Array(N)
  const bgLum = rgbLum(bgR, bgG, bgB)

  for (let i = 0; i < N; i++) {
    if (bgMask[i]) {
      alpha[i] = 0
      continue
    }
    const o = i * 4
    const r = rgba[o], g = rgba[o + 1], b = rgba[o + 2]
    const lum = rgbLum(r, g, b)
    const dBg = distFromBg[i]
    const warm = options.preserveWarm ? computeWarmBudMask(r, g, b) : 0
    const isDarkOutline = lum < 54 && warm < 0.25

    if (dBg <= 1.05) {
      // Immediate outer silhouette pixel touching background
      if (isDarkOutline) {
        // Outer dark comic ink rim: shave slightly so silhouette is crisp & bright without thick ink line
        alpha[i] = smoothstep(8, 28, bgDist[i]) * 0.38
      } else {
        // Soft anti-aliased leaf/bud transition directly against dark BG
        alpha[i] = smoothstep(10.5, 42, bgDist[i])
      }
    } else if (dBg <= 2.1) {
      if (isDarkOutline) {
        alpha[i] = 0.84
      } else {
        alpha[i] = smoothstep(10, 26, bgDist[i])
      }
    } else {
      alpha[i] = 1.0
    }

    // Clean interior pixels (safe RGB donors for rim un-fringing & outline softening)
    if (dBg >= 2.2 && (lum >= 58 || warm >= 0.25)) {
      cleanInteriorMask[i] = 1
    }
  }

  // Nearest clean interior pixel for softening silhouette comic-ink rim pixels
  const nearestClean = exactNearestSeed2D(W, H, cleanInteriorMask)

  // Pass 2b: Decontaminate AA rim pixels & soften dark silhouette comic-ink outlines
  // For Q3 (preserveWarm), also locate nearest vivid warm amber pixel so tiny bud rims
  // replace muddy dark-brown outline ink with crisp warm amber instead of dull olive-brown!
  let nearestWarm = null
  let distFromWarm = null
  if (options.preserveWarm) {
    const warmCoreMask = new Uint8Array(N)
    for (let i = 0; i < N; i++) {
      if (bgMask[i]) continue
      const o = i * 4
      const r = rgba[o], g = rgba[o + 1], b = rgba[o + 2]
      if (computeWarmBudMask(r, g, b) >= 0.55 && rgbLum(r, g, b) >= 95) {
        warmCoreMask[i] = 1
      }
    }
    nearestWarm = exactNearestSeed2D(W, H, warmCoreMask)
    distFromWarm = exactDist2D(W, H, warmCoreMask)
  }

  const cleaned = new Float32Array(N * 3)
  for (let i = 0; i < N; i++) {
    const o = i * 4
    let r = rgba[o], g = rgba[o + 1], b = rgba[o + 2]
    const a = alpha[i]
    const dBg = distFromBg[i]
    const lum = rgbLum(r, g, b)
    const warm = options.preserveWarm ? computeWarmBudMask(r, g, b) : 0

    if (a > 0) {
      const ni = nearestClean[i]
      const nr = ni >= 0 ? rgba[ni * 4] : r
      const ng = ni >= 0 ? rgba[ni * 4 + 1] : g
      const nb = ni >= 0 ? rgba[ni * 4 + 2] : b
      const nWarm = options.preserveWarm ? computeWarmBudMask(nr, ng, nb) : 0

      // Warm amber bud dark-brown outline softening (both outer silhouette & inner over-leaf rims)
      if (options.preserveWarm && distFromWarm && distFromWarm[i] <= 2.3 && lum < 120 && warm < 0.7) {
        const wi = nearestWarm[i]
        if (wi >= 0) {
          const wr0 = rgba[wi * 4], wg0 = rgba[wi * 4 + 1], wb0 = rgba[wi * 4 + 2]
          const isBudInk = lum < 92 && (r >= g - 16)
          if (isBudInk) {
            const wMix = smoothstep(2.3, 0.8, distFromWarm[i]) * smoothstep(98, 36, lum) * 0.86
            r = r * (1 - wMix) + wr0 * 0.90 * wMix
            g = g * (1 - wMix) + wg0 * 0.86 * wMix
            b = b * (1 - wMix) + wb0 * 0.72 * wMix
          }
        }
      }

      if (dBg <= 3.2) {
        // Outer rim zone: eliminate dark comic outline & dark BG AA color bleed
        const darkFactor = smoothstep(66, 30, lum)
        const rimFactor = smoothstep(3.2, 1.0, dBg)
        if (darkFactor > 0.01 && warm < 0.35) {
          // Gently replace dark comic border with a slightly shaded (0.85x) clean interior tone
          // so edges stay painted & defined without any black halo against cream stucco or sky!
          const mixW = clamp(darkFactor * (0.55 + 0.42 * rimFactor), 0, 0.94)
          const edgeShade = nWarm > 0.35 ? 0.94 : 0.85
          r = r * (1 - mixW) + nr * edgeShade * mixW
          g = g * (1 - mixW) + ng * edgeShade * mixW
          b = b * (1 - mixW) + nb * edgeShade * mixW
        } else if (a < 0.96 && lum > bgLum) {
          // Linear BG unblending for bright AA rim pixels, blended gently with interior tone
          const invA = 1 / Math.max(0.25, a)
          const ur = clamp((r - (1 - a) * bgR) * invA, 0, 255)
          const ug = clamp((g - (1 - a) * bgG) * invA, 0, 255)
          const ub = clamp((b - (1 - a) * bgB) * invA, 0, 255)
          r = ur * 0.65 + nr * 0.35
          g = ug * 0.65 + ng * 0.35
          b = ub * 0.65 + nb * 0.35
        }
      } else if (lum < 36 && warm < 0.25) {
        // Interior leaf-overlap comic line: keep subtle overlap definition, just lift near-black ink
        // so Layer 1 vertex-color multiplication never crushes lines to pure black
        const liftMix = smoothstep(36, 14, lum) * 0.52
        r = r * (1 - liftMix) + nr * 0.56 * liftMix
        g = g * (1 - liftMix) + ng * 0.56 * liftMix
        b = b * (1 - liftMix) + nb * 0.56 * liftMix
      }
    }

    cleaned[i * 3] = r
    cleaned[i * 3 + 1] = g
    cleaned[i * 3 + 2] = b
  }

  // 3. Calibrate multiplicative leaf albedo per Section 2.3
  //    - Q0/Q1/Q2 leaves -> sweet spot #88c254..#c4e480 (mid ~#9ecc66) so Layer 1/2/3 VC multiply cleanly
  //    - Q3 leaves -> saturated #6aa846..#a8d468 (since Q3 receives warm-neutral bright VC #dce7ca..#f5f6e0)
  //    - Q3 warm amber/gold buds -> 100% vivid & protected!
  for (let i = 0; i < N; i++) {
    if (alpha[i] <= 0) continue
    let r = cleaned[i * 3], g = cleaned[i * 3 + 1], b = cleaned[i * 3 + 2]
    const warm = options.preserveWarm ? computeWarmBudMask(r, g, b) : 0

    // Compute calibrated leaf color
    let [h, s, l] = rgbToHsl(r, g, b)
    const ly = Math.floor(i / W)
    const vPos = options.flipY ? (H - 1 - ly) / (H - 1) : ly / (H - 1) // 0=top of final cell, 1=bottom

    // Optional gentle vertical luminance balance (used on flipped Q2 where source bottom was dark shaded)
    const vertBoost = options.topTipLift ? (1 - vPos) * options.topTipLift : 0

    // Smooth non-linear luminance lift: lifts deep shadow leaves strongly without clipping sunlit tips
    const lBase = clamp(l + vertBoost, 0, 1)
    let lCal = options.lumFloor + (options.lumCeil - options.lumFloor) * Math.pow(lBase, options.lumGamma)
    lCal = clamp(lCal, options.lumFloor, options.lumCeil)

    // Keep fresh warm-olive botanical green hue (H ~ 0.23..0.28 so linear VC multiply never turns neon)
    let hCal = h
    if (hCal > 0.245 && hCal < 0.48) {
      hCal = hCal - (hCal - 0.245) * (options.warmPull ?? 0.42)
    }
    // Keep clean natural saturation (S ~ 0.42..0.58 on Q0-Q2 so linear multiply with green VC avoids neon clipping!)
    const sMax = options.satMax ?? 0.60
    const sCal = clamp(s * options.satBoost + options.satAdd, 0.30, sMax)
    const [gr, gg, gb] = hslToRgb(hCal, sCal, lCal)

    // Warm amber buds (Q3): crisp luminous marigold-orange (#f2a82e..#ffcb47) readable at facade distance
    // against both green foliage and warm cream stucco while avoiding neon oversaturation
    let wr = r, wg = g, wb = b
    if (warm > 0.01) {
      const [wh, ws, wl] = rgbToHsl(r, g, b)
      // Center warm hues cleanly into rich marigold golden-orange (hue ~ 0.078..0.108, 28..39 deg)
      const hAmber = wh > 0.108 && wh < 0.24 ? wh - (wh - 0.098) * 0.72 : clamp(wh, 0.068, 0.106)
      const sAmber = clamp(ws * 1.28 + 0.18, 0.80, 0.96)
      const lAmber = clamp(0.45 + 0.30 * Math.pow(clamp(wl, 0, 1), 0.78), 0.50, 0.69)
      const [cr, cg, cb] = hslToRgb(hAmber, sAmber, lAmber)
      wr = cr; wg = cg; wb = cb
    }

    cleaned[i * 3] = gr * (1 - warm) + wr * warm
    cleaned[i * 3 + 1] = gg * (1 - warm) + wg * warm
    cleaned[i * 3 + 2] = gb * (1 - warm) + wb * warm
  }

  // Write cleaned RGBA & pre-dilate RGB into transparent pixels via exact 2D EDT
  // so subsequent affine rotation/scaling bilinear samples never bleed dark BG!
  const out = new Uint8ClampedArray(N * 4)
  const solidSeed = new Uint8Array(N)
  for (let i = 0; i < N; i++) {
    const aByte = clamp(Math.round(alpha[i] * 255), 0, 255)
    out[i * 4] = clamp(Math.round(cleaned[i * 3]), 0, 255)
    out[i * 4 + 1] = clamp(Math.round(cleaned[i * 3 + 1]), 0, 255)
    out[i * 4 + 2] = clamp(Math.round(cleaned[i * 3 + 2]), 0, 255)
    out[i * 4 + 3] = aByte
    if (aByte >= 210) solidSeed[i] = 1
  }
  const preNearest = exactNearestSeed2D(W, H, solidSeed)
  for (let i = 0; i < N; i++) {
    if (out[i * 4 + 3] < 210) {
      const ni = preNearest[i]
      if (ni >= 0) {
        out[i * 4] = out[ni * 4]
        out[i * 4 + 1] = out[ni * 4 + 1]
        out[i * 4 + 2] = out[ni * 4 + 2]
      }
    }
  }

  return { width: W, height: H, data: out }
}

/**
 * Measure foreground tight bounding box (alpha >= 64) of a sprite buffer.
 */
function measureBBox(sprite, threshold = 64) {
  const { width, height, data } = sprite
  let minX = width, maxX = -1, minY = height, maxY = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] >= threshold) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  return { minX, maxX, minY, maxY, w: maxX - minX + 1, h: maxY - minY + 1 }
}

/**
 * Sample a sprite with bilinear interpolation in premultiplied alpha space.
 */
function sampleBilinear(sprite, sx, sy) {
  const { width, height, data } = sprite
  if (sx < -0.5 || sy < -0.5 || sx > width - 0.5 || sy > height - 0.5) {
    return [0, 0, 0, 0]
  }
  const x0 = Math.floor(sx), y0 = Math.floor(sy)
  const fx = sx - x0, fy = sy - y0
  const cx0 = clamp(x0, 0, width - 1), cx1 = clamp(x0 + 1, 0, width - 1)
  const cy0 = clamp(y0, 0, height - 1), cy1 = clamp(y0 + 1, 0, height - 1)

  const w00 = (1 - fx) * (1 - fy)
  const w10 = fx * (1 - fy)
  const w01 = (1 - fx) * fy
  const w11 = fx * fy

  const i00 = (cy0 * width + cx0) * 4
  const i10 = (cy0 * width + cx1) * 4
  const i01 = (cy1 * width + cx0) * 4
  const i11 = (cy1 * width + cx1) * 4

  const a00 = data[i00 + 3] / 255
  const a10 = data[i10 + 3] / 255
  const a01 = data[i01 + 3] / 255
  const a11 = data[i11 + 3] / 255

  const a = w00 * a00 + w10 * a10 + w01 * a01 + w11 * a11
  if (a <= 1e-4) return [0, 0, 0, 0]

  const r = (w00 * data[i00] * a00 + w10 * data[i10] * a10 + w01 * data[i01] * a01 + w11 * data[i11] * a11) / a
  const g = (w00 * data[i00 + 1] * a00 + w10 * data[i10 + 1] * a10 + w01 * data[i01 + 1] * a01 + w11 * data[i11 + 1] * a11) / a
  const b = (w00 * data[i00 + 2] * a00 + w10 * data[i10 + 2] * a10 + w01 * data[i01 + 2] * a01 + w11 * data[i11 + 2] * a11) / a
  return [r, g, b, a]
}

/**
 * Composite a transformed sprite layer (Porter-Duff source-over) onto a 512x512 float RGBA cell.
 * Transform maps source pivot (srcPivotX, srcPivotY) -> destination anchor (dstAnchorX, dstAnchorY)
 * with flipX, flipY, scaleX, scaleY, rotation rotDeg (CCW in screen coords is negative angle),
 * optional vertical source crop (srcMinY..srcMaxY), and luminance/AO multiplier (shadeMul).
 */
function compositeLayer(dstFloat, sprite, cfg) {
  const W = WORK_CELL, H = WORK_CELL
  const rad = (cfg.rotDeg ?? 0) * Math.PI / 180
  const cosR = Math.cos(rad), sinR = Math.sin(rad)
  const scaleX = cfg.scaleX ?? cfg.scale ?? 1
  const scaleY = cfg.scaleY ?? cfg.scale ?? 1
  const flipX = cfg.flipX ? -1 : 1
  const flipY = cfg.flipY ? -1 : 1
  const shadeMul = cfg.shadeMul ?? 1.0
  const coolShift = cfg.coolShift ?? 0.0
  const srcMinY = cfg.srcMinY ?? 0
  const srcMaxY = cfg.srcMaxY ?? (sprite.height - 1)
  const srcFadeY = cfg.srcFadeY ?? 0

  for (let dy = 0; dy < H; dy++) {
    for (let dx = 0; dx < W; dx++) {
      // Inverse transform: destination -> local rotated -> unscaled -> source coords
      const px = dx - cfg.dstAnchorX
      const py = dy - cfg.dstAnchorY
      const ux = (px * cosR + py * sinR) / scaleX
      const uy = (-px * sinR + py * cosR) / scaleY
      const sx = cfg.srcPivotX + ux * flipX
      const sy = cfg.srcPivotY + uy * flipY

      if (sy < srcMinY || sy > srcMaxY) continue
      let [sr, sg, sb, sa] = sampleBilinear(sprite, sx, sy)
      if (sa <= 0.002) continue

      if (srcFadeY > 0) {
        if (sy < srcMinY + srcFadeY) sa *= smoothstep(srcMinY, srcMinY + srcFadeY, sy)
        if (sy > srcMaxY - srcFadeY) sa *= smoothstep(srcMaxY, srcMaxY - srcFadeY, sy)
      }
      if (sa <= 0.002) continue

      sr = clamp(sr * shadeMul * (1 - coolShift * 0.08), 0, 255)
      sg = clamp(sg * shadeMul, 0, 255)
      sb = clamp(sb * shadeMul * (1 + coolShift * 0.08), 0, 255)

      const oi = (dy * W + dx) * 4
      const dr = dstFloat[oi], dg = dstFloat[oi + 1], db = dstFloat[oi + 2], da = dstFloat[oi + 3]
      const outA = sa + da * (1 - sa)
      if (outA > 1e-5) {
        dstFloat[oi] = (sr * sa + dr * da * (1 - sa)) / outA
        dstFloat[oi + 1] = (sg * sa + dg * da * (1 - sa)) / outA
        dstFloat[oi + 2] = (sb * sa + db * da * (1 - sa)) / outA
        dstFloat[oi + 3] = outA
      }
    }
  }
}

/**
 * Re-center & uniformly fit a 512x512 float RGBA working cell cleanly inside strict inner safe box
 * [margin .. 511 - margin], anchoring the sprig base at the bottom (`y = 511 - bottomMargin`)
 * so final 256x256 cell guarantees >= 10px transparent gutter on all 4 edges!
 */
function fitWorkCellToSafeBox(workFloat, opts = {}) {
  const W = WORK_CELL, H = WORK_CELL
  const marginSide = opts.marginSide ?? 26   // >= 13px at 256x256
  const marginTop = opts.marginTop ?? 26     // >= 13px at 256x256 -> tip at localY ~ 13
  const marginBot = opts.marginBot ?? 24     // >= 12px at 256x256 -> stem base at localY ~ 243

  // Measure tight bbox of alpha >= 0.08
  let minX = W, maxX = -1, minY = H, maxY = -1
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (workFloat[(y * W + x) * 4 + 3] >= 0.08) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  const bw = maxX - minX + 1
  const bh = maxY - minY + 1
  const availW = W - marginSide * 2
  const availH = H - marginTop - marginBot
  const scale = Math.min(availW / bw, availH / bh) * (opts.scaleBoost ?? 1.0)
  const clampedScale = Math.min(scale, availW / bw, availH / bh)

  // Convert workFloat into Uint8ClampedArray sprite with pre-dilated RGB for crisp resampling
  const tmpData = new Uint8ClampedArray(W * H * 4)
  const seed = new Uint8Array(W * H)
  for (let i = 0; i < W * H; i++) {
    const a = clamp(Math.round(workFloat[i * 4 + 3] * 255), 0, 255)
    tmpData[i * 4] = clamp(Math.round(workFloat[i * 4]), 0, 255)
    tmpData[i * 4 + 1] = clamp(Math.round(workFloat[i * 4 + 1]), 0, 255)
    tmpData[i * 4 + 2] = clamp(Math.round(workFloat[i * 4 + 2]), 0, 255)
    tmpData[i * 4 + 3] = a
    if (a >= 200) seed[i] = 1
  }
  const near = exactNearestSeed2D(W, H, seed)
  for (let i = 0; i < W * H; i++) {
    if (tmpData[i * 4 + 3] < 200) {
      const ni = near[i]
      if (ni >= 0) {
        tmpData[i * 4] = tmpData[ni * 4]
        tmpData[i * 4 + 1] = tmpData[ni * 4 + 1]
        tmpData[i * 4 + 2] = tmpData[ni * 4 + 2]
      }
    }
  }
  const tmpSprite = { width: W, height: H, data: tmpData }

  // Align horizontal center (or custom stem base alignment) & anchor bottom at (H - 1 - marginBot)
  const srcCenterX = (minX + maxX) * 0.5
  const dstCenterX = W * 0.5 + (opts.offsetX ?? 0)
  const dstBottomY = H - 1 - marginBot

  const out = new Float32Array(W * H * 4)
  for (let dy = 0; dy < H; dy++) {
    for (let dx = 0; dx < W; dx++) {
      const sx = srcCenterX + (dx - dstCenterX) / clampedScale
      const sy = maxY + (dy - dstBottomY) / clampedScale
      const [r, g, b, a] = sampleBilinear(tmpSprite, sx, sy)
      const oi = (dy * W + dx) * 4
      out[oi] = r; out[oi + 1] = g; out[oi + 2] = b; out[oi + 3] = a
    }
  }
  return out
}

/**
 * Premultiplied 2x2 downsample (512x512 -> 256x256), unpremultiply, enforce strict 10px gutter,
 * and run exact per-quadrant 2D Euclidean Distance Transform (EDT) RGB dilation so EVERY pixel
 * with alpha < 255 inherits exact RGB of its nearest opaque pixel (alpha >= 220) within this cell.
 */
function downsampleAndDilateCell(workFloat) {
  const SW = WORK_CELL, DW = FINAL_CELL
  const cell = new Uint8ClampedArray(DW * DW * 4)

  // 1. Premultiplied 2x2 box filter + unpremultiply
  for (let dy = 0; dy < DW; dy++) {
    for (let dx = 0; dx < DW; dx++) {
      let sumRa = 0, sumGa = 0, sumBa = 0, sumA = 0
      for (let oy = 0; oy < 2; oy++) {
        for (let ox = 0; ox < 2; ox++) {
          const si = ((dy * 2 + oy) * SW + (dx * 2 + ox)) * 4
          const a = workFloat[si + 3]
          sumRa += workFloat[si] * a
          sumGa += workFloat[si + 1] * a
          sumBa += workFloat[si + 2] * a
          sumA += a
        }
      }
      const avgA = sumA * 0.25
      const di = (dy * DW + dx) * 4
      const inGutter = dx < GUTTER_PX || dx >= DW - GUTTER_PX || dy < GUTTER_PX || dy >= DW - GUTTER_PX
      if (inGutter || avgA < 0.015) {
        cell[di] = 0; cell[di + 1] = 0; cell[di + 2] = 0; cell[di + 3] = 0
      } else {
        // Gentle alpha crispness boost on thin stems/leaf cores so alphaTest=0.36 stays rock solid
        const aBoosted = avgA > 0.72 ? clamp((avgA - 0.72) / 0.22 * 0.28 + 0.72, 0, 1) : avgA
        cell[di] = clamp(Math.round(sumRa / sumA), 0, 255)
        cell[di + 1] = clamp(Math.round(sumGa / sumA), 0, 255)
        cell[di + 2] = clamp(Math.round(sumBa / sumA), 0, 255)
        cell[di + 3] = clamp(Math.round(aBoosted * 255), 0, 255)
      }
    }
  }

  // 2. Exact per-quadrant 2D EDT Voronoi RGB dilation
  // Every pixel with alpha < 255 inherits exact RGB of its nearest opaque pixel (alpha >= 220)
  // within this 256x256 cell -> ZERO black/white halo, ZERO dark BG bleed, ZERO cross-quadrant bleed!
  const seedMask = new Uint8Array(DW * DW)
  for (let i = 0; i < DW * DW; i++) {
    if (cell[i * 4 + 3] >= 220) seedMask[i] = 1
  }
  const nearest = exactNearestSeed2D(DW, DW, seedMask)
  const srcRgb = new Uint8ClampedArray(cell)
  for (let i = 0; i < DW * DW; i++) {
    if (cell[i * 4 + 3] < 255) {
      const ni = nearest[i]
      if (ni >= 0) {
        cell[i * 4] = srcRgb[ni * 4]
        cell[i * 4 + 1] = srcRgb[ni * 4 + 1]
        cell[i * 4 + 2] = srcRgb[ni * 4 + 2]
      }
    }
  }

  return cell
}

/**
 * Copy a 256x256 cell into the final 512x512 RGBA atlas at (dstOx, dstOy).
 */
function blitCell(atlasData, cellData, dstOx, dstOy) {
  for (let y = 0; y < FINAL_CELL; y++) {
    const srcRow = y * FINAL_CELL * 4
    const dstRow = ((dstOy + y) * FINAL_SIZE + dstOx) * 4
    atlasData.set(cellData.subarray(srcRow, srcRow + FINAL_CELL * 4), dstRow)
  }
}

/**
 * Build a 1024x1024 2x2 visual inspection composite:
 *  - TL: Atlas over Mondstadt warm cream stucco (#dbd4c2)
 *  - TR: Atlas over Mondstadt blue sky (#4a8ad4)
 *  - BL: Atlas over checkerboard (#e6e6e6 / #b4b4b4) + subtle 10px gutter guide lines
 *  - BR: Raw RGB channels (alpha = 255) to verify zero-halo per-quadrant EDT dilation
 */
function buildVisualCheckComposite(atlasImg) {
  const S = FINAL_SIZE
  const W = S * 2, H = S * 2
  const out = new Uint8ClampedArray(W * H * 4)
  const { data } = atlasImg

  const compositePanel = (px, py, bgFn, drawGuides = false, rawRgb = false) => {
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const si = (y * S + x) * 4
        const di = ((py + y) * W + (px + x)) * 4
        const r = data[si], g = data[si + 1], b = data[si + 2], a = data[si + 3] / 255

        if (rawRgb) {
          out[di] = r; out[di + 1] = g; out[di + 2] = b; out[di + 3] = 255
        } else {
          const [br, bg, bb] = bgFn(x, y)
          out[di] = Math.round(r * a + br * (1 - a))
          out[di + 1] = Math.round(g * a + bg * (1 - a))
          out[di + 2] = Math.round(b * a + bb * (1 - a))
          out[di + 3] = 255
        }

        if (drawGuides) {
          const lx = x % FINAL_CELL, ly = y % FINAL_CELL
          const isMidCross = x === FINAL_CELL || y === FINAL_CELL
          const isGutterLine =
            ((lx === GUTTER_PX - 1 || lx === FINAL_CELL - GUTTER_PX) && ly >= GUTTER_PX - 1 && ly <= FINAL_CELL - GUTTER_PX) ||
            ((ly === GUTTER_PX - 1 || ly === FINAL_CELL - GUTTER_PX) && lx >= GUTTER_PX - 1 && lx <= FINAL_CELL - GUTTER_PX)
          if (isMidCross) {
            out[di] = 40; out[di + 1] = 40; out[di + 2] = 40
          } else if (isGutterLine && ((x + y) % 4 < 2)) {
            out[di] = 220; out[di + 1] = 60; out[di + 2] = 60
          }
        }
      }
    }
  }

  // TL: Cream stucco #dbd4c2
  compositePanel(0, 0, () => [219, 212, 194], false, false)
  // TR: Blue sky #4a8ad4
  compositePanel(S, 0, () => [74, 138, 212], false, false)
  // BL: Checkerboard + red dashed 10px gutter guide
  compositePanel(0, S, (x, y) => {
    const odd = (((x >> 4) + (y >> 4)) & 1) === 1
    return odd ? [232, 232, 232] : [184, 184, 184]
  }, true, false)
  // BR: Raw EDT-dilated RGB (alpha forced to 255)
  compositePanel(S, S, () => [0, 0, 0], false, true)

  // Thin 2px divider between the 4 inspection panels
  for (let k = 0; k < W; k++) {
    for (let t = -1; t <= 0; t++) {
      const hi = ((S + t) * W + k) * 4
      out[hi] = 32; out[hi + 1] = 32; out[hi + 2] = 32; out[hi + 3] = 255
      const vi = (k * W + (S + t)) * 4
      out[vi] = 32; out[vi + 1] = 32; out[vi + 2] = 32; out[vi + 3] = 255
    }
  }

  return { width: W, height: H, data: out }
}

/**
 * Run strict quantitative verification checks on the generated 512x512 RGBA atlas.
 */
function verifyAtlas(atlasImg) {
  const { width, height, data } = atlasImg
  if (width !== 512 || height !== 512) throw new Error(`Expected 512x512, got ${width}x${height}`)

  const specs = [
    { id: 'Q0', label: 'Wide Fanned Cascade (BL)', ox: 0, oy: 256 },
    { id: 'Q1', label: 'Trailing Tip Sprig (BR)', ox: 256, oy: 256 },
    { id: 'Q2', label: 'Dense Wall-Pad Cluster (TL)', ox: 0, oy: 0 },
    { id: 'Q3', label: 'Crown Sprig w/ Amber Buds (TR)', ox: 256, oy: 0 },
  ]

  let totalGutterViolations = 0
  let totalBlackHalo = 0
  let totalWhiteHalo = 0
  let totalDarkBgBleed = 0
  const reports = []

  for (const q of specs) {
    let opaque128 = 0, opaque220 = 0
    let minX = 256, maxX = -1, minY = 256, maxY = -1
    let gutterBad = 0, blackHalo = 0, whiteHalo = 0, darkBgBleed = 0
    let greenSumR = 0, greenSumG = 0, greenSumB = 0, greenN = 0
    let warmSumR = 0, warmSumG = 0, warmSumB = 0, warmN = 0
    let baseRowXSum = 0, baseRowN = 0

    for (let ly = 0; ly < FINAL_CELL; ly++) {
      for (let lx = 0; lx < FINAL_CELL; lx++) {
        const i = ((q.oy + ly) * width + (q.ox + lx)) * 4
        const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3]

        const inGutter = lx < GUTTER_PX || lx >= FINAL_CELL - GUTTER_PX || ly < GUTTER_PX || ly >= FINAL_CELL - GUTTER_PX
        if (inGutter && a !== 0) gutterBad++

        if (a < 255) {
          if (r === 0 && g === 0 && b === 0) blackHalo++
          if (r === 255 && g === 255 && b === 255) whiteHalo++
          if (Math.hypot(r - 31, g - 50, b - 31) < 16) darkBgBleed++
        }

        if (a >= 128) {
          opaque128++
          if (lx < minX) minX = lx
          if (lx > maxX) maxX = lx
          if (ly < minY) minY = ly
          if (ly > maxY) maxY = ly
          if (ly >= 230) { baseRowXSum += lx; baseRowN++ }
        }
        if (a >= 220) {
          opaque220++
          const wm = computeWarmBudMask(r, g, b)
          if (wm >= 0.45) {
            warmSumR += r; warmSumG += g; warmSumB += b; warmN++
          } else {
            greenSumR += r; greenSumG += g; greenSumB += b; greenN++
          }
        }
      }
    }

    totalGutterViolations += gutterBad
    totalBlackHalo += blackHalo
    totalWhiteHalo += whiteHalo
    totalDarkBgBleed += darkBgBleed

    const bw = maxX - minX + 1, bh = maxY - minY + 1
    const hex = (r, g, b) => '#' + [r, g, b].map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('')
    reports.push({
      id: q.id,
      label: q.label,
      fillPct: +(opaque128 / (FINAL_CELL * FINAL_CELL) * 100).toFixed(1),
      solidPct: +(opaque220 / (FINAL_CELL * FINAL_CELL) * 100).toFixed(1),
      bbox: [minX, minY, maxX, maxY],
      margins: [minX, minY, 255 - maxX, 255 - maxY],
      inkAspect: +(bw / bh).toFixed(2),
      baseCenterX: baseRowN ? +(baseRowXSum / baseRowN).toFixed(1) : null,
      meanLeafHex: greenN ? hex(greenSumR / greenN, greenSumG / greenN, greenSumB / greenN) : null,
      warmBudPx: warmN,
      warmBudPct: opaque220 ? +(warmN / opaque220 * 100).toFixed(2) : 0,
      warmBudHex: warmN ? hex(warmSumR / warmN, warmSumG / warmN, warmSumB / warmN) : null,
      gutterBad,
      blackHalo,
      whiteHalo,
      darkBgBleed,
    })
  }

  return {
    reports,
    totalGutterViolations,
    totalBlackHalo,
    totalWhiteHalo,
    totalDarkBgBleed,
  }
}

function main() {
  const args = process.argv.slice(2)
  let checkPath = null
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--check' && args[i + 1]) checkPath = args[i + 1]
  }

  console.log(`Reading concept sheet: ${SRC_PATH}`)
  const srcImg = decodePngFile(SRC_PATH)
  if (srcImg.width !== 1024 || srcImg.height !== 1024) {
    throw new Error(`Expected 1024x1024 source concept atlas, got ${srcImg.width}x${srcImg.height}`)
  }

  // Extract & calibrate all 4 source quadrants at full 512x512 resolution
  // Source TL -> Q2 (Dense wall-pad backing cluster, flipped vertically so broad base is at v=0)
  // Calibrated to #8cc45a..#bce078 (mid ~#9ecc66) so Layer 1 VC #3b6248 multiplies cleanly to #254d27..#305e2e
  const srcTL = extractSourceQuadrant(srcImg, 0, 0, {
    flipY: true,
    preserveWarm: false,
    bfsTol: 9.0,
    removeEnclosedPockets: false, // dense overlapping pad: zero interior holes inside dark shaded leaves
    lumFloor: 0.42,
    lumCeil: 0.75,
    lumGamma: 0.72,
    satBoost: 0.92,
    satAdd: 0.08,
    satMax: 0.56,
    warmPull: 0.45,
    topTipLift: 0.14, // lift originally shaded tip leaves so flipped top (v=1) reads vividly
  })

  // Source TR -> Q0 (Wide fanned cascade / side-sprig cluster, Layer 2 primary)
  // Calibrated to #92c85e..#c2e27e (mid ~#9ecc66) so Layer 2 VC #79aa70 multiplies cleanly to #4c8733..#6ba63b
  const srcTR = extractSourceQuadrant(srcImg, 512, 0, {
    flipY: false,
    preserveWarm: false,
    bfsTol: 9.2,
    removeEnclosedPockets: true,
    minPocketStrictCore: 32,
    lumFloor: 0.41,
    lumCeil: 0.77,
    lumGamma: 0.68,
    satBoost: 1.02,
    satAdd: 0.10,
    satMax: 0.58,
    warmPull: 0.52,
    topTipLift: 0.06,
  })

  // Source BL -> Q1 (Delicate tapered trailing tip sprig, flipped vertically so base at v=0 & tip at v=1)
  // Calibrated to #9ad064..#cce886 (mid ~#b0dc74) so Layer 3 VC #c8df96 multiplies cleanly to #7ab842..#92cb54
  const srcBL = extractSourceQuadrant(srcImg, 0, 512, {
    flipY: true,
    preserveWarm: false,
    bfsTol: 9.2,
    removeEnclosedPockets: true,
    minPocketStrictCore: 28,
    lumFloor: 0.45,
    lumCeil: 0.80,
    lumGamma: 0.64,
    satBoost: 1.02,
    satAdd: 0.10,
    satMax: 0.60,
    warmPull: 0.50,
    topTipLift: 0.08,
  })

  // Source BR -> Q3 (Crown sprig with warm amber/gold buds, flipped vertically to match canonical v=0 base / v=1 tip!)
  // Broad crown base + golden-amber marigold buds anchor at v=0..0.65 and pendant ivy tips trail toward v=1
  // so downward gable/eave drape cards orient naturally right-side-up!
  // Leaves calibrated to rich saturated #5ea03a..#8cc24e (paired with warm-neutral VC #f4efe2..#fffaf0)
  // so golden-orange buds (#f2a82e..#ffcb47) read crisply at facade distance!
  const srcBR = extractSourceQuadrant(srcImg, 512, 512, {
    flipY: true,
    preserveWarm: true,
    bfsTol: 9.2,
    removeEnclosedPockets: true,
    minPocketStrictCore: 35,
    lumFloor: 0.30,
    lumCeil: 0.62,
    lumGamma: 0.74,
    satBoost: 1.06,
    satAdd: 0.06,
    satMax: 0.64,
    warmPull: 0.36,
    topTipLift: 0.06,
  })

  // ---------------------------------------------------------------------------
  // Assemble each 512x512 working cell with canonical v=0 bottom -> v=1 top
  // ---------------------------------------------------------------------------

  // Q2 (PNG Top-Left x:[0,255], y:[0,255]): Dense Wall-Pad Cluster from Src TL (vertically flipped)
  const workQ2 = new Float32Array(WORK_CELL * WORK_CELL * 4)
  const bbTL = measureBBox(srcTL)
  compositeLayer(workQ2, srcTL, {
    srcPivotX: (bbTL.minX + bbTL.maxX) * 0.5,
    srcPivotY: (bbTL.minY + bbTL.maxY) * 0.5,
    dstAnchorX: 256,
    dstAnchorY: 256,
    flipY: true,
    scale: 1.0,
    rotDeg: 0,
  })
  const fitQ2 = fitWorkCellToSafeBox(workQ2, { marginSide: 24, marginTop: 24, marginBot: 22 })

  // Q3 (PNG Top-Right x:[256,511], y:[0,255]): Crown Sprig with Warm Amber Buds from Src BR (vertically flipped)
  // Matches Q0/Q1/Q2 canonical v=0 base -> v=1 trailing tip so downward drape cards orient right-side-up!
  const workQ3 = new Float32Array(WORK_CELL * WORK_CELL * 4)
  const bbBR = measureBBox(srcBR)
  compositeLayer(workQ3, srcBR, {
    srcPivotX: (bbBR.minX + bbBR.maxX) * 0.5,
    srcPivotY: (bbBR.minY + bbBR.maxY) * 0.5,
    dstAnchorX: 256,
    dstAnchorY: 256,
    flipY: true,
    scale: 1.0,
    rotDeg: 0,
  })
  const fitQ3 = fitWorkCellToSafeBox(workQ3, { marginSide: 24, marginTop: 24, marginBot: 22 })

  // Q0 (PNG Bottom-Left x:[0,255], y:[256,511]): Wide Fanned Cascade Cluster from Src TR
  // Three whole un-cropped hand-painted branches emerging from ONE unified stem base (256, 482)
  // so Q0 forms a lush wide asymmetric fanned ivy sprig cluster with zero cropped-leaf artifacts!
  const workQ0 = new Float32Array(WORK_CELL * WORK_CELL * 4)
  // Back left-sweeping companion fork (whole sprig, cooler/shaded for depth overlap)
  compositeLayer(workQ0, srcTR, {
    srcPivotX: 98,
    srcPivotY: 472,
    dstAnchorX: 254,
    dstAnchorY: 480,
    flipX: true,
    flipY: false,
    scale: 0.80,
    rotDeg: 8,
    shadeMul: 0.86,
    coolShift: 0.30,
  })
  // Mid-center whole ascending inner shoot (whole sprig, zero crop -> crisp natural tip!)
  compositeLayer(workQ0, srcTR, {
    srcPivotX: 98,
    srcPivotY: 472,
    dstAnchorX: 256,
    dstAnchorY: 482,
    flipX: false,
    flipY: false,
    scale: 0.64,
    rotDeg: -38,
    shadeMul: 0.93,
    coolShift: 0.12,
  })
  // Hero right-sweeping primary arching sprig from Src TR
  compositeLayer(workQ0, srcTR, {
    srcPivotX: 98,
    srcPivotY: 472,
    dstAnchorX: 256,
    dstAnchorY: 482,
    flipX: false,
    flipY: false,
    scale: 0.90,
    rotDeg: -14,
    shadeMul: 1.04,
  })
  const fitQ0 = fitWorkCellToSafeBox(workQ0, { marginSide: 24, marginTop: 24, marginBot: 22 })

  // Q1 (PNG Bottom-Right x:[256,511], y:[256,511]): Delicate Tapered Trailing Tip Sprig from Src BL
  // Flipped vertically so attachment stem sits at bottom-center (v=0) and delicate tiny tips rise to v=1.
  // Two smaller whole un-cropped basal shoots widen the base naturally while tapering sharply into the single fine tip!
  const workQ1 = new Float32Array(WORK_CELL * WORK_CELL * 4)
  // Left basal whole shoot (reaches ~58% height with its own crisp tapered tiny tip leaves)
  compositeLayer(workQ1, srcBL, {
    srcPivotX: 264,
    srcPivotY: 40,
    dstAnchorX: 255,
    dstAnchorY: 480,
    flipX: true,
    flipY: true,
    scale: 0.60,
    rotDeg: -24,
    shadeMul: 0.86,
    coolShift: 0.25,
  })
  // Right basal whole shoot (reaches ~48% height, framing the base asymmetrically)
  compositeLayer(workQ1, srcBL, {
    srcPivotX: 264,
    srcPivotY: 40,
    dstAnchorX: 258,
    dstAnchorY: 480,
    flipX: false,
    flipY: true,
    scale: 0.50,
    rotDeg: 26,
    shadeMul: 0.90,
    coolShift: 0.16,
  })
  // Hero delicate trailing tip runner (full length of Src BL flipped vertically, sunlit tip at top v=1)
  compositeLayer(workQ1, srcBL, {
    srcPivotX: 264,
    srcPivotY: 40,
    dstAnchorX: 256,
    dstAnchorY: 482,
    flipX: false,
    flipY: true,
    scaleX: 1.12,
    scaleY: 1.04,
    rotDeg: 0,
    shadeMul: 1.04,
  })
  const fitQ1 = fitWorkCellToSafeBox(workQ1, { marginSide: 24, marginTop: 24, marginBot: 22 })

  // Premultiplied downsample (512->256 per cell) + exact per-quadrant 2D EDT Voronoi RGB dilation
  const cellQ0 = downsampleAndDilateCell(fitQ0)
  const cellQ1 = downsampleAndDilateCell(fitQ1)
  const cellQ2 = downsampleAndDilateCell(fitQ2)
  const cellQ3 = downsampleAndDilateCell(fitQ3)

  // Assemble final 512x512 RGBA PNG in canonical flipY=true layout:
  //   Top-Left     (0,   0)   = Q2 (u:[0..0.5], v:[0.5..1])
  //   Top-Right    (256, 0)   = Q3 (u:[0.5..1], v:[0.5..1])
  //   Bottom-Left  (0,   256) = Q0 (u:[0..0.5], v:[0..0.5])
  //   Bottom-Right (256, 256) = Q1 (u:[0.5..1], v:[0..0.5])
  const atlasData = new Uint8ClampedArray(FINAL_SIZE * FINAL_SIZE * 4)
  blitCell(atlasData, cellQ2, 0, 0)
  blitCell(atlasData, cellQ3, FINAL_CELL, 0)
  blitCell(atlasData, cellQ0, 0, FINAL_CELL)
  blitCell(atlasData, cellQ1, FINAL_CELL, FINAL_CELL)

  const atlasImg = { width: FINAL_SIZE, height: FINAL_SIZE, data: atlasData }
  encodePngFile(OUT_PATH, atlasImg)
  console.log(`Wrote 512x512 RGBA atlas: ${OUT_PATH}`)

  const metrics = verifyAtlas(atlasImg)
  console.log('\n=== Verification Metrics ===')
  for (const r of metrics.reports) {
    console.log(
      `${r.id} [${r.label}]: fill=${r.fillPct}% (solid=${r.solidPct}%), ` +
      `bbox=[${r.bbox.join(',')}], margins=[L:${r.margins[0]},T:${r.margins[1]},R:${r.margins[2]},B:${r.margins[3]}], ` +
      `inkAspect=${r.inkAspect}, baseX=${r.baseCenterX}, leafMean=${r.meanLeafHex}` +
      (r.warmBudPx ? `, warmBuds=${r.warmBudPx}px (${r.warmBudPct}%, ${r.warmBudHex})` : '') +
      `, gutterBad=${r.gutterBad}, blackHalo=${r.blackHalo}, whiteHalo=${r.whiteHalo}, darkBgBleed=${r.darkBgBleed}`,
    )
  }
  console.log(
    `Totals: gutterViolations=${metrics.totalGutterViolations}, ` +
    `blackHalo=${metrics.totalBlackHalo}, whiteHalo=${metrics.totalWhiteHalo}, darkBgBleed=${metrics.totalDarkBgBleed}`,
  )

  if (checkPath) {
    const checkImg = buildVisualCheckComposite(atlasImg)
    encodePngFile(checkPath, checkImg)
    console.log(`Wrote visual check composite: ${checkPath}`)
  }

  if (metrics.totalGutterViolations > 0 || metrics.totalBlackHalo > 0 || metrics.totalWhiteHalo > 0) {
    process.exitCode = 1
  }
}

main()
