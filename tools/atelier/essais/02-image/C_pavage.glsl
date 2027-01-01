#version 300 es
// FICHIER ASSEMBLÉ par outils/assemble.py : modifier _sources/ et _commun/, pas ce fichier.
precision highp float;

// ============================================================
//  Atelier, essai 02, variante C : « Pavage » (2026-12-15)
//  Le geste de l'emblème (essai 01 B) ; l'image vient de l'hexagone qui se cache partout :
//  - l'emblème est fait de 19 petits hexagones (deux couronnes autour d'un centre), joints fins couleur fond ;
//  - à chaque claquement, une vague le traverse du centre vers le bord, puis des tuiles surgissent autour,
//    couronne après couronne, et se rétractent ; certaines sont des cubes vus par un sommet (trois losanges) ;
//  - au repos, quelques tuiles éparses, redistribuées à chaque claquement ;
//  - tout est rigide : les tuiles grandissent ou rétrécissent, elles ne se déforment pas.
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

// grille d'hexagones à plat, voisins à distance 1 : xy = position dans la case, zw = centre de la case
vec4 grille(vec2 p) {
    const vec2 r = vec2(1.7320508, 1.0);
    vec2 a = mod(p, r) - 0.5 * r;
    vec2 b = mod(p - 0.5 * r, r) - 0.5 * r;
    vec2 gv = dot(a, a) < dot(b, b) ? a : b;
    return vec4(gv, p - gv);
}
// numéro de couronne d'un centre de case (0 = centre)
float couronne(vec2 c) {
    float m = max(abs(c.x), max(abs(dot(c, vec2(0.5, 0.8660254))), abs(dot(c, vec2(-0.5, 0.8660254)))));
    return floor(m / 0.8660254 + 0.5);
}
// une tuile : hexagone à plat de rayon intérieur 0.5 * e (cases de taille 1), joint compris
float tuile(vec2 gv, float e, float aa) { return smoothstep(aa, -aa, sdHexagon(gv, 0.5 * e - 0.045)); }

void main() {
    vec2 uv = (v_fragCoord - 0.5 * iResolution.xy) / min(iResolution.x, iResolution.y);
    float aa = 1.5 / min(iResolution.x, iResolution.y);
    float I = intensity;
    Geste g = geste(speedPhase, I);
    float D = size / 2.3;                       // pas des cases : l'emblème (couronnes 0 à 2) a la taille « size »
    float aaC = aa / D;
    vec3 col = bgColor;

    // ---- le décor : cases fixes, couronnes 3 et plus
    vec4 gc = grille(uv / D);
    float k = couronne(gc.zw);
    if (k >= 3.0) {
        float graine = floor(g.crans + 0.5);
        // identifiant entier de la case (le centre calculé varie d'un pixel à l'autre dans les décimales : un hasard
        // tiré dessus rayerait la tuile)
        vec2 id = floor(gc.zw * vec2(1.1547005, 2.0) + 0.5);
        float h = hash2(id * 7.31 + graine * 13.7);
        // au repos : quelques tuiles éparses, petites, plus rares loin du centre
        float eparse = step(h, 0.16 * exp(-(k - 3.0) * 0.25)) * 0.55;
        // après un claquement : les couronnes surgissent l'une après l'autre, puis se rétractent
        float tk = g.impact - (k - 3.0) * 0.07;
        float sort = ressort(tk) * (1.0 - easeInOut(seg(tk, 0.5 + 0.25 * I, 1.3 + 0.25 * I)));
        float surgit = step(hash2(id * 3.17 + graine), 0.35 + 0.25 * I) * sort;
        float e = max(eparse, surgit);
        if (e > 0.01) {
            float m = tuile(gc.xy, e, aaC);
            vec3 c = mod(k, 2.0) < 0.5 ? colorB : colorC;
            // un cube vu par un sommet, de temps en temps : trois losanges aux couleurs de la palette
            if (hash2(id * 1.93 + graine * 0.71) < 0.22) {
                float an = mod(atan(gc.y, gc.x) + PI / 6.0, TAU);   // trois secteurs de 120°
                c = an < TAU / 3.0 ? colorC : an < 2.0 * TAU / 3.0 ? colorB : mix(colorB, bgColor, 0.55);
            }
            col = mix(col, c, m * (eparse > surgit ? 0.7 : 1.0));
        }
    }

    // ---- l'emblème : 19 tuiles, tourné et mis à l'échelle comme un seul objet
    vec2 q = rot2D(uv, g.angle) / g.echelle;
    vec4 ge = grille(q / D);
    float ke = couronne(ge.zw);
    if (ke <= 2.0) {
        // la vague : chaque couronne se ramasse puis revient, du centre vers le bord
        float tv = g.impact - ke * 0.06;
        float vague = tv > 0.0 ? exp(-tv * 7.0) * sin(min(tv * 14.0, PI)) : 0.0;
        float e = 1.0 - 0.35 * I * vague;
        col = mix(col, bgColor, smoothstep(aaC, -aaC, sdHexagon(ge.xy, 0.5)));   // le fond sous l'emblème
        col = mix(col, hexColor, tuile(ge.xy, e, aaC / g.echelle));
    }
    fragColor = vec4(col, 1.0);
}
