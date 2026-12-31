#version 300 es
precision highp float;

// RAVE - Trip
// An endless dive into a hexagonal kaleidoscope: the screen is unrolled in log-polar coordinates
// (so the pattern zooms in forever without ever repeating visibly), folded six times with mirrors,
// and filled with a domain-warped liquid noise in shifting cosine-palette colours. A hex lattice
// floats in the flow; the bass breathes in the warp and the light, the mids push the colours.
// Proposal for ProtoMiggy (rave theme), 2026-11-29.

uniform float iTime;
uniform vec2 iResolution;
uniform sampler2D uNoise;
uniform sampler2D iChannel0;   // audio

uniform float zoomSpeed;       // dive speed (negative = fly out)
uniform float zoomSpeedPhase;        // ∫ zoomSpeed dt, summed by the renderer (replaces iTime * zoomSpeed: a change of zoomSpeed never jumps)
uniform float warp;            // how liquid the pattern is
uniform float colorSpeed;      // palette drift
uniform float colorSpeedPhase;       // ∫ colorSpeed dt, summed by the renderer (replaces iTime * colorSpeed: a change of colorSpeed never jumps)
uniform float symmetry;        // number of mirrored sectors (6 = hexagonal)
uniform vec3  paletteShift;    // phase of the R, G, B cosine waves (the palette's character)
uniform float audioReact;      // 0 = ignore the music

in vec2 v_fragCoord;
out vec4 fragColor;

const float PI = 3.14159265;

float vnoise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return texture(uNoise, (i + u + 0.5) / 256.0).r;
}
float fbm(vec2 p) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) {
        s += a * vnoise(p);
        p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.1;
        a *= 0.5;
    }
    return s;
}
float fbm3(vec2 p) {          // 3 octaves: enough for the intermediate warps
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 3; i++) {
        s += a * vnoise(p);
        p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.1;
        a *= 0.5;
    }
    return s * 1.14;
}
float hexDist(vec2 p) {
    p = abs(p);
    return max(dot(p, vec2(0.5, 0.8660254)), p.x);
}
vec4 hexCoords(vec2 p) {
    const vec2 s = vec2(1.0, 1.7320508);
    vec4 hC = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
    vec4 h = vec4(p - hC.xy * s, p - (hC.zw + 0.5) * s);
    return dot(h.xy, h.xy) < dot(h.zw, h.zw) ? vec4(h.xy, hC.xy) : vec4(h.zw, hC.zw + 0.5);
}
vec3 palette(float x) {
    return 0.5 + 0.5 * cos(6.2831853 * (x + paletteShift));
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / res.y;
    float t = iTime;
    float r = max(length(uv), 1e-3);
    float a = atan(uv.y, uv.x);

    float bass = 0.0;
    for (int i = 2; i < 26; i += 3) bass += texelFetch(iChannel0, ivec2(i, 0), 0).x;
    bass = bass / 8.0 * audioReact;
    float mid = 0.0;
    for (int i = 60; i < 220; i += 20) mid += texelFetch(iChannel0, ivec2(i, 0), 0).x;
    mid = mid / 8.0 * audioReact;

    // log-polar unroll + mirrored folding into 'symmetry' sectors
    float sector = PI / max(symmetry, 1.0);
    float af = abs(mod(a + t * 0.05, 2.0 * sector) - sector);
    float z = log(r) - zoomSpeedPhase;
    vec2 p = vec2(z, af) * 2.2;

    // liquid: twice domain-warped noise
    vec2 q = vec2(fbm3(p + vec2(0.0, t * 0.11)), fbm3(p + vec2(5.2, -t * 0.09)));
    vec2 w = vec2(fbm3(p + q * (1.5 + warp * (1.0 + bass)) + vec2(1.7, 9.2)),
                  fbm3(p + q * 1.5 + vec2(8.3, 2.8) - t * 0.05));
    float f = fbm(p + w * warp * 2.0);

    vec3 col = palette(f * 1.8 + z * 0.15 + colorSpeedPhase * 0.1 + mid * 0.3);
    col *= 0.35 + 1.1 * f * f + 0.25 * length(w);

    // a hex lattice floating in the flow (in the unrolled space, so it zooms with the dive)
    vec4 hx = hexCoords(p * 1.3 + w * 0.6);
    float e = 0.5 - hexDist(hx.xy);
    col += palette(f + 0.5 + t * 0.03) * smoothstep(0.06, 0.0, e) * (0.25 + 0.6 * bass);

    // centre: the light at the end of the dive; edge: darker
    col += palette(t * 0.05) * exp(-r * r * 60.0) * (0.6 + 1.2 * bass);
    col *= (0.8 + 0.4 * bass) * smoothstep(0.52, 0.3, r) + 0.15 * smoothstep(0.5, 0.0, r);

    fragColor = vec4(col, 1.0);
}
