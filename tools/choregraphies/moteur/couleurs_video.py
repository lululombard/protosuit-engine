#!/usr/bin/env python3
"""Les couleurs de la vidéo d'un morceau, seulement quand elles changent vraiment (2026-12-06, généralisé le 2026-12-07).

    python3 moteur/couleurs_video.py <dossier du morceau> [--planche planche.png]  -> <dossier>/couleurs_video.json

Par image (4 par seconde) : les deux couleurs vives dominantes (blanc, noir et gris mis de côté), en teintes
regroupées, rendues « couleurs de LED » (même teinte, pleine luminosité). Puis un tri : la palette ne change que si
l'écart (OKLab) avec la palette en cours est grand ET tient au moins MIN_TENUE ms (un éclair d'un plan ne compte
pas), au moins 2 temps après le changement précédent ; l'instant est calé sur le temps le plus proche s'il en est
près (les coupes du clip tombent sur la musique). Le tempo vient de la beatmap.

Sortie : {"changements": [{"t", "c1", "c2" (ou null)}]} : c1 la couleur principale, c2 la seconde. C'est la source
des couleurs du spectacle (bandes, tête, écrans) quand le morceau a un clip : mise2.Mise.palettes(...).
--planche : une image de contrôle (une vignette du clip par changement, avec ses deux couleurs), à regarder
avant de s'en servir.
"""
import colorsys
import io
import json
import math
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from beatmap import Beatmap  # noqa: E402

FPS = 4
SEUIL = 0.11          # écart OKLab moyen pour parler de « vrai » changement
MIN_TENUE = 1400      # ms : un plan plus court ne change rien
VIVE_S, VIVE_V = 0.40, 0.30


def images(media):
    brut = subprocess.run(["ffmpeg", "-v", "error", "-i", media, "-vf", f"fps={FPS},scale=96:-1",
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


def hexa(c):
    return "%02x%02x%02x" % tuple(int(x) for x in c)


def analyse(D):
    m = json.load(open(os.path.join(D, "morceau.json"), encoding="utf-8"))
    media = os.path.join(D, m["media"])
    bm = Beatmap(D)
    vignettes = []
    pals = []
    for im in images(media):
        pals.append(palette(im))
        vignettes.append(im)
    dt = 1000 / FPS
    if not any(pals):
        raise SystemExit("aucune couleur vive dans la vidéo (noir et blanc ?) : choisir la palette à la main")
    plein = []                                   # une image sans couleur garde la palette d'avant
    for p in pals:
        plein.append(p if p else (plein[-1] if plein else None))
    debut = next(i for i, p in enumerate(plein) if p)
    for i in range(debut):
        plein[i] = plein[debut]
    changements = [{"t": 0, "p": mediane([p for p in plein[debut:debut + int(MIN_TENUE / dt)]]), "i": debut}]
    cour = changements[0]["p"]
    i = 0
    while i < len(plein):
        if ecart(plein[i], cour) < SEUIL:
            i += 1
            continue
        j = i                                    # un plan différent commence : tient-il ?
        while j < len(plein) and ecart(plein[j], cour) >= SEUIL and ecart(plein[j], plein[i]) < SEUIL * 1.5:
            j += 1
        if (j - i) * dt >= MIN_TENUE:
            t = i * dt
            b = bm.temps(t)
            if abs(b - round(b)) * bm.bl(t) < 130:
                t = bm.ms(round(b))
            if t - changements[-1]["t"] >= 2 * bm.bl(t):
                cour = mediane(plein[i:j])
                changements.append({"t": round(t), "p": cour, "i": min(len(vignettes) - 1, (i + j) // 2)})
        i = max(j, i + 1)
    sortie = [{"t": c["t"], "c1": hexa(c["p"][0]), "c2": hexa(c["p"][1]) if c["p"][1] else None} for c in changements]
    json.dump({"_doc": "GÉNÉRÉ par moteur/couleurs_video.py : les palettes du clip, aux vrais changements.",
               "fps": FPS, "seuil": SEUIL, "min_tenue_ms": MIN_TENUE, "changements": sortie},
              open(os.path.join(D, "couleurs_video.json"), "w"), indent=1)
    return bm, sortie, [vignettes[c["i"]] for c in changements]


def planche(chemin, bm, sortie, vigs):
    from PIL import Image, ImageDraw
    W, H, col = 96, 54, 6
    lignes = (len(sortie) + col - 1) // col
    img = Image.new("RGB", (col * (W + 8) + 8, lignes * (H + 40) + 8), (16, 16, 20))
    d = ImageDraw.Draw(img)
    for k, (c, v) in enumerate(zip(sortie, vigs)):
        x, y = 8 + (k % col) * (W + 8), 8 + (k // col) * (H + 40)
        img.paste(v.resize((W, H)), (x, y))
        for j, h in enumerate((c["c1"], c["c2"] or c["c1"])):
            d.rectangle([x + j * W // 2, y + H + 2, x + (j + 1) * W // 2 - 1, y + H + 16], fill="#" + h)
        d.text((x, y + H + 19), f"{c['t'] / 1000:.1f}s m{bm.mesure(c['t'])}", fill=(220, 220, 220))
    img.save(chemin)


if __name__ == "__main__":
    a = sys.argv[1:]
    if not a:
        raise SystemExit(__doc__)
    bm, sortie, vigs = analyse(a[0])
    for c in sortie:
        print(f"{c['t'] / 1000:7.2f}s  mesure {bm.mesure(c['t']):>3}  {c['c1']}  {c['c2'] or '-'}")
    print(len(sortie), "palettes ->", os.path.join(a[0], "couleurs_video.json"))
    if "--planche" in a:
        planche(a[a.index("--planche") + 1], bm, sortie, vigs)
