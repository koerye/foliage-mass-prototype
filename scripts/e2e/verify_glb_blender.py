#!/usr/bin/env python3
"""Independent Blender 4.2.0 Cycles GLB audit & render script.

Usage:
  blender -b --factory-startup --python scripts/e2e/verify_glb_blender.py -- <input.glb> <output_dir>
"""
import json
import math
import os
import sys

import bpy
from mathutils import Vector


def parse_args():
    argv = sys.argv
    if "--" not in argv:
        raise RuntimeError("Missing '-- <input.glb> <output_dir>' arguments")
    idx = argv.index("--")
    rest = argv[idx + 1:]
    if len(rest) < 2:
        raise RuntimeError("Usage: ... -- <input.glb> <output_dir>")
    return os.path.abspath(rest[0]), os.path.abspath(rest[1])


def clear_scene():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for block in (bpy.data.meshes, bpy.data.materials, bpy.data.images, bpy.data.cameras, bpy.data.lights):
        for item in list(block):
            if item.users == 0:
                block.remove(item)


def world_bounds(mesh_objs):
    mins = [math.inf, math.inf, math.inf]
    maxs = [-math.inf, -math.inf, -math.inf]
    for obj in mesh_objs:
        for corner in obj.bound_box:
            w = obj.matrix_world @ Vector(corner)
            for i in range(3):
                if not math.isfinite(w[i]):
                    raise RuntimeError(f"Non-finite bound coordinate on {obj.name}")
                mins[i] = min(mins[i], w[i])
                maxs[i] = max(maxs[i], w[i])
    size = [maxs[i] - mins[i] for i in range(3)]
    center = [(mins[i] + maxs[i]) * 0.5 for i in range(3)]
    return mins, maxs, size, center


def setup_camera_and_render(scene, center, size, out_dir):
    diag = max(0.5, math.sqrt(sum(s * s for s in size)))
    target = Vector(center)

    # Studio lighting
    sun_data = bpy.data.lights.new(name="AuditSun", type="SUN")
    sun_data.energy = 3.2
    sun_obj = bpy.data.objects.new(name="AuditSun", object_data=sun_data)
    scene.collection.objects.link(sun_obj)
    sun_obj.rotation_euler = (math.radians(48), math.radians(15), math.radians(38))

    fill_data = bpy.data.lights.new(name="AuditFill", type="AREA")
    fill_data.energy = 80.0 * diag
    fill_data.size = diag * 1.5
    fill_obj = bpy.data.objects.new(name="AuditFill", object_data=fill_data)
    scene.collection.objects.link(fill_obj)
    fill_obj.location = target + Vector((-diag * 1.6, -diag * 1.2, diag * 1.1))

    world = bpy.data.worlds.new("AuditWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.78, 0.84, 0.88, 1.0)
        bg.inputs[1].default_value = 0.7

    cam_data = bpy.data.cameras.new("AuditCam")
    cam_data.lens = 40.0
    cam_obj = bpy.data.objects.new("AuditCam", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 16
    scene.cycles.use_denoising = False
    scene.render.resolution_x = 640
    scene.render.resolution_y = 480
    scene.render.image_settings.file_format = "PNG"

    def aim_camera(pos_vec, out_name):
        cam_obj.location = pos_vec
        direction = target - cam_obj.location
        cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        out_path = os.path.join(out_dir, out_name)
        scene.render.filepath = out_path
        bpy.ops.render.render(write_still=True)
        return out_path

    hero_path = aim_camera(target + Vector((diag * 1.15, -diag * 1.35, diag * 0.75)), "hero_34.png")
    top_path = aim_camera(target + Vector((0.0, -0.05, diag * 1.85)), "top.png")
    return hero_path, top_path


def main():
    input_glb, out_dir = parse_args()
    os.makedirs(out_dir, exist_ok=True)
    if not os.path.exists(input_glb):
        raise FileNotFoundError(f"GLB file not found: {input_glb}")

    clear_scene()
    bpy.ops.import_scene.gltf(filepath=input_glb)

    mesh_objs = [o for o in bpy.data.objects if o.type == "MESH"]
    if len(mesh_objs) < 1:
        raise RuntimeError("Imported GLB has 0 MESH objects in Blender")

    poly_count = sum(len(o.data.polygons) for o in mesh_objs)
    if poly_count <= 0:
        raise RuntimeError(f"Imported GLB has {poly_count} polygons <= 0")

    mins, maxs, size, center = world_bounds(mesh_objs)
    if math.sqrt(sum(s * s for s in size)) <= 1e-5:
        raise RuntimeError(f"Imported GLB world bounds degenerate: size={size}")

    checked_images = []
    for img in bpy.data.images:
        if img.name in ("Render Result", "Viewer Node"):
            continue
        if img.users <= 0:
            continue
        w, h = int(img.size[0]), int(img.size[1])
        if w <= 0 or h <= 0:
            raise RuntimeError(f"Material image '{img.name}' has invalid dimensions {w}x{h}")
        checked_images.append({"name": img.name, "width": w, "height": h})

    material_names = [m.name for m in bpy.data.materials if m.users > 0]
    hero_path, top_path = setup_camera_and_render(bpy.context.scene, center, size, out_dir)

    report = {
        "ok": True,
        "blender_version": bpy.app.version_string,
        "input_glb": input_glb,
        "mesh_objects": len(mesh_objs),
        "polygons": poly_count,
        "bounds_min": mins,
        "bounds_max": maxs,
        "bounds_size": size,
        "materials": material_names,
        "images": checked_images,
        "renders": {"hero_34": hero_path, "top": top_path},
    }
    report_path = os.path.join(out_dir, "blender_audit.json")
    with open(report_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2, ensure_ascii=False)
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}), file=sys.stderr)
        sys.exit(1)
