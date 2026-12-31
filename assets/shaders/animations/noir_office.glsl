#version 300 es
precision highp float;

// NOIR - Detective Office
// The light of a street lamp through venetian blinds, cutting the dark office in slats. Cigarette
// smoke curls through the beams (only visible where the light hits it), dust floats in the light,
// the slow shadow of a ceiling fan sweeps across, and now and then the headlights of a passing car
// slide the slats over the wall. Proposal for ProtoMiggy (NFC crime noir theme), 2026-11-29.

uniform float iTime;
uniform vec2 iResolution;
uniform sampler2D uNoise;

uniform vec3  lightTint;     // colour of the light (white = pure black & white, warm = sepia)
uniform float smokeAmount;   // 0 = clear air, 1 = very smoky room
uniform float fanSpeed;      // ceiling fan rotation speed
uniform float fanSpeedPhase;         // ∫ fanSpeed dt, summed by the renderer (replaces iTime * fanSpeed: a change of fanSpeed never jumps)
uniform float slatCount;     // number of blind slats
uniform float carPeriod;     // seconds between passing headlights (0 = never)
uniform float carPeriodCycles;       // ∫ dt / carPeriod, summed by the renderer (replaces iTime / carPeriod: a change of carPeriod never jumps)
uniform float grain;         // film grain strength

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

float fbm(vec2 p) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) {
        s += a * vnoise(p);
        p = mat2(1.6, 1.2, -1.2, 1.6) * p;
        a *= 0.5;
    }
    return s;
}

// Light from 'src' through the blinds: an angular window cut in slats, fading with distance.
float blinds(vec2 p, vec2 src, float a0, float a1) {
    vec2 d = p - src;
    float a = atan(d.y, d.x);
    float win = smoothstep(a0, a0 + 0.03, a) * smoothstep(a1, a1 - 0.03, a);
    float s = fract((a - a0) / (a1 - a0) * slatCount);
    float slat = smoothstep(0.0, 0.1, s) * smoothstep(0.62, 0.5, s);
    return win * slat / (1.0 + dot(d, d) * 1.2);
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / res.y;
    float t = iTime;

    // street lamp outside, up on the left
    float light = blinds(uv, vec2(-1.1, 0.75), -0.95, -0.3);

    // headlights of a passing car: the slats slide across the wall
    if (carPeriod > 0.0) {
        float ph = fract(carPeriodCycles);
        float bell = smoothstep(0.0, 0.06, ph) * smoothstep(0.32, 0.2, ph);
        float off = mix(-0.7, 0.7, clamp(ph / 0.32, 0.0, 1.0));
        light += blinds(uv, vec2(-1.3, 0.2), -0.6 + off, 0.1 + off) * bell * 0.9;
    }

    // ceiling fan shadow (4 soft blades) sweeping through the light
    vec2 fp = uv - vec2(0.1, 0.24);
    float fr = length(fp);
    float fa = atan(fp.y, fp.x) - fanSpeedPhase;
    float blade = smoothstep(0.55, 0.9, cos(4.0 * fa)) * smoothstep(0.42, 0.36, fr) * smoothstep(0.02, 0.05, fr);
    float hub = smoothstep(0.04, 0.03, fr);
    light *= 1.0 - 0.6 * max(blade, hub);

    // smoke: slow rising curls, warped
    vec2 sp = uv * 2.6 + vec2(0.0, -t * 0.07);
    sp += (vec2(vnoise(uv * 2.0 + t * 0.04), vnoise(uv * 2.0 + 17.0 - t * 0.03)) - 0.5) * 1.4;
    float smoke = smoothstep(0.42, 0.85, fbm(sp)) * smokeAmount;

    // dust motes floating in the light
    vec2 dg = uv * 26.0 + vec2(t * 0.15, -t * 0.22);
    vec2 did = floor(dg);
    vec2 dpos = vec2(hash21(did), hash21(did + 4.1)) - 0.5;
    float dust = smoothstep(0.08, 0.0, length(fract(dg) - 0.5 - dpos * 0.6)) * step(0.82, hash21(did + 9.0));

    // the wall
    float wall = 0.75 + 0.25 * vnoise(uv * 40.0) * vnoise(uv * 9.0 + 3.0);
    float v = wall * (0.035 + light * 0.75) + light * (smoke * 0.9 + dust * 1.5) + smoke * 0.025;

    // projector flicker, film grain, vignette, tint
    v *= 0.95 + 0.05 * hash21(vec2(floor(t * 24.0), 7.0));
    v += (hash21(v_fragCoord + fract(t * 53.0) * 91.0) - 0.5) * grain * 0.1;
    v *= 1.0 - smoothstep(0.2, 0.55, length(uv)) * 0.7;
    vec3 col = max(v, 0.0) * lightTint;

    fragColor = vec4(col, 1.0);
}
