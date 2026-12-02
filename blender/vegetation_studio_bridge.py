#!/usr/bin/env python3
"""Vegetation Studio <-> Blender Live Bridge Add-on & CLI Bootstrap.

Supports two export modes selectable in Vegetation Studio:
- `raw` ("无添加导出"): Pure native GLB/glTF/FBX import leaving Blender materials,
  lights, world, and render settings completely untouched.
- `lookdev` ("还原渲染导出" / 添加剂模式): Automatically upgrades imported materials
  to Vegetation Studio stylized Blender shader graphs (unflipped spherized crown normals,
  backlit SSS, cool shadow hue lift, 3-zone vertical warmth, paintedLight color mass,
  edge-on sliver cleanup, soft translucent canopy shadows) and sets up matching studio
  Sun/Fill/Hemisphere World lighting, EEVEE Next / Cycles render settings, and color
  management so Blender matches Vegetation Studio's artistic look out of the box.
"""

bl_info = {
    "name": "Vegetation Studio Bridge",
    "author": "Vegetation Studio",
    "version": (1, 1, 0),
    "blender": (3, 6, 0),
    "location": "View3D > Sidebar (N) > Vegetation Studio",
    "description": "Receive 1-click 3D assets (GLB / glTF / FBX) from Vegetation Studio with optional stylized Lookdev material & render matching",
    "category": "Import-Export",
}

import json
import math
import os
import queue
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import bpy
from mathutils import Vector

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 27895
ALLOWED_EXTS = {".glb", ".gltf", ".fbx"}
MAX_REQUEST_BYTES = 4 * 1024 * 1024  # 4 MB JSON metadata + lookdev profile cap
LOCAL_ORIGIN_RE = re.compile(r"^https?://(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$", re.IGNORECASE)

_state = {
    "server": None,
    "thread": None,
    "port": DEFAULT_PORT,
    "running": False,
    "queue": queue.Queue(),
    "timer_registered": False,
    "last_asset": "",
    "last_time": "",
    "last_mode": "raw",
    "last_lighting": "",
    "last_error": "",
    "import_count": 0,
}

DEFAULT_LIGHTING = {
    "label": "清透画室",
    "bg": "#f2f1ec",
    "keyColor": "#fff6ea",
    "keyIntensity": 2.15,
    "keyDir": [0.83, 1.84, 1.05],
    "fillColor": "#dce8ff",
    "fillIntensity": 0.68,
    "fillDir": [-7.0, 3.0, -4.0],
    "hemiSky": "#f8f9fc",
    "hemiGround": "#dcd6d2",
    "hemiIntensity": 1.38,
    "shadowColor": "#4e505e",
    "shadowOpacity": 0.15,
    "exposure": 1.06,
}


def _blender_version_str():
    return ".".join(str(x) for x in bpy.app.version)


def _srgb_channel_to_linear(c):
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def _hex_to_linear_rgb(hex_str, fallback=(1.0, 1.0, 1.0)):
    s = str(hex_str or "").strip().lstrip("#")
    if len(s) == 3:
        s = "".join(ch * 2 for ch in s)
    if len(s) != 6:
        return fallback
    try:
        r = _srgb_channel_to_linear(int(s[0:2], 16) / 255.0)
        g = _srgb_channel_to_linear(int(s[2:4], 16) / 255.0)
        b = _srgb_channel_to_linear(int(s[4:6], 16) / 255.0)
        return (r, g, b)
    except ValueError:
        return fallback


def _three_dir_to_blender(vec3):
    """Convert Three.js right-handed Y-up direction (x, y, z) to Blender Z-up (x, -z, y)."""
    try:
        x, y, z = float(vec3[0]), float(vec3[1]), float(vec3[2])
    except Exception:
        x, y, z = 0.83, 1.84, 1.05
    v = Vector((x, -z, y))
    if v.length < 1e-6:
        return Vector((0.4, -0.5, 0.8)).normalized()
    return v.normalized()


def _get_or_create_collection(name):
    col_name = (name or "VegetationStudio").strip() or "VegetationStudio"
    col = bpy.data.collections.get(col_name)
    if col is None:
        col = bpy.data.collections.new(col_name)
        bpy.context.scene.collection.children.link(col)
    else:
        scene_root = bpy.context.scene.collection
        if col.name not in scene_root.children and col != scene_root:
            try:
                scene_root.children.link(col)
            except RuntimeError:
                pass
    return col


def _purge_unused_datablocks():
    for block in (bpy.data.meshes, bpy.data.materials, bpy.data.images, bpy.data.lights):
        for item in list(block):
            if item.users == 0:
                try:
                    block.remove(item)
                except Exception:
                    pass


def _is_factory_default_scene():
    names = {obj.name for obj in bpy.context.scene.objects}
    return names.issubset({"Cube", "Camera", "Light"}) and "Cube" in names


def _clear_default_cube_if_factory():
    if not _is_factory_default_scene():
        return False
    cube = bpy.data.objects.get("Cube")
    if cube is None:
        return False
    try:
        bpy.data.objects.remove(cube, do_unlink=True)
        _purge_unused_datablocks()
        return True
    except Exception:
        return False


def _remove_existing_asset(asset_name):
    """Remove previously imported objects tagged with the same vs_asset_name.
    Returns (removed_count, saved_transform_or_none).
    """
    if not asset_name:
        return 0, None
    matches = [obj for obj in list(bpy.data.objects) if obj.get("vs_asset_name") == asset_name]
    if not matches:
        return 0, None

    match_set = set(matches)
    roots = [o for o in matches if o.parent is None or o.parent not in match_set]
    saved_transform = None
    if len(roots) == 1:
        r = roots[0]
        saved_transform = (
            tuple(r.location),
            tuple(r.rotation_euler),
            tuple(r.scale),
        )

    removed_count = 0
    for obj in matches:
        try:
            bpy.data.objects.remove(obj, do_unlink=True)
            removed_count += 1
        except Exception:
            pass
    _purge_unused_datablocks()
    return removed_count, saved_transform


def _move_to_collection(objs, target_col):
    for obj in objs:
        for col in list(obj.users_collection):
            if col != target_col:
                try:
                    col.objects.unlink(obj)
                except Exception:
                    pass
        if target_col not in obj.users_collection:
            try:
                target_col.objects.link(obj)
            except Exception:
                pass


# ---------------- Lookdev Shader Node Helpers (Blender 3.6 - 4.5+) ----------------

def _enabled_socket(sockets, name):
    for s in sockets:
        if s.name == name and getattr(s, "enabled", True):
            return s
    for s in sockets:
        if s.name == name:
            return s
    return None


def _set_first_socket(sockets, names, value):
    for nm in names:
        sock = _enabled_socket(sockets, nm)
        if sock is not None:
            try:
                sock.default_value = value
                return sock
            except Exception:
                pass
    return None


def _new_mix(nodes, data_type="RGBA", blend_type="MIX", clamp_factor=True, clamp_result=False, loc=(0, 0)):
    m = nodes.new("ShaderNodeMix")
    m.data_type = data_type
    if data_type == "RGBA":
        m.blend_type = blend_type
        m.clamp_result = clamp_result
    m.clamp_factor = clamp_factor
    m.location = loc
    return m


def _mix_in(m, name):
    return _enabled_socket(m.inputs, name)


def _mix_out(m):
    return _enabled_socket(m.outputs, "Result") or m.outputs[0]


def _new_math(nodes, op, loc=(0, 0), clamp=False):
    n = nodes.new("ShaderNodeMath")
    n.operation = op
    n.use_clamp = clamp
    n.location = loc
    return n


def _new_vec_math(nodes, op, loc=(0, 0)):
    n = nodes.new("ShaderNodeVectorMath")
    n.operation = op
    n.location = loc
    return n


def _new_map_range(nodes, fmin, fmax, tmin=0.0, tmax=1.0, interp="LINEAR", clamp=True, loc=(0, 0)):
    n = nodes.new("ShaderNodeMapRange")
    n.interpolation_type = interp
    n.clamp = clamp
    n.inputs["From Min"].default_value = fmin
    n.inputs["From Max"].default_value = fmax
    n.inputs["To Min"].default_value = tmin
    n.inputs["To Max"].default_value = tmax
    n.location = loc
    return n


def _trace_upstream_nodes(start_socket, max_depth=8):
    """Collect upstream image/vertex-color/normal-map nodes from a BSDF input socket."""
    found = {"images": [], "vcols": [], "normal_maps": []}
    visited = set()

    def _walk(sock, depth):
        if depth > max_depth or sock is None or not sock.is_linked:
            return
        for lk in sock.links:
            src = lk.from_node
            if src is None or src in visited:
                continue
            visited.add(src)
            if src.type == "TEX_IMAGE" and getattr(src, "image", None) is not None:
                found["images"].append(src)
            elif src.type in ("VERTEX_COLOR", "ATTRIBUTE"):
                found["vcols"].append(src)
            elif src.type == "NORMAL_MAP":
                found["normal_maps"].append(src)
            for inp in src.inputs:
                if inp.is_linked:
                    _walk(inp, depth + 1)

    _walk(start_socket, 0)
    return found


def _strip_blender_suffix(name):
    return re.sub(r"\.\d{3}$", "", str(name or "").strip())


def _match_material_meta(mat_name, materials_map):
    if not isinstance(materials_map, dict):
        return None
    if mat_name in materials_map:
        return materials_map[mat_name]
    base = _strip_blender_suffix(mat_name)
    if base in materials_map:
        return materials_map[base]
    low = base.lower()
    for k, v in materials_map.items():
        if k.lower() == low:
            return v
    return None


def _infer_role_from_name(mat_name):
    low = _strip_blender_suffix(mat_name).lower()
    if "decor_petal" in low or "ambientpetal" in low:
        return "petal"
    if "plant_stem" in low or "lotus_stem" in low or "flowerstem" in low:
        return "stem"
    if "rock" in low:
        return "rock"
    if "bark" in low or "culm" in low or "vine_stem" in low or "trunk" in low:
        return "bark"
    if "grass" in low or "blade" in low:
        return "grass"
    if any(k in low for k in ("foliage", "leaf", "leaves", "flower", "vine_leave", "lotus_leave", "lotus_petal", "kelp", "seagrass", "needle", "fern", "palm")):
        return "foliage"
    return "other"


def _find_color_attr_for_material(mat, mesh_objs):
    for obj in mesh_objs:
        if obj.type != "MESH" or obj.data is None:
            continue
        if mat in list(obj.data.materials):
            attrs = getattr(obj.data, "color_attributes", None)
            if attrs and len(attrs) > 0:
                for a in attrs:
                    if a.name in ("COLOR_0", "Color", "Col"):
                        return a.name
                return attrs[0].name
    return None


def _set_material_alpha_mode(mat, alpha_cutoff=0.35, has_alpha=True):
    mat.use_backface_culling = False
    if not has_alpha:
        return
    # Blender 4.2+ EEVEE Next clean dithered alpha (zero sorting glitches)
    if hasattr(mat, "surface_render_method"):
        mat.surface_render_method = "DITHERED"
    if hasattr(mat, "use_transparent_shadow"):
        mat.use_transparent_shadow = True
    # Blender 3.6 - 4.1 fallback
    if hasattr(mat, "blend_method"):
        try:
            mat.blend_method = "CLIP"
        except Exception:
            pass
    if hasattr(mat, "shadow_method"):
        try:
            mat.shadow_method = "HASHED"
        except Exception:
            pass
    if hasattr(mat, "alpha_threshold"):
        try:
            mat.alpha_threshold = max(0.05, min(0.95, float(alpha_cutoff)))
        except Exception:
            pass


def _build_recolor_nodes(nodes, links, img_color_sock, vcol_sock, recolor_meta, x=-900, y=300):
    """Port of Vegetation Studio's perceptual HSL/HSV color transfer (`recTransferColor`).
    Prevents green/colored leaf textures multiplied by pink/autumn vertex colors from turning muddy brown.
    """
    strength = max(0.0, min(1.0, float(recolor_meta.get("strength", 0.0))))
    mean_h = float(recolor_meta.get("meanH", 0.33))
    mean_s = max(0.12, float(recolor_meta.get("meanS", 0.45)))
    mean_l = max(0.15, float(recolor_meta.get("meanL", 0.45)))

    mul_node = _new_mix(nodes, "RGBA", "MULTIPLY", loc=(x + 560, y + 140))
    _mix_in(mul_node, "Factor").default_value = 1.0
    links.new(img_color_sock, _mix_in(mul_node, "A"))
    links.new(vcol_sock, _mix_in(mul_node, "B"))

    sep_tex = nodes.new("ShaderNodeSeparateColor")
    sep_tex.mode = "HSV"
    sep_tex.location = (x, y)
    links.new(img_color_sock, sep_tex.inputs["Color"])

    sep_tgt = nodes.new("ShaderNodeSeparateColor")
    sep_tgt.mode = "HSV"
    sep_tgt.location = (x, y - 180)
    links.new(vcol_sock, sep_tgt.inputs["Color"])

    # Hue: targetH + (texH - meanH) * 0.42 (wrapped in [0, 1])
    dh = _new_math(nodes, "SUBTRACT", loc=(x + 180, y + 60))
    links.new(sep_tex.outputs[0], dh.inputs[0])
    dh.inputs[1].default_value = mean_h
    dh_scale = _new_math(nodes, "MULTIPLY", loc=(x + 320, y + 60))
    links.new(dh.outputs[0], dh_scale.inputs[0])
    dh_scale.inputs[1].default_value = 0.42
    h_add = _new_math(nodes, "ADD", loc=(x + 460, y + 60))
    links.new(sep_tgt.outputs[0], h_add.inputs[0])
    links.new(dh_scale.outputs[0], h_add.inputs[1])
    h_wrap = _new_math(nodes, "FRACT", loc=(x + 600, y + 60))
    links.new(h_add.outputs[0], h_wrap.inputs[0])

    # Saturation: tgtS * clamp(0.75 + 0.45 * (texS / meanS), 0.55, 1.35)
    s_div = _new_math(nodes, "DIVIDE", loc=(x + 180, y - 80))
    links.new(sep_tex.outputs[1], s_div.inputs[0])
    s_div.inputs[1].default_value = mean_s
    s_map = _new_map_range(nodes, 0.0, 1.5, 0.72, 1.32, clamp=True, loc=(x + 340, y - 80))
    links.new(s_div.outputs[0], s_map.inputs["Value"])
    s_out = _new_math(nodes, "MULTIPLY", clamp=True, loc=(x + 520, y - 80))
    links.new(sep_tgt.outputs[1], s_out.inputs[0])
    links.new(s_map.outputs["Result"], s_out.inputs[1])

    # Value: tgtV * clamp(texV / meanL, 0.48, 1.42)
    v_div = _new_math(nodes, "DIVIDE", loc=(x + 180, y - 240))
    links.new(sep_tex.outputs[2], v_div.inputs[0])
    v_div.inputs[1].default_value = mean_l
    v_map = _new_map_range(nodes, 0.48, 1.42, 0.48, 1.42, clamp=True, loc=(x + 340, y - 240))
    links.new(v_div.outputs[0], v_map.inputs["Value"])
    v_out = _new_math(nodes, "MULTIPLY", clamp=False, loc=(x + 520, y - 240))
    links.new(sep_tgt.outputs[2], v_out.inputs[0])
    links.new(v_map.outputs["Result"], v_out.inputs[1])

    comb = nodes.new("ShaderNodeCombineColor")
    comb.mode = "HSV"
    comb.location = (x + 740, y - 60)
    links.new(h_wrap.outputs[0], comb.inputs[0])
    links.new(s_out.outputs[0], comb.inputs[1])
    links.new(v_out.outputs[0], comb.inputs[2])

    blend = _new_mix(nodes, "RGBA", "MIX", loc=(x + 920, y + 40))
    _mix_in(blend, "Factor").default_value = strength * 0.78
    links.new(_mix_out(mul_node), _mix_in(blend, "A"))
    links.new(comb.outputs["Color"], _mix_in(blend, "B"))
    return _mix_out(blend)


def _upgrade_foliage_material(mat, meta, lighting_cfg, mesh_objs):
    """Rebuild foliage/flower/grass material with Vegetation Studio stylized shader nodes:
    1. Restores unflipped spherized crown normals on Backfacing cards (eliminates dark muddy patches)
    2. Applies 3-zone vertical warmth, backlit SSS, cool shadow hue lift, sunlit rim & paintedLight
    3. Adds optional grazing edge-on sliver cleanup & soft translucent shadow rays (EEVEE + Cycles)
    """
    if not mat.use_nodes or mat.node_tree is None:
        mat.use_nodes = True
    nt = mat.node_tree
    nodes = nt.nodes
    links = nt.links

    orig_bsdf = next((n for n in nodes if n.type == "BSDF_PRINCIPLED"), None)
    base_img_data = None
    vcol_layer = None
    if "alphaCutoff" in meta and meta["alphaCutoff"] is not None:
        orig_alpha_cutoff = float(meta["alphaCutoff"])
    else:
        alpha_linked = bool(orig_bsdf is not None and orig_bsdf.inputs.get("Alpha") and orig_bsdf.inputs["Alpha"].is_linked)
        orig_alpha_cutoff = float(getattr(mat, "alpha_threshold", 0.35) or 0.35) if alpha_linked else 0.0

    if orig_bsdf is not None:
        bc_info = _trace_upstream_nodes(orig_bsdf.inputs.get("Base Color"))
        if bc_info["images"]:
            base_img_data = bc_info["images"][0].image
        if bc_info["vcols"]:
            vc = bc_info["vcols"][0]
            vcol_layer = getattr(vc, "layer_name", None) or getattr(vc, "attribute_name", None)
        if base_img_data is None and "Alpha" in orig_bsdf.inputs:
            a_info = _trace_upstream_nodes(orig_bsdf.inputs["Alpha"])
            if a_info["images"]:
                base_img_data = a_info["images"][0].image

    if vcol_layer is None:
        vcol_layer = _find_color_attr_for_material(mat, mesh_objs)

    role = meta.get("role", "foliage")
    keep_normal = bool(meta.get("keepNormal", True))
    translucency = max(0.0, min(1.5, float(meta.get("translucency", 0.45))))
    rim_light = max(0.0, min(1.5, float(meta.get("rimLight", 0.32))))
    shadow_shift = max(0.0, min(1.5, float(meta.get("shadowShift", 0.34))))
    top_warmth = max(0.0, min(1.5, float(meta.get("topWarmth", 0.36))))
    painted_light = max(0.0, min(1.0, float(meta.get("paintedLight", 0.0))))
    roughness = max(0.62, min(0.96, float(meta.get("roughness", 0.84))))
    grazing_fade = bool(meta.get("grazingFade", role == "foliage" and base_img_data is not None))
    recolor_meta = meta.get("recolor") if isinstance(meta.get("recolor"), dict) else None

    st_raw = meta.get("shadowTint")
    if isinstance(st_raw, (list, tuple)) and len(st_raw) >= 3:
        shadow_tint = (float(st_raw[0]), float(st_raw[1]), float(st_raw[2]), 1.0)
    else:
        shadow_tint = (0.72, 0.86, 0.96, 1.0)

    sun_dir = _three_dir_to_blender(lighting_cfg.get("keyDir", DEFAULT_LIGHTING["keyDir"]))
    sun_rgb = _hex_to_linear_rgb(lighting_cfg.get("keyColor", DEFAULT_LIGHTING["keyColor"]))
    hemi_rgb = _hex_to_linear_rgb(lighting_cfg.get("hemiSky", DEFAULT_LIGHTING["hemiSky"]))

    nodes.clear()

    out_node = nodes.new("ShaderNodeOutputMaterial")
    out_node.location = (1320, 0)

    geo = nodes.new("ShaderNodeNewGeometry")
    geo.location = (-1350, -320)

    lp = nodes.new("ShaderNodeLightPath")
    lp.location = (640, -520)

    tex_coord = nodes.new("ShaderNodeTexCoord")
    tex_coord.location = (-1350, 320)

    # 1. Albedo = ImageTexture x VertexColor (with perceptual recolor transfer when needed)
    img_node = None
    if base_img_data is not None:
        img_node = nodes.new("ShaderNodeTexImage")
        img_node.image = base_img_data
        img_node.extension = "EXTEND"
        img_node.location = (-1100, 420)
        links.new(tex_coord.outputs["UV"], img_node.inputs["Vector"])

    vcol_node = None
    if vcol_layer:
        vcol_node = nodes.new("ShaderNodeVertexColor")
        vcol_node.layer_name = vcol_layer
        vcol_node.location = (-1100, 140)

    if img_node is not None and vcol_node is not None:
        if recolor_meta and float(recolor_meta.get("strength", 0.0)) > 0.001:
            albedo_sock = _build_recolor_nodes(
                nodes, links, img_node.outputs["Color"], vcol_node.outputs["Color"], recolor_meta, x=-840, y=340
            )
        else:
            mul_col = _new_mix(nodes, "RGBA", "MULTIPLY", loc=(-720, 340))
            _mix_in(mul_col, "Factor").default_value = 1.0
            links.new(img_node.outputs["Color"], _mix_in(mul_col, "A"))
            links.new(vcol_node.outputs["Color"], _mix_in(mul_col, "B"))
            albedo_sock = _mix_out(mul_col)
    elif img_node is not None:
        albedo_sock = img_node.outputs["Color"]
    elif vcol_node is not None:
        albedo_sock = vcol_node.outputs["Color"]
    else:
        rgb = nodes.new("ShaderNodeRGB")
        rgb.outputs[0].default_value = (0.45, 0.65, 0.35, 1.0)
        rgb.location = (-720, 340)
        albedo_sock = rgb.outputs[0]

    # Subtle 3D object-space tonal micro-variation (attenuated as paintedLight rises)
    noise = nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 1.85
    noise.inputs["Detail"].default_value = 2.0
    noise.location = (-1100, -40)
    links.new(tex_coord.outputs["Object"], noise.inputs["Vector"])

    amp = 0.07 * (1.0 - painted_light * 0.85)
    noise_map = _new_map_range(nodes, 0.25, 0.75, 1.0 - amp, 1.0 + amp, clamp=True, loc=(-860, -40))
    links.new(noise.outputs["Fac"], noise_map.inputs["Value"])

    var_mul = _new_mix(nodes, "RGBA", "MULTIPLY", loc=(-460, 300))
    _mix_in(var_mul, "Factor").default_value = 1.0
    links.new(albedo_sock, _mix_in(var_mul, "A"))
    links.new(noise_map.outputs["Result"], _mix_in(var_mul, "B"))
    base_albedo_sock = _mix_out(var_mul)

    # 2. Unflipped Spherized Crown Normal (N_crown):
    #    Blender flips Geometry.Normal on Backfacing cards -> flipping back by -1 restores
    #    the exact outward sculpted crown normal from Vegetation Studio!
    if keep_normal:
        neg_n = _new_vec_math(nodes, "SCALE", loc=(-1080, -340))
        links.new(geo.outputs["Normal"], neg_n.inputs[0])
        neg_n.inputs["Scale"].default_value = -1.0

        unflip_n = _new_mix(nodes, "VECTOR", loc=(-860, -300))
        links.new(geo.outputs["Backfacing"], _mix_in(unflip_n, "Factor"))
        links.new(geo.outputs["Normal"], _mix_in(unflip_n, "A"))
        links.new(neg_n.outputs["Vector"], _mix_in(unflip_n, "B"))
        n_crown_sock = _mix_out(unflip_n)
    else:
        n_crown_sock = geo.outputs["Normal"]

    # 3. Three-zone vertical sunlight warmth (warm top -> cool airy underside via N_crown.z)
    sep_n = nodes.new("ShaderNodeSeparateXYZ")
    sep_n.location = (-660, -180)
    links.new(n_crown_sock, sep_n.inputs["Vector"])

    top_map = _new_map_range(nodes, -0.5, 0.7, 0.0, 1.0, interp="SMOOTHSTEP", clamp=True, loc=(-480, -180))
    links.new(sep_n.outputs["Z"], top_map.inputs["Value"])

    warm_grad = _new_mix(nodes, "RGBA", "MIX", loc=(-280, -140))
    links.new(top_map.outputs["Result"], _mix_in(warm_grad, "Factor"))
    _mix_in(warm_grad, "A").default_value = (0.94, 0.95, 1.07, 1.0)
    _mix_in(warm_grad, "B").default_value = (1.08, 1.03, 0.94, 1.0)

    warm_apply = _new_mix(nodes, "RGBA", "MULTIPLY", loc=(-80, 220))
    _mix_in(warm_apply, "Factor").default_value = min(1.0, top_warmth)
    links.new(base_albedo_sock, _mix_in(warm_apply, "A"))
    links.new(_mix_out(warm_grad), _mix_in(warm_apply, "B"))
    albedo_tinted_sock = _mix_out(warm_apply)

    # 4. Sun Direction Alignment (NdL, leafWrap, leafDark)
    sun_vec = nodes.new("ShaderNodeCombineXYZ")
    sun_vec.inputs["X"].default_value = sun_dir.x
    sun_vec.inputs["Y"].default_value = sun_dir.y
    sun_vec.inputs["Z"].default_value = sun_dir.z
    sun_vec.location = (-860, -520)

    ndl = _new_vec_math(nodes, "DOT_PRODUCT", loc=(-640, -480))
    links.new(n_crown_sock, ndl.inputs[0])
    links.new(sun_vec.outputs["Vector"], ndl.inputs[1])

    wrap_map = _new_map_range(nodes, -0.45, 1.0, 0.0, 1.0, clamp=True, loc=(-440, -440))
    links.new(ndl.outputs["Value"], wrap_map.inputs["Value"])

    dark_smooth = _new_map_range(nodes, -0.15, 0.55, 1.0, 0.0, interp="SMOOTHSTEP", clamp=True, loc=(-440, -640))
    links.new(ndl.outputs["Value"], dark_smooth.inputs["Value"])

    # 5. Matte Diffuse + Translucent Base
    #    Using ShaderNodeBsdfDiffuse avoids microfacet dot(N, V) clamping artifacts on unflipped
    #    backfacing spherized cards in both EEVEE Next and Cycles!
    bsdf = nodes.new("ShaderNodeBsdfDiffuse")
    bsdf.location = (180, 340)
    links.new(albedo_tinted_sock, bsdf.inputs["Color"])
    bsdf.inputs["Roughness"].default_value = roughness
    links.new(n_crown_sock, bsdf.inputs["Normal"])

    translucent = nodes.new("ShaderNodeBsdfTranslucent")
    translucent.location = (180, 40)
    links.new(albedo_tinted_sock, translucent.inputs["Color"])
    links.new(n_crown_sock, translucent.inputs["Normal"])

    phys_mix = nodes.new("ShaderNodeMixShader")
    phys_mix.location = (480, 240)
    phys_mix.inputs["Fac"].default_value = max(0.0, min(0.28, translucency * 0.22))
    links.new(bsdf.outputs["BSDF"], phys_mix.inputs[1])
    links.new(translucent.outputs["BSDF"], phys_mix.inputs[2])

    # 6. Stylized Backlit SSS + Cool Shadow Tint Lift + Sunlit Silhouette Rim
    #    (Additive emission layer matching leaf-material.ts:448-463 in both EEVEE & Cycles)
    neg_sun = _new_vec_math(nodes, "SCALE", loc=(-640, -760))
    links.new(sun_vec.outputs["Vector"], neg_sun.inputs[0])
    neg_sun.inputs["Scale"].default_value = -1.0

    v_dot_negsun = _new_vec_math(nodes, "DOT_PRODUCT", loc=(-440, -820))
    links.new(geo.outputs["Incoming"], v_dot_negsun.inputs[0])
    links.new(neg_sun.outputs["Vector"], v_dot_negsun.inputs[1])

    v_clamp = _new_map_range(nodes, 0.0, 1.0, 0.0, 1.0, clamp=True, loc=(-240, -820))
    links.new(v_dot_negsun.outputs["Value"], v_clamp.inputs["Value"])

    v_pow = _new_math(nodes, "POWER", clamp=True, loc=(-60, -820))
    links.new(v_clamp.outputs["Result"], v_pow.inputs[0])
    v_pow.inputs[1].default_value = 2.2

    back_wrap = _new_map_range(nodes, -1.0, 1.0, 1.0, 0.0, clamp=True, loc=(-240, -1000))
    links.new(ndl.outputs["Value"], back_wrap.inputs["Value"])

    sss_mix = _new_mix(nodes, "FLOAT", loc=(120, -860))
    _mix_in(sss_mix, "Factor").default_value = 0.55
    links.new(back_wrap.outputs["Result"], _mix_in(sss_mix, "A"))
    links.new(v_pow.outputs[0], _mix_in(sss_mix, "B"))

    sss_wt = _new_math(nodes, "MULTIPLY", loc=(280, -860))
    links.new(_mix_out(sss_mix), sss_wt.inputs[0])
    sss_wt.inputs[1].default_value = translucency * 0.22

    # Sunlit Rim
    ndv = _new_vec_math(nodes, "DOT_PRODUCT", loc=(-440, -1160))
    links.new(n_crown_sock, ndv.inputs[0])
    links.new(geo.outputs["Incoming"], ndv.inputs[1])

    ndv_abs = _new_math(nodes, "ABSOLUTE", clamp=True, loc=(-260, -1160))
    links.new(ndv.outputs["Value"], ndv_abs.inputs[0])

    one_minus_ndv = _new_math(nodes, "SUBTRACT", clamp=True, loc=(-100, -1160))
    one_minus_ndv.inputs[0].default_value = 1.0
    links.new(ndv_abs.outputs[0], one_minus_ndv.inputs[1])

    rim_pow = _new_math(nodes, "POWER", clamp=True, loc=(60, -1160))
    links.new(one_minus_ndv.outputs[0], rim_pow.inputs[0])
    rim_pow.inputs[1].default_value = 2.4

    rim_wrap = _new_map_range(nodes, 0.0, 1.0, 0.35, 1.0, clamp=True, loc=(60, -1320))
    links.new(wrap_map.outputs["Result"], rim_wrap.inputs["Value"])

    rim_prod = _new_math(nodes, "MULTIPLY", loc=(240, -1160))
    links.new(rim_pow.outputs[0], rim_prod.inputs[0])
    links.new(rim_wrap.outputs["Result"], rim_prod.inputs[1])

    rim_wt = _new_math(nodes, "MULTIPLY", loc=(400, -1160))
    links.new(rim_prod.outputs[0], rim_wt.inputs[0])
    rim_wt.inputs[1].default_value = rim_light * 0.20

    # Combine SSS + Rim weights * sunColor
    sun_add_wt = _new_math(nodes, "ADD", loc=(540, -960))
    links.new(sss_wt.outputs[0], sun_add_wt.inputs[0])
    links.new(rim_wt.outputs[0], sun_add_wt.inputs[1])

    sun_fill_col = _new_mix(nodes, "RGBA", "MULTIPLY", loc=(180, -340))
    _mix_in(sun_fill_col, "Factor").default_value = 1.0
    links.new(albedo_tinted_sock, _mix_in(sun_fill_col, "A"))
    _mix_in(sun_fill_col, "B").default_value = (sun_rgb[0], sun_rgb[1], sun_rgb[2], 1.0)

    sun_emit = nodes.new("ShaderNodeEmission")
    sun_emit.location = (440, -320)
    links.new(_mix_out(sun_fill_col), sun_emit.inputs["Color"])
    links.new(sun_add_wt.outputs[0], sun_emit.inputs["Strength"])

    # Cool Shadow Hue Lift (luminous pastel shadows, never black mud)
    sh_wt = _new_math(nodes, "MULTIPLY", loc=(120, -640))
    links.new(dark_smooth.outputs["Result"], sh_wt.inputs[0])
    sh_wt.inputs[1].default_value = shadow_shift * 0.34

    sh_tint_rgb = (
        shadow_tint[0] * (0.45 + 0.55 * hemi_rgb[0]),
        shadow_tint[1] * (0.45 + 0.55 * hemi_rgb[1]),
        shadow_tint[2] * (0.45 + 0.55 * hemi_rgb[2]),
        1.0,
    )
    sh_col = _new_mix(nodes, "RGBA", "MULTIPLY", loc=(180, -520))
    _mix_in(sh_col, "Factor").default_value = 1.0
    links.new(albedo_tinted_sock, _mix_in(sh_col, "A"))
    _mix_in(sh_col, "B").default_value = sh_tint_rgb

    sh_emit = nodes.new("ShaderNodeEmission")
    sh_emit.location = (440, -500)
    links.new(_mix_out(sh_col), sh_emit.inputs["Color"])
    links.new(sh_wt.outputs[0], sh_emit.inputs["Strength"])

    add_sss = nodes.new("ShaderNodeAddShader")
    add_sss.location = (680, 140)
    links.new(phys_mix.outputs["Shader"], add_sss.inputs[0])
    links.new(sun_emit.outputs["Emission"], add_sss.inputs[1])

    add_sh = nodes.new("ShaderNodeAddShader")
    add_sh.location = (840, 100)
    links.new(add_sss.outputs["Shader"], add_sh.inputs[0])
    links.new(sh_emit.outputs["Emission"], add_sh.inputs[1])
    surface_shader_sock = add_sh.outputs["Shader"]

    # 7. Painted Color-Mass Gouache Blend (matches uPaintedLight in leaf-material.ts:472)
    if painted_light > 0.01:
        gouache_lum = _new_map_range(nodes, 0.0, 1.0, 0.72, 1.08, clamp=True, loc=(440, -140))
        links.new(wrap_map.outputs["Result"], gouache_lum.inputs["Value"])

        gouache_emit = nodes.new("ShaderNodeEmission")
        gouache_emit.location = (680, -140)
        links.new(albedo_tinted_sock, gouache_emit.inputs["Color"])
        links.new(gouache_lum.outputs["Result"], gouache_emit.inputs["Strength"])

        paint_mix = nodes.new("ShaderNodeMixShader")
        paint_mix.location = (980, 60)
        paint_mix.inputs["Fac"].default_value = max(0.0, min(0.76, painted_light * 0.70))
        links.new(surface_shader_sock, paint_mix.inputs[1])
        links.new(gouache_emit.outputs["Emission"], paint_mix.inputs[2])
        surface_shader_sock = paint_mix.outputs["Shader"]

    # 8. Alpha Cutout + Edge-On Cross-Card Grazing Cleanup + Soft Translucent Canopy Shadow
    has_alpha = img_node is not None and orig_alpha_cutoff > 0.01
    if has_alpha:
        alpha_sock = img_node.outputs["Alpha"]
        if grazing_fade:
            # Fade razor-thin edge-on cross-card slivers (< ~12 deg to camera) while keeping full crown volume
            true_dot = _new_vec_math(nodes, "DOT_PRODUCT", loc=(180, -1480))
            links.new(geo.outputs["True Normal"], true_dot.inputs[0])
            links.new(geo.outputs["Incoming"], true_dot.inputs[1])

            true_abs = _new_math(nodes, "ABSOLUTE", clamp=True, loc=(360, -1480))
            links.new(true_dot.outputs["Value"], true_abs.inputs[0])

            edge_mask = _new_map_range(nodes, 0.06, 0.22, 0.0, 1.0, interp="SMOOTHSTEP", clamp=True, loc=(520, -1480))
            links.new(true_abs.outputs[0], edge_mask.inputs["Value"])

            # Never apply camera grazing fade on shadow rays
            edge_for_ray = _new_mix(nodes, "FLOAT", loc=(700, -1440))
            links.new(lp.outputs["Is Shadow Ray"], _mix_in(edge_for_ray, "Factor"))
            links.new(edge_mask.outputs["Result"], _mix_in(edge_for_ray, "A"))
            _mix_in(edge_for_ray, "B").default_value = 1.0

            eff_alpha = _new_math(nodes, "MULTIPLY", clamp=True, loc=(860, -1380))
            links.new(alpha_sock, eff_alpha.inputs[0])
            links.new(_mix_out(edge_for_ray), eff_alpha.inputs[1])
            alpha_sock = eff_alpha.outputs[0]

        clip_node = _new_math(nodes, "GREATER_THAN", loc=(860, -340))
        links.new(alpha_sock, clip_node.inputs[0])
        clip_node.inputs[1].default_value = max(0.05, min(0.92, orig_alpha_cutoff))

        # Soften canopy self-shadows so dense overlapping clusters stay airy & luminous
        shadow_op = _new_math(nodes, "MULTIPLY", loc=(860, -520))
        links.new(clip_node.outputs[0], shadow_op.inputs[0])
        shadow_op.inputs[1].default_value = 0.42

        ray_alpha = _new_mix(nodes, "FLOAT", loc=(1020, -400))
        links.new(lp.outputs["Is Shadow Ray"], _mix_in(ray_alpha, "Factor"))
        links.new(clip_node.outputs[0], _mix_in(ray_alpha, "A"))
        links.new(shadow_op.outputs[0], _mix_in(ray_alpha, "B"))

        transp = nodes.new("ShaderNodeBsdfTransparent")
        transp.location = (980, -180)

        alpha_mix = nodes.new("ShaderNodeMixShader")
        alpha_mix.location = (1160, 0)
        links.new(_mix_out(ray_alpha), alpha_mix.inputs["Fac"])
        links.new(transp.outputs["BSDF"], alpha_mix.inputs[1])
        links.new(surface_shader_sock, alpha_mix.inputs[2])
        links.new(alpha_mix.outputs["Shader"], out_node.inputs["Surface"])
        _set_material_alpha_mode(mat, orig_alpha_cutoff, has_alpha=True)
    else:
        links.new(surface_shader_sock, out_node.inputs["Surface"])
        _set_material_alpha_mode(mat, 0.0, has_alpha=False)


def _upgrade_bark_or_rock_material(mat, meta, role, mesh_objs):
    """Refine bark, stem, or stylized rock materials cleanly without destroying baked PBR maps:
    - Low matte painterly specular (removes plastic glare)
    - Auto-wires COLOR_0 vertex colors if mesh has them and no image texture is linked
    - Ensures OpenGL normal maps & AO stay intact
    """
    if not mat.use_nodes or mat.node_tree is None:
        return
    nt = mat.node_tree
    nodes = nt.nodes
    links = nt.links
    bsdf = next((n for n in nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None:
        return

    _set_first_socket(bsdf.inputs, ("Specular IOR Level", "Specular"), 0.14 if role == "rock" else 0.10)
    if not bsdf.inputs["Roughness"].is_linked:
        default_r = float(meta.get("roughness", 0.90 if role == "bark" else 0.86))
        bsdf.inputs["Roughness"].default_value = max(0.68, min(0.96, default_r))

    # Ensure vertex colors are wired when base color is unlinked on vertex-colored rock/stem/bark
    bc = bsdf.inputs.get("Base Color")
    if bc is not None and not bc.is_linked:
        vcol_layer = _find_color_attr_for_material(mat, mesh_objs)
        if vcol_layer:
            vc = nodes.new("ShaderNodeVertexColor")
            vc.layer_name = vcol_layer
            vc.location = (bsdf.location.x - 280, bsdf.location.y + 80)
            links.new(vc.outputs["Color"], bc)

    # Subtle ambient shadow bounce on bark so canopy undersides don't go pitch black
    if role == "bark":
        shadow_shift = float(meta.get("shadowShift", 0.25))
        if shadow_shift > 0.05 and bc is not None and bc.is_linked:
            src_sock = bc.links[0].from_socket
            _set_first_socket(bsdf.inputs, ("Emission Strength",), 0.06 * min(1.5, shadow_shift / 0.25))
            em_col = _enabled_socket(bsdf.inputs, "Emission Color") or _enabled_socket(bsdf.inputs, "Emission")
            if em_col is not None and not em_col.is_linked:
                links.new(src_sock, em_col)


def _upgrade_petal_material(mat, mesh_objs):
    """Replicate makePetalMaterial() airy self-glow for drifting sakura/flower petals."""
    if not mat.use_nodes or mat.node_tree is None:
        return
    nt = mat.node_tree
    nodes = nt.nodes
    links = nt.links
    bsdf = next((n for n in nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None:
        return
    mat.use_backface_culling = False
    _set_first_socket(bsdf.inputs, ("Specular IOR Level", "Specular"), 0.08)
    bc = bsdf.inputs.get("Base Color")
    if bc is not None and not bc.is_linked:
        vcol_layer = _find_color_attr_for_material(mat, mesh_objs)
        if vcol_layer:
            vc = nodes.new("ShaderNodeVertexColor")
            vc.layer_name = vcol_layer
            vc.location = (bsdf.location.x - 260, bsdf.location.y + 80)
            links.new(vc.outputs["Color"], bc)
    if bc is not None and bc.is_linked:
        em_col = _enabled_socket(bsdf.inputs, "Emission Color") or _enabled_socket(bsdf.inputs, "Emission")
        if em_col is not None and not em_col.is_linked:
            links.new(bc.links[0].from_socket, em_col)
    _set_first_socket(bsdf.inputs, ("Emission Strength",), 0.28)


def _apply_lookdev_materials(new_objs, lookdev_cfg):
    materials_map = lookdev_cfg.get("materials") if isinstance(lookdev_cfg.get("materials"), dict) else {}
    lighting_cfg = lookdev_cfg.get("lighting") if isinstance(lookdev_cfg.get("lighting"), dict) else DEFAULT_LIGHTING
    grazing_global = bool(lookdev_cfg.get("grazingEdgeFade", True))

    mesh_objs = [o for o in new_objs if o.type == "MESH" and o.data is not None]
    seen_mats = []
    seen_ids = set()
    for obj in mesh_objs:
        for mat in obj.data.materials:
            if mat is not None and id(mat) not in seen_ids:
                seen_ids.add(id(mat))
                seen_mats.append(mat)

    updated = 0
    for mat in seen_mats:
        meta = _match_material_meta(mat.name, materials_map)
        if meta is None:
            role = _infer_role_from_name(mat.name)
            meta = {"role": role, "keepNormal": True, "grazingFade": grazing_global and role == "foliage"}
        else:
            meta = dict(meta)
            if "grazingFade" not in meta:
                meta["grazingFade"] = grazing_global and meta.get("role") == "foliage"
            elif not grazing_global:
                meta["grazingFade"] = False

        role = meta.get("role", "other")
        if role in ("foliage", "grass"):
            _upgrade_foliage_material(mat, meta, lighting_cfg, mesh_objs)
            mat["vs_lookdev_role"] = role
            updated += 1
        elif role == "petal":
            _upgrade_petal_material(mat, mesh_objs)
            mat["vs_lookdev_role"] = "petal"
            updated += 1
        elif role in ("bark", "rock", "stem"):
            _upgrade_bark_or_rock_material(mat, meta, role, mesh_objs)
            mat["vs_lookdev_role"] = role
            updated += 1

    return updated


def _apply_lookdev_scene_and_render(scene, new_objs, lookdev_cfg):
    """Set up Vegetation Studio matching Sun Key + Soft Fill + Hemisphere World + Color Management + EEVEE Next."""
    lighting = lookdev_cfg.get("lighting") if isinstance(lookdev_cfg.get("lighting"), dict) else DEFAULT_LIGHTING
    preset_name = str(lookdev_cfg.get("lightingPreset") or "neutral")

    look_col = _get_or_create_collection("VegetationStudio_Lookdev")

    # Clean previous Lookdev rig objects (never touches user's own lights or models)
    for obj in list(bpy.data.objects):
        if obj.get("vs_lookdev_rig"):
            try:
                bpy.data.objects.remove(obj, do_unlink=True)
            except Exception:
                pass

    # Gently mute untouched factory default point "Light" so it doesn't add harsh extra hotspots
    default_light = bpy.data.objects.get("Light")
    if default_light is not None and default_light.type == "LIGHT" and not default_light.get("vs_lookdev_rig"):
        loc = default_light.location
        if (loc - Vector((4.0762, 1.0055, 5.9039))).length < 0.25:
            default_light.hide_viewport = True
            default_light.hide_render = True

    # 1. Key Sun Light (matching Three.js DirectionalLight key)
    key_dir = _three_dir_to_blender(lighting.get("keyDir", DEFAULT_LIGHTING["keyDir"]))
    key_data = bpy.data.lights.new(name="VS_Sun_Key", type="SUN")
    key_data.color = _hex_to_linear_rgb(lighting.get("keyColor", DEFAULT_LIGHTING["keyColor"]))
    key_data.energy = max(0.5, float(lighting.get("keyIntensity", 2.15)) * 1.45)
    key_data.angle = math.radians(6.0)  # Soft stylized shadow penumbra
    key_obj = bpy.data.objects.new(name="VS_Sun_Key", object_data=key_data)
    key_obj.rotation_euler = (-key_dir).to_track_quat("-Z", "Y").to_euler()
    key_obj.location = (0.0, 0.0, 10.0)
    key_obj["vs_lookdev_rig"] = True
    look_col.objects.link(key_obj)

    # 2. Fill Sun Light (shadowless soft sky fill matching Three.js fill light)
    fill_dir = _three_dir_to_blender(lighting.get("fillDir", DEFAULT_LIGHTING["fillDir"]))
    fill_data = bpy.data.lights.new(name="VS_Sun_Fill", type="SUN")
    fill_data.color = _hex_to_linear_rgb(lighting.get("fillColor", DEFAULT_LIGHTING["fillColor"]))
    fill_data.energy = max(0.1, float(lighting.get("fillIntensity", 0.68)) * 0.95)
    fill_data.angle = math.radians(18.0)
    if hasattr(fill_data, "use_shadow"):
        fill_data.use_shadow = False
    fill_obj = bpy.data.objects.new(name="VS_Sun_Fill", object_data=fill_data)
    fill_obj.rotation_euler = (-fill_dir).to_track_quat("-Z", "Y").to_euler()
    fill_obj.location = (0.0, 0.0, 8.0)
    fill_obj["vs_lookdev_rig"] = True
    look_col.objects.link(fill_obj)

    # 3. Hemisphere Sky/Ground World + Clean Camera Backdrop
    world = bpy.data.worlds.get("VS_Studio_World")
    if world is None:
        world = bpy.data.worlds.new("VS_Studio_World")
    scene.world = world
    world.use_nodes = True
    wn = world.node_tree.nodes
    wl = world.node_tree.links
    wn.clear()

    w_out = wn.new("ShaderNodeOutputWorld")
    w_out.location = (620, 0)

    w_tc = wn.new("ShaderNodeTexCoord")
    w_tc.location = (-520, 160)
    w_sep = wn.new("ShaderNodeSeparateXYZ")
    w_sep.location = (-320, 160)
    wl.new(w_tc.outputs["Generated"], w_sep.inputs["Vector"])

    w_map = _new_map_range(wn, -0.25, 0.45, 0.0, 1.0, interp="SMOOTHSTEP", clamp=True, loc=(-120, 160))
    wl.new(w_sep.outputs["Z"], w_map.inputs["Value"])

    hemi_mix = _new_mix(wn, "RGBA", "MIX", loc=(100, 160))
    wl.new(w_map.outputs["Result"], _mix_in(hemi_mix, "Factor"))
    g_rgb = _hex_to_linear_rgb(lighting.get("hemiGround", DEFAULT_LIGHTING["hemiGround"]))
    s_rgb = _hex_to_linear_rgb(lighting.get("hemiSky", DEFAULT_LIGHTING["hemiSky"]))
    _mix_in(hemi_mix, "A").default_value = (g_rgb[0], g_rgb[1], g_rgb[2], 1.0)
    _mix_in(hemi_mix, "B").default_value = (s_rgb[0], s_rgb[1], s_rgb[2], 1.0)

    bg_light = wn.new("ShaderNodeBackground")
    bg_light.location = (280, 160)
    wl.new(_mix_out(hemi_mix), bg_light.inputs["Color"])
    bg_light.inputs["Strength"].default_value = max(0.25, float(lighting.get("hemiIntensity", 1.38)) * 0.48)

    bg_cam = wn.new("ShaderNodeBackground")
    bg_cam.location = (280, -80)
    bg_rgb = _hex_to_linear_rgb(lighting.get("bg", DEFAULT_LIGHTING["bg"]))
    bg_cam.inputs["Color"].default_value = (bg_rgb[0], bg_rgb[1], bg_rgb[2], 1.0)
    bg_cam.inputs["Strength"].default_value = 1.0

    w_lp = wn.new("ShaderNodeLightPath")
    w_lp.location = (100, -200)
    w_mix = wn.new("ShaderNodeMixShader")
    w_mix.location = (460, 40)
    wl.new(w_lp.outputs["Is Camera Ray"], w_mix.inputs["Fac"])
    wl.new(bg_light.outputs["Background"], w_mix.inputs[1])
    wl.new(bg_cam.outputs["Background"], w_mix.inputs[2])
    wl.new(w_mix.outputs["Shader"], w_out.inputs["Surface"])

    # 4. Render Engine & Color Management (EEVEE Next 4.2 + Cycles alpha bounce safety + Khronos PBR Neutral)
    for engine_id in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
        try:
            scene.render.engine = engine_id
            break
        except Exception:
            pass

    if hasattr(scene, "eevee"):
        for attr, val in (
            ("use_shadows", True),
            ("taa_render_samples", 32),
            ("taa_samples", 16),
            ("shadow_ray_count", 2),
        ):
            if hasattr(scene.eevee, attr):
                try:
                    setattr(scene.eevee, attr, val)
                except Exception:
                    pass

    if hasattr(scene, "cycles"):
        try:
            scene.cycles.transparent_max_bounces = max(int(scene.cycles.transparent_max_bounces), 24)
            scene.cycles.max_bounces = max(int(scene.cycles.max_bounces), 12)
        except Exception:
            pass

    vs = scene.view_settings
    for vt in ("Khronos PBR Neutral", "Standard"):
        try:
            vs.view_transform = vt
            break
        except Exception:
            pass
    try:
        vs.look = "None"
    except Exception:
        pass
    try:
        exp_three = max(0.3, float(lighting.get("exposure", 1.06)))
        vs.exposure = round(math.log2(exp_three) - 0.12, 3)
        vs.gamma = 1.0
    except Exception:
        pass

    return preset_name


def _set_viewport_framing(objs, shading_mode=None, use_scene_lights=False):
    if bpy.app.background or not objs:
        return
    try:
        bpy.ops.object.select_all(action="DESELECT")
    except Exception:
        pass
    first_mesh = None
    for obj in objs:
        try:
            obj.select_set(True)
            if first_mesh is None and obj.type == "MESH":
                first_mesh = obj
        except Exception:
            pass
    try:
        if first_mesh is not None:
            bpy.context.view_layer.objects.active = first_mesh
        elif objs:
            bpy.context.view_layer.objects.active = objs[0]
    except Exception:
        pass

    wm = getattr(bpy.context, "window_manager", None)
    if wm is None:
        return
    for window in wm.windows:
        screen = window.screen
        if screen is None:
            continue
        for area in screen.areas:
            if area.type != "VIEW_3D":
                continue
            for space in area.spaces:
                if space.type != "VIEW_3D":
                    continue
                sh = getattr(space, "shading", None)
                if sh is None:
                    continue
                if use_scene_lights:
                    for flag in ("use_scene_lights", "use_scene_world", "use_scene_lights_render", "use_scene_world_render"):
                        if hasattr(sh, flag):
                            try:
                                setattr(sh, flag, True)
                            except Exception:
                                pass
                if shading_mode == "RENDERED":
                    try:
                        sh.type = "RENDERED"
                    except Exception:
                        pass
                elif shading_mode == "MATERIAL" and getattr(sh, "type", "") in ("SOLID", "WIREFRAME"):
                    try:
                        sh.type = "MATERIAL"
                    except Exception:
                        pass
            region = next((r for r in area.regions if r.type == "WINDOW"), None)
            if region is None:
                continue
            try:
                if hasattr(bpy.context, "temp_override"):
                    with bpy.context.temp_override(window=window, area=area, region=region):
                        bpy.ops.view3d.view_selected(use_all_regions=False)
                else:
                    bpy.ops.view3d.view_selected(
                        {"window": window, "screen": screen, "area": area, "region": region},
                        use_all_regions=False,
                    )
            except Exception:
                pass


def _execute_import(payload):
    file_path = os.path.abspath(str(payload.get("filePath") or "").strip())
    if not file_path or not os.path.isfile(file_path):
        raise FileNotFoundError(f"Asset file not found: {file_path}")

    ext = os.path.splitext(file_path)[1].lower()
    if ext not in ALLOWED_EXTS:
        raise ValueError(f"Unsupported file extension '{ext}'. Allowed: {', '.join(sorted(ALLOWED_EXTS))}")

    asset_name = str(payload.get("name") or os.path.splitext(os.path.basename(file_path))[0]).strip()
    collection_name = str(payload.get("collection") or "VegetationStudio").strip() or "VegetationStudio"
    replace_same = bool(payload.get("replaceSameName", True))
    preserve_transform = bool(payload.get("preserveTransform", True))
    frame_viewport = bool(payload.get("frameViewport", True))
    clear_default_cube = bool(payload.get("clearDefaultCube", False))
    switch_material_preview = bool(payload.get("switchMaterialPreview", False))
    render_mode = "lookdev" if str(payload.get("renderMode") or "raw").lower() == "lookdev" else "raw"
    lookdev_cfg = payload.get("lookdev") if isinstance(payload.get("lookdev"), dict) else None

    if clear_default_cube:
        _clear_default_cube_if_factory()

    saved_transform = None
    replaced = False
    if replace_same:
        removed_count, saved_transform = _remove_existing_asset(asset_name)
        replaced = removed_count > 0

    before_objs = set(bpy.data.objects)

    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=file_path)
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=file_path)

    new_objs = [o for o in bpy.data.objects if o not in before_objs]
    target_col = _get_or_create_collection(collection_name)
    _move_to_collection(new_objs, target_col)

    new_set = set(new_objs)
    roots = [o for o in new_objs if o.parent is None or o.parent not in new_set]
    if len(roots) == 1 and asset_name:
        try:
            roots[0].name = asset_name
        except Exception:
            pass
        if saved_transform is not None and preserve_transform:
            loc, rot, scl = saved_transform
            roots[0].location = loc
            roots[0].rotation_euler = rot
            roots[0].scale = scl

    lookdev_applied = False
    lookdev_materials_updated = 0
    lookdev_lighting_preset = ""

    if render_mode == "lookdev":
        eff_lookdev = lookdev_cfg if isinstance(lookdev_cfg, dict) else {}
        if eff_lookdev.get("setupMaterials", True):
            lookdev_materials_updated = _apply_lookdev_materials(new_objs, eff_lookdev)
            lookdev_applied = True
        if eff_lookdev.get("setupRenderAndLighting", True):
            lookdev_lighting_preset = _apply_lookdev_scene_and_render(bpy.context.scene, new_objs, eff_lookdev)
            lookdev_applied = True

    mesh_count = 0
    tri_count = 0
    mat_names = set()
    for obj in new_objs:
        obj["vs_source"] = "vegetation-studio"
        obj["vs_asset_name"] = asset_name
        obj["vs_file_path"] = file_path
        obj["vs_render_mode"] = render_mode
        if obj.type == "MESH" and obj.data is not None:
            mesh_count += 1
            for poly in obj.data.polygons:
                tri_count += max(1, len(poly.vertices) - 2)
            for mat in obj.data.materials:
                if mat is not None:
                    mat_names.add(mat.name)

    if frame_viewport:
        if render_mode == "lookdev" and (not lookdev_cfg or lookdev_cfg.get("setupRenderAndLighting", True)):
            _set_viewport_framing(new_objs, shading_mode="RENDERED", use_scene_lights=True)
        elif switch_material_preview:
            _set_viewport_framing(new_objs, shading_mode="MATERIAL", use_scene_lights=False)
        else:
            _set_viewport_framing(new_objs, shading_mode=None, use_scene_lights=False)

    _state["last_asset"] = asset_name
    _state["last_time"] = time.strftime("%H:%M:%S")
    _state["last_mode"] = render_mode
    _state["last_lighting"] = lookdev_lighting_preset
    _state["last_error"] = ""
    _state["import_count"] += 1

    if not bpy.app.background and getattr(bpy.context, "window_manager", None):
        for window in bpy.context.window_manager.windows:
            for area in window.screen.areas:
                if area.type == "VIEW_3D":
                    area.tag_redraw()

    return {
        "ok": True,
        "app": "blender",
        "blenderVersion": _blender_version_str(),
        "assetName": asset_name,
        "collection": target_col.name,
        "renderMode": render_mode,
        "lookdevApplied": lookdev_applied,
        "lookdevMaterialsUpdated": lookdev_materials_updated,
        "lookdevLightingPreset": lookdev_lighting_preset,
        "replaced": replaced,
        "objectCount": len(new_objs),
        "meshCount": mesh_count,
        "triangles": tri_count,
        "materials": sorted(mat_names),
        "importedObjects": [o.name for o in new_objs],
    }


def _drain_queue_once():
    processed = 0
    while True:
        try:
            job = _state["queue"].get_nowait()
        except queue.Empty:
            break
        processed += 1
        try:
            job["result"] = _execute_import(job["payload"])
        except Exception as exc:
            _state["last_error"] = str(exc)
            job["error"] = str(exc)
        finally:
            job["event"].set()
    return processed


def _timer_tick():
    if not _state["running"]:
        _state["timer_registered"] = False
        return None
    _drain_queue_once()
    return 0.12


class _BridgeRequestHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def _send_json(self, code, data):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        origin = self.headers.get("Origin")
        if origin and LOCAL_ORIGIN_RE.match(origin):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()
        self.wfile.write(body)

    def _guard_origin(self):
        origin = self.headers.get("Origin")
        if origin and not LOCAL_ORIGIN_RE.match(origin):
            self._send_json(403, {"ok": False, "error": "Forbidden non-local Origin"})
            return False
        return True

    def do_OPTIONS(self):
        if not self._guard_origin():
            return
        self.send_response(204)
        origin = self.headers.get("Origin")
        if origin and LOCAL_ORIGIN_RE.match(origin):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        if not self._guard_origin():
            return
        path_only = self.path.split("?", 1)[0]
        if path_only in ("/health", "/status", "/"):
            self._send_json(
                200,
                {
                    "ok": True,
                    "app": "blender",
                    "bridgeVersion": "1.1.0",
                    "blenderVersion": _blender_version_str(),
                    "port": _state["port"],
                    "background": bool(bpy.app.background),
                    "lastAsset": _state["last_asset"],
                    "lastTime": _state["last_time"],
                    "lastRenderMode": _state["last_mode"],
                    "importCount": _state["import_count"],
                },
            )
            return
        self._send_json(404, {"ok": False, "error": f"Unknown endpoint: {path_only}"})

    def do_POST(self):
        if not self._guard_origin():
            return
        path_only = self.path.split("?", 1)[0]
        if path_only != "/import":
            self._send_json(404, {"ok": False, "error": f"Unknown endpoint: {path_only}"})
            return

        ct = (self.headers.get("Content-Type") or "").lower()
        if not ct.startswith("application/json"):
            self._send_json(415, {"ok": False, "error": "Expected Content-Type: application/json"})
            return

        try:
            length = int(self.headers.get("Content-Length") or "0")
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_REQUEST_BYTES:
            self._send_json(413, {"ok": False, "error": "Invalid or oversized JSON body"})
            return

        raw = self.rfile.read(length)
        try:
            payload = json.loads(raw.decode("utf-8"))
        except Exception as exc:
            self._send_json(400, {"ok": False, "error": f"Invalid JSON: {exc}"})
            return

        if not isinstance(payload, dict):
            self._send_json(400, {"ok": False, "error": "Payload must be a JSON object"})
            return

        job = {"payload": payload, "event": threading.Event(), "result": None, "error": None}
        _state["queue"].put(job)
        finished = job["event"].wait(timeout=45.0)
        if not finished:
            self._send_json(504, {"ok": False, "error": "Blender main-thread import timed out"})
            return
        if job["error"]:
            self._send_json(400, {"ok": False, "error": job["error"]})
            return
        self._send_json(200, job["result"])


class _ReusableThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def start_bridge_server(port=DEFAULT_PORT):
    port = int(port)
    if _state["running"]:
        if _state["port"] == port:
            return True, f"Already running on {DEFAULT_HOST}:{port}"
        stop_bridge_server()

    try:
        srv = _ReusableThreadingHTTPServer((DEFAULT_HOST, port), _BridgeRequestHandler)
    except OSError as exc:
        _state["last_error"] = f"Port {port} unavailable: {exc}"
        return False, _state["last_error"]

    t = threading.Thread(target=srv.serve_forever, name="VegetationStudioBridgeHTTP", daemon=True)
    _state["server"] = srv
    _state["thread"] = t
    _state["port"] = srv.server_address[1]
    _state["running"] = True
    _state["last_error"] = ""
    t.start()

    if not bpy.app.background and not _state["timer_registered"]:
        bpy.app.timers.register(_timer_tick, first_interval=0.1, persistent=True)
        _state["timer_registered"] = True

    return True, f"Listening on http://{DEFAULT_HOST}:{_state['port']}"


def stop_bridge_server():
    _state["running"] = False
    srv = _state["server"]
    _state["server"] = None
    _state["thread"] = None
    if srv is not None:
        try:
            srv.shutdown()
            srv.server_close()
        except Exception:
            pass
    try:
        if bpy.app.timers.is_registered(_timer_tick):
            bpy.app.timers.unregister(_timer_tick)
    except Exception:
        pass
    _state["timer_registered"] = False


# ---------------- Blender Add-on UI (N-Panel in 3D View) ----------------

class VSBRIDGE_OT_start(bpy.types.Operator):
    bl_idname = "vs_bridge.start"
    bl_label = "Start Bridge"
    bl_description = "Start Vegetation Studio local live bridge listener"

    def execute(self, context):
        port = getattr(context.scene, "vs_bridge_port", DEFAULT_PORT)
        ok, msg = start_bridge_server(port)
        self.report({"INFO"} if ok else {"ERROR"}, msg)
        return {"FINISHED"} if ok else {"CANCELLED"}


class VSBRIDGE_OT_stop(bpy.types.Operator):
    bl_idname = "vs_bridge.stop"
    bl_label = "Stop Bridge"
    bl_description = "Stop Vegetation Studio live bridge listener"

    def execute(self, context):
        stop_bridge_server()
        self.report({"INFO"}, "Vegetation Studio Bridge stopped")
        return {"FINISHED"}


class VSBRIDGE_PT_panel(bpy.types.Panel):
    bl_label = "Vegetation Studio Bridge"
    bl_idname = "VSBRIDGE_PT_panel"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Vegetation Studio"

    def draw(self, context):
        layout = self.layout
        box = layout.box()
        if _state["running"]:
            box.label(text=f"Status: Listening (:{_state['port']})", icon="CHECKMARK")
            box.operator("vs_bridge.stop", icon="PAUSE")
        else:
            box.label(text="Status: Stopped", icon="ERROR")
            box.prop(context.scene, "vs_bridge_port", text="Port")
            box.operator("vs_bridge.start", icon="PLAY")

        if _state["last_asset"]:
            info = layout.box()
            info.label(text=f"Last: {_state['last_asset']}", icon="OUTLINER_OB_MESH")
            mode_label = "Lookdev (Shader+Light)" if _state["last_mode"] == "lookdev" else "Raw (No Additions)"
            info.label(text=f"Mode: {mode_label}")
            if _state["last_lighting"]:
                info.label(text=f"Lighting: {_state['last_lighting']}")
            info.label(text=f"Time: {_state['last_time']}  (#{_state['import_count']})")
        if _state["last_error"]:
            err = layout.box()
            err.label(text=f"Error: {_state['last_error'][:52]}", icon="CANCEL")


_CLASSES = (VSBRIDGE_OT_start, VSBRIDGE_OT_stop, VSBRIDGE_PT_panel)
_registered = False


def register():
    global _registered
    if _registered:
        return
    for cls in _CLASSES:
        bpy.utils.register_class(cls)
    bpy.types.Scene.vs_bridge_port = bpy.props.IntProperty(
        name="Bridge Port",
        default=DEFAULT_PORT,
        min=1024,
        max=65535,
    )
    _registered = True
    if not bpy.app.background:
        start_bridge_server(DEFAULT_PORT)


def unregister():
    global _registered
    stop_bridge_server()
    if not _registered:
        return
    for cls in reversed(_CLASSES):
        try:
            bpy.utils.unregister_class(cls)
        except Exception:
            pass
    if hasattr(bpy.types.Scene, "vs_bridge_port"):
        try:
            del bpy.types.Scene.vs_bridge_port
        except Exception:
            pass
    _registered = False


# ---------------- CLI Auto-Launch Bootstrap & Headless Self-Test ----------------

def _parse_cli_args():
    argv = sys.argv
    if "--" not in argv:
        return None
    rest = argv[argv.index("--") + 1 :]
    opts = {
        "port": DEFAULT_PORT,
        "import_file": "",
        "name": "",
        "collection": "VegetationStudio",
        "replace": True,
        "frame": True,
        "clear_default_cube": False,
        "render_mode": "raw",
        "lookdev_file": "",
        "self_test": False,
        "report": "",
    }
    i = 0
    while i < len(rest):
        tok = rest[i]
        if tok == "--port" and i + 1 < len(rest):
            opts["port"] = int(rest[i + 1])
            i += 2
        elif tok == "--import" and i + 1 < len(rest):
            opts["import_file"] = rest[i + 1]
            i += 2
        elif tok == "--name" and i + 1 < len(rest):
            opts["name"] = rest[i + 1]
            i += 2
        elif tok == "--collection" and i + 1 < len(rest):
            opts["collection"] = rest[i + 1]
            i += 2
        elif tok == "--render-mode" and i + 1 < len(rest):
            opts["render_mode"] = rest[i + 1].strip().lower()
            i += 2
        elif tok == "--lookdev-file" and i + 1 < len(rest):
            opts["lookdev_file"] = rest[i + 1]
            i += 2
        elif tok == "--no-replace":
            opts["replace"] = False
            i += 1
        elif tok == "--replace":
            opts["replace"] = True
            i += 1
        elif tok == "--no-frame":
            opts["frame"] = False
            i += 1
        elif tok == "--frame":
            opts["frame"] = True
            i += 1
        elif tok == "--clear-default-cube":
            opts["clear_default_cube"] = True
            i += 1
        elif tok == "--self-test":
            opts["self_test"] = True
            i += 1
        elif tok == "--report" and i + 1 < len(rest):
            opts["report"] = rest[i + 1]
            i += 2
        else:
            i += 1
    return opts


def _load_lookdev_file(lookdev_file):
    if not lookdev_file:
        return None
    abs_p = os.path.abspath(lookdev_file)
    if not os.path.isfile(abs_p):
        return None
    try:
        with open(abs_p, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def _run_headless_self_test(opts):
    """End-to-end verification in headless Blender:
    starts real loopback HTTP server, tests GET /health + POST /import (both raw & lookdev modes
    plus replaceSameName deduplication).
    """
    import urllib.request

    ok, msg = start_bridge_server(opts["port"])
    if not ok:
        raise RuntimeError(f"Failed to start bridge server: {msg}")
    actual_port = _state["port"]
    base = f"http://{DEFAULT_HOST}:{actual_port}"
    lookdev_data = _load_lookdev_file(opts["lookdev_file"])
    client_result = {"done": False, "error": None, "health": None, "first": None, "second": None}

    def _client_worker():
        try:
            with urllib.request.urlopen(f"{base}/health", timeout=5) as r:
                client_result["health"] = json.loads(r.read().decode("utf-8"))

            payload = json.dumps(
                {
                    "filePath": os.path.abspath(opts["import_file"]),
                    "name": opts["name"] or "SelfTestAsset",
                    "collection": opts["collection"],
                    "replaceSameName": True,
                    "frameViewport": False,
                    "clearDefaultCube": True,
                    "renderMode": opts["render_mode"],
                    "lookdev": lookdev_data,
                }
            ).encode("utf-8")

            for key in ("first", "second"):
                req = urllib.request.Request(
                    f"{base}/import",
                    data=payload,
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=30) as r:
                    client_result[key] = json.loads(r.read().decode("utf-8"))
        except Exception as exc:
            client_result["error"] = str(exc)
        finally:
            client_result["done"] = True

    worker = threading.Thread(target=_client_worker, daemon=True)
    worker.start()

    deadline = time.time() + 45.0
    while not client_result["done"] and time.time() < deadline:
        _drain_queue_once()
        time.sleep(0.02)

    stop_bridge_server()
    if client_result["error"]:
        raise RuntimeError(f"Self-test HTTP client error: {client_result['error']}")
    if not client_result["done"]:
        raise RuntimeError("Self-test timed out waiting for HTTP client")

    summary = {
        "ok": True,
        "health": client_result["health"],
        "firstImport": client_result["first"],
        "secondImport": client_result["second"],
        "worldName": bpy.context.scene.world.name if bpy.context.scene.world else None,
        "viewTransform": bpy.context.scene.view_settings.view_transform,
        "renderEngine": bpy.context.scene.render.engine,
        "lookdevRigCount": len([o for o in bpy.data.objects if o.get("vs_lookdev_rig")]),
        "totalSceneObjectsAfterDedupe": len(bpy.data.objects),
        "taggedObjectsAfterDedupe": len(
            [o for o in bpy.data.objects if o.get("vs_asset_name") == (opts["name"] or "SelfTestAsset")]
        ),
    }
    if opts["report"]:
        os.makedirs(os.path.dirname(os.path.abspath(opts["report"])), exist_ok=True)
        with open(opts["report"], "w", encoding="utf-8") as fh:
            json.dump(summary, fh, ensure_ascii=False, indent=2)
    print(json.dumps(summary, ensure_ascii=False))


def _bootstrap_cli():
    opts = _parse_cli_args()
    if opts is None:
        return

    if opts["self_test"]:
        _run_headless_self_test(opts)
        return

    try:
        register()
    except Exception:
        pass
    try:
        if hasattr(bpy.context.scene, "vs_bridge_port"):
            bpy.context.scene.vs_bridge_port = opts["port"]
    except Exception:
        pass
    start_bridge_server(opts["port"])

    if opts["import_file"]:
        lookdev_data = _load_lookdev_file(opts["lookdev_file"]) if opts["render_mode"] == "lookdev" else None
        payload = {
            "filePath": opts["import_file"],
            "name": opts["name"],
            "collection": opts["collection"],
            "replaceSameName": opts["replace"],
            "frameViewport": opts["frame"],
            "clearDefaultCube": opts["clear_default_cube"],
            "switchMaterialPreview": opts["render_mode"] != "lookdev",
            "renderMode": opts["render_mode"],
            "lookdev": lookdev_data,
        }

        def _deferred_initial_import():
            try:
                _execute_import(payload)
            except Exception as exc:
                _state["last_error"] = str(exc)
                print(f"[VegetationStudioBridge] Initial import failed: {exc}", file=sys.stderr)
            return None

        if bpy.app.background:
            _deferred_initial_import()
        else:
            bpy.app.timers.register(_deferred_initial_import, first_interval=0.35)


if __name__ == "__main__":
    _bootstrap_cli()
