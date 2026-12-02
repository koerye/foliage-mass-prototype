import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { Box3, Group, InstancedMesh, Material, Mesh, MeshStandardMaterial, Texture, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { buildMeadowBirchStructure } from '../src/assembly/birch-structure'
import { buildAssemblyItem, buildAssemblyTreeAsset, type AssemblySharedTextures } from '../src/assembly/builder'
import {
  clearGlbHostMemoryCache, exportGlbHostBase64, importGlbHostBase64, registerMemoryGlbHost,
} from '../src/assembly/glb-host-store'
import { defaultGrassBrushOptions, MAX_GRASS_CLUSTERS, PaintedGrassLayer, syncGrassRvtUniforms } from '../src/assembly/grass-brush'
import { buildAssemblyGround, groundPathStrengthAt } from '../src/assembly/ground'
import { defaultTerrainBrushOptions } from '../src/assembly/terrain-brush'
import {
  buildBirchMeadowCase, buildVineManorFacadeCase, buildVineRockCase, buildVineTreeCase, buildVineWallCase,
  builtInAssemblyCases, curatedAssemblyAssets,
} from '../src/assembly/showcases'
import {
  blankAssemblyScene, createGlbHostItem, createRockC2Item, createRockItem, createWallHostItem,
  defaultGrassRvtSpec, defaultPolyCRockSpec, defaultWallHostSpec, detectImportedAssetJson,
  parseAssemblyReference, parseAssemblyScene, parseGrassRvt, parseWallHostSpec, type GrassPaintCluster, type PolyCRockSpec,
} from '../src/assembly/spec'
import { createAssemblySceneStore } from '../src/assembly/store'
import {
  clearSceneEditSession, createSceneEditSession, loadSceneEditSession, saveSceneEditProgress,
} from '../src/assembly/studio-bridge'
import { foliageRvt } from '../src/broadleaf/leaf-material'
import { exportGlb, inspectGlbExport, prepareGlbScene } from '../src/export-glb'
import { rockPresetSpec } from '../src/rock/spec'
import type { StorageLike } from '../src/studio/preset-store'
import { createTextureRegistry } from '../src/studio/texture-slots'
import { buildTree } from '../src/tree/assemble'
import { buildHostMeshIndexFromObject } from '../src/tree/vine-host'
import { buildTimberFacadeHost } from '../src/tree/vine-wall'
import { defaultLeafNormalEdit, parseTreeSpec, presetSpec, type TreeSpec } from '../src/tree/spec'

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

function memoryStorage(): StorageLike {
  const m = new Map<string, string>()
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v) } }
}

describe('Scene Assembly Studio — schema, showcases, ground, builder & store', () => {
  it('builds the user-saved reference diorama case 1 completely and round-trips through parseAssemblyScene', async () => {
    const shared = dummySharedTextures()
    expect(builtInAssemblyCases).toHaveLength(6)
    expect(builtInAssemblyCases.map(c => c.id)).toEqual([
      'birch-meadow',
      'underwater-reef',
      'vine-tree',
      'vine-rock',
      'vine-wall',
      'vine-manor-facade',
    ])

    const case1 = buildBirchMeadowCase()
    expect(case1.items).toHaveLength(12)
    expect(case1.items[0].barkStyle).toBe('birch')
    expect(case1.items[0].customTextures?.leaf?.name).toBeTruthy()
    expect(case1.grassPaint?.length).toBe(772)
    expect(case1.groundPaint?.startsWith('data:image/png;base64,')).toBe(true)
    expect(case1.rvt?.mode).toBe('root-blend')

    // Round-trip JSON serialization
    const parsed1 = parseAssemblyScene(JSON.parse(JSON.stringify(case1)))
    expect(parsed1.items).toHaveLength(case1.items.length)
    expect(parsed1.cameraPreset).toBe('illustration')
    expect(parsed1.items[0].crownStyle).toBeUndefined()
    expect(parsed1.items[0].treeForm).toBe('meadow-birch')
    expect(parseAssemblyScene({ ...case1, items: [{ ...case1.items[0], crownStyle: undefined }] }).items[0].crownStyle).toBeUndefined()
    expect(parsed1.ground.pathLayout).toBe('birch-curve')
    expect(parsed1.grassPaint?.length).toBe(772)
    expect(parsed1.groundPaint).toBe(case1.groundPaint)

    // Build ground slab & every item in Case 1 cleanly
    for (const sc of [case1]) {
      const ground = buildAssemblyGround(sc.ground)
      expect(ground.group.children.length).toBeGreaterThan(0)
      ground.dispose()
      for (const item of sc.items) {
        const inst = await buildAssemblyItem(item, shared)
        if (item.kind === 'tree' && (item.payload as TreeSpec).kind === 'broadleaf' && item.category !== 'deadwood') {
          const leaves = inst.content.getObjectByName('Leaf cards') as Mesh
          expect(leaves).toBeDefined()
          expect(inst.content.getObjectByName('Broadleaf sprays')).toBeUndefined()
          const normals = leaves.geometry.getAttribute('normal')
          expect(normals.count).toBeGreaterThan(100)
          const directions = new Set<number>()
          for (let i = 0; i < normals.count; i++) directions.add(Math.round(normals.getY(i) * 10))
          expect(directions.size).toBeGreaterThan(6)
        }
        expect(inst.triangles).toBeGreaterThan(0)
        expect(Number.isFinite(inst.localMinY)).toBe(true)
        inst.dispose()
      }
    }
    shared.registry.dispose()
  })

  it('supports curated asset catalog & auto-detects imported Tree/Rock/Assembly JSONs', () => {
    expect(curatedAssemblyAssets.length).toBeGreaterThanOrEqual(10)
    const treeRes = detectImportedAssetJson(presetSpec('broadleaf-sakura'))
    expect(treeRes.type).toBe('item')
    if (treeRes.type === 'item') expect(treeRes.item.kind).toBe('tree')

    const rockRes = detectImportedAssetJson(rockPresetSpec('boulder-chiseled'))
    expect(rockRes.type).toBe('item')
    if (rockRes.type === 'item') expect(rockRes.item.kind).toBe('rock')

    const sceneRes = detectImportedAssetJson(blankAssemblyScene('测试空场'))
    expect(sceneRes.type).toBe('assembly')
  })

  it('persists, overwrites, renames, and deletes saved assembly scenes in store', async () => {
    const storage = memoryStorage()
    const store = createAssemblySceneStore({ storage, apiUrl: null })
    await store.ready()

    const c1 = buildBirchMeadowCase()
    const saved = await store.saveNew({
      name: '我的白桦地块',
      itemCount: c1.items.length,
      triangles: 42000,
      thumbnail: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/',
      scene: c1,
    })
    expect(store.list()).toHaveLength(1)
    expect(saved.name).toBe('我的白桦地块')

    const renamed = await store.rename(saved.id, '林间白桦场景 V2')
    expect(renamed.name).toBe('林间白桦场景 V2')

    const reloaded = createAssemblySceneStore({ storage, apiUrl: null })
    await reloaded.ready()
    expect(reloaded.list()[0].name).toBe('林间白桦场景 V2')
    expect(reloaded.list()[0].scene.items).toHaveLength(c1.items.length)

    expect(await store.remove(saved.id)).toBe(true)
    expect(store.list()).toHaveLength(0)
  })

  it('validates & round-trips reference image specs and pre-wires built-in showcase references', () => {
    const c1 = buildBirchMeadowCase()
    expect(c1.reference?.src).toBe('./showcases/reference-birch-meadow.jpg')
    expect(c1.reference?.mode).toBe('off')

    const parsed = parseAssemblyReference({
      src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      name: 'Agent 注入图',
      mode: 'wipe',
      opacity: 0.72,
      split: 0.42,
      scale: 1.15,
      offsetX: 6,
      offsetY: -4,
    })
    expect(parsed).toBeDefined()
    expect(parsed!.mode).toBe('wipe')
    expect(parsed!.split).toBeCloseTo(0.42, 3)

    // Unsafe URLs must be rejected cleanly
    expect(parseAssemblyReference({ src: 'javascript:alert(1)', mode: 'wipe' })).toBeUndefined()
    expect(parseAssemblyReference({ src: '', mode: 'wipe' })).toBeUndefined()

    const sceneWithRef = parseAssemblyScene({ ...c1, reference: parsed })
    expect(sceneWithRef.reference?.name).toBe('Agent 注入图')
    expect(sceneWithRef.reference?.scale).toBeCloseTo(1.15, 3)
  })

  it('round-trips Tree Studio live-edit sessions through studio-bridge', () => {
    // Provide clean global localStorage shim in Node test env if absent
    const mem = new Map<string, string>()
    const prevLs = (globalThis as { localStorage?: Storage }).localStorage
    if (!prevLs) {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: {
          getItem: (k: string) => mem.get(k) ?? null,
          setItem: (k: string, v: string) => { mem.set(k, v) },
          removeItem: (k: string) => { mem.delete(k) },
          clear: () => mem.clear(),
          key: (i: number) => [...mem.keys()][i] ?? null,
          get length() { return mem.size },
        },
      })
    }
    try {
      const c1 = buildBirchMeadowCase()
      const hero = c1.items[0]
      const session = createSceneEditSession({
        itemId: hero.id,
        itemName: hero.name,
        sceneName: c1.name,
        treeSpec: hero.payload as TreeSpec,
        sceneDraft: c1,
        activeBuiltInCaseId: 'birch-meadow',
        selectedId: hero.id,
      })

      const loaded = loadSceneEditSession(session.sessionId)
      expect(loaded).toBeDefined()
      expect(loaded!.itemId).toBe(hero.id)
      expect(loaded!.sceneDraft.items).toHaveLength(c1.items.length)
      expect(loaded!.committed).toBe(false)

      const editedSpec = presetSpec('broadleaf-sakura', 9901)
      const committed = saveSceneEditProgress(session.sessionId, {
        treeSpec: editedSpec,
        itemName: hero.name,
        committed: true,
      })
      expect(committed?.committed).toBe(true)

      const reloaded = loadSceneEditSession(session.sessionId)
      expect(reloaded?.committed).toBe(true)
      expect(reloaded?.treeSpec.seed).toBe(9901)

      clearSceneEditSession(session.sessionId)
      expect(loadSceneEditSession(session.sessionId)).toBeUndefined()
    } finally {
      if (!prevLs) {
        delete (globalThis as { localStorage?: Storage }).localStorage
      }
    }
  })

  it('paints, erases, scatters UE-style instanced grass with path avoidance, JSON round-trip & GLB baking', () => {
    const c1 = buildBirchMeadowCase()
    const layer = new PaintedGrassLayer()
    const opts = defaultGrassBrushOptions()
    opts.species = ['broad', 'narrow', 'clover']
    opts.minSpacing = 0.24
    opts.avoidPath = true

    const clusters: GrassPaintCluster[] = []
    const addedPaint = layer.paintAt(clusters, -1.8, 1.4, opts, c1.ground, 1001)
    expect(addedPaint).toBeGreaterThan(4)

    // Verify Poisson minimum spacing & dirt-path avoidance on all painted tufts
    for (let i = 0; i < clusters.length; i++) {
      expect(groundPathStrengthAt(c1.ground, clusters[i].x, clusters[i].z)).toBeLessThanOrEqual(0.34)
      for (let j = i + 1; j < clusters.length; j++) {
        const d = Math.hypot(clusters[i].x - clusters[j].x, clusters[i].z - clusters[j].z)
        expect(d).toBeGreaterThanOrEqual(opts.minSpacing - 0.004)
      }
    }

    // One-click meadow scatter fill should spawn hundreds of tufts in <= 3 draw calls
    const addedFill = layer.fillMeadow(clusters, opts, c1.ground, 240, 7777)
    expect(addedFill).toBeGreaterThan(100)
    const st = layer.stats()
    expect(st.clusters).toBe(clusters.length)
    expect(st.drawCalls).toBeLessThanOrEqual(3)
    expect(st.drawCalls).toBeGreaterThanOrEqual(1)
    expect(st.triangles).toBeGreaterThan(2000)

    // Verify Scene JSON round-trip preserves grassPaint faithfully
    const parsedScene = parseAssemblyScene({ ...c1, grassPaint: clusters })
    expect(parsedScene.grassPaint).toHaveLength(clusters.length)

    // Verify GLB export bakes InstancedMesh grass into standard Mesh with exact triangle counts (merged & separate)
    const preview = inspectGlbExport(layer.group, { mode: 'merged', excludeDecorations: false })
    expect(preview.triangles).toBe(st.triangles)
    expect(preview.meshCount).toBe(1)

    const merged = prepareGlbScene(layer.group, { mode: 'merged', excludeDecorations: false })
    let mergedTris = 0
    merged.traverse(o => {
      if (o instanceof Mesh) {
        expect(o instanceof InstancedMesh).toBe(false)
        mergedTris += o.geometry.index ? o.geometry.index.count / 3 : 0
      }
    })
    expect(mergedTris).toBe(st.triangles)

    const separate = prepareGlbScene(layer.group, { mode: 'separate', excludeDecorations: false })
    let separateTris = 0
    separate.traverse(o => {
      if (o instanceof Mesh) {
        expect(o instanceof InstancedMesh).toBe(false)
        separateTris += o.geometry.index ? o.geometry.index.count / 3 : 0
      }
    })
    expect(separateTris).toBe(st.triangles)

    // Erase circle removes clusters cleanly
    const beforeErase = clusters.length
    const removed = layer.eraseAt(clusters, -1.8, 1.4, 1.5)
    expect(removed).toBeGreaterThan(0)
    expect(clusters.length).toBe(beforeErase - removed)
    expect(layer.stats().clusters).toBe(clusters.length)

    layer.dispose()
  })

  it('keeps 1:1 Tree Studio <-> Scene Studio asset parity (appearance recipe + identical geometry) & supports RVT ground fusion', async () => {
    const shared = dummySharedTextures()
    const c1 = buildBirchMeadowCase()
    const hero = c1.items.find(i => i.id === 'birch-hero-tree')!
    expect(hero.barkStyle).toBe('birch')
    expect(hero.crownStyle).toBeUndefined()
    expect(hero.treeForm).toBe('meadow-birch')
    expect((hero.payload as TreeSpec).leaves.cardType).toBe('cross')

    // Build via Scene Studio wrapper AND directly via shared Tree Studio helper -> MUST match 1:1!
    const sceneInst = await buildAssemblyItem(hero, shared)
    const studioAsset = buildAssemblyTreeAsset(
      hero.payload as TreeSpec,
      {
        barkStyle: hero.barkStyle,
        crownStyle: hero.crownStyle,
        treeForm: hero.treeForm,
        leafTexture: hero.leafTexture,
        category: hero.category,
      },
      shared.registry.textures,
      shared.barkTemplates,
    )
    expect(studioAsset.stats.triangles).toBe(sceneInst.triangles)
    sceneInst.dispose()
    studioAsset.dispose()
    shared.registry.dispose()

    // RVT spec parsing, JSON round-trip, ground sampling, and GPU uniform binding
    const rvt = parseGrassRvt({ mode: 'full-tint', strength: 0.85, fadeHeight: 0.32, normalBlend: 0.75, affectPlacedGrass: true })
    expect(rvt).toEqual({ mode: 'full-tint', strength: 0.85, fadeHeight: 0.32, normalBlend: 0.75, affectPlacedGrass: true })

    const parsedScene = parseAssemblyScene({ ...c1, rvt })
    expect(parsedScene.rvt).toEqual(rvt)

    const ground = buildAssemblyGround(c1.ground)
    const sample = ground.sampleRvtColor(0, 0)
    expect(Number.isFinite(sample.r) && Number.isFinite(sample.g) && Number.isFinite(sample.b)).toBe(true)

    syncGrassRvtUniforms(ground, rvt)
    expect(foliageRvt.uRvtMode.value).toBe(2) // full-tint
    expect(foliageRvt.uRvtStrength.value).toBeCloseTo(0.85, 3)
    expect(foliageRvt.uRvtFadeHeight.value).toBeCloseTo(0.32, 3)
    expect(foliageRvt.uRvtNormalBlend.value).toBeCloseTo(0.75, 3)

    syncGrassRvtUniforms(ground, defaultGrassRvtSpec({ mode: 'off' }))
    expect(foliageRvt.uRvtMode.value).toBe(0)
    ground.dispose()
  })

  it('keeps meadow-birch smoothly parametric, removes hidden ground turf by default, and supports live terrain material brush', () => {
    const shared = dummySharedTextures()
    const c1 = buildBirchMeadowCase()

    // 1. Bare diorama ground has ZERO hidden baked grass mesh unless builtInTurf is explicitly true
    const cleanGround = buildAssemblyGround(c1.ground)
    const meshNames: string[] = []
    cleanGround.group.traverse(o => { if (o instanceof Mesh) meshNames.push(o.name) })
    expect(meshNames).toEqual(['DioramaGroundSlab'])

    // 2. Terrain Material Paint Brush alters live surface & RVT color and erases/clears cleanly
    expect(cleanGround.terrainPaint).toBeDefined()
    const beforeCol = cleanGround.sampleRvtColor(0, 0).clone()
    const tOpts = defaultTerrainBrushOptions()
    tOpts.material = 'dirt'
    tOpts.radius = 1.6
    tOpts.strength = 1.0
    tOpts.hardness = 0.85
    for (let k = 0; k < 5; k++) cleanGround.terrainPaint!.paintAt(0, 0, tOpts, false)
    expect(cleanGround.terrainPaint!.hasPaint()).toBe(true)
    const afterDirt = cleanGround.sampleRvtColor(0, 0).clone()
    // Warm ochre dirt has significantly higher R relative to G than meadow green
    expect(afterDirt.r / Math.max(0.01, afterDirt.g)).toBeGreaterThan(beforeCol.r / Math.max(0.01, beforeCol.g) + 0.15)
    cleanGround.terrainPaint!.clear()
    expect(cleanGround.terrainPaint!.hasPaint()).toBe(false)
    const afterClear = cleanGround.sampleRvtColor(0, 0).clone()
    expect(afterClear.r).toBeCloseTo(beforeCol.r, 3)
    expect(afterClear.g).toBeCloseTo(beforeCol.g, 3)
    cleanGround.dispose()

    // 3. Meadow-birch + painted foliage responds smoothly to leaf density, LOD, and branch reach sliders!
    const hero = c1.items.find(i => i.id === 'birch-hero-tree')!
    const baseSpec = JSON.parse(JSON.stringify(hero.payload)) as TreeSpec
    const denseSpec = JSON.parse(JSON.stringify(hero.payload)) as TreeSpec
    denseSpec.leaves.twigFrequency = Math.max(5.4, baseSpec.leaves.twigFrequency * 1.6)
    denseSpec.leaves.leavesPerTwig = Math.max(6, Math.round(baseSpec.leaves.leavesPerTwig * 1.5))
    denseSpec.leaves.clumpFill = Math.max(baseSpec.leaves.clumpFill, baseSpec.leaves.clumpFill * 1.4)
    const lodSpec = JSON.parse(JSON.stringify(hero.payload)) as TreeSpec
    lodSpec.optimize.cardReduction = 0.65

    const app = { barkStyle: hero.barkStyle, crownStyle: hero.crownStyle, treeForm: hero.treeForm, leafTexture: hero.leafTexture, category: hero.category }
    const baseAsset = buildAssemblyTreeAsset(baseSpec, app, shared.registry.textures, shared.barkTemplates)
    const denseAsset = buildAssemblyTreeAsset(denseSpec, app, shared.registry.textures, shared.barkTemplates)
    const lodAsset = buildAssemblyTreeAsset(lodSpec, app, shared.registry.textures, shared.barkTemplates)

    expect(denseAsset.stats.triangles).toBeGreaterThan(baseAsset.stats.triangles)
    expect(lodAsset.stats.triangles).toBeLessThan(baseAsset.stats.triangles)
    baseAsset.dispose()
    denseAsset.dispose()
    lodAsset.dispose()
    shared.registry.dispose()
  })

  it('responds to all trunk/branch/crown params on meadow-birch, wires wind onto painted foliage, and supports 3x+ grass density', () => {
    const shared = dummySharedTextures()
    const c1 = buildBirchMeadowCase()
    const hero = c1.items.find(i => i.id === 'birch-hero-tree')!
    const cloneSpec = () => JSON.parse(JSON.stringify(hero.payload)) as TreeSpec
    const app = { barkStyle: hero.barkStyle, crownStyle: hero.crownStyle, treeForm: hero.treeForm, leafTexture: hero.leafTexture, category: hero.category }

    // 1. Trunk, branch count, child count, deadwood, lean, and crown padFlatten ALL drive meadow-birch structure
    const baseStruct = buildMeadowBirchStructure(cloneSpec())
    const manyBranchesSpec = cloneSpec()
    manyBranchesSpec.branches.count = 12
    manyBranchesSpec.branches.childCount = 5
    manyBranchesSpec.branches.deadCount = 4
    const manyStruct = buildMeadowBirchStructure(manyBranchesSpec)
    expect(manyStruct.skeleton.branches.length).toBeGreaterThan(baseStruct.skeleton.branches.length + 10)
    expect(manyStruct.clumps.length).toBeGreaterThan(baseStruct.clumps.length)

    const fewBranchesSpec = cloneSpec()
    fewBranchesSpec.branches.count = 2
    fewBranchesSpec.branches.childCount = 0
    fewBranchesSpec.branches.deadCount = 0
    const fewStruct = buildMeadowBirchStructure(fewBranchesSpec)
    expect(fewStruct.skeleton.branches.length).toBeLessThan(baseStruct.skeleton.branches.length)

    const tallLeanSpec = cloneSpec()
    tallLeanSpec.trunk.height = 10.5
    tallLeanSpec.trunk.lean = 0.28
    tallLeanSpec.crown.padFlatten = 0.65
    const baseAsset = buildAssemblyTreeAsset(cloneSpec(), app, shared.registry.textures, shared.barkTemplates)
    const tallAsset = buildAssemblyTreeAsset(tallLeanSpec, app, shared.registry.textures, shared.barkTemplates)
    const baseBox = new Box3().setFromObject(baseAsset.group)
    const tallBox = new Box3().setFromObject(tallAsset.group)
    const baseSize = baseBox.getSize(new Vector3())
    const tallSize = tallBox.getSize(new Vector3())
    expect(tallSize.y).toBeGreaterThan(baseSize.y + 1.8)

    // 2. Pure game-ready Alpha-Tested Leaf Cards ONLY (zero 3D-modeled blades!)
    //    - Uses unified makeLeafMaterial ('stylized-foliage-v8') with rvtChannel=0
    //    - Game-ready triangle budget (< 25,000 tris for hero birch tree)
    //    - Lower-right Y-fork bough MUST have lush leaf cards (NEVER bare!)
    let foliageMesh: Mesh | undefined
    baseAsset.group.traverse(o => {
      if (o instanceof Mesh && o.userData?.role === 'foliage') foliageMesh = o
    })
    expect(foliageMesh).toBeDefined()
    expect(foliageMesh!.name).toBe('Leaf cards')
    const fMat = foliageMesh!.material as MeshStandardMaterial
    expect(fMat.customProgramCacheKey?.()).toBe('stylized-foliage-v8')
    expect(fMat.map).toBeDefined()
    expect(baseAsset.stats.triangles).toBeLessThan(25000)
    const leafUniforms = fMat.userData?.leafUniforms as Record<string, { value: number }> | undefined
    expect(leafUniforms).toBeDefined()
    expect(leafUniforms!.uRvtChannel.value).toBe(0)

    // Verify lower-right Y-fork branch cluster (x > 0.6, y in [3.0, 4.7]) actually carries abundant leaf vertices!
    const leafPos = foliageMesh!.geometry.getAttribute('position')
    let lowerRightVerts = 0
    for (let i = 0; i < leafPos.count; i++) {
      if (leafPos.getX(i) > 0.65 && leafPos.getY(i) >= 3.0 && leafPos.getY(i) <= 4.8) lowerRightVerts++
    }
    expect(lowerRightVerts).toBeGreaterThan(300)

    // 2b. Unified 6-stage architecture guarantees:
    //   - Single Source of Truth: `buildTree(spec)` === `buildAssemblyTreeAsset(spec)`
    //   - Legacy `cardType: 'blades'` JSON migrates cleanly to `'cross'`
    //   - Custom Normal Transfer (directional / upLift / 3D brushes) + leaf morphology + cardType switching all work!
    //   - Live shading uniforms (`applyLiveParam`) & fast wood-only rebuild (`rebuildWoodOnly`) preserve birch bark!
    const directAsset = buildTree(cloneSpec(), shared.registry.textures)
    expect(directAsset.stats.triangles).toBe(baseAsset.stats.triangles)
    directAsset.dispose()

    const roundTripped = parseTreeSpec(JSON.parse(JSON.stringify(cloneSpec())))
    expect(roundTripped.trunk.barkStyle).toBe('birch')
    expect(roundTripped.trunk.treeForm).toBe('meadow-birch')
    expect(roundTripped.leaves.cardType).toBe('cross')

    const legacyBladesJson = JSON.parse(JSON.stringify(cloneSpec()))
    legacyBladesJson.leaves.cardType = 'blades'
    expect(parseTreeSpec(legacyBladesJson).leaves.cardType).toBe('cross')

    // Custom Normal Transfer + 3D Normal Brush actually rewrite blade vertex normals!
    const normSpec = cloneSpec()
    normSpec.normalEdit = {
      ...defaultLeafNormalEdit(),
      mode: 'directional',
      strength: 1.0,
      azimuth: 0,
      elevation: 88,
      brushes: [{ id: 1, kind: 'up', center: [0, 5, 0], radius: 3, strength: 1, direction: [0, 1, 0] }],
    }
    const normAsset = buildTree(normSpec, shared.registry.textures)
    let baseAvgNy = 0, normAvgNy = 0
    const avgNy = (root: import('three').Object3D) => {
      let sum = 0, cnt = 0
      root.traverse(o => {
        if (o instanceof Mesh && o.userData?.role === 'foliage') {
          const n = o.geometry.getAttribute('normal')
          for (let i = 0; i < n.count; i++) { sum += n.getY(i); cnt++ }
        }
      })
      return sum / Math.max(1, cnt)
    }
    baseAvgNy = avgNy(baseAsset.group)
    normAvgNy = avgNy(normAsset.group)
    expect(normAvgNy).toBeGreaterThan(baseAvgNy + 0.35)
    normAsset.dispose()

    // Leaf morphology, distribution & cardType switching all change geometry cleanly
    const morphSpec = cloneSpec()
    morphSpec.leaves.leafAspect = 2.4
    morphSpec.leaves.twigGravity = -0.8
    morphSpec.leaves.pruneOuter = 0.72
    morphSpec.leaves.limbLeafFrequency = 8.0
    const morphAsset = buildTree(morphSpec, shared.registry.textures)
    expect(morphAsset.stats.triangles).not.toBe(baseAsset.stats.triangles)
    morphAsset.dispose()

    const fanSpec = cloneSpec()
    fanSpec.leaves.cardType = 'fan'
    const fanAsset = buildTree(fanSpec, shared.registry.textures)
    expect(fanAsset.stats.triangles).not.toBe(baseAsset.stats.triangles)
    fanAsset.dispose()

    // Live shading uniform update works in 0ms on blades, AND rebuildWoodOnly preserves birch bark!
    const liveSpec = cloneSpec()
    liveSpec.shading.translucency = 0.92
    expect(baseAsset.applyLiveParam('shading.translucency', liveSpec)).toBe(true)
    expect(leafUniforms!.uLeafSSS.value).toBeCloseTo(0.92, 3)

    const barkSpec = cloneSpec()
    barkSpec.trunk.barkMoss = 0.9
    barkSpec.trunk.flare = 1.15
    expect(baseAsset.applyLiveParam('trunk.barkMoss', barkSpec)).toBe(false)
    expect(baseAsset.rebuildWoodOnly(barkSpec, shared.registry.textures)).toBe(true)
    let woodBarkStyle = ''
    baseAsset.group.traverse(o => {
      if (o instanceof Mesh && o.userData?.role === 'wood') {
        woodBarkStyle = (o.material as Material).userData?.barkStyle ?? ''
      }
    })
    expect(woodBarkStyle).toBe('birch')

    // 2c. Universal painterly color-mass (`shading.colorMass`) works on ANY tree & shrub (NOT locked to meadow-birch!)
    //     and works with ANY leafStyle (e.g. 'painted', 'cloud', 'sakura')!
    const roundBase = presetSpec('broadleaf-round')
    const roundPainted = presetSpec('broadleaf-round')
    roundPainted.shading.leafStyle = 'painted'
    roundPainted.shading.colorMass = 0.90
    const rBaseAsset = buildTree(roundBase, shared.registry.textures)
    const rPaintAsset = buildTree(roundPainted, shared.registry.textures)
    const getPaintedUniform = (root: import('three').Object3D) => {
      let val = -1
      root.traverse(o => {
        if (o instanceof Mesh && o.userData?.role === 'foliage') {
          const u = (o.material as MeshStandardMaterial).userData?.leafUniforms as Record<string, { value: number }> | undefined
          if (u && 'uPaintedLight' in u) val = u.uPaintedLight.value
        }
      })
      return val
    }
    expect(getPaintedUniform(rBaseAsset.group)).toBe(0)
    expect(getPaintedUniform(rPaintAsset.group)).toBeCloseTo(0.90 * 0.86, 2)
    expect(rPaintAsset.stats.triangles).toBeGreaterThan(2000)
    expect(rPaintAsset.stats.triangles).toBeLessThan(30000)
    // Also works on non-painted leafStyle (e.g. 'sakura') when user turns up colorMass!
    const sakuraMass = presetSpec('broadleaf-sakura')
    sakuraMass.shading.colorMass = 0.75
    const sMassAsset = buildTree(sakuraMass, shared.registry.textures)
    expect(getPaintedUniform(sMassAsset.group)).toBeCloseTo(0.75 * 0.86, 2)
    expect(parseTreeSpec(JSON.parse(JSON.stringify(sakuraMass))).shading.colorMass).toBeCloseTo(0.75, 3)
    rBaseAsset.dispose()
    rPaintAsset.dispose()
    sMassAsset.dispose()

    baseAsset.dispose()
    tallAsset.dispose()
    shared.registry.dispose()

    // 3. 3x+ Grass Brush density ceiling (MAX_GRASS_CLUSTERS >= 30000, high-density single stamp & lush meadow fill)
    expect(MAX_GRASS_CLUSTERS).toBeGreaterThanOrEqual(30000)
    const layer = new PaintedGrassLayer()
    const clusters: GrassPaintCluster[] = []
    const hiOpts = defaultGrassBrushOptions()
    hiOpts.radius = 2.0
    hiOpts.density = 120
    hiOpts.minSpacing = 0.06
    const addedOneStroke = layer.paintAt(clusters, -1.6, 1.4, hiOpts, c1.ground, 2026)
    expect(addedOneStroke).toBeGreaterThan(80)

    const addedFill = layer.fillMeadow(clusters, hiOpts, c1.ground, 2400, 9090)
    expect(addedFill).toBeGreaterThan(1500)
    expect(layer.stats().drawCalls).toBeLessThanOrEqual(5)
    layer.dispose()
  })

  it('supports mixed Route C2 rocks (sandstone-ledge-c2 + block-bluff-c2) alongside legacy rocks with lossless save/reload and merged GLB export', async () => {
    const shared = dummySharedTextures()
    const scene = blankAssemblyScene('路线C2混合资产验收')

    const c2Sand = createRockC2Item(
      {
        ...defaultPolyCRockSpec('sandstone-ledge-c2'),
        seed: 6123,
        mode: 'shallow-detail',
        shoulderDepth: 1.18,
        bevelScale: 0.85,
        notchDepth: 1.12,
        strataStrength: 1.15,
        baseColor: '#caa57c',
      },
      {
        id: 'rock-c2-sand',
        position: [-1.8, 0, 0.4],
        rotation: [0, 28, 0],
        scale: [1.25, 0.86, 1.12],
      },
    )
    const c2Bluff = createRockC2Item(
      {
        ...defaultPolyCRockSpec('block-bluff-c2'),
        seed: 8421,
        mode: 'shallow-detail',
        shoulderDepth: 0.86,
        bevelScale: 1.2,
        notchDepth: 1.08,
        strataStrength: 0.95,
        baseColor: '#c29d76',
      },
      {
        id: 'rock-c2-bluff',
        position: [0.35, 0, -0.55],
        rotation: [0, -34, 0],
        scale: [1.35, 0.82, 1.15],
      },
    )
    const legacyRock = createRockItem(
      { ...rockPresetSpec('handpainted-block-bluff'), seed: 4411 },
      {
        id: 'rock-legacy',
        name: '旧预设手绘方岩',
        position: [2.25, 0, 0.55],
        rotation: [0, 42, 0],
        scale: [0.88, 1.14, 0.92],
      },
    )
    scene.items = [c2Sand, c2Bluff, legacyRock]

    // 1. Standalone C2 rock JSON auto-detection
    const detectedC2 = detectImportedAssetJson(c2Bluff.payload)
    expect(detectedC2.type).toBe('item')
    if (detectedC2.type === 'item') {
      expect(detectedC2.item.kind).toBe('rock-c2')
      expect((detectedC2.item.payload as PolyCRockSpec).preset).toBe('block-bluff-c2')
      expect((detectedC2.item.payload as PolyCRockSpec).seed).toBe(8421)
    }

    // 2. Lossless JSON & store save/reload round-trip
    const storage = memoryStorage()
    const store1 = createAssemblySceneStore({ storage, apiUrl: null })
    await store1.ready()
    const saved = await store1.saveNew({
      name: scene.name,
      itemCount: scene.items.length,
      triangles: 3000,
      thumbnail: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/',
      scene,
    })

    const store2 = createAssemblySceneStore({ storage, apiUrl: null })
    await store2.ready()
    const reloaded = parseAssemblyScene(JSON.parse(JSON.stringify(store2.get(saved.id)!.scene)))
    expect(reloaded.items).toHaveLength(3)
    expect(reloaded.items.map(i => i.kind)).toEqual(['rock-c2', 'rock-c2', 'rock'])
    expect(reloaded.items[0].payload).toEqual(c2Sand.payload)
    expect(reloaded.items[1].payload).toEqual(c2Bluff.payload)
    expect(reloaded.items[2].payload).toEqual(legacyRock.payload)
    expect(reloaded.items[0].scale).toEqual([1.25, 0.86, 1.12])
    expect(reloaded.items[1].rotation).toEqual([0, -34, 0])
    expect(reloaded.items[2].scale).toEqual([0.88, 1.14, 0.92])

    // 3. Build mixed scene (ground + 2x C2 PBR rocks + 1x legacy vertex-colored rock)
    const root = new Group()
    root.name = 'MixedExportRoot'
    const ground = buildAssemblyGround(reloaded.ground)
    root.add(ground.group)

    const builtItems = []
    for (const item of reloaded.items) {
      const inst = await buildAssemblyItem(item, shared)
      expect(inst.triangles).toBeGreaterThan(0)
      root.add(inst.wrapper)
      builtItems.push(inst)
    }
    const groundTris = inspectGlbExport(ground.group, { mode: 'merged', excludeDecorations: false }).triangles
    const expectedRockTris = builtItems.reduce((s, x) => s + x.triangles, 0)
    expect(builtItems[0].triangles).toBeGreaterThanOrEqual(200)
    expect(builtItems[1].triangles).toBeGreaterThanOrEqual(200)
    expect(builtItems[2].triangles).toBeGreaterThan(500)

    // 4. Merged GLB preparation: both excludeDecorations=false and true MUST retain all 3 hero rocks!
    for (const excludeDecorations of [false, true] as const) {
      const mergedRoot = prepareGlbScene(root, { mode: 'merged', excludeDecorations })
      let mergedMesh: Mesh | undefined
      mergedRoot.traverse(o => {
        if (o instanceof Mesh) mergedMesh = o
      })
      expect(mergedMesh).toBeDefined()
      const mats = Array.isArray(mergedMesh!.material) ? mergedMesh!.material : [mergedMesh!.material]
      const matNames = mats.map(m => m.name)
      expect(matNames).toContain('Mat_RockC2_SandstoneLedge_PBR')
      expect(matNames).toContain('Mat_RockC2_BlockBluff_PBR')
      expect(matNames).toContain('Mat_Stylized_Rock')

      // Check triangle total includes all 3 rocks (and ground when excludeDecorations=false)
      const mergedTris = mergedMesh!.geometry.index ? mergedMesh!.geometry.index.count / 3 : 0
      if (!excludeDecorations) {
        expect(mergedTris).toBe(groundTris + expectedRockTris)
      } else {
        expect(mergedTris).toBeGreaterThanOrEqual(expectedRockTris)
      }

      // Check C2 materials preserve BaseColor/Normal/AO texture slots & channel=0
      for (const name of ['Mat_RockC2_SandstoneLedge_PBR', 'Mat_RockC2_BlockBluff_PBR']) {
        const m = mats.find(x => x.name === name) as MeshStandardMaterial
        expect(m.map).toBeTruthy()
        expect(m.normalMap).toBeTruthy()
        expect(m.aoMap).toBeTruthy()
        expect(m.aoMap!.channel).toBe(0)
        expect(m.aoMapIntensity).toBeCloseTo(0.85, 3)
      }

      // Check EVERY vertex in merged mesh has finite orthonormal TANGENT (mixed tangent/non-tangent + non-uniform scale!)
      const nAttr = mergedMesh!.geometry.getAttribute('normal')
      const tAttr = mergedMesh!.geometry.getAttribute('tangent')
      const cAttr = mergedMesh!.geometry.getAttribute('color')
      expect(tAttr).toBeDefined()
      expect(cAttr).toBeDefined()
      for (let i = 0; i < nAttr.count; i++) {
        const nx = nAttr.getX(i), ny = nAttr.getY(i), nz = nAttr.getZ(i)
        const tx = tAttr.getX(i), ty = tAttr.getY(i), tz = tAttr.getZ(i), tw = tAttr.getW(i)
        expect(Math.hypot(tx, ty, tz)).toBeCloseTo(1, 3)
        expect(Math.abs(nx * tx + ny * ty + nz * tz)).toBeLessThan(1e-3)
        expect(Math.abs(tw)).toBe(1)
      }

      // Verify C2 groups have neutral white COLOR_0=(1,1,1) while legacy rock group has non-white painted colors
      const idx = mergedMesh!.geometry.index!
      for (const grp of mergedMesh!.geometry.groups) {
        const mName = mats[grp.materialIndex ?? 0]?.name
        if (mName?.startsWith('Mat_RockC2_')) {
          for (let k = grp.start; k < grp.start + grp.count; k++) {
            const vi = idx.getX(k)
            expect(cAttr.getX(vi)).toBeCloseTo(1, 3)
            expect(cAttr.getY(vi)).toBeCloseTo(1, 3)
            expect(cAttr.getZ(vi)).toBeCloseTo(1, 3)
          }
        } else if (mName === 'Mat_Stylized_Rock') {
          let nonWhite = 0
          for (let k = grp.start; k < grp.start + grp.count; k++) {
            const vi = idx.getX(k)
            if (cAttr.getX(vi) < 0.99 || cAttr.getY(vi) < 0.99 || cAttr.getZ(vi) < 0.99) nonWhite++
          }
          expect(nonWhite).toBeGreaterThan(100)
        }
      }
    }

    for (const inst of builtItems) inst.dispose()
    ground.dispose()
    shared.registry.dispose()
  })

  it('round-trips glb-host, wall-host & hostItemId and strips glbBase64 from localStorage', async () => {
    clearGlbHostMemoryCache()
    const cubeBytes = new Uint8Array(
      fs.readFileSync(path.resolve(process.cwd(), 'scripts/e2e/fixtures/valid-cube-embedded.gltf')),
    )
    const cubeBuf = cubeBytes.buffer.slice(cubeBytes.byteOffset, cubeBytes.byteOffset + cubeBytes.byteLength) as ArrayBuffer
    const assetId = 'host-test-cube'
    registerMemoryGlbHost(assetId, 'valid-cube-embedded.gltf', cubeBuf)
    const glbB64 = await exportGlbHostBase64(assetId)
    expect(glbB64).toBeTruthy()

    const scene = blankAssemblyScene('GLB 宿主与藤蔓附着测试')
    const wall = createWallHostItem(defaultWallHostSpec(), { name: '石墙宿主' })
    const glbItem = createGlbHostItem({
      version: 1,
      name: 'Cube Host',
      assetKey: assetId,
      filename: 'valid-cube-embedded.gltf',
      byteLength: cubeBuf.byteLength,
      normalizeHeight: 2.2,
      glbBase64: glbB64,
    })
    const vineSpec = presetSpec('vine-lush-ivy', 4102)
    const vineItem = {
      id: 'item_vine_attached',
      kind: 'tree' as const,
      category: 'vine' as const,
      name: '攀附藤蔓',
      visible: true,
      locked: false,
      position: [0, 0, 0] as [number, number, number],
      rotation: [0, 0, 0] as [number, number, number],
      scale: [1, 1, 1] as [number, number, number],
      payload: vineSpec,
      hostItemId: glbItem.id,
    }
    const danglingVine = {
      ...vineItem,
      id: 'item_vine_dangling',
      hostItemId: 'missing-host-id',
    }
    const selfHostVine = {
      ...vineItem,
      id: 'item_vine_self',
      hostItemId: 'item_vine_self',
    }
    scene.items.push(wall, glbItem, vineItem, danglingVine, selfHostVine)

    const parsed = parseAssemblyScene(JSON.parse(JSON.stringify(scene)))
    expect(parsed.items.find(i => i.id === wall.id)?.kind).toBe('wall-host')
    expect(parsed.items.find(i => i.id === glbItem.id)?.kind).toBe('glb-host')
    expect(parsed.items.find(i => i.id === vineItem.id)?.hostItemId).toBe(glbItem.id)
    expect(parsed.items.find(i => i.id === 'item_vine_dangling')?.hostItemId).toBeUndefined()
    expect(parsed.items.find(i => i.id === 'item_vine_self')?.hostItemId).toBeUndefined()

    // Ensure localStorage persistence strips heavy glbBase64 while retaining assetKey
    const storageMap = new Map<string, string>()
    const storage: StorageLike = {
      getItem: k => storageMap.get(k) ?? null,
      setItem: (k, v) => { storageMap.set(k, v) },
    }
    const store = createAssemblySceneStore({ storage, apiUrl: null })
    await store.ready()
    await store.saveNew({
      name: '带大宿主场景',
      itemCount: parsed.items.length,
      triangles: 100,
      thumbnail: 'data:image/png;base64,iVBORw0KGgo=',
      scene: parsed,
    })
    const rawStored = storageMap.get('vegetation-studio:assembly-scenes:v1') ?? ''
    expect(rawStored).toContain(assetId)
    expect(rawStored).not.toContain('glbBase64')

    // Base64 hydration works for importGlbHostBase64
    clearGlbHostMemoryCache()
    const clearedB64 = await exportGlbHostBase64(assetId)
    expect(clearedB64).toBeUndefined()
    await importGlbHostBase64(assetId, 'valid-cube-embedded.gltf', btoa(String.fromCharCode(...cubeBytes)))
    const hydratedB64 = await exportGlbHostBase64(assetId)
    expect(hydratedB64).toBe(glbB64)
    clearGlbHostMemoryCache()
  })

  it('builds & exports all 4 vine showcases (vine-tree, vine-rock, vine-wall, vine-manor-facade) and preserves GLB host materials + exportIgnore hierarchy', async () => {
    const shared = dummySharedTextures()
    const png1x1 = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
      0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0xf0,
      0x1f, 0x00, 0x05, 0x00, 0x01, 0xff, 0x89, 0x99, 0x3d, 0x1d, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45,
      0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ])
    const g = globalThis as Record<string, unknown>
    const prevSelf = g.self
    const prevCreateImageBitmap = g.createImageBitmap
    const prevFileReader = g.FileReader
    const prevOffscreen = g.OffscreenCanvas
    const prevImageData = g.ImageData
    if (!prevSelf) g.self = globalThis
    if (!prevCreateImageBitmap) {
      g.createImageBitmap = async (blob: Blob) => {
        const ab = blob && typeof blob.arrayBuffer === 'function' ? await blob.arrayBuffer() : new ArrayBuffer(0)
        return { width: 1, height: 1, byteLength: ab.byteLength, close() {} }
      }
    }
    if (!prevFileReader) {
      g.FileReader = class {
        result: ArrayBuffer | string | null = null
        onloadend: (() => void) | null = null
        readAsArrayBuffer(blob: Blob) {
          blob.arrayBuffer().then(ab => { this.result = ab; this.onloadend?.() })
        }
        readAsDataURL(blob: Blob) {
          blob.arrayBuffer().then(ab => {
            const bytes = new Uint8Array(ab)
            let s = ''
            for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
            this.result = `data:${blob.type || 'application/octet-stream'};base64,${btoa(s)}`
            this.onloadend?.()
          })
        }
      }
    }
    if (!prevImageData) {
      g.ImageData = class {
        constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
      }
    }
    if (!prevOffscreen) {
      g.OffscreenCanvas = class {
        constructor(public width: number, public height: number) {}
        getContext() {
          return {
            translate() {}, scale() {}, putImageData() {}, drawImage() {},
            getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
          }
        }
        async convertToBlob() { return new Blob([png1x1], { type: 'image/png' }) }
      }
    }

    try {
      // 1. Verify exportIgnore ancestor walking + Mat_* / isGlbHost preservation under excludeDecorations
      const testRoot = new Group()
      const ignoredParent = new Group()
      ignoredParent.userData = { exportIgnore: true }
      const helperChild = new Mesh()
      helperChild.name = 'HelperChild'
      ignoredParent.add(helperChild)
      const hostGroup = new Group()
      hostGroup.userData = { isGlbHost: true, assemblyKind: 'glb-host', isHeroProp: true }
      const hostMat = new MeshStandardMaterial({ name: 'Mat_Cube_Embedded', color: 0xcc6633 })
      const hostMesh = new Mesh(undefined, hostMat)
      hostMesh.userData = { isGlbHost: true }
      hostGroup.add(hostMesh)
      testRoot.add(ignoredParent, hostGroup)

      const prepared = prepareGlbScene(testRoot, { mode: 'separate', excludeDecorations: true })
      const names: string[] = []
      const mats: string[] = []
      prepared.traverse(o => {
        if (o instanceof Mesh) {
          names.push(o.name)
          const ms = Array.isArray(o.material) ? o.material : [o.material]
          for (const m of ms) if (m?.name) mats.push(m.name)
        }
      })
      expect(names).not.toContain('HelperChild')
      expect(mats).toContain('Mat_Cube_Embedded')

      // 2. Build all 4 vine showcases in host-first order, export GLB, and reload via GLTFLoader
      const showcaseBuilders = [
        { id: 'vine-tree', scene: buildVineTreeCase(), expectMats: ['Mat_Tree_Bark'] },
        { id: 'vine-rock', scene: buildVineRockCase(), expectMats: ['Mat_RockC2'] },
        { id: 'vine-wall', scene: buildVineWallCase(), expectMats: ['Mat_Wall_Stone'] },
        {
          id: 'vine-manor-facade',
          scene: buildVineManorFacadeCase(),
          expectMats: ['Mat_Facade_Plaster', 'Mat_Facade_Timber', 'Mat_Facade_Roof', 'Mat_Facade_Window'],
        },
      ]

      for (const entry of showcaseBuilders) {
        const exportRoot = new Group()
        const builtMap = new Map<string, Awaited<ReturnType<typeof buildAssemblyItem>>>()
        const ordered = [
          ...entry.scene.items.filter(i => !i.hostItemId),
          ...entry.scene.items.filter(i => !!i.hostItemId),
        ]
        for (const item of ordered) {
          const hostInst = item.hostItemId ? builtMap.get(item.hostItemId) : undefined
          if (hostInst) hostInst.wrapper.updateMatrixWorld(true)
          const inst = await buildAssemblyItem(
            item,
            shared,
            hostInst
              ? {
                  hostObject: hostInst.content,
                  hostIndex: buildHostMeshIndexFromObject(hostInst.content),
                  hostTargetMatrix: hostInst.content.matrixWorld.clone(),
                }
              : undefined,
          )
          builtMap.set(item.id, inst)
          exportRoot.add(inst.wrapper)
        }

        const glbInfo = inspectGlbExport(exportRoot, { mode: 'merged', excludeDecorations: true })
        expect(glbInfo.materials).toContain('Mat_Vine_Stem')
        expect(glbInfo.materials).toContain('Mat_Vine_Leaves')
        for (const prefix of entry.expectMats) {
          expect(glbInfo.materials.some(m => m.startsWith(prefix))).toBe(true)
        }

        const blob = await exportGlb(exportRoot, { mode: 'merged', excludeDecorations: true })
        const reloaded = await new GLTFLoader().parseAsync(await blob.arrayBuffer(), '')
        let totalTris = 0
        reloaded.scene.traverse(o => {
          if (o instanceof Mesh) {
            totalTris += o.geometry.index ? o.geometry.index.count / 3 : o.geometry.getAttribute('position').count / 3
          }
        })
        expect(totalTris).toBeGreaterThan(200)

        for (const inst of builtMap.values()) inst.dispose()
      }
    } finally {
      if (!prevSelf) delete g.self
      if (!prevCreateImageBitmap) delete g.createImageBitmap
      if (!prevFileReader) delete g.FileReader
      if (!prevImageData) delete g.ImageData
      if (!prevOffscreen) delete g.OffscreenCanvas
      shared.registry.dispose()
    }
  }, 25000)

  it('builds grounded half-timbered facade host with recessed Gothic window & preserves WallHostStyle round-trip', () => {
    // WallHostStyle backward compatibility: default masonry omits `style`, timber-facade preserves it
    const masonryDefault = defaultWallHostSpec()
    expect(masonryDefault.style).toBeUndefined()
    expect(parseWallHostSpec(masonryDefault)).toEqual(masonryDefault)
    expect(parseWallHostSpec({ ...masonryDefault, style: 'masonry' }).style).toBeUndefined()

    const timberParsed = parseWallHostSpec({ style: 'timber-facade' })
    expect(timberParsed.style).toBe('timber-facade')
    expect(timberParsed.width).toBeCloseTo(3.8, 3)
    expect(timberParsed.height).toBeCloseTo(3.9, 3)
    expect(timberParsed.thickness).toBeCloseTo(0.50, 3)

    // Timber facade geometry & recessed Gothic window depth discontinuity check
    const facade = buildTimberFacadeHost()
    expect(facade.bounds.min.y).toBeCloseTo(0, 4)
    const center = facade.bounds.getCenter(new Vector3())
    expect(center.x).toBeCloseTo(0, 3)
    expect(center.z).toBeCloseTo(0, 3)
    expect(facade.triangleCount).toBeGreaterThan(1000)

    const meshNames: string[] = []
    facade.group.traverse(o => {
      if (o instanceof Mesh) {
        meshNames.push(o.name)
        expect(o.userData.isWallHost).toBe(true)
        expect(o.userData.role).toBe('wall-host')
        expect(o.userData.kind).toBe('wall-host')
        expect(o.name).not.toMatch(/stone|rock|pebble|ground|VineWall/i)
      }
    })
    expect(meshNames.sort()).toEqual([
      'VineFacadePlaster',
      'VineFacadeRoof',
      'VineFacadeTimber',
      'VineFacadeWindow',
    ])

    // Verify inward raycast detects recessed Gothic window pane (>= 0.055m behind plaster plane)
    const index = buildHostMeshIndexFromObject(facade.group)
    const plasterHit = index.raycast(new Vector3(-1.15, 1.50, 1.2), new Vector3(0, 0, -1))
    const windowHit = index.raycast(new Vector3(0.08, 1.50, 1.2), new Vector3(0, 0, -1))
    expect(plasterHit).toBeDefined()
    expect(windowHit).toBeDefined()
    expect(plasterHit!.point.z - windowHit!.point.z).toBeGreaterThan(0.08)

    facade.dispose()
  })

  it('rejects and rolls back in-memory scene state on QuotaExceededError in mode=local when IndexedDB is unavailable', async () => {
    const quotaStorage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError')
      },
    }
    const store = createAssemblySceneStore({ storage: quotaStorage, apiUrl: null })
    await store.ready()
    await expect(store.saveNew({
      name: '配额溢出场景',
      itemCount: 0,
      triangles: 0,
      thumbnail: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/',
      scene: blankAssemblyScene('配额溢出场景'),
    })).rejects.toThrow(/存储空间已满/)
    expect(store.list()).toHaveLength(0)
  })

  it('hydrates and merges IndexedDB assembly scenes (including glbBase64 and IDB-only entries) even when localStorage is non-empty', async () => {
    const idbData = new Map<string, unknown>()
    const prevIdb = (globalThis as { indexedDB?: unknown }).indexedDB
    const fakeIdb = {
      open: (_name: string, _ver?: number) => {
        const req: Record<string, unknown> = {
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null,
          result: {
            objectStoreNames: { contains: () => true },
            createObjectStore: () => ({}),
            close: () => {},
            transaction: () => ({
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore: () => ({
                get: (k: string) => {
                  const gReq: Record<string, unknown> = { onsuccess: null, onerror: null, result: idbData.get(k) }
                  queueMicrotask(() => (gReq.onsuccess as (() => void) | null)?.())
                  return gReq
                },
                put: (val: unknown, k: string) => {
                  idbData.set(k, val)
                },
              }),
            }),
          },
        }
        queueMicrotask(() => {
          ;(req.onupgradeneeded as (() => void) | null)?.()
          ;(req.onsuccess as (() => void) | null)?.()
        })
        return req
      },
    }
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: fakeIdb })

    try {
      const storage = memoryStorage()
      const storageKey = 'vegetation-studio:assembly-scenes:v1'
      const glbItemFull = createGlbHostItem({
        version: 1,
        name: '宿主石柱',
        filename: 'pillar.glb',
        assetKey: 'pillar-key',
        byteLength: 16,
        glbBase64: 'QUFBQQ==',
      }, { id: 'glb-host-1' })
      const glbItemSlim = createGlbHostItem({
        version: 1,
        name: '宿主石柱',
        filename: 'pillar.glb',
        assetKey: 'pillar-key',
        byteLength: 16,
      }, { id: 'glb-host-1' })

      const scene1Full = {
        id: 'scene-1',
        name: '带GLB宿主场景',
        description: '',
        itemCount: 1,
        triangles: 200,
        thumbnail: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        scene: { ...blankAssemblyScene('带GLB宿主场景'), items: [glbItemFull] },
      }
      const scene1Slim = {
        ...scene1Full,
        thumbnail: '',
        scene: { ...blankAssemblyScene('带GLB宿主场景'), items: [glbItemSlim] },
      }
      const scene2IdbOnly = {
        id: 'scene-2-idb',
        name: '仅存IDB场景',
        description: '',
        itemCount: 0,
        triangles: 0,
        thumbnail: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/',
        createdAt: '2026-12-01T01:00:00.000Z',
        updatedAt: '2026-12-01T01:00:00.000Z',
        scene: blankAssemblyScene('仅存IDB场景'),
      }

      storage.setItem(storageKey, JSON.stringify({ schemaVersion: 1, items: [scene1Slim] }))
      idbData.set(storageKey, [scene2IdbOnly, scene1Full])

      const store = createAssemblySceneStore({ storage, storageKey, apiUrl: null })
      await store.ready()

      expect(store.list().map(x => x.id)).toEqual(['scene-2-idb', 'scene-1'])
      const hydrated1 = store.get('scene-1')!
      expect(hydrated1.thumbnail).toBe(scene1Full.thumbnail)
      expect((hydrated1.scene.items[0].payload as { glbBase64?: string }).glbBase64).toBe('QUFBQQ==')
    } finally {
      if (prevIdb === undefined) {
        delete (globalThis as { indexedDB?: unknown }).indexedDB
      } else {
        Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: prevIdb })
      }
    }
  })
})
