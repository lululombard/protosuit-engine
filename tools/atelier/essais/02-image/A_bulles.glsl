#version 300 es
// FICHIER ASSEMBLÉ par outils/assemble.py : modifier _sources/ et _commun/, pas ce fichier.
precision highp float;

// ============================================================
//  Atelier, essai 02, variante A : « Bulles » (2026-12-15)
//  Le geste de l'emblème (essai 01 B) ; l'image vient de la trame de points (Muse Dash, Spider-Verse, Nammac) :
//  - points posés sur une grille hexagonale ; leur taille fait les dégradés et les zones de couleur ;
//  - l'écran est coupé en deux par une ligne blanche qui tourne d'un cran (60°) à chaque claquement :
//    côté nuit (fond bleu nuit, points bleu électrique) et côté jour (fond bleu électrique, points bleu clair) ;
//  - autour de l'emblème, les points grossissent jusqu'à se toucher : un halo fait de points, pas de flou ;
//  - chaque claquement envoie une onde de gros points qui part de l'emblème.
// ============================================================
// ---------------------------------------------------------------- commun aux variantes de l'essai 02
// (copié en tête de chaque variante par assemble.py : chaque .glsl reste autonome, comme sur le Pi)
uniform float iTime;
uniform vec2 iResolution;
uniform float iBoop;
uniform float iBoopTime;          // s depuis le début du dernier boop, -1 si aucun

uniform float size;               // rayon intérieur de l'emblème
uniform float speed;              // rythme de vie
uniform float speedPhase;         // ∫ speed dt (le renderer la calcule)
uniform float intensity;          // ampleur des gestes, 0..2
uniform vec3 bgColor;             // fond
uniform vec3 hexColor;            // l'emblème
uniform vec3 colorB;              // couleur principale (bleu électrique de la tête)
uniform vec3 colorC;              // couleur secondaire (bleu clair de la tête)

in vec2 v_fragCoord;
out vec4 fragColor;

const float TAU = 6.28318530718;
const float PI = 3.14159265359;
const float DEG = 0.01745329252;

float sdHexagon(vec2 p, float r) {           // hexagone à plat (côté en haut), r = rayon intérieur
    const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
    p = abs(p);
    p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
    p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
    return length(p) * sign(p.y);
}
vec2 rot2D(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
// hasard sans sin (Dave Hoskins) : le même sur toutes les cartes graphiques, donc sur le PC et sur le Pi
float hash(float n) { n = fract(n * 0.1031 + 0.137); n *= n + 33.33; n *= n + n; return fract(n); }
float hash2(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float seg(float t, float a, float b) { return clamp((t - a) / (b - a), 0.0, 1.0); }
float easeInOut(float x) { return x * x * (3.0 - 2.0 * x); }
float easeOut(float x) { return 1.0 - (1.0 - x) * (1.0 - x); }

// ressort : 0 avant t = 0, monte vite, dépasse un peu, se pose sur 1
float ressort(float t) {
    if (t <= 0.0) return 0.0;
    float a = mix(16.0, 6.0, clamp(intensity * 0.5, 0.0, 1.0));
    float w = 15.0;
    return 1.0 - exp(-a * t) * (cos(w * t) + a / w * sin(w * t));
}
float sursaut(float t) { return t <= 0.0 ? 0.0 : exp(-5.0 * t) * sin(12.0 * t); }

// Le geste de l'emblème (celui de la variante B de l'essai 01, la mieux notée) : une phrase de 12 s (rythme 1),
// repos qui respire, élan, tour de 60° d'un coup qui se pose, puis pulsation ou double cran ; le boop le fait
// sursauter. Rigide : il tourne et change d'échelle, il ne se déforme jamais.
//   angle, echelle : l'emblème ; impact : s depuis le dernier claquement (99 si aucun dans la phrase) ;
//   crans : compte continu des claquements (2 par phrase) pour faire avancer le décor d'un cran à chaque fois.
struct Geste { float angle; float echelle; float impact; float crans; };

Geste geste(float t, float I) {
    Geste g = Geste(0.0, 1.0, 99.0, 0.0);
    const float L = 12.0;
    float k = floor(t / L);
    float u = t - k * L;
    float sens = hash(k + 3.1) > 0.5 ? 1.0 : -1.0;
    float e1 = 2.5 + 1.5 * hash(k);
    float e2 = e1 + 4.0 + 1.5 * hash(k + 31.7);
    bool pulsation = hash(k + 5.3) < 0.5;

    float elan = easeInOut(seg(u, e1, e1 + 0.4));
    float c1 = ressort(u - e1 - 0.4);
    g.angle += sens * (-8.0 * I * elan + (60.0 + 8.0 * I) * c1) * DEG;
    g.echelle += -0.05 * I * elan + 0.05 * I * c1 + 0.06 * I * sursaut(u - e1 - 0.4);
    if (u - e1 - 0.4 >= 0.0) g.impact = u - e1 - 0.4;
    float cr = c1;

    if (pulsation) {
        float ramasse = easeInOut(seg(u, e2, e2 + 0.3));
        float ouvre = ressort(u - e2 - 0.3);
        g.echelle += -0.08 * I * ramasse + 0.08 * I * ouvre + 0.10 * I * sursaut(u - e2 - 0.3);
        if (u - e2 - 0.3 >= 0.0) g.impact = u - e2 - 0.3;
        cr += ouvre;
    } else {
        float ra = ressort(u - e2), rb = ressort(u - e2 - 0.22);
        g.angle += -sens * 60.0 * DEG * (ra + rb);
        g.echelle += 0.04 * I * (sursaut(u - e2) + sursaut(u - e2 - 0.22));
        if (u - e2 >= 0.0) g.impact = u - e2 >= 0.22 ? u - e2 - 0.22 : u - e2;
        cr += 0.5 * (ra + rb);
    }
    g.crans = 2.0 * k + cr;

    float bt = iBoopTime;
    if (bt >= 0.0) {
        float e = 0.5 + I;
        float ramasse = easeOut(seg(bt, 0.0, 0.08));
        float saut = ressort(bt - 0.08);
        g.echelle += -0.12 * e * ramasse + 0.12 * e * saut + 0.16 * e * sursaut(bt - 0.08);
        g.angle += 60.0 * DEG * saut;
        if (bt >= 0.08) g.impact = min(g.impact, bt - 0.08);
    }
    g.echelle *= 1.0 + 0.014 * I * sin(TAU * t / 4.2);
    return g;
}
// ---------------------------------------------------------------- fin du commun

void main() {
    vec2 uv = (v_fragCoord - 0.5 * iResolution.xy) / min(iResolution.x, iResolution.y);
    float aa = 1.5 / min(iResolution.x, iResolution.y);
    float I = intensity;
    Geste g = geste(speedPhase, I);

    // la coupure : tourne d'un cran par claquement (le ressort la fait se poser)
    float ac = 0.35 + g.crans * PI / 3.0;
    vec2 n = vec2(cos(ac), sin(ac));
    float cote = dot(uv, n);
    float jour = smoothstep(-aa, aa, cote);

    // la trame : grille hexagonale de points
    float pas = 0.030;
    vec2 p = uv / pas;
    const vec2 r = vec2(1.0, 1.7320508);
    vec2 a = mod(p, r) - 0.5 * r;
    vec2 b = mod(p - 0.5 * r, r) - 0.5 * r;
    vec2 gv = dot(a, a) < dot(b, b) ? a : b;
    vec2 centre = (p - gv) * pas;                          // centre du point, en coordonnées écran

    // distance du point à l'emblème (même rotation, même échelle que lui)
    vec2 pe = rot2D(centre, 0.5236 + g.angle);
    float dh = max(sdHexagon(pe / g.echelle, size) * g.echelle, 0.0);
    float halo = exp(-dh / (0.07 + 0.03 * I));
    // l'onde du claquement : un anneau de gros points qui s'éloigne et s'éteint
    float front = g.impact * (0.55 + 0.2 * I);
    float onde = exp(-pow((dh - front) / 0.045, 2.0)) * exp(-g.impact * 1.6);
    // côté jour, un dégradé de la coupure vers le bord (les points s'effacent en s'éloignant de la ligne)
    float bord = exp(-abs(cote) / 0.22);

    float rNuit = 0.10 + 0.95 * clamp(halo + onde, 0.0, 1.0);
    float rJour = 0.10 + 0.95 * clamp(max(halo, 0.65 * bord) + onde, 0.0, 1.0);
    float rayon = mix(rNuit, rJour, step(0.0, dot(centre, n))) * 0.5 * pas;   // un point garde le côté de son centre
    float pt = smoothstep(aa, -aa, length(gv) * pas - rayon);

    vec3 nuit = mix(bgColor, colorB, pt);
    vec3 jourC = mix(colorB, colorC, pt);
    vec3 col = mix(nuit, jourC, jour);

    // la ligne de coupure, blanche, nette
    col = mix(col, hexColor, smoothstep(0.004 + aa, 0.004 - aa, abs(cote)));

    // l'emblème
    vec2 q = rot2D(uv, 0.5236 + g.angle);
    float d = sdHexagon(q / g.echelle, size) * g.echelle;
    // une bordure couleur fond autour de l'emblème : il se détache de la trame
    col = mix(col, bgColor, smoothstep(aa, -aa, d - 0.012));
    col = mix(col, hexColor, smoothstep(aa, -aa, d));
    fragColor = vec4(col, 1.0);
}
