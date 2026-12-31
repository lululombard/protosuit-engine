// Le moteur de zones (2026-12-03) : ce que dessinent les 5 bandes LED en mode spectacle.
// Sémantique : tools/choregraphies/SPECTACLE-PROTOCOLE.md, section 3. Même code sur l'ESP32 et sur le PC (tests,
// non-régression) ; le même moteur existe en JavaScript (tools/choregraphies/apercu/zones.js) pour l'aperçu et
// l'éditeur, et tools/choregraphies/moteur/zones_pc/ vérifie que les deux dessinent la même chose.
// Aucune dépendance à Arduino ni à FastLED : du C++ simple, des flottants 0..1.
#pragma once
#include <stdint.h>
#include "effets_catalogue.h"

namespace zones {

static const int NB_SORTIES = 5;          // 0 arche, 1 oreille G, 2 oreille D, 3 fin G, 4 fin D
static const int NB_CALQUES = 4;
static const int CALQUE_NIVEAU = 7;       // une marque sur le « calque » 7 règle le niveau de la sortie
static const int MAX_LEDS = 123;
static const int TOTAL_LEDS = 323;
extern const int LEDS_SORTIE[NB_SORTIES];
extern const int DEBUT_SORTIE[NB_SORTIES];
extern const uint8_t GRAINE_SORTIE[NB_SORTIES];   // numéro de bande de l'ancien firmware (motifs identiques)

enum Champ : uint8_t { CH_EFFET = 1, CH_COULEUR_A = 2, CH_COULEUR_B = 4, CH_INTENSITE = 8, CH_PARAMS = 16, CH_MELANGE = 32 };
enum Courbe : uint8_t { LINEAIRE = 0, DOUCE = 1, ACCELERE = 2, RALENTIT = 3, NETTE = 4, EXPO = 5 };
static const uint8_t COURBE_OKLAB = 0x10;   // couleurs interpolées en OKLab
static const uint8_t COURBE_PERCUE = 0x20;  // intensité / niveau interpolés dans l'espace perçu
enum Melange : uint8_t { REMPLACE = 0, AJOUTE = 1, MAXI = 2, MULTIPLIE = 3 };

struct Rgb { float r, g, b; };

// Une marque : ce qui arrive sur le fil (format binaire : SPECTACLE-PROTOCOLE.md 6.1)
struct Marque {
    uint32_t t = 0;
    uint8_t sorties = 0, calque = 0, champs = 0, courbe = 0;
    uint16_t delai = 0, duree = 0;
    uint8_t effet = 0;
    uint8_t a[3] = {0, 0, 0}, b[3] = {0, 0, 0};
    uint8_t intensite = 255;
    uint8_t nparams = 0;
    uint8_t pnum[MAX_PARAMS] = {0};
    uint16_t pval[MAX_PARAMS] = {0};
    uint8_t melange = REMPLACE;
};
int decodeMarque(const uint8_t* p, int n, Marque& m);   // octets lus, -1 si incomplet / invalide
int encodeMarque(const Marque& m, uint8_t* out);        // octets écrits (64 au plus)

// Horloge musicale : ce que les effets calés sur le tempo lisent
struct Tempo {
    float temps_ms = 500.0f;     // durée d'un temps
    float origine_ms = 0.0f;     // instant d'un temps fort (début de mesure)
    uint8_t par_mesure = 4;
};

// Une valeur qui glisse d'une marque à la suivante
struct Glisse {
    float de = 0, vers = 0;
    uint32_t t0 = 0;
    uint16_t delai = 0, duree = 0;
    uint8_t courbe = 0;
    void fixe(float v) { de = vers = v; duree = delai = 0; }
    float valeur(uint32_t t) const;
    void vise(float v, const Marque& m);
};

struct GlisseCouleur {
    float de[3] = {0, 0, 0}, vers[3] = {0, 0, 0};   // RVB, ou OKLab si courbe & COURBE_OKLAB
    uint32_t t0 = 0;
    uint16_t delai = 0, duree = 0;
    uint8_t courbe = 0;
    void fixe(Rgb c);
    Rgb valeur(uint32_t t) const;
    void vise(Rgb c, const Marque& m);
};

struct Calque {
    uint8_t effet = EFFET_AUCUN, ancien = EFFET_AUCUN;   // ancien : l'effet d'avant, pendant le fondu enchaîné
    float ancienParams[MAX_PARAMS] = {0};
    Glisse fondu;                                        // 0 -> 1 : de l'ancien effet au nouveau
    Glisse params[MAX_PARAMS];
    GlisseCouleur A, B;
    Glisse intensite;
    uint8_t melange = REMPLACE;
};

struct Sortie {
    Glisse niveau;
    Calque calques[NB_CALQUES];
};

class Moteur {
public:
    Moteur() { reinitialise(); }
    void reinitialise();                         // noir partout, niveaux à 1
    void applique(const Marque& m);              // la marque prend effet à m.t (même si m.t est passé)
    void rend(uint32_t t, const Tempo& tempo);   // dessine l'image de l'instant t dans image[]
    Rgb image[TOTAL_LEDS];                       // les 5 sorties à la suite (DEBUT_SORTIE)
    Sortie sorties[NB_SORTIES];

private:
    Rgb tampon1[MAX_LEDS], tampon2[MAX_LEDS];
    void appliqueCalque(Calque& c, const Marque& m);
    void rendSortie(int s, uint32_t t, const Tempo& tempo);
};

Rgb versOklab(Rgb c);
Rgb depuisOklab(Rgb c);
float courbe(uint8_t c, float x);

}  // namespace zones
