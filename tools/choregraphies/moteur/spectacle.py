#!/usr/bin/env python3
"""Les spectacles (2026-12-03) : le fichier que joue la régie du Pi, ses marques, et la conversion des anciennes
chorégraphies. Référence : SPECTACLE-PROTOCOLE.md.

    python3 moteur/spectacle.py convertit <x.choreo.json> [<x.spectacle.json>]
        ancienne chorégraphie (images à 25 /s du mode scène) -> spectacle (marques), à l'identique
    python3 moteur/spectacle.py compare <x.choreo.json> <x.spectacle.json>
        rend les deux avec le moteur du PC (zones_pc) et mesure les écarts LED par LED
    python3 moteur/spectacle.py binaire <x.spectacle.json> <marques.bin>
        les marques des bandes au format du fil (pour zones_pc)

Un spectacle (JSON) :
    {"version": 1, "source": ..., "duree_ms": ..., "tempo": [{"t", "temps_ms", "par_mesure"}],
     "marques": [marque, ...]  (triées par instant), "tete": [[t, "face"|"effect"|"bright"|"palette", valeur], ...]}
Une marque (clés courtes : il y en a des milliers) :
    t instant ms ; so sorties (masque : 1 arche, 2 oreille G, 4 oreille D, 8 fin G, 16 fin D) ;
    ca calque (0..3, 7 = niveau) ; puis seulement ce qui change :
    ef effet (numéro) ; pa {numéro: valeur} ; A, B "rrggbb" ; i intensité 0..255 ; me mélange ;
    de délai ms ; du durée ms ; cb courbe (octet : 0..5 + 16 OKLab + 32 perçue)
"""
import json
import os
import struct
import subprocess
import sys

ICI = os.path.dirname(os.path.abspath(__file__))
ZONES_PC = os.path.join(ICI, "zones_pc", "zones-pc")
sys.path.insert(0, ICI)
import catalogue  # noqa: E402

NIVEAU = 7
TOUTES = 31
COURBES = {"lineaire": 0, "douce": 1, "accelere": 2, "ralentit": 3, "nette": 4, "expo": 5}
OKLAB, PERCUE = 16, 32
EFFETS = {e["nom"]: e["n"] for e in catalogue.charge()["effets"]}
TOTAL_LEDS = sum(s["leds"] for s in catalogue.charge()["sorties"])


# ---------------------------------------------------------------- fil : le même code que la régie du Pi
sys.path.insert(0, os.path.join(ICI, "..", "..", "..", "engine", "choreo"))
from marques import encode, paquets, etat_a  # noqa: E402,F401


def binaire(sp, path):
    with open(path, "wb") as f:
        for m in sp["marques"]:
            f.write(encode(m))


# ---------------------------------------------------------------- conversion des anciennes chorégraphies
def _segments(vals, tol, utile=None):
    """découpe une suite de vecteurs en segments linéaires : [(k0, k1), ...] ; sur chaque segment, l'interpolation
    entre vals[k0] et vals[k1] reste à moins de tol de chaque valeur (seulement là où utile[k] est vrai)"""
    n = len(vals)
    segs, k0 = [], 0
    while k0 < n - 1:
        k1 = k0 + 1
        while k1 + 1 < n:
            c = k1 + 1
            a, b = vals[k0], vals[c]
            ok = True
            for k in range(k0 + 1, c):
                if utile is not None and not utile[k]:
                    continue
                f = (k - k0) / (c - k0)
                if any(abs(a[j] + (b[j] - a[j]) * f - vals[k][j]) > tol for j in range(len(a))):
                    ok = False
                    break
            if not ok:
                break
            k1 = c
        segs.append((k0, k1))
        k0 = k1
    return segs


def _hex(c):
    return "".join(f"{max(0, min(255, int(round(x)))):02x}" for x in c)


def convertit(choreo, source=""):
    d = json.load(open(choreo))
    fr = d["strips"]
    n = len(fr)
    ts = [int(f[0]) for f in fr]
    A = [tuple(int(f[1][i:i + 2], 16) for i in (0, 2, 4)) for f in fr]
    B = [tuple(int(f[2][i:i + 2], 16) for i in (0, 2, 4)) for f in fr]
    gl = [f[3] for f in fr]
    ho = [f[4] for f in fr]
    ev = [f[5] for f in fr]
    zones = [f[6:11] if len(f) >= 11 else [255] * 5 for f in fr]
    autre = [tuple(b[j] + (a[j] - b[j]) * h / 255 for j in range(3)) for a, b, h in zip(A, B, ho)]
    M = []

    def ajoute(k0, k1, champs, **v):
        m = {"t": ts[k0], "du": ts[k1] - ts[k0] if k1 > k0 else 0}
        m.update(champs)
        m.update(v)
        M.append(m)

    code, alt, glitch = EFFETS["code"], EFFETS["alternance"], EFFETS["glitch"]
    # état de départ
    M.append({"t": 0, "so": TOUTES, "ca": 0, "ef": code if ev[0] != 1 else alt,
              "pa": {0: ho[0]} if ev[0] != 1 else {}, "A": _hex(A[0]), "B": _hex(B[0])})
    M.append({"t": 0, "so": TOUTES, "ca": 1, "ef": glitch, "pa": {0: gl[0]}, "A": _hex(autre[0])})
    for s in range(5):
        M.append({"t": 0, "so": 1 << s, "ca": NIVEAU, "i": zones[0][s]})
    # couleurs A et B du calque 0
    for k0, k1 in _segments(A, 2.0):
        ajoute(k0, k1, {"so": TOUTES, "ca": 0}, A=_hex(A[k1]))
    for k0, k1 in _segments(B, 2.0):
        ajoute(k0, k1, {"so": TOUTES, "ca": 0}, B=_hex(B[k1]))
    # effet du calque 0 : code (mélange = l'hôte) ou alternance
    for k in range(1, n):
        if ev[k] != ev[k - 1]:
            if ev[k] == 1:
                M.append({"t": ts[k], "so": TOUTES, "ca": 0, "ef": alt})
            else:
                M.append({"t": ts[k], "so": TOUTES, "ca": 0, "ef": code, "pa": {0: ho[k]}})
    hv = [(h,) for h in ho]
    utile_h = [e != 1 for e in ev]
    for k0, k1 in _segments(hv, 3.0, utile_h):
        if ev[k0] == 1 and ev[k1] == 1:
            continue
        if ev[k0] == 1 or ev[k1] == 1:
            continue                          # la marque d'effet au retour du code porte déjà l'hôte
        ajoute(k0, k1, {"so": TOUTES, "ca": 0}, pa={0: ho[k1]})
    # glitch (calque 1) : la force, et sa couleur A (l'« autre » hôte), seulement quand il se voit
    for k0, k1 in _segments([(g,) for g in gl], 3.0):
        ajoute(k0, k1, {"so": TOUTES, "ca": 1}, pa={0: gl[k1]})
    utile_g = [g > 8 for g in gl]
    for k0, k1 in _segments(autre, 2.0, utile_g):
        if not any(utile_g[k0:k1 + 1]):
            continue
        ajoute(k0, k1, {"so": TOUTES, "ca": 1}, A=_hex(autre[k1]))
    # niveaux des 5 sorties (paquet : arche, oreille G, oreille D, fin G, fin D = l'ordre des sorties)
    for s in range(5):
        zs = [(z[s],) for z in zones]
        for k0, k1 in _segments(zs, 2.0):
            ajoute(k0, k1, {"so": 1 << s, "ca": NIVEAU}, i=zones[k1][s])
    # tri : par instant ; à instant égal, les marques d'effet d'abord (elles remettent les paramètres)
    M.sort(key=lambda m: (m["t"], 0 if "ef" in m else 1))
    for m in M:
        if m.get("du") == 0:
            m.pop("du")
    return {"version": 1, "source": source or os.path.basename(choreo), "duree_ms": d["duration_ms"],
            "tempo": [], "marques": M, "tete": d["head"],
            "_doc": "converti depuis l'ancienne chorégraphie (images du mode scène) : fondus linéaires en RVB, "
                    "à l'identique de l'ancien rendu"}


# ---------------------------------------------------------------- comparaison
def scene_bin(choreo, path):
    d = json.load(open(choreo))
    with open(path, "wb") as f:
        for fr in d["strips"]:
            z = fr[6:11] if len(fr) >= 11 else [255] * 5
            f.write(struct.pack("<I", int(fr[0])) + bytes.fromhex(fr[1]) + bytes.fromhex(fr[2])
                    + bytes([fr[3], fr[4], fr[5]] + list(z)))
    return d


def compare(choreo, spectacle, tmp="/tmp"):
    import numpy as np
    d = scene_bin(choreo, os.path.join(tmp, "ancien.bin"))
    sp = json.load(open(spectacle))
    binaire(sp, os.path.join(tmp, "marques.bin"))
    fin = int(d["strips"][-1][0])
    args = ["0", str(fin), "40"]
    subprocess.run([ZONES_PC, "ancien", os.path.join(tmp, "ancien.bin"), *args, os.path.join(tmp, "ancien.rgb")], check=True)
    subprocess.run([ZONES_PC, "rend", os.path.join(tmp, "marques.bin"), *args, os.path.join(tmp, "nouveau.rgb")], check=True)
    a = np.fromfile(os.path.join(tmp, "ancien.rgb"), np.uint8).reshape(-1, TOTAL_LEDS, 3).astype(int)
    b = np.fromfile(os.path.join(tmp, "nouveau.rgb"), np.uint8).reshape(-1, TOTAL_LEDS, 3).astype(int)
    e = np.abs(a - b).max(axis=2)
    par_image = e.max(axis=1)
    return {"images": len(a), "marques": len(sp["marques"]),
            "ecart_moyen": round(float(e.mean()), 3),
            "leds_a_3_pres": round(float((e <= 3).mean() * 100), 3),
            "images_parfaites_a_3_pres": round(float((par_image <= 3).mean() * 100), 2),
            "pire": int(e.max()), "pire_image_t": int(par_image.argmax() * 40)}


if __name__ == "__main__":
    a = sys.argv[1:]
    if a and a[0] == "convertit":
        out = a[2] if len(a) > 2 else a[1].replace(".choreo.json", ".spectacle.json")
        sp = convertit(a[1])
        json.dump(sp, open(out, "w"), separators=(",", ":"), ensure_ascii=False)
        print(f"{out}: {len(sp['marques'])} marques, {os.path.getsize(out) // 1024} Ko")
    elif a and a[0] == "compare":
        print(json.dumps(compare(a[1], a[2]), ensure_ascii=False))
    elif a and a[0] == "binaire":
        binaire(json.load(open(a[1])), a[2])
    else:
        print(__doc__)
