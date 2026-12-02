#!/usr/bin/env node
// Node ESM E2E orchestrator for Vegetation Studio (F14).
// Uses startAppServer (ephemeral port + isolated temp dataDir) + async-spawned Python Playwright,
// or packaged Vegetation Studio.exe (--exe), with strict pre/post SHA-256 user-data protection.
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startAppServer } from '../../electron/app-server.mjs'
import { killProcessTree, waitForUrl } from '../../electron/dev-runner.mjs'
import { DEFAULT_FIXTURES_DIR, ensureFixtures } from './generate_fixtures.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, '..', '..')
const DEFAULT_EXE_PATH = path.join(REPO_ROOT, 'release', 'win-unpacked', 'Vegetation Studio.exe')
const DEFAULT_BLENDER_CANDIDATES = [
  process.env.BLENDER_BIN,
  'C:\\Users\\ronal\\Documents\\GitHub\\godot\\blender-portable\\blender-4.2.0-windows-x64\\blender.exe',
].filter(Boolean)

function parseArgs(argv) {
  const opts = {
    list: false,
    dryRun: false,
    tier: null,
    caseFilter: [],
    grep: '',
    headed: false,
    exe: false,
    exePath: DEFAULT_EXE_PATH,
    url: null,
    build: false,
    seedData: true,
    blender: false,
    requireBlender: false,
    outDir: null,
    json: false,
    help: false,
  }

  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') opts.help = true
    else if (arg === '--list') opts.list = true
    else if (arg === '--dry-run') opts.dryRun = true
    else if (arg === '--baseline') opts.tier = 'baseline'
    else if (arg.startsWith('--tier=')) opts.tier = arg.slice(7)
    else if (arg.startsWith('--case=')) {
      for (const c of arg.slice(7).split(',')) {
        if (c.trim()) opts.caseFilter.push(c.trim())
      }
    } else if (arg.startsWith('--grep=')) opts.grep = arg.slice(7)
    else if (arg === '--headed') opts.headed = true
    else if (arg === '--exe') opts.exe = true
    else if (arg.startsWith('--exe=')) {
      opts.exe = true
      opts.exePath = path.resolve(arg.slice(6))
    } else if (arg.startsWith('--url=')) opts.url = arg.slice(6)
    else if (arg === '--build') opts.build = true
    else if (arg === '--seed-data') opts.seedData = true
    else if (arg === '--no-seed-data') opts.seedData = false
    else if (arg === '--blender') opts.blender = true
    else if (arg === '--require-blender') {
      opts.blender = true
      opts.requireBlender = true
    } else if (arg.startsWith('--out=')) opts.outDir = path.resolve(arg.slice(6))
    else if (arg === '--json') opts.json = true
    else {
      throw new Error(`Unknown CLI flag: ${arg}`)
    }
  }

  if (opts.tier === null) {
    opts.tier = 'all'
  }
  return opts
}

function printHelp() {
  console.log(`Usage: node scripts/e2e/run_e2e.mjs [options]

Options:
  --list                  List registered E2E cases and exit
  --dry-run               Generate fixtures, print execution plan, verify SHA-256 guard, exit 0
  --baseline              Run baseline checks B1-B6 (alias for --tier=baseline)
  --tier=<list>           Comma-separated tiers: baseline,1,2,3,4,all (default: all)
  --case=<id>             Filter by case ID substring or comma-separated list
  --grep=<pattern>        Filter by ID/title/feature/req pattern
  --headed                Launch visible browser/Electron window
  --exe[=<path>]          Run against packaged Vegetation Studio.exe with isolated VEG_DATA_DIR
  --url=<url>             Attach to already-running server URL
  --build                 Run npm run build before testing
  --seed-data             Seed temp dataDir read-only from user-presets/ & user-textures/ (default)
  --no-seed-data          Start with empty temp dataDir
  --blender               Enable Blender 4.2.0 Cycles GLB verification if available
  --require-blender       Fail if Blender binary is missing
  --out=<dir>             Artifact & report output directory (default: temp dir)
  --json                  Emit machine-readable JSON output
`)
}

function walkFilesSorted(rootDir) {
  if (!fs.existsSync(rootDir)) return []
  const out = []
  const stack = ['']
  while (stack.length > 0) {
    const relDir = stack.pop()
    const absDir = relDir ? path.join(rootDir, relDir) : rootDir
    const entries = fs.readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    for (const ent of entries) {
      const relPath = relDir ? path.join(relDir, ent.name) : ent.name
      const absPath = path.join(absDir, ent.name)
      if (ent.isDirectory()) {
        stack.push(relPath)
      } else if (ent.isFile()) {
        out.push({ relPath: relPath.replace(/\\/g, '/'), absPath })
      }
    }
  }
  out.sort((a, b) => a.relPath.localeCompare(b.relPath))
  return out
}

function hashFileSha256(filePath) {
  const h = crypto.createHash('sha256')
  h.update(fs.readFileSync(filePath))
  return h.digest('hex')
}

function snapshotProtectedTrees() {
  const roots = [
    { label: 'user-presets', dir: path.join(REPO_ROOT, 'user-presets') },
    { label: 'user-textures', dir: path.join(REPO_ROOT, 'user-textures') },
    { label: 'release/win-unpacked/data', dir: path.join(REPO_ROOT, 'release', 'win-unpacked', 'data') },
  ]
  const snapshot = new Map()
  for (const r of roots) {
    if (!fs.existsSync(r.dir)) continue
    const files = walkFilesSorted(r.dir)
    const entries = new Map()
    for (const f of files) {
      const stat = fs.statSync(f.absPath)
      entries.set(f.relPath, { sha256: hashFileSha256(f.absPath), size: stat.size })
    }
    snapshot.set(r.label, entries)
  }
  return snapshot
}

function compareSnapshots(before, after) {
  const diffs = []
  const allLabels = new Set([...before.keys(), ...after.keys()])
  for (const label of allLabels) {
    const bMap = before.get(label) || new Map()
    const aMap = after.get(label) || new Map()
    for (const [rel, bInfo] of bMap.entries()) {
      const aInfo = aMap.get(rel)
      if (!aInfo) {
        diffs.push(`REMOVED: ${label}/${rel}`)
      } else if (aInfo.sha256 !== bInfo.sha256 || aInfo.size !== bInfo.size) {
        diffs.push(`MODIFIED: ${label}/${rel} (${bInfo.sha256.slice(0, 12)} -> ${aInfo.sha256.slice(0, 12)})`)
      }
    }
    for (const rel of aMap.keys()) {
      if (!bMap.has(rel)) {
        diffs.push(`ADDED: ${label}/${rel}`)
      }
    }
  }
  return diffs
}

function detectBlenderBin() {
  for (const cand of DEFAULT_BLENDER_CANDIDATES) {
    if (cand && fs.existsSync(cand)) return cand
  }
  // Check PATH via where/which if needed
  return null
}

async function findFreePorts(count = 2) {
  const servers = []
  try {
    const ports = []
    for (let i = 0; i < count; i++) {
      const port = await new Promise((resolve, reject) => {
        const srv = net.createServer()
        srv.unref()
        srv.on('error', reject)
        srv.listen(0, '127.0.0.1', () => {
          servers.push(srv)
          const addr = srv.address()
          resolve(typeof addr === 'object' && addr ? addr.port : 0)
        })
      })
      ports.push(port)
    }
    return ports
  } finally {
    await Promise.all(servers.map(srv => new Promise(res => srv.close(() => res()))))
  }
}

function spawnAsync(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd || REPO_ROOT,
      env: options.env || process.env,
      stdio: options.stdio || ['ignore', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    if (child.stdout) {
      child.stdout.on('data', chunk => {
        const s = chunk.toString('utf8')
        stdout += s
        if (options.streamOutput) process.stdout.write(s)
      })
    }
    if (child.stderr) {
      child.stderr.on('data', chunk => {
        const s = chunk.toString('utf8')
        stderr += s
        if (options.streamOutput) process.stderr.write(s)
      })
    }
    child.on('error', reject)
    child.on('exit', code => resolve({ code: code ?? 1, stdout, stderr }))
  })
}

function copyDirSeed(srcDir, dstDir) {
  if (!fs.existsSync(srcDir)) return 0
  fs.mkdirSync(dstDir, { recursive: true })
  let count = 0
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (ent.name.endsWith('.bak') || ent.name.endsWith('.tmp')) continue
    const s = path.join(srcDir, ent.name)
    const d = path.join(dstDir, ent.name)
    if (ent.isDirectory()) {
      count += copyDirSeed(s, d)
    } else if (ent.isFile()) {
      fs.copyFileSync(s, d)
      count++
    }
  }
  return count
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function rmDirWithRetries(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return
  await sleep(400)
  try {
    fs.rmSync(dirPath, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 })
  } catch (err) {
    // Fallback second try after short settle
    await sleep(400)
    try {
      fs.rmSync(dirPath, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 })
    } catch {
      console.warn(`Warning: failed to remove temp dir ${dirPath}: ${err?.message || err}`)
    }
  }
}

async function main() {
  let opts
  try {
    opts = parseArgs(process.argv.slice(2))
  } catch (err) {
    console.error(err.message)
    printHelp()
    process.exit(2)
  }

  if (opts.help) {
    printHelp()
    process.exit(0)
  }

  const pyRunner = path.join(__dirname, 'pw_runner.py')

  const pyEnv = { ...process.env, PYTHONUNBUFFERED: '1' }

  // --list mode: single source of truth from pw_runner.py
  if (opts.list) {
    const pyArgs = ['-u', pyRunner, '--list', `--tier=${opts.tier}`]
    if (opts.caseFilter.length) pyArgs.push(`--case=${opts.caseFilter.join(',')}`)
    if (opts.grep) pyArgs.push(`--grep=${opts.grep}`)
    if (opts.json) pyArgs.push('--json')
    const res = await spawnAsync('python', pyArgs, { streamOutput: true, env: pyEnv })
    process.exit(res.code)
  }

  // Always check pre-run SHA-256 across protected directories
  const preHash = snapshotProtectedTrees()
  const fixtures = ensureFixtures(DEFAULT_FIXTURES_DIR)
  const blenderBin = detectBlenderBin()

  if (opts.requireBlender && !blenderBin) {
    console.error('Error: --require-blender set, but Blender 4.2.0 binary was not found.')
    process.exit(2)
  }

  // Query selected cases from Python registry
  const listArgs = ['-u', pyRunner, '--list', '--json', `--tier=${opts.tier}`]
  if (opts.caseFilter.length) listArgs.push(`--case=${opts.caseFilter.join(',')}`)
  if (opts.grep) listArgs.push(`--grep=${opts.grep}`)
  const listRes = await spawnAsync('python', listArgs, { env: pyEnv })
  if (listRes.code !== 0) {
    console.error('Failed to query E2E registry:', listRes.stderr)
    process.exit(listRes.code)
  }
  const registryInfo = JSON.parse(listRes.stdout)

  if (opts.dryRun) {
    const postDryHash = snapshotProtectedTrees()
    const diffs = compareSnapshots(preHash, postDryHash)
    if (diffs.length > 0) {
      console.error('SHA-256 user-data guard FAILED during --dry-run:', diffs)
      process.exit(1)
    }
    const plan = {
      ok: true,
      mode: opts.url ? 'external-url' : (opts.exe ? 'packaged-exe' : 'isolated-app-server'),
      distDirExists: fs.existsSync(path.join(REPO_ROOT, 'dist')),
      exeExists: fs.existsSync(opts.exePath),
      seedData: opts.seedData,
      blenderAvailable: Boolean(blenderBin),
      blenderBin,
      fixturesCount: fixtures.length,
      fixturesDir: DEFAULT_FIXTURES_DIR,
      protectedTreesVerified: [...preHash.keys()],
      selectedCounts: registryInfo.selectedCounts,
      registryCounts: registryInfo.counts,
    }
    if (opts.json) {
      console.log(JSON.stringify(plan, null, 2))
    } else {
      console.log('Vegetation Studio E2E Dry Run Plan:')
      console.log(`  Mode: ${plan.mode}`)
      console.log(`  Fixtures: ${plan.fixturesCount} generated in ${plan.fixturesDir}`)
      console.log(`  Seed Data (read-only copy to temp dataDir): ${plan.seedData}`)
      console.log(`  Blender 4.2.0: ${plan.blenderAvailable ? plan.blenderBin : 'not found (optional)'}`)
      console.log(`  Selected Cases: ${plan.selectedCounts.totalAll} (baseline=${plan.selectedCounts.baseline}, T1=${plan.selectedCounts.tier1}, T2=${plan.selectedCounts.tier2}, T3=${plan.selectedCounts.tier3}, T4=${plan.selectedCounts.tier4})`)
      console.log(`  SHA-256 User-Data Guard: PASS (${plan.protectedTreesVerified.join(', ')})`)
    }
    process.exit(0)
  }

  const distDir = path.join(REPO_ROOT, 'dist')
  if (!opts.url && !opts.exe && (opts.build || !fs.existsSync(distDir))) {
    if (!opts.json) console.log('Building frontend (`npm run build`)...')
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm'
    const buildRes = await spawnAsync(npmCmd, ['run', 'build'], { streamOutput: !opts.json })
    if (buildRes.code !== 0) {
      console.error('npm run build failed:', buildRes.stderr)
      process.exit(buildRes.code)
    }
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'veg-e2e-'))
  const dataDir = path.join(tmpRoot, 'data')
  const userDataDir = path.join(tmpRoot, 'electron-user-data')
  const outDir = opts.outDir || path.join(tmpRoot, 'artifacts')
  fs.mkdirSync(dataDir, { recursive: true })
  fs.mkdirSync(userDataDir, { recursive: true })
  fs.mkdirSync(outDir, { recursive: true })

  if (opts.seedData && !opts.url) {
    copyDirSeed(path.join(REPO_ROOT, 'user-presets'), path.join(dataDir, 'user-presets'))
    copyDirSeed(path.join(REPO_ROOT, 'user-textures'), path.join(dataDir, 'user-textures'))
  }

  let appServer = null
  let exeChild = null
  let pyChild = null
  let baseUrl = opts.url
  let cdpUrl = ''
  let bridgeToken = ''
  let cleaningUp = false

  const cleanup = async () => {
    if (cleaningUp) return
    cleaningUp = true
    if (pyChild) killProcessTree(pyChild)
    if (exeChild) killProcessTree(exeChild)
    if (appServer) {
      try { await appServer.close() } catch {}
    }
    await rmDirWithRetries(tmpRoot)
  }

  process.on('SIGINT', async () => { await cleanup(); process.exit(130) })
  process.on('SIGTERM', async () => { await cleanup(); process.exit(143) })

  try {
    if (opts.url) {
      console.warn(`WARNING: Running against external URL ${opts.url}. Repo user-presets/ may be mutated if URL points to Vite dev server.`)
    } else if (opts.exe) {
      if (!fs.existsSync(opts.exePath)) {
        throw new Error(`Packaged executable not found: ${opts.exePath}`)
      }
      const [freePort, freeCdpPort] = await findFreePorts(2)
      const tokenFile = path.join(tmpRoot, 'bridge-token.json')
      const exeArgs = [
        ...(opts.headed ? [] : ['--headless']),
        '--port', String(freePort),
        '--token-file', tokenFile,
        `--user-data-dir=${userDataDir}`,
        `--remote-debugging-port=${freeCdpPort}`,
      ]
      exeChild = spawn(opts.exePath, exeArgs, {
        cwd: path.dirname(opts.exePath),
        env: {
          ...process.env,
          VEG_DATA_DIR: dataDir,
          VEG_HEADLESS: opts.headed ? '0' : '1',
          VEG_MCP_TOKEN_FILE: tokenFile,
          VEG_BRIDGE_PORT: String(freePort),
        },
        stdio: 'ignore',
        shell: false,
        windowsHide: !opts.headed,
      })
      baseUrl = `http://127.0.0.1:${freePort}`
      cdpUrl = `http://127.0.0.1:${freeCdpPort}`
      await waitForUrl(`${baseUrl}/mcp-bridge/health`, exeChild, 25000)
      await waitForUrl(`${cdpUrl}/json/version`, exeChild, 15000)
      if (fs.existsSync(tokenFile)) {
        try {
          const meta = JSON.parse(fs.readFileSync(tokenFile, 'utf8'))
          bridgeToken = String(meta.token || '')
        } catch {}
      }
    } else {
      appServer = await startAppServer({
        distDir,
        dataDir,
        preferredPort: 0,
        onBridgeCommand: async () => ({ ok: true }),
      })
      baseUrl = appServer.url
      bridgeToken = appServer.token
    }

    // Spawn Python Playwright runner asynchronously so Node HTTP server stays responsive
    const pyArgs = [
      '-u',
      pyRunner,
      `--tier=${opts.tier}`,
      `--base-url=${baseUrl}`,
      `--data-dir=${dataDir}`,
      `--out-dir=${outDir}`,
      `--fixtures-dir=${DEFAULT_FIXTURES_DIR}`,
      `--repo-root=${REPO_ROOT}`,
    ]
    if (opts.caseFilter.length) pyArgs.push(`--case=${opts.caseFilter.join(',')}`)
    if (opts.grep) pyArgs.push(`--grep=${opts.grep}`)
    if (opts.headed) pyArgs.push('--headed')
    if (cdpUrl) pyArgs.push(`--cdp-url=${cdpUrl}`)
    if (bridgeToken) pyArgs.push(`--bridge-token=${bridgeToken}`)
    if (opts.blender && blenderBin) pyArgs.push(`--blender-bin=${blenderBin}`)
    if (opts.requireBlender) pyArgs.push('--require-blender')
    if (opts.url) pyArgs.push('--external-url')
    if (opts.json) pyArgs.push('--json')

    const pyExit = await new Promise((resolve, reject) => {
      pyChild = spawn('python', pyArgs, {
        cwd: REPO_ROOT,
        env: pyEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: false,
        windowsHide: true,
      })
      let outBuf = ''
      let errBuf = ''
      pyChild.stdout.on('data', d => {
        const s = d.toString('utf8')
        outBuf += s
        if (!opts.json) process.stdout.write(s)
      })
      pyChild.stderr.on('data', d => {
        const s = d.toString('utf8')
        errBuf += s
        if (!opts.json) process.stderr.write(s)
      })
      pyChild.on('error', reject)
      pyChild.on('exit', code => resolve({ code: code ?? 1, stdout: outBuf, stderr: errBuf }))
    })
    pyChild = null

    // Post-run SHA-256 verification
    const postHash = snapshotProtectedTrees()
    const diffs = compareSnapshots(preHash, postHash)
    if (diffs.length > 0) {
      console.error('CRITICAL: User-data SHA-256 integrity guard FAILED after E2E run!')
      for (const d of diffs) console.error(`  - ${d}`)
      await cleanup()
      process.exit(1)
    }

    if (opts.json) {
      let pyReport = null
      try { pyReport = JSON.parse(pyExit.stdout) } catch {}
      console.log(JSON.stringify({
        ok: pyExit.code === 0 && diffs.length === 0,
        sha256Guard: 'PASS',
        protectedTrees: [...preHash.keys()],
        report: pyReport,
        stderr: pyExit.stderr || undefined,
      }, null, 2))
    } else {
      console.log(`SHA-256 User-Data Guard: PASS (${[...preHash.keys()].join(', ')} untouched)`)
    }

    await cleanup()
    process.exit(pyExit.code)
  } catch (err) {
    console.error(`E2E orchestrator error: ${err?.stack || err}`)
    await cleanup()
    process.exit(1)
  }
}

void main()
