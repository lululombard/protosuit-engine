// Le moteur LED v2 (2026-12-05) : ce que dessinent les bandes en mode spectacle.
// Conception : tools/choregraphies/MOTEUR-LED-V2.md. Montage et briques : tools/choregraphies/leds2/catalogue.json
// (catalogue2.h en est généré). Même code sur l'ESP32 et sur le PC ; le même moteur existe en JavaScript
// (tools/choregraphies/apercu/leds2.js), et tools/choregraphies/moteur/leds2_pc/ vérifie qu'ils dessinent pareil.
// Aucune dépendance à Arduino ni à FastLED : du C++ simple, des flottants 0..1 pour la lumière (linéaire).
//
// Trois axes indépendants :
//   quoi   : une brique par calque. Source (dessine une couleur, posée avec un mélange) ou modificateur
//            (transforme ce qu'il y a dessous : éclats, frémissement) ;
//   où     : la lecture du calque transforme l'index de la LED en position (ruban, inverse, symétriques) ;
//   quand  : n'importe quel réglage, l'intensité d'un calque et le niveau d'une sortie peuvent osciller seuls
//            (modulation calée sur le temps musical), sans marques en série.
#pragma once
#include <stdint.h>
#include "catalogue2.h"

namespace leds2 {

static const int NB_CALQUES = 6;
static const int NB_MODS = 4;              // modulations en même temps par calque (et par niveau de sortie)
static const int NB_FINS = 9;              // fins de modulation dans une marque (toutes les cibles 0..8)
static const uint8_t CIBLE_NIVEAU = 0xF0;  // une marque dont la cible est le niveau de la sortie
static const uint8_t MOD_INTENSITE = 8;    // cible de modulation : 0..7 = réglages, 8 = intensité (ou niveau)
static const int NB_LECTURES = 4;
static const int NB_DEPARTS = 4;
static const uint32_t AUCUN_DEPART = 0xFFFFFFFFu;

enum Courbe : uint8_t { LINEAIRE = 0, DOUCE = 1, ACCELERE = 2, RALENTIT = 3, NETTE = 4, EXPO = 5 };
static const uint8_t COURBE_OKLAB = 0x10;   // couleurs interpolées en OKLab
static const uint8_t COURBE_PERCUE = 0x20;  // intensité / niveau interpolés dans l'espace perçu
enum Melange : uint8_t { REMPLACE = 0, AJOUTE = 1, MAXI = 2, MULTIPLIE = 3 };
enum Lecture : uint8_t { RUBAN = 0, RUBAN_INVERSE = 1, MILIEU_BOUTS = 2, BOUTS_MILIEU = 3 };
enum Forme : uint8_t { SINUS = 0, TRIANGLE = 1, SCIE_MONTANTE = 2, SCIE_DESCENDANTE = 3, CARRE = 4,
                       ALEA_LISSE = 5, ALEA_PALIERS = 6 };

// Les champs d'une marque sur le fil (TLV : type, longueur, données ; un type inconnu est sauté)
enum TypeChamp : uint8_t {
    T_BRIQUE = 0x01, T_COULEUR_A = 0x02, T_COULEUR_B = 0x03, T_INTENSITE = 0x04, T_REGLAGE = 0x05,
    T_MELANGE = 0x06, T_LECTURE = 0x07, T_MODULATION = 0x08, T_FIN_MODULATION = 0x09,
};

struct Rgb { float r, g, b; };

// Une durée « musicale » sur 16 bits : bit haut à 1 = millisecondes (0..32767), sinon 96es de temps.
static const uint16_t DUREE_MS = 0x8000;

struct ModMarque {   // une modulation telle qu'elle arrive
    uint8_t cible = 0, forme = SINUS, rapport = 128, phase = 0;
    uint16_t periode = 96, de = 0, a = 0;
};

// Une marque : ce qui arrive sur le fil. Seuls les champs présents (bits de « presents ») changent quelque chose.
struct Marque {
    uint32_t t = 0;
    uint16_t sorties = 0;
    uint8_t cible = 0, courbe = 0;     // cible : calque 0..NB_CALQUES-1 ou CIBLE_NIVEAU
    uint16_t delai = 0, duree = 0;
    uint16_t presents = 0;             // bit (1 << type) pour chaque champ reçu
    uint8_t brique = 0, intensite = 255, melange = REMPLACE, lecture = RUBAN;
    uint8_t a[3] = {0, 0, 0}, b[3] = {0, 0, 0};
    uint8_t nreglages = 0, rnum[MAX_PARAMS] = {0};
    uint16_t rval[MAX_PARAMS] = {0};
    uint8_t nmods = 0;
    ModMarque mods[NB_MODS];
    uint8_t nfins = 0, fins[NB_FINS] = {0};
    bool a_(uint8_t type) const { return presents & (1u << type); }
};
static const int TAILLE_MAX_MARQUE = 13 + 2 + 2 + 5 + 3 + 3 + 3 + 3 + 3 + MAX_PARAMS * 5 + NB_MODS * 12 + NB_FINS * 3;
int decodeMarque(const uint8_t* p, int n, Marque& m);   // octets lus, -1 si incomplet / invalide
int encodeMarque(const Marque& m, uint8_t* out);        // octets écrits (TAILLE_MAX_MARQUE au plus)

// Horloge musicale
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

// Une modulation en cours : la cible oscille entre de et a ; son poids (0..1) fond l'oscillation avec la valeur fixe
struct Modulation {
    uint8_t cible = 0xFF;          // 0xFF = place libre
    uint8_t forme = SINUS, rapport = 128, phase = 0;
    uint16_t periode = 96;
    float de = 0, a = 0;           // dans les unités de la cible (réglage brut, ou 0..255 pour l'intensité)
    bool finie = false;            // fin demandée : libre quand le poids est retombé à 0
    Glisse poids;
};

struct Calque {
    uint8_t brique = BRIQUE_AUCUNE, ancienne = BRIQUE_AUCUNE;   // ancienne : la brique d'avant, pendant le fondu
    float anciensReglages[MAX_PARAMS] = {0};
    uint8_t ancienneLecture = RUBAN;
    Glisse fondu;                  // 0 -> 1 : de l'ancienne brique à la nouvelle
    Glisse reglages[MAX_PARAMS];
    GlisseCouleur A, B;
    Glisse intensite;
    uint8_t melange = REMPLACE, lecture = RUBAN;
    // instants des 4 dernières marques portant la brique, du plus récent au plus ancien (AUCUN_DEPART : libre) ;
    // l'impulsion en lance une par marque, et celles déjà parties continuent
    uint32_t departs[NB_DEPARTS], anciensDeparts[NB_DEPARTS];
    Modulation mods[NB_MODS];
};

struct Sortie {
    Glisse niveau;
    Modulation mods[NB_MODS];      // modulations du niveau (cible MOD_INTENSITE)
    Calque calques[NB_CALQUES];
};

// Ce que voit une brique pendant le rendu d'un calque
struct Contexte {
    uint32_t t;
    const Tempo* tempo;
    int sortie, n;                 // n : LEDs de la sortie
    uint8_t graine;
    Rgb A, B;
    float p[MAX_PARAMS];           // réglages à cet instant (modulations comprises)
    const uint8_t* pos;            // position de chaque LED selon la lecture (0 .. longueur-1)
    int longueur;                  // nombre de positions distinctes selon la lecture
    const uint32_t* departs;       // instants des dernières marques portant la brique (Calque::departs)
};

class Moteur {
public:
    Moteur();
    void reinitialise();                         // noir partout, niveaux à 1
    void applique(const Marque& m);              // la marque prend effet à m.t (même si m.t est passé)
    void rend(uint32_t t, const Tempo& tempo);   // dessine l'image de l'instant t dans image[]
    Rgb image[TOTAL_LEDS];                       // les sorties à la suite (DEBUT_SORTIE)
    Sortie sorties[NB_SORTIES];

private:
    Rgb tampon1[MAX_LEDS], tampon2[MAX_LEDS];
    uint8_t pos[NB_SORTIES][NB_LECTURES][MAX_LEDS];
    int longueur[NB_SORTIES][NB_LECTURES];
    void appliqueCalque(Calque& c, const Marque& m);
    void rendSortie(int s, uint32_t t, const Tempo& tempo);
};

// outils partagés (aussi utilisés par les tests)
Rgb versOklab(Rgb c);
Rgb depuisOklab(Rgb c);
float courbe(uint8_t c, float x);
double dureeMs(uint16_t code, const Tempo& tp);              // une durée musicale en ms
double cycles(uint16_t periode, uint32_t t, const Tempo& tp); // nombre de périodes écoulées (calé sur le temps)
float forme(uint8_t f, uint8_t rapport, double cyc, uint32_t graine);   // 0..1

// les briques (briques.cpp)
typedef void (*FnSource)(const Contexte& c, Rgb* out);
typedef void (*FnModif)(const Contexte& c, float poids, Rgb* buf);
bool connue(uint8_t b);
FnSource source(uint8_t b);   // nullptr si ce n'est pas une source
FnModif modif(uint8_t b);     // nullptr si ce n'est pas un modificateur

}  // namespace leds2
