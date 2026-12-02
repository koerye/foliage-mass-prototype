import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
} from 'three'
import {
  clamp,
  clamp01,
  ensureClayGeometryAttributes,
  weldSeamlessNormals,
} from './geometry-kit'

export interface ClayLodPreset {
  id: 'high' | 'game' | 'mobile' | 'distant'
  label: string
  hint: string
  level: number
}

export const CLAY_LOD_PRESETS: readonly ClayLodPreset[] = [
  { id: 'high', label: '高模', hint: '原始精度，不做减面', level: 0 },
  { id: 'game', label: '标准游戏', hint: '减面约 42%，轮廓与柔和粘土曲面几乎无损', level: 0.42 },
  { id: 'mobile', label: '手游轻量', hint: '减面约 68%，紧凑低模风格并完整保型', level: 0.68 },
  { id: 'distant', label: '远景 LOD', hint: '减面约 85%，极致轻量适合大场景实例化', level: 0.85 },
] as const

export interface DecimateGeometryOptions {
  /** Target triangle ratio in [0.06..1.0] (e.g. 0.5 keeps ~50% of triangles) */
  targetRatio?: number
  /** Explicit target triangle count (takes precedence over targetRatio when set) */
  targetTriangles?: number
  /** Minimum triangles to preserve so small solid details stay volumetric (default 24) */
  minTriangles?: number
  /** Protect UV seam edges from drifting during collapse (default true) */
  preserveSeams?: boolean
  /** 0 = smooth welded clay normals; 0..1 blends toward crisp hand-sculpted low-poly facets */
  facetStyle?: number
}

interface HeapItem {
  u: number
  v: number
  verU: number
  verV: number
  cost: number
  px: number
  py: number
  pz: number
  t: number
}

class EdgeMinHeap {
  private readonly items: HeapItem[] = []

  get size(): number {
    return this.items.length
  }

  push(item: HeapItem): void {
    const arr = this.items
    arr.push(item)
    let i = arr.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (arr[p].cost <= arr[i].cost) break
      const tmp = arr[p]
      arr[p] = arr[i]
      arr[i] = tmp
      i = p
    }
  }

  pop(): HeapItem | undefined {
    const arr = this.items
    const n = arr.length
    if (n === 0) return undefined
    const top = arr[0]
    const last = arr.pop()!
    if (n > 1) {
      arr[0] = last
      let i = 0
      const len = arr.length
      while (true) {
        const l = i * 2 + 1
        const r = l + 1
        let smallest = i
        if (l < len && arr[l].cost < arr[smallest].cost) smallest = l
        if (r < len && arr[r].cost < arr[smallest].cost) smallest = r
        if (smallest === i) break
        const tmp = arr[i]
        arr[i] = arr[smallest]
        arr[smallest] = tmp
        i = smallest
      }
    }
    return top
  }
}

function addPlaneQuadric(
  Q: Float64Array,
  vIdx: number,
  a: number,
  b: number,
  c: number,
  d: number,
  weight: number,
): void {
  const o = vIdx * 10
  Q[o] += a * a * weight
  Q[o + 1] += a * b * weight
  Q[o + 2] += a * c * weight
  Q[o + 3] += a * d * weight
  Q[o + 4] += b * b * weight
  Q[o + 5] += b * c * weight
  Q[o + 6] += b * d * weight
  Q[o + 7] += c * c * weight
  Q[o + 8] += c * d * weight
  Q[o + 9] += d * d * weight
}

function evalQuadric(
  q00: number, q01: number, q02: number, q03: number,
  q11: number, q12: number, q13: number,
  q22: number, q23: number, q33: number,
  x: number, y: number, z: number,
): number {
  const err =
    q00 * x * x + 2 * q01 * x * y + 2 * q02 * x * z + 2 * q03 * x +
    q11 * y * y + 2 * q12 * y * z + 2 * q13 * y +
    q22 * z * z + 2 * q23 * z + q33
  return err > 0 ? err : 0
}

function triangleCountOf(geo: BufferGeometry): number {
  const idx = geo.getIndex()
  if (idx) return Math.floor(idx.count / 3)
  const pos = geo.getAttribute('position')
  return pos ? Math.floor(pos.count / 3) : 0
}

function applyFacetNormalBlend(geo: BufferGeometry, facetStyle: number): BufferGeometry {
  const blend = clamp01(facetStyle)
  if (blend <= 0.02) return geo

  const srcPos = geo.getAttribute('position') as BufferAttribute
  const srcNorm = geo.getAttribute('normal') as BufferAttribute
  const srcUv = geo.getAttribute('uv') as BufferAttribute
  const srcCol = geo.getAttribute('color') as BufferAttribute
  const idx = geo.getIndex()
  const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(srcPos.count / 3)

  const outPos = new Float32Array(triCount * 9)
  const outNorm = new Float32Array(triCount * 9)
  const outUv = new Float32Array(triCount * 6)
  const outCol = new Float32Array(triCount * 9)

  for (let t = 0; t < triCount; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2

    const ax = srcPos.getX(i0), ay = srcPos.getY(i0), az = srcPos.getZ(i0)
    const bx = srcPos.getX(i1), by = srcPos.getY(i1), bz = srcPos.getZ(i1)
    const cx = srcPos.getX(i2), cy = srcPos.getY(i2), cz = srcPos.getZ(i2)

    const e1x = bx - ax, e1y = by - ay, e1z = bz - az
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az
    let fx = e1y * e2z - e1z * e2y
    let fy = e1z * e2x - e1x * e2z
    let fz = e1x * e2y - e1y * e2x
    const fLen = Math.hypot(fx, fy, fz)
    if (fLen > 1e-10) {
      fx /= fLen
      fy /= fLen
      fz /= fLen
    } else {
      fx = 0; fy = 1; fz = 0
    }

    const corners = [i0, i1, i2]
    for (let k = 0; k < 3; k++) {
      const ci = corners[k]
      const vOut = t * 3 + k
      outPos[vOut * 3] = srcPos.getX(ci)
      outPos[vOut * 3 + 1] = srcPos.getY(ci)
      outPos[vOut * 3 + 2] = srcPos.getZ(ci)

      let nx = srcNorm.getX(ci) * (1 - blend) + fx * blend
      let ny = srcNorm.getY(ci) * (1 - blend) + fy * blend
      let nz = srcNorm.getZ(ci) * (1 - blend) + fz * blend
      const nLen = Math.hypot(nx, ny, nz)
      if (nLen > 1e-8) {
        nx /= nLen; ny /= nLen; nz /= nLen
      } else {
        nx = fx; ny = fy; nz = fz
      }
      outNorm[vOut * 3] = nx
      outNorm[vOut * 3 + 1] = ny
      outNorm[vOut * 3 + 2] = nz

      outUv[vOut * 2] = srcUv.getX(ci)
      outUv[vOut * 2 + 1] = srcUv.getY(ci)

      outCol[vOut * 3] = srcCol.getX(ci)
      outCol[vOut * 3 + 1] = srcCol.getY(ci)
      outCol[vOut * 3 + 2] = srcCol.getZ(ci)
    }
  }

  const out = new BufferGeometry()
  out.setAttribute('position', new BufferAttribute(outPos, 3))
  out.setAttribute('normal', new BufferAttribute(outNorm, 3))
  out.setAttribute('uv', new BufferAttribute(outUv, 2))
  out.setAttribute('color', new BufferAttribute(outCol, 3))
  out.computeBoundingBox()
  out.computeBoundingSphere()
  geo.dispose()
  return out
}

/**
 * Watertight Garland-Heckbert Quadric Error Metric (QEM) iterative edge-collapse
 * decimator tailored specifically for Clay Studio solid 3D matte-clay meshes:
 * - Spatial seam welding prevents cracks along UV seams
 * - Per-corner UV & Linear-sRGB color tracking prevents wrap-around texture stretching
 * - Topological link condition + normal-inversion guard guarantees manifold solid volume
 */
export function decimateClayGeometry(
  sourceGeo: BufferGeometry,
  options: DecimateGeometryOptions = {},
): BufferGeometry {
  ensureClayGeometryAttributes(sourceGeo)
  const srcPos = sourceGeo.getAttribute('position') as BufferAttribute
  const srcUv = sourceGeo.getAttribute('uv') as BufferAttribute
  const srcCol = sourceGeo.getAttribute('color') as BufferAttribute
  const srcIdx = sourceGeo.getIndex()
  const srcTriCount = srcIdx ? Math.floor(srcIdx.count / 3) : Math.floor(srcPos.count / 3)

  const minTris = Math.max(12, Math.round(options.minTriangles ?? 24))
  const preserveSeams = options.preserveSeams !== false
  const facetStyle = clamp01(options.facetStyle ?? 0)

  const rawGoal =
    options.targetTriangles !== undefined
      ? Math.round(options.targetTriangles)
      : Math.round(srcTriCount * clamp(options.targetRatio ?? 0.5, 0.06, 1.0))
  const targetTris = Math.max(minTris, rawGoal)

  if (srcTriCount <= targetTris || srcTriCount <= minTris) {
    const copy = sourceGeo.clone()
    ensureClayGeometryAttributes(copy)
    return facetStyle > 0.02 ? applyFacetNormalBlend(copy, facetStyle) : copy
  }

  // 1. Weld input vertices by quantized 3D coordinates (keeps UV seams watertight!)
  const keyToSpatial = new Map<string, number>()
  const rawToSpatial = new Int32Array(srcPos.count)
  const spPosList: number[] = []
  const spFirstUvU: number[] = []
  const spFirstUvV: number[] = []
  const spIsSeamList: number[] = []

  for (let i = 0; i < srcPos.count; i++) {
    const x = srcPos.getX(i)
    const y = srcPos.getY(i)
    const z = srcPos.getZ(i)
    const key = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`
    let sv = keyToSpatial.get(key)
    const u = srcUv.getX(i)
    const v = srcUv.getY(i)
    if (sv === undefined) {
      sv = spPosList.length / 3
      keyToSpatial.set(key, sv)
      spPosList.push(x, y, z)
      spFirstUvU.push(u)
      spFirstUvV.push(v)
      spIsSeamList.push(0)
    } else {
      if (Math.abs(spFirstUvU[sv] - u) > 0.02 || Math.abs(spFirstUvV[sv] - v) > 0.02) {
        spIsSeamList[sv] = 1
      }
    }
    rawToSpatial[i] = sv
  }

  const vCount = spPosList.length / 3
  const vPos = new Float64Array(spPosList)
  const vIsSeam = new Uint8Array(spIsSeamList)
  const vDeleted = new Uint8Array(vCount)
  const vVer = new Int32Array(vCount)
  const vTris: number[][] = Array.from({ length: vCount }, () => [])

  // 2. Build active triangle table with per-corner UV & color preservation
  const triV = new Int32Array(srcTriCount * 3)
  const triUv = new Float32Array(srcTriCount * 6)
  const triCol = new Float32Array(srcTriCount * 9)
  const triAlive = new Uint8Array(srcTriCount)
  let aliveTriCount = 0

  const edgeTriCount = new Map<number, number>()
  const edgeKey = (a: number, b: number) => (a < b ? a * vCount + b : b * vCount + a)

  for (let t = 0; t < srcTriCount; t++) {
    const r0 = srcIdx ? srcIdx.getX(t * 3) : t * 3
    const r1 = srcIdx ? srcIdx.getX(t * 3 + 1) : t * 3 + 1
    const r2 = srcIdx ? srcIdx.getX(t * 3 + 2) : t * 3 + 2
    const a = rawToSpatial[r0]
    const b = rawToSpatial[r1]
    const c = rawToSpatial[r2]
    if (a === b || b === c || c === a) continue

    const o3 = t * 3
    triV[o3] = a
    triV[o3 + 1] = b
    triV[o3 + 2] = c

    const o6 = t * 6
    triUv[o6] = srcUv.getX(r0); triUv[o6 + 1] = srcUv.getY(r0)
    triUv[o6 + 2] = srcUv.getX(r1); triUv[o6 + 3] = srcUv.getY(r1)
    triUv[o6 + 4] = srcUv.getX(r2); triUv[o6 + 5] = srcUv.getY(r2)

    const o9 = t * 9
    triCol[o9] = srcCol.getX(r0); triCol[o9 + 1] = srcCol.getY(r0); triCol[o9 + 2] = srcCol.getZ(r0)
    triCol[o9 + 3] = srcCol.getX(r1); triCol[o9 + 4] = srcCol.getY(r1); triCol[o9 + 5] = srcCol.getZ(r1)
    triCol[o9 + 6] = srcCol.getX(r2); triCol[o9 + 7] = srcCol.getY(r2); triCol[o9 + 8] = srcCol.getZ(r2)

    triAlive[t] = 1
    aliveTriCount++
    vTris[a].push(t)
    vTris[b].push(t)
    vTris[c].push(t)

    const e0 = edgeKey(a, b)
    const e1 = edgeKey(b, c)
    const e2 = edgeKey(c, a)
    edgeTriCount.set(e0, (edgeTriCount.get(e0) ?? 0) + 1)
    edgeTriCount.set(e1, (edgeTriCount.get(e1) ?? 0) + 1)
    edgeTriCount.set(e2, (edgeTriCount.get(e2) ?? 0) + 1)
  }

  if (aliveTriCount <= targetTris) {
    const copy = sourceGeo.clone()
    ensureClayGeometryAttributes(copy)
    return facetStyle > 0.02 ? applyFacetNormalBlend(copy, facetStyle) : copy
  }

  // 3. Accumulate Garland-Heckbert plane quadrics + boundary wall constraints
  const Q = new Float64Array(vCount * 10)
  const vBoundary = new Uint8Array(vCount)
  let totalArea = 0
  const triAreas = new Float64Array(srcTriCount)

  for (let t = 0; t < srcTriCount; t++) {
    if (!triAlive[t]) continue
    const a = triV[t * 3], b = triV[t * 3 + 1], c = triV[t * 3 + 2]
    const ax = vPos[a * 3], ay = vPos[a * 3 + 1], az = vPos[a * 3 + 2]
    const e1x = vPos[b * 3] - ax, e1y = vPos[b * 3 + 1] - ay, e1z = vPos[b * 3 + 2] - az
    const e2x = vPos[c * 3] - ax, e2y = vPos[c * 3 + 1] - ay, e2z = vPos[c * 3 + 2] - az
    const nx = e1y * e2z - e1z * e2y
    const ny = e1z * e2x - e1x * e2z
    const nz = e1x * e2y - e1y * e2x
    const area2 = Math.hypot(nx, ny, nz)
    triAreas[t] = area2 * 0.5
    totalArea += area2 * 0.5
  }
  const avgArea = Math.max(1e-7, totalArea / Math.max(1, aliveTriCount))

  for (let t = 0; t < srcTriCount; t++) {
    if (!triAlive[t]) continue
    const a = triV[t * 3], b = triV[t * 3 + 1], c = triV[t * 3 + 2]
    const ax = vPos[a * 3], ay = vPos[a * 3 + 1], az = vPos[a * 3 + 2]
    const e1x = vPos[b * 3] - ax, e1y = vPos[b * 3 + 1] - ay, e1z = vPos[b * 3 + 2] - az
    const e2x = vPos[c * 3] - ax, e2y = vPos[c * 3 + 1] - ay, e2z = vPos[c * 3 + 2] - az
    let nx = e1y * e2z - e1z * e2y
    let ny = e1z * e2x - e1x * e2z
    let nz = e1x * e2y - e1y * e2x
    const len = Math.hypot(nx, ny, nz)
    if (len < 1e-12) continue
    nx /= len; ny /= len; nz /= len
    const d = -(nx * ax + ny * ay + nz * az)
    const w = 0.45 + 0.55 * (triAreas[t] / avgArea)
    addPlaneQuadric(Q, a, nx, ny, nz, d, w)
    addPlaneQuadric(Q, b, nx, ny, nz, d, w)
    addPlaneQuadric(Q, c, nx, ny, nz, d, w)

    // Add strong perpendicular constraint wall on true open boundary edges
    const edges: Array<[number, number]> = [[a, b], [b, c], [c, a]]
    for (const [u, v] of edges) {
      if ((edgeTriCount.get(edgeKey(u, v)) ?? 0) === 1) {
        vBoundary[u] = 1
        vBoundary[v] = 1
        const ex = vPos[v * 3] - vPos[u * 3]
        const ey = vPos[v * 3 + 1] - vPos[u * 3 + 1]
        const ez = vPos[v * 3 + 2] - vPos[u * 3 + 2]
        let bx = ey * nz - ez * ny
        let by = ez * nx - ex * nz
        let bz = ex * ny - ey * nx
        const bLen = Math.hypot(bx, by, bz)
        if (bLen > 1e-10) {
          bx /= bLen; by /= bLen; bz /= bLen
          const bd = -(bx * vPos[u * 3] + by * vPos[u * 3 + 1] + bz * vPos[u * 3 + 2])
          addPlaneQuadric(Q, u, bx, by, bz, bd, 80.0)
          addPlaneQuadric(Q, v, bx, by, bz, bd, 80.0)
        }
      }
    }
  }

  // 4. Evaluate edge collapse candidate using symmetric 4x4 QEM + segment-bounded safety clamp
  const evalEdge = (u: number, v: number): HeapItem => {
    const ou = u * 10
    const ov = v * 10
    const q00 = Q[ou] + Q[ov], q01 = Q[ou + 1] + Q[ov + 1], q02 = Q[ou + 2] + Q[ov + 2], q03 = Q[ou + 3] + Q[ov + 3]
    const q11 = Q[ou + 4] + Q[ov + 4], q12 = Q[ou + 5] + Q[ov + 5], q13 = Q[ou + 6] + Q[ov + 6]
    const q22 = Q[ou + 7] + Q[ov + 7], q23 = Q[ou + 8] + Q[ov + 8], q33 = Q[ou + 9] + Q[ov + 9]

    const ux = vPos[u * 3], uy = vPos[u * 3 + 1], uz = vPos[u * 3 + 2]
    const vx = vPos[v * 3], vy = vPos[v * 3 + 1], vz = vPos[v * 3 + 2]
    const mx = (ux + vx) * 0.5, my = (uy + vy) * 0.5, mz = (uz + vz) * 0.5

    // Try exact 3x3 linear solve A*p = -b
    const det =
      q00 * (q11 * q22 - q12 * q12) -
      q01 * (q01 * q22 - q12 * q02) +
      q02 * (q01 * q12 - q11 * q02)

    let bestX = mx, bestY = my, bestZ = mz, bestT = 0.5
    let bestErr = evalQuadric(q00, q01, q02, q03, q11, q12, q13, q22, q23, q33, mx, my, mz)

    const eu = evalQuadric(q00, q01, q02, q03, q11, q12, q13, q22, q23, q33, ux, uy, uz)
    if (eu < bestErr) { bestErr = eu; bestX = ux; bestY = uy; bestZ = uz; bestT = 0 }
    const ev = evalQuadric(q00, q01, q02, q03, q11, q12, q13, q22, q23, q33, vx, vy, vz)
    if (ev < bestErr) { bestErr = ev; bestX = vx; bestY = vy; bestZ = vz; bestT = 1 }

    const edgeDx = vx - ux, edgeDy = vy - uy, edgeDz = vz - uz
    const edgeLenSq = edgeDx * edgeDx + edgeDy * edgeDy + edgeDz * edgeDz

    if (Math.abs(det) > 1e-10 && edgeLenSq > 1e-12) {
      const invDet = 1 / det
      const sx = -invDet * (
        q03 * (q11 * q22 - q12 * q12) -
        q01 * (q13 * q22 - q12 * q23) +
        q02 * (q13 * q12 - q11 * q23)
      )
      const sy = -invDet * (
        q00 * (q13 * q22 - q12 * q23) -
        q03 * (q01 * q22 - q12 * q02) +
        q02 * (q01 * q23 - q13 * q02)
      )
      const sz = -invDet * (
        q00 * (q11 * q23 - q13 * q12) -
        q01 * (q01 * q23 - q13 * q02) +
        q03 * (q01 * q12 - q11 * q02)
      )
      if (Number.isFinite(sx) && Number.isFinite(sy) && Number.isFinite(sz)) {
        const tProj = clamp01(((sx - ux) * edgeDx + (sy - uy) * edgeDy + (sz - uz) * edgeDz) / edgeLenSq)
        const projX = ux + edgeDx * tProj
        const projY = uy + edgeDy * tProj
        const projZ = uz + edgeDz * tProj
        const offSq = (sx - projX) ** 2 + (sy - projY) ** 2 + (sz - projZ) ** 2
        if (offSq <= edgeLenSq * 0.42) {
          const es = evalQuadric(q00, q01, q02, q03, q11, q12, q13, q22, q23, q33, sx, sy, sz)
          if (es < bestErr) {
            bestErr = es
            bestX = sx; bestY = sy; bestZ = sz
            bestT = tProj
          }
        }
      }
    }

    // Gentle penalty on boundary or UV seam edges so smooth interior faces collapse first
    let cost = bestErr
    if (vBoundary[u] || vBoundary[v]) {
      cost = cost * 4.0 + 1e-5
    } else if (preserveSeams && (vIsSeam[u] || vIsSeam[v])) {
      cost = cost * 1.45 + 1e-7
    }
    return { u, v, verU: vVer[u], verV: vVer[v], cost, px: bestX, py: bestY, pz: bestZ, t: bestT }
  }

  // Seed min-heap with all unique active undirected edges
  const heap = new EdgeMinHeap()
  const seededEdges = new Set<number>()
  for (let t = 0; t < srcTriCount; t++) {
    if (!triAlive[t]) continue
    const a = triV[t * 3], b = triV[t * 3 + 1], c = triV[t * 3 + 2]
    const pairs: Array<[number, number]> = [[a, b], [b, c], [c, a]]
    for (const [p0, p1] of pairs) {
      const ek = edgeKey(p0, p1)
      if (seededEdges.has(ek)) continue
      seededEdges.add(ek)
      heap.push(evalEdge(p0 < p1 ? p0 : p1, p0 < p1 ? p1 : p0))
    }
  }

  // Scratch sets for link condition & neighbor refreshes (zero per-iteration allocations)
  const neighU = new Set<number>()
  const neighV = new Set<number>()
  const sharedTris: number[] = []
  const updatedNeighbors = new Set<number>()

  // 5. Iterative QEM Edge Collapse Loop
  while (aliveTriCount > targetTris && heap.size > 0) {
    const item = heap.pop()!
    const { u, v, verU, verV, px, py, pz, t: alpha } = item
    if (vDeleted[u] || vDeleted[v] || u === v) continue
    if (vVer[u] !== verU || vVer[v] !== verV) continue

    // Collect active incident triangles & verify edge (u, v) still exists
    sharedTris.length = 0
    neighU.clear()
    neighV.clear()

    const uList = vTris[u]
    const vList = vTris[v]
    for (let i = 0; i < uList.length; i++) {
      const ti = uList[i]
      if (!triAlive[ti]) continue
      const a = triV[ti * 3], b = triV[ti * 3 + 1], c = triV[ti * 3 + 2]
      if (a !== u) neighU.add(a)
      if (b !== u) neighU.add(b)
      if (c !== u) neighU.add(c)
      if (a === v || b === v || c === v) sharedTris.push(ti)
    }
    if (sharedTris.length === 0) continue

    for (let i = 0; i < vList.length; i++) {
      const ti = vList[i]
      if (!triAlive[ti]) continue
      const a = triV[ti * 3], b = triV[ti * 3 + 1], c = triV[ti * 3 + 2]
      if (a !== v) neighV.add(a)
      if (b !== v) neighV.add(b)
      if (c !== v) neighV.add(c)
    }

    // Strict topological Link Condition: prevents non-manifold pinches & closed-shell collapse
    let commonNeigh = 0
    for (const w of neighU) {
      if (neighV.has(w)) commonNeigh++
    }
    if (commonNeigh !== sharedTris.length) continue

    // Normal flip & zero-area guard on all surviving incident triangles of u and v
    let validCollapse = true
    const checkList = (list: number[], replaced: number) => {
      for (let i = 0; i < list.length; i++) {
        const ti = list[i]
        if (!triAlive[ti]) continue
        const a = triV[ti * 3], b = triV[ti * 3 + 1], c = triV[ti * 3 + 2]
        if ((a === u || b === u || c === u) && (a === v || b === v || c === v)) continue

        const ax = vPos[a * 3], ay = vPos[a * 3 + 1], az = vPos[a * 3 + 2]
        const bx = vPos[b * 3], by = vPos[b * 3 + 1], bz = vPos[b * 3 + 2]
        const cx = vPos[c * 3], cy = vPos[c * 3 + 1], cz = vPos[c * 3 + 2]

        const oe1x = bx - ax, oe1y = by - ay, oe1z = bz - az
        const oe2x = cx - ax, oe2y = cy - ay, oe2z = cz - az
        const onx = oe1y * oe2z - oe1z * oe2y
        const ony = oe1z * oe2x - oe1x * oe2z
        const onz = oe1x * oe2y - oe1y * oe2x
        const oLen = Math.hypot(onx, ony, onz)

        const nax = a === replaced ? px : ax, nay = a === replaced ? py : ay, naz = a === replaced ? pz : az
        const nbx = b === replaced ? px : bx, nby = b === replaced ? py : by, nbz = b === replaced ? pz : bz
        const ncx = c === replaced ? px : cx, ncy = c === replaced ? py : cy, ncz = c === replaced ? pz : cz

        const ne1x = nbx - nax, ne1y = nby - nay, ne1z = nbz - naz
        const ne2x = ncx - nax, ne2y = ncy - nay, ne2z = ncz - naz
        const nnx = ne1y * ne2z - ne1z * ne2y
        const nny = ne1z * ne2x - ne1x * ne2z
        const nnz = ne1x * ne2y - ne1y * ne2x
        const nLen = Math.hypot(nnx, nny, nnz)

        if (nLen < 1e-10) {
          validCollapse = false
          return
        }
        if (oLen > 1e-10) {
          const dot = (onx * nnx + ony * nny + onz * nnz) / (oLen * nLen)
          if (dot < 0.22) {
            validCollapse = false
            return
          }
        }
      }
    }
    checkList(uList, u)
    if (!validCollapse) continue
    checkList(vList, v)
    if (!validCollapse) continue

    // Gather chart-consistent UV & color pair from shared triangles before deleting them
    let refUvUx = 0, refUvUy = 0, refUvVx = 0, refUvVy = 0
    let refColUR = 0, refColUG = 0, refColUB = 0, refColVR = 0, refColVG = 0, refColVB = 0
    let hasRefChart = false
    for (let s = 0; s < sharedTris.length; s++) {
      const ti = sharedTris[s]
      let kU = -1, kV = -1
      for (let k = 0; k < 3; k++) {
        if (triV[ti * 3 + k] === u) kU = k
        if (triV[ti * 3 + k] === v) kV = k
      }
      if (kU >= 0 && kV >= 0) {
        refUvUx = triUv[ti * 6 + kU * 2]; refUvUy = triUv[ti * 6 + kU * 2 + 1]
        refUvVx = triUv[ti * 6 + kV * 2]; refUvVy = triUv[ti * 6 + kV * 2 + 1]
        refColUR = triCol[ti * 9 + kU * 3]; refColUG = triCol[ti * 9 + kU * 3 + 1]; refColUB = triCol[ti * 9 + kU * 3 + 2]
        refColVR = triCol[ti * 9 + kV * 3]; refColVG = triCol[ti * 9 + kV * 3 + 1]; refColVB = triCol[ti * 9 + kV * 3 + 2]
        hasRefChart = true
        break
      }
    }

    // Commit collapse: merge v -> u
    vPos[u * 3] = px
    vPos[u * 3 + 1] = py
    vPos[u * 3 + 2] = pz
    const ou = u * 10, ov = v * 10
    for (let k = 0; k < 10; k++) Q[ou + k] += Q[ov + k]
    vBoundary[u] = vBoundary[u] | vBoundary[v]
    vIsSeam[u] = vIsSeam[u] | vIsSeam[v]
    vDeleted[v] = 1
    vVer[u]++

    // Mark degenerate shared triangles dead
    for (let s = 0; s < sharedTris.length; s++) {
      const ti = sharedTris[s]
      if (triAlive[ti]) {
        triAlive[ti] = 0
        aliveTriCount--
      }
    }

    // Smoothly interpolate UV & color on surviving triangles of u (when same UV chart)
    if (hasRefChart && alpha > 1e-4) {
      const interpU = refUvUx + (refUvVx - refUvUx) * alpha
      const interpV = refUvUy + (refUvVy - refUvUy) * alpha
      const interpR = refColUR + (refColVR - refColUR) * alpha
      const interpG = refColUG + (refColVG - refColUG) * alpha
      const interpB = refColUB + (refColVB - refColUB) * alpha
      for (let i = 0; i < uList.length; i++) {
        const ti = uList[i]
        if (!triAlive[ti]) continue
        for (let k = 0; k < 3; k++) {
          if (triV[ti * 3 + k] !== u) continue
          const cu = triUv[ti * 6 + k * 2]
          const cv = triUv[ti * 6 + k * 2 + 1]
          if (Math.abs(cu - refUvUx) < 0.08 && Math.abs(cv - refUvUy) < 0.08) {
            triUv[ti * 6 + k * 2] = interpU
            triUv[ti * 6 + k * 2 + 1] = interpV
          }
          triCol[ti * 9 + k * 3] = interpR
          triCol[ti * 9 + k * 3 + 1] = interpG
          triCol[ti * 9 + k * 3 + 2] = interpB
        }
      }
    }

    // Reassign surviving triangles of v -> u & interpolate their attributes cleanly
    const compactU: number[] = []
    for (let i = 0; i < uList.length; i++) {
      if (triAlive[uList[i]]) compactU.push(uList[i])
    }
    for (let i = 0; i < vList.length; i++) {
      const ti = vList[i]
      if (!triAlive[ti]) continue
      for (let k = 0; k < 3; k++) {
        if (triV[ti * 3 + k] !== v) continue
        triV[ti * 3 + k] = u
        if (hasRefChart) {
          const cu = triUv[ti * 6 + k * 2]
          const cv = triUv[ti * 6 + k * 2 + 1]
          if (Math.abs(cu - refUvVx) < 0.08 && Math.abs(cv - refUvVy) < 0.08) {
            triUv[ti * 6 + k * 2] = refUvUx + (refUvVx - refUvUx) * alpha
            triUv[ti * 6 + k * 2 + 1] = refUvUy + (refUvVy - refUvUy) * alpha
          }
          triCol[ti * 9 + k * 3] = refColUR + (refColVR - refColUR) * alpha
          triCol[ti * 9 + k * 3 + 1] = refColUG + (refColVG - refColUG) * alpha
          triCol[ti * 9 + k * 3 + 2] = refColUB + (refColVB - refColUB) * alpha
        }
      }
      compactU.push(ti)
    }
    vTris[u] = compactU
    vTris[v] = []

    // Refresh edge costs for all edges incident to updated vertex u
    updatedNeighbors.clear()
    for (let i = 0; i < compactU.length; i++) {
      const ti = compactU[i]
      const a = triV[ti * 3], b = triV[ti * 3 + 1], c = triV[ti * 3 + 2]
      if (a !== u && !vDeleted[a]) updatedNeighbors.add(a)
      if (b !== u && !vDeleted[b]) updatedNeighbors.add(b)
      if (c !== u && !vDeleted[c]) updatedNeighbors.add(c)
    }
    for (const w of updatedNeighbors) {
      heap.push(evalEdge(u < w ? u : w, u < w ? w : u))
    }
  }

  // 6. Emit compact indexed BufferGeometry grouped by (spatialVertex, quantizedUV) so UV seams stay crisp
  const cornerKeyToOut = new Map<string, number>()
  const outPositions: number[] = []
  const outUvs: number[] = []
  const outColors: number[] = []
  const outIndices: number[] = []

  for (let t = 0; t < srcTriCount; t++) {
    if (!triAlive[t]) continue
    const a = triV[t * 3], b = triV[t * 3 + 1], c = triV[t * 3 + 2]
    if (a === b || b === c || c === a) continue
    const corners = [a, b, c]
    const triOutIdx = [0, 0, 0]
    for (let k = 0; k < 3; k++) {
      const sv = corners[k]
      const uVal = triUv[t * 6 + k * 2]
      const vVal = triUv[t * 6 + k * 2 + 1]
      const cr = triCol[t * 9 + k * 3]
      const cg = triCol[t * 9 + k * 3 + 1]
      const cb = triCol[t * 9 + k * 3 + 2]
      const key = `${sv}:${Math.round(uVal * 200)},${Math.round(vVal * 200)}`
      let idxOut = cornerKeyToOut.get(key)
      if (idxOut === undefined) {
        idxOut = outPositions.length / 3
        cornerKeyToOut.set(key, idxOut)
        outPositions.push(vPos[sv * 3], vPos[sv * 3 + 1], vPos[sv * 3 + 2])
        outUvs.push(uVal, vVal)
        outColors.push(clamp01(cr), clamp01(cg), clamp01(cb))
      }
      triOutIdx[k] = idxOut
    }
    if (triOutIdx[0] !== triOutIdx[1] && triOutIdx[1] !== triOutIdx[2] && triOutIdx[2] !== triOutIdx[0]) {
      outIndices.push(triOutIdx[0], triOutIdx[1], triOutIdx[2])
    }
  }

  if (outIndices.length < 12) {
    const copy = sourceGeo.clone()
    ensureClayGeometryAttributes(copy)
    return copy
  }

  const outGeo = new BufferGeometry()
  outGeo.setAttribute('position', new BufferAttribute(new Float32Array(outPositions), 3))
  outGeo.setAttribute('uv', new BufferAttribute(new Float32Array(outUvs), 2))
  outGeo.setAttribute('color', new BufferAttribute(new Float32Array(outColors), 3))
  outGeo.setIndex(outIndices)
  weldSeamlessNormals(outGeo)
  outGeo.computeBoundingBox()
  outGeo.computeBoundingSphere()

  return facetStyle > 0.02 ? applyFacetNormalBlend(outGeo, facetStyle) : outGeo
}

/**
 * Applies proportional QEM edge-collapse decimation across EVERY Mesh in a built Clay Group.
 * Protects tiny volumetric detail meshes (flowers/berries/pebbles) with a clean floor while
 * accurately hitting the requested reduction level across the entire asset.
 */
export function decimateClayGroup(
  group: Group,
  opts: {
    level: number
    preserveSeams?: boolean
    facetStyle?: number
  },
): { beforeTriangles: number; afterTriangles: number } {
  const lv = clamp(opts.level, 0, 0.90)
  const facetStyle = clamp01(opts.facetStyle ?? 0)
  const meshes: Mesh[] = []
  let beforeTriangles = 0

  group.traverse(obj => {
    if (obj instanceof Mesh) {
      meshes.push(obj)
      beforeTriangles += triangleCountOf(obj.geometry as BufferGeometry)
    }
  })

  if (lv <= 0.005 && facetStyle <= 0.02) {
    return { beforeTriangles, afterTriangles: beforeTriangles }
  }

  const keepRatio = clamp(1 - lv, 0.08, 1.0)
  const preserveSeams = opts.preserveSeams !== false
  let afterTriangles = 0

  for (const mesh of meshes) {
    const oldGeo = mesh.geometry as BufferGeometry
    const tris = triangleCountOf(oldGeo)
    // Scale minimum triangle floor smoothly with mesh size so flowers/berries stay crisp 3D solids
    const minTris = tris <= 48 ? tris : Math.max(16, Math.min(64, Math.round(tris * 0.09)))
    const targetTris = lv <= 0.005 ? tris : Math.max(minTris, Math.round(tris * keepRatio))
    const nextGeo = decimateClayGeometry(oldGeo, {
      targetTriangles: targetTris,
      minTriangles: minTris,
      preserveSeams,
      facetStyle,
    })
    mesh.geometry = nextGeo
    oldGeo.dispose()
    afterTriangles += triangleCountOf(nextGeo)
  }

  return { beforeTriangles, afterTriangles }
}
