"""Millhaven: the larger working shore, as a kit of pieces (approved Field Notes plate "Millhaven
yard", apps/wheelhouse/p/millhaven-yard.webp): deck tiles on pilings, the arched boatyard shed
with a hull on the slip, a wooden derrick crane with its net basket, the red mill wheel and its
bearing frames, brick stacks, timber houses, a public berth pontoon and quay props.

Every piece is its own node in one GLB, built around its own origin; the game places them from
apps/web/src/app/world/stage/models/millhaven-layout.json and merges them into one mesh per
material at load (the wheel stays separate so it can turn).

Run: blender -b -P millhaven.py -- out.glb   (or through `pnpm assets build millhaven`)
Plan: each piece faces the bay along Blender -Y (game +z). Deck tiles have their origin at the
water line; buildings and props at their floor. 1 unit is about 3.5 m.
Look rules: docs/design/model-style.md. WL_RENDER=out.png renders the layout instead of exporting.
"""

import json
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "blender"))
import waterline_kit as K  # noqa: E402

out = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else "millhaven.glb"
K.reset()
PAL = K.PAL
FRONT = math.pi  # house() with facing=FRONT has its door toward the bay (-Y)
DECK = 0.42  # plank centre; the walking surface is at 0.45
built = {}


def finish(p, **kw):
    built[p.name] = p.build(**kw)


# --- Deck tiles -------------------------------------------------------------------------------
def tile(name, seed, edge=False, planks=True):
    p = K.Piece(name, seed=seed)
    if planks:
        p.deck(-1.0, 1.0, -0.6, 0.6, DECK, plank=0.2)
    else:
        # under buildings: one rough slab, nobody sees the boards
        p.box(PAL["timber_grey"], (0, 0, DECK), (2.0, 1.2, 0.07), jit=0.05)
    for x in (-0.9, 0.0, 0.9):
        for y in (-0.5, 0.5):
            p.piling(x, y, DECK - 0.03, thick=0.11 if y < 0 else 0.1)
    for y in (-0.6, 0.6):
        p.box(PAL["timber_dark"], (0, y, DECK - 0.08), (2.04, 0.08, 0.1), jit=0.04)
    if edge:
        # the quay edge: trim board, bollards, a tyre fender and one braced bay
        p.box(PAL["trim"], (0, -0.62, DECK + 0.01), (2.04, 0.04, 0.08), jit=0.05)
        for x in (-0.55, 0.6):
            p.cyl(PAL["iron"], (x, -0.45, DECK + 0.1), 0.06, 0.07, 0.16, seg=6, jit=0.02)
            p.cyl(PAL["iron"], (x, -0.45, DECK + 0.2), 0.08, 0.08, 0.04, seg=6, jit=0.02)
        p.ring(PAL["tar"], (0.05, -0.66, DECK - 0.17), 0.1, 0.035, seg=10, tseg=4, rot=(math.pi / 2, 0, 0))
        L = math.hypot(0.9, DECK + 0.1)
        ang = math.atan2(DECK + 0.1, 0.9)
        for s in (1, -1):
            p.box(PAL["timber_dark"], (-0.45, -0.52, (DECK - 0.1) / 2), (L, 0.04, 0.045), rot=(0, s * ang, 0), jit=0.05)
    finish(p)


tile("pier", 21)
tile("pier_edge", 22, edge=True)
tile("footing", 23, planks=False)

# --- Public berth pontoon, with its gangway up to the quay behind -------------------------------
p = K.Piece("pontoon", seed=31)
PZ = 0.12
p.deck(-0.9, 0.9, -0.25, 0.25, PZ, plank=0.18)
for x in (-0.6, 0.0, 0.6):
    p.box(PAL["tar"], (x, 0, PZ - 0.12), (0.36, 0.44, 0.14), jit=0.04)  # floats
for x in (-0.75, 0.75):
    p.ring(PAL["tar"], (x, -0.29, PZ - 0.05), 0.08, 0.03, seg=10, tseg=4, rot=(math.pi / 2, 0, 0))
    p.cyl(PAL["iron"], (x * 0.8, -0.16, PZ + 0.07), 0.05, 0.06, 0.12, seg=6, jit=0.02)
# gangway: from the pontoon's back edge up to the quay edge (deck top 0.45, 0.7 behind)
g0, g1 = (0.45, 0.25, PZ + 0.03), (0.45, 0.72, 0.45)
L = math.dist(g0, g1)
ang = math.atan2(g1[2] - g0[2], g1[1] - g0[1])
mid = tuple((a + b) / 2 for a, b in zip(g0, g1))
p.box(PAL["timber_grey"], mid, (0.32, L, 0.04), rot=(ang, 0, 0), jit=0.06)
for k in range(5):
    t = (k + 0.5) / 5
    p.box(PAL["trim"], (0.45, g0[1] + t * (g1[1] - g0[1]), g0[2] + t * (g1[2] - g0[2]) + 0.025), (0.3, 0.03, 0.02), rot=(ang, 0, 0), jit=0.05)
for sx in (-1, 1):
    p.box(PAL["timber"], (0.45 + sx * 0.16, mid[1], mid[2] + 0.2), (0.03, L, 0.03), rot=(ang, 0, 0), jit=0.05)
    for t in (0.1, 0.9):
        p.box(PAL["timber"], (0.45 + sx * 0.16, g0[1] + t * (g1[1] - g0[1]), g0[2] + t * (g1[2] - g0[2]) + 0.1), (0.03, 0.03, 0.2), jit=0.05)
# the striped public berth flag
p.box(PAL["timber_dark"], (-0.8, 0.1, PZ + 0.5), (0.05, 0.05, 0.95), lean=0.02, jit=0.04)
for k in range(4):
    p.box(PAL["red_cloth"] if k % 2 == 0 else PAL["cream_cloth"], (-0.62, 0.1, PZ + 0.86 - k * 0.07), (0.32, 0.015, 0.07), rot=(0, 0.04 * k, 0), jit=0.04)
p.lantern((-0.8, 0.1, PZ + 1.02), 0.06)
p.box(PAL["rope"], (0.1, -0.05, PZ + 0.05), (0.22, 0.22, 0.04), rot=(0, 0, 0.6), jit=0.08)
finish(p)

# --- Boatyard shed: arched copper roof, glazed fan, a hull on the slip --------------------------
p = K.Piece("boatshed", seed=41)
W, D, WALL, R = 2.2, 2.0, 0.85, 1.1
p.box(PAL["timber_grey"], (0, 0, 0.02), (W + 0.1, D + 0.1, 0.05), jit=0.04)
for sx in (-1, 1):
    p.box(PAL["timber"], (sx * W / 2, 0, WALL / 2), (0.09, D, WALL), lean=0.01, jit=0.05)
    for k in range(7):
        p.box(PAL["timber_dark"], (sx * (W / 2 + 0.05), -D / 2 + (k + 0.5) * D / 7, WALL / 2), (0.02, 0.03, WALL * 0.95), jit=0.08)
    for y in (-D / 2, D / 2):
        p.box(PAL["trim"], (sx * W / 2, y, WALL / 2 + 0.03), (0.13, 0.13, WALL + 0.06), jit=0.04)
    # side windows high up, lit from the work inside
    for y in (-0.5, 0.4):
        p.window(sx * (W / 2 + 0.05), y, WALL * 0.62, 0.2, 0.18, sx * math.pi / 2)
p.box(PAL["timber"], (0, D / 2, WALL / 2), (W, 0.09, WALL), jit=0.05)
p.half_disc(PAL["timber"], (0, D / 2, WALL), R - 0.02, 0.09, seg=8)
p.arch_roof("copper", (0, 0, WALL), R, D, seg=7)
# the front: open doors below, a glazed fan in the arch with dark glazing bars
p.half_disc(PAL["glow"], (0, -D / 2 + 0.06, WALL + 0.02), R - 0.14, 0.03, seg=8, mat="glow")
p.box(PAL["timber_dark"], (0, -D / 2 + 0.03, WALL + 0.02), (W - 0.1, 0.06, 0.1), jit=0.04)
for k in range(5):
    a = math.pi * (k + 1) / 6
    L = R - 0.14
    p.box(PAL["timber_dark"], (math.cos(a) * L / 2, -D / 2 + 0.03, WALL + math.sin(a) * L / 2), (L, 0.04, 0.035), rot=(0, -a, 0), jit=0.03)
p.box(PAL["timber_dark"], (0, -D / 2 + 0.03, WALL + 0.55), (1.5, 0.04, 0.03), jit=0.03)
for sx in (-1, 1):
    # door leaves folded back against the walls
    p.box(PAL["timber"], (sx * (W / 2 - 0.05), -D / 2 - 0.3, WALL * 0.45), (0.05, 0.55, WALL * 0.9), rot=(0, 0, sx * 0.25), jit=0.06)
    p.lantern((sx * (W / 2 - 0.12), -D / 2 - 0.05, WALL * 0.75), 0.07)
# the lit back of the shed, a workbench and a lamp
p.box(PAL["glow"], (0, D / 2 - 0.06, 0.55), (0.9, 0.02, 0.35), mat="glow", jit=0)
p.box(PAL["timber_dark"], (0.6, D / 2 - 0.25, 0.25), (0.6, 0.3, 0.06), jit=0.05)
p.lantern((-0.5, 0.3, 1.45), 0.09, hang=True)
# slip rails and the hull in frame, bow out toward the doors
for sx in (-1, 1):
    p.box(PAL["timber_dark"], (sx * 0.28, -0.2, 0.07), (0.08, 2.2, 0.08), jit=0.04)
p.box(PAL["timber_dark"], (0, -0.25, 0.2), (0.09, 1.9, 0.12), jit=0.03)  # keel on blocks
for i in range(8):
    y = 0.6 - i * 0.24
    t = i / 7
    half = 0.38 * (1 - 0.75 * t ** 2)
    top = 0.78 + 0.12 * t
    for sx in (-1, 1):
        L = math.hypot(half, top - 0.25)
        a = math.atan2(top - 0.25, half)
        p.box(PAL["trim"], (sx * half / 2, y, (top + 0.25) / 2), (L, 0.05, 0.05), rot=(0, -sx * a, 0), jit=0.05)
# planking on the stern half only: still being built
for sx in (-1, 1):
    for k, z in enumerate((0.38, 0.52)):
        p.box(PAL["timber"], (sx * (0.15 + k * 0.08), 0.25, z), (0.04, 0.8, 0.12), rot=(0, -sx * 0.7, 0), jit=0.06)
p.box(PAL["timber"], (0, 0.62, 0.62), (0.7, 0.05, 0.5), jit=0.05)  # transom
for x in (-0.7, 0.7):
    p.box(PAL["timber"], (x, -0.4, 0.4), (0.06, 0.06, 0.8), lean=0.05, jit=0.06)  # props
p.box(PAL["timber"], (-0.75, 0.6, 0.4), (0.06, 0.06, 0.8), lean=0.03)
finish(p)

# --- Derrick crane with a net basket ------------------------------------------------------------
p = K.Piece("crane", seed=51)
for sx in (-1, 1):
    for sy in (-1, 1):
        p.box(PAL["timber"], (sx * 0.3, sy * 0.3, 0.28), (0.1, 0.1, 0.56), lean=0.02, jit=0.05)
    L = math.hypot(0.6, 0.5)
    for s in (1, -1):
        p.box(PAL["timber_dark"], (sx * 0.3, 0, 0.28), (0.04, L, 0.04), rot=(s * math.atan2(0.5, 0.6), 0, 0), jit=0.05)
        p.box(PAL["timber_dark"], (0, sx * 0.3, 0.28), (L, 0.04, 0.04), rot=(0, s * math.atan2(0.5, 0.6), 0), jit=0.05)
p.box(PAL["timber_grey"], (0, 0, 0.58), (0.78, 0.78, 0.06), jit=0.05)
p.box(PAL["trim"], (0, 0, 0.62), (0.8, 0.8, 0.02), jit=0.04)
p.box(PAL["timber"], (0, 0.05, 1.28), (0.15, 0.15, 1.36), lean=0.01, jit=0.04)  # mast
p.box(PAL["iron"], (0, 0.05, 1.98), (0.2, 0.2, 0.06), jit=0.02)
# winch house at the back, counterweight under it
p.box(PAL["timber_dark"], (0, 0.26, 0.82), (0.4, 0.26, 0.36), jit=0.05)
p.box(PAL["copper"], (0, 0.28, 1.03), (0.46, 0.34, 0.05), rot=(0.15, 0, 0), jit=0.05)
p.cyl(PAL["iron"], (0.0, 0.1, 0.74), 0.07, 0.07, 0.36, seg=8, rot=(0, math.pi / 2, 0), jit=0.02)
p.cyl(PAL["rope"], (0.0, 0.1, 0.74), 0.08, 0.08, 0.2, seg=8, rot=(0, math.pi / 2, 0), jit=0.05)
p.box(PAL["stone_dark"], (0, 0.42, 0.72), (0.34, 0.12, 0.16), jit=0.04)
# the jib: heel on the mast, tip out over the water
heel, tip = (0.0, -0.05, 0.9), (0.0, -1.5, 2.45)
L = math.dist(heel, tip)
a = math.atan2(tip[2] - heel[2], -(tip[1] - heel[1]))
mid = tuple((u + v) / 2 for u, v in zip(heel, tip))
for sx in (-1, 1):
    p.box(PAL["timber"], (sx * 0.06, mid[1], mid[2]), (0.06, L, 0.09), rot=(-a, 0, 0), jit=0.04)
for k in range(5):
    t = (k + 0.5) / 5
    p.box(PAL["timber_dark"], (0, heel[1] + t * (tip[1] - heel[1]), heel[2] + t * (tip[2] - heel[2])), (0.15, 0.03, 0.03), jit=0.04)
p.box(PAL["iron"], (0, tip[1], tip[2]), (0.16, 0.1, 0.08), jit=0.02)
# the stay from the mast head to the jib tip, and the hoist rope down to the basket
top = (0.0, 0.05, 2.0)
L = math.dist(top, tip)
a2 = math.atan2(tip[2] - top[2], -(tip[1] - top[1]))
p.box(PAL["iron"], ((top[0] + tip[0]) / 2, (top[1] + tip[1]) / 2, (top[2] + tip[2]) / 2), (0.02, L, 0.02), rot=(-a2, 0, 0), jit=0)
p.box(PAL["rope"], (0, tip[1], 2.12), (0.02, 0.02, 0.66), jit=0)
p.ring(PAL["iron"], (0, tip[1], 1.78), 0.03, 0.01, seg=6, tseg=3, rot=(math.pi / 2, 0, 0))
# net basket: a slung bag of rope with the catch showing at the mouth
for k, (rr, z) in enumerate(((0.2, 1.7), (0.24, 1.6), (0.22, 1.5), (0.14, 1.42))):
    p.ring(PAL["rope"], (0, tip[1], z), rr, 0.02, seg=10, tseg=3)
for k in range(6):
    a3 = k * math.pi / 3
    p.box(PAL["rope"], (math.cos(a3) * 0.2, tip[1] + math.sin(a3) * 0.2, 1.57), (0.02, 0.02, 0.3), jit=0.05)
p.cyl(PAL["moss_light"], (0, tip[1], 1.56), 0.2, 0.12, 0.22, seg=8, jit=0.08)
p.cyl(PAL["stone"], (0, tip[1], 1.68), 0.17, 0.17, 0.03, seg=8, jit=0.12)
p.anchor("crane_hook", (0, tip[1], 1.78))
finish(p)

# --- The red mill wheel (turns about its axle: Blender Y, game z) ---------------------------------
p = K.Piece("wheel", seed=61)
WR = 0.95
for y in (-0.2, 0.2):
    p.ring(PAL["red_wheel"], (0, y, 0), WR, 0.055, seg=18, tseg=4, rot=(math.pi / 2, 0, 0))
    p.ring(PAL["rust_dark"], (0, y, 0), WR * 0.58, 0.035, seg=12, tseg=3, rot=(math.pi / 2, 0, 0))
    for k in range(6):
        a = k * math.pi / 6
        p.box(PAL["red_wheel"], (0, y, 0), (WR * 2, 0.06, 0.07), rot=(0, a, 0), jit=0.05)
for k in range(16):
    a = k * 2 * math.pi / 16
    p.box(PAL["red_wheel"], (math.cos(a) * (WR + 0.02), 0, math.sin(a) * (WR + 0.02)), (0.05, 0.5, 0.2), rot=(0, -a, 0), jit=0.07)
    p.box(PAL["rust_dark"], (math.cos(a) * (WR - 0.1), 0, math.sin(a) * (WR - 0.1)), (0.16, 0.46, 0.03), rot=(0, -a, 0), jit=0.05)
p.cyl(PAL["iron"], (0, 0, 0), 0.13, 0.13, 0.62, seg=8, rot=(math.pi / 2, 0, 0), jit=0.02)
p.cyl(PAL["brass"], (0, -0.32, 0), 0.07, 0.07, 0.06, seg=8, rot=(math.pi / 2, 0, 0), jit=0.02)
p.anchor("wheel_axle", (0, 0, 0))
finish(p, ao_samples=12)

# --- Bearing frames for the wheel, standing in the water -----------------------------------------
p = K.Piece("wheelhouse", seed=62)
AX = 0.95
for y in (-0.42, 0.42):
    for sx in (-1, 1):
        L = math.hypot(0.35, AX + 0.4)
        p.box(PAL["timber"], (sx * 0.2, y, (AX - 0.4) / 2), (0.12, 0.12, L), rot=(0, -sx * math.atan2(0.35, AX + 0.4), 0), jit=0.05)
        p.box(PAL["moss"], (sx * 0.37, y, 0.06), (0.16, 0.16, 0.18), jit=0.05)
    p.box(PAL["timber_dark"], (0, y, AX - 0.12), (0.5, 0.14, 0.1), jit=0.04)
    p.box(PAL["timber_dark"], (0, y, 0.4), (0.62, 0.1, 0.08), jit=0.04)
    p.box(PAL["iron"], (0, y, AX), (0.2, 0.16, 0.14), jit=0.02)
# a catwalk along the back frame to the shore, with a rail
p.deck(-0.35, 0.35, 0.5, 1.15, AX + 0.12, plank=0.16, along="y")
p.rail((-0.35, 0.5), (-0.35, 1.15), AX + 0.12, h=0.25, posts=3)
for x in (-0.3, 0.3):
    p.piling(x, 1.05, AX + 0.09, thick=0.1)
# spill under the wheel: a weathered sluice board and foam-coloured planks
p.box(PAL["timber_dark"], (0, 0, -0.02), (0.75, 0.9, 0.06), jit=0.05)
finish(p)

# --- Brick smokestack -----------------------------------------------------------------------------
p = K.Piece("stack", seed=71)
SH = 1.7
p.box(PAL["stone_dark"], (0, 0, 0.12), (0.46, 0.46, 0.24), jit=0.04)
p.box(PAL["brick"], (0, 0, 0.24 + SH / 2), (0.32, 0.32, SH), taper=0.82, lean=0.015, jit=0.05)
for z in (0.7, 1.25, 1.75):
    w = 0.32 * (1 - 0.18 * (z - 0.24) / SH) + 0.04
    p.box(PAL["stone_dark"], (0, 0, z), (w, w, 0.05), jit=0.04)
p.box(PAL["stone"], (0, 0, 0.24 + SH + 0.03), (0.34, 0.34, 0.07), jit=0.04)
p.box(PAL["iron"], (0, 0, 0.24 + SH + 0.08), (0.2, 0.2, 0.04), jit=0.02)
p.anchor("stack_smoke", (0, 0, 0.24 + SH + 0.12))
finish(p)

# --- Houses ---------------------------------------------------------------------------------------
p = K.Piece("house_tall", seed=81)
top = p.house(0, 0, 0, 0.75, 0.8, 1.15, wall="timber", roof="rust", facing=FRONT, floors=2, windows=2, pitch=0.8)
p.anchor("chimney_smoke", top)
finish(p)

p = K.Piece("house_tall_b", seed=84)
top = p.house(0, 0, 0, 0.85, 0.8, 1.05, wall="timber_grey", roof="copper", facing=FRONT, floors=2, windows=2, pitch=0.7)
p.anchor("chimney_smoke", top)
finish(p)

p = K.Piece("house_small", seed=82)
top = p.house(0, 0, 0, 0.9, 0.75, 0.6, wall="timber_grey", roof="copper", facing=FRONT, floors=1, windows=3)
p.box(PAL["timber"], (0.62, 0.05, 0.25), (0.3, 0.5, 0.5), jit=0.05)  # lean-to store
p.box(PAL["copper_dark"], (0.64, 0.05, 0.53), (0.36, 0.58, 0.04), rot=(0, 0.35, 0), jit=0.05)
p.anchor("chimney_smoke", top)
finish(p)

p = K.Piece("workshop", seed=83)
top = p.house(0, 0, 0, 1.1, 0.85, 0.78, wall="timber", roof="copper", facing=FRONT, floors=1, windows=2, chimney=True)
# striped awning over the front, on two posts
for k in range(7):
    x = -0.45 + k * 0.15
    p.box(PAL["red_cloth"] if k % 2 == 0 else PAL["cream_cloth"], (x, -0.62, 0.7), (0.15, 0.4, 0.025), rot=(-0.38, 0, 0), jit=0.05)
p.box(PAL["timber_dark"], (0, -0.8, 0.62), (1.08, 0.04, 0.05), jit=0.04)
for x in (-0.5, 0.5):
    p.box(PAL["timber"], (x, -0.8, 0.31), (0.05, 0.05, 0.62), lean=0.02, jit=0.05)
p.box(PAL["timber_dark"], (-0.25, -0.68, 0.22), (0.4, 0.2, 0.05), jit=0.05)  # bench
p.box(PAL["rope"], (0.3, -0.62, 0.08), (0.18, 0.18, 0.16), jit=0.08)
p.anchor("chimney_smoke", top)
finish(p)

# --- Quay props -----------------------------------------------------------------------------------
p = K.Piece("lamp", seed=91)
p.lamppost(0, 0, 0, h=0.75)
finish(p)

p = K.Piece("crates", seed=92)
for (x, y, z, s) in ((0, 0, 0.09, 0.18), (0.2, 0.03, 0.09, 0.18), (0.1, 0.0, 0.27, 0.17), (-0.05, -0.22, 0.07, 0.14)):
    p.box(PAL["timber"], (x, y, z), (s, s, s), rot=(0, 0, p.rng.uniform(-0.2, 0.2)), jit=0.08)
    p.box(PAL["trim"], (x, y - s / 2 - 0.005, z), (s * 0.9, 0.01, 0.025), jit=0.05)
p.box(PAL["cream_cloth"], (0.3, -0.18, 0.06), (0.14, 0.1, 0.12), rot=(0, 0.1, 0.3), jit=0.06)
finish(p)

p = K.Piece("barrels", seed=93)
for (x, y) in ((0, 0), (0.2, 0.05), (0.1, -0.18)):
    p.cyl(PAL["timber"], (x, y, 0.12), 0.085, 0.085, 0.24, seg=8, jit=0.07)
    for z in (0.05, 0.19):
        p.cyl(PAL["iron"], (x, y, z), 0.09, 0.09, 0.02, seg=8, jit=0.02)
p.ring(PAL["rope"], (-0.2, -0.05, 0.03), 0.09, 0.03, seg=10, tseg=3)
finish(p)

print("MILLHAVEN_PIECES", len(built), "TRIS", K.stats())

# --- Look at the whole layout (builder's own check, not exported) -------------------------------
render = os.environ.get("WL_RENDER")
if render:
    import bpy

    layout_path = os.path.join(HERE, "..", "..", "..", "..", "apps", "web", "src", "app", "world", "stage", "models", "millhaven-layout.json")
    layout = json.load(open(layout_path))
    for o in built.values():
        o.hide_render = True
    tris = 0
    for e in layout["pieces"]:
        src = built[e["piece"]]
        o = bpy.data.objects.new(e["piece"] + "_copy", src.data)
        x, y, z = e["at"]
        o.location = (x, -z, y)  # game (x, y, z) -> Blender (x, -z, y)
        o.rotation_euler = (0, 0, e.get("yaw", 0.0))
        bpy.context.scene.collection.objects.link(o)
        src.data.calc_loop_triangles()
        tris += len(src.data.loop_triangles)
    print("MILLHAVEN_LAYOUT_TRIS", tris)
    ctx = os.environ.get("WL_CONTEXT")  # optional: island triangles dumped from the game
    if ctx:
        d = json.load(open(ctx))
        tx, tz = d["CONTENT_TOWN"]["x"], d["CONTENT_TOWN"]["z"]
        for iid in ("mill-grove", "mill-point"):
            pts = d["out"][iid]
            me = bpy.data.meshes.new(iid)
            verts = [(px - tx, -(pz - tz), py) for (px, py, pz) in pts]
            me.from_pydata(verts, [], [(i, i + 1, i + 2) for i in range(0, len(verts), 3)])
            ob = bpy.data.objects.new(iid, me)
            m = bpy.data.materials.new("rock")
            m.diffuse_color = (0.18, 0.2, 0.16, 1)
            m.use_nodes = True
            m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.12, 0.14, 0.1, 1)
            ob.data.materials.append(m)
            bpy.context.scene.collection.objects.link(ob)
    cam = tuple(float(v) for v in os.environ.get("WL_CAM", "0.8,-12.5,4.2").split(","))
    tgt = tuple(float(v) for v in os.environ.get("WL_TARGET", "0.8,0,0.9").split(","))
    K.preview_render(render, cam=cam, target=tgt, lens=float(os.environ.get("WL_LENS", "35")), size=(1100, 640))
else:
    K.export(out)
