// Frontend client & Lookdev profile extractor for Vegetation Studio <-> Blender Bridge.
// Works identically in Web (Vite dev/preview) and Electron Desktop App modes.
import { Color, Mesh, MeshStandardMaterial, type Material, type Object3D } from 'three'
import { semanticMaterialName } from '../export-glb'
import { lightingPresets, type LightingPreset } from '../viewport'
import { blobToBase64, bytesToBase64 } from './desktop-bridge'

export type BlenderRenderMode = 'raw' | 'lookdev'

export interface BlenderBridgeConfig {
  port: number
  blenderPath: string
  autoLaunch: boolean
  collection: string
  replaceSameName: boolean
  preserveTransform: boolean
  frameViewport: boolean
  clearDefaultCube: boolean
  /** 'raw' = 无添加导出 (pure GLB/FBX native import); 'lookdev' = 还原渲染导出 (match studio shaders + lighting + render). */
  renderMode: BlenderRenderMode
  setupMaterials: boolean
  setupRenderAndLighting: boolean
  grazingEdgeFade: boolean
}

export interface BlenderLookdevMaterialMeta {
  role: 'foliage' | 'bark' | 'grass' | 'petal' | 'rock' | 'stem' | 'other'
  keepNormal?: boolean
  translucency?: number
  rimLight?: number
  shadowShift?: number
  /** Linear RGB [0..1+] cool shadow enrichment tint derived from foliage inner color. */
  shadowTint?: [number, number, number]
  topWarmth?: number
  paintedLight?: number
  roughness?: number
  alphaCutoff?: number
  grazingFade?: boolean
  hasVertexColors?: boolean
  hasMap?: boolean
  recolor?: {
    strength: number
    meanH: number
    meanS: number
    meanL: number
  }
  rockStyle?: 'painterly' | 'cel' | 'handpainted'
  rockShadowColor?: [number, number, number]
}

export interface BlenderLookdevProfile {
  lightingPreset: LightingPreset
  lighting: {
    label: string
    bg: string
    keyColor: string
    keyIntensity: number
    keyDir: [number, number, number]
    fillColor: string
    fillIntensity: number
    fillDir: [number, number, number]
    hemiSky: string
    hemiGround: string
    hemiIntensity: number
    shadowColor: string
    shadowOpacity: number
    exposure: number
  }
  materials: Record<string, BlenderLookdevMaterialMeta>
  setupMaterials: boolean
  setupRenderAndLighting: boolean
  grazingEdgeFade: boolean
}

export interface BlenderBridgeStatus {
  ok: boolean
  connected: boolean
  blenderVersion: string | null
  bridgeVersion: string | null
  port: number
  lastAsset: string
  importCount: number
  lastRenderMode?: BlenderRenderMode | string
  blenderBin: string | null
  blenderBinFound: boolean
  addonPath: string
  addonExists: boolean
  addonInstalled: boolean
  installedAddonPaths: string[]
  stagingRoot?: string
  config: BlenderBridgeConfig
  error?: string
}

export interface BlenderImportSummary {
  ok: boolean
  app?: string
  blenderVersion?: string
  assetName?: string
  collection?: string
  renderMode?: BlenderRenderMode
  lookdevApplied?: boolean
  lookdevMaterialsUpdated?: number
  lookdevLightingPreset?: string
  replaced?: boolean
  objectCount?: number
  meshCount?: number
  triangles?: number
  materials?: string[]
  importedObjects?: string[]
}

export interface BlenderSendResult {
  ok: boolean
  mode?: 'live' | 'launched' | 'offline' | 'live-error'
  renderMode?: BlenderRenderMode
  port?: number
  filePath?: string
  bytes?: number
  assetName?: string
  blenderBin?: string
  blenderVersion?: string | null
  blender?: BlenderImportSummary
  error?: string
}

export interface BlenderSendOptions {
  port?: number
  collection?: string
  replaceSameName?: boolean
  preserveTransform?: boolean
  frameViewport?: boolean
  clearDefaultCube?: boolean
  autoLaunch?: boolean
  renderMode?: BlenderRenderMode
  setupMaterials?: boolean
  setupRenderAndLighting?: boolean
  grazingEdgeFade?: boolean
  lookdev?: BlenderLookdevProfile
}

export interface BlenderInstallAddonResult {
  ok: boolean
  installedPaths?: string[]
  addonPath?: string
  message?: string
  error?: string
}

export const BLENDER_ADDON_DOWNLOAD_URL = '/api/blender-bridge/addon'

function canReachLocalApi(): boolean {
  if (typeof fetch !== 'function' || typeof window === 'undefined') return false
  const proto = window.location?.protocol
  return proto === 'http:' || proto === 'https:'
}

function classifyMaterialRole(
  mesh: Mesh,
  mat: Material,
  semantic: string,
): BlenderLookdevMaterialMeta['role'] {
  const s = semantic.toLowerCase()
  const n = (mat.name || '').toLowerCase()
  const mn = (mesh.name || '').toLowerCase()
  if (mat.userData?.procUniforms?.kind === 'petal' || s.includes('decor_petal') || n.includes('ambientpetal')) {
    return 'petal'
  }
  if (mat.userData?.procUniforms?.kind === 'stem' || s.includes('plant_stem') || s.includes('lotus_stem')) {
    return 'stem'
  }
  if (mat.userData?.rockUniforms || s.includes('rock') || n.includes('rock') || mn.includes('rock')) {
    return 'rock'
  }
  if (mat.userData?.barkUniforms || s.includes('bark') || s.includes('culm') || s.includes('vine_stem') || mesh.userData?.role === 'wood') {
    return 'bark'
  }
  if (s.includes('grass') || n.includes('grass') || n.includes('blade') || mn.includes('grass')) {
    return 'grass'
  }
  if (
    mat.userData?.leafUniforms
    || s.includes('foliage')
    || s.includes('flower')
    || s.includes('vine_leave')
    || s.includes('lotus_leave')
    || s.includes('lotus_petal')
    || s.includes('underwater_kelp')
    || s.includes('underwater_seagrass')
    || mesh.userData?.role === 'foliage'
  ) {
    return 'foliage'
  }
  return 'other'
}

/** Extracts the active Three.js scene lighting preset and every material's exact custom
 *  Vegetation Studio shader uniforms (`leafUniforms`, `barkUniforms`, `rockUniforms`, etc.)
 *  so Blender's Lookdev ("还原渲染导出") mode can reconstruct matching shaders & studio lighting. */
export function extractBlenderLookdevProfile(
  root: Object3D,
  lightingPreset: LightingPreset = 'neutral',
  opts: {
    setupMaterials?: boolean
    setupRenderAndLighting?: boolean
    grazingEdgeFade?: boolean
  } = {},
): BlenderLookdevProfile {
  const presetKey: LightingPreset = lightingPreset in lightingPresets ? lightingPreset : 'neutral'
  const lp = lightingPresets[presetKey]
  const materials: Record<string, BlenderLookdevMaterialMeta> = {}

  const recordMaterial = (mesh: Mesh, mat: Material) => {
    const semantic = semanticMaterialName(mesh, mat)
    const rawName = (mat.name || '').trim()
    const role = classifyMaterialRole(mesh, mat, semantic)
    const std = mat instanceof MeshStandardMaterial ? mat : undefined

    const meta: BlenderLookdevMaterialMeta = {
      role,
      roughness: std ? Number(std.roughness.toFixed(3)) : 0.85,
      alphaCutoff: std && std.alphaTest > 0 ? Number(std.alphaTest.toFixed(3)) : 0,
      hasVertexColors: std ? Boolean(std.vertexColors) : false,
      hasMap: std ? Boolean(std.map || mat.userData?.barkMap) : false,
    }

    const lu = mat.userData?.leafUniforms as Record<string, { value: unknown }> | undefined
    if (lu) {
      meta.keepNormal = Number(lu.uLeafKeepNormal?.value ?? 1) >= 0.5
      meta.translucency = Number(lu.uLeafSSS?.value ?? 0.45)
      meta.rimLight = Number(lu.uLeafRim?.value ?? 0.32)
      meta.shadowShift = Number(lu.uShadowShift?.value ?? 0.34)
      meta.topWarmth = Number(lu.uTopWarmth?.value ?? 0.36)
      meta.paintedLight = Number(lu.uPaintedLight?.value ?? 0)
      if (lu.uShadowTint?.value instanceof Color) {
        const c = lu.uShadowTint.value
        meta.shadowTint = [Number(c.r.toFixed(4)), Number(c.g.toFixed(4)), Number(c.b.toFixed(4))]
      }
      const recStr = Number(lu.uTexRecolor?.value ?? 0)
      if (recStr > 0.001) {
        meta.recolor = {
          strength: Number(recStr.toFixed(4)),
          meanH: Number(Number(lu.uTexMeanH?.value ?? 0.33).toFixed(4)),
          meanS: Number(Number(lu.uTexMeanS?.value ?? 0.45).toFixed(4)),
          meanL: Number(Number(lu.uTexMeanL?.value ?? 0.45).toFixed(4)),
        }
      }
      // Enable edge-on sliver fade only on alpha-tested leaf/flower cards (never solid blades/lotus pads)
      meta.grazingFade = Boolean(opts.grazingEdgeFade !== false && meta.hasMap && (meta.alphaCutoff ?? 0) > 0.05 && role === 'foliage')
    } else if (role === 'foliage') {
      meta.keepNormal = true
      meta.translucency = 0.42
      meta.rimLight = 0.28
      meta.shadowShift = 0.32
      meta.topWarmth = 0.34
      meta.paintedLight = 0
      meta.grazingFade = Boolean(opts.grazingEdgeFade !== false && meta.hasMap && (meta.alphaCutoff ?? 0) > 0.05)
    }

    const bu = mat.userData?.barkUniforms as Record<string, { value: unknown }> | undefined
    if (bu) {
      meta.shadowShift = Number(bu.uBarkShadowShift?.value ?? 0.25)
    }

    const ru = mat.userData?.rockUniforms as Record<string, { value: unknown }> | undefined
    if (ru) {
      const stNum = Number(ru.uStyle?.value ?? 0)
      meta.rockStyle = stNum >= 1.5 ? 'handpainted' : stNum >= 0.5 ? 'cel' : 'painterly'
      if (ru.uShadowColor?.value instanceof Color) {
        const sc = ru.uShadowColor.value
        meta.rockShadowColor = [Number(sc.r.toFixed(4)), Number(sc.g.toFixed(4)), Number(sc.b.toFixed(4))]
      }
    }

    if (semantic) materials[semantic] = meta
    if (rawName && rawName !== semantic && !materials[rawName]) {
      materials[rawName] = meta
    }
  }

  root.traverse(obj => {
    if (!(obj instanceof Mesh)) return
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
    for (const m of mats) {
      if (m) recordMaterial(obj, m)
    }
  })

  return {
    lightingPreset: presetKey,
    lighting: {
      label: lp.label,
      bg: lp.bg,
      keyColor: lp.keyColor,
      keyIntensity: lp.keyIntensity,
      keyDir: [lp.keyDir[0], lp.keyDir[1], lp.keyDir[2]],
      fillColor: lp.fillColor,
      fillIntensity: lp.fillIntensity,
      fillDir: [-7, 3, -4],
      hemiSky: lp.hemiSky,
      hemiGround: lp.hemiGround,
      hemiIntensity: lp.hemiIntensity,
      shadowColor: lp.shadowColor,
      shadowOpacity: lp.shadowOpacity,
      exposure: lp.exposure,
    },
    materials,
    setupMaterials: opts.setupMaterials !== false,
    setupRenderAndLighting: opts.setupRenderAndLighting !== false,
    grazingEdgeFade: opts.grazingEdgeFade !== false,
  }
}

export async function fetchBlenderBridgeStatus(): Promise<BlenderBridgeStatus | null> {
  if (!canReachLocalApi()) return null
  try {
    const res = await fetch('/api/blender-bridge/status', {
      method: 'GET',
      cache: 'no-store',
    })
    const data = await res.json().catch(() => null)
    if (!res.ok || !data || typeof data !== 'object') return null
    return data as BlenderBridgeStatus
  } catch {
    return null
  }
}

export async function updateBlenderBridgeConfig(
  patch: Partial<BlenderBridgeConfig>,
): Promise<BlenderBridgeStatus> {
  const res = await fetch('/api/blender-bridge/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  })
  const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || `保存 Blender 桥接配置失败 (HTTP ${res.status})`)
  }
  return data as BlenderBridgeStatus
}

export async function installBlenderBridgeAddon(): Promise<BlenderInstallAddonResult> {
  const res = await fetch('/api/blender-bridge/install-addon', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })
  const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || `安装 Blender 插件失败 (HTTP ${res.status})`)
  }
  return data as BlenderInstallAddonResult
}

export async function sendBlobToBlender(params: {
  blob: Blob
  filename: string
  assetName: string
  options?: BlenderSendOptions
}): Promise<BlenderSendResult> {
  const base64Data = await blobToBase64(params.blob)
  const res = await fetch('/api/blender-bridge/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename: params.filename,
      assetName: params.assetName,
      base64Data,
      options: params.options,
    }),
  })
  const data = (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as BlenderSendResult
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `发送到 Blender 失败 (HTTP ${res.status})`)
  }
  return data
}

export async function sendBundleToBlender(params: {
  primaryFilename: string
  files: { path: string; data: Uint8Array }[]
  assetName: string
  options?: BlenderSendOptions
}): Promise<BlenderSendResult> {
  const encodedFiles = params.files.map(f => ({
    path: f.path,
    base64Data: bytesToBase64(f.data),
  }))
  const res = await fetch('/api/blender-bridge/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      primaryFilename: params.primaryFilename,
      assetName: params.assetName,
      files: encodedFiles,
      options: params.options,
    }),
  })
  const data = (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as BlenderSendResult
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `发送到 Blender 失败 (HTTP ${res.status})`)
  }
  return data
}

export function formatBlenderSendSuccess(result: BlenderSendResult): string {
  const kb = result.bytes ? `${(result.bytes / 1024).toFixed(1)} KB` : ''
  const isLookdev = (result.renderMode || result.blender?.renderMode) === 'lookdev'
  const modeTag = isLookdev ? '✨ 还原渲染' : '无添加导出'
  if (result.mode === 'live') {
    const b = result.blender
    const ver = result.blenderVersion ? `Blender ${result.blenderVersion}` : 'Blender'
    const act = b?.replaced ? '已更新替换' : '已实时导入'
    const meshInfo = b?.meshCount ? ` · ${b.meshCount} 网格` : ''
    const triInfo = b?.triangles ? ` · ${b.triangles.toLocaleString('zh-CN')} 面` : ''
    const colInfo = b?.collection ? ` → 集合 [${b.collection}]` : ''
    const lookInfo = b?.lookdevApplied && b.lookdevMaterialsUpdated
      ? ` · 已匹配 ${b.lookdevMaterialsUpdated} 材质与灯光`
      : ''
    return `${act}至 ${ver} [${modeTag}]（${result.assetName || '资产'}${meshInfo}${triInfo}${colInfo}${lookInfo}）`
  }
  if (result.mode === 'launched') {
    return `已自动启动 Blender [${modeTag}] 并载入「${result.assetName || '资产'}」${kb ? `（${kb}）` : ''}；后续点击将直接热推送至同一窗口`
  }
  return `已发送到 Blender [${modeTag}]：${result.filePath || ''}`
}
