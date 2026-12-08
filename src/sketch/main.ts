import '../style.css'
import '../studio/studio.css'
import '../studio/presets.css'
import './sketch.css'
import {
  ACESFilmicToneMapping, Box3, BufferGeometry, CatmullRomCurve3, Color, DirectionalLight, DoubleSide,
  GridHelper, Group, HemisphereLight, Line, LineBasicMaterial, LineDashedMaterial, MathUtils, Mesh,
  MeshBasicMaterial, MOUSE, PerspectiveCamera, PCFShadowMap, Plane, PlaneGeometry, Raycaster,
  RingGeometry, Scene, ShadowMaterial, SphereGeometry, SRGBColorSpace, TubeGeometry, Vector2, Vector3,
  WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { foliageWind } from '../broadleaf/leaf-material'
import { exportGlb } from '../export-glb'
import { activityLog, initStudioLogging } from '../studio/activity-log'
import { mountActivityLogDrawer } from '../studio/activity-log-ui'
import { mountDesktopToolbarBadge, tryDesktopSaveBlob } from '../studio/desktop-bridge'
import { bindGlbExportPopover } from '../studio/glb-export-ui'
import { SnapshotHistory } from '../studio/history'
import { createTextureRegistry } from '../studio/texture-slots'
import type { TreeAsset } from '../tree/assemble'
import { createPlantGrowthRig, defaultGrowthSpecForAsset, parseGrowthSpec } from '../tree/growth'
import type { BarkStyle } from '../tree/spec'
import { lightingPresets, type LightingPreset } from '../viewport'
import {
  buildSketchPlane, commitStrokeWithMagneticSnap, findScreenSpaceSnapTarget,
  type SnapTarget,
} from './snap'
import { buildStrokePreviewPoints, generateTreeFromSketch } from './sketch-to-tree'
import {
  defaultSketchSettings, parseSketchDocument, SKETCH_DEMOS, SKETCH_STYLE_IDS, SKETCH_STYLES,
  type SketchDocument, type SketchSettings, type SketchStroke, type SketchStyleId,
} from './types'

type SketchTool = 'draw' | 'select' | 'erase' | 'orbit'
type DisplayMode = 'both' | 'tree' | 'sketch' | 'skeleton'
type CamPreset = 'front' | 'angle' | 'side' | 'top'

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const fmt = new Intl.NumberFormat('zh-CN')
const cloneData = <T>(v: T): T => JSON.parse(JSON.stringify(v))

initStudioLogging({ page: 'sketch' })

let doc: SketchDocument = {
  version: 1,
  name: '我的 3D 画线树木',
  strokes: [],
  settings: defaultSketchSettings('sakura'),
}
let activeTool: SketchTool = 'draw'
let displayMode: DisplayMode = 'both'
let selectedStrokeId: string | undefined
let hoveredStrokeId: string | undefined
let windEnabled = true
let strokeCounter = 1
let generatedAsset: TreeAsset | undefined
let toastTimer = 0

byId('app').classList.add('s-studio')
byId('app').innerHTML = `
<header class="bar">
  <div class="brand">
    <span class="mark sk-mark" aria-hidden="true">✎</span>
    <div><h1>Sketch Studio</h1><span>3D 画线造树工作台 · 磁吸勾线一键生成树木</span></div>
  </div>
  <nav aria-label="项目操作">
    <a class="b-link" href="./broadleaf.html" title="返回程序化树木工作台">← 树木工作台</a>
    <a class="b-link" href="./ai.html" title="前往 AI 模式空白工程">✦ AI 模式</a>
    <a class="b-link" href="./rock.html" title="风格化石头工作台">◈ 石头工作台</a>
    <a class="b-link" href="./clay.html" title="粘土体块植物工作台">🍄 粘土植物</a>
    <a class="b-link" href="./scene.html" title="场景组装工作台">❖ 场景组装</a>
    <input id="sk-file" type="file" accept=".json,application/json" hidden>
    <button id="sk-import" title="导入 3D 画线草图 JSON 工程">导入草图</button>
    <button id="sk-save-json" title="保存当前 3D 画线草图与参数 JSON">保存草图</button>
    <button id="sk-png" title="截取当前 3D 视口画面 PNG">截图 PNG</button>
    <button id="sk-png-alpha" title="导出透明背景抠图 PNG（自动隐藏网格与画线）">透明底 PNG</button>
    <button id="glb" class="primary" title="导出 GLB / 拆分 glTF+贴图 / FBX+TEX">导出 GLB/FBX</button>
    <button id="activity-log-btn" class="al-open-btn" title="查看操作与导出诊断日志">📋 日志<span class="pl-badge" id="al-badge">0</span></button>
  </nav>
</header>

<section class="workspace">
  <section class="viewport panel" aria-label="3D 画线三维工作区">
    <header class="viewport-head">
      <h2 id="sk-title">3D 画线造树 · 樱花古树</h2>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <button type="button" id="sk-wind-toggle" aria-pressed="true" title="开关树冠微风动画" style="font-size:12px;padding:4px 9px;border-radius:8px">🍃 微风</button>
        <select id="sk-lighting" title="预览与 Blender 还原氛围光预设" style="font-size:12px;padding:4px 8px;border-radius:8px;border:1px solid rgba(40,56,44,.16);background:rgba(255,255,255,.78)">
          ${Object.entries(lightingPresets).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}
        </select>
        <div class="switcher" role="group" aria-label="显示模式">
          <button type="button" data-disp="both" aria-pressed="true">线稿+树</button>
          <button type="button" data-disp="tree" aria-pressed="false">仅看树</button>
          <button type="button" data-disp="sketch" aria-pressed="false">仅画线</button>
          <button type="button" data-disp="skeleton" aria-pressed="false">骨架</button>
        </div>
      </div>
    </header>

    <div class="sk-stage tool-draw" id="sk-stage">
      <div id="sk-canvas" style="width:100%;height:100%"></div>

      <div class="sk-float-tools" role="toolbar" aria-label="画线工具栏">
        <div class="sk-tool-group" role="group" aria-label="工具切换">
          <button type="button" data-tool="draw" aria-pressed="true" title="画笔 (快捷键 B)：左键在 3D 空间画主干与分枝，自动磁吸贴合枝干">✏️ 画笔</button>
          <button type="button" data-tool="select" aria-pressed="false" title="选枝 (快捷键 V)：点击选中单根枝干调整粗细或删除">✋ 选枝</button>
          <button type="button" data-tool="erase" aria-pressed="false" title="橡皮 (快捷键 E)：点击擦除不需要的枝干线条">🧹 橡皮</button>
          <button type="button" data-tool="orbit" aria-pressed="false" title="旋转视角 (快捷键 Q)：左键拖拽自由环绕查看 3D 结构">🔄 旋转</button>
        </div>
        <button type="button" class="sk-mini-btn" id="sk-undo" disabled title="撤销上一步画线 (Ctrl+Z)">↩ 撤销</button>
        <button type="button" class="sk-mini-btn" id="sk-redo" disabled title="重做 (Ctrl+Y)">↪ 重做</button>
        <button type="button" class="sk-mini-btn" id="sk-clear" title="清空所有画线与已生成树木">清空</button>
        <button type="button" class="sk-generate-btn" id="sk-generate" title="根据当前 3D 画线一键生成完整风格化树木 (快捷键 Enter)">✨ 生成树木</button>
      </div>

      <div class="sk-cam-dock" role="group" aria-label="视角切换">
        <button type="button" data-cam="front" aria-pressed="false">正面</button>
        <button type="button" data-cam="angle" aria-pressed="true">45°</button>
        <button type="button" data-cam="side" aria-pressed="false">侧面</button>
        <button type="button" data-cam="top" aria-pressed="false">俯视</button>
      </div>

      <div class="sk-snap-pill" id="sk-snap-pill">
        <span class="sk-snap-dot" aria-hidden="true"></span>
        <span id="sk-snap-text">磁吸就绪 · 请从地面原点起笔画主树干</span>
      </div>

      <div class="sk-hud-hint" id="sk-hud-hint">
        左键画线（自动磁吸主干）· 右键/中键旋转 3D 视角 · Shift+右键平移 · 滚轮缩放 · Enter 生成
      </div>

      <div class="sk-empty-guide" id="sk-empty-guide">
        <p><strong>第一步：</strong>直接从网格原点向上画一条 <strong>主树干</strong>，再在主干旁画出分枝（画笔会自动磁吸贴合主干），完成后点 <strong>「✨ 生成树木」</strong></p>
        <div class="sk-empty-demos">
          ${SKETCH_DEMOS.map(d => `<button type="button" data-demo="${d.id}">${d.icon} ${d.name}</button>`).join('')}
        </div>
      </div>
    </div>

    <footer class="stats">
      <div><span>画线条数</span><strong id="st-strokes">0</strong></div>
      <div><span>枝干总数</span><strong id="st-branches">0</strong></div>
      <div><span>叶片/花卡</span><strong id="st-leaves">0</strong></div>
      <div><span>三角面</span><strong id="st-tris">0</strong></div>
      <div><span>生成耗时</span><strong id="st-ms">—</strong></div>
    </footer>
  </section>

  <aside class="panel sk-panel" aria-label="画线造树控制面板">
    <section class="sk-sec">
      <div class="sk-sec-head">
        <h3>🧲 画笔磁吸与生成</h3>
        <span class="sk-sec-sub">防止枝干偏离主干</span>
      </div>
      <label class="sk-check">
        <input type="checkbox" id="opt-snap-enabled" checked>
        <span>开启画笔磁吸（悬停高亮锁定枝干）</span>
      </label>
      <div class="sk-field">
        <div class="sk-field-row"><span>磁吸感应半径</span><output id="out-snap-radius">52 px</output></div>
        <input type="range" id="opt-snap-radius" min="18" max="96" step="2" value="52">
      </div>
      <label class="sk-check" title="即使起笔离主干有一小段空隙，抬笔时也会平滑将根部吸附连接到最近枝干上，彻底避免悬浮脱离">
        <input type="checkbox" id="opt-auto-attach" checked>
        <span>防跑偏自动接枝（自动拉回最近枝干）</span>
      </label>
      <div class="sk-field">
        <div class="sk-field-row"><span>平滑接枝拉回距离</span><output id="out-attach-dist">2.0 m</output></div>
        <input type="range" id="opt-attach-dist" min="0.4" max="3.5" step="0.1" value="2.0">
      </div>
      <div class="sk-field" title="如果所有线条都从同一个视角画完，自动为分枝赋予适度前后 3D 纵深层次；若已手动旋转视角多面绘画则保持原 3D 角度">
        <div class="sk-field-row"><span>自动 3D 纵深微展</span><output id="out-depth-spread">32%</output></div>
        <input type="range" id="opt-depth-spread" min="0" max="1" step="0.02" value="0.32">
      </div>
      <label class="sk-check">
        <input type="checkbox" id="opt-auto-gen">
        <span>⚡ 画完每笔自动重新生成树木</span>
      </label>

      <div class="sk-selected-box" id="sk-selected-box" hidden>
        <div class="sk-selected-head">
          <span id="sk-selected-label">已选中分枝</span>
          <button type="button" class="sk-danger-btn" id="sk-delete-selected">删除此枝</button>
        </div>
        <div class="sk-field">
          <div class="sk-field-row"><span>单枝粗细倍率</span><output id="out-sel-thick">1.00×</output></div>
          <input type="range" id="opt-sel-thick" min="0.4" max="2.0" step="0.05" value="1.0">
        </div>
        <label class="sk-check">
          <input type="checkbox" id="opt-sel-bare">
          <span>光枝模式（此枝不长树叶）</span>
        </label>
      </div>

      <button type="button" class="sk-generate-btn sk-gen-cta-panel" id="sk-generate-panel">✨ 根据画线生成树木</button>
    </section>

    <section class="sk-sec">
      <div class="sk-sec-head">
        <h3>🎨 树种与美术风格</h3>
        <span class="sk-sec-sub">复用全套植物引擎</span>
      </div>
      <div class="sk-style-grid" id="sk-style-grid">
        ${SKETCH_STYLE_IDS.map(id => {
          const s = SKETCH_STYLES[id]
          return `<button type="button" class="sk-style-chip" data-style="${id}" aria-pressed="${id === doc.settings.styleId}"><span>${s.icon}</span><span>${s.label}</span></button>`
        }).join('')}
      </div>
    </section>

    <section class="sk-sec">
      <div class="sk-sec-head">
        <h3>🌿 枝干与冠层微调</h3>
        <span class="sk-sec-sub">生成后实时生效</span>
      </div>
      <div class="sk-field">
        <div class="sk-field-row"><span>主干与枝干粗细</span><output id="out-trunk-thick">1.00×</output></div>
        <input type="range" id="opt-trunk-thick" min="0.4" max="2.0" step="0.05" value="1.0">
      </div>
      <div class="sk-field">
        <div class="sk-field-row"><span>树皮质感风格</span></div>
        <select id="opt-bark-style">
          <option value="default">默认程序树皮</option>
          <option value="birch">白桦浅灰树皮</option>
          <option value="driftwood">古木宽纹树皮</option>
          <option value="moss">苍古苔藓树皮</option>
        </select>
      </div>
      <div class="sk-field" title="在用户所画主干和主枝的基础上，自动补全细枝小叉让树冠更丰满；拉到 0% 则严格仅保留手绘线条">
        <div class="sk-field-row"><span>子枝自动补全</span><output id="out-sub-branches">65%</output></div>
        <input type="range" id="opt-sub-branches" min="0" max="1" step="0.05" value="0.65">
      </div>
      <div class="sk-field">
        <div class="sk-field-row"><span>树叶密度</span><output id="out-leaf-density">1.00×</output></div>
        <input type="range" id="opt-leaf-density" min="0.25" max="2.0" step="0.05" value="1.0">
      </div>
      <div class="sk-field">
        <div class="sk-field-row"><span>叶片大小</span><output id="out-leaf-size">1.00×</output></div>
        <input type="range" id="opt-leaf-size" min="0.5" max="1.7" step="0.05" value="1.0">
      </div>
      <div class="sk-field">
        <div class="sk-field-row"><span>风格化色块感</span><output id="out-color-mass">72%</output></div>
        <input type="range" id="opt-color-mass" min="0" max="1" step="0.02" value="0.72">
      </div>
      <div class="sk-field">
        <div class="sk-field-row"><span>云片压扁度</span><output id="out-pad-flatten">22%</output></div>
        <input type="range" id="opt-pad-flatten" min="0" max="0.85" step="0.02" value="0.22">
      </div>
      <div class="sk-field">
        <div class="sk-field-row"><span>树干朝上青苔</span><output id="out-bark-moss">12%</output></div>
        <input type="range" id="opt-bark-moss" min="0" max="1" step="0.02" value="0.12">
      </div>
      <label class="sk-check">
        <input type="checkbox" id="opt-flowers" checked>
        <span>冠层花朵与飘落花瓣点缀</span>
      </label>
      <div class="sk-field">
        <div class="sk-field-row"><span>随机种子</span></div>
        <div class="sk-seed-row">
          <input type="number" id="opt-seed" value="2026" step="1">
          <button type="button" id="sk-reseed" title="随机更换细枝与树叶分布种子">🎲 随机</button>
        </div>
      </div>
    </section>

    <section class="sk-sec">
      <div class="sk-sec-head">
        <h3>📐 快速示范草图</h3>
        <span class="sk-sec-sub">一键载入体验</span>
      </div>
      <div class="sk-demo-row">
        ${SKETCH_DEMOS.map(d => `<button type="button" data-demo="${d.id}">${d.icon} ${d.name}</button>`).join('')}
      </div>
    </section>
  </aside>
</section>
<div class="sk-toast" id="sk-toast" hidden></div>
`

// ---- Toast & Status helper ----
const toastEl = byId('sk-toast')
function message(text: unknown, error = false) {
  const msg = text instanceof Error ? text.message : String(text || '')
  toastEl.textContent = msg
  toastEl.classList.toggle('is-error', Boolean(error))
  toastEl.hidden = !msg
  window.clearTimeout(toastTimer)
  if (msg) {
    toastTimer = window.setTimeout(() => { toastEl.hidden = true }, error ? 4800 : 3200)
  }
}

// ---- Texture Registry & Undo History ----
const textureRegistry = createTextureRegistry()
const history = new SnapshotHistory<{ strokes: SketchStroke[]; selectedStrokeId?: string }>({ maxDepth: 35 })

// ---- 3D Perspective Sketch Viewport ----
const stageEl = byId('sk-stage')
const canvasHost = byId('sk-canvas')
const renderer = new WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false })
renderer.outputColorSpace = SRGBColorSpace
renderer.toneMapping = ACESFilmicToneMapping
renderer.toneMappingExposure = lightingPresets[doc.settings.lighting].exposure
renderer.shadowMap.enabled = true
renderer.shadowMap.type = PCFShadowMap
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.55))
canvasHost.append(renderer.domElement)

const scene = new Scene()
scene.background = new Color(lightingPresets[doc.settings.lighting].bg)

const camera = new PerspectiveCamera(38, 1, 0.05, 160)
camera.position.set(4.2, 3.8, 8.8)

const controls = new OrbitControls(camera, renderer.domElement)
controls.target.set(0, 2.2, 0)
controls.enableDamping = true
controls.dampingFactor = 0.08
controls.minDistance = 2.0
controls.maxDistance = 32.0
controls.maxPolarAngle = Math.PI * 0.56
controls.update()

// Studio Lighting Rig (matches Vegetation Studio lightingPresets 1:1)
const keyLight = new DirectionalLight(lightingPresets.sakura.keyColor, lightingPresets.sakura.keyIntensity)
keyLight.position.set(5, 11, 6)
keyLight.castShadow = true
keyLight.shadow.mapSize.set(1024, 1024)
keyLight.shadow.bias = -0.00035
keyLight.shadow.normalBias = 0.035
keyLight.shadow.radius = 3.5
Object.assign(keyLight.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, far: 80 })
keyLight.shadow.camera.updateProjectionMatrix()

const fillLight = new DirectionalLight(lightingPresets.sakura.fillColor, lightingPresets.sakura.fillIntensity)
fillLight.position.set(-7, 3, -4)

const hemiLight = new HemisphereLight(
  lightingPresets.sakura.hemiSky,
  lightingPresets.sakura.hemiGround,
  lightingPresets.sakura.hemiIntensity,
)

const shadowFloorMat = new ShadowMaterial({
  color: lightingPresets.sakura.shadowColor,
  opacity: lightingPresets.sakura.shadowOpacity,
})
const shadowFloor = new Mesh(new PlaneGeometry(120, 120), shadowFloorMat)
shadowFloor.rotation.x = -Math.PI / 2
shadowFloor.position.y = -0.008
shadowFloor.receiveShadow = true
scene.add(keyLight, fillLight, hemiLight, shadowFloor)

// Clean Blender-inspired dual ground grid + subtle X/Z axes + origin crosshair reticle
const gridGroup = new Group()
gridGroup.name = 'SketchStudioGrid'
const minorGrid = new GridHelper(28, 56, 0xd4d0c8, 0xe1ddd5)
;(minorGrid.material as LineBasicMaterial).transparent = true
;(minorGrid.material as LineBasicMaterial).opacity = 0.55
minorGrid.position.y = 0.001
const majorGrid = new GridHelper(28, 14, 0xc4beb4, 0xc9c4ba)
;(majorGrid.material as LineBasicMaterial).transparent = true
;(majorGrid.material as LineBasicMaterial).opacity = 0.72
majorGrid.position.y = 0.002

const xAxisGeo = new BufferGeometry().setFromPoints([new Vector3(-14, 0.004, 0), new Vector3(14, 0.004, 0)])
const xAxisLine = new Line(xAxisGeo, new LineBasicMaterial({ color: 0xc26e6e, transparent: true, opacity: 0.65 }))
const zAxisGeo = new BufferGeometry().setFromPoints([new Vector3(0, 0.004, -14), new Vector3(0, 0.004, 14)])
const zAxisLine = new Line(zAxisGeo, new LineBasicMaterial({ color: 0x6ea671, transparent: true, opacity: 0.65 }))

// Subtle origin target circle right at (0, 0, 0) like the user's reference screenshot
const originRing = new Mesh(
  new RingGeometry(0.11, 0.145, 28),
  new MeshBasicMaterial({ color: 0xc45a5a, side: DoubleSide, transparent: true, opacity: 0.78 }),
)
originRing.rotation.x = -Math.PI / 2
originRing.position.y = 0.006
gridGroup.add(minorGrid, majorGrid, xAxisLine, zAxisLine, originRing)
scene.add(gridGroup)

// Scene sub-groups: user 3D sketch lines, live stroke + snap overlay, and generated 3D tree
const sketchGroup = new Group()
sketchGroup.name = 'SketchStrokesOverlay'
scene.add(sketchGroup)

const treeRootGroup = new Group()
treeRootGroup.name = 'GeneratedSketchTreeRoot'
scene.add(treeRootGroup)

// Live drawing preview & magnetic snap indicator meshes
const liveOverlayGroup = new Group()
liveOverlayGroup.name = 'SketchLiveOverlay'
scene.add(liveOverlayGroup)

const snapDotMat = new MeshBasicMaterial({ color: 0xf07d1a, depthTest: false })
const snapDot = new Mesh(new SphereGeometry(0.068, 16, 12), snapDotMat)
snapDot.renderOrder = 25
snapDot.visible = false

const snapHaloMat = new MeshBasicMaterial({ color: 0xf07d1a, side: DoubleSide, transparent: true, opacity: 0.55, depthTest: false })
const snapHalo = new Mesh(new RingGeometry(0.11, 0.165, 28), snapHaloMat)
snapHalo.renderOrder = 24
snapHalo.visible = false

const tetherGeo = new BufferGeometry().setFromPoints([new Vector3(), new Vector3()])
const tetherMat = new LineDashedMaterial({ color: 0xe67e22, dashSize: 0.09, gapSize: 0.06, transparent: true, opacity: 0.85, depthTest: false })
const tetherLine = new Line(tetherGeo, tetherMat)
tetherLine.renderOrder = 23
tetherLine.visible = false

const liveLineMat = new LineBasicMaterial({ color: 0x3b7ec4, linewidth: 2, depthTest: false })
let livePreviewMesh: Mesh | undefined
let livePreviewLine: Line | undefined

liveOverlayGroup.add(snapDot, snapHalo, tetherLine)

function applyLightingMood(mood: LightingPreset) {
  const lp = lightingPresets[mood] ?? lightingPresets.sakura
  doc.settings.lighting = mood
  scene.background = new Color(lp.bg)
  keyLight.color.set(lp.keyColor)
  keyLight.intensity = lp.keyIntensity
  const dir = new Vector3(lp.keyDir[0], lp.keyDir[1], lp.keyDir[2]).normalize().multiplyScalar(14)
  keyLight.position.copy(dir)
  fillLight.color.set(lp.fillColor)
  fillLight.intensity = lp.fillIntensity
  hemiLight.color.set(lp.hemiSky)
  hemiLight.groundColor.set(lp.hemiGround)
  hemiLight.intensity = lp.hemiIntensity
  shadowFloorMat.color.set(lp.shadowColor)
  shadowFloorMat.opacity = lp.shadowOpacity
  renderer.toneMappingExposure = lp.exposure
  const sel = byId<HTMLSelectElement>('sk-lighting')
  if (sel.value !== mood) sel.value = mood
}

function setCameraPreset(preset: CamPreset) {
  const box = new Box3()
  if (generatedAsset) box.setFromObject(generatedAsset.group)
  else if (doc.strokes.length > 0) {
    for (const s of doc.strokes) {
      for (const p of s.points) box.expandByPoint(new Vector3(p[0], p[1], p[2]))
    }
  }
  const center = box.isEmpty() ? new Vector3(0, 2.2, 0) : box.getCenter(new Vector3())
  const size = box.isEmpty() ? new Vector3(4, 4.5, 4) : box.getSize(new Vector3())
  const dist = Math.max(6.8, Math.max(size.x, size.y, size.z) * 1.9)

  if (preset === 'front') camera.position.set(center.x, center.y + size.y * 0.12, center.z + dist)
  else if (preset === 'side') camera.position.set(center.x + dist, center.y + size.y * 0.12, center.z)
  else if (preset === 'top') camera.position.set(center.x + dist * 0.18, center.y + dist * 1.05, center.z + dist * 0.35)
  else camera.position.set(center.x + dist * 0.48, center.y + size.y * 0.25, center.z + dist * 0.88)

  controls.target.copy(center)
  controls.update()
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-cam]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.cam === preset))
  }
}

function setTool(tool: SketchTool) {
  activeTool = tool
  stageEl.classList.remove('tool-draw', 'tool-select', 'tool-erase', 'tool-orbit')
  stageEl.classList.add(`tool-${tool}`)
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-tool]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.tool === tool))
  }
  if (tool === 'orbit') {
    controls.mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN }
  } else {
    // Left button draws/selects/erases; Right/Middle drags orbit smoothly (Shift+Right pans)
    controls.mouseButtons = { LEFT: null as unknown as MOUSE, MIDDLE: MOUSE.ROTATE, RIGHT: MOUSE.ROTATE }
  }
  if (tool !== 'draw') {
    snapDot.visible = false
    snapHalo.visible = false
    tetherLine.visible = false
  }
  hoveredStrokeId = undefined
  rebuildSketchVisuals()
}

function applyDisplayMode(mode: DisplayMode) {
  displayMode = mode
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-disp]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.disp === mode))
  }
  const showSketch = mode === 'both' || mode === 'sketch'
  const showTree = mode !== 'sketch'
  sketchGroup.visible = showSketch
  liveOverlayGroup.visible = showSketch || activeTool === 'draw'
  treeRootGroup.visible = showTree
  gridGroup.visible = mode !== 'tree'
  if (generatedAsset) {
    generatedAsset.display(mode === 'skeleton' ? 'skeleton' : 'final')
  }
  rebuildSketchVisuals()
}

function disposeGroupMeshes(grp: Group) {
  while (grp.children.length > 0) {
    const ch = grp.children[0]
    grp.remove(ch)
    if (ch instanceof Mesh || ch instanceof Line) {
      ch.geometry.dispose()
      if (Array.isArray(ch.material)) ch.material.forEach(m => m.dispose())
      else ch.material.dispose()
    }
  }
}

function rebuildSketchVisuals() {
  disposeGroupMeshes(sketchGroup)
  const hasTreeOverlay = Boolean(generatedAsset) && displayMode === 'both'
  const baseOpacity = hasTreeOverlay ? 0.56 : 0.96

  for (const s of doc.strokes) {
    const pts = buildStrokePreviewPoints(s)
    if (pts.length < 2) continue
    const isSel = s.id === selectedStrokeId
    const isHoverErase = activeTool === 'erase' && s.id === hoveredStrokeId
    const isHoverSel = activeTool === 'select' && s.id === hoveredStrokeId

    const color = isHoverErase
      ? 0xd9433a
      : isSel
        ? 0xe87a24
        : isHoverSel
          ? 0x22996a
          : (s.role === 'trunk' ? 0x3b79ba : 0x5290d1)

    const radius = (s.role === 'trunk' ? 0.032 : 0.022) * Math.sqrt(Math.max(0.4, s.thicknessScale))
    const curve = new CatmullRomCurve3(pts, false, 'centripetal', 0.5)
    const tubeGeo = new TubeGeometry(curve, Math.max(12, pts.length), radius, 7, false)
    const tubeMat = new MeshBasicMaterial({
      color,
      transparent: true,
      opacity: isSel || isHoverErase ? 0.98 : baseOpacity,
      depthTest: !hasTreeOverlay,
    })
    const tube = new Mesh(tubeGeo, tubeMat)
    tube.renderOrder = hasTreeOverlay ? 18 : 5
    tube.userData.strokeId = s.id
    sketchGroup.add(tube)

    // Crisp magnetic attachment joint bead at branch root
    if (s.role === 'branch') {
      const joint = new Mesh(
        new SphereGeometry(radius * 1.65, 10, 8),
        new MeshBasicMaterial({
          color: isSel ? 0xe87a24 : 0x2c6ca8,
          transparent: true,
          opacity: isSel ? 1.0 : Math.min(0.92, baseOpacity + 0.15),
          depthTest: !hasTreeOverlay,
        }),
      )
      joint.position.copy(pts[0])
      joint.renderOrder = hasTreeOverlay ? 19 : 6
      sketchGroup.add(joint)
    }
  }

  byId('sk-empty-guide').hidden = doc.strokes.length > 0
  byId('st-strokes').textContent = String(doc.strokes.length)
  syncSelectedBoxUi()
  syncUndoButtons()
}

function clearLivePreview() {
  if (livePreviewMesh) {
    liveOverlayGroup.remove(livePreviewMesh)
    livePreviewMesh.geometry.dispose()
    ;(livePreviewMesh.material as MeshBasicMaterial).dispose()
    livePreviewMesh = undefined
  }
  if (livePreviewLine) {
    liveOverlayGroup.remove(livePreviewLine)
    livePreviewLine.geometry.dispose()
    livePreviewLine = undefined
  }
}

function updateLivePreview(points: Vector3[]) {
  clearLivePreview()
  if (points.length < 2) return
  const lineGeo = new BufferGeometry().setFromPoints(points)
  livePreviewLine = new Line(lineGeo, liveLineMat)
  livePreviewLine.renderOrder = 22
  liveOverlayGroup.add(livePreviewLine)

  if (points.length >= 3) {
    const curve = new CatmullRomCurve3(points, false, 'centripetal', 0.5)
    const tubeGeo = new TubeGeometry(curve, Math.max(8, points.length * 2), 0.025, 6, false)
    const tubeMat = new MeshBasicMaterial({ color: 0x3b82cf, transparent: true, opacity: 0.78, depthTest: false })
    livePreviewMesh = new Mesh(tubeGeo, tubeMat)
    livePreviewMesh.renderOrder = 21
    liveOverlayGroup.add(livePreviewMesh)
  }
}

function syncUndoButtons() {
  byId<HTMLButtonElement>('sk-undo').disabled = !history.canUndo
  byId<HTMLButtonElement>('sk-redo').disabled = !history.canRedo
}

function pushUndoSnapshot() {
  history.push({ strokes: cloneData(doc.strokes), selectedStrokeId })
  syncUndoButtons()
}

function syncSelectedBoxUi() {
  const box = byId('sk-selected-box')
  const st = selectedStrokeId ? doc.strokes.find(s => s.id === selectedStrokeId) : undefined
  if (!st) {
    box.hidden = true
    return
  }
  box.hidden = false
  byId('sk-selected-label').textContent = st.role === 'trunk' ? '已选中：主树干' : `已选中：分枝 (${st.id})`
  const thickEl = byId<HTMLInputElement>('opt-sel-thick')
  thickEl.value = String(st.thicknessScale)
  byId('out-sel-thick').textContent = `${st.thicknessScale.toFixed(2)}×`
  byId<HTMLInputElement>('opt-sel-bare').checked = Boolean(st.bare)
}

function syncSettingsPanelFromDoc() {
  const s = doc.settings
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-style]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.style === s.styleId))
  }
  byId('sk-title').textContent = `3D 画线造树 · ${SKETCH_STYLES[s.styleId].label}`
  byId<HTMLInputElement>('opt-snap-enabled').checked = s.snapEnabled
  byId<HTMLInputElement>('opt-snap-radius').value = String(s.snapRadiusPx)
  byId('out-snap-radius').textContent = `${s.snapRadiusPx} px`
  byId<HTMLInputElement>('opt-auto-attach').checked = s.autoAttachGap
  byId<HTMLInputElement>('opt-attach-dist').value = String(s.maxAttachDistance)
  byId('out-attach-dist').textContent = `${s.maxAttachDistance.toFixed(1)} m`
  byId<HTMLInputElement>('opt-depth-spread').value = String(s.autoDepthSpread)
  byId('out-depth-spread').textContent = `${Math.round(s.autoDepthSpread * 100)}%`
  byId<HTMLInputElement>('opt-auto-gen').checked = s.autoGenerate
  byId<HTMLInputElement>('opt-trunk-thick').value = String(s.trunkThickness)
  byId('out-trunk-thick').textContent = `${s.trunkThickness.toFixed(2)}×`
  byId<HTMLSelectElement>('opt-bark-style').value = s.barkStyle
  byId<HTMLInputElement>('opt-sub-branches').value = String(s.autoSubBranches)
  byId('out-sub-branches').textContent = `${Math.round(s.autoSubBranches * 100)}%`
  byId<HTMLInputElement>('opt-leaf-density').value = String(s.foliageDensity)
  byId('out-leaf-density').textContent = `${s.foliageDensity.toFixed(2)}×`
  byId<HTMLInputElement>('opt-leaf-size').value = String(s.leafSize)
  byId('out-leaf-size').textContent = `${s.leafSize.toFixed(2)}×`
  byId<HTMLInputElement>('opt-color-mass').value = String(s.colorMass)
  byId('out-color-mass').textContent = `${Math.round(s.colorMass * 100)}%`
  byId<HTMLInputElement>('opt-pad-flatten').value = String(s.padFlatten)
  byId('out-pad-flatten').textContent = `${Math.round(s.padFlatten * 100)}%`
  byId<HTMLInputElement>('opt-bark-moss').value = String(s.barkMoss)
  byId('out-bark-moss').textContent = `${Math.round(s.barkMoss * 100)}%`
  byId<HTMLInputElement>('opt-flowers').checked = s.flowersEnabled
  byId<HTMLInputElement>('opt-seed').value = String(s.seed)
  applyLightingMood(s.lighting)
}

function disposeGeneratedTree() {
  if (!generatedAsset) return
  treeRootGroup.remove(generatedAsset.group)
  generatedAsset.dispose()
  generatedAsset = undefined
  byId('st-branches').textContent = '0'
  byId('st-leaves').textContent = '0'
  byId('st-tris').textContent = '0'
  byId('st-ms').textContent = '—'
}

function runGenerateTree(silent = false) {
  if (doc.strokes.length === 0) {
    if (!silent) message('请先在 3D 视口中画出至少一条主干线条，或点右侧载入示范草图', true)
    return undefined
  }
  const t0 = performance.now()
  try {
    disposeGeneratedTree()
    const res = generateTreeFromSketch(doc, textureRegistry.textures)
    generatedAsset = res.asset
    treeRootGroup.add(generatedAsset.group)
    generatedAsset.display(displayMode === 'skeleton' ? 'skeleton' : 'final')
    if (displayMode === 'sketch') applyDisplayMode('both')
    else rebuildSketchVisuals()

    const elapsed = Math.round(performance.now() - t0)
    byId('st-branches').textContent = fmt.format(res.asset.stats.branches)
    byId('st-leaves').textContent = fmt.format(res.asset.stats.leaves)
    byId('st-tris').textContent = fmt.format(res.asset.stats.triangles)
    byId('st-ms').textContent = `${elapsed} ms`

    activityLog.action(`3D 画线生成树木：${SKETCH_STYLES[doc.settings.styleId].label}`, {
      strokes: doc.strokes.length,
      branches: res.asset.stats.branches,
      leaves: res.asset.stats.leaves,
      triangles: res.asset.stats.triangles,
      ms: elapsed,
    }, 'scene')

    if (!silent) {
      message(`已根据 ${doc.strokes.length} 条 3D 画线生成「${SKETCH_STYLES[doc.settings.styleId].label}」（${fmt.format(res.asset.stats.triangles)} 面 · ${elapsed} ms）`)
    }
    return res
  } catch (err) {
    message(err, true)
    return undefined
  }
}

// ---- Pointer Drawing & Live Magnetic Snap Engine ----
let isDrawing = false
let activeDrawPlane: Plane | null = null
let activeInitialSnap: SnapTarget | null = null
let activeRawPoints: Vector3[] = []
const raycaster = new Raycaster()

function getPointerPx(ev: PointerEvent): { x: number; y: number; width: number; height: number } {
  const rect = renderer.domElement.getBoundingClientRect()
  return {
    x: ev.clientX - rect.left,
    y: ev.clientY - rect.top,
    width: Math.max(1, rect.width),
    height: Math.max(1, rect.height),
  }
}

function updateSnapHud(snap: SnapTarget | null, freeCursorPt?: Vector3) {
  const pill = byId('sk-snap-pill')
  const txt = byId('sk-snap-text')
  pill.classList.remove('is-snapped', 'is-origin')

  if (activeTool !== 'draw') {
    snapDot.visible = false
    snapHalo.visible = false
    tetherLine.visible = false
    txt.textContent = activeTool === 'erase'
      ? '橡皮模式 · 点击线条即可擦除'
      : activeTool === 'select'
        ? '选枝模式 · 点击线条调整粗细或光枝'
        : '旋转模式 · 左键拖拽环绕观察 3D 树木'
    return
  }

  if (!snap) {
    snapDot.visible = false
    snapHalo.visible = false
    tetherLine.visible = false
    txt.textContent = doc.strokes.length === 0
      ? '磁吸就绪 · 请从地面原点起笔画主树干'
      : '磁吸就绪 · 靠近主干/分枝自动吸附起笔'
    return
  }

  if (snap.kind === 'stroke') {
    const parent = doc.strokes.find(s => s.id === snap.parentId)
    const targetName = parent?.role === 'trunk' ? '主树干' : '分枝'
    pill.classList.add('is-snapped')
    txt.textContent = `🧲 已吸附${targetName}（按下左键精准长出分枝）`
    snapDotMat.color.setHex(0xf07d1a)
    snapHaloMat.color.setHex(0xf07d1a)
    snapDot.position.copy(snap.point)
    snapHalo.position.copy(snap.point)
    snapHalo.quaternion.copy(camera.quaternion)
    snapDot.visible = true
    snapHalo.visible = true
    if (freeCursorPt && freeCursorPt.distanceTo(snap.point) > 0.04) {
      tetherLine.geometry.setFromPoints([freeCursorPt, snap.point])
      tetherLine.computeLineDistances()
      tetherLine.visible = true
    } else {
      tetherLine.visible = false
    }
    return
  }

  if (snap.kind === 'origin') {
    pill.classList.add('is-origin')
    txt.textContent = '📍 已吸附地面原点 (0, 0, 0) · 向上画出主树干'
    snapDotMat.color.setHex(0x27ae60)
    snapHaloMat.color.setHex(0x27ae60)
    snapDot.position.copy(snap.point)
    snapHalo.position.copy(snap.point)
    snapHalo.quaternion.copy(camera.quaternion)
    snapDot.visible = true
    snapHalo.visible = true
    tetherLine.visible = false
    return
  }

  snapDot.visible = false
  snapHalo.visible = false
  tetherLine.visible = false
  txt.textContent = doc.strokes.length === 0
    ? '网格起笔 · 靠近中心红圈可自动吸附原点'
    : (doc.settings.autoAttachGap
      ? '✏️ 自由画线 · 抬笔时将自动吸附接回最近枝干'
      : '✏️ 自由画线（已关闭自动接枝）')
}

renderer.domElement.addEventListener('contextmenu', e => e.preventDefault())

renderer.domElement.addEventListener('pointermove', ev => {
  const ptr = getPointerPx(ev)
  if (isDrawing && activeDrawPlane) {
    const ndc = new Vector2((ptr.x / ptr.width) * 2 - 1, -(ptr.y / ptr.height) * 2 + 1)
    raycaster.setFromCamera(ndc, camera)
    const hit = new Vector3()
    if (raycaster.ray.intersectPlane(activeDrawPlane, hit)) {
      hit.y = Math.max(0, hit.y)
      const prev = activeRawPoints[activeRawPoints.length - 1]
      if (!prev || hit.distanceTo(prev) >= 0.055) {
        activeRawPoints.push(hit.clone())
        updateLivePreview(activeRawPoints)
      }
    }
    return
  }

  if (activeTool === 'draw') {
    const snap = findScreenSpaceSnapTarget(
      { x: ptr.x, y: ptr.y },
      { width: ptr.width, height: ptr.height },
      camera,
      doc.strokes,
      { snapEnabled: doc.settings.snapEnabled, snapRadiusPx: doc.settings.snapRadiusPx },
    )
    let freePt: Vector3 | undefined
    if (snap.kind === 'stroke') {
      const plane = buildSketchPlane(snap.point, camera, false)
      const ndc = new Vector2((ptr.x / ptr.width) * 2 - 1, -(ptr.y / ptr.height) * 2 + 1)
      raycaster.setFromCamera(ndc, camera)
      const h = new Vector3()
      if (raycaster.ray.intersectPlane(plane, h)) freePt = h
    }
    updateSnapHud(snap, freePt)
  } else if ((activeTool === 'erase' || activeTool === 'select') && doc.strokes.length > 0) {
    const hit = findScreenSpaceSnapTarget(
      { x: ptr.x, y: ptr.y },
      { width: ptr.width, height: ptr.height },
      camera,
      doc.strokes,
      { snapEnabled: true, snapRadiusPx: 26 },
    )
    const nextHover = hit.kind === 'stroke' ? hit.parentId : undefined
    if (nextHover !== hoveredStrokeId) {
      hoveredStrokeId = nextHover
      rebuildSketchVisuals()
    }
  }
})

renderer.domElement.addEventListener('pointerdown', ev => {
  if (ev.button !== 0 || ev.altKey || activeTool === 'orbit') return
  const ptr = getPointerPx(ev)

  if (activeTool === 'select' || activeTool === 'erase') {
    const hit = findScreenSpaceSnapTarget(
      { x: ptr.x, y: ptr.y },
      { width: ptr.width, height: ptr.height },
      camera,
      doc.strokes,
      { snapEnabled: true, snapRadiusPx: 26 },
    )
    if (hit.kind === 'stroke' && hit.parentId) {
      if (activeTool === 'select') {
        selectedStrokeId = hit.parentId
        rebuildSketchVisuals()
      } else {
        deleteStrokeById(hit.parentId)
      }
    } else if (activeTool === 'select') {
      selectedStrokeId = undefined
      rebuildSketchVisuals()
    }
    return
  }

  // Draw tool: lock 3D sketching plane through the snapped parent point (or ground origin)
  const snap = findScreenSpaceSnapTarget(
    { x: ptr.x, y: ptr.y },
    { width: ptr.width, height: ptr.height },
    camera,
    doc.strokes,
    { snapEnabled: doc.settings.snapEnabled, snapRadiusPx: doc.settings.snapRadiusPx },
  )
  const isTrunkDraw = doc.strokes.length === 0
  const anchor = snap.depthAnchor ?? snap.point
  activeDrawPlane = buildSketchPlane(anchor, camera, isTrunkDraw)
  activeInitialSnap = snap
  activeRawPoints = [snap.point.clone()]
  isDrawing = true
  try { renderer.domElement.setPointerCapture(ev.pointerId) } catch {}
  updateLivePreview(activeRawPoints)
})

function finishActiveStroke(pointerId?: number) {
  if (!isDrawing) return
  isDrawing = false
  if (pointerId !== undefined) {
    try { renderer.domElement.releasePointerCapture(pointerId) } catch {}
  }
  const planeNorm = activeDrawPlane ? activeDrawPlane.normal.clone() : new Vector3(0, 0, 1)
  const initialSnap = activeInitialSnap
  const rawPts = activeRawPoints
  activeDrawPlane = null
  activeInitialSnap = null
  activeRawPoints = []
  clearLivePreview()

  if (!initialSnap || rawPts.length < 2) return
  const isTrunk = doc.strokes.length === 0
  const nextId = isTrunk ? `trunk-${strokeCounter++}` : `branch-${strokeCounter++}`
  const committed = commitStrokeWithMagneticSnap(rawPts, initialSnap, doc.strokes, {
    id: nextId,
    snapEnabled: doc.settings.snapEnabled,
    autoAttachGap: doc.settings.autoAttachGap,
    maxAttachDistance: doc.settings.maxAttachDistance,
    drawPlaneNormal: planeNorm,
  })
  if (!committed) return

  pushUndoSnapshot()
  doc.strokes.push(committed.stroke)
  selectedStrokeId = committed.stroke.id
  rebuildSketchVisuals()

  if (committed.stroke.role === 'trunk') {
    message(committed.snapped
      ? '已从原点画出主树干 — 可继续吸附画分枝，或点击「✨ 生成树木」'
      : '已画出主树干 — 可在主干旁继续画分枝，或点击「✨ 生成树木」')
  } else if (committed.autoPulled) {
    message(`分枝已自动磁吸贴合至最近枝干（修正距离 ${committed.pullDistance.toFixed(2)} m · 共 ${doc.strokes.length} 条线）`)
  } else if (committed.snapped) {
    message(`已精准吸附生出分枝（共 ${doc.strokes.length} 条线）`)
  } else {
    message(`已添加分枝（共 ${doc.strokes.length} 条线）`)
  }

  if (doc.settings.autoGenerate) {
    runGenerateTree(true)
  }
}

renderer.domElement.addEventListener('pointerup', ev => finishActiveStroke(ev.pointerId))
renderer.domElement.addEventListener('pointercancel', ev => finishActiveStroke(ev.pointerId))

function deleteStrokeById(id: string) {
  const target = doc.strokes.find(s => s.id === id)
  if (!target) return
  pushUndoSnapshot()
  if (target.role === 'trunk') {
    // Deleting trunk clears the tree sketch cleanly (undoable with Ctrl+Z)
    doc.strokes = []
    selectedStrokeId = undefined
    disposeGeneratedTree()
    rebuildSketchVisuals()
    message('已删除主树干（可按 Ctrl+Z 撤销）')
    return
  }
  // Remove target + any child branches anchored solely onto it
  const toRemove = new Set<string>([id])
  let changed = true
  while (changed) {
    changed = false
    for (const s of doc.strokes) {
      if (!toRemove.has(s.id) && s.parentId && toRemove.has(s.parentId)) {
        toRemove.add(s.id)
        changed = true
      }
    }
  }
  doc.strokes = doc.strokes.filter(s => !toRemove.has(s.id))
  if (selectedStrokeId && toRemove.has(selectedStrokeId)) selectedStrokeId = undefined
  rebuildSketchVisuals()
  if (generatedAsset && doc.strokes.length > 0) runGenerateTree(true)
  message(`已删除 ${toRemove.size} 条分枝线条`)
}

function loadDemoSketch(demoId: string, autoBuild = true) {
  const demo = SKETCH_DEMOS.find(d => d.id === demoId)
  if (!demo) return
  pushUndoSnapshot()
  doc.name = demo.name
  doc.strokes = cloneData(demo.strokes)
  const styleDefaults = defaultSketchSettings(demo.styleId)
  doc.settings = {
    ...doc.settings,
    styleId: demo.styleId,
    lighting: styleDefaults.lighting,
    barkStyle: styleDefaults.barkStyle,
    colorMass: styleDefaults.colorMass,
    padFlatten: styleDefaults.padFlatten,
    flowersEnabled: styleDefaults.flowersEnabled,
    barkMoss: styleDefaults.barkMoss,
  }
  selectedStrokeId = undefined
  strokeCounter = doc.strokes.length + 1
  syncSettingsPanelFromDoc()
  rebuildSketchVisuals()
  setCameraPreset('angle')
  if (autoBuild) {
    runGenerateTree(false)
  } else {
    disposeGeneratedTree()
    message(`已载入「${demo.name}」，可继续加画分枝或点「✨ 生成树木」`)
  }
}

// ---- Bind Toolbar, Panel, Shortcuts & Export/Blender Bridge ----
for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-tool]')) {
  btn.onclick = () => setTool(btn.dataset.tool as SketchTool)
}
for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-disp]')) {
  btn.onclick = () => applyDisplayMode(btn.dataset.disp as DisplayMode)
}
for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-cam]')) {
  btn.onclick = () => setCameraPreset(btn.dataset.cam as CamPreset)
}
for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-demo]')) {
  btn.onclick = () => loadDemoSketch(btn.dataset.demo!, false)
}
for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-style]')) {
  btn.onclick = () => {
    const id = btn.dataset.style as SketchStyleId
    const m = SKETCH_STYLES[id]
    if (!m) return
    doc.settings.styleId = id
    doc.settings.lighting = m.lighting
    doc.settings.barkStyle = m.defaultBarkStyle
    doc.settings.colorMass = m.defaultColorMass
    doc.settings.padFlatten = m.defaultPadFlatten
    doc.settings.flowersEnabled = m.defaultFlowers
    doc.settings.barkMoss = m.defaultMoss
    syncSettingsPanelFromDoc()
    if (generatedAsset) runGenerateTree(true)
  }
}

byId('sk-generate').onclick = () => runGenerateTree(false)
byId('sk-generate-panel').onclick = () => runGenerateTree(false)

byId('sk-clear').onclick = () => {
  if (doc.strokes.length === 0 && !generatedAsset) return
  pushUndoSnapshot()
  doc.strokes = []
  selectedStrokeId = undefined
  disposeGeneratedTree()
  rebuildSketchVisuals()
  message('已清空画线与画布（可按 Ctrl+Z 撤销）')
}

function performUndo() {
  const prev = history.undo({ strokes: cloneData(doc.strokes), selectedStrokeId })
  if (!prev) return
  doc.strokes = cloneData(prev.strokes)
  selectedStrokeId = prev.selectedStrokeId
  rebuildSketchVisuals()
  if (doc.strokes.length === 0) disposeGeneratedTree()
  else if (generatedAsset || doc.settings.autoGenerate) runGenerateTree(true)
  message('已撤销上一步画线')
}

function performRedo() {
  const next = history.redo({ strokes: cloneData(doc.strokes), selectedStrokeId })
  if (!next) return
  doc.strokes = cloneData(next.strokes)
  selectedStrokeId = next.selectedStrokeId
  rebuildSketchVisuals()
  if (doc.strokes.length === 0) disposeGeneratedTree()
  else if (generatedAsset || doc.settings.autoGenerate) runGenerateTree(true)
  message('已重做画线')
}

byId('sk-undo').onclick = performUndo
byId('sk-redo').onclick = performRedo

byId<HTMLSelectElement>('sk-lighting').onchange = e => {
  applyLightingMood((e.target as HTMLSelectElement).value as LightingPreset)
}
byId('sk-wind-toggle').onclick = () => {
  windEnabled = !windEnabled
  byId('sk-wind-toggle').setAttribute('aria-pressed', String(windEnabled))
}

// Right-panel controls
byId<HTMLInputElement>('opt-snap-enabled').onchange = e => {
  doc.settings.snapEnabled = (e.target as HTMLInputElement).checked
  updateSnapHud(null)
}
byId<HTMLInputElement>('opt-snap-radius').oninput = e => {
  doc.settings.snapRadiusPx = Number((e.target as HTMLInputElement).value) || 52
  byId('out-snap-radius').textContent = `${doc.settings.snapRadiusPx} px`
}
byId<HTMLInputElement>('opt-auto-attach').onchange = e => {
  doc.settings.autoAttachGap = (e.target as HTMLInputElement).checked
}
byId<HTMLInputElement>('opt-attach-dist').oninput = e => {
  doc.settings.maxAttachDistance = Number((e.target as HTMLInputElement).value) || 2.0
  byId('out-attach-dist').textContent = `${doc.settings.maxAttachDistance.toFixed(1)} m`
}
byId<HTMLInputElement>('opt-depth-spread').oninput = e => {
  doc.settings.autoDepthSpread = Number((e.target as HTMLInputElement).value)
  byId('out-depth-spread').textContent = `${Math.round(doc.settings.autoDepthSpread * 100)}%`
  if (generatedAsset) runGenerateTree(true)
}
byId<HTMLInputElement>('opt-auto-gen').onchange = e => {
  doc.settings.autoGenerate = (e.target as HTMLInputElement).checked
  if (doc.settings.autoGenerate && doc.strokes.length > 0 && !generatedAsset) runGenerateTree(true)
}

byId<HTMLInputElement>('opt-sel-thick').oninput = e => {
  const st = selectedStrokeId ? doc.strokes.find(s => s.id === selectedStrokeId) : undefined
  if (!st) return
  st.thicknessScale = Number((e.target as HTMLInputElement).value) || 1
  byId('out-sel-thick').textContent = `${st.thicknessScale.toFixed(2)}×`
  rebuildSketchVisuals()
  if (generatedAsset) runGenerateTree(true)
}
byId<HTMLInputElement>('opt-sel-bare').onchange = e => {
  const st = selectedStrokeId ? doc.strokes.find(s => s.id === selectedStrokeId) : undefined
  if (!st) return
  st.bare = (e.target as HTMLInputElement).checked
  if (generatedAsset) runGenerateTree(true)
}
byId('sk-delete-selected').onclick = () => {
  if (selectedStrokeId) deleteStrokeById(selectedStrokeId)
}

const bindLiveSlider = (id: string, outId: string, format: (v: number) => string, apply: (v: number) => void) => {
  const el = byId<HTMLInputElement>(id)
  el.oninput = () => {
    const v = Number(el.value)
    byId(outId).textContent = format(v)
    apply(v)
    if (generatedAsset) runGenerateTree(true)
  }
}

bindLiveSlider('opt-trunk-thick', 'out-trunk-thick', v => `${v.toFixed(2)}×`, v => { doc.settings.trunkThickness = v })
bindLiveSlider('opt-sub-branches', 'out-sub-branches', v => `${Math.round(v * 100)}%`, v => { doc.settings.autoSubBranches = v })
bindLiveSlider('opt-leaf-density', 'out-leaf-density', v => `${v.toFixed(2)}×`, v => { doc.settings.foliageDensity = v })
bindLiveSlider('opt-leaf-size', 'out-leaf-size', v => `${v.toFixed(2)}×`, v => { doc.settings.leafSize = v })
bindLiveSlider('opt-color-mass', 'out-color-mass', v => `${Math.round(v * 100)}%`, v => { doc.settings.colorMass = v })
bindLiveSlider('opt-pad-flatten', 'out-pad-flatten', v => `${Math.round(v * 100)}%`, v => { doc.settings.padFlatten = v })
bindLiveSlider('opt-bark-moss', 'out-bark-moss', v => `${Math.round(v * 100)}%`, v => { doc.settings.barkMoss = v })

byId<HTMLSelectElement>('opt-bark-style').onchange = e => {
  doc.settings.barkStyle = (e.target as HTMLSelectElement).value as BarkStyle
  if (generatedAsset) runGenerateTree(true)
}
byId<HTMLInputElement>('opt-flowers').onchange = e => {
  doc.settings.flowersEnabled = (e.target as HTMLInputElement).checked
  if (generatedAsset) runGenerateTree(true)
}
byId<HTMLInputElement>('opt-seed').onchange = e => {
  doc.settings.seed = Math.round(Number((e.target as HTMLInputElement).value) || 1)
  if (generatedAsset) runGenerateTree(true)
}
byId('sk-reseed').onclick = () => {
  doc.settings.seed = Math.floor(1 + Math.random() * 99999)
  byId<HTMLInputElement>('opt-seed').value = String(doc.settings.seed)
  if (generatedAsset) runGenerateTree(true)
}

// Save / Import JSON & PNG Capture
const saveBlob = (blob: Blob, filename: string) => {
  void tryDesktopSaveBlob(blob, filename).then(res => {
    if (res.handled) return
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  })
}

const fileSlug = () => `sketch-${doc.settings.styleId}-${doc.settings.seed}`

byId('sk-save-json').onclick = () => {
  const json = JSON.stringify(doc, null, 2)
  saveBlob(new Blob([json], { type: 'application/json' }), `${fileSlug()}.sketch.json`)
  message(`已保存 3D 草图工程（${doc.strokes.length} 条线）`)
}

const fileInput = byId<HTMLInputElement>('sk-file')
byId('sk-import').onclick = () => fileInput.click()
fileInput.onchange = async () => {
  const file = fileInput.files?.[0]
  fileInput.value = ''
  if (!file) return
  try {
    const parsed = parseSketchDocument(JSON.parse(await file.text()))
    pushUndoSnapshot()
    doc = parsed
    selectedStrokeId = undefined
    strokeCounter = doc.strokes.length + 1
    syncSettingsPanelFromDoc()
    rebuildSketchVisuals()
    setCameraPreset('angle')
    if (doc.strokes.length > 0) runGenerateTree(false)
    else message('已导入空白草图工程')
  } catch (err) {
    message(err, true)
  }
}

function capturePng(transparent: boolean) {
  const prevBg = scene.background
  const prevGrid = gridGroup.visible
  const prevSketch = sketchGroup.visible
  const prevLive = liveOverlayGroup.visible
  const prevFloor = shadowFloor.visible
  try {
    if (transparent) {
      scene.background = null
      gridGroup.visible = false
      sketchGroup.visible = false
      liveOverlayGroup.visible = false
      shadowFloor.visible = false
    }
    renderer.setClearAlpha(transparent ? 0 : 1)
    renderer.render(scene, camera)
    return renderer.domElement.toDataURL('image/png')
  } finally {
    scene.background = prevBg
    gridGroup.visible = prevGrid
    sketchGroup.visible = prevSketch
    liveOverlayGroup.visible = prevLive
    shadowFloor.visible = prevFloor
    renderer.setClearAlpha(1)
  }
}

byId('sk-png').onclick = () => {
  const url = capturePng(false)
  fetch(url).then(r => r.blob()).then(b => saveBlob(b, `${fileSlug()}.png`))
  message('已保存 3D 画线工作台截图 PNG')
}
byId('sk-png-alpha').onclick = () => {
  if (!generatedAsset) {
    message('请先点击「✨ 生成树木」再导出透明底 PNG', true)
    return
  }
  const url = capturePng(true)
  fetch(url).then(r => r.blob()).then(b => saveBlob(b, `${fileSlug()}_transparent.png`))
  message('已导出透明底树木 PNG')
}

// Shared GLB / FBX / Blender One-Click Bridge Popover!
bindGlbExportPopover({
  triggerButton: byId<HTMLButtonElement>('glb'),
  getRoot: () => generatedAsset?.group,
  getGrowthExport: () => {
    if (!generatedAsset) return undefined
    return {
      spec: defaultGrowthSpecForAsset(generatedAsset.group),
      active: true,
    }
  },
  exportBlob: opts => exportGlb(generatedAsset!.group, opts),
  getFilename: opts => `${fileSlug()}${opts.mode === 'merged' ? '-merged' : ''}${opts.exportGrowthAnimation ? '-growth' : ''}.glb`,
  getLightingPreset: () => doc.settings.lighting,
  saveBlob,
  message,
  emptyMessage: '尚未生成 3D 树木，请先画线并点击「✨ 生成树木」',
})

mountActivityLogDrawer({
  triggerButton: byId<HTMLButtonElement>('activity-log-btn'),
  badgeElement: byId('al-badge'),
  message: (t, e) => message(t, e),
})
mountDesktopToolbarBadge('header.bar nav', msg => message(msg))

// Keyboard shortcuts
window.addEventListener('keydown', ev => {
  const target = ev.target as HTMLElement | null
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return
  const ctrl = ev.ctrlKey || ev.metaKey
  if (ctrl && ev.key.toLowerCase() === 'z' && !ev.shiftKey) {
    ev.preventDefault()
    performUndo()
    return
  }
  if (ctrl && (ev.key.toLowerCase() === 'y' || (ev.key.toLowerCase() === 'z' && ev.shiftKey))) {
    ev.preventDefault()
    performRedo()
    return
  }
  if (ev.key === 'Enter') {
    ev.preventDefault()
    runGenerateTree(false)
    return
  }
  if ((ev.key === 'Delete' || ev.key === 'Backspace') && selectedStrokeId) {
    ev.preventDefault()
    deleteStrokeById(selectedStrokeId)
    return
  }
  const k = ev.key.toLowerCase()
  if (k === 'b' || k === '1') setTool('draw')
  else if (k === 'v' || k === '2') setTool('select')
  else if (k === 'e' || k === '3') setTool('erase')
  else if (k === 'q' || k === '4') setTool('orbit')
})

// Resize & Animation Loop
const resize = () => {
  const w = Math.max(1, canvasHost.clientWidth)
  const h = Math.max(1, canvasHost.clientHeight)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  renderer.setSize(w, h, false)
}
new ResizeObserver(resize).observe(canvasHost)
resize()

let lastT = performance.now()
function animate(now: number) {
  requestAnimationFrame(animate)
  const dt = Math.min(0.05, (now - lastT) / 1000)
  lastT = now
  if (windEnabled && generatedAsset) {
    foliageWind.uWindTime.value += dt
    foliageWind.uWindStrength.value = 0.055
  } else {
    foliageWind.uWindStrength.value = 0
  }
  controls.update()
  renderer.render(scene, camera)
}
requestAnimationFrame(animate)

// Sync initial UI state
syncSettingsPanelFromDoc()
setTool('draw')
applyDisplayMode('both')
rebuildSketchVisuals()

// Expose clean controller for debugging / automation / MCP
;(window as unknown as { __sketchStudio?: unknown }).__sketchStudio = {
  getDocument: () => cloneData(doc),
  loadDemo: (id: string, autoBuild = true) => loadDemoSketch(id, autoBuild),
  generate: () => runGenerateTree(false),
  setTool,
  setDisplayMode: applyDisplayMode,
  setCamera: setCameraPreset,
  snapshotCanvas: () => capturePng(false),
  stats: () => generatedAsset?.stats ?? { branches: 0, twigs: 0, leaves: 0, flowers: 0, triangles: 0, ms: 0 },
  probeGrowth: (rawSpec?: unknown, sampleCount = 9) => {
    if (!generatedAsset) throw new Error('Sketch tree has not been generated yet')
    const rig = createPlantGrowthRig(generatedAsset.group, { skeleton: generatedAsset.skeleton })
    const gSpec = parseGrowthSpec(rawSpec ?? defaultGrowthSpecForAsset(generatedAsset.group))
    return rig.probe(gSpec, sampleCount)
  },
}
