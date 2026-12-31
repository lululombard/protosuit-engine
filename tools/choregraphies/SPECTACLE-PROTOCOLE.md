# Le mode spectacle : architecture (branche `v3`)

Statut : **architecture validée le 2026-12-03**, implémentation en cours. Ce document est la référence : le code de l'ESP32, celui du Pi, l'aperçu et
l'éditeur suivent ce qui est écrit ici.

## 0. Décisions (2026-12-03)

- Priorité au mode **écrit à l'avance** ; les briques du live (manette, micros, mode rave) sont prévues, pas faites.
- **5 zones** : tête, arche, écran, fin, oreille ; symétriques par défaut, symétrie cassable (fin, oreille, écran
  ont un côté gauche et un côté droit).
- **Pas de règle automatique globale** : rien ne se passe sans une marque posée.
- **Une marque = un effet sur une zone**, qui **tient** tant qu'une autre marque ne le remplace pas sur cette zone
  (le « tracking » des consoles lumière). Les autres zones ne sont pas touchées.
- **Sections** : réglages par défaut de chaque zone ; au début d'une section, **remise à plat** par défaut
  (« block »), **héritage** de la section précédente en option, avec redéfinition de certains réglages seulement.
- **Presets** = groupes de marques, décalages en **temps musicaux**, **liés** (on change le preset, tous ses
  collages changent ; « détacher » en fait une copie).
- **Repères** : la beatmap osu! (notes, claps, kiai, marque-pages) n'est qu'une aide visuelle et un aimant ;
  l'import osu! produit une **première proposition** de marques ordinaires.
- **Effets en nombre ouvert, structure commune** (catalogue `effets.json`). Au départ : seulement ce qu'il faut
  pour rejouer à l'identique les trois spectacles existants.
- **Spectacles stockés sur le Pi**, envoyés à l'ESP32 quand le morceau est joué.
- **Lien perdu** : l'ESP32 continue 1 s sur son horloge, puis **rend la main**.
- **Pas de pause** ; sortir de la vidéo ou du mode envoie `stop`.
- **Aucune perte de fonction** par rapport au mode normal.
- **Mode rave** (précisé le 2026-12-03 au soir, voir §9) : activé depuis la manette (combinaison configurable) **et**
  depuis le site du Pi (secours) ; la manette change alors de rôle. Ventilateur à fond par défaut ; capteur de
  température lu toutes les 10 s, alerte au-delà d'un seuil. **Micros : plus tard** (à commander, monter, essayer) ;
  **OLED : mis de côté** (repris le 2026-12-19, voir §9). Pour l'instant : les briques communes au spectacle écrit et au rave, et des places
  réservées pour le reste.
- **4 calques par zone** suffisent (confirmé).

## 1. Vue d'ensemble

```
 PC : éditeur v2 ──(compile)──> spectacle.json        (sections, presets, héritage : résolus)
                                     │
 Pi : régie ─────────────────────────┤  sources : spectacle écrit (calé sur mpv), manette, plus tard l'automatique
   │  ├─ zone tête   : ordres à la Teensy (via l'ESP32, comme aujourd'hui)
   │  ├─ zone écran  : renderer (l'animation et ses réglages, par MQTT)       (2026-12-04)
   │  └─ zones bandes : flux de marques datées + heure ───> ESP32
 ESP32 : horloge musicale ─> file de marques ─> moteur de zones ─> 5 bandes (tâche dédiée, 2e cœur)
```

Le partage du travail, et pourquoi :

- **La régie (Pi) décide quoi jouer et quand.** Elle lit les spectacles, gère les presets, la manette, plus tard
  l'automatique. C'est du Python : facile à changer, sans reflasher.
- **L'ESP32 exécute avec précision.** Il reçoit des marques datées un peu **en avance**, les applique à l'instant
  exact sur sa propre horloge, et dessine les fondus à 60-100 images/s. Il ne connaît ni les morceaux, ni les
  sections, ni les presets : il ne garde que les marques des prochaines secondes.
- **La tête reste pilotée par le Pi**, comme aujourd'hui : ses ordres sont discrets (expressions, effets) et le
  retour Teensy -> ESP32 est coupé physiquement (l'ESP32 ne pourrait pas relire l'état de la tête pour le rendre).
- **Le même moteur de zones tourne partout** : en C++ sur l'ESP32, en C++ sur le PC pour les tests, en JavaScript
  dans l'aperçu et l'éditeur. Un test automatique vérifie que le JavaScript et le C++ donnent les mêmes couleurs.

Ce qui change par rapport à la première version de ce document (envoi du spectacle entier dans la mémoire de
l'ESP32) : le **flux en avance** n'a pas de limite de taille, démarre sans temps de chargement, et sert tel quel
au live (un bouton de la manette = des marques envoyées pour « maintenant » ou « au prochain temps »).

## 2. Vocabulaire (aligné sur les consoles lumière et les séquenceurs)

| chez nous | ailleurs | sens |
|---|---|---|
| zone | groupe / fixture group | une partie du costume : tête, arche, écran, fin, oreille |
| sortie | univers / port | une bande physique : arche, oreille G, oreille D, fin G, fin D |
| calque | layer (Resolume), FX layer | plusieurs effets empilés sur une zone (4 calques) |
| marque | cue (avec tracking) | un instant + un effet sur une zone, qui tient jusqu'au suivant |
| transition | cue timing : fade, delay | délai, durée, courbe du passage d'un état à l'autre |
| effet | effect / FX | ce que dessine un calque (source) ou ce qu'il fait subir aux calques dessous (filtre) |
| niveau de zone | master / submaster | intensité finale d'une zone |
| section | block cue + palettes | partie du morceau, réglages par défaut des zones |
| preset | pattern lié (FL Studio), macro | groupe de marques réutilisable, lié |
| repères | timing tracks (xLights) | notes osu!, kiai, marque-pages : visibles, aimantés, sans effet |
| horloge musicale | timecode + BPM | position dans le morceau, tempo, début de mesure |
| régie | show control | ce qui choisit les marques à envoyer |

## 3. Le moteur de zones (sémantique exacte, partagée ESP32 / PC / navigateur)

### 3.1 Sorties, calques, niveau

5 sorties, dans cet ordre partout (le même que le paquet scène actuel) : **0 arche** (300 LEDs), **1 oreille G**
(40), **2 oreille D** (40), **3 fin G** (60), **4 fin D** (60).

Chaque sortie a :

- un **niveau** (0..1, 1 par défaut) : l'intensité finale de la sortie ;
- **4 calques**, dessinés du 0 au 3. Un calque a :
  - un **effet** (numéro du catalogue ; 0 = aucun, le calque est transparent) et ses **paramètres** ;
  - deux **couleurs** A et B ;
  - une **intensité** (0..1) ;
  - un **mélange** : `remplace` (l'intensité est l'opacité : à 0,5, moitié ce calque, moitié ce qu'il y a
    dessous), `ajoute` (s'additionne), `max`, `multiplie`.

Rendu d'une image, pour chaque sortie : tampon noir ; pour chaque calque actif, l'effet **source** dessine dans un
tampon à part, puis il est mélangé ; un effet **filtre** (le glitch) transforme directement le résultat des calques
du dessous ; enfin le tout est multiplié par le niveau. Les couleurs sont des flottants 0..1 jusqu'à la sortie.

### 3.2 Les marques

Une marque vise une ou plusieurs sorties (masque de 5 bits) et un calque (ou le niveau), et **ne change que les
champs qu'elle donne** :

| champ | effet si présent |
|---|---|
| effet + paramètres | change d'effet : **fondu enchaîné** de l'ancien vers le nouveau (les deux sont dessinés pendant la transition) ; même effet : les paramètres glissent |
| couleur A, couleur B | les couleurs glissent vers la nouvelle valeur |
| intensité | glisse |
| paramètres seuls | glissent (même effet) |
| mélange | change net |
| niveau (calque « niveau ») | glisse |

Ce que la marque ne donne pas **reste comme avant** : c'est le tracking. Une marque sur les fins ne touche pas les
oreilles. Une marque dont l'instant est déjà passé (saut dans le morceau, reprise) est appliquée comme si elle avait
eu lieu à son heure : sa transition est calculée depuis son instant, pas depuis sa réception.

### 3.3 Transitions (le soin des fondus)

Chaque marque porte sa transition : **délai** (ms), **durée** (ms), **courbe**, **espace des couleurs**.

- Courbes : `lineaire`, `douce` (lente au début et à la fin), `accelere`, `ralentit`, `nette` (saut à la fin du
  délai), `expo` (descente exponentielle, celle d'un flash : rapide puis longue).
- **Intensité perçue** : par défaut, l'intensité et le niveau glissent dans l'espace perçu (la lumière perçue suit
  à peu près la racine de la puissance) : un fondu au noir descend régulièrement **à l'œil**, au lieu de rester
  clair puis de tomber d'un coup à la fin, le défaut classique des LEDs. Option `lineaire` pour rejouer à
  l'identique les anciens spectacles.
- **Couleurs en OKLab** par défaut : un fondu rouge -> bleu passe par un violet de même luminosité, pas par un gris
  sombre (le défaut d'un mélange RVB). Option RVB pour la non-régression.
- **Changement d'effet** : les deux effets sont dessinés et mélangés LED par LED selon la courbe.
- **Tramage temporel** (ESP32 seulement, à la sortie) : les valeurs 0..1 sont converties en 8 bits avec une erreur
  reportée d'une image à l'autre, LED par LED. Les fondus lents à faible lumière ne font plus d'escaliers visibles.
- **Rendu déterministe** : tout le hasard des effets vient d'un hachage de (temps, LED, sortie). Le PC et l'ESP32
  dessinent la même chose au même instant ; revenir en arrière dans l'aperçu redonne la même image.

### 3.4 Le temps des effets

Les effets lisent le **temps du morceau** (pas l'horloge interne de la carte) et l'**horloge musicale** (phase dans
le temps, dans la mesure) pour ceux qui sont calés sur le tempo.

## 4. Le catalogue des effets (`effets.json`)

Un seul fichier, à la racine des outils, qui fait foi :

```json
{ "version": 1,
  "effets": [
    { "n": 1, "nom": "code", "genre": "source", "texte": "...",
      "params": [ { "n": 0, "nom": "melange", "type": "u8", "min": 0, "max": 255, "defaut": 0, "texte": "..." } ] } ] }
```

- **éditeur** : les formulaires viennent du catalogue (un curseur par paramètre) ;
- **compilateur** : vérifie les valeurs ;
- **ESP32 / PC** : `effets_catalogue.h` est généré depuis `effets.json` (numéros, valeurs par défaut) ; chaque effet
  est une fonction rangée dans une table par numéro ;
- **navigateur** : `effets_catalogue.js`, généré de même.

Règles : un numéro (d'effet ou de paramètre) ne change jamais de sens ; un paramètre absent prend sa valeur par
défaut ; un paramètre inconnu est ignoré ; un effet inconnu est dessiné comme `code` en couleur A (un spectacle
récent reste jouable sur un firmware ancien). L'ESP32 annonce la version de son catalogue dans son statut.

Catalogue de départ (ce qu'utilisent EVERLASTING, FOREVER, HEADLESS LOUNGE) :

| n | effet | genre | ce qu'il fait |
|---|---|---|---|
| 1 | code | source | couleur unie (A, ou un mélange A -> B) avec le léger frémissement « code » |
| 2 | alternance | source | blocs A / B qui changent au hasard, avec des trous noirs |
| 3 | glitch | filtre | tranches noires, de la couleur A, blanches ou décalées, selon la force |

## 5. L'horloge musicale

- **Position** : le temps du morceau en ms. Le Pi lit la position de mpv et l'envoie (`heure`) 10 fois par
  seconde. L'ESP32 tient sa propre horloge, se recale en douceur (au plus 2 % plus vite ou plus lent) si l'écart est
  sous 150 ms, saute au-delà. Il se fie surtout aux messages arrivés le plus tôt (un retard de transport ne fait que
  reculer l'heure reçue).
- **Tempo** : durée d'un temps, origine (l'instant d'un temps fort), temps par mesure. Envoyés avec l'heure (le Pi
  connaît la carte des tempos du spectacle) ; en live, viendront du tap tempo ou de la détection de rythme.
- **Écrans** (2026-12-06) : `protogen/fins/renderer/set/music_clock` `{"beat", "bpm", "meter", "at"}` (le numéro du
  temps à l'heure murale `at`, les temps 1 sur les multiples de `meter`) puis `{"off": true}`. La régie
  (`choreo_player.HorlogeMusicale`) l'envoie au départ, au saut, à chaque changement de tempo et toutes les 2 s,
  pour un spectacle qui a des écrans et une carte des tempos. Les temps se numérotent comme la grille de l'éditeur :
  chaque point de timing commence une mesure (les temps d'avant arrondis à la mesure au-dessus). Le renderer
  donne alors à toute animation qui a un réglage `bpm` le tempo du morceau et `bpmPhase` = temps × 60 ; un recalage
  de moins d'un quart de temps glisse sur 0,5 s, au-delà il saute ; sans nouvelles depuis 6 s, l'animation repart
  librement d'où elle en est. L'éditeur fait de même (`Ecrans.horloge`).
- **Lien perdu** : sans `heure` pendant 1 s (`LIEN_PERDU_MS`), l'ESP32 rend la main (fondu vers le mode d'avant,
  statut `rendu`). Si l'heure revient pour la même session, il reprend.

## 6. Le transport (Pi -> ESP32)

Le lien actuel est gardé : USB série 921 600 bauds, lignes `>sujet\tcontenu*CRC\n`, relayées par `espbridge` depuis
MQTT. **Sujets nouveaux seulement** (l'ancien firmware les ignore). Lignes de 512 caractères au plus (limite de
l'ESP32). Les sujets du spectacle passent par une **voie dédiée** d'`espbridge` : dans l'ordre, sans perte de
paquet par écrasement, sans les 50 ms de pause des commandes (celle-ci est pour la Teensy).

Pi -> ESP32, `protogen/visor/esp/spectacle/...` :

| sujet | contenu | rôle |
|---|---|---|
| `debut` | `<session>` | nouvelle session (numéro au hasard) : file vidée, état des zones à zéro |
| `heure` | `<session>,<pos ms>,<temps µs>,<origine ms>,<temps par mesure>` | 10 fois par seconde |
| `marques` | `<session>,<n° de paquet>,<base64>` | un paquet de marques (format 6.1) |
| `saut` | `<session>,<pos ms>,<n° du prochain paquet>` | saut dans le morceau : file et zones vidées, paquets d'avant abandonnés, le Pi renvoie l'état à ce point |
| `stop` | `<session>` ou vide | fin, sortie de la vidéo ou du mode : retour au mode d'avant, en fondu |

ESP32 -> Pi, `protogen/visor/esp/status/spectacle`, 4 fois par seconde pendant une session, sinon à chaque
changement : `{"etat": "attente|joue|rendu|arret", "session", "pos", "ecart", "recu", "libre", "ips", "us",
"tas", "catalogue"}` — `recu` = dernier paquet reçu sans trou, `libre` = places dans la file, `ips` = images par
seconde, `us` = temps de calcul d'une image, `tas` = mémoire libre.

Fiabilité : un paquet qui n'arrive pas dans l'ordre est ignoré ; le Pi voit `recu` en retard et renvoie à partir
de là. Le Pi envoie les marques jusqu'à 1,5 s en avance, sans dépasser `libre`.

Démarrage d'un morceau : `stop` (au cas où), `debut`, premières marques (état à 0 ms et les 1,5 premières
secondes), puis `heure` dès que mpv joue. Saut : `saut`, puis les marques qui font l'état à ce point (la dernière
marque de chaque champ de chaque calque avant ce point, avec son instant d'origine), puis la suite.

### 6.1 Une marque en binaire (petit-boutiste)

```
t          u32   instant (ms, temps du morceau)
sorties    u8    bits 0..4 : arche, oreille G, oreille D, fin G, fin D
calque     u8    0..3, ou 7 = niveau de la sortie
champs     u8    1 effet, 2 couleur A, 4 couleur B, 8 intensité, 16 paramètres, 32 mélange
courbe     u8    bits 0..3 : 0 linéaire, 1 douce, 2 accélère, 3 ralentit, 4 nette, 5 expo
                 bit 4 : couleurs en OKLab ; bit 5 : intensité dans l'espace perçu
delai      u16   ms
duree      u16   ms (jusqu'à 65 s)
puis, dans l'ordre, les champs présents :
  effet      u8
  couleur A  3 x u8
  couleur B  3 x u8
  intensité  u8      (pour le calque « niveau » : le niveau)
  paramètres u8 nombre, puis nombre x (numéro u8, valeur u16)
  mélange    u8
```

De 12 à ~40 octets ; un paquet en contient une dizaine (base64 sous 400 caractères).

## 7. La régie (Pi)

Le lecteur de chorégraphies (`engine/choreo/choreo_player.py`, même service qu'avant) devient la régie :

- **Sources** de marques : le spectacle écrit (calé sur mpv) ; plus tard la manette (un bouton = un preset lancé
  maintenant ou au prochain temps, des gâchettes = niveau, tap tempo) et l'automatique (les micros choisissent des
  presets). Une priorité permettra de jouer du live par-dessus un spectacle écrit (le « busking » des consoles).
- **Tête** : les ordres (expression, effet, luminosité, palette) partent au bon instant par MQTT, comme
  aujourd'hui, avec la remise en état à la fin.
- **Écrans** (2026-12-04) : la piste `ecrans` du spectacle, `[[t, {"shader": nom, "tr"?, "trd"?}] | [t, {"u", "type",
  "v", "du"?, "cb"?}]]` triée. `tr` impose la transition (nom d'un shader de assets/shaders/transition), `trd` sa
  durée en ms (0 = coupe nette) ; sans eux, le graphe des transitions du renderer choisit, comme hors spectacle.
  La régie les passe au renderer (`transition_shader`, `transition_duration` en secondes, pour ce seul changement).
  Piste (à t égal, le changement d'animation d'abord). La régie envoie l'animation au renderer
  (`protogen/fins/renderer/set/shader/file`, qui fait sa transition) puis les réglages
  (`set/shader/uniform`) ; un réglage avec `du` est une rampe depuis la valeur d'avant (courbes du §3),
  envoyée à 20 Hz au plus. Un changement d'animation oublie les réglages (le renderer remet ceux de
  config.yaml) ; une rampe sur un réglage pas encore posé part de sa valeur de config.yaml, que la régie relit au
  début du spectacle (comme l'éditeur ; avant le 2026-12-06 elle sautait à la valeur d'arrivée). Au saut, l'état à t est rejoué d'un coup ; à la fin, l'animation d'avant revient, avec les
  réglages du preset actif si c'est la sienne. L'éditeur dessine les mêmes shaders en WebGL2 (`apercu/v2/
  ecrans.js`), le temps du shader repartant de zéro à chaque changement, comme sur le Pi ; les animations au
  `bpm` suivent l'horloge musicale (§5).
- **Son seul** (2026-12-04) : un son de `assets/audio/X.mp3` qui a un `X.spectacle.json` à côté est joué par mpv
  (le lanceur audio, socket `/tmp/mpv-audio.sock`) au lieu de ffplay, et la régie le suit comme une vidéo. Une
  vidéo qui joue garde la priorité.
- **Compatibilité** : si l'ESP32 n'annonce pas le mode spectacle (ancien firmware), la régie joue le
  `.choreo.json` en mode scène, exactement comme avant. Un spectacle et un ancien `.choreo.json` peuvent
  coexister ; le spectacle est préféré quand l'ESP32 le sait.
- Format des fichiers : `assets/video/<nom>.spectacle.json` ou `assets/audio/<nom>.spectacle.json` (`version`,
  `duree_ms`, `tempo`, `marques` (bandes), `tete`, `ecrans`), écrit par le compilateur du PC.

## 8. L'ESP32 : cohabitation avec l'existant

Ordre de priorité des modes des bandes : **spectacle** (nouveau) > scène > boop > palette > musique > normal.
Entrée et sortie du spectacle avec le fondu existant (`beginTransition`). Quand il s'arrête, ce qui était en dessous
reprend tel quel. Rien d'autre ne change : ventilateur, capteurs, OLED, menu de la Teensy, boop, notifications,
mode scène (les anciennes chorégraphies et le secours).

**Les LEDs passent dans leur propre tâche, sur le cœur 0**, à cadence fixe. La boucle principale (série, écran,
capteurs) reste sur le cœur 1 et ne peut plus ralentir l'animation. Les réglages des bandes passent par un verrou
(court) ; les marques passent par la file du moteur.

Mémoire : file de 256 marques (~10 Ko), 3 tampons de dessin (~11 Ko), états des calques (~2 Ko).

## 9. Mode rave

Le spectacle écrit et le rave utilisent **les mêmes briques** ; seule la source des marques et de l'heure change.

| brique | spectacle écrit (fait) | rave |
|---|---|---|
| horloge musicale de l'ESP32 (§5) | position de mpv, tempo du spectacle | **horloge libre** de la régie : pas de vidéo, le temps avance tout seul ; tempo donné par le tap tempo de la manette, plus tard corrigé par les micros |
| flux de marques datées (§6) | lues dans le spectacle, envoyées 1,5 s en avance | lancées par la manette ou l'automatique, pour « maintenant » ou « au prochain temps / à la prochaine mesure » |
| presets (groupes de marques en temps musicaux) | posés dans l'éditeur | joués en direct : un bouton = un preset, **en boucle** sur N mesures tant qu'il est actif |
| moteur de zones, calques, fondus | le même | le même |
| tête (ordres MQTT) | piste de la tête | presets de tête (expression, effet, palette) |
| écrans | plus tard | plus tard (shaders réactifs au son) |

**Activation.** Deux chemins, le même ordre MQTT : `protogen/mode/rave/set` `on|off`, état retenu sur
`protogen/mode/rave` :
- la **manette** : une combinaison ou une touche, **configurable** (config.yaml), bascule le mode ;
- le **site du Pi** : un interrupteur, au cas où la manette ne répond pas.
Entrer en rave arrête un spectacle en cours (`stop`) ; sortir rend la main aux bandes en fondu (comme la fin d'un
spectacle) et remet ventilateur et réglages d'avant.

**La manette a des modes** : contrôle du protogène, joueur 1, joueur 2 (à peu près pareils), et **rave**. En rave,
ses boutons font : lancer / arrêter des presets (en boucle, calés sur le temps), **tap tempo** et recalage du temps
fort, niveau général (gâchettes), réactions automatiques ou semi-automatiques à activer. Le détail des touches
viendra avec la manette.

**Micros (plus tard, quand ils seront montés et essayés).** La régie publiera des **caractéristiques du son** :
bandes de Fourier, amplitude, BPM détecté (pour corriger le tap tempo), et une « humeur » (le morceau qui retombe,
qui monte). Elles serviront aux bandes (l'automatique choisit des presets, module les niveaux) et aux shaders.
Réservé dès maintenant : le sujet `protogen/audio/caracteristiques` (JSON), sans producteur pour l'instant.

**Exigences (2026-12-19)** :
- Le porteur contrôle l'appareil et ne voit de l'extérieur que **l'écran OLED de 128 pixels** (le casque, il ne
  le voit pas). L'OLED revient donc dans le mode rave : le viseur à loupe a réglé sa lisibilité.
- En entrant en rave, deux choses changent jusqu'à la sortie : **l'affichage de l'OLED** (seulement ce qui sert
  en rave) et **le mode d'entrée** (les commandes).
- **La sortie du mode rave ne doit pas pouvoir arriver par accident.**
- Sur l'OLED : le **tempo** actuel ; la **mesure** (où on en est, quand elle est atteinte) ; les **températures**
  importantes, seulement quand elles deviennent préoccupantes ; le **ralentissement du Pi**, seulement quand il
  devient important ; et **ce qui joue**.
- **Le début de chaque mesure doit être très voyant sur l'OLED** (par exemple un flash de la première ligne) : le
  porteur se repère sensoriellement pour sentir s'il est synchronisé ou non.
- **Reprendre les acquis du mode spectacle** (horloge, marques, presets, écrans, tête), ou les revoir s'ils ne
  conviennent pas, plutôt que construire à côté.
- Les commandes : on ne bascule plus entre les émotions comme d'habitude ; on bascule entre des animations
  (tête, bandes, écrans) liées à la musique, **à la manière d'un logiciel de VJ**. Le porteur joue lui-même.

**Le jeu en rave (2026-12-19)** :
- **Scènes préparées** : un clip = une scène complète (bandes, tête, écrans), préparée dans l'éditeur. Certains
  effets ne jouent **que tant qu'on appuie** (le stroboscope en premier).
- **Pas de phrases** (8/16/32 mesures) : on travaille sur une captation du flux, pas sur le flux ; elles seraient
  plus souvent fausses que justes.
- **Les essais se font directement sur le proto**, la manette connectée au protogène.
- **Deux modes de commande**, basculés par **Options**. Ils ne changent **que les commandes**, pas ce qui joue sur
  le casque : entrer en mode tempo ne remet pas le tempo à zéro (Options, Share, Options = seul le suivi de la
  lumière ambiante a changé).
  - **Mode tempo** (on y entre en arrivant en rave, on peut y revenir). Une main reste libre pour réagir à la
    musique pendant qu'on règle :
    - **Croix** : tap tempo ; chaque appui **joue aussi un effet** (pendant une montée qui accélère, on marque le
      rythme à la main jusqu'à l'explosion, puis on fixe le tempo).
    - **Haut / bas** : + / − 1 BPM sur le tempo calculé (**toujours des entiers**).
    - **Gauche / droite** : décaler le temps de + / − **20 ms** (rattraper un décalage, des délais ; 100 ms était
      trop gros : un tiers de temps à 174 BPM).
    - **Carré, triangle, rond** : trois réactions en direct (effets joués à la main), sans toucher au tempo.
    - **L1 / R1** (cadence) et **L2** (stroboscope) : comme en mode jeu.
    - **Share** : active / désactive le suivi de la lumière ambiante (les couleurs des animations suivent le
      capteur de couleur).
    - En attendant que le tempo soit fixé, quelques animations montrent qu'il y a de la musique.
  - **Mode jeu** (tempo fixé) :
    - **L1 / R1** : la cadence de réaction des effets : toutes les mesures, tous les 2 temps, tous les temps, tous
      les demi-temps.
    - **L2** (gâchette) : stroboscope, tant qu'on appuie.
    - **R2** (gâchette) : maintenue, lance la scène sélectionnée **au prochain temps** (pas à l'appui). Ce temps-là
      compte **0**, puis 1, 2 : tenue jusqu'au temps 2, la scène est validée et reste ; relâchée avant, elle
      s'enlève (faux drop).
    - **Flèches et boutons d'action** : choisir les scènes (8 boutons).
    - **Share** : bascule sur un **second jeu de 8 scènes / effets** sur les mêmes boutons.
    - **Joysticks** (direction, L3 / R3) : peut-être des effets par-dessus, ou modifier la scène tant qu'ils sont
      tenus (à définir).
  - Les effets cadencés par l'appui sont sur les gâchettes. Plus tard peut-être : la force du stroboscope selon
    l'enfoncement de L2 (la manette donne la course des gâchettes, 0 à 255).
- **PS maintenu 3 s** : sortie du mode rave. **Clic du pavé tactile** (pas le tactile : on porte des gants) et
  **Share** : libres, peut-être un autre mode.

**Construction proposée (2026-12-19, à valider)** : le rave **est une session spectacle** dont la position
vient d'une horloge libre de la régie au lieu de mpv.
- **Bandes** : la régie ouvre une session avec l'ESP32 (`debut`, `heure`, `marques`, `saut`, `stop`, §6), sans rien
  changer au firmware. `heure` porte le tempo tapé (durée d'un temps, origine = un temps 1) : l'ESP32 cale déjà
  dessus les durées musicales (modulations, cadences en 96es de temps). Les marques partent 0,3 s en avance au lieu
  de 1,5 s, pour qu'une annulation (faux drop) s'applique vite ; l'annulation passe par `saut` (file vidée).
- **Écrans** : l'horloge musicale (§5) reçoit le tempo tapé : les shaders au rythme suivent.
- **Tête** : les mêmes ordres que la piste de la tête d'un spectacle.
- **Une scène** = ce que l'éditeur sait déjà faire : des **réglages de fond** (comme les `defauts` d'une section
  « bloc »), un **coup** (un preset en temps) que la régie rejoue **à la cadence choisie** par L1 / R1 (mesure, 2
  temps, temps, demi-temps), éventuellement une **boucle** de N mesures (un preset posé en boucle), l'état de la
  **tête** (visage, effet, palette) et l'**écran** (animation, réglages). Les réactions en direct et le
  stroboscope sont des presets joués « maintenant ».
- **Nouveaux messages MQTT** (à approuver) : `protogen/mode/rave/set` `on|off` et l'état retenu
  `protogen/mode/rave` (déjà prévus le 2026-12-03) ; `protogen/rave/input` (les touches, du service manette vers la
  régie) ; `protogen/visor/esp/set/rave` (les informations de l'OLED, étape suivante).

**Matériel en rave** : ventilateur à fond par défaut ; capteur de température lu toutes les 10 s, alerte au-delà
d'un seuil. OLED : voir les exigences ci-dessus (128×64, SSD1306, sur l'ESP32).

**Construit (2026-12-19, démo étapes 1 à 4 ; messages approuvés par « Vas-y »)** :
- **Régie** : `engine/choreo/rave.py` (horloge libre + tap, session ESP32, scènes, essai R2, cadence, strobe,
  réactions, lumière ambiante, texte OLED), lancé par `choreo_player.py` sur `protogen/mode/rave/set on|off` ; état
  retenu `protogen/mode/rave`. Entrée : tête sauvegardée, ventilateur à 100 ; sortie : écrans, tête et
  ventilateur (auto) remis comme avant. La banque (2026-12-19) : `assets/rave/banque.json` (le commun : boutons,
  réactions, strobe, tempo) et une scène par fichier dans `assets/rave/scenes/<id>.mise.json`, au format des mises en
  scène, lus par `engine/choreo/rave_scenes.py` ; édités dans l'éditeur (`RAVE-EDITEUR.md`).
- **Manette** (`controllerbridge`) : en rave, toute manette envoie `protogen/rave/input {"b": CROIX|ROND|CARRE|
  TRIANGLE|L1|R1|L2|R2|HAUT|BAS|GAUCHE|DROITE|OPTIONS|SHARE|PS|L3|R3, "v": 1|0}` et rien d'autre (presets,
  actions, affectations coupés) ; les touches déjà tenues à l'entrée ne comptent pas. PS tenu 3 s publie
  `protogen/mode/rave/set off`. Entrée : l'action système « Rave Mode On » (`rave_on`, combo par défaut
  **PS + Triangle**, réglable sur la page Bluetooth du site) ; sur la page principale, panneau « Rave Mode ».
  Correctif lié : une combo d'action (elles tiennent toutes PS) ne déclenche plus en même temps le preset de la
  touche seule, et aucun preset ne part tant que PS est tenu.
- **OLED** : `protogen/visor/esp/set/rave` = `mode|bpm|cadence|joue|selection|jeu|A|S|sortie|alerte` (une fois
  par seconde et à chaque changement ; « off » rend l'écran normal, qui revient aussi seul après 3 s sans
  message), relayé par espbridge (dernier seulement). L'ESP32 dessine : tempo en gros, mode, cadence (la ligne
  entière, la bande jaune des 16 pixels du haut de cet écran bicolore, s'inverse pendant le premier demi-temps de chaque mesure), une case par temps tirée de **sa propre
  horloge spectacle** (pas de latence réseau), ce qui joue (« n/2 » pendant l'essai R2), la sélection, le jeu,
  S (strobe) / A (lumière ambiante), le compte à rebours de sortie ou une alerte qui clignote. Alertes : Pi ≥ 75 °C,
  sous-tension, Pi sous 1200 MHz (le plafond à 1500 MHz par la limite douce de 60 °C est voulu), tête ≥ 40 °C,
  écrans sous 15 images/s.
- **Banque v2 (2026-12-19, après les retours)** : une scène a sa palette et un mouvement de couleur (échange,
  complémentaire, roue, sur son niveau), des **coups par niveau** du rythme (4 mesure, 2 demi-mesure, 1 temps, 0,5
  demi-temps) : chaque point de la grille, jusqu'à la cadence de L1 / R1, joue le coup du niveau le plus fort que
  la scène définit sous le sien (ou tous, empilés) ; le temps 1 reste le plus fort, les demi-temps ajoutent. La
  tête porte une émotion : visage de fond, variante avec micro (visages AUDIO, quand `micros` sera vrai), accent
  (un visage sur le 1 toutes les N mesures, un temps), effets par niveau, jamais plus d'un par temps. **L3 = key
  time** (appui : on / off ; s'éteint à la validation d'une nouvelle scène) : l'ambiance des bandes devient la
  brique arc-en-ciel (n° 5, ESP32 + éditeur), les couleurs tournent d'un sixième de roue à chaque temps, la tête
  passe en RAINBOW (et au visage « key » de la scène s'il y en a un) ; repère K sur l'OLED. Lumière ambiante :
  la première couleur prend la teinte de la pièce, la seconde garde son écart.
- **Un jeu par cadence, un key time par scène (2026-12-19)** : une scène peut donner ses coups pour chaque
  cadence (`jeux` : à chaque cadence son geste, régulier dans la mesure, le 1 en flash complet sur le calque 2) ;
  et son propre key time (`key` : fond qui remplace les calques qu'il nomme, palette, mouvement de couleur, jeux,
  tête, couleur de la tête, écran) par-dessus celui de la banque (l'arc-en-ciel décrit ci-dessus). L'arc-en-ciel
  n'est plus qu'un choix parmi d'autres.
- **Repos (2026-12-19)** : L1 descend sous la mesure jusqu'à « repos » (OLED « repos ») : plus aucun coup ni effet de
  tête, la scène flotte sur son ambiance de repos (`repos.fond`, en fondu d'une seconde à l'entrée et à la sortie ;
  un jeu `"0"` peut y ajouter des gestes lents). Les scènes partent du noir : des zones éteintes au repos, allumées
  seulement sur les temps forts.
- **Éditeur (2026-12-19)** : les scènes se conçoivent dans l'éditeur v2, mode rave (`RAVE-EDITEUR.md`) :
  http://localhost:8765/v2/?rave=<id> (ou « rave · … » dans la liste des morceaux) ; on enregistre et on envoie la
  scène au proto depuis l'éditeur.
- **Boucles (2026-12-19, refonte)** : la grille de règles par niveau (ci-dessus : coups par niveau, effets de tête
  par niveau, `jeux`) est remplacée par **une boucle par cadence** (1, 2 ou 4 mesures : poses de presets, marques,
  effets de tête, changements de couleurs, instants en temps), éditée sur la frise comme un morceau. Une boucle tourne
  sur les mesures de l'horloge ; changer de cadence ou de key time bascule au prochain temps, en phase. Format :
  `RAVE-EDITEUR.md`, `engine/choreo/rave_scenes.py`.

## 10. Non-régression

Les trois spectacles existants sont convertis depuis leur `.choreo.json` actuel (images à 25 /s) en marques : les
valeurs de chaque image (couleurs A / B, mélange A -> B, scintillement, glitch, niveaux des 5 zones) sont découpées
en segments linéaires (tolérance de 2/255) et chaque segment devient une marque avec un fondu linéaire de sa durée.
Le résultat est comparé image par image et LED par LED au rendu de l'ancien mode scène (même code, porté sur le
PC). Ces spectacles convertis sont jouables tout de suite ; ils sont denses (des centaines de marques par minute)
mais ce sont des marques ordinaires, éditables.

## 11. Étapes

1. ✅ Catalogue, moteur de zones en C++ (ESP32 + PC) et en JavaScript, test de concordance.
2. ✅ Conversion des trois spectacles, comparaison avec l'ancien rendu.
3. ✅ Aperçu : les bandes dessinées par le moteur JavaScript (dans l'éditeur v2).
4. ✅ Firmware de l'ESP32 : mode spectacle, tâche LED, statut. Sauvegarde de l'ancien, flashé et essayé sur le proto.
5. ✅ Régie du Pi + voie dédiée d'`espbridge`, avec repli sur l'ancien mode.
6. ✅ Éditeur v2 (zones, marques, sections, presets, aimant) : `apercu/v2/`, voir LISEZMOI. Proposition de
   marques depuis la beatmap : `apercu/v2/osu.js`. La piste de la tête s'édite aussi, et
   le visage de l'aperçu est recalculé depuis elle (rendu_visage, en arrière-plan).
7. Mode rave, en commençant par les briques communes : horloge libre et tempo de la régie, presets joués en
   direct et en boucle, activation (MQTT, site du Pi, place pour la manette). Micros, écrans, manette ensuite.

## 12. Questions ouvertes

1. Les marques nommées (« forever », « drop ») : remplacées par les presets liés + repères ; à confirmer à l'usage.
2. ~~Calques : 4 par zone suffisent-ils ?~~ Oui (2026-12-03).
