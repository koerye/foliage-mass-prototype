import '../style.css'
import '../studio/studio.css'
import '../studio/presets.css'
import './clay.css'
import {
  ACESFilmicToneMapping,
  Box3,
  Color,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShadowMaterial,
  SRGBColorSpace,
  Vector3,
  VSMShadowMap,
  WebGLRenderer,
  type Material,
  type Object3D,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { exportGlb, type ExportGlbOptions } from '../export-glb'
import { createPlantGrowthRig, defaultGrowthSpecForAsset, parseGrowthSpec } from '../tree/growth'
import { blobToBase64, mountDesktopToolbarBadge, tryDesktopSaveBlob } from '../studio/desktop-bridge'
import { bindGlbExportPopover } from '../studio/glb-export-ui'
import { mountPresetLibrary, type PresetLibraryTab } from '../studio/preset-library'
import { createPresetStore, deepClone, type ClayPresetPayload, type SavedPreset } from '../studio/preset-store'
import type { LightingPreset } from '../viewport'
import {
  applyClayStructureOps,
  buildClayAsset,
  solveClayTriangleBudget,
  type BuiltClayAsset,
  type ClayStructureOp,
} from './assemble'
import {
  CLAY_BLUEPRINT_TEMPLATES,
  getClayBlueprintTemplate,
} from './blueprint'
import { CLAY_LOD_PRESETS } from './decimate'
import {
  ClayViewportEditor,
  type ClayEditMode,
  type ClayEditorSelection,
} from './editor'
import { createClayGreyMaterial } from './materials'
import {
  CLAY_PARAM_SCHEMA,
  CLAY_PRESETS,
  CLAY_PRIMITIVE_TYPES,
  cloneClaySpec,
  defaultClaySpec,
  getClayPreset,
  isClayArchetype,
  isClayPrimitiveType,
  parseClayBlueprint,
  parseClaySpec,
  type ClayArchetype,
  type ClayAssetSpec,
  type ClayCategory,
  type ClayMaterialSlot,
  type ClayParamMeta,
  type ClayPresetMeta,
  type ClayPrimitiveType,
} from './spec'

export type ClayCameraPreset = 'front' | 'angle' | 'side' | 'top'
export type ClayViewMode = 'final' | 'clay' | 'wireframe'
export type ClayLightingPreset = 'clay-soft' | 'forest-sun' | 'warm-sunset'
type CategoryFilter = 'all' | ClayCategory | 'blueprint'
type InspectorTab = 'params' | 'blueprint'

const CAMERA_DIRS: Record<ClayCameraPreset, readonly [number, number, number]> = {
  front: [0, 0.14, 1],
  angle: [0.84, 0.36, 0.94],
  side: [1, 0.14, 0],
  top: [0.16, 2.38, 0.42],
}

const CAMERA_LABELS: Record<ClayCameraPreset, string> = {
  front: '正面',
  angle: '45°',
  side: '侧面',
  top: '顶视',
}

const VIEW_MODES: readonly [ClayViewMode, string][] = [
  ['final', '成品'],
  ['clay', '灰模'],
  ['wireframe', '线框'],
]

interface LightingConfig {
  label: string
  bg: string
  keyColor: string
  keyIntensity: number
  keyDir: readonly [number, number, number]
  fillColor: string
  fillIntensity: number
  fillDir: readonly [number, number, number]
  rimColor: string
  rimIntensity: number
  rimDir: readonly [number, number, number]
  hemiSky: string
  hemiGround: string
  hemiIntensity: number
  shadowColor: string
  shadowOpacity: number
  exposure: number
}

const CLAY_LIGHTING: Record<ClayLightingPreset, LightingConfig> = {
  'clay-soft': {
    label: '柔光粘土棚',
    bg: '#f6f6f2',
    keyColor: '#fff7ec',
    keyIntensity: 1.92,
    keyDir: [0.55, 2.3, 0.78],
    fillColor: '#eaf1fa',
    fillIntensity: 0.78,
    fillDir: [-0.85, 0.15, 0.75],
    rimColor: '#fff5e2',
    rimIntensity: 0.45,
    rimDir: [-0.55, 1.05, -1.15],
    hemiSky: '#fdfef9',
    hemiGround: '#edeae0',
    hemiIntensity: 1.42,
    shadowColor: '#3f473a',
    shadowOpacity: 0.135,
    exposure: 1.03,
  },
  'forest-sun': {
    label: '森系日光',
    bg: '#edf3ea',
    keyColor: '#ffebc2',
    keyIntensity: 2.08,
    keyDir: [0.72, 2.1, 0.76],
    fillColor: '#d7ebff',
    fillIntensity: 0.74,
    fillDir: [-0.85, 0.22, 0.7],
    rimColor: '#e4f5d0',
    rimIntensity: 0.44,
    rimDir: [-0.6, 0.95, -1.05],
    hemiSky: '#eef9ff',
    hemiGround: '#d8dec8',
    hemiIntensity: 1.38,
    shadowColor: '#344b38',
    shadowOpacity: 0.145,
    exposure: 1.04,
  },
  'warm-sunset': {
    label: '柔和暖夕',
    bg: '#f6efe6',
    keyColor: '#ffd7a0',
    keyIntensity: 2.05,
    keyDir: [0.86, 1.75, 0.75],
    fillColor: '#e9e2f5',
    fillIntensity: 0.74,
    fillDir: [-0.82, 0.18, 0.72],
    rimColor: '#ffe4bd',
    rimIntensity: 0.52,
    rimDir: [-0.65, 0.88, -1.1],
    hemiSky: '#fff4e8',
    hemiGround: '#e6d3c3',
    hemiIntensity: 1.36,
    shadowColor: '#564038',
    shadowOpacity: 0.14,
    exposure: 1.04,
  },
}

const ALL_PRESETS: readonly ClayPresetMeta[] = CLAY_PRESETS

const CATEGORY_TABS: readonly { id: CategoryFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'tree', label: '乔木' },
  { id: 'shrub', label: '灌木' },
  { id: 'plant', label: '草蕨' },
  { id: 'prop', label: '小品' },
  { id: 'diorama', label: '展示台' },
  { id: 'blueprint', label: '✨蓝图' },
]

const CATEGORY_LABELS: Record<ClayCategory, string> = {
  tree: '乔木',
  shrub: '灌木',
  plant: '草蕨',
  prop: '小品',
  diorama: '展示台',
}

const PRIMITIVE_LABELS: Record<ClayPrimitiveType, string> = {
  trunk: '板根树干 (trunk)',
  branch: '弯曲分枝 (branch)',
  sdfHull: 'SDF 融合云团 (sdfHull)',
  coniferTier: '凹槽松裙 (coniferTier)',
  cypressBody: '棱纹柏/掌柱 (cypressBody)',
  leafCluster: '3D 叶簇/椰叶 (leafCluster)',
  flowerScatter: '3D 花果散点 (flowerScatter)',
  log: '年轮原木 (log)',
  pebble: '圆润卵石 (pebble)',
  mushroom: '林地蘑菇 (mushroom)',
}

const MATERIAL_SLOTS: readonly { value: ClayMaterialSlot; label: string }[] = [
  { value: 'foliage', label: '粘土叶面' },
  { value: 'bark', label: '雕刻木皮' },
  { value: 'birchBark', label: '白桦横纹皮' },
  { value: 'smoothBark', label: '柔和光滑皮' },
  { value: 'cutWood', label: '截木年轮' },
  { value: 'stone', label: '卵石灰岩' },
  { value: 'flower', label: '软陶花瓣' },
  { value: 'berry', label: '粘土浆果' },
  { value: 'mushroomCap', label: '陶橙菇伞' },
  { value: 'mushroomStalk', label: '奶白菇柄' },
  { value: 'cattail', label: '可可香蒲' },
]

function matchesFilter(cat: ClayCategory, filter: CategoryFilter): boolean {
  if (filter === 'blueprint') return false
  return filter === 'all' || cat === filter
}

function clayLightingToStoreLighting(preset: ClayLightingPreset): LightingPreset {
  if (preset === 'forest-sun') return 'forest'
  if (preset === 'warm-sunset') return 'ghibli'
  return 'neutral'
}

function storeLightingToClayLighting(preset: LightingPreset | string): ClayLightingPreset {
  if (preset === 'forest') return 'forest-sun'
  if (preset === 'ghibli') return 'warm-sunset'
  return 'clay-soft'
}

// Build ordered dynamic sections from the canonical CLAY_PARAM_SCHEMA
interface ParamSection {
  title: string
  open: boolean
  extra?: string
  fields: ClayParamMeta[]
}

const DEFAULT_OPEN_SECTIONS = new Set([
  '面数优化 · LOD',
  '通用与风格混搭',
  '树干与板根',
  '分枝骨架',
  '树冠云团 (SDF)',
  '生态花果与底座配饰',
  '粘土材质与全色板',
])

const CLAY_OPT_EXTRA_HTML = `
  <div class="opt-status" id="clay-opt-status">当前高模，未减面</div>
  <div class="opt-presets" id="clay-opt-presets" role="group" aria-label="面数档位">
    ${CLAY_LOD_PRESETS.map(p => `<button type="button" data-clay-lod="${p.level}" title="${p.hint}" aria-pressed="${p.level === 0}">${p.label}</button>`).join('')}
  </div>
  <div class="opt-budget">
    <label title="输入目标三角面数，自动求解最小 QEM 减面强度"><span>目标面数</span>
    <input id="clay-opt-target" type="number" min="100" max="100000" step="100" value="1500"></label>
    <button type="button" id="clay-opt-solve" class="primary">自动优化</button>
  </div>
  <label class="clay-opt-check" title="锁住 UV 与材质接缝，减面同时保持纹理和轮廓完整无撕裂">
    <input id="clay-opt-seams" type="checkbox" checked>
    <span>保护 UV 接缝（保型无撕裂）</span>
  </label>`

const SECTIONS: ParamSection[] = (() => {
  const map = new Map<string, ParamSection>()
  for (const field of CLAY_PARAM_SCHEMA) {
    let sec = map.get(field.section)
    if (!sec) {
      sec = {
        title: field.section,
        open: DEFAULT_OPEN_SECTIONS.has(field.section),
        ...(field.section === '面数优化 · LOD' ? { extra: CLAY_OPT_EXTRA_HTML } : {}),
        fields: [],
      }
      map.set(field.section, sec)
    }
    sec.fields.push(field)
  }
  return [...map.values()]
})()

function isFieldRelevant(f: ClayParamMeta, s: ClayAssetSpec): boolean {
  if (!f.appliesTo || f.appliesTo.length === 0) return true
  const meta = getClayPreset(s.archetype)
  if (f.appliesTo.includes(s.archetype) || f.appliesTo.includes(meta.category)) {
    // Refine tree sub-sections: hide pine sliders on non-pine unless crownMode === 'conifer'
    if (f.section === '针叶松裙与柏柱') {
      const cm = s.style.crownMode
      if (f.path === 'style.cypressTwist') return s.archetype === 'clay-cypress' || cm === 'cypress'
      if (f.path === 'pine.lobes' || f.path === 'pine.boughFlare') {
        return s.archetype === 'clay-pine' || s.archetype === 'clay-cypress' || s.archetype === 'clay-forest-diorama' || cm === 'conifer' || cm === 'cypress'
      }
      return s.archetype === 'clay-pine' || s.archetype === 'clay-forest-diorama' || cm === 'conifer'
    }
    return true
  }
  return false
}

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const fmt = new Intl.NumberFormat('zh-CN')
const escHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function getPath(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>(
    (cur, key) => (cur && typeof cur === 'object' ? (cur as Record<string, unknown>)[key] : undefined),
    obj,
  )
}

function setPath(obj: unknown, path: string, value: unknown): boolean {
  const keys = path.split('.')
  if (!keys.length) return false
  let cur = obj as Record<string, unknown>
  for (let i = 0; i < keys.length - 1; i++) {
    const next = cur[keys[i]]
    if (!next || typeof next !== 'object') return false
    cur = next as Record<string, unknown>
  }
  const leaf = keys[keys.length - 1]
  if (!(leaf in cur)) return false
  cur[leaf] = value
  return true
}

function formatNum(value: number, step: number): string {
  if (step >= 1) return String(Math.round(value))
  const decimals = step < 0.01 ? 3 : 2
  return String(Number(value.toFixed(decimals)))
}

function renderField(f: ClayParamMeta): string {
  if (f.kind === 'range') {
    const min = f.min ?? 0
    const max = f.max ?? 1
    const step = f.step ?? 0.01
    return `<label class="s-field" data-path="${f.path}"><span>${f.label}</span><input type="range" data-r="${f.path}" min="${min}" max="${max}" step="${step}"><input type="number" data-n="${f.path}" min="${min}" max="${max}" step="${step}"></label>`
  }
  if (f.kind === 'select') {
    const opts = (f.options ?? []).map(o => `<option value="${o.value}">${o.label}</option>`).join('')
    return `<label class="clay-select-field" data-path="${f.path}"><span>${f.label}</span><select data-s="${f.path}">${opts}</select></label>`
  }
  return `<label class="clay-color-field" data-path="${f.path}"><span>${f.label}</span><input type="color" data-c="${f.path}"><span class="clay-color-hex" data-hex="${f.path}"></span></label>`
}

function presetSwatchColor(p: ClayPresetMeta): string {
  if (p.id === 'clay-stump' || p.id === 'clay-log' || p.id === 'clay-log-pile') return p.defaultSpec.colors.bark
  if (p.id === 'clay-birch') return p.defaultSpec.colors.bark
  if (p.id === 'clay-pebbles') return p.defaultSpec.colors.stone
  if (p.id === 'clay-mushrooms') return '#bc6934'
  if (p.id === 'clay-yellow-bush') return '#f6d23b'
  if (p.id === 'clay-cattails') return '#6c4024'
  return p.defaultSpec.colors.primary
}

function countForFilter(filter: CategoryFilter): number {
  if (filter === 'blueprint') return CLAY_BLUEPRINT_TEMPLATES.length
  return ALL_PRESETS.filter(p => matchesFilter(p.category, filter)).length
}

/** Self-contained WebGL2 studio viewport tuned specifically for soft matte-clay renders. */
class ClayViewport {
  readonly renderer = new WebGLRenderer({
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
  })
  readonly scene = new Scene()
  readonly camera = new PerspectiveCamera(34, 4 / 3, 0.04, 140)
  readonly controls: OrbitControls

  private readonly floorMat = new ShadowMaterial({
    color: CLAY_LIGHTING['clay-soft'].shadowColor,
    opacity: CLAY_LIGHTING['clay-soft'].shadowOpacity,
  })
  private readonly floor = new Mesh(new PlaneGeometry(80, 80), this.floorMat)
  private readonly key = new DirectionalLight(CLAY_LIGHTING['clay-soft'].keyColor, CLAY_LIGHTING['clay-soft'].keyIntensity)
  private readonly fill = new DirectionalLight(CLAY_LIGHTING['clay-soft'].fillColor, CLAY_LIGHTING['clay-soft'].fillIntensity)
  private readonly rim = new DirectionalLight(CLAY_LIGHTING['clay-soft'].rimColor, CLAY_LIGHTING['clay-soft'].rimIntensity)
  private readonly hemi = new HemisphereLight(
    CLAY_LIGHTING['clay-soft'].hemiSky,
    CLAY_LIGHTING['clay-soft'].hemiGround,
    CLAY_LIGHTING['clay-soft'].hemiIntensity,
  )

  private currentRoot?: Object3D
  private currentBounds = new Box3(new Vector3(-0.75, 0, -0.75), new Vector3(0.75, 1.8, 0.75))
  private lighting: ClayLightingPreset = 'clay-soft'
  private fixedCamera: ClayCameraPreset = 'angle'
  private frameId = 0
  private observer: ResizeObserver
  private lastCalls = 0
  private lastStamp = performance.now()
  private disposed = false

  private readonly onContextLost: (ev: Event) => void
  private readonly onContextRestored: () => void

  constructor(
    readonly host: HTMLElement,
    private readonly onDrawCalls: (calls: number) => void,
    onContextChange?: (lost: boolean) => void,
  ) {
    this.renderer.outputColorSpace = SRGBColorSpace
    this.renderer.toneMapping = ACESFilmicToneMapping
    this.renderer.toneMappingExposure = CLAY_LIGHTING['clay-soft'].exposure
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = VSMShadowMap
    this.renderer.shadowMap.autoUpdate = false
    this.renderer.shadowMap.needsUpdate = true
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.domElement.setAttribute('aria-label', '粘土体块三维预览画布')

    this.scene.background = new Color(CLAY_LIGHTING['clay-soft'].bg)

    this.floor.name = 'StudioShadowFloor'
    this.floor.rotation.x = -Math.PI / 2
    this.floor.position.y = -0.002
    this.floor.receiveShadow = true

    this.key.castShadow = true
    this.key.shadow.mapSize.set(512, 512)
    this.key.shadow.bias = -0.0005
    this.key.shadow.normalBias = 0.024
    this.key.shadow.radius = 6.5
    this.key.shadow.blurSamples = 18
    this.key.shadow.camera.near = 0.25
    this.key.shadow.camera.far = 36

    this.scene.add(
      this.floor,
      this.key, this.key.target,
      this.fill, this.fill.target,
      this.rim, this.rim.target,
      this.hemi,
    )

    this.camera.position.set(3.2, 2.0, 3.6)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.08
    this.controls.minDistance = 0.4
    this.controls.maxDistance = 32
    this.controls.maxPolarAngle = Math.PI * 0.56

    this.onContextLost = (ev: Event) => {
      ev.preventDefault()
      onContextChange?.(true)
    }
    this.onContextRestored = () => {
      this.refreshShadows()
      onContextChange?.(false)
    }
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost)
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestored)

    host.append(this.renderer.domElement)
    this.observer = new ResizeObserver(this.resize)
    this.observer.observe(this.host)
    window.addEventListener('pagehide', this.onPageHide)

    this.setLighting('clay-soft')
    this.resize()
    this.frameId = requestAnimationFrame(this.animate)
  }

  private onPageHide = () => {
    this.dispose()
  }

  private resize = () => {
    if (this.disposed) return
    const width = Math.max(1, this.host.clientWidth)
    const height = Math.max(1, this.host.clientHeight)
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.renderNow()
  }

  setModel(root: Object3D, bounds: Box3, reframe: boolean) {
    if (this.currentRoot) {
      this.scene.remove(this.currentRoot)
    }
    this.currentRoot = root
    this.currentBounds = bounds.isEmpty()
      ? new Box3(new Vector3(-0.6, 0, -0.6), new Vector3(0.6, 1.4, 0.6))
      : bounds.clone()
    this.scene.add(root)
    this.syncLightRigToBounds()
    if (reframe) {
      this.frame(this.fixedCamera)
    } else {
      this.renderNow()
    }
  }

  setFloorVisible(visible: boolean) {
    this.floor.visible = visible
    this.refreshShadows()
  }

  refreshShadows() {
    this.renderer.shadowMap.needsUpdate = true
    this.renderNow()
  }

  setLighting(preset: ClayLightingPreset) {
    const resolved: ClayLightingPreset = Object.prototype.hasOwnProperty.call(CLAY_LIGHTING, preset)
      ? preset
      : 'clay-soft'
    this.lighting = resolved
    const cfg = CLAY_LIGHTING[resolved]
    this.scene.background = new Color(cfg.bg)
    this.key.color.set(cfg.keyColor)
    this.key.intensity = cfg.keyIntensity
    this.fill.color.set(cfg.fillColor)
    this.fill.intensity = cfg.fillIntensity
    this.rim.color.set(cfg.rimColor)
    this.rim.intensity = cfg.rimIntensity
    this.hemi.color.set(cfg.hemiSky)
    this.hemi.groundColor.set(cfg.hemiGround)
    this.hemi.intensity = cfg.hemiIntensity
    this.floorMat.color.set(cfg.shadowColor)
    this.floorMat.opacity = cfg.shadowOpacity
    this.renderer.toneMappingExposure = cfg.exposure
    this.syncLightRigToBounds()
    this.renderNow()
  }

  getLighting(): ClayLightingPreset {
    return this.lighting
  }

  private syncLightRigToBounds() {
    const cfg = CLAY_LIGHTING[this.lighting]
    const size = this.currentBounds.getSize(new Vector3())
    const center = this.currentBounds.getCenter(new Vector3())
    const span = Math.max(size.x, size.y, size.z, 1.1)

    this.key.position.set(
      center.x + span * cfg.keyDir[0] * 2.15,
      Math.max(2.6, center.y + span * cfg.keyDir[1] * 2.15),
      center.z + span * cfg.keyDir[2] * 2.15,
    )
    this.key.target.position.copy(center)
    this.key.target.updateMatrixWorld()

    this.fill.position.set(
      center.x + span * cfg.fillDir[0] * 2.4,
      center.y + span * cfg.fillDir[1] * 2.4,
      center.z + span * cfg.fillDir[2] * 2.4,
    )
    this.fill.target.position.copy(center)
    this.fill.target.updateMatrixWorld()

    this.rim.position.set(
      center.x + span * cfg.rimDir[0] * 2.4,
      center.y + span * cfg.rimDir[1] * 2.4,
      center.z + span * cfg.rimDir[2] * 2.4,
    )
    this.rim.target.position.copy(center)
    this.rim.target.updateMatrixWorld()

    const dist = this.key.position.distanceTo(center)
    const half = Math.max(1.25, span * 1.28)
    this.key.shadow.camera.left = -half
    this.key.shadow.camera.right = half
    this.key.shadow.camera.top = half
    this.key.shadow.camera.bottom = -half
    this.key.shadow.camera.near = Math.max(0.25, dist - span * 2.1)
    this.key.shadow.camera.far = dist + span * 2.4
    this.key.shadow.camera.updateProjectionMatrix()
    this.renderer.shadowMap.needsUpdate = true
  }

  frame(preset: ClayCameraPreset) {
    this.fixedCamera = preset
    const box = this.currentBounds
    const center = box.getCenter(new Vector3())
    const size = box.getSize(new Vector3())
    const dir = new Vector3(...CAMERA_DIRS[preset]).normalize()

    const worldUp = new Vector3(0, 1, 0)
    const right = new Vector3().crossVectors(worldUp, dir)
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0)
    right.normalize()
    const camUp = new Vector3().crossVectors(dir, right).normalize()

    const projW = Math.abs(right.x) * size.x + Math.abs(right.y) * size.y + Math.abs(right.z) * size.z
    const projH = Math.abs(camUp.x) * size.x + Math.abs(camUp.y) * size.y + Math.abs(camUp.z) * size.z
    const projD = Math.abs(dir.x) * size.x + Math.abs(dir.y) * size.y + Math.abs(dir.z) * size.z

    const vFov = (this.camera.fov * Math.PI) / 180
    const aspect = Math.max(0.25, this.camera.aspect || 1.33)
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect)

    const margin = preset === 'top' ? 1.24 : 1.18
    const distV = (Math.max(0.35, projH) * margin * 0.5) / Math.tan(vFov / 2)
    const distH = (Math.max(0.35, projW) * margin * 0.5) / Math.tan(hFov / 2)
    const distance = Math.max(distV, distH) + projD * 0.48

    this.controls.enableDamping = false
    this.controls.target.copy(center)
    this.camera.position.copy(center).addScaledVector(dir, distance)
    this.camera.lookAt(center)
    this.camera.updateProjectionMatrix()
    this.controls.update()
    this.controls.enableDamping = true
    this.renderNow()
  }

  setCameraCoords(x: number, y: number, z: number, tx?: number, ty?: number, tz?: number) {
    const target = this.controls.target
    if (typeof tx === 'number' && typeof ty === 'number' && typeof tz === 'number') {
      target.set(tx, ty, tz)
    }
    this.controls.enableDamping = false
    this.camera.position.set(x, y, z)
    this.camera.lookAt(target)
    this.controls.update()
    this.controls.enableDamping = true
    this.renderNow()
  }

  renderNow() {
    if (this.disposed) return
    this.renderer.render(this.scene, this.camera)
    this.lastCalls = this.renderer.info.render.calls
  }

  getDrawCalls(): number {
    return this.lastCalls
  }

  snapshot(options?: { transparent?: boolean }): string {
    const transparent = Boolean(options?.transparent)
    if (!transparent) {
      this.renderNow()
      return this.renderer.domElement.toDataURL('image/png')
    }

    const prevBg = this.scene.background
    const prevFloorVis = this.floor.visible
    const prevClearColor = new Color()
    this.renderer.getClearColor(prevClearColor)
    const prevClearAlpha = this.renderer.getClearAlpha()

    try {
      this.scene.background = null
      this.floor.visible = false
      this.renderer.setClearColor(0x000000, 0)
      this.renderer.render(this.scene, this.camera)
      return this.renderer.domElement.toDataURL('image/png')
    } finally {
      this.scene.background = prevBg
      this.floor.visible = prevFloorVis
      this.renderer.setClearColor(prevClearColor, prevClearAlpha)
      this.renderNow()
    }
  }

  private animate = (now: number) => {
    if (this.disposed) return
    this.frameId = requestAnimationFrame(this.animate)
    this.controls.update()
    this.renderer.render(this.scene, this.camera)
    this.lastCalls = this.renderer.info.render.calls
    if (now - this.lastStamp >= 500) {
      this.onDrawCalls(this.lastCalls)
      this.lastStamp = now
    }
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    cancelAnimationFrame(this.frameId)
    window.removeEventListener('pagehide', this.onPageHide)
    this.observer.disconnect()
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost)
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestored)
    this.controls.dispose()
    this.floor.geometry.dispose()
    this.floorMat.dispose()
    this.key.dispose()
    this.fill.dispose()
    this.rim.dispose()
    this.hemi.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }
}

// ---------------------------------------------------------------------------
// Mount Clay Studio DOM (Upgraded 3-Layer Creative Engine UI)
// ---------------------------------------------------------------------------
document.body.classList.add('clay-body')
const appEl = byId('app')
appEl.classList.add('s-studio', 'clay-studio')
appEl.innerHTML = `
<header class="bar">
  <div class="brand">
    <span class="mark clay-mark" aria-hidden="true">🍄</span>
    <div>
      <h1>Clay Studio</h1>
      <span>粘土体块植物 · 哑光软陶创作引擎</span>
    </div>
  </div>
  <nav aria-label="项目操作">
    <a class="b-link" href="./broadleaf.html" title="返回程序化树木工作台">← 树木工作台</a>
    <a class="b-link" href="./ai.html" title="前往 AI 模式空白工程">✦ AI 模式</a>
    <a class="b-link" href="./rock.html" title="风格化石头工作台">◈ 石头工作台</a>
    <a class="b-link" href="./sketch.html" title="3D 画线造树工作台 · 3D 视口磁吸画线一键生成树木">✏️ 画线造树</a>
    <a class="b-link" href="./scene.html" title="场景组装工作台">❖ 场景组装</a>
    <span class="clay-undo-group">
      <button type="button" id="clay-undo" title="撤销 (Ctrl+Z)" disabled>↶</button>
      <button type="button" id="clay-redo" title="重做 (Ctrl+Y)" disabled>↷</button>
    </span>
    <button type="button" id="clay-reseed" title="随机生成新的粘土形态种子">🎲 随机</button>
    <button type="button" id="clay-save-preset" class="pl-save-btn" title="带 3D 实时封面将当前粘土资产保存到预设库">★ 保存预设</button>
    <button type="button" id="clay-open-presets" title="打开粘土预设库：单击预览、改名、覆盖、删除与同步到场景组装">预设库<span class="pl-badge" id="clay-preset-count">0</span></button>
    <input id="file" type="file" accept=".json,application/json" hidden>
    <button type="button" id="import" title="导入粘土植物 JSON 参数或蓝图">导入 JSON</button>
    <button type="button" id="json" title="保存当前粘土植物 JSON 参数或蓝图">保存 JSON</button>
    <button type="button" id="png" title="保存当前画布 PNG 截图">截图 PNG</button>
    <button type="button" id="png-alpha" title="导出透明背景抠图 PNG（自动隐藏背景与阴影底板）">透明底 PNG</button>
    <button type="button" id="glb" class="primary" title="导出 GLB / 拆分 glTF+贴图 / FBX+TEX / 一键送入 Blender">导出 GLB/FBX</button>
  </nav>
</header>
<section class="workspace">
  <section class="viewport panel" aria-label="三维粘土工作区">
    <header class="viewport-head">
      <h2 id="clay-title">层叠云瓣松树 <span class="clay-head-badge" id="clay-head-badge">标杆 1</span></h2>
      <div class="clay-vp-controls">
        <div class="clay-edit-switcher" id="clay-edit-switcher" role="group" aria-label="3D 直接编辑模式">
          <button type="button" data-edit-mode="off" aria-pressed="true" title="正常浏览旋转模式">浏览</button>
          <button type="button" data-edit-mode="lobes" aria-pressed="false" title="在 3D 视口直接点击拖拽/缩放/增删 SDF 粘土云团">☁️ 云团</button>
          <button type="button" data-edit-mode="branches" aria-pressed="false" title="在 3D 视口直接点击拖拽/增删骨架分枝">🌿 分枝</button>
          <button type="button" data-edit-mode="nodes" aria-pressed="false" title="在 3D 视口直接点击拖拽自由蓝图积木节点">🧩 积木</button>
        </div>
        <select id="lighting" class="clay-lighting-select" title="粘土棚光照预设" aria-label="光照预设">
          ${Object.entries(CLAY_LIGHTING).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}
        </select>
        <div class="switcher" role="group" aria-label="显示模式">
          ${VIEW_MODES.map(([v, l]) => `<button type="button" data-view="${v}" aria-pressed="${v === 'final'}">${l}</button>`).join('')}
        </div>
      </div>
    </header>
    <div class="stage">
      <div id="canvas"></div>
      <div class="clay-edit-dock" id="clay-edit-dock" hidden></div>
      <div class="camera-tools switcher" role="group" aria-label="固定机位">
        ${Object.entries(CAMERA_LABELS).map(([k, l]) => `<button type="button" data-camera="${k}" aria-pressed="${k === 'angle'}">${l}</button>`).join('')}
      </div>
      <div class="gesture" id="clay-gesture-hint">拖动旋转 · 滚轮缩放 · 右键平移</div>
      <div class="error" id="webgl" hidden>预览需要支持 WebGL 2 的浏览器。</div>
    </div>
    <div class="stats clay-stats">
      <div><span>部件数</span><output id="stat-parts">—</output></div>
      <div><span>顶点数</span><output id="stat-vertices">—</output></div>
      <div><span>三角面</span><output id="stat-triangles">—</output></div>
      <div><span>生成 ms</span><output id="stat-ms">—</output></div>
      <div><span>Draw Calls</span><output id="stat-calls">—</output></div>
    </div>
  </section>
  <form class="inspector panel s-inspector" id="form" aria-label="粘土参数与蓝图" onsubmit="return false">
    <header class="inspect-head">
      <h2>粘土创作器 (${ALL_PRESETS.length}+${CLAY_BLUEPRINT_TEMPLATES.length})</h2>
      <button id="reset" type="button">恢复预设</button>
    </header>
    <div class="s-scroll" id="panel">
      <div class="clay-insp-tabs" id="clay-insp-tabs" role="tablist" aria-label="右侧面板模式">
        <button type="button" data-insp-tab="params" aria-pressed="true">🎛 参数创作 (${CLAY_PARAM_SCHEMA.length})</button>
        <button type="button" data-insp-tab="blueprint" aria-pressed="false">🧩 自由蓝图 (10 积木)</button>
      </div>
      <div id="clay-params-pane">
        <div class="clay-cat-tabs" id="clay-cat-tabs" role="group" aria-label="资产分类筛选">
          ${CATEGORY_TABS.map(t => `<button type="button" class="clay-cat-btn" data-cat="${t.id}" aria-pressed="${t.id === 'all'}">${t.label}<span class="clay-cat-cnt">${countForFilter(t.id)}</span></button>`).join('')}
        </div>
        <div class="clay-preset-grid" id="clay-preset-grid" role="group" aria-label="全部 23 套粘土预设与 4 套零代码蓝图新物种">
          ${ALL_PRESETS.map(p => `
            <button type="button" class="clay-preset-card" data-preset="${p.id}" data-category="${p.category}" aria-pressed="false" title="${escHtml(p.description)}">
              <span class="clay-preset-name">${p.name}</span>
              <span class="clay-preset-meta">
                <span class="clay-preset-tag">${p.benchmarkTag ?? CATEGORY_LABELS[p.category]}</span>
                <span class="clay-preset-dot" style="background:${presetSwatchColor(p)}"></span>
              </span>
            </button>`).join('')}
          ${CLAY_BLUEPRINT_TEMPLATES.map(t => `
            <button type="button" class="clay-preset-card is-bp-card" data-bp-template="${t.id}" data-category="blueprint" aria-pressed="false" title="${escHtml(t.description)}">
              <span class="clay-preset-name">${t.name}</span>
              <span class="clay-preset-meta">
                <span class="clay-preset-tag">蓝图新物种</span>
                <span class="clay-preset-dot" style="background:${t.spec.colors.primary}"></span>
              </span>
            </button>`).join('')}
        </div>
        <label class="clay-seed-row">
          <span>随机种子</span>
          <input id="seed" type="number" min="1" max="999999" step="1">
          <button type="button" id="reseed" title="随机新种子">🎲</button>
        </label>
        <div class="clay-action-strip">
          <label class="clay-all-params-toggle">
            <input type="checkbox" id="clay-show-all-params">
            <span>显示全部 ${CLAY_PARAM_SCHEMA.length} 项参数</span>
          </label>
          <button type="button" id="clay-unpack-bp" class="clay-mini-btn is-purple" title="将当前预设解包为可增删改的 10 原语自由蓝图">🧩 解包为蓝图</button>
        </div>
        ${SECTIONS.map((s, idx) => `<details class="s-section" data-section-idx="${idx}"${s.open ? ' open' : ''}><summary>${s.title}</summary>${s.extra ?? ''}${s.fields.map(renderField).join('')}</details>`).join('')}
        <p class="clay-palette-note" id="clay-preset-desc"></p>
      </div>
      <div class="clay-bp-panel" id="clay-bp-pane" hidden></div>
    </div>
  </form>
</section>
<div id="toast" class="toast" role="status" hidden></div>`

function syncStudioTop() {
  const bar = document.querySelector<HTMLElement>('#app > header.bar')
  const barH = bar ? (bar.getBoundingClientRect().height || bar.offsetHeight) : 70
  document.documentElement.style.setProperty('--studio-top', `${Math.max(0, Math.ceil(barH))}px`)
}
{
  const bar = document.querySelector<HTMLElement>('#app > header.bar')
  if (typeof ResizeObserver !== 'undefined' && bar) {
    new ResizeObserver(syncStudioTop).observe(bar)
  }
  window.addEventListener('resize', syncStudioTop)
  syncStudioTop()
  requestAnimationFrame(syncStudioTop)
}

// ---------------------------------------------------------------------------
// State, Undo/Redo History & Viewport Boot
// ---------------------------------------------------------------------------
const urlParams = new URL(window.location.href).searchParams
const urlPresetRaw = urlParams.get('preset')
const urlTemplateRaw = urlParams.get('template')
const initialArchetype: ClayArchetype = urlPresetRaw && isClayArchetype(urlPresetRaw) ? urlPresetRaw : 'clay-pine'
const urlSeedRaw = urlParams.get('seed')
const urlScaleRaw = urlParams.get('scale')
const urlSavedPresetId = urlParams.get('savedPreset')

const initialTpl = urlTemplateRaw ? getClayBlueprintTemplate(urlTemplateRaw) : undefined
let spec: ClayAssetSpec = initialTpl ? cloneClaySpec(initialTpl.spec) : defaultClaySpec(initialArchetype)
if (urlSeedRaw !== null) {
  const parsedSeed = Number(urlSeedRaw)
  if (Number.isFinite(parsedSeed) && parsedSeed >= 1) {
    spec = parseClaySpec({ ...spec, seed: Math.round(parsedSeed) })
  }
}
if (urlScaleRaw !== null) {
  const parsedScale = Number(urlScaleRaw)
  if (Number.isFinite(parsedScale) && parsedScale > 0) {
    spec = parseClaySpec({ ...spec, scale: parsedScale })
  }
}

let activeFilter: CategoryFilter = 'all'
let activeInspTab: InspectorTab = spec.mode === 'blueprint' ? 'blueprint' : 'params'
let activeTemplateId: string | null = initialTpl?.id ?? null
let showAllParams = false
let viewMode: ClayViewMode = 'final'
let cameraPreset: ClayCameraPreset = 'angle'
let lightingPreset: ClayLightingPreset = 'clay-soft'
let built: BuiltClayAsset | undefined
let buildCount = 0
let pendingRebuildRaf = 0
let toastTimer: ReturnType<typeof setTimeout> | undefined
let selectedEntity: ClayEditorSelection | null = null

const MAX_UNDO = 35
const undoStack: ClayAssetSpec[] = []
const redoStack: ClayAssetSpec[] = []

function updateUndoButtons() {
  const uBtn = byId<HTMLButtonElement>('clay-undo')
  const rBtn = byId<HTMLButtonElement>('clay-redo')
  if (uBtn) uBtn.disabled = undoStack.length === 0
  if (rBtn) rBtn.disabled = redoStack.length === 0
}

function pushUndoSnapshot(prevSpec: ClayAssetSpec) {
  undoStack.push(cloneClaySpec(prevSpec))
  if (undoStack.length > MAX_UNDO) undoStack.shift()
  redoStack.length = 0
  updateUndoButtons()
}

function performUndo(): boolean {
  const prev = undoStack.pop()
  if (!prev) return false
  redoStack.push(cloneClaySpec(spec))
  spec = parseClaySpec(prev)
  activeTemplateId = null
  updateUndoButtons()
  syncAllUi()
  rebuild(false)
  message('已撤销上一步操作')
  return true
}

function performRedo(): boolean {
  const next = redoStack.pop()
  if (!next) return false
  undoStack.push(cloneClaySpec(spec))
  spec = parseClaySpec(next)
  activeTemplateId = null
  updateUndoButtons()
  syncAllUi()
  rebuild(false)
  message('已重做操作')
  return true
}

const originalMaterials = new Map<Mesh, Material | Material[]>()
const clayGreyMaterial = createClayGreyMaterial(spec.material.roughness)
const clayWireMaterial = new MeshStandardMaterial({
  name: 'Mat_Clay_Wireframe',
  color: '#ffffff',
  roughness: 0.9,
  metalness: 0,
  vertexColors: true,
  wireframe: true,
})

const toastEl = byId('toast')
function message(text: unknown, isError = false) {
  const msg = text instanceof Error ? text.message : String(text)
  toastEl.textContent = msg
  toastEl.classList.toggle('is-error', isError)
  toastEl.hidden = false
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toastEl.hidden = true }, isError ? 4600 : 2800)
}

let viewer: ClayViewport | undefined
try {
  viewer = new ClayViewport(
    byId('canvas'),
    calls => { byId('stat-calls').textContent = fmt.format(calls) },
    lost => {
      byId('webgl').textContent = lost ? 'WebGL 上下文已丢失，正在尝试恢复…' : '预览需要支持 WebGL 2 的浏览器。'
      byId('webgl').hidden = !lost
    },
  )
} catch {
  byId('webgl').hidden = false
}

let editor: ClayViewportEditor | undefined
if (viewer) {
  editor = new ClayViewportEditor({
    scene: viewer.scene,
    camera: viewer.camera,
    controls: viewer.controls,
    domElement: viewer.renderer.domElement,
    getSpec: () => spec,
    getInspection: () => built?.inspection,
    applyOps: (ops, commitUndo) => {
      applyStructureOps(ops, commitUndo, false)
    },
    onSelectionChange: sel => {
      selectedEntity = sel
      renderEditDock()
      if (activeInspTab === 'blueprint') renderBlueprintPanel()
    },
    onModeChange: mode => {
      syncEditModeButtons(mode)
      renderEditDock()
    },
    renderNow: () => viewer?.renderNow(),
  })
}

// ---------------------------------------------------------------------------
// View Mode Management & Safe Material Restore
// ---------------------------------------------------------------------------
function restoreOriginalMaterials() {
  for (const [mesh, mat] of originalMaterials) {
    mesh.material = mat
  }
}

function applyViewMode() {
  if (!built) return
  clayGreyMaterial.roughness = spec.material.roughness
  if (viewMode === 'final') {
    restoreOriginalMaterials()
    viewer?.setFloorVisible(true)
  } else if (viewMode === 'clay') {
    built.group.traverse(obj => {
      if (obj instanceof Mesh) obj.material = clayGreyMaterial
    })
    viewer?.setFloorVisible(true)
  } else {
    built.group.traverse(obj => {
      if (obj instanceof Mesh) obj.material = clayWireMaterial
    })
    viewer?.setFloorVisible(false)
  }
  viewer?.renderNow()
}

function withFinalMaterials<T>(fn: () => Promise<T>): Promise<T> {
  const needsSwap = viewMode !== 'final'
  if (needsSwap) restoreOriginalMaterials()
  return fn().finally(() => {
    if (needsSwap) applyViewMode()
  })
}

// ---------------------------------------------------------------------------
// Build & UI Synchronization
// ---------------------------------------------------------------------------
function updateStatsHud() {
  if (!built) return
  byId('stat-parts').textContent = fmt.format(built.stats.parts)
  byId('stat-vertices').textContent = fmt.format(built.stats.vertices)
  byId('stat-triangles').textContent = fmt.format(built.stats.triangles)
  byId('stat-ms').textContent = built.stats.ms.toFixed(1)
  byId('stat-calls').textContent = fmt.format(viewer?.getDrawCalls() ?? built.stats.parts)

  const optStatus = document.getElementById('clay-opt-status')
  if (optStatus) {
    if (spec.optimize.level > 0.005 || built.stats.reductionPct > 0.5) {
      optStatus.textContent = `已减面 ${built.stats.reductionPct.toFixed(1)}%（${fmt.format(built.stats.sourceTriangles)} → ${fmt.format(built.stats.triangles)} 面）`
      optStatus.classList.add('is-active')
    } else if (spec.optimize.facetStyle > 0.02) {
      optStatus.textContent = `高模晶面风格 · ${fmt.format(built.stats.triangles)} 面（晶面 ${Math.round(spec.optimize.facetStyle * 100)}%）`
      optStatus.classList.add('is-active')
    } else {
      optStatus.textContent = `当前高模，未减面（${fmt.format(built.stats.triangles)} 面）`
      optStatus.classList.remove('is-active')
    }
  }
}

function rebuild(reframe: boolean) {
  if (pendingRebuildRaf) {
    cancelAnimationFrame(pendingRebuildRaf)
    pendingRebuildRaf = 0
  }
  spec = parseClaySpec(spec)
  const prev = built
  originalMaterials.clear()

  const next = buildClayAsset(spec)
  built = next
  buildCount++

  next.group.traverse(obj => {
    if (obj instanceof Mesh) {
      originalMaterials.set(obj, obj.material)
    }
  })

  viewer?.setModel(next.group, next.bounds, reframe)
  applyViewMode()
  updateStatsHud()
  editor?.refresh()
  renderEditDock()
  if (activeInspTab === 'blueprint') renderBlueprintPanel()

  if (prev) prev.dispose()
}

function scheduleRebuild() {
  if (pendingRebuildRaf) return
  pendingRebuildRaf = requestAnimationFrame(() => {
    pendingRebuildRaf = 0
    rebuild(false)
  })
}

function setInspectorTab(tab: InspectorTab) {
  activeInspTab = tab
  document.querySelectorAll<HTMLButtonElement>('#clay-insp-tabs [data-insp-tab]').forEach(btn => {
    btn.setAttribute('aria-pressed', String(btn.dataset.inspTab === tab))
  })
  byId('clay-params-pane').hidden = tab !== 'params'
  byId('clay-bp-pane').hidden = tab !== 'blueprint'
  if (tab === 'blueprint') renderBlueprintPanel()
}

function syncEditModeButtons(mode: ClayEditMode) {
  document.querySelectorAll<HTMLButtonElement>('#clay-edit-switcher [data-edit-mode]').forEach(btn => {
    btn.setAttribute('aria-pressed', String(btn.dataset.editMode === mode))
  })
  const hint = byId('clay-gesture-hint')
  if (mode === 'off') {
    hint.textContent = '拖动旋转 · 滚轮缩放 · 右键平移'
  } else {
    hint.textContent = '左键拖拽 3D 手柄移动（按住 Shift 锁垂直 Y 轴）· Delete 删除 · 空白处旋转视角'
  }
}

function setEditMode(mode: ClayEditMode) {
  if (mode === 'nodes' && spec.mode !== 'blueprint') {
    applyStructureOps({ op: 'unpackToBlueprint' }, true, false)
    setInspectorTab('blueprint')
    message('已将当前预设解包为可编辑 3D 蓝图积木')
  }
  editor?.setMode(mode)
  syncEditModeButtons(editor?.getMode() ?? mode)
  renderEditDock()
}

function syncHeaderAndPresets() {
  const meta = getClayPreset(spec.archetype)
  const titleEl = byId('clay-title')
  const editCount = spec.edits.branches.length + spec.edits.lobes.length

  if (spec.mode === 'blueprint' && spec.blueprint) {
    titleEl.innerHTML = `${escHtml(spec.blueprint.name)} <span class="clay-head-badge is-blueprint" id="clay-head-badge">自由蓝图 · ${spec.blueprint.nodes.length} 积木</span>`
    byId('clay-preset-desc').textContent = spec.blueprint.description ?? '声明式 10 原语粘土蓝图：支持在 3D 视口直接拖拽或在右侧蓝图面板增删改任意积木。'
  } else {
    const badgeText = meta.benchmarkTag ?? CATEGORY_LABELS[meta.category]
    const editBadge = editCount > 0 ? ` <span class="clay-head-badge is-edited">手调 ${editCount}</span>` : ''
    titleEl.innerHTML = `${meta.name} <span class="clay-head-badge" id="clay-head-badge">${badgeText}</span>${editBadge}`
    byId('clay-preset-desc').textContent = meta.description
  }

  document.querySelectorAll<HTMLButtonElement>('#clay-preset-grid [data-preset]').forEach(btn => {
    const id = btn.dataset.preset as ClayArchetype
    const cat = btn.dataset.category as ClayCategory
    btn.setAttribute('aria-pressed', String(spec.mode === 'parametric' && id === spec.archetype))
    btn.hidden = !matchesFilter(cat, activeFilter)
  })

  document.querySelectorAll<HTMLButtonElement>('#clay-preset-grid [data-bp-template]').forEach(btn => {
    const tid = btn.dataset.bpTemplate ?? ''
    btn.setAttribute('aria-pressed', String(spec.mode === 'blueprint' && activeTemplateId === tid))
    btn.hidden = !(activeFilter === 'all' || activeFilter === 'blueprint')
  })

  document.querySelectorAll<HTMLButtonElement>('#clay-cat-tabs [data-cat]').forEach(btn => {
    btn.setAttribute('aria-pressed', String(btn.dataset.cat === activeFilter))
  })
}

function syncControls() {
  byId<HTMLInputElement>('seed').value = String(spec.seed)
  const allToggle = byId<HTMLInputElement>('clay-show-all-params')
  if (allToggle) allToggle.checked = showAllParams

  document.querySelectorAll<HTMLButtonElement>('#clay-opt-presets [data-clay-lod]').forEach(btn => {
    const lvl = Number(btn.dataset.clayLod ?? '0')
    btn.setAttribute('aria-pressed', String(Math.abs(spec.optimize.level - lvl) < 0.015))
  })
  const optTarget = document.getElementById('clay-opt-target') as HTMLInputElement | null
  if (optTarget && document.activeElement !== optTarget) {
    optTarget.value = String(spec.optimize.targetTriangles)
  }
  const optSeams = document.getElementById('clay-opt-seams') as HTMLInputElement | null
  if (optSeams) optSeams.checked = spec.optimize.preserveSeams

  for (let sIdx = 0; sIdx < SECTIONS.length; sIdx++) {
    const sec = SECTIONS[sIdx]
    const detailsEl = document.querySelector<HTMLDetailsElement>(`details[data-section-idx="${sIdx}"]`)
    let visibleCount = 0

    for (const f of sec.fields) {
      const relevant = showAllParams || isFieldRelevant(f, spec)
      const row = document.querySelector<HTMLElement>(`[data-path="${f.path}"]`)
      if (row) row.classList.toggle('clay-field-hidden', !relevant)
      if (relevant) visibleCount++

      const val = getPath(spec, f.path)
      if (f.kind === 'range' && typeof val === 'number') {
        const formatted = formatNum(val, f.step ?? 0.01)
        const rEl = document.querySelector<HTMLInputElement>(`input[data-r="${f.path}"]`)
        const nEl = document.querySelector<HTMLInputElement>(`input[data-n="${f.path}"]`)
        if (rEl && rEl.value !== formatted) rEl.value = formatted
        if (nEl && document.activeElement !== nEl && nEl.value !== formatted) nEl.value = formatted
      } else if (f.kind === 'select' && typeof val === 'string') {
        const sEl = document.querySelector<HTMLSelectElement>(`select[data-s="${f.path}"]`)
        if (sEl && sEl.value !== val) sEl.value = val
      } else if (f.kind === 'color' && typeof val === 'string') {
        const cEl = document.querySelector<HTMLInputElement>(`input[data-c="${f.path}"]`)
        const hexEl = document.querySelector<HTMLElement>(`[data-hex="${f.path}"]`)
        if (cEl && cEl.value.toLowerCase() !== val.toLowerCase()) cEl.value = val
        if (hexEl) hexEl.textContent = val.toUpperCase()
      }
    }

    if (detailsEl) detailsEl.hidden = visibleCount === 0
  }
}

function syncAllUi() {
  syncHeaderAndPresets()
  syncControls()
  updateUndoButtons()
  if (activeInspTab === 'blueprint') renderBlueprintPanel()
}

// ---------------------------------------------------------------------------
// Floating 3D Edit Dock Renderer
// ---------------------------------------------------------------------------
function renderEditDock() {
  const dock = byId('clay-edit-dock')
  const mode = editor?.getMode() ?? 'off'
  if (mode === 'off') {
    dock.hidden = true
    return
  }
  dock.hidden = false
  const insp = built?.inspection

  if (mode === 'lobes') {
    const lobes = insp?.lobes ?? []
    const selLobe = selectedEntity?.kind === 'lobe' ? lobes.find(l => l.id === selectedEntity!.id) : undefined
    const existingEdit = selLobe ? spec.edits.lobes.find(e => e.id === selLobe.id) : undefined
    const curScale = existingEdit?.scale ? existingEdit.scale[0] : 1.0
    const curFlat = existingEdit?.scale ? existingEdit.scale[1] / Math.max(0.2, existingEdit.scale[0]) : 1.0
    const curBot = existingEdit?.flattenBottom ?? selLobe?.flattenBottom ?? 0.14

    dock.innerHTML = `
      <div class="clay-dock-head">
        <strong>☁️ SDF 粘土云团编辑 (${lobes.length})</strong>
        <button type="button" class="clay-mini-btn" data-dock-act="close">完成</button>
      </div>
      <div class="clay-dock-actions">
        <button type="button" class="clay-mini-btn is-accent" data-dock-act="add-lobe">＋ 新增云团</button>
        ${spec.edits.lobes.length > 0 ? '<button type="button" class="clay-mini-btn" data-dock-act="clear-edits">↺ 清空手调</button>' : ''}
      </div>
      ${lobes.length === 0 ? `<p class="clay-dock-hint">当前预设不是 SDF 阔叶云冠（可切换橡树/展枝/白桦/金秋树，或将树冠拓扑设为「一体融合云冠 / 多簇云团」）。</p>` : ''}
      ${selLobe ? `
        <div class="clay-dock-hint" style="margin-bottom:6px">选中：<b>${escHtml(selLobe.id)}</b> · 融合组 <code>${escHtml(selLobe.hullGroupId)}</code></div>
        <label class="clay-dock-grid"><span>云团缩放</span><input type="range" data-lobe-scale min="0.4" max="2.0" step="0.05" value="${curScale.toFixed(2)}"><input type="number" data-lobe-scale-n min="0.4" max="2.0" step="0.05" value="${curScale.toFixed(2)}"></label>
        <label class="clay-dock-grid"><span>纵横扁平</span><input type="range" data-lobe-flat min="0.5" max="1.6" step="0.05" value="${curFlat.toFixed(2)}"><input type="number" data-lobe-flat-n min="0.5" max="1.6" step="0.05" value="${curFlat.toFixed(2)}"></label>
        <label class="clay-dock-grid"><span>底部压平</span><input type="range" data-lobe-bot min="0" max="0.55" step="0.02" value="${curBot.toFixed(2)}"><input type="number" data-lobe-bot-n min="0" max="0.55" step="0.02" value="${curBot.toFixed(2)}"></label>
        <div class="clay-dock-actions" style="margin-top:6px">
          <button type="button" class="clay-mini-btn" data-dock-act="dup-lobe">⧉ 复制云团</button>
          <button type="button" class="clay-mini-btn" data-dock-act="split-lobe" title="拆入独立融合组">⇄ 独立/并组</button>
          <button type="button" class="clay-mini-btn is-danger" data-dock-act="del-lobe">🗑 删除</button>
        </div>
      ` : lobes.length > 0 ? `<p class="clay-dock-hint">点击 3D 视口中的彩色圆点选中并拖拽任意云团（实时 SDF 光滑融合，按住 Shift 锁垂直方向）。</p>` : ''}
    `
  } else if (mode === 'branches') {
    const branches = insp?.branches ?? []
    const selBr = selectedEntity?.kind === 'branch' ? branches.find(b => b.id === selectedEntity!.id) : undefined
    const ed = selBr ? spec.edits.branches.find(e => e.id === selBr.id) : undefined

    dock.innerHTML = `
      <div class="clay-dock-head">
        <strong>🌿 树木骨架分枝编辑 (${branches.length})</strong>
        <button type="button" class="clay-mini-btn" data-dock-act="close">完成</button>
      </div>
      <div class="clay-dock-actions">
        <button type="button" class="clay-mini-btn is-accent" data-dock-act="add-branch">＋ 新增主枝</button>
        ${spec.edits.branches.length > 0 ? '<button type="button" class="clay-mini-btn" data-dock-act="clear-edits">↺ 清空手调</button>' : ''}
      </div>
      ${branches.length === 0 ? `<p class="clay-dock-hint">当前预设无阔叶分枝骨架（可切换橡树/展枝/白桦/椴树/金秋树进行分枝编辑）。</p>` : ''}
      ${selBr ? `
        <div class="clay-dock-hint" style="margin-bottom:6px">选中：<b>${escHtml(selBr.id)}</b>（${selBr.level === 1 ? '一级主枝' : '二级侧枝'}）</div>
        <label class="clay-dock-grid"><span>长度倍率</span><input type="range" data-br-len min="0.3" max="2.2" step="0.05" value="${(ed?.lengthScale ?? 1).toFixed(2)}"><input type="number" data-br-len-n min="0.3" max="2.2" step="0.05" value="${(ed?.lengthScale ?? 1).toFixed(2)}"></label>
        <label class="clay-dock-grid"><span>粗细倍率</span><input type="range" data-br-rad min="0.4" max="2.2" step="0.05" value="${(ed?.radiusScale ?? 1).toFixed(2)}"><input type="number" data-br-rad-n min="0.4" max="2.2" step="0.05" value="${(ed?.radiusScale ?? 1).toFixed(2)}"></label>
        <label class="clay-dock-grid"><span>仰角偏转</span><input type="range" data-br-pitch min="-1.0" max="1.0" step="0.04" value="${(ed?.pitchDelta ?? 0).toFixed(2)}"><input type="number" data-br-pitch-n min="-1.0" max="1.0" step="0.04" value="${(ed?.pitchDelta ?? 0).toFixed(2)}"></label>
        <label class="clay-dock-grid"><span>方位旋转</span><input type="range" data-br-az min="-3.14" max="3.14" step="0.08" value="${(ed?.azimuthDelta ?? 0).toFixed(2)}"><input type="number" data-br-az-n min="-3.14" max="3.14" step="0.08" value="${(ed?.azimuthDelta ?? 0).toFixed(2)}"></label>
        <label class="clay-dock-grid"><span>弧弯微调</span><input type="range" data-br-arch min="-0.8" max="0.8" step="0.04" value="${(ed?.archDelta ?? 0).toFixed(2)}"><input type="number" data-br-arch-n min="-0.8" max="0.8" step="0.04" value="${(ed?.archDelta ?? 0).toFixed(2)}"></label>
        <div class="clay-dock-actions" style="margin-top:6px">
          <button type="button" class="clay-mini-btn" data-dock-act="add-sub-branch">＋ 加子枝</button>
          <button type="button" class="clay-mini-btn is-danger" data-dock-act="del-branch">🗑 剪枝</button>
        </div>
      ` : branches.length > 0 ? `<p class="clay-dock-hint">直接拖拽 3D 视口中的绿色/蓝色枝梢圆点即可弯曲拉展分枝，所托云团将自动跟随！</p>` : ''}
    `
  } else {
    const nodes = spec.blueprint?.nodes ?? []
    const selNode = selectedEntity?.kind === 'node' ? nodes.find(n => n.id === selectedEntity!.id) : undefined
    dock.innerHTML = `
      <div class="clay-dock-head">
        <strong>🧩 自由蓝图 3D 积木 (${nodes.length})</strong>
        <button type="button" class="clay-mini-btn" data-dock-act="close">完成</button>
      </div>
      <div class="clay-dock-actions">
        <select id="clay-dock-add-type" style="flex:1;min-height:25px;border-radius:6px;border:1px solid #cfd7c4;font-size:11px">
          ${CLAY_PRIMITIVE_TYPES.map(t => `<option value="${t}">${PRIMITIVE_LABELS[t]}</option>`).join('')}
        </select>
        <button type="button" class="clay-mini-btn is-purple" data-dock-act="add-bp-node">＋ 添加</button>
      </div>
      ${selNode ? `
        <div class="clay-dock-hint" style="margin-bottom:6px">选中：<b>${escHtml(selNode.label ?? selNode.id)}</b> (<code>${selNode.type}</code>)</div>
        <div class="clay-dock-actions">
          <button type="button" class="clay-mini-btn" data-dock-act="dup-bp-node">⧉ 复制</button>
          <button type="button" class="clay-mini-btn is-danger" data-dock-act="del-bp-node">🗑 删除</button>
        </div>
      ` : `<p class="clay-dock-hint">点击紫色 3D 手柄拖拽移动任意蓝图积木，右侧「🧩 自由蓝图」页签可精调参数与配色。</p>`}
    `
  }
}

// ---------------------------------------------------------------------------
// Blueprint Inspector Panel Renderer (Layer 3 Agent/User No-Code Engine)
// ---------------------------------------------------------------------------
function renderBlueprintPanel() {
  const pane = byId('clay-bp-pane')
  if (pane.hidden) return
  const bp = spec.mode === 'blueprint' ? spec.blueprint : undefined
  const selNode = bp && selectedEntity?.kind === 'node' ? bp.nodes.find(n => n.id === selectedEntity!.id) : bp?.nodes[0]
  if (bp && selNode && selectedEntity?.kind !== 'node') {
    selectedEntity = { kind: 'node', id: selNode.id }
  }

  const lodStatusText = built && (spec.optimize.level > 0.005 || built.stats.reductionPct > 0.5)
    ? `-${built.stats.reductionPct.toFixed(0)}% · ${fmt.format(built.stats.triangles)} 面`
    : `${fmt.format(built?.stats.triangles ?? 0)} 面（高模）`
  const bpLodHtml = `
    <div class="clay-bp-lod-bar">
      <div class="clay-bp-lod-head">
        <strong>⚡ 实时减面 · LOD</strong>
        <span>${lodStatusText}</span>
      </div>
      <div class="opt-presets" role="group" aria-label="蓝图快捷减面档位">
        ${CLAY_LOD_PRESETS.map(p => `<button type="button" data-clay-lod="${p.level}" title="${p.hint}" aria-pressed="${Math.abs(spec.optimize.level - p.level) < 0.015}">${p.label}</button>`).join('')}
      </div>
    </div>
  `

  const tplHtml = `
    ${bpLodHtml}
    <div style="font-size:11px;font-weight:700;color:#4a327c">✨ 零代码蓝图新物种示范（100% 纯 JSON 原语构建）</div>
    <div class="clay-bp-templates">
      ${CLAY_BLUEPRINT_TEMPLATES.map(t => `
        <button type="button" class="clay-bp-tpl-btn" data-load-tpl="${t.id}" title="${escHtml(t.description)}">
          <strong>${t.name}</strong>
          <span>${t.spec.blueprint?.nodes.length ?? 0} 个粘土原语</span>
        </button>
      `).join('')}
    </div>
  `

  if (!bp) {
    pane.innerHTML = `
      ${tplHtml}
      <div class="clay-bp-editor-box">
        <div style="font-size:12px;font-weight:700;color:#2c462e">当前处于参数模式（${getClayPreset(spec.archetype).name}）</div>
        <p class="clay-dock-hint">点击下方按钮即可把当前预设一键解包为可自由增删改的 10 原语蓝图，或在上方直接载入零代码新物种示范。</p>
        <button type="button" class="clay-mini-btn is-purple" data-bp-act="unpack">🧩 将当前预设解包为可编辑蓝图</button>
      </div>
    `
    return
  }

  const pos = selNode?.position ?? [0, 0, 0]
  const sc = selNode?.scale ?? [1, 1, 1]
  const rotY = selNode?.rotation ? selNode.rotation[1] : 0

  pane.innerHTML = `
    ${tplHtml}
    <div class="clay-dock-actions" style="justify-content:space-between">
      <button type="button" class="clay-mini-btn" data-bp-act="exit">← 返回参数预设</button>
      <button type="button" class="clay-mini-btn is-purple" data-bp-act="edit-3d">🎯 在 3D 视口拖拽积木</button>
    </div>
    <div class="clay-bp-add-bar">
      <select id="clay-bp-add-select">
        ${CLAY_PRIMITIVE_TYPES.map(t => `<option value="${t}">${PRIMITIVE_LABELS[t]}</option>`).join('')}
      </select>
      <button type="button" class="clay-mini-btn is-accent" data-bp-act="add-node">＋ 添加积木</button>
    </div>
    <div class="clay-bp-node-list">
      ${bp.nodes.map(n => `
        <div class="clay-bp-node-row${selNode?.id === n.id ? ' is-selected' : ''}${n.visible === false ? ' is-hidden-node' : ''}" data-bp-select="${escHtml(n.id)}">
          <span class="clay-bp-node-name">
            <span class="clay-bp-type-tag">${n.type}</span>
            <b>${escHtml(n.label ?? n.id)}</b>
          </span>
          <button type="button" class="clay-bp-icon-btn" data-bp-vis="${escHtml(n.id)}" title="显示/隐藏">${n.visible === false ? '🙈' : '👁'}</button>
          <button type="button" class="clay-bp-icon-btn" data-bp-dup="${escHtml(n.id)}" title="复制">⧉</button>
          <button type="button" class="clay-bp-icon-btn" data-bp-del="${escHtml(n.id)}" title="删除">✕</button>
        </div>
      `).join('')}
    </div>
    ${selNode ? `
      <div class="clay-bp-editor-box" data-bp-selected-id="${escHtml(selNode.id)}">
        <div style="font-size:11.5px;font-weight:700;color:#4a327c">节点属性 · ${escHtml(selNode.id)} (${selNode.type})</div>
        <label class="clay-dock-grid"><span>名称</span><input type="text" id="bp-node-label" value="${escHtml(selNode.label ?? selNode.id)}" style="grid-column:span 2"></label>
        <label class="clay-dock-grid"><span>材质槽</span><select id="bp-node-mat" style="grid-column:span 2">
          ${MATERIAL_SLOTS.map(m => `<option value="${m.value}"${(selNode.material ?? 'foliage') === m.value ? ' selected' : ''}>${m.label}</option>`).join('')}
        </select></label>
        <div class="clay-bp-vec3">
          <span>位置</span>
          <input type="number" id="bp-pos-x" step="0.05" value="${pos[0].toFixed(2)}" title="X">
          <input type="number" id="bp-pos-y" step="0.05" value="${pos[1].toFixed(2)}" title="Y">
          <input type="number" id="bp-pos-z" step="0.05" value="${pos[2].toFixed(2)}" title="Z">
        </div>
        <div class="clay-bp-vec3">
          <span>缩放</span>
          <input type="number" id="bp-sc-x" step="0.05" min="0.1" max="6" value="${sc[0].toFixed(2)}" title="SX">
          <input type="number" id="bp-sc-y" step="0.05" min="0.1" max="6" value="${sc[1].toFixed(2)}" title="SY">
          <input type="number" id="bp-sc-z" step="0.05" min="0.1" max="6" value="${sc[2].toFixed(2)}" title="SZ">
        </div>
        <label class="clay-dock-grid"><span>旋转 Y</span><input type="range" id="bp-rot-y" min="-3.14" max="3.14" step="0.05" value="${rotY.toFixed(2)}"><input type="number" id="bp-rot-y-n" min="-3.14" max="3.14" step="0.05" value="${rotY.toFixed(2)}"></label>
        <label class="clay-color-field"><span>主色覆盖</span><input type="color" id="bp-col-primary" value="${selNode.colors?.primary ?? spec.colors.primary}"><span class="clay-color-hex">${(selNode.colors?.primary ?? spec.colors.primary).toUpperCase()}</span></label>
        <div style="font-size:10.5px;color:#5b6e5c">原语参数 JSON（可修改 lobes / points / count / radius 等）</div>
        <textarea class="clay-bp-json" id="bp-node-params-json">${escHtml(JSON.stringify(selNode.params ?? {}, null, 2))}</textarea>
        <button type="button" class="clay-mini-btn is-accent" data-bp-act="apply-node-json">✓ 应用节点修改</button>
      </div>
    ` : ''}
    <details class="s-section">
      <summary>整份蓝图 JSON（支持 Agent / 外部直接粘贴）</summary>
      <textarea class="clay-bp-json" id="bp-full-json" style="min-height:130px">${escHtml(JSON.stringify(bp, null, 2))}</textarea>
      <div class="clay-dock-actions" style="margin-top:5px">
        <button type="button" class="clay-mini-btn is-purple" data-bp-act="apply-full-json">✓ 应用整份蓝图</button>
        <button type="button" class="clay-mini-btn" data-bp-act="copy-full-json">📋 复制 JSON</button>
      </div>
    </details>
  `
}

// ---------------------------------------------------------------------------
// Unified Mutation Operations (Parameters, Presets, Edits, Blueprints)
// ---------------------------------------------------------------------------
function loadPreset(archetype: ClayArchetype, reframe = true) {
  const nextId: ClayArchetype = isClayArchetype(archetype) ? archetype : 'clay-pine'
  pushUndoSnapshot(spec)
  spec = defaultClaySpec(nextId)
  activeTemplateId = null
  selectedEntity = null
  presetLibrary?.setActiveId(undefined)
  const meta = getClayPreset(nextId)
  if (!matchesFilter(meta.category, activeFilter)) {
    activeFilter = 'all'
  }
  syncAllUi()
  const activeBtn = document.querySelector<HTMLButtonElement>(`#clay-preset-grid [data-preset="${nextId}"]`)
  activeBtn?.scrollIntoView({ block: 'nearest' })
  rebuild(reframe)
}

function loadBlueprintTemplate(templateId: string, reframe = true): boolean {
  const tpl = getClayBlueprintTemplate(templateId)
  if (!tpl) return false
  pushUndoSnapshot(spec)
  spec = cloneClaySpec(tpl.spec)
  activeTemplateId = tpl.id
  selectedEntity = null
  presetLibrary?.setActiveId(undefined)
  syncAllUi()
  rebuild(reframe)
  message(`已载入零代码蓝图新物种：${tpl.name}`)
  return true
}

function applyParam(path: string, value: unknown, immediate = true, recordUndo = false) {
  if (path === 'archetype' && isClayArchetype(value)) {
    loadPreset(value, true)
    return
  }
  const clone = parseClaySpec(spec)
  if (!setPath(clone, path, value)) return
  if (recordUndo) pushUndoSnapshot(spec)
  spec = parseClaySpec(clone)
  if (immediate) {
    rebuild(false)
    syncControls()
    syncHeaderAndPresets()
  } else {
    scheduleRebuild()
  }
}

function applyParamsBatch(map: Record<string, unknown>, recordUndo = true) {
  const prev = cloneClaySpec(spec)
  const clone = parseClaySpec(spec)
  let changed = false
  for (const [path, value] of Object.entries(map)) {
    if (path === 'archetype' && isClayArchetype(value)) {
      clone.archetype = value
      changed = true
      continue
    }
    if (setPath(clone, path, value)) changed = true
  }
  if (!changed) return
  if (recordUndo) pushUndoSnapshot(prev)
  spec = parseClaySpec(clone)
  syncAllUi()
  rebuild(false)
}

function applyStructureOps(
  ops: ClayStructureOp | readonly ClayStructureOp[],
  commitUndo = true,
  reframe = false,
) {
  if (commitUndo) pushUndoSnapshot(spec)
  spec = applyClayStructureOps(spec, ops)
  activeTemplateId = null
  syncAllUi()
  rebuild(reframe)
}

function setLighting(preset: ClayLightingPreset | string) {
  const aliasMap: Record<string, ClayLightingPreset> = {
    neutral: 'clay-soft',
    studio: 'clay-soft',
    soft: 'clay-soft',
    'clay-soft': 'clay-soft',
    forest: 'forest-sun',
    'forest-sun': 'forest-sun',
    ghibli: 'warm-sunset',
    sunset: 'warm-sunset',
    'warm-sunset': 'warm-sunset',
  }
  const resolved = aliasMap[preset] ?? 'clay-soft'
  lightingPreset = resolved
  byId<HTMLSelectElement>('lighting').value = resolved
  viewer?.setLighting(resolved)
}

function setView(mode: ClayViewMode) {
  if (mode !== 'final' && mode !== 'clay' && mode !== 'wireframe') return
  viewMode = mode
  document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach(btn => {
    btn.setAttribute('aria-pressed', String(btn.dataset.view === mode))
  })
  applyViewMode()
}

function setCamera(c: ClayCameraPreset) {
  if (!(c in CAMERA_DIRS)) return
  cameraPreset = c
  document.querySelectorAll<HTMLButtonElement>('[data-camera]').forEach(btn => {
    btn.setAttribute('aria-pressed', String(btn.dataset.camera === c))
  })
  viewer?.frame(c)
}

function randomizeSeed() {
  pushUndoSnapshot(spec)
  const nextSeed = 100 + Math.floor(Math.random() * 899900)
  spec = parseClaySpec({ ...spec, seed: nextSeed })
  syncControls()
  rebuild(false)
}

// ---------------------------------------------------------------------------
// File Save & Export Helpers
// ---------------------------------------------------------------------------
function currentSlug(): string {
  const base = spec.mode === 'blueprint' && spec.blueprint
    ? `clay-bp-${spec.blueprint.name.replace(/[^\w\u4e00-\u9fa5-]+/g, '-')}`
    : spec.archetype
  return `${base}-s${spec.seed}`
}

function saveBlob(blob: Blob, filename: string) {
  const ext = filename.split('.').pop()?.toLowerCase() ?? ''
  const filters = ext === 'glb'
    ? [{ name: 'glTF Binary (.glb)', extensions: ['glb'] }]
    : ext === 'zip'
      ? [{ name: 'ZIP Archive (.zip)', extensions: ['zip'] }]
      : ext === 'png'
        ? [{ name: 'PNG Image (.png)', extensions: ['png'] }]
        : ext === 'json'
          ? [{ name: 'JSON Spec (.json)', extensions: ['json'] }]
          : undefined

  void tryDesktopSaveBlob(blob, filename, filters).then(res => {
    if (res.handled) {
      if (!res.canceled && res.filePath) message(`已保存：${res.filePath}`)
      return
    }
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1500)
  })
}

async function exportPng(transparent: boolean) {
  if (!viewer) {
    message('WebGL 视图未就绪', true)
    return
  }
  const dataUrl = viewer.snapshot({ transparent })
  const res = await fetch(dataUrl)
  const blob = await res.blob()
  const filename = `${currentSlug()}${transparent ? '-alpha' : ''}.png`
  saveBlob(blob, filename)
  message(`已导出 ${transparent ? '透明底 ' : ''}PNG：${filename}`)
}

// ---------------------------------------------------------------------------
// Bind DOM Event Listeners
// ---------------------------------------------------------------------------
byId('clay-undo').addEventListener('click', () => { performUndo() })
byId('clay-redo').addEventListener('click', () => { performRedo() })

window.addEventListener('keydown', ev => {
  const target = ev.target as HTMLElement | null
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return
  if ((ev.ctrlKey || ev.metaKey) && !ev.altKey) {
    const k = ev.key.toLowerCase()
    if (k === 'z' && !ev.shiftKey) {
      if (performUndo()) ev.preventDefault()
    } else if (k === 'y' || (k === 'z' && ev.shiftKey)) {
      if (performRedo()) ev.preventDefault()
    }
  }
})

byId('clay-edit-switcher').addEventListener('click', ev => {
  const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-edit-mode]')
  if (!btn) return
  setEditMode(btn.dataset.editMode as ClayEditMode)
})

byId('clay-insp-tabs').addEventListener('click', ev => {
  const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-insp-tab]')
  if (!btn) return
  setInspectorTab(btn.dataset.inspTab as InspectorTab)
})

byId<HTMLInputElement>('clay-show-all-params').addEventListener('change', ev => {
  showAllParams = (ev.target as HTMLInputElement).checked
  syncControls()
})

byId('clay-unpack-bp').addEventListener('click', () => {
  applyStructureOps({ op: 'unpackToBlueprint' }, true, false)
  setInspectorTab('blueprint')
  setEditMode('nodes')
  message('已将当前预设解包为自由蓝图（可在 3D 视口直接拖拽积木）')
})

byId('clay-cat-tabs').addEventListener('click', ev => {
  const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-cat]')
  if (!btn) return
  activeFilter = btn.dataset.cat as CategoryFilter
  syncHeaderAndPresets()
})

byId('clay-preset-grid').addEventListener('click', ev => {
  const bpBtn = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-bp-template]')
  if (bpBtn && bpBtn.dataset.bpTemplate) {
    loadBlueprintTemplate(bpBtn.dataset.bpTemplate, true)
    return
  }
  const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-preset]')
  if (!btn) return
  const id = btn.dataset.preset
  if (id && isClayArchetype(id)) {
    loadPreset(id, true)
  }
})

byId<HTMLSelectElement>('lighting').addEventListener('change', ev => {
  setLighting((ev.target as HTMLSelectElement).value)
})

document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach(btn => {
  btn.addEventListener('click', () => {
    setView(btn.dataset.view as ClayViewMode)
  })
})

document.querySelectorAll<HTMLButtonElement>('[data-camera]').forEach(btn => {
  btn.addEventListener('click', () => {
    setCamera(btn.dataset.camera as ClayCameraPreset)
  })
})

byId('clay-reseed').addEventListener('click', () => {
  randomizeSeed()
  message(`已随机新形态（种子 ${spec.seed}）`)
})

byId('reseed').addEventListener('click', () => {
  randomizeSeed()
})

byId<HTMLInputElement>('seed').addEventListener('change', ev => {
  const val = Math.round(Number((ev.target as HTMLInputElement).value))
  if (Number.isFinite(val)) {
    applyParam('seed', val, true, true)
  }
})

byId('reset').addEventListener('click', () => {
  if (activeTemplateId) {
    loadBlueprintTemplate(activeTemplateId, true)
    return
  }
  loadPreset(spec.archetype, true)
  message(`已恢复「${getClayPreset(spec.archetype).name}」默认参数`)
})

// 3D Floating Edit Dock delegated events
byId('clay-edit-dock').addEventListener('click', ev => {
  const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-dock-act]')
  if (!btn) return
  const act = btn.dataset.dockAct
  if (act === 'close') {
    setEditMode('off')
    return
  }
  if (act === 'clear-edits') {
    selectedEntity = null
    applyStructureOps({ op: 'clearEdits' }, true, false)
    message('已清空所有 3D 手调覆写')
    return
  }
  if (act === 'add-lobe') {
    const lobes = built?.inspection.lobes ?? []
    const ref = lobes[0]
    const cx = ref ? ref.center[0] + 0.35 : 0
    const cy = ref ? ref.center[1] + 0.12 : 1.55
    const cz = ref ? ref.center[2] + 0.2 : 0
    const id = `custom_lobe_${Date.now().toString(36).slice(-4)}`
    applyStructureOps({ op: 'addLobe', id, hullGroupId: ref?.hullGroupId, center: [cx, cy, cz], radii: [0.34, 0.30, 0.34] }, true, false)
    editor?.select({ kind: 'lobe', id })
    message('已新增 SDF 融合云团，可直接拖拽塑形')
    return
  }
  if (act === 'dup-lobe' && selectedEntity?.kind === 'lobe') {
    const src = built?.inspection.lobes.find(l => l.id === selectedEntity!.id)
    if (src) {
      const id = `custom_lobe_${Date.now().toString(36).slice(-4)}`
      applyStructureOps({
        op: 'addLobe',
        id,
        hullGroupId: src.hullGroupId,
        center: [src.center[0] + 0.25, src.center[1] + 0.08, src.center[2] + 0.15],
        radii: [...src.radii],
        flattenBottom: src.flattenBottom,
      }, true, false)
      editor?.select({ kind: 'lobe', id })
    }
    return
  }
  if (act === 'split-lobe' && selectedEntity?.kind === 'lobe') {
    const src = built?.inspection.lobes.find(l => l.id === selectedEntity!.id)
    if (src) {
      const primaryGroup = built?.inspection.lobes[0]?.hullGroupId ?? 'oak_crown'
      const nextGroup = src.hullGroupId === primaryGroup ? `solo_${src.id}` : primaryGroup
      applyStructureOps({ op: 'editLobe', id: src.id, hullGroupId: nextGroup }, true, false)
      message(`已切换融合组 -> ${nextGroup}`)
    }
    return
  }
  if (act === 'del-lobe' && selectedEntity?.kind === 'lobe') {
    const id = selectedEntity.id
    selectedEntity = null
    applyStructureOps({ op: 'removeLobe', id }, true, false)
    return
  }
  if (act === 'add-branch') {
    const id = `custom_br_${Date.now().toString(36).slice(-4)}`
    applyStructureOps({ op: 'addBranch', id, parentId: 'trunk', attachT: 0.62 }, true, false)
    editor?.select({ kind: 'branch', id })
    message('已新增主枝，可直接拖拽枝梢塑形')
    return
  }
  if (act === 'add-sub-branch' && selectedEntity?.kind === 'branch') {
    const id = `custom_sub_${Date.now().toString(36).slice(-4)}`
    applyStructureOps({ op: 'addBranch', id, parentId: selectedEntity.id, attachT: 0.65 }, true, false)
    editor?.select({ kind: 'branch', id })
    return
  }
  if (act === 'del-branch' && selectedEntity?.kind === 'branch') {
    const id = selectedEntity.id
    selectedEntity = null
    applyStructureOps({ op: 'removeBranch', id }, true, false)
    return
  }
  if (act === 'add-bp-node') {
    const sel = document.getElementById('clay-dock-add-type') as HTMLSelectElement | null
    const pType = sel?.value
    if (pType && isClayPrimitiveType(pType)) {
      applyStructureOps({ op: 'addNode', type: pType }, true, false)
      const last = spec.blueprint?.nodes[spec.blueprint.nodes.length - 1]
      if (last) editor?.select({ kind: 'node', id: last.id })
    }
    return
  }
  if (act === 'dup-bp-node' && selectedEntity?.kind === 'node') {
    applyStructureOps({ op: 'duplicateNode', id: selectedEntity.id }, true, false)
    return
  }
  if (act === 'del-bp-node' && selectedEntity?.kind === 'node') {
    const id = selectedEntity.id
    selectedEntity = null
    applyStructureOps({ op: 'removeNode', id }, true, false)
  }
})

byId('clay-edit-dock').addEventListener('input', ev => {
  const el = ev.target as HTMLInputElement
  if (!selectedEntity) return
  if (selectedEntity.kind === 'lobe') {
    const scaleEl = document.querySelector<HTMLInputElement>('[data-lobe-scale]')
    const flatEl = document.querySelector<HTMLInputElement>('[data-lobe-flat]')
    const botEl = document.querySelector<HTMLInputElement>('[data-lobe-bot]')
    const s = Number(el.hasAttribute('data-lobe-scale-n') ? el.value : scaleEl?.value ?? 1)
    const f = Number(el.hasAttribute('data-lobe-flat-n') ? el.value : flatEl?.value ?? 1)
    const b = Number(el.hasAttribute('data-lobe-bot-n') ? el.value : botEl?.value ?? 0.14)
    if (Number.isFinite(s) && Number.isFinite(f) && Number.isFinite(b)) {
      applyStructureOps({ op: 'editLobe', id: selectedEntity.id, scale: [s, s * f, s], flattenBottom: b }, false, false)
    }
  } else if (selectedEntity.kind === 'branch') {
    const len = Number(document.querySelector<HTMLInputElement>('[data-br-len]')?.value ?? 1)
    const rad = Number(document.querySelector<HTMLInputElement>('[data-br-rad]')?.value ?? 1)
    const pitch = Number(document.querySelector<HTMLInputElement>('[data-br-pitch]')?.value ?? 0)
    const az = Number(document.querySelector<HTMLInputElement>('[data-br-az]')?.value ?? 0)
    const arch = Number(document.querySelector<HTMLInputElement>('[data-br-arch]')?.value ?? 0)
    applyStructureOps({
      op: 'editBranch',
      id: selectedEntity.id,
      lengthScale: len,
      radiusScale: rad,
      pitchDelta: pitch,
      azimuthDelta: az,
      archDelta: arch,
    }, false, false)
  }
})

// Blueprint Inspector Panel delegated events
byId('clay-bp-pane').addEventListener('click', ev => {
  const target = ev.target as HTMLElement
  const lodBtn = target.closest<HTMLButtonElement>('[data-clay-lod]')
  if (lodBtn && lodBtn.dataset.clayLod !== undefined) {
    const lvl = Number(lodBtn.dataset.clayLod)
    if (Number.isFinite(lvl)) {
      applyOptimizeLod({ level: lvl })
      const preset = CLAY_LOD_PRESETS.find(p => Math.abs(p.level - lvl) < 0.015)
      message(`已切换「${preset?.label ?? '自定义'}」LOD（${fmt.format(built?.stats.triangles ?? 0)} 面）`)
    }
    return
  }
  const tplBtn = target.closest<HTMLButtonElement>('[data-load-tpl]')
  if (tplBtn && tplBtn.dataset.loadTpl) {
    loadBlueprintTemplate(tplBtn.dataset.loadTpl, true)
    return
  }
  const visBtn = target.closest<HTMLButtonElement>('[data-bp-vis]')
  if (visBtn && visBtn.dataset.bpVis) {
    const n = spec.blueprint?.nodes.find(x => x.id === visBtn.dataset.bpVis)
    if (n) applyStructureOps({ op: 'updateNode', id: n.id, patch: { visible: n.visible === false } }, true, false)
    return
  }
  const dupBtn = target.closest<HTMLButtonElement>('[data-bp-dup]')
  if (dupBtn && dupBtn.dataset.bpDup) {
    applyStructureOps({ op: 'duplicateNode', id: dupBtn.dataset.bpDup }, true, false)
    return
  }
  const delBtn = target.closest<HTMLButtonElement>('[data-bp-del]')
  if (delBtn && delBtn.dataset.bpDel) {
    if (selectedEntity?.id === delBtn.dataset.bpDel) selectedEntity = null
    applyStructureOps({ op: 'removeNode', id: delBtn.dataset.bpDel }, true, false)
    return
  }
  const row = target.closest<HTMLElement>('[data-bp-select]')
  if (row && row.dataset.bpSelect) {
    selectedEntity = { kind: 'node', id: row.dataset.bpSelect }
    editor?.select(selectedEntity)
    renderBlueprintPanel()
    return
  }
  const actBtn = target.closest<HTMLButtonElement>('[data-bp-act]')
  if (!actBtn) return
  const act = actBtn.dataset.bpAct
  if (act === 'unpack') {
    applyStructureOps({ op: 'unpackToBlueprint' }, true, false)
    message('已解包为可编辑自由蓝图')
  } else if (act === 'exit') {
    applyStructureOps({ op: 'exitBlueprint' }, true, true)
    setInspectorTab('params')
    if (editor?.getMode() === 'nodes') setEditMode('off')
  } else if (act === 'edit-3d') {
    setEditMode('nodes')
  } else if (act === 'add-node') {
    const sel = document.getElementById('clay-bp-add-select') as HTMLSelectElement | null
    if (sel && isClayPrimitiveType(sel.value)) {
      applyStructureOps({ op: 'addNode', type: sel.value }, true, false)
      const last = spec.blueprint?.nodes[spec.blueprint.nodes.length - 1]
      if (last) {
        selectedEntity = { kind: 'node', id: last.id }
        editor?.select(selectedEntity)
        renderBlueprintPanel()
      }
    }
  } else if (act === 'apply-node-json') {
    const box = document.querySelector<HTMLElement>('[data-bp-selected-id]')
    const nodeId = box?.dataset.bpSelectedId
    if (!nodeId) return
    try {
      const paramsRaw = (document.getElementById('bp-node-params-json') as HTMLTextAreaElement).value
      const parsedParams = JSON.parse(paramsRaw) as Record<string, unknown>
      const label = (document.getElementById('bp-node-label') as HTMLInputElement).value.trim()
      const material = (document.getElementById('bp-node-mat') as HTMLSelectElement).value as ClayMaterialSlot
      const px = Number((document.getElementById('bp-pos-x') as HTMLInputElement).value) || 0
      const py = Number((document.getElementById('bp-pos-y') as HTMLInputElement).value) || 0
      const pz = Number((document.getElementById('bp-pos-z') as HTMLInputElement).value) || 0
      const sx = Number((document.getElementById('bp-sc-x') as HTMLInputElement).value) || 1
      const sy = Number((document.getElementById('bp-sc-y') as HTMLInputElement).value) || 1
      const sz = Number((document.getElementById('bp-sc-z') as HTMLInputElement).value) || 1
      const ry = Number((document.getElementById('bp-rot-y-n') as HTMLInputElement).value) || 0
      const primary = (document.getElementById('bp-col-primary') as HTMLInputElement).value
      applyStructureOps({
        op: 'updateNode',
        id: nodeId,
        patch: {
          label: label || nodeId,
          material,
          position: [px, py, pz],
          scale: [sx, sy, sz],
          rotation: [0, ry, 0],
          colors: { primary },
          params: parsedParams,
        },
      }, true, false)
      message(`已更新蓝图节点 ${nodeId}`)
    } catch (err) {
      message(`节点 JSON 语法错误：${err instanceof Error ? err.message : String(err)}`, true)
    }
  } else if (act === 'apply-full-json') {
    try {
      const txt = (document.getElementById('bp-full-json') as HTMLTextAreaElement).value
      const parsed = parseClayBlueprint(JSON.parse(txt))
      if (!parsed || parsed.nodes.length === 0) throw new Error('蓝图必须包含至少 1 个有效原语节点')
      applyStructureOps({ op: 'setBlueprint', blueprint: parsed }, true, true)
      message(`已应用整份蓝图（${parsed.nodes.length} 个原语节点）`)
    } catch (err) {
      message(`蓝图 JSON 无效：${err instanceof Error ? err.message : String(err)}`, true)
    }
  } else if (act === 'copy-full-json') {
    const txt = (document.getElementById('bp-full-json') as HTMLTextAreaElement)?.value ?? ''
    void navigator.clipboard?.writeText(txt).then(() => message('已复制蓝图 JSON 到剪贴板'))
  }
})

byId('clay-bp-pane').addEventListener('change', ev => {
  const el = ev.target as HTMLElement
  if (el.id === 'bp-rot-y') {
    const nEl = document.getElementById('bp-rot-y-n') as HTMLInputElement | null
    if (nEl) nEl.value = (el as HTMLInputElement).value
  } else if (el.id === 'bp-rot-y-n') {
    const rEl = document.getElementById('bp-rot-y') as HTMLInputElement | null
    if (rEl) rEl.value = (el as HTMLInputElement).value
  }
})

// Live 65-param morphology sliders, selects & colors (zero step drift + undo commit!)
for (const sec of SECTIONS) {
  for (const f of sec.fields) {
    if (f.kind === 'range') {
      const step = f.step ?? 0.01
      const rEl = document.querySelector<HTMLInputElement>(`input[data-r="${f.path}"]`)
      const nEl = document.querySelector<HTMLInputElement>(`input[data-n="${f.path}"]`)
      if (rEl && nEl) {
        let dragStartSpec: ClayAssetSpec | null = null
        rEl.addEventListener('pointerdown', () => { dragStartSpec = cloneClaySpec(spec) })
        rEl.addEventListener('input', () => {
          const v = Number(rEl.value)
          if (!Number.isFinite(v)) return
          nEl.value = formatNum(v, step)
          applyParam(f.path, v, false, false)
        })
        rEl.addEventListener('change', () => {
          const v = Number(rEl.value)
          if (!Number.isFinite(v)) return
          if (dragStartSpec) {
            pushUndoSnapshot(dragStartSpec)
            dragStartSpec = null
          }
          applyParam(f.path, v, true, false)
        })
        nEl.addEventListener('change', () => {
          const v = Number(nEl.value)
          if (!Number.isFinite(v)) {
            syncControls()
            return
          }
          applyParam(f.path, v, true, true)
        })
      }
    } else if (f.kind === 'select') {
      const sEl = document.querySelector<HTMLSelectElement>(`select[data-s="${f.path}"]`)
      if (sEl) {
        sEl.addEventListener('change', () => {
          applyParam(f.path, sEl.value, true, true)
        })
      }
    } else if (f.kind === 'color') {
      const cEl = document.querySelector<HTMLInputElement>(`input[data-c="${f.path}"]`)
      const hexEl = document.querySelector<HTMLElement>(`[data-hex="${f.path}"]`)
      if (cEl) {
        cEl.addEventListener('input', () => {
          const v = cEl.value
          if (hexEl) hexEl.textContent = v.toUpperCase()
          applyParam(f.path, v, false, false)
        })
        cEl.addEventListener('change', () => {
          applyParam(f.path, cEl.value, true, true)
        })
      }
    }
  }
}

// LOD / QEM Mesh Decimation Controls
function applyOptimizeLod(opts: {
  level?: number
  targetTriangles?: number
  preserveSeams?: boolean
  facetStyle?: number
}) {
  pushUndoSnapshot(spec)
  const next = cloneClaySpec(spec)
  if (typeof opts.preserveSeams === 'boolean') {
    next.optimize.preserveSeams = opts.preserveSeams
  }
  if (typeof opts.facetStyle === 'number' && Number.isFinite(opts.facetStyle)) {
    next.optimize.facetStyle = Math.max(0, Math.min(1, opts.facetStyle))
  }
  if (typeof opts.targetTriangles === 'number' && Number.isFinite(opts.targetTriangles)) {
    const goal = Math.max(100, Math.min(100000, Math.round(opts.targetTriangles)))
    next.optimize.targetTriangles = goal
    const solved = solveClayTriangleBudget(next, goal)
    next.optimize.level = solved.optimize.level
  } else if (typeof opts.level === 'number' && Number.isFinite(opts.level)) {
    next.optimize.level = Math.max(0, Math.min(0.90, opts.level))
  }
  spec = parseClaySpec(next)
  syncControls()
  rebuild(false)
  return {
    level: spec.optimize.level,
    targetTriangles: spec.optimize.targetTriangles,
    preserveSeams: spec.optimize.preserveSeams,
    facetStyle: spec.optimize.facetStyle,
    sourceTriangles: built?.stats.sourceTriangles ?? 0,
    triangles: built?.stats.triangles ?? 0,
    vertices: built?.stats.vertices ?? 0,
    reductionPct: built?.stats.reductionPct ?? 0,
    ms: built?.stats.ms ?? 0,
  }
}

document.getElementById('clay-opt-presets')?.addEventListener('click', ev => {
  const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-clay-lod]')
  if (!btn || btn.dataset.clayLod === undefined) return
  const lvl = Number(btn.dataset.clayLod)
  if (!Number.isFinite(lvl)) return
  const res = applyOptimizeLod({ level: lvl })
  const preset = CLAY_LOD_PRESETS.find(p => Math.abs(p.level - lvl) < 0.015)
  if (lvl <= 0.005) {
    message(`已恢复高模（${fmt.format(res.triangles)} 面）`)
  } else {
    message(`已应用「${preset?.label ?? 'QEM 减面'}」：${fmt.format(res.sourceTriangles)} → ${fmt.format(res.triangles)} 面（减面 ${res.reductionPct.toFixed(1)}%）`)
  }
})

document.getElementById('clay-opt-target')?.addEventListener('change', ev => {
  const val = Math.round(Number((ev.target as HTMLInputElement).value))
  if (Number.isFinite(val)) {
    spec.optimize.targetTriangles = Math.max(100, Math.min(100000, val))
  }
  syncControls()
})

document.getElementById('clay-opt-solve')?.addEventListener('click', () => {
  const input = document.getElementById('clay-opt-target') as HTMLInputElement | null
  const goal = Math.round(Number(input?.value ?? spec.optimize.targetTriangles))
  if (!Number.isFinite(goal) || goal < 100) {
    message('请输入 ≥ 100 的目标三角面数', true)
    return
  }
  const res = applyOptimizeLod({ targetTriangles: goal })
  if (res.level <= 0.005) {
    message(`当前模型（${fmt.format(res.triangles)} 面）已低于目标 ${fmt.format(goal)} 面，无需减面`)
  } else {
    message(`自动优化完成：${fmt.format(res.sourceTriangles)} → ${fmt.format(res.triangles)} 面（减面 ${res.reductionPct.toFixed(1)}%，强度 ${res.level.toFixed(2)}）`)
  }
})

document.getElementById('clay-opt-seams')?.addEventListener('change', ev => {
  const checked = (ev.target as HTMLInputElement).checked
  applyOptimizeLod({ preserveSeams: checked })
  message(checked ? '已开启 UV 接缝保护' : '已允许跨 UV 接缝折叠（可进一步压缩面数）')
})

// JSON Export & Import
byId('json').addEventListener('click', () => {
  const payload = JSON.stringify(parseClaySpec(spec), null, 2)
  const blob = new Blob([payload], { type: 'application/json;charset=utf-8' })
  const filename = `${currentSlug()}.json`
  saveBlob(blob, filename)
  message(`已导出 JSON：${filename}`)
})

const fileInput = byId<HTMLInputElement>('file')
byId('import').addEventListener('click', () => {
  fileInput.value = ''
  fileInput.click()
})

fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0]
  if (!file) return
  try {
    const text = await file.text()
    const parsedJson = JSON.parse(text) as unknown
    if (!parsedJson || typeof parsedJson !== 'object') {
      throw new Error('JSON 格式无效：根节点必须是对象')
    }
    pushUndoSnapshot(spec)
    // Support importing EITHER a full ClayAssetSpec OR a raw ClayBlueprintSpec ({ name, nodes: [...] })!
    const rawObj = parsedJson as Record<string, unknown>
    if (Array.isArray(rawObj.nodes) && !rawObj.archetype) {
      const bp = parseClayBlueprint(rawObj)
      if (!bp) throw new Error('无效的粘土蓝图 JSON')
      spec = parseClaySpec({ ...spec, mode: 'blueprint', blueprint: bp })
      setInspectorTab('blueprint')
    } else {
      spec = parseClaySpec(parsedJson)
      if (spec.mode === 'blueprint') setInspectorTab('blueprint')
    }
    activeTemplateId = null
    const meta = getClayPreset(spec.archetype)
    if (!matchesFilter(meta.category, activeFilter)) activeFilter = 'all'
    syncAllUi()
    rebuild(true)
    message(`已导入粘土资产：${spec.mode === 'blueprint' ? spec.blueprint?.name : meta.name}（种子 ${spec.seed}）`)
  } catch (err) {
    message(`导入 JSON 失败：${err instanceof Error ? err.message : String(err)}`, true)
  }
})

// PNG & Transparent PNG
byId('png').addEventListener('click', () => { void exportPng(false) })
byId('png-alpha').addEventListener('click', () => { void exportPng(true) })

// Standard GLB / glTF+TEX / FBX+TEX + LOD0~LOD3.zip + Blender Bridge Popover
bindGlbExportPopover({
  triggerButton: byId<HTMLButtonElement>('glb'),
  getRoot: () => built?.group,
  getGrowthExport: () => {
    if (!built) return undefined
    return {
      spec: defaultGrowthSpecForAsset(built.group),
      active: true,
    }
  },
  exportBlob: opts => {
    if (!built) return Promise.reject(new Error('当前没有可导出的粘土模型'))
    return withFinalMaterials(() => exportGlb(built!.group, opts))
  },
  exportLodGlb: async (lodLevel, opts) => {
    const preset = CLAY_LOD_PRESETS[lodLevel] ?? CLAY_LOD_PRESETS[0]
    const lodSpec = parseClaySpec({
      ...cloneClaySpec(spec),
      optimize: { ...spec.optimize, level: preset.level },
    })
    const lodAsset = buildClayAsset(lodSpec)
    try {
      return await exportGlb(lodAsset.group, { mode: 'separate', excludeDecorations: false, ...opts })
    } finally {
      lodAsset.dispose()
    }
  },
  getFilename: opts => `${currentSlug()}${opts.mode === 'separate' ? '-parts' : ''}${opts.exportGrowthAnimation ? '-growth' : ''}.glb`,
  getLightingPreset: () => clayLightingToStoreLighting(lightingPreset),
  saveBlob,
  message,
  emptyMessage: '当前画布为空，请先选择粘土预设',
  onBeforeExport: () => {
    if (pendingRebuildRaf) rebuild(false)
    if (viewMode !== 'final') setView('final')
  },
})

// ---------------------------------------------------------------------------
// Shared Preset Library Drawer (`scope: 'clay'`)
// ---------------------------------------------------------------------------
interface ClayLibrarySnapshot {
  spec: ClayAssetSpec
  lighting: ClayLightingPreset
}

function captureClayThumbnail(): string {
  if (!viewer) return ''
  try {
    viewer.renderNow()
    const src = viewer.renderer.domElement
    const sw = src.width || src.clientWidth
    const sh = src.height || src.clientHeight
    if (!sw || !sh) return ''
    const tw = 320
    const th = 220
    const canvas = document.createElement('canvas')
    canvas.width = tw
    canvas.height = th
    const g = canvas.getContext('2d')
    if (!g) return ''
    const scale = Math.max(tw / sw, th / sh)
    const cw = tw / scale
    const ch = th / scale
    const sx = (sw - cw) * 0.5
    const sy = (sh - ch) * 0.5
    g.fillStyle = CLAY_LIGHTING[lightingPreset].bg
    g.fillRect(0, 0, tw, th)
    g.drawImage(src, sx, sy, cw, ch, 0, 0, tw, th)
    return canvas.toDataURL('image/jpeg', 0.84)
  } catch {
    return ''
  }
}

const presetStore = createPresetStore()

const applyClaySavedPreset = (preset: SavedPreset<ClayPresetPayload>) => {
  const parsed = parseClaySpec(preset.payload)
  spec = parsed
  activeTemplateId = null
  setLighting(storeLightingToClayLighting(preset.lighting))
  const meta = getClayPreset(parsed.archetype)
  if (!matchesFilter(meta.category, activeFilter)) {
    activeFilter = 'all'
  }
  if (parsed.mode === 'blueprint') setInspectorTab('blueprint')
  syncAllUi()
  const activeBtn = document.querySelector<HTMLButtonElement>(`#clay-preset-grid [data-preset="${parsed.archetype}"]`)
  activeBtn?.scrollIntoView({ block: 'nearest' })
  rebuild(true)
}

const presetLibrary = mountPresetLibrary<ClayPresetPayload, ClayLibrarySnapshot>({
  scope: 'clay',
  store: presetStore,
  mineTabLabel: '★ 我的粘土',
  capture: () => {
    const meta = getClayPreset(spec.archetype)
    const defaultName = spec.mode === 'blueprint' && spec.blueprint ? spec.blueprint.name : meta.name
    return {
      defaultName,
      kind: 'clay',
      kindLabel: spec.mode === 'blueprint' ? '自由蓝图' : CATEGORY_LABELS[meta.category],
      triangles: built?.stats.triangles ?? 0,
      lighting: clayLightingToStoreLighting(lightingPreset),
      thumbnail: captureClayThumbnail(),
      payload: parseClaySpec(spec),
    }
  },
  snapshotState: () => ({
    spec: deepClone(parseClaySpec(spec)),
    lighting: lightingPreset,
  }),
  restoreState: snap => {
    spec = parseClaySpec(snap.spec)
    setLighting(snap.lighting)
    const meta = getClayPreset(spec.archetype)
    if (!matchesFilter(meta.category, activeFilter)) {
      activeFilter = 'all'
    }
    syncAllUi()
    rebuild(true)
  },
  preview: applyClaySavedPreset,
  apply: applyClaySavedPreset,
  message: (text, err) => message(text, err),
})

const syncClayPresetBadge = () => {
  byId('clay-preset-count').textContent = String(presetStore.list('clay').length)
}

presetStore.subscribe(syncClayPresetBadge)
void presetStore.ready().then(() => {
  syncClayPresetBadge()
  if (urlSavedPresetId) {
    const hit = presetStore.get<ClayPresetPayload>(urlSavedPresetId)
    if (hit && hit.scope === 'clay') {
      presetLibrary.setActiveId(hit.id)
      applyClaySavedPreset(hit)
    }
  }
})
syncClayPresetBadge()

byId('clay-save-preset').addEventListener('click', () => {
  presetLibrary.open(true, 'mine')
})
byId('clay-open-presets').addEventListener('click', () => {
  presetLibrary.toggle('mine')
})

// ---------------------------------------------------------------------------
// Automation & Full Agent MCP Bridge API (`window.__clayStudio`)
// ---------------------------------------------------------------------------
async function exportCurrentGlbBlob(opts: ExportGlbOptions = {}): Promise<Blob> {
  if (pendingRebuildRaf) rebuild(false)
  if (!built) throw new Error('No built clay asset available')
  return withFinalMaterials(() => exportGlb(built!.group, { mode: 'separate', excludeDecorations: false, ...opts }))
}

const builtInPresetList = ALL_PRESETS.map(p => ({
  id: p.id,
  name: p.name,
  enName: p.enName,
  category: p.category,
  benchmarkTag: p.benchmarkTag,
  description: p.description,
}))

const blueprintTemplateList = CLAY_BLUEPRINT_TEMPLATES.map(t => ({
  id: t.id,
  name: t.name,
  enName: t.enName,
  description: t.description,
  nodeCount: t.spec.blueprint?.nodes.length ?? 0,
}))

const clayStudioApi = {
  getSpec: () => ({
    ...parseClaySpec(spec),
    name: spec.mode === 'blueprint' && spec.blueprint ? spec.blueprint.name : getClayPreset(spec.archetype).name,
  }),
  getInspection: () => built?.inspection ?? null,
  getParamSchema: () => ({
    params: CLAY_PARAM_SCHEMA,
    primitiveTypes: CLAY_PRIMITIVE_TYPES,
    materialSlots: MATERIAL_SLOTS,
    blueprintTemplates: blueprintTemplateList,
  }),
  setPreset: (id: ClayArchetype, seed?: number) => {
    loadPreset(id, true)
    if (typeof seed === 'number' && Number.isInteger(seed)) {
      applyParam('seed', seed, true, false)
    }
    return { stats: clayStudioApi.stats(), inspection: clayStudioApi.getInspection() }
  },
  loadBlueprintTemplate: (templateId: string) => {
    const ok = loadBlueprintTemplate(templateId, true)
    if (!ok) throw new Error(`Unknown Clay blueprint template: ${templateId}`)
    return { stats: clayStudioApi.stats(), inspection: clayStudioApi.getInspection() }
  },
  setParam: (path: string, value: unknown) => {
    applyParam(path, value, true, true)
    return clayStudioApi.stats()
  },
  setParams: (params: Record<string, unknown>) => {
    applyParamsBatch(params, true)
    return { stats: clayStudioApi.stats(), inspection: clayStudioApi.getInspection() }
  },
  optimizeLod: (opts: {
    level?: number
    targetTriangles?: number
    preserveSeams?: boolean
    facetStyle?: number
  } = {}) => applyOptimizeLod(opts),
  editStructure: (ops: ClayStructureOp | readonly ClayStructureOp[]) => {
    applyStructureOps(ops, true, false)
    if (spec.mode === 'blueprint') setInspectorTab('blueprint')
    return {
      spec: clayStudioApi.getSpec(),
      stats: clayStudioApi.stats(),
      inspection: clayStudioApi.getInspection(),
    }
  },
  unpackToBlueprint: (name?: string) => {
    applyStructureOps({ op: 'unpackToBlueprint', name }, true, false)
    setInspectorTab('blueprint')
    return {
      spec: clayStudioApi.getSpec(),
      stats: clayStudioApi.stats(),
      inspection: clayStudioApi.getInspection(),
    }
  },
  setBlueprint: (blueprint: unknown) => {
    const parsed = parseClayBlueprint(blueprint)
    if (!parsed) throw new Error('Invalid ClayBlueprintSpec: expected { name, nodes: [...] }')
    applyStructureOps({ op: 'setBlueprint', blueprint: parsed }, true, true)
    setInspectorTab('blueprint')
    return {
      spec: clayStudioApi.getSpec(),
      stats: clayStudioApi.stats(),
      inspection: clayStudioApi.getInspection(),
    }
  },
  setEditMode: (mode: ClayEditMode) => {
    setEditMode(mode)
    return editor?.getMode() ?? mode
  },
  getEditMode: () => editor?.getMode() ?? 'off',
  selectEntity: (sel: ClayEditorSelection | null) => {
    selectedEntity = sel
    editor?.select(sel)
    renderEditDock()
    return selectedEntity
  },
  setInspectorTab: (tab: InspectorTab) => {
    setInspectorTab(tab)
    return activeInspTab
  },
  undo: () => performUndo(),
  redo: () => performRedo(),
  canUndo: () => undoStack.length > 0,
  canRedo: () => redoStack.length > 0,
  setView: (mode: ClayViewMode) => {
    setView(mode)
    return viewMode
  },
  setCamera: (
    presetOrX: ClayCameraPreset | number,
    y?: number,
    z?: number,
    tx?: number,
    ty?: number,
    tz?: number,
  ) => {
    if (typeof presetOrX === 'string') {
      setCamera(presetOrX)
      return cameraPreset
    }
    if (typeof y === 'number' && typeof z === 'number') {
      viewer?.setCameraCoords(presetOrX, y, z, tx, ty, tz)
    }
    return cameraPreset
  },
  setLighting: (preset: ClayLightingPreset | string) => {
    setLighting(preset)
    return lightingPreset
  },
  snapshotCanvas: (opts?: { transparent?: boolean }) => viewer?.snapshot({ transparent: Boolean(opts?.transparent) }) ?? '',
  snapshotTransparentCanvas: () => viewer?.snapshot({ transparent: true }) ?? '',
  exportGlbSize: async (opts?: ExportGlbOptions) => {
    const blob = await exportCurrentGlbBlob(opts)
    return blob.size
  },
  exportGlbBase64: async (opts?: ExportGlbOptions) => {
    const blob = await exportCurrentGlbBlob(opts)
    return blobToBase64(blob)
  },
  probeGrowth: (rawSpec?: unknown, sampleCount = 9) => {
    if (!built) throw new Error('No built clay asset available')
    const rig = createPlantGrowthRig(built.group)
    const gSpec = parseGrowthSpec(rawSpec ?? defaultGrowthSpecForAsset(built.group))
    return rig.probe(gSpec, sampleCount)
  },
  stats: () => ({
    parts: built?.stats.parts ?? 0,
    vertices: built?.stats.vertices ?? 0,
    triangles: built?.stats.triangles ?? 0,
    sourceTriangles: built?.stats.sourceTriangles ?? built?.stats.triangles ?? 0,
    reductionPct: built?.stats.reductionPct ?? 0,
    ms: built?.stats.ms ?? 0,
    drawCalls: viewer?.getDrawCalls() ?? built?.stats.parts ?? 0,
    buildCount,
  }),
  listPresets: () => builtInPresetList.map(p => ({ ...p })),
  listBlueprintTemplates: () => blueprintTemplateList.map(t => ({ ...t })),
  presets: {
    store: presetStore,
    open: (focus?: boolean, tab?: PresetLibraryTab) => presetLibrary.open(focus, tab),
    close: () => presetLibrary.close(),
    toggle: (tab?: PresetLibraryTab) => presetLibrary.toggle(tab),
    list: () => presetStore.list<ClayPresetPayload>('clay'),
    ready: () => presetStore.ready(),
    builtIn: builtInPresetList,
  },
}

;(window as unknown as Record<string, unknown>).__clayStudio = clayStudioApi

// Initial boot
setLighting(lightingPreset)
setInspectorTab(activeInspTab)
syncAllUi()
rebuild(true)
mountDesktopToolbarBadge('header.bar nav', msg => message(msg))

window.addEventListener('pagehide', () => {
  editor?.dispose()
  presetLibrary.dispose()
  built?.dispose()
  clayGreyMaterial.dispose()
  clayWireMaterial.dispose()
})
