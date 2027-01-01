#version 300 es
precision highp float;

// ============================================================
//  Atelier, essai 03 : le blason qui parle comme le visage (2026-12-15)
//  Intention : l'écran des fins est le blason du personnage. Il ne s'invente pas une identité : il reprend le
//  langage du visage (planches Face-Designs, visage « chat ») et en montre l'expression.
//  Chaque élément vient du visage :
//  - la gemme à facettes        = l'œil en gemme du visage : facettes du haut bleu clair, du bas bleu électrique,
//                                 joints fins couleur fond ;
//  - le point blanc             = le point de brillance blanc de l'œil (il accroche la lumière de temps en temps) ;
//  - l'expression               = des « paupières » qui coupent la gemme, comme le visage coupe l'œil
//                                 (colère : coupe en biais ; tristesse : biais inverse, la gemme s'affaisse ;
//                                 doute : une fente ; malice : paupière plate en haut, pommette qui remonte) ;
//                                 cœur et croix : les mêmes formes que le visage ;
//  - les couleurs               = celles de la tête pour cette expression (réglages colorB/colorC) ;
//  - le grain LED (réglage)     = les LED rondes de la visière, à leur place sur fond bleu nuit.
//  Le passage d'une expression à l'autre se fait d'un coup, avec un léger dépassement (le geste retenu à
//  l'essai 01) ; jamais de déformation molle.
//  Réglages : expression (0 DEFAULT, 1 ANGRY, 2 SAD, 3 DOUBT, 4 FROWN, 5 SMUG, 6 HEART, 7 CROSS) ;
//  cycle = 1 : enchaîne les expressions (démonstration) ; ledPitch : pas des LED (0 = lisse).
// ============================================================

uniform float iTime;
uniform vec2 iResolution;
uniform float iBoop;
uniform float iBoopTime;

uniform float size;               // rayon intérieur de la gemme
uniform float speed;
uniform float speedPhase;         // ∫ speed dt
uniform float intensity;
uniform float expression;
uniform float cycle;
uniform float ledPitch;
uniform vec3 bgColor;
uniform vec3 hexColor;            // la brillance (blanc)
uniform vec3 colorB;              // facettes du bas
uniform vec3 colorC;              // facettes du haut, table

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
float hash(float n) { n = fract(n * 0.1031 + 0.137); n *= n + 33.33; n *= n + n; return fract(n); }
float dot2(vec2 v) { return dot(v, v); }
float sdHeart(vec2 p) {          // Inigo Quilez ; pointe en (0,0), haut vers y ≈ 1
    p.x = abs(p.x);
    if (p.y + p.x > 1.0) return sqrt(dot2(p - vec2(0.25, 0.75))) - sqrt(2.0) / 4.0;
    return sqrt(min(dot2(p - vec2(0.0, 1.0)), dot2(p - 0.5 * max(p.x + p.y, 0.0)))) * sign(p.x - p.y);
}
float sdBox(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
float sdSegment(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a, ba = b - a;
    return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}
float ressort(float t) {
    if (t <= 0.0) return 0.0;
    float a = mix(16.0, 6.0, clamp(intensity * 0.5, 0.0, 1.0));
    float w = 15.0;
    return 1.0 - exp(-a * t) * (cos(w * t) + a / w * sin(w * t));
}
float sursaut(float t) { return t <= 0.0 ? 0.0 : exp(-5.0 * t) * sin(12.0 * t); }

// une expression : paupière du haut (hauteur au centre, pente), du bas, décalage vertical, cœur, croix
struct Expr { float cT; float aT; float cB; float aB; float dy; float coeur; float croix; };
Expr expr(float i) {
    if (i < 0.5) return Expr(3.0, 0.0, -3.0, 0.0, 0.0, 0.0, 0.0);          // DEFAULT
    if (i < 1.5) return Expr(0.38, -20.0, -3.0, 0.0, 0.0, 0.0, 0.0);       // ANGRY : coupe en biais
    if (i < 2.5) return Expr(0.3, 25.0, -3.0, 0.0, -0.12, 0.0, 0.0);       // SAD : biais inverse, s'affaisse
    if (i < 3.5) return Expr(0.22, 0.0, -0.22, 0.0, 0.0, 0.0, 0.0);        // DOUBT : une fente
    if (i < 4.5) return Expr(0.05, -6.0, -3.0, 0.0, 0.0, 0.0, 0.0);        // FROWN : paupière lourde
    if (i < 5.5) return Expr(0.45, 0.0, -0.25, 18.0, 0.0, 0.0, 0.0);       // SMUG : plat en haut, pommette
    if (i < 6.5) return Expr(3.0, 0.0, -3.0, 0.0, 0.0, 1.0, 0.0);          // HEART
    return Expr(3.0, 0.0, -3.0, 0.0, 0.0, 0.0, 1.0);                       // CROSS
}
Expr melange(Expr a, Expr b, float k) {
    return Expr(mix(a.cT, b.cT, k), mix(a.aT, b.aT, k), mix(a.cB, b.cB, k), mix(a.aB, b.aB, k),
                mix(a.dy, b.dy, k), mix(a.coeur, b.coeur, k), mix(a.croix, b.croix, k));
}

// la couleur du blason en uv (alpha = couverture), pour l'expression E ; s = taille, ech = échelle du geste
vec4 blason(vec2 uv, Expr E, float s, float brille, float aa, float joint) {
    vec2 p = uv / s - vec2(0.0, E.dy);
    float a = aa / s;
    // la gemme et ses paupières
    float dG = sdHexagon(rot2D(p, 0.5236), 1.0);
    float tT = tan(E.aT * DEG), tB = tan(E.aB * DEG);
    float dT = (p.y - E.cT - tT * p.x) * cos(E.aT * DEG);
    float dB = (E.cB + tB * p.x - p.y) * cos(E.aB * DEG);
    float d = max(dG, max(dT, dB));
    // cœur et croix, les formes du visage
    float dC = sdHeart(p / 1.75 + vec2(0.0, 0.52)) * 1.75;
    float dX = min(sdBox(rot2D(p, 45.0 * DEG), vec2(1.1, 0.24)), sdBox(rot2D(p, -45.0 * DEG), vec2(1.1, 0.24)));
    d = mix(d, dC, clamp(E.coeur, 0.0, 1.2));
    d = mix(d, dX, clamp(E.croix, 0.0, 1.2));
    float dedans = smoothstep(a, -a, d);
    if (dedans <= 0.0) return vec4(0.0);

    // les facettes : table (hexagone intérieur) et six facettes ; le haut clair, le bas électrique
    float ang = mod(atan(p.y, p.x) - 30.0 * DEG, TAU);
    float k = floor(ang / (60.0 * DEG));
    vec3 c = (k < 1.5 || sdHexagon(rot2D(p, 0.5236), 0.5) < 0.0) ? colorC : colorB;
    // les joints : contour de la table et arêtes vers les sommets
    float j = abs(sdHexagon(rot2D(p, 0.5236), 0.5));
    for (int i = 0; i < 6; i++) {
        float av = (30.0 + 60.0 * float(i)) * DEG;
        vec2 v = vec2(cos(av), sin(av));
        j = min(j, sdSegment(p, v * 0.57735, v * 1.1547));
    }
    float forme = max(E.coeur, E.croix);
    float jm = smoothstep(joint + a, joint - a, j) * (1.0 - clamp(forme, 0.0, 1.0));
    c = mix(c, bgColor, jm);
    c = mix(c, colorC, clamp(forme, 0.0, 1.0));
    // la brillance : le point blanc de l'œil, en haut à droite
    vec2 sp = mix(vec2(0.5, 0.55), vec2(0.42, 0.38), clamp(forme, 0.0, 1.0));
    float rs = 0.15 * (1.0 + 0.8 * brille);
    c = mix(c, hexColor, smoothstep(rs + a, rs - a, length(p - sp)));
    return vec4(c, dedans);
}

void main() {
    vec2 uv = (v_fragCoord - 0.5 * iResolution.xy) / min(iResolution.x, iResolution.y);
    float aa = 1.5 / min(iResolution.x, iResolution.y);
    float t = speedPhase;

    // l'expression : fixe, ou enchaînée (démonstration) ; le passage se fait d'un coup avec un léger dépassement
    const float P = 2.6;
    float n = floor(t / P);
    float ordre[8] = float[8](0.0, 5.0, 1.0, 4.0, 2.0, 3.0, 6.0, 7.0);
    float iCur = expression, iPrev = expression, x = 99.0;
    if (cycle > 0.5) {
        int a = int(mod(n, 8.0)), b = int(mod(n + 7.0, 8.0));
        iCur = ordre[a]; iPrev = ordre[b]; x = t - n * P;
    }
    float k = ressort(x);
    Expr E = melange(expr(iPrev), expr(iCur), k);
    float s = size * (1.0 + 0.012 * intensity * sin(TAU * t / 4.2) + 0.05 * intensity * sursaut(x));

    // la brillance s'allume de temps en temps (toutes les 4 à 6 s)
    float g = mod(t, 5.0) - 1.5 - 2.0 * hash(floor(t / 5.0));
    float brille = clamp(ressort(g) - ressort(g - 0.3), 0.0, 1.5);

    vec3 col = bgColor;
    if (ledPitch > 0.0005) {
        // le grain LED : chaque LED prend la couleur du blason en son centre ; LED éteintes à peine visibles
        vec2 c = (floor(uv / ledPitch) + 0.5) * ledPitch;
        vec4 b = blason(c, E, s, brille, 0.0005, max(0.035, 0.55 * ledPitch / s));
        float led = smoothstep(0.42 * ledPitch + aa, 0.42 * ledPitch - aa, length(uv - c));
        vec3 eteinte = bgColor + vec3(0.03, 0.035, 0.05);
        col = mix(bgColor, mix(eteinte, b.rgb, step(0.5, b.a)), led);
    } else {
        vec4 b = blason(uv, E, s, brille, aa, 0.035);
        col = mix(bgColor, b.rgb, b.a);
    }
    fragColor = vec4(col, 1.0);
}
