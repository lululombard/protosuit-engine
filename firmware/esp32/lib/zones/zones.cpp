// Le moteur de zones (2026-12-03), voir zones.h.
#include "zones.h"
#include "effets.h"
#include <math.h>
#include <string.h>

namespace zones {

const int LEDS_SORTIE[NB_SORTIES] = {123, 40, 40, 60, 60};
const int DEBUT_SORTIE[NB_SORTIES] = {0, 123, 163, 203, 263};
const uint8_t GRAINE_SORTIE[NB_SORTIES] = {0, 4, 1, 3, 2};

static const float PI_F = 3.14159265f;
static const float GAMMA = 2.2f;

// ---------------------------------------------------------------- courbes
float courbe(uint8_t c, float x) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    switch (c & 0x0F) {
        case DOUCE:    return 0.5f - 0.5f * cosf(PI_F * x);
        case ACCELERE: return x * x;
        case RALENTIT: return 1 - (1 - x) * (1 - x);
        case NETTE:    return 1;
        case EXPO:     return (1 - expf(-5 * x)) / (1 - expf(-5.0f));
        default:       return x;
    }
}

// avancement d'une transition à l'instant t (0 avant le délai, 1 à la fin)
static float avancement(uint32_t t0, uint16_t delai, uint16_t duree, uint8_t c, uint32_t t) {
    int32_t dt = (int32_t)(t - t0) - (int32_t)delai;
    if (dt < 0) return 0;
    if (duree == 0 || dt >= (int32_t)duree) return 1;
    return courbe(c, (float)dt / (float)duree);
}

float Glisse::valeur(uint32_t t) const {
    float e = avancement(t0, delai, duree, courbe, t);
    if (e <= 0) return de;
    if (e >= 1) return vers;
    if (courbe & COURBE_PERCUE) {
        float a = de > 0 ? powf(de, 1.0f / GAMMA) : 0, b = vers > 0 ? powf(vers, 1.0f / GAMMA) : 0;
        float v = a + (b - a) * e;
        return v > 0 ? powf(v, GAMMA) : 0;
    }
    return de + (vers - de) * e;
}

void Glisse::vise(float v, const Marque& m) {
    de = valeur(m.t);
    vers = v;
    t0 = m.t;
    delai = m.delai;
    duree = m.duree;
    courbe = m.courbe;
}

// ---------------------------------------------------------------- OKLab (les valeurs des LEDs sont de la lumière linéaire)
Rgb versOklab(Rgb c) {
    float l = 0.4122214708f * c.r + 0.5363325363f * c.g + 0.0514459929f * c.b;
    float m = 0.2119034982f * c.r + 0.6806995451f * c.g + 0.1073969566f * c.b;
    float s = 0.0883024619f * c.r + 0.2817188376f * c.g + 0.6299787005f * c.b;
    l = cbrtf(l); m = cbrtf(m); s = cbrtf(s);
    return {0.2104542553f * l + 0.7936177850f * m - 0.0040720468f * s,
            1.9779984951f * l - 2.4285922050f * m + 0.4505937099f * s,
            0.0259040371f * l + 0.7827717662f * m - 0.8086757660f * s};
}

Rgb depuisOklab(Rgb c) {
    float l = c.r + 0.3963377774f * c.g + 0.2158037573f * c.b;
    float m = c.r - 0.1055613458f * c.g - 0.0638541728f * c.b;
    float s = c.r - 0.0894841775f * c.g - 1.2914855480f * c.b;
    l = l * l * l; m = m * m * m; s = s * s * s;
    return {+4.0767416621f * l - 3.3077115913f * m + 0.2309699292f * s,
            -1.2684380046f * l + 2.6097574011f * m - 0.3413193965f * s,
            -0.0041960863f * l - 0.7034186147f * m + 1.7076147010f * s};
}

static inline float borne(float v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }

void GlisseCouleur::fixe(Rgb c) {
    de[0] = vers[0] = c.r; de[1] = vers[1] = c.g; de[2] = vers[2] = c.b;
    courbe = 0; duree = delai = 0;
}

Rgb GlisseCouleur::valeur(uint32_t t) const {
    float e = avancement(t0, delai, duree, courbe, t);
    Rgb v;
    if (e <= 0) v = {de[0], de[1], de[2]};
    else if (e >= 1) v = {vers[0], vers[1], vers[2]};
    else v = {de[0] + (vers[0] - de[0]) * e, de[1] + (vers[1] - de[1]) * e, de[2] + (vers[2] - de[2]) * e};
    if (courbe & COURBE_OKLAB) v = depuisOklab(v);
    return {borne(v.r), borne(v.g), borne(v.b)};
}

void GlisseCouleur::vise(Rgb c, const Marque& m) {
    Rgb maintenant = valeur(m.t);
    courbe = m.courbe;
    t0 = m.t;
    delai = m.delai;
    duree = m.duree;
    if (courbe & COURBE_OKLAB) { maintenant = versOklab(maintenant); c = versOklab(c); }
    de[0] = maintenant.r; de[1] = maintenant.g; de[2] = maintenant.b;
    vers[0] = c.r; vers[1] = c.g; vers[2] = c.b;
}

// ---------------------------------------------------------------- marques sur le fil
static inline uint16_t lit16(const uint8_t* p) { return (uint16_t)(p[0] | (p[1] << 8)); }

int decodeMarque(const uint8_t* p, int n, Marque& m) {
    if (n < 11) return -1;
    m = Marque();
    m.t = (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
    m.sorties = p[4]; m.calque = p[5]; m.champs = p[6]; m.courbe = p[7];
    m.delai = lit16(p + 8); m.duree = lit16(p + 10);
    int k = 12;
    if (k > n) return -1;
    if (m.champs & CH_EFFET) { if (k + 1 > n) return -1; m.effet = p[k++]; }
    if (m.champs & CH_COULEUR_A) { if (k + 3 > n) return -1; memcpy(m.a, p + k, 3); k += 3; }
    if (m.champs & CH_COULEUR_B) { if (k + 3 > n) return -1; memcpy(m.b, p + k, 3); k += 3; }
    if (m.champs & CH_INTENSITE) { if (k + 1 > n) return -1; m.intensite = p[k++]; }
    if (m.champs & CH_PARAMS) {
        if (k + 1 > n) return -1;
        int np = p[k++];
        if (k + 3 * np > n) return -1;
        for (int i = 0; i < np; i++) {
            uint8_t num = p[k];
            uint16_t val = lit16(p + k + 1);
            k += 3;
            if (num < MAX_PARAMS && m.nparams < MAX_PARAMS) { m.pnum[m.nparams] = num; m.pval[m.nparams] = val; m.nparams++; }
        }
    }
    if (m.champs & CH_MELANGE) { if (k + 1 > n) return -1; m.melange = p[k++]; }
    if (m.calque >= NB_CALQUES && m.calque != CALQUE_NIVEAU) return -1;
    return k;
}

int encodeMarque(const Marque& m, uint8_t* o) {
    o[0] = m.t & 255; o[1] = (m.t >> 8) & 255; o[2] = (m.t >> 16) & 255; o[3] = (m.t >> 24) & 255;
    o[4] = m.sorties; o[5] = m.calque; o[6] = m.champs; o[7] = m.courbe;
    o[8] = m.delai & 255; o[9] = m.delai >> 8; o[10] = m.duree & 255; o[11] = m.duree >> 8;
    int k = 12;
    if (m.champs & CH_EFFET) o[k++] = m.effet;
    if (m.champs & CH_COULEUR_A) { memcpy(o + k, m.a, 3); k += 3; }
    if (m.champs & CH_COULEUR_B) { memcpy(o + k, m.b, 3); k += 3; }
    if (m.champs & CH_INTENSITE) o[k++] = m.intensite;
    if (m.champs & CH_PARAMS) {
        o[k++] = m.nparams;
        for (int i = 0; i < m.nparams; i++) { o[k++] = m.pnum[i]; o[k++] = m.pval[i] & 255; o[k++] = m.pval[i] >> 8; }
    }
    if (m.champs & CH_MELANGE) o[k++] = m.melange;
    return k;
}

// ---------------------------------------------------------------- état
void Moteur::reinitialise() {
    for (int s = 0; s < NB_SORTIES; s++) {
        Sortie& so = sorties[s];
        so.niveau.fixe(1.0f);
        for (int k = 0; k < NB_CALQUES; k++) {
            Calque& c = so.calques[k];
            c.effet = c.ancien = EFFET_AUCUN;
            c.fondu.fixe(1.0f);
            for (int i = 0; i < MAX_PARAMS; i++) { c.params[i].fixe(0); c.ancienParams[i] = 0; }
            c.A.fixe({0, 0, 0});
            c.B.fixe({0, 0, 0});
            c.intensite.fixe(1.0f);
            c.melange = REMPLACE;
        }
    }
    memset(image, 0, sizeof(image));
}

void Moteur::appliqueCalque(Calque& c, const Marque& m) {
    if (m.champs & CH_EFFET) {
        uint8_t e = m.effet;
        const uint16_t* def = connu(e) ? CATALOGUE[e].defauts : nullptr;
        float voulu[MAX_PARAMS];
        for (int i = 0; i < MAX_PARAMS; i++) voulu[i] = def ? def[i] : 0;
        if (m.champs & CH_PARAMS)
            for (int i = 0; i < m.nparams; i++) voulu[m.pnum[i]] = m.pval[i];
        if (e != c.effet) {
            // fondu enchaîné : l'ancien effet est figé avec ses paramètres de cet instant
            c.ancien = c.effet;
            for (int i = 0; i < MAX_PARAMS; i++) { c.ancienParams[i] = c.params[i].valeur(m.t); c.params[i].fixe(voulu[i]); }
            c.effet = e;
            c.fondu.de = 0; c.fondu.vers = 1; c.fondu.t0 = m.t; c.fondu.delai = m.delai; c.fondu.duree = m.duree;
            c.fondu.courbe = m.courbe & 0x0F;
        } else {
            for (int i = 0; i < MAX_PARAMS; i++) c.params[i].vise(voulu[i], m);
        }
    } else if (m.champs & CH_PARAMS) {
        for (int i = 0; i < m.nparams; i++) c.params[m.pnum[i]].vise(m.pval[i], m);
    }
    if (m.champs & CH_COULEUR_A) c.A.vise({m.a[0] / 255.0f, m.a[1] / 255.0f, m.a[2] / 255.0f}, m);
    if (m.champs & CH_COULEUR_B) c.B.vise({m.b[0] / 255.0f, m.b[1] / 255.0f, m.b[2] / 255.0f}, m);
    if (m.champs & CH_INTENSITE) c.intensite.vise(m.intensite / 255.0f, m);
    if (m.champs & CH_MELANGE) c.melange = m.melange & 3;
}

void Moteur::applique(const Marque& m) {
    for (int s = 0; s < NB_SORTIES; s++) {
        if (!(m.sorties & (1 << s))) continue;
        if (m.calque == CALQUE_NIVEAU) {
            if (m.champs & CH_INTENSITE) sorties[s].niveau.vise(m.intensite / 255.0f, m);
        } else if (m.calque < NB_CALQUES) {
            appliqueCalque(sorties[s].calques[m.calque], m);
        }
    }
}

// ---------------------------------------------------------------- rendu
static void compose(Rgb* comp, const Rgb* buf, int n, float w, uint8_t mode) {
    if (w <= 0) return;
    switch (mode) {
        case AJOUTE:
            for (int i = 0; i < n; i++) { comp[i].r += buf[i].r * w; comp[i].g += buf[i].g * w; comp[i].b += buf[i].b * w; }
            break;
        case MAXI:
            for (int i = 0; i < n; i++) {
                float r = buf[i].r * w, g = buf[i].g * w, b = buf[i].b * w;
                if (r > comp[i].r) comp[i].r = r;
                if (g > comp[i].g) comp[i].g = g;
                if (b > comp[i].b) comp[i].b = b;
            }
            break;
        case MULTIPLIE:
            for (int i = 0; i < n; i++) {
                comp[i].r *= 1 + (buf[i].r - 1) * w; comp[i].g *= 1 + (buf[i].g - 1) * w; comp[i].b *= 1 + (buf[i].b - 1) * w;
            }
            break;
        default:   // REMPLACE : l'intensité est l'opacité
            if (w >= 1) { memcpy(comp, buf, sizeof(Rgb) * n); break; }
            for (int i = 0; i < n; i++) {
                comp[i].r += (buf[i].r - comp[i].r) * w; comp[i].g += (buf[i].g - comp[i].g) * w; comp[i].b += (buf[i].b - comp[i].b) * w;
            }
    }
}

void Moteur::rendSortie(int s, uint32_t t, const Tempo& tempo) {
    const int n = LEDS_SORTIE[s];
    Rgb* comp = image + DEBUT_SORTIE[s];
    memset(comp, 0, sizeof(Rgb) * n);
    Contexte cx;
    cx.t = t; cx.tempo = &tempo; cx.sortie = s; cx.graine = GRAINE_SORTIE[s]; cx.n = n;
    for (int k = 0; k < NB_CALQUES; k++) {
        Calque& c = sorties[s].calques[k];
        float f = c.fondu.valeur(t);
        bool ancienVisible = f < 1 && c.ancien != EFFET_AUCUN;
        if (c.effet == EFFET_AUCUN && !ancienVisible) continue;
        float I = c.intensite.valeur(t);
        if (I <= 0) continue;
        cx.A = c.A.valeur(t);
        cx.B = c.B.valeur(t);
        FnSource sNouv = c.effet != EFFET_AUCUN ? source(c.effet) : nullptr;
        FnFiltre fNouv = c.effet != EFFET_AUCUN ? filtre(c.effet) : nullptr;
        FnSource sAnc = ancienVisible ? source(c.ancien) : nullptr;
        FnFiltre fAnc = ancienVisible ? filtre(c.ancien) : nullptr;
        if (sNouv && sAnc) {
            // deux sources : mélangées LED par LED, puis posées comme un seul calque
            for (int i = 0; i < MAX_PARAMS; i++) cx.p[i] = c.params[i].valeur(t);
            sNouv(cx, tampon1);
            for (int i = 0; i < MAX_PARAMS; i++) cx.p[i] = c.ancienParams[i];
            sAnc(cx, tampon2);
            for (int i = 0; i < n; i++) {
                tampon1[i].r = tampon2[i].r + (tampon1[i].r - tampon2[i].r) * f;
                tampon1[i].g = tampon2[i].g + (tampon1[i].g - tampon2[i].g) * f;
                tampon1[i].b = tampon2[i].b + (tampon1[i].b - tampon2[i].b) * f;
            }
            compose(comp, tampon1, n, I, c.melange);
            continue;
        }
        // sinon : l'ancien s'efface (poids 1 - f), le nouveau apparaît (poids f)
        if (ancienVisible) {
            for (int i = 0; i < MAX_PARAMS; i++) cx.p[i] = c.ancienParams[i];
            float w = I * (1 - f);
            if (sAnc) { sAnc(cx, tampon1); compose(comp, tampon1, n, w, c.melange); }
            else if (fAnc) fAnc(cx, w, comp);
        }
        if (c.effet != EFFET_AUCUN) {
            for (int i = 0; i < MAX_PARAMS; i++) cx.p[i] = c.params[i].valeur(t);
            float w = (c.ancien != EFFET_AUCUN || f >= 1) ? (ancienVisible ? I * f : I) : I * f;
            if (sNouv) { sNouv(cx, tampon1); compose(comp, tampon1, n, w, c.melange); }
            else if (fNouv) fNouv(cx, w, comp);
        }
    }
    float niv = sorties[s].niveau.valeur(t);
    for (int i = 0; i < n; i++) {
        comp[i].r = borne(comp[i].r * niv);
        comp[i].g = borne(comp[i].g * niv);
        comp[i].b = borne(comp[i].b * niv);
    }
}

void Moteur::rend(uint32_t t, const Tempo& tempo) {
    for (int s = 0; s < NB_SORTIES; s++) rendSortie(s, t, tempo);
}

}  // namespace zones
