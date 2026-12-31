// GÉNÉRÉ par tools/choregraphies/leds2/gen.py depuis tools/choregraphies/leds2/catalogue.json : ne pas modifier.
(function (r) {
  const C = {
 "_doc": "Moteur LED v2 (2026-12-05) : le montage des bandes et le catalogue des briques. Fait foi pour l'ESP32, le PC et le navigateur ; après un changement : python3 tools/choregraphies/leds2/gen.py. Conception : tools/choregraphies/MOTEUR-LED-V2.md. Les durées « musicales » (unite \"duree\") sont codées sur 16 bits : bit haut à 1 = millisecondes (0..32767), sinon 96es de temps (96 = un temps).",
 "version": 1,
 "montage": {
  "_doc": "Mesuré sur le proto le 2026-12-05 (mire). milieu = première LED de la moitié « fin » : le milieu visible est entre milieu-1 et milieu. graine : les deux côtés d'une paire ont la même, pour que la même brique dessine la même chose des deux côtés (symétrie).",
  "sorties": [
   {
    "n": 0,
    "nom": "arche",
    "leds": 123,
    "milieu": 63,
    "debut": "droite du porteur",
    "fin": "gauche",
    "graine": 0
   },
   {
    "n": 1,
    "nom": "oreille G",
    "leds": 40,
    "milieu": 20,
    "debut": "base (près du visage)",
    "fin": "pointe",
    "graine": 1
   },
   {
    "n": 2,
    "nom": "oreille D",
    "leds": 40,
    "milieu": 20,
    "debut": "base (près du visage)",
    "fin": "pointe",
    "graine": 1
   },
   {
    "n": 3,
    "nom": "fin G",
    "leds": 60,
    "milieu": 30,
    "debut": "avant",
    "fin": "pointe",
    "graine": 2
   },
   {
    "n": 4,
    "nom": "fin D",
    "leds": 60,
    "milieu": 30,
    "debut": "avant",
    "fin": "pointe",
    "graine": 2
   }
  ]
 },
 "courbes": [
  "lineaire",
  "douce",
  "accelere",
  "ralentit",
  "nette",
  "expo"
 ],
 "melanges": [
  "remplace",
  "ajoute",
  "max",
  "multiplie"
 ],
 "lectures": [
  {
   "n": 0,
   "nom": "ruban",
   "icone": "→",
   "texte": "du début de la bande à sa fin"
  },
  {
   "n": 1,
   "nom": "ruban inverse",
   "icone": "←",
   "texte": "de la fin de la bande à son début"
  },
  {
   "n": 2,
   "nom": "milieu vers bouts",
   "icone": "↔",
   "texte": "part du milieu et s'étend vers les deux bouts (symétrique)"
  },
  {
   "n": 3,
   "nom": "bouts vers milieu",
   "icone": "→←",
   "texte": "part des deux bouts et se rejoint au milieu (symétrique)"
  }
 ],
 "formes": [
  {
   "n": 0,
   "nom": "sinus",
   "texte": "va et vient tout en douceur (respiration)"
  },
  {
   "n": 1,
   "nom": "triangle",
   "texte": "va et vient à vitesse constante"
  },
  {
   "n": 2,
   "nom": "scie montante",
   "texte": "monte, puis repart d'en bas (défilement)"
  },
  {
   "n": 3,
   "nom": "scie descendante",
   "texte": "part d'en haut et descend (pulsation sur le temps)"
  },
  {
   "n": 4,
   "nom": "carré",
   "texte": "tout ou rien ; « rapport » = part du cycle à la valeur haute (stroboscope)"
  },
  {
   "n": 5,
   "nom": "aléatoire lisse",
   "texte": "valeurs au hasard, reliées en douceur"
  },
  {
   "n": 6,
   "nom": "aléatoire en paliers",
   "texte": "une valeur au hasard par cycle (néon en panne)"
  }
 ],
 "briques": [
  {
   "n": 0,
   "nom": "aucune",
   "titre": "vider",
   "genre": "source",
   "texte": "rien (noir)",
   "params": []
  },
  {
   "n": 1,
   "nom": "couleur",
   "titre": "couleur",
   "genre": "source",
   "texte": "la couleur A partout, ou un mélange de A vers B",
   "params": [
    {
     "n": 0,
     "nom": "melange",
     "titre": "mélange A → B",
     "min": 0,
     "max": 255,
     "defaut": 0,
     "unite": "/255",
     "texte": "0 = A, 255 = B (mélange en OKLab)"
    }
   ]
  },
  {
   "n": 2,
   "nom": "degrade",
   "titre": "dégradé",
   "genre": "source",
   "texte": "de A vers B le long de la lecture",
   "params": [
    {
     "n": 0,
     "nom": "repetitions",
     "titre": "répétitions",
     "min": 1,
     "max": 16,
     "defaut": 1,
     "unite": "x",
     "texte": "combien de fois le dégradé tient sur la bande"
    },
    {
     "n": 1,
     "nom": "forme",
     "titre": "forme",
     "min": 0,
     "max": 1,
     "defaut": 0,
     "unite": "choix",
     "choix": [
      "A → B",
      "A → B → A"
     ],
     "texte": "A → B → A : sans cassure quand il défile"
    },
    {
     "n": 2,
     "nom": "decalage",
     "titre": "décalage",
     "min": 0,
     "max": 1000,
     "defaut": 0,
     "unite": "‰",
     "texte": "glisse le dégradé (1000 = une répétition entière) ; à moduler en scie pour le faire défiler"
    }
   ]
  },
  {
   "n": 3,
   "nom": "blocs",
   "titre": "blocs",
   "genre": "source",
   "texte": "des blocs A ou B tirés au hasard, qui changent à une cadence",
   "params": [
    {
     "n": 0,
     "nom": "taille",
     "titre": "taille des blocs",
     "min": 1,
     "max": 123,
     "defaut": 6,
     "unite": "LEDs",
     "texte": "LEDs d'un bloc, le long de la lecture"
    },
    {
     "n": 1,
     "nom": "cadence",
     "titre": "cadence",
     "min": 1,
     "max": 65535,
     "defaut": 24,
     "unite": "duree",
     "texte": "durée entre deux tirages"
    },
    {
     "n": 2,
     "nom": "partB",
     "titre": "part de B",
     "min": 0,
     "max": 255,
     "defaut": 128,
     "unite": "/255",
     "texte": "0 = que du A, 255 = que du B"
    }
   ]
  },
  {
   "n": 4,
   "nom": "impulsion",
   "titre": "impulsion",
   "genre": "source",
   "texte": "un paquet de LEDs (tête A, traînée vers B) qui parcourt la lecture et disparaît au bout ; une par marque, ou relancée à une cadence",
   "params": [
    {
     "n": 0,
     "nom": "largeur",
     "titre": "largeur",
     "min": 1,
     "max": 123,
     "defaut": 3,
     "unite": "LEDs",
     "texte": "LEDs allumées en plein dans la tête"
    },
    {
     "n": 1,
     "nom": "trainee",
     "titre": "traînée",
     "min": 0,
     "max": 123,
     "defaut": 8,
     "unite": "LEDs",
     "texte": "longueur de la queue qui s'estompe derrière (de A vers B)"
    },
    {
     "n": 2,
     "nom": "parcours",
     "titre": "parcours",
     "min": 1,
     "max": 65535,
     "defaut": 96,
     "unite": "duree",
     "texte": "temps pour traverser la lecture et en sortir"
    },
    {
     "n": 3,
     "nom": "cadence",
     "titre": "cadence",
     "min": 0,
     "max": 65535,
     "defaut": 0,
     "unite": "duree",
     "texte": "0 = une seule impulsion, au début de la marque ; sinon une relancée à chaque cadence, calée sur la mesure"
    },
    {
     "n": 4,
     "nom": "decalage",
     "titre": "décalage",
     "min": 0,
     "max": 255,
     "defaut": 0,
     "unite": "/256",
     "texte": "décale les départs dans la cadence (128 = à contretemps)"
    }
   ]
  },
  {
   "n": 5,
   "nom": "arc_en_ciel",
   "titre": "arc-en-ciel",
   "genre": "source",
   "texte": "toutes les teintes le long de la lecture (A et B ne servent pas) ; à faire défiler en modulant le décalage en scie (2026-12-19, le key time du mode rave)",
   "params": [
    {
     "n": 0,
     "nom": "repetitions",
     "titre": "répétitions",
     "min": 1,
     "max": 16,
     "defaut": 1,
     "unite": "x",
     "texte": "combien de tours de la roue des teintes tiennent sur la bande"
    },
    {
     "n": 1,
     "nom": "decalage",
     "titre": "décalage",
     "min": 0,
     "max": 1000,
     "defaut": 0,
     "unite": "‰",
     "texte": "fait tourner les teintes (1000 = un tour) ; à moduler en scie pour les faire défiler"
    },
    {
     "n": 2,
     "nom": "saturation",
     "titre": "saturation",
     "min": 0,
     "max": 255,
     "defaut": 255,
     "unite": "/255",
     "texte": "255 = teintes pures, 0 = blanc"
    }
   ]
  },
  {
   "n": 16,
   "nom": "eclats",
   "titre": "éclats",
   "genre": "modificateur",
   "texte": "des éléments qui s'allument puis s'éteignent, teintés vers la couleur A (noir = trous, blanc = étincelles)",
   "params": [
    {
     "n": 0,
     "nom": "taille",
     "titre": "taille",
     "min": 1,
     "max": 123,
     "defaut": 1,
     "unite": "LEDs",
     "texte": "1 = une LED (étincelle), 20 = une tranche (glitch)"
    },
    {
     "n": 1,
     "nom": "densite",
     "titre": "densité",
     "min": 0,
     "max": 255,
     "defaut": 40,
     "unite": "/255",
     "texte": "part des éléments qui s'allument à chaque cycle"
    },
    {
     "n": 2,
     "nom": "montee",
     "titre": "montée",
     "min": 0,
     "max": 65535,
     "defaut": 32788,
     "unite": "duree",
     "texte": "temps pour s'allumer"
    },
    {
     "n": 3,
     "nom": "descente",
     "titre": "descente",
     "min": 0,
     "max": 65535,
     "defaut": 33068,
     "unite": "duree",
     "texte": "temps pour s'éteindre"
    },
    {
     "n": 4,
     "nom": "synchro",
     "titre": "synchro",
     "min": 0,
     "max": 255,
     "defaut": 0,
     "unite": "/255",
     "texte": "0 = chacun sa vie, 255 = tous au même instant"
    },
    {
     "n": 5,
     "nom": "cadence",
     "titre": "cadence",
     "min": 1,
     "max": 65535,
     "defaut": 96,
     "unite": "duree",
     "texte": "durée d'un cycle (un nouvel éclat possible par élément et par cycle)"
    }
   ]
  },
  {
   "n": 17,
   "nom": "fremissement",
   "titre": "frémissement",
   "genre": "modificateur",
   "texte": "fait varier doucement la luminosité du dessous, comme un reflet sur l'eau ; la couleur ne change pas",
   "params": [
    {
     "n": 0,
     "nom": "profondeur",
     "titre": "profondeur",
     "min": 0,
     "max": 255,
     "defaut": 56,
     "unite": "/255",
     "texte": "de combien ça s'assombrit au plus"
    },
    {
     "n": 1,
     "nom": "taille",
     "titre": "taille des zones",
     "min": 1,
     "max": 123,
     "defaut": 6,
     "unite": "LEDs",
     "texte": "largeur d'une zone plus sombre"
    },
    {
     "n": 2,
     "nom": "vitesse",
     "titre": "période",
     "min": 1,
     "max": 65535,
     "defaut": 34268,
     "unite": "duree",
     "texte": "temps pour qu'une zone s'assombrisse et revienne"
    }
   ]
  }
 ]
};
  if (typeof module !== "undefined" && module.exports) module.exports = C; else r.LEDS2_CATALOGUE = C;
})(typeof window !== "undefined" ? window : globalThis);
