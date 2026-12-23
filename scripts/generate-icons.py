#!/usr/bin/env python3
"""Generates Sonatyr PNG and ICO desktop icons using Pillow (zero external binaries)."""

from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src-tauri" / "icons"
SIZE = 512


def render_master() -> Image.Image:
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Rounded obsidian studio badge
    pad = 24
    draw.rounded_rectangle(
        [pad, pad, SIZE - pad, SIZE - pad],
        radius=104,
        fill=(19, 23, 34, 255),
        outline=(51, 61, 84, 255),
        width=12,
    )

    # Inner soft violet glow
    glow = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([110, 90, 410, 390], fill=(139, 92, 246, 48))
    gd.ellipse([210, 140, 440, 360], fill=(34, 211, 238, 34))
    img = Image.alpha_composite(img, glow)
    draw = ImageDraw.Draw(img)

    # Subtle staff lines
    for y in (216, 264, 312):
        draw.line([(88, y), (424, y)], fill=(42, 51, 71, 255), width=8)

    # Waveform bars on left
    draw.rounded_rectangle([94, 282, 112, 332], radius=9, fill=(34, 211, 238, 200))
    draw.rounded_rectangle([94, 232, 112, 266], radius=9, fill=(34, 211, 238, 120))

    # Beamed eighth notes (violet stem + cyan secondary beam)
    violet = (139, 92, 246, 255)
    violet_bright = (167, 139, 250, 255)
    cyan = (34, 211, 238, 255)

    draw.line([(208, 334), (208, 158)], fill=violet_bright, width=30)
    draw.line([(360, 298), (360, 122)], fill=cyan, width=30)
    draw.line([(194, 160), (374, 118)], fill=violet_bright, width=36)
    draw.line([(202, 216), (366, 178)], fill=cyan, width=20)

    # Note heads
    draw.ellipse([122, 304, 224, 386], fill=violet)
    draw.ellipse([274, 268, 376, 350], fill=cyan)

    # Crisp corner caps on stems
    for x, y, c in ((208, 158, violet_bright), (360, 122, cyan)):
        draw.ellipse([x - 15, y - 15, x + 15, y + 15], fill=c)

    return img


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    master = render_master()
    targets = {
        "32x32.png": 32,
        "64x64.png": 64,
        "128x128.png": 128,
        "128x128@2x.png": 256,
        "icon.png": 512,
    }
    for name, px in targets.items():
        resized = master.resize((px, px), Image.Resampling.LANCZOS)
        resized.save(OUT / name, format="PNG")
    master.save(
        OUT / "icon.ico",
        format="ICO",
        sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    print(f"Generated icons in {OUT}")


if __name__ == "__main__":
    main()
