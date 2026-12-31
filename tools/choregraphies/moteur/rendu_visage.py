#!/usr/bin/env python3
"""Rendu du visage d'une chorégraphie par le vrai firmware de la tête (2026-12-03).

    python3 moteur/rendu_visage.py <morceau.choreo.json> <sortie.bin>

Les événements « head » de la chorégraphie deviennent les commandes que la Teensy reçoit pendant le spectacle
(celles que l'ESP32 lui passe : SET FACE, SET EFFECT, SET BRIGHT, RGB F/B/M), rejouées par le firmware compilé
pour Linux (moteur/simulateur, compilé au besoin). Sortie : FPS images par seconde ; par image, 571 pixels RGB
de la caméra 0 (panneau droit) puis 571 de la caméra 1 (panneau gauche), tous deux dans l'ordre de WS35Pixels.h
(image vue de face pour le droit : sur la tête, le gauche en est le miroir).
Le morceau est rendu par tranches de 20 s en parallèle (chacune démarre avec l'état laissé par les commandes
précédentes) : quelques secondes pour un morceau entier.
La luminosité est rendue au maximum de la tête (254 x le facteur de la chorégraphie) : l'aperçu règle la sienne.
"""
import json
import os
import subprocess
import sys
import tempfile

ICI = os.path.dirname(os.path.abspath(__file__))
SIM = os.path.join(ICI, "simulateur")
BIN = os.path.join(SIM, "sim-rendu")
FPS = 25
PIX = 571


def commandes(choreo):
    """comme choreo_player.apply + le relais de l'ESP32 (mqtt_bridge.cpp)"""
    out = [(0, "SET COLOR 0")]          # le lecteur met la tête en BASE : elle suit la palette RGB
    face = None
    for t, p, v in choreo["head"]:
        if v is None:                   # « celle de l'utilisateur » (éditeur v2) : rien n'est envoyé
            continue
        if p == "palette" and v == "off":   # la tête reprend sa propre palette
            out.append((t, "RGB OFF"))
        elif p == "palette":
            cs = v.split(",")
            out += [(t, "RGB F " + cs[0]), (t, "RGB B " + cs[1])]
            if len(cs) > 2:
                out.append((t, "RGB M " + cs[2]))
        elif p == "bright":
            out.append((t, f"SET BRIGHT {max(1, round(254 * float(v)))}"))
        elif p == "effect":              # un déclencheur : le même effet reposé se rejoue (comme sur le proto)
            out.append((t, f"SET EFFECT {int(v)}"))
        elif p == "face" and v != face:
            out.append((t, f"SET FACE {int(v)}"))
            face = v
    return out


def compile_sim():
    srcs = [os.path.join(SIM, "sim_rendu.cpp")]
    if not os.path.exists(BIN) or any(os.path.getmtime(s) > os.path.getmtime(BIN) for s in srcs):
        subprocess.run(["make", "-s", f"-j{os.cpu_count() or 4}"], cwd=SIM, check=True)


TRANCHE_MS = 20000      # le morceau est rendu par tranches en parallèle
AVANT_MS = 2500         # chaque tranche démarre avec l'état des commandes passées, rejouées pendant le démarrage
MARGE = 40              # puis 40 images (1,6 s) jetées : le temps que le firmware finisse de s'allumer


def tranche(cmds, debut, fin, brut):
    """rend [debut, fin) : les commandes d'avant sont rejouées pendant le démarrage du firmware (temps < 0) ;
    sauf pour la première, la tranche commence MARGE images plus tôt (jetées ensuite)"""
    if debut > 0:
        debut -= MARGE * 1000 / FPS
    lignes = []
    for t, c in cmds:
        if t >= fin:
            break
        lignes.append((max(t - debut, -AVANT_MS), c))
    with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False) as f:
        for t, c in lignes:
            f.write(f"{int(t)} {c}\n")
        nom = f.name
    return nom, subprocess.Popen([BIN, nom, brut, str(FPS), str(int(fin - debut - 1000 / FPS / 2)), str(int(debut))])


def rendu(choreo_path, sortie):
    compile_sim()
    choreo = json.load(open(choreo_path))
    cmds = commandes(choreo)
    dur = int(choreo["duration_ms"])
    n_img = int(dur * FPS / 1000) + 1                     # images 0..dur comme un rendu d'un seul tenant
    pas = TRANCHE_MS
    bornes = [(k * pas, min((k + 1) * pas, n_img * 1000 / FPS)) for k in range(int(n_img * 1000 / FPS // pas) + 1)]
    bornes = [(a, b) for a, b in bornes if b > a]
    taches = [tranche(cmds, a, b, f"{sortie}.{k}.deux") for k, (a, b) in enumerate(bornes)]
    data = bytearray()
    try:
        for k, (nom, pr) in enumerate(taches):
            if pr.wait() != 0:
                raise RuntimeError(f"sim-rendu : tranche {k} en échec")
            morceau = open(f"{sortie}.{k}.deux", "rb").read()
            data += morceau[MARGE * 2 * PIX * 3:] if k else morceau
    finally:
        for k, (nom, pr) in enumerate(taches):
            pr.wait()
            os.unlink(nom)
            if os.path.exists(f"{sortie}.{k}.deux"):
                os.unlink(f"{sortie}.{k}.deux")
    # les deux caméras voient la même image, la gauche dans l'ordre inverse ; certains effets (glitch...) les font
    # diverger : on garde les deux, la gauche remise dans l'ordre de WS35Pixels
    n = len(data) // (2 * PIX * 3)
    out = bytearray()
    ecarts = 0
    for i in range(n):
        a = data[i * 2 * PIX * 3:(i * 2 + 1) * PIX * 3]
        b = data[(i * 2 + 1) * PIX * 3:(i * 2 + 2) * PIX * 3]
        b = b"".join(b[j * 3:j * 3 + 3] for j in range(PIX - 1, -1, -1))
        ecarts += a != b
        out += a + b
    open(sortie, "wb").write(out)
    meta = {"fps": FPS, "pixels": PIX, "images": n, "panneaux": 2, "panneaux_differents": ecarts}
    json.dump(meta, open(sortie[:-4] + ".json" if sortie.endswith(".bin") else sortie + ".json", "w"))
    print(f"visage : {n} images ({n / FPS:.0f} s) -> {os.path.relpath(sortie)}"
          + (f" ; {ecarts} images où les deux panneaux diffèrent" if ecarts else ""))
    return meta


if __name__ == "__main__":
    rendu(sys.argv[1], sys.argv[2])
