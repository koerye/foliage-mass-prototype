import { describe, expect, it } from 'vitest'
import { PerspectiveCamera, Texture, Vector3 } from 'three'
import type { TreeTextures } from '../src/tree/assemble'
import { radiusAt } from '../src/tree/skeleton'
import {
  buildSketchPlane, closestPointOnPolyline3D, commitStrokeWithMagneticSnap,
  findScreenSpaceSnapTarget, smoothAndResample3D, tupleToVec3,
} from '../src/sketch/snap'
import {
  buildSkeletonFromSketch, buildTreeSpecFromSketch, generateTreeFromSketch,
} from '../src/sketch/sketch-to-tree'
import {
  defaultSketchSettings, parseSketchDocument, SKETCH_DEMOS, SKETCH_STYLE_IDS,
  type SketchDocument, type SketchStroke,
} from '../src/sketch/types'

function dummyTextures(): TreeTextures {
  const mk = (name: string) => { const t = new Texture(); t.name = name; return t }
  return {
    leaf: mk('leaf'), needle: mk('needle'), drape: mk('drape'), palm: mk('palm'),
    grass: mk('grass'), grassTint: mk('grassTint'), fern: mk('fern'),
    flower: mk('flower'), blossom: mk('blossom'),
    sakura: mk('sakura'), cloud: mk('cloud'), maple: mk('maple'), willow: mk('willow'),
    bush: mk('bush'), wildrose: mk('wildrose'),
  }
}

describe('3D Sketch-to-Tree Magnetic Snapping & Generator', () => {
  it('snaps magnetically to origin when empty and to parent trunk spline in screen space', () => {
    const cam = new PerspectiveCamera(38, 1280 / 800, 0.1, 100)
    cam.position.set(0, 2.5, 9)
    cam.lookAt(0, 2.2, 0)
    cam.updateMatrixWorld(true)
    cam.updateProjectionMatrix()

    const projectPx = (v: Vector3) => {
      const p = v.clone().project(cam)
      return { x: (p.x * 0.5 + 0.5) * 1280, y: (-p.y * 0.5 + 0.5) * 800 }
    }

    // 1. Empty canvas near origin snaps cleanly to (0,0,0)
    const origPx = projectPx(new Vector3(0, 0, 0))
    const origSnap = findScreenSpaceSnapTarget(
      { x: origPx.x + 12, y: origPx.y - 8 },
      { width: 1280, height: 800 },
      cam,
      [],
      { snapEnabled: true, snapRadiusPx: 48 },
    )
    expect(origSnap.kind).toBe('origin')
    expect(origSnap.point.length()).toBeLessThan(1e-4)

    // 2. With an S-curved trunk, hovering 18px off mid-trunk snaps cleanly onto trunk curve
    const trunk = SKETCH_DEMOS[0].strokes[0]
    const midPt = tupleToVec3(trunk.points[3])
    const midPx = projectPx(midPt)
    const branchSnap = findScreenSpaceSnapTarget(
      { x: midPx.x + 18, y: midPx.y + 4 },
      { width: 1280, height: 800 },
      cam,
      [trunk],
      { snapEnabled: true, snapRadiusPx: 52 },
    )
    expect(branchSnap.kind).toBe('stroke')
    expect(branchSnap.parentId).toBe(trunk.id)
    expect(branchSnap.parentT).toBeGreaterThan(0.2)
    expect(branchSnap.parentT).toBeLessThan(0.8)
    expect(branchSnap.point.distanceTo(midPt)).toBeLessThan(0.25)

    // 3. Sketch plane passes strictly through the snapped anchor point
    const plane = buildSketchPlane(branchSnap.point, cam, false)
    expect(Math.abs(plane.distanceToPoint(branchSnap.point))).toBeLessThan(1e-5)
  })

  it('auto-grounds upside-down trunks and smoothly bridges detached or reversed branch strokes onto trunk', () => {
    // 1. Trunk drawn top-to-bottom flips upward and grounds cleanly at y = 0
    const rawTrunk = [new Vector3(0.2, 4.8, 0), new Vector3(-0.3, 2.5, 0), new Vector3(0.05, 0.25, 0)]
    const trunkRes = commitStrokeWithMagneticSnap(
      rawTrunk,
      { kind: 'ground', point: rawTrunk[0], screenDistPx: 0 },
      [],
      { id: 'trunk-1', snapEnabled: true, autoAttachGap: true, maxAttachDistance: 2.0 },
    )
    expect(trunkRes).not.toBeNull()
    expect(trunkRes!.stroke.role).toBe('trunk')
    expect(trunkRes!.stroke.points[0][1]).toBe(0)
    expect(trunkRes!.stroke.points[trunkRes!.stroke.points.length - 1][1]).toBeGreaterThan(4.0)

    const trunkStroke = trunkRes!.stroke
    const trunkVecs = trunkStroke.points.map(tupleToVec3)

    // 2. Branch drawn with a 0.45m gap (like the user's reference sketch!) smoothly snaps root onto trunk
    const gapRaw = [
      new Vector3(0.45, 2.5, 0.1),
      new Vector3(1.15, 2.95, 0.12),
      new Vector3(1.85, 3.25, 0.15),
    ]
    const gapRes = commitStrokeWithMagneticSnap(
      gapRaw,
      { kind: 'plane', point: gapRaw[0], screenDistPx: 90 },
      [trunkStroke],
      { id: 'branch-1', snapEnabled: true, autoAttachGap: true, maxAttachDistance: 2.0 },
    )
    expect(gapRes).not.toBeNull()
    expect(gapRes!.snapped).toBe(true)
    expect(gapRes!.autoPulled).toBe(true)
    expect(gapRes!.stroke.parentId).toBe('trunk-1')
    const rootHit = closestPointOnPolyline3D(tupleToVec3(gapRes!.stroke.points[0]), trunkVecs)
    expect(rootHit.distance).toBeLessThan(0.04)
    // Tip silhouette stays close to where artist ended the branch
    const tipPt = tupleToVec3(gapRes!.stroke.points[gapRes!.stroke.points.length - 1])
    expect(tipPt.distanceTo(gapRaw[2])).toBeLessThan(0.05)

    // 3. Reversed branch (drawn tip -> trunk) auto-flips so root attaches to trunk!
    const reversedRaw = [
      new Vector3(-1.9, 3.6, 0),
      new Vector3(-1.1, 3.2, 0),
      new Vector3(-0.35, 2.8, 0),
    ]
    const revRes = commitStrokeWithMagneticSnap(
      reversedRaw,
      { kind: 'plane', point: reversedRaw[0], screenDistPx: 120 },
      [trunkStroke],
      { id: 'branch-2', snapEnabled: true, autoAttachGap: true, maxAttachDistance: 2.0 },
    )
    expect(revRes).not.toBeNull()
    expect(revRes!.snapped).toBe(true)
    const revRoot = tupleToVec3(revRes!.stroke.points[0])
    const revTip = tupleToVec3(revRes!.stroke.points[revRes!.stroke.points.length - 1])
    expect(closestPointOnPolyline3D(revRoot, trunkVecs).distance).toBeLessThan(0.04)
    expect(revTip.x).toBeLessThan(-1.5)

    // 4. Far stray branch (> maxAttachDistance) rigidly pulls onto trunk when autoAttachGap=true
    const farRaw = [new Vector3(4.5, 2.2, 0), new Vector3(5.6, 2.8, 0)]
    const farRes = commitStrokeWithMagneticSnap(
      farRaw,
      { kind: 'plane', point: farRaw[0], screenDistPx: 300 },
      [trunkStroke],
      { id: 'branch-3', snapEnabled: true, autoAttachGap: true, maxAttachDistance: 1.5 },
    )
    expect(farRes).not.toBeNull()
    expect(farRes!.snapped).toBe(true)
    expect(closestPointOnPolyline3D(tupleToVec3(farRes!.stroke.points[0]), trunkVecs).distance).toBeLessThan(0.05)

    // 5. Smoothing preserves endpoints strictly
    const sm = smoothAndResample3D([new Vector3(0, 0, 0), new Vector3(0.5, 1, 0), new Vector3(1, 2, 0)], 8)
    expect(sm).toHaveLength(8)
    expect(sm[0].length()).toBeLessThan(1e-5)
    expect(sm[7].distanceTo(new Vector3(1, 2, 0))).toBeLessThan(1e-5)
  })

  it('generates valid, deterministic 3D trees with bounded child radii across all demos and styles', () => {
    const tex = dummyTextures()
    for (const demo of SKETCH_DEMOS) {
      const settings = defaultSketchSettings(demo.styleId)
      const doc: SketchDocument = { version: 1, name: demo.name, strokes: demo.strokes, settings }
      const res = generateTreeFromSketch(doc, tex)
      try {
        expect(res.asset.stats.triangles).toBeGreaterThan(200)
        expect(res.asset.stats.leaves).toBeGreaterThan(20)
        expect(res.skeleton.branches.length).toBeGreaterThanOrEqual(demo.strokes.length)

        // Pipe-model invariant: every child branch root radius stays strictly within parent radius at socket
        const byId = new Map(res.skeleton.branches.map(b => [b.id, b]))
        for (const b of res.skeleton.branches) {
          if (b.parentId !== undefined && b.socket !== undefined) {
            const parent = byId.get(b.parentId)
            expect(parent).toBeDefined()
            const pR = radiusAt(parent!, b.socket)
            expect(b.rootRadius).toBeLessThanOrEqual(pR * 0.86 + 1e-4)
          }
        }
      } finally {
        res.asset.dispose()
      }
    }

    // Single bare trunk (0 branches drawn) still generates a full balanced tree cleanly
    const soloTrunk: SketchStroke = {
      id: 'trunk-only',
      role: 'trunk',
      thicknessScale: 1,
      points: [[0, 0, 0], [-0.3, 1.8, 0], [0.2, 3.6, 0], [0.05, 5.1, 0]],
    }
    for (const styleId of SKETCH_STYLE_IDS) {
      const settings = defaultSketchSettings(styleId)
      const spec = buildTreeSpecFromSketch([soloTrunk], settings)
      const skel = buildSkeletonFromSketch([soloTrunk], settings, spec)
      expect(skel.branches.length).toBeGreaterThanOrEqual(4)
      expect(skel.clusters.length).toBeGreaterThanOrEqual(3)
    }

    // Round-trip JSON parsing
    const sampleDoc: SketchDocument = {
      version: 1,
      name: '测试草图',
      strokes: SKETCH_DEMOS[0].strokes,
      settings: defaultSketchSettings('sakura'),
    }
    const parsed = parseSketchDocument(JSON.parse(JSON.stringify(sampleDoc)))
    expect(parsed.strokes).toHaveLength(sampleDoc.strokes.length)
    expect(parsed.settings.styleId).toBe('sakura')
    expect(parsed.settings.snapEnabled).toBe(true)
  })
})
