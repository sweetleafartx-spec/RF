"""Generates the placeholder "DEMO PHOTO" images used by the demo products.
Run: python3 tools/make_demo_images.py   (needs Pillow). Output: seed/demo-images/*.jpg
"""
import math
import os
import random

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "seed", "demo-images")
os.makedirs(OUT, exist_ok=True)
FONT = "/usr/share/fonts/truetype/google-fonts/ofl/anton/Anton-Regular.ttf"
S = 1200
RED, BLACK, CREAM = (216, 22, 29), (20, 18, 16), (243, 233, 210)


def font(size):
    try:
        return ImageFont.truetype(FONT, size)
    except OSError:
        return ImageFont.load_default()


def backdrop(seed, tone):
    rnd = random.Random(seed)
    im = Image.new("RGB", (S, S), tone)
    d = ImageDraw.Draw(im)
    # soft vertical light falloff + grain
    for y in range(S):
        k = 1 - 0.18 * (y / S)
        d.line([(0, y), (S, y)], fill=tuple(int(c * k) for c in tone))
    grain = Image.effect_noise((S, S), 18).convert("L")
    im = Image.blend(im, Image.merge("RGB", (grain, grain, grain)), 0.06)
    d = ImageDraw.Draw(im)
    for _ in range(140):
        x, y = rnd.randrange(S), rnd.randrange(S)
        r = rnd.randrange(1, 3)
        d.ellipse([x - r, y - r, x + r, y + r], fill=tuple(int(c * 0.82) for c in tone))
    return im


def shadow(im, box, radius=40, offset=(26, 30), opacity=110):
    sh = Image.new("L", (S, S), 0)
    ImageDraw.Draw(sh).rounded_rectangle([box[0] + offset[0], box[1] + offset[1], box[2] + offset[0], box[3] + offset[1]], 30, fill=opacity)
    sh = sh.filter(ImageFilter.GaussianBlur(radius))
    im.paste((0, 0, 0), (0, 0), sh)


def stamp(im, label):
    d = ImageDraw.Draw(im)
    f = font(54)
    text = "DEMO PHOTO"
    w = d.textlength(text, font=f)
    d.rectangle([40, 150, 40 + w + 44, 150 + 92], fill=BLACK)
    d.text((62, 160), text, font=f, fill=(255, 255, 255))
    f2 = font(34)
    d.rectangle([40, S - 214, 40 + d.textlength(label, font=f2) + 36, S - 154], fill=CREAM, outline=BLACK, width=4)
    d.text((58, S - 209), label, font=f2, fill=BLACK)
    # faint diagonal watermark
    wm = Image.new("L", (S, S), 0)
    ImageDraw.Draw(wm).text((S / 2 - 330, S / 2 - 150), "DEMO", font=font(300), fill=40)
    wm = wm.rotate(28, center=(S / 2, S / 2))
    im.paste((255, 255, 255), (0, 0), wm)


def save(im, name, label):
    stamp(im, label)
    im.save(os.path.join(OUT, name), "JPEG", quality=78, optimize=True, progressive=True)


def cassette(name, tone, shell, label_col, angle=0):
    im = backdrop(name, tone)
    layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    x0, y0, x1, y1 = 230, 380, 970, 840
    d.rounded_rectangle([x0, y0, x1, y1], 34, fill=shell, outline=BLACK, width=10)
    d.rounded_rectangle([x0 + 60, y0 + 50, x1 - 60, y0 + 290], 14, fill=label_col, outline=BLACK, width=6)
    d.rectangle([x0 + 60, y0 + 50, x1 - 60, y0 + 110], fill=RED)
    d.text((x0 + 90, y0 + 52), "SIDE A  ·  DEMO", font=font(46), fill=(255, 255, 255))
    d.rounded_rectangle([x0 + 200, y0 + 150, x1 - 200, y0 + 260], 50, fill=(60, 52, 44), outline=BLACK, width=6)
    for cx in (x0 + 255, x1 - 255):
        d.ellipse([cx - 40, y0 + 165, cx + 40, y0 + 245], fill=(240, 236, 226), outline=BLACK, width=6)
        for a in range(0, 360, 60):
            r = math.radians(a)
            d.line([(cx, y0 + 205), (cx + 30 * math.cos(r), y0 + 205 + 30 * math.sin(r))], fill=BLACK, width=6)
    d.polygon([(x0 + 160, y1), (x0 + 210, y1 - 110), (x1 - 210, y1 - 110), (x1 - 160, y1)], fill=tuple(int(c * 0.8) for c in shell), outline=BLACK)
    if angle:
        layer = layer.rotate(angle, resample=Image.BICUBIC, center=(S / 2, S / 2))
    shadow(im, (x0, y0, x1, y1))
    im.paste(layer, (0, 0), layer)
    return im


def pin(name, tone, rot):
    im = backdrop(name, tone)
    shadow(im, (330, 330, 870, 870), radius=30)
    layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    d.ellipse([330, 330, 870, 870], fill=(212, 178, 92), outline=BLACK, width=10)
    d.ellipse([370, 370, 830, 830], fill=RED, outline=(120, 90, 30), width=8)
    d.polygon([(600, 420), (700, 640), (820, 640), (600, 780), (380, 640), (500, 640)], fill=BLACK)
    d.text((515, 520), "RF", font=font(120), fill=CREAM)
    layer = layer.rotate(rot, resample=Image.BICUBIC, center=(S / 2, S / 2))
    im.paste(layer, (0, 0), layer)
    return im


def tee(name, tone, back=False):
    im = backdrop(name, tone)
    layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    body = [(380, 260), (500, 220), (540, 260), (660, 260), (700, 220), (820, 260), (980, 420), (880, 520), (820, 470),
            (820, 1000), (380, 1000), (380, 470), (320, 520), (220, 420)]
    d.polygon(body, fill=(28, 26, 24), outline=(5, 5, 5))
    if not back:
        d.ellipse([520, 230, 680, 300], fill=tone)
        d.rectangle([460, 420, 740, 700], fill=RED)
        d.text((482, 455), "DEMO", font=font(150), fill=CREAM)
        d.text((492, 625), "PRINT GOES HERE", font=font(36), fill=CREAM)
    else:
        d.text((470, 330), "BACK", font=font(130), fill=(80, 76, 70))
    shadow(im, (300, 260, 900, 1000), radius=35, opacity=80)
    im.paste(layer, (0, 0), layer)
    return im


def art_print(name, tone, seed):
    rnd = random.Random(seed)
    im = backdrop(name, tone)
    shadow(im, (290, 170, 910, 1030))
    d = ImageDraw.Draw(im)
    d.rectangle([290, 170, 910, 1030], fill=(250, 246, 236), outline=BLACK, width=8)
    for _ in range(9):
        x, y = rnd.randrange(340, 760), rnd.randrange(230, 880)
        r = rnd.randrange(40, 150)
        col = rnd.choice([RED, BLACK, (230, 190, 60), (60, 90, 140)])
        if rnd.random() < 0.5:
            d.ellipse([x, y, x + r, y + r], fill=col)
        else:
            d.polygon([(x, y), (x + r, y + r // 3), (x + r // 2, y + r)], fill=col)
    d.text((340, 930), "QUESTIONABLE ART  ·  DEMO", font=font(42), fill=BLACK)
    return im


def oddity(name, tone, flip):
    im = backdrop(name, tone)
    shadow(im, (380, 300, 820, 980))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([380, 360, 820, 980], 60, fill=(206, 222, 214), outline=BLACK, width=8)
    d.rectangle([400, 300, 800, 380], fill=(60, 56, 50), outline=BLACK, width=8)
    pts = []
    for a in range(0, 360, 15):
        r = math.radians(a)
        rad = 140 + 40 * math.sin(3 * r + (1.4 if flip else 0))
        pts.append((600 + rad * math.cos(r), 690 + rad * math.sin(r) * 1.2))
    d.polygon(pts, fill=(170, 40, 60), outline=BLACK)
    d.ellipse([540, 600, 600, 660], fill=CREAM, outline=BLACK, width=5)
    d.ellipse([615, 640, 655, 680], fill=CREAM, outline=BLACK, width=5)
    d.line([(430, 420), (440, 900)], fill=(255, 255, 255), width=14)
    return im


def zine(name, tone, open_):
    im = backdrop(name, tone)
    if not open_:
        shadow(im, (330, 200, 870, 1000))
        d = ImageDraw.Draw(im)
        d.rectangle([330, 200, 870, 1000], fill=CREAM, outline=BLACK, width=8)
        d.rectangle([330, 200, 870, 420], fill=BLACK)
        d.text((370, 225), "ZINE #1", font=font(150), fill=CREAM)
        d.text((370, 470), "DEMO ISSUE", font=font(80), fill=RED)
        for i in range(8):
            d.line([(370, 620 + i * 40), (830 - (i % 3) * 60, 620 + i * 40)], fill=(120, 110, 100), width=10)
    else:
        shadow(im, (160, 300, 1040, 900))
        d = ImageDraw.Draw(im)
        d.rectangle([160, 300, 600, 900], fill=CREAM, outline=BLACK, width=8)
        d.rectangle([600, 300, 1040, 900], fill=CREAM, outline=BLACK, width=8)
        for side in (0, 440):
            for i in range(10):
                d.line([(200 + side, 360 + i * 50), (560 + side - (i % 4) * 40, 360 + i * 50)], fill=(120, 110, 100), width=9)
        d.rectangle([640, 560, 1000, 860], fill=RED)
    return im


def stickers(name, tone):
    im = backdrop(name, tone)
    rnd = random.Random(3)
    for i in range(6):
        x, y = 220 + (i % 3) * 260, 300 + (i // 3) * 330
        shadow(im, (x, y, x + 220, y + 220), radius=18, offset=(10, 12), opacity=90)
        d = ImageDraw.Draw(im)
        col = [RED, BLACK, (230, 190, 60), CREAM, (60, 90, 140), RED][i]
        if i % 2:
            d.ellipse([x, y, x + 220, y + 220], fill=col, outline=(255, 255, 255), width=14)
        else:
            d.rounded_rectangle([x, y, x + 220, y + 220], 30, fill=col, outline=(255, 255, 255), width=14)
    return im


def mask(name, tone):
    im = backdrop(name, tone)
    shadow(im, (360, 220, 840, 1000))
    d = ImageDraw.Draw(im)
    d.ellipse([360, 220, 840, 1000], fill=(110, 140, 70), outline=BLACK, width=10)
    d.ellipse([440, 440, 560, 540], fill=BLACK)
    d.ellipse([640, 440, 760, 540], fill=BLACK)
    d.polygon([(600, 560), (560, 700), (640, 700)], fill=(80, 105, 50))
    d.rounded_rectangle([480, 780, 720, 840], 20, fill=BLACK)
    return im


def patch(name, tone):
    im = backdrop(name, tone)
    shadow(im, (260, 360, 940, 840))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([260, 360, 940, 840], 40, fill=BLACK, outline=RED, width=24)
    d.text((330, 470), "PATCH", font=font(200), fill=CREAM)
    return im


jobs = [
    ("cassette-1.jpg", cassette("c1", (196, 178, 150), (236, 232, 222), (243, 233, 210)), "Bootleg cassette"),
    ("cassette-2.jpg", cassette("c2", (120, 128, 120), (40, 38, 36), (243, 233, 210), angle=-12), "Bootleg cassette"),
    ("pin-1.jpg", pin("p1", (60, 70, 90), 0), "Enamel pin"),
    ("pin-2.jpg", pin("p2", (205, 190, 165), 25), "Enamel pin"),
    ("tee-1.jpg", tee("t1", (214, 205, 188)), "T-shirt (front)"),
    ("tee-2.jpg", tee("t2", (214, 205, 188), back=True), "T-shirt (back)"),
    ("print-1.jpg", art_print("a1", (150, 140, 128), 11), "Art print"),
    ("print-2.jpg", art_print("a2", (90, 96, 104), 11), "Art print (detail)"),
    ("oddity-1.jpg", oddity("o1", (176, 160, 140), False), "Resin oddity"),
    ("oddity-2.jpg", oddity("o2", (110, 104, 98), True), "Resin oddity"),
    ("zine-1.jpg", zine("z1", (190, 60, 50), False), "Zine"),
    ("zine-2.jpg", zine("z2", (170, 160, 150), True), "Zine (inside)"),
    ("stickers-1.jpg", stickers("s1", (90, 90, 96)), "Sticker pack"),
    ("mask-1.jpg", mask("m1", (180, 170, 150)), "Rubber mask"),
    ("patch-1.jpg", patch("pa1", (130, 120, 110)), "Patch"),
]
for name, im, label in jobs:
    save(im, name, label)
    print("wrote", name)
