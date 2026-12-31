#!/usr/bin/env python3
"""Every picture of the logo, made from Launcher/build/logo.png (the art, black rings).

    python tools/build-logo.py        (needs Pillow and numpy)

The rings are black, so they'd vanish on a dark page. The pages get the logo
in two parts: logo-letter.png (the R and the red dots) and logo-rings.png,
used as a mask filled with the text's own color (.brand-logo in the
stylesheets), so the rings are white on dark looks and black on light ones.
Program icons can't do that and Windows shows them on anything: they have
white rings on a dark tile.

Launcher/build:                icon.ico, icon.png (app, installers, Linux), studio.ico (Radon Studio's shortcut, blue)
Launcher/renderer, site/public/img:  logo-letter.png, logo-rings.png and -small
Launcher/bootstrapper:         logo.png (that window is always white)
site/public:                   favicon.ico, icon-192.png, icon-512.png, apple-touch-icon.png
"""
import os

import numpy as np
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUILD = os.path.join(ROOT, 'Launcher', 'build')
SITE = os.path.join(ROOT, 'site', 'public')
ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256]
TILE_TOP, TILE_BOTTOM = (38, 30, 58), (17, 13, 28)
STUDIO_TOP, STUDIO_BOTTOM = (0, 116, 189), (0, 78, 134)


def square(image):
    image = image.crop(image.getchannel('A').getbbox())
    side = max(image.size)
    out = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    out.paste(image, ((side - image.width) // 2, (side - image.height) // 2))
    return out


def split(image):
    """(letter, rings): the rings over the letter give the art again."""
    pixels = np.asarray(image).astype(float)
    rgb, alpha = pixels[..., :3], pixels[..., 3] / 255
    value = rgb.max(-1)
    # The rings are mixed at their edges with the R's gradient, so how black a
    # pixel is gets measured against the R's own brightness on that line.
    letter = (alpha > .98) & (value > 90) & (rgb.min(-1) < 12) & (rgb[..., 0] < 200)
    base = np.full(image.height, 255.0)
    for y in range(image.height):
        row = value[y][letter[y]]
        if len(row) > 20:
            base[y] = np.median(row)
    black = np.clip(1 - value / base[:, None], 0, 1)
    black[black < .06] = 0
    rings = black * alpha
    rest = np.divide(alpha - rings, 1 - rings, out=np.zeros_like(alpha), where=rings < .999)
    color = np.divide(rgb, (1 - black)[..., None], out=np.zeros_like(rgb), where=(black < .999)[..., None])
    under = np.dstack([np.clip(color, 0, 255), rest * 255]).round().astype('uint8')
    mask = np.dstack([np.zeros_like(rings), rings * 255]).round().astype('uint8')
    return Image.fromarray(under, 'RGBA'), Image.fromarray(mask, 'LA')


def sized(image, side):
    return image.resize((side, side), Image.LANCZOS)


def with_rings(letter, rings, color):
    top = Image.new('RGBA', letter.size, color + (0,))
    top.putalpha(rings.getchannel('A'))
    return Image.alpha_composite(letter, top)


def tile(logo, side, inner, round_corners=True, top=TILE_TOP, bottom=TILE_BOTTOM):
    """The white-ringed logo on the dark tile, drawn 4 times as large."""
    big = side * 4
    fade = np.linspace(0, 1, big)[:, None, None] * np.subtract(bottom, top) + np.array(top)
    out = Image.fromarray(np.repeat(fade, big, 1).round().astype('uint8'), 'RGB').convert('RGBA')
    if round_corners:
        mask = Image.new('L', (big, big), 0)
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, big - 1, big - 1), radius=big // 5, fill=255)
        out.putalpha(mask)
    wide = round(big * inner)
    out.alpha_composite(sized(logo, wide), ((big - wide) // 2, (big - wide) // 2))
    return sized(out, side)


def save(image, *where, **options):
    path = os.path.join(*where)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    image.save(path, optimize=True, **options)
    print(f'{os.path.relpath(path, ROOT)}: {os.path.getsize(path):,} bytes')


letter, rings = split(square(Image.open(os.path.join(BUILD, 'logo.png')).convert('RGBA')))
white = with_rings(letter, rings, (255, 255, 255))
black = with_rings(letter, rings, (0, 0, 0))

for folder in (os.path.join(ROOT, 'Launcher', 'renderer'), os.path.join(SITE, 'img')):
    for name, part in (('logo-letter', letter), ('logo-rings', rings)):
        save(sized(part, 440), folder, f'{name}.png')
        save(sized(part, 96), folder, f'{name}-small.png')
save(sized(black, 220), ROOT, 'Launcher', 'bootstrapper', 'logo.png')


def icon(side, **colors):
    return tile(white, side, .96 if side <= 32 else .88, **colors)  # small ones need the room


def save_ico(path, sizes, **colors):
    pictures = [icon(side, **colors) for side in sizes]
    save(pictures[-1], path, sizes=[(side, side) for side in sizes], append_images=pictures[:-1])


save_ico(os.path.join(BUILD, 'icon.ico'), ICO_SIZES)
save_ico(os.path.join(BUILD, 'studio.ico'), ICO_SIZES, top=STUDIO_TOP, bottom=STUDIO_BOTTOM)
save(icon(512), BUILD, 'icon.png')
save_ico(os.path.join(SITE, 'favicon.ico'), [16, 32, 48])
save(icon(192), SITE, 'icon-192.png')
save(icon(512), SITE, 'icon-512.png')
save(tile(white, 180, .86, round_corners=False).convert('RGB'), SITE, 'apple-touch-icon.png')  # iOS rounds it
