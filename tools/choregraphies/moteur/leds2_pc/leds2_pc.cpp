// Le moteur LED v2 de l'ESP32 sur le PC (2026-12-05) : tests de concordance avec le JavaScript, et mesures.
//   leds2_pc rend    <marques.bin> <debut_ms> <fin_ms> <pas_ms> <sortie.rgb> [temps_ms origine_ms]
//       marques.bin : marques encodées à la suite (engine/choreo/marques2.py) ; sortie : pour chaque instant,
//       les TOTAL_LEDS LEDs en RVB 8 bits
//   leds2_pc retour  <marques.bin>   décode puis réencode chaque marque : les octets doivent être identiques
//   leds2_pc vitesse <marques.bin> [fin_ms]   temps de calcul moyen d'une image (PC)
#include "leds2.h"
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <vector>

using namespace leds2;

static std::vector<uint8_t> lit(const char* f) {
    FILE* in = fopen(f, "rb");
    if (!in) { perror(f); exit(1); }
    std::vector<uint8_t> b;
    int c;
    while ((c = fgetc(in)) != EOF) b.push_back((uint8_t)c);
    fclose(in);
    return b;
}

static std::vector<Marque> marques(const std::vector<uint8_t>& b, std::vector<int>* bornes = nullptr) {
    std::vector<Marque> out;
    size_t k = 0;
    while (k < b.size()) {
        Marque m;
        int n = decodeMarque(b.data() + k, (int)(b.size() - k), m);
        if (n <= 0) { fprintf(stderr, "marque illisible à l'octet %zu\n", k); exit(1); }
        if (bornes) bornes->push_back((int)k);
        out.push_back(m);
        k += n;
    }
    if (bornes) bornes->push_back((int)k);
    return out;
}

static inline uint8_t octet(float v) { int i = (int)(v * 255.0f + 0.5f); return i < 0 ? 0 : i > 255 ? 255 : i; }

int main(int argc, char** argv) {
    if (argc < 3) { fprintf(stderr, "usage : voir l'en-tête de leds2_pc.cpp\n"); return 2; }
    const char* mode = argv[1];
    std::vector<uint8_t> b = lit(argv[2]);
    if (!strcmp(mode, "retour")) {
        std::vector<int> bornes;
        std::vector<Marque> ms = marques(b, &bornes);
        uint8_t o[TAILLE_MAX_MARQUE + 64];
        for (size_t i = 0; i < ms.size(); i++) {
            int n = encodeMarque(ms[i], o);
            int lg = bornes[i + 1] - bornes[i];
            if (n != lg || memcmp(o, b.data() + bornes[i], n)) { printf("marque %zu : réencodage différent\n", i); return 1; }
        }
        printf("%zu marques : décodage / réencodage identiques\n", ms.size());
        return 0;
    }
    std::vector<Marque> ms = marques(b);
    static Moteur mo;
    Tempo tp;
    if (!strcmp(mode, "vitesse")) {
        uint32_t fin = argc > 3 ? atol(argv[3]) : 60000;
        size_t k = 0;
        int images = 0;
        auto a = std::chrono::steady_clock::now();
        for (uint32_t t = 0; t <= fin; t += 10) {
            while (k < ms.size() && ms[k].t <= t) mo.applique(ms[k++]);
            mo.rend(t, tp);
            images++;
        }
        double us = std::chrono::duration<double, std::micro>(std::chrono::steady_clock::now() - a).count();
        printf("%zu marques, %d images, %.1f µs par image (PC)\n", ms.size(), images, us / images);
        return 0;
    }
    if (strcmp(mode, "rend") || argc < 7) { fprintf(stderr, "arguments manquants\n"); return 2; }
    uint32_t debut = atol(argv[3]), fin = atol(argv[4]), pas = atol(argv[5]);
    if (argc > 8) { tp.temps_ms = (float)atof(argv[7]); tp.origine_ms = (float)atof(argv[8]); }
    FILE* out = fopen(argv[6], "wb");
    if (!out) { perror(argv[6]); return 1; }
    static uint8_t px[TOTAL_LEDS * 3];
    size_t k = 0;
    for (uint32_t t = debut; t <= fin; t += pas) {
        while (k < ms.size() && ms[k].t <= t) mo.applique(ms[k++]);
        mo.rend(t, tp);
        for (int i = 0; i < TOTAL_LEDS; i++) {
            px[3 * i] = octet(mo.image[i].r); px[3 * i + 1] = octet(mo.image[i].g); px[3 * i + 2] = octet(mo.image[i].b);
        }
        fwrite(px, 1, sizeof px, out);
    }
    fclose(out);
    return 0;
}
