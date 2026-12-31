// GÉNÉRÉ par tools/choregraphies/moteur/catalogue.py depuis tools/choregraphies/effets.json : ne pas modifier.
#pragma once
#include <stdint.h>

namespace zones {

static const int CATALOGUE_VERSION = 1;
static const int NB_EFFETS = 4;
static const int MAX_PARAMS = 8;

enum Effet : uint8_t {
    EFFET_AUCUN = 0,
    EFFET_CODE = 1,
    EFFET_ALTERNANCE = 2,
    EFFET_GLITCH = 3,
};

enum Genre : uint8_t { SOURCE = 0, FILTRE = 1 };

struct InfoEffet {
    const char* nom;
    uint8_t genre;
    uint8_t existe;
    uint16_t defauts[8];
};

static const InfoEffet CATALOGUE[NB_EFFETS] = {
    {"aucun", SOURCE, 1, {0, 0, 0, 0, 0, 0, 0, 0}},
    {"code", SOURCE, 1, {0, 55, 0, 0, 0, 0, 0, 0}},
    {"alternance", SOURCE, 1, {12, 40, 80, 0, 0, 0, 0, 0}},
    {"glitch", FILTRE, 1, {160, 80, 0, 0, 0, 0, 0, 0}},
};

}  // namespace zones
