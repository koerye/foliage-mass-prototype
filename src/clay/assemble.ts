import {
  Box3,
  BufferGeometry,
  Group,
  Mesh,
  Vector3,
} from 'three'
import {
  buildClayBlueprint,
  createDefaultBlueprintNode,
  extractPresetBlueprint,
  type BlueprintNodeSnapshot,
} from './blueprint'
import { CLAY_LOD_PRESETS, decimateClayGroup } from './decimate'
import { buildClayForestDiorama } from './diorama'
import {
  buildClayBlossomBush,
  buildClayCattails,
  buildClayFern,
  buildClayFloorVignette,
  buildClayGrassSprig,
  buildClayLog,
  buildClayLogPile,
  buildClayMossMound,
  buildClayMushrooms,
  buildClayPebbles,
  buildClayRosette,
  buildClayRoundBush,
  buildClaySprout,
  buildClayStump,
  buildClayYellowBush,
} from './floor-props'
import { ensureClayGeometryAttributes, groundObjectToZero } from './geometry-kit'
import { createClayMaterialSet, type ClayMaterialSet } from './materials'
import {
  cloneClayBlueprint,
  cloneClaySpec,
  isClayPrimitiveType,
  parseClayBlueprint,
  parseClaySpec,
  type ClayArchetype,
  type ClayAssetSpec,
  type ClayBlueprintNode,
  type ClayBlueprintSpec,
  type ClayBranchEdit,
  type ClayLobeEdit,
  type ClayOptimizeSpec,
  type ClayPrimitiveType,
  type ClaySpecMode,
} from './spec'
import {
  buildClayAutumnTree,
  buildClayBirch,
  buildClayCypress,
  buildClayLinden,
  buildClayOak,
  buildClayPine,
  buildClaySpreadingTree,
  type EditableClayBranchSnapshot,
  type EditableClayLobeSnapshot,
  type EditableClayStructure,
} from './trees'

export interface ClayBuildStats {
  /** Number of rendered Mesh parts (draw-call groups) */
  parts: number
  /** Total vertex count across all meshes */
  vertices: number
  /** Total triangle count across all meshes (after QEM decimation if enabled) */
  triangles: number
  /** Original unreduced triangle count before QEM decimation */
  sourceTriangles: number
  /** Achieved triangle reduction percentage [0..95] */
  reductionPct: number
  /** Synchronous CPU build duration in milliseconds */
  ms: number
}

export interface ClayInspection {
  mode: ClaySpecMode
  archetype: ClayArchetype
  bounds: {
    min: [number, number, number]
    max: [number, number, number]
    size: [number, number, number]
  }
  proportions: {
    heightToWidth: number
    depthToWidth: number
  }
  branches: EditableClayBranchSnapshot[]
  lobes: EditableClayLobeSnapshot[]
  blueprintNodes: BlueprintNodeSnapshot[]
}

export interface BuiltClayAsset {
  /** Grounded root Three.js Group (world bounds.min.y === 0) */
  group: Group
  /** Normalized, strictly clamped spec used to generate this asset */
  spec: ClayAssetSpec
  /** Exact world-space bounding box after grounding to y = 0 */
  bounds: Box3
  /** Geometry and timing telemetry for studio HUD and tests */
  stats: ClayBuildStats
  /** Semantic geometric introspection for 3D Viewport Editor & Agent MCP */
  inspection: ClayInspection
  /** Owned matte-clay PBR material set shared across all asset meshes */
  materials: ClayMaterialSet
  /** Cleanly disposes all generated BufferGeometries and owned materials */
  dispose(): void
}

function dispatchClayBuilder(
  spec: ClayAssetSpec,
  materials: ClayMaterialSet,
): Group {
  if (spec.mode === 'blueprint') {
    return buildClayBlueprint(spec, materials)
  }

  const archetype: ClayArchetype = spec.archetype

  switch (archetype) {
    // ---- Trees (7) ----
    case 'clay-pine':
      return buildClayPine(spec, materials)
    case 'clay-oak':
      return buildClayOak(spec, materials)
    case 'clay-spreading':
      return buildClaySpreadingTree(spec, materials)
    case 'clay-linden':
      return buildClayLinden(spec, materials)
    case 'clay-birch':
      return buildClayBirch(spec, materials)
    case 'clay-cypress':
      return buildClayCypress(spec, materials)
    case 'clay-autumn-tree':
      return buildClayAutumnTree(spec, materials)

    // ---- Shrubs (3) ----
    case 'clay-blossom-bush':
      return buildClayBlossomBush(spec, materials)
    case 'clay-round-bush':
      return buildClayRoundBush(spec, materials)
    case 'clay-yellow-bush':
      return buildClayYellowBush(spec, materials)

    // ---- Plants & Ferns (5) ----
    case 'clay-grass-sprig':
      return buildClayGrassSprig(spec, materials)
    case 'clay-rosette':
      return buildClayRosette(spec, materials)
    case 'clay-cattails':
      return buildClayCattails(spec, materials)
    case 'clay-fern':
      return buildClayFern(spec, materials)
    case 'clay-sprout':
      return buildClaySprout(spec, materials)

    // ---- Forest-Floor Props (6) ----
    case 'clay-stump':
      return buildClayStump(spec, materials)
    case 'clay-pebbles':
      return buildClayPebbles(spec, materials)
    case 'clay-moss-mound':
      return buildClayMossMound(spec, materials)
    case 'clay-log':
      return buildClayLog(spec, materials)
    case 'clay-log-pile':
      return buildClayLogPile(spec, materials)
    case 'clay-mushrooms':
      return buildClayMushrooms(spec, materials)

    // ---- Dioramas (2) ----
    case 'clay-floor-vignette':
      return buildClayFloorVignette(spec, materials)
    case 'clay-forest-diorama':
      return buildClayForestDiorama(spec, materials)
  }
}

/**
 * Unified Clay Studio asset builder covering all 23 catalog presets with zero
 * fallback stubs. Strictly normalizes input via `parseClaySpec`, grounds exact
 * world `minY === 0`, computes geometry/timing stats, and returns an idempotent
 * `dispose()` handle.
 */
export function buildClayAsset(rawSpec: ClayAssetSpec): BuiltClayAsset {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const spec = parseClaySpec(rawSpec)
  const materials = createClayMaterialSet(spec)

  const group = dispatchClayBuilder(spec, materials)
  group.userData.clayArchetype = spec.archetype
  group.userData.claySeed = spec.seed
  group.userData.claySpec = spec

  // Real-time QEM edge-collapse decimation (0 ms passthrough when level <= 0.005 & facetStyle <= 0.02)
  let sourceTriangles = 0
  if (spec.optimize.level > 0.005 || spec.optimize.facetStyle > 0.02) {
    const decRes = decimateClayGroup(group, {
      level: spec.optimize.level,
      preserveSeams: spec.optimize.preserveSeams,
      facetStyle: spec.optimize.facetStyle,
    })
    sourceTriangles = decRes.beforeTriangles
  }

  let parts = 0
  let vertices = 0
  let triangles = 0
  const geometries = new Set<BufferGeometry>()

  group.traverse(obj => {
    if (obj instanceof Mesh) {
      parts++
      obj.castShadow = true
      obj.receiveShadow = true
      const geo = obj.geometry as BufferGeometry
      ensureClayGeometryAttributes(geo)
      geometries.add(geo)

      const pos = geo.getAttribute('position')
      if (pos) {
        vertices += pos.count
        const idx = geo.getIndex()
        triangles += idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3)
      }
    }
  })

  if (sourceTriangles <= 0) sourceTriangles = triangles
  const reductionPct =
    sourceTriangles > 0
      ? Math.max(0, Number((((sourceTriangles - triangles) / sourceTriangles) * 100).toFixed(1)))
      : 0

  const bounds = groundObjectToZero(group)
  const size = bounds.isEmpty() ? new Vector3(0, 0, 0) : bounds.getSize(new Vector3())
  const minPt = bounds.isEmpty() ? new Vector3(0, 0, 0) : bounds.min
  const maxPt = bounds.isEmpty() ? new Vector3(0, 0, 0) : bounds.max
  const round3 = (n: number) => Number(n.toFixed(3))
  const width = Math.max(1e-4, size.x)

  const editable = group.userData.clayEditable as EditableClayStructure | undefined
  const bpNodes = group.userData.clayBlueprintNodes as BlueprintNodeSnapshot[] | undefined

  const inspection: ClayInspection = {
    mode: spec.mode,
    archetype: spec.archetype,
    bounds: {
      min: [round3(minPt.x), round3(minPt.y), round3(minPt.z)],
      max: [round3(maxPt.x), round3(maxPt.y), round3(maxPt.z)],
      size: [round3(size.x), round3(size.y), round3(size.z)],
    },
    proportions: {
      heightToWidth: round3(size.y / width),
      depthToWidth: round3(size.z / width),
    },
    branches: editable ? editable.branches.map(b => ({ ...b, start: [...b.start], tip: [...b.tip], points: b.points.map(p => [...p]) })) : [],
    lobes: editable ? editable.lobes.map(l => ({ ...l, center: [...l.center], radii: [...l.radii] })) : [],
    blueprintNodes: bpNodes ? bpNodes.map(n => ({ ...n, position: [...n.position], rotation: [...n.rotation], scale: [...n.scale], center: [...n.center] })) : [],
  }

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const ms = Math.max(0, Number((t1 - t0).toFixed(2)))

  let disposed = false
  const dispose = (): void => {
    if (disposed) return
    disposed = true
    for (const geo of geometries) {
      geo.dispose()
    }
    geometries.clear()
    materials.dispose()
  }

  return {
    group,
    spec,
    bounds,
    stats: {
      parts,
      vertices,
      triangles,
      sourceTriangles,
      reductionPct,
      ms,
    },
    inspection,
    materials,
    dispose,
  }
}

/**
 * Solves the lowest QEM decimation level `optimize.level ∈ [0..0.90]` that brings
 * any Clay asset (parametric preset, 3D edited tree, or declarative blueprint) at or
 * below `targetTriangles` while preserving maximum sculpted clay silhouette fidelity.
 */
export function solveClayTriangleBudget(
  rawSpec: ClayAssetSpec,
  targetTriangles: number,
): {
  optimize: ClayOptimizeSpec
  before: number
  after: number
  reached: boolean
} {
  const spec = parseClaySpec(rawSpec)
  const goal = Math.max(100, Math.min(100000, Math.round(targetTriangles)))
  const baseOpt: ClayOptimizeSpec = {
    ...spec.optimize,
    level: 0,
    targetTriangles: goal,
  }
  const baseBuilt = buildClayAsset({ ...spec, optimize: baseOpt })
  const before = baseBuilt.stats.triangles
  baseBuilt.dispose()

  if (before <= goal) {
    return { optimize: baseOpt, before, after: before, reached: true }
  }

  const measure = (lv: number) => {
    const level = Number(Math.max(0, Math.min(0.90, lv)).toFixed(3))
    const opt: ClayOptimizeSpec = { ...spec.optimize, level, targetTriangles: goal }
    const b = buildClayAsset({ ...spec, optimize: opt })
    const tris = b.stats.triangles
    b.dispose()
    return { opt, triangles: tris }
  }

  const maxDec = measure(0.90)
  if (maxDec.triangles > goal) {
    return { optimize: maxDec.opt, before, after: maxDec.triangles, reached: false }
  }

  // Analytical initial estimate + fast 5-step binary refinement around exact triangle budget
  let lo = 0.0
  let hi = 0.90
  let best = maxDec
  const est = Math.max(0.02, Math.min(0.88, 1 - goal / before))
  const probe = measure(est)
  if (probe.triangles <= goal) {
    best = probe
    hi = est
  } else {
    lo = est
  }

  for (let i = 0; i < 5; i++) {
    const mid = (lo + hi) * 0.5
    const cur = measure(mid)
    if (cur.triangles <= goal) {
      best = cur
      hi = mid
    } else {
      lo = mid
    }
  }

  return { optimize: best.opt, before, after: best.triangles, reached: best.triangles <= goal }
}

export { CLAY_LOD_PRESETS }

// ============================================================================
// Unified Declarative Structure Mutation Engine (Shared by 3D Editor & MCP)
// ============================================================================

export type ClayStructureOp =
  | { op: 'addLobe'; id?: string; hullGroupId?: string; branchId?: string; center: [number, number, number]; radii?: [number, number, number]; flattenBottom?: number }
  | { op: 'editLobe'; id: string; hullGroupId?: string; center?: [number, number, number]; offset?: [number, number, number]; scale?: [number, number, number]; radii?: [number, number, number]; flattenBottom?: number; removed?: boolean }
  | { op: 'removeLobe'; id: string }
  | { op: 'addBranch'; id?: string; parentId?: string; attachT?: number; azimuthDelta?: number; pitchDelta?: number; lengthScale?: number; radiusScale?: number; archDelta?: number; tipOffset?: [number, number, number] }
  | { op: 'editBranch'; id: string; attachT?: number; azimuthDelta?: number; pitchDelta?: number; lengthScale?: number; radiusScale?: number; archDelta?: number; tipOffset?: [number, number, number]; removed?: boolean }
  | { op: 'removeBranch'; id: string }
  | { op: 'clearEdits' }
  | { op: 'unpackToBlueprint'; name?: string }
  | { op: 'setBlueprint'; blueprint: ClayBlueprintSpec }
  | { op: 'exitBlueprint' }
  | { op: 'addNode'; node?: Partial<ClayBlueprintNode> & { type: ClayPrimitiveType }; type?: ClayPrimitiveType }
  | { op: 'updateNode'; id: string; patch: Partial<Omit<ClayBlueprintNode, 'id'>> }
  | { op: 'removeNode'; id: string }
  | { op: 'duplicateNode'; id: string; offset?: [number, number, number] }

function upsertBranchEdit(list: ClayBranchEdit[], patch: ClayBranchEdit): ClayBranchEdit[] {
  const idx = list.findIndex(e => e.id === patch.id)
  if (idx >= 0) {
    const merged: ClayBranchEdit = { ...list[idx], ...patch }
    const next = list.slice()
    next[idx] = merged
    return next
  }
  return [...list, patch]
}

function upsertLobeEdit(list: ClayLobeEdit[], patch: ClayLobeEdit): ClayLobeEdit[] {
  const idx = list.findIndex(e => e.id === patch.id)
  if (idx >= 0) {
    const merged: ClayLobeEdit = { ...list[idx], ...patch }
    const next = list.slice()
    next[idx] = merged
    return next
  }
  return [...list, patch]
}

/**
 * Pure reducer applying one or more declarative `ClayStructureOp`s to a `ClayAssetSpec`.
 * Guarantees strict validation via `parseClaySpec` so neither the 3D Viewport Editor
 * nor an AI Agent can ever produce an invalid or NaN state.
 */
export function applyClayStructureOps(
  rawSpec: ClayAssetSpec,
  ops: ClayStructureOp | readonly ClayStructureOp[],
): ClayAssetSpec {
  let next = cloneClaySpec(parseClaySpec(rawSpec))
  const list = Array.isArray(ops) ? ops : [ops]

  for (const op of list) {
    switch (op.op) {
      case 'addLobe': {
        const id = op.id?.trim() || `custom_lobe_${next.edits.lobes.length + 1}_${Date.now().toString(36).slice(-3)}`
        next.edits.lobes = upsertLobeEdit(next.edits.lobes, {
          id,
          isNew: true,
          hullGroupId: op.hullGroupId,
          branchId: op.branchId ?? 'trunk',
          center: op.center,
          radii: op.radii ?? [0.36, 0.32, 0.36],
          flattenBottom: op.flattenBottom ?? 0.14,
        })
        break
      }
      case 'editLobe': {
        if (!op.id) break
        const patch: ClayLobeEdit = { id: op.id }
        if (op.hullGroupId !== undefined) patch.hullGroupId = op.hullGroupId
        if (op.center !== undefined) patch.center = op.center
        if (op.offset !== undefined) patch.offset = op.offset
        if (op.scale !== undefined) patch.scale = op.scale
        if (op.radii !== undefined) patch.radii = op.radii
        if (op.flattenBottom !== undefined) patch.flattenBottom = op.flattenBottom
        if (op.removed !== undefined) patch.removed = op.removed
        next.edits.lobes = upsertLobeEdit(next.edits.lobes, patch)
        break
      }
      case 'removeLobe': {
        const existing = next.edits.lobes.find(e => e.id === op.id)
        if (existing?.isNew) {
          next.edits.lobes = next.edits.lobes.filter(e => e.id !== op.id)
        } else if (op.id) {
          next.edits.lobes = upsertLobeEdit(next.edits.lobes, { id: op.id, removed: true })
        }
        break
      }
      case 'addBranch': {
        const id = op.id?.trim() || `custom_br_${next.edits.branches.length + 1}_${Date.now().toString(36).slice(-3)}`
        next.edits.branches = upsertBranchEdit(next.edits.branches, {
          id,
          isNew: true,
          parentId: op.parentId ?? 'trunk',
          attachT: op.attachT ?? 0.62,
          azimuthDelta: op.azimuthDelta ?? (next.edits.branches.length * 1.35 + 0.5),
          pitchDelta: op.pitchDelta ?? 0.0,
          lengthScale: op.lengthScale ?? 1.0,
          radiusScale: op.radiusScale ?? 1.0,
          archDelta: op.archDelta ?? 0.15,
          ...(op.tipOffset ? { tipOffset: op.tipOffset } : {}),
        })
        break
      }
      case 'editBranch': {
        if (!op.id) break
        const patch: ClayBranchEdit = { id: op.id }
        if (op.attachT !== undefined) patch.attachT = op.attachT
        if (op.azimuthDelta !== undefined) patch.azimuthDelta = op.azimuthDelta
        if (op.pitchDelta !== undefined) patch.pitchDelta = op.pitchDelta
        if (op.lengthScale !== undefined) patch.lengthScale = op.lengthScale
        if (op.radiusScale !== undefined) patch.radiusScale = op.radiusScale
        if (op.archDelta !== undefined) patch.archDelta = op.archDelta
        if (op.tipOffset !== undefined) patch.tipOffset = op.tipOffset
        if (op.removed !== undefined) patch.removed = op.removed
        next.edits.branches = upsertBranchEdit(next.edits.branches, patch)
        break
      }
      case 'removeBranch': {
        const existing = next.edits.branches.find(e => e.id === op.id)
        if (existing?.isNew) {
          next.edits.branches = next.edits.branches.filter(e => e.id !== op.id)
        } else if (op.id) {
          next.edits.branches = upsertBranchEdit(next.edits.branches, { id: op.id, removed: true })
        }
        break
      }
      case 'clearEdits': {
        next.edits = { branches: [], lobes: [] }
        break
      }
      case 'unpackToBlueprint': {
        const extracted = extractPresetBlueprint(next)
        if (op.name?.trim()) extracted.name = op.name.trim()
        next.mode = 'blueprint'
        next.blueprint = extracted
        break
      }
      case 'setBlueprint': {
        const parsedBp = parseClayBlueprint(op.blueprint)
        if (parsedBp) {
          next.mode = 'blueprint'
          next.blueprint = parsedBp
        }
        break
      }
      case 'exitBlueprint': {
        next.mode = 'parametric'
        break
      }
      case 'addNode': {
        const bp = next.blueprint ? cloneClayBlueprint(next.blueprint) : extractPresetBlueprint(next)
        const pType = op.node?.type ?? op.type
        if (pType && isClayPrimitiveType(pType)) {
          const id = op.node?.id?.trim() || `${pType}_${bp.nodes.length + 1}`
          const def = createDefaultBlueprintNode(pType, id)
          const merged: ClayBlueprintNode = {
            ...def,
            ...(op.node ?? {}),
            id,
            type: pType,
            params: { ...def.params, ...(op.node?.params ?? {}) },
          }
          bp.nodes.push(merged)
          next.mode = 'blueprint'
          next.blueprint = bp
        }
        break
      }
      case 'updateNode': {
        if (!next.blueprint) break
        const bp = cloneClayBlueprint(next.blueprint)
        const idx = bp.nodes.findIndex(n => n.id === op.id)
        if (idx >= 0) {
          const cur = bp.nodes[idx]
          bp.nodes[idx] = {
            ...cur,
            ...op.patch,
            id: cur.id,
            params: op.patch.params ? { ...cur.params, ...op.patch.params } : cur.params,
            colors: op.patch.colors ? { ...(cur.colors ?? {}), ...op.patch.colors } : cur.colors,
          }
          next.blueprint = bp
        }
        break
      }
      case 'removeNode': {
        if (!next.blueprint) break
        const bp = cloneClayBlueprint(next.blueprint)
        bp.nodes = bp.nodes.filter(n => n.id !== op.id)
        next.blueprint = bp
        break
      }
      case 'duplicateNode': {
        if (!next.blueprint) break
        const bp = cloneClayBlueprint(next.blueprint)
        const src = bp.nodes.find(n => n.id === op.id)
        if (src) {
          const dup: ClayBlueprintNode = JSON.parse(JSON.stringify(src))
          dup.id = `${src.id}_copy_${bp.nodes.length + 1}`
          dup.label = `${src.label ?? src.id} 副本`
          const off = op.offset ?? [0.28, 0, 0.18]
          const basePos = dup.position ?? [0, 0, 0]
          dup.position = [basePos[0] + off[0], basePos[1] + off[1], basePos[2] + off[2]]
          bp.nodes.push(dup)
          next.blueprint = bp
        }
        break
      }
    }
  }

  return parseClaySpec(next)
}
