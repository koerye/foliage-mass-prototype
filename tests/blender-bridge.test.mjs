import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { DataTexture, RGBAFormat, SRGBColorSpace, Texture } from 'three'
import { afterEach, describe, expect, it } from 'vitest'
import { startAppServer } from '../electron/app-server.mjs'
import {
  attachBlenderBridgeMiddleware,
  buildBlenderLaunchArgs,
  resolveAddonPath,
} from '../scripts/blender-bridge-plugin.mjs'
import { exportSplitGltfBundle } from '../src/export-glb'
import { extractBlenderLookdevProfile } from '../src/studio/blender-bridge'
import { buildTree } from '../src/tree/assemble'
import { presetSpec } from '../src/tree/spec'

const cleanups = []

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()
    try { await fn() } catch {}
  }
})

function makeTempDir(prefix = 'veg-blender-bridge-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function createMiddlewareServer(dataDir, options = {}) {
  const handlers = []
  const middlewares = {
    use(prefix, fn) {
      handlers.push({ prefix, fn })
    },
  }
  attachBlenderBridgeMiddleware(middlewares, dataDir, {
    projectRoot: process.cwd(),
    ...options,
  })
  const server = http.createServer((req, res) => {
    const rawUrl = req.url || '/'
    const matched = handlers.find(h => rawUrl === h.prefix || rawUrl.startsWith(h.prefix + '/') || rawUrl.startsWith(h.prefix + '?'))
    if (!matched) {
      res.statusCode = 404
      res.end('Not Found')
      return
    }
    const origUrl = req.url
    req.url = rawUrl.slice(matched.prefix.length) || '/'
    matched.fn(req, res, () => {
      req.url = origUrl
      res.statusCode = 404
      res.end('Not Found')
    })
  })
  return new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      cleanups.push(() => new Promise(r => server.close(() => r())))
      resolve({ url: `http://127.0.0.1:${port}`, port, server })
    })
    server.on('error', reject)
  })
}

function createMockBlenderServer() {
  const receivedImports = []
  const server = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0]
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    if (req.method === 'GET' && urlPath === '/health') {
      res.end(JSON.stringify({
        ok: true,
        app: 'blender',
        bridgeVersion: '1.0.0',
        blenderVersion: '4.2.0',
        port: server.address().port,
        lastAsset: receivedImports[receivedImports.length - 1]?.name || '',
        importCount: receivedImports.length,
      }))
      return
    }
    if (req.method === 'POST' && urlPath === '/import') {
      const chunks = []
      req.on('data', c => chunks.push(c))
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        receivedImports.push(body)
        res.end(JSON.stringify({
          ok: true,
          app: 'blender',
          blenderVersion: '4.2.0',
          assetName: body.name,
          collection: body.collection,
          replaced: receivedImports.length > 1,
          objectCount: 1,
          meshCount: 1,
          triangles: 1248,
          materials: ['Trunk', 'Leaf'],
          importedObjects: [body.name],
        }))
      })
      return
    }
    res.statusCode = 404
    res.end(JSON.stringify({ ok: false, error: 'not found' }))
  })
  return new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port
      cleanups.push(() => new Promise(r => server.close(() => r())))
      resolve({ port, receivedImports, server })
    })
    server.on('error', reject)
  })
}

describe('Blender Bridge Backend & Security', () => {
  it('enforces loopback Origin, Content-Type, safe blender executable path, and path containment', async () => {
    const tmp = makeTempDir()
    const srv = await createMiddlewareServer(tmp)

    // 1. Cross-origin blocked on GET & POST
    const crossGet = await fetch(`${srv.url}/api/blender-bridge/status`, {
      headers: { Origin: 'https://evil.example' },
    })
    expect(crossGet.status).toBe(403)

    const crossPost = await fetch(`${srv.url}/api/blender-bridge/send`, {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(crossPost.status).toBe(403)

    // 2. Missing/wrong Content-Type rejected with 415
    const badCt = await fetch(`${srv.url}/api/blender-bridge/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ port: 27895 }),
    })
    expect(badCt.status).toBe(415)

    // 3. Disallowed executable name (e.g. non-blender binary) rejected
    const fakeNonBlender = path.join(tmp, 'not-a-blender.exe')
    fs.writeFileSync(fakeNonBlender, 'MZ', 'utf8')
    const badBin = await fetch(`${srv.url}/api/blender-bridge/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ blenderPath: fakeNonBlender }),
    })
    expect(badBin.status).toBe(400)

    // 3b. Invalid renderMode rejected with 400
    const badMode = await fetch(`${srv.url}/api/blender-bridge/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ renderMode: 'invalid-mode' }),
    })
    expect(badMode.status).toBe(400)

    // 4. Path traversal & disallowed extensions rejected
    const travRes = await fetch(`${srv.url}/api/blender-bridge/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        primaryFilename: '../escape.glb',
        files: [{ path: '../escape.glb', base64Data: Buffer.from('glTF').toString('base64') }],
      }),
    })
    expect(travRes.status).toBe(400)

    const exeRes = await fetch(`${srv.url}/api/blender-bridge/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'payload.exe',
        base64Data: Buffer.from('MZ').toString('base64'),
      }),
    })
    expect(exeRes.status).toBe(400)

    // 5. Addon download serves valid Python add-on
    const addonRes = await fetch(`${srv.url}/api/blender-bridge/addon`)
    expect(addonRes.status).toBe(200)
    const pyText = await addonRes.text()
    expect(pyText).toContain('bl_info')
    expect(pyText).toContain('Vegetation Studio Bridge')
    expect(pyText).toContain('bpy.app.timers.register')
  })

  it('pushes single GLB and multi-file FBX+TEX live into running Blender bridge without clearing user scene', async () => {
    const tmp = makeTempDir()
    const mockBlender = await createMockBlenderServer()
    const srv = await createMiddlewareServer(tmp)

    // Save mock Blender port to isolated blender-bridge.json
    const cfgRes = await fetch(`${srv.url}/api/blender-bridge/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ port: mockBlender.port, collection: 'MyFoliage' }),
    })
    expect(cfgRes.status).toBe(200)
    const cfgJson = await cfgRes.json()
    expect(cfgJson.connected).toBe(true)
    expect(cfgJson.blenderVersion).toBe('4.2.0')
    expect(fs.existsSync(path.join(tmp, 'blender-bridge.json'))).toBe(true)
    expect(fs.existsSync(path.join(tmp, 'user-presets'))).toBe(false)

    // 1. Send single GLB
    const glbBytes = Buffer.from([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 12, 0, 0, 0])
    const glbSend = await fetch(`${srv.url}/api/blender-bridge/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'sakura-hero.glb',
        assetName: 'SakuraHero',
        base64Data: glbBytes.toString('base64'),
      }),
    })
    expect(glbSend.status).toBe(200)
    const glbRes = await glbSend.json()
    expect(glbRes.ok).toBe(true)
    expect(glbRes.mode).toBe('live')
    expect(glbRes.blender.collection).toBe('MyFoliage')
    expect(fs.existsSync(glbRes.filePath)).toBe(true)
    expect(mockBlender.receivedImports.length).toBe(1)
    expect(mockBlender.receivedImports[0].clearDefaultCube).toBe(false)
    expect(mockBlender.receivedImports[0].filePath).toBe(glbRes.filePath)

    // 2. Send FBX + textures bundle
    const fbxSend = await fetch(`${srv.url}/api/blender-bridge/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        primaryFilename: 'oak.fbx',
        assetName: 'OakBundle',
        files: [
          { path: 'oak.fbx', base64Data: Buffer.from('Kaydara FBX Binary').toString('base64') },
          { path: 'textures/bark.png', base64Data: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64') },
        ],
      }),
    })
    expect(fbxSend.status).toBe(200)
    const fbxRes = await fbxSend.json()
    expect(fbxRes.ok).toBe(true)
    expect(fbxRes.mode).toBe('live')
    expect(fbxRes.filePath.endsWith('oak.fbx')).toBe(true)
    const texFile = path.join(path.dirname(fbxRes.filePath), 'textures', 'bark.png')
    expect(fs.existsSync(texFile)).toBe(true)
    expect(mockBlender.receivedImports.length).toBe(2)
    expect(mockBlender.receivedImports[1].name).toBe('OakBundle')
  })

  it('auto-launches Blender GUI with bootstrap args when bridge port is offline, and returns 503 if autoLaunch disabled', async () => {
    const tmp = makeTempDir()
    const fakeBlenderExe = path.join(tmp, 'blender.exe')
    fs.writeFileSync(fakeBlenderExe, 'mock-blender-bin', 'utf8')

    const spawns = []
    const srv = await createMiddlewareServer(tmp, {
      spawnFn: (bin, args, opts) => {
        spawns.push({ bin, args, opts })
        return { unref: () => {} }
      },
    })

    // Configure an unused closed port + fake blender.exe + lookdev mode
    const cfgRes = await fetch(`${srv.url}/api/blender-bridge/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ port: 59876, blenderPath: fakeBlenderExe, autoLaunch: true, renderMode: 'lookdev' }),
    })
    expect(cfgRes.status).toBe(200)

    const sendRes = await fetch(`${srv.url}/api/blender-bridge/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'mossy-rock.glb',
        assetName: 'MossyRock',
        base64Data: Buffer.from('glTF-test-payload').toString('base64'),
        options: {
          renderMode: 'lookdev',
          lookdev: { lightingPreset: 'sakura', materials: { Mat_Foliage_Leaves: { role: 'foliage', keepNormal: true } } },
        },
      }),
    })
    expect(sendRes.status).toBe(200)
    const launched = await sendRes.json()
    expect(launched.ok).toBe(true)
    expect(launched.mode).toBe('launched')
    expect(launched.renderMode).toBe('lookdev')
    expect(spawns.length).toBe(1)
    expect(spawns[0].bin).toBe(path.resolve(fakeBlenderExe))
    expect(spawns[0].opts.shell).toBe(false)
    expect(spawns[0].opts.detached).toBe(true)
    expect(spawns[0].args).toContain('--python')
    expect(spawns[0].args).toContain(resolveAddonPath(process.cwd()))
    expect(spawns[0].args).toContain('--import')
    expect(spawns[0].args).toContain(launched.filePath)
    expect(spawns[0].args).toContain('--clear-default-cube')
    expect(spawns[0].args).toContain('--render-mode')
    expect(spawns[0].args).toContain('lookdev')
    expect(spawns[0].args).toContain('--lookdev-file')
    const lookdevIdx = spawns[0].args.indexOf('--lookdev-file')
    const lookdevJsonPath = spawns[0].args[lookdevIdx + 1]
    expect(fs.existsSync(lookdevJsonPath)).toBe(true)
    const stagedLookdev = JSON.parse(fs.readFileSync(lookdevJsonPath, 'utf8'))
    expect(stagedLookdev.lightingPreset).toBe('sakura')

    // Raw mode ("无添加导出") must NOT pass --lookdev-file
    const rawSend = await fetch(`${srv.url}/api/blender-bridge/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'mossy-rock.glb',
        assetName: 'MossyRock',
        base64Data: Buffer.from('glTF-test-payload').toString('base64'),
        options: { renderMode: 'raw' },
      }),
    })
    expect(rawSend.status).toBe(200)
    const rawJson = await rawSend.json()
    expect(rawJson.renderMode).toBe('raw')
    expect(spawns[1].args).toContain('raw')
    expect(spawns[1].args).not.toContain('--lookdev-file')

    // Disabling autoLaunch returns 503 offline with staged filePath preserved
    const offlineRes = await fetch(`${srv.url}/api/blender-bridge/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'mossy-rock.glb',
        assetName: 'MossyRock',
        base64Data: Buffer.from('glTF-test-payload').toString('base64'),
        options: { autoLaunch: false },
      }),
    })
    expect(offlineRes.status).toBe(503)
    const offlineJson = await offlineRes.json()
    expect(offlineJson.ok).toBe(false)
    expect(offlineJson.mode).toBe('offline')
    expect(fs.existsSync(offlineJson.filePath)).toBe(true)
  })

  it('mounts /api/blender-bridge inside Electron startAppServer and formats launch args cleanly', async () => {
    const tmp = makeTempDir()
    const distDir = path.join(tmp, 'dist')
    fs.mkdirSync(distDir, { recursive: true })
    fs.writeFileSync(path.join(distDir, 'index.html'), '<html></html>', 'utf8')

    const appSrv = await startAppServer({
      distDir,
      dataDir: tmp,
      preferredPort: 0,
      addonPath: resolveAddonPath(process.cwd()),
      onBridgeCommand: async () => ({ ok: true }),
    })
    cleanups.push(() => appSrv.close())

    const stRes = await fetch(`${appSrv.url}/api/blender-bridge/status`)
    expect(stRes.status).toBe(200)
    const st = await stRes.json()
    expect(st.ok).toBe(true)
    expect(st.addonExists).toBe(true)

    const args = buildBlenderLaunchArgs('/a/bridge.py', '/b/tree.glb', {
      port: 27895,
      assetName: 'Oak',
      collection: 'VegCol',
      replaceSameName: false,
      frameViewport: false,
      clearDefaultCube: false,
    })
    expect(args).toEqual([
      '--python', '/a/bridge.py',
      '--',
      '--port', '27895',
      '--import', '/b/tree.glb',
      '--name', 'Oak',
      '--collection', 'VegCol',
      '--no-replace',
      '--no-frame',
    ])
  })

  it('extracts exact Sakura Lookdev shader & lighting profile from live TreeAsset (keepNormal, SSS, shadowTint, paintedLight)', async () => {
    const makeSakuraAlphaTex = (name, size = 128) => {
      const data = new Uint8Array(size * size * 4)
      const blossoms = [
        [0.50, 0.50, 0.24], [0.28, 0.42, 0.20], [0.72, 0.44, 0.20],
        [0.36, 0.72, 0.19], [0.64, 0.70, 0.19], [0.50, 0.24, 0.18],
        [0.22, 0.62, 0.15], [0.78, 0.62, 0.15], [0.46, 0.84, 0.14],
      ]
      for (let y = 0; y < size; y++) {
        const v = (y + 0.5) / size
        for (let x = 0; x < size; x++) {
          const u = (x + 0.5) / size
          let inside = false
          let shade = 1.0
          for (const [cx, cy, r] of blossoms) {
            const dx = u - cx
            const dy = v - cy
            const d = Math.hypot(dx, dy)
            const ang = Math.atan2(dy, dx)
            const scalloped = r * (0.86 + 0.16 * Math.cos(ang * 5))
            if (d < scalloped) {
              inside = true
              shade = Math.min(shade, 0.84 + 0.16 * (d / scalloped))
            }
          }
          const o = (y * size + x) * 4
          data[o] = Math.round(252 * shade)
          data[o + 1] = Math.round(234 * shade)
          data[o + 2] = Math.round(240 * shade)
          data[o + 3] = inside ? 255 : 0
        }
      }
      const tex = new DataTexture(data, size, size, RGBAFormat)
      tex.colorSpace = SRGBColorSpace
      tex.name = name
      tex.needsUpdate = true
      return tex
    }
    const mk = name => { const t = new Texture(); t.name = name; return t }
    const sakuraTex = makeSakuraAlphaTex('sakura_cluster')
    const tex = {
      leaf: sakuraTex, needle: mk('needle'), drape: mk('drape'), palm: mk('palm'),
      grass: mk('grass'), grassTint: mk('grassTint'), fern: mk('fern'),
      flower: sakuraTex, blossom: sakuraTex, sakura: sakuraTex,
      cloud: sakuraTex, maple: sakuraTex, willow: sakuraTex, bush: sakuraTex, wildrose: sakuraTex,
    }
    const spec = presetSpec('broadleaf-sakura', 142)
    spec.leaves.cardType = 'cross' // stress-test double-sided cross-card backface + edge-on sliver fix!
    const tree = buildTree(spec, tex)
    try {
      const profile = extractBlenderLookdevProfile(tree.group, 'sakura', {
        setupMaterials: true,
        setupRenderAndLighting: true,
        grazingEdgeFade: true,
      })
      expect(profile.lightingPreset).toBe('sakura')
      expect(profile.lighting.bg).toBe('#f7f2f4')
      expect(profile.lighting.keyDir).toHaveLength(3)
      const foliageEntry = Object.entries(profile.materials).find(([k, v]) => v.role === 'foliage' && k.startsWith('Mat_Foliage'))
      expect(foliageEntry).toBeDefined()
      expect(foliageEntry[1].keepNormal).toBe(true)
      expect(foliageEntry[1].translucency).toBeGreaterThan(0.2)
      expect(foliageEntry[1].shadowTint).toHaveLength(3)
      expect(foliageEntry[1].grazingFade).toBe(true)

      const barkEntry = Object.entries(profile.materials).find(([, v]) => v.role === 'bark')
      expect(barkEntry).toBeDefined()

      if (process.env.VS_DUMP_AB_DIR) {
        if (typeof globalThis.FileReader === 'undefined') {
          globalThis.FileReader = class {
            readAsArrayBuffer(blob) {
              blob.arrayBuffer().then(buf => { this.result = buf; this.onloadend?.(); this.onload?.() })
            }
            readAsDataURL(blob) {
              blob.arrayBuffer().then(buf => {
                this.result = `data:${blob.type || 'application/octet-stream'};base64,${Buffer.from(buf).toString('base64')}`
                this.onloadend?.(); this.onload?.()
              })
            }
          }
        }
        fs.mkdirSync(process.env.VS_DUMP_AB_DIR, { recursive: true })
        const bundle = await exportSplitGltfBundle(tree.group, 'real-sakura', {
          mode: 'merged',
          excludeDecorations: false,
          bakeBarkMoss: true,
          bakeProceduralBark: true,
          bakeBarkNormal: true,
          bakeBarkNormalSize: 512,
          bakeBarkNormalConvention: 'opengl',
          bakeGrassTexture: true,
        })
        for (const f of bundle.files) {
          const out = path.join(process.env.VS_DUMP_AB_DIR, f.path)
          fs.mkdirSync(path.dirname(out), { recursive: true })
          fs.writeFileSync(out, f.data)
        }
        fs.writeFileSync(
          path.join(process.env.VS_DUMP_AB_DIR, 'real-sakura.lookdev.json'),
          JSON.stringify(profile, null, 2),
          'utf8',
        )
      }
    } finally {
      tree.dispose()
    }
  })
})
