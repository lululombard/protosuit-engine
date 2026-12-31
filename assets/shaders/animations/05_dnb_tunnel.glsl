#version 300 es
precision highp float;

// ============================================================
//  PROTOGEN EYE — Shader 05 : DnB Tunnel (v2, 2026-11-29)
//  A real hexagonal tunnel in perspective, rushing at the tempo: panelled walls with lit seams,
//  rings flashing on every beat (bpm, or the real kicks when the mic hears music), speed streaks
//  along the walls, a little FOV punch on the beat, and the classic hex core with its beat pulse
//  at the vanishing point. transition: 0 = static hexagon (template), 1 = full tunnel.
// ============================================================

uniform float iTime;
uniform vec2 iResolution;
uniform sampler2D iChannel0;   // audio (optional: real kicks)

in vec2 v_fragCoord;
out vec4 fragColor;

// --- Paramètres (contrôlables via config.yaml / web UI) ---
uniform vec3 bgColor;
uniform vec3 hexColor;
uniform float speed;
uniform float intensity;
uniform vec3 colorB;
uniform vec3 colorC;
uniform float bpm;
uniform float bpm_speedPhase;        // ∫ bpm * speed dt, summed by the renderer (replaces iTime * bpm * speed)
uniform float bpmPhase;              // ∫ bpm dt, summed by the renderer (replaces iTime * bpm: a change of bpm never jumps)
uniform float transition;
uniform float rotSpeed;
uniform float rotSpeedPhase;         // ∫ rotSpeed dt, summed by the renderer (replaces iTime * rotSpeed: a change of rotSpeed never jumps)
uniform float coreSpin;              // turns/s of the core hexagon and its pulse ring on their own (2026-12-06: the drop of
uniform float coreSpinPhase;         // "Animation": tunnel one way, core the other) ; ∫ coreSpin dt (renderer)
uniform float audioReact;      // 0 = tempo only, 1 = the real kicks also drive the flashes
uniform float beatDiv;         // beats between two flashes (1 = every beat, 2 = half-time, 4 = every bar)
#define BG_COLOR    bgColor
#define HEX_COLOR   hexColor
#define SPEED       speed
#define INTENSITY   intensity
#define COLOR_B     colorB
#define COLOR_C     colorC
#define BPM         bpm
#define TRANSITION  transition
#define ROT_SPEED   rotSpeed

// --- Paramètres fixes ---
#define SIZE        0.1
#define ROT_OFFSET  0.5236
#define WALL        0.25        // tunnel apothem (world units)
#define RING_SPACE  0.35        // distance between rings (world units)
#define BEAT_FLASH  0.2
#define CORE_PULSE  1.0

// ============================================================

const float PI  = 3.14159265359;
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

// hexagonal "radius": faces with normals at 30, 90, 150... degrees
float hexNorm(vec2 p) {
    float a = abs(dot(p, vec2(0.0,      1.0   )));
    float b = abs(dot(p, vec2(0.866025, 0.5   )));
    float c = abs(dot(p, vec2(0.866025, -0.5  )));
    return max(a, max(b, c));
}

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv  = (v_fragCoord - 0.5 * res) / min(res.x, res.y);
    float aa = 1.5 / min(res.x, res.y);
    float T  = clamp(TRANSITION, 0.0, 1.0);

    // wrapped on a full turn, not on 60°: the tunnel repeats every 60° but its streaks and lit panels do not
    // (they are drawn per face), so a 60° wrap made them jump back each time it came round (2026-12-06)
    float angle = mod(ROT_OFFSET + rotSpeedPhase * 6.28318530718, 6.28318530718);
    vec2  p     = rot2D(uv, angle);

    // ---- the beat: tempo, and the real kicks when there is music
    float beatsPerSec = BPM / 60.0;
    float beatPhase = fract(bpmPhase / 60.0 / max(beatDiv, 1.0));   // flashes every beatDiv beats
    float beat = pow(1.0 - beatPhase, 4.0);
    float bass = 0.0;
    for (int i = 2; i < 26; i += 3) bass += texelFetch(iChannel0, ivec2(i, 0), 0).x;
    beat = max(beat, smoothstep(0.45, 0.9, bass / 8.0) * audioReact * 0.7);

    // ---- tunnel in perspective: depth from the hexagonal radius
    vec2  q = p * (1.0 - 0.04 * beat);                      // FOV punch
    float r = hexNorm(q);
    float z = WALL / max(r, 1e-3);                           // distance along the tunnel
    float v = (z + bpm_speedPhase / 60.0 * RING_SPACE) / RING_SPACE;   // one ring per beat at speed 1
    float ringIdx = floor(v);
    float fr = fract(v);

    // position across the face (-1..1) and face index
    float ang = atan(q.y, q.x);
    float k   = floor((ang - PI / 6.0) / PI3 + 0.5);
    float fa  = PI / 6.0 + k * PI3;
    vec2  pf  = rot2D(q, -fa);
    float u   = pf.y / max(pf.x, 1e-4) / 0.57735;

    // ring colours cycle like the original
    float ci = mod(ringIdx, 3.0);
    vec3 ringCol = ci < 0.5 ? HEX_COLOR : (ci < 1.5 ? COLOR_B : COLOR_C);

    // seams, anti-aliased, fading where they get finer than a pixel (near the vanishing point)
    float fwV = fwidth(v), fwU = fwidth(u);
    float fine = smoothstep(0.9, 0.35, fwV);
    float seamR = (1.0 - smoothstep(0.0, max(0.05, fwV * 1.5), min(fr, 1.0 - fr))) * fine;
    float seamC = 1.0 - smoothstep(0.0, max(0.03, fwU * 1.5), 1.0 - abs(u));
    float seamM = (1.0 - smoothstep(0.0, max(0.012, fwU * 1.5), abs(u))) * fine;

    // some panels light up on the beat
    float ph = hash21(vec2(ringIdx, k + 11.0));
    float panelLit = step(0.84, ph) * (0.25 + 0.75 * beat) * fine;

    // speed streaks: dashes running along 8 lanes per face, faster than the walls
    float lanePos = (u * 0.5 + 0.5) * 8.0;
    float lh = hash21(vec2(floor(lanePos), k + 3.0));
    float sv = fract(v * 0.3 - bpm_speedPhase / 60.0 * 0.35 + lh * 10.0);
    float dash = smoothstep(0.0, 0.03, sv) * smoothstep(0.22, 0.03, sv) * step(0.68, lh)
               * smoothstep(0.45, 0.15, abs(fract(lanePos) - 0.5)) * fine;

    // lighting: each face a little different, near rings flash on the beat, far walls in the fog
    float faceShade = 0.55 + 0.45 * max(0.0, dot(vec2(cos(fa), sin(fa)), vec2(-0.29, 0.96)));
    float flash = beat * exp(-z * 0.25);
    vec3 wall = ringCol * (0.02 + 0.025 * faceShade);
    wall += ringCol * panelLit * (0.08 + 0.35 * fr * fr);       // lit panels glow towards their front seam
    wall += ringCol * seamR * (0.6 + 1.4 * flash);
    wall += mix(ringCol, vec3(1.0), 0.3) * seamC * 0.8;
    wall += ringCol * seamM * 0.22;
    wall += mix(COLOR_C, vec3(1.0), 0.5) * dash;
    float fog = exp(-z * 0.16);
    vec3 tunnelCol = BG_COLOR + wall * faceShade * fog * INTENSITY;
    tunnelCol += mix(HEX_COLOR, COLOR_B, 0.5) * exp(-r * 28.0) * 0.45;        // light at the end
    tunnelCol += vec3(beat * BEAT_FLASH * T * 0.3);

    // ---- beat pulse ring + core hexagon (the original identity), turning on their own with coreSpin
    p = rot2D(p, coreSpinPhase * 6.28318530718);
    float pulseR    = SIZE + beatPhase * (0.85 - SIZE);
    float pulseDist = abs(hexNorm(p) - pulseR);
    float pulseRing = smoothstep(SIZE * 0.08, 0.0, pulseDist) * pow(1.0 - beatPhase, 2.0) * T;
    tunnelCol += mix(COLOR_B, COLOR_C, beatPhase) * 2.5 * max(BEAT_FLASH, CORE_PULSE) * pulseRing;

    float dCore    = sdHexagon(p, SIZE);
    float coreMask = smoothstep(aa, -aa, dCore);
    vec3  coreCol  = COLOR_C * (0.75 + 0.25 * pow(1.0 - beatPhase, 4.0) * CORE_PULSE);
    tunnelCol = mix(tunnelCol, coreCol, coreMask * clamp(CORE_PULSE, 0.0, 1.0));
    tunnelCol += COLOR_C * exp(-max(dCore, 0.0) * 60.0) * 0.35 * (0.5 + beat);   // core glow

    vec3 templateCol = mix(BG_COLOR, HEX_COLOR, coreMask);
    vec3 col = mix(templateCol, tunnelCol, T);
    fragColor = vec4(col, 1.0);
}
