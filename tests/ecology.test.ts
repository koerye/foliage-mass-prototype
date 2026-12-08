import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error -- plain ESM module without .d.ts declarations
import { executeMcpTool } from '../mcp/tools.mjs'
import { aiShowcases } from '../src/ai/showcase'
import { buildBirchMeadowCase } from '../src/assembly/showcases'
import {
  blankAssemblyScene, createGlbHostItem, createRockC2Item, createRockItem, createTreeItem, createWallHostItem,
  defaultPolyCRockSpec, defaultWallHostSpec, inferCategoryFromTree, parseAssemblyItem, parseAssemblyScene,
  type AssemblyCategory,
} from '../src/assembly/spec'
import { parseSavedAssemblyScene } from '../src/assembly/store'
import {
  assemblyEcoFilters, classifyPresetId, ecologicalCategories, ecologicalMeta,
  getEcoFilterIcon, getEcoFilterLabel, inferAiSceneEcoCategory, inferAssemblyCaseEcoCategories,
  inferAssemblyItemEcoCategory, inferSavedPresetEcoCategory, inferTreeEcoCategory,
  isValidEcoCategory, type EcologicalCategory,
} from '../src/ecology'
import { rockPresetSpec } from '../src/rock/spec'
import { createPresetStore, parsePresetItem, type SavedPreset, type StorageLike } from '../src/studio/preset-store'
import { presetIds, presets, presetSpec, type TreeSpec } from '../src/tree/spec'
import { mountPresetLibrary, type ShowcaseOption } from '../src/studio/preset-library'
import { vi } from 'vitest'

function memoryStorage(): StorageLike {
  const m = new Map<string, string>()
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v) } }
}

describe('Ecological Taxonomy & Classification (M2)', () => {
  it('classifies all 72 built-in presets exhaustively and matches inferTreeEcoCategory with and without hint', () => {
    expect(presetIds).toHaveLength(72)
    expect(ecologicalCategories).toEqual(['forest', 'terrestrial', 'aquatic', 'vine'])
    expect(assemblyEcoFilters).toEqual(['all', 'forest', 'terrestrial', 'aquatic', 'vine', 'rock'])

    const counts: Record<EcologicalCategory, number> = {
      forest: 0,
      terrestrial: 0,
      aquatic: 0,
      vine: 0,
    }

    for (const id of presetIds) {
      const cat = classifyPresetId(id)
      expect(isValidEcoCategory(cat)).toBe(true)
      expect(cat).not.toBe('rock')
      counts[cat]++

      const spec = presetSpec(id)
      expect(inferTreeEcoCategory(spec, id)).toBe(cat)
      expect(inferTreeEcoCategory(spec)).toBe(cat)
    }

    expect(counts).toEqual({
      forest: 18,
      terrestrial: 36,
      aquatic: 12,
      vine: 6,
    })

    // Forward-safe checks for underwater, vine & farm crop kinds
    const mockUnderwater = { ...presetSpec('lotus-stemmed'), kind: 'underwater' } as unknown as TreeSpec
    const mockVine = presetSpec('vine-lush-ivy')
    const mockCrop = presetSpec('crop-tomato')
    expect(inferTreeEcoCategory(mockUnderwater)).toBe('aquatic')
    expect(inferTreeEcoCategory(mockVine)).toBe('vine')
    expect(inferTreeEcoCategory(mockCrop)).toBe('terrestrial')
    expect(getEcoFilterLabel('all')).toBe('全部')
    expect(getEcoFilterIcon('aquatic')).toBe(ecologicalMeta.aquatic.icon)
  })

  it('classifies AI showcases, AiSceneSpec, rock presets, and SavedPreset ecoCategory overrides cleanly', async () => {
    const byId = new Map(aiShowcases.map(s => [s.id, s]))
    expect(byId.get('wishing-tree')?.ecoCategory).toBe('forest')
    expect(byId.get('flowering-bush')?.ecoCategory).toBe('terrestrial')
    expect(byId.get('sakura-twist')?.ecoCategory).toBe('forest')
    expect(byId.get('sakura')?.ecoCategory).toBe('forest')

    for (const sc of aiShowcases) {
      const built = sc.build()
      expect(inferAiSceneEcoCategory(built)).toBe(sc.ecoCategory)
      const synthetic: SavedPreset = {
        id: sc.id,
        scope: 'ai',
        name: sc.name,
        kind: 'multi',
        kindLabel: sc.tag,
        triangles: 0,
        lighting: sc.lighting,
        thumbnail: '',
        createdAt: '',
        updatedAt: '',
        payload: built,
      }
      expect(inferSavedPresetEcoCategory(synthetic)).toBe(sc.ecoCategory)
    }

    const store = createPresetStore({ storage: memoryStorage(), apiUrl: null })
    await store.ready()

    const savedTree = await store.saveNew({
      scope: 'tree',
      name: '测试树',
      kind: 'broadleaf',
      kindLabel: '阔叶树',
      triangles: 1000,
      lighting: 'neutral',
      thumbnail: '',
      payload: presetSpec('broadleaf-round'),
      ecoCategory: 'forest',
    })
    expect(savedTree.ecoCategory).toBe('forest')
    expect(inferSavedPresetEcoCategory(savedTree)).toBe('forest')

    // Overwriting with a terrestrial shrub without explicit ecoCategory clears stale 'forest'
    const overwritten = await store.overwrite(savedTree.id, {
      kind: 'broadleaf',
      kindLabel: '灌木',
      triangles: 400,
      lighting: 'neutral',
      thumbnail: '',
      payload: presetSpec('shrub-round'),
    })
    expect(overwritten.ecoCategory).toBeUndefined()
    expect(inferSavedPresetEcoCategory(overwritten)).toBe('terrestrial')

    const savedRock = await store.saveNew({
      scope: 'rock',
      name: '测试石',
      kind: 'rock-c2',
      kindLabel: '路线 C2',
      triangles: 230,
      lighting: 'neutral',
      thumbnail: '',
      payload: defaultPolyCRockSpec('sandstone-ledge-c2'),
    })
    expect(inferSavedPresetEcoCategory(savedRock)).toBe('rock')
  })

  it('infers Assembly categories (lotus -> aquatic), preserves 7 legacy categories, and classifies birch-meadow', () => {
    expect(inferCategoryFromTree(presetSpec('lotus-stemmed'))).toBe('aquatic')
    expect(inferCategoryFromTree(presetSpec('lotus-floating'))).toBe('aquatic')
    expect(inferCategoryFromTree(presetSpec('conifer-shrub'))).toBe('shrub')
    expect(inferCategoryFromTree(presetSpec('flowerbed-stemmed'))).toBe('flower')

    const lotusItem = createTreeItem(presetSpec('lotus-stemmed'))
    expect(lotusItem.category).toBe('aquatic')
    expect(inferAssemblyItemEcoCategory(lotusItem)).toBe('aquatic')

    const rockItem = createRockItem(rockPresetSpec('boulder-chiseled'))
    const rockC2Item = createRockC2Item(defaultPolyCRockSpec('block-bluff-c2'))
    expect(inferAssemblyItemEcoCategory(rockItem)).toBe('rock')
    expect(inferAssemblyItemEcoCategory(rockC2Item)).toBe('rock')

    const birchCase = buildBirchMeadowCase()
    expect(inferAssemblyCaseEcoCategories(birchCase, 'birch-meadow')).toEqual(['forest', 'terrestrial', 'rock'])

    const aquaticScene = blankAssemblyScene('水景测试')
    aquaticScene.items.push(lotusItem)
    expect(inferAssemblyCaseEcoCategories(aquaticScene)).toEqual(['aquatic'])

    // Legacy 7 categories still parse cleanly in parseAssemblyItem
    const legacyCats: AssemblyCategory[] = ['tree', 'deadwood', 'shrub', 'grass', 'flower', 'rock', 'scene']
    for (const cat of legacyCats) {
      const base = cat === 'rock' ? rockItem : createTreeItem(presetSpec('broadleaf-round'), { category: cat })
      const parsed = parseAssemblyItem({ ...base, category: cat })
      expect(parsed?.category).toBe(cat)
    }
  })

  it('parses real user-presets/presets.json (19 items) and user-presets/scenes.json (4 items) read-only with zero mutation', () => {
    const presetsPath = path.resolve(process.cwd(), 'user-presets/presets.json')
    const scenesPath = path.resolve(process.cwd(), 'user-presets/scenes.json')

    const presetsRaw = JSON.parse(fs.readFileSync(presetsPath, 'utf8')) as { items: unknown[] }
    expect(presetsRaw.items).toHaveLength(19)
    for (const entry of presetsRaw.items) {
      const parsed = parsePresetItem(entry)
      expect(parsed).toBeDefined()
      // Legacy disk entries without ecoCategory must not have ecoCategory injected
      expect(parsed!.ecoCategory).toBeUndefined()
      const eco = inferSavedPresetEcoCategory(parsed!)
      expect(isValidEcoCategory(eco)).toBe(true)
    }

    const scenesRaw = JSON.parse(fs.readFileSync(scenesPath, 'utf8')) as { items: unknown[] }
    expect(scenesRaw.items).toHaveLength(4)
    for (const entry of scenesRaw.items) {
      const parsed = parseSavedAssemblyScene(entry)
      expect(parsed).toBeDefined()
      const reparsed = parseAssemblyScene(parsed!.scene)
      expect(reparsed.items.length).toBe(parsed!.scene.items.length)
      const cats = inferAssemblyCaseEcoCategories(parsed!.scene)
      expect(cats.length).toBeGreaterThan(0)
    }
  })

  it('exposes additive ecoCategory in MCP tree_list_presets and scene_inspect with fallback guards', async () => {
    const sampleSavedTree: SavedPreset<TreeSpec> = {
      id: 'tree-1',
      scope: 'tree',
      name: '我的荷花',
      kind: 'lotus',
      kindLabel: '荷花',
      triangles: 800,
      lighting: 'neutral',
      thumbnail: '',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      payload: presetSpec('lotus-stemmed'),
    }
    const sampleSceneItem = createTreeItem(presetSpec('lotus-floating'), { id: 'it-1', name: '浮水荷花' })

    const mockWindowWithHelpers = {
      __studio: {
        listPresets: () => presetIds.map(id => ({ id, name: presets[id].name, kind: presets[id].kind, ecoCategory: classifyPresetId(id) })),
        presets: { list: () => [sampleSavedTree] },
        inferPresetEcoCategory: (p: SavedPreset) => inferSavedPresetEcoCategory(p),
      },
      __sceneStudio: {
        scene: {
          name: '测试场景',
          backdrop: 'ghibli',
          wind: true,
          ground: blankAssemblyScene().ground,
          items: [sampleSceneItem],
        },
        rvt: { get: () => ({ mode: 'off' }) },
        getReference: () => null,
        stats: () => ({ items: 1, triangles: 800 }),
        inferItemEcoCategory: (item: typeof sampleSceneItem) => inferAssemblyItemEcoCategory(item),
      },
    }

    const runWith = (win: unknown) => async (action: string, params: Record<string, unknown>) => {
      if (action === 'status') return { ok: true, workbench: params.workbench ?? 'broadleaf' }
      if (action === 'eval') {
        const fn = new Function('window', `return (${String(params.code)});`)
        return await fn(win)
      }
      return { ok: true }
    }

    const treeRes = await executeMcpTool('tree_list_presets', {}, runWith(mockWindowWithHelpers))
    expect(treeRes.builtIn).toHaveLength(72)
    expect(treeRes.builtIn.find((x: { id: string }) => x.id === 'lotus-stemmed')?.ecoCategory).toBe('aquatic')
    expect(treeRes.builtIn.find((x: { id: string }) => x.id === 'vine-lush-ivy')?.ecoCategory).toBe('vine')
    expect(treeRes.builtIn.find((x: { id: string }) => x.id === 'vine-architectural-ivy')?.ecoCategory).toBe('vine')
    expect(treeRes.builtIn.find((x: { id: string }) => x.id === 'vine-gable-drape')?.ecoCategory).toBe('vine')
    expect(treeRes.builtIn.find((x: { id: string }) => x.id === 'vine-wall-creeper')?.ecoCategory).toBe('vine')
    expect(treeRes.saved[0]).toMatchObject({ id: 'tree-1', name: '我的荷花', ecoCategory: 'aquatic' })

    const sceneRes = await executeMcpTool('scene_inspect', {}, runWith(mockWindowWithHelpers))
    expect(sceneRes.items[0]).toMatchObject({
      id: 'it-1',
      name: '浮水荷花',
      kind: 'tree',
      category: 'aquatic',
      ecoCategory: 'aquatic',
    })

    // Minimal / legacy window mock without infer* helpers must not throw
    const legacyWindow = {
      __studio: {
        listPresets: () => [{ id: 'broadleaf-round', name: '阔叶 · 圆冠', kind: 'broadleaf' }],
        presets: { list: () => [sampleSavedTree] },
      },
      __sceneStudio: {
        scene: {
          name: '旧版场景',
          backdrop: 'neutral',
          wind: true,
          ground: blankAssemblyScene().ground,
          items: [sampleSceneItem],
        },
        rvt: { get: () => ({ mode: 'off' }) },
        getReference: () => null,
        stats: () => ({ items: 1, triangles: 800 }),
      },
    }
    const legacyTreeRes = await executeMcpTool('tree_list_presets', {}, runWith(legacyWindow))
    expect(legacyTreeRes.saved[0].id).toBe('tree-1')
    expect(legacyTreeRes.saved[0].ecoCategory).toBeUndefined()

    const legacySceneRes = await executeMcpTool('scene_inspect', {}, runWith(legacyWindow))
    expect(legacySceneRes.items[0].id).toBe('it-1')
    expect(legacySceneRes.items[0].ecoCategory).toBeUndefined()
  })

  it('filters showcases & saved presets in mountPresetLibrary when ecoFilters is enabled without breaking mocked DOM', async () => {
    type MiniEl = {
      innerHTML: string
      textContent: string
      value: string
      hidden: boolean
      disabled: boolean
      style: Record<string, string>
      dataset: Record<string, string>
      attrs: Map<string, string>
      onclick: (() => void) | null
      oninput: (() => void) | null
      onkeydown: ((e: unknown) => void) | null
      onchange: (() => void) | null
      classList: { add: (x: string) => void; remove: (x: string) => void; toggle: (x: string, f?: boolean) => void }
      setAttribute: (k: string, v: string) => void
      getAttribute: (k: string) => string | null
      removeAttribute: (k: string) => void
      addEventListener: (t: string, fn: (ev: unknown) => void) => void
      focus: () => void
      select: () => void
      click: () => void
      append: () => void
      remove: () => void
      querySelector: (sel: string) => unknown
      querySelectorAll: (sel: string) => unknown[]
    }

    const makeEl = (tag = 'div', ds: Record<string, string> = {}): MiniEl => {
      const attrs = new Map<string, string>()
      return {
        innerHTML: '',
        textContent: '',
        value: '',
        hidden: false,
        disabled: false,
        style: {},
        dataset: ds,
        attrs,
        onclick: null,
        oninput: null,
        onkeydown: null,
        onchange: null,
        classList: { add: () => {}, remove: () => {}, toggle: () => {} },
        setAttribute: (k, v) => { attrs.set(k, v) },
        getAttribute: k => attrs.get(k) ?? null,
        removeAttribute: k => { attrs.delete(k) },
        addEventListener: () => {},
        focus: () => {},
        select: () => {},
        click: () => {},
        append: () => {},
        remove: () => {},
        querySelector: () => null,
        querySelectorAll: () => [],
      }
    }

    const bySel = new Map<string, MiniEl>()
    const getOrMake = (sel: string) => {
      let el = bySel.get(sel)
      if (!el) { el = makeEl(); bySel.set(sel, el) }
      return el
    }

    const ecoChips = ['all', 'forest', 'terrestrial', 'aquatic', 'vine'].map(c => makeEl('button', { plEco: c }))
    const ecoBar = makeEl('div')
    ecoBar.querySelectorAll = (sel: string) => (sel === '[data-pl-eco]' ? ecoChips : [])

    const drawerEl = makeEl('aside')
    drawerEl.querySelector = (sel: string) => (sel === '#pl-eco-bar' ? ecoBar : getOrMake(sel))
    drawerEl.querySelectorAll = () => []

    const prevWindow = globalThis.window
    const prevDocument = globalThis.document
    const prevRaf = globalThis.requestAnimationFrame
    ;(globalThis as unknown as { window: unknown; document: unknown; requestAnimationFrame: unknown }).window = {
      addEventListener: () => {},
      removeEventListener: () => {},
    }
    ;(globalThis as unknown as { document: unknown }).document = {
      createElement: () => drawerEl,
      body: { append: () => {}, classList: { add: () => {}, remove: () => {} } },
    }
    ;(globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = () => 0

    try {
      const store = createPresetStore({ storage: memoryStorage(), apiUrl: null })
      await store.ready()
      await store.saveNew<TreeSpec>({
        scope: 'tree',
        name: '我的松树',
        kind: 'conifer',
        kindLabel: '针叶树',
        triangles: 900,
        lighting: 'forest',
        thumbnail: '',
        payload: presetSpec('conifer-standard'),
      })
      await store.saveNew<TreeSpec>({
        scope: 'tree',
        name: '我的荷花',
        kind: 'lotus',
        kindLabel: '荷花',
        triangles: 700,
        lighting: 'neutral',
        thumbnail: '',
        payload: presetSpec('lotus-stemmed'),
      })

      const showcases: ShowcaseOption<TreeSpec>[] = [
        {
          id: 'broadleaf-round',
          name: '阔叶 · 圆冠',
          subtitle: '阔叶树',
          tag: '阔叶树',
          lighting: 'neutral',
          thumbnail: '',
          ecoCategory: 'forest',
          build: () => presetSpec('broadleaf-round'),
        },
        {
          id: 'lotus-stemmed',
          name: '荷花 · 有杆挺水',
          subtitle: '荷花',
          tag: '荷花',
          lighting: 'neutral',
          thumbnail: '',
          ecoCategory: 'aquatic',
          build: () => presetSpec('lotus-stemmed'),
        },
      ]

      const ctrl = mountPresetLibrary<TreeSpec, { marker: string }>({
        scope: 'tree',
        store,
        ecoFilters: true,
        showcases,
        capture: () => ({
          defaultName: '默认树',
          kind: 'broadleaf',
          kindLabel: '阔叶树',
          triangles: 500,
          lighting: 'neutral',
          thumbnail: '',
          payload: presetSpec('broadleaf-round'),
        }),
        snapshotState: () => ({ marker: 'x' }),
        restoreState: () => {},
        preview: () => {},
        apply: () => {},
        message: vi.fn(),
      })

      ctrl.open(false, 'showcases')
      const gridEl = getOrMake('#pl-grid')
      const emptyEl = getOrMake('#pl-empty')

      // Initially shows both showcases and omits delete button when deleteShowcase is not provided
      expect(gridEl.innerHTML).toContain('阔叶 · 圆冠')
      expect(gridEl.innerHTML).toContain('荷花 · 有杆挺水')
      expect(gridEl.innerHTML).not.toContain('data-act="delete-case"')
      expect(gridEl.innerHTML).toContain('pl-card-eco')

      // Click aquatic chip -> only lotus showcase remains
      ecoChips.find(c => c.dataset.plEco === 'aquatic')!.onclick?.()
      expect(gridEl.innerHTML).not.toContain('阔叶 · 圆冠')
      expect(gridEl.innerHTML).toContain('荷花 · 有杆挺水')

      // Click vine chip -> empty hint shown cleanly
      ecoChips.find(c => c.dataset.plEco === 'vine')!.onclick?.()
      expect(gridEl.innerHTML).toBe('')
      expect(emptyEl.hidden).toBe(false)
      expect(emptyEl.innerHTML).toContain('藤蔓')

      // Switch to mine tab while aquatic is selected
      ecoChips.find(c => c.dataset.plEco === 'aquatic')!.onclick?.()
      ctrl.open(false, 'mine')
      expect(gridEl.innerHTML).toContain('我的荷花')
      expect(gridEl.innerHTML).not.toContain('我的松树')

      ctrl.dispose()
    } finally {
      ;(globalThis as unknown as { window: unknown; document: unknown; requestAnimationFrame: unknown }).window = prevWindow
      ;(globalThis as unknown as { document: unknown }).document = prevDocument
      ;(globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = prevRaf
    }
  })

  it('awaits async applyShowcase before saveNew on fork-case (★ 收藏), including rapid click-then-fork while in-flight', async () => {
    type EvFn = (ev: unknown) => unknown
    type MiniEl = {
      innerHTML: string
      textContent: string
      value: string
      hidden: boolean
      disabled: boolean
      style: Record<string, string>
      dataset: Record<string, string>
      attrs: Map<string, string>
      listeners: Map<string, EvFn[]>
      onclick: (() => void) | null
      oninput: (() => void) | null
      onkeydown: ((e: unknown) => void) | null
      onchange: (() => void) | null
      classList: { add: (x: string) => void; remove: (x: string) => void; toggle: (x: string, f?: boolean) => void }
      setAttribute: (k: string, v: string) => void
      getAttribute: (k: string) => string | null
      removeAttribute: (k: string) => void
      addEventListener: (t: string, fn: EvFn) => void
      dispatchAsync: (t: string, ev: unknown) => Promise<void>
      focus: () => void
      select: () => void
      click: () => void
      append: () => void
      remove: () => void
      querySelector: (sel: string) => unknown
      querySelectorAll: (sel: string) => unknown[]
    }

    const makeEl = (ds: Record<string, string> = {}): MiniEl => {
      const attrs = new Map<string, string>()
      const listeners = new Map<string, EvFn[]>()
      return {
        innerHTML: '',
        textContent: '',
        value: '',
        hidden: false,
        disabled: false,
        style: {},
        dataset: ds,
        attrs,
        listeners,
        onclick: null,
        oninput: null,
        onkeydown: null,
        onchange: null,
        classList: { add: () => {}, remove: () => {}, toggle: () => {} },
        setAttribute: (k, v) => { attrs.set(k, v) },
        getAttribute: k => attrs.get(k) ?? null,
        removeAttribute: k => { attrs.delete(k) },
        addEventListener: (t, fn) => {
          const arr = listeners.get(t) ?? []
          arr.push(fn)
          listeners.set(t, arr)
        },
        dispatchAsync: async (t, ev) => {
          for (const fn of listeners.get(t) ?? []) await fn(ev)
        },
        focus: () => {},
        select: () => {},
        click: () => {},
        append: () => {},
        remove: () => {},
        querySelector: () => null,
        querySelectorAll: () => [],
      }
    }

    const bySel = new Map<string, MiniEl>()
    const getOrMake = (sel: string) => {
      let el = bySel.get(sel)
      if (!el) { el = makeEl(); bySel.set(sel, el) }
      return el
    }

    const drawerEl = makeEl()
    drawerEl.querySelector = (sel: string) => getOrMake(sel)
    drawerEl.querySelectorAll = () => []

    const prevWindow = globalThis.window
    const prevDocument = globalThis.document
    const prevRaf = globalThis.requestAnimationFrame
    ;(globalThis as unknown as { window: unknown; document: unknown; requestAnimationFrame: unknown }).window = {
      addEventListener: () => {},
      removeEventListener: () => {},
    }
    ;(globalThis as unknown as { document: unknown }).document = {
      createElement: () => drawerEl,
      body: { append: () => {}, classList: { add: () => {}, remove: () => {} } },
    }
    ;(globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = () => 0

    try {
      const store = createPresetStore({ storage: memoryStorage(), apiUrl: null })
      await store.ready()

      const prevSpec = presetSpec('broadleaf-round')
      const lotusSpec = presetSpec('lotus-stemmed')
      const coniferSpec = presetSpec('conifer-standard')
      let activeSpec: TreeSpec = prevSpec
      let resolveDecode: (() => void) | undefined

      const showcases: ShowcaseOption<TreeSpec>[] = [
        {
          id: 'lotus-stemmed',
          name: '荷花 · 有杆挺水',
          subtitle: '荷花 · 已改默认',
          tag: '荷花',
          lighting: 'neutral',
          thumbnail: '',
          ecoCategory: 'aquatic',
          build: () => lotusSpec,
        },
        {
          id: 'conifer-standard',
          name: '针叶 · 标准松树',
          subtitle: '针叶树 · 已改默认',
          tag: '针叶树',
          lighting: 'forest',
          thumbnail: '',
          ecoCategory: 'forest',
          build: () => coniferSpec,
        },
      ]

      const ctrl = mountPresetLibrary<TreeSpec, { spec: TreeSpec }>({
        scope: 'tree',
        store,
        ecoFilters: true,
        showcases,
        applyShowcase: sc => new Promise<void>(resolve => {
          resolveDecode = () => {
            activeSpec = sc.build()
            resolve()
          }
        }),
        capture: () => ({
          defaultName: activeSpec.name,
          kind: activeSpec.kind,
          kindLabel: activeSpec.kind === 'lotus' ? '荷花' : activeSpec.kind === 'conifer' ? '针叶树' : '阔叶树',
          triangles: activeSpec.kind === 'lotus' ? 777 : 999,
          lighting: 'neutral',
          thumbnail: '',
          payload: activeSpec,
        }),
        snapshotState: () => ({ spec: activeSpec }),
        restoreState: snap => { activeSpec = snap.spec },
        preview: () => {},
        apply: () => {},
        message: vi.fn(),
      })

      ctrl.open(false, 'showcases')
      const gridEl = getOrMake('#pl-grid')

      // Case 1: Cold fork-case (★ 收藏) awaits async applyShowcase before saveNew calls capture()
      const forkLotusBtn = {
        dataset: { act: 'fork-case', id: 'lotus-stemmed' },
        closest: (sel: string) => (sel === 'button[data-act]' ? forkLotusBtn : null),
      }
      const forkPromise = gridEl.dispatchAsync('click', {
        stopPropagation: () => {},
        target: { closest: (sel: string) => (sel === 'button[data-act]' ? forkLotusBtn : null) },
      })
      // While texture decode is still pending, nothing should have been saved yet
      expect(store.list<TreeSpec>('tree')).toHaveLength(0)
      resolveDecode!()
      await forkPromise

      const afterColdFork = store.list<TreeSpec>('tree')
      expect(afterColdFork).toHaveLength(1)
      expect(afterColdFork[0].name).toBe('荷花 · 有杆挺水')
      expect(afterColdFork[0].payload.kind).toBe('lotus')
      expect(afterColdFork[0].triangles).toBe(777)

      // Case 2: Rapid load-case click followed immediately (<450ms) by fork-case while decode is still in-flight
      ctrl.open(false, 'showcases')
      const loadConiferBtn = {
        dataset: { act: 'load-case', id: 'conifer-standard' },
        closest: (sel: string) => (sel === 'button[data-act]' ? loadConiferBtn : null),
      }
      const loadPromise = gridEl.dispatchAsync('click', {
        stopPropagation: () => {},
        target: { closest: (sel: string) => (sel === 'button[data-act]' ? loadConiferBtn : null) },
      })
      const forkConiferBtn = {
        dataset: { act: 'fork-case', id: 'conifer-standard' },
        closest: (sel: string) => (sel === 'button[data-act]' ? forkConiferBtn : null),
      }
      const rapidForkPromise = gridEl.dispatchAsync('click', {
        stopPropagation: () => {},
        target: { closest: (sel: string) => (sel === 'button[data-act]' ? forkConiferBtn : null) },
      })
      expect(store.list<TreeSpec>('tree')).toHaveLength(1)
      resolveDecode!()
      await loadPromise
      await rapidForkPromise

      const afterRapidFork = store.list<TreeSpec>('tree')
      expect(afterRapidFork).toHaveLength(2)
      expect(afterRapidFork[0].name).toBe('针叶 · 标准松树')
      expect(afterRapidFork[0].payload.kind).toBe('conifer')
      expect(afterRapidFork[0].triangles).toBe(999)

      ctrl.dispose()
    } finally {
      ;(globalThis as unknown as { window: unknown; document: unknown; requestAnimationFrame: unknown }).window = prevWindow
      ;(globalThis as unknown as { document: unknown }).document = prevDocument
      ;(globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = prevRaf
    }
  })

  it('guards fork-case against cancel, close, ABA supersede, rejection, and double-click duplicates', async () => {
    type EvFn = (ev: unknown) => unknown
    type MiniEl = {
      innerHTML: string
      textContent: string
      value: string
      hidden: boolean
      disabled: boolean
      style: Record<string, string>
      dataset: Record<string, string>
      attrs: Map<string, string>
      listeners: Map<string, EvFn[]>
      onclick: (() => void) | null
      oninput: (() => void) | null
      onkeydown: ((e: unknown) => void) | null
      onchange: (() => void) | null
      classList: { add: (x: string) => void; remove: (x: string) => void; toggle: (x: string, f?: boolean) => void }
      setAttribute: (k: string, v: string) => void
      getAttribute: (k: string) => string | null
      removeAttribute: (k: string) => void
      addEventListener: (t: string, fn: EvFn) => void
      dispatchAsync: (t: string, ev: unknown) => Promise<void>
      focus: () => void
      select: () => void
      click: () => void
      append: () => void
      remove: () => void
      querySelector: (sel: string) => unknown
      querySelectorAll: (sel: string) => unknown[]
    }

    const makeEl = (ds: Record<string, string> = {}): MiniEl => {
      const attrs = new Map<string, string>()
      const listeners = new Map<string, EvFn[]>()
      return {
        innerHTML: '',
        textContent: '',
        value: '',
        hidden: false,
        disabled: false,
        style: {},
        dataset: ds,
        attrs,
        listeners,
        onclick: null,
        oninput: null,
        onkeydown: null,
        onchange: null,
        classList: { add: () => {}, remove: () => {}, toggle: () => {} },
        setAttribute: (k, v) => { attrs.set(k, v) },
        getAttribute: k => attrs.get(k) ?? null,
        removeAttribute: k => { attrs.delete(k) },
        addEventListener: (t, fn) => {
          const arr = listeners.get(t) ?? []
          arr.push(fn)
          listeners.set(t, arr)
        },
        dispatchAsync: async (t, ev) => {
          for (const fn of listeners.get(t) ?? []) await fn(ev)
        },
        focus: () => {},
        select: () => {},
        click: () => {},
        append: () => {},
        remove: () => {},
        querySelector: () => null,
        querySelectorAll: () => [],
      }
    }

    const bySel = new Map<string, MiniEl>()
    const getOrMake = (sel: string) => {
      let el = bySel.get(sel)
      if (!el) { el = makeEl(); bySel.set(sel, el) }
      return el
    }

    const drawerEl = makeEl()
    drawerEl.querySelector = (sel: string) => getOrMake(sel)
    drawerEl.querySelectorAll = () => []

    const prevWindow = globalThis.window
    const prevDocument = globalThis.document
    const prevRaf = globalThis.requestAnimationFrame
    ;(globalThis as unknown as { window: unknown; document: unknown; requestAnimationFrame: unknown }).window = {
      addEventListener: () => {},
      removeEventListener: () => {},
    }
    ;(globalThis as unknown as { document: unknown }).document = {
      createElement: () => drawerEl,
      body: { append: () => {}, classList: { add: () => {}, remove: () => {} } },
    }
    ;(globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = () => 0

    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => { unhandled.push(reason) }
    process.on('unhandledRejection', onUnhandled)

    try {
      const store = createPresetStore({ storage: memoryStorage(), apiUrl: null })
      await store.ready()

      const prevSpec = presetSpec('broadleaf-round')
      const lotusSpec = presetSpec('lotus-stemmed')
      const coniferSpec = presetSpec('conifer-standard')
      let activeSpec: TreeSpec = prevSpec

      type PendingCall = {
        id: string
        resolve: () => void
        reject: (err: Error) => void
      }
      const pendingCalls: PendingCall[] = []
      const msgSpy = vi.fn()

      const showcases: ShowcaseOption<TreeSpec>[] = [
        {
          id: 'lotus-stemmed',
          name: '荷花 · 有杆挺水',
          subtitle: '荷花 · 已改默认',
          tag: '荷花',
          lighting: 'neutral',
          thumbnail: '',
          ecoCategory: 'aquatic',
          build: () => lotusSpec,
        },
        {
          id: 'conifer-standard',
          name: '针叶 · 标准松树',
          subtitle: '针叶树 · 已改默认',
          tag: '针叶树',
          lighting: 'forest',
          thumbnail: '',
          ecoCategory: 'forest',
          build: () => coniferSpec,
        },
      ]

      const clickAct = (act: string, id: string) => {
        const btn = {
          dataset: { act, id },
          closest: (sel: string) => (sel === 'button[data-act]' ? btn : null),
        }
        return getOrMake('#pl-grid').dispatchAsync('click', {
          stopPropagation: () => {},
          target: { closest: (sel: string) => (sel === 'button[data-act]' ? btn : null) },
        })
      }

      const ctrl = mountPresetLibrary<TreeSpec, { spec: TreeSpec }>({
        scope: 'tree',
        store,
        ecoFilters: true,
        showcases,
        applyShowcase: sc => new Promise<void>((resolve, reject) => {
          pendingCalls.push({
            id: sc.id,
            resolve: () => {
              activeSpec = sc.build()
              resolve()
            },
            reject,
          })
        }),
        capture: () => ({
          defaultName: activeSpec.name,
          kind: activeSpec.kind,
          kindLabel: activeSpec.kind === 'lotus' ? '荷花' : activeSpec.kind === 'conifer' ? '针叶树' : '阔叶树',
          triangles: activeSpec.kind === 'lotus' ? 777 : activeSpec.kind === 'conifer' ? 999 : 123,
          lighting: 'neutral',
          thumbnail: '',
          payload: activeSpec,
        }),
        snapshotState: () => ({ spec: activeSpec }),
        restoreState: snap => { activeSpec = snap.spec },
        preview: () => {},
        apply: () => {},
        message: msgSpy,
      })

      // (a) fork-case + #pl-restore-orig mid-decode does NOT save
      ctrl.open(false, 'showcases')
      const forkRestoreP = clickAct('fork-case', 'lotus-stemmed')
      expect(pendingCalls).toHaveLength(1)
      getOrMake('#pl-restore-orig').onclick?.()
      expect(activeSpec.kind).toBe('broadleaf')
      pendingCalls.shift()!.resolve()
      await forkRestoreP
      expect(store.list<TreeSpec>('tree')).toHaveLength(0)

      // (b) fork-case + ctrl.close() mid-decode does NOT save in background
      ctrl.open(false, 'showcases')
      const forkCloseP = clickAct('fork-case', 'lotus-stemmed')
      expect(pendingCalls).toHaveLength(1)
      ctrl.close()
      expect(ctrl.isOpen()).toBe(false)
      pendingCalls.shift()!.resolve()
      await forkCloseP
      expect(store.list<TreeSpec>('tree')).toHaveLength(0)

      // (c) ABA supersede: fork-case A -> load-case B -> load-case A (B resolves, then A1 resolves before A2)
      // Must NOT save B under A's name
      activeSpec = prevSpec
      ctrl.open(false, 'showcases')
      const forkA1 = clickAct('fork-case', 'lotus-stemmed')
      const loadB = clickAct('load-case', 'conifer-standard')
      const loadA2 = clickAct('load-case', 'lotus-stemmed')
      expect(pendingCalls.map(c => c.id)).toEqual(['lotus-stemmed', 'conifer-standard', 'lotus-stemmed'])
      const [callA1, callB, callA2] = pendingCalls.splice(0, 3)
      callB.resolve()
      await loadB
      expect(activeSpec.kind).toBe('conifer')
      // Stale A1 settles while A2 is still in flight; activeSpec remains conifer (B)
      callA1.resolve()
      activeSpec = coniferSpec
      await forkA1
      expect(store.list<TreeSpec>('tree')).toHaveLength(0)
      callA2.resolve()
      await loadA2
      expect(store.list<TreeSpec>('tree')).toHaveLength(0)

      // (d1) Rejected applyShowcase on load-case: no unhandledRejection, calls host.message(..., true),
      // clears previewBar and debounce state so immediate retry works
      activeSpec = prevSpec
      msgSpy.mockClear()
      ctrl.open(false, 'showcases')
      const loadRejectP = clickAct('load-case', 'lotus-stemmed')
      expect(pendingCalls).toHaveLength(1)
      expect(getOrMake('#pl-preview-bar').hidden).toBe(false)
      pendingCalls.shift()!.reject(new Error('decode failed: corrupt texture PNG'))
      await loadRejectP
      await new Promise(r => setTimeout(r, 0))
      expect(unhandled).toHaveLength(0)
      expect(msgSpy).toHaveBeenCalledWith('decode failed: corrupt texture PNG', true)
      expect(getOrMake('#pl-preview-bar').hidden).toBe(true)

      // Immediate retry (<450ms) must NOT be debounced after rejection
      const retryLoadP = clickAct('load-case', 'lotus-stemmed')
      expect(pendingCalls).toHaveLength(1)
      pendingCalls.shift()!.resolve()
      await retryLoadP
      expect(getOrMake('#pl-preview-bar').hidden).toBe(false)

      // (d2) Rapid double-click on fork-case does NOT create duplicate saved presets
      ctrl.open(false, 'showcases')
      const fork1 = clickAct('fork-case', 'lotus-stemmed')
      const fork2 = clickAct('fork-case', 'lotus-stemmed')
      expect(pendingCalls).toHaveLength(1)
      pendingCalls.shift()!.resolve()
      await Promise.all([fork1, fork2])
      expect(store.list<TreeSpec>('tree')).toHaveLength(1)
      expect(store.list<TreeSpec>('tree')[0].name).toBe('荷花 · 有杆挺水')

      ctrl.dispose()
    } finally {
      process.off('unhandledRejection', onUnhandled)
      ;(globalThis as unknown as { window: unknown; document: unknown; requestAnimationFrame: unknown }).window = prevWindow
      ;(globalThis as unknown as { document: unknown }).document = prevDocument
      ;(globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = prevRaf
    }
  })

  it('guards dblclick rollback, superseded fork-case lock, and close during async saveNew', async () => {
    type EvFn = (ev: unknown) => unknown
    type MiniEl = {
      innerHTML: string
      textContent: string
      value: string
      hidden: boolean
      disabled: boolean
      style: Record<string, string>
      dataset: Record<string, string>
      attrs: Map<string, string>
      listeners: Map<string, EvFn[]>
      onclick: (() => void) | null
      oninput: (() => void) | null
      onkeydown: ((e: unknown) => void) | null
      onchange: (() => void) | null
      classList: { add: (x: string) => void; remove: (x: string) => void; toggle: (x: string, f?: boolean) => void }
      setAttribute: (k: string, v: string) => void
      getAttribute: (k: string) => string | null
      removeAttribute: (k: string) => void
      addEventListener: (t: string, fn: EvFn) => void
      dispatchAsync: (t: string, ev: unknown) => Promise<void>
      focus: () => void
      select: () => void
      click: () => void
      append: () => void
      remove: () => void
      querySelector: (sel: string) => unknown
      querySelectorAll: (sel: string) => unknown[]
    }

    const makeEl = (ds: Record<string, string> = {}): MiniEl => {
      const attrs = new Map<string, string>()
      const listeners = new Map<string, EvFn[]>()
      return {
        innerHTML: '',
        textContent: '',
        value: '',
        hidden: false,
        disabled: false,
        style: {},
        dataset: ds,
        attrs,
        listeners,
        onclick: null,
        oninput: null,
        onkeydown: null,
        onchange: null,
        classList: { add: () => {}, remove: () => {}, toggle: () => {} },
        setAttribute: (k, v) => { attrs.set(k, v) },
        getAttribute: k => attrs.get(k) ?? null,
        removeAttribute: k => { attrs.delete(k) },
        addEventListener: (t, fn) => {
          const arr = listeners.get(t) ?? []
          arr.push(fn)
          listeners.set(t, arr)
        },
        dispatchAsync: async (t, ev) => {
          for (const fn of listeners.get(t) ?? []) await fn(ev)
        },
        focus: () => {},
        select: () => {},
        click: () => {},
        append: () => {},
        remove: () => {},
        querySelector: () => null,
        querySelectorAll: () => [],
      }
    }

    const bySel = new Map<string, MiniEl>()
    const getOrMake = (sel: string) => {
      let el = bySel.get(sel)
      if (!el) { el = makeEl(); bySel.set(sel, el) }
      return el
    }

    const drawerEl = makeEl()
    drawerEl.querySelector = (sel: string) => getOrMake(sel)
    drawerEl.querySelectorAll = () => []

    const prevWindow = globalThis.window
    const prevDocument = globalThis.document
    const prevRaf = globalThis.requestAnimationFrame
    ;(globalThis as unknown as { window: unknown; document: unknown; requestAnimationFrame: unknown }).window = {
      addEventListener: () => {},
      removeEventListener: () => {},
    }
    ;(globalThis as unknown as { document: unknown }).document = {
      createElement: () => drawerEl,
      body: { append: () => {}, classList: { add: () => {}, remove: () => {} } },
    }
    ;(globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = () => 0

    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => { unhandled.push(reason) }
    process.on('unhandledRejection', onUnhandled)

    type CardMock = {
      dataset: Record<string, string>
      classes: Set<string>
      classList: { toggle: (c: string, f?: boolean) => void }
    }
    const gridEl = getOrMake('#pl-grid')
    let gridHtml = ''
    let gridCards: CardMock[] = []
    Object.defineProperty(gridEl, 'innerHTML', {
      get: () => gridHtml,
      set: (val: string) => {
        gridHtml = val
        gridCards = []
        const re = /<article class="([^"]*)" data-(showcase|preset)-id="([^"]*)"/g
        let m: RegExpExecArray | null
        while ((m = re.exec(val)) !== null) {
          const classes = new Set(m[1].split(/\s+/).filter(Boolean))
          const ds: Record<string, string> = m[2] === 'showcase'
            ? { showcaseId: m[3] }
            : { presetId: m[3] }
          gridCards.push({
            dataset: ds,
            classes,
            classList: {
              toggle: (c, f) => {
                if (f === undefined) {
                  if (classes.has(c)) classes.delete(c)
                  else classes.add(c)
                } else if (f) {
                  classes.add(c)
                } else {
                  classes.delete(c)
                }
              },
            },
          })
        }
      },
    })
    gridEl.querySelectorAll = (sel: string) => (sel === '.pl-card' ? gridCards : [])

    const cardIsActiveInGrid = (showcaseId: string): boolean =>
      gridCards.find(c => c.dataset.showcaseId === showcaseId)?.classes.has('is-active') ?? false

    try {
      const store = createPresetStore({ storage: memoryStorage(), apiUrl: null })
      await store.ready()

      const savedBroadleaf = await store.saveNew<TreeSpec>({
        scope: 'tree',
        name: '已保存阔叶树',
        kind: 'broadleaf',
        kindLabel: '阔叶树',
        triangles: 123,
        lighting: 'neutral',
        thumbnail: '',
        payload: presetSpec('broadleaf-round'),
      })

      const lotusSpec = presetSpec('lotus-stemmed')
      const coniferSpec = presetSpec('conifer-standard')
      let activeSpec: TreeSpec = savedBroadleaf.payload

      type PendingCall = {
        id: string
        resolve: () => void
        reject: (err: Error) => void
      }
      const pendingCalls: PendingCall[] = []
      const msgSpy = vi.fn()
      const activeIdChanges: (string | undefined)[] = []

      const showcases: ShowcaseOption<TreeSpec>[] = [
        {
          id: 'lotus-stemmed',
          name: '荷花 · 有杆挺水',
          subtitle: '荷花 · 已改默认',
          tag: '荷花',
          lighting: 'neutral',
          thumbnail: '',
          ecoCategory: 'aquatic',
          build: () => lotusSpec,
        },
        {
          id: 'conifer-standard',
          name: '针叶 · 标准松树',
          subtitle: '针叶树 · 已改默认',
          tag: '针叶树',
          lighting: 'forest',
          thumbnail: '',
          ecoCategory: 'forest',
          build: () => coniferSpec,
        },
      ]

      const clickAct = (act: string, id: string) => {
        const btn = {
          dataset: { act, id },
          closest: (sel: string) => (sel === 'button[data-act]' ? btn : null),
        }
        return getOrMake('#pl-grid').dispatchAsync('click', {
          stopPropagation: () => {},
          target: { closest: (sel: string) => (sel === 'button[data-act]' ? btn : null) },
        })
      }

      const clickCard = (showcaseId: string) => {
        const card = {
          dataset: { showcaseId },
          closest: (sel: string) => (sel === '.pl-card' ? card : null),
        }
        return getOrMake('#pl-grid').dispatchAsync('click', {
          target: { closest: (sel: string) => (sel === '.pl-card' ? card : null) },
        })
      }

      const dblClickCard = (showcaseId: string) => {
        const card = {
          dataset: { showcaseId },
          closest: (sel: string) => (sel === '.pl-card' ? card : null),
        }
        return getOrMake('#pl-grid').dispatchAsync('dblclick', {
          preventDefault: () => {},
          target: { closest: (sel: string) => (sel === '.pl-card' ? card : null) },
        })
      }

      const ctrl = mountPresetLibrary<TreeSpec, { spec: TreeSpec }>({
        scope: 'tree',
        store,
        ecoFilters: true,
        showcases,
        applyShowcase: sc => new Promise<void>((resolve, reject) => {
          pendingCalls.push({
            id: sc.id,
            resolve: () => {
              activeSpec = sc.build()
              resolve()
            },
            reject,
          })
        }),
        capture: () => ({
          defaultName: activeSpec.name,
          kind: activeSpec.kind,
          kindLabel: activeSpec.kind === 'lotus' ? '荷花' : activeSpec.kind === 'conifer' ? '针叶树' : '阔叶树',
          triangles: activeSpec.kind === 'lotus' ? 777 : activeSpec.kind === 'conifer' ? 999 : 123,
          lighting: 'neutral',
          thumbnail: '',
          payload: activeSpec,
        }),
        snapshotState: () => ({ spec: activeSpec }),
        restoreState: snap => { activeSpec = snap.spec },
        preview: () => {},
        apply: () => {},
        message: msgSpy,
        onActiveChange: id => { activeIdChanges.push(id) },
      })

      // (e1) Direct dblclick on showcase card when applyShowcase rejects rolls back activeId & showcase state
      ctrl.setActiveId(savedBroadleaf.id)
      ctrl.open(false, 'mine')
      expect(getOrMake('#pl-cap-name').value).toBe(savedBroadleaf.name)
      ctrl.open(false, 'showcases')
      activeIdChanges.length = 0
      msgSpy.mockClear()

      await dblClickCard('lotus-stemmed')
      expect(ctrl.isOpen()).toBe(false)
      expect(pendingCalls).toHaveLength(1)
      pendingCalls.shift()!.reject(new Error('decode failed on dblclick'))
      await new Promise(r => setTimeout(r, 0))

      expect(unhandled).toHaveLength(0)
      expect(msgSpy).toHaveBeenCalledWith('decode failed on dblclick', true)
      expect(ctrl.getActiveId()).toBe(savedBroadleaf.id)
      expect(activeIdChanges.at(-1)).toBe(savedBroadleaf.id)
      expect(getOrMake('#pl-cap-name').value).toBe(savedBroadleaf.name)
      expect(getOrMake('#pl-preview-bar').hidden).toBe(true)

      ctrl.open(false, 'showcases')
      expect(cardIsActiveInGrid('lotus-stemmed')).toBe(false)

      // (e2) click + click + dblclick on showcase card whose applyShowcase rejects preserves prior activeShowcaseId
      const loadConiferOk = clickAct('load-case', 'conifer-standard')
      expect(pendingCalls).toHaveLength(1)
      pendingCalls.shift()!.resolve()
      await loadConiferOk
      expect(cardIsActiveInGrid('conifer-standard')).toBe(true)

      msgSpy.mockClear()
      await clickCard('lotus-stemmed')
      await clickCard('lotus-stemmed')
      await dblClickCard('lotus-stemmed')
      expect(ctrl.isOpen()).toBe(false)
      expect(pendingCalls).toHaveLength(1)
      pendingCalls.shift()!.reject(new Error('decode failed on click+dblclick'))
      await new Promise(r => setTimeout(r, 0))

      expect(unhandled).toHaveLength(0)
      expect(msgSpy).toHaveBeenCalledWith('decode failed on click+dblclick', true)
      expect(getOrMake('#pl-preview-bar').hidden).toBe(true)
      ctrl.open(false, 'showcases')
      expect(cardIsActiveInGrid('lotus-stemmed')).toBe(false)
      expect(cardIsActiveInGrid('conifer-standard')).toBe(true)

      // (e3) Cancelled dblclick (superseded by reopen + switching showcase) must NOT mutate new state on reject
      await dblClickCard('lotus-stemmed')
      expect(ctrl.isOpen()).toBe(false)
      expect(pendingCalls).toHaveLength(1)
      const cancelledDblCall = pendingCalls.shift()!
      ctrl.open(false, 'showcases')
      const switchConifer = clickAct('load-case', 'conifer-standard')
      expect(pendingCalls).toHaveLength(1)
      pendingCalls.shift()!.resolve()
      await switchConifer
      await new Promise(r => setTimeout(r, 0))
      cancelledDblCall.reject(new Error('stale dblclick reject'))
      await new Promise(r => setTimeout(r, 0))
      expect(unhandled).toHaveLength(0)
      expect(cardIsActiveInGrid('conifer-standard')).toBe(true)
      expect(cardIsActiveInGrid('lotus-stemmed')).toBe(false)

      // (f1) Superseded fork-case A (pending A1) -> load-case B (resolves) -> fork-case B (while A1 still pending)
      ctrl.open(false, 'showcases')
      const forkA1 = clickAct('fork-case', 'lotus-stemmed')
      const loadB = clickAct('load-case', 'conifer-standard')
      expect(pendingCalls.map(c => c.id)).toEqual(['lotus-stemmed', 'conifer-standard'])
      const [callA1, callB1] = pendingCalls.splice(0, 2)
      callB1.resolve()
      await loadB
      await new Promise(r => setTimeout(r, 0))

      const forkB = clickAct('fork-case', 'conifer-standard')
      expect(pendingCalls.map(c => c.id)).toEqual(['conifer-standard'])
      const callB2 = pendingCalls.shift()!
      callA1.resolve()
      await forkA1
      callB2.resolve()
      await forkB

      expect(store.list<TreeSpec>('tree').map(p => p.name)).toEqual(['针叶 · 标准松树', '已保存阔叶树'])

      // (f2) Direct cross-showcase fork-case A (pending) -> fork-case B (while A still pending)
      ctrl.open(false, 'showcases')
      const crossForkA = clickAct('fork-case', 'lotus-stemmed')
      const crossForkB = clickAct('fork-case', 'conifer-standard')
      expect(pendingCalls.map(c => c.id)).toEqual(['lotus-stemmed', 'conifer-standard'])
      const [crossCallA, crossCallB] = pendingCalls.splice(0, 2)
      crossCallA.resolve()
      await crossForkA
      crossCallB.resolve()
      await crossForkB

      expect(store.list<TreeSpec>('tree').map(p => p.name)).toEqual([
        '针叶 · 标准松树',
        '针叶 · 标准松树',
        '已保存阔叶树',
      ])

      // (f3) ctrl.close() while async store.saveNew() is mid-flight must NOT un-hide #pl-capture-box
      const origSaveNew = store.saveNew.bind(store)
      let releaseSaveNew: (() => void) | undefined
      const saveGate = new Promise<void>(resolve => { releaseSaveNew = resolve })
      let saveEntered!: () => void
      const saveEnteredP = new Promise<void>(resolve => { saveEntered = resolve })
      store.saveNew = async input => {
        saveEntered()
        await saveGate
        return origSaveNew(input)
      }

      ctrl.open(false, 'showcases')
      expect(getOrMake('#pl-capture-box').hidden).toBe(true)
      const forkCloseSaveP = clickAct('fork-case', 'lotus-stemmed')
      expect(pendingCalls).toHaveLength(1)
      pendingCalls.shift()!.resolve()
      await saveEnteredP
      ctrl.close()
      expect(ctrl.isOpen()).toBe(false)
      expect(getOrMake('#pl-capture-box').hidden).toBe(true)
      releaseSaveNew!()
      await forkCloseSaveP
      expect(getOrMake('#pl-capture-box').hidden).toBe(true)
      expect(store.list<TreeSpec>('tree').map(p => p.name)).toEqual([
        '荷花 · 有杆挺水',
        '针叶 · 标准松树',
        '针叶 · 标准松树',
        '已保存阔叶树',
      ])

      ctrl.dispose()
    } finally {
      process.off('unhandledRejection', onUnhandled)
      ;(globalThis as unknown as { window: unknown; document: unknown; requestAnimationFrame: unknown }).window = prevWindow
      ;(globalThis as unknown as { document: unknown }).document = prevDocument
      ;(globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = prevRaf
    }
  })

  it('guards saveNew restore/close+open+switch/dispose races, open/setActiveId(undefined) dblclick rollback, and activeShowcaseId clearing', async () => {
    type EvFn = (ev: unknown) => unknown
    type MiniEl = {
      innerHTML: string
      textContent: string
      value: string
      hidden: boolean
      disabled: boolean
      style: Record<string, string>
      dataset: Record<string, string>
      attrs: Map<string, string>
      listeners: Map<string, EvFn[]>
      onclick: (() => void) | null
      oninput: (() => void) | null
      onkeydown: ((e: unknown) => void) | null
      onchange: (() => void) | null
      classList: { add: (x: string) => void; remove: (x: string) => void; toggle: (c: string, f?: boolean) => void }
      setAttribute: (k: string, v: string) => void
      getAttribute: (k: string) => string | null
      removeAttribute: (k: string) => void
      addEventListener: (t: string, fn: EvFn) => void
      dispatchAsync: (t: string, ev: unknown) => Promise<void>
      focus: () => void
      select: () => void
      click: () => void
      append: () => void
      remove: () => void
      querySelector: (sel: string) => unknown
      querySelectorAll: (sel: string) => unknown[]
    }

    const makeEl = (ds: Record<string, string> = {}): MiniEl => {
      const attrs = new Map<string, string>()
      const listeners = new Map<string, EvFn[]>()
      return {
        innerHTML: '',
        textContent: '',
        value: '',
        hidden: false,
        disabled: false,
        style: {},
        dataset: ds,
        attrs,
        listeners,
        onclick: null,
        oninput: null,
        onkeydown: null,
        onchange: null,
        classList: { add: () => {}, remove: () => {}, toggle: () => {} },
        setAttribute: (k, v) => { attrs.set(k, v) },
        getAttribute: k => attrs.get(k) ?? null,
        removeAttribute: k => { attrs.delete(k) },
        addEventListener: (t, fn) => {
          const arr = listeners.get(t) ?? []
          arr.push(fn)
          listeners.set(t, arr)
        },
        dispatchAsync: async (t, ev) => {
          for (const fn of listeners.get(t) ?? []) await fn(ev)
        },
        focus: () => {},
        select: () => {},
        click: () => {},
        append: () => {},
        remove: () => {},
        querySelector: () => null,
        querySelectorAll: () => [],
      }
    }

    type CardMock = {
      dataset: Record<string, string>
      classes: Set<string>
      classList: { toggle: (c: string, f?: boolean) => void }
    }

    const setupDom = () => {
      const bySel = new Map<string, MiniEl>()
      const getOrMake = (sel: string) => {
        let el = bySel.get(sel)
        if (!el) { el = makeEl(); bySel.set(sel, el) }
        return el
      }
      const drawerEl = makeEl()
      drawerEl.querySelector = (sel: string) => getOrMake(sel)
      drawerEl.querySelectorAll = () => []

      const gridEl = getOrMake('#pl-grid')
      let gridHtml = ''
      let gridCards: CardMock[] = []
      Object.defineProperty(gridEl, 'innerHTML', {
        get: () => gridHtml,
        set: (val: string) => {
          gridHtml = val
          gridCards = []
          const re = /<article class="([^"]*)" data-(showcase|preset)-id="([^"]*)"/g
          let m: RegExpExecArray | null
          while ((m = re.exec(val)) !== null) {
            const classes = new Set(m[1].split(/\s+/).filter(Boolean))
            const ds: Record<string, string> = m[2] === 'showcase'
              ? { showcaseId: m[3] }
              : { presetId: m[3] }
            gridCards.push({
              dataset: ds,
              classes,
              classList: {
                toggle: (c, f) => {
                  if (f === undefined) {
                    if (classes.has(c)) classes.delete(c)
                    else classes.add(c)
                  } else if (f) {
                    classes.add(c)
                  } else {
                    classes.delete(c)
                  }
                },
              },
            })
          }
        },
      })
      gridEl.querySelectorAll = (sel: string) => (sel === '.pl-card' ? gridCards : [])
      return { drawerEl, getOrMake, getCards: () => gridCards }
    }

    const prevWindow = globalThis.window
    const prevDocument = globalThis.document
    const prevRaf = globalThis.requestAnimationFrame
    let currentDrawer: MiniEl = makeEl()
    ;(globalThis as unknown as { window: unknown; document: unknown; requestAnimationFrame: unknown }).window = {
      addEventListener: () => {},
      removeEventListener: () => {},
    }
    ;(globalThis as unknown as { document: unknown }).document = {
      createElement: () => currentDrawer,
      body: { append: () => {}, classList: { add: () => {}, remove: () => {} } },
    }
    ;(globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = () => 0

    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => { unhandled.push(reason) }
    process.on('unhandledRejection', onUnhandled)

    try {
      const store = createPresetStore({ storage: memoryStorage(), apiUrl: null })
      await store.ready()

      const savedOrig = await store.saveNew<TreeSpec>({
        scope: 'tree',
        name: '原始阔叶树',
        kind: 'broadleaf',
        kindLabel: '阔叶树',
        triangles: 123,
        lighting: 'neutral',
        thumbnail: '',
        payload: presetSpec('broadleaf-round'),
      })

      const lotusSpec = presetSpec('lotus-stemmed')
      const coniferSpec = presetSpec('conifer-standard')
      const showcases: ShowcaseOption<TreeSpec>[] = [
        {
          id: 'lotus-stemmed',
          name: '荷花 · 有杆挺水',
          subtitle: '荷花 · 已改默认',
          tag: '荷花',
          lighting: 'neutral',
          thumbnail: '',
          ecoCategory: 'aquatic',
          build: () => lotusSpec,
        },
        {
          id: 'conifer-standard',
          name: '针叶 · 标准松树',
          subtitle: '针叶树 · 已改默认',
          tag: '针叶树',
          lighting: 'forest',
          thumbnail: '',
          ecoCategory: 'forest',
          build: () => coniferSpec,
        },
      ]

      const mountHarness = () => {
        const dom = setupDom()
        currentDrawer = dom.drawerEl
        let activeSpec: TreeSpec = savedOrig.payload
        const pendingCalls: { id: string; resolve: () => void; reject: (err: Error) => void }[] = []
        const msgSpy = vi.fn()
        const activeIdChanges: (string | undefined)[] = []

        const ctrl = mountPresetLibrary<TreeSpec, { spec: TreeSpec }>({
          scope: 'tree',
          store,
          ecoFilters: true,
          showcases,
          applyShowcase: sc => new Promise<void>((resolve, reject) => {
            pendingCalls.push({
              id: sc.id,
              resolve: () => {
                activeSpec = sc.build()
                resolve()
              },
              reject,
            })
          }),
          capture: () => ({
            defaultName: activeSpec.name,
            kind: activeSpec.kind,
            kindLabel: activeSpec.kind === 'lotus' ? '荷花' : activeSpec.kind === 'conifer' ? '针叶树' : '阔叶树',
            triangles: activeSpec.kind === 'lotus' ? 777 : activeSpec.kind === 'conifer' ? 999 : 123,
            lighting: 'neutral',
            thumbnail: '',
            payload: activeSpec,
          }),
          snapshotState: () => ({ spec: activeSpec }),
          restoreState: snap => { activeSpec = snap.spec },
          preview: () => {},
          apply: () => {},
          message: msgSpy,
          onActiveChange: id => { activeIdChanges.push(id) },
        })

        const clickAct = (act: string, id: string) => {
          const btn = {
            dataset: { act, id },
            closest: (sel: string) => (sel === 'button[data-act]' ? btn : null),
          }
          return dom.getOrMake('#pl-grid').dispatchAsync('click', {
            stopPropagation: () => {},
            target: { closest: (sel: string) => (sel === 'button[data-act]' ? btn : null) },
          })
        }
        const dblClickCard = (showcaseId: string) => {
          const card = {
            dataset: { showcaseId },
            closest: (sel: string) => (sel === '.pl-card' ? card : null),
          }
          return dom.getOrMake('#pl-grid').dispatchAsync('dblclick', {
            preventDefault: () => {},
            target: { closest: (sel: string) => (sel === '.pl-card' ? card : null) },
          })
        }
        const activeShowcaseIds = () =>
          dom.getCards().filter(c => c.dataset.showcaseId && c.classes.has('is-active')).map(c => c.dataset.showcaseId!)

        return {
          ...dom,
          ctrl,
          pendingCalls,
          msgSpy,
          activeIdChanges,
          getActiveSpec: () => activeSpec,
          setActiveSpec: (s: TreeSpec) => { activeSpec = s },
          clickAct,
          dblClickCard,
          activeShowcaseIds,
        }
      }

      const origSaveNew = store.saveNew.bind(store)
      const h = mountHarness()

      // (g1) #pl-restore-orig mid-await saveNew() does NOT clobber restored activeId, onActiveChange, or #pl-cap-name
      let releaseSave!: () => void
      let rejectSave!: (err: Error) => void
      let saveEntered!: () => void
      const installSaveGate = () => {
        const gate = new Promise<void>((resolve, reject) => {
          releaseSave = resolve
          rejectSave = reject
        })
        const entered = new Promise<void>(resolve => { saveEntered = resolve })
        store.saveNew = async input => {
          saveEntered()
          await gate
          return origSaveNew(input)
        }
        return entered
      }

      h.ctrl.setActiveId(savedOrig.id)
      h.ctrl.open(false, 'mine')
      expect(h.getOrMake('#pl-cap-name').value).toBe(savedOrig.name)
      h.ctrl.open(false, 'showcases')
      const enteredG1 = installSaveGate()
      const forkG1 = h.clickAct('fork-case', 'lotus-stemmed')
      expect(h.pendingCalls).toHaveLength(1)
      h.pendingCalls.shift()!.resolve()
      await enteredG1

      h.activeIdChanges.length = 0
      h.msgSpy.mockClear()
      h.getOrMake('#pl-restore-orig').onclick?.()
      expect(h.getActiveSpec().kind).toBe('broadleaf')
      expect(h.ctrl.getActiveId()).toBe(savedOrig.id)
      expect(h.activeIdChanges).toEqual([savedOrig.id])
      expect(h.getOrMake('#pl-cap-name').value).toBe(savedOrig.name)

      h.activeIdChanges.length = 0
      h.msgSpy.mockClear()
      releaseSave()
      await forkG1

      expect(h.ctrl.getActiveId()).toBe(savedOrig.id)
      expect(h.activeIdChanges).toEqual([])
      expect(h.getOrMake('#pl-cap-name').value).toBe(savedOrig.name)
      expect(h.msgSpy).not.toHaveBeenCalled()

      // (g2) ctrl.close() + ctrl.open() + switch showcase mid-await saveNew() does NOT clobber activeId, previewBar, or onActiveChange
      h.setActiveSpec(savedOrig.payload)
      h.ctrl.setActiveId(savedOrig.id)
      h.ctrl.open(false, 'showcases')
      const enteredG2 = installSaveGate()
      const forkG2 = h.clickAct('fork-case', 'lotus-stemmed')
      expect(h.pendingCalls).toHaveLength(1)
      h.pendingCalls.shift()!.resolve()
      await enteredG2

      h.ctrl.close()
      h.ctrl.open(false, 'showcases')
      const switchG2 = h.clickAct('load-case', 'conifer-standard')
      expect(h.pendingCalls).toHaveLength(1)
      h.pendingCalls.shift()!.resolve()
      await switchG2

      expect(h.ctrl.getActiveId()).toBeUndefined()
      expect(h.getOrMake('#pl-preview-bar').hidden).toBe(false)
      expect(h.activeShowcaseIds()).toEqual(['conifer-standard'])

      h.activeIdChanges.length = 0
      h.msgSpy.mockClear()
      releaseSave()
      await forkG2

      expect(h.ctrl.getActiveId()).toBeUndefined()
      expect(h.getOrMake('#pl-preview-bar').hidden).toBe(false)
      expect(h.activeIdChanges).toEqual([])
      expect(h.activeShowcaseIds()).toEqual(['conifer-standard'])
      expect(h.msgSpy).not.toHaveBeenCalled()

      // (g3a) dblclick -> ctrl.open() (without clicking another card) -> dblclick rejects
      store.saveNew = origSaveNew
      h.setActiveSpec(savedOrig.payload)
      h.ctrl.setActiveId(savedOrig.id)
      h.ctrl.open(false, 'mine')
      h.ctrl.open(false, 'showcases')
      h.msgSpy.mockClear()
      h.activeIdChanges.length = 0

      await h.dblClickCard('lotus-stemmed')
      expect(h.ctrl.isOpen()).toBe(false)
      expect(h.pendingCalls).toHaveLength(1)

      h.ctrl.open(false, 'showcases')
      expect(h.activeShowcaseIds()).toEqual([])
      expect(h.ctrl.getActiveId()).toBe(savedOrig.id)

      h.pendingCalls.shift()!.reject(new Error('dblclick open reject'))
      await new Promise(r => setTimeout(r, 0))
      expect(unhandled).toHaveLength(0)
      expect(h.activeShowcaseIds()).toEqual([])
      expect(h.ctrl.getActiveId()).toBe(savedOrig.id)
      expect(h.getOrMake('#pl-cap-name').value).toBe(savedOrig.name)
      expect(h.msgSpy).toHaveBeenCalledWith('dblclick open reject', true)

      // (g3b) dblclick -> external ctrl.setActiveId(undefined) -> dblclick rejects
      h.msgSpy.mockClear()
      h.ctrl.setActiveId(savedOrig.id)
      h.ctrl.open(false, 'showcases')
      await h.dblClickCard('lotus-stemmed')
      expect(h.pendingCalls).toHaveLength(1)

      h.ctrl.setActiveId(undefined)
      h.pendingCalls.shift()!.reject(new Error('dblclick setActiveId(undefined) reject'))
      await new Promise(r => setTimeout(r, 0))
      expect(unhandled).toHaveLength(0)
      expect(h.ctrl.getActiveId()).toBeUndefined()
      expect(h.msgSpy).toHaveBeenCalledWith('dblclick setActiveId(undefined) reject', true)
      h.ctrl.open(false, 'showcases')
      expect(h.activeShowcaseIds()).toEqual([])

      // (g5) Normal fork-case / saveNew() clears activeShowcaseId so reopening 'showcases' tab has 0 .is-active showcase cards
      const forkG5 = h.clickAct('fork-case', 'lotus-stemmed')
      expect(h.pendingCalls).toHaveLength(1)
      h.pendingCalls.shift()!.resolve()
      await forkG5
      const createdId = h.ctrl.getActiveId()
      expect(createdId).toBeDefined()
      h.ctrl.open(false, 'showcases')
      expect(h.activeShowcaseIds()).toEqual([])
      h.ctrl.dispose()

      // (g4a) ctrl.dispose() mid-await saveNew() -> resolve produces 0 host.message / onActiveChange calls after disposal
      const hDisposeRes = mountHarness()
      hDisposeRes.ctrl.open(false, 'showcases')
      const enteredG4a = installSaveGate()
      const forkG4a = hDisposeRes.clickAct('fork-case', 'lotus-stemmed')
      expect(hDisposeRes.pendingCalls).toHaveLength(1)
      hDisposeRes.pendingCalls.shift()!.resolve()
      await enteredG4a
      hDisposeRes.ctrl.dispose()
      hDisposeRes.msgSpy.mockClear()
      hDisposeRes.activeIdChanges.length = 0
      releaseSave()
      await forkG4a
      await new Promise(r => setTimeout(r, 0))
      expect(hDisposeRes.msgSpy).not.toHaveBeenCalled()
      expect(hDisposeRes.activeIdChanges).toEqual([])

      // (g4b) ctrl.dispose() mid-await saveNew() -> reject produces 0 host.message / onActiveChange calls and 0 unhandledRejections
      const hDisposeRej = mountHarness()
      hDisposeRej.ctrl.open(false, 'showcases')
      const enteredG4b = installSaveGate()
      const forkG4b = hDisposeRej.clickAct('fork-case', 'lotus-stemmed')
      expect(hDisposeRej.pendingCalls).toHaveLength(1)
      hDisposeRej.pendingCalls.shift()!.resolve()
      await enteredG4b
      hDisposeRej.ctrl.dispose()
      hDisposeRej.msgSpy.mockClear()
      hDisposeRej.activeIdChanges.length = 0
      rejectSave(new Error('saveNew rejected after dispose'))
      await forkG4b
      await new Promise(r => setTimeout(r, 0))
      expect(unhandled).toHaveLength(0)
      expect(hDisposeRej.msgSpy).not.toHaveBeenCalled()
      expect(hDisposeRej.activeIdChanges).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
      ;(globalThis as unknown as { window: unknown; document: unknown; requestAnimationFrame: unknown }).window = prevWindow
      ;(globalThis as unknown as { document: unknown }).document = prevDocument
      ;(globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = prevRaf
    }
  })

  it('persists inferred and explicit ecoCategory on saveNew and overwritePreset in mountPresetLibrary', async () => {
    type EvFn = (ev: unknown) => unknown
    type MiniEl = {
      innerHTML: string
      textContent: string
      value: string
      hidden: boolean
      disabled: boolean
      style: Record<string, string>
      dataset: Record<string, string>
      attrs: Map<string, string>
      listeners: Map<string, EvFn[]>
      onclick: (() => unknown) | null
      oninput: (() => void) | null
      onkeydown: ((e: unknown) => void) | null
      onchange: (() => void) | null
      classList: { add: (x: string) => void; remove: (x: string) => void; toggle: (x: string, f?: boolean) => void }
      setAttribute: (k: string, v: string) => void
      getAttribute: (k: string) => string | null
      removeAttribute: (k: string) => void
      addEventListener: (t: string, fn: EvFn) => void
      dispatchAsync: (t: string, ev: unknown) => Promise<void>
      focus: () => void
      select: () => void
      click: () => void
      append: () => void
      remove: () => void
      querySelector: (sel: string) => unknown
      querySelectorAll: (sel: string) => unknown[]
    }

    const makeEl = (ds: Record<string, string> = {}): MiniEl => {
      const attrs = new Map<string, string>()
      const listeners = new Map<string, EvFn[]>()
      return {
        innerHTML: '',
        textContent: '',
        value: '',
        hidden: false,
        disabled: false,
        style: {},
        dataset: ds,
        attrs,
        listeners,
        onclick: null,
        oninput: null,
        onkeydown: null,
        onchange: null,
        classList: { add: () => {}, remove: () => {}, toggle: () => {} },
        setAttribute: (k, v) => { attrs.set(k, v) },
        getAttribute: k => attrs.get(k) ?? null,
        removeAttribute: k => { attrs.delete(k) },
        addEventListener: (t, fn) => {
          const arr = listeners.get(t) ?? []
          arr.push(fn)
          listeners.set(t, arr)
        },
        dispatchAsync: async (t, ev) => {
          for (const fn of listeners.get(t) ?? []) await fn(ev)
        },
        focus: () => {},
        select: () => {},
        click: () => {},
        append: () => {},
        remove: () => {},
        querySelector: () => null,
        querySelectorAll: () => [],
      }
    }

    const prevWindow = globalThis.window
    const prevDocument = globalThis.document
    const prevRaf = globalThis.requestAnimationFrame

    try {
      // 1. Tree scope: save underwater preset (inferred) -> overwrite with vine preset (inferred)
      const bySel = new Map<string, MiniEl>()
      const getOrMake = (sel: string) => {
        let el = bySel.get(sel)
        if (!el) { el = makeEl(); bySel.set(sel, el) }
        return el
      }
      const drawerEl = makeEl()
      drawerEl.querySelector = (sel: string) => getOrMake(sel)
      drawerEl.querySelectorAll = () => []
      ;(globalThis as unknown as { window: unknown; document: unknown; requestAnimationFrame: unknown }).window = {
        addEventListener: () => {},
        removeEventListener: () => {},
      }
      ;(globalThis as unknown as { document: unknown }).document = {
        createElement: () => drawerEl,
        body: { append: () => {}, classList: { add: () => {}, remove: () => {} } },
      }
      ;(globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = () => 0

      const store = createPresetStore({ storage: memoryStorage(), apiUrl: null })
      await store.ready()

      let currentSpec = presetSpec('underwater-kelp-tall')
      const ctrl = mountPresetLibrary<TreeSpec, { spec: TreeSpec }>({
        scope: 'tree',
        store,
        ecoFilters: true,
        capture: () => ({
          defaultName: currentSpec.name,
          kind: currentSpec.kind,
          kindLabel: currentSpec.kind === 'vine' ? '攀爬藤蔓' : '水底植物',
          triangles: 1200,
          lighting: 'underwater',
          thumbnail: '',
          payload: currentSpec,
        }),
        snapshotState: () => ({ spec: currentSpec }),
        restoreState: () => {},
        preview: () => {},
        apply: () => {},
        message: vi.fn(),
      })

      ctrl.open(false, 'mine')
      getOrMake('#pl-save-new').onclick?.()
      await new Promise(r => setTimeout(r, 10))
      const savedList = store.list('tree')
      expect(savedList).toHaveLength(1)
      expect(savedList[0].ecoCategory).toBe('aquatic')

      // Overwrite active preset with a vine spec
      currentSpec = presetSpec('vine-lush-ivy')
      getOrMake('#pl-overwrite-active').onclick?.()
      await new Promise(r => setTimeout(r, 10))
      const updated = store.get(savedList[0].id)
      expect(updated?.ecoCategory).toBe('vine')
      ctrl.dispose()

      // 2. Rock scope: saveNew persists ecoCategory='rock'
      const rockBySel = new Map<string, MiniEl>()
      const getOrMakeRock = (sel: string) => {
        let el = rockBySel.get(sel)
        if (!el) { el = makeEl(); rockBySel.set(sel, el) }
        return el
      }
      const rockDrawerEl = makeEl()
      rockDrawerEl.querySelector = (sel: string) => getOrMakeRock(sel)
      rockDrawerEl.querySelectorAll = () => []
      ;(globalThis as unknown as { document: unknown }).document = {
        createElement: () => rockDrawerEl,
        body: { append: () => {}, classList: { add: () => {}, remove: () => {} } },
      }

      const rockCtrl = mountPresetLibrary<ReturnType<typeof defaultPolyCRockSpec>, { marker: string }>({
        scope: 'rock',
        store,
        capture: () => ({
          defaultName: '砂岩阶石',
          kind: 'rock-c2',
          kindLabel: '路线 C2',
          triangles: 230,
          lighting: 'neutral',
          thumbnail: '',
          payload: defaultPolyCRockSpec('sandstone-ledge-c2'),
        }),
        snapshotState: () => ({ marker: 'r' }),
        restoreState: () => {},
        preview: () => {},
        apply: () => {},
        message: vi.fn(),
      })
      rockCtrl.open(false, 'mine')
      getOrMakeRock('#pl-save-new').onclick?.()
      await new Promise(r => setTimeout(r, 10))
      const savedRocks = store.list('rock')
      expect(savedRocks).toHaveLength(1)
      expect(savedRocks[0].ecoCategory).toBe('rock')
      rockCtrl.dispose()
    } finally {
      ;(globalThis as unknown as { window: unknown; document: unknown; requestAnimationFrame: unknown }).window = prevWindow
      ;(globalThis as unknown as { document: unknown }).document = prevDocument
      ;(globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = prevRaf
    }
  })

  it('guards unknown presetIds, partial/malformed TreeSpec/AiSceneSpec/SavedPreset, and classifies wall-host/glb-host + vine scenes as vine only', () => {
    // Unknown runtime presetId never returns undefined
    expect(classifyPresetId('nonexistent-preset' as never)).toBe('forest')
    expect(classifyPresetId('underwater-custom-unknown' as never)).toBe('aquatic')
    expect(classifyPresetId('vine-custom-unknown' as never)).toBe('vine')
    expect(classifyPresetId('toString' as never)).toBe('forest')

    // Partial / legacy TreeSpec, AiSceneSpec, SavedPreset never throw TypeError
    expect(inferTreeEcoCategory({ schemaVersion: 2, kind: 'broadleaf', name: 'legacy', seed: 1 } as never)).toBe('forest')
    expect(inferTreeEcoCategory({ kind: 'conifer' } as never)).toBe('forest')
    expect(inferAiSceneEcoCategory({ schemaVersion: 1, mode: 'ai-blank', name: 'bad', parts: undefined } as never)).toBe('forest')
    expect(inferSavedPresetEcoCategory({ id: 'x', scope: 'ai', payload: {} } as never)).toBe('forest')
    expect(inferSavedPresetEcoCategory({ id: 'y', scope: 'tree', payload: { kind: 'lotus' } } as never)).toBe('aquatic')

    // wall-host + vine scene infers ['vine'] (not ['terrestrial', 'vine'])
    const wallOnlyVine = blankAssemblyScene('墙藤场景')
    wallOnlyVine.items.push(
      createWallHostItem(defaultWallHostSpec(), { id: 'wall-1' }),
      createTreeItem(presetSpec('vine-lush-ivy'), { id: 'vine-1', hostItemId: 'wall-1' }),
    )
    expect(inferAssemblyCaseEcoCategories(wallOnlyVine)).toEqual(['vine'])

    const glbOnlyVine = blankAssemblyScene('GLB藤场景')
    glbOnlyVine.items.push(
      createGlbHostItem({ version: 1, name: 'Pillar', assetKey: 'k1', filename: 'pillar.glb', byteLength: 512 }, { id: 'glb-1' }),
      createTreeItem(presetSpec('vine-mixed-creeper'), { id: 'vine-2', hostItemId: 'glb-1' }),
    )
    expect(inferAssemblyCaseEcoCategories(glbOnlyVine)).toEqual(['vine'])

    // Host-only scene with zero plants falls back cleanly to ['terrestrial']
    const hostOnly = blankAssemblyScene('仅宿主')
    hostOnly.items.push(createWallHostItem(defaultWallHostSpec(), { id: 'wall-only' }))
    expect(inferAssemblyCaseEcoCategories(hostOnly)).toEqual(['terrestrial'])
  })
})
