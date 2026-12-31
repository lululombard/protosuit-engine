// Mode spectacle (2026-12-03), voir spectacle.h et tools/choregraphies/SPECTACLE-PROTOCOLE.md.
#include "spectacle.h"
#include "mqtt_bridge.h"
#include <leds2.h>

using namespace leds2;   // le moteur LED v2 (2026-12-05) : tools/choregraphies/MOTEUR-LED-V2.md

static const unsigned long LIEN_PERDU_MS = 1000;   // sans heure du Pi pendant 1 s : on rend la main
static const double SAUT_MS = 150.0;               // écart au-delà duquel l'horloge saute au lieu de glisser
static const double CORRECTION_MAX = 0.02;         // l'horloge glisse d'au plus 2 % pour se recaler
static const int FILE_MAX = 256;

enum Etat : uint8_t { ARRET = 0, ATTENTE, JOUE, RENDU };
static float erreurArche[123 * 3];  // LEDS_SORTIE[0]   // arche : tramage temporel d'origine
// Arche : seuil de noir (2026-12-19). Tout en bas, le tramage temporel fait alterner une LED nue entre 0 et 1..3
// (en sortie, après la luminosité) : on la voit scintiller (fin des traînées, fondus vers le noir). Sous le seuil, le
// canal s'éteint net ; il ne se rallume qu'un peu plus haut (marge) pour ne pas battre autour du seuil.
static const float NOIR_ARRET = 2.5f, NOIR_REPRISE = 4.0f;   // en niveaux de sortie (0..255, luminosité comprise)
static bool allumeArche[123 * 3];
static const char* const NOM_ETAT[] = {"arret", "attente", "joue", "rendu"};

// ---------------------------------------------------------------- partagé (verrou)
static portMUX_TYPE verrou = portMUX_INITIALIZER_UNLOCKED;
static Etat etat = ARRET;
static uint32_t session = 0;
static uint32_t attendu = 0;         // prochain numéro de paquet attendu
static uint32_t paquetsIgnores = 0, marquesPerdues = 0;
static Marque fileM[FILE_MAX];       // anneau trié par instant
static int fileDebut = 0, fileN = 0;
static bool aReinitialiser = false;
static double posBase = 0;           // horloge : pos = posBase + (millis - millisBase) * vitesse
static unsigned long millisBase = 0;
static double vitesse = 1.0;
static unsigned long derniereHeure = 0;
static float dernierEcart = 0;
static Tempo tempoCourant;
static bool statutDemande = false;

// ---------------------------------------------------------------- tâche des LEDs seulement
static Moteur moteur;
static volatile uint32_t mesureUs = 0, mesureIps = 0;
static uint32_t imagesCompte = 0;
static unsigned long imagesDepuis = 0;

static inline Marque& fileA(int i) { return fileM[(fileDebut + i) % FILE_MAX]; }

static void videFile() { fileDebut = 0; fileN = 0; }

static bool insere(const Marque& m) {   // sous verrou
    if (fileN >= FILE_MAX) return false;
    int p = fileN;
    while (p > 0 && fileA(p - 1).t > m.t) { fileA(p) = fileA(p - 1); p--; }
    fileA(p) = m;
    fileN++;
    return true;
}

static double posA(unsigned long maintenant) {   // sous verrou
    return posBase + (double)(long)(maintenant - millisBase) * vitesse;
}

// ---------------------------------------------------------------- base64 (sans dépendance)
static int b64val(char c) {
    if (c >= 'A' && c <= 'Z') return c - 'A';
    if (c >= 'a' && c <= 'z') return c - 'a' + 26;
    if (c >= '0' && c <= '9') return c - '0' + 52;
    if (c == '+') return 62;
    if (c == '/') return 63;
    return -1;
}

static int b64decode(const char* s, int n, uint8_t* out, int max) {
    int k = 0, bits = 0;
    uint32_t acc = 0;
    for (int i = 0; i < n; i++) {
        if (s[i] == '=') break;
        int v = b64val(s[i]);
        if (v < 0) return -1;
        acc = (acc << 6) | (uint32_t)v;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            if (k >= max) return -1;
            out[k++] = (uint8_t)((acc >> bits) & 0xFF);
        }
    }
    return k;
}

// ---------------------------------------------------------------- messages du Pi (boucle principale)
static uint32_t lisSession(const String& s) { return (uint32_t)strtoul(s.c_str(), nullptr, 16); }

void spectacleInit() {
    memset(erreurArche, 0, sizeof(erreurArche));
    memset(allumeArche, 0, sizeof(allumeArche));
    moteur.reinitialise();
}

void spectacleMessage(const String& sujet, const String& contenu) {
    unsigned long maintenant = millis();
    if (sujet == "heure") {
        // <session>,<pos ms>,<temps µs>,<origine ms>,<temps par mesure>
        int c1 = contenu.indexOf(','), c2 = contenu.indexOf(',', c1 + 1);
        if (c1 <= 0 || c2 <= c1) return;
        int c3 = contenu.indexOf(',', c2 + 1), c4 = c3 > 0 ? contenu.indexOf(',', c3 + 1) : -1;
        uint32_t ses = lisSession(contenu.substring(0, c1));
        double pos = contenu.substring(c1 + 1, c2).toDouble();
        portENTER_CRITICAL(&verrou);
        if (ses == session && etat != ARRET) {
            if (c3 > 0) {
                float tus = contenu.substring(c2 + 1, c3).toFloat();
                if (tus > 1000.0f) tempoCourant.temps_ms = tus / 1000.0f;
                if (c4 > 0) {
                    tempoCourant.origine_ms = contenu.substring(c3 + 1, c4).toFloat();
                    int pm = contenu.substring(c4 + 1).toInt();
                    if (pm > 0 && pm < 32) tempoCourant.par_mesure = (uint8_t)pm;
                }
            }
            bool reprise = etat != JOUE;
            double estime = posA(maintenant);
            double ecart = pos - estime;
            dernierEcart = (float)ecart;
            if (reprise || ecart > SAUT_MS || ecart < -SAUT_MS) {
                posBase = pos; millisBase = maintenant; vitesse = 1.0;
            } else {
                // un message en retard ne fait que reculer l'heure reçue : on suit vite quand le Pi est en avance,
                // lentement quand il paraît en retard
                double corr = ecart > 0 ? ecart / 300.0 : ecart / 1500.0;
                if (corr > CORRECTION_MAX) corr = CORRECTION_MAX;
                if (corr < -CORRECTION_MAX) corr = -CORRECTION_MAX;
                posBase = estime; millisBase = maintenant; vitesse = 1.0 + corr;
            }
            derniereHeure = maintenant;
            if (reprise) { etat = JOUE; statutDemande = true; }
        }
        portEXIT_CRITICAL(&verrou);
        return;
    }
    if (sujet == "marques") {
        // <session>,<n° de paquet>,<base64>
        int c1 = contenu.indexOf(','), c2 = contenu.indexOf(',', c1 + 1);
        if (c1 <= 0 || c2 <= c1) return;
        uint32_t ses = lisSession(contenu.substring(0, c1));
        uint32_t num = (uint32_t)strtoul(contenu.substring(c1 + 1, c2).c_str(), nullptr, 10);
        static uint8_t octets[400];
        int n = b64decode(contenu.c_str() + c2 + 1, contenu.length() - c2 - 1, octets, sizeof(octets));
        static Marque lot[24];   // hors de la pile (une marque v2 fait ~110 octets)
        int nl = 0, k = 0;
        bool ok = n > 0;
        while (ok && k < n && nl < 24) {
            int lu = decodeMarque(octets + k, n - k, lot[nl]);
            if (lu <= 0) { ok = false; break; }
            k += lu;
            nl++;
        }
        portENTER_CRITICAL(&verrou);
        if (ses == session && etat != ARRET && num == attendu && ok && k == n) {
            for (int i = 0; i < nl; i++) if (!insere(lot[i])) marquesPerdues++;
            attendu++;
        } else if (ses == session) {
            paquetsIgnores++;
            statutDemande = true;   // le Pi verra « recu » et renverra
        }
        portEXIT_CRITICAL(&verrou);
        return;
    }
    if (sujet == "debut") {
        portENTER_CRITICAL(&verrou);
        session = lisSession(contenu);
        etat = ATTENTE;
        attendu = 0; paquetsIgnores = 0; marquesPerdues = 0;
        videFile();
        aReinitialiser = true;
        posBase = 0; millisBase = maintenant; vitesse = 1.0;
        tempoCourant = Tempo();
        statutDemande = true;
        portEXIT_CRITICAL(&verrou);
        return;
    }
    if (sujet == "saut") {
        // <session>,<pos ms>[,<prochain n° de paquet>] : les paquets d'avant le saut sont abandonnés
        int c1 = contenu.indexOf(',');
        if (c1 <= 0) return;
        int c2 = contenu.indexOf(',', c1 + 1);
        uint32_t ses = lisSession(contenu.substring(0, c1));
        double pos = contenu.substring(c1 + 1, c2 > 0 ? c2 : contenu.length()).toDouble();
        portENTER_CRITICAL(&verrou);
        if (ses == session && etat != ARRET) {
            if (c2 > 0) attendu = (uint32_t)strtoul(contenu.c_str() + c2 + 1, nullptr, 10);
            videFile();
            aReinitialiser = true;
            posBase = pos; millisBase = maintenant; vitesse = 1.0;
            statutDemande = true;
        }
        portEXIT_CRITICAL(&verrou);
        return;
    }
    if (sujet == "stop") {
        portENTER_CRITICAL(&verrou);
        if (contenu.length() == 0 || lisSession(contenu) == session) {
            etat = ARRET;
            videFile();
        }
        statutDemande = true;
        portEXIT_CRITICAL(&verrou);
        return;
    }
    if (sujet == "etat") {
        statutDemande = true;
    }
}

void spectacleTache() {
    static unsigned long dernier = 0;
    static Etat etatPublie = ARRET;
    unsigned long maintenant = millis();
    portENTER_CRITICAL(&verrou);
    Etat e = etat;
    bool demande = statutDemande;
    statutDemande = false;
    uint32_t ses = session, recu = attendu, ign = paquetsIgnores, perdues = marquesPerdues;
    int libre = FILE_MAX - fileN;
    double pos = (e == JOUE) ? posA(maintenant) : posBase;
    float ecart = dernierEcart;
    portEXIT_CRITICAL(&verrou);
    bool periodique = (e == ATTENTE || e == JOUE) && maintenant - dernier >= 250;
    if (!demande && !periodique && e == etatPublie) return;
    dernier = maintenant;
    etatPublie = e;
    char buf[300];
    snprintf(buf, sizeof(buf),
             "{\"etat\":\"%s\",\"session\":\"%08lx\",\"pos\":%ld,\"ecart\":%d,\"recu\":%ld,\"libre\":%d,"
             "\"ignores\":%lu,\"perdues\":%lu,\"ips\":%lu,\"us\":%lu,\"tas\":%lu,\"catalogue\":%d,\"format\":2}",
             NOM_ETAT[e], (unsigned long)ses, (long)pos, (int)ecart, (long)recu - 1, libre, (unsigned long)ign,
             (unsigned long)perdues, (unsigned long)mesureIps, (unsigned long)mesureUs,
             (unsigned long)ESP.getFreeHeap(), CATALOGUE_VERSION);
    mqttBridgePublish("protogen/visor/esp/status/spectacle", buf);
}

// ---------------------------------------------------------------- tâche des LEDs
bool spectacleMesure(unsigned long maintenant, float* temps, int* parMesure) {
    portENTER_CRITICAL(&verrou);
    bool ok = etat == JOUE;
    double p = posA(maintenant);
    Tempo tp = tempoCourant;
    portEXIT_CRITICAL(&verrou);
    if (!ok || tp.temps_ms <= 1.0f || tp.par_mesure == 0) return false;
    double t = fmod((p - tp.origine_ms) / tp.temps_ms, (double)tp.par_mesure);
    if (t < 0) t += tp.par_mesure;
    *temps = (float)t;
    *parMesure = tp.par_mesure;
    return true;
}

bool spectacleActif(unsigned long maintenant) {
    bool actif;
    portENTER_CRITICAL(&verrou);
    // signé : l'heure peut arriver (autre cœur) après que la tâche des LEDs a lu « maintenant »
    if (etat == JOUE && (long)(maintenant - derniereHeure) > (long)LIEN_PERDU_MS) {
        etat = RENDU;                 // lien perdu : on rend la main (le fondu de sortie est fait par led_strips)
        statutDemande = true;
    }
    actif = etat == JOUE;
    portEXIT_CRITICAL(&verrou);
    return actif;
}

// sorties du moteur (arche, oreille G, oreille D, fin G, fin D) -> bandes du firmware (arche, oreille D, fin D,
// fin G, oreille G)
static const int BANDE_DE_SORTIE[NB_SORTIES] = {0, 4, 1, 3, 2};

void spectacleRend(unsigned long maintenant, CRGB* const bandes[5], const int nb[5], float gain) {
    const float gain255 = gain * 255.0f;
    uint32_t debutUs = micros();
    static Marque lot[32];   // tâche des LEDs seulement ; hors de sa pile
    bool reinit;
    uint32_t pos;
    Tempo tp;
    int nl;
    portENTER_CRITICAL(&verrou);
    reinit = aReinitialiser;
    aReinitialiser = false;
    double p = posA(maintenant);
    pos = p < 0 ? 0 : (uint32_t)p;
    tp = tempoCourant;
    portEXIT_CRITICAL(&verrou);
    if (reinit) moteur.reinitialise();
    do {   // les marques échues, dans l'ordre (par lots, hors du verrou)
        nl = 0;
        portENTER_CRITICAL(&verrou);
        while (nl < 32 && fileN > 0 && fileA(0).t <= pos) {
            lot[nl++] = fileA(0);
            fileDebut = (fileDebut + 1) % FILE_MAX;
            fileN--;
        }
        portEXIT_CRITICAL(&verrou);
        for (int i = 0; i < nl; i++) moteur.applique(lot[i]);
    } while (nl == 32);
    moteur.rend(pos, tp);
    for (int s = 0; s < NB_SORTIES; s++) {
        int b = BANDE_DE_SORTIE[s];
        int n = LEDS_SORTIE[s] < nb[b] ? LEDS_SORTIE[s] : nb[b];
        const Rgb* src = moteur.image + DEBUT_SORTIE[s];
        CRGB* dst = bandes[b];
        // Basse luminosité (2026-12-05).
        // Arche (exposée) : le fonctionnement d'origine, tramage temporel par canal en pleine échelle ; FastLED y
        // applique ensuite la luminosité et son propre tramage (montreBandes, led_strips.cpp).
        if (s == 0) {
            for (int i = 0; i < n; i++) {
                float v[3] = {src[i].r, src[i].g, src[i].b};
                uint8_t q[3];
                for (int c = 0; c < 3; c++) {
                    float sortie = v[c] * gain255;            // le niveau que la LED recevra
                    bool& allume = allumeArche[3 * i + c];
                    if (sortie < (allume ? NOIR_ARRET : NOIR_REPRISE)) {
                        allume = false;
                        erreurArche[3 * i + c] = 0.0f;
                        q[c] = 0;
                        continue;
                    }
                    allume = true;
                    float x = v[c] * 255.0f + erreurArche[3 * i + c];
                    int k = (int)(x + 0.5f);
                    if (k < 0) k = 0;
                    if (k > 255) k = 255;
                    float e = x - k;
                    erreurArche[3 * i + c] = e > 0.5f ? 0.5f : (e < -0.5f ? -0.5f : e);
                    q[c] = (uint8_t)k;
                }
                dst[i] = CRGB(q[0], q[1], q[2]);
            }
            continue;
        }
        // Zones diffusées (oreilles, fins) : luminosité comprise, un seul arrondi en 8 bits (FastLED à 255, sans
        // tramage), tramage spatial fixe : chaque LED a son seuil (nombre d'or, symétrique depuis le milieu de la
        // bande) et chaque canal est tramé. Un fondu descend par petites marches, LED après LED, sans clignotement,
        // et la teinte reste juste en moyenne derrière le diffuseur.
        for (int i = 0; i < n; i++) {
            float x[3] = {src[i].r * gain255, src[i].g * gain255, src[i].b * gain255};
            float m = x[0] > x[1] ? x[0] : x[1];
            if (x[2] > m) m = x[2];
            if (m <= 0.0f) { dst[i] = CRGB(0, 0, 0); continue; }
            int d = i < n - 1 - i ? i : n - 1 - i;
            float seuil = d * 0.6180340f;
            seuil -= (int)seuil;
            uint8_t q[3];
            for (int c = 0; c < 3; c++) {
                int v = (int)x[c];
                if (x[c] - v > seuil) v++;
                q[c] = (uint8_t)(v > 255 ? 255 : v);
            }
            dst[i] = CRGB(q[0], q[1], q[2]);
        }
    }
    uint32_t us = micros() - debutUs;
    mesureUs = (mesureUs * 7 + us) / 8;
    imagesCompte++;
    if (maintenant - imagesDepuis >= 1000) {
        mesureIps = imagesCompte * 1000 / (maintenant - imagesDepuis);
        imagesCompte = 0;
        imagesDepuis = maintenant;
    }
}
