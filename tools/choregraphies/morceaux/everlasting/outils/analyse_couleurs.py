#!/usr/bin/env python3
"""Les couleurs de la vidéo, seulement quand elles changent vraiment (2026-12-06).

python3 analyse_couleurs.py <dossier du morceau> [--planche image.png]  -> écrit couleurs_video.json

Par image (4 par seconde) : les deux couleurs vives dominantes (blanc, noir et gris mis de côté), en teintes
regroupées. Puis un tri : on ne change la palette que si l'écart (OKLab) avec la palette en cours est grand ET
tient au moins MIN_TENUE ms (un éclair d'un plan ne compte pas) ; l'instant du changement est calé sur le temps le
plus proche s'il en est près (les coupes du clip tombent sur la musique).
"""
import colorsys
import io
import json
import math
import os
import subprocess
import sys

D = sys.argv[1]
FPS = 4
BL, T0 = 425.531914893617, 1200
SEUIL = 0.11          # écart OKLab moyen pour parler de « vrai » changement
MIN_TENUE = 1400      # ms : un plan plus court ne change rien
MIN_ECART = 2 * BL    # ms entre deux changements
VIVE_S, VIVE_V = 0.40, 0.30


def images():
    media = json.load(open(os.path.join(D, "morceau.json")))["media"]
    brut = subprocess.run(["ffmpeg", "-v", "error", "-i", os.path.join(D, media), "-vf", f"fps={FPS},scale=96:-1",
                           "-f", "image2pipe", "-vcodec", "ppm", "-"], capture_output=True, check=True).stdout
    from PIL import Image
    i = 0
    while i < len(brut):
        im = Image.open(io.BytesIO(brut[i:]))
        im.load()
        w, h = im.size
        n = len(b"\n".join(brut[i:i + 32].split(b"\n")[:3])) + 1
        yield im.convert("RGB")
        i += n + w * h * 3


def oklab(c):
    def lin(x):
        x /= 255
        return x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4
    r, g, b = (lin(x) for x in c)
    l = (0.4122214708 * r + 0.5363313277 * g + 0.0514459929 * b) ** (1 / 3)
    m = (0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b) ** (1 / 3)
    s = (0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b) ** (1 / 3)
    return (0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
            0.0259040371 * l + 0.7827717470 * m - 0.8086757660 * s)


def dist(a, b):
    return math.dist(oklab(a), oklab(b))


def led(c):
    """une couleur de la vidéo -> une couleur de LED : même teinte, pleine luminosité, un peu plus saturée"""
    h, s, v = colorsys.rgb_to_hsv(*(x / 255 for x in c))
    return tuple(round(x * 255) for x in colorsys.hsv_to_rgb(h, min(1.0, s * 1.15 + 0.05), 1.0))


def palette(im):
    """(c1, c2 ou None, part vive) ; None si l'image est presque sans couleur"""
    bins = [[0.0, 0, 0, 0, 0] for _ in range(36)]          # poids, somme r, g, b, n
    tot = 0
    for r, g, b in im.getdata():
        tot += 1
        h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
        if s < VIVE_S or v < VIVE_V:
            continue
        k = int(h * 36) % 36
        x = bins[k]
        x[0] += s * v
        x[1] += r
        x[2] += g
        x[3] += b
        x[4] += 1
    vives = sum(x[4] for x in bins)
    if vives < 0.03 * tot:
        return None

    def amas(centre, exclus):
        ks = [(centre + d) % 36 for d in range(-2, 3) if (centre + d) % 36 not in exclus]
        n = sum(bins[k][4] for k in ks)
        if not n:
            return None, 0, ks
        return tuple(sum(bins[k][j] for k in ks) / n for j in (1, 2, 3)), sum(bins[k][0] for k in ks), ks

    k1 = max(range(36), key=lambda k: sum(bins[(k + d) % 36][0] for d in (-1, 0, 1)))
    c1, w1, pris = amas(k1, set())
    loin = [k for k in range(36) if min((k - k1) % 36, (k1 - k) % 36) >= 4]
    k2 = max(loin, key=lambda k: sum(bins[(k + d) % 36][0] for d in (-1, 0, 1)))
    c2, w2, _ = amas(k2, set(pris))
    if c2 is None or w2 < 0.25 * w1:
        c2 = None
    return led(c1), (led(c2) if c2 else None), vives / tot


def ecart(p, q):
    """écart entre deux palettes (c1, c2) : c1 compte double ; c2 absent = c1"""
    a1, a2 = p[0], p[1] or p[0]
    b1, b2 = q[0], q[1] or q[0]
    return min((2 * dist(a1, b1) + dist(a2, b2)) / 3, (2 * dist(a1, b2) + dist(a2, b1)) / 3 + 0.03)


def mediane(ps):
    """la palette la plus représentative d'un plan : celle qui s'écarte le moins des autres"""
    return min(ps, key=lambda p: sum(ecart(p, q) for q in ps))


pals = [palette(im) for im in images()]
dt = 1000 / FPS
# une image sans couleur (blanc, noir) garde la palette d'avant : rien à changer
plein = []
for p in pals:
    plein.append(p if p else (plein[-1] if plein else None))
debut = next(i for i, p in enumerate(plein) if p)
for i in range(debut):
    plein[i] = plein[debut]

changements = []
cour = mediane([p for p in plein[debut:debut + int(MIN_TENUE / dt)]])
changements.append({"t": 0, "p": cour})
i = 0
while i < len(plein):
    if ecart(plein[i], cour) < SEUIL:
        i += 1
        continue
    # un plan différent commence : tient-il ?
    j = i
    while j < len(plein) and ecart(plein[j], cour) >= SEUIL and ecart(plein[j], plein[i]) < SEUIL * 1.5:
        j += 1
    if (j - i) * dt >= MIN_TENUE:
        t = i * dt
        b = (t - T0) / BL
        if abs(b - round(b)) * BL < 130:
            t = T0 + round(b) * BL
        if t - changements[-1]["t"] >= MIN_ECART:
            cour = mediane(plein[i:j])
            changements.append({"t": round(t), "p": cour})
    i = max(j, i + 1)


def hexa(c):
    return "%02x%02x%02x" % tuple(int(x) for x in c)


sortie = [{"t": c["t"], "c1": hexa(c["p"][0]), "c2": hexa(c["p"][1]) if c["p"][1] else None} for c in changements]
json.dump({"_doc": __doc__.strip().splitlines()[0], "fps": FPS, "seuil": SEUIL, "min_tenue_ms": MIN_TENUE,
           "changements": sortie}, open(os.path.join(D, "couleurs_video.json"), "w"), indent=1)
for c in sortie:
    print(f"{c['t'] / 1000:7.2f}s  t{(c['t'] - T0) / BL:6.1f}  {c['c1']}  {c['c2'] or '-'}")
print(len(sortie), "palettes")
