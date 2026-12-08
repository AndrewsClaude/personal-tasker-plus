"""One-shot generator for Tasker PWA icons (redraws public/icon.svg in Pillow).

Usage: py -3 scripts/gen-icons.py
Output: public/icon-192.png, public/icon-512.png, public/icon-maskable-512.png
"""
import os

from PIL import Image, ImageDraw

BG = "#2f4a38"
WHITE = "#ffffff"
GOLD = "#d9a441"
HERE = os.path.dirname(os.path.abspath(__file__))
PUBLIC = os.path.join(os.path.dirname(HERE), "public")


def draw_art(d: ImageDraw.ImageDraw, s: float, ox: float, oy: float) -> None:
    """Draw the T + check artwork. s = scale, (ox, oy) = origin offset."""

    def x(v: float) -> float:
        return ox + v * s

    def y(v: float) -> float:
        return oy + v * s

    # T shape: top bar (156,150)-(356,194), stem (202,150)-(254,362)
    d.rectangle([x(156), y(150), x(356), y(194)], fill=WHITE)
    d.rectangle([x(202), y(150), x(254), y(362)], fill=WHITE)
    # Gold circle with check
    d.ellipse([x(304), y(304), x(408), y(408)], fill=GOLD)
    d.line(
        [(x(336), y(336)), (x(350), y(350)), (x(376), y(320))],
        fill=BG,
        width=max(1, int(round(14 * s))),
        joint="curve",
    )


def make(size: int, path: str, maskable: bool = False) -> None:
    img = Image.new("RGBA", (size, size), BG)
    d = ImageDraw.Draw(img)
    if maskable:
        # Maskable safe zone: keep art inside ~66% centered circle.
        k = 0.62
        side = size * k
        ox = (size - side) / 2
        oy = (size - side) / 2 - size * 0.02
        d.rounded_rectangle([0, 0, size, size], radius=int(size * 112 / 512), fill=BG)
        draw_art(d, side / 512, ox, oy)
    else:
        d.rounded_rectangle([0, 0, size, size], radius=int(size * 112 / 512), fill=BG)
        draw_art(d, size / 512, 0, 0)
    img.convert("RGB").save(path, "PNG")
    print("wrote", path)


make(192, os.path.join(PUBLIC, "icon-192.png"))
make(512, os.path.join(PUBLIC, "icon-512.png"))
make(512, os.path.join(PUBLIC, "icon-maskable-512.png"), maskable=True)
