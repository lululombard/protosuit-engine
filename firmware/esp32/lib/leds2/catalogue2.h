// GÉNÉRÉ par tools/choregraphies/leds2/gen.py depuis tools/choregraphies/leds2/catalogue.json : ne pas modifier.
#pragma once
#include <stdint.h>

namespace leds2 {

static const int CATALOGUE_VERSION = 1;

// le montage (mesuré sur le proto)
static const int NB_SORTIES = 5;
static const int LEDS_SORTIE[NB_SORTIES] = {123, 40, 40, 60, 60};
static const int MILIEU_SORTIE[NB_SORTIES] = {63, 20, 20, 30, 30};
static const int DEBUT_SORTIE[NB_SORTIES] = {0, 123, 163, 203, 263};
static const uint8_t GRAINE_SORTIE[NB_SORTIES] = {0, 1, 1, 2, 2};
static const int TOTAL_LEDS = 323;
static const int MAX_LEDS = 123;

// les briques
static const int NB_BRIQUES = 18;
static const int MAX_PARAMS = 8;
enum Genre : uint8_t { SOURCE = 0, MODIFICATEUR = 1 };
enum Brique : uint8_t {
    BRIQUE_AUCUNE = 0,
    BRIQUE_COULEUR = 1,
    BRIQUE_DEGRADE = 2,
    BRIQUE_BLOCS = 3,
    BRIQUE_IMPULSION = 4,
    BRIQUE_ARC_EN_CIEL = 5,
    BRIQUE_ECLATS = 16,
    BRIQUE_FREMISSEMENT = 17,
};

struct InfoBrique { uint8_t existe, genre; uint16_t defauts[MAX_PARAMS]; };
static const InfoBrique BRIQUES[NB_BRIQUES] = {
    {1, 0, {0, 0, 0, 0, 0, 0, 0, 0}},   // 0 aucune
    {1, 0, {0, 0, 0, 0, 0, 0, 0, 0}},   // 1 couleur
    {1, 0, {1, 0, 0, 0, 0, 0, 0, 0}},   // 2 degrade
    {1, 0, {6, 24, 128, 0, 0, 0, 0, 0}},   // 3 blocs
    {1, 0, {3, 8, 96, 0, 0, 0, 0, 0}},   // 4 impulsion
    {1, 0, {1, 0, 255, 0, 0, 0, 0, 0}},   // 5 arc_en_ciel
    {0, 0, {0, 0, 0, 0, 0, 0, 0, 0}},
    {0, 0, {0, 0, 0, 0, 0, 0, 0, 0}},
    {0, 0, {0, 0, 0, 0, 0, 0, 0, 0}},
    {0, 0, {0, 0, 0, 0, 0, 0, 0, 0}},
    {0, 0, {0, 0, 0, 0, 0, 0, 0, 0}},
    {0, 0, {0, 0, 0, 0, 0, 0, 0, 0}},
    {0, 0, {0, 0, 0, 0, 0, 0, 0, 0}},
    {0, 0, {0, 0, 0, 0, 0, 0, 0, 0}},
    {0, 0, {0, 0, 0, 0, 0, 0, 0, 0}},
    {0, 0, {0, 0, 0, 0, 0, 0, 0, 0}},
    {1, 1, {1, 40, 32788, 33068, 0, 96, 0, 0}},   // 16 eclats
    {1, 1, {56, 6, 34268, 0, 0, 0, 0, 0}},   // 17 fremissement
};

}  // namespace leds2
