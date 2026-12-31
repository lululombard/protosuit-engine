#version 300 es
precision highp float;

// NOIR - Evidence Board
// The detective's cork board, at night. Polaroids (a man in a fedora, a car, a hotel with one lit
// window, a key) and a newspaper clipping are pinned to it and tied together with red string - the only
// colour in the picture. A flashlight beam wanders from clue to clue, dust floating in it; the strings
// sway a little. Old film look (grain, flicker).
// Boop: the flashlight snaps onto the suspect and a red circle is scrawled around him.
// Proposal for ProtoMiggy (NFC crime noir theme), 2026-11-30.

uniform float iTime;
uniform vec2 iResolution;
uniform float iBoopTime;
uniform sampler2D uNoise;

uniform vec3  filmTint;      // white = black & white, warm = sepia
uniform vec3  stringColor;   // the red string
uniform float lightSize;     // flashlight beam radius
uniform float sweepSpeed;    // how fast the beam moves from clue to clue
uniform float sweepSpeedPhase;       // ∫ sweepSpeed dt, summed by the renderer (replaces iTime * sweepSpeed: a change of sweepSpeed never jumps)
uniform float ambient;       // light outside the beam
uniform float filmDamage;    // grain, flicker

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
const vec2  IPOS[5]  = vec2[5](vec2(0.0, 0.03), vec2(-0.25, 0.17), vec2(0.25, 0.19), vec2(-0.21, -0.21), vec2(0.23, -0.2));
const float ITILT[5] = float[5](-0.05, 0.13, -0.11, -0.07, 0.16);
const vec2  IHALF[5] = vec2[5](vec2(0.085, 0.1), vec2(0.07, 0.082), vec2(0.07, 0.082), vec2(0.1, 0.075), vec2(0.07, 0.082));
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

// silhouettes drawn in a photo's picture area (q in -1..1)
float picture(int i, vec2 q) {
    float d = 1e3;
    if (i == 0) {                     // man in a fedora, head and shoulders
        d = length(q - vec2(0.0, 0.05)) - 0.3;
        d = min(d, sdRoundBox(q - vec2(0.0, -0.75), vec2(0.62, 0.45), 0.3));
        d = min(d, sdRoundBox(q - vec2(0.0, 0.28), vec2(0.55, 0.05), 0.04));   // brim
        d = min(d, sdRoundBox(q - vec2(0.0, 0.45), vec2(0.3, 0.17), 0.08));    // crown
    } else if (i == 1) {              // a car, side view
        d = sdRoundBox(q - vec2(0.0, -0.2), vec2(0.8, 0.18), 0.1);
        d = min(d, sdRoundBox(q - vec2(-0.05, 0.05), vec2(0.45, 0.17), 0.12));
        d = max(d, -(length(q - vec2(-0.48, -0.38)) - 0.2));
        d = max(d, -(length(q - vec2(0.48, -0.38)) - 0.2));
        d = min(d, length(q - vec2(-0.48, -0.38)) - 0.14);
        d = min(d, length(q - vec2(0.48, -0.38)) - 0.14);
    } else if (i == 2) {              // hotel: dark block with windows (holes), one lit window handled apart
        d = sdBox(q - vec2(0.0, -0.15), vec2(0.5, 0.85));
        vec2 w = q - vec2(0.0, -0.15);
        vec2 c = clamp(floor(w / 0.25 + 0.5), vec2(-1.0, -2.0), vec2(1.0, 2.0));
        float win = sdBox(w - c * 0.25, vec2(0.06, 0.07));
        d = max(d, -win);
    } else {                          // a key
        d = abs(length(q - vec2(-0.45, 0.0)) - 0.22) - 0.08;
        d = min(d, sdBox(q - vec2(0.2, 0.0), vec2(0.45, 0.06)));
        d = min(d, sdBox(q - vec2(0.45, -0.12), vec2(0.05, 0.1)));
        d = min(d, sdBox(q - vec2(0.6, -0.1), vec2(0.04, 0.08)));
        q = rot(-0.6) * q;
    }
    return d;
}

void main() {
    vec2 p = (v_fragCoord - 0.5 * iResolution.xy) / iResolution.y;
    float rScreen = length(p);
    p *= 0.74;                                   // board seen closer: the clues fill the round screen
    float aa = 1.1 / iResolution.y;
    float t = iTime;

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
    int hit = -1;
    for (int i = 0; i < N; i++) {
        if (length(p - IPOS[i]) < length(IHALF[i]) + 0.035) { hit = i; break; }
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
            vec3 c;
            if (i == 3) {
                // newspaper clipping: yellowed paper, a headline, columns of text lines
                c = vec3(0.78, 0.74, 0.62);
                vec2 u = q / h;
                float head = sdBox(u - vec2(0.0, 0.68), vec2(0.82, 0.12));
                float lines = 0.0;
                if (u.y < 0.42 && u.y > -0.85 && abs(u.x) < 0.85 && abs(u.x) > 0.04) {
                    float row = fract(u.y * 7.0);
                    float id = floor(u.y * 7.0) + (u.x > 0.0 ? 17.0 : 0.0);
                    float len = 0.5 + 0.5 * hash21(vec2(id, 3.0));
                    float xin = u.x > 0.0 ? (u.x - 0.04) / 0.81 : (u.x + 0.85) / 0.81;
                    lines = step(0.35, row) * step(row, 0.7) * step(xin, len);
                }
                // a photo in the clipping
                float ph = sdBox(u - vec2(-0.45, -0.25), vec2(0.36, 0.5));
                c *= 1.0 - 0.75 * max(fill(head, 0.02), lines * step(0.0, ph));
                c = mix(c, vec3(0.25 + 0.2 * vnoise(u * 9.0)), fill(ph, 0.02));
            } else {
                // polaroid: white frame, bigger bottom margin, grey photo with a black silhouette
                c = vec3(0.88, 0.86, 0.82);
                vec2 pc = q - vec2(0.0, h.y * 0.12);
                vec2 ph = vec2(h.x * 0.84, h.y * 0.74);
                float dph = sdBox(pc, ph);
                vec2 u = pc / ph;
                vec3 photo = vec3(0.55 + 0.25 * u.y + 0.08 * vnoise(u * 7.0 + float(i)));
                float sil = picture(i, u);
                photo = mix(photo, vec3(0.06), fill(sil, 0.03));
                if (i == 2) {        // one lit window in the hotel
                    float lit = sdBox(u - vec2(0.25, 0.1), vec2(0.06, 0.07));
                    photo = mix(photo, vec3(1.0, 0.92, 0.7), fill(lit, 0.02));
                }
                c = mix(c, photo, fill(dph, 0.01));
                // a scribbled line on the bottom margin
                float note = sdSeg(q, vec2(-h.x * 0.6, -h.y * 0.82), vec2(h.x * 0.3, -h.y * 0.8));
                c *= 1.0 - 0.6 * fill(note - 0.0025, aa);
            }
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
    strand = min(strand, stringDist(p, P1, P3, SAG(4.0)));
    strand = min(strand, stringDist(p, P2, P4, SAG(5.0)));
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
    float bt = iBoopTime;
    float circ = 0.0;
    float snap = 0.0;
    if (bt >= 0.0 && bt < 9.0) {
        snap = smoothstep(0.0, 0.35, bt) * (1.0 - smoothstep(6.0, 9.0, bt));
        vec2 q = p - itemPos(0);
        q.x *= 0.85;
        float ang = atan(q.y, q.x);
        float drawn = clamp((bt - 0.3) / 0.8, 0.0, 1.0) * 6.6;     // drawn like a pen stroke, a full turn
        float a01 = mod(ang - 2.2, 6.2832);
        float wob = 0.012 * sin(ang * 3.0 + 1.0) + 0.01 * a01 / 6.2832;   // the end overshoots, by hand
        float ring = abs(length(q) - 0.135 - wob);
        float on = step(a01, drawn);
        circ = fill(ring - 0.004, aa) * min(on, 1.0) * (1.0 - smoothstep(6.0, 9.0, bt));
    }

    // ---------------------------------------------------------------- flashlight
    float ts = sweepSpeedPhase;
    vec2 beam = vec2(sin(ts * 0.37) * 0.24 + sin(ts * 0.91) * 0.05, sin(ts * 0.29 + 1.3) * 0.21 + cos(ts * 0.73) * 0.04);
    beam = mix(beam, itemPos(0), snap);
    float db = length(p - beam);
    float R = lightSize * (1.0 + 0.04 * sin(t * 1.7));
    float light = smoothstep(R, R * 0.45, db);
    light = light * 0.92 + 0.08 * smoothstep(R * 1.4, R, db);                   // soft outer halo
    float lit = ambient + (1.0 - ambient) * light;
    // dust in the beam
    vec2 dq = p * 60.0 + vec2(t * 0.6, -t * 0.25);
    float dust = step(0.985, hash21(floor(dq))) * smoothstep(0.35, 0.0, length(fract(dq) - 0.5)) * light;

    col = col * lit * vec3(1.05, 1.0, 0.92);
    // black & white except the red: desaturate everything that is not the string / pins / circle
    float red = max(max(fill(strand - 0.0028, aa), circ), pinMask);
    float l = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(vec3(l) * filmTint, col, red);
    col = mix(col, stringColor * (0.4 + 0.6 * lit), circ);
    col += vec3(0.5) * dust;

    // film: grain, flicker, vignette
    float fd = filmDamage;
    col *= 1.0 + (hash21(vec2(floor(t * 24.0), 7.0)) - 0.5) * 0.08 * fd;
    col += (hash21(v_fragCoord + fract(t * 24.0) * 97.0) - 0.5) * 0.07 * fd;
    col *= 1.0 - 0.45 * smoothstep(0.3, 0.5, rScreen);
    fragColor = vec4(max(col, 0.0), 1.0);
}
