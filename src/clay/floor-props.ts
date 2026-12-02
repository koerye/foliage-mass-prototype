import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
} from 'three'
import {
  bakeClayClusterShading,
  buildClayLog as buildClayLogGeo,
  buildClayPuff,
  buildClayTube,
  buildFlutedRootTrunk,
  buildInflated3DLeaf,
  buildSmoothUnionClayHull,
  clamp,
  clamp01,
  ensureClayGeometryAttributes,
  evalThreeStopClayColor,
  groundObjectToZero,
  hexToLinearRgb,
  hexToSrgbRgb01,
  lerp,
  mergeClayGeometries,
  mulberry32,
  smoothstep,
  weldSeamlessNormals,
  type ClayLobeVolume,
  type SmoothUnionLobe,
} from './geometry-kit'
import {
  createClayMaterialSet,
  resolveClayBarkMaterial,
  type ClayMaterialSet,
} from './materials'
import type { ClayAssetSpec, ClaySubdivision } from './spec'

const UP = new Vector3(0, 1, 0)

function subdivScale(sub: ClaySubdivision): number {
  return sub === 'low' ? 0.72 : sub === 'high' ? 1.28 : 1.0
}

/** Adjusts an sRGB hex color brightness/tint safely while preserving hue warmth. */
function adjustHexTone(hex: string, scale: number, lift = 0): string {
  const [r, g, b] = hexToSrgbRgb01(hex)
  const rr = Math.round(clamp01(r * scale + lift) * 255)
  const gg = Math.round(clamp01(g * scale + lift) * 255)
  const bb = Math.round(clamp01(b * scale + lift) * 255)
  return `#${rr.toString(16).padStart(2, '0')}${gg.toString(16).padStart(2, '0')}${bb.toString(16).padStart(2, '0')}`
}

/** Shifts a BufferGeometry vertically so its exact minY equals targetMinY. */
function groundGeometryToY(geo: BufferGeometry, targetMinY = 0): number {
  const pos = geo.getAttribute('position') as BufferAttribute | undefined
  if (!pos || pos.count === 0) return 0
  let minY = Infinity
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i)
    if (y < minY) minY = y
  }
  if (!Number.isFinite(minY)) return 0
  const dy = targetMinY - minY
  if (Math.abs(dy) > 1e-7) {
    geo.translate(0, dy, 0)
  }
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return dy
}

function makeClayMesh(
  geo: BufferGeometry,
  mat: ClayMaterialSet[keyof Omit<ClayMaterialSet, 'dispose'>],
  name: string,
): Mesh {
  ensureClayGeometryAttributes(geo)
  const mesh = new Mesh(geo, mat)
  mesh.name = name
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

function resolveMaterials(spec: ClayAssetSpec, provided?: ClayMaterialSet): {
  mats: ClayMaterialSet
  owned: boolean
} {
  if (provided) return { mats: provided, owned: false }
  return { mats: createClayMaterialSet(spec), owned: true }
}

function finalizeStandaloneGroup(
  group: Group,
  spec: ClayAssetSpec,
  ownedMats: ClayMaterialSet | null,
  mats?: ClayMaterialSet,
): Group {
  if (ownedMats) {
    group.userData.clayMaterials = ownedMats
  }
  const activeMats = mats ?? ownedMats
  if (activeMats) {
    const dec = spec.decorations
    if (dec && (dec.canopyFlowers > 0.01 || dec.canopyBerries > 0.01)) {
      let canopyGeo: BufferGeometry | null = null
      group.traverse(obj => {
        if (!canopyGeo && obj instanceof Mesh && obj.material === activeMats.foliage) {
          canopyGeo = obj.geometry as BufferGeometry
        }
      })
      if (canopyGeo) {
        const ornaments = buildClaySurfaceOrnaments(canopyGeo, spec, activeMats, 41)
        for (const m of ornaments) group.add(m)
      }
    }
    if (dec && (dec.basePebbles > 0 || dec.baseMushrooms > 0 || dec.baseGrass > 0)) {
      let estFoot = 0.32
      group.traverse(obj => {
        if (obj instanceof Mesh) {
          const g = obj.geometry as BufferGeometry
          if (!g.boundingBox) g.computeBoundingBox()
          if (g.boundingBox) {
            const sx = g.boundingBox.max.x - g.boundingBox.min.x
            const sz = g.boundingBox.max.z - g.boundingBox.min.z
            estFoot = Math.max(estFoot, Math.min(0.9, Math.max(sx, sz) * 0.44))
          }
        }
      })
      appendClayBaseDecorations(group, spec, activeMats, estFoot, 73)
    }
  }
  const s = clamp(spec.scale, 0.25, 3.0)
  if (Math.abs(s - 1.0) > 1e-5) {
    group.scale.setScalar(s)
  }
  groundObjectToZero(group)
  return group
}

/**
 * Builds a crisp, sculpted 3D multi-petal clay daisy (distinct separated plump
 * rounded petals with clear U-notches + smooth domed golden center button)
 * oriented along +Y with gentle negative petal hug so it sits flush against
 * curved clay bush spheres with zero floating edges.
 */
export function buildSculptedClayDaisy(opts: {
  radius: number
  petalCount: number
  petalColor: string
  petalShadeColor: string
  coreColor: string
  coreShadeColor: string
  seed: number
  sub: number
}): BufferGeometry {
  const { radius, petalCount, petalColor, petalShadeColor, coreColor, coreShadeColor, seed, sub } = opts
  const rand = mulberry32(seed * 3571 + 23)
  const parts: BufferGeometry[] = []

  const petalWSeg = clamp(Math.round(10 * sub), 8, 14)
  const petalHSeg = clamp(Math.round(7 * sub), 6, 10)
  const coreWSeg = clamp(Math.round(12 * sub), 10, 16)
  const coreHSeg = clamp(Math.round(8 * sub), 6, 12)

  // Cleanly proportioned daisy petals with distinct U-notches between adjacent petals
  const chordSpacing = 2 * Math.sin(Math.PI / petalCount)
  const petalCenterDist = radius * 0.56
  const petalHalfLen = radius * 0.46
  const petalHalfWid = radius * Math.min(0.33, chordSpacing * 0.28)
  const petalHalfThick = petalHalfWid * 0.52
  const petalCup = -0.10 // Hugs the curved green puff sphere cleanly

  const [pTopR, pTopG, pTopB] = hexToLinearRgb(petalColor)
  const [pShR, pShG, pShB] = hexToLinearRgb(petalShadeColor)

  for (let i = 0; i < petalCount; i++) {
    const ang = (i / petalCount) * Math.PI * 2 + (rand() - 0.5) * 0.05
    const lenJit = lerp(0.95, 1.05, rand())
    const widJit = lerp(0.95, 1.05, rand())
    const cup = petalCup + (rand() - 0.5) * 0.03

    const pLen = petalHalfLen * lenJit
    const pWid = petalHalfWid * widJit
    const pThick = petalHalfThick
    // Pass true physical radius + normalized scale ratios (>= 0.25) so buildClayPuff never clamps scale to 0.1!
    const petal = buildClayPuff({
      radius: pLen,
      scale: [1.0, Math.max(0.24, pThick / pLen), Math.max(0.28, pWid / pLen)],
      widthSegments: petalWSeg,
      heightSegments: petalHSeg,
      seed: seed + i * 29,
      warpAmplitude: 0.018,
      colorHex: petalColor,
    })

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

      // Soft teardrop pinch near center hub, plump rounded petal tip outward
      const radialFrac = clamp01((lx / Math.max(1e-4, pLen)) * 0.5 + 0.5)
      const pinch = lerp(0.66, 1.10, smoothstep(0.0, 0.72, radialFrac))
      const sx = lx + petalCenterDist
      const sy = ly
      const sz = lz * pinch

      // Apply gentle spherical-hug cup tilt
      const tx = sx * cosC - sy * sinC
      const ty = sx * sinC + sy * cosC + pThick * 0.72

      const wx = tx * cosA - sz * sinA
      const wz = tx * sinA + sz * cosA
      pPos.setXYZ(v, wx, ty, wz)

      const lny = pNorm.getY(v)
      const innerCrevice = smoothstep(0.42, 0.0, radialFrac) * 0.58
      const sideNotch = smoothstep(0.45, 0.95, Math.abs(lz / Math.max(1e-4, pWid))) * 0.22
      const underShade = clamp01(0.5 - lny * 0.5) * 0.40
      const sMix = clamp01(innerCrevice + sideNotch + underShade)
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

  // Smooth plump domed golden center button nestled cleanly at the petal hub
  const coreRadius = radius * 0.315
  const coreHeight = radius * 0.235
  const core = buildClayPuff({
    radius: coreRadius,
    scale: [1.0, Math.max(0.45, coreHeight / coreRadius), 1.0],
    center: [0, petalHalfThick * 0.78 + coreHeight * 0.38, 0],
    widthSegments: coreWSeg,
    heightSegments: coreHSeg,
    seed: seed + 701,
    warpAmplitude: 0.015,
    colorHex: coreColor,
  })

  const cNorm = core.getAttribute('normal') as BufferAttribute
  const cCol = core.getAttribute('color') as BufferAttribute
  const [cTopR, cTopG, cTopB] = hexToLinearRgb(coreColor)
  const [cShR, cShG, cShB] = hexToLinearRgb(coreShadeColor)
  for (let v = 0; v < cNorm.count; v++) {
    const up = clamp01(cNorm.getY(v) * 0.5 + 0.5)
    const rimShade = clamp01(1 - smoothstep(0.28, 0.92, up)) * 0.68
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
// 1. Flared Ringed Stump (宽根年轮树桩)
// ============================================================================

export interface StumpUnitOptions {
  /** Override radial rotation so buttress roots align cleanly in vignettes */
  yawOffset?: number
}

function buildClayStumpUnit(
  spec: ClayAssetSpec,
  mats: ClayMaterialSet,
  opts: StumpUnitOptions = {},
): Group {
  const sub = subdivScale(spec.material.subdivision)
  const rand = mulberry32(spec.seed * 1307 + 41)

  // Heroic stout toy-clay proportions matching reference turnaround
  const height = clamp(spec.trunk.height * 1.08, 0.35, 1.45)
  const bottomRadius = clamp(spec.trunk.radius * 0.96, 0.16, 0.72)
  const topRadius = bottomRadius * lerp(0.87, 0.92, rand())
  const rootCount = clamp(Math.round(spec.trunk.rootCount), 4, 7)
  const rootSpread = clamp(spec.trunk.rootSpread * 0.94, 0.25, 1.35)
  // Boost vertical bark channel sculpting slightly so soft hand-carved flutes read richly
  const fluteDepth = clamp(spec.trunk.fluteDepth * 1.35, 0.0, 1.0)
  const topBevel = clamp(spec.stump.topBevel, 0.08, 0.24)

  const radialSegments = clamp(Math.round(56 * sub), 36, 80)
  const heightSegments = clamp(Math.round(20 * sub), 12, 30)

  const trunkRes = buildFlutedRootTrunk({
    height,
    bottomRadius,
    topRadius,
    rootCount,
    rootSpread,
    rootHeight: 0.64,
    // Round, plump paw-like clay root toes (never pointy)
    rootRoundness: 1.18,
    fluteDepth,
    fluteCount: Math.max(10, rootCount * 2),
    radialSegments,
    heightSegments,
    twist: (rand() - 0.5) * 0.10,
    lean: [(rand() - 0.5) * 0.02, (rand() - 0.5) * 0.02],
    seed: spec.seed + 19,
    withTopCap: true,
    topBevel,
    closeBottom: true,
    barkColor: spec.colors.bark,
    barkGrooveColor: spec.colors.barkGroove,
    // Keep white vertex tint so Mat_Clay_CutWood concentric-ring DataTexture drives exact cream tone + rim AO
    cutWoodColor: '#ffffff',
    aoStrength: clamp01(spec.material.aoStrength * 1.10),
    topAoStrength: 0.0,
  })

  if (opts.yawOffset && Math.abs(opts.yawOffset) > 1e-5) {
    trunkRes.barkGeometry.rotateY(opts.yawOffset)
    trunkRes.capGeometry?.rotateY(opts.yawOffset)
  }

  const shiftY = groundGeometryToY(trunkRes.barkGeometry, 0)
  if (trunkRes.capGeometry && Math.abs(shiftY) > 1e-7) {
    trunkRes.capGeometry.translate(0, shiftY, 0)
    trunkRes.capGeometry.computeBoundingBox()
    trunkRes.capGeometry.computeBoundingSphere()
  }

  const barkResolved = resolveClayBarkMaterial(mats, spec.style?.barkType ?? 'auto', false)
  const group = new Group()
  group.name = 'ClayStump'
  group.add(makeClayMesh(trunkRes.barkGeometry, barkResolved.mat, 'ClayStumpBark'))
  if (trunkRes.capGeometry) {
    group.add(makeClayMesh(trunkRes.capGeometry, mats.cutWood, 'ClayStumpCutCap'))
  }
  return group
}

/**
 * Builds the standalone Flared Ringed Stump (`宽根年轮树桩`):
 * 5–6 sweeping plump buttress roots gripping y = 0, soft vertical hand-carved
 * bark grooves (`Mat_Clay_Bark`), and a softly beveled bark collar framing a
 * pale-cream concentric growth-ring top disc (`Mat_Clay_CutWood`).
 */
export function buildClayStump(spec: ClayAssetSpec, materials?: ClayMaterialSet): Group {
  const { mats, owned } = resolveMaterials(spec, materials)
  const group = buildClayStumpUnit(spec, mats)
  return finalizeStandaloneGroup(group, spec, owned ? mats : null, mats)
}

// ============================================================================
// 2. White-Blossom Puff Bush (白花球灌木)
// ============================================================================

interface PlacedBushPuff {
  geo: BufferGeometry
  lobe: ClayLobeVolume
  center: Vector3
  radii: [number, number, number]
  tier: 'base' | 'mid' | 'upper' | 'apex' | 'bead' | 'core'
}

/** Evaluates ellipsoidal signed distance from point p to a lobe volume. */
function evalLobeSignedDistance(p: Vector3, lobe: ClayLobeVolume): number {
  const cx = Array.isArray(lobe.center) ? lobe.center[0] : lobe.center.x
  const cy = Array.isArray(lobe.center) ? lobe.center[1] : lobe.center.y
  const cz = Array.isArray(lobe.center) ? lobe.center[2] : lobe.center.z
  const dx = p.x - cx
  const dy = p.y - cy
  const dz = p.z - cz
  const dist = Math.hypot(dx, dy, dz)
  if (!lobe.radii) return dist - lobe.radius
  const rx = Array.isArray(lobe.radii) ? lobe.radii[0] : lobe.radii.x
  const ry = Array.isArray(lobe.radii) ? lobe.radii[1] : lobe.radii.y
  const rz = Array.isArray(lobe.radii) ? lobe.radii[2] : lobe.radii.z
  const qx = dx / Math.max(1e-4, rx)
  const qy = dy / Math.max(1e-4, ry)
  const qz = dz / Math.max(1e-4, rz)
  const qLen = Math.hypot(qx, qy, qz)
  return qLen > 1e-5 ? ((qLen - 1) * dist) / qLen : -Math.cbrt(rx * ry * rz)
}

/** Finds exact vertex position & welded outward normal on a puff mesh closest to a desired direction. */
function sampleExactPuffSurface(
  puff: PlacedBushPuff,
  targetDir: Vector3,
): { point: Vector3; normal: Vector3 } {
  const pos = puff.geo.getAttribute('position') as BufferAttribute
  const norm = puff.geo.getAttribute('normal') as BufferAttribute
  const cx = puff.center.x
  const cy = puff.center.y
  const cz = puff.center.z
  let bestIdx = 0
  let bestDot = -Infinity

  for (let i = 0; i < pos.count; i++) {
    const dx = pos.getX(i) - cx
    const dy = pos.getY(i) - cy
    const dz = pos.getZ(i) - cz
    const len = Math.hypot(dx, dy, dz)
    if (len < 1e-5) continue
    const d = (dx * targetDir.x + dy * targetDir.y + dz * targetDir.z) / len
    if (d > bestDot) {
      bestDot = d
      bestIdx = i
    }
  }

  const point = new Vector3(pos.getX(bestIdx), pos.getY(bestIdx), pos.getZ(bestIdx))
  const normal = new Vector3(norm.getX(bestIdx), norm.getY(bestIdx), norm.getZ(bestIdx))
  if (normal.lengthSq() < 1e-6) {
    normal.copy(targetDir).normalize()
  } else {
    normal.normalize()
  }
  return { point, normal }
}

function buildClayBlossomBushUnit(spec: ClayAssetSpec, mats: ClayMaterialSet): Group {
  const sub = subdivScale(spec.material.subdivision)
  const rand = mulberry32(spec.seed * 2657 + 73)

  const spread = clamp(spec.canopy.spread, 0.65, 1.5)
  const heightScale = clamp(spec.canopy.height, 0.5, 1.45)
  const requestedPuffs = clamp(Math.round(spec.canopy.puffCount), 6, 28)
  const requestedBeads = clamp(Math.round(spec.canopy.accentBeads), 0, 12)
  const dimpleStrength = clamp01(spec.canopy.dimpleStrength)

  // Apportion puffs into a plump, full-shouldered hemispherical berry-cloud dome
  const tier0Count = clamp(Math.round(requestedPuffs * 0.38), 5, 9)
  const tier1Count = clamp(Math.round(requestedPuffs * 0.36), 4, 9)
  const tier2Count = clamp(requestedPuffs - tier0Count - tier1Count - 1, 3, 7)

  const baseWSeg = clamp(Math.round(18 * sub), 12, 26)
  const baseHSeg = clamp(Math.round(12 * sub), 9, 18)
  const beadWSeg = clamp(Math.round(13 * sub), 10, 18)
  const beadHSeg = clamp(Math.round(9 * sub), 7, 13)

  const puffs: PlacedBushPuff[] = []
  let puffSeed = spec.seed * 97 + 11

  const addPuff = (
    tier: PlacedBushPuff['tier'],
    cx: number,
    cy: number,
    cz: number,
    radius: number,
    scale: [number, number, number],
    flattenBottom: number,
    wSeg: number,
    hSeg: number,
    allowDimples: boolean,
  ) => {
    const dimpleCount = allowDimples && dimpleStrength > 0.08 ? (rand() > 0.45 ? 2 : 1) : 0
    const geo = buildClayPuff({
      radius,
      scale,
      center: [cx, cy, cz],
      widthSegments: wSeg,
      heightSegments: hSeg,
      seed: puffSeed++,
      warpAmplitude: tier === 'core' ? 0.02 : 0.052,
      warpFrequency: 1.42,
      flattenBottom,
      dimpleCount,
      dimpleDepth: dimpleStrength * 0.05,
      dimpleRadius: 0.42,
      dimpleBiasUpper: true,
      colorHex: spec.colors.secondary,
    })

    const rx = radius * scale[0]
    const ry = radius * scale[1]
    const rz = radius * scale[2]
    puffs.push({
      geo,
      center: new Vector3(cx, cy, cz),
      radii: [rx, ry, rz],
      tier,
      lobe: {
        center: [cx, cy, cz],
        radius: Math.cbrt(rx * ry * rz),
        radii: [rx, ry, rz],
        weight: tier === 'core' ? 0.60 : tier === 'bead' ? 0.85 : 1.0,
      },
    })
  }

  // Slight organic elliptical footprint so top view feels natural & sculptural
  const footX = 1.05 * spread
  const footZ = 0.95 * spread
  const phase0 = rand() * Math.PI * 2

  // Hidden cohesive inner mound core preventing any pinhole gap between clay spheres
  addPuff(
    'core',
    0,
    0.34 * heightScale,
    0,
    0.37,
    [1.04 * spread, 0.88 * heightScale, 0.96 * spread],
    0.38,
    12,
    9,
    false,
  )

  // Tier 0: Plump basal skirt pillows with gentle height rhythm (not rigid flat ring!)
  const rRing0 = 0.345
  for (let i = 0; i < tier0Count; i++) {
    const step = (Math.PI * 2) / tier0Count
    const ang = phase0 + i * step + (rand() - 0.5) * step * 0.24
    const radDist = rRing0 * lerp(0.89, 1.07, rand())
    const r = lerp(0.195, 0.242, rand()) * lerp(1.0, 0.93, clamp01((tier0Count - 6) / 4))
    const sx = lerp(0.96, 1.12, rand()) * spread * 0.95
    const sy = lerp(0.88, 1.02, rand()) * heightScale
    const sz = lerp(0.95, 1.10, rand()) * spread * 0.95
    const cy = r * sy * lerp(0.66, 0.84, (i % 2 === 0 ? 0.2 : 0.75) + (rand() - 0.5) * 0.2)
    addPuff(
      'base',
      Math.cos(ang) * radDist * footX,
      cy,
      Math.sin(ang) * radDist * footZ,
      r,
      [sx, sy, sz],
      0.36,
      baseWSeg,
      baseHSeg,
      false,
    )
  }

  // Tier 1: Full-shouldered hemispherical mid-dome puffs (wide & plump, organically staggered in height!)
  const rRing1 = 0.285
  const phase1 = phase0 + Math.PI / Math.max(1, tier0Count)
  for (let i = 0; i < tier1Count; i++) {
    const step = (Math.PI * 2) / tier1Count
    const ang = phase1 + i * step + (rand() - 0.5) * step * 0.26
    const radDist = rRing1 * lerp(0.87, 1.08, rand())
    const r = lerp(0.205, 0.248, rand())
    const sx = lerp(0.96, 1.12, rand()) * spread * 0.95
    const sy = lerp(0.92, 1.06, rand()) * heightScale
    const sz = lerp(0.95, 1.10, rand()) * spread * 0.95
    // Alternating vertical stagger breaks horizontal wedding-cake lines completely!
    const yWave = i % 2 === 0 ? 0.38 : 0.48
    const cy = (yWave + (rand() - 0.5) * 0.06) * heightScale
    addPuff(
      'mid',
      Math.cos(ang) * radDist * footX,
      cy,
      Math.sin(ang) * radDist * footZ,
      r,
      [sx, sy, sz],
      0.06,
      baseWSeg,
      baseHSeg,
      true,
    )
  }

  // Tier 2: Full upper dome shoulders framing the rounded apex crown
  const rRing2 = 0.178
  const phase2 = phase1 + Math.PI / Math.max(1, tier1Count)
  for (let i = 0; i < tier2Count; i++) {
    const step = (Math.PI * 2) / tier2Count
    const ang = phase2 + i * step + (rand() - 0.5) * step * 0.28
    const radDist = rRing2 * lerp(0.85, 1.12, rand())
    const r = lerp(0.185, 0.222, rand())
    const sx = lerp(0.96, 1.10, rand()) * spread * 0.94
    const sy = lerp(0.92, 1.06, rand()) * heightScale
    const sz = lerp(0.96, 1.10, rand()) * spread * 0.94
    const cy = lerp(0.58, 0.67, rand()) * heightScale
    addPuff(
      'upper',
      Math.cos(ang) * radDist * footX,
      cy,
      Math.sin(ang) * radDist * footZ,
      r,
      [sx, sy, sz],
      0,
      baseWSeg,
      baseHSeg,
      true,
    )
  }

  // Hero Apex Crown Puff — lush rounded dome cap
  addPuff(
    'apex',
    (rand() - 0.5) * 0.055 * spread,
    0.705 * heightScale,
    (rand() - 0.5) * 0.055 * spread,
    0.232,
    [1.06 * spread * 0.94, 0.96 * heightScale, 1.04 * spread * 0.94],
    0,
    baseWSeg + 2,
    baseHSeg + 2,
    true,
  )

  // Tuck-in Accent Beads nestled organically into waist & shoulder pockets
  for (let i = 0; i < requestedBeads; i++) {
    const step = (Math.PI * 2) / Math.max(1, requestedBeads)
    const ang = phase0 + (i + 0.5) * step + (rand() - 0.5) * 0.35
    const lowSlot = i % 2 === 0
    const radDist = (lowSlot ? 0.40 : 0.335) * lerp(0.92, 1.06, rand())
    const r = lerp(0.115, 0.148, rand())
    const cy = (lowSlot ? r * 0.82 : lerp(0.26, 0.39, rand())) * heightScale
    addPuff(
      'bead',
      Math.cos(ang) * radDist * footX,
      cy,
      Math.sin(ang) * radDist * footZ,
      r,
      [1.02 * spread * 0.94, 0.94 * heightScale, 1.0 * spread * 0.94],
      lowSlot ? 0.34 : 0,
      beadWSeg,
      beadHSeg,
      false,
    )
  }

  // Normalize vertical footing across all puffs BEFORE analytical AO & flower projection
  let bushMinY = Infinity
  let bushMaxY = -Infinity
  for (const p of puffs) {
    const pos = p.geo.getAttribute('position') as BufferAttribute
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i)
      if (y < bushMinY) bushMinY = y
      if (y > bushMaxY) bushMaxY = y
    }
  }
  const shiftY = Number.isFinite(bushMinY) ? -bushMinY : 0
  if (Math.abs(shiftY) > 1e-6) {
    for (const p of puffs) {
      p.geo.translate(0, shiftY, 0)
      p.center.y += shiftY
      if (Array.isArray(p.lobe.center)) {
        p.lobe.center[1] += shiftY
      } else {
        p.lobe.center.y += shiftY
      }
    }
    bushMaxY += shiftY
    bushMinY = 0
  }

  // Analytical pairwise inter-lobe crevice AO + vibrant warm spring-lime to deep forest-olive ramp
  const puffGeos = puffs.map(p => p.geo)
  const puffLobes = puffs.map(p => p.lobe)
  bakeClayClusterShading(puffGeos, puffLobes, {
    topColor: spec.colors.primary,
    midColor: spec.colors.secondary,
    deepColor: spec.colors.deep,
    aoStrength: spec.material.aoStrength,
    aoSpread: 0.48,
    normalSunWeight: 0.56,
    minY: bushMinY,
    maxY: Math.max(bushMaxY, 0.35),
    groundY: 0,
    groundAoHeight: 0.22 * heightScale,
    groundAoStrength: 0.52 * spec.material.aoStrength,
    dimpleShade: 0.24 * dimpleStrength,
    colorVariation: 0.045,
    seed: spec.seed + 53,
  })

  // Crisp sculpted 3D 5-petal clay daisies seated cleanly along exposed puff normals (ZERO flat cards!)
  const flowerDensity = clamp01(spec.flowers.density)
  const flowerGeos: BufferGeometry[] = []

  if (flowerDensity > 0.01) {
    const targetFlowers = Math.max(1, Math.round(lerp(3, 18, flowerDensity)))
    // Crisp, charming toy-daisy scale matching bench3 reference (distinct 5-petal star flowers!)
    const baseFlowerRadius = 0.092 * clamp(spec.flowers.size, 0.5, 1.6)
    const petalCount = clamp(Math.round(spec.flowers.petalCount), 4, 7)
    const petalShadeHex = adjustHexTone(spec.colors.flowerPetal, 0.80, -0.02)
    const coreShadeHex = adjustHexTone(spec.colors.flowerCore, 0.76, -0.01)

    const bushCenterY = bushMaxY * 0.38
    const placedPositions: Vector3[] = []
    const placedRadii: number[] = []

    interface FlowerCandidate {
      puffIndex: number
      point: Vector3
      normal: Vector3
      score: number
      sector: number
    }

    const candidates: FlowerCandidate[] = []
    const radialOut = new Vector3()
    const probeDir = new Vector3()

    for (let idx = 0; idx < puffs.length; idx++) {
      const p = puffs[idx]
      if (p.tier === 'core' || p.tier === 'bead') continue

      radialOut.set(p.center.x, p.center.y - bushCenterY, p.center.z)
      if (radialOut.lengthSq() < 1e-5) radialOut.set(0, 1, 0)
      else radialOut.normalize()

      const probeCount = p.tier === 'apex' ? 6 : 6
      for (let k = 0; k < probeCount; k++) {
        const jAng = rand() * Math.PI * 2
        const jMag = p.tier === 'apex' ? lerp(0.18, 0.58, rand()) : lerp(0.05, 0.38, rand())
        probeDir
          .copy(radialOut)
          .add(new Vector3(Math.cos(jAng) * jMag, lerp(-0.02, 0.42, rand()), Math.sin(jAng) * jMag))
          .normalize()

        const sample = sampleExactPuffSurface(p, probeDir)

        // Place flowers across visible lower-mid, shoulder, and upper dome faces (never bottom floor)
        if (sample.point.y < bushMaxY * 0.24 || sample.normal.y < -0.06) continue

        // Analytical clearance against ALL neighboring puffs so petals sit on proud clean faces
        let minNeighborSd = Infinity
        for (let j = 0; j < puffs.length; j++) {
          if (j === idx) continue
          const sd = evalLobeSignedDistance(sample.point, puffs[j].lobe)
          if (sd < minNeighborSd) minNeighborSd = sd
        }
        if (minNeighborSd < baseFlowerRadius * 0.45) continue

        const exposureScore = clamp01(minNeighborSd / (baseFlowerRadius * 1.5))
        const slopeSweetSpot = 1 - Math.abs(sample.normal.y - 0.44) * 0.55
        const score = exposureScore * 1.15 + slopeSweetSpot * 0.85 + rand() * 0.32
        const az = Math.atan2(sample.point.z, sample.point.x)
        const sector = sample.normal.y > 0.74
          ? 6
          : Math.floor((((az + Math.PI) / (Math.PI * 2)) * 6)) % 6
        candidates.push({
          puffIndex: idx,
          point: sample.point,
          normal: sample.normal,
          score,
          sector,
        })
      }
    }

    candidates.sort((a, b) => b.score - a.score)

    // Balanced 360-degree + crown Poisson selection
    const minSpacingMul = lerp(2.85, 2.20, flowerDensity)
    const usedPuffCounts = new Map<number, number>()
    const usedSectors = new Set<number>()
    const maxPerPuff = flowerDensity > 0.78 ? 2 : 1

    const tryPick = (spacingMul: number, perPuffCap: number, requireNewSector: boolean) => {
      for (const c of candidates) {
        if (placedPositions.length >= targetFlowers) break
        if (requireNewSector && usedSectors.has(c.sector)) continue
        const countOnPuff = usedPuffCounts.get(c.puffIndex) ?? 0
        if (countOnPuff >= perPuffCap) continue

        const fRadius = baseFlowerRadius * lerp(0.90, 1.10, rand())
        let clear = true
        for (let i = 0; i < placedPositions.length; i++) {
          const minDist = (fRadius + placedRadii[i]) * (spacingMul * 0.5)
          if (placedPositions[i].distanceTo(c.point) < minDist) {
            clear = false
            break
          }
        }
        if (!clear) continue

        const flowerGeo = buildSculptedClayDaisy({
          radius: fRadius,
          petalCount,
          petalColor: spec.colors.flowerPetal,
          petalShadeColor: petalShadeHex,
          coreColor: spec.colors.flowerCore,
          coreShadeColor: coreShadeHex,
          seed: spec.seed * 31 + placedPositions.length * 17,
          sub,
        })

        // Orient +Y strictly along exact outward surface normal + natural spin
        const alignQ = new Quaternion().setFromUnitVectors(UP, c.normal)
        const spinQ = new Quaternion().setFromAxisAngle(c.normal, rand() * Math.PI * 2)
        alignQ.premultiply(spinQ)

        // Embed base subtly into green puff surface so petals press cleanly into clay
        const seatPos = c.point.clone().addScaledVector(c.normal, -fRadius * 0.055)
        const xf = new Matrix4().compose(seatPos, alignQ, new Vector3(1, 1, 1))
        flowerGeo.applyMatrix4(xf)

        flowerGeos.push(flowerGeo)
        placedPositions.push(c.point)
        placedRadii.push(fRadius)
        usedPuffCounts.set(c.puffIndex, countOnPuff + 1)
        usedSectors.add(c.sector)
      }
    }

    tryPick(minSpacingMul, maxPerPuff, true)
    if (placedPositions.length < targetFlowers) {
      tryPick(minSpacingMul, maxPerPuff, false)
    }
    if (placedPositions.length < targetFlowers) {
      tryPick(1.85, maxPerPuff + 1, false)
    }
  }

  const mergedCanopy = mergeClayGeometries(puffGeos)
  for (const g of puffGeos) g.dispose()

  const group = new Group()
  group.name = 'ClayBlossomBush'
  group.add(makeClayMesh(mergedCanopy, mats.foliage, 'ClayBushCanopy'))

  if (flowerGeos.length > 0) {
    const mergedFlowers = mergeClayGeometries(flowerGeos)
    for (const g of flowerGeos) g.dispose()
    group.add(makeClayMesh(mergedFlowers, mats.flower, 'ClayBushBlossoms'))
  }

  return group
}

/**
 * Builds the standalone White-Blossom Puff Bush (`白花球灌木`):
 * Bubbly rounded dome of 16–24 sculpted clay puff spheres with deep analytical
 * pairwise inter-lobe crevice AO and vibrant spring-lime-to-deep-olive shading,
 * studded cleanly along outer normals with crisp 3D sculpted 5-petal white flowers.
 */
export function buildClayBlossomBush(spec: ClayAssetSpec, materials?: ClayMaterialSet): Group {
  const { mats, owned } = resolveMaterials(spec, materials)
  const group = buildClayBlossomBushUnit(spec, mats)
  return finalizeStandaloneGroup(group, spec, owned ? mats : null, mats)
}

// ============================================================================
// 3. Plump 3D Grass Tuft & Opposite-Leaf Sprigs (立体厚叶草丛 & 羽状嫩枝)
// ============================================================================

function evalCatmullRom(points: readonly Vector3[], t: number, out: Vector3): Vector3 {
  if (points.length === 1) return out.copy(points[0])
  const u = clamp01(t) * (points.length - 1)
  const i1 = Math.min(points.length - 2, Math.floor(u))
  const f = u - i1
  const p0 = points[Math.max(0, i1 - 1)]
  const p1 = points[i1]
  const p2 = points[i1 + 1]
  const p3 = points[Math.min(points.length - 1, i1 + 2)]
  const f2 = f * f
  const f3 = f2 * f
  out.set(
    0.5 * (2 * p1.x + (-p0.x + p2.x) * f + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * f2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * f3),
    0.5 * (2 * p1.y + (-p0.y + p2.y) * f + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * f2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * f3),
    0.5 * (2 * p1.z + (-p0.z + p2.z) * f + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * f2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * f3),
  )
  return out
}

/** Builds a right-handed transform matrix placing a +Y leaf (arching +Z) along `growDir` with outward droop `archDir`. */
function buildLeafTransformMatrix(origin: Vector3, growDir: Vector3, archHint: Vector3): Matrix4 {
  const yAxis = growDir.clone().normalize()
  const zAxis = archHint.clone().addScaledVector(yAxis, -archHint.dot(yAxis))
  if (zAxis.lengthSq() < 1e-6) {
    const fallback = Math.abs(yAxis.y) < 0.9 ? new Vector3(0, -1, 0) : new Vector3(1, 0, 0)
    zAxis.copy(fallback).addScaledVector(yAxis, -fallback.dot(yAxis))
  }
  zAxis.normalize()
  // Right-handed X = Y x Z so det([X, Y, Z]) === +1 (preserves outward CCW winding)
  const xAxis = new Vector3().crossVectors(yAxis, zAxis).normalize()
  const m = new Matrix4().makeBasis(xAxis, yAxis, zAxis)
  m.setPosition(origin)
  return m
}

export interface GrassSprigUnitOptions {
  /** Preferred azimuth direction (radians) for the primary tall leafy sprig */
  primarySprigYaw?: number
  /** Cap sprig count for clean silhouette inside compact vignettes */
  sprigCountOverride?: number
}

function buildClayGrassSprigUnit(
  spec: ClayAssetSpec,
  mats: ClayMaterialSet,
  opts: GrassSprigUnitOptions = {},
): Group {
  const sub = subdivScale(spec.material.subdivision)
  const rand = mulberry32(spec.seed * 3917 + 109)

  const bladeCount = clamp(Math.round(spec.foliage.bladeCount), 4, 32)
  const sprigCount = clamp(Math.round(opts.sprigCountOverride ?? spec.foliage.sprigCount), 0, 5)
  const leafThick = clamp(spec.foliage.leafThickness, 0.2, 1.0)
  const aoStrength = clamp01(spec.material.aoStrength)

  const bladeLSeg = clamp(Math.round(11 * sub), 8, 16)
  const bladeRSeg = clamp(Math.round(9 * sub), 7, 13)
  const leafLSeg = clamp(Math.round(9 * sub), 7, 13)
  const leafRSeg = clamp(Math.round(8 * sub), 6, 12)

  const bladeGeos: BufferGeometry[] = []

  // Small hidden interior root hub strictly narrower than the blades (zero exposed coaster disc!)
  const innerHub = buildClayPuff({
    radius: 0.072,
    scale: [1.0, 0.72, 1.0],
    center: [0, 0.045, 0],
    widthSegments: 10,
    heightSegments: 7,
    seed: spec.seed + 5,
    warpAmplitude: 0.03,
    flattenBottom: 0.45,
    colorHex: spec.colors.deep,
  })
  groundGeometryToY(innerHub, 0)
  bladeGeos.push(innerHub)

  // Partition chunky 3D grass blades into tall arching hero blades + medium outer fan blades
  const innerCount = Math.max(3, Math.round(bladeCount * 0.45))
  const outerCount = bladeCount - innerCount
  const basePhase = rand() * Math.PI * 2

  const addBlade = (
    az: number,
    radialOffset: number,
    length: number,
    width: number,
    arch: number,
    tiltOut: number,
    twist: number,
  ) => {
    const geo = buildInflated3DLeaf({
      length,
      width,
      // Plump fleshy sculptural clay grass blades (real rounded 3D cross-section)
      thickness: clamp(0.36 + leafThick * 0.54, 0.38, 0.92),
      shape: 'blade',
      arch,
      twist,
      midribStrength: 0.28,
      lengthSegments: bladeLSeg,
      radialSegments: bladeRSeg,
      baseColor: spec.colors.deep,
      midColor: spec.colors.secondary,
      tipColor: spec.colors.primary,
      aoStrength: clamp01(aoStrength * 0.95),
    })

    const dirX = Math.sin(az)
    const dirZ = Math.cos(az)
    const rootPos = new Vector3(dirX * radialOffset, 0.0, dirZ * radialOffset)

    const growDir = new Vector3(
      dirX * Math.sin(tiltOut),
      Math.cos(tiltOut),
      dirZ * Math.sin(tiltOut),
    ).normalize()
    const archHint = new Vector3(dirX, -0.32, dirZ).normalize()

    const mat = buildLeafTransformMatrix(rootPos, growDir, archHint)
    geo.applyMatrix4(mat)
    bladeGeos.push(geo)
  }

  for (let i = 0; i < innerCount; i++) {
    const step = (Math.PI * 2) / innerCount
    const az = basePhase + i * step + (rand() - 0.5) * step * 0.34
    addBlade(
      az,
      lerp(0.014, 0.052, rand()),
      lerp(0.46, 0.62, rand()),
      lerp(0.098, 0.128, rand()),
      lerp(0.36, 0.64, rand()),
      lerp(0.08, 0.24, rand()),
      (rand() - 0.5) * 0.26,
    )
  }

  for (let i = 0; i < outerCount; i++) {
    const step = (Math.PI * 2) / Math.max(1, outerCount)
    const az = basePhase + step * 0.5 + i * step + (rand() - 0.5) * step * 0.32
    addBlade(
      az,
      lerp(0.046, 0.105, rand()),
      lerp(0.28, 0.46, rand()),
      lerp(0.086, 0.114, rand()),
      lerp(0.54, 0.88, rand()),
      lerp(0.20, 0.44, rand()),
      (rand() - 0.5) * 0.32,
    )
  }

  // Soft root-cluster contact AO darkening deep inside the crowded blade base
  for (let b = 1; b < bladeGeos.length; b++) {
    const g = bladeGeos[b]
    const pos = g.getAttribute('position') as BufferAttribute
    const col = g.getAttribute('color') as BufferAttribute
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i)
      const rad = Math.hypot(pos.getX(i), pos.getZ(i))
      const rootPocket = smoothstep(0.18, 0.0, y) * smoothstep(0.22, 0.02, rad) * 0.34 * aoStrength
      if (rootPocket > 1e-4) {
        const k = 1 - rootPocket
        col.setXYZ(i, col.getX(i) * k, col.getY(i) * k, col.getZ(i) * k)
      }
    }
  }

  // Part B: Graceful curved 3D opposite-leaf sprigs (羽状嫩枝)
  const sprigGeos: BufferGeometry[] = []
  const primaryYaw = opts.primarySprigYaw ?? 1.18 // Sweeps gracefully right/front-right

  for (let s = 0; s < sprigCount; s++) {
    const isHero = s === 0
    // Place companion sprig back-left/side so it balances silhouette without crossing front pebbles
    const yaw = isHero
      ? primaryYaw
      : primaryYaw + (s === 1 ? -2.25 : (s * 1.85 + (rand() - 0.5) * 0.35))
    const dirX = Math.sin(yaw)
    const dirZ = Math.cos(yaw)
    const latX = Math.cos(yaw)
    const latZ = -Math.sin(yaw)

    const sprigHeight = isHero ? lerp(0.58, 0.65, rand()) : lerp(0.40, 0.48, rand())
    const sprigReach = isHero ? lerp(0.25, 0.31, rand()) : lerp(0.19, 0.24, rand())
    const baseOffset = isHero ? 0.072 : 0.068
    const lateralSway = (rand() - 0.5) * 0.04

    const pts: Vector3[] = [
      new Vector3(dirX * baseOffset, 0.012, dirZ * baseOffset),
      new Vector3(
        dirX * (baseOffset + sprigReach * 0.28) + latX * lateralSway * 0.3,
        sprigHeight * 0.36,
        dirZ * (baseOffset + sprigReach * 0.28) + latZ * lateralSway * 0.3,
      ),
      new Vector3(
        dirX * (baseOffset + sprigReach * 0.68) + latX * lateralSway * 0.8,
        sprigHeight * 0.72,
        dirZ * (baseOffset + sprigReach * 0.68) + latZ * lateralSway * 0.8,
      ),
      new Vector3(
        dirX * (baseOffset + sprigReach) + latX * lateralSway,
        sprigHeight,
        dirZ * (baseOffset + sprigReach) + latZ * lateralSway,
      ),
    ]

    const stemStartR = isHero ? 0.024 : 0.019
    const stemEndR = isHero ? 0.012 : 0.010
    const stemGeo = buildClayTube({
      points: pts,
      startRadius: stemStartR,
      endRadius: stemEndR,
      tubularSegments: clamp(Math.round(14 * sub), 8, 20),
      radialSegments: clamp(Math.round(10 * sub), 6, 14),
      roundedCaps: true,
      startColor: spec.colors.deep,
      endColor: spec.colors.secondary,
      shadeColor: spec.colors.deep,
      aoStrength: clamp01(aoStrength * 0.78),
    })
    sprigGeos.push(stemGeo)

    const pairCount = isHero ? 4 : 3
    const pNow = new Vector3()
    const pPrev = new Vector3()
    const pNext = new Vector3()
    const leafBaseHex = adjustHexTone(spec.colors.secondary, 0.86)

    // Roll the feather-leaf plane ~40 deg around the stem so opposite paired teardrop leaves
    // read boldly and cleanly from Front, Side, Top, AND Hero 3/4 views simultaneously!
    const featherRoll = isHero ? 0.72 : -0.65

    for (let k = 0; k < pairCount; k++) {
      const frac = k / Math.max(1, pairCount - 1)
      const t = lerp(0.28, 0.84, frac)
      evalCatmullRom(pts, t, pNow)
      evalCatmullRom(pts, Math.max(0, t - 0.02), pPrev)
      evalCatmullRom(pts, Math.min(1, t + 0.02), pNext)

      const stemTan = pNext.clone().sub(pPrev).normalize()
      const planeNormal = new Vector3(latX, 0, latZ)
      const baseSide = planeNormal.clone().addScaledVector(stemTan, -planeNormal.dot(stemTan))
      if (baseSide.lengthSq() < 1e-5) baseSide.set(1, 0, 0)
      else baseSide.normalize()
      const baseUp = new Vector3().crossVectors(baseSide, stemTan).normalize()
      if (baseUp.y < 0) baseUp.negate()

      const cosR = Math.cos(featherRoll)
      const sinR = Math.sin(featherRoll)
      const featherSide = baseSide.clone().multiplyScalar(cosR).addScaledVector(baseUp, sinR).normalize()
      const featherUp = baseUp.clone().multiplyScalar(cosR).addScaledVector(baseSide, -sinR).normalize()

      const sizeFade = lerp(1.08, 0.72, frac) * (isHero ? 1.0 : 0.84)
      const leafLen = 0.156 * sizeFade
      const leafWid = 0.084 * sizeFade
      const stemRad = lerp(stemStartR, stemEndR, t)

      for (const sideSign of [-1, 1] as const) {
        const leafGeo = buildInflated3DLeaf({
          length: leafLen,
          width: leafWid,
          thickness: clamp(0.42 + leafThick * 0.50, 0.44, 0.92),
          shape: 'teardrop',
          arch: lerp(0.24, 0.16, frac),
          twist: sideSign * 0.06,
          midribStrength: 0.24,
          lengthSegments: leafLSeg,
          radialSegments: leafRSeg,
          baseColor: frac < 0.4 ? spec.colors.deep : leafBaseHex,
          midColor: spec.colors.secondary,
          tipColor: spec.colors.primary,
          aoStrength: clamp01(aoStrength * 0.72),
        })

        // Fan opposite leaves gracefully outward ~52 deg for crisp feather silhouette
        const growDir = stemTan
          .clone()
          .multiplyScalar(0.62)
          .addScaledVector(featherSide, sideSign * 0.78)
          .addScaledVector(featherUp, 0.14)
          .normalize()

        const archHint = new Vector3(0, -1, 0)
          .addScaledVector(featherSide, sideSign * 0.30)
          .normalize()

        const attachPos = pNow.clone().addScaledVector(growDir, -stemRad * 0.18)
        leafGeo.applyMatrix4(buildLeafTransformMatrix(attachPos, growDir, archHint))
        sprigGeos.push(leafGeo)
      }
    }

    // Plump terminal teardrop tip leaf crowning each sprig
    evalCatmullRom(pts, 0.985, pNow)
    evalCatmullRom(pts, 0.92, pPrev)
    const tipTan = pNow.clone().sub(pPrev).normalize()
    const tipScale = isHero ? 1.0 : 0.85
    const tipLeaf = buildInflated3DLeaf({
      length: 0.132 * tipScale,
      width: 0.072 * tipScale,
      thickness: clamp(0.44 + leafThick * 0.48, 0.46, 0.92),
      shape: 'teardrop',
      arch: 0.20,
      twist: 0,
      midribStrength: 0.22,
      lengthSegments: leafLSeg,
      radialSegments: leafRSeg,
      baseColor: spec.colors.secondary,
      midColor: spec.colors.primary,
      tipColor: adjustHexTone(spec.colors.primary, 1.06, 0.015),
      aoStrength: clamp01(aoStrength * 0.55),
    })
    const tipAttach = pNow.clone().addScaledVector(tipTan, -stemEndR * 0.60)
    const tipArchHint = new Vector3(dirX * 0.45, -0.88, dirZ * 0.45).normalize()
    tipLeaf.applyMatrix4(buildLeafTransformMatrix(tipAttach, tipTan, tipArchHint))
    sprigGeos.push(tipLeaf)
  }

  const mergedBlades = mergeClayGeometries(bladeGeos)
  for (const g of bladeGeos) g.dispose()

  const group = new Group()
  group.name = 'ClayGrassSprig'
  group.add(makeClayMesh(mergedBlades, mats.foliage, 'ClayTurfBlades'))

  if (sprigGeos.length > 0) {
    const mergedSprigs = mergeClayGeometries(sprigGeos)
    for (const g of sprigGeos) g.dispose()
    group.add(makeClayMesh(mergedSprigs, mats.foliage, 'ClaySprigFoliage'))
  }

  groundObjectToZero(group)
  return group
}

/**
 * Builds the standalone Plump 3D Grass Tuft & Opposite-Leaf Sprigs (`立体厚叶草丛 & 羽状嫩枝`):
 * Dense tuft of fleshy arching 3D clay grass blades paired with graceful curving
 * 3D leafy sprigs carrying plump opposite teardrop leaves (zero flat cards).
 */
export function buildClayGrassSprig(spec: ClayAssetSpec, materials?: ClayMaterialSet): Group {
  const { mats, owned } = resolveMaterials(spec, materials)
  const group = buildClayGrassSprigUnit(spec, mats)
  return finalizeStandaloneGroup(group, spec, owned ? mats : null, mats)
}

// ============================================================================
// 4. Smooth Matte Gray Pebbles (圆润灰卵石堆)
// ============================================================================

export interface PebblesUnitOptions {
  /** Override pebble count (e.g. crisp 2-stone cluster inside the vignette) */
  countOverride?: number
  /** Compact cluster layout scale multiplier */
  clusterScale?: number
}

function buildClayPebblesUnit(
  spec: ClayAssetSpec,
  mats: ClayMaterialSet,
  opts: PebblesUnitOptions = {},
): Group {
  const sub = subdivScale(spec.material.subdivision)
  const rand = mulberry32(spec.seed * 5113 + 211)

  const count = clamp(Math.round(opts.countOverride ?? spec.pebbles.count), 1, 7)
  const flatness = clamp(spec.pebbles.flatness, 0.35, 0.95)
  const cScale = opts.clusterScale ?? 1.0
  const aoStrength = clamp01(spec.material.aoStrength)

  const wSeg = clamp(Math.round(22 * sub), 16, 32)
  const hSeg = clamp(Math.round(15 * sub), 11, 22)

  interface PebblePlan {
    x: number
    z: number
    radius: number
    sx: number
    sy: number
    sz: number
    yaw: number
  }

  const plans: PebblePlan[] = []
  // Chunky, sculptural smooth river-stone height ratio (plump dome with grounded underside)
  const flatY = lerp(0.92, 0.65, clamp01((flatness - 0.35) / 0.60))

  const heroR = 0.20 * cScale
  plans.push({
    x: count === 1 ? 0 : -0.075 * cScale,
    z: 0.015 * cScale,
    radius: heroR,
    sx: lerp(1.12, 1.24, rand()),
    sy: flatY * lerp(0.98, 1.06, rand()),
    sz: lerp(0.92, 1.04, rand()),
    yaw: (rand() - 0.5) * 0.42,
  })

  const ringSlots: Array<{ ang: number; distMul: number; rMul: number }> = [
    { ang: 0.18, distMul: 1.44, rMul: 0.68 },
    { ang: -2.35, distMul: 1.38, rMul: 0.56 },
    { ang: 1.42, distMul: 1.34, rMul: 0.46 },
    { ang: -0.95, distMul: 1.52, rMul: 0.48 },
    { ang: 2.65, distMul: 1.48, rMul: 0.40 },
    { ang: -1.72, distMul: 1.56, rMul: 0.36 },
  ]

  for (let i = 1; i < count; i++) {
    const slot = ringSlots[(i - 1) % ringSlots.length]
    const ang = slot.ang + (rand() - 0.5) * 0.20
    const r = heroR * slot.rMul * lerp(0.92, 1.08, rand())
    const dist = heroR * slot.distMul * lerp(0.94, 1.05, rand())
    plans.push({
      x: plans[0].x + Math.cos(ang) * dist,
      z: plans[0].z + Math.sin(ang) * dist,
      radius: r,
      sx: lerp(1.06, 1.20, rand()),
      sy: flatY * lerp(0.92, 1.06, rand()),
      sz: lerp(0.88, 1.04, rand()),
      yaw: rand() * Math.PI * 2,
    })
  }

  let meanX = 0
  let meanZ = 0
  for (const p of plans) {
    meanX += p.x
    meanZ += p.z
  }
  meanX /= plans.length
  meanZ /= plans.length

  const pebbleGeos: BufferGeometry[] = []
  const pebbleLobes: ClayLobeVolume[] = []
  const bottomFlat = clamp(flatness * 0.56, 0.24, 0.52)

  for (let i = 0; i < plans.length; i++) {
    const p = plans[i]
    const geo = buildClayPuff({
      radius: p.radius,
      scale: [p.sx, p.sy, p.sz],
      widthSegments: i === 0 ? wSeg : Math.max(14, wSeg - 4),
      heightSegments: i === 0 ? hSeg : Math.max(10, hSeg - 2),
      seed: spec.seed * 61 + i * 29,
      warpAmplitude: 0.054,
      warpFrequency: 1.12,
      flattenBottom: bottomFlat,
      dimpleCount: 0,
      colorHex: spec.colors.stone,
    })

    geo.rotateY(p.yaw)
    const cx = p.x - meanX
    const cz = p.z - meanZ
    geo.translate(cx, 0, cz)
    const dy = groundGeometryToY(geo, 0)

    const rx = p.radius * p.sx
    const ry = p.radius * p.sy * (1 - bottomFlat * 0.28)
    const rz = p.radius * p.sz
    pebbleGeos.push(geo)
    pebbleLobes.push({
      center: [cx, dy, cz],
      radius: Math.cbrt(rx * ry * rz),
      radii: [rx, Math.max(0.04, ry), rz],
      weight: 1.0,
    })
  }

  const stoneTopHex = adjustHexTone(spec.colors.stone, 1.13, 0.03)
  const stoneDeepHex = adjustHexTone(spec.colors.stone, 0.56, -0.01)

  bakeClayClusterShading(pebbleGeos, pebbleLobes, {
    topColor: stoneTopHex,
    midColor: spec.colors.stone,
    deepColor: stoneDeepHex,
    aoStrength,
    aoSpread: 0.54,
    normalSunWeight: 0.64,
    groundY: 0,
    groundAoHeight: heroR * 0.64,
    groundAoStrength: 0.58 * aoStrength,
    dimpleShade: 0,
    colorVariation: 0.026,
    seed: spec.seed + 317,
  })

  const merged = mergeClayGeometries(pebbleGeos)
  for (const g of pebbleGeos) g.dispose()

  const group = new Group()
  group.name = 'ClayPebbles'
  group.add(makeClayMesh(merged, mats.stone, 'ClayBoulders'))
  return group
}

/**
 * Builds the standalone Smooth Matte Gray Pebbles cluster (`圆润灰卵石堆`):
 * 1–7 smooth matte warm-gray river boulders with gently flattened bottoms resting
 * flush on y = 0 and soft analytical inter-stone + floor contact AO.
 */
export function buildClayPebbles(spec: ClayAssetSpec, materials?: ClayMaterialSet): Group {
  const { mats, owned } = resolveMaterials(spec, materials)
  const group = buildClayPebblesUnit(spec, mats)
  return finalizeStandaloneGroup(group, spec, owned ? mats : null, mats)
}

// ============================================================================
// 5. Benchmark 3: Forest-Floor Vignette (标杆 3 · 林地小品组合)
// ============================================================================

/**
 * Builds Phase 1 Benchmark 3 — Forest-Floor Vignette (`林地小品组合`):
 * Harmonious compact studio diorama uniting the Flared Ringed Stump (left-front),
 * White-Blossom Puff Bush (back-right), Plump 3D Grass & Opposite-Leaf Sprig
 * (front-right), and Smooth Matte Gray Pebbles (foreground right), all grounded
 * cleanly on y = 0 with balanced 4-view silhouette and zero awkward overlap.
 */
export function buildClayFloorVignette(spec: ClayAssetSpec, materials?: ClayMaterialSet): Group {
  const { mats, owned } = resolveMaterials(spec, materials)

  // 1. Flared Ringed Stump (left-front focal anchor)
  const stumpGroup = buildClayStumpUnit(spec, mats, { yawOffset: 0.24 })
  stumpGroup.position.set(-0.60, 0, 0.24)

  // 2. White-Blossom Puff Bush (tall lush rounded backdrop nestled behind-right of stump)
  const bushGroup = buildClayBlossomBushUnit(spec, mats)
  bushGroup.scale.setScalar(0.96)
  bushGroup.position.set(0.36, 0, -0.37)
  groundObjectToZero(bushGroup)

  // 3. Plump 3D Grass Tuft & Opposite-Leaf Sprig (front-right, graceful primary sprig arching right)
  const grassGroup = buildClayGrassSprigUnit(spec, mats, {
    primarySprigYaw: 1.24,
    sprigCountOverride: clamp(spec.foliage.sprigCount, 0, 2),
  })
  grassGroup.scale.setScalar(0.98)
  grassGroup.position.set(0.48, 0, 0.28)
  groundObjectToZero(grassGroup)

  // 4. Smooth Matte Gray Pebbles (2 plump smooth river stones framing the right-front edge)
  const pebblesGroup = buildClayPebblesUnit(spec, mats, {
    countOverride: clamp(spec.pebbles.count, 1, 4),
    clusterScale: 0.88,
  })
  pebblesGroup.rotation.y = -0.22
  pebblesGroup.position.set(0.58, 0, 0.71)
  groundObjectToZero(pebblesGroup)

  const vignette = new Group()
  vignette.name = 'ClayFloorVignette'
  vignette.add(stumpGroup, bushGroup, grassGroup, pebblesGroup)

  // Center horizontally around world origin so studio turntable & 4-view cameras frame dead-center
  vignette.updateMatrixWorld(true)
  const bounds = groundObjectToZero(vignette)
  if (!bounds.isEmpty()) {
    const cx = (bounds.min.x + bounds.max.x) * 0.5
    const cz = (bounds.min.z + bounds.max.z) * 0.5
    for (const child of vignette.children) {
      child.position.x -= cx
      child.position.z -= cz
    }
    vignette.updateMatrixWorld(true)
  }

  return finalizeStandaloneGroup(vignette, spec, owned ? mats : null, mats)
}

// ============================================================================
// Internal Shared Unit Exports for Diorama Staging
// ============================================================================

export {
  buildClayStumpUnit,
  buildClayGrassSprigUnit,
  buildClayPebblesUnit,
}

// ============================================================================
// 6. Round Smooth-Union Puff Bush (圆胖绿灌木 · clay-round-bush)
// ============================================================================

/**
 * Builds the continuous billowing Smooth-Union Round Bush (`圆胖绿灌木` — Row 2 #1/#2):
 * 100% watertight solid 3D SDF smooth-union dome with broad soft clay lobes,
 * concave valley fillets, grounded underside, and vibrant sunlit-to-deep-olive AO.
 */
export function buildClayRoundBush(spec: ClayAssetSpec, materials?: ClayMaterialSet): Group {
  const { mats, owned } = resolveMaterials(spec, materials)
  const sub = subdivScale(spec.material.subdivision)
  const rand = mulberry32(spec.seed * 6113 + 37)

  const spread = clamp(spec.canopy.spread, 0.65, 1.55)
  const heightScale = clamp(spec.canopy.height, 0.45, 1.45)
  const count = clamp(Math.round(spec.canopy.puffCount), 6, 18)
  const aoStrength = clamp01(spec.material.aoStrength)
  const smoothK = clamp(spec.canopy.fusionSmoothness * 1.55, 0.045, 0.17)

  const baseCount = clamp(Math.round(count * 0.56), 5, 9)
  const upperCount = clamp(count - baseCount - 1, 2, 6)
  const phase0 = rand() * Math.PI * 2
  const lobes: SmoothUnionLobe[] = []

  // Cohesive warm interior anchor lobe
  lobes.push({
    center: [0, 0.25 * heightScale, 0],
    radii: [0.37 * spread, 0.27 * heightScale, 0.34 * spread],
    flattenBottom: 0.45,
  })

  // Grounded plush basal skirt lobes
  for (let i = 0; i < baseCount; i++) {
    const step = (Math.PI * 2) / baseCount
    const ang = phase0 + i * step + (rand() - 0.5) * step * 0.24
    const radDist = 0.32 * lerp(0.88, 1.08, rand())
    const rx = lerp(0.22, 0.27, rand()) * spread
    const ry = lerp(0.19, 0.24, rand()) * heightScale
    const rz = lerp(0.21, 0.26, rand()) * spread
    lobes.push({
      center: [
        Math.cos(ang) * radDist * spread * 1.05,
        ry * lerp(0.68, 0.84, rand()),
        Math.sin(ang) * radDist * spread * 0.94,
      ],
      radii: [rx, ry, rz],
      flattenBottom: 0.44,
    })
  }

  // Mid-upper shoulder billows staggered half-step over basal valleys
  const phase1 = phase0 + Math.PI / Math.max(1, baseCount)
  for (let i = 0; i < upperCount; i++) {
    const step = (Math.PI * 2) / upperCount
    const ang = phase1 + i * step + (rand() - 0.5) * step * 0.28
    const radDist = 0.20 * lerp(0.84, 1.12, rand())
    const rx = lerp(0.21, 0.255, rand()) * spread
    const ry = lerp(0.20, 0.25, rand()) * heightScale
    const rz = lerp(0.20, 0.245, rand()) * spread
    lobes.push({
      center: [
        Math.cos(ang) * radDist * spread * 1.04,
        lerp(0.39, 0.49, rand()) * heightScale,
        Math.sin(ang) * radDist * spread * 0.94,
      ],
      radii: [rx, ry, rz],
      flattenBottom: 0.08,
    })
  }

  // Hero crown billow dome
  lobes.push({
    center: [(rand() - 0.5) * 0.06 * spread, 0.56 * heightScale, (rand() - 0.5) * 0.06 * spread],
    radii: [0.27 * spread, 0.245 * heightScale, 0.255 * spread],
    flattenBottom: 0,
  })

  const hull = buildSmoothUnionClayHull(lobes, {
    smoothK,
    resolution: clamp(Math.round(20 * sub), 14, 28),
    smoothPasses: 3,
    noiseAmplitude: 0.014,
    noiseFrequency: 2.0,
    topColor: spec.colors.primary,
    midColor: spec.colors.secondary,
    deepColor: spec.colors.deep,
    aoStrength,
    normalSunWeight: 0.54,
    uvScale: 1.0,
    colorVariation: 0.04,
    seed: spec.seed + 71,
  })

  groundGeometryToY(hull, 0)

  // Soft floor contact AO anchoring the lower clay cushion rim onto y = 0
  const pos = hull.getAttribute('position') as BufferAttribute
  const norm = hull.getAttribute('normal') as BufferAttribute
  const col = hull.getAttribute('color') as BufferAttribute
  const groundReach = 0.16 * heightScale
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i)
    if (y < groundReach) {
      const ny = norm.getY(i)
      const downBias = 0.45 + 0.55 * clamp01(0.5 - ny * 0.5)
      const gAo = smoothstep(groundReach, 0, y) * downBias * 0.34 * aoStrength
      const k = 1 - gAo
      col.setXYZ(i, col.getX(i) * k, col.getY(i) * k, col.getZ(i) * k)
    }
  }

  const group = new Group()
  group.name = 'ClayRoundBush'
  group.add(makeClayMesh(hull, mats.foliage, 'ClayRoundBushCanopy'))
  return finalizeStandaloneGroup(group, spec, owned ? mats : null, mats)
}

// ============================================================================
// 7. Yellow-Blossom Puff Bush (黄花球灌木 · clay-yellow-bush)
// ============================================================================

/**
 * Builds the Yellow-Blossom Puff Bush (`黄花球灌木` — Row 2 #4):
 * Cozy broad bubbly clay mound studded cleanly along outer normals with
 * crisp 3D 5-petal golden-yellow flowers (`#f6d23b`) + warm amber center domes.
 */
export function buildClayYellowBush(spec: ClayAssetSpec, materials?: ClayMaterialSet): Group {
  const { mats, owned } = resolveMaterials(spec, materials)
  // Distinct cozy slightly-wider silhouette & lively golden daisy rhythm vs white-blossom bush
  const tailored: ClayAssetSpec = {
    ...spec,
    seed: spec.seed + 13,
    canopy: {
      ...spec.canopy,
      spread: clamp(spec.canopy.spread * 1.04, 0.65, 1.5),
      height: clamp(spec.canopy.height * 0.94, 0.5, 1.45),
    },
    flowers: {
      ...spec.flowers,
      size: clamp(spec.flowers.size * 1.04, 0.5, 1.6),
    },
  }
  const group = buildClayBlossomBushUnit(tailored, mats)
  group.name = 'ClayYellowBush'
  return finalizeStandaloneGroup(group, spec, owned ? mats : null, mats)
}

// ============================================================================
// 8. Mossy Clay Stones / Moss Mound (苔藓卵石堆 · clay-moss-mound)
// ============================================================================

export function buildClayMossMoundUnit(spec: ClayAssetSpec, mats: ClayMaterialSet): Group {
  const sub = subdivScale(spec.material.subdivision)
  const rand = mulberry32(spec.seed * 6733 + 89)
  const aoStrength = clamp01(spec.material.aoStrength)
  const spread = clamp(spec.canopy.spread, 0.7, 1.5)
  const heightScale = clamp(spec.canopy.height, 0.45, 1.35)
  const stoneCount = clamp(Math.round(spec.pebbles.count), 2, 5)

  const wSeg = clamp(Math.round(22 * sub), 16, 30)
  const hSeg = clamp(Math.round(15 * sub), 11, 22)

  // 1. Sculpt smooth matte gray clay boulders resting flat on y = 0
  interface BoulderSlot {
    x: number
    z: number
    r: number
    sx: number
    sy: number
    sz: number
    yaw: number
  }
  const slots: BoulderSlot[] = [
    // Hero rounded river boulder (center-back)
    {
      x: -0.05 * spread,
      z: -0.07 * spread,
      r: 0.285 * spread,
      sx: 1.15,
      sy: 0.88 * clamp(heightScale / 0.58, 0.78, 1.25),
      sz: 0.98,
      yaw: 0.22 + (rand() - 0.5) * 0.25,
    },
    // Flanking medium boulder on right
    {
      x: 0.29 * spread,
      z: 0.08 * spread,
      r: 0.172 * spread,
      sx: 1.12,
      sy: 0.74,
      sz: 0.96,
      yaw: -0.45 + (rand() - 0.5) * 0.3,
    },
    // Cozy lower pebble tucked on front-left
    {
      x: -0.34 * spread,
      z: 0.14 * spread,
      r: 0.148 * spread,
      sx: 1.18,
      sy: 0.68,
      sz: 0.94,
      yaw: 0.62 + (rand() - 0.5) * 0.3,
    },
    // Optional rear-right accent stone
    {
      x: 0.22 * spread,
      z: -0.24 * spread,
      r: 0.135 * spread,
      sx: 1.08,
      sy: 0.72,
      sz: 0.95,
      yaw: 1.1,
    },
    // Optional front-center small pebble
    {
      x: -0.02 * spread,
      z: 0.27 * spread,
      r: 0.112 * spread,
      sx: 1.15,
      sy: 0.62,
      sz: 0.92,
      yaw: -0.25,
    },
  ]

  const activeSlots = slots.slice(0, stoneCount)
  const stoneGeos: BufferGeometry[] = []
  const stoneLobes: ClayLobeVolume[] = []

  for (let i = 0; i < activeSlots.length; i++) {
    const s = activeSlots[i]
    const geo = buildClayPuff({
      radius: s.r,
      scale: [s.sx, s.sy, s.sz],
      widthSegments: i === 0 ? wSeg : Math.max(14, wSeg - 4),
      heightSegments: i === 0 ? hSeg : Math.max(10, hSeg - 2),
      seed: spec.seed * 41 + i * 19,
      warpAmplitude: 0.058,
      warpFrequency: 1.15,
      flattenBottom: 0.44,
      colorHex: spec.colors.stone,
    })
    geo.rotateY(s.yaw)
    geo.translate(s.x, 0, s.z)
    const dy = groundGeometryToY(geo, 0)
    const rx = s.r * s.sx
    const ry = s.r * s.sy * 0.86
    const rz = s.r * s.sz
    stoneGeos.push(geo)
    stoneLobes.push({
      center: [s.x, dy, s.z],
      radius: Math.cbrt(rx * ry * rz),
      radii: [rx, Math.max(0.04, ry), rz],
      weight: 1.0,
    })
  }

  // 2. Velvety smooth-union green clay moss cushion draping over boulder saddles & floor
  const mossLobes: SmoothUnionLobe[] = [
    // Front-center plush moss pillow hugging the hero boulder face down to y = 0
    {
      center: [0.02 * spread, 0.125, 0.145 * spread],
      radii: [0.22 * spread, 0.155, 0.175 * spread],
      flattenBottom: 0.46,
    },
    // Upper-left moss shoulder cap draped gently on the hero stone flank
    {
      center: [-0.15 * spread, 0.215, 0.055 * spread],
      radii: [0.165 * spread, 0.135, 0.155 * spread],
      flattenBottom: 0.22,
    },
    // Right saddle moss pillow bridging hero boulder & right companion stone
    {
      center: [0.175 * spread, 0.135, 0.035 * spread],
      radii: [0.155 * spread, 0.13, 0.145 * spread],
      flattenBottom: 0.42,
    },
    // Front-left grounded moss cushion tucking into left pebble
    {
      center: [-0.20 * spread, 0.095, 0.175 * spread],
      radii: [0.145 * spread, 0.105, 0.135 * spread],
      flattenBottom: 0.48,
    },
    // Rear-left moss flank so Back & Side views read equally lush and mossy!
    {
      center: [-0.14 * spread, 0.135, -0.175 * spread],
      radii: [0.16 * spread, 0.135, 0.155 * spread],
      flattenBottom: 0.44,
    },
    // Soft high moss crest lip kissing hero stone crown
    {
      center: [0.04 * spread, 0.21, 0.075 * spread],
      radii: [0.135 * spread, 0.11, 0.125 * spread],
      flattenBottom: 0.12,
    },
    // Playful asymmetric upper-right moss puff perching organically on the boulder shoulder
    {
      center: [0.15 * spread, 0.225, -0.02 * spread],
      radii: [0.12 * spread, 0.105, 0.115 * spread],
      flattenBottom: 0.15,
    },
  ]

  const mossGeo = buildSmoothUnionClayHull(mossLobes, {
    smoothK: clamp(spec.canopy.fusionSmoothness * 1.15, 0.04, 0.12),
    resolution: clamp(Math.round(18 * sub), 13, 24),
    smoothPasses: 3,
    noiseAmplitude: 0.012,
    noiseFrequency: 2.4,
    topColor: spec.colors.primary,
    midColor: spec.colors.secondary,
    deepColor: spec.colors.deep,
    aoStrength,
    normalSunWeight: 0.56,
    uvScale: 1.25,
    colorVariation: 0.04,
    seed: spec.seed + 173,
  })
  groundGeometryToY(mossGeo, 0)

  // Bake inter-stone + moss-contact AO onto the gray stones so moss casts a soft crease shadow onto rock!
  const mossContactVolumes: ClayLobeVolume[] = mossLobes.map(m => ({
    center: m.center,
    radius: 0.15 * spread,
    radii: m.radii,
    weight: 0.85,
  }))
  const stoneTopHex = adjustHexTone(spec.colors.stone, 1.13, 0.03)
  const stoneDeepHex = adjustHexTone(spec.colors.stone, 0.55, -0.01)

  bakeClayClusterShading(stoneGeos, [...stoneLobes, ...mossContactVolumes], {
    topColor: stoneTopHex,
    midColor: spec.colors.stone,
    deepColor: stoneDeepHex,
    aoStrength,
    aoSpread: 0.54,
    normalSunWeight: 0.64,
    groundY: 0,
    groundAoHeight: 0.16,
    groundAoStrength: 0.56 * aoStrength,
    selfIndices: stoneGeos.map((_, idx) => idx),
    colorVariation: 0.028,
    seed: spec.seed + 241,
  })

  // Ground contact AO along moss bottom edge
  const mPos = mossGeo.getAttribute('position') as BufferAttribute
  const mNorm = mossGeo.getAttribute('normal') as BufferAttribute
  const mCol = mossGeo.getAttribute('color') as BufferAttribute
  for (let i = 0; i < mPos.count; i++) {
    const y = mPos.getY(i)
    if (y < 0.09) {
      const ny = mNorm.getY(i)
      const gAo = smoothstep(0.09, 0, y) * (0.45 + 0.55 * clamp01(0.5 - ny * 0.5)) * 0.34 * aoStrength
      const k = 1 - gAo
      mCol.setXYZ(i, mCol.getX(i) * k, mCol.getY(i) * k, mCol.getZ(i) * k)
    }
  }

  const mergedStones = mergeClayGeometries(stoneGeos)
  for (const g of stoneGeos) g.dispose()

  const group = new Group()
  group.name = 'ClayMossMound'
  group.add(makeClayMesh(mergedStones, mats.stone, 'ClayMossStones'))
  group.add(makeClayMesh(mossGeo, mats.foliage, 'ClayMossCushion'))
  groundObjectToZero(group)
  return group
}

/**
 * Builds the Mossy Clay Stones (`苔藓卵石堆` — Row 3 #4/#7):
 * Smooth grounded matte warm-gray clay boulders hugged seamlessly by a
 * velvety smooth-union green clay moss cushion on y = 0.
 */
export function buildClayMossMound(spec: ClayAssetSpec, materials?: ClayMaterialSet): Group {
  const { mats, owned } = resolveMaterials(spec, materials)
  const group = buildClayMossMoundUnit(spec, mats)
  return finalizeStandaloneGroup(group, spec, owned ? mats : null, mats)
}

// ============================================================================
// 9. Broadleaf Clay Rosette (宽叶莲座草 · clay-rosette)
// ============================================================================

/**
 * Builds the Sculpted Broadleaf Clay Rosette (`宽叶莲座草` — Row 2 #6 / Row 4 #6):
 * 7–10 thick fleshy radiating oval 3D clay leaves with tactile central midrib
 * creases fanned cleanly in two staggered concentric whorls around a grounded center.
 */
export function buildClayRosette(spec: ClayAssetSpec, materials?: ClayMaterialSet): Group {
  const { mats, owned } = resolveMaterials(spec, materials)
  const sub = subdivScale(spec.material.subdivision)
  const rand = mulberry32(spec.seed * 7211 + 59)

  const totalLeaves = clamp(Math.round(spec.foliage.bladeCount), 6, 12)
  const leafThick = clamp(spec.foliage.leafThickness, 0.25, 1.0)
  const aoStrength = clamp01(spec.material.aoStrength)

  const lSeg = clamp(Math.round(11 * sub), 8, 16)
  const rSeg = clamp(Math.round(10 * sub), 8, 14)

  const outerCount = clamp(Math.round(totalLeaves * 0.6), 4, 7)
  const innerCount = Math.max(2, totalLeaves - outerCount)
  const phase0 = rand() * Math.PI * 2
  const parts: BufferGeometry[] = []

  // Cozy central bud cushion sealing the rosette core cleanly from top view
  const coreBud = buildClayPuff({
    radius: 0.068,
    scale: [1.05, 0.66, 1.05],
    center: [0, 0.048, 0],
    widthSegments: 12,
    heightSegments: 8,
    seed: spec.seed + 9,
    warpAmplitude: 0.03,
    flattenBottom: 0.48,
    colorHex: spec.colors.deep,
  })
  groundGeometryToY(coreBud, 0)
  parts.push(coreBud)

  const addRosetteLeaf = (
    az: number,
    length: number,
    width: number,
    tiltRad: number,
    arch: number,
    rootY: number,
    radialOff: number,
    isInner: boolean,
  ) => {
    const geo = buildInflated3DLeaf({
      length,
      width,
      thickness: clamp(0.36 + leafThick * 0.40, 0.38, 0.80),
      shape: 'teardrop',
      arch,
      twist: (rand() - 0.5) * 0.14,
      midribStrength: 0.56,
      lengthSegments: lSeg,
      radialSegments: rSeg,
      baseColor: spec.colors.deep,
      midColor: spec.colors.secondary,
      tipColor: isInner ? adjustHexTone(spec.colors.primary, 1.05, 0.01) : spec.colors.primary,
      aoStrength: clamp01(aoStrength * 0.96),
    })

    const dirX = Math.sin(az)
    const dirZ = Math.cos(az)
    const origin = new Vector3(dirX * radialOff, rootY, dirZ * radialOff)
    const growDir = new Vector3(
      dirX * Math.sin(tiltRad),
      Math.cos(tiltRad),
      dirZ * Math.sin(tiltRad),
    ).normalize()
    const archHint = new Vector3(dirX, -0.68, dirZ).normalize()

    geo.applyMatrix4(buildLeafTransformMatrix(origin, growDir, archHint))
    parts.push(geo)
  }

  // Outer lower broad sweeping whorl
  for (let i = 0; i < outerCount; i++) {
    const step = (Math.PI * 2) / outerCount
    const az = phase0 + i * step + (rand() - 0.5) * step * 0.18
    addRosetteLeaf(
      az,
      lerp(0.36, 0.44, rand()),
      lerp(0.165, 0.20, rand()),
      lerp(0.94, 1.12, rand()),
      lerp(0.40, 0.56, rand()),
      0.032,
      0.025,
      false,
    )
  }

  // Inner upper cup whorl staggered cleanly between outer leaves
  const phase1 = phase0 + Math.PI / Math.max(1, outerCount)
  for (let i = 0; i < innerCount; i++) {
    const step = (Math.PI * 2) / innerCount
    const az = phase1 + i * step + (rand() - 0.5) * step * 0.22
    addRosetteLeaf(
      az,
      lerp(0.25, 0.33, rand()),
      lerp(0.13, 0.16, rand()),
      lerp(0.46, 0.68, rand()),
      lerp(0.28, 0.44, rand()),
      0.048,
      0.014,
      true,
    )
  }

  // Soft center rosette pocket AO
  for (let p = 1; p < parts.length; p++) {
    const g = parts[p]
    const pos = g.getAttribute('position') as BufferAttribute
    const col = g.getAttribute('color') as BufferAttribute
    for (let i = 0; i < pos.count; i++) {
      const r = Math.hypot(pos.getX(i), pos.getZ(i))
      const y = pos.getY(i)
      const pocket = smoothstep(0.16, 0.02, r) * smoothstep(0.16, 0.0, y) * 0.36 * aoStrength
      if (pocket > 1e-4) {
        const k = 1 - pocket
        col.setXYZ(i, col.getX(i) * k, col.getY(i) * k, col.getZ(i) * k)
      }
    }
  }

  const merged = mergeClayGeometries(parts)
  for (const g of parts) g.dispose()
  groundGeometryToY(merged, 0)

  const group = new Group()
  group.name = 'ClayRosette'
  group.add(makeClayMesh(merged, mats.foliage, 'ClayRosetteLeaves'))
  return finalizeStandaloneGroup(group, spec, owned ? mats : null, mats)
}

// ============================================================================
// 10. Sculpted Clay Cattails (香蒲水草丛 · clay-cattails)
// ============================================================================

/**
 * Builds the Clay Cattail Reeds (`香蒲水草丛` — Row 2 #9):
 * Lush cluster of plump 3D arching reed grass blades + 3–4 slender curved 3D
 * reed stalks carrying velvety cocoa-brown (`Mat_Clay_Cattail`) cylindrical
 * cattail spikes topped with cute tapered green finial tips.
 */
export function buildClayCattails(spec: ClayAssetSpec, materials?: ClayMaterialSet): Group {
  const { mats, owned } = resolveMaterials(spec, materials)
  const sub = subdivScale(spec.material.subdivision)
  const rand = mulberry32(spec.seed * 7717 + 131)

  const bladeCount = clamp(Math.round(spec.foliage.bladeCount), 8, 28)
  const styleCattails = spec.style?.cattailCount
  const cattailCount = styleCattails !== undefined && styleCattails !== 3
    ? clamp(Math.round(styleCattails), 1, 7)
    : clamp(Math.round(spec.foliage.sprigCount), 1, 7)
  const leafThick = clamp(spec.foliage.leafThickness, 0.25, 1.0)
  const aoStrength = clamp01(spec.material.aoStrength)

  const bladeLSeg = clamp(Math.round(11 * sub), 8, 16)
  const bladeRSeg = clamp(Math.round(8 * sub), 6, 12)

  const foliageParts: BufferGeometry[] = []
  const cattailHeadParts: BufferGeometry[] = []

  // Small hidden interior root hub anchoring reeds & stalks cleanly at y = 0
  const hub = buildClayPuff({
    radius: 0.072,
    scale: [1.02, 0.62, 1.02],
    center: [0, 0.036, 0],
    widthSegments: 10,
    heightSegments: 7,
    seed: spec.seed + 3,
    warpAmplitude: 0.03,
    flattenBottom: 0.48,
    colorHex: spec.colors.deep,
  })
  groundGeometryToY(hub, 0)
  foliageParts.push(hub)

  // Tall graceful 3D curving reed blades
  const basePhase = rand() * Math.PI * 2
  const innerN = Math.max(4, Math.round(bladeCount * 0.45))
  const outerN = bladeCount - innerN

  const addReedBlade = (az: number, rOff: number, len: number, wid: number, arch: number, tilt: number) => {
    const geo = buildInflated3DLeaf({
      length: len,
      width: wid,
      thickness: clamp(0.36 + leafThick * 0.48, 0.38, 0.86),
      shape: 'blade',
      arch,
      twist: (rand() - 0.5) * 0.24,
      midribStrength: 0.26,
      lengthSegments: bladeLSeg,
      radialSegments: bladeRSeg,
      baseColor: spec.colors.deep,
      midColor: spec.colors.secondary,
      tipColor: spec.colors.primary,
      aoStrength: clamp01(aoStrength * 0.95),
    })
    const dx = Math.sin(az)
    const dz = Math.cos(az)
    const rootPos = new Vector3(dx * rOff, 0.0, dz * rOff)
    const growDir = new Vector3(dx * Math.sin(tilt), Math.cos(tilt), dz * Math.sin(tilt)).normalize()
    const archHint = new Vector3(dx, -0.28, dz).normalize()
    geo.applyMatrix4(buildLeafTransformMatrix(rootPos, growDir, archHint))
    foliageParts.push(geo)
  }

  for (let i = 0; i < innerN; i++) {
    const step = (Math.PI * 2) / innerN
    const az = basePhase + i * step + (rand() - 0.5) * step * 0.32
    addReedBlade(
      az,
      lerp(0.015, 0.052, rand()),
      lerp(0.52, 0.74, rand()),
      lerp(0.058, 0.078, rand()),
      lerp(0.28, 0.56, rand()),
      lerp(0.04, 0.18, rand()),
    )
  }
  for (let i = 0; i < outerN; i++) {
    const step = (Math.PI * 2) / Math.max(1, outerN)
    const az = basePhase + step * 0.5 + i * step + (rand() - 0.5) * step * 0.30
    addReedBlade(
      az,
      lerp(0.042, 0.095, rand()),
      lerp(0.32, 0.54, rand()),
      lerp(0.052, 0.072, rand()),
      lerp(0.46, 0.82, rand()),
      lerp(0.14, 0.36, rand()),
    )
  }

  // 3–4 proud curving reed stalks + velvety brown cylindrical cattail spikes + tapered tip finials
  const stalkYawBase = 0.25 + (rand() - 0.5) * 0.25
  for (let s = 0; s < cattailCount; s++) {
    const frac = cattailCount === 1 ? 0.5 : s / (cattailCount - 1)
    // Fan stalks cleanly across X/Z so all brown velvet spikes separate in Front, Side, and 3/4 views!
    const az =
      cattailCount === 1
        ? 0.2
        : cattailCount === 3
          ? [-1.32, 0.15, 1.48][s] + (rand() - 0.5) * 0.18
          : stalkYawBase + (s / cattailCount) * Math.PI * 2 + (rand() - 0.5) * 0.22
    const dx = Math.sin(az)
    const dz = Math.cos(az)

    const isCenter = cattailCount === 3 && s === 1
    const totalH = isCenter
      ? lerp(1.02, 1.09, rand())
      : lerp(0.84, 0.97, (s % 2 === 0 ? 0.2 : 0.7) + (rand() - 0.5) * 0.2)
    const swayReach = isCenter ? lerp(0.04, 0.08, rand()) : lerp(0.13, 0.21, rand())
    const rootOff = isCenter ? 0.012 : lerp(0.028, 0.052, rand())

    const stalkPts: Vector3[] = [
      new Vector3(dx * rootOff, 0.006, dz * rootOff),
      new Vector3(dx * (rootOff + swayReach * 0.32), totalH * 0.36, dz * (rootOff + swayReach * 0.32)),
      new Vector3(dx * (rootOff + swayReach * 0.72), totalH * 0.70, dz * (rootOff + swayReach * 0.72)),
      new Vector3(dx * (rootOff + swayReach), totalH, dz * (rootOff + swayReach)),
    ]

    // Main slender reed stalk rising all the way to the tiny tapered finial tip!
    const stalkGeo = buildClayTube({
      points: stalkPts,
      startRadius: 0.018,
      endRadius: 0.0055,
      tubularSegments: clamp(Math.round(14 * sub), 10, 20),
      radialSegments: clamp(Math.round(10 * sub), 7, 14),
      roundedCaps: true,
      startColor: spec.colors.deep,
      endColor: spec.colors.secondary,
      shadeColor: spec.colors.deep,
      aoStrength: clamp01(aoStrength * 0.75),
    })
    foliageParts.push(stalkGeo)

    // Plush cylindrical brown velvet cattail head wrapping upper stalk (leaving cute green spire above!)
    const tBot = 0.66 + (frac - 0.5) * 0.03
    const tTop = 0.89 + (frac - 0.5) * 0.02
    const headPts: Vector3[] = []
    for (let k = 0; k <= 4; k++) {
      const t = lerp(tBot, tTop, k / 4)
      headPts.push(evalCatmullRom(stalkPts, t, new Vector3()))
    }
    const spikeR = lerp(0.036, 0.042, rand())
    // Neutral white-to-warm-shadow vertex colors so Mat_Clay_Cattail's cocoa #6c4024 map renders rich & true!
    const headGeo = buildClayTube({
      points: headPts,
      startRadius: spikeR * 0.96,
      endRadius: spikeR * 0.94,
      tubularSegments: clamp(Math.round(10 * sub), 8, 14),
      radialSegments: clamp(Math.round(14 * sub), 10, 18),
      roundedCaps: true,
      startColor: '#d2cac2',
      endColor: '#ffffff',
      shadeColor: '#9c928a',
      aoStrength: clamp01(aoStrength * 0.68),
    })
    cattailHeadParts.push(headGeo)
  }

  // Root cluster contact AO on blades
  for (let i = 1; i < foliageParts.length; i++) {
    const g = foliageParts[i]
    const pos = g.getAttribute('position') as BufferAttribute
    const col = g.getAttribute('color') as BufferAttribute
    for (let v = 0; v < pos.count; v++) {
      const y = pos.getY(v)
      const r = Math.hypot(pos.getX(v), pos.getZ(v))
      const pocket = smoothstep(0.18, 0.0, y) * smoothstep(0.20, 0.02, r) * 0.34 * aoStrength
      if (pocket > 1e-4) {
        const k = 1 - pocket
        col.setXYZ(v, col.getX(v) * k, col.getY(v) * k, col.getZ(v) * k)
      }
    }
  }

  const mergedFoliage = mergeClayGeometries(foliageParts)
  for (const g of foliageParts) g.dispose()
  const mergedHeads = mergeClayGeometries(cattailHeadParts)
  for (const g of cattailHeadParts) g.dispose()

  const group = new Group()
  group.name = 'ClayCattails'
  group.add(makeClayMesh(mergedFoliage, mats.foliage, 'ClayCattailReeds'))
  if (cattailHeadParts.length > 0) {
    group.add(makeClayMesh(mergedHeads, mats.cattail, 'ClayCattailSpikes'))
  }
  return finalizeStandaloneGroup(group, spec, owned ? mats : null, mats)
}

// ============================================================================
// 11. Sculpted 3D Clay Fern (立体厚叶蕨 · clay-fern)
// ============================================================================

/**
 * Builds the Sculpted 3D Clay Fern (`立体厚叶蕨` — Row 4 #5):
 * 5–7 gracefully arching 3D cylindrical fern stems lined with opposite pairs
 * of plump sculpted 3D teardrop pinnae leaflets radiating from a grounded crown.
 */
export function buildClayFern(spec: ClayAssetSpec, materials?: ClayMaterialSet): Group {
  const { mats, owned } = resolveMaterials(spec, materials)
  const sub = subdivScale(spec.material.subdivision)
  const rand = mulberry32(spec.seed * 8123 + 179)

  // 3–12 fronds radiating in an airy 3D fountain spray (default 6 preserves Phase 2 silhouette)
  const styleFern = spec.style?.fernFronds
  const frondCount = styleFern !== undefined && styleFern !== 6
    ? clamp(Math.round(styleFern), 3, 12)
    : clamp(Math.round(spec.foliage.sprigCount) + 1, 4, 7)
  const leafThick = clamp(spec.foliage.leafThickness, 0.25, 1.0)
  const aoStrength = clamp01(spec.material.aoStrength)

  const leafLSeg = clamp(Math.round(8 * sub), 6, 12)
  const leafRSeg = clamp(Math.round(7 * sub), 6, 10)
  const stemTSeg = clamp(Math.round(12 * sub), 8, 16)
  const stemRSeg = clamp(Math.round(8 * sub), 6, 12)

  const stemGeos: BufferGeometry[] = []
  const leafletGeos: BufferGeometry[] = []

  // Compact grounded fern crown cushion
  const crown = buildClayPuff({
    radius: 0.068,
    scale: [1.05, 0.65, 1.05],
    center: [0, 0.036, 0],
    widthSegments: 10,
    heightSegments: 7,
    seed: spec.seed + 13,
    warpAmplitude: 0.03,
    flattenBottom: 0.48,
    colorHex: spec.colors.deep,
  })
  groundGeometryToY(crown, 0)
  stemGeos.push(crown)

  const phase0 = rand() * Math.PI * 2
  const innerFronds = Math.max(2, Math.floor(frondCount * 0.4))
  const outerFronds = frondCount - innerFronds
  const leafBaseHex = adjustHexTone(spec.colors.secondary, 0.84)

  const addFrond = (az: number, isInner: boolean, idx: number) => {
    const dirX = Math.sin(az)
    const dirZ = Math.cos(az)
    const latX = Math.cos(az)
    const latZ = -Math.sin(az)

    const peakH = isInner ? lerp(0.50, 0.60, rand()) : lerp(0.36, 0.46, rand())
    const reach = isInner ? lerp(0.28, 0.36, rand()) : lerp(0.42, 0.54, rand())
    const tipDrop = isInner ? peakH * 0.90 : peakH * 0.72
    const rootOff = isInner ? 0.02 : 0.038

    const pts: Vector3[] = [
      new Vector3(dirX * rootOff, 0.015, dirZ * rootOff),
      new Vector3(dirX * (rootOff + reach * 0.30), peakH * 0.62, dirZ * (rootOff + reach * 0.30)),
      new Vector3(dirX * (rootOff + reach * 0.70), peakH * 0.96, dirZ * (rootOff + reach * 0.70)),
      new Vector3(dirX * (rootOff + reach), tipDrop, dirZ * (rootOff + reach)),
    ]

    const rStart = isInner ? 0.018 : 0.020
    const rEnd = 0.007
    stemGeos.push(
      buildClayTube({
        points: pts,
        startRadius: rStart,
        endRadius: rEnd,
        tubularSegments: stemTSeg,
        radialSegments: stemRSeg,
        roundedCaps: true,
        startColor: spec.colors.deep,
        endColor: spec.colors.secondary,
        shadeColor: spec.colors.deep,
        aoStrength: clamp01(aoStrength * 0.8),
      }),
    )

    const pairs = isInner ? 7 : 8
    const pNow = new Vector3()
    const pPrev = new Vector3()
    const pNext = new Vector3()
    const gentleRoll = (idx % 2 === 0 ? 1 : -1) * 0.24

    for (let k = 0; k < pairs; k++) {
      const frac = k / Math.max(1, pairs - 1)
      const t = lerp(0.18, 0.90, frac)
      evalCatmullRom(pts, t, pNow)
      evalCatmullRom(pts, Math.max(0, t - 0.02), pPrev)
      evalCatmullRom(pts, Math.min(1, t + 0.02), pNext)

      const stemTan = pNext.clone().sub(pPrev).normalize()
      const planeN = new Vector3(latX, 0, latZ)
      const baseSide = planeN.clone().addScaledVector(stemTan, -planeN.dot(stemTan))
      if (baseSide.lengthSq() < 1e-5) baseSide.set(1, 0, 0)
      else baseSide.normalize()
      const baseUp = new Vector3().crossVectors(baseSide, stemTan).normalize()
      if (baseUp.y < 0) baseUp.negate()

      const cosR = Math.cos(gentleRoll)
      const sinR = Math.sin(gentleRoll)
      const featherSide = baseSide.clone().multiplyScalar(cosR).addScaledVector(baseUp, sinR).normalize()
      const featherUp = baseUp.clone().multiplyScalar(cosR).addScaledVector(baseSide, -sinR).normalize()

      // Classic lush fern frond envelope: plump overlapping mid-lower pinnae tapering gracefully toward apex!
      const env = Math.sin(lerp(0.28, 0.92, frac) * Math.PI) * 0.56 + lerp(1.0, 0.38, frac) * 0.64
      const pinnaLen = (isInner ? 0.144 : 0.162) * env
      const pinnaWid = (isInner ? 0.068 : 0.076) * env
      const stemR = lerp(rStart, rEnd, t)

      for (const sideSign of [-1, 1] as const) {
        const lGeo = buildInflated3DLeaf({
          length: pinnaLen,
          width: pinnaWid,
          thickness: clamp(0.42 + leafThick * 0.44, 0.44, 0.88),
          shape: 'teardrop',
          arch: lerp(0.24, 0.14, frac),
          twist: sideSign * 0.05,
          midribStrength: 0.24,
          lengthSegments: leafLSeg,
          radialSegments: leafRSeg,
          baseColor: frac < 0.35 ? spec.colors.deep : leafBaseHex,
          midColor: spec.colors.secondary,
          tipColor: spec.colors.primary,
          aoStrength: clamp01(aoStrength * 0.72),
        })

        const growDir = stemTan
          .clone()
          .multiplyScalar(0.56)
          .addScaledVector(featherSide, sideSign * 0.82)
          .addScaledVector(featherUp, 0.18)
          .normalize()

        const archHint = new Vector3(0, -1, 0)
          .addScaledVector(featherSide, sideSign * 0.25)
          .normalize()

        const attachPos = pNow.clone().addScaledVector(growDir, -stemR * 0.20)
        lGeo.applyMatrix4(buildLeafTransformMatrix(attachPos, growDir, archHint))
        leafletGeos.push(lGeo)
      }
    }

    // Plump terminal tip pinna
    evalCatmullRom(pts, 0.985, pNow)
    evalCatmullRom(pts, 0.92, pPrev)
    const tipTan = pNow.clone().sub(pPrev).normalize()
    const tipPinna = buildInflated3DLeaf({
      length: 0.088,
      width: 0.046,
      thickness: clamp(0.46 + leafThick * 0.42, 0.48, 0.90),
      shape: 'teardrop',
      arch: 0.18,
      midribStrength: 0.20,
      lengthSegments: leafLSeg,
      radialSegments: leafRSeg,
      baseColor: spec.colors.secondary,
      midColor: spec.colors.primary,
      tipColor: adjustHexTone(spec.colors.primary, 1.06, 0.015),
      aoStrength: clamp01(aoStrength * 0.55),
    })
    const tipAttach = pNow.clone().addScaledVector(tipTan, -rEnd * 0.65)
    tipPinna.applyMatrix4(buildLeafTransformMatrix(tipAttach, tipTan, new Vector3(dirX * 0.4, -0.9, dirZ * 0.4)))
    leafletGeos.push(tipPinna)
  }

  for (let i = 0; i < outerFronds; i++) {
    const step = (Math.PI * 2) / outerFronds
    const az = phase0 + i * step + (rand() - 0.5) * step * 0.24
    addFrond(az, false, i)
  }
  for (let i = 0; i < innerFronds; i++) {
    const step = (Math.PI * 2) / innerFronds
    const az = phase0 + Math.PI / Math.max(1, outerFronds) + i * step + (rand() - 0.5) * step * 0.28
    addFrond(az, true, i + outerFronds)
  }

  const mergedStems = mergeClayGeometries(stemGeos)
  for (const g of stemGeos) g.dispose()
  const mergedLeaflets = mergeClayGeometries(leafletGeos)
  for (const g of leafletGeos) g.dispose()

  const group = new Group()
  group.name = 'ClayFern'
  group.add(makeClayMesh(mergedStems, mats.foliage, 'ClayFernStems'))
  group.add(makeClayMesh(mergedLeaflets, mats.foliage, 'ClayFernFronds'))
  return finalizeStandaloneGroup(group, spec, owned ? mats : null, mats)
}

// ============================================================================
// 12. Tiny Clay Sprout (迷你双叶嫩芽 · clay-sprout)
// ============================================================================

/**
 * Builds the Tiny Clay Sprout (`迷你双叶嫩芽` — Row 2 #10 & Row 4 #7):
 * Chunky playfully curved 3D sprout stem topped with 2–3 plump tilted clay
 * baby leaves, paired with a charming mini companion shoot & ground tuft.
 */
export function buildClaySprout(spec: ClayAssetSpec, materials?: ClayMaterialSet): Group {
  const { mats, owned } = resolveMaterials(spec, materials)
  const sub = subdivScale(spec.material.subdivision)
  const rand = mulberry32(spec.seed * 8627 + 211)

  const leafThick = clamp(spec.foliage.leafThickness, 0.3, 1.0)
  const aoStrength = clamp01(spec.material.aoStrength)
  const lSeg = clamp(Math.round(11 * sub), 8, 16)
  const rSeg = clamp(Math.round(10 * sub), 8, 14)

  const parts: BufferGeometry[] = []

  // Subtle hidden root collar strictly tucked at stem base (zero sticking-out disc!)
  const foot = buildClayPuff({
    radius: 0.036,
    scale: [1.05, 0.62, 1.05],
    center: [-0.02, 0.02, 0],
    widthSegments: 10,
    heightSegments: 7,
    seed: spec.seed + 7,
    warpAmplitude: 0.03,
    flattenBottom: 0.50,
    colorHex: spec.colors.deep,
  })
  groundGeometryToY(foot, 0)
  parts.push(foot)

  // 1. Hero curved chunky 3D sprout stem
  const heroH = lerp(0.32, 0.37, rand())
  const leanX = lerp(-0.04, 0.05, rand())
  const stemPts: Vector3[] = [
    new Vector3(-0.02, 0.01, 0),
    new Vector3(-0.02 + leanX * 0.45, heroH * 0.42, 0.015),
    new Vector3(-0.02 + leanX * 0.85, heroH * 0.78, -0.008),
    new Vector3(-0.02 + leanX, heroH, 0.0),
  ]
  parts.push(
    buildClayTube({
      points: stemPts,
      startRadius: 0.030,
      endRadius: 0.018,
      tubularSegments: clamp(Math.round(12 * sub), 8, 16),
      radialSegments: clamp(Math.round(12 * sub), 8, 16),
      roundedCaps: true,
      startColor: spec.colors.deep,
      endColor: spec.colors.secondary,
      shadeColor: spec.colors.deep,
      aoStrength: clamp01(aoStrength * 0.78),
    }),
  )

  const apex = stemPts[stemPts.length - 1]
  const brightTip = adjustHexTone(spec.colors.primary, 1.04, 0.01)

  // Hero paired plump teardrop baby leaves opening joyfully outward (rich fresh sprout gradient!)
  const heroLeaves: Array<{
    pos: Vector3
    grow: Vector3
    archHint: Vector3
    len: number
    wid: number
    arch: number
  }> = [
    {
      pos: apex.clone().add(new Vector3(-0.006, -0.012, 0.0)),
      grow: new Vector3(-0.84, 0.52, 0.14).normalize(),
      archHint: new Vector3(-0.32, -0.94, 0.08).normalize(),
      len: 0.255,
      wid: 0.132,
      arch: 0.40,
    },
    {
      pos: apex.clone().add(new Vector3(0.006, -0.022, -0.004)),
      grow: new Vector3(0.86, 0.46, -0.18).normalize(),
      archHint: new Vector3(0.32, -0.94, -0.08).normalize(),
      len: 0.225,
      wid: 0.118,
      arch: 0.42,
    },
    {
      pos: apex.clone().add(new Vector3(0.0, 0.002, 0.004)),
      grow: new Vector3(0.16, 0.96, 0.20).normalize(),
      archHint: new Vector3(0.14, -0.22, 0.96).normalize(),
      len: 0.175,
      wid: 0.098,
      arch: 0.30,
    },
  ]

  for (const lf of heroLeaves) {
    const geo = buildInflated3DLeaf({
      length: lf.len,
      width: lf.wid,
      thickness: clamp(0.42 + leafThick * 0.40, 0.44, 0.86),
      shape: 'teardrop',
      arch: lf.arch,
      midribStrength: 0.42,
      lengthSegments: lSeg,
      radialSegments: rSeg,
      baseColor: spec.colors.deep,
      midColor: spec.colors.secondary,
      tipColor: brightTip,
      aoStrength: clamp01(aoStrength * 0.78),
    })
    geo.applyMatrix4(buildLeafTransformMatrix(lf.pos, lf.grow, lf.archHint))
    parts.push(geo)
  }

  // 2. Cute mini companion sprout & tiny grass nubs tucked closely beside hero stem
  const miniBase = new Vector3(0.105, 0.008, 0.042)
  const miniTop = new Vector3(0.132, 0.148, 0.052)
  parts.push(
    buildClayTube({
      points: [miniBase, new Vector3(0.120, 0.084, 0.048), miniTop],
      startRadius: 0.017,
      endRadius: 0.011,
      tubularSegments: 8,
      radialSegments: 8,
      roundedCaps: true,
      startColor: spec.colors.deep,
      endColor: spec.colors.secondary,
      shadeColor: spec.colors.deep,
      aoStrength: clamp01(aoStrength * 0.72),
    }),
  )

  for (const sign of [-1, 1] as const) {
    const mLeaf = buildInflated3DLeaf({
      length: sign > 0 ? 0.135 : 0.112,
      width: sign > 0 ? 0.072 : 0.060,
      thickness: clamp(0.46 + leafThick * 0.38, 0.48, 0.88),
      shape: 'teardrop',
      arch: 0.34,
      midribStrength: 0.36,
      lengthSegments: 8,
      radialSegments: 8,
      baseColor: spec.colors.deep,
      midColor: spec.colors.secondary,
      tipColor: brightTip,
      aoStrength: clamp01(aoStrength * 0.6),
    })
    const grow = new Vector3(sign * 0.78, 0.58, sign * 0.22).normalize()
    const archHint = new Vector3(sign * 0.28, -0.95, 0.1).normalize()
    mLeaf.applyMatrix4(buildLeafTransformMatrix(miniTop.clone().add(new Vector3(0, -0.006, 0)), grow, archHint))
    parts.push(mLeaf)
  }

  // 2–3 tiny plump companion grass nubs nestled around stem foot
  const extraNubs = clamp(Math.round(spec.foliage.bladeCount) - 3, 2, 4)
  for (let n = 0; n < extraNubs; n++) {
    const az = -2.2 + n * 1.45 + (rand() - 0.5) * 0.3
    const dx = Math.sin(az)
    const dz = Math.cos(az)
    const nub = buildInflated3DLeaf({
      length: lerp(0.11, 0.16, rand()),
      width: lerp(0.048, 0.062, rand()),
      thickness: 0.64,
      shape: 'blade',
      arch: lerp(0.45, 0.72, rand()),
      midribStrength: 0.22,
      lengthSegments: 7,
      radialSegments: 7,
      baseColor: spec.colors.deep,
      midColor: spec.colors.secondary,
      tipColor: spec.colors.primary,
      aoStrength: clamp01(aoStrength * 0.8),
    })
    const rootPos = new Vector3(-0.02 + dx * 0.055, 0.004, dz * 0.055)
    const growDir = new Vector3(dx * 0.36, 0.93, dz * 0.36).normalize()
    nub.applyMatrix4(buildLeafTransformMatrix(rootPos, growDir, new Vector3(dx, -0.4, dz)))
    parts.push(nub)
  }

  const merged = mergeClayGeometries(parts)
  for (const g of parts) g.dispose()
  groundGeometryToY(merged, 0)

  const group = new Group()
  group.name = 'ClaySprout'
  group.add(makeClayMesh(merged, mats.foliage, 'ClaySproutFoliage'))
  return finalizeStandaloneGroup(group, spec, owned ? mats : null, mats)
}

// ============================================================================
// 13. Fallen Clay Log (倾倒年轮原木 · clay-log)
// ============================================================================

/**
 * Builds the Fallen Clay Log (`倾倒年轮原木` — Row 4 #1):
 * Chunky horizontal carved-bark clay log resting cleanly on y = 0 with pale
 * concentric growth-ring cut ends and an angled sawn side knot stub.
 */
export function buildClayLog(spec: ClayAssetSpec, materials?: ClayMaterialSet): Group {
  const { mats, owned } = resolveMaterials(spec, materials)
  const sub = subdivScale(spec.material.subdivision)

  const length = clamp(spec.trunk.height, 0.65, 2.2)
  const radius = clamp(spec.trunk.radius, 0.14, 0.52)

  const res = buildClayLogGeo({
    length,
    radius,
    taper: 0.94,
    fluteDepth: clamp(spec.trunk.fluteDepth, 0.0, 1.0),
    fluteCount: 10,
    endBevel: clamp(spec.stump.topBevel, 0.08, 0.24),
    bend: 0.022,
    radialSegments: clamp(Math.round(32 * sub), 20, 48),
    lengthSegments: clamp(Math.round(14 * sub), 8, 22),
    withKnotStub: true,
    knotOffset: 0.20,
    knotAngle: 0.34,
    knotLength: radius * 0.68,
    knotRadius: radius * 0.30,
    barkColor: spec.colors.bark,
    barkGrooveColor: spec.colors.barkGroove,
    cutWoodColor: '#ffffff',
    aoStrength: clamp01(spec.material.aoStrength),
    seed: spec.seed + 31,
  })

  // Angle +X end toward Front/Hero-3/4 (+X,+Z) so BOTH carved bark barrel & concentric rings shine (Row 4 #1!)
  const displayYaw = -0.58
  res.barkGeometry.rotateY(displayYaw)
  res.capGeometry.rotateY(displayYaw)

  const shiftY = groundGeometryToY(res.barkGeometry, 0)
  if (Math.abs(shiftY) > 1e-7) {
    res.capGeometry.translate(0, shiftY, 0)
    res.capGeometry.computeBoundingBox()
    res.capGeometry.computeBoundingSphere()
  }

  const barkResolved = resolveClayBarkMaterial(mats, spec.style?.barkType ?? 'auto', false)
  const group = new Group()
  group.name = 'ClayLog'
  group.add(makeClayMesh(res.barkGeometry, barkResolved.mat, 'ClayLogBark'))
  group.add(makeClayMesh(res.capGeometry, mats.cutWood, 'ClayLogCutCaps'))
  return finalizeStandaloneGroup(group, spec, owned ? mats : null, mats)
}

// ============================================================================
// 14. Stacked Firewood Log Pile (堆叠木柴堆 · clay-log-pile)
// ============================================================================

export interface LogPileUnitOptions {
  /** Pyramid row counts from bottom to top (default [3, 2, 1] = 6 logs; [2, 1] = 3-log stack) */
  rows?: readonly number[]
  /** Presentation yaw so cut-wood rings face the studio camera */
  yaw?: number
}

export function buildClayLogPileUnit(
  spec: ClayAssetSpec,
  mats: ClayMaterialSet,
  opts: LogPileUnitOptions = {},
): Group {
  const sub = subdivScale(spec.material.subdivision)
  const rand = mulberry32(spec.seed * 9013 + 67)

  const layerCount = clamp(Math.round(spec.style?.woodLayers ?? 3), 1, 4)
  const defaultRows = Array.from({ length: layerCount }, (_, idx) => layerCount - idx)
  const rows = opts.rows ?? defaultRows
  const baseLen = clamp(spec.trunk.height, 0.55, 1.55)
  const baseR = clamp(spec.trunk.radius, 0.09, 0.26)
  const aoStrength = clamp01(spec.material.aoStrength)

  const rSeg = clamp(Math.round(22 * sub), 14, 32)
  const lSeg = clamp(Math.round(8 * sub), 6, 14)

  const barkGeos: BufferGeometry[] = []
  const capGeos: BufferGeometry[] = []

  // Pack logs cleanly in a stable hexagonal triangle pyramid (zero floating, subtle organic hand-stacked charm)
  const colSpacing = baseR * 1.98
  const rowHeight = baseR * 1.66
  let logIndex = 0

  for (let rowIdx = 0; rowIdx < rows.length; rowIdx++) {
    const countInRow = rows[rowIdx]
    const rowY = rowIdx * rowHeight

    for (let colIdx = 0; colIdx < countInRow; colIdx++) {
      const zCenter = (colIdx - (countInRow - 1) * 0.5) * colSpacing + (rand() - 0.5) * baseR * 0.08
      const len = baseLen * lerp(0.95, 1.05, rand())
      const rad = baseR * lerp(0.96, 1.03, rand())
      const xShift = (rand() - 0.5) * baseLen * 0.06
      const isTopLog = rowIdx === rows.length - 1 && colIdx === 0
      const isSideStub = rowIdx === 0 && colIdx === countInRow - 1 && rows.length >= 2

      const logRes = buildClayLogGeo({
        length: len,
        radius: rad,
        taper: lerp(0.94, 1.02, rand()),
        fluteDepth: clamp(spec.trunk.fluteDepth, 0.0, 1.0),
        fluteCount: 8,
        endBevel: clamp(spec.stump.topBevel, 0.08, 0.22),
        bend: (rand() - 0.5) * 0.018,
        radialSegments: rSeg,
        lengthSegments: lSeg,
        withKnotStub: isTopLog || isSideStub,
        knotOffset: isTopLog ? -0.14 : 0.22,
        knotAngle: isTopLog ? 0.14 : 1.05,
        knotLength: isTopLog ? rad * 0.72 : rad * 0.46,
        knotRadius: isTopLog ? rad * 0.34 : rad * 0.26,
        barkColor: spec.colors.bark,
        barkGrooveColor: spec.colors.barkGroove,
        cutWoodColor: '#ffffff',
        aoStrength,
        seed: spec.seed * 23 + logIndex * 41,
      })

      const yawJit = (rand() - 0.5) * 0.045
      const applyXf = (g: BufferGeometry) => {
        g.rotateY(yawJit)
        g.translate(xShift, rowY, zCenter)
      }
      applyXf(logRes.barkGeometry)
      applyXf(logRes.capGeometry)

      // Subtle inter-log shadow darkening on lower interior flanks where logs nestle together
      if (rowIdx < rows.length - 1) {
        const bPos = logRes.barkGeometry.getAttribute('position') as BufferAttribute
        const bCol = logRes.barkGeometry.getAttribute('color') as BufferAttribute
        for (let v = 0; v < bPos.count; v++) {
          const ly = bPos.getY(v) - rowY
          const upperContact = smoothstep(rad * 0.7, rad * 1.9, ly) * 0.24 * aoStrength
          if (upperContact > 1e-4) {
            const k = 1 - upperContact
            bCol.setXYZ(v, bCol.getX(v) * k, bCol.getY(v) * k, bCol.getZ(v) * k)
          }
        }
      }

      barkGeos.push(logRes.barkGeometry)
      capGeos.push(logRes.capGeometry)
      logIndex++
    }
  }

  const mergedBark = mergeClayGeometries(barkGeos)
  for (const g of barkGeos) g.dispose()
  const mergedCaps = mergeClayGeometries(capGeos)
  for (const g of capGeos) g.dispose()

  // Present +X cut ends cleanly toward Front & Hero-3/4 (+X,+Z) so all 6 concentric rings pop (Row 4 #2!)
  const yaw = opts.yaw ?? -0.62
  mergedBark.rotateY(yaw)
  mergedCaps.rotateY(yaw)

  const shiftY = groundGeometryToY(mergedBark, 0)
  if (Math.abs(shiftY) > 1e-7) {
    mergedCaps.translate(0, shiftY, 0)
    mergedCaps.computeBoundingBox()
    mergedCaps.computeBoundingSphere()
  }

  const barkResolved = resolveClayBarkMaterial(mats, spec.style?.barkType ?? 'auto', false)
  const group = new Group()
  group.name = 'ClayLogPile'
  group.add(makeClayMesh(mergedBark, barkResolved.mat, 'ClayLogPileBark'))
  group.add(makeClayMesh(mergedCaps, mats.cutWood, 'ClayLogPileCutCaps'))
  return group
}

/**
 * Builds the Stacked Firewood Log Pile (`堆叠木柴堆` — Row 4 #2):
 * Grounded 3+2+1 pyramid of 6 cut clay logs with crisp concentric-ring ends
 * and protruding top/side stub knots.
 */
export function buildClayLogPile(spec: ClayAssetSpec, materials?: ClayMaterialSet): Group {
  const { mats, owned } = resolveMaterials(spec, materials)
  const group = buildClayLogPileUnit(spec, mats)
  return finalizeStandaloneGroup(group, spec, owned ? mats : null, mats)
}

// ============================================================================
// 15. Clay Forest Mushrooms (双生粘土蘑菇 · clay-mushrooms)
// ============================================================================

/**
 * Builds a watertight, smoothly sculpted clay mushroom cap (convex rounded dome,
 * thick pillowy rim, gently recessed underside gill-bowl, sealed inner collar)
 * with outward CCW normals and neutral white-to-shadow AO vertex colors so
 * `Mat_Clay_MushroomCap` preserves true terracotta-orange pigment.
 */
export function buildClayMushroomCapGeo(opts: {
  radius: number
  height: number
  radialSegments: number
  aoStrength: number
  seed: number
}): BufferGeometry {
  const { radius, height, radialSegments, aoStrength, seed } = opts
  const rand = mulberry32(seed * 4129 + 19)
  const phaseA = rand() * Math.PI * 2
  const phaseB = rand() * Math.PI * 2

  // Closed profile curve (rFrac, yFrac, isUnderside) from top pole -> dome -> plump lip -> underside bowl -> center collar
  const profile: Array<[number, number, number]> = [
    [0.0, 1.0, 0.0],
    [0.24, 0.96, 0.0],
    [0.50, 0.85, 0.0],
    [0.74, 0.67, 0.0],
    [0.92, 0.44, 0.0],
    [1.00, 0.22, 0.08],
    [0.985, 0.08, 0.30],
    [0.91, 0.00, 0.58],
    [0.76, 0.03, 0.82],
    [0.52, 0.11, 0.94],
    [0.26, 0.16, 1.0],
    [0.0, 0.18, 1.0],
  ]

  const rows = profile.length
  const cols = radialSegments + 1
  const vCount = rows * cols
  const positions = new Float32Array(vCount * 3)
  const uvs = new Float32Array(vCount * 2)
  const colors = new Float32Array(vCount * 3)

  for (let ir = 0; ir < rows; ir++) {
    const [rFrac, yFrac, underFrac] = profile[ir]
    const vCoord = ir / (rows - 1)

    for (let it = 0; it < cols; it++) {
      const u = it / radialSegments
      const theta = it === radialSegments ? 0 : u * Math.PI * 2
      const wobble =
        1 +
        (0.032 * Math.sin(theta * 2 + phaseA) + 0.020 * Math.cos(theta * 3 + phaseB)) *
          smoothstep(0.0, 0.5, rFrac)
      const r = radius * rFrac * wobble
      const rimWave = Math.sin(theta * 3 + phaseA) * height * 0.035 * smoothstep(0.4, 1.0, rFrac)
      const py = height * yFrac + rimWave

      const idx = ir * cols + it
      positions[idx * 3] = Math.cos(theta) * r
      positions[idx * 3 + 1] = py
      positions[idx * 3 + 2] = Math.sin(theta) * r

      uvs[idx * 2] = u * 2
      uvs[idx * 2 + 1] = vCoord

      // Neutral white-to-warm-shadow AO (Mat_Clay_MushroomCap map carries terracotta-orange #bc6934!)
      const crownLight = smoothstep(0.05, 0.95, yFrac) * (1 - underFrac)
      const rimDrop = underFrac * 0.58 * aoStrength
      const rampT = clamp01(0.42 + crownLight * 0.58 - rimDrop)
      const [lr, lg, lb] = evalThreeStopClayColor('#8a7a6e', '#e4dcd2', '#ffffff', rampT)
      const mul = 1 - underFrac * 0.26 * aoStrength
      colors[idx * 3] = clamp01(lr * mul)
      colors[idx * 3 + 1] = clamp01(lg * mul)
      colors[idx * 3 + 2] = clamp01(lb * mul)
    }
  }

  // Outward CCW triangulation matching closed dome + underside bowl
  const indices: number[] = []
  for (let ir = 0; ir < rows - 1; ir++) {
    const topPole = ir === 0
    const botPole = ir === rows - 2
    for (let it = 0; it < radialSegments; it++) {
      const a = ir * cols + it
      const b = ir * cols + it + 1
      const c = (ir + 1) * cols + it
      const d = (ir + 1) * cols + it + 1
      if (!topPole) indices.push(a, b, c)
      if (!botPole) indices.push(b, d, c)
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

/**
 * Builds the Clay Forest Mushrooms (`双生粘土蘑菇` — Row 3 #6):
 * 2–3 adorable toy mushrooms with plump grounded cream stalks (`Mat_Clay_MushroomStalk`)
 * and smooth matte warm terracotta-orange domed caps (`Mat_Clay_MushroomCap`).
 */
export function buildClayMushrooms(spec: ClayAssetSpec, materials?: ClayMaterialSet): Group {
  const { mats, owned } = resolveMaterials(spec, materials)
  const sub = subdivScale(spec.material.subdivision)
  const rand = mulberry32(spec.seed * 9431 + 53)
  const aoStrength = clamp01(spec.material.aoStrength)

  const capRSeg = clamp(Math.round(28 * sub), 18, 40)
  const stalkRSeg = clamp(Math.round(16 * sub), 10, 24)

  interface MushroomPlan {
    x: number
    z: number
    stalkH: number
    stalkBotR: number
    stalkTopR: number
    capR: number
    capH: number
    leanX: number
    leanZ: number
    tiltX: number
    tiltZ: number
  }

  const capScale = clamp(spec.style?.mushroomCapScale ?? 1.0, 0.6, 1.6)
  const desiredCount = clamp(Math.round(spec.style?.mushroomCount ?? 3), 1, 6)

  // Hero tall mushroom + chubby companion mushroom + cute tiny rear-left button mushroom
  const plans: MushroomPlan[] = [
    {
      x: -0.10,
      z: 0.0,
      stalkH: 0.34,
      stalkBotR: 0.095,
      stalkTopR: 0.068,
      capR: 0.225 * capScale,
      capH: 0.175 * lerp(1.0, capScale, 0.65),
      leanX: -0.025,
      leanZ: 0.01,
      tiltX: 0.06,
      tiltZ: 0.09,
    },
    {
      x: 0.22,
      z: 0.075,
      stalkH: 0.165,
      stalkBotR: 0.064,
      stalkTopR: 0.048,
      capR: 0.128 * capScale,
      capH: 0.102 * lerp(1.0, capScale, 0.65),
      leanX: 0.022,
      leanZ: 0.012,
      tiltX: 0.05,
      tiltZ: -0.14,
    },
  ]

  // Deterministic 3rd tiny tucked baby toadstool (or exact desiredCount 1..6 when user adjusts style.mushroomCount)
  if (desiredCount === 1) {
    plans.length = 1
  } else if (desiredCount === 3 ? spec.seed % 3 !== 0 || desiredCount === 3 : desiredCount >= 3) {
    if (desiredCount !== 3 || spec.seed % 3 !== 0) {
      plans.push({
        x: -0.31,
        z: -0.03,
        stalkH: 0.125,
        stalkBotR: 0.048,
        stalkTopR: 0.036,
        capR: 0.095 * capScale,
        capH: 0.080 * lerp(1.0, capScale, 0.65),
        leanX: -0.022,
        leanZ: -0.008,
        tiltX: -0.06,
        tiltZ: 0.16,
      })
    }
  }
  const extraSlots: MushroomPlan[] = [
    { x: 0.12, z: -0.22, stalkH: 0.22, stalkBotR: 0.072, stalkTopR: 0.052, capR: 0.148 * capScale, capH: 0.118 * lerp(1, capScale, 0.65), leanX: 0.015, leanZ: -0.018, tiltX: -0.08, tiltZ: -0.06 },
    { x: -0.20, z: 0.22, stalkH: 0.14, stalkBotR: 0.054, stalkTopR: 0.040, capR: 0.108 * capScale, capH: 0.088 * lerp(1, capScale, 0.65), leanX: -0.014, leanZ: 0.016, tiltX: 0.10, tiltZ: 0.08 },
    { x: 0.34, z: -0.08, stalkH: 0.11, stalkBotR: 0.044, stalkTopR: 0.033, capR: 0.088 * capScale, capH: 0.074 * lerp(1, capScale, 0.65), leanX: 0.018, leanZ: -0.01, tiltX: -0.05, tiltZ: -0.15 },
  ]
  for (let k = 0; k < extraSlots.length && plans.length < desiredCount; k++) {
    plans.push(extraSlots[k])
  }

  const stalkGeos: BufferGeometry[] = []
  const capGeos: BufferGeometry[] = []

  for (let i = 0; i < plans.length; i++) {
    const m = plans[i]
    const hVar = m.stalkH * lerp(0.95, 1.05, rand())
    const capR = m.capR * lerp(0.96, 1.04, rand())
    const capH = m.capH * lerp(0.96, 1.04, rand())

    // Plump swollen-foot clay mushroom stalk (neutral cream-white AO -> Mat_Clay_MushroomStalk!)
    const stalkPts: Vector3[] = [
      new Vector3(m.x, m.stalkBotR * 0.22, m.z),
      new Vector3(m.x + m.leanX * 0.35, hVar * 0.42, m.z + m.leanZ * 0.35),
      new Vector3(m.x + m.leanX * 0.85, hVar * 0.80, m.z + m.leanZ * 0.85),
      new Vector3(m.x + m.leanX, hVar + capH * 0.24, m.z + m.leanZ),
    ]
    const stalkGeo = buildClayTube({
      points: stalkPts,
      startRadius: m.stalkBotR,
      endRadius: m.stalkTopR,
      tubularSegments: clamp(Math.round(12 * sub), 8, 16),
      radialSegments: stalkRSeg,
      roundedCaps: true,
      startColor: '#dcd5cc',
      endColor: '#ffffff',
      shadeColor: '#a89f96',
      aoStrength: clamp01(aoStrength * 0.62),
    })

    // Gently flatten bottom foot of stalk so each mushroom sits flush on y = 0 with solid weight!
    const sPos = stalkGeo.getAttribute('position') as BufferAttribute
    const sCol = stalkGeo.getAttribute('color') as BufferAttribute
    const footCut = 0.0
    for (let v = 0; v < sPos.count; v++) {
      let y = sPos.getY(v)
      if (y < footCut) {
        y = footCut + (y - footCut) * 0.12
        sPos.setY(v, y)
      }
      // Soft overhang shadow right under the mushroom cap + gentle floor contact AO
      const capShade = smoothstep(hVar * 0.62, hVar * 0.98, y) * 0.30 * aoStrength
      const floorShade = smoothstep(0.06, 0.0, y) * 0.22 * aoStrength
      const k = 1 - clamp01(capShade + floorShade)
      sCol.setXYZ(v, sCol.getX(v) * k, sCol.getY(v) * k, sCol.getZ(v) * k)
    }
    weldSeamlessNormals(stalkGeo)
    groundGeometryToY(stalkGeo, 0)
    stalkGeos.push(stalkGeo)

    // Smooth matte terracotta-orange domed cap seated cleanly over top of stalk
    const capGeo = buildClayMushroomCapGeo({
      radius: capR,
      height: capH,
      radialSegments: capRSeg,
      aoStrength,
      seed: spec.seed * 19 + i * 37,
    })
    capGeo.rotateX(m.tiltX)
    capGeo.rotateZ(m.tiltZ)
    capGeo.translate(m.x + m.leanX, hVar - capH * 0.06, m.z + m.leanZ)
    capGeos.push(capGeo)
  }

  const mergedStalks = mergeClayGeometries(stalkGeos)
  for (const g of stalkGeos) g.dispose()
  const mergedCaps = mergeClayGeometries(capGeos)
  for (const g of capGeos) g.dispose()

  const group = new Group()
  group.name = 'ClayMushrooms'
  group.add(makeClayMesh(mergedStalks, mats.mushroomStalk, 'ClayMushroomStalks'))
  group.add(makeClayMesh(mergedCaps, mats.mushroomCap, 'ClayMushroomCaps'))
  return finalizeStandaloneGroup(group, spec, owned ? mats : null, mats)
}

// ============================================================================
// 16. Diorama Accent Helpers (Upright Sprig & Center Grass-Moss Clump)
// ============================================================================

/**
 * Builds a standalone upright curved 3D opposite-leaf sprig (`羽状小嫩枝`)
 * matching the two upright leafy sprigs in the bottom diorama of `media_1796120782420_ff5c8076.jpg`.
 */
export function buildClayUprightSprigUnit(spec: ClayAssetSpec, mats: ClayMaterialSet): Group {
  const sub = subdivScale(spec.material.subdivision)
  const rand = mulberry32(spec.seed * 4813 + 77)
  const aoStrength = clamp01(spec.material.aoStrength)
  const leafThick = clamp(spec.foliage.leafThickness, 0.35, 1.0)
  const lSeg = clamp(Math.round(8 * sub), 6, 12)
  const rSeg = clamp(Math.round(7 * sub), 6, 10)

  const parts: BufferGeometry[] = []

  const buildSingleSprig = (
    ox: number,
    oz: number,
    height: number,
    leanX: number,
    leanZ: number,
    pairs: number,
    yaw: number,
  ) => {
    const pts: Vector3[] = [
      new Vector3(ox, 0.008, oz),
      new Vector3(ox + leanX * 0.35, height * 0.35, oz + leanZ * 0.35),
      new Vector3(ox + leanX * 0.78, height * 0.72, oz + leanZ * 0.78),
      new Vector3(ox + leanX, height, oz + leanZ),
    ]
    const r0 = 0.022
    const r1 = 0.011
    parts.push(
      buildClayTube({
        points: pts,
        startRadius: r0,
        endRadius: r1,
        tubularSegments: clamp(Math.round(12 * sub), 8, 16),
        radialSegments: clamp(Math.round(8 * sub), 6, 12),
        roundedCaps: true,
        startColor: spec.colors.deep,
        endColor: spec.colors.secondary,
        shadeColor: spec.colors.deep,
        aoStrength: clamp01(aoStrength * 0.76),
      }),
    )

    const pNow = new Vector3()
    const pPrev = new Vector3()
    const pNext = new Vector3()
    const latVec = new Vector3(Math.cos(yaw), 0, -Math.sin(yaw))

    for (let k = 0; k < pairs; k++) {
      const frac = k / Math.max(1, pairs - 1)
      const t = lerp(0.22, 0.84, frac)
      evalCatmullRom(pts, t, pNow)
      evalCatmullRom(pts, Math.max(0, t - 0.02), pPrev)
      evalCatmullRom(pts, Math.min(1, t + 0.02), pNext)

      const stemTan = pNext.clone().sub(pPrev).normalize()
      const side = latVec.clone().addScaledVector(stemTan, -latVec.dot(stemTan)).normalize()
      const sizeScale = lerp(1.06, 0.74, frac) * (height / 0.72)

      for (const sgn of [-1, 1] as const) {
        const lGeo = buildInflated3DLeaf({
          length: 0.165 * sizeScale,
          width: 0.088 * sizeScale,
          thickness: clamp(0.46 + leafThick * 0.44, 0.48, 0.90),
          shape: 'teardrop',
          arch: 0.22,
          midribStrength: 0.26,
          lengthSegments: lSeg,
          radialSegments: rSeg,
          baseColor: spec.colors.secondary,
          midColor: spec.colors.secondary,
          tipColor: spec.colors.primary,
          aoStrength: clamp01(aoStrength * 0.68),
        })
        const growDir = stemTan.clone().multiplyScalar(0.58).addScaledVector(side, sgn * 0.80).normalize()
        const archHint = new Vector3(0, -1, 0).addScaledVector(side, sgn * 0.3).normalize()
        const attach = pNow.clone().addScaledVector(growDir, -lerp(r0, r1, t) * 0.2)
        lGeo.applyMatrix4(buildLeafTransformMatrix(attach, growDir, archHint))
        parts.push(lGeo)
      }
    }

    // Plump terminal leaf
    evalCatmullRom(pts, 0.985, pNow)
    evalCatmullRom(pts, 0.92, pPrev)
    const tipTan = pNow.clone().sub(pPrev).normalize()
    const tipScale = height / 0.72
    const tipGeo = buildInflated3DLeaf({
      length: 0.14 * tipScale,
      width: 0.078 * tipScale,
      thickness: 0.66,
      shape: 'teardrop',
      arch: 0.18,
      midribStrength: 0.22,
      lengthSegments: lSeg,
      radialSegments: rSeg,
      baseColor: spec.colors.secondary,
      midColor: spec.colors.primary,
      tipColor: adjustHexTone(spec.colors.primary, 1.06, 0.015),
      aoStrength: clamp01(aoStrength * 0.55),
    })
    tipGeo.applyMatrix4(
      buildLeafTransformMatrix(pNow.clone().addScaledVector(tipTan, -r1 * 0.5), tipTan, new Vector3(0, -1, 0.3)),
    )
    parts.push(tipGeo)
  }

  // Primary tall upright sprig + cute low companion shoot right beside it (exact match to bottom diorama!)
  const mainYaw = 0.22 + (rand() - 0.5) * 0.28
  buildSingleSprig(0, 0, 0.72, -0.06, 0.02, 4, mainYaw)
  buildSingleSprig(0.11, 0.06, 0.38, 0.08, 0.04, 3, mainYaw + 0.55)

  const merged = mergeClayGeometries(parts)
  for (const g of parts) g.dispose()
  groundGeometryToY(merged, 0)

  const group = new Group()
  group.name = 'ClayUprightSprig'
  group.add(makeClayMesh(merged, mats.foliage, 'ClayDioramaSprig'))
  return group
}

// ============================================================================
// 17. Cross-Cutting Surface Ornaments (3D Flowers & Berries) & Base Decor
// ============================================================================

/**
 * Deterministically scatters sculpted 3D clay flowers (`decorations.canopyFlowers`)
 * and/or plump 3D clay berries/fruits (`decorations.canopyBerries`) flush onto
 * outward-facing surface vertices of ANY foliage mesh with minimum blue-noise spacing.
 */
export function buildClaySurfaceOrnaments(
  surfaceGeo: BufferGeometry,
  spec: ClayAssetSpec,
  mats: ClayMaterialSet,
  seedOffset = 19,
): Mesh[] {
  const dec = spec.decorations
  if (!dec) return []
  const flowerDens = clamp01(dec.canopyFlowers)
  const berryDens = clamp01(dec.canopyBerries)
  if (flowerDens <= 0.01 && berryDens <= 0.01) return []

  const pos = surfaceGeo.getAttribute('position') as BufferAttribute | undefined
  const norm = surfaceGeo.getAttribute('normal') as BufferAttribute | undefined
  if (!pos || !norm || pos.count < 12) return []

  if (!surfaceGeo.boundingBox) surfaceGeo.computeBoundingBox()
  const bb = surfaceGeo.boundingBox!
  const spanX = bb.max.x - bb.min.x
  const spanY = bb.max.y - bb.min.y
  const spanZ = bb.max.z - bb.min.z
  const canopyScale = clamp((spanX + spanY + spanZ) / 3, 0.45, 3.0)
  const minYAccept = bb.min.y + spanY * 0.16

  const rand = mulberry32(spec.seed * 7919 + seedOffset * 131 + 17)
  const sub = subdivScale(spec.material.subdivision)

  // Collect well-exposed upper & side-facing candidate vertices
  const candidates: number[] = []
  for (let i = 0; i < pos.count; i++) {
    const py = pos.getY(i)
    const ny = norm.getY(i)
    if (py >= minYAccept && ny >= -0.05) {
      candidates.push(i)
    }
  }
  if (candidates.length === 0) return []

  // Deterministic Fisher-Yates shuffle on index copy
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    const tmp = candidates[i]
    candidates[i] = candidates[j]
    candidates[j] = tmp
  }

  const placed: Vector3[] = []
  const meshes: Mesh[] = []
  const qAlign = new Quaternion()
  const vPos = new Vector3()
  const vNorm = new Vector3()
  const mXf = new Matrix4()
  const sOne = new Vector3(1, 1, 1)

  const pickPoints = (targetCount: number, minDist: number): Array<{ p: Vector3; n: Vector3 }> => {
    const out: Array<{ p: Vector3; n: Vector3 }> = []
    const minDistSq = minDist * minDist
    for (let k = 0; k < candidates.length && out.length < targetCount; k++) {
      const idx = candidates[k]
      const px = pos.getX(idx)
      const py = pos.getY(idx)
      const pz = pos.getZ(idx)
      let ok = true
      for (let j = 0; j < placed.length; j++) {
        const dx = px - placed[j].x
        const dy = py - placed[j].y
        const dz = pz - placed[j].z
        if (dx * dx + dy * dy + dz * dz < minDistSq) {
          ok = false
          break
        }
      }
      if (!ok) continue
      const p = new Vector3(px, py, pz)
      const n = new Vector3(norm.getX(idx), norm.getY(idx), norm.getZ(idx)).normalize()
      placed.push(p)
      out.push({ p, n })
    }
    return out
  }

  // 1. Sculpted 3D Clay Blossoms on canopy surface
  if (flowerDens > 0.01) {
    const flowerCount = clamp(Math.round(lerp(4, 34, flowerDens) * clamp(canopyScale * 0.72, 0.6, 1.45)), 3, 44)
    const flowerR = clamp(0.068 * canopyScale * 0.62 * clamp(spec.flowers.size, 0.5, 1.6), 0.042, 0.145)
    const petalCount = clamp(Math.round(spec.flowers.petalCount), 4, 7)
    const picks = pickPoints(flowerCount, flowerR * 2.25)

    const petalShade = adjustHexTone(spec.colors.flowerPetal, 0.80)
    const coreShade = adjustHexTone(spec.colors.flowerCore, 0.72)
    const fGeos: BufferGeometry[] = []

    for (let i = 0; i < picks.length; i++) {
      const { p, n } = picks[i]
      const r = flowerR * lerp(0.84, 1.16, rand())
      const fGeo = buildSculptedClayDaisy({
        radius: r,
        petalCount,
        petalColor: spec.colors.flowerPetal,
        petalShadeColor: petalShade,
        coreColor: spec.colors.flowerCore,
        coreShadeColor: coreShade,
        seed: spec.seed * 13 + i * 37 + seedOffset,
        sub: sub * 0.85,
      })
      qAlign.setFromUnitVectors(UP, n)
      const qSpin = new Quaternion().setFromAxisAngle(n, rand() * Math.PI * 2)
      qAlign.premultiply(qSpin)
      vPos.copy(p).addScaledVector(n, -r * 0.06)
      mXf.compose(vPos, qAlign, sOne)
      fGeo.applyMatrix4(mXf)
      fGeos.push(fGeo)
    }

    if (fGeos.length > 0) {
      const merged = mergeClayGeometries(fGeos)
      for (const g of fGeos) g.dispose()
      meshes.push(makeClayMesh(merged, mats.flower, 'ClayCanopyFlowers'))
    }
  }

  // 2. Plump 3D Clay Berries / Fruits nestled on canopy surface
  if (berryDens > 0.01) {
    const berryCount = clamp(Math.round(lerp(4, 30, berryDens) * clamp(canopyScale * 0.72, 0.6, 1.45)), 3, 40)
    const berryR = clamp(0.048 * canopyScale * 0.62 * clamp(dec.berrySize, 0.5, 1.8), 0.028, 0.13)
    const picks = pickPoints(berryCount, berryR * 2.55)
    const bWSeg = clamp(Math.round(12 * sub), 8, 16)
    const bHSeg = clamp(Math.round(9 * sub), 6, 12)
    const [topR, topG, topB] = hexToLinearRgb(adjustHexTone(spec.colors.berry, 1.14, 0.04))
    const [midR, midG, midB] = hexToLinearRgb(spec.colors.berry)
    const [shR, shG, shB] = hexToLinearRgb(adjustHexTone(spec.colors.berry, 0.56))
    const bGeos: BufferGeometry[] = []

    for (let i = 0; i < picks.length; i++) {
      const { p, n } = picks[i]
      const r = berryR * lerp(0.84, 1.16, rand())
      const bGeo = buildClayPuff({
        radius: r,
        scale: [1.0, lerp(0.92, 1.06, rand()), 1.0],
        widthSegments: bWSeg,
        heightSegments: bHSeg,
        seed: spec.seed * 29 + i * 53 + seedOffset,
        warpAmplitude: 0.02,
        colorHex: spec.colors.berry,
      })
      const bNorm = bGeo.getAttribute('normal') as BufferAttribute
      const bCol = bGeo.getAttribute('color') as BufferAttribute
      for (let v = 0; v < bNorm.count; v++) {
        const up = clamp01(bNorm.getY(v) * 0.5 + 0.5)
        if (up >= 0.5) {
          const t = (up - 0.5) * 2
          bCol.setXYZ(v, lerp(midR, topR, t), lerp(midG, topG, t), lerp(midB, topB, t))
        } else {
          const t = up * 2
          bCol.setXYZ(v, lerp(shR, midR, t), lerp(shG, midG, t), lerp(shB, midB, t))
        }
      }
      vNorm.copy(n)
      vPos.copy(p).addScaledVector(vNorm, r * 0.42)
      bGeo.translate(vPos.x, vPos.y, vPos.z)
      bGeos.push(bGeo)
    }

    if (bGeos.length > 0) {
      const merged = mergeClayGeometries(bGeos)
      for (const g of bGeos) g.dispose()
      meshes.push(makeClayMesh(merged, mats.berry, 'ClayCanopyBerries'))
    }
  }

  return meshes
}

/**
 * Appends optional grounded base ecosystem props (pebbles, miniature mushrooms, and
 * plump 3D clay grass tufts) around the root ring of ANY tree, shrub, or prop at y = 0.
 */
export function appendClayBaseDecorations(
  group: Group,
  spec: ClayAssetSpec,
  mats: ClayMaterialSet,
  footRadius: number,
  seedOffset = 53,
): void {
  const dec = spec.decorations
  if (!dec) return
  const pebN = clamp(Math.round(dec.basePebbles), 0, 6)
  const mushN = clamp(Math.round(dec.baseMushrooms), 0, 4)
  const grassN = clamp(Math.round(dec.baseGrass), 0, 12)
  if (pebN === 0 && mushN === 0 && grassN === 0) return

  const sub = subdivScale(spec.material.subdivision)
  const rand = mulberry32(spec.seed * 6827 + seedOffset * 97 + 11)
  const aoStrength = clamp01(spec.material.aoStrength)
  const ringR = clamp(footRadius, 0.22, 1.25)

  // 1. Grounded clay pebbles around root ring
  if (pebN > 0) {
    const pGeos: BufferGeometry[] = []
    const wSeg = clamp(Math.round(14 * sub), 10, 20)
    const hSeg = clamp(Math.round(10 * sub), 7, 14)
    const [topR, topG, topB] = hexToLinearRgb(adjustHexTone(spec.colors.stone, 1.12, 0.03))
    const [midR, midG, midB] = hexToLinearRgb(spec.colors.stone)
    const [shR, shG, shB] = hexToLinearRgb(adjustHexTone(spec.colors.stone, 0.62))

    for (let i = 0; i < pebN; i++) {
      const ang = (i / pebN) * Math.PI * 2 + 0.45 + (rand() - 0.5) * 0.42
      const dist = ringR * lerp(0.95, 1.38, rand())
      const r = lerp(0.065, 0.135, rand()) * clamp(ringR * 1.4, 0.7, 1.35)
      const geo = buildClayPuff({
        radius: r,
        scale: [lerp(1.0, 1.25, rand()), lerp(0.55, 0.78, rand()), lerp(0.88, 1.12, rand())],
        widthSegments: wSeg,
        heightSegments: hSeg,
        seed: spec.seed * 17 + i * 43 + seedOffset,
        warpAmplitude: 0.045,
        flattenBottom: 0.52,
        colorHex: spec.colors.stone,
      })
      geo.rotateY(rand() * Math.PI * 2)
      groundGeometryToY(geo, 0)
      const gNorm = geo.getAttribute('normal') as BufferAttribute
      const gPos = geo.getAttribute('position') as BufferAttribute
      const gCol = geo.getAttribute('color') as BufferAttribute
      for (let v = 0; v < gPos.count; v++) {
        const up = clamp01(gNorm.getY(v) * 0.5 + 0.5)
        const fAo = smoothstep(r * 0.55, 0, gPos.getY(v)) * 0.28 * aoStrength
        const k = 1 - fAo
        if (up >= 0.5) {
          const t = (up - 0.5) * 2
          gCol.setXYZ(v, lerp(midR, topR, t) * k, lerp(midG, topG, t) * k, lerp(midB, topB, t) * k)
        } else {
          const t = up * 2
          gCol.setXYZ(v, lerp(shR, midR, t) * k, lerp(shG, midG, t) * k, lerp(shB, midB, t) * k)
        }
      }
      geo.translate(Math.cos(ang) * dist, 0, Math.sin(ang) * dist)
      pGeos.push(geo)
    }

    const merged = mergeClayGeometries(pGeos)
    for (const g of pGeos) g.dispose()
    group.add(makeClayMesh(merged, mats.stone, 'ClayBasePebbles'))
  }

  // 2. Miniature clay toadstools nestled by roots
  if (mushN > 0) {
    const stalkGeos: BufferGeometry[] = []
    const capGeos: BufferGeometry[] = []
    const capRSeg = clamp(Math.round(18 * sub), 12, 26)
    const stalkRSeg = clamp(Math.round(12 * sub), 8, 16)
    const clusterAng = 1.15 + (rand() - 0.5) * 0.5

    for (let i = 0; i < mushN; i++) {
      const ang = clusterAng + (i - (mushN - 1) * 0.5) * 0.42 + (i >= 2 ? Math.PI * 0.9 : 0)
      const dist = ringR * lerp(0.88, 1.24, rand())
      const mx = Math.cos(ang) * dist
      const mz = Math.sin(ang) * dist
      const s = lerp(0.45, 0.74, rand()) * clamp(ringR * 1.25, 0.72, 1.15)
      const stalkH = 0.24 * s
      const capR = 0.16 * s
      const capH = 0.125 * s
      const lx = Math.cos(ang) * 0.025 * s
      const lz = Math.sin(ang) * 0.025 * s

      const stalkGeo = buildClayTube({
        points: [
          new Vector3(mx, 0.015 * s, mz),
          new Vector3(mx + lx * 0.5, stalkH * 0.5, mz + lz * 0.5),
          new Vector3(mx + lx, stalkH + capH * 0.22, mz + lz),
        ],
        startRadius: 0.068 * s,
        endRadius: 0.048 * s,
        tubularSegments: 8,
        radialSegments: stalkRSeg,
        roundedCaps: true,
        startColor: '#dcd5cc',
        endColor: '#ffffff',
        shadeColor: '#a89f96',
        aoStrength: aoStrength * 0.58,
      })
      groundGeometryToY(stalkGeo, 0)
      stalkGeos.push(stalkGeo)

      const capGeo = buildClayMushroomCapGeo({
        radius: capR,
        height: capH,
        radialSegments: capRSeg,
        aoStrength,
        seed: spec.seed * 31 + i * 29 + seedOffset,
      })
      capGeo.rotateZ((rand() - 0.5) * 0.24)
      capGeo.rotateX((rand() - 0.5) * 0.22)
      capGeo.translate(mx + lx, stalkH - capH * 0.05, mz + lz)
      capGeos.push(capGeo)
    }

    const mStalks = mergeClayGeometries(stalkGeos)
    for (const g of stalkGeos) g.dispose()
    const mCaps = mergeClayGeometries(capGeos)
    for (const g of capGeos) g.dispose()
    group.add(makeClayMesh(mStalks, mats.mushroomStalk, 'ClayBaseMushroomStalks'))
    group.add(makeClayMesh(mCaps, mats.mushroomCap, 'ClayBaseMushroomCaps'))
  }

  // 3. Plump 3D clay grass tufts ringing the root collar (always lush meadow green even on pink/autumn trees!)
  if (grassN > 0) {
    const gGeos: BufferGeometry[] = []
    const lSeg = clamp(Math.round(8 * sub), 6, 12)
    const rSeg = clamp(Math.round(7 * sub), 6, 10)
    const leafThick = clamp(spec.foliage.leafThickness, 0.35, 0.95)
    const [pr, pg, pb] = hexToSrgbRgb01(spec.colors.primary)
    const isGreenish = pg > pr * 1.05 && pg > pb * 1.05
    const gTop = isGreenish ? spec.colors.primary : '#8cc43e'
    const gMid = isGreenish ? spec.colors.secondary : '#559428'
    const gDeep = isGreenish ? spec.colors.deep : '#2a571a'

    for (let i = 0; i < grassN; i++) {
      const ang = (i / grassN) * Math.PI * 2 + (rand() - 0.5) * 0.38
      const dist = ringR * lerp(0.84, 1.32, rand())
      const dx = Math.cos(ang)
      const dz = Math.sin(ang)
      const len = lerp(0.18, 0.34, rand()) * clamp(ringR * 1.3, 0.75, 1.25)
      const wid = len * lerp(0.24, 0.34, rand())
      const bGeo = buildInflated3DLeaf({
        length: len,
        width: wid,
        thickness: clamp(0.42 + leafThick * 0.42, 0.44, 0.88),
        shape: 'blade',
        arch: lerp(0.32, 0.62, rand()),
        twist: (rand() - 0.5) * 0.25,
        midribStrength: 0.22,
        lengthSegments: lSeg,
        radialSegments: rSeg,
        baseColor: gDeep,
        midColor: gMid,
        tipColor: gTop,
        aoStrength: aoStrength * 0.85,
      })
      const tilt = lerp(0.16, 0.52, rand())
      const rootPos = new Vector3(dx * dist, 0, dz * dist)
      const growDir = new Vector3(dx * Math.sin(tilt), Math.cos(tilt), dz * Math.sin(tilt)).normalize()
      const archHint = new Vector3(dx, -0.35, dz).normalize()
      bGeo.applyMatrix4(buildLeafTransformMatrix(rootPos, growDir, archHint))
      gGeos.push(bGeo)
    }

    const merged = mergeClayGeometries(gGeos)
    for (const g of gGeos) g.dispose()
    group.add(makeClayMesh(merged, mats.foliage, 'ClayBaseGrass'))
  }
}

