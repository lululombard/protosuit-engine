// Les effets des bandes (2026-12-03). Chacun reproduit l'effet correspondant de l'ancien mode scène
// (led_strips.cpp, renderSceneStrip) : mêmes motifs, mêmes vitesses, mais calculés sur le temps du morceau et avec
// un hasard reproductible (bruit.h), pour que le PC et l'ESP32 dessinent la même chose.
#include "effets.h"
#include "bruit.h"

namespace zones {

static inline Rgb melangeRgb(Rgb a, Rgb b, float k) {
    return {a.r + (b.r - a.r) * k, a.g + (b.g - a.g) * k, a.b + (b.b - a.b) * k};
}

// 1 code : couleur unie (mélange A -> B) avec le frémissement « code »
static void effetCode(const Contexte& c, Rgb* out) {
    Rgb base = melangeRgb(c.A, c.B, c.p[0] / 255.0f);
    int fr = (int)(c.p[1] + 0.5f);
    if (fr < 0) fr = 0;
    if (fr > 255) fr = 255;
    uint16_t y = (uint16_t)(c.t / 6u);
    for (int i = 0; i < c.n; i++) {
        uint8_t nz = inoise8((uint16_t)(i * 40 + c.graine * 1000), y);
        int k = 255 - fr + ((nz >> 1) * fr) / 128;      // ancien : 200 + (n >> 1) * 55 / 128
        float f = k / 255.0f;
        out[i] = {base.r * f, base.g * f, base.b * f};
    }
}

// 2 alternance : blocs A / B tirés au hasard, trous noirs
static void effetAlternance(const Contexte& c, Rgb* out) {
    uint32_t bloc = c.p[0] < 1 ? 1u : (uint32_t)(c.p[0] + 0.5f);
    uint8_t noirs = (uint8_t)(c.p[1] < 0 ? 0 : c.p[1] > 255 ? 255 : c.p[1] + 0.5f);
    uint32_t periode = c.p[2] < 1 ? 1u : (uint32_t)(c.p[2] + 0.5f);
    uint32_t tick = c.t / periode, image = c.t / 16u;
    for (int i = 0; i < c.n; i++) {
        uint32_t h = (tick + (uint32_t)i / bloc + c.graine) * 2654435761u;
        out[i] = (h >> 31) ? c.A : c.B;
        if (hasard8((uint32_t)i, c.graine, image) < noirs) out[i] = {0, 0, 0};
    }
}

// 3 glitch (filtre) : tranches noires / couleur A / blanches / décalées
static void filtreGlitch(const Contexte& c, float poids, Rgb* buf) {
    float g = c.p[0] / 255.0f * poids;
    if (g <= 0.03f) return;
    uint32_t periode = c.p[1] < 1 ? 1u : (uint32_t)(c.p[1] + 0.5f);
    uint32_t tick = c.t / periode;
    uint32_t id = c.graine;
    uint32_t segLen = (id == 0) ? 18 + ((tick * 7 + id * 13) % 30) : 5 + ((tick * 7 + id * 13) % 9);
    for (int i = 0; i < c.n; i++) {
        uint32_t seg = (uint32_t)i / segLen + id * 97u + tick * 131u;
        uint8_t r = (uint8_t)((seg * 2654435761u) >> 24);
        if (r < g * 45) buf[i] = {0, 0, 0};
        else if (r < g * 95) buf[i] = c.A;
        else if (r < g * 108) buf[i] = {1, 1, 1};
        else if (r < g * 140) buf[i] = buf[(i + segLen * 3) % c.n];   // sur place, comme l'ancien
    }
}

static const FnSource SOURCES[NB_EFFETS] = {nullptr, effetCode, effetAlternance, nullptr};
static const FnFiltre FILTRES[NB_EFFETS] = {nullptr, nullptr, nullptr, filtreGlitch};

bool connu(uint8_t e) { return e < NB_EFFETS && CATALOGUE[e].existe; }
FnSource source(uint8_t e) { return connu(e) ? SOURCES[e] : effetCode; }   // inconnu : code (couleur A)
FnFiltre filtre(uint8_t e) { return connu(e) ? FILTRES[e] : nullptr; }

}  // namespace zones
