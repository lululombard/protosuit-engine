#version 300 es
precision highp float;

// ============================================================
//  PROTOGEN EYE — Shader 01 : Hexagone de base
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
uniform vec3 hexColor;
#define SIZE       size
#define ROT_SPEED  rotSpeed
#define BG_COLOR   bgColor
#define HEX_COLOR  hexColor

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

void main() {
    vec2 uv = (v_fragCoord - 0.5 * iResolution.xy) / min(iResolution.x, iResolution.y);

    float angle = mod(ROT_OFFSET + rotSpeedPhase * TAU, PI3);
    vec2 p = rot2D(uv, angle);

    float d = sdHexagon(p, SIZE);
    float aa = 1.5 / min(iResolution.x, iResolution.y);
    float mask = smoothstep(aa, -aa, d);

    vec3 col = mix(BG_COLOR, HEX_COLOR, mask);
    fragColor = vec4(col, 1.0);
}
