import {
  Box3, BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group,
  InstancedMesh, LOD, Matrix4, Mesh, MeshStandardMaterial, Object3D, Vector3,
} from 'three'
import { buildRockGroup } from '../rock/geometry'
import { makeRockMaterial } from '../rock/material'
import { rockPresetSpec } from '../rock/spec'
import { makeBarkMaterial } from './bark-material'
import { buildSkeleton } from './skeleton'
import { presetSpec, type VineHostPresetKind } from './spec'
import { buildTimberFacadeHost, buildVineWallHost } from './vine-wall'
import { buildWood } from './wood'

export interface HostSurfaceHit {
  point: Vector3
  normal: Vector3
  distance: number
  triangleIndex: number
}

export interface HostMeshIndex {
  readonly bounds: Box3
  readonly center: Vector3
  readonly triangleCount: number
  closestPoint(query: Vector3, maxSearchDist?: number): HostSurfaceHit | undefined
  raycast(origin: Vector3, dir: Vector3, maxDist?: number): HostSurfaceHit | undefined
}

export interface BuildHostIndexOptions {
  /** Transform from world space into target (vine-local) space. Defaults to inverse of `obj.matrixWorld`. */
  targetMatrix?: Matrix4
  /** 'wood-only' skips foliage/petal meshes on woody trees if any `role === 'wood'` mesh exists; 'all' includes all meshes. Default: 'auto'. */
  roleFilter?: 'auto' | 'wood-only' | 'all'
}

export interface VinePreviewHostResult {
  group: Group
  index: HostMeshIndex
  dispose(): void
}

interface BvhNode {
  minX: number
  minY: number
  minZ: number
  maxX: number
  maxY: number
  maxZ: number
  left: number
  right: number
  start: number
  count: number
}

const LEAF_MAX_TRIS = 8

function distSqPointToAabb(
  px: number, py: number, pz: number,
  node: BvhNode,
): number {
  let d2 = 0
  if (px < node.minX) d2 += (node.minX - px) * (node.minX - px)
  else if (px > node.maxX) d2 += (px - node.maxX) * (px - node.maxX)
  if (py < node.minY) d2 += (node.minY - py) * (node.minY - py)
  else if (py > node.maxY) d2 += (py - node.maxY) * (py - node.maxY)
  if (pz < node.minZ) d2 += (node.minZ - pz) * (node.minZ - pz)
  else if (pz > node.maxZ) d2 += (pz - node.maxZ) * (pz - node.maxZ)
  return d2
}

// Reusable scratch output for zero-allocation closest-point-on-triangle math (Ericson §5.1.5)
let cpX = 0, cpY = 0, cpZ = 0

function closestPointOnTriangleEricson(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
): number {
  const abx = bx - ax, aby = by - ay, abz = bz - az
  const acx = cx - ax, acy = cy - ay, acz = cz - az
  const apx = px - ax, apy = py - ay, apz = pz - az

  const d1 = abx * apx + aby * apy + abz * apz
  const d2 = acx * apx + acy * apy + acz * apz
  if (d1 <= 0 && d2 <= 0) {
    cpX = ax; cpY = ay; cpZ = az
    const dx = px - cpX, dy = py - cpY, dz = pz - cpZ
    return dx * dx + dy * dy + dz * dz
  }

  const bpx = px - bx, bpy = py - by, bpz = pz - bz
  const d3 = abx * bpx + aby * bpy + abz * bpz
  const d4 = acx * bpx + acy * bpy + acz * bpz
  if (d3 >= 0 && d4 <= d3) {
    cpX = bx; cpY = by; cpZ = bz
    const dx = px - cpX, dy = py - cpY, dz = pz - cpZ
    return dx * dx + dy * dy + dz * dz
  }

  const vc = d1 * d4 - d3 * d2
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3)
    cpX = ax + v * abx; cpY = ay + v * aby; cpZ = az + v * abz
    const dx = px - cpX, dy = py - cpY, dz = pz - cpZ
    return dx * dx + dy * dy + dz * dz
  }

  const cpx = px - cx, cpy = py - cy, cpz = pz - cz
  const d5 = abx * cpx + aby * cpy + abz * cpz
  const d6 = acx * cpx + acy * cpy + acz * cpz
  if (d6 >= 0 && d5 <= d6) {
    cpX = cx; cpY = cy; cpZ = cz
    const dx = px - cpX, dy = py - cpY, dz = pz - cpZ
    return dx * dx + dy * dy + dz * dz
  }

  const vb = d5 * d2 - d1 * d6
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6)
    cpX = ax + w * acx; cpY = ay + w * acy; cpZ = az + w * acz
    const dx = px - cpX, dy = py - cpY, dz = pz - cpZ
    return dx * dx + dy * dy + dz * dz
  }

  const va = d3 * d6 - d5 * d4
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6))
    cpX = bx + w * (cx - bx); cpY = by + w * (cy - by); cpZ = bz + w * (cz - bz)
    const dx = px - cpX, dy = py - cpY, dz = pz - cpZ
    return dx * dx + dy * dy + dz * dz
  }

  const denom = 1.0 / (va + vb + vc)
  const v = vb * denom
  const w = vc * denom
  cpX = ax + abx * v + acx * w
  cpY = ay + aby * v + acy * w
  cpZ = az + abz * v + acz * w
  const dx = px - cpX, dy = py - cpY, dz = pz - cpZ
  return dx * dx + dy * dy + dz * dz
}

function rayIntersectsAabb(
  ox: number, oy: number, oz: number,
  idx: number, idy: number, idz: number,
  node: BvhNode,
  maxT: number,
): number {
  const t1 = (node.minX - ox) * idx
  const t2 = (node.maxX - ox) * idx
  const t3 = (node.minY - oy) * idy
  const t4 = (node.maxY - oy) * idy
  const t5 = (node.minZ - oz) * idz
  const t6 = (node.maxZ - oz) * idz

  const tmin = Math.max(Math.min(t1, t2), Math.min(t3, t4), Math.min(t5, t6))
  const tmax = Math.min(Math.max(t1, t2), Math.max(t3, t4), Math.max(t5, t6))
  if (tmax < 0 || tmin > tmax || tmin > maxT) return Infinity
  return tmin >= 0 ? tmin : 0
}

function partitionByMedian(
  triOrder: Int32Array,
  triCentroids: Float32Array,
  start: number,
  end: number,
  mid: number,
  axis: number,
): void {
  let lo = start
  let hi = end - 1
  while (lo < hi) {
    const pivotIdx = triOrder[(lo + hi) >> 1]
    const pivotVal = triCentroids[pivotIdx * 3 + axis]
    let i = lo
    let j = hi
    while (i <= j) {
      while (triCentroids[triOrder[i] * 3 + axis] < pivotVal) i++
      while (triCentroids[triOrder[j] * 3 + axis] > pivotVal) j--
      if (i <= j) {
        const tmp = triOrder[i]
        triOrder[i] = triOrder[j]
        triOrder[j] = tmp
        i++
        j--
      }
    }
    if (j < mid) lo = i
    if (i > mid) hi = j
    if (i > mid && j < mid) break
  }
}

function buildBvhHostIndex(
  triVerts: Float32Array,
  triNormals: Float32Array,
  triDoubleSided: Uint8Array,
  triCount: number,
): HostMeshIndex {
  const bounds = new Box3()
  const center = new Vector3()
  if (triCount === 0) {
    return {
      bounds,
      center,
      triangleCount: 0,
      closestPoint: () => undefined,
      raycast: () => undefined,
    }
  }

  const triOrder = new Int32Array(triCount)
  const triBounds = new Float32Array(triCount * 6)
  const triCentroids = new Float32Array(triCount * 3)

  let gMinX = Infinity, gMinY = Infinity, gMinZ = Infinity
  let gMaxX = -Infinity, gMaxY = -Infinity, gMaxZ = -Infinity

  for (let i = 0; i < triCount; i++) {
    triOrder[i] = i
    const vOff = i * 9
    const ax = triVerts[vOff], ay = triVerts[vOff + 1], az = triVerts[vOff + 2]
    const bx = triVerts[vOff + 3], by = triVerts[vOff + 4], bz = triVerts[vOff + 5]
    const cx = triVerts[vOff + 6], cy = triVerts[vOff + 7], cz = triVerts[vOff + 8]

    const minX = Math.min(ax, bx, cx), minY = Math.min(ay, by, cy), minZ = Math.min(az, bz, cz)
    const maxX = Math.max(ax, bx, cx), maxY = Math.max(ay, by, cy), maxZ = Math.max(az, bz, cz)

    const bOff = i * 6
    triBounds[bOff] = minX; triBounds[bOff + 1] = minY; triBounds[bOff + 2] = minZ
    triBounds[bOff + 3] = maxX; triBounds[bOff + 4] = maxY; triBounds[bOff + 5] = maxZ

    const cOff = i * 3
    triCentroids[cOff] = (ax + bx + cx) / 3
    triCentroids[cOff + 1] = (ay + by + cy) / 3
    triCentroids[cOff + 2] = (az + bz + cz) / 3

    if (minX < gMinX) gMinX = minX
    if (minY < gMinY) gMinY = minY
    if (minZ < gMinZ) gMinZ = minZ
    if (maxX > gMaxX) gMaxX = maxX
    if (maxY > gMaxY) gMaxY = maxY
    if (maxZ > gMaxZ) gMaxZ = maxZ
  }

  bounds.min.set(gMinX, gMinY, gMinZ)
  bounds.max.set(gMaxX, gMaxY, gMaxZ)
  bounds.getCenter(center)

  const nodes: BvhNode[] = []

  const buildNode = (start: number, end: number): number => {
    let minX = Infinity, minY = Infinity, minZ = Infinity
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
    let cMinX = Infinity, cMinY = Infinity, cMinZ = Infinity
    let cMaxX = -Infinity, cMaxY = -Infinity, cMaxZ = -Infinity

    for (let k = start; k < end; k++) {
      const idx = triOrder[k]
      const bOff = idx * 6
      if (triBounds[bOff] < minX) minX = triBounds[bOff]
      if (triBounds[bOff + 1] < minY) minY = triBounds[bOff + 1]
      if (triBounds[bOff + 2] < minZ) minZ = triBounds[bOff + 2]
      if (triBounds[bOff + 3] > maxX) maxX = triBounds[bOff + 3]
      if (triBounds[bOff + 4] > maxY) maxY = triBounds[bOff + 4]
      if (triBounds[bOff + 5] > maxZ) maxZ = triBounds[bOff + 5]

      const cOff = idx * 3
      const cx = triCentroids[cOff], cy = triCentroids[cOff + 1], cz = triCentroids[cOff + 2]
      if (cx < cMinX) cMinX = cx
      if (cy < cMinY) cMinY = cy
      if (cz < cMinZ) cMinZ = cz
      if (cx > cMaxX) cMaxX = cx
      if (cy > cMaxY) cMaxY = cy
      if (cz > cMaxZ) cMaxZ = cz
    }

    const nodeIdx = nodes.length
    const count = end - start
    if (count <= LEAF_MAX_TRIS) {
      nodes.push({ minX, minY, minZ, maxX, maxY, maxZ, left: -1, right: -1, start, count })
      return nodeIdx
    }

    const dx = cMaxX - cMinX
    const dy = cMaxY - cMinY
    const dz = cMaxZ - cMinZ
    const axis = dx >= dy && dx >= dz ? 0 : dy >= dz ? 1 : 2
    const mid = (start + end) >> 1
    if (Math.max(dx, dy, dz) > 1e-8) {
      partitionByMedian(triOrder, triCentroids, start, end, mid, axis)
    }

    nodes.push({ minX, minY, minZ, maxX, maxY, maxZ, left: -1, right: -1, start, count: 0 })
    const left = buildNode(start, mid)
    const right = buildNode(mid, end)
    nodes[nodeIdx].left = left
    nodes[nodeIdx].right = right
    return nodeIdx
  }

  buildNode(0, triCount)

  const closestPoint = (query: Vector3, maxSearchDist = Infinity): HostSurfaceHit | undefined => {
    if (
      Number.isNaN(maxSearchDist) || maxSearchDist < 0 ||
      !Number.isFinite(query.x) || !Number.isFinite(query.y) || !Number.isFinite(query.z)
    ) return undefined
    const qx = query.x, qy = query.y, qz = query.z
    let bestDistSq = Number.isFinite(maxSearchDist) ? maxSearchDist * maxSearchDist : Infinity
    let bestTri = -1
    let bestX = 0, bestY = 0, bestZ = 0

    if (distSqPointToAabb(qx, qy, qz, nodes[0]) > bestDistSq) return undefined

    const stack: number[] = [0]
    while (stack.length > 0) {
      const nIdx = stack.pop()!
      const node = nodes[nIdx]
      if (distSqPointToAabb(qx, qy, qz, node) > bestDistSq) continue

      if (node.left < 0) {
        const end = node.start + node.count
        for (let k = node.start; k < end; k++) {
          const tri = triOrder[k]
          const vOff = tri * 9
          const d2 = closestPointOnTriangleEricson(
            qx, qy, qz,
            triVerts[vOff], triVerts[vOff + 1], triVerts[vOff + 2],
            triVerts[vOff + 3], triVerts[vOff + 4], triVerts[vOff + 5],
            triVerts[vOff + 6], triVerts[vOff + 7], triVerts[vOff + 8],
          )
          if (d2 < bestDistSq) {
            bestDistSq = d2
            bestTri = tri
            bestX = cpX; bestY = cpY; bestZ = cpZ
          }
        }
      } else {
        const lD2 = distSqPointToAabb(qx, qy, qz, nodes[node.left])
        const rD2 = distSqPointToAabb(qx, qy, qz, nodes[node.right])
        // Push farther child first so closer child pops first
        if (lD2 < rD2) {
          if (rD2 <= bestDistSq) stack.push(node.right)
          if (lD2 <= bestDistSq) stack.push(node.left)
        } else {
          if (lD2 <= bestDistSq) stack.push(node.left)
          if (rD2 <= bestDistSq) stack.push(node.right)
        }
      }
    }

    if (bestTri < 0) return undefined
    const nOff = bestTri * 3
    let nx = triNormals[nOff], ny = triNormals[nOff + 1], nz = triNormals[nOff + 2]
    if (triDoubleSided[bestTri] === 1) {
      const dot = (qx - bestX) * nx + (qy - bestY) * ny + (qz - bestZ) * nz
      if (dot < 0) {
        nx = -nx; ny = -ny; nz = -nz
      }
    }
    return {
      point: new Vector3(bestX, bestY, bestZ),
      normal: new Vector3(nx, ny, nz),
      distance: Math.sqrt(bestDistSq),
      triangleIndex: bestTri,
    }
  }

  const raycast = (origin: Vector3, dir: Vector3, maxDist = Infinity): HostSurfaceHit | undefined => {
    if (
      Number.isNaN(maxDist) || maxDist < 0 ||
      !Number.isFinite(origin.x) || !Number.isFinite(origin.y) || !Number.isFinite(origin.z) ||
      !Number.isFinite(dir.x) || !Number.isFinite(dir.y) || !Number.isFinite(dir.z)
    ) return undefined
    const dl = dir.length()
    if (!Number.isFinite(dl) || dl < 1e-8) return undefined
    const dx = dir.x / dl, dy = dir.y / dl, dz = dir.z / dl
    const ox = origin.x, oy = origin.y, oz = origin.z
    const invDx = Math.abs(dx) > 1e-12 ? 1 / dx : 1e12 * (dx >= 0 ? 1 : -1)
    const invDy = Math.abs(dy) > 1e-12 ? 1 / dy : 1e12 * (dy >= 0 ? 1 : -1)
    const invDz = Math.abs(dz) > 1e-12 ? 1 / dz : 1e12 * (dz >= 0 ? 1 : -1)

    let bestT = maxDist
    let bestTri = -1
    const tRoot = rayIntersectsAabb(ox, oy, oz, invDx, invDy, invDz, nodes[0], bestT)
    if (!Number.isFinite(tRoot) || tRoot > bestT) return undefined

    const stack: number[] = [0]
    while (stack.length > 0) {
      const nIdx = stack.pop()!
      const node = nodes[nIdx]
      const tNode = rayIntersectsAabb(ox, oy, oz, invDx, invDy, invDz, node, bestT)
      if (!Number.isFinite(tNode) || tNode > bestT) continue

      if (node.left < 0) {
        const end = node.start + node.count
        for (let k = node.start; k < end; k++) {
          const tri = triOrder[k]
          const vOff = tri * 9
          const ax = triVerts[vOff], ay = triVerts[vOff + 1], az = triVerts[vOff + 2]
          const e1x = triVerts[vOff + 3] - ax, e1y = triVerts[vOff + 4] - ay, e1z = triVerts[vOff + 5] - az
          const e2x = triVerts[vOff + 6] - ax, e2y = triVerts[vOff + 7] - ay, e2z = triVerts[vOff + 8] - az

          // Möller–Trumbore
          const px = dy * e2z - dz * e2y
          const py = dz * e2x - dx * e2z
          const pz = dx * e2y - dy * e2x
          const det = e1x * px + e1y * py + e1z * pz
          if (Math.abs(det) < 1e-10) continue

          const invDet = 1 / det
          const tx = ox - ax, ty = oy - ay, tz = oz - az
          const u = (tx * px + ty * py + tz * pz) * invDet
          if (u < -1e-5 || u > 1 + 1e-5) continue

          const qx = ty * e1z - tz * e1y
          const qy = tz * e1x - tx * e1z
          const qz = tx * e1y - ty * e1x
          const v = (dx * qx + dy * qy + dz * qz) * invDet
          if (v < -1e-5 || u + v > 1 + 1e-5) continue

          const t = (e2x * qx + e2y * qy + e2z * qz) * invDet
          if (t >= 1e-5 && t <= bestT) {
            bestT = t
            bestTri = tri
          }
        }
      } else {
        const tL = rayIntersectsAabb(ox, oy, oz, invDx, invDy, invDz, nodes[node.left], bestT)
        const tR = rayIntersectsAabb(ox, oy, oz, invDx, invDy, invDz, nodes[node.right], bestT)
        const hitL = Number.isFinite(tL) && tL <= bestT
        const hitR = Number.isFinite(tR) && tR <= bestT
        if (tL < tR) {
          if (hitR) stack.push(node.right)
          if (hitL) stack.push(node.left)
        } else {
          if (hitL) stack.push(node.left)
          if (hitR) stack.push(node.right)
        }
      }
    }

    if (bestTri < 0) return undefined
    const nOff = bestTri * 3
    let nx = triNormals[nOff], ny = triNormals[nOff + 1], nz = triNormals[nOff + 2]
    if (nx * dx + ny * dy + nz * dz > 0) {
      nx = -nx; ny = -ny; nz = -nz
    }
    return {
      point: new Vector3(ox + dx * bestT, oy + dy * bestT, oz + dz * bestT),
      normal: new Vector3(nx, ny, nz),
      distance: bestT,
      triangleIndex: bestTri,
    }
  }

  return {
    bounds,
    center,
    triangleCount: triCount,
    closestPoint,
    raycast,
  }
}

export function buildHostMeshIndexFromBuffers(
  positions: Float32Array,
  indices?: Uint16Array | Uint32Array,
  doubleSided?: Uint8Array,
): HostMeshIndex {
  const rawTriCount = indices
    ? Math.floor(indices.length / 3)
    : Math.floor(positions.length / 9)
  const triVerts = new Float32Array(rawTriCount * 9)
  const triNormals = new Float32Array(rawTriCount * 3)
  const triDoubleSided = new Uint8Array(rawTriCount)
  let validCount = 0

  for (let t = 0; t < rawTriCount; t++) {
    const i0 = indices ? indices[t * 3] : t * 3
    const i1 = indices ? indices[t * 3 + 1] : t * 3 + 1
    const i2 = indices ? indices[t * 3 + 2] : t * 3 + 2
    const p0 = i0 * 3, p1 = i1 * 3, p2 = i2 * 3
    if (p0 + 2 >= positions.length || p1 + 2 >= positions.length || p2 + 2 >= positions.length) continue

    const ax = positions[p0], ay = positions[p0 + 1], az = positions[p0 + 2]
    const bx = positions[p1], by = positions[p1 + 1], bz = positions[p1 + 2]
    const cx = positions[p2], cy = positions[p2 + 1], cz = positions[p2 + 2]
    if (
      !Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(az) ||
      !Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bz) ||
      !Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(cz)
    ) continue

    const e1x = bx - ax, e1y = by - ay, e1z = bz - az
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az
    const nx = e1y * e2z - e1z * e2y
    const ny = e1z * e2x - e1x * e2z
    const nz = e1x * e2y - e1y * e2x
    const areaSq = nx * nx + ny * ny + nz * nz
    if (areaSq < 1e-14) continue

    const len = Math.sqrt(areaSq)
    const vOff = validCount * 9
    triVerts[vOff] = ax; triVerts[vOff + 1] = ay; triVerts[vOff + 2] = az
    triVerts[vOff + 3] = bx; triVerts[vOff + 4] = by; triVerts[vOff + 5] = bz
    triVerts[vOff + 6] = cx; triVerts[vOff + 7] = cy; triVerts[vOff + 8] = cz
    const nOff = validCount * 3
    triNormals[nOff] = nx / len
    triNormals[nOff + 1] = ny / len
    triNormals[nOff + 2] = nz / len
    triDoubleSided[validCount] = doubleSided ? (doubleSided[t] ? 1 : 0) : 0
    validCount++
  }

  return buildBvhHostIndex(
    triVerts.subarray(0, validCount * 9),
    triNormals.subarray(0, validCount * 3),
    triDoubleSided.subarray(0, validCount),
    validCount,
  )
}

function collectEligibleMeshes(root: Object3D): Mesh[] {
  const out: Mesh[] = []
  const visit = (node: Object3D) => {
    if (!node.visible) return
    if (node.userData?.isDistantLod === true || node.userData?.exportIgnore === true) return
    if (node.name === 'StudioShadowFloor') return
    if (node instanceof LOD) {
      const lod0 = node.levels[0]?.object
      if (lod0) visit(lod0)
      return
    }
    if (node instanceof Mesh) {
      out.push(node)
    }
    for (const child of node.children) visit(child)
  }
  visit(root)
  return out
}

const WOODY_TREE_KINDS = new Set(['broadleaf', 'conifer', 'palm', 'bamboo'])

export function buildHostMeshIndexFromObject(
  obj: Object3D,
  targetMatrix?: Matrix4,
  options?: Omit<BuildHostIndexOptions, 'targetMatrix'>,
): HostMeshIndex {
  obj.updateMatrixWorld(true)
  const toTarget = targetMatrix ? targetMatrix.clone() : obj.matrixWorld.clone().invert()
  const allMeshes = collectEligibleMeshes(obj)
  const roleFilter = options?.roleFilter ?? 'auto'

  const hasWood = allMeshes.some(m => m.userData?.role === 'wood')
  const hasFoliage = allMeshes.some(m => m.userData?.role === 'foliage' || m.userData?.role === 'particle')
  const objKind = (obj.userData?.spec as { kind?: string } | undefined)?.kind
  const isWoodyTree = Boolean(objKind && WOODY_TREE_KINDS.has(objKind))

  const meshes =
    (roleFilter === 'wood-only' && hasWood) ||
    (roleFilter === 'auto' && hasWood && (isWoodyTree || hasFoliage))
      ? allMeshes.filter(m => m.userData?.role === 'wood')
      : allMeshes

  const vertsList: number[] = []
  const normsList: number[] = []
  const dsList: number[] = []

  const mat = new Matrix4()
  const instMat = new Matrix4()
  const va = new Vector3(), vb = new Vector3(), vc = new Vector3()
  const e1 = new Vector3(), e2 = new Vector3(), nVec = new Vector3()

  const appendTransformedMesh = (
    mesh: Mesh,
    xform: Matrix4,
    defaultDoubleSided: number,
    perTriDoubleSided?: Uint8Array,
  ) => {
    const geom = mesh.geometry
    if (!geom) return
    const pos = geom.getAttribute('position')
    if (!pos || pos.count < 3) return
    const idxAttr = geom.index
    const triTotal = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(pos.count / 3)
    const flipWinding = xform.determinant() < 0

    for (let t = 0; t < triTotal; t++) {
      const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3
      const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1
      const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2
      if (
        !Number.isInteger(i0) || !Number.isInteger(i1) || !Number.isInteger(i2) ||
        i0 < 0 || i1 < 0 || i2 < 0 ||
        i0 >= pos.count || i1 >= pos.count || i2 >= pos.count
      ) continue

      va.fromBufferAttribute(pos, i0).applyMatrix4(xform)
      if (flipWinding) {
        vb.fromBufferAttribute(pos, i2).applyMatrix4(xform)
        vc.fromBufferAttribute(pos, i1).applyMatrix4(xform)
      } else {
        vb.fromBufferAttribute(pos, i1).applyMatrix4(xform)
        vc.fromBufferAttribute(pos, i2).applyMatrix4(xform)
      }

      if (
        !Number.isFinite(va.x) || !Number.isFinite(va.y) || !Number.isFinite(va.z) ||
        !Number.isFinite(vb.x) || !Number.isFinite(vb.y) || !Number.isFinite(vb.z) ||
        !Number.isFinite(vc.x) || !Number.isFinite(vc.y) || !Number.isFinite(vc.z)
      ) continue

      e1.subVectors(vb, va)
      e2.subVectors(vc, va)
      nVec.crossVectors(e1, e2)
      const areaSq = nVec.lengthSq()
      if (areaSq < 1e-14) continue
      nVec.divideScalar(Math.sqrt(areaSq))

      vertsList.push(va.x, va.y, va.z, vb.x, vb.y, vb.z, vc.x, vc.y, vc.z)
      normsList.push(nVec.x, nVec.y, nVec.z)
      dsList.push(perTriDoubleSided ? perTriDoubleSided[t] : defaultDoubleSided)
    }
  }

  for (const mesh of meshes) {
    let defaultDoubleSided = 0
    let perTriDoubleSided: Uint8Array | undefined
    if (Array.isArray(mesh.material)) {
      const mats = mesh.material
      defaultDoubleSided = mats[0]?.side === DoubleSide ? 1 : 0
      const geom = mesh.geometry
      const pos = geom?.getAttribute('position')
      if (geom && pos && mats.length > 1 && geom.groups.length > 0) {
        const triTotal = geom.index ? Math.floor(geom.index.count / 3) : Math.floor(pos.count / 3)
        perTriDoubleSided = new Uint8Array(triTotal)
        perTriDoubleSided.fill(defaultDoubleSided)
        for (const grp of geom.groups) {
          const ds = mats[grp.materialIndex ?? 0]?.side === DoubleSide ? 1 : 0
          const tStart = Math.max(0, Math.floor(grp.start / 3))
          const tEnd = Math.min(triTotal, Math.ceil((grp.start + grp.count) / 3))
          for (let t = tStart; t < tEnd; t++) {
            perTriDoubleSided[t] = ds
          }
        }
      }
    } else {
      defaultDoubleSided = mesh.material?.side === DoubleSide ? 1 : 0
    }

    if (mesh instanceof InstancedMesh) {
      for (let k = 0; k < mesh.count; k++) {
        mesh.getMatrixAt(k, instMat)
        mat.multiplyMatrices(toTarget, mesh.matrixWorld).multiply(instMat)
        appendTransformedMesh(mesh, mat, defaultDoubleSided, perTriDoubleSided)
      }
    } else {
      mat.multiplyMatrices(toTarget, mesh.matrixWorld)
      appendTransformedMesh(mesh, mat, defaultDoubleSided, perTriDoubleSided)
    }
  }

  return buildBvhHostIndex(
    new Float32Array(vertsList),
    new Float32Array(normsList),
    new Uint8Array(dsList),
    dsList.length,
  )
}

function buildFlutedPillarGroup(): { group: Group; dispose(): void } {
  const height = 2.8
  const rings = 28
  const radialSegs = 28
  const pos: number[] = []
  const norm: number[] = []
  const uv: number[] = []
  const col: number[] = []
  const idx: number[] = []

  const baseTone = new Color('#7e6c5c')
  const warmTop = new Color('#a89782')
  const rootAo = new Color('#3c3128')
  const c = new Color()

  for (let iy = 0; iy <= rings; iy++) {
    const v = iy / rings
    const y = v * height
    const flare = 0.16 * Math.exp(-y * 2.8)
    const rBase = 0.23 + flare - v * 0.025
    for (let ix = 0; ix <= radialSegs; ix++) {
      const u = ix / radialSegs
      const th = u * Math.PI * 2
      const lobe = 0.028 * Math.cos(5 * th) * Math.exp(-y * 1.9)
      const r = rBase + lobe
      const x = Math.cos(th) * r
      const z = Math.sin(th) * r
      pos.push(x, y, z)
      norm.push(Math.cos(th), 0, Math.sin(th))
      uv.push(u * 2, v * 3)
      c.copy(baseTone).lerp(warmTop, v * 0.65)
      if (y < 0.45) c.lerp(rootAo, (1 - y / 0.45) * 0.42)
      if (lobe < 0) c.multiplyScalar(0.88)
      col.push(c.r, c.g, c.b)
    }
  }

  const stride = radialSegs + 1
  for (let iy = 0; iy < rings; iy++) {
    for (let ix = 0; ix < radialSegs; ix++) {
      const a = iy * stride + ix
      const b = a + 1
      const cIdx = a + stride
      const d = cIdx + 1
      idx.push(a, cIdx, d, a, d, b)
    }
  }

  // Cap top & bottom with unshared ring vertices to preserve crisp 90° rim normals
  const topRingStart = pos.length / 3
  const topCol = baseTone.clone().lerp(warmTop, 0.65)
  for (let ix = 0; ix <= radialSegs; ix++) {
    const src = rings * stride + ix
    pos.push(pos[src * 3], pos[src * 3 + 1], pos[src * 3 + 2])
    norm.push(0, 1, 0)
    uv.push(uv[src * 2], uv[src * 2 + 1])
    col.push(col[src * 3], col[src * 3 + 1], col[src * 3 + 2])
  }
  const topCenterIdx = pos.length / 3
  pos.push(0, height, 0)
  norm.push(0, 1, 0)
  uv.push(0.5, 0.5)
  col.push(topCol.r, topCol.g, topCol.b)
  for (let ix = 0; ix < radialSegs; ix++) {
    const a = topRingStart + ix
    const b = a + 1
    idx.push(topCenterIdx, b, a)
  }

  const botRingStart = pos.length / 3
  for (let ix = 0; ix <= radialSegs; ix++) {
    pos.push(pos[ix * 3], pos[ix * 3 + 1], pos[ix * 3 + 2])
    norm.push(0, -1, 0)
    uv.push(uv[ix * 2], uv[ix * 2 + 1])
    col.push(col[ix * 3], col[ix * 3 + 1], col[ix * 3 + 2])
  }
  const botCenterIdx = pos.length / 3
  pos.push(0, 0, 0)
  norm.push(0, -1, 0)
  uv.push(0.5, 0.5)
  col.push(rootAo.r, rootAo.g, rootAo.b)
  for (let ix = 0; ix < radialSegs; ix++) {
    const a = botRingStart + ix
    idx.push(botCenterIdx, a, a + 1)
  }

  const geom = new BufferGeometry()
  geom.setAttribute('position', new Float32BufferAttribute(pos, 3))
  geom.setAttribute('normal', new Float32BufferAttribute(norm, 3))
  geom.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  geom.setAttribute('color', new Float32BufferAttribute(col, 3))
  geom.setIndex(idx)
  geom.computeVertexNormals()
  geom.computeBoundingBox()

  const mat = new MeshStandardMaterial({
    name: 'Mat_Pillar_Host',
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.0,
  })
  const mesh = new Mesh(geom, mat)
  mesh.name = 'VinePillarHostMesh'
  mesh.castShadow = true
  mesh.receiveShadow = true
  mesh.userData.isPreviewHost = true

  const group = new Group()
  group.name = 'VinePillarHost'
  group.userData.isPreviewHost = true
  group.add(mesh)
  return {
    group,
    dispose() {
      geom.dispose()
      mat.dispose()
    },
  }
}

export function buildVinePreviewHost(
  hostKind: VineHostPresetKind,
  seed = 4107,
): VinePreviewHostResult | undefined {
  if (hostKind === 'none' || hostKind === 'custom-glb') return undefined

  if (hostKind === 'wall') {
    const wall = buildVineWallHost({ seed })
    const index = buildHostMeshIndexFromObject(wall.group, new Matrix4(), { roleFilter: 'all' })
    return { group: wall.group, index, dispose: wall.dispose }
  }

  if (hostKind === 'timber-facade') {
    const facade = buildTimberFacadeHost({ seed })
    const index = buildHostMeshIndexFromObject(facade.group, new Matrix4(), { roleFilter: 'all' })
    return { group: facade.group, index, dispose: facade.dispose }
  }

  if (hostKind === 'rock') {
    const rockSpec = rockPresetSpec('boulder-chiseled')
    rockSpec.seed = seed
    const mat = makeRockMaterial(rockSpec)
    const built = buildRockGroup(rockSpec, mat)
    built.group.userData.isPreviewHost = true
    const index = buildHostMeshIndexFromObject(built.group, new Matrix4(), { roleFilter: 'all' })
    return {
      group: built.group,
      index,
      dispose() {
        built.dispose()
        mat.dispose()
      },
    }
  }

  if (hostKind === 'tree') {
    const treeSpec = presetSpec('broadleaf-round', seed)
    treeSpec.trunk.height = 3.0
    treeSpec.trunk.radius = 0.28
    treeSpec.trunk.taper = 1.1
    treeSpec.trunk.flare = 0.62
    treeSpec.trunk.flareLobes = 5
    treeSpec.trunk.flareHeight = 0.62
    treeSpec.trunk.surfaceRoots = 5
    treeSpec.trunk.wobble = 0.14
    treeSpec.trunk.lean = 0.12
    treeSpec.trunk.gnarl = 0.25
    treeSpec.trunk.forkHeight = 0.65
    treeSpec.trunk.barkColor = '#5c4432'
    treeSpec.branches.count = 4
    treeSpec.branches.reach = 0.42
    treeSpec.branches.childCount = 1
    const skeleton = buildSkeleton(treeSpec)
    const woodGeo = buildWood(skeleton.branches, treeSpec.trunk, treeSpec.seed, { detail: 0.85 })
    const barkMat = makeBarkMaterial(undefined, {
      scale: treeSpec.trunk.barkScale,
      detail: treeSpec.trunk.barkDetail,
      tint: treeSpec.trunk.barkTint,
      roughness: 0.92,
      baseColor: treeSpec.trunk.barkColor,
      moss: treeSpec.trunk.barkMoss,
      mossColor: treeSpec.trunk.barkMossColor,
      rootAO: treeSpec.trunk.barkRootAO,
    })
    const mesh = new Mesh(woodGeo, barkMat)
    mesh.name = 'VineTreeHostTrunk'
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.userData.role = 'wood'
    mesh.userData.isPreviewHost = true
    const group = new Group()
    group.name = 'VineTreeHost'
    group.userData.isPreviewHost = true
    group.add(mesh)
    const index = buildHostMeshIndexFromObject(group, new Matrix4(), { roleFilter: 'wood-only' })
    return {
      group,
      index,
      dispose() {
        woodGeo.dispose()
        barkMat.dispose()
      },
    }
  }

  // 'pillar'
  const pillar = buildFlutedPillarGroup()
  const index = buildHostMeshIndexFromObject(pillar.group, new Matrix4(), { roleFilter: 'all' })
  return {
    group: pillar.group,
    index,
    dispose: pillar.dispose,
  }
}
