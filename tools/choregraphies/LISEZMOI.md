# Chorégraphies du proto

Une vidéo ou une musique peut avoir une chorégraphie : pendant qu'elle joue sur le Pi, la tête (visage, couleur,
effets, luminosité) et les bandes LED (arche, oreilles, fins) suivent la musique. C'est facultatif : un média
sans chorégraphie se joue normalement.

## Le principe : quatre couches

| Couche | Fichier | Rôle |
|---|---|---|
| Le rythme | `beatmap.osu` | Quand ça tape. Édité dans osu! : notes, claps, finish, whistles, sliders, spinners, sections et kiai, commentaires des timing points. |
| La mise en scène | `direction.json` | Ce que fait chaque partie, avec des cartes réutilisables (`styles/styles.json`). |
| La chorégraphie | `<morceau>.choreo.json` | Le résultat compilé : une image des bandes toutes les 40 ms + les commandes de la tête. |
| Le lecteur | `protosuit-choreo` sur le Pi | Suit la position de mpv et envoie au bon moment ; gère les sauts dans la vidéo ; remet tout en place à la fin. |

## Le dossier

```
choregraphies/
  choreo.py            la commande (voir plus bas)
  styles/styles.json   les cartes + la description de chaque réglage (pour l'éditeur)
  moteur/              compile_choreo.py (le compilateur), analyse_rythme.py
  moteur/pi/           choreo_player.py (copie de ce qui tourne sur le Pi) et patchs/ (firmware ESP32 / Teensy, pont)
  morceaux/<morceau>/  morceau.json, beatmap.osu, direction.json, media/, <morceau>.choreo.json
```

`morceau.json` : `titre`, `artiste`, `media` (copie locale, pour les couleurs du clip), `pi_media` (chemin sous
`~/protosuit-engine/assets/` sur le Pi : la chorégraphie est posée à côté, avec le même nom).

## La commande

L'adresse du Pi vient de la variable `CHOREO_PI` (`proto@protosuit.local` si elle n'est pas là).

```
python3 choreo.py liste                        état de chaque morceau (compilé, à jour, sur le Pi)
python3 choreo.py nouveau <morceau> <média> [beatmap.osu]
python3 choreo.py calage <morceau>             la beatmap tombe-t-elle sur le son ? (mesure sur le Pi)
python3 choreo.py compile <morceau>|tout
python3 choreo.py envoie <morceau>|tout        rejoué au prochain lancement du média
python3 choreo.py proto                        ce qui diffère entre le proto et l'éditeur
python3 choreo.py synchro [--force]            met l'éditeur à jour sur le proto
```

## L'éditeur suit le proto (2026-12-07)

L'éditeur doit montrer ce que fait le proto. Il prend ce que le proto publie déjà lui-même (comme son interface
web) et ce qu'il contient, sans rien installer ni faire tourner sur le Pi (`moteur/proto.py`) :

| Partie | Source sur le proto | Ce que l'éditeur en garde |
|---|---|---|
| visages, effets, couleurs de la tête | menu publié par l'ESP32 (`protogen/visor/teensy/menu/schema`) | `apercu/tete_catalogue.json` / `.js` (générés) : éditeurs v1 et v2, cartes (`/api/styles`), compilateur (`FACE("SMUG")`, `FX("PUMP")`) |
| rendu du visage | `~/protosuit-engine/firmware/prototracer` | `moteur/simulateur` recompilé entièrement, visages des morceaux rendus à nouveau ; aussi le simulateur Teensy de ProtoTracer-Helpers s'il est là |
| animations, transitions | liste publiée par le renderer (`protogen/fins/renderer/status/shader`) pour comparer ; `config.yaml` et `assets/shaders/` pour le contenu | `apercu/ecrans_catalogue.json`, `apercu/.proto/` |

- **Après chaque flash de la Teensy ou de l'ESP32, nouveau shader ou changement de `config.yaml` :**
  `python3 choreo.py synchro` (≈ 25 s quand le firmware a changé, quelques secondes sinon).
- À l'ouverture, l'aperçu v1 et l'éditeur v2 comparent (une lecture ssh, < 1 s) ; si le proto a changé, un bandeau
  dit quoi et propose « Mettre l'éditeur à jour ». Le bouton « ⟳ proto » de l'éditeur v2 fait la même chose.
- Refusé pendant qu'une vidéo joue sur le proto (pas de gros transfert pendant une lecture), sauf `--force`.
- Si un numéro de visage ou d'effet change de sens (MAGNET → SHOCKWAVE…), la synchro l'écrit en ATTENTION : les
  cartes de `styles/styles.json` et les mises en scène gardent des numéros, à vérifier.
- `apercu/.proto-synchro.json` (pas dans git) : les empreintes du proto à la dernière synchro.

## Les outils pour écrire un spectacle (2026-12-07)

| Outil | Rôle |
|---|---|
| `moteur/beatmap.py <dossier>` | la fiche du morceau : tempo, sections commentées, claps / finish / whistles, notes tenues et leur durée, montées (`--json`) |
| `moteur/couleurs_video.py <dossier> [--planche x.png]` | les couleurs du clip aux vrais changements (`couleurs_video.json`), et une planche pour les contrôler |
| `moteur/mise2.py` | écrire une mise en scène v2 en Python : briques et réglages par leur nom, couleurs par rôle (c1, c2…) qui suivent la palette, tête et écrans aux mêmes couleurs |
| `moteur/verifie_mise.py <morceau>` | relit une mise selon les règles de style (symétrie, strobe, glitchs blancs, écrans, tête) |
| `node apercu/v2/enregistre.js <morceau>` | compile comme l'éditeur et enregistre (historique gardé) ; rien ne part au proto |

## Les conventions de beatmap

- **clap** : un coup marqué (kick, contretemps) ; **finish** : un climax, avant une pause ; **whistle** : notes
  légères, motif, gimmick ; **slider** : moment tenu ; **spinner** : montée ; **kiai** : passage fort ;
  **new combo** : quelque chose de nouveau.
- Les commentaires des timing points décrivent l'ambiance ; la mise en scène s'écrit d'après eux.
- Changements de tempo : chaque ligne rouge a sa propre grille, c'est géré.

## La mise en scène

`direction.json` : en tête `finish_face` (null = les finish ne changent que l'effet) et `accents`
(`[t ms, durée ms, face, effet]`, avec flash des oreilles) ; puis `sections`, chacune avec `t` (ms), un `style`
(nom ou liste de cartes) et les réglages qui changent. Tous les réglages sont décrits dans
`styles/styles.json` → `parametres`.

Cartes actuelles : `groove`, `montee`, `silence`, `pause_respire`, `fondu`, `derriere_la_porte`, `desespoir`,
`motif_leger`, `gauche_droite`, `kicks_alternes`, `tambours_seuls`, `arche_tenue`, `rafales`,
`refrain_noir_blanc`, `voix_de_cyn`, `chuchotement_de_cyn`, `cassette`.

Sans `direction.json` (EVERLASTING), les règles automatiques d'origine s'appliquent : couleurs prises dans le
clip, expressions par ambiance, sans zones.

### Les zones

Arche = l'ambiance (fond, respiration, notes tenues) ; fins = le battement ; oreilles = les moments marqués.
`ears` off / claps / beats / on ; `alt` (oreilles sur les claps, fins sur les notes) ; `lr` (gauche / droite) ;
`swap` (noir / blanc à tour de rôle) ; `rolls: chase` (rafales autour de la tête) ; `holds: arch`.

### Ce que les retours ont appris

- Chanson sombre et lente : un visage classique stable par partie, des cœurs seulement là où les paroles
  le demandent (lire les sous-titres du clip), des changements de couleur aux moments de structure, le tempo
  porté par les bandes (chaque note s'éteint sur son temps, claps plus forts que les notes).
- Chanson rapide et joyeuse : contraste noir / blanc, rafales en vague, beaucoup de mouvement.
- CROSS (8) = toute la tête en croix (Cyn / Absolute Solver) ; XEYES (12) = yeux en croix avec le sourire.
- Pas de SAD là où la musique n'est pas triste.

## Morceaux

| Morceau | Beatmap | Mise en scène |
|---|---|---|
| everlasting | 141 BPM | règles automatiques (v2), validée |
| forever | 125 / 64 / 126 / 125 BPM | Cyn, zones, un seul cœur (« I need my soul for you »), validée |
| headless_lounge | 128 BPM, refrains denses | noir / blanc, rafales en vague, couleurs libres, validée |

## Côté Pi (rappel)

Lecteur `~/protosuit-engine/engine/choreo/choreo_player.py` (service `protosuit-choreo`) ; mpv avec
`--input-ipc-server=/tmp/mpv-video.sock` ; paquets de scène ESP32
`1,A,B,glitch,host,event[,arche,oreille G,oreille D,fin G,fin D]` lissés par le firmware ; le pont
(`espbridge.py`) envoie les paquets de scène toutes les 40 ms même entre deux commandes. Historique détaillé
des réglages et des corrections : `../leds/LISEZMOI.md`.

## À venir

1. L'aperçu du proto sur le PC (bandes + vrais visages capturés sur le Teensy), synchronisé avec le média.
2. ~~L'éditeur~~ : fait, voir « L'éditeur » plus bas.
3. Le son seul (sans vidéo) sur le Pi ; les écrans étant libres, la chorégraphie pourra aussi piloter les
   shaders.


## Aperçu fidèle : le vrai visage et la vraie tête en 3D (2026-12-03)
- **Visage** : `python3 choreo.py visage <morceau>|tout` (fait aussi par `compile`) fait jouer la chorégraphie au
  vrai firmware de la Teensy, compilé pour le PC (`moteur/simulateur/`, voir son LISEZMOI) : expressions, morphs,
  transitions, effets, palette, exactement comme sur la tête. Résultat : `morceaux/<m>/<m>.visage.bin`.
- :warning: Les maillages du casque et de la visière (`apercu/tete/pieces.json` et `visiere.json`) ne sont PAS dans ce
  dépôt, et les oreilles y sont une forme simple. Sans eux, la vue 3D montre seulement les LEDs. La vue à plat marche.
- **Tête en 3D** : `python3 moteur/geometrie_tete.py` place chaque LED d'après les fichiers 3D du proto
  (`10 - 3D/`) -> `apercu/tete/leds.json` ; les pièces du casque (`apercu/tete/pieces.json`) servent à situer
  les lumières.
  - panneaux WS35 : motif des 571 pixels centré sur le support `14 - V3/WS35 faces/B0xCat_RightFaceWS35.stl` ;
  - arche : 300 LEDs (bande très dense) dans le sillon entre `Upper arch LED P1` et `P2`, de la droite du porteur vers la gauche ;
  - fins : 9 rangées sous les 3 diffuseurs `Fin top part 1-3 Miggy Left` ; on voit les 3 zones s'éclairer, la
    lumière passe d'une zone à l'autre ;
  - oreilles : `19 - WIP & superseded/R_ear_v1.stl` (les oreilles de la V1) ; ruban droit sur la face intérieure du dessus, de la base à la
    pointe, le long de la crête : seul le dessus s'éclaire ;
  - visière teintée devant les panneaux : `VISOR CUT.stl` ;
  - écrans ronds : la vidéo du morceau.
- Dans l'aperçu : boutons 3D / à plat, points de vue, case « casque » (les pièces, la peinture bleue et la
  visière ; décochée par défaut : on regarde surtout la lumière) ; sous la vidéo, les deux panneaux à plat.
  La vue à plat (`apercu/plat.js`) montre côté droit, face et côté gauche, projetés depuis les mêmes positions 3D.
  Les LEDs des panneaux sont dessinées comme des WS2812B (carrés de 5 mm presque jointifs), affichées en lumière
  (gamma) ; la luminosité « tête » règle les panneaux. L'arche, au fond de son sillon, est toujours dessinée ;
  les oreilles éclairent vers le bas l'intérieur de l'oreille (poils : lumière diffuse), les fins par 3 zones.
- Timeline du détail : sous les notes de la beatmap, ce que la chorégraphie compilée fait vraiment (les 5 zones
  image par image, expressions, effets, palettes) : le compilateur ajoute des pulsations sur les temps, des
  respirations, des alternances... que la beatmap ne note pas.
- « avance » : le Pi envoie les bandes 100 ms et la tête 150 ms en avance (STRIP_LEAD / HEAD_LEAD de
  choreo_player.py) et le trajet en prend moins : le vrai proto s'allume un peu avant la note. L'aperçu
  l'imite (60 ms par défaut, réglable, gardé par le navigateur).

## L'éditeur (2026-12-03)

Dans l'aperçu (`python3 apercu/serveur.py`, http://localhost:8765), l'éditeur est la colonne de droite (bouton
**✎ éditer** pour la cacher). Son encart « Comment faire » rappelle les gestes.

**Naviguer** (timeline du bas, `apercu/timeline.js`) :

- molette : se promener dans le morceau ; Ctrl ou Maj + molette : zoom autour de la souris ;
- clic tenu sous la bande des sections : se balader, la tête de lecture suit la souris (près d'un bord, ça défile) ;
- vue d'ensemble (en haut) : le cadre blanc est ce que le détail montre, on le glisse ; cliquer ailleurs = y aller ;
- Espace : lecture / pause, où que soit le focus (sauf dans un champ de texte) ; ← → un temps, Maj + ← → une
  mesure, Page↑ / Page↓ section précédente / suivante, Début / Fin ; F : le détail suit de nouveau la lecture
  (il la lâche dès qu'on se promène, et la reprend à la lecture) ;
- clic droit : menu (nouvelle section ici, faire commencer la section ici, dupliquer, supprimer, accent ici,
  lire depuis ici, zoomer sur la section...).

**Les sections** (la bande du haut du détail : n°, nom, cartes ; la section en cours est plus claire) :

- survol : ce qui forme la section (cartes et leur description, ce qui est réglé dans la section, le résultat :
  ambiance, expressions, effet, couleurs, zones...) ;
- clic : la choisir pour l'éditer ; double-clic : zoomer dessus ; glisser une limite : la recaler (calée sur les
  temps, Alt pour ne pas caler) ;
- **N** : nouvelle section à la mesure la plus proche de la tête de lecture ; **A** : accent de la tête ;
- **✨ Partir de la beatmap osu!** (`moteur/depuis_osu.py`) : sections coupées aux kiai, pauses, marque-pages de
  l'éditeur d'osu! (Ctrl+B dans osu! : le moyen de préparer ses coupes), changements de tempo, première et dernière
  note, calées sur la mesure ; les parties de plus de 24 mesures sont coupées en phrases de 16. Chaque section reçoit
  une carte de départ (pause_respire, refrain_noir_blanc pour les kiai, montee juste avant un kiai, fondu à la fin,
  groove + gauche_droite sinon). Sur un morceau qui a déjà une mise en scène, « Refaire les sections depuis la
  beatmap » remplace les sections (Ctrl+Z pour revenir).

**Le panneau de la section** : nom, début, couper / dupliquer / supprimer, cartes (dans l'ordre, ‹ pour avancer,
× pour retirer ; « Toutes les cartes » les liste par catégorie), puis tous les réglages de `styles/styles.json`
par thème, chacun avec le contrôle de son type, et d'où vient la valeur (« réglé ici » surligné, × pour revenir aux
cartes ; « des cartes », « défaut », « pas réglé »). En bas, les accents (instant, durée, expression, effet).

**Essayer, garder, envoyer** :

- chaque modification est compilée aussitôt sans rien enregistrer (`/api/essai`, environ 0,5 s) ; le visage du
  vrai firmware suit environ 2 s après ;
- Ctrl+Z / Ctrl+Maj+Z : annuler / refaire ; ⟲ : oublier les modifications ;
- 💾 Enregistrer (Ctrl+S) : `direction.json` au format des fichiers écrits à la main, l'ancien dans
  `morceaux/<m>/historique/` ; une mise en scène qui ne compile pas n'est pas enregistrée ;
- 📡 Envoyer au Pi : `choreo.py envoie` (confirmation ; propose d'enregistrer d'abord) ; l'état du Pi est affiché.

**Fluidité** (à côté du temps, le nombre d'images par seconde de l'aperçu) :

- couleurs du clip gardées dans `<média>.couleurs.json` : une compilation prend 0,3 à 0,7 s ;
- visage rendu par tranches de 20 s en parallèle (horloge du firmware décalée à l'instant de la tranche, 1,6 s de
  démarrage jeté) : 2 s au lieu de 8 à 14 ; seuls les GLITCHX (aléatoires) diffèrent d'un rendu d'un seul tenant ;
- page : les 5 zones de la timeline sont une image faite une fois par chorégraphie, la vue d'ensemble aussi ; les
  canevas ne sont plus réalloués à chaque image ; diffuseurs 3D limités aux 6 LEDs les plus proches de chaque
  sommet ; vue à plat écrite pixel par pixel, LEDs éteintes dessinées une fois.

Les essais vivent dans `apercu/.essais/` (jetable). Le volume de l'aperçu se règle dans l'en-tête (« vol. », 20 %
au départ, retenu par le navigateur).

## L'éditeur v2 : les spectacles (2026-12-03)

    python3 apercu/serveur.py        puis ouvrir http://localhost:8765/v2/

À côté de l'éditeur v1 (qui reste là, lien « v1 »). Il écrit `<morceau>.mise.json` (ce qu'on édite) et
`<morceau>.spectacle.json` (les marques que joue le proto), garde les anciennes versions dans `historique/`, et
« Envoyer au proto » copie le spectacle sur le Pi (relu au prochain lancement de la vidéo). Au premier
chargement d'un morceau qui n'a qu'un spectacle (les trois convertis), toutes ses marques sont reprises telles
quelles dans une section « importé » : enregistrer sans rien changer redonne exactement le même spectacle.

- **Une marque** pose un effet sur une ou plusieurs zones et **tient** jusqu'à la marque d'effet suivante sur la
  même zone (le bloc qui la suit sur la frise). Les **réglages** (petits traits) changent une couleur, un
  paramètre ou l'intensité de l'effet en cours ; denses, ils dessinent l'évolution des couleurs.
- **Les sections** donnent les réglages par défaut des zones. *Bloc* : tout repart de zéro (ce qui n'est pas
  réglé s'éteint) ; *Hérite* : la section d'avant continue, seuls ses réglages changent. Chaque section a son
  fondu d'entrée.
- **Les presets** sont des groupes de marques, **liés** : « Modifier le preset » ouvre ses marques sur la frise,
  « Valider » met à jour toutes ses poses ; « Détacher » rend une pose indépendante. Les décalages sont en temps
  musicaux (une pose suit le tempo de l'endroit où elle est), et une pose peut être en miroir (gauche ⇋ droite).
- **Les transitions** : durée en temps (ou en ms), courbe, couleurs en OKLab (pas de gris au milieu d'un fondu),
  intensité perçue. On tire la fin du fondu d'une marque choisie directement sur la frise.
- L'aperçu (3D ou à plat) est rendu par **le même moteur que l'ESP32** (zones.js, concordance vérifiée).
- Molette : la tête de lecture ; Ctrl+molette : zoom ; double-clic sur une piste : poser l'effet choisi ; glisser
  un effet ou un preset sur la frise ; « ? » : tous les gestes et raccourcis. Annuler/refaire sans limite
  pratique (80 pas) ; un brouillon est gardé dans le navigateur tant que ce n'est pas enregistré.
- **La tête** a sa piste : double-clic pour une expression, clic pour la changer (expression, effet du visage,
  luminosité), glisser pour la déplacer. Une seconde après un changement, le visage de l'aperçu est recalculé par
  le vrai firmware de la tête sur le PC (quelques secondes, en arrière-plan).
- Les repères osu! (notes, kiai) sont affichés comme aide, au-dessus des pistes.
- **Proposition depuis la beatmap** (bouton quand rien n'est choisi) : une première mise en scène à retoucher,
  d'après les conventions ci-dessus. Sections coupées comme dans la v1 (kiai, pauses, marque-pages, tempo) ;
  fins = le battement (gauche / droite selon la note), claps plus forts avec les oreilles, whistles légers sur les
  oreilles, sliders tenus par l'arche, spinners en glitch qui monte, finish en climax (tout s'allume, l'arche
  passe au blanc et revient), new combo = les fins passent de A à B ; kiai en noir et blanc ; couleurs du clip.
  Elle remplace sections, marques et poses (les presets restent) ; Ctrl+Z revient. Code : `apercu/v2/osu.js`.

Essais : `apercu/v2/autotest.sh [port] [morceau]` (le modèle sous node, puis l'éditeur dans un Chromium sans tête :
gestes simulés, tout annulé, rien enregistré).

