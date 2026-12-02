import { describe, expect, it } from 'vitest'
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Texture,
  Vector3,
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { buildAssemblyItem, type AssemblySharedTextures } from '../src/assembly/builder'
import {
  blankAssemblyScene,
  createClayItem,
  createRockItem,
  detectImportedAssetJson,
  parseAssemblyScene,
} from '../src/assembly/spec'
import { exportGlb, prepareGlbScene } from '../src/export-glb'
import { rockPresetSpec } from '../src/rock/spec'
import {
  createPresetStore,
  parsePresetItem,
  type StorageLike,
} from '../src/studio/preset-store'
import { createTextureRegistry } from '../src/studio/texture-slots'
import { applyClayStructureOps, buildClayAsset, solveClayTriangleBudget } from '../src/clay/assemble'
import {
  CLAY_BLUEPRINT_TEMPLATES,
  createDefaultBlueprintNode,
  extractPresetBlueprint,
} from '../src/clay/blueprint'
import { CLAY_LOD_PRESETS, decimateClayGeometry } from '../src/clay/decimate'
import {
  buildBranchCollarTube,
  buildClay3DFlower,
  buildClayLog,
  buildClayPuff,
  buildFlutedRootTrunk,
  buildInflated3DLeaf,
  buildSculptedFoliagePad,
  buildSmoothUnionClayHull,
} from '../src/clay/geometry-kit'
import {
  createBirchBarkTextures,
  createCarvedBarkTextures,
  createCattailTextures,
  createClayMaterialSet,
  createClayNormalTexture,
  createClayRoughnessTexture,
  createCutWoodTextures,
  createFoliageSwirlTextures,
  createMushroomCapTextures,
  createMushroomStalkTextures,
} from '../src/clay/materials'
import {
  CLAY_ARCHETYPES,
  CLAY_PARAM_SCHEMA,
  CLAY_PHASE1_ARCHETYPES,
  CLAY_PHASE2_ARCHETYPES,
  CLAY_PRESETS,
  CLAY_PRIMITIVE_TYPES,
  defaultClaySpec,
  parseClaySpec,
  type ClayArchetype,
} from '../src/clay/spec'
import {
  generateBroadleafSkeleton,
  generateConiferSkeleton,
} from '../src/clay/tree-skeleton'
// @ts-expect-error ESM .mjs MCP tools module tested directly under Vitest
import { executeMcpTool, MCP_TOOLS } from '../mcp/tools.mjs'

const REQUIRED_PHASE1: readonly ClayArchetype[] = [
  'clay-pine',
  'clay-oak',
  'clay-spreading',
  'clay-stump',
  'clay-blossom-bush',
  'clay-grass-sprig',
  'clay-pebbles',
  'clay-floor-vignette',
]

function computeSignedVolume(geo: BufferGeometry): number {
  const pos = geo.getAttribute('position')
  if (!pos) return 0
  const idx = geo.getIndex()
  const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3)
  let vol6 = 0
  for (let t = 0; t < triCount; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2

    const ax = pos.getX(i0), ay = pos.getY(i0), az = pos.getZ(i0)
    const bx = pos.getX(i1), by = pos.getY(i1), bz = pos.getZ(i1)
    const cx = pos.getX(i2), cy = pos.getY(i2), cz = pos.getZ(i2)

    vol6 +=
      ax * (by * cz - bz * cy) +
      ay * (bz * cx - bx * cz) +
      az * (bx * cy - by * cx)
  }
  return vol6 / 6
}

function collectMeshes(root: { traverse(fn: (obj: unknown) => void): void }): Mesh[] {
  const out: Mesh[] = []
  root.traverse(obj => {
    if (obj instanceof Mesh) out.push(obj)
  })
  return out
}

/**
 * Welds vertices by quantized position (handling triplanar UV seam splits) and counts:
 * - `openEdges`: undirected triangle edges with incidence != 2 (0 === strictly watertight 2-manifold)
 * - `shells`: connected topological surface shells
 */
function analyzeManifoldTopology(geo: BufferGeometry): {
  openEdges: number
  nonManifoldEdges: number
  shells: number
  weldedVertices: number
} {
  const pos = geo.getAttribute('position') as BufferAttribute
  const idx = geo.getIndex()
  const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3)

  const keyToWelded = new Map<string, number>()
  const vMap = new Int32Array(pos.count)
  let weldedCount = 0
  for (let i = 0; i < pos.count; i++) {
    const qx = Math.round(pos.getX(i) * 10000)
    const qy = Math.round(pos.getY(i) * 10000)
    const qz = Math.round(pos.getZ(i) * 10000)
    const key = `${qx},${qy},${qz}`
    let wid = keyToWelded.get(key)
    if (wid === undefined) {
      wid = weldedCount++
      keyToWelded.set(key, wid)
    }
    vMap[i] = wid
  }

  const edgeCounts = new Map<string, number>()
  const adj: number[][] = Array.from({ length: weldedCount }, () => [])

  const addEdge = (a: number, b: number) => {
    if (a === b) return
    const lo = a < b ? a : b
    const hi = a < b ? b : a
    const ek = `${lo}:${hi}`
    edgeCounts.set(ek, (edgeCounts.get(ek) ?? 0) + 1)
    adj[lo].push(hi)
    adj[hi].push(lo)
  }

  for (let t = 0; t < triCount; t++) {
    const a = vMap[idx ? idx.getX(t * 3) : t * 3]
    const b = vMap[idx ? idx.getX(t * 3 + 1) : t * 3 + 1]
    const c = vMap[idx ? idx.getX(t * 3 + 2) : t * 3 + 2]
    if (a === b || b === c || c === a) continue
    addEdge(a, b)
    addEdge(b, c)
    addEdge(c, a)
  }

  let openEdges = 0
  let nonManifoldEdges = 0
  for (const cnt of edgeCounts.values()) {
    if (cnt === 1) openEdges++
    else if (cnt > 2) nonManifoldEdges++
  }

  const visited = new Uint8Array(weldedCount)
  let shells = 0
  const queue: number[] = []
  for (let i = 0; i < weldedCount; i++) {
    if (visited[i] || adj[i].length === 0) continue
    shells++
    visited[i] = 1
    queue.push(i)
    for (let head = 0; head < queue.length; head++) {
      const u = queue[head]
      for (const v of adj[u]) {
        if (!visited[v]) {
          visited[v] = 1
          queue.push(v)
        }
      }
    }
    queue.length = 0
  }

  return { openEdges, nonManifoldEdges, shells, weldedVertices: weldedCount }
}

function assertGeometryHygiene(mesh: Mesh, label: string): void {
  const geo = mesh.geometry as BufferGeometry
  const pos = geo.getAttribute('position') as BufferAttribute | undefined
  const norm = geo.getAttribute('normal') as BufferAttribute | undefined
  const uv = geo.getAttribute('uv') as BufferAttribute | undefined
  const col = geo.getAttribute('color') as BufferAttribute | undefined

  expect(pos, `${label} missing position`).toBeDefined()
  expect(norm, `${label} missing normal`).toBeDefined()
  expect(uv, `${label} missing uv`).toBeDefined()
  expect(col, `${label} missing color`).toBeDefined()

  expect(pos!.count, `${label} empty geometry`).toBeGreaterThan(12)
  expect(norm!.count).toBe(pos!.count)
  expect(uv!.count).toBe(pos!.count)
  expect(col!.count).toBe(pos!.count)

  let minC = Infinity
  let maxC = -Infinity
  let minU = Infinity
  let maxU = -Infinity
  let minV = Infinity
  let maxV = -Infinity

  for (let i = 0; i < pos!.count; i++) {
    const px = pos!.getX(i)
    const py = pos!.getY(i)
    const pz = pos!.getZ(i)
    expect(Number.isFinite(px), `${label} NaN pos.x at ${i}`).toBe(true)
    expect(Number.isFinite(py), `${label} NaN pos.y at ${i}`).toBe(true)
    expect(Number.isFinite(pz), `${label} NaN pos.z at ${i}`).toBe(true)

    const nx = norm!.getX(i)
    const ny = norm!.getY(i)
    const nz = norm!.getZ(i)
    expect(Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz), `${label} NaN normal at ${i}`).toBe(true)
    const nLen = Math.hypot(nx, ny, nz)
    expect(nLen, `${label} non-unit normal at ${i}`).toBeGreaterThan(0.98)
    expect(nLen, `${label} non-unit normal at ${i}`).toBeLessThan(1.02)

    const u = uv!.getX(i)
    const v = uv!.getY(i)
    expect(Number.isFinite(u) && Number.isFinite(v), `${label} NaN uv at ${i}`).toBe(true)
    if (u < minU) minU = u
    if (u > maxU) maxU = u
    if (v < minV) minV = v
    if (v > maxV) maxV = v

    const cr = col!.getX(i)
    const cg = col!.getY(i)
    const cb = col!.getZ(i)
    expect(Number.isFinite(cr) && Number.isFinite(cg) && Number.isFinite(cb), `${label} NaN color at ${i}`).toBe(true)
    expect(cr).toBeGreaterThanOrEqual(-1e-4)
    expect(cr).toBeLessThanOrEqual(1.0001)
    expect(cg).toBeGreaterThanOrEqual(-1e-4)
    expect(cg).toBeLessThanOrEqual(1.0001)
    expect(cb).toBeGreaterThanOrEqual(-1e-4)
    expect(cb).toBeLessThanOrEqual(1.0001)
    const lum = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb
    if (lum < minC) minC = lum
    if (lum > maxC) maxC = lum
  }

  expect(maxU - minU, `${label} degenerate U range`).toBeGreaterThan(1e-3)
  expect(maxV - minV, `${label} degenerate V range`).toBeGreaterThan(1e-3)
  expect(maxC - minC, `${label} flat unshaded vertex colors`).toBeGreaterThan(1e-3)

  // Solid 3D thickness check: every mesh has non-zero 3D extent & positive outward signed volume
  geo.computeBoundingBox()
  const bb = geo.boundingBox!
  const size = bb.getSize(new Vector3())
  expect(size.x, `${label} zero X thickness`).toBeGreaterThan(0.01)
  expect(size.y, `${label} zero Y thickness`).toBeGreaterThan(0.01)
  expect(size.z, `${label} zero Z thickness`).toBeGreaterThan(0.01)

  const signedVol = computeSignedVolume(geo)
  expect(signedVol, `${label} must be solid 3D outward-wound mesh (no flat 0-thickness cards)`).toBeGreaterThan(1e-5)

  // Material matte-clay contract check (zero glossy plastic glare, zero alpha-cutout cards)
  const mat = mesh.material as MeshStandardMaterial
  expect(mat).toBeInstanceOf(MeshStandardMaterial)
  expect(mat.transparent, `${label} must not be alpha-transparent card`).toBe(false)
  expect(mat.alphaTest, `${label} must not use alphaTest leaf cards`).toBe(0)
  expect(mat.metalness, `${label} matte clay metalness must be 0`).toBe(0)
  expect(mat.roughness, `${label} matte clay roughness must prevent plastic glare`).toBeGreaterThanOrEqual(0.72)
  expect(mat.roughness).toBeLessThanOrEqual(0.96)
  expect(mat.vertexColors, `${label} must enable vertexColors`).toBe(true)
}

async function withNodeGlbEnv<T>(fn: () => Promise<T>): Promise<T> {
  const png1x1 = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
    0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0xf0,
    0x1f, 0x00, 0x05, 0x00, 0x01, 0xff, 0x89, 0x99, 0x3d, 0x1d, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45,
    0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  ])
  const g = globalThis as Record<string, unknown>
  const prevFileReader = g.FileReader
  const prevOffscreen = g.OffscreenCanvas
  const prevImageData = g.ImageData
  const prevCreateBitmap = g.createImageBitmap
  const prevSelf = g.self
  const prevFetch = g.fetch
  const origCreateObjectURL = URL.createObjectURL
  const origRevokeObjectURL = URL.revokeObjectURL
  const blobStore = new Map<string, Blob>()
  let urlCounter = 0

  if (!prevSelf) g.self = globalThis
  if (!prevFileReader) {
    g.FileReader = class NodeFileReader {
      result: ArrayBuffer | null = null
      onloadend: (() => void) | null = null
      readAsArrayBuffer(blob: Blob) {
        blob.arrayBuffer().then(ab => {
          this.result = ab
          this.onloadend?.()
        })
      }
    }
  }
  if (!prevImageData) {
    g.ImageData = class MockImageData {
      data: Uint8ClampedArray
      width: number
      height: number
      constructor(data: Uint8ClampedArray, width: number, height: number) {
        this.data = data
        this.width = width
        this.height = height
      }
    }
  }
  if (!prevOffscreen) {
    g.OffscreenCanvas = class MockOffscreenCanvas {
      width: number
      height: number
      constructor(w: number, h: number) {
        this.width = w
        this.height = h
      }
      getContext() {
        return {
          translate() {},
          scale() {},
          putImageData() {},
          drawImage() {},
          getImageData: (_x: number, _y: number, w: number, h: number) => ({
            data: new Uint8ClampedArray(w * h * 4),
          }),
        }
      }
      async convertToBlob() {
        return new Blob([png1x1], { type: 'image/png' })
      }
    }
  }
  if (!prevCreateBitmap) {
    g.createImageBitmap = async () => ({ width: 2, height: 2, close() {} })
  }
  URL.createObjectURL = (obj: Blob | MediaSource) => {
    const id = `blob:mock-clay-${++urlCounter}`
    if (obj instanceof Blob) blobStore.set(id, obj)
    return id
  }
  URL.revokeObjectURL = (url: string) => {
    blobStore.delete(url)
  }
  g.fetch = async (input: unknown, init?: RequestInit) => {
    const key = typeof input === 'string' ? input : (input as { url?: string })?.url ?? ''
    const blob = blobStore.get(key)
    if (blob) {
      return new Response(blob, { status: 200, headers: { 'Content-Type': blob.type || 'image/png' } })
    }
    return (prevFetch as typeof fetch)(input as RequestInfo | URL, init)
  }

  try {
    return await fn()
  } finally {
    URL.createObjectURL = origCreateObjectURL
    URL.revokeObjectURL = origRevokeObjectURL
    g.fetch = prevFetch
    if (!prevSelf) delete g.self
    if (!prevFileReader) delete g.FileReader
    if (!prevImageData) delete g.ImageData
    if (!prevOffscreen) delete g.OffscreenCanvas
    if (!prevCreateBitmap) delete g.createImageBitmap
  }
}

describe('Clay Studio — Phase 1 & 2 Spec, Clamping, Presets & Legacy Compat', () => {
  it('registers all 23 Phase 1 + Phase 2 presets with exact category counts (7 trees / 3 shrubs / 5 plants / 6 props / 2 dioramas)', () => {
    expect(CLAY_ARCHETYPES.length).toBe(23)
    expect(CLAY_PRESETS.length).toBe(23)
    expect(CLAY_PHASE1_ARCHETYPES.length).toBe(8)
    expect(CLAY_PHASE2_ARCHETYPES.length).toBe(15)

    const counts: Record<string, number> = {}
    for (const id of CLAY_ARCHETYPES) {
      const preset = CLAY_PRESETS.find(p => p.id === id)
      expect(preset, `missing preset ${id}`).toBeDefined()
      expect(preset!.phase1Ready, `${id} should be ready in Phase 2`).toBe(true)
      expect(preset!.name.length).toBeGreaterThan(0)
      counts[preset!.category] = (counts[preset!.category] ?? 0) + 1
    }
    expect(counts).toEqual({
      tree: 7,
      shrub: 3,
      plant: 5,
      prop: 6,
      diorama: 2,
    })

    for (const id of REQUIRED_PHASE1) {
      expect(CLAY_PHASE1_ARCHETYPES).toContain(id)
    }
    const spreading = CLAY_PRESETS.find(p => p.id === 'clay-spreading')!
    expect(spreading.benchmarkTag).toBe('标杆 2B')
    const diorama = CLAY_PRESETS.find(p => p.id === 'clay-forest-diorama')!
    expect(diorama.category).toBe('diorama')
  })

  it('round-trips all 23 presets cleanly through JSON + parseClaySpec and preserves legacy JSON compatibility', () => {
    for (const id of CLAY_ARCHETYPES) {
      const spec = defaultClaySpec(id)
      const json = JSON.stringify(spec)
      const reparsed = parseClaySpec(JSON.parse(json))
      expect(reparsed).toEqual(spec)
    }

    // Legacy JSON without new branches / forkHeight / padFlatness / boughFlare + old 'clay-spreading-oak' alias
    const legacyRaw = {
      archetype: 'clay-spreading-oak',
      seed: 777,
      scale: 1.0,
      trunk: { height: 1.1, radius: 0.24, rootCount: 5, rootSpread: 0.65, fluteDepth: 0.45 },
      canopy: { puffCount: 6, accentBeads: 0, dimpleStrength: 0.3, spread: 1.1, height: 1.0 },
      pine: { tiers: 5, lobes: 8, droop: 0.3, taper: 0.7, lobePlumpness: 0.65 },
    }
    const migrated = parseClaySpec(legacyRaw)
    expect(migrated.archetype).toBe('clay-spreading')
    expect(migrated.seed).toBe(777)
    expect(migrated.trunk.forkHeight).toBeGreaterThanOrEqual(0.35)
    expect(migrated.trunk.forkHeight).toBeLessThanOrEqual(0.75)
    expect(migrated.branches.count).toBeGreaterThanOrEqual(3)
    expect(migrated.branches.levels).toBeGreaterThanOrEqual(1)
    expect(migrated.canopy.padFlatness).toBeGreaterThanOrEqual(0.45)
    expect(migrated.canopy.fusionSmoothness).toBeGreaterThanOrEqual(0.02)
    expect(migrated.canopy.fusionSmoothness).toBeLessThanOrEqual(0.14)
    expect(migrated.pine.boughFlare).toBeGreaterThanOrEqual(0.3)
  })

  it('strictly clamps extreme/NaN/malformed inputs in parseClaySpec with zero NaNs', () => {
    const dirty = {
      archetype: 'non-existent-tree',
      seed: Number.NaN,
      scale: -999,
      pine: { tiers: 999, lobes: 1, droop: Infinity, taper: -5, lobePlumpness: 'oops', boughFlare: 5, tierGap: -2 },
      canopy: {
        puffCount: -10,
        accentBeads: 999,
        dimpleStrength: NaN,
        spread: 99,
        height: 0,
        padFlatness: 9,
        lobeSoftness: -3,
        fusionSmoothness: 5.5,
      },
      trunk: { height: -2, radius: 50, rootCount: 1, rootSpread: 999, fluteDepth: -0.5, forkHeight: 9, lean: -1 },
      branches: { levels: 99, count: 0, spread: -5, arch: Infinity, taper: 2 },
      foliage: { leafThickness: 99, bladeCount: 0, sprigCount: -4 },
      flowers: { density: 5, size: -1, petalCount: 99 },
      stump: { rings: 0, topBevel: 5 },
      pebbles: { count: 99, flatness: -2 },
      material: { roughness: 0.05, aoStrength: 10, microGrain: -1, subdivision: 'ultra-fake' },
      colors: {
        primary: 'not-a-color',
        secondary: '#123',
        deep: 42,
        bark: '#774a28',
        barkGroove: '',
        cutWood: '#GGGGGG',
        cutWoodRing: null,
        stone: undefined,
        flowerPetal: '#f7f5ee',
        flowerCore: '#f2c230',
      },
    }
    const parsed = parseClaySpec(dirty)
    expect(CLAY_ARCHETYPES).toContain(parsed.archetype)
    expect(Number.isFinite(parsed.seed)).toBe(true)
    expect(parsed.scale).toBeGreaterThan(0)
    expect(parsed.pine.tiers).toBeLessThanOrEqual(8)
    expect(parsed.pine.boughFlare).toBeGreaterThanOrEqual(0.3)
    expect(parsed.pine.boughFlare).toBeLessThanOrEqual(1.0)
    expect(parsed.pine.tierGap).toBeGreaterThanOrEqual(0.2)
    expect(parsed.pine.tierGap).toBeLessThanOrEqual(0.8)
    expect(parsed.trunk.forkHeight).toBeGreaterThanOrEqual(0.35)
    expect(parsed.trunk.forkHeight).toBeLessThanOrEqual(0.75)
    expect(parsed.trunk.lean).toBeGreaterThanOrEqual(0)
    expect(parsed.trunk.lean).toBeLessThanOrEqual(0.35)
    expect(parsed.branches.levels).toBeGreaterThanOrEqual(1)
    expect(parsed.branches.levels).toBeLessThanOrEqual(2)
    expect(parsed.branches.count).toBeGreaterThanOrEqual(3)
    expect(parsed.branches.count).toBeLessThanOrEqual(7)
    expect(parsed.branches.spread).toBeGreaterThanOrEqual(0.35)
    expect(parsed.branches.spread).toBeLessThanOrEqual(1.0)
    expect(parsed.branches.taper).toBeGreaterThanOrEqual(0.45)
    expect(parsed.branches.taper).toBeLessThanOrEqual(0.82)
    expect(parsed.canopy.padFlatness).toBeGreaterThanOrEqual(0.45)
    expect(parsed.canopy.padFlatness).toBeLessThanOrEqual(1.0)
    expect(parsed.canopy.fusionSmoothness).toBeGreaterThanOrEqual(0.02)
    expect(parsed.canopy.fusionSmoothness).toBeLessThanOrEqual(0.14)
    expect(parseClaySpec({ archetype: 'clay-oak', canopy: { fusionSmoothness: -2 } }).canopy.fusionSmoothness).toBe(0.02)
    expect(parseClaySpec({ archetype: 'clay-oak', canopy: { fusionSmoothness: 0.095 } }).canopy.fusionSmoothness).toBeCloseTo(0.095, 6)
    expect(parsed.material.roughness).toBeGreaterThanOrEqual(0.76)
    expect(parsed.material.roughness).toBeLessThanOrEqual(0.94)

    const walk = (v: unknown) => {
      if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true)
      else if (v && typeof v === 'object') {
        for (const val of Object.values(v)) walk(val)
      }
    }
    walk(parsed)
    for (const hex of Object.values(parsed.colors)) {
      expect(hex).toMatch(/^#[0-9a-fA-F]{6}$/)
    }

    expect(() => parseClaySpec(null)).not.toThrow()
    expect(() => parseClaySpec(undefined)).not.toThrow()
    expect(() => parseClaySpec('bad')).not.toThrow()
  })
})

describe('Clay Studio — Botanical Tree Skeletons & Geometry Kit', () => {
  it('generates real multi-level botanical broadleaf skeletons (trunk -> primary boughs -> secondary sub-branches -> crown pad anchors)', () => {
    for (const mode of ['oak', 'spreading'] as const) {
      const spec = defaultClaySpec(mode === 'oak' ? 'clay-oak' : 'clay-spreading')
      const skelA = generateBroadleafSkeleton(spec, mode)
      const skelB = generateBroadleafSkeleton(spec, mode)

      const primaries = skelA.branches.filter(b => b.level === 1)
      const secondaries = skelA.branches.filter(b => b.level === 2)
      expect(primaries.length, `${mode} primary scaffold boughs`).toBeGreaterThanOrEqual(3)
      expect(secondaries.length, `${mode} secondary sub-branches`).toBeGreaterThanOrEqual(2)
      expect(skelA.crownAnchors.length, `${mode} crown pad anchors`).toBeGreaterThanOrEqual(4)

      // Every primary attaches to 'trunk', every secondary attaches to a real primary branch id
      const primaryIds = new Set(primaries.map(b => b.id))
      for (const p of primaries) {
        expect(p.parentId).toBe('trunk')
        expect(p.points.length).toBeGreaterThanOrEqual(3)
        expect(p.startRadius).toBeGreaterThan(p.endRadius)
        expect(p.length).toBeGreaterThan(0.1)
      }
      for (const s of secondaries) {
        expect(primaryIds.has(s.parentId)).toBe(true)
        expect(s.startRadius).toBeGreaterThan(s.endRadius)
      }

      // Every crown pad anchor maps cleanly to a real skeleton branch
      const allBranchIds = new Set(skelA.branches.map(b => b.id))
      for (const anchor of skelA.crownAnchors) {
        expect(allBranchIds.has(anchor.branchId) || anchor.branchId === 'trunk').toBe(true)
        expect(anchor.radius).toBeGreaterThan(0.15)
        expect(Number.isFinite(anchor.center.x) && Number.isFinite(anchor.center.y) && Number.isFinite(anchor.center.z)).toBe(true)
      }

      // Deterministic skeleton generation
      expect(skelA.branches.length).toBe(skelB.branches.length)
      expect(skelA.crownAnchors.length).toBe(skelB.crownAnchors.length)
      expect(skelA.crownAnchors[0].center.toArray()).toEqual(skelB.crownAnchors[0].center.toArray())
    }
  })

  it('generates real horizontal conifer whorl skeletons with staggered outward-sweeping boughs', () => {
    const spec = defaultClaySpec('clay-pine')
    const conifer = generateConiferSkeleton(spec)
    expect(conifer.whorls.length).toBe(spec.pine.tiers)
    for (let i = 0; i < conifer.whorls.length; i++) {
      const w = conifer.whorls[i]
      expect(w.boughs.length).toBeGreaterThanOrEqual(5)
      if (i > 0) {
        // Upper whorls sit higher and taper narrower toward the apex
        expect(w.yCollar).toBeGreaterThan(conifer.whorls[i - 1].yCollar)
      }
      for (const b of w.boughs) {
        expect(b.length).toBeGreaterThan(0.1)
        expect(b.thickness).toBeGreaterThan(0.03)
        expect(b.points.length).toBeGreaterThanOrEqual(3)
      }
    }
  })

  it('produces watertight solid 3D primitives for branch collar tube, sculpted foliage pad, puff, trunk, 3D leaf, and 3D flower', () => {
    const branch = buildBranchCollarTube({
      points: [new Vector3(0, 0.8, 0), new Vector3(0.45, 1.25, 0.15), new Vector3(0.95, 1.55, 0.25)],
      startRadius: 0.14,
      endRadius: 0.05,
      collarFlare: 0.42,
      seed: 11,
    })
    expect(computeSignedVolume(branch)).toBeGreaterThan(0.005)
    branch.dispose()

    const pad = buildSculptedFoliagePad({
      radius: 0.62,
      flatness: 0.58,
      lobeCount: 6,
      lobeSoftness: 0.64,
      seed: 22,
    })
    expect(computeSignedVolume(pad)).toBeGreaterThan(0.1)
    pad.dispose()

    const puff = buildClayPuff({ radius: 0.45, dimpleCount: 3, dimpleDepth: 0.14, seed: 7 })
    expect(computeSignedVolume(puff)).toBeGreaterThan(0.1)
    puff.dispose()

    const trunk = buildFlutedRootTrunk({
      height: 0.7,
      bottomRadius: 0.3,
      topRadius: 0.22,
      rootCount: 6,
      midCurve: [0.06, -0.04],
      withTopCap: true,
    })
    expect(computeSignedVolume(trunk.barkGeometry)).toBeGreaterThan(0.05)
    expect(trunk.capGeometry).toBeDefined()
    expect(trunk.sampleCenter(0.5).y).toBeCloseTo(0.35, 1)
    trunk.barkGeometry.dispose()
    trunk.capGeometry?.dispose()

    const leaf = buildInflated3DLeaf({ length: 0.4, width: 0.09, thickness: 0.032, shape: 'blade' })
    expect(computeSignedVolume(leaf)).toBeGreaterThan(1e-5)
    leaf.dispose()

    const flower = buildClay3DFlower({ radius: 0.08, petalCount: 5, seed: 42 })
    flower.computeBoundingBox()
    const fSize = flower.boundingBox!.getSize(new Vector3())
    expect(fSize.x).toBeGreaterThan(0.08)
    expect(fSize.x).toBeLessThan(0.32)
    expect(computeSignedVolume(flower)).toBeGreaterThan(1e-6)
    flower.dispose()

    // V3 Smooth-Union Clay Hull: watertight 1-shell manifold (0 open edges) with live smoothK fillet control
    const lobes = [
      { center: [0, 0.55, 0] as [number, number, number], radii: [0.56, 0.50, 0.52] as [number, number, number] },
      { center: [-0.46, 0.36, 0.14] as [number, number, number], radii: [0.42, 0.38, 0.40] as [number, number, number], flattenBottom: 0.25 },
      { center: [0.48, 0.34, -0.10] as [number, number, number], radii: [0.44, 0.38, 0.38] as [number, number, number], flattenBottom: 0.25 },
      { center: [0.05, 0.40, 0.44] as [number, number, number], radii: [0.38, 0.35, 0.36] as [number, number, number] },
      { center: [-0.06, 0.90, -0.02] as [number, number, number], radii: [0.40, 0.36, 0.38] as [number, number, number] },
    ]
    const hullTight = buildSmoothUnionClayHull(lobes, { smoothK: 0.05, resolution: 14, seed: 31 })
    const hullSoft = buildSmoothUnionClayHull(lobes, { smoothK: 0.22, resolution: 14, seed: 31 })
    const topoTight = analyzeManifoldTopology(hullTight)
    const topoSoft = analyzeManifoldTopology(hullSoft)
    expect(topoTight.shells).toBe(1)
    expect(topoTight.openEdges).toBe(0)
    expect(topoSoft.shells).toBe(1)
    expect(topoSoft.openEdges).toBe(0)
    const volTight = computeSignedVolume(hullTight)
    const volSoft = computeSignedVolume(hullSoft)
    expect(volTight).toBeGreaterThan(0.35)
    // Larger smoothK blends concave fillets outward, measurably increasing fused hull volume
    expect(volSoft).toBeGreaterThan(volTight * 1.03)
    hullTight.dispose()
    hullSoft.dispose()

    // Phase 2 horizontal clay log primitive (plain & with sawn knot stub)
    const logPlain = buildClayLog({ length: 1.1, radius: 0.24, seed: 17 })
    expect(computeSignedVolume(logPlain.barkGeometry)).toBeGreaterThan(0.1)
    expect(computeSignedVolume(logPlain.capGeometry)).toBeGreaterThan(1e-4)
    logPlain.barkGeometry.dispose()
    logPlain.capGeometry.dispose()

    const logKnot = buildClayLog({ length: 1.15, radius: 0.24, withKnotStub: true, seed: 29 })
    expect(computeSignedVolume(logKnot.barkGeometry)).toBeGreaterThan(0.1)
    expect(computeSignedVolume(logKnot.capGeometry)).toBeGreaterThan(1e-4)
    logKnot.barkGeometry.dispose()
    logKnot.capGeometry.dispose()
  })

  it('creates all 9 matte clay PBR materials and procedural DataTextures headlessly', () => {
    const spec = defaultClaySpec('clay-floor-vignette')
    const mats = createClayMaterialSet(spec)
    const list = [
      mats.foliage,
      mats.bark,
      mats.cutWood,
      mats.stone,
      mats.flower,
      mats.birchBark,
      mats.mushroomCap,
      mats.mushroomStalk,
      mats.cattail,
    ]
    expect(list.map(m => m.name)).toEqual([
      'Mat_Clay_Foliage',
      'Mat_Clay_Bark',
      'Mat_Clay_CutWood',
      'Mat_Clay_Stone',
      'Mat_Clay_Flower',
      'Mat_Clay_BirchBark',
      'Mat_Clay_MushroomCap',
      'Mat_Clay_MushroomStalk',
      'Mat_Clay_Cattail',
    ])
    for (const mat of list) {
      expect(mat.metalness).toBe(0)
      expect(mat.roughness).toBeGreaterThanOrEqual(0.74)
      expect(mat.roughness).toBeLessThanOrEqual(0.95)
      expect(mat.vertexColors).toBe(true)
      expect(mat.normalMap).toBeTruthy()
      expect(mat.roughnessMap).toBeTruthy()
    }
    expect(mats.cutWood.map).toBeTruthy()
    expect(mats.cutWood.map!.userData.rawRgba).toBeDefined()
    expect(mats.birchBark.map?.userData.rawRgba.width).toBe(256)
    expect(mats.mushroomCap.map?.userData.rawRgba.width).toBe(256)
    expect(mats.mushroomStalk.map?.userData.rawRgba.width).toBe(256)
    expect(mats.cattail.map?.userData.rawRgba.width).toBe(256)

    const bb = createBirchBarkTextures(64, 606)
    const mc = createMushroomCapTextures(64, 707)
    const ms = createMushroomStalkTextures(64, 808)
    const ct = createCattailTextures(64, 909)
    expect(bb.map.userData.rawRgba.width).toBe(64)
    expect(mc.map.userData.rawRgba.width).toBe(64)
    expect(ms.map.userData.rawRgba.width).toBe(64)
    expect(ct.map.userData.rawRgba.width).toBe(64)
    bb.map.dispose(); bb.normalMap.dispose()
    mc.map.dispose(); mc.normalMap.dispose()
    ms.map.dispose(); ms.normalMap.dispose()
    ct.map.dispose(); ct.normalMap.dispose()

    // V3 carved sinuous bark & foliage swirl maps wired on Mat_Clay_Bark and Mat_Clay_Foliage
    expect(mats.bark.map).toBeTruthy()
    expect(mats.bark.map!.name).toBe('ClayCarvedBark_BaseColor')
    expect(mats.bark.map!.userData.rawRgba.width).toBe(256)
    expect(mats.bark.normalMap!.name).toBe('ClayCarvedBark_Normal')
    expect(mats.foliage.map).toBeTruthy()
    expect(mats.foliage.map!.name).toBe('ClayFoliageSwirl_BaseColor')
    expect(mats.foliage.map!.userData.rawRgba.width).toBe(256)
    expect(mats.foliage.normalMap!.name).toBe('ClayFoliageSwirl_Normal')

    // Standalone procedural V3 bark & swirl texture determinism + non-flat contrast checks
    const barkA = createCarvedBarkTextures(64, 404)
    const barkB = createCarvedBarkTextures(64, 404)
    const barkBytesA = (barkA.map.image as { data: Uint8Array }).data
    const barkBytesB = (barkB.map.image as { data: Uint8Array }).data
    expect(Array.from(barkBytesA.slice(0, 96))).toEqual(Array.from(barkBytesB.slice(0, 96)))
    let bMin = 255, bMax = 0
    for (let i = 0; i < barkBytesA.length; i += 4) {
      if (barkBytesA[i] < bMin) bMin = barkBytesA[i]
      if (barkBytesA[i] > bMax) bMax = barkBytesA[i]
    }
    expect(bMax - bMin, 'carved bark albedo must contain distinct grooves & ridge highlights').toBeGreaterThan(60)

    const swirlA = createFoliageSwirlTextures(64, 505)
    const swirlB = createFoliageSwirlTextures(64, 505)
    const swirlBytesA = (swirlA.map.image as { data: Uint8Array }).data
    const swirlBytesB = (swirlB.map.image as { data: Uint8Array }).data
    expect(Array.from(swirlBytesA.slice(0, 96))).toEqual(Array.from(swirlBytesB.slice(0, 96)))
    let sMin = 255, sMax = 0
    for (let i = 0; i < swirlBytesA.length; i += 4) {
      if (swirlBytesA[i + 1] < sMin) sMin = swirlBytesA[i + 1]
      if (swirlBytesA[i + 1] > sMax) sMax = swirlBytesA[i + 1]
    }
    expect(sMax - sMin, 'foliage swirl albedo must have gentle organic variation').toBeGreaterThan(15)

    barkA.map.dispose(); barkA.normalMap.dispose()
    barkB.map.dispose(); barkB.normalMap.dispose()
    swirlA.map.dispose(); swirlA.normalMap.dispose()
    swirlB.map.dispose(); swirlB.normalMap.dispose()

    const nA = createClayNormalTexture(64, 101)
    const nB = createClayNormalTexture(64, 101)
    expect(Array.from((nA.image as { data: Uint8Array }).data.slice(0, 64))).toEqual(
      Array.from((nB.image as { data: Uint8Array }).data.slice(0, 64)),
    )
    const rA = createClayRoughnessTexture(64, 202)
    expect((rA.image as { data: Uint8Array }).data.length).toBe(64 * 64 * 4)
    const cw = createCutWoodTextures({ rings: 5, size: 64 })
    expect(cw.map.userData.rawRgba.width).toBe(64)
    expect(cw.normalMap.userData.rawRgba.width).toBe(64)

    nA.dispose()
    nB.dispose()
    rA.dispose()
    cw.map.dispose()
    cw.normalMap.dispose()
    mats.dispose()
  })
})

describe('Clay Studio — All 8 Phase 1 Benchmarks Contract & Determinism', () => {
  it('builds all 8 Phase 1 presets deterministically with grounded minY, solid 3D geometry, unit normals, valid UVs & colors', () => {
    for (const id of REQUIRED_PHASE1) {
      const spec = defaultClaySpec(id)
      const a = buildClayAsset(spec)
      const b = buildClayAsset(spec)

      expect(a.stats.parts, `${id} parts`).toBeGreaterThanOrEqual(1)
      expect(a.stats.vertices, `${id} vertices`).toBeGreaterThan(100)
      expect(a.stats.triangles, `${id} triangles`).toBeGreaterThan(100)
      expect(a.stats.parts).toBe(b.stats.parts)
      expect(a.stats.vertices).toBe(b.stats.vertices)
      expect(a.stats.triangles).toBe(b.stats.triangles)

      expect(Math.abs(a.bounds.min.y), `${id} bounds.min.y`).toBeLessThanOrEqual(0.01)
      a.group.updateMatrixWorld(true)
      const worldBox = new Box3().setFromObject(a.group)
      expect(Math.abs(worldBox.min.y), `${id} worldBox.min.y`).toBeLessThanOrEqual(0.01)
      expect(worldBox.max.y, `${id} height`).toBeGreaterThan(0.15)

      // All 3 Phase 1 tree benchmarks attach structured skeleton telemetry on userData.claySkeleton
      if (id === 'clay-pine' || id === 'clay-oak' || id === 'clay-spreading') {
        expect(a.group.userData.claySkeleton, `${id} missing userData.claySkeleton`).toBeDefined()
      }

      const meshesA = collectMeshes(a.group)
      const meshesB = collectMeshes(b.group)
      expect(meshesA.length).toBe(a.stats.parts)
      expect(meshesA.length).toBe(meshesB.length)

      for (let i = 0; i < meshesA.length; i++) {
        assertGeometryHygiene(meshesA[i], `${id}/${meshesA[i].name || i}`)

        const posA = meshesA[i].geometry.getAttribute('position') as BufferAttribute
        const posB = meshesB[i].geometry.getAttribute('position') as BufferAttribute
        const colA = meshesA[i].geometry.getAttribute('color') as BufferAttribute
        const colB = meshesB[i].geometry.getAttribute('color') as BufferAttribute
        expect(posA.count).toBe(posB.count)
        const stride = Math.max(1, Math.floor(posA.count / 120))
        for (let v = 0; v < posA.count; v += stride) {
          expect(posA.getX(v)).toBe(posB.getX(v))
          expect(posA.getY(v)).toBe(posB.getY(v))
          expect(posA.getZ(v)).toBe(posB.getZ(v))
          expect(colA.getX(v)).toBe(colB.getX(v))
          expect(colA.getY(v)).toBe(colB.getY(v))
          expect(colA.getZ(v)).toBe(colB.getZ(v))
        }
      }

      a.dispose()
      expect(() => a.dispose()).not.toThrow()
      b.dispose()
    }
  })

  it('responds cleanly to real botanical skeleton sliders (branches, forkHeight, padFlatness, boughFlare) & seed', () => {
    // Pine: subdivision scales monotonically & boughFlare widens silhouette
    const basePine = defaultClaySpec('clay-pine')
    const pineLow = buildClayAsset({ ...basePine, material: { ...basePine.material, subdivision: 'low' } })
    const pineMed = buildClayAsset(basePine)
    const pineHigh = buildClayAsset({ ...basePine, material: { ...basePine.material, subdivision: 'high' } })
    expect(pineLow.stats.triangles).toBeLessThan(pineMed.stats.triangles)
    expect(pineMed.stats.triangles).toBeLessThan(pineHigh.stats.triangles)

    const pineNarrow = buildClayAsset({ ...basePine, pine: { ...basePine.pine, boughFlare: 0.35 } })
    const pineWide = buildClayAsset({ ...basePine, pine: { ...basePine.pine, boughFlare: 0.98 } })
    expect(pineWide.bounds.getSize(new Vector3()).x).toBeGreaterThan(pineNarrow.bounds.getSize(new Vector3()).x)
    pineLow.dispose(); pineMed.dispose(); pineHigh.dispose(); pineNarrow.dispose(); pineWide.dispose()

    // Spreading tree: branches.count & branches.spread measurably grow branching geometry & span
    const baseSpread = defaultClaySpec('clay-spreading')
    const spCompact = buildClayAsset({ ...baseSpread, branches: { ...baseSpread.branches, count: 3, spread: 0.42 } })
    const spWide = buildClayAsset({ ...baseSpread, branches: { ...baseSpread.branches, count: 6, spread: 0.96 } })
    expect(spWide.stats.triangles).toBeGreaterThan(spCompact.stats.triangles)
    expect(spWide.bounds.getSize(new Vector3()).x).toBeGreaterThan(spCompact.bounds.getSize(new Vector3()).x * 1.05)
    spCompact.dispose(); spWide.dispose()

    // Oak: different seed produces different geometry & zero marble pimple beads by default
    const oakSpec = defaultClaySpec('clay-oak')
    expect(oakSpec.canopy.accentBeads).toBe(0)
    const oak1 = buildClayAsset({ ...oakSpec, seed: 101 })
    const oak2 = buildClayAsset({ ...oakSpec, seed: 202 })
    const pos1 = collectMeshes(oak1.group)[1].geometry.getAttribute('position') as BufferAttribute
    const pos2 = collectMeshes(oak2.group)[1].geometry.getAttribute('position') as BufferAttribute
    let diff = 0
    const len = Math.min(pos1.count, pos2.count)
    for (let i = 0; i < len; i += 7) {
      diff += Math.abs(pos1.getX(i) - pos2.getX(i)) + Math.abs(pos1.getY(i) - pos2.getY(i))
    }
    expect(diff).toBeGreaterThan(0.05)
    oak1.dispose(); oak2.dispose()

    // Blossom bush & stump & floor vignette regression checks
    const bushSpec = defaultClaySpec('clay-blossom-bush')
    const bushWith = buildClayAsset(bushSpec)
    const bushNone = buildClayAsset({ ...bushSpec, flowers: { ...bushSpec.flowers, density: 0 } })
    expect(bushWith.stats.triangles).toBeGreaterThan(bushNone.stats.triangles)
    bushWith.dispose(); bushNone.dispose()

    const stump = buildClayAsset(defaultClaySpec('clay-stump'))
    const stumpMats = collectMeshes(stump.group).map(m => (m.material as MeshStandardMaterial).name)
    expect(stumpMats).toContain('Mat_Clay_Bark')
    expect(stumpMats).toContain('Mat_Clay_CutWood')
    stump.dispose()

    const floor = buildClayAsset(defaultClaySpec('clay-floor-vignette'))
    expect(floor.stats.parts).toBeGreaterThanOrEqual(5)
    floor.dispose()
  })

  it('builds all 15 Phase 2 catalog archetypes deterministically with full solid-3D geometry hygiene, grounded minY, and species materials', () => {
    for (const id of CLAY_PHASE2_ARCHETYPES) {
      const spec = defaultClaySpec(id)
      const a = buildClayAsset(spec)
      const b = buildClayAsset(spec)

      expect(a.stats.parts, `${id} parts`).toBeGreaterThanOrEqual(1)
      expect(a.stats.triangles, `${id} triangles`).toBeGreaterThan(200)
      expect(a.stats.triangles, `${id} determinism`).toBe(b.stats.triangles)
      expect(a.stats.vertices, `${id} determinism`).toBe(b.stats.vertices)
      expect(Math.abs(a.bounds.min.y), `${id} grounded minY`).toBeLessThanOrEqual(0.01)

      const meshes = collectMeshes(a.group)
      expect(meshes.length).toBe(a.stats.parts)
      for (let i = 0; i < meshes.length; i++) {
        assertGeometryHygiene(meshes[i], `${id}/${meshes[i].name || i}`)
      }

      const matNames = meshes.map(m => (m.material as MeshStandardMaterial).name)
      if (id === 'clay-birch') {
        expect(matNames).toContain('Mat_Clay_BirchBark')
        expect(matNames).toContain('Mat_Clay_Foliage')
      } else if (id === 'clay-mushrooms') {
        expect(matNames).toContain('Mat_Clay_MushroomCap')
        expect(matNames).toContain('Mat_Clay_MushroomStalk')
      } else if (id === 'clay-cattails') {
        expect(matNames).toContain('Mat_Clay_Cattail')
        expect(matNames).toContain('Mat_Clay_Foliage')
      } else if (id === 'clay-log' || id === 'clay-log-pile') {
        expect(matNames).toContain('Mat_Clay_Bark')
        expect(matNames).toContain('Mat_Clay_CutWood')
      } else if (id === 'clay-moss-mound') {
        expect(matNames).toContain('Mat_Clay_Stone')
        expect(matNames).toContain('Mat_Clay_Foliage')
      } else if (id === 'clay-forest-diorama') {
        expect(a.stats.parts).toBeGreaterThanOrEqual(12)
        expect(a.stats.triangles).toBeGreaterThan(15000)
      }

      // Verify watertight canopy manifold & proportions on all 4 new Row-1 trees
      if (id === 'clay-linden' || id === 'clay-birch' || id === 'clay-cypress' || id === 'clay-autumn-tree') {
        const size = a.bounds.getSize(new Vector3())
        const hw = size.y / Math.max(1e-4, size.x)
        if (id === 'clay-linden') expect(hw).toBeGreaterThanOrEqual(1.30)
        if (id === 'clay-birch') expect(hw).toBeGreaterThanOrEqual(1.45)
        if (id === 'clay-cypress') expect(hw).toBeGreaterThanOrEqual(2.20)
        if (id === 'clay-autumn-tree') expect(hw).toBeGreaterThanOrEqual(1.15)
        const canopy = meshes.find(m => m.name.includes('Canopy'))
        expect(canopy, `${id} missing Canopy mesh`).toBeDefined()
        const topo = analyzeManifoldTopology(canopy!.geometry as BufferGeometry)
        expect(topo.openEdges, `${id} canopy must be watertight`).toBe(0)
      }

      a.dispose()
      expect(() => a.dispose()).not.toThrow()
      b.dispose()
    }
  })

  it('satisfies V3 Tripo-scan-calibrated proportions, watertight smooth-union crowns, low-poly budgets & fusionSmoothness slider', () => {
    // 1. clay-oak: ONE watertight continuous smooth-union crown hull, H/W ~ 1.27, D/W ~ 0.81, sculpted low-poly budget
    const oakSpec = defaultClaySpec('clay-oak')
    const oak = buildClayAsset(oakSpec)
    const oakSize = oak.bounds.getSize(new Vector3())
    const oakHW = oakSize.y / Math.max(1e-4, oakSize.x)
    const oakDW = oakSize.z / Math.max(1e-4, oakSize.x)
    expect(Math.abs(oak.bounds.min.y), 'clay-oak exact ground contact').toBeLessThanOrEqual(1e-4)
    expect(oakHW, `clay-oak H/W=${oakHW.toFixed(2)} (target ~1.27)`).toBeGreaterThanOrEqual(1.15)
    expect(oakHW, `clay-oak H/W=${oakHW.toFixed(2)} (target ~1.27)`).toBeLessThanOrEqual(1.42)
    expect(oakDW, `clay-oak D/W=${oakDW.toFixed(2)} (target ~0.81)`).toBeGreaterThanOrEqual(0.72)
    expect(oakDW, `clay-oak D/W=${oakDW.toFixed(2)} (target ~0.81)`).toBeLessThanOrEqual(0.98)
    expect(oak.stats.triangles, 'clay-oak low-poly sculpted budget').toBeGreaterThanOrEqual(1500)
    expect(oak.stats.triangles, 'clay-oak low-poly sculpted budget').toBeLessThanOrEqual(4500)
    const oakSkel = oak.group.userData.claySkeleton as { hullCount: number; continuousCrown: boolean }
    expect(oakSkel.continuousCrown).toBe(true)
    expect(oakSkel.hullCount).toBe(1)
    const oakCanopy = collectMeshes(oak.group).find(m => m.name.includes('Canopy'))!
    expect(oakCanopy).toBeDefined()
    const oakTopo = analyzeManifoldTopology(oakCanopy.geometry as BufferGeometry)
    expect(oakTopo.shells, 'clay-oak canopy must be ONE continuous fused shell').toBe(1)
    expect(oakTopo.openEdges, 'clay-oak smooth-union crown must be strictly watertight').toBe(0)

    // Live canopy.fusionSmoothness slider changes oak crown geometry cleanly
    const oakTight = buildClayAsset({ ...oakSpec, canopy: { ...oakSpec.canopy, fusionSmoothness: 0.02 } })
    const oakSoft = buildClayAsset({ ...oakSpec, canopy: { ...oakSpec.canopy, fusionSmoothness: 0.14 } })
    const volOakTight = computeSignedVolume(collectMeshes(oakTight.group).find(m => m.name.includes('Canopy'))!.geometry)
    const volOakSoft = computeSignedVolume(collectMeshes(oakSoft.group).find(m => m.name.includes('Canopy'))!.geometry)
    expect(Math.abs(volOakSoft - volOakTight)).toBeGreaterThan(0.02)
    oak.dispose(); oakTight.dispose(); oakSoft.dispose()

    // 2. clay-pine: slender conifer H/W ~ 1.80, D/W ~ 1.0, sculpted low-poly budget, grounded minY === 0
    const pineSpec = defaultClaySpec('clay-pine')
    const pine = buildClayAsset(pineSpec)
    const pineSize = pine.bounds.getSize(new Vector3())
    const pineHW = pineSize.y / Math.max(1e-4, pineSize.x)
    const pineDW = pineSize.z / Math.max(1e-4, pineSize.x)
    expect(Math.abs(pine.bounds.min.y), 'clay-pine exact ground contact').toBeLessThanOrEqual(1e-4)
    expect(pineHW, `clay-pine H/W=${pineHW.toFixed(2)} (target ~1.80)`).toBeGreaterThanOrEqual(1.62)
    expect(pineHW, `clay-pine H/W=${pineHW.toFixed(2)} (target ~1.80)`).toBeLessThanOrEqual(2.02)
    expect(pineDW, `clay-pine D/W=${pineDW.toFixed(2)}`).toBeGreaterThanOrEqual(0.88)
    expect(pineDW, `clay-pine D/W=${pineDW.toFixed(2)}`).toBeLessThanOrEqual(1.12)
    expect(pine.stats.triangles, 'clay-pine low-poly sculpted budget').toBeGreaterThanOrEqual(1800)
    expect(pine.stats.triangles, 'clay-pine low-poly sculpted budget').toBeLessThanOrEqual(5200)
    const pineSkel = pine.group.userData.claySkeleton as { whorlCount: number }
    expect(pineSkel.whorlCount).toBe(pineSpec.pine.tiers)
    pine.dispose()

    // 3. clay-spreading: graceful H/W ~ 1.36..1.45, full-3D D/W (not flat 0.52), 4–6 watertight fused cloud hulls
    const spreadSpec = defaultClaySpec('clay-spreading')
    const spread = buildClayAsset(spreadSpec)
    const spreadSize = spread.bounds.getSize(new Vector3())
    const spreadHW = spreadSize.y / Math.max(1e-4, spreadSize.x)
    const spreadDW = spreadSize.z / Math.max(1e-4, spreadSize.x)
    expect(Math.abs(spread.bounds.min.y), 'clay-spreading exact ground contact').toBeLessThanOrEqual(1e-4)
    expect(spreadHW, `clay-spreading H/W=${spreadHW.toFixed(2)} (target ~1.36–1.45)`).toBeGreaterThanOrEqual(1.25)
    expect(spreadHW, `clay-spreading H/W=${spreadHW.toFixed(2)} (target ~1.36–1.45)`).toBeLessThanOrEqual(1.56)
    expect(spreadDW, `clay-spreading full-3D D/W=${spreadDW.toFixed(2)}`).toBeGreaterThanOrEqual(0.74)
    expect(spreadDW, `clay-spreading full-3D D/W=${spreadDW.toFixed(2)}`).toBeLessThanOrEqual(1.05)
    expect(spread.stats.triangles, 'clay-spreading low-poly sculpted budget').toBeGreaterThanOrEqual(2000)
    expect(spread.stats.triangles, 'clay-spreading low-poly sculpted budget').toBeLessThanOrEqual(5600)
    const spreadSkel = spread.group.userData.claySkeleton as { hullCount: number }
    expect(spreadSkel.hullCount).toBeGreaterThanOrEqual(4)
    const spreadCanopy = collectMeshes(spread.group).find(m => m.name.includes('Canopy'))!
    const spreadTopo = analyzeManifoldTopology(spreadCanopy.geometry as BufferGeometry)
    expect(spreadTopo.openEdges, 'clay-spreading fused cloud hulls must be strictly watertight').toBe(0)
    expect(spreadTopo.shells).toBeGreaterThanOrEqual(4)

    const spTight = buildClayAsset({ ...spreadSpec, canopy: { ...spreadSpec.canopy, fusionSmoothness: 0.02 } })
    const spSoft = buildClayAsset({ ...spreadSpec, canopy: { ...spreadSpec.canopy, fusionSmoothness: 0.14 } })
    const volSpTight = computeSignedVolume(collectMeshes(spTight.group).find(m => m.name.includes('Canopy'))!.geometry)
    const volSpSoft = computeSignedVolume(collectMeshes(spSoft.group).find(m => m.name.includes('Canopy'))!.geometry)
    expect(Math.abs(volSpSoft - volSpTight)).toBeGreaterThan(0.015)
    spread.dispose(); spTight.dispose(); spSoft.dispose()
  })
})

describe('Clay Studio — GLB Export Verification (All 8 Phase 1 Presets)', () => {
  it('exports valid glTF 2.0 binary GLBs with COLOR_0, NORMAL, TEXCOORD_0 and matte clay materials', async () => {
    await withNodeGlbEnv(async () => {
      for (const id of REQUIRED_PHASE1) {
        const built = buildClayAsset(defaultClaySpec(id))
        const prepared = prepareGlbScene(built.group, { mode: 'separate' })
        expect(collectMeshes(prepared).length).toBeGreaterThanOrEqual(1)

        const blob = await exportGlb(built.group, { mode: 'separate' })
        const buf = await blob.arrayBuffer()
        expect(buf.byteLength, `${id} GLB empty`).toBeGreaterThan(2048)

        const view = new DataView(buf)
        expect(view.getUint32(0, true), `${id} bad glTF magic`).toBe(0x46546c67)
        expect(view.getUint32(4, true), `${id} bad glTF version`).toBe(2)

        const jsonLen = view.getUint32(12, true)
        const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen)))
        expect(Array.isArray(gltf.meshes) && gltf.meshes.length >= 1, `${id} missing GLB meshes`).toBe(true)
        expect(Array.isArray(gltf.materials) && gltf.materials.length >= 1, `${id} missing GLB materials`).toBe(true)

        // Verify V3 carved bark & foliage swirl textures are embedded into glTF 2.0 PBR materials on trees
        if (id === 'clay-pine' || id === 'clay-oak' || id === 'clay-spreading') {
          const mats = gltf.materials as Array<{
            name?: string
            pbrMetallicRoughness?: { baseColorTexture?: { index: number } }
            normalTexture?: { index: number }
          }>
          const barkMat = mats.find(m => m.name === 'Mat_Clay_Bark')
          const folMat = mats.find(m => m.name === 'Mat_Clay_Foliage')
          expect(barkMat?.pbrMetallicRoughness?.baseColorTexture, `${id} GLB Mat_Clay_Bark missing baseColorTexture`).toBeDefined()
          expect(barkMat?.normalTexture, `${id} GLB Mat_Clay_Bark missing normalTexture`).toBeDefined()
          expect(folMat?.pbrMetallicRoughness?.baseColorTexture, `${id} GLB Mat_Clay_Foliage missing baseColorTexture`).toBeDefined()
          expect(folMat?.normalTexture, `${id} GLB Mat_Clay_Foliage missing normalTexture`).toBeDefined()
        }

        for (const m of gltf.meshes as Array<{ primitives: Array<{ attributes: Record<string, number> }> }>) {
          for (const prim of m.primitives) {
            expect(prim.attributes.POSITION, `${id} GLB missing POSITION`).toBeDefined()
            expect(prim.attributes.NORMAL, `${id} GLB missing NORMAL`).toBeDefined()
            expect(prim.attributes.TEXCOORD_0, `${id} GLB missing TEXCOORD_0`).toBeDefined()
            expect(prim.attributes.COLOR_0, `${id} GLB missing COLOR_0`).toBeDefined()
          }
        }

        // Round-trip through Three.js GLTFLoader on all 4 hero benchmarks
        if (
          id === 'clay-pine' ||
          id === 'clay-oak' ||
          id === 'clay-spreading' ||
          id === 'clay-floor-vignette'
        ) {
          const loader = new GLTFLoader()
          const parsed = await loader.parseAsync(buf, '')
          const loadedMeshes = collectMeshes(parsed.scene)
          expect(loadedMeshes.length, `${id} GLTFLoader meshes`).toBe(built.stats.parts)
          for (const lm of loadedMeshes) {
            expect(lm.geometry.getAttribute('position')).toBeDefined()
            expect(lm.geometry.getAttribute('normal')).toBeDefined()
            expect(lm.geometry.getAttribute('color')).toBeDefined()
          }
        }

        built.dispose()
      }
    })
  })

  it('exports valid glTF 2.0 binary GLBs across Phase 2 showcase archetypes (diorama, birch, cypress, autumn, log-pile, mushrooms, cattails)', async () => {
    const phase2HeroGlbs: readonly ClayArchetype[] = [
      'clay-forest-diorama',
      'clay-birch',
      'clay-cypress',
      'clay-autumn-tree',
      'clay-log-pile',
      'clay-mushrooms',
      'clay-cattails',
    ]
    await withNodeGlbEnv(async () => {
      for (const id of phase2HeroGlbs) {
        const built = buildClayAsset(defaultClaySpec(id))
        const blob = await exportGlb(built.group, { mode: 'separate' })
        const buf = await blob.arrayBuffer()
        expect(buf.byteLength, `${id} GLB empty`).toBeGreaterThan(2048)

        const loader = new GLTFLoader()
        const parsed = await loader.parseAsync(buf, '')
        const loadedMeshes = collectMeshes(parsed.scene)
        expect(loadedMeshes.length, `${id} GLTFLoader meshes`).toBe(built.stats.parts)
        for (const lm of loadedMeshes) {
          expect(lm.geometry.getAttribute('position')).toBeDefined()
          expect(lm.geometry.getAttribute('normal')).toBeDefined()
          expect(lm.geometry.getAttribute('color')).toBeDefined()
        }
        built.dispose()
      }
    })
  })
})

function makeMemoryStorage(): StorageLike {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v) },
  }
}

function makeDummyAssemblyTextures(): AssemblySharedTextures {
  const mk = (name: string) => () => { const t = new Texture(); t.name = name; return t }
  const registry = createTextureRegistry({
    bark: mk('bark'), leaf: mk('leaf'), needle: mk('needle'), drape: mk('drape'),
    palm: mk('palm'), bamboo: mk('bamboo'), lotusLeaf: mk('lotusLeaf'), lotusPetal: mk('lotusPetal'),
    grass: mk('grass'), grassTint: mk('grassTint'), fern: mk('fern'),
    flower: mk('flower'), blossom: mk('blossom'), stemLeaf: mk('stemLeaf'),
    painted: mk('painted'), feathery: mk('feathery'), sakura: mk('sakura'), cloud: mk('cloud'),
    oak: mk('oak'), oakAtlas: mk('oakAtlas'), maple: mk('maple'), willow: mk('willow'),
    bush: mk('bush'), wildrose: mk('wildrose'),
  })
  return { registry, barkTemplates: {} }
}

describe('Clay Studio — Phase 2 PresetStore (scope:"clay") & Scene Assembly (kind:"clay") Integration', () => {
  it('supports scope:"clay" save, list, rename, reload, export/import bundle, null-payload guard & rock/tree backward compat', async () => {
    const storage = makeMemoryStorage()
    const store = createPresetStore({ storage, apiUrl: null })
    await store.ready()

    // Null / invalid clay payloads must be safely rejected by parsePresetItem
    expect(parsePresetItem({ id: 'bad-1', scope: 'clay', name: 'Bad', payload: null })).toBeUndefined()
    expect(parsePresetItem({ id: 'bad-2', scope: 'clay', name: 'Bad', payload: [] })).toBeUndefined()
    expect(parsePresetItem({ id: 'bad-3', scope: 'clay', name: 'Bad', payload: 'oops' })).toBeUndefined()

    // Save both a rock preset and a clay preset in the shared store
    const rockSaved = await store.saveNew({
      scope: 'rock',
      name: 'Test Rock',
      kind: 'rock',
      kindLabel: '风格化石头',
      triangles: 400,
      lighting: 'neutral',
      thumbnail: '',
      payload: rockPresetSpec('boulder-sand-cap'),
    })
    const claySpec = defaultClaySpec('clay-birch')
    const claySaved = await store.saveNew({
      scope: 'clay',
      name: '我的白桦树',
      kind: 'clay',
      kindLabel: '白桦球冠树',
      triangles: 6936,
      lighting: 'neutral',
      thumbnail: '',
      payload: claySpec,
    })

    expect(claySaved.scope).toBe('clay')
    expect(claySaved.kind).toBe('clay')
    expect(store.list('clay').map(p => p.id)).toEqual([claySaved.id])
    expect(store.list('rock').map(p => p.id)).toEqual([rockSaved.id])

    await store.rename(claySaved.id, '白桦展示树')
    expect(store.get(claySaved.id)?.name).toBe('白桦展示树')

    // Bundle export & reload into a fresh store instance
    const bundle = store.exportBundle('clay')
    expect(bundle.items.length).toBe(1)
    const store2 = createPresetStore({ storage: makeMemoryStorage(), apiUrl: null })
    await store2.ready()
    const imp = await store2.importBundle(bundle, 'clay')
    expect(imp.added).toBe(1)
    const restored = store2.list('clay')[0]
    expect(restored.name).toBe('白桦展示树')
    expect(restored.payload).toEqual(claySpec)

    // Delete clay preset cleanly without disturbing rock preset
    expect(await store.remove(claySaved.id)).toBe(true)
    expect(store.list('clay').length).toBe(0)
    expect(store.list('rock').length).toBe(1)
  })

  it('round-trips Scene Assembly kind:"clay" items (payload + claySpec alias), detects standalone Clay JSON, builds meshes & exports mixed GLB', async () => {
    const oakItem = createClayItem(defaultClaySpec('clay-oak'), { position: [-1.5, 0, 0] })
    const pebblesItem = createClayItem(defaultClaySpec('clay-pebbles'), { position: [1.2, 0, 0.4] })
    const rockItem = createRockItem(rockPresetSpec('boulder-sand-cap'), { position: [0, 0, -1.2] })

    const scene = blankAssemblyScene()
    scene.items = [oakItem, pebblesItem, rockItem]

    const reparsed = parseAssemblyScene(JSON.parse(JSON.stringify(scene)))
    expect(reparsed.items.length).toBe(3)
    expect(reparsed.items[0].kind).toBe('clay')
    expect(reparsed.items[0].category).toBe('clay')
    expect(reparsed.items[1].kind).toBe('clay')

    // Legacy / external alias `claySpec` inside scene JSON parses cleanly into `payload`
    const aliasScene = parseAssemblyScene({
      ...scene,
      items: [{ id: 'clay-alias-1', name: '展示台', kind: 'clay', claySpec: defaultClaySpec('clay-mushrooms') }],
    })
    expect(aliasScene.items.length).toBe(1)
    expect(aliasScene.items[0].kind).toBe('clay')
    expect((aliasScene.items[0].payload as { archetype: string }).archetype).toBe('clay-mushrooms')

    // Standalone Clay JSON auto-detection
    const detected = detectImportedAssetJson(defaultClaySpec('clay-autumn-tree'))
    expect(detected.type).toBe('item')
    if (detected.type === 'item') {
      expect(detected.item.kind).toBe('clay')
      expect(detected.item.category).toBe('clay')
    }

    // Build mixed Scene Assembly items (clay-oak + clay-pebbles + clay-forest-diorama) & verify GLB export with excludeDecorations:true
    const shared = makeDummyAssemblyTextures()
    const builtOak = await buildAssemblyItem(oakItem, shared)
    const builtPebbles = await buildAssemblyItem(pebblesItem, shared)
    const builtDiorama = await buildAssemblyItem(createClayItem(defaultClaySpec('clay-forest-diorama')), shared)

    expect(builtOak.triangles).toBeGreaterThan(2000)
    expect(Math.abs(builtOak.localMinY)).toBeLessThanOrEqual(0.01)
    expect(builtOak.bounds && !builtOak.bounds.isEmpty()).toBe(true)
    expect(builtPebbles.triangles).toBeGreaterThan(500)
    expect(builtDiorama.triangles).toBeGreaterThan(15000)

    const root = new Group()
    root.add(builtOak.wrapper, builtPebbles.wrapper)

    // Clay pebbles MUST NOT be stripped when excludeDecorations is enabled in Scene Assembly GLB export!
    const preparedNoDecor = prepareGlbScene(root, { mode: 'separate', excludeDecorations: true })
    const keptMeshes = collectMeshes(preparedNoDecor)
    expect(keptMeshes.length).toBeGreaterThanOrEqual(3)

    await withNodeGlbEnv(async () => {
      const blob = await exportGlb(root, { mode: 'separate', excludeDecorations: true })
      const buf = await blob.arrayBuffer()
      expect(buf.byteLength).toBeGreaterThan(4096)
      const loader = new GLTFLoader()
      const parsed = await loader.parseAsync(buf, '')
      expect(collectMeshes(parsed.scene).length).toBe(keptMeshes.length)
    })

    builtOak.dispose()
    builtPebbles.dispose()
    builtDiorama.dispose()
  })
})

describe('Clay Studio — Route B Creative Engine (65 Params, 3D Edits, 10-Primitive Blueprints & Clay MCP)', () => {
  it('exposes >= 60 machine-readable parameters and supports orthogonal barkType, crownMode, decorations & prop controls', () => {
    expect(CLAY_PARAM_SCHEMA.length).toBeGreaterThanOrEqual(60)

    // Orthogonal barkType + crownMode + cross-cutting canopy/base decorations on Oak
    const baseSpec = defaultClaySpec('clay-oak')
    const mixed = parseClaySpec({
      ...baseSpec,
      style: { ...baseSpec.style, barkType: 'birch', crownMode: 'clustered' },
      decorations: {
        canopyFlowers: 0.72,
        canopyBerries: 0.55,
        berrySize: 1.15,
        basePebbles: 3,
        baseMushrooms: 2,
        baseGrass: 6,
      },
    })
    const built = buildClayAsset(mixed)
    const meshes = collectMeshes(built.group)
    const matNames = new Set(meshes.map(m => (m.material as MeshStandardMaterial).name))
    expect(matNames.has('Mat_Clay_BirchBark')).toBe(true)
    expect(matNames.has('Mat_Clay_Foliage')).toBe(true)
    expect(matNames.has('Mat_Clay_Flower')).toBe(true)
    expect(matNames.has('Mat_Clay_Berry')).toBe(true)
    expect(matNames.has('Mat_Clay_Stone')).toBe(true)
    expect(matNames.has('Mat_Clay_MushroomCap')).toBe(true)
    expect(built.inspection.lobes.length).toBeGreaterThanOrEqual(6)
    expect(new Set(built.inspection.lobes.map(l => l.hullGroupId)).size).toBeGreaterThan(1)
    for (const m of meshes) assertGeometryHygiene(m, `mixed-oak:${m.name}`)
    built.dispose()

    // Smooth bark + bare crown mode + cross-species conifer/cypress mode
    const bareSpec = parseClaySpec({ ...baseSpec, style: { ...baseSpec.style, barkType: 'smooth', crownMode: 'bare' } })
    const builtBare = buildClayAsset(bareSpec)
    const bareMats = collectMeshes(builtBare.group).map(m => (m.material as MeshStandardMaterial).name)
    expect(bareMats).toContain('Mat_Clay_SmoothBark')
    expect(bareMats).not.toContain('Mat_Clay_Foliage')
    builtBare.dispose()

    const coniferOak = buildClayAsset(parseClaySpec({ ...baseSpec, style: { ...baseSpec.style, crownMode: 'conifer' } }))
    expect(coniferOak.stats.triangles).toBeGreaterThan(1500)
    coniferOak.dispose()

    // Prop-specific controls respond cleanly
    const pile1 = buildClayAsset(parseClaySpec({ ...defaultClaySpec('clay-log-pile'), style: { woodLayers: 1 } }))
    const pile4 = buildClayAsset(parseClaySpec({ ...defaultClaySpec('clay-log-pile'), style: { woodLayers: 4 } }))
    expect(pile4.stats.triangles).toBeGreaterThan(pile1.stats.triangles * 4)
    pile1.dispose()
    pile4.dispose()

    const mush1 = buildClayAsset(parseClaySpec({ ...defaultClaySpec('clay-mushrooms'), style: { mushroomCount: 1 } }))
    const mush5 = buildClayAsset(parseClaySpec({ ...defaultClaySpec('clay-mushrooms'), style: { mushroomCount: 5, mushroomCapScale: 1.3 } }))
    expect(mush5.stats.triangles).toBeGreaterThan(mush1.stats.triangles * 2)
    mush1.dispose()
    mush5.dispose()
  })

  it('supports explicit 3D branch & SDF lobe edits with live inspection, persistence, and clearEdits', () => {
    const oakSpec = defaultClaySpec('clay-oak')
    const baseBuilt = buildClayAsset(oakSpec)
    expect(baseBuilt.inspection.branches.length).toBeGreaterThanOrEqual(4)
    expect(baseBuilt.inspection.lobes.length).toBeGreaterThanOrEqual(7)
    expect(baseBuilt.inspection.proportions.heightToWidth).toBeGreaterThan(0.8)

    const targetBranch = baseBuilt.inspection.branches[0]
    const targetLobe = baseBuilt.inspection.lobes[0]

    const editedSpec = applyClayStructureOps(oakSpec, [
      { op: 'editBranch', id: targetBranch.id, tipOffset: [0.42, 0.25, 0.15], radiusScale: 1.25 },
      { op: 'addBranch', id: 'custom_arm_1', parentId: 'trunk', attachT: 0.58, azimuthDelta: 1.4, lengthScale: 1.15 },
      { op: 'editLobe', id: targetLobe.id, offset: [0.22, 0.30, -0.10], scale: [1.25, 1.15, 1.25] },
      { op: 'addLobe', id: 'custom_cloud_1', hullGroupId: 'solo_puff', center: [0.85, 1.72, 0.18], radii: [0.34, 0.28, 0.32] },
    ])

    // Round-trip through JSON & verify edits survive intact
    const reparsed = parseClaySpec(JSON.parse(JSON.stringify(editedSpec)))
    expect(reparsed.edits.branches.length).toBe(2)
    expect(reparsed.edits.lobes.length).toBe(2)

    const editedBuilt = buildClayAsset(reparsed)
    expect(editedBuilt.inspection.branches.length).toBe(baseBuilt.inspection.branches.length + 1)
    expect(editedBuilt.inspection.lobes.length).toBe(baseBuilt.inspection.lobes.length + 1)
    expect(editedBuilt.inspection.lobes.some(l => l.id === 'custom_cloud_1' && l.isNew)).toBe(true)
    const movedLobe = editedBuilt.inspection.lobes.find(l => l.id === targetLobe.id)!
    expect(movedLobe.edited).toBe(true)
    expect(movedLobe.center[1]).toBeGreaterThan(targetLobe.center[1] + 0.18)

    for (const m of collectMeshes(editedBuilt.group)) {
      assertGeometryHygiene(m, `edited-oak:${m.name}`)
    }

    const cleared = applyClayStructureOps(reparsed, { op: 'clearEdits' })
    expect(cleared.edits.branches.length).toBe(0)
    expect(cleared.edits.lobes.length).toBe(0)

    baseBuilt.dispose()
    editedBuilt.dispose()
  })

  it('builds all 10 declarative Blueprint primitives, unpacks presets cleanly, and generates 4 zero-code new clay species with valid GLB export', async () => {
    expect(CLAY_PRIMITIVE_TYPES.length).toBe(10)

    // 1. Test every single one of the 10 primitives individually for solid 3D matte-clay hygiene
    for (const pType of CLAY_PRIMITIVE_TYPES) {
      const node = createDefaultBlueprintNode(pType, `test_${pType}`)
      const bpSpec = parseClaySpec({
        archetype: 'clay-custom',
        mode: 'blueprint',
        seed: 77,
        blueprint: { name: `Single ${pType}`, nodes: [node] },
      })
      expect(bpSpec.mode).toBe('blueprint')
      const built = buildClayAsset(bpSpec)
      const meshes = collectMeshes(built.group)
      expect(meshes.length, `primitive ${pType} emitted zero meshes`).toBeGreaterThanOrEqual(1)
      expect(Math.abs(built.bounds.min.y)).toBeLessThanOrEqual(0.01)
      expect(built.inspection.blueprintNodes.length).toBe(1)
      for (const m of meshes) assertGeometryHygiene(m, `primitive:${pType}:${m.name}`)
      built.dispose()
    }

    // 2. Unpack diverse presets to Blueprint and rebuild cleanly
    for (const arch of ['clay-oak', 'clay-pine', 'clay-blossom-bush', 'clay-stump', 'clay-mushrooms'] as const) {
      const unpacked = applyClayStructureOps(defaultClaySpec(arch), { op: 'unpackToBlueprint' })
      expect(unpacked.mode).toBe('blueprint')
      expect(unpacked.blueprint!.nodes.length).toBeGreaterThanOrEqual(1)
      const rebuilt = buildClayAsset(unpacked)
      expect(rebuilt.stats.triangles).toBeGreaterThan(200)
      for (const m of collectMeshes(rebuilt.group)) assertGeometryHygiene(m, `unpacked:${arch}:${m.name}`)
      rebuilt.dispose()
    }

    // 3. Build all 4 zero-code brand-new species recipes + Scene Assembly + GLB round-trip!
    expect(CLAY_BLUEPRINT_TEMPLATES.length).toBe(4)
    const shared = makeDummyAssemblyTextures()

    for (const tpl of CLAY_BLUEPRINT_TEMPLATES) {
      expect(tpl.spec.mode).toBe('blueprint')
      const built = buildClayAsset(tpl.spec)
      const meshes = collectMeshes(built.group)
      expect(meshes.length).toBeGreaterThanOrEqual(4)
      expect(built.stats.triangles).toBeGreaterThan(1500)
      expect(Math.abs(built.bounds.min.y)).toBeLessThanOrEqual(0.01)
      for (const m of meshes) assertGeometryHygiene(m, `zero-code:${tpl.id}:${m.name}`)

      // Scene Assembly integration & JSON auto-detection
      const detected = detectImportedAssetJson(tpl.spec)
      expect(detected.type).toBe('item')
      const sceneItem = createClayItem(tpl.spec)
      expect(sceneItem.name).toBe(tpl.spec.blueprint!.name)
      const builtSceneItem = await buildAssemblyItem(sceneItem, shared)
      expect(builtSceneItem.triangles).toBeGreaterThan(1500)
      builtSceneItem.dispose()

      // Export & parse via GLTFLoader on first two brand-new species (Sakura & Tropical Palm)
      if (tpl.id === 'sakura-tree' || tpl.id === 'tropical-palm') {
        await withNodeGlbEnv(async () => {
          const blob = await exportGlb(built.group, { mode: 'separate', excludeDecorations: false })
          const buf = await blob.arrayBuffer()
          expect(buf.byteLength).toBeGreaterThan(8192)
          const parsed = await new GLTFLoader().parseAsync(buf, '')
          expect(collectMeshes(parsed.scene).length).toBe(meshes.length)
        })
      }

      built.dispose()
    }
  })

  it('registers all 7 dedicated Clay MCP tools (including clay_optimize_lod) and routes them cleanly to window.__clayStudio', async () => {
    const names = (MCP_TOOLS as Array<{ name: string }>).map(t => t.name)
    for (const required of [
      'clay_list_presets',
      'clay_load_preset',
      'clay_get_spec',
      'clay_set_params',
      'clay_edit_structure',
      'clay_optimize_lod',
      'clay_export_glb',
    ]) {
      expect(names).toContain(required)
    }

    const calls: Array<{ method: string; payload: Record<string, unknown> }> = []
    const mockBridge = async (method: string, payload: Record<string, unknown>) => {
      calls.push({ method, payload })
      if (method === 'status') return { workbench: 'clay' }
      if (method === 'eval') {
        const code = String(payload.code ?? '')
        if (code.includes('exportGlbBase64')) return { filename: 'clay-sakura.glb', base64: 'Z2xURg==' }
        return { ok: true, echoed: true }
      }
      if (method === 'writeExportFile') return { saved: true, filePath: 'mock/clay-sakura.glb' }
      return { ok: true }
    }

    await executeMcpTool('clay_list_presets', { includeParamSchema: true }, mockBridge)
    await executeMcpTool('clay_load_preset', { templateId: 'sakura-tree', camera: 'angle' }, mockBridge)
    await executeMcpTool('clay_get_spec', {}, mockBridge)
    await executeMcpTool('clay_set_params', { params: { 'style.barkType': 'birch' } }, mockBridge)
    await executeMcpTool('clay_edit_structure', { ops: [{ op: 'unpackToBlueprint' }] }, mockBridge)
    await executeMcpTool('clay_optimize_lod', { targetTriangles: 2000, facetStyle: 0.5, preserveSeams: true }, mockBridge)
    const exp = await executeMcpTool('clay_export_glb', { mode: 'separate' }, mockBridge)

    expect(exp).toEqual({ saved: true, filePath: 'mock/clay-sakura.glb' })
    const evals = calls.filter(c => c.method === 'eval').map(c => String(c.payload.code))
    expect(evals.some(c => c.includes('getParamSchema'))).toBe(true)
    expect(evals.some(c => c.includes('loadBlueprintTemplate'))).toBe(true)
    expect(evals.some(c => c.includes('getInspection'))).toBe(true)
    expect(evals.some(c => c.includes('setParams'))).toBe(true)
    expect(evals.some(c => c.includes('editStructure'))).toBe(true)
    expect(evals.some(c => c.includes('optimizeLod'))).toBe(true)
    expect(evals.some(c => c.includes('exportGlbBase64'))).toBe(true)
  })
})

describe('Clay Studio — QEM Mesh Decimation, LOD Presets, Budget Solver & Facet Style', () => {
  it('reduces triangle counts monotonically across all 4 LOD presets while preserving solid watertight volume, normals, UVs, colors & silhouette', () => {
    expect(CLAY_LOD_PRESETS.length).toBe(4)

    const testCases = [
      { label: 'clay-oak', spec: defaultClaySpec('clay-oak') },
      { label: 'clay-pine', spec: defaultClaySpec('clay-pine') },
      { label: 'clay-forest-diorama', spec: defaultClaySpec('clay-forest-diorama') },
      { label: 'sakura-blueprint', spec: CLAY_BLUEPRINT_TEMPLATES.find(t => t.id === 'sakura-tree')!.spec },
    ]

    for (const tc of testCases) {
      const counts: number[] = []
      let baseSize: Vector3 | null = null
      let baseTris = 0

      for (const preset of CLAY_LOD_PRESETS) {
        const lodSpec = parseClaySpec({
          ...tc.spec,
          optimize: { ...tc.spec.optimize, level: preset.level, preserveSeams: true, facetStyle: 0 },
        })
        const built = buildClayAsset(lodSpec)
        counts.push(built.stats.triangles)

        if (preset.level === 0) {
          baseTris = built.stats.triangles
          baseSize = built.bounds.getSize(new Vector3())
          expect(built.stats.sourceTriangles).toBe(baseTris)
          expect(built.stats.reductionPct).toBe(0)
        } else {
          expect(built.stats.sourceTriangles, `${tc.label}@${preset.id} sourceTriangles`).toBe(baseTris)
          expect(built.stats.reductionPct, `${tc.label}@${preset.id} reductionPct`).toBeGreaterThan(preset.level * 60)
          const curSize = built.bounds.getSize(new Vector3())
          expect(curSize.y, `${tc.label}@${preset.id} height preserved`).toBeGreaterThan(baseSize!.y * 0.85)
          expect(curSize.y, `${tc.label}@${preset.id} height not exploded`).toBeLessThan(baseSize!.y * 1.15)
          expect(curSize.x, `${tc.label}@${preset.id} width preserved`).toBeGreaterThan(baseSize!.x * 0.82)
        }

        expect(Math.abs(built.bounds.min.y), `${tc.label}@${preset.id} grounded`).toBeLessThanOrEqual(0.025)

        const meshes = collectMeshes(built.group)
        expect(meshes.length).toBeGreaterThanOrEqual(1)
        for (const m of meshes) {
          assertGeometryHygiene(m, `${tc.label}@${preset.id}:${m.name}`)
        }
        built.dispose()
      }

      // Strictly monotonic reduction: LOD0 > LOD1 > LOD2 > LOD3
      expect(counts[0], `${tc.label} LOD0 > LOD1`).toBeGreaterThan(counts[1])
      expect(counts[1], `${tc.label} LOD1 > LOD2`).toBeGreaterThan(counts[2])
      expect(counts[2], `${tc.label} LOD2 > LOD3`).toBeGreaterThan(counts[3])
      expect(counts[3], `${tc.label} LOD3 achieves >= 70% reduction`).toBeLessThanOrEqual(counts[0] * 0.35)
    }
  })

  it('auto-solves exact target triangle budgets via solveClayTriangleBudget cleanly across presets & blueprints', () => {
    // 1. Oak -> target 2400 tris
    const oakSpec = defaultClaySpec('clay-oak')
    const oakBase = buildClayAsset(oakSpec)
    const oakGoal = Math.max(800, Math.round(oakBase.stats.triangles * 0.42))
    oakBase.dispose()
    const oakSolved = solveClayTriangleBudget(oakSpec, oakGoal)
    expect(oakSolved.optimize.level).toBeGreaterThan(0.1)
    expect(oakSolved.optimize.level).toBeLessThanOrEqual(0.90)
    expect(oakSolved.after).toBeLessThanOrEqual(oakGoal)
    expect(oakSolved.after).toBeGreaterThan(oakGoal * 0.65)

    // 2. Sakura blueprint -> target 3500 tris
    const sakuraSpec = CLAY_BLUEPRINT_TEMPLATES.find(t => t.id === 'sakura-tree')!.spec
    const sakuraSolved = solveClayTriangleBudget(sakuraSpec, 3500)
    expect(sakuraSolved.optimize.level).toBeGreaterThan(0.1)
    expect(sakuraSolved.after).toBeLessThanOrEqual(3500)

    // 3. Already under budget -> returns level 0 immediately
    const pebblesSpec = defaultClaySpec('clay-pebbles')
    const pebblesSolved = solveClayTriangleBudget(pebblesSpec, 50000)
    expect(pebblesSolved.optimize.level).toBe(0)
    expect(pebblesSolved.after).toBe(pebblesSolved.before)
  })

  it('supports low-poly faceted clay shading (facetStyle) and round-trips decimated GLB cleanly through GLTFLoader', async () => {
    // Direct geometry decimator unit test on a watertight clay puff
    const puff = buildClayPuff({ radius: 0.48, dimpleCount: 3, dimpleDepth: 0.14, seed: 42 })
    const beforeTris = puff.index ? puff.index.count / 3 : puff.attributes.position.count / 3
    const decGeo = decimateClayGeometry(puff, { targetRatio: 0.32, preserveSeams: true, facetStyle: 0.85 })
    const afterTris = decGeo.index ? decGeo.index.count / 3 : decGeo.attributes.position.count / 3
    expect(afterTris).toBeLessThan(beforeTris * 0.45)
    expect(afterTris).toBeGreaterThan(40)
    expect(decGeo.index).toBeNull() // facetStyle > 0.02 splits per-face normals cleanly
    expect(computeSignedVolume(decGeo)).toBeGreaterThan(0.1)
    puff.dispose()
    decGeo.dispose()

    // Full decimated + faceted Oak asset -> GLB export + GLTFLoader round-trip
    const oakFacetSpec = parseClaySpec({
      ...defaultClaySpec('clay-oak'),
      optimize: { level: 0.68, targetTriangles: 1500, preserveSeams: true, facetStyle: 0.8 },
    })
    const built = buildClayAsset(oakFacetSpec)
    expect(built.stats.reductionPct).toBeGreaterThan(55)
    const meshes = collectMeshes(built.group)
    for (const m of meshes) {
      assertGeometryHygiene(m, `faceted-oak:${m.name}`)
    }

    await withNodeGlbEnv(async () => {
      const blob = await exportGlb(built.group, { mode: 'separate', excludeDecorations: false })
      const buf = await blob.arrayBuffer()
      expect(buf.byteLength).toBeGreaterThan(4096)
      const parsed = await new GLTFLoader().parseAsync(buf, '')
      const loadedMeshes = collectMeshes(parsed.scene)
      expect(loadedMeshes.length).toBe(meshes.length)
      let loadedTris = 0
      for (const lm of loadedMeshes) {
        const g = lm.geometry
        loadedTris += g.index ? g.index.count / 3 : g.attributes.position.count / 3
      }
      expect(loadedTris).toBe(built.stats.triangles)
    })

    built.dispose()
  })
})
