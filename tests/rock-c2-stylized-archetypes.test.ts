import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { encodePngBytes } from '../scripts/png-node.mjs'
import { buildAssemblyItem, type AssemblySharedTextures } from '../src/assembly/builder'
import { createRockC2Item, defaultPolyCRockSpec, parsePolyCRockSpec } from '../src/assembly/spec'
import {
  buildLimestonePebbleRouteC,
  buildLimestoneSingleRouteC,
  buildTerracottaMonolithRouteC,
  type PolyCsgResult,
} from '../src/rock-v2/poly-csg'
import {
  bakePolyCsgPbr,
  unwrapPolyCsgUvCharts,
  type PolyBakedPbrTextures,
  type UnwrappedPolyCsgMesh,
} from '../src/rock-v2/poly-pbr'

function pad4(n: number): number {
  return (n + 3) & ~3
}

/** Packs an UnwrappedPolyCsgMesh + 512 PBR PNG maps into a clean standard glTF 2.0 binary GLB (zero external deps). */
export function packPolyCsgToGlb(
  name: string,
  uv: UnwrappedPolyCsgMesh,
  baked: PolyBakedPbrTextures,
  scaleX = 1,
  scaleY = 1,
  scaleZ = 1,
  yOffset = 0,
): Uint8Array {
  const vCnt = uv.positions.length / 3
  const pos = new Float32Array(uv.positions.length)
  const nrm = new Float32Array(uv.normals.length)
  const minP = [Infinity, Infinity, Infinity]
  const maxP = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < vCnt; i++) {
    const x = uv.positions[i * 3] * scaleX
    const y = uv.positions[i * 3 + 1] * scaleY + yOffset
    const z = uv.positions[i * 3 + 2] * scaleZ
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z
    if (x < minP[0]) minP[0] = x; if (x > maxP[0]) maxP[0] = x
    if (y < minP[1]) minP[1] = y; if (y > maxP[1]) maxP[1] = y
    if (z < minP[2]) minP[2] = z; if (z > maxP[2]) maxP[2] = z
    // Inverse-transpose normal scaling
    const nx = uv.normals[i * 3] / scaleX
    const ny = uv.normals[i * 3 + 1] / scaleY
    const nz = uv.normals[i * 3 + 2] / scaleZ
    const nl = Math.hypot(nx, ny, nz) || 1
    nrm[i * 3] = nx / nl; nrm[i * 3 + 1] = ny / nl; nrm[i * 3 + 2] = nz / nl
  }
  // Center XZ cleanly while preserving grounded minY = yOffset
  const cx = 0.5 * (minP[0] + maxP[0])
  const cz = 0.5 * (minP[2] + maxP[2])
  minP[0] -= cx; maxP[0] -= cx
  minP[2] -= cz; maxP[2] -= cz
  for (let i = 0; i < vCnt; i++) {
    pos[i * 3] -= cx
    pos[i * 3 + 2] -= cz
  }

  // Flip V? Note: poly-pbr rasterizes y = floor(v * size) with flipY=false -> glTF UV (0,0) is top-left of PNG! Exact 1:1 match!
  const uvs = new Float32Array(uv.uvs)
  const tans = new Float32Array(uv.tangents)
  const idx = new Uint32Array(uv.indices)

  // Pack glTF metallicRoughnessTexture (R=AO, G=Roughness, B=0 Metallic, A=255)
  const orm = new Uint8ClampedArray(baked.size * baked.size * 4)
  for (let i = 0; i < baked.size * baked.size; i++) {
    const o = i * 4
    orm[o] = baked.ao[o]
    orm[o + 1] = baked.roughness[o]
    orm[o + 2] = 0
    orm[o + 3] = 255
  }

  const albedoPng = encodePngBytes({ width: baked.size, height: baked.size, data: baked.albedo })
  const normalPng = encodePngBytes({ width: baked.size, height: baked.size, data: baked.normal })
  const ormPng = encodePngBytes({ width: baked.size, height: baked.size, data: orm })

  const chunks: Uint8Array[] = [
    new Uint8Array(pos.buffer, pos.byteOffset, pos.byteLength),
    new Uint8Array(nrm.buffer, nrm.byteOffset, nrm.byteLength),
    new Uint8Array(uvs.buffer, uvs.byteOffset, uvs.byteLength),
    new Uint8Array(tans.buffer, tans.byteOffset, tans.byteLength),
    new Uint8Array(idx.buffer, idx.byteOffset, idx.byteLength),
    albedoPng,
    normalPng,
    ormPng,
  ]

  const bufferViews: { buffer: number; byteOffset: number; byteLength: number; target?: number }[] = []
  let binLen = 0
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i]
    const target = i < 4 ? 34962 : i === 4 ? 34963 : undefined
    bufferViews.push({ buffer: 0, byteOffset: binLen, byteLength: c.byteLength, ...(target ? { target } : {}) })
    binLen += pad4(c.byteLength)
  }

  const binBuf = new Uint8Array(binLen)
  for (let i = 0; i < chunks.length; i++) {
    binBuf.set(chunks[i], bufferViews[i].byteOffset)
  }

  const gltf = {
    asset: { version: '2.0', generator: 'Vegetation Studio Route-C2 Rock Baker' },
    scene: 0,
    scenes: [{ name, nodes: [0] }],
    nodes: [{ name, mesh: 0 }],
    meshes: [{
      name: `${name}_Mesh`,
      primitives: [{
        attributes: {
          POSITION: 0,
          NORMAL: 1,
          TEXCOORD_0: 2,
          TANGENT: 3,
        },
        indices: 4,
        material: 0,
      }],
    }],
    materials: [{
      name: `Mat_${name}`,
      pbrMetallicRoughness: {
        baseColorFactor: [1, 1, 1, 1],
        baseColorTexture: { index: 0 },
        metallicFactor: 0.0,
        roughnessFactor: 1.0,
        metallicRoughnessTexture: { index: 2 },
      },
      normalTexture: { index: 1, scale: 1.0 },
      occlusionTexture: { index: 2, strength: 0.65 },
      doubleSided: false,
    }],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
    images: [
      { name: `${name}_BaseColor`, mimeType: 'image/png', bufferView: 5 },
      { name: `${name}_Normal`, mimeType: 'image/png', bufferView: 6 },
      { name: `${name}_ORM`, mimeType: 'image/png', bufferView: 7 },
    ],
    textures: [
      { sampler: 0, source: 0 },
      { sampler: 0, source: 1 },
      { sampler: 0, source: 2 },
    ],
    bufferViews,
    accessors: [
      { bufferView: 0, componentType: 5126, count: vCnt, type: 'VEC3', min: minP, max: maxP },
      { bufferView: 1, componentType: 5126, count: vCnt, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: vCnt, type: 'VEC2' },
      { bufferView: 3, componentType: 5126, count: vCnt, type: 'VEC4' },
      { bufferView: 4, componentType: 5125, count: idx.length, type: 'SCALAR' },
    ],
    buffers: [{ byteLength: binLen }],
  }

  const jsonBytes = new TextEncoder().encode(JSON.stringify(gltf))
  const jsonPaddedLen = pad4(jsonBytes.byteLength)
  const totalLen = 12 + 8 + jsonPaddedLen + 8 + binLen
  const out = new Uint8Array(totalLen)
  const dv = new DataView(out.buffer)
  dv.setUint32(0, 0x46546c67, true) // 'glTF'
  dv.setUint32(4, 2, true)
  dv.setUint32(8, totalLen, true)
  dv.setUint32(12, jsonPaddedLen, true)
  dv.setUint32(16, 0x4e4f534a, true) // 'JSON'
  out.set(jsonBytes, 20)
  for (let i = jsonBytes.byteLength; i < jsonPaddedLen; i++) out[20 + i] = 0x20
  const binChunkOff = 20 + jsonPaddedLen
  dv.setUint32(binChunkOff, binLen, true)
  dv.setUint32(binChunkOff + 4, 0x004e4942, true) // 'BIN\0'
  out.set(binBuf, binChunkOff + 8)
  return out
}

function assertStrictRockAudits(c2: PolyCsgResult, uv: UnwrappedPolyCsgMesh) {
  expect(c2.audit.manifoldStatus).toBe('NoError')
  expect(c2.audit.connectedComponents).toBe(1)
  expect(c2.audit.openEdges).toBe(0)
  expect(c2.audit.nonManifoldEdges).toBe(0)
  expect(c2.audit.windingMismatches).toBe(0)
  expect(c2.audit.selfIntersections).toBe(0)
  expect(uv.audit.flippedUvTris).toBe(0)
  expect(uv.audit.overlappingChartTris).toBe(0)
  expect(uv.audit.tangentInvalidCount).toBe(0)
}

describe('Route C2 Stylized Limestone & Terracotta Monolith Archetypes', () => {
  it('builds watertight limestone-pebble-c2 (cluster + single) with clean 512 soft-limestone PBR & Scene Assembly wiring', async () => {
    const def = defaultPolyCRockSpec('limestone-pebble-c2')
    expect(def.preset).toBe('limestone-pebble-c2')
    expect(def.baseColor).toBe('#f4f1e6')
    expect(parsePolyCRockSpec(JSON.parse(JSON.stringify(def)))).toEqual(def)

    const c2 = await buildLimestonePebbleRouteC('c2', { seed: 6204 })
    const uv = unwrapPolyCsgUvCharts(c2, { atlasSize: 512, gutterPx: 6, mergeCreaseDeg: 42, shadingCreaseDeg: 32 })
    assertStrictRockAudits(c2, uv)
    const baked = bakePolyCsgPbr(c2, uv, {
      size: 512,
      mode: 'shallow-detail',
      baseColorHex: '#f4f1e6',
      dilationPasses: 8,
      aoRays: 12,
      seed: 6204,
      strataStrength: 1.0,
      surfaceStyle: 'soft-limestone',
    })
    console.log('[BENCH limestone-pebble-c2]', JSON.stringify({ audit: c2.audit, uv: uv.audit, bake: baked.stats }))

    // Verify ivory base + soft sage mottling are both present cleanly in baked albedo
    let ivoryPx = 0, sagePx = 0
    for (let i = 0; i < baked.albedo.length; i += 4) {
      const r = baked.albedo[i], g = baked.albedo[i + 1], b = baked.albedo[i + 2]
      if (r > 200 && g > 198 && b > 180) ivoryPx++
      if (g > r + 8 && g > b + 12) sagePx++
    }
    expect(ivoryPx).toBeGreaterThan(20000)
    expect(sagePx).toBeGreaterThan(3000)

    // Single-stone coastal boulder variant audit
    const single = await buildLimestoneSingleRouteC({ rx: 0.98, ry: 0.72, rz: 0.70, profile: 'boulder', seed: 6211 })
    const singleUv = unwrapPolyCsgUvCharts(single, { atlasSize: 512, gutterPx: 6, mergeCreaseDeg: 42, shadingCreaseDeg: 32 })
    assertStrictRockAudits(single, singleUv)
    const singleBaked = bakePolyCsgPbr(single, singleUv, {
      size: 512,
      mode: 'shallow-detail',
      baseColorHex: '#f4f1e6',
      dilationPasses: 8,
      aoRays: 12,
      seed: 6211,
      strataStrength: 1.0,
      surfaceStyle: 'soft-limestone',
    })
    console.log('[BENCH limestone-single]', JSON.stringify({ audit: single.audit, uv: singleUv.audit }))

    // Scene Assembly integration check
    const item = createRockC2Item(def, { name: '乳白苔斑石灰岩 · C2' })
    const stubShared = {} as unknown as AssemblySharedTextures
    const built = await buildAssemblyItem(item, stubShared)
    expect(built.triangles).toBeGreaterThan(100)
    built.dispose()

    const outDir = process.env.EXPORT_G2_BENCHMARKS
    if (outDir) {
      mkdirSync(outDir, { recursive: true })
      writeFileSync(join(outDir, 'limestone_cluster_bench.glb'), packPolyCsgToGlb('LimestoneCluster', uv, baked))
      writeFileSync(join(outDir, 'limestone_cluster_albedo.png'), encodePngBytes({ width: 512, height: 512, data: baked.albedo }))
      writeFileSync(join(outDir, 'limestone_single_bench.glb'), packPolyCsgToGlb('LimestoneSingle', singleUv, singleBaked))
      writeFileSync(join(outDir, 'limestone_single_albedo.png'), encodePngBytes({ width: 512, height: 512, data: singleBaked.albedo }))
    }
  })

  it('builds watertight terracotta-monolith-c2 with crisp cleavage seams, 512 terracotta PBR & Scene Assembly wiring', async () => {
    const def = defaultPolyCRockSpec('terracotta-monolith-c2')
    expect(def.preset).toBe('terracotta-monolith-c2')
    expect(def.baseColor).toBe('#ad6640')
    expect(parsePolyCRockSpec(JSON.parse(JSON.stringify(def)))).toEqual(def)

    const c2 = await buildTerracottaMonolithRouteC('c2', { seed: 8420 })
    const uv = unwrapPolyCsgUvCharts(c2, { atlasSize: 512, gutterPx: 6 })
    assertStrictRockAudits(c2, uv)
    const baked = bakePolyCsgPbr(c2, uv, {
      size: 512,
      mode: 'shallow-detail',
      baseColorHex: '#ad6640',
      dilationPasses: 8,
      aoRays: 12,
      seed: 8420,
      strataStrength: 1.0,
      surfaceStyle: 'terracotta-monolith',
    })
    console.log('[BENCH terracotta-monolith-c2]', JSON.stringify({ audit: c2.audit, uv: uv.audit, bake: baked.stats }))

    // Verify tall monolith aspect (H > W) & warm terracotta palette + dark crevice seams
    expect(c2.audit.size[1]).toBeGreaterThan(c2.audit.size[0] * 1.15)
    let clayPx = 0, seamPx = 0
    for (let i = 0; i < baked.albedo.length; i += 4) {
      const r = baked.albedo[i], g = baked.albedo[i + 1], b = baked.albedo[i + 2]
      if (r > 130 && r > g + 35 && g > b + 15) clayPx++
      if (r < 95 && g < 65 && b < 50) seamPx++
    }
    expect(clayPx).toBeGreaterThan(20000)
    expect(seamPx).toBeGreaterThan(2500)

    const item = createRockC2Item(def, { name: '竖向裂隙红褐崖柱 · C2' })
    const stubShared = {} as unknown as AssemblySharedTextures
    const built = await buildAssemblyItem(item, stubShared)
    expect(built.triangles).toBeGreaterThan(100)
    built.dispose()

    const outDir = process.env.EXPORT_G2_BENCHMARKS
    if (outDir) {
      mkdirSync(outDir, { recursive: true })
      writeFileSync(join(outDir, 'terracotta_monolith_bench.glb'), packPolyCsgToGlb('TerracottaMonolith', uv, baked))
      writeFileSync(join(outDir, 'terracotta_monolith_albedo.png'), encodePngBytes({ width: 512, height: 512, data: baked.albedo }))
    }
  })

  it('exports and strictly audits all 7 Peach Island rock variants when EXPORT_PEACH_ROCKS_DIR is set', async () => {
    const outDir = process.env.EXPORT_PEACH_ROCKS_DIR
    if (!outDir) return
    mkdirSync(join(outDir, 'coastal'), { recursive: true })
    mkdirSync(join(outDir, 'island'), { recursive: true })

    type Job = {
      relPath: string
      name: string
      build: () => Promise<PolyCsgResult>
      style: 'soft-limestone' | 'terracotta-monolith'
      color: string
      seed: number
      scale: [number, number, number]
      yOff: number
      strata?: number
    }

    const jobs: Job[] = [
      // 1. coastal_boulder.glb — Ivory Moss-Mottled Limestone 3-Stone Cluster (~2.13 x 1.08 x 1.36 m)
      {
        relPath: 'coastal/coastal_boulder.glb',
        name: 'CoastalBoulder_LimestoneCluster',
        build: () => buildLimestonePebbleRouteC('c2', { seed: 6204, shoulderDepth: 1.0, bevelScale: 1.0, notchDepth: 1.0 }),
        style: 'soft-limestone',
        color: '#f4f1e6',
        seed: 6204,
        scale: [1.0, 1.06, 1.02],
        yOff: -0.06,
      },
      // 2. coastal_boulder_b.glb — Terracotta Cleaved Cliff Spire (coastal medium boulder ~1.35 x 1.62 x 1.32 m)
      {
        relPath: 'coastal/coastal_boulder_b.glb',
        name: 'CoastalBoulderB_TerracottaSpire',
        build: () => buildTerracottaMonolithRouteC('c2', { seed: 8457, shoulderDepth: 0.96, bevelScale: 1.0, notchDepth: 1.0 }),
        style: 'terracotta-monolith',
        color: '#ad6640',
        seed: 8457,
        scale: [0.94, 0.81, 0.90],
        yOff: -0.06,
      },
      // 3. coastal_boulder_c.glb — Ivory Moss-Mottled Limestone Low Smooth Single Cobble (~1.66 x 0.72 x 1.48 m)
      {
        relPath: 'coastal/coastal_boulder_c.glb',
        name: 'CoastalBoulderC_LimestoneCobble',
        build: () => buildLimestoneSingleRouteC({ rx: 0.84, ry: 0.39, rz: 0.75, profile: 'cobble', bevelDepth: 0.036, seed: 6277 }),
        style: 'soft-limestone',
        color: '#f4f1e6',
        seed: 6277,
        scale: [1.0, 1.0, 1.0],
        yOff: -0.05,
      },
      // 4. weathered_bluff.glb — Grand North-Cliff West Terracotta Cleaved Monolith (~2.85 x 3.05 x 2.75 m; in-world @1.35x -> 3.85 x 4.12 m)
      {
        relPath: 'coastal/weathered_bluff.glb',
        name: 'WeatheredBluff_TerracottaMonolithW',
        build: () => buildTerracottaMonolithRouteC('c2', { seed: 8420, shoulderDepth: 1.05, bevelScale: 1.02, notchDepth: 1.04 }),
        style: 'terracotta-monolith',
        color: '#ad6640',
        seed: 8420,
        scale: [1.96, 1.52, 1.86],
        yOff: -0.14,
      },
      // 5. weathered_bluff_b.glb — North-Cliff East Terracotta Cleaved Monolith (~2.40 x 2.38 x 2.32 m; in-world @1.30x -> 3.12 x 3.10 m)
      {
        relPath: 'coastal/weathered_bluff_b.glb',
        name: 'WeatheredBluffB_TerracottaMonolithE',
        build: () => buildTerracottaMonolithRouteC('c2', { seed: 8503, shoulderDepth: 0.92, bevelScale: 1.0, notchDepth: 0.98 }),
        style: 'terracotta-monolith',
        color: '#a8623d',
        seed: 8503,
        scale: [1.66, 1.19, 1.57],
        yOff: -0.12,
      },
      // 6. pebble.glb — Creek Rounded Ivory Limestone Pebble (~0.42 x 0.21 x 0.29 m)
      {
        relPath: 'island/pebble.glb',
        name: 'Pebble_LimestoneRound',
        build: () => buildLimestoneSingleRouteC({ rx: 0.21, ry: 0.115, rz: 0.15, profile: 'cobble', bevelDepth: 0.014, seed: 6311 }),
        style: 'soft-limestone',
        color: '#f5f2e8',
        seed: 6311,
        scale: [1.0, 1.0, 1.0],
        yOff: -0.02,
        strata: 0.72,
      },
      // 7. pebble_flat.glb — Bluff Flatter Ivory Limestone Pebble (~0.41 x 0.14 x 0.30 m)
      {
        relPath: 'island/pebble_flat.glb',
        name: 'PebbleFlat_LimestoneFlat',
        build: () => buildLimestoneSingleRouteC({ rx: 0.205, ry: 0.082, rz: 0.152, profile: 'cobble', bevelDepth: 0.011, seed: 6349 }),
        style: 'soft-limestone',
        color: '#f2efe4',
        seed: 6349,
        scale: [1.0, 1.0, 1.0],
        yOff: -0.02,
        strata: 0.78,
      },
    ]

    for (const j of jobs) {
      const c2 = await j.build()
      const isLimestone = j.style === 'soft-limestone'
      const uv = unwrapPolyCsgUvCharts(c2, {
        atlasSize: 512,
        gutterPx: 6,
        ...(isLimestone ? { mergeCreaseDeg: 42, shadingCreaseDeg: 32 } : {}),
      })
      assertStrictRockAudits(c2, uv)
      const baked = bakePolyCsgPbr(c2, uv, {
        size: 512,
        mode: 'shallow-detail',
        baseColorHex: j.color,
        dilationPasses: 8,
        aoRays: 12,
        seed: j.seed,
        strataStrength: j.strata ?? 1.0,
        surfaceStyle: j.style,
      })
      const glb = packPolyCsgToGlb(j.name, uv, baked, j.scale[0], j.scale[1], j.scale[2], j.yOff)
      writeFileSync(join(outDir, j.relPath), glb)
      console.log(`[PEACH_ROCK_OK] ${j.relPath} tris=${c2.audit.triangles} bytes=${glb.length} rawSize=${JSON.stringify(c2.audit.size)} scaled=${JSON.stringify([
        Number((c2.audit.size[0] * j.scale[0]).toFixed(2)),
        Number((c2.audit.size[1] * j.scale[1]).toFixed(2)),
        Number((c2.audit.size[2] * j.scale[2]).toFixed(2)),
      ])}`)
    }
  }, 60000)
})
