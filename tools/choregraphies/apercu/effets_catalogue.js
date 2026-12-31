// GÉNÉRÉ par moteur/catalogue.py depuis effets.json : ne pas modifier.
window.CATALOGUE = {
 "_doc": "Catalogue des effets des bandes LED (voir SPECTACLE-PROTOCOLE.md, section 4). Il fait foi pour l'éditeur, le compilateur, l'ESP32 et l'aperçu : après un changement, lancer `python3 moteur/catalogue.py` (régénère firmware/esp32/lib/zones/effets_catalogue.h et apercu/effets_catalogue.js). Un numéro d'effet ou de paramètre ne change JAMAIS de sens : on en ajoute, on n'en réutilise pas. Les valeurs des paramètres sont des entiers 0..65535 sur le fil ; 'min'/'max' bornent ce que l'éditeur propose.",
 "version": 1,
 "effets": [
  {
   "n": 0,
   "nom": "aucun",
   "genre": "source",
   "texte": "Rien : le calque est transparent.",
   "params": []
  },
  {
   "n": 1,
   "nom": "code",
   "genre": "source",
   "texte": "Couleur unie, mélange de A vers B, avec le léger frémissement « code » qui court sur la bande.",
   "params": [
    {
     "n": 0,
     "nom": "melange",
     "titre": "A → B",
     "min": 0,
     "max": 255,
     "defaut": 0,
     "texte": "0 = couleur A, 255 = couleur B, entre les deux : le mélange (c'est l'« hôte » des anciennes chorégraphies)."
    },
    {
     "n": 1,
     "nom": "fremissement",
     "titre": "frémissement",
     "min": 0,
     "max": 255,
     "defaut": 55,
     "texte": "profondeur du frémissement (0 = couleur parfaitement unie, 55 = celui d'origine)."
    }
   ]
  },
  {
   "n": 2,
   "nom": "alternance",
   "genre": "source",
   "texte": "Blocs de couleur A ou B tirés au hasard, qui changent vite, avec des trous noirs (le scintillement entre les deux hôtes).",
   "params": [
    {
     "n": 0,
     "nom": "bloc",
     "titre": "taille des blocs",
     "min": 1,
     "max": 60,
     "defaut": 12,
     "unite": "LEDs",
     "texte": "nombre de LEDs d'un bloc de même couleur."
    },
    {
     "n": 1,
     "nom": "noirs",
     "titre": "trous noirs",
     "min": 0,
     "max": 255,
     "defaut": 40,
     "texte": "proportion de LEDs éteintes à chaque instant (40 = celui d'origine, 255 = presque tout noir)."
    },
    {
     "n": 2,
     "nom": "periode",
     "titre": "vitesse",
     "min": 20,
     "max": 1000,
     "defaut": 80,
     "unite": "ms",
     "texte": "durée avant que les blocs ne changent."
    }
   ]
  },
  {
   "n": 3,
   "nom": "glitch",
   "genre": "filtre",
   "texte": "Découpe ce qu'il y a dessous en tranches : noires, de la couleur A, blanches ou décalées. La force (et l'intensité du calque) dosent la part de tranches touchées.",
   "params": [
    {
     "n": 0,
     "nom": "force",
     "titre": "force",
     "min": 0,
     "max": 255,
     "defaut": 160,
     "texte": "part des tranches touchées (sous 8, rien ne se passe)."
    },
    {
     "n": 1,
     "nom": "periode",
     "titre": "vitesse",
     "min": 20,
     "max": 1000,
     "defaut": 80,
     "unite": "ms",
     "texte": "durée avant que les tranches ne changent."
    }
   ]
  }
 ],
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
 "sorties": [
  {
   "n": 0,
   "nom": "arche",
   "leds": 123,
   "graine": 0
  },
  {
   "n": 1,
   "nom": "oreille G",
   "leds": 40,
   "graine": 4
  },
  {
   "n": 2,
   "nom": "oreille D",
   "leds": 40,
   "graine": 1
  },
  {
   "n": 3,
   "nom": "fin G",
   "leds": 60,
   "graine": 3
  },
  {
   "n": 4,
   "nom": "fin D",
   "leds": 60,
   "graine": 2
  }
 ]
};
