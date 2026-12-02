#!/usr/bin/env node
// Deterministic zero-dependency generator for the 9 synthetic E2E fixtures in scripts/e2e/fixtures/.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const DEFAULT_FIXTURES_DIR = path.join(__dirname, 'fixtures')

function pad4(buf, padByte = 0x20) {
  const rem = buf.length % 4
  if (rem === 0) return buf
  const extra = Buffer.alloc(4 - rem, padByte)
  return Buffer.concat([buf, extra])
}

/**
 * Build a 24-vertex, 36-index axis-aligned box geometry with POSITION, NORMAL, TEXCOORD_0.
 */
function buildBoxGeometryData(minX, maxX, minY, maxY, minZ, maxZ) {
  // 6 faces * 4 vertices = 24 vertices
  const faces = [
    // +Z front
    { n: [0, 0, 1], corners: [[minX, minY, maxZ], [maxX, minY, maxZ], [maxX, maxY, maxZ], [minX, maxY, maxZ]] },
    // -Z back
    { n: [0, 0, -1], corners: [[maxX, minY, minZ], [minX, minY, minZ], [minX, maxY, minZ], [maxX, maxY, minZ]] },
    // +X right
    { n: [1, 0, 0], corners: [[maxX, minY, maxZ], [maxX, minY, minZ], [maxX, maxY, minZ], [maxX, maxY, maxZ]] },
    // -X left
    { n: [-1, 0, 0], corners: [[minX, minY, minZ], [minX, minY, maxZ], [minX, maxY, maxZ], [minX, maxY, minZ]] },
    // +Y top
    { n: [0, 1, 0], corners: [[minX, maxY, maxZ], [maxX, maxY, maxZ], [maxX, maxY, minZ], [minX, maxY, minZ]] },
    // -Y bottom
    { n: [0, -1, 0], corners: [[minX, minY, minZ], [maxX, minY, minZ], [maxX, minY, maxZ], [minX, minY, maxZ]] },
  ]
  const uvs = [[0, 0], [1, 0], [1, 1], [0, 1]]
  const pos = new Float32Array(24 * 3)
  const norm = new Float32Array(24 * 3)
  const uv = new Float32Array(24 * 2)
  const idx = new Uint16Array(36)

  for (let f = 0; f < 6; f++) {
    const face = faces[f]
    for (let c = 0; c < 4; c++) {
      const vi = f * 4 + c
      pos[vi * 3 + 0] = face.corners[c][0]
      pos[vi * 3 + 1] = face.corners[c][1]
      pos[vi * 3 + 2] = face.corners[c][2]
      norm[vi * 3 + 0] = face.n[0]
      norm[vi * 3 + 1] = face.n[1]
      norm[vi * 3 + 2] = face.n[2]
      uv[vi * 2 + 0] = uvs[c][0]
      uv[vi * 2 + 1] = uvs[c][1]
    }
    const base = f * 4
    idx[f * 6 + 0] = base + 0
    idx[f * 6 + 1] = base + 1
    idx[f * 6 + 2] = base + 2
    idx[f * 6 + 3] = base + 0
    idx[f * 6 + 4] = base + 2
    idx[f * 6 + 5] = base + 3
  }

  const posBuf = Buffer.from(pos.buffer)
  const normBuf = Buffer.from(norm.buffer)
  const uvBuf = Buffer.from(uv.buffer)
  const idxBuf = Buffer.from(idx.buffer)
  const binRaw = Buffer.concat([posBuf, normBuf, uvBuf, idxBuf])
  const bin = pad4(binRaw, 0x00)

  return {
    bin,
    posOffset: 0,
    posLength: posBuf.length,
    normOffset: posBuf.length,
    normLength: normBuf.length,
    uvOffset: posBuf.length + normBuf.length,
    uvLength: uvBuf.length,
    idxOffset: posBuf.length + normBuf.length + uvBuf.length,
    idxLength: idxBuf.length,
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
  }
}

function buildBoxGltfJson({ meshName, materialName, baseColorFactor, roughnessFactor, geom, embeddedUri }) {
  return {
    asset: { version: '2.0', generator: 'vegetation-studio-e2e-fixtures' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: meshName }],
    materials: [
      {
        name: materialName,
        pbrMetallicRoughness: {
          baseColorFactor,
          metallicFactor: 0.0,
          roughnessFactor,
        },
      },
    ],
    meshes: [
      {
        name: meshName,
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
            indices: 3,
            material: 0,
          },
        ],
      },
    ],
    buffers: [
      embeddedUri
        ? { uri: embeddedUri, byteLength: geom.bin.length }
        : { byteLength: geom.bin.length },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: geom.posOffset, byteLength: geom.posLength, target: 34962 },
      { buffer: 0, byteOffset: geom.normOffset, byteLength: geom.normLength, target: 34962 },
      { buffer: 0, byteOffset: geom.uvOffset, byteLength: geom.uvLength, target: 34962 },
      { buffer: 0, byteOffset: geom.idxOffset, byteLength: geom.idxLength, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 24, type: 'VEC3', min: geom.min, max: geom.max },
      { bufferView: 1, componentType: 5126, count: 24, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: 24, type: 'VEC2' },
      { bufferView: 3, componentType: 5123, count: 36, type: 'SCALAR' },
    ],
  }
}

function packGlb(gltfObj, binBuf = Buffer.alloc(0)) {
  const jsonBuf = pad4(Buffer.from(JSON.stringify(gltfObj), 'utf8'), 0x20)
  const paddedBin = binBuf.length > 0 ? pad4(binBuf, 0x00) : Buffer.alloc(0)
  const hasBin = paddedBin.length > 0
  const totalLen = 12 + 8 + jsonBuf.length + (hasBin ? 8 + paddedBin.length : 0)

  const header = Buffer.alloc(12)
  header.writeUInt32LE(0x46546C67, 0) // 'glTF'
  header.writeUInt32LE(2, 4)          // version 2
  header.writeUInt32LE(totalLen, 8)

  const jsonChunkHdr = Buffer.alloc(8)
  jsonChunkHdr.writeUInt32LE(jsonBuf.length, 0)
  jsonChunkHdr.writeUInt32LE(0x4E4F534A, 4) // 'JSON'

  if (!hasBin) {
    return Buffer.concat([header, jsonChunkHdr, jsonBuf])
  }
  const binChunkHdr = Buffer.alloc(8)
  binChunkHdr.writeUInt32LE(paddedBin.length, 0)
  binChunkHdr.writeUInt32LE(0x004E4942, 4) // 'BIN\0'
  return Buffer.concat([header, jsonChunkHdr, jsonBuf, binChunkHdr, paddedBin])
}

export function buildFixtureMap() {
  // 1. valid-pillar-host.glb (0.6m x 3.0m x 0.6m, Y in [0.0, 3.0], Mat_Pillar_Stone)
  const pillarGeom = buildBoxGeometryData(-0.3, 0.3, 0.0, 3.0, -0.3, 0.3)
  const pillarJson = buildBoxGltfJson({
    meshName: 'PillarHost',
    materialName: 'Mat_Pillar_Stone',
    baseColorFactor: [0.62, 0.60, 0.56, 1.0],
    roughnessFactor: 0.85,
    geom: pillarGeom,
  })
  const pillarGlb = packGlb(pillarJson, pillarGeom.bin)

  // 2. valid-wall-host.glb (3.2m x 2.8m x 0.35m, Y in [0.0, 2.8], Mat_Wall_Host)
  const wallGeom = buildBoxGeometryData(-1.6, 1.6, 0.0, 2.8, -0.175, 0.175)
  const wallJson = buildBoxGltfJson({
    meshName: 'WallHost',
    materialName: 'Mat_Wall_Host',
    baseColorFactor: [0.58, 0.54, 0.49, 1.0],
    roughnessFactor: 0.88,
    geom: wallGeom,
  })
  const wallGlb = packGlb(wallJson, wallGeom.bin)

  // 3. valid-cube-embedded.gltf (1.0m x 1.0m x 1.0m, Y in [0.0, 1.0], embedded data URI)
  const cubeGeom = buildBoxGeometryData(-0.5, 0.5, 0.0, 1.0, -0.5, 0.5)
  const cubeUri = `data:application/octet-stream;base64,${cubeGeom.bin.toString('base64')}`
  const cubeJson = buildBoxGltfJson({
    meshName: 'CubeHost',
    materialName: 'Mat_Cube_Embedded',
    baseColorFactor: [0.55, 0.62, 0.52, 1.0],
    roughnessFactor: 0.78,
    geom: cubeGeom,
    embeddedUri: cubeUri,
  })
  const cubeGltf = Buffer.from(JSON.stringify(cubeJson, null, 2), 'utf8')

  // 4. corrupt-truncated.glb (36 bytes total: valid header claiming 4096 + JSON chunk header claiming 2048 + 16-byte partial JSON)
  const truncHeader = Buffer.alloc(12)
  truncHeader.writeUInt32LE(0x46546C67, 0)
  truncHeader.writeUInt32LE(2, 4)
  truncHeader.writeUInt32LE(4096, 8)
  const truncChunkHdr = Buffer.alloc(8)
  truncChunkHdr.writeUInt32LE(2048, 0)
  truncChunkHdr.writeUInt32LE(0x4E4F534A, 4)
  const truncBody = Buffer.from('{"asset":{"vers', 'utf8') // 15 bytes -> pad to 16 so total = 36
  const corruptTruncated = Buffer.concat([truncHeader, truncChunkHdr, truncBody, Buffer.from(' ')])

  // 5. corrupt-bad-magic.glb (64 bytes starting with 0xDEADBEEF)
  const badMagic = Buffer.alloc(64, 0)
  badMagic.writeUInt32LE(0xDEADBEEF, 0)
  badMagic.writeUInt32LE(2, 4)
  badMagic.writeUInt32LE(64, 8)

  // 6. empty-zero.glb (0 bytes)
  const emptyZero = Buffer.alloc(0)

  // 7. wrong-ext.txt (UTF-8 plain text)
  const wrongExt = Buffer.from('This is not a glTF or GLB 3D model.\n', 'utf8')

  // 8. external-uri.gltf (unresolved external .bin and .png URIs)
  const extJson = {
    asset: { version: '2.0', generator: 'vegetation-studio-e2e-fixtures' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'ExternalUriHost' }],
    images: [{ uri: 'external_missing.png' }],
    textures: [{ source: 0 }],
    materials: [
      {
        name: 'Mat_External_Missing',
        pbrMetallicRoughness: {
          baseColorTexture: { index: 0 },
          metallicFactor: 0.0,
          roughnessFactor: 0.8,
        },
      },
    ],
    meshes: [
      {
        name: 'ExternalUriHost',
        primitives: [
          {
            attributes: { POSITION: 0 },
            material: 0,
          },
        ],
      },
    ],
    buffers: [{ uri: 'external_missing.bin', byteLength: 288 }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 288, target: 34962 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 24, type: 'VEC3', min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] }],
  }
  const externalUriGltf = Buffer.from(JSON.stringify(extJson, null, 2), 'utf8')

  // 9. degenerate-empty-mesh.glb (valid glTF 2.0 binary, zero meshes)
  const degenerateGlb = packGlb({
    asset: { version: '2.0', generator: 'vegetation-studio-e2e-fixtures' },
    scene: 0,
    scenes: [{ nodes: [] }],
    nodes: [],
    meshes: [],
  })

  return new Map([
    ['valid-pillar-host.glb', pillarGlb],
    ['valid-wall-host.glb', wallGlb],
    ['valid-cube-embedded.gltf', cubeGltf],
    ['corrupt-truncated.glb', corruptTruncated],
    ['corrupt-bad-magic.glb', badMagic],
    ['empty-zero.glb', emptyZero],
    ['wrong-ext.txt', wrongExt],
    ['external-uri.gltf', externalUriGltf],
    ['degenerate-empty-mesh.glb', degenerateGlb],
  ])
}

export function ensureFixtures(outDir = DEFAULT_FIXTURES_DIR) {
  fs.mkdirSync(outDir, { recursive: true })
  const fixtures = buildFixtureMap()
  const manifest = []
  for (const [name, buf] of fixtures.entries()) {
    const filePath = path.join(outDir, name)
    let writeNeeded = true
    if (fs.existsSync(filePath)) {
      const existing = fs.readFileSync(filePath)
      if (Buffer.compare(existing, buf) === 0) writeNeeded = false
    }
    if (writeNeeded) fs.writeFileSync(filePath, buf)
    manifest.push({ name, path: filePath, bytes: buf.length })
  }
  return manifest
}

function isMain() {
  if (!process.argv[1]) return false
  try {
    return fs.realpathSync(process.argv[1]).toLowerCase() === fs.realpathSync(fileURLToPath(import.meta.url)).toLowerCase()
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
  }
}

if (isMain()) {
  let outDir = DEFAULT_FIXTURES_DIR
  let asJson = false
  for (const arg of process.argv.slice(2)) {
    if (arg === '--json') asJson = true
    else if (arg.startsWith('--out=')) outDir = path.resolve(arg.slice(6))
  }
  const manifest = ensureFixtures(outDir)
  if (asJson) {
    console.log(JSON.stringify({ ok: true, outDir, count: manifest.length, fixtures: manifest }, null, 2))
  } else {
    console.log(`Generated ${manifest.length} deterministic E2E fixtures in ${outDir}:`)
    for (const item of manifest) {
      console.log(`  - ${item.name} (${item.bytes} bytes)`)
    }
  }
}
