// Frozen data types for the Round 1 controlled Vine-V2 prototype (B1 foliage-volume vs B2 proxy-shell).

export type VineV2Variant = 'foliage-volume' | 'proxy-shell'
export type VineV2ViewMode = 'final' | 'clay' | 'skeleton' | 'normals'
export type VineV2PathRole = 'climb' | 'crown' | 'drape'

export interface VineV2Path {
  id: number
  role: VineV2PathRole
  points: [number, number, number][]
  baseRadius: number
  tipRadius: number
  parentId?: number
  parentT?: number
}

export interface EnvelopeSpec {
  id: string
  pathId: number
  center: [number, number, number]
  radii: [number, number, number]
  yaw: number
  pitch: number
  roll: number
  taperTip: number
  density: number
  isPrimary: boolean
}

export interface CurtainSpec {
  id: string
  pathId: number
  anchor: [number, number, number]
  outDir: [number, number, number]
  length: number
  shoulderWidth: number
  tipWidth: number
  stiffness: number
  sway: number
  twistRad: number
  hasSideShoot: boolean
  catenaryEnd?: [number, number, number]
}

export interface FocalBudSpec {
  position: [number, number, number]
  normal: [number, number, number]
  scale: number
  seed: number
}

export interface BreathingZone {
  name: string
  minX: number
  maxX: number
  minY: number
  maxY: number
  minZ: number
  maxZ: number
}

export interface VineV2Timings {
  coldHostMs: number
  hotRebuildMs: number
  meshCommitMs: number
  totalMs: number
}

export interface VineV2Stats {
  variant: VineV2Variant
  stemTris: number
  shellTris: number
  curtainTris: number
  leafTris: number
  budTris: number
  totalTris: number
  vertices: number
  leafCards: number
  curtains: number
  drawCalls: number
  timings: VineV2Timings
}
