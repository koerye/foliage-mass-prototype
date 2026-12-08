// Standard PBR materials and diagnostic view-mode switching for the Vine-V2 controlled prototype.
// ZERO custom shaders on 'final' mode so live Three.js viewport and reloaded GLB match 1:1.
import {
  Color, DoubleSide, FrontSide, Material, Mesh, MeshStandardMaterial, Texture,
} from 'three'
import type { BuiltVineV2 } from './builder'
import { getVineV2BudTexture, getVineV2LeafTexture } from './textures'
import type { VineV2ViewMode } from './types'

export interface VineV2MaterialSet {
  stem: MeshStandardMaterial
  leaves: MeshStandardMaterial
  shell?: MeshStandardMaterial
  buds: MeshStandardMaterial
}

/**
 * Creates pure standard MeshStandardMaterials for `'final'` rendering & 1:1 glTF/FBX export.
 * Vertex colors (`COLOR_0`) carry relight-safe contact/occlusion AO (`>= 0.43`, `<= 1.00`)
 * while base albedo stays clean and calm.
 */
export function createVineV2Materials(includeShell: boolean): VineV2MaterialSet {
  const stem = new MeshStandardMaterial({
    name: 'Mat_VineV2_Stem',
    color: new Color('#687436'),
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.0,
  })

  const leaves = new MeshStandardMaterial({
    name: 'Mat_VineV2_Leaves',
    color: new Color(0xffffff),
    map: getVineV2LeafTexture(),
    alphaTest: 0.42,
    side: DoubleSide,
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.0,
  })

  const shell = includeShell
    ? new MeshStandardMaterial({
        name: 'Mat_VineV2_Shell',
        color: new Color('#7bb250'),
        vertexColors: true,
        roughness: 0.86,
        metalness: 0.0,
      })
    : undefined

  const buds = new MeshStandardMaterial({
    name: 'Mat_VineV2_Buds',
    color: new Color(0xffffff),
    map: getVineV2BudTexture(),
    alphaTest: 0.38,
    side: DoubleSide,
    vertexColors: true,
    roughness: 0.68,
    metalness: 0.0,
  })

  return { stem, leaves, shell, buds }
}

const CLAY_COLOR = new Color('#d9d2c5')

function makeClayCutoutMaterial(name: string, map: Texture | null, alphaTest: number): MeshStandardMaterial {
  const mat = new MeshStandardMaterial({
    name,
    color: new Color(0xffffff),
    map,
    alphaTest,
    side: DoubleSide,
    vertexColors: false,
    roughness: 0.90,
    metalness: 0.0,
  })
  const r = CLAY_COLOR.r.toFixed(4)
  const g = CLAY_COLOR.g.toFixed(4)
  const b = CLAY_COLOR.b.toFixed(4)
  mat.customProgramCacheKey = () => 'vine-v2-clay-cutout-v1'
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      diffuseColor.rgb = vec3(${r}, ${g}, ${b});`,
    )
  }
  return mat
}

function makeWorldNormalAuditMaterial(
  name: string,
  map: Texture | null,
  alphaTest: number,
  doubleSided: boolean,
): MeshStandardMaterial {
  const mat = new MeshStandardMaterial({
    name,
    color: new Color(0xffffff),
    map,
    alphaTest: map ? alphaTest : 0,
    side: doubleSided ? DoubleSide : FrontSide,
    vertexColors: false,
    roughness: 1.0,
    metalness: 0.0,
  })
  mat.customProgramCacheKey = () => (map ? 'vine-v2-normal-audit-cutout-v1' : 'vine-v2-normal-audit-opaque-v1')
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vAuditWorldNormal;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vAuditWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vAuditWorldNormal;`,
      )
      .replace(
        '#include <opaque_fragment>',
        `vec3 nAud = normalize( vAuditWorldNormal ) * ( gl_FrontFacing ? 1.0 : -1.0 );
        gl_FragColor = vec4( nAud * 0.5 + 0.5, diffuseColor.a );`,
      )
      .replace('#include <tonemapping_fragment>', '// skipped in normal audit')
      .replace('#include <colorspace_fragment>', '// skipped in normal audit')
  }
  return mat
}

interface ViewModeCache {
  originals: {
    stem: Material
    leaves: Material
    shell?: Material
    buds?: Material
  }
  clayOpaque?: MeshStandardMaterial
  clayLeaves?: MeshStandardMaterial
  clayBuds?: MeshStandardMaterial
  normalOpaque?: MeshStandardMaterial
  normalLeaves?: MeshStandardMaterial
  normalBuds?: MeshStandardMaterial
}

function getOrInitCache(built: BuiltVineV2): ViewModeCache {
  const ud = built.group.userData as { __vineV2ViewCache?: ViewModeCache }
  if (!ud.__vineV2ViewCache) {
    ud.__vineV2ViewCache = {
      originals: {
        stem: built.stemMesh.material as Material,
        leaves: built.leafMesh.material as Material,
        shell: built.shellMesh ? (built.shellMesh.material as Material) : undefined,
        buds: built.budMesh ? (built.budMesh.material as Material) : undefined,
      },
    }
  }
  return ud.__vineV2ViewCache
}

export function disposeVineV2ViewModeCache(built: BuiltVineV2): void {
  const ud = built.group.userData as { __vineV2ViewCache?: ViewModeCache }
  const cache = ud.__vineV2ViewCache
  if (!cache) return
  cache.clayOpaque?.dispose()
  cache.clayLeaves?.dispose()
  cache.clayBuds?.dispose()
  cache.normalOpaque?.dispose()
  cache.normalLeaves?.dispose()
  cache.normalBuds?.dispose()
  delete ud.__vineV2ViewCache
}

function setMeshMat(mesh: Mesh | undefined, mat: Material | undefined): void {
  if (mesh && mat) mesh.material = mat
}

/**
 * Switches the built Vine-V2 prototype cleanly between `'final'`, `'clay'`, `'skeleton'`, and `'normals'`.
 * Original standard PBR materials are always preserved and restored cleanly on `'final'` / `'skeleton'`.
 */
export function applyVineV2ViewMode(built: BuiltVineV2, mode: VineV2ViewMode): void {
  const cache = getOrInitCache(built)
  const leafOrig = cache.originals.leaves as MeshStandardMaterial
  const budOrig = cache.originals.buds as MeshStandardMaterial | undefined

  if (mode === 'final') {
    setMeshMat(built.stemMesh, cache.originals.stem)
    setMeshMat(built.leafMesh, cache.originals.leaves)
    setMeshMat(built.shellMesh, cache.originals.shell)
    setMeshMat(built.budMesh, cache.originals.buds)
    built.stemMesh.visible = true
    built.leafMesh.visible = true
    if (built.shellMesh) built.shellMesh.visible = true
    if (built.budMesh) built.budMesh.visible = true
    return
  }

  if (mode === 'skeleton') {
    setMeshMat(built.stemMesh, cache.originals.stem)
    setMeshMat(built.leafMesh, cache.originals.leaves)
    setMeshMat(built.shellMesh, cache.originals.shell)
    setMeshMat(built.budMesh, cache.originals.buds)
    built.stemMesh.visible = true
    built.leafMesh.visible = false
    if (built.shellMesh) built.shellMesh.visible = false
    if (built.budMesh) built.budMesh.visible = false
    return
  }

  if (mode === 'clay') {
    cache.clayOpaque ??= new MeshStandardMaterial({
      name: 'Mat_VineV2_Clay_Opaque',
      color: CLAY_COLOR.clone(),
      roughness: 0.90,
      metalness: 0.0,
    })
    cache.clayLeaves ??= makeClayCutoutMaterial('Mat_VineV2_Clay_Leaves', leafOrig.map, leafOrig.alphaTest || 0.42)
    if (built.budMesh && !cache.clayBuds) {
      cache.clayBuds = makeClayCutoutMaterial('Mat_VineV2_Clay_Buds', budOrig?.map ?? null, budOrig?.alphaTest || 0.38)
    }
    setMeshMat(built.stemMesh, cache.clayOpaque)
    setMeshMat(built.leafMesh, cache.clayLeaves)
    setMeshMat(built.shellMesh, cache.clayOpaque)
    setMeshMat(built.budMesh, cache.clayBuds)
    built.stemMesh.visible = true
    built.leafMesh.visible = true
    if (built.shellMesh) built.shellMesh.visible = true
    if (built.budMesh) built.budMesh.visible = true
    return
  }

  // mode === 'normals': world-space RGB normal audit preserving alpha-cutout leaf silhouettes
  cache.normalOpaque ??= makeWorldNormalAuditMaterial('Mat_VineV2_Normals_Opaque', null, 0, false)
  cache.normalLeaves ??= makeWorldNormalAuditMaterial('Mat_VineV2_Normals_Leaves', leafOrig.map, leafOrig.alphaTest || 0.42, true)
  if (built.budMesh && !cache.normalBuds) {
    cache.normalBuds = makeWorldNormalAuditMaterial('Mat_VineV2_Normals_Buds', budOrig?.map ?? null, budOrig?.alphaTest || 0.38, true)
  }
  setMeshMat(built.stemMesh, cache.normalOpaque)
  setMeshMat(built.leafMesh, cache.normalLeaves)
  setMeshMat(built.shellMesh, cache.normalOpaque)
  setMeshMat(built.budMesh, cache.normalBuds)
  built.stemMesh.visible = true
  built.leafMesh.visible = true
  if (built.shellMesh) built.shellMesh.visible = true
  if (built.budMesh) built.budMesh.visible = true
}
