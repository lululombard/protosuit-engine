#version 300 es
// FICHIER ASSEMBLÉ par outils/assemble.py : modifier _sources/ et _commun/, pas ce fichier.
precision highp float;

// ============================================================
//  Atelier, essai 02, variante B : « Habillage de course » (2026-12-15)
//  Le geste de l'emblème (essai 01 B) ; l'image vient du graphisme de course (Wipeout, Passenger Princess) :
//  - trois arcs bleu clair qui tournent d'un cran (30°, en sens inverse) à chaque claquement ;
//  - une couronne de graduations qui se remplit comme une jauge après chaque claquement, puis s'éteint ;
//  - en bas, un bandeau bleu électrique aux chevrons qui défilent, avec un chrono découpé dedans ;
//  - en haut, un bloc bleu clair : le compteur de claquements (comme un compteur de tours) ;
//  - aplats et découpes, pas de lueur.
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

float sdSegment(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a, ba = b - a;
    return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}
// chiffre à 7 segments, italique ; p : boîte x 0..1, y 0..2 ; renvoie la distance aux segments allumés
float seg7(vec2 p, int d) {
    int m = d == 0 ? 0x3F : d == 1 ? 0x06 : d == 2 ? 0x5B : d == 3 ? 0x4F : d == 4 ? 0x66 :
            d == 5 ? 0x6D : d == 6 ? 0x7D : d == 7 ? 0x07 : d == 8 ? 0x7F : 0x6F;
    p.x -= (p.y - 1.0) * 0.2;
    float r = 1e3;
    if ((m & 1) != 0)  r = min(r, sdSegment(p, vec2(0.22, 1.86), vec2(0.78, 1.86)));
    if ((m & 2) != 0)  r = min(r, sdSegment(p, vec2(0.9, 1.1), vec2(0.9, 1.74)));
    if ((m & 4) != 0)  r = min(r, sdSegment(p, vec2(0.9, 0.26), vec2(0.9, 0.9)));
    if ((m & 8) != 0)  r = min(r, sdSegment(p, vec2(0.22, 0.14), vec2(0.78, 0.14)));
    if ((m & 16) != 0) r = min(r, sdSegment(p, vec2(0.1, 0.26), vec2(0.1, 0.9)));
    if ((m & 32) != 0) r = min(r, sdSegment(p, vec2(0.1, 1.1), vec2(0.1, 1.74)));
    if ((m & 64) != 0) r = min(r, sdSegment(p, vec2(0.22, 1.0), vec2(0.78, 1.0)));
    return r;
}
float deuxPoints(vec2 p) { p.x -= (p.y - 1.0) * 0.2; return min(length(p - vec2(0.25, 0.55)), length(p - vec2(0.25, 1.45))) - 0.05; }

// le chrono MM:SS:CC, centré sur c, hauteur h ; renvoie un masque
float chrono(vec2 uv, vec2 c, float h, float t, float aa) {
    float u = h * 0.5;                          // une unité de la boîte des chiffres
    const float AV = 1.4, AP = 0.7;             // avance d'un chiffre, des deux-points
    float large = 6.0 * AV + 2.0 * AP;
    vec2 p = (uv - c) / u + vec2(large * 0.5, 1.0);
    if (p.x < -0.5 || p.x > large + 0.5 || p.y < -0.3 || p.y > 2.3) return 0.0;
    int mm = int(mod(floor(t / 60.0), 100.0)), ss = int(mod(t, 60.0)), cc = int(fract(t) * 100.0);
    float d = seg7(p, mm / 10);
    p.x -= AV; d = min(d, seg7(p, mm - (mm / 10) * 10));
    p.x -= AV; d = min(d, deuxPoints(p));
    p.x -= AP; d = min(d, seg7(p, ss / 10));
    p.x -= AV; d = min(d, seg7(p, ss - (ss / 10) * 10));
    p.x -= AV; d = min(d, deuxPoints(p));
    p.x -= AP; d = min(d, seg7(p, cc / 10));
    p.x -= AV; d = min(d, seg7(p, cc - (cc / 10) * 10));
    return smoothstep(aa / u, -aa / u, d - 0.13);
}
float nombre2(vec2 uv, vec2 c, float h, int n, float aa) {
    float u = h * 0.5;
    vec2 p = (uv - c) / u + vec2(1.4, 1.0);
    if (p.x < -0.5 || p.x > 3.3 || p.y < -0.3 || p.y > 2.3) return 0.0;
    float d = seg7(p, n / 10);
    p.x -= 1.4; d = min(d, seg7(p, n - (n / 10) * 10));
    return smoothstep(aa / u, -aa / u, d - 0.13);
}
// masque d'un arc d'anneau : rayon r0..r1, angles a0..a1 (radians, a0 < a1, dans -π..π)
float arc(float r, float a, float r0, float r1, float a0, float a1, float aa) {
    float dr = max(r0 - r, r - r1);
    float da = max(a0 - a, a - a1) * r;
    return smoothstep(aa, -aa, max(dr, da));
}

void main() {
    vec2 uv = (v_fragCoord - 0.5 * iResolution.xy) / min(iResolution.x, iResolution.y);
    float aa = 1.5 / min(iResolution.x, iResolution.y);
    float I = intensity;
    Geste g = geste(speedPhase, I);
    float r = length(uv);
    float a = atan(uv.y, uv.x);
    float coup = exp(-g.impact * 7.0);             // éclat bref au claquement
    vec3 col = bgColor;

    // trois arcs qui avancent d'un cran (30°) à chaque claquement, en sens inverse de l'emblème
    float ar = mod(a + g.crans * PI / 6.0, TAU / 3.0);
    float lw = 0.008 + 0.010 * coup * I;
    float arcs = smoothstep(aa, -aa, max(abs(r - 0.29) - lw, (abs(ar - 0.65) - 0.62) * r));
    col = mix(col, colorC, arcs);

    // graduations : une tous les 6°, une grande tous les 30° ; la jauge se remplit après chaque claquement
    float pasG = TAU / 60.0;
    float f = a / pasG;
    float idx = floor(f + 0.5);
    bool grande = mod(idx, 5.0) < 0.5;
    float dt = abs(f - idx) * pasG * r;
    float r0 = grande ? 0.318 : 0.326, r1 = 0.348;
    float trait = smoothstep(aa, -aa, max(dt - (grande ? 0.0035 : 0.002), max(r0 - r, r - r1)));
    float depuisHaut = mod(PI * 0.5 - idx * pasG, TAU);                 // sens horaire depuis midi
    float jauge = step(depuisHaut, g.impact * TAU * 1.1) * exp(-g.impact * 0.9);
    col = mix(col, mix(hexColor * 0.4, mix(colorC, hexColor, 0.5), jauge), trait);

    // bandeau du bas : chevrons qui défilent, chrono découpé au milieu
    float bande = arc(r, a, 0.385, 0.462, -145.0 * DEG, -35.0 * DEG, aa);
    if (bande > 0.0) {
        float s = (a + PI * 0.5) * 0.42;                                 // abscisse le long du bandeau
        float y = r - 0.4235;
        float chev = fract((s - abs(y) * 0.9) / 0.034 - speedPhase * 0.9);
        float decoupe = smoothstep(0.38, 0.40, chev) * (1.0 - smoothstep(0.62, 0.64, chev));
        decoupe *= smoothstep(0.105, 0.115, abs(uv.x));                 // pas de chevrons sous le chrono
        float txt = chrono(uv, vec2(0.0, -0.4235), 0.036, iTime, aa);
        vec3 fond = mix(colorB, hexColor, 0.35 * coup);
        col = mix(col, fond, bande * (1.0 - max(decoupe, txt)));
    }

    // bloc du haut : compteur de claquements
    float bloc = arc(r, a, 0.392, 0.44, 72.0 * DEG, 108.0 * DEG, aa);
    if (bloc > 0.0) {
        int n = int(mod(floor(g.crans + 0.5), 100.0));
        float txt = nombre2(uv, vec2(0.0, 0.416), 0.03, n, aa);
        col = mix(col, mix(colorC, hexColor, 0.7 * coup), bloc * (1.0 - txt));
    }

    // filet extérieur
    col = mix(col, hexColor * 0.5 + bgColor * 0.5, smoothstep(aa, -aa, abs(r - 0.478) - 0.0015));

    // l'emblème et son écho
    vec2 q = rot2D(uv, 0.5236 + g.angle);
    float d = sdHexagon(q / g.echelle, size) * g.echelle;
    if (g.impact < 0.7) {
        float x = g.impact / 0.7;
        float e = abs(sdHexagon(q, size * (1.0 + 0.45 * easeOut(x)))) - 0.006 * (1.0 - x);
        col = mix(col, hexColor, smoothstep(aa, -aa, e) * (1.0 - x));
    }
    col = mix(col, hexColor, smoothstep(aa, -aa, d));
    fragColor = vec4(col, 1.0);
}
