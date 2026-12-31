#version 300 es
precision highp float;

// HEX - Hex Shield
// The round screen is an energy shield seen from the front: a sphere of hexagonal cells with a
// bright Fresnel rim, cells shimmering softly. Every few seconds something hits it: a flash at the
// impact and a ripple running across the cells. The bass makes the whole shield pulse.
// Proposal for ProtoMiggy (proto / hexagon theme), 2026-11-29.

uniform float iTime;
uniform vec2 iResolution;
uniform sampler2D uNoise;
uniform sampler2D iChannel0;   // audio

uniform vec3  shieldColor;     // cells and rim
uniform vec3  impactColor;     // impact flash
uniform float hexScale;        // cells across the shield
uniform float impactRate;      // impacts per 4 seconds (roughly)
uniform float impactRatePhase;       // ∫ impactRate dt, summed by the renderer (replaces iTime * impactRate: a change of impactRate never jumps)
uniform float audioReact;      // 0 = ignore the music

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

vec4 hexCoords(vec2 p) {
    const vec2 s = vec2(1.0, 1.7320508);
    vec4 hC = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
    vec4 h = vec4(p - hC.xy * s, p - (hC.zw + 0.5) * s);
    return dot(h.xy, h.xy) < dot(h.zw, h.zw) ? vec4(h.xy, hC.xy) : vec4(h.zw, hC.zw + 0.5);
}
float hexDist(vec2 p) {
    p = abs(p);
    return max(dot(p, vec2(0.5, 0.8660254)), p.x);
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / res.y;
    float t = iTime;
    float r = length(uv) / 0.47;

    float b = 0.0;
    for (int i = 2; i < 26; i += 3) b += texelFetch(iChannel0, ivec2(i, 0), 0).x;
    b = b / 8.0 * audioReact;

    vec3 col = vec3(0.0, 0.006, 0.02);

    if (r < 1.0) {
        float z = sqrt(1.0 - r * r);
        vec2 sp = uv / (0.35 + 0.65 * z);                    // cells bend around the sphere
        vec4 hx = hexCoords(sp * hexScale);
        float e = 0.5 - hexDist(hx.xy);
        vec2 cc = hx.zw * vec2(1.0, 1.7320508) / hexScale;
        float fres = pow(1.0 - z, 2.5);
        float shimmer = vnoise(hx.zw * 3.1 + t * 0.8);

        float ring = 0.0, hit = 0.0;
        float per = 4.0 / max(impactRate, 0.05);
        for (int k = 0; k < 3; k++) {
            float fk = float(k);
            float cy = impactRatePhase / 4.0 + fk / 3.0;          // cycles (per = 4 / impactRate)
            float n = floor(cy);
            float age = (cy - n) * per;
            vec2 P = (vec2(hash21(vec2(n, fk)), hash21(vec2(fk, n + 3.0))) - 0.5) * 0.75;
            float d = length(cc - P);
            ring += exp(-pow((d - age * 0.55) * 13.0, 2.0)) * exp(-age * 1.4);
            hit += exp(-d * 11.0) * exp(-age * 3.5);
        }

        float fw = fwidth(e);                            // cell edge width in pixels: anti-aliasing
        float line = smoothstep(0.05 + fw, 0.0, e) * smoothstep(0.14, 0.04, fw);
        col += shieldColor * line * (0.12 + 0.55 * fres + ring * 1.4 + b * 0.5);
        col += shieldColor * smoothstep(0.07, 0.3, e) * (0.04 + 0.06 * shimmer + ring * 0.3 + b * 0.08);
        col += shieldColor * smoothstep(0.1, 0.2, fw) * 0.12 * fres;   // where cells are too small: smooth glow
        col += impactColor * hit * (1.4 * smoothstep(0.0, 0.25, e) + 2.0 * line);
        col += shieldColor * fres * 0.2;
        col += shieldColor * smoothstep(0.92, 1.0, r) * 0.5;
    } else {
        col += shieldColor * exp(-(r - 1.0) * 25.0) * (0.35 + 0.3 * b);
    }

    fragColor = vec4(col, 1.0);
}
