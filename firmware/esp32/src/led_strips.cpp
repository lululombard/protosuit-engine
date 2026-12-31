#include "led_strips.h"
#include "config.h"
#include "spectacle.h"
#include <FastLED.h>

// 2026-12-03 : les LEDs sont dessinées et envoyées par une tâche à elle, sur le cœur 0 (tacheLeds, en bas du
// fichier), à cadence fixe ; la boucle principale (série, écran, capteurs) tourne sur le cœur 1 et ne peut plus
// ralentir l'animation. Les fonctions publiques (appelées par la boucle principale) prennent le verrou verrouLeds ;
// seule la tâche écrit dans les tableaux de LEDs et appelle FastLED.
static SemaphoreHandle_t verrouLeds = nullptr;
struct Verrou {
    Verrou() { if (verrouLeds) xSemaphoreTake(verrouLeds, portMAX_DELAY); }
    ~Verrou() { if (verrouLeds) xSemaphoreGive(verrouLeds); }
};

static CRGB ledsUpperArch[LED_UPPER_ARCH_COUNT];
static CRGB ledsRightEar[LED_RIGHT_EAR_COUNT];
static CRGB ledsRightFin[LED_RIGHT_FIN_COUNT];
static CRGB ledsLeftFin[LED_LEFT_FIN_COUNT];
static CRGB ledsLeftEar[LED_LEFT_EAR_COUNT];

// Snapshot buffer for per-pixel crossfade transitions
static CRGB snapshot[LED_TOTAL_COUNT];
// dernière image envoyée : oreilles et fins déjà à leur luminosité (spectacle) ? et la luminosité de sortie
static bool directAutres = false;
static uint8_t luminositeSortie = 75;

// Strip info for iteration
struct StripInfo {
    CRGB* leds;
    int count;
};
static StripInfo strips[] = {
    {ledsUpperArch, LED_UPPER_ARCH_COUNT},
    {ledsRightEar,  LED_RIGHT_EAR_COUNT},
    {ledsRightFin,  LED_RIGHT_FIN_COUNT},
    {ledsLeftFin,   LED_LEFT_FIN_COUNT},
    {ledsLeftEar,   LED_LEFT_EAR_COUNT},
};
static const int NUM_STRIPS = 5;

// Target parameters (set by external calls)
static uint8_t targetColor = 0;
static uint8_t targetHueF = 0;
static uint8_t targetHueB = 0;
static uint8_t targetBright = 75;
static uint8_t targetFace = 0;
static bool targetBooped = false;

// Transition state
static const unsigned long TRANSITION_MS = 667; // 40 frames @ 60fps
static uint8_t transFromBright = 75;
static uint8_t transToBright = 75;
static unsigned long transStart = 0;
static bool transActive = false;

// Current output state
static uint8_t outputBright = 75;
static bool ready = false; // Stay off until first Teensy sync
static bool needsRedraw = true; // Force at least one draw after change

// ---------------------------------------------------------------- music mode state
static const unsigned long MUSIC_TIMEOUT_MS = 500;
static bool musicOn = false;
static unsigned long musicLastPacket = 0;
static bool musicWasActive = false;
static float musicLoT = 0, musicHiT = 0;          // targets from the Pi (0..1)
static float musicLo = 0, musicHi = 0;            // smoothed
static float musicPeakLo = 0, musicPeakHi = 0;    // peak markers
static unsigned long musicPeakLoT = 0, musicPeakHiT = 0;
static float musicKickEnv = 0, musicSnareEnv = 0;
static float musicSpecT[16] = {0};
static float musicSpec[16] = {0};
static unsigned long musicLastRender = 0;
// fin rows from the base to the tip (serpentine strip starting at the 11 row, 60 LEDs)
static const uint8_t FIN_ROWS[] = {11, 10, 9, 8, 7, 6, 5, 3, 1};
static const int FIN_ROW_COUNT = 9;
static int musicHue = -1;                          // hue sent by the Pi (stage light), -1 = palette

// LED music mode - ON HOLD (2026-11-30) until a hardware update: set to 1 to enable it again
// (also re-enable led_scenes in config.yaml and the hooks in renderer.py / espbridge / teensybridge).
#define LED_MUSIC_MODE 0

static bool musicActive(unsigned long now) {
#if LED_MUSIC_MODE
    return musicOn && (now - musicLastPacket) < MUSIC_TIMEOUT_MS;
#else
    (void)now;
    return false;
#endif
}

// ---------------------------------------------------------------- palette mode state
static bool paletteOn = false;
static uint8_t paletteAnim = 0;
static CRGB paletteZones[10];          // arch, rightEar, rightFin, leftFin, leftEar order of strips[] x (start, end)

static void beginTransition(uint8_t newBright, bool entreSpectacle = false);   // defined further down

// blend two colours round the hue circle (shortest way) instead of a straight RGB mix
static CRGB blendHue(const CRGB& a, const CRGB& b, uint8_t t) {
    CHSV ha = rgb2hsv_approximate(a), hb = rgb2hsv_approximate(b);
    if (ha.s < 13) ha.h = hb.h;                 // white / grey: take the other hue
    if (hb.s < 13) hb.h = ha.h;
    int dh = (int)hb.h - (int)ha.h;
    if (dh > 128) dh -= 256; else if (dh < -128) dh += 256;
    uint8_t h = (uint8_t)(ha.h + (dh * t) / 255);
    uint8_t s = ha.s + ((int)hb.s - ha.s) * t / 255;
    uint8_t v = ha.v + ((int)hb.v - ha.v) * t / 255;
    return CHSV(h, s, v);
}
static const float PALETTE_WAVE_PERIOD_MS = 3000.0f, PALETTE_WAVELENGTH = 60.0f;
static void renderPaletteFrameImpl(unsigned long now) {
    // zones in the message: arch, left ear, right ear, left fin, right fin -> strips[] order:
    // 0 arch, 1 right ear, 2 right fin, 3 left fin, 4 left ear
    static const uint8_t zoneOfStrip[5] = {0, 2, 4, 3, 1};
    float phase = paletteAnim ? (float)now / PALETTE_WAVE_PERIOD_MS * 2.0f * PI : 0.0f;
    for (int sI = 0; sI < NUM_STRIPS; sI++) {
        const CRGB a = paletteZones[zoneOfStrip[sI] * 2], b = paletteZones[zoneOfStrip[sI] * 2 + 1];
        int n = strips[sI].count;
        for (int i = 0; i < n; i++) {
            float x = n > 1 ? (float)i / (n - 1) : 0.0f;
            if (paletteAnim) x = 0.5f + 0.5f * sinf(2.0f * PI * (float)i / PALETTE_WAVELENGTH - phase);
            strips[sI].leds[i] = blendHue(a, b, (uint8_t)(x * 255.0f));
        }
    }
}

// ---------------------------------------------------------------- scene mode state
static const unsigned long SCENE_TIMEOUT_MS = 2000;   // the Pi also ends the scene explicitly ("0")
static bool sceneOn = false;
static unsigned long sceneLastPacket = 0;
static bool sceneWasActive = false;
static CRGB sceneA, sceneB;
static uint8_t sceneGlitch = 0, sceneHost = 0, sceneEvent = 0;
// packets arrive ~12 times a second: the colours glide to each new packet instead of jumping (a staircase
// on slow pulses). Rising is almost instant (keeps the punch of a kick), falling and host swaps are smoothed.
static CRGB sceneAT, sceneBT;
static uint8_t sceneHostT = 0;
static float sceneSA[3], sceneSB[3], sceneSH = 0;
static unsigned long sceneSmoothT = 0;
// brightness of each strip in strips[] order (arch, right ear, right fin, left fin, left ear), smoothed too
static uint8_t sceneZoneT[5] = {255, 255, 255, 255, 255};
static float sceneZS[5] = {255, 255, 255, 255, 255};
static uint8_t sceneZone[5] = {255, 255, 255, 255, 255};
static void sceneSmooth(unsigned long now) {
    if (sceneSmoothT == 0) {
        for (int c = 0; c < 3; c++) { sceneSA[c] = sceneAT[c]; sceneSB[c] = sceneBT[c]; }
        sceneSH = sceneHostT;
        for (int z = 0; z < 5; z++) sceneZS[z] = sceneZoneT[z];
    } else {
        float dt = (float)(now - sceneSmoothT);
        if (dt > 200.0f) dt = 200.0f;
        float up = 1.0f - expf(-dt / 12.0f), down = 1.0f - expf(-dt / 70.0f), hk = 1.0f - expf(-dt / 90.0f);
        for (int c = 0; c < 3; c++) {
            float ta = sceneAT[c], tb = sceneBT[c];
            sceneSA[c] += (ta - sceneSA[c]) * (ta > sceneSA[c] ? up : down);
            sceneSB[c] += (tb - sceneSB[c]) * (tb > sceneSB[c] ? up : down);
        }
        sceneSH += ((float)sceneHostT - sceneSH) * hk;
        for (int z = 0; z < 5; z++) {
            float tz = sceneZoneT[z];
            sceneZS[z] += (tz - sceneZS[z]) * (tz > sceneZS[z] ? up : down);
        }
    }
    for (int z = 0; z < 5; z++) sceneZone[z] = (uint8_t)(sceneZS[z] + 0.5f);
    sceneSmoothT = now;
    sceneA = CRGB((uint8_t)(sceneSA[0] + 0.5f), (uint8_t)(sceneSA[1] + 0.5f), (uint8_t)(sceneSA[2] + 0.5f));
    sceneB = CRGB((uint8_t)(sceneSB[0] + 0.5f), (uint8_t)(sceneSB[1] + 0.5f), (uint8_t)(sceneSB[2] + 0.5f));
    sceneHost = (uint8_t)(sceneSH + 0.5f);
}

static bool sceneActive(unsigned long now) {
    return sceneOn && (now - sceneLastPacket) < SCENE_TIMEOUT_MS;
}

// ---------------------------------------------------------------- spectacle mode (2026-12-03, spectacle.cpp)
static bool spectacleWasActive = false;
static CRGB* const BANDES[5] = {ledsUpperArch, ledsRightEar, ledsRightFin, ledsLeftFin, ledsLeftEar};
static const int NB_BANDES[5] = {LED_UPPER_ARCH_COUNT, LED_RIGHT_EAR_COUNT, LED_RIGHT_FIN_COUNT, LED_LEFT_FIN_COUNT,
                                 LED_LEFT_EAR_COUNT};

// Wave parameters for BASE color mode
static const float WAVE_WAVELENGTH = 60.0f;
static const float WAVE_PERIOD_MS = 3000.0f;

enum ColorIndex {
    COLOR_BASE = 0,
    COLOR_YELLOW, COLOR_ORANGE, COLOR_WHITE, COLOR_GREEN,
    COLOR_PURPLE, COLOR_RED, COLOR_BLUE,
    COLOR_RAINBOW, COLOR_RAINBOWNOISE, COLOR_FLOWNOISE, COLOR_HORIZONTALRAINBOW,
    COLOR_BLACK
};

static const CRGB solidColors[] = {
    CRGB::Black,          // 0: BASE (uses hueF/hueB wave)
    CRGB(255, 255, 0),    // 1: YELLOW
    CRGB(255, 165, 0),    // 2: ORANGE
    CRGB(255, 255, 255),  // 3: WHITE
    CRGB(0, 255, 0),      // 4: GREEN
    CRGB(255, 0, 255),    // 5: PURPLE
    CRGB(255, 0, 0),      // 6: RED
    CRGB(0, 0, 255),      // 7: BLUE
    CRGB::Black,          // 8-11: animated
    CRGB::Black, CRGB::Black, CRGB::Black,
    CRGB::Black           // 12: BLACK
};

static bool isAnimatedColor(uint8_t color) {
    return color >= COLOR_RAINBOW && color <= COLOR_HORIZONTALRAINBOW;
}

// Whether current mode needs per-frame rendering
static bool isContinuous() {
    if (spectacleActif(millis())) return true;
    if (sceneActive(millis())) return true;
    if (paletteOn && paletteAnim && !targetBooped) return true;
    if (targetBooped) return true;
    if (musicActive(millis())) return true;
    if (targetFace != 1 && targetFace != 5 && isAnimatedColor(targetColor)) return true;
    if (!targetBooped && targetFace != 1 && targetFace != 5
        && targetColor == COLOR_BASE && targetHueF != targetHueB) return true;
    return false;
}

// Cosine easing: 0→1 with smooth start and end
static float cosineEase(float t) {
    return (1.0f - cosf(t * PI)) * 0.5f;
}

static void fillAll(CRGB color) {
    for (int s = 0; s < NUM_STRIPS; s++) {
        fill_solid(strips[s].leds, strips[s].count, color);
    }
}

// Snapshot current LED arrays (what's on screen) for crossfade
static void takeSnapshot() {
    int offset = 0;
    for (int s = 0; s < NUM_STRIPS; s++) {
        memcpy(&snapshot[offset], strips[s].leds, strips[s].count * sizeof(CRGB));
        // envoyées telles quelles (spectacle) : ramenées à pleine échelle, FastLED leur réappliquera la luminosité
        if (directAutres && strips[s].leds != ledsUpperArch && luminositeSortie > 0)
            for (int i = 0; i < strips[s].count; i++) {
                CRGB& c = snapshot[offset + i];
                for (int k = 0; k < 3; k++) {
                    int v = (c[k] * 255 + luminositeSortie / 2) / luminositeSortie;
                    c[k] = v > 255 ? 255 : v;
                }
            }
        offset += strips[s].count;
    }
}

// Blend LED arrays with snapshot: leds[i] = blend(snapshot[i], leds[i], ratio)
static void blendFromSnapshot(uint8_t ratio) {
    int offset = 0;
    for (int s = 0; s < NUM_STRIPS; s++) {
        for (int i = 0; i < strips[s].count; i++) {
            strips[s].leds[i] = blend(snapshot[offset + i], strips[s].leds[i], ratio);
        }
        offset += strips[s].count;
    }
}

// Base hue / saturation of the current palette, used by the music mode
static void paletteHueSat(unsigned long now, uint8_t& hue, uint8_t& sat) {
    sat = 255;
    if (targetColor == COLOR_BASE) { hue = targetHueF; return; }
    if (isAnimatedColor(targetColor)) { hue = (now / 40) & 0xFF; return; }
    if (targetColor < COLOR_BLACK) {
        CHSV hsv = rgb2hsv_approximate(solidColors[targetColor]);
        hue = hsv.h; sat = hsv.s; return;
    }
    hue = targetHueF;
}

static void renderFinVU(CRGB* leds, int count, float level, float peak, uint8_t hue, uint8_t sat) {
    fill_solid(leds, count, CRGB::Black);
    float rows = level * FIN_ROW_COUNT;
    int peakRow = (int)(peak * FIN_ROW_COUNT - 0.001f);
    int idx = 0;
    for (int r = 0; r < FIN_ROW_COUNT && idx < count; r++) {
        float on = rows - r;                                 // > 1 full, 0..1 partial, < 0 off
        on = on < 0 ? 0 : (on > 1 ? 1 : on);
        // colour climbs from the palette hue towards its neighbour at the tip
        CRGB c = CHSV(hue + r * 8, sat, 255);
        c.nscale8_video((uint8_t)(45 + on * 210));         // unlit rows keep a visible idle glow
        if (r == peakRow && peak > 0.05f) c = blend(c, CRGB::White, 170);
        for (int k = 0; k < FIN_ROWS[r] && idx < count; k++) leds[idx++] = c;
    }
}

static void renderMusicFrame(unsigned long now) {
    float dt = (musicLastRender == 0) ? 0.016f : (now - musicLastRender) / 1000.0f;
    if (dt > 0.1f) dt = 0.1f;
    musicLastRender = now;
    // smoothing: fast attack, slower release (frame-rate independent)
    float att = 1.0f - expf(-dt * 30.0f), rel = 1.0f - expf(-dt * 7.0f);
    musicLo += (musicLoT - musicLo) * (musicLoT > musicLo ? att : rel);
    musicHi += (musicHiT - musicHi) * (musicHiT > musicHi ? att : rel);
    for (int b = 0; b < 16; b++) musicSpec[b] += (musicSpecT[b] - musicSpec[b]) * (musicSpecT[b] > musicSpec[b] ? att : rel);
    // peak markers: hold 0.4 s, then fall
    if (musicLo >= musicPeakLo) { musicPeakLo = musicLo; musicPeakLoT = now; }
    else if (now - musicPeakLoT > 400) musicPeakLo -= dt * 0.6f;
    if (musicHi >= musicPeakHi) { musicPeakHi = musicHi; musicPeakHiT = now; }
    else if (now - musicPeakHiT > 400) musicPeakHi -= dt * 0.6f;
    musicKickEnv *= expf(-dt * 7.0f);
    musicSnareEnv *= expf(-dt * 9.0f);

    uint8_t hue, sat;
    paletteHueSat(now, hue, sat);
    if (musicHue >= 0) { hue = (uint8_t)musicHue; sat = 255; }   // follow the stage light colour

    // fins: VU meters (left = low band, right = high band)
    renderFinVU(ledsLeftFin, LED_LEFT_FIN_COUNT, musicLo, musicPeakLo, hue, sat);
    renderFinVU(ledsRightFin, LED_RIGHT_FIN_COUNT, musicHi, musicPeakHi, hue + 20, sat);

    // ears: diffused glow on kicks (left) and snares (right)
    CRGB earL = CHSV(hue, sat, 255);
    earL = blend(earL, CRGB::White, (uint8_t)(musicKickEnv * 110));
    earL.nscale8_video((uint8_t)(70 + musicKickEnv * 185));
    fill_solid(ledsLeftEar, LED_LEFT_EAR_COUNT, earL);
    CRGB earR = CHSV(hue + 40, sat, 255);
    earR = blend(earR, CRGB::White, (uint8_t)(musicSnareEnv * 110));
    earR.nscale8_video((uint8_t)(70 + musicSnareEnv * 185));
    fill_solid(ledsRightEar, LED_RIGHT_EAR_COUNT, earR);

    // arch: mirrored spectrum, bass in the middle (above the visor), treble towards the fins
    const int n = LED_UPPER_ARCH_COUNT;
    const float half = (n - 1) * 0.5f;
    // idle: the arch breathes slowly from the middle, so the mode is visible even in silence
    float breath = 0.5f + 0.5f * sinf(now * 0.0021f);
    for (int i = 0; i < n; i++) {
        float x = fabsf(i - half) / half;                    // 0 middle .. 1 ends
        float fb = x * 15.0f;
        int b0 = (int)fb; if (b0 > 14) b0 = 14;
        float f = fb - b0;
        float v = musicSpec[b0] * (1.0f - f) + musicSpec[b0 + 1] * f;
        v = v * v * 0.85f + v * 0.15f;                       // a bit more contrast
        // the kick also lights the middle
        v += musicKickEnv * 0.5f * (1.0f - x) * (1.0f - x);
        if (v > 1.0f) v = 1.0f;
        float idle = 0.12f + 0.16f * breath * (1.0f - x * 0.6f);
        if (v < idle) v = idle;
        CRGB c = CHSV(hue + (uint8_t)(x * 70.0f), sat, 255);
        c.nscale8_video((uint8_t)(v * 255));
        ledsUpperArch[i] = c;
    }
}

void ledStripsSetMusicHue(int hue) { Verrou v; musicHue = hue; }

void ledStripsSetMusic(bool on, uint8_t lo, uint8_t hi, bool kick, bool snare, const uint8_t* spectrum16) {
    Verrou v;
    unsigned long now = millis();
    musicOn = on;
    if (!on) { musicLastPacket = 0; return; }
    musicLastPacket = now;
    ready = true;                                           // strips may run before the Teensy sync
    musicLoT = lo / 255.0f;
    musicHiT = hi / 255.0f;
    if (kick) musicKickEnv = 1.0f;
    if (snare) musicSnareEnv = 1.0f;
    for (int b = 0; b < 16; b++) musicSpecT[b] = spectrum16[b] / 255.0f;
}

static void renderSceneStrip(CRGB* leds, int count, int stripId, unsigned long now) {
    uint32_t tick = now / 80;                                  // glitch pattern changes every 80 ms
    CRGB base = blend(sceneA, sceneB, sceneHost);
    CRGB other = blend(sceneA, sceneB, 255 - sceneHost);
    float g = sceneGlitch / 255.0f;
    if (sceneEvent == 2) {                                     // "MISS ME?": dark, a faint line in the middle of the arch
        fill_solid(leds, count, CRGB::Black);
        if (stripId == 0) {
            uint8_t on = (random8() > 30) ? 70 : 0;
            for (int i = count / 2 - 10; i < count / 2 + 10; i++) { leds[i] = sceneB; leds[i].nscale8_video(on); }
        }
        return;
    }
    // segment length changes with the tick: the "teleport" slices. The arch LEDs are much denser
    // than the ears / fins ones: longer segments there, so a slice has about the same physical size.
    uint8_t segLen = (stripId == 0) ? 18 + ((tick * 7 + stripId * 13) % 30) : 5 + ((tick * 7 + stripId * 13) % 9);
    for (int i = 0; i < count; i++) {
        CRGB c = base;
        // quiet "code" shimmer
        uint8_t n = inoise8(i * 40 + stripId * 1000, now / 6);
        c.nscale8_video(200 + (n >> 1) * 55 / 128);              // lighter than before: the beat shows
        if (sceneEvent == 1) {                                 // flicker between the two hosts
            c = (((tick + i / 12 + stripId) * 2654435761u) >> 31) ? sceneA : sceneB;
            if (random8() < 40) c = CRGB::Black;
        } else if (sceneEvent == 3) {                          // [NULL]: colour B, a ring pulse from the middle
            float x = fabsf(i - (count - 1) * 0.5f) / (count * 0.5f);
            float w = 0.5f + 0.5f * sinf(now * 0.006f - x * 6.0f);
            c = sceneB; c.nscale8_video((uint8_t)(70 + w * 185));
        }
        if (g > 0.03f) {
            uint32_t seg = (uint32_t)(i / segLen) + stripId * 97u + tick * 131u;
            uint8_t r = (uint8_t)((seg * 2654435761u) >> 24);
            if (r < g * 45)       c = CRGB::Black;               // dropout
            else if (r < g * 95)  c = other;                     // the other host breaks through
            else if (r < g * 108) c = CRGB::White;               // white flash
            else if (r < g * 140) c = leds[(i + segLen * 3) % count];   // displaced slice
        }
        leds[i] = c;
    }
    uint8_t zl = sceneZone[stripId < 5 ? stripId : 0];
    if (zl < 255) for (int i = 0; i < count; i++) leds[i].nscale8_video(zl);
}

static void renderSceneFrame(unsigned long now) {
    sceneSmooth(now);
    for (int sI = 0; sI < NUM_STRIPS; sI++) renderSceneStrip(strips[sI].leds, strips[sI].count, sI, now);
}

void ledStripsSetPalette(bool on, uint8_t anim, const CRGB* zones10) {
    Verrou v;
    bool changed = (on != paletteOn) || (on && anim != paletteAnim);
    if (on) for (int k = 0; k < 10; k++) if (paletteZones[k] != zones10[k]) changed = true;
    if (!changed) return;
    paletteOn = on;
    paletteAnim = anim;
    if (on) { for (int k = 0; k < 10; k++) paletteZones[k] = zones10[k]; ready = true; }
    beginTransition(targetBright);
    needsRedraw = true;
}

void ledStripsSetScene(bool on, CRGB a, CRGB b, uint8_t glitch, uint8_t host, uint8_t event, const uint8_t* zones5) {
    Verrou v;
    sceneOn = on;
    if (!on) { sceneLastPacket = 0; sceneSmoothT = 0; return; }
    if (!sceneActive(millis())) sceneSmoothT = 0;            // a new scene starts: no glide from old values
    sceneLastPacket = millis();
    ready = true;
    sceneAT = a; sceneBT = b; sceneGlitch = glitch; sceneHostT = host; sceneEvent = event;
    // packet order arch, left ear, right ear, left fin, right fin -> strips[] order
    static const uint8_t stripOfZone[5] = {0, 4, 1, 3, 2};
    for (int z = 0; z < 5; z++) sceneZoneT[stripOfZone[z]] = zones5 ? zones5[z] : 255;
}

// Compute the target frame into LED arrays for the current mode
static void computeTargetFrame(unsigned long now) {
    // Priority -1: spectacle mode (marks from the Pi, drawn by the zone engine)
    if (spectacleActif(now)) {
        spectacleRend(now, BANDES, NB_BANDES, transActive ? 1.0f : targetBright / 255.0f);
        return;
    }

    // Priority 0: scene mode (the scene plays the boop itself)
    if (sceneActive(now)) {
        renderSceneFrame(now);
        return;
    }

    // Priority 1: Boop → rainbow
    if (targetBooped) {
        uint8_t startHue = (now / 10) & 0xFF;
        for (int s = 0; s < NUM_STRIPS; s++) {
            fill_rainbow(strips[s].leds, strips[s].count, startHue, -3);
        }
        return;
    }

    // Priority 1b: music mode (packets from the Pi)
    if (musicActive(now)) {
        renderMusicFrame(now);
        return;
    }

    // Priority 1c: palette mode (RGB colours per zone from the Pi)
    if (paletteOn) {
        renderPaletteFrameImpl(now);
        return;
    }

    // Priority 2: Face overrides
    if (targetFace == 1) { fillAll(CRGB(255, 0, 0)); return; } // ANGRY
    if (targetFace == 5) { fillAll(CRGB(0, 0, 255)); return; } // SAD

    // Priority 3: Animated rainbow colors
    if (isAnimatedColor(targetColor)) {
        uint8_t startHue = (now / 10) & 0xFF;
        for (int s = 0; s < NUM_STRIPS; s++) {
            fill_rainbow(strips[s].leds, strips[s].count, startHue, -3);
        }
        return;
    }

    // Priority 4: BASE color
    if (targetColor == COLOR_BASE) {
        if (targetHueF != targetHueB) {
            // Wave mode: sine blend between hueF and hueB
            float phase = (float)now / WAVE_PERIOD_MS * 2.0f * PI;
            CRGB colorF = CHSV(targetHueF, 255, 255);
            CRGB colorB = CHSV(targetHueB, 255, 255);
            for (int s = 0; s < NUM_STRIPS; s++) {
                for (int i = 0; i < strips[s].count; i++) {
                    float wave = (sinf(2.0f * PI * (float)i / WAVE_WAVELENGTH - phase) + 1.0f) * 0.5f;
                    strips[s].leds[i] = blendHue(colorF, colorB, (uint8_t)(wave * 255.0f));
                }
            }
        } else {
            fillAll(CHSV(targetHueF, 255, 255));
        }
        return;
    }

    // Priority 5: Solid named colors
    if (targetColor <= COLOR_BLACK) {
        fillAll(solidColors[targetColor]);
    } else {
        fillAll(CRGB::Black);
    }
}

// Start a crossfade transition
// (2026-12-05) pendant un spectacle, les rubans ne montrent que lui : un changement de visage, de couleur, de
// luminosité, de palette (la piste « Tête » en change plusieurs fois par seconde) ne lance plus de fondu. Avant, ce
// fondu de 667 ms, relancé sans cesse, mélangeait chaque image du spectacle à un instantané : le stroboscope
// devenait une lueur blanche qui monte et descend. L'état suit quand même ; on le retrouve en sortant du spectacle
// (ce passage-là garde son fondu).
static void beginTransition(uint8_t newBright, bool entreSpectacle) {
    if (spectacleWasActive && !entreSpectacle) return;
    takeSnapshot();
    transFromBright = outputBright;
    transToBright = newBright;
    transStart = millis();
    transActive = true;
}

static void ledStripsStep();
static const TickType_t PERIODE_LEDS = pdMS_TO_TICKS(10);   // 100 images/s au plus (l'arche prend ~9 ms à envoyer)

static void tacheLeds(void*) {
    // FastLED est initialisé ici : ses interruptions tournent sur ce cœur, loin des capteurs de la boucle principale
    FastLED.addLeds<WS2812B, LED_UPPER_ARCH_PIN, GRB>(ledsUpperArch, LED_UPPER_ARCH_COUNT);
    FastLED.addLeds<WS2812B, LED_RIGHT_EAR_PIN, GRB>(ledsRightEar, LED_RIGHT_EAR_COUNT);
    FastLED.addLeds<WS2812B, LED_RIGHT_FIN_PIN, GRB>(ledsRightFin, LED_RIGHT_FIN_COUNT);
    FastLED.addLeds<WS2812B, LED_LEFT_FIN_PIN, GRB>(ledsLeftFin, LED_LEFT_FIN_COUNT);
    FastLED.addLeds<WS2812B, LED_LEFT_EAR_PIN, GRB>(ledsLeftEar, LED_LEFT_EAR_COUNT);
    FastLED.setBrightness(outputBright);
    fillAll(CRGB::Black);
    FastLED.show();
    for (;;) {
        TickType_t debut = xTaskGetTickCount();
        ledStripsStep();
        TickType_t ecoule = xTaskGetTickCount() - debut;
        // toujours au moins 1 ms de repos : la tâche « idle » du cœur 0 doit tourner (chien de garde)
        vTaskDelay(ecoule + 1 >= PERIODE_LEDS ? 1 : PERIODE_LEDS - ecoule);
    }
}

void ledStripsInit() {
    verrouLeds = xSemaphoreCreateMutex();
    spectacleInit();
    xTaskCreatePinnedToCore(tacheLeds, "leds", 8192, nullptr, 3, nullptr, 0);
}

// Gardée pour la boucle principale : la tâche des LEDs fait tout le travail.
void ledStripsUpdate() {}

// FastLED.show() avec une luminosité et un tramage par bande (2026-12-05) : même déroulé que CFastLED::show()
// (FastLED 3.10), sans limite de puissance ni d'images/s (non utilisées ici). En spectacle, oreilles et fins sont
// envoyées à 255 sans tramage (l'image est déjà à sa luminosité) ; l'arche et tous les autres modes passent comme
// avant par la luminosité de FastLED et son tramage (coupé, comme dans FastLED, sous 100 images/s).
static void montreBandes() {
    void* donnees[8];
    int n = 0;
    for (CLEDController* c = CLEDController::head(); c && n < 8; c = c->next(), n++) {
        donnees[n] = c->getEnabled() ? c->beginShowLeds(c->size()) : nullptr;
        bool direct = directAutres && c->leds() != ledsUpperArch;
        c->setDither(direct || FastLED.getFPS() < 100 ? DISABLE_DITHER : BINARY_DITHER);
    }
    n = 0;
    for (CLEDController* c = CLEDController::head(); c && n < 8; c = c->next(), n++) {
        if (!c->getEnabled()) continue;
        bool direct = directAutres && c->leds() != ledsUpperArch;
        c->showLedsInternal(direct ? 255 : luminositeSortie);
    }
    n = 0;
    for (CLEDController* c = CLEDController::head(); c && n < 8; c = c->next(), n++)
        if (c->getEnabled()) c->endShowLeds(donnees[n]);
    FastLED.countFPS();
}

static void ledStripsStep() {
    bool envoie = false;
    {
    Verrou v;
    unsigned long now = millis();
    if (!ready && !spectacleActif(now)) return;   // le spectacle s'affiche même avant la synchro de la Teensy

    // entering / leaving music mode: crossfade like any other change
    bool ma = musicActive(now);
    if (ma != musicWasActive) {
        musicWasActive = ma;
        musicLastRender = 0;
        beginTransition(targetBright);
        needsRedraw = true;
    }
    // entering / leaving scene mode: crossfade
    bool sa = sceneActive(now);
    if (sa != sceneWasActive) {
        sceneWasActive = sa;
        beginTransition(targetBright);
        needsRedraw = true;
    }
    // entering / leaving spectacle mode (incl. giving control back when the link is lost): crossfade
    bool spa = spectacleActif(now);
    if (spa != spectacleWasActive) {
        spectacleWasActive = spa;
        beginTransition(targetBright, true);
        needsRedraw = true;
    }
    bool continuous = isContinuous();

    // Static mode with no transition and no pending redraw — skip
    if (!continuous && !transActive && !needsRedraw) return;

    // 1. Compute target frame into LED arrays
    computeTargetFrame(now);

    // 2. If transitioning, blend from snapshot
    bool transJustEnded = false;
    if (transActive) {
        float elapsed = (float)(now - transStart);
        float progress = elapsed / (float)TRANSITION_MS;

        if (progress >= 1.0f) {
            transJustEnded = true;   // this frame was drawn for FastLED's brightness
            // Transition complete — target frame is already in LED arrays
            outputBright = transToBright;
            transActive = false;
        } else {
            float ratio = cosineEase(progress);
            uint8_t blend8 = (uint8_t)(ratio * 255.0f);
            blendFromSnapshot(blend8);
            outputBright = transFromBright + (uint8_t)((float)(transToBright - transFromBright) * ratio);
        }
    } else {
        outputBright = targetBright;
    }

    // spectacle (hors fondu) : oreilles et fins ont déjà la luminosité dans l'image, arrondie une seule fois ;
    // l'arche garde le fonctionnement d'origine (luminosité et tramage de FastLED), voir montreBandes()
    directAutres = spa && !transActive && !transJustEnded;
    luminositeSortie = outputBright;
    needsRedraw = false;
    envoie = true;
    }
    if (envoie) montreBandes();   // hors du verrou : seule cette tâche écrit dans les LEDs
}

void ledStripsSetColor(uint8_t colorIndex, uint8_t hueF, uint8_t hueB, uint8_t bright) {
    Verrou v;
    if (bright > MAX_BRIGHTNESS) bright = MAX_BRIGHTNESS;
    bool first = !ready;
    ready = true;

    bool changed = (colorIndex != targetColor || hueF != targetHueF
                 || hueB != targetHueB || bright != targetBright);
    if (!changed && !first) return;

    targetColor = colorIndex;
    targetHueF = hueF;
    targetHueB = hueB;
    targetBright = bright;

    // First call from Teensy sync: snap to color immediately (the LED task draws it at its next frame)
    if (first) {
        outputBright = bright;
        transActive = false;
        needsRedraw = true;
        return;
    }

    beginTransition(bright);
    needsRedraw = true;
}

// Set hueF/hueB directly, bypassing beginTransition()'s snapshot crossfade.
// For callers that are already feeding smooth incremental hue steps of
// their own (e.g. Follow External Color's per-loop() easing) - retriggering
// a fresh 667ms crossfade on every tiny step would reset before ever
// finishing, making it look far *slower* than no smoothing at all. The
// BASE-color wave render (computeTargetFrame) recomputes from targetHueF/B
// fresh every frame anyway, so no transition is needed here.
void ledStripsSetHueDirect(uint8_t hueF, uint8_t hueB) {
    Verrou v;
    ready = true;
    targetColor = COLOR_BASE;
    targetHueF = hueF;
    targetHueB = hueB;
    needsRedraw = true;
}

void ledStripsSetBooped(bool booped) {
    Verrou v;
    if (booped == targetBooped) return;
    targetBooped = booped;
    beginTransition(targetBright);
    needsRedraw = true;
}

void ledStripsSetFace(uint8_t face) {
    Verrou v;
    if (face == targetFace) return;
    targetFace = face;
    beginTransition(targetBright);
    needsRedraw = true;
}
