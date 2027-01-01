#version 300 es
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
// @commun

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
