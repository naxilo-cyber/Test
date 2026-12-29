#!/usr/bin/env python3
"""Cuts the app icon, the start screen and the shadows out of the pictures in this folder.

    python3 art/make.py            # needs Pillow
    python3 art/make.py runner     # the same, with runner.webp as the app icon instead of knight.webp

What it makes is in the repository already, so build.sh does not need it. Run it after changing a picture or a
number below. The pictures were made with OpenAI's image model. The one-colour icon that Android tints to match the
wallpaper (ic_mono.xml) and the Army symbol in index.html are drawn by hand after the knight's helmet.
"""
import os
import sys
from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.dirname(HERE)
GROUND = (4, 9, 22)  # the app's background, "ground" in colors.xml
DP = 4               # pixels to one dp, the finest size Android names (xxxhdpi)


def save(picture, path, **how):
    name = os.path.join(APP, path)
    os.makedirs(os.path.dirname(name), exist_ok=True)
    picture.save(name, method=6, **how)
    print(f'{path}: {picture.width} x {picture.height}, {os.path.getsize(name)} bytes')


# ---------- App icon and start screen ----------

# How many dp the whole picture is wide on the icon, and which point of it goes in the middle there and on the start
# screen. A phone shows the middle 72 of an icon's 108 dp, in a shape of its own that always holds the round middle 66.
ICONS = {
    'knight': dict(wide=99, middle=(512, 462), start=(512, 500)),
    'runner': dict(wide=68, middle=(498, 506), start=(498, 506)),
}


def soft_edge(size, border):
    """White, running out to black over the last pixels, so that no picture ends in a line."""
    m = Image.new('L', (size, size), 0)
    ImageDraw.Draw(m).rectangle((border, border, size - border - 1, size - border - 1), fill=255)
    return m.filter(ImageFilter.GaussianBlur(border / 2.2))


def place(name, canvas_dp, wide_dp, middle, clear):
    art = Image.open(os.path.join(HERE, name + '.webp')).convert('RGB')
    size, side = canvas_dp * DP, round(wide_dp * DP)
    k = side / art.width
    # Nothing darker than the app's own background, or the picture's edge would show as a box.
    art = ImageChops.lighter(art.resize((side, side), Image.LANCZOS), Image.new('RGB', (side, side), GROUND))
    edge = soft_edge(side, max(4, round(side * .03)))
    at = (round(size / 2 - middle[0] * k), round(size / 2 - middle[1] * k))
    if not clear:
        out = Image.new('RGB', (size, size), GROUND)
        out.paste(art, at, edge)
        return out
    out = Image.new('RGBA', (size, size), GROUND + (0,))
    out.paste(Image.merge('RGBA', (*art.split(), edge)), at)
    return out


def icon(name):
    i = ICONS[name]
    save(place(name, 108, i['wide'], i['middle'], False), 'android/res/drawable-xxxhdpi/ic_fore.webp', quality=90)
    # Android shows the round middle 192 of the start picture's 288 dp.
    save(place(name, 288, 172, i['start'], True), 'android/res/drawable-xxxhdpi/start.webp', quality=88, alpha_quality=80)


# ---------- Shadows ----------

# Left edge, right edge and middle of each figure on the sheet, and how far down its eyes and jewels glow.
FIGURES = {'soldier': (26, 320, 171, 370), 'knight': (358, 690, 530, 320), 'commander': (715, 1116, 917, 385), 'champion': (1140, 1521, 1331, 300)}
# The seven grades of the series, and Igris in crimson: which figure each one wears, how far its colour turns (of 256) and how much brighter it is.
GRADES = {'normal': ('soldier', 0, 1), 'elite': ('soldier', -14, 1.15), 'knight': ('knight', 0, 1), 'elite_knight': ('knight', -14, 1.15),
          'general': ('commander', 0, 1), 'marshal': ('champion', 0, 1), 'grand_marshal': ('commander', 22, 1.25),
          'igris': ('knight', 74, 1.2)}
# The top of the highest horn, and the ground.
TOP, FEET = 77, 903
HALF, ROOM, BELOW = 204, 26, 6   # half of the widest figure, room for the dark edge, and room under the feet
SCALE = 1 / 3


def brighter(rgb, turn, light):
    """Turns up the light on the armour. The edges go pale first, and the dark plates stay dark."""
    h, s, v = rgb.convert('HSV').split()
    h = h.point(lambda x: (x - 3 + turn) % 256)                     # a touch towards the blue of the app
    v = v.point(lambda x: round(255 * (x / 255) ** .84))
    return ImageEnhance.Brightness(Image.merge('HSV', (h, s, v)).convert('RGB')).enhance(1.5 * light)


def burning(rgb, alpha, down):
    """Makes the eyes a little larger and lets them glow, or they are lost at the size of a fingernail."""
    r, g, b = rgb.split()
    pale = ImageChops.darker(ImageChops.darker(r, g), b).point(lambda x: 255 if x > 206 else 0)
    pale = ImageChops.multiply(pale, alpha)
    pale.paste(0, (0, down, pale.width, pale.height))
    glow = pale.filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.GaussianBlur(7)).point(lambda x: min(255, round(x * .9)))
    out = ImageChops.screen(rgb, Image.merge('RGB', (glow.point(lambda x: x * .72), glow.point(lambda x: x * .62), glow)))
    out.paste((250, 247, 255), mask=pale.filter(ImageFilter.MaxFilter(5)))
    return out


def shadows():
    sheet = Image.open(os.path.join(HERE, 'shadows.webp')).convert('RGBA')
    wide, high = 2 * (HALF + ROOM), FEET - TOP + ROOM + BELOW
    size = (round(wide * SCALE), round(high * SCALE))
    for name, (figure, turn, light) in GRADES.items():
        left, right, middle, down = FIGURES[figure]
        one = sheet.crop((left, TOP, right, FEET))
        alpha = Image.new('L', (wide, high), 0)
        alpha.paste(one.getchannel('A'), (HALF + ROOM - (middle - left), ROOM))
        rgb = Image.new('RGB', (wide, high))
        rgb.paste(one.convert('RGB'), (HALF + ROOM - (middle - left), ROOM))
        rgb = burning(brighter(rgb, turn, light), alpha, down - TOP + ROOM)
        small = lambda im: im.convert('RGBa').resize(size, Image.LANCZOS).convert('RGBA')
        save(small(Image.merge('RGBA', (*rgb.split(), alpha))), f'web/shadows/{name}.webp', quality=86, alpha_quality=88)
        # The same outline, dark and a little larger. It stands behind the figure and hides the row behind it.
        dark = Image.new('RGBA', (wide, high), (11, 9, 38, 0))
        dark.putalpha(ImageChops.lighter(alpha, alpha.filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.GaussianBlur(9))))
        save(small(dark), f'web/shadows/{name}-back.webp', quality=60, alpha_quality=60)
    print(f'draw.js: PICTURE = {{w: {wide}, h: {high}, foot: {ROOM + FEET - TOP}, tall: {FEET - TOP}}}')


if __name__ == '__main__':
    icon(sys.argv[1] if len(sys.argv) > 1 else 'knight')
    shadows()
