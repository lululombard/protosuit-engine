#version 300 es
precision highp float;

// G02 BLOOM (Eclosion) - for shaders of the same loop: the lights of the incoming image bloom first, with a
// halo, while the outgoing image goes out through its dark parts. The new image seems born from the old
// one's light. 2026-11-30.

in vec2 uv;
uniform sampler2D tex1;
uniform sampler2D tex2;
uniform float alpha;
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
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

// a cheap 5-tap bloom of an image
vec3 glow(sampler2D tex, vec2 p, float r) {
    vec2 o = vec2(r / resolution.y);
    return (texture(tex, p).rgb * 2.0 + texture(tex, p + o * vec2(6.0, 0.0)).rgb + texture(tex, p - o * vec2(6.0, 0.0)).rgb
          + texture(tex, p + o * vec2(0.0, 6.0)).rgb + texture(tex, p - o * vec2(0.0, 6.0)).rgb) / 6.0;
}

void main() {
    float a = alpha;
    vec3 A = texture(tex1, uv).rgb;
    vec3 B = texture(tex2, uv).rgb;
    float n = vnoise(uv * 9.0 + iTime * 0.5);
    // the incoming image appears from its brightest parts
    // (noise weighs more than brightness, so an image bright everywhere still blooms progressively)
    float tB = 1.0 - clamp(luma(B) * 1.5, 0.0, 1.0) * 0.4 - (vnoise(uv * 4.0 - iTime * 0.3) * 0.7 + n * 0.3) * 0.6;
    float mB = smoothstep(tB - 0.1, tB + 0.1, a * 1.05);
    // the outgoing image dims from its darkest parts
    float tA = clamp(luma(A) * 1.5, 0.0, 1.0) * 0.6 + n * 0.4;
    float fadeA = 1.0 - smoothstep(tA - 0.15, tA + 0.15, a * 1.3);
    vec3 col = mix(A * fadeA, B, mB);
    // halo of the newborn light
    float halo = sin(PI * a);
    col += glow(tex2, uv, 3.0) * halo * 0.32 * (1.0 - mB * 0.5);
    fragColor = vec4(col, 1.0);
}
