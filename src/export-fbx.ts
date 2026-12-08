// Standards-compliant FBX 7.4 Binary (.fbx) + external PNG textures exporter.
// Produces genuine Kaydara FBX Binary 7400 files natively supported by Blender (io_scene_fbx),
// Unreal Engine, Unity, Maya, and 3ds Max — including multi-material slots, normals, UV0/UV1,
// vertex colors (COLOR_0), hierarchy transforms, and external relative texture paths ("textures/*.png").
import {
  BufferAttribute, DoubleSide, Euler, Material, Matrix3, Matrix4, Mesh, MeshStandardMaterial,
  Object3D, Quaternion, Texture, Vector3,
} from 'three'
import { zlibSync } from 'three/addons/libs/fflate.module.js'
import { textureToPngBytes, type ExportArchiveFile } from './export-zip'

type FbxArrayCode = 'i' | 'f' | 'd' | 'l'

type FbxProp =
  | { t: 'C'; v: number }
  | { t: 'Y'; v: number }
  | { t: 'I'; v: number }
  | { t: 'L'; v: number }
  | { t: 'F'; v: number }
  | { t: 'D'; v: number }
  | { t: 'S'; v: string }
  | { t: 'R'; v: Uint8Array }
  | { t: FbxArrayCode; count: number; encoding: 0 | 1; bytes: Uint8Array }

interface FbxNode {
  name: string
  props?: FbxProp[]
  children?: FbxNode[]
  /** Force writing empty 13-byte child terminator even when children is empty (FBX spec for container blocks). */
  forceBlock?: boolean
}

const textEnc = new TextEncoder()

function writeInt64LE(view: DataView, offset: number, value: number) {
  // Safe integer up to 2^53 - 1
  const big = BigInt(Math.trunc(value))
  view.setBigInt64(offset, big, true)
}

function packArrayProp(t: FbxArrayCode, count: number, raw: Uint8Array): FbxProp {
  // Match official FBX SDK / Blender encode_bin.py threshold: raw <= 128B stays uncompressed (0), > 128B uses zlib (1)
  if (raw.byteLength > 128) {
    const compressed = zlibSync(raw, { level: 1 })
    if (compressed.byteLength < raw.byteLength) {
      return { t, count, encoding: 1, bytes: compressed }
    }
  }
  return { t, count, encoding: 0, bytes: raw }
}

const P = {
  C: (v: number): FbxProp => ({ t: 'C', v }),
  Y: (v: number): FbxProp => ({ t: 'Y', v }),
  I: (v: number): FbxProp => ({ t: 'I', v }),
  L: (v: number): FbxProp => ({ t: 'L', v }),
  F: (v: number): FbxProp => ({ t: 'F', v }),
  D: (v: number): FbxProp => ({ t: 'D', v }),
  S: (v: string): FbxProp => ({ t: 'S', v }),
  R: (v: Uint8Array): FbxProp => ({ t: 'R', v }),
  i: (v: Int32Array | number[]): FbxProp => {
    const raw = new Uint8Array(v.length * 4)
    const dv = new DataView(raw.buffer)
    for (let k = 0; k < v.length; k++) dv.setInt32(k * 4, v[k], true)
    return packArrayProp('i', v.length, raw)
  },
  f: (v: Float32Array | number[]): FbxProp => {
    const raw = new Uint8Array(v.length * 4)
    const dv = new DataView(raw.buffer)
    for (let k = 0; k < v.length; k++) dv.setFloat32(k * 4, v[k], true)
    return packArrayProp('f', v.length, raw)
  },
  d: (v: Float64Array | number[]): FbxProp => {
    const raw = new Uint8Array(v.length * 8)
    const dv = new DataView(raw.buffer)
    for (let k = 0; k < v.length; k++) dv.setFloat64(k * 8, v[k], true)
    return packArrayProp('d', v.length, raw)
  },
  l: (v: number[]): FbxProp => {
    const raw = new Uint8Array(v.length * 8)
    const dv = new DataView(raw.buffer)
    for (let k = 0; k < v.length; k++) writeInt64LE(dv, k * 8, v[k])
    return packArrayProp('l', v.length, raw)
  },
}

function propByteLength(p: FbxProp): number {
  switch (p.t) {
    case 'C': return 2
    case 'Y': return 3
    case 'I': case 'F': return 5
    case 'L': case 'D': return 9
    case 'S': return 5 + textEnc.encode(p.v).length
    case 'R': return 5 + p.v.length
    case 'i': case 'f': case 'd': case 'l': return 13 + p.bytes.byteLength
  }
}

function nodeByteLength(node: FbxNode): number {
  const nameBytes = textEnc.encode(node.name)
  let propsLen = 0
  if (node.props) {
    for (const p of node.props) propsLen += propByteLength(p)
  }
  const hasChildren = Boolean(node.children && node.children.length > 0) || Boolean(node.forceBlock)
  let childrenLen = 0
  if (node.children) {
    for (const c of node.children) childrenLen += nodeByteLength(c)
  }
  return 13 + nameBytes.length + propsLen + (hasChildren ? childrenLen + 13 : 0)
}

function writeProp(buf: Uint8Array, view: DataView, offset: number, p: FbxProp): number {
  buf[offset++] = p.t.charCodeAt(0)
  switch (p.t) {
    case 'C':
      buf[offset++] = p.v & 0xff
      return offset
    case 'Y':
      view.setInt16(offset, p.v, true)
      return offset + 2
    case 'I':
      view.setInt32(offset, p.v, true)
      return offset + 4
    case 'F':
      view.setFloat32(offset, p.v, true)
      return offset + 4
    case 'L':
      writeInt64LE(view, offset, p.v)
      return offset + 8
    case 'D':
      view.setFloat64(offset, p.v, true)
      return offset + 8
    case 'S': {
      const bytes = textEnc.encode(p.v)
      view.setUint32(offset, bytes.length, true)
      offset += 4
      buf.set(bytes, offset)
      return offset + bytes.length
    }
    case 'R': {
      view.setUint32(offset, p.v.length, true)
      offset += 4
      buf.set(p.v, offset)
      return offset + p.v.length
    }
    case 'i':
    case 'f':
    case 'd':
    case 'l': {
      view.setUint32(offset, p.count, true)
      view.setUint32(offset + 4, p.encoding, true)
      view.setUint32(offset + 8, p.bytes.byteLength, true)
      offset += 12
      buf.set(p.bytes, offset)
      return offset + p.bytes.byteLength
    }
  }
}

function writeNode(buf: Uint8Array, view: DataView, offset: number, node: FbxNode): number {
  const start = offset
  const nameBytes = textEnc.encode(node.name)
  const props = node.props ?? []
  let propsLen = 0
  for (const p of props) propsLen += propByteLength(p)
  const totalLen = nodeByteLength(node)
  const endOffset = start + totalLen

  view.setUint32(offset, endOffset, true)
  view.setUint32(offset + 4, props.length, true)
  view.setUint32(offset + 8, propsLen, true)
  buf[offset + 12] = nameBytes.length
  offset += 13
  buf.set(nameBytes, offset)
  offset += nameBytes.length

  for (const p of props) {
    offset = writeProp(buf, view, offset, p)
  }

  const hasChildren = Boolean(node.children && node.children.length > 0) || Boolean(node.forceBlock)
  if (node.children) {
    for (const c of node.children) {
      offset = writeNode(buf, view, offset, c)
    }
  }
  if (hasChildren) {
    // 13-byte null sentinel (buffer is zero-initialized)
    offset += 13
  }
  return offset
}

// Official Autodesk FBX 7400 timestamp-locked FileId / FootId / CreationTime signature triplet
// required by Autodesk C++ FBX SDK (Unreal Engine Interchange FFbxParser, Maya, 3ds Max, MotionBuilder).
const FBX_FIXED_CREATION_TIME = '1970-01-01 10:00:00:000'
const FBX_FIXED_FILE_ID = new Uint8Array([
  0x28, 0xb3, 0x2a, 0xeb, 0xb6, 0x24, 0xcc, 0xc2,
  0xbf, 0xc8, 0xb0, 0x2a, 0xa9, 0x2b, 0xfc, 0xf1,
])
const FBX_FIXED_FOOTER_ID = new Uint8Array([
  0xfa, 0xbc, 0xab, 0x09, 0xd0, 0xc8, 0xd4, 0x66,
  0xb1, 0x76, 0xfb, 0x83, 0x1c, 0xf7, 0x26, 0x7e,
])
const FBX_FOOTER_MAGIC = new Uint8Array([
  0xf8, 0x5a, 0x8c, 0x6a, 0xde, 0xf5, 0xd9, 0x7e,
  0xec, 0xe9, 0x0c, 0xe3, 0x75, 0x8f, 0x29, 0x0b,
])

function serializeFbxBinary(topNodes: FbxNode[]): Uint8Array {
  const headerMagic = 'Kaydara FBX Binary  \0'
  const headerLen = 27
  let bodyLen = 0
  for (const n of topNodes) bodyLen += nodeByteLength(n)
  // Top-level 13-byte null sentinel + FBX 7400 footer:
  //   _FOOT_ID (16B) -> 4 zero bytes -> 1..16 zero bytes to 16B boundary -> version (4B) -> 120 zero bytes -> magic (16B)
  const sentinelLen = 13
  const afterIdAnd4Zero = headerLen + bodyLen + sentinelLen + FBX_FIXED_FOOTER_ID.length + 4
  const padLen = (((afterIdAnd4Zero + 15) & ~15) - afterIdAnd4Zero) || 16
  const totalLen = afterIdAnd4Zero + padLen + 4 + 120 + FBX_FOOTER_MAGIC.length
  const buf = new Uint8Array(totalLen)
  const view = new DataView(buf.buffer)

  for (let i = 0; i < headerMagic.length; i++) buf[i] = headerMagic.charCodeAt(i)
  buf[21] = 0x1a
  buf[22] = 0x00
  view.setUint32(23, 7400, true)

  let offset = headerLen
  for (const n of topNodes) {
    offset = writeNode(buf, view, offset, n)
  }
  offset += sentinelLen
  buf.set(FBX_FIXED_FOOTER_ID, offset)
  offset += FBX_FIXED_FOOTER_ID.length + 4 + padLen
  view.setUint32(offset, 7400, true)
  offset += 4 + 120
  buf.set(FBX_FOOTER_MAGIC, offset)
  return buf
}

function linearToSrgbFloat(lin: number): number {
  const c = lin <= 0 ? 0 : lin >= 1 ? 1 : lin
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
}

function sanitizeFileBase(raw: string): string {
  const clean = raw.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '')
  return clean ? clean.slice(0, 48) : 'Texture'
}

interface TextureRecord {
  texId: number
  vidId: number
  texName: string
  relPath: string
  tex: Texture
}

interface MaterialRecord {
  matId: number
  name: string
  mat: Material
  diffuseTex?: TextureRecord
  normalTex?: TextureRecord
  aoTex?: TextureRecord
  roughnessTex?: TextureRecord
}

export interface FbxGrowthClipDef {
  name: string
  duration: number
  times: number[]
  morphWeights: number[][]
  scalarCurves?: Record<string, number[]>
}

export interface FbxHarvestBoneDef {
  /** Child bone name under `Root` (`"Fruit_01"`, `"Fruit_02"`, ...). */
  name: string
  /** Bind-pose attachment socket `[x, y, z]` in `preparedRoot` coordinates (meters). */
  position: [number, number, number]
}

export interface FbxGrowthAnimMeta {
  targetNames: string[]
  sampleFractions?: Float32Array | number[]
  duration: number
  clipName: string
  clips?: FbxGrowthClipDef[]
  /** Optional per-fruit child bones (`Fruit_01 .. Fruit_0N`) parented under `Root` for harvestable crops. */
  harvestBones?: FbxHarvestBoneDef[]
  /** Optional lookup for per-vertex bone indices (`0 = Root`, `1..N = Fruit_01..Fruit_0N`) on merged geometries. */
  resolveVertexBoneIndices?: (geo: import('three').BufferGeometry) => Uint16Array | undefined
}

export interface FbxExportBundle {
  fbxBytes: Uint8Array
  files: ExportArchiveFile[]
  textureFiles: string[]
  meshCount: number
  materialCount: number
  morphTargetCount: number
  animationStackCount: number
  animationNames: string[]
  boneNames?: string[]
}

const FBX_KTIME_ONE_SECOND = 46186158000
const IDENTITY_MAT4_F64 = new Float64Array([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1,
])

function makeTranslationMat4F64(tx: number, ty: number, tz: number): Float64Array {
  if (Math.abs(tx) <= 1e-9 && Math.abs(ty) <= 1e-9 && Math.abs(tz) <= 1e-9) {
    return IDENTITY_MAT4_F64
  }
  return new Float64Array([
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    tx, ty, tz, 1,
  ])
}

function isIdentityMat4(m: Matrix4, eps = 1e-6): boolean {
  const e = m.elements
  return (
    Math.abs(e[0] - 1) <= eps && Math.abs(e[4]) <= eps && Math.abs(e[8]) <= eps && Math.abs(e[12]) <= eps &&
    Math.abs(e[1]) <= eps && Math.abs(e[5] - 1) <= eps && Math.abs(e[9]) <= eps && Math.abs(e[13]) <= eps &&
    Math.abs(e[2]) <= eps && Math.abs(e[6]) <= eps && Math.abs(e[10] - 1) <= eps && Math.abs(e[14]) <= eps &&
    Math.abs(e[3]) <= eps && Math.abs(e[7]) <= eps && Math.abs(e[11]) <= eps && Math.abs(e[15] - 1) <= eps
  )
}

/**
 * Encodes a prepared Three.js Object3D hierarchy (from `prepareGlbScene`) into a real FBX 7.4 Binary
 * file plus external `textures/*.png` files linked via standard relative FBX Video/Texture nodes.
 * When `growthAnim` is provided and meshes carry `morphAttributes.position`, also emits native FBX 7.4
 * `Root` Bone + `Skin` + `BlendShape` (`Shape` deltas) + `AnimationStack` (`DeformPercent` 0 -> 100 -> 0)
 * so Unreal Engine 5, Unity, Blender, and Maya import a ready-to-play SkeletalMesh + AnimSequence!
 */
export async function exportSceneToFbxBundle(
  preparedRoot: Object3D,
  baseName: string,
  growthAnim?: FbxGrowthAnimMeta,
): Promise<FbxExportBundle> {
  preparedRoot.updateMatrixWorld(true)

  let nextId = 1000001
  const allocId = () => nextId++

  const textureFiles: ExportArchiveFile[] = []
  const usedTexPaths = new Set<string>()
  const texMap = new Map<Texture, TextureRecord>()

  async function registerTexture(tex: Texture | null | undefined, matName: string, channel: string): Promise<TextureRecord | undefined> {
    if (!tex) return undefined
    const existing = texMap.get(tex)
    if (existing) return existing
    const png = await textureToPngBytes(tex)
    if (!png || png.length < 8) return undefined
    const base = sanitizeFileBase(`${matName}_${channel}`)
    let relPath = `textures/${base}.png`
    let suffix = 2
    while (usedTexPaths.has(relPath.toLowerCase())) {
      relPath = `textures/${base}_${suffix++}.png`
    }
    usedTexPaths.add(relPath.toLowerCase())
    const rec: TextureRecord = {
      texId: allocId(),
      vidId: allocId(),
      texName: `${base}_${channel}`,
      relPath,
      tex,
    }
    texMap.set(tex, rec)
    textureFiles.push({ path: relPath, data: png })
    return rec
  }

  const matRecords = new Map<Material, MaterialRecord>()
  async function registerMaterial(mat: Material): Promise<MaterialRecord> {
    const existing = matRecords.get(mat)
    if (existing) return existing
    const name = (mat.name || `Material_${matRecords.size + 1}`).trim()
    const rec: MaterialRecord = {
      matId: allocId(),
      name,
      mat,
    }
    matRecords.set(mat, rec)
    if (mat instanceof MeshStandardMaterial) {
      rec.diffuseTex = await registerTexture(mat.map, name, 'BaseColor')
      rec.normalTex = await registerTexture(mat.normalMap, name, 'Normal')
      rec.aoTex = await registerTexture(mat.aoMap, name, 'AO')
      rec.roughnessTex = await registerTexture(mat.roughnessMap, name, 'Roughness')
    }
    return rec
  }

  // Collect all meshes in deterministic traversal order
  const meshes: Mesh[] = []
  preparedRoot.traverse(node => {
    if (node instanceof Mesh && node.geometry.getAttribute('position')) {
      meshes.push(node)
    }
  })

  // Register all materials & textures asynchronously
  const meshMatLists = new Map<Mesh, MaterialRecord[]>()
  for (const mesh of meshes) {
    const rawMats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    const recs: MaterialRecord[] = []
    for (const m of rawMats) {
      if (m) recs.push(await registerMaterial(m))
    }
    meshMatLists.set(mesh, recs)
  }

  const invRoot = preparedRoot.matrixWorld.clone().invert()
  const relMat = new Matrix4()
  const linMat3 = new Matrix3()
  const normMat3 = new Matrix3()
  const vTmp = new Vector3()
  const posV = new Vector3()
  const quat = new Quaternion()
  const scaleV = new Vector3()
  const euler = new Euler()
  const RAD2DEG = 180 / Math.PI

  const objectNodes: FbxNode[] = []
  const connections: FbxNode[] = []

  const p70 = (name: string, type1: string, type2: string, flags: string, ...vals: FbxProp[]): FbxNode => ({
    name: 'P',
    props: [P.S(name), P.S(type1), P.S(type2), P.S(flags), ...vals],
  })

  const morphK = growthAnim && growthAnim.targetNames.length >= 1 ? growthAnim.targetNames.length : 0
  const hasAnyAnimatedMesh = morphK >= 1 && meshes.some(m => m.geometry.morphAttributes?.position?.length === morphK)
  const scalarPropNames = Array.from(new Set(
    (growthAnim?.clips ?? []).flatMap(c => Object.keys(c.scalarCurves ?? {})),
  ))
  let rootAttrId = 0
  let rootBoneId = 0
  interface EmittedBoneRecord {
    boneIndex: number
    name: string
    attrId: number
    boneId: number
    position: [number, number, number]
    worldMat: Float64Array
    invWorldMat: Float64Array
  }
  const allBoneRecords: EmittedBoneRecord[] = []
  const skinnedModelIds: number[] = []
  const animChannelRecords: { chanId: number; k: number }[] = []
  let shapeGeoCount = 0
  let deformerCount = 0

  if (hasAnyAnimatedMesh) {
    rootAttrId = allocId()
    rootBoneId = allocId()
    objectNodes.push({
      name: 'NodeAttribute',
      props: [P.L(rootAttrId), P.S('Root\0\x01NodeAttribute'), P.S('LimbNode')],
      children: [
        { name: 'TypeFlags', props: [P.S('Skeleton')] },
        {
          name: 'Properties70',
          children: [p70('Size', 'double', 'Number', '', P.D(10.0))],
        },
      ],
    })
    objectNodes.push({
      name: 'Model',
      props: [P.L(rootBoneId), P.S('Root\0\x01Model'), P.S('LimbNode')],
      children: [
        { name: 'Version', props: [P.I(232)] },
        {
          name: 'Properties70',
          children: [
            p70('Lcl Translation', 'Lcl Translation', '', 'A', P.D(0), P.D(0), P.D(0)),
            p70('Lcl Rotation', 'Lcl Rotation', '', 'A', P.D(0), P.D(0), P.D(0)),
            p70('Lcl Scaling', 'Lcl Scaling', '', 'A', P.D(1), P.D(1), P.D(1)),
            p70('DefaultAttributeIndex', 'int', 'Integer', '', P.I(0)),
            p70('InheritType', 'enum', '', '', P.I(1)),
            ...scalarPropNames.map(prop =>
              p70(prop, 'Number', '', 'A+U', P.D(prop === 'Stage' ? 4.0 : prop === 'Ripeness' ? 1.0 : 0.0)),
            ),
          ],
        },
        { name: 'MultiLayer', props: [P.I(0)] },
        { name: 'MultiTake', props: [P.I(0)] },
        { name: 'Shading', props: [P.C(1)] },
        { name: 'Culling', props: [P.S('CullingOff')] },
      ],
    })
    connections.push({ name: 'C', props: [P.S('OO'), P.L(rootBoneId), P.L(0)] })
    connections.push({ name: 'C', props: [P.S('OO'), P.L(rootAttrId), P.L(rootBoneId)] })
    allBoneRecords.push({
      boneIndex: 0,
      name: 'Root',
      attrId: rootAttrId,
      boneId: rootBoneId,
      position: [0, 0, 0],
      worldMat: IDENTITY_MAT4_F64,
      invWorldMat: IDENTITY_MAT4_F64,
    })

    const usedBoneNames = new Set<string>(['Root'])
    for (const hb of growthAnim?.harvestBones ?? []) {
      const cleanRaw = (hb.name || `Fruit_${allBoneRecords.length}`)
        .replace(/[^A-Za-z0-9_]+/g, '_')
        .replace(/^_+|_+$/g, '') || `Fruit_${allBoneRecords.length}`
      let bName = cleanRaw
      let sfx = 2
      while (usedBoneNames.has(bName)) bName = `${cleanRaw}_${sfx++}`
      usedBoneNames.add(bName)

      const cAttrId = allocId()
      const cBoneId = allocId()
      const [px, py, pz] = hb.position
      objectNodes.push({
        name: 'NodeAttribute',
        props: [P.L(cAttrId), P.S(`${bName}\0\x01NodeAttribute`), P.S('LimbNode')],
        children: [
          { name: 'TypeFlags', props: [P.S('Skeleton')] },
          {
            name: 'Properties70',
            children: [p70('Size', 'double', 'Number', '', P.D(4.0))],
          },
        ],
      })
      objectNodes.push({
        name: 'Model',
        props: [P.L(cBoneId), P.S(`${bName}\0\x01Model`), P.S('LimbNode')],
        children: [
          { name: 'Version', props: [P.I(232)] },
          {
            name: 'Properties70',
            children: [
              p70('Lcl Translation', 'Lcl Translation', '', 'A', P.D(px), P.D(py), P.D(pz)),
              p70('Lcl Rotation', 'Lcl Rotation', '', 'A', P.D(0), P.D(0), P.D(0)),
              p70('Lcl Scaling', 'Lcl Scaling', '', 'A', P.D(1), P.D(1), P.D(1)),
              p70('DefaultAttributeIndex', 'int', 'Integer', '', P.I(0)),
              p70('InheritType', 'enum', '', '', P.I(1)),
            ],
          },
          { name: 'MultiLayer', props: [P.I(0)] },
          { name: 'MultiTake', props: [P.I(0)] },
          { name: 'Shading', props: [P.C(1)] },
          { name: 'Culling', props: [P.S('CullingOff')] },
        ],
      })
      connections.push({ name: 'C', props: [P.S('OO'), P.L(cBoneId), P.L(rootBoneId)] })
      connections.push({ name: 'C', props: [P.S('OO'), P.L(cAttrId), P.L(cBoneId)] })
      allBoneRecords.push({
        boneIndex: allBoneRecords.length,
        name: bName,
        attrId: cAttrId,
        boneId: cBoneId,
        position: [px, py, pz],
        worldMat: makeTranslationMat4F64(px, py, pz),
        invWorldMat: makeTranslationMat4F64(-px, -py, -pz),
      })
    }
  }

  for (let mi = 0; mi < meshes.length; mi++) {
    const mesh = meshes[mi]
    const geo = mesh.geometry
    const posAttr = geo.getAttribute('position') as BufferAttribute
    const normAttr = geo.getAttribute('normal') as BufferAttribute | undefined
    const uvAttr = geo.getAttribute('uv') as BufferAttribute | undefined
    const uv1Attr = geo.getAttribute('uv1') as BufferAttribute | undefined
    const colAttr = geo.getAttribute('color') as BufferAttribute | undefined
    const idxAttr = geo.index
    const morphPos = morphK >= 1 ? geo.morphAttributes?.position : undefined
    const isAnimMesh = Boolean(hasAnyAnimatedMesh && morphPos && morphPos.length === morphK)

    relMat.multiplyMatrices(invRoot, mesh.matrixWorld)
    const bakeRelMat = isAnimMesh && !isIdentityMat4(relMat)
    const flipWinding = bakeRelMat && relMat.determinant() < 0
    if (bakeRelMat) {
      linMat3.setFromMatrix4(relMat)
      normMat3.getNormalMatrix(relMat)
    }

    const vCount = posAttr.count
    const vertices = new Float64Array(vCount * 3)
    for (let i = 0; i < vCount; i++) {
      if (bakeRelMat) {
        vTmp.fromBufferAttribute(posAttr, i).applyMatrix4(relMat)
        vertices[i * 3] = vTmp.x
        vertices[i * 3 + 1] = vTmp.y
        vertices[i * 3 + 2] = vTmp.z
      } else {
        vertices[i * 3] = posAttr.getX(i)
        vertices[i * 3 + 1] = posAttr.getY(i)
        vertices[i * 3 + 2] = posAttr.getZ(i)
      }
    }

    const triCount = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(vCount / 3)
    const polyIdx = new Int32Array(triCount * 3)
    for (let t = 0; t < triCount; t++) {
      const a = idxAttr ? idxAttr.getX(t * 3) : t * 3
      const bRaw = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1
      const cRaw = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2
      const b = flipWinding ? cRaw : bRaw
      const c = flipWinding ? bRaw : cRaw
      polyIdx[t * 3] = a
      polyIdx[t * 3 + 1] = b
      polyIdx[t * 3 + 2] = -(c + 1) // FBX polygon terminator
    }

    const geoId = allocId()
    const modelId = allocId()
    const rawMeshName = (mesh.name || `Mesh_${mi + 1}`).replace(/[\0/\\:|]+/g, '_').replace(/\s+/g, '_').replace(/^_+|_+$/g, '')
    const meshName = rawMeshName || `Mesh_${mi + 1}`
    const mats = meshMatLists.get(mesh) ?? []

    const geoPropsChildren: FbxNode[] = []
    if (isAnimMesh && growthAnim) {
      for (let k = 0; k < morphK; k++) {
        const tName = growthAnim.targetNames[k] || `growth_${String(k).padStart(2, '0')}`
        geoPropsChildren.push(p70(tName, 'Number', '', 'A+', P.D(0.0)))
      }
    }
    const geoChildren: FbxNode[] = [
      {
        name: 'Properties70',
        children: geoPropsChildren,
        forceBlock: true,
      },
      { name: 'GeometryVersion', props: [P.I(124)] },
      { name: 'Vertices', props: [P.d(vertices)] },
      { name: 'PolygonVertexIndex', props: [P.i(polyIdx)] },
    ]
    const layerElements: FbxNode[] = []

    if (triCount > 0) {
      const smoothArr = new Int32Array(triCount)
      smoothArr.fill(1)
      geoChildren.push({
        name: 'LayerElementSmoothing',
        props: [P.I(0)],
        children: [
          { name: 'Version', props: [P.I(102)] },
          { name: 'Name', props: [P.S('')] },
          { name: 'MappingInformationType', props: [P.S('ByPolygon')] },
          { name: 'ReferenceInformationType', props: [P.S('Direct')] },
          { name: 'Smoothing', props: [P.i(smoothArr)] },
        ],
      })
      layerElements.push({
        name: 'LayerElement',
        children: [
          { name: 'Type', props: [P.S('LayerElementSmoothing')] },
          { name: 'TypedIndex', props: [P.I(0)] },
        ],
      })
    }

    if (normAttr) {
      const normals = new Float64Array(vCount * 3)
      for (let i = 0; i < vCount; i++) {
        if (bakeRelMat) {
          vTmp.fromBufferAttribute(normAttr, i).applyMatrix3(normMat3)
          if (vTmp.lengthSq() > 1e-10) vTmp.normalize()
          else vTmp.set(0, 1, 0)
          normals[i * 3] = vTmp.x
          normals[i * 3 + 1] = vTmp.y
          normals[i * 3 + 2] = vTmp.z
        } else {
          normals[i * 3] = normAttr.getX(i)
          normals[i * 3 + 1] = normAttr.getY(i)
          normals[i * 3 + 2] = normAttr.getZ(i)
        }
      }
      geoChildren.push({
        name: 'LayerElementNormal',
        props: [P.I(0)],
        children: [
          { name: 'Version', props: [P.I(101)] },
          { name: 'Name', props: [P.S('')] },
          { name: 'MappingInformationType', props: [P.S('ByVertice')] },
          { name: 'ReferenceInformationType', props: [P.S('Direct')] },
          { name: 'Normals', props: [P.d(normals)] },
        ],
      })
      layerElements.push({
        name: 'LayerElement',
        children: [
          { name: 'Type', props: [P.S('LayerElementNormal')] },
          { name: 'TypedIndex', props: [P.I(0)] },
        ],
      })
    }

    if (uvAttr) {
      // FBX uses OpenGL bottom-left UV origin (v=0 bottom, v=1 top). Three.js textures default to flipY=true
      // (matching FBX directly), whereas glTF-native textures set flipY=false (v=0 top, v=1 bottom) and must
      // invert v -> 1 - v for FBX importers (Blender, Maya, Unity, UE) to sample the right texel row.
      const needsFlipV = mats.some(m => {
        const s = m.mat instanceof MeshStandardMaterial ? m.mat : undefined
        const primary = s?.normalMap ?? s?.map ?? s?.aoMap
        return Boolean(primary && primary.flipY === false)
      })
      const uvs = new Float64Array(vCount * 2)
      for (let i = 0; i < vCount; i++) {
        uvs[i * 2] = uvAttr.getX(i)
        uvs[i * 2 + 1] = needsFlipV ? 1 - uvAttr.getY(i) : uvAttr.getY(i)
      }
      geoChildren.push({
        name: 'LayerElementUV',
        props: [P.I(0)],
        children: [
          { name: 'Version', props: [P.I(101)] },
          { name: 'Name', props: [P.S('UVMap')] },
          { name: 'MappingInformationType', props: [P.S('ByVertice')] },
          { name: 'ReferenceInformationType', props: [P.S('Direct')] },
          { name: 'UV', props: [P.d(uvs)] },
        ],
      })
      layerElements.push({
        name: 'LayerElement',
        children: [
          { name: 'Type', props: [P.S('LayerElementUV')] },
          { name: 'TypedIndex', props: [P.I(0)] },
        ],
      })
    }

    const layer1Elements: FbxNode[] = []
    if (uv1Attr) {
      const uv1s = new Float64Array(vCount * 2)
      for (let i = 0; i < vCount; i++) {
        uv1s[i * 2] = uv1Attr.getX(i)
        uv1s[i * 2 + 1] = uv1Attr.getY(i)
      }
      geoChildren.push({
        name: 'LayerElementUV',
        props: [P.I(1)],
        children: [
          { name: 'Version', props: [P.I(101)] },
          { name: 'Name', props: [P.S('WindUV')] },
          { name: 'MappingInformationType', props: [P.S('ByVertice')] },
          { name: 'ReferenceInformationType', props: [P.S('Direct')] },
          { name: 'UV', props: [P.d(uv1s)] },
        ],
      })
      // In Autodesk FBX SDK, each FbxLayer holds one diffuse UV channel; UV1 (WindUV) must reside on Layer 1
      layer1Elements.push({
        name: 'LayerElement',
        children: [
          { name: 'Type', props: [P.S('LayerElementUV')] },
          { name: 'TypedIndex', props: [P.I(1)] },
        ],
      })
    }

    if (colAttr) {
      const cols = new Float64Array(vCount * 4)
      for (let i = 0; i < vCount; i++) {
        cols[i * 4] = linearToSrgbFloat(colAttr.getX(i))
        cols[i * 4 + 1] = linearToSrgbFloat(colAttr.getY(i))
        cols[i * 4 + 2] = linearToSrgbFloat(colAttr.getZ(i))
        cols[i * 4 + 3] = 1.0
      }
      geoChildren.push({
        name: 'LayerElementColor',
        props: [P.I(0)],
        children: [
          { name: 'Version', props: [P.I(101)] },
          { name: 'Name', props: [P.S('Col')] },
          { name: 'MappingInformationType', props: [P.S('ByVertice')] },
          { name: 'ReferenceInformationType', props: [P.S('Direct')] },
          { name: 'Colors', props: [P.d(cols)] },
        ],
      })
      layerElements.push({
        name: 'LayerElement',
        children: [
          { name: 'Type', props: [P.S('LayerElementColor')] },
          { name: 'TypedIndex', props: [P.I(0)] },
        ],
      })
    }

    if (mats.length > 0) {
      if (mats.length === 1 || geo.groups.length === 0) {
        geoChildren.push({
          name: 'LayerElementMaterial',
          props: [P.I(0)],
          children: [
            { name: 'Version', props: [P.I(101)] },
            { name: 'Name', props: [P.S('')] },
            { name: 'MappingInformationType', props: [P.S('AllSame')] },
            { name: 'ReferenceInformationType', props: [P.S('IndexToDirect')] },
            { name: 'Materials', props: [P.i([0])] },
          ],
        })
      } else {
        const polyMats = new Int32Array(triCount)
        for (const g of geo.groups) {
          const mIdx = Math.max(0, Math.min(mats.length - 1, g.materialIndex ?? 0))
          const startTri = Math.floor(g.start / 3)
          const endTri = Math.min(triCount, Math.floor((g.start + g.count) / 3))
          for (let t = startTri; t < endTri; t++) polyMats[t] = mIdx
        }
        geoChildren.push({
          name: 'LayerElementMaterial',
          props: [P.I(0)],
          children: [
            { name: 'Version', props: [P.I(101)] },
            { name: 'Name', props: [P.S('')] },
            { name: 'MappingInformationType', props: [P.S('ByPolygon')] },
            { name: 'ReferenceInformationType', props: [P.S('IndexToDirect')] },
            { name: 'Materials', props: [P.i(polyMats)] },
          ],
        })
      }
      layerElements.push({
        name: 'LayerElement',
        children: [
          { name: 'Type', props: [P.S('LayerElementMaterial')] },
          { name: 'TypedIndex', props: [P.I(0)] },
        ],
      })
    }

    geoChildren.push({
      name: 'Layer',
      props: [P.I(0)],
      children: [{ name: 'Version', props: [P.I(100)] }, ...layerElements],
    })
    if (layer1Elements.length > 0) {
      geoChildren.push({
        name: 'Layer',
        props: [P.I(1)],
        children: [{ name: 'Version', props: [P.I(100)] }, ...layer1Elements],
      })
    }

    objectNodes.push({
      name: 'Geometry',
      props: [P.L(geoId), P.S(`${meshName}\0\x01Geometry`), P.S('Mesh')],
      children: geoChildren,
    })

    // Decompose transform relative to preparedRoot (identity when baked for animated SkinnedMesh)
    if (isAnimMesh) {
      posV.set(0, 0, 0)
      euler.set(0, 0, 0, 'XYZ')
      scaleV.set(1, 1, 1)
    } else {
      relMat.decompose(posV, quat, scaleV)
      euler.setFromQuaternion(quat, 'XYZ')
    }

    const isDoubleSided = mats.some(m => m.mat.side === DoubleSide)
    objectNodes.push({
      name: 'Model',
      props: [P.L(modelId), P.S(`${meshName}\0\x01Model`), P.S('Mesh')],
      children: [
        { name: 'Version', props: [P.I(232)] },
        {
          name: 'Properties70',
          children: [
            p70('Lcl Translation', 'Lcl Translation', '', 'A', P.D(posV.x), P.D(posV.y), P.D(posV.z)),
            p70('Lcl Rotation', 'Lcl Rotation', '', 'A', P.D(euler.x * RAD2DEG), P.D(euler.y * RAD2DEG), P.D(euler.z * RAD2DEG)),
            p70('Lcl Scaling', 'Lcl Scaling', '', 'A', P.D(scaleV.x), P.D(scaleV.y), P.D(scaleV.z)),
            p70('DefaultAttributeIndex', 'int', 'Integer', '', P.I(0)),
            p70('InheritType', 'enum', '', '', P.I(1)),
          ],
        },
        { name: 'MultiLayer', props: [P.I(0)] },
        { name: 'MultiTake', props: [P.I(0)] },
        { name: 'Shading', props: [P.C(1)] },
        { name: 'Culling', props: [P.S(isDoubleSided ? 'CullingOff' : 'CullingOn')] },
      ],
    })

    // Connect Model -> Scene Root (0), Geometry -> Model, Materials -> Model
    connections.push({ name: 'C', props: [P.S('OO'), P.L(modelId), P.L(0)] })
    connections.push({ name: 'C', props: [P.S('OO'), P.L(geoId), P.L(modelId)] })
    for (const m of mats) {
      connections.push({ name: 'C', props: [P.S('OO'), P.L(m.matId), P.L(modelId)] })
    }

    if (isAnimMesh && morphPos && growthAnim) {
      skinnedModelIds.push(modelId)

      // 1. Skin + Per-Bone Clusters (`Root` + optional `Fruit_01..Fruit_0N` harvest child bones!)
      const skinId = allocId()
      deformerCount += 1
      objectNodes.push({
        name: 'Deformer',
        props: [P.L(skinId), P.S(`${meshName}_Skin\0\x01Deformer`), P.S('Skin')],
        children: [
          { name: 'Version', props: [P.I(101)] },
          { name: 'Link_DeformAcuracy', props: [P.D(50.0)] },
        ],
      })
      connections.push({ name: 'C', props: [P.S('OO'), P.L(skinId), P.L(geoId)] })

      const nBones = Math.max(1, allBoneRecords.length)
      const vBoneArr = growthAnim.resolveVertexBoneIndices?.(geo)
      const meshBoneFallback = typeof mesh.userData?.harvestBoneIndex === 'number'
        ? Math.trunc(mesh.userData.harvestBoneIndex)
        : 0
      const buckets: number[][] = Array.from({ length: nBones }, () => [])
      for (let i = 0; i < vCount; i++) {
        const rawB = vBoneArr && i < vBoneArr.length ? vBoneArr[i] : meshBoneFallback
        const bIdx = rawB >= 0 && rawB < nBones ? rawB : 0
        buckets[bIdx].push(i)
      }

      for (let bIdx = 0; bIdx < nBones; bIdx++) {
        const bVerts = buckets[bIdx]
        if (bVerts.length === 0) continue
        const boneRec = allBoneRecords[bIdx]
        const clusterId = allocId()
        deformerCount += 1
        const vertIndices = Int32Array.from(bVerts)
        const vertWeights = new Float64Array(bVerts.length)
        vertWeights.fill(1.0)
        objectNodes.push({
          name: 'Deformer',
          props: [P.L(clusterId), P.S(`${boneRec.name}\0\x01SubDeformer`), P.S('Cluster')],
          children: [
            { name: 'Version', props: [P.I(100)] },
            { name: 'UserData', props: [P.S(''), P.S('')] },
            { name: 'Indexes', props: [P.i(vertIndices)] },
            { name: 'Weights', props: [P.d(vertWeights)] },
            // Autodesk FBX 7.4 spec (`export_fbx_bin.py:1906-1909`):
            // Transform = M_world(bone)^-1 * M_world(mesh) (= M_world(bone)^-1 since animated mesh is baked to I)
            // TransformLink = M_world(bone)
            { name: 'Transform', props: [P.d(boneRec.invWorldMat)] },
            { name: 'TransformLink', props: [P.d(boneRec.worldMat)] },
            { name: 'TransformAssociateModel', props: [P.d(IDENTITY_MAT4_F64)] },
          ],
        })
        connections.push({ name: 'C', props: [P.S('OO'), P.L(clusterId), P.L(skinId)] })
        connections.push({ name: 'C', props: [P.S('OO'), P.L(boneRec.boneId), P.L(clusterId)] })
      }

      // 2. BlendShape + K BlendShapeChannels + sparse Shape delta geometries
      const bsId = allocId()
      deformerCount++
      objectNodes.push({
        name: 'Deformer',
        props: [P.L(bsId), P.S(`${meshName}_BlendShape\0\x01Deformer`), P.S('BlendShape')],
        children: [{ name: 'Version', props: [P.I(100)] }],
      })
      connections.push({ name: 'C', props: [P.S('OO'), P.L(bsId), P.L(geoId)] })

      for (let k = 0; k < morphK; k++) {
        const ma = morphPos[k]
        const targetName = growthAnim.targetNames[k] || `growth_${String(k).padStart(2, '0')}`
        const sparseIdx: number[] = []
        const sparseDeltas: number[] = []
        for (let i = 0; i < vCount; i++) {
          let dx = ma.getX(i), dy = ma.getY(i), dz = ma.getZ(i)
          if (bakeRelMat) {
            vTmp.set(dx, dy, dz).applyMatrix3(linMat3)
            dx = vTmp.x; dy = vTmp.y; dz = vTmp.z
          }
          if (Math.abs(dx) > 1e-6 || Math.abs(dy) > 1e-6 || Math.abs(dz) > 1e-6) {
            sparseIdx.push(i)
            sparseDeltas.push(dx, dy, dz)
          }
        }
        if (sparseIdx.length === 0) {
          sparseIdx.push(0)
          sparseDeltas.push(0, 0, 0)
        }
        const shapeGeoId = allocId()
        const chanId = allocId()
        shapeGeoCount++
        deformerCount++
        const fullWeights = new Float64Array(sparseIdx.length)
        fullWeights.fill(100.0)

        const shapeObjName = meshes.length > 1 ? `${meshName}_${targetName}` : targetName
        objectNodes.push({
          name: 'Geometry',
          props: [P.L(shapeGeoId), P.S(`${shapeObjName}\0\x01Geometry`), P.S('Shape')],
          children: [
            { name: 'Properties70', forceBlock: true },
            { name: 'Version', props: [P.I(100)] },
            { name: 'Indexes', props: [P.i(sparseIdx)] },
            { name: 'Vertices', props: [P.d(new Float64Array(sparseDeltas))] },
            { name: 'Normals', props: [P.d(new Float64Array(sparseIdx.length * 3))] },
          ],
        })
        objectNodes.push({
          name: 'Deformer',
          props: [P.L(chanId), P.S(`${targetName}\0\x01SubDeformer`), P.S('BlendShapeChannel')],
          children: [
            { name: 'Version', props: [P.I(100)] },
            { name: 'DeformPercent', props: [P.D(0.0)] },
            { name: 'FullWeights', props: [P.d(fullWeights)] },
          ],
        })
        connections.push({ name: 'C', props: [P.S('OO'), P.L(chanId), P.L(bsId)] })
        connections.push({ name: 'C', props: [P.S('OO'), P.L(shapeGeoId), P.L(chanId)] })
        animChannelRecords.push({ chanId, k })
      }
    }
  }

  // Emit Materials
  for (const rec of matRecords.values()) {
    const std = rec.mat instanceof MeshStandardMaterial ? rec.mat : undefined
    const col = std ? std.color : { r: 1, g: 1, b: 1 }
    const rough = std ? std.roughness : 0.85
    const shininess = Math.max(2, Math.round((1 - rough) * 64))
    const opacity = std ? std.opacity : 1.0
    objectNodes.push({
      name: 'Material',
      props: [P.L(rec.matId), P.S(`${rec.name}\0\x01Material`), P.S('')],
      children: [
        { name: 'Version', props: [P.I(102)] },
        { name: 'ShadingModel', props: [P.S('phong')] },
        { name: 'MultiLayer', props: [P.I(0)] },
        {
          name: 'Properties70',
          children: [
            p70('DiffuseColor', 'Color', '', 'A', P.D(linearToSrgbFloat(col.r)), P.D(linearToSrgbFloat(col.g)), P.D(linearToSrgbFloat(col.b))),
            p70('DiffuseFactor', 'Number', '', 'A', P.D(1.0)),
            p70('AmbientColor', 'Color', '', 'A', P.D(0.05), P.D(0.05), P.D(0.05)),
            p70('SpecularColor', 'Color', '', 'A', P.D(0.15), P.D(0.15), P.D(0.15)),
            p70('SpecularFactor', 'Number', '', 'A', P.D(Math.max(0.05, 1 - rough))),
            p70('ShininessExponent', 'Number', '', 'A', P.D(shininess)),
            p70('Opacity', 'Number', '', 'A', P.D(opacity)),
            p70('TransparencyFactor', 'Number', '', 'A', P.D(1 - opacity)),
          ],
        },
      ],
    })
    if (rec.diffuseTex) {
      connections.push({ name: 'C', props: [P.S('OP'), P.L(rec.diffuseTex.texId), P.L(rec.matId), P.S('DiffuseColor')] })
    }
    if (rec.normalTex) {
      connections.push({ name: 'C', props: [P.S('OP'), P.L(rec.normalTex.texId), P.L(rec.matId), P.S('NormalMap')] })
    }
    if (rec.aoTex) {
      connections.push({ name: 'C', props: [P.S('OP'), P.L(rec.aoTex.texId), P.L(rec.matId), P.S('AmbientColor')] })
    }
    if (rec.roughnessTex) {
      connections.push({ name: 'C', props: [P.S('OP'), P.L(rec.roughnessTex.texId), P.L(rec.matId), P.S('ShininessExponent')] })
    }
  }

  // Emit Textures & Videos
  for (const tr of texMap.values()) {
    objectNodes.push({
      name: 'Video',
      props: [P.L(tr.vidId), P.S(`${tr.texName}\0\x01Video`), P.S('Clip')],
      children: [
        { name: 'Type', props: [P.S('Clip')] },
        {
          name: 'Properties70',
          children: [p70('Path', 'KString', 'XRefUrl', '', P.S(tr.relPath))],
        },
        { name: 'UseMipMap', props: [P.I(0)] },
        { name: 'Filename', props: [P.S(tr.relPath)] },
        { name: 'RelativeFilename', props: [P.S(tr.relPath)] },
      ],
    })
    objectNodes.push({
      name: 'Texture',
      props: [P.L(tr.texId), P.S(`${tr.texName}\0\x01Texture`), P.S('')],
      children: [
        { name: 'Type', props: [P.S('TextureVideoClip')] },
        { name: 'Version', props: [P.I(202)] },
        { name: 'TextureName', props: [P.S(`${tr.texName}\0\x01Texture`)] },
        {
          name: 'Properties70',
          children: [
            p70('UVSet', 'KString', '', '', P.S('UVMap')),
            p70('UseMaterial', 'bool', '', '', P.I(1)),
          ],
        },
        { name: 'Media', props: [P.S(`${tr.texName}\0\x01Video`)] },
        { name: 'FileName', props: [P.S(tr.relPath)] },
        { name: 'RelativeFilename', props: [P.S(tr.relPath)] },
        { name: 'ModelUVTranslation', props: [P.D(0), P.D(0)] },
        { name: 'ModelUVScaling', props: [P.D(1), P.D(1)] },
        { name: 'Texture_Alpha_Source', props: [P.S('None')] },
        { name: 'Cropping', props: [P.I(0), P.I(0), P.I(0), P.I(0)] },
      ],
    })
    connections.push({ name: 'C', props: [P.S('OO'), P.L(tr.vidId), P.L(tr.texId)] })
  }

  // Emit BindPose + 1..N AnimationStack / AnimationLayer / AnimationCurveNode / AnimationCurve when animated
  let poseCount = 0
  let animStackCount = 0
  let animLayerCount = 0
  let animCurveNodeCount = 0
  let animCurveCount = 0
  let endKTime = 0
  const emittedTakes: { name: string; stopKTime: number }[] = []
  let activeClipName = growthAnim?.clipName || 'PlantGrowth'

  if (hasAnyAnimatedMesh && growthAnim) {
    const bindPoseId = allocId()
    poseCount = 1
    const poseNodes: FbxNode[] = [
      ...allBoneRecords.map(br => ({
        name: 'PoseNode',
        children: [
          { name: 'Node', props: [P.L(br.boneId)] },
          { name: 'Matrix', props: [P.d(br.worldMat)] },
        ],
      })),
      ...skinnedModelIds.map(mid => ({
        name: 'PoseNode',
        children: [
          { name: 'Node', props: [P.L(mid)] },
          { name: 'Matrix', props: [P.d(IDENTITY_MAT4_F64)] },
        ],
      })),
    ]
    objectNodes.push({
      name: 'Pose',
      props: [P.L(bindPoseId), P.S('BindPose\0\x01Pose'), P.S('BindPose')],
      children: [
        { name: 'Type', props: [P.S('BindPose')] },
        { name: 'Version', props: [P.I(100)] },
        { name: 'NbPoseNodes', props: [P.I(poseNodes.length)] },
        ...poseNodes,
      ],
    })

    const clipsToEmit: FbxGrowthClipDef[] = (() => {
      if (growthAnim.clips && growthAnim.clips.length > 0) {
        return growthAnim.clips
      }
      const duration = Math.max(0.2, growthAnim.duration)
      const sampleFracs = growthAnim.sampleFractions
      const times = new Array<number>(morphK + 1)
      for (let j = 0; j < morphK; j++) {
        const f = sampleFracs && j < sampleFracs.length ? sampleFracs[j] : j / morphK
        times[j] = Math.max(0, Math.min(1, f)) * duration
      }
      times[morphK] = duration
      const morphWeights = Array.from({ length: morphK }, (_, m) => {
        const w = new Array<number>(morphK + 1).fill(0)
        w[m] = 1.0
        return w
      })
      return [{
        name: growthAnim.clipName || 'PlantGrowth',
        duration,
        times,
        morphWeights,
      }]
    })()

    activeClipName = clipsToEmit[clipsToEmit.length - 1]?.name || activeClipName

    for (const clip of clipsToEmit) {
      const T = Math.max(2, clip.times.length)
      const kTimes: number[] = new Array(T)
      for (let j = 0; j < T; j++) {
        const sec = j < clip.times.length ? clip.times[j] : clip.duration
        const rawT = Math.round(Math.max(0, sec) * FBX_KTIME_ONE_SECOND)
        kTimes[j] = j > 0 && rawT <= kTimes[j - 1] ? kTimes[j - 1] + 1000 : rawT
      }
      const clipEndKTime = Math.max(Math.round(Math.max(0.2, clip.duration) * FBX_KTIME_ONE_SECOND), kTimes[T - 1])
      kTimes[T - 1] = clipEndKTime
      if (clipEndKTime > endKTime) endKTime = clipEndKTime

      const stackId = allocId()
      const layerId = allocId()
      animStackCount++
      animLayerCount++
      emittedTakes.push({ name: clip.name, stopKTime: clipEndKTime })

      objectNodes.push({
        name: 'AnimationStack',
        props: [P.L(stackId), P.S(`${clip.name}\0\x01AnimStack`), P.S('')],
        forceBlock: true,
        children: [
          {
            name: 'Properties70',
            children: [
              p70('LocalStart', 'KTime', 'Time', '', P.L(0)),
              p70('LocalStop', 'KTime', 'Time', '', P.L(clipEndKTime)),
              p70('ReferenceStart', 'KTime', 'Time', '', P.L(0)),
              p70('ReferenceStop', 'KTime', 'Time', '', P.L(clipEndKTime)),
            ],
          },
        ],
      })
      objectNodes.push({
        name: 'AnimationLayer',
        props: [P.L(layerId), P.S('BaseLayer\0\x01AnimLayer'), P.S('')],
        forceBlock: true,
      })
      connections.push({ name: 'C', props: [P.S('OO'), P.L(layerId), P.L(stackId)] })

      // Anchor Root bone translation track over [0, clipEndKTime] so UE5 registers the exact AnimSequence length
      const rootTNodeId = allocId()
      animCurveNodeCount++
      objectNodes.push({
        name: 'AnimationCurveNode',
        props: [P.L(rootTNodeId), P.S('T\0\x01AnimCurveNode'), P.S('')],
        children: [
          {
            name: 'Properties70',
            children: [
              p70('d|X', 'Number', '', 'A', P.D(0)),
              p70('d|Y', 'Number', '', 'A', P.D(0)),
              p70('d|Z', 'Number', '', 'A', P.D(0)),
            ],
          },
        ],
      })
      connections.push({ name: 'C', props: [P.S('OO'), P.L(rootTNodeId), P.L(layerId)] })
      connections.push({ name: 'C', props: [P.S('OP'), P.L(rootTNodeId), P.L(rootBoneId), P.S('Lcl Translation')] })
      for (const axis of ['d|X', 'd|Y', 'd|Z']) {
        const cId = allocId()
        animCurveCount++
        objectNodes.push({
          name: 'AnimationCurve',
          props: [P.L(cId), P.S('\0\x01AnimCurve'), P.S('')],
          children: [
            { name: 'Default', props: [P.D(0.0)] },
            { name: 'KeyVer', props: [P.I(4008)] },
            { name: 'KeyTime', props: [P.l([0, clipEndKTime])] },
            { name: 'KeyValueFloat', props: [P.f(new Float32Array([0, 0]))] },
            { name: 'KeyAttrFlags', props: [P.i([4])] },
            { name: 'KeyAttrDataFloat', props: [P.f(new Float32Array([0, 0, 0, 0]))] },
            { name: 'KeyAttrRefCount', props: [P.i([2])] },
          ],
        })
        connections.push({ name: 'C', props: [P.S('OP'), P.L(cId), P.L(rootTNodeId), P.S(axis)] })
      }

      // Optional custom scalar telemetry curves (`Stage`, `Ripeness`, `Wither`) on Root bone for UE5 `GetCurveValue`
      if (clip.scalarCurves) {
        for (const [propName, rawVals] of Object.entries(clip.scalarCurves)) {
          if (!rawVals || rawVals.length === 0) continue
          const cnId = allocId()
          const curveId = allocId()
          animCurveNodeCount++
          animCurveCount++
          const vals = new Float32Array(T)
          for (let j = 0; j < T; j++) vals[j] = rawVals[Math.min(rawVals.length - 1, j)] ?? 0
          objectNodes.push({
            name: 'AnimationCurveNode',
            props: [P.L(cnId), P.S(`${propName}\0\x01AnimCurveNode`), P.S('')],
            children: [
              {
                name: 'Properties70',
                children: [p70(`d|${propName}`, 'Number', '', 'A', P.D(vals[0] ?? 0))],
              },
            ],
          })
          objectNodes.push({
            name: 'AnimationCurve',
            props: [P.L(curveId), P.S('\0\x01AnimCurve'), P.S('')],
            children: [
              { name: 'Default', props: [P.D(vals[0] ?? 0)] },
              { name: 'KeyVer', props: [P.I(4008)] },
              { name: 'KeyTime', props: [P.l(kTimes)] },
              { name: 'KeyValueFloat', props: [P.f(vals)] },
              { name: 'KeyAttrFlags', props: [P.i([4])] },
              { name: 'KeyAttrDataFloat', props: [P.f(new Float32Array([0, 0, 0, 0]))] },
              { name: 'KeyAttrRefCount', props: [P.i([T])] },
            ],
          })
          connections.push({ name: 'C', props: [P.S('OO'), P.L(cnId), P.L(layerId)] })
          connections.push({ name: 'C', props: [P.S('OP'), P.L(cnId), P.L(rootBoneId), P.S(propName)] })
          connections.push({ name: 'C', props: [P.S('OP'), P.L(curveId), P.L(cnId), P.S(`d|${propName}`)] })
        }
      }

      // Emit DeformPercent curve (0..100) for EVERY BlendShapeChannel (including 0-weight channels -> zero UE5 residual!)
      for (const rec of animChannelRecords) {
        const cnId = allocId()
        const curveId = allocId()
        animCurveNodeCount++
        animCurveCount++
        const srcWeights = clip.morphWeights[rec.k]
        const vals = new Float32Array(T)
        if (srcWeights) {
          for (let j = 0; j < T; j++) vals[j] = (srcWeights[j] ?? 0) * 100.0
        }

        objectNodes.push({
          name: 'AnimationCurveNode',
          props: [P.L(cnId), P.S('DeformPercent\0\x01AnimCurveNode'), P.S('')],
          children: [
            {
              name: 'Properties70',
              children: [p70('d|DeformPercent', 'Number', '', 'A', P.D(vals[0] ?? 0.0))],
            },
          ],
        })
        objectNodes.push({
          name: 'AnimationCurve',
          props: [P.L(curveId), P.S('\0\x01AnimCurve'), P.S('')],
          children: [
            { name: 'Default', props: [P.D(vals[0] ?? 0.0)] },
            { name: 'KeyVer', props: [P.I(4008)] },
            { name: 'KeyTime', props: [P.l(kTimes)] },
            { name: 'KeyValueFloat', props: [P.f(vals)] },
            { name: 'KeyAttrFlags', props: [P.i([4])] },
            { name: 'KeyAttrDataFloat', props: [P.f(new Float32Array([0, 0, 0, 0]))] },
            { name: 'KeyAttrRefCount', props: [P.i([T])] },
          ],
        })
        connections.push({ name: 'C', props: [P.S('OO'), P.L(cnId), P.L(layerId)] })
        connections.push({ name: 'C', props: [P.S('OP'), P.L(cnId), P.L(rec.chanId), P.S('DeformPercent')] })
        connections.push({ name: 'C', props: [P.S('OP'), P.L(curveId), P.L(cnId), P.S('d|DeformPercent')] })
      }
    }
  }

  const totalBoneCount = hasAnyAnimatedMesh ? allBoneRecords.length : 0
  const totalModelCount = meshes.length + totalBoneCount
  const totalGeoCount = meshes.length + shapeGeoCount
  const nodeAttrCount = totalBoneCount
  const totalDefCount =
    1 + totalGeoCount + totalModelCount + matRecords.size + texMap.size * 2
    + nodeAttrCount + deformerCount + poseCount
    + animStackCount + animLayerCount + animCurveNodeCount + animCurveCount

  const cleanBase = sanitizeFileBase(baseName || 'vegetation')
  const fbxFilename = `${cleanBase}.fbx`
  const docUrl = `/${fbxFilename}`
  const creatorStr = 'Vegetation Studio FBX 7.4 Exporter'

  const defObjType = (typeName: string, count: number, tmplClass?: string, tmplProps?: FbxNode[]): FbxNode => ({
    name: 'ObjectType',
    props: [P.S(typeName)],
    children: [
      { name: 'Count', props: [P.I(count)] },
      ...(tmplClass !== undefined ? [{
        name: 'PropertyTemplate',
        props: [P.S(tmplClass)],
        children: [
          {
            name: 'Properties70',
            children: tmplProps ?? [],
            forceBlock: true,
          },
        ],
      }] : []),
    ],
  })

  const topNodes: FbxNode[] = [
    {
      name: 'FBXHeaderExtension',
      children: [
        { name: 'FBXHeaderVersion', props: [P.I(1003)] },
        { name: 'FBXVersion', props: [P.I(7400)] },
        { name: 'EncryptionType', props: [P.I(0)] },
        // Fixed 1970-01-01 10:00:00:000 timestamp matching FBX_FIXED_FILE_ID & FBX_FIXED_FOOTER_ID
        {
          name: 'CreationTimeStamp',
          children: [
            { name: 'Version', props: [P.I(1000)] },
            { name: 'Year', props: [P.I(1970)] },
            { name: 'Month', props: [P.I(1)] },
            { name: 'Day', props: [P.I(1)] },
            { name: 'Hour', props: [P.I(10)] },
            { name: 'Minute', props: [P.I(0)] },
            { name: 'Second', props: [P.I(0)] },
            { name: 'Millisecond', props: [P.I(0)] },
          ],
        },
        { name: 'Creator', props: [P.S(creatorStr)] },
        {
          name: 'SceneInfo',
          props: [P.S('GlobalInfo\0\x01SceneInfo'), P.S('UserData')],
          children: [
            { name: 'Type', props: [P.S('UserData')] },
            { name: 'Version', props: [P.I(100)] },
            {
              name: 'MetaData',
              children: [
                { name: 'Version', props: [P.I(100)] },
                { name: 'Title', props: [P.S('')] },
                { name: 'Subject', props: [P.S('')] },
                { name: 'Author', props: [P.S('')] },
                { name: 'Keywords', props: [P.S('')] },
                { name: 'Revision', props: [P.S('')] },
                { name: 'Comment', props: [P.S('')] },
              ],
            },
            {
              name: 'Properties70',
              children: [
                p70('DocumentUrl', 'KString', 'Url', '', P.S(docUrl)),
                p70('SrcDocumentUrl', 'KString', 'Url', '', P.S(docUrl)),
                p70('Original', 'Compound', '', ''),
                p70('Original|ApplicationVendor', 'KString', '', '', P.S('Vegetation Studio')),
                p70('Original|ApplicationName', 'KString', '', '', P.S(creatorStr)),
                p70('Original|ApplicationVersion', 'KString', '', '', P.S('1.0.0')),
                p70('Original|DateTime_GMT', 'DateTime', '', '', P.S('01/01/1970 00:00:00.000')),
                p70('Original|FileName', 'KString', '', '', P.S(docUrl)),
                p70('LastSaved', 'Compound', '', ''),
                p70('LastSaved|ApplicationVendor', 'KString', '', '', P.S('Vegetation Studio')),
                p70('LastSaved|ApplicationName', 'KString', '', '', P.S(creatorStr)),
                p70('LastSaved|ApplicationVersion', 'KString', '', '', P.S('1.0.0')),
                p70('LastSaved|DateTime_GMT', 'DateTime', '', '', P.S('01/01/1970 00:00:00.000')),
              ],
            },
          ],
        },
      ],
    },
    { name: 'FileId', props: [P.R(FBX_FIXED_FILE_ID)] },
    { name: 'CreationTime', props: [P.S(FBX_FIXED_CREATION_TIME)] },
    { name: 'Creator', props: [P.S(creatorStr)] },
    {
      name: 'GlobalSettings',
      children: [
        { name: 'Version', props: [P.I(1000)] },
        {
          name: 'Properties70',
          children: [
            p70('UpAxis', 'int', 'Integer', '', P.I(1)),
            p70('UpAxisSign', 'int', 'Integer', '', P.I(1)),
            p70('FrontAxis', 'int', 'Integer', '', P.I(2)),
            p70('FrontAxisSign', 'int', 'Integer', '', P.I(1)),
            p70('CoordAxis', 'int', 'Integer', '', P.I(0)),
            p70('CoordAxisSign', 'int', 'Integer', '', P.I(1)),
            p70('OriginalUpAxis', 'int', 'Integer', '', P.I(1)),
            p70('OriginalUpAxisSign', 'int', 'Integer', '', P.I(1)),
            // 100 cm = 1.0 meter so Three.js meter coordinates import 1:1 in Blender / UE / Unity
            p70('UnitScaleFactor', 'double', 'Number', '', P.D(100.0)),
            p70('OriginalUnitScaleFactor', 'double', 'Number', '', P.D(100.0)),
            p70('AmbientColor', 'ColorRGB', 'Color', '', P.D(0), P.D(0), P.D(0)),
            p70('DefaultCamera', 'KString', '', '', P.S('Producer Perspective')),
            p70('TimeMode', 'enum', '', '', P.I(6)), // 30 fps standard
            p70('TimeSpanStart', 'KTime', 'Time', '', P.L(0)),
            p70('TimeSpanStop', 'KTime', 'Time', '', P.L(hasAnyAnimatedMesh ? endKTime : FBX_KTIME_ONE_SECOND)),
            p70('CustomFrameRate', 'double', 'Number', '', P.D(30.0)),
          ],
        },
      ],
    },
    {
      name: 'Documents',
      children: [
        { name: 'Count', props: [P.I(1)] },
        {
          name: 'Document',
          props: [P.L(1000000), P.S('Scene'), P.S('Scene')],
          children: [
            {
              name: 'Properties70',
              children: [
                p70('SourceObject', 'object', '', ''),
                p70('ActiveAnimStackName', 'KString', '', '', P.S(hasAnyAnimatedMesh ? activeClipName : '')),
              ],
            },
            { name: 'RootNode', props: [P.L(0)] },
          ],
        },
      ],
    },
    { name: 'References', forceBlock: true },
    {
      name: 'Definitions',
      children: [
        { name: 'Version', props: [P.I(100)] },
        { name: 'Count', props: [P.I(totalDefCount)] },
        defObjType('GlobalSettings', 1),
        ...(totalGeoCount ? [
          defObjType('Geometry', totalGeoCount, 'FbxMesh', [
            p70('Color', 'ColorRGB', 'Color', '', P.D(0.8), P.D(0.8), P.D(0.8)),
            p70('BBoxMin', 'Vector3D', 'Vector', '', P.D(0), P.D(0), P.D(0)),
            p70('BBoxMax', 'Vector3D', 'Vector', '', P.D(0), P.D(0), P.D(0)),
            p70('Primary Visibility', 'bool', '', '', P.I(1)),
            p70('Casts Shadows', 'bool', '', '', P.I(1)),
            p70('Receive Shadows', 'bool', '', '', P.I(1)),
          ]),
        ] : []),
        ...(totalModelCount ? [
          defObjType('Model', totalModelCount, 'FbxNode', [
            p70('QuaternionInterpolate', 'enum', '', '', P.I(0)),
            p70('RotationOffset', 'Vector3D', 'Vector', '', P.D(0), P.D(0), P.D(0)),
            p70('RotationPivot', 'Vector3D', 'Vector', '', P.D(0), P.D(0), P.D(0)),
            p70('ScalingOffset', 'Vector3D', 'Vector', '', P.D(0), P.D(0), P.D(0)),
            p70('ScalingPivot', 'Vector3D', 'Vector', '', P.D(0), P.D(0), P.D(0)),
            p70('TranslationActive', 'bool', '', '', P.I(0)),
            p70('TranslationMin', 'Vector3D', 'Vector', '', P.D(0), P.D(0), P.D(0)),
            p70('TranslationMax', 'Vector3D', 'Vector', '', P.D(0), P.D(0), P.D(0)),
            p70('RotationOrder', 'enum', '', '', P.I(0)),
            p70('AxisLen', 'double', 'Number', '', P.D(10.0)),
            p70('PreRotation', 'Vector3D', 'Vector', '', P.D(0), P.D(0), P.D(0)),
            p70('PostRotation', 'Vector3D', 'Vector', '', P.D(0), P.D(0), P.D(0)),
            p70('RotationActive', 'bool', '', '', P.I(0)),
            p70('InheritType', 'enum', '', '', P.I(0)),
            p70('ScalingActive', 'bool', '', '', P.I(0)),
            p70('ScalingMax', 'Vector3D', 'Vector', '', P.D(1), P.D(1), P.D(1)),
            p70('GeometricTranslation', 'Vector3D', 'Vector', '', P.D(0), P.D(0), P.D(0)),
            p70('GeometricRotation', 'Vector3D', 'Vector', '', P.D(0), P.D(0), P.D(0)),
            p70('GeometricScaling', 'Vector3D', 'Vector', '', P.D(1), P.D(1), P.D(1)),
            p70('Show', 'bool', '', '', P.I(1)),
            p70('NegativePercentShapeSupport', 'bool', '', '', P.I(1)),
            p70('DefaultAttributeIndex', 'int', 'Integer', '', P.I(-1)),
            p70('Freeze', 'bool', '', '', P.I(0)),
            p70('LODBox', 'bool', '', '', P.I(0)),
            p70('Lcl Translation', 'Lcl Translation', '', 'A', P.D(0), P.D(0), P.D(0)),
            p70('Lcl Rotation', 'Lcl Rotation', '', 'A', P.D(0), P.D(0), P.D(0)),
            p70('Lcl Scaling', 'Lcl Scaling', '', 'A', P.D(1), P.D(1), P.D(1)),
            p70('Visibility', 'Visibility', '', 'A', P.D(1.0)),
            p70('Visibility Inheritance', 'Visibility Inheritance', '', '', P.I(1)),
          ]),
        ] : []),
        ...(nodeAttrCount ? [
          defObjType('NodeAttribute', nodeAttrCount, 'LimbNode', []),
        ] : []),
        ...(deformerCount ? [
          defObjType('Deformer', deformerCount),
        ] : []),
        ...(poseCount ? [
          defObjType('Pose', poseCount),
        ] : []),
        ...(matRecords.size ? [
          defObjType('Material', matRecords.size, 'FbxSurfacePhong', [
            p70('ShadingModel', 'KString', '', '', P.S('Phong')),
            p70('MultiLayer', 'bool', '', '', P.I(0)),
            p70('EmissiveColor', 'Color', '', 'A', P.D(0), P.D(0), P.D(0)),
            p70('EmissiveFactor', 'Number', '', 'A', P.D(1.0)),
            p70('AmbientColor', 'Color', '', 'A', P.D(0.2), P.D(0.2), P.D(0.2)),
            p70('AmbientFactor', 'Number', '', 'A', P.D(1.0)),
            p70('DiffuseColor', 'Color', '', 'A', P.D(0.8), P.D(0.8), P.D(0.8)),
            p70('DiffuseFactor', 'Number', '', 'A', P.D(1.0)),
            p70('TransparentColor', 'Color', '', 'A', P.D(0), P.D(0), P.D(0)),
            p70('TransparencyFactor', 'Number', '', 'A', P.D(0.0)),
            p70('Opacity', 'Number', '', 'A', P.D(1.0)),
            p70('NormalMap', 'Vector3D', 'Vector', '', P.D(0), P.D(0), P.D(0)),
            p70('Bump', 'Vector3D', 'Vector', '', P.D(0), P.D(0), P.D(0)),
            p70('BumpFactor', 'double', 'Number', '', P.D(1.0)),
            p70('SpecularColor', 'Color', '', 'A', P.D(0.2), P.D(0.2), P.D(0.2)),
            p70('SpecularFactor', 'Number', '', 'A', P.D(1.0)),
            p70('Shininess', 'Number', '', 'A', P.D(20.0)),
            p70('ShininessExponent', 'Number', '', 'A', P.D(20.0)),
            p70('ReflectionColor', 'Color', '', 'A', P.D(0), P.D(0), P.D(0)),
            p70('ReflectionFactor', 'Number', '', 'A', P.D(1.0)),
          ]),
        ] : []),
        ...(texMap.size ? [
          defObjType('Texture', texMap.size, 'FbxFileTexture', [
            p70('TextureTypeUse', 'enum', '', '', P.I(0)),
            p70('AlphaSource', 'enum', '', '', P.I(2)),
            p70('Texture alpha', 'double', 'Number', '', P.D(1.0)),
            p70('PremultiplyAlpha', 'bool', '', '', P.I(1)),
            p70('CurrentTextureBlendMode', 'enum', '', '', P.I(1)),
            p70('CurrentMappingType', 'enum', '', '', P.I(0)),
            p70('UVSet', 'KString', '', '', P.S('UVMap')),
            p70('WrapModeU', 'enum', '', '', P.I(0)),
            p70('WrapModeV', 'enum', '', '', P.I(0)),
            p70('UVSwap', 'bool', '', '', P.I(0)),
            p70('Translation', 'Vector3D', 'Vector', '', P.D(0), P.D(0), P.D(0)),
            p70('Rotation', 'Vector3D', 'Vector', '', P.D(0), P.D(0), P.D(0)),
            p70('Scaling', 'Vector3D', 'Vector', '', P.D(1), P.D(1), P.D(1)),
            p70('UseMaterial', 'bool', '', '', P.I(1)),
            p70('UseMipMap', 'bool', '', '', P.I(0)),
          ]),
          defObjType('Video', texMap.size, 'FbxVideo', [
            p70('Width', 'int', 'Integer', '', P.I(0)),
            p70('Height', 'int', 'Integer', '', P.I(0)),
            p70('Path', 'KString', 'XRefUrl', '', P.S('')),
            p70('AccessMode', 'enum', '', '', P.I(0)),
          ]),
        ] : []),
        ...(animStackCount ? [
          defObjType('AnimationStack', animStackCount, 'FbxAnimStack', [
            p70('Description', 'KString', '', '', P.S('')),
            p70('LocalStart', 'KTime', 'Time', '', P.L(0)),
            p70('LocalStop', 'KTime', 'Time', '', P.L(0)),
            p70('ReferenceStart', 'KTime', 'Time', '', P.L(0)),
            p70('ReferenceStop', 'KTime', 'Time', '', P.L(0)),
          ]),
          defObjType('AnimationLayer', animLayerCount, 'FbxAnimLayer', [
            p70('Weight', 'Number', '', 'A', P.D(100.0)),
            p70('Mute', 'bool', '', '', P.I(0)),
            p70('Solo', 'bool', '', '', P.I(0)),
            p70('Lock', 'bool', '', '', P.I(0)),
            p70('Color', 'ColorRGB', 'Color', '', P.D(0.8), P.D(0.8), P.D(0.8)),
            p70('BlendMode', 'enum', '', '', P.I(0)),
            p70('RotationAccumulationMode', 'enum', '', '', P.I(0)),
            p70('ScaleAccumulationMode', 'enum', '', '', P.I(0)),
            p70('BlendModeBypass', 'ULongLong', '', '', P.L(0)),
          ]),
          defObjType('AnimationCurveNode', animCurveNodeCount, 'FbxAnimCurveNode', [
            p70('d', 'Compound', '', ''),
          ]),
          defObjType('AnimationCurve', animCurveCount),
        ] : []),
      ],
    },
    { name: 'Objects', children: objectNodes, forceBlock: true },
    { name: 'Connections', children: connections, forceBlock: true },
    ...(hasAnyAnimatedMesh && emittedTakes.length > 0 ? [{
      name: 'Takes',
      children: [
        { name: 'Current', props: [P.S(activeClipName)] },
        ...emittedTakes.map(tk => ({
          name: 'Take',
          props: [P.S(tk.name)],
          children: [
            { name: 'FileName', props: [P.S(`${tk.name}.tak`)] },
            { name: 'LocalTime', props: [P.L(0), P.L(tk.stopKTime)] },
            { name: 'ReferenceTime', props: [P.L(0), P.L(tk.stopKTime)] },
          ],
        })),
      ],
    }] : []),
  ]

  const fbxBytes = serializeFbxBinary(topNodes)
  const files: ExportArchiveFile[] = [
    { path: fbxFilename, data: fbxBytes },
    ...textureFiles,
  ]

  return {
    fbxBytes,
    files,
    textureFiles: textureFiles.map(f => f.path),
    meshCount: meshes.length,
    materialCount: matRecords.size,
    morphTargetCount: hasAnyAnimatedMesh ? morphK : 0,
    animationStackCount: animStackCount,
    animationNames: emittedTakes.map(t => t.name),
    ...(allBoneRecords.length > 0 ? { boneNames: allBoneRecords.map(b => b.name) } : {}),
  }
}
