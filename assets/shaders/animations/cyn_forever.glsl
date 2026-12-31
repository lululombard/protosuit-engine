#version 300 es
precision highp float;

// CYN - FOREVER (v4, 2026-12-01) - Murder Drones, after the "FOREVER" music video (AJ)
// The starry sky lit by the ringed planet of the video, nothing else. The planet is measured on the
// video's sprite (frame at 2:40): one flat white shape, disc of radius r and a ring rising 23 degrees to the
// right, 2.36 r long each side but flat (0.5 r), its hole short (1.5 r) so the ring is wide at its ends and
// thin in front of and behind the disc; the moon (0.3 r) apart, low on the right. A big halo from the planet
// lights the whole sky. Two skies cut together with glitches: Uzi's purple (gold every other cycle), red.
// Cyn = her golden square-cut X eyes on black, flashing for a moment like a glitch frame: at each cut and
// on boop.
// Older versions in shaders/_avant-2026-11-30/ (v1 full-body Cyn). v2/v3 (face, buildings, graves) dropped.

uniform float iTime;
uniform vec2 iResolution;
uniform float iBoop;
uniform float iBoopTime;

uniform vec3  skyColor;       // first sky (Uzi's purple)
uniform vec3  skyColor2;      // first sky, every other cycle (gold)
uniform vec3  redColor;       // second sky
uniform vec3  eyeColor;       // Cyn's eyes (gold)
uniform vec3  glitchColor1;   // glitch bars
uniform vec3  glitchColor2;
uniform float planetSize;     // planet disc radius (screen radius = 0.5)
uniform float sceneTime;      // seconds per sky
uniform float glitchAmount;   // strength of the glitch cuts
uniform float fixedScene;     // -1 = cycle, 0 purple, 1 red

in vec2 v_fragCoord;
out vec4 fragColor;

const vec3 INK = vec3(0.016, 0.006, 0.026);
float AA;

float hash11(float x) { x = fract(x * 0.1031 + 0.37); x *= x + 33.33; x *= x + x; return fract(x); }
float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float box(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
float fill(float d, float aa) { return smoothstep(aa, -aa, d); }
float ellipseIn(vec2 q, vec2 ab) {
    float e = length(q / ab);
    float w = fwidth(e);
    return smoothstep(1.0 + w, 1.0 - w, e);
}

float stars(vec2 p, float t, float density) {
    float s = 0.0;
    for (int l = 0; l < 2; l++) {
        float sc = l == 0 ? 48.0 : 95.0;
        vec2 g = p * sc + float(l) * 17.0;
        vec2 id = floor(g), f = fract(g) - 0.5;
        float h = hash21(id);
        if (h < 1.0 - density) continue;
        vec2 o = vec2(hash21(id + 1.3), hash21(id + 2.7)) - 0.5;
        float tw = 0.6 + 0.4 * sin(t * (1.0 + 2.5 * h) + h * 40.0);
        s += smoothstep(0.13, 0.03, length(f - o * 0.6)) * tw * (l == 0 ? 1.0 : 0.7);
    }
    return s;
}
// the planet sprite: coverage 0..1
float planet(vec2 p, vec2 C, float r) {
    vec2 q = p - C;
    float disk = fill(length(q) - r, AA);
    const float A = 0.4;                                        // 23 degrees, rising to the right
    vec2 rq = vec2(dot(q, vec2(cos(A), sin(A))), dot(q, vec2(-sin(A), cos(A))));
    float outer = ellipseIn(rq, vec2(2.36, 0.5) * r);
    float inner = ellipseIn(rq, vec2(1.5, 0.3) * r);
    float m = max(disk, outer * (1.0 - inner));
    return max(m, fill(length(q - vec2(1.41, -0.66) * r) - 0.3 * r, AA));
}
vec3 sky(vec2 p, vec2 C, vec3 c, float t, float r) {
    float d = length(p - C);
    vec3 col = c * (0.16 + 0.22 * smoothstep(-0.5, 0.5, p.y));
    col += c * 1.15 * exp(-d * 3.0);
    col += mix(c, vec3(1.0), 0.5) * 0.75 * exp(-max(d - r, 0.0) * 9.0);
    col += vec3(stars(p, t, 0.3)) * 0.9;
    return mix(col, vec3(1.0), planet(p, C, r));
}
vec3 cynEyes(vec2 uv) {
    vec3 col = INK * 0.5;
    vec2 p = uv - vec2(0.0, 0.02);
    for (int i = 0; i < 2; i++) {
        float s = i == 0 ? -1.0 : 1.0;
        vec2 e = p - vec2(s * 0.13, 0.0);
        e = vec2(e.x + e.y, e.y - e.x) * 0.70710678;                   // 45 degrees
        float d = min(box(e, vec2(0.068, 0.019)), box(e, vec2(0.019, 0.068)));
        col += eyeColor * exp(-max(d, 0.0) * 22.0) * 0.6;
        col = mix(col, mix(eyeColor, vec3(1.0), 0.2), fill(d, AA));
    }
    return col;
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / res.y;
    AA = 1.5 / res.y;
    float t = iTime;

    bool cycling = fixedScene < 0.0;
    int sc = cycling ? int(mod(floor(t / sceneTime), 2.0)) : int(fixedScene + 0.5);
    float st = mod(t, sceneTime);

    float bt = iBoopTime;
    float g = cycling ? (1.0 - smoothstep(0.0, 0.5, st)) + smoothstep(sceneTime - 0.25, sceneTime, st) : 0.0;
    g = max(g, step(0.94, hash11(floor(t * 3.0) * 1.7)) * step(fract(t * 3.0), 0.3) * 0.45);
    if (bt >= 0.0) g = max(g, 1.0 - smoothstep(0.7, 1.0, bt));
    bool eyesNow = (cycling && st < 0.4) || (bt >= 0.0 && bt < 0.85);
    g = clamp(g, 0.0, 1.0) * glitchAmount * (eyesNow ? 0.35 : 1.0);
    vec2 guv = uv;
    float row = floor(uv.y * 34.0), tick = floor(t * 24.0);
    if (g > 0.0) guv.x += (hash11(row * 3.1 + tick) - 0.5) * 0.12 * g * step(0.55, hash11(row + tick * 7.0));

    bool eyes = false;
    if (cycling && st < 0.4) eyes = fract(t * 10.0) < 0.6 && st > 0.05;
    if (bt >= 0.0 && bt < 0.85) eyes = bt < 0.15 ? fract(t * 14.0) < 0.5 : true;

    vec3 col;
    if (eyes) col = cynEyes(guv);
    else {
        // the planet drifts slowly; each sky has its own framing, like the sprite moved around in the video
        vec2 p = guv / (1.0 + 0.06 * st / sceneTime);
        vec2 C = sc == 0 ? vec2(-0.02, 0.1) : vec2(0.02, 0.04);
        C += 0.01 * vec2(sin(t * 0.13), cos(t * 0.11));
        vec3 c = sc == 0 ? (mod(floor(t / (2.0 * sceneTime)), 2.0) < 0.5 ? skyColor : skyColor2) : redColor;
        col = sky(p, C, c, t, planetSize);
    }

    if (g > 0.0) {
        float bar = step(1.0 - 0.3 * g, hash11(row * 1.3 + tick * 0.7));
        vec3 bc = hash11(row + tick) > 0.5 ? glitchColor1 : glitchColor2;
        col = mix(col, bc * 0.9, bar * 0.6);
        col = mix(col, col.gbr, 0.35 * g * step(0.5, hash11(tick * 3.3)));
        col *= 1.0 - 0.25 * g * step(0.5, fract(v_fragCoord.y * 0.5));
    }
    col *= smoothstep(0.5, 0.485, length(uv));
    fragColor = vec4(max(col, 0.0), 1.0);
}
