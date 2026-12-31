#version 300 es
precision highp float;

// Absolute Solver (v2, 2026-11-30) — Murder Drones
// The Solver's glyphs as the show draws them: flat icons that glow by themselves (white-hot strokes,
// halo in the host's colour), over drifting holographic code. Cycles through the four glyphs
// (Translate, Scale, Rotate, Edit) with a teleport glitch between them: afterimages in the host's
// colour, jitter, displaced slices. Host colour: Uzi = purple, Cyn = yellow-orange.
// BOOP = POSSESSION: the colour flickers between the two hosts like Uzi's eyes, the screen goes black
// with Cyn's "MISS ME?", then the other host takes over and a [NULL] (black disc, glowing rim) opens
// in the middle of the glyph.
// References: Shader-Propositions/ameliorations/references_absolute_solver/

// @events - this shader reports what happens in the invisible bottom-left corner pixel of its image
// (read by the renderer, published on protogen/fins/renderer/status/events, used by the scene director):
//   R = glitch intensity 0..1, G = host 0 (Uzi) .. 1 (Cyn), B = event / 3 (0 none, 1 flicker, 2 MISS ME?, 3 [NULL])
uniform float iTime;
uniform vec2 iResolution;
uniform float iBoop;            // 0..1, boop state (smoothed by the renderer)
uniform float iBoopTime;        // seconds since the last boop STARTED (keeps counting), -1 = never booped

uniform vec3  uziColor;         // Uzi's purple
uniform vec3  cynColor;         // Cyn's yellow-orange
uniform float host;             // 0 = Uzi, 1 = Cyn (the boop switches to the other one)
uniform float glyphCycle;       // seconds per glyph (0 = Translate only)
uniform float glyphCycleCycles;      // ∫ dt / glyphCycle, summed by the renderer (replaces iTime / glyphCycle: a change of glyphCycle never jumps)
uniform float fixedGlyph;       // -1 = cycle through the glyphs, 0..3 = always Translate / Scale / Rotate / Edit
uniform float glitchIntensity;  // strength of the teleport glitches
uniform float glitchRate;       // how often they happen
uniform float glitchRatePhase;       // ∫ glitchRate dt, summed by the renderer (replaces iTime * glitchRate: a change of glitchRate never jumps)
uniform float rotationSpeed;    // glyph rotation (rad/s, 0 = still)
uniform float rotationSpeedPhase;    // ∫ rotationSpeed dt, summed by the renderer (replaces iTime * rotationSpeed: a change of rotationSpeed never jumps)
uniform float codeAmount;       // holographic code in the background
uniform float glyphSize;        // radius of the glyph on screen
uniform float nullOnBoop;       // 1 = a [NULL] opens on boop
uniform float boopMode;         // 0 = full sequence (MISS ME? then [NULL]), 1 = one of the two at random

in vec2 v_fragCoord;
out vec4 fragColor;

const float PI  = 3.14159265359;
const float TAU = 6.28318530718;

float hash11(float x) {               // arithmetic hash (no sin: called a lot by the jerky animations)
    x = fract(x * 0.1031 + 0.37);
    x *= x + 33.33;
    x *= x + x;
    return fract(x);
}
float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float smin(float a, float b, float k) {
    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
}
// pointy-top hexagon "radius" (apothem units)
float hexD(vec2 p) {
    p = abs(p);
    return max(dot(p, vec2(0.5, 0.8660254)), p.x);
}
float sdTriangle(vec2 p, vec2 p0, vec2 p1, vec2 p2) {
    vec2 e0 = p1 - p0, e1 = p2 - p1, e2 = p0 - p2;
    vec2 v0 = p - p0, v1 = p - p1, v2 = p - p2;
    vec2 pq0 = v0 - e0 * clamp(dot(v0, e0) / dot(e0, e0), 0.0, 1.0);
    vec2 pq1 = v1 - e1 * clamp(dot(v1, e1) / dot(e1, e1), 0.0, 1.0);
    vec2 pq2 = v2 - e2 * clamp(dot(v2, e2) / dot(e2, e2), 0.0, 1.0);
    float s = sign(e0.x * e2.y - e0.y * e2.x);
    vec2 d = min(min(vec2(dot(pq0, pq0), s * (v0.x * e0.y - v0.y * e0.x)),
                     vec2(dot(pq1, pq1), s * (v1.x * e1.y - v1.y * e1.x))),
                     vec2(dot(pq2, pq2), s * (v2.x * e2.y - v2.y * e2.x)));
    return -sqrt(d.x) * sign(d.y);
}
// isosceles triangle, tip at the origin, base at y = q.y (iq) - cheaper than the general triangle
float sdTriIso(vec2 p, vec2 q) {
    p.x = abs(p.x);
    vec2 a = p - q * clamp(dot(p, q) / dot(q, q), 0.0, 1.0);
    vec2 b = p - q * vec2(clamp(p.x / q.x, 0.0, 1.0), 1.0);
    float s = -sign(q.y);
    vec2 d = min(vec2(dot(a, a), s * (p.x * q.y - p.y * q.x)), vec2(dot(b, b), s * (p.y - q.y)));
    return -sqrt(d.x) * sign(d.y);
}
float sdEllipse(vec2 p, vec2 ab) {           // good approximation (iq)
    float k0 = length(p / ab);
    float k1 = length(p / (ab * ab));
    return k0 * (k0 - 1.0) / max(k1, 1e-5);
}

// ---------------------------------------------------------------- the glyphs (unit: glyph radius = 1)
// hollow hexagon ring + filled inner hexagon
float hexRing(vec2 p, float ro, float ri) { return abs(hexD(p) - 0.5 * (ro + ri)) - 0.5 * (ro - ri); }

// a stem along +y, flared at both ends
float stem(vec2 q, float y0, float y1, float w0, float wm, float w1) {
    float t = clamp((q.y - y0) / (y1 - y0), 0.0, 1.0);
    float w = wm + (w0 - wm) * exp(-t * 9.0) + (w1 - wm) * exp(-(1.0 - t) * 12.0);
    return max(abs(q.x) - w, max(y0 - q.y, q.y - y1));
}

// Each glyph moves the way its name says (all of them stay centred on the screen) - but like the
// Solver: in jerks, out of sync, sometimes backwards, stuttering. gT = the (stuttering) glyph clock.
float gT;

// "snap": holds a random value, then every 1/rate s jumps to a new one with a fast ease and a small
// overshoot (0..1 range, seed separates the different moving parts)
float snap(float t, float rate, float seed) {
    float n = floor(t * rate + seed * 0.618);
    float f = fract(t * rate + seed * 0.618);
    float a = hash11(n * 1.37 + seed), b = hash11((n + 1.0) * 1.37 + seed);
    float k = clamp(f * 5.0, 0.0, 1.0);
    float e = 1.0 - pow(1.0 - k, 3.0) + 0.3 * sin(k * PI) * (1.0 - k * 0.5);
    return mix(a, b, e);
}

// TRANSLATE: slow spin, the arrowheads slide out along their arms and come back (a push)
float glyphTranslate(vec2 p) {
    float T = gT;
    p = rot(T * 0.2 + 2.2 * snap(T, 0.6, 1.0)) * p;          // drifts round, then suddenly snaps to a new angle
    float push = 0.06 * snap(T, 1.4, 5.0);
    float ring = hexRing(p, 0.255, 0.212);
    float inner = hexD(p) - 0.182;
    float arms = 1e9;
    for (int k = 0; k < 3; k++) {
        vec2 q = rot(float(k) * TAU / 3.0) * p;
        float pk = push * (0.4 + 1.2 * snap(T, 2.1, 9.0 + float(k)));            // each arm pushes on its own
        q.x += 0.12 * (snap(T, 1.7, 20.0 + float(k)) - 0.5) * q.y;              // and twitches (small shear)
        float s = stem(q, 0.26, 0.69 + pk, 0.06, 0.021, 0.032);
        vec2 hq = vec2(q.x, 1.0 + pk - q.y);                                      // arrowhead: tip at 1 + pk
        float h = sdTriIso(hq, vec2(0.135, 0.335)) - 0.014;
        arms = min(arms, smin(s, h, 0.035));
    }
    float gap = max(hexD(p) - 0.212, 0.182 - hexD(p));        // the hollow between ring and inner hexagon
    return min(max(smin(ring, arms, 0.03), -gap), inner);
}

// SCALE: breathes - the whole glyph grows and shrinks, the end hexagons move out while growing
float glyphScale(vec2 p) {
    float T = gT;
    float b = 2.0 * snap(T, 1.1, 7.0) - 1.0;                 // sudden size changes instead of a calm breath
    float g = 1.0 + 0.045 * b;
    p /= g;
    float ring = hexRing(p, 0.255, 0.212);
    float inner = hexD(p) - 0.182;
    float arms = 1e9;
    for (int k = 0; k < 3; k++) {
        vec2 q = rot(float(k) * TAU / 3.0) * p;
        float bk = 2.0 * snap(T, 1.6, 30.0 + float(k) * 3.0) - 1.0;           // each end hexagon on its own
        float endPos = 0.84 + 0.05 * bk;
        float es = 1.0 + 0.16 * bk;
        float s = stem(q, 0.26, endPos - 0.14 * es + 0.005, 0.06, 0.02, 0.035);   // stops at the end hexagon
        vec2 e = (q - vec2(0.0, endPos)) / es;
        float endRing = hexRing(e, 0.14, 0.108) * es;
        float endIn = (hexD(e) - 0.082) * es;
        float endGap = max(hexD(e) - 0.108, 0.082 - hexD(e)) * es;               // its hollow stays hollow
        arms = min(arms, min(max(smin(s, endRing, 0.02), -endGap), endIn));
    }
    float gap = max(hexD(p) - 0.212, 0.182 - hexD(p));
    return min(max(smin(ring, arms, 0.03), -gap), inner) * g;
}

// ROTATE: the two ellipses turn in opposite directions, the hexagon turns slowly,
// the crown of dots turns the other way
float glyphRotate(vec2 p) {
    float T = gT;
    vec2 ph = rot(T * 0.25 - 1.5 * snap(T, 0.8, 41.0)) * p;
    float d = min(hexRing(ph, 0.2, 0.165), hexD(ph) - 0.14);
    // the ellipses whirl, each with its own jerky will (sometimes against each other, sometimes together)
    d = min(d, abs(sdEllipse(rot(0.62 + T * 0.45 + 3.0 * snap(T, 0.9, 43.0)) * p, vec2(0.66, 0.29))) - 0.013);
    d = min(d, abs(sdEllipse(rot(-0.62 - T * 0.45 - 3.0 * snap(T, 0.7, 47.0)) * p, vec2(0.66, 0.29))) - 0.013);
    float r = length(p);
    d = min(d, abs(r - 0.775) - 0.012);
    d = min(d, abs(r - 0.85) - 0.038);
    d = min(d, abs(r - 0.92) - 0.009);
    // columns of three dots around the edge
    float n = 64.0;
    float cf = fract(atan(p.y, p.x) / TAU + 0.5 + T * 0.025 - 0.2 * snap(T, 0.5, 53.0)) * n;
    float cell = floor(cf);
    float along = (fract(cf) - 0.5) * TAU / n * r;
    if (hash21(vec2(cell, 3.0)) > 0.12) {
        for (int j = 0; j < 3; j++) {
            float rj = 0.955 + 0.032 * float(j);
            d = min(d, length(vec2(along, r - rj)) - 0.0095);
        }
    }
    return d;
}

// EDIT: the filled segments of the ring slide around and change length (a gauge being edited),
// the binary crown scrolls and its digits change
float glyphEdit(vec2 p) {
    float T = gT;
    float d = min(hexRing(p, 0.3, 0.252), hexD(p) - 0.215);
    float r = length(p);
    float a01 = fract(atan(p.y, p.x) / TAU + 1.0);          // 0 at +x, counter-clockwise
    float aS = fract(a01 - T * 0.04 - 0.35 * snap(T, 0.7, 61.0));   // segments and dividers lurch around
    d = min(d, abs(r - 0.6) - 0.012);
    d = min(d, abs(r - 0.635) - 0.006);
    // band 0.66..0.9: outlines, a few dividers, two filled segments
    float band = max(r - 0.9, 0.66 - r);
    d = min(d, abs(r - 0.665) - 0.007);
    d = min(d, abs(r - 0.895) - 0.007);
    float end1 = 0.4 + 0.18 * snap(T, 1.3, 63.0);                   // the gauge jumps
    float end2 = 0.66 + 0.1 * snap(T, 1.9, 67.0);
    float seg1 = max(band, max(0.27 - aS, aS - end1) * TAU * r);
    float seg2 = max(band, max(0.625 - aS, aS - end2) * TAU * r);
    d = min(d, min(seg1, seg2));
    for (int k = 0; k < 4; k++) {
        float ad = k == 0 ? 0.0 : (k == 1 ? 0.125 : (k == 2 ? 0.5 : 0.875));
        float da = abs(fract(aS - ad + 0.5) - 0.5) * TAU * r;
        d = min(d, max(da - 0.006, band));
    }
    d = min(d, abs(r - 0.935) - 0.006);
    // ring of binary digits: short and long dashes, scrolling the other way, digits changing
    float n = 200.0;
    float aB = fract(a01 + T * 0.025 + 0.1 * snap(T, 1.2, 71.0));
    float cell = floor(aB * n);
    float along = (fract(aB * n) - 0.5) * TAU * r / n;
    float w = hash21(vec2(cell, 9.0 + floor(T * 7.0 + hash21(vec2(cell, 2.0)) * 3.0))) > 0.5 ? 0.0022 : 0.0012;
    d = min(d, max(abs(along) - w, abs(r - 0.972) - 0.011));
    return d;
}

float glyph(vec2 p, float gi) {
    if (gi < 0.5) return glyphTranslate(p);
    if (gi < 1.5) return glyphScale(p);
    if (gi < 2.5) return glyphRotate(p);
    return glyphEdit(p);
}

// ---------------------------------------------------------------- holographic code lines
float codeLines(vec2 uv, float t) {
    float rowH = 0.028;
    float row = floor(uv.y / rowH);
    float ry = fract(uv.y / rowH) - 0.5;
    float rh = hash21(vec2(row, 7.0));
    float x = uv.x + t * 0.015 * (rh - 0.5) + rh * 10.0;
    float cellW = 0.016;
    float cell = floor(x / cellW);
    float cx = fract(x / cellW);
    float word = step(0.3, hash21(vec2(floor(cell / 5.0), row)));                 // gaps between words
    float ch = step(abs(ry), 0.2) * step(0.15, cx) * step(cx, 0.85) * word * step(0.25, hash21(vec2(cell, row)));
    vec2 bid = vec2(floor(row / 6.0), floor((uv.x + 0.6) * 3.0));                           // text blocks...
    float bt = t * 0.25 + hash21(bid + 5.0) * 4.0;                                         // ...each with its own clock
    float block = step(0.35, hash21(bid + floor(bt))) * smoothstep(0.0, 0.15, fract(bt)) * smoothstep(1.0, 0.85, fract(bt));
    float flick = 0.55 + 0.45 * step(0.35, hash21(vec2(row, floor(t * 6.0))));
    return ch * block * flick;
}

// ---------------------------------------------------------------- tiny 5x7 font: "[NULL]" and "MISS ME?"
const int FONT[77] = int[77](
    14, 8, 8, 8, 8, 8, 14,          // 0  [
    17, 25, 21, 19, 17, 17, 17,     // 1  N
    17, 17, 17, 17, 17, 17, 14,     // 2  U
    16, 16, 16, 16, 16, 16, 31,     // 3  L
    14, 2, 2, 2, 2, 2, 14,          // 4  ]
    17, 27, 21, 21, 17, 17, 17,     // 5  M
    14, 4, 4, 4, 4, 4, 14,          // 6  I
    15, 16, 16, 14, 1, 1, 30,       // 7  S
    31, 16, 16, 30, 16, 16, 31,     // 8  E
    14, 17, 1, 2, 4, 0, 4,          // 9  ?
    0, 0, 0, 0, 0, 0, 0);           // 10 space
const int TXT_NULL[6] = int[6](0, 1, 2, 3, 3, 4);
const int TXT_MISS[8] = int[8](5, 6, 7, 7, 10, 5, 8, 9);
// p in pixel-cell units, text origin bottom-left; which: 0 = "[NULL]", 1 = "MISS ME?"
float textLine(vec2 p, int which) {
    int len = which == 0 ? 6 : 8;
    if (p.x < 0.0 || p.y < 0.0 || p.y >= 7.0 || p.x >= float(len * 6)) return 0.0;
    int ci = int(p.x) / 6;
    int cx = int(p.x) - ci * 6;
    if (cx >= 5) return 0.0;
    int chr = which == 0 ? TXT_NULL[ci] : TXT_MISS[ci];
    int bits = FONT[chr * 7 + (6 - int(p.y))];
    return float((bits >> (4 - cx)) & 1);
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / min(res.x, res.y);
    float t = iTime;
    float aa = 1.5 / min(res.x, res.y);
    float frame = floor(t * 30.0);

    // ---- host colour, possession on boop: flicker between the hosts, then the other one
    // Possession, triggered by the boop and played to the end even if the boop is short (2-3 s):
    //   full sequence: 0-0.4 s flicker | 0.4-1.7 s "MISS ME?" on black | 1.7-4.4 s Cyn + [NULL] | 4.4-5 s back
    //   random mode:   0-0.4 s flicker, then EITHER "MISS ME?" (0.4-2.2 s) OR Cyn + [NULL] (0.4-3.6 s)
    float bt = iBoopTime;
    bool  seqOn = bt >= 0.0 && bt < 5.0;
    float pick = hash11(floor(t - bt) + 91.0);                 // per-boop random choice (boop start time)
    bool  rnd = boopMode > 0.5;
    float missA = rnd ? (pick < 0.5 ? 0.4 : 99.0) : 0.4;
    float missB = rnd ? 2.2 : 1.7;
    float cynA  = rnd ? (pick < 0.5 ? 99.0 : 0.4) : 1.7;
    float cynB  = rnd ? 3.6 : 4.4;
    float end   = rnd ? (pick < 0.5 ? 2.2 : 3.6) : 4.4;
    bool  flick = seqOn && (bt < 0.4 || (bt >= end && bt < end + 0.6));
    float cynAmt = seqOn ? smoothstep(cynA, cynA + 0.15, bt) * (1.0 - smoothstep(cynB - 0.1, cynB, bt)) : 0.0;
    float sel = flick ? step(0.5, hash11(frame + 11.0)) : mix(host, 1.0 - host, cynAmt);   // like Uzi's eyes
    // the other host tries to break through now and then: a few frames in its colour, then back
    float breakThrough = step(0.965, hash11(floor(t * 9.0) + 101.0)) * step(0.01, glitchIntensity);
    if (!seqOn && breakThrough > 0.5) sel = 1.0 - host;
    vec3 hostCol = mix(uziColor, cynColor, clamp(sel, 0.0, 1.0));
    vec3 otherCol = mix(uziColor, cynColor, clamp(1.0 - sel, 0.0, 1.0));
    float nullAmt = seqOn ? smoothstep(cynA, cynA + 0.5, bt) * (1.0 - smoothstep(cynB - 0.4, cynB, bt)) : 0.0;
    bool  booped = seqOn;                                      // used by the glitch burst below
    bool  evPix = v_fragCoord.x < 1.0 && v_fragCoord.y < 1.0;  // the event pixel (corner, never visible)

    if (seqOn && bt >= missA && bt < missB) {
        if (evPix) { fragColor = vec4(0.0, 1.0, 2.0 / 3.0, 1.0); return; }   // event: MISS ME? (Cyn speaking)
        // the screen goes black, only Cyn's line, glitching a little
        vec2 tuv = uv;
        if (hash11(frame + 31.0) > 0.8) tuv.x += (hash11(frame + 32.0) - 0.5) * 0.03;
        float cell = 0.0095;
        float txt = textLine((tuv - vec2(-24.0 * cell, -3.5 * cell)) / cell, 1);
        float on = step(0.12, hash11(frame + 33.0)) * smoothstep(missA, missA + 0.12, bt) * smoothstep(missB, missB - 0.12, bt);
        vec2 bd = abs(uv) - vec2(24.0 * cell, 3.5 * cell);
        vec3 c = cynColor * exp(-length(max(bd, 0.0)) * 45.0) * 0.18 * on;
        c = mix(c, mix(cynColor, vec3(1.0, 0.95, 0.8), 0.45), txt * on);
        fragColor = vec4(c, 1.0);
        return;
    }

    // ---- which glyph, and the teleport glitch between glyphs
    float gi = 0.0, prevGi = 0.0, sinceSwitch = 99.0;
    if (fixedGlyph >= 0.0) {
        gi = clamp(floor(fixedGlyph + 0.5), 0.0, 3.0);
        prevGi = gi;
    } else if (glyphCycle > 0.0) {
        float n = floor(glyphCycleCycles);
        gi = mod(n, 4.0);
        prevGi = mod(n - 1.0, 4.0);
        sinceSwitch = (glyphCycleCycles - n) * glyphCycle;
    }
    float teleport = 1.0 - smoothstep(0.0, 0.45, sinceSwitch);

    // random glitch bursts
    float gs = glitchRatePhase * 0.25;
    float burst = step(0.55, hash11(floor(gs) + 3.0)) * step(fract(gs), 0.1);
    burst = clamp(max(burst, teleport) * glitchIntensity + (flick ? 1.0 : 0.0), 0.0, 1.0);
    // a colour break-through never comes alone: it always brings a glitch with it
    if (!seqOn && breakThrough > 0.5) burst = max(burst, 0.85);
    if (evPix) {
        float ev = flick ? 1.0 : (nullAmt > 0.3 ? 3.0 : 0.0);
        fragColor = vec4(burst, clamp(sel, 0.0, 1.0), ev / 3.0, 1.0);
        return;
    }

    vec2 jitter = vec2(0.0);
    vec2 guv = uv;
    float shownGi = gi;
    if (burst > 0.0) {
        jitter = (vec2(hash11(frame), hash11(frame + 5.0)) - 0.5) * 0.06 * burst;
        float band = floor(uv.y * 16.0 + hash11(frame + 2.0) * 16.0);
        if (hash21(vec2(band, frame)) > 0.72) {                      // displaced slices...
            guv.x += (hash21(vec2(band + 3.0, frame)) - 0.5) * 0.09 * burst;
            if (hash21(vec2(band + 7.0, frame)) > 0.55) hostCol = otherCol;   // ...some in the other host's colour
        }
        if (teleport > 0.0 && hash11(frame + 9.0) < teleport * 0.7) shownGi = prevGi;   // flicker between glyphs
    }

    float S = glyphSize;
    // the glyph's own clock stutters now and then (drops to 12 fps, like a struggling program)
    gT = hash11(floor(t * 1.5) + 77.0) > 0.65 ? floor(t * 12.0) / 12.0 : t;
    // brief warps of the glyph's matter
    float warpAmt = step(0.8, hash11(floor(t * 2.3) + 81.0)) * step(fract(t * 2.3), 0.35);
    if (warpAmt > 0.0) {
        float ph = t * 24.0;
        guv += vec2(sin(guv.y * 38.0 + ph), cos(guv.x * 31.0 - ph * 0.8)) * 0.007 * warpAmt;
    }
    // Translate drifts a little on the spot (stays on screen)
    vec2 drift = shownGi < 0.5 ? vec2(sin(t * 0.37), sin(t * 0.29 + 1.0)) * 0.014 : vec2(0.0);
    jitter += drift;
    mat2 R = rot(rotationSpeedPhase);

    // ---- background: dark tint, holographic code, horizontal light streak
    vec3 col = hostCol * 0.025;
    col += hostCol * codeLines(uv + jitter * 0.3, t) * 0.18 * codeAmount * (1.0 + burst);
    col += hostCol * exp(-abs(uv.y) * 35.0) * 0.07 + vec3(1.0) * exp(-abs(uv.y) * 250.0) * 0.04;

    // afterimages of the teleport, in the host colour (only during glitches)
    if (burst > 0.05) {
        for (int k = 1; k <= 2; k++) {
            vec2 ap = R * (guv - jitter * (1.0 + 2.5 * float(k))) / S;
            float ad = glyph(ap, k == 1 ? shownGi : prevGi) * S;
            col += hostCol * smoothstep(aa, -aa, ad) * burst * (0.45 / float(k));
        }
    }

    // ---- the glyph: white-hot strokes, halo in the host colour
    float d = glyph(R * (guv - jitter) / S, shownGi) * S;
    float fill = smoothstep(aa, -aa, d);
    float od = max(d, 0.0);
    vec3 core = mix(hostCol, vec3(1.0), 0.72);
    col = mix(col, core, fill * 0.96);
    col += hostCol * (exp(-od * 60.0) * 0.55 + exp(-od * 14.0) * 0.2) * (1.0 - fill);

    // ---- [NULL] opening on boop
    if (nullOnBoop > 0.5 && nullAmt > 0.02) {
        float nr = 0.17 * smoothstep(0.0, 1.0, nullAmt);
        float r = length(uv);
        col = mix(col, vec3(0.0), smoothstep(nr + aa, nr - aa, r));
        float rim = abs(r - nr);
        vec3 rimCol = mix(cynColor, vec3(1.0, 0.95, 0.8), 0.35);
        col += rimCol * (exp(-rim * 260.0) * 1.2 + exp(-rim * 35.0) * 0.3) * smoothstep(0.0, 0.3, nullAmt);
        col += rimCol * exp(-abs(uv.y) * 300.0) * exp(-abs(uv.x) * 6.0) * 0.4 * nullAmt;   // flare
        float cell = 0.0042;
        float txt = textLine((uv - vec2(-18.0 * cell, -3.5 * cell)) / cell, 0);
        col = mix(col, vec3(1.0, 0.93, 0.75), txt * smoothstep(0.6, 1.0, nullAmt));
    }

    col *= smoothstep(0.5, 0.485, length(uv));
    fragColor = vec4(col, 1.0);
}
