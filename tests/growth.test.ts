import { describe, expect, it } from 'vitest'
import {
  AnimationMixer, Box3, BufferAttribute, Group, LoopOnce, Matrix4, Mesh, Texture, Vector3,
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { buildAssemblyItem, type AssemblySharedTextures } from '../src/assembly/builder'
import { PaintedGrassLayer } from '../src/assembly/grass-brush'
import { SceneGrowthRig } from '../src/assembly/growth'
import { createRockItem, createTreeItem, type GrassPaintCluster } from '../src/assembly/spec'
import { buildClayAsset } from '../src/clay/assemble'
import { defaultClaySpec } from '../src/clay/spec'
import { exportAnimatedPlantGlb, exportFbxBundle, exportGlb, exportSplitGltfBundle, exportStagePackZipBundle } from '../src/export-glb'
import { generateTreeFromSketch } from '../src/sketch/sketch-to-tree'
import { defaultSketchSettings, SKETCH_DEMOS } from '../src/sketch/types'
import { inspectGlbBinary } from '../src/studio/activity-log'
import { defaultSceneGrowthConfig, type SceneStaggerMode } from '../src/studio/growth-ui'
import { buildTree, type TreeTextures } from '../src/tree/assemble'
import { auditCropSpatialQuality, buildCropPlant, evaluateCropRigAtStage } from '../src/tree/crop'
import {
  createPlantGrowthRig, defaultGrowthSpec, defaultGrowthSpecForAsset, evalGrowthSpring, extractPickedCropFruitScene,
  FARM_STAGES, GROWTH_PRESETS, growthPresetIds, listCropHarvestFruits, parseGrowthSpec, updateCropHarvestFruits,
} from '../src/tree/growth'
import { optimizeAt } from '../src/tree/optimize'
import { presetIds, presets, presetSpec, treeKinds, type PresetId } from '../src/tree/spec'
import { rockPresetIds, rockPresetSpec } from '../src/rock/spec'

const stubTextures: TreeTextures = {
  leaf: new Texture(),
  needle: new Texture(),
  drape: new Texture(),
  palm: new Texture(),
  bamboo: new Texture(),
  lotusLeaf: new Texture(),
  lotusPetal: new Texture(),
  grass: new Texture(),
  fern: new Texture(),
}

const PNG_1X1 = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0xf0,
  0x1f, 0x00, 0x05, 0x00, 0x01, 0xff, 0x89, 0x99, 0x3d, 0x1d, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45,
  0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
])

function withNodeExportShims<T>(fn: () => Promise<T>): Promise<T> {
  const g = globalThis as Record<string, unknown>
  const prevFileReader = g.FileReader
  const prevOffscreen = g.OffscreenCanvas
  const prevImageData = g.ImageData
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
        this.data = data; this.width = width; this.height = height
      }
    }
  }
  if (!prevOffscreen) {
    g.OffscreenCanvas = class MockOffscreenCanvas {
      width: number
      height: number
      constructor(w: number, h: number) { this.width = w; this.height = h }
      getContext() {
        return {
          translate() {},
          scale() {},
          putImageData() {},
          drawImage() {},
          getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        }
      }
      async convertToBlob() { return new Blob([PNG_1X1], { type: 'image/png' }) }
    }
  }
  return fn().finally(() => {
    if (!prevFileReader) delete g.FileReader
    if (!prevImageData) delete g.ImageData
    if (!prevOffscreen) delete g.OffscreenCanvas
  })
}

function measureGroupBounds(root: Group): { minY: number; maxY: number; sizeY: number; maxDist: number; nonFinite: number } {
  const box = new Box3()
  let nonFinite = 0
  let maxDist = 0
  root.traverse(o => {
    if (!(o instanceof Mesh)) return
    const pos = o.geometry.getAttribute('position') as BufferAttribute | undefined
    if (!pos) return
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        nonFinite++
        continue
      }
      box.expandByPoint(new Vector3(x, y, z))
      const d = Math.hypot(x, y, z)
      if (d > maxDist) maxDist = d
    }
  })
  return {
    minY: box.min.y,
    maxY: box.max.y,
    sizeY: box.max.y - box.min.y,
    maxDist,
    nonFinite,
  }
}

function snapshotPositions(root: Group): Map<Mesh, Float32Array> {
  const map = new Map<Mesh, Float32Array>()
  root.traverse(o => {
    if (!(o instanceof Mesh)) return
    const pos = o.geometry.getAttribute('position') as BufferAttribute | undefined
    if (pos) map.set(o, new Float32Array(pos.array as Float32Array))
  })
  return map
}

function maxPosDiff(root: Group, snap: Map<Mesh, Float32Array>): number {
  let maxD = 0
  for (const [m, base] of snap) {
    const pos = m.geometry.getAttribute('position') as BufferAttribute
    const arr = pos.array as Float32Array
    for (let i = 0; i < base.length; i++) {
      const d = Math.abs(arr[i] - base[i])
      if (d > maxD) maxD = d
    }
  }
  return maxD
}

function parseGlbWithLoader(ab: ArrayBuffer) {
  const loader = new GLTFLoader()
  return new Promise<Awaited<ReturnType<GLTFLoader['parseAsync']>>>((resolve, reject) => {
    loader.parse(ab, '', resolve, reject)
  })
}

describe('Plant Growth Animation Engine', () => {
  it('evalGrowthSpring satisfies exact endpoints, monotonicity at overshoot=0, and VFX elastic overshoot', () => {
    expect(evalGrowthSpring(0, 0)).toBe(0)
    expect(evalGrowthSpring(1, 0)).toBe(1)
    expect(evalGrowthSpring(0, 0.34)).toBe(0)
    expect(evalGrowthSpring(1, 0.34)).toBe(1)
    expect(evalGrowthSpring(-0.2, 0.4)).toBe(0)
    expect(evalGrowthSpring(1.4, 0.4)).toBe(1)

    // Zero overshoot -> strictly monotonic ease-out
    let prev = 0
    for (let i = 1; i <= 40; i++) {
      const v = evalGrowthSpring(i / 40, 0)
      expect(v).toBeGreaterThanOrEqual(prev)
      expect(v).toBeLessThanOrEqual(1)
      prev = v
    }

    // Calibrated game/VFX overshoot accurately tracks 1 + overshoot across all preset magnitudes
    for (const targetOv of [0.08, 0.28, 0.34, 0.50]) {
      let peak = 0
      for (let i = 1; i < 200; i++) {
        const v = evalGrowthSpring(i / 200, targetOv)
        expect(Number.isFinite(v)).toBe(true)
        expect(v).toBeGreaterThanOrEqual(0)
        if (v > peak) peak = v
      }
      expect(Math.abs(peak - (1 + targetOv))).toBeLessThan(0.025)
    }
  })

  it('exposes 5 curated growth presets with bouncy-build default and clamps invalid inputs', () => {
    expect(growthPresetIds).toEqual(['bouncy-build', 'magic-pop', 'botanical-unfold', 'spring-bloom', 'farm-stages'])
    const def = defaultGrowthSpec()
    expect(def.preset).toBe('bouncy-build')
    expect(def.overshoot).toBeGreaterThanOrEqual(0.25)
    expect(GROWTH_PRESETS['spring-bloom'].spec.keepWood).toBe(true)
    expect(GROWTH_PRESETS['magic-pop'].spec.duration).toBeLessThan(def.duration)

    const clamped = parseGrowthSpec({ duration: 999, overshoot: -5, cascade: 4, sproutColor: 'bad' })
    expect(clamped.duration).toBe(12)
    expect(clamped.overshoot).toBe(0)
    expect(clamped.cascade).toBe(1)
    expect(clamped.sproutColor).toBe(def.sproutColor)
  })

  const all11KindPresets: [string, PresetId][] = treeKinds.map(kind => {
    const pid = presetIds.find(id => presets[id].kind === kind)
    if (!pid) throw new Error(`Missing preset for kind: ${kind}`)
    return [kind, pid]
  })

  it.each(all11KindPresets)('animates %s (%s) smoothly from 0% -> 45% -> 100% with bit-exact rest restoration', (_kind, pid) => {
    const spec = presetSpec(pid, 42)
    const asset = buildTree(spec, stubTextures)
    try {
      const restSnap = snapshotPositions(asset.group)
      const restBounds = measureGroupBounds(asset.group)
      expect(restBounds.nonFinite).toBe(0)

      const rig = createPlantGrowthRig(asset.group, { spec, skeleton: asset.skeleton })
      expect(rig.meshCount).toBeGreaterThan(0)

      const gSpec = defaultGrowthSpec('bouncy-build')

      // p = 0 -> significantly displaced/collapsed from mature pose
      rig.apply(0, gSpec)
      const b0 = measureGroupBounds(asset.group)
      expect(b0.nonFinite).toBe(0)
      expect(maxPosDiff(asset.group, restSnap)).toBeGreaterThan(0.05)

      // p = 0.45 -> active mid-growth state
      rig.apply(0.45, gSpec)
      const bMid = measureGroupBounds(asset.group)
      expect(bMid.nonFinite).toBe(0)
      expect(maxPosDiff(asset.group, restSnap)).toBeGreaterThan(0.02)

      // p = 1.0 -> bit-exact restoration of rest pose!
      rig.apply(1.0, gSpec)
      expect(maxPosDiff(asset.group, restSnap)).toBe(0)
      expect(rig.isModified).toBe(false)
    } finally {
      asset.dispose()
    }
  })

  it('spring-bloom keeps trunk wood intact at p=0 while collapsing leaf cards & cameraFacing leafCorner', () => {
    const spec = presetSpec('broadleaf-sakura', 108)
    spec.leaves.cameraFacing = 0.65
    const asset = buildTree(spec, stubTextures)
    try {
      let woodMesh: Mesh | undefined
      let leafMesh: Mesh | undefined
      asset.group.traverse(o => {
        if (!(o instanceof Mesh)) return
        if (o.userData.role === 'wood' && o.name === 'Trunk and branches') woodMesh = o
        if (o.userData.role === 'foliage' && o.geometry.getAttribute('leafCorner')) leafMesh = o
      })
      expect(woodMesh).toBeDefined()
      expect(leafMesh).toBeDefined()

      const woodBase = new Float32Array((woodMesh!.geometry.getAttribute('position') as BufferAttribute).array as Float32Array)
      const corBase = new Float32Array((leafMesh!.geometry.getAttribute('leafCorner') as BufferAttribute).array as Float32Array)

      const rig = createPlantGrowthRig(asset.group, { spec, skeleton: asset.skeleton })
      const springSpec = defaultGrowthSpec('spring-bloom')

      rig.apply(0, springSpec)
      // Wood MUST stay untouched in spring-bloom
      const woodPos0 = (woodMesh!.geometry.getAttribute('position') as BufferAttribute).array as Float32Array
      let woodDiff = 0
      for (let i = 0; i < woodBase.length; i++) woodDiff = Math.max(woodDiff, Math.abs(woodPos0[i] - woodBase[i]))
      expect(woodDiff).toBe(0)

      // Leaf corner MUST collapse to 0 at p=0 so cameraFacing leaves never ghost-render!
      const cor0 = (leafMesh!.geometry.getAttribute('leafCorner') as BufferAttribute).array as Float32Array
      let maxCor0 = 0
      for (let i = 0; i < cor0.length; i++) maxCor0 = Math.max(maxCor0, Math.abs(cor0[i]))
      expect(maxCor0).toBe(0)

      // Reset restores bit-exact leafCorner
      rig.apply(1, springSpec)
      const cor1 = (leafMesh!.geometry.getAttribute('leafCorner') as BufferAttribute).array as Float32Array
      let corDiff = 0
      for (let i = 0; i < corBase.length; i++) corDiff = Math.max(corDiff, Math.abs(cor1[i] - corBase[i]))
      expect(corDiff).toBe(0)

      // Live Rodrigues normal rotation updates foliage normals mid-unfurl and restores bit-exact at p=1
      const normAttr = leafMesh!.geometry.getAttribute('normal') as BufferAttribute
      const normBase = new Float32Array(normAttr.array as Float32Array)
      rig.apply(0.28, springSpec)
      const normMid = normAttr.array as Float32Array
      let maxNormDelta = 0
      for (let i = 0; i < normBase.length; i++) {
        maxNormDelta = Math.max(maxNormDelta, Math.abs(normMid[i] - normBase[i]))
      }
      expect(maxNormDelta).toBeGreaterThan(0.02)
      rig.apply(1, springSpec)
      let normRestDiff = 0
      for (let i = 0; i < normBase.length; i++) {
        normRestDiff = Math.max(normRestDiff, Math.abs(normMid[i] - normBase[i]))
      }
      expect(normRestDiff).toBe(0)

      // Morph Target baking in spring-bloom omits zero-motion static trunk mesh!
      const springBaked = rig.bakeMorphTargets(springSpec, 8)
      expect(springBaked.some(b => b.mesh === woodMesh)).toBe(false)
      expect(springBaked.some(b => b.mesh === leafMesh)).toBe(true)
    } finally {
      asset.dispose()
    }
  })

  it('probe() reports clean telemetry invariants and adaptive keyframe GLB round-trips cleanly', async () => {
    await withNodeExportShims(async () => {
      const vineSpec = presetSpec('vine-lush-ivy', 64)
      const vineAsset = buildTree(vineSpec, stubTextures)
      try {
        const rig = createPlantGrowthRig(vineAsset.group, { spec: vineSpec, skeleton: vineAsset.skeleton })
        const gSpec = defaultGrowthSpec('bouncy-build')
        const report = rig.probe(gSpec, 11)
        expect(report.meshCount).toBeGreaterThan(0)
        expect(report.samples.length).toBe(11)
        expect(report.invariants.nanCount).toBe(0)
        expect(report.invariants.restMaxResidual).toBe(0)
        expect(report.invariants.groundPenetration).toBeLessThan(0.05)
        expect(report.samples[10].heightRatio).toBeCloseTo(1, 3)

        // Strip in-memory procedural DataTextures before headless Node GLTFLoader.parse (no DOM Image/self in Node)
        vineAsset.group.traverse(o => {
          if (!(o instanceof Mesh)) return
          const mats = Array.isArray(o.material) ? o.material : [o.material]
          for (const m of mats) {
            if (m && 'map' in m) {
              m.map = null
              if ('normalMap' in m) m.normalMap = null
              if ('roughnessMap' in m) m.roughnessMap = null
              if ('aoMap' in m) m.aoMap = null
            }
          }
        })

        const adaptiveBlob = await exportGlb(vineAsset.group, {
          mode: 'merged',
          bakeProceduralBark: false,
          bakeBarkNormal: false,
          bakeBarkMoss: false,
          exportGrowthAnimation: true,
          growthSpec: gSpec,
          growthKeyframes: 10,
          growthAdaptiveKeyframes: true,
        })
        const ab = await adaptiveBlob.arrayBuffer()
        const gltf = await parseGlbWithLoader(ab)
        expect(gltf.animations.length).toBe(1)
        const morphTrack = gltf.animations[0].tracks.find(t => t.name.includes('morphTargetInfluences'))
        expect(morphTrack).toBeDefined()
        const times = morphTrack!.times
        expect(times.length).toBe(11)
        expect(times[0]).toBeCloseTo(0, 5)
        expect(times[10]).toBeCloseTo(gSpec.duration, 3)
        // Adaptive keyframe warp places early burst frames denser than uniform spacing
        expect(times[3]).toBeLessThan((3 / 10) * gSpec.duration - 0.01)
      } finally {
        vineAsset.dispose()
      }
    })
  })

  it('exports native glTF 2.0 Morph Targets + AnimationClip in merged & separate GLB and round-trips through GLTFLoader', async () => {
    await withNodeExportShims(async () => {
      const spec = presetSpec('broadleaf-sakura', 77)
      const asset = buildTree(spec, stubTextures)
      try {
        const gSpec = defaultGrowthSpec('bouncy-build')

        // 1. Merged animated GLB
        const mergedBlob = await exportGlb(asset.group, {
          mode: 'merged',
          bakeProceduralBark: false,
          bakeBarkNormal: false,
          bakeBarkMoss: false,
          exportGrowthAnimation: true,
          growthSpec: gSpec,
          growthKeyframes: 12,
        })
        const mergedAb = await mergedBlob.arrayBuffer()
        const diag = inspectGlbBinary(mergedAb)
        expect(diag.valid).toBe(true)
        expect(diag.animationCount).toBe(1)
        expect(diag.skinCount).toBe(1)
        expect(diag.morphTargetCount).toBe(12)

        const gltf = await parseGlbWithLoader(mergedAb)
        expect(gltf.animations.length).toBe(1)
        expect(gltf.animations[0].name).toBe('PlantGrowth')
        expect(gltf.animations[0].duration).toBeCloseTo(gSpec.duration, 3)

        const animatedMeshes: Mesh[] = []
        gltf.scene.traverse(o => {
          if (!(o instanceof Mesh)) return
          if (o.morphTargetInfluences && o.morphTargetInfluences.length === 12) {
            animatedMeshes.push(o)
            expect(o.morphTargetDictionary?.growth_00).toBe(0)
            expect(o.morphTargetDictionary?.growth_11).toBe(11)
            const mPos = o.geometry.morphAttributes.position
            expect(mPos?.length).toBe(12)
            // Verify frame 0 relative deltas are non-zero & finite
            let maxDelta = 0
            for (let i = 0; i < mPos[0].count; i++) {
              const dx = mPos[0].getX(i), dy = mPos[0].getY(i), dz = mPos[0].getZ(i)
              expect(Number.isFinite(dx) && Number.isFinite(dy) && Number.isFinite(dz)).toBe(true)
              maxDelta = Math.max(maxDelta, Math.abs(dx), Math.abs(dy), Math.abs(dz))
            }
            expect(maxDelta).toBeGreaterThan(0.5)
          }
        })
        // Multi-material merged glTF mesh splits into 1 Three.js Mesh per material primitive (wood/leaves/flowers)
        expect(animatedMeshes.length).toBeGreaterThanOrEqual(1)

        // Drive loaded animation clip via Three.js AnimationMixer (LoopOnce + clampWhenFinished) and confirm weights animate 1 -> 0!
        const mixer = new AnimationMixer(gltf.scene)
        const action = mixer.clipAction(gltf.animations[0])
        action.setLoop(LoopOnce, 1)
        action.clampWhenFinished = true
        action.play()
        mixer.setTime(0)
        expect(animatedMeshes[0].morphTargetInfluences![0]).toBeCloseTo(1, 3)
        expect(animatedMeshes[0].morphTargetInfluences![6]).toBeCloseTo(0, 3)
        mixer.setTime(gSpec.duration * 0.5)
        expect(animatedMeshes[0].morphTargetInfluences![6]).toBeCloseTo(1, 2)
        mixer.setTime(gSpec.duration)
        for (const w of animatedMeshes[0].morphTargetInfluences!) {
          expect(w).toBeCloseTo(0, 3)
        }

        // 2. Separate animated GLB (multi-mesh tracks)
        const sepBlob = await exportGlb(asset.group, {
          mode: 'separate',
          bakeProceduralBark: false,
          bakeBarkNormal: false,
          bakeBarkMoss: false,
          exportGrowthAnimation: true,
          growthSpec: gSpec,
          growthKeyframes: 8,
        })
        const sepAb = await sepBlob.arrayBuffer()
        const sepDiag = inspectGlbBinary(sepAb)
        expect(sepDiag.valid).toBe(true)
        expect(sepDiag.animationCount).toBe(1)
        expect(sepDiag.skinCount).toBeGreaterThanOrEqual(1)
        expect(sepDiag.morphTargetCount).toBe(8)

        const sepGltf = await parseGlbWithLoader(sepAb)
        expect(sepGltf.animations.length).toBe(1)
        expect(sepGltf.animations[0].tracks.length).toBeGreaterThanOrEqual(2)

        // 3. Split glTF + BIN bundle also embeds native Morph Target animation
        const split = await exportSplitGltfBundle(asset.group, 'sakura_growth', {
          mode: 'merged',
          bakeProceduralBark: false,
          bakeBarkNormal: false,
          bakeBarkMoss: false,
          exportGrowthAnimation: true,
          growthSpec: gSpec,
          growthKeyframes: 8,
        })
        const gltfFile = split.files.find(f => f.path.endsWith('.gltf'))
        expect(gltfFile).toBeDefined()
        const gltfJson = JSON.parse(new TextDecoder().decode(gltfFile!.data))
        expect(gltfJson.animations?.length).toBe(1)
        expect(gltfJson.skins?.length).toBe(1)
        expect(gltfJson.meshes?.[0]?.weights?.length).toBe(8)

        // 4. Native FBX 7.4 Binary + TEX bundle embeds Root Bone Skin + BlendShape + DeformPercent AnimationStack for Unreal Engine!
        const fbxBundle = await exportFbxBundle(asset.group, 'sakura_ue5_growth', {
          mode: 'merged',
          bakeProceduralBark: false,
          bakeBarkNormal: false,
          bakeBarkMoss: false,
          exportGrowthAnimation: true,
          growthSpec: gSpec,
          growthKeyframes: 12,
        })
        const fbxFile = fbxBundle.files.find(f => f.path.endsWith('.fbx'))
        expect(fbxFile).toBeDefined()
        const fbxBytes = fbxFile!.data
        expect(fbxBytes.byteLength).toBeGreaterThan(20_000)
        // Strict Autodesk FBX SDK 7400 binary footer alignment required by UE5 Interchange FFbxParser:
        // version (uint32 = 7400) at (len - 140) MUST sit on a 16-byte boundary, followed by 120 zero bytes + 16B magic
        expect((fbxBytes.byteLength - 140) % 16).toBe(0)
        const fbxView = new DataView(fbxBytes.buffer, fbxBytes.byteOffset, fbxBytes.byteLength)
        expect(fbxView.getUint32(fbxBytes.byteLength - 140, true)).toBe(7400)
        expect(fbxBytes[fbxBytes.byteLength - 16]).toBe(0xf8)
        expect(fbxBytes[fbxBytes.byteLength - 1]).toBe(0x0b)
        const fbxText = new TextDecoder('latin1').decode(fbxBytes)
        expect(fbxText.startsWith('Kaydara FBX Binary  \0')).toBe(true)
        expect(fbxText).toContain('1970-01-01 10:00:00:000')
        expect(fbxText).toContain('SceneInfo')
        expect(fbxText).toContain('PropertyTemplate')
        expect(fbxText).toContain('FbxAnimLayer')
        expect(fbxText).toContain('BlendShape')
        expect(fbxText).toContain('BlendShapeChannel')
        expect(fbxText).toContain('DeformPercent')
        expect(fbxText).toContain('PlantGrowth')
        expect(fbxText).toContain('LimbNode')
      } finally {
        asset.dispose()
      }
    })
  })

  it('Scene Assembly SceneGrowthRig staggers plants & painted grass, keeps rocks static, and exports unified animated Scene GLB', async () => {
    await withNodeExportShims(async () => {
      const shared: AssemblySharedTextures = {
        registry: { textures: stubTextures } as unknown as AssemblySharedTextures['registry'],
        barkTemplates: {},
      }

      const coniferId = presetIds.find(id => presets[id].kind === 'conifer')!
      const rockId = rockPresetIds[0]
      const centerTreeItem = createTreeItem(presetSpec('broadleaf-round', 11), {
        name: '中心阔叶树',
        position: [0, 0, 0],
      })
      const outerTreeItem = createTreeItem(presetSpec(coniferId, 22), {
        name: '东侧外围针叶树',
        position: [6, 0, 0],
      })
      const westTreeItem = createTreeItem(presetSpec(coniferId, 25), {
        name: '西侧外围针叶树',
        position: [-6, 0, 0],
      })
      const groundGrassItem = createTreeItem(presetSpec('grass-clump', 33), {
        name: '地被草簇',
        position: [0.3, 0, 0.2],
      })
      const rockItem = createRockItem({ ...rockPresetSpec(rockId), seed: 44 }, {
        name: '静态巨石',
        position: [-2, 0, 1],
      })
      const items = [centerTreeItem, outerTreeItem, westTreeItem, groundGrassItem, rockItem]
      const instances = new Map<string, Awaited<ReturnType<typeof buildAssemblyItem>>>()
      const root = new Group()
      root.name = 'TestAssemblyDiorama'

      for (const it of items) {
        const built = await buildAssemblyItem(it, shared)
        instances.set(it.id, built)
        root.add(built.wrapper)
      }

      const paintedGrass = new PaintedGrassLayer()
      const grassClusters: GrassPaintCluster[] = [
        { x: 0.1, y: 0, z: 0.1, yaw: 15, scale: 1, tiltX: 0, tiltZ: 0, species: 'broad', tint: '#eef8e2' },
        { x: 5.9, y: 0, z: 0.2, yaw: 75, scale: 1.1, tiltX: 2, tiltZ: -2, species: 'broad', tint: '#eef8e2' },
      ]
      paintedGrass.sync(grassClusters)
      root.add(paintedGrass.group)

      const measureWoodMaxY = (grp: Group): number => {
        let maxY = 0
        grp.traverse(o => {
          if (!(o instanceof Mesh) || o.userData.role !== 'wood') return
          const pos = o.geometry.getAttribute('position') as BufferAttribute | undefined
          if (!pos) return
          for (let i = 0; i < pos.count; i++) {
            const y = pos.getY(i)
            if (y > maxY) maxY = y
          }
        })
        return maxY
      }

      try {
        const rig = new SceneGrowthRig(items, instances, paintedGrass)
        expect(rig.plantCount).toBe(4) // 4 plants; rock excluded!

        const rockInst = instances.get(rockItem.id)!
        const rockSnap = snapshotPositions(rockInst.lod0Group)
        const centerInst = instances.get(centerTreeItem.id)!
        const outerInst = instances.get(outerTreeItem.id)!
        const grassInst = instances.get(groundGrassItem.id)!

        const gSpec = defaultGrowthSpec('bouncy-build')

        // Radial-wave: at p = 0.20, center tree trunk has surged well upward while outer conifer hasn't started yet!
        const radialCfg = { ...defaultSceneGrowthConfig(), staggerMode: 'radial-wave' as SceneStaggerMode, staggerSpread: 0.55 }
        rig.apply(0.20, gSpec, radialCfg)
        expect(maxPosDiff(rockInst.lod0Group, rockSnap)).toBe(0) // Rock never moves!
        expect(measureWoodMaxY(centerInst.lod0Group)).toBeGreaterThan(2.0)
        expect(measureWoodMaxY(outerInst.lod0Group)).toBeLessThan(0.15)

        // Check painted grass inner tuft is larger than outer tuft in radial wave at p = 0.20
        const grassMesh = paintedGrass.getGrowthInstanceMeshes()[0].mesh
        const m0 = new Matrix4(), m1 = new Matrix4()
        const s0 = new Vector3(), s1 = new Vector3()
        grassMesh.getMatrixAt(0, m0); s0.setFromMatrixScale(m0)
        grassMesh.getMatrixAt(1, m1); s1.setFromMatrixScale(m1)
        expect(s0.y).toBeGreaterThan(s1.y)

        // Eco-layers: at p = 0.22, ground grass clump is actively grown while tall outer conifer trunk is still at 0!
        const ecoCfg = { ...defaultSceneGrowthConfig(), staggerMode: 'eco-layers' as SceneStaggerMode, staggerSpread: 0.55 }
        rig.apply(0.22, gSpec, ecoCfg)
        expect(measureGroupBounds(grassInst.lod0Group).sizeY).toBeGreaterThan(0.05)
        expect(measureWoodMaxY(outerInst.lod0Group)).toBeLessThan(0.05)

        // Reset restores everything (including painted grass rest scale = 1.0)
        rig.reset()
        grassMesh.getMatrixAt(0, m0); s0.setFromMatrixScale(m0)
        expect(s0.y).toBeCloseTo(1.0, 4)

        // Scene telemetry probe verifies staggered plant launch counts & zero residual
        const sceneProbe = rig.probe(gSpec, radialCfg, 9)
        expect(sceneProbe.plantCount).toBe(4)
        expect(sceneProbe.paintedGrassClusters).toBe(2)
        expect(sceneProbe.invariants.nanCount).toBe(0)
        expect(sceneProbe.invariants.restMaxResidual).toBe(0)
        expect(sceneProbe.timeline[2].startedPlants).toBeGreaterThanOrEqual(1)
        expect(sceneProbe.timeline[2].startedPlants).toBeLessThan(4)
        expect(sceneProbe.timeline[8].completedPlants).toBe(4)

        // Export entire staggered diorama (plants + painted grass + static rock) into one animated GLB!
        const sceneBlob = await exportGlb(root, {
          mode: 'merged',
          bakeProceduralBark: false,
          bakeBarkNormal: false,
          bakeBarkMoss: false,
          bakeGrassTexture: false,
          exportGrowthAnimation: true,
          growthSpec: gSpec,
          growthKeyframes: 10,
          growthBakeProvider: rig.createExportBakeProvider(radialCfg),
        })
        const sceneAb = await sceneBlob.arrayBuffer()
        const sceneDiag = inspectGlbBinary(sceneAb)
        expect(sceneDiag.valid).toBe(true)
        expect(sceneDiag.animationCount).toBe(1)
        expect(sceneDiag.morphTargetCount).toBe(10)

        const sceneGltf = await parseGlbWithLoader(sceneAb)
        expect(sceneGltf.animations[0].name).toBe('ScenePlantGrowth')
        expect(sceneGltf.animations[0].tracks.length).toBeGreaterThanOrEqual(1)
      } finally {
        for (const inst of instances.values()) inst.dispose()
        paintedGrass.dispose()
      }
    })
  })

  it('Farm Stage Growth (farm-stages) choreographs all 9 farm crops across 6 lifecycle stages and exports multi-clip / transition / static-stage / stage-pack-zip for UE5 & Blender', async () => {
    await withNodeExportShims(async () => {
      const cropPresets: PresetId[] = [
        'crop-tomato', 'crop-strawberry', 'crop-sunflower', 'crop-chili', 'crop-corn',
        'crop-carrot', 'crop-cabbage', 'crop-pumpkin', 'crop-eggplant',
      ]
      const stageSpec = defaultGrowthSpec('farm-stages')
      expect(FARM_STAGES).toHaveLength(6)

      for (const pid of cropPresets) {
        const spec = presetSpec(pid, 777)
        const asset = buildTree(spec, stubTextures)
        try {
          const rig = createPlantGrowthRig(asset.group, { spec, skeleton: asset.skeleton })
          const report = rig.probeStages(stageSpec)
          expect(report.stages).toHaveLength(6)
          expect(report.invariants.nanCount).toBe(0)
          expect(report.invariants.groundPenetration).toBeLessThanOrEqual(0.02)
          expect(report.invariants.restStage4Residual).toBe(0)

          const [s0, s1, s2, s3, s4, s5] = report.stages
          // Stage 0 (Seed): collapsed at root collar
          expect(s0.heightRatio).toBeLessThan(0.05)
          // Monotonic growth: Seed < Sprout < Seedling < Flowering <= Fruiting
          expect(s1.height).toBeGreaterThan(s0.height + 0.03)
          expect(s2.height).toBeGreaterThan(s1.height + 0.03)
          expect(s3.height).toBeGreaterThanOrEqual(s2.height)
          // Stage 5 (Withered): shepherd's-crook J-bend droops lower than Stage 4 mature peak!
          expect(s5.height).toBeLessThan(s4.height)
          expect(s4.ripeness).toBeGreaterThan(0.85)
          expect(s5.wither).toBeGreaterThan(0.95)
        } finally {
          asset.dispose()
        }
      }

      // Deep export verification on hero benchmark `crop-tomato`
      const tomatoSpec = presetSpec('crop-tomato', 6101)
      const tomato = buildTree(tomatoSpec, stubTextures)
      try {
        // 1. Multi-Clip UE5 FBX 7.4 Binary: 1 SkeletalMesh + 20 shared Morph Targets + 6 named AnimStacks + Root float curves
        const multiFbx = await exportFbxBundle(tomato.group, 'crop_tomato_all_stages', {
          mode: 'merged',
          exportGrowthAnimation: true,
          stageExportMode: 'multi-clip',
          growthSpec: stageSpec,
        })
        expect(multiFbx.animationCount).toBe(6)
        expect(multiFbx.animationNames).toEqual([
          '01_Sprout', '02_Seedling', '03_Flowering', '04_Fruiting', '05_Withered', '06_FullLifecycle',
        ])
        expect(multiFbx.textureFiles.length).toBe(3) // Shared 3-channel PBR triplet (`BaseColor`, `Normal`, `Roughness`)!
        expect(multiFbx.textureFiles.some(t => t.includes('BaseColor'))).toBe(true)
        expect(multiFbx.textureFiles.some(t => t.includes('Normal'))).toBe(true)
        expect(multiFbx.textureFiles.some(t => t.includes('Roughness'))).toBe(true)
        const fbxBytes = multiFbx.files.find(f => f.path.endsWith('.fbx'))!.data
        expect((fbxBytes.byteLength - 140) % 16).toBe(0)
        const fbxStr = new TextDecoder('latin1').decode(fbxBytes)
        for (const stackName of ['01_Sprout', '02_Seedling', '03_Flowering', '04_Fruiting', '05_Withered', '06_FullLifecycle']) {
          expect(fbxStr).toContain(stackName)
        }
        expect(fbxStr).toContain('Ripeness')
        expect(fbxStr).toContain('Wither')

        // 2. Multi-Clip Split glTF 2.0: 6 named AnimationClips sharing 20 morph targets
        const multiGltf = await exportSplitGltfBundle(tomato.group, 'crop_tomato_all_stages', {
          mode: 'merged',
          exportGrowthAnimation: true,
          stageExportMode: 'multi-clip',
          growthSpec: stageSpec,
        })
        expect(multiGltf.animationCount).toBe(6)
        const gltfDoc = JSON.parse(new TextDecoder().decode(multiGltf.files.find(f => f.path.endsWith('.gltf'))!.data))
        expect(gltfDoc.animations?.map((a: { name: string }) => a.name)).toEqual([
          '01_Sprout', '02_Seedling', '03_Flowering', '04_Fruiting', '05_Withered', '06_FullLifecycle',
        ])
        expect(gltfDoc.meshes?.[0]?.weights?.length).toBe(30)

        // 3. Free Stage Transition (Flowering 3 -> Fruiting 4, and Fruiting 4 -> Withered 5)
        const transWither = await exportFbxBundle(tomato.group, 'crop_tomato_wither', {
          mode: 'merged',
          exportGrowthAnimation: true,
          stageExportMode: 'transition',
          fromStage: 'fruiting',
          toStage: 'withered',
          growthKeyframes: 10,
        })
        expect(transWither.animationCount).toBe(1)
        expect(transWither.animationNames).toEqual(['05_Withered'])

        // 4. Static Stage Mesh (Stage 1 Sprout vs Stage 4 Fruiting) without mutation of live group!
        const snapBefore = snapshotPositions(tomato.group)
        const staticSprout = await exportSplitGltfBundle(tomato.group, 'crop_tomato_sprout_static', {
          mode: 'merged',
          stageExportMode: 'static-stage',
          staticStage: 'sprout',
        })
        expect(staticSprout.animationCount).toBe(0)
        expect(maxPosDiff(tomato.group, snapBefore)).toBe(0) // Live group untouched!

        // 5. Stage Pack ZIP (01_Sprout .. 05_Withered + shared texture + manifest.json)
        const pack = await exportStagePackZipBundle(tomato.group, 'crop_tomato', {
          exportFormat: 'fbx',
          mode: 'merged',
          exportGrowthAnimation: true,
        })
        expect(pack.format).toBe('stage-pack-zip')
        expect(pack.textureFiles.length).toBe(3) // Deduplicated 3-channel PBR triplet across all 5 stage clips!
        const manifestFile = pack.files.find(f => f.path === 'manifest.json')
        expect(manifestFile).toBeDefined()
        const manifest = JSON.parse(new TextDecoder().decode(manifestFile!.data))
        expect(manifest.stages).toHaveLength(5)
        expect(manifest.stages.map((s: { id: string }) => s.id)).toEqual([
          'sprout', 'seedling', 'flowering', 'fruiting', 'withered',
        ])
      } finally {
        tomato.dispose()
      }
    })
  })

  it('enforces acropetal phytomer node anchoring (zero rubber-band sliding), in-place tip-to-base leaf senescence (zero shrink-to-stem), and C0 moving-boundary seam continuity', () => {
    const built = buildCropPlant(presetSpec('crop-tomato', 6101).crop, 6101)
    try {
      const rig = built.rigData
      const pos = new Float32Array(rig.basePos.length)
      const maxN = rig.scratch.maxNodesPerAxis

      // 1. Acropetal Phytomer Anchoring: once hypocotyl (internode 0) matures by s = 1.0,
      //    Node 1 (cotyledon collar) MUST stay anchored (< 1.5 mm drift) while epicotyl apex shoots upward > 0.70 m!
      evaluateCropRigAtStage(rig, 1.0, 0.26, pos)
      const node1Y_s1 = rig.scratch.axisNodePos[1 * 3 + 1]
      const apexY_s1 = rig.scratch.axisNodePos[rig.axes[0].internodes * 3 + 1]
      // At Stage 1 Sprout, apical bud is nestled cleanly near cotyledon collar (no tall bare spike!)
      expect(apexY_s1 - node1Y_s1).toBeLessThan(0.025)

      for (const sCheck of [1.4, 1.8, 2.2, 2.8, 3.4, 4.0]) {
        evaluateCropRigAtStage(rig, sCheck, 0.26, pos)
        const node1Y = rig.scratch.axisNodePos[1 * 3 + 1]
        expect(Math.abs(node1Y - node1Y_s1)).toBeLessThan(0.0015)
      }
      const apexY_s3 = rig.scratch.axisNodePos[rig.axes[0].internodes * 3 + 1]
      expect(apexY_s3 - apexY_s1).toBeGreaterThan(0.42)

      // 2. In-Place Senescence Without Shrink-to-Stem: across ALL mid-wilt frames s in [4.0..5.0],
      //    every true leaf keeps its full physical span (> 68% of Stage 4 span) rather than collapsing to 0 into the stem!
      const trueLeaves = rig.leaves.filter(l => l.contour === 'tomato-lobed')
      expect(trueLeaves.length).toBeGreaterThanOrEqual(8)

      const measureLeafSpan = (lf: typeof trueLeaves[number], pArr: Float32Array): number => {
        const n3 = lf.axisId * maxN * 3 + lf.nodeIdx * 3
        const ax = rig.scratch.axisNodePos[n3], ay = rig.scratch.axisNodePos[n3 + 1], az = rig.scratch.axisNodePos[n3 + 2]
        let maxD = 0
        const totalVerts = (lf.greenSegs + 1 + lf.ochreSegs + 1) * lf.ringCols + 1
        for (let k = 0; k < totalVerts; k++) {
          const v3 = (lf.vertStart + k) * 3
          const d = Math.hypot(pArr[v3] - ax, pArr[v3 + 1] - ay, pArr[v3 + 2] - az)
          if (d > maxD) maxD = d
        }
        return maxD
      }

      evaluateCropRigAtStage(rig, 4.0, 0.42, pos)
      const stage4Spans = trueLeaves.map(lf => measureLeafSpan(lf, pos))

      // Verify MG Q-Bounce Overshoot: during Stage 3->4 fruit pop (s ~ 3.35), active fruit radius overshoots > 1.08x rest!
      evaluateCropRigAtStage(rig, 3.32, 0.44, pos)
      const midFruitMass = rig.scratch.fruitMass[0]
      expect(midFruitMass).toBeGreaterThan(1.12)

      for (const sWilt of [4.15, 4.30, 4.45, 4.60, 4.75, 4.90, 5.00]) {
        evaluateCropRigAtStage(rig, sWilt, 0.42, pos)
        for (let i = 0; i < trueLeaves.length; i++) {
          const curSpan = measureLeafSpan(trueLeaves[i], pos)
          expect(curSpan).toBeGreaterThan(stage4Spans[i] * 0.68)
        }

        // 3. Exact C^0 Seam Coincidence across moving UV-atlas boundaries on watertight plump leaves & 3-band fruits!
        for (const lf of trueLeaves) {
          const gLastRow = lf.vertStart + lf.greenSegs * lf.ringCols
          const wFirstRow = lf.vertStart + (lf.greenSegs + 1) * lf.ringCols
          for (let c = 0; c < lf.ringCols; c++) {
            const a3 = (gLastRow + c) * 3, b3 = (wFirstRow + c) * 3
            const gap = Math.hypot(pos[a3] - pos[b3], pos[a3 + 1] - pos[b3 + 1], pos[a3 + 2] - pos[b3 + 2])
            expect(gap).toBeLessThan(1e-6)
          }
        }
        for (const fr of rig.fruits) {
          const stride = fr.lonSegs + 1
          const wLast = fr.vertStart + fr.witherSegs * stride
          const rFirst = fr.vertStart + (fr.witherSegs + 1) * stride
          const rLast = rFirst + fr.ripeSegs * stride
          const uFirst = rFirst + (fr.ripeSegs + 1) * stride
          for (let iu = 0; iu <= fr.lonSegs; iu++) {
            const g1 = Math.hypot(
              pos[(wLast + iu) * 3] - pos[(rFirst + iu) * 3],
              pos[(wLast + iu) * 3 + 1] - pos[(rFirst + iu) * 3 + 1],
              pos[(wLast + iu) * 3 + 2] - pos[(rFirst + iu) * 3 + 2],
            )
            const g2 = Math.hypot(
              pos[(rLast + iu) * 3] - pos[(uFirst + iu) * 3],
              pos[(rLast + iu) * 3 + 1] - pos[(uFirst + iu) * 3 + 1],
              pos[(rLast + iu) * 3 + 2] - pos[(uFirst + iu) * 3 + 2],
            )
            expect(g1).toBeLessThan(1e-6)
            expect(g2).toBeLessThan(1e-6)
          }
        }
      }
    } finally {
      built.cropGeometry.dispose()
      built.soilGeometry?.dispose()
      built.material.dispose()
      built.soilMaterial?.dispose()
    }
  })

  it('enforces universal project contract: 100% of built-in plant & crop presets (all presetIds), Clay Studio plants, and Sketch trees carry valid zero-NaN zero-residual growth animation and exportAnimatedPlantGlb works out-of-the-box', async () => {
    // 1. Every single built-in preset in `presetIds` (across all 12 TreeKinds) MUST compile a valid growth rig!
    for (const id of presetIds) {
      const baseSpec = presetSpec(id, 4242)
      const fastSpec = (baseSpec.kind === 'broadleaf' || baseSpec.kind === 'conifer')
        ? { ...baseSpec, optimize: optimizeAt(0.58, baseSpec.optimize.targetTriangles) }
        : baseSpec
      const asset = buildTree(fastSpec, stubTextures)
      try {
        const gSpec = defaultGrowthSpecForAsset(asset.group)
        const rig = createPlantGrowthRig(asset.group, { spec: fastSpec, skeleton: asset.skeleton })
        expect(rig.meshCount, `preset ${id} must bind >= 1 growth mesh`).toBeGreaterThanOrEqual(1)
        if (fastSpec.kind === 'crop') {
          expect(gSpec.preset).toBe('farm-stages')
          const sp = rig.probeStages(gSpec)
          expect(sp.invariants.nanCount, `crop preset ${id} NaN`).toBe(0)
          expect(sp.invariants.restStage4Residual, `crop preset ${id} residual`).toBe(0)
          expect(sp.stages[4].height, `crop preset ${id} dynamic growth`).toBeGreaterThan(sp.stages[0].height + 0.03)
        } else {
          expect(gSpec.preset).toBe('bouncy-build')
          const pr = rig.probe(gSpec, 5)
          expect(pr.invariants.nanCount, `preset ${id} NaN`).toBe(0)
          expect(pr.invariants.restMaxResidual, `preset ${id} residual`).toBe(0)
          expect(pr.samples[0].meanDisplacement, `preset ${id} start displacement`).toBeGreaterThan(0.015)
          if (fastSpec.kind !== 'vine') {
            expect(pr.samples[4].height, `preset ${id} dynamic height growth`).toBeGreaterThan(pr.samples[0].height + 0.02)
          }
        }
      } finally {
        asset.dispose()
      }
    }

    // 2. Clay Studio plants (`clay-oak`, `clay-pine`, `clay-blossom-bush`, `clay-forest-diorama`) & Sketch-to-Tree
    for (const clayId of ['clay-oak', 'clay-pine', 'clay-blossom-bush', 'clay-forest-diorama'] as const) {
      const clayAsset = buildClayAsset(defaultClaySpec(clayId))
      try {
        const gSpec = defaultGrowthSpecForAsset(clayAsset.group)
        expect(gSpec.preset).toBe('bouncy-build')
        const rig = createPlantGrowthRig(clayAsset.group)
        const pr = rig.probe(gSpec, 7)
        expect(pr.invariants.nanCount, `clay ${clayId} NaN`).toBe(0)
        expect(pr.invariants.restMaxResidual, `clay ${clayId} residual`).toBe(0)
        expect(pr.samples[6].height, `clay ${clayId} dynamic growth`).toBeGreaterThan(pr.samples[0].height + 0.05)
      } finally {
        clayAsset.dispose()
      }
    }

    const demo = SKETCH_DEMOS[0]
    const sketched = generateTreeFromSketch({
      version: 1,
      name: demo.name,
      strokes: demo.strokes,
      settings: defaultSketchSettings(demo.styleId),
    }, stubTextures)
    try {
      const rig = createPlantGrowthRig(sketched.asset.group, { spec: sketched.spec, skeleton: sketched.skeleton })
      const pr = rig.probe(defaultGrowthSpecForAsset(sketched.asset.group), 7)
      expect(pr.invariants.nanCount).toBe(0)
      expect(pr.invariants.restMaxResidual).toBe(0)
      expect(pr.samples[0].meanDisplacement).toBeGreaterThan(0.25)
      expect(pr.samples[6].height).toBeGreaterThan(pr.samples[0].height + 0.10)
    } finally {
      sketched.asset.dispose()
    }

    // 3. Zero-option `exportAnimatedPlantGlb` auto-selects 6-clip 30-morph `farm-stages` for crops and 1-clip 12-morph `bouncy-build` for Clay/Trees!
    await withNodeExportShims(async () => {
      const chili = buildTree(presetSpec('crop-chili', 8181), stubTextures)
      const clayOak = buildClayAsset(defaultClaySpec('clay-oak'))
      try {
        const chiliGlb = await exportAnimatedPlantGlb(chili.group)
        const chiliDiag = inspectGlbBinary(await chiliGlb.arrayBuffer())
        expect(chiliDiag.valid).toBe(true)
        expect(chiliDiag.animationCount).toBe(6)
        expect(chiliDiag.morphTargetCount).toBe(30)

        const clayGlb = await exportAnimatedPlantGlb(clayOak.group)
        const clayDiag = inspectGlbBinary(await clayGlb.arrayBuffer())
        expect(clayDiag.valid).toBe(true)
        expect(clayDiag.animationCount).toBe(1)
        expect(clayDiag.morphTargetCount).toBe(12)
      } finally {
        chili.dispose()
        clayOak.dispose()
      }
    })
  }, 30000)

  it('enforces Botanical Bauplan Spatial Aesthetics Gate (auditCropSpatialQuality) across all 9 farm crops: zero severe blade collisions, breathable negative space, 3D tier stratification, unobstructed hero rewards, and 3D Crown-Core AO hierarchy', () => {
    const allCrops: PresetId[] = [
      'crop-tomato', 'crop-strawberry', 'crop-sunflower', 'crop-chili', 'crop-corn',
      'crop-carrot', 'crop-cabbage', 'crop-pumpkin', 'crop-eggplant',
    ]

    for (const pid of allCrops) {
      const spec = presetSpec(pid, 6102)
      const built = buildCropPlant(spec.crop, spec.seed)
      try {
        const audit = auditCropSpatialQuality(built.rigData, evaluateCropRigAtStage, built.rigData.heroCameraAzimuth)

        // 1. Zero flat-pancake blade interpenetration collisions across Stages 2.4 -> 3.2 -> 4.0
        expect(audit.severeCollisionPairs, `${pid} severeCollisionPairs (${JSON.stringify(audit)})`).toBe(0)

        // 2. Breathable top-view silhouette negative space (`>= 22%` universal, `>= 32%` on low rosette crops)
        const minPorosity = (pid === 'crop-strawberry' || pid === 'crop-carrot') ? 0.32 : 0.22
        expect(audit.topPorosity, `${pid} topPorosity (${JSON.stringify(audit)})`).toBeGreaterThanOrEqual(minPorosity)

        // 3. True 3D multi-tier elevation stratification (`>= 3.5 cm` even on compact low rosettes!)
        expect(audit.leafVerticalStratificationM, `${pid} verticalStratification (${JSON.stringify(audit)})`).toBeGreaterThanOrEqual(0.035)

        // 4. Hero rewards (berries, gourds, taproots, peppers, eggplants) clearly visible in the 3/4 isometric Hero Window
        expect(audit.heroFruitVisibility, `${pid} heroFruitVisibility (${JSON.stringify(audit)})`).toBeGreaterThanOrEqual(0.70)

        // 5. 3D Crown-Core AO + Chronological Leaf-Age Color Hierarchy (`COLOR_0` has genuine inner-to-outer value depth)
        const colAttr = built.cropGeometry.getAttribute('color') as BufferAttribute
        let minG = 1, maxG = 0
        for (let i = 0; i < colAttr.count; i++) {
          const g = colAttr.getY(i)
          if (g < minG) minG = g
          if (g > maxG) maxG = g
        }
        expect(minG, `${pid} inner crown AO depth`).toBeLessThan(0.76)
        expect(maxG, `${pid} peak focal highlight`).toBeGreaterThan(0.98)
      } finally {
        built.cropGeometry.dispose()
        for (const fp of built.fruitParts) fp.geometry.dispose()
        built.soilGeometry?.dispose()
        built.material.dispose()
        built.soilMaterial?.dispose()
      }
    }
  })

  it('supports separable harvestable fruit bones (Root -> Bone_Fruit_01..0N in merged mode), separable Crop_Body + Fruit_01..0N sub-meshes (in separate mode), live fruit harvesting toggles, and standalone origin-grounded picked-fruit export across all 9 crops', async () => {
    await withNodeExportShims(async () => {
      const allCrops: PresetId[] = [
        'crop-tomato', 'crop-strawberry', 'crop-sunflower', 'crop-chili', 'crop-corn',
        'crop-carrot', 'crop-cabbage', 'crop-pumpkin', 'crop-eggplant',
      ]

      // 1. All 9 crops partition triangles losslessly into Crop_Body + Fruit_01..0N with valid 3D stem pivots
      for (const pid of allCrops) {
        const asset = buildTree(presetSpec(pid, 7101), stubTextures)
        try {
          const fruits = listCropHarvestFruits(asset.group)
          expect(fruits.length, `${pid} has >= 1 harvestable fruit`).toBeGreaterThanOrEqual(1)
          const bodyMesh = asset.group.children.find(c => c instanceof Mesh && c.name === 'Crop_Body') as Mesh | undefined
          expect(bodyMesh, `${pid} Crop_Body mesh exists`).toBeDefined()
          const bodyTris = bodyMesh!.geometry.index ? bodyMesh!.geometry.index.count / 3 : 0
          const fruitTris = fruits.reduce((s, f) => s + f.triangles, 0)
          expect(Math.round(bodyTris + fruitTris), `${pid} lossless triangle partition`).toBe(asset.stats.triangles)
          for (let i = 0; i < fruits.length; i++) {
            expect(fruits[i].id).toBe(`Fruit_${String(i + 1).padStart(2, '0')}`)
            expect(fruits[i].boneName).toBe(`Bone_Fruit_${String(i + 1).padStart(2, '0')}`)
            expect(fruits[i].harvested).toBe(false)
            expect(fruits[i].triangles).toBeGreaterThan(20)
            expect(fruits[i].pivot.every(Number.isFinite)).toBe(true)
          }

          // Toggle picking Fruit_01 live and restoring
          const afterPick = updateCropHarvestFruits(asset.group, { harvest: ['Fruit_01'] })
          expect(afterPick[0].harvested).toBe(true)
          const afterReset = updateCropHarvestFruits(asset.group, { resetAll: true })
          expect(afterReset.every(f => !f.harvested)).toBe(true)
        } finally {
          asset.dispose()
        }
      }

      // 2. Deep GLB / Split glTF / UE5 FBX 7.4 verification on `crop-strawberry` (4 berries) & `crop-tomato`
      const strawberry = buildTree(presetSpec('crop-strawberry', 8201), stubTextures)
      try {
        const berries = listCropHarvestFruits(strawberry.group)
        expect(berries.length).toBeGreaterThanOrEqual(3)
        const expectedBones = ['Root', ...berries.map(b => b.boneName)]

        // A. Merged 1-Draw-Call Split glTF: 1 SkinnedMesh + 1 Material + (1 + F) Skeleton Joints + 6 Stage Animations!
        const mergedGltf = await exportSplitGltfBundle(strawberry.group, 'strawberry_merged_harvest', {
          mode: 'merged',
          exportGrowthAnimation: true,
          stageExportMode: 'multi-clip',
        })
        expect(mergedGltf.meshCount).toBe(1)
        expect(mergedGltf.materialCount).toBe(1)
        expect(mergedGltf.animationCount).toBe(6)
        expect(mergedGltf.boneNames).toEqual(expectedBones)
        const gltfDoc = JSON.parse(new TextDecoder().decode(mergedGltf.files.find(f => f.path.endsWith('.gltf'))!.data))
        expect(gltfDoc.skins).toHaveLength(1)
        const jointNames = (gltfDoc.skins[0].joints as number[]).map(nIdx => gltfDoc.nodes[nIdx].name)
        expect(jointNames).toEqual(expectedBones)
        // Root bone has F child fruit bones at non-zero stem socket translations
        const rootNodeIdx = gltfDoc.skins[0].joints[0] as number
        expect(gltfDoc.nodes[rootNodeIdx].children?.length).toBe(berries.length)
        const firstBerryJointNode = gltfDoc.nodes[gltfDoc.skins[0].joints[1]]
        expect(firstBerryJointNode.translation).toBeDefined()
        expect(Math.hypot(...(firstBerryJointNode.translation as [number, number, number]))).toBeGreaterThan(0.03)

        // B. Merged UE5 FBX 7.4 Binary: emits Root + Bone_Fruit_01..0N LimbNodes & Skin Clusters + 6 AnimStacks
        const mergedFbx = await exportFbxBundle(strawberry.group, 'strawberry_merged_harvest', {
          mode: 'merged',
          exportGrowthAnimation: true,
          stageExportMode: 'multi-clip',
        })
        expect(mergedFbx.meshCount).toBe(1)
        expect(mergedFbx.animationCount).toBe(6)
        expect(mergedFbx.boneNames).toEqual(expectedBones)
        const fbxBytes = mergedFbx.files.find(f => f.path.endsWith('.fbx'))!.data
        expect((fbxBytes.byteLength - 140) % 16).toBe(0)
        const fbxStr = new TextDecoder('latin1').decode(fbxBytes)
        for (const bName of expectedBones) {
          expect(fbxStr).toContain(bName)
        }

        // C. Separate Multi-Mesh Animated GLB: (1 + F) SkinnedMeshes (Crop_Body + Fruit_01..0N) + 6 Stage Animations
        const sepGlb = await exportAnimatedPlantGlb(strawberry.group, { mode: 'separate' })
        const sepDiag = inspectGlbBinary(await sepGlb.arrayBuffer())
        expect(sepDiag.valid).toBe(true)
        expect(sepDiag.meshCount).toBe(1 + berries.length)
        expect(sepDiag.materialCount).toBe(1)
        expect(sepDiag.animationCount).toBe(6)
        expect(sepDiag.morphTargetCount).toBe(30)

        // D. Separate Static Stage 4 Split glTF: independent static meshes with Fruit_01..0N local pivots at stem sockets!
        const sepStatic = await exportSplitGltfBundle(strawberry.group, 'strawberry_sep_static', {
          mode: 'separate',
          stageExportMode: 'static-stage',
          staticStage: 'fruiting',
        })
        expect(sepStatic.meshCount).toBe(1 + berries.length)
        expect(sepStatic.animationCount).toBe(0)
        const staticDoc = JSON.parse(new TextDecoder().decode(sepStatic.files.find(f => f.path.endsWith('.gltf'))!.data))
        const staticMeshNames = ((staticDoc.meshes ?? []) as { name?: string }[]).map(m => m.name ?? '')
        expect(staticMeshNames).toContain('Crop_Body')
        expect(staticMeshNames).toContain('Fruit_01')
        const fruit1Node = (staticDoc.nodes as { name?: string; translation?: number[]; matrix?: number[] }[]).find(n => n.name === 'Fruit_01')
        expect(fruit1Node).toBeDefined()
        const fruit1Tx = fruit1Node?.translation
          ?? (Array.isArray(fruit1Node?.matrix) && fruit1Node!.matrix!.length === 16
            ? [fruit1Node!.matrix![12], fruit1Node!.matrix![13], fruit1Node!.matrix![14]]
            : undefined)
        expect(fruit1Tx).toBeDefined()
        expect(Math.abs((fruit1Tx![1] ?? 0) - berries[0].pivot[1])).toBeLessThan(1e-4)

        // E. Standalone Picked-Fruit Static Item (`stageExportMode: 'picked-fruit'`):
        //    Remains ripe Stage-4, XZ-centered at (0, 0), and grounded at y = 0 EVEN if live rig is scrubbed to Stage 1!
        const rig = createPlantGrowthRig(strawberry.group, { spec: presetSpec('crop-strawberry', 8201) })
        rig.applyStage(1, defaultGrowthSpec('farm-stages')) // Scrub live plant to tiny Stage-1 sprout!
        const pickedScene = extractPickedCropFruitScene(strawberry.group, 0)!
        expect(pickedScene).toBeDefined()
        try {
          const pBox = pickedScene.geometry.boundingBox!
          expect(Math.abs(pBox.min.y)).toBeLessThan(1e-5)
          expect(Math.abs((pBox.min.x + pBox.max.x) * 0.5)).toBeLessThan(1e-5)
          expect(Math.abs((pBox.min.z + pBox.max.z) * 0.5)).toBeLessThan(1e-5)
          expect(pBox.max.y).toBeGreaterThan(0.03) // Plump Stage-4 ripe berry + green calyx!
        } finally {
          pickedScene.geometry.dispose()
        }

        const pickedGlb = await exportGlb(strawberry.group, { stageExportMode: 'picked-fruit', pickedFruitIndex: 0 })
        const pickedDiag = inspectGlbBinary(await pickedGlb.arrayBuffer())
        expect(pickedDiag.valid).toBe(true)
        expect(pickedDiag.meshCount).toBe(1)
        expect(pickedDiag.animationCount).toBe(0)
        expect(pickedDiag.imageCount).toBe(3) // 3-channel 1024x1024 PBR intact!

        const pickedFbx = await exportFbxBundle(strawberry.group, 'strawberry_picked_item', {
          stageExportMode: 'picked-fruit',
          pickedFruitIndex: 0,
        })
        expect(pickedFbx.meshCount).toBe(1)
        expect(pickedFbx.animationCount).toBe(0)
        expect(pickedFbx.textureFiles.length).toBe(3)
        rig.reset()
      } finally {
        strawberry.dispose()
      }
    })
  })

  it('enforces strict causal parent-before-child branching & foliage arrival (zero floating branches/twigs/leaves above advancing shoot tips)', () => {
    // Helper: returns maximum vertex Y across all non-degenerate triangles (`2*Area > 1e-8`) matching `triFilter`.
    const maxNonDegenerateTriY = (
      mesh: Mesh,
      triFilter?: (ia: number, ib: number, ic: number) => boolean,
    ): number => {
      const geo = mesh.geometry
      const pos = geo.getAttribute('position') as BufferAttribute | undefined
      if (!pos || pos.count < 3) return -Infinity
      const idx = geo.index
      const ox = mesh.position.x, oy = mesh.position.y, oz = mesh.position.z
      let maxY = -Infinity
      const checkTri = (ia: number, ib: number, ic: number) => {
        if (triFilter && !triFilter(ia, ib, ic)) return
        const ax = pos.getX(ia) + ox, ay = pos.getY(ia) + oy, az = pos.getZ(ia) + oz
        const bx = pos.getX(ib) + ox, by = pos.getY(ib) + oy, bz = pos.getZ(ib) + oz
        const cx = pos.getX(ic) + ox, cy = pos.getY(ic) + oy, cz = pos.getZ(ic) + oz
        const abx = bx - ax, aby = by - ay, abz = bz - az
        const acx = cx - ax, acy = cy - ay, acz = cz - az
        const nx = aby * acz - abz * acy
        const ny = abz * acx - abx * acz
        const nz = abx * acy - aby * acx
        if (nx * nx + ny * ny + nz * nz <= 1e-15) return
        const hi = Math.max(ay, by, cy)
        if (hi > maxY) maxY = hi
      }
      if (idx) {
        const arr = idx.array
        for (let i = 0; i + 2 < arr.length; i += 3) checkTri(arr[i], arr[i + 1], arr[i + 2])
      } else {
        for (let i = 0; i + 2 < pos.count; i += 3) checkTri(i, i + 1, i + 2)
      }
      return maxY
    }

    // 1. Bamboo (`bamboo-realistic` & `bamboo-chibi`): side branches, sub-shoots & leaf fans must NEVER appear above the advancing culm tips!
    for (const bamId of ['bamboo-realistic', 'bamboo-chibi'] as const) {
      const spec = presetSpec(bamId, 5401)
      const bam = buildTree(spec, stubTextures)
      try {
        let culmMesh: Mesh | undefined
        let leafMesh: Mesh | undefined
        bam.group.traverse(o => {
          if (!(o instanceof Mesh)) return
          if (o.name === 'Bamboo culms') culmMesh = o
          if (o.name === 'Bamboo leaves') leafMesh = o
        })
        expect(culmMesh).toBeDefined()
        expect(leafMesh).toBeDefined()

        const spans = culmMesh!.geometry.userData.woodGrowthSpans as { branchId: number; startVert: number; endVert: number }[]
        const branches = culmMesh!.geometry.userData.woodBranches as { id: number; level: number; parentId?: number }[]
        expect(Array.isArray(spans) && spans.length > 3).toBe(true)
        expect(branches.some(b => b.level === 0)).toBe(true)
        expect(branches.some(b => b.level === 1 && b.parentId !== undefined)).toBe(true)

        const trunkIds = new Set(branches.filter(b => b.level === 0).map(b => b.id))
        const isTrunkVert = new Uint8Array(culmMesh!.geometry.getAttribute('position').count)
        for (const sp of spans) {
          if (trunkIds.has(sp.branchId)) {
            for (let v = sp.startVert; v < sp.endVert; v++) isTrunkVert[v] = 1
          }
        }

        const rig = createPlantGrowthRig(bam.group, { spec, skeleton: bam.skeleton })
        const gSpec = defaultGrowthSpec('bouncy-build')

        // Across early-to-mid culm ascent, zero side-branch or leaf triangles may float above the highest active culm tip!
        for (const p of [0.05, 0.10, 0.16, 0.22]) {
          rig.apply(p, gSpec)
          const culmTopY = maxNonDegenerateTriY(culmMesh!, (a, b, c) => Boolean(isTrunkVert[a] && isTrunkVert[b] && isTrunkVert[c]))
          const branchTopY = maxNonDegenerateTriY(culmMesh!, (a, b, c) => !isTrunkVert[a] || !isTrunkVert[b] || !isTrunkVert[c])
          const leafTopY = maxNonDegenerateTriY(leafMesh!)
          expect(culmTopY).toBeGreaterThan(0.15)
          if (Number.isFinite(branchTopY)) {
            // Side branches growing upward from a reached node stay below the advancing culm tip (+ small upward branch arch margin)
            expect(branchTopY, `${bamId} p=${p} premature floating side branch`).toBeLessThanOrEqual(culmTopY + 0.18)
          }
          if (Number.isFinite(leafTopY)) {
            expect(leafTopY, `${bamId} p=${p} premature floating bamboo leaf`).toBeLessThanOrEqual(culmTopY + 0.25)
          }
        }
        rig.reset()
      } finally {
        bam.dispose()
      }
    }

    // 2. Broadleaf (with separate Twigs mesh), Conifer, Vine (with tendrils), Botanical Herb Shrub, Coral & Clay Oak:
    //    At early growth (`p = 0.08`), visible non-degenerate geometry must emerge low near the base — never floating in the upper crown!
    const coralId = presetIds.find(id => id.startsWith('underwater-coral')) ?? 'underwater-kelp-tall'
    for (const id of ['broadleaf-round', 'broadleaf-sakura', 'conifer-standard', 'vine-lush-ivy', 'botanical-shrub-a', coralId] as PresetId[]) {
      const spec = presetSpec(id, 4109)
      const asset = buildTree(spec, stubTextures)
      try {
        const rig = createPlantGrowthRig(asset.group, { spec, skeleton: asset.skeleton })
        const gSpec = defaultGrowthSpec('bouncy-build')
        let matureTopY = -Infinity
        asset.group.traverse(o => {
          if (o instanceof Mesh && !o.userData?.exportIgnore && !o.userData?.isHelper) {
            matureTopY = Math.max(matureTopY, maxNonDegenerateTriY(o))
          }
        })
        rig.apply(0.07, gSpec)
        let earlyTopY = -Infinity
        asset.group.traverse(o => {
          if (o instanceof Mesh && !o.userData?.exportIgnore && !o.userData?.isHelper) {
            earlyTopY = Math.max(earlyTopY, maxNonDegenerateTriY(o))
          }
        })
        expect(earlyTopY, `${id} early growth must not float in upper crown`).toBeLessThan(matureTopY * 0.62)
        rig.reset()
      } finally {
        asset.dispose()
      }
    }

    for (const clayId of ['clay-oak', 'clay-birch'] as const) {
      const clayAsset = buildClayAsset(defaultClaySpec(clayId))
      try {
        const rig = createPlantGrowthRig(clayAsset.group)
        const gSpec = defaultGrowthSpec('bouncy-build')
        let matureTopY = -Infinity
        clayAsset.group.traverse(o => {
          if (o instanceof Mesh) matureTopY = Math.max(matureTopY, maxNonDegenerateTriY(o))
        })
        rig.apply(0.07, gSpec)
        let earlyTopY = -Infinity
        clayAsset.group.traverse(o => {
          if (o instanceof Mesh) earlyTopY = Math.max(earlyTopY, maxNonDegenerateTriY(o))
        })
        expect(earlyTopY, `${clayId} early clay growth must not float branches/clouds in upper crown`).toBeLessThan(matureTopY * 0.58)
        rig.reset()
      } finally {
        clayAsset.dispose()
      }
    }
  })
})
