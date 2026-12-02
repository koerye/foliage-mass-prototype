import { Box3, BufferAttribute, BufferGeometry, Group, InterleavedBufferAttribute, Mesh, Object3D, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

export type GlbHostImportErrorCode =
  | 'INVALID_EXTENSION'
  | 'EMPTY_FILE'
  | 'CORRUPT_GLB_HEADER'
  | 'INVALID_GLTF_JSON'
  | 'EXTERNAL_URI_UNSUPPORTED'
  | 'NO_VALID_MESH'
  | 'DECODE_FAILED'

export class GlbHostImportError extends Error {
  readonly code: GlbHostImportErrorCode

  constructor(code: GlbHostImportErrorCode, message: string) {
    super(message)
    this.name = 'GlbHostImportError'
    this.code = code
  }
}

export interface ParseHostGlbOptions {
  targetHeight?: number
  maxScaleDown?: number
}

export interface ImportedGlbHostResult {
  group: Group
  bounds: Box3
  meshCount: number
  triangleCount: number
  scaleApplied: number
  warnings: string[]
}

const GLB_MAGIC = 0x46546C67 // 'glTF'
const GLB_CHUNK_JSON = 0x4E4F534A // 'JSON'

function ensureNodeGltfLoaderPolyfills(): void {
  if (typeof window !== 'undefined' || typeof document !== 'undefined') return
  const g = globalThis as Record<string, unknown>
  if (typeof g.self === 'undefined') {
    g.self = globalThis
  }
  if (typeof g.ProgressEvent === 'undefined') {
    g.ProgressEvent = class NodeProgressEvent extends Event {
      readonly lengthComputable: boolean
      readonly loaded: number
      readonly total: number

      constructor(type: string, init?: { lengthComputable?: boolean; loaded?: number; total?: number }) {
        super(type)
        this.lengthComputable = Boolean(init?.lengthComputable)
        this.loaded = init?.loaded ?? 0
        this.total = init?.total ?? 0
      }
    }
  }
  if (typeof g.createImageBitmap === 'undefined') {
    g.createImageBitmap = async () => ({
      width: 1,
      height: 1,
      close() {},
    })
  }
}

function validateGltfJsonObject(json: unknown): void {
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    throw new GlbHostImportError(
      'INVALID_GLTF_JSON',
      'glTF JSON 解析失败，文件内容不是有效的 glTF 2.0 描述。',
    )
  }
  const obj = json as Record<string, unknown>
  const asset = obj.asset as Record<string, unknown> | undefined
  const version = typeof asset?.version === 'string' ? asset.version.trim() : ''
  const major = Number.parseInt(version.split('.')[0] ?? '', 10)
  if (!version || !Number.isFinite(major) || major < 2) {
    throw new GlbHostImportError(
      'INVALID_GLTF_JSON',
      '不支持的 glTF 版本（仅支持 glTF 2.0 及以上）。',
    )
  }

  const checkExternalUris = (arr: unknown) => {
    if (!Array.isArray(arr)) return
    for (const entry of arr) {
      if (!entry || typeof entry !== 'object') continue
      const uri = (entry as Record<string, unknown>).uri
      if (typeof uri === 'string' && uri.trim().length > 0 && !/^data:/i.test(uri.trim())) {
        throw new GlbHostImportError(
          'EXTERNAL_URI_UNSUPPORTED',
          `不支持引用外部相对资源（${uri}）。请在建模软件中导出内嵌资源的 .glb 或包含 data URI 的自包含 .gltf。`,
        )
      }
    }
  }

  checkExternalUris(obj.buffers)
  checkExternalUris(obj.images)

  if (Array.isArray(obj.extensionsRequired) && obj.extensionsRequired.includes('KHR_draco_mesh_compression')) {
    throw new GlbHostImportError(
      'DECODE_FAILED',
      '不支持 Draco 压缩扩展（KHR_draco_mesh_compression），请在建模软件中关闭 Draco 压缩后重新导出 .glb/.gltf。',
    )
  }
}

function isFiniteVec3(v: Vector3): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)
}

function removeInvalidHostMesh(node: Mesh): void {
  const parent = node.parent
  if (parent) {
    if (node.children.length > 0) {
      const replacement = new Group()
      replacement.name = node.name
      replacement.position.copy(node.position)
      replacement.quaternion.copy(node.quaternion)
      replacement.scale.copy(node.scale)
      replacement.visible = node.visible
      for (const child of [...node.children]) {
        replacement.add(child)
      }
      parent.add(replacement)
    }
    parent.remove(node)
  }
  node.geometry?.dispose()
}

function sanitizeAttributeNormals(geom: BufferGeometry, forceRecompute: boolean): void {
  let normalAttr = geom.getAttribute('normal') as BufferAttribute | InterleavedBufferAttribute | undefined
  if (!normalAttr || forceRecompute) {
    geom.computeVertexNormals()
    normalAttr = geom.getAttribute('normal') as BufferAttribute | InterleavedBufferAttribute | undefined
  }
  if (!normalAttr) return

  let hasBadNormal = false
  for (let i = 0; i < normalAttr.count; i++) {
    const nx = normalAttr.getX(i)
    const ny = normalAttr.getY(i)
    const nz = normalAttr.getZ(i)
    if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz) || (nx * nx + ny * ny + nz * nz) < 1e-12) {
      normalAttr.setXYZ(i, 0, 1, 0)
      hasBadNormal = true
    }
  }
  if (hasBadNormal) {
    normalAttr.needsUpdate = true
  }
}

function computeFiniteGroupBox(root: Object3D): Box3 {
  root.updateMatrixWorld(true)
  const box = new Box3()
  const pt = new Vector3()
  root.traverse(node => {
    if (!(node instanceof Mesh)) return
    const pos = node.geometry?.getAttribute('position')
    if (!pos || pos.count === 0) return
    for (let i = 0; i < pos.count; i++) {
      pt.fromBufferAttribute(pos, i)
      if (!isFiniteVec3(pt)) continue
      pt.applyMatrix4(node.matrixWorld)
      if (!isFiniteVec3(pt)) continue
      box.expandByPoint(pt)
    }
  })
  return box
}

export async function parseHostGlbArrayBuffer(
  buffer: ArrayBuffer,
  filename: string,
  options: ParseHostGlbOptions = {},
): Promise<ImportedGlbHostResult> {
  const trimmedName = (filename ?? '').trim()
  if (!/\.(glb|gltf)$/i.test(trimmedName)) {
    throw new GlbHostImportError(
      'INVALID_EXTENSION',
      `不支持的文件格式（仅支持 .glb 或 .gltf 宿主模型）：${trimmedName || '未知文件'}`,
    )
  }

  if (!buffer || buffer.byteLength === 0) {
    throw new GlbHostImportError(
      'EMPTY_FILE',
      '导入的模型文件为空（0 字节），无法解析宿主几何。',
    )
  }

  const isGlb = /\.glb$/i.test(trimmedName)
  const decoder = new TextDecoder('utf-8', { fatal: false })

  if (isGlb) {
    if (buffer.byteLength < 12) {
      throw new GlbHostImportError(
        'CORRUPT_GLB_HEADER',
        'GLB 文件头不完整（长度不足 12 字节）。',
      )
    }
    const view = new DataView(buffer)
    const magic = view.getUint32(0, true)
    const version = view.getUint32(4, true)
    const declaredLen = view.getUint32(8, true)

    if (magic !== GLB_MAGIC || version !== 2) {
      throw new GlbHostImportError(
        'CORRUPT_GLB_HEADER',
        'GLB 文件头魔数或版本号无效（仅支持 glTF 2.0 二进制 GLB）。',
      )
    }
    if (declaredLen < 20 || declaredLen !== buffer.byteLength) {
      throw new GlbHostImportError(
        'CORRUPT_GLB_HEADER',
        'GLB 文件头损坏或文件被截断（声明长度与实际字节数不匹配）。',
      )
    }

    let offset = 12
    let jsonText: string | undefined
    while (offset < declaredLen) {
      if (offset + 8 > declaredLen) {
        throw new GlbHostImportError(
          'CORRUPT_GLB_HEADER',
          'GLB 数据块头不完整或文件被截断。',
        )
      }
      const chunkLen = view.getUint32(offset, true)
      const chunkType = view.getUint32(offset + 4, true)
      if (offset + 8 + chunkLen > declaredLen) {
        throw new GlbHostImportError(
          'CORRUPT_GLB_HEADER',
          'GLB 数据块长度越界或文件被截断。',
        )
      }
      if (chunkType === GLB_CHUNK_JSON && jsonText === undefined) {
        const jsonBytes = new Uint8Array(buffer, offset + 8, chunkLen)
        jsonText = decoder.decode(jsonBytes)
      }
      offset += 8 + chunkLen
    }

    if (jsonText === undefined) {
      throw new GlbHostImportError(
        'CORRUPT_GLB_HEADER',
        'GLB 文件中缺少有效的 JSON 描述块。',
      )
    }

    let parsedJson: unknown
    try {
      parsedJson = JSON.parse(jsonText)
    } catch {
      throw new GlbHostImportError(
        'INVALID_GLTF_JSON',
        'glTF JSON 解析失败，文件内容不是有效的 glTF 2.0 描述。',
      )
    }
    validateGltfJsonObject(parsedJson)
  } else {
    const jsonText = decoder.decode(new Uint8Array(buffer))
    let parsedJson: unknown
    try {
      parsedJson = JSON.parse(jsonText)
    } catch {
      throw new GlbHostImportError(
        'INVALID_GLTF_JSON',
        'glTF JSON 解析失败，文件内容不是有效的 glTF 2.0 描述。',
      )
    }
    validateGltfJsonObject(parsedJson)
  }

  ensureNodeGltfLoaderPolyfills()
  const cleanBuffer = buffer.slice(0)
  const loader = new GLTFLoader()
  let gltf: Awaited<ReturnType<GLTFLoader['parseAsync']>>
  try {
    gltf = await loader.parseAsync(cleanBuffer, '')
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err)
    throw new GlbHostImportError(
      'DECODE_FAILED',
      `glTF/GLB 解码失败：${errMsg}`,
    )
  }

  const group = new Group()
  group.name = 'ImportedGlbHost'
  group.userData.isGlbHost = true
  group.userData.filename = trimmedName
  group.add(gltf.scene)
  group.updateMatrixWorld(true)

  const rawBox = new Box3()
  const localPt = new Vector3()
  const worldPt = new Vector3()
  const warnings: string[] = []
  const invalidMeshes: Mesh[] = []
  let meshCount = 0
  let triangleCount = 0

  group.traverse(node => {
    if (!(node instanceof Mesh)) return
    const geom = node.geometry
    if (!geom) {
      invalidMeshes.push(node)
      return
    }
    const pos = geom.getAttribute('position')
    if (!pos || pos.count < 3) {
      invalidMeshes.push(node)
      return
    }

    const tris = geom.index ? Math.floor(geom.index.count / 3) : Math.floor(pos.count / 3)
    if (tris <= 0) {
      invalidMeshes.push(node)
      return
    }

    const localFiniteBox = new Box3()
    const meshWorldBox = new Box3()
    const badIndices: number[] = []
    let validPts = 0
    for (let i = 0; i < pos.count; i++) {
      localPt.fromBufferAttribute(pos, i)
      if (!isFiniteVec3(localPt)) {
        badIndices.push(i)
        continue
      }
      worldPt.copy(localPt).applyMatrix4(node.matrixWorld)
      if (!isFiniteVec3(worldPt)) {
        badIndices.push(i)
        continue
      }
      localFiniteBox.expandByPoint(localPt)
      meshWorldBox.expandByPoint(worldPt)
      validPts++
    }

    const hasNonFinite = badIndices.length > 0
    if (hasNonFinite) {
      warnings.push(`网格 "${node.name || 'unnamed'}" 包含非有限顶点坐标，已跳过异常顶点。`)
    }
    if (validPts < 3 || localFiniteBox.isEmpty()) {
      invalidMeshes.push(node)
      return
    }

    if (hasNonFinite) {
      const localFallback = localFiniteBox.getCenter(new Vector3())
      for (const badIdx of badIndices) {
        pos.setXYZ(badIdx, localFallback.x, localFallback.y, localFallback.z)
      }
      pos.needsUpdate = true
    }

    const idxAttr = geom.index
    let validTris = 0
    let outOfBounds = false
    const validTriIndices: number[] = []
    const origToNewTriOffset = geom.groups.length > 0 ? new Int32Array(tris).fill(-1) : undefined
    const va = new Vector3()
    const vb = new Vector3()
    const vc = new Vector3()
    const e1 = new Vector3()
    const e2 = new Vector3()
    const cross = new Vector3()
    for (let t = 0; t < tris; t++) {
      const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3
      const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1
      const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2
      if (
        !Number.isInteger(i0) || !Number.isInteger(i1) || !Number.isInteger(i2) ||
        i0 < 0 || i1 < 0 || i2 < 0 ||
        i0 >= pos.count || i1 >= pos.count || i2 >= pos.count
      ) {
        outOfBounds = true
        continue
      }
      va.fromBufferAttribute(pos, i0).applyMatrix4(node.matrixWorld)
      vb.fromBufferAttribute(pos, i1).applyMatrix4(node.matrixWorld)
      vc.fromBufferAttribute(pos, i2).applyMatrix4(node.matrixWorld)
      if (!isFiniteVec3(va) || !isFiniteVec3(vb) || !isFiniteVec3(vc)) continue
      e1.subVectors(vb, va)
      e2.subVectors(vc, va)
      cross.crossVectors(e1, e2)
      if (cross.lengthSq() >= 1e-14) {
        if (origToNewTriOffset) origToNewTriOffset[t] = validTriIndices.length
        validTriIndices.push(i0, i1, i2)
        validTris++
      }
    }
    if (outOfBounds) {
      warnings.push(`网格 "${node.name || 'unnamed'}" 存在越界三角形索引，已忽略无效三角形。`)
    }
    if (validTris === 0) {
      invalidMeshes.push(node)
      return
    }
    const expectedRawCount = idxAttr ? idxAttr.count : tris * 3
    if (outOfBounds || validTriIndices.length !== expectedRawCount) {
      if (origToNewTriOffset && geom.groups.length > 0) {
        const nextGroups: Array<{ start: number; count: number; materialIndex?: number }> = []
        for (const g of geom.groups) {
          const triStart = Math.max(0, Math.floor(g.start / 3))
          const triEnd = Math.min(tris, Math.ceil((g.start + g.count) / 3))
          let firstNew = -1
          let keptInGroup = 0
          for (let t = triStart; t < triEnd; t++) {
            const mapped = origToNewTriOffset[t]
            if (mapped >= 0) {
              if (firstNew < 0) firstNew = mapped
              keptInGroup++
            }
          }
          if (keptInGroup > 0 && firstNew >= 0) {
            nextGroups.push({ start: firstNew, count: keptInGroup * 3, materialIndex: g.materialIndex })
          }
        }
        geom.clearGroups()
        for (const ng of nextGroups) {
          geom.addGroup(ng.start, ng.count, ng.materialIndex)
        }
      }
      geom.setIndex(validTriIndices)
    }
    rawBox.union(meshWorldBox)

    sanitizeAttributeNormals(geom, hasNonFinite && Boolean(geom.getAttribute('normal')))
    geom.computeBoundingBox()
    geom.computeBoundingSphere()

    node.userData.isGlbHost = true
    node.castShadow = true
    node.receiveShadow = true
    meshCount++
    triangleCount += validTris
  })

  for (const invalid of invalidMeshes) {
    removeInvalidHostMesh(invalid)
  }

  if (meshCount === 0 || triangleCount === 0 || rawBox.isEmpty()) {
    throw new GlbHostImportError(
      'NO_VALID_MESH',
      '模型中未包含有效的三角网格几何体。',
    )
  }

  const rawSize = rawBox.getSize(new Vector3())
  if (
    !Number.isFinite(rawSize.x) || !Number.isFinite(rawSize.y) || !Number.isFinite(rawSize.z) ||
    rawSize.length() <= 1e-5
  ) {
    throw new GlbHostImportError(
      'NO_VALID_MESH',
      '模型包围盒尺寸无效或退化为零。',
    )
  }

  const maxDim = Math.max(rawSize.x, rawSize.y, rawSize.z)
  let rawScale = 1.0
  if (typeof options.targetHeight === 'number' && Number.isFinite(options.targetHeight) && options.targetHeight > 0) {
    rawScale = options.targetHeight / Math.max(1e-2, rawSize.y)
  } else if (maxDim > 8) {
    rawScale = 4.0 / maxDim
    warnings.push(`导入模型尺寸较大（${maxDim.toFixed(2)}m），已自动缩放适配工作区。`)
  } else if (maxDim < 0.25) {
    rawScale = 1.5 / maxDim
    warnings.push(`导入模型尺寸过小（${maxDim.toFixed(3)}m），已自动放大适配工作区。`)
  }

  const minScale = options.maxScaleDown ?? 0.02
  const scaleApplied = Math.max(minScale, rawScale)
  gltf.scene.scale.multiplyScalar(scaleApplied)

  const scaledBox = computeFiniteGroupBox(group)
  const scaledCenter = scaledBox.getCenter(new Vector3())
  gltf.scene.position.x -= scaledCenter.x
  gltf.scene.position.z -= scaledCenter.z
  gltf.scene.position.y -= scaledBox.min.y

  const bounds = computeFiniteGroupBox(group)
  return {
    group,
    bounds,
    meshCount,
    triangleCount,
    scaleApplied,
    warnings,
  }
}
