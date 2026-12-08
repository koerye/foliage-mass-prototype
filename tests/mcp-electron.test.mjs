import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { startAppServer } from '../electron/app-server.mjs'
import { resolveElectronExecutable as resolveDevElectron, resolveViteCommand, waitForUrl } from '../electron/dev-runner.mjs'
import { resolveElectronExecutable as resolveMcpElectron } from '../mcp/server.mjs'
import { executeMcpTool, MCP_SERVER_INSTRUCTIONS, MCP_TOOLS } from '../mcp/tools.mjs'
import { lightingPresets, Viewer } from '../src/viewport'

vi.mock('electron', () => ({
  app: {
    commandLine: { appendSwitch: vi.fn() },
    whenReady: () => new Promise(() => {}),
    on: vi.fn(),
    getVersion: () => '1.0.0-test',
    isPackaged: false,
    getPath: () => os.tmpdir(),
    getAppPath: () => process.cwd(),
    exit: vi.fn(),
    quit: vi.fn(),
  },
  BrowserWindow: class {},
  clipboard: { writeText: vi.fn() },
  dialog: { showMessageBox: vi.fn(), showMessageBoxSync: vi.fn(), showSaveDialog: vi.fn(), showOpenDialog: vi.fn() },
  ipcMain: { handle: vi.fn() },
  Menu: { buildFromTemplate: vi.fn(), setApplicationMenu: vi.fn() },
  screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1480, height: 940 } }) },
  shell: { openExternal: vi.fn(), openPath: vi.fn() },
}))

const electronMain = await import('../electron/main.mjs')

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'veg-electron-mcp-'))
}

describe('Electron Dual-Mode Server & MCP Protocol', () => {
  it('serves static dist, reuses disk persistence APIs, guards bridge auth & handles Streamable HTTP /mcp', async () => {
    const tmp = makeTempDir()
    const distDir = path.join(tmp, 'dist')
    fs.mkdirSync(distDir, { recursive: true })
    fs.writeFileSync(path.join(distDir, 'broadleaf.html'), '<html><body>Vegetation Studio</body></html>', 'utf8')

    const seenCommands = []
    const srv = await startAppServer({
      distDir,
      dataDir: tmp,
      preferredPort: 0,
      appVersion: '1.0.0-test',
      onBridgeCommand: async (action, params) => {
        seenCommands.push({ action, params })
        if (action === 'status') return { ok: true, workbench: 'broadleaf', app: 'vegetation-studio' }
        if (action === 'eval') return { echoed: params.code }
        return { action, ok: true }
      },
    })

    try {
      // 1. Static HTML served cleanly
      const htmlRes = await fetch(`${srv.url}/broadleaf.html`)
      expect(htmlRes.status).toBe(200)
      expect(await htmlRes.text()).toContain('Vegetation Studio')

      // 2. Reused disk persistence (/api/presets & /api/textures) — PUT + application/json only
      const postReject = await fetch(`${srv.url}/api/presets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [] }),
      })
      expect(postReject.status).toBe(405)
      expect(postReject.headers.get('allow')).toBe('GET, PUT')

      const badCtReject = await fetch(`${srv.url}/api/presets`, {
        method: 'PUT',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ items: [] }),
      })
      expect(badCtReject.status).toBe(415)

      const saveRes = await fetch(`${srv.url}/api/presets`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [{ id: 'p1', name: '测试竹子' }] }),
      })
      expect(saveRes.status).toBe(200)
      const loadRes = await fetch(`${srv.url}/api/presets`)
      expect((await loadRes.json()).items[0].name).toBe('测试竹子')

      // 3. Bridge health reports tokenValid accurately; command & /mcp require Bearer token
      const health = await (await fetch(`${srv.url}/mcp-bridge/health`)).json()
      expect(health.ok).toBe(true)
      expect(health.tokenValid).toBe(false)
      const authHealth = await (await fetch(`${srv.url}/mcp-bridge/health`, {
        headers: { Authorization: `Bearer ${srv.token}` },
      })).json()
      expect(authHealth.tokenValid).toBe(true)
      const unauth = await fetch(`${srv.url}/mcp-bridge/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'status' }),
      })
      expect(unauth.status).toBe(401)

      // 4. Streamable HTTP POST /mcp works end-to-end with Bearer token
      const mcpListRes = await fetch(`${srv.url}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${srv.token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      })
      expect(mcpListRes.status).toBe(200)
      const listJson = await mcpListRes.json()
      expect(listJson.result.tools.length).toBe(MCP_TOOLS.length)

      const mcpCallRes = await fetch(`${srv.url}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${srv.token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'studio_status', arguments: {} } }),
      })
      const callJson = await mcpCallRes.json()
      expect(callJson.result.isError).toBe(false)
      expect(JSON.parse(callJson.result.content[0].text).workbench).toBe('broadleaf')
      expect(seenCommands.length).toBeGreaterThanOrEqual(1)
    } finally {
      await srv.close()
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('runs standalone stdio mcp/server.mjs end-to-end (initialize, tools/list, tools/call)', async () => {
    const tmp = makeTempDir()
    const tokenFile = path.join(tmp, '.vegetation_studio_mcp.json')
    const srv = await startAppServer({
      distDir: tmp,
      dataDir: tmp,
      preferredPort: 0,
      appVersion: '1.0.0-test',
      onBridgeCommand: async (action, params) => {
        if (action === 'status') return { ok: true, workbench: 'broadleaf', live: { name: '竹子 · Q版卡通' } }
        if (action === 'eval') return { ok: true, code: params.code }
        return { ok: true, action }
      },
    })
    fs.writeFileSync(tokenFile, JSON.stringify({ bridgeUrl: srv.url, token: srv.token }), 'utf8')

    const serverPath = path.resolve('mcp', 'server.mjs')
    const child = spawn(process.execPath, [serverPath, '--token-file', tokenFile, '--no-autolaunch'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    const replies = []
    let buf = ''
    child.stdout.on('data', chunk => {
      buf += chunk.toString('utf8')
      let nl
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (line) replies.push(JSON.parse(line))
      }
    })

    const waitReply = id => new Promise((resolve, reject) => {
      const deadline = Date.now() + 8000
      const poll = () => {
        const hit = replies.find(r => r.id === id)
        if (hit) return resolve(hit)
        if (Date.now() > deadline) return reject(new Error(`Timeout waiting for MCP reply id=${id}`))
        setTimeout(poll, 20)
      }
      poll()
    })

    try {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }) + '\n')
      const initR = await waitReply(1)
      expect(initR.result.serverInfo.name).toBe('vegetation-studio')
      expect(initR.result.instructions).toContain('vegetation-studio-asset-pipeline')
      expect(initR.result.instructions).toContain('G0')
      expect(initR.result.instructions).toContain('G5')

      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n')
      const listR = await waitReply(2)
      expect(listR.result.tools.map(t => t.name)).toContain('tree_load_preset')
      expect(listR.result.tools.map(t => t.name)).toContain('scene_add_item')
      expect(listR.result.tools.map(t => t.name)).toContain('studio_screenshot')

      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'studio_status', arguments: {} } }) + '\n')
      const callR = await waitReply(3)
      expect(callR.result.isError).toBe(false)
      expect(JSON.parse(callR.result.content[0].text).live.name).toBe('竹子 · Q版卡通')
    } finally {
      child.kill()
      await srv.close()
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('returns HTTP 400 on malformed URI (GET /%) and stays alive for subsequent GET /', async () => {
    const tmp = makeTempDir()
    const distDir = path.join(tmp, 'dist')
    fs.mkdirSync(distDir, { recursive: true })
    fs.writeFileSync(path.join(distDir, 'broadleaf.html'), '<html><body>Alive Studio</body></html>', 'utf8')

    const srv = await startAppServer({
      distDir,
      dataDir: tmp,
      preferredPort: 0,
      appVersion: '1.0.0-test',
      onBridgeCommand: async () => ({ ok: true }),
    })

    try {
      const bad1 = await fetch(`${srv.url}/%`)
      expect(bad1.status).toBe(400)
      expect(bad1.headers.get('content-type') || '').toContain('text/plain')

      const bad2 = await fetch(`${srv.url}/%E0%A4%A`)
      expect(bad2.status).toBe(400)

      const badNull = await fetch(`${srv.url}/broadleaf%00.html`)
      expect(badNull.status).toBe(400)

      const okRes = await fetch(`${srv.url}/`)
      expect(okRes.status).toBe(200)
      expect(await okRes.text()).toContain('Alive Studio')
    } finally {
      await srv.close()
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('enforces exact MCP lighting & scene_set_reference enums and Viewer.setLighting unknown fallback', () => {
    const expectedLighting = ['neutral', 'ghibli', 'sakura', 'forest', 'celestial', 'underwater']
    const treeLightingTool = MCP_TOOLS.find(t => t.name === 'tree_set_camera_lighting')
    const rockTool = MCP_TOOLS.find(t => t.name === 'rock_control')
    const refTool = MCP_TOOLS.find(t => t.name === 'scene_set_reference')

    expect(treeLightingTool?.inputSchema.properties.lighting.enum).toEqual(expectedLighting)
    expect(treeLightingTool?.description).not.toContain('studio/')
    expect(rockTool?.inputSchema.properties.lighting.enum).toEqual(expectedLighting)
    expect(refTool?.inputSchema.properties.mode.enum).toEqual(['off', 'pip', 'wipe', 'overlay', 'split'])

    // Viewer.setLighting must never throw TypeError on unknown or prototype preset keys
    const fakeViewer = {
      lighting: 'ghibli',
      shownHeight: 6,
      scene: { background: null },
      key: { color: { set: vi.fn() }, intensity: 0, position: { set: vi.fn() }, shadow: { camera: { updateProjectionMatrix: vi.fn() } } },
      fill: { color: { set: vi.fn() }, intensity: 0 },
      hemi: { color: { set: vi.fn() }, groundColor: { set: vi.fn() }, intensity: 0 },
      floorMat: { color: { set: vi.fn() }, opacity: 0 },
      renderer: { toneMappingExposure: 1, shadowMap: { needsUpdate: false } },
      animLighting: Viewer.prototype['animLighting'],
    }
    expect(() => Viewer.prototype.setLighting.call(fakeViewer, 'studio')).not.toThrow()
    expect(fakeViewer.lighting).toBe('neutral')
    expect(fakeViewer.scene.background.getHexString()).toBe(lightingPresets.neutral.bg.slice(1).toLowerCase())

    expect(() => Viewer.prototype.setLighting.call(fakeViewer, 'toString')).not.toThrow()
    expect(fakeViewer.lighting).toBe('neutral')
  })

  it('awaits lazy textureStore.ensureLoaded() in texture_list, texture_apply, and texture_editor_open', async () => {
    let loaded = false
    let editorGraph = { name: 'stale-graph', targetSlot: 'leaf', nodes: [] }
    const savedItems = [
      { id: 'tex-bark-1', name: '古木树皮', category: 'bark', targetSlot: 'bark', resolution: 512, updatedAt: '2026-11-25T00:00:00Z' },
    ]
    const mockWindow = {
      __studio: {
        textures: {
          store: {
            ready: vi.fn(async () => { /* lazy summary-only ready does NOT populate items */ }),
            ensureLoaded: vi.fn(async () => {
              await new Promise(r => setTimeout(r, 10))
              loaded = true
            }),
            list: () => (loaded ? savedItems : []),
          },
          agent: {
            getSchema: () => ({ templates: [{ id: 'tpl-bark', name: '树皮模板' }] }),
          },
          library: {
            applySavedById: vi.fn(async id => loaded && savedItems.some(t => t.id === id)),
          },
          openEditor: vi.fn(async slot => {
            await new Promise(r => setTimeout(r, 10))
            editorGraph = { name: `loaded-${slot}`, targetSlot: slot, nodes: [{ id: 'n1' }] }
          }),
          closeEditor: vi.fn(),
          editor: {
            getGraph: () => editorGraph,
          },
        },
      },
    }

    const runInMockWindow = async (action, params) => {
      if (action === 'status') return { ok: true, workbench: 'broadleaf' }
      if (action === 'eval') {
        const fn = new Function('window', `return (${params.code});`)
        return await fn(mockWindow)
      }
      return { ok: true }
    }

    const listed = await executeMcpTool('texture_list', {}, runInMockWindow)
    expect(mockWindow.__studio.textures.store.ensureLoaded).toHaveBeenCalledTimes(1)
    expect(listed.saved).toHaveLength(1)
    expect(listed.saved[0].id).toBe('tex-bark-1')

    loaded = false
    const applied = await executeMcpTool('texture_apply', { savedId: 'tex-bark-1' }, runInMockWindow)
    expect(mockWindow.__studio.textures.store.ensureLoaded).toHaveBeenCalledTimes(2)
    expect(applied).toEqual({ ok: true, kind: 'saved', id: 'tex-bark-1' })

    loaded = false
    const opened = await executeMcpTool('texture_editor_open', { open: true, slot: 'bark' }, runInMockWindow)
    expect(mockWindow.__studio.textures.store.ensureLoaded).toHaveBeenCalledTimes(3)
    expect(mockWindow.__studio.textures.openEditor).toHaveBeenCalledWith('bark')
    expect(opened.open).toBe(true)
    expect(opened.graph.name).toBe('loaded-bark')
    expect(opened.graph.targetSlot).toBe('bark')
  })

  it('wires ai.html / rock.html snapshotCanvas hooks, strict origin/external URL checks, sandbox, and file boundaries', () => {
    // 1. Canvas snapshot hook prefers __studio / __aiStudio / __rockStudio / __sceneStudio before raw canvas
    const evalSnapshot = mockWin => {
      const fn = new Function('window', 'document', `return (${electronMain.CANVAS_SNAPSHOT_SCRIPT});`)
      return fn(mockWin, { querySelector: () => ({ toDataURL: () => 'data:image/png;base64,RAW_FALLBACK' }) })
    }
    expect(evalSnapshot({ __aiStudio: { snapshotCanvas: () => 'data:image/png;base64,AI_PNG' } })).toBe('data:image/png;base64,AI_PNG')
    expect(evalSnapshot({ __rockStudio: { snapshotCanvas: () => 'data:image/png;base64,ROCK_PNG' } })).toBe('data:image/png;base64,ROCK_PNG')
    expect(evalSnapshot({ __studio: { snapshotCanvas: () => 'data:image/png;base64,TREE_PNG' } })).toBe('data:image/png;base64,TREE_PNG')
    expect(evalSnapshot({ __sceneStudio: { snapshot: () => 'data:image/png;base64,SCENE_PNG' } })).toBe('data:image/png;base64,SCENE_PNG')

    // Confirm rock & ai studio source files expose snapshotCanvas
    const rockSrc = fs.readFileSync(path.resolve('src', 'rock', 'main.ts'), 'utf8')
    const aiSrc = fs.readFileSync(path.resolve('src', 'ai', 'main.ts'), 'utf8')
    const mainSrc = fs.readFileSync(path.resolve('electron', 'main.mjs'), 'utf8')
    expect(rockSrc).toContain('snapshotCanvas:')
    expect(aiSrc).toContain('snapshotCanvas:')
    expect(mainSrc).toContain('sandbox: true')
    expect(mainSrc).not.toContain('sandbox: false')

    // 2. Strict origin comparison & safe external URL protocol guard
    const base = 'http://127.0.0.1:5867'
    expect(electronMain.classifyWindowOpenUrl('http://127.0.0.1:5867/scene.html?x=1', base)).toEqual({
      kind: 'internal',
      route: '/scene.html?x=1',
    })
    expect(electronMain.classifyWindowOpenUrl('http://127.0.0.1:58670/scene.html', base).kind).toBe('external')
    expect(electronMain.classifyWindowOpenUrl('http://127.0.0.1:5867@evil.com/scene.html', base).kind).toBe('external')
    expect(electronMain.classifyWindowOpenUrl('http://127.0.0.1:5867.evil.com/scene.html', base).kind).toBe('deny')
    expect(electronMain.classifyWindowOpenUrl('https://example.com/help', base)).toEqual({
      kind: 'external',
      url: 'https://example.com/help',
    })
    expect(electronMain.classifyWindowOpenUrl('file:///C:/Windows/System32/cmd.exe', base)).toEqual({ kind: 'deny' })
    expect(electronMain.classifyWindowOpenUrl('javascript:alert(1)', base)).toEqual({ kind: 'deny' })
    expect(electronMain.classifyWindowOpenUrl('cmd://calc', base)).toEqual({ kind: 'deny' })
    expect(electronMain.classifyWindowOpenUrl('not a valid url', base)).toEqual({ kind: 'deny' })

    // 3. outputPath extension guards & defaultName basename sanitization
    expect(electronMain.validateOutputPath('C:/tmp/shot.png', electronMain.ALLOWED_SCREENSHOT_EXTS)).toMatch(/shot\.png$/i)
    expect(electronMain.validateOutputPath('C:/tmp/shot.webp', electronMain.ALLOWED_SCREENSHOT_EXTS)).toMatch(/shot\.webp$/i)
    expect(() => electronMain.validateOutputPath('C:/tmp/evil.exe', electronMain.ALLOWED_SCREENSHOT_EXTS)).toThrow(/Disallowed/)
    expect(() => electronMain.validateOutputPath('C:/tmp/model.glb', electronMain.ALLOWED_SCREENSHOT_EXTS)).toThrow(/Disallowed/)
    expect(electronMain.validateOutputPath('C:/tmp/tree.glb', electronMain.ALLOWED_EXPORT_EXTS)).toMatch(/tree\.glb$/i)
    expect(electronMain.validateOutputPath('C:/tmp/spec.json', electronMain.ALLOWED_EXPORT_EXTS)).toMatch(/spec\.json$/i)
    expect(() => electronMain.validateOutputPath('C:/tmp/run.bat', electronMain.ALLOWED_EXPORT_EXTS)).toThrow(/Disallowed/)
    expect(() => electronMain.validateOutputPath('C:/tmp/noext', electronMain.ALLOWED_EXPORT_EXTS)).toThrow(/Disallowed/)

    expect(electronMain.sanitizeDefaultFilename('../../Desktop/model.glb', 'export.glb')).toBe('model.glb')
    expect(electronMain.sanitizeDefaultFilename('..\\..\\evil.json', 'export.json')).toBe('evil.json')
    expect(electronMain.sanitizeDefaultFilename('..', 'export.glb')).toBe('export.glb')
  })

  it('validates local reference image extensions, awaits openInTreeStudio, and avoids shell:true on spaced paths', async () => {
    const tmp = makeTempDir()
    try {
      const dummyBridge = vi.fn(async (action, params) => {
        if (action === 'status') return { ok: true, workbench: 'scene' }
        if (action === 'eval') {
          const mockWin = {
            __sceneStudio: {
              openInTreeStudio: vi.fn(async () => {
                await new Promise(r => setTimeout(r, 10))
                return true
              }),
              setReferenceImage: vi.fn(),
              getReference: vi.fn(() => ({ mode: 'pip', name: 'ref.png' })),
            },
          }
          const fn = new Function('window', `return (${params.code});`)
          return await fn(mockWin)
        }
        return { ok: true }
      })

      // Non-image local files and unsafe URI schemes must be rejected before reading disk
      const secretFile = path.join(tmp, 'secret.json')
      fs.writeFileSync(secretFile, '{"secret":true}', 'utf8')
      await expect(executeMcpTool('scene_set_reference', { imagePath: secretFile }, dummyBridge)).rejects.toThrow(/Disallowed/)
      await expect(executeMcpTool('scene_set_reference', { imagePath: 'file:///C:/secret.png' }, dummyBridge)).rejects.toThrow(/Disallowed/)
      await expect(executeMcpTool('studio_screenshot', { outputPath: path.join(tmp, 'bad.cmd') }, dummyBridge)).rejects.toThrow(/Disallowed/)
      await expect(executeMcpTool('tree_export_glb', { outputPath: path.join(tmp, 'bad.exe') }, dummyBridge)).rejects.toThrow(/Disallowed/)

      // Valid local image succeeds with real RefCompareMode
      const validPng = path.join(tmp, 'ref.png')
      fs.writeFileSync(validPng, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
      const refRes = await executeMcpTool('scene_set_reference', { imagePath: validPng, mode: 'pip' }, dummyBridge)
      expect(refRes.mode).toBe('pip')

      // scene_update_item awaits async openInTreeStudio(id)
      const openRes = await executeMcpTool('scene_update_item', { id: 'tree-1', openInTreeStudio: true }, dummyBridge)
      expect(openRes).toEqual({ openedInTreeStudio: 'tree-1', ok: true })

      // Spaced Windows project path resolves directly to node/exe without .cmd or shell: true
      const spacedRoot = path.join(tmp, 'My Vegetation Studio (v2)')
      fs.mkdirSync(path.join(spacedRoot, 'node_modules', 'vite', 'bin'), { recursive: true })
      fs.writeFileSync(path.join(spacedRoot, 'node_modules', 'vite', 'bin', 'vite.js'), '// mock vite\n')
      fs.mkdirSync(path.join(spacedRoot, 'node_modules', 'electron', 'dist'), { recursive: true })
      const exeName = process.platform === 'win32' ? 'electron.exe' : 'electron'
      fs.writeFileSync(path.join(spacedRoot, 'node_modules', 'electron', 'path.txt'), exeName)
      fs.writeFileSync(path.join(spacedRoot, 'node_modules', 'electron', 'dist', exeName), 'stub')

      const viteLaunch = resolveViteCommand(spacedRoot)
      expect(viteLaunch.command).toBe(process.execPath)
      expect(viteLaunch.argsPrefix[0]).toContain('My Vegetation Studio (v2)')

      const devElec = resolveDevElectron(spacedRoot)
      const mcpElec = resolveMcpElectron(spacedRoot)
      expect(devElec.command).toMatch(/electron(\.exe)?$/i)
      expect(devElec.command).not.toMatch(/\.cmd$/i)
      expect(mcpElec?.command).toBe(devElec.command)

      // waitForUrl fails fast when child exits early instead of hanging until timeout
      const dyingChild = spawn(process.execPath, ['-e', 'process.exit(2)'], { stdio: 'ignore', shell: false })
      const t0 = Date.now()
      await expect(waitForUrl('http://127.0.0.1:1', dyingChild, 15000)).rejects.toThrow(/exited early/)
      expect(Date.now() - t0).toBeLessThan(5000)

      // Verify neither launcher uses shell: true
      const devRunnerSrc = fs.readFileSync(path.resolve('electron', 'dev-runner.mjs'), 'utf8')
      const mcpServerSrc = fs.readFileSync(path.resolve('mcp', 'server.mjs'), 'utf8')
      expect(devRunnerSrc).not.toMatch(/shell:\s*(true|process\.platform)/)
      expect(mcpServerSrc).not.toMatch(/shell:\s*(true|process\.platform)/)

      // M4b vine & showcase MCP tool schema + bridge dispatch parity
      const treeLoadTool = MCP_TOOLS.find(t => t.name === 'tree_load_preset')
      const treeSetTool = MCP_TOOLS.find(t => t.name === 'tree_set_params')
      const sceneLoadTool = MCP_TOOLS.find(t => t.name === 'scene_load_case')
      const sceneAddTool = MCP_TOOLS.find(t => t.name === 'scene_add_item')
      const sceneInspectTool = MCP_TOOLS.find(t => t.name === 'scene_inspect')
      expect(treeLoadTool.description).toContain('vine-lush-ivy')
      expect(treeSetTool.description).toContain('vine.leafSparsity')
      expect(sceneLoadTool.description).toContain('vine-tree')
      expect(sceneLoadTool.description).toContain('vine-rock')
      expect(sceneLoadTool.description).toContain('vine-wall')
      expect(sceneAddTool.inputSchema.properties.presetId.description).toContain('wall-host')
      expect(sceneAddTool.inputSchema.properties.hostItemId).toBeDefined()
      expect(sceneInspectTool.description).toContain('hostItemId')

      const loadCaseSpy = vi.fn(async () => {})
      const addPresetSpy = vi.fn(async () => 'item_vine_1')
      const setItemHostSpy = vi.fn(async () => true)
      const loadTreePresetSpy = vi.fn(async () => {})
      const vineBridge = vi.fn(async (action, params) => {
        if (action === 'status') return { ok: true, workbench: 'broadleaf' }
        if (action === 'eval') {
          const mockWin = {
            __studio: {
              loadPreset: loadTreePresetSpy,
              spec: { name: 'Lush Ivy', kind: 'vine', seed: 4101 },
              stats: { triangles: 640 },
            },
            __sceneStudio: {
              loadCase: loadCaseSpy,
              addPreset: addPresetSpy,
              setItemHost: setItemHostSpy,
              stats: () => ({ itemCount: 2, triangles: 980 }),
              scene: {
                name: 'Vine Wall',
                backdrop: 'meadow',
                wind: false,
                ground: {},
                items: [
                  { id: 'host-wall-1', name: 'Wall', kind: 'wall-host', category: 'scene', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], visible: true },
                  { id: 'item_vine_1', name: 'Vine', kind: 'tree', category: 'vine', hostItemId: 'host-wall-1', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], visible: true },
                ],
              },
              rvt: { get: () => ({ mode: 'off' }) },
              getReference: () => null,
            },
          }
          const fn = new Function('window', `return (${params.code});`)
          return await fn(mockWin)
        }
        return { ok: true }
      })

      await executeMcpTool('tree_load_preset', { presetId: 'vine-lush-ivy', seed: 4101 }, vineBridge)
      expect(loadTreePresetSpy).toHaveBeenCalledWith('vine-lush-ivy', 4101)

      await executeMcpTool('scene_load_case', { caseId: 'vine-wall' }, vineBridge)
      expect(loadCaseSpy).toHaveBeenCalledWith('vine-wall')

      await executeMcpTool('scene_add_item', {
        presetId: 'vine-lush-ivy',
        hostItemId: 'host-wall-1',
      }, vineBridge)
      expect(addPresetSpy).toHaveBeenCalledWith('vine-lush-ivy', undefined)
      expect(setItemHostSpy).toHaveBeenCalledWith('item_vine_1', 'host-wall-1')

      const inspected = await executeMcpTool('scene_inspect', {}, vineBridge)
      expect(inspected.items.find(i => i.id === 'item_vine_1')?.hostItemId).toBe('host-wall-1')

      // Negative validation checks in mcp/tools.mjs
      for (const badSeed of ['abc', null, '', '   ', true, false, [], [1], 1.5]) {
        await expect(executeMcpTool('tree_load_preset', { presetId: 'vine-lush-ivy', seed: badSeed }, vineBridge))
          .rejects.toThrow(/Invalid seed/)
      }
      await expect(executeMcpTool('tree_set_params', { params: ['bad'] }, vineBridge))
        .rejects.toThrow(/plain object/)

      const statefulItems = [{ id: 'vine-1' }]
      let selectedMockId = null
      const badCaseBridge = vi.fn(async (action, params) => {
        if (action === 'status') return { ok: true, workbench: 'scene' }
        if (action === 'eval') {
          const mockWin = {
            __sceneStudio: {
              loadCase: async () => false,
              addPreset: async () => {
                statefulItems.push({ id: 'item_vine_2' })
                return 'item_vine_2'
              },
              setItemHost: async () => false,
              select: vi.fn(id => { selectedMockId = id }),
              deleteSelected: vi.fn(() => {
                const i = statefulItems.findIndex(x => x.id === selectedMockId)
                if (i >= 0) statefulItems.splice(i, 1)
              }),
              stats: () => ({ itemCount: statefulItems.length, triangles: 100 }),
              scene: { items: statefulItems },
            },
          }
          const fn = new Function('window', `return (${params.code});`)
          return await fn(mockWin)
        }
        return { ok: true }
      })
      await expect(executeMcpTool('scene_load_case', { caseId: 'unknown-case' }, badCaseBridge))
        .rejects.toThrow(/Unknown scene case ID/)
      await expect(executeMcpTool('scene_add_item', { presetId: 'vine-lush-ivy', hostItemId: 'bad-host' }, badCaseBridge))
        .rejects.toThrow(/hostItemId/)
      expect(statefulItems).toEqual([{ id: 'vine-1' }])
      await expect(executeMcpTool('scene_update_item', { id: 'nonexistent', delete: true }, badCaseBridge))
        .rejects.toThrow(/Unknown scene item ID/)
      await expect(executeMcpTool('scene_update_item', { id: 'vine-1', hostItemId: 'bad-host' }, badCaseBridge))
        .rejects.toThrow(/hostItemId/)
      await expect(executeMcpTool('scene_update_item', { id: 'vine-1', position: [1, 2] }, badCaseBridge))
        .rejects.toThrow(/Invalid position/)
      await expect(executeMcpTool('scene_update_item', { id: 'vine-1', position: [Number.NaN, 0, 0] }, badCaseBridge))
        .rejects.toThrow(/Invalid position/)
      await expect(executeMcpTool('scene_add_item', { presetId: 'vine-lush-ivy', rotation: [0, 1] }, badCaseBridge))
        .rejects.toThrow(/Invalid rotation/)
      await expect(executeMcpTool('scene_update_item', { id: 'vine-1', scale: [1, Number.POSITIVE_INFINITY, 1] }, badCaseBridge))
        .rejects.toThrow(/Invalid scale/)
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('guards Chromium unsafe ports (4190, 6000), invalid/NaN preferredPort, and throws after 10 unsafe ephemeral retries', async () => {
    const tmp = makeTempDir()
    try {
      for (const badPort of [4190, 6000, Number.NaN, -1, 70000]) {
        const srv = await startAppServer({
          distDir: tmp,
          dataDir: tmp,
          preferredPort: badPort,
          appVersion: '1.0.0-test',
          onBridgeCommand: async () => ({ ok: true }),
        })
        try {
          expect(srv.port).not.toBe(4190)
          expect(srv.port).not.toBe(6000)
          expect(srv.port).toBeGreaterThan(0)
          expect(srv.port).toBeLessThanOrEqual(65535)
        } finally {
          await srv.close()
        }
      }

      // Mock net.Server.prototype.listen/address/close so every ephemeral bind yields unsafe port 6000
      let listenCalls = 0
      const listenSpy = vi.spyOn(net.Server.prototype, 'listen').mockImplementation(function (..._args) {
        listenCalls++
        queueMicrotask(() => this.emit('listening'))
        return this
      })
      const addrSpy = vi.spyOn(net.Server.prototype, 'address').mockImplementation(() => ({
        address: '127.0.0.1',
        family: 'IPv4',
        port: 6000,
      }))
      const closeSpy = vi.spyOn(net.Server.prototype, 'close').mockImplementation(function (cb) {
        if (typeof cb === 'function') queueMicrotask(() => cb())
        return this
      })
      try {
        await expect(startAppServer({
          distDir: tmp,
          dataDir: tmp,
          preferredPort: 0,
          appVersion: '1.0.0-test',
          onBridgeCommand: async () => ({ ok: true }),
        })).rejects.toThrow(/Chromium-safe/)
        expect(listenCalls).toBe(10)
      } finally {
        listenSpy.mockRestore()
        addrSpy.mockRestore()
        closeSpy.mockRestore()
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('registers & dispatches Agent growth MCP tools (tree_growth_control, scene_growth_control, animated GLB exports)', async () => {
    const toolNames = MCP_TOOLS.map(t => t.name)
    expect(toolNames).toContain('tree_growth_control')
    expect(toolNames).toContain('scene_growth_control')

    const treeExportTool = MCP_TOOLS.find(t => t.name === 'tree_export_glb')
    const sceneExportTool = MCP_TOOLS.find(t => t.name === 'scene_export_glb')
    expect(treeExportTool?.inputSchema.properties.exportGrowthAnimation.type).toBe('boolean')
    expect(treeExportTool?.inputSchema.properties.growthKeyframes.type).toBe('integer')
    expect(sceneExportTool?.inputSchema.properties.exportGrowthAnimation.type).toBe('boolean')
    expect(sceneExportTool?.inputSchema.properties.staggerMode.enum).toEqual(['radial-wave', 'eco-layers', 'random-pop', 'sync'])

    let currentWorkbench = 'broadleaf'
    const lastExportOpts = {}
    const mockWin = {
      __studio: {
        growthControl: vi.fn(cmd => ({
          open: cmd.action !== 'close',
          progress: cmd.progress ?? 0.42,
          preset: cmd.preset ?? 'bouncy-build',
          probe: cmd.action === 'probe' ? { invariants: { nanCount: 0, restMaxResidual: 0 } } : undefined,
        })),
        exportGlbBase64: vi.fn(async opts => {
          lastExportOpts.tree = opts
          return { filename: 'sakura-merged-growth.glb', base64: 'Z2xi', bytes: 3 }
        }),
      },
      __sceneStudio: {
        growthControl: vi.fn(cmd => ({
          open: true,
          staggerMode: cmd.staggerMode ?? 'radial-wave',
          plantCount: 5,
          probe: cmd.action === 'probe' ? { invariants: { nanCount: 0, restMaxResidual: 0 } } : undefined,
        })),
        exportGlbBase64: vi.fn(async opts => {
          lastExportOpts.scene = opts
          return { filename: 'meadow-merged-growth.glb', base64: 'Z2xi', bytes: 3 }
        }),
      },
    }

    const bridgeCall = async (action, params) => {
      if (action === 'status') return { workbench: currentWorkbench }
      if (action === 'switch') { currentWorkbench = params.workbench; return { workbench: currentWorkbench } }
      if (action === 'writeExportFile') return { savedPath: params.outputPath || params.defaultFilename, bytes: 3 }
      if (action === 'eval') {
        const fn = new Function('window', `return ${params.code}`)
        return await fn(mockWin)
      }
      throw new Error(`Unexpected action: ${action}`)
    }

    const treeProbe = await executeMcpTool('tree_growth_control', {
      action: 'probe',
      preset: 'magic-pop',
      params: { overshoot: 0.45 },
      probeSamples: 11,
    }, bridgeCall)
    expect(treeProbe.probe.invariants.nanCount).toBe(0)
    expect(mockWin.__studio.growthControl).toHaveBeenCalledWith({
      action: 'probe',
      preset: 'magic-pop',
      params: { overshoot: 0.45 },
      probeSamples: 11,
    })

    const treeExp = await executeMcpTool('tree_export_glb', {
      exportGrowthAnimation: true,
      growthKeyframes: 16,
      growthAdaptiveKeyframes: true,
      growthPreset: 'spring-bloom',
      growthParams: { duration: 2.4 },
    }, bridgeCall)
    expect(treeExp.savedPath).toBe('sakura-merged-growth.glb')
    expect(lastExportOpts.tree.exportGrowthAnimation).toBe(true)
    expect(lastExportOpts.tree.growthKeyframes).toBe(16)
    expect(lastExportOpts.tree.growthAdaptiveKeyframes).toBe(true)
    expect(lastExportOpts.tree.growthSpec).toEqual({ preset: 'spring-bloom', duration: 2.4 })

    const sceneProbe = await executeMcpTool('scene_growth_control', {
      action: 'probe',
      staggerMode: 'eco-layers',
      staggerSpread: 0.52,
      includeGrass: true,
    }, bridgeCall)
    expect(currentWorkbench).toBe('scene')
    expect(sceneProbe.staggerMode).toBe('eco-layers')
    expect(sceneProbe.probe.invariants.restMaxResidual).toBe(0)

    const sceneExp = await executeMcpTool('scene_export_glb', {
      exportGrowthAnimation: true,
      growthKeyframes: 12,
      staggerMode: 'radial-wave',
      staggerSpread: 0.48,
      includeGrass: false,
    }, bridgeCall)
    expect(sceneExp.savedPath).toBe('meadow-merged-growth.glb')
    expect(lastExportOpts.scene.exportGrowthAnimation).toBe(true)
    expect(lastExportOpts.scene.sceneGrowthConfig).toEqual({
      staggerMode: 'radial-wave',
      staggerSpread: 0.48,
      includeGrass: false,
    })

    // Farm stage seek & UE5 multi-clip FBX export via MCP
    await executeMcpTool('tree_growth_control', {
      action: 'seek',
      stage: 'flowering',
      probeStages: true,
    }, bridgeCall)
    expect(mockWin.__studio.growthControl).toHaveBeenCalledWith({
      action: 'seek',
      stage: 'flowering',
      probeStages: true,
    })

    await executeMcpTool('tree_export_glb', {
      exportFormat: 'fbx',
      stageExportMode: 'multi-clip',
      growthPreset: 'farm-stages',
    }, bridgeCall)
    expect(lastExportOpts.tree.exportFormat).toBe('fbx')
    expect(lastExportOpts.tree.stageExportMode).toBe('multi-clip')
    expect(lastExportOpts.tree.exportGrowthAnimation).toBe(true)

    // Mandatory Default Growth Animation Rule (Gate G6):
    // 1) MCP handshake instructions explicitly mandate growth animation on all trees & crops
    expect(MCP_SERVER_INSTRUCTIONS).toContain('G6 MANDATORY GROWTH ANIMATION ON ALL TREES & CROPS')
    const clayExportTool = MCP_TOOLS.find(t => t.name === 'clay_export_glb')
    expect(treeExportTool?.inputSchema.properties.exportGrowthAnimation.default).toBe(true)
    expect(sceneExportTool?.inputSchema.properties.exportGrowthAnimation.default).toBe(true)
    expect(clayExportTool?.inputSchema.properties.exportGrowthAnimation.default).toBe(true)

    // 2) Calling tree_export_glb / scene_export_glb / clay_export_glb with ZERO growth args exports growth animation by default!
    mockWin.__studio.spec = { name: '樱花树', kind: 'broadleaf', seed: 101 }
    await executeMcpTool('tree_export_glb', {}, bridgeCall)
    expect(lastExportOpts.tree.exportGrowthAnimation).toBe(true)
    expect(lastExportOpts.tree.stageExportMode).toBeUndefined()

    // 3) When active plant is a Farm Crop (kind === 'crop'), zero-arg tree_export_glb auto-promotes to 6-clip 'multi-clip' + 'farm-stages'!
    mockWin.__studio.spec = { name: '番茄', kind: 'crop', seed: 202 }
    await executeMcpTool('tree_export_glb', {}, bridgeCall)
    expect(lastExportOpts.tree.exportGrowthAnimation).toBe(true)
    expect(lastExportOpts.tree.stageExportMode).toBe('multi-clip')
    expect(lastExportOpts.tree.growthSpec).toEqual({ preset: 'farm-stages' })

    // 4) Explicit opt-out (exportGrowthAnimation: false or stageExportMode: 'static-stage') is still respected
    await executeMcpTool('tree_export_glb', { exportGrowthAnimation: false }, bridgeCall)
    expect(lastExportOpts.tree.exportGrowthAnimation).toBeUndefined()

    // 5) Zero-arg scene_export_glb and clay_export_glb also bake growth animation by default
    await executeMcpTool('scene_export_glb', {}, bridgeCall)
    expect(lastExportOpts.scene.exportGrowthAnimation).toBe(true)

    mockWin.__clayStudio = {
      getSpec: () => ({ mode: 'preset', archetype: 'clay-oak', seed: 77 }),
      exportGlbBase64: vi.fn(async opts => {
        lastExportOpts.clay = opts
        return 'Z2xi'
      }),
    }
    const clayExp = await executeMcpTool('clay_export_glb', {}, bridgeCall)
    expect(lastExportOpts.clay.exportGrowthAnimation).toBe(true)
    expect(lastExportOpts.clay.growthKeyframes).toBe(12)
    expect(clayExp.savedPath).toContain('-growth.glb')
  })
})
