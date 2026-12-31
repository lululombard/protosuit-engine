#!/usr/bin/env python3
"""Animation (Xilent feat. Diamond Eyes), mise en scène v2 (2026-12-06) : générée depuis beatmap.osu (rythme,
sections commentées, notes tenues, spinners) ; pas de clip : palette choisie autour du bleu du proto.

    python3 morceaux/animation/outils/generer_mise.py      -> morceaux/animation/animation.mise.json

Proposition validée (2026-12-06) :
- palette autour du bleu du proto (peinture bleu électrique, visière noire, intérieur des oreilles blanc) : bleu /
  cyan / violet au calme, magenta + orange (complémentaires) aux drops, violet + ambre au 2nd hook, rouge à la fin ;
- strobe au 1er drop, là où les notes passent en double-croches (1:04.9 -> 1:06.3), et nulle part ailleurs ;
- dans ce morceau les spinners sont des petits arrêts de batterie (pas des montées) : creux, glitch noir ;
- dans ce morceau, finish = le kick (commentaire de 2:34.6), pas un climax ;
- « animation » chanté sur les 2 dernières mesures de certaines sections : effet SCAN sur la tête ;
- écrans : pas de shaders Liquicity (logo) ; galaxy_of_dreams (calme), dnb_tunnel (thème, drops), dnb_envol (2nd
  hook ; créé pour ce morceau : aurora_waves était trop calme), tous ≈ 60 images/s mesurées sur le Pi ;
- PUMP : l'ancien zoom jugé « goofy » ; refait en coup de lumière (patch 0025), à l'essai dans les drops ;
- fin : le bruit blanc s'arrête net à 4:48.78 (mesuré dans l'audio) : noir total à cet instant.

Calques : 0 ambiance, 1 coups (éteint au repos), 2 impulsions, 3 textures, 4 accents, niveau (NIV).
"""
import os
import sys

D = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))           # morceaux/<morceau>
NOM = os.path.basename(D)
sys.path.insert(0, os.path.join(D, "..", "..", "moteur"))
from mise2 import (ARCHE, FINS, MS, NIV, OREILLES, TOUT, Beatmap, Mise, couleur,  # noqa: E402
                   degrade, eclats, flash, fremissement, impulsion, mod, strobe, tenue)

bm = Beatmap(D)
M = Mise(NOM, bm, D)
S = bm.sections
ARRET = 288780                               # l'audio s'arrête net (bruit blanc coupé)

# ------------------------------------------------------------------ couleurs (pas de clip : autour du bleu du proto)
CALME = ("1a3cff", "30c8ff")                 # bleu électrique, cyan
THEME = ("2a50ff", "9a40ff")                 # bleu, violet
DROP = ("ff1f8f", "ff8c1a")                  # magenta, orange : les complémentaires du bleu
HOOK2 = ("8c3cff", "ffb22e")                 # violet, ambre
ARRET_BASSE = ("9ad8ff", "b07cff")           # bleu bébé, lilas
MONTEE = ("2a50ff", "ff1f8f")                # bleu qui vire au magenta du drop
FIN = ("6a2cff", "2a50ff")
ROUGE = ("ff2a1a", "5a10a0")                 # le bruit blanc inquiétant
PAL = [CALME, CALME, CALME, CALME, THEME, THEME, DROP, HOOK2, ARRET_BASSE, DROP, CALME, MONTEE, DROP, HOOK2,
       ARRET_BASSE, THEME, FIN, ROUGE]
assert len(PAL) == len(S), (len(PAL), len(S))
M.palettes([{"t": 0 if k == 0 else s.t, "c1": c1, "c2": c2} for k, (s, (c1, c2)) in enumerate(zip(S, PAL))])

# ------------------------------------------------------------------ presets (dt en temps)
M.preset("fins", "coup fins", "#7dff3a", flash(FINS, 240, eteint_so=OREILLES))
M.preset("oreilles", "coup oreilles", "#c0a0ff", flash(OREILLES, 280, eteint_so=FINS))
M.preset("kick", "kick : fins + oreilles", "#ffffff", flash(FINS | OREILLES, 320) + [
    {"dt": 0, **impulsion(ARCHE, 2, "ffffff", largeur=2, trainee=10, parcours=1)}])
M.preset("snare", "snare : l'arche depuis le milieu", "#ff80c0", flash(ARCHE, 260) + [
    {"dt": 0, **impulsion(ARCHE, 2, "ffffff", largeur=3, trainee=14, parcours=0.75)}])
M.preset("accent", "accent : tout en blanc, bref", "#ffd020", flash(TOUT, 500, ci=4))
M.preset("rafale", "rafale : impulsion des oreilles", "#20e0ff", [
    {"dt": 0, **impulsion(OREILLES, 2, "ffffff", largeur=2, trainee=5, parcours=0.75, lecture="ruban")}])
M.preset("doux", "note douce : vague lente depuis le milieu", "#4060ff", [
    {"dt": 0, **impulsion(ARCHE, 2, "a0c0ff", largeur=4, trainee=30, parcours=4)}])
M.preset("doux_inverse", "note douce : vague des bouts vers le milieu", "#4060ff", [
    {"dt": 0, **impulsion(ARCHE, 2, "a0c0ff", largeur=4, trainee=30, parcours=4, lecture="bouts vers milieu")}])
M.preset("whistle", "whistle : petite vague claire", "#e0f0ff", [
    {"dt": 0, **impulsion(ARCHE, 2, "e0f0ff", largeur=2, trainee=12, parcours=1.5)},
    {"dt": 0, **impulsion(OREILLES, 2, "e0f0ff", largeur=2, trainee=4, parcours=0.75, lecture="ruban")}])
M.preset("croche", "croche : petite impulsion", "#60a0ff", [
    {"dt": 0, **impulsion(ARCHE, 2, "ffffff", largeur=2, trainee=8, parcours=1)}])

DUREES = sorted({round((o.fin - o.t) / bm.bl(o.t) * 4) / 4 for o in bm.objets if o.tenue})
for d in DUREES:
    M.preset(f"tenue{d:g}", f"note tenue {d:g} temps : tout allumé", "#c080ff", tenue(d))
    M.preset(f"tient{d:g}", f"note du thème {d:g} temps : fins + oreilles tenues", "#80a0ff", [
        {"dt": 0, "so": FINS | OREILLES, "ci": 1, "i": 255},
        {"dt": d, "so": FINS | OREILLES, "ci": 1, "i": 0, "du": 150, "cb": 3},
        {"dt": 0, **impulsion(ARCHE, 2, "ffffff", largeur=3, trainee=16, parcours=max(0.5, d))}])


def duree_tenue(o):
    return round((o.fin - o.t) / bm.bl(o.t) * 4) / 4


def fx(t, nom, d=150):
    """un effet de tête en impulsion (comme Everlasting) : il se joue sans changer de visage"""
    M.tete(t, "effect", nom)
    M.tete(t + d, "effect", "NONE")


def mesures_avant(s, n):
    return s.fin - n * 4 * bm.bl(s.fin - 1)


# ------------------------------------------------------------------ briques de section
def calques_rythme(c_fins="c1", c_oreilles="c2", c_arche="c2"):
    return [couleur(FINS, 1, c_fins, i=0, me="ajoute"), couleur(OREILLES, 1, c_oreilles, i=0, me="ajoute"),
            couleur(ARCHE, 1, c_arche, i=0, me="ajoute"), couleur(TOUT, 4, "ffffff", i=0, me="ajoute")]


def fond(A="c1", B="c2", i=150, rep=1, oscille=None, lecture="milieu vers bouts"):
    return [degrade(ARCHE, 0, A, B, i=i, repetitions=rep, lecture=lecture, mods=[oscille] if oscille else None),
            couleur(FINS | OREILLES, 0, A, i=int(i * 0.8))]


def defile(periode):
    return mod("scie montante", periode, 0, 1000, cible="decalage", brique="degrade")


def respire(periode, de=40, a=100):
    return mod("sinus", periode, de, a)


def monte(s, de, a, ci=0, so=ARCHE):
    """l'intensité du calque monte (ou descend) sur toute la section"""
    M.marque(s.t, so=so, ci=ci, i=a, du=round(min(s.fin - s.t, 32000)), cb=1)


# ------------------------------------------------------------------ règles rythmiques (objet osu -> preset)
def r_alterne(o):
    if o.rafale:
        return "rafale"
    if o.fort:
        return "kick"
    return "oreilles" if o.clap else "fins"


def r_theme(o):
    return f"tient{duree_tenue(o):g}" if o.tenue else r_alterne(o)


def r_drop(o):
    """finish = le kick ; clap = la snare ; le reste : fins / oreilles un temps sur deux"""
    if o.rafale:
        return "rafale"
    if o.finish:
        return "kick"
    if o.clap:
        return "snare"
    if o.tenue:
        return f"tient{duree_tenue(o):g}"
    return "fins" if round(o.temps) % 2 == 0 else "oreilles"


REGLES = []


def section(k, nom, defauts, regle, fondu=1200, niveau=255):
    s = S[k]
    M.section(0 if k == 0 else s.t, nom, defauts, fondu=fondu, niveau=niveau)
    REGLES.append((s, regle))
    return s


# 0:00.1 les accords se construisent : presque noir, l'arche se remplit lentement
s = section(0, "intro : les accords", fond(i=15) + calques_rythme(), lambda o: "doux", fondu=0)
monte(s, 15, 140)
# 0:19.4 tout redescend à presque rien
section(1, "silence", fond("c1s", "c1", 30) + calques_rythme(), lambda o: "doux", fondu=2500)
# 0:22.2 montée 1 : noir, tout s'allume pendant chaque note tenue (le piano, « I feel at home »)
section(2, "montée 1 : piano", fond(i=180) + calques_rythme(),
        lambda o: f"tenue{duree_tenue(o):g}" if o.tenue else "tenue1", fondu=600, niveau=0)   # chaque note allume tout (retouche à la main)
# 0:33.2 croches, vers l'accélération ; « animation » sur les 2 dernières mesures
s = section(3, "croches vers l'accélération", fond(i=50, oscille=defile(8)) + calques_rythme(),
            lambda o: "kick" if o.clap else "croche", fondu=800)
monte(s, 50, 200)
fx(mesures_avant(s, 2), "SCAN")
# 0:44.2 le thème
section(4, "le thème", fond(i=130, oscille=defile(16)) + calques_rythme(), r_theme, fondu=0)
# 0:55.3 boucle, la batterie arrive, vers le drop ; strobe sur les double-croches
s = section(5, "boucle vers le drop", fond(i=120, rep=2, oscille=defile(8)) + calques_rythme(),
            lambda o: None if o.t >= STROBE else r_theme(o), fondu=400)
monte(s, 120, 230)
fx(mesures_avant(s, 2), "SCAN")


def debut_doubles_croches(s):
    """le 1er objet de la dernière suite d'objets à ¼ de temps d'écart (les notes « très resserrées »)"""
    O = s.objets
    for k in range(len(O) - 1, 0, -1):
        if (O[k].t - O[k - 1].t) / bm.bl(O[k].t) > 0.26:
            return O[k].t
    return O[0].t


STROBE = debut_doubles_croches(s)
M.preset("strobe_drop", "stroboscope : les double-croches avant le 1er drop", "#ffffff",
         strobe(round((S[6].t - STROBE) / bm.bl(STROBE), 2)))
M.pose("strobe_drop", STROBE)


def drop(k, nom):
    s = section(k, nom, fond(i=210, rep=2, oscille=defile(2)) + [eclats(ARCHE, 3, "c2", 40)]
                + calques_rythme("c1", "c2", "c1"), r_drop, fondu=0)
    # Les transformations du visage marquent les mesures (1er kick de chacune), en cycle sur 4 mesures :
    # SHOCKWAVE (dont le drop), PUMP (le coup de lumière, patch 0025), RBLUR, PHASER en fin de phrase
    vues = []
    for o in s.objets:
        if (o.finish or o is s.objets[0]) and bm.mesure(o.t) not in vues:
            vues.append(bm.mesure(o.t))
            n = len(vues) - 1
            fx(o.t, ("SHOCKWAVE", "PUMP", "RBLUR", "PHASER")[n % 4])
    return s


def hook2(k, nom):
    s = section(k, nom, fond(i=170, oscille=defile(32)) + [couleur(FINS | OREILLES, 0, "c2", i=120,
                mods=[respire(8, 50, 100)])] + calques_rythme(), r_theme, fondu=600)
    return s


def arret_basse(k, nom):
    s = section(k, nom, fond("c1s", "c2s", 50) + calques_rythme(),
                lambda o: "accent" if o.finish else ("whistle" if o.whistle else ("snare" if o.clap else None)),
                fondu=0)
    fx(s.t, "SCAN")
    return s


drop(6, "DROP 1")
hook2(7, "2nd hook : la ligne lente")
arret_basse(8, "la basse s'arrête : « animation »")
drop(9, "DROP 2")
# 2:12.5 ça ralentit (87 BPM) : comme la montée 1, plus sombre
s = section(10, "ralenti", fond("c1m", "c2m", 100) + [fremissement(ARCHE, 3, 110)] + calques_rythme(),
            lambda o: "oreilles" if o.clap else "doux", fondu=1500, niveau=180)
fx(mesures_avant(s, 2), "SCAN")
# 2:34.6 vers le drop 3 : chaque note est un kick, de plus en plus fort
s = section(11, "montée vers le drop 3", fond(i=60, rep=2, oscille=defile(4)) + calques_rythme(),
            lambda o: "kick", fondu=800)
monte(s, 60, 230)
fx(mesures_avant(s, 2), "SCAN")
drop(12, "DROP 3")
hook2(13, "2nd hook (bis)")
arret_basse(14, "la basse s'arrête (bis)")
# 3:40.8 le thème sans batterie, vers la fin : la respiration ralentit
section(15, "le thème, sans batterie", fond(i=140, oscille=defile(16))
        + [couleur(FINS | OREILLES, 0, "c1", i=100, mods=[respire(4, 40, 100)])] + calques_rythme(), r_theme, fondu=800)
# 4:02.9 l'inverse du début : l'arche se vide vers le milieu
s = section(16, "ça ralentit : l'inverse du début", fond(i=140, lecture="bouts vers milieu") + calques_rythme(),
            lambda o: "doux_inverse", fondu=2000)
monte(s, 140, 25)
# 4:24.9 les whistles ralentissent, le bruit blanc monte : de plus en plus de trous noirs, puis noir net
s = section(17, "la fin : bruit blanc", fond(i=120) + calques_rythme(), lambda o: "whistle", fondu=1500)
for frac, dens in ((0.0, 20), (0.35, 60), (0.7, 120), (0.9, 200)):
    M.marque(s.t + (ARRET - s.t) * frac, **eclats(ARCHE | FINS | OREILLES, 3, "000000", dens, taille=3,
                                                    descente=MS(300), cadence=0.25, me="multiplie"))
M.marque(ARRET, so=TOUT, ci=NIV, i=0)
fx(ARRET, "DISSOLVE", d=600)

for s, regle in REGLES:
    for o in s.objets:
        if o.montee:
            continue
        cle = regle(o)
        if cle:
            M.pose(cle, o.t)

# ------------------------------------------------------------------ spinners : ici, des petits arrêts de batterie
for o in bm.objets:
    if not o.montee:
        continue
    M.marque(o.t, so=TOUT, ci=NIV, i=70, du=200, cb=1)
    M.marque(o.t, **eclats(ARCHE | FINS | OREILLES, 3, "000000", 90, taille=4, descente=MS(250), cadence=0.25,
                           me="multiplie"))
    M.marque(o.t, **fremissement(ARCHE, 5, 160))
    fx(o.t, "GLITCHX", d=300)

# ------------------------------------------------------------------ tête
M.tete(0, "face", "DEFAULT")
M.tete(0, "bright", 1)

# ------------------------------------------------------------------ écrans : peu d'animations, aux couleurs de la tête
# des vraies transitions (catalogue du proto), à l'énergie du moment
for k, shader, tr, trd in ((0, "galaxy_of_dreams", None, None), (4, "dnb_tunnel", "T05_scan", 640),
                           (7, "dnb_envol", "G04_warp", 1100), (9, "dnb_tunnel", "T03_glitch", 400),
                           (10, "galaxy_of_dreams", "G02_bloom", 2000), (12, "dnb_tunnel", "G07_shockwave", 600),
                           (13, "dnb_envol", "G04_warp", 1100), (15, "dnb_tunnel", "G06_hex_continuum", 1600),
                           (16, "galaxy_of_dreams", "G01_melt", 3000)):        # trd en ms
    M.ecran(0 if k == 0 else S[k].t, shader, tr=tr, trd=trd)

# drops 1 et 3 : le tunnel tourne dans un sens, l'hexagone du centre dans l'autre ; ça s'arrête au creux du spinner
for k, spin in ((6, -0.17), (12, -0.12)):            # drop 1 : -0.17 (retouche à la main)
    M.ecran(S[k].t, r={"rotSpeed": 0.12, "coreSpin": spin}, du=400)   # l'hexagone : léger
    fin = next(o.t for o in S[k].objets if o.montee)
    M.ecran(fin, r={"rotSpeed": 0.0, "coreSpin": 0.0}, du=800)
M.ecran(ARRET, "blank", trd=0)                     # le son coupe net : coupe nette

M.ecrit()
