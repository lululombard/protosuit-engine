#!/usr/bin/env python3
"""Assemble les variantes d'un essai qui partagent du code.

    python3 assemble.py ../essais/02-image

Dans l'essai : _commun/*.glsl (le code partagé) et _sources/<variante>.glsl, qui contient une ligne « // @commun ».
Écrit <essai>/<variante>.glsl avec le code partagé à la place de cette ligne : chaque variante reste un shader
autonome, au format du Pi, qu'on peut copier tel quel dans assets/shaders/animations.
"""
import glob
import os
import sys

essai = os.path.abspath(sys.argv[1])
commun = "".join(open(f, encoding="utf-8").read() for f in sorted(glob.glob(os.path.join(essai, "_commun", "*.glsl"))))
for src in sorted(glob.glob(os.path.join(essai, "_sources", "*.glsl"))):
    texte = open(src, encoding="utf-8").read()
    if "// @commun" not in texte:
        sys.exit("%s : pas de ligne « // @commun »" % src)
    sortie = os.path.join(essai, os.path.basename(src))
    with open(sortie, "w", encoding="utf-8") as fh:
        texte = texte.replace("// @commun", commun.rstrip("\n"))
        # « #version » doit rester la première ligne : l'avertissement vient juste après
        premiere, _, reste = texte.partition("\n")
        fh.write(premiere + "\n// FICHIER ASSEMBLÉ par outils/assemble.py : modifier _sources/ et _commun/, pas ce fichier.\n" + reste)
    print(sortie)
