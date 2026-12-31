#!/usr/bin/env python3
"""Moteur LED v2 : génère, depuis leds2/catalogue.json (montage + briques, qui fait foi), ce que lisent l'ESP32 et
le navigateur (2026-12-05) :
    firmware/esp32/lib/leds2/catalogue2.h        montage, numéros, genres, valeurs par défaut (C++)
    tools/choregraphies/apercu/leds2_catalogue.js  le catalogue complet (window.LEDS2_CATALOGUE / module.exports)

    python3 leds2/gen.py            régénère
    python3 leds2/gen.py --verifie  échoue si les fichiers générés ne sont pas à jour
"""
import json
import os
import sys

ICI = os.path.dirname(os.path.abspath(__file__))
OUTILS = os.path.dirname(ICI)
RACINE = os.path.dirname(os.path.dirname(OUTILS))
SOURCE = os.path.join(ICI, "catalogue.json")
SORTIE_H = os.path.join(RACINE, "firmware", "esp32", "lib", "leds2", "catalogue2.h")
SORTIE_JS = os.path.join(OUTILS, "apercu", "leds2_catalogue.js")
MAX_PARAMS = 8
GENRES = {"source": 0, "modificateur": 1}


def charge(path=SOURCE):
    cat = json.load(open(path, encoding="utf-8"))
    so = cat["montage"]["sorties"]
    if [s["n"] for s in so] != list(range(len(so))):
        raise ValueError("sorties : numéros 0..N-1 dans l'ordre")
    for s in so:
        if not 0 < s["milieu"] < s["leds"]:
            raise ValueError(f"{s['nom']} : milieu hors de la bande")
    vus = set()
    for b in cat["briques"]:
        if b["n"] in vus or not 0 <= b["n"] < 256:
            raise ValueError(f"brique n°{b['n']} en double ou invalide")
        vus.add(b["n"])
        if b["genre"] not in GENRES:
            raise ValueError(f"{b['nom']}: genre {b['genre']!r}")
        ps = [p["n"] for p in b["params"]]
        if len(set(ps)) != len(ps) or any(not 0 <= n < MAX_PARAMS for n in ps):
            raise ValueError(f"{b['nom']}: numéros de réglages invalides (0..{MAX_PARAMS - 1}, uniques)")
        for p in b["params"]:
            if not p["min"] <= p["defaut"] <= p["max"] or p["max"] > 65535 or p["min"] < 0:
                raise ValueError(f"{b['nom']}.{p['nom']}: bornes ou défaut invalides")
    return cat


def texte_h(cat):
    so = cat["montage"]["sorties"]
    nb = max(b["n"] for b in cat["briques"]) + 1
    debut, d = [], 0
    for s in so:
        debut.append(d)
        d += s["leds"]
    L = lambda xs: ", ".join(str(x) for x in xs)
    out = [
        "// GÉNÉRÉ par tools/choregraphies/leds2/gen.py depuis tools/choregraphies/leds2/catalogue.json : ne pas modifier.",
        "#pragma once",
        "#include <stdint.h>",
        "",
        "namespace leds2 {",
        "",
        f"static const int CATALOGUE_VERSION = {cat['version']};",
        "",
        "// le montage (mesuré sur le proto)",
        f"static const int NB_SORTIES = {len(so)};",
        f"static const int LEDS_SORTIE[NB_SORTIES] = {{{L(s['leds'] for s in so)}}};",
        f"static const int MILIEU_SORTIE[NB_SORTIES] = {{{L(s['milieu'] for s in so)}}};",
        f"static const int DEBUT_SORTIE[NB_SORTIES] = {{{L(debut)}}};",
        f"static const uint8_t GRAINE_SORTIE[NB_SORTIES] = {{{L(s['graine'] for s in so)}}};",
        f"static const int TOTAL_LEDS = {d};",
        f"static const int MAX_LEDS = {max(s['leds'] for s in so)};",
        "",
        "// les briques",
        f"static const int NB_BRIQUES = {nb};",
        f"static const int MAX_PARAMS = {MAX_PARAMS};",
        "enum Genre : uint8_t { SOURCE = 0, MODIFICATEUR = 1 };",
        "enum Brique : uint8_t {",
    ]
    for b in cat["briques"]:
        out.append(f"    BRIQUE_{b['nom'].upper()} = {b['n']},")
    out += ["};", "", "struct InfoBrique { uint8_t existe, genre; uint16_t defauts[MAX_PARAMS]; };",
            "static const InfoBrique BRIQUES[NB_BRIQUES] = {"]
    par_n = {b["n"]: b for b in cat["briques"]}
    for n in range(nb):
        b = par_n.get(n)
        if not b:
            out.append(f"    {{0, 0, {{0, 0, 0, 0, 0, 0, 0, 0}}}},")
            continue
        df = [0] * MAX_PARAMS
        for p in b["params"]:
            df[p["n"]] = p["defaut"]
        out.append(f"    {{1, {GENRES[b['genre']]}, {{{L(df)}}}}},   // {n} {b['nom']}")
    out += ["};", "", "}  // namespace leds2", ""]
    return "\n".join(out)


def texte_js(cat):
    return ("// GÉNÉRÉ par tools/choregraphies/leds2/gen.py depuis tools/choregraphies/leds2/catalogue.json : ne pas modifier.\n"
            "(function (r) {\n  const C = " + json.dumps(cat, ensure_ascii=False, indent=1) + ";\n"
            "  if (typeof module !== \"undefined\" && module.exports) module.exports = C; else r.LEDS2_CATALOGUE = C;\n"
            "})(typeof window !== \"undefined\" ? window : globalThis);\n")


def main():
    cat = charge()
    sorties = {SORTIE_H: texte_h(cat), SORTIE_JS: texte_js(cat)}
    if "--verifie" in sys.argv:
        vieux = [p for p, t in sorties.items() if not os.path.exists(p) or open(p, encoding="utf-8").read() != t]
        if vieux:
            print("pas à jour :", *vieux)
            sys.exit(1)
        print("catalogue v2 à jour")
        return
    for p, t in sorties.items():
        open(p, "w", encoding="utf-8").write(t)
        print("écrit", os.path.relpath(p, RACINE))


if __name__ == "__main__":
    main()
