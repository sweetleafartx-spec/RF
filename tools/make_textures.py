"""Generates the subtle aged-paper and printed-ink texture tiles (public/assets/img)."""
import os, random
from PIL import Image, ImageDraw, ImageFilter
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'public', 'assets', 'img')
N = 360
rnd = random.Random(7)

def tileable_noise(size, blur, seed):
    r = random.Random(seed)
    im = Image.new('L', (size, size))
    im.putdata([r.randrange(256) for _ in range(size * size)])
    big = Image.new('L', (size * 3, size * 3))
    for i in range(3):
        for j in range(3):
            big.paste(im, (i * size, j * size))
    big = big.filter(ImageFilter.GaussianBlur(blur))
    return big.crop((size, size, size * 2, size * 2))

# Paper: brown fibres/specks + blotchy staining, as an RGBA overlay
grain = tileable_noise(N, 0.6, 1)
blotch = tileable_noise(N, 22, 2)
paper = Image.new('RGBA', (N, N))
px = []
for g, b in zip(grain.getdata(), blotch.getdata()):
    a = max(0, (g - 128)) * 0.18 + max(0, (b - 126)) * 2.2
    px.append((110, 80, 40, int(min(60, a))))
paper.putdata(px)
d = ImageDraw.Draw(paper)
for _ in range(90):
    x, y = rnd.randrange(N), rnd.randrange(N)
    r = rnd.choice([0.6, 0.8, 1.1, 1.5])
    d.ellipse([x - r, y - r, x + r, y + r], fill=(70, 50, 30, rnd.randrange(40, 110)))
for _ in range(25):
    x, y = rnd.randrange(N), rnd.randrange(N)
    d.line([(x, y), (x + rnd.randrange(-9, 9), y + rnd.randrange(-9, 9))], fill=(90, 70, 40, 50), width=1)
paper.save(os.path.join(OUT, 'paper.png'), optimize=True)

# Ink: worn print — light flecks where ink didn't take, darker clumps
ink = Image.new('RGBA', (N, N))
g2 = tileable_noise(N, 0.8, 3)
b2 = tileable_noise(N, 10, 4)
px = []
for g, b in zip(g2.getdata(), b2.getdata()):
    if g > 172 and b > 124:
        px.append((255, 250, 235, int(min(70, (g - 172) * 3))))
    elif g < 70:
        px.append((0, 0, 0, int(min(45, (70 - g) * 1.5))))
    else:
        px.append((0, 0, 0, 0))
ink.putdata(px)
ink.save(os.path.join(OUT, 'ink.png'), optimize=True)
print('ok')
