#version 300 es
precision highp float;

// ============================================================
//  PROTOGEN EYE — Shader 08 : Hex Pulse (v2, 2026-11-30)
//  A hex pavement lifted by the interference of three waves (one from the centre, two from orbiting
//  emitters). v2: the pavement is always there (tiles in a trough stay small and dark instead of
//  vanishing), flat tiles brighter the higher they are (white-hot on the crests), the wave fronts
//  light up in the gaps between the tiles, the emitters glow, and the bass (optional) swells the
//  whole swell. Flat graphics on purpose (no bevel / shadow). Same colours and settings.
// ============================================================

uniform float iTime;
uniform vec2 iResolution;
uniform sampler2D iChannel0;   // audio (optional)

in vec2 v_fragCoord;
out vec4 fragColor;

// --- Paramètres (contrôlables via config.yaml / web UI) ---
uniform float rotSpeed;
uniform float rotSpeedPhase;         // ∫ rotSpeed dt, summed by the renderer (replaces iTime * rotSpeed: a change of rotSpeed never jumps)
uniform vec3 bgColor;
uniform vec3 hexColor;
uniform float speed;
uniform float speedPhase;            // ∫ speed dt, summed by the renderer (replaces iTime * speed: a change of speed never jumps)
uniform float density;
uniform vec3 colorB;
uniform vec3 colorC;
uniform float orbRadius;
uniform float audioReact;     // 0 = ignore the music

#define SIZE       0.1
#define ROT_OFFSET 0.5236
#define GAP        0.012
#define ORB_SPEED  0.07

const float TAU = 6.28318530718;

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

vec2 S2, S3;     // orbiting emitters (set in main)
float field(vec2 q) {
    float w1 = cos(length(q) * density - speedPhase);
    float w2 = cos(length(q - S2) * density * 0.97 - speedPhase * 1.05);
    float w3 = cos(length(q - S3) * density * 1.03 - speedPhase * 0.95);
    return (w1 + w2 + w3) / 3.0;
}
vec3 palette(float f) {               // the original colour mapping (interference -> colours)
    float hue = f * 0.5 + 0.5;
    return mix(mix(hexColor, colorB, hue), colorC, max(0.0, hue * 2.0 - 1.0));
}

void main() {
    vec2 uv = (v_fragCoord - 0.5 * iResolution.xy) / min(iResolution.x, iResolution.y);
    float aa = 1.5 / min(iResolution.x, iResolution.y);
    float angle = mod(ROT_OFFSET + rotSpeedPhase * TAU, TAU);
    vec2 p = rot2D(uv, angle);

    float a2 = iTime * ORB_SPEED * TAU;
    float a3 = iTime * ORB_SPEED * TAU * 0.71 + TAU / 3.0;
    S2 = vec2(cos(a2), sin(a2)) * orbRadius;
    S3 = vec2(cos(a3), sin(a3)) * orbRadius;

    float bass = 0.0;
    for (int i = 2; i < 26; i += 3) bass += texelFetch(iChannel0, ivec2(i, 0), 0).x;
    bass = bass / 8.0 * audioReact;

    vec2 local  = hexTile(p, SIZE);
    vec2 center = p - local;

    // ---- the tile: height from the interference at its centre (never fully gone)
    float f = field(center);
    float h = clamp(0.5 + 0.5 * f + 0.25 * bass, 0.0, 1.0);
    float drawR = (SIZE - GAP) * mix(0.32, 1.0, pow(h, 1.3));
    float d = sdHexagon(local, drawR);
    float mask = smoothstep(aa, -aa, d);
    vec3 base = palette(f);
    base = mix(mix(colorB, colorC, 0.25) * 0.55, base, smoothstep(0.15, 0.7, h));   // troughs stay coloured, not grey

    vec3 col = bgColor;

    // wave fronts lighting up in the gaps (the field evaluated at the pixel itself)
    float fp = field(p);
    float crest = exp(-pow((fp - 0.55) * 6.0, 2.0));
    col += mix(palette(fp), vec3(1.0), 0.25) * crest * 0.9 * (1.0 - mask);
    // light spilling from the tile onto its surroundings
    col += base * exp(-max(d, 0.0) * 90.0) * h * h * 0.45 * (1.0 - mask);

    // the tile: flat, brighter when higher, white-hot on the crests
    vec3 top = base * (0.18 + 0.95 * h);
    top = mix(top, mix(base, vec3(1.0), 0.65), smoothstep(0.82, 1.0, h));
    col = mix(col, top, mask);

    // (the three wave emitters are no longer drawn as glowing dots: only their waves show, 2026-11-30)

    fragColor = vec4(col, 1.0);
}
