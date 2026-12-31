#pragma once
#include "Arduino.h"
// Teensy simulator - EEPROM stand-in (in memory, starts erased like a fresh Teensy: 0xFF)
class SimEEPROM {
    uint8_t mem[4284];
public:
    SimEEPROM() { memset(mem, 0xFF, sizeof mem); }
    uint8_t read(int a) { return (a >= 0 && a < (int)sizeof mem) ? mem[a] : 0xFF; }
    void write(int a, uint8_t v) { if (a >= 0 && a < (int)sizeof mem) mem[a] = v; }
    void update(int a, uint8_t v) { write(a, v); }
    uint8_t& operator[](int a) { return mem[a]; }
    int length() { return (int)sizeof mem; }
};
extern SimEEPROM EEPROM;
