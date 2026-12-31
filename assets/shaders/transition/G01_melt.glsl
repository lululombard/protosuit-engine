#version 300 es
precision highp float;

// G01 MELT (Fonte) - for shaders of the same loop: both images are carried by a liquid current, and the
// frontier advances organically, following the bright parts of the incoming image. The outgoing shader
// seems to melt into the next one. 2026-11-30.

in vec2 uv;
uniform sampler2D tex1;      // outgoing
uniform sampler2D tex2;      // incoming
uniform float alpha;         // 0 -> 1
uniform vec2  resolution;
uniform float iTime;
out vec4 fragColor;

const float PI = 3.14159265359;

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
               mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
    return 0.55 * vnoise(p) + 0.3 * vnoise(p * 2.1 + 5.2) + 0.15 * vnoise(p * 4.3 + 1.7);
}
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

void main() {
    float a = alpha;
    float t = iTime * 0.3;
    // the liquid current
    vec2 flow = vec2(fbm(uv * 2.6 + vec2(t, 0.0)), fbm(uv * 2.6 + vec2(7.1, -t))) - 0.5;
    float amp = 0.11 * sin(PI * a);
    vec3 A = texture(tex1, uv + flow * amp * (0.4 + a)).rgb;          // the outgoing image flows away
    vec3 B = texture(tex2, uv - flow * amp * (1.4 - a)).rgb;          // the incoming one flows in
    // organic front: noise + where the incoming image is bright (its light arrives first)
    float field = 0.6 * fbm(uv * 3.3 - vec2(0.0, t)) + 0.4 * (1.0 - clamp(luma(B) * 1.4, 0.0, 1.0));
    float edge = 0.09;
    float level = mix(-edge, 1.0 + edge, a);
    float m = smoothstep(field - edge, field + edge, level);
    vec3 col = mix(A, B, m);
    // a soft glowing seam on the front
    float seam = exp(-pow((level - field) / 0.035, 2.0)) * sin(PI * a);
    col += (A + B) * 0.5 * seam * 0.35 + vec3(0.06) * seam;
    fragColor = vec4(col, 1.0);
}
