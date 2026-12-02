import {
  Box3, BufferGeometry, Color, Float32BufferAttribute, Group,
  MathUtils, Mesh, MeshStandardMaterial, Vector3,
} from 'three'
import { rng, seedFor } from '../shape'

export interface WallHostOptions {
  width?: number
  height?: number
  thickness?: number
  seed?: number
  lodDrop?: number
}

export interface BuiltWallHost {
  group: Group
  bounds: Box3
  triangleCount: number
  dispose(): void
}

interface GeoBuilder {
  pos: number[]
  norm: number[]
  uv: number[]
  col: number[]
  idx: number[]
}

function createGeoBuilder(): GeoBuilder {
  return { pos: [], norm: [], uv: [], col: [], idx: [] }
}

function addQuad(
  gb: GeoBuilder,
  p0: Vector3, p1: Vector3, p2: Vector3, p3: Vector3,
  col0: Color, col1: Color, col2: Color, col3: Color,
  uvScale: number,
  expectedOut?: Vector3,
): void {
  const e1 = new Vector3().subVectors(p1, p0)
  const e2 = new Vector3().subVectors(p2, p0)
  const n = new Vector3().crossVectors(e1, e2)
  const len = n.length()
  if (len < 1e-10) return
  n.divideScalar(len)

  let v0 = p0, v1 = p1, v2 = p2, v3 = p3
  let c0 = col0, c1 = col1, c2 = col2, c3 = col3
  if (expectedOut && n.dot(expectedOut) < 0) {
    n.negate()
    v1 = p3
    v3 = p1
    c1 = col3
    c3 = col1
  }

  const base = gb.pos.length / 3
  const pts = [v0, v1, v2, v3]
  const cols = [c0, c1, c2, c3]
  const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z)
  for (let i = 0; i < 4; i++) {
    const p = pts[i]
    const c = cols[i]
    gb.pos.push(p.x, p.y, p.z)
    gb.norm.push(n.x, n.y, n.z)
    if (ay >= ax && ay >= az) {
      gb.uv.push(p.x * uvScale, p.z * uvScale)
    } else if (ax >= az) {
      gb.uv.push(p.z * uvScale, p.y * uvScale)
    } else {
      gb.uv.push(p.x * uvScale, p.y * uvScale)
    }
    gb.col.push(c.r, c.g, c.b)
  }
  gb.idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
}

function addTri(
  gb: GeoBuilder,
  p0: Vector3, p1: Vector3, p2: Vector3,
  col0: Color, col1: Color, col2: Color,
  uvScale: number,
  expectedOut?: Vector3,
): void {
  const e1 = new Vector3().subVectors(p1, p0)
  const e2 = new Vector3().subVectors(p2, p0)
  const n = new Vector3().crossVectors(e1, e2)
  const len = n.length()
  if (len < 1e-10) return
  n.divideScalar(len)

  let v0 = p0, v1 = p1, v2 = p2
  let c0 = col0, c1 = col1, c2 = col2
  if (expectedOut && n.dot(expectedOut) < 0) {
    n.negate()
    v1 = p2
    v2 = p1
    c1 = col2
    c2 = col1
  }

  const base = gb.pos.length / 3
  const pts = [v0, v1, v2]
  const cols = [c0, c1, c2]
  const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z)
  for (let i = 0; i < 3; i++) {
    const p = pts[i]
    const c = cols[i]
    gb.pos.push(p.x, p.y, p.z)
    gb.norm.push(n.x, n.y, n.z)
    if (ay >= ax && ay >= az) {
      gb.uv.push(p.x * uvScale, p.z * uvScale)
    } else if (ax >= az) {
      gb.uv.push(p.z * uvScale, p.y * uvScale)
    } else {
      gb.uv.push(p.x * uvScale, p.y * uvScale)
    }
    gb.col.push(c.r, c.g, c.b)
  }
  gb.idx.push(base, base + 1, base + 2)
}

interface BlockColorScheme {
  base: Color
  highlight: Color
  shadow: Color
  aoBottomY: number
  mossHeight: number
  mossColor: Color
}

function sampleBlockColor(
  p: Vector3,
  expectedOut: Vector3,
  isTopBevel: boolean,
  scheme: BlockColorScheme,
  out: Color,
): Color {
  out.copy(scheme.base)
  if (expectedOut.y > 0.45 || isTopBevel) {
    const t = MathUtils.clamp(expectedOut.y * 0.5 + (isTopBevel ? 0.35 : 0.0), 0, 0.72)
    out.lerp(scheme.highlight, t)
  } else if (expectedOut.y < -0.2) {
    out.lerp(scheme.shadow, 0.42)
  }
  // Plinth / ground contact AO
  if (p.y < scheme.aoBottomY) {
    const ao = MathUtils.smoothstep(p.y, 0.0, scheme.aoBottomY)
    out.lerp(scheme.shadow, (1 - ao) * 0.48)
  }
  // Subtle basal moss tint near plinth / ground
  if (p.y < scheme.mossHeight && expectedOut.y > -0.1) {
    const m = (1 - MathUtils.smoothstep(p.y, 0.04, scheme.mossHeight)) * (0.28 + 0.25 * Math.max(0, expectedOut.y))
    out.lerp(scheme.mossColor, MathUtils.clamp(m, 0, 0.45))
  }
  return out
}

/**
 * Emits a watertight chamfered box (6 main faces + 12 edge bevel strips + 8 corner bevel triangles)
 * with strictly outward CCW winding and painterly vertex colors.
 */
function appendBevelledBlock(
  gb: GeoBuilder,
  cx: number, cy: number, cz: number,
  sx: number, sy: number, sz: number,
  bevel: number,
  tiltX: number, tiltY: number, tiltZ: number,
  scheme: BlockColorScheme,
  uvScale = 0.55,
): void {
  const hx = Math.max(0.01, sx * 0.5)
  const hy = Math.max(0.01, sy * 0.5)
  const hz = Math.max(0.01, sz * 0.5)
  const b = Math.min(bevel, hx * 0.35, hy * 0.35, hz * 0.35)
  const ix = hx - b
  const iy = hy - b
  const iz = hz - b

  const cosX = Math.cos(tiltX), sinX = Math.sin(tiltX)
  const cosY = Math.cos(tiltY), sinY = Math.sin(tiltY)
  const cosZ = Math.cos(tiltZ), sinZ = Math.sin(tiltZ)

  const xform = (lx: number, ly: number, lz: number): Vector3 => {
    // Rotate Z -> X -> Y then translate
    const x1 = lx * cosZ - ly * sinZ
    const y1 = lx * sinZ + ly * cosZ
    const z1 = lz
    const y2 = y1 * cosX - z1 * sinX
    const z2 = y1 * sinX + z1 * cosX
    const x2 = x1
    const x3 = x2 * cosY + z2 * sinY
    const z3 = -x2 * sinY + z2 * cosY
    return new Vector3(cx + x3, cy + y2, cz + z3)
  }

  const xformDir = (dx: number, dy: number, dz: number): Vector3 => {
    const x1 = dx * cosZ - dy * sinZ
    const y1 = dx * sinZ + dy * cosZ
    const y2 = y1 * cosX - dz * sinX
    const z2 = y1 * sinX + dz * cosX
    const x2 = x1
    const x3 = x2 * cosY + z2 * sinY
    const z3 = -x2 * sinY + z2 * cosY
    return new Vector3(x3, y2, z3).normalize()
  }

  // 24 chamfer corners (4 on each of the 6 faces)
  const px = [
    xform(+hx, -iy, -iz), xform(+hx, -iy, +iz), xform(+hx, +iy, +iz), xform(+hx, +iy, -iz),
  ] // +X
  const nx = [
    xform(-hx, -iy, +iz), xform(-hx, -iy, -iz), xform(-hx, +iy, -iz), xform(-hx, +iy, +iz),
  ] // -X
  const py = [
    xform(-ix, +hy, +iz), xform(+ix, +hy, +iz), xform(+ix, +hy, -iz), xform(-ix, +hy, -iz),
  ] // +Y
  const ny = [
    xform(-ix, -hy, -iz), xform(+ix, -hy, -iz), xform(+ix, -hy, +iz), xform(-ix, -hy, +iz),
  ] // -Y
  const pz = [
    xform(-ix, -iy, +hz), xform(+ix, -iy, +hz), xform(+ix, +iy, +hz), xform(-ix, +iy, +hz),
  ] // +Z
  const nz = [
    xform(+ix, -iy, -hz), xform(-ix, -iy, -hz), xform(-ix, +iy, -hz), xform(+ix, +iy, -hz),
  ] // -Z

  const cTmp = [new Color(), new Color(), new Color(), new Color()]
  const emitQ = (a: Vector3, bPt: Vector3, cPt: Vector3, d: Vector3, outDir: Vector3, topBevel = false) => {
    sampleBlockColor(a, outDir, topBevel, scheme, cTmp[0])
    sampleBlockColor(bPt, outDir, topBevel, scheme, cTmp[1])
    sampleBlockColor(cPt, outDir, topBevel, scheme, cTmp[2])
    sampleBlockColor(d, outDir, topBevel, scheme, cTmp[3])
    addQuad(gb, a, bPt, cPt, d, cTmp[0], cTmp[1], cTmp[2], cTmp[3], uvScale, outDir)
  }
  const emitT = (a: Vector3, bPt: Vector3, cPt: Vector3, outDir: Vector3, topBevel = false) => {
    sampleBlockColor(a, outDir, topBevel, scheme, cTmp[0])
    sampleBlockColor(bPt, outDir, topBevel, scheme, cTmp[1])
    sampleBlockColor(cPt, outDir, topBevel, scheme, cTmp[2])
    addTri(gb, a, bPt, cPt, cTmp[0], cTmp[1], cTmp[2], uvScale, outDir)
  }

  // 6 Main Faces
  emitQ(px[0], px[1], px[2], px[3], xformDir(1, 0, 0))
  emitQ(nx[0], nx[1], nx[2], nx[3], xformDir(-1, 0, 0))
  emitQ(py[0], py[1], py[2], py[3], xformDir(0, 1, 0), true)
  emitQ(ny[0], ny[1], ny[2], ny[3], xformDir(0, -1, 0))
  emitQ(pz[0], pz[1], pz[2], pz[3], xformDir(0, 0, 1))
  emitQ(nz[0], nz[1], nz[2], nz[3], xformDir(0, 0, -1))

  if (b <= 1e-5) return

  // 12 Edge Bevels
  // Top 4 edges (+Y with ±Z, ±X)
  emitQ(pz[3], pz[2], py[1], py[0], xformDir(0, 1, 1), true)
  emitQ(px[3], px[2], py[1], py[2], xformDir(1, 1, 0), true)
  emitQ(nz[3], nz[2], py[3], py[2], xformDir(0, 1, -1), true)
  emitQ(nx[3], nx[2], py[3], py[0], xformDir(-1, 1, 0), true)

  // Bottom 4 edges (-Y with ±Z, ±X)
  emitQ(ny[3], ny[2], pz[1], pz[0], xformDir(0, -1, 1))
  emitQ(ny[2], ny[1], px[0], px[1], xformDir(1, -1, 0))
  emitQ(ny[1], ny[0], nz[1], nz[0], xformDir(0, -1, -1))
  emitQ(ny[0], ny[3], nx[0], nx[1], xformDir(-1, -1, 0))

  // Vertical 4 edges (±X with ±Z)
  emitQ(pz[1], px[1], px[2], pz[2], xformDir(1, 0, 1))
  emitQ(px[0], nz[0], nz[3], px[3], xformDir(1, 0, -1))
  emitQ(nz[1], nx[1], nx[2], nz[2], xformDir(-1, 0, -1))
  emitQ(nx[0], pz[0], pz[3], nx[3], xformDir(-1, 0, 1))

  // 8 Corner Triangles
  // Top 4 corners
  emitT(pz[2], px[2], py[1], xformDir(1, 1, 1), true)
  emitT(px[3], nz[3], py[2], xformDir(1, 1, -1), true)
  emitT(nz[2], nx[2], py[3], xformDir(-1, 1, -1), true)
  emitT(nx[3], pz[3], py[0], xformDir(-1, 1, 1), true)

  // Bottom 4 corners
  emitT(px[1], pz[1], ny[2], xformDir(1, -1, 1))
  emitT(nz[0], px[0], ny[1], xformDir(1, -1, -1))
  emitT(nx[1], nz[1], ny[0], xformDir(-1, -1, -1))
  emitT(pz[0], nx[0], ny[3], xformDir(-1, -1, 1))
}

function finalizeWallGeometry(gb: GeoBuilder): { geometry: BufferGeometry; triangles: number } {
  const geom = new BufferGeometry()
  geom.setAttribute('position', new Float32BufferAttribute(gb.pos, 3))
  geom.setAttribute('normal', new Float32BufferAttribute(gb.norm, 3))
  geom.setAttribute('uv', new Float32BufferAttribute(gb.uv, 2))
  geom.setAttribute('color', new Float32BufferAttribute(gb.col, 3))
  geom.setIndex(gb.idx)
  geom.computeBoundingBox()
  geom.computeBoundingSphere()
  return { geometry: geom, triangles: Math.floor(gb.idx.length / 3) }
}

/**
 * Builds a stylized weathered masonry test wall host (`~3.4m W x 2.6m H x 0.45m T`, `minY = 0`, centered XZ)
 * with stepped plinth, solid masonry core + bevelled running-bond ashlar relief, and overhanging coping cap.
 * Uses neutral mesh names (`VineWall*`) so GLB `excludeDecorations: true` never strips it, while setting
 * `material.name = 'Mat_Wall_Stone'`.
 */
export function buildVineWallHost(options: WallHostOptions = {}): BuiltWallHost {
  const width = MathUtils.clamp(options.width ?? 3.4, 1.4, 8.0)
  const height = MathUtils.clamp(options.height ?? 2.6, 1.2, 6.0)
  const thickness = MathUtils.clamp(options.thickness ?? 0.45, 0.25, 1.4)
  const seed = options.seed ?? 4107
  const lodDrop = MathUtils.clamp(options.lodDrop ?? 0, 0, 1)
  const rand = rng(seedFor(seed, 3191))

  const baseTone = new Color('#9e9588')
  const warmHighlight = new Color('#cec5b5')
  const mortarShadow = new Color('#585046')
  const mossTint = new Color('#547a38')

  const makeScheme = (toneJitter: number): BlockColorScheme => {
    const b = baseTone.clone()
    b.offsetHSL((rand() - 0.5) * 0.02, (rand() - 0.5) * 0.04, toneJitter)
    return {
      base: b,
      highlight: warmHighlight.clone(),
      shadow: mortarShadow.clone(),
      aoBottomY: 0.36,
      mossHeight: 0.46,
      mossColor: mossTint,
    }
  }

  const group = new Group()
  group.name = 'VineWallHost'
  group.userData.isWallHost = true
  group.userData.role = 'wall-host'
  group.userData.kind = 'wall-host'

  const material = new MeshStandardMaterial({
    name: 'Mat_Wall_Stone',
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.0,
  })

  const meshes: Mesh[] = []
  let triangleCount = 0
  const bevel = lodDrop > 0.65 ? 0.008 : 0.016

  // 1. Stepped Plinth (y in [0, 0.34])
  const plinthGb = createGeoBuilder()
  const footH = Math.min(0.18, height * 0.08)
  const stepH = Math.min(0.16, height * 0.07)
  const footW = width + 0.16
  const footT = thickness + 0.11
  const stepW = width + 0.06
  const stepT = thickness + 0.05

  appendBevelledBlock(
    plinthGb,
    0, footH * 0.5, 0,
    footW, footH, footT,
    bevel * 1.15, 0, 0, 0,
    makeScheme(-0.04),
  )
  appendBevelledBlock(
    plinthGb,
    0, footH + stepH * 0.5, 0,
    stepW, stepH, stepT,
    bevel * 1.35, 0, 0, 0,
    makeScheme(-0.02),
  )

  const plinthRes = finalizeWallGeometry(plinthGb)
  const plinthMesh = new Mesh(plinthRes.geometry, material)
  plinthMesh.name = 'VineWallPlinth'
  plinthMesh.castShadow = true
  plinthMesh.receiveShadow = true
  plinthMesh.userData.isWallHost = true
  plinthMesh.userData.role = 'wall-host'
  group.add(plinthMesh)
  meshes.push(plinthMesh)
  triangleCount += plinthRes.triangles

  // 2. Solid Masonry Core + Staggered Running-Bond Ashlar Relief + End Quoins
  const masonryGb = createGeoBuilder()
  const plinthTop = footH + stepH
  const copingH = Math.min(0.24, height * 0.10)
  const copingBottom = Math.max(plinthTop + 0.4, height - copingH)
  const coreH = copingBottom - plinthTop + 0.04
  const coreCenterY = plinthTop + coreH * 0.5 - 0.02
  const coreW = width - 0.04
  const coreT = Math.max(0.20, thickness - 0.03)

  // Solid sealed inner core so BVH/raycast never falls into mortar cracks
  appendBevelledBlock(
    masonryGb,
    0, coreCenterY, 0,
    coreW, coreH, coreT,
    bevel * 0.5, 0, 0, 0,
    {
      base: mortarShadow.clone().lerp(baseTone, 0.35),
      highlight: baseTone.clone(),
      shadow: mortarShadow.clone().multiplyScalar(0.85),
      aoBottomY: 0.42,
      mossHeight: 0.50,
      mossColor: mossTint,
    },
  )

  // Staggered ashlar blocks on +Z and -Z faces + alternating end quoins
  if (lodDrop < 0.85) {
    const courses = lodDrop > 0.45 ? 5 : 6
    const cols = lodDrop > 0.45 ? 4 : 6
    const spanY = copingBottom - plinthTop
    const courseH = spanY / courses
    const mortarGap = 0.012
    const blockH = Math.max(0.10, courseH - mortarGap)

    for (let row = 0; row < courses; row++) {
      const cy = plinthTop + (row + 0.5) * courseH
      const stagger = (row % 2) * 0.5
      const effectiveCols = stagger > 0 ? cols + 1 : cols
      const colW = (width - 0.08) / cols

      for (let col = 0; col < effectiveCols; col++) {
        const rawX0 = -((width - 0.08) * 0.5) + (col - stagger) * colW
        const rawX1 = rawX0 + colW
        const x0 = Math.max(-((width - 0.06) * 0.5), rawX0 + mortarGap * 0.5)
        const x1 = Math.min((width - 0.06) * 0.5, rawX1 - mortarGap * 0.5)
        const bw = x1 - x0
        if (bw < 0.14) continue
        const cx = (x0 + x1) * 0.5

        for (const side of [-1, 1] as const) {
          const protrude = 0.016 + rand() * 0.022
          const blockD = 0.065 + protrude
          const cz = side * (coreT * 0.5 + protrude - blockD * 0.5)
          const tiltX = (rand() - 0.5) * 0.016
          const tiltY = (rand() - 0.5) * 0.018
          const tiltZ = (rand() - 0.5) * 0.014
          appendBevelledBlock(
            masonryGb,
            cx, cy, cz,
            bw, blockH, blockD,
            bevel, tiltX, tiltY, tiltZ,
            makeScheme((rand() - 0.48) * 0.08),
          )
        }
      }

      // Alternating end quoins on ±X faces
      const quoinSideX = row % 2 === 0 ? 1 : -1
      for (const endX of [-1, 1] as const) {
        const isWide = (endX * quoinSideX) > 0
        const qw = isWide ? 0.16 : 0.11
        const qd = coreT + 0.055 + rand() * 0.015
        const qx = endX * (coreW * 0.5 + 0.022 - qw * 0.35)
        appendBevelledBlock(
          masonryGb,
          qx, cy, 0,
          qw, blockH, qd,
          bevel, 0, (rand() - 0.5) * 0.014, (rand() - 0.5) * 0.012,
          makeScheme((rand() - 0.45) * 0.07),
        )
      }
    }
  }

  const masonryRes = finalizeWallGeometry(masonryGb)
  const masonryMesh = new Mesh(masonryRes.geometry, material)
  masonryMesh.name = 'VineWallMasonry'
  masonryMesh.castShadow = true
  masonryMesh.receiveShadow = true
  masonryMesh.userData.isWallHost = true
  masonryMesh.userData.role = 'wall-host'
  group.add(masonryMesh)
  meshes.push(masonryMesh)
  triangleCount += masonryRes.triangles

  // 3. Overhanging Segmented Coping Cap (y in [2.36, 2.60])
  const copingGb = createGeoBuilder()
  const slabCount = lodDrop > 0.5 ? 2 : 4
  const capW = width + 0.12
  const capT = thickness + 0.09
  const slabGap = 0.008
  const slabW = (capW - slabGap * (slabCount - 1)) / slabCount
  const capCenterY = height - copingH * 0.5

  for (let i = 0; i < slabCount; i++) {
    const sx = -capW * 0.5 + (i + 0.5) * slabW + i * slabGap
    appendBevelledBlock(
      copingGb,
      sx, capCenterY, 0,
      slabW, copingH, capT,
      Math.max(bevel, 0.022), (rand() - 0.5) * 0.008, (rand() - 0.5) * 0.006, (rand() - 0.5) * 0.006,
      makeScheme(0.03 + (rand() - 0.5) * 0.05),
    )
  }

  const copingRes = finalizeWallGeometry(copingGb)
  const copingMesh = new Mesh(copingRes.geometry, material)
  copingMesh.name = 'VineWallCoping'
  copingMesh.castShadow = true
  copingMesh.receiveShadow = true
  copingMesh.userData.isWallHost = true
  copingMesh.userData.role = 'wall-host'
  group.add(copingMesh)
  meshes.push(copingMesh)
  triangleCount += copingRes.triangles

  // Guarantee exact minY = 0 & centered XZ
  group.updateMatrixWorld(true)
  const bounds = new Box3().setFromObject(group)
  if (!bounds.isEmpty()) {
    const center = bounds.getCenter(new Vector3())
    const minY = bounds.min.y
    for (const m of meshes) {
      m.position.x -= center.x
      m.position.z -= center.z
      m.position.y -= minY
    }
    group.updateMatrixWorld(true)
    bounds.setFromObject(group)
  }

  return {
    group,
    bounds,
    triangleCount,
    dispose() {
      for (const m of meshes) m.geometry.dispose()
      material.dispose()
    },
  }
}
