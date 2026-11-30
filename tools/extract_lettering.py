"""
Builds the Rat Factory display lettering from the supplied alphabet reference.

The letters are NOT a substitute font: every outline is traced directly from
the reference image (white letters on black), at 4x supersampling, and kept at
its original proportions. Output:

  public/assets/lettering.svg     one <g id="g-XX"> outline per character
  src/lettering-metrics.json      widths + vertical metrics used by the composer
  tools/lettering-proof.png       contact sheet for checking the trace

Run:  python3 tools/extract_lettering.py path/to/alphabet.png
Needs: python3, opencv-python, numpy (only needed to re-run, not to run the shop).
"""
import json
import os
import sys

import cv2
import numpy as np

SRC = sys.argv[1] if len(sys.argv) > 1 else "alphabet.png"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UP = 4              # supersampling factor for smooth sub-pixel outlines
EPS = 1.4           # polygon simplification tolerance at 4x (= 0.35 source px)

# Characters in reading order, row by row, exactly as they appear on the sheet.
# "E2", "O2", "S2" are the alternate forms drawn on the sheet (second E, O, S).
ROWS = [
    ["A", "B", "C", "D", "E", "E2", "F", "G", "H", "I"],
    ["J", "K", "L", "M", "N", "O", "O2", "P", "Q", "R"],
    ["S", "S2", "T", "U", "V", "W", "X", "Y", "Z"],
    ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"],
    [".", ",", ":", ";", "&", "!", "?", "%", "/", "#", "-", "*"],
]

img = cv2.imread(SRC, cv2.IMREAD_UNCHANGED)
gray = cv2.cvtColor(img[:, :, :3], cv2.COLOR_BGR2GRAY)
_, binary = cv2.threshold(gray, 128, 255, cv2.THRESH_BINARY)

n, labels, stats, _ = cv2.connectedComponentsWithStats(binary, 8)
comps = []
for i in range(1, n):
    x, y, w, h, a = stats[i]
    if a > 30:
        comps.append({"ids": [i], "x0": x, "x1": x + w, "y0": y, "y1": y + h})

# --- group into rows by vertical position -----------------------------------
comps.sort(key=lambda c: c["y0"])
rows = []
for c in comps:
    cy = (c["y0"] + c["y1"]) / 2
    for r in rows:
        if r["top"] - 40 <= cy <= r["bottom"] + 40:
            r["items"].append(c)
            r["top"] = min(r["top"], c["y0"])
            r["bottom"] = max(r["bottom"], c["y1"])
            break
    else:
        rows.append({"items": [c], "top": c["y0"], "bottom": c["y1"]})
rows.sort(key=lambda r: r["top"])
assert len(rows) == 5, f"expected 5 rows, got {len(rows)}"

# --- merge multi-part glyphs (: ; ! ? %) by horizontal overlap --------------
def merge(items):
    items = sorted(items, key=lambda c: c["x1"] - c["x0"], reverse=True)
    out = []
    for c in items:
        cx = (c["x0"] + c["x1"]) / 2
        for g in out:
            if g["x0"] - 2 <= cx <= g["x1"] + 2:
                g["ids"] += c["ids"]
                g["x0"] = min(g["x0"], c["x0"]); g["x1"] = max(g["x1"], c["x1"])
                g["y0"] = min(g["y0"], c["y0"]); g["y1"] = max(g["y1"], c["y1"])
                break
        else:
            out.append(dict(c, ids=list(c["ids"])))
    return sorted(out, key=lambda g: g["x0"])

glyph_boxes = []
for ri, r in enumerate(rows):
    gs = merge(r["items"])
    if ri == 2 and len(gs) == len(ROWS[2]) - 1:
        # Y and Z touch on the sheet: split the widest box at its thinnest column
        wide = max(gs, key=lambda g: g["x1"] - g["x0"])
        mask = np.isin(labels[wide["y0"]:wide["y1"], wide["x0"]:wide["x1"]], wide["ids"])
        cols = mask.sum(axis=0)
        w = len(cols)
        cut = int(np.argmin(cols[w // 3: 2 * w // 3]) + w // 3) + wide["x0"] + 1
        left = dict(wide, x1=cut, ids=list(wide["ids"]), clip=(wide["x0"], cut))
        right = dict(wide, x0=cut, ids=list(wide["ids"]), clip=(cut, wide["x1"]))
        gs.remove(wide)
        gs += [left, right]
        gs.sort(key=lambda g: g["x0"])
    assert len(gs) == len(ROWS[ri]), f"row {ri}: {len(gs)} glyphs, expected {len(ROWS[ri])}"
    # row metrics: cap top / baseline = medians over the row (robust to overshoot)
    tops = sorted(g["y0"] for g in gs if g["y1"] - g["y0"] > 150)
    bots = sorted(g["y1"] for g in gs if g["y1"] - g["y0"] > 150)
    top = tops[len(tops) // 2]
    base = bots[len(bots) // 2]
    for ch, g in zip(ROWS[ri], gs):
        glyph_boxes.append((ch, g, top, base))

# --- trace -----------------------------------------------------------------
CAP = 1000.0
metrics = {}
paths = {}
proof_cells = []
for ch, g, top, base in glyph_boxes:
    pad = 6
    x0, x1 = g["x0"] - pad, g["x1"] + pad
    y0, y1 = g["y0"] - pad, g["y1"] + pad
    sub_lab = labels[y0:y1, x0:x1]
    keep = np.isin(sub_lab, g["ids"])
    if "clip" in g:
        cx0, cx1 = g["clip"]
        colidx = np.arange(x0, x1)
        keep &= ((colidx >= cx0) & (colidx < cx1))[None, :]
    # dilate the component mask slightly so anti-aliased edge pixels are kept,
    # then use the original grey values inside it for a smooth sub-pixel edge
    region = cv2.dilate(keep.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool)
    if "clip" in g:
        region &= ((colidx >= cx0) & (colidx < cx1))[None, :]
    sub = np.where(region, gray[y0:y1, x0:x1], 0).astype(np.uint8)
    big = cv2.resize(sub, None, fx=UP, fy=UP, interpolation=cv2.INTER_CUBIC)
    _, bb = cv2.threshold(big, 127, 255, cv2.THRESH_BINARY)
    contours, hier = cv2.findContours(bb, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    scale = CAP / (base - top) / UP
    ink_x0 = (g["x0"] - x0) * UP
    d = []
    ymin, ymax = 1e9, -1e9
    for cnt in contours:
        if cv2.contourArea(cnt) < 20 * UP * UP:
            continue
        ap = cv2.approxPolyDP(cnt, EPS, True)[:, 0, :]
        pts = []
        for px, py in ap:
            X = (px - ink_x0) * scale
            Y = ((py / UP + y0) - top) * CAP / (base - top)
            pts.append((round(X), round(Y)))
            ymin = min(ymin, Y); ymax = max(ymax, Y)
        seg = f"M{pts[0][0]} {pts[0][1]}"
        px_, py_ = pts[0]
        for (X, Y) in pts[1:]:
            seg += f"l{X - px_} {Y - py_}"
            px_, py_ = X, Y
        d.append(seg + "z")
    width = round((g["x1"] - g["x0"]) * scale * UP)
    paths[ch] = "".join(d)
    metrics[ch] = {"w": width, "top": round(ymin), "bottom": round(ymax)}

# The sheet has no apostrophe; derive one from the comma's own shape, raised to
# cap height, so "it's" style text can still be set without a foreign glyph.
c = metrics[","]
paths["'"] = paths[","]
metrics["'"] = {"w": c["w"], "top": c["top"], "bottom": c["bottom"], "shift": -(c["top"] - 0)}

y_top = min(m["top"] for m in metrics.values() if "shift" not in m)
y_bottom = max(m["bottom"] for m in metrics.values() if "shift" not in m)

def gid(ch):
    names = {".": "period", ",": "comma", ":": "colon", ";": "semicolon", "&": "amp",
             "!": "excl", "?": "quest", "%": "pct", "/": "slash", "#": "hash",
             "-": "hyphen", "*": "star", "'": "apos"}
    return "g-" + names.get(ch, ch)

svg = ['<svg xmlns="http://www.w3.org/2000/svg" style="display:none">',
       '<!-- Rat Factory display lettering, traced from the supplied alphabet reference. -->',
       '<defs>']
for ch, d in paths.items():
    shift = metrics[ch].get("shift")
    t = f' transform="translate(0 {shift})"' if shift else ""
    svg.append(f'<g id="{gid(ch)}"{t}><path fill="currentColor" fill-rule="evenodd" d="{d}"/></g>')
svg.append("</defs></svg>")
os.makedirs(os.path.join(ROOT, "public", "assets"), exist_ok=True)
with open(os.path.join(ROOT, "public", "assets", "lettering.svg"), "w") as f:
    f.write("\n".join(svg))

out = {
    "capHeight": CAP,
    "yTop": round(y_top) - 10,
    "yBottom": round(y_bottom) + 10,
    "glyphs": {ch: {"id": gid(ch), "w": m["w"]} for ch, m in metrics.items()},
}
with open(os.path.join(ROOT, "src", "lettering-metrics.json"), "w") as f:
    json.dump(out, f, indent=1)

print("glyphs:", len(paths), "svg bytes:", sum(len(p) for p in paths.values()))
print("yTop", out["yTop"], "yBottom", out["yBottom"])
