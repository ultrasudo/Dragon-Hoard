"""Render one frame in a disposable Blender process. Never save the scene."""

import json
import os
import re
import sys
import unicodedata

import bpy
from mathutils import Vector


def path_key(path):
    # Scenes commonly move from Windows to a case-sensitive NAS.
    return unicodedata.normalize("NFC", path.replace("\\", "/")).casefold()


def texture_keys(path):
    name = path.rsplit("/", 1)[-1]
    stem = os.path.splitext(name)[0]
    parts = re.split(r"[-_. ]+", stem)
    base = tuple(p for p in parts if p and not re.fullmatch(
        r"(?:[1248]|16)k|128|256|512|1024|2048|4096|8192|16384", p
    ))
    return name, stem, base


def texture_index(files):
    index = {}
    for path, file in files.items():
        path = path_key(path)
        for rank, key in enumerate(texture_keys(path)):
            if key:
                index.setdefault((rank, key), []).append((path, file))
    return index


def attachment(path, index):
    # Exact names win, then the same map in another format or resolution.
    # If names repeat, require a unique best match among the parent folders.
    key = path_key(path)
    for rank, token in enumerate(texture_keys(key)):
        candidates = index.get((rank, token))
        if not candidates:
            continue
        if len(candidates) == 1:
            return candidates[0][1]
        parents = key.split("/")[-2::-1]
        best, match = 0, None
        for candidate, file in candidates:
            score = 0
            for a, b in zip(parents, candidate.split("/")[-2::-1]):
                if a != b:
                    break
                score += 1
            if score > best:
                best, match = score, file
            elif score == best:
                match = None
        return match


def resolve_texture(image, textures):
    if image.packed_files or image.source in {"GENERATED", "VIEWER"}:
        return True
    if image.source == "TILED":
        # Blender expands UDIM tokens. The literal path isn't a filename.
        return image.size[0] > 0
    selected = attachment(image.filepath, textures["selected"])
    original = bpy.path.abspath(image.filepath, library=image.library)
    if not selected and not os.path.isfile(original):
        selected = attachment(image.filepath, textures["other"])
    if selected:
        image.filepath = selected
        image.reload()
    elif not os.path.isfile(original):
        # Try common loose-file layouts without walking the network drive.
        name = image.filepath.replace("\\", "/").rsplit("/", 1)[-1]
        if not name or name.startswith(".") or ":" in name:
            return False
        root = os.path.dirname(bpy.data.filepath)
        for folder in ("", "textures", "Textures", "Maps", "maps", "Materials"):
            directory = os.path.join(root, folder)
            file = os.path.join(directory, name)
            if os.path.islink(directory) or os.path.islink(file):
                continue
            if os.path.isfile(file):
                image.filepath = file
                image.reload()
                break
        else:
            return False
    # A present but undecodable image also produces Cycles' magenta error color.
    return image.source != "FILE" or image.size[0] > 0


def reconnect_textures(scene, textures):
    resolved = {}
    visited = set()
    environment = False

    def visit(tree, world=False):
        nonlocal environment
        if not tree or tree in visited:
            return
        visited.add(tree)
        for node in tree.nodes:
            if node.type == "GROUP":
                visit(node.node_tree, world)
            if node.type not in {"TEX_IMAGE", "TEX_ENVIRONMENT"} or not node.image:
                continue
            if not any(output.is_linked for output in node.outputs):
                continue
            image = node.image
            if image not in resolved:
                try:
                    resolved[image] = resolve_texture(image, textures)
                except (OSError, RuntimeError):
                    resolved[image] = False
            if world and resolved[image]:
                environment = True
            if not resolved[image]:
                # Leave working maps intact. Disconnected inputs use their
                # shader defaults in this temporary Blender process only.
                for output in node.outputs:
                    for link in list(output.links):
                        tree.links.remove(link)

    if scene.world:
        visit(scene.world.node_tree, world=True)
    for block in (*bpy.data.materials, *bpy.data.lights):
        visit(block.node_tree)
    missing = [
        image.filepath.replace("\\", "/").rsplit("/", 1)[-1] or image.name
        for image, found in resolved.items() if not found
    ]
    return missing, environment


def frame_model(scene):
    # Measure the evaluated bounds in camera space, including instances.
    direction = Vector((1, -1.6, 1)).normalized()
    rotation = (-direction).to_track_quat("-Z", "Y")
    view = rotation.inverted().to_matrix().to_4x4()
    points = []
    for instance in bpy.context.evaluated_depsgraph_get().object_instances:
        obj = instance.object
        if obj.hide_render or obj.type in {"CAMERA", "LIGHT", "EMPTY", "ARMATURE", "SPEAKER", "LIGHT_PROBE"}:
            continue
        if obj.bound_box and not all(tuple(p) == (-1, -1, -1) for p in obj.bound_box):
            transform = view @ instance.matrix_world
            points.extend(transform @ Vector(p) for p in obj.bound_box)
    if not points:
        raise ValueError("No geometry to frame")

    low = Vector(map(min, zip(*points)))
    high = Vector(map(max, zip(*points)))
    span = high - low
    radius = max(span.length / 2, 0.001)
    longest = max(span.x, span.y, 0.001)
    camera = bpy.data.objects.new("Preview camera", bpy.data.cameras.new("Preview"))
    scene.collection.objects.link(camera)
    camera.location = rotation @ ((low + high) / 2) + direction * (3 * radius)
    camera.rotation_euler = rotation.to_euler()
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = 1.1 * longest
    camera.data.clip_start = radius * 0.01
    camera.data.clip_end = 6 * radius
    scene.camera = camera

    # Keep compact objects square. For very thin models, widen the short
    # side of the frame without cropping the long side.
    if min(span.x, span.y) >= 0.9 * longest:
        return 1.0
    return max(0.5, min(2.0, span.x / max(span.y, 0.001)))


def configure_sampling(scene):
    cycles = scene.cycles
    cycles.device = "CPU"
    cycles.use_adaptive_sampling = True
    cycles.adaptive_min_samples = 8
    cycles.adaptive_threshold = 0.02
    # Leave room for loading, scene setup and denoising under the host timeout.
    cycles.time_limit = 55
    cycles.max_bounces = 4
    try:
        cycles.denoiser = "OPENIMAGEDENOISE"
    except (TypeError, ValueError):
        # Some distribution builds omit OpenImageDenoise entirely.
        cycles.use_denoising = False
        cycles.samples = 64
    else:
        cycles.use_denoising = True
        cycles.denoising_input_passes = "RGB_ALBEDO_NORMAL"
        if hasattr(cycles, "denoising_use_gpu"):
            cycles.denoising_use_gpu = False
        cycles.samples = 32
    for layer in scene.view_layers:
        layer.samples = 0
        layer.cycles.use_denoising = cycles.use_denoising


def preview(source, output, manifest, report):
    with open(manifest, encoding="utf8") as stream:
        textures = {key: texture_index(files) for key, files in json.load(stream).items()}
    bpy.ops.wm.open_mainfile(filepath=source, load_ui=False, use_scripts=False)
    scene = bpy.context.scene
    missing, environment = reconnect_textures(scene, textures)
    render = scene.render
    if scene.camera and scene.camera.type == "CAMERA":
        aspect = ((render.resolution_x * render.pixel_aspect_x) /
                  (render.resolution_y * render.pixel_aspect_y))
    else:
        aspect = frame_model(scene)

    # Ignore output paths, compositor file nodes and video tracks in the file.
    render.use_compositing = False
    render.use_sequencer = False
    render.use_multiview = False
    render.use_freestyle = False
    render.use_stamp = False
    render.use_border = False
    render.use_simplify = True
    render.simplify_subdivision_render = 2
    render.resolution_percentage = 100
    render.pixel_aspect_x = render.pixel_aspect_y = 1
    render.resolution_x = max(4, round(960 * min(1, aspect)))
    render.resolution_y = max(4, round(960 * min(1, 1 / aspect)))
    render.engine = "CYCLES"
    configure_sampling(scene)
    render.film_transparent = True
    render.image_settings.file_format = "PNG"
    render.image_settings.color_mode = "RGBA"
    render.image_settings.color_depth = "8"

    if not environment and not any(obj.type == "LIGHT" and not obj.hide_render for obj in scene.objects):
        world = bpy.data.worlds.new("Preview fill")
        world.color = (0.45, 0.45, 0.45)
        scene.world = world
        light = bpy.data.lights.new("Preview key", "SUN")
        light.energy = 2.5
        sun = bpy.data.objects.new("Preview key", light)
        scene.collection.objects.link(sun)
        sun.rotation_euler = (0.65, -0.5, -0.3)

    bpy.ops.render.render(write_still=False)
    bpy.data.images["Render Result"].save_render(output, scene=scene)
    with open(report, "w", encoding="utf8") as stream:
        json.dump({"missing": len(missing), "names": [name[:96] for name in missing[:4]]}, stream)


if __name__ == "__main__":
    preview(*sys.argv[-4:])
