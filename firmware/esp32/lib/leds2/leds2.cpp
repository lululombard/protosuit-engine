// Le moteur LED v2 (2026-12-05), voir leds2.h.
#include "leds2.h"
#include "bruit2.h"
#include <math.h>
#include <string.h>

namespace leds2 {

static const float PI_F = 3.14159265f;
static const float GAMMA = 2.2f;

// ---------------------------------------------------------------- courbes et transitions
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

// ---------------------------------------------------------------- temps musical et formes
double dureeMs(uint16_t code, const Tempo& tp) {
    if (code & DUREE_MS) return (double)(code & 0x7FFF);
    return (double)code * (double)tp.temps_ms / 96.0;
}

double cycles(uint16_t periode, uint32_t t, const Tempo& tp) {
    if (periode & DUREE_MS) {
        uint16_t ms = periode & 0x7FFF;
        return (double)t / (double)(ms ? ms : 1);
    }
    double temps = ((double)t - (double)tp.origine_ms) / (double)tp.temps_ms;
    return temps * 96.0 / (double)(periode ? periode : 1);
}

float forme(uint8_t f, uint8_t rapport, double cyc, uint32_t graine) {
    double c = floor(cyc);
    float x = (float)(cyc - c);
    uint32_t ci = (uint32_t)(int64_t)c;
    switch (f) {
        case TRIANGLE:         return x < 0.5f ? 2 * x : 2 - 2 * x;
        case SCIE_MONTANTE:    return x;
        case SCIE_DESCENDANTE: return 1 - x;
        case CARRE:            return x < rapport / 256.0f ? 1.0f : 0.0f;
        case ALEA_LISSE: {
            float h0 = hasard8(ci, graine, 91) / 255.0f, h1 = hasard8(ci + 1, graine, 91) / 255.0f;
            float s = x * x * (3 - 2 * x);
            return h0 + (h1 - h0) * s;
        }
        case ALEA_PALIERS:     return hasard8(ci, graine, 91) / 255.0f;
        default:               return 0.5f - 0.5f * cosf(2 * PI_F * x);   // SINUS : part du bas
    }
}

// valeur d'une cible à l'instant t : la valeur fixe, fondue avec sa modulation (s'il y en a une)
static float module(float base, const Modulation* mods, uint8_t cible, float echelle, uint32_t t, const Tempo& tp,
                    uint32_t graine) {
    for (int i = 0; i < NB_MODS; i++) {
        const Modulation& md = mods[i];
        if (md.cible != cible) continue;
        float w = md.poids.valeur(t);
        if (w <= 0) continue;
        double cyc = cycles(md.periode, t, tp) + md.phase / 256.0;
        float v = (md.de + (md.a - md.de) * forme(md.forme, md.rapport, cyc, graine * 16u + cible)) * echelle;
        base += (v - base) * w;
    }
    return base;
}

static void poseModulation(Modulation* mods, const ModMarque& mm, const Marque& m) {
    Modulation* place = nullptr;
    for (int i = 0; i < NB_MODS && !place; i++) if (mods[i].cible == mm.cible) place = &mods[i];
    bool neuve = !place;
    for (int i = 0; i < NB_MODS && !place; i++)
        if (mods[i].cible == 0xFF || (mods[i].finie && mods[i].poids.valeur(m.t) <= 0)) place = &mods[i];
    if (!place) return;   // plus de place : ignorée (l'éditeur l'empêche)
    if (neuve) place->poids.fixe(0);
    place->cible = mm.cible;
    place->forme = mm.forme;
    place->rapport = mm.rapport;
    place->phase = mm.phase;
    place->periode = mm.periode;
    place->de = mm.de;
    place->a = mm.a;
    place->finie = false;
    place->poids.vise(1, m);
    place->poids.courbe &= 0x0F;
}

// (2026-12-05) une modulation déjà en train de s'éteindre (un fondu de section) : un arrêt qui finit plus tôt
// l'emporte (le stroboscope à durée s'arrête à sa durée, même si une section l'éteignait en douceur juste avant)
static void finModulation(Modulation* mods, uint8_t cible, const Marque& m) {
    for (int i = 0; i < NB_MODS; i++) {
        if (mods[i].cible != cible) continue;
        if (mods[i].finie && (uint64_t)m.t + m.delai + m.duree
                >= (uint64_t)mods[i].poids.t0 + mods[i].poids.delai + mods[i].poids.duree) continue;
        mods[i].finie = true;
        mods[i].poids.vise(0, m);
        mods[i].poids.courbe &= 0x0F;
    }
}

// ---------------------------------------------------------------- marques sur le fil
// en-tête (13 octets) : t u32, sorties u16, cible u8, courbe u8, delai u16, duree u16, longueur u8 (des champs)
// puis les champs : type u8, longueur u8, données (petit-boutiste)
static inline uint16_t lit16(const uint8_t* p) { return (uint16_t)(p[0] | (p[1] << 8)); }
static inline void ecrit16(uint8_t* p, uint16_t v) { p[0] = v & 255; p[1] = v >> 8; }

int decodeMarque(const uint8_t* p, int n, Marque& m) {
    if (n < 13) return -1;
    m = Marque();
    m.t = (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
    m.sorties = lit16(p + 4);
    m.cible = p[6]; m.courbe = p[7];
    m.delai = lit16(p + 8); m.duree = lit16(p + 10);
    int fin = 13 + p[12];
    if (fin > n) return -1;
    int k = 13;
    while (k < fin) {
        if (k + 2 > fin) return -1;
        uint8_t type = p[k], lg = p[k + 1];
        const uint8_t* d = p + k + 2;
        if (k + 2 + lg > fin) return -1;
        k += 2 + lg;
        switch (type) {
            case T_BRIQUE:    if (lg >= 1) { m.brique = d[0]; break; } continue;
            case T_COULEUR_A: if (lg >= 3) { memcpy(m.a, d, 3); break; } continue;
            case T_COULEUR_B: if (lg >= 3) { memcpy(m.b, d, 3); break; } continue;
            case T_INTENSITE: if (lg >= 1) { m.intensite = d[0]; break; } continue;
            case T_MELANGE:   if (lg >= 1) { m.melange = d[0] & 3; break; } continue;
            case T_LECTURE:   if (lg >= 1 && d[0] < NB_LECTURES) { m.lecture = d[0]; break; } continue;
            case T_REGLAGE:
                if (lg >= 3 && d[0] < MAX_PARAMS && m.nreglages < MAX_PARAMS) {
                    m.rnum[m.nreglages] = d[0]; m.rval[m.nreglages] = lit16(d + 1); m.nreglages++;
                    break;
                }
                continue;
            case T_MODULATION:
                if (lg >= 10 && m.nmods < NB_MODS) {
                    ModMarque& mm = m.mods[m.nmods++];
                    mm.cible = d[0]; mm.forme = d[1]; mm.rapport = d[2]; mm.phase = d[3];
                    mm.periode = lit16(d + 4); mm.de = lit16(d + 6); mm.a = lit16(d + 8);
                    break;
                }
                continue;
            case T_FIN_MODULATION:
                if (lg >= 1 && m.nfins < NB_FINS) { m.fins[m.nfins++] = d[0]; break; }
                continue;
            default: continue;   // champ inconnu (plus récent que ce firmware) : sauté
        }
        m.presents |= (uint16_t)(1u << type);
    }
    return fin;   // une cible inconnue est lue mais sans effet
}

int encodeMarque(const Marque& m, uint8_t* o) {
    o[0] = m.t & 255; o[1] = (m.t >> 8) & 255; o[2] = (m.t >> 16) & 255; o[3] = (m.t >> 24) & 255;
    ecrit16(o + 4, m.sorties);
    o[6] = m.cible; o[7] = m.courbe;
    ecrit16(o + 8, m.delai); ecrit16(o + 10, m.duree);
    int k = 13;
    auto champ = [&](uint8_t type, uint8_t lg) { o[k++] = type; o[k++] = lg; };
    if (m.a_(T_BRIQUE)) { champ(T_BRIQUE, 1); o[k++] = m.brique; }
    if (m.a_(T_COULEUR_A)) { champ(T_COULEUR_A, 3); memcpy(o + k, m.a, 3); k += 3; }
    if (m.a_(T_COULEUR_B)) { champ(T_COULEUR_B, 3); memcpy(o + k, m.b, 3); k += 3; }
    if (m.a_(T_INTENSITE)) { champ(T_INTENSITE, 1); o[k++] = m.intensite; }
    for (int i = 0; i < m.nreglages; i++) { champ(T_REGLAGE, 3); o[k++] = m.rnum[i]; ecrit16(o + k, m.rval[i]); k += 2; }
    if (m.a_(T_MELANGE)) { champ(T_MELANGE, 1); o[k++] = m.melange; }
    if (m.a_(T_LECTURE)) { champ(T_LECTURE, 1); o[k++] = m.lecture; }
    for (int i = 0; i < m.nmods; i++) {
        const ModMarque& mm = m.mods[i];
        champ(T_MODULATION, 10);
        o[k++] = mm.cible; o[k++] = mm.forme; o[k++] = mm.rapport; o[k++] = mm.phase;
        ecrit16(o + k, mm.periode); ecrit16(o + k + 2, mm.de); ecrit16(o + k + 4, mm.a); k += 6;
    }
    for (int i = 0; i < m.nfins; i++) { champ(T_FIN_MODULATION, 1); o[k++] = m.fins[i]; }
    o[12] = (uint8_t)(k - 13);
    return k;
}

// ---------------------------------------------------------------- état
Moteur::Moteur() {
    for (int s = 0; s < NB_SORTIES; s++) {
        const int n = LEDS_SORTIE[s], mi = MILIEU_SORTIE[s];
        const int demi = mi > n - mi ? mi : n - mi;
        for (int i = 0; i < n; i++) {
            int dist = i >= mi ? i - mi : mi - 1 - i;
            pos[s][RUBAN][i] = (uint8_t)i;
            pos[s][RUBAN_INVERSE][i] = (uint8_t)(n - 1 - i);
            pos[s][MILIEU_BOUTS][i] = (uint8_t)dist;
            pos[s][BOUTS_MILIEU][i] = (uint8_t)(demi - 1 - dist);
        }
        longueur[s][RUBAN] = longueur[s][RUBAN_INVERSE] = n;
        longueur[s][MILIEU_BOUTS] = longueur[s][BOUTS_MILIEU] = demi;
    }
    reinitialise();
}

static void videMods(Modulation* mods) {
    for (int i = 0; i < NB_MODS; i++) { mods[i].cible = 0xFF; mods[i].finie = false; mods[i].poids.fixe(0); }
}

void Moteur::reinitialise() {
    for (int s = 0; s < NB_SORTIES; s++) {
        Sortie& so = sorties[s];
        so.niveau.fixe(1.0f);
        videMods(so.mods);
        for (int k = 0; k < NB_CALQUES; k++) {
            Calque& c = so.calques[k];
            c.brique = c.ancienne = BRIQUE_AUCUNE;
            c.fondu.fixe(1.0f);
            for (int i = 0; i < MAX_PARAMS; i++) { c.reglages[i].fixe(0); c.anciensReglages[i] = 0; }
            c.A.fixe({0, 0, 0});
            c.B.fixe({0, 0, 0});
            c.intensite.fixe(1.0f);
            c.melange = REMPLACE;
            c.lecture = c.ancienneLecture = RUBAN;
            for (int i = 0; i < NB_DEPARTS; i++) c.departs[i] = c.anciensDeparts[i] = AUCUN_DEPART;
            videMods(c.mods);
        }
    }
    memset(image, 0, sizeof(image));
}

void Moteur::appliqueCalque(Calque& c, const Marque& m) {
    if (m.a_(T_BRIQUE)) {
        uint8_t e = connue(m.brique) ? m.brique : (uint8_t)BRIQUE_AUCUNE;
        float voulu[MAX_PARAMS];
        for (int i = 0; i < MAX_PARAMS; i++) voulu[i] = BRIQUES[e].defauts[i];
        for (int i = 0; i < m.nreglages; i++) voulu[m.rnum[i]] = m.rval[i];
        if (e != c.brique) {
            // fondu enchaîné : l'ancienne brique est figée avec ses réglages (fixes) de cet instant
            c.ancienne = c.brique;
            c.ancienneLecture = c.lecture;
            for (int i = 0; i < NB_DEPARTS; i++) c.anciensDeparts[i] = c.departs[i];
            for (int i = 0; i < MAX_PARAMS; i++) {
                c.anciensReglages[i] = c.reglages[i].valeur(m.t);
                c.reglages[i].fixe(voulu[i]);
            }
            for (int i = 0; i < NB_MODS; i++)   // les modulations des réglages appartenaient à l'ancienne brique
                if (c.mods[i].cible < MOD_INTENSITE) { c.mods[i].cible = 0xFF; c.mods[i].finie = false; }
            c.brique = e;
            c.fondu.de = 0; c.fondu.vers = 1; c.fondu.t0 = m.t; c.fondu.delai = m.delai; c.fondu.duree = m.duree;
            c.fondu.courbe = m.courbe & 0x0F;
        } else {
            for (int i = 0; i < MAX_PARAMS; i++) c.reglages[i].vise(voulu[i], m);
        }
        for (int i = NB_DEPARTS - 1; i > 0; i--) c.departs[i] = c.departs[i - 1];   // une impulsion de plus
        c.departs[0] = m.t;
    } else {
        for (int i = 0; i < m.nreglages; i++) c.reglages[m.rnum[i]].vise(m.rval[i], m);
    }
    if (m.a_(T_COULEUR_A)) c.A.vise({m.a[0] / 255.0f, m.a[1] / 255.0f, m.a[2] / 255.0f}, m);
    if (m.a_(T_COULEUR_B)) c.B.vise({m.b[0] / 255.0f, m.b[1] / 255.0f, m.b[2] / 255.0f}, m);
    if (m.a_(T_INTENSITE)) c.intensite.vise(m.intensite / 255.0f, m);
    if (m.a_(T_MELANGE)) c.melange = m.melange & 3;
    if (m.a_(T_LECTURE)) c.lecture = m.lecture;
    for (int i = 0; i < m.nfins; i++) finModulation(c.mods, m.fins[i], m);
    for (int i = 0; i < m.nmods; i++) if (m.mods[i].cible <= MOD_INTENSITE) poseModulation(c.mods, m.mods[i], m);
}

void Moteur::applique(const Marque& m) {
    for (int s = 0; s < NB_SORTIES; s++) {
        if (!(m.sorties & (1u << s))) continue;
        Sortie& so = sorties[s];
        if (m.cible == CIBLE_NIVEAU) {
            if (m.a_(T_INTENSITE)) so.niveau.vise(m.intensite / 255.0f, m);
            for (int i = 0; i < m.nfins; i++) finModulation(so.mods, m.fins[i], m);
            for (int i = 0; i < m.nmods; i++) if (m.mods[i].cible == MOD_INTENSITE) poseModulation(so.mods, m.mods[i], m);
        } else if (m.cible < NB_CALQUES) {
            appliqueCalque(so.calques[m.cible], m);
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

void Moteur::rendSortie(int s, uint32_t t, const Tempo& tp) {
    const int n = LEDS_SORTIE[s];
    Rgb* comp = image + DEBUT_SORTIE[s];
    memset(comp, 0, sizeof(Rgb) * n);
    Sortie& so = sorties[s];
    Contexte cx;
    cx.t = t; cx.tempo = &tp; cx.sortie = s; cx.n = n;
    for (int k = 0; k < NB_CALQUES; k++) {
        Calque& c = so.calques[k];
        float f = c.fondu.valeur(t);
        bool ancienneVisible = f < 1 && c.ancienne != BRIQUE_AUCUNE;
        if (c.brique == BRIQUE_AUCUNE && !ancienneVisible) continue;
        const uint32_t graine = GRAINE_SORTIE[s] * 8u + (uint32_t)k;
        float I = module(c.intensite.valeur(t), c.mods, MOD_INTENSITE, 1 / 255.0f, t, tp, graine);
        if (I <= 0) continue;
        if (I > 1) I = 1;
        cx.graine = (uint8_t)graine;
        cx.A = c.A.valeur(t);
        cx.B = c.B.valeur(t);
        FnSource sNouv = c.brique != BRIQUE_AUCUNE ? source(c.brique) : nullptr;
        FnModif mNouv = c.brique != BRIQUE_AUCUNE ? modif(c.brique) : nullptr;
        FnSource sAnc = ancienneVisible ? source(c.ancienne) : nullptr;
        FnModif mAnc = ancienneVisible ? modif(c.ancienne) : nullptr;
        auto reglagesNouveaux = [&]() {
            for (int i = 0; i < MAX_PARAMS; i++) cx.p[i] = module(c.reglages[i].valeur(t), c.mods, (uint8_t)i, 1, t, tp, graine);
            cx.pos = pos[s][c.lecture]; cx.longueur = longueur[s][c.lecture];
            cx.departs = c.departs;
        };
        auto reglagesAnciens = [&]() {
            for (int i = 0; i < MAX_PARAMS; i++) cx.p[i] = c.anciensReglages[i];
            cx.pos = pos[s][c.ancienneLecture]; cx.longueur = longueur[s][c.ancienneLecture];
            cx.departs = c.anciensDeparts;
        };
        if (sNouv && sAnc) {
            // deux sources : mélangées LED par LED, puis posées comme un seul calque
            reglagesNouveaux();
            sNouv(cx, tampon1);
            reglagesAnciens();
            sAnc(cx, tampon2);
            for (int i = 0; i < n; i++) {
                tampon1[i].r = tampon2[i].r + (tampon1[i].r - tampon2[i].r) * f;
                tampon1[i].g = tampon2[i].g + (tampon1[i].g - tampon2[i].g) * f;
                tampon1[i].b = tampon2[i].b + (tampon1[i].b - tampon2[i].b) * f;
            }
            compose(comp, tampon1, n, I, c.melange);
            continue;
        }
        // sinon : l'ancienne s'efface (poids 1 - f), la nouvelle apparaît (poids f)
        if (ancienneVisible) {
            reglagesAnciens();
            float w = I * (1 - f);
            if (sAnc) { sAnc(cx, tampon1); compose(comp, tampon1, n, w, c.melange); }
            else if (mAnc) mAnc(cx, w, comp);
        }
        if (c.brique != BRIQUE_AUCUNE) {
            reglagesNouveaux();
            float w = I * f;   // f vaut 1 une fois le fondu fini (ou sans fondu)
            if (sNouv) { sNouv(cx, tampon1); compose(comp, tampon1, n, w, c.melange); }
            else if (mNouv) mNouv(cx, w, comp);
        }
    }
    float niv = module(so.niveau.valeur(t), so.mods, MOD_INTENSITE, 1 / 255.0f, t, tp, GRAINE_SORTIE[s] * 8u + 7u);
    if (niv < 0) niv = 0;
    for (int i = 0; i < n; i++) {
        comp[i].r = borne(comp[i].r * niv);
        comp[i].g = borne(comp[i].g * niv);
        comp[i].b = borne(comp[i].b * niv);
    }
}

void Moteur::rend(uint32_t t, const Tempo& tempo) {
    for (int s = 0; s < NB_SORTIES; s++) rendSortie(s, t, tempo);
}

}  // namespace leds2
