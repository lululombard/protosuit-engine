#!/usr/bin/env python3
"""Catalogue des écrans (2026-12-03, 2026-12-04) : les animations (shaders) de config.yaml, les transitions et leur
graphe, pour l'éditeur v2.

{animations: {nom: {titre, emoji, gauche, droite, uniforms: {u: {type, value, min, max, step, externalColor?,
externalColorAnalogous? (ce réglage de couleur suit la palette A / B)}}, ressources: {u: {...}},
audio, transition}}, transitions: [noms], transition_defaut: {shader, duree}, graphe: transition_graph de config.yaml}.
L'éditeur s'en sert pour proposer les animations, leurs réglages et les transitions, et pour les dessiner (WebGL2 :
les shaders sont déjà en GLSL ES 3.0).

Il faut PyYAML, qui n'est pas sur le PC. Deux façons de le lancer :
  - par l'éditeur (bouton « Synchroniser avec le proto », serveur.py) : le script est envoyé par ssh et lu par le
    python du Pi sur l'entrée standard, avec la racine de l'installation qui tourne ; rien n'est laissé sur le Pi :
        ssh proto@protosuit.local '~/protosuit-engine/env/bin/python3 - --racine ~/protosuit-engine' < ecrans_catalogue.py
    (le JSON sort sur la sortie standard) ;
  - à la main, dans le dépôt v3 du Pi (écrit apercu/ecrans_catalogue.json à côté) :
        ssh proto@protosuit.local 'cd ~/protosuit-engine-v3 && ~/protosuit-engine/env/bin/python3 tools/choregraphies/moteur/ecrans_catalogue.py'
"""
import json
import os
import sys

import yaml


def catalogue(racine):
    cfg = yaml.safe_load(open(os.path.join(racine, "config.yaml"), encoding="utf-8"))
    out = {"_doc": "GÉNÉRÉ par moteur/ecrans_catalogue.py depuis config.yaml : ne pas modifier.", "animations": {}}
    for nom, a in (cfg.get("animations") or {}).items():
        if not isinstance(a, dict) or a.get("type", "base") != "base":   # sans type : base, comme le renderer
            continue
        res = a.get("resources") or {}
        out["animations"][nom] = {
            "titre": a.get("name", nom), "emoji": a.get("emoji", ""),
            "gauche": a.get("left_shader"), "droite": a.get("right_shader"),
            "uniforms": {u: {k: v for k, v in d.items() if k in ("type", "value", "min", "max", "step", "externalColor",
                                                                 "externalColorAnalogous")}
                         for u, d in (a.get("uniforms") or {}).items() if isinstance(d, dict)},
            "ressources": res,
            "audio": any(isinstance(r, dict) and r.get("type") == "audio" for r in res.values()),
            "transition": a.get("transition_shader"),
        }
    tr = cfg.get("transitions") or {}
    out["transition_defaut"] = {"shader": tr.get("default_shader") or tr.get("shader"), "duree": tr.get("duration")}
    dossier = os.path.join(racine, "assets", "shaders", "transition")
    out["transitions"] = sorted(f[:-5] for f in os.listdir(dossier) if f.endswith(".glsl")) if os.path.isdir(dossier) else []
    out["graphe"] = cfg.get("transition_graph") or {}
    return out


def main():
    args = sys.argv[1:]
    if "--racine" in args:                       # lancé par ssh : le JSON sur la sortie standard
        racine = os.path.expanduser(args[args.index("--racine") + 1])
        json.dump(catalogue(racine), sys.stdout, ensure_ascii=False)
        return
    ici = os.path.dirname(os.path.abspath(sys.argv[0]))
    racine = os.path.abspath(os.path.join(ici, "..", "..", ".."))
    sortie = os.path.join(ici, "..", "apercu", "ecrans_catalogue.json")
    out = catalogue(racine)
    json.dump(out, open(sortie, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"{len(out['animations'])} animations, {len(out['transitions'])} transitions -> {os.path.relpath(sortie)}", file=sys.stderr)


if __name__ == "__main__":
    main()
