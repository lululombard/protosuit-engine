#version 300 es
precision highp float;

// ============================================================
//  PROTOGEN EYE — Shader 03 : Hexagone Rainbow
// ============================================================

uniform float iTime;
uniform vec2 iResolution;

in vec2 v_fragCoord;
out vec4 fragColor;

// --- Paramètres (contrôlables via config.yaml / web UI) ---
uniform float size;
uniform vec3 bgColor;
uniform vec3 hexColor;
uniform float spread;
uniform float speed;
uniform float speedPhase;            // ∫ speed dt, summed by the renderer (replaces iTime * speed: a change of speed never jumps)
uniform float transition;
uniform float rotSpeed;
uniform float rotSpeedPhase;         // ∫ rotSpeed dt, summed by the renderer (replaces iTime * rotSpeed: a change of rotSpeed never jumps)
#define SIZE       size
#define BG_COLOR   bgColor
#define HEX_COLOR  hexColor
#define SPREAD     spread
#define SPEED      speed
#define TRANSITION transition
#define ROT_SPEED  rotSpeed

// --- Paramètres fixes ---
#define ROT_OFFSET 0.5236
#define SMOOTH     0.1

// ============================================================

const float TAU = 6.28318530718;
const float PI3 = 1.04719755120;

float sdHexagon(vec2 p, float r) {
    const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
    p = abs(p);
    p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
    p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
    return length(p) * sign(p.y);
}

vec2 rot2D(vec2 p, float a) {
    float c = cos(a), s = sin(a);
    return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

vec3 hsv2rgb(float h, float s, float v) {
    vec4 K = vec4(1.0, 2.0/3.0, 1.0/3.0, 3.0);
    vec3 p = abs(fract(vec3(h) + K.xyz) * 6.0 - K.www);
    return v * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), s);
}

float hexNorm(vec2 p) {
    float a = abs(dot(p, vec2(0.0,      1.0    )));
    float b = abs(dot(p, vec2(0.866025, 0.5    )));
    float c = abs(dot(p, vec2(0.866025, -0.5   )));
    return max(a, max(b, c));
}

void main() {
    vec2 uv = (v_fragCoord - 0.5 * iResolution.xy) / min(iResolution.x, iResolution.y);
    float angle = mod(ROT_OFFSET + rotSpeedPhase * TAU, PI3);
    vec2 p = rot2D(uv, angle);
    float aa = 1.5 / min(iResolution.x, iResolution.y);

    float apothem = SIZE * 0.866025;
    float hexD = hexNorm(p) - apothem;
    float t = clamp(hexD / max(SPREAD, 0.0001), 0.0, 1.0);
    float offset = mod(speedPhase, 1.0);

    float n_steps = mix(6.0, 256.0, SMOOTH);
    float hue = floor(fract(t + offset) * n_steps) / n_steps;

    vec3 rainbow = hsv2rgb(hue, 1.0, 1.0);

    float edge_hard = step(hexD, SPREAD);
    float edge_soft = 1.0 - smoothstep(0.8 * SPREAD, SPREAD, hexD);
    float edge_fade = mix(edge_hard, edge_soft, SMOOTH);

    float T = clamp(TRANSITION, 0.0, 1.0);
    vec3 outside_col = mix(BG_COLOR, rainbow, edge_fade * step(0.0001, SPREAD) * T);

    float d = sdHexagon(p, SIZE);
    float mask = smoothstep(aa, -aa, d);
    vec3 col = mix(outside_col, HEX_COLOR, mask);

    fragColor = vec4(col, 1.0);
}
