// Stylized climbing vine 2x2 RGBA alpha textures (512x512, zero-halo EDT-dilated edges).
// Browser/Electron loads real PNG assets via Vite static imports; headless Node/Vitest falls back to 4x4 DataTexture
// with userData.rawRgba populated so exportSplitGltfBundle / textureToPngBytes encodes PNGs cleanly in Node.
import {
  DataTexture, LinearMipmapLinearFilter, RGBAFormat, SRGBColorSpace,
  Texture, TextureLoader,
} from 'three'
import vineFlowers2x2Url from './assets/vine-flowers-2x2.png'
import vineIvySprig2x2Url from './assets/vine-ivy-sprig-2x2.png'
import vineLeaves2x2Url from './assets/vine-leaves-2x2.png'

export const vineTextureKeys = ['vine-leaves-2x2', 'vine-flowers-2x2', 'vine-ivy-sprig-2x2'] as const
export type VineTextureKey = typeof vineTextureKeys[number]

const VINE_TEXTURE_URLS: Record<VineTextureKey, { url: string; name: string; fallbackRgba: [number, number, number, number] }> = {
  'vine-leaves-2x2': { url: vineLeaves2x2Url, name: 'Vine_Leaves_2x2', fallbackRgba: [132, 206, 84, 255] },
  'vine-flowers-2x2': { url: vineFlowers2x2Url, name: 'Vine_Flowers_2x2', fallbackRgba: [248, 224, 236, 255] },
  'vine-ivy-sprig-2x2': { url: vineIvySprig2x2Url, name: 'Vine_Ivy_Sprig_2x2', fallbackRgba: [118, 176, 76, 255] },
}

const cache = new Map<VineTextureKey, Texture>()
const loadPromises = new Map<VineTextureKey, Promise<Texture>>()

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

/** Returns a cached Three.js Texture for the requested stylized climbing vine 2x2 atlas. */
export function getVineTexture(key: VineTextureKey): Texture {
  const existing = cache.get(key)
  if (existing) return existing
  const meta = VINE_TEXTURE_URLS[key] ?? VINE_TEXTURE_URLS['vine-leaves-2x2']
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

/** Resolves once every requested vine PNG texture has decoded onto its Image object. */
export async function waitVineTextures(keys: readonly VineTextureKey[] = vineTextureKeys): Promise<void> {
  for (const k of keys) getVineTexture(k)
  await Promise.all(keys.map(k => loadPromises.get(k) ?? Promise.resolve()))
}
