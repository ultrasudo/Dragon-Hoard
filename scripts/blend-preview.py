"""Render one frame in a disposable Blender process. Never save the scene."""

import sys

import bpy
from mathutils import Vector


def frame_model(scene):
    # Evaluated bounds include modifiers and collection instances.
    points = []
    for instance in bpy.context.evaluated_depsgraph_get().object_instances:
        obj = instance.object
        if obj.hide_render or obj.type in {"CAMERA", "LIGHT", "EMPTY", "ARMATURE", "SPEAKER", "LIGHT_PROBE"}:
            continue
        if obj.bound_box and not all(tuple(p) == (-1, -1, -1) for p in obj.bound_box):
            points.extend(instance.matrix_world @ Vector(p) for p in obj.bound_box)
    if not points:
        raise ValueError("No geometry to frame")

    low = Vector(map(min, zip(*points)))
    high = Vector(map(max, zip(*points)))
    radius = max((high - low).length / 2, 0.001)
    direction = Vector((1, -1.6, 1)).normalized()
    camera = bpy.data.objects.new("Preview camera", bpy.data.cameras.new("Preview"))
    scene.collection.objects.link(camera)
    camera.location = (low + high) / 2 + direction * (3 * radius)
    camera.rotation_euler = (-direction).to_track_quat("-Z", "Y").to_euler()
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = 2.2 * radius
    camera.data.clip_start = radius * 0.01
    camera.data.clip_end = 6 * radius
    scene.camera = camera


def preview(source, output):
    bpy.ops.wm.open_mainfile(filepath=source, load_ui=False, use_scripts=False)
    scene = bpy.context.scene
    render = scene.render
    aspect = 1
    if scene.camera and scene.camera.type == "CAMERA":
        aspect = ((render.resolution_x * render.pixel_aspect_x) /
                  (render.resolution_y * render.pixel_aspect_y))
    else:
        frame_model(scene)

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
    scene.cycles.device = "CPU"
    scene.cycles.samples = 6
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 4
    render.film_transparent = True
    render.image_settings.file_format = "PNG"
    render.image_settings.color_mode = "RGBA"
    render.image_settings.color_depth = "8"

    if not any(obj.type == "LIGHT" and not obj.hide_render for obj in scene.objects):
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


preview(*sys.argv[-2:])
