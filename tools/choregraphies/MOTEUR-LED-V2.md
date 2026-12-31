# Moteur des bandes LED, version 2 : document de conception

Statut : **proposition à relire** (2026-12-05). Rien n'est codé. Ce document remplace, une fois validé, les
sections 3 et 4 de `SPECTACLE-PROTOCOLE.md` (moteur de zones, catalogue des effets) et le format 6.1 des marques.

Les **questions ouvertes** sont regroupées au §11, chacune avec une recommandation.

---

## 1. Le besoin

Le besoin, reformulé en exigences. Si l'une est fausse ou manque, tout le reste en dépend.

**Deux exigences principales, toutes les deux obligatoires**

- **E1 — Ça tourne bien sur le matériel.** Les bandes (ESP32 aujourd'hui, RP2350 demain), le Pi (régie, écrans)
  et le visage doivent rester fluides et fiables, en spectacle comme en usage normal.
- **E2 — L'outil aide vraiment à créer.** La personne qui conçoit un spectacle doit pouvoir obtenir ce qu'elle a en
  tête simplement, sans connaître la mécanique. Chaque ajout doit être pensé pour elle.

**Exigences de conception**

- **E3 — Pas d'inertie.** On choisit ce qui est le plus pertinent pour l'avenir, même si ça oblige à refaire les
  spectacles existants (on les refera en s'en inspirant). Aucune compatibilité imposée.
- **E4 — Composer plutôt qu'accumuler.** Des **sources** (ce qui donne la couleur : couleur continue, dégradé…) et
  des **modificateurs** posés par-dessus (scintillement, glitch, stroboscope…), empilés en calques. La richesse
  vient des combinaisons, pas du nombre d'effets.
- **E5 — Le mouvement dans le temps** : une couleur qui pulse entre deux réglages (couleur, luminosité), un dégradé
  qui défile ou oscille. Calé sur la musique.
- **E6 — Le sens de lecture d'une bande est un choix, pas une donnée figée** : d'un bout à l'autre (ruban entier),
  à l'envers, du milieu vers les bouts, des bouts vers le milieu.
- **E7 — Symétrie par défaut, pas d'alternance gauche / droite** : personne ne voit les deux côtés à la fois.
- **E8 — Les couleurs se choisissent**, y compris le **noir** (« le noir dégomme les yeux » : des trous noirs sur
  du rouge plutôt que des éclats blancs).
- **E9 — Rien de superflu sur l'ESP32**, mais ce qui ne s'obtient pas autrement y va (le stroboscope en marques
  coûterait des dizaines de marques par seconde).
- **E10 — Les portes restent ouvertes** : micros, mode live et manette, nouvelles bandes, nouvelle carte (V4 :
  RP2350 à la place de l'ESP32).

**Ce qui est hors du périmètre** (inchangé, sauf mention) : le visage (Teensy / ProtoTracer) et les écrans
(renderer). Ils sont concernés seulement par la palette partagée (§4.6, question Q4).

---

## 2. Pourquoi changer : ce qui ne va pas aujourd'hui

- **Les effets sont des « looks » fermés.** `code`, `alternance` et `glitch` sont la reprise de l'ancien mode scène :
  chacun mélange sa couleur, son mouvement et son hasard. Pour un nouveau rendu, il faut un nouvel effet complet.
  C'est l'inertie dont parle E3.
- **Les couleurs imposées** : les trous de l'alternance sont toujours noirs, les tranches blanches du glitch sont
  toujours blanches (d'où les flashs blancs non voulus dans FOREVER).
- **Aucun mouvement dans le temps** sans poser des marques en série (une respiration = des dizaines de marques).
- **La géométrie est l'index brut des LEDs.** L'effet ne sait ni où est le milieu de l'arche, ni dans quel sens
  chaque bande est montée.
- **Le format des marques est presque plein** : 6 des 8 bits de « champs » sont pris, 5 sorties maximum (masque de
  5 bits), le niveau de zone passe par un « calque 7 » bricolé.

---

## 3. Principes

1. **Trois axes indépendants** : *quoi* (la source : quelle couleur), *où* (la lecture de la bande), *quand*
   (la modulation dans le temps). Chaque brique ne fait qu'une chose.
2. **Les briques travaillent sur une position, pas sur un index.** Le montage dit où est chaque LED ; la lecture
   transforme cette position ; la brique ne voit qu'un nombre de 0 à 1.
3. **Le temps est musical.** Périodes et cadences en temps (¼, ½, 1, 2, 4…), phase calée sur le battement, pour que
   tout reste en place après un saut dans le morceau et que l'aperçu montre exactement le proto.
4. **Le montage est une donnée** (fichier), pas du code : ajouter une bande, changer de carte, ou découvrir que
   l'arche commence par l'autre bout ne demande pas de réécrire les effets.
5. **Le format est extensible** : un ancien firmware ignore ce qu'il ne connaît pas, au lieu de se tromper.
6. **Même moteur partout** (ESP32 / RP2350, PC, navigateur), vérifié par des tests de concordance, brique par
   brique.

---

## 4. Le modèle

### 4.1 Le montage (`montage.json`)

Décrit une fois le matériel ; le firmware, le PC et l'éditeur le lisent (le firmware sous forme d'en-tête généré).

```json
{ "sorties": [
    { "n": 0, "nom": "arche",     "leds": 123, "milieu": 63,  "debut": "droite" },
    { "n": 1, "nom": "oreille G", "leds": 40,  "debut": "base" },
    { "n": 2, "nom": "oreille D", "leds": 40,  "debut": "base" },
    { "n": 3, "nom": "fin G",     "leds": 60,  "debut": "avant" },
    { "n": 4, "nom": "fin D",     "leds": 60,  "debut": "avant" } ],
  "paires": [[1, 2], [3, 4]] }
```

Pour chaque LED, le montage donne une **position** `u` de 0 à 1 le long de la bande, dans un sens physique cohérent
(les deux oreilles de la base, près du visage, vers la pointe ; les deux fins de l'avant vers la pointe : la même
brique donne donc un résultat symétrique des deux côtés sans rien faire).

Sens confirmés (2026-12-05) :

- **arche** : part de la droite du porteur, finit à gauche. **Elle n'a que ≈ 123 LEDs, pas 300** (mire du 2026-12-05 :
  frontière à 120 visible, 2 ou 3 LEDs au-delà, cachées par la fin gauche). **Milieu visible : entre les LEDs 62 et
  63** (validé à l'œil). Le firmware (`config.h`), l'aperçu (`zones.js`, `tete/leds.json` : 300 points le long de
  l'arche) et les spectacles supposent 300 : tout ce qui est dessiné après la LED 123 ne se voit pas, et l'aperçu
  étale l'arche 2,4 fois trop serrée. Gain au passage : l'envoi de l'arche passe de ≈ 9 ms à ≈ 4 ms par image ;
- **oreilles** : de la base (près du visage) à la pointe ;
- **fins** : le ruban serpente de l'avant jusqu'à la pointe. Trois diffuseurs devant fondent la lumière : on ne
  distingue pas les rangées, on voit un avant et une pointe. La fin se traite donc comme un ruban simple, de l'avant
  (premières LEDs) à la pointe (dernières), sans notion de rangées ;
  un dégradé reste perçu (chaque zone est teintée par les LEDs derrière elle), mais pas un détail de 1 ou 2 LEDs.
  L'aperçu le montre déjà fidèlement (`tete3d.js` et `plat.js` : chaque point du diffuseur reçoit la lumière des
  LEDs proches, en gaussienne de 12 mm) : il reste la référence de ce que voit le public ;
- gauche et droite sont symétriques.

### 4.2 La lecture (le « où »)

Un réglage de chaque calque, qui transforme `u` avant de le donner à la brique :

| lecture | position vue par la brique | exemple |
|---|---|---|
| ruban → | `u` | un dégradé d'un bout à l'autre |
| ruban ← | `1 - u` | le même à l'envers |
| milieu → bouts | `|2u - 1|` | une vague qui part du nez vers les côtés |
| bouts → milieu | `1 - |2u - 1|` | deux vagues qui se rejoignent au milieu |

Coût : une ou deux opérations par LED.

### 4.3 Les calques et l'empilement

Inchangé dans l'esprit : chaque sortie a **N calques** dessinés de bas en haut, puis un **niveau** de sortie.

- Un calque **source** dessine sa couleur, puis se pose sur ce qu'il y a dessous avec son **mélange**
  (remplace, ajoute, max, multiplie) et son **intensité**.
- Un calque **modificateur** transforme directement ce qu'il y a dessous ; son intensité est sa force.
- Le **niveau** de sortie devient une cible normale (plus de « calque 7 ») : il se fond et se module comme le reste.

Les modificateurs prennent des calques : « dégradé + scintillement + flash » en occupe déjà trois. D'où la
question Q1 (passer à 6 calques).

### 4.4 Les briques (le « quoi »)

**Réglages communs à toutes les sources** : couleurs A et B (libres ou palette), lecture.

**Sources**

| brique | ce qu'elle dessine | réglages propres |
|---|---|---|
| **couleur** | A partout (ou un mélange A → B) | mélange A → B |
| **dégradé** | de A vers B le long de la lecture | répétitions (1 = un seul dégradé), forme (A→B ou A→B→A), **décalage** (glisse le dégradé : moduler le décalage = le faire défiler ou osciller) |
| **blocs** | blocs A ou B tirés au hasard, qui changent à une cadence (le scintillement des deux hôtes) | taille des blocs, cadence |
| **impulsion** *(2026-12-05)* | un paquet de LEDs (tête A, traînée de A vers B) qui parcourt la lecture et sort au bout ; une par marque portant la brique (les 4 dernières restent en vol), ou relancée à une cadence calée sur la mesure | largeur, traînée, parcours, cadence (0 = une par marque), décalage dans la cadence |
| **arc-en-ciel** *(2026-12-19)* | toutes les teintes le long de la lecture (A et B ne servent pas) ; le key time du mode rave, à faire défiler en modulant le décalage en scie | répétitions, décalage (‰ d'un tour), saturation |

**Modificateurs**

| brique | ce qu'elle fait à ce qu'il y a dessous | réglages propres |
|---|---|---|
| **éclats** | des éléments qui s'allument puis s'éteignent, teintés vers la couleur A (noir = trous, blanc = étincelles, une couleur = paillettes) | taille (1 LED → une tranche), densité, montée, descente, **synchro** (chacun sa vie ↔ tous au même instant), cadence |
| **frémissement** | fait varier doucement la luminosité du dessous (zones de quelques LEDs qui s'assombrissent et s'éclaircissent lentement, comme un reflet sur l'eau) ; la couleur ne change pas | profondeur (de combien ça s'assombrit), taille des zones, vitesse |
| **masque** *(plus tard)* | cache ou révèle le dessous à partir d'une position : moduler ou fondre la position = un rideau qui s'ouvre depuis le milieu ou depuis les bouts | position, douceur du bord |

**Éclats** réunit le scintillement et le glitch (Q3) :

- *étincelles* : taille 1, peu dense, chacun sa vie, descente lente, A blanc ou coloré ;
- *trous noirs* : A noir, petits, chacun sa vie (le rouge « mangé » de noir de la première version de FOREVER) ;
- *glitch* : tranches de 10 à 40 LEDs, tous au même instant, montée et descente nettes, cadence rapide ; la couleur
  au choix, sans le décalage des tranches (peu d'intérêt en 1D, comme tu l'as dit).

### 4.5 La modulation (le « quand »)

N'importe quel réglage d'un calque (intensité, mélange A → B, décalage, densité…) et le niveau d'une sortie
peuvent **osciller tout seuls** :

| réglage de la modulation | valeurs |
|---|---|
| forme | sinus, triangle, dent de scie montante / descendante, carré (avec la part « allumée »), aléatoire lissé, aléatoire en paliers |
| période | en temps (1/16 … 16 mesures) ou en ms |
| phase | où commence le cycle, calée sur le battement |
| entre | les deux valeurs extrêmes (ex. intensité de 30 % à 100 %) |

Ce que ça donne, sans aucune nouvelle brique :

- **respiration** = couleur, intensité modulée en sinus sur 2 temps ;
- **pulsation entre deux réglages** = mélange A → B modulé (A et B portent chacun couleur et luminosité) ;
- **dégradé qui défile** = décalage modulé en dent de scie ; **qui oscille** = en triangle ou sinus ;
- **stroboscope** = niveau (ou intensité) modulé en carré, ¼ de temps, 15 % allumé (Q2) ;
- **néon en panne** = intensité modulée en aléatoire en paliers ;
- **pulsation sur le temps** = dent de scie descendante d'un temps.

Coût : un calcul par modulation et par image (pas par LED), quelques dizaines d'opérations en tout.

Plus tard, d'autres **sources de modulation** prendront la même place : niveau du micro, gâchette de la manette,
enveloppe déclenchée sur un temps. La structure est prévue pour ça (E10).

Ça revient sur une décision d'hier (« la respiration reste un effet composé dans l'outil ») : avec une modulation
générique, la respiration ne coûte plus de code dédié sur l'ESP32 et ne fait plus de trafic. Voir Q8.

### 4.6 Les couleurs et la palette du spectacle

Aujourd'hui chaque marque porte ses couleurs en RVB. Proposition (Q4) : une **palette du spectacle** de quelques
couleurs nommées (« principale », « secondaire », « accent »…). Une marque donne soit une couleur libre, soit une
place de la palette. Changer la palette (avec un fondu) recolore tout ce qui y fait référence.

La même palette peut nourrir **la tête** (sa palette devant / derrière / milieu, déjà pilotée par la régie) et
**les écrans** (les réglages `externalColor` des shaders). Ça répond directement au problème vu sur FOREVER : les
écrans n'étaient pas de la couleur de la tête.

Le Pi a déjà un gestionnaire de palette pour l'usage normal (`engine/renderer/palette_manager.py`) : un preset
porte une palette A / B qui colore la tête, les bandes, et les écrans. Pour les écrans, chaque shader déclare dans
`config.yaml` quels réglages de couleur suivent la palette : `externalColor` prend A, `externalColorAnalogous`
prend B (92 réglages marqués aujourd'hui). Le gestionnaire les renvoie quand le preset ou le shader change.
La palette du spectacle réutiliserait ce mécanisme, piloté par la régie :

- **bandes** : l'ESP32 garde la palette en mémoire. Un changement de palette est une seule petite marque (les
  nouvelles couleurs et la durée du fondu), envoyée en avance comme les autres ; l'ESP32 fait le fondu lui-même et
  recolore tous les calques qui pointent vers la palette. Le Pi n'envoie jamais de couleurs LED par LED ;
- **tête et écrans** : la régie envoie A / B à la tête (Teensy) et aux réglages marqués du shader en cours ; à
  chaque changement de shader, aux réglages du nouveau ;
- une marque Écrans qui règle une couleur explicitement garde la main sur ce réglage, jusqu'au prochain
  changement de shader ;
- dans l'inspecteur Écrans, un réglage de couleur propose « palette A / B » à côté de la couleur libre ;
- un shader dont les couleurs ne sont pas marquées garde les siennes (on marque ceux qui manquent, au cas par cas) ;
- l'étalonnage par support (`palette_calibration` : tête, bandes, écran) s'applique déjà, pour qu'un même rouge
  se ressemble partout.

### 4.7 Les transitions

Gardées telles quelles, elles marchent : délai, durée, courbe (linéaire, douce, accélère, ralentit, nette,
expo), couleurs en OKLab, intensité perçue, fondu enchaîné quand on change de brique, sortie arrondie une seule fois (luminosité comprise) : tramage spatial fixe sur les zones diffusées (oreilles, fins), arrondi simple sur l'arche (2026-12-05).

---

## 5. Le format des marques v2

Principe : un en-tête fixe, puis des **champs étiquetés** (type, longueur, données). Un champ inconnu est sauté
grâce à sa longueur : un vieux firmware ignore une nouveauté au lieu de mal lire la suite.

```
en-tête (13 octets)
  t          u32   instant (ms, temps du morceau)
  sorties    u16   masque : jusqu'à 16 sorties (5 aujourd'hui)
  cible      u8    0..5 = calque ; 0xF0 = niveau de la sortie ; le reste : lu, sans effet
  courbe     u8    forme (0 linéaire … 5 expo) + 0x10 OKLab + 0x20 perçue
  delai      u16   ms
  duree      u16   ms
  longueur   u8    octets des champs qui suivent (pour sauter une marque entière)
champs : type u8, longueur u8, données (petit-boutiste) ; un type inconnu est sauté
  0x01 brique        u8
  0x02 couleur A     3 x u8            (place de palette : 1 octet, étape 4)
  0x03 couleur B     3 x u8
  0x04 intensité     u8
  0x05 réglage       numéro u8, valeur u16          (un champ par réglage)
  0x06 mélange       u8
  0x07 lecture       u8
  0x08 modulation    cible u8 (0..7 réglage, 8 intensité ou niveau), forme u8, rapport u8, phase u8 (/256),
                     période u16 (durée musicale), de u16, à u16
  0x09 fin de modulation   cible u8 (fondue sur la durée de la marque)
  0x0A… réservé (palette, sources de modulation externes, masques, ce qu'on n'a pas prévu)
```
Durée musicale (période, réglages de durée) : 16 bits, bit haut à 1 = millisecondes (0..32 767), sinon 96es de
temps (96 = un temps, 24 = une double croche).

Taille : un flash ≈ 25 octets, une respiration ≈ 25 octets **une seule fois** (au lieu de 2 marques par cycle).
La version du format part avec `debut` ; l'ESP32 annonce la sienne dans son statut.

Le transport ne change pas (confirmé le 2026-12-05) : le Pi envoie les marques au fil de la lecture, 1,5 s en
avance, par la liaison série ; l'ESP32 ne garde que les prochaines (256 au plus) et oublie celles qu'il a jouées.
Pas de préchargement du spectacle entier : la mémoire de l'ESP32 ne suffirait pas pour les longs morceaux, et le
live passe par le même chemin.

---

## 6. Le budget de calcul (E1)

Ce qu'on sait :

- ESP32 « esp32dev », 2 cœurs à 240 MHz, **sans mémoire externe** (≈ 300 Ko libres en tout).
- Les LEDs ont leur tâche sur le cœur 0, une image toutes les 10 ms au plus (100 images/s) ; **l'arche seule
  prend ≈ 9 ms à envoyer** (300 LEDs WS2812). Le calcul doit donc rester bien en dessous de quelques ms.
- Le statut renvoie déjà `ips` (images par seconde) et `us` (temps de calcul d'une image).

Règles pour chaque brique :

- **par LED : seulement des opérations simples** (additions, multiplications, tables). Pas de `sin`, `pow`, `exp`
  par LED : des tables précalculées ;
- **par image : tout ce qui ne dépend pas de la LED** (modulation, couleurs, phase) est calculé une fois ;
- **un calque à intensité 0 ne coûte rien** (déjà le cas).

**Mesures de l'étape 0 (2026-12-05, après la correction de l'arche à 123 LEDs, firmware actuel)** :

| cas | images/s | calcul d'une image | mémoire libre |
|---|---|---|---|
| arche à 300 LEDs (avant correction), 1 calque | 90 | 0,67 ms | 268 Ko |
| arche à 123 LEDs, 1 calque | 100 (le maximum) | 0,42 ms | 279 Ko |
| pire cas : 4 calques actifs (code, alternance, code « max », glitch) sur les 5 sorties, fondu OKLab en cours | 100 | 2,3 ms | 279 Ko |

Soit ≈ 0,55 ms par calque actif : **6 calques ≈ 3,4 ms**, large dans les 10 ms d'une image. Q1 (6 calques) est
confirmée par la mesure.

Le RP2350 de la V4 (2 cœurs Cortex-M33 à 150 MHz, flottants simple précision, envoi des LEDs par PIO, donc sans
charge pour le processeur) a un budget du même ordre. Le moteur reste du C++ sans Arduino ni FastLED, donc portable.

---

## 7. L'éditeur (E2)

Ce que la personne qui crée doit vivre :

- **Une bibliothèque en trois familles** : *Sources*, *Modificateurs*, *Looks* (presets prêts à l'emploi :
  Étincelles, Trous noirs, Glitch, Stroboscope ¼, Respiration, Dégradé qui défile, Vague depuis le nez, Néon en
  panne, Flash). On pose un look d'un double-clic, puis on retouche.
- **Chaque réglage a un bouton ∿** : il le fait osciller. Un petit panneau propose la période en temps (¼ ½ 1 2 4,
  des boutons, pas des chiffres), la forme (des pictogrammes), et « entre » (un curseur à deux poignées).
- **La lecture en pictogrammes** : → ← ↔ (milieu → bouts) →← (bouts → milieu).
- **Les couleurs** : d'abord les pastilles de la palette du spectacle, puis une couleur libre.
- **Voir ce qui est empilé** : à la tête de lecture, une liste des calques actifs de la zone choisie (« dégradé
  rouge → violet · éclats noirs · flash »), avec un bouton **solo** pour voir un calque seul.
- **Les noms disent ce qu'on voit** (« éclats », « dégradé », « respiration »), jamais un terme interne.
- **Moins de marques à poser** : la modulation remplace les séries de réglages ; la frise reste lisible.

Ce qu'on garde : les sections, les presets liés, l'outil sélection, l'aimant, la fusion des brouillons.

---

## 8. Les vérifications

- **Concordance brique par brique** : pour chaque brique, chaque lecture, chaque forme de modulation, le
  navigateur et le C++ du PC doivent donner les mêmes couleurs (écart ≤ 1/255), sur des marques tirées au hasard
  en plus des spectacles réels.
- **Sur le proto** : `ips` et `us` relevés avec le spectacle « pire cas », puis un essai à l'œil de chaque look.
- **Le rendu reste déterministe** : tout le hasard vient du temps du morceau ; revenir en arrière redonne la même
  image, l'aperçu montre le proto.

---

## 9. Ce qu'il faudra refaire

- Le catalogue et les numéros d'effets repartent de zéro (E3).
- **FOREVER v2 / MP3** : un convertisseur fait le gros du travail (code → couleur + frémissement, alternance →
  blocs + éclats noirs, les flashs et les coupures tels quels), tes retouches à la main comprises ; puis on
  retouche ensemble ce qui peut être mieux fait avec les nouvelles briques (les trous noirs du passage sombre,
  les « coup gauche » alternés à remplacer par des coups symétriques).
- **EVERLASTING, HEADLESS LOUNGE, le premier FOREVER** : refaits plus tard, en s'en inspirant.
- Le générateur `forever_v2.js` et l'import osu! sont adaptés aux nouvelles briques.

---

## 10. Les portes ouvertes (E10)

- **Micros** : une source de modulation de plus (niveau, graves, attaque) ; aucune brique à changer.
- **Live / manette** : un bouton pose un look par-dessus ce qui joue (les modificateurs s'y prêtent), une
  gâchette module un réglage ; le format permet déjà « maintenant » et « au prochain temps ».
- **Nouvelles bandes, nouvelle carte** : une ligne dans `montage.json` ; 16 sorties dans le format.
- **Masques et rideaux, brique « vague »** : réservés dans le format, à ajouter quand le besoin se présente.
- **Tête et écrans** : la palette du spectacle, puis peut-être la même modulation pour les réglages des écrans.

---

## 11. Questions pour toi

Chacune avec une recommandation.

Réponses du 2026-12-05 : tout est tranché.

- **Q1 — 6 calques par zone** : **oui**, confirmé par la mesure (§6 : ≈ 3,4 ms par image).
- **Q2 — Le stroboscope comme modulation**, avec un look « Stroboscope » : **oui**.
- **Q3 — Scintillement et glitch fusionnés dans « éclats »** : **oui**.
- **Q4 — Une palette du spectacle**, partagée avec la tête et les écrans (fonctionnement au §4.6) : **oui** ;
  place réservée dans le format dès maintenant, réalisation à l'étape 4.
- **Q5 — Limite du stroboscope** : **pas de limite imposée ni d'avertissement** ; l'usage avec parcimonie est un
  choix artistique. Seule reste la limite du matériel : les bandes affichent 100 images/s (l'arche met ≈ 9 ms à
  s'écrire), donc au plus 50 éclairs/s, et la part « allumée » est arrondie à 10 ms. À 180 BPM, un éclair par
  double croche fait 12 éclairs/s, soit 8 images par cycle : aucun souci. Le stroboscope étant calé sur le temps du
  morceau, il ne dérive pas. Si une cadence dépasse ce que les bandes peuvent montrer, l'éditeur l'affiche tel que
  le proto le rendra (pas de surprise), sans l'interdire.
- **Q6 — Le montage réel** : arche **de la droite vers la gauche, ≈ 123 LEDs, milieu entre 62 et 63** (mire) ;
  oreilles de la base à la pointe, fins de l'avant à la pointe (sans rangées, à cause des diffuseurs).
- **Q7 — Le frémissement** : **un modificateur, nommé « frémissement »** (détail ci-dessous).
- **Q8 — La respiration en modulation native** : **oui**.

**Q7 en détail.** Le frémissement est aujourd'hui le réglage `fremissement` de l'effet `code` (55 par défaut) : la
luminosité de chaque LED varie doucement entre 100 % et un peu moins (78 % à 55), selon un bruit lisse (bruit de
Perlin) qui dérive lentement : des zones d'environ 6 LEDs s'assombrissent et s'éclaircissent en ≈ 1,5 s, comme
un reflet sur l'eau. La couleur ne change jamais, rien ne s'allume ni ne s'éteint d'un coup. C'est ce qui empêche
une couleur unie d'avoir l'air « morte ».

| | frémissement | éclats |
|---|---|---|
| nature | une texture continue, partout à la fois | des événements séparés, à des endroits précis |
| dans le temps | dérive lente et lisse | apparition, puis extinction (montée, descente) |
| ce qui change | la luminosité seulement, de quelques % | la couleur (vers A : noir, blanc, une teinte) |
| à l'œil | une matière vivante, discrète | des étincelles, des trous, des tranches |

Deux façons de le ranger :

- **réglage commun des sources** (proposé au §4.4) : gratuit (pas de calque), mais il ne s'applique qu'à la source
  qui le porte ;
- **modificateur à part entière** : un calque de plus, mais il s'applique à tout ce qu'il y a dessous (une pile
  dégradé + couleur frémit d'un bloc), et sa force se module comme le reste.

Retenu : **modificateur**, plus fidèle au découpage sources / modificateurs ; les 6 calques laissent la place.

---

## 12. Les étapes

Chacune se termine par une vérification, et une validation de ta part avant la suivante.

0. **Mesures et mire** : temps de calcul actuel et pire cas, orientation des bandes (Q6). Rien de flashé.
1. **Moteur v2 sur PC et navigateur** : montage, lecture, couleur / dégradé / blocs, éclats, modulation, format
   v2 ; concordance JS / C++. Rien sur le proto.
2. **Firmware v2** : flash de l'ESP32, mesures sur le proto, essai à l'œil de chaque look.
3. **Régie et éditeur** : la régie envoie le format v2 ; l'éditeur (bibliothèque, ∿, lecture, empilement visible,
   looks) ; conversion de FOREVER MP3 et retouches avec toi.
4. **Palette du spectacle** : bandes, tête, écrans.

---

## 13. État de la réalisation

**Étape 0 (2026-12-05) : faite.** Mesures au §6, montage au §4.1, arche corrigée à 123 LEDs partout (firmware
flashé).

**Étape 1 (2026-12-05) : faite.** Rien sur le proto.

| quoi | où |
|---|---|
| montage + catalogue des briques (fait foi) | `tools/choregraphies/leds2/catalogue.json`, générateur `leds2/gen.py` |
| moteur C++ (ESP32 et PC) | `firmware/esp32/lib/leds2/` (`leds2.h`, `leds2.cpp`, `briques.cpp`, `bruit2.h`, `catalogue2.h` généré) |
| moteur JavaScript (aperçu, éditeur) | `tools/choregraphies/apercu/leds2.js` (+ `leds2_catalogue.js` généré) |
| marques JSON -> fil (régie) | `engine/choreo/marques2.py` |
| essais | `tools/choregraphies/moteur/leds2_pc/concordance.sh [graine] [nb]` |

Vérifié : décodage / réencodage identique ; concordance JS / C++ sur un scénario qui passe par chaque look et 1 500
marques tirées au hasard (5 graines) : écart maximal 1/255, aucune valeur au-delà. Coût sur PC : ≈ 18 µs par image
pour un scénario chargé (l'ancien moteur : ≈ 5 µs pour un spectacle simple) ; la mesure sur l'ESP32 se fera à
l'étape 2.

Choix faits en réalisant (à relire, aucun n'est figé) :

- **Les deux côtés d'une paire ont la même graine** (oreilles, fins) : la même brique y dessine exactement la même
  chose, symétrique par construction. L'arche lue « milieu vers bouts » est symétrique elle aussi.
- **Éclats, descente à 0** = l'éclat tient jusqu'à la fin de son cycle (pour les tranches de glitch).
- **Une modulation par cible** ; jusqu'à 4 par calque et 4 sur le niveau. Elle apparaît et s'arrête en fondu, sur la
  durée de la marque qui la pose ou l'arrête.
- **Changer de brique arrête les modulations de ses réglages** (pas celle de l'intensité) : ils appartenaient à
  l'ancienne brique. Pendant le fondu enchaîné, l'ancienne brique est figée sans ses modulations.
- **Chaque réglage est borné à sa plage** (répétitions 1..16, tailles 1..123, parts 0..255) : une valeur absurde ne
  peut pas casser le rendu.
- **Dégradé et couleur mélangés en OKLab**, avec une table de 17 couleurs par image (aucun calcul coûteux par LED).
- **Le tempo est en flottants 32 bits** des deux côtés, pour que les frontières de cycle tombent pareil.

**Prochaine étape.** Dans le plan initial, l'étape 2 (firmware) précédait l'étape 3 (régie, éditeur, conversion).
Mais flasher le moteur v2 seul rendrait FOREVER muet sur les bandes jusqu'à la conversion. Ordre retenu : firmware
v2 **et** régie v2 **et** conversion de FOREVER MP3 préparés ensemble, vérifiés sur PC, puis un seul flash.


**Étapes 2 et 3, préparées sur PC (2026-12-05).** Firmware v2 compilé (`lib/leds2`, état `"format":2`) ; régie
(`engine/choreo/marques2.py`, `choreo_player.py` refuse un spectacle v1) ; éditeur migré (briques, calques 0..5,
∿ sur chaque réglage et l'intensité, lecture, bibliothèque Sources / Modificateurs) ; les 5 morceaux convertis
(`leds2/convertit.js --ecrit`, sauvegardes `*.avant-leds2`), les spectacles des mises recompilés par l'éditeur.
Vérifié : 5 spectacles importés à l'identique, mise.js 40/40, éditeur 53/53 dans Chromium, écrans 80/80, toutes les
marques s'encodent.

**Sur le proto (2026-12-05, nuit).** Déployé dans `~/protosuit-engine` (sauvegardes `*.avant-leds2`), ESP32 flashé
(flash complet d'avant : `~/esp32-sauvegardes/avant-leds2-2026-12-05/`). FOREVER MP3 joué son coupé, avec des sauts
à 28 s, 151 s et 257 s : `format 2`, 100 images/s, 1,3 à 1,5 ms de calcul par image, écart ≤ 50 ms, 0 marque perdue,
tas 247 Ko. Reste à le regarder en vrai.
