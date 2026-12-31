#version 300 es
precision highp float;

// G07 SHOCKWAVE - music / audio loop. Like a kick drum: two short pre-pulses make the old image thump,
// then a shock ring leaves the centre. The ring refracts and splits the colours; behind it the new image.
// 2026-11-30.

in vec2 uv;
uniform sampler2D tex1;
uniform sampler2D tex2;
uniform float alpha;
uniform float iTime;
out vec4 fragColor;

vec3 rgbSplit(sampler2D t, vec2 q, vec2 off) {
    return vec3(texture(t, q + off).r, texture(t, q).g, texture(t, q - off).b);
}

void main() {
    vec2 p = uv - 0.5;
    float r = length(p);
    vec2 dir = p / max(r, 1e-4);

    // two thumps on the old image (at 0.08 and 0.22), the zoom kick of a bass hit
    float th = exp(-pow((alpha - 0.08) * 28.0, 2.0)) * 0.6 + exp(-pow((alpha - 0.22) * 28.0, 2.0));
    vec2 q1 = 0.5 + p * (1.0 - 0.06 * th);

    // the shock ring: leaves at 0.28, reaches the edge at ~0.85
    float t = clamp((alpha - 0.28) / 0.6, 0.0, 1.0);
    float R = t * t * (3.0 - 2.0 * t) * 0.62;
    float d = r - R;                                   // > 0 outside the ring (old image)
    float ring = exp(-d * d / 0.0018) * step(0.001, t) * (1.0 - smoothstep(0.85, 1.0, alpha));
    // refraction: pixels near the ring are pushed along the radius
    vec2 off = dir * ring * 0.045;
    vec3 c1 = rgbSplit(tex1, q1 - off, dir * ring * 0.012);
    vec3 c2 = rgbSplit(tex2, uv + off * 0.6 * (1.0 - t), dir * ring * 0.012);
    // behind the ring the new image settles from a small overshoot
    vec2 q2 = 0.5 + p * (1.0 + 0.05 * exp(-max(-d, 0.0) * 9.0) * (1.0 - t));
    c2 = mix(c2, texture(tex2, q2).rgb, 0.5);

    float k = 1.0 - smoothstep(-0.01, 0.02, d);
    vec3 col = mix(c1, c2, k);
    // the ring glows with the colours it carries, plus a white core
    col += (c1 + c2) * 0.5 * ring * 0.7 + vec3(ring * ring) * 0.25;
    // the old image brightens on each thump
    col += c1 * th * 0.25 * (1.0 - k);

    fragColor = vec4(col, 1.0);
}
