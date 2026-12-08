// Deterministic zero-dependency procedural generator for `vine-v2` Round 1 low-noise botanical atlases:
//   1. `src/vine-v2/assets/vine-v2-leaves-2x2.png` (512x512 RGBA, 2048->512 4x4 supersampled, per-quadrant EDT)
//   2. `src/vine-v2/assets/vine-v2-buds.png`       (128x128 RGBA, 512->128 4x4 supersampled, exact EDT)
//
// Follows GPT Decision 1 (Calm, Flat, Low-Noise painterly albedo):
//   - ZERO black comic outlines
//   - ZERO baked harsh specular highlights or dark undersides
//   - ZERO baked orange buds inside the leaf atlas
//   - Canonical flipY=true orientation: v=0 petiole/stem base at cell BOTTOM, v=1 tip at cell TOP
//   - Strict >=10px gutter on leaf quadrants (>=8px on 128x128 buds) + exact 2D Voronoi EDT RGB dilation
//
// Usage:
//   node scripts/generate-vine-v2-atlas.mjs
//   node scripts/generate-vine-v2-atlas.mjs --check <path-to-composite-check.png>
import { encodePngFile, resolveWorkspacePath } from './png-node.mjs'

const LEAF_OUT_PATH = resolveWorkspacePath('src', 'vine-v2', 'assets', 'vine-v2-leaves-2x2.png')
const BUD_OUT_PATH = resolveWorkspacePath('src', 'vine-v2', 'assets', 'vine-v2-buds.png')

const SS = 4
const LEAF_CELL = 256
const LEAF_WORK_CELL = LEAF_CELL * SS // 1024 per quadrant -> 2048x2048 full working atlas
const LEAF_GUTTER = 10

const BUD_SIZE = 128
const BUD_WORK = BUD_SIZE * SS // 512x512 working bud sprite
const BUD_GUTTER = 8

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v
}

function lerp(a, b, t) {
  return a + (b - a) * t
}

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1)
  return t * t * (3 - 2 * t)
}

/** Polynomial smooth-minimum for crisp convex tips + organic concave leaf sinuses. */
function smin(a, b, k) {
  const h = clamp(0.5 + 0.5 * (b - a) / k, 0, 1)
  return lerp(b, a, h) - k * h * (1 - h)
}

/** Smooth value noise (low frequency painterly brushstroke variation, strictly calm +-2%). */
function hash2(ix, iy, seed) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)
  n = (n ^ (n >>> 13)) >>> 0
  n = Math.imul(n, 1274126177) >>> 0
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295
}

function valueNoise2D(x, y, seed) {
  const ix = Math.floor(x), iy = Math.floor(y)
  const fx = x - ix, fy = y - iy
  const ux = fx * fx * (3 - 2 * fx)
  const uy = fy * fy * (3 - 2 * fy)
  const a = hash2(ix, iy, seed)
  const b = hash2(ix + 1, iy, seed)
  const c = hash2(ix, iy + 1, seed)
  const d = hash2(ix + 1, iy + 1, seed)
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy)
}

function fbm2D(x, y, seed) {
  return (
    valueNoise2D(x, y, seed) * 0.65 +
    valueNoise2D(x * 2.13 + 7.1, y * 2.13 - 3.7, seed + 19) * 0.35
  )
}

/**
 * Exact O(W*H) 2D Euclidean Voronoi nearest-seed transform (Felzenszwalb-Huttenlocher).
 * Returns Int32Array of length w*h storing the index (sy * w + sx) of the exact nearest seed pixel.
 */
function exactNearestSeed2D(w, h, isSeedMask) {
  const INF = 1e15
  const bestY = new Int32Array(w * h)
  const dy2 = new Float64Array(w * h)
  bestY.fill(-1)
  dy2.fill(INF)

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

/** Distance & parameter t along a quadratic Bezier curve evaluated via 18 polyline samples. */
function makeCurveSampler(p0, p1, p2, samples = 24) {
  const pts = []
  for (let i = 0; i <= samples; i++) {
    const t = i / samples
    const it = 1 - t
    pts.push([
      it * it * p0[0] + 2 * it * t * p1[0] + t * t * p2[0],
      it * it * p0[1] + 2 * it * t * p1[1] + t * t * p2[1],
      t,
    ])
  }
  return (x, y) => {
    let bestD2 = 1e15
    let bestT = 0
    let bestSide = 0
    for (let i = 0; i < samples; i++) {
      const ax = pts[i][0], ay = pts[i][1]
      const bx = pts[i + 1][0], by = pts[i + 1][1]
      const abx = bx - ax, aby = by - ay
      const len2 = abx * abx + aby * aby
      const u = len2 > 1e-12 ? clamp(((x - ax) * abx + (y - ay) * aby) / len2, 0, 1) : 0
      const px = ax + abx * u, py = ay + aby * u
      const dx = x - px, dy = y - py
      const d2 = dx * dx + dy * dy
      if (d2 < bestD2) {
        bestD2 = d2
        bestT = lerp(pts[i][2], pts[i + 1][2], u)
        // Cross product gives signed side across stem for gentle cylindrical shading
        const invL = len2 > 1e-12 ? 1 / Math.sqrt(len2) : 0
        bestSide = (dx * (-aby) + dy * abx) * invL
      }
    }
    return { dist: Math.sqrt(bestD2), t: bestT, side: bestSide }
  }
}

/** Porter-Duff source-over composite onto float RGBA working buffer (premultiplied-safe). */
function blendPixel(buf, idx4, sr, sg, sb, sa) {
  if (sa <= 1e-4) return
  const da = buf[idx4 + 3]
  const outA = sa + da * (1 - sa)
  if (outA <= 1e-5) return
  const inv = 1 / outA
  buf[idx4] = (sr * sa + buf[idx4] * da * (1 - sa)) * inv
  buf[idx4 + 1] = (sg * sa + buf[idx4 + 1] * da * (1 - sa)) * inv
  buf[idx4 + 2] = (sb * sa + buf[idx4 + 2] * da * (1 - sa)) * inv
  buf[idx4 + 3] = outA
}

/**
 * Draw a smooth tapered curved stem/petiole in normalized [0..1] cell coords.
 * Clean calm olive-green stem (#76ab4d -> #89bd5c), zero dark outline.
 */
function paintCurvedStem(buf, W, H, p0, p1, p2, rStart, rEnd, opts = {}) {
  const sample = makeCurveSampler(p0, p1, p2, 28)
  const rMax = Math.max(rStart, rEnd) + 0.012
  const minX = clamp(Math.floor((Math.min(p0[0], p1[0], p2[0]) - rMax) * W), 0, W - 1)
  const maxX = clamp(Math.ceil((Math.max(p0[0], p1[0], p2[0]) + rMax) * W), 0, W - 1)
  const minY = clamp(Math.floor((Math.min(p0[1], p1[1], p2[1]) - rMax) * H), 0, H - 1)
  const maxY = clamp(Math.ceil((Math.max(p0[1], p1[1], p2[1]) + rMax) * H), 0, H - 1)

  const baseCol = opts.baseCol ?? [118, 170, 78]
  const tipCol = opts.tipCol ?? [140, 194, 92]
  const aa = 1.35 / W

  for (let py = minY; py <= maxY; py++) {
    const ny = (py + 0.5) / H
    for (let px = minX; px <= maxX; px++) {
      const nx = (px + 0.5) / W
      const { dist, t, side } = sample(nx, ny)
      const rad = lerp(rStart, rEnd, t)
      const a = smoothstep(rad + aa, rad - aa, dist)
      if (a <= 0.002) continue

      // Ultra-calm subtle cylindrical fullness across stem (+-5% only, no harsh outline!)
      const cyl = 1.0 - 0.05 * clamp((dist / Math.max(rad, 1e-4)) ** 2, 0, 1) + 0.03 * clamp(side / Math.max(rad, 1e-4), -1, 1)
      const r = clamp(lerp(baseCol[0], tipCol[0], t) * cyl, 0, 255)
      const g = clamp(lerp(baseCol[1], tipCol[1], t) * cyl, 0, 255)
      const b = clamp(lerp(baseCol[2], tipCol[2], t) * cyl, 0, 255)
      blendPixel(buf, (py * W + px) * 4, r, g, b, a)
    }
  }
}

/**
 * Evaluate exact signed distance of one pointed botanical English ivy lobe in lobe-local coords:
 *   - lobe origin (0,0) = petiole hub, pointing along +Y (lobe axial coord t in [0, L])
 *   - FULL CONVEX rounded-triangular cheeks (power < 1, zero concave bat-wing pinching!)
 *     sweeping smoothly to a crisp ~48° pointed botanical apex at t = L.
 */
function lobeSDF(lx, ly, len, halfW, bend = 0, shoulderPos = 0.36, tipExp = 0.74) {
  const tRaw = ly / len
  const tClamped = clamp(tRaw, 0, 1)
  const curveX = bend * len * tClamped * (1 - tClamped) * 2.0
  const ax = Math.abs(lx - curveX)

  if (tRaw < 0) {
    // Narrower smooth stem-join into central palm so adjacent lobes keep crisp deep sinuses!
    return Math.hypot(ax, ly) - halfW * 0.44
  }
  if (tRaw > 1) {
    return Math.hypot(ax, ly - len)
  }

  // Full convex English ivy lobe profile:
  //   - base -> shoulder: flares cleanly outward from narrow sinus base to full convex cheek
  //   - shoulder -> apex: convex rounded-triangular taper to a crisp pointed tip at s = 1
  let w
  if (tRaw < shoulderPos) {
    const u = tRaw / shoulderPos
    w = halfW * lerp(0.46, 1.0, Math.sin(u * Math.PI * 0.5))
  } else {
    const s = (tRaw - shoulderPos) / (1 - shoulderPos)
    // Convex exponent (< 1) keeps lush full ivy cheeks while converging sharply to a pointed tip
    w = halfW * Math.pow(Math.max(0, 1 - s), tipExp) * (1 - 0.12 * s)
  }

  const slopeScale = tRaw > shoulderPos ? 0.80 : 0.92
  const dSide = (ax - w) * slopeScale
  const dTip = ly - len
  return Math.max(dSide, dTip)
}

/**
 * Paint one crisp, calm, flat-lit botanical English ivy leaf (5-lobed or 3-lobed)
 * centered around its petiole attachment hub (hubX, hubY) in normalized [0..1] cell coords.
 *
 * Orientation convention: `angleRad = 0` points STRAIGHT UP (`-Y` in PNG coords -> `v = 1`).
 */
function paintIvyLeaf(buf, W, H, spec) {
  const {
    hubX, hubY,
    scale = 1.0,
    angleRad = 0,
    lobed = 5, // 5 = mature English ivy, 3 = sleek pointed young ivy
    seed = 1,
    toneShift = 0, // subtle calm tone offset (-0.04..+0.04)
    castSoftAO = true,
  } = spec

  const cosA = Math.cos(angleRad)
  const sinA = Math.sin(angleRad)

  // Deeply-lobed authentic English ivy (Hedera helix) silhouettes with full convex cheeks
  // and distinct deep U-V sinuses! Slight organic asymmetry (~3%) avoids mechanical mirroring.
  const lobes = lobed === 5
    ? [
      // Central hero terminal lobe (tall, classic pointed English ivy spire)
      { ang: 0.015, len: 0.675, w: 0.188, bend: -0.022, sh: 0.35, exp: 0.76, veinW: 0.0145, secVeins: true },
      // Upper-left bold outward wing lobe
      { ang: -0.94, len: 0.555, w: 0.168, bend: 0.024, sh: 0.36, exp: 0.75, veinW: 0.0120, secVeins: true },
      // Upper-right bold outward wing lobe
      { ang: 0.97, len: 0.538, w: 0.164, bend: -0.022, sh: 0.36, exp: 0.75, veinW: 0.0120, secVeins: true },
      // Lower-left distinct basal ear lobe
      { ang: -1.86, len: 0.355, w: 0.136, bend: 0.018, sh: 0.38, exp: 0.74, veinW: 0.0092, secVeins: false },
      // Lower-right distinct basal ear lobe
      { ang: 1.89, len: 0.342, w: 0.132, bend: -0.018, sh: 0.38, exp: 0.74, veinW: 0.0092, secVeins: false },
    ]
    : [
      // Sleek 3-lobed young English ivy leaf: graceful tall apex + unmistakable swept side wings!
      { ang: 0.018, len: 0.690, w: 0.182, bend: -0.028, sh: 0.33, exp: 0.78, veinW: 0.0140, secVeins: true },
      { ang: -0.92, len: 0.455, w: 0.148, bend: 0.026, sh: 0.36, exp: 0.75, veinW: 0.0110, secVeins: true },
      { ang: 0.95, len: 0.438, w: 0.144, bend: -0.024, sh: 0.36, exp: 0.75, veinW: 0.0110, secVeins: true },
    ]

  const lobePre = lobes.map(lb => ({
    ...lb,
    c: Math.cos(lb.ang),
    s: Math.sin(lb.ang),
  }))

  const boundR = 0.78 * scale
  const minX = clamp(Math.floor((hubX - boundR) * W), 0, W - 1)
  const maxX = clamp(Math.ceil((hubX + boundR) * W), 0, W - 1)
  const minY = clamp(Math.floor((hubY - boundR) * H), 0, H - 1)
  const maxY = clamp(Math.ceil((hubY + boundR) * H), 0, H - 1)

  const aa = 1.35 / (W * scale)
  // Crisp deep botanical sinuses (tighter smooth-min fillet so all 3/5 lobes read clearly!)
  const filletK = lobed === 5 ? 0.044 : 0.046
  const palmRad = lobed === 5 ? 0.138 : 0.132

  // Calm flat-lit Genshin ivy palette (#8cc45e .. #a6d674) — ZERO baked harsh shadow/highlight!
  const colHub = [138, 194, 93]     // #8ac25d (calm fresh base near petiole)
  const colMid = [150, 206, 102]    // #96ce66 (core stylized Mondstadt ivy green)
  const colTip = [165, 216, 115]    // #a5d873 (fresh gently lifted tips)
  const colVein = [186, 230, 136]   // #bae688 (delicate pale primary veins, +7% delta)

  for (let py = minY; py <= maxY; py++) {
    const ny = (py + 0.5) / H
    const dyW = ny - hubY
    for (let px = minX; px <= maxX; px++) {
      const nx = (px + 0.5) / W
      const dxW = nx - hubX

      // Leaf-local space: +Y is leaf forward tip (`-Y` in PNG when angleRad=0)
      const lx = (dxW * cosA + dyW * sinA) / scale
      const ly = (dxW * sinA - dyW * cosA) / scale

      if (lx * lx + ly * ly > 0.62) continue

      let d = Math.hypot(lx, ly - 0.04) - palmRad
      let maxVein = 0

      for (let k = 0; k < lobePre.length; k++) {
        const lb = lobePre[k]
        const uX = lx * lb.c - ly * lb.s
        const uY = lx * lb.s + ly * lb.c

        const dl = lobeSDF(uX, uY, lb.len, lb.w, lb.bend, lb.sh, lb.exp)
        d = smin(d, dl, filletK)

        if (uY > -0.04 && uY < lb.len * 1.02) {
          const t = clamp(uY / lb.len, 0, 1)
          const curveX = lb.bend * lb.len * t * (1 - t) * 2.0
          const perp = Math.abs(uX - curveX)

          // Primary vein along lobe midline, tapering gracefully toward apex
          const vw = lb.veinW * lerp(1.0, 0.22, Math.pow(t, 0.78))
          const fadeTip = smoothstep(0.94, 0.76, t)
          const fadeBase = smoothstep(-0.02, 0.04, t)
          const vPrim = Math.exp(-((perp / Math.max(vw, 1e-4)) ** 2) * 1.9) * fadeTip * fadeBase
          if (vPrim > maxVein) maxVein = vPrim

          // Subtle arcuate secondary veins on major lobes (ultra-calm +3.5% delta)
          if (lb.secVeins && t > 0.16 && t < 0.78 && perp > vw * 0.65) {
            const branches = [0.22, 0.42, 0.62]
            for (let b = 0; b < branches.length; b++) {
              const t0 = branches[b]
              if (t < t0) continue
              const expectedPerp = (t - t0) * lb.len * 0.68 + Math.pow(t - t0, 2) * lb.len * 0.40
              const dSec = Math.abs(perp - expectedPerp)
              const reach = smoothstep(0.24, 0.04, t - t0) * smoothstep(lb.w * 0.88, lb.w * 0.22, perp)
              const sw = lb.veinW * 0.46
              const vSec = Math.exp(-((dSec / sw) ** 2) * 2.2) * reach * 0.50
              if (vSec > maxVein) maxVein = vSec
            }
          }
        }
      }

      // Authentic cordate basal notch wrapping around petiole attachment
      if (lobed === 5) {
        const notchD = Math.hypot(lx, ly + 0.155) - 0.095
        d = Math.max(d, -notchD)
      } else {
        // Gentle subtle rounded-cordate base on 3-lobed leaf
        const notchD = Math.hypot(lx, ly + 0.165) - 0.072
        d = Math.max(d, -notchD)
      }

      // Continuous smooth radial progress (zero internal seams!)
      const radHub = clamp(Math.hypot(lx, ly) / 0.62, 0, 1)
      const fwdGrad = clamp((ly + 0.15) / 0.82, 0, 1)

      // Subtle organic margin micro-wave guarded away from lobe tips
      const ang = Math.atan2(ly, lx)
      const tipGuard = smoothstep(0.90, 0.62, radHub)
      const microWave = (Math.sin(ang * 8 + seed * 2.3) * 0.0020 + Math.cos(ang * 13 - seed * 1.7) * 0.0012) * tipGuard
      const dFinal = d + microWave

      const idx4 = (py * W + px) * 4

      // Ultra-soft calm contact overlap AO onto any leaf already painted behind this leaf (max 6.5%!)
      if (castSoftAO && dFinal > 0 && dFinal < 0.052 && buf[idx4 + 3] > 0.05) {
        const shadow = (1 - smoothstep(0, 0.052, dFinal)) * 0.068
        buf[idx4] *= (1 - shadow)
        buf[idx4 + 1] *= (1 - shadow * 0.94)
        buf[idx4 + 2] *= (1 - shadow * 0.88)
      }

      const alpha = smoothstep(aa, -aa, dFinal)
      if (alpha <= 0.002) continue

      // 100% continuous, seamless flat-lit painterly blade gradient
      const bladeT = clamp(radHub * 0.65 + fwdGrad * 0.35, 0, 1)
      let r, g, b
      if (bladeT < 0.55) {
        const u = bladeT / 0.55
        r = lerp(colHub[0], colMid[0], u)
        g = lerp(colHub[1], colMid[1], u)
        b = lerp(colHub[2], colMid[2], u)
      } else {
        const u = (bladeT - 0.55) / 0.45
        r = lerp(colMid[0], colTip[0], u)
        g = lerp(colMid[1], colTip[1], u)
        b = lerp(colMid[2], colTip[2], u)
      }

      // Whisper-gentle painterly watercolor mottling (+-2% max -> calm, never noisy!)
      const brush = (fbm2D(lx * 5.0 + seed * 3.1, ly * 5.0 - seed * 2.7, seed * 17) - 0.5) * 0.038
      // Ultra-gentle fresh rim lift right near the leaf edge (+2.5%, zero dark outline!)
      const rimFresh = smoothstep(-0.070, -0.004, dFinal) * 0.024
      // Subtle vein blend (+6.5% max luminance delta -> calm botanical clarity)
      const veinMix = clamp(maxVein * 0.44, 0, 0.46)

      const mul = 1.0 + brush + rimFresh + toneShift
      r = lerp(r * mul, colVein[0], veinMix)
      g = lerp(g * mul, colVein[1], veinMix)
      b = lerp(b * mul, colVein[2], veinMix)

      // Tiny pale olive petiole hub spot where palmate veins converge
      const hubSpot = smoothstep(0.052, 0.0, Math.hypot(lx, ly - 0.01)) * 0.26
      r = lerp(r, 180, hubSpot)
      g = lerp(g, 224, hubSpot)
      b = lerp(b, 128, hubSpot)

      blendPixel(buf, idx4, clamp(r, 0, 255), clamp(g, 0, 255), clamp(b, 0, 255), alpha)
    }
  }
}

/**
 * Paint a dainty pointed olive-green bract leaflet along the bud spray stem
 * so the lower spray knits organically into ivy foliage instead of bare sticks.
 */
function paintTinyBract(buf, W, H, spec) {
  const { cx, cy, len, halfW, angleRad = 0 } = spec
  const cosA = Math.cos(angleRad), sinA = Math.sin(angleRad)
  const bound = len * 1.25
  const minX = clamp(Math.floor((cx - bound) * W), 0, W - 1)
  const maxX = clamp(Math.ceil((cx + bound) * W), 0, W - 1)
  const minY = clamp(Math.floor((cy - bound) * H), 0, H - 1)
  const maxY = clamp(Math.ceil((cy + bound) * H), 0, H - 1)
  const aa = 1.35 / W

  for (let py = minY; py <= maxY; py++) {
    const ny = (py + 0.5) / H
    const dy = ny - cy
    for (let px = minX; px <= maxX; px++) {
      const nx = (px + 0.5) / W
      const dx = nx - cx
      const lx = dx * cosA + dy * sinA
      const ly = dx * sinA - dy * cosA
      if (ly < -0.02 || ly > len + 0.02) continue
      const t = clamp(ly / len, 0, 1)
      const w = halfW * Math.sin(Math.PI * Math.pow(t, 0.78))
      const d = Math.max((Math.abs(lx) - w) * 0.85, -ly, ly - len)
      const a = smoothstep(aa, -aa, d)
      if (a <= 0.002) continue
      const r = lerp(116, 148, t)
      const g = lerp(168, 204, t)
      const b = lerp(76, 98, t)
      blendPixel(buf, (py * W + px) * 4, r, g, b, a)
    }
  }
}

/**
 * Paint a delicate painterly Mondstadt marigold floweret (5 graceful oval petals + warm amber heart)
 * OR a sleek pointed teardrop golden-amber bud (`#ea9a2c -> #ffd056`) with a tiny olive calyx base.
 */
function paintAmberBud(buf, W, H, spec) {
  const {
    cx, cy,
    rx, ry,
    angleRad = 0,
    isBlossom = false,
    seed = 1,
  } = spec

  const cosA = Math.cos(angleRad), sinA = Math.sin(angleRad)
  const bound = Math.max(rx, ry) * (isBlossom ? 1.85 : 1.55)
  const minX = clamp(Math.floor((cx - bound) * W), 0, W - 1)
  const maxX = clamp(Math.ceil((cx + bound) * W), 0, W - 1)
  const minY = clamp(Math.floor((cy - bound) * H), 0, H - 1)
  const maxY = clamp(Math.ceil((cy + bound) * H), 0, H - 1)
  const aa = 1.35 / W

  for (let py = minY; py <= maxY; py++) {
    const ny = (py + 0.5) / H
    const dy = ny - cy
    for (let px = minX; px <= maxX; px++) {
      const nx = (px + 0.5) / W
      const dx = nx - cx
      // Local +Y points toward bud/floweret tip (`-Y` in PNG when angleRad=0)
      const lx = dx * cosA + dy * sinA
      const ly = dx * sinA - dy * cosA
      const idx4 = (py * W + px) * 4

      if (isBlossom) {
        // Delicate painterly 5-petal Mondstadt marigold floweret (slender distinct petals!)
        const rad = Math.hypot(lx, ly)
        const ang = Math.atan2(ly, lx)
        const pWave = 0.5 + 0.5 * Math.cos(ang * 5 + seed)
        // Deeper petal notches + gracefully rounded petal tips (0.42 core -> 1.06 petal tips)
        const rMax = rx * (0.40 + 0.66 * Math.pow(pWave, 0.82))
        const a = smoothstep(rMax + aa, rMax - aa, rad)
        if (a <= 0.002) continue

        const t = clamp(rad / Math.max(rMax, 1e-4), 0, 1)
        // Warm marigold-orange heart (#ea9a2c) -> luminous golden petals (#ffd056 -> #ffe480)
        let r = lerp(236, 255, smoothstep(0.16, 0.86, t))
        let g = lerp(152, 212, smoothstep(0.14, 0.88, t))
        let b = lerp(42, 88, smoothstep(0.20, 0.90, t))
        // Delicate central petal ridge highlight & soft cleft warmth
        const ridge = Math.pow(pWave, 2.2) * smoothstep(0.22, 0.78, t) * 0.10
        const cleft = (1 - pWave) * smoothstep(0.18, 0.72, t) * 0.16
        r = clamp(r * (1 + ridge * 0.35 - cleft * 0.35), 0, 255)
        g = clamp(g * (1 + ridge * 0.65 - cleft * 0.85), 0, 255)
        b = clamp(b * (1 + ridge * 0.95 - cleft * 1.15), 0, 255)
        // Crisp warm amber-orange pollen eye at center
        const eye = smoothstep(0.32, 0.10, t)
        r = lerp(r, 230, eye * 0.72)
        g = lerp(g, 130, eye * 0.72)
        b = lerp(b, 30, eye * 0.72)
        // Tiny sunlit stamen dot at very center
        const dot = smoothstep(0.11, 0.02, t)
        r = lerp(r, 255, dot * 0.65)
        g = lerp(g, 224, dot * 0.65)
        b = lerp(b, 110, dot * 0.65)
        blendPixel(buf, idx4, r, g, b, a)
      } else {
        // Sleek graceful pointed teardrop bud (NOT a round lollipop sphere!)
        // Parameterize u in [-1 (base) .. +1 (pointed apex)]
        const u = ly / ry
        let aBud = 0
        if (u >= -1.08 && u <= 1.08) {
          const t = clamp((u + 1) * 0.5, 0, 1) // 0=base, 1=pointed tip
          // Teardrop profile: plump rounded lower belly at t~0.34, tapering to crisp pointed tip at t=1!
          const halfW = rx * Math.sin(Math.PI * Math.pow(t, 0.68)) * (1 - 0.18 * t)
          const dSide = (Math.abs(lx) - halfW) * 0.86
          const dEnd = Math.max(-ly - ry, ly - ry)
          const dTear = Math.max(dSide, dEnd)
          aBud = smoothstep(aa, -aa, dTear)
        }
        if (aBud > 0.002) {
          const tTop = clamp((u + 1) * 0.5, 0, 1)
          const hiDist = Math.hypot((lx + rx * 0.20) / Math.max(rx, 1e-4), (ly - ry * 0.18) / Math.max(ry, 1e-4))
          const hi = smoothstep(0.88, 0.12, hiDist)
          // Warm marigold amber base (#ea9a2c) -> luminous sunlit golden tip (#ffd056)
          let r = lerp(234, 255, smoothstep(0.05, 0.92, tTop))
          let g = lerp(150, 210, smoothstep(0.05, 0.92, tTop))
          let b = lerp(42, 86, smoothstep(0.10, 0.95, tTop))
          r = lerp(r, 255, hi * 0.28)
          g = lerp(g, 232, hi * 0.28)
          b = lerp(b, 128, hi * 0.28)
          blendPixel(buf, idx4, r, g, b, aBud)
        }

        // Whisper-dainty tiny cupped olive sepal base hugging only the very bottom 18% of teardrop
        const calD = Math.hypot(lx / (rx * 0.56), (ly + ry * 0.88) / (ry * 0.24)) - 1.0
        const aCal = smoothstep(aa, -aa, calD * ry * 0.24)
        if (aCal > 0.002) {
          blendPixel(buf, idx4, 122, 174, 78, aCal)
        }
      }
    }
  }
}

/**
 * Premultiplied SS x SS box downsample + strict gutter zeroing + exact per-cell 2D Voronoi EDT RGB dilation.
 */
function downsampleAndDilateCell(workFloat, workW, finalW, gutterPx) {
  const out = new Uint8ClampedArray(finalW * finalW * 4)
  const scale = workW / finalW

  for (let dy = 0; dy < finalW; dy++) {
    for (let dx = 0; dx < finalW; dx++) {
      let sRa = 0, sGa = 0, sBa = 0, sA = 0
      const sy0 = dy * scale, sx0 = dx * scale
      for (let oy = 0; oy < scale; oy++) {
        for (let ox = 0; ox < scale; ox++) {
          const si = ((sy0 + oy) * workW + (sx0 + ox)) * 4
          const a = workFloat[si + 3]
          sRa += workFloat[si] * a
          sGa += workFloat[si + 1] * a
          sBa += workFloat[si + 2] * a
          sA += a
        }
      }
      const avgA = sA / (scale * scale)
      const di = (dy * finalW + dx) * 4
      const inGutter = dx < gutterPx || dx >= finalW - gutterPx || dy < gutterPx || dy >= finalW - gutterPx
      if (inGutter || avgA < 0.01) {
        out[di] = 0; out[di + 1] = 0; out[di + 2] = 0; out[di + 3] = 0
      } else {
        out[di] = clamp(Math.round(sRa / sA), 0, 255)
        out[di + 1] = clamp(Math.round(sGa / sA), 0, 255)
        out[di + 2] = clamp(Math.round(sBa / sA), 0, 255)
        out[di + 3] = clamp(Math.round(avgA * 255), 0, 255)
      }
    }
  }

  // Exact 2D Voronoi EDT RGB dilation strictly within this cell:
  // EVERY pixel with alpha < 255 inherits exact RGB of its nearest opaque pixel (alpha >= 220)!
  const seedMask = new Uint8Array(finalW * finalW)
  for (let i = 0; i < finalW * finalW; i++) {
    if (out[i * 4 + 3] >= 220) seedMask[i] = 1
  }
  const nearest = exactNearestSeed2D(finalW, finalW, seedMask)
  const srcRgb = new Uint8ClampedArray(out)
  for (let i = 0; i < finalW * finalW; i++) {
    if (out[i * 4 + 3] < 255) {
      const ni = nearest[i]
      if (ni >= 0) {
        out[i * 4] = srcRgb[ni * 4]
        out[i * 4 + 1] = srcRgb[ni * 4 + 1]
        out[i * 4 + 2] = srcRgb[ni * 4 + 2]
      }
    }
  }
  return out
}

function blitCell(atlasData, atlasW, cellData, cellW, dstOx, dstOy) {
  for (let y = 0; y < cellW; y++) {
    const srcRow = y * cellW * 4
    const dstRow = ((dstOy + y) * atlasW + dstOx) * 4
    atlasData.set(cellData.subarray(srcRow, srcRow + cellW * 4), dstRow)
  }
}

/** Build each of the 4 canonical flipY=true leaf quadrants at 1024x1024 working resolution. */
function buildLeafQuadrants() {
  const W = LEAF_WORK_CELL, H = LEAF_WORK_CELL

  // ---------------------------------------------------------------------------
  // Q0 (PNG Bottom-Left): Single Mature 5-Lobed English Ivy Leaf on slender petiole
  // v=0 petiole base at bottom-center (0.50, 0.944), crisp apex at top (0.50, 0.056)
  // ---------------------------------------------------------------------------
  const q0 = new Float32Array(W * H * 4)
  paintCurvedStem(q0, W, H, [0.500, 0.944], [0.492, 0.840], [0.500, 0.695], 0.0112, 0.0096)
  paintIvyLeaf(q0, W, H, {
    hubX: 0.500,
    hubY: 0.700,
    scale: 0.955,
    angleRad: 0.0,
    lobed: 5,
    seed: 11,
    toneShift: 0.0,
    castSoftAO: false,
  })

  // ---------------------------------------------------------------------------
  // Q1 (PNG Bottom-Right): Single Sleek 3-Lobed Young Pointed Ivy Leaf on slender petiole
  // v=0 petiole base at bottom-center (0.50, 0.944), fine pointed tip at top (0.50, 0.056)
  // ---------------------------------------------------------------------------
  const q1 = new Float32Array(W * H * 4)
  paintCurvedStem(q1, W, H, [0.500, 0.944], [0.488, 0.845], [0.502, 0.732], 0.0105, 0.0088)
  paintIvyLeaf(q1, W, H, {
    hubX: 0.502,
    hubY: 0.735,
    scale: 0.985,
    angleRad: -0.02,
    lobed: 3,
    seed: 23,
    toneShift: 0.024, // slightly fresher young sunlit ivy leaf
    castSoftAO: false,
  })

  // ---------------------------------------------------------------------------
  // Q2 (PNG Top-Left): Clean 3-Leaf Small Twig with explicit petiole-to-stem attachment
  // 1 main mature 5-lobed leaf + 2 smaller alternating side leaves, calm flat-lit green
  // ---------------------------------------------------------------------------
  const q2 = new Float32Array(W * H * 4)
  // Graceful slender twig stem rising from bottom-center (0.50, 0.944) to upper hero leaf hub
  paintCurvedStem(q2, W, H, [0.500, 0.944], [0.484, 0.720], [0.504, 0.455], 0.0115, 0.0082)
  // Explicit petiole to lower-left alternating leaf
  paintCurvedStem(q2, W, H, [0.491, 0.790], [0.422, 0.745], [0.355, 0.692], 0.0088, 0.0072)
  // Explicit petiole to mid-right alternating leaf
  paintCurvedStem(q2, W, H, [0.493, 0.635], [0.574, 0.595], [0.648, 0.556], 0.0088, 0.0072)

  // Leaf 1 (Lower-Left alternating 5-lobed leaf, subtle -2% calm backing depth)
  paintIvyLeaf(q2, W, H, {
    hubX: 0.350,
    hubY: 0.688,
    scale: 0.520,
    angleRad: -0.82,
    lobed: 5,
    seed: 31,
    toneShift: -0.022,
    castSoftAO: true,
  })
  // Leaf 2 (Mid-Right alternating 5-lobed leaf)
  paintIvyLeaf(q2, W, H, {
    hubX: 0.652,
    hubY: 0.554,
    scale: 0.540,
    angleRad: 0.76,
    lobed: 5,
    seed: 37,
    toneShift: -0.008,
    castSoftAO: true,
  })
  // Leaf 3 (Hero Upper-Center mature 5-lobed crown leaf)
  paintIvyLeaf(q2, W, H, {
    hubX: 0.504,
    hubY: 0.462,
    scale: 0.590,
    angleRad: -0.03,
    lobed: 5,
    seed: 43,
    toneShift: 0.020,
    castSoftAO: true,
  })

  // ---------------------------------------------------------------------------
  // Q3 (PNG Top-Right): Clean 4-Leaf Slender Trailing Tip Twig
  // 4 graduated pointed 3-lobed leaves alternating cleanly along a gently S-curved stem
  // tapering gracefully to a tiny sunlit tip leaf at v=1!
  // ---------------------------------------------------------------------------
  const q3 = new Float32Array(W * H * 4)
  // Gently S-curved slender runner stem spanning bottom-center (0.50, 0.944) -> tip (0.502, 0.225)
  paintCurvedStem(q3, W, H, [0.500, 0.944], [0.466, 0.745], [0.514, 0.530], 0.0110, 0.0088)
  paintCurvedStem(q3, W, H, [0.514, 0.530], [0.544, 0.375], [0.502, 0.230], 0.0088, 0.0066)

  // Explicit petioles to each of the 4 alternating 3-lobed leaves (snug, cohesive trailing rhythm)
  paintCurvedStem(q3, W, H, [0.486, 0.822], [0.432, 0.782], [0.386, 0.738], 0.0085, 0.0070)
  paintCurvedStem(q3, W, H, [0.504, 0.630], [0.568, 0.592], [0.618, 0.554], 0.0082, 0.0068)
  paintCurvedStem(q3, W, H, [0.522, 0.425], [0.472, 0.392], [0.430, 0.360], 0.0078, 0.0062)

  // Leaf 1 (Base-Left lush 3-lobed leaf)
  paintIvyLeaf(q3, W, H, {
    hubX: 0.382,
    hubY: 0.734,
    scale: 0.535,
    angleRad: -0.74,
    lobed: 3,
    seed: 53,
    toneShift: -0.015,
    castSoftAO: true,
  })
  // Leaf 2 (Mid-Right medium 3-lobed leaf)
  paintIvyLeaf(q3, W, H, {
    hubX: 0.620,
    hubY: 0.552,
    scale: 0.470,
    angleRad: 0.68,
    lobed: 3,
    seed: 59,
    toneShift: 0.0,
    castSoftAO: true,
  })
  // Leaf 3 (Upper-Left slender young 3-lobed leaf)
  paintIvyLeaf(q3, W, H, {
    hubX: 0.428,
    hubY: 0.358,
    scale: 0.385,
    angleRad: -0.56,
    lobed: 3,
    seed: 67,
    toneShift: 0.016,
    castSoftAO: true,
  })
  // Leaf 4 (Terminal Tip tiny sunlit 3-lobed apical leaf reaching localY ~ 14)
  paintIvyLeaf(q3, W, H, {
    hubX: 0.502,
    hubY: 0.236,
    scale: 0.265,
    angleRad: 0.12,
    lobed: 3,
    seed: 73,
    toneShift: 0.032,
    castSoftAO: true,
  })

  return { q0, q1, q2, q3 }
}

/**
 * Build delicate 128x128 painterly Mondstadt marigold floweret + teardrop bud spray (`512->128`).
 * Fine S-curved olive twigs with 2 dainty basal bracts, 2 delicate 5-petal marigold flowerets,
 * and 5 slender pointed teardrop amber buds (`#ea9a2c -> #ffd056`, `v=0` base -> `v=1` tip, `>=8px` gutter).
 */
function buildBudSprite() {
  const W = BUD_WORK, H = BUD_WORK
  const buf = new Float32Array(W * H * 4)

  // Slender, graceful S-curved olive-green twigs from bottom-center (0.50, 0.905)
  const stemOpts = { baseCol: [112, 164, 74], tipCol: [136, 188, 88] }
  // Main graceful central curving stalk -> apical delicate teardrop bud at top
  paintCurvedStem(buf, W, H, [0.500, 0.905], [0.468, 0.640], [0.545, 0.215], 0.0130, 0.0078, stemOpts)
  // Upper-left pedicel -> hero 5-petal marigold floweret
  paintCurvedStem(buf, W, H, [0.488, 0.620], [0.435, 0.500], [0.398, 0.355], 0.0102, 0.0075, stemOpts)
  // Far-left slender arching twig -> two dainty teardrop buds
  paintCurvedStem(buf, W, H, [0.482, 0.745], [0.335, 0.635], [0.228, 0.455], 0.0105, 0.0072, stemOpts)
  paintCurvedStem(buf, W, H, [0.355, 0.610], [0.285, 0.480], [0.258, 0.305], 0.0088, 0.0068, stemOpts)
  // Mid-right arching twig -> companion 5-petal marigold floweret
  paintCurvedStem(buf, W, H, [0.495, 0.665], [0.605, 0.575], [0.678, 0.450], 0.0102, 0.0074, stemOpts)
  // Upper-right fine twig -> upper-right teardrop bud
  paintCurvedStem(buf, W, H, [0.515, 0.475], [0.645, 0.395], [0.742, 0.285], 0.0090, 0.0068, stemOpts)
  // Lower-right delicate twig -> lower-right small teardrop bud
  paintCurvedStem(buf, W, H, [0.500, 0.760], [0.655, 0.700], [0.785, 0.595], 0.0092, 0.0068, stemOpts)

  // Two dainty pointed olive-green basal bracts knitting the stem into surrounding foliage
  paintTinyBract(buf, W, H, { cx: 0.485, cy: 0.790, len: 0.145, halfW: 0.036, angleRad: -0.95 })
  paintTinyBract(buf, W, H, { cx: 0.505, cy: 0.730, len: 0.130, halfW: 0.033, angleRad: 1.05 })

  // 5 slender pointed teardrop marigold-amber buds (#ea9a2c -> #ffd056)
  paintAmberBud(buf, W, H, { cx: 0.212, cy: 0.432, rx: 0.048, ry: 0.078, angleRad: -0.68, isBlossom: false, seed: 3 })
  paintAmberBud(buf, W, H, { cx: 0.252, cy: 0.278, rx: 0.042, ry: 0.068, angleRad: -0.32, isBlossom: false, seed: 5 })
  paintAmberBud(buf, W, H, { cx: 0.556, cy: 0.180, rx: 0.046, ry: 0.074, angleRad: 0.18, isBlossom: false, seed: 9 })
  paintAmberBud(buf, W, H, { cx: 0.764, cy: 0.262, rx: 0.046, ry: 0.074, angleRad: 0.56, isBlossom: false, seed: 11 })
  paintAmberBud(buf, W, H, { cx: 0.808, cy: 0.578, rx: 0.042, ry: 0.066, angleRad: 0.86, isBlossom: false, seed: 13 })

  // 2 delicate 5-petal Mondstadt marigold flowerets
  paintAmberBud(buf, W, H, { cx: 0.392, cy: 0.332, rx: 0.112, ry: 0.112, angleRad: -0.22, isBlossom: true, seed: 0.4 })
  paintAmberBud(buf, W, H, { cx: 0.692, cy: 0.438, rx: 0.094, ry: 0.094, angleRad: 0.35, isBlossom: true, seed: 1.2 })

  return downsampleAndDilateCell(buf, BUD_WORK, BUD_SIZE, BUD_GUTTER)
}

/**
 * Build a 1280x1024 unobstructed visual inspection sheet:
 *   - Left 1024x1024 (2x2 of 512x512): Leaf atlas over Cream Stucco (#dbd4c2), Blue Sky (#4a8ad4),
 *     Checkerboard + 10px gutter guides, and Raw EDT RGB (alpha=255)
 *   - Right 256x1024 strip (4 stacked 256x256 zoomed 2x panels): 128x128 Bud sprite over the exact same
 *     4 inspection backgrounds (Cream Stucco, Blue Sky, Checkerboard + 8px gutter, Raw EDT RGB)!
 */
function buildVisualCheckComposite(leafImg, budImg) {
  const S = 512
  const BUD_STRIP = 256
  const W = S * 2 + BUD_STRIP
  const H = S * 2
  const out = new Uint8ClampedArray(W * H * 4)

  const renderLeafPanel = (px, py, bgFn, drawGuides = false, rawRgb = false) => {
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const si = (y * S + x) * 4
        const di = ((py + y) * W + (px + x)) * 4
        const r = leafImg.data[si], g = leafImg.data[si + 1], b = leafImg.data[si + 2], a = leafImg.data[si + 3] / 255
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
          const lx = x % LEAF_CELL, ly = y % LEAF_CELL
          const isMidCross = x === LEAF_CELL || y === LEAF_CELL
          const isGutterLine =
            ((lx === LEAF_GUTTER - 1 || lx === LEAF_CELL - LEAF_GUTTER) && ly >= LEAF_GUTTER - 1 && ly <= LEAF_CELL - LEAF_GUTTER) ||
            ((ly === LEAF_GUTTER - 1 || ly === LEAF_CELL - LEAF_GUTTER) && lx >= LEAF_GUTTER - 1 && lx <= LEAF_CELL - LEAF_GUTTER)
          if (isMidCross) {
            out[di] = 40; out[di + 1] = 40; out[di + 2] = 40
          } else if (isGutterLine && ((x + y) % 4 < 2)) {
            out[di] = 220; out[di + 1] = 56; out[di + 2] = 56
          }
        }
      }
    }
  }

  const renderBudPanel = (px, py, bgFn, drawGuides = false, rawRgb = false) => {
    for (let y = 0; y < BUD_STRIP; y++) {
      const sy = y >> 1
      for (let x = 0; x < BUD_STRIP; x++) {
        const sx = x >> 1
        const si = (sy * BUD_SIZE + sx) * 4
        const di = ((py + y) * W + (px + x)) * 4
        const r = budImg.data[si], g = budImg.data[si + 1], b = budImg.data[si + 2], a = budImg.data[si + 3] / 255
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
          const g2 = BUD_GUTTER * 2
          const isBudGutter =
            ((x === g2 - 1 || x === BUD_STRIP - g2) && y >= g2 - 1 && y <= BUD_STRIP - g2) ||
            ((y === g2 - 1 || y === BUD_STRIP - g2) && x >= g2 - 1 && x <= BUD_STRIP - g2)
          if (isBudGutter && ((x + y) % 4 < 2)) {
            out[di] = 220; out[di + 1] = 56; out[di + 2] = 56
          }
        }
      }
    }
  }

  const bgStucco = () => [219, 212, 194]
  const bgSky = () => [74, 138, 212]
  const bgCheck = (x, y) => (((x >> 4) + (y >> 4)) & 1) ? [232, 232, 232] : [184, 184, 184]

  renderLeafPanel(0, 0, bgStucco, false, false)
  renderLeafPanel(S, 0, bgSky, false, false)
  renderLeafPanel(0, S, bgCheck, true, false)
  renderLeafPanel(S, S, () => [0, 0, 0], false, true)

  renderBudPanel(S * 2, 0, bgStucco, false, false)
  renderBudPanel(S * 2, 256, bgSky, false, false)
  renderBudPanel(S * 2, 512, bgCheck, true, false)
  renderBudPanel(S * 2, 768, () => [0, 0, 0], false, true)

  // Clean 2px dark dividers between panels
  for (let x = 0; x < W; x++) {
    for (const yLine of [S]) {
      for (let t = -1; t <= 0; t++) {
        const hi = ((yLine + t) * W + x) * 4
        out[hi] = 32; out[hi + 1] = 32; out[hi + 2] = 32; out[hi + 3] = 255
      }
    }
  }
  for (let y = 0; y < H; y++) {
    for (const xLine of [S, S * 2]) {
      for (let t = -1; t <= 0; t++) {
        const vi = (y * W + (xLine + t)) * 4
        out[vi] = 32; out[vi + 1] = 32; out[vi + 2] = 32; out[vi + 3] = 255
      }
    }
  }
  for (let x = S * 2; x < W; x++) {
    for (const yLine of [256, 768]) {
      const hi = (yLine * W + x) * 4
      out[hi] = 32; out[hi + 1] = 32; out[hi + 2] = 32; out[hi + 3] = 255
    }
  }

  return { width: W, height: H, data: out }
}

function verifyCell(data, imgW, ox, oy, cellW, gutterPx, label) {
  let opaque128 = 0, opaque220 = 0
  let minX = cellW, maxX = -1, minY = cellW, maxY = -1
  let gutterBad = 0, blackHalo = 0, whiteHalo = 0
  let sumR = 0, sumG = 0, sumB = 0
  let minLum = 255, maxLum = 0
  let baseXSum = 0, baseN = 0

  for (let ly = 0; ly < cellW; ly++) {
    for (let lx = 0; lx < cellW; lx++) {
      const i = ((oy + ly) * imgW + (ox + lx)) * 4
      const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3]
      const inGutter = lx < gutterPx || lx >= cellW - gutterPx || ly < gutterPx || ly >= cellW - gutterPx
      if (inGutter && a !== 0) gutterBad++
      if (a < 255) {
        if (r === 0 && g === 0 && b === 0) blackHalo++
        if (r === 255 && g === 255 && b === 255) whiteHalo++
      }
      if (a >= 128) {
        opaque128++
        if (lx < minX) minX = lx
        if (lx > maxX) maxX = lx
        if (ly < minY) minY = ly
        if (ly > maxY) maxY = ly
        if (ly >= cellW - gutterPx - 14) { baseXSum += lx; baseN++ }
      }
      if (a >= 220) {
        opaque220++
        sumR += r; sumG += g; sumB += b
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
        if (lum < minLum) minLum = lum
        if (lum > maxLum) maxLum = lum
      }
    }
  }
  const bw = maxX - minX + 1, bh = maxY - minY + 1
  const hex = (r, g, b) => '#' + [r, g, b].map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('')
  return {
    label,
    fillPct: +(opaque128 / (cellW * cellW) * 100).toFixed(1),
    solidPct: +(opaque220 / (cellW * cellW) * 100).toFixed(1),
    bbox: [minX, minY, maxX, maxY],
    margins: [minX, minY, cellW - 1 - maxX, cellW - 1 - maxY],
    inkAspect: +(bw / bh).toFixed(2),
    baseX: baseN ? +(baseXSum / baseN).toFixed(1) : null,
    meanHex: opaque220 ? hex(sumR / opaque220, sumG / opaque220, sumB / opaque220) : null,
    lumSpan: [Math.round(minLum), Math.round(maxLum)],
    gutterBad,
    blackHalo,
    whiteHalo,
  }
}

function main() {
  const args = process.argv.slice(2)
  let checkPath = null
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--check' && args[i + 1]) checkPath = args[i + 1]
  }

  console.log('Generating vine-v2 2048->512 low-noise leaf atlas & 512->128 amber bud sprite...')
  const { q0, q1, q2, q3 } = buildLeafQuadrants()

  const cellQ0 = downsampleAndDilateCell(q0, LEAF_WORK_CELL, LEAF_CELL, LEAF_GUTTER)
  const cellQ1 = downsampleAndDilateCell(q1, LEAF_WORK_CELL, LEAF_CELL, LEAF_GUTTER)
  const cellQ2 = downsampleAndDilateCell(q2, LEAF_WORK_CELL, LEAF_CELL, LEAF_GUTTER)
  const cellQ3 = downsampleAndDilateCell(q3, LEAF_WORK_CELL, LEAF_CELL, LEAF_GUTTER)

  const atlasW = LEAF_CELL * 2
  const atlasData = new Uint8ClampedArray(atlasW * atlasW * 4)
  // Canonical flipY=true layout:
  //   Top-Left     (0,   0)   = Q2 (3-leaf small twig)
  //   Top-Right    (256, 0)   = Q3 (4-leaf trailing tip twig)
  //   Bottom-Left  (0,   256) = Q0 (single mature 5-lobed leaf)
  //   Bottom-Right (256, 256) = Q1 (single sleek 3-lobed young leaf)
  blitCell(atlasData, atlasW, cellQ2, LEAF_CELL, 0, 0)
  blitCell(atlasData, atlasW, cellQ3, LEAF_CELL, LEAF_CELL, 0)
  blitCell(atlasData, atlasW, cellQ0, LEAF_CELL, 0, LEAF_CELL)
  blitCell(atlasData, atlasW, cellQ1, LEAF_CELL, LEAF_CELL, LEAF_CELL)

  const leafImg = { width: atlasW, height: atlasW, data: atlasData }
  encodePngFile(LEAF_OUT_PATH, leafImg)
  console.log(`Wrote 512x512 RGBA leaf atlas: ${LEAF_OUT_PATH}`)

  const budData = buildBudSprite()
  const budImg = { width: BUD_SIZE, height: BUD_SIZE, data: budData }
  encodePngFile(BUD_OUT_PATH, budImg)
  console.log(`Wrote 128x128 RGBA bud sprite: ${BUD_OUT_PATH}`)

  const reports = [
    verifyCell(atlasData, atlasW, 0, LEAF_CELL, LEAF_CELL, LEAF_GUTTER, 'Q0 [5-Lobed Single Leaf, BL]'),
    verifyCell(atlasData, atlasW, LEAF_CELL, LEAF_CELL, LEAF_CELL, LEAF_GUTTER, 'Q1 [3-Lobed Young Leaf, BR]'),
    verifyCell(atlasData, atlasW, 0, 0, LEAF_CELL, LEAF_GUTTER, 'Q2 [3-Leaf Small Twig, TL]'),
    verifyCell(atlasData, atlasW, LEAF_CELL, 0, LEAF_CELL, LEAF_GUTTER, 'Q3 [4-Leaf Trailing Twig, TR]'),
    verifyCell(budData, BUD_SIZE, 0, 0, BUD_SIZE, BUD_GUTTER, 'Buds [128x128 Amber Spray]'),
  ]

  let totalGutterBad = 0, totalBlack = 0, totalWhite = 0
  console.log('\n=== Vine-V2 Atlas Verification Metrics ===')
  for (const r of reports) {
    totalGutterBad += r.gutterBad
    totalBlack += r.blackHalo
    totalWhite += r.whiteHalo
    console.log(
      `${r.label}: fill=${r.fillPct}% (solid=${r.solidPct}%), bbox=[${r.bbox.join(',')}], ` +
      `margins=[L:${r.margins[0]},T:${r.margins[1]},R:${r.margins[2]},B:${r.margins[3]}], ` +
      `inkAspect=${r.inkAspect}, baseX=${r.baseX}, mean=${r.meanHex}, lum=[${r.lumSpan[0]}..${r.lumSpan[1]}], ` +
      `gutterBad=${r.gutterBad}, blackHalo=${r.blackHalo}, whiteHalo=${r.whiteHalo}`,
    )
  }
  console.log(`Totals: gutterViolations=${totalGutterBad}, blackHalo=${totalBlack}, whiteHalo=${totalWhite}`)

  if (checkPath) {
    const checkImg = buildVisualCheckComposite(leafImg, budImg)
    encodePngFile(checkPath, checkImg)
    console.log(`Wrote visual check composite: ${checkPath}`)
  }

  if (totalGutterBad > 0 || totalBlack > 0 || totalWhite > 0) {
    process.exitCode = 1
  }
}

main()
