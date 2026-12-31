#version 300 es
precision highp float;

// PROTO CORE — the protogen's default screen, with a little life (2026-11-30)
// The flat white hexagon turning in the middle (as in Rainbow Hex), breathing very slightly and
// glowing with the voice, surrounded by a discreet status HUD fed by the proto itself:
//   left: head temperature (ESP32 sensor), right: humidity, bottom: fan, top: the time,
//   a tick ring turning at the fan's real speed, a seconds dot ticking around the clock arc.
// Now and then: a hexagonal "scan" ping, data packets running round the ring, a satellite in orbit.
// Boop: the hexagon jumps (squash, bounce, twirl) and throws a burst of tiny hexagons.
// Too hot (above tempWarn): the temperature gauge turns orange and blinks.
// Flat graphics only. Needs the renderer uniforms iSensors / iSystem / iDate / iBoopTime.

uniform float iTime;
uniform vec2 iResolution;
uniform float iBoopTime;        // s since the last boop started (-1 = never)
uniform vec4 iSensors;          // head temperature C, humidity %, fan %, fan rpm (-1 = unknown)
uniform vec4 iSystem;           // Pi CPU %, Pi temperature C, memory %, Pi fan %
uniform vec4 iDate;             // year, month, day, seconds since midnight (local time)
uniform sampler2D iChannel0;    // audio (voice glow)

uniform vec3  hexColor;         // the hexagon (white)
uniform vec3  accentColor;      // HUD lights (baby blue)
uniform vec3  dimColor;         // HUD tracks (dark electric blue)
uniform vec3  warnColor;        // too hot
uniform float size;             // hexagon size
uniform float rotSpeed;         // hexagon rotation (turns per second)
uniform float rotSpeedPhase;         // ∫ rotSpeed dt, summed by the renderer (replaces iTime * rotSpeed: a change of rotSpeed never jumps)
uniform float hudAmount;        // 0 = only the hexagon, 1 = full HUD
uniform float tempWarn;         // head temperature (C) above which the gauge warns
uniform float audioReact;       // voice glow (0 = off)
uniform float eventRate;        // how often little things happen (1 = default)
uniform float eventRatePhase;        // ∫ eventRate dt, summed by the renderer (replaces iTime * eventRate: a change of eventRate never jumps)

in vec2 v_fragCoord;
out vec4 fragColor;

const float PI = 3.14159265359;
const float TAU = 6.28318530718;

float sdHexagon(vec2 p, float r) {
    const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
    p = abs(p);
    p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
    p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
    return length(p) * sign(p.y);
}
float hexNorm(vec2 p) {
    p = abs(p);
    return max(p.y, dot(p, vec2(0.8660254, 0.5)));
}
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float hash11(float x) {
    x = fract(x * 0.1031 + 0.37);
    x *= x + 33.33;
    x *= x + x;
    return fract(x);
}

// ---------------------------------------------------------------- 5x7 font
// 0-9 digits, 10 '.', 11 ':', 12 '%', 13 degree, 14 space, 15 T, 16 E, 17 M, 18 P, 19 H, 20 U, 21 F,
// 22 A, 23 N, 24 C, 25 '-'
const int FONT[182] = int[182](
    14, 17, 19, 21, 25, 17, 14,   4, 12, 4, 4, 4, 4, 14,   14, 17, 1, 2, 4, 8, 31,   31, 2, 4, 2, 1, 17, 14,
    2, 6, 10, 18, 31, 2, 2,       31, 16, 30, 1, 1, 17, 14,  6, 8, 16, 30, 17, 17, 14,  31, 1, 2, 4, 8, 8, 8,
    14, 17, 17, 14, 17, 17, 14,   14, 17, 17, 15, 1, 2, 12,
    0, 0, 0, 0, 0, 12, 12,        0, 12, 12, 0, 12, 12, 0,   24, 25, 2, 4, 8, 19, 3,    12, 18, 18, 12, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0,
    31, 4, 4, 4, 4, 4, 4,         31, 16, 16, 30, 16, 16, 31, 17, 27, 21, 21, 17, 17, 17, 30, 17, 17, 30, 16, 16, 16,
    17, 17, 17, 31, 17, 17, 17,   17, 17, 17, 17, 17, 17, 14, 31, 16, 16, 30, 16, 16, 16, 14, 17, 17, 31, 17, 17, 17,
    17, 25, 21, 19, 17, 17, 17,   14, 17, 16, 16, 16, 17, 14, 0, 0, 0, 31, 0, 0, 0);

float glyph5x7(int c, vec2 cp) {
    if (cp.x < 0.0 || cp.y < 0.0 || cp.x >= 5.0 || cp.y >= 7.0) return 0.0;
    int bits = FONT[c * 7 + (6 - int(cp.y))];
    return float((bits >> (4 - int(cp.x))) & 1);
}
// up to 6 characters (a.xyz then b.xyz), centred on 'center', cell = size of one font pixel
float text6(vec2 p, vec2 center, float cell, ivec3 a, ivec3 b, int len) {
    vec2 q = (p - center) / cell + vec2(float(len) * 3.0 - 0.5, 3.5);
    if (q.x < 0.0 || q.y < 0.0 || q.y >= 7.0) return 0.0;
    int i = int(q.x / 6.0);
    if (i >= len) return 0.0;
    int c = i == 0 ? a.x : (i == 1 ? a.y : (i == 2 ? a.z : (i == 3 ? b.x : (i == 4 ? b.y : b.z))));
    return glyph5x7(c, vec2(q.x - float(i) * 6.0, q.y));
}
int digit(float v, float place) { return int(mod(floor(v / place + 1e-4), 10.0)); }

// arc gauge: track + segmented fill, between centre angle ca +- hs, filling from 'from' side
vec2 arcGauge(float r, float a, float radius, float ca, float hs, float fill, float dir) {
    float d = mod(a - ca + PI, TAU) - PI;                   // angle from the arc centre
    float inArc = step(abs(d), hs);
    float band = 1.0 - smoothstep(0.006, 0.009, abs(r - radius));
    float s = clamp((dir * d + hs) / (2.0 * hs), 0.0, 1.0);  // 0..1 along the arc
    float seg = step(fract(s * 14.0), 0.78);
    float filled = step(s, fill) * seg;
    float notch = (1.0 - smoothstep(0.0, 0.012, abs(s - fill))) * (1.0 - smoothstep(0.0, 0.02, abs(r - radius)));
    return vec2(band * inArc * seg, (band * filled + notch * step(0.001, fill)) * inArc);   // (track, fill)
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / min(res.x, res.y);
    float t = iTime;
    float aa = 1.5 / min(res.x, res.y);
    float r = length(uv);
    float ang = atan(uv.y, uv.x);                                  // computed once for every ring element
    float hud = clamp(hudAmount, 0.0, 1.5);

    float temp = iSensors.x, hum = iSensors.y, fan = iSensors.z, rpm = iSensors.w;
    bool known = temp > -0.5;
    bool hot = known && temp >= tempWarn;
    float blink = hot ? step(0.5, fract(t * 1.5)) : 1.0;

    // voice level (mids)
    float voice = 0.0;
    for (int i = 60; i < 220; i += 20) voice += texelFetch(iChannel0, ivec2(i, 0), 0).x;
    voice = voice / 8.0 * audioReact;

    vec3 col = vec3(0.0);

    // ---- HUD: three gauges, clock, tick ring, orbit
    if (hud > 0.0) {
        // temperature (left, fills upward), humidity (right), fan (bottom)
        vec3 tCol = hot ? warnColor * blink : accentColor;
        if (abs(r - 0.335) < 0.03) {                                // gauges: only near their radius
        float tf = known ? clamp((temp - 10.0) / 35.0, 0.0, 1.0) : 0.0;
        vec2 gT = arcGauge(r, ang, 0.335, PI, 0.62, tf, -1.0);
        vec2 gH = arcGauge(r, ang, 0.335, 0.0, 0.62, hum > -0.5 ? hum / 100.0 : 0.0, 1.0);
        vec2 gF = arcGauge(r, ang, 0.335, -PI * 0.5, 0.42, fan > -0.5 ? fan / 100.0 : 0.0, 1.0);
        col += dimColor * (gT.x + gH.x + gF.x) * 0.55;
        col += tCol * gT.y + accentColor * (gH.y + gF.y);

        // clock arc on top: a dot ticking through the seconds
        float sec = mod(iDate.w, 60.0);
        float sa = PI * 0.5 + 0.42 - sec / 60.0 * 0.84;
        vec2 gC = arcGauge(r, ang, 0.335, PI * 0.5, 0.42, 0.0, 1.0);
        col += dimColor * gC.x * 0.4;
        col += accentColor * exp(-length(uv - 0.335 * vec2(cos(sa), sin(sa))) * 300.0) * 1.2;
        }

        // values (tiny pixel font), only evaluated in the ring where they sit
        if (r > 0.16 && r < 0.32) {
        float cell = 0.0042, lcell = 0.0027;
        float tx = 0.0;
        if (known) {
            ivec3 a = ivec3(temp >= 10.0 ? digit(temp, 10.0) : 14, digit(temp, 1.0), 10);
            ivec3 b = ivec3(digit(temp * 10.0, 1.0), 13, 14);
            tx += text6(uv, vec2(-0.255, -0.012), cell, a, b, 5) * blink;
        } else {
            tx += text6(uv, vec2(-0.255, -0.012), cell, ivec3(25, 25, 10), ivec3(25, 13, 14), 5);
        }
        float hv = clamp(hum, 0.0, 100.0);
        tx += text6(uv, vec2(0.255, -0.012), cell,
                    hum > -0.5 ? ivec3(hv >= 100.0 ? 1 : (hv >= 10.0 ? digit(hv, 10.0) : 14), hv >= 100.0 ? 0 : digit(hv, 1.0), hv >= 100.0 ? 0 : 12)
                               : ivec3(25, 25, 12),
                    ivec3(hv >= 100.0 ? 12 : 14, 14, 14), hv >= 100.0 ? 4 : 3);
        float fv = clamp(fan, 0.0, 100.0);
        tx += text6(uv, vec2(0.0, -0.262), cell,
                    fan > -0.5 ? ivec3(fv >= 100.0 ? 1 : (fv >= 10.0 ? digit(fv, 10.0) : 14), fv >= 100.0 ? 0 : digit(fv, 1.0), fv >= 100.0 ? 0 : 12)
                               : ivec3(25, 25, 12),
                    ivec3(fv >= 100.0 ? 12 : 14, 14, 14), fv >= 100.0 ? 4 : 3);
        float hh = floor(iDate.w / 3600.0), mm = floor(mod(iDate.w, 3600.0) / 60.0);
        tx += text6(uv, vec2(0.0, 0.262), cell, ivec3(digit(hh, 10.0), digit(hh, 1.0), 11), ivec3(digit(mm, 10.0), digit(mm, 1.0), 14), 5);
        // labels
        float lb = text6(uv, vec2(-0.255, 0.024), lcell, ivec3(15, 16, 17), ivec3(18, 14, 14), 4)
                 + text6(uv, vec2(0.255, 0.024), lcell, ivec3(19, 20, 17), ivec3(14, 14, 14), 3)
                 + text6(uv, vec2(0.0, -0.298), lcell, ivec3(21, 22, 23), ivec3(14, 14, 14), 3);
        col = mix(col, mix(accentColor, vec3(1.0), 0.5), tx * 0.9);
        col = mix(col, dimColor * 1.6 + accentColor * 0.15, lb);
        col = mix(col, warnColor, text6(uv, vec2(-0.255, 0.024), lcell, ivec3(15, 16, 17), ivec3(18, 14, 14), 4) * (hot ? blink : 0.0));
        }

        if (r > 0.38) {                                             // outer rings: tick ring, orbit, packets
        // tick ring, turning at the fan's real speed
        float ringA = t * (rpm > 0.0 ? rpm / 3000.0 * 0.8 : 0.15);
        float a = ang;
        float tx72 = (a - ringA) / TAU * 72.0;
        float tk = fract(tx72);
        float big = step(mod(floor(tx72), 6.0), 0.5);              // every sixth tick is longer
        float ticks = step(0.82, tk) * (1.0 - smoothstep(0.003, 0.005, abs(r - 0.405 - 0.006 * big)));
        col += dimColor * ticks * (0.6 + 0.6 * big);
        col += dimColor * (1.0 - smoothstep(0.0015, 0.003, abs(r - 0.455))) * 0.7;

        // satellite: a tiny hexagon orbiting on the outer ring
        float oa = t * 0.25;
        vec2 sp = uv - 0.455 * vec2(cos(oa), sin(oa));
        col = mix(col, accentColor, smoothstep(aa, -aa, sdHexagon(rot(t) * sp, 0.009)));
        col += accentColor * exp(-length(sp) * 120.0) * 0.4;

        // data packets running round the ring (now and then)
        for (int k = 0; k < 2; k++) {
            float per = 6.0 / max(eventRate, 0.05);
            float cy = eventRatePhase / 6.0 + float(k) * 2.7 / per;   // cycles (per = 6 / eventRate)
            float n = floor(cy);
            float ph = fract(cy);
            if (hash11(n * 3.1 + float(k)) > 0.45 && ph < 0.45) {
                float pa = hash11(n + 7.0 + float(k)) * TAU + (ph / 0.45) * PI * (k == 0 ? 1.0 : -1.0);
                float dd = abs(mod(a - pa + PI, TAU) - PI) * 0.43;
                float pk = exp(-dd * 90.0) * (1.0 - smoothstep(0.004, 0.008, abs(r - 0.43)));
                col += mix(accentColor, vec3(1.0), 0.5) * pk * (1.0 - ph / 0.45) * 1.5;
            }
        }
        }
        col *= hud;
    }

    // ---- scan ping: a hexagonal wave leaving the core now and then
    float pper = 14.0 / max(eventRate, 0.05);
    float pn = floor(eventRatePhase / 14.0), pph = fract(eventRatePhase / 14.0) * pper;
    if (hash11(pn + 31.0) > 0.3 && pph < 2.2) {
        vec2 pp = rot(rotSpeedPhase * TAU) * uv;
        float ring = abs(hexNorm(pp) - (size * 0.95 + pph * 0.2));
        col += accentColor * exp(-ring * 260.0) * (1.0 - pph / 2.2) * 0.8;
    }

    // ---- the core hexagon: breathing, voice glow, boop jump
    float bt = iBoopTime;
    float bA = (bt >= 0.0 && bt < 1.4) ? 1.0 : 0.0;
    float bounce = bA * exp(-bt * 5.0) * sin(bt * 24.0);
    float twirl = bA * (1.0 - exp(-bt * 6.0)) * (PI / 3.0);                   // one sixth of a turn, looks like a twirl
    float breathe = 1.0 + 0.015 * sin(t * 1.3);
    vec2 hp = rot(0.5236 + rotSpeedPhase * TAU + twirl) * uv;
    hp /= vec2(1.0 + 0.22 * bounce, 1.0 - 0.22 * bounce) * breathe * (1.0 + 0.06 * voice);
    float d = sdHexagon(hp, size);
    float mask = smoothstep(aa, -aa, d);
    float od = max(d, 0.0);
    vec3 glowCol = hot ? mix(accentColor, warnColor, 0.6 * blink) : accentColor;
    col += glowCol * (exp(-od * 40.0) * (0.12 + 0.5 * voice) + exp(-od * 12.0) * 0.05);
    col = mix(col, hexColor, mask);

    // boop burst: tiny hexagons flying out (only the nearest one is evaluated)
    if (bA > 0.0 && bt < 1.1) {
        float k = floor(atan(uv.y, uv.x) / (PI / 3.0) + 0.5);
        float ang = k * PI / 3.0 + 0.3;
        vec2 c = vec2(cos(ang), sin(ang)) * (size * 1.1 + bt * 0.28);
        float s = 0.022 * (1.0 - bt / 1.1);
        float dh = sdHexagon(rot(bt * 6.0) * (uv - c), s);
        col = mix(col, mix(hexColor, accentColor, 0.4), smoothstep(aa, -aa, dh));
    }

    fragColor = vec4(col, 1.0);
}
