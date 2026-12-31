#!/usr/bin/env python3
"""Génère, depuis effets.json (le catalogue qui fait foi), ce que lisent l'ESP32 et le navigateur (2026-12-03) :
    firmware/esp32/lib/zones/effets_catalogue.h     numéros, genres, valeurs par défaut (C++)
    tools/choregraphies/apercu/effets_catalogue.js   le catalogue complet (window.CATALOGUE)

    python3 moteur/catalogue.py           régénère
    python3 moteur/catalogue.py --verifie  échoue si les fichiers générés ne sont pas à jour
Le catalogue est aussi lu directement par les outils Python (charge()).
"""
import json
import os
import sys

ICI = os.path.dirname(os.path.abspath(__file__))
OUTILS = os.path.dirname(ICI)
RACINE = os.path.dirname(os.path.dirname(OUTILS))
SOURCE = os.path.join(OUTILS, "effets.json")
SORTIE_H = os.path.join(RACINE, "firmware", "esp32", "lib", "zones", "effets_catalogue.h")
SORTIE_JS = os.path.join(OUTILS, "apercu", "effets_catalogue.js")
MAX_PARAMS = 8


def charge(path=SOURCE):
    cat = json.load(open(path, encoding="utf-8"))
    vus = set()
    for e in cat["effets"]:
        if e["n"] in vus:
            raise ValueError(f"effet n°{e['n']} en double")
        vus.add(e["n"])
        if e["genre"] not in ("source", "filtre"):
            raise ValueError(f"{e['nom']}: genre {e['genre']!r}")
        ps = {p["n"] for p in e["params"]}
        if len(ps) != len(e["params"]) or any(not 0 <= n < MAX_PARAMS for n in ps):
            raise ValueError(f"{e['nom']}: numéros de paramètres invalides (0..{MAX_PARAMS - 1}, uniques)")
        for p in e["params"]:
            if not p["min"] <= p["defaut"] <= p["max"] or p["max"] > 65535 or p["min"] < 0:
                raise ValueError(f"{e['nom']}.{p['nom']}: bornes ou défaut invalides")
    return cat


def par_nom(cat):
    return {e["nom"]: e for e in cat["effets"]}


def texte_h(cat):
    n_max = max(e["n"] for e in cat["effets"]) + 1
    out = [
        "// GÉNÉRÉ par tools/choregraphies/moteur/catalogue.py depuis tools/choregraphies/effets.json : ne pas modifier.",
        "#pragma once",
        "#include <stdint.h>",
        "",
        "namespace zones {",
        "",
        f"static const int CATALOGUE_VERSION = {cat['version']};",
        f"static const int NB_EFFETS = {n_max};",
        f"static const int MAX_PARAMS = {MAX_PARAMS};",
        "",
        "enum Effet : uint8_t {",
    ]
    for e in cat["effets"]:
        out.append(f"    EFFET_{e['nom'].upper()} = {e['n']},")
    out += ["};", "", "enum Genre : uint8_t { SOURCE = 0, FILTRE = 1 };", "",
            "struct InfoEffet {", "    const char* nom;", "    uint8_t genre;", "    uint8_t existe;",
            f"    uint16_t defauts[{MAX_PARAMS}];", "};", "",
            "static const InfoEffet CATALOGUE[NB_EFFETS] = {"]
    by_n = {e["n"]: e for e in cat["effets"]}
    for n in range(n_max):
        e = by_n.get(n)
        if not e:
            out.append(f"    {{\"?\", SOURCE, 0, {{0}}}},")
            continue
        d = [0] * MAX_PARAMS
        for p in e["params"]:
            d[p["n"]] = p["defaut"]
        g = "FILTRE" if e["genre"] == "filtre" else "SOURCE"
        out.append(f"    {{\"{e['nom']}\", {g}, 1, {{{', '.join(map(str, d))}}}}},")
    out += ["};", "", "}  // namespace zones", ""]
    return "\n".join(out)


def texte_js(cat):
    return ("// GÉNÉRÉ par moteur/catalogue.py depuis effets.json : ne pas modifier.\n"
            f"window.CATALOGUE = {json.dumps(cat, ensure_ascii=False, indent=1)};\n")


def main():
    cat = charge()
    voulu = {SORTIE_H: texte_h(cat), SORTIE_JS: texte_js(cat)}
    if "--verifie" in sys.argv:
        vieux = [p for p, t in voulu.items() if not os.path.exists(p) or open(p, encoding="utf-8").read() != t]
        if vieux:
            print("pas à jour :", *vieux)
            sys.exit(1)
        print("catalogue à jour")
        return
    for p, t in voulu.items():
        os.makedirs(os.path.dirname(p), exist_ok=True)
        open(p, "w", encoding="utf-8").write(t)
        print("écrit", os.path.relpath(p, RACINE))


if __name__ == "__main__":
    main()
