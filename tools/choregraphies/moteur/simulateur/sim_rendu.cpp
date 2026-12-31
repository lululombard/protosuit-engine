// Rendu du visage hors ligne (2026-12-03) : le vrai firmware de la tête (ProtoTracer, projet WS35), compilé pour
// Linux, rejoue les commandes d'une chorégraphie sur une horloge virtuelle et enregistre les deux panneaux.
//
//   sim-rendu <commandes.txt> <sortie.bin> <fps> <durée_ms> [décalage_ms]
//
// décalage_ms : pour rendre une tranche d'un morceau, l'horloge du firmware démarre décalée d'autant (les
// animations qui suivent millis() sont alors en phase avec un rendu d'un seul tenant).
//
// commandes.txt : une ligne par commande, "<ms> <commande>", la commande telle que l'ESP32 la passe à la Teensy
// ("SET FACE 8", "RGB F ff8a00", ...). Les lignes à ms < 0 sont jouées pendant le démarrage.
// sortie.bin : pour chaque image (fps images par seconde, de 0 à durée_ms), 571 pixels RGB du panneau droit
// (caméra 0) puis 571 du panneau gauche (caméra 1), dans l'ordre de WS35Pixels.h, tels que les LEDs les reçoivent.
//
// L'horloge virtuelle avance avec les delay() du firmware (son limiteur d'images) et d'au moins 1/65 s par
// boucle, la cadence mesurée sur la vraie Teensy : les animations ont la même vitesse que sur la tête.
#include "Arduino.h"
#include "Wire.h"
#include "EEPROM.h"
#include <map>
#include <vector>
#include <fstream>
#include <sstream>

namespace SimHW {
    std::deque<char> usbIn, espIn;
    int proximity = 0;
    uint16_t ambient[4] = {40, 45, 70, 160};
    uint8_t leds[8 * 346 * 3];
    uint32_t showCount = 0;
    bool restartRequested = false;
    void ConsoleWrite(const char* p, const char* s, size_t n) {   // ce que la Teensy écrit : sur stderr si SIM_JOURNAL
        static bool on = getenv("SIM_JOURNAL") != nullptr;
        if (on) { fputs(p, stderr); fwrite(s, 1, n, stderr); }
    }
}

SimSerial Serial(&SimHW::usbIn, "U>");
SimSerial Serial1(&SimHW::espIn, "1>");
SimSerial Serial2(&SimHW::espIn, "2>");
SimSerial Serial3(&SimHW::espIn, "3>");
SimSerial Serial4(&SimHW::espIn, "E>");
SimCrashReport CrashReport;
SimAircr SCB_AIRCR;
TwoWire Wire, Wire1, Wire2;
SimEEPROM EEPROM;

static uint64_t vus = 0;   // horloge virtuelle, en microsecondes
uint32_t micros() { return (uint32_t)vus; }
uint32_t millis() { return (uint32_t)(vus / 1000); }
void delay(uint32_t ms) { vus += (uint64_t)ms * 1000; }
void delayMicroseconds(uint32_t us) { vus += us; }
void yield() { vus += 10; }
long random(long mx) { return mx > 0 ? ::random() % mx : 0; }
long random(long mn, long mx) { return mx > mn ? (long)((unsigned long)mn + (unsigned long)::random() % ((unsigned long)mx - (unsigned long)mn)) : mn; }
void randomSeed(unsigned long s) { srandom((unsigned)s); }
long map(long x, long a, long b, long c, long d) { return b == a ? c : (x - a) * (d - c) / (b - a) + c; }
void pinMode(uint8_t, uint8_t) {}
void digitalWrite(uint8_t, uint8_t) {}
int digitalRead(uint8_t) { return HIGH; }
int analogRead(uint8_t) { return 2048; }
void analogReadResolution(unsigned int) {}

void setup();
void loop();

static void esp(const std::string& c) {
    for (char ch : c) SimHW::espIn.push_back(ch);
    SimHW::espIn.push_back('\n');
}

// panneaux -> LEDs (WS35Controller::Display) : caméra 0 = broches 5 et 7, caméra 1 = broches 4 (225..570) et 6 (0..224)
static void capture(std::vector<uint8_t>& out) {
    const uint8_t* L = SimHW::leds;
    for (int i = 0; i < 571; i++) {
        int led = i < 346 ? 346 * 5 + i : 346 * 7 + (i - 346);
        out.insert(out.end(), L + led * 3, L + led * 3 + 3);
    }
    for (int i = 0; i < 571; i++) {
        int led = i >= 225 ? 346 * 4 + (i - 225) : 346 * 6 + i;
        out.insert(out.end(), L + led * 3, L + led * 3 + 3);
    }
}

int main(int argc, char** argv) {
    if (argc < 5) { fprintf(stderr, "usage : %s commandes.txt sortie.bin fps duree_ms\n", argv[0]); return 2; }
    std::vector<std::pair<long, std::string>> cmds;
    {
        std::ifstream f(argv[1]);
        std::string line;
        while (std::getline(f, line)) {
            std::istringstream s(line);
            long t;
            if (!(s >> t)) continue;
            std::string rest;
            std::getline(s, rest);
            size_t a = rest.find_first_not_of(' ');
            if (a != std::string::npos) cmds.push_back({t, rest.substr(a)});
        }
    }
    const double fps = atof(argv[3]);
    const long dur = atol(argv[4]);
    FILE* out = fopen(argv[2], "wb");
    if (!out) { perror(argv[2]); return 1; }

    const long decalage = argc > 5 ? atol(argv[5]) : 0;
    vus = (uint64_t)decalage * 1000;
    srandom(1 + (unsigned)decalage);
    setup();
    // réglages d'une tête neuve (EEPROM vierge), puis démarrage en douceur pendant 3 s
    // (l'EEPROM simulée est vierge : sans SIZE, la taille du visage vaut 255 et le visage sort des panneaux)
    // valeurs de la vraie tête (menu/status, 2026-12-03), luminosité au maximum : l'aperçu règle la sienne
    for (const char* c : {"SET FACE 0", "SET BRIGHT 254", "SET ABRIGHT 0", "SET MIC 0", "SET MICLVL 0", "SET BOOP 0",
                          "SET SPEC 1", "SET SIZE 8", "SET COLOR 0", "SET HUEF 180", "SET HUEB 135", "SET EFFECT 0"}) esp(c);
    size_t ci = 0;
    const uint64_t t0 = vus + 3000000;
    const uint64_t step = 1000000 / 65;
    long frame = 0;
    std::vector<uint8_t> buf;
    while (true) {
        long now = (long)((int64_t)(vus - t0) / 1000);
        while (ci < cmds.size() && cmds[ci].first <= now) esp(cmds[ci++].second);
        uint64_t a = vus;
        loop();
        if (vus - a < step) vus = a + step;
        // images à enregistrer : toutes celles dont l'instant est passé (la tête montre la dernière image calculée)
        while (vus >= t0 && (double)(vus - t0) >= frame * 1e6 / fps) {
            if (frame * 1000.0 / fps > dur) { fclose(out); return 0; }
            buf.clear();
            capture(buf);
            fwrite(buf.data(), 1, buf.size(), out);
            frame++;
        }
        if (SimHW::restartRequested) { fprintf(stderr, "redémarrage demandé\n"); fclose(out); return 3; }
    }
}
