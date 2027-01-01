#version 300 es
precision highp float;

// ============================================================
//  Atelier, essai 01, variante C : l'hexagone « personnage » (2026-12-15)
//  Même forme et mêmes couleurs que 01_hexagone, mais il a des comportements, tirés au hasard toutes les 3,5 s
//  (au rythme 1) : rien (il respire), regarder autour de lui, cligner (une ou deux fois), se séparer en trois
//  losanges puis se ré-emboîter, s'étirer. Le boop : il se ramasse, sursaute en éclatant un instant, cherche
//  du regard qui l'a touché, puis cligne deux fois.
//  Le cube caché : l'hexagone pointe en haut = un cube vu par un sommet. Ses trois arêtes intérieures (le « Y »)
//  apparaissent quand il regarde : le sommet du Y se déplace comme une pupille, ce qui fait tourner le cube.
//  Tout est à plat (aplats, coupures couleur du fond), sans ombrage.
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
const float PI = 3.14159265359;
const float DEG = 0.01745329252;

float sdHexagon(vec2 p, float r) {
    const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
    p = abs(p);
    p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
    p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
    return length(p) * sign(p.y);
}
vec2 rot2D(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
float hexSD(vec2 q) { return sdHexagon(rot2D(q, 0.5236), size); }      // pointe en haut
// hasard sans sin (Dave Hoskins) : le même sur toutes les cartes graphiques, donc le même sur le PC et sur le Pi
float hash(float n) { n = fract(n * 0.1031 + 0.137); n *= n + 33.33; n *= n + n; return fract(n); }
float seg(float t, float a, float b) { return clamp((t - a) / (b - a), 0.0, 1.0); }
float easeInOut(float x) { return x * x * (3.0 - 2.0 * x); }
float easeOut(float x) { return 1.0 - (1.0 - x) * (1.0 - x); }
float easeIn(float x) { return x * x * x; }
float cross2(vec2 a, vec2 b) { return a.x * b.y - a.y * b.x; }
float sdSegment(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a, ba = b - a;
    return length(pa - ba * clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0));
}

float ressort(float t) {
    if (t <= 0.0) return 0.0;
    float a = mix(16.0, 6.0, clamp(intensity * 0.5, 0.0, 1.0));
    float w = 15.0;
    return 1.0 - exp(-a * t) * (cos(w * t) + a / w * sin(w * t));
}
float sursaut(float t) { return t <= 0.0 ? 0.0 : exp(-5.0 * t) * sin(12.0 * t); }
// clignement : se ferme vite (0,06 s), se rouvre moins vite (0,12 s)
float cligne(float x) {
    if (x < 0.0 || x > 0.18) return 0.0;
    return x < 0.06 ? easeOut(x / 0.06) : 1.0 - easeInOut((x - 0.06) / 0.12);
}
float echo(vec2 p, float t, float aa) {
    if (t < 0.0 || t > 0.9) return 0.0;
    float x = t / 0.9;
    float r = size * (1.0 + 0.8 * easeOut(x));
    float w = size * 0.035 * (1.0 - x) + aa;
    return smoothstep(w + aa, w - aa, abs(sdHexagon(rot2D(p, 0.5236), r))) * (1.0 - x) * (1.0 - x);
}

// une pose : ce que fait le personnage à cet instant
struct Pose {
    vec2 regard;     // sommet du Y, en fraction du rayon (0 = cube vu de face)
    float arretes;   // 0..1 : les arêtes du cube se dessinent depuis le centre
    float ecart;     // les trois losanges s'écartent (en fraction de size)
    vec2 echelle;    // x, y
    float angle;
    float echo;      // temps depuis le dernier écho (-1 aucun)
};

Pose repos() { return Pose(vec2(0.0), 0.0, 0.0, vec2(1.0), 0.0, -1.0); }

Pose comportement(float t, float I) {
    Pose P = repos();
    const float S = 3.5;
    float k = floor(t / S);
    float x = t - k * S - (0.2 + 0.5 * hash(k + 1.7));     // temps depuis le début du geste
    float h = k < 0.5 ? 0.4 : hash(k);                     // la première fois, il regarde autour de lui
    float ampl = clamp(I, 0.0, 1.6);
    if (h < 0.25) {
        // rien : il respire (la respiration est ajoutée partout)
    } else if (h < 0.55) {
        // regarder : le Y apparaît, la « pupille » va voir un endroit, parfois un second, revient
        float a1 = TAU * hash(k + 9.1);
        float a2 = hash(k + 4.4) > 0.5 ? a1 + PI * (0.5 + 0.6 * hash(k + 2.2)) : a1;
        vec2 T1 = 0.30 * ampl * vec2(cos(a1), sin(a1));
        vec2 T2 = 0.30 * ampl * vec2(cos(a2), sin(a2));
        P.regard = T1 * ressort(x - 0.1) + (T2 - T1) * ressort(x - 1.25) - T2 * easeInOut(seg(x, 2.0, 2.45));
        P.arretes = easeOut(seg(x, 0.0, 0.25)) * (1.0 - easeInOut(seg(x, 2.4, 2.75)));
    } else if (h < 0.72) {
        // cligner, une ou deux fois
        float c = cligne(x) + (hash(k + 13.0) > 0.5 ? cligne(x - 0.3) : 0.0);
        P.echelle.y *= 1.0 - 0.88 * c;
    } else if (h < 0.88) {
        // se séparer en trois losanges, flotter, se ré-emboîter d'un coup (« clac »)
        float ramasse = easeInOut(seg(x, 0.0, 0.25));
        float sort = ressort(x - 0.25);
        float rentre = easeIn(seg(x, 1.25, 1.45));
        P.ecart = 0.32 * ampl * sort * (1.0 - rentre);
        P.echelle *= 1.0 - 0.06 * I * ramasse * (1.0 - seg(x, 0.25, 0.35)) + 0.07 * I * sursaut(x - 1.45);
        P.echo = x - 1.45;
    } else {
        // s'étirer : monte et penche doucement, puis relâche d'un coup (le ressort le fait rebondir)
        float monte = easeInOut(seg(x, 0.0, 1.1));
        float relache = ressort(x - 1.7);
        float s = monte * (1.0 - relache);
        P.echelle *= vec2(1.0 + 0.08 * I * s, 1.0 + 0.16 * I * s);
        P.angle = -10.0 * I * DEG * s;
    }
    return P;
}

Pose boop(float bt, float I) {
    Pose P = repos();
    float e = 0.5 + I;
    float sq = easeOut(seg(bt, 0.0, 0.08));                  // il se ramasse
    float saut = ressort(bt - 0.08);                          // et sursaute
    P.echelle = vec2(1.0 + 0.12 * e * sq * (1.0 - saut), 1.0 - 0.18 * e * sq * (1.0 - saut) + 0.2 * e * sursaut(bt - 0.08));
    P.ecart = 0.18 * e * (ressort(bt - 0.08) - ressort(bt - 0.5));       // éclate un instant
    P.echo = bt - 0.1;
    // qui m'a touché ? un regard à gauche, puis à droite, puis revient
    vec2 G = vec2(-0.30, -0.08), D = vec2(0.30, -0.08);
    P.regard = G * ressort(bt - 0.7) + (D - G) * ressort(bt - 1.3) - D * easeInOut(seg(bt, 1.9, 2.3));
    P.arretes = easeOut(seg(bt, 0.6, 0.85)) * (1.0 - easeInOut(seg(bt, 2.3, 2.6)));
    // ah, c'est toi : deux clignements
    P.echelle.y *= 1.0 - 0.88 * (cligne(bt - 2.55) + cligne(bt - 2.85));
    return P;
}

Pose melange(Pose a, Pose b, float w) {
    return Pose(mix(a.regard, b.regard, w), mix(a.arretes, b.arretes, w), mix(a.ecart, b.ecart, w),
                mix(a.echelle, b.echelle, w), mix(a.angle, b.angle, w), w > 0.5 ? b.echo : a.echo);
}

// un losange du cube (entre les arêtes C→vA et C→vB, sens trigonométrique), déplacé de « dep »
float losange(vec2 p, vec2 dep, vec2 C, vec2 vA, vec2 vB, float aa) {
    vec2 q = p - dep;
    float dedans = smoothstep(aa, -aa, hexSD(q));
    float cA = cross2(normalize(vA - C), q - C);
    float cB = cross2(normalize(vB - C), q - C);
    return dedans * smoothstep(-aa, aa, cA) * smoothstep(-aa, aa, -cB);
}

void main() {
    vec2 uv = (v_fragCoord - 0.5 * iResolution.xy) / min(iResolution.x, iResolution.y);
    float aa = 1.5 / min(iResolution.x, iResolution.y);
    float I = intensity;
    float t = speedPhase;

    Pose P = comportement(t, I);
    float bt = iBoopTime;
    if (bt >= 0.0 && bt < 3.3) P = melange(P, boop(bt, I), 1.0 - easeInOut(seg(bt, 3.0, 3.3)));

    // respiration permanente
    P.echelle *= 1.0 + 0.014 * I * sin(TAU * t / 4.2);

    float R = size * 1.1547;                                  // rayon extérieur (aux pointes)
    vec2 C = clamp(P.regard, vec2(-0.4), vec2(0.4)) * R;
    // le corps suit un peu le regard
    vec2 p = rot2D(uv - C * 0.15, -P.angle) / P.echelle;
    float aal = aa / min(P.echelle.x, P.echelle.y);

    // sommets extérieurs du Y : en haut à droite, en haut à gauche, en bas
    vec2 v0 = R * vec2(0.866025, 0.5), v1 = R * vec2(-0.866025, 0.5), v2 = vec2(0.0, -R);
    float g = P.ecart * size;
    float f = losange(p, g * vec2(0.0, 1.0), C, v0, v1, aal);                 // dessus
    f += losange(p, g * vec2(-0.866025, -0.5), C, v1, v2, aal);              // gauche
    f += losange(p, g * vec2(0.866025, -0.5), C, v2, v0, aal);               // droite
    f = min(f, 1.0);   // somme : sur une arête commune les deux bords se complètent (1), pas de couture sombre
    // losanges joints : l'hexagone entier (au sommet commun, les trois bords donneraient un point gris)
    f = mix(smoothstep(aal, -aal, hexSD(p)), f, smoothstep(0.0, 0.02, P.ecart));

    // les arêtes du cube, tracées depuis le centre (couleur du fond : une coupure, pas un trait)
    float w = size * 0.045;
    float gr = P.arretes;
    float y = min(sdSegment(p, C, mix(C, v0, gr)), min(sdSegment(p, C, mix(C, v1, gr)), sdSegment(p, C, mix(C, v2, gr))));
    f *= gr > 0.001 ? smoothstep(w * gr - aal, w * gr + aal, y) : 1.0;

    float e = echo(p, P.echo, aal);
    fragColor = vec4(mix(bgColor, hexColor, max(f, e * 0.8)), 1.0);
}
