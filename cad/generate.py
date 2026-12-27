import hashlib
import json
import math
import os
import sys

import FreeCAD
import Import
import Mesh
import MeshPart
import Part


def create_naca_blade(hub_r, outer_r, chord_mm, twist_deg, blade_angle_deg):
    sections = []
    for t in (0.0, 0.5, 1.0):
        r = float(hub_r) - 1.5 + t * (float(outer_r) - float(hub_r) + 2.0)
        local_chord = max(5.0, float(chord_mm) * (1.0 - 0.14 * t))
        max_thick = local_chord * (0.14 - 0.04 * t)
        local_twist = math.radians(22.0 + t * float(twist_deg))
        pts = []
        steps = 12
        for k in range(steps):
            theta = (k / steps) * 2.0 * math.pi
            xc = 0.5 * (1.0 - math.cos(theta))
            sign = 1.0 if math.sin(theta) >= 0.0 else -1.0
            yt = 5.0 * max_thick * (
                0.2969 * math.sqrt(xc)
                - 0.1260 * xc
                - 0.3516 * (xc ** 2)
                + 0.2843 * (xc ** 3)
                - 0.1015 * (xc ** 4)
            )
            camber = 0.04 * local_chord * math.sin(math.pi * xc)
            cx_l = (xc - 0.5) * local_chord
            cy_l = camber + sign * yt
            z_ax = cx_l * math.cos(local_twist) - cy_l * math.sin(local_twist)
            tan_off = cx_l * math.sin(local_twist) + cy_l * math.cos(local_twist)
            pts.append(FreeCAD.Vector(r, tan_off, z_ax))
        pts.append(pts[0])
        sections.append(Part.makePolygon(pts))

    blade = Part.makeLoft(sections, True, False)
    blade.rotate(FreeCAD.Vector(0, 0, 0), FreeCAD.Vector(0, 0, 1), blade_angle_deg)
    return blade


def create_beveled_oct_plate(cx, cy, cz, sx, sy, sz, chamfer=2.5):
    hx = max(2.0, sx * 0.5)
    hy = max(2.0, sy * 0.5)
    b = min(chamfer, hx * 0.25, hy * 0.25)
    pts = [
        FreeCAD.Vector(cx - hx + b, cy - hy, cz),
        FreeCAD.Vector(cx + hx - b, cy - hy, cz),
        FreeCAD.Vector(cx + hx, cy - hy + b, cz),
        FreeCAD.Vector(cx + hx, cy + hy - b, cz),
        FreeCAD.Vector(cx + hx - b, cy + hy, cz),
        FreeCAD.Vector(cx - hx + b, cy + hy, cz),
        FreeCAD.Vector(cx - hx, cy + hy - b, cz),
        FreeCAD.Vector(cx - hx, cy - hy + b, cz),
        FreeCAD.Vector(cx - hx + b, cy - hy, cz),
    ]
    wire = Part.makePolygon(pts)
    face = Part.Face(wire)
    return face.extrude(FreeCAD.Vector(0, 0, sz))


def create_gear(module_mm, teeth, bore_mm, thickness_mm):
    module_val = float(module_mm)
    teeth_count = max(8, int(teeth))
    bore_val = float(bore_mm)
    thick_val = float(thickness_mm)

    pitch_radius = (module_val * teeth_count) / 2.0
    addendum = module_val
    dedendum = 1.25 * module_val
    outer_radius = pitch_radius + addendum
    root_radius = max(bore_val * 0.65, pitch_radius - dedendum)

    pitch_step = (2.0 * math.pi) / teeth_count
    half_root_ang = pitch_step * 0.30
    half_pitch_ang = pitch_step * 0.245
    half_tip_ang = pitch_step * 0.145
    profile_pts = []

    for i in range(teeth_count):
        base_a = i * pitch_step
        angles_radii = [
            (base_a - half_root_ang, root_radius),
            (base_a - half_pitch_ang, pitch_radius),
            (base_a - half_tip_ang, outer_radius),
            (base_a + half_tip_ang, outer_radius),
            (base_a + half_pitch_ang, pitch_radius),
            (base_a + half_root_ang, root_radius),
        ]
        for ang, rad in angles_radii:
            profile_pts.append(FreeCAD.Vector(rad * math.cos(ang), rad * math.sin(ang), 0.0))

    profile_pts.append(profile_pts[0])
    gear_wire = Part.makePolygon(profile_pts)
    gear_face = Part.Face(gear_wire)
    gear_shape = gear_face.extrude(FreeCAD.Vector(0.0, 0.0, thick_val))

    bore = Part.makeCylinder(bore_val / 2.0, thick_val + 0.4)
    bore.translate(FreeCAD.Vector(0.0, 0.0, -0.2))
    gear_shape = gear_shape.cut(bore)

    hub_outer = bore_val * 0.85
    if root_radius - hub_outer > 10.0:
        bolt_circle_r = (root_radius + hub_outer) * 0.5
        hole_r = max(2.2, (root_radius - hub_outer) * 0.24)
        for h in range(6):
            ha = (h * 2.0 * math.pi) / 6.0
            hole = Part.makeCylinder(hole_r, thick_val + 0.4)
            hole.translate(FreeCAD.Vector(bolt_circle_r * math.cos(ha), bolt_circle_r * math.sin(ha), -0.2))
            gear_shape = gear_shape.cut(hole)

    return gear_shape.removeSplitter()


def create_hollow_ring(outer_r, inner_r, height_mm):
    outer = Part.makeCylinder(float(outer_r), float(height_mm))
    inner = Part.makeCylinder(float(inner_r), float(height_mm))
    return outer.cut(inner).removeSplitter()


def create_bladed_stage(hub_r, outer_r, thickness_mm, blade_count, twist_deg=30.0):
    thick = float(thickness_mm)
    hub = Part.makeCylinder(float(hub_r), thick)
    bore = Part.makeCylinder(max(4.0, float(hub_r) * 0.35), thick + 0.4)
    bore.translate(FreeCAD.Vector(0, 0, -0.2))
    stage = hub.cut(bore)
    blade_chord = max(6.0, thick * 0.84)
    count = int(blade_count)

    blades = []
    for i in range(count):
        angle = i * (360.0 / count)
        b = create_naca_blade(hub_r, outer_r, blade_chord, twist_deg, angle)
        b.translate(FreeCAD.Vector(0, 0, thick * 0.5))
        blades.append(b)

    if blades:
        stage = stage.multiFuse(blades)
    return stage.removeSplitter()


def create_bellmouth(outer_r, inner_r, length_mm):
    thick = float(length_mm)
    flare = Part.makeCone(float(outer_r) * 1.18, float(outer_r), thick)
    cavity = Part.makeCone(float(inner_r) * 1.14, float(inner_r), thick)
    spinner = Part.makeCone(2.0, float(inner_r) * 0.52, thick * 0.85)
    return flare.cut(cavity).fuse(spinner).removeSplitter()


def create_combustor(outer_r, inner_r, length_mm, injector_count):
    thick = float(length_mm)
    shell = create_hollow_ring(outer_r, inner_r, thick)
    count = int(injector_count)
    bosses = []
    for i in range(count):
        angle = i * (360.0 / count)
        boss = Part.makeCylinder(3.8, 8.0)
        boss.translate(FreeCAD.Vector(float(outer_r) - 1.5, 0, thick * 0.25))
        boss.rotate(FreeCAD.Vector(0, 0, 0), FreeCAD.Vector(0, 0, 1), angle)
        bosses.append(boss)
    return shell.multiFuse(bosses).removeSplitter() if bosses else shell.removeSplitter()


def create_diffuser(inlet_outer_r, outlet_outer_r, wall_mm, length_mm):
    thick = float(length_mm)
    outer_cone = Part.makeCone(float(inlet_outer_r), float(outlet_outer_r), thick)
    inner_cone = Part.makeCone(float(inlet_outer_r) - float(wall_mm), float(outlet_outer_r) - float(wall_mm), thick)
    tailcone = Part.makeCone(float(outlet_outer_r) * 0.45, 2.0, thick * 0.9)
    return outer_cone.cut(inner_cone).fuse(tailcone).removeSplitter()


def create_cnc_flange(outer_r=92.0, bore_r=32.0, height_mm=32.0):
    base = Part.makeCylinder(outer_r, 14.0)
    hub = Part.makeCylinder(50.0, height_mm)
    shape = base.fuse(hub)
    bore = Part.makeCylinder(bore_r, height_mm + 2.0)
    bore.translate(FreeCAD.Vector(0, 0, -1.0))
    shape = shape.cut(bore)
    for i in range(4):
        ang = i * (math.pi / 2.0) + math.pi / 4.0
        bolt_hole = Part.makeCylinder(4.8, 18.0)
        bolt_hole.translate(FreeCAD.Vector(65.0 * math.cos(ang), 65.0 * math.sin(ang), -1.0))
        shape = shape.cut(bolt_hole)
    return shape.removeSplitter()


def create_optical_handheld():
    unibody = create_beveled_oct_plate(0.0, 0.0, 0.0, 76.0, 162.0, 9.5, chamfer=6.0)
    tfln_die = create_beveled_oct_plate(0.0, -24.0, 9.5, 42.0, 48.0, 2.6, chamfer=2.5)
    battery = create_beveled_oct_plate(0.0, 38.0, 9.5, 58.0, 62.0, 3.2, chamfer=3.0)
    pump_a = Part.makeCylinder(5.2, 6.0)
    pump_a.translate(FreeCAD.Vector(-18.0, -58.0, 9.5))
    pump_b = Part.makeCylinder(5.2, 6.0)
    pump_b.translate(FreeCAD.Vector(18.0, -58.0, 9.5))
    return unibody.multiFuse([tfln_die, battery, pump_a, pump_b]).removeSplitter()


def create_preset_assembly(preset_id):
    if preset_id == "preset-gear-m2-z24":
        return create_gear(2.0, 24, 12.0, 12.0)
    if preset_id == "preset-aero-titanium":
        return create_bladed_stage(44.0, 92.0, 32.0, 32, twist_deg=34.5)
    if preset_id == "preset-cnc-flange":
        return create_cnc_flange()
    if preset_id == "preset-optical-handheld":
        return create_optical_handheld()
    if preset_id == "preset-iae-ugee1000br":
        bell = create_bellmouth(62.0, 46.0, 42.0)
        comp = create_bladed_stage(24.0, 52.0, 26.0, 16, 26.0)
        comp.translate(FreeCAD.Vector(0, 0, 40.0))
        comb = create_combustor(56.0, 42.0, 48.0, 8)
        comb.translate(FreeCAD.Vector(0, 0, 68.0))
        turb = create_bladed_stage(24.0, 50.0, 22.0, 18, 32.0)
        turb.translate(FreeCAD.Vector(0, 0, 118.0))
        return bell.multiFuse([comp, comb, turb]).removeSplitter()
    if preset_id == "preset-dh-fork":
        st_l = Part.makeCylinder(19.0, 320.0)
        st_l.translate(FreeCAD.Vector(-65.0, 0, 0))
        st_r = Part.makeCylinder(19.0, 320.0)
        st_r.translate(FreeCAD.Vector(65.0, 0, 0))
        crown = create_beveled_oct_plate(0.0, 0.0, 210.0, 172.0, 54.0, 18.0, chamfer=8.0)
        crown_u = create_beveled_oct_plate(0.0, 0.0, 300.0, 172.0, 52.0, 16.0, chamfer=8.0)
        return st_l.multiFuse([st_r, crown, crown_u]).removeSplitter()
    if preset_id == "preset-robot-6axis":
        flange = Part.makeCylinder(32.0, 18.0)
        yoke = create_beveled_oct_plate(0.0, 0.0, 18.0, 155.0, 56.0, 20.0, chamfer=6.0)
        f1 = create_beveled_oct_plate(-45.0, 0.0, 38.0, 18.0, 28.0, 90.0, chamfer=4.0)
        f2 = create_beveled_oct_plate(45.0, 0.0, 38.0, 18.0, 28.0, 90.0, chamfer=4.0)
        return flange.multiFuse([yoke, f1, f2]).removeSplitter()
    if preset_id == "preset-frostbite-rack":
        base = create_beveled_oct_plate(0.0, 0.0, 0.0, 210.0, 135.0, 12.0, chamfer=5.0)
        blades = [create_beveled_oct_plate(0.0, 0.0, 20.0 + i * 20.0, 192.0, 116.0, 12.0, chamfer=3.0) for i in range(5)]
        m1 = Part.makeCylinder(8.0, 130.0)
        m1.translate(FreeCAD.Vector(-98.0, -40.0, 10.0))
        m2 = Part.makeCylinder(8.0, 130.0)
        m2.translate(FreeCAD.Vector(98.0, -40.0, 10.0))
        return base.multiFuse(blades + [m1, m2]).removeSplitter()
    if preset_id == "preset-soc-hybrid":
        sub = create_beveled_oct_plate(0.0, 0.0, 0.0, 164.0, 152.0, 6.0, chamfer=3.0)
        inter = create_beveled_oct_plate(0.0, 0.0, 6.0, 118.0, 108.0, 4.5, chamfer=2.5)
        die1 = create_beveled_oct_plate(-24.0, 0.0, 10.5, 38.0, 44.0, 5.5, chamfer=2.0)
        die2 = create_beveled_oct_plate(24.0, 0.0, 10.5, 38.0, 44.0, 5.5, chamfer=2.0)
        return sub.multiFuse([inter, die1, die2]).removeSplitter()
    if preset_id == "preset-metal-powder":
        base = create_beveled_oct_plate(0.0, 0.0, 0.0, 150.0, 110.0, 14.0, chamfer=5.0)
        eye = Part.makeCylinder(22.0, 26.0)
        eye.translate(FreeCAD.Vector(0, 0, 74.0))
        p1 = Part.makeCylinder(10.0, 76.0)
        p1.translate(FreeCAD.Vector(-32.0, 0, 12.0))
        p2 = Part.makeCylinder(10.0, 76.0)
        p2.translate(FreeCAD.Vector(32.0, 0, 12.0))
        return base.multiFuse([eye, p1, p2]).removeSplitter()
    if preset_id == "preset-resin-sla":
        block = create_beveled_oct_plate(0.0, 0.0, 0.0, 140.0, 104.0, 18.0, chamfer=4.0)
        l1 = Part.makeSphere(22.0)
        l1.translate(FreeCAD.Vector(-32.0, 0, 8.0))
        l2 = Part.makeSphere(22.0)
        l2.translate(FreeCAD.Vector(32.0, 0, 8.0))
        return block.multiFuse([l1, l2]).removeSplitter()
    # preset-bim-dome default curved vault ring
    outer_dome = Part.makeSphere(130.0)
    inner_dome = Part.makeSphere(122.0)
    shell = outer_dome.cut(inner_dome)
    cut_bot = create_beveled_oct_plate(0.0, 0.0, -260.0, 300.0, 300.0, 260.0, chamfer=2.0)
    return shell.cut(cut_bot).removeSplitter()


def build_part_shape(part_type, p):
    if part_type == "preset":
        return create_preset_assembly(p.get("presetId", "preset-gear-m2-z24"))
    if part_type == "turbine_bellmouth":
        return create_bellmouth(p.get("outer_r", 62.0), p.get("inner_r", 46.0), p.get("thickness_mm", 48.0))
    if part_type in ("turbine_impeller", "turbine_axial", "turbine_rotor"):
        return create_bladed_stage(
            p.get("hub_r", 24.0),
            p.get("outer_r", 50.0),
            p.get("thickness_mm", 28.0),
            p.get("blades", 16),
        )
    if part_type == "turbine_combustor":
        return create_combustor(
            p.get("outer_r", 57.0),
            p.get("inner_r", 42.0),
            p.get("thickness_mm", 60.0),
            p.get("injectors", 8),
        )
    if part_type == "turbine_ngv":
        shroud = create_hollow_ring(p.get("outer_r", 48.0), p.get("inner_r", 41.0), p.get("thickness_mm", 24.0))
        vanes = create_bladed_stage(p.get("hub_r", 24.0), p.get("inner_r", 41.5), p.get("thickness_mm", 24.0), p.get("blades", 18))
        return shroud.fuse(vanes).removeSplitter()
    if part_type == "turbine_diffuser":
        return create_diffuser(
            p.get("outer_r", 50.0),
            p.get("outlet_r", 37.0),
            p.get("wall_mm", 6.0),
            p.get("thickness_mm", 52.0),
        )
    return create_gear(p["module_mm"], p["teeth"], p["bore_mm"], p["thickness_mm"])


if __name__ == "__main__":
    req = json.loads(sys.argv[1])
    part_type = req.get("type", "gear")
    params = req.get("params", {})
    out_dir = req.get("outDir", "./out")
    export_format = str(req.get("format", "step")).lower()

    shape = build_part_shape(part_type, params)

    os.makedirs(out_dir, exist_ok=True)
    step_path = os.path.join(out_dir, "part.step")
    stl_path = os.path.join(out_dir, "part.stl")
    obj_path = os.path.join(out_dir, "part.obj")
    meta_path = os.path.join(out_dir, "part.meta.json")

    Import.export([shape], step_path)
    primary_path = step_path
    if export_format in ("stl", "obj"):
        mesh_obj = MeshPart.meshFromShape(Shape=shape, LinearDeflection=0.25, AngularDeflection=0.35, Relative=False)
        if export_format == "stl":
            mesh_obj.write(stl_path)
            primary_path = stl_path
        else:
            mesh_obj.write(obj_path)
            primary_path = obj_path

    bbox = shape.BoundBox
    with open(primary_path, "rb") as f_out:
        out_sha256 = hashlib.sha256(f_out.read()).hexdigest()

    meta = {
        "volume": float(shape.Volume),
        "bbox": {"x": float(bbox.XLength), "y": float(bbox.YLength), "z": float(bbox.ZLength)},
        "sha256": out_sha256,
        "solidCount": len(shape.Solids),
        "faceCount": len(shape.Faces),
        "isValid": bool(shape.isValid()),
        "engine": "FreeCAD %s (OpenCASCADE B-Rep)" % ".".join(FreeCAD.Version()[0:3]),
    }

    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(meta, f)

    print("OK")
