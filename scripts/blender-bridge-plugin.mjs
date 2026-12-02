// Shared Vegetation Studio <-> Blender Bridge middleware & Vite plugin.
// Mounted identically by:
//   1. Vite dev & preview servers (`vite.config.ts`)
//   2. Electron local app server (`electron/app-server.mjs`)
//
// Security invariants:
//   - Loopback only (127.0.0.1) for both HTTP bridge communication and Origin guards.
//   - Strict Content-Type: application/json on all mutating endpoints.
//   - Strict path containment inside `<dataDir>/exports/blender-bridge/` + extension allowlist.
//   - `shell: false` for spawning Blender; executable basename must match `blender*`.
//   - Config persisted to `<dataDir>/blender-bridge.json` (never touches `user-presets/` or `user-textures/`).

import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const LOCAL_ORIGIN_RE = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i
const SAFE_BLENDER_BIN_RE = /^blender([-_.a-z0-9]*)?(\.exe)?$/i
const ALLOWED_MODEL_EXTS = new Set(['.glb', '.gltf', '.fbx'])
const ALLOWED_BUNDLE_EXTS = new Set(['.glb', '.gltf', '.bin', '.fbx', '.png', '.jpg', '.jpeg', '.webp'])
const MAX_CONFIG_BYTES = 256 * 1024
const MAX_SEND_BYTES = 120 * 1024 * 1024 // 120 MB base64 cap (~88 MB binary)

export const DEFAULT_BLENDER_BRIDGE_CONFIG = Object.freeze({
  port: 27895,
  blenderPath: '',
  autoLaunch: true,
  collection: 'VegetationStudio',
  replaceSameName: true,
  preserveTransform: true,
  frameViewport: true,
  clearDefaultCube: true,
  renderMode: 'lookdev',
  setupMaterials: true,
  setupRenderAndLighting: true,
  grazingEdgeFade: true,
})

function normalizeRenderMode(value, fallback = DEFAULT_BLENDER_BRIDGE_CONFIG.renderMode) {
  const s = String(value || '').trim().toLowerCase()
  if (s === 'raw' || s === 'lookdev') return s
  return fallback
}

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(payload))
}

function guardOrigin(req, res) {
  const origin = req.headers?.origin
  if (typeof origin === 'string' && origin && !LOCAL_ORIGIN_RE.test(origin)) {
    sendJson(res, 403, { ok: false, error: '禁止跨源访问本地 Blender 桥接口' })
    return false
  }
  return true
}

function guardMutatingRequest(req, res) {
  if (!guardOrigin(req, res)) return false
  const ct = typeof req.headers?.['content-type'] === 'string'
    ? req.headers['content-type'].trim().toLowerCase()
    : ''
  if (!ct.startsWith('application/json')) {
    sendJson(res, 415, { ok: false, error: '写入请求必须指定 Content-Type: application/json' })
    return false
  }
  return true
}

function readJsonBody(req, res, maxBytes, onJson) {
  if (!guardMutatingRequest(req, res)) return
  const chunks = []
  let size = 0
  let aborted = false
  req.on('data', chunk => {
    if (aborted) return
    size += chunk.length
    if (size > maxBytes) {
      aborted = true
      sendJson(res, 413, { ok: false, error: `请求体超过 ${(maxBytes / (1024 * 1024)).toFixed(0)} MB 上限` })
      return
    }
    chunks.push(chunk)
  })
  req.on('end', () => {
    if (aborted) return
    let parsed
    try {
      const text = Buffer.concat(chunks).toString('utf8')
      parsed = text.trim() ? JSON.parse(text) : {}
    } catch (err) {
      sendJson(res, 400, { ok: false, error: `JSON 解析失败：${String(err)}` })
      return
    }
    Promise.resolve(onJson(parsed)).catch(err => {
      if (!res.writableEnded) {
        const code = err && typeof err === 'object' && typeof err.statusCode === 'number' ? err.statusCode : 500
        sendJson(res, code, { ok: false, error: err instanceof Error ? err.message : String(err) })
      }
    })
  })
}

function writeAtomicJson(filePath, data) {
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const out = JSON.stringify(data, null, 2)
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`
  fs.writeFileSync(tmp, out, 'utf8')
  let lastErr
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      fs.renameSync(tmp, filePath)
      return
    } catch (err) {
      lastErr = err
      const code = err && typeof err === 'object' ? err.code : ''
      if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') break
      const until = Date.now() + 18 * (attempt + 1)
      while (Date.now() < until) { /* brief backoff for Windows file locks */ }
    }
  }
  try {
    fs.writeFileSync(filePath, out, 'utf8')
  } catch (writeErr) {
    try { fs.unlinkSync(tmp) } catch {}
    throw writeErr || lastErr
  }
  try { fs.unlinkSync(tmp) } catch {}
}

function isSafeBlenderExecutablePath(candidate) {
  const raw = String(candidate || '').trim()
  if (!raw || raw.includes('\0')) return false
  const base = path.basename(raw)
  if (!SAFE_BLENDER_BIN_RE.test(base)) return false
  try {
    return fs.existsSync(raw) && fs.statSync(raw).isFile()
  } catch {
    return false
  }
}

function validatePort(value, fallback = DEFAULT_BLENDER_BRIDGE_CONFIG.port) {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1024 || n > 65535) return fallback
  return n
}

function sanitizeCollectionName(value, fallback = DEFAULT_BLENDER_BRIDGE_CONFIG.collection) {
  const cleaned = String(value || '').replace(/[\r\n\0]/g, '').trim().slice(0, 64)
  return cleaned || fallback
}

function sanitizeAssetSlug(name) {
  const raw = String(name || 'vegetation-asset')
    .replace(/\.(glb|gltf|fbx|zip)$/i, '')
    .replace(/[\\/:*?"<>|\0]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^\.+/, '')
    .trim()
  return (raw || 'vegetation-asset').slice(0, 80)
}

function badRequestError(msg) {
  const err = new Error(msg)
  err.statusCode = 400
  return err
}

function sanitizeRelPath(relPath) {
  const normalized = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '').trim()
  if (!normalized || normalized.includes('\0')) {
    throw badRequestError('导出的相对文件路径非法')
  }
  const parts = normalized.split('/').filter(Boolean)
  if (parts.length === 0 || parts.some(p => p === '.' || p === '..')) {
    throw badRequestError(`禁止路径穿越：${relPath}`)
  }
  const ext = path.extname(parts[parts.length - 1]).toLowerCase()
  if (!ALLOWED_BUNDLE_EXTS.has(ext)) {
    throw badRequestError(`不支持的桥接文件扩展名：${ext || '(无)'}`)
  }
  return parts.join('/')
}

export function resolveAddonPath(projectRoot, explicitPath) {
  const candidates = []
  if (explicitPath) candidates.push(path.resolve(explicitPath))
  if (projectRoot) candidates.push(path.resolve(projectRoot, 'blender', 'vegetation_studio_bridge.py'))
  if (process.resourcesPath) {
    candidates.push(path.resolve(process.resourcesPath, 'blender', 'vegetation_studio_bridge.py'))
  }
  candidates.push(path.resolve(__dirname, '..', 'blender', 'vegetation_studio_bridge.py'))

  for (const c of candidates) {
    try {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return c
    } catch {}
  }
  return candidates[0] || path.resolve(__dirname, '..', 'blender', 'vegetation_studio_bridge.py')
}

let cachedAutoBlenderBin = { value: null, checkedAt: 0 }

function scanBlenderSubdirs(parentDir, exeName) {
  const hits = []
  try {
    if (!fs.existsSync(parentDir)) return hits
    const entries = fs.readdirSync(parentDir, { withFileTypes: true })
    for (const ent of entries) {
      if (!ent.isDirectory()) continue
      const direct = path.join(parentDir, ent.name, exeName)
      if (isSafeBlenderExecutablePath(direct)) {
        hits.push(direct)
      }
    }
  } catch {}
  // Prefer higher Blender version numbers first (e.g. 4.3 > 4.2 > 3.6)
  hits.sort((a, b) => b.localeCompare(a, undefined, { numeric: true, sensitivity: 'base' }))
  return hits
}

export function detectBlenderExecutable(configuredPath = '') {
  const trimmed = String(configuredPath || '').trim()
  if (trimmed) {
    return isSafeBlenderExecutablePath(trimmed) ? path.resolve(trimmed) : null
  }

  const envBin = String(process.env.BLENDER_BIN || '').trim()
  if (envBin && isSafeBlenderExecutablePath(envBin)) {
    return path.resolve(envBin)
  }

  const now = Date.now()
  if (now - cachedAutoBlenderBin.checkedAt < 15000) {
    if (!cachedAutoBlenderBin.value || isSafeBlenderExecutablePath(cachedAutoBlenderBin.value)) {
      return cachedAutoBlenderBin.value
    }
  }

  let found = null
  if (process.platform === 'win32') {
    const candidates = [
      ...scanBlenderSubdirs('C:\\Program Files\\Blender Foundation', 'blender.exe'),
      ...scanBlenderSubdirs('C:\\Program Files (x86)\\Blender Foundation', 'blender.exe'),
      ...scanBlenderSubdirs(path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Blender Foundation'), 'blender.exe'),
      'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Blender\\blender.exe',
      ...scanBlenderSubdirs(path.join(os.homedir(), 'Documents', 'GitHub', 'godot', 'blender-portable'), 'blender.exe'),
      ...scanBlenderSubdirs(path.join(os.homedir(), 'blender-portable'), 'blender.exe'),
    ]
    for (const c of candidates) {
      if (isSafeBlenderExecutablePath(c)) {
        found = path.resolve(c)
        break
      }
    }
    if (!found) {
      try {
        const out = execFileSync('where.exe', ['blender'], { encoding: 'utf8', timeout: 1500, windowsHide: true })
        const first = out.split(/\r?\n/).map(s => s.trim()).find(s => isSafeBlenderExecutablePath(s))
        if (first) found = path.resolve(first)
      } catch {}
    }
  } else if (process.platform === 'darwin') {
    const candidates = [
      '/Applications/Blender.app/Contents/MacOS/Blender',
      path.join(os.homedir(), 'Applications', 'Blender.app', 'Contents', 'MacOS', 'Blender'),
    ]
    found = candidates.find(c => isSafeBlenderExecutablePath(c)) || null
  } else {
    const candidates = ['/usr/bin/blender', '/usr/local/bin/blender', '/snap/bin/blender']
    found = candidates.find(c => isSafeBlenderExecutablePath(c)) || null
    if (!found) {
      try {
        const out = execFileSync('which', ['blender'], { encoding: 'utf8', timeout: 1500 })
        const first = out.trim()
        if (isSafeBlenderExecutablePath(first)) found = path.resolve(first)
      } catch {}
    }
  }

  cachedAutoBlenderBin = { value: found, checkedAt: now }
  return found
}

function inferBlenderMinorVersion(blenderBin) {
  if (!blenderBin) return null
  const binDir = path.dirname(blenderBin)
  // Check sibling version directory (e.g. <dir>/4.2/scripts)
  try {
    const entries = fs.readdirSync(binDir, { withFileTypes: true })
    const verDirs = entries
      .filter(e => e.isDirectory() && /^\d+\.\d+$/.test(e.name))
      .map(e => e.name)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    if (verDirs.length > 0) return verDirs[0]
  } catch {}
  const match = String(blenderBin).match(/(\d+\.\d+)/)
  return match ? match[1] : null
}

function discoverBlenderAddonDirs(blenderBin) {
  const dirs = new Set()
  if (process.platform === 'win32') {
    const appDataRoot = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Blender Foundation', 'Blender')
    try {
      if (fs.existsSync(appDataRoot)) {
        for (const ent of fs.readdirSync(appDataRoot, { withFileTypes: true })) {
          if (ent.isDirectory() && /^\d+\.\d+$/.test(ent.name)) {
            dirs.add(path.join(appDataRoot, ent.name, 'scripts', 'addons'))
          }
        }
      }
    } catch {}
    const detectedVer = inferBlenderMinorVersion(blenderBin)
    if (detectedVer) {
      dirs.add(path.join(appDataRoot, detectedVer, 'scripts', 'addons'))
      if (blenderBin) {
        const portableCfg = path.join(path.dirname(blenderBin), detectedVer, 'config')
        if (fs.existsSync(portableCfg)) {
          dirs.add(path.join(path.dirname(blenderBin), detectedVer, 'scripts', 'addons'))
        }
      }
    }
  } else if (process.platform === 'darwin') {
    const base = path.join(os.homedir(), 'Library', 'Application Support', 'Blender')
    try {
      if (fs.existsSync(base)) {
        for (const ent of fs.readdirSync(base, { withFileTypes: true })) {
          if (ent.isDirectory() && /^\d+\.\d+$/.test(ent.name)) {
            dirs.add(path.join(base, ent.name, 'scripts', 'addons'))
          }
        }
      }
    } catch {}
    const detectedVer = inferBlenderMinorVersion(blenderBin)
    if (detectedVer) dirs.add(path.join(base, detectedVer, 'scripts', 'addons'))
  } else {
    const base = path.join(os.homedir(), '.config', 'blender')
    try {
      if (fs.existsSync(base)) {
        for (const ent of fs.readdirSync(base, { withFileTypes: true })) {
          if (ent.isDirectory() && /^\d+\.\d+$/.test(ent.name)) {
            dirs.add(path.join(base, ent.name, 'scripts', 'addons'))
          }
        }
      }
    } catch {}
    const detectedVer = inferBlenderMinorVersion(blenderBin)
    if (detectedVer) dirs.add(path.join(base, detectedVer, 'scripts', 'addons'))
  }
  return [...dirs]
}

function listInstalledAddonPaths(blenderBin) {
  const dirs = discoverBlenderAddonDirs(blenderBin)
  const installed = []
  for (const dir of dirs) {
    const target = path.join(dir, 'vegetation_studio_bridge.py')
    try {
      if (fs.existsSync(target) && fs.statSync(target).isFile()) {
        installed.push(target)
      }
    } catch {}
  }
  return installed
}

function requestBlenderJson(port, method, urlPath, bodyObj, timeoutMs = 800) {
  return new Promise((resolve, reject) => {
    const bodyStr = bodyObj !== undefined ? JSON.stringify(bodyObj) : ''
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        timeout: timeoutMs,
        headers: bodyObj !== undefined
          ? {
              'Content-Type': 'application/json; charset=utf-8',
              'Content-Length': Buffer.byteLength(bodyStr, 'utf8'),
            }
          : {},
      },
      res => {
        const chunks = []
        res.on('data', chunk => chunks.push(chunk))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          let data
          try {
            data = JSON.parse(text)
          } catch {
            data = { ok: false, raw: text }
          }
          resolve({ statusCode: res.statusCode || 500, data })
        })
      },
    )
    req.on('timeout', () => {
      req.destroy(new Error('Blender 桥接请求超时'))
    })
    req.on('error', reject)
    if (bodyObj !== undefined) req.write(bodyStr)
    req.end()
  })
}

export function buildBlenderLaunchArgs(addonPath, filePath, opts = {}) {
  const args = [
    '--python', addonPath,
    '--',
    '--port', String(validatePort(opts.port)),
    '--import', filePath,
  ]
  if (opts.assetName) args.push('--name', String(opts.assetName))
  if (opts.collection) args.push('--collection', sanitizeCollectionName(opts.collection))
  args.push(opts.replaceSameName === false ? '--no-replace' : '--replace')
  args.push(opts.frameViewport === false ? '--no-frame' : '--frame')
  if (opts.clearDefaultCube !== false) args.push('--clear-default-cube')
  if (opts.renderMode === 'raw' || opts.renderMode === 'lookdev') {
    args.push('--render-mode', opts.renderMode)
  }
  if (opts.renderMode === 'lookdev' && opts.lookdevFile) {
    args.push('--lookdev-file', String(opts.lookdevFile))
  }
  return args
}

function loadConfig(configPath) {
  try {
    if (!fs.existsSync(configPath)) return { ...DEFAULT_BLENDER_BRIDGE_CONFIG }
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'))
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_BLENDER_BRIDGE_CONFIG }
    return {
      port: validatePort(raw.port, DEFAULT_BLENDER_BRIDGE_CONFIG.port),
      blenderPath: typeof raw.blenderPath === 'string' ? raw.blenderPath.trim() : '',
      autoLaunch: typeof raw.autoLaunch === 'boolean' ? raw.autoLaunch : DEFAULT_BLENDER_BRIDGE_CONFIG.autoLaunch,
      collection: sanitizeCollectionName(raw.collection, DEFAULT_BLENDER_BRIDGE_CONFIG.collection),
      replaceSameName: typeof raw.replaceSameName === 'boolean' ? raw.replaceSameName : DEFAULT_BLENDER_BRIDGE_CONFIG.replaceSameName,
      preserveTransform: typeof raw.preserveTransform === 'boolean' ? raw.preserveTransform : DEFAULT_BLENDER_BRIDGE_CONFIG.preserveTransform,
      frameViewport: typeof raw.frameViewport === 'boolean' ? raw.frameViewport : DEFAULT_BLENDER_BRIDGE_CONFIG.frameViewport,
      clearDefaultCube: typeof raw.clearDefaultCube === 'boolean' ? raw.clearDefaultCube : DEFAULT_BLENDER_BRIDGE_CONFIG.clearDefaultCube,
      renderMode: normalizeRenderMode(raw.renderMode, DEFAULT_BLENDER_BRIDGE_CONFIG.renderMode),
      setupMaterials: typeof raw.setupMaterials === 'boolean' ? raw.setupMaterials : DEFAULT_BLENDER_BRIDGE_CONFIG.setupMaterials,
      setupRenderAndLighting: typeof raw.setupRenderAndLighting === 'boolean' ? raw.setupRenderAndLighting : DEFAULT_BLENDER_BRIDGE_CONFIG.setupRenderAndLighting,
      grazingEdgeFade: typeof raw.grazingEdgeFade === 'boolean' ? raw.grazingEdgeFade : DEFAULT_BLENDER_BRIDGE_CONFIG.grazingEdgeFade,
    }
  } catch {
    return { ...DEFAULT_BLENDER_BRIDGE_CONFIG }
  }
}

export async function dispatchFileToBlender({
  filePath,
  assetName,
  config,
  addonPath,
  lookdev = null,
  spawnFn = spawn,
}) {
  const port = validatePort(config.port)
  const collection = sanitizeCollectionName(config.collection)
  const replaceSameName = config.replaceSameName !== false
  const preserveTransform = config.preserveTransform !== false
  const frameViewport = config.frameViewport !== false
  const clearDefaultCube = config.clearDefaultCube !== false
  const autoLaunch = config.autoLaunch !== false
  const renderMode = normalizeRenderMode(config.renderMode, 'raw')
  const effectiveLookdev = renderMode === 'lookdev'
    ? {
        ...(lookdev && typeof lookdev === 'object' ? lookdev : {}),
        setupMaterials: config.setupMaterials !== false,
        setupRenderAndLighting: config.setupRenderAndLighting !== false,
        grazingEdgeFade: config.grazingEdgeFade !== false,
      }
    : null

  // 1. Try pushing live into an already-running Blender bridge instance
  let health = null
  try {
    const probe = await requestBlenderJson(port, 'GET', '/health', undefined, 650)
    if (probe.statusCode === 200 && probe.data?.ok && probe.data?.app === 'blender') {
      health = probe.data
    }
  } catch {
    health = null
  }

  if (health) {
    const pushRes = await requestBlenderJson(
      port,
      'POST',
      '/import',
      {
        filePath,
        name: assetName,
        collection,
        replaceSameName,
        preserveTransform,
        frameViewport,
        clearDefaultCube: false, // Never delete objects in an already-open artist scene
        switchMaterialPreview: false,
        renderMode,
        lookdev: effectiveLookdev,
      },
      45000,
    )
    if (pushRes.statusCode >= 200 && pushRes.statusCode < 300 && pushRes.data?.ok) {
      return {
        ok: true,
        mode: 'live',
        renderMode,
        port,
        filePath,
        blenderVersion: pushRes.data.blenderVersion || health.blenderVersion || null,
        blender: pushRes.data,
      }
    }
    return {
      ok: false,
      statusCode: 502,
      mode: 'live-error',
      renderMode,
      port,
      filePath,
      error: pushRes.data?.error || `Blender 导入返回异常状态 ${pushRes.statusCode}`,
    }
  }

  // 2. Auto-launch Blender GUI with bootstrap script (imports immediately + starts live listener)
  const blenderBin = detectBlenderExecutable(config.blenderPath)
  const addonExists = Boolean(addonPath && fs.existsSync(addonPath))
  if (autoLaunch && blenderBin && addonExists) {
    let lookdevFile = ''
    if (renderMode === 'lookdev' && effectiveLookdev) {
      lookdevFile = `${filePath}.lookdev.json`
      try {
        fs.writeFileSync(lookdevFile, JSON.stringify(effectiveLookdev, null, 2), 'utf8')
      } catch {
        lookdevFile = ''
      }
    }
    const args = buildBlenderLaunchArgs(addonPath, filePath, {
      port,
      assetName,
      collection,
      replaceSameName,
      frameViewport,
      clearDefaultCube,
      renderMode,
      lookdevFile,
    })
    const child = spawnFn(blenderBin, args, {
      detached: true,
      stdio: 'ignore',
      shell: false,
      windowsHide: false,
    })
    if (child && typeof child.unref === 'function') {
      child.unref()
    }
    return {
      ok: true,
      mode: 'launched',
      renderMode,
      port,
      filePath,
      blenderBin,
      addonPath,
      launchArgs: args,
    }
  }

  const reason = !blenderBin
    ? '未检测到 Blender 实时连接，且尚未找到本机 Blender 可执行程序。请在 Blender 桥接设置中指定 blender.exe 路径，或在 Blender 中启用 Vegetation Studio Bridge 插件。'
    : !autoLaunch
      ? `Blender 实时桥接（127.0.0.1:${port}）未运行，且已关闭自动启动。请先在 Blender 侧边栏开启桥接监听。`
      : `缺少 Blender 桥接脚本：${addonPath}`
  return {
    ok: false,
    statusCode: 503,
    mode: 'offline',
    renderMode,
    port,
    filePath,
    blenderBinFound: Boolean(blenderBin),
    error: reason,
  }
}

export function attachBlenderBridgeMiddleware(middlewares, dataDir, options = {}) {
  const resolvedDataDir = path.resolve(dataDir)
  const configPath = path.join(resolvedDataDir, 'blender-bridge.json')
  const stagingRoot = path.join(resolvedDataDir, 'exports', 'blender-bridge')
  const projectRoot = options.projectRoot || resolvedDataDir
  const addonPath = resolveAddonPath(projectRoot, options.addonPath)
  const spawnFn = options.spawnFn || spawn

  async function buildStatusPayload(cfg) {
    const port = validatePort(cfg.port)
    let connected = false
    let blenderVersion = null
    let bridgeVersion = null
    let lastAsset = ''
    let importCount = 0
    try {
      const probe = await requestBlenderJson(port, 'GET', '/health', undefined, 600)
      if (probe.statusCode === 200 && probe.data?.ok && probe.data?.app === 'blender') {
        connected = true
        blenderVersion = probe.data.blenderVersion || null
        bridgeVersion = probe.data.bridgeVersion || null
        lastAsset = probe.data.lastAsset || ''
        importCount = Number(probe.data.importCount || 0)
      }
    } catch {
      connected = false
    }

    const blenderBin = detectBlenderExecutable(cfg.blenderPath)
    const addonExists = fs.existsSync(addonPath)
    const installedAddonPaths = listInstalledAddonPaths(blenderBin)
    return {
      ok: true,
      connected,
      blenderVersion,
      bridgeVersion,
      port,
      lastAsset,
      importCount,
      blenderBin,
      blenderBinFound: Boolean(blenderBin),
      addonPath,
      addonExists,
      addonInstalled: installedAddonPaths.length > 0,
      installedAddonPaths,
      stagingRoot,
      config: cfg,
    }
  }

  middlewares.use('/api/blender-bridge', (req, res, next) => {
    const pathname = (req.url || '/').split('?')[0]

    // GET /api/blender-bridge/status
    if (pathname === '/status' || pathname === '/' || pathname === '') {
      if (req.method !== 'GET') {
        if (!guardOrigin(req, res)) return
        res.setHeader('Allow', 'GET')
        sendJson(res, 405, { ok: false, error: '仅支持 GET' })
        return
      }
      if (!guardOrigin(req, res)) return
      const cfg = loadConfig(configPath)
      buildStatusPayload(cfg)
        .then(payload => sendJson(res, 200, payload))
        .catch(err => sendJson(res, 500, { ok: false, error: String(err) }))
      return
    }

    // PUT /api/blender-bridge/config
    if (pathname === '/config') {
      if (req.method !== 'PUT') {
        if (!guardOrigin(req, res)) return
        res.setHeader('Allow', 'PUT')
        sendJson(res, 405, { ok: false, error: '仅支持 PUT' })
        return
      }
      readJsonBody(req, res, MAX_CONFIG_BYTES, async body => {
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          sendJson(res, 400, { ok: false, error: '配置必须为 JSON 对象' })
          return
        }
        const cur = loadConfig(configPath)
        const nextCfg = { ...cur }

        if (body.port !== undefined) {
          const p = Number(body.port)
          if (!Number.isInteger(p) || p < 1024 || p > 65535) {
            sendJson(res, 400, { ok: false, error: '端口必须为 1024~65535 之间的整数' })
            return
          }
          nextCfg.port = p
        }
        if (body.blenderPath !== undefined) {
          const bp = String(body.blenderPath || '').trim()
          if (bp && !isSafeBlenderExecutablePath(bp)) {
            sendJson(res, 400, { ok: false, error: 'Blender 路径无效：请指向存在的 blender.exe（或 blender 可执行文件）' })
            return
          }
          nextCfg.blenderPath = bp
        }
        if (typeof body.autoLaunch === 'boolean') nextCfg.autoLaunch = body.autoLaunch
        if (body.collection !== undefined) nextCfg.collection = sanitizeCollectionName(body.collection)
        if (typeof body.replaceSameName === 'boolean') nextCfg.replaceSameName = body.replaceSameName
        if (typeof body.preserveTransform === 'boolean') nextCfg.preserveTransform = body.preserveTransform
        if (typeof body.frameViewport === 'boolean') nextCfg.frameViewport = body.frameViewport
        if (typeof body.clearDefaultCube === 'boolean') nextCfg.clearDefaultCube = body.clearDefaultCube
        if (body.renderMode !== undefined) {
          const rm = String(body.renderMode || '').trim().toLowerCase()
          if (rm !== 'raw' && rm !== 'lookdev') {
            sendJson(res, 400, { ok: false, error: 'renderMode 必须为 raw 或 lookdev' })
            return
          }
          nextCfg.renderMode = rm
        }
        if (typeof body.setupMaterials === 'boolean') nextCfg.setupMaterials = body.setupMaterials
        if (typeof body.setupRenderAndLighting === 'boolean') nextCfg.setupRenderAndLighting = body.setupRenderAndLighting
        if (typeof body.grazingEdgeFade === 'boolean') nextCfg.grazingEdgeFade = body.grazingEdgeFade

        writeAtomicJson(configPath, nextCfg)
        const status = await buildStatusPayload(nextCfg)
        sendJson(res, 200, status)
      })
      return
    }

    // GET /api/blender-bridge/addon
    if (pathname === '/addon') {
      if (req.method !== 'GET') {
        if (!guardOrigin(req, res)) return
        res.setHeader('Allow', 'GET')
        sendJson(res, 405, { ok: false, error: '仅支持 GET' })
        return
      }
      if (!guardOrigin(req, res)) return
      if (!fs.existsSync(addonPath)) {
        sendJson(res, 404, { ok: false, error: '未找到 vegetation_studio_bridge.py 插件文件' })
        return
      }
      const content = fs.readFileSync(addonPath, 'utf8')
      res.statusCode = 200
      res.setHeader('Content-Type', 'text/x-python; charset=utf-8')
      res.setHeader('Content-Disposition', 'attachment; filename="vegetation_studio_bridge.py"')
      res.setHeader('Cache-Control', 'no-store')
      res.end(content)
      return
    }

    // POST /api/blender-bridge/install-addon
    if (pathname === '/install-addon') {
      if (req.method !== 'POST') {
        if (!guardOrigin(req, res)) return
        res.setHeader('Allow', 'POST')
        sendJson(res, 405, { ok: false, error: '仅支持 POST' })
        return
      }
      readJsonBody(req, res, MAX_CONFIG_BYTES, async () => {
        if (!fs.existsSync(addonPath)) {
          sendJson(res, 404, { ok: false, error: '未找到内置 vegetation_studio_bridge.py 文件' })
          return
        }
        const cfg = loadConfig(configPath)
        const blenderBin = detectBlenderExecutable(cfg.blenderPath)
        const targetDirs = discoverBlenderAddonDirs(blenderBin)
        if (targetDirs.length === 0) {
          sendJson(res, 404, {
            ok: false,
            error: '未找到本机 Blender 插件目录。请先配置 blender.exe 路径，或点击「下载 .py 插件」在 Blender 偏好设置中手动安装。',
          })
          return
        }
        const installedPaths = []
        for (const dir of targetDirs) {
          fs.mkdirSync(dir, { recursive: true })
          const dest = path.join(dir, 'vegetation_studio_bridge.py')
          fs.copyFileSync(addonPath, dest)
          installedPaths.push(dest)
        }
        sendJson(res, 200, {
          ok: true,
          installedPaths,
          addonPath,
          message: `已安装插件至 ${installedPaths.length} 个 Blender 插件目录，请在 Blender 偏好设置 → 插件中勾选启用「Vegetation Studio Bridge」。`,
        })
      })
      return
    }

    // POST /api/blender-bridge/send
    if (pathname === '/send') {
      if (req.method !== 'POST') {
        if (!guardOrigin(req, res)) return
        res.setHeader('Allow', 'POST')
        sendJson(res, 405, { ok: false, error: '仅支持 POST' })
        return
      }
      readJsonBody(req, res, MAX_SEND_BYTES, async body => {
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          sendJson(res, 400, { ok: false, error: '请求体必须为 JSON 对象' })
          return
        }

        const cfg = loadConfig(configPath)
        const optOverrides = body.options && typeof body.options === 'object' ? body.options : {}
        const effectiveCfg = {
          ...cfg,
          port: optOverrides.port !== undefined ? validatePort(optOverrides.port, cfg.port) : cfg.port,
          collection: optOverrides.collection !== undefined ? sanitizeCollectionName(optOverrides.collection, cfg.collection) : cfg.collection,
          replaceSameName: typeof optOverrides.replaceSameName === 'boolean' ? optOverrides.replaceSameName : cfg.replaceSameName,
          preserveTransform: typeof optOverrides.preserveTransform === 'boolean' ? optOverrides.preserveTransform : cfg.preserveTransform,
          frameViewport: typeof optOverrides.frameViewport === 'boolean' ? optOverrides.frameViewport : cfg.frameViewport,
          clearDefaultCube: typeof optOverrides.clearDefaultCube === 'boolean' ? optOverrides.clearDefaultCube : cfg.clearDefaultCube,
          autoLaunch: typeof optOverrides.autoLaunch === 'boolean' ? optOverrides.autoLaunch : cfg.autoLaunch,
          renderMode: optOverrides.renderMode !== undefined ? normalizeRenderMode(optOverrides.renderMode, cfg.renderMode) : cfg.renderMode,
          setupMaterials: typeof optOverrides.setupMaterials === 'boolean' ? optOverrides.setupMaterials : cfg.setupMaterials,
          setupRenderAndLighting: typeof optOverrides.setupRenderAndLighting === 'boolean' ? optOverrides.setupRenderAndLighting : cfg.setupRenderAndLighting,
          grazingEdgeFade: typeof optOverrides.grazingEdgeFade === 'boolean' ? optOverrides.grazingEdgeFade : cfg.grazingEdgeFade,
        }
        const lookdevPayload = optOverrides.lookdev && typeof optOverrides.lookdev === 'object'
          ? optOverrides.lookdev
          : (body.lookdev && typeof body.lookdev === 'object' ? body.lookdev : null)

        let stagedFilePath = ''
        let totalBytes = 0
        let assetName = String(body.assetName || '').trim()

        // Mode A: Existing exported file inside `<dataDir>/exports/` (zero-copy MCP / internal path)
        if (typeof body.existingExportPath === 'string' && body.existingExportPath.trim()) {
          const exportsRoot = path.resolve(resolvedDataDir, 'exports') + path.sep
          const candidate = path.resolve(body.existingExportPath.trim())
          if (!candidate.startsWith(exportsRoot)) {
            sendJson(res, 403, { ok: false, error: '仅允许桥接数据目录 exports/ 内的已导出模型文件' })
            return
          }
          const ext = path.extname(candidate).toLowerCase()
          if (!ALLOWED_MODEL_EXTS.has(ext) || !fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
            sendJson(res, 400, { ok: false, error: '目标模型文件不存在或格式不受支持（需为 .glb / .gltf / .fbx）' })
            return
          }
          stagedFilePath = candidate
          totalBytes = fs.statSync(candidate).size
          if (!assetName) assetName = path.basename(candidate, ext)
        } else if (Array.isArray(body.files) && body.files.length > 0) {
          // Mode B: Multi-file bundle (FBX + textures/*.png or split glTF + .bin + textures/*.png)
          const primaryRel = sanitizeRelPath(body.primaryFilename || body.filename || body.files[0]?.path || '')
          const primaryExt = path.extname(primaryRel).toLowerCase()
          if (!ALLOWED_MODEL_EXTS.has(primaryExt)) {
            sendJson(res, 400, { ok: false, error: `主模型文件必须为 .glb / .gltf / .fbx，收到：${primaryRel}` })
            return
          }
          const slug = sanitizeAssetSlug(assetName || primaryRel)
          if (!assetName) assetName = slug
          const targetDir = path.resolve(stagingRoot, slug)
          const resolvedStaging = path.resolve(stagingRoot) + path.sep
          if (!targetDir.startsWith(resolvedStaging)) {
            sendJson(res, 400, { ok: false, error: '非法资产名称' })
            return
          }
          fs.mkdirSync(targetDir, { recursive: true })
          const resolvedTargetDir = targetDir + path.sep

          for (const entry of body.files) {
            if (!entry || typeof entry.path !== 'string' || typeof entry.base64Data !== 'string') {
              sendJson(res, 400, { ok: false, error: 'files 数组中存在无效文件条目' })
              return
            }
            const safeRel = sanitizeRelPath(entry.path)
            const outFile = path.resolve(targetDir, safeRel)
            if (!outFile.startsWith(resolvedTargetDir)) {
              sendJson(res, 400, { ok: false, error: `禁止越界写入：${entry.path}` })
              return
            }
            fs.mkdirSync(path.dirname(outFile), { recursive: true })
            const buf = Buffer.from(entry.base64Data, 'base64')
            fs.writeFileSync(outFile, buf)
            totalBytes += buf.length
          }
          stagedFilePath = path.resolve(targetDir, primaryRel)
          if (!fs.existsSync(stagedFilePath)) {
            sendJson(res, 400, { ok: false, error: `文件包中缺少主模型文件：${primaryRel}` })
            return
          }
        } else {
          // Mode C: Single binary file (standard GLB)
          const safeName = sanitizeRelPath(path.basename(String(body.filename || 'vegetation-asset.glb')))
          const ext = path.extname(safeName).toLowerCase()
          if (!ALLOWED_MODEL_EXTS.has(ext)) {
            sendJson(res, 400, { ok: false, error: `仅支持导出 .glb / .gltf / .fbx，收到：${safeName}` })
            return
          }
          if (typeof body.base64Data !== 'string' || body.base64Data.length < 4) {
            sendJson(res, 400, { ok: false, error: '缺少模型二进制数据 base64Data' })
            return
          }
          const slug = sanitizeAssetSlug(assetName || safeName)
          if (!assetName) assetName = slug
          const targetDir = path.resolve(stagingRoot, slug)
          fs.mkdirSync(targetDir, { recursive: true })
          const outFile = path.resolve(targetDir, safeName)
          if (!outFile.startsWith(targetDir + path.sep)) {
            sendJson(res, 400, { ok: false, error: '非法文件名' })
            return
          }
          const buf = Buffer.from(body.base64Data, 'base64')
          fs.writeFileSync(outFile, buf)
          stagedFilePath = outFile
          totalBytes = buf.length
        }

        const result = await dispatchFileToBlender({
          filePath: stagedFilePath,
          assetName,
          config: effectiveCfg,
          addonPath,
          lookdev: lookdevPayload,
          spawnFn,
        })
        if (!result.ok) {
          sendJson(res, result.statusCode || 503, { ...result, bytes: totalBytes, assetName })
          return
        }
        sendJson(res, 200, { ...result, bytes: totalBytes, assetName })
      })
      return
    }

    next()
  })
}

export function blenderBridgePlugin() {
  let rootDir = process.cwd()
  return {
    name: 'vegetation-studio-blender-bridge',
    configResolved(config) {
      rootDir = config.root
    },
    configureServer(server) {
      attachBlenderBridgeMiddleware(server.middlewares, rootDir, { projectRoot: rootDir })
    },
    configurePreviewServer(server) {
      attachBlenderBridgeMiddleware(server.middlewares, rootDir, { projectRoot: rootDir })
    },
  }
}
