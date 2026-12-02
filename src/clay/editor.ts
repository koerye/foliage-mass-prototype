import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  Plane,
  Raycaster,
  SphereGeometry,
  Vector2,
  Vector3,
  type PerspectiveCamera,
  type Scene,
} from 'three'
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { ClayInspection, ClayStructureOp } from './assemble'
import type { ClayAssetSpec } from './spec'

export type ClayEditMode = 'off' | 'lobes' | 'branches' | 'nodes'

export interface ClayEditorSelection {
  kind: 'lobe' | 'branch' | 'node'
  id: string
}

export interface ClayEditorHost {
  scene: Scene
  camera: PerspectiveCamera
  controls: OrbitControls
  domElement: HTMLElement
  getSpec: () => ClayAssetSpec
  getInspection: () => ClayInspection | undefined
  applyOps: (ops: ClayStructureOp | readonly ClayStructureOp[], commitUndo: boolean) => void
  onSelectionChange: (sel: ClayEditorSelection | null) => void
  onModeChange: (mode: ClayEditMode) => void
  renderNow: () => void
}

interface HandleMeta {
  kind: 'lobe' | 'branch' | 'node'
  id: string
  worldCenter: Vector3
}

/**
 * Interactive 3D Viewport Manipulator for Clay Studio:
 * - `'lobes'`: Click & drag SDF crown lobes in 3D (live smooth-union SDF fusion!)
 * - `'branches'`: Click & drag skeleton branch tips in 3D (live curved bough updates!)
 * - `'nodes'`: Click & drag declarative Blueprint primitive nodes in 3D
 * Hold Shift while dragging to lock vertical Y-axis motion.
 */
export class ClayViewportEditor {
  private mode: ClayEditMode = 'off'
  private selection: ClayEditorSelection | null = null
  private hoveredId: string | null = null

  private readonly overlayGroup = new Group()
  private readonly pickTargets: Mesh[] = []
  private readonly handleMeta = new Map<Mesh, HandleMeta>()
  private readonly raycaster = new Raycaster()
  private readonly pointerNdc = new Vector2()

  private dragging: {
    meta: HandleMeta
    plane: Plane
    startHit: Vector3
    startSpecSnapshot: ClayAssetSpec
    startWorldCenter: Vector3
    moved: boolean
  } | null = null

  private readonly sphereGeo = new SphereGeometry(1, 14, 10)
  private readonly wireSphereGeo = new SphereGeometry(1, 12, 8)
  private readonly ownedGeos: BufferGeometry[] = []
  private readonly ownedMats: (MeshBasicMaterial | LineBasicMaterial)[] = []

  constructor(private readonly host: ClayEditorHost) {
    this.overlayGroup.name = 'ClayEditorOverlay'
    this.overlayGroup.renderOrder = 950
    this.host.scene.add(this.overlayGroup)

    this.host.domElement.addEventListener('pointerdown', this.onPointerDown, { capture: true })
    window.addEventListener('pointermove', this.onPointerMove)
    window.addEventListener('pointerup', this.onPointerUp)
    window.addEventListener('keydown', this.onKeyDown)
  }

  getMode(): ClayEditMode {
    return this.mode
  }

  getSelection(): ClayEditorSelection | null {
    return this.selection
  }

  setMode(next: ClayEditMode) {
    if (this.mode === next) return
    this.mode = next
    if (next === 'off') {
      this.selection = null
      this.host.onSelectionChange(null)
    } else if (this.selection) {
      const expected = next === 'lobes' ? 'lobe' : next === 'branches' ? 'branch' : 'node'
      if (this.selection.kind !== expected) {
        this.selection = null
        this.host.onSelectionChange(null)
      }
    }
    this.refresh()
    this.host.onModeChange(next)
  }

  select(sel: ClayEditorSelection | null) {
    this.selection = sel
    this.refresh()
    this.host.onSelectionChange(sel)
  }

  private clearOverlay() {
    while (this.overlayGroup.children.length > 0) {
      this.overlayGroup.remove(this.overlayGroup.children[0])
    }
    for (const g of this.ownedGeos) g.dispose()
    for (const m of this.ownedMats) m.dispose()
    this.ownedGeos.length = 0
    this.ownedMats.length = 0
    this.pickTargets.length = 0
    this.handleMeta.clear()
  }

  /** Rebuilds 3D handles from the latest `BuiltClayAsset.inspection`. */
  refresh() {
    this.clearOverlay()
    if (this.mode === 'off') {
      this.host.renderNow()
      return
    }
    const insp = this.host.getInspection()
    if (!insp) return

    // Validate current selection still exists
    if (this.selection) {
      const exists =
        (this.selection.kind === 'lobe' && insp.lobes.some(l => l.id === this.selection!.id)) ||
        (this.selection.kind === 'branch' && insp.branches.some(b => b.id === this.selection!.id)) ||
        (this.selection.kind === 'node' && insp.blueprintNodes.some(n => n.id === this.selection!.id))
      if (!exists) {
        this.selection = null
        this.host.onSelectionChange(null)
      }
    }

    const hullPalette = [0x2a9d8f, 0xe76f51, 0x3a86ff, 0x9b5de5, 0xf4a261, 0x06d6a0]
    const hullColorMap = new Map<string, number>()

    if (this.mode === 'lobes') {
      for (const lobe of insp.lobes) {
        let groupColor = hullColorMap.get(lobe.hullGroupId)
        if (groupColor === undefined) {
          groupColor = hullPalette[hullColorMap.size % hullPalette.length]
          hullColorMap.set(lobe.hullGroupId, groupColor)
        }
        const isSel = this.selection?.kind === 'lobe' && this.selection.id === lobe.id
        const isHover = this.hoveredId === lobe.id
        const colorHex = isSel ? 0xff7b00 : isHover ? 0xffbe0b : groupColor

        // Translucent SDF ellipsoid wireframe cage
        const cageMat = new MeshBasicMaterial({
          color: colorHex,
          wireframe: true,
          transparent: true,
          opacity: isSel ? 0.62 : isHover ? 0.45 : 0.24,
          depthTest: true,
          depthWrite: false,
        })
        this.ownedMats.push(cageMat)
        const cage = new Mesh(this.wireSphereGeo, cageMat)
        cage.position.set(lobe.center[0], lobe.center[1], lobe.center[2])
        cage.scale.set(lobe.radii[0], lobe.radii[1], lobe.radii[2])
        cage.renderOrder = 960
        this.overlayGroup.add(cage)

        // Clickable always-on-top center drag pin
        const pinMat = new MeshBasicMaterial({
          color: isSel ? 0xff5900 : isHover ? 0xffc300 : colorHex,
          depthTest: false,
          depthWrite: false,
          transparent: true,
          opacity: isSel ? 0.96 : 0.88,
        })
        this.ownedMats.push(pinMat)
        const pin = new Mesh(this.sphereGeo, pinMat)
        pin.position.set(lobe.center[0], lobe.center[1], lobe.center[2])
        const pinR = isSel ? 0.068 : 0.052
        pin.scale.setScalar(pinR)
        pin.renderOrder = 999
        this.overlayGroup.add(pin)

        const meta: HandleMeta = {
          kind: 'lobe',
          id: lobe.id,
          worldCenter: new Vector3(lobe.center[0], lobe.center[1], lobe.center[2]),
        }
        this.pickTargets.push(pin)
        this.handleMeta.set(pin, meta)
      }
    } else if (this.mode === 'branches') {
      for (const br of insp.branches) {
        const isSel = this.selection?.kind === 'branch' && this.selection.id === br.id
        const isHover = this.hoveredId === br.id
        const lineColor = isSel ? 0xff6b00 : isHover ? 0xffbe0b : br.level === 1 ? 0x2ec4b6 : 0x8ecae6

        // Skeleton spine curve line
        if (br.points.length >= 2) {
          const verts = new Float32Array(br.points.length * 3)
          for (let i = 0; i < br.points.length; i++) {
            verts[i * 3] = br.points[i][0]
            verts[i * 3 + 1] = br.points[i][1]
            verts[i * 3 + 2] = br.points[i][2]
          }
          const lineGeo = new BufferGeometry()
          lineGeo.setAttribute('position', new Float32BufferAttribute(verts, 3))
          const lineMat = new LineBasicMaterial({
            color: lineColor,
            depthTest: false,
            transparent: true,
            opacity: isSel ? 1.0 : 0.82,
          })
          this.ownedGeos.push(lineGeo)
          this.ownedMats.push(lineMat)
          const line = new Line(lineGeo, lineMat)
          line.renderOrder = 980
          this.overlayGroup.add(line)
        }

        // Draggable branch tip handle pin
        const pinMat = new MeshBasicMaterial({
          color: isSel ? 0xff5900 : isHover ? 0xffc300 : br.level === 1 ? 0x10b981 : 0x3b82f6,
          depthTest: false,
          depthWrite: false,
          transparent: true,
          opacity: 0.94,
        })
        this.ownedMats.push(pinMat)
        const pin = new Mesh(this.sphereGeo, pinMat)
        pin.position.set(br.tip[0], br.tip[1], br.tip[2])
        pin.scale.setScalar(isSel ? 0.068 : 0.052)
        pin.renderOrder = 999
        this.overlayGroup.add(pin)

        const meta: HandleMeta = {
          kind: 'branch',
          id: br.id,
          worldCenter: new Vector3(br.tip[0], br.tip[1], br.tip[2]),
        }
        this.pickTargets.push(pin)
        this.handleMeta.set(pin, meta)
      }
    } else if (this.mode === 'nodes') {
      for (const node of insp.blueprintNodes) {
        if (!node.visible) continue
        const isSel = this.selection?.kind === 'node' && this.selection.id === node.id
        const isHover = this.hoveredId === node.id
        const pinMat = new MeshBasicMaterial({
          color: isSel ? 0xff5900 : isHover ? 0xffc300 : 0x7c3aed,
          depthTest: false,
          depthWrite: false,
          transparent: true,
          opacity: 0.94,
        })
        this.ownedMats.push(pinMat)
        const pin = new Mesh(this.sphereGeo, pinMat)
        pin.position.set(node.center[0], node.center[1], node.center[2])
        pin.scale.setScalar(isSel ? 0.072 : 0.055)
        pin.renderOrder = 999
        this.overlayGroup.add(pin)

        const meta: HandleMeta = {
          kind: 'node',
          id: node.id,
          worldCenter: new Vector3(node.center[0], node.center[1], node.center[2]),
        }
        this.pickTargets.push(pin)
        this.handleMeta.set(pin, meta)
      }
    }

    this.host.renderNow()
  }

  private updateRayFromEvent(ev: PointerEvent): boolean {
    const rect = this.host.domElement.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return false
    this.pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1
    this.pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1
    this.raycaster.setFromCamera(this.pointerNdc, this.host.camera)
    return true
  }

  private onPointerDown = (ev: PointerEvent) => {
    if (this.mode === 'off' || ev.button !== 0 || this.pickTargets.length === 0) return
    if (!this.updateRayFromEvent(ev)) return

    const hits = this.raycaster.intersectObjects(this.pickTargets, false)
    if (hits.length === 0) return

    const hitMesh = hits[0].object as Mesh
    const meta = this.handleMeta.get(hitMesh)
    if (!meta) return

    // Intercept before OrbitControls starts orbiting!
    ev.stopPropagation()
    ev.preventDefault()

    this.selection = { kind: meta.kind, id: meta.id }
    this.host.onSelectionChange(this.selection)

    const camDir = new Vector3()
    this.host.camera.getWorldDirection(camDir)
    const dragPlane = new Plane().setFromNormalAndCoplanarPoint(camDir.negate(), meta.worldCenter)
    const startHit = new Vector3()
    if (!this.raycaster.ray.intersectPlane(dragPlane, startHit)) {
      startHit.copy(meta.worldCenter)
    }

    this.host.controls.enabled = false
    this.dragging = {
      meta,
      plane: dragPlane,
      startHit,
      startSpecSnapshot: JSON.parse(JSON.stringify(this.host.getSpec())) as ClayAssetSpec,
      startWorldCenter: meta.worldCenter.clone(),
      moved: false,
    }
    this.host.domElement.style.cursor = 'grabbing'
    this.refresh()
  }

  private onPointerMove = (ev: PointerEvent) => {
    if (this.mode === 'off') return
    if (!this.updateRayFromEvent(ev)) return

    if (this.dragging) {
      const curHit = new Vector3()
      if (!this.raycaster.ray.intersectPlane(this.dragging.plane, curHit)) return
      const worldDelta = curHit.sub(this.dragging.startHit)
      if (ev.shiftKey) {
        worldDelta.x = 0
        worldDelta.z = 0
      }
      if (worldDelta.lengthSq() > 1e-5) this.dragging.moved = true

      const startSpec = this.dragging.startSpecSnapshot
      const invScale = 1 / Math.max(0.25, startSpec.scale || 1)
      const dx = worldDelta.x * invScale
      const dy = worldDelta.y * invScale
      const dz = worldDelta.z * invScale
      const { kind, id } = this.dragging.meta

      if (kind === 'lobe') {
        const prevEdit = startSpec.edits.lobes.find(e => e.id === id)
        if (prevEdit?.isNew && prevEdit.center) {
          this.host.applyOps({
            op: 'editLobe',
            id,
            center: [prevEdit.center[0] + dx, prevEdit.center[1] + dy, prevEdit.center[2] + dz],
          }, false)
        } else {
          const baseOff = prevEdit?.offset ?? [0, 0, 0]
          this.host.applyOps({
            op: 'editLobe',
            id,
            offset: [baseOff[0] + dx, baseOff[1] + dy, baseOff[2] + dz],
          }, false)
        }
      } else if (kind === 'branch') {
        const prevEdit = startSpec.edits.branches.find(e => e.id === id)
        const baseOff = prevEdit?.tipOffset ?? [0, 0, 0]
        this.host.applyOps({
          op: 'editBranch',
          id,
          tipOffset: [baseOff[0] + dx, baseOff[1] + dy, baseOff[2] + dz],
        }, false)
      } else if (kind === 'node') {
        const srcNode = startSpec.blueprint?.nodes.find(n => n.id === id)
        const basePos = srcNode?.position ?? [0, 0, 0]
        this.host.applyOps({
          op: 'updateNode',
          id,
          patch: {
            position: [
              Number((basePos[0] + dx).toFixed(3)),
              Number((basePos[1] + dy).toFixed(3)),
              Number((basePos[2] + dz).toFixed(3)),
            ],
          },
        }, false)
      }
      return
    }

    // Hover affordance
    const hits = this.raycaster.intersectObjects(this.pickTargets, false)
    const nextHover = hits.length > 0 ? this.handleMeta.get(hits[0].object as Mesh)?.id ?? null : null
    if (nextHover !== this.hoveredId) {
      this.hoveredId = nextHover
      this.host.domElement.style.cursor = nextHover ? 'grab' : ''
      this.refresh()
    }
  }

  private onPointerUp = () => {
    if (!this.dragging) return
    const wasMoved = this.dragging.moved
    const { kind, id } = this.dragging.meta
    this.dragging = null
    this.host.controls.enabled = true
    this.host.domElement.style.cursor = this.hoveredId ? 'grab' : ''
    if (wasMoved) {
      // Commit final drag state onto the undo stack cleanly
      const spec = this.host.getSpec()
      if (kind === 'lobe') {
        const cur = spec.edits.lobes.find(e => e.id === id)
        if (cur) this.host.applyOps({ op: 'editLobe', ...cur }, true)
      } else if (kind === 'branch') {
        const cur = spec.edits.branches.find(e => e.id === id)
        if (cur) this.host.applyOps({ op: 'editBranch', ...cur }, true)
      } else if (kind === 'node') {
        const cur = spec.blueprint?.nodes.find(n => n.id === id)
        if (cur?.position) this.host.applyOps({ op: 'updateNode', id, patch: { position: cur.position } }, true)
      }
    }
  }

  private onKeyDown = (ev: KeyboardEvent) => {
    if (this.mode === 'off' || !this.selection) return
    const target = ev.target as HTMLElement | null
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return

    if (ev.key === 'Delete' || ev.key === 'Backspace') {
      ev.preventDefault()
      const sel = this.selection
      this.selection = null
      if (sel.kind === 'lobe') {
        this.host.applyOps({ op: 'removeLobe', id: sel.id }, true)
      } else if (sel.kind === 'branch') {
        this.host.applyOps({ op: 'removeBranch', id: sel.id }, true)
      } else if (sel.kind === 'node') {
        this.host.applyOps({ op: 'removeNode', id: sel.id }, true)
      }
      this.host.onSelectionChange(null)
    } else if (ev.key === 'Escape') {
      this.select(null)
    }
  }

  dispose() {
    this.clearOverlay()
    this.sphereGeo.dispose()
    this.wireSphereGeo.dispose()
    this.host.scene.remove(this.overlayGroup)
    this.host.domElement.removeEventListener('pointerdown', this.onPointerDown, { capture: true })
    window.removeEventListener('pointermove', this.onPointerMove)
    window.removeEventListener('pointerup', this.onPointerUp)
    window.removeEventListener('keydown', this.onKeyDown)
  }
}
