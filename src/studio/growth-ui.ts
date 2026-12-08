// Reusable Interactive Growth Timeline Dock UI (shared by Tree Studio & Scene Assembly).
import './growth.css'
import {
  defaultGrowthSpec, FARM_STAGES, GROWTH_PRESETS, growthPresetIds, parseGrowthSpec, resolveFarmStageIndex,
  type GrowthAnimSpec, type GrowthPresetId, type LiveCropHarvestFruitState,
} from '../tree/growth'

export const sceneStaggerModes = ['radial-wave', 'eco-layers', 'random-pop', 'sync'] as const
export type SceneStaggerMode = typeof sceneStaggerModes[number]

export interface SceneStaggerMeta {
  id: SceneStaggerMode
  label: string
  icon: string
  title: string
}

export const SCENE_STAGGER_META: Record<SceneStaggerMode, SceneStaggerMeta> = {
  'radial-wave': { id: 'radial-wave', label: '中心波纹', icon: '🌊', title: '生长波从地块中心向四周涟漪扩散' },
  'eco-layers': { id: 'eco-layers', label: '生态分层', icon: '🌿', title: '刷草与低矮地被率先破土，灌木随后，乔木压轴' },
  'random-pop': { id: 'random-pop', label: '随机错峰', icon: '🎲', title: '各株植物按确定性种子有机错峰弹出' },
  sync: { id: 'sync', label: '全体同步', icon: '⚡', title: '场景内全部植物与刷草同时 0% -> 100% 生长' },
}

export interface SceneGrowthConfig {
  staggerMode: SceneStaggerMode
  /** Fraction of total scene timeline allocated to stagger launch offsets (0..0.72). */
  staggerSpread: number
  /** Whether painted grass brush tufts also grow in sync with the community wave. */
  includeGrass: boolean
}

export function defaultSceneGrowthConfig(): SceneGrowthConfig {
  return {
    staggerMode: 'radial-wave',
    staggerSpread: 0.44,
    includeGrass: true,
  }
}

export interface GrowthTimelineCallbacks {
  /** Called whenever animation progress `p in [0, 1]` changes (playback tick, scrub, replay, reset). */
  onProgress(progress: number, spec: GrowthAnimSpec, sceneCfg: SceneGrowthConfig, playing: boolean): void
  /** Called when the dock opens or closes. */
  onOpenChange?(open: boolean): void
  /** Called when the user clicks "📦 导出生长动画 GLB" shortcut inside the settings drawer. */
  onRequestExportGlb?(): void
  /** Optional provider listing separable harvestable fruits (`Fruit_01 .. Fruit_0N`) on the active crop. */
  getHarvestFruits?(): LiveCropHarvestFruitState[]
  /** Optional interactive fruit harvest preview callback (`index`, `'reset'`, or `'all'`). */
  onToggleHarvestFruit?(target: number | 'reset' | 'all'): LiveCropHarvestFruitState[]
}

export interface GrowthTimelineController {
  readonly element: HTMLElement
  isOpen(): boolean
  isPlaying(): boolean
  getProgress(): number
  getStage(): number
  getSpec(): GrowthAnimSpec
  getSceneConfig(): SceneGrowthConfig
  /** Opens the dock (optionally auto-playing from 0%). */
  open(autoPlay?: boolean): void
  /** Closes the dock and resets progress to 1.0 (mature rest pose). */
  close(): void
  toggle(): void
  play(fromStart?: boolean): void
  pause(): void
  replay(): void
  setProgress(p: number): void
  /** Seeks directly to farm stage `stageS in [0, 5]` (or stage id/label). */
  setStage(stage: number | string): void
  /** Sets the active farm stage playback range `[fromStage, toStage]` in `[0, 5]`. */
  setStageRange(fromStage: number | string, toStage: number | string, autoReplay?: boolean): void
  setPreset(preset: GrowthPresetId, autoReplay?: boolean): void
  setSpecPatch(patch: Partial<GrowthAnimSpec>): GrowthAnimSpec
  setSceneStaggerMode(mode: SceneStaggerMode): void
  setSceneConfigPatch(patch: Partial<SceneGrowthConfig>): SceneGrowthConfig
  setPlaybackOptions(opts: { loop?: boolean; pingPong?: boolean; speed?: number }): void
  getPlaybackOptions(): { loop: boolean; pingPong: boolean; speed: number }
  /** Refreshes the interactive fruit-harvest preview pill bar when switching crop presets or parameters. */
  syncHarvestFruits(): void
  /** Must be called every animation frame with `now` (performance.now() ms). Returns true if progress changed. */
  tick(nowMs: number): boolean
  /** Temporarily restores progress=1.0 without losing UI state (for clean static/animated export), returns restore fn. */
  suspendForExport(): () => void
  dispose(): void
}

export function mountGrowthTimeline(
  stageHost: HTMLElement,
  toggleButton: HTMLButtonElement | null,
  cb: GrowthTimelineCallbacks,
  options: { sceneMode?: boolean; initialPreset?: GrowthPresetId } = {},
): GrowthTimelineController {
  const sceneMode = Boolean(options.sceneMode)
  let spec: GrowthAnimSpec = defaultGrowthSpec(options.initialPreset ?? 'bouncy-build')
  if (sceneMode) {
    // Slightly roomier default duration for multi-plant staggered diorama waves
    spec.duration = 2.6
  }
  const sceneCfg: SceneGrowthConfig = defaultSceneGrowthConfig()

  let open = false
  let playing = false
  let loop = true
  let pingPong = false
  let direction: 1 | -1 = 1
  let speed = 1
  let progress = 1
  let lastTickMs = 0
  let holdTimer = 0 // brief satisfying hold at 100% before looping

  const dock = document.createElement('div')
  dock.className = 'ga-dock'
  dock.id = sceneMode ? 'as-growth-dock' : 'growth-dock'
  dock.setAttribute('role', 'region')
  dock.setAttribute('aria-label', sceneMode ? '群落植物生长动画时间轴' : '植物生长动画时间轴')
  dock.hidden = true

  dock.innerHTML = `
    <div class="ga-drawer" id="ga-drawer" hidden>
      <div class="ga-drawer-grid">
        <label class="ga-param">
          <span>生长时长</span>
          <input type="range" id="ga-p-duration" min="0.4" max="12" step="0.05" value="${spec.duration}">
          <output id="ga-o-duration">${spec.duration.toFixed(1)}s</output>
        </label>
        <label class="ga-param">
          <span>弹性过冲</span>
          <input type="range" id="ga-p-overshoot" min="0" max="0.65" step="0.01" value="${spec.overshoot}">
          <output id="ga-o-overshoot">${Math.round(spec.overshoot * 100)}%</output>
        </label>
        <label class="ga-param">
          <span>级联节奏</span>
          <input type="range" id="ga-p-cascade" min="0" max="1" step="0.02" value="${spec.cascade}">
          <output id="ga-o-cascade">${Math.round(spec.cascade * 100)}%</output>
        </label>
        <label class="ga-param">
          <span>舒展幅度</span>
          <input type="range" id="ga-p-uncurl" min="0" max="1" step="0.02" value="${spec.uncurl}">
          <output id="ga-o-uncurl">${Math.round(spec.uncurl * 100)}%</output>
        </label>
        <label class="ga-param">
          <span>嫩芽提亮</span>
          <input type="range" id="ga-p-tint" min="0" max="1" step="0.02" value="${spec.sproutTint}">
          <output id="ga-o-tint">${Math.round(spec.sproutTint * 100)}%</output>
        </label>
        ${sceneMode ? `
        <label class="ga-param">
          <span>错峰跨度</span>
          <input type="range" id="ga-p-stagger" min="0" max="0.72" step="0.02" value="${sceneCfg.staggerSpread}">
          <output id="ga-o-stagger">${Math.round(sceneCfg.staggerSpread * 100)}%</output>
        </label>` : `
        <label class="ga-param">
          <span>枝干占比</span>
          <input type="range" id="ga-p-wood" min="0.18" max="0.80" step="0.02" value="${spec.woodRatio}">
          <output id="ga-o-wood">${Math.round(spec.woodRatio * 100)}%</output>
        </label>`}
      </div>
      <div class="ga-drawer-foot">
        <label class="ga-check-inline">
          <input type="checkbox" id="ga-p-keepwood" ${spec.keepWood ? 'checked' : ''}>
          <span>保留成熟枝干（仅抽叶开花）</span>
        </label>
        ${cb.onRequestExportGlb ? '<button type="button" class="ga-export-shortcut" id="ga-export-glb-btn" title="打开导出弹窗并启用 GLB Morph Targets 生长动画">📦 导出动画 GLB</button>' : ''}
      </div>
    </div>
    <div class="ga-row-top">
      <div class="ga-presets" role="group" aria-label="生长动画风格预设">
        ${growthPresetIds.map(id => {
          const m = GROWTH_PRESETS[id]
          return `<button type="button" class="ga-pill" data-ga-preset="${id}" aria-pressed="${id === spec.preset}" title="${m.description}">${m.icon} ${m.label}</button>`
        }).join('')}
      </div>
      <div class="ga-top-right">
        <span class="ga-stage-badge" id="ga-stage-badge">成熟完成</span>
        ${cb.onRequestExportGlb ? '<button type="button" class="ga-export-shortcut" id="ga-export-top-btn" title="打开导出设置并自动勾选植物生长动画（支持 UE5 FBX / GLB / Blender）">📦 导出动画</button>' : ''}
        <button type="button" class="ga-mini-btn" id="ga-drawer-btn" aria-expanded="false" title="展开/收起弹性过冲、时长、级联等细调参数">⚙ 调参</button>
        <button type="button" class="ga-mini-btn is-close" id="ga-close-btn" title="关闭生长动画并恢复 100% 成熟态">✕</button>
      </div>
    </div>
    <div class="ga-stage-rail" id="ga-stage-rail" hidden>
      <div class="ga-stage-nodes" role="group" aria-label="农场生长阶段直达">
        ${FARM_STAGES.map(st => `<button type="button" class="ga-stage-node" data-ga-stage="${st.index}" title="点击立即跳转预览阶段 ${st.index}：${st.label} (${st.enLabel})">${st.icon} ${st.label}</button>`).join('')}
      </div>
      <div class="ga-stage-range">
        <span>区间</span>
        <select id="ga-stage-from" title="动画/导出起始阶段">
          ${FARM_STAGES.map(st => `<option value="${st.index}" ${st.index === 0 ? 'selected' : ''}>${st.index}·${st.label}</option>`).join('')}
        </select>
        <span>→</span>
        <select id="ga-stage-to" title="动画/导出结束阶段">
          ${FARM_STAGES.map(st => `<option value="${st.index}" ${st.index === 5 ? 'selected' : ''}>${st.index}·${st.label}</option>`).join('')}
        </select>
        <button type="button" class="ga-stage-full-btn" id="ga-stage-full-btn" title="恢复 0·破土 → 5·枯萎 全生命周期区间并重播">全周期</button>
      </div>
      <div class="ga-harvest-bar" id="ga-harvest-bar" hidden style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;width:100%;padding-top:4px;border-top:1px dashed rgba(68,120,76,0.22);font-size:11.5px"></div>
    </div>
    <div class="ga-row-transport">
      <button type="button" class="ga-play-btn" id="ga-play-btn" title="播放 / 暂停生长动画 (空格键)">▶</button>
      <button type="button" class="ga-icon-btn" id="ga-replay-btn" title="从 0% 重新播放">↺</button>
      <button type="button" class="ga-icon-btn" id="ga-loop-btn" aria-pressed="true" title="循环播放">🔁</button>
      <button type="button" class="ga-icon-btn" id="ga-pingpong-btn" aria-pressed="false" title="往返模式（生长 ⇄ 收缩）">⇄</button>
      <div class="ga-scrub-wrap">
        <div class="ga-track-box">
          <div class="ga-track-bg">
            <div class="ga-stage-bar is-wood" id="ga-bar-wood"></div>
            <div class="ga-stage-bar is-leaf" id="ga-bar-leaf"></div>
            <div class="ga-stage-bar is-flower" id="ga-bar-flower"></div>
            <div class="ga-track-fill" id="ga-track-fill"></div>
          </div>
          <input type="range" class="ga-slider" id="ga-scrub" min="0" max="1" step="0.002" value="1" aria-label="生长进度">
        </div>
      </div>
      <span class="ga-time-readout" id="ga-readout">100% · ${spec.duration.toFixed(1)}s</span>
      <select class="ga-speed-sel" id="ga-speed" title="播放倍速">
        <option value="0.5">0.5×</option>
        <option value="1" selected>1×</option>
        <option value="1.5">1.5×</option>
        <option value="2">2×</option>
      </select>
    </div>
    ${sceneMode ? `
    <div class="ga-scene-bar">
      <div class="ga-presets" role="group" aria-label="群落错峰模式">
        <span class="ga-scene-label">群落错峰</span>
        ${sceneStaggerModes.map(m => {
          const meta = SCENE_STAGGER_META[m]
          return `<button type="button" class="ga-pill" data-ga-stagger="${m}" aria-pressed="${m === sceneCfg.staggerMode}" title="${meta.title}">${meta.icon} ${meta.label}</button>`
        }).join('')}
      </div>
      <label class="ga-check-inline" title="让画笔刷出的草地草簇同步随波纹弹性长出">
        <input type="checkbox" id="ga-scene-grass" checked>
        <span>🌿 联动刷草</span>
      </label>
    </div>` : ''}
  `

  stageHost.append(dock)

  const q = <T extends HTMLElement>(sel: string) => dock.querySelector<T>(sel)
  const playBtn = q<HTMLButtonElement>('#ga-play-btn')!
  const replayBtn = q<HTMLButtonElement>('#ga-replay-btn')!
  const loopBtn = q<HTMLButtonElement>('#ga-loop-btn')!
  const pingPongBtn = q<HTMLButtonElement>('#ga-pingpong-btn')!
  const scrubInput = q<HTMLInputElement>('#ga-scrub')!
  const trackFill = q<HTMLElement>('#ga-track-fill')!
  const barWood = q<HTMLElement>('#ga-bar-wood')!
  const barLeaf = q<HTMLElement>('#ga-bar-leaf')!
  const barFlower = q<HTMLElement>('#ga-bar-flower')!
  const readoutEl = q<HTMLElement>('#ga-readout')!
  const stageBadgeEl = q<HTMLElement>('#ga-stage-badge')!
  const speedSel = q<HTMLSelectElement>('#ga-speed')!
  const drawerEl = q<HTMLElement>('#ga-drawer')!
  const drawerBtn = q<HTMLButtonElement>('#ga-drawer-btn')!
  const closeBtn = q<HTMLButtonElement>('#ga-close-btn')!
  const exportTopBtn = q<HTMLButtonElement>('#ga-export-top-btn')
  const exportShortcutBtn = q<HTMLButtonElement>('#ga-export-glb-btn')

  const pDuration = q<HTMLInputElement>('#ga-p-duration')!
  const oDuration = q<HTMLElement>('#ga-o-duration')!
  const pOvershoot = q<HTMLInputElement>('#ga-p-overshoot')!
  const oOvershoot = q<HTMLElement>('#ga-o-overshoot')!
  const pCascade = q<HTMLInputElement>('#ga-p-cascade')!
  const oCascade = q<HTMLElement>('#ga-o-cascade')!
  const pUncurl = q<HTMLInputElement>('#ga-p-uncurl')!
  const oUncurl = q<HTMLElement>('#ga-o-uncurl')!
  const pTint = q<HTMLInputElement>('#ga-p-tint')!
  const oTint = q<HTMLElement>('#ga-o-tint')!
  const pWood = q<HTMLInputElement>('#ga-p-wood')
  const oWood = q<HTMLElement>('#ga-o-wood')
  const pStagger = q<HTMLInputElement>('#ga-p-stagger')
  const oStagger = q<HTMLElement>('#ga-o-stagger')
  const pKeepWood = q<HTMLInputElement>('#ga-p-keepwood')!
  const sceneGrassCb = q<HTMLInputElement>('#ga-scene-grass')
  const stageRailEl = q<HTMLElement>('#ga-stage-rail')!
  const harvestBarEl = q<HTMLElement>('#ga-harvest-bar')!
  const stageFromSel = q<HTMLSelectElement>('#ga-stage-from')!
  const stageToSel = q<HTMLSelectElement>('#ga-stage-to')!
  const stageFullBtn = q<HTMLButtonElement>('#ga-stage-full-btn')!

  const syncHarvestFruits = () => {
    if (!harvestBarEl || !cb.getHarvestFruits) return
    const fruits = cb.getHarvestFruits()
    const isStaged = spec.preset === 'farm-stages'
    if (!isStaged || fruits.length === 0) {
      harvestBarEl.hidden = true
      harvestBarEl.style.display = 'none'
      harvestBarEl.innerHTML = ''
      return
    }
    harvestBarEl.hidden = false
    harvestBarEl.style.display = 'flex'
    const anyHarvested = fruits.some(f => f.harvested)
    harvestBarEl.innerHTML = `
      <span style="color:#365c3e;font-weight:600" title="每颗果实均具备独立子骨骼 (Bone_Fruit_01..0N) 与独立子网格 (Fruit_01..0N)，点击可在视口实时测试采摘效果">🧺 采摘测试 (${fruits.filter(f => !f.harvested).length}/${fruits.length})</span>
      ${fruits.map(f => `<button type="button" class="ga-stage-node" data-ga-harvest="${f.index}" aria-pressed="${!f.harvested}" style="${f.harvested ? 'opacity:0.45;text-decoration:line-through' : ''}" title="${f.id} · 骨骼 ${f.boneName} · 挂载点 [${f.pivot.map(v => v.toFixed(2)).join(', ')}]">${f.harvested ? '✓ 已摘' : '🍎'} #${f.index + 1}</button>`).join('')}
      ${anyHarvested ? '<button type="button" class="ga-stage-full-btn" data-ga-harvest="reset" title="恢复全部果实挂果显示">↺ 恢复挂果</button>' : '<button type="button" class="ga-stage-full-btn" data-ga-harvest="all" title="测试一键全部采摘后仅剩植株枝叶的状态">一键全摘</button>'}
    `
    for (const btn of harvestBarEl.querySelectorAll<HTMLButtonElement>('[data-ga-harvest]')) {
      btn.onclick = () => {
        if (!cb.onToggleHarvestFruit) return
        const raw = btn.dataset.gaHarvest || ''
        if (raw === 'reset' || raw === 'all') {
          cb.onToggleHarvestFruit(raw)
        } else {
          cb.onToggleHarvestFruit(Number(raw))
        }
        syncHarvestFruits()
      }
    }
  }

  const currentStageAt = (p: number): number => {
    if (spec.preset === 'farm-stages' || spec.fromStage !== undefined || spec.toStage !== undefined) {
      const a = spec.fromStage ?? 0
      const b = spec.toStage ?? 5
      return a + (b - a) * p
    }
    return p * 4
  }

  const stageNameFor = (p: number): string => {
    if (spec.preset === 'farm-stages' || spec.fromStage !== undefined || spec.toStage !== undefined) {
      const s = currentStageAt(p)
      const nearest = FARM_STAGES[Math.min(5, Math.max(0, Math.round(s)))]
      return `${nearest.icon} ${nearest.label}期 · S${s.toFixed(1)}`
    }
    if (p <= 0.01) return '破土待发'
    if (p >= 0.995) return '成熟完成'
    if (sceneMode) {
      if (p < 0.30) return '波纹破土'
      if (p < 0.72) return '群落涌现'
      return '满园绽放'
    }
    if (!spec.keepWood && p < spec.leafStart) return '抽干拔节'
    if (p < spec.flowerStart) return spec.keepWood ? '嫩叶萌发' : '分枝展叶'
    return '花果绽放'
  }

  const syncStageBars = () => {
    const isStaged = spec.preset === 'farm-stages'
    stageRailEl.hidden = !isStaged
    syncHarvestFruits()
    if (isStaged) {
      const a = spec.fromStage ?? 0
      const b = spec.toStage ?? 5
      const lo = Math.min(a, b)
      const hi = Math.max(a, b)
      const curS = currentStageAt(progress)
      const curRounded = Math.round(curS)
      stageFromSel.value = String(Math.round(a))
      stageToSel.value = String(Math.round(b))
      for (const btn of dock.querySelectorAll<HTMLButtonElement>('[data-ga-stage]')) {
        const idx = Number(btn.dataset.gaStage)
        const isCurrent = Math.abs(curS - idx) < 0.26 || (curRounded === idx && Math.abs(curS - idx) <= 0.5)
        const inRange = idx >= lo - 1e-3 && idx <= hi + 1e-3
        btn.classList.toggle('is-current', isCurrent)
        btn.classList.toggle('in-range', inRange && !isCurrent)
      }
      barWood.style.left = '0%'
      barWood.style.width = '40%'
      barLeaf.style.left = '20%'
      barLeaf.style.width = '60%'
      barFlower.style.left = '60%'
      barFlower.style.width = '40%'
      return
    }
    const wEnd = spec.keepWood ? 0 : spec.woodRatio * 100
    barWood.style.left = '0%'
    barWood.style.width = `${wEnd.toFixed(1)}%`
    barLeaf.style.left = `${(spec.leafStart * 100).toFixed(1)}%`
    barLeaf.style.width = `${Math.max(5, (0.94 - spec.leafStart) * 100).toFixed(1)}%`
    barFlower.style.left = `${(spec.flowerStart * 100).toFixed(1)}%`
    barFlower.style.width = `${Math.max(4, (1.0 - spec.flowerStart) * 100).toFixed(1)}%`
  }

  const syncUi = () => {
    playBtn.textContent = playing ? '⏸' : '▶'
    loopBtn.setAttribute('aria-pressed', String(loop))
    pingPongBtn.setAttribute('aria-pressed', String(pingPong))
    scrubInput.value = progress.toFixed(4)
    trackFill.style.width = `${(progress * 100).toFixed(2)}%`
    const curSec = progress * spec.duration
    readoutEl.textContent = `${Math.round(progress * 100)}% · ${curSec.toFixed(1)}/${spec.duration.toFixed(1)}s`
    stageBadgeEl.textContent = stageNameFor(progress)
    toggleButton?.setAttribute('aria-pressed', String(open))
    syncStageBars()
  }

  const syncSlidersFromSpec = () => {
    pDuration.value = String(spec.duration)
    oDuration.textContent = `${spec.duration.toFixed(1)}s`
    pOvershoot.value = String(spec.overshoot)
    oOvershoot.textContent = `${Math.round(spec.overshoot * 100)}%`
    pCascade.value = String(spec.cascade)
    oCascade.textContent = `${Math.round(spec.cascade * 100)}%`
    pUncurl.value = String(spec.uncurl)
    oUncurl.textContent = `${Math.round(spec.uncurl * 100)}%`
    pTint.value = String(spec.sproutTint)
    oTint.textContent = `${Math.round(spec.sproutTint * 100)}%`
    if (pWood && oWood) {
      pWood.value = String(spec.woodRatio)
      oWood.textContent = `${Math.round(spec.woodRatio * 100)}%`
    }
    if (pStagger && oStagger) {
      pStagger.value = String(sceneCfg.staggerSpread)
      oStagger.textContent = `${Math.round(sceneCfg.staggerSpread * 100)}%`
    }
    pKeepWood.checked = spec.keepWood
    for (const btn of dock.querySelectorAll<HTMLButtonElement>('[data-ga-preset]')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.gaPreset === spec.preset))
    }
    for (const btn of dock.querySelectorAll<HTMLButtonElement>('[data-ga-stagger]')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.gaStagger === sceneCfg.staggerMode))
    }
    syncUi()
  }

  const emit = () => {
    syncUi()
    cb.onProgress(progress, { ...spec }, { ...sceneCfg }, playing)
  }

  const setProgress = (p: number) => {
    progress = Math.max(0, Math.min(1, p))
    holdTimer = 0
    emit()
  }

  const play = (fromStart = false) => {
    if (!open) {
      open = true
      dock.hidden = false
      cb.onOpenChange?.(true)
    }
    if (fromStart || (progress >= 0.999 && direction === 1)) {
      progress = 0
      direction = 1
    } else if (progress <= 0.001 && direction === -1) {
      direction = 1
    }
    playing = true
    holdTimer = 0
    lastTickMs = performance.now()
    emit()
  }

  const pause = () => {
    playing = false
    syncUi()
  }

  const replay = () => {
    direction = 1
    play(true)
  }

  const openDock = (autoPlay = true) => {
    if (!open) {
      open = true
      dock.hidden = false
      cb.onOpenChange?.(true)
    }
    if (autoPlay) replay()
    else emit()
  }

  const closeDock = () => {
    if (!open && progress >= 0.999) return
    playing = false
    open = false
    dock.hidden = true
    drawerEl.hidden = true
    drawerBtn.setAttribute('aria-expanded', 'false')
    progress = spec.preset === 'farm-stages'
      ? (() => {
          const a = spec.fromStage ?? 0
          const b = spec.toStage ?? 5
          return Math.abs(b - a) > 1e-4 ? Math.max(0, Math.min(1, (4 - a) / (b - a))) : 1
        })()
      : 1
    direction = 1
    cb.onOpenChange?.(false)
    syncUi()
    // Force exact mature Stage 4 rest pose on close
    cb.onProgress(1, { ...spec, preset: 'bouncy-build', fromStage: undefined, toStage: undefined }, { ...sceneCfg }, false)
  }

  const setStage = (stage: number | string) => {
    const targetS = resolveFarmStageIndex(stage, 4)
    if (spec.preset !== 'farm-stages') {
      spec = defaultGrowthSpec('farm-stages')
    }
    let a = spec.fromStage ?? 0
    let b = spec.toStage ?? 5
    const lo = Math.min(a, b)
    const hi = Math.max(a, b)
    if (targetS < lo || targetS > hi) {
      a = 0
      b = 5
      spec.fromStage = 0
      spec.toStage = 5
    }
    if (!open) {
      open = true
      dock.hidden = false
      cb.onOpenChange?.(true)
    }
    playing = false
    holdTimer = 0
    progress = Math.abs(b - a) > 1e-4 ? Math.max(0, Math.min(1, (targetS - a) / (b - a))) : 1
    syncSlidersFromSpec()
    emit()
  }

  const setStageRange = (fromStage: number | string, toStage: number | string, autoReplay = true) => {
    const a = resolveFarmStageIndex(fromStage, 0)
    const b = resolveFarmStageIndex(toStage, 5)
    if (spec.preset !== 'farm-stages') {
      spec = defaultGrowthSpec('farm-stages')
    }
    spec.fromStage = a
    spec.toStage = b
    // Adjust duration proportionally to stage span (min 0.8s)
    const span = Math.max(0.5, Math.abs(b - a))
    spec.duration = Number(Math.max(0.8, Math.min(12, span * 1.35)).toFixed(2))
    syncSlidersFromSpec()
    if (open && autoReplay) replay()
    else if (open) emit()
  }

  const setPreset = (preset: GrowthPresetId, autoReplay = true) => {
    if (!(preset in GROWTH_PRESETS)) return
    spec = defaultGrowthSpec(preset)
    if (sceneMode) {
      spec.duration = Math.min(8, Number((spec.duration * 1.4).toFixed(2)))
    }
    syncSlidersFromSpec()
    if (open && autoReplay) replay()
    else if (open) emit()
  }

  const setSceneStaggerMode = (mode: SceneStaggerMode) => {
    if (!(mode in SCENE_STAGGER_META)) return
    sceneCfg.staggerMode = mode
    syncSlidersFromSpec()
    if (open) replay()
  }

  const setSpecPatch = (patch: Partial<GrowthAnimSpec>): GrowthAnimSpec => {
    spec = parseGrowthSpec({ ...spec, ...patch, preset: patch.preset ?? spec.preset })
    syncSlidersFromSpec()
    if (open) emit()
    return { ...spec }
  }

  const setSceneConfigPatch = (patch: Partial<SceneGrowthConfig>): SceneGrowthConfig => {
    if (patch.staggerMode && patch.staggerMode in SCENE_STAGGER_META) {
      sceneCfg.staggerMode = patch.staggerMode
    }
    if (typeof patch.staggerSpread === 'number' && Number.isFinite(patch.staggerSpread)) {
      sceneCfg.staggerSpread = Math.max(0, Math.min(0.72, patch.staggerSpread))
    }
    if (typeof patch.includeGrass === 'boolean') {
      sceneCfg.includeGrass = patch.includeGrass
      if (sceneGrassCb) sceneGrassCb.checked = patch.includeGrass
    }
    syncSlidersFromSpec()
    if (open) emit()
    return { ...sceneCfg }
  }

  const setPlaybackOptions = (opts: { loop?: boolean; pingPong?: boolean; speed?: number }) => {
    if (typeof opts.loop === 'boolean') loop = opts.loop
    if (typeof opts.pingPong === 'boolean') {
      pingPong = opts.pingPong
      if (!pingPong) direction = 1
    }
    if (typeof opts.speed === 'number' && Number.isFinite(opts.speed)) {
      speed = Math.max(0.25, Math.min(4, opts.speed))
      speedSel.value = String(speed)
    }
    syncUi()
  }

  // Bind UI controls
  if (toggleButton) {
    toggleButton.onclick = () => {
      if (open) closeDock()
      else openDock(true)
    }
  }
  playBtn.onclick = () => {
    if (playing) pause()
    else play(progress >= 0.995)
  }
  replayBtn.onclick = () => replay()
  loopBtn.onclick = () => {
    loop = !loop
    syncUi()
  }
  pingPongBtn.onclick = () => {
    pingPong = !pingPong
    if (!pingPong) direction = 1
    syncUi()
  }
  scrubInput.oninput = () => {
    playing = false
    setProgress(Number(scrubInput.value))
  }
  speedSel.onchange = () => {
    speed = Math.max(0.25, Math.min(4, Number(speedSel.value) || 1))
  }
  drawerBtn.onclick = () => {
    drawerEl.hidden = !drawerEl.hidden
    drawerBtn.setAttribute('aria-expanded', String(!drawerEl.hidden))
  }
  closeBtn.onclick = () => closeDock()
  if (exportTopBtn && cb.onRequestExportGlb) {
    exportTopBtn.onclick = () => cb.onRequestExportGlb?.()
  }
  if (exportShortcutBtn && cb.onRequestExportGlb) {
    exportShortcutBtn.onclick = () => cb.onRequestExportGlb?.()
  }

  for (const btn of dock.querySelectorAll<HTMLButtonElement>('[data-ga-preset]')) {
    btn.onclick = () => setPreset(btn.dataset.gaPreset as GrowthPresetId, true)
  }
  for (const btn of dock.querySelectorAll<HTMLButtonElement>('[data-ga-stage]')) {
    btn.onclick = () => setStage(Number(btn.dataset.gaStage))
  }
  stageFromSel.onchange = () => {
    setStageRange(Number(stageFromSel.value), Number(stageToSel.value), true)
  }
  stageToSel.onchange = () => {
    setStageRange(Number(stageFromSel.value), Number(stageToSel.value), true)
  }
  stageFullBtn.onclick = () => {
    setStageRange(0, 5, true)
  }
  for (const btn of dock.querySelectorAll<HTMLButtonElement>('[data-ga-stagger]')) {
    btn.onclick = () => setSceneStaggerMode(btn.dataset.gaStagger as SceneStaggerMode)
  }
  if (sceneGrassCb) {
    sceneGrassCb.onchange = () => {
      sceneCfg.includeGrass = sceneGrassCb.checked
      if (open) emit()
    }
  }

  pDuration.oninput = () => {
    spec.duration = Number(pDuration.value) || 1.8
    oDuration.textContent = `${spec.duration.toFixed(1)}s`
    syncUi()
  }
  pOvershoot.oninput = () => {
    spec.overshoot = Number(pOvershoot.value)
    oOvershoot.textContent = `${Math.round(spec.overshoot * 100)}%`
    if (open) emit()
  }
  pCascade.oninput = () => {
    spec.cascade = Number(pCascade.value)
    oCascade.textContent = `${Math.round(spec.cascade * 100)}%`
    if (open) emit()
  }
  pUncurl.oninput = () => {
    spec.uncurl = Number(pUncurl.value)
    oUncurl.textContent = `${Math.round(spec.uncurl * 100)}%`
    if (open) emit()
  }
  pTint.oninput = () => {
    spec.sproutTint = Number(pTint.value)
    oTint.textContent = `${Math.round(spec.sproutTint * 100)}%`
    if (open) emit()
  }
  if (pWood && oWood) {
    pWood.oninput = () => {
      spec.woodRatio = Number(pWood.value)
      oWood.textContent = `${Math.round(spec.woodRatio * 100)}%`
      if (open) emit()
    }
  }
  if (pStagger && oStagger) {
    pStagger.oninput = () => {
      sceneCfg.staggerSpread = Number(pStagger.value)
      oStagger.textContent = `${Math.round(sceneCfg.staggerSpread * 100)}%`
      if (open) emit()
    }
  }
  pKeepWood.onchange = () => {
    spec.keepWood = pKeepWood.checked
    if (open) emit()
  }

  // Stop dock pointer events from orbiting the 3D camera underneath
  dock.addEventListener('pointerdown', ev => ev.stopPropagation())
  dock.addEventListener('wheel', ev => ev.stopPropagation())

  // Spacebar play/pause when timeline dock is open and focus is not inside a text input
  const onKeyDown = (ev: KeyboardEvent) => {
    if (!open || ev.code !== 'Space' || ev.ctrlKey || ev.metaKey || ev.altKey) return
    const tag = (ev.target as HTMLElement | null)?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return
    ev.preventDefault()
    if (playing) pause()
    else play(progress >= 0.995)
  }
  window.addEventListener('keydown', onKeyDown)

  syncSlidersFromSpec()

  return {
    element: dock,
    isOpen: () => open,
    isPlaying: () => playing,
    getProgress: () => progress,
    getStage: () => currentStageAt(progress),
    getSpec: () => ({ ...spec }),
    getSceneConfig: () => ({ ...sceneCfg }),
    open: openDock,
    close: closeDock,
    toggle: () => { if (open) closeDock(); else openDock(true) },
    play,
    pause,
    replay,
    setProgress,
    setStage,
    setStageRange,
    setPreset,
    setSpecPatch,
    setSceneStaggerMode,
    setSceneConfigPatch,
    setPlaybackOptions,
    getPlaybackOptions: () => ({ loop, pingPong, speed }),
    syncHarvestFruits,
    tick(nowMs: number): boolean {
      if (!open || !playing) {
        lastTickMs = nowMs
        return false
      }
      const rawDt = lastTickMs > 0 ? (nowMs - lastTickMs) * 0.001 : 0.016
      lastTickMs = nowMs
      const dt = Math.min(0.08, Math.max(0, rawDt)) * speed
      if (dt <= 0) return false

      // Brief 0.65s hold at 100% rest pose before restarting loop so viewer can admire mature silhouette!
      if (holdTimer > 0) {
        holdTimer -= dt
        if (holdTimer > 0) return false
        if (pingPong) {
          direction = -1
        } else {
          progress = 0
          direction = 1
        }
      }

      const deltaP = dt / Math.max(0.25, spec.duration)
      progress += deltaP * direction

      if (progress >= 1) {
        progress = 1
        if (loop) {
          holdTimer = pingPong ? 0.45 : 0.65
        } else {
          playing = false
        }
      } else if (progress <= 0) {
        progress = 0
        if (pingPong && loop) {
          direction = 1
          holdTimer = 0.25
        } else {
          playing = false
        }
      }

      emit()
      return true
    },
    suspendForExport(): () => void {
      const wasPlaying = playing
      const savedProgress = progress
      if (open) {
        playing = false
        // Restore exact untouched Mature Stage 4 rest pose before export baking
        cb.onProgress(1, { ...spec, preset: 'bouncy-build', fromStage: undefined, toStage: undefined }, { ...sceneCfg }, false)
      }
      return () => {
        if (open) {
          progress = savedProgress
          playing = wasPlaying
          lastTickMs = performance.now()
          cb.onProgress(progress, { ...spec }, { ...sceneCfg }, playing)
          syncUi()
        }
      }
    },
    dispose() {
      window.removeEventListener('keydown', onKeyDown)
      dock.remove()
    },
  }
}
