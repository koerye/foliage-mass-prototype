// Stylized vine-v2 low-noise 2x2 botanical leaf atlas (512x512) & independent warm amber bud accent (128x128).
// Browser/Electron loads real zero-halo EDT PNG assets via Vite static imports; headless Node/Vitest falls back
// to a 4x4 DataTexture with userData.rawRgba populated so GLB/glTF/FBX exporters encode PNGs cleanly in Node.
import {
  DataTexture, LinearMipmapLinearFilter, RGBAFormat, SRGBColorSpace,
  Texture, TextureLoader,
} from 'three'
import vineV2BudsUrl from './assets/vine-v2-buds.png'
import vineV2Leaves2x2Url from './assets/vine-v2-leaves-2x2.png'

type VineV2TextureKey = 'leaves' | 'buds'

const VINE_V2_TEXTURE_META: Record<
  VineV2TextureKey,
  { url: string; name: string; fallbackRgba: [number, number, number, number] }
> = {
  leaves: {
    url: vineV2Leaves2x2Url,
    name: 'VineV2_Leaves_2x2',
    fallbackRgba: [150, 206, 102, 255],
  },
  buds: {
    url: vineV2BudsUrl,
    name: 'VineV2_Buds',
    fallbackRgba: [242, 178, 58, 255],
  },
}

const cache = new Map<VineV2TextureKey, Texture>()
const loadPromises = new Map<VineV2TextureKey, Promise<Texture>>()

function makeHeadlessFallback(name: string, rgba: [number, number, number, number]): Texture {
  const bytes = new Uint8Array(4 * 4 * 4)
  for (let i = 0; i < 16; i++) {
    bytes[i * 4] = rgba[0]
    bytes[i * 4 + 1] = rgba[1]
    bytes[i * 4 + 2] = rgba[2]
    bytes[i * 4 + 3] = rgba[3]
  }
  const tex = new DataTexture(bytes, 4, 4, RGBAFormat)
  tex.name = name
  tex.colorSpace = SRGBColorSpace
  tex.flipY = true
  tex.needsUpdate = true
  tex.userData.rawRgba = { bytes, width: 4, height: 4 }
  return tex
}

function getVineV2Texture(key: VineV2TextureKey): Texture {
  const existing = cache.get(key)
  if (existing) return existing
  const meta = VINE_V2_TEXTURE_META[key]
  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    const tex = makeHeadlessFallback(meta.name, meta.fallbackRgba)
    cache.set(key, tex)
    loadPromises.set(key, Promise.resolve(tex))
    return tex
  }
  const loader = new TextureLoader()
  let resolveReady: ((t: Texture) => void) | undefined
  const ready = new Promise<Texture>(res => { resolveReady = res })
  loadPromises.set(key, ready)

  const tex = loader.load(
    meta.url,
    loaded => {
      loaded.needsUpdate = true
      resolveReady?.(loaded)
    },
    undefined,
    () => {
      resolveReady?.(tex)
    },
  )
  tex.name = meta.name
  tex.colorSpace = SRGBColorSpace
  tex.flipY = true
  tex.generateMipmaps = true
  tex.minFilter = LinearMipmapLinearFilter
  tex.anisotropy = 4
  cache.set(key, tex)
  return tex
}

/** Returns the cached 512x512 low-noise vine-v2 2x2 botanical leaf atlas (`VineV2_Leaves_2x2`). */
export function getVineV2LeafTexture(): Texture {
  return getVineV2Texture('leaves')
}

/** Returns the cached 128x128 warm amber-gold bud sprig accent (`VineV2_Buds`). */
export function getVineV2BudTexture(): Texture {
  return getVineV2Texture('buds')
}

/** Resolves once both vine-v2 PNG textures have decoded onto their Image objects. */
export async function waitVineV2Textures(): Promise<void> {
  getVineV2LeafTexture()
  getVineV2BudTexture()
  await Promise.all([
    loadPromises.get('leaves') ?? Promise.resolve(),
    loadPromises.get('buds') ?? Promise.resolve(),
  ])
}
