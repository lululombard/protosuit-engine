// Hasard déterministe et bruit du moteur v2 (copie de lib/zones/bruit.h, 2026-12-03 ; lib/zones disparaîtra).
// inoise8(x, y) : copie exacte du bruit 2D de FastLED 3.10 (noise.cpp, licence MIT, (c) FastLED contributors),
// sans dépendre de FastLED, pour que le PC et l'ESP32 dessinent exactement la même chose.
// Le même code existe en JavaScript dans tools/choregraphies/apercu/leds2.js.
#pragma once
#include <stdint.h>

namespace leds2 {

static const uint8_t BRUIT_P[257] = {
    151, 160, 137,  91,  90,  15, 131,  13, 201,  95,  96,  53, 194, 233,   7, 225,
    140,  36, 103,  30,  69, 142,   8,  99,  37, 240,  21,  10,  23, 190,   6, 148,
    247, 120, 234,  75,   0,  26, 197,  62,  94, 252, 219, 203, 117,  35,  11,  32,
     57, 177,  33,  88, 237, 149,  56,  87, 174,  20, 125, 136, 171, 168,  68, 175,
     74, 165,  71, 134, 139,  48,  27, 166,  77, 146, 158, 231,  83, 111, 229, 122,
     60, 211, 133, 230, 220, 105,  92,  41,  55,  46, 245,  40, 244, 102, 143,  54,
     65,  25,  63, 161,   1, 216,  80,  73, 209,  76, 132, 187, 208,  89,  18, 169,
    200, 196, 135, 130, 116, 188, 159,  86, 164, 100, 109, 198, 173, 186,   3,  64,
     52, 217, 226, 250, 124, 123,   5, 202,  38, 147, 118, 126, 255,  82,  85, 212,
    207, 206,  59, 227,  47,  16,  58,  17, 182, 189,  28,  42, 223, 183, 170, 213,
    119, 248, 152,   2,  44, 154, 163,  70, 221, 153, 101, 155, 167,  43, 172,   9,
    129,  22,  39, 253,  19,  98, 108, 110,  79, 113, 224, 232, 178, 185, 112, 104,
    218, 246,  97, 228, 251,  34, 242, 193, 238, 210, 144,  12, 191, 179, 162, 241,
     81,  51, 145, 235, 249,  14, 239, 107,  49, 192, 214,  31, 181, 199, 106, 157,
    184,  84, 204, 176, 115, 121,  50,  45, 127,   4, 150, 254, 138, 236, 205,  93,
    222, 114,  67,  29,  24,  72, 243, 141, 128, 195,  78,  66, 215,  61, 156, 180,
    151};

static inline uint8_t b_scale8(uint8_t i, uint8_t s) { return (uint8_t)(((uint16_t)i * (1 + (uint16_t)s)) >> 8); }
static inline int8_t b_avg7(int8_t i, int8_t j) { return (int8_t)((i >> 1) + (j >> 1) + (i & 0x1)); }
static inline uint8_t b_ease8(uint8_t i) {
    uint8_t j = i;
    if (j & 0x80) j = 255 - j;
    uint8_t jj = b_scale8(j, j);
    uint8_t jj2 = (uint8_t)(jj << 1);
    if (i & 0x80) jj2 = 255 - jj2;
    return jj2;
}
static inline int8_t b_grad8(uint8_t hash, int8_t x, int8_t y) {
    int8_t u, v;
    if (hash & 4) { u = y; v = x; } else { u = x; v = y; }
    if (hash & 1) u = (int8_t)-u;
    if (hash & 2) v = (int8_t)-v;
    return b_avg7(u, v);
}
static inline int8_t b_lerp7by8(int8_t a, int8_t b, uint8_t frac) {
    if (b > a) return (int8_t)(a + b_scale8((uint8_t)(b - a), frac));
    return (int8_t)(a - b_scale8((uint8_t)(a - b), frac));
}
static inline uint8_t inoise8(uint16_t x, uint16_t y) {
    uint8_t X = x >> 8, Y = y >> 8;
    uint8_t A = (uint8_t)(BRUIT_P[X] + Y), AA = BRUIT_P[A], AB = BRUIT_P[(uint8_t)(A + 1)];
    uint8_t B = (uint8_t)(BRUIT_P[(uint8_t)(X + 1)] + Y), BA = BRUIT_P[B], BB = BRUIT_P[(uint8_t)(B + 1)];
    uint8_t u = (uint8_t)x, v = (uint8_t)y;
    int8_t xx = (int8_t)(((uint8_t)x >> 1) & 0x7F), yy = (int8_t)(((uint8_t)y >> 1) & 0x7F);
    const uint8_t N = 0x80;
    u = b_ease8(u); v = b_ease8(v);
    int8_t X1 = b_lerp7by8(b_grad8(BRUIT_P[AA], xx, yy), b_grad8(BRUIT_P[BA], (int8_t)(xx - N), yy), u);
    int8_t X2 = b_lerp7by8(b_grad8(BRUIT_P[AB], xx, (int8_t)(yy - N)), b_grad8(BRUIT_P[BB], (int8_t)(xx - N), (int8_t)(yy - N)), u);
    int8_t n = b_lerp7by8(X1, X2, v);
    n = (int8_t)(n + 64);
    unsigned t = (unsigned)(uint8_t)n + (unsigned)(uint8_t)n;
    return (uint8_t)(t > 255 ? 255 : t);
}

// hasard reproductible : 0..255 à partir de trois entiers
static inline uint8_t hasard8(uint32_t a, uint32_t b, uint32_t c) {
    uint32_t h = (a * 73856093u) ^ (b * 19349663u) ^ (c * 83492791u);
    h *= 2654435761u;
    return (uint8_t)(h >> 24);
}

}  // namespace leds2
