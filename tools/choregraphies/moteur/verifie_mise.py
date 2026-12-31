#!/usr/bin/env python3
"""Relit une mise en scène v2 avec les règles apprises au fil des spectacles (2026-12-07).

    python3 moteur/verifie_mise.py <morceau>

Ne bloque rien : chaque point est OK, ERREUR (ne marchera pas sur le proto), ATTENTION (contraire à une règle : à
corriger ou à justifier) ou INFO (à regarder).

L'éditeur (2026-12-20, onglet « Problèmes ») appelle problemes(mise) sur la mise en cours : chaque point y désigne ses
objets, {"niv": "erreur" | "avertissement" | "info", "regle", "texte", "cibles": [{"type": "marque" | "pose" |
"section" | "tete" | "ecran", "id", "t"}]}, pour qu'il pose une pastille dessus.
"""
import bisect
import json
import os
import sys
from collections import Counter

ICI = os.path.dirname(os.path.abspath(__file__))
RACINE = os.path.dirname(ICI)
OREILLES, FINS, NIV = 6, 24, 240
BLANCS = {"ffffff", "fffffe", "fefefe"}


def charge(nom):
    d = os.path.join(RACINE, "morceaux", nom)
    return json.load(open(os.path.join(d, nom + ".mise.json"), encoding="utf-8"))


class Grille:
    def __init__(self, tempo):
        L = sorted(({"t": x["t"], "bl": x["bl"], "mesure": x.get("mesure", 4)} for x in tempo), key=lambda x: x["t"])
        L[0]["b0"] = 0.0
        for i in range(1, len(L)):
            L[i]["b0"] = L[i - 1]["b0"] + (L[i]["t"] - L[i - 1]["t"]) / L[i - 1]["bl"]
        self.L, self.T = L, [x["t"] for x in L]

    def ligne(self, ms):
        return self.L[max(0, bisect.bisect_right(self.T, ms) - 1)]

    def temps(self, ms):
        l = self.ligne(ms)
        return l["b0"] + (ms - l["t"]) / l["bl"]

    def ms(self, b):
        l = self.L[0]
        for x in self.L:
            if x["b0"] <= b:
                l = x
        return l["t"] + (b - l["b0"]) * l["bl"]


def duree_ms(v, bl):
    return (v & 0x7FFF) if v & 0x8000 else v / 96 * bl


def cible(type_, o, t=None):
    return {"type": type_, "id": o.get("id"), "t": round(o.get("t", 0) if t is None else t)}


def toutes_marques(mise, g):
    """(t, marque, d'où, cible) : marques libres, réglages de section, marques des presets posés ; la cible est
    l'objet de l'éditeur qui la porte (la section, la marque, la pose)"""
    out = []
    for s in mise["sections"]:
        for d in s.get("defauts", []):
            out.append((s["t"], d, f"section « {s['nom']} »", cible("section", s)))
    for m in mise["marques"]:
        out.append((m["t"], m, "marque libre", cible("marque", m)))
    P = {p["id"]: p for p in mise.get("presets", [])}
    for q in mise.get("poses", []):
        p = P.get(q["preset"])
        if not p:
            continue
        b0 = g.temps(q["t"])
        for m in p["marques"]:
            out.append((round(g.ms(b0 + m.get("dt", 0))), m, f"preset « {p['nom']} »", cible("pose", q)))
    return sorted(out, key=lambda x: x[0])


def _uniques(cs):
    vus, out = set(), []
    for c in cs:
        k = (c["type"], c["id"])
        if k not in vus:
            vus.add(k)
            out.append(c)
    return out


def verifie(nom):
    """les points (niveau, texte) de la ligne de commande"""
    return [({"erreur": "ERREUR", "avertissement": "ATTENTION", "info": "INFO", "ok": "OK"}[p["niv"]], p["texte"])
            for p in problemes(charge(nom), avec_ok=True)]


def problemes(mise, avec_ok=False):
    """les points sur une mise en scène (un dict, celle de l'éditeur ou d'un fichier), avec leurs cibles"""
    g = Grille(mise["tempo"])
    cat_e = json.load(open(os.path.join(RACINE, "apercu", "ecrans_catalogue.json"), encoding="utf-8"))
    tete_c = json.load(open(os.path.join(RACINE, "apercu", "tete_catalogue.json"), encoding="utf-8"))
    leds = json.load(open(os.path.join(RACINE, "leds2", "catalogue.json"), encoding="utf-8"))
    BR = {b["n"]: b["nom"] for b in leds["briques"]}
    BR_N = {b["nom"]: b["n"] for b in leds["briques"]}
    ME = leds["melanges"]
    carre = next(x["n"] for x in leds["formes"] if x["nom"].startswith("carr"))
    duree = mise.get("duree_ms") or 0
    R = []

    def point(niv, regle):
        return lambda t, cibles=(): R.append({"niv": niv, "regle": regle, "texte": t, "cibles": _uniques(cibles)})
    ok = lambda t, cibles=(): avec_ok and R.append({"niv": "ok", "regle": "", "texte": t, "cibles": []})  # noqa: E731
    M = toutes_marques(mise, g)
    mmss = lambda ms: f"{int(ms // 60000)}:{ms % 60000 / 1000:04.1f}"   # noqa: E731

    # 1. symétrie : un seul côté d'une paire (oreilles, fins)
    att, info = point("avertissement", "symetrie"), point("info", "symetrie")
    seul = [(t, src, c) for t, m, src, c in M if (m["so"] & OREILLES) in (2, 4) or (m["so"] & FINS) in (8, 16)]
    if seul:
        att(f"symétrie : {len(seul)} marques n'éclairent qu'un côté (oreille ou fin), ex. {mmss(seul[0][0])} ({seul[0][1]}) ; "
            "les gens ne voient jamais les deux côtés à la fois : partir du milieu, ou les deux côtés ensemble",
            [c for _, _, c in seul])
    else:
        ok("symétrie : oreilles et fins toujours des deux côtés")

    # 2. stroboscope : rare, court
    att, info = point("avertissement", "strobe"), point("info", "strobe")
    strobes = []
    for t, m, src, c in M:
        for x in m.get("mod") or []:
            if x.get("f") == carre and duree_ms(x.get("pe", 96), g.ligne(t)["bl"]) <= g.ligne(t)["bl"] * 0.5 + 1:
                pend = m.get("pendant")
                strobes.append((t, pend * g.ligne(t)["bl"] if pend else None, src, c))
    if strobes:
        sans_fin = [s for s in strobes if s[1] is None]
        total = sum(s[1] or 0 for s in strobes)
        txt = f"stroboscope : {len(strobes)} fois, {total / 1000:.1f} s en tout"
        if sans_fin:
            att(txt + f" ; {len(sans_fin)} sans durée (« pendant ») : il dure jusqu'à la section suivante", [x[3] for x in sans_fin])
        elif len(strobes) > 6 or (duree and total > 0.03 * duree) or any(s[1] > 4.5 * g.ligne(s[0])["bl"] for s in strobes):
            att(txt + " : c'est beaucoup (règle : avec modération, quelques temps aux sommets)", [x[3] for x in strobes])
        else:
            ok(txt)
    else:
        info("stroboscope : aucun")

    # 3. blanc qui éblouit : coupures / éclats / blocs blancs posés par-dessus
    info = point("info", "blanc")
    blancs = [(t, src, c) for t, m, src, c in M if BR.get(m.get("br")) in ("blocs", "eclats")
              and (str(m.get("A", "")).lower() in BLANCS or str(m.get("B", "")).lower() in BLANCS)
              and (ME[m.get("me", 0)] if isinstance(m.get("me", 0), int) and m.get("me", 0) < len(ME) else "") != "multiplie"]
    if blancs:
        info(f"blanc : {len(blancs)} blocs / éclats blancs (ex. {mmss(blancs[0][0])}, {blancs[0][1]}) ; des étincelles "
             "blanches peuvent aller, mais les coupures et glitchs se font en NOIR (mélange multiplie), jamais en blanc",
             [c for _, _, c in blancs])
    else:
        ok("blanc : pas de blocs ni d'éclats blancs")

    # 3 bis. impulsions relancées à une cadence minuscule : figées au milieu (bug de mise2 corrigé le 2026-12-06)
    imp = BR_N.get("impulsion")
    att = point("avertissement", "impulsion")
    figees = [(t, src, c) for t, m, src, c in M if m.get("br") == imp and 0 < int((m.get("re") or {}).get("3", 0)) < 12]
    if figees:
        att(f"impulsions : {len(figees)} relancées tous les moins d'1/8 de temps (cadence), ex. {mmss(figees[0][0])} "
            f"({figees[0][1]}) : elles restent figées au milieu ; cadence 0 = une seule impulsion", [c for _, _, c in figees])

    # 4. sections noires
    att, info = point("avertissement", "noire"), point("info", "noire")
    for s in mise["sections"]:
        niv = next((d.get("i") for d in s["defauts"] if d.get("ci") == NIV and d.get("so") == 31), 255)
        if niv == 0:
            fin = next((x["t"] for x in mise["sections"] if x["t"] > s["t"]), duree or 1e12)
            allume = any(s["t"] <= t < fin and m.get("ci") == NIV and (m.get("i") or 0) > 0 for t, m, _, _ in M)
            (info if allume else att)(f"section « {s['nom']} » ({mmss(s['t'])}) : niveau 0, "
                                      + ("rallumée par des marques (notes tenues…)" if allume else "rien ne la rallume : noire du début à la fin"),
                                      [cible("section", s)])

    # 5. écrans
    att, info, err = point("avertissement", "ecrans"), point("info", "ecrans"), point("erreur", "ecrans")
    E = mise.get("ecrans") or []
    shaders = [e for e in E if e.get("shader")]
    if not E:
        info("écrans : aucune piste (les écrans gardent l'animation de l'utilisateur)")
    else:
        distincts = Counter(e["shader"] for e in shaders)
        inconnus = [s for s in distincts if s not in cat_e["animations"]]
        if inconnus:
            err(f"écrans : animations absentes du proto : {', '.join(inconnus)} (choreo.py synchro ? nom exact ?)",
                [cible("ecran", e) for e in shaders if e["shader"] in inconnus])
        (att if len(distincts) > 6 else ok)(f"écrans : {len(distincts)} animations différentes ({', '.join(distincts)})"
                                            + (" : trop (règle : peu d'animations, choisies, qui marchent)" if len(distincts) > 6 else ""),
                                            [cible("ecran", e) for e in shaders] if len(distincts) > 6 else [])
        courtes = [e for e in shaders if e.get("trd") is not None and 0 < e["trd"] < 50]
        if courtes:
            att(f"écrans : {len(courtes)} transitions de moins de 50 ms (ex. {mmss(courtes[0]['t'])}, trd={courtes[0]['trd']}) : "
                "trd est en millisecondes (1,5 s = 1500) ; 0 = coupe nette voulue", [cible("ecran", e) for e in courtes])
        proches = [(a["t"], b["t"]) for a, b in zip(shaders, shaders[1:]) if b["t"] - a["t"] < 4 * 4 * g.ligne(a["t"])["bl"]]
        if proches:
            info(f"écrans : {len(proches)} changements d'animation à moins de 4 mesures du précédent (ex. {mmss(proches[0][1])})")
        a_pal = any(x["p"] == "palette" for x in mise.get("tete") or [])
        sans_lien = set()
        for e in shaders:
            u = (cat_e["animations"].get(e["shader"]) or {}).get("uniforms") or {}
            ext = [k for k, d in u.items() if d.get("externalColor") or d.get("externalColorAnalogous")]
            if a_pal and ext and not any(k in (e.get("r") or {}) for k in ext):
                att(f"écrans : « {e['shader']} » à {mmss(e['t'])} garde ses couleurs ({', '.join(ext)}) alors que la tête "
                    "suit une palette : les écrans doivent être de la couleur de la tête (mise2 : M.ecran(..., couleurs=True))",
                    [cible("ecran", e)])
            elif not ext and a_pal and e["shader"] != "blank":
                sans_lien.add(e["shader"])
        if sans_lien:
            info(f"écrans : {', '.join(sorted(sans_lien))} : aucun réglage de couleur relié à la palette dans config.yaml ; "
                 "vérifier qu'ils vont avec la couleur de la tête (ou régler leurs couleurs dans la marque)")

    # 6. tête
    err, info = point("erreur", "tete"), point("info", "tete")
    T = mise.get("tete") or []
    for x in T:
        if x["p"] == "face" and x["v"] is not None and not 0 <= x["v"] < len(tete_c["visages"]):
            err(f"tête : visage {x['v']} inconnu à {mmss(x['t'])}", [cible("tete", x)])
        if x["p"] == "effect" and not 0 <= x["v"] < len(tete_c["effets"]):
            err(f"tête : effet {x['v']} inconnu à {mmss(x['t'])}", [cible("tete", x)])
    fx = Counter(tete_c["effets"][x["v"]] for x in T if x["p"] == "effect" and 0 <= x["v"] < len(tete_c["effets"]) and x["v"])
    faces = Counter(tete_c["visages"][x["v"]] for x in T if x["p"] == "face" and x["v"] is not None and 0 <= x["v"] < len(tete_c["visages"]))
    info(f"tête : {len(T)} entrées ; visages {dict(faces) or '—'} ; effets {dict(fx) or '—'} ; "
         f"{sum(1 for x in T if x['p'] == 'palette')} changements de palette")

    # 7. temps
    err, info = point("erreur", "temps"), point("info", "resume")
    apres = [(t, c) for t, _, _, c in M if duree and t > duree]
    if apres:
        err(f"temps : {len(apres)} marques après la fin du média ({mmss(duree)})", [c for _, c in apres])
    if any(a["t"] > b["t"] for a, b in zip(mise["sections"], mise["sections"][1:])):
        err("sections : pas dans l'ordre", [cible("section", x) for x in mise["sections"]])
    ci = [(m.get("ci"), c) for _, m, _, c in M if m.get("ci") not in (0, 1, 2, 3, 4, 5, NIV)]
    if ci:
        err(f"calques : cibles invalides {set(x for x, _ in ci)}", [c for _, c in ci])
    n = len(mise["marques"]) + len(mise["poses"])
    info(f"{len(mise['sections'])} sections, {len(mise['poses'])} poses de {len(mise.get('presets', []))} presets, "
         f"{len(mise['marques'])} marques libres, {n / max(1, duree / 1000):.1f} éléments par seconde")
    return R


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    R = verifie(sys.argv[1])
    for k, t in R:
        print(f"{k:<10} {t}")
    n = sum(1 for k, _ in R if k in ("ATTENTION", "ERREUR"))
    print(f"\n{n} point(s) à corriger ou à justifier" if n else "\nrien de contraire aux règles")
