#version 300 es
precision highp float;

// ============================================================
//  Atelier, essai 01, variante B : l'hexagone « animé » (2026-12-15)
//  Même forme et mêmes couleurs que 01_hexagone ; seul le mouvement change : un phrasé.
//  Une phrase d'environ 12 s (au rythme 1) : repos qui respire, élan, rotation d'un coup qui dépasse un peu
//  et se pose (ressort amorti), écho ; puis un 2e geste (pulsation, ou double cran dans l'autre sens).
//  Chaque phrase tire ses instants au hasard (graine = numéro de la phrase) : jamais deux fois la même.
//  Les rotations font toujours un multiple de 60° : l'hexagone retombe sur sa symétrie, rien ne saute.
// ============================================================

uniform float iTime;
uniform vec2 iResolution;
uniform float iBoop;
uniform float iBoopTime;          // s depuis le début du dernier boop, -1 si aucun

uniform float size;               // rayon intérieur de l'hexagone (0.15 comme 01_hexagone)
uniform float speed;              // rythme de vie
uniform float speedPhase;         // ∫ speed dt (le renderer la calcule)
uniform float intensity;          // ampleur des gestes, 0..2
uniform vec3 bgColor;
uniform vec3 hexColor;

in vec2 v_fragCoord;
out vec4 fragColor;

const float TAU = 6.28318530718;
const float DEG = 0.01745329252;

float sdHexagon(vec2 p, float r) {
    const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
    p = abs(p);
    p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
    p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
    return length(p) * sign(p.y);
}
vec2 rot2D(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
// hasard sans sin (Dave Hoskins) : le même sur toutes les cartes graphiques, donc le même sur le PC et sur le Pi
float hash(float n) { n = fract(n * 0.1031 + 0.137); n *= n + 33.33; n *= n + n; return fract(n); }
float seg(float t, float a, float b) { return clamp((t - a) / (b - a), 0.0, 1.0); }
float easeInOut(float x) { return x * x * (3.0 - 2.0 * x); }

// ressort : 0 avant t = 0, monte vite, dépasse un peu, se pose sur 1 (réponse d'un ressort amorti)
float ressort(float t) {
    if (t <= 0.0) return 0.0;
    float a = mix(16.0, 6.0, clamp(intensity * 0.5, 0.0, 1.0));   // amorti : plus d'énergie, plus de dépassement
    float w = 15.0;
    return 1.0 - exp(-a * t) * (cos(w * t) + a / w * sin(w * t));
}
// petit sursaut d'échelle après un impact (0 avant, s'éteint)
float sursaut(float t) { return t <= 0.0 ? 0.0 : exp(-5.0 * t) * sin(12.0 * t); }

// écho : un contour qui part de l'hexagone et s'éloigne en s'effaçant (t = temps depuis l'impact)
float echo(vec2 p, float t, float aa) {
    if (t < 0.0 || t > 0.9) return 0.0;
    float x = t / 0.9;
    float r = size * (1.0 + 0.8 * (1.0 - (1.0 - x) * (1.0 - x)));
    float w = size * 0.035 * (1.0 - x) + aa;
    return smoothstep(w + aa, w - aa, abs(sdHexagon(p, r))) * (1.0 - x) * (1.0 - x);
}

void main() {
    vec2 uv = (v_fragCoord - 0.5 * iResolution.xy) / min(iResolution.x, iResolution.y);
    float aa = 1.5 / min(iResolution.x, iResolution.y);
    float I = intensity;
    float t = speedPhase;

    // ---- la phrase en cours
    const float L = 12.0;
    float k = floor(t / L);
    float u = t - k * L;
    float sens = hash(k + 3.1) > 0.5 ? 1.0 : -1.0;
    float e1 = 2.5 + 1.5 * hash(k);                 // 1er geste : après un repos de 2,5 à 4 s
    float e2 = e1 + 4.0 + 1.5 * hash(k + 31.7);     // 2e geste : 4 à 5,5 s plus tard
    bool pulsation = hash(k + 5.3) < 0.5;

    float angle = 0.0, echelle = 1.0;
    float t1 = -1.0, t2 = -1.0, t3 = -1.0;          // temps depuis chaque écho

    // geste 1 : élan en arrière (0,4 s), puis tour de 60° d'un coup qui se pose
    float elan = easeInOut(seg(u, e1, e1 + 0.4));
    float coup = ressort(u - e1 - 0.4);
    angle += sens * (-8.0 * I * elan + (60.0 + 8.0 * I) * coup) * DEG;
    echelle += -0.05 * I * elan + 0.05 * I * coup + 0.06 * I * sursaut(u - e1 - 0.4);
    t1 = u - e1 - 0.5;

    // geste 2 : pulsation (on se ramasse, on s'ouvre) ou double cran dans l'autre sens
    if (pulsation) {
        float ramasse = easeInOut(seg(u, e2, e2 + 0.3));
        float ouvre = ressort(u - e2 - 0.3);
        echelle += -0.08 * I * ramasse + 0.08 * I * ouvre + 0.10 * I * sursaut(u - e2 - 0.3);
        t2 = u - e2 - 0.35;
    } else {
        angle += -sens * 60.0 * DEG * (ressort(u - e2) + ressort(u - e2 - 0.22));
        echelle += 0.04 * I * (sursaut(u - e2) + sursaut(u - e2 - 0.22));
        t2 = u - e2 - 0.3;
    }

    // ---- boop : il se ramasse une fraction de seconde, sursaute et fait un tour
    float bt = iBoopTime;
    if (bt >= 0.0) {
        float ramasse = 1.0 - (1.0 - seg(bt, 0.0, 0.08)) * (1.0 - seg(bt, 0.0, 0.08));
        float saut = ressort(bt - 0.08);
        echelle += -0.12 * (0.5 + I) * ramasse + 0.12 * (0.5 + I) * saut + 0.16 * (0.5 + I) * sursaut(bt - 0.08);
        angle += 60.0 * DEG * saut;
        t3 = bt - 0.12;
    }

    // ---- respiration permanente : même au repos, il vit
    echelle *= 1.0 + 0.014 * I * sin(TAU * t / 4.2);

    // ---- dessin (pointe en haut, comme 01_hexagone)
    vec2 p = rot2D(uv, 0.5236 + angle);
    float d = sdHexagon(p / echelle, size) * echelle;
    float forme = smoothstep(aa, -aa, d);
    float e = max(echo(p, t1, aa), max(echo(p, t2, aa), echo(p, t3, aa) * 1.0));
    vec3 col = mix(bgColor, hexColor, max(forme, e * 0.8));
    fragColor = vec4(col, 1.0);
}
