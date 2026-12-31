#version 300 es
precision highp float;

// RAVE - Melt
// Liquid psychedelia by feedback: every frame the previous image is carried by a swirling current
// (with six-fold rotational symmetry, so the chaos stays a mandala), slightly zoomed and turned,
// and its hue slowly rotates. Light is painted into it by six dancers orbiting the centre and a
// breathing hexagram; everything they touch melts into trails. The bass stirs the current and
// brightens the paint, the mids speed up the colour rotation.
// Proposal for ProtoMiggy (rave theme), 2026-11-29.

uniform float iTime;
uniform vec2 iResolution;
uniform sampler2D uNoise;
uniform sampler2D iChannel0;   // audio
uniform sampler2D prevFrame;   // this shader's previous frame

uniform float flowStrength;    // how hard the current pushes
uniform float decay;           // trail length (0.95..0.995)
uniform float hueSpeed;        // hue rotation per frame
uniform float colorSpeed;      // speed of the paint's colour cycle
uniform float colorSpeedPhase;       // ∫ colorSpeed dt, summed by the renderer (replaces iTime * colorSpeed: a change of colorSpeed never jumps)
uniform vec3  paletteShift;    // palette character
uniform float audioReact;      // 0 = ignore the music

in vec2 v_fragCoord;
out vec4 fragColor;

const float PI = 3.14159265;

float vnoise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return texture(uNoise, (i + u + 0.5) / 256.0).r;
}
float hexDist(vec2 p) {
    p = abs(p);
    return max(dot(p, vec2(0.5, 0.8660254)), p.x);
}
vec3 hueRotate(vec3 c, float a) {
    const vec3 k = vec3(0.57735);
    float ca = cos(a);
    return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca);
}
vec3 palette(float x) {
    return 0.5 + 0.5 * cos(6.2831853 * (x + paletteShift));
}
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / res.y;
    float t = iTime;
    float r = length(uv);
    float a = atan(uv.y, uv.x);

    float bass = 0.0;
    for (int i = 2; i < 26; i += 3) bass += texelFetch(iChannel0, ivec2(i, 0), 0).x;
    bass = bass / 8.0 * audioReact;
    float mid = 0.0;
    for (int i = 60; i < 220; i += 20) mid += texelFetch(iChannel0, ivec2(i, 0), 0).x;
    mid = mid / 8.0 * audioReact;

    // the current: radial + swirling components read from noise in a six-fold rotational frame,
    // so the flow (and everything it carries) keeps a mandala symmetry
    float sec = PI / 3.0;
    float as = mod(a, sec);
    vec2 fp = vec2(r * 5.0, as * 3.0) + vec2(0.0, t * 0.07);
    float radial = vnoise(fp) - 0.5;
    float swirl = vnoise(fp * 1.7 + 11.0 - t * 0.05) - 0.3;
    vec2 er = uv / max(r, 1e-3);
    vec2 et = vec2(-er.y, er.x);
    vec2 flow = (er * radial * 0.6 + et * swirl) * flowStrength * 0.011 * (1.0 + 2.0 * bass);

    vec2 src = rot(0.003) * (uv - flow) / (1.009 + 0.01 * bass);   // zoom out + turn: the paint spreads outward
    vec3 prev = texture(prevFrame, src * res.y / res + 0.5).rgb;
    prev = hueRotate(prev, hueSpeed * (1.0 + 3.0 * mid));
    prev = max(prev * decay - 0.4 / 255.0, 0.0);

    // paint: six dancers orbiting (rotational symmetry), and a breathing hexagram
    vec3 paint = vec3(0.0);
    float orbit = 0.18 + 0.08 * sin(t * 0.7) + 0.05 * bass;
    // first dancer computed once, the five others by a constant 60-degree rotation (exact symmetry).
    // Only the nearest dancer is lit (they are far apart): one exp and one palette per pixel.
    vec2 d = vec2(cos(t * 0.6), sin(t * 0.6)) * orbit + vec2(cos(t * 1.9), sin(t * 1.3)) * 0.04;
    const mat2 R60 = mat2(0.5, 0.8660254, -0.8660254, 0.5);
    float best = 1e9, bestK = 0.0;
    for (int k = 0; k < 6; k++) {
        if (k > 0) d = R60 * d;
        float dd = length(uv - d);
        if (dd < best) { best = dd; bestK = float(k); }
    }
    paint += palette(colorSpeedPhase * 0.1 + bestK / 6.0) * exp(-best * 100.0);
    float hs = 0.07 + 0.03 * sin(t * 1.1) + 0.04 * bass;
    float star = min(abs(hexDist(rot(t * 0.3) * uv) - hs), abs(hexDist(rot(t * 0.3 + PI / 6.0) * uv) - hs * 1.1));
    if (star < 0.03) paint += palette(colorSpeedPhase * 0.1 + 0.5) * exp(-star * 220.0) * (0.3 + 0.9 * bass);

    vec3 col = prev + paint * (0.7 + 0.8 * bass);
    col = col / (1.0 + 0.15 * col);                          // keep the trails from burning to white
    fragColor = vec4(min(col, 1.0), 1.0);
}
