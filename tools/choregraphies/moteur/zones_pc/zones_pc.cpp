// Le moteur de zones de l'ESP32, compilé pour le PC (2026-12-03) : tests, non-régression, rendu pour l'aperçu.
//
//   zones_pc rend    <marques.bin> <debut_ms> <fin_ms> <pas_ms> <sortie.rgb>
//       applique les marques (fichier : marques encodées à la suite, triées par instant) et écrit, pour chaque
//       instant, les TOTAL_LEDS LEDs en RVB 8 bits (3 octets chacune)
//   zones_pc ancien  <scene.bin> <debut_ms> <fin_ms> <pas_ms> <sortie.rgb>
//       l'ancien mode scène (led_strips.cpp, renderSceneStrip), porté tel quel, sans le lissage : images de
//       18 octets (t u32, A 3, B 3, glitch, hôte, évènement, 5 niveaux de zone) ; sert à la non-régression
//   zones_pc vitesse <marques.bin>
//       temps de calcul d'une image (moyenne), pour estimer ce que tiendra l'ESP32
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <vector>
#include <chrono>
#include "zones.h"
#include "bruit.h"

using namespace zones;

static std::vector<uint8_t> lis(const char* p) {
    FILE* f = fopen(p, "rb");
    if (!f) { perror(p); exit(1); }
    std::vector<uint8_t> v;
    uint8_t b[65536];
    size_t n;
    while ((n = fread(b, 1, sizeof b, f)) > 0) v.insert(v.end(), b, b + n);
    fclose(f);
    return v;
}

static std::vector<Marque> marques(const char* p) {
    std::vector<uint8_t> d = lis(p);
    std::vector<Marque> out;
    size_t k = 0;
    while (k < d.size()) {
        Marque m;
        int n = decodeMarque(d.data() + k, (int)(d.size() - k), m);
        if (n <= 0) { fprintf(stderr, "marque invalide à l'octet %zu\n", k); exit(1); }
        out.push_back(m);
        k += n;
    }
    return out;
}

static inline uint8_t octet(float v) { int x = (int)lroundf(v * 255.0f); return (uint8_t)(x < 0 ? 0 : x > 255 ? 255 : x); }

// ---------------------------------------------------------------- l'ancien mode scène, en flottants
struct ImageScene { uint32_t t; Rgb A, B; uint8_t glitch, hote, ev, zone[5]; };

static void ancienBande(Rgb* leds, int count, int stripId, uint32_t now, const ImageScene& s, float zl) {
    uint32_t tick = now / 80;
    float h = s.hote / 255.0f;
    Rgb base = {s.A.r + (s.B.r - s.A.r) * h, s.A.g + (s.B.g - s.A.g) * h, s.A.b + (s.B.b - s.A.b) * h};
    Rgb other = {s.B.r + (s.A.r - s.B.r) * h, s.B.g + (s.A.g - s.B.g) * h, s.B.b + (s.A.b - s.B.b) * h};
    float g = s.glitch / 255.0f;
    uint32_t segLen = (stripId == 0) ? 18 + ((tick * 7 + stripId * 13) % 30) : 5 + ((tick * 7 + stripId * 13) % 9);
    for (int i = 0; i < count; i++) {
        Rgb c = base;
        uint8_t n = inoise8((uint16_t)(i * 40 + stripId * 1000), (uint16_t)(now / 6));
        float f = (200 + (n >> 1) * 55 / 128) / 255.0f;
        c = {c.r * f, c.g * f, c.b * f};
        if (s.ev == 1) {
            c = (((tick + i / 12 + stripId) * 2654435761u) >> 31) ? s.A : s.B;
            if (hasard8((uint32_t)i, (uint32_t)stripId, now / 16u) < 40) c = {0, 0, 0};
        }
        if (g > 0.03f) {
            uint32_t seg = (uint32_t)i / segLen + stripId * 97u + tick * 131u;
            uint8_t r = (uint8_t)((seg * 2654435761u) >> 24);
            if (r < g * 45) c = {0, 0, 0};
            else if (r < g * 95) c = other;
            else if (r < g * 108) c = {1, 1, 1};
            else if (r < g * 140) c = leds[(i + segLen * 3) % count];
        }
        leds[i] = c;
    }
    for (int i = 0; i < count; i++) { leds[i].r *= zl; leds[i].g *= zl; leds[i].b *= zl; }
}

static std::vector<ImageScene> scene(const char* p) {
    std::vector<uint8_t> d = lis(p);
    std::vector<ImageScene> v;
    for (size_t k = 0; k + 18 <= d.size(); k += 18) {
        const uint8_t* q = d.data() + k;
        ImageScene s;
        s.t = q[0] | (q[1] << 8) | (q[2] << 16) | ((uint32_t)q[3] << 24);
        s.A = {q[4] / 255.0f, q[5] / 255.0f, q[6] / 255.0f};
        s.B = {q[7] / 255.0f, q[8] / 255.0f, q[9] / 255.0f};
        s.glitch = q[10]; s.hote = q[11]; s.ev = q[12];
        memcpy(s.zone, q + 13, 5);
        v.push_back(s);
    }
    return v;
}

int main(int argc, char** argv) {
    if (argc < 3) { fprintf(stderr, "voir l'en-tête de zones_pc.cpp\n"); return 2; }
    const char* mode = argv[1];
    if (!strcmp(mode, "vitesse")) {
        std::vector<Marque> ms = marques(argv[2]);
        static Moteur mo;
        Tempo tp;
        size_t k = 0;
        uint32_t fin = ms.empty() ? 10000 : ms.back().t;
        auto a = std::chrono::steady_clock::now();
        int images = 0;
        for (uint32_t t = 0; t <= fin; t += 16) {
            while (k < ms.size() && ms[k].t <= t) mo.applique(ms[k++]);
            mo.rend(t, tp);
            images++;
        }
        double us = std::chrono::duration<double, std::micro>(std::chrono::steady_clock::now() - a).count();
        printf("%zu marques, %d images, %.1f µs par image (PC)\n", ms.size(), images, us / images);
        return 0;
    }
    if (argc < 7) { fprintf(stderr, "arguments manquants\n"); return 2; }
    uint32_t debut = atol(argv[3]), fin = atol(argv[4]), pas = atol(argv[5]);
    FILE* out = fopen(argv[6], "wb");
    if (!out) { perror(argv[6]); return 1; }
    uint8_t px[TOTAL_LEDS * 3];
    if (!strcmp(mode, "rend")) {
        std::vector<Marque> ms = marques(argv[2]);
        static Moteur mo;
        Tempo tp;
        size_t k = 0;
        for (uint32_t t = debut; t <= fin; t += pas) {
            while (k < ms.size() && ms[k].t <= t) mo.applique(ms[k++]);
            mo.rend(t, tp);
            for (int i = 0; i < TOTAL_LEDS; i++) {
                px[3 * i] = octet(mo.image[i].r); px[3 * i + 1] = octet(mo.image[i].g); px[3 * i + 2] = octet(mo.image[i].b);
            }
            fwrite(px, 1, sizeof px, out);
        }
    } else if (!strcmp(mode, "ancien")) {
        std::vector<ImageScene> sc = scene(argv[2]);
        static Rgb leds[TOTAL_LEDS];
        // sorties du moteur (arche, oreille G, oreille D, fin G, fin D) -> numéro de bande de l'ancien firmware
        size_t k = 0;
        for (uint32_t t = debut; t <= fin; t += pas) {
            while (k + 1 < sc.size() && sc[k + 1].t <= t) k++;
            const ImageScene& s = sc[k];
            for (int so = 0; so < NB_SORTIES; so++) {
                float zl = s.zone[so] / 255.0f;
                ancienBande(leds + DEBUT_SORTIE[so], LEDS_SORTIE[so], GRAINE_SORTIE[so], t, s, zl);
            }
            for (int i = 0; i < TOTAL_LEDS; i++) {
                px[3 * i] = octet(leds[i].r); px[3 * i + 1] = octet(leds[i].g); px[3 * i + 2] = octet(leds[i].b);
            }
            fwrite(px, 1, sizeof px, out);
        }
    } else {
        fprintf(stderr, "mode inconnu %s\n", mode);
        return 2;
    }
    fclose(out);
    return 0;
}
