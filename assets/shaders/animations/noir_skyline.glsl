#version 300 es
precision highp float;

// NOIR - Skyline
// A rooftop at night, in the rain, looking over the city: three layers of buildings fading into the mist, a few lit windows
// going on and off, water towers, a red neon sign blinking far away (the only colour). Two searchlights
// sweep the low clouds. Now and then lightning cracks the sky and the whole city flashes white for an
// instant. Boop: lightning strikes right away.
// Proposal for ProtoMiggy (NFC crime noir theme), 2026-11-30.

uniform float iTime;
uniform vec2 iResolution;
uniform float iBoopTime;
uniform sampler2D uNoise;

uniform vec3  filmTint;      // white = black & white, warm = sepia
uniform vec3  neonColor;     // the distant neon sign
uniform float rainAmount;    // rain
uniform float lightningRate; // average lightnings per minute (0 = only on boop)
uniform float lightningRatePhase;    // ∫ lightningRate dt, summed by the renderer (replaces iTime * lightningRate: a change of lightningRate never jumps)
uniform float searchlights;  // searchlight brightness
uniform float filmDamage;    // grain, flicker

in vec2 v_fragCoord;
out vec4 fragColor;

float hash11(float x) { x = fract(x * 0.1031); x *= x + 33.33; x *= x + x; return fract(x); }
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
// piecewise linear noise: straight segments with sharp corners (lightning is jagged, not wavy)
float jagged(float y, float seed) {
    float i = floor(y), f = fract(y);
    return mix(hash11(i + seed * 17.3), hash11(i + 1.0 + seed * 17.3), f) - 0.5;
}
float fbm(vec2 p) { return vnoise(p) * 0.55 + vnoise(p * 2.1) * 0.28 + vnoise(p * 4.3) * 0.17; }
float sdBox(vec2 p, vec2 b) {
    vec2 d = abs(p) - b;
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}
float fill(float d, float aa) { return smoothstep(aa, -aa, d); }

// skyline layer: returns (building mask, window light) for one layer
// base = ground line of the layer, hmax = tallest building, w = mean width, seed
vec2 skyline(vec2 p, float base, float hmax, float w, float seed, float aa, float t) {
    if (p.y > base + hmax + 0.06) return vec2(0.0);           // sky above the tallest roof: nothing to draw
    float x = p.x / w + seed * 13.0;
    float id = floor(x);
    float fx = fract(x);
    float h = base + hmax * (0.25 + 0.75 * hash11(id + seed));
    // narrow gaps between buildings, some with a setback top
    float inside = step(0.06, fx) * step(fx, 0.94);
    float top = h;
    if (hash11(id * 3.1 + seed) > 0.6 && (fx < 0.3 || fx > 0.7)) top = h - hmax * 0.12;
    float m = inside * fill(p.y - top, aa);
    // water tower on some roofs (only looked for just above the roof)
    if (p.y > h - 0.01 && p.y < h + 0.06 && hash11(id * 7.7 + seed) > 0.75) {
        vec2 q = vec2((fx - 0.5) * w, p.y - h);
        float tank = sdBox(q - vec2(0.0, 0.035), vec2(0.014, 0.016));
        float legs = min(sdBox(q - vec2(-0.01, 0.01), vec2(0.0015, 0.012)), sdBox(q - vec2(0.01, 0.01), vec2(0.0015, 0.012)));
        m = max(m, fill(min(tank, legs), aa));
    }
    if (m < 0.01) return vec2(m, 0.0);                       // not on a building: no windows to light
    // windows: a grid, a few lit, switching now and then
    vec2 wg = vec2(fx * 6.0, (p.y - base) / (w * 0.16));
    vec2 wc = floor(wg);
    float win = step(0.3, fract(wg.x)) * step(fract(wg.x), 0.75) * step(0.3, fract(wg.y)) * step(fract(wg.y), 0.75);
    float slot = floor(t / 7.0 + hash21(wc + id) * 5.0);
    float on = step(0.9, hash21(wc + id * 1.7 + slot * 0.37));
    float lit = win * on * inside * step(p.y, top - 0.01) * step(fx, 0.88) * step(0.12, fx);
    return vec2(m, lit * m);
}

void main() {
    vec2 p = (v_fragCoord - 0.5 * iResolution.xy) / iResolution.y;
    float aa = 1.2 / iResolution.y;
    float t = iTime;
    float rS = length(p);

    // ---------------------------------------------------------------- lightning timing
    float flash = 0.0;
    float boltSeed = 0.0;
    if (lightningRate > 0.0) {
        float period = 60.0 / lightningRate;
        float cy = lightningRatePhase / 60.0;                  // cycles (period = 60 / lightningRate)
        float k = floor(cy);
        float dt = (cy - k - hash11(k) * 0.7) * period;
        if (dt > 0.0 && dt < 1.2) {
            flash = exp(-dt * 7.0) + 0.6 * exp(-abs(dt - 0.18) * 30.0);   // double flicker
            boltSeed = k;
        }
    }
    if (iBoopTime >= 0.0 && iBoopTime < 1.2) {
        float dt = iBoopTime;
        float f = exp(-dt * 7.0) + 0.6 * exp(-abs(dt - 0.18) * 30.0);
        if (f > flash) { flash = f; boltSeed = 99.0 + floor(t - iBoopTime); }
    }
    flash = clamp(flash, 0.0, 1.0);

    // ---------------------------------------------------------------- sky and clouds
    vec3 col = mix(vec3(0.05), vec3(0.13), smoothstep(0.5, -0.2, p.y));
    float cl = fbm(p * vec2(3.0, 5.0) + vec2(t * 0.03, 0.0));
    float clouds = smoothstep(0.35, 0.8, cl) * smoothstep(-0.05, 0.3, p.y);
    col += vec3(0.07) * clouds;
    // the city's light in the mist, along the horizon: the buildings stand out against it
    col += vec3(0.16, 0.15, 0.13) * exp(-abs(p.y + 0.02) * 7.0);

    // searchlights: two beams from below the skyline, swinging; bright where they hit the clouds
    for (int i = 0; i < 2; i++) {
        float fi = float(i);
        vec2 o = vec2(fi < 0.5 ? -0.22 : 0.27, -0.2);
        float ang = 1.5708 + 0.45 * sin(t * (0.21 + fi * 0.08) + fi * 2.0);
        vec2 dir = vec2(cos(ang), sin(ang));
        vec2 v = p - o;
        float along = dot(v, dir);
        float across = abs(dot(v, vec2(-dir.y, dir.x)));
        float beam = smoothstep(0.006 + along * 0.05, 0.0, across) * step(0.0, along) * smoothstep(0.9, 0.2, along);
        col += vec3(0.4) * beam * searchlights * (0.45 + 0.55 * clouds);
        col += vec3(0.25) * beam * searchlights * clouds;
    }

    // lightning bolt: a jagged line from the clouds, with branches
    if (flash > 0.01) {
        float x0 = (hash11(boltSeed + 3.0) - 0.5) * 0.5;
        float yy = p.y;
        float jag = x0 + jagged(yy * 12.0, boltSeed) * 0.09 + jagged(yy * 37.0, boltSeed + 5.0) * 0.025;
        float bolt = smoothstep(0.004, 0.0, abs(p.x - jag)) * step(0.0, yy) * step(yy, 0.45);
        float br = x0 + 0.08 * (hash11(boltSeed) - 0.5) + (yy - 0.2) * 0.6 + jagged(yy * 30.0, boltSeed + 9.0) * 0.03;
        bolt = max(bolt, smoothstep(0.003, 0.0, abs(p.x - br)) * step(0.12, yy) * step(yy, 0.22));
        col += vec3(1.0) * bolt * flash * 1.5;
        col += vec3(0.5) * flash * (0.3 + clouds);
    }

    // ---------------------------------------------------------------- skyline
    // near layer first: where it covers the pixel, the layers behind are hidden and not computed
    bool belowRoof = p.y < -0.345;                          // under the rooftop: the city is hidden
    vec2 nearL = belowRoof ? vec2(1.0, 0.0) : skyline(p, -0.3, 0.12, 0.14, 3.0, aa, t);
    vec2 mid = vec2(0.0), far = vec2(0.0);
    if (nearL.x < 0.999) {
        mid = skyline(p, -0.2, 0.18, 0.1, 2.0, aa, t);
        if (mid.x < 0.999) far = skyline(p, -0.1, 0.22, 0.07, 1.0, aa, t);
    }
    col = mix(col, vec3(0.16) + vec3(0.25) * flash, far.x * 0.8);
    col += vec3(1.0, 0.85, 0.55) * far.y * 0.25;
    // the neon sign: a vertical blade on a far building, blinking, with its glow in the mist
    vec2 nq = p - vec2(0.12, 0.02);
    float sign = sdBox(nq, vec2(0.008, 0.045));
    float blink = step(0.25, fract(t * 0.5)) * (0.85 + 0.15 * step(0.5, hash11(floor(t * 13.0))));
    float segs = step(0.25, fract(nq.y * 55.0));
    col = mix(col, neonColor * (0.25 + 1.2 * blink * segs), fill(sign, aa) * (1.0 - mid.x) * (1.0 - nearL.x));
    col += neonColor * blink * 0.22 * exp(-length(nq * vec2(1.0, 0.6)) * 18.0);
    col = mix(col, vec3(0.08) + vec3(0.18) * flash, mid.x);
    col += vec3(1.0, 0.85, 0.55) * mid.y * 0.45;
    col = mix(col, vec3(0.035) + vec3(0.1) * flash, nearL.x);
    col += vec3(1.0, 0.88, 0.6) * nearL.y * 0.7;

    // ---------------------------------------------------------------- the rooftop and the man
    float roof = fill(p.y + 0.33, aa);
    float ledge = fill(sdBox(p - vec2(0.0, -0.335), vec2(0.6, 0.008)), aa);
    col = mix(col, vec3(0.015), roof);
    col = mix(col, vec3(0.05) + vec3(0.25) * flash, ledge);
    // (no figure on the ledge any more: the city alone, 2026-11-30)

    // ---------------------------------------------------------------- rain, foreground streaks
    vec2 rq = vec2(p.x + p.y * 0.18, p.y) * vec2(80.0, 9.0) + vec2(0.0, t * 9.0);
    float rcol = floor(rq.x);
    float rnd = hash21(vec2(rcol, floor(rq.y + hash11(rcol) * 10.0)));
    float drop = step(0.88, rnd) * smoothstep(0.5, 0.0, abs(fract(rq.x) - 0.5)) * smoothstep(0.0, 0.3, fract(rq.y)) * smoothstep(1.0, 0.6, fract(rq.y));
    col += vec3(0.1 + 0.5 * flash) * drop * rainAmount;

    // ---------------------------------------------------------------- film look
    float l = dot(col, vec3(0.299, 0.587, 0.114));
    float neonMask = clamp((col.r - col.g) * 3.0, 0.0, 1.0);
    col = mix(vec3(l) * filmTint, col, neonMask);
    float fd = filmDamage;
    col *= 1.0 + (hash21(vec2(floor(t * 24.0), 3.0)) - 0.5) * 0.08 * fd;
    col += (hash21(v_fragCoord + fract(t * 24.0) * 61.0) - 0.5) * 0.06 * fd;
    col *= 1.0 - 0.4 * smoothstep(0.3, 0.5, rS);
    fragColor = vec4(max(col, 0.0), 1.0);
}
