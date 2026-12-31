// ============================================================
//  PROTOGEN EYE — Shader 03 : Absolute Solver
// ============================================================
//  Inspiré de l'icône "Absolute Solver" (Murder Drones)
//  Hexagone central + 3 bras avec tête en flèche ou hex
//
//  TRANSITION = 0.0  →  hexagone simple (style shader 01)
//  TRANSITION = 1.0  →  logo Absolute Solver complet
//
//  Pour animer la transition, remplacer TRANSITION par :
//    clamp(iTime / 3.0, 0.0, 1.0)   ← apparition en 3 secondes
// ============================================================

// --- Transition ---
#define TRANSITION      0.9   // [0.0 .. 1.0]

// --- Géométrie ---
#define SIZE            1.00  // Scale global (1.0 = logo plein écran, 2% de marge)
#define HEAD_VARIANT    0     // 0 = tête en flèche  |  1 = tête en petit hexagone
#define ROT_OFFSET      0.5236  // Rotation initiale en rad (PI/6 = pointy-top)
#define ROT_SPEED       0.1   // Vitesse de rotation lente (tours/s)

// --- Couleurs ---
#define GRAD_BOTTOM     vec3(0.75, 0.20, 0.95)  // Bas : violet  (t=1)
#define GRAD_TOP        vec3(0.95, 0.85, 0.20)  // Haut : jaune  (t=1)
#define GRAD_POWER      1.0
#define BG_COLOR        vec3(0.0)

// --- Glitch (s'active à TRANSITION > 0.7) ---
#define GLITCH_INTENSITY 0.95
#define GLITCH_RATE      5.90

// ============================================================

const float TAU = 6.28318530718;
const float PI3 = 1.04719755120*2.; // TAU/6 = 60° (symétrie hex, évite float drift)

// --- Utilitaires ---

vec2 rot2D(vec2 p, float a) {
    float c = cos(a), s = sin(a);
    return vec2(c*p.x - s*p.y, s*p.x + c*p.y);
}

float hash11(float p) {
    p = fract(p * 0.1031); p *= p + 33.33; p *= p + p;
    return fract(p);
}

float hash21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

// --- SDF ---

// Hexagone régulier (IQ, flat-top) — d < 0 intérieur
float sdHexagon(vec2 p, float r) {
    const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
    p = abs(p);
    p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
    p -= vec2(clamp(p.x, -k.z*r, k.z*r), r);
    return length(p) * sign(p.y);
}

// Anneau hexagonal
float sdHexRing(vec2 p, float rIn, float rOut) {
    return max(sdHexagon(p, rOut), -sdHexagon(p, rIn));
}

// Trapèze (IQ) — r1 = demi-larg bas, r2 = haut, he = demi-hauteur
float sdTrapezoid(vec2 p, float r1, float r2, float he) {
    vec2 k1 = vec2(r2, he), k2 = vec2(r2-r1, 2.0*he);
    p.x = abs(p.x);
    vec2 ca = vec2(p.x - min(p.x, (p.y < 0.0) ? r1 : r2), abs(p.y) - he);
    vec2 cb = p - k1 + k2 * clamp(dot(k1-p, k2) / dot(k2,k2), 0.0, 1.0);
    float s = (cb.x < 0.0 && ca.y < 0.0) ? -1.0 : 1.0;
    return s * sqrt(min(dot(ca,ca), dot(cb,cb)));
}

float sdRoundedTrapezoid(vec2 p, float r1, float r2, float he, float rr) {
    return sdTrapezoid(p, max(r1-rr,0.0), max(r2-rr,0.0), max(he-rr,0.0)) - rr;
}

// Tige trapézoïdale (bras pointant vers +y en espace local)
float sdShaft(vec2 p, float y0, float y1, float wBase, float wTip, float rr) {
    float he = 0.5*(y1-y0);
    return sdRoundedTrapezoid(p - vec2(0.0, y0+he), wBase, wTip, he, rr);
}

// Tête de flèche (triangle arrondi, pointe vers +y)
float sdArrowHead(vec2 p, float yBase, float yTip, float wBase, float rr) {
    float he = 0.5*(yTip-yBase);
    return sdRoundedTrapezoid(p - vec2(0.0, yBase+he), wBase, 0.0, he, rr);
}

// 3 tiges à 120° (bras 0 = vers le haut, 1 = bas-droite, 2 = bas-gauche)
float sdThreeShafts(vec2 p, float y0, float y1, float wBase, float wTip, float rr) {
    return min(sdShaft(p,               y0, y1, wBase, wTip, rr),
           min(sdShaft(rot2D(p,  TAU/3.0), y0, y1, wBase, wTip, rr),
               sdShaft(rot2D(p, -TAU/3.0), y0, y1, wBase, wTip, rr)));
}

// 3 têtes de flèche à 120°
float sdThreeArrows(vec2 p, float yBase, float yTip, float wBase, float rr) {
    return min(sdArrowHead(p,               yBase, yTip, wBase, rr),
           min(sdArrowHead(rot2D(p,  TAU/3.0), yBase, yTip, wBase, rr),
               sdArrowHead(rot2D(p, -TAU/3.0), yBase, yTip, wBase, rr)));
}

// Union lissée — congé/fillet entre deux formes
float smin(float a, float b, float k) {
    float h = clamp(0.5 + 0.5*(b-a)/k, 0.0, 1.0);
    return mix(b, a, h) - k*h*(1.0-h);
}

// --- Glitch ---

float glitchEnv(float t) {
    float seg = floor(t * GLITCH_RATE), ft = fract(t * GLITCH_RATE);
    float trig   = step(1.0 - 0.10, hash11(seg + 1.7));
    float env    = trig * smoothstep(0.0, 0.05, ft) * (1.0 - smoothstep(0.18, 0.55, ft));
    float spikes = step(0.65, hash11(seg * 13.0 + floor(ft * 24.0)));
    return clamp(env * (0.75 + 0.25*spikes), 0.0, 1.0);
}

vec2 glitchWarp(vec2 uv, vec2 uv01, float t, float g) {
    float env = glitchEnv(t) * g;
    if (env <= 0.0) return uv;

    float seg = floor(t * GLITCH_RATE), ft = fract(t * GLITCH_RATE);

    // Saut de frame
    vec2 jumpOff = (vec2(hash11(seg+51.0), hash11(seg+52.0)) - 0.5) * vec2(0.08, 0.04)
                 * env * step(0.85, hash11(seg+50.0))
                 * smoothstep(0.0, 0.06, ft) * (1.0 - smoothstep(0.12, 0.22, ft));

    // Slices horizontales décalées
    float sid  = floor(uv01.y * mix(10.0, 40.0, hash11(seg+20.0)));
    float sr   = hash11(sid + seg * 97.0);
    float sAmt = (sr - 0.5) * 0.22 * env * step(0.55, sr);
    float sY   = (hash11(sid + seg*19.0) - 0.5) * 0.03 * env
               * step(0.92, hash11(sid + seg*131.0));

    // Déchirure localisée
    float y0   = hash11(seg + 10.0);
    float bw   = mix(0.010, 0.045, hash11(seg + 11.0));
    float band = smoothstep(y0-bw, y0, uv01.y) - smoothstep(y0, y0+bw, uv01.y);
    float tear = (hash11(seg + 12.0) - 0.5) * 0.18 * env;

    // Blocs macro
    float cr = hash21(floor(uv01 * vec2(18.0, 8.0)) + seg * vec2(3.1, 7.7));
    vec2  bo = (vec2(hash11(cr+1.0), hash11(cr+2.0)) - 0.5)
             * vec2(0.060, 0.025) * step(0.88, cr) * env;

    float wob = sin(uv01.y * 90.0 + t * 28.0) * 0.0015 * env;

    return uv + jumpOff + vec2(sAmt + tear*band + bo.x + wob, sY + bo.y);
}

// ============================================================
void mainImage(out vec4 fragColor, in vec2 fragCoord) {

    float res  = min(iResolution.x, iResolution.y);
    vec2  uv01 = fragCoord / iResolution.xy;
    vec2  uv   = (fragCoord - 0.5*iResolution.xy) / res; // convention projet : [-0.5, 0.5]

    float T = clamp(TRANSITION, 0.0, 1.0);

    // Glitch warp — s'active progressivement à T > 0.7
    float gStr = GLITCH_INTENSITY * smoothstep(0.7, 1.0, T);
    if (gStr > 0.0) uv = glitchWarp(uv, uv01, iTime, gStr);

    // Rotation globale — modulo PI3 (60°) pour éviter le drift flottant
    float angle = mod(ROT_OFFSET + iTime * ROT_SPEED * TAU, PI3);
    vec2 pBase = rot2D(uv, angle);

    // Espace SDF du logo (proportions originales du shader AS)
    // sc ≈ 1.833 : le bras + flèche (~0.88) tient dans 0.48 uv-unité (2% de marge)
    float sc = 1.833 * SIZE;
    vec2  ps = pBase * sc;

    // ---- Hex central ----
    // Rotation PI/6 supplémentaire : flat-top → pointy-top (même convention que shader 01)
    vec2 pH = rot2D(ps, 0.5235987756); // PI/6

    // T=0    : hex plein blanc de rayon rOuter
    // T>0.3  : l'anneau apparaît progressivement (rHole s'écarte de rInner)
    // T=1    : anneau complet + hex interne (style logo AS)
    float rInner = 0.14;
    float rHole  = rInner * mix(1.0, 1.143, smoothstep(0.3, 0.7, T)); // 0.14 → 0.160
    float rOuter = 0.19; // constant — taille visible du hex à T=0

    float dFull    = sdHexagon(pH, rOuter);
    float dLogo    = min(sdHexagon(pH, rInner), sdHexRing(pH, rHole, rOuter));
    float dCentral = mix(dFull, dLogo, smoothstep(0.3, 0.7, T));

    float d = dCentral;

    // ---- Bras : poussent de T=0 à T=0.6 ----
    float yStart = rOuter + 0.006;           // 0.196 — juste à l'extérieur de l'anneau
    float yEnd   = yStart + 0.364 * smoothstep(0.0, 0.6, T); // → 0.560 à T=0.6

    if (yEnd > yStart + 0.002) {
        float wBase = 0.030, wTip = 0.012, rrShaft = 0.006;
        float dShafts = sdThreeShafts(ps, yStart, yEnd, wBase, wTip, rrShaft);

        // Empêche les bras de mordre dans le creux interne de l'anneau
        dShafts = max(dShafts, -sdHexagon(pH, rHole));

        float kFillet = 0.018 * smoothstep(0.0, 0.3, T);
        d = smin(dCentral, dShafts, max(kFillet, 1e-5));
    }

    // ---- Têtes : apparaissent de T=0.5 à T=0.9 ----
    float T_head = smoothstep(0.5, 0.9, T);

    if (T_head > 0.001) {
        if (HEAD_VARIANT == 0) {
            // Variante A : flèche
            float yTip   = yEnd + 0.300 * T_head;
            float headW  = 0.120 * T_head;
            float headRR = 0.020 * T_head; // dégénère proprement à T_head=0
            float dArrows = sdThreeArrows(ps, yEnd, yTip, headW, headRR);
            d = smin(d, dArrows, max(0.130 * T_head, 1e-5));

        } else {
            // Variante B : petit hexagone au bout de chaque bras
            float nOut   = 0.114 * T_head;
            float nHole  = 0.095 * T_head;
            float nInner = 0.078 * T_head;
            float yNode  = yEnd + nOut * 0.95;

            // Hex-noeuds : centrés sur la pointe de chaque bras, orientés comme le hex central
            vec2 h0 = rot2D(ps                   - vec2(0.0, yNode), 0.5235987756);
            vec2 h1 = rot2D(rot2D(ps,  TAU/3.0)  - vec2(0.0, yNode), 0.5235987756);
            vec2 h2 = rot2D(rot2D(ps, -TAU/3.0)  - vec2(0.0, yNode), 0.5235987756);

            float dRings  = min(sdHexRing(h0, nHole, nOut),
                            min(sdHexRing(h1, nHole, nOut),
                                sdHexRing(h2, nHole, nOut)));
            float dHoles  = min(sdHexagon(h0, nHole),
                            min(sdHexagon(h1, nHole),
                                sdHexagon(h2, nHole)));
            float dInners = min(sdHexagon(h0, nInner),
                            min(sdHexagon(h1, nInner),
                                sdHexagon(h2, nInner)));

            d = smin(d, dRings, max(0.040 * T_head, 1e-5));
            d = max(d, -dHoles);  // creuse la gorge de l'anneau
            d = min(d, dInners);  // replace l'hex interne solide
        }
    }

    // ---- Antialiasing — convention projet : 1.5px ----
    // d est en espace ps (= uv * sc), donc 1px = sc/res en unités ps
    float aa   = 1.5 * sc / res;
    float mask = smoothstep(aa, -aa, d);

    // ---- Post-glitch : flicker, scanlines, grain ----
    float env = glitchEnv(iTime) * gStr;
    float flick = 1.0 - 0.15 * env * (0.5 + 0.5*sin(iTime*42.0 + TAU*hash11(floor(iTime))));
    float scan  = 1.0 - 0.10 * env * (0.5 + 0.5*sin(uv01.y*720.0 + iTime*35.0));
    float grain = (hash21(floor(fragCoord) + floor(iTime*60.0)) - 0.5) * 0.10 * env;
    mask = clamp(mask * flick * scan + grain, 0.0, 1.0);

    // ---- Couleur : blanc (T=0) → dégradé violet/jaune (T=1) à partir de T=0.6 ----
    float gt    = pow(clamp(uv01.y, 0.0, 1.0), GRAD_POWER);
    vec3  grad  = mix(GRAD_BOTTOM, GRAD_TOP, gt);
    vec3  fgCol = mix(vec3(1.0), grad, smoothstep(0.6, 1.0, T));

    fragColor = vec4(mix(BG_COLOR, fgCol, mask), 1.0);
}
