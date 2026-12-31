#version 300 es
precision highp float;

// RAVE - Nuée — 2026-12-06
// D'après un shader Shadertoy (nappes de points lumineux en vagues, caméra qui avance et
// roule, 14 couleurs). Version rave :
//  - chaque kick (détecté dans les basses, ou un tempo fixe en BPM si le micro ne suit pas) gonfle les points, fait
//    flasher la lumière et pousse la caméra en avant ;
//  - la couleur saute à la suivante des 14 tous les `colorEvery` temps ;
//  - les basses soulèvent les vagues, les aigus ajoutent des étincelles blanches ;
//  - le drop (l'énergie qui bondit au-dessus de sa moyenne) accélère tout quelques secondes, avec un strobe modéré.
// Mémoire d'une image à l'autre : l'alpha de quelques pixels du coin (invisibles sur l'écran rond), comme rave_drop.

uniform float iTime;
uniform vec2 iResolution;
uniform sampler2D iChannel0;   // audio : ligne 0 = spectre
uniform sampler2D prevFrame;   // mémoire seulement

uniform float speed;           // avance de la caméra
uniform float speedPhase;      // ∫ speed dt
uniform float waveSpeed;       // houle des nappes
uniform float waveSpeedPhase;  // ∫ waveSpeed dt
uniform float rollSpeed;       // roulis de la caméra
uniform float rollSpeedPhase;  // ∫ rollSpeed dt
uniform float audioReact;      // 0 = ignore le son
uniform float sensitivity;     // détection des kicks (plus haut = plus facile)
uniform float tempoMode;       // 0 = kicks du micro, 1 = tempo fixe (bpm)
uniform float bpm;
uniform float bpmPhase;        // ∫ bpm dt (bpm x secondes)
uniform float colorEvery;      // temps entre deux changements de couleur
uniform float kickPunch;       // force de la réaction au kick
uniform float strobe;          // strobe pendant le drop (0 = aucun)

in vec2 v_fragCoord;
out vec4 fragColor;

const float PI = 3.14159265;
const float LAYER_DISTANCE = 5.;
const int NUM_COLORS = 14;
const vec3 COLS[NUM_COLORS] = vec3[](
    vec3(47, 75, 162) / 255., vec3(233, 71, 245) / 255., vec3(128, 63, 224) / 255., vec3(61, 199, 220) / 255.,
    vec3(222, 51, 150) / 255., vec3(160, 220, 70) / 255., vec3(245, 140, 60) / 255., vec3(38, 178, 133) / 255.,
    vec3(220, 50, 50) / 255., vec3(240, 220, 80) / 255., vec3(180, 90, 240) / 255., vec3(80, 210, 255) / 255.,
    vec3(245, 80, 220) / 255., vec3(70, 200, 100) / 255.);

float band(int a, int b, int step_) {
    float s = 0.0, n = 0.0;
    for (int i = a; i < b; i += step_) { s += texelFetch(iChannel0, ivec2(i, 0), 0).x; n += 1.0; }
    return s / n;
}

vec4 hash41(float p) {
    vec4 p4 = fract(vec4(p) * vec4(.1031, .1030, .0973, .1099));
    p4 += dot(p4, p4.wzxy + 33.33);
    return fract((p4.xxyz + p4.yzzw) * p4.zywx);
}

mat2 rotate(float r) { return mat2(cos(r), -sin(r), sin(r), cos(r)); }

// réglages calculés une fois par pixel, lus par map()
float gWave, gAmp, gRadius;

float get_height(vec2 id, float layer) {
    float t = gWave;
    vec4 h = hash41(layer) * 1000.;
    float o = 0.;
    o += sin((id.x + h.x) * .2 + t) * .3;
    o += sin((id.y + h.y) * .2 + t) * .3;
    o += sin((-id.x + id.y + h.z) * .3 + t) * .3;
    o += sin((id.x + id.y + h.z) * .3 + t) * .4;
    o += sin((id.x - id.y + h.w) * .8 + t) * .1;
    return o * gAmp;
}

float map(vec3 p) {
    const float xz = .3;
    vec3 s = vec3(xz, LAYER_DISTANCE, xz);
    vec3 id = round(p / s);
    float ho = get_height(id.xz, id.y);
    p.y += ho;
    p -= s * id;
    return length(p) - (smoothstep(1.3, -1.3, ho) * .03 * gRadius + .0001);
}

void main() {
    vec2 uv = (2. * v_fragCoord - iResolution.xy) / iResolution.y;
    uv.y *= -1.;

    // ---------------------------------------------------------------- le son, et la mémoire
    float bass = band(1, 25, 3) * audioReact;
    float mid = band(60, 220, 20) * audioReact;
    float high = band(260, 460, 25) * audioReact;
    float energy = bass * .6 + mid * .4;

    float bAvg = texelFetch(prevFrame, ivec2(0, 0), 0).a;    // moyenne des basses
    float envP = texelFetch(prevFrame, ivec2(1, 0), 0).a;    // enveloppe du kick
    float cnt = texelFetch(prevFrame, ivec2(2, 0), 0).a;     // compteur de kicks / 255
    float eAvg = texelFetch(prevFrame, ivec2(3, 0), 0).a;    // moyenne de l'énergie
    float dropP = texelFetch(prevFrame, ivec2(4, 0), 0).a;   // niveau du drop

    // kick du micro : la basse passe nettement au-dessus de sa moyenne, et l'enveloppe est retombée
    float seuil = .06 / max(sensitivity, .1);
    float kickMic = step(seuil, bass - bAvg) * step(envP, .35);
    // tempo fixe : un temps à chaque entier de bpmPhase / 60
    float beats = bpmPhase / 60.;
    float tempoEnv = exp(-fract(beats) * 7.);
    float useTempo = step(.5, tempoMode);

    float env = mix(max(envP * .86, kickMic), tempoEnv, useTempo);
    float n = floor(cnt * 255. + .5) + kickMic * (1. - useTempo);
    float total = float(NUM_COLORS) * max(colorEvery, 1.);
    n = mod(n, total);
    float idx = useTempo > .5 ? mod(floor(beats / max(colorEvery, 1.)), float(NUM_COLORS)) : floor(n / max(colorEvery, 1.));

    float trigger = step(.22 / max(sensitivity, .1), energy - eAvg) * step(dropP, .1);
    float drop = max(dropP - .005, trigger);

    // ---------------------------------------------------------------- la scène
    float k = env * kickPunch;
    gWave = waveSpeedPhase * (1. + drop * .6);
    gAmp = 1. + bass * .8;
    gRadius = 1. + k * .7;

    float roll = rollSpeedPhase * .2;
    float y = sin(roll);
    float ny = smoothstep(-1., 1., y);
    vec3 c = COLS[int(idx)];
    c = mix(c, vec3(1.), clamp(high * .6, 0., .5));                          // aigus : étincelles blanches

    vec3 ro = vec3(0., y * LAYER_DISTANCE * .5, -speedPhase * (1. + drop) - k * .35);
    vec3 rd = normalize(vec3(uv, -1.));
    rd.xy *= rotate(-ny * PI);
    rd.xz *= rotate(sin(rollSpeedPhase * .5) * .4);

    vec3 col = vec3(0.);
    float d = 0.;
    for (int i = 0; i < 30; ++i) {
        vec3 p = ro + rd * d;
        float dt = map(p);
        dt = max(dt * (cos(ny * PI * 2.) * .3 + .5), 1e-3);
        col += (.1 / dt) * c;
        d += dt * .8;
    }
    col = tanh(col * .01 * (1. + k * .6 + mid * .4));

    // drop : un flash blanc sur les kicks, modéré
    float flash = env * drop * strobe * step(.5, fract(iTime * 10.));
    col = mix(col, vec3(1.), flash * .6);

    // ---------------------------------------------------------------- mémoire pour l'image suivante
    float mem = 1.;
    ivec2 px = ivec2(v_fragCoord);
    if (px == ivec2(0, 0)) mem = mix(bAvg, bass, .06);
    if (px == ivec2(1, 0)) mem = env;
    if (px == ivec2(2, 0)) mem = n / 255.;
    if (px == ivec2(3, 0)) mem = mix(eAvg, energy, .05);
    if (px == ivec2(4, 0)) mem = drop;
    fragColor = vec4(col, mem);
}
