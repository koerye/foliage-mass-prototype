// Shared 3D Export Options popover for Classic Tree Studio, AI Mode, Scene Assembly, and Rock Studio.
// Supports:
// - 3 Output formats: GLB (single embedded file) / glTF + TEX (split model + PNGs) / FBX + TEX (FBX 7.4 Binary + PNGs)
// - Auto-baking default procedural bark (BaseColor + Normal PNG) & sculpted bark (Normal + AO PNG)
// - Auto-baking modeled 3D grass blades into lightweight 64x256 gradient PNG + clear COLOR_0 guidance
// - Merged vs Separate hierarchy, decoration stripping, bark moss vertex bake, and Wind UV1
import type { Object3D } from 'three'
import { zipSync } from 'three/addons/libs/fflate.module.js'
import {
  exportFbxBundle, exportSplitGltfBundle, exportStagePackZipBundle, extractStandaloneBarkBakePngsAsync, inspectGlbExport,
  type BakeResolution, type ExportFileFormat, type ExportGlbOptions,
} from '../export-glb'
import {
  FARM_STAGES, GROWTH_PRESETS, listCropHarvestFruits, type GrowthAnimSpec, type StageExportMode,
} from '../tree/growth'
import type { NormalMapConvention } from '../tree/wood-weld'
import type { LightingPreset } from '../viewport'
import { activityLog } from './activity-log'
import {
  BLENDER_ADDON_DOWNLOAD_URL, extractBlenderLookdevProfile, fetchBlenderBridgeStatus,
  formatBlenderSendSuccess, installBlenderBridgeAddon, sendBlobToBlender, sendBundleToBlender,
  updateBlenderBridgeConfig,
  type BlenderBridgeStatus, type BlenderRenderMode, type BlenderSendOptions, type BlenderSendResult,
} from './blender-bridge'
import { getDesktopApi, tryDesktopSaveBundle } from './desktop-bridge'

export interface GlbExportHost {
  triggerButton: HTMLButtonElement
  getRoot(): Object3D | undefined
  exportBlob(options: ExportGlbOptions): Promise<Blob>
  /** Optional multi-LOD builder for one-click LOD0..LOD3 ZIP packaging. */
  exportLodGlb?: (lodLevel: 0 | 1 | 2 | 3, options: ExportGlbOptions) => Promise<Blob>
  getFilename(options: ExportGlbOptions): string
  /** Optional active studio lighting mood so Blender Lookdev mode matches key/fill/sky lighting. */
  getLightingPreset?: () => LightingPreset
  saveBlob(blob: Blob, filename: string): void
  message(text: unknown, error?: boolean): void
  emptyMessage?: string
  /** Optional hook run right before inspecting / exporting (e.g. flushing lazy vertex colors or resetting growth preview to rest pose). */
  onBeforeExport?: () => void
  /** Optional hook run after export completes (e.g. restoring scrubbed growth preview frame). */
  onAfterExport?: () => void
  /** Optional Plant Growth Animation export hook (enabled in Tree Studio & Scene Assembly). */
  getGrowthExport?: () => {
    spec: GrowthAnimSpec
    active?: boolean
    label?: string
    bakeProvider?: ExportGlbOptions['growthBakeProvider']
  } | undefined
}

const fmt = new Intl.NumberFormat('zh-CN')
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const formatNotes: Record<ExportFileFormat, string> = {
  glb: '单文件二进制 .glb（贴图全部内嵌，适合快速预览与通用传输）',
  'gltf-split': '拆分导出 .gltf + .bin + textures/*.png（独立可编辑 PNG 贴图目录）',
  fbx: '标准 FBX 7.4 Binary (.fbx) + textures/*.png（原生兼容 Blender / UE / Unity / Maya）',
}

export function bindGlbExportPopover(host: GlbExportHost) {
  let exportFormat: ExportFileFormat = 'glb'

  const pop = document.createElement('div')
  pop.className = 'glb-popover'
  pop.id = 'glb-export-popover'
  pop.setAttribute('role', 'dialog')
  pop.setAttribute('aria-label', '导出模型与贴图设置')
  pop.hidden = true
  pop.innerHTML = `
    <div class="glb-pop-head">
      <b>导出模型与贴图设置</b>
      <button type="button" class="glb-pop-close" id="glb-pop-close" title="关闭">✕</button>
    </div>
    <div class="glb-fmt-tabs" role="tablist" aria-label="导出格式">
      <button type="button" data-exp-fmt="glb" aria-pressed="true">GLB 单文件</button>
      <button type="button" data-exp-fmt="gltf-split" aria-pressed="false">glTF + 贴图</button>
      <button type="button" data-exp-fmt="fbx" aria-pressed="false">FBX + TEX</button>
    </div>
    <div class="glb-fmt-note" id="glb-fmt-note">${esc(formatNotes.glb)}</div>
    <div class="glb-pop-opts">
      <label class="glb-opt-row">
        <input type="checkbox" id="glb-opt-merged" checked>
        <div>
          <b>1. 整体合并导出（材质分明）</b>
          <span>合为单个网格，保留独立命名材质槽：树干、树叶、花朵、草或其他网格体</span>
        </div>
      </label>
      <label class="glb-opt-row">
        <input type="checkbox" id="glb-opt-separate">
        <div>
          <b>2. 不合并</b>
          <span>保留原始多部件与各子网格体独立层级结构</span>
        </div>
      </label>
      <label class="glb-opt-row is-sep">
        <input type="checkbox" id="glb-opt-no-decor">
        <div>
          <b>3. 去除装饰类网格体</b>
          <span>剔除根部草丛、石头、飘落花瓣 / 粒子等非主体装饰网格</span>
        </div>
      </label>
      <label class="glb-opt-row">
        <input type="checkbox" id="glb-opt-bake-moss" checked>
        <div>
          <b>4. 烘焙 3D 朝上青苔与根部阴影</b>
          <span>将 3D 世界空间朝上青苔与盘根接地阴影写入木质顶点色，外部引擎无须自定义 Shader 即可还原</span>
        </div>
      </label>
      <div class="glb-opt-row" id="glb-opt-bake-normal-row">
        <input type="checkbox" id="glb-opt-bake-normal" checked>
        <div>
          <label for="glb-opt-bake-normal"><b>5. 自动烘焙树皮纹理与法线贴图</b></label>
          <span id="glb-opt-bake-normal-desc">默认程序树皮自动烘焙无缝 BaseColor + Normal PNG；开启雕刻的树干同步烘焙高模法线与 AO</span>
          <div class="glb-bake-sub">
            <select id="glb-opt-bake-size" title="树皮 BaseColor / 法线 / AO 烘焙分辨率">
              <option value="512" selected>512²</option>
              <option value="1024">1024²</option>
              <option value="2048">2048²</option>
            </select>
            <select id="glb-opt-bake-conv" title="法线贴图绿通道约定（glTF 2.0 / Blender / Unity 推荐 OpenGL +Y；DirectX -Y 供 Unreal / 3dsMax）">
              <option value="opengl" selected>OpenGL (+Y)</option>
              <option value="directx">DirectX (-Y · UE)</option>
            </select>
            <button type="button" id="glb-opt-bake-download" title="单独导出烘焙的树皮 BaseColor / 法线 / AO PNG">↓ 树皮贴图 PNG</button>
          </div>
        </div>
      </div>
      <label class="glb-opt-row" id="glb-opt-grass-row">
        <input type="checkbox" id="glb-opt-bake-grass" checked>
        <div>
          <b>6. 烘焙实体 3D 草叶渐变贴图（64×256 PNG）</b>
          <span>实体 3D 草默认使用顶点色（COLOR_0）；勾选后自动生成轻量叶脉渐变 BaseColor 贴图，兼容不读顶点色的查看器与引擎</span>
        </div>
      </label>
      <label class="glb-opt-row">
        <input type="checkbox" id="glb-opt-wind-uv">
        <div>
          <b>7. 导出引擎风动权重 (UV1 / TEXCOORD_1)</b>
          <span>写入 Unity / UE 可直接读取的标准 UV1 通道（X = 高度摇曳权重，Y = 叶缘 / 枝梢颤动权重）</span>
        </div>
      </label>
      ${host.getGrowthExport ? `
      <div class="glb-opt-row is-sep" id="glb-opt-growth-row">
        <input type="checkbox" id="glb-opt-growth" checked>
        <div>
          <label for="glb-opt-growth"><b>8. 导出植物生长动画 / 农场阶段模型</b></label>
          <span id="glb-opt-growth-desc">自动绑定 Root 根骨骼蒙皮 + 形态键与动画轨道（GLB / glTF / FBX 全格式支持），Unreal / Unity / Blender 导入即播</span>
          <div class="glb-bake-sub" style="flex-wrap:wrap;gap:6px">
            <select id="glb-opt-stage-mode" title="选择连续生长动画、农场六阶段多动画栈、自由区间跃迁、单阶段静态网格或全阶段 ZIP 资产包">
              <option value="continuous">标准连续生长 (0%→100%)</option>
              <option value="multi-clip">🌾 全阶段多动画栈 (单文件含 6 段动画)</option>
              <option value="transition">🔀 自由阶段跃迁 (阶段 A → 阶段 B)</option>
              <option value="static-stage">🪴 单阶段静态模型 (无骨骼纯静态网格)</option>
              <option value="picked-fruit">🍎 单独导出采摘果实 (原点居中掉落物静态网格)</option>
              <option value="stage-pack-zip">📦 全阶段独立资产包 (.zip 含发芽~枯萎)</option>
            </select>
            <select id="glb-opt-growth-frames" title="形态键关键帧采样密度（帧数越高弹性过冲越丝滑，文件略增大）">
              <option value="8">8 帧 · 轻量</option>
              <option value="12" selected>12 帧 · 推荐</option>
              <option value="16">16 帧 · 丝滑</option>
            </select>
            <span id="glb-opt-growth-badge" style="font-size:11px;color:#2f6b47;font-weight:600"></span>
          </div>
          <div class="glb-bake-sub" id="glb-opt-stage-sub" hidden style="margin-top:5px;flex-wrap:wrap;gap:6px">
            <span id="glb-opt-stage-range-wrap" style="display:inline-flex;align-items:center;gap:4px;font-size:11.5px">
              <span>起点</span>
              <select id="glb-opt-stage-from">
                ${FARM_STAGES.map(st => `<option value="${st.index}" ${st.index === 0 ? 'selected' : ''}>${st.index}·${st.icon}${st.label}</option>`).join('')}
              </select>
              <span>→ 终点</span>
              <select id="glb-opt-stage-to">
                ${FARM_STAGES.map(st => `<option value="${st.index}" ${st.index === 5 ? 'selected' : ''}>${st.index}·${st.icon}${st.label}</option>`).join('')}
              </select>
            </span>
            <span id="glb-opt-stage-static-wrap" hidden style="display:inline-flex;align-items:center;gap:4px;font-size:11.5px">
              <span>导出阶段</span>
              <select id="glb-opt-stage-static">
                ${FARM_STAGES.map(st => `<option value="${st.index}" ${st.index === 4 ? 'selected' : ''}>${st.index}·${st.icon}${st.label} (${st.enLabel})</option>`).join('')}
              </select>
            </span>
            <label id="glb-opt-stage-pack-wrap" hidden style="display:inline-flex;align-items:center;gap:4px;font-size:11.5px;cursor:pointer">
              <input type="checkbox" id="glb-opt-stage-pack-anim" checked>
              <span>每阶段带跃迁生长动画（取消则为 5 个纯静态阶段模型）</span>
            </label>
          </div>
        </div>
      </div>` : ''}
    </div>
    <div class="glb-pop-preview" id="glb-opt-summary"></div>
    <div class="glb-blender-bar" id="glb-blender-bar">
      <div class="glb-blender-head">
        <span class="bl-status-pill" id="bl-status-pill"><span class="bl-dot is-idle" aria-hidden="true"></span><span id="bl-status-text">Blender 桥接：检测中…</span></span>
        <div class="glb-blender-mini-btns">
          <button type="button" id="bl-refresh-btn" title="重新检测本机 Blender 实时桥接状态">↻</button>
          <button type="button" id="bl-toggle-cfg" aria-expanded="false" title="展开/收起 Blender 桥接端口、路径与插件安装设置">⚙ 桥接设置</button>
        </div>
      </div>
      <div class="bl-mode-row" role="group" aria-label="Blender 导出渲染模式">
        <button type="button" data-bl-mode="raw" aria-pressed="false" title="纯模型与原生材质导入，不改动 Blender 材质节点、灯光和渲染设置">无添加导出</button>
        <button type="button" data-bl-mode="lookdev" aria-pressed="true" title="自动设置 Blender 风格化材质节点（修复双面叶卡背面发黑、透光、去纸片边）与同款灯光渲染">✨ 还原渲染（材质+灯光）</button>
      </div>
      <div class="bl-mode-note" id="bl-mode-note">还原渲染：自动修复双面叶卡背面变暗与纸片边，并匹配资产器风格化材质、灯光与渲染设置</div>
      <div class="glb-blender-cfg" id="bl-settings" hidden>
        <div class="bl-cfg-grid">
          <label><span>端口</span><input type="number" id="bl-port" min="1024" max="65535" value="27895"></label>
          <label><span>集合名</span><input type="text" id="bl-collection" value="VegetationStudio" maxlength="64"></label>
        </div>
        <div class="bl-cfg-checks">
          <label><input type="checkbox" id="bl-replace" checked> 同名资产覆盖替换</label>
          <label><input type="checkbox" id="bl-preserve" checked> 保留已摆位姿</label>
          <label><input type="checkbox" id="bl-frame" checked> 导入后自动聚焦</label>
          <label><input type="checkbox" id="bl-autolaunch" checked> 未运行时自动启动</label>
        </div>
        <div class="bl-cfg-checks bl-lookdev-checks" id="bl-lookdev-checks">
          <label title="将叶片/花朵/树皮/石头升级为资产器同款风格化着色节点（修复双面法线反转黑块、补透光与色块保真）"><input type="checkbox" id="bl-setup-mats" checked> 匹配风格化材质节点</label>
          <label title="在独立集合配置资产器同款太阳主光、冷暖补光、半球天空世界、色彩管理与 EEVEE Next 渲染"><input type="checkbox" id="bl-setup-light" checked> 匹配灯光与渲染设置</label>
          <label title="在视角接近平行于叶卡平面时柔和淡出极窄纸片穿插边"><input type="checkbox" id="bl-grazing-fade" checked> 削弱极窄纸片边</label>
        </div>
        <div class="bl-cfg-path">
          <input type="text" id="bl-path" placeholder="Blender 路径（留空自动检测本机 blender.exe）">
          <button type="button" id="bl-pick-exe" hidden title="通过系统文件选择器指定 blender.exe">浏览</button>
          <button type="button" id="bl-save-cfg">保存</button>
        </div>
        <div class="bl-cfg-actions">
          <button type="button" id="bl-install-addon" title="自动将 vegetation_studio_bridge.py 复制到 Blender 用户插件目录">安装 Blender 插件</button>
          <a class="bl-dl-link" id="bl-download-addon" href="${BLENDER_ADDON_DOWNLOAD_URL}" download="vegetation_studio_bridge.py" title="下载单文件 Python 插件（在 Blender 偏好设置 → 插件中手动安装）">↓ 下载 .py</a>
        </div>
        <div class="bl-cfg-feedback" id="bl-feedback" hidden></div>
      </div>
    </div>
    <div class="glb-pop-foot">
      <button type="button" id="glb-pop-cancel">取消</button>
      ${host.exportLodGlb ? '<button type="button" class="secondary" id="glb-opt-lod-zip" title="按当前导出勾选配置，一键依次构建并打包导出 LOD0~LOD3 四个 GLB 文件">📦 多档 LOD</button>' : ''}
      <button type="button" class="blender-btn" id="glb-opt-blender" title="按当前导出配置直接推送到 Blender 界面（已开插件则实时热推送，未运行则自动启动 Blender）"><span class="bl-dot is-idle" aria-hidden="true"></span>发到 Blender</button>
      <button type="button" class="primary" id="glb-opt-confirm">确认导出 GLB</button>
    </div>`
  document.body.append(pop)

  const fmtNoteEl = pop.querySelector<HTMLElement>('#glb-fmt-note')!
  const mergedCb = pop.querySelector<HTMLInputElement>('#glb-opt-merged')!
  const separateCb = pop.querySelector<HTMLInputElement>('#glb-opt-separate')!
  const noDecorCb = pop.querySelector<HTMLInputElement>('#glb-opt-no-decor')!
  const bakeMossCb = pop.querySelector<HTMLInputElement>('#glb-opt-bake-moss')!
  const bakeNormalRow = pop.querySelector<HTMLElement>('#glb-opt-bake-normal-row')!
  const bakeNormalDescEl = pop.querySelector<HTMLElement>('#glb-opt-bake-normal-desc')!
  const bakeNormalCb = pop.querySelector<HTMLInputElement>('#glb-opt-bake-normal')!
  let userWantedBakeNormal = bakeNormalCb.checked
  const bakeSizeSel = pop.querySelector<HTMLSelectElement>('#glb-opt-bake-size')!
  const bakeConvSel = pop.querySelector<HTMLSelectElement>('#glb-opt-bake-conv')!
  const bakeDlBtn = pop.querySelector<HTMLButtonElement>('#glb-opt-bake-download')!
  const bakeGrassCb = pop.querySelector<HTMLInputElement>('#glb-opt-bake-grass')!
  const windUvCb = pop.querySelector<HTMLInputElement>('#glb-opt-wind-uv')!
  const growthRow = pop.querySelector<HTMLElement>('#glb-opt-growth-row')
  const growthCb = pop.querySelector<HTMLInputElement>('#glb-opt-growth')
  const growthDescEl = pop.querySelector<HTMLElement>('#glb-opt-growth-desc')
  const growthFramesSel = pop.querySelector<HTMLSelectElement>('#glb-opt-growth-frames')
  const growthBadgeEl = pop.querySelector<HTMLElement>('#glb-opt-growth-badge')
  const stageModeSel = pop.querySelector<HTMLSelectElement>('#glb-opt-stage-mode')
  const stageSubEl = pop.querySelector<HTMLElement>('#glb-opt-stage-sub')
  const stageRangeWrap = pop.querySelector<HTMLElement>('#glb-opt-stage-range-wrap')
  const stageFromSel = pop.querySelector<HTMLSelectElement>('#glb-opt-stage-from')
  const stageToSel = pop.querySelector<HTMLSelectElement>('#glb-opt-stage-to')
  const stageStaticWrap = pop.querySelector<HTMLElement>('#glb-opt-stage-static-wrap')
  const stageStaticSel = pop.querySelector<HTMLSelectElement>('#glb-opt-stage-static')
  const stagePackWrap = pop.querySelector<HTMLElement>('#glb-opt-stage-pack-wrap')
  const stagePackAnimCb = pop.querySelector<HTMLInputElement>('#glb-opt-stage-pack-anim')
  let userTouchedGrowth = false
  let userTouchedStageMode = false
  const summaryEl = pop.querySelector<HTMLElement>('#glb-opt-summary')!
  const lodZipBtn = pop.querySelector<HTMLButtonElement>('#glb-opt-lod-zip')
  const blenderPopBtn = pop.querySelector<HTMLButtonElement>('#glb-opt-blender')
  const confirmBtn = pop.querySelector<HTMLButtonElement>('#glb-opt-confirm')!

  // Blender Bridge popover elements (optional-safe for lightweight unit-test mock DOMs)
  const blStatusPill = pop.querySelector<HTMLElement>('#bl-status-pill')
  const blStatusText = pop.querySelector<HTMLElement>('#bl-status-text')
  const blRefreshBtn = pop.querySelector<HTMLButtonElement>('#bl-refresh-btn')
  const blToggleCfgBtn = pop.querySelector<HTMLButtonElement>('#bl-toggle-cfg')
  const blSettingsEl = pop.querySelector<HTMLElement>('#bl-settings')
  const blPortInput = pop.querySelector<HTMLInputElement>('#bl-port')
  const blCollectionInput = pop.querySelector<HTMLInputElement>('#bl-collection')
  const blReplaceCb = pop.querySelector<HTMLInputElement>('#bl-replace')
  const blPreserveCb = pop.querySelector<HTMLInputElement>('#bl-preserve')
  const blFrameCb = pop.querySelector<HTMLInputElement>('#bl-frame')
  const blAutoLaunchCb = pop.querySelector<HTMLInputElement>('#bl-autolaunch')
  const blModeNoteEl = pop.querySelector<HTMLElement>('#bl-mode-note')
  const blLookdevChecksEl = pop.querySelector<HTMLElement>('#bl-lookdev-checks')
  const blSetupMatsCb = pop.querySelector<HTMLInputElement>('#bl-setup-mats')
  const blSetupLightCb = pop.querySelector<HTMLInputElement>('#bl-setup-light')
  const blGrazingFadeCb = pop.querySelector<HTMLInputElement>('#bl-grazing-fade')
  const blPathInput = pop.querySelector<HTMLInputElement>('#bl-path')
  const blPickExeBtn = pop.querySelector<HTMLButtonElement>('#bl-pick-exe')
  const blSaveCfgBtn = pop.querySelector<HTMLButtonElement>('#bl-save-cfg')
  const blInstallAddonBtn = pop.querySelector<HTMLButtonElement>('#bl-install-addon')
  const blFeedbackEl = pop.querySelector<HTMLElement>('#bl-feedback')

  let blenderRenderMode: BlenderRenderMode = 'lookdev'

  const blModeNotes: Record<BlenderRenderMode, string> = {
    raw: '无添加导出：纯原生模型与贴图导入，不改动 Blender 现有材质节点、灯光与渲染设置',
    lookdev: '还原渲染：自动修复双面叶卡背面变暗与纸片边，并匹配资产器风格化材质、灯光与渲染设置',
  }

  const syncBlenderModeUi = () => {
    for (const btn of pop.querySelectorAll<HTMLButtonElement>('[data-bl-mode]')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.blMode === blenderRenderMode))
    }
    if (blModeNoteEl) blModeNoteEl.textContent = blModeNotes[blenderRenderMode]
    if (blLookdevChecksEl?.classList && typeof blLookdevChecksEl.classList.toggle === 'function') {
      blLookdevChecksEl.classList.toggle('is-muted', blenderRenderMode === 'raw')
    }
    if (blSetupMatsCb) blSetupMatsCb.disabled = blenderRenderMode === 'raw'
    if (blSetupLightCb) blSetupLightCb.disabled = blenderRenderMode === 'raw'
    if (blGrazingFadeCb) blGrazingFadeCb.disabled = blenderRenderMode === 'raw'
  }
  syncBlenderModeUi()

  // Mount direct 1-click "发到 Blender" button right next to `#glb` across all studios
  let blenderTopBtn: HTMLButtonElement | null = null
  const triggerParent = (host.triggerButton as { parentElement?: Element | null }).parentElement
  if (
    triggerParent
    && typeof host.triggerButton.insertAdjacentElement === 'function'
    && typeof triggerParent.querySelector === 'function'
    && !triggerParent.querySelector('#blender-send-btn')
  ) {
    blenderTopBtn = document.createElement('button')
    blenderTopBtn.id = 'blender-send-btn'
    blenderTopBtn.type = 'button'
    blenderTopBtn.className = 'blender-top-btn'
    blenderTopBtn.title = '一键导出当前 3D 模型并推送到 Blender 界面（已开插件实时热推送；未运行时自动启动 Blender；右键可打开桥接设置）'
    blenderTopBtn.innerHTML = '<span class="bl-dot is-idle" aria-hidden="true"></span><span>发到 Blender</span>'
    host.triggerButton.insertAdjacentElement('afterend', blenderTopBtn)
  }

  let latestBlenderStatus: BlenderBridgeStatus | null = null
  let blenderSending = false

  const setDotState = (mode: 'connected' | 'ready' | 'idle' | 'error') => {
    const applyDot = (rootEl: Element | null | undefined) => {
      if (!rootEl || typeof rootEl.querySelector !== 'function') return
      const dot = rootEl.querySelector('.bl-dot')
      if (!dot?.classList) return
      dot.classList.remove('is-connected', 'is-ready', 'is-idle', 'is-error')
      dot.classList.add(`is-${mode}`)
    }
    applyDot(blStatusPill)
    applyDot(blenderPopBtn)
    applyDot(blenderTopBtn)
  }

  const showBlenderFeedback = (text: string, isError = false) => {
    if (!blFeedbackEl) return
    blFeedbackEl.hidden = !text
    blFeedbackEl.textContent = text
    if (blFeedbackEl.classList && typeof blFeedbackEl.classList.toggle === 'function') {
      blFeedbackEl.classList.toggle('is-error', isError)
    }
  }

  const applyBlenderStatusUi = (st: BlenderBridgeStatus | null) => {
    latestBlenderStatus = st
    if (!st) {
      setDotState('idle')
      if (blStatusText) blStatusText.textContent = 'Blender 桥接：离线（仅支持本地开发/桌面版）'
      if (blenderTopBtn) {
        blenderTopBtn.title = '一键发送到 Blender（需在本地服务或桌面版下运行）'
      }
      return
    }

    if (blPortInput) blPortInput.value = String(st.config.port || st.port || 27895)
    if (blCollectionInput) blCollectionInput.value = st.config.collection || 'VegetationStudio'
    if (blReplaceCb) blReplaceCb.checked = st.config.replaceSameName !== false
    if (blPreserveCb) blPreserveCb.checked = st.config.preserveTransform !== false
    if (blFrameCb) blFrameCb.checked = st.config.frameViewport !== false
    if (blAutoLaunchCb) blAutoLaunchCb.checked = st.config.autoLaunch !== false
    if (st.config.renderMode === 'raw' || st.config.renderMode === 'lookdev') {
      blenderRenderMode = st.config.renderMode
    }
    if (blSetupMatsCb) blSetupMatsCb.checked = st.config.setupMaterials !== false
    if (blSetupLightCb) blSetupLightCb.checked = st.config.setupRenderAndLighting !== false
    if (blGrazingFadeCb) blGrazingFadeCb.checked = st.config.grazingEdgeFade !== false
    syncBlenderModeUi()
    if (blPathInput) {
      blPathInput.value = st.config.blenderPath || ''
      blPathInput.placeholder = st.blenderBin
        ? `已自动检测：${st.blenderBin}`
        : 'Blender 路径（留空自动检测本机 blender.exe）'
    }
    if (blPickExeBtn) {
      blPickExeBtn.hidden = !getDesktopApi()?.selectBlenderExecutable
    }
    if (blInstallAddonBtn) {
      blInstallAddonBtn.textContent = st.addonInstalled ? '✓ 更新 Blender 插件' : '安装 Blender 插件'
    }

    const modeLabel = blenderRenderMode === 'lookdev' ? '还原渲染（材质+灯光）' : '无添加导出（原生材质）'
    if (st.connected) {
      setDotState('connected')
      const ver = st.blenderVersion ? `Blender ${st.blenderVersion}` : 'Blender'
      if (blStatusText) blStatusText.textContent = `已连接 ${ver} (:${st.port}) · 实时热推送`
      if (blenderTopBtn) {
        blenderTopBtn.title = `已实时连接 ${ver} (127.0.0.1:${st.port}) · 当前模式：${modeLabel} — 左键一键推送，右键打开设置`
      }
    } else if (st.blenderBinFound && st.config.autoLaunch) {
      setDotState('ready')
      if (blStatusText) blStatusText.textContent = `已就绪 · 点击自动启动 Blender 并载入`
      if (blenderTopBtn) {
        blenderTopBtn.title = `已检测到本机 Blender · 当前模式：${modeLabel} — 左键自动启动并载入，右键切换无添加/还原渲染设置`
      }
    } else {
      setDotState('idle')
      if (blStatusText) {
        blStatusText.textContent = st.blenderBinFound
          ? `未连接 (:${st.port}) · 请在 Blender 侧边栏开启桥接`
          : '未检测到 Blender · 请点「⚙ 桥接设置」指定路径'
      }
    }
  }

  const refreshBlenderStatus = async (): Promise<BlenderBridgeStatus | null> => {
    const st = await fetchBlenderBridgeStatus()
    applyBlenderStatusUi(st)
    return st
  }

  const readBlenderUiOptions = (): BlenderSendOptions => ({
    port: blPortInput ? Number(blPortInput.value) || 27895 : undefined,
    collection: blCollectionInput ? (blCollectionInput.value.trim() || 'VegetationStudio') : undefined,
    replaceSameName: blReplaceCb ? blReplaceCb.checked : true,
    preserveTransform: blPreserveCb ? blPreserveCb.checked : true,
    frameViewport: blFrameCb ? blFrameCb.checked : true,
    autoLaunch: blAutoLaunchCb ? blAutoLaunchCb.checked : true,
    renderMode: blenderRenderMode,
    setupMaterials: blSetupMatsCb ? blSetupMatsCb.checked : true,
    setupRenderAndLighting: blSetupLightCb ? blSetupLightCb.checked : true,
    grazingEdgeFade: blGrazingFadeCb ? blGrazingFadeCb.checked : true,
  })

  const confirmLabelForFormat = () => {
    const isDesktop = Boolean(getDesktopApi()?.saveExportBundle)
    if (growthCb?.checked && stageModeSel?.value === 'stage-pack-zip') {
      return isDesktop ? '导出全阶段资产包目录' : '导出全阶段资产包 (.zip)'
    }
    if (exportFormat === 'fbx') return isDesktop ? '导出 FBX + TEX 目录' : '导出 FBX + TEX (.zip)'
    if (exportFormat === 'gltf-split') return isDesktop ? '拆分导出 glTF + 贴图' : '导出 glTF + 贴图 (.zip)'
    return '确认导出 GLB'
  }

  const getOptions = (): ExportGlbOptions => {
    const growthInfo = host.getGrowthExport?.()
    const wantGrowth = Boolean(growthCb && growthCb.checked && !growthCb.disabled && growthInfo)
    const rawStageMode = stageModeSel?.value || 'continuous'
    const isStageMode = rawStageMode !== 'continuous'
    const stageExportMode = isStageMode ? (rawStageMode as StageExportMode) : undefined
    const isStaticStage = wantGrowth && (stageExportMode === 'static-stage' || stageExportMode === 'picked-fruit')
    const isPackAnimated = stageExportMode === 'stage-pack-zip' ? Boolean(stagePackAnimCb?.checked ?? true) : true
    const emitGrowthAnim = wantGrowth && !isStaticStage && (stageExportMode !== 'stage-pack-zip' || isPackAnimated)
    return {
      exportFormat,
      mode: separateCb.checked ? 'separate' : 'merged',
      excludeDecorations: noDecorCb.checked,
      bakeBarkMoss: bakeMossCb.checked,
      bakeProceduralBark: bakeNormalCb.checked,
      bakeBarkNormal: bakeNormalCb.checked,
      bakeBarkNormalSize: (Number(bakeSizeSel.value) as BakeResolution) || 512,
      bakeBarkNormalConvention: (bakeConvSel.value === 'directx' ? 'directx' : 'opengl') as NormalMapConvention,
      bakeGrassTexture: bakeGrassCb.checked,
      exportWindUv: windUvCb.checked,
      ...(wantGrowth && growthInfo ? {
        exportGrowthAnimation: emitGrowthAnim,
        growthSpec: growthInfo.spec,
        growthKeyframes: Number(growthFramesSel?.value) || 12,
        growthBakeProvider: growthInfo.bakeProvider,
        ...(stageExportMode ? { stageExportMode } : {}),
        ...(stageExportMode === 'transition' ? {
          fromStage: Number(stageFromSel?.value ?? 0),
          toStage: Number(stageToSel?.value ?? 5),
        } : {}),
        ...(stageExportMode === 'static-stage' ? {
          staticStage: Number(stageStaticSel?.value ?? 4),
        } : {}),
      } : {}),
    }
  }

  const refreshSummary = () => {
    fmtNoteEl.textContent = formatNotes[exportFormat]
    confirmBtn.textContent = confirmLabelForFormat()
    const root = host.getRoot()
    if (!root) {
      summaryEl.innerHTML = `<span class="glb-warn">${esc(host.emptyMessage || '当前画布为空，请先生成植物')}</span>`
      bakeNormalCb.checked = false
      bakeNormalCb.disabled = true
      bakeNormalRow?.classList?.add('is-disabled')
      if (bakeNormalDescEl) bakeNormalDescEl.textContent = '当前画布为空，暂无可烘焙的树皮模型'
      bakeSizeSel.disabled = true
      bakeConvSel.disabled = true
      bakeDlBtn.disabled = true
      confirmBtn.disabled = true
      if (blenderPopBtn) blenderPopBtn.disabled = true
      if (lodZipBtn) lodZipBtn.disabled = true
      return
    }
    // Priority rule: keep option 5 enabled whenever EITHER sculpted bark OR default procedural bark exists;
    // auto-uncheck and disable ONLY when neither exists (e.g. grass, rock, lotus, custom bitmap bark).
    const probeOpts = getOptions()
    const anyBarkBakeable = inspectGlbExport(root, { ...probeOpts, bakeBarkNormal: true, bakeProceduralBark: true })
    const canSculptBake = anyBarkBakeable.normalBakedMeshes > 0
    const canProcBake = anyBarkBakeable.proceduralBarkMeshes > 0
    const canBakeBark = canSculptBake || canProcBake
    if (!canBakeBark) {
      bakeNormalCb.checked = false
      bakeNormalCb.disabled = true
      bakeNormalRow?.classList?.add('is-disabled')
      if (bakeNormalDescEl) bakeNormalDescEl.textContent = '当前模型不含默认程序化树皮或雕刻树干，已自动禁用树皮烘焙'
    } else {
      bakeNormalCb.disabled = false
      bakeNormalCb.checked = userWantedBakeNormal
      bakeNormalRow?.classList?.remove('is-disabled')
      if (bakeNormalDescEl) {
        bakeNormalDescEl.textContent = canProcBake && canSculptBake
          ? '将自动烘焙默认程序化树皮 BaseColor + 高模雕刻法线与 Cavity AO PNG'
          : canSculptBake
            ? '将烘焙高模雕刻树干的法线与 Cavity AO PNG'
            : '将自动烘焙默认程序化树皮的无缝 BaseColor + Normal PNG'
      }
    }
    if (growthCb && growthRow) {
      const growthInfo = host.getGrowthExport?.()
      const growthSupported = Boolean(growthInfo)
      if (!growthSupported) {
        growthCb.disabled = true
        growthRow?.classList?.add('is-disabled')
        if (growthFramesSel) growthFramesSel.disabled = true
        if (stageModeSel) stageModeSel.disabled = true
        if (stageSubEl) stageSubEl.hidden = true
        if (growthDescEl) {
          growthDescEl.textContent = '当前模型暂不支持生长动画导出'
        }
        if (growthBadgeEl) growthBadgeEl.textContent = ''
      } else {
        growthCb.disabled = false
        growthRow?.classList?.remove('is-disabled')
        if (!userTouchedGrowth) growthCb.checked = true
        if (stageModeSel && !userTouchedStageMode && growthInfo) {
          if (growthInfo.spec.preset === 'farm-stages') {
            const a = growthInfo.spec.fromStage ?? 0
            const b = growthInfo.spec.toStage ?? 5
            if (Math.abs(a) < 1e-3 && Math.abs(b - 5) < 1e-3) {
              stageModeSel.value = 'multi-clip'
            } else {
              stageModeSel.value = 'transition'
              if (stageFromSel) stageFromSel.value = String(Math.round(a))
              if (stageToSel) stageToSel.value = String(Math.round(b))
            }
          } else {
            stageModeSel.value = 'continuous'
          }
        }
        const curStageMode = stageModeSel?.value || 'continuous'
        const cropFruits = listCropHarvestFruits(root)
        const pickedOpt = stageModeSel?.querySelector<HTMLOptionElement>('option[value="picked-fruit"]')
        if (pickedOpt) {
          pickedOpt.hidden = cropFruits.length === 0
          pickedOpt.disabled = cropFruits.length === 0
          if (cropFruits.length === 0 && curStageMode === 'picked-fruit' && stageModeSel) {
            stageModeSel.value = 'continuous'
          }
        }
        const effStageMode = stageModeSel?.value || 'continuous'
        if (stageModeSel) stageModeSel.disabled = !growthCb.checked
        if (growthFramesSel) {
          growthFramesSel.disabled = !growthCb.checked || effStageMode === 'static-stage' || effStageMode === 'picked-fruit'
          growthFramesSel.hidden = effStageMode === 'static-stage' || effStageMode === 'picked-fruit' || effStageMode === 'multi-clip'
        }
        if (stageSubEl) {
          const showSub = growthCb.checked && (effStageMode === 'transition' || effStageMode === 'static-stage' || effStageMode === 'stage-pack-zip')
          stageSubEl.hidden = !showSub
          if (stageRangeWrap) stageRangeWrap.hidden = effStageMode !== 'transition'
          if (stageStaticWrap) stageStaticWrap.hidden = effStageMode !== 'static-stage'
          if (stagePackWrap) stagePackWrap.hidden = effStageMode !== 'stage-pack-zip'
        }
        const harvestHint = cropFruits.length > 0
          ? (separateCb.checked
              ? `；已拆分为 Crop_Body + ${cropFruits.length} 个独立果实 Mesh (Fruit_01..${String(cropFruits.length).padStart(2, '0')}) 及采摘骨骼`
              : `；内嵌 Root + ${cropFruits.length} 根独立果实采摘子骨骼 (Bone_Fruit_01..${String(cropFruits.length).padStart(2, '0')})，支持引擎按骨骼隐藏/缩放采摘`)
          : ''
        if (growthDescEl) {
          if (effStageMode === 'multi-clip') {
            growthDescEl.textContent = `单文件内嵌成熟态 SkeletalMesh + 30 个共享阶段形态键 + 6 段独立命名动画栈（01_Sprout ~ 06_FullLifecycle）${harvestHint}！`
          } else if (effStageMode === 'transition') {
            growthDescEl.textContent = `导出选定起点阶段 → 终点阶段（如「开花 → 结果」）的独立生长跃迁动画序列${harvestHint}`
          } else if (effStageMode === 'static-stage') {
            growthDescEl.textContent = `直接烘焙所选农场阶段的纯静态 3D 模型${cropFruits.length > 0 && separateCb.checked ? `（包含 Crop_Body + ${cropFruits.length} 个枢轴对齐蒂部的独立果实 Mesh）` : '（适合大面积农田 Instanced Static Mesh 实例化）'}`
          } else if (effStageMode === 'picked-fruit') {
            growthDescEl.textContent = '单独导出成熟态采摘果实静态模型（含宿存果蒂/苞叶/花盘，自动原点 XZ 居中且底部贴地 y = 0，供角色手持、掉落物理或背包图标使用）'
          } else if (effStageMode === 'stage-pack-zip') {
            growthDescEl.textContent = '一键批量生成 01_Sprout ~ 05_Withered 五个阶段文件 + 共享贴图 + manifest.json 清单压缩包'
          } else {
            growthDescEl.textContent = exportFormat === 'fbx'
              ? '内嵌 FBX 7.4 Root 骨骼蒙皮 + BlendShape 形态键 + DeformPercent 动画曲线（UE5 原生推荐格式）'
              : '自动绑定 Root 根骨骼蒙皮 + glTF 2.0 形态键与动画轨道，Unreal / Unity / Blender 导入即播'
          }
        }
        if (growthBadgeEl && growthInfo) {
          const meta = GROWTH_PRESETS[growthInfo.spec.preset]
          growthBadgeEl.textContent = effStageMode === 'multi-clip'
            ? `🌾 6 段动画栈 · 30 形态键${cropFruits.length > 0 ? ` · ${cropFruits.length} 果实骨骼` : ''}`
            : effStageMode === 'picked-fruit'
              ? '🍎 独立采摘果实 (y=0 居中)'
              : (growthInfo.label ?? `${meta.icon} ${meta.label} · ${growthInfo.spec.duration.toFixed(1)}s`)
        }
      }
    }
    const opts = getOptions()
    confirmBtn.textContent = confirmLabelForFormat()
    const info = opts.stageExportMode === 'picked-fruit'
      ? { ...inspectGlbExport(root, { ...opts, mode: 'merged', stageExportMode: undefined, exportGrowthAnimation: false }), meshCount: 1 }
      : inspectGlbExport(root, opts)
    bakeSizeSel.disabled = !canBakeBark
    bakeConvSel.disabled = !canBakeBark
    bakeDlBtn.disabled = !canBakeBark
    confirmBtn.disabled = info.meshCount === 0
    if (blenderPopBtn) blenderPopBtn.disabled = info.meshCount === 0
    if (lodZipBtn) lodZipBtn.disabled = info.meshCount === 0 || opts.stageExportMode === 'picked-fruit'
    const modeLabel = opts.stageExportMode === 'picked-fruit'
      ? '1 个独立采摘果实静态网格 (原点居中)'
      : (opts.mode === 'merged' ? '1 个合并网格（多材质槽）' : `${info.meshCount} 个独立网格`)
    const tags: string[] = []
    const summaryCropFruits = listCropHarvestFruits(root)
    if (opts.stageExportMode === 'multi-clip') {
      tags.push(`<span class="glb-decor-tag">🌾 全阶段多动画栈 (6 段动画 · 30 形态键${summaryCropFruits.length > 0 ? ` · ${summaryCropFruits.length} 果实采摘骨骼` : ''})</span>`)
    } else if (opts.stageExportMode === 'transition') {
      tags.push(`<span class="glb-decor-tag">🔀 阶段跃迁 (${FARM_STAGES[Number(opts.fromStage ?? 0)]?.label} → ${FARM_STAGES[Number(opts.toStage ?? 5)]?.label})</span>`)
    } else if (opts.stageExportMode === 'static-stage') {
      tags.push(`<span class="glb-decor-tag">🪴 静态阶段 (${FARM_STAGES[Number(opts.staticStage ?? 4)]?.label})</span>`)
    } else if (opts.stageExportMode === 'picked-fruit') {
      tags.push('<span class="glb-decor-tag">🍎 独立采摘果实掉落物 (XZ=0 · minY=0)</span>')
    } else if (opts.stageExportMode === 'stage-pack-zip') {
      tags.push('<span class="glb-decor-tag">📦 全阶段资产包 (01_Sprout~05_Withered)</span>')
    } else if (opts.exportGrowthAnimation) {
      tags.push(`<span class="glb-decor-tag">🌱 生长动画 (${opts.growthKeyframes ?? 12} 形态键 · ${(opts.growthSpec?.duration ?? 1.8).toFixed(1)}s)</span>`)
    }
    if (info.excludedDecorations > 0) tags.push(`<span class="glb-decor-tag">已去除 ${info.excludedDecorations} 个装饰网格</span>`)
    const convLabel = opts.bakeBarkNormalConvention === 'directx' ? 'DX' : 'GL'
    if (info.proceduralBarkMeshes > 0 && info.normalBakedMeshes > 0) {
      tags.push(`<span class="glb-decor-tag">树皮自动烘焙 BaseColor+高模法线+AO (${opts.bakeBarkNormalSize}² ${convLabel})</span>`)
    } else if (info.proceduralBarkMeshes > 0) {
      tags.push(`<span class="glb-decor-tag">树皮自动烘焙 BaseColor+Normal (${opts.bakeBarkNormalSize}² ${convLabel})</span>`)
    } else if (info.normalBakedMeshes > 0) {
      tags.push(`<span class="glb-decor-tag">已烘焙 ${info.normalBakedMeshes} 处高模法线+AO (${opts.bakeBarkNormalSize}² ${convLabel})</span>`)
    }
    if (info.grassBakedMeshes > 0) {
      tags.push(`<span class="glb-decor-tag">草叶渐变贴图 (64×256 PNG)</span>`)
    }
    if (info.mossBakedMeshes > 0) {
      tags.push(`<span class="glb-decor-tag">已烘焙 ${info.mossBakedMeshes} 处青苔</span>`)
    }
    if (info.windUvMeshes > 0) {
      tags.push(`<span class="glb-decor-tag">UV1 风动权重 (${info.windUvMeshes} 网格)</span>`)
    }
    const vcolSet = new Set(info.vertexColorOnlyMaterials)
    const chips = info.materials.map(m => (
      vcolSet.has(m)
        ? `<i class="is-vcol" title="此材质不含位图贴图，颜色存储在顶点色通道 COLOR_0">${esc(m)}<span class="glb-vcol-badge">仅顶点色 COLOR_0</span></i>`
        : `<i>${esc(m)}</i>`
    )).join('')
    const vcolHint = info.vertexColorOnlyMaterials.length > 0
      ? `<div class="glb-vcol-hint">💡 标有「仅顶点色 COLOR_0」的材质（如未烘焙贴图的实体 3D 草/岩石/花茎）不含位图；在 Blender/UE/Unity 中请启用顶点色（Color Attribute），或勾选上方第 5/6 项自动烘焙为 PNG 贴图。</div>`
      : ''
    const ueGrowthHint = opts.exportGrowthAnimation
      ? `<div class="glb-vcol-hint" style="background:#eef8f1;border-color:#bfe0ca;color:#1f5134">🎮 <b>Unreal Engine 导入指引</b>：${opts.stageExportMode === 'multi-clip'
          ? '已自动挂载 <code>Root</code> 根骨骼蒙皮 + <b>20 个共享阶段形态键</b> + <b>6 段独立阶段动画序列</b>（<code>01_Sprout</code> ~ <code>06_FullLifecycle</code> + <code>Stage/Ripeness/Wither</code> 曲线）。'
          : `已自动挂载 <code>Root</code> 根骨骼蒙皮 + ${opts.growthKeyframes ?? 12} 个形态键 + 动画序列。`}导入 UE5 推荐选择上方 <b>「FBX + TEX」</b> 或 <b>「GLB 单文件」</b>，在 UE 导入面板勾选 <b>Import Morph Targets</b> 与 <b>Import Animations</b> 即可直接生成 <code>SkeletalMesh</code> + 多段 <code>AnimSequence</code>。</div>`
      : ''
    summaryEl.innerHTML = `
      <div class="glb-sum-top"><span>${modeLabel} · ${fmt.format(info.triangles)} 面</span>${tags.join('')}</div>
      <div class="glb-mat-chips">${chips || '<i>无材质</i>'}</div>
      ${ueGrowthHint}${vcolHint}`
  }

  for (const btn of pop.querySelectorAll<HTMLButtonElement>('[data-exp-fmt]')) {
    btn.onclick = () => {
      exportFormat = btn.dataset.expFmt as ExportFileFormat
      for (const b of pop.querySelectorAll<HTMLButtonElement>('[data-exp-fmt]')) {
        b.setAttribute('aria-pressed', String(b.dataset.expFmt === exportFormat))
      }
      refreshSummary()
    }
  }

  // Keep options 1 & 2 mutually exclusive while displaying both requested checkboxes clearly
  mergedCb.onchange = () => {
    if (mergedCb.checked) separateCb.checked = false
    else separateCb.checked = true
    refreshSummary()
  }
  separateCb.onchange = () => {
    if (separateCb.checked) mergedCb.checked = false
    else mergedCb.checked = true
    refreshSummary()
  }
  noDecorCb.onchange = () => refreshSummary()
  bakeMossCb.onchange = () => refreshSummary()
  bakeNormalCb.onchange = () => {
    userWantedBakeNormal = bakeNormalCb.checked
    refreshSummary()
  }
  bakeSizeSel.onchange = () => refreshSummary()
  bakeConvSel.onchange = () => refreshSummary()
  bakeGrassCb.onchange = () => refreshSummary()
  windUvCb.onchange = () => refreshSummary()
  if (growthCb) {
    growthCb.onchange = () => {
      userTouchedGrowth = true
      refreshSummary()
    }
  }
  if (growthFramesSel) {
    growthFramesSel.onchange = () => refreshSummary()
  }
  if (stageModeSel) {
    stageModeSel.onchange = () => {
      userTouchedStageMode = true
      refreshSummary()
    }
  }
  if (stageFromSel) stageFromSel.onchange = () => refreshSummary()
  if (stageToSel) stageToSel.onchange = () => refreshSummary()
  if (stageStaticSel) stageStaticSel.onchange = () => refreshSummary()
  if (stagePackAnimCb) stagePackAnimCb.onchange = () => refreshSummary()

  const nextFrame = () => new Promise<void>(resolve => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve())
    else setTimeout(resolve, 0)
  })

  const triggerDataUrlDownload = (dataUrl: string, filename: string) => {
    fetch(dataUrl).then(r => r.blob()).then(blob => {
      host.saveBlob(blob, filename)
    }).catch(() => {
      const a = document.createElement('a')
      a.href = dataUrl
      a.download = filename
      a.click()
    })
  }

  bakeDlBtn.onclick = async () => {
    host.onBeforeExport?.()
    const root = host.getRoot()
    if (!root) return
    const opts = getOptions()
    const prevLabel = bakeDlBtn.textContent || '↓ 树皮贴图 PNG'
    bakeDlBtn.disabled = true
    bakeDlBtn.textContent = '正在烘焙树皮贴图…'
    confirmBtn.disabled = true
    if (lodZipBtn) lodZipBtn.disabled = true
    try {
      await nextFrame()
      const items = await extractStandaloneBarkBakePngsAsync(root, {
        size: opts.bakeBarkNormalSize,
        normalConvention: opts.bakeBarkNormalConvention,
        includeMoss: opts.bakeBarkMoss,
      })
      if (!items.length) {
        host.message('当前模型不包含可烘焙的程序化或雕刻树干', true)
        return
      }
      const convTag = opts.bakeBarkNormalConvention === 'directx' ? 'dx' : 'gl'
      const downloads: [string, string][] = []
      for (const item of items) {
        if (item.colorDataUrl) downloads.push([item.colorDataUrl, `${item.name}_basecolor_${item.width}.png`])
        downloads.push([item.normalDataUrl, `${item.name}_normal_${item.width}_${convTag}.png`])
        if (item.aoDataUrl) downloads.push([item.aoDataUrl, `${item.name}_ao_${item.width}.png`])
      }
      downloads.forEach(([url, fname], idx) => {
        if (idx === 0) triggerDataUrlDownload(url, fname)
        else setTimeout(() => triggerDataUrlDownload(url, fname), idx * 120)
      })
      activityLog.exportStep(`单独导出树皮烘焙贴图（${downloads.length} 张 PNG）`, {
        size: opts.bakeBarkNormalSize,
        convention: opts.bakeBarkNormalConvention,
        files: downloads.map(([, f]) => f),
      })
      host.message(`已独立导出 ${downloads.length} 张树皮烘焙贴图（${opts.bakeBarkNormalSize}² ${convTag.toUpperCase()} PNG）`)
    } catch (error) {
      activityLog.exportStep(`独立烘焙贴图导出失败：${error instanceof Error ? error.message : String(error)}`, error, 'error')
      host.message(error, true)
    } finally {
      bakeDlBtn.textContent = prevLabel
      refreshSummary()
    }
  }

  const positionPopover = () => {
    const r = host.triggerButton.getBoundingClientRect()
    const pw = 404
    const left = Math.max(10, Math.min(window.innerWidth - pw - 10, r.right - pw))
    const top = Math.round(r.bottom + 8)
    pop.style.top = `${top}px`
    pop.style.left = `${Math.round(left)}px`
    if (typeof window.innerHeight === 'number' && window.innerHeight > 0) {
      pop.style.maxHeight = `${Math.max(280, window.innerHeight - top - 12)}px`
    }
  }

  const close = () => {
    pop.hidden = true
    host.onAfterExport?.()
  }
  const open = () => {
    host.onBeforeExport?.()
    if (!host.getRoot()) {
      host.onAfterExport?.()
      host.message(host.emptyMessage || '当前为空白工程，请先上传图片或添加部件', true)
      return
    }
    refreshSummary()
    pop.hidden = false
    positionPopover()
    void refreshBlenderStatus()
  }

  host.triggerButton.onclick = e => {
    e.stopPropagation()
    if (pop.hidden) open()
    else close()
  }
  pop.querySelector<HTMLButtonElement>('#glb-pop-close')!.onclick = close
  pop.querySelector<HTMLButtonElement>('#glb-pop-cancel')!.onclick = close

  const runExportLodZip = async (): Promise<Blob | undefined> => {
    if (!host.exportLodGlb) return undefined
    host.onBeforeExport?.()
    const root = host.getRoot()
    if (!root) return undefined
    const opts: ExportGlbOptions = { ...getOptions(), exportFormat: 'glb' }
    const prevLabel = lodZipBtn?.textContent || '📦 导出多档 LOD（ZIP）'
    if (lodZipBtn) lodZipBtn.disabled = true
    confirmBtn.disabled = true
    bakeDlBtn.disabled = true
    host.triggerButton.disabled = true
    try {
      const rawFilename = host.getFilename(opts)
      const baseSlug = rawFilename.replace(/\.(glb|gltf|fbx|zip)$/i, '')
      const files: Record<string, Uint8Array> = {}
      const entrySizes: Record<string, number> = {}
      const levels: (0 | 1 | 2 | 3)[] = [0, 1, 2, 3]
      for (const lv of levels) {
        if (lodZipBtn) lodZipBtn.textContent = `导出 LOD ${lv + 1}/4…`
        await nextFrame()
        const blob = await host.exportLodGlb(lv, opts)
        const bytes = new Uint8Array(await blob.arrayBuffer())
        const entryName = `${baseSlug}_LOD${lv}.glb`
        files[entryName] = bytes
        entrySizes[entryName] = bytes.byteLength
      }
      if (lodZipBtn) lodZipBtn.textContent = '打包 ZIP…'
      await nextFrame()
      const zipped = zipSync(files, { level: 0 })
      const zipCopy = new Uint8Array(zipped.byteLength)
      zipCopy.set(zipped)
      const zipBlob = new Blob([zipCopy.buffer], { type: 'application/zip' })
      const zipName = `${baseSlug}_lods.zip`
      activityLog.exportStep(`一键导出多档 LOD ZIP：${zipName}（${(zipBlob.size / 1024).toFixed(1)} KB · 4 档 GLB）`, {
        filename: zipName,
        bytes: zipBlob.size,
        entries: entrySizes,
        mode: opts.mode,
        excludeDecorations: opts.excludeDecorations,
        bakeBarkMoss: opts.bakeBarkMoss,
        bakeBarkNormal: opts.bakeBarkNormal,
        exportWindUv: opts.exportWindUv,
      })
      host.saveBlob(zipBlob, zipName)
      host.message(`已导出多档 LOD 压缩包 ${zipName}（含 LOD0~LOD3 共 4 个 GLB）`)
      close()
      return zipBlob
    } catch (error) {
      activityLog.exportStep(`导出多档 LOD ZIP 失败：${error instanceof Error ? error.message : String(error)}`, error, 'error')
      host.message(error, true)
      return undefined
    } finally {
      if (lodZipBtn) {
        lodZipBtn.textContent = prevLabel
        lodZipBtn.disabled = false
      }
      confirmBtn.disabled = false
      host.triggerButton.disabled = false
      refreshSummary()
    }
  }

  if (lodZipBtn) {
    lodZipBtn.onclick = () => { void runExportLodZip() }
  }

  confirmBtn.onclick = async () => {
    host.onBeforeExport?.()
    const root = host.getRoot()
    if (!root) return
    const opts = getOptions()
    const info = inspectGlbExport(root, opts)
    const willBakeBark = info.normalBakedMeshes > 0 || info.proceduralBarkMeshes > 0
    confirmBtn.disabled = true
    confirmBtn.textContent = willBakeBark ? '正在烘焙树皮贴图…' : '正在导出…'
    bakeDlBtn.disabled = true
    if (lodZipBtn) lodZipBtn.disabled = true
    host.triggerButton.disabled = true
    try {
      await nextFrame()
      const rawFilename = host.getFilename(opts)
      const stageSuffix = opts.stageExportMode === 'multi-clip'
        ? '-all-stages'
        : opts.stageExportMode === 'transition'
          ? `-${FARM_STAGES[Number(opts.fromStage ?? 0)]?.enLabel ?? 'S0'}-to-${FARM_STAGES[Number(opts.toStage ?? 5)]?.enLabel ?? 'S5'}`
          : opts.stageExportMode === 'static-stage'
            ? `-${FARM_STAGES[Number(opts.staticStage ?? 4)]?.clipSlug ?? 'Stage4'}`
            : ''
      const baseSlug = rawFilename.replace(/\.(glb|gltf|fbx|zip)$/i, '') + stageSuffix

      if (opts.stageExportMode === 'stage-pack-zip') {
        const cleanPackSlug = rawFilename.replace(/(-growth)?\.(glb|gltf|fbx|zip)$/i, '')
        const packBundle = await exportStagePackZipBundle(root, cleanPackSlug, opts)
        const folderName = `${cleanPackSlug}-stages-${exportFormat}`
        const desktopRes = await tryDesktopSaveBundle(
          folderName,
          packBundle.files,
          '选择农场全阶段资产包导出目录',
        )
        if (desktopRes.handled) {
          if (desktopRes.canceled) {
            host.message('已取消导出')
            return
          }
          host.message(`已导出农场全阶段资产包（${packBundle.files.length} 个文件 + manifest.json）至 ${desktopRes.dirPath}`)
          close()
          return
        }
        const zipBlob = packBundle.toZipBlob()
        const zipName = packBundle.primaryFilename
        host.saveBlob(zipBlob, zipName)
        host.message(`已导出农场全阶段资产包 ${zipName}（内含 01_Sprout~05_Withered + 共享贴图 + manifest.json）`)
        close()
        return
      }

      if (exportFormat === 'gltf-split' || exportFormat === 'fbx') {
        const bundle = exportFormat === 'fbx'
          ? await exportFbxBundle(root, baseSlug, opts)
          : await exportSplitGltfBundle(root, baseSlug, opts)
        const folderName = `${baseSlug}-${exportFormat === 'fbx' ? 'fbx-tex' : 'gltf-tex'}`
        const desktopRes = await tryDesktopSaveBundle(
          folderName,
          bundle.files,
          exportFormat === 'fbx' ? '选择 FBX + TEX 导出目录' : '选择 glTF + 贴图导出目录',
        )
        const animSuffix = opts.stageExportMode === 'multi-clip'
          ? ` · 含 ${bundle.animationCount ?? 6} 段农场阶段动画栈`
          : (opts.exportGrowthAnimation ? ` · 含生长动画(${opts.growthKeyframes ?? 12} 形态键 + Root 骨骼)` : '')
        if (desktopRes.handled) {
          if (desktopRes.canceled) {
            host.message('已取消导出')
            return
          }
          host.message(`已拆分导出 ${bundle.primaryFilename} + ${bundle.textureFiles.length} 张 PNG 贴图至 ${desktopRes.dirPath}${animSuffix}`)
          close()
          return
        }
        const zipBlob = bundle.toZipBlob()
        const zipName = `${folderName}.zip`
        activityLog.exportStep(`触发浏览器下载 ${zipName}（${(zipBlob.size / 1024).toFixed(1)} KB · ${bundle.files.length} 文件）`, {
          filename: zipName,
          bytes: zipBlob.size,
          primaryFilename: bundle.primaryFilename,
          textureFiles: bundle.textureFiles,
          triangles: info.triangles,
        })
        host.saveBlob(zipBlob, zipName)
        host.message(`已导出 ${zipName}（内含 ${bundle.primaryFilename} + ${bundle.textureFiles.length} 张独立 PNG 贴图${animSuffix}）`)
        close()
        return
      }

      const blob = await host.exportBlob(opts)
      const filename = `${baseSlug}.glb`
      activityLog.exportStep(`触发浏览器下载 ${filename}（${(blob.size / 1024).toFixed(1)} KB）`, {
        filename,
        bytes: blob.size,
        mimeType: blob.type,
        materials: info.materials,
        triangles: info.triangles,
      })
      host.saveBlob(blob, filename)
      const modeTxt = opts.mode === 'merged' ? `整体合并（${info.materials.length} 材质槽）` : `独立分体（${info.meshCount} 网格）`
      const decorTxt = info.excludedDecorations > 0 ? `，已去除 ${info.excludedDecorations} 个装饰网格` : ''
      const convTag = opts.bakeBarkNormalConvention === 'directx' ? 'DX' : 'GL'
      const barkTxt = info.proceduralBarkMeshes > 0
        ? `，已自动烘焙树皮贴图(${opts.bakeBarkNormalSize}² ${convTag})`
        : (info.normalBakedMeshes > 0 ? `，已烘焙 ${info.normalBakedMeshes} 处高模法线+AO(${opts.bakeBarkNormalSize}² ${convTag})` : '')
      const grassTxt = info.grassBakedMeshes > 0 ? '，已烘焙草叶渐变贴图(64×256)' : ''
      const windTxt = info.windUvMeshes > 0 ? '，含 UV1 风动权重' : ''
      const growthTxt = opts.exportGrowthAnimation ? `，含生长动画(${opts.growthKeyframes ?? 12} 形态键)` : ''
      host.message(`已导出 ${filename} · ${modeTxt}${decorTxt}${barkTxt}${grassTxt}${windTxt}${growthTxt}`)
      close()
    } catch (error) {
      activityLog.exportStep(`确认导出模型过程异常：${error instanceof Error ? error.message : String(error)}`, error, 'error')
      host.message(error, true)
    } finally {
      confirmBtn.textContent = confirmLabelForFormat()
      confirmBtn.disabled = false
      if (blenderPopBtn) blenderPopBtn.disabled = false
      if (lodZipBtn) lodZipBtn.disabled = false
      host.triggerButton.disabled = false
      refreshSummary()
      if (pop.hidden) host.onAfterExport?.()
    }
  }

  const runSendToBlender = async (override?: {
    format?: ExportFileFormat
    renderMode?: BlenderRenderMode
    assetName?: string
    collection?: string
    replaceSameName?: boolean
    preserveTransform?: boolean
    frameViewport?: boolean
    autoLaunch?: boolean
  }): Promise<BlenderSendResult | undefined> => {
    if (blenderSending) return undefined
    host.onBeforeExport?.()
    const root = host.getRoot()
    if (!root) {
      host.message(host.emptyMessage || '当前画布为空，请先生成或添加模型', true)
      return undefined
    }
    refreshSummary()
    const fmtChoice: ExportFileFormat = override?.format || exportFormat || 'glb'
    // Blender always reads OpenGL (+Y) tangent-space normal maps
    const opts: ExportGlbOptions = {
      ...getOptions(),
      exportFormat: fmtChoice,
      bakeBarkNormalConvention: 'opengl',
    }
    const info = inspectGlbExport(root, opts)
    if (info.meshCount === 0) {
      host.message(host.emptyMessage || '当前模型不含可导出网格', true)
      return undefined
    }

    blenderSending = true
    const prevTopHtml = blenderTopBtn?.innerHTML || ''
    const prevPopHtml = blenderPopBtn?.innerHTML || ''
    if (blenderTopBtn) {
      blenderTopBtn.disabled = true
      blenderTopBtn.innerHTML = '<span class="bl-dot is-ready" aria-hidden="true"></span><span>推送中…</span>'
    }
    if (blenderPopBtn) {
      blenderPopBtn.disabled = true
      blenderPopBtn.textContent = '推送到 Blender…'
    }
    confirmBtn.disabled = true
    if (lodZipBtn) lodZipBtn.disabled = true
    host.triggerButton.disabled = true

    try {
      await nextFrame()
      const rawFilename = host.getFilename(opts)
      const baseSlug = rawFilename.replace(/\.(glb|gltf|fbx|zip)$/i, '')
      const assetName = (override?.assetName || baseSlug || 'vegetation-asset').trim()
      const uiOpts = readBlenderUiOptions()
      const effRenderMode: BlenderRenderMode = override?.renderMode || uiOpts.renderMode || blenderRenderMode
      const lookdevProfile = effRenderMode === 'lookdev'
        ? extractBlenderLookdevProfile(root, host.getLightingPreset?.() ?? 'neutral', {
            setupMaterials: uiOpts.setupMaterials !== false,
            setupRenderAndLighting: uiOpts.setupRenderAndLighting !== false,
            grazingEdgeFade: uiOpts.grazingEdgeFade !== false,
          })
        : undefined
      const bridgeOpts: BlenderSendOptions = {
        ...uiOpts,
        renderMode: effRenderMode,
        lookdev: lookdevProfile,
        ...(override?.collection !== undefined ? { collection: override.collection } : {}),
        ...(override?.replaceSameName !== undefined ? { replaceSameName: override.replaceSameName } : {}),
        ...(override?.preserveTransform !== undefined ? { preserveTransform: override.preserveTransform } : {}),
        ...(override?.frameViewport !== undefined ? { frameViewport: override.frameViewport } : {}),
        ...(override?.autoLaunch !== undefined ? { autoLaunch: override.autoLaunch } : {}),
      }

      let result: BlenderSendResult
      if (fmtChoice === 'fbx' || fmtChoice === 'gltf-split') {
        const bundle = fmtChoice === 'fbx'
          ? await exportFbxBundle(root, baseSlug, opts)
          : await exportSplitGltfBundle(root, baseSlug, opts)
        result = await sendBundleToBlender({
          primaryFilename: bundle.primaryFilename,
          files: bundle.files,
          assetName,
          options: bridgeOpts,
        })
      } else {
        const blob = await host.exportBlob(opts)
        const filename = rawFilename.endsWith('.glb') ? rawFilename : `${baseSlug}.glb`
        result = await sendBlobToBlender({
          blob,
          filename,
          assetName,
          options: bridgeOpts,
        })
      }

      const okMsg = formatBlenderSendSuccess(result)
      activityLog.exportStep(`Blender 桥接推送成功：${okMsg}`, {
        mode: result.mode,
        assetName: result.assetName,
        filePath: result.filePath,
        bytes: result.bytes,
        format: fmtChoice,
        blender: result.blender,
      })
      host.message(okMsg)
      showBlenderFeedback(okMsg, false)
      if (!pop.hidden) close()
      void refreshBlenderStatus()
      if (result.mode === 'launched') {
        // Re-probe after freshly launched Blender finishes starting its live listener
        setTimeout(() => { void refreshBlenderStatus() }, 4500)
      }
      return result
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      activityLog.exportStep(`Blender 桥接推送失败：${msg}`, error, 'error')
      host.message(msg, true)
      showBlenderFeedback(msg, true)
      setDotState('error')
      // If user clicked topbar 1-click button and failed due to missing Blender path, open settings drawer cleanly
      if (pop.hidden && /blender\.exe|插件|未检测到/i.test(msg)) {
        open()
        if (blSettingsEl) {
          blSettingsEl.hidden = false
          blToggleCfgBtn?.setAttribute('aria-expanded', 'true')
        }
      }
      return undefined
    } finally {
      blenderSending = false
      if (blenderTopBtn) {
        blenderTopBtn.innerHTML = prevTopHtml
        blenderTopBtn.disabled = false
      }
      if (blenderPopBtn) {
        blenderPopBtn.innerHTML = prevPopHtml
        blenderPopBtn.disabled = false
      }
      confirmBtn.disabled = false
      if (lodZipBtn) lodZipBtn.disabled = false
      host.triggerButton.disabled = false
      if (latestBlenderStatus) applyBlenderStatusUi(latestBlenderStatus)
      refreshSummary()
      if (pop.hidden) host.onAfterExport?.()
    }
  }

  if (blenderPopBtn) {
    blenderPopBtn.onclick = () => { void runSendToBlender() }
  }
  if (blenderTopBtn) {
    blenderTopBtn.onclick = e => {
      e.stopPropagation()
      void runSendToBlender({ format: 'glb' })
    }
    blenderTopBtn.oncontextmenu = e => {
      e.preventDefault()
      e.stopPropagation()
      open()
      if (blSettingsEl) {
        blSettingsEl.hidden = false
        blToggleCfgBtn?.setAttribute('aria-expanded', 'true')
      }
    }
  }
  for (const btn of pop.querySelectorAll<HTMLButtonElement>('[data-bl-mode]')) {
    btn.onclick = () => {
      const nextMode: BlenderRenderMode = btn.dataset.blMode === 'raw' ? 'raw' : 'lookdev'
      blenderRenderMode = nextMode
      syncBlenderModeUi()
      if (latestBlenderStatus) {
        latestBlenderStatus = {
          ...latestBlenderStatus,
          config: { ...latestBlenderStatus.config, renderMode: nextMode },
        }
        applyBlenderStatusUi(latestBlenderStatus)
      }
      void updateBlenderBridgeConfig({ renderMode: nextMode }).catch(() => {})
    }
  }
  if (blRefreshBtn) {
    blRefreshBtn.onclick = () => {
      showBlenderFeedback('')
      void refreshBlenderStatus()
    }
  }
  if (blToggleCfgBtn && blSettingsEl) {
    blToggleCfgBtn.onclick = () => {
      const nextOpen = blSettingsEl.hidden
      blSettingsEl.hidden = !nextOpen
      blToggleCfgBtn.setAttribute('aria-expanded', String(nextOpen))
      if (nextOpen) void refreshBlenderStatus()
    }
  }
  if (blPickExeBtn) {
    blPickExeBtn.onclick = async () => {
      const picker = getDesktopApi()?.selectBlenderExecutable
      if (!picker) return
      const res = await picker()
      if (!res.canceled && res.filePath && blPathInput) {
        blPathInput.value = res.filePath
        showBlenderFeedback(`已选择：${res.filePath}（点击「保存」生效）`, false)
      }
    }
  }
  if (blSaveCfgBtn) {
    blSaveCfgBtn.onclick = async () => {
      blSaveCfgBtn.disabled = true
      try {
        const updated = await updateBlenderBridgeConfig({
          port: blPortInput ? Number(blPortInput.value) || 27895 : 27895,
          collection: blCollectionInput ? (blCollectionInput.value.trim() || 'VegetationStudio') : 'VegetationStudio',
          blenderPath: blPathInput ? blPathInput.value.trim() : '',
          replaceSameName: blReplaceCb ? blReplaceCb.checked : true,
          preserveTransform: blPreserveCb ? blPreserveCb.checked : true,
          frameViewport: blFrameCb ? blFrameCb.checked : true,
          autoLaunch: blAutoLaunchCb ? blAutoLaunchCb.checked : true,
          renderMode: blenderRenderMode,
          setupMaterials: blSetupMatsCb ? blSetupMatsCb.checked : true,
          setupRenderAndLighting: blSetupLightCb ? blSetupLightCb.checked : true,
          grazingEdgeFade: blGrazingFadeCb ? blGrazingFadeCb.checked : true,
        })
        applyBlenderStatusUi(updated)
        showBlenderFeedback('已保存 Blender 桥接配置', false)
        host.message('已保存 Blender 桥接配置')
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        showBlenderFeedback(msg, true)
        host.message(msg, true)
      } finally {
        blSaveCfgBtn.disabled = false
      }
    }
  }
  if (blInstallAddonBtn) {
    blInstallAddonBtn.onclick = async () => {
      blInstallAddonBtn.disabled = true
      try {
        const res = await installBlenderBridgeAddon()
        const msg = res.message || '已安装 Blender 桥接插件'
        showBlenderFeedback(msg, false)
        host.message(msg)
        void refreshBlenderStatus()
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        showBlenderFeedback(msg, true)
        host.message(msg, true)
      } finally {
        blInstallAddonBtn.disabled = false
      }
    }
  }

  // Expose live hook for MCP `blender_send_asset` tool
  if (typeof window !== 'undefined') {
    ;(window as unknown as { __blenderBridgeSend?: typeof runSendToBlender }).__blenderBridgeSend = runSendToBlender
  }

  // Lazy non-blocking initial probe so topbar status dot reflects live Blender state
  if (blenderTopBtn) {
    setTimeout(() => { void refreshBlenderStatus() }, 300)
  }

  const onDocClick = (e: MouseEvent) => {
    if (pop.hidden) return
    const t = e.target as Node
    if (
      !pop.contains(t)
      && t !== host.triggerButton
      && !host.triggerButton.contains(t)
      && (!blenderTopBtn || (t !== blenderTopBtn && !blenderTopBtn.contains(t)))
    ) close()
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !pop.hidden) close()
  }
  window.addEventListener('pointerdown', onDocClick)
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('resize', () => { if (!pop.hidden) positionPopover() })

  return { open, close, getOptions, refreshSummary, exportLodZip: runExportLodZip, sendToBlender: runSendToBlender }
}
