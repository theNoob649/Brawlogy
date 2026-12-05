"""Draw Brawlogy's icons: favicon.ico, icon.svg, PNG app icons.

    python tools/make_icons.py [out_dir]

The icon is a pixel crystal orb with a pink spark, on a gold stand, on a
dark tile. Each size is drawn on its own pixel grid, so small sizes stay
crisp instead of being shrunk from a big one.
"""
import math
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "brawlogy" / "static" / "img"

TILE, EDGE = (26, 18, 34, 255), (74, 53, 96, 255)
OUTLINE = (13, 6, 19, 255)
GLOW = (78, 32, 120, 255)
ORB, ORB_D, ORB_L = (178, 60, 255, 255), (112, 26, 196, 255), (231, 198, 255, 255)
WHITE, PINK = (255, 255, 255, 255), (255, 62, 181, 255)
GOLD, GOLD_D = (255, 212, 71, 255), (196, 144, 26, 255)
CLEAR = (0, 0, 0, 0)


def grid(n, tile=True):
    """Return an n x n list of RGBA tuples."""
    g = [[CLEAR] * n for _ in range(n)]
    if tile:
        rad = max(2, n // 6)
        for y in range(n):
            for x in range(n):
                dx = max(rad - x, x - (n - 1 - rad), 0)
                dy = max(rad - y, y - (n - 1 - rad), 0)
                d = math.hypot(dx, dy)
                if d <= rad:
                    g[y][x] = EDGE if d > rad - 1 or x in (0, n - 1) and dy == 0 or y in (0, n - 1) and dx == 0 else TILE
    cx, cy, r = (n - 1) / 2, n * 0.42, n * 0.29
    orb = set()
    for y in range(n):
        for x in range(n):
            dx, dy = x - cx, y - cy
            d = math.hypot(dx, dy)
            if d <= r:
                orb.add((x, y))
                col = ORB
                if dx * 0.7 + dy * 0.7 > r * 0.42:
                    col = ORB_D
                hx, hy = dx + r * 0.38, dy + r * 0.38
                if math.hypot(hx, hy) < r * 0.34:
                    col = WHITE if math.hypot(hx, hy) < r * 0.18 else ORB_L
                g[y][x] = col
    # the stand
    top, bottom = int(cy + r) + 1, int(n * 0.86)
    stand = set()
    for y in range(top, bottom + 1):
        k = (y - top) / max(1, bottom - top)
        half = r * (0.5 + 0.45 * k)
        for x in range(n):
            if abs(x - cx) <= half:
                stand.add((x, y))
                g[y][x] = GOLD_D if y == bottom or abs(x - cx) > half - 1 and n >= 32 else GOLD
    # pink spark inside the orb
    sx, sy = round(cx + r * 0.22), round(cy + r * 0.18)
    arm = max(1, round(r * 0.32))
    for i in range(-arm, arm + 1):
        for (x, y) in ((sx + i, sy), (sx, sy + i)):
            if (x, y) in orb:
                g[y][x] = PINK
    g[sy][sx] = WHITE
    # outline around orb and stand, then a soft glow ring
    solid = orb | stand
    ring = set()
    for (x, y) in solid:
        for ddx, ddy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            p = (x + ddx, y + ddy)
            if p not in solid and 0 <= p[0] < n and 0 <= p[1] < n:
                ring.add(p)
    for (x, y) in ring:
        g[y][x] = OUTLINE
    if n >= 32:
        for y in range(n):
            for x in range(n):
                if (x, y) in solid or (x, y) in ring:
                    continue
                d = math.hypot(x - cx, y - cy)
                if r + 1 < d <= r + 2.6 and g[y][x] == TILE:
                    g[y][x] = GLOW
    return g


def to_image(g, scale=1, pad=0, bg=None):
    n = len(g)
    img = Image.new("RGBA", (n, n))
    img.putdata([c for row in g for c in row])
    img = img.resize((n * scale, n * scale), Image.NEAREST)
    if pad or bg:
        out = Image.new("RGBA", (n * scale + 2 * pad, n * scale + 2 * pad), bg or CLEAR)
        out.alpha_composite(img, (pad, pad))
        img = out
    return img


def to_svg(g):
    n = len(g)
    by = {}
    for y, row in enumerate(g):
        x = 0
        while x < n:
            c = row[x]
            if c[3] == 0:
                x += 1
                continue
            x2 = x
            while x2 < n and row[x2] == c:
                x2 += 1
            by.setdefault("#%02x%02x%02x" % c[:3], []).append(f"M{x} {y}h{x2 - x}v1h-{x2 - x}z")
            x = x2
    paths = "".join(f'<path fill="{col}" d="{"".join(d)}"/>' for col, d in by.items())
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {n} {n}" shape-rendering="crispEdges">{paths}</svg>\n'


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    g16, g32, g48 = grid(16), grid(32), grid(48)
    ico = [to_image(g16), to_image(g32), to_image(g48)]
    ico[2].save(OUT / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)], append_images=ico[:2])
    (OUT / "icon.svg").write_text(to_svg(g32), encoding="utf-8")
    to_image(g32, scale=2).save(OUT / "favicon-64.png")
    # Apple and Android icons: full-bleed tile colour, art centred.
    to_image(grid(32, tile=False), scale=5, pad=10, bg=TILE).save(OUT / "apple-touch-icon.png")  # 180
    to_image(grid(32, tile=False), scale=5, pad=16, bg=TILE).save(OUT / "icon-192.png")          # 192
    to_image(grid(32, tile=False), scale=12, pad=64, bg=TILE).save(OUT / "icon-512.png")         # 512 (maskable-safe)
    print("icons written to", OUT)


if __name__ == "__main__":
    main()
