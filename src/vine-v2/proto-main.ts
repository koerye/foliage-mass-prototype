import {
  ACESFilmicToneMapping,
  CanvasTexture,
  CircleGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PCFSoftShadowMap,
  PerspectiveCamera,
  Scene,
  ShadowMaterial,
  SRGBColorSpace,
  Texture,
  WebGLRenderer,
  type Object3D,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { exportFbxBundle, exportGlb } from '../export-glb'
import { buildHostMeshIndexFromObject, type HostMeshIndex } from '../tree/vine-host'
import { buildTimberFacadeHost, type BuiltWallHost } from '../tree/vine-wall'
import { createMondstadtFacadeBlueprint, type FacadeBlueprint } from './blueprint'
import { buildVineV2Prototype, type BuiltVineV2 } from './builder'
import { applyVineV2ViewMode } from './materials'
import { waitVineV2Textures } from './textures'
import type { VineV2Stats, VineV2Variant, VineV2ViewMode } from './types'

type ProtoVariant = VineV2Variant | 'side-by-side'
type ProtoViewMode = VineV2ViewMode | 'glb-reload'
type ProtoCameraPreset = 'front' | 'angle' | 'side' | 'closeup-crown' | 'closeup-curtain' | 'compare'
type ProtoLightingPreset = 'ghibli' | 'neutral' | 'side-key'

interface BenchmarkResult {
  coldHostMs: number
  hotRebuildMinMs: number
  hotRebuildMedianMs: number
  hotRebuildMaxMs: number
  meshCommitMs: number
}

interface VineProtoApi {
  ready(): Promise<void>
  setVariant(v: ProtoVariant): VineV2Stats
  setViewMode(m: ProtoViewMode): Promise<{ ok: boolean; glbBytes?: number }>
  setCamera(preset: ProtoCameraPreset): void
  setLighting(preset: ProtoLightingPreset): void
  benchmarkHotRebuild(runs?: number): BenchmarkResult
  exportGlbInfo(): Promise<{ bytes: number; fbxBytes: number; base64: string }>
  stats(): VineV2Stats
}

declare global {
  interface Window {
    __vineProto?: VineProtoApi
  }
}

const HOST_SEED = 5110
const VINE_SEED = 5110
const SIDE_OFFSET_X = 2.35

const VARIANT_LABELS: Record<ProtoVariant, string> = {
  'foliage-volume': 'B1 · 体积叶簇分布 (foliage-volume)',
  'proxy-shell': 'B2 · 雕塑底壳 + 破形叶 (proxy-shell)',
  'side-by-side': 'B1 | B2 并排对比 (side-by-side)',
}

const VIEW_LABELS: Record<ProtoViewMode, string> = {
  final: '成品 Final',
  skeleton: '裸藤骨架 Skeleton',
  clay: '灰模 Clay',
  normals: '法线 Normals',
  'glb-reload': 'GLB 重载核对',
}

const CAMERA_LABELS: Record<ProtoCameraPreset, string> = {
  front: '正面 Front',
  angle: '45° 3/4 视角',
  side: '78° 侧视厚度',
  'closeup-crown': '特写 · 山墙主冠',
  'closeup-curtain': '特写 · 垂帘与窗框',
  compare: '并排对比机位',
}

const LIGHTING_LABELS: Record<ProtoLightingPreset, string> = {
  ghibli: 'Ghibli 暖阳 45°',
  neutral: 'Neutral 清透顶前光',
  'side-key': 'Side-Key 强侧逆光',
}

const CAMERA_PRESETS: Record<ProtoCameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
  front: { pos: [0, 2.08, 7.25], target: [0, 2.02, 0.22] },
  angle: { pos: [4.85, 2.55, 5.55], target: [0.05, 2.0, 0.2] },
  side: { pos: [6.35, 2.35, 1.55], target: [0.05, 2.25, 0.28] },
  'closeup-crown': { pos: [0.55, 3.48, 2.55], target: [-0.12, 3.42, 0.34] },
  'closeup-curtain': { pos: [1.62, 2.25, 2.72], target: [0.86, 2.18, 0.34] },
  compare: { pos: [0, 2.22, 11.45], target: [0, 2.0, 0.22] },
}

const fmtInt = new Intl.NumberFormat('zh-CN')
const fmtMs = (v: number) => `${v.toFixed(1)} ms`
const fmtKb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`

function injectStyles(): void {
  const style = document.createElement('style')
  style.textContent = `
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body, #app {
      width: 100vw;
      height: 100vh;
      overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      color: #1f2e24;
      background: #e8f1fb;
    }
    .vp-shell {
      display: flex;
      width: 100vw;
      height: 100vh;
      overflow: hidden;
    }
    .vp-viewport {
      position: relative;
      flex: 1 1 auto;
      min-width: 0;
      height: 100vh;
      overflow: hidden;
      background: linear-gradient(180deg, #b8daf8 0%, #dcebfb 58%, #eef4fa 100%);
    }
    .vp-viewport canvas {
      display: block;
      width: 100%;
      height: 100%;
    }
    .vp-badge {
      position: absolute;
      top: 12px;
      left: 14px;
      z-index: 4;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      padding: 6px 11px;
      border-radius: 10px;
      background: rgba(255, 255, 255, 0.84);
      backdrop-filter: blur(8px);
      border: 1px solid rgba(40, 68, 52, 0.14);
      box-shadow: 0 4px 16px rgba(24, 48, 72, 0.08);
      font-size: 12px;
      font-weight: 600;
      color: #213729;
      pointer-events: none;
    }
    .vp-badge-sep { opacity: 0.35; }
    .vp-compare-tags {
      position: absolute;
      left: 0;
      right: 0;
      bottom: 16px;
      z-index: 4;
      display: flex;
      justify-content: space-around;
      pointer-events: none;
      padding: 0 10%;
    }
    .vp-compare-tags[hidden] { display: none; }
    .vp-compare-tag {
      padding: 5px 12px;
      border-radius: 999px;
      background: rgba(24, 42, 31, 0.78);
      color: #f4faee;
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.02em;
      box-shadow: 0 4px 14px rgba(10, 24, 16, 0.22);
    }
    .vp-hud {
      width: 304px;
      flex: 0 0 304px;
      height: 100vh;
      overflow-y: auto;
      background: rgba(249, 251, 247, 0.96);
      border-left: 1px solid rgba(36, 62, 46, 0.14);
      padding: 12px 13px 16px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .vp-head {
      display: flex;
      flex-direction: column;
      gap: 2px;
      padding-bottom: 8px;
      border-bottom: 1px solid rgba(36, 62, 46, 0.11);
    }
    .vp-head h1 {
      font-size: 14.5px;
      font-weight: 700;
      color: #1c3825;
      letter-spacing: -0.01em;
    }
    .vp-head span {
      font-size: 11px;
      color: #5b7262;
    }
    .vp-card {
      background: #ffffff;
      border: 1px solid rgba(36, 62, 46, 0.12);
      border-radius: 10px;
      padding: 9px 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .vp-card-title {
      font-size: 11.5px;
      font-weight: 700;
      color: #2f4d39;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .vp-btn-col {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .vp-btn-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 4px;
    }
    .vp-btn {
      appearance: none;
      border: 1px solid #cfd9cc;
      background: #f6f9f4;
      color: #253f2e;
      border-radius: 7px;
      padding: 5.5px 8px;
      font-size: 11.5px;
      font-weight: 600;
      text-align: left;
      cursor: pointer;
      transition: background 120ms ease, border-color 120ms ease, color 120ms ease;
    }
    .vp-btn:hover {
      background: #eaf3e7;
      border-color: #93b597;
    }
    .vp-btn[aria-pressed="true"] {
      background: #2b5a3c;
      border-color: #2b5a3c;
      color: #ffffff;
    }
    .vp-btn.is-center { text-align: center; }
    .vp-btn.is-primary {
      background: #2e6542;
      border-color: #2e6542;
      color: #ffffff;
      text-align: center;
    }
    .vp-btn.is-primary:hover { background: #245335; }
    .vp-btn:disabled { opacity: 0.55; cursor: wait; }
    .vp-stats {
      display: grid;
      grid-template-columns: 1fr auto;
      row-gap: 3px;
      column-gap: 8px;
      font-size: 11.5px;
    }
    .vp-stats dt { color: #5b6f60; }
    .vp-stats dd {
      font-variant-numeric: tabular-nums;
      font-weight: 700;
      color: #1f3526;
      text-align: right;
    }
    .vp-sub {
      font-size: 10.5px;
      color: #627868;
      line-height: 1.4;
    }
    .vp-status {
      font-size: 11px;
      color: #2c5b3e;
      background: #eef6ee;
      border: 1px solid #cbe0ce;
      border-radius: 7px;
      padding: 5px 8px;
      min-height: 26px;
      line-height: 1.35;
    }
    .vp-status.is-error {
      color: #8f2222;
      background: #fdf0f0;
      border-color: #e9b9b9;
    }
  `
  document.head.appendChild(style)
}

function makeSkyBackdropTexture(preset: ProtoLightingPreset): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 4
  canvas.height = 256
  const ctx = canvas.getContext('2d')!
  const grad = ctx.createLinearGradient(0, 0, 0, 256)
  if (preset === 'side-key') {
    grad.addColorStop(0, '#8fb8e6')
    grad.addColorStop(0.55, '#c8dff4')
    grad.addColorStop(1, '#ede8dc')
  } else if (preset === 'neutral') {
    grad.addColorStop(0, '#d9e6f3')
    grad.addColorStop(0.6, '#eaf1f8')
    grad.addColorStop(1, '#f4f6f9')
  } else {
    grad.addColorStop(0, '#9fcaf5')
    grad.addColorStop(0.52, '#d3e8fc')
    grad.addColorStop(1, '#f0f5fa')
  }
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 4, 256)
  const tex = new CanvasTexture(canvas)
  tex.colorSpace = SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

function disposeObjectTree(root: Object3D): void {
  root.traverse(obj => {
    if (!(obj instanceof Mesh)) return
    obj.geometry?.dispose()
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
    for (const m of mats) {
      if (!m) continue
      for (const val of Object.values(m)) {
        if (val && typeof val === 'object' && 'isTexture' in val && typeof (val as Texture).dispose === 'function') {
          ;(val as Texture).dispose()
        }
      }
      m.dispose()
    }
  })
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const chunkSize = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

function waitAnimationFrames(count: number): Promise<void> {
  return new Promise(resolve => {
    let left = Math.max(1, count)
    const tick = () => {
      left--
      if (left <= 0) resolve()
      else requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

// ============================================================================
// Mount UI Shell
// ============================================================================
injectStyles()
const app = document.getElementById('app')!
app.innerHTML = `
<div class="vp-shell">
  <section class="vp-viewport" id="vp-viewport" aria-label="Vine V2 3D Viewport">
    <div class="vp-badge" id="vp-badge">Vine V2 Prototype</div>
    <div class="vp-compare-tags" id="vp-compare-tags" hidden>
      <span class="vp-compare-tag">B1 · foliage-volume（体积叶簇分布）</span>
      <span class="vp-compare-tag">B2 · proxy-shell（雕塑底壳 + 破形叶）</span>
    </div>
  </section>
  <aside class="vp-hud" aria-label="Vine V2 Prototype Controls">
    <header class="vp-head">
      <h1>Vine V2 · Round 1 原型台</h1>
      <span>蒙德山墙固定锚点 · B1 vs B2 结构与导出实测</span>
    </header>

    <section class="vp-card">
      <div class="vp-card-title"><span>结构变体 Structure Variant</span></div>
      <div class="vp-btn-col" role="group" aria-label="结构变体">
        <button type="button" class="vp-btn" data-variant="foliage-volume" aria-pressed="true">${VARIANT_LABELS['foliage-volume']}</button>
        <button type="button" class="vp-btn" data-variant="proxy-shell" aria-pressed="false">${VARIANT_LABELS['proxy-shell']}</button>
        <button type="button" class="vp-btn" data-variant="side-by-side" aria-pressed="false">${VARIANT_LABELS['side-by-side']}</button>
      </div>
    </section>

    <section class="vp-card">
      <div class="vp-card-title"><span>诊断视图 View Mode</span></div>
      <div class="vp-btn-grid" role="group" aria-label="视图模式">
        <button type="button" class="vp-btn is-center" data-view="final" aria-pressed="true">成品 Final</button>
        <button type="button" class="vp-btn is-center" data-view="skeleton" aria-pressed="false">裸藤骨架</button>
        <button type="button" class="vp-btn is-center" data-view="clay" aria-pressed="false">灰模 Clay</button>
        <button type="button" class="vp-btn is-center" data-view="normals" aria-pressed="false">法线 Normals</button>
        <button type="button" class="vp-btn is-center" data-view="glb-reload" aria-pressed="false" style="grid-column:1 / -1">GLB 重载核对 (GLTFLoader 1:1)</button>
      </div>
    </section>

    <section class="vp-card">
      <div class="vp-card-title"><span>机位预设 Camera</span></div>
      <div class="vp-btn-grid" role="group" aria-label="机位预设">
        <button type="button" class="vp-btn is-center" data-camera="front" aria-pressed="true">正面 Front</button>
        <button type="button" class="vp-btn is-center" data-camera="angle" aria-pressed="false">45° 3/4</button>
        <button type="button" class="vp-btn is-center" data-camera="side" aria-pressed="false">78° 侧视</button>
        <button type="button" class="vp-btn is-center" data-camera="compare" aria-pressed="false">并排机位</button>
        <button type="button" class="vp-btn is-center" data-camera="closeup-crown" aria-pressed="false">特写 · 主冠</button>
        <button type="button" class="vp-btn is-center" data-camera="closeup-curtain" aria-pressed="false">特写 · 垂帘</button>
      </div>
    </section>

    <section class="vp-card">
      <div class="vp-card-title"><span>光照重打光测试 Lighting</span></div>
      <div class="vp-btn-col" role="group" aria-label="光照预设">
        <button type="button" class="vp-btn" data-lighting="ghibli" aria-pressed="true">${LIGHTING_LABELS.ghibli}</button>
        <button type="button" class="vp-btn" data-lighting="neutral" aria-pressed="false">${LIGHTING_LABELS.neutral}</button>
        <button type="button" class="vp-btn" data-lighting="side-key" aria-pressed="false">${LIGHTING_LABELS['side-key']}</button>
      </div>
    </section>

    <section class="vp-card">
      <div class="vp-card-title"><span>导出与性能基线 Export & Benchmark</span></div>
      <div class="vp-btn-grid">
        <button type="button" class="vp-btn is-primary" id="vp-export-glb">导出当前 GLB</button>
        <button type="button" class="vp-btn is-primary" id="vp-export-fbx">导出当前 FBX</button>
        <button type="button" class="vp-btn is-center" id="vp-bench" style="grid-column:1 / -1">重测热构建耗时 (7 runs)</button>
      </div>
      <div class="vp-status" id="vp-status">正在加载纹理与构建蒙德山墙原型…</div>
    </section>

    <section class="vp-card">
      <div class="vp-card-title"><span>实时几何与耗时遥测 Telemetry</span></div>
      <dl class="vp-stats" id="vp-stats">
        <dt>当前变体</dt><dd id="st-variant">—</dd>
        <dt>藤茎 Stem Tris</dt><dd id="st-stem">—</dd>
        <dt>底壳 Shell Tris</dt><dd id="st-shell">—</dd>
        <dt>垂帘 Curtain Tris</dt><dd id="st-curtain">—</dd>
        <dt>叶片 Leaf Tris</dt><dd id="st-leaf">—</dd>
        <dt>微芽 Bud Tris</dt><dd id="st-bud">—</dd>
        <dt>藤蔓总面数 Total Tris</dt><dd id="st-total">—</dd>
        <dt>顶点数 Vertices</dt><dd id="st-verts">—</dd>
        <dt>叶片卡 / 垂帘数</dt><dd id="st-cards">—</dd>
        <dt>Draw Calls</dt><dd id="st-calls">—</dd>
        <dt>冷宿主索引 coldHost</dt><dd id="st-cold">—</dd>
        <dt>热重建 hotRebuild</dt><dd id="st-hot">—</dd>
        <dt>网格提交 meshCommit</dt><dd id="st-commit">—</dd>
        <dt>GLB 重载体积</dt><dd id="st-glb">—</dd>
      </dl>
      <div class="vp-sub" id="vp-bench-note">拖动左键旋转 · 滚轮缩放 · 右键平移</div>
    </section>
  </aside>
</div>
`

const viewportEl = document.getElementById('vp-viewport')!
const badgeEl = document.getElementById('vp-badge')!
const compareTagsEl = document.getElementById('vp-compare-tags')!
const statusEl = document.getElementById('vp-status')!
const benchNoteEl = document.getElementById('vp-bench-note')!

function setStatus(text: string, isError = false): void {
  statusEl.textContent = text
  statusEl.classList.toggle('is-error', isError)
}

// ============================================================================
// Three.js Scene, Renderer, Lights & Ground
// ============================================================================
const scene = new Scene()
let skyBgTex = makeSkyBackdropTexture('ghibli')
scene.background = skyBgTex

const camera = new PerspectiveCamera(38, Math.max(1, viewportEl.clientWidth) / Math.max(1, viewportEl.clientHeight), 0.08, 120)

const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true })
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
renderer.setSize(viewportEl.clientWidth, viewportEl.clientHeight)
renderer.outputColorSpace = SRGBColorSpace
renderer.toneMapping = ACESFilmicToneMapping
renderer.toneMappingExposure = 1.06
renderer.shadowMap.enabled = true
renderer.shadowMap.type = PCFSoftShadowMap
viewportEl.appendChild(renderer.domElement)

const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
controls.dampingFactor = 0.08
controls.minDistance = 0.8
controls.maxDistance = 28
controls.maxPolarAngle = Math.PI * 0.52

// Lights
const hemiLight = new HemisphereLight('#b9dcff', '#7d7b6b', 1.05)
scene.add(hemiLight)

const keyLight = new DirectionalLight('#fff4dc', 2.65)
keyLight.position.set(-5.5, 8.2, 6.4)
keyLight.castShadow = true
keyLight.shadow.mapSize.set(2048, 2048)
keyLight.shadow.camera.near = 0.5
keyLight.shadow.camera.far = 26
keyLight.shadow.camera.left = -6.8
keyLight.shadow.camera.right = 6.8
keyLight.shadow.camera.top = 5.8
keyLight.shadow.camera.bottom = -3.8
keyLight.shadow.bias = -0.0008
keyLight.shadow.normalBias = 0.032
keyLight.shadow.radius = 2.0
scene.add(keyLight)

const fillLight = new DirectionalLight('#a8ceff', 0.55)
fillLight.position.set(5.5, 4.5, -3.5)
scene.add(fillLight)

// Grounded subtle plaza disc + crisp contact shadow catcher (kept outside `stageRoot` so GLB export stays pure)
const groundGroup = new Group()
groundGroup.name = 'ProtoGroundBackdrop'
const groundDiscGeo = new CircleGeometry(9.5, 64)
groundDiscGeo.rotateX(-Math.PI / 2)
const groundDiscMat = new MeshStandardMaterial({
  color: '#dce5d4',
  roughness: 0.96,
  metalness: 0.0,
})
const groundDisc = new Mesh(groundDiscGeo, groundDiscMat)
groundDisc.position.y = -0.004
groundDisc.receiveShadow = true
groundGroup.add(groundDisc)

const shadowFloorGeo = new CircleGeometry(9.4, 64)
shadowFloorGeo.rotateX(-Math.PI / 2)
const shadowFloorMat = new ShadowMaterial({ opacity: 0.16, color: '#243a4c' })
const shadowFloor = new Mesh(shadowFloorGeo, shadowFloorMat)
shadowFloor.position.y = -0.001
shadowFloor.receiveShadow = true
groundGroup.add(shadowFloor)
scene.add(groundGroup)

// Stage root (ONLY active facade(s) + vine(s) — used cleanly for GLB/FBX export)
const stageRoot = new Group()
stageRoot.name = 'VineV2ProtoStage'
scene.add(stageRoot)

const glbReloadRoot = new Group()
glbReloadRoot.name = 'VineV2GlbReloadStage'
glbReloadRoot.visible = false
scene.add(glbReloadRoot)

// ============================================================================
// Cold Host Index & Shared Blueprint
// ============================================================================
const tHost0 = performance.now()
const primaryFacade: BuiltWallHost = buildTimberFacadeHost({ seed: HOST_SEED })
const hostIndex: HostMeshIndex = buildHostMeshIndexFromObject(primaryFacade.group, new Matrix4(), { roleFilter: 'all' })
const coldHostMs = performance.now() - tHost0

const blueprint: FacadeBlueprint = createMondstadtFacadeBlueprint(primaryFacade.bounds, hostIndex, HOST_SEED)

// Secondary identical facade lazily instantiated for `side-by-side` mode
let secondaryFacade: BuiltWallHost | undefined

const leftBay = new Group()
leftBay.name = 'ProtoBayPrimary'
leftBay.add(primaryFacade.group)
stageRoot.add(leftBay)

const rightBay = new Group()
rightBay.name = 'ProtoBaySecondary'
rightBay.visible = false
stageRoot.add(rightBay)

// ============================================================================
// Prototype State & Core Operations
// ============================================================================
let currentVariant: ProtoVariant = 'foliage-volume'
let currentViewMode: ProtoViewMode = 'final'
let currentCameraPreset: ProtoCameraPreset = 'front'
let currentLightingPreset: ProtoLightingPreset = 'ghibli'

let builtPrimary: BuiltVineV2 | undefined
let builtSecondary: BuiltVineV2 | undefined
let lastMeshCommitMs = 0
let lastGlbBytes: number | undefined
let glbReloadSeq = 0

function renderNow(): number {
  const t0 = performance.now()
  renderer.render(scene, camera)
  return performance.now() - t0
}

function clearGlbReload(): void {
  while (glbReloadRoot.children.length > 0) {
    const child = glbReloadRoot.children[0]
    glbReloadRoot.remove(child)
    disposeObjectTree(child)
  }
  glbReloadRoot.visible = false
  stageRoot.visible = true
}

function computeCombinedStats(): VineV2Stats {
  const drawCalls = renderer.info.render.calls
  if (currentVariant === 'side-by-side' && builtPrimary && builtSecondary) {
    const a = builtPrimary.stats
    const b = builtSecondary.stats
    return {
      variant: 'foliage-volume',
      stemTris: a.stemTris + b.stemTris,
      shellTris: a.shellTris + b.shellTris,
      curtainTris: a.curtainTris + b.curtainTris,
      leafTris: a.leafTris + b.leafTris,
      budTris: a.budTris + b.budTris,
      totalTris: a.totalTris + b.totalTris,
      vertices: a.vertices + b.vertices,
      leafCards: a.leafCards + b.leafCards,
      curtains: a.curtains + b.curtains,
      drawCalls,
      timings: {
        coldHostMs,
        hotRebuildMs: a.timings.hotRebuildMs + b.timings.hotRebuildMs,
        meshCommitMs: lastMeshCommitMs,
        totalMs: coldHostMs + a.timings.hotRebuildMs + b.timings.hotRebuildMs + lastMeshCommitMs,
      },
    }
  }
  const active = builtPrimary
  if (!active) {
    return {
      variant: currentVariant === 'proxy-shell' ? 'proxy-shell' : 'foliage-volume',
      stemTris: 0,
      shellTris: 0,
      curtainTris: 0,
      leafTris: 0,
      budTris: 0,
      totalTris: 0,
      vertices: 0,
      leafCards: 0,
      curtains: 0,
      drawCalls,
      timings: { coldHostMs, hotRebuildMs: 0, meshCommitMs: lastMeshCommitMs, totalMs: coldHostMs },
    }
  }
  return {
    ...active.stats,
    drawCalls,
    timings: {
      ...active.stats.timings,
      coldHostMs,
      meshCommitMs: lastMeshCommitMs,
      totalMs: coldHostMs + active.stats.timings.hotRebuildMs + lastMeshCommitMs,
    },
  }
}

function updateHud(): void {
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-variant]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.variant === currentVariant))
  }
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-view]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.view === currentViewMode))
  }
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-camera]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.camera === currentCameraPreset))
  }
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-lighting]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.lighting === currentLightingPreset))
  }

  compareTagsEl.hidden = currentVariant !== 'side-by-side'
  badgeEl.innerHTML = [
    `<span>${VARIANT_LABELS[currentVariant]}</span>`,
    `<span class="vp-badge-sep">|</span>`,
    `<span>${VIEW_LABELS[currentViewMode]}</span>`,
    `<span class="vp-badge-sep">|</span>`,
    `<span>${LIGHTING_LABELS[currentLightingPreset]}</span>`,
  ].join('')

  const s = computeCombinedStats()
  const byId = (id: string) => document.getElementById(id)!
  if (currentVariant === 'side-by-side' && builtPrimary && builtSecondary) {
    const a = builtPrimary.stats
    const b = builtSecondary.stats
    byId('st-variant').textContent = 'B1 | B2 并排'
    byId('st-stem').textContent = `${fmtInt.format(a.stemTris)} / ${fmtInt.format(b.stemTris)}`
    byId('st-shell').textContent = `${fmtInt.format(a.shellTris)} / ${fmtInt.format(b.shellTris)}`
    byId('st-curtain').textContent = `${fmtInt.format(a.curtainTris)} / ${fmtInt.format(b.curtainTris)}`
    byId('st-leaf').textContent = `${fmtInt.format(a.leafTris)} / ${fmtInt.format(b.leafTris)}`
    byId('st-bud').textContent = `${fmtInt.format(a.budTris)} / ${fmtInt.format(b.budTris)}`
    byId('st-total').textContent = `${fmtInt.format(a.totalTris)} / ${fmtInt.format(b.totalTris)}`
    byId('st-verts').textContent = `${fmtInt.format(a.vertices)} / ${fmtInt.format(b.vertices)}`
    byId('st-cards').textContent = `${a.leafCards}/${b.leafCards} · ${a.curtains}`
  } else {
    byId('st-variant').textContent = s.variant
    byId('st-stem').textContent = fmtInt.format(s.stemTris)
    byId('st-shell').textContent = fmtInt.format(s.shellTris)
    byId('st-curtain').textContent = fmtInt.format(s.curtainTris)
    byId('st-leaf').textContent = fmtInt.format(s.leafTris)
    byId('st-bud').textContent = fmtInt.format(s.budTris)
    byId('st-total').textContent = fmtInt.format(s.totalTris)
    byId('st-verts').textContent = fmtInt.format(s.vertices)
    byId('st-cards').textContent = `${fmtInt.format(s.leafCards)} 卡 / ${s.curtains} 帘`
  }
  byId('st-calls').textContent = fmtInt.format(s.drawCalls)
  byId('st-cold').textContent = fmtMs(s.timings.coldHostMs)
  byId('st-hot').textContent = fmtMs(s.timings.hotRebuildMs)
  byId('st-commit').textContent = fmtMs(s.timings.meshCommitMs)
  byId('st-glb').textContent = lastGlbBytes !== undefined ? fmtKb(lastGlbBytes) : '—'
}

function mountVariant(variant: ProtoVariant, preserveCamera = true): VineV2Stats {
  currentVariant = variant
  clearGlbReload()
  if (currentViewMode === 'glb-reload') {
    currentViewMode = 'final'
  }

  if (builtPrimary) {
    leftBay.remove(builtPrimary.group)
    builtPrimary.dispose()
    builtPrimary = undefined
  }
  if (builtSecondary) {
    rightBay.remove(builtSecondary.group)
    builtSecondary.dispose()
    builtSecondary = undefined
  }

  if (variant === 'side-by-side') {
    if (!secondaryFacade) {
      secondaryFacade = buildTimberFacadeHost({ seed: HOST_SEED })
      rightBay.add(secondaryFacade.group)
    }
    leftBay.position.set(-SIDE_OFFSET_X, 0, 0)
    rightBay.position.set(+SIDE_OFFSET_X, 0, 0)
    rightBay.visible = true

    builtPrimary = buildVineV2Prototype({
      blueprint,
      hostIndex,
      variant: 'foliage-volume',
      seed: VINE_SEED,
      coldHostMs,
    })
    builtSecondary = buildVineV2Prototype({
      blueprint,
      hostIndex,
      variant: 'proxy-shell',
      seed: VINE_SEED,
      coldHostMs,
    })
    leftBay.add(builtPrimary.group)
    rightBay.add(builtSecondary.group)
    applyVineV2ViewMode(builtPrimary, currentViewMode)
    applyVineV2ViewMode(builtSecondary, currentViewMode)
    if (!preserveCamera) setCamera('compare')
  } else {
    leftBay.position.set(0, 0, 0)
    rightBay.visible = false
    builtPrimary = buildVineV2Prototype({
      blueprint,
      hostIndex,
      variant,
      seed: VINE_SEED,
      coldHostMs,
    })
    leftBay.add(builtPrimary.group)
    applyVineV2ViewMode(builtPrimary, currentViewMode)
  }

  stageRoot.updateMatrixWorld(true)
  lastMeshCommitMs = renderNow()
  const stats = computeCombinedStats()
  updateHud()
  setStatus(`已切换：${VARIANT_LABELS[variant]}（${fmtInt.format(stats.totalTris)} tris · 热构建 ${fmtMs(stats.timings.hotRebuildMs)}）`)
  return stats
}

async function setViewMode(mode: ProtoViewMode): Promise<{ ok: boolean; glbBytes?: number }> {
  const reqSeq = ++glbReloadSeq
  currentViewMode = mode

  if (mode !== 'glb-reload') {
    clearGlbReload()
    if (builtPrimary) applyVineV2ViewMode(builtPrimary, mode)
    if (builtSecondary) applyVineV2ViewMode(builtSecondary, mode)
    lastMeshCommitMs = renderNow()
    updateHud()
    setStatus(`视图模式：${VIEW_LABELS[mode]}`)
    return { ok: true }
  }

  // Real-time GLB export + GLTFLoader reload verification under identical lighting rig
  setStatus('正在导出 GLB 并通过 GLTFLoader 1:1 重载验证…')
  try {
    stageRoot.visible = true
    if (builtPrimary) applyVineV2ViewMode(builtPrimary, 'final')
    if (builtSecondary) applyVineV2ViewMode(builtSecondary, 'final')
    stageRoot.updateMatrixWorld(true)

    const blob = await exportGlb(stageRoot, { mode: 'separate', excludeDecorations: false })
    if (reqSeq !== glbReloadSeq) return { ok: false }

    const buf = await blob.arrayBuffer()
    const gltf = await new GLTFLoader().parseAsync(buf, '')
    if (reqSeq !== glbReloadSeq) {
      disposeObjectTree(gltf.scene)
      return { ok: false }
    }

    clearGlbReload()
    gltf.scene.traverse(obj => {
      if (!(obj instanceof Mesh)) return
      obj.castShadow = true
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
      const isAlphaCutout = mats.some(m => m instanceof MeshStandardMaterial && m.alphaTest > 0)
      obj.receiveShadow = !isAlphaCutout
    })
    glbReloadRoot.add(gltf.scene)
    stageRoot.visible = false
    glbReloadRoot.visible = true

    lastGlbBytes = blob.size
    lastMeshCommitMs = renderNow()
    updateHud()
    setStatus(`GLB 重载成功：${fmtKb(blob.size)}（GLTFLoader 1:1 材质/Alpha/COLOR_0 实机对比）`)
    return { ok: true, glbBytes: blob.size }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    clearGlbReload()
    currentViewMode = 'final'
    lastMeshCommitMs = renderNow()
    updateHud()
    setStatus(`GLB 重载失败：${msg}`, true)
    return { ok: false }
  }
}

function setCamera(preset: ProtoCameraPreset): void {
  const cfg = CAMERA_PRESETS[preset] ?? CAMERA_PRESETS.front
  currentCameraPreset = preset
  const prevDamping = controls.enableDamping
  controls.enableDamping = false
  camera.position.set(cfg.pos[0], cfg.pos[1], cfg.pos[2])
  controls.target.set(cfg.target[0], cfg.target[1], cfg.target[2])
  camera.updateProjectionMatrix()
  controls.update()
  controls.enableDamping = prevDamping
  renderNow()
  updateHud()
}

function setLighting(preset: ProtoLightingPreset): void {
  currentLightingPreset = preset
  const nextTex = makeSkyBackdropTexture(preset)
  scene.background = nextTex
  skyBgTex.dispose()
  skyBgTex = nextTex

  if (preset === 'neutral') {
    keyLight.color.set('#ffffff')
    keyLight.intensity = 2.45
    keyLight.position.set(1.2, 9.0, 7.5)
    hemiLight.color.set('#f0f5ff')
    hemiLight.groundColor.set('#8c8c84')
    hemiLight.intensity = 1.15
    fillLight.color.set('#edf4ff')
    fillLight.intensity = 0.45
    fillLight.position.set(-5.0, 3.8, 3.0)
    renderer.toneMappingExposure = 1.04
  } else if (preset === 'side-key') {
    keyLight.color.set('#ffdfab')
    keyLight.intensity = 3.15
    keyLight.position.set(8.5, 5.2, -2.8)
    hemiLight.color.set('#9ec4f2')
    hemiLight.groundColor.set('#555e68')
    hemiLight.intensity = 0.75
    fillLight.color.set('#8eb8eb')
    fillLight.intensity = 0.78
    fillLight.position.set(-5.2, 3.6, 5.8)
    renderer.toneMappingExposure = 1.08
  } else {
    // 'ghibli'
    keyLight.color.set('#fff4dc')
    keyLight.intensity = 2.65
    keyLight.position.set(-5.5, 8.2, 6.4)
    hemiLight.color.set('#b9dcff')
    hemiLight.groundColor.set('#7d7b6b')
    hemiLight.intensity = 1.05
    fillLight.color.set('#a8ceff')
    fillLight.intensity = 0.55
    fillLight.position.set(5.5, 4.5, -3.5)
    renderer.toneMappingExposure = 1.06
  }

  keyLight.shadow.needsUpdate = true
  renderNow()
  updateHud()
}

function benchmarkHotRebuild(runs = 7): BenchmarkResult {
  const n = Math.max(1, Math.min(50, Math.round(runs)))
  const targetVariant: VineV2Variant = currentVariant === 'proxy-shell' ? 'proxy-shell' : 'foliage-volume'
  const samples: number[] = []
  let lastBuilt: BuiltVineV2 | undefined

  for (let i = 0; i < n; i++) {
    const t0 = performance.now()
    const built = buildVineV2Prototype({
      blueprint,
      hostIndex,
      variant: targetVariant,
      seed: VINE_SEED,
      coldHostMs,
    })
    const elapsed = performance.now() - t0
    samples.push(Math.max(0.01, built.stats.timings.hotRebuildMs || elapsed))
    if (lastBuilt) lastBuilt.dispose()
    lastBuilt = built
  }

  // Commit final benchmarked build to active stage if in single-variant live mode
  if (lastBuilt) {
    if (currentVariant === targetVariant && currentViewMode !== 'glb-reload') {
      if (builtPrimary) {
        leftBay.remove(builtPrimary.group)
        builtPrimary.dispose()
      }
      builtPrimary = lastBuilt
      leftBay.add(builtPrimary.group)
      applyVineV2ViewMode(builtPrimary, currentViewMode)
      stageRoot.updateMatrixWorld(true)
      lastMeshCommitMs = renderNow()
    } else {
      lastBuilt.dispose()
      lastMeshCommitMs = renderNow()
    }
  }

  const sorted = [...samples].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const median = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) * 0.5
  const result: BenchmarkResult = {
    coldHostMs: Number(coldHostMs.toFixed(2)),
    hotRebuildMinMs: Number(sorted[0].toFixed(2)),
    hotRebuildMedianMs: Number(median.toFixed(2)),
    hotRebuildMaxMs: Number(sorted[sorted.length - 1].toFixed(2)),
    meshCommitMs: Number(lastMeshCommitMs.toFixed(2)),
  }

  updateHud()
  benchNoteEl.textContent = `热构建 (${n} 次 · ${targetVariant})：min ${fmtMs(result.hotRebuildMinMs)} / med ${fmtMs(result.hotRebuildMedianMs)} / max ${fmtMs(result.hotRebuildMaxMs)}`
  setStatus(`基准测速完成：热重建中位数 ${fmtMs(result.hotRebuildMedianMs)}（冷宿主 ${fmtMs(result.coldHostMs)}）`)
  return result
}

async function exportGlbInfo(): Promise<{ bytes: number; fbxBytes: number; base64: string }> {
  const prevView = currentViewMode
  const prevStageVisible = stageRoot.visible
  stageRoot.visible = true
  if (builtPrimary) applyVineV2ViewMode(builtPrimary, 'final')
  if (builtSecondary) applyVineV2ViewMode(builtSecondary, 'final')
  stageRoot.updateMatrixWorld(true)

  try {
    const slug = `vine-v2-${currentVariant}`
    const glbBlob = await exportGlb(stageRoot, { mode: 'separate', excludeDecorations: false })
    const fbxBundle = await exportFbxBundle(stageRoot, slug, { mode: 'separate', excludeDecorations: false })
    const fbxBytes = fbxBundle.files[0]?.data.byteLength ?? 0
    const base64 = await blobToBase64(glbBlob)
    lastGlbBytes = glbBlob.size
    return { bytes: glbBlob.size, fbxBytes, base64 }
  } finally {
    stageRoot.visible = prevStageVisible
    if (prevView !== 'glb-reload') {
      if (builtPrimary) applyVineV2ViewMode(builtPrimary, prevView)
      if (builtSecondary) applyVineV2ViewMode(builtSecondary, prevView)
    }
    renderNow()
    updateHud()
  }
}

// ============================================================================
// UI Event Bindings
// ============================================================================
for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-variant]')) {
  btn.onclick = () => {
    const v = btn.dataset.variant as ProtoVariant
    mountVariant(v, v !== 'side-by-side')
  }
}

for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-view]')) {
  btn.onclick = () => {
    const m = btn.dataset.view as ProtoViewMode
    void setViewMode(m)
  }
}

for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-camera]')) {
  btn.onclick = () => {
    setCamera(btn.dataset.camera as ProtoCameraPreset)
  }
}

for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-lighting]')) {
  btn.onclick = () => {
    setLighting(btn.dataset.lighting as ProtoLightingPreset)
  }
}

document.getElementById('vp-export-glb')!.onclick = async () => {
  const prevView = currentViewMode
  const prevStageVisible = stageRoot.visible
  setStatus('正在导出 GLB…')
  try {
    stageRoot.visible = true
    if (builtPrimary) applyVineV2ViewMode(builtPrimary, 'final')
    if (builtSecondary) applyVineV2ViewMode(builtSecondary, 'final')
    stageRoot.updateMatrixWorld(true)
    const blob = await exportGlb(stageRoot, { mode: 'separate', excludeDecorations: false })
    lastGlbBytes = blob.size
    triggerDownload(blob, `vine-v2-${currentVariant}.glb`)
    setStatus(`已导出 GLB：vine-v2-${currentVariant}.glb（${fmtKb(blob.size)}）`)
  } catch (err) {
    setStatus(`导出 GLB 失败：${err instanceof Error ? err.message : String(err)}`, true)
  } finally {
    stageRoot.visible = prevStageVisible
    if (prevView !== 'glb-reload') {
      if (builtPrimary) applyVineV2ViewMode(builtPrimary, prevView)
      if (builtSecondary) applyVineV2ViewMode(builtSecondary, prevView)
    }
    renderNow()
    updateHud()
  }
}

document.getElementById('vp-export-fbx')!.onclick = async () => {
  const prevView = currentViewMode
  const prevStageVisible = stageRoot.visible
  setStatus('正在导出 FBX + 贴图包…')
  try {
    stageRoot.visible = true
    if (builtPrimary) applyVineV2ViewMode(builtPrimary, 'final')
    if (builtSecondary) applyVineV2ViewMode(builtSecondary, 'final')
    stageRoot.updateMatrixWorld(true)
    const slug = `vine-v2-${currentVariant}`
    const bundle = await exportFbxBundle(stageRoot, slug, { mode: 'separate', excludeDecorations: false })
    const zipBlob = bundle.toZipBlob()
    triggerDownload(zipBlob, `${slug}-fbx.zip`)
    const fbxKb = fmtKb(bundle.files[0]?.data.byteLength ?? zipBlob.size)
    setStatus(`已导出 FBX + TEX：${slug}-fbx.zip（FBX ${fbxKb} · ${bundle.textureFiles.length} 张 PNG）`)
  } catch (err) {
    setStatus(`导出 FBX 失败：${err instanceof Error ? err.message : String(err)}`, true)
  } finally {
    stageRoot.visible = prevStageVisible
    if (prevView !== 'glb-reload') {
      if (builtPrimary) applyVineV2ViewMode(builtPrimary, prevView)
      if (builtSecondary) applyVineV2ViewMode(builtSecondary, prevView)
    }
    renderNow()
    updateHud()
  }
}

document.getElementById('vp-bench')!.onclick = () => {
  benchmarkHotRebuild(7)
}

// Responsive viewport resize
function syncResize(): void {
  const w = Math.max(1, viewportEl.clientWidth)
  const h = Math.max(1, viewportEl.clientHeight)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  renderer.setSize(w, h)
  renderNow()
}
if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(syncResize).observe(viewportEl)
}
window.addEventListener('resize', syncResize)

// Orbit animation loop
let rafId = 0
function animate(): void {
  rafId = requestAnimationFrame(animate)
  controls.update()
  renderer.render(scene, camera)
}
window.addEventListener('pagehide', () => {
  cancelAnimationFrame(rafId)
  clearGlbReload()
  builtPrimary?.dispose()
  builtSecondary?.dispose()
  primaryFacade.dispose()
  secondaryFacade?.dispose()
  groundDiscGeo.dispose()
  groundDiscMat.dispose()
  shadowFloorGeo.dispose()
  shadowFloorMat.dispose()
  skyBgTex.dispose()
  controls.dispose()
  renderer.dispose()
})

// ============================================================================
// Boot & Automation Hook (`window.__vineProto`)
// ============================================================================
const readyPromise: Promise<void> = (async () => {
  setLighting('ghibli')
  setCamera('front')
  await waitVineV2Textures()
  mountVariant('foliage-volume', true)
  setCamera('front')
  animate()
  await waitAnimationFrames(2)
  lastMeshCommitMs = renderNow()
  updateHud()
})()

window.__vineProto = {
  ready: () => readyPromise,
  setVariant: (v: ProtoVariant) => mountVariant(v, true),
  setViewMode,
  setCamera,
  setLighting,
  benchmarkHotRebuild,
  exportGlbInfo,
  stats: computeCombinedStats,
}
