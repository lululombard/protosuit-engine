#version 300 es
precision highp float;

// ============================================================
//  PROTOGEN EYE — Shader 02 : Cube isométrique — losanges
//  Les 3 faces s'écartent du centre selon SPLIT
// ============================================================

uniform float iTime;
uniform vec2 iResolution;

in vec2 v_fragCoord;
out vec4 fragColor;

// --- Paramètres (contrôlables via config.yaml / web UI) ---
uniform float size;
uniform float rotSpeed;
uniform float rotSpeedPhase;         // ∫ rotSpeed dt, summed by the renderer (replaces iTime * rotSpeed: a change of rotSpeed never jumps)
uniform vec3 bgColor;
uniform float split;
uniform vec3 colorA;
uniform vec3 colorB;
uniform vec3 colorC;
#define SIZE       size
#define ROT_SPEED  rotSpeed
#define BG_COLOR   bgColor
#define SPLIT      split
#define COLOR_A    colorA
#define COLOR_B    colorB
#define COLOR_C    colorC

// --- Paramètres fixes ---
#define ROT_OFFSET 0.5236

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

const vec2 DIR_A = vec2(-0.5,      0.866025);
const vec2 DIR_B = vec2(-0.5,     -0.866025);
const vec2 DIR_C = vec2( 1.0,      0.0     );

void main() {
    vec2 uv = (v_fragCoord - 0.5 * iResolution.xy) / min(iResolution.x, iResolution.y);

    float angle = mod(ROT_OFFSET + rotSpeedPhase * TAU, PI3);
    vec2 p = rot2D(uv, angle);

    float aa = 1.5 / min(iResolution.x, iResolution.y);
    vec3 col = BG_COLOR;
    float mask;
    vec2 q;

    // Losange A — haut
    q = p - DIR_A * SPLIT;
    if (dot(q, DIR_A) >= dot(q, DIR_B) && dot(q, DIR_A) >= dot(q, DIR_C)) {
        mask = smoothstep(aa, -aa, sdHexagon(q, SIZE));
        col  = mix(col, COLOR_A, mask);
    }

    // Losange B — bas-gauche
    q = p - DIR_B * SPLIT;
    if (dot(q, DIR_B) >= dot(q, DIR_A) && dot(q, DIR_B) >= dot(q, DIR_C)) {
        mask = smoothstep(aa, -aa, sdHexagon(q, SIZE));
        col  = mix(col, COLOR_B, mask);
    }

    // Losange C — bas-droite
    q = p - DIR_C * SPLIT;
    if (dot(q, DIR_C) >= dot(q, DIR_A) && dot(q, DIR_C) >= dot(q, DIR_B)) {
        mask = smoothstep(aa, -aa, sdHexagon(q, SIZE));
        col  = mix(col, COLOR_C, mask);
    }

    fragColor = vec4(col, 1.0);
}
