#!/usr/bin/env python3
"""Fabrique texte.png : les mots du shader « fiche pilote », en blanc sur transparent, une ligne par bande de 256 px.

    python3 fabrique_texte.py          (il faut Pillow)

Polices libres (OFL, licences dans polices/) : Archivo Italic au plus gras et au plus large (proche du lettrage de
Passenger Princess), Space Mono Bold pour les petites mentions. Le script affiche la largeur de chaque ligne, en
fraction de la largeur de l'image : à recopier dans LIGNES de fiche.glsl si on change un texte.
Sur le Pi, l'image va dans assets/images ; le renderer la retourne (bas de l'image = v 0), l'atelier aussi.
"""
import os

from PIL import Image, ImageDraw, ImageFont

ICI = os.path.dirname(os.path.abspath(__file__))
W, H, BANDE = 2048, 1024, 256


def archivo(taille, largeur, graisse):
    f = ImageFont.truetype(os.path.join(ICI, "polices", "Archivo-Italic.ttf"), taille)
    f.set_variation_by_axes([graisse, largeur])          # axes : Weight, Width
    return f


LIGNES = [
    ("PROTOGEN", archivo(200, 125, 900), 0),
    ("BOOP!", archivo(200, 125, 900), 0),
    ("UNIT NAME // PROTOGEN", ImageFont.truetype(os.path.join(ICI, "polices", "SpaceMono-Bold.ttf"), 64), 14),
    ("HEXAGONS ARE THE BESTAGONS", archivo(96, 108, 850), 0),
]

img = Image.new("RGBA", (W, H), (255, 255, 255, 0))
d = ImageDraw.Draw(img)
for i, (texte, police, espace) in enumerate(LIGNES):
    x, haut = 8, i * BANDE
    # centré verticalement dans sa bande, sur la hauteur des capitales
    b = police.getbbox("H")
    y = haut + (BANDE - (b[3] - b[1])) / 2 - b[1]
    for c in texte:
        d.text((x, y), c, font=police, fill=(255, 255, 255, 255))
        x += police.getlength(c) + espace
    print("ligne %d  %-28s largeur %.4f" % (i, texte, (x - espace + 8) / W))
img.save(os.path.join(ICI, "texte.png"))
