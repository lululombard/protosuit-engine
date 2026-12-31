#!/usr/bin/env python3
"""Une première mise en scène tirée de la beatmap osu! (2026-12-03), pour ne pas partir de rien.

    python3 moteur/depuis_osu.py <beatmap.osu>      affiche la proposition (direction.json)

Les sections sont coupées là où la beatmap marque déjà la structure du morceau, chaque limite calée sur la mesure :
    - début et fin des kiai (les refrains, posés dans osu!) ;
    - pauses (breaks) ;
    - marque-pages de l'éditeur d'osu! ([Editor] Bookmarks, Ctrl+B dans osu!) : le moyen de couper où on veut ;
    - changements de tempo (lignes rouges) ;
    - première et dernière note ;
    - et une partie de plus de 24 mesures est coupée en phrases de 16 mesures.
Chaque section reçoit une carte de départ : avant la première note ou pendant une pause -> pause_respire, kiai ->
refrain_noir_blanc, partie courte juste avant un kiai -> montee, après la dernière note -> fondu, sinon
groove + gauche_droite. Les couleurs viennent du clip. Tout se change ensuite dans l'éditeur.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import compile_choreo  # noqa: E402


def marque_pages(path):
    for raw in open(path, encoding="utf-8-sig"):
        s = raw.strip()
        if s.startswith("Bookmarks:"):
            return [int(x) for x in s.split(":", 1)[1].split(",") if x.strip().lstrip("-").isdigit()]
    return []


def proposition(osu, titre=""):
    general, tps, objs, breaks = compile_choreo.parse_osu(osu)
    if not objs:
        return {"sections": [{"t": 0, "style": "groove"}]}
    rouges = [tp for tp in tps if tp["uninh"]]

    def rouge(t):
        r = rouges[0] if rouges else {"t": 0, "bl": 500}
        for x in rouges:
            if x["t"] <= t + 1:
                r = x
        return r

    def mesure(t):
        r = rouge(t)
        u = r["bl"] * 4
        return int(round(r["t"] + round((t - r["t"]) / u) * u))

    def fin_objet(o):
        if o["type"] & 8:
            return o.get("end", o["t"])
        if o["type"] & 2:
            bl, sv = rouge(o["t"])["bl"], 1.0
            for tp in tps:
                if tp["t"] > o["t"] + 1:
                    break
                sv = 1.0 if tp["uninh"] else -100 / tp["bl"]
            return o["t"] + o["length"] / (general.get("SliderMultiplier", 1.4) * 100 * sv) * bl * o["slides"]
        return o["t"]

    premiere = objs[0]["t"]
    derniere = max(fin_objet(o) for o in objs)
    # kiai : intervalles
    kiais, debut = [], None
    for tp in tps:
        if tp["kiai"] and debut is None:
            debut = tp["t"]
        elif not tp["kiai"] and debut is not None:
            kiais.append((debut, tp["t"]))
            debut = None
    if debut is not None:
        kiais.append((debut, derniere))
    bornes = {0}
    if premiere > 2000:
        bornes.add(premiere)
    for a, b in kiais:
        bornes |= {a, b}
    for a, b in breaks:
        bornes |= {a, b}
    bornes |= set(marque_pages(osu))
    for i in range(1, len(rouges)):
        if abs(rouges[i]["bl"] - rouges[i - 1]["bl"]) > 0.01 * rouges[i - 1]["bl"]:
            bornes.add(rouges[i]["t"])
    bornes.add(derniere)
    # calées sur la mesure ; deux limites à moins d'une mesure l'une de l'autre n'en font qu'une
    cal = sorted({0 if b < 1 else mesure(b) for b in bornes})
    propres = []
    for b in cal:
        if b < 0:
            continue
        if propres and b - propres[-1] < rouge(b)["bl"] * 4 * 0.9:
            continue
        propres.append(b)

    # une partie de plus de 24 mesures est coupée en phrases de 16 mesures (des points d'accroche pour l'éditeur)
    coupees = []
    for i, a in enumerate(propres):
        coupees.append(a)
        b = propres[i + 1] if i + 1 < len(propres) else derniere
        u = rouge(a)["bl"] * 4
        while b - coupees[-1] > 24 * u:
            coupees.append(int(round(coupees[-1] + 16 * u)))
    propres = coupees

    def dans_kiai(a, b):
        tot = sum(max(0, min(b, y) - max(a, x)) for x, y in kiais)
        return tot > 0.5 * (b - a)

    def dans_pause(a, b):
        return any(x - 1000 <= a and b <= y + 1000 for x, y in breaks)

    sections, n = [], {"refrain": 0, "partie": 0, "pause": 0}
    for i, a in enumerate(propres):
        b = propres[i + 1] if i + 1 < len(propres) else derniere + 4000
        notes = sum(1 for o in objs if a <= o["t"] < b)
        mesures = (b - a) / (rouge(a)["bl"] * 4)
        if a >= mesure(derniere) and notes == 0:
            sc = {"t": a, "style": "fondu", "_": "fin"}
        elif notes == 0 and a < premiere:
            sc = {"t": a, "style": "pause_respire", "_": "intro (avant la première note)"}
        elif notes == 0 or dans_pause(a, b):
            n["pause"] += 1
            sc = {"t": a, "style": "pause_respire", "_": f"pause {n['pause']}"}
        elif dans_kiai(a, b):
            n["refrain"] += 1
            sc = {"t": a, "style": "refrain_noir_blanc", "_": f"refrain {n['refrain']} (kiai)"}
        elif i + 1 < len(propres) and dans_kiai(propres[i + 1], propres[i + 2] if i + 2 < len(propres) else derniere) \
                and mesures <= 8:
            sc = {"t": a, "style": "montee", "_": "montée vers le refrain"}
        else:
            n["partie"] += 1
            sc = {"t": a, "style": ["groove", "gauche_droite"], "_": f"partie {n['partie']}"}
        sc["_"] += f" · {round(mesures)} mesures"
        sections.append(sc)
    sections[0]["t"] = 0
    return {
        "_doc": f"Mise en scène de {titre} proposée depuis la beatmap (kiai, pauses, marque-pages, tempo), à "
                "retoucher dans l'éditeur.",
        "accents": [],
        "sections": sections,
    }


if __name__ == "__main__":
    print(json.dumps(proposition(sys.argv[1]), ensure_ascii=False, indent=1))
