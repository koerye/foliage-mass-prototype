import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
} from 'three'
import {
  buildBranchCollarTube,
  buildFlutedRootTrunk,
  buildSmoothUnionClayHull,
  clamp,
  clamp01,
  ensureClayGeometryAttributes,
  evalThreeStopClayColor,
  groundObjectToZero,
  lerp,
  mergeClayGeometries,
  mulberry32,
  noise3,
  smoothstep,
  weldSeamlessNormals,
  type SmoothUnionLobe,
} from './geometry-kit'
import {
  appendClayBaseDecorations,
  buildClaySurfaceOrnaments,
} from './floor-props'
import {
  createClayMaterialSet,
  resolveClayBarkMaterial,
  type ClayMaterialSet,
} from './materials'
import { type ClayAssetSpec, type ClaySubdivision } from './spec'
import {
  applyBroadleafEdits,
  generateBroadleafSkeleton,
  generateConiferSkeleton,
  type BroadleafSkeleton,
  type ConiferSkeleton,
  type ConiferWhorl,
  type CrownPadAnchor,
} from './tree-skeleton'

// ============================================================================
// Internal Subdivision & Geometry Hygiene Helpers
// ============================================================================

function subdivScale(sub: ClaySubdivision): number {
  if (sub === 'low') return 0.78
  if (sub === 'high') return 1.32
  return 1.0
}

/**
 * Applies uniform asset scale directly to geometry vertices (keeping unit mesh transforms
 * clean for glTF/GLB & Blender) and translates all meshes so exact world minY === 0.
 */
export interface EditableClayBranchSnapshot {
  id: string
  level: 1 | 2
  parentId: string
  attachT: number
  start: [number, number, number]
  tip: [number, number, number]
  points: [number, number, number][]
  startRadius: number
  endRadius: number
  length: number
  edited: boolean
}

export interface EditableClayLobeSnapshot {
  id: string
  hullGroupId: string
  branchId: string
  center: [number, number, number]
  radii: [number, number, number]
  flattenBottom: number
  edited: boolean
  isNew: boolean
}

export interface EditableClayStructure {
  branches: EditableClayBranchSnapshot[]
  lobes: EditableClayLobeSnapshot[]
}

function finalizeTreeGroup(group: Group, scale: number): Group {
  const s = clamp(Number.isFinite(scale) ? scale : 1, 0.25, 3.0)
  let minY = Infinity

  group.traverse(obj => {
    if (obj instanceof Mesh) {
      const geo = obj.geometry as BufferGeometry
      if (Math.abs(s - 1) > 1e-6) {
        geo.scale(s, s, s)
      }
      ensureClayGeometryAttributes(geo)
      geo.computeBoundingBox()
      if (geo.boundingBox && Number.isFinite(geo.boundingBox.min.y)) {
        if (geo.boundingBox.min.y < minY) minY = geo.boundingBox.min.y
      }
    }
  })

  const dy = Number.isFinite(minY) && Math.abs(minY) > 1e-7 ? -minY : 0
  if (Math.abs(dy) > 1e-7) {
    group.traverse(obj => {
      if (obj instanceof Mesh) {
        const geo = obj.geometry as BufferGeometry
        geo.translate(0, dy, 0)
        geo.computeBoundingBox()
        geo.computeBoundingSphere()
      }
    })
  }

  // Keep editable skeleton & SDF lobe snapshots synchronized in exact world coordinates
  const editable = group.userData.clayEditable as EditableClayStructure | undefined
  if (editable) {
    const xfPt = (p: [number, number, number]): [number, number, number] => [
      p[0] * s,
      p[1] * s + dy,
      p[2] * s,
    ]
    for (const br of editable.branches) {
      br.start = xfPt(br.start)
      br.tip = xfPt(br.tip)
      br.points = br.points.map(xfPt)
      br.startRadius *= s
      br.endRadius *= s
      br.length *= s
    }
    for (const lobe of editable.lobes) {
      lobe.center = xfPt(lobe.center)
      lobe.radii = [lobe.radii[0] * s, lobe.radii[1] * s, lobe.radii[2] * s]
    }
  }

  groundObjectToZero(group)
  return group
}

// ============================================================================
// Benchmark 1: buildClayPine (V3 Tripo-Calibrated Steep-Draped Fluted Clay Pine)
// ============================================================================

interface PineTierOrganic {
  h1Amp: number
  h1Phase: number
  h2Amp: number
  h2Phase: number
}

/**
 * Evaluates the plush, softly rounded spruce U-finger scallop wave in [0, 1]:
 * Cleanly indented radial valleys (`0`) rising into broad rounded drooping clay U-fingers (`1`).
 */
function evalSteepPineScallop(
  theta: number,
  whorl: ConiferWhorl,
  org: PineTierOrganic,
): { scallop: number; organicMul: number } {
  const n = whorl.boughs.length
  const halfArg = 0.5 * n * (theta - whorl.phase)
  const cosH = Math.cos(halfArg)
  const eps = 0.058
  const sqrtEps = Math.sqrt(eps)
  const raw = Math.sqrt(eps + (1 - eps) * cosH * cosH)
  // Exponent < 1 broadens each peak into a plush softly-rounded U-finger (zero sharp diamonds!)
  const scallop = Math.pow(clamp01((raw - sqrtEps) / (1 - sqrtEps)), 0.56)

  const organicMul =
    1.0 +
    org.h1Amp * Math.cos(theta + org.h1Phase) +
    org.h2Amp * Math.sin(theta * 2 + org.h2Phase)

  return { scallop, organicMul }
}

function evalSteepPineRimAt(
  theta: number,
  whorl: ConiferWhorl,
  org: PineTierOrganic,
): { outerR: number; rimY: number; bottomY: number; thick: number; scallop: number } {
  const { scallop, organicMul } = evalSteepPineScallop(theta, whorl, org)
  const outerR = lerp(whorl.valleyRadius, whorl.radius, scallop) * organicMul
  const thick = lerp(whorl.rimThickPeak * 0.50, whorl.rimThickPeak, scallop)
  const droop = whorl.droopDrop * scallop * organicMul
  const rimY = whorl.y - droop
  const bottomY = rimY - thick * 0.85
  return { outerR, rimY, bottomY, thick, scallop }
}

/**
 * Builds ONE continuous, watertight, steeply draped (~44°) fluted scalloped conical skirt shell
 * with elongated radially-grooved drooping finger-tips and intentional sculpted low-poly clay rhythm!
 * The apex tier flows seamlessly straight into a crisp slender conifer point (ZERO separate nubs!).
 */
function buildSteepConiferSkirtTier(
  whorl: ConiferWhorl,
  skel: ConiferSkeleton,
  orgs: readonly PineTierOrganic[],
  spec: ClayAssetSpec,
  subMul: number,
): BufferGeometry {
  const lobes = whorl.boughs.length
  // 6 segments per lobe (med) places 3 smooth rounded points across EVERY U-finger tip
  // + exact valley vertices -> plush rounded clay fingers in Top & Front views (~4,200 tris total)!
  const perLobe = subMul < 0.85 ? 4 : subMul > 1.15 ? 8 : 6
  const rSeg = clamp(lobes * perLobe, 20, 72)

  const upperSteps = subMul < 0.85 ? 2 : subMul > 1.15 ? 5 : 4
  const rimSteps = subMul < 0.85 ? 2 : subMul > 1.15 ? 3 : 2
  const underSteps = 1

  // Rings: top pole -> upper steeply-draped fluted cone -> closed rounded clay rim -> underside -> bottom pole
  const totalRings = 1 + upperSteps + rimSteps + underSteps + 1
  const cols = rSeg + 1
  const vertCount = totalRings * cols

  const positions = new Float32Array(vertCount * 3)
  const uvs = new Float32Array(vertCount * 2)
  const fluteMasks = new Float32Array(vertCount)
  const scallopVals = new Float32Array(vertCount)
  const underMasks = new Float32Array(vertCount)

  const org = orgs[whorl.index]
  const trunkT = clamp01(whorl.y / Math.max(0.2, skel.trunkHeight))
  const hub = skel.sampleTrunkCenter(trunkT)
  const trunkInnerR = skel.sampleTrunkRadius(trunkT) * 0.72

  const tierH = Math.max(0.20, whorl.yCollar - whorl.y)
  // Crisp slender spruce apex tip (NOT a fat dome!)
  const apexTipR = whorl.isApex ? Math.min(whorl.radius * 0.085, tierH * 0.045) : 0
  const yUnderCenter = whorl.y - whorl.droopDrop * 0.12 + whorl.rimThickPeak * 0.35

  for (let ix = 0; ix < cols; ix++) {
    const u = ix / rSeg
    // Align angular samples cleanly to whorl.phase so peaks & valleys stay crisp and symmetric
    const theta = ix === rSeg ? whorl.phase : whorl.phase + u * Math.PI * 2
    const cosT = Math.cos(theta)
    const sinT = Math.sin(theta)

    const { outerR, rimY, thick, scallop } = evalSteepPineRimAt(theta, whorl, org)

    const rxLip = Math.min(thick * 1.05, outerR * 0.28)
    const ryLip = thick * 0.86
    const lipCenterR = Math.max(trunkInnerR * 0.65, outerR - rxLip)
    const lipCenterY = rimY

    const topAnchorR = whorl.isApex ? apexTipR : whorl.collarRadius
    const topAnchorY = whorl.isApex ? whorl.yCollar - apexTipR * 0.6 : whorl.yCollar - 0.01
    const slopeDr = Math.max(0.02, lipCenterR - topAnchorR)
    const slopeDy = Math.max(0.05, topAnchorY - lipCenterY)
    const coneAlpha = clamp(Math.atan2(slopeDr, slopeDy), 0.24, 0.92)

    const shoulderR = lipCenterR + rxLip * Math.cos(coneAlpha)
    const shoulderY = lipCenterY + ryLip * Math.sin(coneAlpha)

    const underEndAngle = -Math.PI * 0.78
    const underStartR = Math.max(trunkInnerR * 0.50, lipCenterR + rxLip * Math.cos(underEndAngle))
    const underStartY = lipCenterY + ryLip * Math.sin(underEndAngle)

    const write = (row: number, r: number, y: number, vCoord: number, fMask: number, uMask: number) => {
      const idx = row * cols + ix
      positions[idx * 3] = hub.x + cosT * r
      positions[idx * 3 + 1] = y
      positions[idx * 3 + 2] = hub.z + sinT * r
      uvs[idx * 2] = u * 2.5
      uvs[idx * 2 + 1] = vCoord
      fluteMasks[idx] = fMask
      scallopVals[idx] = scallop
      underMasks[idx] = uMask
    }

    let row = 0
    // 1. Top center pole (crisp evergreen peak on apex tier, closed cap inside upper tier otherwise)
    write(row++, 0, whorl.yCollar, 0, 0, 0)

    // 2. Concave outward-flaring stepped evergreen skirt sweeping gracefully into plush U-tips!
    for (let s = 1; s <= upperSteps; s++) {
      const f = s / upperSteps
      if (whorl.isApex) {
        if (s === 1) {
          // Crisp slender rounded conifer point transitioning straight into concave flare cone!
          write(row++, apexTipR * 1.12, whorl.yCollar - tierH * 0.14, f * 0.60, 0.05, 0)
        } else {
          const uf = (s - 1) / Math.max(1, upperSteps - 1)
          const fMask = smoothstep(0.0, 0.82, uf)
          const meanRim = lerp(whorl.valleyRadius, whorl.radius, 0.56)
          const targetR = lerp(meanRim, shoulderR, fMask)
          // Graceful concave bell flare sweeping outward toward drooping U-tips
          const r = lerp(apexTipR * 1.12, targetR, Math.pow(uf, 1.40))
          const y = lerp(whorl.yCollar - tierH * 0.14, shoulderY, Math.pow(uf, 0.90))
          write(row++, Math.max(0.004, r), y, f * 0.60, fMask, 0)
        }
      } else {
        const fMask = lerp(0.24, 1.0, smoothstep(0.0, 0.78, f))
        // Graceful concave outward skirt bell sweep (Tripo #2 stepped overhang silhouette!)
        const r = lerp(whorl.collarRadius, shoulderR, Math.pow(f, 1.44))
        const y = lerp(whorl.yCollar - 0.01, shoulderY, Math.pow(f, 0.90))
        write(row++, Math.max(0.004, r), y, f * 0.60, fMask, 0)
      }
    }

    // 3. Thick watertight rolled clay rim curling cleanly around each drooping finger-tip
    for (let s = 1; s <= rimSteps; s++) {
      const f = s / rimSteps
      const phi = lerp(coneAlpha, underEndAngle, f)
      const r = Math.max(trunkInnerR * 0.45, lipCenterR + rxLip * Math.cos(phi))
      const y = lipCenterY + ryLip * Math.sin(phi)
      const uMask = smoothstep(-0.08, -Math.PI * 0.60, phi)
      write(row++, r, y, 0.60 + f * 0.22, 1.0, uMask)
    }

    // 4. Closed convex underside sweeping inward to the trunk core
    const innerR = Math.min(trunkInnerR * 0.65, underStartR * 0.52)
    write(row++, Math.max(0.008, innerR), lerp(underStartY, yUnderCenter, 0.72), 0.92, 0.35, 1.0)
    write(row++, 0, yUnderCenter + 0.01, 1.0, 0, 1.0)
  }

  const indices: number[] = []
  for (let iy = 0; iy < totalRings - 1; iy++) {
    const topPole = iy === 0
    const botPole = iy === totalRings - 2
    for (let ix = 0; ix < rSeg; ix++) {
      const a = iy * cols + ix
      const b = iy * cols + ix + 1
      const c = (iy + 1) * cols + ix
      const d = (iy + 1) * cols + ix + 1
      if (!topPole) indices.push(a, b, c)
      if (!botPole) indices.push(b, d, c)
    }
  }

  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(positions, 3))
  geo.setAttribute('uv', new BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  weldSeamlessNormals(geo)

  // Bake rich natural conifer green shading (Tripo #60 Pine palette: #527621 -> #4c6f21 -> #354a1c)
  // with crisp analytical scalloped tier overhang AO + radial needle-bundle groove darkening!
  const norm = geo.getAttribute('normal') as BufferAttribute
  const colors = new Float32Array(vertCount * 3)
  const aoStrength = clamp01(spec.material.aoStrength)
  const canopyMinY = skel.exposedTrunkHeight - 0.04
  const invSpanY = 1 / Math.max(0.4, skel.totalHeight - canopyMinY)
  const seedOff = (spec.seed % 991) * 0.29

  const upperWhorl =
    whorl.index + 1 < skel.whorls.length ? skel.whorls[whorl.index + 1] : null
  const upperOrg = upperWhorl ? orgs[whorl.index + 1] : null
  const tierGapY = upperWhorl ? Math.max(0.14, upperWhorl.y - whorl.y) : tierH

  const sunLen = Math.hypot(0.28, 0.90, 0.34)
  const sunX = 0.28 / sunLen
  const sunY = 0.90 / sunLen
  const sunZ = 0.34 / sunLen

  for (let i = 0; i < vertCount; i++) {
    const px = positions[i * 3]
    const py = positions[i * 3 + 1]
    const pz = positions[i * 3 + 2]
    const nx = norm.getX(i)
    const ny = norm.getY(i)
    const nz = norm.getZ(i)

    const hGlobal = clamp01((py - canopyMinY) * invSpanY)
    const upNorm = clamp01(ny * 0.5 + 0.5)
    const keyDot = clamp01((nx * sunX + ny * sunY + nz * sunZ) * 0.5 + 0.5)
    const sunNormal = 0.62 * upNorm + 0.38 * keyDot

    const heightBlend = lerp(hGlobal, whorl.u * 0.85 + 0.12, 0.22)
    const baseSun = smoothstep(0.04, 0.96, lerp(heightBlend, sunNormal, 0.44))

    // Exact analytical scalloped overhang AO from the outward-flared tier directly above!
    let overhangAo = 0
    if (upperWhorl && upperOrg && aoStrength > 1e-4) {
      const ang = Math.atan2(pz - hub.z, px - hub.x)
      const rad = Math.hypot(px - hub.x, pz - hub.z)
      const uRim = evalSteepPineRimAt(ang, upperWhorl, upperOrg)
      const dy = uRim.bottomY - py
      const inward = uRim.outerR - rad
      const vShadow = smoothstep(tierGapY * 0.86, -0.04, dy)
      const rShadow = smoothstep(-uRim.outerR * 0.18, uRim.outerR * 0.22, inward)
      const tucked = smoothstep(0.05, -0.08, dy) * 0.34
      overhangAo = clamp01(vShadow * rShadow * 0.96 + tucked * rShadow)
    }

    // Crisp radial needle-bundle valley groove darkening
    const valleyAo = Math.pow(1 - scallopVals[i], 1.75) * fluteMasks[i] * 0.56
    const underAo = clamp01(Math.max(underMasks[i] * 0.54, smoothstep(0.22, -0.78, ny) * 0.48))

    const unoccluded =
      (1 - overhangAo * 0.84) *
      (1 - valleyAo * 0.58) *
      (1 - underAo * 0.56)
    const shadow = clamp01((1 - unoccluded) * aoStrength)

    const toneVar = (noise3(px * 1.6 + seedOff, py * 1.6, pz * 1.6 - seedOff) - 0.5) * 0.04
    const rampT = clamp01(baseSun * (1 - shadow * 0.68) - shadow * 0.09 + toneVar)
    const [lr, lg, lb] = evalThreeStopClayColor(
      spec.colors.deep,
      spec.colors.secondary,
      spec.colors.primary,
      rampT,
    )

    const aoMul = 1 - shadow * 0.34
    colors[i * 3] = clamp01(lr * aoMul)
    colors[i * 3 + 1] = clamp01(lg * aoMul)
    colors[i * 3 + 2] = clamp01(lb * aoMul)
  }

  geo.setAttribute('color', new BufferAttribute(colors, 3))
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}

/**
 * Benchmark 1 · 层叠云瓣松树 (V3 Tripo-Calibrated Steep-Draped Fluted Clay Pine)
 * Slender `H/W ~ 1.80` spruce silhouette, slim 5.8% H trunk + 6–8 splayed pointed root toes,
 * 6 continuous steeply draped (`44°`) fluted scalloped conical skirt shells with 10 elongated
 * radially-grooved drooping finger-tips per tier flowing seamlessly into a crisp slender apex peak!
 */
export function buildClayPine(spec: ClayAssetSpec, materials?: ClayMaterialSet): Group {
  const crownMode = spec.style?.crownMode ?? 'auto'
  if (crownMode === 'fused' || crownMode === 'clustered' || crownMode === 'bare') {
    const skel = generateBroadleafSkeleton(spec, 'oak')
    return buildBroadleafTreeFromSkeleton(spec, skel, 'ClayPine', 'ClayPine', materials)
  }
  if (crownMode === 'cypress') {
    return buildClayCypress({ ...spec, style: { ...spec.style, crownMode: 'auto' } }, materials)
  }

  const mats = materials ?? createClayMaterialSet(spec)
  const rand = mulberry32(spec.seed * 6131 + 109)
  const subMul = subdivScale(spec.material.subdivision)
  const skel = generateConiferSkeleton(spec)
  const barkResolved = resolveClayBarkMaterial(mats, spec.style?.barkType ?? 'auto', false)

  // 1. Slim carved chestnut (or birch/smooth) trunk + 6–8 sharp-toed splayed buttress roots
  const rootCount = clamp(Math.round(spec.trunk.rootCount), 4, 8)
  const trunkBarkCol = barkResolved.isBirch ? '#faf7f0' : spec.colors.bark
  const trunkGrooveCol = barkResolved.isBirch ? '#cbc1b0' : spec.colors.barkGroove
  const trunkFluteDepth = barkResolved.isBirch
    ? Math.min(0.14, clamp01(spec.trunk.fluteDepth) * 0.42)
    : barkResolved.isSmooth
      ? clamp01(spec.trunk.fluteDepth) * 0.35
      : clamp01(spec.trunk.fluteDepth)

  const trunkRes = buildFlutedRootTrunk({
    height: skel.trunkHeight,
    bottomRadius: skel.trunkBaseRadius,
    topRadius: skel.trunkTopRadius,
    rootCount,
    rootSpread: clamp(spec.trunk.rootSpread, 0, 1.8),
    rootHeight: 0.26,
    rootRoundness: 0.76,
    fluteDepth: trunkFluteDepth,
    fluteCount: rootCount * 2,
    radialSegments: clamp(Math.round(20 * subMul), 16, 32),
    heightSegments: clamp(Math.round(8 * subMul), 6, 14),
    twist: 0.05,
    lean: skel.lean,
    midCurve: skel.midCurve,
    seed: spec.seed + 11,
    withTopCap: false,
    closeBottom: true,
    barkColor: trunkBarkCol,
    barkGrooveColor: trunkGrooveCol,
    aoStrength: spec.material.aoStrength * (barkResolved.isBirch ? 0.48 : 0.78),
    topAoStrength: barkResolved.isBirch ? 0.16 : 0.36,
  })
  if (barkResolved.isBirch) {
    const uv = trunkRes.barkGeometry.getAttribute('uv') as BufferAttribute | undefined
    if (uv) {
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.58, uv.getY(i) * 0.20)
      uv.needsUpdate = true
    }
  }

  // 2. Build all continuous steeply-draped fluted scalloped skirt tiers
  const orgs: PineTierOrganic[] = skel.whorls.map(() => ({
    h1Amp: lerp(0.012, 0.028, rand()),
    h1Phase: rand() * Math.PI * 2,
    h2Amp: lerp(0.008, 0.018, rand()),
    h2Phase: rand() * Math.PI * 2,
  }))

  const tierGeos: BufferGeometry[] = []
  for (const whorl of skel.whorls) {
    tierGeos.push(buildSteepConiferSkirtTier(whorl, skel, orgs, spec, subMul))
  }

  const mergedFoliageGeo = mergeClayGeometries(tierGeos)
  for (const g of tierGeos) g.dispose()

  const totalBoughs = skel.whorls.reduce((acc, w) => acc + w.boughs.length, 0)
  const group = new Group()
  group.name = 'ClayPine'
  group.userData.clayArchetype = spec.archetype
  group.userData.claySkeleton = {
    mode: 'conifer',
    whorlCount: skel.whorls.length,
    boughCount: totalBoughs,
  }

  const trunkMesh = new Mesh(trunkRes.barkGeometry, barkResolved.mat)
  trunkMesh.name = 'ClayPine_Trunk'
  trunkMesh.castShadow = true
  trunkMesh.receiveShadow = true

  const foliageMesh = new Mesh(mergedFoliageGeo, mats.foliage)
  foliageMesh.name = 'ClayPine_Canopy'
  foliageMesh.castShadow = true
  foliageMesh.receiveShadow = true

  group.add(trunkMesh, foliageMesh)

  for (const ornament of buildClaySurfaceOrnaments(mergedFoliageGeo, spec, mats, 17)) {
    group.add(ornament)
  }
  appendClayBaseDecorations(group, spec, mats, skel.trunkBaseRadius * (1.3 + spec.trunk.rootSpread * 0.7), 23)

  return finalizeTreeGroup(group, spec.scale)
}

// ============================================================================
// Shared Broadleaf Tree Builder (V3 Smooth-Union SDF Hulls + Carved Sinuous Bark)
// ============================================================================

function buildBroadleafTreeFromSkeleton(
  spec: ClayAssetSpec,
  rawSkel: BroadleafSkeleton,
  groupName: string,
  meshPrefix: string,
  materials?: ClayMaterialSet,
): Group {
  const crownMode = spec.style?.crownMode ?? 'auto'
  if (crownMode === 'conifer') {
    return buildClayPine({ ...spec, style: { ...spec.style, crownMode: 'auto' } }, materials)
  }
  if (crownMode === 'cypress') {
    return buildClayCypress({ ...spec, style: { ...spec.style, crownMode: 'auto' } }, materials)
  }

  const skel = applyBroadleafEdits(rawSkel, spec)
  const mats = materials ?? createClayMaterialSet(spec)
  const subMul = subdivScale(spec.material.subdivision)
  const rand = mulberry32(spec.seed * (skel.mode === 'spreading' ? 4093 : 3319) + 19)

  const isSpreading = skel.mode === 'spreading'
  const isLinden = skel.mode === 'linden'
  const isBirchMode = skel.mode === 'birch'
  const isAutumn = skel.mode === 'autumn'
  const barkResolved = resolveClayBarkMaterial(mats, spec.style?.barkType ?? 'auto', isBirchMode)
  const isBirch = barkResolved.isBirch
  const isMultiHull =
    crownMode === 'clustered'
      ? true
      : crownMode === 'fused'
        ? false
        : isSpreading || isBirchMode || isAutumn

  const rootCount = clamp(Math.round(spec.trunk.rootCount), 4, 8)
  const fusion = clamp(spec.canopy.fusionSmoothness, 0.02, 0.14)
  const undulation = clamp01(spec.canopy.dimpleStrength)

  // Birch uses Mat_Clay_BirchBark (luminous ivory + horizontal dark lenticels), so keep vertex colors
  // clean warm cream-white with soft stone AO (never double-darken with dark vertical groove paint!).
  const barkCol = isBirch ? '#faf7f0' : spec.colors.bark
  const barkGrooveCol = isBirch ? '#cbc1b0' : spec.colors.barkGroove
  const barkFluteDepth = isBirch
    ? Math.min(0.14, clamp01(spec.trunk.fluteDepth) * 0.42)
    : barkResolved.isSmooth
      ? clamp01(spec.trunk.fluteDepth) * 0.30
      : clamp01(spec.trunk.fluteDepth)
  const barkAoStrength = spec.material.aoStrength * (isBirch ? 0.44 : 0.78)

  // 1. Slim curved carved-bark trunk with smooth splayed buttress roots
  const trunkRes = buildFlutedRootTrunk({
    height: skel.trunkHeight,
    bottomRadius: skel.trunkBaseRadius,
    topRadius: skel.trunkTopRadius,
    rootCount,
    rootSpread: clamp(spec.trunk.rootSpread, 0, 1.8),
    rootHeight: isBirch ? 0.20 : isSpreading || isAutumn || isLinden ? 0.27 : 0.28,
    rootRoundness: isSpreading || isAutumn ? 0.84 : 0.82,
    fluteDepth: barkFluteDepth,
    fluteCount: rootCount * 2,
    radialSegments: clamp(Math.round(20 * subMul), 16, 30),
    heightSegments: clamp(Math.round((isSpreading || isBirch || isAutumn ? 10 : 8) * subMul), 6, 16),
    twist: (rand() - 0.5) * (isBirch ? 0.06 : 0.16),
    lean: skel.lean,
    midCurve: skel.midCurve,
    seed: spec.seed + 23,
    withTopCap: false,
    closeBottom: true,
    barkColor: barkCol,
    barkGrooveColor: barkGrooveCol,
    aoStrength: barkAoStrength,
    topAoStrength: isBirch ? 0.14 : isSpreading || isAutumn ? 0.26 : 0.34,
  })

  // Scale birch UVs so Mat_Clay_BirchBark's 12-row horizontal lenticel bands render at bold iconic scale!
  const scaleGeometryUvs = (geo: BufferGeometry, sx: number, sy: number) => {
    const uv = geo.getAttribute('uv') as BufferAttribute | undefined
    if (!uv) return
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * sx, uv.getY(i) * sy)
    }
    uv.needsUpdate = true
  }
  if (isBirch) {
    scaleGeometryUvs(trunkRes.barkGeometry, 0.58, 0.20)
  }

  // 2. Tight stout sculpted primary boughs + compact secondary Y-forks (low-poly clay rhythm!)
  const woodParts: BufferGeometry[] = [trunkRes.barkGeometry]
  const primTSeg = clamp(Math.round(6 * subMul), 6, 12)
  const primRSeg = clamp(Math.round(8 * subMul), 8, 12)
  const secTSeg = clamp(Math.round(6 * subMul), 6, 9)
  const secRSeg = clamp(Math.round(8 * subMul), 8, 10)

  let primaryCount = 0
  let secondaryCount = 0

  for (let i = 0; i < skel.branches.length; i++) {
    const br = skel.branches[i]
    const isPrimary = br.level === 1
    if (isPrimary) primaryCount++
    else secondaryCount++

    const branchGeo = buildBranchCollarTube({
      points: br.points,
      startRadius: br.startRadius,
      endRadius: br.endRadius,
      collarFlare: isPrimary ? (isBirch ? 0.22 : 0.30) : 0.20,
      collarLength: isPrimary ? 0.28 : 0.22,
      embedDepth: 0.16,
      fluteDepth: clamp01(barkFluteDepth * (isPrimary ? 0.45 : 0.24)),
      tubularSegments: isPrimary ? primTSeg : secTSeg,
      radialSegments: isPrimary ? primRSeg : secRSeg,
      // Single-step end caps keep low-poly sculpted wood crisp while staying watertight!
      roundedCaps: false,
      startColor: barkCol,
      endColor: barkCol,
      shadeColor: barkGrooveCol,
      aoStrength: clamp01(barkAoStrength * (isPrimary ? 0.78 : 0.68)),
      collarAo: isBirch ? 0.16 : isPrimary ? 0.28 : 0.22,
      tipAo: isBirch ? 0.22 : 0.36,
      seed: spec.seed * 17 + i * 29 + 7,
    })
    if (isBirch) {
      scaleGeometryUvs(branchGeo, 0.50, 0.30)
    }
    woodParts.push(branchGeo)
  }

  const mergedWoodGeo = mergeClayGeometries(woodParts)
  for (const w of woodParts) w.dispose()

  // 3. Group crown anchors by `hullGroupId` -> fuse each group into ONE continuous watertight
  //    `buildSmoothUnionClayHull` (Surface Nets + Taubin smooth + analytical SDF crevice AO)!
  const groupOrder: string[] = []
  const groupMap = new Map<string, CrownPadAnchor[]>()
  let globalCanopyMinY = Infinity
  let globalCanopyMaxY = -Infinity

  for (const anchor of skel.crownAnchors) {
    let list = groupMap.get(anchor.hullGroupId)
    if (!list) {
      list = []
      groupMap.set(anchor.hullGroupId, list)
      groupOrder.push(anchor.hullGroupId)
    }
    list.push(anchor)
    const ry = anchor.radius * anchor.flatness
    if (anchor.center.y - ry < globalCanopyMinY) globalCanopyMinY = anchor.center.y - ry
    if (anchor.center.y + ry > globalCanopyMaxY) globalCanopyMaxY = anchor.center.y + ry
  }

  const estTreeH = Math.max(1.8, globalCanopyMaxY)
  const hullGeos: BufferGeometry[] = []

  for (let gIdx = 0; gIdx < groupOrder.length; gIdx++) {
    const gId = groupOrder[gIdx]
    const anchors = groupMap.get(gId)!
    const isCrownGroup = anchors.some(a => a.tierRole === 'crown')

    const lobes: SmoothUnionLobe[] = anchors.map(a => ({
      center: a.center,
      radii: [a.radius, a.radius * a.flatness, a.radius * a.aspectZ],
      flattenBottom: a.flattenBottom,
    }))

    // Intentional sculpted clay resolution calibrated for silky velvety cheeks & crisp creases:
    // - Oak & Linden (1 hull): res=18 (med) -> ~2,150 tris canopy (~3,250 total tris!)
    // - Spreading & Autumn (5 hulls): res=11 side / res=15 grand crown (~5,150–5,380 total tris!)
    // - Birch (6 distinct puff hulls): res=10 side / res=13 crown (~4,200 total tris!)
    const baseRes = isBirch
      ? (isCrownGroup ? 13 : 10)
      : isSpreading || isAutumn
        ? (isCrownGroup ? 15 : 11)
        : 18
    const resolution = clamp(Math.round(baseRes * subMul), 10, 26)
    const avgLobeR = anchors.reduce((acc, a) => acc + a.radius, 0) / Math.max(1, anchors.length)
    // Balanced smooth-min fillet radius `k` yields velvety hand-sculpted valley creases (zero voxel pinches!)
    // while keeping full fusionSmoothness slider dynamic range from 0.02 -> 0.14!
    const kFactor = isBirch
      ? 0.64
      : isAutumn
        ? (isCrownGroup ? 0.62 : 0.54)
        : isSpreading
          ? (isCrownGroup ? 0.50 : 0.42)
          : isLinden
            ? 0.42
            : 0.44
    const smoothK = clamp(
      Math.min(fusion * estTreeH * kFactor, avgLobeR * (isBirch || isAutumn ? 0.54 : 0.44)),
      0.018,
      0.26,
    )

    const hullGeo = buildSmoothUnionClayHull(lobes, {
      smoothK,
      resolution,
      smoothPasses: 3,
      taubinLambda: 0.42,
      taubinMu: -0.43,
      noiseAmplitude: lerp(0.008, isBirch ? 0.014 : isAutumn ? 0.016 : 0.022, undulation),
      noiseFrequency: isMultiHull ? 2.2 : 1.9,
      projectToSurface: true,
      topColor: spec.colors.primary,
      midColor: spec.colors.secondary,
      deepColor: spec.colors.deep,
      aoStrength: clamp01(spec.material.aoStrength * (isAutumn ? 0.82 : isBirch ? 0.84 : 1.0)),
      normalSunWeight: isMultiHull ? 0.56 : 0.52,
      minY: globalCanopyMinY,
      maxY: globalCanopyMaxY,
      uvScale: 0.90,
      colorVariation: 0.030,
      seed: spec.seed * 41 + gIdx * 19 + 7,
    })

    hullGeos.push(hullGeo)
  }

  const mergedFoliageGeo = hullGeos.length > 0 ? mergeClayGeometries(hullGeos) : null
  for (const h of hullGeos) h.dispose()

  const group = new Group()
  group.name = groupName
  group.userData.clayArchetype = spec.archetype
  group.userData.claySkeleton = {
    mode: skel.mode,
    branchCount: skel.branches.length,
    primaryCount,
    secondaryCount,
    crownPadCount: skel.crownAnchors.length,
    hullCount: groupOrder.length,
    continuousCrown: groupOrder.length === 1,
  }
  group.userData.clayEditable = {
    branches: skel.branches.map(br => {
      const p0 = br.points[0]
      const pTip = br.points[br.points.length - 1]
      return {
        id: br.id,
        level: br.level,
        parentId: br.parentId,
        attachT: br.attachT,
        start: [p0.x, p0.y, p0.z] as [number, number, number],
        tip: [pTip.x, pTip.y, pTip.z] as [number, number, number],
        points: br.points.map(p => [p.x, p.y, p.z] as [number, number, number]),
        startRadius: br.startRadius,
        endRadius: br.endRadius,
        length: br.length,
        edited: skel.editedBranchIds?.has(br.id) ?? false,
      }
    }),
    lobes: skel.crownAnchors.map(a => ({
      id: a.id,
      hullGroupId: a.hullGroupId,
      branchId: a.branchId,
      center: [a.center.x, a.center.y, a.center.z] as [number, number, number],
      radii: [a.radius, a.radius * a.flatness, a.radius * a.aspectZ] as [number, number, number],
      flattenBottom: a.flattenBottom,
      edited: skel.editedLobeIds?.has(a.id) ?? false,
      isNew: skel.newLobeIds?.has(a.id) ?? false,
    })),
  } satisfies EditableClayStructure

  const trunkMesh = new Mesh(mergedWoodGeo, barkResolved.mat)
  trunkMesh.name = `${meshPrefix}_Trunk`
  trunkMesh.castShadow = true
  trunkMesh.receiveShadow = true
  group.add(trunkMesh)

  if (mergedFoliageGeo) {
    const foliageMesh = new Mesh(mergedFoliageGeo, mats.foliage)
    foliageMesh.name = `${meshPrefix}_Canopy`
    foliageMesh.castShadow = true
    foliageMesh.receiveShadow = true
    group.add(foliageMesh)

    for (const ornament of buildClaySurfaceOrnaments(mergedFoliageGeo, spec, mats, 29)) {
      group.add(ornament)
    }
  }

  appendClayBaseDecorations(group, spec, mats, skel.trunkBaseRadius * (1.3 + spec.trunk.rootSpread * 0.72), 37)

  return finalizeTreeGroup(group, spec.scale)
}

/**
 * Benchmark 2 · 胖云团圆冠橡树 (V3 Tripo-Calibrated Smooth-Union Clay Oak)
 * Slender `H/W ~ 1.27` silhouette, 6 sharp-toed splayed buttress roots, slim `6.8% H` waist
 * rising to `~51% H` with tight `35°–48°` stout Y-boughs tucked under ONE continuous fused
 * `buildSmoothUnionClayHull` billowing oak crown (~2,200–2,600 tris, `< 15 ms`)!
 */
export function buildClayOak(spec: ClayAssetSpec, materials?: ClayMaterialSet): Group {
  const skel = generateBroadleafSkeleton(spec, 'oak')
  return buildBroadleafTreeFromSkeleton(spec, skel, 'ClayOak', 'ClayOak', materials)
}

/**
 * Benchmark 2B · 展枝古树 (V3 Tripo-Calibrated Smooth-Union Spreading Clay Tree)
 * Graceful `H/W ~ 1.42`, full-3D `D/W ~ 0.88` winding S-trunk rising to `~75% H` with
 * strong splayed roots & short stout staggered limbs hugged tightly by 4–5 continuous
 * `buildSmoothUnionClayHull` fused multi-lobe cloud hulls (~2,600–3,600 tris, `< 20 ms`)!
 */
export function buildClaySpreadingTree(spec: ClayAssetSpec, materials?: ClayMaterialSet): Group {
  const skel = generateBroadleafSkeleton(spec, 'spreading')
  return buildBroadleafTreeFromSkeleton(
    spec,
    skel,
    'ClaySpreadingTree',
    'ClaySpreading',
    materials,
  )
}

// ============================================================================
// Phase 2 Row-1 Trees: Linden, Birch, Cypress Spire & Golden Autumn Maple
// ============================================================================

/**
 * Row 1 #3 · 三球乔木 (`clay-linden`)
 * Tall slender 6-root fluted trunk + compact Y-fork cradling ONE continuous smooth-union
 * upright 3-globe trefoil + tall dome crown (`H/W ~ 1.49`, ~3,100 tris, `< 10 ms`).
 */
export function buildClayLinden(spec: ClayAssetSpec, materials?: ClayMaterialSet): Group {
  const skel = generateBroadleafSkeleton(spec, 'linden')
  return buildBroadleafTreeFromSkeleton(spec, skel, 'ClayLinden', 'ClayLinden', materials)
}

/**
 * Row 1 #4 · 白桦球冠树 (`clay-birch`)
 * Tall slender luminous cream-white `Mat_Clay_BirchBark` trunk with crisp horizontal dark lenticel
 * bands + 5–6 alternating angled slender birch branches topped with distinct plump smooth-union
 * sculpted clay puff crowns (`H/W ~ 1.66`, ~4,200 tris, `< 12 ms`).
 */
export function buildClayBirch(spec: ClayAssetSpec, materials?: ClayMaterialSet): Group {
  const skel = generateBroadleafSkeleton(spec, 'birch')
  return buildBroadleafTreeFromSkeleton(spec, skel, 'ClayBirch', 'ClayBirch', materials)
}

/**
 * Row 1 #7 · 金秋枫树 (`clay-autumn-tree`)
 * Curved warm chestnut buttress trunk + exposed multi-level Y-branches cradling 5 rich layered
 * golden-amber (`#f2b830 -> #d98a1e -> #8f4c12`) smooth-union billowing cloud hulls (`H/W ~ 1.32`).
 */
export function buildClayAutumnTree(spec: ClayAssetSpec, materials?: ClayMaterialSet): Group {
  const skel = generateBroadleafSkeleton(spec, 'autumn')
  return buildBroadleafTreeFromSkeleton(
    spec,
    skel,
    'ClayAutumnTree',
    'ClayAutumn',
    materials,
  )
}

/**
 * Row 1 #5 · 锥形柏树 (`clay-cypress`)
 * Tall slender Mediterranean sculpted flame/spindle cypress column (`H/W ~ 2.74`, `D/W ~ 1.00`)
 * with soft overlapping vertical organic clay leaf-bundle ridges & staggered tuft undulations,
 * deep rich cypress green shading (`#4e8a33 -> #376c26 -> #1f4416`), and a short 5-root chestnut
 * buttress trunk grounded flush on `y = 0` (100% watertight 1-shell canopy, ~2,800 tris, `< 5 ms`).
 */
export function buildClayCypress(spec: ClayAssetSpec, materials?: ClayMaterialSet): Group {
  const crownMode = spec.style?.crownMode ?? 'auto'
  if (crownMode === 'fused' || crownMode === 'clustered' || crownMode === 'bare') {
    const skel = generateBroadleafSkeleton(spec, 'oak')
    return buildBroadleafTreeFromSkeleton(spec, skel, 'ClayCypress', 'ClayCypress', materials)
  }
  if (crownMode === 'conifer') {
    return buildClayPine({ ...spec, style: { ...spec.style, crownMode: 'auto' } }, materials)
  }

  const mats = materials ?? createClayMaterialSet(spec)
  const rand = mulberry32(spec.seed * 8291 + 61)
  const subMul = subdivScale(spec.material.subdivision)
  const barkResolved = resolveClayBarkMaterial(mats, spec.style?.barkType ?? 'auto', false)

  const rootCount = clamp(Math.round(spec.trunk.rootCount), 4, 8)
  const trunkBaseR = clamp(spec.trunk.radius, 0.08, 0.5)
  const exposedTrunkH = clamp(spec.trunk.height, 0.25, 1.5) * 0.44
  const canopyBaseY = exposedTrunkH
  const trunkTotalH = canopyBaseY + 0.24

  const spreadParam = clamp(spec.canopy.spread, 0.45, 1.4)
  const heightParam = clamp(spec.canopy.height, 0.6, 1.8)
  const boughFlare = clamp(spec.pine.boughFlare, 0.3, 1.0)
  const ribCount = clamp(Math.round(spec.pine.lobes), 5, 12)
  const dimpleAmt = clamp01(spec.canopy.dimpleStrength)
  const aoStrength = clamp01(spec.material.aoStrength)
  const leanParam = clamp(spec.trunk.lean, 0, 0.35)

  // Slender flame/spindle proportions calibrated directly to Row 1 #5 (`H ≈ 2.45m, W ≈ 0.90m -> H/W ≈ 2.72`)
  const canopyH = 2.12 * lerp(0.84, 1.14, clamp01((heightParam - 0.6) / 1.2))
  const maxRadius =
    0.55 *
    lerp(0.78, 1.26, clamp01((spreadParam - 0.45) / 0.95)) *
    lerp(0.88, 1.18, clamp01((boughFlare - 0.3) / 0.7))

  const leanX = (rand() - 0.5) * canopyH * leanParam * 0.22
  const leanZ = (rand() - 0.5) * canopyH * leanParam * 0.22

  // 1. Short sturdy warm-chestnut 5-root buttress trunk tucked cleanly into the cypress belly
  const trunkBarkCol = barkResolved.isBirch ? '#faf7f0' : spec.colors.bark
  const trunkGrooveCol = barkResolved.isBirch ? '#cbc1b0' : spec.colors.barkGroove
  const trunkFluteDepth = barkResolved.isBirch
    ? Math.min(0.14, clamp01(spec.trunk.fluteDepth) * 0.42)
    : barkResolved.isSmooth
      ? clamp01(spec.trunk.fluteDepth) * 0.30
      : clamp01(spec.trunk.fluteDepth)

  const trunkRes = buildFlutedRootTrunk({
    height: trunkTotalH,
    bottomRadius: trunkBaseR,
    topRadius: trunkBaseR * 0.72,
    rootCount,
    rootSpread: clamp(spec.trunk.rootSpread, 0, 1.6),
    rootHeight: 0.38,
    rootRoundness: 0.78,
    fluteDepth: trunkFluteDepth,
    fluteCount: rootCount * 2,
    radialSegments: clamp(Math.round(20 * subMul), 16, 30),
    heightSegments: clamp(Math.round(7 * subMul), 6, 12),
    twist: 0.04,
    lean: [leanX * 0.12, leanZ * 0.12],
    midCurve: [0, 0],
    seed: spec.seed + 37,
    withTopCap: false,
    closeBottom: true,
    barkColor: trunkBarkCol,
    barkGrooveColor: trunkGrooveCol,
    aoStrength: aoStrength * (barkResolved.isBirch ? 0.48 : 0.80),
    topAoStrength: barkResolved.isBirch ? 0.16 : 0.44,
  })
  if (barkResolved.isBirch) {
    const uv = trunkRes.barkGeometry.getAttribute('uv') as BufferAttribute | undefined
    if (uv) {
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.58, uv.getY(i) * 0.20)
      uv.needsUpdate = true
    }
  }

  // 2. Watertight sculpted flame/spindle cypress foliage column with soft vertical organic leaf ridges
  const perRib = subMul < 0.85 ? 4 : subMul > 1.15 ? 7 : 5
  const rSeg = clamp(ribCount * perRib, 24, 72)
  const hSeg = clamp(Math.round(26 * subMul), 18, 42)
  const totalRings = hSeg + 1 // ring 0 = bottom pole, rings 1..hSeg-1 = sculpted body, ring hSeg = top flame pole
  const cols = rSeg + 1
  const vertCount = totalRings * cols

  const positions = new Float32Array(vertCount * 3)
  const uvs = new Float32Array(vertCount * 2)
  const grooveVals = new Float32Array(vertCount)
  const heightFracs = new Float32Array(vertCount)

  // Deterministic per-rib organic tuft phase offsets so each vertical ridge breathes independently
  const ribPhases = new Float32Array(ribCount)
  const ribStrs = new Float32Array(ribCount)
  const basePhase = rand() * Math.PI * 2
  const twistParam = spec.style?.cypressTwist
  const spiralTwist =
    twistParam !== undefined && Math.abs(twistParam - 0.25) > 1e-4
      ? twistParam * 1.4
      : (rand() > 0.5 ? 1 : -1) * lerp(0.18, 0.34, rand())
  const tipBendX = leanX + (rand() - 0.5) * 0.045
  const tipBendZ = leanZ + (rand() - 0.5) * 0.045
  const seedOff = (spec.seed % 991) * 0.31

  for (let k = 0; k < ribCount; k++) {
    ribPhases[k] = rand() * Math.PI * 2
    ribStrs[k] = lerp(0.84, 1.18, rand())
  }

  for (let iy = 0; iy < totalRings; iy++) {
    const t = iy / hSeg
    const py = canopyBaseY + t * canopyH
    // Subtle graceful flame sway near apex tip
    const sway = t * t * (0.45 + 0.55 * t)
    const cx = tipBendX * sway
    const cz = tipBendZ * sway

    // Iconic Mediterranean clay cypress flame profile:
    // plump tucked rounded base (t=0..0.16) -> fullest sculpted belly (t=0.20..0.34)
    // -> long graceful convex-to-tapered spire (t=0.34..0.95) -> soft rounded flame point (t=1.0)
    let profileR: number
    if (iy === 0 || iy === hSeg) {
      profileR = 0
    } else if (t < 0.24) {
      const u = t / 0.24
      profileR = maxRadius * Math.pow(Math.sin(u * Math.PI * 0.5), 0.62)
    } else {
      const u = (t - 0.24) / 0.76
      // Smooth flame taper: full shoulder transitioning cleanly to a soft rounded spire tip
      profileR = maxRadius * Math.pow(1 - Math.pow(u, 1.38), 0.78)
    }

    // Fade vertical leaf-ridge relief smoothly at the very bottom & top poles (watertight pole smoothness!)
    const reliefEnv = smoothstep(0.03, 0.16, t) * smoothstep(1.0, 0.88, t)
    const ribDepth = (0.145 + dimpleAmt * 0.055) * reliefEnv

    for (let ix = 0; ix < cols; ix++) {
      const u = ix / rSeg
      const theta = ix === rSeg ? basePhase : basePhase + u * Math.PI * 2
      const idx = iy * cols + ix

      // Evaluate soft sculpted vertical leaf-bundle ridges + staggered organic vertical tuft swells!
      const twisted = theta - basePhase + spiralTwist * t
      const ribArg = twisted * ribCount
      const wrappedU = ((twisted / (Math.PI * 2)) % 1 + 1) % 1
      const ribIdx = Math.floor(wrappedU * ribCount) % ribCount
      const nextRibIdx = (ribIdx + 1) % ribCount
      const fracRib = wrappedU * ribCount - Math.floor(wrappedU * ribCount)
      const localPhase = lerp(ribPhases[ribIdx], ribPhases[nextRibIdx], smoothstep(0.15, 0.85, fracRib))
      const localStr = lerp(ribStrs[ribIdx], ribStrs[nextRibIdx], smoothstep(0.15, 0.85, fracRib))

      // Broad rounded convex ridges separated by soft carved clay valleys
      const cosR = Math.cos(ribArg)
      const ribWave = Math.pow(clamp01(0.5 + 0.5 * cosR), 0.72)
      // Staggered overlapping vertical tuft billows along each rib (Row 1 #5 organic silhouette!)
      const tuftWave = 0.5 + 0.5 * Math.sin(t * Math.PI * 4.2 + localPhase)
      const secWave = 0.5 + 0.5 * Math.cos(twisted * (ribCount * 0.5) - t * Math.PI * 2.5 + seedOff)

      const organicN =
        (noise3(
          Math.cos(theta) * 1.6 + seedOff,
          t * 3.8,
          Math.sin(theta) * 1.6 - seedOff,
        ) -
          0.5) *
        (0.055 + dimpleAmt * 0.04) *
        reliefEnv

      const radiusMul =
        1.0 +
        ribDepth * (ribWave * (0.72 + 0.38 * tuftWave) * localStr - 0.42) +
        (secWave - 0.5) * 0.032 * reliefEnv +
        organicN

      const rad = iy === 0 || iy === hSeg ? 0 : Math.max(0.004, profileR * radiusMul)
      positions[idx * 3] = cx + Math.cos(theta) * rad
      positions[idx * 3 + 1] = py
      positions[idx * 3 + 2] = cz + Math.sin(theta) * rad

      uvs[idx * 2] = u * 2.2
      uvs[idx * 2 + 1] = t * 2.8

      // Store groove depth [0 = ridge crest .. 1 = deep shadowed vertical valley]
      const groove = clamp01((1 - ribWave) * 0.82 + (1 - tuftWave) * 0.18) * reliefEnv
      grooveVals[idx] = groove
      heightFracs[idx] = t
    }
  }

  // Strictly outward CCW triangulation (positive signed volume, 0 open edges!)
  const indices: number[] = []
  for (let iy = 0; iy < totalRings - 1; iy++) {
    const botPole = iy === 0
    const topPole = iy === totalRings - 2
    for (let ix = 0; ix < rSeg; ix++) {
      const a = iy * cols + ix
      const b = iy * cols + ix + 1
      const c = (iy + 1) * cols + ix
      const d = (iy + 1) * cols + ix + 1
      if (botPole) {
        indices.push(a, c, d)
      } else if (topPole) {
        indices.push(a, c, b)
      } else {
        indices.push(a, c, b)
        indices.push(b, c, d)
      }
    }
  }

  const foliageGeo = new BufferGeometry()
  foliageGeo.setAttribute('position', new BufferAttribute(positions, 3))
  foliageGeo.setAttribute('uv', new BufferAttribute(uvs, 2))
  foliageGeo.setIndex(indices)
  weldSeamlessNormals(foliageGeo)

  // Bake rich Mediterranean deep-cypress matte clay shading (#4e8a33 -> #376c26 -> #1f4416)
  // with crisp vertical leaf-groove crease AO & tucked lower belly overhang shadow!
  const norm = foliageGeo.getAttribute('normal') as BufferAttribute
  const colors = new Float32Array(vertCount * 3)
  const sunLen = Math.hypot(0.30, 0.88, 0.36)
  const sunX = 0.30 / sunLen
  const sunY = 0.88 / sunLen
  const sunZ = 0.36 / sunLen

  for (let i = 0; i < vertCount; i++) {
    const px = positions[i * 3]
    const py = positions[i * 3 + 1]
    const pz = positions[i * 3 + 2]
    const nx = norm.getX(i)
    const ny = norm.getY(i)
    const nz = norm.getZ(i)
    const t = heightFracs[i]

    const upNorm = clamp01(ny * 0.5 + 0.5)
    const keyDot = clamp01((nx * sunX + ny * sunY + nz * sunZ) * 0.5 + 0.5)
    const sunNormal = 0.54 * upNorm + 0.46 * keyDot
    const baseSun = smoothstep(0.04, 0.96, lerp(t, sunNormal, 0.48))

    const grooveAo = Math.pow(grooveVals[i], 1.25) * 0.78
    const underAo = clamp01(Math.max(smoothstep(0.22, 0.0, t) * 0.62, smoothstep(0.18, -0.78, ny) * 0.56))
    const shadow = clamp01((1 - (1 - grooveAo) * (1 - underAo)) * aoStrength)

    const toneVar = (noise3(px * 1.9 + seedOff, py * 1.9, pz * 1.9 - seedOff) - 0.5) * 0.045
    const rampT = clamp01(baseSun * (1 - shadow * 0.66) - shadow * 0.10 + toneVar)
    const [lr, lg, lb] = evalThreeStopClayColor(
      spec.colors.deep,
      spec.colors.secondary,
      spec.colors.primary,
      rampT,
    )

    const aoMul = 1 - shadow * 0.34
    colors[i * 3] = clamp01(lr * aoMul)
    colors[i * 3 + 1] = clamp01(lg * aoMul)
    colors[i * 3 + 2] = clamp01(lb * aoMul)
  }

  foliageGeo.setAttribute('color', new BufferAttribute(colors, 3))
  foliageGeo.computeBoundingBox()
  foliageGeo.computeBoundingSphere()

  const group = new Group()
  group.name = 'ClayCypress'
  group.userData.clayArchetype = spec.archetype
  group.userData.claySkeleton = {
    mode: 'cypress',
    ribCount,
    canopyHeight: Number(canopyH.toFixed(3)),
    maxRadius: Number(maxRadius.toFixed(3)),
    continuousCrown: true,
    hullCount: 1,
  }

  const trunkMesh = new Mesh(trunkRes.barkGeometry, barkResolved.mat)
  trunkMesh.name = 'ClayCypress_Trunk'
  trunkMesh.castShadow = true
  trunkMesh.receiveShadow = true

  const foliageMesh = new Mesh(foliageGeo, mats.foliage)
  foliageMesh.name = 'ClayCypress_Canopy'
  foliageMesh.castShadow = true
  foliageMesh.receiveShadow = true

  group.add(trunkMesh, foliageMesh)

  for (const ornament of buildClaySurfaceOrnaments(foliageGeo, spec, mats, 47)) {
    group.add(ornament)
  }
  appendClayBaseDecorations(group, spec, mats, trunkBaseR * (1.3 + spec.trunk.rootSpread * 0.7), 59)

  return finalizeTreeGroup(group, spec.scale)
}

/**
 * Reusable steep-draped fluted conifer canopy builder for the Declarative Blueprint Engine
 * (`type: 'coniferTier'`), returning a watertight positive-volume BufferGeometry.
 */
export function buildConiferCanopyGeometry(spec: ClayAssetSpec): BufferGeometry {
  const rand = mulberry32(spec.seed * 6131 + 109)
  const subMul = subdivScale(spec.material.subdivision)
  const skel = generateConiferSkeleton(spec)
  const orgs: PineTierOrganic[] = skel.whorls.map(() => ({
    h1Amp: lerp(0.012, 0.028, rand()),
    h1Phase: rand() * Math.PI * 2,
    h2Amp: lerp(0.008, 0.018, rand()),
    h2Phase: rand() * Math.PI * 2,
  }))
  const tierGeos = skel.whorls.map(w => buildSteepConiferSkirtTier(w, skel, orgs, spec, subMul))
  const merged = mergeClayGeometries(tierGeos)
  for (const g of tierGeos) g.dispose()
  return merged
}

/**
 * Reusable sculpted spiral-ridged columnar/flame body builder for the Declarative Blueprint
 * Engine (`type: 'cypressBody'`, also great for ribbed clay cacti & topiary spires!).
 */
export function buildCypressBodyGeometry(opts: {
  height: number
  maxRadius: number
  baseY: number
  ribCount: number
  twist: number
  dimpleStrength: number
  aoStrength: number
  subdivision: ClaySubdivision
  topColor: string
  midColor: string
  deepColor: string
  /** Optional silhouette shape: 'flame' (tapered cypress spire) | 'column' (rounded cactus dome top) */
  profile?: 'flame' | 'column'
  seed: number
}): BufferGeometry {
  const rand = mulberry32(opts.seed * 8291 + 61)
  const subMul = subdivScale(opts.subdivision)
  const ribCount = clamp(Math.round(opts.ribCount), 5, 14)
  const canopyH = clamp(opts.height, 0.3, 4.5)
  const maxRadius = clamp(opts.maxRadius, 0.08, 1.5)
  const baseY = opts.baseY
  const dimpleAmt = clamp01(opts.dimpleStrength)
  const aoStrength = clamp01(opts.aoStrength)
  const isColumn = opts.profile === 'column'

  const perRib = subMul < 0.85 ? 4 : subMul > 1.15 ? 7 : 5
  const rSeg = clamp(ribCount * perRib, 24, 72)
  const hSeg = clamp(Math.round(24 * subMul), 16, 40)
  const totalRings = hSeg + 1
  const cols = rSeg + 1
  const vertCount = totalRings * cols

  const positions = new Float32Array(vertCount * 3)
  const uvs = new Float32Array(vertCount * 2)
  const grooveVals = new Float32Array(vertCount)
  const heightFracs = new Float32Array(vertCount)

  const ribPhases = new Float32Array(ribCount)
  const ribStrs = new Float32Array(ribCount)
  const basePhase = rand() * Math.PI * 2
  const seedOff = (opts.seed % 991) * 0.31
  for (let k = 0; k < ribCount; k++) {
    ribPhases[k] = rand() * Math.PI * 2
    ribStrs[k] = lerp(0.86, 1.14, rand())
  }

  for (let iy = 0; iy < totalRings; iy++) {
    const t = iy / hSeg
    const py = baseY + t * canopyH
    let profileR: number
    if (iy === 0 || iy === hSeg) {
      profileR = 0
    } else if (isColumn) {
      // Plump rounded barrel/cactus column with hemispherical dome top & tucked base
      if (t < 0.14) {
        profileR = maxRadius * Math.pow(Math.sin((t / 0.14) * Math.PI * 0.5), 0.55) * 0.92
      } else if (t > 0.84) {
        const u = (t - 0.84) / 0.16
        profileR = maxRadius * Math.sqrt(Math.max(0, 1 - u * u))
      } else {
        const belly = 1 + Math.sin(((t - 0.14) / 0.70) * Math.PI) * 0.08
        profileR = maxRadius * belly
      }
    } else if (t < 0.24) {
      const u = t / 0.24
      profileR = maxRadius * Math.pow(Math.sin(u * Math.PI * 0.5), 0.62)
    } else {
      const u = (t - 0.24) / 0.76
      profileR = maxRadius * Math.pow(1 - Math.pow(u, 1.38), 0.78)
    }

    const reliefEnv = smoothstep(0.03, 0.16, t) * smoothstep(1.0, 0.88, t)
    const ribDepth = (isColumn ? 0.18 + dimpleAmt * 0.08 : 0.145 + dimpleAmt * 0.055) * reliefEnv

    for (let ix = 0; ix < cols; ix++) {
      const u = ix / rSeg
      const theta = ix === rSeg ? basePhase : basePhase + u * Math.PI * 2
      const idx = iy * cols + ix
      const twisted = theta - basePhase + opts.twist * 1.4 * t
      const ribArg = twisted * ribCount
      const wrappedU = ((twisted / (Math.PI * 2)) % 1 + 1) % 1
      const ribIdx = Math.floor(wrappedU * ribCount) % ribCount
      const nextRibIdx = (ribIdx + 1) % ribCount
      const fracRib = wrappedU * ribCount - Math.floor(wrappedU * ribCount)
      const localPhase = lerp(ribPhases[ribIdx], ribPhases[nextRibIdx], smoothstep(0.15, 0.85, fracRib))
      const localStr = lerp(ribStrs[ribIdx], ribStrs[nextRibIdx], smoothstep(0.15, 0.85, fracRib))
      const cosR = Math.cos(ribArg)
      const ribWave = Math.pow(clamp01(0.5 + 0.5 * cosR), isColumn ? 0.62 : 0.72)
      const tuftWave = isColumn ? 0.85 : 0.5 + 0.5 * Math.sin(t * Math.PI * 4.2 + localPhase)
      const organicN =
        (noise3(Math.cos(theta) * 1.6 + seedOff, t * 3.8, Math.sin(theta) * 1.6 - seedOff) - 0.5) *
        (0.04 + dimpleAmt * 0.035) *
        reliefEnv
      const radiusMul = 1.0 + ribDepth * (ribWave * (0.76 + 0.28 * tuftWave) * localStr - 0.42) + organicN
      const rad = iy === 0 || iy === hSeg ? 0 : Math.max(0.004, profileR * radiusMul)
      positions[idx * 3] = Math.cos(theta) * rad
      positions[idx * 3 + 1] = py
      positions[idx * 3 + 2] = Math.sin(theta) * rad
      uvs[idx * 2] = u * 2.2
      uvs[idx * 2 + 1] = t * 2.8
      grooveVals[idx] = clamp01((1 - ribWave) * 0.85 + (1 - tuftWave) * 0.15) * reliefEnv
      heightFracs[idx] = t
    }
  }

  const indices: number[] = []
  for (let iy = 0; iy < totalRings - 1; iy++) {
    const botPole = iy === 0
    const topPole = iy === totalRings - 2
    for (let ix = 0; ix < rSeg; ix++) {
      const a = iy * cols + ix
      const b = iy * cols + ix + 1
      const c = (iy + 1) * cols + ix
      const d = (iy + 1) * cols + ix + 1
      if (botPole) indices.push(a, c, d)
      else if (topPole) indices.push(a, c, b)
      else {
        indices.push(a, c, b)
        indices.push(b, c, d)
      }
    }
  }

  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(positions, 3))
  geo.setAttribute('uv', new BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  weldSeamlessNormals(geo)

  const norm = geo.getAttribute('normal') as BufferAttribute
  const colors = new Float32Array(vertCount * 3)
  const sunLen = Math.hypot(0.30, 0.88, 0.36)
  const sunX = 0.30 / sunLen
  const sunY = 0.88 / sunLen
  const sunZ = 0.36 / sunLen

  for (let i = 0; i < vertCount; i++) {
    const ny = norm.getY(i)
    const keyDot = clamp01((norm.getX(i) * sunX + ny * sunY + norm.getZ(i) * sunZ) * 0.5 + 0.5)
    const upNorm = clamp01(ny * 0.5 + 0.5)
    const baseSun = smoothstep(0.04, 0.96, lerp(heightFracs[i], 0.54 * upNorm + 0.46 * keyDot, 0.48))
    const grooveAo = Math.pow(grooveVals[i], 1.25) * 0.78
    const underAo = clamp01(Math.max(smoothstep(0.22, 0.0, heightFracs[i]) * 0.58, smoothstep(0.18, -0.78, ny) * 0.52))
    const shadow = clamp01((1 - (1 - grooveAo) * (1 - underAo)) * aoStrength)
    const rampT = clamp01(baseSun * (1 - shadow * 0.66) - shadow * 0.10)
    const [lr, lg, lb] = evalThreeStopClayColor(opts.deepColor, opts.midColor, opts.topColor, rampT)
    const aoMul = 1 - shadow * 0.34
    colors[i * 3] = clamp01(lr * aoMul)
    colors[i * 3 + 1] = clamp01(lg * aoMul)
    colors[i * 3 + 2] = clamp01(lb * aoMul)
  }

  geo.setAttribute('color', new BufferAttribute(colors, 3))
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}
