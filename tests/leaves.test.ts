import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { defaults, seeds, speciesList } from '../src/broadleaf/config'
import { buildGrowth } from '../src/broadleaf/growth'
import {
  buildCardGeometry, defaultLeafParams, envelopeNormal, envelopeRadius, generateLeafCards, leafRules, parseLeafParams,
} from '../src/broadleaf/leaves'

const growthOf = (species: typeof speciesList[number], seed = seeds[species][0]) => buildGrowth(defaults(species, seed))

describe('leaf card distribution', () => {
  it.each(speciesList)('is deterministic for %s and changes with the leaf seed', species => {
    const growth = growthOf(species)
    const a = generateLeafCards(growth, defaultLeafParams)
    const b = generateLeafCards(growth, defaultLeafParams)
    expect(Array.from(a.geometry.getAttribute('position').array)).toEqual(Array.from(b.geometry.getAttribute('position').array))
    const c = generateLeafCards(growth, { ...defaultLeafParams, leafSeed: 77 })
    expect(c.cards[0].position.equals(a.cards[0].position)).toBe(false)
  })

  it.each(speciesList)('produces a dense but bounded %s crown with valid attributes', species => {
    for (const seed of seeds[species]) {
      const { cards, twigs, geometry } = generateLeafCards(growthOf(species, seed), defaultLeafParams)
      expect(twigs.length).toBeGreaterThan(40)
      expect(cards.length).toBeGreaterThan(400)
      expect(cards.length).toBeLessThan(12000)
      const normals = geometry.getAttribute('normal').array
      for (let i = 0; i < normals.length; i += 3) {
        expect(Math.hypot(normals[i], normals[i + 1], normals[i + 2])).toBeCloseTo(1, 4)
      }
      const uv = geometry.getAttribute('uv').array
      for (const value of uv) expect(value).toBeGreaterThanOrEqual(0), expect(value).toBeLessThanOrEqual(1)
      for (const value of geometry.getAttribute('position').array) expect(Number.isFinite(value)).toBe(true)
    }
  })

  it('scales leaf count with frequency controls and prunes against the envelope', () => {
    const growth = growthOf('round')
    const noFill = { ...defaultLeafParams, clumpFill: 0 }
    const base = generateLeafCards(growth, noFill).cards.length
    const more = generateLeafCards(growth, { ...noFill, leavesPerTwig: 14 }).cards.length
    const none = generateLeafCards(growth, { ...defaultLeafParams, twigFrequency: 0, limbLeafFrequency: 0, tipLeaves: 0, clumpFill: 0 })
    expect(more).toBeGreaterThan(base * 1.5)
    expect(none.cards).toHaveLength(0)
    const fillOnly = generateLeafCards(growth, { ...defaultLeafParams, twigFrequency: 0, limbLeafFrequency: 0, tipLeaves: 0, clumpFill: 8 })
    expect(fillOnly.cards.length).toBeGreaterThan(100)
    const tight = generateLeafCards(growth, { ...defaultLeafParams, pruneOuter: .8, pruneInner: .5 })
    for (const card of tight.cards) {
      const rho = envelopeRadius(tight.envelope, card.position)
      expect(rho).toBeLessThanOrEqual(.8 + 1e-9)
      expect(rho).toBeGreaterThanOrEqual(.5 - 1e-9)
    }
  })

  it('faces cards outward and spherizes normals toward the crown field', () => {
    const growth = growthOf('round')
    const p = { ...defaultLeafParams, faceOutward: 1, upAlign: 0, randomTilt: 0, normalSpherize: 1, normalSource: 'crown' as const }
    const { cards, envelope, geometry } = generateLeafCards(growth, p)
    for (const card of cards.slice(0, 200)) {
      expect(card.normal.dot(envelopeNormal(envelope, card.position, 'crown'))).toBeGreaterThan(.99)
      expect(Math.abs(card.right.dot(card.up))).toBeLessThan(1e-6)
    }
    const pos = geometry.getAttribute('position'), nor = geometry.getAttribute('normal')
    const point = new Vector3(), n = new Vector3()
    for (let i = 0; i < Math.min(pos.count, 500); i++) {
      point.fromBufferAttribute(pos, i)
      n.fromBufferAttribute(nor, i)
      expect(n.dot(envelopeNormal(envelope, point, 'crown'))).toBeGreaterThan(.999)
    }
  })

  it('fills flattened pads deeper with the same candidate count and preserves shell-only fill', () => {
    const center = new Vector3(0, 3, 0)
    const growth = {
      limbs: [],
      clusters: [{ center, direction: new Vector3(1, 0, 0), width: 2, height: .7, depth: 1.6 }],
      config: { seed: 8824 },
    }
    const params = { ...defaultLeafParams, leafJitter: 0, leafOffset: 0, clumpFillDepth: .25 }
    const shaping = { radius: () => .8, flat: true }
    const ordinary = generateLeafCards(growth, params, shaping)
    const layered = generateLeafCards(growth, params, { ...shaping, padFlatten: .64 })
    expect(layered.cards.length).toBeGreaterThan(0)
    expect(layered.cards).toHaveLength(ordinary.cards.length)
    expect(layered.cards.every((card, i) =>
      card.position.distanceToSquared(center) < ordinary.cards[i].position.distanceToSquared(center))).toBe(true)
    const shell = generateLeafCards(growth, { ...params, clumpFillDepth: 0 }, shaping)
    const flatShell = generateLeafCards(growth, { ...params, clumpFillDepth: 0 }, { ...shaping, padFlatten: .64 })
    expect(flatShell.cards.map(card => card.position)).toEqual(shell.cards.map(card => card.position))
    for (const entry of [ordinary, layered, shell, flatShell]) entry.geometry.dispose()
  })

  it('validates parameters and fills defaults for partial input', () => {
    expect(parseLeafParams(undefined)).toEqual(defaultLeafParams)
    expect(parseLeafParams({ leafSize: 1.2 }).leafSize).toBe(1.2)
    expect(() => parseLeafParams({ leafSize: 99 })).toThrow()
    expect(() => parseLeafParams({ atlasCols: 1.5 })).toThrow()
    expect(() => parseLeafParams({ tintInner: 'green' })).toThrow()
    expect(() => parseLeafParams({ twigStart: .8, twigEnd: .2 })).toThrow()
    for (const [key, [min, max]] of Object.entries(leafRules)) {
      const value = defaultLeafParams[key as keyof typeof leafRules]
      expect(value).toBeGreaterThanOrEqual(min)
      expect(value).toBeLessThanOrEqual(max)
    }
  })

  it('assigns atlas cells within the configured grid', () => {
    const { geometry, cards } = generateLeafCards(growthOf('open'), { ...defaultLeafParams, atlasCols: 2, atlasRows: 2 })
    expect(new Set(cards.map(card => card.cell)).size).toBe(4)
    for (const value of geometry.getAttribute('uv').array) expect(value).toBeLessThanOrEqual(1)
  })

  it('computes soft clump field normals matching analytical Gaussian gradient, handles saddle align < 0, d2Scratch shrink reuse, and atlasCols: 0', () => {
    const env = {
      center: new Vector3(0, 2, 0),
      radii: new Vector3(2, 2, 2),
      clumps: [
        { center: new Vector3(-1, 2, 0), sigma: 0.8, radii: new Vector3(1, 1, 1), yaw: 0, direction: new Vector3(1, 0, 0), density: 1, shade: 0 },
        { center: new Vector3(1, 2, 0), sigma: 1.2, radii: new Vector3(1, 1, 1), yaw: 0, direction: new Vector3(1, 0, 0), density: 1, shade: 0 },
      ],
    }
    const point = new Vector3(-1.5, 2.7, 0.3)
    const crown = envelopeNormal(env, point, 'crown')
    const clumps = envelopeNormal(env, point, 'clumps')
    expect(clumps.length()).toBeCloseTo(1, 6)
    expect(clumps.dot(crown)).toBeGreaterThan(0.3)

    // Exact analytical log-space Gaussian gradient check:
    // G(x) = -sum_i exp(-|x - c_i|^2 / sigma_i^2), grad(-G) = sum_i (x - c_i) * w_i
    const d2s = env.clumps.map(cl => point.distanceToSquared(cl.center) / (cl.sigma * cl.sigma))
    const best = Math.min(...d2s)
    const expectedField = new Vector3()
    env.clumps.forEach((cl, idx) => {
      const w = Math.exp(-(d2s[idx] - best)) / (cl.sigma * cl.sigma)
      expectedField.addScaledVector(point.clone().sub(cl.center), w)
    })
    expectedField.normalize()
    const expectedBlended = crown.clone().multiplyScalar(0.30).addScaledVector(expectedField, 0.70).normalize()
    expect(clumps.distanceTo(expectedBlended)).toBeLessThan(1e-6)

    // True saddle point where analytical field opposes crown normal (align < 0)
    const saddle = new Vector3(-0.3, 2.05, 0)
    const saddleCrown = envelopeNormal(env, saddle, 'crown')
    const saddleNormal = envelopeNormal(env, saddle, 'clumps')
    expect(saddleNormal.length()).toBeCloseTo(1, 6)
    expect(saddleNormal.dot(saddleCrown)).toBeGreaterThan(0.35)

    // Shrinking clumpCount (5 -> 2) must not leak stale d2Scratch entries
    const fiveEnv = {
      center: new Vector3(0, 2, 0),
      radii: new Vector3(2, 2, 2),
      clumps: [0, 1, 2, 3, 4].map(i => ({
        center: new Vector3(-2 + i, 2, 0),
        sigma: 0.7,
        radii: new Vector3(1, 1, 1),
        yaw: 0,
        direction: new Vector3(1, 0, 0),
        density: 1,
        shade: 0,
      })),
    }
    expect(envelopeNormal(fiveEnv, point, 'clumps').length()).toBeCloseTo(1, 6)
    expect(envelopeNormal(env, point, 'clumps').distanceTo(expectedBlended)).toBeLessThan(1e-6)

    // atlasCols: 0 / atlasRows: 0 direct-caller guard never produces NaN UVs
    const g = growthOf('open')
    const { cards } = generateLeafCards(g, defaultLeafParams)
    const zeroAtlasGeo = buildCardGeometry(cards.slice(0, 2), env, { ...defaultLeafParams, atlasCols: 0, atlasRows: 0 })
    const uvArr = zeroAtlasGeo.getAttribute('uv').array
    for (let i = 0; i < uvArr.length; i++) {
      expect(Number.isFinite(uvArr[i])).toBe(true)
    }
    zeroAtlasGeo.dispose()

    for (const cardType of ['drape', 'quad'] as const) {
      const zeroGen = generateLeafCards(g, { ...defaultLeafParams, cardType, atlasCols: 0, atlasRows: 0 })
      const uvs = zeroGen.geometry.getAttribute('uv').array
      expect(uvs.length).toBeGreaterThan(0)
      for (let i = 0; i < uvs.length; i++) {
        expect(Number.isFinite(uvs[i])).toBe(true)
        expect(uvs[i]).toBeGreaterThanOrEqual(0)
        expect(uvs[i]).toBeLessThanOrEqual(1)
      }
      zeroGen.geometry.dispose()
    }
  })
})
