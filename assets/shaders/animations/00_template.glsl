// ============================================================
//  PROTOGEN EYE — Shader XX : [NOM]
//  Basé sur INPUTS.md — tous les #define BASE sont obligatoires
// ============================================================

// --- BASE (obligatoire) ---
#define SIZE       0.15          // Taille de la forme principale (0.0 → 1.0)
#define ROT_OFFSET 0.5236        // Orientation de base en radians (PI/6 = pointe en haut)
#define ROT_SPEED  0.0           // Vitesse de rotation (tours/s, négatif = sens inverse)
#define BG_COLOR   vec3(0.0)     // Couleur du fond
#define HEX_COLOR  vec3(1.0)     // Couleur principale / hexagone

// --- ANIMATION (optionnel) ---
// #define SPEED      1.0        // Vitesse globale des animations hors rotation
// #define INTENSITY  1.0        // Amplitude des effets (0.0 → 1.0)

// --- COULEURS SECONDAIRES (optionnel) ---
// #define COLOR_B    vec3(0.5)  // Couleur secondaire
// #define COLOR_C    vec3(1.0)  // Couleur tertiaire

// --- VITESSES RÉGLABLES (2026-12-05) ---
// Un réglage de vitesse ne se multiplie JAMAIS par iTime : changer la vitesse ferait sauter l'animation (tout le
// temps écoulé est remis à l'échelle). Déclarer plutôt la somme, que le renderer calcule image par image :
//   uniform float rotSpeed;            // le réglage (config.yaml)
//   uniform float rotSpeedPhase;       // ∫ rotSpeed dt : remplace iTime * rotSpeed
//   uniform float pulsePeriodCycles;   // ∫ dt / pulsePeriod : remplace iTime / pulsePeriod
//   uniform float bpm_speedPhase;      // ∫ bpm * speed dt : remplace iTime * bpm * speed
// Commence à 0 avec l'animation, comme iTime. Exemple : angle = mod(ROT_OFFSET + rotSpeedPhase * TAU, TAU)
// (modulo un tour entier : un modulo plus court ramène d'un coup ce qui n'a pas sa symétrie).
//
// --- AU RYTHME DE LA MUSIQUE (2026-12-06) ---
// Une animation qui bat au tempo déclare le réglage « bpm » et sa somme :
//   uniform float bpm;  uniform float bpmPhase;     // temps écoulés = bpmPhase / 60.0
// Pendant un spectacle, la régie envoie l'horloge musicale : bpm devient le tempo du morceau et bpmPhase sa
// position (temps × 60), un multiple de 4 temps tombant sur chaque début de mesure. floor(bpmPhase / 60.0) est
// donc le temps du morceau et fract(bpmPhase / 240.0) la position dans la mesure. Hors spectacle, elle tourne
// librement au bpm réglé.
// Piège (dnb_envol, 2026-12-06) : ne jamais multiplier une position par un facteur qui varie (un kick, une
// enveloppe) : beats * vitesse * (1 + kick) fait bondir puis reculer à chaque temps, d'autant plus fort que le
// morceau avance (en spectacle bpmPhase vaut déjà des centaines de temps). Ajouter plutôt l'intégrale du coup :
//   surge = (floor(beats) * (1.0 - exp(-5.0)) + (1.0 - exp(-fract(beats) * 5.0))) / 5.0;  pos = beats + 0.6 * surge;
// Et caler sur la grille ce qui se répète (un trait par temps, par demi-temps), sinon le rythme « glisse ».
// Tester un shader au rythme avec bpmPhase grand (des centaines de temps), pas seulement depuis 0.
// Un mouvement se POSE sur le temps (il accélère pendant le demi-temps d'avant et frappe le temps), il n'en part
// pas : l'œil cale le rythme sur l'arrivée, un départ sur le temps paraît en retard (dnb_envol, 2026-12-06).

// ============================================================

const float TAU = 6.28318530718;
const float PI3 = 1.04719755120; // TAU / 6  →  60° (symétrie hexagonale)

// SDF hexagone régulier (flat-top), r = rayon
// d < 0 : intérieur  |  d > 0 : extérieur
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

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
    // UV centré, normalisé par le petit côté
    vec2 uv = (fragCoord - 0.5 * iResolution.xy) / min(iResolution.x, iResolution.y);

    // Rotation de base + animation, modulo 60°
    float angle = mod(ROT_OFFSET + iTime * ROT_SPEED * TAU, PI3);
    vec2 p = rot2D(uv, angle);

    // --- Logique du shader ici ---
    float d = sdHexagon(p, SIZE);

    // Antialiasing 1 pixel
    float aa = 1.5 / min(iResolution.x, iResolution.y);
    float mask = smoothstep(aa, -aa, d);

    vec3 col = mix(BG_COLOR, HEX_COLOR, mask);
    fragColor = vec4(col, 1.0);
}
