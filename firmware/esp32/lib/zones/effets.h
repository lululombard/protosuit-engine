// Les effets des bandes (2026-12-03). Ajouter un effet : le déclarer dans tools/choregraphies/effets.json,
// régénérer le catalogue (moteur/catalogue.py), écrire sa fonction ici ET dans apercu/zones.js, l'ajouter aux tables
// (effets.cpp), puis lancer le test de concordance (moteur/zones_pc/concordance.sh).
#pragma once
#include "zones.h"

namespace zones {

struct Contexte {
    uint32_t t;                 // temps du morceau (ms)
    const Tempo* tempo;
    int sortie;                 // 0..4
    uint8_t graine;             // numéro de bande de l'ancien firmware
    int n;                      // nombre de LEDs
    Rgb A, B;
    float p[MAX_PARAMS];        // paramètres (valeurs du catalogue)
};

typedef void (*FnSource)(const Contexte& c, Rgb* sortie);           // dessine n LEDs
typedef void (*FnFiltre)(const Contexte& c, float poids, Rgb* buf); // transforme ce qui est dessous

FnSource source(uint8_t effet);   // nullptr si l'effet n'est pas une source
FnFiltre filtre(uint8_t effet);   // nullptr si l'effet n'est pas un filtre
bool connu(uint8_t effet);

}  // namespace zones
