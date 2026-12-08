import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  Box3, BoxGeometry, BufferAttribute, BufferGeometry, DataTexture, DoubleSide,
  FrontSide, Group, InstancedMesh, LOD, Matrix4, Mesh, MeshStandardMaterial, PlaneGeometry,
  RGBAFormat, SRGBColorSpace, Texture, Vector3,
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { inferCategoryFromTree } from '../src/assembly/spec'
import { classifyPresetId, inferTreeEcoCategory } from '../src/ecology'
import { exportFbxBundle, exportGlb, exportSplitGltfBundle, inspectGlbExport } from '../src/export-glb'
import { buildTree } from '../src/tree/assemble'
import { lodPresets, optimizeAt } from '../src/tree/optimize'
import {
  defaultVine, parseTreeSpec, presetIds, presetSpec, treeKinds,
  vineGrowthModes, vineHostPresetKinds, vineStyles, type PresetId,
} from '../src/tree/spec'
import { analyzeArchitecturalHost, buildVine } from '../src/tree/vine'
import {
  buildHostMeshIndexFromBuffers, buildHostMeshIndexFromObject, buildVinePreviewHost,
} from '../src/tree/vine-host'
import { GlbHostImportError, parseHostGlbArrayBuffer } from '../src/tree/vine-host-import'
import { getVineTexture, vineTextureKeys, waitVineTextures } from '../src/tree/vine-textures'
import {
  addVineStrand, cloneVinePaths, deleteVineControlPoint, insertVineControlPoint, materializeVinePaths,
  removeVineStrand, updateVineControlPoint,
} from '../src/tree/vine-path-edit'
import { buildVineWallHost } from '../src/tree/vine-wall'

const vinePresetIds: PresetId[] = [
  'vine-lush-ivy',
  'vine-mixed-creeper',
  'vine-sparse-tendril',
  'vine-architectural-ivy',
  'vine-gable-drape',
  'vine-wall-creeper',
]

const legacyTextures = {
  leaf: new Texture(), needle: new Texture(), drape: new Texture(), palm: new Texture(),
  bamboo: new Texture(), lotusLeaf: new Texture(), lotusPetal: new Texture(), grass: new Texture(), fern: new Texture(),
}

function toArrayBuffer(buf: Uint8Array): ArrayBuffer {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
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
  const prevSelf = g.self
  const prevFileReader = g.FileReader
  const prevOffscreen = g.OffscreenCanvas
  const prevImageData = g.ImageData
  if (typeof prevSelf === 'undefined') {
    g.self = globalThis
  }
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

function buildTestBoxGlb(opts: {
  nanVertexIndices?: number[]
  allNan?: boolean
  extraAllNanMesh?: boolean
  scaleY?: number
} = {}): ArrayBuffer {
  const box = new BoxGeometry(1, opts.scaleY ?? 1, 1)
  const posAttr = box.getAttribute('position') as BufferAttribute
  const pos = new Float32Array(posAttr.array as Float32Array)
  if (opts.allNan) {
    pos.fill(Number.NaN)
  } else if (opts.nanVertexIndices) {
    for (const vi of opts.nanVertexIndices) {
      pos[vi * 3] = Number.NaN
      pos[vi * 3 + 1] = Number.NaN
      pos[vi * 3 + 2] = Number.NaN
    }
  }
  const idxAttr = box.getIndex()!
  const idx = new Uint16Array(idxAttr.array as Uint16Array)
  box.dispose()

  const posBytes = new Uint8Array(pos.buffer)
  const idxBytes = new Uint8Array(idx.buffer)
  const nanPos = new Float32Array(9).fill(Number.NaN)
  const nanBytes = new Uint8Array(nanPos.buffer)

  const extra = opts.extraAllNanMesh ? nanBytes.byteLength : 0
  const rawBinLen = posBytes.byteLength + idxBytes.byteLength + extra
  const binPad = (4 - (rawBinLen % 4)) % 4
  const binLen = rawBinLen + binPad
  const binBuf = new Uint8Array(binLen)
  binBuf.set(posBytes, 0)
  binBuf.set(idxBytes, posBytes.byteLength)
  if (opts.extraAllNanMesh) {
    binBuf.set(nanBytes, posBytes.byteLength + idxBytes.byteLength)
  }

  let minX = Infinity, minY = Infinity, minZ = Infinity
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let i = 0; i < pos.length; i += 3) {
    if (Number.isFinite(pos[i])) {
      minX = Math.min(minX, pos[i]); maxX = Math.max(maxX, pos[i])
      minY = Math.min(minY, pos[i + 1]); maxY = Math.max(maxY, pos[i + 1])
      minZ = Math.min(minZ, pos[i + 2]); maxZ = Math.max(maxZ, pos[i + 2])
    }
  }
  if (!Number.isFinite(minX)) {
    minX = minY = minZ = -0.5
    maxX = maxY = maxZ = 0.5
  }

  const gltf: Record<string, unknown> = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: opts.extraAllNanMesh ? [0, 1] : [0] }],
    nodes: opts.extraAllNanMesh
      ? [{ name: 'ProbeNode', mesh: 0 }, { name: 'BadNanNode', mesh: 1 }]
      : [{ name: 'ProbeNode', mesh: 0 }],
    meshes: opts.extraAllNanMesh
      ? [
          { primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] },
          { primitives: [{ attributes: { POSITION: 2 } }] },
        ]
      : [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    buffers: [{ byteLength: binLen }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength, target: 34962 },
      { buffer: 0, byteOffset: posBytes.byteLength, byteLength: idxBytes.byteLength, target: 34963 },
      ...(opts.extraAllNanMesh
        ? [{ buffer: 0, byteOffset: posBytes.byteLength + idxBytes.byteLength, byteLength: nanBytes.byteLength, target: 34962 }]
        : []),
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: posAttr.count, type: 'VEC3', min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
      { bufferView: 1, componentType: 5123, count: idxAttr.count, type: 'SCALAR' },
      ...(opts.extraAllNanMesh
        ? [{ bufferView: 2, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 1] }]
        : []),
    ],
  }

  const jsonRaw = new TextEncoder().encode(JSON.stringify(gltf))
  const jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4
  const jsonLen = jsonRaw.byteLength + jsonPad
  const totalLen = 12 + 8 + jsonLen + 8 + binLen
  const out = new Uint8Array(totalLen)
  const dv = new DataView(out.buffer)
  dv.setUint32(0, 0x46546c67, true)
  dv.setUint32(4, 2, true)
  dv.setUint32(8, totalLen, true)
  dv.setUint32(12, jsonLen, true)
  dv.setUint32(16, 0x4e4f534a, true)
  out.set(jsonRaw, 20)
  out.fill(0x20, 20 + jsonRaw.byteLength, 20 + jsonLen)
  const binHdr = 20 + jsonLen
  dv.setUint32(binHdr, binLen, true)
  dv.setUint32(binHdr + 4, 0x004e4942, true)
  out.set(binBuf, binHdr + 8)
  return out.buffer
}

function assertCleanGeometry(geo: BufferGeometry, label: string): void {
  const pos = geo.getAttribute('position') as BufferAttribute | undefined
  const nor = geo.getAttribute('normal') as BufferAttribute | undefined
  const uv = geo.getAttribute('uv') as BufferAttribute | undefined
  expect(pos, `${label} position`).toBeDefined()
  expect(nor, `${label} normal`).toBeDefined()
  expect(uv, `${label} uv`).toBeDefined()
  expect(geo.getAttribute('aCenter'), `${label} no aCenter`).toBeUndefined()
  expect(geo.getAttribute('aCorner'), `${label} no aCorner`).toBeUndefined()
  expect(pos!.count).toBeGreaterThan(0)
  for (let i = 0; i < pos!.array.length; i++) {
    expect(Number.isFinite(pos!.array[i]), `${label} finite pos`).toBe(true)
  }
  for (let i = 0; i < nor!.count; i++) {
    const len = Math.hypot(nor!.getX(i), nor!.getY(i), nor!.getZ(i))
    expect(len, `${label} unit normal ${i}`).toBeGreaterThan(0.95)
    expect(len, `${label} unit normal ${i}`).toBeLessThan(1.05)
  }
  for (let i = 0; i < uv!.array.length; i++) {
    expect(Number.isFinite(uv!.array[i]), `${label} finite uv`).toBe(true)
  }
}

describe('R3 Climbing Vine Core Engine (M4a)', () => {
  it('registers vine kind & 6 presets, classifies as vine, and round-trips parseTreeSpec', () => {
    expect(treeKinds).toContain('vine')
    expect(vineStyles).toContain('ivy-cascade')
    expect(vineGrowthModes).toEqual(['climb', 'drape', 'both'])
    expect(vineHostPresetKinds).toContain('timber-facade')
    expect(vinePresetIds).toHaveLength(6)
    for (const id of vinePresetIds) {
      expect(presetIds).toContain(id)
      const spec = presetSpec(id)
      expect(spec.kind).toBe('vine')
      expect(spec.vine).toBeDefined()
      expect(classifyPresetId(id)).toBe('vine')
      expect(inferTreeEcoCategory(spec, id)).toBe('vine')
      expect(inferTreeEcoCategory(spec)).toBe('vine')
      expect(inferCategoryFromTree(spec)).toBe('vine')

      const roundTripped = parseTreeSpec(JSON.parse(JSON.stringify(spec)))
      expect(roundTripped).toEqual(spec)
    }

    // Custom paths (legacy omitted role vs architectural explicit role) & invalid hex/clamping round-trip
    const customSpec = presetSpec('vine-mixed-creeper')
    customSpec.vine!.paths = [
      { id: 1, controlPoints: [[0.2, 0.05, 0.2], [0.25, 1.2, -0.1], [-0.2, 2.3, 0.15]], radiusScale: 1.15 },
    ]
    const parsedCustom = parseTreeSpec(JSON.parse(JSON.stringify(customSpec)))
    expect(parsedCustom.vine!.paths).toEqual(customSpec.vine!.paths)
    expect('role' in parsedCustom.vine!.paths[0]).toBe(false)

    const archPaths = cloneVinePaths([
      { id: 1, controlPoints: [[0, 3.5, 0.3], [-1.2, 2.2, 0.26]], role: 'drape', autoGenerated: true },
      { id: 2, controlPoints: [[1.3, 0.05, 0.26], [1.2, 1.9, 0.26]], role: 'climb', autoGenerated: false },
      { id: 3, controlPoints: [[0, 0.1, 0.2], [0, 1.5, 0.2]] },
    ])
    expect(archPaths[0].role).toBe('drape')
    expect(archPaths[1].role).toBe('climb')
    expect('role' in archPaths[2]).toBe(false)

    const parsedArchPaths = parseTreeSpec({
      ...presetSpec('vine-architectural-ivy'),
      vine: {
        ...presetSpec('vine-architectural-ivy').vine!,
        paths: archPaths,
      },
    })
    expect(parsedArchPaths.vine!.paths[0].role).toBe('drape')
    expect(parsedArchPaths.vine!.paths[1].role).toBe('climb')
    expect('role' in parsedArchPaths.vine!.paths[2]).toBe(false)

    const clamped = parseTreeSpec({
      schemaVersion: 2,
      kind: 'vine',
      vine: {
        ...defaultVine,
        leafSparsity: 4.5,
        flowerDensity: -2,
        strandCount: 99,
        drapeLength: 4.2,
        layerDepth: 9.9,
        crownAccent: -0.5,
        growthMode: 'invalid-mode' as never,
        avoidOpenings: false,
        flowerColor: 'not-a-hex',
        paths: [{ id: 1, controlPoints: [[0, 0, 0]] }], // < 2 pts -> dropped
      },
    })
    expect(clamped.vine!.leafSparsity).toBe(1)
    expect(clamped.vine!.flowerDensity).toBe(0)
    expect(clamped.vine!.strandCount).toBe(6)
    expect(clamped.vine!.drapeLength).toBe(1)
    expect(clamped.vine!.layerDepth).toBe(1.5)
    expect(clamped.vine!.crownAccent).toBe(0)
    expect(clamped.vine!.growthMode).toBe(defaultVine.growthMode)
    expect(clamped.vine!.avoidOpenings).toBe(false)
    expect(clamped.vine!.flowerColor).toBe(defaultVine.flowerColor)
    expect(clamped.vine!.paths).toEqual([])
  })

  it('loads vine 2x2 textures cleanly in Node with rawRgba metadata', async () => {
    await waitVineTextures()
    for (const key of vineTextureKeys) {
      const tex = getVineTexture(key)
      expect(tex).toBeDefined()
      expect(tex.userData.rawRgba).toBeDefined()
      expect(tex.userData.rawRgba.width).toBe(4)
      expect(tex.userData.rawRgba.height).toBe(4)
    }
  })

  it('HostMeshIndex computes accurate closestPoint/raycast across closed, DoubleSide, InstancedMesh, LOD & woody trees', () => {
    // 1. Closed box
    const boxMesh = new Mesh(new BoxGeometry(1, 2, 1), new MeshStandardMaterial())
    boxMesh.position.set(0, 1, 0)
    const boxIndex = buildHostMeshIndexFromObject(boxMesh, new Matrix4())
    expect(boxIndex.triangleCount).toBe(12)

    const hitOut = boxIndex.closestPoint(new Vector3(0.9, 1.0, 0))
    expect(hitOut).toBeDefined()
    expect(hitOut!.point.x).toBeCloseTo(0.5, 3)
    expect(hitOut!.normal.x).toBeCloseTo(1, 3)

    // Slightly penetrated query on closed mesh still pushes outward (+X)
    const hitIn = boxIndex.closestPoint(new Vector3(0.42, 1.0, 0))
    expect(hitIn).toBeDefined()
    expect(hitIn!.point.x).toBeCloseTo(0.5, 3)
    expect(hitIn!.normal.x).toBeCloseTo(1, 3)

    const rayHit = boxIndex.raycast(new Vector3(2, 1, 0), new Vector3(-1, 0, 0), 5)
    expect(rayHit).toBeDefined()
    expect(rayHit!.point.x).toBeCloseTo(0.5, 3)
    expect(rayHit!.normal.x).toBeCloseTo(1, 3)

    // 2. Open DoubleSide shell flips normal toward approaching side
    const plane = new Mesh(
      new PlaneGeometry(2, 2),
      new MeshStandardMaterial({ side: DoubleSide }),
    )
    const planeIdx = buildHostMeshIndexFromObject(plane, new Matrix4())
    const frontHit = planeIdx.closestPoint(new Vector3(0, 0, 0.5))
    const backHit = planeIdx.closestPoint(new Vector3(0, 0, -0.5))
    expect(frontHit!.normal.z).toBeCloseTo(1, 3)
    expect(backHit!.normal.z).toBeCloseTo(-1, 3)

    // 3. InstancedMesh + THREE.LOD (levels[0] only) + woody roleFilter
    const inst = new InstancedMesh(new BoxGeometry(0.4, 0.4, 0.4), new MeshStandardMaterial(), 2)
    inst.setMatrixAt(0, new Matrix4().makeTranslation(-1, 0.2, 0))
    inst.setMatrixAt(1, new Matrix4().makeTranslation(1, 0.2, 0))
    const instIdx = buildHostMeshIndexFromObject(inst, new Matrix4())
    expect(instIdx.triangleCount).toBe(24)
    expect(instIdx.closestPoint(new Vector3(1.5, 0.2, 0))!.point.x).toBeCloseTo(1.2, 3)

    const lod = new LOD()
    const lod0 = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial())
    const lod1 = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial())
    lod1.userData.isDistantLod = true
    lod.addLevel(lod0, 0)
    lod.addLevel(lod1, 20)
    expect(buildHostMeshIndexFromObject(lod, new Matrix4()).triangleCount).toBe(12)

    const treeGroup = new Group()
    treeGroup.userData.spec = { kind: 'broadleaf' }
    const wood = new Mesh(new BoxGeometry(0.4, 2, 0.4), new MeshStandardMaterial())
    wood.userData.role = 'wood'
    const foliage = new Mesh(new PlaneGeometry(2, 2), new MeshStandardMaterial({ side: DoubleSide }))
    foliage.userData.role = 'foliage'
    treeGroup.add(wood, foliage)
    const treeWoodIndex = buildHostMeshIndexFromObject(treeGroup, new Matrix4())
    expect(treeWoodIndex.triangleCount).toBe(12)

    // 4. Direct buffers builder + negative/NaN bounds & InstancedMesh(count=0)
    const bufIdx = buildHostMeshIndexFromBuffers(
      new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    )
    expect(bufIdx.triangleCount).toBe(1)
    expect(bufIdx.closestPoint(new Vector3(0.2, 0.2, 0.5), -1)).toBeUndefined()
    expect(bufIdx.closestPoint(new Vector3(0.2, 0.2, 0.5), Number.NaN)).toBeUndefined()
    expect(bufIdx.closestPoint(new Vector3(Number.NaN, 0, 0))).toBeUndefined()
    expect(bufIdx.raycast(new Vector3(Number.NaN, 0, 0), new Vector3(0, 1, 0))).toBeUndefined()
    expect(bufIdx.raycast(new Vector3(0.2, 0.2, 1), new Vector3(0, Number.NaN, -1))).toBeUndefined()
    expect(bufIdx.raycast(new Vector3(0.2, 0.2, 1), new Vector3(0, 0, -1), -1)).toBeUndefined()
    expect(bufIdx.raycast(new Vector3(0.2, 0.2, 1), new Vector3(0, 0, -1), Number.NaN)).toBeUndefined()

    const emptyInst = new InstancedMesh(new BoxGeometry(0.4, 0.4, 0.4), new MeshStandardMaterial(), 0)
    const emptyInstIdx = buildHostMeshIndexFromObject(emptyInst, new Matrix4())
    expect(emptyInstIdx.triangleCount).toBe(0)
    expect(emptyInstIdx.closestPoint(new Vector3(0, 0, 0))).toBeUndefined()
  })

  it('parseHostGlbArrayBuffer handles valid fixtures, textured GLB round-trips, and all 7 error codes', async () => {
    const fixturesDir = path.resolve(process.cwd(), 'scripts/e2e/fixtures')
    const fixtures = new Map<string, Buffer>(
      fs.readdirSync(fixturesDir).map(name => [name, fs.readFileSync(path.join(fixturesDir, name))]),
    )

    for (const validName of ['valid-pillar-host.glb', 'valid-wall-host.glb', 'valid-cube-embedded.gltf']) {
      const buf = toArrayBuffer(fixtures.get(validName)!)
      const res = await parseHostGlbArrayBuffer(buf, validName)
      expect(res.meshCount).toBeGreaterThanOrEqual(1)
      expect(res.triangleCount).toBeGreaterThan(0)
      expect(res.bounds.min.y).toBeCloseTo(0, 3)
      const center = res.bounds.getCenter(new Vector3())
      expect(Math.abs(center.x)).toBeLessThan(1e-3)
      expect(Math.abs(center.z)).toBeLessThan(1e-3)
      res.group.traverse(o => {
        if (o instanceof Mesh) {
          expect(o.castShadow).toBe(true)
          expect(o.receiveShadow).toBe(true)
          expect(o.userData.isGlbHost).toBe(true)
        }
      })
    }

    // Textured GLB round-trip via exportGlb
    const texBytes = new Uint8Array(4 * 4 * 4).fill(200)
    const dataTex = new DataTexture(texBytes, 4, 4, RGBAFormat)
    dataTex.colorSpace = SRGBColorSpace
    dataTex.needsUpdate = true
    const texturedHost = new Mesh(
      new BoxGeometry(1, 2, 1),
      new MeshStandardMaterial({ map: dataTex }),
    )
    texturedHost.position.set(2, 5, -3)
    const exportedBuf = await withNodeExportShims(async () => {
      const blob = await exportGlb(texturedHost, { mode: 'merged' })
      return blob.arrayBuffer()
    })
    const reimported = await parseHostGlbArrayBuffer(exportedBuf, 'textured-host.glb')
    expect(reimported.meshCount).toBe(1)
    expect(reimported.bounds.min.y).toBeCloseTo(0, 3)
    const reCenter = reimported.bounds.getCenter(new Vector3())
    expect(Math.abs(reCenter.x)).toBeLessThan(1e-3)
    expect(Math.abs(reCenter.z)).toBeLessThan(1e-3)

    // All 7 error codes
    const expectCode = async (buf: ArrayBuffer, name: string, code: string) => {
      let caught: unknown
      try {
        await parseHostGlbArrayBuffer(buf, name)
      } catch (e) {
        caught = e
      }
      expect(caught).toBeInstanceOf(GlbHostImportError)
      expect((caught as GlbHostImportError).code).toBe(code)
    }

    await expectCode(toArrayBuffer(fixtures.get('wrong-ext.txt')!), 'wrong-ext.txt', 'INVALID_EXTENSION')
    await expectCode(toArrayBuffer(fixtures.get('empty-zero.glb')!), 'empty-zero.glb', 'EMPTY_FILE')
    await expectCode(toArrayBuffer(fixtures.get('corrupt-truncated.glb')!), 'corrupt-truncated.glb', 'CORRUPT_GLB_HEADER')
    await expectCode(toArrayBuffer(fixtures.get('corrupt-bad-magic.glb')!), 'corrupt-bad-magic.glb', 'CORRUPT_GLB_HEADER')
    await expectCode(new TextEncoder().encode('{bad json').buffer, 'bad.gltf', 'INVALID_GLTF_JSON')
    await expectCode(toArrayBuffer(fixtures.get('external-uri.gltf')!), 'external-uri.gltf', 'EXTERNAL_URI_UNSUPPORTED')
    await expectCode(toArrayBuffer(fixtures.get('degenerate-empty-mesh.glb')!), 'degenerate-empty-mesh.glb', 'NO_VALID_MESH')

    // DECODE_FAILED: valid glTF 2.0 JSON referencing nonexistent accessor/bufferView
    const brokenDecode = new TextEncoder().encode(JSON.stringify({
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 99 } }] }],
    })).buffer
    await expectCode(brokenDecode, 'broken-decode.gltf', 'DECODE_FAILED')

    // Additional adversarial glTF / GLB edge cases
    const mkEmbeddedGltf = (opts: {
      version?: string
      mode?: number
      positions: number[]
      indices?: number[]
      byteStride?: number
      extra?: Record<string, unknown>
    }): ArrayBuffer => {
      const posBytes = new Uint8Array(new Float32Array(opts.positions).buffer)
      const idxBytes = opts.indices ? new Uint8Array(new Uint16Array(opts.indices).buffer) : new Uint8Array(0)
      const combined = new Uint8Array(posBytes.length + idxBytes.length)
      combined.set(posBytes, 0)
      if (idxBytes.length) combined.set(idxBytes, posBytes.length)
      const b64 = Buffer.from(combined).toString('base64')
      const min = [0, 0, 0], max = [1, 1, 1]
      const json: Record<string, unknown> = {
        asset: { version: opts.version ?? '2.0' },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0 }],
        buffers: [{ uri: `data:application/octet-stream;base64,${b64}`, byteLength: combined.byteLength }],
        bufferViews: [
          { buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength, ...(opts.byteStride ? { byteStride: opts.byteStride } : {}) },
          ...(idxBytes.length ? [{ buffer: 0, byteOffset: posBytes.byteLength, byteLength: idxBytes.byteLength }] : []),
        ],
        accessors: [
          {
            bufferView: 0,
            componentType: 5126,
            count: opts.byteStride ? Math.floor(posBytes.byteLength / opts.byteStride) : Math.floor(opts.positions.length / 3),
            type: 'VEC3',
            min,
            max,
          },
          ...(opts.indices ? [{ bufferView: 1, componentType: 5123, count: opts.indices.length, type: 'SCALAR' }] : []),
        ],
        meshes: [{
          primitives: [{
            attributes: { POSITION: 0 },
            ...(opts.indices ? { indices: 1 } : {}),
            ...(opts.mode !== undefined ? { mode: opts.mode } : {}),
          }],
        }],
        ...(opts.extra ?? {}),
      }
      return new TextEncoder().encode(JSON.stringify(json)).buffer
    }

    // Collinear zero-area triangle -> NO_VALID_MESH
    await expectCode(
      mkEmbeddedGltf({ positions: [0, 0, 0, 1, 0, 0, 2, 0, 0] }),
      'collinear.gltf',
      'NO_VALID_MESH',
    )
    // Out-of-bounds index buffer -> NO_VALID_MESH
    await expectCode(
      mkEmbeddedGltf({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 99] }),
      'oob-index.gltf',
      'NO_VALID_MESH',
    )
    // POINTS (mode: 0) and LINES (mode: 1) -> NO_VALID_MESH (non-triangle primitives)
    await expectCode(
      mkEmbeddedGltf({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], mode: 0 }),
      'points.gltf',
      'NO_VALID_MESH',
    )
    await expectCode(
      mkEmbeddedGltf({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], mode: 1 }),
      'lines.gltf',
      'NO_VALID_MESH',
    )
    // glTF 1.0 -> INVALID_GLTF_JSON
    await expectCode(
      mkEmbeddedGltf({ version: '1.0', positions: [0, 0, 0, 1, 0, 0, 0, 1, 0] }),
      'legacy-1.gltf',
      'INVALID_GLTF_JSON',
    )
    // External images[].uri -> EXTERNAL_URI_UNSUPPORTED
    await expectCode(
      mkEmbeddedGltf({
        positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
        extra: { images: [{ uri: 'textures/albedo.png' }] },
      }),
      'external-image.gltf',
      'EXTERNAL_URI_UNSUPPORTED',
    )
    // Unsupported Draco extension (extensionsRequired + primitive extension) -> DECODE_FAILED
    await expectCode(
      mkEmbeddedGltf({
        positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
        extra: { extensionsRequired: ['KHR_draco_mesh_compression'] },
      }),
      'draco-req.gltf',
      'DECODE_FAILED',
    )
    const dracoPrim = JSON.stringify({
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      buffers: [{ uri: 'data:application/octet-stream;base64,AAAA', byteLength: 3 }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 3 }],
      accessors: [{ componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 1] }],
      meshes: [{
        primitives: [{
          attributes: { POSITION: 0 },
          extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 0 } } },
        }],
      }],
    })
    await expectCode(new TextEncoder().encode(dracoPrim).buffer, 'draco-prim.gltf', 'DECODE_FAILED')
    // InterleavedBufferAttribute (byteStride=16) with NaN vertex + valid triangle survives cleanly with finite geometry
    const interleavedBuf = mkEmbeddedGltf({
      byteStride: 16,
      positions: [
        0, 0, 0, 0,
        1, 0, 0, 0,
        0, 1, 0, 0,
        Number.NaN, 0, 0, 0,
      ],
      indices: [0, 1, 2, 0, 1, 3],
    })
    const interleavedRes = await parseHostGlbArrayBuffer(interleavedBuf, 'interleaved-nan.gltf')
    expect(interleavedRes.meshCount).toBe(1)
    expect(interleavedRes.warnings.length).toBeGreaterThan(0)
    interleavedRes.group.traverse(o => {
      if (o instanceof Mesh) {
        expect(o.userData.isGlbHost).toBe(true)
        const pos = o.geometry.getAttribute('position')
        const nor = o.geometry.getAttribute('normal')
        expect(pos).toBeDefined()
        expect(nor).toBeDefined()
        for (let i = 0; i < pos.count; i++) {
          expect(Number.isFinite(pos.getX(i) + pos.getY(i) + pos.getZ(i))).toBe(true)
          const nLen = Math.hypot(nor.getX(i), nor.getY(i), nor.getZ(i))
          expect(nLen).toBeGreaterThan(0.95)
          expect(nLen).toBeLessThan(1.05)
        }
      }
    })
  })

  it('buildVineWallHost builds clean neutral-named masonry wall with Mat_Wall_Stone surviving excludeDecorations GLB export', async () => {
    const wall = buildVineWallHost()
    try {
      const size = wall.bounds.getSize(new Vector3())
      const center = wall.bounds.getCenter(new Vector3())
      expect(size.x).toBeGreaterThan(3.3)
      expect(size.x).toBeLessThan(3.8)
      expect(size.y).toBeCloseTo(2.6, 1)
      expect(size.z).toBeGreaterThan(0.48)
      expect(wall.bounds.min.y).toBeCloseTo(0, 4)
      expect(Math.abs(center.x)).toBeLessThan(1e-3)
      expect(Math.abs(center.z)).toBeLessThan(1e-3)
      expect(wall.triangleCount).toBeGreaterThan(200)

      wall.group.traverse(o => {
        expect(o.name).not.toMatch(/stone|rock|pebble|ground/i)
        if (o instanceof Mesh) {
          assertCleanGeometry(o.geometry, o.name)
          expect((o.material as MeshStandardMaterial).name).toBe('Mat_Wall_Stone')
        }
      })

      const info = inspectGlbExport(wall.group, { mode: 'merged', excludeDecorations: true })
      expect(info.materials).toContain('Mat_Wall_Stone')
      expect(info.triangles).toBeGreaterThan(200)

      const glbBlob = await withNodeExportShims(() => exportGlb(wall.group, { mode: 'merged', excludeDecorations: true }))
      const reloaded = await new GLTFLoader().parseAsync(await glbBlob.arrayBuffer(), '')
      const matNames: string[] = []
      reloaded.scene.traverse(o => {
        if (o instanceof Mesh) {
          const m = Array.isArray(o.material) ? o.material[0] : o.material
          if (m?.name) matNames.push(m.name)
        }
      })
      expect(matNames).toContain('Mat_Wall_Stone')
    } finally {
      wall.dispose()
    }
  })

  it('buildVine is deterministic, strictly monotonic on leafSparsity & flowerDensity, and hugs host surface', () => {
    const pillar = buildVinePreviewHost('pillar', 5101)!
    try {
      const baseSpec = presetSpec('vine-lush-ivy')
      const resA = buildVine(baseSpec, { hostIndex: pillar.index })
      const resB = buildVine(baseSpec, { hostIndex: pillar.index })
      expect(resA.leafCount).toBe(resB.leafCount)
      expect(resA.flowerCount).toBe(resB.flowerCount)
      expect(resA.stemGeometry.getAttribute('position').count).toBe(resB.stemGeometry.getAttribute('position').count)
      assertCleanGeometry(resA.stemGeometry, 'vine-stem')
      if (resA.leafGeometry) assertCleanGeometry(resA.leafGeometry, 'vine-leaf')
      if (resA.flowerGeometry) assertCleanGeometry(resA.flowerGeometry, 'vine-flower')

      // Strict monotonicity of leafSparsity across [0.0, 0.25, 0.5, 0.75, 0.85, 1.0]
      const sparsities = [0.0, 0.25, 0.5, 0.75, 0.85, 1.0]
      const leafCounts = sparsities.map(s => {
        const sp = presetSpec('vine-lush-ivy')
        sp.vine!.leafSparsity = s
        const r = buildVine(sp, { hostIndex: pillar.index })
        const c = r.leafCount
        r.stemGeometry.dispose()
        r.leafGeometry?.dispose()
        r.flowerGeometry?.dispose()
        return c
      })
      expect(leafCounts[0]).toBeGreaterThan(leafCounts[1])
      expect(leafCounts[1]).toBeGreaterThan(leafCounts[2])
      expect(leafCounts[2]).toBeGreaterThan(leafCounts[3])
      expect(leafCounts[3]).toBeGreaterThan(leafCounts[4])
      expect(leafCounts[4]).toBeGreaterThan(0)
      expect(leafCounts[5]).toBe(0)

      // Strict monotonicity of flowerDensity across [0.0, 0.25, 0.5, 0.85, 1.0]
      const densities = [0.0, 0.25, 0.5, 0.85, 1.0]
      const flowerCounts = densities.map(d => {
        const sp = presetSpec('vine-mixed-creeper')
        sp.vine!.flowerDensity = d
        const r = buildVine(sp, { hostIndex: pillar.index })
        const c = r.flowerCount
        r.stemGeometry.dispose()
        r.leafGeometry?.dispose()
        r.flowerGeometry?.dispose()
        return c
      })
      expect(flowerCounts[0]).toBe(0)
      for (let i = 1; i < flowerCounts.length; i++) {
        expect(flowerCounts[i]).toBeGreaterThanOrEqual(flowerCounts[i - 1])
      }
      expect(flowerCounts[flowerCounts.length - 1]).toBeGreaterThan(0)

      // Surface clinging check at wrapTightness = 1.0
      const hugSpec = presetSpec('vine-lush-ivy')
      hugSpec.vine!.wrapTightness = 1.0
      const hugRes = buildVine(hugSpec, { hostIndex: pillar.index })
      const posAttr = hugRes.stemGeometry.getAttribute('position') as BufferAttribute
      let maxSurfDist = 0
      const probe = new Vector3()
      const sampleStep = Math.max(1, Math.floor(posAttr.count / 120))
      for (let i = 0; i < posAttr.count; i += sampleStep) {
        probe.fromBufferAttribute(posAttr, i)
        const hit = pillar.index.closestPoint(probe, 2.0)
        expect(hit).toBeDefined()
        if (hit!.distance > maxSurfDist) maxSurfDist = hit!.distance
      }
      expect(maxSurfDist).toBeLessThan(0.25)
      hugRes.stemGeometry.dispose()
      hugRes.leafGeometry?.dispose()
      hugRes.flowerGeometry?.dispose()
    } finally {
      pillar.dispose()
    }
  })

  it('assembles vine presets with LOD0-3 decimation, live alphaCutoff, and GLB/split-glTF export parity', async () => {
    const spec = presetSpec('vine-mixed-creeper')
    const wall = buildVineWallHost()
    const asset = buildTree(spec, legacyTextures, { hostObject: wall.group })
    try {
      expect(asset.stats.branches).toBeGreaterThan(0)
      expect(asset.stats.leaves).toBeGreaterThan(0)
      expect(asset.stats.flowers).toBeGreaterThan(0)
      expect(asset.stats.triangles).toBeGreaterThan(200)

      const leafMesh = asset.group.getObjectByName('Vine leaves') as Mesh
      const flowerMesh = asset.group.getObjectByName('Vine flowers') as Mesh
      expect(leafMesh.userData.noReceiveShadow).toBe(true)
      expect(flowerMesh.userData.noReceiveShadow).toBe(true)
      expect(leafMesh.castShadow).toBe(true)
      expect(leafMesh.receiveShadow).toBe(false)

      // applyLiveParam fast path
      const nextAlpha = { ...spec, vine: { ...spec.vine!, alphaCutoff: 0.52 } }
      expect(asset.applyLiveParam('vine.alphaCutoff', nextAlpha)).toBe(true)
      expect((leafMesh.material as MeshStandardMaterial).alphaTest).toBeCloseTo(0.52, 4)

      // LOD0-3 decimation via buildLodClone
      const lodTris: number[] = []
      for (const preset of lodPresets) {
        const lodSpec = { ...spec, optimize: optimizeAt(preset.level) }
        const clone = asset.buildLodClone(lodSpec)
        lodTris.push(clone.stats.triangles)
        clone.dispose()
      }
      expect(lodTris[3]).toBeLessThan(lodTris[0])

      // Combined Vine + Wall host GLB export with excludeDecorations: true
      const combined = new Group()
      combined.add(wall.group)
      combined.add(asset.group)
      const mergedInfo = inspectGlbExport(combined, { mode: 'merged', excludeDecorations: true })
      expect(mergedInfo.materials).toContain('Mat_Wall_Stone')
      expect(mergedInfo.materials).toContain('Mat_Vine_Stem')
      expect(mergedInfo.materials).toContain('Mat_Vine_Leaves')
      expect(mergedInfo.materials).toContain('Mat_Vine_Flowers')

      // Split glTF bundle check (zero COLOR_1 / _LEAFCENTER)
      const split = await withNodeExportShims(() =>
        exportSplitGltfBundle(asset.group, 'vine-test', { mode: 'separate', excludeDecorations: true }),
      )
      const gltfEntry = split.files.find(f => f.path.endsWith('.gltf'))!
      const gltf = JSON.parse(new TextDecoder().decode(gltfEntry.data)) as {
        materials: Array<{ name: string }>
        meshes: Array<{ primitives: Array<{ attributes: Record<string, number> }> }>
      }
      const matNames = gltf.materials.map(m => m.name)
      expect(matNames).toContain('Mat_Vine_Stem')
      expect(matNames).toContain('Mat_Vine_Leaves')
      expect(matNames).toContain('Mat_Vine_Flowers')
      for (const m of gltf.meshes) {
        for (const p of m.primitives) {
          expect(p.attributes.COLOR_1).toBeUndefined()
          expect(p.attributes._LEAFCENTER).toBeUndefined()
        }
      }

      // Reload GLB via GLTFLoader
      const glbBlob = await withNodeExportShims(() => exportGlb(combined, { mode: 'merged', excludeDecorations: true }))
      const reloaded = await new GLTFLoader().parseAsync(await glbBlob.arrayBuffer(), '')
      const reloadedMats = new Set<string>()
      reloaded.scene.traverse(o => {
        if (o instanceof Mesh) {
          const ms = Array.isArray(o.material) ? o.material : [o.material]
          for (const m of ms) if (m?.name) reloadedMats.add(m.name)
        }
      })
      expect(reloadedMats.has('Mat_Wall_Stone')).toBe(true)
      expect(reloadedMats.has('Mat_Vine_Stem')).toBe(true)
      expect(reloadedMats.has('Mat_Vine_Leaves')).toBe(true)
    } finally {
      asset.dispose()
      wall.dispose()
    }
  })

  it('sanitizes partial-NaN GLB vertices, rejects all-NaN GLBs, and guards flat targetHeight scale', async () => {
    // 1. Partial-NaN vertex GLB yields finite grounded bounds, sanitized buffer, and warning
    const partialNanGlb = buildTestBoxGlb({ nanVertexIndices: [0] })
    const partialRes = await parseHostGlbArrayBuffer(partialNanGlb, 'partial-nan.glb')
    expect(partialRes.meshCount).toBe(1)
    expect(partialRes.warnings.some(w => w.includes('非有限顶点坐标'))).toBe(true)
    expect(Number.isFinite(partialRes.bounds.min.x)).toBe(true)
    expect(Number.isFinite(partialRes.bounds.min.y)).toBe(true)
    expect(Number.isFinite(partialRes.bounds.min.z)).toBe(true)
    expect(Number.isFinite(partialRes.bounds.max.x)).toBe(true)
    expect(Number.isFinite(partialRes.bounds.max.y)).toBe(true)
    expect(Number.isFinite(partialRes.bounds.max.z)).toBe(true)
    expect(Math.abs(partialRes.bounds.min.y)).toBeLessThan(1e-4)
    const partialCenter = partialRes.bounds.getCenter(new Vector3())
    expect(Math.abs(partialCenter.x)).toBeLessThan(1e-3)
    expect(Math.abs(partialCenter.z)).toBeLessThan(1e-3)
    partialRes.group.traverse(o => {
      if (o instanceof Mesh) {
        const pos = o.geometry.getAttribute('position') as BufferAttribute
        for (let i = 0; i < pos.array.length; i++) {
          expect(Number.isFinite(pos.array[i])).toBe(true)
        }
      }
    })

    // 2. Valid mesh + extra all-NaN mesh strips the all-NaN sub-mesh without poisoning bounds
    const mixedNanGlb = buildTestBoxGlb({ extraAllNanMesh: true })
    const mixedRes = await parseHostGlbArrayBuffer(mixedNanGlb, 'mixed-nan.glb')
    expect(mixedRes.meshCount).toBe(1)
    expect(Number.isFinite(mixedRes.bounds.min.y)).toBe(true)
    expect(Math.abs(mixedRes.bounds.min.y)).toBeLessThan(1e-4)

    // 3. All-NaN GLB throws NO_VALID_MESH
    const allNanGlb = buildTestBoxGlb({ allNan: true })
    let caught: unknown
    try {
      await parseHostGlbArrayBuffer(allNanGlb, 'all-nan.glb')
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(GlbHostImportError)
    expect((caught as GlbHostImportError).code).toBe('NO_VALID_MESH')

    // 4. Nearly flat mesh with targetHeight clamps rawScale divisor to >= 1e-2
    const flatGlb = buildTestBoxGlb({ scaleY: 1e-4 })
    const flatRes = await parseHostGlbArrayBuffer(flatGlb, 'flat-host.glb', { targetHeight: 2.0 })
    expect(flatRes.scaleApplied).toBeLessThanOrEqual(200.01)
    expect(Number.isFinite(flatRes.bounds.max.y)).toBe(true)
  })

  it('HostMeshIndex prunes missed rays at default maxDist=Infinity, supports multi-material DoubleSide, and keeps crisp pillar cap normals', () => {
    // 1. Default maxDist = Infinity ray misses return undefined cleanly, hits still work
    const boxMesh = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial())
    const boxIdx = buildHostMeshIndexFromObject(boxMesh, new Matrix4())
    expect(boxIdx.raycast(new Vector3(10, 10, 10), new Vector3(0, 1, 0))).toBeUndefined()
    const infHit = boxIdx.raycast(new Vector3(5, 0, 0), new Vector3(-1, 0, 0))
    expect(infHit).toBeDefined()
    expect(infHit!.point.x).toBeCloseTo(0.5, 3)

    // 2. Multi-material [FrontSide, DoubleSide] respects per-group DoubleSide normal flipping
    const multiGeom = new PlaneGeometry(2, 2)
    multiGeom.clearGroups()
    multiGeom.addGroup(0, 3, 0) // tri 0 -> FrontSide
    multiGeom.addGroup(3, 3, 1) // tri 1 -> DoubleSide
    const multiMesh = new Mesh(multiGeom, [
      new MeshStandardMaterial({ side: FrontSide }),
      new MeshStandardMaterial({ side: DoubleSide }),
    ])
    const multiIdx = buildHostMeshIndexFromObject(multiMesh, new Matrix4())
    const tri0Back = multiIdx.closestPoint(new Vector3(-0.5, 0.5, -0.5))
    const tri1Back = multiIdx.closestPoint(new Vector3(0.5, -0.5, -0.5))
    expect(tri0Back!.normal.z).toBeCloseTo(1, 3)
    expect(tri1Back!.normal.z).toBeCloseTo(-1, 3)

    // 3. Fluted pillar preview host preserves unshared crisp (0, 1, 0) top-cap rim normals
    const pillar = buildVinePreviewHost('pillar', 5101)!
    try {
      const pMesh = pillar.group.getObjectByName('VinePillarHostMesh') as Mesh
      const nor = pMesh.geometry.getAttribute('normal') as BufferAttribute
      const pos = pMesh.geometry.getAttribute('position') as BufferAttribute
      let topCapVerts = 0
      for (let i = 0; i < pos.count; i++) {
        if (Math.abs(pos.getY(i) - 2.8) < 1e-4 && nor.getY(i) > 0.99) {
          topCapVerts++
        }
      }
      // 29 unshared ring vertices + 1 top center vertex = 30 crisp top-cap vertices
      expect(topCapVerts).toBeGreaterThanOrEqual(29)
    } finally {
      pillar.dispose()
    }
  })

  it('buildTree keeps noReceiveShadow=false across remeshForOptimize and updates host when buildLodClone switches hostKind', () => {
    const spec = presetSpec('vine-mixed-creeper')
    spec.shading.softSelfShadow = false
    spec.vine!.hostKind = 'pillar'
    spec.vine!.leafSparsity = 1.0
    spec.vine!.flowerDensity = 0.0

    const asset = buildTree(spec, legacyTextures)
    try {
      expect(asset.group.getObjectByName('Vine leaves')).toBeUndefined()
      expect(asset.group.getObjectByName('Vine flowers')).toBeUndefined()

      // Transition leafSparsity: 1.0 -> 0.2 via remeshForOptimize with softSelfShadow=false
      const nextSpec = parseTreeSpec(JSON.parse(JSON.stringify(spec)))
      nextSpec.vine!.leafSparsity = 0.2
      nextSpec.vine!.flowerDensity = 0.8
      expect(asset.remeshForOptimize(nextSpec)).toBe(true)

      const leafMesh = asset.group.getObjectByName('Vine leaves') as Mesh
      const flowerMesh = asset.group.getObjectByName('Vine flowers') as Mesh
      expect(leafMesh).toBeDefined()
      expect(flowerMesh).toBeDefined()
      expect(leafMesh.userData.noReceiveShadow).toBe(true)
      expect(flowerMesh.userData.noReceiveShadow).toBe(true)
      expect(leafMesh.receiveShadow).toBe(false)
      expect(flowerMesh.receiveShadow).toBe(false)

      // buildLodClone with changed hostKind ('pillar' -> 'wall') rebuilds against wall host
      const wallLodSpec = parseTreeSpec(JSON.parse(JSON.stringify(nextSpec)))
      wallLodSpec.seed = nextSpec.seed + 17
      wallLodSpec.vine!.hostKind = 'wall'
      wallLodSpec.vine!.paths = []
      const wallClone = asset.buildLodClone(wallLodSpec)
      try {
        const cloneBox = new Box3().setFromObject(wallClone.group)
        const cloneSizeX = cloneBox.max.x - cloneBox.min.x
        // Pillar diameter is ~0.5m, wall width is ~3.5m
        expect(cloneSizeX).toBeGreaterThan(1.2)
      } finally {
        wallClone.dispose()
      }
    } finally {
      asset.dispose()
    }
  })

  it('supports pure-TS vine path materialization, edit, insert, >=2 delete guard, strand add/remove & parseTreeSpec round-trip', () => {
    const baseSpec = presetSpec('vine-lush-ivy', 4101)
    expect(baseSpec.vine?.paths).toEqual([])

    const built = buildTree(baseSpec, legacyTextures)
    try {
      const resolved = built.group.userData.resolvedVinePaths as import('../src/tree/spec').VinePathSpec[] | undefined
      const materialized = materializeVinePaths(baseSpec, resolved)
      expect(materialized.length).toBeGreaterThan(0)
      expect(materialized[0].controlPoints.length).toBeGreaterThanOrEqual(2)
      const firstId = materialized[0].id
      const origLen = materialized[0].controlPoints.length

      // Update control point marks strand manual & rounds coordinates cleanly
      const updated = updateVineControlPoint(materialized, firstId, 0, [0.45, 0.18, -0.32])
      expect(updated[0].controlPoints[0]).toEqual([0.45, 0.18, -0.32])
      expect(updated[0].autoGenerated).toBe(false)

      // Insert control point along nearest segment increases length by 1
      const ins = insertVineControlPoint(updated, firstId, [0.22, 0.75, 0.12], 'nearest')
      expect(ins.paths[0].controlPoints).toHaveLength(origLen + 1)

      // Delete down to 2 points succeeds, then deleting when <=2 is rejected cleanly
      let cur = ins.paths
      while (cur.find(p => p.id === firstId)!.controlPoints.length > 2) {
        const res = deleteVineControlPoint(cur, firstId, 1)
        expect(res.deleted).toBe(true)
        cur = res.paths
      }
      const blocked = deleteVineControlPoint(cur, firstId, 0)
      expect(blocked.deleted).toBe(false)
      expect(blocked.reason).toContain('2')
      expect(blocked.paths[0].controlPoints).toHaveLength(2)

      // Add strand & remove strand (leaving >=1 strand unless last)
      const wall = buildVineWallHost({ width: 3.0, height: 2.4 })
      try {
        const wallIdx = buildHostMeshIndexFromObject(wall.group)
        const added = addVineStrand(blocked.paths, wallIdx, 4107)
        expect(added.paths).toHaveLength(blocked.paths.length + 1)
        expect(added.newStrandId).toBeGreaterThan(firstId)

        const removed = removeVineStrand(added.paths, added.newStrandId)
        expect(removed.deleted).toBe(true)
        expect(removed.paths).toHaveLength(blocked.paths.length)

        // parseTreeSpec preserves edited vine.paths across JSON round-trip
        const editedSpec = parseTreeSpec({
          ...baseSpec,
          vine: {
            ...baseSpec.vine!,
            paths: added.paths,
          },
        })
        expect(editedSpec.vine?.paths).toHaveLength(added.paths.length)
        expect(editedSpec.vine?.paths[0].controlPoints[0]).toEqual([0.45, 0.18, -0.32])
        expect(editedSpec.vine?.paths[0].autoGenerated).toBe(false)
      } finally {
        wall.dispose()
      }
    } finally {
      built.dispose()
    }
  })

  it('guards buildVine edge inputs, maintains monotonic leafSparsity across wall/tree/rock & clumpiness, and invalidates remeshForOptimize on host change', () => {
    // 1. Direct-caller edge cases: 1-point path, all-duplicate-point path, negative stemRadius, NaN sparsity/density, out-of-range wrapTightness
    const edgeBase = presetSpec('vine-lush-ivy', 4109)
    const onePt = buildVine({
      ...edgeBase,
      vine: {
        ...edgeBase.vine!,
        paths: [{ id: 1, controlPoints: [[0, 1, 0]] }],
        wrapTightness: 5,
        stemRadius: -0.05,
        leafSparsity: Number.NaN,
        flowerDensity: Number.NaN,
      },
    })
    expect(onePt.strandCount).toBeGreaterThan(0)
    expect(onePt.resolvedPaths.length).toBeGreaterThan(0)
    expect(onePt.stemGeometry.getAttribute('position').count).toBeGreaterThan(0)
    expect(Number.isFinite(onePt.leafCount)).toBe(true)
    expect(Number.isFinite(onePt.flowerCount)).toBe(true)
    assertCleanGeometry(onePt.stemGeometry, 'one-pt-fallback')
    onePt.stemGeometry.dispose()
    onePt.leafGeometry?.dispose()
    onePt.flowerGeometry?.dispose()

    const dupPts = buildVine({
      ...edgeBase,
      vine: {
        ...edgeBase.vine!,
        paths: [{ id: 1, controlPoints: [[0.2, 0.8, 0.2], [0.2, 0.8, 0.2], [0.2, 0.8, 0.2]] }],
      },
    })
    expect(dupPts.strandCount).toBeGreaterThan(0)
    expect(dupPts.stemGeometry.getAttribute('position').count).toBeGreaterThan(0)
    assertCleanGeometry(dupPts.stemGeometry, 'dup-pts-fallback')
    dupPts.stemGeometry.dispose()
    dupPts.leafGeometry?.dispose()
    dupPts.flowerGeometry?.dispose()

    // 2. Monotonic leafSparsity across wall/tree/rock hosts and clumpiness = 0 / 0.5 / 1.0
    for (const hostKind of ['wall', 'tree', 'rock'] as const) {
      const host = buildVinePreviewHost(hostKind, 4201)!
      try {
        for (const clumpiness of [0, 0.5, 1.0]) {
          const counts = [0.0, 0.35, 0.7, 1.0].map(sp => {
            const s = presetSpec('vine-lush-ivy', 4201)
            s.vine = { ...s.vine!, hostKind, clumpiness, leafSparsity: sp }
            const r = buildVine(s, { hostIndex: host.index })
            const c = r.leafCount
            r.stemGeometry.dispose()
            r.leafGeometry?.dispose()
            r.flowerGeometry?.dispose()
            return c
          })
          expect(counts[0]).toBeGreaterThan(counts[1])
          expect(counts[1]).toBeGreaterThan(counts[2])
          expect(counts[2]).toBeGreaterThan(counts[3])
          expect(counts[3]).toBe(0)
        }
      } finally {
        host.dispose()
      }
    }

    // 3. remeshForOptimize returns false when vine hostKind or hostSeed changes
    const vineSpec = presetSpec('vine-lush-ivy', 4101)
    const asset = buildTree(vineSpec, legacyTextures)
    try {
      expect(asset.remeshForOptimize({
        ...vineSpec,
        vine: { ...vineSpec.vine!, hostKind: 'wall' },
      })).toBe(false)
      expect(asset.remeshForOptimize({
        ...vineSpec,
        vine: { ...vineSpec.vine!, hostSeed: (vineSpec.vine?.hostSeed ?? 4107) + 1 },
      })).toBe(false)
      expect(asset.remeshForOptimize({
        ...vineSpec,
        optimize: optimizeAt(0.5),
      })).toBe(true)
    } finally {
      asset.dispose()
    }
  })

  it('compacts out-of-bounds triangles out of geom.index on partially valid glTF hosts so merged/separate GLB exports reload cleanly', async () => {
    const pos = new Float32Array([
      0, 0, 0,
      1, 0, 0,
      0, 1, 0,
      0, 0, 1,
    ])
    const idx = new Uint16Array([0, 1, 2, 0, 1, 99])
    const combined = new Uint8Array(pos.byteLength + idx.byteLength)
    combined.set(new Uint8Array(pos.buffer), 0)
    combined.set(new Uint8Array(idx.buffer), pos.byteLength)
    const b64 = Buffer.from(combined).toString('base64')
    const gltfBuf = new TextEncoder().encode(JSON.stringify({
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      buffers: [{ uri: `data:application/octet-stream;base64,${b64}`, byteLength: combined.byteLength }],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: pos.byteLength },
        { buffer: 0, byteOffset: pos.byteLength, byteLength: idx.byteLength },
      ],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 1] },
        { bufferView: 1, componentType: 5123, count: 6, type: 'SCALAR' },
      ],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    })).buffer

    const res = await parseHostGlbArrayBuffer(gltfBuf, 'partial-oob.gltf')
    try {
      expect(res.meshCount).toBe(1)
      expect(res.triangleCount).toBe(1)
      expect(res.warnings.some(w => w.includes('越界'))).toBe(true)

      res.group.traverse(o => {
        if (o instanceof Mesh) {
          const p = o.geometry.getAttribute('position')
          const gIdx = o.geometry.index
          expect(gIdx).toBeDefined()
          expect(gIdx!.count).toBe(3)
          for (let i = 0; i < gIdx!.count; i++) {
            expect(gIdx!.getX(i)).toBeLessThan(p.count)
            expect(gIdx!.getX(i)).toBeGreaterThanOrEqual(0)
          }
        }
      })

      for (const mode of ['merged', 'separate'] as const) {
        const glbBlob = await withNodeExportShims(() => exportGlb(res.group, { mode }))
        const reloaded = await new GLTFLoader().parseAsync(await glbBlob.arrayBuffer(), '')
        let reloadedTris = 0
        reloaded.scene.traverse(o => {
          if (o instanceof Mesh) {
            const p = o.geometry.getAttribute('position')
            const gIdx = o.geometry.index
            expect(p.count).toBeGreaterThanOrEqual(3)
            if (gIdx) {
              for (let i = 0; i < gIdx.count; i++) {
                expect(gIdx.getX(i)).toBeLessThan(p.count)
                expect(gIdx.getX(i)).toBeGreaterThanOrEqual(0)
              }
              reloadedTris += Math.floor(gIdx.count / 3)
            } else {
              reloadedTris += Math.floor(p.count / 3)
            }
          }
        })
        expect(reloadedTris).toBe(1)
      }
    } finally {
      res.group.traverse(o => { if (o instanceof Mesh) o.geometry.dispose() })
    }
  })

  it('analyzes pitched-gable facades & openings, builds dual-origin ivy-cascade paths, monotonic sparsity, 3-layer relief, Q3 crown accents, and opening avoidance', () => {
    const buildTestGableFacade = () => {
      const grp = new Group()
      const mat = new MeshStandardMaterial({ name: 'Mat_Test_Facade' })
      const addBox = (w: number, h: number, d: number, x: number, y: number, z: number) => {
        const m = new Mesh(new BoxGeometry(w, h, d), mat)
        m.position.set(x, y, z)
        grp.add(m)
      }
      // Left pier (x in [-1.90, -0.46]), right pier (x in [0.46, 1.90]), plaster front at z = +0.22
      addBox(1.44, 2.65, 0.44, -1.18, 1.325, 0)
      addBox(1.44, 2.65, 0.44, 1.18, 1.325, 0)
      // Lower sill spandrel (y in [0, 0.95]) & upper arch spandrel (y in [2.25, 2.65])
      addBox(0.92, 0.95, 0.44, 0, 0.475, 0)
      addBox(0.92, 0.40, 0.44, 0, 2.45, 0)
      // Recessed Gothic window glass pane at z = +0.11 (0.11m behind plaster plane z = +0.22)
      addBox(0.92, 1.30, 0.04, 0, 1.60, 0.09)
      // Pitched triangular gable prism (y from 2.65 at x=+-1.90 up to apex 3.85 at x=0, front at z = +0.22)
      const gPos = new Float32Array([
        // Front face (+Z = 0.22)
        -1.9, 2.65, 0.22,  1.9, 2.65, 0.22,  0, 3.85, 0.22,
        // Back face (-Z = -0.22)
        1.9, 2.65, -0.22, -1.9, 2.65, -0.22, 0, 3.85, -0.22,
      ])
      const gGeo = new BufferGeometry()
      gGeo.setAttribute('position', new BufferAttribute(gPos, 3))
      gGeo.computeVertexNormals()
      grp.add(new Mesh(gGeo, mat))
      // Overhanging bargeboard eaves at z = +0.34
      addBox(0.18, 0.14, 0.56, -1.92, 2.60, 0.16)
      addBox(0.18, 0.14, 0.56, 1.92, 2.60, 0.16)
      addBox(0.24, 0.18, 0.56, 0, 3.80, 0.16)

      const index = buildHostMeshIndexFromObject(grp, new Matrix4(), { roleFilter: 'all' })
      return {
        group: grp,
        index,
        dispose() {
          grp.traverse(o => { if (o instanceof Mesh) o.geometry.dispose() })
          mat.dispose()
        },
      }
    }

    const facade = buildTestGableFacade()
    const stoneWall = buildVineWallHost()
    try {
      // 1. Host analyzer distinguishes pitched gable + recessed window vs flat solid wall
      const facadeInfo = analyzeArchitecturalHost(facade.index)
      expect(facadeInfo.isFacade).toBe(true)
      expect(facadeInfo.isPitchedGable).toBe(true)
      expect(facadeInfo.frontPlaneOut).toBeCloseTo(0.22, 1)
      expect(facadeInfo.opening).toBeDefined()
      expect(Math.abs(facadeInfo.opening!.centerLat)).toBeLessThan(0.18)
      expect(facadeInfo.opening!.halfW).toBeGreaterThan(0.28)
      expect(facadeInfo.opening!.topY).toBeGreaterThan(1.9)
      expect(facadeInfo.isRecessedOpening(0, 1.55)).toBe(true)
      expect(facadeInfo.isRecessedOpening(-1.2, 1.55)).toBe(false)

      const wallIdx = buildHostMeshIndexFromObject(stoneWall.group, new Matrix4(), { roleFilter: 'all' })
      const wallInfo = analyzeArchitecturalHost(wallIdx)
      expect(wallInfo.isFacade).toBe(true)
      expect(wallInfo.isPitchedGable).toBe(false)
      expect(wallInfo.opening).toBeUndefined()

      // 2. Dual-origin paths across all 3 architectural presets
      const archBoth = buildVine(presetSpec('vine-architectural-ivy'), { hostIndex: facade.index })
      const archDrape = buildVine(presetSpec('vine-gable-drape'), { hostIndex: facade.index })
      const archClimb = buildVine(presetSpec('vine-wall-creeper'), { hostIndex: facade.index })
      try {
        expect(archBoth.resolvedPaths.filter(p => p.role === 'drape')).toHaveLength(2)
        expect(archBoth.resolvedPaths.filter(p => p.role === 'climb')).toHaveLength(2)
        expect(archDrape.resolvedPaths.every(p => p.role === 'drape')).toBe(true)
        expect(archClimb.resolvedPaths.every(p => p.role === 'climb')).toBe(true)

        for (const [label, res] of [['both', archBoth], ['drape', archDrape], ['climb', archClimb]] as const) {
          assertCleanGeometry(res.stemGeometry, `ivy-cascade-${label}-stem`)
          expect(res.leafGeometry).toBeDefined()
          assertCleanGeometry(res.leafGeometry!, `ivy-cascade-${label}-leaf`)
          expect(res.flowerCount).toBe(0)
          expect(res.flowerGeometry).toBeUndefined()
        }

        // 3. Hanging streamer downward tip orientation on vine-gable-drape (v=0 stem ABOVE v=1 trailing tip)
        const dPos = archDrape.leafGeometry!.getAttribute('position') as BufferAttribute
        const dUv = archDrape.leafGeometry!.getAttribute('uv') as BufferAttribute
        const vertsPerCard = 9 // 2x2 grid -> 3x3 vertices
        let downwardCards = 0
        let totalDrapeCards = 0
        for (let base = 0; base + vertsPerCard <= dPos.count; base += vertsPerCard) {
          const baseY = dPos.getY(base + 1) // row v=0 center
          const tipY = dPos.getY(base + 7)  // row v=1 center
          const v0 = dUv.getY(base + 1)
          const v1 = dUv.getY(base + 7)
          expect(v1).toBeGreaterThan(v0)
          totalDrapeCards++
          if (tipY < baseY - 0.02) downwardCards++
        }
        expect(totalDrapeCards).toBeGreaterThan(80)
        expect(downwardCards / totalDrapeCards).toBeGreaterThan(0.75)
      } finally {
        for (const r of [archBoth, archDrape, archClimb]) {
          r.stemGeometry.dispose()
          r.leafGeometry?.dispose()
          r.flowerGeometry?.dispose()
        }
      }

      // 4. Strict monotonic leafSparsity across all 3 architectural presets
      for (const presetId of ['vine-architectural-ivy', 'vine-gable-drape', 'vine-wall-creeper'] as const) {
        const sparsities = [0.0, 0.25, 0.5, 0.75, 0.85, 1.0]
        const counts = sparsities.map(sp => {
          const s = presetSpec(presetId)
          s.vine!.leafSparsity = sp
          const r = buildVine(s, { hostIndex: facade.index })
          const c = r.leafCount
          r.stemGeometry.dispose()
          r.leafGeometry?.dispose()
          r.flowerGeometry?.dispose()
          return c
        })
        expect(counts[0]).toBeGreaterThan(counts[1])
        expect(counts[1]).toBeGreaterThan(counts[2])
        expect(counts[2]).toBeGreaterThan(counts[3])
        expect(counts[3]).toBeGreaterThan(counts[4])
        expect(counts[4]).toBeGreaterThan(0)
        expect(counts[5]).toBe(0)
      }

      // 5. 3-layer wall relief stratification & layerDepth responsiveness
      const measureRelief = (depth: number) => {
        const s = presetSpec('vine-architectural-ivy')
        s.vine!.layerDepth = depth
        const r = buildVine(s, { hostIndex: facade.index })
        const p = r.leafGeometry!.getAttribute('position') as BufferAttribute
        const dists: number[] = []
        // Sample card attachment sockets (vertex 1 of each 9-vert card) in main plaster wall band y < 2.5
        for (let i = 1; i < p.count; i += 9) {
          if (p.getY(i) < 2.50) {
            dists.push(p.getZ(i) - facadeInfo.frontPlaneOut)
          }
        }
        r.stemGeometry.dispose()
        r.leafGeometry?.dispose()
        dists.sort((a, b) => a - b)
        return {
          p10: dists[Math.floor(dists.length * 0.10)] ?? 0,
          p90: dists[Math.floor(dists.length * 0.90)] ?? 0,
          count: dists.length,
        }
      }
      const shallow = measureRelief(0.35)
      const normal = measureRelief(0.75)
      const deep = measureRelief(1.25)
      expect(normal.count).toBeGreaterThan(40)
      expect(normal.p10).toBeGreaterThan(0.01)
      expect(normal.p90 - normal.p10).toBeGreaterThan(0.06)
      expect(deep.p90).toBeGreaterThan(normal.p90)
      expect(normal.p90).toBeGreaterThan(shallow.p90)

      // 6. Q3 warm amber crown accent toggle (crownAccent: 0 vs 0.5)
      const countQ3 = (accent: number) => {
        const s = presetSpec('vine-gable-drape')
        s.vine!.crownAccent = accent
        const r = buildVine(s, { hostIndex: facade.index })
        const p = r.leafGeometry!.getAttribute('position') as BufferAttribute
        const uv = r.leafGeometry!.getAttribute('uv') as BufferAttribute
        let q3 = 0
        let ySum = 0
        for (let base = 0; base + 9 <= uv.count; base += 9) {
          const uMid = uv.getX(base + 4)
          const vMid = uv.getY(base + 4)
          if (uMid > 0.5 && vMid > 0.5) {
            q3++
            ySum += p.getY(base + 4)
          }
        }
        r.stemGeometry.dispose()
        r.leafGeometry?.dispose()
        return { q3, meanY: q3 > 0 ? ySum / q3 : 0 }
      }
      const noAccent = countQ3(0)
      const withAccent = countQ3(0.5)
      expect(noAccent.q3).toBe(0)
      expect(withAccent.q3).toBeGreaterThan(0)
      expect(withAccent.meanY).toBeGreaterThan(2.0)

      // 7. avoidOpenings keeps central Gothic window glass & attic archlet unobstructed
      //    (verified on both synthetic & real timber-facade hosts)
      const countWindowCoreSockets = (avoid: boolean, hostIdx: typeof facade.index, yUpper: number) => {
        const s = presetSpec('vine-gable-drape')
        s.vine!.avoidOpenings = avoid
        s.vine!.drapeLength = 0.95
        const r = buildVine(s, { hostIndex: hostIdx })
        const p = r.leafGeometry!.getAttribute('position') as BufferAttribute
        let blocked = 0
        for (let i = 1; i < p.count; i += 9) {
          const x = p.getX(i), y = p.getY(i)
          if (Math.abs(x) < 0.36 && y > 1.0 && y < yUpper) blocked++
        }
        r.stemGeometry.dispose()
        r.leafGeometry?.dispose()
        return blocked
      }
      expect(countWindowCoreSockets(true, facade.index, 2.12)).toBe(0)
      expect(countWindowCoreSockets(false, facade.index, 2.12)).toBeGreaterThan(0)

      const timberHost = buildVinePreviewHost('timber-facade', 5110)!
      try {
        expect(timberHost).toBeDefined()
        const timberInfo = analyzeArchitecturalHost(timberHost.index)
        expect(timberInfo.isFacade).toBe(true)
        expect(timberInfo.isPitchedGable).toBe(true)
        expect(timberInfo.opening).toBeDefined()
        expect(countWindowCoreSockets(true, timberHost.index, 2.10)).toBe(0)
        expect(countWindowCoreSockets(false, timberHost.index, 2.10)).toBeGreaterThan(0)

        // Asymmetric 'both' composition on timber-facade: cream plaster breathes between crown and creepers
        const manorIvy = buildVine(presetSpec('vine-architectural-ivy'), { hostIndex: timberHost.index })
        try {
          const drapes = manorIvy.resolvedPaths.filter(p => p.role === 'drape')
          const climbs = manorIvy.resolvedPaths.filter(p => p.role === 'climb')
          expect(drapes).toHaveLength(2)
          expect(climbs).toHaveLength(2)
          const drapeEndYs = drapes.map(p => p.controlPoints[p.controlPoints.length - 1][1])
          const climbEndYs = climbs.map(p => p.controlPoints[p.controlPoints.length - 1][1])
          expect(Math.min(...drapeEndYs)).toBeGreaterThan(1.45)
          expect(Math.abs(climbEndYs[0] - climbEndYs[1])).toBeGreaterThan(0.25)
        } finally {
          manorIvy.stemGeometry.dispose()
          manorIvy.leafGeometry?.dispose()
        }
      } finally {
        timberHost.dispose()
      }
    } finally {
      facade.dispose()
      stoneWall.dispose()
    }
  })

  it('assembles ivy-cascade with keepNormal/uTexRecolor=0 material, LOD0-3 decimation, remesh style invalidation, and GLB/split-glTF/FBX export parity', async () => {
    const wall = buildVineWallHost({ width: 3.8, height: 3.4 })
    const spec = presetSpec('vine-architectural-ivy')
    const asset = buildTree(spec, legacyTextures, { hostObject: wall.group })
    try {
      const leafMesh = asset.group.getObjectByName('Vine leaves') as Mesh
      expect(leafMesh).toBeDefined()
      expect(leafMesh.castShadow).toBe(true)
      expect(leafMesh.receiveShadow).toBe(false)
      expect(leafMesh.userData.noReceiveShadow).toBe(true)

      const leafMat = leafMesh.material as MeshStandardMaterial
      expect(leafMat.name).toBe('Mat_Vine_Leaves')
      const uniforms = leafMat.userData?.leafUniforms as Record<string, { value: number }> | undefined
      expect(uniforms).toBeDefined()
      expect(uniforms!.uLeafKeepNormal.value).toBe(1)
      expect(uniforms!.uTexRecolor.value).toBe(0)

      // remeshForOptimize succeeds for optimize change, invalidates on style family switch
      expect(asset.remeshForOptimize({ ...spec, optimize: optimizeAt(0.4) })).toBe(true)
      expect(asset.remeshForOptimize({
        ...spec,
        vine: { ...spec.vine!, style: 'lush-ivy' },
      })).toBe(false)

      // LOD0-3 strict triangle decimation
      const lodTris: number[] = []
      for (const preset of lodPresets) {
        const clone = asset.buildLodClone({ ...spec, optimize: optimizeAt(preset.level) })
        lodTris.push(clone.stats.triangles)
        const cLeaf = clone.group.getObjectByName('Vine leaves') as Mesh | undefined
        if (cLeaf) {
          expect(cLeaf.castShadow).toBe(true)
          expect(cLeaf.receiveShadow).toBe(false)
          expect(cLeaf.userData.noReceiveShadow).toBe(true)
        }
        clone.dispose()
      }
      expect(lodTris[0]).toBeGreaterThan(lodTris[1])
      expect(lodTris[1]).toBeGreaterThan(lodTris[2])
      expect(lodTris[2]).toBeGreaterThan(lodTris[3])
      expect(lodTris[3]).toBeGreaterThan(150)

      // GLB export + reload parity
      const glbBlob = await withNodeExportShims(() => exportGlb(asset.group, { mode: 'merged', excludeDecorations: true }))
      const reloaded = await new GLTFLoader().parseAsync(await glbBlob.arrayBuffer(), '')
      const glbMats = new Set<string>()
      reloaded.scene.traverse(o => {
        if (o instanceof Mesh) {
          const ms = Array.isArray(o.material) ? o.material : [o.material]
          for (const m of ms) if (m?.name) glbMats.add(m.name)
        }
      })
      expect(glbMats.has('Mat_Vine_Stem')).toBe(true)
      expect(glbMats.has('Mat_Vine_Leaves')).toBe(true)

      // Split glTF bundle parity (zero COLOR_1 / _LEAFCENTER)
      const split = await withNodeExportShims(() =>
        exportSplitGltfBundle(asset.group, 'ivy-cascade-test', { mode: 'separate', excludeDecorations: true }),
      )
      const gltfEntry = split.files.find(f => f.path.endsWith('.gltf'))!
      const gltf = JSON.parse(new TextDecoder().decode(gltfEntry.data)) as {
        materials: Array<{ name: string }>
        meshes: Array<{ primitives: Array<{ attributes: Record<string, number> }> }>
      }
      expect(gltf.materials.map(m => m.name)).toContain('Mat_Vine_Stem')
      expect(gltf.materials.map(m => m.name)).toContain('Mat_Vine_Leaves')
      for (const m of gltf.meshes) {
        for (const p of m.primitives) {
          expect(p.attributes.COLOR_1).toBeUndefined()
          expect(p.attributes._LEAFCENTER).toBeUndefined()
        }
      }

      // FBX 7.4 Binary + external PNG textures parity
      const fbx = await withNodeExportShims(() =>
        exportFbxBundle(asset.group, 'ivy-cascade-fbx', { mode: 'separate', excludeDecorations: true }),
      )
      const fbxFile = fbx.files.find(f => f.path.endsWith('.fbx'))
      expect(fbxFile).toBeDefined()
      const magic = new TextDecoder().decode(fbxFile!.data.subarray(0, 18))
      expect(magic).toBe('Kaydara FBX Binary')
      expect(fbx.meshCount).toBeGreaterThanOrEqual(2)
      expect(fbx.materialCount).toBeGreaterThanOrEqual(2)
      expect(fbx.textureFiles.length).toBeGreaterThanOrEqual(1)
    } finally {
      asset.dispose()
      wall.dispose()
    }
  })
})
