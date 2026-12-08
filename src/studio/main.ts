import '../style.css'
import './studio.css'
import { Box3, Group, Matrix4, Mesh, Vector3, type Object3D, type Texture } from 'three'
import { lightingPresets, Viewer, type Camera, type LightingPreset } from '../viewport'
import {
  exportFbxBundle, exportGlb, exportSplitGltfBundle, exportStagePackZipBundle,
  type ExportGlbOptions, type GrowthExportBakedData,
} from '../export-glb'
import { buildTree, isOptimizeOnlyParam, isWoodOnlyParam, views, type BuildTreeOptions, type TreeAsset, type View } from '../tree/assemble'
import { barkClayView } from '../tree/bark-material'
import { CrownEnvelope, defaultHandles } from '../tree/envelope'
import {
  createPlantGrowthRig, defaultGrowthSpec, FARM_STAGES, growthPresetIds, listCropHarvestFruits,
  parseGrowthSpec, resolveFarmStageIndex, updateCropHarvestFruits,
  type GrowthAnimSpec, type GrowthPresetId, type PlantGrowthRig,
} from '../tree/growth'
import { buildSkeleton } from '../tree/skeleton'
import { lodPresets, optimizeAt, solveForTriangleBudget } from '../tree/optimize'
import { defaultOptimize, defaultVine, parseTreeSpec, presetIds, presets, presetSpec, type BranchEdit, type LeafNormalEditSpec, type PresetId, type TreeKind, type TreeSpec, type VinePathSpec } from '../tree/spec'
import { buildHostMeshIndexFromObject, buildVinePreviewHost, type HostMeshIndex, type VinePreviewHostResult } from '../tree/vine-host'
import { parseHostGlbArrayBuffer, type ImportedGlbHostResult } from '../tree/vine-host-import'
import { CrownEditor, type EditSubMode, type GizmoKind, type NormalTool } from './editor'
import { bindEditToolsUi, editToolsHtml } from './editor-ui'
import { bindGlbExportPopover } from './glb-export-ui'
import { mountGrowthTimeline, type GrowthTimelineController } from './growth-ui'
import { bindPanel, panelHtml, setPath } from './panel'
import { createDefaultOverrideStore } from './default-overrides'
import { mountPresetLibrary, type PresetLibraryTab, type ShowcaseOption } from './preset-library'
import { captureViewportThumbnail, createPresetStore, deepClone, type SavedPreset } from './preset-store'
import { classifyPresetId, ecologicalCategories, ecologicalMeta, inferSavedPresetEcoCategory, inferTreeEcoCategory, type EcologicalCategory } from '../ecology'
import { bindTextureSlots, createTextureRegistry, editableTextureSlots, type AllTextureSlot, type EditableTextureSlot } from './texture-slots'
import { captureCustomRegistryTextures, decodeSavedTextureMap, parseSavedTextureMap, type SavedTextureMap } from './texture-serialize'
import { activityLog, initStudioLogging } from './activity-log'
import { mountActivityLogDrawer } from './activity-log-ui'
import { blobToBase64, mountDesktopToolbarBadge, tryDesktopSaveBlob } from './desktop-bridge'
import { SnapshotHistory } from './history'
import { mountTextureEditor } from '../texgraph/editor-ui'
import {
  attachTextureGraphSource, mountTextureLibrary, resolveSlotEditorOptions, type AppliedTextureMeta,
} from '../texgraph/library-ui'
import { createTextureLibraryStore } from '../texgraph/store'
import { makePainterlyDriftwoodBarkTexture, makePainterlyMossBarkTexture } from '../texgraph/templates'
import { defaultCategoryForSlot } from '../texgraph/types'
import { makeBirchPreviewTexture } from '../assembly/birch-bark'
import { resolveAssemblyTreeSpec } from '../assembly/builder'
import type { BarkStyle, TreeForm } from '../tree/spec'
import {
  loadSceneEditSession, loadSceneEditSessionAsync, saveSceneEditProgressAsync,
  type SceneEditBridgeSession, type ScenePlantAppearance,
} from '../assembly/studio-bridge'

const sceneEditParam = new URL(location.href).searchParams.get('sceneEdit')
let activeSceneEdit: SceneEditBridgeSession | undefined = sceneEditParam ? loadSceneEditSession(sceneEditParam) : undefined
let sceneEditHydrated = false
let initialSceneEditSnapshot: {
  spec: TreeSpec
  appearance: ScenePlantAppearance
  lighting: LightingPreset
  customTextures?: SavedTextureMap
} | undefined
const sceneEditAppearance: ScenePlantAppearance = activeSceneEdit
  ? {
      barkStyle: activeSceneEdit.barkStyle,
      crownStyle: activeSceneEdit.crownStyle,
      treeForm: activeSceneEdit.treeForm,
      leafTexture: activeSceneEdit.leafTexture,
      category: activeSceneEdit.category,
      lighting: activeSceneEdit.lighting,
    }
  : {}
const previewBarkTemplates: Partial<Record<BarkStyle, Texture>> = {}
const escHtml = (s: string) => s
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const cameras: Record<Camera, string> = { front: '正面', angle: '45°', side: '侧面', top: '斜俯视' }
const viewLabel: Record<View, string> = { final: '成品', skeleton: '枝干骨架', crown: '树冠' }
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const fmt = new Intl.NumberFormat('zh-CN')
const lowIds: PresetId[] = ['shrub-round', 'shrub-spread', 'shrub-flower', 'conifer-shrub', 'grass-clump', 'grass-narrow', 'grass-dense', 'grass-tall', 'fern']
const presetGroups: [string, PresetId[]][] = [
  ['🌾 农场作物 · 5 套六阶段作物', presetIds.filter(id => presets[id].kind === 'crop')],
  ['风格化植物 · 16 套高精库', presetIds.filter(id => presets[id].kind === 'botanical')],
  ['阔叶树', presetIds.filter(id => presets[id].kind === 'broadleaf' && !lowIds.includes(id))],
  ['针叶树', presetIds.filter(id => presets[id].kind === 'conifer' && !lowIds.includes(id))],
  ['棕榈树', presetIds.filter(id => presets[id].kind === 'palm')],
  ['竹子', presetIds.filter(id => presets[id].kind === 'bamboo')],
  ['荷花水生', presetIds.filter(id => presets[id].kind === 'lotus')],
  ['水底植物 · 10 套高精库', presetIds.filter(id => presets[id].kind === 'underwater')],
  ['藤蔓植物 · 6 套高精库', presetIds.filter(id => presets[id].kind === 'vine')],
  ['低矮植物', lowIds],
  ['花丛模板', presetIds.filter(id => presets[id].kind === 'flowerbed')],
]

byId('app').classList.add('s-studio')
if (activeSceneEdit) byId('app').classList.add('has-scene-edit')
byId('app').innerHTML = `
<header class="bar">
  <div class="brand"><span class="mark" aria-hidden="true">♧</span><div><h1>Vegetation Studio</h1><span>程序化树木工作台 · v2</span></div></div>
  <nav aria-label="项目操作">
    <a class="b-link" href="./ai.html" title="空白工程 · 拖图自动生成并暴露全部参数能力">✦ AI 模式</a>
    <a class="b-link" href="./rock.html" title="风格化石头工作台 · 切面雕刻与赛璐璐">◈ 石头工作台</a>
    <a class="b-link" href="./clay.html" title="粘土体块植物工作台 · 哑光粘土松树、圆冠橡树与林地小品">🍄 粘土植物</a>
    <a class="b-link" href="./sketch.html" title="3D 画线造树工作台 · 3D 视口磁吸画线一键生成树木">✏️ 画线造树</a>
    <a class="b-link" href="./scene.html" title="场景组装工作台 · 自由摆放树木花草石头查看整体效果">❖ 场景组装</a>
    <a class="b-link" href="./legacy.html">旧版工作台</a>
    <button id="tex-editor" class="tg-open-btn" title="打开 Substance 风格树叶/树皮程序化贴图节点编辑器">◈ 贴图编辑</button>
    <button id="tex-lib" class="tl-open-btn" title="打开实时贴图库（支持悬停 3D 预览、保存与复用）">🎨 贴图库<span class="pl-badge" id="tex-lib-count">0</span></button>
    <button id="preset-save" class="pl-save-btn" title="带当前 3D 实时封面保存为预设">★ 保存预设</button>
    <button id="preset-lib" title="打开可视化预设库（支持悬停实时 3D 预览）">预设库<span class="pl-badge" id="preset-lib-count">0</span></button>
    <input id="file" type="file" accept=".json,application/json" hidden>
    <button id="import">导入 JSON</button><button id="json">保存 JSON</button>
    <button id="png">截图 PNG</button><button id="png-alpha" title="导出透明背景抠图 PNG（自动隐藏背景与阴影底板）">透明底 PNG</button><button id="glb" class="primary" title="导出 GLB / 拆分 glTF+贴图 / FBX+TEX">导出 GLB/FBX</button>
    <button id="activity-log-btn" class="al-open-btn" title="查看每一步用户操作与导出诊断日志（支持一键复制/导出排查问题）">📋 日志<span class="pl-badge" id="al-badge">0</span></button>
  </nav>
</header>
<div class="se-return-banner" id="scene-edit-banner" ${activeSceneEdit ? '' : 'hidden'}>
  <div class="se-return-info">
    <span class="se-return-badge">❖ 组装场景联调</span>
    <span class="se-return-text">正在编辑「${escHtml(activeSceneEdit?.sceneName ?? '组装场景')}」中的 <strong>${escHtml(activeSceneEdit?.itemName ?? '')}</strong></span>
  </div>
  <div class="se-appearance-picks" id="scene-edit-picks" ${activeSceneEdit ? '' : 'hidden'}>
    <label id="se-bark-wrap" hidden><span>树皮</span>
      <select id="se-bark-select">
        <option value="default">默认程序</option>
        <option value="birch">白桦浅灰</option>
        <option value="driftwood">古木宽纹</option>
        <option value="moss">苍古苔藓</option>
      </select>
    </label>
    <label id="se-form-wrap" hidden><span>形态</span>
      <select id="se-form-select">
        <option value="meadow-birch">白桦预设骨架</option>
        <option value="free">自由参数骨架</option>
      </select>
    </label>
  </div>
  <div class="se-return-acts">
    <button type="button" id="scene-edit-cancel" class="se-return-cancel">✕ 取消返回</button>
    <button type="button" id="scene-edit-apply" class="se-return-apply">✓ 完成并返回组装工作台</button>
  </div>
</div>
<section class="workspace">
  <section class="viewport panel" aria-label="三维工作区">
    <header class="viewport-head"><h2 id="tree-title">树</h2><div style="display:flex;gap:8px;align-items:center"><button type="button" id="growth-toggle" class="ga-toggle-btn" aria-pressed="false" title="开启植物生长动画时间轴（弹性游戏/VFX 建造风格，支持 GLB Morph Targets 动画导出）">🌱 生长动画</button><button type="button" id="wind-toggle" aria-pressed="true" title="开关微风轻拂动画" style="font-size:12px;padding:4px 9px;border-radius:8px">🍃 微风</button><select id="lighting" title="预览氛围光预设" style="font-size:12px;padding:4px 8px;border-radius:8px;border:1px solid rgba(40,56,44,.16);background:rgba(255,255,255,.78)">
      ${Object.entries(lightingPresets).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}
    </select><div class="switcher" role="group" aria-label="显示模式">
      ${views.map(v => `<button data-view="${v}" aria-pressed="${v === 'final'}">${viewLabel[v]}</button>`).join('')}
    </div></div></header>
    <div class="stage"><div id="canvas"></div>
      <div class="camera-tools switcher" role="group" aria-label="固定机位">
        ${Object.entries(cameras).map(([k, l]) => `<button data-camera="${k}" aria-pressed="${k === 'front'}">${l}</button>`).join('')}
      </div>
      ${editToolsHtml('✎ 节点编辑')}
      <div class="gesture">拖动旋转 · 滚轮缩放 · 右键平移</div>
      <div class="error" id="webgl" hidden>预览需要支持 WebGL 2 的浏览器。</div>
    </div>
    <div class="stats s-stats">
      ${Object.entries({ branches: '枝条', twigs: '细枝', leaves: '叶片卡', triangles: '三角面', ms: '生成 ms', calls: 'Draw Calls' }).map(([k, l]) =>
        `<div><span id="label-${k}">${l}</span><output id="stat-${k}">—</output></div>`).join('')}
    </div>
  </section>
  <form class="inspector panel s-inspector" id="form" aria-label="树木参数" onsubmit="return false">
    <header class="inspect-head"><h2>树木参数</h2><button id="reset" type="button">恢复预设</button></header>
    <div class="s-scroll" id="panel">
      <div class="eco-filter-bar" id="eco-filter-bar" role="group" aria-label="生态分类筛选">
        <button type="button" class="eco-pill" data-eco-filter="all" aria-pressed="true">全部 <span class="eco-pill-cnt">${presetIds.length}</span></button>
        ${ecologicalCategories.map(c => {
          const cnt = presetIds.filter(id => classifyPresetId(id) === c).length
          return `<button type="button" class="eco-pill" data-eco-filter="${c}" aria-pressed="false">${ecologicalMeta[c].icon} ${ecologicalMeta[c].label} <span class="eco-pill-cnt">${cnt}</span></button>`
        }).join('')}
      </div>
      <label class="s-field s-top"><span>树种预设</span><select id="preset">
        ${presetGroups.map(([label, ids]) => `<optgroup label="${label}">${ids.map(id => `<option value="${id}" data-eco="${classifyPresetId(id)}">${presets[id].name}</option>`).join('')}</optgroup>`).join('')}
      </select><i></i></label>
      <div class="eco-empty-hint" id="eco-empty-hint" hidden></div>
      <div class="dp-bar" id="default-preset-bar">
        <button type="button" id="save-default" class="dp-save-btn" title="将当前参数保存并替换当前内置默认预设（写入本地文件，刷新后永久生效）">★ 保存替换默认预设</button>
        <button type="button" id="reset-factory" class="dp-factory-btn" title="清除自定义覆盖，恢复出厂内置默认参数" hidden>恢复出厂</button>
      </div>
      <label class="s-field s-top"><span>随机种子</span><input id="seed" type="number" min="0" step="1"><button type="button" id="reseed" title="随机">🎲</button></label>
      ${panelHtml()}
    </div>
  </form>
</section>
<div id="toast" class="toast" role="status" hidden></div>`

function syncStudioTop() {
  const bar = document.querySelector<HTMLElement>('#app > header.bar')
  const banner = document.getElementById('scene-edit-banner')
  const barH = bar ? (bar.getBoundingClientRect().height || bar.offsetHeight) : 70
  const bannerH = banner && !banner.hidden ? (banner.getBoundingClientRect().height || banner.offsetHeight) : 0
  document.documentElement.style.setProperty('--studio-top', `${Math.max(0, Math.ceil(barH + bannerH))}px`)
}
{
  const bar = document.querySelector<HTMLElement>('#app > header.bar')
  const banner = document.getElementById('scene-edit-banner')
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(syncStudioTop)
    if (bar) ro.observe(bar)
    if (banner) ro.observe(banner)
  }
  window.addEventListener('resize', syncStudioTop)
  syncStudioTop()
  requestAnimationFrame(syncStudioTop)
}

// ---------------------------------------------------------------------------
interface TreeDefaultOverride {
  version: 2
  spec: TreeSpec
  lighting: LightingPreset
  wind: boolean
  textures?: SavedTextureMap
}

const validLightingKeys = new Set<string>(Object.keys(lightingPresets))
function defaultLightingForPreset(id: PresetId): LightingPreset {
  return id.startsWith('underwater-') ? 'underwater'
    : id === 'broadleaf-wishing' ? 'celestial'
      : id === 'broadleaf-sakura' ? 'sakura'
        : id.startsWith('conifer') ? 'forest'
          : id === 'broadleaf-maple' || id === 'broadleaf-willow' || id.startsWith('palm')
            || id === 'vine-architectural-ivy' || id === 'vine-gable-drape' || id === 'vine-wall-creeper' ? 'ghibli'
            : 'neutral'
}

function parseTreeDefaultOverride(raw: unknown, id: PresetId): TreeDefaultOverride {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  if ('spec' in rec && rec.spec && typeof rec.spec === 'object') {
    const parsedSpec = { ...parseTreeSpec(rec.spec), name: presets[id].name }
    const lightingMood: LightingPreset = typeof rec.lighting === 'string' && validLightingKeys.has(rec.lighting)
      ? rec.lighting as LightingPreset
      : defaultLightingForPreset(id)
    const wind = typeof rec.wind === 'boolean' ? rec.wind : true
    const texturesMap = parseSavedTextureMap(rec.textures)
    return {
      version: 2,
      spec: parsedSpec,
      lighting: lightingMood,
      wind,
      ...(texturesMap ? { textures: texturesMap } : {}),
    }
  }
  // Backward-compatible with v1 raw TreeSpec default overrides already on disk
  return {
    version: 2,
    spec: { ...parseTreeSpec(raw), name: presets[id].name },
    lighting: defaultLightingForPreset(id),
    wind: true,
  }
}

const treeDefaults = createDefaultOverrideStore<PresetId, TreeDefaultOverride>({
  scope: 'tree',
  validIds: presetIds,
  parse: parseTreeDefaultOverride,
  slimForLocal: entry => ({ version: 2, spec: entry.spec, lighting: entry.lighting, wind: entry.wind }),
})

let presetId: PresetId = (new URL(location.href).searchParams.get('preset') as PresetId) ?? 'broadleaf-round'
if (!presetIds.includes(presetId)) presetId = 'broadleaf-round'
let activeCustomId: string | undefined
let userDirty = Boolean(sceneEditParam || activeSceneEdit)
let lighting: LightingPreset = activeSceneEdit?.lighting ?? defaultLightingForPreset(presetId)
let windEnabled = true
let presetApplySeq = 0
let lastAppliedOverrideSnap = ''
let lastTextureApplyPromise: Promise<void> = Promise.resolve()
const bootOverride = (sceneEditParam || activeSceneEdit) ? undefined : treeDefaults.get(presetId)
let spec: TreeSpec = activeSceneEdit
  ? (() => {
      const parsed = resolveAssemblyTreeSpec(parseTreeSpec(activeSceneEdit.treeSpec), sceneEditAppearance)
      return parsed.handles?.length ? deepClone(parsed) : withDefaultHandles(deepClone(parsed))
    })()
  : bootOverride
    ? (bootOverride.spec.handles?.length ? deepClone(bootOverride.spec) : withDefaultHandles(deepClone(bootOverride.spec)))
    : withDefaultHandles(presetSpec(presetId))
if (bootOverride) {
  lighting = bootOverride.lighting
  windEnabled = bootOverride.wind
  lastAppliedOverrideSnap = JSON.stringify(bootOverride)
}
const kindLabels: Record<TreeKind, string> = {
  broadleaf: '阔叶树', conifer: '针叶树', palm: '棕榈树', bamboo: '竹子', lotus: '荷花', grass: '草丛', fern: '蕨类', flowerbed: '花丛模板', botanical: '风格化植物', underwater: '水底植物', vine: '攀爬藤蔓', crop: '农场作物',
}
let asset: TreeAsset | undefined
let view: View = 'final'
function defaultCameraForPlant(plant: TreeSpec): Camera {
  if (plant.kind === 'botanical' || plant.kind === 'underwater' || plant.kind === 'vine' || plant.kind === 'crop') return 'angle'
  if (plant.kind !== 'lotus') return 'front'
  return plant.lotus.withStems ? 'angle' : 'top'
}
let camera = defaultCameraForPlant(spec)
let lotusBounds: Box3 | undefined

function frameStudioViewport() {
  if (!viewer) return
  const dockOpen = Boolean(growthUi?.isOpen())
  if (dockOpen && !lotusBounds && frameHeight > 0) {
    // Lift the 3D plant cleanly into the upper 70% of the canvas so the bottom floating timeline dock never occludes soil or sprouts!
    viewer.shownHeight = frameHeight * 1.34
    viewer.frame(camera, new Vector3(0, frameHeight * 0.30, 0))
    return
  }
  if (frameHeight > 0) viewer.shownHeight = frameHeight
  viewer.frame(camera, undefined, lotusBounds)
}

function syncCameraButtons() {
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-camera]')) {
    button.setAttribute('aria-pressed', String(button.dataset.camera === camera))
  }
}
const registry = createTextureRegistry()
const textures = registry.textures

const studioStageRoot = new Group()
studioStageRoot.name = 'StudioStageRoot'

const vineHostKindLabels: Record<string, string> = {
  none: '无宿主（自由螺旋）',
  pillar: '雕花石柱',
  tree: '树木主干',
  rock: '风格化岩石',
  wall: '砌石墙体',
  'timber-facade': '欧式半木构山墙',
  'custom-glb': '自定义 GLB/glTF',
}

const vineHostState: {
  previewKey: string
  previewHost?: VinePreviewHostResult
  customFilename?: string
  customResult?: ImportedGlbHostResult
  customIndex?: HostMeshIndex
  includeHostInExport: boolean
  errorBanner?: string
} = {
  previewKey: '',
  includeHostInExport: false,
}

function disposeObjectResources(root: Object3D) {
  root.traverse(o => {
    if (!(o instanceof Mesh)) return
    o.geometry?.dispose()
    const mats = Array.isArray(o.material) ? o.material : [o.material]
    for (const m of mats) {
      if (!m) continue
      for (const v of Object.values(m)) {
        if (v && typeof v === 'object' && 'isTexture' in v && typeof (v as Texture).dispose === 'function') {
          ;(v as Texture).dispose()
        }
      }
      m.dispose()
    }
  })
}

function resolveStudioVineBuildOpts(s: TreeSpec): {
  buildOpts?: BuildTreeOptions
  displayHost?: Group
  statusText: string
  isError: boolean
} {
  if (s.kind !== 'vine') return { statusText: '', isError: false }
  const v = s.vine ?? defaultVine
  if (v.hostKind === 'custom-glb') {
    if (vineHostState.customResult && vineHostState.customIndex) {
      const warnSuffix = vineHostState.customResult.warnings.length > 0
        ? `（${vineHostState.customResult.warnings[0]}）`
        : ''
      return {
        buildOpts: {
          hostObject: vineHostState.customResult.group,
          hostIndex: vineHostState.customIndex,
        },
        displayHost: vineHostState.customResult.group,
        statusText: vineHostState.errorBanner
          ?? `已载入宿主「${vineHostState.customFilename}」· ${vineHostState.customResult.meshCount} 网格 · ${fmt.format(vineHostState.customResult.triangleCount)} 面${warnSuffix}`,
        isError: Boolean(vineHostState.errorBanner),
      }
    }
    return {
      statusText: vineHostState.errorBanner ?? '尚未导入自定义 GLB/glTF（当前按自由螺旋生成）',
      isError: Boolean(vineHostState.errorBanner),
    }
  }
  if (v.hostKind === 'none') {
    return {
      statusText: vineHostState.errorBanner ?? '当前宿主：无（自由攀爬螺旋）',
      isError: Boolean(vineHostState.errorBanner),
    }
  }
  const key = `${v.hostKind}:${v.hostSeed}`
  if (vineHostState.previewKey !== key || !vineHostState.previewHost) {
    if (vineHostState.previewHost) {
      studioStageRoot.remove(vineHostState.previewHost.group)
      vineHostState.previewHost.dispose()
    }
    vineHostState.previewHost = buildVinePreviewHost(v.hostKind, v.hostSeed)
    vineHostState.previewKey = key
  }
  const preview = vineHostState.previewHost
  return {
    buildOpts: preview ? { hostIndex: preview.index } : undefined,
    displayHost: preview?.group,
    statusText: vineHostState.errorBanner ?? `当前宿主：${vineHostKindLabels[v.hostKind] ?? v.hostKind}（种子 ${v.hostSeed}）`,
    isError: Boolean(vineHostState.errorBanner),
  }
}

function syncVineHostUi() {
  const statusEl = document.getElementById('vine-host-status')
  const exportHostCb = document.getElementById('vine-export-host') as HTMLInputElement | null
  if (exportHostCb) exportHostCb.checked = vineHostState.includeHostInExport
  if (!statusEl) return
  if (spec.kind !== 'vine') {
    statusEl.textContent = ''
    statusEl.classList.remove('is-error')
    return
  }
  const info = resolveStudioVineBuildOpts(spec)
  statusEl.textContent = info.statusText
  statusEl.classList.toggle('is-error', info.isError)
}

function buildStudioTree(treeSpec: TreeSpec) {
  const leafSource = sceneEditAppearance.leafTexture
  const vineInfo = resolveStudioVineBuildOpts(treeSpec)
  return buildTree(treeSpec, effectiveTextures(), {
    leafTextureOverride: Boolean((leafSource && leafSource !== 'auto') || registry.isCustom('leaf')),
    ...(vineInfo.buildOpts ?? {}),
  })
}

function effectiveTextures() {
  const leafSrc = sceneEditAppearance.leafTexture
  if (!leafSrc || leafSrc === 'auto' || registry.isCustom('leaf')) return textures
  return {
    get leaf() { return (textures[leafSrc as keyof typeof textures] as Texture | undefined) ?? textures.leaf },
    get needle() { return textures.needle },
    get drape() { return textures.drape },
    get palm() { return textures.palm },
    get bamboo() { return textures.bamboo },
    get lotusLeaf() { return textures.lotusLeaf },
    get lotusPetal() { return textures.lotusPetal },
    get grass() { return textures.grass },
    get grassTint() { return textures.grassTint },
    get fern() { return textures.fern },
    get flower() { return textures.flower },
    get blossom() { return textures.blossom },
    get stemLeaf() { return textures.stemLeaf },
    get painted() { return textures.painted },
    get feathery() { return textures.feathery },
    get sakura() { return textures.sakura },
    get cloud() { return textures.cloud },
    get oak() { return textures.oak },
    get oakAtlas() { return textures.oakAtlas },
    get maple() { return textures.maple },
    get willow() { return textures.willow },
    get bush() { return textures.bush },
    get wildrose() { return textures.wildrose },
    get bark() { return textures.bark },
  }
}
let toastTimer: ReturnType<typeof setTimeout>

function message(value: unknown, error = false, logIt = true) {
  const toast = byId('toast')
  clearTimeout(toastTimer)
  const text = value instanceof Error ? value.message : String(value)
  toast.textContent = text
  toast.classList.toggle('is-error', error)
  toast.hidden = false
  toastTimer = setTimeout(() => { toast.hidden = true }, 4000)
  if (logIt) {
    if (error) activityLog.error('system', `提示错误：${text}`, value instanceof Error ? value : undefined)
    else activityLog.info('system', `状态提示：${text}`)
  }
}

function axisOf(s: TreeSpec) { return buildSkeleton({ ...s, handles: [] }).envelope.axis }
function withDefaultHandles(s: TreeSpec): TreeSpec {
  return { ...s, handles: defaultHandles(new CrownEnvelope(s, axisOf(s))) }
}

let viewer: Viewer | undefined
try {
  viewer = new Viewer(
    byId('canvas'),
    (_, calls) => { byId('stat-calls').textContent = fmt.format(calls) },
    lost => { message(lost ? 'WebGL 渲染上下文已丢失，正在尝试恢复…' : 'WebGL 渲染上下文已恢复', lost) },
  )
} catch (error) {
  console.warn(error)
  byId('webgl').hidden = false
}
initStudioLogging({
  page: 'broadleaf',
  getWebGLContext: () => viewer?.renderer.getContext() ?? null,
})

const paramHistory = new SnapshotHistory<TreeSpec>({ maxDepth: 30, clone: deepClone })
let intentionalNavigation = false
window.addEventListener('beforeunload', ev => {
  if (userDirty && !intentionalNavigation) {
    ev.preventDefault()
    ev.returnValue = ''
  }
})

let cachedAxis = { key: '', axis: axisOf(spec) }
let editUi: ReturnType<typeof bindEditToolsUi> | undefined
const editor: CrownEditor | undefined = viewer ? new CrownEditor(viewer, {
  spec: () => spec,
  axis: () => {
    const key = JSON.stringify([spec.kind, spec.seed, spec.trunk, spec.crown.base, spec.palm.bend, spec.palm.sCurve, spec.branchEdits])
    if (key !== cachedAxis.key) cachedAxis = { key, axis: axisOf(spec) }
    return cachedAxis.axis
  },
  skeleton: () => asset?.skeleton,
  foliageObject: () => asset?.group,
  vineHostObject: () => spec.kind === 'vine' ? resolveStudioVineBuildOpts(spec).displayHost : undefined,
  vineHostIndex: () => spec.kind === 'vine' ? resolveStudioVineBuildOpts(spec).buildOpts?.hostIndex : undefined,
  resolvedVinePaths: () => asset?.group.userData.resolvedVinePaths as VinePathSpec[] | undefined,
  setVinePaths: (paths: VinePathSpec[], final: boolean) => {
    userDirty = true
    const baseVine = spec.vine ?? defaultVine
    spec = { ...spec, vine: { ...baseVine, paths } }
    if (final) {
      activityLog.action('编辑 3D 藤蔓路径控制点', { strands: paths.length }, 'scene')
    }
    scheduleBuild(final)
  },
  setHandles: (handles, final) => {
    userDirty = true
    spec = { ...spec, handles }
    if (final) activityLog.action(`调整树冠控制点（当前 ${handles.length} 个）`, { count: handles.length }, 'scene')
    scheduleBuild(final)
  },
  setBranchEdits: (branchEdits: BranchEdit[], final: boolean) => {
    userDirty = true
    const next = { ...spec }
    if (branchEdits.length) next.branchEdits = branchEdits
    else delete next.branchEdits
    spec = next
    if (final) activityLog.action(`编辑 3D 枝条节点（已修改 ${branchEdits.length} 条枝干）`, { count: branchEdits.length }, 'scene')
    scheduleBuild(final)
  },
  setLeafEdits: (leafEdits, final) => {
    userDirty = true
    const next = { ...spec }
    if (leafEdits && (leafEdits.clumps.length || leafEdits.brushes.length)) next.leafEdits = leafEdits
    else delete next.leafEdits
    spec = next
    if (final) {
      activityLog.action(
        `3D 树叶编辑（补叶簇 ${leafEdits?.clumps.length ?? 0} · 笔刷 ${leafEdits?.brushes.length ?? 0}）`,
        { clumps: leafEdits?.clumps.length ?? 0, brushes: leafEdits?.brushes.length ?? 0 },
        'scene',
      )
    }
    scheduleBuild(final)
  },
  setNormalEdit: (normalEdit: LeafNormalEditSpec, final: boolean) => {
    userDirty = true
    spec = { ...spec, normalEdit }
    panel.sync()
    if (final) activityLog.action(`笔刷调整叶片法线（模式：${normalEdit.mode}）`, { mode: normalEdit.mode, brushes: normalEdit.brushes?.length ?? 0 }, 'scene')
    scheduleBuild(final)
  },
  selected: handle => editUi?.showSelectedHandle(handle),
  selectedBranch: info => editUi?.showSelectedBranch(info),
  onStateChange: () => editUi?.sync(),
  canHandleShortcuts: (): boolean => !textureEditor?.isOpen() && !textureLibrary?.isOpen() && !presetLibrary?.isOpen() && !activityLogDrawer?.isOpen(),
}) : undefined

// ---- build scheduling: live while dragging, adaptive to generation cost ----
let lastBuildMs = 0, lastBuildAt = 0, pending = false, pendingFinal = false, frame = 0, frameHeight = 0, buildCount = 0
let lastWoodMs = 0, lastWoodAt = 0, woodPending = false, woodPendingFinal = false, woodFrame = 0, woodBuildCount = 0
function scheduleBuild(final = true) {
  woodPending = false
  woodPendingFinal = false
  cancelAnimationFrame(woodFrame)
  pending = true
  pendingFinal = pendingFinal || final
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(() => {
    const isFinal = pendingFinal
    const interval = isFinal ? 0 : Math.max(0, lastBuildMs * 2.5)
    if (performance.now() - lastBuildAt < interval) { scheduleBuild(isFinal); return }
    if (pending) {
      pendingFinal = false
      rebuild(false, isFinal)
    }
  })
}

function scheduleWoodBuild(final = true) {
  woodPending = true
  woodPendingFinal = woodPendingFinal || final
  cancelAnimationFrame(woodFrame)
  woodFrame = requestAnimationFrame(() => {
    const isFinal = woodPendingFinal
    const interval = isFinal ? 0 : Math.min(48, Math.max(0, lastWoodMs * 1.15))
    if (performance.now() - lastWoodAt < interval) { scheduleWoodBuild(isFinal); return }
    if (woodPending) {
      woodPending = false
      woodPendingFinal = false
      rebuildWoodOnly(isFinal)
    }
  })
}

let growthRig: PlantGrowthRig | undefined
let growthUi: GrowthTimelineController | undefined
let growthShadowCounter = 0
let resumeGrowthAfterExport: (() => void) | undefined

function ensureGrowthRig(): PlantGrowthRig | undefined {
  if (!asset) return undefined
  if (!growthRig || growthRig.root !== asset.group) {
    growthRig = createPlantGrowthRig(asset.group, { spec, skeleton: asset.skeleton })
  }
  return growthRig
}

function invalidateGrowthRig() {
  growthRig = undefined
  if (growthUi?.isOpen() && asset) {
    const rig = ensureGrowthRig()
    if (rig) {
      rig.apply(growthUi.getProgress(), growthUi.getSpec())
    }
  }
  growthUi?.syncHarvestFruits()
}

function rebuildWoodOnly(final = true) {
  woodPending = false
  woodPendingFinal = false
  if (!viewer || !asset) { rebuild(false, final); return }
  const started = performance.now()
  try {
    if (!asset.rebuildWoodOnly(spec, effectiveTextures())) {
      rebuild(false, final)
      return
    }
    woodBuildCount++
    const triEl = document.getElementById('stat-triangles')
    if (triEl) triEl.textContent = fmt.format(asset.stats.triangles)
    const msEl = document.getElementById('stat-ms')
    if (msEl) msEl.textContent = fmt.format(asset.stats.ms)
    updateOptStatus(asset.stats.triangles, true)
    invalidateGrowthRig()
    viewer.refreshShadows()
    if (final && presetLibrary?.isOpen() && !presetLibrary.isPreviewing()) {
      presetLibrary.refreshCapture(false)
    }
    if (final && !presetLibrary?.isPreviewing() && !hoverPreviewTex) {
      scheduleSceneEditLiveSync()
      activityLog.info('scene', `树干快速重建完成：${spec.name}（${fmt.format(asset.stats.triangles)} 面 · ${asset.stats.ms} ms）`, {
        presetId,
        kind: spec.kind,
        seed: spec.seed,
        triangles: asset.stats.triangles,
        ms: asset.stats.ms,
      })
    }
  } catch (error) {
    console.error(error)
    message(error, true)
  }
  lastWoodMs = performance.now() - started
  lastWoodAt = performance.now()
}

function remeshOptimizeOnly(final = true): boolean {
  if (!viewer || !asset) return false
  const started = performance.now()
  try {
    if (!asset.remeshForOptimize(spec)) return false
    asset.display(view)
    for (const [key, value] of Object.entries(asset.stats)) {
      const el = document.getElementById('stat-' + key)
      if (el) el.textContent = fmt.format(value)
    }
    if (spec.kind !== 'broadleaf') byId('stat-twigs').textContent = '—'
    updateOptStatus(asset.stats.triangles, !final)
    invalidateGrowthRig()
    viewer.refreshShadows()
    if (final && presetLibrary?.isOpen() && !presetLibrary.isPreviewing()) {
      presetLibrary.refreshCapture(false)
    }
    if (final && !presetLibrary?.isPreviewing() && !hoverPreviewTex) {
      scheduleSceneEditLiveSync()
      activityLog.info('scene', `LOD 快速重网格完成：${spec.name}（${fmt.format(asset.stats.triangles)} 面 · ${asset.stats.ms} ms）`, {
        presetId,
        kind: spec.kind,
        seed: spec.seed,
        optimizeLevel: spec.optimize.level,
        triangles: asset.stats.triangles,
        ms: asset.stats.ms,
      })
    }
    lastBuildMs = performance.now() - started
    lastBuildAt = performance.now()
    return true
  } catch (error) {
    console.error(error)
    message(error, true)
    return false
  }
}

function rebuild(reframe: boolean, final = true) {
  pending = false
  pendingFinal = false
  woodPending = false
  woodPendingFinal = false
  cancelAnimationFrame(woodFrame)
  if (!viewer) return
  const started = performance.now()
  try {
    const next = buildStudioTree(spec)
    next.display(view)
    const vineInfo = resolveStudioVineBuildOpts(spec)
    studioStageRoot.clear()
    studioStageRoot.add(next.group)
    if (vineInfo.displayHost) {
      studioStageRoot.add(vineInfo.displayHost)
    }
    const box = new Box3().setFromObject(studioStageRoot), size = box.getSize(new Vector3())
    const height = box.max.y * 1.03 + .05
    const span = 2 * Math.max(Math.abs(box.min.x), Math.abs(box.max.x), Math.abs(box.min.z), Math.abs(box.max.z), size.x * .5) * 1.3
    const aspect = viewer.host.clientWidth / Math.max(1, viewer.host.clientHeight)
    if (reframe || !frameHeight) frameHeight = Math.max(height * 1.05, (span + height * .12) / Math.max(.56, aspect) / 1.16)
    viewer.showModel(studioStageRoot, frameHeight, false)
    lotusBounds = spec.kind === 'lotus' || spec.kind === 'underwater' ? box : undefined
    if (reframe) {
      frameStudioViewport()
      syncCameraButtons()
    }
    asset?.dispose()
    asset = next
    buildCount++
    syncVineHostUi()
    for (const [key, value] of Object.entries(asset.stats)) {
      const el = document.getElementById('stat-' + key)
      if (el) el.textContent = fmt.format(value)
    }
    byId('label-branches').textContent = spec.kind === 'flowerbed' || spec.kind === 'botanical' ? '茎/叶柄' : spec.kind === 'lotus' ? '荷茎' : spec.kind === 'bamboo' ? '竹竿/枝' : spec.kind === 'underwater' ? '主株/管枝' : spec.kind === 'vine' ? '藤蔓主茎' : spec.kind === 'crop' ? '主茎/果穗' : '枝条'
    byId('label-twigs').textContent = spec.kind === 'broadleaf' ? '细枝' : '—'
    byId('label-leaves').textContent = ({ broadleaf: '叶片卡', conifer: '针叶片', palm: '棕榈叶', bamboo: '竹叶卡', lotus: '荷叶', grass: '草叶', fern: '蕨叶', flowerbed: '花朵', botanical: '独立叶片', underwater: '梢端/海草', vine: '藤叶', crop: '作物叶片' } as const)[spec.kind]
    if (spec.kind !== 'broadleaf') byId('stat-twigs').textContent = '—'
    updateOptStatus(asset.stats.triangles, !final)
    invalidateGrowthRig()
    viewer.refreshShadows()
    editor?.refresh()
    editUi?.sync()
    if (final && presetLibrary?.isOpen() && !presetLibrary.isPreviewing()) {
      presetLibrary.refreshCapture(false)
    }
    if (final && !presetLibrary?.isPreviewing() && !hoverPreviewTex) {
      scheduleSceneEditLiveSync()
      activityLog.info('scene', `模型构建完成：${spec.name}（${fmt.format(asset.stats.triangles)} 面 · ${asset.stats.ms} ms）`, {
        presetId,
        kind: spec.kind,
        seed: spec.seed,
        triangles: asset.stats.triangles,
        ms: asset.stats.ms,
        loadedTextures: registry.loadedSlots(),
      })
    }
  } catch (error) {
    console.error(error)
    message(error, true)
  }
  lastBuildMs = performance.now() - started
  lastBuildAt = performance.now()
}

let baselineCache = { key: '', triangles: 0 }
let baselineTimer: ReturnType<typeof setTimeout> | undefined
function baselineKey() {
  const { optimize: _o, ...rest } = spec
  void _o
  return JSON.stringify(rest)
}
function baselineTriangles() {
  const key = baselineKey()
  if (key !== baselineCache.key) {
    const raw = asset
      ? asset.buildLodClone({ ...spec, optimize: defaultOptimize })
      : buildStudioTree({ ...spec, optimize: defaultOptimize })
    baselineCache = { key, triangles: raw.stats.triangles }
    raw.dispose()
  }
  return baselineCache.triangles
}

function updateOptStatus(current: number, deferBaseline = false) {
  const opt = spec.optimize
  const active = opt.level > 0 || opt.woodDetail < 1 || opt.cullHiddenWood || opt.flatCards || opt.cardReduction > 0
  const el = byId('opt-status')
  if (baselineTimer) { clearTimeout(baselineTimer); baselineTimer = undefined }
  if (!active) {
    el.textContent = `当前高模：${fmt.format(current)} 三角面（未减面）`
    el.classList.remove('is-active')
  } else if (deferBaseline && baselineKey() !== baselineCache.key) {
    el.textContent = `当前 ${fmt.format(current)} 面（优化中…）`
    el.classList.add('is-active')
    baselineTimer = setTimeout(() => {
      baselineTimer = undefined
      if (asset) updateOptStatus(asset.stats.triangles, false)
    }, 240)
  } else {
    const base = baselineTriangles()
    const pct = base > 0 ? Math.round((1 - current / base) * 100) : 0
    el.textContent = `当前 ${fmt.format(current)} 面（原 ${fmt.format(base)} 面，${pct >= 0 ? '−' + pct : '+' + (-pct)}%）`
    el.classList.add('is-active')
  }
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-lod]')) {
    btn.setAttribute('aria-pressed', String(Math.abs(Number(btn.dataset.lod) - opt.level) < .03))
  }
}

const stylePalettes: Record<string, [string, string]> = {
  default: ['#325c3a', '#92ce5a'],
  cloud: ['#2f6e31', '#88d458'],
  oak: ['#3d7458', '#d8e478'],
  sakura: ['#c44d74', '#fcb9d0'],
  maple: ['#9e1f1b', '#ff8a36'],
  willow: ['#4e7d36', '#c6e678'],
  bush: ['#2e5c48', '#84cc6a'],
  painted: ['#3a5647', '#70bb5a'],
  flower: ['#d45c88', '#ffd2e4'],
}
const applyStudioParam = (path: string, value: unknown, final: boolean) => {
  if (!final) paramHistory.beginGesture(spec)
  else paramHistory.commitGesture(spec)
  userDirty = true
  if (path === 'optimize.level') {
    spec = { ...spec, optimize: optimizeAt(Number(value), spec.optimize.targetTriangles) }
    panel.sync()
  } else if (path === 'shading.leafStyle') {
    const nextStyle = String(value)
    // Switching built-in leafStyle clears any custom leaf texture override so the selection always takes visible effect
    if (registry.isCustom('leaf')) registry.resetDefault('leaf')
    const pal = stylePalettes[nextStyle]
    const nextAtlas = nextStyle === 'oak' ? 2 : 1
    spec = setPath(spec, path, value)
    if (pal) {
      const nextCard = nextStyle === 'willow'
        ? 'drape' as const
        : spec.leaves.cardType === 'drape' ? 'quad' as const : spec.leaves.cardType
      const nextPivot = nextStyle === 'painted' ? .5 : spec.leaves.leafPivot
      const nextColorMass = nextStyle === 'painted'
        ? Math.max(.88, spec.shading.colorMass ?? 0)
        : (spec.shading.colorMass ?? 0)
      spec = {
        ...spec,
        shading: { ...spec.shading, colorMass: nextColorMass },
        leaves: { ...spec.leaves, tintInner: pal[0], tintOuter: pal[1], cardType: nextCard, leafPivot: nextPivot, atlasCols: nextAtlas, atlasRows: nextAtlas, atlasRegions: undefined },
      }
    } else if (spec.leaves.atlasRegions?.length) {
      spec = { ...spec, leaves: { ...spec.leaves, atlasRegions: undefined } }
    }
    if (sceneEditAppearance.leafTexture) sceneEditAppearance.leafTexture = undefined
    panel.sync()
    syncSceneEditAppearanceUi()
    texSlots?.syncThumbnails()
  } else if (path === 'trunk.barkStyle') {
    // Switching built-in barkStyle clears any custom bark texture override so birch/driftwood/moss always work!
    if (registry.isCustom('bark')) registry.resetDefault('bark')
    const nextBark = String(value) as BarkStyle
    const nextTrunk = { ...spec.trunk }
    if (nextBark === 'default') delete nextTrunk.barkStyle
    else nextTrunk.barkStyle = nextBark
    spec = { ...spec, trunk: nextTrunk }
    syncSceneEditAppearanceUi()
    texSlots?.syncThumbnails()
  } else if (path === 'trunk.treeForm') {
    const nextForm = String(value) as TreeForm
    const nextTrunk = { ...spec.trunk }
    if (nextForm === 'free') delete nextTrunk.treeForm
    else nextTrunk.treeForm = nextForm
    spec = { ...spec, trunk: nextTrunk }
    syncSceneEditAppearanceUi()
  } else if (path === 'leaves.cardType') {
    spec = setPath(spec, path, value)
    syncSceneEditAppearanceUi()
    texSlots?.syncThumbnails()
  } else if (path === 'trunk.sculpt') {
    spec = setPath(spec, path, value)
    panel.sync()
  } else if (path.startsWith('accents.')) {
    spec = setPath(spec, path, value)
    if (spec.shading.accent !== 'wishing') {
      spec = setPath(spec, 'shading.accent', 'wishing')
      panel.sync()
    }
  } else if (path === 'trunk.barkColor') {
    spec = setPath(spec, path, value)
    if (registry.isCustom('bark') && (spec.trunk.barkTint ?? 0) < .8) {
      spec = setPath(spec, 'trunk.barkTint', .88)
      asset?.applyLiveParam('trunk.barkTint', spec)
      panel.sync()
    }
  } else if (path === 'vine.hostKind' || path === 'vine.hostSeed' || path === 'vine.style' || path === 'vine.growthMode') {
    if (path === 'vine.hostKind' || path === 'vine.hostSeed') {
      vineHostState.errorBanner = undefined
    }
    spec = setPath(spec, path, value)
    if (spec.vine && (spec.vine.paths.length === 0 || spec.vine.paths.every(p => p.autoGenerated))) {
      spec = { ...spec, vine: { ...spec.vine, paths: [] } }
    }
    if (path === 'vine.hostKind' && value === 'custom-glb' && !vineHostState.customIndex) {
      message('请点击「导入宿主 GLB/glTF」选择自定义 3D 模型文件')
    }
    syncVineHostUi()
  } else {
    spec = setPath(spec, path, value)
  }
  if (spec.trunk.barkStyle === 'birch' && (path === 'trunk.barkColor' || path === 'trunk.barkMoss' || path === 'trunk.barkMossColor' || path === 'trunk.barkScale' || path === 'trunk.barkDetail' || path === 'trunk.barkRootAO' || path === 'trunk.flareHeight')) {
    texSlots?.drawSlot('bark', true)
  }
  if (path === 'optimize.targetTriangles') return
  if (asset?.applyLiveParam(path, spec)) {
    if (path === 'shading.softSelfShadow') viewer?.refreshShadows()
    if (final && !presetLibrary?.isPreviewing() && !hoverPreviewTex) {
      scheduleSceneEditLiveSync()
      if (presetLibrary?.isOpen()) presetLibrary.refreshCapture(false)
    }
    return
  }
  if (asset && isOptimizeOnlyParam(path) && !pending && !woodPending && remeshOptimizeOnly(final)) {
    return
  }
  if (asset && isWoodOnlyParam(path) && (spec.kind === 'broadleaf' || spec.kind === 'conifer') && !pending) {
    scheduleWoodBuild(final)
    return
  }
  scheduleBuild(final)
}
const panel = bindPanel(byId('panel'), () => spec, applyStudioParam)

async function importStudioGlbHost(buf: ArrayBuffer, filename: string): Promise<ImportedGlbHostResult> {
  const res = await parseHostGlbArrayBuffer(buf, filename, { targetHeight: 2.8 })
  if (vineHostState.customResult) {
    studioStageRoot.remove(vineHostState.customResult.group)
    disposeObjectResources(vineHostState.customResult.group)
  }
  const index = buildHostMeshIndexFromObject(res.group, new Matrix4(), { roleFilter: 'all' })
  vineHostState.customFilename = filename
  vineHostState.customResult = res
  vineHostState.customIndex = index
  vineHostState.errorBanner = undefined

  paramHistory.push(spec)
  editor?.clearUndo()
  if (editor) {
    editor.selectedVineStrandId = undefined
    editor.selectedVinePointIdx = undefined
  }
  userDirty = true
  const baseVine = spec.vine ?? defaultVine
  spec = {
    ...spec,
    kind: 'vine',
    vine: { ...baseVine, hostKind: 'custom-glb', paths: [] },
  }
  panel.sync()
  rebuild(true)
  activityLog.action(`导入藤蔓宿主「${filename}」`, {
    filename,
    meshes: res.meshCount,
    triangles: res.triangleCount,
    warnings: res.warnings.length,
  }, 'scene')
  const warnText = res.warnings.length ? `（提示：${res.warnings[0]}）` : ''
  message(`已载入宿主「${filename}」（${fmt.format(res.triangleCount)} 面）并自动生成攀爬藤蔓${warnText}`)
  return res
}

const vineHostFileEl = document.getElementById('vine-host-file') as HTMLInputElement | null
const vineHostImportBtn = document.getElementById('vine-host-import') as HTMLButtonElement | null
const vinePathsResetBtn = document.getElementById('vine-paths-reset') as HTMLButtonElement | null
const vineExportHostCb = document.getElementById('vine-export-host') as HTMLInputElement | null

if (vineHostImportBtn && vineHostFileEl) {
  vineHostImportBtn.onclick = () => vineHostFileEl.click()
  vineHostFileEl.onchange = async () => {
    const file = vineHostFileEl.files?.[0]
    if (!file) return
    try {
      const buf = await file.arrayBuffer()
      await importStudioGlbHost(buf, file.name)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      vineHostState.errorBanner = msg
      syncVineHostUi()
      message(msg, true)
    } finally {
      vineHostFileEl.value = ''
    }
  }
}

if (vinePathsResetBtn) {
  vinePathsResetBtn.onclick = () => {
    if (spec.kind !== 'vine') return
    paramHistory.push(spec)
    editor?.clearUndo()
    if (editor) {
      editor.selectedVineStrandId = undefined
      editor.selectedVinePointIdx = undefined
    }
    userDirty = true
    spec = { ...spec, vine: { ...(spec.vine ?? defaultVine), paths: [] } }
    rebuild(false)
    message('已按当前宿主重新生成藤蔓路径')
  }
}

if (vineExportHostCb) {
  vineExportHostCb.onchange = () => {
    vineHostState.includeHostInExport = vineExportHostCb.checked
  }
}

for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-lod]')) btn.onclick = () => {
  paramHistory.push(spec)
  userDirty = true
  spec = { ...spec, optimize: optimizeAt(Number(btn.dataset.lod), spec.optimize.targetTriangles) }
  panel.sync()
  if (!remeshOptimizeOnly(true)) rebuild(false)
}
byId('opt-solve').onclick = () => {
  paramHistory.push(spec)
  userDirty = true
  const goal = Math.max(200, Math.round(byId<HTMLInputElement>('opt-target').valueAsNumber || spec.optimize.targetTriangles || 3000))
  const res = solveForTriangleBudget(spec, effectiveTextures(), goal, resolveStudioVineBuildOpts(spec).buildOpts)
  spec = { ...spec, optimize: res.optimize }
  panel.sync()
  if (!remeshOptimizeOnly(true)) rebuild(false)
  const pct = res.before > 0 ? Math.round((1 - res.after / res.before) * 100) : 0
  message(res.reached
    ? `已优化至 ${fmt.format(res.after)} 面（原 ${fmt.format(res.before)} 面，−${pct}%）`
    : `已达极限低模 ${fmt.format(res.after)} 面（目标 ${fmt.format(goal)} 面）`)
}

function setLightingMood(mood: LightingPreset) {
  lighting = mood
  byId<HTMLSelectElement>('lighting').value = mood
  viewer?.setLighting(mood)
  if (presetLibrary?.isOpen() && !presetLibrary.isPreviewing()) presetLibrary.refreshCapture(false)
}

function setWindState(on: boolean) {
  windEnabled = on
  byId<HTMLButtonElement>('wind-toggle').setAttribute('aria-pressed', String(on))
  viewer?.setWind(on)
}

function syncDefaultOverrideUi() {
  if (activeSceneEdit) {
    byId('default-preset-bar').hidden = true
    byId('tree-title').textContent = `${activeSceneEdit.itemName} · 场景联调`
    return
  }
  const isCustomLib = Boolean(activeCustomId)
  const overridden = !isCustomLib && treeDefaults.has(presetId)
  byId('default-preset-bar').hidden = isCustomLib
  byId('reset-factory').hidden = !overridden
  byId('save-default').textContent = overridden ? '★ 更新当前默认预设' : '★ 保存替换默认预设'
  byId('tree-title').textContent = overridden ? `${spec.name} · 已改默认` : spec.name
  const sel = byId<HTMLSelectElement>('preset')
  for (const id of presetIds) {
    const opt = sel.querySelector<HTMLOptionElement>(`option[value="${id}"]`)
    if (opt) opt.textContent = treeDefaults.has(id) ? `${presets[id].name} · 已改` : presets[id].name
  }
}

function applyBuiltInPresetState(id: PresetId, override: TreeDefaultOverride | undefined, reframe = true): Promise<void> {
  const seq = ++presetApplySeq
  vineHostState.errorBanner = undefined
  editor?.clearUndo()
  paramHistory.clear()
  lastAppliedOverrideSnap = override ? JSON.stringify(override) : ''
  setLightingMood(override?.lighting ?? defaultLightingForPreset(id))
  setWindState(override?.wind ?? true)

  // Clear custom texture overrides from any previously viewed preset
  const savedTextures = override?.textures
  for (const slot of editableTextureSlots) {
    if (!savedTextures?.[slot]) registry.resetDefault(slot)
  }

  const nextSpec = override
    ? (override.spec.handles?.length ? deepClone(override.spec) : withDefaultHandles(deepClone(override.spec)))
    : withDefaultHandles(presetSpec(id))
  const presetCamera = defaultCameraForPlant(nextSpec)
  if (reframe && presetCamera !== defaultCameraForPlant(spec)) camera = presetCamera

  if (!savedTextures || Object.keys(savedTextures).length === 0) {
    applySpec(nextSpec, reframe)
    lastTextureApplyPromise = Promise.resolve()
    return lastTextureApplyPromise
  }

  // Decode saved custom textures BEFORE building the tree so startup / preset switch only builds ONCE!
  const p = decodeSavedTextureMap(savedTextures).then(decoded => {
    if (seq !== presetApplySeq) {
      for (const tex of Object.values(decoded)) tex?.dispose()
      return
    }
    for (const [slot, tex] of Object.entries(decoded) as [EditableTextureSlot, Texture | undefined][]) {
      if (!tex) continue
      registry.setCustom(slot, tex)
      texSlots?.drawSlot(slot, true)
    }
    applySpec(nextSpec, reframe)
  })
  lastTextureApplyPromise = p
  return p
}

async function saveCurrentAsDefaultPreset() {
  if (activeCustomId) return undefined
  const capturedTextures = captureCustomRegistryTextures(registry)
  const texCount = Object.keys(capturedTextures).length
  const payload: TreeDefaultOverride = {
    version: 2,
    spec: deepClone({ ...spec, name: presets[presetId].name }),
    lighting,
    wind: windEnabled,
    ...(texCount > 0 ? { textures: capturedTextures } : {}),
  }
  const saved = await treeDefaults.save(presetId, payload)
  spec = saved.spec.handles?.length ? deepClone(saved.spec) : withDefaultHandles(deepClone(saved.spec))
  lastAppliedOverrideSnap = JSON.stringify(saved)
  userDirty = false
  syncDefaultOverrideUi()
  const where = treeDefaults.storageMode === 'file' ? '本地文件' : '浏览器存储'
  const extra = texCount > 0 ? `（含全部参数、${texCount} 项贴图与光照，已写入${where}）` : `（含整树全部参数与光照，已写入${where}）`
  message(`已保存替换默认预设「${presets[presetId].name}」${extra}`)
  return saved
}

async function resetCurrentToFactoryPreset() {
  if (activeCustomId) return
  await treeDefaults.resetOne(presetId)
  userDirty = false
  await applyBuiltInPresetState(presetId, undefined, true)
  message(`已恢复「${presets[presetId].name}」为出厂默认参数与贴图`)
}

function applySpec(next: TreeSpec, reframe = true) {
  const prevKind = spec?.kind
  spec = next
  const presetSel = byId<HTMLSelectElement>('preset')
  const want = activeCustomId ? `custom:${activeCustomId}` : presetId
  if ([...presetSel.options].some(o => o.value === want)) presetSel.value = want
  byId<HTMLInputElement>('seed').value = String(spec.seed)
  syncDefaultOverrideUi()
  panel.sync()
  texSlots?.syncThumbnails()
  cachedAxis.key = ''
  editor?.refresh()
  rebuild(reframe)
  if (growthUi) {
    if (spec.kind === 'crop' && growthUi.getSpec().preset !== 'farm-stages') {
      growthUi.setPreset('farm-stages', growthUi.isOpen())
    } else if (prevKind === 'crop' && spec.kind !== 'crop' && !growthUi.isOpen() && growthUi.getSpec().preset === 'farm-stages') {
      growthUi.setPreset('bouncy-build', false)
    }
  }
}

// ---- inspector events ------------------------------------------------------
byId<HTMLSelectElement>('preset').onchange = () => {
  const val = byId<HTMLSelectElement>('preset').value
  if (sceneEditAppearance.leafTexture) {
    sceneEditAppearance.leafTexture = undefined
    syncSceneEditAppearanceUi()
  }
  if (val.startsWith('custom:')) {
    const cid = val.slice(7)
    const saved = presetStore.get<TreeSpec>(cid)
    if (!saved) return
    activeCustomId = saved.id
    presetLibrary.setActiveId(saved.id)
    editor?.clearUndo()
    paramHistory.clear()
    for (const slot of editableTextureSlots) registry.resetDefault(slot)
    editor && (editor.selectedId = undefined, editor.selectedBranchId = undefined)
    editUi?.showSelectedHandle(undefined)
    setLightingMood(saved.lighting)
    applySpec(deepClone(saved.payload), true)
    message(`已切换至我的预设「${saved.name}」`)
    return
  }
  activeCustomId = undefined
  presetLibrary.setActiveId(undefined)
  presetId = val as PresetId
  const url = new URL(location.href)
  url.searchParams.set('preset', presetId)
  history.replaceState(null, '', url)
  editor && (editor.selectedId = undefined, editor.selectedBranchId = undefined)
  editUi?.showSelectedHandle(undefined)
  userDirty = false
  const applyPromise = applyBuiltInPresetState(presetId, treeDefaults.get(presetId), true)
  const expectedSeq = presetApplySeq
  void applyPromise.then(() => {
    if (expectedSeq === presetApplySeq && !activeCustomId && presetLibrary?.isOpen() && !presetLibrary.isPreviewing()) {
      presetLibrary.refreshCapture(true)
    }
  }).catch(err => message(err, true))
}
byId<HTMLInputElement>('seed').onchange = () => {
  paramHistory.push(spec)
  userDirty = true
  const seed = Math.max(0, Math.round(byId<HTMLInputElement>('seed').valueAsNumber || 0))
  applySpec({ ...spec, seed }, false)
}
byId('reseed').onclick = () => {
  paramHistory.push(spec)
  userDirty = true
  applySpec({ ...spec, seed: Math.floor(Math.random() * 99999) }, false)
}
byId('save-default').onclick = () => { void saveCurrentAsDefaultPreset().catch(err => message(err, true)) }
byId('reset-factory').onclick = () => { void resetCurrentToFactoryPreset().catch(err => message(err, true)) }
byId('reset').onclick = () => {
  if (activeSceneEdit && initialSceneEditSnapshot) {
    const snap = initialSceneEditSnapshot
    void (async () => {
      editor?.clearUndo()
      paramHistory.clear()
      activeCustomId = undefined
      presetLibrary.setActiveId(undefined)
      sceneEditAppearance.barkStyle = snap.appearance.barkStyle
      sceneEditAppearance.crownStyle = snap.appearance.crownStyle
      sceneEditAppearance.treeForm = snap.appearance.treeForm
      sceneEditAppearance.leafTexture = snap.appearance.leafTexture
      sceneEditAppearance.category = snap.appearance.category
      sceneEditAppearance.lighting = snap.appearance.lighting
      for (const slot of editableTextureSlots) registry.resetDefault(slot)
      if (snap.customTextures) {
        const decoded = await decodeSavedTextureMap(snap.customTextures)
        for (const slot of editableTextureSlots) {
          const tex = decoded[slot]
          if (tex) registry.setCustom(slot, tex, true)
        }
        texSlots?.syncThumbnails()
      }
      setLightingMood(snap.lighting)
      syncSceneEditAppearanceUi()
      applySpec(deepClone(snap.spec), true)
      message('已恢复当前场景资产初始状态')
    })()
    return
  }
  const saved = activeCustomId ? presetStore.get<TreeSpec>(activeCustomId) : undefined
  if (saved) {
    setLightingMood(saved.lighting)
    applySpec(deepClone(saved.payload), true)
    return
  }
  userDirty = false
  void applyBuiltInPresetState(presetId, treeDefaults.get(presetId), true)
  message(treeDefaults.has(presetId) ? '已恢复至你保存的默认预设状态' : '已恢复当前预设默认参数')
}

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-view]')) button.onclick = () => {
  view = button.dataset.view as View
  asset?.display(view)
  viewer?.refreshShadows()
  document.querySelectorAll('[data-view]').forEach(o => o.setAttribute('aria-pressed', String(o === button)))
}
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-camera]')) button.onclick = () => {
  camera = button.dataset.camera as Camera
  frameStudioViewport()
  syncCameraButtons()
}
byId<HTMLSelectElement>('lighting').onchange = e => {
  userDirty = true
  setLightingMood((e.target as HTMLSelectElement).value as LightingPreset)
}
const windBtn = byId<HTMLButtonElement>('wind-toggle')
windBtn.onclick = () => {
  userDirty = true
  const on = windBtn.getAttribute('aria-pressed') !== 'true'
  setWindState(on)
}

// ---- Plant Growth Animation Timeline Dock ---------------------------------
const stageEl = document.querySelector<HTMLElement>('.viewport .stage')
const growthToggleBtn = document.getElementById('growth-toggle') as HTMLButtonElement | null
if (stageEl) {
  growthUi = mountGrowthTimeline(stageEl, growthToggleBtn, {
    onProgress: (p, gSpec, _sceneCfg, playing) => {
      if (!asset) return
      const rig = ensureGrowthRig()
      if (!rig) return
      rig.apply(p, gSpec)
      // Throttle dynamic shadow map updates cleanly while playing; always refresh on pause/ends
      growthShadowCounter++
      if (!playing || p <= 0.005 || p >= 0.995 || growthShadowCounter % 3 === 0) {
        viewer?.refreshShadows()
      }
    },
    onOpenChange: opened => {
      if (opened && editor?.enabled) {
        editor.setEnabled(false)
        editUi?.sync()
      }
      frameStudioViewport()
    },
    onRequestExportGlb: () => {
      const pop = document.getElementById('glb-export-popover')
      if (pop?.hidden) byId<HTMLButtonElement>('glb').click()
      const cb = document.getElementById('glb-opt-growth') as HTMLInputElement | null
      if (cb && !cb.checked && !cb.disabled) {
        cb.checked = true
        cb.dispatchEvent(new Event('change'))
      }
    },
    getHarvestFruits: () => listCropHarvestFruits(asset?.group),
    onToggleHarvestFruit: target => {
      if (!asset) return []
      const res = target === 'reset'
        ? updateCropHarvestFruits(asset.group, { resetAll: true })
        : target === 'all'
          ? updateCropHarvestFruits(asset.group, { harvestAll: true })
          : updateCropHarvestFruits(asset.group, { toggle: target })
      viewer?.refreshShadows()
      return res
    },
  }, { initialPreset: spec.kind === 'crop' ? 'farm-stages' : 'bouncy-build' })
  viewer?.addRenderListener(() => {
    growthUi?.tick(performance.now())
  })
}

// ---- SpeedTree node & crown editing tools ----------------------------------
editUi = bindEditToolsUi({
  editor,
  getSpec: () => spec,
  onHandlesChange: (handles, final) => {
    userDirty = true
    spec = { ...spec, handles }
    scheduleBuild(final)
  },
  onResetHandles: () => {
    userDirty = true
    spec = withDefaultHandles(spec)
    rebuild(false)
  },
  onMessage: message,
})

// ---- textures (lazy registry + shared slot bindings) -----------------------
function activateTextureSlotOnSpec(slot: EditableTextureSlot): boolean {
  let changed = false
  if (slot === 'leaf') {
    if (spec.shading.leafStyle !== 'default') {
      spec = { ...spec, shading: { ...spec.shading, leafStyle: 'default' } }
      changed = true
    }
  } else if (slot === 'flower' && (!spec.flowers.enabled || spec.flowers.style !== 'default')) {
    spec = { ...spec, flowers: { ...spec.flowers, enabled: true, style: 'default' } }
    changed = true
  } else if (slot === 'grass' && spec.kind === 'grass' && spec.ground.mode !== 'card') {
    spec = { ...spec, ground: { ...spec.ground, mode: 'card' } }
    changed = true
  }
  if (changed) {
    panel.sync()
    syncSceneEditAppearanceUi()
  }
  return changed
}

let cachedBirchPreview: { key: string; tex: Texture } | undefined
function resolveAppearanceSlot(slot: EditableTextureSlot): { texture?: Texture; label?: string } | undefined {
  if (registry.isCustom(slot)) return undefined
  if (slot === 'bark' && spec.trunk.barkStyle && spec.trunk.barkStyle !== 'default') {
    if (spec.trunk.barkStyle === 'birch') {
      const key = `${spec.seed}|${spec.trunk.barkColor}|${spec.trunk.barkMoss}|${spec.trunk.barkMossColor}|${spec.trunk.barkScale}|${spec.trunk.barkDetail}|${spec.trunk.barkRootAO}|${spec.trunk.flareHeight}`
      if (!cachedBirchPreview || cachedBirchPreview.key !== key) {
        cachedBirchPreview?.tex.dispose()
        const t = makeBirchPreviewTexture(spec.seed, spec)
        if (t) cachedBirchPreview = { key, tex: t }
      }
      return { texture: cachedBirchPreview?.tex, label: '白桦浅灰手绘树皮（响应下方颜色/苔藓）' }
    }
    if (spec.trunk.barkStyle === 'driftwood') {
      if (!previewBarkTemplates.driftwood) previewBarkTemplates.driftwood = makePainterlyDriftwoodBarkTexture(256)
      return { texture: previewBarkTemplates.driftwood, label: '厚涂宽纹古木树皮（风格预设）' }
    }
    if (spec.trunk.barkStyle === 'moss') {
      if (!previewBarkTemplates.moss) previewBarkTemplates.moss = makePainterlyMossBarkTexture(256)
      return { texture: previewBarkTemplates.moss, label: '苍古苔藓木皮（风格预设）' }
    }
  }
  if (slot === 'leaf') {
    if (spec.kind === 'broadleaf' && spec.shading.leafStyle && spec.shading.leafStyle !== 'default') {
      const styleSlot: AllTextureSlot = spec.shading.leafStyle === 'oak' && (spec.leaves.atlasCols > 1 || spec.leaves.atlasRows > 1)
        ? 'oakAtlas'
        : (spec.shading.leafStyle as AllTextureSlot)
      const styleLabels: Record<string, string> = {
        painted: '手绘色块叶簇（连贯大块面+碎叶尖）',
        feathery: '羽叶细枝（林木高冠 / 细腻盆景）',
        bush: '翠绿尖叶灌木簇（内置叶型）',
        cloud: '厚涂圆云叶（内置叶型）',
        oak: '手绘厚涂橡叶叠簇（内置叶型）',
        sakura: '樱花柔瓣簇（内置叶型）',
        maple: '枫叶五角簇（内置叶型）',
        willow: '垂柳细长丝（内置叶型）',
        flower: '通用花簇（内置叶型）',
      }
      return { texture: registry.get(styleSlot), label: styleLabels[spec.shading.leafStyle] ?? '内置风格化叶型' }
    }
    if (activeSceneEdit && sceneEditAppearance.leafTexture && sceneEditAppearance.leafTexture !== 'auto') {
      return {
        texture: registry.get(sceneEditAppearance.leafTexture as AllTextureSlot),
        label: `场景叶型贴图（${sceneEditAppearance.leafTexture}）`,
      }
    }
  }
  return undefined
}

const texSlots = bindTextureSlots(registry, {
  resolveSlot: resolveAppearanceSlot,
  onBeforeUseCustom: slot => {
    activateTextureSlotOnSpec(slot)
    if (slot === 'leaf') {
      sceneEditAppearance.leafTexture = undefined
      syncSceneEditAppearanceUi()
    } else if (slot === 'bark' && spec.trunk.barkStyle) {
      const nextTrunk = { ...spec.trunk }
      delete nextTrunk.barkStyle
      spec = { ...spec, trunk: nextTrunk }
      panel.sync()
      syncSceneEditAppearanceUi()
    }
    if (slot === 'leaf' && (spec.leaves.atlasCols !== 1 || spec.leaves.atlasRows !== 1 || spec.leaves.atlasRegions?.length)) {
      spec = { ...spec, leaves: { ...spec.leaves, atlasCols: 1, atlasRows: 1, atlasRegions: undefined } }
      panel.sync()
    }
  },
  onResetTexture: slot => {
    if (slot === 'leaf' && spec.leaves.atlasRegions?.length) {
      spec = { ...spec, leaves: { ...spec.leaves, atlasRegions: undefined } }
      panel.sync()
    }
    return false
  },
  onOpenEditor: slot => openEditorForSlot(slot),
  onOpenLibrary: slot => textureLibrary.open(undefined, defaultCategoryForSlot(slot)),
  onChange: () => { userDirty = true; rebuild(false) },
  onMessage: message,
})

// ---- file actions ----------------------------------------------------------
const fileInput = byId<HTMLInputElement>('file')
byId('import').onclick = () => fileInput.click()
fileInput.onchange = async () => {
  const selected = fileInput.files?.[0]
  if (!selected) return
  try {
    const next = parseTreeSpec(JSON.parse(await selected.text()))
    activeCustomId = undefined
    presetLibrary.setActiveId(undefined)
    editor?.clearUndo()
    paramHistory.clear()
    presetId = presetIds.find(id => presets[id].kind === next.kind && presets[id].name === next.name) ?? presetIds.find(id => presets[id].kind === next.kind)!
    userDirty = true
    applySpec(next)
    message('已导入 ' + selected.name)
  } catch (error) { message(error, true) }
  finally { fileInput.value = '' }
}
function download(url: string, filename: string) {
  const link = document.createElement('a')
  link.download = filename
  link.href = url
  link.click()
}
function save(blob: Blob, filename: string) {
  const ext = filename.split('.').pop()?.toLowerCase() ?? ''
  const filters = ext === 'glb'
    ? [{ name: 'glTF Binary (.glb)', extensions: ['glb'] }]
    : ext === 'zip'
      ? [{ name: 'ZIP 压缩包 (.zip)', extensions: ['zip'] }]
      : ext === 'json'
      ? [{ name: 'JSON (.json)', extensions: ['json'] }]
      : ext === 'png'
        ? [{ name: 'PNG 图像 (.png)', extensions: ['png'] }]
        : undefined
  void tryDesktopSaveBlob(blob, filename, filters).then(res => {
    if (res.handled) {
      if (!res.canceled && res.filePath) message(`已保存到 ${res.filePath}`)
      return
    }
    const url = URL.createObjectURL(blob)
    download(url, filename)
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  }).catch(err => {
    message(`文件保存失败：${err instanceof Error ? err.message : String(err)}`, true)
  })
}
function captureStudioPng(transparent = false): string {
  if (!viewer) return ''
  const wasVisible = editor?.group.visible
  if (editor) editor.group.visible = false
  try {
    return viewer.snapshot({ transparent })
  } finally {
    if (editor) editor.group.visible = Boolean(wasVisible)
  }
}
const fileName = () => `${presetId}-${spec.seed}`
byId('json').onclick = () => save(new Blob([JSON.stringify(spec, null, 2)], { type: 'application/json' }), fileName() + '.json')
byId('png').onclick = () => {
  const dataUrl = captureStudioPng(false)
  if (!dataUrl) return
  const fname = fileName() + '-' + view + '-' + camera + '.png'
  fetch(dataUrl).then(r => r.blob()).then(b => save(b, fname)).catch(() => download(dataUrl, fname))
}
byId('png-alpha').onclick = () => {
  const dataUrl = captureStudioPng(true)
  if (!dataUrl) return
  const fname = `${fileName()}_transparent.png`
  activityLog.exportStep(`导出透明背景 PNG：${fname}`, { filename: fname, view, camera })
  fetch(dataUrl).then(r => r.blob()).then(b => save(b, fname)).catch(() => download(dataUrl, fname))
}
const glb = byId<HTMLButtonElement>('glb')
const getExportRoot = () => {
  if (spec.kind === 'vine' && vineHostState.includeHostInExport) {
    return studioStageRoot
  }
  return asset?.group
}
bindGlbExportPopover({
  triggerButton: glb,
  getRoot: getExportRoot,
  onBeforeExport: () => {
    if (!resumeGrowthAfterExport) {
      const savedHarvested = listCropHarvestFruits(asset?.group).filter(f => f.harvested).map(f => f.index)
      if (savedHarvested.length > 0 && asset) {
        updateCropHarvestFruits(asset.group, { resetAll: true })
      }
      const resumeTimeline = growthUi?.suspendForExport()
      resumeGrowthAfterExport = () => {
        resumeTimeline?.()
        if (savedHarvested.length > 0 && asset) {
          updateCropHarvestFruits(asset.group, { harvest: savedHarvested })
          growthUi?.syncHarvestFruits()
          viewer?.refreshShadows()
        }
      }
    }
  },
  onAfterExport: () => {
    if (resumeGrowthAfterExport) {
      const fn = resumeGrowthAfterExport
      resumeGrowthAfterExport = undefined
      fn()
    }
  },
  getGrowthExport: () => {
    if (!asset || !growthUi) return undefined
    const curAsset = asset
    const curSpec = spec
    const buildAssetGrowthBaked = (keyframes: number, gSpec: GrowthAnimSpec, expOpts?: ExportGlbOptions): GrowthExportBakedData | undefined => {
      const rig = createPlantGrowthRig(curAsset.group, { spec: curSpec, skeleton: curAsset.skeleton })
      const wantStageAnim = expOpts?.stageExportMode === 'multi-clip' || expOpts?.stageExportMode === 'transition'
      if (wantStageAnim || gSpec.preset === 'farm-stages') {
        const fromS = expOpts?.fromStage !== undefined ? resolveFarmStageIndex(expOpts.fromStage, 0) : (gSpec.fromStage ?? 0)
        const toS = expOpts?.toStage !== undefined ? resolveFarmStageIndex(expOpts.toStage, 5) : (gSpec.toStage ?? 5)
        const effMode: 'multi-clip' | 'transition' = expOpts?.stageExportMode === 'transition'
          ? 'transition'
          : expOpts?.stageExportMode === 'multi-clip'
            ? 'multi-clip'
            : (Math.abs(fromS) < 1e-4 && Math.abs(toS - 5) < 1e-4 ? 'multi-clip' : 'transition')
        const sb = rig.bakeStageAnimations(gSpec, {
          mode: effMode,
          fromStage: fromS,
          toStage: toS,
          keyframesPerStage: expOpts?.keyframesPerStage,
          keyframes: Math.max(5, keyframes + 1),
        })
        if (sb.meshDeltas.size === 0 || sb.targetNames.length === 0) return undefined
        return {
          meshDeltas: sb.meshDeltas,
          targetNames: sb.targetNames,
          duration: sb.duration,
          clipName: sb.clipName,
          clips: sb.clips,
        }
      }
      const baked = rig.bakeMorphTargets(gSpec, keyframes, undefined, {
        adaptiveKeyframes: Boolean(expOpts?.growthAdaptiveKeyframes),
      })
      if (baked.length === 0) return undefined
      const meshDeltas = new Map<Mesh, Float32Array[]>()
      for (const b of baked) meshDeltas.set(b.mesh, b.deltas)
      return {
        meshDeltas,
        targetNames: baked[0].targetNames,
        sampleFractions: baked[0].sampleFractions,
        duration: gSpec.duration,
        clipName: 'PlantGrowth',
      }
    }
    return {
      spec: growthUi.getSpec(),
      active: growthUi.isOpen() || curSpec.kind === 'crop',
      bakeProvider: (_root, keyframes, gSpec, expOpts) => buildAssetGrowthBaked(keyframes, gSpec, expOpts),
    }
  },
  exportBlob: opts => exportGlb(getExportRoot()!, opts),
  exportLodGlb: async (lodLevel, opts) => {
    const preset = lodPresets[lodLevel] ?? lodPresets[0]
    const lodSpec = { ...spec, optimize: optimizeAt(preset.level, spec.optimize.targetTriangles) }
    const clone = asset ? asset.buildLodClone(lodSpec) : buildStudioTree(lodSpec)
    const lodOpts = opts.exportGrowthAnimation ? { ...opts, growthBakeProvider: undefined } : opts
    const displayHost = spec.kind === 'vine' && vineHostState.includeHostInExport
      ? resolveStudioVineBuildOpts(lodSpec).displayHost
      : undefined
    try {
      if (displayHost) {
        const exportWrap = new Group()
        exportWrap.name = clone.group.name
        exportWrap.userData = clone.group.userData
        exportWrap.add(clone.group)
        exportWrap.add(displayHost)
        try {
          return await exportGlb(exportWrap, lodOpts)
        } finally {
          studioStageRoot.add(displayHost)
        }
      }
      return await exportGlb(clone.group, lodOpts)
    } finally {
      clone.dispose()
    }
  },
  getFilename: opts => `${fileName()}${opts.stageExportMode === 'picked-fruit' ? '-picked-fruit' : `${opts.mode === 'merged' ? '-merged' : ''}${opts.exportGrowthAnimation ? '-growth' : ''}`}.glb`,
  getLightingPreset: () => lighting,
  saveBlob: save,
  message,
})

// ---- saved preset library (real-time 3D preview & local persistence) -------
const presetStore = createPresetStore()
let activeEcoFilter: 'all' | EcologicalCategory = 'all'

function applyEcoFilterToPresetSelect() {
  const sel = byId<HTMLSelectElement>('preset')
  const customList = presetStore.list<TreeSpec>('tree')
  const counts: Record<'all' | EcologicalCategory, number> = {
    all: presetIds.length + customList.length,
    forest: 0,
    terrestrial: 0,
    aquatic: 0,
    vine: 0,
  }
  for (const id of presetIds) counts[classifyPresetId(id)]++
  for (const item of customList) {
    const eco = inferSavedPresetEcoCategory(item)
    if (eco !== 'rock') counts[eco]++
  }
  for (const btn of document.querySelectorAll<HTMLButtonElement>('#eco-filter-bar [data-eco-filter]')) {
    const key = (btn.dataset.ecoFilter as 'all' | EcologicalCategory) || 'all'
    btn.setAttribute('aria-pressed', String(key === activeEcoFilter))
    const cntEl = btn.querySelector<HTMLElement>('.eco-pill-cnt')
    if (cntEl) cntEl.textContent = String(counts[key] ?? 0)
  }

  let totalVisible = 0
  for (const grp of sel.querySelectorAll<HTMLOptGroupElement>('optgroup')) {
    let grpVisible = 0
    for (const opt of grp.querySelectorAll<HTMLOptionElement>('option')) {
      const eco = opt.dataset.eco
      const match = activeEcoFilter === 'all' || eco === activeEcoFilter
      opt.hidden = !match
      opt.disabled = !match
      if (match) {
        grpVisible++
        totalVisible++
      }
    }
    grp.hidden = grpVisible === 0
  }

  const hintEl = document.getElementById('eco-empty-hint')
  if (hintEl) {
    if (totalVisible === 0 && activeEcoFilter !== 'all') {
      hintEl.hidden = false
      hintEl.textContent = `「${ecologicalMeta[activeEcoFilter].label}」分类暂无可用预设（当前植物保持不变）。`
    } else {
      hintEl.hidden = true
      hintEl.textContent = ''
    }
  }

  const want = activeCustomId ? `custom:${activeCustomId}` : presetId
  if ([...sel.options].some(o => o.value === want)) sel.value = want
}

for (const btn of document.querySelectorAll<HTMLButtonElement>('#eco-filter-bar [data-eco-filter]')) {
  btn.onclick = () => {
    activeEcoFilter = (btn.dataset.ecoFilter as 'all' | EcologicalCategory) || 'all'
    applyEcoFilterToPresetSelect()
  }
}

function syncCustomPresetOptions() {
  const sel = byId<HTMLSelectElement>('preset')
  const list = presetStore.list<TreeSpec>('tree')
  byId('preset-lib-count').textContent = String(list.length)
  let group = document.getElementById('custom-presets-group') as HTMLOptGroupElement | null
  if (!list.length) {
    group?.remove()
    if (activeCustomId) {
      activeCustomId = undefined
      sel.value = presetId
    }
    applyEcoFilterToPresetSelect()
    return
  }
  if (!group) {
    group = document.createElement('optgroup')
    group.id = 'custom-presets-group'
    group.label = '★ 我的预设'
    sel.prepend(group)
  }
  group.innerHTML = ''
  for (const item of list) {
    const opt = document.createElement('option')
    opt.value = `custom:${item.id}`
    opt.textContent = `★ ${item.name}`
    opt.dataset.eco = inferSavedPresetEcoCategory(item)
    group.append(opt)
  }
  if (activeCustomId && list.some(x => x.id === activeCustomId)) {
    sel.value = `custom:${activeCustomId}`
  } else {
    if (activeCustomId) activeCustomId = undefined
    sel.value = presetId
  }
  applyEcoFilterToPresetSelect()
}

const treeBuiltInShowcases: ShowcaseOption<TreeSpec>[] = presetIds.map(id => ({
  id,
  name: presets[id].name,
  subtitle: `${kindLabels[presets[id].kind]} · ${treeDefaults.has(id) ? '已改默认' : '出厂默认'}`,
  tag: kindLabels[presets[id].kind],
  lighting: treeDefaults.get(id)?.lighting ?? defaultLightingForPreset(id),
  thumbnail: '',
  ecoCategory: classifyPresetId(id),
  build: () => deepClone(treeDefaults.get(id)?.spec ?? presetSpec(id)),
}))

function syncTreeShowcaseMeta() {
  for (const sc of treeBuiltInShowcases) {
    const id = sc.id as PresetId
    const over = treeDefaults.get(id)
    sc.subtitle = `${kindLabels[presets[id].kind]} · ${over ? '已改默认' : '出厂默认'}`
    sc.lighting = over?.lighting ?? defaultLightingForPreset(id)
  }
}

const presetLibrary = mountPresetLibrary<TreeSpec, { spec: TreeSpec; lighting: LightingPreset; presetId: PresetId; activeCustomId?: string; frameHeight: number; customTextures?: SavedTextureMap }>({
  scope: 'tree',
  store: presetStore,
  ecoFilters: true,
  showcasesTabLabel: '🌿 内置预设',
  mineTabLabel: '★ 我的预设',
  showcases: treeBuiltInShowcases,
  applyShowcase: sc => {
    const id = sc.id as PresetId
    if (!(presetIds as readonly string[]).includes(id)) return
    if (sceneEditAppearance.leafTexture) {
      sceneEditAppearance.leafTexture = undefined
      syncSceneEditAppearanceUi()
    }
    activeCustomId = undefined
    presetId = id
    const url = new URL(location.href)
    url.searchParams.set('preset', presetId)
    history.replaceState(null, '', url)
    byId<HTMLSelectElement>('preset').value = presetId
    editor?.clearUndo()
    paramHistory.clear()
    editor && (editor.selectedId = undefined, editor.selectedBranchId = undefined, editor.selectedLeafClumpId = undefined)
    editUi?.showSelectedHandle(undefined)
    userDirty = false
    return applyBuiltInPresetState(presetId, treeDefaults.get(presetId), true)
  },
  capture: () => {
    const capturedTex = captureCustomRegistryTextures(registry)
    return {
      defaultName: spec.name,
      kind: spec.kind,
      kindLabel: kindLabels[spec.kind],
      triangles: asset?.stats.triangles ?? 0,
      lighting,
      thumbnail: captureViewportThumbnail(viewer, [editor?.group]),
      payload: spec,
      ecoCategory: inferTreeEcoCategory(spec, userDirty ? undefined : presetId),
      ...(Object.keys(capturedTex).length ? { textures: capturedTex } : {}),
    }
  },
  snapshotState: () => {
    const capturedTex = captureCustomRegistryTextures(registry)
    return {
      spec: deepClone(spec),
      lighting,
      presetId,
      activeCustomId,
      frameHeight,
      ...(Object.keys(capturedTex).length ? { customTextures: capturedTex } : {}),
    }
  },
  restoreState: snap => {
    const seq = ++presetApplySeq
    presetId = snap.presetId
    activeCustomId = snap.activeCustomId
    const needReframe = Math.abs(frameHeight - snap.frameHeight) / Math.max(.5, snap.frameHeight) > .25
    setLightingMood(snap.lighting)
    const finish = () => {
      if (seq !== presetApplySeq) return
      applySpec(snap.spec, needReframe)
      texSlots?.syncThumbnails()
    }
    for (const slot of editableTextureSlots) registry.resetDefault(slot)
    if (snap.customTextures && Object.keys(snap.customTextures).length > 0) {
      void decodeSavedTextureMap(snap.customTextures).then(decoded => {
        if (seq !== presetApplySeq) {
          for (const t of Object.values(decoded)) t?.dispose()
          return
        }
        for (const [slot, tex] of Object.entries(decoded) as [EditableTextureSlot, Texture | undefined][]) {
          if (tex) registry.setCustom(slot, tex)
        }
        finish()
      })
    } else {
      finish()
    }
  },
  preview: preset => {
    const seq = ++presetApplySeq
    const prevH = spec.trunk.height
    const nextH = preset.payload.trunk.height
    const scaleChanged = Math.abs(nextH - prevH) / Math.max(.5, prevH) > .35 || preset.payload.kind !== spec.kind
    setLightingMood(preset.lighting)
    const finish = () => {
      if (seq !== presetApplySeq) return
      applySpec(deepClone(preset.payload), scaleChanged)
      texSlots?.syncThumbnails()
    }
    for (const slot of editableTextureSlots) registry.resetDefault(slot)
    if (preset.textures && Object.keys(preset.textures).length > 0) {
      void decodeSavedTextureMap(preset.textures).then(decoded => {
        if (seq !== presetApplySeq) {
          for (const t of Object.values(decoded)) t?.dispose()
          return
        }
        for (const [slot, tex] of Object.entries(decoded) as [EditableTextureSlot, Texture | undefined][]) {
          if (tex) registry.setCustom(slot, tex)
        }
        finish()
      })
    } else {
      finish()
    }
  },
  apply: preset => {
    const seq = ++presetApplySeq
    activeCustomId = preset.id
    if (sceneEditAppearance.leafTexture) {
      sceneEditAppearance.leafTexture = undefined
      syncSceneEditAppearanceUi()
    }
    editor?.clearUndo()
    paramHistory.clear()
    editor && (editor.selectedId = undefined, editor.selectedBranchId = undefined, editor.selectedLeafClumpId = undefined)
    editUi?.showSelectedHandle(undefined)
    setLightingMood(preset.lighting)
    const finish = () => {
      if (seq !== presetApplySeq) return
      applySpec(deepClone(preset.payload), true)
      texSlots?.syncThumbnails()
    }
    for (const slot of editableTextureSlots) registry.resetDefault(slot)
    if (preset.textures && Object.keys(preset.textures).length > 0) {
      void decodeSavedTextureMap(preset.textures).then(decoded => {
        if (seq !== presetApplySeq) {
          for (const t of Object.values(decoded)) t?.dispose()
          return
        }
        for (const [slot, tex] of Object.entries(decoded) as [EditableTextureSlot, Texture | undefined][]) {
          if (tex) registry.setCustom(slot, tex)
        }
        finish()
      })
    } else {
      finish()
    }
  },
  message,
  onActiveChange: id => {
    activeCustomId = id
    syncCustomPresetOptions()
    syncDefaultOverrideUi()
  },
})

presetStore.subscribe(syncCustomPresetOptions)
void presetStore.ready().then(syncCustomPresetOptions)
syncCustomPresetOptions()
treeDefaults.subscribe(() => {
  syncDefaultOverrideUi()
  syncTreeShowcaseMeta()
  presetLibrary.refreshShowcases()
})
const bootSyncPromise = treeDefaults.ready().then(async () => {
  if (sceneEditParam) {
    await lastTextureApplyPromise
    return
  }
  if (!userDirty && !activeCustomId) {
    const diskOverride = treeDefaults.get(presetId)
    const nextSnap = diskOverride ? JSON.stringify(diskOverride) : ''
    if (nextSnap !== lastAppliedOverrideSnap) {
      await applyBuiltInPresetState(presetId, diskOverride, true)
      return
    }
  }
  await lastTextureApplyPromise
  syncDefaultOverrideUi()
})

// ---- Substance-style Procedural Texture Editor & Real-Time Texture Library -
interface SlotPreviewSnapshot {
  slot: EditableTextureSlot
  prevCustom: Texture | undefined
  leafStyle: TreeSpec['shading']['leafStyle']
  atlasCols: number
  atlasRows: number
  atlasRegions: TreeSpec['leaves']['atlasRegions']
  flowersEnabled: boolean
  flowersStyle: TreeSpec['flowers']['style']
  groundMode: TreeSpec['ground']['mode']
}

const textureStore = createTextureLibraryStore({ lazy: true })
let hoverPreviewTex: Texture | undefined
let hoverStashedOriginal: Texture | undefined

function applyProceduralTexture(
  slot: EditableTextureSlot,
  texture: Texture,
  label: string,
  isPreview = false,
  meta?: AppliedTextureMeta,
) {
  texture.name = label
  if (!isPreview) attachTextureGraphSource(texture, meta)
  if (isPreview) {
    const prevPreview = hoverPreviewTex
    hoverPreviewTex = texture
    registry.setCustom(slot, texture, false)
    if (prevPreview && prevPreview !== texture && prevPreview !== hoverStashedOriginal) prevPreview.dispose()
  } else {
    userDirty = true
    const oldStashed = hoverStashedOriginal
    hoverStashedOriginal = undefined
    const prevPreview = hoverPreviewTex
    hoverPreviewTex = undefined
    registry.setCustom(slot, texture, true)
    if (prevPreview && prevPreview !== texture) prevPreview.dispose()
    if (oldStashed && oldStashed !== texture) oldStashed.dispose()
  }
  activateTextureSlotOnSpec(slot)
  if (slot === 'bark' && spec.trunk.barkStyle && spec.trunk.barkStyle !== 'default') {
    const nextTrunk = { ...spec.trunk }
    delete nextTrunk.barkStyle
    spec = { ...spec, trunk: nextTrunk }
    panel.sync()
    syncSceneEditAppearanceUi()
  }
  if (slot === 'leaf') {
    // Always reset atlas grid to 1x1 when applying a non-atlas texture so 1x1 leaf images aren't sliced into 1/4 quarters!
    const nextRegions = meta?.atlasRegions?.length ? meta.atlasRegions : undefined
    const nextCols = nextRegions ? 1 : (meta?.atlasCols ?? 1)
    const nextRows = nextRegions ? 1 : (meta?.atlasRows ?? 1)
    const regionsChanged = JSON.stringify(spec.leaves.atlasRegions ?? null) !== JSON.stringify(nextRegions ?? null)
    if (spec.leaves.atlasCols !== nextCols || spec.leaves.atlasRows !== nextRows || regionsChanged) {
      spec = {
        ...spec,
        leaves: { ...spec.leaves, atlasCols: nextCols, atlasRows: nextRows, atlasRegions: nextRegions },
      }
      panel.sync()
    }
  }
  texSlots.drawSlot(slot, true)
  if (slot === 'bark' && asset && (spec.kind === 'broadleaf' || spec.kind === 'conifer')) rebuildWoodOnly(!isPreview)
  else rebuild(false, !isPreview)
}

const textureEditor = mountTextureEditor({
  store: textureStore,
  applyTexture: (slot, tex, label, meta) => applyProceduralTexture(slot, tex, label, false, meta),
  onOpen: () => {
    presetLibrary.close()
    textureLibrary.close()
  },
  message,
})

const textureLibrary = mountTextureLibrary<SlotPreviewSnapshot>({
  store: textureStore,
  snapshotSlot: slot => {
    const prevCustom = registry.getCustom(slot)
    hoverStashedOriginal = prevCustom
    return {
      slot,
      prevCustom,
      leafStyle: spec.shading.leafStyle,
      atlasCols: spec.leaves.atlasCols,
      atlasRows: spec.leaves.atlasRows,
      atlasRegions: spec.leaves.atlasRegions,
      flowersEnabled: spec.flowers.enabled,
      flowersStyle: spec.flowers.style,
      groundMode: spec.ground.mode,
    }
  },
  restoreSlot: snap => {
    const curPreview = hoverPreviewTex
    hoverPreviewTex = undefined
    hoverStashedOriginal = undefined
    if (snap.prevCustom) registry.setCustom(snap.slot, snap.prevCustom, false)
    else registry.resetDefault(snap.slot, false)
    if (curPreview && curPreview !== snap.prevCustom) curPreview.dispose()
    spec = {
      ...spec,
      shading: { ...spec.shading, leafStyle: snap.leafStyle },
      leaves: { ...spec.leaves, atlasCols: snap.atlasCols, atlasRows: snap.atlasRows, atlasRegions: snap.atlasRegions },
      flowers: { ...spec.flowers, enabled: snap.flowersEnabled, style: snap.flowersStyle },
      ground: { ...spec.ground, mode: snap.groundMode },
    }
    panel.sync()
    texSlots.drawSlot(snap.slot, true)
    rebuild(false)
  },
  applyTexture: (slot, tex, label, isPreview, meta) => applyProceduralTexture(slot, tex, label, isPreview, meta),
  openEditor: opts => textureEditor.open(opts),
  onOpen: () => {
    presetLibrary.close()
    textureEditor.close()
  },
  message,
})

const syncTexLibCount = () => { byId('tex-lib-count').textContent = String(textureStore.count) }
textureStore.subscribe(syncTexLibCount)
void textureStore.ready().then(syncTexLibCount)
syncTexLibCount()

const activityLogDrawer = mountActivityLogDrawer({
  triggerButton: byId<HTMLButtonElement>('activity-log-btn'),
  badgeElement: byId('al-badge'),
  onBeforeOpen: () => {
    presetLibrary.close()
    textureLibrary.close()
    textureEditor.close()
  },
  message: (text, err) => message(text, err, false),
})

function openEditorForSlot(slot: EditableTextureSlot) {
  const openNow = () => textureEditor.open(resolveSlotEditorOptions(slot, registry.getCustom(slot), textureStore, spec))
  if (!textureStore.isLoaded) {
    void textureStore.ensureLoaded().finally(openNow)
  } else {
    openNow()
  }
}

byId('tex-editor').onclick = () => {
  activityLogDrawer.close()
  const defaultSlot: EditableTextureSlot = spec.kind === 'conifer' ? 'needle'
    : spec.kind === 'palm' ? 'palm'
      : spec.kind === 'bamboo' ? 'bamboo'
        : spec.kind === 'lotus' ? 'lotusLeaf'
          : spec.kind === 'flowerbed' ? 'blossom'
            : spec.kind === 'grass' ? 'grass'
              : spec.kind === 'fern' ? 'fern' : 'leaf'
  openEditorForSlot(defaultSlot)
}

// 30-step parameter Undo/Redo (Ctrl+Z / Ctrl+Y) when 3D node editor & overlays aren't capturing shortcuts
window.addEventListener('keydown', ev => {
  if (ev.defaultPrevented) return
  const target = ev.target as HTMLElement | null
  if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || (target instanceof HTMLInputElement && !['range', 'checkbox', 'radio', 'button'].includes(target.type)))) return
  if (textureEditor.isOpen() || textureLibrary.isOpen() || presetLibrary.isOpen() || activityLogDrawer.isOpen()) return
  if (!(ev.ctrlKey || ev.metaKey)) return
  const k = ev.key.toLowerCase()
  if (k === 'z' && !ev.shiftKey) {
    if (editor?.enabled && editor.canUndo()) return
    const prev = paramHistory.undo(spec)
    if (prev) {
      ev.preventDefault()
      applySpec(prev, false)
      message('已撤销参数修改')
    }
  } else if (k === 'y' || (k === 'z' && ev.shiftKey)) {
    if (editor?.enabled && editor.canRedo()) return
    const next = paramHistory.redo(spec)
    if (next) {
      ev.preventDefault()
      applySpec(next, false)
      message('已重做参数修改')
    }
  }
})
byId('tex-lib').onclick = () => { activityLogDrawer.close(); textureLibrary.toggle() }

byId('preset-save').onclick = () => { activityLogDrawer.close(); textureLibrary.close(); textureEditor.close(); presetLibrary.open(true) }
byId('preset-lib').onclick = () => { activityLogDrawer.close(); textureLibrary.close(); textureEditor.close(); presetLibrary.toggle() }

// ---- Scene Assembly Studio Live Edit Round-Trip ----------------------------
function syncSceneEditAppearanceUi() {
  if (!activeSceneEdit) return
  const isBroadleaf = spec.kind === 'broadleaf'
  const isWoody = spec.kind === 'broadleaf' || spec.kind === 'conifer' || spec.kind === 'palm'
  const barkWrap = byId('se-bark-wrap')
  const formWrap = byId('se-form-wrap')
  barkWrap.hidden = !isWoody
  formWrap.hidden = !isBroadleaf || (spec.trunk.treeForm !== 'meadow-birch' && activeSceneEdit.treeForm !== 'meadow-birch')
  byId<HTMLSelectElement>('se-bark-select').value = spec.trunk.barkStyle ?? 'default'
  byId<HTMLSelectElement>('se-form-select').value = spec.trunk.treeForm === 'meadow-birch' ? 'meadow-birch' : 'free'
}

byId<HTMLSelectElement>('se-bark-select').onchange = ev => {
  if (!activeSceneEdit) return
  paramHistory.push(spec)
  editor?.clearUndo()
  if (editor) {
    editor.selectedVineStrandId = undefined
    editor.selectedVinePointIdx = undefined
  }
  userDirty = true
  if (registry.isCustom('bark')) registry.resetDefault('bark')
  const val = (ev.target as HTMLSelectElement).value as BarkStyle
  const nextTrunk = { ...spec.trunk }
  if (val === 'default') delete nextTrunk.barkStyle
  else nextTrunk.barkStyle = val
  spec = { ...spec, trunk: nextTrunk }
  panel.sync()
  syncSceneEditAppearanceUi()
  texSlots?.syncThumbnails()
  rebuild(false)
}
byId<HTMLSelectElement>('se-form-select').onchange = ev => {
  if (!activeSceneEdit) return
  const val = (ev.target as HTMLSelectElement).value as TreeForm
  const nextTrunk = { ...spec.trunk }
  if (val === 'free') delete nextTrunk.treeForm
  else nextTrunk.treeForm = val
  spec = { ...spec, trunk: nextTrunk }
  panel.sync()
  syncSceneEditAppearanceUi()
  rebuild(false)
}

function currentSceneAppearancePayload() {
  return {
    barkStyle: spec.trunk.barkStyle ?? null,
    crownStyle: null,
    treeForm: spec.trunk.treeForm === 'meadow-birch' ? ('meadow-birch' as const) : null,
    leafTexture: sceneEditAppearance.leafTexture ?? null,
  }
}

let sceneEditSyncTimer: ReturnType<typeof setTimeout> | undefined
function scheduleSceneEditLiveSync() {
  if (!activeSceneEdit || !sceneEditHydrated) return
  if (sceneEditSyncTimer) clearTimeout(sceneEditSyncTimer)
  const sid = activeSceneEdit.sessionId
  const itemName = activeSceneEdit.itemName
  sceneEditSyncTimer = setTimeout(() => {
    sceneEditSyncTimer = undefined
    void saveSceneEditProgressAsync(sid, {
      treeSpec: deepClone(spec),
      customTextures: captureCustomRegistryTextures(registry),
      itemName,
      ...currentSceneAppearancePayload(),
      committed: false,
    })
  }, 180)
}

let sceneEditReturning = false
async function applySceneEditAndReturn(): Promise<boolean> {
  if (sceneEditParam && !sceneEditHydrated) await lastTextureApplyPromise
  if (!activeSceneEdit || sceneEditReturning) return false
  if (sceneEditSyncTimer) {
    clearTimeout(sceneEditSyncTimer)
    sceneEditSyncTimer = undefined
  }
  sceneEditReturning = true
  const applyBtn = byId<HTMLButtonElement>('scene-edit-apply')
  const prevText = applyBtn.textContent
  applyBtn.disabled = true
  applyBtn.textContent = '正在同步保存…'
  try {
    const customTextures = captureCustomRegistryTextures(registry)
    const saved = await saveSceneEditProgressAsync(activeSceneEdit.sessionId, {
      treeSpec: deepClone(spec),
      customTextures,
      itemName: activeSceneEdit.itemName,
      ...currentSceneAppearancePayload(),
      committed: true,
    })
    if (!saved) {
      message('同步保存失败：浏览器本地存储与 IndexedDB 均不可用或已满，已留在当前页，请先导出 JSON 备份后再试。', true)
      return false
    }
    const target = new URL(activeSceneEdit.returnUrl || './scene.html', location.href)
    target.searchParams.set('applyEdit', activeSceneEdit.sessionId)
    intentionalNavigation = true
    location.href = target.toString()
    return true
  } catch (err) {
    message(`同步保存失败：${err instanceof Error ? err.message : String(err)}`, true)
    return false
  } finally {
    if (!intentionalNavigation) {
      applyBtn.disabled = false
      applyBtn.textContent = prevText
      sceneEditReturning = false
    }
  }
}

function cancelSceneEditAndReturn() {
  const sid = activeSceneEdit?.sessionId ?? sceneEditParam
  if (!sid) return
  if (sceneEditSyncTimer) {
    clearTimeout(sceneEditSyncTimer)
    sceneEditSyncTimer = undefined
  }
  const target = new URL(activeSceneEdit?.returnUrl || './scene.html', location.href)
  target.searchParams.set('resumeEdit', sid)
  intentionalNavigation = true
  location.href = target.toString()
}

byId('scene-edit-apply').onclick = () => { void applySceneEditAndReturn() }
byId('scene-edit-cancel').onclick = cancelSceneEditAndReturn

if (sceneEditParam) {
  lastTextureApplyPromise = (async () => {
    const loaded = await loadSceneEditSessionAsync(sceneEditParam)
    if (!loaded) {
      activeSceneEdit = undefined
      byId('app').classList.remove('has-scene-edit')
      byId('scene-edit-banner').hidden = true
      byId('scene-edit-picks').hidden = true
      syncStudioTop()
      userDirty = false
      await applyBuiltInPresetState(presetId, treeDefaults.get(presetId), true)
      message('未找到对应的场景联调会话，已切回常规树木工作台', true)
      return
    }
    activeSceneEdit = loaded
    userDirty = true
    sceneEditAppearance.barkStyle = loaded.barkStyle
    sceneEditAppearance.crownStyle = loaded.crownStyle
    sceneEditAppearance.treeForm = loaded.treeForm
    sceneEditAppearance.leafTexture = loaded.leafTexture
    sceneEditAppearance.category = loaded.category
    sceneEditAppearance.lighting = loaded.lighting

    byId('app').classList.add('has-scene-edit')
    byId('scene-edit-banner').hidden = false
    byId('scene-edit-picks').hidden = false
    const infoText = document.querySelector('#scene-edit-banner .se-return-text')
    if (infoText) {
      infoText.innerHTML = `正在编辑「${escHtml(loaded.sceneName || '组装场景')}」中的 <strong>${escHtml(loaded.itemName || '')}</strong>`
    }
    syncStudioTop()

    const parsed = resolveAssemblyTreeSpec(parseTreeSpec(loaded.treeSpec), sceneEditAppearance)
    spec = parsed.handles?.length ? deepClone(parsed) : withDefaultHandles(deepClone(parsed))
    initialSceneEditSnapshot = {
      spec: deepClone(spec),
      appearance: { ...sceneEditAppearance },
      lighting: loaded.lighting ?? 'ghibli',
      customTextures: loaded.customTextures ? deepClone(loaded.customTextures) : undefined,
    }
    camera = defaultCameraForPlant(spec)
    const matchPreset = presetIds.find(id => presets[id].kind === spec.kind && presets[id].name === spec.name)
      ?? presetIds.find(id => presets[id].kind === spec.kind)
      ?? presetId
    presetId = matchPreset
    const presetSel = byId<HTMLSelectElement>('preset')
    if (presetSel) presetSel.value = presetId
    setLightingMood(loaded.lighting ?? 'ghibli')
    syncSceneEditAppearanceUi()
    for (const slot of editableTextureSlots) registry.resetDefault(slot)
    if (loaded.customTextures) {
      const decoded = await decodeSavedTextureMap(loaded.customTextures)
      for (const slot of editableTextureSlots) {
        const tex = decoded[slot]
        if (tex) registry.setCustom(slot, tex, true)
      }
      texSlots?.syncThumbnails()
    }
    applySpec(spec, true)
    sceneEditHydrated = true
    message(`已按 1:1 场景外观载入「${loaded.itemName}」，编辑完成后点击上方绿色按钮实时同步`)
  })()
} else {
  void applyBuiltInPresetState(presetId, bootOverride, true)
}

// automation hooks for browser checks
Object.assign(window, {
  __activityLog: {
    store: activityLog,
    open: () => activityLogDrawer.open(),
    close: () => activityLogDrawer.close(),
    entries: () => activityLog.entries(),
    counts: () => activityLog.counts(),
    exportJson: () => activityLog.exportJson(),
    exportText: () => activityLog.exportText(),
    clear: () => activityLog.clear(),
  },
  __studio: {
  get spec() { return spec },
  get stats() { return asset ? { ...asset.stats } : undefined },
  get buildCount() { return buildCount },
  get woodBuildCount() { return woodBuildCount },
  get lighting() { return lighting },
  get wind() { return windEnabled },
  sceneEdit: {
    get active() { return Boolean(activeSceneEdit) },
    get sessionId() { return activeSceneEdit?.sessionId },
    get itemId() { return activeSceneEdit?.itemId },
    get itemName() { return activeSceneEdit?.itemName },
    get appearance() {
      return {
        ...sceneEditAppearance,
        barkStyle: spec.trunk.barkStyle,
        crownStyle: undefined,
        treeForm: spec.trunk.treeForm === 'meadow-birch' ? ('meadow-birch' as const) : undefined,
      }
    },
    setAppearance: (patch: Partial<ScenePlantAppearance>) => {
      Object.assign(sceneEditAppearance, patch)
      spec = resolveAssemblyTreeSpec(spec, patch)
      panel.sync()
      syncSceneEditAppearanceUi()
      texSlots?.syncThumbnails()
      rebuild(false)
    },
    applyAndReturn: () => applySceneEditAndReturn(),
    cancelAndReturn: () => cancelSceneEditAndReturn(),
    ready: () => lastTextureApplyPromise,
  },
  loadedTextures: () => registry.loadedSlots(),
  customTextureNames: () => Object.fromEntries(
    editableTextureSlots.flatMap(s => {
      const c = registry.getCustom(s)
      return c ? [[s, c.name]] : []
    }),
  ),
  presets: {
    store: presetStore,
    open: (focus?: boolean, tab?: PresetLibraryTab) => presetLibrary.open(focus, tab),
    close: () => presetLibrary.close(),
    list: () => presetStore.list<TreeSpec>('tree'),
    saveDefault: () => saveCurrentAsDefaultPreset(),
    resetFactory: () => resetCurrentToFactoryPreset(),
    hasDefaultOverride: (id?: PresetId) => treeDefaults.has(id ?? presetId),
    defaultOverridesReady: () => bootSyncPromise.then(() => lastTextureApplyPromise),
  },
  textures: {
    store: textureStore,
    editor: textureEditor,
    agent: textureEditor.agent,
    library: textureLibrary,
    openEditor: (slot?: EditableTextureSlot) => (slot ? openEditorForSlot(slot) : textureEditor.open({})),
    closeEditor: () => textureEditor.close(),
    openLibrary: (tab?: 'mine' | 'templates') => textureLibrary.open(tab),
    closeLibrary: () => textureLibrary.close(),
  },
  set(patch: (s: TreeSpec) => TreeSpec) { userDirty = true; applySpec(patch(spec), false) },
  handleScreen: (id: number) => editor?.screenPosition(id),
  selectedHandleId: () => editor?.selectedId,
  hoveredHandleId: () => editor?.hoveredHandleId,
  pickHandlesAt: (x: number, y: number) => editor?.pickHandlesAtClient(x, y).map(h => ({ id: h.id, camDist: h.camDist })) ?? [],
  setCamera: (x: number, y: number, z: number, tx?: number, ty?: number, tz?: number) => {
    viewer?.camera.position.set(x, y, z)
    if (tx !== undefined && ty !== undefined && tz !== undefined) viewer?.controls.target.set(tx, ty, tz)
    viewer?.controls.update()
    viewer?.camera.updateMatrixWorld(true)
  },
  setEditMode: (on: boolean) => editUi?.setEnabled(on),
  setEditSubMode: (sub: EditSubMode) => { editor?.setSubMode(sub); editUi?.sync() },
  selectBranch: (id: number | undefined) => editor?.selectBranch(id),
  selectedBranch: () => editor?.getSelectedBranchInfo(),
  branchScreen: (id: number, t?: number) => editor?.branchScreen(id, t),
  gizmoScreen: (target: GizmoKind | 'root' | `spline-${number}`) => editor?.gizmoScreen(target),
  normalCenterScreen: () => editor?.normalCenterScreen(),
  setNormalTool: (tool: NormalTool) => { editor?.setNormalTool(tool); editUi?.sync() },
  setNormalDebugColor: (on: boolean) => { editor?.setNormalDebugColor(on); editUi?.sync() },
  setShowNormalVectors: (on: boolean) => { editor?.setShowNormalVectors(on); editUi?.sync() },
  setBarkClay: (on: boolean) => { barkClayView.uBarkClay.value = on ? 1 : 0 },
  undoEdit: () => editor?.undo() ?? false,
  extent() {
    const pts = asset?.skeleton.branches.flatMap(b => b.points) ?? []
    return { minX: Math.min(...pts.map(p => p.x)), maxX: Math.max(...pts.map(p => p.x)), maxY: Math.max(...pts.map(p => p.y)), minY: Math.min(...pts.map(p => p.y)) }
  },
  setWind: (on: boolean) => { windBtn.setAttribute('aria-pressed', String(on)); viewer?.setWind(on) },
  setLighting: (mood: LightingPreset) => setLightingMood(mood),
  setView: (next: View) => {
    view = next
    asset?.display(view)
    viewer?.refreshShadows()
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === next))
  },
  setCameraPreset: (cam: Camera) => {
    camera = cam
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-camera]')) b.setAttribute('aria-pressed', String(b.dataset.camera === cam))
    viewer?.frame(cam)
  },
  listPresets: () => presetIds.map(id => ({ id, name: presets[id].name, kind: presets[id].kind, ecoCategory: classifyPresetId(id) })),
  inferPresetEcoCategory: (p: SavedPreset) => inferSavedPresetEcoCategory(p),
  loadPreset: (id: PresetId, seed?: number) => {
    if (!(presetIds as readonly string[]).includes(id)) throw new Error('未知预设 ID: ' + id)
    activeCustomId = undefined
    presetLibrary.setActiveId(undefined)
    presetId = id
    byId<HTMLSelectElement>('preset').value = id
    userDirty = true
    vineHostState.errorBanner = undefined
    const nextSpec = withDefaultHandles(presetSpec(id, seed))
    camera = defaultCameraForPlant(nextSpec)
    applySpec(nextSpec, true)
  },
  setParam: (path: string, value: unknown) => {
    applyStudioParam(path, value, true)
    panel.sync()
    if (pending || woodPending) {
      cancelAnimationFrame(frame)
      cancelAnimationFrame(woodFrame)
      rebuild(false)
    } else if (!asset?.applyLiveParam(path, spec)) {
      rebuild(false)
    }
  },
  importVineHostGlb: async (buffer: ArrayBuffer | Uint8Array, filename: string) => {
    const ab = buffer instanceof Uint8Array
      ? buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer
      : buffer
    const res = await importStudioGlbHost(ab, filename)
    return { filename, meshCount: res.meshCount, triangleCount: res.triangleCount, warnings: res.warnings }
  },
  setVineIncludeHostExport: (on: boolean) => {
    vineHostState.includeHostInExport = Boolean(on)
    syncVineHostUi()
  },
  get vineHost() {
    const info = resolveStudioVineBuildOpts(spec)
    return {
      hostKind: spec.vine?.hostKind,
      customFilename: vineHostState.customFilename,
      hasCustomHost: Boolean(vineHostState.customIndex),
      includeHostInExport: vineHostState.includeHostInExport,
      statusText: info.statusText,
    }
  },
  setLod: (opts: { level?: number; targetTriangles?: number }) => {
    userDirty = true
    if (typeof opts.targetTriangles === 'number' && opts.targetTriangles > 0) {
      const solved = solveForTriangleBudget(spec, effectiveTextures(), opts.targetTriangles, resolveStudioVineBuildOpts(spec).buildOpts)
      spec = { ...spec, optimize: solved.optimize }
      panel.sync()
      if (!remeshOptimizeOnly(true)) rebuild(false)
      return solved
    }
    const lv = typeof opts.level === 'number' ? opts.level : 0
    spec = { ...spec, optimize: optimizeAt(lv, spec.optimize.targetTriangles) }
    panel.sync()
    if (!remeshOptimizeOnly(true)) rebuild(false)
    return { optimize: spec.optimize, triangles: asset?.stats.triangles ?? 0 }
  },
  snapshotCanvas: (opts?: { transparent?: boolean }) => captureStudioPng(Boolean(opts?.transparent)),
  snapshotTransparentCanvas: () => captureStudioPng(true),
  exportGlbBase64: async (opts?: Parameters<NonNullable<typeof asset>['exportGlb']>[0] & { asRawFbx?: boolean; keepPreviewHarvestState?: boolean }) => {
    const root = getExportRoot()
    if (!root) throw new Error('当前没有可导出的树木模型')
    const savedHarvested = !opts?.keepPreviewHarvestState
      ? listCropHarvestFruits(asset?.group).filter(f => f.harvested).map(f => f.index)
      : []
    if (savedHarvested.length > 0 && asset) {
      updateCropHarvestFruits(asset.group, { resetAll: true })
    }
    const resume = growthUi?.suspendForExport()
    try {
      const isPickedFruit = opts?.stageExportMode === 'picked-fruit'
      const wantGrowth = !isPickedFruit && Boolean(opts?.exportGrowthAnimation || opts?.stageExportMode === 'multi-clip' || opts?.stageExportMode === 'transition')
      const mergedOpts: ExportGlbOptions | undefined = wantGrowth && !opts?.growthBakeProvider && asset
        ? {
            ...opts,
            exportGrowthAnimation: true,
            growthSpec: opts?.growthSpec ? parseGrowthSpec(opts.growthSpec) : growthUi?.getSpec(),
            growthBakeProvider: (_r: Object3D, keyframes: number, gSpec: GrowthAnimSpec, expOpts?: ExportGlbOptions) => {
              const rig = createPlantGrowthRig(asset!.group, { spec, skeleton: asset!.skeleton })
              const isStaged = expOpts?.stageExportMode === 'multi-clip' || expOpts?.stageExportMode === 'transition' || gSpec.preset === 'farm-stages'
              if (isStaged) {
                const fromS = expOpts?.fromStage !== undefined ? resolveFarmStageIndex(expOpts.fromStage, 0) : (gSpec.fromStage ?? 0)
                const toS = expOpts?.toStage !== undefined ? resolveFarmStageIndex(expOpts.toStage, 5) : (gSpec.toStage ?? 5)
                const effMode: 'multi-clip' | 'transition' = expOpts?.stageExportMode === 'transition'
                  ? 'transition'
                  : expOpts?.stageExportMode === 'multi-clip'
                    ? 'multi-clip'
                    : (Math.abs(fromS) < 1e-4 && Math.abs(toS - 5) < 1e-4 ? 'multi-clip' : 'transition')
                const sb = rig.bakeStageAnimations(gSpec, {
                  mode: effMode,
                  fromStage: fromS,
                  toStage: toS,
                  keyframesPerStage: expOpts?.keyframesPerStage,
                  keyframes: Math.max(5, keyframes + 1),
                })
                if (sb.meshDeltas.size === 0 || sb.targetNames.length === 0) return undefined
                return {
                  meshDeltas: sb.meshDeltas,
                  targetNames: sb.targetNames,
                  duration: sb.duration,
                  clipName: sb.clipName,
                  clips: sb.clips,
                }
              }
              const baked = rig.bakeMorphTargets(gSpec, keyframes, undefined, {
                adaptiveKeyframes: Boolean(opts?.growthAdaptiveKeyframes),
              })
              if (baked.length === 0) return undefined
              const meshDeltas = new Map<Mesh, Float32Array[]>()
              for (const b of baked) meshDeltas.set(b.mesh, b.deltas)
              return {
                meshDeltas,
                targetNames: baked[0].targetNames,
                sampleFractions: baked[0].sampleFractions,
                duration: gSpec.duration,
                clipName: 'PlantGrowth',
              }
            },
          }
        : opts

      const baseSlug = isPickedFruit
        ? `${fileName()}-picked-fruit`
        : `${fileName()}${opts?.mode === 'merged' ? '-merged' : ''}${wantGrowth ? '-growth' : ''}`
      const harvestFruitsMeta = listCropHarvestFruits(asset?.group)

      if (opts?.stageExportMode === 'stage-pack-zip') {
        const pack = await exportStagePackZipBundle(root, fileName(), mergedOpts)
        const zipBlob = pack.toZipBlob()
        const base64 = await blobToBase64(zipBlob)
        return {
          base64,
          bytes: zipBlob.size,
          filename: pack.primaryFilename,
          animationCount: pack.animationCount ?? 0,
          animationNames: pack.animationNames ?? [],
          files: pack.files.map(f => f.path),
          ...(harvestFruitsMeta.length > 0 ? { harvestFruits: harvestFruitsMeta } : {}),
        }
      }

      if (opts?.exportFormat === 'fbx' || opts?.exportFormat === 'gltf-split') {
        const bundle = opts.exportFormat === 'fbx'
          ? await exportFbxBundle(root, baseSlug, mergedOpts)
          : await exportSplitGltfBundle(root, baseSlug, mergedOpts)
        if (opts.exportFormat === 'fbx' && opts.asRawFbx) {
          const fbxFile = bundle.files.find(f => f.path === bundle.primaryFilename) ?? bundle.files[0]
          const fbxBlob = new Blob([fbxFile.data as unknown as BlobPart], { type: 'application/octet-stream' })
          const base64 = await blobToBase64(fbxBlob)
          return {
            base64,
            bytes: fbxBlob.size,
            filename: bundle.primaryFilename,
            animationCount: bundle.animationCount ?? 0,
            animationNames: bundle.animationNames ?? [],
            ...(bundle.boneNames ? { boneNames: bundle.boneNames } : {}),
            ...(harvestFruitsMeta.length > 0 ? { harvestFruits: harvestFruitsMeta } : {}),
            textureFiles: bundle.textureFiles,
          }
        }
        const zipBlob = bundle.toZipBlob()
        const base64 = await blobToBase64(zipBlob)
        return {
          base64,
          bytes: zipBlob.size,
          filename: `${baseSlug}-${opts.exportFormat === 'fbx' ? 'fbx-tex' : 'gltf-tex'}.zip`,
          animationCount: bundle.animationCount ?? 0,
          animationNames: bundle.animationNames ?? [],
          ...(bundle.boneNames ? { boneNames: bundle.boneNames } : {}),
          ...(harvestFruitsMeta.length > 0 ? { harvestFruits: harvestFruitsMeta } : {}),
          files: bundle.files.map(f => f.path),
        }
      }

      const blob = await exportGlb(root, mergedOpts)
      const base64 = await blobToBase64(blob)
      return {
        base64,
        bytes: blob.size,
        filename: `${baseSlug}.glb`,
        ...(wantGrowth && harvestFruitsMeta.length > 0 ? { boneNames: ['Root', ...harvestFruitsMeta.map(f => f.boneName)] } : {}),
        ...(harvestFruitsMeta.length > 0 ? { harvestFruits: harvestFruitsMeta } : {}),
      }
    } finally {
      resume?.()
      if (savedHarvested.length > 0 && asset) {
        updateCropHarvestFruits(asset.group, { harvest: savedHarvested })
        growthUi?.syncHarvestFruits()
        viewer?.refreshShadows()
      }
    }
  },
  openGrowth: (autoPlay = true) => { growthUi?.open(autoPlay) },
  closeGrowth: () => { growthUi?.close() },
  setGrowthProgress: (p: number) => {
    if (growthUi && !growthUi.isOpen()) growthUi.open(false)
    growthUi?.pause()
    growthUi?.setProgress(p)
  },
  setGrowthPreset: (preset: GrowthPresetId, autoReplay = false) => {
    if (growthUi && !growthUi.isOpen()) growthUi.open(false)
    growthUi?.setPreset(preset, autoReplay)
  },
  getGrowthState: () => ({
    open: growthUi?.isOpen() ?? false,
    playing: growthUi?.isPlaying() ?? false,
    progress: growthUi?.getProgress() ?? 1,
    stage: growthUi?.getStage() ?? 4,
    spec: growthUi?.getSpec(),
    playback: growthUi?.getPlaybackOptions(),
    rigMeshes: growthRig?.meshCount ?? 0,
    ...(spec.kind === 'crop' ? { harvestFruits: listCropHarvestFruits(asset?.group) } : {}),
  }),
  listHarvestFruits: () => listCropHarvestFruits(asset?.group),
  growthControl: (cmd?: {
    action?: 'inspect' | 'open' | 'close' | 'play' | 'pause' | 'replay' | 'seek' | 'configure' | 'probe' | 'probe-stages'
    progress?: number
    stage?: number | string
    fromStage?: number | string
    toStage?: number | string
    preset?: GrowthPresetId
    params?: Partial<GrowthAnimSpec>
    loop?: boolean
    pingPong?: boolean
    speed?: number
    autoPlay?: boolean
    probeSamples?: number
    probeStages?: boolean
    harvestFruits?: (number | string)[]
    restoreFruits?: (number | string)[]
    harvestAllFruits?: boolean
    resetHarvestFruits?: boolean
  }) => {
    const c = cmd ?? {}
    const act = c.action ?? 'inspect'
    if (
      asset && (
        Array.isArray(c.harvestFruits)
        || Array.isArray(c.restoreFruits)
        || Boolean(c.harvestAllFruits)
        || Boolean(c.resetHarvestFruits)
      )
    ) {
      updateCropHarvestFruits(asset.group, {
        harvest: c.harvestFruits,
        restore: c.restoreFruits,
        harvestAll: Boolean(c.harvestAllFruits),
        resetAll: Boolean(c.resetHarvestFruits),
      })
      growthUi?.syncHarvestFruits()
      viewer?.refreshShadows()
    }
    if (growthUi) {
      if (c.preset) {
        growthUi.setPreset(c.preset, false)
      }
      if (c.fromStage !== undefined || c.toStage !== undefined) {
        const cur = growthUi.getSpec()
        growthUi.setStageRange(
          c.fromStage ?? cur.fromStage ?? 0,
          c.toStage ?? cur.toStage ?? 5,
          false,
        )
      }
      if (c.params && typeof c.params === 'object') {
        growthUi.setSpecPatch(c.params)
      }
      if (c.loop !== undefined || c.pingPong !== undefined || c.speed !== undefined) {
        growthUi.setPlaybackOptions({ loop: c.loop, pingPong: c.pingPong, speed: c.speed })
      }
      if (act === 'open') {
        growthUi.open(c.autoPlay ?? (typeof c.progress !== 'number' && c.stage === undefined))
      } else if (act === 'close') {
        growthUi.close()
      } else if (act === 'replay') {
        growthUi.replay()
      } else if (act === 'play') {
        growthUi.play(false)
      } else if (act === 'pause') {
        growthUi.pause()
      } else if (act === 'seek') {
        if (c.stage !== undefined) {
          growthUi.setStage(c.stage)
        } else {
          if (!growthUi.isOpen()) growthUi.open(false)
          growthUi.pause()
          growthUi.setProgress(typeof c.progress === 'number' ? c.progress : growthUi.getProgress())
        }
      }
      if (c.stage !== undefined && act !== 'seek' && act !== 'close') {
        growthUi.setStage(c.stage)
      } else if (typeof c.progress === 'number' && act !== 'seek' && act !== 'close') {
        if (!growthUi.isOpen()) growthUi.open(false)
        if (act !== 'play' && act !== 'replay') growthUi.pause()
        growthUi.setProgress(c.progress)
      }
    }
    const rig = ensureGrowthRig()
    const activeSpec = growthUi?.getSpec() ?? parseGrowthSpec({ ...(c.preset ? { preset: c.preset } : {}), ...(c.params ?? {}) }) ?? defaultGrowthSpec()
    const wantProbe = act === 'probe' || typeof c.probeSamples === 'number'
    const probe = wantProbe && rig ? rig.probe(activeSpec, c.probeSamples ?? 9) : undefined
    const wantStageProbe = act === 'probe-stages' || Boolean(c.probeStages) || (act === 'probe' && activeSpec.preset === 'farm-stages')
    const stageProbe = wantStageProbe && rig ? rig.probeStages(activeSpec) : undefined
    const harvestFruits = spec.kind === 'crop' ? listCropHarvestFruits(asset?.group) : undefined
    return {
      open: growthUi?.isOpen() ?? false,
      playing: growthUi?.isPlaying() ?? false,
      progress: growthUi?.getProgress() ?? 1,
      stage: growthUi?.getStage() ?? 4,
      stages: FARM_STAGES.map(s => ({ index: s.index, id: s.id, label: s.label, enLabel: s.enLabel, clipSlug: s.clipSlug })),
      spec: activeSpec,
      playback: growthUi?.getPlaybackOptions() ?? { loop: true, pingPong: false, speed: 1 },
      rigMeshes: rig?.meshCount ?? 0,
      presets: [...growthPresetIds],
      ...(harvestFruits ? { harvestFruits } : {}),
      ...(probe ? { probe } : {}),
      ...(stageProbe ? { stageProbe } : {}),
    }
  },
  textureDataUrl: (slot: AllTextureSlot) => (registry.get(slot).image as HTMLCanvasElement).toDataURL('image/png'),
} })

mountDesktopToolbarBadge('header.bar nav', msg => message(msg))
