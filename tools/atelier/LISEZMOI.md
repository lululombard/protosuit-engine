# Atelier des shaders

Concevoir les shaders des écrans ronds à deux : l'un propose des variantes, l'autre les compare, les règle
et dit ce qu'il en pense. Pas besoin de savoir coder ni dessiner : on juge, on choisit, on explique avec ses mots.

## Lancer

    python3 serveur.py          # puis ouvrir http://localhost:8766 (Firefox)

## Dans la page

- Les variantes d'un essai tournent côte à côte, sur la même horloge, avec les mêmes réglages.
- **Espace** : lecture/pause · **B** (tenir) ou le bouton **Boop** : un boop · **R** : début · **← →** : ±1 s.
- **Clic sur un écran** : en grand (Échap pour revenir).
- **Rendu TFT** : approximation de la dalle du proto (noir grisâtre, couleurs ternes). **Vu de loin** : en petit.
- **Réglages** en mots simples, appliqués à toutes les variantes qui les ont.
- **Avis** : Vivant / Bof / Mort et un mot par variante, plus un commentaire libre. Enregistrés dans
  `essais/<essai>/avis.json` (automatiquement après 4 s, ou avec le bouton). Les anciens vont dans `historique/`.
  Git ignore les deux : chacun garde ses avis.
- Quand un fichier d'essai change, la page le recharge seule, sans perdre l'instant ni les réglages.

## Un essai

Un dossier de `essais/` : `essai.json` (titre, question, variantes, réglages) et un `.glsl` par variante.
Les `.glsl` sont **au format exact des shaders du Pi** (GLSL ES 3.0, `in vec2 v_fragCoord`, `out vec4 fragColor`,
mêmes uniforms : `iTime`, `iResolution`, `iBoop`, `iBoopTime`, et pour chaque réglage X la somme `XPhase`).
Une variante retenue peut donc aller telle quelle dans `assets/shaders/animations`.

L'essai 04 cherche le style de Passenger Princess. Les captures qui servaient de référence ne sont pas dans le dépôt,
elles ne sont pas à nous. Pour en voir une à côté de l'écran, posez-la dans le dossier de l'essai et ajoutez
`"image": "<fichier>"` à la variante dans `essai.json`.

Règles pour écrire une variante :
- Hasard : `hash` sans `sin` (Dave Hoskins). `fract(sin(x) * 43758.5)` donne des résultats différents d'une carte
  graphique à l'autre : la suite des gestes ne serait pas la même sur le PC et sur le Pi.
- Vitesse : jamais `iTime * réglage`, toujours la somme `réglagePhase` (voir 00_template.glsl).

## Captures

    python3 outils/capture.py 01-embleme-vivant --t 0,3,4.5 [--boop 6] [--seul C] [--tft] --sortie dossier

Il faut Playwright pour Python et un Chromium (un Chromium sans tête de ~/.cache/ms-playwright suffit).
