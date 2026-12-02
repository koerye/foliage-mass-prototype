// Non-modal right-docked Preset Library drawer with zero-jank click-to-preview,
// double-click-to-apply-and-close, 1-click revert to pre-browse snapshot,
// real-time cover thumbnail capture, save/overwrite/rename/delete, and bundle import/export.
import './presets.css'
import { ecologicalCategories, ecologicalMeta, inferSavedPresetEcoCategory, type EcologicalCategory } from '../ecology'
import type { LightingPreset } from '../viewport'
import type { PresetScope, PresetStore, SavedPreset, SavedPresetKind, SavedPresetPayload } from './preset-store'
import type { SavedTextureMap } from './texture-serialize'

export interface CurrentCapture<T> {
  defaultName: string
  kind: SavedPresetKind
  kindLabel: string
  triangles: number
  lighting: LightingPreset
  thumbnail: string
  payload: T
  textures?: SavedTextureMap
  ecoCategory?: EcologicalCategory | 'rock'
  canSave?: boolean
  emptyReason?: string
}

export interface ShowcaseOption<T> {
  id: string
  name: string
  subtitle: string
  tag: string
  lighting: LightingPreset
  thumbnail: string
  ecoCategory?: EcologicalCategory | 'rock'
  build: () => T
}

export interface PresetLibraryHost<T extends SavedPresetPayload, S> {
  scope: PresetScope
  store: PresetStore
  /** Optional custom tab labels (e.g. '🪨 内置石头' / '★ 我的石头' for Rock Studio). */
  showcasesTabLabel?: string
  mineTabLabel?: string
  /** Opt-in ecological category filter chips & card badges (omitted in Rock Studio). */
  ecoFilters?: boolean
  /** Optional built-in curated showcases displayed in a dedicated tab with click preview & delete/restore. */
  showcases?: ShowcaseOption<T>[]
  /** Optional set of user-deleted/hidden built-in showcase IDs. */
  getHiddenShowcaseIds?(): ReadonlySet<string>
  /** Optional hook to delete a built-in showcase from the case library. */
  deleteShowcase?(showcase: ShowcaseOption<T>): void | Promise<void>
  /** Optional hook to restore all deleted built-in showcases. */
  restoreShowcases?(): void | Promise<void>
  /** Capture the live scene/tree state + fresh 3D thumbnail for saving. */
  capture(): CurrentCapture<T>
  /** Snapshot current working state before entering hover live-preview. */
  snapshotState(): S
  /** Restore working state when hover live-preview ends without clicking. */
  restoreState(snapshot: S): void
  /** Live-preview a saved preset directly in the 3D viewport (non-destructive). */
  preview(preset: SavedPreset<T>): void
  /** Permanently apply a saved preset to the workspace. */
  apply(preset: SavedPreset<T>): void | Promise<void>
  /** Optional hook when user applies a built-in showcase (defaults to `apply`). */
  applyShowcase?(showcase: ShowcaseOption<T>): void | Promise<void>
  /** Notify status / error toast. */
  message(text: string, error?: boolean): void
  /** Optional callback whenever active saved preset id changes (e.g. sync #preset select). */
  onActiveChange?(id: string | undefined): void
}

const fmt = new Intl.NumberFormat('zh-CN')
const esc = (s: string) => s
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;')

function formatDate(iso: string) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

export type PresetLibraryTab = 'mine' | 'showcases'

export interface PresetLibraryController {
  open(focusSaveInput?: boolean, tab?: PresetLibraryTab): void
  close(): void
  toggle(tab?: PresetLibraryTab): void
  isOpen(): boolean
  isPreviewing(): boolean
  getActiveId(): string | undefined
  setActiveId(id: string | undefined): void
  setActiveShowcaseId(id: string | undefined): void
  refreshCapture(syncName?: boolean): void
  refreshShowcases(): void
  dispose(): void
}

export function mountPresetLibrary<T extends SavedPresetPayload, S>(
  host: PresetLibraryHost<T, S>,
): PresetLibraryController {
  const isRockScope = host.scope === 'rock'
  const showcasesTabLabel = host.showcasesTabLabel ?? (isRockScope ? '🪨 内置石头' : '✿ 案例库')
  const mineTabLabel = host.mineTabLabel ?? (isRockScope ? '★ 我的石头' : '★ 我的预设')
  const fallbackIcon = isRockScope ? '🪨' : '🌿'
  const showcaseIcon = isRockScope ? '🪨' : '✿'
  const showcases = host.showcases ?? []
  const hasShowcases = showcases.length > 0
  const canDeleteShowcase = Boolean(host.deleteShowcase)
  const getVisibleShowcases = () => {
    const hidden = host.getHiddenShowcaseIds?.()
    return hidden && hidden.size ? showcases.filter(s => !hidden.has(s.id)) : showcases
  }
  const getHiddenShowcaseCount = () => {
    const hidden = host.getHiddenShowcaseIds?.()
    if (!hidden || !hidden.size) return 0
    return showcases.filter(s => hidden.has(s.id)).length
  }
  const drawer = document.createElement('aside')
  drawer.className = 'pl-drawer'
  drawer.id = 'preset-library-drawer'
  drawer.setAttribute('aria-label', hasShowcases ? `${showcasesTabLabel}与${mineTabLabel}（单击预览 · 双击返回）` : `${mineTabLabel}（单击预览 · 双击返回）`)
  drawer.hidden = true
  drawer.innerHTML = `
    <header class="pl-head">
      ${hasShowcases
        ? `<div class="pl-tabs" role="tablist">
            <button type="button" data-pl-tab="showcases" aria-pressed="false">${showcasesTabLabel} <span class="pl-badge" id="pl-showcase-count">${getVisibleShowcases().length}</span></button>
            <button type="button" data-pl-tab="mine" aria-pressed="true">${mineTabLabel} <span class="pl-badge" id="pl-count">0</span></button>
          </div>`
        : `<h3>${mineTabLabel} <span class="pl-badge" id="pl-count">0</span></h3>`}
      <button type="button" class="pl-close" id="pl-close">收起</button>
    </header>
    <section class="pl-capture" id="pl-capture-box">
      <div class="pl-thumb-box">
        <img id="pl-cap-img" alt="当前 3D 实时封面">
        <button type="button" class="pl-thumb-refresh" id="pl-cap-refresh" title="按当前 3D 视角重新截取封面">🔄 刷新封面</button>
      </div>
      <div class="pl-capture-form">
        <input id="pl-cap-name" type="text" maxlength="80" placeholder="${isRockScope ? '输入石头名称（如：苔藓方巨岩 / 断层砂岩）' : '输入预设名称（如：风吹老柳 / 夕阳红枫）'}">
        <div class="pl-meta-line" id="pl-cap-meta"></div>
        <div class="pl-capture-btns">
          <button type="button" class="primary" id="pl-save-new">★ 保存为新预设</button>
          <button type="button" class="pl-update-btn" id="pl-overwrite-active" hidden>覆盖当前预设</button>
        </div>
      </div>
    </section>
    <div class="pl-toolbar">
      <input id="pl-search" class="pl-search" type="search" placeholder="${isRockScope ? '搜索已保存石头…' : '搜索已保存预设…'}">
      <span class="pl-hint-pill" title="仅在单击卡片时载入并预览，鼠标划过与滚动列表不触发跳动；双击应用并收起面板">单击预览 · 双击返回</span>
    </div>
    ${host.ecoFilters
      ? `<div class="pl-eco-bar" id="pl-eco-bar" role="group" aria-label="生态分类筛选">
          <button type="button" class="pl-eco-chip" data-pl-eco="all" aria-pressed="true">全部</button>
          ${ecologicalCategories.map(c => `<button type="button" class="pl-eco-chip" data-pl-eco="${c}" aria-pressed="false">${ecologicalMeta[c].icon} ${ecologicalMeta[c].label}</button>`).join('')}
        </div>`
      : ''}
    <div class="pl-grid-wrap" id="pl-grid-wrap">
      <div class="pl-grid" id="pl-grid"></div>
      <div class="pl-empty" id="pl-empty" hidden>
        ${isRockScope
          ? '还没有保存的自定义石头预设。<br>调好造型或切到「💎 路线 C2」后，填个名字点上方「★ 保存为新预设」，即可带 3D 封面收藏、改名、删除并同步到场景组装。'
          : '还没有保存的预设。<br>在左侧调好植物后，填个名字点上方「★ 保存为新预设」，即可带 3D 缩略图永久收藏并随时单击预览。'}
      </div>
      <div class="pl-restore-bar" id="pl-restore-bar" hidden></div>
    </div>
    <div class="pl-preview-bar" id="pl-preview-bar" hidden>
      <span id="pl-preview-text">👁 当前预设</span>
      <div class="pl-preview-actions">
        <button type="button" class="pl-restore-orig" id="pl-restore-orig" title="还原打开预设库前的原模型">↺ 还原</button>
      </div>
    </div>
    <footer class="pl-foot">
      <div class="pl-foot-storage" id="pl-storage-info"><span class="pl-foot-dot"></span><span>本地预设库</span></div>
      <div class="pl-foot-btns">
        <input id="pl-import-file" type="file" accept=".json,application/json" hidden>
        <button type="button" id="pl-import-btn" title="导入预设库合集 JSON">导入</button>
        <button type="button" id="pl-export-btn" title="导出当前预设库合集备份">导出合集</button>
      </div>
    </footer>`
  document.body.append(drawer)

  const q = <E extends HTMLElement = HTMLElement>(sel: string) => drawer.querySelector(sel) as E
  const countEl = q('#pl-count')
  const showcaseCountEl = drawer.querySelector<HTMLElement>('#pl-showcase-count')
  const previewBar = q('#pl-preview-bar')
  const previewText = q('#pl-preview-text')
  const restoreOrigBtn = q<HTMLButtonElement>('#pl-restore-orig')
  const captureBox = q('#pl-capture-box')
  const capImg = q<HTMLImageElement>('#pl-cap-img')
  const capName = q<HTMLInputElement>('#pl-cap-name')
  const capMeta = q('#pl-cap-meta')
  const saveNewBtn = q<HTMLButtonElement>('#pl-save-new')
  const overwriteBtn = q<HTMLButtonElement>('#pl-overwrite-active')
  const searchInput = q<HTMLInputElement>('#pl-search')
  const gridWrap = q('#pl-grid-wrap')
  const gridEl = q('#pl-grid')
  const emptyEl = q('#pl-empty')
  const restoreBar = q('#pl-restore-bar')
  const storageInfo = q('#pl-storage-info')
  const importFile = q<HTMLInputElement>('#pl-import-file')
  const tabBtns = [...(drawer.querySelectorAll<HTMLButtonElement>('[data-pl-tab]') ?? [])]
  const ecoBar = host.ecoFilters ? drawer.querySelector<HTMLElement>('#pl-eco-bar') : null
  const ecoChips = ecoBar ? [...(ecoBar.querySelectorAll<HTMLButtonElement>('[data-pl-eco]') ?? [])] : []

  let currentTab: PresetLibraryTab = 'mine'
  let activeEco: 'all' | EcologicalCategory = 'all'
  let activeId: string | undefined
  let activeShowcaseId: string | undefined
  // Pre-browse snapshot captured right before the first click in this drawer session (enables 1-click「↺ 还原」)
  let openSnapshot: { state: S; activeId?: string; activeShowcaseId?: string } | undefined
  let lastApplied: { key: string; at: number } | undefined
  let showcaseApplySeq = 0
  let saveSeq = 0
  let pendingShowcaseApply: { id: string; seq: number; promise: Promise<boolean> } | undefined
  let pendingShowcaseRollback: {
    seq: number
    prevActiveId: string | undefined
    prevActiveShowcaseId: string | undefined
    prevCapName: string
    hadOpenSnapshot: boolean
  } | undefined
  let activeFork: { id: string; token: symbol } | undefined
  let inSyncApplyShowcase = false
  let disposed = false
  const showcaseEcoCache = new Map<string, EcologicalCategory | 'rock'>()

  const showcaseToPreset = (s: ShowcaseOption<T>): SavedPreset<T> => ({
    id: 'showcase:' + s.id,
    scope: host.scope,
    name: s.name,
    kind: 'multi',
    kindLabel: s.tag,
    triangles: 0,
    lighting: s.lighting,
    thumbnail: s.thumbnail,
    createdAt: '',
    updatedAt: '',
    payload: s.build(),
    ...(s.ecoCategory ? { ecoCategory: s.ecoCategory } : {}),
  })

  const getShowcaseEco = (s: ShowcaseOption<T>): EcologicalCategory | 'rock' => {
    if (s.ecoCategory) return s.ecoCategory
    const cached = showcaseEcoCache.get(s.id)
    if (cached) return cached
    const eco = inferSavedPresetEcoCategory(showcaseToPreset(s))
    showcaseEcoCache.set(s.id, eco)
    return eco
  }

  const matchesEcoSearch = (eco: EcologicalCategory | 'rock', kw: string): boolean => {
    const meta = ecologicalMeta[eco]
    return meta.label.toLowerCase().includes(kw) || meta.tags.some(t => t.toLowerCase().includes(kw))
  }

  let renamingId: string | undefined
  let confirmDeleteId: string | undefined
  let confirmTimer: ReturnType<typeof setTimeout> | undefined
  let confirmDeleteCaseId: string | undefined
  let confirmCaseTimer: ReturnType<typeof setTimeout> | undefined

  const clearConfirmTimers = () => {
    if (confirmTimer !== undefined) { clearTimeout(confirmTimer); confirmTimer = undefined }
    if (confirmCaseTimer !== undefined) { clearTimeout(confirmCaseTimer); confirmCaseTimer = undefined }
    confirmDeleteId = undefined
    confirmDeleteCaseId = undefined
  }

  const clearPreviewBanner = () => {
    previewBar.hidden = true
  }

  const setTab = (tab: PresetLibraryTab) => {
    const next: PresetLibraryTab = hasShowcases && tab === 'showcases' ? 'showcases' : 'mine'
    if (next !== currentTab) {
      clearConfirmTimers()
    }
    currentTab = next
    for (const b of tabBtns) b.setAttribute('aria-pressed', String(b.dataset.plTab === currentTab))
    captureBox.hidden = currentTab === 'showcases'
    searchInput.placeholder = currentTab === 'showcases' ? '搜索内置案例库…' : '搜索已保存预设…'
    if (currentTab === 'mine' && !drawer.hidden) refreshCapture(false)
    renderGrid()
  }
  for (const b of tabBtns) b.onclick = () => setTab(b.dataset.plTab as PresetLibraryTab)
  for (const chip of ecoChips) {
    chip.onclick = () => {
      activeEco = (chip.dataset.plEco as 'all' | EcologicalCategory) || 'all'
      for (const b of ecoChips) b.setAttribute('aria-pressed', String(b.dataset.plEco === activeEco))
      renderGrid()
    }
  }

  const updateCardClasses = () => {
    for (const card of gridEl.querySelectorAll<HTMLElement>('.pl-card')) {
      const pid = card.dataset.presetId
      const sid = card.dataset.showcaseId
      if (sid) {
        card.classList.toggle('is-active', sid === activeShowcaseId)
      } else {
        card.classList.toggle('is-active', Boolean(pid && pid === activeId))
      }
    }
  }

  const refreshCapture = (updateNameIfEmpty = false) => {
    const cap = host.capture()
    if (cap.thumbnail) {
      capImg.src = cap.thumbnail
      capImg.style.visibility = 'visible'
    } else {
      capImg.removeAttribute('src')
      capImg.style.visibility = 'hidden'
    }
    if (updateNameIfEmpty || !capName.value.trim()) {
      const existing = activeId ? host.store.get<T>(activeId) : undefined
      capName.value = existing ? existing.name : cap.defaultName
    }
    capMeta.textContent = cap.canSave === false
      ? (cap.emptyReason || '当前画布为空')
      : `${cap.kindLabel} · ${fmt.format(cap.triangles)} 面`
    saveNewBtn.disabled = cap.canSave === false
    const activePreset = activeId ? host.store.get<T>(activeId) : undefined
    overwriteBtn.hidden = !activePreset || cap.canSave === false
    if (activePreset) overwriteBtn.textContent = `覆盖「${activePreset.name.slice(0, 8)}」`
  }

  const updateStorageBadge = () => {
    storageInfo.innerHTML = host.store.storageMode === 'file'
      ? '<span class="pl-foot-dot"></span><span>本地落盘 user-presets/presets.json</span>'
      : '<span class="pl-foot-dot"></span><span>浏览器本地持久存储</span>'
  }

  const renderGrid = () => {
    const all = host.store.list<T>(host.scope)
    countEl.textContent = String(all.length)
    const visibleCases = getVisibleShowcases()
    const hiddenCaseCount = getHiddenShowcaseCount()
    if (showcaseCountEl) showcaseCountEl.textContent = String(visibleCases.length)
    restoreBar.hidden = true
    updateStorageBadge()
    const kw = searchInput.value.trim().toLowerCase()

    if (currentTab === 'showcases' && hasShowcases) {
      const filteredCases = visibleCases.filter(s => {
        const eco = host.ecoFilters ? getShowcaseEco(s) : undefined
        if (host.ecoFilters && activeEco !== 'all' && eco !== activeEco) return false
        if (!kw) return true
        return s.name.toLowerCase().includes(kw)
          || s.subtitle.toLowerCase().includes(kw)
          || s.tag.toLowerCase().includes(kw)
          || (eco ? matchesEcoSearch(eco, kw) : false)
      })
      emptyEl.hidden = filteredCases.length > 0
      if (!filteredCases.length) {
        if (visibleCases.length === 0 && hiddenCaseCount > 0) {
          emptyEl.innerHTML = `案例库中的素材已全部删除。${
            host.restoreShowcases
              ? `<div class="pl-empty-actions"><button type="button" class="pl-restore-btn" data-act="restore-cases">↺ 恢复全部内置案例（${hiddenCaseCount}）</button></div>`
              : ''
          }`
        } else {
          emptyEl.innerHTML = host.ecoFilters && activeEco !== 'all' && !kw
            ? `当前「${esc(ecologicalMeta[activeEco].label)}」分类暂无内置预设。`
            : '没有匹配的内置案例，试试清空搜索词或切换分类。'
          if (hiddenCaseCount > 0 && host.restoreShowcases) {
            restoreBar.hidden = false
            restoreBar.innerHTML = `<span>已删除 ${hiddenCaseCount} 个内置案例</span><button type="button" class="pl-restore-btn" data-act="restore-cases">↺ 恢复已删案例</button>`
          }
        }
        gridEl.innerHTML = ''
        return
      }
      gridEl.innerHTML = filteredCases.map(s => {
        const sid = esc(s.id)
        const name = esc(s.name)
        const sub = esc(s.subtitle)
        const tag = esc(s.tag)
        const eco = host.ecoFilters ? getShowcaseEco(s) : undefined
        const ecoMeta = eco ? ecologicalMeta[eco] : undefined
        const activeCls = s.id === activeShowcaseId ? 'is-active' : ''
        const isConfirmDel = confirmDeleteCaseId === s.id
        return `<article class="pl-card ${activeCls}" data-showcase-id="${sid}" title="单击预览并载入；双击应用并收起">
          <div class="pl-card-thumb">
            <div class="pl-card-noimg">${ecoMeta ? ecoMeta.icon : showcaseIcon}</div>
            ${s.thumbnail ? `<img src="${esc(s.thumbnail)}" alt="${name}" loading="lazy" style="position:absolute;inset:0" onerror="this.remove()">` : ''}
            ${ecoMeta ? `<span class="pl-card-eco" data-eco="${eco}">${esc(ecoMeta.icon)} ${esc(ecoMeta.label)}</span>` : ''}
            <span class="pl-card-tag">${tag}</span>
          </div>
          <div class="pl-card-body">
            <div class="pl-card-title">${name}</div>
            <div class="pl-card-sub is-multi">${sub}</div>
            <div class="pl-card-actions${canDeleteShowcase ? ' is-case-3' : ''}">
              <button type="button" data-act="load-case" data-id="${sid}" title="载入并可任意调参">载入编辑</button>
              <button type="button" data-act="fork-case" data-id="${sid}" title="载入并收藏一份到我的预设库">★ 收藏</button>
              ${canDeleteShowcase ? `<button type="button" class="is-danger ${isConfirmDel ? 'is-confirm' : ''}" data-act="delete-case" data-id="${sid}" title="从内置列表删除/隐藏此预设（随时可恢复）">${isConfirmDel ? '确认删' : '删除'}</button>` : ''}
            </div>
          </div>
        </article>`
      }).join('')
      if (hiddenCaseCount > 0 && host.restoreShowcases) {
        restoreBar.hidden = false
        restoreBar.innerHTML = `<span>已删除 ${hiddenCaseCount} 个内置预设</span><button type="button" class="pl-restore-btn" data-act="restore-cases">↺ 恢复已删预设</button>`
      }
      return
    }

    const filtered = all.filter(p => {
      const eco = host.ecoFilters ? inferSavedPresetEcoCategory(p) : undefined
      if (host.ecoFilters && activeEco !== 'all' && eco !== activeEco) return false
      if (!kw) return true
      return p.name.toLowerCase().includes(kw)
        || p.kindLabel.toLowerCase().includes(kw)
        || (eco ? matchesEcoSearch(eco, kw) : false)
    })
    emptyEl.hidden = filtered.length > 0
    if (!filtered.length) {
      emptyEl.innerHTML = all.length
        ? (host.ecoFilters && activeEco !== 'all' && !kw
            ? `「${esc(ecologicalMeta[activeEco].label)}」分类下暂无已保存预设。`
            : '没有匹配的预设，试试清空搜索词或切换分类。')
        : (isRockScope
            ? '还没有保存的自定义石头预设。<br>调好造型或切到「💎 路线 C2」后，填个名字点上方「★ 保存为新预设」，即可带 3D 封面收藏、改名、删除并同步到场景组装。'
            : '还没有保存的预设。<br>在左侧调好植物后，填个名字点上方「★ 保存为新预设」，即可带 3D 缩略图永久收藏并随时单击预览。')
      gridEl.innerHTML = ''
      return
    }
    gridEl.innerHTML = filtered.map(p => {
      const id = esc(p.id)
      const name = esc(p.name)
      const kind = esc(p.kindLabel)
      const eco = host.ecoFilters ? inferSavedPresetEcoCategory(p) : undefined
      const ecoMeta = eco ? ecologicalMeta[eco] : undefined
      const isRenaming = renamingId === p.id
      const isConfirmDel = confirmDeleteId === p.id
      return `<article class="pl-card ${p.id === activeId ? 'is-active' : ''}" data-preset-id="${id}" title="单击预览并载入预设；双击应用并收起">
        <div class="pl-card-thumb">
          ${p.thumbnail ? `<img src="${p.thumbnail}" alt="${name}" loading="lazy">` : `<div class="pl-card-noimg">${ecoMeta ? ecoMeta.icon : fallbackIcon}</div>`}
          ${ecoMeta ? `<span class="pl-card-eco" data-eco="${eco}">${esc(ecoMeta.icon)} ${esc(ecoMeta.label)}</span>` : ''}
          <span class="pl-card-tag">${kind}</span>
        </div>
        <div class="pl-card-body">
          ${isRenaming
            ? `<input class="pl-card-rename" data-rename-input="${id}" value="${name}" maxlength="80">`
            : `<div class="pl-card-title">${name}</div>`}
          <div class="pl-card-sub">${fmt.format(p.triangles)} 面 · ${formatDate(p.updatedAt)}</div>
          <div class="pl-card-actions">
            <button type="button" data-act="overwrite" data-id="${id}" title="用当前画布模型覆盖此预设">更新</button>
            <button type="button" data-act="rename" data-id="${id}" title="重命名预设">${isRenaming ? '确定' : '改名'}</button>
            <button type="button" class="is-danger ${isConfirmDel ? 'is-confirm' : ''}" data-act="delete" data-id="${id}" title="删除此预设">${isConfirmDel ? '确认删' : '删除'}</button>
          </div>
        </div>
      </article>`
    }).join('')

    if (renamingId) {
      const inp = gridEl.querySelector<HTMLInputElement>(`[data-rename-input="${CSS.escape(renamingId)}"]`)
      if (inp) {
        inp.focus()
        inp.select()
        inp.onkeydown = async e => {
          if (e.key === 'Enter') {
            e.preventDefault()
            await commitRename(renamingId!, inp.value)
          } else if (e.key === 'Escape') {
            renamingId = undefined
            renderGrid()
          }
        }
      }
    }
  }

  const commitRename = async (id: string, value: string) => {
    if (disposed) return
    const trimmed = value.trim()
    renamingId = undefined
    if (!trimmed) { renderGrid(); return }
    try {
      const updated = await host.store.rename(id, trimmed)
      if (disposed) return
      if (activeId === id) capName.value = updated.name
      host.message(`已重命名为「${updated.name}」`)
    } catch (err) {
      if (disposed) return
      host.message(err instanceof Error ? err.message : String(err), true)
    }
    if (!disposed) renderGrid()
  }

  const saveNew = async () => {
    if (disposed) return
    const cap = host.capture()
    if (disposed) return
    if (cap.canSave === false) {
      host.message(cap.emptyReason || '当前没有可保存的内容', true)
      return
    }
    const name = capName.value.trim() || cap.defaultName || '我的植物预设'
    const ecoCategory: EcologicalCategory | 'rock' = cap.ecoCategory ?? (
      host.scope === 'rock'
        ? 'rock'
        : inferSavedPresetEcoCategory({
            id: '',
            scope: host.scope,
            name,
            kind: cap.kind,
            kindLabel: cap.kindLabel,
            triangles: cap.triangles,
            lighting: cap.lighting,
            thumbnail: cap.thumbnail,
            createdAt: '',
            updatedAt: '',
            payload: cap.payload,
          })
    )
    const startSeq = showcaseApplySeq
    const mySaveSeq = ++saveSeq
    saveNewBtn.disabled = true
    try {
      const saved = await host.store.saveNew<T>({
        scope: host.scope,
        name,
        kind: cap.kind,
        kindLabel: cap.kindLabel,
        triangles: cap.triangles,
        lighting: cap.lighting,
        thumbnail: cap.thumbnail,
        payload: cap.payload,
        ecoCategory,
        ...(cap.textures ? { textures: cap.textures } : {}),
      })
      if (disposed) return
      if (startSeq === showcaseApplySeq) {
        activeId = saved.id
        activeShowcaseId = undefined
        openSnapshot = undefined
        clearPreviewBanner()
        host.onActiveChange?.(activeId)
        if (!drawer.hidden) refreshCapture(false)
        renderGrid()
        host.message(`已保存预设「${saved.name}」`)
      } else if (!drawer.hidden) {
        renderGrid()
      }
    } catch (err) {
      if (disposed) return
      host.message(err instanceof Error ? err.message : String(err), true)
    } finally {
      if (!disposed && mySaveSeq === saveSeq) saveNewBtn.disabled = false
    }
  }

  const overwritePreset = async (id: string, customName?: string) => {
    if (disposed) return
    const cap = host.capture()
    if (disposed) return
    if (cap.canSave === false) {
      host.message(cap.emptyReason || '当前画布为空，无法覆盖预设', true)
      return
    }
    const existing = host.store.get<T>(id)
    const resolvedName = (customName ?? existing?.name ?? cap.defaultName ?? '我的植物预设').trim() || '我的植物预设'
    const ecoCategory: EcologicalCategory | 'rock' = cap.ecoCategory ?? (
      host.scope === 'rock'
        ? 'rock'
        : inferSavedPresetEcoCategory({
            id,
            scope: host.scope,
            name: resolvedName,
            kind: cap.kind,
            kindLabel: cap.kindLabel,
            triangles: cap.triangles,
            lighting: cap.lighting,
            thumbnail: cap.thumbnail,
            createdAt: '',
            updatedAt: '',
            payload: cap.payload,
          })
    )
    const startSeq = showcaseApplySeq
    try {
      const updated = await host.store.overwrite<T>(id, {
        name: customName,
        kind: cap.kind,
        kindLabel: cap.kindLabel,
        triangles: cap.triangles,
        lighting: cap.lighting,
        thumbnail: cap.thumbnail,
        payload: cap.payload,
        textures: cap.textures,
        ecoCategory,
      })
      if (disposed) return
      if (startSeq === showcaseApplySeq) {
        activeId = updated.id
        activeShowcaseId = undefined
        openSnapshot = undefined
        clearPreviewBanner()
        host.onActiveChange?.(activeId)
        if (!drawer.hidden) refreshCapture(false)
        renderGrid()
        host.message(`已用当前画面更新预设「${updated.name}」`)
      } else if (!drawer.hidden) {
        renderGrid()
      }
    } catch (err) {
      if (disposed) return
      host.message(err instanceof Error ? err.message : String(err), true)
    }
  }

  const ensurePreBrowseSnapshot = () => {
    if (!openSnapshot) {
      openSnapshot = { state: host.snapshotState(), activeId, activeShowcaseId }
    }
  }

  const showSelectionBanner = (label: string) => {
    previewText.textContent = `👁 当前预览：「${label}」`
    restoreOrigBtn.hidden = !openSnapshot
    previewBar.hidden = false
  }

  // ---- DOM events ----------------------------------------------------------
  q('#pl-close').onclick = () => controller.close()
  q('#pl-cap-refresh').onclick = () => {
    refreshCapture(false)
    host.message('已按当前 3D 视角刷新封面')
  }
  restoreOrigBtn.onclick = () => {
    if (disposed) return
    const snap = openSnapshot
    openSnapshot = undefined
    lastApplied = undefined
    pendingShowcaseApply = undefined
    pendingShowcaseRollback = undefined
    activeFork = undefined
    ++showcaseApplySeq
    clearPreviewBanner()
    if (!snap) return
    activeId = snap.activeId
    activeShowcaseId = snap.activeShowcaseId
    host.restoreState(snap.state)
    host.onActiveChange?.(activeId)
    refreshCapture(true)
    updateCardClasses()
    host.message('已还原打开预设库前的原模型')
  }
  saveNewBtn.onclick = () => { void saveNew() }
  overwriteBtn.onclick = () => {
    if (activeId) void overwritePreset(activeId, capName.value.trim() || undefined)
  }
  capName.onkeydown = e => {
    if (e.key === 'Enter') {
      e.preventDefault()
      void saveNew()
    }
  }
  searchInput.oninput = () => renderGrid()

  gridWrap.addEventListener('click', async e => {
    if (disposed) return
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-act="restore-cases"]')
    if (!btn || !host.restoreShowcases) return
    e.stopPropagation()
    const count = getHiddenShowcaseCount()
    clearConfirmTimers()
    try {
      await host.restoreShowcases()
      if (disposed) return
      renderGrid()
      host.message(count > 0 ? `已恢复全部 ${count} 个内置案例` : '案例库已为完整状态')
    } catch (err) {
      if (disposed) return
      host.message(err instanceof Error ? err.message : String(err), true)
      renderGrid()
    }
  })

  const isPromiseLike = (v: unknown): v is PromiseLike<unknown> =>
    Boolean(v && typeof (v as PromiseLike<unknown>).then === 'function')

  const applyShowcaseCard = async (sc: ShowcaseOption<T>, force = false, forkToken?: symbol): Promise<boolean> => {
    if (disposed) return false
    const key = `showcase:${sc.id}`
    if (!force && lastApplied?.key === key && activeShowcaseId === sc.id && performance.now() - lastApplied.at < 450) {
      if (pendingShowcaseApply?.id === sc.id && pendingShowcaseApply.seq === showcaseApplySeq) {
        await pendingShowcaseApply.promise
      }
      return false
    }
    if (pendingShowcaseApply?.id === sc.id && pendingShowcaseApply.seq === showcaseApplySeq) {
      const pendingSeq = pendingShowcaseApply.seq
      const ok = await pendingShowcaseApply.promise
      if (disposed || !ok || pendingSeq !== showcaseApplySeq || activeShowcaseId !== sc.id || drawer.hidden) {
        return false
      }
      capName.value = sc.name
      refreshCapture(false)
      updateCardClasses()
      showSelectionBanner(sc.name)
      return true
    }

    const mySeq = ++showcaseApplySeq
    if (activeFork && activeFork.token !== forkToken) activeFork = undefined
    const baseRollback = pendingShowcaseRollback
    const prevActiveId = baseRollback ? baseRollback.prevActiveId : activeId
    const prevActiveShowcaseId = baseRollback ? baseRollback.prevActiveShowcaseId : activeShowcaseId
    const prevCapName = baseRollback ? baseRollback.prevCapName : capName.value
    const hadOpenSnapshot = baseRollback ? baseRollback.hadOpenSnapshot : Boolean(openSnapshot)
    pendingShowcaseRollback = {
      seq: mySeq,
      prevActiveId,
      prevActiveShowcaseId,
      prevCapName,
      hadOpenSnapshot,
    }

    ensurePreBrowseSnapshot()
    activeId = undefined
    activeShowcaseId = sc.id
    lastApplied = { key, at: performance.now() }
    host.onActiveChange?.(undefined)

    const run = async (): Promise<boolean> => {
      try {
        let result: void | Promise<void>
        inSyncApplyShowcase = true
        try {
          result = host.applyShowcase ? host.applyShowcase(sc) : host.apply(showcaseToPreset(sc))
        } finally {
          inSyncApplyShowcase = false
        }
        if (isPromiseLike(result)) {
          if (disposed) return false
          capName.value = sc.name
          updateCardClasses()
          showSelectionBanner(sc.name)
          await Promise.resolve(result)
        }
      } catch (err) {
        if (pendingShowcaseRollback?.seq === mySeq) pendingShowcaseRollback = undefined
        if (disposed) return false
        if (mySeq === showcaseApplySeq) {
          lastApplied = undefined
          activeId = prevActiveId
          activeShowcaseId = prevActiveShowcaseId
          if (!hadOpenSnapshot || drawer.hidden) openSnapshot = undefined
          capName.value = prevCapName
          host.onActiveChange?.(activeId)
          updateCardClasses()
          if (drawer.hidden || !hadOpenSnapshot || (!prevActiveId && !prevActiveShowcaseId)) {
            clearPreviewBanner()
          } else {
            const prevLabel = prevActiveId
              ? host.store.get<T>(prevActiveId)?.name
              : showcases.find(s => s.id === prevActiveShowcaseId)?.name
            if (prevLabel) showSelectionBanner(prevLabel)
            else clearPreviewBanner()
          }
        }
        host.message(err instanceof Error ? err.message : String(err), true)
        return false
      }
      if (pendingShowcaseRollback?.seq === mySeq) pendingShowcaseRollback = undefined
      if (disposed || mySeq !== showcaseApplySeq || activeShowcaseId !== sc.id || drawer.hidden) {
        return false
      }
      capName.value = sc.name
      refreshCapture(false)
      // Pure CSS highlight toggle (0 DOM rebuild, 0 scroll/layout jump!)
      updateCardClasses()
      showSelectionBanner(sc.name)
      return true
    }

    const promise = run()
    const entry = { id: sc.id, seq: mySeq, promise }
    pendingShowcaseApply = entry
    try {
      return await promise
    } finally {
      if (pendingShowcaseApply === entry) pendingShowcaseApply = undefined
    }
  }

  const applyPresetCard = (preset: SavedPreset<T>) => {
    if (disposed) return
    const key = `preset:${preset.id}`
    if (lastApplied?.key === key && activeId === preset.id && performance.now() - lastApplied.at < 450) {
      return
    }
    ++showcaseApplySeq
    pendingShowcaseApply = undefined
    pendingShowcaseRollback = undefined
    activeFork = undefined
    ensurePreBrowseSnapshot()
    activeId = preset.id
    activeShowcaseId = undefined
    lastApplied = { key, at: performance.now() }
    host.apply(preset)
    host.onActiveChange?.(activeId)
    capName.value = preset.name
    refreshCapture(false)
    // Pure CSS highlight toggle (0 DOM rebuild, 0 scroll/layout jump!)
    updateCardClasses()
    showSelectionBanner(preset.name)
    host.message(`已预览并载入预设「${preset.name}」`)
  }

  gridEl.addEventListener('click', async e => {
    if (disposed) return
    const target = e.target as HTMLElement
    if (target.closest('input')) return
    const btn = target.closest<HTMLButtonElement>('button[data-act]')
    if (btn) {
      e.stopPropagation()
      const act = btn.dataset.act
      const id = btn.dataset.id!
      if (act === 'load-case') {
        const sc = getVisibleShowcases().find(s => s.id === id)
        if (sc) void applyShowcaseCard(sc).catch(err => { if (!disposed) host.message(err instanceof Error ? err.message : String(err), true) })
      } else if (act === 'fork-case') {
        if (activeFork?.id === id) return
        const sc = getVisibleShowcases().find(s => s.id === id)
        if (sc) {
          const token = Symbol('fork')
          activeFork = { id: sc.id, token }
          try {
            const applied = await applyShowcaseCard(sc, true, token)
            if (disposed || !applied || activeFork?.token !== token || drawer.hidden) return
            capName.value = sc.name
            refreshCapture(false)
            await saveNew()
            if (!disposed && activeFork?.token === token && !drawer.hidden) {
              setTab('mine')
            }
          } catch (err) {
            if (!disposed) host.message(err instanceof Error ? err.message : String(err), true)
          } finally {
            if (activeFork?.token === token) activeFork = undefined
          }
        }
      } else if (act === 'delete-case' && host.deleteShowcase) {
        if (confirmDeleteCaseId !== id) {
          confirmDeleteCaseId = id
          if (confirmCaseTimer !== undefined) clearTimeout(confirmCaseTimer)
          confirmCaseTimer = setTimeout(() => {
            confirmDeleteCaseId = undefined
            confirmCaseTimer = undefined
            if (!disposed) renderGrid()
          }, 3200)
          renderGrid()
        } else {
          if (confirmCaseTimer !== undefined) { clearTimeout(confirmCaseTimer); confirmCaseTimer = undefined }
          confirmDeleteCaseId = undefined
          const sc = showcases.find(s => s.id === id)
          if (sc) {
            try {
              await host.deleteShowcase(sc)
              if (disposed) return
              if (activeShowcaseId === id) activeShowcaseId = undefined
              renderGrid()
              host.message(`已从案例库删除「${sc.name}」`)
            } catch (err) {
              if (disposed) return
              host.message(err instanceof Error ? err.message : String(err), true)
              renderGrid()
            }
          }
        }
      } else if (act === 'overwrite') {
        await overwritePreset(id)
      } else if (act === 'rename') {
        if (renamingId === id) {
          const inp = gridEl.querySelector<HTMLInputElement>(`[data-rename-input="${CSS.escape(id)}"]`)
          await commitRename(id, inp?.value ?? '')
        } else {
          renamingId = id
          renderGrid()
        }
      } else if (act === 'delete') {
        if (confirmDeleteId !== id) {
          confirmDeleteId = id
          if (confirmTimer) clearTimeout(confirmTimer)
          confirmTimer = setTimeout(() => {
            confirmDeleteId = undefined
            confirmTimer = undefined
            if (!disposed) renderGrid()
          }, 3200)
          renderGrid()
        } else {
          if (confirmTimer) { clearTimeout(confirmTimer); confirmTimer = undefined }
          confirmDeleteId = undefined
          const item = host.store.get<T>(id)
          try {
            await host.store.remove(id)
            if (disposed) return
            if (activeId === id) {
              activeId = undefined
              host.onActiveChange?.(undefined)
            }
            refreshCapture(false)
            renderGrid()
            if (item) host.message(`已删除预设「${item.name}」`)
          } catch (err) {
            if (disposed) return
            host.message(err instanceof Error ? err.message : String(err), true)
            renderGrid()
          }
        }
      }
      return
    }
    const card = target.closest<HTMLElement>('.pl-card')
    if (card?.dataset.showcaseId) {
      const sc = getVisibleShowcases().find(s => s.id === card.dataset.showcaseId)
      if (sc) void applyShowcaseCard(sc).catch(err => { if (!disposed) host.message(err instanceof Error ? err.message : String(err), true) })
      return
    }
    if (!card?.dataset.presetId) return
    const preset = host.store.get<T>(card.dataset.presetId)
    if (!preset) return
    applyPresetCard(preset)
  })

  gridEl.addEventListener('dblclick', e => {
    if (disposed) return
    const target = e.target as HTMLElement
    if (target.closest('input') || target.closest('button:not([data-act="load-case"])')) return
    const card = target.closest<HTMLElement>('.pl-card')
    if (!card) return
    e.preventDefault()
    if (card.dataset.showcaseId) {
      const sc = getVisibleShowcases().find(s => s.id === card.dataset.showcaseId)
      if (sc) {
        void applyShowcaseCard(sc).catch(err => { if (!disposed) host.message(err instanceof Error ? err.message : String(err), true) })
        controller.close()
      }
      return
    }
    if (card.dataset.presetId) {
      const preset = host.store.get<T>(card.dataset.presetId)
      if (preset) {
        applyPresetCard(preset)
        controller.close()
      }
    }
  })

  q('#pl-export-btn').onclick = () => {
    const bundle = host.store.exportBundle(host.scope)
    if (!bundle.items.length) { host.message('当前没有可导出的预设', true); return }
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.download = `vegetation-presets-${host.scope}.json`
    link.href = url
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
    host.message(`已导出 ${bundle.items.length} 个预设合集`)
  }
  q('#pl-import-btn').onclick = () => importFile.click()
  importFile.onchange = async () => {
    if (disposed) return
    const f = importFile.files?.[0]
    if (!f) return
    try {
      const res = await host.store.importBundle(JSON.parse(await f.text()), host.scope)
      if (disposed) return
      renderGrid()
      host.message(`已导入预设：新增 ${res.added} 个，更新 ${res.updated} 个`)
    } catch (err) {
      if (disposed) return
      host.message(err instanceof Error ? err.message : String(err), true)
    } finally {
      if (!disposed) importFile.value = ''
    }
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !drawer.hidden && !renamingId) controller.close()
  }
  window.addEventListener('keydown', onKeyDown)

  const unsub = host.store.subscribe(() => {
    if (disposed) return
    if (activeId && !host.store.get(activeId)) {
      activeId = undefined
      host.onActiveChange?.(undefined)
    }
    renderGrid()
  })
  void host.store.ready().then(() => { if (!disposed) renderGrid() })

  const controller: PresetLibraryController = {
    open(focusSaveInput = false, tab?: PresetLibraryTab) {
      if (disposed) return
      const rollback = pendingShowcaseRollback
      pendingShowcaseRollback = undefined
      openSnapshot = undefined
      lastApplied = undefined
      pendingShowcaseApply = undefined
      activeFork = undefined
      ++showcaseApplySeq
      if (rollback) {
        activeId = rollback.prevActiveId
        activeShowcaseId = rollback.prevActiveShowcaseId
        capName.value = rollback.prevCapName
        host.onActiveChange?.(activeId)
      }
      clearPreviewBanner()
      drawer.hidden = false
      document.body.classList.add('pl-open')
      setTab(tab ?? (focusSaveInput ? 'mine' : currentTab))
      if (currentTab === 'mine') refreshCapture(true)
      renderGrid()
      requestAnimationFrame(() => { if (!disposed && !drawer.hidden && currentTab === 'mine') refreshCapture(false) })
      if (focusSaveInput && currentTab === 'mine') {
        capName.focus()
        capName.select()
      }
    },
    close() {
      if (disposed) return
      openSnapshot = undefined
      lastApplied = undefined
      pendingShowcaseApply = undefined
      activeFork = undefined
      clearPreviewBanner()
      renamingId = undefined
      clearConfirmTimers()
      drawer.hidden = true
      document.body.classList.remove('pl-open')
    },
    toggle(tab?: PresetLibraryTab) {
      if (disposed) return
      if (drawer.hidden) controller.open(false, tab)
      else if (tab && tab !== currentTab) setTab(tab)
      else controller.close()
    },
    isOpen: () => !drawer.hidden,
    isPreviewing: () => false,
    getActiveId: () => activeId,
    setActiveId(id) {
      if (disposed) return
      if (!inSyncApplyShowcase) {
        ++showcaseApplySeq
        pendingShowcaseApply = undefined
        if (pendingShowcaseRollback) {
          pendingShowcaseRollback = undefined
          clearPreviewBanner()
        }
        activeFork = undefined
        activeShowcaseId = undefined
      }
      activeId = id
      if (id) activeShowcaseId = undefined
      if (!drawer.hidden) {
        if (currentTab === 'mine') refreshCapture(false)
        updateCardClasses()
      }
    },
    setActiveShowcaseId(id) {
      if (disposed) return
      if (!inSyncApplyShowcase) {
        ++showcaseApplySeq
        pendingShowcaseApply = undefined
        if (pendingShowcaseRollback) {
          pendingShowcaseRollback = undefined
          clearPreviewBanner()
        }
        activeFork = undefined
      }
      activeShowcaseId = id
      if (id) activeId = undefined
      if (!drawer.hidden) updateCardClasses()
    },
    refreshCapture: (syncName = false) => { if (!disposed && !drawer.hidden && currentTab === 'mine') refreshCapture(syncName) },
    refreshShowcases() {
      if (disposed) return
      if (activeShowcaseId && host.getHiddenShowcaseIds?.().has(activeShowcaseId)) {
        activeShowcaseId = undefined
      }
      renderGrid()
    },
    dispose() {
      disposed = true
      openSnapshot = undefined
      lastApplied = undefined
      pendingShowcaseApply = undefined
      pendingShowcaseRollback = undefined
      activeFork = undefined
      ++showcaseApplySeq
      clearConfirmTimers()
      unsub()
      window.removeEventListener('keydown', onKeyDown)
      document.body.classList.remove('pl-open')
      drawer.remove()
    },
  }

  return controller
}
