#!/usr/bin/env python3
"""Position 3D de chaque LED de la tête, d'après les fichiers 3D du proto (2026-12-03).

    python3 moteur/geometrie_tete.py         -> apercu/tete/leds.json

Repère des fichiers V3 / BoxCat : X vers l'avant (le museau), Y vers la gauche du porteur, Z vers le haut, en mm.
  - panneaux WS35 : le plan du support (« WS35 faces/B0xCat_RightFaceWS35.stl ») ; le motif des 571 pixels
    (WS35Pixels.h, pas de 5 mm) est centré sur son cadre, côté haut vers l'arrière de la tête (vérifié sur une vue
    de face : contour du cadre et motif se recouvrent). Le panneau gauche est le miroir du droit.
  - arche : 123 LEDs (mire du 2026-12-05 ; 300 avant, à tort) dans le sillon entre les deux pièces « Upper arch LED P1/P2 » (de la droite vers la gauche
    du porteur, confirmé ; bande très dense).
  - fins : 9 rangées de 11, 10, 9, 8, 7, 6, 5, 3, 1 LEDs de la base (avant) à la pointe (arrière), sous les
    diffuseurs « Fin top part 1-3 Miggy Left » ; la droite en miroir. Rangées en serpentin, la première montant.
    On ne voit pas les LEDs mais les 3 zones des diffuseurs, qui communiquent (pas de cloison) : leurs maillages
    sont exportés (« diffuseurs ») et l'aperçu les éclaire avec les LEDs de dessous.
  - oreilles : celles de la V1 (« 19 - WIP & superseded/R_ear_v1.stl », la gauche en miroir) ; un ruban droit
    de 40 LEDs sur la face intérieure du dessus, le long de la crête, de la base à la pointe.
  - écrans ronds : centre, normale et rayon ajustés sur les supports d'écran (pièces de l'aperçu).
"""
import glob
import json
import os
import re
import struct

import numpy as np

ICI = os.path.dirname(os.path.abspath(__file__))
RACINE = os.path.dirname(ICI)
PROTO = os.path.normpath(os.path.join(RACINE, "..", "..", "..", "..", "..", "10 - 3D"))
V3 = os.path.join(PROTO, "14 - V3")
FIN_ROWS = [11, 10, 9, 8, 7, 6, 5, 3, 1]
ARCHE_LEDS, ARCHE_MILIEU = 123, 63


def load(p):
    b = open(p, "rb").read()
    n = struct.unpack("<I", b[80:84])[0]
    a = np.frombuffer(b[84:], dtype=np.dtype([("n", "<3f4"), ("v", "<9f4"), ("a", "<u2")]), count=n)
    return a["v"].reshape(-1, 3, 3).astype(np.float64)


def miroir(p):
    return p * np.array([1, -1, 1])


def panneaux():
    s = open(os.path.join(ICI, "pi", "reference", "WS35Pixels.h")).read()
    px = np.array([[float(a), float(b)] for a, b in re.findall(r"Vector2D\(([-\d.]+)f,([-\d.]+)f\)", s)])
    t = load(os.path.join(V3, "WS35 faces", "B0xCat_RightFaceWS35.stl"))
    n = np.array([0.403, -0.915, 0.0])
    n /= np.linalg.norm(n)                      # normale vers l'extérieur du panneau droit
    a = np.array([-n[1], n[0], 0.0])            # horizontale dans le plan, vers le museau
    z = np.array([0, 0, 1.0])
    tn = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    tn /= np.linalg.norm(tn, axis=1)[:, None] + 1e-12
    d = (t @ n).mean(1)
    cadre = (np.abs(tn @ n) > 0.95) & (d > 111) & (d < 118)     # face avant du cadre
    A, Z = (t[cadre] @ a).ravel(), t[cadre][:, :, 2].ravel()
    ca, cz = (A.min() + A.max()) / 2, (Z.min() + Z.max()) / 2
    # x du panneau vers l'arrière de la tête (vu de l'extérieur, le museau est à droite), y vers le haut
    u = -(px[:, 0] - (px[:, 0].min() + px[:, 0].max()) / 2) + ca
    v = (px[:, 1] - (px[:, 1].min() + px[:, 1].max()) / 2) + cz
    prof = 118.0
    droit = u[:, None] * a + v[:, None] * z + prof * n
    return droit, n


def coupe(t, y):
    """points où les triangles coupent le plan Y = y"""
    s = t[:, :, 1] - y
    out = []
    for a, b in ((0, 1), (1, 2), (2, 0)):
        m = s[:, a] * s[:, b] < 0
        f = (s[m, a] / (s[m, a] - s[m, b]))[:, None]
        out.append(t[m, a] + (t[m, b] - t[m, a]) * f)
    return np.concatenate(out)


def arche():
    """la bande est dans le sillon entre les deux pièces de l'arche (P1 derrière, P2 devant) : dans chaque coupe,
    l'ouverture du sillon est l'endroit le plus à l'extérieur où les deux pièces se font face à 1,5-7 mm"""
    d = os.path.join(V3, "construct-and-final", "Final", "STL")
    P1, P2 = (load(os.path.join(d, f"Upper arch LED P{i}.stl")) for i in (1, 2))
    c = np.array([110.0, 0.0, 150.0])
    pts, nrm = [], []
    for y in np.linspace(-99, 99, 67):
        a, b = coupe(P1, y), coupe(P2, y)
        if len(a) < 5 or len(b) < 5:
            continue
        o = np.r_[a, b].mean(0) - c
        o[1] = 0
        o /= np.linalg.norm(o)
        dd = np.linalg.norm(a[:, None, :] - b[None, :, :], axis=2)
        i, j = np.nonzero((dd > 1.5) & (dd < 7))
        if not len(i):
            continue
        mid = (a[i] + b[j]) / 2
        k = np.argmax(mid @ o)
        pts.append(mid[k])
        nrm.append(o)
    pts, nrm = np.array(pts), np.array(nrm)
    # lissage léger le long de l'arche, puis ARCHE_LEDS LEDs à pas égal : la LED 0 au bout droit du sillon, le
    # milieu visible (entre ARCHE_MILIEU - 1 et ARCHE_MILIEU) au milieu du sillon (y = 0) ; les dernières LEDs,
    # cachées sous la fin gauche, restent au bout (mire du 2026-12-05)
    ker = np.ones(5) / 5
    lis = np.stack([np.convolve(np.pad(pts[:, k], 2, mode="edge"), ker, "valid") for k in range(3)], 1)
    seg = np.r_[0, np.cumsum(np.linalg.norm(np.diff(lis, axis=0), axis=1))]
    s_mil = float(np.interp(0.0, lis[:, 1], seg))
    pas = s_mil / (ARCHE_MILIEU - 0.5)
    s_ = np.minimum(np.arange(ARCHE_LEDS) * pas, seg[-1])
    p = np.stack([np.interp(s_, seg, lis[:, k]) for k in range(3)], 1)
    n = np.stack([np.interp(s_, seg, nrm[:, k]) for k in range(3)], 1)
    n /= np.linalg.norm(n, axis=1)[:, None]
    return p - 1.5 * n, n


def fin_gauche():
    d = os.path.join(V3, "construct-and-final", "Final", "STL", "miggy")
    v = np.concatenate([load(os.path.join(d, f"Fin top part {i} Miggy Left.stl")).reshape(-1, 3) for i in (1, 2, 3)])
    xs = np.linspace(-2, -70, len(FIN_ROWS))
    out = []
    for r, (x, k) in enumerate(zip(xs, FIN_ROWS)):
        s = v[np.abs(v[:, 0] - x) < 3]
        z0, z1 = s[:, 2].min() + 5, s[:, 2].max() - 5
        y = s[:, 1].max() - 6          # sous le diffuseur
        zs = [(z0 + z1) / 2] if k == 1 else list(np.linspace(z0, z1, k))
        if r % 2:
            zs = zs[::-1]
        out += [[x, y, zz] for zz in zs]
    return np.array(out)


def maillage(t):
    """triangles STL -> sommets soudés (0,1 mm) et indices"""
    v = np.round(t.reshape(-1, 3), 1)
    u, inv = np.unique(v, axis=0, return_inverse=True)
    return u, inv.reshape(-1, 3)


def diffuseurs_fin():
    d = os.path.join(V3, "construct-and-final", "Final", "STL", "miggy")
    out = []
    for i in (1, 2, 3):
        v, f = maillage(load(os.path.join(d, f"Fin top part {i} Miggy Left.stl")))
        out.append({"zone": i, "v": np.round(v, 1).ravel().tolist(), "i": f.ravel().tolist()})
    return out


def oreilles():
    """oreille droite (« 19 - WIP & superseded/R_ear_v1.stl », les oreilles de la V1, dans le repère de la tête).
    L'oreille est une coque pliée : un dessus bombé qui retombe en paroi. Le ruban de 40 LEDs court sur la face
    intérieure du dessus, le long de la crête, de la base (sur le casque) à la pointe ; il n'éclaire que le dessus.
    Renvoie les LEDs (base -> pointe) et le maillage de l'oreille."""
    t = load(os.path.join(PROTO, "19 - WIP & superseded", "R_ear_v1.stl"))
    v = t.reshape(-1, 3)
    c = v.mean(0)
    axe = np.linalg.svd(v - c, full_matrices=False)[2][0]       # la longueur de l'oreille
    base = v[np.argmax(v[:, 2] + 0.5 * v[:, 0])]               # l'attache : en haut, à l'avant
    if (base - c) @ axe > 0:
        axe = -axe                                              # de la base vers la pointe
    sl = (v - c) @ axe
    a0, a1 = sl.min(), sl.max()
    # coupes perpendiculaires à la longueur ; dans chacune, la crête (le plus haut) et la face intérieure dessous
    st = (t - c) @ axe
    leds = []
    for f in np.linspace(0.05, 0.95, 40):
        L = a0 + (a1 - a0) * f
        sv = st - L
        pts = []
        for i, j in ((0, 1), (1, 2), (2, 0)):
            m = sv[:, i] * sv[:, j] < 0
            k = (sv[m, i] / (sv[m, i] - sv[m, j]))[:, None]
            pts.append(t[m, i] + (t[m, j] - t[m, i]) * k)
        pts = np.concatenate(pts)
        crete = pts[np.argmax(pts[:, 2])]
        h = np.cross([0, 0, 1.0], axe)
        h /= np.linalg.norm(h)
        pres = pts[np.abs((pts - crete) @ h) < 3]               # l'épaisseur de la coque sous la crête
        dessous = pres[np.argmin(pres[:, 2])]
        leds.append(dessous - np.array([0, 0, 1.5]))
    leds = np.array(leds)
    # le ruban est droit : lissage le long de l'oreille
    ker = np.ones(7) / 7
    leds = np.stack([np.convolve(np.pad(leds[:, k], 3, mode="edge"), ker, "valid") for k in range(3)], 1)
    vv, ff = maillage(t)
    return leds, (vv, ff)


def visiere():
    """la visière teintée (thermoformée, découpée dans le moule) : « VISOR CUT.stl », sous « 15 - Lulu/visor 2026 »,
    exportée Y en haut : (x, -z, y) dans le repère de la tête ; sommets soudés à 0,5 mm pour alléger"""
    t = load(glob.glob(os.path.join(PROTO, "15 - Lulu", "visor 2026", "**", "VISOR CUT.stl"), recursive=True)[0])
    t = t[:, :, [0, 2, 1]] * np.array([1, -1, 1])
    v = np.round(t.reshape(-1, 3) * 2) / 2
    u, inv = np.unique(v, axis=0, return_inverse=True)
    f = inv.reshape(-1, 3)
    f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])]
    return {"v": u.ravel().tolist(), "i": f.ravel().tolist()}


def ecrans():
    import base64
    out = {}
    for m in json.load(open(os.path.join(RACINE, "apercu", "tete", "pieces.json"))):
        if m["k"] in ("scrl", "scrr"):
            v = np.frombuffer(base64.b64decode(m["v"]), np.int16).reshape(-1, 3) / 20
            c = v.mean(0)
            n = np.linalg.svd(v - c)[2][2]
            n *= np.sign(n[1]) * (1 if m["k"] == "scrl" else -1)       # vers l'extérieur
            face = c + n * ((v - c) @ n).max()
            out["gauche" if m["k"] == "scrl" else "droit"] = {"centre": (face + n).round(2).tolist(),
                                                              "normale": n.round(4).tolist(), "rayon": 52}
    return out


def main():
    droit, n = panneaux()
    arc, arcn = arche()
    fg = fin_gauche()
    od, (vO, fO) = oreilles()
    r = lambda a: np.round(a, 2).tolist()
    out = {
        "_note": "généré par moteur/geometrie_tete.py ; repère X avant, Y gauche, Z haut, mm",
        "panneau_droit": r(droit), "panneau_gauche": r(miroir(droit)),
        "normale_droit": r(n), "normale_gauche": r(miroir(n)),
        "arche": r(arc), "arche_normales": r(arcn),
        "fin_gauche": r(fg), "fin_droite": r(miroir(fg)),
        "oreille_droite": r(od), "oreille_gauche": r(miroir(od)),
        # l'oreille droite (la gauche : le miroir) ; le ruban l'éclaire autour de la crête
        "maillage_oreille_droite": {"v": np.round(vO, 1).ravel().tolist(), "i": fO.ravel().tolist()},
        "ecrans": ecrans(),
        "diffuseurs_fin_gauche": diffuseurs_fin(),       # la fin droite : le miroir (Y -> -Y)
    }
    json.dump(visiere(), open(os.path.join(RACINE, "apercu", "tete", "visiere.json"), "w"), separators=(",", ":"))
    p = os.path.join(RACINE, "apercu", "tete", "leds.json")
    json.dump(out, open(p, "w"), separators=(",", ":"))
    print(f"-> {os.path.relpath(p)} : panneaux 2x{len(droit)}, arche {len(arc)}, fins 2x{len(fg)}, oreilles 2x{len(od)}")


if __name__ == "__main__":
    main()
