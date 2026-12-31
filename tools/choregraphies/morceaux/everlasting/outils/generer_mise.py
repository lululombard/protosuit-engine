#!/usr/bin/env python3
"""Everlasting, mise v2 reconstruite (2026-12-05) à partir de beatmap.osu (les couleurs : celles du clip).
python3 ev_mise.py <dossier du morceau>  -> écrit everlasting.mise.json

Règles : temps fort (1er temps de la mesure) = fins ET oreilles ensemble ; les autres temps alternent fins /
oreilles (coup -> fins, clap -> oreilles ; que des coups : un temps sur deux). Finish = accent blanc partout.
"""
import json
import os
import random
import sys

D = sys.argv[1]
ARCHE, OREILLES, FINS, TOUT = 1, 6, 24, 31
NIV = 240
BL, T0 = 425.531914893617, 1200
MESURE = 4 * BL
BLOC = 32 * BL            # 8 mesures
rnd = random.Random(11)


def nid(p):
    return p + "ev" + "".join(rnd.choice("abcdefghijklmnopqrstuvwxyz0123456789") for _ in range(8))


def temps(n):
    return max(1, round(n * 96))


def ms(v):
    return 0x8000 | int(v)


def bt(t):                 # le temps (entier) d'un instant
    return round((t - T0) / BL)


def tb(b):                 # l'instant d'un temps
    return T0 + b * BL


# ------------------------------------------------------------------ la beatmap
objs = []
sec = None
for raw in open(os.path.join(D, "beatmap.osu"), encoding="utf-8-sig"):
    s = raw.strip()
    if s.startswith("["):
        sec = s
        continue
    if sec != "[HitObjects]" or not s:
        continue
    f = s.split(",")
    t, ty, hs = int(f[2]), int(f[3]), int(f[4])
    fin = t
    if ty & 2:
        fin = t + float(f[7]) / (1.4 * 100) * BL * int(f[6])
    if ty & 8:
        fin = int(f[5])
    objs.append({"t": t, "hs": hs, "slider": bool(ty & 2), "spinner": bool(ty & 8), "fin": fin})
objs.sort(key=lambda o: o["t"])
for i, o in enumerate(objs):
    av = objs[i - 1]["t"] if i else -1e9
    ap = objs[i + 1]["t"] if i + 1 < len(objs) else 1e9
    o["rafale"] = min(o["t"] - av, ap - o["t"]) < 300      # double-croches et plus serré
    o["fort"] = abs((o["t"] - T0) / BL - bt(o["t"])) < 0.05 and bt(o["t"]) % 4 == 0

# ------------------------------------------------------------------ les presets (dt en temps)
P = {}


def preset(cle, nom, couleur, marques):
    P[cle] = {"id": nid("p"), "nom": nom, "couleur": couleur, "marques": marques}


def flash(so, du, eteint=0):
    m = [{"dt": 0, "so": so, "ci": 1, "i": 255}, {"dt": 0.02, "so": so, "ci": 1, "i": 0, "du": du, "cb": 3}]
    if eteint:
        m.append({"dt": 0, "so": eteint, "ci": 1, "i": 0})
    return m


# coups : flash du calque 1 (couleur posée par la section) qui retombe ; l'autre groupe s'éteint net (alternance)
preset("fins", "coup fins", "#7dff3a", flash(FINS, 240, OREILLES))
preset("oreilles", "coup oreilles", "#c0a0ff", flash(OREILLES, 280, FINS))
# temps fort : fins et oreilles ensemble, et une impulsion part du nez
preset("fort", "temps fort : fins + oreilles", "#ffffff", flash(FINS | OREILLES, 320) + [
    {"dt": 0, "so": ARCHE, "ci": 2, "br": 4, "le": 2, "re": {"0": 2, "1": 10, "2": temps(1)}}])
# temps fort doux (fin du morceau, intro) : la même chose, plus lente
preset("fort_doux", "temps fort doux", "#88e5aa", [
    {"dt": 0, "so": FINS | OREILLES, "ci": 1, "i": 200, "du": 80, "cb": 3},
    {"dt": 0.25, "so": FINS | OREILLES, "ci": 1, "i": 0, "du": 900, "cb": 3},
    {"dt": 0, "so": ARCHE, "ci": 2, "br": 4, "le": 2, "re": {"0": 3, "1": 18, "2": temps(2)}}])
# accent (finish) : tout en blanc un instant, une impulsion large part du nez
preset("accent", "accent : tout en blanc", "#ffd020", [
    {"dt": 0, "so": TOUT, "ci": 4, "i": 255}, {"dt": 0.02, "so": TOUT, "ci": 4, "i": 0, "du": 600, "cb": 3},
    {"dt": 0, "so": ARCHE, "ci": 2, "br": 4, "le": 2, "re": {"0": 6, "1": 20, "2": temps(1.5)}}])
# rafale (double-croches) : une impulsion rapide dans les oreilles
preset("rafale", "rafale : impulsion des oreilles", "#20e0ff", [
    {"dt": 0, "so": OREILLES, "ci": 2, "br": 4, "le": 0, "re": {"0": 2, "1": 5, "2": temps(0.75)}}])
# notes tenues de l'intro (2026-12-05) : tout s'allume tant que la note tient, tout s'éteint entre deux.
# La durée vient des sliders osu (les notes tenues de la beatmap) : longueur / (SliderMultiplier x 100 x SV) temps,
# ici 105 / 140 = 3/4 de temps (SV = 1, aucun point de timing hérité ne le change). Tous les sliders de l'intro sont
# identiques, d'où un seul preset.
TENUE = next((o["fin"] - o["t"]) / BL for o in objs if o["slider"])
preset("tenue", "note tenue : tout allumé", "#c080ff", [
    {"dt": 0, "so": TOUT, "ci": NIV, "i": 255, "du": 40, "cb": 1},
    {"dt": round(TENUE, 3), "so": TOUT, "ci": NIV, "i": 0, "du": 120, "cb": 3}])
# la dernière note de l'intro (temps 28) décroît lentement jusqu'au drop : la lumière la suit
preset("tenue_longue", "note tenue longue : s'éteint avec le son", "#a060ff", [
    {"dt": 0, "so": TOUT, "ci": NIV, "i": 255, "du": 40, "cb": 1},
    {"dt": 0.5, "so": TOUT, "ci": NIV, "i": 0, "du": round(3 * BL), "cb": 3}])
# stroboscope : le niveau en carré, 1/4 de temps, 15 % allumé, pendant 2 temps (une oscillation à durée)
preset("strobe", "stroboscope (2 temps)", "#ffffff", [
    {"dt": 0, "so": TOUT, "ci": NIV, "mod": [{"c": 8, "f": 4, "r": 38, "pe": temps(0.25), "de": 0, "a": 255}],
     "pendant": 2}])


# ------------------------------------------------------------------ les sections
def fond_degrade(A, B, i, rep=1, le=2, mod=None):
    d = {"so": ARCHE, "ci": 0, "br": 2, "A": A, "B": B, "le": le, "i": i, "re": {"0": rep, "1": 1, "2": 0}}
    if mod:
        d["mod"] = [mod]
    return d


def calques_rythme(c_fins, c_oreilles, c_arche=None):
    """calque 1 (coups) et 4 (accents) prêts, éteints ; calque 2 (impulsions)"""
    return [
        {"so": FINS, "ci": 1, "br": 1, "A": c_fins, "me": 1, "i": 0},
        {"so": OREILLES, "ci": 1, "br": 1, "A": c_oreilles, "me": 1, "i": 0},
        {"so": ARCHE, "ci": 1, "br": 1, "A": c_arche or c_oreilles, "me": 1, "i": 0},
        {"so": TOUT, "ci": 4, "br": 1, "A": "ffffff", "me": 1, "i": 0},
        {"so": TOUT, "ci": 2, "br": 0, "A": "ffffff", "B": c_fins, "me": 1},
    ]


def lueur(so, A, i, pe=None, de=0, a=0):
    d = {"so": so, "ci": 0, "br": 1, "A": A, "i": i}
    if pe:
        d["mod"] = [{"c": 8, "f": 0, "pe": temps(pe), "de": de, "a": a}]
    return d


def scie(pe):
    return {"c": 2, "f": 2, "pe": temps(pe), "de": 0, "a": 1000}


def sinus(pe, de=0, a=1000, c=2):
    return {"c": c, "f": 0, "pe": temps(pe), "de": de, "a": a}


def eclats_arche(dens, A="ffffff"):
    return {"so": ARCHE, "ci": 3, "br": 16, "A": A, "re": {"0": 1, "1": dens, "2": ms(20), "3": ms(500), "5": temps(0.5)}}


def fremissement(so, prof, taille=8, pe=8):
    return {"so": so, "ci": 3, "br": 17, "re": {"0": prof, "1": taille, "2": temps(pe)}}


SECTIONS = []


def section(t, nom, defauts, regles, fondu=1200, niveau=255):
    SECTIONS.append({"t": t, "nom": nom, "defauts": defauts, "regles": regles, "fondu": fondu, "niveau": niveau})


def alterne(par_clap):
    """temps fort : fins + oreilles ; sinon coup -> fins, clap -> oreilles (ou un temps sur deux s'il n'y a que des
    coups) ; finish -> accent ; double-croches -> rafale"""
    def f(o):
        if o["hs"] & 4:
            return "accent"
        if o["rafale"]:
            return "rafale"
        if o["fort"]:
            return "fort"
        if par_clap:
            return "oreilles" if o["hs"] & 8 else "fins"
        return "fins" if bt(o["t"]) % 2 == 0 else "oreilles"
    return f


# ------------------------------------------------------------------ les couleurs : celles de la vidéo (2026-12-06)
# couleurs_video.json (analyse_couleurs.py) : la palette (c1, c2) ne change qu'aux vrais changements du clip.
# Dans les réglages, les couleurs sont des rôles : "c1", "c2" (c2 absent = c1), "c1s" / "c2s" (versions sombres),
# ou une couleur fixe ("ffffff"). Une section prend la palette en cours à son début ; un changement de palette au
# milieu d'une section pose des marques de couleur (fondu court) sur les calques qui portent des rôles.
PALETTES = json.load(open(os.path.join(D, "couleurs_video.json")))["changements"]
ROLES = ("c1", "c2", "c1s", "c2s")
FONDU_COULEUR = 150


def palette_a(t):
    return [p for p in PALETTES if p["t"] <= t + 5][-1]


def sombre(h, f=0.3):
    return "".join(f"{round(int(h[k:k + 2], 16) * f):02x}" for k in (0, 2, 4))


def couleur(role, pal):
    if role not in ROLES:
        return role
    c = pal["c1"] if role.startswith("c1") else (pal["c2"] or pal["c1"])
    return sombre(c) if role.endswith("s") else c


def resoudre(d, pal):
    d = dict(d)
    for k in ("A", "B"):
        if k in d:
            d[k] = couleur(d[k], pal)
    return d


# 1. intro : noir, tout s'allume sur les notes tenues
section(0, "intro : notes tenues", [
    fond_degrade("c1", "c2", 200),
    lueur(FINS, "c1", 200),
    lueur(OREILLES, "c2", 200),
    *calques_rythme("c1", "c2"),
], lambda o: "tenue" if o["slider"] else ("tenue_longue" if bt(o["t"]) == 28 else None), fondu=0, niveau=0)

# 2. la basse et les coups : alternance
section(tb(32), "la basse arrive : fins / oreilles en alternance", [
    fond_degrade("c1", "c2", 120, mod=scie(8)),
    fremissement(ARCHE, 110),
    *calques_rythme("c1", "c2"),
], alterne(par_clap=True), fondu=0)     # le drop : pas de fondu, ça flashe d'un coup

# 3. pause : très bas, puis la montée (son tournant)
section(tb(64), "pause", [
    fond_degrade("c1s", "c1", 70, mod=sinus(16)),
    lueur(FINS | OREILLES, "c1s", 40, pe=8, de=10, a=60),
    *calques_rythme("c1", "c1"),
], lambda o: None, fondu=2500)

# 4-5. passage fort (le gimmick) : que des coups -> un temps sur deux ; le second plus dense
section(tb(96), "passage fort 1", [
    fond_degrade("c1", "c2", 150, rep=2, mod=scie(2)),
    eclats_arche(35),
    *calques_rythme("c1", "ffffff", "c1"),
    {"so": OREILLES, "ci": 2, "br": 0, "A": "ffffff", "B": "c1", "me": 1},
], alterne(par_clap=False), fondu=250)
section(tb(128), "passage fort 2", [
    fond_degrade("c1s", "c1", 140, rep=3, mod=scie(1.5)),
    eclats_arche(55, "c2"),
    *calques_rythme("c2", "c1", "c2"),
    {"so": OREILLES, "ci": 2, "br": 0, "A": "ffffff", "B": "c1", "me": 1},
], alterne(par_clap=False), fondu=600)

# 6. fin du gimmick : coups / claps
section(tb(160), "fin du gimmick", [
    fond_degrade("c1", "c2", 120, mod=scie(4)),
    eclats_arche(20, "c2"),
    *calques_rythme("c1", "c2"),
], alterne(par_clap=True), fondu=1500)

# 7. pause 2, puis la montée vers le filtre
section(tb(192), "pause 2", [
    fond_degrade("c1s", "c1", 70, mod=sinus(16)),
    lueur(FINS | OREILLES, "c1s", 40, pe=8, de=10, a=60),
    *calques_rythme("c1", "c1"),
], lambda o: None, fondu=2500)

# 8. le filtre : étouffé, derrière une vitre
section(tb(224), "filtre : étouffé", [
    fond_degrade("c1", "c2", 60, mod=sinus(8)),
    fremissement(ARCHE, 190, taille=10, pe=12),
    lueur(FINS | OREILLES, "c1", 45, pe=2, de=15, a=70),
    *calques_rythme("c1", "c2"),
], lambda o: "fort_doux", fondu=800)

# 9-11. le passage fort revient
section(tb(240), "passage fort 3 : ça repart", [
    fond_degrade("c1", "c2", 140, rep=2, mod=scie(2)),
    eclats_arche(30),
    *calques_rythme("c1", "ffffff", "c1"),
    {"so": OREILLES, "ci": 2, "br": 0, "A": "ffffff", "B": "c1", "me": 1},
], alterne(par_clap=False), fondu=1500)
section(tb(256), "passage fort 4", [
    fond_degrade("c1", "c2", 150, rep=2, mod=scie(1)),
    eclats_arche(60, "ffffff"),
    *calques_rythme("c1", "ffffff", "c1"),
    {"so": OREILLES, "ci": 2, "br": 0, "A": "ffffff", "B": "c1", "me": 1},
], alterne(par_clap=True), fondu=0)
section(tb(288), "passage fort 5", [
    fond_degrade("c1s", "c1", 150, rep=3, mod=scie(1.5)),
    eclats_arche(50, "c2"),
    *calques_rythme("c2", "c1", "c2"),
    {"so": OREILLES, "ci": 2, "br": 0, "A": "ffffff", "B": "c2", "me": 1},
], alterne(par_clap=True), fondu=300)

# 12. la fin : des temps forts espacés, doux
section(tb(320), "la fin : ça s'espace", [
    fond_degrade("c1s", "c1", 100, mod=sinus(8)),
    *calques_rythme("c1", "c2"),
], lambda o: "rafale" if o["rafale"] else "fort_doux", fondu=2000)

section(tb(349), "dernières notes", [
    fond_degrade("c1s", "c1", 80, mod=sinus(8)),
    *calques_rythme("c1", "c1"),
], lambda o: "rafale" if o["rafale"] else "fort_doux", fondu=600)

# ------------------------------------------------------------------ assemblage
sections, poses, marques = [], [], []
for k, s in enumerate(SECTIONS):
    fin = SECTIONS[k + 1]["t"] if k + 1 < len(SECTIONS) else 1e9
    d = [resoudre(x, palette_a(s["t"])) for x in s["defauts"]]
    for p in PALETTES:
        if s["t"] + 5 < p["t"] < fin - 5:
            for x in s["defauts"]:
                if any(x.get(k) in ROLES for k in ("A", "B")):
                    m = {"id": nid("m"), "t": p["t"], "so": x["so"], "ci": x["ci"], "du": FONDU_COULEUR, "cb": 49}
                    m.update({k: couleur(x[k], p) for k in ("A", "B") if k in x})
                    marques.append(m)
    d.append({"so": TOUT, "ci": NIV, "i": s["niveau"]})
    sections.append({"id": nid("s"), "t": round(s["t"]), "nom": s["nom"], "mode": "bloc",
                     "fondu": {"du": s["fondu"], "cb": 49} if s["fondu"] else {}, "defauts": d})
    for o in objs:
        if not s["t"] - 5 <= o["t"] < fin - 5:
            continue
        if o["spinner"]:
            continue
        cle = s["regles"](o)
        if cle:
            poses.append({"id": nid("q"), "preset": P[cle]["id"], "t": o["t"]})

# les montées (sons tournants) : des impulsions de plus en plus serrées depuis le nez, l'arche monte, les fins et
# oreilles respirent de plus en plus vite ; strobe sur les 2 derniers temps
for o in objs:
    if not o["spinner"]:
        continue
    a, b = o["t"], o["fin"]
    marques.append({"id": nid("m"), "t": a, "so": ARCHE, "ci": 2, "br": 4, "A": "ffffff", "B": palette_a(a)["c1"], "me": 1, "le": 2,
                    "re": {"0": 3, "1": 12, "2": temps(1.5), "3": temps(2)}})
    for frac, cad in ((0.5, 1), (0.75, 0.5)):
        marques.append({"id": nid("m"), "t": round(a + (b - a) * frac), "so": ARCHE, "ci": 2, "re": {"3": temps(cad)}})
    marques.append({"id": nid("m"), "t": a, "so": ARCHE, "ci": 1, "i": 200, "du": round(b - a - 2 * BL), "cb": 2})
    marques.append({"id": nid("m"), "t": a, "so": FINS | OREILLES, "ci": 0, "i": 120, "du": round(b - a - 2 * BL), "cb": 2,
                    "mod": [{"c": 8, "f": 0, "pe": temps(1), "de": 20, "a": 160}]})
    poses.append({"id": nid("q"), "preset": P["strobe"]["id"], "t": round(b - 2 * BL)})

# strobes : les 2 derniers temps du gimmick et du dernier passage fort
for t in (tb(160) - 2 * BL, tb(320) - 2 * BL):
    poses.append({"id": nid("q"), "preset": P["strobe"]["id"], "t": round(t)})

# la fin : tout s'éteint doucement après la dernière note
marques.append({"id": nid("m"), "t": round(tb(354)), "so": TOUT, "ci": NIV, "i": 0, "du": 2500, "cb": 1})

ancien = json.load(open(os.path.join(D, "historique", "everlasting.spectacle.avant-refonte-2026-12-05.json")))


def milieu_teinte(a, b):
    """comme palette_manager._hue_mid : le milieu par le chemin le plus court sur la roue des teintes"""
    import colorsys
    ha, sa, va = colorsys.rgb_to_hsv(*(int(a[k:k + 2], 16) / 255 for k in (0, 2, 4)))
    hb, sb, vb = colorsys.rgb_to_hsv(*(int(b[k:k + 2], 16) / 255 for k in (0, 2, 4)))
    d = ((hb - ha + 0.5) % 1.0) - 0.5
    return "".join(f"{round(x * 255):02x}" for x in colorsys.hsv_to_rgb((ha + d * 0.5) % 1.0, (sa + sb) / 2, (va + vb) / 2))


tete = [x for x in ancien["tete"] if x[1] != "palette"]
for p in PALETTES:
    av, ar = p["c1"], p["c2"] or p["c1"]
    tete.append([p["t"], "palette", f"{av},{ar},{milieu_teinte(av, ar)}"])
tete.sort(key=lambda x: x[0])
mise = {
    "version": 2, "morceau": "everlasting", "source": "", "duree_ms": ancien["duree_ms"],
    "tempo": [{"t": T0, "bl": BL, "mesure": 4}],
    "sections": sections, "marques": marques,
    "presets": [p for p in P.values() if any(q["preset"] == p["id"] for q in poses)], "poses": poses,
    "tete": [{"id": nid("h"), "t": x[0], "p": x[1], "v": x[2]} for x in tete],
    "ecrans": [], "format_leds": 2,
}
json.dump(mise, open(os.path.join(D, "everlasting.mise.json"), "w"), ensure_ascii=False, indent=1)
from collections import Counter
print(len(sections), "sections,", len(poses), "poses,", len(marques), "marques")
print(Counter(next(p["nom"] for p in P.values() if p["id"] == q["preset"]) for q in poses))
