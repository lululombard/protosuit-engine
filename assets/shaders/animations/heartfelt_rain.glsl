#version 300 es
precision highp float;

// PLUIE SUR VITRE (Heartfelt, adapté) — 2026-12-06
// D'après « Heartfelt » de Martijn Steinrucken aka BigWings (2017), https://www.shadertoy.com/view/ltffzl
// Licence Creative Commons Attribution-NonCommercial-ShareAlike 3.0 Unported : cette adaptation reste sous la même
// licence (pas d'usage commercial, attribution, partage à l'identique).
//
// Gardé : la vitre embuée, les gouttes qui coulent et creusent des traînées nettes dans la buée, les gouttelettes
// fixes qui apparaissent et s'effacent, les éclairs.
// Retiré : la forme de cœur, le zoom qui recule, l'ouverture en fondu au noir.
// Orage (2026-12-06) : les éclairs de l'original multipliaient l'image, invisibles sur un fond sombre ; ils éclairent
// maintenant le ciel derrière la vitre (réfracté par les gouttes) et la buée. Au boop : un orage de quelques secondes
// (salve d'éclairs, la pluie redouble), puis le calme revient. Hors boop, des éclairs rares (réglage `lightning`).
// Changé : l'image de fond (une photo sur Shadertoy, floutée par les mipmaps) est remplacée par des lumières de ville
// calculées ici, dont le flou suit la buée : nettes à travers les gouttes et les traînées, floues ailleurs.

uniform float iTime;
uniform vec2 iResolution;

uniform float rainAmount;      // 0 = quelques gouttes, 1 = averse
uniform float rainVariation;   // 0 = pluie constante, 1 = la pluie monte et descend lentement (comme l'original)
uniform float rainSpeed;       // vitesse des gouttes
uniform float rainSpeedPhase;  // ∫ rainSpeed dt (calculé par le renderer)
uniform float fogAmount;       // 0 = vitre claire, 1 = très embuée
uniform vec3  lightColor;      // couleur des lumières derrière la vitre
uniform vec3  warmColor;       // seconde couleur des lumières
uniform float lightning;       // éclairs d'ambiance, hors boop (0 = aucun)
uniform float boopStorm;       // force de l'orage au boop (0 = rien au boop)
uniform float iBoopTime;       // s depuis le début du dernier boop (-1 = jamais), fourni par le renderer

in vec2 v_fragCoord;
out vec4 fragColor;

#define S(a, b, t) smoothstep(a, b, t)

vec3 N13(float p) {
    // from Dave Hoskins
    vec3 p3 = fract(vec3(p) * vec3(.1031, .11369, .13787));
    p3 += dot(p3, p3.yzx + 19.19);
    return fract(vec3((p3.x + p3.y) * p3.z, (p3.x + p3.z) * p3.y, (p3.y + p3.z) * p3.x));
}

float N(float t) {
    return fract(sin(t * 12345.564) * 7658.76);
}

float Saw(float b, float t) {
    return S(0., b, t) * S(1., b, t);
}

vec2 DropLayer2(vec2 uv, float t) {
    vec2 UV = uv;
    uv.y += t * 0.75;
    vec2 a = vec2(6., 1.);
    vec2 grid = a * 2.;
    vec2 id = floor(uv * grid);
    float colShift = N(id.x);
    uv.y += colShift;
    id = floor(uv * grid);
    vec3 n = N13(id.x * 35.2 + id.y * 2376.1);
    vec2 st = fract(uv * grid) - vec2(.5, 0);
    float x = n.x - .5;
    float y = UV.y * 20.;
    float wiggle = sin(y + sin(y));
    x += wiggle * (.5 - abs(x)) * (n.z - .5);
    x *= .7;
    float ti = fract(t + n.z);
    y = (Saw(.85, ti) - .5) * .9 + .5;
    vec2 p = vec2(x, y);
    float d = length((st - p) * a.yx);
    float mainDrop = S(.4, .0, d);
    float r = sqrt(S(1., y, st.y));
    float cd = abs(st.x - x);
    float trail = S(.23 * r, .15 * r * r, cd);
    float trailFront = S(-.02, .02, st.y - y);
    trail *= trailFront * r * r;
    y = UV.y;
    y = fract(y * 10.) + (st.y - .5);
    float dd = length(st - vec2(x, y));
    float droplets = S(.3, 0., dd);
    float m = mainDrop + droplets * r * trailFront;
    return vec2(m, trail);
}

float StaticDrops(vec2 uv, float t) {
    uv *= 40.;
    vec2 id = floor(uv);
    uv = fract(uv) - .5;
    vec3 n = N13(id.x * 107.45 + id.y * 3543.654);
    vec2 p = (n.xy - .5) * .7;
    float d = length(uv - p);
    float fade = Saw(.025, fract(t + n.z));
    return S(.3, 0., d) * fract(n.z * 10.) * fade;
}

vec2 Drops(vec2 uv, float t, float l0, float l1, float l2) {
    float s = StaticDrops(uv, t) * l0;
    vec2 m1 = DropLayer2(uv, t) * l1;
    vec2 m2 = DropLayer2(uv * 1.85, t) * l2;
    float c = s + m1.x + m2.x;
    c = S(.3, 1., c);
    return vec2(c, max(m1.y * l0, m2.y * l1));
}

// ------------------------------------------------------------------ derrière la vitre : des lumières de ville
float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

// une couche de lumières (une par case), disques dont le bord s'adoucit avec le flou
vec3 lumieres(vec2 uv, float cases, float blur, float graine) {
    vec3 col = vec3(0.);
    vec2 g = uv * cases;
    vec2 id0 = floor(g);
    for (int j = -1; j <= 1; j++)
    for (int i = -1; i <= 1; i++) {
        vec2 id = id0 + vec2(i, j);
        float h = hash21(id + graine);
        if (h < .35) continue;                                     // cases vides
        vec2 pos = id + .5 + (vec2(hash21(id * 1.7 + graine), hash21(id * 2.3 + graine)) - .5) * .8;
        float d = length(g - pos);
        float r = .18 + blur * .07;                                // le flou agrandit le disque...
        float doux = mix(.04, .9, clamp(blur / 6., 0., 1.));       // ...et adoucit son bord
        float disque = S(r, r * (1. - doux), d);
        float k = hash21(id * 3.1 + graine);
        vec3 c = mix(lightColor, warmColor, step(.5, k));
        c = mix(c, vec3(1.), .15 * fract(k * 7.));
        float clignote = .75 + .25 * sin(iTime * (.3 + h) + h * 40.);
        col += c * disque * (.25 + .75 * h) * clignote / (1. + blur * .25);
    }
    return col;
}

float gEclair;   // lumière de l'éclair en cours, lue par fond()

vec3 fond(vec2 UV, float blur) {
    vec2 p = UV;
    vec3 col = mix(vec3(.010, .012, .025), vec3(.03, .035, .06), S(1., .0, p.y));   // ciel de nuit, un peu plus clair en bas
    col += lumieres(p + vec2(0., .02), 5., blur, 0.) * S(.95, .35, p.y);
    col += lumieres(p * vec2(1., 1.2) + vec2(.37, 0.), 9., blur, 17.) * .6 * S(.85, .2, p.y);
    col += mix(lightColor, warmColor, .5) * .02 * blur;                                 // la buée diffuse la lumière
    // l'éclair : tout le ciel blanchit (plus fort en haut), la buée s'illumine, les lumières pâlissent
    col += vec3(.75, .8, 1.) * gEclair * (.35 + .65 * S(.0, 1., p.y)) * (.6 + .08 * blur);
    return col;
}

void main() {
    vec2 fragCoord = v_fragCoord;
    vec2 uv = (fragCoord.xy - .5 * iResolution.xy) / iResolution.y;
    vec2 UV = fragCoord.xy / iResolution.xy;
    float T = mod(iTime, 3600.);

    // ---- l'orage : au boop, une salve d'éclairs et la pluie qui redouble ; sinon des éclairs rares
    float bt = iBoopTime;
    float orage = bt >= 0. ? S(0., .6, bt) * S(9., 4., bt) * boopStorm : 0.;
    float salve = 0.;
    if (bt >= 0. && bt < 9.) {
        // impacts à des instants fixes après le boop, chacun avec son scintillement
        const float tI[6] = float[](.05, .22, .9, 2.3, 3.9, 6.2);
        const float aI[6] = float[](1., .7, .9, .6, .8, .4);
        for (int i = 0; i < 6; i++) {
            float u = bt - tI[i];
            if (u < 0.) continue;
            salve += aI[i] * exp(-u * 4.5) * (.55 + .45 * sin(u * 45. + float(i)));   // ~0,5 s qui scintille
        }
    }
    float tl = (T + 3.) * .5;
    float ambiant = sin(tl * sin(tl * 10.)) * pow(max(0., sin(tl + sin(tl))), 10.);      // l'éclair de l'original
    gEclair = max(salve * boopStorm, max(ambiant, 0.) * lightning * .6);

    float t = mod(rainSpeedPhase, 3600.) * .2;
    float rain = clamp(rainAmount + rainVariation * .3 * sin(T * .05) + orage * .35, 0., 1.);

    float maxBlur = mix(3., 6., rain) * mix(.4, 1.3, fogAmount);
    float minBlur = 2. * mix(.5, 1.2, fogAmount);

    uv *= .7;                       // cadrage fixe (l'original zoomait et reculait en boucle)

    float staticDrops = S(-.5, 1., rain) * 2.;
    float layer1 = S(.25, .75, rain);
    float layer2 = S(.0, .5, rain);

    vec2 c = Drops(uv, t, staticDrops, layer1, layer2);
    vec2 e = vec2(.001, 0.);
    float cx = Drops(uv + e, t, staticDrops, layer1, layer2).x;
    float cy = Drops(uv + e.yx, t, staticDrops, layer1, layer2).x;
    vec2 n = vec2(cx - c.x, cy - c.x);

    float focus = mix(maxBlur - c.y, minBlur, S(.1, .2, c.x));
    vec3 col = fond(UV + n, focus);

    // post-traitement de l'original, sans le fondu d'ouverture
    float colFade = sin(tl * .2) * .5 + .5;
    col *= mix(vec3(1.), vec3(.8, .9, 1.3), colFade);         // léger glissement de couleur
    col *= 1. + gEclair * .5;                                   // et l'image entière s'éclaire un peu
    col *= mix(1., .7, orage * (1. - gEclair));                  // entre deux éclairs, l'orage assombrit
    col *= 1. - dot(UV - .5, UV - .5);                          // vignette
    fragColor = vec4(col, 1.);
}
