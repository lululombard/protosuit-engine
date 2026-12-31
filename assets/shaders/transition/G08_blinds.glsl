#version 300 es
precision highp float;

// G08 BLINDS - noir loop. Venetian blinds tilt shut over the old scene (slanted light between the slats,
// like a detective's office at night), film grain, then they open again onto the new one. 2026-11-30.

in vec2 uv;
uniform sampler2D tex1;
uniform sampler2D tex2;
uniform float alpha;
uniform float iTime;
out vec4 fragColor;

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

void main() {
    vec2 p = uv - 0.5;
    // slats slightly tilted, as the light comes through a window at an angle
    vec2 q = vec2(p.x * 0.97 + p.y * 0.26, -p.x * 0.26 + p.y * 0.97);
    float N = 11.0;
    float s = fract(q.y * N);

    // closing then opening; slats close from the top a little before the bottom
    float lag = (0.5 - uv.y) * 0.12;
    float a = clamp(alpha + lag, 0.0, 1.0);
    float c = sin(clamp((a - 0.05) / 0.9, 0.0, 1.0) * 3.14159265);     // 0 open, 1 shut
    c = pow(c, 0.8);

    vec3 img = a < 0.5 ? texture(tex1, uv).rgb : texture(tex2, uv).rgb;
    // each slat is a strip whose lit width shrinks as it turns
    float open = 1.0 - c;
    float lit = smoothstep(0.0, 0.04, s - c * 0.98) ;
    // a bright edge where the light catches the slat
    float edge = exp(-pow((s - c * 0.98) * 40.0, 2.0)) * c * 0.6;
    // a little desaturation while it is dark
    float l = dot(img, vec3(0.299, 0.587, 0.114));
    img = mix(img, vec3(l), c * 0.6);
    vec3 col = img * mix(0.04, 1.0, lit) * mix(1.0, 1.15, c) + vec3(1.0, 0.92, 0.78) * edge * (0.25 + l);
    // film grain, stronger in the middle of the transition
    float gr = hash21(uv * 720.0 + fract(iTime * 23.0) * 91.0) - 0.5;
    col += gr * 0.08 * sin(alpha * 3.14159265);

    fragColor = vec4(max(col, 0.0), 1.0);
}
