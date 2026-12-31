#version 300 es
precision highp float;

// RAVE - Laser Show v2 (2026-11-30: v1 was too empty, two thin fans over a black screen)
// A real show in the haze, cycling through four looks (crossfaded, one every ~7.5 s):
//   1. crossing fans: emitters behind the crowd and on the rig above, beams sweeping through each other
//   2. rig: a row of heads on the truss firing down into the crowd, chasing left-right
//   3. tunnel: a rotating cone of beams seen from inside, the ring breathing on the kick
//   4. liquid sky: a laser sheet just above the heads, rippling, with scan beams through it
// The haze glows with the colour of the lasers, beams light up where they cross, the truss and the crowd
// are silhouettes. The bass drives the power, strong kicks strobe; without music (or audioReact = 0) a
// built-in 126 BPM pulse keeps the show going. Same uniforms as v1.

uniform float iTime;
uniform vec2 iResolution;
uniform sampler2D uNoise;
uniform sampler2D iChannel0;   // audio: row 0 = spectrum (log scale), row 1 = waveform

uniform vec3  laserColor;      // fixed laser colour (used when rainbowMix = 0)
uniform float rainbowMix;      // 0 = fixed colour, 1 = cycling rainbow
uniform float beamCount;       // beams per emitter (1..9)
uniform float sweepSpeed;      // beam sweep speed
uniform float sweepSpeedPhase;       // ∫ sweepSpeed dt, summed by the renderer (replaces iTime * sweepSpeed: a change of sweepSpeed never jumps)
uniform float hazeAmount;      // smoke in the air
uniform float audioReact;      // 0 = ignore the music (built-in pulse)
uniform float crowdAmount;     // 0 = no crowd silhouette

in vec2 v_fragCoord;
out vec4 fragColor;

const float PI = 3.14159265;
const float LOOK = 7.5;        // seconds per look
const float TRUSS = 0.40;      // height of the rig

float hash11(float x) { return fract(sin(x * 127.1) * 43758.5453); }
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
float band(int a, int b, int step_) {
    float s = 0.0, n = 0.0;
    for (int i = a; i < b; i += step_) { s += texelFetch(iChannel0, ivec2(i, 0), 0).x; n += 1.0; }
    return s / n;
}
vec3 hue(float h) {
    return clamp(abs(fract(h + vec3(0.0, 2.0, 1.0) / 3.0) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
}
float sdSeg(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a, ba = b - a;
    return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}

float gHaze, gPower, gWidth;
float gHits;                    // how many beams light this pixel (crossings glow)

vec3 lcol(float h) { return mix(laserColor, hue(h), rainbowMix); }

// a fan of n beams from E: first beam at angle a0 (0 = up, PI = down), da between beams
vec3 fan(vec2 uv, vec2 E, float a0, float da, float n, float h0) {
    vec2 d = uv - E;
    float dist = length(d);
    vec3 c = vec3(0.0);
    vec2 bd = vec2(sin(a0), cos(a0));
    mat2 rot = mat2(cos(da), -sin(da), sin(da), cos(da));
    for (int i = 0; i < 9; i++) {
        float fi = float(i);
        if (fi >= n) break;
        vec2 dir = bd;
        bd = rot * bd;
        float along = dot(d, dir);
        if (along <= 0.0) continue;
        float perp = abs(d.x * dir.y - d.y * dir.x);
        if (perp > 0.08) continue;
        float w = gWidth * (1.0 + along * 1.5);                   // beams widen a little with distance
        float core = exp(-perp * perp / (w * w));
        float glow = exp(-perp * 60.0) * 0.28 * gHaze;
        float k = (core * 1.1 + glow) * exp(-dist * 0.8);
        gHits += core;
        c += lcol(h0 + fi * 0.05) * k;
    }
    // the emitter itself
    c += lcol(h0) * exp(-dist * 60.0) * 1.4;
    return c * gPower;
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / res.y;
    float t = iTime;
    float ts = sweepSpeedPhase;

    // ---- music, or the built-in pulse when there is none
    float bassA = band(1, 25, 3);
    float highA = band(250, 450, 25);
    float live = clamp(smoothstep(0.04, 0.14, band(1, 120, 6)) * audioReact, 0.0, 1.0);
    float beat = t * 2.1;                                         // 126 BPM
    float kick = exp(-fract(beat) * 5.0);
    float bass = mix(kick * 0.75, bassA * audioReact, live);
    float high = mix(0.25 * exp(-fract(beat + 0.5) * 8.0), highA * audioReact, live);
    gPower = 0.55 + 0.9 * bass;
    gWidth = 0.0022 * (1.0 + bass * 0.8);

    // ---- haze: two layers drifting, thicker low
    float hz = 0.6 * vnoise(uv * 3.0 + vec2(t * 0.06, -t * 0.03)) + 0.4 * vnoise(uv * 7.0 - vec2(t * 0.1, 0.0));
    gHaze = mix(1.0, 0.25 + 1.4 * hz, hazeAmount) * (1.0 + 0.4 * smoothstep(0.1, -0.35, uv.y));
    gHits = 0.0;

    // ---- which look, crossfaded
    float lk = t / LOOK;
    float li = floor(lk);
    float lf = smoothstep(0.88, 1.0, fract(lk));
    float h = t * 0.05;
    vec3 col = vec3(0.0);
    for (int s = 0; s < 2; s++) {
        float w = s == 0 ? 1.0 - lf : lf;
        if (w <= 0.001) continue;
        float look = mod(li + float(s), 4.0);
        vec3 c = vec3(0.0);
        float n = clamp(beamCount, 1.0, 9.0);
        if (look < 0.5) {
            // 1. crossing fans, bottom and top
            for (int e = 0; e < 2; e++) {
                float side = e == 0 ? -1.0 : 1.0;
                float base = sin(ts * (0.8 + 0.25 * float(e)) + float(e) * 2.0) * 0.5;
                float spread = (0.9 + 0.35 * sin(t * 0.37 + float(e))) * side;
                c += fan(uv, vec2(0.2 * side, -0.34), base - 0.5 * spread, spread / max(n - 1.0, 1.0), n, h + float(e) * 0.5);
                float topBase = PI + sin(ts * 0.9 + float(e) * 1.3) * 0.6;
                c += fan(uv, vec2(0.3 * side, TRUSS), topBase - 0.35 * side, 0.7 * side / max(n - 1.0, 1.0), n, h + 0.25 + float(e) * 0.5);
            }
        } else if (look < 1.5) {
            // 2. the rig: five heads chasing, firing down
            for (int e = 0; e < 5; e++) {
                float fe = float(e);
                float x = (fe - 2.0) * 0.12;
                float chase = 0.5 + 0.5 * cos((fe / 5.0 - fract(beat / 4.0)) * 2.0 * PI);
                float a = PI + sin(ts * 1.3 + fe * 0.9) * 0.45;
                float nn = max(1.0, floor(n * 0.5));
                vec3 f = fan(uv, vec2(x, TRUSS), a - 0.12 * (nn - 1.0) * 0.5, 0.12, nn, h + fe * 0.1);
                c += f * (0.35 + 0.9 * chase);
            }
        } else if (look < 2.5) {
            // 3. tunnel: a rotating cone of beams around the centre, the ring breathing
            vec2 C = vec2(0.0, 0.03);
            vec2 d = uv - C;
            float r = length(d);
            float a = atan(d.y, d.x);
            float nb = 6.0 + 2.0 * n;
            float ang = a * nb / (2.0 * PI) + ts * 0.25;
            float lane = abs(fract(ang) - 0.5) * (2.0 * PI / nb) * r;     // distance to the nearest beam
            float w = gWidth * (0.6 + r * 2.0);
            float beam = exp(-lane * lane / (w * w)) * smoothstep(0.02, 0.1, r);
            float glow = exp(-lane * 55.0) * 0.25 * gHaze * smoothstep(0.02, 0.12, r);
            float idx = floor(ang);
            float ring = exp(-abs(r - (0.24 + 0.05 * bass)) * 160.0) * 0.6;
            c += lcol(h + idx * 0.03) * (beam * 1.1 + glow) * gPower;
            c += lcol(h + 0.5) * ring * gPower * gHaze;
            c += lcol(h) * exp(-r * 40.0) * 1.2 * gPower;
            gHits += beam;
        } else {
            // 4. liquid sky: a sheet of light just above the heads, rippling; scan beams through it
            float y0 = -0.2 + 0.05 * sin(t * 0.4);
            float ripple = (vnoise(vec2(uv.x * 6.0 - t * 0.5, t * 0.3)) - 0.5) * 0.05
                         + sin(uv.x * 14.0 + t * 2.0) * 0.008;
            float dy = uv.y - (y0 + ripple);
            float sheet = exp(-abs(dy) * 260.0);
            float above = exp(-max(dy, 0.0) * 9.0) * step(0.0, dy) * (0.4 + 0.9 * vnoise(vec2(uv.x * 9.0 + t * 0.7, uv.y * 3.0 - t * 0.4)));
            c += lcol(h + uv.x * 0.3) * (sheet * 1.4 + above * 0.9 * gHaze) * gPower;
            for (int e = 0; e < 2; e++) {
                float side = e == 0 ? -1.0 : 1.0;
                float a = side * (0.25 + 0.3 * sin(ts * 1.1 + float(e)));
                c += fan(uv, vec2(0.38 * side, y0), PI * 0.5 * side + a * 0.4 - 0.2 * side, -0.1 * side, 3.0, h + 0.5) * 0.7;
            }
            // the rig sweeps slowly over the sheet
            for (int e = 0; e < 2; e++) {
                float side = e == 0 ? -1.0 : 1.0;
                float a = PI + side * (0.2 + 0.25 * sin(ts * 0.7 + float(e) * 2.0));
                float nn = max(2.0, floor(n * 0.6));
                c += fan(uv, vec2(0.2 * side, TRUSS), a - 0.08 * (nn - 1.0) * side, 0.16 * side, nn, h + 0.3 + float(e) * 0.2) * 0.8;
            }
            gHits += sheet;
        }
        col += c * w;
    }

    // crossing beams flare a little, the haze picks up the colour of the show
    col += lcol(h) * smoothstep(1.2, 2.5, gHits) * 0.4;
    col += lcol(h + 0.2) * 0.035 * gHaze * (0.6 + bass);

    // strobe on strong kicks, glitter on the highs
    col += vec3(1.0) * smoothstep(0.72, 0.95, bass) * step(0.5, fract(t * 9.0)) * 0.18 * gHaze;
    vec2 gc = floor(uv * 70.0);
    col += vec3(1.0) * step(0.9975 - high * 0.006, hash21(gc + floor(t * 15.0))) * high * live * 2.0;

    // the truss across the top, a silhouette with its little lights
    float tr = abs(uv.y - TRUSS - 0.025) - 0.012;
    float lattice = abs(fract((uv.x + uv.y) * 40.0) - 0.5) - 0.12;
    if (tr < 0.0) col = mix(col, vec3(0.0), lattice < 0.0 || abs(abs(uv.y - TRUSS - 0.025) - 0.011) < 0.002 ? 0.95 : 0.6);
    col += vec3(1.0, 0.3, 0.1) * exp(-length(vec2(fract(uv.x * 8.0) - 0.5, (uv.y - TRUSS - 0.025) * 8.0)) * 30.0) * step(tr, 0.0) * 0.4;

    // crowd: heads, shoulders and raised hands, bouncing on the beat
    if (crowdAmount > 0.0) {
        float cell = floor(uv.x * 26.0);
        float ch = hash21(vec2(cell, 2.0));
        float bounce = bass * 0.012 * (0.5 + 0.5 * sin(t * 8.0 + ch * 6.0));
        float cx = (cell + 0.5) / 26.0 + (ch - 0.5) * 0.012;
        float hy = -0.335 + (ch - 0.5) * 0.02 + bounce;
        float headD = length(vec2(uv.x - cx, (uv.y - hy) * 0.9)) - 0.015;
        float body = uv.y - (-0.35 + 0.01 * vnoise(vec2(uv.x * 30.0, 0.0)) + bounce * 0.6);
        float crowd = min(headD, body);
        if (ch > 0.6) {
            float hand = sin(t * 6.0 + ch * 9.0) * 0.01;
            crowd = min(crowd, sdSeg(uv, vec2(cx + 0.012, hy - 0.01), vec2(cx + 0.02 + hand, hy + 0.06 + bass * 0.02)) - 0.0045);
        }
        float m = smoothstep(0.002, -0.002, crowd) * crowdAmount;
        // a thin rim of laser light on the crowd's edge
        col += lcol(h) * exp(-max(crowd, 0.0) * 300.0) * step(0.0, crowd) * 0.25 * gPower * crowdAmount;
        col = mix(col, vec3(0.0), m);
    }

    fragColor = vec4(col, 1.0);
}
