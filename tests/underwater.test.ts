import { describe, expect, it, vi } from 'vitest'
import { Box3, BufferAttribute, BufferGeometry, Mesh, MeshStandardMaterial, Texture, Vector2, Vector3 } from 'three'
import { aiCapabilitySchema, applySceneParam, buildAiScene, wholeSyncTargets } from '../src/ai/scene'
import { buildAssemblyItem, type AssemblySharedTextures } from '../src/assembly/builder'
import { buildAssemblyGround } from '../src/assembly/ground'
import { buildUnderwaterReefCase, builtInAssemblyCases } from '../src/assembly/showcases'
import { backdropMeta, inferCategoryFromTree, parseAssemblyScene } from '../src/assembly/spec'
import { classifyPresetId, inferAssemblyCaseEcoCategories, inferTreeEcoCategory } from '../src/ecology'
import { exportSplitGltfBundle, inspectGlbExport, prepareGlbScene } from '../src/export-glb'
import { getPath, sections, setPath } from '../src/studio/panel'
import { createTextureRegistry } from '../src/studio/texture-slots'
import { buildTree } from '../src/tree/assemble'
import { lodPresets, optimizeAt, solveForTriangleBudget } from '../src/tree/optimize'
import {
  defaultUnderwater, parseTreeSpec, presetIds, presetSpec, treeKinds, type PresetId,
} from '../src/tree/spec'
import { buildUnderwater } from '../src/tree/underwater'
import {
  getUnderwaterBaseTextures, getUnderwaterCoralTextures, getUnderwaterKelpTextures, getUnderwaterSpongeTextures,
} from '../src/tree/underwater-textures'
import { lightingPresets } from '../src/viewport'

const underwaterPresetIds: PresetId[] = [
  'underwater-kelp-tall',
  'underwater-kelp-broad',
  'underwater-kelp-sand',
  'underwater-coral-green',
  'underwater-coral-pink',
  'underwater-coral-violet',
  'underwater-coral-vermilion',
  'underwater-sponge-blue',
  'underwater-sponge-orange',
  'underwater-sponge-purple',
]

const legacyTextures = {
  leaf: new Texture(), needle: new Texture(), drape: new Texture(), palm: new Texture(),
  bamboo: new Texture(), lotusLeaf: new Texture(), lotusPetal: new Texture(), grass: new Texture(), fern: new Texture(),
}

function dummySharedTextures(): AssemblySharedTextures {
  const mk = (name: string) => () => { const t = new Texture(); t.name = name; return t }
  const registry = createTextureRegistry({
    bark: mk('bark'), leaf: mk('leaf'), needle: mk('needle'), drape: mk('drape'),
    palm: mk('palm'), bamboo: mk('bamboo'), lotusLeaf: mk('lotusLeaf'), lotusPetal: mk('lotusPetal'),
    grass: mk('grass'), grassTint: mk('grassTint'), fern: mk('fern'),
    flower: mk('flower'), blossom: mk('blossom'), stemLeaf: mk('stemLeaf'),
    painted: mk('painted'), feathery: mk('feathery'), sakura: mk('sakura'), cloud: mk('cloud'), oak: mk('oak'), oakAtlas: mk('oakAtlas'),
    maple: mk('maple'), willow: mk('willow'), bush: mk('bush'), wildrose: mk('wildrose'),
  })
  return { registry, barkTemplates: {} }
}

function triangleStats(geo: BufferGeometry): { minArea: number; flippedUvTris: number; triCount: number } {
  const pos = geo.getAttribute('position') as BufferAttribute
  const uv = geo.getAttribute('uv') as BufferAttribute
  const idx = geo.index
  const triCount = idx ? idx.count / 3 : pos.count / 3
  const a = new Vector3()
  const b = new Vector3()
  const c = new Vector3()
  const ab = new Vector3()
  const ac = new Vector3()
  const cross = new Vector3()
  let minArea = Infinity
  let flippedUvTris = 0

  for (let i = 0; i < triCount; i++) {
    const i0 = idx ? idx.getX(i * 3) : i * 3
    const i1 = idx ? idx.getX(i * 3 + 1) : i * 3 + 1
    const i2 = idx ? idx.getX(i * 3 + 2) : i * 3 + 2
    a.fromBufferAttribute(pos, i0)
    b.fromBufferAttribute(pos, i1)
    c.fromBufferAttribute(pos, i2)
    ab.subVectors(b, a)
    ac.subVectors(c, a)
    cross.crossVectors(ab, ac)
    const area = 0.5 * cross.length()
    if (area < minArea) minArea = area

    if (uv) {
      const u0 = uv.getX(i0), v0 = uv.getY(i0)
      const u1 = uv.getX(i1), v1 = uv.getY(i1)
      const u2 = uv.getX(i2), v2 = uv.getY(i2)
      const uvArea2 = (u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0)
      if (uvArea2 <= 0) flippedUvTris++
    }
  }
  return { minArea, flippedUvTris, triCount }
}

describe('R2 Underwater Procedural Engine (M3: F6, F7, F8)', () => {
  it('registers all 10 underwater presets, classifies them as aquatic, and passes JSON round-trip & boundary clamping', () => {
    expect(treeKinds).toContain('underwater')
    for (const id of underwaterPresetIds) {
      expect(presetIds).toContain(id)
      const spec = presetSpec(id)
      expect(spec.kind).toBe('underwater')
      expect(spec.underwater).toBeDefined()
      expect(classifyPresetId(id)).toBe('aquatic')
      expect(inferTreeEcoCategory(spec, id)).toBe('aquatic')
      expect(inferTreeEcoCategory(spec)).toBe('aquatic')
      expect(inferCategoryFromTree(spec)).toBe('aquatic')

      const roundTripped = parseTreeSpec(JSON.parse(JSON.stringify(spec)))
      expect(roundTripped).toEqual(spec)
    }

    const clamped = parseTreeSpec({
      schemaVersion: 2,
      kind: 'underwater',
      name: 'Clamp Test',
      seed: 7,
      underwater: {
        ...defaultUnderwater,
        morph: 'invalid-morph',
        baseStyle: 'invalid-base',
        count: -5,
        height: 99,
        spread: 0.001,
        thickness: 9,
        wave: 3,
        branchLevels: 12,
        tipRoundness: -2,
        poreStrength: 5,
        pebbleCount: 99,
        basalGrass: -4,
        roughness: 0.001,
        aoStrength: 4,
      },
    })
    expect(clamped.underwater?.morph).toBe('kelp')
    expect(clamped.underwater?.baseStyle).toBe('pebbles')
    expect(clamped.underwater?.count).toBe(1)
    expect(clamped.underwater?.height).toBe(4.0)
    expect(clamped.underwater?.spread).toBe(0.12)
    expect(clamped.underwater?.thickness).toBe(0.35)
    expect(clamped.underwater?.wave).toBe(1)
    expect(clamped.underwater?.branchLevels).toBe(4)
    expect(clamped.underwater?.tipRoundness).toBe(0)
    expect(clamped.underwater?.poreStrength).toBe(1)
    expect(clamped.underwater?.pebbleCount).toBe(8)
    expect(clamped.underwater?.basalGrass).toBe(0)
    expect(clamped.underwater?.roughness).toBe(0.05)
    expect(clamped.underwater?.aoStrength).toBe(1)
  })

  it('aligns all 10 underwater presets with panel.ts slider bounds & step increments (0 drift)', () => {
    const uwSec = sections.find(s => s.kinds?.includes('underwater'))
    expect(uwSec).toBeDefined()

    for (const id of underwaterPresetIds) {
      let spec = presetSpec(id)
      for (const field of uwSec!.fields) {
        if (field.when && !field.when(spec)) continue
        if (field.min === undefined || field.max === undefined || !field.step) continue
        const val = getPath(spec, field.path)
        expect(typeof val).toBe('number')
        const num = val as number
        expect(num).toBeGreaterThanOrEqual(field.min - 1e-6)
        expect(num).toBeLessThanOrEqual(field.max + 1e-6)
        const steps = (num - field.min) / field.step
        const snapped = field.min + Math.round(steps) * field.step
        expect(Math.abs(num - snapped)).toBeLessThanOrEqual(field.step * 1e-3)
      }
      // Verify setPath updates underwater fields cleanly even if underwater was initially absent
      const patched = setPath({ ...spec, underwater: undefined }, 'underwater.poreStrength', 0.5)
      expect(patched.underwater?.poreStrength).toBe(0.5)
      spec = setPath(spec, 'underwater.roughness', 0.62)
      expect(spec.underwater?.roughness).toBe(0.62)
    }
  })

  it('builds all 10 underwater presets deterministically with finite unit normals, grounded minY >= 0, and real-time budgets', () => {
    for (const id of underwaterPresetIds) {
      const spec = presetSpec(id)
      const a = buildTree(spec, legacyTextures)
      const b = buildTree(spec, legacyTextures)
      try {
        expect(a.stats.triangles).toBe(b.stats.triangles)
        expect(a.stats.triangles).toBeGreaterThan(200)
        expect(a.stats.triangles).toBeLessThan(20000)

        const box = new Box3().setFromObject(a.group)
        expect(Number.isFinite(box.min.y)).toBe(true)
        expect(box.min.y).toBeGreaterThanOrEqual(-1e-4)

        a.group.traverse(obj => {
          if (!(obj instanceof Mesh)) return
          const geo = obj.geometry as BufferGeometry
          const pos = geo.getAttribute('position')
          const norm = geo.getAttribute('normal')
          const uv = geo.getAttribute('uv')
          expect(pos).toBeDefined()
          expect(norm).toBeDefined()
          expect(uv).toBeDefined()
          for (let i = 0; i < pos.count; i++) {
            expect(Number.isFinite(pos.getX(i) + pos.getY(i) + pos.getZ(i))).toBe(true)
            expect(Number.isFinite(uv.getX(i) + uv.getY(i))).toBe(true)
            const len = Math.hypot(norm.getX(i), norm.getY(i), norm.getZ(i))
            expect(len).toBeGreaterThan(0.95)
            expect(len).toBeLessThan(1.05)
          }
          // Ensure zero preview-only / unused custom attributes on underwater meshes
          expect(geo.getAttribute('aCenter')).toBeUndefined()
          expect(geo.getAttribute('aCorner')).toBeUndefined()
          expect(geo.getAttribute('color1')).toBeUndefined()
        })
      } finally {
        a.dispose()
        b.dispose()
      }
    }
  })

  it('satisfies M1 Carry-Forward #1 on Kelp: split s=±1.0 margin normals (no ~180° wrap), flippedUvTris === 0, and param sensitivity', () => {
    for (const id of ['underwater-kelp-tall', 'underwater-kelp-broad', 'underwater-kelp-sand'] as const) {
      const res = buildUnderwater(presetSpec(id))
      const geo = res.primaryGeometry
      const { minArea, flippedUvTris } = triangleStats(geo)
      expect(flippedUvTris).toBe(0)
      expect(minArea).toBeGreaterThan(1e-10)

      // Verify front and back faces do not share margin vertices with opposing ~180° face normals
      const pos = geo.getAttribute('position') as BufferAttribute
      const idx = geo.index!
      const triCount = idx.count / 3
      const vNormalsByVert = new Map<number, Vector3[]>()
      const p0 = new Vector3(), p1 = new Vector3(), p2 = new Vector3(), e1 = new Vector3(), e2 = new Vector3()
      for (let t = 0; t < triCount; t++) {
        const i0 = idx.getX(t * 3), i1 = idx.getX(t * 3 + 1), i2 = idx.getX(t * 3 + 2)
        p0.fromBufferAttribute(pos, i0)
        p1.fromBufferAttribute(pos, i1)
        p2.fromBufferAttribute(pos, i2)
        const fn = new Vector3().crossVectors(e1.subVectors(p1, p0), e2.subVectors(p2, p0)).normalize()
        for (const vi of [i0, i1, i2]) {
          const arr = vNormalsByVert.get(vi) ?? []
          arr.push(fn)
          vNormalsByVert.set(vi, arr)
        }
      }
      let minDot = 1
      let worstInfo: unknown = null
      for (const [vi, normals] of vNormalsByVert) {
        for (let i = 0; i < normals.length; i++) {
          for (let j = i + 1; j < normals.length; j++) {
            const d = normals[i].dot(normals[j])
            if (d < minDot) {
              minDot = d
              worstInfo = { vi, pos: [pos.getX(vi), pos.getY(vi), pos.getZ(vi)], n1: normals[i].toArray(), n2: normals[j].toArray(), triCount: normals.length }
            }
          }
        }
      }
      if (minDot <= 0) console.log('Kelp worst adjacent normal dot:', id, minDot, worstInfo)
      expect(minDot).toBeGreaterThan(0.0)
      geo.dispose()
      res.baseGeometry?.dispose()
      res.grassGeometry?.dispose()
    }

    const low = presetSpec('underwater-kelp-tall')
    low.underwater = { ...low.underwater!, count: 2, wave: 0, thickness: 0.02 }
    const high = presetSpec('underwater-kelp-tall')
    high.underwater = { ...high.underwater!, count: 14, wave: 1, thickness: 0.22 }
    const rLow = buildUnderwater(low)
    const rHigh = buildUnderwater(high)
    expect(rHigh.primaryGeometry.index!.count).toBeGreaterThan(rLow.primaryGeometry.index!.count * 3)
    rLow.primaryGeometry.dispose(); rLow.baseGeometry?.dispose()
    rHigh.primaryGeometry.dispose(); rHigh.baseGeometry?.dispose()
  })

  it('satisfies M1 Carry-Forward #2 on Coral: non-degenerate tris, branchLevels scaling, and tipRoundness response', () => {
    const base = presetSpec('underwater-coral-pink')
    const l1 = { ...base, underwater: { ...base.underwater!, branchLevels: 1, tipRoundness: 0 } }
    const l4 = { ...base, underwater: { ...base.underwater!, branchLevels: 4, tipRoundness: 1 } }
    const r1 = buildUnderwater(l1)
    const r4 = buildUnderwater(l4)
    expect(r4.partCount).toBeGreaterThan(r1.partCount)
    expect(r4.tipCount).toBeGreaterThan(r1.tipCount)
    expect(r4.primaryGeometry.index!.count).toBeGreaterThan(r1.primaryGeometry.index!.count * 2)

    const stats1 = triangleStats(r1.primaryGeometry)
    const stats4 = triangleStats(r4.primaryGeometry)
    expect(stats1.minArea).toBeGreaterThan(1e-10)
    expect(stats4.minArea).toBeGreaterThan(1e-10)

    r1.primaryGeometry.dispose(); r1.baseGeometry?.dispose(); r1.grassGeometry?.dispose()
    r4.primaryGeometry.dispose(); r4.baseGeometry?.dispose(); r4.grassGeometry?.dispose()
  })

  it('satisfies M1 Carry-Forward #3 on Sponge: hollow cavities, localized rim highlight, non-intersecting rims, and valid PBR maps', () => {
    const spec = presetSpec('underwater-sponge-blue')
    const res = buildUnderwater(spec)
    const pos = res.primaryGeometry.getAttribute('position') as BufferAttribute
    const uv = res.primaryGeometry.getAttribute('uv') as BufferAttribute
    const col = res.primaryGeometry.getAttribute('color') as BufferAttribute

    // Confirm recessed inner cavity / floor vertices exist (v >= 0.88 pore-free strip with darker cavity colors)
    let outerBrightSamples = 0
    let innerDarkSamples = 0
    for (let i = 0; i < pos.count; i++) {
      const v = uv.getY(i)
      const lum = col.getX(i) * 0.2126 + col.getY(i) * 0.7152 + col.getZ(i) * 0.0722
      if (v > 0.88 && v < 0.92 && lum > 0.45) outerBrightSamples++ // bright sky-cyan lip
      if (v >= 0.95 && lum < 0.20) innerDarkSamples++ // deep dark cavity floor
    }
    expect(outerBrightSamples).toBeGreaterThan(10)
    expect(innerDarkSamples).toBeGreaterThan(10)

    // Verify procedural PBR textures in headless Node
    const tex0 = getUnderwaterSpongeTextures(0.0, spec.seed)
    const tex1 = getUnderwaterSpongeTextures(0.9, spec.seed)
    expect(tex1.map).toBeDefined()
    expect(tex1.normalMap).toBeDefined()
    expect(tex1.roughnessMap).toBeDefined()

    const normRaw = tex1.normalMap.userData.rawRgba as { bytes: Uint8Array; width: number; height: number }
    const roughRaw = tex1.roughnessMap!.userData.rawRgba as { bytes: Uint8Array; width: number; height: number }
    const map0Raw = tex0.map!.userData.rawRgba as { bytes: Uint8Array }
    const map1Raw = tex1.map!.userData.rawRgba as { bytes: Uint8Array }

    let minNz = Infinity
    let maxBInRough = 0
    let poreDarkDelta = 0
    for (let i = 0; i < normRaw.bytes.length; i += 4) {
      const nz = (normRaw.bytes[i + 2] / 255) * 2 - 1
      if (nz < minNz) minNz = nz
      if (roughRaw.bytes[i + 2] > maxBInRough) maxBInRough = roughRaw.bytes[i + 2]
      poreDarkDelta += Math.abs(map0Raw.bytes[i] - map1Raw.bytes[i])
    }
    expect(minNz).toBeGreaterThan(0.65)
    expect(maxBInRough).toBe(0)
    expect(poreDarkDelta).toBeGreaterThan(1000)

    // Verify pore-free strip v ∈ [0.88, 1.0] has zero dark pore depression on map
    for (let py = 0; py < Math.floor(normRaw.height * 0.10); py++) {
      for (let px = 0; px < normRaw.width; px++) {
        const idx = (py * normRaw.width + px) * 4
        expect(map1Raw.bytes[idx]).toBeGreaterThan(230)
      }
    }

    // Verify coral, kelp & base procedural PBR sets also construct cleanly in Node
    expect(getUnderwaterCoralTextures().normalMap).toBeDefined()
    expect(getUnderwaterKelpTextures().normalMap).toBeDefined()
    expect(getUnderwaterBaseTextures('pebbles').map).toBeDefined()
    expect(getUnderwaterBaseTextures('sand-mound').map).toBeDefined()

    res.primaryGeometry.dispose()
    res.baseGeometry?.dispose()
    res.grassGeometry?.dispose()
  })

  it('toggles baseStyle (pebbles / sand-mound / none) and basalGrass cleanly with grounded roots', () => {
    const base = presetSpec('underwater-coral-pink')
    const noneSpec = { ...base, underwater: { ...base.underwater!, baseStyle: 'none' as const, basalGrass: 0 } }
    const sandSpec = { ...base, underwater: { ...base.underwater!, baseStyle: 'sand-mound' as const, basalGrass: 12 } }

    const aNone = buildTree(noneSpec, legacyTextures)
    const aSand = buildTree(sandSpec, legacyTextures)
    try {
      expect(aNone.group.getObjectByName('Underwater base')).toBeUndefined()
      expect(aNone.group.getObjectByName('Underwater seagrass')).toBeUndefined()
      expect(aSand.group.getObjectByName('Underwater base')).toBeDefined()
      const grassMesh = aSand.group.getObjectByName('Underwater seagrass') as Mesh
      expect(grassMesh).toBeDefined()
      const grassBox = new Box3().setFromObject(grassMesh)
      expect(grassBox.min.y).toBeGreaterThanOrEqual(0)
      expect(aSand.stats.triangles).toBeGreaterThan(aNone.stats.triangles)
    } finally {
      aNone.dispose()
      aSand.dispose()
    }
  })

  it('reduces triangles monotonically across LOD0-LOD3, supports budget solver & applyLiveParam, and exports Mat_Underwater_* GLB slots', async () => {
    for (const id of ['underwater-kelp-tall', 'underwater-coral-pink', 'underwater-sponge-blue'] as const) {
      const spec = presetSpec(id)
      const asset = buildTree(spec, legacyTextures)
      try {
        const tris: number[] = []
        for (const lod of lodPresets) {
          const lodSpec = { ...spec, optimize: optimizeAt(lod.level) }
          const clone = asset.buildLodClone(lodSpec)
          tris.push(clone.stats.triangles)
          clone.dispose()
          expect(asset.remeshForOptimize(lodSpec)).toBe(true)
          expect(asset.stats.triangles).toBe(tris[tris.length - 1])
        }
        expect(tris[0]).toBeGreaterThan(tris[1])
        expect(tris[1]).toBeGreaterThanOrEqual(tris[2])
        expect(tris[2]).toBeGreaterThan(tris[3])
        expect(tris[3]).toBeGreaterThan(0)

        const solved = solveForTriangleBudget(spec, legacyTextures, Math.floor(tris[0] * 0.5))
        expect(solved.after).toBeLessThanOrEqual(tris[0] * 0.65)
      } finally {
        asset.dispose()
      }
    }

    // applyLiveParam fast paths
    const spongeSpec = presetSpec('underwater-sponge-blue')
    const spongeAsset = buildTree(spongeSpec, legacyTextures)
    try {
      expect(spongeAsset.applyLiveParam('underwater.roughness', {
        ...spongeSpec, underwater: { ...spongeSpec.underwater!, roughness: 0.75 },
      })).toBe(true)
      expect(spongeAsset.applyLiveParam('underwater.poreStrength', {
        ...spongeSpec, underwater: { ...spongeSpec.underwater!, poreStrength: 0.25 },
      })).toBe(true)
      expect(spongeAsset.applyLiveParam('underwater.colorTip', {
        ...spongeSpec, underwater: { ...spongeSpec.underwater!, colorTip: '#ffffff' },
      })).toBe(true)
      expect(spongeAsset.applyLiveParam('underwater.baseColor', {
        ...spongeSpec, underwater: { ...spongeSpec.underwater!, baseColor: '#998877' },
      })).toBe(true)
      expect(spongeAsset.applyLiveParam('underwater.grassColor', {
        ...spongeSpec, underwater: { ...spongeSpec.underwater!, grassColor: '#22aa44' },
      })).toBe(true)
      const spongeMesh = spongeAsset.group.getObjectByName('Underwater sponge') as Mesh
      expect((spongeMesh.material as MeshStandardMaterial).roughness).toBeCloseTo(0.75, 4)

      // GLB inspect + excludeDecorations preservation + split bundle
      const infoMerged = inspectGlbExport(spongeAsset.group, { mode: 'merged', excludeDecorations: true })
      expect(infoMerged.materials).toEqual(['Mat_Underwater_Sponge', 'Mat_Underwater_Base', 'Mat_Underwater_Seagrass'])
      expect(infoMerged.meshCount).toBe(1)

      const prepared = prepareGlbScene(spongeAsset.group, { mode: 'separate', excludeDecorations: true })
      let sepMeshCount = 0
      prepared.traverse(o => { if (o instanceof Mesh) sepMeshCount++ })
      expect(sepMeshCount).toBe(3)
      const prevFileReader = (globalThis as Record<string, unknown>).FileReader
      if (!prevFileReader) {
        (globalThis as Record<string, unknown>).FileReader = class NodeFileReader {
          result: ArrayBuffer | null = null
          onloadend: (() => void) | null = null
          readAsArrayBuffer(blob: Blob) {
            blob.arrayBuffer().then(ab => { this.result = ab; this.onloadend?.() })
          }
        }
      }
      const split = await exportSplitGltfBundle(spongeAsset.group, 'sponge-test', { mode: 'separate', excludeDecorations: true })
      if (!prevFileReader) delete (globalThis as Record<string, unknown>).FileReader
      const gltfEntry = split.files.find(f => f.path.endsWith('.gltf'))!
      const gltf = JSON.parse(new TextDecoder().decode(gltfEntry.data)) as {
        materials: Array<{ name: string; normalTexture?: unknown; pbrMetallicRoughness?: { baseColorTexture?: unknown; metallicRoughnessTexture?: unknown } }>
        meshes: Array<{ primitives: Array<{ attributes: Record<string, number> }> }>
      }
      const matNames = gltf.materials.map(m => m.name)
      expect(matNames).toContain('Mat_Underwater_Sponge')
      expect(matNames).toContain('Mat_Underwater_Base')
      expect(matNames).toContain('Mat_Underwater_Seagrass')
      const spongeMat = gltf.materials.find(m => m.name === 'Mat_Underwater_Sponge')!
      expect(spongeMat.pbrMetallicRoughness?.baseColorTexture).toBeDefined()
      expect(spongeMat.pbrMetallicRoughness?.metallicRoughnessTexture).toBeDefined()
      expect(spongeMat.normalTexture).toBeDefined()
      for (const m of gltf.meshes) {
        for (const p of m.primitives) {
          expect(p.attributes.COLOR_1).toBeUndefined()
          expect(p.attributes._LEAFCENTER).toBeUndefined()
        }
      }
    } finally {
      spongeAsset.dispose()
    }

    // Verify kelp & coral semantic GLB slots too
    for (const [id, expectedMat] of [
      ['underwater-kelp-tall', 'Mat_Underwater_Kelp'],
      ['underwater-coral-pink', 'Mat_Underwater_Coral'],
    ] as const) {
      const a = buildTree(presetSpec(id), legacyTextures)
      try {
        const info = inspectGlbExport(a.group, { mode: 'merged', excludeDecorations: true })
        expect(info.materials).toContain(expectedMat)
        expect(info.materials).toContain('Mat_Underwater_Base')
      } finally {
        a.dispose()
      }
    }
  })

  it('wires AI Studio underwater capability & Scene Assembly underwater-reef showcase with underwater lighting/backdrop', async () => {
    const schema = aiCapabilitySchema()
    expect(schema.kinds).toContain('underwater')
    const aiScene = {
      schemaVersion: 1 as const,
      mode: 'ai-blank' as const,
      name: 'AI 水底测试',
      parts: [{
        id: 'p1',
        label: '珊瑚',
        enabled: true,
        position: [0, 0, 0] as [number, number, number],
        rotationY: 0,
        scale: 1,
        leafTexture: 'auto' as const,
        spec: presetSpec('underwater-coral-pink'),
      }],
    }
    expect(wholeSyncTargets(aiScene, aiScene.parts[0], 'underwater.height', 'whole')).toHaveLength(1)
    applySceneParam(aiScene, 'p1', 'underwater.height', 1.4, 'whole')
    expect(aiScene.parts[0].spec.underwater?.height).toBeCloseTo(1.4, 4)
    const builtAi = buildAiScene(aiScene, legacyTextures)
    expect(builtAi.stats.triangles).toBeGreaterThan(500)
    builtAi.dispose()

    expect(lightingPresets.underwater).toBeDefined()
    expect(backdropMeta.underwater).toBeDefined()
    expect(backdropMeta.underwater.lighting).toBe('underwater')

    const reefEntry = builtInAssemblyCases.find(c => c.id === 'underwater-reef')
    expect(reefEntry).toBeDefined()
    const reef = buildUnderwaterReefCase()
    expect(reef.backdrop).toBe('underwater')
    expect(reef.lighting).toBe('underwater')
    expect(reef.items.length).toBeGreaterThanOrEqual(10)
    expect(inferAssemblyCaseEcoCategories(reef, 'underwater-reef')).toEqual(['aquatic', 'rock'])

    const reparsed = parseAssemblyScene(JSON.parse(JSON.stringify(reef)))
    expect(reparsed.backdrop).toBe('underwater')
    expect(reparsed.items).toHaveLength(reef.items.length)

    // Build ground & all reef items cleanly
    const shared = dummySharedTextures()
    const ground = buildAssemblyGround(reef.ground)
    expect(ground.group.children.length).toBeGreaterThan(0)
    ground.dispose()
    try {
      for (const item of reef.items) {
        const inst = await buildAssemblyItem(item, shared)
        expect(inst.triangles).toBeGreaterThan(0)
        expect(Number.isFinite(inst.localMinY)).toBe(true)
        inst.dispose()
      }
    } finally {
      shared.registry.dispose()
    }
  })

  it('prevents kelp self-folding (minAdjNormalDot > 0) across extreme height/thickness/wave/baseStyle & LOD0-3', () => {
    const base = presetSpec('underwater-kelp-tall')
    const p0 = new Vector3(), p1 = new Vector3(), p2 = new Vector3(), e1 = new Vector3(), e2 = new Vector3()
    const combos: Array<[number, number, number, 'pebbles' | 'none', number]> = [
      [1.25, 0.28, 1.0, 'pebbles', 0],
      [1.25, 0.28, 1.0, 'pebbles', 0.5],
      [1.25, 0.28, 1.0, 'pebbles', 1.0],
      [0.30, 0.30, 1.0, 'pebbles', 0],
      [0.30, 0.30, 1.0, 'none', 0],
      [0.30, 0.30, 1.0, 'none', 1.0],
      [0.30, 0.02, 1.0, 'sand-mound' as never, 0],
      [0.30, 0.04, 1.0, 'none', 0],
      [0.50, 0.14, 1.0, 'pebbles', 1.0],
      [0.30, 0.14, 0.58, 'pebbles', 0],
      [1.25, 0.04, 1.0, 'pebbles', 0],
      [4.00, 0.30, 1.0, 'pebbles', 1.0],
    ]
    for (const [height, thickness, wave, baseStyle, lod] of combos) {
      const sp = {
        ...base,
        underwater: { ...base.underwater!, height, thickness, wave, baseStyle },
        optimize: optimizeAt(lod),
      }
      const res = buildUnderwater(sp)
      const geo = res.primaryGeometry
      const { minArea, flippedUvTris } = triangleStats(geo)
      expect(flippedUvTris).toBe(0)
      expect(minArea).toBeGreaterThan(1e-12)

      const pos = geo.getAttribute('position') as BufferAttribute
      const idx = geo.index!
      const vNormals = new Map<number, Vector3[]>()
      for (let t = 0; t < idx.count / 3; t++) {
        const i0 = idx.getX(t * 3), i1 = idx.getX(t * 3 + 1), i2 = idx.getX(t * 3 + 2)
        p0.fromBufferAttribute(pos, i0)
        p1.fromBufferAttribute(pos, i1)
        p2.fromBufferAttribute(pos, i2)
        const fn = new Vector3().crossVectors(e1.subVectors(p1, p0), e2.subVectors(p2, p0)).normalize()
        for (const vi of [i0, i1, i2]) {
          const arr = vNormals.get(vi) ?? []
          arr.push(fn)
          vNormals.set(vi, arr)
        }
      }
      let minDot = 1
      for (const [, normals] of vNormals) {
        for (let i = 0; i < normals.length; i++) {
          for (let j = i + 1; j < normals.length; j++) {
            const d = normals[i].dot(normals[j])
            if (d < minDot) minDot = d
          }
        }
      }
      expect(minDot).toBeGreaterThan(0)
      geo.dispose()
      res.baseGeometry?.dispose()
      res.grassGeometry?.dispose()
    }
  })

  it('prevents 3D rim/cavity/shaft intersections on default sponges and dense stress configs', () => {
    const segTri = (p: Vector3, q: Vector3, t0: Vector3, t1: Vector3, t2: Vector3): boolean => {
      const dir = new Vector3().subVectors(q, p)
      const e1 = new Vector3().subVectors(t1, t0)
      const e2 = new Vector3().subVectors(t2, t0)
      const h = new Vector3().crossVectors(dir, e2)
      const a = e1.dot(h)
      if (Math.abs(a) < 1e-10) return false
      const f = 1 / a
      const s = new Vector3().subVectors(p, t0)
      const u = f * s.dot(h)
      if (u < 0 || u > 1) return false
      const qv = new Vector3().crossVectors(s, e1)
      const v = f * dir.dot(qv)
      if (v < 0 || u + v > 1) return false
      const t = f * e2.dot(qv)
      return t > 1e-6 && t < 1 - 1e-6
    }
    const triTriIntersect = (a0: Vector3, a1: Vector3, a2: Vector3, b0: Vector3, b1: Vector3, b2: Vector3) =>
      segTri(a0, a1, b0, b1, b2) || segTri(a1, a2, b0, b1, b2) || segTri(a2, a0, b0, b1, b2) ||
      segTri(b0, b1, a0, a1, a2) || segTri(b1, b2, a0, a1, a2) || segTri(b2, b0, a0, a1, a2)

    const sBase = presetSpec('underwater-sponge-blue')
    const cases = [
      presetSpec('underwater-sponge-blue'),
      presetSpec('underwater-sponge-orange'),
      presetSpec('underwater-sponge-purple'),
      { ...sBase, underwater: { ...sBase.underwater!, count: 10, spread: 0.15, thickness: 0.28, wave: 0.44 } },
      { ...sBase, underwater: { ...sBase.underwater!, count: 10, spread: 0.15, thickness: 0.28, wave: 1.00 } },
      { ...sBase, underwater: { ...sBase.underwater!, count: 20, spread: 0.12, thickness: 0.30, wave: 1.00 } },
    ]
    for (const sp of cases) {
      const res = buildUnderwater(sp)
      const geo = res.primaryGeometry
      const pos = geo.getAttribute('position') as BufferAttribute
      const uv = geo.getAttribute('uv') as BufferAttribute
      const idx = geo.index!
      const parent = new Int32Array(pos.count)
      for (let i = 0; i < pos.count; i++) parent[i] = i
      const find = (x: number) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x] } return x }
      const union = (a: number, b: number) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[rb] = ra }
      for (let t = 0; t < idx.count / 3; t++) {
        union(idx.getX(t * 3), idx.getX(t * 3 + 1))
        union(idx.getX(t * 3 + 1), idx.getX(t * 3 + 2))
      }
      const compMap = new Map<number, number>()
      const lipStats = new Map<number, { sx: number; sz: number; n: number; maxY: number; minFloorY: number; pts: Array<[number, number]> }>()
      const tris: Array<{
        comp: number; tag: 'outer' | 'lip' | 'inner'; p0: Vector3; p1: Vector3; p2: Vector3;
        minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number
      }> = []
      for (let t = 0; t < idx.count / 3; t++) {
        const i0 = idx.getX(t * 3), i1 = idx.getX(t * 3 + 1), i2 = idx.getX(t * 3 + 2)
        const root = find(i0)
        if (!compMap.has(root)) {
          const cid = compMap.size
          compMap.set(root, cid)
          lipStats.set(cid, { sx: 0, sz: 0, n: 0, maxY: -Infinity, minFloorY: Infinity, pts: [] })
        }
        const comp = compMap.get(root)!
        const st = lipStats.get(comp)!
        for (const vi of [i0, i1, i2]) {
          const y = pos.getY(vi), v = uv.getY(vi)
          if (v >= 0.88 && v <= 0.925) {
            st.sx += pos.getX(vi); st.sz += pos.getZ(vi); st.n++
            if (y > st.maxY) st.maxY = y
            st.pts.push([pos.getX(vi), pos.getZ(vi)])
          }
          if (v >= 0.97 && y < st.minFloorY) st.minFloorY = y
        }
        const vMax = Math.max(uv.getY(i0), uv.getY(i1), uv.getY(i2))
        const vMin = Math.min(uv.getY(i0), uv.getY(i1), uv.getY(i2))
        const tag = vMax <= 0.86 ? 'outer' : (vMin >= 0.86 && vMax <= 0.925 ? 'lip' : 'inner')
        const p0 = new Vector3().fromBufferAttribute(pos, i0)
        const p1 = new Vector3().fromBufferAttribute(pos, i1)
        const p2 = new Vector3().fromBufferAttribute(pos, i2)
        tris.push({
          comp, tag, p0, p1, p2,
          minX: Math.min(p0.x, p1.x, p2.x), maxX: Math.max(p0.x, p1.x, p2.x),
          minY: Math.min(p0.y, p1.y, p2.y), maxY: Math.max(p0.y, p1.y, p2.y),
          minZ: Math.min(p0.z, p1.z, p2.z), maxZ: Math.max(p0.z, p1.z, p2.z),
        })
      }
      const rims: Array<{ cx: number; cz: number; rMax: number }> = []
      for (const [, st] of lipStats) {
        expect(st.maxY - st.minFloorY).toBeGreaterThan(0.05)
        const cx = st.sx / st.n, cz = st.sz / st.n
        let rMax = 0
        for (const [px, pz] of st.pts) rMax = Math.max(rMax, Math.hypot(px - cx, pz - cz))
        rims.push({ cx, cz, rMax })
      }
      for (let i = 0; i < rims.length; i++) {
        for (let j = i + 1; j < rims.length; j++) {
          const clear = Math.hypot(rims[i].cx - rims[j].cx, rims[i].cz - rims[j].cz) - rims[i].rMax - rims[j].rMax
          expect(clear).toBeGreaterThan(0)
        }
      }
      let lipAny = 0, innerAny = 0
      for (let i = 0; i < tris.length; i++) {
        const a = tris[i]
        for (let j = i + 1; j < tris.length; j++) {
          const b = tris[j]
          if (a.comp === b.comp) continue
          if (a.maxX < b.minX || a.minX > b.maxX || a.maxY < b.minY || a.minY > b.maxY || a.maxZ < b.minZ || a.minZ > b.maxZ) continue
          if (triTriIntersect(a.p0, a.p1, a.p2, b.p0, b.p1, b.p2)) {
            if (a.tag === 'lip' || b.tag === 'lip') lipAny++
            if (a.tag === 'inner' || b.tag === 'inner') innerAny++
          }
        }
      }
      expect(lipAny).toBe(0)
      expect(innerAny).toBe(0)
      geo.dispose()
      res.baseGeometry?.dispose()
      res.grassGeometry?.dispose()
    }
  })

  it('sanitizes invalid underwater hex colors in parseTreeSpec and falls back safely in buildUnderwater', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const sanitized = parseTreeSpec({
        schemaVersion: 2,
        kind: 'underwater',
        name: 'Bad Color Test',
        seed: 99,
        underwater: {
          ...defaultUnderwater,
          colorBase: 'not-a-hex',
          colorMid: null,
          colorTip: 12345,
          baseColor: {},
          grassColor: [],
        },
      })
      const hexRe = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
      expect(sanitized.underwater?.colorBase).toMatch(hexRe)
      expect(sanitized.underwater?.colorMid).toMatch(hexRe)
      expect(sanitized.underwater?.colorTip).toMatch(hexRe)
      expect(sanitized.underwater?.baseColor).toMatch(hexRe)
      expect(sanitized.underwater?.grassColor).toMatch(hexRe)

      const validShortHex = parseTreeSpec({
        schemaVersion: 2,
        kind: 'underwater',
        underwater: { colorBase: ' #abc ', colorMid: '#112233' },
      })
      expect(validShortHex.underwater?.colorBase).toBe('#abc')
      expect(validShortHex.underwater?.colorMid).toBe('#112233')

      const built = buildTree(sanitized, legacyTextures)
      expect(built.stats.triangles).toBeGreaterThan(200)
      built.dispose()
      expect(warnSpy).not.toHaveBeenCalled()

      // Defensive fallback if spec.underwater is omitted at runtime
      const partialRes = buildUnderwater({ ...sanitized, underwater: undefined })
      expect(partialRes.primaryGeometry.index!.count).toBeGreaterThan(0)
      partialRes.primaryGeometry.dispose()
      partialRes.baseGeometry?.dispose()
      partialRes.grassGeometry?.dispose()
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('builds, remeshes, and generates LOD clones safely when spec.underwater is omitted', () => {
    const omitted = { ...presetSpec('underwater-kelp-tall'), underwater: undefined }
    const built = buildTree(omitted, legacyTextures)
    try {
      expect(built.stats.triangles).toBeGreaterThan(200)
      const lodClone = built.buildLodClone({ ...omitted, optimize: optimizeAt(0.5) })
      try {
        expect(lodClone.stats.triangles).toBeGreaterThan(100)
        expect(lodClone.stats.triangles).toBeLessThan(built.stats.triangles)
      } finally {
        lodClone.dispose()
      }
      built.remeshForOptimize({ ...omitted, optimize: optimizeAt(0.75) })
      expect(built.stats.triangles).toBeGreaterThan(100)
    } finally {
      built.dispose()
    }
  })

  it('prevents lower-shaft collisions on tall dense sponges and seagrass collisions on dense sponges', () => {
    const segTri = (p: Vector3, q: Vector3, t0: Vector3, t1: Vector3, t2: Vector3): boolean => {
      const dir = new Vector3().subVectors(q, p)
      const e1 = new Vector3().subVectors(t1, t0)
      const e2 = new Vector3().subVectors(t2, t0)
      const h = new Vector3().crossVectors(dir, e2)
      const a = e1.dot(h)
      if (Math.abs(a) < 1e-10) return false
      const f = 1 / a
      const s = new Vector3().subVectors(p, t0)
      const u = f * s.dot(h)
      if (u < 0 || u > 1) return false
      const qv = new Vector3().crossVectors(s, e1)
      const v = f * dir.dot(qv)
      if (v < 0 || u + v > 1) return false
      const t = f * e2.dot(qv)
      return t > 1e-6 && t < 1 - 1e-6
    }
    const triTriIntersect = (a0: Vector3, a1: Vector3, a2: Vector3, b0: Vector3, b1: Vector3, b2: Vector3) =>
      segTri(a0, a1, b0, b1, b2) || segTri(a1, a2, b0, b1, b2) || segTri(a2, a0, b0, b1, b2) ||
      segTri(b0, b1, a0, a1, a2) || segTri(b1, b2, a0, a1, a2) || segTri(b2, b0, a0, a1, a2)

    const sBase = presetSpec('underwater-sponge-blue')

    // 1. Tall dense sponge lower-shaft + rim/cavity non-intersection (height = 2.5, 4.0)
    for (const height of [2.5, 4.0]) {
      const sp = {
        ...sBase,
        seed: 42,
        underwater: { ...sBase.underwater!, count: 20, spread: 0.12, thickness: 0.30, wave: 1.0, height },
      }
      const res = buildUnderwater(sp)
      const geo = res.primaryGeometry
      const pos = geo.getAttribute('position') as BufferAttribute
      const uv = geo.getAttribute('uv') as BufferAttribute
      const idx = geo.index!
      const parent = new Int32Array(pos.count)
      for (let i = 0; i < pos.count; i++) parent[i] = i
      const find = (x: number) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x] } return x }
      const union = (a: number, b: number) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[rb] = ra }
      for (let t = 0; t < idx.count / 3; t++) {
        union(idx.getX(t * 3), idx.getX(t * 3 + 1))
        union(idx.getX(t * 3 + 1), idx.getX(t * 3 + 2))
      }
      interface TriRec {
        tag: 'outer' | 'lip' | 'inner'; p0: Vector3; p1: Vector3; p2: Vector3
        minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number
      }
      const compMap = new Map<number, number>()
      const compBoxes: Array<{ minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number; tris: TriRec[] }> = []
      for (let t = 0; t < idx.count / 3; t++) {
        const i0 = idx.getX(t * 3), i1 = idx.getX(t * 3 + 1), i2 = idx.getX(t * 3 + 2)
        const root = find(i0)
        let cid = compMap.get(root)
        if (cid === undefined) {
          cid = compBoxes.length
          compMap.set(root, cid)
          compBoxes.push({ minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity, tris: [] })
        }
        const vMax = Math.max(uv.getY(i0), uv.getY(i1), uv.getY(i2))
        const vMin = Math.min(uv.getY(i0), uv.getY(i1), uv.getY(i2))
        const tag: 'outer' | 'lip' | 'inner' = vMax <= 0.86 ? 'outer' : (vMin >= 0.86 && vMax <= 0.925 ? 'lip' : 'inner')
        const p0 = new Vector3().fromBufferAttribute(pos, i0)
        const p1 = new Vector3().fromBufferAttribute(pos, i1)
        const p2 = new Vector3().fromBufferAttribute(pos, i2)
        const rec: TriRec = {
          tag, p0, p1, p2,
          minX: Math.min(p0.x, p1.x, p2.x), maxX: Math.max(p0.x, p1.x, p2.x),
          minY: Math.min(p0.y, p1.y, p2.y), maxY: Math.max(p0.y, p1.y, p2.y),
          minZ: Math.min(p0.z, p1.z, p2.z), maxZ: Math.max(p0.z, p1.z, p2.z),
        }
        const box = compBoxes[cid]
        box.minX = Math.min(box.minX, rec.minX); box.maxX = Math.max(box.maxX, rec.maxX)
        box.minY = Math.min(box.minY, rec.minY); box.maxY = Math.max(box.maxY, rec.maxY)
        box.minZ = Math.min(box.minZ, rec.minZ); box.maxZ = Math.max(box.maxZ, rec.maxZ)
        box.tris.push(rec)
      }
      let outerOuter = 0, lipAny = 0, innerAny = 0
      for (let ca = 0; ca < compBoxes.length; ca++) {
        const A = compBoxes[ca]
        for (let cb = ca + 1; cb < compBoxes.length; cb++) {
          const B = compBoxes[cb]
          if (A.maxX < B.minX || A.minX > B.maxX || A.maxY < B.minY || A.minY > B.maxY || A.maxZ < B.minZ || A.minZ > B.maxZ) continue
          for (const a of A.tris) {
            for (const b of B.tris) {
              if (a.maxX < b.minX || a.minX > b.maxX || a.maxY < b.minY || a.minY > b.maxY || a.maxZ < b.minZ || a.minZ > b.maxZ) continue
              if (triTriIntersect(a.p0, a.p1, a.p2, b.p0, b.p1, b.p2)) {
                if (a.tag === 'outer' && b.tag === 'outer') outerOuter++
                if (a.tag === 'lip' || b.tag === 'lip') lipAny++
                if (a.tag === 'inner' || b.tag === 'inner') innerAny++
              }
            }
          }
        }
      }
      expect(outerOuter).toBe(0)
      expect(lipAny).toBe(0)
      expect(innerAny).toBe(0)
      geo.dispose()
      res.baseGeometry?.dispose()
      res.grassGeometry?.dispose()
    }

    // 2. Dense sponge basal seagrass clearance across varied seeds
    for (const count of [20, 24]) {
      for (const seed of [4301, 1, 7, 42, 99, 1337, 2026]) {
        const sp = {
          ...sBase,
          seed,
          underwater: { ...sBase.underwater!, count, spread: 0.12, thickness: 0.30, wave: 1.0, basalGrass: 16 },
        }
        const res = buildUnderwater(sp)
        const sPos = res.primaryGeometry.getAttribute('position') as BufferAttribute
        const sIdx = res.primaryGeometry.index!
        const gPos = res.grassGeometry!.getAttribute('position') as BufferAttribute
        const gIdx = res.grassGeometry!.index!
        let gMinX = Infinity, gMaxX = -Infinity, gMinY = Infinity, gMaxY = -Infinity, gMinZ = Infinity, gMaxZ = -Infinity
        const gTris: Array<{ p0: Vector3; p1: Vector3; p2: Vector3; minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }> = []
        for (let t = 0; t < gIdx.count / 3; t++) {
          const p0 = new Vector3().fromBufferAttribute(gPos, gIdx.getX(t * 3))
          const p1 = new Vector3().fromBufferAttribute(gPos, gIdx.getX(t * 3 + 1))
          const p2 = new Vector3().fromBufferAttribute(gPos, gIdx.getX(t * 3 + 2))
          const rec = {
            p0, p1, p2,
            minX: Math.min(p0.x, p1.x, p2.x), maxX: Math.max(p0.x, p1.x, p2.x),
            minY: Math.min(p0.y, p1.y, p2.y), maxY: Math.max(p0.y, p1.y, p2.y),
            minZ: Math.min(p0.z, p1.z, p2.z), maxZ: Math.max(p0.z, p1.z, p2.z),
          }
          gMinX = Math.min(gMinX, rec.minX); gMaxX = Math.max(gMaxX, rec.maxX)
          gMinY = Math.min(gMinY, rec.minY); gMaxY = Math.max(gMaxY, rec.maxY)
          gMinZ = Math.min(gMinZ, rec.minZ); gMaxZ = Math.max(gMaxZ, rec.maxZ)
          gTris.push(rec)
        }
        let seagrassVsSponge = 0
        for (let t = 0; t < sIdx.count / 3; t++) {
          const p0 = new Vector3().fromBufferAttribute(sPos, sIdx.getX(t * 3))
          const p1 = new Vector3().fromBufferAttribute(sPos, sIdx.getX(t * 3 + 1))
          const p2 = new Vector3().fromBufferAttribute(sPos, sIdx.getX(t * 3 + 2))
          const minY = Math.min(p0.y, p1.y, p2.y), maxY = Math.max(p0.y, p1.y, p2.y)
          if (maxY < gMinY || minY > gMaxY) continue
          const minX = Math.min(p0.x, p1.x, p2.x), maxX = Math.max(p0.x, p1.x, p2.x)
          if (maxX < gMinX || minX > gMaxX) continue
          const minZ = Math.min(p0.z, p1.z, p2.z), maxZ = Math.max(p0.z, p1.z, p2.z)
          if (maxZ < gMinZ || minZ > gMaxZ) continue
          for (const g of gTris) {
            if (g.maxX < minX || g.minX > maxX || g.maxY < minY || g.minY > maxY || g.maxZ < minZ || g.minZ > maxZ) continue
            if (triTriIntersect(g.p0, g.p1, g.p2, p0, p1, p2)) seagrassVsSponge++
          }
        }
        expect(seagrassVsSponge).toBe(0)
        res.primaryGeometry.dispose()
        res.baseGeometry?.dispose()
        res.grassGeometry?.dispose()
      }
    }
  })

  it('guards NaN and out-of-range inputs in buildUnderwater, getUnderwaterSpongeTextures(NaN), and invalidates remeshForOptimize on morph/baseStyle change', () => {
    const base = presetSpec('underwater-kelp-tall')
    const cases: Array<Partial<NonNullable<typeof base.underwater>>> = [
      { count: 0 },
      { count: Number.NaN },
      { height: 0 },
      { height: Number.NaN },
      { morph: 'coral', branchLevels: 10 },
      { morph: 'sponge', count: 24, thickness: 0.02, tipRoundness: 1.0, branchLevels: 10 },
      { morph: 'sponge', count: Number.NaN, height: Number.NaN, spread: Number.NaN, thickness: Number.NaN, aoStrength: Number.NaN, pebbleCount: Number.NaN, basalGrass: Number.NaN },
    ]
    for (const patch of cases) {
      const res = buildUnderwater({
        ...base,
        underwater: { ...base.underwater!, ...patch },
      })
      const pos = res.primaryGeometry.getAttribute('position') as BufferAttribute
      const norm = res.primaryGeometry.getAttribute('normal') as BufferAttribute
      expect(pos.count).toBeGreaterThan(0)
      for (let i = 0; i < pos.count; i++) {
        expect(Number.isFinite(pos.getX(i) + pos.getY(i) + pos.getZ(i))).toBe(true)
        const nLen = Math.hypot(norm.getX(i), norm.getY(i), norm.getZ(i))
        expect(nLen).toBeGreaterThan(0.95)
        expect(nLen).toBeLessThan(1.05)
      }
      res.primaryGeometry.dispose()
      res.baseGeometry?.dispose()
      res.grassGeometry?.dispose()
    }

    // getUnderwaterSpongeTextures(NaN) falls back cleanly instead of producing black NaN bytes
    const spongeNaN = getUnderwaterSpongeTextures(Number.NaN, Number.NaN)
    const mapRaw = spongeNaN.map!.userData.rawRgba as { bytes: Uint8Array }
    const normRaw = spongeNaN.normalMap.userData.rawRgba as { bytes: Uint8Array }
    let maxRgb = 0
    for (let i = 0; i < mapRaw.bytes.length; i += 4) {
      maxRgb = Math.max(maxRgb, mapRaw.bytes[i], mapRaw.bytes[i + 1], mapRaw.bytes[i + 2])
      expect(normRaw.bytes[i + 2]).toBeGreaterThan(150)
    }
    expect(maxRgb).toBeGreaterThan(200)

    // remeshForOptimize returns false when morph or baseStyle changes so material/textures rebuild
    const kelpSpec = presetSpec('underwater-kelp-tall')
    const kelpAsset = buildTree(kelpSpec, legacyTextures)
    try {
      expect(kelpAsset.remeshForOptimize({
        ...kelpSpec,
        underwater: { ...kelpSpec.underwater!, morph: 'coral' },
      })).toBe(false)
      expect(kelpAsset.remeshForOptimize({
        ...kelpSpec,
        underwater: { ...kelpSpec.underwater!, baseStyle: 'sand-mound' },
      })).toBe(false)
      expect(kelpAsset.remeshForOptimize({
        ...kelpSpec,
        optimize: optimizeAt(0.5),
      })).toBe(true)
    } finally {
      kelpAsset.dispose()
    }
  })
})
