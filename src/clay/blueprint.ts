import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Euler,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from 'three'
import {
  buildClayMushroomCapGeo,
  buildSculptedClayDaisy,
} from './floor-props'
import {
  buildBranchCollarTube,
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
  type SmoothUnionLobe,
} from './geometry-kit'
import { createClayMaterialSet, type ClayMaterialSet } from './materials'
import {
  CLAY_PALETTE,
  cloneClayBlueprint,
  defaultClaySpec,
  parseClaySpec,
  type ClayAssetSpec,
  type ClayBlueprintNode,
  type ClayBlueprintSpec,
  type ClayMaterialSlot,
  type ClayPrimitiveType,
  type ClaySubdivision,
} from './spec'
import { generateBroadleafSkeleton, generateConiferSkeleton } from './tree-skeleton'
import {
  buildConiferCanopyGeometry,
  buildCypressBodyGeometry,
} from './trees'

const UP = new Vector3(0, 1, 0)

function subdivMul(sub: ClaySubdivision): number {
  return sub === 'low' ? 0.75 : sub === 'high' ? 1.28 : 1.0
}

function numParam(params: Record<string, unknown>, key: string, fallback: number, min: number, max: number): number {
  const v = params[key]
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  if (!Number.isFinite(n)) return fallback
  return clamp(n, min, max)
}

function intParam(params: Record<string, unknown>, key: string, fallback: number, min: number, max: number): number {
  return Math.round(numParam(params, key, fallback, min, max))
}

function boolParam(params: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const v = params[key]
  return typeof v === 'boolean' ? v : fallback
}

function strParam(params: Record<string, unknown>, key: string, fallback: string): string {
  const v = params[key]
  return typeof v === 'string' && v.trim() ? v.trim() : fallback
}

function adjustHex(hex: string, scale: number, lift = 0): string {
  const [r, g, b] = hexToSrgbRgb01(hex)
  const rr = Math.round(clamp01(r * scale + lift) * 255)
  const gg = Math.round(clamp01(g * scale + lift) * 255)
  const bb = Math.round(clamp01(b * scale + lift) * 255)
  return `#${rr.toString(16).padStart(2, '0')}${gg.toString(16).padStart(2, '0')}${bb.toString(16).padStart(2, '0')}`
}

function resolveMaterialSlot(mats: ClayMaterialSet, slot: ClayMaterialSlot | undefined, fallback: ClayMaterialSlot): MeshStandardMaterial {
  const key = slot ?? fallback
  return mats[key] ?? mats[fallback]
}

function buildLeafMatrix(rootPos: Vector3, growDir: Vector3, archHint: Vector3): Matrix4 {
  const yAxis = growDir.clone().normalize()
  let zAxis = archHint.clone().addScaledVector(yAxis, -archHint.dot(yAxis))
  if (zAxis.lengthSq() < 1e-6) {
    zAxis = Math.abs(yAxis.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
    zAxis.addScaledVector(yAxis, -zAxis.dot(yAxis))
  }
  zAxis.normalize()
  const xAxis = new Vector3().crossVectors(yAxis, zAxis).normalize()
  return new Matrix4().makeBasis(xAxis, yAxis, zAxis).setPosition(rootPos)
}

function shadeClayPuffLinear(
  geo: BufferGeometry,
  topHex: string,
  midHex: string,
  deepHex: string,
  aoStrength: number,
): void {
  const pos = geo.getAttribute('position') as BufferAttribute | undefined
  const norm = geo.getAttribute('normal') as BufferAttribute | undefined
  const col = geo.getAttribute('color') as BufferAttribute | undefined
  if (!pos || !norm || !col) return
  if (!geo.boundingBox) geo.computeBoundingBox()
  const bb = geo.boundingBox!
  const spanY = Math.max(0.05, bb.max.y - bb.min.y)
  for (let i = 0; i < pos.count; i++) {
    const h = clamp01((pos.getY(i) - bb.min.y) / spanY)
    const up = clamp01(norm.getY(i) * 0.5 + 0.5)
    const t = clamp01(lerp(h, up, 0.52) - (1 - up) * 0.14 * aoStrength)
    const [r, g, b] = evalThreeStopClayColor(deepHex, midHex, topHex, t)
    const mul = 1 - (1 - up) * 0.22 * aoStrength
    col.setXYZ(i, clamp01(r * mul), clamp01(g * mul), clamp01(b * mul))
  }
  col.needsUpdate = true
}

function buildNodeTransformMatrix(node: ClayBlueprintNode): Matrix4 {
  const pos = node.position ? new Vector3(node.position[0], node.position[1], node.position[2]) : new Vector3()
  const euler = node.rotation ? new Euler(node.rotation[0], node.rotation[1], node.rotation[2], 'XYZ') : new Euler()
  const quat = new Quaternion().setFromEuler(euler)
  const sc = node.scale
    ? new Vector3(
        clamp(node.scale[0], 0.1, 6),
        clamp(node.scale[1], 0.1, 6),
        clamp(node.scale[2], 0.1, 6),
      )
    : new Vector3(1, 1, 1)
  return new Matrix4().compose(pos, quat, sc)
}

function buildSinglePrimitive(
  node: ClayBlueprintNode,
  spec: ClayAssetSpec,
  mats: ClayMaterialSet,
  nodeIdx: number,
): Mesh[] {
  const p = node.params ?? {}
  const sub = subdivMul(spec.material.subdivision)
  const aoStrength = clamp01(spec.material.aoStrength)
  const seed = spec.seed + nodeIdx * 79 + 13

  const colTop = node.colors?.primary ?? spec.colors.primary
  const colMid = node.colors?.secondary ?? spec.colors.secondary
  const colDeep = node.colors?.deep ?? spec.colors.deep
  const colAccent = node.colors?.accent ?? spec.colors.flowerCore

  const out: Mesh[] = []
  const pushMesh = (geo: BufferGeometry, mat: MeshStandardMaterial, suffix = '') => {
    ensureClayGeometryAttributes(geo)
    const mesh = new Mesh(geo, mat)
    mesh.name = `BP_${node.id}${suffix}`
    mesh.userData.blueprintNodeId = node.id
    mesh.castShadow = true
    mesh.receiveShadow = true
    out.push(mesh)
  }

  switch (node.type) {
    case 'trunk': {
      const matSlot = node.material ?? 'bark'
      const isBirch = matSlot === 'birchBark'
      const barkHex = node.colors?.primary ?? (isBirch ? '#faf7f0' : spec.colors.bark)
      const grooveHex = node.colors?.deep ?? (isBirch ? '#cbc1b0' : spec.colors.barkGroove)
      const height = numParam(p, 'height', 1.35, 0.2, 4.5)
      const bottomRadius = numParam(p, 'bottomRadius', 0.18, 0.04, 1.2)
      const topRadius = numParam(p, 'topRadius', bottomRadius * 0.56, 0.02, 1.0)
      const rootCount = intParam(p, 'rootCount', 5, 3, 8)
      const rootSpread = numParam(p, 'rootSpread', 0.85, 0, 1.8)
      const fluteDepth = numParam(p, 'fluteDepth', isBirch ? 0.12 : 0.48, 0, 1)
      const leanX = numParam(p, 'leanX', 0, -1.5, 1.5)
      const leanZ = numParam(p, 'leanZ', 0, -1.5, 1.5)
      const midX = numParam(p, 'midX', 0, -1.0, 1.0)
      const midZ = numParam(p, 'midZ', 0, -1.0, 1.0)
      const withTopCap = boolParam(p, 'withTopCap', false)
      const twist = numParam(p, 'twist', 0.08, -1.2, 1.2)

      const res = buildFlutedRootTrunk({
        height,
        bottomRadius,
        topRadius,
        rootCount,
        rootSpread,
        rootHeight: numParam(p, 'rootHeight', withTopCap ? 0.56 : 0.28, 0.12, 0.72),
        rootRoundness: numParam(p, 'rootRoundness', 0.85, 0.5, 1.35),
        fluteDepth,
        fluteCount: Math.max(8, rootCount * 2),
        radialSegments: clamp(Math.round(22 * sub), 14, 34),
        heightSegments: clamp(Math.round(10 * sub), 6, 18),
        twist,
        lean: [leanX, leanZ],
        midCurve: [midX, midZ],
        seed,
        withTopCap,
        topBevel: numParam(p, 'topBevel', spec.stump.topBevel, 0.06, 0.24),
        closeBottom: true,
        barkColor: barkHex,
        barkGrooveColor: grooveHex,
        cutWoodColor: '#ffffff',
        aoStrength: aoStrength * (isBirch ? 0.45 : 0.80),
        topAoStrength: withTopCap ? 0 : 0.26,
      })
      if (isBirch) {
        const uv = res.barkGeometry.getAttribute('uv') as BufferAttribute | undefined
        if (uv) {
          for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.58, uv.getY(i) * 0.20)
          uv.needsUpdate = true
        }
      }
      pushMesh(res.barkGeometry, resolveMaterialSlot(mats, node.material, 'bark'))
      if (res.capGeometry) {
        pushMesh(res.capGeometry, mats.cutWood, '_Cap')
      }
      break
    }

    case 'branch': {
      const rawPts = Array.isArray(p.points) ? p.points : []
      const pts: Vector3[] = []
      for (const pt of rawPts) {
        if (Array.isArray(pt) && pt.length >= 3) {
          const x = Number(pt[0]), y = Number(pt[1]), z = Number(pt[2])
          if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
            pts.push(new Vector3(x, y, z))
          }
        }
      }
      if (pts.length < 2) {
        pts.length = 0
        pts.push(new Vector3(0, 0.8, 0), new Vector3(0.32, 1.15, 0.08), new Vector3(0.68, 1.42, 0.14))
      }
      const matSlot = node.material ?? 'bark'
      const isBirch = matSlot === 'birchBark'
      const startColor = node.colors?.primary ?? (matSlot === 'foliage' ? colMid : isBirch ? '#faf7f0' : spec.colors.bark)
      const endColor = node.colors?.secondary ?? (matSlot === 'foliage' ? colTop : startColor)
      const shadeColor = node.colors?.deep ?? (matSlot === 'foliage' ? colDeep : isBirch ? '#cbc1b0' : spec.colors.barkGroove)
      const startRadius = numParam(p, 'startRadius', 0.10, 0.015, 0.6)
      const endRadius = numParam(p, 'endRadius', startRadius * 0.52, 0.01, 0.5)
      const roundedCaps = boolParam(p, 'roundedCaps', true)

      const geo = buildBranchCollarTube({
        points: pts,
        startRadius,
        endRadius,
        collarFlare: numParam(p, 'collarFlare', 0.22, 0, 0.65),
        collarLength: numParam(p, 'collarLength', 0.24, 0.08, 0.5),
        embedDepth: numParam(p, 'embedDepth', 0.12, 0, 0.35),
        fluteDepth: numParam(p, 'fluteDepth', matSlot === 'foliage' ? 0.32 : 0.28, 0, 1),
        tubularSegments: clamp(Math.round(intParam(p, 'tubularSegments', 10, 5, 22) * sub), 6, 26),
        radialSegments: clamp(Math.round(intParam(p, 'radialSegments', 12, 6, 22) * sub), 8, 24),
        roundedCaps,
        startColor,
        endColor,
        shadeColor,
        aoStrength: aoStrength * (isBirch ? 0.45 : 0.76),
        collarAo: numParam(p, 'collarAo', 0.22, 0, 0.6),
        tipAo: numParam(p, 'tipAo', 0.18, 0, 0.6),
        seed,
      })
      pushMesh(geo, resolveMaterialSlot(mats, node.material, 'bark'))
      break
    }

    case 'sdfHull': {
      const rawLobes = Array.isArray(p.lobes) ? p.lobes : []
      const lobes: SmoothUnionLobe[] = []
      for (const item of rawLobes) {
        if (!item || typeof item !== 'object') continue
        const r = item as Record<string, unknown>
        const c = Array.isArray(r.center) && r.center.length >= 3
          ? [Number(r.center[0]) || 0, Number(r.center[1]) || 0, Number(r.center[2]) || 0] as [number, number, number]
          : [0, 1.4, 0] as [number, number, number]
        const rad = Array.isArray(r.radii) && r.radii.length >= 3
          ? [
              clamp(Number(r.radii[0]) || 0.35, 0.06, 2.5),
              clamp(Number(r.radii[1]) || 0.32, 0.06, 2.5),
              clamp(Number(r.radii[2]) || 0.35, 0.06, 2.5),
            ] as [number, number, number]
          : [0.38, 0.34, 0.38] as [number, number, number]
        lobes.push({
          center: c,
          radii: rad,
          flattenBottom: clamp(Number(r.flattenBottom) || 0, 0, 0.55),
        })
      }
      if (lobes.length === 0) {
        lobes.push(
          { center: [0, 1.65, 0], radii: [0.46, 0.40, 0.44], flattenBottom: 0.14 },
          { center: [-0.36, 1.42, 0.10], radii: [0.34, 0.30, 0.32], flattenBottom: 0.20 },
          { center: [0.38, 1.44, -0.06], radii: [0.35, 0.31, 0.33], flattenBottom: 0.20 },
        )
      }
      const smoothK = numParam(p, 'smoothK', 0.11, 0.015, 0.45)
      const resolution = clamp(Math.round(intParam(p, 'resolution', 16, 10, 26) * sub), 10, 28)
      const geo = buildSmoothUnionClayHull(lobes, {
        smoothK,
        resolution,
        smoothPasses: intParam(p, 'smoothPasses', 3, 1, 5),
        noiseAmplitude: numParam(p, 'noiseAmplitude', 0.014, 0, 0.06),
        noiseFrequency: numParam(p, 'noiseFrequency', 2.0, 0.8, 5.0),
        topColor: colTop,
        midColor: colMid,
        deepColor: colDeep,
        aoStrength,
        normalSunWeight: 0.54,
        uvScale: 0.9,
        colorVariation: 0.032,
        seed,
      })
      pushMesh(geo, resolveMaterialSlot(mats, node.material, 'foliage'))
      break
    }

    case 'coniferTier': {
      const subSpec = parseClaySpec({
        ...spec,
        mode: 'parametric',
        archetype: 'clay-pine',
        seed,
        pine: {
          tiers: intParam(p, 'tiers', spec.pine.tiers, 3, 8),
          lobes: intParam(p, 'lobes', spec.pine.lobes, 5, 12),
          droop: numParam(p, 'droop', spec.pine.droop, 0, 1),
          taper: numParam(p, 'taper', spec.pine.taper, 0.35, 1),
          lobePlumpness: numParam(p, 'lobePlumpness', spec.pine.lobePlumpness, 0.25, 1),
          boughFlare: numParam(p, 'boughFlare', spec.pine.boughFlare, 0.3, 1),
          tierGap: numParam(p, 'tierGap', spec.pine.tierGap, 0.2, 0.8),
        },
        trunk: {
          ...spec.trunk,
          height: numParam(p, 'exposedHeight', 1.0, 0.25, 3.0),
        },
        colors: {
          ...spec.colors,
          primary: colTop,
          secondary: colMid,
          deep: colDeep,
        },
      })
      const geo = buildConiferCanopyGeometry(subSpec)
      pushMesh(geo, resolveMaterialSlot(mats, node.material, 'foliage'))
      break
    }

    case 'cypressBody': {
      const profile = strParam(p, 'profile', 'flame') === 'column' ? 'column' : 'flame'
      const geo = buildCypressBodyGeometry({
        height: numParam(p, 'height', 1.9, 0.35, 4.2),
        maxRadius: numParam(p, 'maxRadius', 0.45, 0.08, 1.4),
        baseY: numParam(p, 'baseY', 0.0, -1.0, 3.0),
        ribCount: intParam(p, 'ribCount', 8, 5, 14),
        twist: numParam(p, 'twist', 0.18, -1.0, 1.0),
        dimpleStrength: numParam(p, 'dimpleStrength', 0.22, 0, 1),
        aoStrength,
        subdivision: spec.material.subdivision,
        topColor: colTop,
        midColor: colMid,
        deepColor: colDeep,
        profile,
        seed,
      })
      pushMesh(geo, resolveMaterialSlot(mats, node.material, 'foliage'))
      break
    }

    case 'leafCluster': {
      const style = strParam(p, 'style', 'palm')
      const count = intParam(p, 'count', style === 'palm' ? 9 : 12, 2, 36)
      const length = numParam(p, 'length', style === 'palm' ? 0.92 : 0.42, 0.08, 2.2)
      const width = numParam(p, 'width', style === 'palm' ? 0.22 : 0.12, 0.03, 0.75)
      const thickness = numParam(p, 'thickness', 0.56, 0.22, 1.0)
      const arch = numParam(p, 'arch', style === 'palm' ? 0.72 : 0.38, 0.02, 1.15)
      const spreadRadius = numParam(p, 'spreadRadius', style === 'palm' ? 0.04 : 0.08, 0, 0.8)
      const tilt = numParam(p, 'tilt', style === 'palm' ? 0.62 : 0.36, 0.02, 1.45)
      const leafShapeRaw = strParam(p, 'leafShape', style === 'palm' ? 'blade' : 'teardrop')
      const leafShape: 'blade' | 'teardrop' = leafShapeRaw === 'teardrop' ? 'teardrop' : 'blade'
      const rand = mulberry32(seed * 271 + 19)
      const lSeg = clamp(Math.round(11 * sub), 7, 16)
      const rSeg = clamp(Math.round(8 * sub), 6, 12)
      const parts: BufferGeometry[] = []

      // Compact central cushion hub so leaf cluster stays grounded and cohesive
      const hubR = Math.max(0.035, Math.min(0.14, width * 0.48))
      const hub = buildClayPuff({
        radius: hubR,
        scale: [1.0, 0.62, 1.0],
        widthSegments: 10,
        heightSegments: 7,
        seed: seed + 5,
        warpAmplitude: 0.02,
        colorHex: colDeep,
      })
      shadeClayPuffLinear(hub, colMid, colDeep, adjustHex(colDeep, 0.78), aoStrength)
      parts.push(hub)

      const tiers = style === 'palm' || style === 'rosette' ? 2 : 1
      for (let i = 0; i < count; i++) {
        const tierIdx = tiers === 2 && i >= Math.ceil(count * 0.55) ? 1 : 0
        const az = (i / count) * Math.PI * 2 + tierIdx * (Math.PI / count) + (rand() - 0.5) * 0.16
        const dx = Math.cos(az)
        const dz = Math.sin(az)
        const lenI = length * (tierIdx === 1 ? 0.78 : 1.0) * lerp(0.92, 1.08, rand())
        const widI = width * (tierIdx === 1 ? 0.86 : 1.0) * lerp(0.93, 1.07, rand())
        const tiltI = clamp(tilt * (tierIdx === 1 ? 0.52 : 1.0) + (rand() - 0.5) * 0.12, 0.05, 1.42)
        const archI = clamp(arch * (tierIdx === 1 ? 0.82 : 1.05), 0.05, 1.15)

        const lGeo = buildInflated3DLeaf({
          length: lenI,
          width: widI,
          thickness: clamp(0.36 + thickness * 0.48, 0.36, 0.90),
          shape: leafShape,
          arch: archI,
          twist: (rand() - 0.5) * 0.18,
          midribStrength: style === 'palm' ? 0.34 : 0.24,
          lengthSegments: lSeg,
          radialSegments: rSeg,
          baseColor: colDeep,
          midColor: colMid,
          tipColor: colTop,
          aoStrength: aoStrength * 0.85,
        })
        const rootPos = new Vector3(dx * spreadRadius, tierIdx * hubR * 0.38, dz * spreadRadius)
        const growDir = new Vector3(dx * Math.sin(tiltI), Math.cos(tiltI), dz * Math.sin(tiltI)).normalize()
        const archHint = new Vector3(dx, style === 'palm' ? -0.62 : -0.32, dz).normalize()
        lGeo.applyMatrix4(buildLeafMatrix(rootPos, growDir, archHint))
        parts.push(lGeo)
      }

      const merged = mergeClayGeometries(parts)
      for (const g of parts) g.dispose()
      pushMesh(merged, resolveMaterialSlot(mats, node.material, 'foliage'))
      break
    }

    case 'flowerScatter': {
      const kind = strParam(p, 'kind', 'flower') === 'berry' ? 'berry' : 'flower'
      const distribution = strParam(p, 'distribution', 'dome')
      const count = intParam(p, 'count', 10, 1, 48)
      const itemR = numParam(p, 'radius', kind === 'berry' ? 0.075 : 0.095, 0.025, 0.32)
      const petalCount = intParam(p, 'petalCount', spec.flowers.petalCount, 4, 7)
      const spreadR = numParam(p, 'spreadRadius', 0.42, 0.02, 2.2)
      const spreadH = numParam(p, 'spreadHeight', 0.28, 0.0, 2.0)
      const rand = mulberry32(seed * 359 + 11)

      const petalHex = node.colors?.primary ?? (kind === 'berry' ? spec.colors.berry : spec.colors.flowerPetal)
      const coreHex = colAccent
      const petalShade = adjustHex(petalHex, 0.78)
      const coreShade = adjustHex(coreHex, 0.72)

      const placements: Array<{ pos: Vector3; normal: Vector3 }> = []
      const explicitPts = Array.isArray(p.points) ? p.points : []
      if (explicitPts.length > 0) {
        for (const pt of explicitPts) {
          if (Array.isArray(pt) && pt.length >= 3) {
            const x = Number(pt[0]) || 0
            const y = Number(pt[1]) || 0
            const z = Number(pt[2]) || 0
            const n = new Vector3(x, Math.max(0.25, y), z).normalize()
            placements.push({ pos: new Vector3(x, y, z), normal: n })
          }
        }
      } else {
        const golden = Math.PI * (3 - Math.sqrt(5))
        for (let i = 0; i < count; i++) {
          const f = (i + 0.5) / count
          if (distribution === 'ring') {
            const ang = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.2
            const r = spreadR * lerp(0.82, 1.06, rand())
            const pos = new Vector3(Math.cos(ang) * r, (rand() - 0.5) * spreadH * 0.3, Math.sin(ang) * r)
            placements.push({ pos, normal: new Vector3(Math.cos(ang) * 0.5, 0.85, Math.sin(ang) * 0.5).normalize() })
          } else {
            const yFrac = distribution === 'sphere' ? lerp(-0.55, 0.96, f) : lerp(0.18, 0.98, f)
            const ringScale = Math.sqrt(Math.max(0.02, 1 - yFrac * yFrac))
            const ang = i * golden + rand() * 0.25
            const pos = new Vector3(
              Math.cos(ang) * ringScale * spreadR,
              yFrac * Math.max(0.08, spreadH),
              Math.sin(ang) * ringScale * spreadR,
            )
            const normal = new Vector3(
              Math.cos(ang) * ringScale,
              Math.max(0.15, yFrac),
              Math.sin(ang) * ringScale,
            ).normalize()
            placements.push({ pos, normal })
          }
        }
      }

      const geos: BufferGeometry[] = []
      const qAlign = new Quaternion()
      const mXf = new Matrix4()
      const sOne = new Vector3(1, 1, 1)

      for (let i = 0; i < placements.length; i++) {
        const { pos, normal } = placements[i]
        const r = itemR * lerp(0.86, 1.14, rand())
        if (kind === 'berry') {
          const bGeo = buildClayPuff({
            radius: r,
            scale: [1.0, lerp(0.92, 1.08, rand()), 1.0],
            widthSegments: clamp(Math.round(14 * sub), 8, 18),
            heightSegments: clamp(Math.round(10 * sub), 6, 14),
            seed: seed + i * 29,
            warpAmplitude: 0.02,
            colorHex: petalHex,
          })
          shadeClayPuffLinear(bGeo, adjustHex(petalHex, 1.14, 0.03), petalHex, adjustHex(petalHex, 0.56), aoStrength)
          bGeo.translate(pos.x, pos.y, pos.z)
          geos.push(bGeo)
        } else {
          const fGeo = buildSculptedClayDaisy({
            radius: r,
            petalCount,
            petalColor: petalHex,
            petalShadeColor: petalShade,
            coreColor: coreHex,
            coreShadeColor: coreShade,
            seed: seed + i * 31,
            sub: sub * 0.9,
          })
          qAlign.setFromUnitVectors(UP, normal)
          qAlign.premultiply(new Quaternion().setFromAxisAngle(normal, rand() * Math.PI * 2))
          mXf.compose(pos, qAlign, sOne)
          fGeo.applyMatrix4(mXf)
          geos.push(fGeo)
        }
      }

      if (geos.length > 0) {
        const merged = mergeClayGeometries(geos)
        for (const g of geos) g.dispose()
        pushMesh(merged, resolveMaterialSlot(mats, node.material, kind === 'berry' ? 'berry' : 'flower'))
      }
      break
    }

    case 'log': {
      const barkHex = node.colors?.primary ?? spec.colors.bark
      const grooveHex = node.colors?.deep ?? spec.colors.barkGroove
      const radius = numParam(p, 'radius', 0.22, 0.05, 0.7)
      const res = buildClayLogGeo({
        length: numParam(p, 'length', 1.1, 0.3, 3.0),
        radius,
        taper: numParam(p, 'taper', 0.95, 0.7, 1.1),
        fluteDepth: numParam(p, 'fluteDepth', 0.45, 0, 1),
        fluteCount: intParam(p, 'fluteCount', 10, 5, 16),
        endBevel: numParam(p, 'endBevel', 0.14, 0.06, 0.24),
        bend: numParam(p, 'bend', 0.02, -0.15, 0.15),
        radialSegments: clamp(Math.round(24 * sub), 14, 36),
        lengthSegments: clamp(Math.round(10 * sub), 6, 18),
        withKnotStub: boolParam(p, 'withKnotStub', true),
        knotOffset: numParam(p, 'knotOffset', 0.2, -0.4, 0.4),
        knotAngle: numParam(p, 'knotAngle', 0.35, -3.14, 3.14),
        knotLength: radius * 0.62,
        knotRadius: radius * 0.28,
        barkColor: barkHex,
        barkGrooveColor: grooveHex,
        cutWoodColor: '#ffffff',
        aoStrength,
        seed,
      })
      pushMesh(res.barkGeometry, resolveMaterialSlot(mats, node.material, 'bark'))
      pushMesh(res.capGeometry, mats.cutWood, '_Caps')
      break
    }

    case 'pebble': {
      const stoneHex = node.colors?.primary ?? spec.colors.stone
      const geo = buildClayPuff({
        radius: numParam(p, 'radius', 0.24, 0.04, 1.4),
        scale: [
          numParam(p, 'scaleX', 1.12, 0.4, 2.2),
          numParam(p, 'scaleY', 0.68, 0.25, 1.8),
          numParam(p, 'scaleZ', 0.96, 0.4, 2.2),
        ],
        widthSegments: clamp(Math.round(18 * sub), 10, 28),
        heightSegments: clamp(Math.round(12 * sub), 8, 20),
        seed,
        warpAmplitude: numParam(p, 'warpAmplitude', 0.045, 0, 0.16),
        flattenBottom: numParam(p, 'flattenBottom', 0.48, 0, 0.65),
        colorHex: stoneHex,
      })
      shadeClayPuffLinear(
        geo,
        node.colors?.secondary ?? adjustHex(stoneHex, 1.12, 0.03),
        stoneHex,
        node.colors?.deep ?? adjustHex(stoneHex, 0.58),
        aoStrength,
      )
      pushMesh(geo, resolveMaterialSlot(mats, node.material, 'stone'))
      break
    }

    case 'mushroom': {
      const stalkH = numParam(p, 'stalkHeight', 0.36, 0.08, 2.6)
      const stalkR = numParam(p, 'stalkRadius', 0.095, 0.025, 0.65)
      const capR = numParam(p, 'capRadius', 0.24, 0.05, 1.6)
      const capH = numParam(p, 'capHeight', capR * 0.76, 0.04, 1.2)
      const leanX = numParam(p, 'leanX', -0.02, -0.6, 0.6)
      const leanZ = numParam(p, 'leanZ', 0.01, -0.6, 0.6)
      const tiltX = numParam(p, 'tiltX', 0.05, -0.6, 0.6)
      const tiltZ = numParam(p, 'tiltZ', 0.06, -0.6, 0.6)
      const spots = intParam(p, 'spots', 0, 0, 14)

      const stalkPts = [
        new Vector3(0, stalkR * 0.2, 0),
        new Vector3(leanX * 0.4, stalkH * 0.45, leanZ * 0.4),
        new Vector3(leanX * 0.85, stalkH * 0.82, leanZ * 0.85),
        new Vector3(leanX, stalkH + capH * 0.22, leanZ),
      ]
      const stalkGeo = buildClayTube({
        points: stalkPts,
        startRadius: stalkR,
        endRadius: stalkR * 0.72,
        tubularSegments: clamp(Math.round(12 * sub), 8, 18),
        radialSegments: clamp(Math.round(16 * sub), 10, 24),
        roundedCaps: true,
        startColor: node.colors?.deep ?? '#dcd5cc',
        endColor: node.colors?.secondary ?? '#ffffff',
        shadeColor: '#a89f96',
        aoStrength: aoStrength * 0.60,
      })
      pushMesh(stalkGeo, mats.mushroomStalk, '_Stalk')

      const capGeo = buildClayMushroomCapGeo({
        radius: capR,
        height: capH,
        radialSegments: clamp(Math.round(28 * sub), 16, 40),
        aoStrength,
        seed,
      })
      // If caller specified custom cap hex color, tint cap vertex colors cleanly
      if (node.colors?.primary) {
        const [tr, tg, tb] = hexToLinearRgb(node.colors.primary)
        const cAttr = capGeo.getAttribute('color') as BufferAttribute
        for (let i = 0; i < cAttr.count; i++) {
          cAttr.setXYZ(i, clamp01(cAttr.getX(i) * tr * 1.18), clamp01(cAttr.getY(i) * tg * 1.18), clamp01(cAttr.getZ(i) * tb * 1.18))
        }
        cAttr.needsUpdate = true
      }
      capGeo.rotateX(tiltX)
      capGeo.rotateZ(tiltZ)
      capGeo.translate(leanX, stalkH - capH * 0.06, leanZ)
      pushMesh(capGeo, node.colors?.primary ? mats.flower : mats.mushroomCap, '_Cap')

      // Optional iconic cream-white clay polka spots nestled flush on the mushroom dome!
      if (spots > 0) {
        const spotGeos: BufferGeometry[] = []
        const rand = mulberry32(seed * 919 + 7)
        const golden = Math.PI * (3 - Math.sqrt(5))
        const spotHex = node.colors?.accent ?? '#faf4e6'
        const capMat = new Matrix4().makeTranslation(leanX, stalkH - capH * 0.06, leanZ)
          .multiply(new Matrix4().makeRotationFromEuler(new Euler(tiltX, 0, tiltZ, 'XYZ')))
        for (let i = 0; i < spots; i++) {
          const f = (i + 0.45) / spots
          const polar = lerp(0.24, 1.05, f)
          const az = i * golden + rand() * 0.2
          const sr = capR * Math.sin(polar) * 0.96
          const sy = capH * (0.22 + 0.78 * Math.cos(polar))
          const spotR = capR * lerp(0.10, 0.165, rand())
          const sGeo = buildClayPuff({
            radius: spotR,
            scale: [1.0, 0.42, 1.0],
            widthSegments: 10,
            heightSegments: 7,
            seed: seed + i * 23,
            warpAmplitude: 0.02,
            colorHex: spotHex,
          })
          shadeClayPuffLinear(sGeo, '#ffffff', spotHex, adjustHex(spotHex, 0.84), aoStrength * 0.5)
          const nDir = new Vector3(Math.cos(az) * Math.sin(polar), Math.cos(polar) * 0.85, Math.sin(az) * Math.sin(polar)).normalize()
          const q = new Quaternion().setFromUnitVectors(UP, nDir)
          const localM = new Matrix4().compose(new Vector3(Math.cos(az) * sr, sy, Math.sin(az) * sr), q, new Vector3(1, 1, 1))
          sGeo.applyMatrix4(capMat.clone().multiply(localM))
          spotGeos.push(sGeo)
        }
        const mergedSpots = mergeClayGeometries(spotGeos)
        for (const g of spotGeos) g.dispose()
        pushMesh(mergedSpots, mats.flower, '_Spots')
      }
      break
    }
  }

  return out
}

export interface BlueprintNodeSnapshot {
  id: string
  type: ClayPrimitiveType
  label: string
  visible: boolean
  position: [number, number, number]
  rotation: [number, number, number]
  scale: [number, number, number]
  center: [number, number, number]
}

/**
 * Builds a complete watertight matte-clay 3D asset strictly from a declarative
 * `ClayBlueprintSpec` (zero hardcoded preset logic — pure Agent/User primitive graph!).
 */
export function buildClayBlueprint(spec: ClayAssetSpec, materials?: ClayMaterialSet): Group {
  const mats = materials ?? createClayMaterialSet(spec)
  const bp = spec.blueprint ?? extractPresetBlueprint({ ...spec, mode: 'parametric' })
  const group = new Group()
  group.name = `ClayBlueprint_${bp.name.replace(/\s+/g, '_')}`
  group.userData.clayMode = 'blueprint'
  group.userData.clayBlueprintName = bp.name

  const nodeSnapshots: BlueprintNodeSnapshot[] = []
  const nodeMeshes = new Map<string, Mesh[]>()

  for (let i = 0; i < bp.nodes.length; i++) {
    const node = bp.nodes[i]
    const visible = node.visible !== false
    if (visible) {
      const meshes = buildSinglePrimitive(node, spec, mats, i)
      const xf = buildNodeTransformMatrix(node)
      for (const m of meshes) {
        m.geometry.applyMatrix4(xf)
        weldSeamlessNormals(m.geometry as BufferGeometry)
        m.geometry.computeBoundingBox()
        m.geometry.computeBoundingSphere()
        group.add(m)
      }
      nodeMeshes.set(node.id, meshes)
    }
    nodeSnapshots.push({
      id: node.id,
      type: node.type,
      label: node.label ?? node.id,
      visible,
      position: node.position ? [...node.position] : [0, 0, 0],
      rotation: node.rotation ? [...node.rotation] : [0, 0, 0],
      scale: node.scale ? [...node.scale] : [1, 1, 1],
      center: node.position ? [...node.position] : [0, 0.5, 0],
    })
  }

  // Fallback safeguard if user deleted/hid every node so WebGL viewport never crashes
  if (group.children.length === 0) {
    const fallbackGeo = buildClayPuff({ radius: 0.35, seed: spec.seed, colorHex: spec.colors.primary })
    shadeClayPuffLinear(fallbackGeo, spec.colors.primary, spec.colors.secondary, spec.colors.deep, spec.material.aoStrength)
    ensureClayGeometryAttributes(fallbackGeo)
    const m = new Mesh(fallbackGeo, mats.foliage)
    m.name = 'BP_EmptyFallback'
    group.add(m)
  }

  // Uniform scale & exact grounding to y = 0
  const s = clamp(Number.isFinite(spec.scale) ? spec.scale : 1, 0.25, 3.0)
  let minY = Infinity
  group.traverse(obj => {
    if (obj instanceof Mesh) {
      const g = obj.geometry as BufferGeometry
      if (Math.abs(s - 1) > 1e-6) g.scale(s, s, s)
      ensureClayGeometryAttributes(g)
      g.computeBoundingBox()
      if (g.boundingBox && Number.isFinite(g.boundingBox.min.y)) {
        if (g.boundingBox.min.y < minY) minY = g.boundingBox.min.y
      }
    }
  })
  const dy = Number.isFinite(minY) && Math.abs(minY) > 1e-7 ? -minY : 0
  if (Math.abs(dy) > 1e-7) {
    group.traverse(obj => {
      if (obj instanceof Mesh) {
        const g = obj.geometry as BufferGeometry
        g.translate(0, dy, 0)
        g.computeBoundingBox()
        g.computeBoundingSphere()
      }
    })
  }

  // Compute exact world center per blueprint node for 3D gizmo picking & MCP introspection
  const tmpBox = new Box3()
  const tmpCenter = new Vector3()
  for (const snap of nodeSnapshots) {
    const meshes = nodeMeshes.get(snap.id)
    if (meshes && meshes.length > 0) {
      tmpBox.makeEmpty()
      for (const m of meshes) {
        const g = m.geometry as BufferGeometry
        if (!g.boundingBox) g.computeBoundingBox()
        if (g.boundingBox) tmpBox.union(g.boundingBox)
      }
      if (!tmpBox.isEmpty()) {
        tmpBox.getCenter(tmpCenter)
        snap.center = [tmpCenter.x, tmpCenter.y, tmpCenter.z]
      }
    }
  }

  group.userData.clayBlueprintNodes = nodeSnapshots
  groundObjectToZero(group)
  return group
}

// ============================================================================
// One-Click Preset -> Declarative Blueprint Unpacker (Works on ALL 23 Presets!)
// ============================================================================

/**
 * Unpacks ANY parametric ClayAssetSpec preset into an explicit, human- & Agent-editable
 * `ClayBlueprintSpec` composed of the 10 standard clay primitives so users/Agents can
 * freely rearrange, recolor, duplicate, delete, or mix primitives from any species.
 */
export function extractPresetBlueprint(rawSpec: ClayAssetSpec): ClayBlueprintSpec {
  const spec = parseClaySpec({ ...rawSpec, mode: 'parametric' })
  const arch = spec.archetype
  const nodes: ClayBlueprintNode[] = []

  const barkSlot: ClayMaterialSlot =
    spec.style.barkType === 'birch' || (spec.style.barkType === 'auto' && arch === 'clay-birch')
      ? 'birchBark'
      : spec.style.barkType === 'smooth'
        ? 'smoothBark'
        : 'bark'

  if (arch === 'clay-pine') {
    const skel = generateConiferSkeleton(spec)
    nodes.push({
      id: 'trunk_main',
      type: 'trunk',
      label: '板根松树干',
      material: barkSlot,
      colors: { primary: spec.colors.bark, deep: spec.colors.barkGroove },
      params: {
        height: Number(skel.trunkHeight.toFixed(3)),
        bottomRadius: Number(skel.trunkBaseRadius.toFixed(3)),
        topRadius: Number(skel.trunkTopRadius.toFixed(3)),
        rootCount: spec.trunk.rootCount,
        rootSpread: spec.trunk.rootSpread,
        fluteDepth: spec.trunk.fluteDepth,
        leanX: Number(skel.lean[0].toFixed(3)),
        leanZ: Number(skel.lean[1].toFixed(3)),
      },
    })
    nodes.push({
      id: 'pine_crown',
      type: 'coniferTier',
      label: '层叠凹槽松裙',
      material: 'foliage',
      colors: { primary: spec.colors.primary, secondary: spec.colors.secondary, deep: spec.colors.deep },
      params: {
        tiers: spec.pine.tiers,
        lobes: spec.pine.lobes,
        droop: spec.pine.droop,
        taper: spec.pine.taper,
        lobePlumpness: spec.pine.lobePlumpness,
        boughFlare: spec.pine.boughFlare,
        tierGap: spec.pine.tierGap,
        exposedHeight: spec.trunk.height,
      },
    })
  } else if (arch === 'clay-cypress') {
    nodes.push({
      id: 'trunk_main',
      type: 'trunk',
      label: '柏树短干',
      material: barkSlot,
      colors: { primary: spec.colors.bark, deep: spec.colors.barkGroove },
      params: {
        height: Number((spec.trunk.height * 0.44 + 0.24).toFixed(3)),
        bottomRadius: spec.trunk.radius,
        topRadius: Number((spec.trunk.radius * 0.72).toFixed(3)),
        rootCount: spec.trunk.rootCount,
        rootSpread: spec.trunk.rootSpread,
        fluteDepth: spec.trunk.fluteDepth,
      },
    })
    nodes.push({
      id: 'cypress_spire',
      type: 'cypressBody',
      label: '火焰棱纹柏柱',
      material: 'foliage',
      colors: { primary: spec.colors.primary, secondary: spec.colors.secondary, deep: spec.colors.deep },
      params: {
        height: 2.1,
        maxRadius: 0.54,
        baseY: Number((spec.trunk.height * 0.44).toFixed(3)),
        ribCount: spec.pine.lobes,
        twist: spec.style.cypressTwist,
        dimpleStrength: spec.canopy.dimpleStrength,
        profile: 'flame',
      },
    })
  } else if (
    arch === 'clay-oak' ||
    arch === 'clay-spreading' ||
    arch === 'clay-linden' ||
    arch === 'clay-birch' ||
    arch === 'clay-autumn-tree'
  ) {
    const modeMap = {
      'clay-oak': 'oak',
      'clay-spreading': 'spreading',
      'clay-linden': 'linden',
      'clay-birch': 'birch',
      'clay-autumn-tree': 'autumn',
    } as const
    const skel = generateBroadleafSkeleton(spec, modeMap[arch])
    nodes.push({
      id: 'trunk_main',
      type: 'trunk',
      label: '主干与板根',
      material: barkSlot,
      colors: { primary: spec.colors.bark, deep: spec.colors.barkGroove },
      params: {
        height: Number(skel.trunkHeight.toFixed(3)),
        bottomRadius: Number(skel.trunkBaseRadius.toFixed(3)),
        topRadius: Number(skel.trunkTopRadius.toFixed(3)),
        rootCount: spec.trunk.rootCount,
        rootSpread: spec.trunk.rootSpread,
        fluteDepth: spec.trunk.fluteDepth,
        leanX: Number(skel.lean[0].toFixed(3)),
        leanZ: Number(skel.lean[1].toFixed(3)),
        midX: Number(skel.midCurve[0].toFixed(3)),
        midZ: Number(skel.midCurve[1].toFixed(3)),
      },
    })
    for (const br of skel.branches) {
      nodes.push({
        id: `br_${br.id}`,
        type: 'branch',
        label: br.level === 1 ? `主枝 ${br.id}` : `侧枝 ${br.id}`,
        material: barkSlot,
        colors: { primary: spec.colors.bark, deep: spec.colors.barkGroove },
        params: {
          points: br.points.map(pt => [Number(pt.x.toFixed(3)), Number(pt.y.toFixed(3)), Number(pt.z.toFixed(3))]),
          startRadius: Number(br.startRadius.toFixed(3)),
          endRadius: Number(br.endRadius.toFixed(3)),
          roundedCaps: false,
        },
      })
    }
    // Group crown anchors into one sdfHull node per hullGroupId
    const hullGroups = new Map<string, typeof skel.crownAnchors>()
    for (const a of skel.crownAnchors) {
      const list = hullGroups.get(a.hullGroupId) ?? []
      list.push(a)
      hullGroups.set(a.hullGroupId, list)
    }
    let hullIdx = 0
    for (const [gId, anchors] of hullGroups) {
      hullIdx++
      nodes.push({
        id: `hull_${gId}`,
        type: 'sdfHull',
        label: hullGroups.size === 1 ? '一体融合树冠' : `融合云团 #${hullIdx}`,
        material: 'foliage',
        colors: { primary: spec.colors.primary, secondary: spec.colors.secondary, deep: spec.colors.deep },
        params: {
          smoothK: Number((spec.canopy.fusionSmoothness * 1.45).toFixed(3)),
          resolution: hullGroups.size === 1 ? 18 : 13,
          lobes: anchors.map(a => ({
            center: [Number(a.center.x.toFixed(3)), Number(a.center.y.toFixed(3)), Number(a.center.z.toFixed(3))],
            radii: [
              Number(a.radius.toFixed(3)),
              Number((a.radius * a.flatness).toFixed(3)),
              Number((a.radius * a.aspectZ).toFixed(3)),
            ],
            flattenBottom: Number(a.flattenBottom.toFixed(2)),
          })),
        },
      })
    }
  } else if (arch === 'clay-stump') {
    nodes.push({
      id: 'stump_main',
      type: 'trunk',
      label: '年轮树桩',
      material: barkSlot,
      colors: { primary: spec.colors.bark, deep: spec.colors.barkGroove },
      params: {
        height: spec.trunk.height,
        bottomRadius: spec.trunk.radius,
        topRadius: Number((spec.trunk.radius * 0.88).toFixed(3)),
        rootCount: spec.trunk.rootCount,
        rootSpread: spec.trunk.rootSpread,
        fluteDepth: spec.trunk.fluteDepth,
        withTopCap: true,
        topBevel: spec.stump.topBevel,
      },
    })
  } else if (arch === 'clay-log' || arch === 'clay-log-pile') {
    const layers = arch === 'clay-log' ? 1 : spec.style.woodLayers
    const r = arch === 'clay-log' ? spec.trunk.radius : clamp(spec.trunk.radius, 0.1, 0.22)
    const len = arch === 'clay-log' ? spec.trunk.height : clamp(spec.trunk.height, 0.65, 1.35)
    let idx = 0
    for (let row = 0; row < layers; row++) {
      const cnt = layers - row
      for (let col = 0; col < cnt; col++) {
        idx++
        nodes.push({
          id: `log_${idx}`,
          type: 'log',
          label: `年轮原木 #${idx}`,
          position: [0, Number((row * r * 1.66).toFixed(3)), Number(((col - (cnt - 1) * 0.5) * r * 1.98).toFixed(3))],
          rotation: [0, -0.58, 0],
          material: barkSlot,
          colors: { primary: spec.colors.bark, deep: spec.colors.barkGroove },
          params: { length: len, radius: r, fluteDepth: spec.trunk.fluteDepth, withKnotStub: idx === 1 || row === layers - 1 },
        })
      }
    }
  } else if (arch === 'clay-mushrooms') {
    const cnt = clamp(spec.style.mushroomCount, 1, 6)
    const cs = spec.style.mushroomCapScale
    const coords: Array<[number, number, number]> = [
      [-0.1, 0, 1.0],
      [0.22, 0.08, 0.56],
      [-0.31, -0.03, 0.42],
      [0.12, -0.22, 0.66],
      [-0.2, 0.22, 0.48],
      [0.34, -0.08, 0.38],
    ]
    for (let i = 0; i < cnt; i++) {
      const [x, z, sc] = coords[i]
      nodes.push({
        id: `mushroom_${i + 1}`,
        type: 'mushroom',
        label: `林地蘑菇 #${i + 1}`,
        position: [x, 0, z],
        params: {
          stalkHeight: Number((0.34 * sc).toFixed(3)),
          stalkRadius: Number((0.092 * sc).toFixed(3)),
          capRadius: Number((0.22 * sc * cs).toFixed(3)),
          capHeight: Number((0.17 * sc * cs).toFixed(3)),
          spots: 0,
        },
      })
    }
  } else if (arch === 'clay-pebbles' || arch === 'clay-moss-mound') {
    const cnt = clamp(spec.pebbles.count, 1, 7)
    for (let i = 0; i < cnt; i++) {
      const ang = (i / Math.max(1, cnt)) * Math.PI * 2
      const dist = i === 0 ? 0 : 0.34
      const r = i === 0 ? 0.30 : 0.17
      nodes.push({
        id: `pebble_${i + 1}`,
        type: 'pebble',
        label: `圆润卵石 #${i + 1}`,
        position: [Number((Math.cos(ang) * dist).toFixed(3)), 0, Number((Math.sin(ang) * dist).toFixed(3))],
        material: 'stone',
        colors: { primary: spec.colors.stone },
        params: { radius: r, scaleX: 1.15, scaleY: spec.pebbles.flatness, scaleZ: 0.96, flattenBottom: 0.5 },
      })
    }
    if (arch === 'clay-moss-mound') {
      nodes.push({
        id: 'moss_cap',
        type: 'sdfHull',
        label: '苔藓软垫',
        material: 'foliage',
        colors: { primary: spec.colors.primary, secondary: spec.colors.secondary, deep: spec.colors.deep },
        params: {
          smoothK: 0.08,
          resolution: 16,
          lobes: [
            { center: [-0.04, 0.32, 0.04], radii: [0.26, 0.16, 0.24], flattenBottom: 0.35 },
            { center: [0.18, 0.24, 0.14], radii: [0.18, 0.12, 0.16], flattenBottom: 0.35 },
          ],
        },
      })
    }
  } else if (arch === 'clay-blossom-bush' || arch === 'clay-round-bush' || arch === 'clay-yellow-bush') {
    nodes.push({
      id: 'bush_hull',
      type: 'sdfHull',
      label: '圆润灌木体',
      material: 'foliage',
      colors: { primary: spec.colors.primary, secondary: spec.colors.secondary, deep: spec.colors.deep },
      params: {
        smoothK: 0.10,
        resolution: 18,
        lobes: [
          { center: [0, 0.36, 0], radii: [0.42, 0.34, 0.40], flattenBottom: 0.32 },
          { center: [-0.30, 0.24, 0.16], radii: [0.28, 0.24, 0.28], flattenBottom: 0.40 },
          { center: [0.30, 0.24, 0.14], radii: [0.28, 0.24, 0.27], flattenBottom: 0.40 },
          { center: [0.02, 0.26, -0.28], radii: [0.30, 0.25, 0.28], flattenBottom: 0.38 },
          { center: [0, 0.56, 0.02], radii: [0.26, 0.23, 0.25], flattenBottom: 0.0 },
        ],
      },
    })
    if (arch !== 'clay-round-bush' && spec.flowers.density > 0.02) {
      nodes.push({
        id: 'bush_flowers',
        type: 'flowerScatter',
        label: '3D 灌木花朵',
        position: [0, 0.30, 0],
        material: 'flower',
        colors: { primary: spec.colors.flowerPetal, accent: spec.colors.flowerCore },
        params: {
          kind: 'flower',
          distribution: 'dome',
          count: clamp(Math.round(spec.flowers.density * 18), 4, 24),
          radius: Number((0.085 * spec.flowers.size).toFixed(3)),
          petalCount: spec.flowers.petalCount,
          spreadRadius: 0.52,
          spreadHeight: 0.42,
        },
      })
    }
  } else {
    // Grass / Rosette / Cattails / Fern / Sprout / Diorama -> rich editable leafCluster + companion props
    nodes.push({
      id: 'plant_leaves',
      type: 'leafCluster',
      label: '3D 饱满叶簇',
      material: 'foliage',
      colors: { primary: spec.colors.primary, secondary: spec.colors.secondary, deep: spec.colors.deep },
      params: {
        style: arch === 'clay-rosette' ? 'rosette' : 'grass',
        count: spec.foliage.bladeCount,
        length: arch === 'clay-sprout' ? 0.28 : 0.54,
        width: arch === 'clay-rosette' ? 0.16 : 0.10,
        thickness: spec.foliage.leafThickness,
        arch: 0.45,
        tilt: 0.42,
        leafShape: arch === 'clay-rosette' || arch === 'clay-sprout' ? 'teardrop' : 'blade',
      },
    })
  }

  return {
    name: `${arch} 蓝图`,
    description: `由预设 ${arch} 解包生成的可自由增删改粘土原语蓝图`,
    nodes,
  }
}

// ============================================================================
// 4 Built-In Zero-Code Blueprint Recipes (Proof of True Agent Freedom!)
// ============================================================================

export interface ClayBlueprintTemplateMeta {
  id: string
  name: string
  enName: string
  description: string
  spec: ClayAssetSpec
}

export const CLAY_BLUEPRINT_TEMPLATES: readonly ClayBlueprintTemplateMeta[] = [
  {
    id: 'sakura-tree',
    name: '🌸 粘土樱花古树',
    enName: 'Clay Sakura Tree (Zero-Code Blueprint)',
    description: '纯声明式原语蓝图零代码搭建：弯弓暖棕树干 + 5 根展枝 + 3 团粉白 SDF 樱花云冠 + 3D 花朵 + 树底鹅卵石与双生小蘑菇。',
    spec: parseClaySpec({
      archetype: 'clay-spreading',
      mode: 'blueprint',
      seed: 520,
      material: { roughness: 0.82, aoStrength: 0.78, microGrain: 0.42, subdivision: 'medium' },
      colors: {
        primary: '#ffe1ec',
        secondary: '#f2a4c0',
        deep: '#be6284',
        bark: '#6b4634',
        barkGroove: '#43281d',
        flowerPetal: '#fff8fb',
        flowerCore: '#f6c945',
        stone: '#8f9296',
      },
      blueprint: {
        name: '粘土樱花古树',
        description: 'Zero-code blueprint: smooth curved trunk, 5 arched boughs, 3 fused sakura SDF clouds, 3D blossoms & forest floor accents.',
        nodes: [
          {
            id: 'sakura_trunk',
            type: 'trunk',
            label: '弯弓樱木主干',
            material: 'bark',
            colors: { primary: '#6f4835', deep: '#42271b' },
            params: { height: 1.52, bottomRadius: 0.175, topRadius: 0.095, rootCount: 6, rootSpread: 1.05, fluteDepth: 0.46, leanX: 0.16, leanZ: 0.04, midX: -0.18, midZ: -0.04 },
          },
          {
            id: 'sakura_b1',
            type: 'branch',
            label: '左展主枝',
            material: 'bark',
            colors: { primary: '#6f4835', deep: '#42271b' },
            params: { points: [[-0.08, 0.92, 0.0], [-0.42, 1.16, 0.08], [-0.74, 1.34, 0.12]], startRadius: 0.092, endRadius: 0.044, roundedCaps: false },
          },
          {
            id: 'sakura_b2',
            type: 'branch',
            label: '右展主枝',
            material: 'bark',
            colors: { primary: '#6f4835', deep: '#42271b' },
            params: { points: [[0.06, 1.08, -0.02], [0.46, 1.28, -0.06], [0.78, 1.44, -0.05]], startRadius: 0.088, endRadius: 0.042, roundedCaps: false },
          },
          {
            id: 'sakura_b3',
            type: 'branch',
            label: '前倾侧枝',
            material: 'bark',
            colors: { primary: '#6f4835', deep: '#42271b' },
            params: { points: [[0.02, 1.22, 0.02], [0.10, 1.46, 0.34], [0.16, 1.64, 0.56]], startRadius: 0.072, endRadius: 0.036, roundedCaps: false },
          },
          {
            id: 'sakura_b4',
            type: 'branch',
            label: '后托主枝',
            material: 'bark',
            colors: { primary: '#6f4835', deep: '#42271b' },
            params: { points: [[0.04, 1.26, -0.02], [-0.14, 1.52, -0.34], [-0.22, 1.70, -0.52]], startRadius: 0.072, endRadius: 0.036, roundedCaps: false },
          },
          {
            id: 'sakura_cloud_main',
            type: 'sdfHull',
            label: '主樱花云冠 (SDF)',
            material: 'foliage',
            colors: { primary: '#ffe3ee', secondary: '#f3a6c2', deep: '#be6284' },
            params: {
              smoothK: 0.14,
              resolution: 18,
              lobes: [
                { center: [0.06, 2.02, 0.02], radii: [0.56, 0.44, 0.52], flattenBottom: 0.14 },
                { center: [-0.36, 1.88, 0.12], radii: [0.44, 0.34, 0.40], flattenBottom: 0.22 },
                { center: [0.44, 1.86, -0.06], radii: [0.46, 0.35, 0.42], flattenBottom: 0.22 },
                { center: [0.14, 1.76, 0.44], radii: [0.42, 0.32, 0.38], flattenBottom: 0.24 },
                { center: [-0.18, 1.82, -0.42], radii: [0.44, 0.34, 0.40], flattenBottom: 0.20 },
              ],
            },
          },
          {
            id: 'sakura_cloud_left',
            type: 'sdfHull',
            label: '左低垂樱云 (SDF)',
            material: 'foliage',
            colors: { primary: '#ffe6f0', secondary: '#f5b0c9', deep: '#c56b8b' },
            params: {
              smoothK: 0.11,
              resolution: 14,
              lobes: [
                { center: [-0.76, 1.48, 0.12], radii: [0.38, 0.28, 0.35], flattenBottom: 0.28 },
                { center: [-0.52, 1.56, 0.26], radii: [0.28, 0.23, 0.27], flattenBottom: 0.24 },
              ],
            },
          },
          {
            id: 'sakura_cloud_right',
            type: 'sdfHull',
            label: '右伸樱云 (SDF)',
            material: 'foliage',
            colors: { primary: '#ffe4ef', secondary: '#f19fba', deep: '#ba5c7e' },
            params: {
              smoothK: 0.11,
              resolution: 14,
              lobes: [
                { center: [0.80, 1.54, -0.05], radii: [0.38, 0.28, 0.34], flattenBottom: 0.28 },
                { center: [0.58, 1.62, 0.14], radii: [0.29, 0.24, 0.28], flattenBottom: 0.22 },
              ],
            },
          },
          {
            id: 'sakura_blossoms',
            type: 'flowerScatter',
            label: '3D 樱花点缀',
            position: [0.06, 1.98, 0.02],
            material: 'flower',
            colors: { primary: '#fff9fc', accent: '#f7c948' },
            params: {
              kind: 'flower',
              radius: 0.092,
              petalCount: 5,
              points: [
                [0.02, 0.44, 0.08],
                [-0.24, 0.34, 0.28],
                [0.28, 0.32, 0.26],
                [0.10, 0.08, 0.62],
                [-0.36, 0.16, 0.38],
                [0.42, 0.14, 0.32],
                [-0.56, -0.06, 0.24],
                [0.58, -0.04, 0.18],
                [-0.84, -0.34, 0.28],
                [0.82, -0.30, 0.18],
                [-0.18, 0.28, -0.44],
                [0.26, 0.26, -0.42],
                [-0.48, -0.04, -0.34],
                [0.52, -0.06, -0.28],
              ],
            },
          },
          {
            id: 'sakura_pebble',
            type: 'pebble',
            label: '树底鹅卵石',
            position: [-0.42, 0, 0.24],
            material: 'stone',
            colors: { primary: '#95989c' },
            params: { radius: 0.16, scaleX: 1.2, scaleY: 0.65, scaleZ: 0.95, flattenBottom: 0.52 },
          },
          {
            id: 'sakura_mushroom',
            type: 'mushroom',
            label: '树根红伞小蘑菇',
            position: [0.38, 0, 0.20],
            params: { stalkHeight: 0.20, stalkRadius: 0.052, capRadius: 0.135, capHeight: 0.105, spots: 5 },
          },
        ],
      },
    }),
  },
  {
    id: 'tropical-palm',
    name: '🌴 粘土热带椰子树',
    enName: 'Clay Tropical Palm (Zero-Code Blueprint)',
    description: '纯声明式原语蓝图零代码搭建：S 形海风弯曲椰树干 + 10 片拱形立体椰叶扇冠 + 3 颗圆润可可椰果 + 海滩卵石与草丛。',
    spec: parseClaySpec({
      archetype: 'clay-pine',
      mode: 'blueprint',
      seed: 707,
      material: { roughness: 0.82, aoStrength: 0.76, microGrain: 0.40, subdivision: 'medium' },
      colors: {
        primary: '#8fd13a',
        secondary: '#4e9c2b',
        deep: '#245d1a',
        bark: '#9a6b3c',
        barkGroove: '#694420',
        berry: '#6c4223',
        stone: '#b8a890',
      },
      blueprint: {
        name: '粘土热带椰子树',
        description: 'Zero-code blueprint: curved coastal palm trunk, 10 arched 3D palm fronds, 3 clay coconuts, warm pebbles & coastal grass.',
        nodes: [
          {
            id: 'palm_trunk',
            type: 'trunk',
            label: '海风弯曲椰干',
            material: 'bark',
            colors: { primary: '#9c6e3f', deep: '#6a4521' },
            params: { height: 2.25, bottomRadius: 0.16, topRadius: 0.088, rootCount: 5, rootSpread: 0.72, fluteDepth: 0.34, leanX: 0.44, leanZ: 0.12, midX: -0.22, midZ: -0.06, twist: 0.12 },
          },
          {
            id: 'palm_crown_leaves',
            type: 'leafCluster',
            label: '立体拱形椰叶冠',
            position: [0.44, 2.24, 0.12],
            material: 'foliage',
            colors: { primary: '#97d43f', secondary: '#529f2d', deep: '#245e1b' },
            params: { style: 'palm', count: 10, length: 1.05, width: 0.23, thickness: 0.56, arch: 0.78, spreadRadius: 0.04, tilt: 0.72, leafShape: 'blade' },
          },
          {
            id: 'palm_coconuts',
            type: 'flowerScatter',
            label: '树顶粘土椰果',
            position: [0.44, 2.13, 0.12],
            material: 'berry',
            colors: { primary: '#6f4424' },
            params: { kind: 'berry', distribution: 'ring', count: 3, radius: 0.115, spreadRadius: 0.135, spreadHeight: 0.04 },
          },
          {
            id: 'palm_base_grass',
            type: 'leafCluster',
            label: '沙地滨海草簇',
            position: [-0.26, 0, 0.22],
            material: 'foliage',
            colors: { primary: '#98d242', secondary: '#5c9d2b', deep: '#2e621c' },
            params: { style: 'grass', count: 8, length: 0.36, width: 0.085, thickness: 0.58, arch: 0.46, spreadRadius: 0.06, tilt: 0.42, leafShape: 'blade' },
          },
          {
            id: 'palm_pebble_a',
            type: 'pebble',
            label: '海滩暖灰石 A',
            position: [0.34, 0, 0.26],
            material: 'stone',
            colors: { primary: '#afa595' },
            params: { radius: 0.18, scaleX: 1.24, scaleY: 0.62, scaleZ: 0.96, flattenBottom: 0.52 },
          },
          {
            id: 'palm_pebble_b',
            type: 'pebble',
            label: '海滩暖灰石 B',
            position: [0.54, 0, 0.14],
            material: 'stone',
            colors: { primary: '#9c9589' },
            params: { radius: 0.11, scaleX: 1.15, scaleY: 0.68, scaleZ: 1.0, flattenBottom: 0.50 },
          },
        ],
      },
    }),
  },
  {
    id: 'desert-cactus',
    name: '🌵 粘土仙人掌盆景',
    enName: 'Clay Desert Saguaro Cactus (Zero-Code Blueprint)',
    description: '纯声明式原语蓝图零代码搭建：8 棱圆顶仙人掌主柱 + 左右双弯臂 + 顶端明黄粉红仙人掌花 + 沙漠砾石。',
    spec: parseClaySpec({
      archetype: 'clay-cypress',
      mode: 'blueprint',
      seed: 808,
      material: { roughness: 0.84, aoStrength: 0.78, microGrain: 0.46, subdivision: 'medium' },
      colors: {
        primary: '#7fc253',
        secondary: '#4b9238',
        deep: '#245820',
        flowerPetal: '#ff7ea8',
        flowerCore: '#ffd447',
        stone: '#b89674',
      },
      blueprint: {
        name: '粘土仙人掌盆景',
        description: 'Zero-code blueprint: fluted columnar cactus, twin curving arms, desert blooms & sandstone pebbles.',
        nodes: [
          {
            id: 'cactus_body',
            type: 'cypressBody',
            label: '8 棱仙人掌主柱',
            material: 'foliage',
            colors: { primary: '#81c456', secondary: '#4c9439', deep: '#245920' },
            params: { height: 1.92, maxRadius: 0.25, baseY: 0, ribCount: 8, twist: 0.0, dimpleStrength: 0.26, profile: 'column' },
          },
          {
            id: 'cactus_arm_left',
            type: 'branch',
            label: '左弯仙人掌臂',
            material: 'foliage',
            colors: { primary: '#5ca444', secondary: '#82c557', deep: '#255a21' },
            params: { points: [[-0.14, 0.82, 0.0], [-0.54, 0.86, 0.03], [-0.62, 1.18, 0.04], [-0.60, 1.54, 0.04]], startRadius: 0.145, endRadius: 0.135, fluteDepth: 0.55, roundedCaps: true, collarFlare: 0.14 },
          },
          {
            id: 'cactus_arm_right',
            type: 'branch',
            label: '右弯仙人掌臂',
            material: 'foliage',
            colors: { primary: '#5aa242', secondary: '#7ec154', deep: '#245820' },
            params: { points: [[0.14, 1.04, -0.02], [0.50, 1.08, -0.04], [0.56, 1.38, -0.04], [0.55, 1.70, -0.03]], startRadius: 0.135, endRadius: 0.125, fluteDepth: 0.55, roundedCaps: true, collarFlare: 0.14 },
          },
          {
            id: 'cactus_flowers',
            type: 'flowerScatter',
            label: '掌顶 3D 沙漠花',
            material: 'flower',
            colors: { primary: '#ff7ea8', accent: '#ffd54a' },
            params: {
              kind: 'flower',
              radius: 0.13,
              petalCount: 6,
              points: [[0, 1.94, 0], [-0.60, 1.62, 0.04], [0.55, 1.77, -0.03]],
            },
          },
          {
            id: 'desert_rock_1',
            type: 'pebble',
            label: '暖砂砾石 A',
            position: [-0.36, 0, 0.22],
            material: 'stone',
            colors: { primary: '#c49d74' },
            params: { radius: 0.19, scaleX: 1.25, scaleY: 0.62, scaleZ: 0.96, flattenBottom: 0.54 },
          },
          {
            id: 'desert_rock_2',
            type: 'pebble',
            label: '暖砂砾石 B',
            position: [0.34, 0, -0.18],
            material: 'stone',
            colors: { primary: '#ae8862' },
            params: { radius: 0.15, scaleX: 1.1, scaleY: 0.58, scaleZ: 1.05, flattenBottom: 0.54 },
          },
        ],
      },
    }),
  },
  {
    id: 'fantasy-mushroom-tree',
    name: '🍄 粘土奇幻红伞蘑菇树',
    enName: 'Clay Fantasy Toadstool Tree (Zero-Code Blueprint)',
    description: '纯声明式原语蓝图零代码搭建：巨型红伞白点蘑菇树冠 + 奶油胖树干 + SDF 翠绿苔藓颈环 + 双生小蘑菇与林地草簇。',
    spec: parseClaySpec({
      archetype: 'clay-mushrooms',
      mode: 'blueprint',
      seed: 909,
      material: { roughness: 0.82, aoStrength: 0.80, microGrain: 0.42, subdivision: 'medium' },
      colors: {
        primary: '#89c43c',
        secondary: '#529228',
        deep: '#29571a',
        bark: '#efe5d2',
        barkGroove: '#bfb29c',
        berry: '#d94838',
      },
      blueprint: {
        name: '粘土奇幻红伞蘑菇树',
        description: 'Zero-code blueprint: giant polka-dot toadstool canopy, flared cream trunk, SDF moss collar & forest undergrowth.',
        nodes: [
          {
            id: 'toadstool_giant',
            type: 'mushroom',
            label: '巨型红伞白点菇树',
            colors: { primary: '#d94b3b', secondary: '#f6eedc', deep: '#cabca4', accent: '#fff9eb' },
            params: { stalkHeight: 1.42, stalkRadius: 0.29, capRadius: 1.05, capHeight: 0.74, leanX: -0.08, leanZ: 0.04, tiltX: 0.06, tiltZ: 0.08, spots: 11 },
          },
          {
            id: 'toadstool_moss',
            type: 'sdfHull',
            label: '根部翠绿苔藓环 (SDF)',
            material: 'foliage',
            colors: { primary: '#8bc63d', secondary: '#559528', deep: '#29571a' },
            params: {
              smoothK: 0.08,
              resolution: 16,
              lobes: [
                { center: [-0.36, 0.14, 0.16], radii: [0.26, 0.17, 0.24], flattenBottom: 0.48 },
                { center: [0.34, 0.12, 0.22], radii: [0.24, 0.15, 0.22], flattenBottom: 0.48 },
                { center: [-0.14, 0.13, -0.34], radii: [0.28, 0.16, 0.24], flattenBottom: 0.48 },
                { center: [0.28, 0.11, -0.24], radii: [0.22, 0.14, 0.20], flattenBottom: 0.48 },
              ],
            },
          },
          {
            id: 'toadstool_baby_a',
            type: 'mushroom',
            label: '伴生小蘑菇 A',
            position: [0.58, 0, 0.26],
            colors: { primary: '#e06040', accent: '#fff7e8' },
            params: { stalkHeight: 0.34, stalkRadius: 0.085, capRadius: 0.22, capHeight: 0.17, tiltZ: -0.14, spots: 5 },
          },
          {
            id: 'toadstool_baby_b',
            type: 'mushroom',
            label: '伴生小蘑菇 B',
            position: [-0.56, 0, 0.30],
            colors: { primary: '#d94b3b', accent: '#fff7e8' },
            params: { stalkHeight: 0.24, stalkRadius: 0.064, capRadius: 0.16, capHeight: 0.13, tiltZ: 0.16, spots: 4 },
          },
          {
            id: 'toadstool_grass',
            type: 'leafCluster',
            label: '树底厚叶草丛',
            position: [0.12, 0, 0.48],
            material: 'foliage',
            colors: { primary: '#92cb40', secondary: '#579629', deep: '#2b591b' },
            params: { style: 'grass', count: 10, length: 0.34, width: 0.085, thickness: 0.58, arch: 0.46, spreadRadius: 0.07, tilt: 0.44, leafShape: 'blade' },
          },
        ],
      },
    }),
  },
] as const

export function getClayBlueprintTemplate(id: string): ClayBlueprintTemplateMeta | undefined {
  return CLAY_BLUEPRINT_TEMPLATES.find(t => t.id === id)
}

/**
 * Helper to create a sensible default ClayBlueprintNode for any of the 10 primitives
 * when the user clicks "+ 添加积木" in the Blueprint Inspector or via Agent MCP.
 */
export function createDefaultBlueprintNode(type: ClayPrimitiveType, id: string): ClayBlueprintNode {
  switch (type) {
    case 'trunk':
      return { id, type, label: '板根树干', material: 'bark', params: { height: 1.35, bottomRadius: 0.17, topRadius: 0.09, rootCount: 5, rootSpread: 0.88, fluteDepth: 0.48 } }
    case 'branch':
      return { id, type, label: '渐变分枝', material: 'bark', params: { points: [[0, 0.9, 0], [0.35, 1.2, 0.1], [0.7, 1.45, 0.15]], startRadius: 0.09, endRadius: 0.045, roundedCaps: true } }
    case 'sdfHull':
      return {
        id, type, label: 'SDF 融合云团', material: 'foliage',
        params: {
          smoothK: 0.12, resolution: 16,
          lobes: [
            { center: [0, 1.65, 0], radii: [0.46, 0.40, 0.44], flattenBottom: 0.14 },
            { center: [-0.36, 1.46, 0.1], radii: [0.34, 0.30, 0.32], flattenBottom: 0.2 },
            { center: [0.36, 1.46, -0.08], radii: [0.34, 0.30, 0.32], flattenBottom: 0.2 },
          ],
        },
      }
    case 'coniferTier':
      return { id, type, label: '凹槽松裙', material: 'foliage', params: { tiers: 5, lobes: 9, droop: 0.62, taper: 0.80, boughFlare: 0.64, exposedHeight: 0.95 } }
    case 'cypressBody':
      return { id, type, label: '棱纹柏柱', material: 'foliage', params: { height: 1.85, maxRadius: 0.42, baseY: 0, ribCount: 8, twist: 0.2, profile: 'flame' } }
    case 'leafCluster':
      return { id, type, label: '3D 饱满叶簇', material: 'foliage', params: { style: 'palm', count: 9, length: 0.85, width: 0.20, thickness: 0.56, arch: 0.68, tilt: 0.65, leafShape: 'blade' } }
    case 'flowerScatter':
      return { id, type, label: '3D 花果散点', material: 'flower', position: [0, 1.6, 0], params: { kind: 'flower', distribution: 'dome', count: 12, radius: 0.09, petalCount: 5, spreadRadius: 0.52, spreadHeight: 0.35 } }
    case 'log':
      return { id, type, label: '年轮原木', material: 'bark', params: { length: 1.1, radius: 0.22, fluteDepth: 0.45, withKnotStub: true } }
    case 'pebble':
      return { id, type, label: '圆润卵石', material: 'stone', position: [0.45, 0, 0.2], params: { radius: 0.18, scaleX: 1.18, scaleY: 0.65, scaleZ: 0.95, flattenBottom: 0.5 } }
    case 'mushroom':
      return { id, type, label: '林地蘑菇', position: [-0.4, 0, 0.25], params: { stalkHeight: 0.28, stalkRadius: 0.075, capRadius: 0.19, capHeight: 0.145, spots: 5 } }
  }
}

export { cloneClayBlueprint, defaultClaySpec, CLAY_PALETTE }
