#version 300 es
precision highp float;

// G04 WARP (Saut) - between loops: a jump to hyperspace. The old image rushes into the centre with a radial
// blur up to a flash, then the new image bursts out of the centre and settles. 2026-11-30.

in vec2 uv;
uniform sampler2D tex1;
uniform sampler2D tex2;
uniform float alpha;
uniform vec2  resolution;
uniform float iTime;
out vec4 fragColor;

vec3 radialBlur(sampler2D tex, vec2 p, float zoom, float blur) {
    vec2 c = p - 0.5;
    vec3 acc = vec3(0.0);
    for (int i = 0; i < 8; i++) {
        float f = 1.0 - blur * float(i) / 8.0;
        acc += texture(tex, 0.5 + c * zoom * f).rgb;
    }
    return acc / 8.0;
}

void main() {
    float a = alpha;
    vec3 col;
    if (a < 0.5) {
        float k = a / 0.5;                                    // 0 -> 1
        col = radialBlur(tex1, uv, 1.0 - 0.55 * k * k, 0.35 * k);   // rushes towards the centre
        col = mix(col, vec3(1.0), smoothstep(0.55, 1.0, k) * 0.9);
    } else {
        float k = (a - 0.5) / 0.5;                            // 0 -> 1
        col = radialBlur(tex2, uv, 0.35 + 0.65 * k, 0.4 * (1.0 - k));  // bursts out of the centre
        col = mix(col, vec3(1.0), (1.0 - smoothstep(0.0, 0.45, k)) * 0.9);
    }
    // streaks of light during the jump
    vec2 c = uv - 0.5;
    float ang = atan(c.y, c.x);
    float streak = pow(abs(sin(ang * 40.0 + floor(ang * 7.0))), 30.0) * smoothstep(0.05, 0.5, length(c));
    col += vec3(0.8, 0.9, 1.0) * streak * sin(3.14159 * a) * 0.5;
    fragColor = vec4(col, 1.0);
}
