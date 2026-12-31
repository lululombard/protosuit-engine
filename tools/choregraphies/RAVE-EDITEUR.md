# Le mode rave de l'éditeur (2026-12-19)

But : concevoir, régler et tester les scènes rave dans l'éditeur des spectacles (v2), avec ses outils (sections,
presets, inspecteurs, aperçu 2D / 3D), puis les envoyer au proto. Pas d'outil à côté : la base des spectacles évolue
là où il le faut.

Seule différence avec un spectacle : un spectacle joue sa timeline une fois, calée sur un morceau ; une scène rave
joue **une boucle par cadence** (repos, mesure, 2 temps, temps, ½ temps), **en direct, à n'importe quel tempo**.

## Structure

- `assets/rave/scenes/<id>.mise.json` : **une scène = un fichier source**, au format des mises en scène (version 3,
  `"genre": "rave"`), écrit par l'éditeur. **Il ne va jamais sur le Pi** (voir « Source et compilé »).
- `assets/rave/banque.json` : la source de ce qui est commun (tempo de départ, boutons de la manette, strobe,
  palette par défaut, réactions, scène d'attente, micros, et le key time d'une nouvelle scène).
- `assets/rave/scenes/<id>.rave.json`, `assets/rave/banque.rave.json` : leurs versions **compilées**, les seules que
  le Pi reçoit et charge.

## Source et compilé (2026-12-20)

Ce que l'on conçoit dans l'éditeur n'est pas ce que le proto joue : la source porte des informations d'éditeur
(presets et leurs noms, couleurs d'affichage, sections, descriptions) qui n'ont rien à faire sur le Pi. Comme un
programme, la scène est **compilée** sur le PC (`moteur/rave_compile.py`) en un fichier minimal : par boucle, sa
longueur et ses événements (temps, marques prêtes à encoder, effets de tête), ses couleurs ; les réglages des
ambiances ; la tête et l'écran ; le nom court (OLED). Plus de presets, de noms, de sections.

- **Le garde-fou** : `verifie_scene` / `verifie_banque` dans `engine/choreo/rave_scenes.py`, un schéma strict
  (champs permis, format et version, types). Le PC le passe en enregistrant (une scène qui ne se compile pas n'est
  pas enregistrée) et avant d'envoyer ; le Pi le repasse au chargement : une scène refusée est écartée et dite dans
  le journal de protosuit-choreo. Un `.mise.json` présent sur le Pi est ignoré.
- **Enregistrer** écrit la source et sa compilée ; **Envoyer au proto** recompile depuis la source enregistrée,
  vérifie, et envoie la scène compilée et la banque compilée (l'ancienne scène du Pi va dans son historique) ;
  l'état « à jour / différent / absent » compare les compilées. L'envoi dit aussi les calques vides.
- À la main : `python3 moteur/rave_compile.py` (toutes, et la banque) ou `… <id>` ; il dit « REFUSÉ » et sort en
  erreur si une scène ne passe pas.
- Ce qui ne sert qu'à l'éditeur vit avec le compilateur, pas dans le moteur du Pi : l'aperçu de boucle (`boucle`),
  les conseils (`avertissements`) et les calques vides (`calques_vides`).

### Une scène

```
{"version": 3, "genre": "rave", "id", "nom", "court" (OLED),
 "sections": [                                                   // les ambiances : des sections
    {"id": "normal", "mode": "bloc", "fondu": {du, cb}, "defauts": [...]},
    {"id": "repos",  "mode": "remplace", "defauts": [...]},      // par-dessus normal, à la cadence repos
    {"id": "key",    "mode": "remplace", "defauts": [...]}],     // par-dessus, en key time
 "presets": [{id, nom, couleur, marques: [{dt (temps), ...}]}],  // des groupes de marques, posés dans les boucles
 "rave": {"normal": {palette, couleur (mouvement), tete: {face, face_micro, palette}, ecran,
                     boucles: {cadence: boucle}},
          "key": {palette?, couleur?, tete: {face, couleur}, ecran?, boucles?: {cadence: boucle}}}}
boucle = {"mesures": 1 | 2 | 4, "poses": [{b, preset}], "marques": [{b, ...}], "tete": [{b, p, v}],
          "palettes": [{b, c1, c2}]}                              // b : en temps depuis le début de la boucle
```

- Une cadence sans boucle ne joue rien ; en key time, une cadence sans boucle propre rejoue la boucle normale.
- Une boucle tourne sur les mesures de l'horloge (le temps 1 = le premier tap d'une série, celui de l'OLED) : une
  boucle de 2 mesures joue sa première mesure sur les mesures paires de l'horloge.
- Changer de cadence ou de key time : la nouvelle boucle joue **dès le prochain temps**, en phase (sans décalage).
  Ce qui était déjà envoyé (≤ 300 ms d'avance) reste.
- Les couleurs peuvent être des **rôles** de palette (c1, c2, c1m, c2m, c1s, c2s), résolus à l'instant par la régie
  (mouvement de couleur, couleurs de la boucle, lumière ambiante, key time).
- Le nom d'une boucle ne contraint rien : les **conseils** (`rave_scenes.avertissements`) disent quand elle ne
  ressemble pas à sa cadence, quand une retombée masque un coup, un visage triste, plus d'un effet de tête par
  mesure ; rien n'est interdit.

## Utilisation

- Ouvrir : http://localhost:8765/v2/?rave=<id>, ou « rave · … » dans la liste des morceaux.
- Le panneau **Scène rave** (à gauche) : les conseils (⚠) ; la vue (cadence, key time, tempo) ; la **boucle**
  affichée : sa longueur (1, 2, 4 mesures : plus longue, son contenu se répète ; plus courte, la fin part),
  « + preset » (un preset vide posé à la tête de lecture), en key time « boucle propre au key time » / « rejouer la
  boucle normale », ses **couleurs** (des changements à mesure.temps, qui remplacent le mouvement de couleur) ; puis
  la palette et le mouvement de la scène, la tête (visage ; en key time : visage et couleurs), l'animation des
  écrans, les ambiances repos et key time, le nom, « + nouvelle scène (copie) ».
- La **frise** est la boucle : poser un preset (bibliothèque, clic droit « Poser le preset choisi ici »), le
  déplacer, le supprimer, poser des marques, des effets de tête (clic droit sur la piste Tête), comme dans un
  morceau. Le visage, les couleurs de la tête et les écrans viennent de la scène (en lecture sur la frise). La
  lecture boucle sur une piste de clics (temps 1 plus aigu). Annuler remet aussi la vue.
- Détacher / attacher : un réglage de l'ambiance devient un preset posé au début de chaque mesure, dans toutes les
  boucles (« Détacher de la section » ; un mouvement lent repart alors à chaque mesure) ; une marque va dans
  l'ambiance (« Attacher à la section »). Pendant la modification d'un preset : « Sortir du preset » (un preset à
  part, posé partout où l'autre l'est) et « Mettre dans le preset ». « Dupliquer », « Séparer par zone » : sur un
  réglage de section ou une marque.
- « Enregistrer » écrit le fichier (l'ancien dans `assets/rave/historique/`, hors git) ; « Envoyer au proto » le
  copie sur le Pi (l'ancien gardé dans son `assets/rave/historique/`) : relu à la prochaine entrée en rave (PS 3 s
  pour sortir, PS + Triangle pour rentrer).
- Pas encore dans l'éditeur : les boutons de la manette, les réactions et le strobe (`banque.json`) ; une nouvelle
  scène n'est sur aucun bouton.

## Problèmes (2026-12-20)

Sous l'inspecteur, un onglet « Problèmes » (morceaux et scènes rave) : on le déplie ou le replie (retenu par le
navigateur) ; replié, il garde le nombre d'erreurs (rouge) et d'avertissements (jaune). Chaque problème liste ses
objets ; un clic y mène, même dans une autre boucle (cadence ou key time). Sur la frise, une pastille marque chaque
objet concerné ; sélectionné, l'inspecteur dit pourquoi. Les boutons de cadence et le key time portent la pastille
du pire problème de leur boucle.

- Morceaux : `verifie_mise.problemes` (les règles de `verifie_mise.py`, sous forme d'objets), via
  `POST /api/v2/verifie/<morceau>`, relancé 0,7 s après une modification.
- Scènes rave : `rave_compile.calques_vides` (erreurs : coup de réglage sur un calque sans effet) et
  `rave_compile.avertissements` (cadence, retombée, tête, visage), renvoyés avec l'aperçu de la boucle.
- L'éditeur ajoute ses vérifications locales (réglage sur calque vide).

## Aperçu : la vraie régie

Le contenu de la boucle, l'éditeur le prend du fichier. Ce que la scène en tire (sections qui jouent, visage,
palette de la tête, pas de couleur, écrans, conseils), le serveur de l'aperçu le calcule avec `rave_compile.boucle` :
la scène y est compilée comme pour le Pi puis passée à la vraie régie (**rave.py**, sans horloge) : ce qu'on voit est
ce que jouera le proto.

## Historique

1. 2026-12-19 : un fichier par scène (version 2 : une **grille** de règles par cadence, « à chaque temps, joue X »),
   régie qui les lit, éditeur en mode rave, rôles de palette et sections « remplace » dans mise.js.
2. 2026-12-19, refonte (le besoin : « si je supprime un preset dans la frise, je le supprime de
   la frise ») : la grille n'avait pas de positions, rien ne s'éditait à un endroit précis. Les boucles la
   remplacent (version 3) ; conversion automatique, même rendu (simulation de la régie : 218 cas sur 221
   identiques ; les 3 autres, l'entrée en key time des scènes à boucle propre, changent maintenant au prochain
   temps, comme voulu).
