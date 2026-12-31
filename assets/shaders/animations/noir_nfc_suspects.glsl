#version 300 es
precision highp float;

// NOIR - NFC Suspects (demo)
// The Evidence Board, convention edition: the detective is investigating the protogens of Nordic Fuzzcon.
// Real polaroids of the attendees (badge pictures and fursuit photos, with their nickname written by hand),
// those without a picture yet as "unidentified" silhouettes, and a newspaper clipping. Red strings link
// the centre suspect to the others, and the outer cards to each other when they share something (a
// fursuit and its owner, the same country). Every pageTime seconds the light goes out for an instant and
// a new set of suspects is on the board. The protogen visors keep a little of their colour (photoColor).
// Boop: the flashlight snaps onto one suspect of the board on screen, circled in red (the board stays).
// Cards are built by nfc_board/build_nfc_board.py from the attendee list (local data, re-run to update).
// 2026-11-30.

uniform float iTime;
uniform vec2 iResolution;
uniform float iBoopTime;
uniform sampler2D uNoise;
uniform sampler2D uCards;      // card atlas, 8 x 8 slots (slot 63 = newspaper clipping)
uniform sampler2D uCardData;   // per card: country, owner, kind
uniform sampler2D uPages;      // per page: the 4 cards on the board

uniform vec3  filmTint;      // white = black & white, warm = sepia
uniform vec3  stringColor;   // the red string
uniform float lightSize;     // flashlight beam radius
uniform float sweepSpeed;    // how fast the beam moves from clue to clue
uniform float sweepSpeedPhase;       // ∫ sweepSpeed dt, summed by the renderer (replaces iTime * sweepSpeed: a change of sweepSpeed never jumps)
uniform float ambient;       // light outside the beam
uniform float filmDamage;    // grain, flicker
uniform float pageTime;      // seconds between two sets of suspects
uniform float photoColor;    // colour kept in the photos (0 = black & white)

in vec2 v_fragCoord;
out vec4 fragColor;

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
float vnoise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return texture(uNoise, (i + u + 0.5) / 256.0).r;
}
float sdBox(vec2 p, vec2 b) {
    vec2 d = abs(p) - b;
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}
float sdRoundBox(vec2 p, vec2 b, float r) { return sdBox(p, b - r) - r; }
float sdSeg(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a, ba = b - a;
    return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float fill(float d, float aa) { return smoothstep(aa, -aa, d); }

// ---------------------------------------------------------------- the clues (positions, tilt, half size)
const int N = 5;
const vec2  IPOS[5]  = vec2[5](vec2(0.0, 0.015), vec2(-0.215, 0.16), vec2(0.215, 0.17), vec2(-0.2, -0.18), vec2(0.21, -0.17));
const float ITILT[5] = float[5](-0.05, 0.13, -0.11, -0.07, 0.16);
const vec2  IHALF[5] = vec2[5](vec2(0.1, 0.125), vec2(0.08, 0.1), vec2(0.08, 0.1), vec2(0.08, 0.1), vec2(0.08, 0.1));
vec2 itemPos(int i) { return IPOS[i]; }
float itemTilt(int i) { return ITILT[i]; }
vec2 itemHalf(int i) { return IHALF[i]; }
vec2 pinPos(int i) { return IPOS[i] + rot(ITILT[i]) * vec2(0.0, IHALF[i].y - 0.012); }

// distance to a red string from A to B, sagging (quadratic curve with control point M = middle + sag).
// The sag is small next to the length, so the distance is the gap to the curve measured across the chord.
float stringDist(vec2 p, vec2 A, vec2 B, vec2 sag) {
    vec2 ab = B - A;
    float L = length(ab);
    vec2 dir = ab / L;
    vec2 ap = p - A;
    float along0 = dot(ap, dir);
    vec2 nrm = vec2(-dir.y, dir.x);
    float h = dot(sag, nrm);
    float across0 = dot(ap, nrm);
    if (abs(across0 - h * 0.5) > 0.05) return 1.0;              // far from this string
    float u = clamp(along0 / L, 0.0, 1.0);
    float off = 2.0 * u * (1.0 - u) * h;
    float slope = (2.0 - 4.0 * u) * h / L;
    float across = (across0 - off) * inversesqrt(1.0 + slope * slope);
    float along = max(max(-along0, along0 - L), 0.0);
    return length(vec2(across, along));
}

// a card from the atlas: slot s, uv in 0..1 inside the card (y up)
vec3 cardTex(int s, vec2 uv) {
    float col = float(s % 8), row = float(s / 8);
    return texture(uCards, vec2((col + uv.x) / 8.0, 1.0 - (row + 1.0 - uv.y) / 8.0)).rgb;
}
ivec4 cardData(int s) { return ivec4(texelFetch(uCardData, ivec2(s, 0), 0) * 255.0 + 0.5); }
bool linked(int a, int b) {
    ivec4 A = cardData(a), B = cardData(b);
    return A.g == B.g || A.r == B.r;                 // same owner (a fursuit and its badge) or same country
}

void main() {
    vec2 p = (v_fragCoord - 0.5 * iResolution.xy) / iResolution.y;
    float rScreen = length(p);
    p *= 0.74;                                   // board seen closer: the clues fill the round screen
    float aa = 1.1 / iResolution.y;
    float t = iTime;

    // ---------------------------------------------------------------- which suspects are on the board
    float bt = iBoopTime;
    float pt = max(pageTime, 3.0);
    float seed = floor(t / pt);                                       // boards change with time only
    int pages = textureSize(uPages, 0).x;
    ivec4 pg = ivec4(texelFetch(uPages, ivec2(int(mod(seed * 5.0, float(pages))), 0), 0) * 255.0 + 0.5);
    // slot of each item: centre, top left, top right, clipping, bottom right
    int SL0 = pg.r, SL1 = pg.g, SL2 = pg.b, SL4 = pg.a;
    // the light goes out for an instant when the board changes
    float ph = mod(t, pt);
    float blackout = smoothstep(0.0, 0.35, ph) * smoothstep(pt, pt - 0.25, ph);
    // boop: a suspect of the board on screen is circled (0 centre, 1, 2 or 4). Only for a boop that started
    // on this board: when the board changes, the circle goes with the old one.
    float boopStart = t - bt;
    bool boopHere = bt >= 0.0 && floor(boopStart / pt) == seed;
    int target = int(hash21(vec2(seed, floor(boopStart / 6.0))) * 4.0);
    if (target == 3) target = 4;

    // ---------------------------------------------------------------- cork board
    float cork = vnoise(p * 90.0) * 0.5 + vnoise(p * 23.0) * 0.35 + vnoise(p * 6.0) * 0.15;
    vec3 col = vec3(0.32, 0.27, 0.2) * (0.55 + 0.6 * cork);
    // old pin holes
    vec2 hc = floor(p * 28.0);
    float hole = hash21(hc) > 0.93 ? smoothstep(0.012, 0.004, length(fract(p * 28.0) - 0.5) / 28.0) : 0.0;
    col *= 1.0 - 0.5 * hole;

    // ---------------------------------------------------------------- items with shadows
    // the clues never overlap: find the one under this pixel first, then draw only that one (the drawing
    // code then exists once in the compiled shader instead of five times)
    float photoMask = 0.0;
    int hit = -1;
    float best = 0.03;                                    // the card (or its shadow) nearest to this pixel
    for (int i = 0; i < N; i++) {
        float di = sdBox(rot(-ITILT[i]) * (p - IPOS[i]), IHALF[i]);
        if (di < best) { best = di; hit = i; }
    }
    if (hit >= 0) {
        int i = hit;
        vec2 q = rot(-itemTilt(i)) * (p - itemPos(i));
        vec2 h = itemHalf(i);
        // soft drop shadow (paper slightly off the board)
        float sh = sdRoundBox(q - vec2(0.008, -0.01), h, 0.004);
        col *= 1.0 - 0.45 * smoothstep(0.02, -0.01, sh);
        float dp = sdRoundBox(q, h, 0.003);
        if (dp < aa) {
            int slot = i == 0 ? SL0 : (i == 1 ? SL1 : (i == 2 ? SL2 : (i == 3 ? 63 : SL4)));
            vec2 uv = q / h * 0.5 + 0.5;
            vec3 c = cardTex(slot, uv);
            // old paper: slightly warm, a little uneven
            c *= vec3(1.0, 0.98, 0.93) * (0.92 + 0.1 * vnoise(q * 140.0));
            // the photo part keeps some of its colour (the visors glow)
            if (i != 3 && uv.y > 0.23 && uv.x > 0.04 && uv.x < 0.96) photoMask = 1.0;
            col = mix(col, c, fill(dp, aa));
        }
    }

    // ---------------------------------------------------------------- red strings (sagging, swaying) + pins
    // pins: plain variables (a table indexed in a loop is slow on this GPU)
    vec2 P0 = pinPos(0), P1 = pinPos(1), P2 = pinPos(2), P3 = pinPos(3), P4 = pinPos(4);
    // sag of each string: downwards, swaying slowly
    #define SAG(k) vec2(0.006 * sin(t * 0.7 + k), -0.025 - 0.006 * sin(t * 0.9 + k * 2.0))
    float strand = stringDist(p, P0, P1, SAG(0.0));
    strand = min(strand, stringDist(p, P0, P2, SAG(1.0)));
    strand = min(strand, stringDist(p, P0, P3, SAG(2.0)));
    strand = min(strand, stringDist(p, P0, P4, SAG(3.0)));
    if (linked(SL1, SL2)) strand = min(strand, stringDist(p, P1, P2, SAG(4.0)));
    if (linked(SL2, SL4)) strand = min(strand, stringDist(p, P2, P4, SAG(5.0)));
    if (linked(SL1, SL4)) strand = min(strand, stringDist(p, P1, P4, SAG(6.0)));
    col *= 1.0 - 0.45 * smoothstep(0.009, 0.0, strand - 0.0045);              // the string's shadow
    col = mix(col, stringColor * 1.25, fill(strand - 0.0028, aa));
    float pinMask = 0.0;
    vec2 dv = p - P0;
    if (length(p - P1) < length(dv)) dv = p - P1;
    if (length(p - P2) < length(dv)) dv = p - P2;
    if (length(p - P3) < length(dv)) dv = p - P3;
    if (length(p - P4) < length(dv)) dv = p - P4;
    if (length(dv) < 0.03) {
        float dpin = length(dv);
        col *= 1.0 - 0.5 * smoothstep(0.016, 0.006, length(dv - vec2(0.005, -0.006)));
        float pm = fill(dpin - 0.009, aa);
        col = mix(col, stringColor * (0.7 + 0.6 * smoothstep(0.009, 0.0, length(dv - vec2(-0.003, 0.003)))), pm);
        pinMask = max(pinMask, pm);
    }

    // ---------------------------------------------------------------- boop: red circle around the suspect
    float circ = 0.0;
    float snap = 0.0;
    vec2 tpos = IPOS[0];
    float trad = 0.15;
    if (target == 1) { tpos = IPOS[1]; trad = 0.12; }
    else if (target == 2) { tpos = IPOS[2]; trad = 0.12; }
    else if (target == 4) { tpos = IPOS[4]; trad = 0.12; }
    if (boopHere && bt < 9.0) {
        snap = smoothstep(0.0, 0.35, bt) * (1.0 - smoothstep(6.0, 9.0, bt));
        vec2 q = p - tpos;
        q.x *= 1.15;
        float ang = atan(q.y, q.x);
        float drawn = clamp((bt - 0.35) / 0.8, 0.0, 1.0) * 6.6;     // drawn like a pen stroke, a full turn
        float a01 = mod(ang - 2.2, 6.2832);
        float wob = 0.012 * sin(ang * 3.0 + 1.0) + 0.01 * a01 / 6.2832;   // the end overshoots, by hand
        float ring = abs(length(q) - trad - wob);
        float on = step(a01, drawn);
        circ = fill(ring - 0.004, aa) * min(on, 1.0) * (1.0 - smoothstep(6.0, 9.0, bt));
    }

    // ---------------------------------------------------------------- flashlight
    float ts = sweepSpeedPhase;
    vec2 beam = vec2(sin(ts * 0.37) * 0.24 + sin(ts * 0.91) * 0.05, sin(ts * 0.29 + 1.3) * 0.21 + cos(ts * 0.73) * 0.04);
    beam = mix(beam, tpos, snap);
    float db = length(p - beam);
    float R = lightSize * (1.0 + 0.04 * sin(t * 1.7));
    float light = smoothstep(R, R * 0.45, db);
    light = light * 0.92 + 0.08 * smoothstep(R * 1.4, R, db);                   // soft outer halo
    float lit = (ambient + (1.0 - ambient) * light) * blackout;
    // dust in the beam
    vec2 dq = p * 60.0 + vec2(t * 0.6, -t * 0.25);
    float dust = step(0.985, hash21(floor(dq))) * smoothstep(0.35, 0.0, length(fract(dq) - 0.5)) * light;

    col = col * lit * vec3(1.05, 1.0, 0.92);
    // black & white except the red: desaturate everything that is not the string / pins / circle
    float red = max(max(fill(strand - 0.0028, aa), circ), pinMask);
    float l = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(vec3(l) * filmTint, col, max(red, photoMask * photoColor));
    col = mix(col, stringColor * (0.4 + 0.6 * lit), circ);
    col += vec3(0.5) * dust;

    // film: grain, flicker, vignette
    float fd = filmDamage;
    col *= 1.0 + (hash21(vec2(floor(t * 24.0), 7.0)) - 0.5) * 0.08 * fd;
    col += (hash21(v_fragCoord + fract(t * 24.0) * 97.0) - 0.5) * 0.07 * fd;
    col *= 1.0 - 0.45 * smoothstep(0.3, 0.5, rScreen);
    fragColor = vec4(max(col, 0.0), 1.0);
}
