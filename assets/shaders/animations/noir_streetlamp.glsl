#version 300 es
precision highp float;

// NOIR - Streetlamp
// A fox detective in a fedora and a trench coat (ears through the hat, tail swaying; was a man until
// 2026-11-30) waits under a street lamp, in the rain. The cone of light cuts through the fog,
// rain only shows inside the light, the wet street mirrors the lamp, his cigarette glows and smokes.
// Old film look (grain, flicker, gate weave, scratches) and a round iris that closes and reopens,
// like the end of a scene in a 1940s film - the round screens are the iris.
// Proposal for ProtoMiggy (NFC crime noir theme), 2026-11-29.

uniform float iTime;
uniform vec2 iResolution;
uniform sampler2D uNoise;

uniform vec3  filmTint;      // white = black & white, warm = sepia
uniform vec3  emberColor;    // cigarette glow
uniform float rainAmount;    // rain in the light cone
uniform float fogAmount;     // fog density
uniform float irisPeriod;    // seconds between iris close/open (0 = never)
uniform float irisPeriodCycles;      // ∫ dt / irisPeriod, summed by the renderer (replaces iTime / irisPeriod: a change of irisPeriod never jumps)
uniform float filmDamage;    // scratches, dust, flicker

in vec2 v_fragCoord;
out vec4 fragColor;

const float GROUND = -0.28;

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
float smin2(float a, float b, float k) {
    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
}
float sdSeg(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a, ba = b - a;
    return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}

float sdTri(vec2 p, vec2 p0, vec2 p1, vec2 p2) {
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

// the detective: a fox / wolf in a trench coat and a fedora, in profile facing the lamp: muzzle,
// ears through the hat, a bushy tail swaying under the coat (signed distance, < 0 inside)
float man(vec2 p, float t) {
    vec2 q = p - vec2(-0.02, GROUND);
    float d = sdRoundBox(q - vec2(0.0, 0.135), vec2(0.031, 0.08), 0.014);              // coat
    d = min(d, sdTri(q, vec2(-0.047, 0.066), vec2(0.045, 0.066), vec2(0.0, 0.215)) - 0.004); // coat flares down
    d = smin2(d, sdSeg(q, vec2(-0.03, 0.196), vec2(0.026, 0.196)) - 0.013, 0.008);      // shoulders
    d = min(d, sdTri(q, vec2(-0.012, 0.2), vec2(0.016, 0.2), vec2(0.022, 0.222)) - 0.003); // turned-up collar
    d = min(d, sdBox(q - vec2(-0.011, 0.04), vec2(0.008, 0.04)));                        // legs
    d = min(d, sdBox(q - vec2(0.011, 0.04), vec2(0.008, 0.04)));
    d = min(d, sdRoundBox(q - vec2(0.016, 0.004), vec2(0.014, 0.005), 0.004));           // paws
    d = min(d, sdRoundBox(q - vec2(-0.006, 0.004), vec2(0.014, 0.005), 0.004));
    d = min(d, length(q - vec2(0.0, 0.226)) - 0.019);                                    // head
    d = min(d, sdSeg(q, vec2(0.0, 0.208), vec2(0.0, 0.222)) - 0.016);                    // neck ruff
    // muzzle: tapers to the nose, a bit down
    d = smin2(d, sdSeg(q, vec2(0.008, 0.224), vec2(0.036, 0.214)) - mix(0.010, 0.005, clamp((q.x - 0.008) / 0.028, 0.0, 1.0)), 0.004);
    d = min(d, length(q - vec2(0.038, 0.216)) - 0.0045);                                 // nose
    // the hat: pushed back a little, brim tilted, a low crown
    vec2 hq = q - vec2(-0.003, 0.247);
    hq = mat2(0.99, -0.14, 0.14, 0.99) * hq;                                             // tilt
    float hat = (length(hq / vec2(0.04, 0.006)) - 1.0) * 0.006;                          // brim
    hat = min(hat, sdRoundBox(hq - vec2(0.0, 0.011), vec2(0.016, 0.012), 0.005));        // crown
    // ears: they grow out of the head and pass IN FRONT of the hat (the brim is cut around them by a
    // thin line of light), so they clearly belong to the wearer; the front one twitches now and then
    float tw = smoothstep(0.0, 0.08, fract(t * 0.13)) * smoothstep(0.25, 0.1, fract(t * 0.13));
    float ears = sdTri(q, vec2(-0.019, 0.226), vec2(-0.007, 0.236), vec2(-0.037, 0.276)) - 0.0025;
    ears = min(ears, sdTri(q, vec2(0.003, 0.236), vec2(0.016, 0.227), vec2(0.031 + 0.006 * tw, 0.276 - 0.004 * tw)) - 0.0025);
    hat = max(hat, -(ears - 0.0035));                                                    // the gap
    d = min(d, ears);
    d = min(d, hat);
    // bushy tail out of the back of the coat, swaying, tapering to a point
    float sway = sin(t * 1.3) * 0.6 + sin(t * 2.9) * 0.15;
    vec2 prev = vec2(-0.03, 0.08);
    float prad = 0.006;
    for (int k = 1; k <= 10; k++) {
        float s = float(k) / 10.0;
        vec2 cur = vec2(-0.03 - 0.062 * s + 0.01 * s * s * sway, 0.075 - 0.02 * s + 0.07 * s * s + 0.012 * sway * s * s);
        float rad = 0.019 * pow(sin(s * 3.14159), 0.8) + 0.006 * (1.0 - s);
        vec2 pa = q - prev, ba = cur - prev;
        float hh = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
        d = smin2(d, length(pa - ba * hh) - mix(prad, rad, hh), 0.005);
        prev = cur; prad = rad;
    }
    return d;
}

vec3 scene(vec2 p, float t) {
    vec2 lamp = vec2(0.075, 0.305);
    vec2 d = p - lamp;
    float dist = length(d);
    float cosA = -d.y / max(dist, 1e-4);

    float fog = mix(1.0, 0.35 + 1.1 * vnoise(p * 3.0 + vec2(t * 0.04, 0.0)), fogAmount);
    float cone = smoothstep(0.8, 0.94, cosA) * step(p.y, lamp.y) / (1.0 + dist * dist * 9.0);
    float halo = exp(-dist * 16.0);

    float v = 0.012 + cone * 0.55 * fog + halo * 0.7;

    // rain, only visible in the light
    float r1 = smoothstep(0.8, 0.97, vnoise(vec2(p.x * 95.0 + p.y * 9.0, p.y * 3.0 + t * 7.0)));
    float r2 = smoothstep(0.82, 0.97, vnoise(vec2(p.x * 150.0 + p.y * 12.0 + 40.0, p.y * 4.0 + t * 9.0)));
    v += (r1 * 0.5 + r2 * 0.3) * cone * rainAmount * 1.4;

    // wet street: the lamp and the cone mirrored, broken by ripples
    if (p.y < GROUND) {
        vec2 m = vec2(p.x + (vnoise(vec2(p.x * 30.0, p.y * 90.0 + t * 2.0)) - 0.5) * 0.02, 2.0 * GROUND - p.y);
        vec2 md = m - lamp;
        float mdist = length(md);
        float mcone = smoothstep(0.8, 0.94, -md.y / max(mdist, 1e-4)) / (1.0 + mdist * mdist * 9.0);
        float pool = exp(-pow((p.x - lamp.x) * 7.0, 2.0)) * exp((p.y - GROUND) * 6.0);
        v = 0.01 + (mcone * 0.25 + exp(-mdist * 16.0) * 0.4) * (0.6 + 0.4 * vnoise(p * vec2(8.0, 60.0))) + pool * 0.12;
    }

    // lamp post
    float post = min(sdSeg(p, vec2(0.14, GROUND - 0.05), vec2(0.14, 0.31)) - 0.006,
                     sdSeg(p, vec2(0.14, 0.31), vec2(0.085, 0.325)) - 0.004);
    post = min(post, sdRoundBox(p - vec2(0.075, 0.318), vec2(0.022, 0.011), 0.004));
    v = mix(v, 0.02, smoothstep(0.002, -0.002, post));

    // the detective, as a silhouette against the lit fog, with a thin rim of light
    float m = man(p, t);
    v = mix(v, 0.0, smoothstep(0.0015, -0.0015, m));
    v += exp(-max(m, 0.0) * 500.0) * step(0.0, m) * cone * 0.5;
    // his shadow on the ground
    v *= 1.0 - 0.7 * exp(-pow((p.x + 0.02) * 22.0, 2.0) - pow((p.y - GROUND + 0.01) * 90.0, 2.0));

    return vec3(v);
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / res.y;
    float t = iTime;
    float frame = floor(t * 24.0);

    // gate weave: the whole picture jitters a little, like film in a projector
    vec2 p = uv + (vec2(hash21(vec2(frame, 1.0)), hash21(vec2(frame, 2.0))) - 0.5) * 0.002 * filmDamage;
    vec3 col = scene(p, t);

    // cigarette ember + smoke rising from it
    vec2 cig = vec2(0.026, GROUND + 0.207);   // at the corner of the muzzle
    float puff = 0.6 + 0.4 * smoothstep(0.7, 1.0, sin(t * 0.9));
    col += emberColor * exp(-length(p - cig) * 260.0) * 2.0 * puff;
    vec2 sp = p - cig;
    if (sp.y > 0.0) {
        float w = sp.x - 0.025 * sin(sp.y * 22.0 - t * 1.6) * sp.y * 6.0;
        float width = 0.003 + sp.y * 0.07;
        float smoke = exp(-pow(w / width, 2.0)) * smoothstep(0.35, 0.0, sp.y) * vnoise(p * 30.0 - vec2(0.0, t * 0.8));
        col += vec3(smoke * 0.18);
    }

    // film: flicker, grain, dust, scratches, tint
    col *= 1.0 - 0.07 * filmDamage * hash21(vec2(frame, 5.0));
    col += (hash21(v_fragCoord + fract(t * 47.0) * 83.0) - 0.5) * 0.08;
    float sx = hash21(vec2(frame, 9.0)) - 0.5;
    col += step(0.8, hash21(vec2(frame, 11.0))) * exp(-abs(uv.x - sx) * 900.0) * 0.25 * filmDamage;
    vec2 dg = uv * 60.0;
    col -= step(0.9985, hash21(floor(dg) + frame)) * smoothstep(0.22, 0.1, length(fract(dg) - 0.5)) * 0.6 * filmDamage;
    col = max(col, 0.0) * filmTint;
    col *= 1.0 - smoothstep(0.3, 0.52, length(uv)) * 0.5;

    // the iris: closes to black, holds, reopens
    if (irisPeriod > 0.0) {
        float ph = fract(irisPeriodCycles);
        float R = 0.75;
        R *= 1.0 - smoothstep(0.86, 0.93, ph) + smoothstep(0.96, 1.0, ph);
        col *= smoothstep(R, R - 0.012, length(uv));
    }

    fragColor = vec4(col, 1.0);
}
