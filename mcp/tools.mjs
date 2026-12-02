// Shared Vegetation Studio MCP Tool Definitions & Dispatcher.
// Used identically by:
//   1. `mcp/server.mjs` (Stdio MCP server for Antigravity / Claude / Cursor / Codex)
//   2. `electron/app-server.mjs` (Built-in Streamable HTTP `/mcp` endpoint inside Electron `.exe`)
import fs from 'node:fs'
import path from 'node:path'

export const MCP_SERVER_INFO = {
  name: 'vegetation-studio',
  version: '1.0.0',
}

export const MCP_SERVER_INSTRUCTIONS = [
  'MANDATORY ASSET PIPELINE (Hard Gates G0-G5): Whenever creating, replicating, or upgrading stylized 3D plants, trees, shrubs, flowers, grasses, groundcovers, rocks, or diorama scenes in Vegetation Studio, activate and strictly enforce global skill `vegetation-studio-asset-pipeline` (`~/.gemini/config/skills/vegetation-studio-asset-pipeline/SKILL.md`):',
  '- G0 Topology Match: Do NOT shoehorn incompatible legacy presets by tweaking sliders when geometry topology differs.',
  '- G1 3-View Blueprint: For single-view references, generate/inspect multi-view turnarounds before writing geometry or calling MCP mutations; get plan approval for batch (>=3) assets.',
  '- G2 Benchmark Sign-off: For batch (>=3) assets, perfect 1-3 representative benchmarks first and obtain user sign-off before rolling out the rest.',
  '- G3 Zero-Halo 512 Textures: Extract 512x512 RGBA textures with distance-transform RGB dilation and visually audit on split light/dark backdrops; respect inkAspect.',
  '- G4 Visual Multi-View / Cross-Engine Loop: Inspect Hero 3/4 + Top renders (and Blender Cycles reload for Route C2 rocks) via read_file before delivery.',
  '- G5 Contract & Live Verification: Pass tsc/vitest/build, back up & restore user data on desktop packaging, and visually verify live studio_screenshot output.',
].join('\n')

export const MCP_TOOLS = [
  {
    name: 'studio_status',
    description: 'Inspect the running Vegetation Studio desktop app: active workbench (broadleaf / scene / ai / rock / clay), URL, window size, dataDir, and live 3D statistics.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'studio_switch',
    description: 'Switch the live Vegetation Studio window to a specific workbench page (broadleaf, scene, ai, rock, clay, legacy), optionally with URL query params (e.g. preset=bamboo-chibi).',
    inputSchema: {
      type: 'object',
      properties: {
        workbench: { type: 'string', enum: ['broadleaf', 'scene', 'ai', 'rock', 'clay', 'sketch', 'legacy'] },
        query: { type: 'object', additionalProperties: { type: 'string' }, description: 'Optional query params, e.g. { "preset": "lotus-stemmed" }' },
      },
      required: ['workbench'],
    },
  },
  {
    name: 'studio_screenshot',
    description: 'Capture a lossless PNG screenshot of the live Vegetation Studio 3D viewport (or full window) and save it to disk so you can visually inspect the real 3D render.',
    inputSchema: {
      type: 'object',
      properties: {
        outputPath: { type: 'string', description: 'Optional absolute .png path. Defaults to <dataDir>/mcp-screenshots/shot-<timestamp>.png.' },
        target: { type: 'string', enum: ['canvas', 'window'], default: 'canvas', description: '"canvas" captures the 3D WebGL canvas cleanly; "window" captures the entire desktop window UI.' },
      },
    },
  },
  {
    name: 'studio_eval',
    description: 'Run a JavaScript expression/async IIFE inside the active Vegetation Studio workbench (accessing window.__studio, window.__sceneStudio, window.__aiStudio, window.__rockStudio, window.__clayStudio) and return JSON-serializable result.',
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'JavaScript expression or async function body returning JSON-serializable data.' },
      },
      required: ['code'],
    },
  },
  {
    name: 'tree_list_presets',
    description: 'List all built-in plant/tree presets (broadleaf, conifer, palm, bamboo, lotus, underwater, vine, shrubs, grass, fern, flowerbed) and saved user presets in Tree Studio.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'tree_load_preset',
    description: 'Switch to Tree Studio (if needed) and load a built-in preset by ID (e.g. vine-lush-ivy, vine-mixed-creeper, vine-sparse-tendril, underwater-kelp-tall, bamboo-realistic, lotus-stemmed, broadleaf-sakura, palm-tropical).',
    inputSchema: {
      type: 'object',
      properties: {
        presetId: { type: 'string' },
        seed: { type: 'integer', description: 'Optional deterministic random seed.' },
      },
      required: ['presetId'],
    },
  },
  {
    name: 'tree_get_spec',
    description: 'Get the current TreeSpec JSON, live geometry stats (triangles, leaves, branches, ms), lighting mood, wind state, and active custom textures.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'tree_set_params',
    description: 'Update one or more TreeSpec parameters live on the active plant (e.g. {"trunk.height": 6.5, "shading.colorMass": 0.9, "vine.leafSparsity": 0.35, "vine.wrapTightness": 0.9, "bamboo.hollowTop": true, "lotus.withStems": false}) and rebuild immediately.',
    inputSchema: {
      type: 'object',
      properties: {
        params: { type: 'object', description: 'Map of dot-paths to values (e.g. {"leaves.leafSize": 0.72, "shading.leafStyle": "painted"}).' },
      },
      required: ['params'],
    },
  },
  {
    name: 'tree_set_camera_lighting',
    description: 'Adjust Tree Studio camera preset (front/angle/side/top) or explicit 3D camera coordinates, lighting preset (neutral/ghibli/sakura/forest/celestial/underwater), view mode (final/skeleton/crown), and wind animation.',
    inputSchema: {
      type: 'object',
      properties: {
        cameraPreset: { type: 'string', enum: ['front', 'angle', 'side', 'top'] },
        cameraPos: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
        cameraTarget: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
        lighting: { type: 'string', enum: ['neutral', 'ghibli', 'sakura', 'forest', 'celestial', 'underwater'] },
        view: { type: 'string', enum: ['final', 'skeleton', 'crown'] },
        wind: { type: 'boolean' },
      },
    },
  },
  {
    name: 'tree_optimize_lod',
    description: 'Apply LOD optimization level (0=high, 0.42=game, 0.72=mobile, 0.94=distant) or auto-solve to hit an exact target triangle budget.',
    inputSchema: {
      type: 'object',
      properties: {
        level: { type: 'number', minimum: 0, maximum: 1 },
        targetTriangles: { type: 'integer', minimum: 100 },
      },
    },
  },
  {
    name: 'tree_export_glb',
    description: 'Export the active Tree Studio 3D plant directly to a .glb file on disk.',
    inputSchema: {
      type: 'object',
      properties: {
        outputPath: { type: 'string', description: 'Optional absolute .glb path. Defaults to <dataDir>/exports/<name>.glb.' },
        mode: { type: 'string', enum: ['merged', 'separate'], default: 'merged' },
        excludeDecorations: { type: 'boolean', default: false },
        bakeBarkMoss: { type: 'boolean', default: true },
        bakeBarkNormal: { type: 'boolean', default: false },
        exportWindUv: { type: 'boolean', default: true },
      },
    },
  },
  {
    name: 'texture_list',
    description: 'List all saved procedural textures in the user Texture Library and built-in Substance node templates.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'texture_apply',
    description: 'Apply a saved Texture Library item (by savedId) or built-in procedural template (by templateId) directly onto the active 3D tree.',
    inputSchema: {
      type: 'object',
      properties: {
        savedId: { type: 'string' },
        templateId: { type: 'string' },
      },
    },
  },
  {
    name: 'texture_editor_open',
    description: 'Open or close the Substance-style Texture Node Editor for a texture slot (automatically loading the active texture node graph for that slot).',
    inputSchema: {
      type: 'object',
      properties: {
        open: { type: 'boolean', default: true },
        slot: { type: 'string', enum: ['leaf', 'bark', 'needle', 'drape', 'palm', 'bamboo', 'lotusLeaf', 'lotusPetal', 'grass', 'fern', 'flower', 'blossom', 'stemLeaf'] },
      },
    },
  },
  {
    name: 'texture_graph_patch',
    description: 'Inspect or apply atomic GraphTransactionOps to the active Texture Node Graph, optionally saving & applying to 3D.',
    inputSchema: {
      type: 'object',
      properties: {
        ops: { type: 'array', items: { type: 'object' }, description: 'Optional array of GraphTransactionOp objects to patch the active graph.' },
        label: { type: 'string', description: 'Optional undo history label.' },
        saveName: { type: 'string', description: 'If set, saves the resulting graph & PBR maps to Texture Library under this name.' },
      },
    },
  },
  {
    name: 'scene_load_case',
    description: 'Switch to Scene Assembly Studio and load a built-in showcase case (birch-meadow, underwater-reef, vine-tree, vine-rock, vine-wall), or clear the canvas.',
    inputSchema: {
      type: 'object',
      properties: {
        caseId: { type: 'string', description: '"birch-meadow", "underwater-reef", "vine-tree", "vine-rock", "vine-wall", or "clear".' },
      },
      required: ['caseId'],
    },
  },
  {
    name: 'scene_inspect',
    description: 'Inspect the current Scene Assembly Studio state: items (id, name, kind, hostItemId, position, rotation, scale, visible), ground, RVT, grass brush stats, reference comparator, and triangle counts.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'scene_add_item',
    description: 'Add any built-in plant, vine, wall-host, bamboo, lotus, rock, or curated showcase asset to Scene Assembly Studio at optional [x, y, z] position (optionally attached to a hostItemId).',
    inputSchema: {
      type: 'object',
      properties: {
        presetId: { type: 'string', description: 'Preset ID (e.g. vine-lush-ivy, vine-mixed-creeper, wall-host, bamboo-realistic, lotus-stemmed, broadleaf-sakura, rock-boulder, or curated asset ID).' },
        position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
        rotation: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
        scale: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
        hostItemId: { type: 'string', description: 'Optional host item ID to attach climbing vines to.' },
      },
      required: ['presetId'],
    },
  },
  {
    name: 'scene_update_item',
    description: 'Transform (position/rotation/scale), attach/detach hostItemId, select, delete, or open a Scene Assembly Studio item in Tree Studio.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
        rotation: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
        scale: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
        hostItemId: { type: ['string', 'null'], description: 'Optional host item ID to attach to, or null to detach.' },
        delete: { type: 'boolean' },
        openInTreeStudio: { type: 'boolean' },
      },
      required: ['id'],
    },
  },
  {
    name: 'scene_set_reference',
    description: 'Inject a local reference image file (or URL) into Scene Assembly Studio Reference Comparator for visual alignment.',
    inputSchema: {
      type: 'object',
      properties: {
        imagePath: { type: 'string', description: 'Absolute path to local .png/.jpg/.webp image (or http/data URL).' },
        name: { type: 'string' },
        mode: { type: 'string', enum: ['off', 'pip', 'wipe', 'overlay', 'split'], default: 'wipe' },
        opacity: { type: 'number', minimum: 0, maximum: 1 },
        clear: { type: 'boolean', description: 'Set true to clear the active reference image.' },
      },
    },
  },
  {
    name: 'scene_grass_and_terrain',
    description: 'Control Scene Assembly Studio UE Grass Brush (paint/fill/erase/clear), Terrain Material Paint Brush, and UE RVT ground fusion.',
    inputSchema: {
      type: 'object',
      properties: {
        grassAction: { type: 'string', enum: ['paint', 'fill', 'erase', 'clear'] },
        x: { type: 'number' },
        z: { type: 'number' },
        fillCount: { type: 'integer' },
        grassOptions: { type: 'object' },
        terrainAction: { type: 'string', enum: ['paint', 'erase', 'clear'] },
        terrainOptions: { type: 'object' },
        rvt: { type: 'object', description: 'Patch GrassRvtSpec e.g. { "mode": "root-blend", "strength": 0.85 }.' },
        wind: { type: 'boolean' },
      },
    },
  },
  {
    name: 'scene_export_glb',
    description: 'Export the entire assembled Scene Assembly Studio 3D diorama directly to a .glb file on disk.',
    inputSchema: {
      type: 'object',
      properties: {
        outputPath: { type: 'string', description: 'Optional absolute .glb path. Defaults to <dataDir>/exports/<scene>.glb.' },
        mode: { type: 'string', enum: ['merged', 'separate'], default: 'merged' },
        excludeDecorations: { type: 'boolean', default: false },
      },
    },
  },
  {
    name: 'rock_control',
    description: 'Switch to Rock Studio (if needed) and load a rock preset, style, lighting, camera, or patch rock parameters.',
    inputSchema: {
      type: 'object',
      properties: {
        presetId: { type: 'string' },
        style: { type: 'string' },
        lighting: { type: 'string', enum: ['neutral', 'ghibli', 'sakura', 'forest', 'celestial', 'underwater'] },
        camera: { type: 'string', enum: ['front', 'angle', 'side', 'top'] },
        params: { type: 'object' },
      },
    },
  },
  {
    name: 'clay_list_presets',
    description: 'List all 23 built-in matte-clay presets, saved user clay presets, 4 zero-code blueprint species templates, 10 declarative clay primitive types, and the full 67-parameter schema (including QEM LOD decimation & facet style) for Clay Studio.',
    inputSchema: {
      type: 'object',
      properties: {
        includeParamSchema: { type: 'boolean', default: true, description: 'Include full machine-readable 67-param schema & 10 primitive types.' },
      },
    },
  },
  {
    name: 'clay_load_preset',
    description: 'Switch to Clay Studio (if needed) and load a built-in clay preset (presetId e.g. clay-oak, clay-pine, clay-forest-diorama), a zero-code blueprint template (templateId: sakura-tree | tropical-palm | desert-cactus | fantasy-mushroom-tree), or a saved clay preset (savedId), with optional seed/lighting/camera/view.',
    inputSchema: {
      type: 'object',
      properties: {
        presetId: { type: 'string' },
        templateId: { type: 'string', description: 'Zero-code blueprint template ID (sakura-tree, tropical-palm, desert-cactus, fantasy-mushroom-tree).' },
        savedId: { type: 'string', description: 'Saved user clay preset ID from Preset Library.' },
        seed: { type: 'integer' },
        lighting: { type: 'string', enum: ['clay-soft', 'forest-sun', 'warm-sunset'] },
        camera: { type: 'string', enum: ['front', 'angle', 'side', 'top'] },
        view: { type: 'string', enum: ['final', 'clay', 'wireframe'] },
      },
    },
  },
  {
    name: 'clay_get_spec',
    description: 'Inspect the active Clay Studio asset: full ClayAssetSpec JSON, live geometry stats, editMode, and semantic geometric inspection (world bounds, H/W & D/W proportions, all editable skeleton branches, all SDF crown lobes, and all declarative blueprint nodes).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'clay_set_params',
    description: 'Batch-update any ClayAssetSpec parameters via dot-paths (e.g. {"style.barkType":"birch","style.crownMode":"clustered","decorations.canopyFlowers":0.7,"decorations.canopyBerries":0.5,"decorations.baseMushrooms":2,"colors.primary":"#ffe1ec"}) and optionally adjust lighting, camera, view, or 3D editMode.',
    inputSchema: {
      type: 'object',
      properties: {
        params: { type: 'object', description: 'Map of dot-paths to values across all 65 Clay Studio parameters.' },
        lighting: { type: 'string', enum: ['clay-soft', 'forest-sun', 'warm-sunset'] },
        camera: { type: 'string', enum: ['front', 'angle', 'side', 'top'] },
        view: { type: 'string', enum: ['final', 'clay', 'wireframe'] },
        editMode: { type: 'string', enum: ['off', 'lobes', 'branches', 'nodes'] },
      },
    },
  },
  {
    name: 'clay_edit_structure',
    description: 'Directly sculpt Clay Studio geometry structure without writing code: add/edit/remove SDF crown lobes (smooth-union fusion), add/edit/remove skeleton branches, unpack any preset to an editable 10-primitive blueprint, set a complete custom blueprint JSON to invent brand-new clay species, or add/update/remove/duplicate blueprint primitive nodes.',
    inputSchema: {
      type: 'object',
      properties: {
        ops: {
          type: 'array',
          items: { type: 'object' },
          description: 'Array of ClayStructureOp objects: {op:"addLobe"|"editLobe"|"removeLobe"|"addBranch"|"editBranch"|"removeBranch"|"clearEdits"|"unpackToBlueprint"|"setBlueprint"|"exitBlueprint"|"addNode"|"updateNode"|"removeNode"|"duplicateNode", ...}.',
        },
        blueprint: {
          type: 'object',
          description: 'Shorthand to set a complete ClayBlueprintSpec ({ name, nodes: [...] }) directly in blueprint mode.',
        },
        editMode: { type: 'string', enum: ['off', 'lobes', 'branches', 'nodes'] },
      },
    },
  },
  {
    name: 'clay_optimize_lod',
    description: 'Apply topology-preserving QEM mesh decimation / LOD optimization to the active Clay Studio asset (parametric preset, 3D edited tree, or custom blueprint species). Specify either a preset/continuous level (0=high, 0.42=game, 0.68=mobile, 0.85=distant, max 0.90) or an exact targetTriangles budget to auto-solve the minimum decimation level; optionally toggle UV seam protection and low-poly facetStyle (0=smooth clay, 1=crisp hand-sculpted facets).',
    inputSchema: {
      type: 'object',
      properties: {
        level: { type: 'number', minimum: 0, maximum: 0.90, description: 'Decimation strength (0=high, 0.42=game, 0.68=mobile, 0.85=distant).' },
        targetTriangles: { type: 'integer', minimum: 100, maximum: 100000, description: 'Exact target triangle budget; automatically solves the lowest QEM level that hits <= targetTriangles.' },
        preserveSeams: { type: 'boolean', description: 'Protect UV/material seams during edge collapse (default true).' },
        facetStyle: { type: 'number', minimum: 0, maximum: 1, description: 'Blend toward crisp low-poly clay facets (0=smooth welded, 1=hard flat facets).' },
      },
    },
  },
  {
    name: 'clay_export_glb',
    description: 'Export the active Clay Studio 3D matte-clay asset (parametric preset, edited tree, or custom blueprint species) directly to a .glb file on disk.',
    inputSchema: {
      type: 'object',
      properties: {
        outputPath: { type: 'string', description: 'Optional absolute .glb path. Defaults to <dataDir>/exports/<name>.glb.' },
        mode: { type: 'string', enum: ['merged', 'separate'], default: 'separate' },
        excludeDecorations: { type: 'boolean', default: false },
      },
    },
  },
  {
    name: 'blender_send_asset',
    description: 'One-click push the active workbench 3D model (Tree / Scene / AI / Rock / Clay / Sketch Studio) directly into the Blender GUI via the built-in Blender Bridge (live hot-push if Blender bridge is listening, or auto-launch Blender with bootstrap script).',
    inputSchema: {
      type: 'object',
      properties: {
        format: { type: 'string', enum: ['glb', 'gltf-split', 'fbx'], default: 'glb' },
        renderMode: { type: 'string', enum: ['lookdev', 'raw'], description: '"lookdev" (还原渲染导出: match Vegetation Studio stylized shaders, lighting & render) or "raw" (无添加导出: pure native import).' },
        assetName: { type: 'string', description: 'Optional Blender asset name tag (used for replaceSameName deduplication).' },
        collection: { type: 'string', description: 'Target Blender collection name (default: VegetationStudio).' },
        replaceSameName: { type: 'boolean', default: true },
        frameViewport: { type: 'boolean', default: true },
        autoLaunch: { type: 'boolean', default: true },
      },
    },
  },
]

const ALLOWED_SCREENSHOT_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const ALLOWED_GLB_EXTS = new Set(['.glb'])
const ALLOWED_REF_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'])
const VALID_REF_MODES = new Set(['off', 'pip', 'wipe', 'overlay', 'split'])

function assertAllowedPathExt(filePath, allowedExts, label) {
  const raw = String(filePath || '').trim()
  if (!raw || raw.includes('\0')) {
    throw new Error(`Invalid ${label}: empty or contains null byte`)
  }
  const ext = path.extname(raw).toLowerCase()
  if (!allowedExts.has(ext)) {
    throw new Error(`Disallowed ${label} extension "${ext || '(none)'}". Allowed: ${[...allowedExts].join(', ')}`)
  }
}

function mimeFromExt(filePath) {
  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  if (ext === '.webp') return 'image/webp'
  if (ext === '.gif') return 'image/gif'
  if (ext === '.bmp') return 'image/bmp'
  return 'image/png'
}

function assertFiniteVec3(val, label) {
  if (!Array.isArray(val) || val.length !== 3 || val.some(n => typeof n !== 'number' || !Number.isFinite(n))) {
    throw new Error(`Invalid ${label} (expected [x, y, z] finite numbers): ${JSON.stringify(val)}`)
  }
}

function normalizeScaleArg(scale) {
  if (scale === undefined) return undefined
  if (typeof scale === 'number') {
    if (!Number.isFinite(scale)) {
      throw new Error(`Invalid scale (expected finite number or [x, y, z]): ${String(scale)}`)
    }
    return [scale, scale, scale]
  }
  assertFiniteVec3(scale, 'scale')
  return scale
}

async function ensureWorkbench(bridgeCall, workbench, query) {
  const st = await bridgeCall('status', {})
  if (st.workbench !== workbench || (query && Object.keys(query).length > 0)) {
    await bridgeCall('switch', { workbench, query })
  }
}

export async function executeMcpTool(name, args = {}, bridgeCall) {
  switch (name) {
    case 'studio_status':
      return await bridgeCall('status', {})

    case 'studio_switch':
      return await bridgeCall('switch', { workbench: args.workbench, query: args.query })

    case 'studio_screenshot':
      if (args.outputPath !== undefined) {
        assertAllowedPathExt(args.outputPath, ALLOWED_SCREENSHOT_EXTS, 'outputPath')
      }
      return await bridgeCall('screenshot', {
        outputPath: args.outputPath,
        target: args.target ?? 'canvas',
      })

    case 'studio_eval':
      return await bridgeCall('eval', { code: String(args.code ?? '') })

    case 'tree_list_presets': {
      await ensureWorkbench(bridgeCall, 'broadleaf')
      return await bridgeCall('eval', {
        code: `(() => {
          const s = window.__studio;
          return {
            builtIn: s.listPresets(),
            saved: s.presets.list().map(p => ({
              id: p.id,
              name: p.name,
              updatedAt: p.updatedAt,
              ecoCategory: p.ecoCategory ?? (typeof s.inferPresetEcoCategory === 'function' ? s.inferPresetEcoCategory(p) : undefined),
            })),
          };
        })()`,
      })
    }

    case 'tree_load_preset': {
      if (args.seed !== undefined) {
        if (typeof args.seed !== 'number' || !Number.isInteger(args.seed)) {
          throw new Error(`Invalid seed (expected integer): ${String(args.seed)}`)
        }
      }
      await ensureWorkbench(bridgeCall, 'broadleaf')
      return await bridgeCall('eval', {
        code: `(() => {
          const s = window.__studio;
          s.loadPreset(${JSON.stringify(args.presetId)}, ${args.seed === undefined ? 'undefined' : JSON.stringify(args.seed)});
          return { name: s.spec.name, kind: s.spec.kind, seed: s.spec.seed, stats: s.stats };
        })()`,
      })
    }

    case 'tree_get_spec': {
      await ensureWorkbench(bridgeCall, 'broadleaf')
      return await bridgeCall('eval', {
        code: `(() => {
          const s = window.__studio;
          return {
            spec: s.spec,
            stats: s.stats,
            lighting: s.lighting,
            wind: s.wind,
            customTextures: s.customTextureNames(),
          };
        })()`,
      })
    }

    case 'tree_set_params': {
      if (!args.params || typeof args.params !== 'object' || Array.isArray(args.params)) {
        throw new Error('params must be a non-null plain object')
      }
      await ensureWorkbench(bridgeCall, 'broadleaf')
      const params = args.params
      return await bridgeCall('eval', {
        code: `(() => {
          const s = window.__studio;
          const entries = ${JSON.stringify(Object.entries(params))};
          for (const [k, v] of entries) s.setParam(k, v);
          return { applied: entries.length, name: s.spec.name, stats: s.stats };
        })()`,
      })
    }

    case 'tree_set_camera_lighting': {
      await ensureWorkbench(bridgeCall, 'broadleaf')
      return await bridgeCall('eval', {
        code: `(() => {
          const s = window.__studio;
          const a = ${JSON.stringify(args)};
          if (a.lighting) s.setLighting(a.lighting);
          if (a.view) s.setView(a.view);
          if (typeof a.wind === 'boolean') s.setWind(a.wind);
          if (a.cameraPreset) s.setCameraPreset(a.cameraPreset);
          if (Array.isArray(a.cameraPos) && a.cameraPos.length === 3) {
            const t = Array.isArray(a.cameraTarget) && a.cameraTarget.length === 3 ? a.cameraTarget : [undefined, undefined, undefined];
            s.setCamera(a.cameraPos[0], a.cameraPos[1], a.cameraPos[2], t[0], t[1], t[2]);
          }
          return { ok: true, lighting: s.lighting, wind: s.wind, stats: s.stats };
        })()`,
      })
    }

    case 'tree_optimize_lod': {
      await ensureWorkbench(bridgeCall, 'broadleaf')
      return await bridgeCall('eval', {
        code: `(() => window.__studio.setLod(${JSON.stringify({ level: args.level, targetTriangles: args.targetTriangles })}))()`,
      })
    }

    case 'tree_export_glb': {
      if (args.outputPath !== undefined) {
        assertAllowedPathExt(args.outputPath, ALLOWED_GLB_EXTS, 'outputPath')
      }
      await ensureWorkbench(bridgeCall, 'broadleaf')
      const opts = {
        mode: args.mode ?? 'merged',
        excludeDecorations: Boolean(args.excludeDecorations),
        bakeBarkMoss: args.bakeBarkMoss !== false,
        bakeProceduralBark: args.bakeProceduralBark !== false,
        bakeBarkNormal: args.bakeBarkNormal !== false,
        bakeGrassTexture: args.bakeGrassTexture !== false,
        exportWindUv: args.exportWindUv !== false,
      }
      const exported = await bridgeCall('eval', {
        code: `(async () => await window.__studio.exportGlbBase64(${JSON.stringify(opts)}))()`,
      })
      return await bridgeCall('writeExportFile', {
        outputPath: args.outputPath,
        defaultFilename: exported.filename || 'vegetation.glb',
        base64: exported.base64,
      })
    }

    case 'texture_list': {
      const st = await bridgeCall('status', {})
      if (st.workbench !== 'broadleaf' && st.workbench !== 'ai') {
        await bridgeCall('switch', { workbench: 'broadleaf' })
      }
      return await bridgeCall('eval', {
        code: `(async () => {
          const host = window.__studio || window.__aiStudio;
          await (host.textures.store.ensureLoaded?.() ?? host.textures.store.ready?.());
          const saved = host.textures.store.list().map(t => ({
            id: t.id, name: t.name, category: t.category, targetSlot: t.targetSlot, resolution: t.resolution, updatedAt: t.updatedAt,
          }));
          const schema = host.textures.agent.getSchema();
          return { saved, templates: schema.templates ?? [] };
        })()`,
      })
    }

    case 'texture_apply': {
      const st = await bridgeCall('status', {})
      if (st.workbench !== 'broadleaf' && st.workbench !== 'ai') {
        await bridgeCall('switch', { workbench: 'broadleaf' })
      }
      return await bridgeCall('eval', {
        code: `(async () => {
          const host = window.__studio || window.__aiStudio;
          await (host.textures.store.ensureLoaded?.() ?? host.textures.store.ready?.());
          if (${JSON.stringify(args.savedId ?? null)}) {
            const ok = await host.textures.library.applySavedById(${JSON.stringify(args.savedId)});
            return { ok, kind: 'saved', id: ${JSON.stringify(args.savedId)} };
          }
          if (${JSON.stringify(args.templateId ?? null)}) {
            const ok = await host.textures.library.applyTemplateById(${JSON.stringify(args.templateId)});
            return { ok, kind: 'template', id: ${JSON.stringify(args.templateId)} };
          }
          throw new Error('Provide either savedId or templateId');
        })()`,
      })
    }

    case 'texture_editor_open': {
      const st = await bridgeCall('status', {})
      if (st.workbench !== 'broadleaf' && st.workbench !== 'ai') {
        await bridgeCall('switch', { workbench: 'broadleaf' })
      }
      const open = args.open !== false
      const slotArg = args.slot !== undefined ? JSON.stringify(args.slot) : 'undefined'
      return await bridgeCall('eval', {
        code: `(async () => {
          const host = window.__studio || window.__aiStudio;
          if (${JSON.stringify(open)}) {
            await (host.textures.store.ensureLoaded?.() ?? host.textures.store.ready?.());
            await host.textures.openEditor(${slotArg});
            return { open: true, graph: host.textures.editor.getGraph() };
          }
          host.textures.closeEditor();
          return { open: false };
        })()`,
      })
    }

    case 'texture_graph_patch': {
      const st = await bridgeCall('status', {})
      if (st.workbench !== 'broadleaf' && st.workbench !== 'ai') {
        await bridgeCall('switch', { workbench: 'broadleaf' })
      }
      return await bridgeCall('eval', {
        code: `(async () => {
          const host = window.__studio || window.__aiStudio;
          const ag = host.textures.agent;
          const ops = ${JSON.stringify(args.ops ?? null)};
          let patchResult = null;
          if (Array.isArray(ops) && ops.length > 0) {
            patchResult = ag.applyPatch(ops, ${JSON.stringify(args.label ?? 'MCP patch')});
          }
          let saved = null;
          if (${JSON.stringify(args.saveName ?? null)}) {
            const it = await ag.saveAndApply(${JSON.stringify(args.saveName)});
            saved = { id: it.id, name: it.name, targetSlot: it.targetSlot };
          }
          return { patchResult, saved, graph: ag.getGraph() };
        })()`,
      })
    }

    case 'scene_load_case': {
      await ensureWorkbench(bridgeCall, 'scene')
      if (args.caseId === 'clear') {
        return await bridgeCall('eval', {
          code: `(async () => { await window.__sceneStudio.clearScene(); return window.__sceneStudio.stats(); })()`,
        })
      }
      return await bridgeCall('eval', {
        code: `(async () => {
          const ok = await window.__sceneStudio.loadCase(${JSON.stringify(args.caseId)});
          if (ok === false) throw new Error('Unknown scene case ID: ' + ${JSON.stringify(args.caseId)});
          return window.__sceneStudio.stats();
        })()`,
      })
    }

    case 'scene_inspect': {
      await ensureWorkbench(bridgeCall, 'scene')
      return await bridgeCall('eval', {
        code: `(() => {
          const sc = window.__sceneStudio;
          return {
            name: sc.scene.name,
            backdrop: sc.scene.backdrop,
            wind: sc.scene.wind,
            ground: sc.scene.ground,
            rvt: sc.rvt.get(),
            reference: sc.getReference(),
            stats: sc.stats(),
            items: sc.scene.items.map(i => ({
              id: i.id, name: i.name, kind: i.kind, category: i.category,
              ...(i.hostItemId ? { hostItemId: i.hostItemId } : {}),
              ecoCategory: i.ecoCategory ?? (typeof sc.inferItemEcoCategory === 'function' ? sc.inferItemEcoCategory(i) : undefined),
              position: i.position, rotation: i.rotation, scale: i.scale, visible: i.visible,
            })),
          };
        })()`,
      })
    }

    case 'scene_add_item': {
      if (args.position !== undefined) assertFiniteVec3(args.position, 'position')
      if (args.rotation !== undefined) assertFiniteVec3(args.rotation, 'rotation')
      const normScale = normalizeScaleArg(args.scale)
      await ensureWorkbench(bridgeCall, 'scene')
      return await bridgeCall('eval', {
        code: `(async () => {
          const sc = window.__sceneStudio;
          const id = await sc.addPreset(${JSON.stringify(args.presetId)}, ${JSON.stringify(args.position ?? undefined)});
          if (!id) throw new Error('Unknown preset or asset ID: ' + ${JSON.stringify(args.presetId)});
          if (${JSON.stringify(typeof args.hostItemId === 'string')} && typeof sc.setItemHost === 'function') {
            const hostOk = await sc.setItemHost(id, ${JSON.stringify(args.hostItemId ?? null)});
            if (hostOk === false) {
              if (typeof sc.select === 'function' && typeof sc.deleteSelected === 'function') {
                sc.select(id);
                await sc.deleteSelected();
              }
              if (Array.isArray(sc.scene?.items)) {
                const orphanIdx = sc.scene.items.findIndex(i => i.id === id);
                if (orphanIdx >= 0) sc.scene.items.splice(orphanIdx, 1);
              }
              throw new Error('Unknown or invalid hostItemId: ' + ${JSON.stringify(args.hostItemId)});
            }
          }
          if (${JSON.stringify(Boolean(args.rotation || normScale))}) {
            sc.setItemTransform(id, ${JSON.stringify({ ...(args.rotation ? { rotation: args.rotation } : {}), ...(normScale ? { scale: normScale } : {}) })});
          }
          return { id, stats: sc.stats() };
        })()`,
      })
    }

    case 'scene_update_item': {
      if (args.position !== undefined) assertFiniteVec3(args.position, 'position')
      if (args.rotation !== undefined) assertFiniteVec3(args.rotation, 'rotation')
      const normScale = normalizeScaleArg(args.scale)
      await ensureWorkbench(bridgeCall, 'scene')
      return await bridgeCall('eval', {
        code: `(async () => {
          const sc = window.__sceneStudio;
          const id = ${JSON.stringify(args.id)};
          if (Array.isArray(sc.scene?.items) && !sc.scene.items.some(i => i.id === id)) {
            throw new Error('Unknown scene item ID: ' + id);
          }
          if (${JSON.stringify(Boolean(args.delete))}) {
            sc.select(id);
            await sc.deleteSelected();
            return { deleted: id, stats: sc.stats() };
          }
          if (${JSON.stringify(args.hostItemId !== undefined)} && typeof sc.setItemHost === 'function') {
            const hostOk = await sc.setItemHost(id, ${JSON.stringify(args.hostItemId ?? null)});
            if (hostOk === false) throw new Error('Unknown or invalid hostItemId: ' + ${JSON.stringify(args.hostItemId)});
          }
          if (${JSON.stringify(Boolean(args.position || args.rotation || normScale))}) {
            sc.setItemTransform(id, ${JSON.stringify({
              ...(args.position ? { position: args.position } : {}),
              ...(args.rotation ? { rotation: args.rotation } : {}),
              ...(normScale ? { scale: normScale } : {}),
            })});
          }
          if (${JSON.stringify(Boolean(args.openInTreeStudio))}) {
            const ok = await sc.openInTreeStudio(id);
            return { openedInTreeStudio: id, ok: Boolean(ok) };
          }
          return { updated: id, stats: sc.stats() };
        })()`,
      })
    }

    case 'scene_set_reference': {
      await ensureWorkbench(bridgeCall, 'scene')
      if (args.clear) {
        return await bridgeCall('eval', { code: `(() => { window.__sceneStudio.clearReferenceImage(); return { cleared: true }; })()` })
      }
      let src = String(args.imagePath ?? '').trim()
      let refName = args.name || (src ? path.basename(src) : 'reference.png')
      if (src) {
        if (src.startsWith('http://') || src.startsWith('https://')) {
          // Safe remote image URL
        } else if (src.startsWith('data:')) {
          if (!/^data:image\/(png|jpeg|jpg|webp|gif|bmp);/i.test(src)) {
            throw new Error('Disallowed reference image data URL MIME type')
          }
        } else if (/^[a-zA-Z][a-zA-Z0-9+.-]+:/.test(src)) {
          throw new Error(`Disallowed reference image URI scheme: ${src.slice(0, src.indexOf(':') + 1)}`)
        } else {
          assertAllowedPathExt(src, ALLOWED_REF_IMAGE_EXTS, 'reference image')
          if (!fs.existsSync(src)) throw new Error(`Reference image not found: ${src}`)
          const buf = fs.readFileSync(src)
          src = `data:${mimeFromExt(src)};base64,${buf.toString('base64')}`
        }
      }
      const mode = typeof args.mode === 'string' && VALID_REF_MODES.has(args.mode) ? args.mode : 'wipe'
      return await bridgeCall('eval', {
        code: `(() => {
          window.__sceneStudio.setReferenceImage(${JSON.stringify(src)}, ${JSON.stringify(refName)}, ${JSON.stringify({
            mode,
            ...(typeof args.opacity === 'number' ? { opacity: args.opacity } : {}),
          })});
          return window.__sceneStudio.getReference();
        })()`,
      })
    }

    case 'scene_grass_and_terrain': {
      await ensureWorkbench(bridgeCall, 'scene')
      return await bridgeCall('eval', {
        code: `(() => {
          const sc = window.__sceneStudio;
          const a = ${JSON.stringify(args)};
          const out = {};
          if (a.grassOptions) sc.grassBrush.setOptions(a.grassOptions);
          if (a.grassAction === 'paint') out.grassAdded = sc.grassBrush.paintAt(a.x ?? 0, a.z ?? 0);
          else if (a.grassAction === 'fill') out.grassFilled = sc.grassBrush.fillMeadow(a.fillCount ?? 360);
          else if (a.grassAction === 'erase') out.grassRemoved = sc.grassBrush.eraseAt(a.x ?? 0, a.z ?? 0);
          else if (a.grassAction === 'clear') { sc.grassBrush.clear(); out.grassCleared = true; }
          if (a.terrainOptions) sc.terrainBrush.setOptions(a.terrainOptions);
          if (a.terrainAction === 'paint') out.terrainPainted = sc.terrainBrush.paintAt(a.x ?? 0, a.z ?? 0, false);
          else if (a.terrainAction === 'erase') out.terrainErased = sc.terrainBrush.paintAt(a.x ?? 0, a.z ?? 0, true);
          else if (a.terrainAction === 'clear') { sc.terrainBrush.clear(); out.terrainCleared = true; }
          if (a.rvt) out.rvt = sc.rvt.set(a.rvt);
          if (typeof a.wind === 'boolean') { sc.setWind(a.wind); out.wind = a.wind; }
          out.stats = sc.stats();
          return out;
        })()`,
      })
    }

    case 'scene_export_glb': {
      if (args.outputPath !== undefined) {
        assertAllowedPathExt(args.outputPath, ALLOWED_GLB_EXTS, 'outputPath')
      }
      await ensureWorkbench(bridgeCall, 'scene')
      const opts = {
        mode: args.mode ?? 'merged',
        excludeDecorations: Boolean(args.excludeDecorations),
        bakeBarkMoss: args.bakeBarkMoss !== false,
        bakeProceduralBark: args.bakeProceduralBark !== false,
        bakeBarkNormal: args.bakeBarkNormal !== false,
        bakeGrassTexture: args.bakeGrassTexture !== false,
      }
      const exported = await bridgeCall('eval', {
        code: `(async () => await window.__sceneStudio.exportGlbBase64(${JSON.stringify(opts)}))()`,
      })
      return await bridgeCall('writeExportFile', {
        outputPath: args.outputPath,
        defaultFilename: exported.filename || 'assembly-scene.glb',
        base64: exported.base64,
      })
    }

    case 'rock_control': {
      await ensureWorkbench(bridgeCall, 'rock')
      return await bridgeCall('eval', {
        code: `(() => {
          const r = window.__rockStudio;
          const a = ${JSON.stringify(args)};
          if (a.presetId) r.setPreset(a.presetId);
          if (a.style) r.setStyle(a.style);
          if (a.lighting) r.setLighting(a.lighting);
          if (a.camera) r.setCamera(a.camera);
          if (a.params && typeof a.params === 'object') {
            for (const [k, v] of Object.entries(a.params)) r.setParam(k, v, true);
          }
          return { spec: r.getSpec(), stats: r.stats() };
        })()`,
      })
    }

    case 'clay_list_presets': {
      await ensureWorkbench(bridgeCall, 'clay')
      const includeSchema = args.includeParamSchema !== false
      return await bridgeCall('eval', {
        code: `(async () => {
          const c = window.__clayStudio;
          await c.presets.ready();
          const schema = ${JSON.stringify(includeSchema)} ? c.getParamSchema() : undefined;
          return {
            builtIn: c.listPresets(),
            saved: c.presets.list().map(p => ({ id: p.id, name: p.name, kindLabel: p.kindLabel, triangles: p.triangles, updatedAt: p.updatedAt })),
            blueprintTemplates: c.listBlueprintTemplates(),
            ...(schema ? {
              primitiveTypes: schema.primitiveTypes,
              materialSlots: schema.materialSlots,
              paramSchema: schema.params,
            } : {}),
          };
        })()`,
      })
    }

    case 'clay_load_preset': {
      if (args.seed !== undefined && (typeof args.seed !== 'number' || !Number.isInteger(args.seed))) {
        throw new Error(`Invalid seed (expected integer): ${String(args.seed)}`)
      }
      await ensureWorkbench(bridgeCall, 'clay')
      return await bridgeCall('eval', {
        code: `(async () => {
          const c = window.__clayStudio;
          const a = ${JSON.stringify(args)};
          if (a.savedId) {
            await c.presets.ready();
            const hit = c.presets.list().find(p => p.id === a.savedId);
            if (!hit) throw new Error('Unknown saved clay preset ID: ' + a.savedId);
            if (hit.payload?.mode === 'blueprint' && hit.payload?.blueprint) {
              c.setBlueprint(hit.payload.blueprint);
            } else {
              c.setPreset(hit.payload?.archetype || 'clay-pine', hit.payload?.seed);
              if (hit.payload) c.setParams({ scale: hit.payload.scale });
            }
          } else if (a.templateId) {
            c.loadBlueprintTemplate(a.templateId);
          } else if (a.presetId) {
            c.setPreset(a.presetId, a.seed);
          }
          if (typeof a.seed === 'number' && !a.presetId) c.setParam('seed', a.seed);
          if (a.lighting) c.setLighting(a.lighting);
          if (a.camera) c.setCamera(a.camera);
          if (a.view) c.setView(a.view);
          return { spec: c.getSpec(), stats: c.stats(), inspection: c.getInspection() };
        })()`,
      })
    }

    case 'clay_get_spec': {
      await ensureWorkbench(bridgeCall, 'clay')
      return await bridgeCall('eval', {
        code: `(() => {
          const c = window.__clayStudio;
          return {
            spec: c.getSpec(),
            stats: c.stats(),
            inspection: c.getInspection(),
            editMode: c.getEditMode(),
          };
        })()`,
      })
    }

    case 'clay_set_params': {
      await ensureWorkbench(bridgeCall, 'clay')
      return await bridgeCall('eval', {
        code: `(() => {
          const c = window.__clayStudio;
          const a = ${JSON.stringify(args)};
          if (a.params && typeof a.params === 'object') {
            c.setParams(a.params);
          }
          if (a.lighting) c.setLighting(a.lighting);
          if (a.camera) c.setCamera(a.camera);
          if (a.view) c.setView(a.view);
          if (a.editMode) c.setEditMode(a.editMode);
          return { spec: c.getSpec(), stats: c.stats(), inspection: c.getInspection() };
        })()`,
      })
    }

    case 'clay_edit_structure': {
      await ensureWorkbench(bridgeCall, 'clay')
      return await bridgeCall('eval', {
        code: `(() => {
          const c = window.__clayStudio;
          const a = ${JSON.stringify(args)};
          let res;
          if (a.blueprint && typeof a.blueprint === 'object') {
            res = c.setBlueprint(a.blueprint);
          }
          if (Array.isArray(a.ops) && a.ops.length > 0) {
            res = c.editStructure(a.ops);
          }
          if (a.editMode) c.setEditMode(a.editMode);
          return res || { spec: c.getSpec(), stats: c.stats(), inspection: c.getInspection() };
        })()`,
      })
    }

    case 'clay_optimize_lod': {
      await ensureWorkbench(bridgeCall, 'clay')
      return await bridgeCall('eval', {
        code: `(() => window.__clayStudio.optimizeLod(${JSON.stringify({
          ...(typeof args.level === 'number' ? { level: args.level } : {}),
          ...(typeof args.targetTriangles === 'number' ? { targetTriangles: args.targetTriangles } : {}),
          ...(typeof args.preserveSeams === 'boolean' ? { preserveSeams: args.preserveSeams } : {}),
          ...(typeof args.facetStyle === 'number' ? { facetStyle: args.facetStyle } : {}),
        })}))()`,
      })
    }

    case 'clay_export_glb': {
      if (args.outputPath !== undefined) {
        assertAllowedPathExt(args.outputPath, ALLOWED_GLB_EXTS, 'outputPath')
      }
      await ensureWorkbench(bridgeCall, 'clay')
      const opts = {
        mode: args.mode ?? 'separate',
        excludeDecorations: Boolean(args.excludeDecorations),
      }
      const exported = await bridgeCall('eval', {
        code: `(async () => {
          const c = window.__clayStudio;
          const sp = c.getSpec();
          const base64 = await c.exportGlbBase64(${JSON.stringify(opts)});
          const slug = (sp.mode === 'blueprint' && sp.blueprint?.name ? 'clay-' + sp.blueprint.name : sp.archetype) + '-s' + sp.seed;
          return { filename: slug.replace(/[^\\w\\u4e00-\\u9fa5-]+/g, '-') + '.glb', base64 };
        })()`,
      })
      return await bridgeCall('writeExportFile', {
        outputPath: args.outputPath,
        defaultFilename: exported.filename || 'clay-asset.glb',
        base64: exported.base64,
      })
    }

    case 'blender_send_asset': {
      return await bridgeCall('eval', {
        code: `(async () => {
          const fn = window.__blenderBridgeSend;
          if (typeof fn !== 'function') {
            throw new Error('Active workbench does not expose Blender Bridge (switch to broadleaf, scene, ai, rock, clay, or sketch)');
          }
          const a = ${JSON.stringify(args || {})};
          return await fn({
            format: a.format || 'glb',
            renderMode: (a.renderMode === 'raw' || a.renderMode === 'lookdev') ? a.renderMode : undefined,
            assetName: typeof a.assetName === 'string' ? a.assetName : undefined,
            collection: typeof a.collection === 'string' ? a.collection : undefined,
            replaceSameName: typeof a.replaceSameName === 'boolean' ? a.replaceSameName : undefined,
            frameViewport: typeof a.frameViewport === 'boolean' ? a.frameViewport : undefined,
            autoLaunch: typeof a.autoLaunch === 'boolean' ? a.autoLaunch : undefined,
          });
        })()`,
      })
    }

    default:
      throw new Error(`Unknown MCP tool: ${name}`)
  }
}

/** Handle a single MCP JSON-RPC 2.0 request object (shared by Stdio & Streamable HTTP transports). */
export async function handleMcpJsonRpc(msg, bridgeCall) {
  const id = msg?.id
  const method = msg?.method
  const params = msg?.params ?? {}

  if (!method) {
    return { jsonrpc: '2.0', id: id ?? null, error: { code: -32600, message: 'Invalid Request: missing method' } }
  }

  // Notifications carry no id and expect no JSON-RPC response
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
    return null
  }

  try {
    if (method === 'initialize') {
      const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '2024-11-05'
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: requested,
          capabilities: { tools: { listChanged: false } },
          serverInfo: MCP_SERVER_INFO,
          instructions: MCP_SERVER_INSTRUCTIONS,
        },
      }
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} }
    }

    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } }
    }

    if (method === 'tools/call') {
      const toolName = String(params.name ?? '')
      const toolArgs = params.arguments && typeof params.arguments === 'object' ? params.arguments : {}
      const result = await executeMcpTool(toolName, toolArgs, bridgeCall)
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
          isError: false,
        },
      }
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    }
  } catch (err) {
    if (method === 'tools/call') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: `Error executing ${params.name}: ${err instanceof Error ? err.message : String(err)}` }],
          isError: true,
        },
      }
    }
    return {
      jsonrpc: '2.0',
      id: id ?? null,
      error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
    }
  }
}
