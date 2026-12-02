#!/usr/bin/env node
// Standalone independent GLB 2.0 validator (Stage A: raw binary glTF 2.0 audit, Stage B: Three.js GLTFLoader round-trip).
// Zero imports from src/. Uses only Node built-ins + three + three/addons/loaders/GLTFLoader.js.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

const GLB_MAGIC = 0x46546C67 // 'glTF'
const CHUNK_JSON = 0x4E4F534A // 'JSON'
const CHUNK_BIN = 0x004E4942  // 'BIN\0'

function installNodeGltfPolyfills() {
  if (typeof globalThis.self === 'undefined') {
    globalThis.self = globalThis
  }
  if (typeof globalThis.FileReader === 'undefined') {
    globalThis.FileReader = class FileReaderPolyfill {
      constructor() {
        this.result = null
        this.error = null
        this.onload = null
        this.onloadend = null
        this.onerror = null
      }
      readAsArrayBuffer(blob) {
        Promise.resolve(blob.arrayBuffer()).then(ab => {
          this.result = ab
          this.onload?.({ target: this })
          this.onloadend?.({ target: this })
        }).catch(err => {
          this.error = err
          this.onerror?.({ target: this })
        })
      }
      readAsDataURL(blob) {
        Promise.resolve(blob.arrayBuffer()).then(ab => {
          const mime = blob.type || 'application/octet-stream'
          const b64 = Buffer.from(ab).toString('base64')
          this.result = `data:${mime};base64,${b64}`
          this.onload?.({ target: this })
          this.onloadend?.({ target: this })
        }).catch(err => {
          this.error = err
          this.onerror?.({ target: this })
        })
      }
    }
  }
  // Ensure GLTFLoader image loading doesn't fail on missing DOM Image/createImageBitmap in Node
  if (typeof globalThis.createImageBitmap === 'undefined' && typeof globalThis.document === 'undefined') {
    globalThis.createImageBitmap = async blob => {
      const ab = blob && typeof blob.arrayBuffer === 'function' ? await blob.arrayBuffer() : new ArrayBuffer(0)
      return { width: 1, height: 1, byteLength: ab.byteLength, close() {} }
    }
  }
}

function detectImageFormat(bytes) {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) {
    return 'PNG'
  }
  if (bytes.length >= 3 && bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) {
    return 'JPEG'
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'WEBP'
  }
  return null
}

function parseDataUriBytes(uri) {
  const m = /^data:([^;,]*);base64,(.*)$/i.exec(uri)
  if (!m) return null
  return Buffer.from(m[2], 'base64')
}

export function validateGlbStageA(buf, options = {}) {
  const errors = []
  const warnings = []
  const byteLength = buf.byteLength
  if (byteLength < 28) {
    return {
      ok: false,
      errors: [`File too small for valid GLB (${byteLength} bytes < 28)`],
      warnings,
      summary: null,
    }
  }

  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  const view = new DataView(ab)
  const magic = view.getUint32(0, true)
  const version = view.getUint32(4, true)
  const declaredLength = view.getUint32(8, true)

  if (magic !== GLB_MAGIC) {
    errors.push(`Invalid GLB magic: 0x${magic.toString(16).padStart(8, '0')} (expected 0x46546c67)`)
  }
  if (version !== 2) {
    errors.push(`Unsupported glTF version: ${version} (expected 2)`)
  }
  if (declaredLength !== byteLength) {
    errors.push(`GLB declared length ${declaredLength} !== actual byteLength ${byteLength}`)
  }

  if (errors.length > 0) {
    return { ok: false, errors, warnings, summary: null }
  }

  // Parse chunks
  let offset = 12
  let jsonChunkBytes = null
  let binChunkBytes = null
  while (offset + 8 <= byteLength) {
    const chunkLen = view.getUint32(offset, true)
    const chunkType = view.getUint32(offset + 4, true)
    const dataStart = offset + 8
    const dataEnd = dataStart + chunkLen
    if (dataEnd > byteLength) {
      errors.push(`Chunk at offset ${offset} overflows file (${dataEnd} > ${byteLength})`)
      break
    }
    const chunkSlice = buf.subarray(dataStart, dataEnd)
    if (chunkType === CHUNK_JSON && !jsonChunkBytes) {
      jsonChunkBytes = chunkSlice
    } else if (chunkType === CHUNK_BIN && !binChunkBytes) {
      binChunkBytes = chunkSlice
    }
    offset = dataEnd
  }

  if (!jsonChunkBytes) {
    errors.push('Missing JSON chunk (0x4E4F534A)')
    return { ok: false, errors, warnings, summary: null }
  }

  let gltf
  try {
    gltf = JSON.parse(Buffer.from(jsonChunkBytes).toString('utf8'))
  } catch (err) {
    errors.push(`Failed to parse JSON chunk: ${err?.message || String(err)}`)
    return { ok: false, errors, warnings, summary: null }
  }

  if (gltf?.asset?.version !== '2.0') {
    errors.push(`Invalid asset.version: ${JSON.stringify(gltf?.asset?.version)} (expected "2.0")`)
  }

  const binLen = binChunkBytes ? binChunkBytes.byteLength : 0
  const bufferViews = Array.isArray(gltf.bufferViews) ? gltf.bufferViews : []
  for (let i = 0; i < bufferViews.length; i++) {
    const bv = bufferViews[i]
    const bvOffset = Number(bv.byteOffset || 0)
    const bvLen = Number(bv.byteLength || 0)
    if (!Number.isFinite(bvOffset) || !Number.isFinite(bvLen) || bvOffset < 0 || bvLen < 0) {
      errors.push(`bufferView[${i}] has invalid byteOffset/byteLength`)
      continue
    }
    const bufIdx = bv.buffer ?? 0
    const bufDef = Array.isArray(gltf.buffers) ? gltf.buffers[bufIdx] : undefined
    if (bufIdx === 0 && !bufDef?.uri) {
      if (bvOffset + bvLen > binLen) {
        errors.push(`bufferView[${i}] out of BIN chunk bounds (${bvOffset + bvLen} > ${binLen})`)
      }
    }
  }

  const meshes = Array.isArray(gltf.meshes) ? gltf.meshes : []
  const accessors = Array.isArray(gltf.accessors) ? gltf.accessors : []
  if (meshes.length === 0) {
    errors.push('glTF contains 0 meshes')
  }

  let primitiveCount = 0
  let positionVertexCount = 0
  const buffers = Array.isArray(gltf.buffers) ? gltf.buffers : []
  const getBufferBytes = bufIdx => {
    const bufDef = buffers[bufIdx]
    if (bufIdx === 0 && !bufDef?.uri) return binChunkBytes
    if (typeof bufDef?.uri === 'string') return parseDataUriBytes(bufDef.uri)
    return null
  }

  for (let mi = 0; mi < meshes.length; mi++) {
    const prims = Array.isArray(meshes[mi].primitives) ? meshes[mi].primitives : []
    if (prims.length === 0) {
      errors.push(`meshes[${mi}] has 0 primitives`)
      continue
    }
    for (let pi = 0; pi < prims.length; pi++) {
      primitiveCount++
      const posAccIdx = prims[pi]?.attributes?.POSITION
      if (typeof posAccIdx !== 'number' || !accessors[posAccIdx]) {
        errors.push(`meshes[${mi}].primitives[${pi}] missing valid POSITION accessor`)
        continue
      }
      const acc = accessors[posAccIdx]
      const count = Number(acc.count || 0)
      if (!(count > 0)) {
        errors.push(`meshes[${mi}].primitives[${pi}] POSITION accessor count=${acc.count} <= 0`)
      }
      positionVertexCount += count
      if (!Array.isArray(acc.min) || !Array.isArray(acc.max) || acc.min.length < 3 || acc.max.length < 3) {
        errors.push(`meshes[${mi}].primitives[${pi}] POSITION accessor missing min/max bounds`)
      } else {
        let spanSq = 0
        for (let k = 0; k < 3; k++) {
          const lo = acc.min[k]
          const hi = acc.max[k]
          if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo) {
            errors.push(`meshes[${mi}].primitives[${pi}] POSITION min/max invalid on axis ${k}: [${lo}, ${hi}]`)
          } else {
            const d = hi - lo
            spanSq += d * d
          }
        }
        if (!(spanSq > 0)) {
          errors.push(`meshes[${mi}].primitives[${pi}] POSITION min/max has zero spatial extent`)
        }
      }

      // Compute actual min/max directly from binary POSITION floats and verify vs accessor.min/max
      if (count > 0 && typeof acc.bufferView === 'number' && bufferViews[acc.bufferView]) {
        const bv = bufferViews[acc.bufferView]
        const srcBytes = getBufferBytes(bv.buffer ?? 0)
        const baseOffset = Number(bv.byteOffset || 0) + Number(acc.byteOffset || 0)
        const stride = Number(bv.byteStride || 12)
        if (acc.componentType !== 5126 || acc.type !== 'VEC3') {
          errors.push(`meshes[${mi}].primitives[${pi}] POSITION accessor must be VEC3 FLOAT (got type=${acc.type}, componentType=${acc.componentType})`)
        } else if (!srcBytes || baseOffset < 0 || baseOffset + (count - 1) * stride + 12 > srcBytes.byteLength) {
          errors.push(`meshes[${mi}].primitives[${pi}] POSITION accessor exceeds buffer bounds`)
        } else {
          const dv = new DataView(srcBytes.buffer, srcBytes.byteOffset, srcBytes.byteLength)
          const actualMin = [Infinity, Infinity, Infinity]
          const actualMax = [-Infinity, -Infinity, -Infinity]
          let nonFiniteCount = 0
          for (let v = 0; v < count; v++) {
            const vOff = baseOffset + v * stride
            const x = dv.getFloat32(vOff, true)
            const y = dv.getFloat32(vOff + 4, true)
            const z = dv.getFloat32(vOff + 8, true)
            if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
              nonFiniteCount++
              continue
            }
            if (x < actualMin[0]) actualMin[0] = x
            if (y < actualMin[1]) actualMin[1] = y
            if (z < actualMin[2]) actualMin[2] = z
            if (x > actualMax[0]) actualMax[0] = x
            if (y > actualMax[1]) actualMax[1] = y
            if (z > actualMax[2]) actualMax[2] = z
          }
          if (nonFiniteCount > 0) {
            errors.push(`meshes[${mi}].primitives[${pi}] binary POSITION buffer has ${nonFiniteCount} non-finite vertex(es)`)
          } else if (Array.isArray(acc.min) && Array.isArray(acc.max) && acc.min.length >= 3 && acc.max.length >= 3) {
            const tol = 1e-4
            for (let k = 0; k < 3; k++) {
              if (
                Math.abs(actualMin[k] - acc.min[k]) > tol ||
                Math.abs(actualMax[k] - acc.max[k]) > tol
              ) {
                errors.push(
                  `meshes[${mi}].primitives[${pi}] POSITION bounds mismatch on axis ${k}: ` +
                  `JSON=[${acc.min[k]}, ${acc.max[k]}] vs actual=[${actualMin[k]}, ${actualMax[k]}] (tol=${tol})`,
                )
              }
            }
          }
        }
      }
    }
  }

  // Validate embedded images
  const images = Array.isArray(gltf.images) ? gltf.images : []
  const imageFormats = []
  for (let ii = 0; ii < images.length; ii++) {
    const img = images[ii]
    let imgBytes = null
    if (typeof img.bufferView === 'number') {
      const bv = bufferViews[img.bufferView]
      if (!bv) {
        errors.push(`images[${ii}] references missing bufferView ${img.bufferView}`)
        continue
      }
      const start = Number(bv.byteOffset || 0)
      const len = Number(bv.byteLength || 0)
      if (!binChunkBytes || start + len > binLen || len <= 0) {
        errors.push(`images[${ii}] bufferView ${img.bufferView} out of bounds or empty`)
        continue
      }
      imgBytes = binChunkBytes.subarray(start, start + len)
    } else if (typeof img.uri === 'string') {
      imgBytes = parseDataUriBytes(img.uri)
      if (!imgBytes) {
        warnings.push(`images[${ii}] uses external URI: ${img.uri}`)
        continue
      }
    }
    if (!imgBytes || imgBytes.length === 0) {
      errors.push(`images[${ii}] has 0 bytes`)
      continue
    }
    const fmt = detectImageFormat(imgBytes)
    if (!fmt) {
      errors.push(`images[${ii}] does not have valid PNG/JPEG/WEBP magic bytes`)
    } else {
      imageFormats.push(fmt)
    }
  }

  if (options.expectImages && images.length === 0) {
    errors.push('Expected at least 1 embedded image, found 0')
  }

  const materials = Array.isArray(gltf.materials) ? gltf.materials : []
  const materialNames = materials.map((m, idx) => String(m?.name || `material_${idx}`))

  if (Array.isArray(options.expectMat) && options.expectMat.length > 0) {
    for (const expected of options.expectMat) {
      const matched = materialNames.some(name => name === expected || name.startsWith(expected))
      if (!matched) {
        errors.push(`Missing expected material matching "${expected}" (found: [${materialNames.join(', ')}])`)
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    summary: {
      byteLength,
      version,
      meshes: meshes.length,
      primitives: primitiveCount,
      positionVertices: positionVertexCount,
      materials: materialNames,
      images: images.length,
      imageFormats,
      textures: Array.isArray(gltf.textures) ? gltf.textures.length : 0,
    },
  }
}

export async function validateGlbStageB(buf) {
  installNodeGltfPolyfills()
  const errors = []
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  const loader = new GLTFLoader()
  let gltf
  try {
    gltf = await loader.parseAsync(ab, '')
  } catch (err) {
    return {
      ok: false,
      errors: [`GLTFLoader.parseAsync threw: ${err?.message || String(err)}`],
      summary: null,
    }
  }

  let meshCount = 0
  let totalTriangles = 0
  let nonFinitePositions = 0
  let nonFiniteNormals = 0
  let invalidIndices = 0
  const materialNames = new Set()
  const box = new THREE.Box3()
  const vTmp = new THREE.Vector3()

  gltf.scene.updateMatrixWorld(true)
  gltf.scene.traverse(obj => {
    if (obj.isMesh) {
      meshCount++
      const geom = obj.geometry
      const pos = geom?.attributes?.position
      if (pos) {
        if (pos.array) {
          for (let i = 0; i < pos.array.length; i++) {
            if (!Number.isFinite(pos.array[i])) nonFinitePositions++
          }
        }
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i)
          const y = pos.getY(i)
          const z = pos.getZ(i)
          if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
            if (!pos.array) nonFinitePositions++
            continue
          }
          vTmp.set(x, y, z).applyMatrix4(obj.matrixWorld)
          box.expandByPoint(vTmp)
        }
      } else {
        errors.push(`Mesh "${obj.name || meshCount}" missing position attribute`)
      }
      const norm = geom?.attributes?.normal
      if (norm && norm.array) {
        for (let i = 0; i < norm.array.length; i++) {
          if (!Number.isFinite(norm.array[i])) nonFiniteNormals++
        }
      }
      if (geom?.index) {
        const idxArr = geom.index.array
        const vCount = pos ? pos.count : 0
        for (let i = 0; i < geom.index.count; i++) {
          const idx = idxArr[i]
          if (!Number.isInteger(idx) || idx < 0 || idx >= vCount) {
            invalidIndices++
            if (invalidIndices === 1) {
              errors.push(`Mesh "${obj.name || meshCount}" has invalid triangle index ${idx} at ${i} (vertex count=${vCount})`)
            }
          }
        }
        totalTriangles += Math.floor(geom.index.count / 3)
      } else if (pos) {
        totalTriangles += Math.floor(pos.count / 3)
      }
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
      for (const m of mats) {
        if (m?.name) materialNames.add(m.name)
      }
    }
  })

  if (meshCount < 1) errors.push(`GLTFLoader parsed 0 meshes`)
  if (totalTriangles <= 0) errors.push(`GLTFLoader parsed ${totalTriangles} triangles <= 0`)
  if (nonFinitePositions > 0) errors.push(`Found ${nonFinitePositions} non-finite position values`)
  if (nonFiniteNormals > 0) errors.push(`Found ${nonFiniteNormals} non-finite normal values`)
  if (invalidIndices > 1) errors.push(`Found ${invalidIndices} out-of-range/non-integer triangle indices`)

  const size = new THREE.Vector3()
  box.getSize(size)
  if (box.isEmpty()) {
    errors.push('Scene Box3 is empty')
  } else if (
    !Number.isFinite(size.x) || !Number.isFinite(size.y) || !Number.isFinite(size.z) ||
    size.length() <= 1e-6
  ) {
    errors.push(`Scene Box3 size invalid: [${size.x}, ${size.y}, ${size.z}]`)
  }

  return {
    ok: errors.length === 0,
    errors,
    summary: {
      meshCount,
      totalTriangles,
      materialNames: [...materialNames],
      boxMin: [box.min.x, box.min.y, box.min.z],
      boxMax: [box.max.x, box.max.y, box.max.z],
      boxSize: [size.x, size.y, size.z],
    },
  }
}

export async function verifyGlbFile(filePath, options = {}) {
  if (!fs.existsSync(filePath)) {
    return { ok: false, filePath, errors: [`File does not exist: ${filePath}`], stageA: null, stageB: null }
  }
  const buf = fs.readFileSync(filePath)
  const stageA = validateGlbStageA(buf, options)
  const stageB = stageA.ok ? await validateGlbStageB(buf) : { ok: false, errors: ['Skipped due to Stage A failure'], summary: null }
  const ok = stageA.ok && stageB.ok
  const errors = [...stageA.errors, ...(stageA.ok ? stageB.errors : [])]
  return { ok, filePath, errors, warnings: stageA.warnings, stageA: stageA.summary, stageB: stageB.summary }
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
  const args = process.argv.slice(2)
  let filePath = null
  const expectMat = []
  let expectImages = false
  let asJson = false

  for (const arg of args) {
    if (arg === '--json') asJson = true
    else if (arg === '--expect-images') expectImages = true
    else if (arg.startsWith('--expect-mat=')) {
      for (const m of arg.slice(13).split(',')) {
        const trimmed = m.trim()
        if (trimmed) expectMat.push(trimmed)
      }
    } else if (!arg.startsWith('-')) {
      filePath = path.resolve(arg)
    }
  }

  if (!filePath) {
    console.error('Usage: node scripts/e2e/verify_glb.mjs <file.glb> [--expect-mat=Mat_A,Mat_B] [--expect-images] [--json]')
    process.exit(2)
  }

  const result = await verifyGlbFile(filePath, { expectMat, expectImages })
  if (asJson) {
    console.log(JSON.stringify(result, null, 2))
  } else if (result.ok) {
    console.log(`GLB PASS: ${path.basename(filePath)}`)
    console.log(`  Stage A: ${result.stageA.meshes} meshes, ${result.stageA.positionVertices} verts, ${result.stageA.images} images [${result.stageA.imageFormats.join(',') || 'none'}], mats=[${result.stageA.materials.join(', ')}]`)
    console.log(`  Stage B: ${result.stageB.meshCount} meshes, ${result.stageB.totalTriangles} tris, size=[${result.stageB.boxSize.map(v => v.toFixed(3)).join(', ')}]`)
  } else {
    console.error(`GLB FAIL: ${filePath}`)
    for (const e of result.errors) console.error(`  - ${e}`)
  }
  process.exit(result.ok ? 0 : 1)
}
