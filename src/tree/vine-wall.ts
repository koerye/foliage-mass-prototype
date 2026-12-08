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

export interface TimberFacadeHostOptions {
  /** Nominal facade wall width in meters (default 3.8, clamped 2.4..6.4). */
  width?: number
  /** Total gable peak height in meters (default 3.9, clamped 2.6..6.0). */
  height?: number
  /** Nominal masonry/plaster wall thickness in meters (default 0.50, clamped 0.30..1.2). */
  thickness?: number
  /** Deterministic seed for subtle plaster & stone mottling (default 5110). */
  seed?: number
  /** Optional LOD reduction factor 0..1. */
  lodDrop?: number
}

type FacadeColorSampler = (p: Vector3, outDir: Vector3, isTopBevel: boolean, out: Color) => Color

/**
 * Watertight chamfered box driven by an arbitrary painterly vertex-color callback.
 */
function appendFacadeChamferedBox(
  gb: GeoBuilder,
  cx: number, cy: number, cz: number,
  sx: number, sy: number, sz: number,
  bevel: number,
  tiltX: number, tiltY: number, tiltZ: number,
  colorFn: FacadeColorSampler,
  uvScale = 0.55,
): void {
  const hx = Math.max(0.005, sx * 0.5)
  const hy = Math.max(0.005, sy * 0.5)
  const hz = Math.max(0.005, sz * 0.5)
  const b = Math.min(bevel, hx * 0.35, hy * 0.35, hz * 0.35)
  const ix = hx - b
  const iy = hy - b
  const iz = hz - b

  const cosX = Math.cos(tiltX), sinX = Math.sin(tiltX)
  const cosY = Math.cos(tiltY), sinY = Math.sin(tiltY)
  const cosZ = Math.cos(tiltZ), sinZ = Math.sin(tiltZ)

  const xform = (lx: number, ly: number, lz: number): Vector3 => {
    const x1 = lx * cosZ - ly * sinZ
    const y1 = lx * sinZ + ly * cosZ
    const y2 = y1 * cosX - lz * sinX
    const z2 = y1 * sinX + lz * cosX
    const x3 = x1 * cosY + z2 * sinY
    const z3 = -x1 * sinY + z2 * cosY
    return new Vector3(cx + x3, cy + y2, cz + z3)
  }

  const xformDir = (dx: number, dy: number, dz: number): Vector3 => {
    const x1 = dx * cosZ - dy * sinZ
    const y1 = dx * sinZ + dy * cosZ
    const y2 = y1 * cosX - dz * sinX
    const z2 = y1 * sinX + dz * cosX
    const x3 = x1 * cosY + z2 * sinY
    const z3 = -x1 * sinY + z2 * cosY
    return new Vector3(x3, y2, z3).normalize()
  }

  const px = [
    xform(+hx, -iy, -iz), xform(+hx, -iy, +iz), xform(+hx, +iy, +iz), xform(+hx, +iy, -iz),
  ]
  const nx = [
    xform(-hx, -iy, +iz), xform(-hx, -iy, -iz), xform(-hx, +iy, -iz), xform(-hx, +iy, +iz),
  ]
  const py = [
    xform(-ix, +hy, +iz), xform(+ix, +hy, +iz), xform(+ix, +hy, -iz), xform(-ix, +hy, -iz),
  ]
  const ny = [
    xform(-ix, -hy, -iz), xform(+ix, -hy, -iz), xform(+ix, -hy, +iz), xform(-ix, -hy, +iz),
  ]
  const pz = [
    xform(-ix, -iy, +hz), xform(+ix, -iy, +hz), xform(+ix, +iy, +hz), xform(-ix, +iy, +hz),
  ]
  const nz = [
    xform(+ix, -iy, -hz), xform(-ix, -iy, -hz), xform(-ix, +iy, -hz), xform(+ix, +iy, -hz),
  ]

  const cTmp = [new Color(), new Color(), new Color(), new Color()]
  const emitQ = (a: Vector3, bPt: Vector3, cPt: Vector3, d: Vector3, outDir: Vector3, topBevel = false) => {
    colorFn(a, outDir, topBevel, cTmp[0])
    colorFn(bPt, outDir, topBevel, cTmp[1])
    colorFn(cPt, outDir, topBevel, cTmp[2])
    colorFn(d, outDir, topBevel, cTmp[3])
    addQuad(gb, a, bPt, cPt, d, cTmp[0], cTmp[1], cTmp[2], cTmp[3], uvScale, outDir)
  }
  const emitT = (a: Vector3, bPt: Vector3, cPt: Vector3, outDir: Vector3, topBevel = false) => {
    colorFn(a, outDir, topBevel, cTmp[0])
    colorFn(bPt, outDir, topBevel, cTmp[1])
    colorFn(cPt, outDir, topBevel, cTmp[2])
    addTri(gb, a, bPt, cPt, cTmp[0], cTmp[1], cTmp[2], uvScale, outDir)
  }

  emitQ(px[0], px[1], px[2], px[3], xformDir(1, 0, 0))
  emitQ(nx[0], nx[1], nx[2], nx[3], xformDir(-1, 0, 0))
  emitQ(py[0], py[1], py[2], py[3], xformDir(0, 1, 0), true)
  emitQ(ny[0], ny[1], ny[2], ny[3], xformDir(0, -1, 0))
  emitQ(pz[0], pz[1], pz[2], pz[3], xformDir(0, 0, 1))
  emitQ(nz[0], nz[1], nz[2], nz[3], xformDir(0, 0, -1))

  if (b <= 1e-5) return

  emitQ(pz[3], pz[2], py[1], py[0], xformDir(0, 1, 1), true)
  emitQ(px[3], px[2], py[1], py[2], xformDir(1, 1, 0), true)
  emitQ(nz[3], nz[2], py[3], py[2], xformDir(0, 1, -1), true)
  emitQ(nx[3], nx[2], py[3], py[0], xformDir(-1, 1, 0), true)

  emitQ(ny[3], ny[2], pz[1], pz[0], xformDir(0, -1, 1))
  emitQ(ny[2], ny[1], px[0], px[1], xformDir(1, -1, 0))
  emitQ(ny[1], ny[0], nz[1], nz[0], xformDir(0, -1, -1))
  emitQ(ny[0], ny[3], nx[0], nx[1], xformDir(-1, -1, 0))

  emitQ(pz[1], px[1], px[2], pz[2], xformDir(1, 0, 1))
  emitQ(px[0], nz[0], nz[3], px[3], xformDir(1, 0, -1))
  emitQ(nz[1], nx[1], nx[2], nz[2], xformDir(-1, 0, -1))
  emitQ(nx[0], pz[0], pz[3], nx[3], xformDir(-1, 0, 1))

  emitT(pz[2], px[2], py[1], xformDir(1, 1, 1), true)
  emitT(px[3], nz[3], py[2], xformDir(1, 1, -1), true)
  emitT(nz[2], nx[2], py[3], xformDir(-1, 1, -1), true)
  emitT(nx[3], pz[3], py[0], xformDir(-1, 1, 1), true)

  emitT(px[1], pz[1], ny[2], xformDir(1, -1, 1))
  emitT(nz[0], px[0], ny[1], xformDir(1, -1, -1))
  emitT(nx[1], nz[1], ny[0], xformDir(-1, -1, -1))
  emitT(pz[0], nx[0], ny[3], xformDir(-1, -1, 1))
}

/**
 * Emits a watertight Z-extruded trapezoid/quad prism between `x0` and `x1`,
 * with bottom heights `[yBot0, yBot1]`, top heights `[yTop0, yTop1]`, and Z span `[zBack, zFront]`.
 */
function appendTrapezoidPrismZ(
  gb: GeoBuilder,
  x0: number, x1: number,
  yBot0: number, yBot1: number,
  yTop0: number, yTop1: number,
  zBack: number, zFront: number,
  colorFn: FacadeColorSampler,
  uvScale = 0.55,
): void {
  if (x1 - x0 < 1e-5 || zFront - zBack < 1e-5) return
  if (Math.max(yTop0 - yBot0, yTop1 - yBot1) < 1e-5) return

  const fbl = new Vector3(x0, yBot0, zFront)
  const fbr = new Vector3(x1, yBot1, zFront)
  const ftr = new Vector3(x1, yTop1, zFront)
  const ftl = new Vector3(x0, yTop0, zFront)
  const bbl = new Vector3(x0, yBot0, zBack)
  const bbr = new Vector3(x1, yBot1, zBack)
  const btr = new Vector3(x1, yTop1, zBack)
  const btl = new Vector3(x0, yTop0, zBack)

  const cTmp = [new Color(), new Color(), new Color(), new Color()]
  const emitQ = (a: Vector3, b: Vector3, c: Vector3, d: Vector3, outDir: Vector3, topBevel = false) => {
    colorFn(a, outDir, topBevel, cTmp[0])
    colorFn(b, outDir, topBevel, cTmp[1])
    colorFn(c, outDir, topBevel, cTmp[2])
    colorFn(d, outDir, topBevel, cTmp[3])
    addQuad(gb, a, b, c, d, cTmp[0], cTmp[1], cTmp[2], cTmp[3], uvScale, outDir)
  }

  const outFront = new Vector3(0, 0, 1)
  const outBack = new Vector3(0, 0, -1)
  const outLeft = new Vector3(-1, 0, 0)
  const outRight = new Vector3(1, 0, 0)
  const topDir = new Vector3(-(yTop1 - yTop0), x1 - x0, 0).normalize()
  const botDir = new Vector3(yBot1 - yBot0, -(x1 - x0), 0).normalize()

  const emitT = (a: Vector3, b: Vector3, c: Vector3, outDir: Vector3, topBevel = false) => {
    colorFn(a, outDir, topBevel, cTmp[0])
    colorFn(b, outDir, topBevel, cTmp[1])
    colorFn(c, outDir, topBevel, cTmp[2])
    addTri(gb, a, b, c, cTmp[0], cTmp[1], cTmp[2], uvScale, outDir)
  }

  const hasLeft = yTop0 - yBot0 > 1e-5
  const hasRight = yTop1 - yBot1 > 1e-5
  if (hasLeft && hasRight) {
    emitQ(fbl, fbr, ftr, ftl, outFront)
    emitQ(bbr, bbl, btl, btr, outBack)
  } else if (hasRight) {
    emitT(fbl, fbr, ftr, outFront)
    emitT(bbr, bbl, btr, outBack)
  } else if (hasLeft) {
    emitT(fbl, fbr, ftl, outFront)
    emitT(bbr, bbl, btl, outBack)
  }
  emitQ(ftl, ftr, btr, btl, topDir, true)
  emitQ(bbl, bbr, fbr, fbl, botDir)
  if (hasLeft) emitQ(bbl, fbl, ftl, btl, outLeft)
  if (hasRight) emitQ(fbr, bbr, btr, ftr, outRight)
}

/**
 * Sweeps a watertight bevelled rectangular timber beam along a 2D XY polyline
 * centered at `zCenter` with thickness `halfDepth` in Z and half-width `halfWidth` in the XY plane.
 */
function appendSweptTimberCurveXY(
  gb: GeoBuilder,
  pts: readonly [number, number][],
  halfWidth: number,
  zBack: number,
  zFront: number,
  bevel: number,
  colorFn: FacadeColorSampler,
  uvScale = 0.7,
): void {
  if (pts.length < 2) return
  const zMid = (zBack + zFront) * 0.5
  const hz = Math.max(0.004, (zFront - zBack) * 0.5)
  const hw = Math.max(0.004, halfWidth)
  const b = Math.min(bevel, hw * 0.32, hz * 0.32)

  // 8-vertex chamfered cross-section in local (n = XY perpendicular, z = depth)
  const profile: readonly [number, number][] = b > 1e-4
    ? [
        [+hw, -(hz - b)],
        [+(hw - b), -hz],
        [-(hw - b), -hz],
        [-hw, -(hz - b)],
        [-hw, +(hz - b)],
        [-(hw - b), +hz],
        [+(hw - b), +hz],
        [+hw, +(hz - b)],
      ]
    : [
        [+hw, -hz],
        [-hw, -hz],
        [-hw, +hz],
        [+hw, +hz],
      ]

  const rings: Vector3[][] = []
  const ringNormals: Vector3[] = []
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[Math.max(0, i - 1)]
    const next = pts[Math.min(pts.length - 1, i + 1)]
    let tx = next[0] - prev[0]
    let ty = next[1] - prev[1]
    const len = Math.hypot(tx, ty)
    if (len < 1e-6) {
      tx = 1; ty = 0
    } else {
      tx /= len; ty /= len
    }
    // Perpendicular in XY plane
    const nx = -ty
    const ny = tx
    ringNormals.push(new Vector3(nx, ny, 0))
    const ring: Vector3[] = []
    for (const [pn, pz] of profile) {
      ring.push(new Vector3(pts[i][0] + nx * pn, pts[i][1] + ny * pn, zMid + pz))
    }
    rings.push(ring)
  }

  const cTmp = [new Color(), new Color(), new Color(), new Color()]
  const pCount = profile.length

  for (let i = 0; i < rings.length - 1; i++) {
    const r0 = rings[i]
    const r1 = rings[i + 1]
    const nAvg = ringNormals[i].clone().add(ringNormals[i + 1]).normalize()
    for (let k = 0; k < pCount; k++) {
      const kNext = (k + 1) % pCount
      const p0 = r0[k]
      const p1 = r1[k]
      const p2 = r1[kNext]
      const p3 = r0[kNext]
      const midN = (profile[k][0] + profile[kNext][0]) * 0.5
      const midZ = (profile[k][1] + profile[kNext][1]) * 0.5
      const outDir = new Vector3(
        nAvg.x * midN,
        nAvg.y * midN,
        midZ,
      )
      if (outDir.lengthSq() < 1e-8) outDir.set(0, 0, 1)
      else outDir.normalize()
      const isTop = outDir.y > 0.35
      colorFn(p0, outDir, isTop, cTmp[0])
      colorFn(p1, outDir, isTop, cTmp[1])
      colorFn(p2, outDir, isTop, cTmp[2])
      colorFn(p3, outDir, isTop, cTmp[3])
      addQuad(gb, p0, p1, p2, p3, cTmp[0], cTmp[1], cTmp[2], cTmp[3], uvScale, outDir)
    }
  }

  // Cap start and end cross-sections
  const capRing = (ring: Vector3[], capOut: Vector3) => {
    const center = new Vector3()
    for (const v of ring) center.add(v)
    center.divideScalar(ring.length)
    colorFn(center, capOut, capOut.y > 0.35, cTmp[0])
    for (let k = 0; k < pCount; k++) {
      const a = ring[k]
      const bPt = ring[(k + 1) % pCount]
      colorFn(a, capOut, capOut.y > 0.35, cTmp[1])
      colorFn(bPt, capOut, capOut.y > 0.35, cTmp[2])
      addTri(gb, center, a, bPt, cTmp[0], cTmp[1], cTmp[2], uvScale, capOut)
    }
  }

  const startTan = new Vector3(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1], 0).normalize()
  const endTan = new Vector3(
    pts[pts.length - 1][0] - pts[pts.length - 2][0],
    pts[pts.length - 1][1] - pts[pts.length - 2][1],
    0,
  ).normalize()
  capRing(rings[0], startTan)
  capRing(rings[rings.length - 1], endTan)
}

function sampleQuadBezier2D(
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  steps: number,
): [number, number][] {
  const out: [number, number][] = []
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const u = 1 - t
    out.push([
      u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
      u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1],
    ])
  }
  return out
}

/**
 * Builds a Genshin/Mondstadt-style half-timbered European plaster gable facade host
 * (`~3.8m W x 3.9m H x 0.50m T`, `minY = 0`, centered XZ) featuring:
 * - Stepped warm stone plinth base + warm cream stucco plaster (`VineFacadePlaster` / `Mat_Facade_Plaster`)
 * - Dark walnut half-timber framing, sweeping curved Mondstadt knee-braces, overhanging gable bargeboards,
 *   Gothic pointed-arch window casing, projecting sill & leaded tracery mullions (`VineFacadeTimber` / `Mat_Facade_Timber`)
 * - Overhanging pitched terracotta roof slopes with stepped shingle courses & ridge cap (`VineFacadeRoof` / `Mat_Facade_Roof`)
 * - Recessed Gothic pointed-arch glass pane (`z = +0.11`, `0.11m` behind plaster) & recessed attic archlet glass
 *   (`VineFacadeWindow` / `Mat_Facade_Window`) so `vine.ts` automatically detects and frames BOTH openings!
 *
 * Uses neutral `VineFacade*` mesh names (no `stone|rock|pebble|ground` or `VineWall`) and `Mat_Facade_*` material names
 * so `export-glb.ts` preserves all 4 distinct material slots even under `excludeDecorations: true`.
 */
export function buildTimberFacadeHost(options: TimberFacadeHostOptions = {}): BuiltWallHost {
  const width = MathUtils.clamp(options.width ?? 3.8, 2.4, 6.4)
  const height = MathUtils.clamp(options.height ?? 3.9, 2.6, 6.0)
  const thickness = MathUtils.clamp(options.thickness ?? 0.50, 0.30, 1.2)
  const seed = options.seed ?? 5110
  const lodDrop = MathUtils.clamp(options.lodDrop ?? 0, 0, 1)
  const rand = rng(seedFor(seed, 7129))

  const halfW = width * 0.5
  const coreHalfT = Math.max(0.12, thickness * 0.5 - 0.03) // +0.22 at default thickness 0.50
  const frontPlasterZ = coreHalfT
  const backPlasterZ = -coreHalfT

  const plinthH = Math.min(0.38, height * 0.0872) // ~0.34 at default height 3.9
  const eaveY = height * 0.638 // ~2.49 at default height 3.9
  const gableApexY = height - 0.21 // ~3.69 at default height 3.9 (ridge cap crowns at ~3.90m)
  const roofTan = (gableApexY - eaveY) / halfW // ~0.632 -> ~32.3° pitch
  const pitchRad = Math.atan(roofTan)
  const gableTopY = (x: number) => gableApexY - Math.abs(x) * roofTan

  // Gothic pointed-arch main window geometry
  const winHalfW = Math.min(halfW * 0.42, width * 0.122) // ~0.464m
  const winBotY = Math.max(plinthH + 0.48, height * 0.236) // ~0.92m
  const winSpringY = Math.min(eaveY - 0.68, height * 0.432) // ~1.685m
  const winArchRise = Math.max(winHalfW * 1.08, Math.min(eaveY - 0.26 - winSpringY, height * 0.132)) // ~0.515m
  const winTopY = winSpringY + winArchRise // ~2.20m
  const winGlassZ = frontPlasterZ - 0.11 // +0.11m at default (recessed 0.11m behind plaster)
  const winBackZ = winGlassZ - 0.024

  // Exact two-centered Gothic pointed arch profile
  const makePointedArchFn = (hw: number, springY: number, rise: number) => {
    const rEff = Math.max(hw * 1.01, rise)
    const d = (rEff * rEff - hw * hw) / (2 * hw)
    const R = hw + d
    return (x: number): number => {
      const ax = Math.min(hw, Math.abs(x))
      const dx = ax + d
      return springY + Math.sqrt(Math.max(0, R * R - dx * dx))
    }
  }
  const winArchY = makePointedArchFn(winHalfW, winSpringY, winArchRise)

  // Recessed upper gable attic archlet
  const atticHalfW = Math.min(halfW * 0.22, width * 0.072) // ~0.274m
  const gableSpan = gableApexY - eaveY
  const atticBotY = eaveY + gableSpan * 0.17 // ~2.81m
  const atticSpringY = eaveY + gableSpan * 0.40 // ~3.10m
  const atticRise = Math.max(atticHalfW * 0.78, gableSpan * 0.17) // ~0.22m
  const atticGlassZ = frontPlasterZ - 0.10 // +0.12m at default
  const atticBackZ = atticGlassZ - 0.024
  const atticArchY = (x: number): number => {
    const t = MathUtils.clamp(Math.abs(x) / atticHalfW, 0, 1)
    return atticSpringY + atticRise * Math.sqrt(Math.max(0, 1 - t * t))
  }

  // Framing layout coordinates
  const cornerPostX = halfW - 0.12 // ~1.78m
  const innerPostX = Math.min(cornerPostX - 0.34, winHalfW + 0.25) // ~0.71m
  const waistY = winBotY - 0.08 // ~0.88m
  const eaveBeamY = eaveY - 0.065 // ~2.535m
  const bevel = lodDrop > 0.65 ? 0.008 : 0.015

  // Seeded phase offsets for organic plaster mottling & wood grain variation
  const phaseA = rand() * 6.283
  const phaseB = rand() * 6.283
  const phaseC = rand() * 6.283

  // ---- Painterly Color Samplers ------------------------------------------
  const plasterBase = new Color('#dbd4c2')
  const plasterWarm = new Color('#e6dfd0')
  const plasterMottle = new Color('#c2b8a2')
  const plasterEaveCool = new Color('#979b8e')
  const plasterPlinthAo = new Color('#9c9584')

  const samplePlaster: FacadeColorSampler = (p, outDir, isTopBevel, out) => {
    out.copy(plasterBase)
    // Subtle multi-frequency stucco mottling
    const mottle =
      Math.sin(p.x * 2.1 + p.y * 1.4 + phaseA) * 0.45 +
      Math.cos(p.x * 4.3 - p.y * 3.1 + phaseB) * 0.35 +
      Math.sin((p.x + p.y) * 6.2 + phaseC) * 0.20
    if (mottle > 0) out.lerp(plasterWarm, mottle * 0.26)
    else out.lerp(plasterMottle, -mottle * 0.32)

    // Cool shadow band beneath eave tie-beam & overhanging pitched bargeboards
    const distBelowGable = gableTopY(p.x) - p.y
    const gableShade = distBelowGable < 0.48
      ? (1 - MathUtils.smoothstep(distBelowGable, 0.02, 0.48)) * 0.58
      : 0
    const distBelowEave = eaveBeamY - p.y
    const eaveShade = (p.y < eaveBeamY && distBelowEave < 0.38)
      ? (1 - MathUtils.smoothstep(distBelowEave, 0.0, 0.38)) * 0.46
      : 0
    const underShade = Math.max(gableShade, eaveShade)
    if (underShade > 0.005) out.lerp(plasterEaveCool, underShade)

    // Soft recess AO inside window / attic reveals
    if (Math.abs(outDir.z) < 0.5 && p.z < frontPlasterZ - 0.005 && p.z > winGlassZ - 0.02) {
      out.lerp(plasterEaveCool, 0.34)
    }
    if (p.y < plinthH + 0.20) {
      const a = 1 - MathUtils.smoothstep(p.y, plinthH, plinthH + 0.20)
      out.lerp(plasterPlinthAo, a * 0.26)
    }
    if (isTopBevel || outDir.y > 0.55) out.lerp(plasterWarm, 0.25)
    else if (outDir.y < -0.3) out.lerp(plasterEaveCool, 0.38)
    return out
  }

  const plinthBase = new Color('#928b7e')
  const plinthLight = new Color('#b2ab9c')
  const plinthShadow = new Color('#575249')
  const plinthMoss = new Color('#607a42')

  const makePlinthSampler = (toneJitter: number): FacadeColorSampler => {
    const stoneCol = plinthBase.clone()
    stoneCol.offsetHSL((rand() - 0.5) * 0.018, (rand() - 0.5) * 0.035, toneJitter)
    return (p, outDir, isTopBevel, out) => {
      out.copy(stoneCol)
      if (isTopBevel || outDir.y > 0.45) out.lerp(plinthLight, 0.38)
      else if (outDir.y < -0.25) out.lerp(plinthShadow, 0.45)
      if (p.y < 0.22) {
        const gAo = 1 - MathUtils.smoothstep(p.y, 0.0, 0.22)
        out.lerp(plinthShadow, gAo * 0.42)
      }
      if (p.y < 0.16 && outDir.y > -0.1) {
        const m = (1 - MathUtils.smoothstep(p.y, 0.02, 0.16)) * 0.24
        out.lerp(plinthMoss, m)
      }
      return out
    }
  }

  const timberBase = new Color('#594233')
  const timberLight = new Color('#735842')
  const timberShadow = new Color('#36261c')

  const makeTimberSampler = (toneOffset = 0): FacadeColorSampler => {
    const base = timberBase.clone()
    if (toneOffset !== 0) base.offsetHSL(0, 0, toneOffset)
    return (p, outDir, isTopBevel, out) => {
      out.copy(base)
      const grain = Math.sin(p.x * 11.5 + p.y * 9.5 + p.z * 7.0 + phaseA) * 0.5 + 0.5
      out.lerp(timberLight, grain * 0.14)
      if (isTopBevel || outDir.y > 0.45) {
        out.lerp(timberLight, MathUtils.clamp(0.32 + outDir.y * 0.28, 0, 0.62))
      } else if (outDir.y < -0.22) {
        out.lerp(timberShadow, 0.52)
      } else if (outDir.z > 0.5) {
        out.lerp(timberLight, 0.10)
      }
      return out
    }
  }

  const roofBase = new Color('#cc6b52')
  const roofSun = new Color('#dc8066')
  const roofRim = new Color('#e8997e')
  const roofShade = new Color('#8c4232')
  const roofSoffit = new Color('#4c2f23')

  const makeRoofSampler = (courseBias = 0): FacadeColorSampler => {
    const base = roofBase.clone().lerp(roofSun, MathUtils.clamp(0.35 + courseBias, 0, 1))
    return (p, outDir, isTopBevel, out) => {
      if (outDir.y < -0.35) {
        out.copy(roofSoffit)
        return out
      }
      out.copy(base)
      const tileWave = Math.sin(p.z * 14.0 + p.x * 8.5 + phaseB) * 0.5 + 0.5
      out.lerp(roofSun, tileWave * 0.24)
      if (isTopBevel || outDir.y > 0.68) out.lerp(roofRim, 0.32)
      else if (outDir.y < 0.15) out.lerp(roofShade, 0.36)
      return out
    }
  }

  const winLow = new Color('#54779c')
  const winMid = new Color('#6d94ba')
  const winHigh = new Color('#89afd4')
  const winSheen = new Color('#b4d2ec')

  const makeWindowSampler = (yMin: number, yMax: number): FacadeColorSampler => {
    const span = Math.max(0.1, yMax - yMin)
    return (p, outDir, _isTopBevel, out) => {
      const t = MathUtils.clamp((p.y - yMin) / span, 0, 1)
      if (t < 0.5) out.copy(winLow).lerp(winMid, t * 2)
      else out.copy(winMid).lerp(winHigh, (t - 0.5) * 2)
      // Soft diagonal Mondstadt glass reflection band
      const diag = Math.exp(-Math.pow((p.x * 1.15 - (t - 0.58) * 0.9), 2) * 14)
      out.lerp(winSheen, diag * 0.34)
      if (outDir.z < 0) out.multiplyScalar(0.75)
      return out
    }
  }

  const group = new Group()
  group.name = 'VineFacadeHost'
  group.userData = { isWallHost: true, role: 'wall-host', kind: 'wall-host' }

  const plasterGb = createGeoBuilder()
  const timberGb = createGeoBuilder()
  const roofGb = createGeoBuilder()
  const windowGb = createGeoBuilder()

  // =========================================================================
  // 1. VineFacadePlaster: Stepped Stone Plinth + Cream Stucco Wall & Gable
  // =========================================================================
  // Solid plinth core
  const plinthCoreW = width + 0.10
  const plinthCoreT = coreHalfT * 2 + 0.10
  appendFacadeChamferedBox(
    plasterGb,
    0, plinthH * 0.5, 0,
    plinthCoreW, plinthH, plinthCoreT,
    bevel * 1.1, 0, 0, 0,
    makePlinthSampler(-0.04),
  )
  // Staggered stone plinth ashlar relief blocks on front, back & side faces
  if (lodDrop < 0.75) {
    const pCourses = 2
    const pCols = lodDrop > 0.4 ? 4 : 6
    const pCourseH = plinthH / pCourses
    const pBlockH = Math.max(0.08, pCourseH - 0.012)
    for (let row = 0; row < pCourses; row++) {
      const cy = (row + 0.5) * pCourseH
      const stagger = (row % 2) * 0.5
      const colsEff = stagger > 0 ? pCols + 1 : pCols
      const colW = (plinthCoreW - 0.06) / pCols
      for (let col = 0; col < colsEff; col++) {
        const rawX0 = -(plinthCoreW - 0.06) * 0.5 + (col - stagger) * colW
        const rawX1 = rawX0 + colW
        const x0 = Math.max(-(plinthCoreW - 0.04) * 0.5, rawX0 + 0.006)
        const x1 = Math.min((plinthCoreW - 0.04) * 0.5, rawX1 - 0.006)
        const bw = x1 - x0
        if (bw < 0.12) continue
        const cx = (x0 + x1) * 0.5
        for (const side of [-1, 1] as const) {
          const protrude = 0.014 + rand() * 0.016
          const bd = 0.05 + protrude
          const cz = side * (plinthCoreT * 0.5 + protrude - bd * 0.5)
          appendFacadeChamferedBox(
            plasterGb,
            cx, cy, cz,
            bw, pBlockH, bd,
            bevel * 0.9,
            (rand() - 0.5) * 0.01, (rand() - 0.5) * 0.012, (rand() - 0.5) * 0.008,
            makePlinthSampler((rand() - 0.46) * 0.08),
          )
        }
      }
      // Corner stones on ±X faces
      for (const endX of [-1, 1] as const) {
        const qx = endX * (plinthCoreW * 0.5 + 0.008)
        appendFacadeChamferedBox(
          plasterGb,
          qx, cy, 0,
          0.08, pBlockH, plinthCoreT + 0.03,
          bevel * 0.85, 0, 0, 0,
          makePlinthSampler((rand() - 0.45) * 0.06),
        )
      }
    }
  }

  // Solid rear half of main wall behind recessed window (watertight back)
  const mainWallH = eaveY - plinthH
  appendTrapezoidPrismZ(
    plasterGb,
    -halfW, +halfW,
    plinthH, plinthH,
    eaveY, eaveY,
    backPlasterZ, winBackZ,
    samplePlaster,
  )
  // Front cream plaster piers framing the central Gothic arched window
  appendTrapezoidPrismZ(
    plasterGb,
    -halfW, -winHalfW,
    plinthH, plinthH,
    eaveY, eaveY,
    winBackZ, frontPlasterZ,
    samplePlaster,
  )
  appendTrapezoidPrismZ(
    plasterGb,
    +winHalfW, +halfW,
    plinthH, plinthH,
    eaveY, eaveY,
    winBackZ, frontPlasterZ,
    samplePlaster,
  )
  // Lower spandrel below window sill
  appendTrapezoidPrismZ(
    plasterGb,
    -winHalfW, +winHalfW,
    plinthH, plinthH,
    winBotY, winBotY,
    winBackZ, frontPlasterZ,
    samplePlaster,
  )
  // Upper arched spandrel above the Gothic pointed-arch curve
  const archSlices = lodDrop > 0.5 ? 8 : 12
  for (let i = 0; i < archSlices; i++) {
    const x0 = -winHalfW + (i / archSlices) * (winHalfW * 2)
    const x1 = -winHalfW + ((i + 1) / archSlices) * (winHalfW * 2)
    appendTrapezoidPrismZ(
      plasterGb,
      x0, x1,
      winArchY(x0), winArchY(x1),
      eaveY, eaveY,
      winBackZ, frontPlasterZ,
      samplePlaster,
    )
  }

  // Rear solid triangular gable behind recessed attic archlet
  appendTrapezoidPrismZ(
    plasterGb,
    -halfW, 0,
    eaveY, eaveY,
    eaveY, gableApexY,
    backPlasterZ, atticBackZ,
    samplePlaster,
  )
  appendTrapezoidPrismZ(
    plasterGb,
    0, +halfW,
    eaveY, eaveY,
    gableApexY, eaveY,
    backPlasterZ, atticBackZ,
    samplePlaster,
  )
  // Front triangular gable framing the recessed attic archlet
  appendTrapezoidPrismZ(
    plasterGb,
    -halfW, -atticHalfW,
    eaveY, eaveY,
    eaveY, gableTopY(-atticHalfW),
    atticBackZ, frontPlasterZ,
    samplePlaster,
  )
  appendTrapezoidPrismZ(
    plasterGb,
    +atticHalfW, +halfW,
    eaveY, eaveY,
    gableTopY(+atticHalfW), eaveY,
    atticBackZ, frontPlasterZ,
    samplePlaster,
  )
  appendTrapezoidPrismZ(
    plasterGb,
    -atticHalfW, +atticHalfW,
    eaveY, eaveY,
    atticBotY, atticBotY,
    atticBackZ, frontPlasterZ,
    samplePlaster,
  )
  const atticSlices = lodDrop > 0.5 ? 6 : 8
  for (let i = 0; i < atticSlices; i++) {
    const x0 = -atticHalfW + (i / atticSlices) * (atticHalfW * 2)
    const x1 = -atticHalfW + ((i + 1) / atticSlices) * (atticHalfW * 2)
    appendTrapezoidPrismZ(
      plasterGb,
      x0, x1,
      atticArchY(x0), atticArchY(x1),
      gableTopY(x0), gableTopY(x1),
      atticBackZ, frontPlasterZ,
      samplePlaster,
    )
  }

  // =========================================================================
  // 2. VineFacadeTimber: Half-Timber Framing, Curved Knee-Braces, Bargeboards
  // =========================================================================
  const timberMain = makeTimberSampler(0)
  const timberDark = makeTimberSampler(-0.04)
  const timberTrim = makeTimberSampler(0.02)
  const proudBeam = 0.055
  const fullBeamT = coreHalfT * 2 + proudBeam * 2 // proud +0.055m front & back

  // Left & right corner posts + projecting square base blocks
  for (const side of [-1, 1] as const) {
    appendFacadeChamferedBox(
      timberGb,
      side * cornerPostX, plinthH + mainWallH * 0.5, 0,
      0.16, mainWallH + 0.04, fullBeamT + 0.015,
      bevel, 0, 0, 0,
      timberMain,
    )
    // Exposed mortise corner end block resting on plinth
    appendFacadeChamferedBox(
      timberGb,
      side * (halfW + 0.01), plinthH + 0.065, 0,
      0.18, 0.145, fullBeamT + 0.045,
      bevel * 1.1, 0, 0, 0,
      timberDark,
    )
    // Inner bay vertical stud posts flanking central Gothic window bay (front & back)
    appendFacadeChamferedBox(
      timberGb,
      side * innerPostX, plinthH + mainWallH * 0.5, 0,
      0.115, mainWallH, coreHalfT * 2 + 0.088,
      bevel * 0.9, 0, 0, 0,
      timberMain,
    )
  }

  // Bottom timber sill beam resting atop stone plinth
  appendFacadeChamferedBox(
    timberGb,
    0, plinthH + 0.06, 0,
    width + 0.08, 0.125, fullBeamT + 0.01,
    bevel, 0, 0, 0,
    timberDark,
  )

  // Mid horizontal waist / chair-rail beam below window sill
  appendFacadeChamferedBox(
    timberGb,
    0, waistY, 0,
    width + 0.02, 0.105, coreHalfT * 2 + 0.095,
    bevel * 0.9, 0, 0, 0,
    timberMain,
  )

  // Heavy overhanging eave tie-beam separating main wall & gable pediment
  appendFacadeChamferedBox(
    timberGb,
    0, eaveBeamY, 0,
    width + 0.18, 0.145, fullBeamT + 0.045,
    bevel * 1.1, 0, 0, 0,
    timberMain,
  )
  // Decorative carved corbel blocks under eave tie-beam at corner & inner posts
  for (const cx of [-cornerPostX, -innerPostX, innerPostX, cornerPostX]) {
    for (const zSide of [-1, 1] as const) {
      appendFacadeChamferedBox(
        timberGb,
        cx, eaveBeamY - 0.115, zSide * (frontPlasterZ + 0.055),
        0.10, 0.10, 0.11,
        bevel * 0.8, 0, 0, 0,
        timberDark,
      )
    }
  }

  // Curved Mondstadt half-timber knee-braces (sweeping lower bay arches + upper corner braces)
  const braceSteps = lodDrop > 0.5 ? 5 : 8
  const braceZBack = frontPlasterZ - 0.01
  const braceZFront = frontPlasterZ + 0.044
  for (const side of [-1, 1] as const) {
    // Sweeping lower bay curved arch brace (inner stud at waist rail -> outer corner post mid-upper)
    const lowerMidY = waistY + (eaveBeamY - waistY) * 0.56
    const lowerPts = sampleQuadBezier2D(
      [side * innerPostX, waistY + 0.02],
      [side * (innerPostX + (cornerPostX - innerPostX) * 0.24), lowerMidY + 0.14],
      [side * cornerPostX, lowerMidY + 0.18],
      braceSteps,
    )
    appendSweptTimberCurveXY(timberGb, lowerPts, 0.046, braceZBack, braceZFront, bevel * 0.65, timberMain)
    // Mirror on rear face so 360° orbits look authentic
    appendSweptTimberCurveXY(timberGb, lowerPts, 0.046, backPlasterZ - 0.044, backPlasterZ + 0.01, bevel * 0.65, timberMain)

    // Upper corner curved knee-brace (corner post -> eave tie-beam)
    const upperPts = sampleQuadBezier2D(
      [side * cornerPostX, eaveBeamY - 0.58],
      [side * (cornerPostX - 0.10), eaveBeamY - 0.12],
      [side * Math.max(innerPostX + 0.04, cornerPostX - 0.56), eaveBeamY - 0.02],
      braceSteps,
    )
    appendSweptTimberCurveXY(timberGb, upperPts, 0.042, braceZBack, braceZFront, bevel * 0.6, timberMain)
    appendSweptTimberCurveXY(timberGb, upperPts, 0.042, backPlasterZ - 0.044, backPlasterZ + 0.01, bevel * 0.6, timberMain)

    // Gable diagonal struts flanking the attic archlet
    const strutX0 = side * (atticHalfW + 0.16)
    const strutX1 = side * (atticHalfW + 0.72)
    const strutY1 = Math.min(gableTopY(strutX1) - 0.04, eaveY + gableSpan * 0.52)
    if (strutY1 > eaveY + 0.18) {
      const gableBrace = sampleQuadBezier2D(
        [strutX0, eaveBeamY + 0.06],
        [side * (atticHalfW + 0.34), (eaveBeamY + strutY1) * 0.5 + 0.08],
        [strutX1, strutY1],
        Math.max(4, braceSteps - 2),
      )
      appendSweptTimberCurveXY(timberGb, gableBrace, 0.038, braceZBack, braceZFront, bevel * 0.55, timberMain)
    }
  }

  // Gable collar beam above attic archlet & central king-post to apex
  const collarY = Math.min(gableApexY - 0.24, atticSpringY + atticRise + 0.10)
  const collarHalfW = Math.max(atticHalfW + 0.12, (gableApexY - collarY) / roofTan - 0.06)
  appendFacadeChamferedBox(
    timberGb,
    0, collarY, frontPlasterZ + 0.018,
    collarHalfW * 2, 0.085, 0.056,
    bevel * 0.7, 0, 0, 0,
    timberMain,
  )
  const kingH = Math.max(0.14, gableApexY - collarY)
  appendFacadeChamferedBox(
    timberGb,
    0, collarY + kingH * 0.5, frontPlasterZ + 0.018,
    0.09, kingH, 0.056,
    bevel * 0.7, 0, 0, 0,
    timberMain,
  )

  // Side-wall vertical mid-post on ±X faces for rich 3/4 view finish
  for (const side of [-1, 1] as const) {
    appendFacadeChamferedBox(
      timberGb,
      side * (halfW + 0.025), plinthH + mainWallH * 0.5, 0,
      0.06, mainWallH, 0.11,
      bevel * 0.7, 0, 0, 0,
      timberMain,
    )
  }

  // Overhanging pitched gable bargeboards / rafters projecting +0.24m forward & -0.24m rear
  const bargeZOverhang = 0.24
  const bargeSpanZ = coreHalfT * 2 + bargeZOverhang * 2 // +0.46 to -0.46 at default
  const bargeRunX = halfW + 0.18 // ~2.08m
  const bargeLen = bargeRunX / Math.cos(pitchRad)
  const bargeMidX = bargeRunX * 0.5
  const bargeMidY = gableApexY + 0.05 - bargeMidX * roofTan
  const bargeH = 0.135

  for (const side of [-1, 1] as const) {
    // Main fascia bargeboard along roof rake
    appendFacadeChamferedBox(
      timberGb,
      side * bargeMidX, bargeMidY, 0,
      bargeLen + 0.08, bargeH, bargeSpanZ,
      bevel * 1.1, 0, 0, -side * pitchRad,
      timberMain,
    )
    // Flared decorative horizontal eave-tail bracket at lower end of bargeboard
    const tailX = side * (bargeRunX + 0.05)
    const tailY = gableApexY + 0.02 - bargeRunX * roofTan
    appendFacadeChamferedBox(
      timberGb,
      tailX, tailY, 0,
      0.16, 0.115, bargeSpanZ + 0.03,
      bevel, 0, 0, -side * pitchRad * 0.45,
      timberDark,
    )
    // Carved curved soffit wind-brace tucked under front bargeboard
    const wfPts = sampleQuadBezier2D(
      [side * (halfW - 0.18), eaveBeamY + 0.04],
      [side * (halfW * 0.55), gableTopY(halfW * 0.55) - 0.14],
      [side * 0.10, gableApexY - 0.08],
      Math.max(4, braceSteps - 2),
    )
    appendSweptTimberCurveXY(
      timberGb,
      wfPts,
      0.036,
      frontPlasterZ + bargeZOverhang - 0.09,
      frontPlasterZ + bargeZOverhang - 0.02,
      bevel * 0.5,
      timberDark,
    )
  }

  // Iconic Mondstadt vertical timber gable apex finial post
  appendFacadeChamferedBox(
    timberGb,
    0, gableApexY + 0.09, 0,
    0.13, 0.24, bargeSpanZ + 0.04,
    bevel * 1.1, 0, 0, 0,
    timberDark,
  )

  // Proud Gothic pointed-arch window casing (jambs + swept pointed arch + projecting sill)
  const casingFrontZ = frontPlasterZ + 0.028 // ~+0.248m
  const casingBackZ = winGlassZ - 0.005
  const casingW = 0.068
  for (const side of [-1, 1] as const) {
    appendFacadeChamferedBox(
      timberGb,
      side * (winHalfW + casingW * 0.45), (winBotY + winSpringY) * 0.5, (casingBackZ + casingFrontZ) * 0.5,
      casingW, winSpringY - winBotY + 0.02, casingFrontZ - casingBackZ,
      bevel * 0.65, 0, 0, 0,
      timberTrim,
    )
  }
  const archCasingSegs = lodDrop > 0.5 ? 10 : 16
  const archCasingPts: [number, number][] = []
  for (let i = 0; i <= archCasingSegs; i++) {
    const t = i / archCasingSegs
    const x = -winHalfW + t * (winHalfW * 2)
    // Offset slightly outward from glass opening rim so arch casing hugs perimeter
    const nx = x === 0 ? 0 : Math.sign(x) * 0.028 * Math.min(1, Math.abs(x) / winHalfW)
    const ny = 0.028 * (1 - 0.45 * Math.abs(x) / winHalfW)
    archCasingPts.push([x + nx, winArchY(x) + ny])
  }
  appendSweptTimberCurveXY(timberGb, archCasingPts, casingW * 0.5, casingBackZ, casingFrontZ, bevel * 0.55, timberTrim)

  // Projecting bevelled wooden window sill + corbel apron
  const sillFrontZ = frontPlasterZ + 0.062 // ~+0.282m
  const sillDepth = sillFrontZ - (winGlassZ - 0.01)
  appendFacadeChamferedBox(
    timberGb,
    0, winBotY - 0.022, (winGlassZ - 0.01 + sillFrontZ) * 0.5,
    winHalfW * 2 + 0.24, 0.064, sillDepth,
    bevel * 0.75, 0, 0, 0,
    timberTrim,
  )
  appendFacadeChamferedBox(
    timberGb,
    0, winBotY - 0.066, frontPlasterZ + 0.024,
    winHalfW * 2 + 0.08, 0.042, 0.068,
    bevel * 0.6, 0, 0, 0,
    timberDark,
  )

  // Recessed diamond-lattice / Gothic lancet window mullions (at z = +0.135, well behind plaster)
  const mullionZ = winGlassZ + 0.018 // front face ~+0.138m (< frontPlasterZ - 0.055)
  const mullionT = 0.022
  const mullionW = 0.020
  for (const frac of [-0.34, 0.34]) {
    const mx = winHalfW * frac
    const topY = winArchY(mx)
    appendFacadeChamferedBox(
      timberGb,
      mx, (winBotY + topY) * 0.5, mullionZ,
      mullionW, topY - winBotY, mullionT,
      0.003, 0, 0, 0,
      timberDark,
    )
  }
  // Horizontal leaded transoms
  for (let r = 1; r <= 4; r++) {
    const ty = winBotY + (winSpringY - winBotY) * (r / 4.2)
    appendFacadeChamferedBox(
      timberGb,
      0, ty, mullionZ,
      winHalfW * 2, mullionW * 0.9, mullionT,
      0.003, 0, 0, 0,
      timberDark,
    )
  }
  // Gothic pointed lancet tracery ribs curving inside the upper arch
  if (lodDrop < 0.7) {
    const tracerySteps = 6
    const centerBarTop = winTopY - 0.02
    appendFacadeChamferedBox(
      timberGb,
      0, (winBotY + centerBarTop) * 0.5, mullionZ,
      mullionW * 0.85, centerBarTop - winBotY, mullionT * 0.9,
      0.003, 0, 0, 0,
      timberDark,
    )
    for (const side of [-1, 1] as const) {
      const ribPts = sampleQuadBezier2D(
        [side * winHalfW * 0.34, winSpringY - 0.04],
        [side * winHalfW * 0.22, winSpringY + winArchRise * 0.56],
        [0, winTopY - 0.05],
        tracerySteps,
      )
      appendSweptTimberCurveXY(timberGb, ribPts, mullionW * 0.42, mullionZ - mullionT * 0.45, mullionZ + mullionT * 0.45, 0.003, timberDark)
      const outerRib = sampleQuadBezier2D(
        [side * winHalfW * 0.34, winSpringY - 0.04],
        [side * winHalfW * 0.62, winSpringY + winArchRise * 0.38],
        [side * winHalfW * 0.92, winArchY(winHalfW * 0.92)],
        tracerySteps,
      )
      appendSweptTimberCurveXY(timberGb, outerRib, mullionW * 0.42, mullionZ - mullionT * 0.45, mullionZ + mullionT * 0.45, 0.003, timberDark)
    }
  }

  // Attic archlet casing frame & slim recessed louver mullions
  const atticFrameFrontZ = frontPlasterZ + 0.024
  const atticFrameBackZ = atticGlassZ - 0.004
  for (const side of [-1, 1] as const) {
    appendFacadeChamferedBox(
      timberGb,
      side * (atticHalfW + 0.022), (atticBotY + atticSpringY) * 0.5, (atticFrameBackZ + atticFrameFrontZ) * 0.5,
      0.048, atticSpringY - atticBotY + 0.02, atticFrameFrontZ - atticFrameBackZ,
      bevel * 0.5, 0, 0, 0,
      timberDark,
    )
  }
  appendFacadeChamferedBox(
    timberGb,
    0, atticBotY - 0.02, (atticFrameBackZ + atticFrameFrontZ + 0.02) * 0.5,
    atticHalfW * 2 + 0.12, 0.046, atticFrameFrontZ - atticFrameBackZ + 0.02,
    bevel * 0.5, 0, 0, 0,
    timberDark,
  )
  const atticArchPts: [number, number][] = []
  for (let i = 0; i <= 10; i++) {
    const x = -atticHalfW + (i / 10) * (atticHalfW * 2)
    atticArchPts.push([x + Math.sign(x) * 0.018 * Math.abs(x) / atticHalfW, atticArchY(x) + 0.018])
  }
  appendSweptTimberCurveXY(timberGb, atticArchPts, 0.024, atticFrameBackZ, atticFrameFrontZ, bevel * 0.45, timberDark)
  // Recessed vertical attic slats at z = +0.134
  for (const frac of [-0.36, 0, 0.36]) {
    const sx = atticHalfW * frac
    const syTop = atticArchY(sx)
    appendFacadeChamferedBox(
      timberGb,
      sx, (atticBotY + syTop) * 0.5, atticGlassZ + 0.014,
      0.018, syTop - atticBotY, 0.018,
      0.002, 0, 0, 0,
      timberDark,
    )
  }

  // =========================================================================
  // 3. VineFacadeRoof: Terracotta Pitched Roof Slopes, Shingle Courses & Ridge
  // =========================================================================
  const roofZOverhang = 0.28
  const roofSpanZ = coreHalfT * 2 + roofZOverhang * 2 // +0.50 to -0.50 at default
  const roofRunX = halfW + 0.24 // ~2.14m
  const roofSlopeLen = roofRunX / Math.cos(pitchRad)
  const roofDeckT = 0.075
  const roofDeckOffsetY = bargeH * 0.5 + roofDeckT * 0.45 // rests flush atop bargeboards

  for (const side of [-1, 1] as const) {
    const midX = side * (roofRunX * 0.5)
    const midY = gableApexY + 0.055 - (roofRunX * 0.5) * roofTan + roofDeckOffsetY
    // Main terracotta roof deck slab
    appendFacadeChamferedBox(
      roofGb,
      midX, midY, 0,
      roofSlopeLen + 0.04, roofDeckT, roofSpanZ,
      bevel, 0, 0, -side * pitchRad,
      makeRoofSampler(0.05),
    )

    // Stepped overlapping terracotta shingle courses for rich stylized roof texture
    const courses = lodDrop > 0.55 ? 3 : 6
    const stepLen = roofSlopeLen / courses
    const cosP = Math.cos(pitchRad)
    const sinP = Math.sin(pitchRad)
    for (let c = 0; c < courses; c++) {
      // Distance down the slope from apex
      const sAlong = (c + 0.52) * stepLen
      const cx = side * (sAlong * cosP)
      const cy = gableApexY + 0.055 - sAlong * sinP + roofDeckOffsetY + roofDeckT * 0.58
      const jitter = (c % 2 === 0 ? 0.16 : -0.10) + (rand() - 0.5) * 0.12
      appendFacadeChamferedBox(
        roofGb,
        cx, cy, 0,
        stepLen * 0.96, 0.036, roofSpanZ + 0.016,
        bevel * 0.65, 0, 0, -side * (pitchRad - 0.045),
        makeRoofSampler(jitter),
      )
    }
  }

  // Projecting terracotta ridge cap crowning the roof apex
  appendFacadeChamferedBox(
    roofGb,
    0, gableApexY + 0.055 + roofDeckOffsetY + roofDeckT * 0.62, 0,
    0.18, 0.09, roofSpanZ + 0.05,
    bevel * 1.4, 0, 0, 0,
    makeRoofSampler(0.32),
  )

  // =========================================================================
  // 4. VineFacadeWindow: Recessed Gothic Pointed-Arch Glass & Attic Glass
  // =========================================================================
  const mainWinColor = makeWindowSampler(winBotY, winTopY)
  const glassBack = winGlassZ - 0.024
  // Main lower rectangular glass pane
  appendTrapezoidPrismZ(
    windowGb,
    -winHalfW, +winHalfW,
    winBotY, winBotY,
    winSpringY, winSpringY,
    glassBack, winGlassZ,
    mainWinColor,
  )
  // Main pointed-arch glass head
  for (let i = 0; i < archSlices; i++) {
    const x0 = -winHalfW + (i / archSlices) * (winHalfW * 2)
    const x1 = -winHalfW + ((i + 1) / archSlices) * (winHalfW * 2)
    appendTrapezoidPrismZ(
      windowGb,
      x0, x1,
      winSpringY, winSpringY,
      winArchY(x0), winArchY(x1),
      glassBack, winGlassZ,
      mainWinColor,
    )
  }

  // Recessed upper attic archlet glass pane
  const atticWinColor = makeWindowSampler(atticBotY, atticSpringY + atticRise)
  appendTrapezoidPrismZ(
    windowGb,
    -atticHalfW, +atticHalfW,
    atticBotY, atticBotY,
    atticSpringY, atticSpringY,
    atticGlassZ - 0.022, atticGlassZ,
    atticWinColor,
  )
  for (let i = 0; i < atticSlices; i++) {
    const x0 = -atticHalfW + (i / atticSlices) * (atticHalfW * 2)
    const x1 = -atticHalfW + ((i + 1) / atticSlices) * (atticHalfW * 2)
    appendTrapezoidPrismZ(
      windowGb,
      x0, x1,
      atticSpringY, atticSpringY,
      atticArchY(x0), atticArchY(x1),
      atticGlassZ - 0.022, atticGlassZ,
      atticWinColor,
    )
  }

  // ---- Finalize Meshes & Materials ---------------------------------------
  const plasterMat = new MeshStandardMaterial({
    name: 'Mat_Facade_Plaster',
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.0,
  })
  const timberMat = new MeshStandardMaterial({
    name: 'Mat_Facade_Timber',
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.0,
  })
  const roofMat = new MeshStandardMaterial({
    name: 'Mat_Facade_Roof',
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.0,
  })
  const windowMat = new MeshStandardMaterial({
    name: 'Mat_Facade_Window',
    vertexColors: true,
    roughness: 0.28,
    metalness: 0.12,
  })

  const parts: Array<{ name: string; gb: GeoBuilder; mat: MeshStandardMaterial }> = [
    { name: 'VineFacadePlaster', gb: plasterGb, mat: plasterMat },
    { name: 'VineFacadeTimber', gb: timberGb, mat: timberMat },
    { name: 'VineFacadeRoof', gb: roofGb, mat: roofMat },
    { name: 'VineFacadeWindow', gb: windowGb, mat: windowMat },
  ]

  const meshes: Mesh[] = []
  const materials: MeshStandardMaterial[] = [plasterMat, timberMat, roofMat, windowMat]
  let triangleCount = 0

  for (const part of parts) {
    const res = finalizeWallGeometry(part.gb)
    const mesh = new Mesh(res.geometry, part.mat)
    mesh.name = part.name
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.userData = { isWallHost: true, role: 'wall-host', kind: 'wall-host' }
    group.add(mesh)
    meshes.push(mesh)
    triangleCount += res.triangles
  }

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
      for (const mat of materials) mat.dispose()
    },
  }
}
