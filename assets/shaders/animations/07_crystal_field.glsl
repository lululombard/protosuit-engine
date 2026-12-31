#version 300 es
precision highp float;

// ============================================================
//  PROTOGEN EYE — Shader 07 : Crystal Field
// ============================================================

uniform float iTime;
uniform vec2 iResolution;

in vec2 v_fragCoord;
out vec4 fragColor;

// --- Paramètres (contrôlables via config.yaml / web UI) ---
uniform float size;
uniform vec3 bgColor;
uniform vec3 hexColor;
uniform float speed;
uniform float speedPhase;            // ∫ speed dt, summed by the renderer (replaces iTime * speed: a change of speed never jumps)
uniform float density;
uniform vec3 colorB;
uniform vec3 colorC;
uniform float rotSpeed;
uniform float rotSpeedPhase;         // ∫ rotSpeed dt, summed by the renderer (replaces iTime * rotSpeed: a change of rotSpeed never jumps)
#define SIZE       size
#define BG_COLOR   bgColor
#define HEX_COLOR  hexColor
#define SPEED      speed
#define DENSITY    density
#define COLOR_B    colorB
#define COLOR_C    colorC
#define ROT_SPEED  rotSpeed

// --- Paramètres fixes ---
#define ROT_OFFSET 0.5236
#define GAP        0.005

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

vec2 hexTile(vec2 p, float r) {
    vec2 per = vec2(r * 3.46410, r * 2.0);
    vec2 hp  = per * 0.5;
    vec2 a   = mod(p, per) - hp;
    vec2 b   = mod(p - hp, per) - hp;
    return dot(a, a) < dot(b, b) ? a : b;
}

void main() {
    vec2 uv = (v_fragCoord - 0.5 * iResolution.xy) / min(iResolution.x, iResolution.y);

    float angle = mod(ROT_OFFSET + rotSpeedPhase * TAU, PI3);
    vec2 p = rot2D(uv, angle);

    vec2 local  = hexTile(p, SIZE);
    vec2 center = p - local;

    float dist  = length(center);
    float wave  = dist * DENSITY - speedPhase;
    float phase = fract(wave);

    float bright = pow(max(0.0, 1.0 - phase * 2.5), 2.0);

    float ringIdx = mod(floor(wave), 3.0);
    vec3 hexCol = HEX_COLOR;
    if (ringIdx > 0.5) hexCol = COLOR_B;
    if (ringIdx > 1.5) hexCol = COLOR_C;
    hexCol *= bright;

    float aa   = 1.5 / min(iResolution.x, iResolution.y);
    float d    = sdHexagon(local, SIZE - GAP);
    float mask = smoothstep(aa, -aa, d);

    vec3 col = mix(BG_COLOR, hexCol, mask);
    fragColor = vec4(col, 1.0);
}
