#!/usr/bin/env python3
"""Deterministic FreeCAD B-Rep STEP generator for ASM-SFU1605-BK12-BF12 (GB/T 17587.3-2017).
Requires: freecadcmd (OpenCASCADE). Outputs AP214 STEP file.
"""
import json
import math
import os
import FreeCAD
import Part

SPEC_ID = "asm-sfu1605-linear-module"
STANDARD = "GB/T 17587.3-2017"
CATEGORY = "assembly"
DIMS = json.loads("{\n  \"screwD\": 16,\n  \"screwPitch\": 5,\n  \"screwLength\": 260,\n  \"nutFlangeD\": 48,\n  \"nutBodyD\": 28,\n  \"nutLength\": 42,\n  \"profileW\": 40,\n  \"profileH\": 40,\n  \"profileL\": 240,\n  \"blockW\": 60,\n  \"blockH\": 43,\n  \"blockT\": 25\n}")

def build_solid():
    if CATEGORY == "fastener":
        shank = Part.makeCylinder(DIMS["d"] / 2.0, DIMS["l"])
        head = Part.makeCylinder(DIMS["dk"] / 2.0, DIMS["k"], FreeCAD.Vector(0, 0, DIMS["l"]))
        return shank.fuse(head)
    if CATEGORY == "bearing":
        outer = Part.makeCylinder(DIMS["D"] / 2.0, DIMS["B"])
        bore = Part.makeCylinder(DIMS["d"] / 2.0, DIMS["B"])
        return outer.cut(bore)
    if CATEGORY == "key":
        b, h, l = DIMS["b"], DIMS["h"], DIMS["l"]
        straight = max(2.0, l - b)
        box = Part.makeBox(straight, b, h, FreeCAD.Vector(-straight / 2.0, -b / 2.0, 0))
        c1 = Part.makeCylinder(b / 2.0, h, FreeCAD.Vector(-straight / 2.0, 0, 0))
        c2 = Part.makeCylinder(b / 2.0, h, FreeCAD.Vector(straight / 2.0, 0, 0))
        return box.fuse(c1).fuse(c2)
    if CATEGORY == "seal":
        minor_r = DIMS["cs"] / 2.0
        major_r = DIMS["id"] / 2.0 + minor_r
        return Part.makeTorus(major_r, minor_r)
    if CATEGORY == "flange":
        body = Part.makeCylinder(DIMS["D"] / 2.0, DIMS["b"])
        rf = Part.makeCylinder(DIMS["rfD"] / 2.0, DIMS["rfH"], FreeCAD.Vector(0, 0, DIMS["b"]))
        shape = body.fuse(rf).cut(Part.makeCylinder(DIMS["d1"] / 2.0, DIMS["b"] + DIMS["rfH"]))
        for i in range(int(DIMS["boltCount"])):
            ang = (2.0 * math.pi * i) / int(DIMS["boltCount"])
            bx = math.cos(ang) * (DIMS["K"] / 2.0)
            by = math.sin(ang) * (DIMS["K"] / 2.0)
            shape = shape.cut(Part.makeCylinder(DIMS["boltD"] / 2.0, DIMS["b"], FreeCAD.Vector(bx, by, 0)))
        return shape
    if CATEGORY == "profile":
        w, h, l = DIMS["width"], DIMS["height"], DIMS["length"]
        outer = Part.makeBox(w, h, l, FreeCAD.Vector(-w / 2.0, -h / 2.0, 0))
        return outer.cut(Part.makeCylinder(DIMS["boreD"] / 2.0, l))
    if CATEGORY == "assembly":
        parts = []
        if SPEC_ID.startswith("asm-sfu"):
            screw_r = DIMS["screwD"] / 2.0
            screw_l = DIMS["screwLength"]
            nut_flange_r = DIMS["nutFlangeD"] / 2.0
            nut_body_r = DIMS["nutBodyD"] / 2.0
            nut_l = DIMS["nutLength"]
            prof_w, prof_h, prof_l = DIMS["profileW"], DIMS["profileH"], DIMS["profileL"]
            block_w, block_h, block_t = DIMS["blockW"], DIMS["blockH"], DIMS["blockT"]
            shaft_z = prof_h + block_h * 0.55 + block_h * 0.65
            parts.append(Part.makeBox(prof_l, prof_w, prof_h, FreeCAD.Vector(-prof_l / 2.0, -prof_w / 2.0, 0)))
            parts.append(Part.makeBox(block_t, block_w, block_h - 0.1, FreeCAD.Vector(-prof_l / 2.0 + 2.0, -block_w / 2.0, prof_h + 0.1)))
            bf_t = block_t * 0.8
            parts.append(Part.makeBox(bf_t, block_w, block_h - 0.1, FreeCAD.Vector(prof_l / 2.0 - 2.0 - bf_t, -block_w / 2.0, prof_h + 0.1)))
            flange_start = -nut_l / 2.0 - 10.1
            flange_end = -nut_l / 2.0 - 0.1
            x_dir = FreeCAD.Vector(1, 0, 0)
            parts.append(Part.makeCylinder(screw_r, (flange_start - 0.1) - (-screw_l / 2.0), FreeCAD.Vector(-screw_l / 2.0, 0, shaft_z), x_dir))
            parts.append(Part.makeCylinder(nut_flange_r, flange_end - flange_start, FreeCAD.Vector(flange_start, 0, shaft_z), x_dir))
            parts.append(Part.makeCylinder(nut_body_r, nut_l, FreeCAD.Vector(-nut_l / 2.0, 0, shaft_z), x_dir))
            parts.append(Part.makeCylinder(screw_r, screw_l / 2.0 - (nut_l / 2.0 + 0.1), FreeCAD.Vector(nut_l / 2.0 + 0.1, 0, shaft_z), x_dir))
            for bx, by in [
                (-prof_l / 2.0 + 2.0 + block_t / 2.0, -block_w * 0.35),
                (-prof_l / 2.0 + 2.0 + block_t / 2.0, block_w * 0.35),
                (prof_l / 2.0 - 2.0 - block_t * 0.4, -block_w * 0.35),
                (prof_l / 2.0 - 2.0 - block_t * 0.4, block_w * 0.35),
            ]:
                parts.append(Part.makeCylinder(4.2, 5.0, FreeCAD.Vector(bx, by, prof_h + block_h + 0.1)))
        else:
            pl, pw, ph = DIMS["plateL"], DIMS["plateW"], DIMS["plateH"]
            port_r, port_h = DIMS["portD"] / 2.0, DIMS["portH"]
            o_minor = DIMS["oRingCs"] / 2.0
            o_major = DIMS["oRingId"] / 2.0 + o_minor
            parts.append(Part.makeBox(pl, pw, ph, FreeCAD.Vector(-pl / 2.0, -pw / 2.0, 0)))
            for px in (-pl * 0.32, pl * 0.32):
                port = Part.makeCylinder(port_r, port_h, FreeCAD.Vector(px, 0, ph + 0.1))
                port = port.cut(Part.makeCylinder(port_r * 0.62, port_h, FreeCAD.Vector(px, 0, ph + 0.1)))
                parts.append(port)
                parts.append(Part.makeTorus(o_major, o_minor, FreeCAD.Vector(px, 0, ph + o_minor + 0.1)))
            for bx in (-pl * 0.42, 0.0, pl * 0.42):
                for by in (-pw * 0.4, pw * 0.4):
                    parts.append(Part.makeCylinder(4.25, 5.0, FreeCAD.Vector(bx, by, ph + 0.1)))
        return Part.makeCompound(parts)
    raise ValueError(f"Unsupported CATEGORY: {CATEGORY}")

if __name__ == "__main__":
    out_dir = os.path.join(os.path.dirname(__file__), "..", "step")
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, f"{SPEC_ID}.step")
    solid = build_solid()
    if not solid.isValid():
        raise RuntimeError(f"Invalid B-Rep shape for {SPEC_ID}")
    solid.exportStep(out_path)
    print(f"EXPORTED {out_path} vol_mm3={solid.Volume:.3f} standard={STANDARD} solids={len(solid.Solids)}")
