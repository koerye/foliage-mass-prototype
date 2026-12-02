import { describe, expect, it } from 'vitest'
import {
  BufferAttribute, CatmullRomCurve3, DoubleSide, Matrix4, Mesh, MeshStandardMaterial, Vector3,
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { exportFbxBundle, exportGlb } from '../src/export-glb'
import { buildHostMeshIndexFromObject } from '../src/tree/vine-host'
import { buildTimberFacadeHost } from '../src/tree/vine-wall'
import { createMondstadtFacadeBlueprint, mondstadtGableCeilingY } from '../src/vine-v2/blueprint'
import { buildVineV2Prototype, type BuiltVineV2 } from '../src/vine-v2/builder'
import { applyVineV2ViewMode } from '../src/vine-v2/materials'
import type { BreathingZone, VineV2Path, VineV2Variant } from '../src/vine-v2/types'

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
  if (typeof prevSelf === 'undefined') g.self = globalThis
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
          getImageData: (_x: number, _y: number, w: number, h: number) => ({
            data: new Uint8ClampedArray(w * h * 4),
          }),
        }
      }
      async convertToBlob() { return new Blob([PNG_1X1], { type: 'image/png' }) }
    }
  }
  return fn().finally(() => {
    if (typeof prevSelf === 'undefined') delete g.self
    if (!prevFileReader) delete g.FileReader
    if (!prevImageData) delete g.ImageData
    if (!prevOffscreen) delete g.OffscreenCanvas
  })
}

function minDistToPathCurve(pt: [number, number, number], path: VineV2Path): number {
  const target = new Vector3(pt[0], pt[1], pt[2])
  const pts = path.points.map(p => new Vector3(p[0], p[1], p[2]))
  const curve = new CatmullRomCurve3(pts, false, 'centripetal', 0.5)
  let best = Infinity
  for (let i = 0; i <= 128; i++) {
    const d = curve.getPoint(i / 128).distanceTo(target)
    if (d < best) best = d
  }
  return best
}

function collectMeshes(built: BuiltVineV2): Mesh[] {
  const out: Mesh[] = [built.stemMesh, built.leafMesh]
  if (built.shellMesh) out.push(built.shellMesh)
  if (built.budMesh) out.push(built.budMesh)
  return out
}

function insideBreathingZone(x: number, y: number, z: number, bz: BreathingZone): boolean {
  return (
    x > bz.minX && x < bz.maxX &&
    y > bz.minY && y < bz.maxY &&
    z > bz.minZ && z < bz.maxZ
  )
}

describe('Vine-V2 Round 1 Controlled Prototype (B1 foliage-volume vs B2 proxy-shell)', () => {
  const tHost0 = performance.now()
  const facade = buildTimberFacadeHost({ seed: 5110 })
  facade.group.updateMatrixWorld(true)
  const hostIndex = buildHostMeshIndexFromObject(facade.group, new Matrix4(), { roleFilter: 'all' })
  const coldHostMs = performance.now() - tHost0
  const blueprint = createMondstadtFacadeBlueprint(facade.bounds, hostIndex, 5110)

  it('builds B1 and B2 at matched triangle budget (2500–5500 tris, <=15% diff) with consistent stats & view modes', () => {
    const b1 = buildVineV2Prototype({ blueprint, hostIndex, variant: 'foliage-volume', seed: 5110, coldHostMs })
    const b2 = buildVineV2Prototype({ blueprint, hostIndex, variant: 'proxy-shell', seed: 5110, coldHostMs })

    try {
      expect(b1.shellMesh).toBeUndefined()
      expect(b1.stats.shellTris).toBe(0)
      expect(b2.shellMesh).toBeDefined()
      expect(b2.stats.shellTris).toBeGreaterThan(400)
      expect(b1.budMesh).toBeDefined()
      expect(b2.budMesh).toBeDefined()

      // Identical skeleton & curtains across controlled A/B comparison
      expect(b1.stats.stemTris).toBe(b2.stats.stemTris)
      expect(b1.stats.curtains).toBe(blueprint.curtains.length)
      expect(b2.stats.curtains).toBe(blueprint.curtains.length)
      expect(b1.stats.curtainTris).toBe(b2.stats.curtainTris)
      expect(b1.stats.budTris).toBe(b2.stats.budTris)

      // Triangle budget & B1 vs B2 parity
      expect(b1.stats.totalTris).toBeGreaterThanOrEqual(2500)
      expect(b1.stats.totalTris).toBeLessThanOrEqual(5500)
      expect(b2.stats.totalTris).toBeGreaterThanOrEqual(2500)
      expect(b2.stats.totalTris).toBeLessThanOrEqual(5500)

      const diffRatio = Math.abs(b1.stats.totalTris - b2.stats.totalTris) / Math.max(b1.stats.totalTris, b2.stats.totalTris)
      expect(diffRatio).toBeLessThanOrEqual(0.15)

      // Exact match between reported stats and actual Three.js BufferGeometry counts
      for (const built of [b1, b2]) {
        const { stats } = built
        expect(stats.totalTris).toBe(
          stats.stemTris + stats.shellTris + stats.curtainTris + stats.leafTris + stats.budTris,
        )
        const meshes = collectMeshes(built)
        const actualTris = meshes.reduce((sum, m) => sum + ((m.geometry.index?.count ?? 0) / 3), 0)
        const actualVerts = meshes.reduce((sum, m) => sum + m.geometry.getAttribute('position').count, 0)
        expect(stats.totalTris).toBe(actualTris)
        expect(stats.vertices).toBe(actualVerts)
        expect(stats.drawCalls).toBe(meshes.length)
      }

      // View mode transitions & clean restoration of standard MeshStandardMaterial
      const origLeafMat = b2.leafMesh.material as MeshStandardMaterial
      expect(origLeafMat).toBeInstanceOf(MeshStandardMaterial)
      expect(origLeafMat.side).toBe(DoubleSide)
      expect(origLeafMat.alphaTest).toBeCloseTo(0.42, 3)

      applyVineV2ViewMode(b2, 'skeleton')
      expect(b2.stemMesh.visible).toBe(true)
      expect(b2.leafMesh.visible).toBe(false)
      expect(b2.shellMesh!.visible).toBe(false)
      expect(b2.budMesh!.visible).toBe(false)

      applyVineV2ViewMode(b2, 'clay')
      expect(b2.leafMesh.visible).toBe(true)
      expect(b2.shellMesh!.visible).toBe(true)
      expect(b2.leafMesh.material).not.toBe(origLeafMat)

      applyVineV2ViewMode(b2, 'normals')
      expect(b2.leafMesh.visible).toBe(true)
      expect(b2.leafMesh.material).not.toBe(origLeafMat)

      applyVineV2ViewMode(b2, 'final')
      expect(b2.leafMesh.material).toBe(origLeafMat)
      expect(b2.stemMesh.visible).toBe(true)
      expect(b2.leafMesh.visible).toBe(true)
      expect(b2.shellMesh!.visible).toBe(true)
      expect(b2.budMesh!.visible).toBe(true)

      console.info('[VineV2 Stats B1]', JSON.stringify(b1.stats))
      console.info('[VineV2 Stats B2]', JSON.stringify(b2.stats))
    } finally {
      b1.dispose()
      b2.dispose()
    }
  })

  it('has ZERO vertices violating Gothic window / attic breathing zones or poking above terracotta roof slope', () => {
    const variants: VineV2Variant[] = ['foliage-volume', 'proxy-shell']
    for (const variant of variants) {
      const built = buildVineV2Prototype({ blueprint, hostIndex, variant, seed: 5110 })
      try {
        let breathingViolations = 0
        let roofViolations = 0

        for (const mesh of collectMeshes(built)) {
          const pos = mesh.geometry.getAttribute('position') as BufferAttribute
          const norm = mesh.geometry.getAttribute('normal') as BufferAttribute
          const uv = mesh.geometry.getAttribute('uv') as BufferAttribute

          for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
            expect(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)).toBe(true)

            const nx = norm.getX(i), ny = norm.getY(i), nz = norm.getZ(i)
            const nl = Math.hypot(nx, ny, nz)
            expect(nl).toBeGreaterThan(0.95)
            expect(nl).toBeLessThan(1.05)

            expect(Number.isFinite(uv.getX(i)) && Number.isFinite(uv.getY(i))).toBe(true)

            if (y > mondstadtGableCeilingY(x, facade.bounds) + 0.005) {
              roofViolations++
            }
            for (const bz of blueprint.breathingZones) {
              if (insideBreathingZone(x, y, z, bz)) {
                breathingViolations++
              }
            }
          }
        }

        expect(breathingViolations).toBe(0)
        expect(roofViolations).toBe(0)
      } finally {
        built.dispose()
      }
    }
  })

  it('guarantees bare skeleton traceability (envelopes & curtains anchored <= 0.08m to parent stem spine)', () => {
    const pathMap = new Map<number, VineV2Path>()
    for (const p of blueprint.paths) pathMap.set(p.id, p)

    expect(blueprint.paths.length).toBeGreaterThanOrEqual(7)
    expect(blueprint.envelopes.length).toBe(6)
    expect(blueprint.curtains.length).toBe(6)
    expect(blueprint.focalBuds.length).toBeGreaterThanOrEqual(4)
    expect(blueprint.focalBuds.length).toBeLessThanOrEqual(5)

    for (const env of blueprint.envelopes) {
      const parent = pathMap.get(env.pathId)
      expect(parent, `Envelope ${env.id} parent path ${env.pathId}`).toBeDefined()
      const dist = minDistToPathCurve(env.center, parent!)
      expect(dist, `Envelope ${env.id} distance to spine`).toBeLessThanOrEqual(0.08)
    }

    for (const curt of blueprint.curtains) {
      const parent = pathMap.get(curt.pathId)
      expect(parent, `Curtain ${curt.id} parent path ${curt.pathId}`).toBeDefined()
      const dist = minDistToPathCurve(curt.anchor, parent!)
      expect(dist, `Curtain ${curt.id} anchor distance to spine`).toBeLessThanOrEqual(0.08)
    }

    // All focal buds shrunk (<= 0.12m) and nestled strictly inside sunlit upper primary crown below terracotta ridge
    for (const bud of blueprint.focalBuds) {
      expect(bud.scale).toBeLessThanOrEqual(0.12)
      expect(bud.position[1]).toBeGreaterThan(3.15)
      expect(bud.position[1]).toBeLessThanOrEqual(mondstadtGableCeilingY(bud.position[0], facade.bounds) - 0.10)
      expect(Math.abs(bud.position[0])).toBeLessThanOrEqual(0.60)
    }
  })

  it('populates the full front hemisphere of crown/shoulder envelopes with zero hollow center holes (B1 & B2)', () => {
    for (const variant of ['foliage-volume', 'proxy-shell'] as const) {
      const built = buildVineV2Prototype({ blueprint, hostIndex, variant, seed: 5110 })
      try {
        const pos = built.leafMesh.geometry.getAttribute('position') as BufferAttribute
        for (const env of blueprint.envelopes) {
          const [cx, cy, cz] = env.center
          const [rx, ry, rz] = env.radii
          let frontCapVerts = 0
          for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
            if (
              Math.abs(x - cx) <= rx * 0.72 &&
              Math.abs(y - cy) <= ry * 0.85 &&
              z >= cz + rz * 0.45
            ) {
              frontCapVerts++
            }
          }
          expect(frontCapVerts, `${variant}/${env.id} front-face leaf coverage`).toBeGreaterThanOrEqual(14)
        }
      } finally {
        built.dispose()
      }
    }
  })

  it('maintains relight-safe COLOR_0 values across every mesh (zero crushed dark vertices < 0.40)', () => {
    for (const variant of ['foliage-volume', 'proxy-shell'] as const) {
      const built = buildVineV2Prototype({ blueprint, hostIndex, variant, seed: 5110 })
      try {
        for (const mesh of collectMeshes(built)) {
          const col = mesh.geometry.getAttribute('color') as BufferAttribute
          expect(col, `${mesh.name} COLOR_0 attribute`).toBeDefined()
          let minVal = Infinity
          let maxVal = -Infinity
          for (let i = 0; i < col.count; i++) {
            const r = col.getX(i), g = col.getY(i), b = col.getZ(i)
            minVal = Math.min(minVal, r, g, b)
            maxVal = Math.max(maxVal, r, g, b)
          }
          expect(minVal, `${variant}/${mesh.name} min COLOR_0`).toBeGreaterThanOrEqual(0.40)
          expect(maxVal, `${variant}/${mesh.name} max COLOR_0`).toBeLessThanOrEqual(1.001)
          if (mesh !== built.stemMesh) {
            expect(minVal, `${variant}/${mesh.name} foliage min COLOR_0`).toBeGreaterThanOrEqual(0.58)
          }
        }
      } finally {
        built.dispose()
      }
    }
  })

  it('exports valid GLB (1:1 GLTFLoader reload, standard attributes only) and valid Kaydara FBX Binary', async () => {
    await withNodeExportShims(async () => {
      for (const variant of ['foliage-volume', 'proxy-shell'] as const) {
        const built = buildVineV2Prototype({ blueprint, hostIndex, variant, seed: 5110 })
        try {
          const glbBlob = await exportGlb(built.group, { mode: 'separate', excludeDecorations: false })
          const glbAb = await glbBlob.arrayBuffer()
          expect(glbAb.byteLength).toBeGreaterThan(2048)

          // Verify GLB magic "glTF"
          const view = new DataView(glbAb)
          expect(view.getUint32(0, true)).toBe(0x46546c67)

          // Reload via Three.js GLTFLoader and inspect standard attributes & triangle parity
          const loader = new GLTFLoader()
          const loaded = await new Promise<{ scene: { traverse: (fn: (o: unknown) => void) => void } }>(
            (resolve, reject) => loader.parse(glbAb, '', resolve as never, reject),
          )

          let reloadedTris = 0
          let reloadedMeshes = 0
          let sawDoubleSidedLeaf = false
          const forbidden = new Set(['aCenter', 'aCorner', '_LEAFCENTER', 'leafCenter', 'leafCorner', 'color_1', 'COLOR_1'])

          loaded.scene.traverse((obj: unknown) => {
            const m = obj as Mesh
            if (!m.isMesh) return
            reloadedMeshes++
            const idx = m.geometry.index
            const pos = m.geometry.getAttribute('position')
            reloadedTris += idx ? idx.count / 3 : pos.count / 3
            for (const attrName of Object.keys(m.geometry.attributes)) {
              expect(forbidden.has(attrName), `Forbidden attribute ${attrName}`).toBe(false)
            }
            const mat = m.material as MeshStandardMaterial
            if (mat.name === 'Mat_VineV2_Leaves') {
              expect(mat.side).toBe(DoubleSide)
              expect(mat.alphaTest).toBeCloseTo(0.42, 2)
              sawDoubleSidedLeaf = true
            }
          })

          expect(reloadedMeshes).toBe(built.stats.drawCalls)
          expect(reloadedTris).toBe(built.stats.totalTris)
          expect(sawDoubleSidedLeaf).toBe(true)

          // Verify FBX 7.4 Binary export
          const fbx = await exportFbxBundle(built.group, `vine-v2-${variant}`, {
            mode: 'separate',
            excludeDecorations: false,
          })
          const fbxFile = fbx.files.find(f => f.path.endsWith('.fbx'))
          expect(fbxFile).toBeDefined()
          const magic = new TextDecoder().decode(fbxFile!.data.subarray(0, 18))
          expect(magic).toBe('Kaydara FBX Binary')
          expect(fbxFile!.data.byteLength).toBeGreaterThan(2048)
        } finally {
          built.dispose()
        }
      }
    })
  })

  it('meets interactive hot-rebuild timing target (hotRebuildMs < 60ms)', () => {
    for (const variant of ['foliage-volume', 'proxy-shell'] as const) {
      const times: number[] = []
      for (let run = 0; run < 5; run++) {
        const built = buildVineV2Prototype({ blueprint, hostIndex, variant, seed: 5110 + run, coldHostMs })
        times.push(built.stats.timings.hotRebuildMs)
        expect(built.stats.timings.meshCommitMs).toBeGreaterThanOrEqual(0)
        expect(built.stats.timings.totalMs).toBeGreaterThanOrEqual(built.stats.timings.hotRebuildMs)
        built.dispose()
      }
      times.sort((a, b) => a - b)
      const medianMs = times[Math.floor(times.length / 2)]
      console.info(`[VineV2 Timing ${variant}] runs=${JSON.stringify(times)} median=${medianMs}ms`)
      expect(medianMs).toBeLessThan(60)
    }
  })
})
