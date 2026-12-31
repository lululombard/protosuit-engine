// Les briques du moteur LED v2 (2026-12-05). Règles (MOTEUR-LED-V2.md §6) : par LED, seulement des opérations simples
// (additions, multiplications, tables, hachage entier) ; tout ce qui ne dépend pas de la LED est calculé une fois.
// Le hasard vient du temps du morceau, de la position et de la graine : revenir en arrière redonne la même image,
// et les deux côtés d'une paire (même graine) dessinent la même chose.
#include "leds2.h"
#include "bruit2.h"
#include <math.h>

namespace leds2 {

static inline int entier(float v, int mini, int maxi = 65535) {
    if (v <= mini) return mini;
    if (v >= maxi) return maxi;
    return (int)(v + 0.5f);
}
static inline uint16_t code16(float v) { return v <= 0 ? 0 : v >= 65535 ? 65535 : (uint16_t)(v + 0.5f); }
static inline Rgb melangeOk(Rgb a, Rgb b, float k) {   // a et b en OKLab
    Rgb c = depuisOklab({a.r + (b.r - a.r) * k, a.g + (b.g - a.g) * k, a.b + (b.b - a.b) * k});
    return {c.r < 0 ? 0 : c.r > 1 ? 1 : c.r, c.g < 0 ? 0 : c.g > 1 ? 1 : c.g, c.b < 0 ? 0 : c.b > 1 ? 1 : c.b};
}

// 1 couleur : A partout, ou un mélange de A vers B (en OKLab)
static void briqueCouleur(const Contexte& c, Rgb* out) {
    float k = c.p[0] / 255.0f;
    Rgb v = k <= 0 ? c.A : k >= 1 ? c.B : melangeOk(versOklab(c.A), versOklab(c.B), k);
    for (int i = 0; i < c.n; i++) out[i] = v;
}

// 2 dégradé : de A vers B le long de la lecture ; table de 17 couleurs mélangées en OKLab, une fois par image
static void briqueDegrade(const Contexte& c, Rgb* out) {
    Rgb table[17];
    Rgb a = versOklab(c.A), b = versOklab(c.B);
    for (int j = 0; j <= 16; j++) table[j] = melangeOk(a, b, j / 16.0f);
    const float rep = (float)entier(c.p[0], 1, 16), dec = (c.p[2] - 1000.0f * floorf(c.p[2] / 1000.0f)) / 1000.0f;
    const bool aller_retour = c.p[1] >= 0.5f;
    const float L = (float)(c.longueur > 0 ? c.longueur : 1);
    for (int i = 0; i < c.n; i++) {
        float x = ((float)c.pos[i] + 0.5f) / L * rep + dec;
        x -= floorf(x);
        if (aller_retour) x = x < 0.5f ? 2 * x : 2 - 2 * x;
        float fx = x * 16;
        int j = (int)fx;
        if (j > 15) j = 15;
        float fr = fx - j;
        const Rgb &u = table[j], &v = table[j + 1];
        out[i] = {u.r + (v.r - u.r) * fr, u.g + (v.g - u.g) * fr, u.b + (v.b - u.b) * fr};
    }
}

// 3 blocs : des blocs A ou B tirés au hasard, retirés à chaque cadence
static void briqueBlocs(const Contexte& c, Rgb* out) {
    const int taille = entier(c.p[0], 1, MAX_LEDS);
    const uint32_t tirage = (uint32_t)(int64_t)floor(cycles(code16(c.p[1]) ? code16(c.p[1]) : 1, c.t, *c.tempo));
    const int partB = entier(c.p[2], 0, 255);
    for (int i = 0; i < c.n; i++) {
        uint8_t h = hasard8((uint32_t)(c.pos[i] / taille), tirage, c.graine);
        out[i] = (partB >= 255 || h < partB) ? c.B : c.A;
    }
}

// 4 impulsion : un paquet qui parcourt la lecture (tête A pleine sur « largeur », traînée de A vers B qui s'éteint
// sur « traînée ») et sort au bout. Cadence 0 : une par marque portant la brique (les 4 dernières, celles déjà
// parties continuent) ; sinon relancée à chaque cadence (calée sur la mesure, décalée de « décalage »/256), pas
// avant la dernière marque. Plusieurs peuvent se suivre : la plus
// forte l'emporte, canal par canal. Bords adoucis sur une LED.
static void briqueImpulsion(const Contexte& c, Rgb* out) {
    for (int i = 0; i < c.n; i++) out[i] = {0, 0, 0};
    const float larg = (float)entier(c.p[0], 1, MAX_LEDS), train = (float)entier(c.p[1], 0, MAX_LEDS);
    uint16_t pc = code16(c.p[2]);
    if ((pc & 0x7FFF) == 0) pc |= 1;
    const double parcours = dureeMs(pc, *c.tempo);
    const float D = (float)c.longueur + larg + train;
    double ages[8];
    int na = 0;
    const uint16_t cad = code16(c.p[3]);
    if ((cad & 0x7FFF) == 0) {
        for (int k = 0; k < NB_DEPARTS; k++) {
            if (c.departs[k] == AUCUN_DEPART) break;
            double a = (double)c.t - (double)c.departs[k];
            if (a >= 0 && a < parcours) ages[na++] = a;
        }
    } else {
        const double depart = c.departs[0] == AUCUN_DEPART ? 0.0 : (double)c.departs[0];
        const double per = dureeMs(cad, *c.tempo);
        double cyc = cycles(cad, c.t, *c.tempo) - (c.p[4] < 0 ? 0 : c.p[4] > 255 ? 255 : c.p[4]) / 256.0;
        double a = (cyc - floor(cyc)) * per;
        for (; na < 8 && a < parcours; a += per)
            if ((double)c.t - a >= depart) ages[na++] = a;
    }
    for (int k = 0; k < na; k++) {
        const float h = (float)(ages[k] / parcours) * D;   // position de la tête
        for (int i = 0; i < c.n; i++) {
            float d = h - ((float)c.pos[i] + 0.5f);        // distance derrière la tête
            if (d <= -1.0f) continue;
            float v;
            float m = 0;                                   // 0 = A, 1 = B
            if (d < 0) v = 1.0f + d;
            else if (d <= larg) v = 1.0f;
            else if (d < larg + train) { m = (d - larg) / train; v = (1.0f - m) * (1.0f - m); }
            else continue;
            Rgb col = {c.A.r + (c.B.r - c.A.r) * m, c.A.g + (c.B.g - c.A.g) * m, c.A.b + (c.B.b - c.A.b) * m};
            if (col.r * v > out[i].r) out[i].r = col.r * v;
            if (col.g * v > out[i].g) out[i].g = col.g * v;
            if (col.b * v > out[i].b) out[i].b = col.b * v;
        }
    }
}

// 5 arc-en-ciel : toutes les teintes le long de la lecture (A et B ne servent pas), tournées de « décalage »,
// adoucies vers le blanc par la saturation
static void briqueArcEnCiel(const Contexte& c, Rgb* out) {
    const float rep = (float)entier(c.p[0], 1, 16), dec = (c.p[1] - 1000.0f * floorf(c.p[1] / 1000.0f)) / 1000.0f;
    const float sat = (c.p[2] < 0 ? 0 : c.p[2] > 255 ? 255 : c.p[2]) / 255.0f;
    const float L = (float)(c.longueur > 0 ? c.longueur : 1);
    for (int i = 0; i < c.n; i++) {
        float x = ((float)c.pos[i] + 0.5f) / L * rep + dec;
        x -= floorf(x);
        const float h = x * 6.0f;
        float r = fabsf(h - 3.0f) - 1.0f, g = 2.0f - fabsf(h - 2.0f), b = 2.0f - fabsf(h - 4.0f);
        r = r < 0 ? 0 : r > 1 ? 1 : r; g = g < 0 ? 0 : g > 1 ? 1 : g; b = b < 0 ? 0 : b > 1 ? 1 : b;
        out[i] = {1.0f - sat + sat * r, 1.0f - sat + sat * g, 1.0f - sat + sat * b};
    }
}

// 16 éclats : des éléments (de « taille » LEDs le long de la lecture) qui s'allument puis s'éteignent, teintés
// vers A. Chaque élément a son cycle (cadence), décalé au hasard sauf en synchro ; à chaque cycle il s'allume avec
// la probabilité « densité » : montée, puis descente (descente 0 = tient jusqu'à la fin du cycle).
static void modifEclats(const Contexte& c, float poids, Rgb* buf) {
    if (poids <= 0) return;
    const int taille = entier(c.p[0], 1, MAX_LEDS);
    const int densite = entier(c.p[1], 0, 255);
    if (densite <= 0) return;
    const double montee = dureeMs(code16(c.p[2]), *c.tempo), descente = dureeMs(code16(c.p[3]), *c.tempo);
    const double desync = 1.0 - (c.p[4] < 0 ? 0 : c.p[4] > 255 ? 255 : c.p[4]) / 255.0;
    uint16_t cad = code16(c.p[5]);
    if ((cad & 0x7FFF) == 0) cad |= 1;
    const double periode = dureeMs(cad, *c.tempo), cyc = cycles(cad, c.t, *c.tempo);
    int dernier = -1;
    float env = 0;
    for (int i = 0; i < c.n; i++) {
        int j = c.pos[i] / taille;
        if (j != dernier) {
            dernier = j;
            double cs = cyc + desync * (hasard8((uint32_t)j, 7, c.graine) / 256.0);
            double ci = floor(cs);
            double tau = (cs - ci) * periode;
            env = 0;
            if (densite >= 255 || hasard8((uint32_t)j, (uint32_t)(int64_t)ci, c.graine ^ 0xA5u) < densite) {
                if (tau < montee) env = (float)(tau / montee);
                else if (descente <= 0) env = 1;
                else env = (float)(1.0 - (tau - montee) / descente), env = env < 0 ? 0 : env;
            }
        }
        float e = env * poids;
        if (e <= 0) continue;
        buf[i].r += (c.A.r - buf[i].r) * e;
        buf[i].g += (c.A.g - buf[i].g) * e;
        buf[i].b += (c.A.b - buf[i].b) * e;
    }
}

// 17 frémissement : la luminosité du dessous varie doucement (bruit lisse qui dérive), la couleur ne change pas
static void modifFremissement(const Contexte& c, float poids, Rgb* buf) {
    const float prof = (c.p[0] < 0 ? 0 : c.p[0] > 255 ? 255 : c.p[0]) / 255.0f * (poids > 1 ? 1 : poids);
    if (prof <= 0) return;
    const int taille = entier(c.p[1], 1, MAX_LEDS);
    double per = dureeMs(code16(c.p[2]), *c.tempo);
    if (per < 1) per = 1;
    const uint16_t y = (uint16_t)(uint32_t)(int64_t)floor((double)c.t * 256.0 / per);
    for (int i = 0; i < c.n; i++) {
        uint16_t x = (uint16_t)((uint32_t)c.pos[i] * 256u / (uint32_t)taille + (uint32_t)c.graine * 1000u);
        float k = 1 - prof * (1 - inoise8(x, y) / 255.0f);
        buf[i].r *= k; buf[i].g *= k; buf[i].b *= k;
    }
}

static const FnSource SOURCES[NB_BRIQUES] = {nullptr, briqueCouleur, briqueDegrade, briqueBlocs, briqueImpulsion,
                                             briqueArcEnCiel};
static const FnModif MODIFS[NB_BRIQUES] = {nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
                                           nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
                                           modifEclats, modifFremissement};

bool connue(uint8_t b) { return b < NB_BRIQUES && BRIQUES[b].existe; }
FnSource source(uint8_t b) { return connue(b) ? SOURCES[b] : nullptr; }
FnModif modif(uint8_t b) { return connue(b) ? MODIFS[b] : nullptr; }

}  // namespace leds2
