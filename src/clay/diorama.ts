import {
  Group,
  Mesh,
} from 'three'
import {
  buildClayGrassSprigUnit,
  buildClayLogPileUnit,
  buildClayPebblesUnit,
  buildClayStumpUnit,
  buildClayUprightSprigUnit,
} from './floor-props'
import {
  buildSmoothUnionClayHull,
  clamp,
  clamp01,
  ensureClayGeometryAttributes,
  groundObjectToZero,
  smoothstep,
  type SmoothUnionLobe,
} from './geometry-kit'
import { createClayMaterialSet, type ClayMaterialSet } from './materials'
import {
  defaultClaySpec,
  type ClayAssetSpec,
} from './spec'
import { buildClayOak, buildClayPine } from './trees'

function inheritSharedControls(
  base: ClayAssetSpec,
  parent: ClayAssetSpec,
  seedOffset: number,
): ClayAssetSpec {
  return {
    ...base,
    seed: ((parent.seed + seedOffset) % 999999) + 1,
    scale: 1.0,
    material: { ...parent.material },
    stump: { ...parent.stump },
    colors: {
      ...base.colors,
      cutWood: parent.colors.cutWood,
      cutWoodRing: parent.colors.cutWoodRing,
      stone: parent.colors.stone,
    },
  }
}

/**
 * Builds the lush central grass-and-moss clay tuft anchoring the heart of
 * the bottom diorama from `media_1796120782420_ff5c8076.jpg`.
 */
function buildCenterGrassMossClump(spec: ClayAssetSpec, mats: ClayMaterialSet): Group {
  const aoStrength = clamp01(spec.material.aoStrength)
  const grassSpec = inheritSharedControls(defaultClaySpec('clay-grass-sprig'), spec, 409)
  grassSpec.foliage = {
    ...grassSpec.foliage,
    bladeCount: clamp(Math.round(spec.foliage.bladeCount), 10, 22),
    sprigCount: 0,
    leafThickness: clamp(spec.foliage.leafThickness * 1.12, 0.45, 0.92),
  }
  grassSpec.colors = {
    ...grassSpec.colors,
    primary: spec.colors.primary,
    secondary: spec.colors.secondary,
    deep: spec.colors.deep,
  }

  const grassGroup = buildClayGrassSprigUnit(grassSpec, mats, { sprigCountOverride: 0 })
  grassGroup.scale.set(1.08, 0.88, 1.04)
  groundObjectToZero(grassGroup)

  // Cozy flanking green clay moss pillows nestled snugly on the left & right edges of the grass clump
  const mossLobes: SmoothUnionLobe[] = [
    { center: [-0.34, 0.11, 0.08], radii: [0.18, 0.13, 0.16], flattenBottom: 0.48 },
    { center: [-0.18, 0.085, 0.16], radii: [0.13, 0.095, 0.12], flattenBottom: 0.48 },
    { center: [0.30, 0.095, 0.10], radii: [0.15, 0.105, 0.13], flattenBottom: 0.48 },
    { center: [0.43, 0.075, 0.03], radii: [0.12, 0.085, 0.11], flattenBottom: 0.48 },
  ]
  const res = spec.material.subdivision === 'low' ? 12 : spec.material.subdivision === 'high' ? 20 : 16
  const mossGeo = buildSmoothUnionClayHull(mossLobes, {
    smoothK: 0.06,
    resolution: res,
    smoothPasses: 2,
    noiseAmplitude: 0.01,
    topColor: spec.colors.primary,
    midColor: spec.colors.secondary,
    deepColor: spec.colors.deep,
    aoStrength,
    normalSunWeight: 0.56,
    seed: spec.seed + 521,
  })
  ensureClayGeometryAttributes(mossGeo)

  // Ground moss pillows flush on y = 0 + soft floor contact AO
  mossGeo.computeBoundingBox()
  if (mossGeo.boundingBox && Number.isFinite(mossGeo.boundingBox.min.y)) {
    mossGeo.translate(0, -mossGeo.boundingBox.min.y, 0)
    mossGeo.computeBoundingBox()
    mossGeo.computeBoundingSphere()
  }
  const pos = mossGeo.getAttribute('position')
  const col = mossGeo.getAttribute('color')
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i)
    if (y < 0.08) {
      const k = 1 - smoothstep(0.08, 0, y) * 0.28 * aoStrength
      col.setXYZ(i, col.getX(i) * k, col.getY(i) * k, col.getZ(i) * k)
    }
  }

  const mossMesh = new Mesh(mossGeo, mats.foliage)
  mossMesh.name = 'ClayDioramaCenterMoss'
  mossMesh.castShadow = true
  mossMesh.receiveShadow = true

  const clump = new Group()
  clump.name = 'ClayDioramaCenterClump'
  clump.add(grassGroup, mossMesh)
  groundObjectToZero(clump)
  return clump
}

/**
 * Builds the full **Clay Forest Diorama (`clay-forest-diorama` · 粘土森林微缩展示台)**,
 * faithfully staging the bottom miniature diorama from `media_1796120782420_ff5c8076.jpg`:
 * - 2 V3 scalloped conifer pines (rear-left & rear-right)
 * - 1 V3 smooth-union broadleaf oak (front-left)
 * - 1 flared concentric-ring stump (front-center focal anchor)
 * - 2 stacked cut-wood log piles (3+2+1 rear-center & 2+1 front-right)
 * - 2 smooth matte gray pebble clusters (far-left & far-right)
 * - 2 upright opposite-leaf clay sprigs (rear-center-left & front-right-center)
 * - 1 central lush grass-and-moss clump
 * Every prop sits flush on `y = 0` with zero interpenetration and shares one `ClayMaterialSet`.
 */
export function buildClayForestDiorama(
  spec: ClayAssetSpec,
  materials?: ClayMaterialSet,
): Group {
  const mats = materials ?? createClayMaterialSet(spec)
  const ownedMats = materials ? null : mats

  const diorama = new Group()
  diorama.name = 'ClayForestDiorama'

  // 1. Rear-Left V3 Conifer Pine
  const pineLeftSpec = inheritSharedControls(defaultClaySpec('clay-pine'), spec, 11)
  const pineLeft = buildClayPine(pineLeftSpec, mats)
  pineLeft.name = 'DioramaPineLeft'
  pineLeft.scale.setScalar(0.95)
  pineLeft.rotation.y = 0.24
  pineLeft.position.set(-1.66, 0, -1.08)
  groundObjectToZero(pineLeft)
  diorama.add(pineLeft)

  // 2. Rear-Right V3 Conifer Pine
  const pineRightSpec = inheritSharedControls(defaultClaySpec('clay-pine'), spec, 59)
  const pineRight = buildClayPine(pineRightSpec, mats)
  pineRight.name = 'DioramaPineRight'
  pineRight.scale.setScalar(0.96)
  pineRight.rotation.y = -0.38
  pineRight.position.set(1.72, 0, -1.06)
  groundObjectToZero(pineRight)
  diorama.add(pineRight)

  // 3. Front-Left Compact V3 Broadleaf Oak
  const oakSpec = inheritSharedControls(defaultClaySpec('clay-oak'), spec, 103)
  const oak = buildClayOak(oakSpec, mats)
  oak.name = 'DioramaOakFrontLeft'
  oak.scale.setScalar(0.68)
  oak.rotation.y = 0.18
  oak.position.set(-1.54, 0, 1.18)
  groundObjectToZero(oak)
  diorama.add(oak)

  // 4. Front-Center Flared Ringed Stump
  const stumpSpec = inheritSharedControls(defaultClaySpec('clay-stump'), spec, 149)
  const stump = buildClayStumpUnit(stumpSpec, mats, { yawOffset: 0.26 })
  stump.name = 'DioramaStumpCenter'
  stump.scale.setScalar(0.96)
  stump.position.set(0.04, 0, 1.26)
  groundObjectToZero(stump)
  diorama.add(stump)

  // 5. Rear-Center Log Pile (6-log 3+2+1 pyramid)
  const rearLogsSpec = inheritSharedControls(defaultClaySpec('clay-log-pile'), spec, 197)
  const rearLogs = buildClayLogPileUnit(rearLogsSpec, mats, {
    rows: [3, 2, 1],
    yaw: 0.56,
  })
  rearLogs.name = 'DioramaLogPileRear'
  rearLogs.scale.setScalar(0.86)
  rearLogs.position.set(0.56, 0, -1.04)
  groundObjectToZero(rearLogs)
  diorama.add(rearLogs)

  // 6. Front-Right Log Pile (compact 3-log 2+1 stack matching bottom-right reference!)
  const frontLogsSpec = inheritSharedControls(defaultClaySpec('clay-log-pile'), spec, 251)
  const frontLogs = buildClayLogPileUnit(frontLogsSpec, mats, {
    rows: [2, 1],
    yaw: 0.50,
  })
  frontLogs.name = 'DioramaLogPileFrontRight'
  frontLogs.scale.setScalar(0.88)
  frontLogs.position.set(1.94, 0, 1.40)
  groundObjectToZero(frontLogs)
  diorama.add(frontLogs)

  // 7. Far-Left Smooth Gray Pebbles (3-stone cluster)
  const pebblesLeftSpec = inheritSharedControls(defaultClaySpec('clay-pebbles'), spec, 307)
  pebblesLeftSpec.pebbles = { ...pebblesLeftSpec.pebbles, count: 3 }
  const pebblesLeft = buildClayPebblesUnit(pebblesLeftSpec, mats, {
    countOverride: 3,
    clusterScale: 1.05,
  })
  pebblesLeft.name = 'DioramaPebblesLeft'
  pebblesLeft.rotation.y = 0.34
  pebblesLeft.position.set(-2.58, 0, 0.34)
  groundObjectToZero(pebblesLeft)
  diorama.add(pebblesLeft)

  // 8. Far-Right Smooth Gray Pebbles (3-stone cluster)
  const pebblesRightSpec = inheritSharedControls(defaultClaySpec('clay-pebbles'), spec, 359)
  pebblesRightSpec.pebbles = { ...pebblesRightSpec.pebbles, count: 3 }
  const pebblesRight = buildClayPebblesUnit(pebblesRightSpec, mats, {
    countOverride: 3,
    clusterScale: 1.0,
  })
  pebblesRight.name = 'DioramaPebblesRight'
  pebblesRight.rotation.y = -0.32
  pebblesRight.position.set(2.54, 0, 0.32)
  groundObjectToZero(pebblesRight)
  diorama.add(pebblesRight)

  // 9. Rear-Center-Left Upright Leafy Sprig
  const sprigRearSpec = inheritSharedControls(defaultClaySpec('clay-grass-sprig'), spec, 419)
  const sprigRear = buildClayUprightSprigUnit(sprigRearSpec, mats)
  sprigRear.name = 'DioramaSprigRear'
  sprigRear.scale.setScalar(1.06)
  sprigRear.rotation.y = -0.22
  sprigRear.position.set(-0.44, 0, -1.06)
  groundObjectToZero(sprigRear)
  diorama.add(sprigRear)

  // 10. Front-Right-Center Upright Leafy Sprig
  const sprigFrontSpec = inheritSharedControls(defaultClaySpec('clay-grass-sprig'), spec, 467)
  const sprigFront = buildClayUprightSprigUnit(sprigFrontSpec, mats)
  sprigFront.name = 'DioramaSprigFrontRight'
  sprigFront.scale.setScalar(1.08)
  sprigFront.rotation.y = 0.18
  sprigFront.position.set(1.16, 0, 0.56)
  groundObjectToZero(sprigFront)
  diorama.add(sprigFront)

  // 11. Central Grass-and-Moss Clump
  const centerClump = buildCenterGrassMossClump(spec, mats)
  centerClump.position.set(-0.04, 0, 0.04)
  groundObjectToZero(centerClump)
  diorama.add(centerClump)

  // Center horizontally around world origin & normalize uniform scale + grounding
  diorama.updateMatrixWorld(true)
  const bounds = groundObjectToZero(diorama)
  if (!bounds.isEmpty()) {
    const cx = (bounds.min.x + bounds.max.x) * 0.5
    const cz = (bounds.min.z + bounds.max.z) * 0.5
    for (const child of diorama.children) {
      child.position.x -= cx
      child.position.z -= cz
    }
    diorama.updateMatrixWorld(true)
  }

  if (ownedMats) {
    diorama.userData.clayMaterials = ownedMats
  }
  const s = clamp(spec.scale, 0.25, 3.0)
  if (Math.abs(s - 1.0) > 1e-5) {
    diorama.scale.setScalar(s)
  }
  groundObjectToZero(diorama)
  return diorama
}
