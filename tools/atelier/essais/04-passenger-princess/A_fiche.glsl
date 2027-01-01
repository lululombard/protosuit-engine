#version 300 es
// FICHIER ASSEMBLÉ par outils/assemble.py : modifier _sources/ et _commun/, pas ce fichier.
precision highp float;

// ============================================================
//  Atelier, essai 04 (étalonnage Passenger Princess), variante A : « Fiche pilote » (2026-12-15)
//  Cible : la fiche du pilote Moxie (référence 06), sur l'écran rond. Ce qui en est repris :
//  - papier crème, traits d'encre presque noirs, une seule couleur vive (le corail du bandeau) ;
//  - l'objet en 3D, ombré en deux tons francs (éclairé / ombre, sans dégradé), cerné d'un trait épais ;
//    ici un prisme hexagonal (l'hexagone en rappel), avec les points rouges et le petit triangle des véhicules ;
//  - le bandeau en biais, lettrage très gras et large en italique qui défile, petite mention en chasse fixe,
//    un cadre avec un tracé en zigzag, un code-barres ;
//  - le sol carrelé en perspective, qui file vers nous (« the fast lane ») ;
//  - la phrase d'accroche en bas, en italique gras (ici : la vôtre).
//  Mouvement : le geste de l'essai 01 B (l'objet tourne de 60° d'un coup et se pose) ; à chaque claquement le
//  bandeau encaisse un petit choc. Boop : l'objet saute et retombe, le bandeau crie « BOOP! ».
//  Couleurs : bgColor papier, hexColor face éclairée, colorC face à l'ombre, colorB le corail.
// ============================================================
// ---------------------------------------------------------------- commun (le geste de l'essai 01 B, repris de l'essai 02)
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

uniform sampler2D uTexte;          // texte.png (fabrique_texte.py) : une ligne de texte par quart de hauteur

const vec3 ENCRE = vec3(0.10, 0.11, 0.10);
// largeur de chaque ligne de texte.png, en hauteurs de ligne (largeur affichée par fabrique_texte.py × 8)
const float L_PROTOGEN = 5.984, L_BOOP = 3.346, L_UNIT = 4.370, L_ACCROCHE = 7.340;

// une ligne de texte.png : p = (abscisse, ordonnée) en hauteurs de ligne, ordonnée 0..1 sur la ligne
float ligne(vec2 p, float rang, float largeur) {
    if (p.x < 0.0 || p.x > largeur || p.y < 0.0 || p.y > 1.0) return 0.0;
    return texture(uTexte, vec2(p.x * 0.125, 1.0 - (rang + 1.0) * 0.25 + p.y * 0.25)).a;
}
float sdHexPrism(vec3 p, vec2 h) {                 // Inigo Quilez ; axe z
    const vec3 k = vec3(-0.8660254, 0.5, 0.57735);
    p = abs(p);
    p.xy -= 2.0 * min(dot(k.xy, p.xy), 0.0) * k.xy;
    vec2 d = vec2(length(p.xy - vec2(clamp(p.x, -k.z * h.x, k.z * h.x), h.x)) * sign(p.y - h.x), p.z - h.y);
    return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));
}
float sdTriangle(vec2 p, float r) {               // équilatéral, pointe en haut
    const float k = 1.7320508;
    p.x = abs(p.x) - r; p.y = p.y + r / k;
    if (p.x + k * p.y > 0.0) p = vec2(p.x - k * p.y, -k * p.x - p.y) / 2.0;
    p.x -= clamp(p.x, -2.0 * r, 0.0);
    return -length(p) * sign(p.y);
}
float sdSeg(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a, ba = b - a;
    return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}

// ---- l'objet : prisme hexagonal debout (axe y), rayon intérieur R, demi-hauteur H
float objet(vec3 p, float R, float H) { return sdHexPrism(vec3(p.x, p.z, p.y), vec2(R, H)); }

void main() {
    vec2 uv = (v_fragCoord - 0.5 * iResolution.xy) / min(iResolution.x, iResolution.y);
    float aa = 1.5 / min(iResolution.x, iResolution.y);
    float I = intensity;
    Geste g = geste(speedPhase, I);
    float bt = iBoopTime;
    bool boop = bt >= 0.0 && bt < 1.8;
    vec3 col = bgColor;

    // ---------------- le sol carrelé, qui file vers nous
    const float HORIZON = 0.02;
    if (uv.y < HORIZON) {
        float z = 0.06 / (HORIZON - uv.y);
        vec2 w = vec2(uv.x * z * 5.0, z * 2.2 - speedPhase * 0.9);
        vec2 fw = fwidth(w);
        vec2 dl = abs(fract(w + 0.5) - 0.5) / max(fw, 1e-4);
        float trait = 1.0 - smoothstep(0.5, 1.5, min(dl.x, dl.y));
        trait *= smoothstep(0.0, 0.06, HORIZON - uv.y);              // s'efface vers l'horizon
        col = mix(mix(bgColor, vec3(1.0), 0.45), mix(bgColor, colorC, 0.45), trait);
    }

    // ---------------- le bandeau en biais
    float choc = 0.025 * I * exp(-g.impact * 6.0) * sin(g.impact * 30.0);   // il encaisse le claquement
    vec2 q = rot2D(uv - vec2(choc, 0.13), -3.0 * DEG);   // haut : l'objet ne recouvre que le bas du bandeau
    if (abs(q.y) < 0.1 + aa) {
        float b = smoothstep(aa, -aa, abs(q.y) - 0.1);
        vec3 c = mix(colorB, ENCRE, boop ? step(bt, 0.06) : 0.0);
        // le grand mot qui défile ; « BOOP! » qui claque pendant le boop
        float txt;
        if (boop) {
            float s = 1.0 + 0.35 * (1.0 - ressort(bt));
            // à gauche, là où l'objet ne passe jamais
            vec2 p = vec2((q.x + 0.31) / (0.1 * s) + L_BOOP * 0.5, (q.y + 0.02) / (0.1 * s) + 0.5);
            txt = ligne(p, 1.0, L_BOOP);
        } else {
            float x = mod(q.x / 0.15 + speedPhase * 0.6, L_PROTOGEN + 1.2);
            txt = ligne(vec2(x, (q.y + 0.02) / 0.15 + 0.5), 0.0, L_PROTOGEN);
        }
        // la mention en chasse fixe
        txt = max(txt, ligne(vec2((q.x + 0.34) / 0.05, (q.y - 0.068) / 0.05 + 0.5), 2.0, L_UNIT));
        // le cadre au tracé en zigzag (à droite, en haut du bandeau)
        vec2 r = q - vec2(0.215, 0.066);
        float cadre = abs(max(abs(r.x) - 0.115, abs(r.y) - 0.02)) - 0.0015;
        float zx = (r.x + 0.11) / 0.022;
        float i0 = floor(zx);
        float y0 = (hash(i0 + floor(g.crans)) - 0.5) * 0.026, y1 = (hash(i0 + 1.0 + floor(g.crans)) - 0.5) * 0.026;
        float zig = abs(r.x) < 0.11 ? sdSeg(r, vec2(i0 * 0.022 - 0.11, y0), vec2((i0 + 1.0) * 0.022 - 0.11, y1)) - 0.0018 : 1.0;
        float lignes = smoothstep(aa, -aa, min(cadre, zig));
        c = mix(c, vec3(1.0), max(txt, lignes));
        col = mix(col, c, b);
    }
    // le code-barres sous le bandeau
    if (q.y < -0.112 && q.y > -0.136 && q.x > -0.36 && q.x < -0.15) {
        float barre = step(0.45, hash(floor(q.x / 0.0045) + 7.0));
        col = mix(col, colorB, barre);
    }
    // l'insigne en haut à droite : un hexagone au trait, une pointe dedans
    {
        vec2 p = uv - vec2(0.16, 0.345);
        float h = abs(sdHexagon(rot2D(p, 0.5236), 0.042)) - 0.004;
        float t = abs(sdTriangle(p * vec2(1.0, -1.0) + vec2(0.0, 0.004), 0.017)) - 0.003;
        col = mix(col, colorB, smoothstep(aa, -aa, min(h, t)));
    }

    // ---------------- l'objet : prisme hexagonal, deux tons, cerné d'encre
    float R = size, H = size * 0.36;
    float saut = boop ? 0.09 * (1.0 - ressort(bt - 0.35)) * smoothstep(0.0, 0.08, bt) : 0.0;
    vec2 centre = vec2(0.0, -0.12);
    // ombre portée au sol : un aplat net, décalé à l'opposé de la lumière, qui rétrécit quand l'objet saute
    {
        vec2 p = (uv - centre - vec2(0.05, -0.075)) / vec2(1.25, 0.42) / (1.0 - 0.8 * saut);
        float d = sdHexagon(rot2D(p, g.angle), R * 0.98);
        col = mix(col, mix(bgColor, colorC, 0.55), smoothstep(aa, -aa, d));
    }
    vec2 pu = uv - centre - vec2(0.0, saut);
    if (length(pu) < R * 2.0) {
        // caméra orthographique, plongée de 26°
        const float PL = 26.0 * DEG;
        vec3 fw = vec3(0.0, -sin(PL), cos(PL)), up = vec3(0.0, cos(PL), sin(PL));
        vec3 ro = vec3(pu.x, 0.0, 0.0) + up * pu.y - fw * 2.0;
        float yaw = 0.3 + g.angle + (boop ? PI * ressort(bt - 0.05) : 0.0);
        float ech = g.echelle;
        float t = 0.0, dmin = 1e3;
        vec3 po = vec3(0.0);
        bool touche = false;
        for (int i = 0; i < 40; i++) {
            vec3 pw = ro + fw * t;
            po = vec3(rot2D(pw.xz, yaw), 0.0).xzy;
            po = vec3(po.x, pw.y, po.z) / ech;
            float d = objet(po, R, H) * ech;
            dmin = min(dmin, d);
            if (d < 0.0004) { touche = true; break; }
            t += d;
            if (t > 4.0) break;
        }
        float EP = 0.0055;                                          // épaisseur du trait d'encre
        if (touche) {
            // la face touchée : dessus ou côté (et lequel)
            float dSide = -sdHexagon(po.xz, R);
            float dCap = H - abs(po.y);
            vec3 n;
            float k = 0.0;
            if (dCap < dSide) n = vec3(0.0, sign(po.y), 0.0);
            else {
                float a = atan(po.z, po.x);
                k = floor((a - PI * 0.5) / (PI / 3.0) + 0.5);
                float na = PI * 0.5 + k * PI / 3.0;
                n = vec3(cos(na), 0.0, sin(na));
            }
            vec3 nw = vec3(rot2D(n.xz, -yaw), 0.0).xzy; nw = vec3(nw.x, n.y, nw.z);
            vec3 L = normalize(vec3(-0.55, 0.75, -0.35));
            vec3 c = dot(nw, L) > 0.2 ? hexColor : colorC;
            float e = EP / ech;
            // décors : trois points rouges sur le dessus, un triangle au trait sur une face
            if (dCap < dSide && po.y > 0.0) {
                vec2 s = po.xz - vec2(0.0, -0.45 * R);
                float pts = min(length(s - vec2(-0.28 * R, 0.0)), min(length(s), length(s - vec2(0.28 * R, 0.0)))) - 0.085 * R;
                c = mix(c, colorB, step(pts, 0.0));
            } else if (dCap >= dSide && mod(k, 3.0) < 0.5) {
                vec2 tg = vec2(-n.z, n.x);
                vec2 f = vec2(dot(po.xz, tg), po.y);
                c = mix(c, colorB, step(abs(sdTriangle(f, 0.13 * R)) - 0.022 * R, 0.0));
            }
            // arêtes : bord du dessus, arêtes verticales
            float arete = dCap < dSide ? dSide : dCap;
            float ar = R / 0.8660254;
            for (int v = 0; v < 6; v++) {
                float av = float(v) * PI / 3.0;
                arete = min(arete, length(po.xz - ar * vec2(cos(av), sin(av))));
            }
            c = mix(c, ENCRE, step(arete, e * 0.75));
            col = c;
        }
        // le contour : là où le rayon frôle l'objet sans le toucher
        if (!touche) col = mix(col, ENCRE, smoothstep(EP + aa, EP - aa, dmin));
    }

    // ---------------- la phrase d'accroche
    float acc = ligne(vec2((uv.x + L_ACCROCHE * 0.0425) / 0.085, (uv.y + 0.37) / 0.085 + 0.5), 3.0, L_ACCROCHE);
    col = mix(col, ENCRE, acc);

    fragColor = vec4(col, 1.0);
}
