#!/usr/bin/env python3
"""Build the Sprite World tile atlas from the Pokémon Essentials tilesets.

Every ground texture, water surface, tree, rock, and building in the Sprite
World comes from the game tilesets (Outdoor*.png, Outside.png, Caves.png,
PkmnBlackWhiteSet.png, Ruins interior.PNG, Graveyard tower interior.PNG).
A few small pixel sprites (boat, lighthouse, volcano, pylon, crystals, cloud)
are drawn in the same palette so every biome has its own landmarks.

Usage:
    python3 scripts/build_world_atlas.py \
        --tilesets /home/sunil/pokemon/pokemon_essentials/Tilesets
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT_IMAGE = ROOT / "src" / "assets" / "spriteWorlds" / "atlas.png"
OUT_META = ROOT / "src" / "data" / "spriteWorldAtlas.json"
DEFAULT_TILESETS = Path("/home/sunil/pokemon/pokemon_essentials/Tilesets")

T = 32  # Sprite World ground tile size in pixels
_cache: dict[str, Image.Image] = {}
_tilesets = DEFAULT_TILESETS


def ts(fn: str) -> Image.Image:
    if fn not in _cache:
        _cache[fn] = Image.open(_tilesets / fn).convert("RGBA")
    return _cache[fn]


def block(fn: str, r: int, c: int, w: int = 1, h: int = 1) -> Image.Image:
    """Crop a block on the 32 px grid used by the old scene helpers."""
    return ts(fn).crop((c * T, r * T, (c + w) * T, (r + h) * T))


def pixels_crop(fn: str, x: int, y: int, w: int, h: int) -> Image.Image:
    return ts(fn).crop((x, y, x + w, y + h))


def clean_x(img: Image.Image) -> Image.Image:
    """Remove the red/white placeholder X tiles that mark unused spots."""
    out = img.copy()
    p = out.load()
    w, h = out.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = p[x, y]
            if a == 0:
                continue
            if (r > 232 and g > 205 and b > 190) or (r > 180 and g < 120 and b < 120):
                p[x, y] = (0, 0, 0, 0)
    return out


def clear_matte(img: Image.Image, pred) -> Image.Image:
    out = img.copy()
    p = out.load()
    w, h = out.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = p[x, y]
            if a and pred(r, g, b):
                p[x, y] = (0, 0, 0, 0)
    return out


def teal_ground(r: int, g: int, b: int) -> bool:
    return b >= 100 and g >= 140 and r <= 150 and g - r >= 25


def clean_tree(fn: str, r: int, c: int, w: int, h: int) -> Image.Image:
    return clean_x(clear_matte(block(fn, r, c, w, h), teal_ground))


def tint(img: Image.Image, mult: tuple[float, float, float]) -> Image.Image:
    r, g, b, a = img.split()
    mr, mg, mb = mult
    r = r.point(lambda i: min(255, int(i * mr)))
    g = g.point(lambda i: min(255, int(i * mg)))
    b = b.point(lambda i: min(255, int(i * mb)))
    return Image.merge("RGBA", (r, g, b, a))


def desat(img: Image.Image, amount: float) -> Image.Image:
    out = img.copy()
    p = out.load()
    w, h = out.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = p[x, y]
            if a == 0:
                continue
            lum = int(0.299 * r + 0.587 * g + 0.114 * b)
            p[x, y] = (
                int(r + (lum - r) * amount),
                int(g + (lum - g) * amount),
                int(b + (lum - b) * amount),
                a,
            )
    return out


def _ramp_color(t: float, stops: list[tuple[int, int, int]]) -> tuple[int, int, int]:
    t = max(0.0, min(1.0, t))
    pos = t * (len(stops) - 1)
    i = min(len(stops) - 2, int(pos))
    f = pos - i
    a = stops[i]
    b = stops[i + 1]
    return (
        int(a[0] + (b[0] - a[0]) * f),
        int(a[1] + (b[1] - a[1]) * f),
        int(a[2] + (b[2] - a[2]) * f),
    )


def ramp(img: Image.Image, stops: list[tuple[int, int, int]]) -> Image.Image:
    """Recolor a tile texture by mapping its luminance to a colour ramp."""
    out = img.copy()
    p = out.load()
    w, h = out.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = p[x, y]
            if a == 0:
                continue
            lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
            nr, ng, nb = _ramp_color(lum, stops)
            p[x, y] = (nr, ng, nb, a)
    return out


def ramp_range(
    img: Image.Image,
    stops: list[tuple[int, int, int]],
    lo: float,
    hi: float,
) -> Image.Image:
    """Like ramp(), but stretches the texture's real luminance range first."""
    out = img.copy()
    p = out.load()
    w, h = out.size
    span = max(0.001, hi - lo)
    for y in range(h):
        for x in range(w):
            r, g, b, a = p[x, y]
            if a == 0:
                continue
            lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
            nr, ng, nb = _ramp_color((lum - lo) / span, stops)
            p[x, y] = (nr, ng, nb, a)
    return out


def flip_variants(tile: Image.Image) -> list[Image.Image]:
    return [
        tile,
        tile.transpose(Image.Transpose.FLIP_LEFT_RIGHT),
        tile.transpose(Image.Transpose.FLIP_TOP_BOTTOM),
        tile.transpose(Image.Transpose.ROTATE_180),
    ]


# ---------------------------------------------------------------------------
# Palette transforms for sprites
# ---------------------------------------------------------------------------

AUTUMN_STOPS = [(72, 44, 24), (126, 70, 28), (186, 102, 38), (226, 150, 52), (248, 208, 108)]
SNOW_STOPS = [(86, 112, 144), (134, 160, 190), (184, 208, 228), (226, 240, 250), (252, 254, 255)]
DEAD_STOPS = [(34, 32, 46), (56, 54, 76), (86, 80, 108), (120, 114, 146), (166, 160, 186)]
CHAR_STOPS = [(28, 24, 28), (50, 40, 44), (78, 58, 56), (108, 80, 70), (148, 104, 84)]


def foliage_recolor(img: Image.Image, stops: list[tuple[int, int, int]]) -> Image.Image:
    """Recolor green foliage while leaving trunks and outlines alone."""
    out = img.copy()
    p = out.load()
    w, h = out.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = p[x, y]
            if a == 0:
                continue
            if g >= r - 4 and g >= b - 14 and g > 42:
                lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
                # Lift foliage luminance a little so snow trees stay bright.
                nr, ng, nb = _ramp_color(min(1.0, lum * 1.32 + 0.05), stops)
                p[x, y] = (nr, ng, nb, a)
    return out


# ---------------------------------------------------------------------------
# Procedural pixel sprites built in the tileset palette
# ---------------------------------------------------------------------------


def _rng(seed: int):
    state = seed & 0x7FFFFFFF
    def nxt() -> float:
        nonlocal state
        state = (state * 1103515245 + 12345) & 0x7FFFFFFF
        return state / 0x7FFFFFFF
    return nxt


def make_cobble_tile() -> Image.Image:
    """Seamless light-gray cobblestone paving (used for quays, plazas and paths)."""
    W = 32
    img = Image.new("RGBA", (W, W), (104, 106, 108, 255))
    p = img.load()
    tones = [(150, 152, 150), (166, 168, 164), (182, 184, 178), (138, 140, 140), (156, 158, 154)]
    for row in range(4):
        y0 = row * 8
        offset = 0 if row % 2 == 0 else 8
        for col in range(-1, 3):
            x0 = col * 16 + offset
            base = tones[(row * 3 + col * 5 + 9) % len(tones)]
            for yy in range(1, 7):
                for xx in range(1, 15):
                    x = (x0 + xx) % W
                    y = y0 + yy
                    c = base
                    if yy == 1 or xx == 1:
                        c = tuple(min(255, v + 18) for v in base)
                    elif yy == 6 or xx == 14:
                        c = tuple(max(0, v - 22) for v in base)
                    elif (xx * 7 + yy * 3 + row) % 11 == 0:
                        c = tuple(max(0, v - 10) for v in base)
                    p[x, y] = (*c, 255)
    return img


def make_pool_sprite(w: int, h: int, kind: str) -> Image.Image:
    """Smooth oval pool decal (lava or cave water) with a dark natural rock rim."""
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if kind == "lava":
        rim, rim_hi = (42, 32, 36, 255), (84, 58, 52, 255)
        outer, mid, inner, hi = (98, 28, 14, 255), (214, 74, 16, 255), (255, 154, 38, 255), (255, 232, 140, 255)
    else:
        rim, rim_hi = (44, 50, 62, 255), (86, 96, 116, 255)
        outer, mid, inner, hi = (38, 118, 158, 255), (66, 164, 204, 255), (132, 214, 236, 255), (226, 248, 255, 255)
    # Soft shadow and rock rim.
    d.ellipse((4, h * 0.22, w - 4, h - 2), fill=(16, 20, 24, 70))
    d.ellipse((2, 4, w - 2, h - 4), fill=rim)
    d.arc((2, 4, w - 2, h - 4), 190, 330, fill=rim_hi, width=3)
    # Pool body.
    d.ellipse((8, 9, w - 8, h - 9), fill=outer)
    d.ellipse((12, 12, w - 12, h - 13), fill=mid)
    # Inner glow / ripples.
    d.ellipse((w * 0.24, h * 0.32, w * 0.72, h * 0.72), fill=inner)
    if kind == "lava":
        for rx, ry, rw, rh in [
            (0.30, 0.46, 0.16, 0.06), (0.52, 0.38, 0.14, 0.05), (0.60, 0.60, 0.12, 0.05), (0.40, 0.66, 0.10, 0.04),
        ]:
            d.ellipse((w * rx, h * ry, w * (rx + rw), h * (ry + rh)), fill=hi)
        for px, py in [(0.34, 0.54), (0.58, 0.46), (0.48, 0.34)]:
            d.ellipse((w * px, h * py, w * px + 4, h * py + 3), fill=(255, 244, 188, 255))
        for px, py in [(0.22, 0.60), (0.74, 0.52), (0.64, 0.68), (0.44, 0.76)]:
            d.rectangle((w * px, h * py, w * px + 2, h * py + 2), fill=(255, 198, 88, 255))
    else:
        for rx, ry, rw, rh in [(0.26, 0.42, 0.22, 0.05), (0.50, 0.58, 0.20, 0.05), (0.44, 0.34, 0.14, 0.04)]:
            d.ellipse((w * rx, h * ry, w * (rx + rw), h * (ry + rh)), fill=hi)
        for px, py in [(0.36, 0.52), (0.66, 0.44)]:
            d.ellipse((w * px, h * py, w * px + 5, h * py + 3), fill=(214, 242, 252, 255))
        for px, py in [(0.24, 0.62), (0.72, 0.64)]:
            d.rectangle((w * px, h * py, w * px + 3, h * py + 2), fill=(84, 142, 92, 255))
            d.point((w * px + 1, h * py), fill=(230, 214, 140, 255))
    return img



def make_ruin_pillar(w: int = 44, h: int = 92) -> Image.Image:
    """Complete freestanding ruin column with a transparent background."""
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    stone, dark, light, hi = (128, 130, 118, 255), (74, 78, 76, 255), (172, 174, 152, 255), (210, 210, 186, 255)
    moss, moss_hi = (72, 118, 68, 255), (116, 160, 88, 255)
    d.ellipse((5, h - 12, w - 5, h - 3), fill=(16, 22, 20, 90))
    # Shaft.
    x0, x1 = w * 0.3, w * 0.7
    d.rectangle((x0, 18, x1, h - 14), fill=dark)
    d.rectangle((x0 + 2, 18, x1 - 2, h - 14), fill=stone)
    d.rectangle((x0 + 2, 18, x0 + 6, h - 14), fill=light)
    d.rectangle((x1 - 6, 18, x1 - 2, h - 14), fill=dark)
    # Fluting grooves.
    for fx in (0.4, 0.5, 0.6):
        x = int(w * fx)
        d.line((x, 24, x, h - 18), fill=dark, width=2)
        d.line((x + 1, 24, x + 1, h - 18), fill=light, width=1)
    # Capital.
    d.rectangle((w * 0.14, 8, w * 0.86, 20), fill=dark)
    d.rectangle((w * 0.14, 8, w * 0.86, 13), fill=light)
    d.rectangle((w * 0.08, 4, w * 0.92, 9), fill=stone)
    d.rectangle((w * 0.08, 4, w * 0.92, 6), fill=hi)
    d.line((w * 0.14, 16, w * 0.86, 16), fill=dark, width=2)
    # Base.
    d.rectangle((w * 0.16, h - 22, w * 0.84, h - 12), fill=stone)
    d.rectangle((w * 0.16, h - 22, w * 0.84, h - 18), fill=light)
    d.rectangle((w * 0.08, h - 12, w * 0.92, h - 4), fill=dark)
    d.rectangle((w * 0.08, h - 12, w * 0.92, h - 8), fill=light)
    # Cracks and moss.
    d.line([(w * 0.46, 30), (w * 0.54, 44), (w * 0.47, 58)], fill=outline if False else dark, width=2)
    d.line([(w * 0.6, 62), (w * 0.54, 74), (w * 0.6, 84)], fill=dark, width=2)
    for px, py, pw in [(0.3, 0.2, 5), (0.62, 0.34, 4), (0.3, h - 24, 6), (0.5, h - 8, 7)]:
        yy = int(py if py > 1 else py * h)
        d.rectangle((w * px, yy, w * px + pw, yy + 4), fill=moss)
        d.point((w * px + 1, yy), fill=moss_hi)
    # A chipped corner on the capital.
    d.polygon([(w * 0.72, 4), (w * 0.92, 4), (w * 0.92, 9), (w * 0.8, 12)], fill=(0, 0, 0, 0))
    return img


def make_pillar_base(w: int = 56, h: int = 28) -> Image.Image:
    """Complete broken ruin plinth with transparent edges."""
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    stone, dark, light, hi = (128, 130, 118, 255), (74, 78, 76, 255), (172, 174, 152, 255), (210, 210, 186, 255)
    moss = (72, 118, 68, 255)
    d.ellipse((3, h - 8, w - 3, h - 1), fill=(16, 22, 20, 80))
    # Stepped plinth top with a broken stump.
    d.polygon([(w * 0.12, h - 5), (w * 0.16, h * 0.55), (w * 0.26, h * 0.42), (w * 0.32, h * 0.24), (w * 0.46, h * 0.34), (w * 0.52, h * 0.5), (w * 0.58, h * 0.42), (w * 0.62, h * 0.25), (w * 0.76, h * 0.34), (w * 0.8, h * 0.56), (w * 0.88, h - 5)], fill=dark)
    d.polygon([(w * 0.17, h - 6), (w * 0.2, h * 0.58), (w * 0.3, h * 0.48), (w * 0.36, h * 0.3), (w * 0.48, h * 0.42), (w * 0.52, h * 0.6), (w * 0.62, h * 0.46), (w * 0.68, h * 0.34), (w * 0.74, h * 0.42), (w * 0.78, h * 0.62), (w * 0.83, h - 6)], fill=stone)
    d.polygon([(w * 0.22, h * 0.56), (w * 0.32, h * 0.46), (w * 0.36, h * 0.3), (w * 0.42, h * 0.36), (w * 0.35, h * 0.62)], fill=light)
    d.line([(w * 0.17, h - 7), (w * 0.83, h - 7)], fill=hi, width=2)
    d.rectangle((w * 0.14, h - 8, w * 0.86, h - 4), fill=dark)
    d.rectangle((w * 0.2, h - 8, w * 0.8, h - 6), fill=light)
    for px, py in [(0.26, 0.42), (0.6, 0.5), (0.4, h - 9)]:
        yy = int(py if py > 1 else h * py)
        d.rectangle((w * px, yy, w * px + 5, yy + 3), fill=moss)
    return img


def make_ruins_tile() -> Image.Image:
    """Seamless mossy stone paving for ruins scenes."""
    W = 32
    img = Image.new("RGBA", (W, W), (92, 92, 80, 255))
    p = img.load()
    tones = [(144, 142, 122), (156, 152, 130), (168, 162, 138), (132, 130, 114), (148, 140, 118)]
    moss = [(88, 112, 76), (102, 126, 84), (78, 102, 70)]
    for row in range(4):
        y0 = row * 8
        offset = 0 if row % 2 == 0 else 8
        for col in range(-1, 3):
            x0 = col * 16 + offset
            base = tones[(row * 3 + col * 5 + 7) % len(tones)]
            for yy in range(1, 7):
                for xx in range(1, 15):
                    x = (x0 + xx) % W
                    y = y0 + yy
                    c = base
                    if yy == 1 or xx == 1:
                        c = tuple(min(255, v + 14) for v in base)
                    elif yy == 6 or xx == 14:
                        c = tuple(max(0, v - 20) for v in base)
                    elif (xx * 5 + yy * 3 + row * 2 + col) % 17 == 0:
                        c = tuple(max(0, v - 18) for v in base)
                    p[x, y] = (*c, 255)
    # Moss in the mortar joints and small cracks.
    for x, y, w, h in [(2, 7, 7, 2), (20, 7, 8, 2), (10, 15, 6, 2), (26, 23, 5, 2), (4, 23, 8, 2)]:
        col = moss[(x + y) % len(moss)]
        for xx in range(x, min(W, x + w)):
            for yy in range(y, min(W, y + h)):
                p[xx, yy] = (*col, 255)
    for pts in [[(18, 18), (21, 21), (20, 24), (23, 26)], [(6, 4), (9, 5), (9, 8)]]:
        for i in range(len(pts) - 1):
            x0, y0 = pts[i]
            x1, y1 = pts[i + 1]
            for t in range(5):
                x = int(x0 + (x1 - x0) * t / 4) % W
                y = int(y0 + (y1 - y0) * t / 4) % W
                p[x, y] = (70, 72, 64, 255)
    return img


def make_ruin_floor() -> Image.Image:
    """Broken flagstone floor decal with transparent edges (no hard slab)."""
    w = h = 64
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    stone, dark, light, moss = (150, 148, 128, 255), (86, 88, 78, 255), (188, 184, 160, 255), (92, 120, 82, 255)
    slabs = [(6, 10, 51, 42), (14, 4, 46, 24), (22, 30, 58, 54), (4, 34, 28, 58)]
    for x0, y0, x1, y1 in slabs:
        d.rounded_rectangle((x0, y0, x1, y1), radius=5, fill=dark)
        d.rounded_rectangle((x0 + 2, y0 + 2, x1 - 2, y1 - 2), radius=4, fill=stone)
        d.line((x0 + 5, y0 + 4, x1 - 8, y0 + 4), fill=light, width=2)
        for px, py in [(x0 + 6, y1 - 7), (x0 + 14, y1 - 5)]:
            d.rectangle((px, py, px + 4, py + 2), fill=moss)
    # cracks
    d.line([(16, 16), (22, 21), (18, 26)], fill=dark, width=2)
    d.line([(36, 36), (42, 40), (38, 46)], fill=dark, width=2)
    d.line([(48, 14), (52, 18)], fill=dark, width=2)
    return img


def make_volcano() -> Image.Image:
    """A complete pixel-art stratovolcano with smoke, crater glow and lava falls."""
    W, H = 144, 160
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # Grounded ash skirt and base rocks so the cone blends into the island.
    d.ellipse((10, 136, 134, 157), fill=(42, 34, 36, 110))
    for bx, by, bw, bh in [
        (8, 146, 18, 10), (26, 150, 14, 8), (112, 147, 18, 9), (98, 151, 12, 7),
        (48, 151, 10, 6), (82, 152, 12, 6), (20, 142, 10, 7), (118, 140, 12, 9),
    ]:
        d.rectangle((bx, by, bx + bw, by + bh), fill=(46, 36, 38, 255))
        d.rectangle((bx + 1, by + 1, bx + bw - 2, by + min(3, bh - 1)), fill=(82, 60, 54, 255))
    # Smoke plume drifting up and right (soft layered puffs, kept inside frame).
    smoke_back = [(76, 34, 12), (86, 26, 14), (100, 20, 15), (114, 15, 12), (94, 12, 10), (124, 22, 9)]
    smoke_front = [(74, 28, 10), (84, 19, 11), (98, 12, 10), (110, 9, 8), (64, 22, 7), (118, 16, 7)]
    for cx, cy, r in smoke_back:
        d.ellipse((cx - r, cy - r, cx + r, cy + r + 3), fill=(96, 86, 92, 150))
    for cx, cy, r in smoke_front:
        d.ellipse((cx - r + 2, cy - r, cx + r - 2, cy + r), fill=(140, 130, 134, 165))
        d.ellipse((cx - r + 4, cy - r + 1, cx - 1, cy - 2), fill=(176, 166, 164, 150))
    # Mountain silhouette with irregular crags and a broad base.
    silhouette = [
        (8, 152), (16, 140), (24, 126), (30, 114), (38, 100), (44, 88), (52, 74),
        (57, 62), (60, 52), (66, 48), (72, 52), (80, 48), (86, 53), (90, 64),
        (98, 78), (104, 92), (112, 106), (120, 122), (128, 136), (136, 150),
        (130, 155), (118, 152), (108, 156), (94, 152), (82, 157), (70, 152),
        (58, 156), (46, 151), (34, 156), (22, 151), (14, 155),
    ]
    d.polygon(silhouette, fill=(44, 32, 36, 255))
    # Lit left flank and warm rock faces.
    d.polygon([(16, 146), (28, 124), (42, 100), (54, 76), (62, 58), (68, 58), (64, 86), (58, 112), (50, 138), (44, 150)], fill=(100, 68, 58, 255))
    d.polygon([(22, 142), (34, 120), (46, 98), (56, 78), (61, 72), (56, 96), (48, 122), (40, 144)], fill=(132, 90, 68, 255))
    d.polygon([(30, 138), (42, 112), (52, 92), (56, 96), (48, 120), (38, 144)], fill=(168, 116, 80, 255))
    d.polygon([(16, 146), (24, 132), (30, 138), (24, 150)], fill=(148, 100, 74, 255))
    # Shadowed right flank.
    d.polygon([(78, 56), (90, 64), (102, 86), (114, 110), (128, 138), (132, 150), (120, 146), (108, 124), (96, 96), (84, 72)], fill=(68, 48, 50, 255))
    d.polygon([(84, 86), (92, 96), (100, 116), (106, 136), (98, 140), (90, 118), (80, 96)], fill=(54, 38, 42, 255))
    d.polygon([(102, 120), (110, 130), (120, 146), (112, 146), (102, 134)], fill=(82, 56, 52, 255))
    # Cracks and rock strata.
    for pts, col, wid in [
        ([(48, 84), (52, 96), (48, 104), (54, 116)], (48, 34, 38, 255), 2),
        ([(66, 72), (62, 88), (68, 98), (62, 112)], (48, 34, 38, 255), 2),
        ([(82, 80), (78, 92), (84, 102), (80, 114)], (36, 26, 30, 255), 2),
        ([(38, 118), (44, 124), (40, 134)], (190, 138, 94, 255), 2),
        ([(96, 108), (104, 120), (102, 128)], (98, 66, 56, 255), 2),
        ([(54, 130), (62, 134), (58, 142)], (150, 102, 72, 255), 2),
    ]:
        d.line(pts, fill=col, width=wid)
    # Lava flows: branching streams of glow with bright cores.
    flows = [
        ([(70, 56), (66, 68), (72, 80), (66, 92), (72, 104), (68, 118), (74, 132), (70, 146)], 6, 3, 1),
        ([(78, 58), (82, 72), (78, 84), (86, 98), (82, 112), (90, 126), (88, 142)], 5, 2, 1),
        ([(62, 96), (56, 108), (60, 122), (54, 136)], 4, 2, 0),
    ]
    for pts, glow_w, mid_w, core_w in flows:
        d.line(pts, fill=(144, 34, 14, 235), width=glow_w, joint="curve")
        d.line(pts, fill=(238, 94, 18, 255), width=mid_w, joint="curve")
        if core_w:
            d.line(pts, fill=(255, 186, 60, 255), width=core_w, joint="curve")
    # Small lava pool where the main flow reaches the base.
    d.ellipse((54, 144, 92, 157), fill=(94, 26, 14, 255))
    d.ellipse((57, 146, 89, 155), fill=(240, 94, 18, 255))
    d.ellipse((63, 148, 82, 153), fill=(255, 186, 64, 255))
    d.rectangle((68, 149, 76, 151), fill=(255, 236, 150, 255))
    # Crater rim and molten lake.
    d.ellipse((55, 40, 88, 60), fill=(28, 20, 24, 255))
    d.ellipse((59, 43, 84, 56), fill=(92, 30, 20, 255))
    d.ellipse((62, 45, 81, 54), fill=(226, 82, 16, 255))
    d.ellipse((66, 46, 78, 52), fill=(255, 164, 44, 255))
    d.ellipse((69, 47, 75, 50), fill=(255, 234, 148, 255))
    # Glowing cracks around the rim and flying embers.
    for x, y in [(52, 52), (92, 56), (48, 62), (96, 68), (56, 44), (88, 44)]:
        d.rectangle((x, y, x + 3, y + 2), fill=(255, 148, 38, 255))
        d.point((x + 1, y + 1), fill=(255, 230, 130, 255))
    for x, y in [(58, 34), (72, 26), (90, 30), (104, 38), (64, 48), (86, 50)]:
        d.rectangle((x, y, x + 2, y + 2), fill=(255, 190, 70, 255))
    # Foreground ridge rocks to hide the cone base seam.
    for bx, by, bw, bh, col in [
        (26, 142, 16, 10, (72, 50, 46, 255)), (34, 146, 10, 7, (112, 76, 58, 255)),
        (98, 142, 16, 9, (58, 40, 44, 255)), (108, 146, 10, 7, (92, 62, 54, 255)),
        (14, 148, 10, 7, (56, 40, 42, 255)),
    ]:
        d.rectangle((bx, by, bx + bw, by + bh), fill=col)
        d.rectangle((bx + 1, by + 1, bx + bw - 2, by + 2), fill=(132, 90, 70, 255))
    return img


def make_cloud_ground_tile() -> Image.Image:
    """Seamless soft cloud-sea tile: gentle pale puffs with low contrast."""
    W = 32
    img = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    p = img.load()
    stops = [(192, 218, 242), (199, 223, 244), (206, 229, 246), (213, 234, 248), (221, 239, 251), (229, 244, 253)]
    for y in range(W):
        for x in range(W):
            # Periodic harmonics keep every edge seamless, with a soft bumpy cloud look.
            v = (
                0.5
                + 0.11 * math.sin((x / W) * math.tau * 2 + 0.4)
                + 0.09 * math.sin((y / W) * math.tau * 2 + 1.1)
                + 0.10 * math.sin(((x + y) / W) * math.tau * 2 + 0.7)
                + 0.07 * math.cos(((x * 2 - y) / W) * math.tau + 2.0)
            )
            idx = int(max(0, min(len(stops) - 1, round(v * (len(stops) - 1)))))
            r, g, b = stops[idx]
            p[x, y] = (r, g, b, 255)
    return img


def make_cloud(w: int, h: int, seed: int = 1) -> Image.Image:
    """Fluffy layered cloud bank with a soft underside and no hard edges."""
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    rnd = _rng(seed)
    count = max(3, w // 24)
    puffs = []
    for i in range(count):
        cx = int(14 + (w - 28) * (i + 0.5) / count + (rnd() - 0.5) * 5)
        r = int(h * (0.22 + rnd() * 0.12))
        cy = int(h * 0.62 + (rnd() - 0.5) * 3)
        puffs.append((cx, cy, r))
    # Soft blue underside.
    for cx, cy, r in puffs:
        d.ellipse((cx - r, cy - r + 5, cx + r, cy + r + 2), fill=(158, 196, 230, 210))
    # Main white body.
    for cx, cy, r in puffs:
        d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(242, 250, 255, 255))
    # Bright crowns.
    for cx, cy, r in puffs:
        rr = max(2, r - 3)
        d.ellipse((cx - rr - 1, cy - rr - 2, cx + rr - 2, cy + 1), fill=(255, 255, 255, 255))
    # Small detached wisps above.
    for i in range(max(2, count // 2)):
        wx = int(8 + rnd() * (w - 24))
        wy = int(3 + rnd() * (h * 0.22))
        wr = int(3 + rnd() * 3)
        d.ellipse((wx - wr, wy - wr, wx + wr, wy + wr), fill=(240, 249, 255, 205))
    return img


ROCK_BROWN = ((48, 32, 32, 255), (92, 58, 52, 255), (136, 86, 70, 255), (182, 124, 96, 255), (220, 172, 130, 255))
ROCK_GRAY = ((44, 46, 52, 255), (82, 86, 94, 255), (122, 126, 132, 255), (164, 166, 166, 255), (212, 212, 204, 255))
ROCK_DARK = ((24, 20, 24, 255), (50, 38, 42, 255), (78, 58, 54, 255), (112, 82, 68, 255), (160, 112, 86, 255))
ROCK_SNOW = ((78, 104, 138, 255), (130, 156, 184, 255), (186, 210, 228, 255), (224, 240, 250, 255), (255, 255, 255, 255))


def make_stalagmite(pal) -> Image.Image:
    """Complete cave stalagmite with transparent edges."""
    outline, dark, mid, light, hi = pal
    w, h = 36, 48
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.ellipse((5, h - 9, w - 5, h - 2), fill=(16, 20, 24, 80))
    pts = [(w * 0.5, 4), (w * 0.7, h * 0.36), (w * 0.78, h * 0.68), (w * 0.86, h - 6), (w * 0.14, h - 6), (w * 0.22, h * 0.66), (w * 0.32, h * 0.34)]
    d.polygon(pts, fill=outline)
    d.polygon([(w * 0.5, 8), (w * 0.62, h * 0.38), (w * 0.68, h * 0.68), (w * 0.74, h - 9), (w * 0.36, h - 9), (w * 0.4, h * 0.64), (w * 0.44, h * 0.36)], fill=mid)
    d.polygon([(w * 0.5, 8), (w * 0.54, h * 0.36), (w * 0.52, h * 0.66), (w * 0.5, h - 9), (w * 0.36, h - 9), (w * 0.4, h * 0.64), (w * 0.44, h * 0.36)], fill=light)
    d.line([(w * 0.46, h * 0.3), (w * 0.43, h * 0.56), (w * 0.45, h * 0.78)], fill=hi, width=2)
    d.polygon([(w * 0.56, h * 0.42), (w * 0.66, h * 0.7), (w * 0.72, h - 9), (w * 0.54, h - 9)], fill=dark)
    d.rectangle((w * 0.2, h - 9, w * 0.46, h - 5), fill=mid)
    d.rectangle((w * 0.58, h - 7, w * 0.84, h - 3), fill=dark)
    return img


def make_boulder(w: int, h: int, pal, seed: int = 1, cap: str | None = None) -> Image.Image:
    """Complete rounded boulder with transparent edges, shading and optional moss/snow cap."""
    outline, dark, mid, light, hi = pal
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    rnd = _rng(seed)
    # Contact shadow.
    d.ellipse((w * 0.10, h * 0.78, w * 0.90, h * 0.98), fill=(20, 24, 26, 80))
    # Rounded silhouette with an irregular rock outline.
    pts = []
    n = 20
    for i in range(n):
        ang = (i / n) * math.tau
        wob = 0.88 + rnd() * 0.18
        px = w / 2 + math.cos(ang) * (w * 0.42) * wob
        py = h * 0.54 + math.sin(ang) * (h * 0.38) * wob
        pts.append((px, py))
    # Flatten the bottom a little so it rests on the ground.
    pts = [(px, min(py, h - 4)) for px, py in pts]
    d.polygon(pts, fill=outline)
    inner = []
    for i in range(n):
        ang = (i / n) * math.tau
        wob = 0.78 + rnd() * 0.14
        px = w / 2 + math.cos(ang) * (w * 0.36) * wob
        py = h * 0.55 + math.sin(ang) * (h * 0.32) * wob
        inner.append((px, min(py, h - 6)))
    d.polygon(inner, fill=mid)
    # Shadowed lower-right face.
    d.polygon([(w * 0.46, h * 0.24), (w * 0.84, h * 0.46), (w * 0.82, h * 0.78), (w * 0.52, h * 0.9), (w * 0.6, h * 0.6), (w * 0.56, h * 0.4)], fill=dark)
    # Lit upper-left face and top highlight.
    d.polygon([(w * 0.16, h * 0.52), (w * 0.3, h * 0.26), (w * 0.56, h * 0.16), (w * 0.64, h * 0.3), (w * 0.42, h * 0.42), (w * 0.3, h * 0.68)], fill=light)
    d.polygon([(w * 0.3, h * 0.3), (w * 0.5, h * 0.2), (w * 0.56, h * 0.28), (w * 0.38, h * 0.4)], fill=hi)
    # Cracks and facets.
    d.line([(w * 0.46, h * 0.34), (w * 0.54, h * 0.5), (w * 0.48, h * 0.64), (w * 0.58, h * 0.78)], fill=outline, width=2)
    d.line([(w * 0.32, h * 0.58), (w * 0.42, h * 0.6), (w * 0.38, h * 0.74)], fill=dark, width=2)
    d.line([(w * 0.68, h * 0.42), (w * 0.72, h * 0.54), (w * 0.66, h * 0.62)], fill=outline, width=2)
    d.line([(w * 0.26, h * 0.42), (w * 0.34, h * 0.34), (w * 0.44, h * 0.3)], fill=hi, width=2)
    # Small chips at the base.
    d.rectangle((w * 0.12, h - 10, w * 0.24, h - 5), fill=mid)
    d.rectangle((w * 0.76, h - 9, w * 0.9, h - 4), fill=dark)
    if cap == "snow":
        white, shadow = (250, 254, 255, 255), (196, 222, 242, 255)
        for px, py, pr in [(w * 0.32, h * 0.25, w * 0.16), (w * 0.5, h * 0.18, w * 0.2), (w * 0.68, h * 0.26, w * 0.14)]:
            d.ellipse((px - pr, py - pr * 0.62, px + pr, py + pr * 0.62), fill=shadow)
            d.ellipse((px - pr + 2, py - pr * 0.62 - 2, px + pr - 2, py + pr * 0.62 - 4), fill=white)
    elif cap == "moss":
        for px, py, pr, col in [
            (w * 0.28, h * 0.3, w * 0.13, (70, 120, 66, 255)),
            (w * 0.42, h * 0.22, w * 0.15, (96, 150, 78, 255)),
            (w * 0.58, h * 0.26, w * 0.12, (66, 114, 62, 255)),
            (w * 0.36, h * 0.42, w * 0.09, (124, 172, 88, 255)),
        ]:
            d.ellipse((px - pr, py - pr * 0.45, px + pr, py + pr * 0.45), fill=col)
    return img


def make_rock_spire(w: int, h: int, pal, seed: int = 1, cap: str | None = None) -> Image.Image:
    """Complete jagged rock spire (a mountain crag) with transparent edges."""
    outline, dark, mid, light, hi = pal
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    rnd = _rng(seed)
    d.ellipse((w * 0.08, h - 12, w * 0.92, h - 2), fill=(20, 24, 26, 80))
    left = [(w * 0.12, h - 6), (w * 0.2, h * 0.62), (w * 0.32, h * 0.42), (w * 0.4, h * 0.16), (w * 0.5, h * 0.08)]
    right = [(w * 0.56, h * 0.22), (w * 0.64, h * 0.4), (w * 0.78, h * 0.58), (w * 0.9, h - 5)]
    base = [(w * 0.72, h - 3), (w * 0.42, h - 2), (w * 0.24, h - 4)]
    pts = left + right + base
    d.polygon(pts, fill=outline)
    d.polygon([(w * 0.2, h - 8), (w * 0.26, h * 0.64), (w * 0.36, h * 0.44), (w * 0.44, h * 0.18), (w * 0.5, h * 0.14), (w * 0.5, h - 6)], fill=mid)
    # Lit left ridge and shaded right side.
    d.polygon([(w * 0.2, h - 8), (w * 0.26, h * 0.64), (w * 0.36, h * 0.44), (w * 0.44, h * 0.18), (w * 0.48, h * 0.16), (w * 0.42, h * 0.46), (w * 0.32, h * 0.7), (w * 0.3, h - 9)], fill=light)
    d.polygon([(w * 0.5, h * 0.16), (w * 0.54, h * 0.24), (w * 0.6, h * 0.42), (w * 0.74, h * 0.62), (w * 0.84, h - 8), (w * 0.66, h - 7), (w * 0.58, h * 0.54), (w * 0.52, h * 0.34)], fill=dark)
    # Highlight streaks and cracks.
    d.line([(w * 0.36, h * 0.44), (w * 0.42, h * 0.28), (w * 0.46, h * 0.2)], fill=hi, width=2)
    d.line([(w * 0.44, h * 0.34), (w * 0.4, h * 0.5), (w * 0.46, h * 0.64), (w * 0.42, h * 0.8)], fill=outline, width=2)
    d.line([(w * 0.58, h * 0.46), (w * 0.62, h * 0.6), (w * 0.58, h * 0.72)], fill=outline, width=2)
    d.rectangle((w * 0.24, h - 11, w * 0.38, h - 6), fill=mid)
    d.rectangle((w * 0.64, h - 9, w * 0.82, h - 4), fill=dark)
    if cap == "snow":
        for px, py, pr in [(w * 0.42, h * 0.2, w * 0.18), (w * 0.56, h * 0.26, w * 0.12)]:
            d.ellipse((px - pr, py - pr * 0.6, px + pr, py + pr * 0.6), fill=(196, 222, 242, 255))
            d.ellipse((px - pr + 2, py - pr * 0.6 - 2, px + pr - 2, py + pr * 0.6 - 4), fill=(250, 254, 255, 255))
    elif cap == "moss":
        for px, py, pr in [(w * 0.36, h * 0.36, w * 0.14), (w * 0.5, h * 0.38, w * 0.1), (w * 0.28, h * 0.54, w * 0.1)]:
            d.ellipse((px - pr, py - pr * 0.5, px + pr, py + pr * 0.5), fill=(86, 138, 74, 255))
    return img


def make_tall_grass(seed: int = 1, w: int = 32, h: int = 36) -> Image.Image:
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    rnd = _rng(seed)
    dark, mid, light, hi = (26, 74, 46, 255), (46, 112, 60, 255), (82, 152, 74, 255), (150, 200, 104, 255)
    d.ellipse((4, h - 8, w - 4, h - 2), fill=(18, 46, 34, 90))
    clumps = int(3 + rnd() * 2)
    for i in range(clumps):
        bx = 5 + (w - 10) * (i + 0.5) / clumps + (rnd() - 0.5) * 3
        by = h - 4
        for blade in range(4):
            dx = (blade - 1.5) * 4 + (rnd() - 0.5) * 2
            bh = 14 + rnd() * 14
            tipx = bx + dx * 1.4 + (rnd() - 0.5) * 4
            tipy = by - bh
            col = [dark, mid, light, hi][blade % 4]
            d.line([(bx + dx * 0.4, by), ((bx + dx + tipx) / 2, (by + tipy) / 2), (tipx, tipy)], fill=col, width=2)
        d.line([(bx - 4, by), (bx, by - 6), (bx + 4, by)], fill=dark, width=2)
    return img


def make_fern(seed: int = 1) -> Image.Image:
    w, h = 40, 32
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    rnd = _rng(seed)
    dark, mid, light = (24, 68, 44, 255), (44, 104, 58, 255), (84, 146, 78, 255)
    d.ellipse((8, h - 8, w - 8, h - 2), fill=(16, 42, 30, 80))
    for frond in range(5):
        ang = -math.pi / 2 + (frond - 2) * 0.42 + (rnd() - 0.5) * 0.12
        length = 18 + rnd() * 6
        bx, by = w / 2, h - 4
        pts = []
        for t in range(1, 6):
            r = length * t / 5
            sway = math.sin(t * 0.7) * 2
            pts.append((bx + math.cos(ang) * r + sway * (1 if frond > 2 else -1), by + math.sin(ang) * r))
        d.line([(bx, by)] + pts, fill=dark, width=2)
        col = light if frond in (1, 2) else mid
        for px, py in pts:
            d.rectangle((px - 3, py - 1, px - 1, py + 1), fill=col)
            d.rectangle((px + 1, py - 1, px + 3, py + 1), fill=col)
        d.rectangle((pts[-1][0] - 1, pts[-1][1] - 2, pts[-1][0] + 1, pts[-1][1]), fill=col)
    return img


def make_mushroom() -> Image.Image:
    w, h = 32, 32
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.ellipse((5, h - 7, w - 5, h - 1), fill=(20, 28, 22, 70))
    # Big mushroom
    d.rectangle((13, 16, 19, 26), fill=(224, 210, 178, 255))
    d.rectangle((13, 16, 14, 26), fill=(176, 160, 128, 255))
    d.ellipse((6, 6, 26, 20), fill=(164, 42, 38, 255))
    d.ellipse((8, 5, 24, 17), fill=(214, 64, 48, 255))
    d.ellipse((9, 7, 15, 12), fill=(244, 238, 214, 255))
    d.ellipse((17, 9, 21, 13), fill=(244, 238, 214, 255))
    d.rectangle((14, 19, 18, 21), fill=(196, 182, 152, 255))
    # Small mushroom
    d.rectangle((25, 22, 28, 28), fill=(216, 202, 170, 255))
    d.ellipse((21, 17, 30, 24), fill=(200, 92, 48, 255))
    d.ellipse((23, 16, 29, 21), fill=(238, 146, 72, 255))
    d.point((25, 18), fill=(250, 240, 210, 255))
    return img


def make_grass_tuft() -> Image.Image:
    w, h = 24, 18
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    for bx, col in [(7, (52, 118, 62, 255)), (12, (78, 148, 72, 255)), (16, (116, 178, 92, 255))]:
        d.line([(bx - 2, h - 3), (bx, 5), (bx + 1, h - 3)], fill=col, width=2)
    d.line([(3, h - 3), (6, 9), (9, h - 3)], fill=(36, 90, 52, 255), width=2)
    d.line([(15, h - 3), (19, 8), (21, h - 3)], fill=(52, 118, 62, 255), width=2)
    return img


def make_lava_crack(seed: int = 1) -> Image.Image:
    w = h = 32
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    rnd = _rng(seed)
    def jag(x0: float, y0: float, x1: float, y1: float) -> list[tuple[int, int]]:
        pts = [(int(x0), int(y0))]
        steps = 5
        for i in range(1, steps + 1):
            t = i / steps
            x = x0 + (x1 - x0) * t + (rnd() - 0.5) * 5
            y = y0 + (y1 - y0) * t + (rnd() - 0.5) * 5
            pts.append((max(2, min(w - 3, int(x))), max(2, min(h - 3, int(y)))))
        return pts
    main = jag(4 + rnd() * 4, 4 + rnd() * 4, 22 + rnd() * 6, 22 + rnd() * 6)
    branch = jag(main[2][0], main[2][1], 26, main[2][1] + 2 + rnd() * 5)
    for pts in (main, branch):
        d.line(pts, fill=(58, 22, 16, 230), width=5, joint="curve")
    for pts in (main, branch):
        d.line(pts, fill=(204, 64, 18, 245), width=3, joint="curve")
    d.line(main, fill=(255, 162, 44, 255), width=1, joint="curve")
    for px, py in main[1:-1:2] + branch[1:-1:2]:
        d.point((px, py - 1), fill=(255, 226, 132, 255))
    return img


def make_ruin_arch() -> Image.Image:
    """Complete overgrown stone arch with two pillars (ruins landmark)."""
    w, h = 112, 96
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    stone, dark, light, moss = (128, 128, 118, 255), (80, 82, 78, 255), (176, 176, 156, 255), (86, 132, 76, 255)
    d.ellipse((10, h - 16, w - 10, h - 4), fill=(20, 24, 24, 80))
    # Pillars
    for x in (20, 76):
        d.rectangle((x, 34, x + 16, h - 10), fill=stone)
        d.rectangle((x, 34, x + 4, h - 10), fill=light)
        d.rectangle((x + 12, 34, x + 16, h - 10), fill=dark)
        for y in range(42, h - 12, 14):
            d.line((x, y, x + 16, y), fill=dark, width=2)
        d.rectangle((x - 4, h - 16, x + 20, h - 8), fill=dark)
        d.rectangle((x - 2, h - 16, x + 18, h - 12), fill=light)
        d.rectangle((x - 3, 30, x + 19, 36), fill=light)
    # Arch
    d.pieslice((14, 8, 98, 76), 182, 358, fill=stone)
    d.pieslice((22, 16, 90, 72), 182, 358, fill=(0, 0, 0, 0))
    d.arc((14, 8, 98, 76), 182, 358, fill=light, width=3)
    d.arc((20, 12, 96, 74), 190, 350, fill=dark, width=2)
    for x, y in [(22, 26), (36, 14), (54, 10), (72, 16), (88, 30), (28, 44), (84, 44)]:
        d.rectangle((x, y, x + 4, y + 3), fill=moss)
    # Crack
    d.line([(52, 12), (56, 24), (52, 34)], fill=dark, width=2)
    return img


def make_boat() -> Image.Image:
    W, H = 80, 48
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # hull
    d.polygon([(6, 32), (70, 32), (62, 44), (14, 44)], fill=(248, 246, 238, 255))
    d.rectangle((10, 28, 68, 34), fill=(198, 76, 62, 255))
    d.polygon([(10, 34), (66, 34), (62, 40), (14, 40)], fill=(44, 82, 136, 255))
    d.rectangle((14, 42, 62, 45), fill=(206, 198, 180, 255))
    # cabin
    d.rectangle((26, 18, 52, 30), fill=(244, 242, 234, 255))
    d.rectangle((24, 15, 54, 19), fill=(206, 82, 64, 255))
    for x in (30, 38, 46):
        d.rectangle((x, 21, x + 4, 26), fill=(104, 186, 224, 255))
    # funnel
    d.rectangle((42, 7, 49, 16), fill=(58, 68, 84, 255))
    d.rectangle((42, 7, 49, 9), fill=(242, 192, 68, 255))
    # mast and flag
    d.line((18, 8, 18, 32), fill=(112, 78, 44, 255), width=2)
    d.polygon([(19, 9), (31, 13), (19, 17)], fill=(242, 192, 68, 255))
    # water foam at bow
    for x, y in [(4, 38), (8, 42), (70, 39), (66, 44), (2, 44), (72, 44)]:
        d.rectangle((x, y, x + 5, y + 1), fill=(224, 246, 255, 230))
    return img


def make_lighthouse() -> Image.Image:
    W, H = 48, 148
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # base rock
    d.rectangle((4, 134, 44, 144), fill=(82, 86, 94, 255))
    d.rectangle((6, 130, 42, 138), fill=(116, 120, 126, 255))
    # tower (slightly tapered)
    for y in range(42, 132):
        t = (y - 42) / 90.0
        half = int(12 + t * 5)
        cx = 24
        col = (244, 240, 230, 255) if (y // 18) % 2 == 0 else (212, 84, 66, 255)
        d.rectangle((cx - half, y, cx + half, y), fill=col)
        d.point((cx - half, y), fill=(60, 52, 52, 255))
        if t > 0.15 and (y % 24 == 0):
            d.rectangle((cx - 3, y, cx + 3, y + 6), fill=(104, 156, 190, 255))
    # gallery
    d.rectangle((12, 36, 36, 42), fill=(54, 62, 78, 255))
    d.rectangle((14, 40, 34, 47), fill=(132, 140, 152, 255))
    # lantern room
    d.rectangle((17, 20, 31, 36), fill=(255, 228, 128, 255))
    d.rectangle((19, 22, 29, 34), fill=(255, 246, 182, 255))
    d.line((24, 20, 24, 36), fill=(80, 76, 80, 255), width=2)
    d.rectangle((15, 16, 33, 20), fill=(62, 70, 86, 255))
    d.polygon([(14, 16), (24, 4), (34, 16)], fill=(196, 72, 62, 255))
    d.rectangle((23, 1, 25, 5), fill=(62, 70, 86, 255))
    # door
    d.rectangle((20, 118, 28, 132), fill=(72, 54, 44, 255))
    d.rectangle((21, 119, 27, 126), fill=(112, 82, 58, 255))
    return img


def make_fountain() -> Image.Image:
    W, H = 64, 64
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # shadow/pool rim
    d.ellipse((4, 38, 60, 60), fill=(70, 76, 86, 255))
    d.ellipse((7, 40, 57, 57), fill=(156, 164, 174, 255))
    d.ellipse((11, 42, 53, 54), fill=(58, 132, 190, 255))
    d.ellipse((14, 44, 50, 52), fill=(96, 178, 226, 255))
    for x, y in [(20, 46), (34, 48), (42, 45), (27, 50)]:
        d.rectangle((x, y, x + 4, y + 1), fill=(214, 242, 255, 255))
    # central pillar
    d.rectangle((27, 22, 37, 42), fill=(180, 186, 192, 255))
    d.rectangle((29, 22, 33, 42), fill=(224, 226, 228, 255))
    d.ellipse((22, 18, 42, 28), fill=(160, 166, 176, 255))
    d.ellipse((25, 20, 39, 26), fill=(104, 184, 230, 255))
    d.rectangle((30, 8, 34, 22), fill=(206, 212, 216, 255))
    d.ellipse((27, 4, 37, 12), fill=(236, 240, 244, 255))
    # splashing drops
    for x, y in [(18, 30), (46, 32), (16, 40), (47, 40), (24, 14), (41, 15)]:
        d.rectangle((x, y, x + 2, y + 3), fill=(184, 230, 252, 255))
    return img


def make_pylon() -> Image.Image:
    W, H = 32, 84
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # concrete foot
    d.rectangle((7, 76, 25, 82), fill=(120, 126, 132, 255))
    # lattice body
    for y in range(14, 78, 8):
        t = (y - 14) / 64.0
        half = int(10 - t * 5)
        d.line((16 - half, y, 16 + half, y), fill=(68, 78, 92, 255), width=2)
        d.line((16 - half, y, 16 + half - 2, y + 8), fill=(92, 104, 116, 255), width=1)
        d.line((16 + half, y, 16 - half + 2, y + 8), fill=(92, 104, 116, 255), width=1)
    d.line((9, 14, 8, 78), fill=(56, 66, 78, 255), width=2)
    d.line((23, 14, 24, 78), fill=(56, 66, 78, 255), width=2)
    # cross arms
    d.rectangle((2, 14, 30, 17), fill=(74, 84, 98, 255))
    d.rectangle((5, 22, 27, 25), fill=(74, 84, 98, 255))
    # insulators
    for x in (4, 11, 20, 27):
        d.rectangle((x, 10, x + 2, 14), fill=(218, 224, 228, 255))
        d.rectangle((x, 15, x + 2, 17), fill=(238, 192, 60, 255))
    # transformer coil
    d.rectangle((11, 48, 21, 62), fill=(62, 72, 84, 255))
    for y in (50, 53, 56, 59):
        d.rectangle((12, y, 20, y + 2), fill=(236, 186, 58, 255))
    d.rectangle((15, 42, 17, 48), fill=(198, 204, 208, 255))
    # spark
    for x, y in [(14, 34), (16, 36), (15, 39), (18, 33)]:
        d.rectangle((x, y, x + 2, y + 2), fill=(255, 246, 170, 255))
    return img


def make_crystal() -> Image.Image:
    W, H = 32, 48
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    shards = [
        ((16, 4, 22, 22, 19, 44, 10, 44, 11, 22), (150, 222, 248, 255), (92, 170, 224, 255), (222, 250, 255, 255)),
        ((7, 20, 12, 12, 16, 44, 5, 44), (122, 186, 236, 255), (80, 126, 210, 255), (196, 238, 255, 255)),
        ((24, 18, 29, 22, 28, 44, 20, 44), (174, 150, 246, 255), (118, 96, 210, 255), (228, 218, 255, 255)),
    ]
    for poly, col, shade, hi in shards:
        d.polygon(poly, fill=col)
        x = poly[0]
        d.line((x, poly[1], poly[6], poly[7]), fill=shade, width=2)
        d.line((x + 2, poly[1] + 4, x + 1, poly[7] - 4), fill=hi, width=1)
    return img


def make_cactus() -> Image.Image:
    W, H = 32, 48
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    green = (74, 148, 78, 255)
    dark = (46, 104, 58, 255)
    light = (132, 196, 112, 255)
    d.rectangle((13, 8, 21, 44), fill=green)
    d.rectangle((13, 8, 15, 44), fill=dark)
    d.rectangle((15, 10, 17, 42), fill=light)
    d.rectangle((6, 20, 11, 24), fill=green)
    d.rectangle((6, 16, 10, 24), fill=dark)
    d.rectangle((6, 12, 10, 24), fill=green)
    d.rectangle((23, 26, 27, 30), fill=green)
    d.rectangle((23, 18, 27, 30), fill=green)
    d.rectangle((25, 20, 27, 30), fill=dark)
    d.rectangle((10, 40, 24, 44), fill=(156, 118, 66, 255))
    # spines
    for x, y in [(10, 14), (24, 12), (4, 10), (29, 18), (22, 34), (9, 28), (18, 6)]:
        d.point((x, y), fill=(230, 228, 160, 255))
    return img


def make_ice_floe() -> Image.Image:
    W, H = 52, 32
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.polygon([(6, 16), (13, 6), (36, 4), (46, 13), (43, 25), (20, 28), (8, 24)], fill=(206, 236, 250, 255))
    d.polygon([(9, 15), (15, 8), (35, 6), (42, 13), (39, 21), (20, 24), (11, 21)], fill=(236, 248, 255, 255))
    d.line((14, 10, 34, 8), fill=(255, 255, 255, 255), width=2)
    d.line((17, 18, 31, 16), fill=(170, 216, 242, 255), width=2)
    return img


def make_crate() -> Image.Image:
    W, H = 32, 32
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rectangle((4, 8, 28, 28), fill=(126, 88, 48, 255))
    d.rectangle((6, 10, 26, 26), fill=(172, 126, 72, 255))
    d.line((6, 10, 26, 26), fill=(104, 70, 38, 255), width=2)
    d.line((26, 10, 6, 26), fill=(104, 70, 38, 255), width=2)
    d.rectangle((4, 8, 28, 10), fill=(202, 158, 98, 255))
    d.rectangle((4, 26, 28, 28), fill=(92, 62, 34, 255))
    return img


def make_shadow_sprites() -> dict[str, Image.Image]:
    return {}


# ---------------------------------------------------------------------------
# Atlas assembly
# ---------------------------------------------------------------------------


def build_frames() -> dict[str, Image.Image]:
    frames: dict[str, Image.Image] = {}

    def add(name: str, img: Image.Image) -> None:
        frames[name] = img.convert("RGBA")

    def add_variants(prefix: str, variants: list[Image.Image]) -> None:
        for i, tile in enumerate(variants[:4]):
            add(f"{prefix}{i}", tile)

    # ---- Ground tiles -----------------------------------------------------
    # Every ground frame uses flipped copies of one seamless base tile, so a
    # field never shows a patchwork of different 32 px squares.
    def flip4(tile: Image.Image) -> list[Image.Image]:
        return [
            tile,
            tile.transpose(Image.Transpose.FLIP_LEFT_RIGHT),
            tile.transpose(Image.Transpose.FLIP_TOP_BOTTOM),
            tile.transpose(Image.Transpose.ROTATE_180),
        ]

    grass_base = block("Outdoor.png", 1, 1)
    add_variants("grass", flip4(grass_base))
    add_variants("meadow", flip4(tint(grass_base, (1.04, 1.02, 0.93))))
    add_variants("forest", flip4(ramp_range(
        grass_base,
        [(22, 58, 40), (36, 80, 48), (52, 102, 58), (76, 128, 72), (108, 152, 86)],
        0.70, 0.82,
    )))
    add_variants("garden", flip4(tint(grass_base, (0.98, 1.08, 0.86))))
    add_variants("town", flip4(tint(grass_base, (1.02, 1.01, 0.95))))
    add_variants("autumn", flip4(ramp_range(
        grass_base, [(92, 54, 24), (154, 86, 30), (208, 128, 38), (238, 172, 58), (250, 220, 118)], 0.70, 0.82,
    )))
    add_variants("swamp", flip4(ramp_range(
        grass_base, [(26, 38, 30), (44, 62, 40), (68, 88, 52), (98, 114, 68), (132, 144, 92)], 0.70, 0.82,
    )))
    add_variants("volcanic", flip4(ramp_range(
        grass_base, [(28, 22, 24), (44, 34, 36), (66, 50, 48), (96, 72, 62), (134, 100, 82)], 0.70, 0.82,
    )))
    add_variants("graveyard", flip4(ramp_range(
        grass_base, [(26, 28, 42), (48, 46, 64), (78, 72, 96), (112, 104, 132), (152, 146, 172)], 0.70, 0.82,
    )))
    add_variants("powerplant", flip4(ramp_range(
        grass_base, [(38, 44, 52), (66, 76, 84), (100, 112, 118), (140, 152, 156), (182, 194, 194)], 0.70, 0.82,
    )))
    add_variants("mountain", flip4(ramp_range(
        grass_base, [(64, 60, 54), (92, 86, 76), (126, 118, 104), (160, 150, 132), (196, 186, 164)], 0.70, 0.82,
    )))

    winter_base = block("Outdoor_winter.png", 1, 1)
    add_variants("snow", flip4(ramp_range(
        winter_base, [(106, 132, 162), (146, 172, 198), (190, 212, 232), (228, 242, 252), (255, 255, 255)], 0.70, 0.86,
    )))
    cloud_tile = make_cloud_ground_tile()
    add_variants("sky", flip4(cloud_tile))
    add_variants("cloud", flip4(cloud_tile))

    # Pkmn Black/White water and sand ground textures (one seamless base tile each).
    bw_water_32 = pixels_crop("PkmnBlackWhiteSet.png", 0, 0, 32, 32)
    bw_sand_32 = pixels_crop("PkmnBlackWhiteSet.png", 112, 16, 32, 32)
    add_variants("water", flip4(ramp_range(bw_water_32, [(32, 126, 164), (46, 156, 188), (66, 186, 210), (104, 214, 232), (178, 238, 248)], 0.60, 0.76)))
    add_variants("sea", flip4(ramp_range(bw_water_32, [(22, 68, 142), (34, 102, 188), (50, 140, 216), (88, 182, 236), (172, 226, 250)], 0.60, 0.76)))
    add_variants("swamp_water", flip4(ramp_range(bw_water_32, [(16, 28, 24), (30, 48, 34), (48, 68, 42), (74, 92, 54), (112, 126, 82)], 0.60, 0.76)))
    add_variants("lava", flip4(ramp_range(bw_water_32, [(70, 14, 8), (150, 34, 10), (232, 82, 16), (255, 156, 40), (255, 238, 164)], 0.61, 0.74)))
    add_variants("ice", flip4(ramp_range(bw_water_32, [(98, 146, 188), (146, 190, 224), (200, 230, 246), (234, 248, 255), (255, 255, 255)], 0.60, 0.76)))
    add_variants("sand", flip4(bw_sand_32))
    add_variants("beach", flip4(tint(bw_sand_32, (1.05, 1.02, 0.96))))
    add_variants("desert", flip4(ramp_range(bw_sand_32, [(120, 74, 34), (168, 112, 54), (206, 154, 82), (232, 188, 112), (250, 222, 166)], 0.52, 0.66)))
    add_variants("path", flip4(ramp_range(bw_sand_32, [(106, 82, 52), (146, 114, 72), (184, 148, 96), (214, 182, 128), (236, 214, 166)], 0.52, 0.66)))

    # Wooden dock planks built over the sand texture.
    wood_base = ramp_range(bw_sand_32, [(70, 44, 24), (108, 72, 38), (150, 106, 56), (192, 150, 88), (228, 194, 132)], 0.52, 0.66)
    add_variants("wood", flip4(wood_base))
    for i in range(4):
        t = frames[f"wood{i}"].copy()
        d = ImageDraw.Draw(t)
        for y in (7, 15, 23, 31):
            d.line((0, y, 31, y), fill=(86, 56, 30, 150))
            d.line((0, y + 1, 31, y + 1), fill=(206, 164, 104, 110))
        seam = 6 + i * 6
        for y in range(0, 32, 8):
            d.line((seam, y, seam, y + 6), fill=(86, 56, 30, 140))
        frames[f"wood{i}"] = t

    cave_base = block("Caves.png", 32, 1)
    add_variants("cobble", flip4(make_cobble_tile()))
    add_variants("ruins", flip4(make_ruins_tile()))
    add_variants("graveyard_stone", flip4(tint(cave_base, (0.62, 0.64, 0.78))))
    cave_tint = tint(cave_base, (0.52, 0.56, 0.72))
    add_variants("cave", flip4(cave_tint))
    add_variants("cave_wall", flip4(tint(cave_base, (0.24, 0.26, 0.38))))

    # ---- Shore and cloud edge overlays -----------------------------------
    def make_edge(color, hi, glint, shape: int) -> Image.Image:
        tile = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
        d = ImageDraw.Draw(tile)
        if shape == 0:
            # soft water foam: thin, broken and semi-transparent.
            d.rectangle((0, 0, 31, 1), fill=color)
            for x in range(2, 32, 9):
                d.rectangle((x, 1, x + 4, 2), fill=hi)
                d.rectangle((x + 2, 3, x + 4, 3), fill=glint)
            for x in range(6, 32, 10):
                d.point((x, 4), fill=hi)
        elif shape == 1:
            # lava edge: thin, warm and soft instead of a hard neon outline.
            d.rectangle((0, 0, 31, 1), fill=color)
            for x in range(1, 32, 7):
                d.rectangle((x, 2, x + 3, 2), fill=hi)
                d.point((x + 4, 3), fill=glint)
        else:
            # soft fluffy cloud rim: puffs across the border, fading inward.
            d.rectangle((0, 0, 31, 2), fill=(238, 248, 255, 200))
            for x in range(2, 34, 8):
                d.ellipse((x - 5, 0, x + 5, 8), fill=(220, 238, 252, 150))
                d.ellipse((x - 4, 0, x + 4, 6), fill=(250, 253, 255, 235))
                d.ellipse((x - 2, 1, x + 2, 4), fill=(255, 255, 255, 255))
            d.rectangle((0, 6, 31, 7), fill=(230, 244, 255, 80))
        return tile

    def rotated_edges(prefix: str, top: Image.Image) -> None:
        add(f"{prefix}_n", top)
        add(f"{prefix}_e", top.transpose(Image.Transpose.ROTATE_270))
        add(f"{prefix}_s", top.transpose(Image.Transpose.ROTATE_180))
        add(f"{prefix}_w", top.transpose(Image.Transpose.ROTATE_90))

    rotated_edges("foam", make_edge((198, 232, 248, 205), (244, 251, 255, 220), (170, 220, 242, 160), 0))
    rotated_edges("lava_edge", make_edge((212, 92, 24, 215), (248, 146, 40, 225), (255, 198, 84, 190), 1))
    rotated_edges("cloud_edge", make_edge((240, 249, 255, 230), (255, 255, 255, 250), (206, 232, 250, 200), 2))

    # ---- Trees and plants (tileset sprites, cleaned of placeholder X) -----
    round_big = clean_tree("Outside.png", 58, 0, 3, 6)
    round_small = clean_tree("Outside.png", 60, 3, 3, 4)
    yellow_big = clean_tree("Outside.png", 64, 0, 3, 6)
    yellow_small = clean_tree("Outside.png", 66, 3, 3, 4)
    pine = clean_tree("Outside.png", 52, 0, 2, 3)
    pine_small = clean_tree("Outside.png", 55, 0, 3, 3)
    jungle = clean_tree("Outside.png", 70, 0, 3, 6)
    jungle2 = clean_tree("Outside.png", 70, 3, 3, 6)

    add("round_tree_big", round_big)
    add("round_tree_small", round_small)
    add("yellow_tree_big", yellow_big)
    add("yellow_tree_small", yellow_small)
    add("pine", pine)
    add("pine_small", pine_small)
    add("jungle_tree", jungle)
    add("jungle_tree2", jungle2)
    add("snow_tree_big", foliage_recolor(round_big, SNOW_STOPS))
    add("snow_tree_small", foliage_recolor(round_small, SNOW_STOPS))
    add("snow_pine", foliage_recolor(pine, SNOW_STOPS))
    add("snow_pine_small", foliage_recolor(pine_small, SNOW_STOPS))
    add("autumn_tree_big", foliage_recolor(round_big, AUTUMN_STOPS))
    add("autumn_tree_small", foliage_recolor(round_small, AUTUMN_STOPS))
    add("dead_tree_big", foliage_recolor(round_big, DEAD_STOPS))
    add("dead_tree_small", foliage_recolor(round_small, DEAD_STOPS))
    add("dead_pine", foliage_recolor(pine, DEAD_STOPS))
    add("char_tree_big", foliage_recolor(round_big, CHAR_STOPS))
    add("char_tree_small", foliage_recolor(round_small, CHAR_STOPS))
    add("char_pine", foliage_recolor(pine, CHAR_STOPS))

    add("bush", block("Outside.png", 59, 3, 1, 1))
    add("flowers_big", block("Outdoor.png", 10, 4, 3, 2))
    add("flowers_small", block("Outdoor.png", 12, 5, 3, 1))

    # Tall grass, ferns, tufts and mushrooms give forests and meadows a real floor.
    add("tall_grass_a", make_tall_grass(1, 32, 36))
    add("tall_grass_b", make_tall_grass(7, 32, 32))
    add("tall_grass_c", make_tall_grass(13, 32, 38))
    add("fern_a", make_fern(3))
    add("fern_b", make_fern(9))
    add("mushroom", make_mushroom())
    add("grass_tuft", make_grass_tuft())

    # ---- Rocks, hills, mountains -----------------------------------------
    # Complete rounded boulders and crags: every sprite has transparent edges
    # on all sides, so no boulder or mountain is ever cut in half.
    add("boulder_a", block("Caves.png", 22, 6, 1, 1))
    add("boulder_pile", block("Caves.png", 22, 5, 1, 1))
    add("stalagmite", make_stalagmite(ROCK_GRAY))
    add("boulder_brown", make_boulder(88, 72, ROCK_BROWN, 11))
    add("boulder_brown_b", make_boulder(68, 56, ROCK_BROWN, 23))
    add("spire_brown", make_rock_spire(64, 108, ROCK_BROWN, 31))
    add("boulder_gray", make_boulder(88, 72, ROCK_GRAY, 41))
    add("boulder_gray_b", make_boulder(68, 56, ROCK_GRAY, 53))
    add("spire_gray", make_rock_spire(64, 108, ROCK_GRAY, 61))
    add("boulder_snow", make_boulder(88, 72, ROCK_GRAY, 71, cap="snow"))
    add("boulder_snow_b", make_boulder(68, 56, ROCK_GRAY, 73, cap="snow"))
    add("spire_snow", make_rock_spire(64, 108, ROCK_GRAY, 79, cap="snow"))
    add("boulder_moss", make_boulder(88, 72, ROCK_BROWN, 83, cap="moss"))
    add("boulder_moss_b", make_boulder(68, 56, ROCK_BROWN, 89, cap="moss"))
    add("spire_moss", make_rock_spire(64, 108, ROCK_BROWN, 97, cap="moss"))
    add("boulder_dark", make_boulder(88, 72, ROCK_DARK, 101))
    add("boulder_dark_b", make_boulder(68, 56, ROCK_DARK, 103))
    add("spire_dark", make_rock_spire(64, 108, ROCK_DARK, 107))
    add("dark_rock_a", tint(frames["boulder_a"], (0.48, 0.4, 0.42)))
    add("dark_pile", tint(frames["boulder_pile"], (0.5, 0.42, 0.42)))
    add("cactus", make_cactus())
    add("crystal", make_crystal())
    add("ice_floe", make_ice_floe())
    add("volcano", make_volcano())
    add("lava_crack_a", make_lava_crack(5))
    add("lava_crack_b", make_lava_crack(17))
    add("lava_pool_a", make_pool_sprite(104, 64, "lava"))
    add("lava_pool_b", make_pool_sprite(72, 48, "lava"))
    add("cave_pool", make_pool_sprite(104, 56, "water"))
    add("cloud_big", make_cloud(128, 56, 3))
    add("cloud_small", make_cloud(88, 40, 11))
    add("cloud_tiny", make_cloud(56, 28, 23))

    # ---- Buildings and landmarks -----------------------------------------
    add("house_blue", block("Outdoor.png", 12, 1, 4, 7))
    add("ruin_arch", make_ruin_arch())
    add("pillar_ruin", make_ruin_pillar(44, 92))
    add("pillar_base", make_pillar_base(56, 28))
    add("ruin_floor", make_ruin_floor())
    add("grave_statue", block("Graveyard tower interior.PNG", 0, 4, 1, 3))
    add("grave_stone_a", block("Graveyard tower interior.PNG", 1, 5, 1, 2))
    add("grave_stone_b", block("Graveyard tower interior.PNG", 1, 6, 1, 2))
    add("grave_mansion", block("Graveyard tower interior.PNG", 12, 3, 4, 6))
    add("garden_pad", block("Graveyard tower interior.PNG", 7, 0, 3, 3))

    # Town buildings from Outside.png (native 16 px houses 334-392, 967-979).
    def bld(x: int, y: int, w: int, h: int) -> Image.Image:
        return pixels_crop("Outside.png", x, y, w, h)

    add("bld_green", bld(0, 334 * 16, 160, 8 * 16))
    add("bld_blue", bld(0, 342 * 16, 160, 8 * 16))
    add("bld_mart", bld(0, 350 * 16, 160, 8 * 16))
    add("bld_dark", bld(0, 358 * 16, 160, 8 * 16))
    add("bld_purple", bld(96, 366 * 16, 128, 8 * 16))
    add("bld_orange", bld(0, 384 * 16, 160, 10 * 16))
    add("bld_glass", bld(0, 374 * 16, 160, 8 * 16))

    # ---- Hand-drawn palette-matching landmarks ---------------------------
    add("boat", make_boat())
    add("lighthouse", make_lighthouse())
    add("fountain", make_fountain())
    add("pylon", make_pylon())
    add("crate", make_crate())

    return frames


def pack_frames(frames: dict[str, Image.Image]) -> tuple[Image.Image, dict[str, list[int]]]:
    max_width = 1024
    padding = 2
    order = sorted(frames.items(), key=lambda kv: (-kv[1].height, -kv[1].width, kv[0]))
    x = padding
    y = padding
    row_h = 0
    placed: list[tuple[str, Image.Image, int, int]] = []
    width_used = 0
    for name, img in order:
        if x + img.width + padding > max_width:
            x = padding
            y += row_h + padding
            row_h = 0
        placed.append((name, img, x, y))
        x += img.width + padding
        row_h = max(row_h, img.height)
        width_used = max(width_used, x)
    height = y + row_h + padding
    # Round atlas width up to a power of two friendly size.
    atlas_w = 1024
    atlas = Image.new("RGBA", (atlas_w, height), (0, 0, 0, 0))
    meta: dict[str, list[int]] = {}
    for name, img, px, py in placed:
        atlas.alpha_composite(img, (px, py))
        meta[name] = [px, py, img.width, img.height]
    return atlas, meta


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--tilesets", type=Path, default=DEFAULT_TILESETS)
    args = parser.parse_args()
    global _tilesets
    _tilesets = args.tilesets
    if not _tilesets.exists():
        raise SystemExit(f"Tileset folder not found: {_tilesets}")

    frames = build_frames()
    atlas, meta = pack_frames(frames)
    OUT_IMAGE.parent.mkdir(parents=True, exist_ok=True)
    OUT_META.parent.mkdir(parents=True, exist_ok=True)
    atlas.save(OUT_IMAGE, optimize=True)
    OUT_META.write_text(
        json.dumps(
            {
                "version": 1,
                "source": "Pokémon Essentials tilesets (Outdoor, Outside, Caves, PkmnBlackWhiteSet, Ruins, Graveyard)",
                "generatedBy": "scripts/build_world_atlas.py",
                "frames": meta,
            },
            ensure_ascii=False,
            separators=(",", ":"),
        )
        + "\n",
        encoding="utf-8",
    )

    # Small contact sheet in the system temp folder for visual review.
    preview = Image.new("RGBA", (atlas.width, atlas.height), (40, 40, 50, 255))
    preview.alpha_composite(atlas)
    preview.convert("RGB").save("/tmp/sprite_world_atlas_preview.jpg", quality=88)

    print(f"Wrote {OUT_IMAGE} ({atlas.width}x{atlas.height}, {len(frames)} frames)")
    print(f"Wrote {OUT_META}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
