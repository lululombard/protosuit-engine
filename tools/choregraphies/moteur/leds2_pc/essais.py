#!/usr/bin/env python3
"""Marques d'essai du moteur LED v2 (2026-12-05) : un scénario qui passe par chaque look prévu, puis des marques
tirées au hasard (tous les champs, toutes les valeurs, y compris absurdes). Écrit <base>.json et <base>.bin.
    python3 essais.py <base> [graine] [nb_hasard]"""
import json
import os
import random
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "..", "engine", "choreo"))
from marques2 import encode, ms, temps, NIVEAU  # noqa: E402

base = sys.argv[1]
rnd = random.Random(int(sys.argv[2]) if len(sys.argv) > 2 else 1)
NB = int(sys.argv[3]) if len(sys.argv) > 3 else 400
M = []


def m(**k):
    M.append(k)


TOUT = 31
# 0-6 s : dégradé qui défile depuis le milieu + frémissement + respiration de l'intensité
m(t=0, so=TOUT, ci=0, br=2, A="ff2040", B="4020ff", le=2, re={0: 2, 1: 1},
  mod=[{"c": 2, "f": 2, "pe": temps(4), "de": 0, "a": 1000}])
m(t=0, so=TOUT, ci=1, br=17, re={0: 90, 1: 4, 2: ms(1500)})
m(t=500, so=TOUT, ci=0, mod=[{"c": 8, "f": 0, "pe": temps(2), "de": 60, "a": 255}], du=1500, cb=1)
# 6-12 s : éclats noirs (trous) en milieu -> bouts, puis étincelles blanches synchronisées
m(t=6000, so=TOUT, ci=2, br=16, A="000000", le=2, re={0: 2, 1: 70, 2: ms(10), 3: ms(400), 5: temps(1)})
m(t=9000, so=TOUT, ci=2, A="ffffff", re={4: 255, 0: 1}, du=800)
# 12-16 s : glitch (tranches, synchro, cadence rapide, tient le cycle) puis fin de la respiration
m(t=12000, so=TOUT, ci=3, br=16, A="20ffd0", re={0: 18, 1: 60, 2: 0, 3: 0, 4: 255, 5: temps(0.25)})
m(t=13000, so=TOUT, ci=0, fin=[8], du=2000, cb=1)
m(t=15500, so=TOUT, ci=3, br=0, du=500)
# 16-22 s : stroboscope sur le niveau (carré 1/4 de temps, 15 % allumé), puis arrêt en fondu
m(t=16000, so=TOUT, ci=NIVEAU, mod=[{"c": 8, "f": 4, "r": 38, "pe": temps(0.25), "de": 0, "a": 255}])
m(t=19000, so=TOUT, ci=NIVEAU, fin=[8], du=1000)
m(t=19300, so=TOUT, ci=NIVEAU, fin=[8])            # pendant ce fondu, un arrêt net : il l'emporte (finit plus tôt)
m(t=13500, so=TOUT, ci=0, fin=[8], du=3000, cb=1)  # un arrêt qui finirait plus tard que le fondu en cours : ignoré
# 22-30 s : fondu enchaîné entre sources, blocs, lectures inversées, mélanges, néon en panne, OKLab perçu
m(t=22000, so=TOUT, ci=0, br=3, A="ffaa00", B="0040ff", le=3, re={0: 5, 1: temps(0.5), 2: 100}, du=1500, cb=1)
m(t=23000, so=6, ci=4, br=1, A="300000", B="003000", me=1, re={0: 128}, mod=[{"c": 0, "f": 1, "pe": ms(700), "de": 0, "a": 255}])
m(t=24000, so=24, ci=4, br=1, A="ffffff", me=3, i=200, mod=[{"c": 8, "f": 6, "pe": temps(0.5), "de": 40, "a": 255}])
m(t=25000, so=TOUT, ci=5, br=2, A="00ff00", B="ff00ff", me=2, le=1, re={0: 3, 1: 0, 2: 250}, i=150, cb=0x30, du=900)
m(t=26000, so=TOUT, ci=0, A="40ff80", cb=0x11, du=1200, de=200)
m(t=27000, so=TOUT, ci=NIVEAU, i=90, cb=0x21, du=700)
m(t=28000, so=TOUT, ci=1, br=16, A="000000", re={0: 3, 1: 120, 3: temps(1)}, du=600)   # modificateur -> modificateur
m(t=29000, so=TOUT, ci=4, br=99, du=300)                                            # brique inconnue : aucune
# impulsion (2026-12-05) : unique, relancée par une marque, à cadence (plusieurs à la fois), à contretemps
m(t=3000, so=TOUT, ci=5, br=4, A="ffffff", B="ff0060", me=1, le=2, re={0: 3, 1: 10, 2: temps(1)})
m(t=3300, so=TOUT, ci=5, br=4, re={0: 3, 1: 10, 2: temps(1)})
m(t=3450, so=TOUT, ci=5, br=4, re={0: 3, 1: 10, 2: temps(1)})
m(t=3500, so=TOUT, ci=5, br=4, re={0: 3, 1: 10, 2: temps(1)})
m(t=3600, so=TOUT, ci=5, br=4, re={0: 3, 1: 10, 2: temps(1)})   # 5 en vol : la plus ancienne est oubliée
m(t=8000, so=TOUT, ci=5, br=4, A="20a0ff", B="002040", le=0, re={0: 2, 1: 20, 2: temps(2), 3: temps(0.5), 4: 128})
m(t=16000, so=TOUT, ci=5, br=4, le=3, re={0: 1, 1: 0, 2: ms(700), 3: ms(300)})
m(t=20000, so=TOUT, ci=5, br=4, le=1, re={0: 6, 1: 40, 2: ms(2500), 3: 0}, du=400)
fin_scenario = 30000

# hasard : tous les champs
for _ in range(NB):
    t = fin_scenario + rnd.randrange(0, 40000)
    k = {"t": t, "so": rnd.randrange(1, 32), "ci": rnd.choice([0, 1, 2, 3, 4, 5, NIVEAU, 7, 200]),
         "cb": rnd.choice([0, 1, 2, 3, 4, 5, 16, 17, 32, 33, 48, 49]), "du": rnd.choice([0, 0, 200, 900, 3000]),
         "de": rnd.choice([0, 0, 0, 150])}
    if rnd.random() < 0.4:
        k["br"] = rnd.choice([0, 1, 2, 3, 4, 4, 16, 17, 16, 17, 5])
    for c in ("A", "B"):
        if rnd.random() < 0.4:
            k[c] = "%06x" % rnd.randrange(0, 1 << 24)
    if rnd.random() < 0.4:
        k["i"] = rnd.randrange(0, 256)
    if rnd.random() < 0.2:
        k["me"] = rnd.randrange(0, 4)
    if rnd.random() < 0.3:
        k["le"] = rnd.randrange(0, 4)
    if rnd.random() < 0.5:
        k["re"] = {rnd.randrange(0, 8): rnd.choice([0, 1, 2, 5, 20, 128, 255, 999, temps(rnd.choice([0.25, 1, 2])), ms(rnd.randrange(0, 2000))])
                   for _ in range(rnd.randrange(1, 4))}
    if rnd.random() < 0.3:
        k["mod"] = [{"c": rnd.randrange(0, 9), "f": rnd.randrange(0, 8), "r": rnd.randrange(0, 256), "ph": rnd.randrange(0, 256),
                     "pe": rnd.choice([temps(0.25), temps(1), temps(4), ms(333), ms(1700), 0]),
                     "de": rnd.randrange(0, 300), "a": rnd.randrange(0, 1200)} for _ in range(rnd.randrange(1, 3))]
    if rnd.random() < 0.15:
        k["fin"] = [rnd.randrange(0, 9)]
    M.append(k)

M.sort(key=lambda x: x["t"])
json.dump(M, open(base + ".json", "w"))
open(base + ".bin", "wb").write(b"".join(encode(x) for x in M))
print(f"{len(M)} marques, jusqu'à {M[-1]['t']} ms")
