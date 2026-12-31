#pragma once

#include <Arduino.h>

struct DisplayData {
    // Row 1 — Pi system
    bool piAlive;
    unsigned long piUptime;     // seconds
    float piTemp;               // °C
    int piFanPercent;           // 0-100
    int controllerCount;
    int piCpuFreqMhz;          // CPU frequency in MHz (e.g. 2400)

    // Row 2 — Activity
    float fps;
    const char* activityName;   // priority-resolved: preset > video > exec > audio > shader

    // Row 3 — Teensy
    const char* faceName;       // label string (e.g. "DEFAULT")
    const char* colorName;      // label string (e.g. "BASE")
    uint8_t brightness;

    // Row 4 — ESP sensors
    float temperature;          // DHT22
    float humidity;             // DHT22
    int fanPercent;             // ESP fan 0-100
    bool fanAutoMode;
};

void displayInit();
void displayUpdate(const DisplayData& data);
void displayShowNotification(const char* title, const char* message);

// Rave screen (2026-12-19). texte: the régie's line "mode|bpm|cadence|joue|selection|jeu|A|S|sortie|alerte"
// (protogen/visor/esp/set/rave); temps/parMesure: where the bar is, from the spectacle clock (horloge false: none).
// Redraws only when what it shows changes; returns true when it sent the screen.
bool displayRave(const char* texte, bool horloge, float temps, int parMesure);
