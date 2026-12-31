#version 300 es
precision highp float;

// RAVE - Drop
// A spectrum ring (mirrored, so it stays symmetric) around a hexagon that kicks with the bass.
// When the music suddenly explodes (energy jumping well above its recent average: THE DROP), the
// whole thing switches to drop mode for a few seconds: rainbow, a hexagonal shockwave and a strobe
// on every kick. The shader remembers the running averages and the drop level in the alpha of three
// corner pixels of its own feedback buffer (never visible on the round screen).
// Proposal for ProtoMiggy (rave theme), 2026-11-29.

uniform float iTime;
uniform vec2 iResolution;
uniform sampler2D iChannel0;   // audio: row 0 = spectrum (log scale), row 1 = waveform
uniform sampler2D prevFrame;   // only used as memory (corner pixels)

uniform vec3  colorA;          // low end of the spectrum ring
uniform vec3  colorB;          // high end / hexagon
uniform float sensitivity;     // drop detection sensitivity (higher = triggers more easily)
uniform float strobe;          // 0 = no strobe in drop mode
uniform float audioReact;      // 0 = ignore the music

in vec2 v_fragCoord;
out vec4 fragColor;

const float TAU = 6.28318530718;

float band(int a, int b, int step_) {
    float s = 0.0, n = 0.0;
    for (int i = a; i < b; i += step_) { s += texelFetch(iChannel0, ivec2(i, 0), 0).x; n += 1.0; }
    return s / n;
}
vec3 hue(float h) {
    return clamp(abs(fract(h + vec3(0.0, 2.0, 1.0) / 3.0) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
}
float hexDist(vec2 p) {
    p = abs(p);
    return max(dot(p, vec2(0.5, 0.8660254)), p.x);
}
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / res.y;
    float t = iTime;
    float r = length(uv);
    float a = atan(uv.y, uv.x);

    float bass = band(1, 25, 3) * audioReact;
    float mid = band(60, 220, 20) * audioReact;
    float energy = bass * 0.6 + mid * 0.4;

    // memory from the previous frame
    float eAvg = texelFetch(prevFrame, ivec2(0, 0), 0).a;
    float dropL = texelFetch(prevFrame, ivec2(1, 0), 0).a;
    float bAvg = texelFetch(prevFrame, ivec2(2, 0), 0).a;

    float kick = clamp((bass - bAvg - 0.04) * 5.0, 0.0, 1.0);
    float trigger = step(0.25 / max(sensitivity, 0.1), energy - eAvg) * step(dropL, 0.1);
    float drop = max(dropL - 0.006, trigger);                  // ~3 s of drop mode

    // ---- spectrum ring (mirrored left/right)
    float n = 60.0;
    float seg = (a / TAU + 0.5) * n;
    float sid = floor(seg);
    float idx = sid < n * 0.5 ? sid : n - 1.0 - sid;
    float f = texelFetch(iChannel0, ivec2(int(idx / (n * 0.5) * 400.0) + 4, 0), 0).x * audioReact;
    float r0 = 0.15 + 0.03 * kick;
    float len = 0.02 + f * 0.25 * (1.0 + 0.4 * drop);
    float bar = step(abs(fract(seg) - 0.5), 0.3) * smoothstep(r0 - 0.002, r0, r) * smoothstep(r0 + len + 0.002, r0 + len, r);
    vec3 bc = mix(mix(colorA, colorB, idx / (n * 0.5)), hue(t * 0.4 + sid / n), drop);
    vec3 col = bc * bar * (0.55 + 0.9 * f);
    col += bc * smoothstep(r0 + len + 0.05, r0, r) * step(r0, r) * 0.1 * f;

    // ---- hexagon in the centre, kicking
    vec2 q = rot(t * (0.3 + drop * 1.5)) * uv;
    float hs = 0.09 * (1.0 + 0.35 * kick);
    float hd = abs(hexDist(q) - hs);
    col += mix(colorB, vec3(1.0), kick) * exp(-hd * 160.0) * (0.6 + kick);
    col += colorA * exp(-r * r * 140.0) * (0.15 + 0.8 * kick);

    // ---- drop: hexagonal shockwave growing as the drop level decays, strobe on kicks
    float ringR = (1.0 - drop) * 0.7;
    col += vec3(1.0) * exp(-abs(hexDist(uv) - ringR) * 70.0) * drop * 1.4;
    float flash = kick * drop * strobe * step(0.5, fract(t * 12.0));
    col = mix(col, vec3(1.0), flash * 0.85);

    // memory for the next frame
    float mem = 1.0;
    ivec2 px = ivec2(v_fragCoord);
    if (px == ivec2(0, 0)) mem = mix(eAvg, energy, 0.05);
    if (px == ivec2(1, 0)) mem = drop;
    if (px == ivec2(2, 0)) mem = mix(bAvg, bass, 0.06);
    fragColor = vec4(min(col, 1.0), mem);
}
