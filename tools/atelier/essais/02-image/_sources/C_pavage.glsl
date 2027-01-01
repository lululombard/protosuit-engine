#version 300 es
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
// @commun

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
