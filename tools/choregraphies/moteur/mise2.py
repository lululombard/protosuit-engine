#!/usr/bin/env python3
"""Écrire une mise en scène v2 (<morceau>.mise.json) en Python (2026-12-07), depuis le générateur d'un morceau
(morceaux/<morceau>/outils/generer_mise.py). Repris du générateur d'Everlasting, généralisé.

Le format est celui de apercu/v2/mise.js (sections, marques, presets, poses, tete, ecrans) ; les noms (briques,
réglages, mélanges, lectures, formes, courbes) viennent de leds2/catalogue.json, les visages et effets de la tête
de apercu/tete_catalogue.json (le menu publié par le proto) : rien n'est recopié ici.

    from mise2 import *
    bm = Beatmap(D)
    M = Mise("mon_morceau", bm, D)
    M.palettes(couleurs_video(D))                         # ou [{"t": 0, "c1": "ff3080", "c2": "3040ff"}, ...]
    M.preset("coup", "coup fins", "#7dff3a", flash(FINS, 240))
    M.section(t, "intro", [degrade(ARCHE, 0, "c1", "c2", 120), ...], fondu=1200)
    M.pose("coup", t)
    M.tete(t, "face", "SMUG") ; M.ecran(t, "galaxy_of_dreams")
    M.ecrit()                                             # -> <D>/<nom>.mise.json

Durées : un nombre = des TEMPS (1 = un temps, 0.25 = une double croche), MS(500) = 500 ms. Couleurs : "rrggbb",
ou un RÔLE de palette : "c1", "c2" (principale, seconde), "c1s" / "c2s" (versions sombres, 30 %), "c1m" / "c2m"
(mi-sombres, 60 %). Les rôles se résolvent sur la palette en cours au début de chaque section ; un changement de
palette au milieu d'une section pose des marques de couleur (fondu court) sur les calques qui portent des rôles.
"""
import colorsys
import json
import os
import random
import subprocess
import sys

ICI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ICI)
from beatmap import Beatmap  # noqa: E402,F401

RACINE = os.path.dirname(ICI)
CAT = json.load(open(os.path.join(RACINE, "leds2", "catalogue.json"), encoding="utf-8"))
TETE = json.load(open(os.path.join(RACINE, "apercu", "tete_catalogue.json"), encoding="utf-8"))

# ---------------------------------------------------------------- zones (masques) et cibles
ARCHE, OREILLE_G, OREILLE_D, FIN_G, FIN_D = 1, 2, 4, 8, 16
OREILLES, FINS, TOUT = OREILLE_G | OREILLE_D, FIN_G | FIN_D, 31
NIV = 240                                       # cible « niveau de la zone » (au lieu d'un calque 0..5)

BRIQUE = {b["nom"]: b["n"] for b in CAT["briques"]}           # aucune couleur degrade blocs impulsion eclats fremissement
PARAM = {b["nom"]: {p["nom"]: p for p in b.get("params", [])} for b in CAT["briques"]}
MELANGE = {n: i for i, n in enumerate(CAT["melanges"])}       # remplace ajoute max multiplie
LECTURE = {x["nom"]: x["n"] for x in CAT["lectures"]}         # ruban, ruban inverse, milieu vers bouts, bouts vers milieu
FORME = {x["nom"]: x["n"] for x in CAT["formes"]}             # sinus triangle « scie montante » « scie descendante » carré…
COURBE = {n: i for i, n in enumerate(CAT["courbes"])}         # lineaire douce accelere ralentit nette expo
OKLAB, PERCUE = 16, 32
FONDU = COURBE["douce"] | OKLAB | PERCUE                       # 49 : la courbe des fondus de section et de couleur


class MS(int):
    """une durée en millisecondes (sinon : en temps)"""


def duree(v):
    """durée musicale sur 16 bits : bit haut = ms, sinon 96es de temps"""
    if isinstance(v, MS):
        return 0x8000 | min(32767, int(v))
    if v <= 0:
        return 0                     # 0 garde son sens (cadence 0 = une seule impulsion) ; le moteur borne lui-même
    return max(1, round(v * 96))


def reglages(brique, **kw):
    """{"0": v, ...} par les noms du catalogue ; les réglages « duree » prennent des temps ou MS(…)"""
    P = PARAM[brique]
    out = {}
    for nom, v in kw.items():
        if nom not in P:
            raise KeyError(f"la brique {brique!r} n'a pas de réglage {nom!r} (réglages : {', '.join(P)})")
        p = P[nom]
        out[str(p["n"])] = duree(v) if p.get("unite") == "duree" else int(v)
    return out


def mod(forme, periode, de, a, cible="intensite", brique=None, rapport=None, phase=0):
    """une oscillation : forme du catalogue, période (temps ou MS), entre « de » et « a » ; cible « intensite »
    (ou le niveau, sur la cible NIV) ou un réglage de la brique (par son nom)"""
    c = 8 if cible == "intensite" else PARAM[brique][cible]["n"]
    m = {"c": c, "f": FORME[forme], "pe": duree(periode), "de": int(de), "a": int(a)}
    if rapport is not None:
        m["r"] = int(rapport)
    if phase:
        m["ph"] = int(phase)
    return m


def calque(so, ci, brique=None, A=None, B=None, i=None, me=None, le=None, re=None, mods=None, **extra):
    """un réglage (de section) ou le contenu d'une marque : brique et réglages par leurs noms"""
    d = {"so": so, "ci": ci}
    if brique is not None:
        d["br"] = BRIQUE[brique]
    if A is not None:
        d["A"] = A
    if B is not None:
        d["B"] = B
    if i is not None:
        d["i"] = int(i)
    if me is not None:
        d["me"] = MELANGE[me] if isinstance(me, str) else me
    if le is not None:
        d["le"] = LECTURE[le] if isinstance(le, str) else le
    if re:
        d["re"] = reglages(brique, **re) if brique else re
    if mods:
        d["mod"] = list(mods)
    d.update(extra)
    return d


# ---------------------------------------------------------------- briques usuelles (à composer)
def couleur(so, ci, A, i=255, me="remplace", mods=None):
    return calque(so, ci, "couleur", A=A, i=i, me=me, mods=mods)


def degrade(so, ci, A, B, i=255, repetitions=1, lecture="milieu vers bouts", me="remplace", mods=None):
    return calque(so, ci, "degrade", A=A, B=B, i=i, me=me, le=lecture, re={"repetitions": repetitions}, mods=mods)


def eclats(so, ci, A, densite, taille=1, montee=MS(20), descente=MS(500), cadence=0.5, me="ajoute", i=255):
    """étincelles (A clair, mélange ajoute) ou trous (A noir, mélange multiplie)"""
    return calque(so, ci, "eclats", A=A, i=i, me=me,
                  re={"taille": taille, "densite": densite, "montee": montee, "descente": descente, "cadence": cadence})


def fremissement(so, ci, profondeur, taille=8, vitesse=8):
    return calque(so, ci, "fremissement", re={"profondeur": profondeur, "taille": taille, "vitesse": vitesse})


def impulsion(so, ci, A, B="000000", largeur=3, trainee=10, parcours=1, cadence=0, lecture="milieu vers bouts", me="ajoute"):
    return calque(so, ci, "impulsion", A=A, B=B, me=me, le=lecture,
                  re={"largeur": largeur, "trainee": trainee, "parcours": parcours, "cadence": cadence})


def eteint(so, ci):
    return calque(so, ci, "aucune")


# ---------------------------------------------------------------- marques de preset usuelles (dt en temps)
def flash(so, retombee_ms, ci=1, eteint_so=0):
    """le calque ci monte à fond puis retombe ; eteint_so : zones éteintes net au même instant"""
    m = [{"dt": 0, "so": so, "ci": ci, "i": 255}, {"dt": 0.02, "so": so, "ci": ci, "i": 0, "du": int(retombee_ms), "cb": COURBE["ralentit"]}]
    if eteint_so:
        m.append({"dt": 0, "so": eteint_so, "ci": ci, "i": 0})
    return m


def tenue(duree_temps, so=TOUT, montee_ms=40, retombee_ms=120):
    """tout s'allume (niveau) le temps d'une note tenue, puis s'éteint"""
    return [{"dt": 0, "so": so, "ci": NIV, "i": 255, "du": montee_ms, "cb": COURBE["douce"]},
            {"dt": round(duree_temps, 3), "so": so, "ci": NIV, "i": 0, "du": retombee_ms, "cb": COURBE["ralentit"]}]


def strobe(temps=2, part=15, so=TOUT):
    """stroboscope modéré : niveau en carré, 1/4 de temps, part % allumé, pendant « temps » temps (à garder rare)"""
    return [{"dt": 0, "so": so, "ci": NIV, "mod": [mod("carré", 0.25, 0, 255, rapport=round(part * 2.55))], "pendant": temps}]


# ---------------------------------------------------------------- couleurs
def couleurs_video(D):
    return json.load(open(os.path.join(D, "couleurs_video.json"), encoding="utf-8"))["changements"]


def assombrit(h, f):
    return "".join(f"{round(int(h[k:k + 2], 16) * f):02x}" for k in (0, 2, 4))


def milieu_teinte(a, b):
    """le milieu de deux couleurs par le chemin le plus court sur la roue des teintes (comme palette_manager)"""
    ha, sa, va = colorsys.rgb_to_hsv(*(int(a[k:k + 2], 16) / 255 for k in (0, 2, 4)))
    hb, sb, vb = colorsys.rgb_to_hsv(*(int(b[k:k + 2], 16) / 255 for k in (0, 2, 4)))
    d = ((hb - ha + 0.5) % 1.0) - 0.5
    return "".join(f"{round(x * 255):02x}" for x in colorsys.hsv_to_rgb((ha + d * 0.5) % 1.0, (sa + sb) / 2, (va + vb) / 2))


ROLES = {"c1": 1.0, "c2": 1.0, "c1m": 0.6, "c2m": 0.6, "c1s": 0.3, "c2s": 0.3}


def vers_vec3(h):
    return [round(int(h[k:k + 2], 16) / 255, 3) for k in (0, 2, 4)]


# ---------------------------------------------------------------- la mise en scène
class Mise:
    def __init__(self, nom, bm, dossier, graine=1):
        self.nom, self.bm, self.D = nom, bm, dossier
        self._rnd = random.Random(graine)
        self.P, self.S, self.poses, self.marques, self._tete, self._ecrans = {}, [], [], [], [], []
        self._palettes = None
        self.fondu_couleur = 150
        self.tete_suit_palette = True

    def nid(self, p):
        return p + self.nom[:3] + "".join(self._rnd.choice("abcdefghijklmnopqrstuvwxyz0123456789") for _ in range(8))

    # -------- couleurs
    def palettes(self, changements):
        """[{t, c1, c2}] : la palette du morceau au fil du temps (couleurs_video.json, ou choisie)"""
        self._palettes = sorted(changements, key=lambda p: p["t"])

    def palette_a(self, t):
        if not self._palettes:
            raise ValueError("rôle de couleur utilisé sans M.palettes(...)")
        return [p for p in self._palettes if p["t"] <= t + 5][-1] if self._palettes[0]["t"] <= t + 5 else self._palettes[0]

    def couleur(self, role, t):
        if role not in ROLES:
            return role
        p = self.palette_a(t)
        c = p["c1"] if role.startswith("c1") else (p.get("c2") or p["c1"])
        return c if ROLES[role] == 1.0 else assombrit(c, ROLES[role])

    def _resout(self, d, t):
        d = dict(d)
        for k in ("A", "B"):
            if k in d:
                d[k] = self.couleur(d[k], t)
        return d

    # -------- éléments
    def preset(self, cle, nom, couleur, marques):
        """un groupe de marques réutilisable (dt en temps) ; couleur = sa couleur dans l'éditeur"""
        self.P[cle] = {"id": self.nid("p"), "nom": nom, "couleur": couleur, "marques": marques}
        return cle

    def pose(self, cle, t, miroir=False):
        q = {"id": self.nid("q"), "preset": self.P[cle]["id"], "t": round(t)}
        if miroir:
            q["miroir"] = True
        self.poses.append(q)

    def section(self, t, nom, defauts, fondu=0, niveau=255, mode="bloc"):
        """défauts = réglages des calques (bloc : tout le reste repart de zéro) ; fondu en ms ; niveau 0..255"""
        self.S.append({"t": round(t), "nom": nom, "defauts": defauts, "fondu": fondu, "niveau": niveau, "mode": mode})

    def marque(self, t, **champs):
        """une marque libre (champs du format : so, ci, br, A, B, i, me, le, re, mod, du, cb, de, pendant, fin)"""
        m = {"id": self.nid("m"), "t": round(t)}
        m.update(champs)
        if "A" in m or "B" in m:
            m = self._resout(m, t)
        self.marques.append(m)

    def tete(self, t, p, v):
        """p : "face" (nom du menu, ex. "SMUG", ou None = celle de l'utilisateur), "effect" (nom : "PUMP"…),
        "bright" (0..1, relatif à la luminosité de l'utilisateur), "palette" ("avant,arrière[,milieu]" ou "off")"""
        if p == "face" and isinstance(v, str):
            v = TETE["visages"].index(v)
        if p == "effect" and isinstance(v, str):
            v = TETE["effets"].index(v)
        self._tete.append({"id": self.nid("h"), "t": round(t), "p": p, "v": v})

    def ecran(self, t, shader=None, tr=None, trd=None, r=None, du=None, cb=None, couleurs=True):
        """les deux écrans ronds : une animation (shader, transition tr / durée trd EN MS, 0 = coupe nette) et / ou des réglages r
        ({u: valeur}, sur une rampe du ms) ; couleurs=True : les réglages de couleur marqués « suivent la palette »
        dans config.yaml prennent c1 / c2 (les écrans de la couleur de la tête)"""
        e = {"id": self.nid("e"), "t": round(t)}
        if shader:
            e["shader"] = shader
        if tr:
            e["tr"] = tr
        if trd is not None:
            if 0 < trd < 50:
                raise ValueError(f"trd={trd} : la durée d'une transition est en millisecondes (1.5 s -> 1500)")
            e["trd"] = int(trd)
        rr = {}
        if shader and couleurs and self._palettes:
            cat = json.load(open(os.path.join(RACINE, "apercu", "ecrans_catalogue.json"), encoding="utf-8"))
            for u, d in (cat["animations"].get(shader, {}).get("uniforms") or {}).items():
                if d.get("externalColor"):
                    rr[u] = {"type": "vec3", "v": vers_vec3(self.couleur("c1", t))}
                elif d.get("externalColorAnalogous"):
                    rr[u] = {"type": "vec3", "v": vers_vec3(self.couleur("c2", t))}
        for u, v in (r or {}).items():
            rr[u] = {"type": "vec3" if isinstance(v, (list, tuple)) else "float", "v": v}
        if rr:
            e["r"] = rr
        if du:
            e["du"], e["cb"] = int(du), cb if cb is not None else FONDU
        self._ecrans.append(e)

    # -------- écriture
    def duree_ms(self):
        m = json.load(open(os.path.join(self.D, "morceau.json"), encoding="utf-8"))
        try:
            r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0",
                                os.path.join(self.D, m["media"])], capture_output=True, text=True, check=True)
            return round(float(r.stdout) * 1000)
        except Exception:  # noqa: BLE001
            return max(o.fin for o in self.bm.objets) + 3000

    def ecrit(self, chemin=None):
        S = sorted(self.S, key=lambda s: s["t"])
        sections = []
        for k, s in enumerate(S):
            fin = S[k + 1]["t"] if k + 1 < len(S) else 1e12
            d = [self._resout(x, s["t"]) for x in s["defauts"]]
            if self._palettes:                       # changements de palette au milieu de la section
                for p in self._palettes:
                    if s["t"] + 5 < p["t"] < fin - 5:
                        for x in s["defauts"]:
                            if any(x.get(c) in ROLES for c in ("A", "B")):
                                m = {"id": self.nid("m"), "t": p["t"], "so": x["so"], "ci": x["ci"],
                                     "du": self.fondu_couleur, "cb": FONDU}
                                m.update({c: self.couleur(x[c], p["t"]) for c in ("A", "B") if c in x})
                                self.marques.append(m)
            d.append({"so": TOUT, "ci": NIV, "i": int(s["niveau"])})
            sections.append({"id": self.nid("s"), "t": s["t"], "nom": s["nom"], "mode": s["mode"],
                             "fondu": {"du": int(s["fondu"]), "cb": FONDU} if s["fondu"] else {}, "defauts": d})
        tete = list(self._tete)
        if self.tete_suit_palette and self._palettes and not any(x["p"] == "palette" for x in tete):
            for p in self._palettes:                 # la tête prend les couleurs du spectacle
                av, ar = p["c1"], p.get("c2") or p["c1"]
                tete.append({"id": self.nid("h"), "t": round(p["t"]), "p": "palette", "v": f"{av},{ar},{milieu_teinte(av, ar)}"})
        mise = {"version": 2, "morceau": self.nom, "source": "", "duree_ms": self.duree_ms(),
                "tempo": self.bm.tempo_json(), "sections": sections,
                "marques": sorted(self.marques, key=lambda m: m["t"]),
                "presets": [p for p in self.P.values() if any(q["preset"] == p["id"] for q in self.poses)],
                "poses": sorted(self.poses, key=lambda q: q["t"]),
                "tete": sorted(tete, key=lambda x: x["t"]), "ecrans": sorted(self._ecrans, key=lambda e: e["t"]),
                "format_leds": 2}
        chemin = chemin or os.path.join(self.D, self.nom + ".mise.json")
        json.dump(mise, open(chemin, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        from collections import Counter
        par = Counter(next(p["nom"] for p in self.P.values() if p["id"] == q["preset"]) for q in self.poses)
        print(f"{chemin} : {len(sections)} sections, {len(self.poses)} poses, {len(mise['marques'])} marques, "
              f"{len(tete)} entrées de tête, {len(self._ecrans)} d'écrans")
        print("  poses :", dict(par))
        return chemin
