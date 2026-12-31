#pragma once
#include "Arduino.h"
// Teensy simulator - I2C bus stand-in (no device answers except through their own stand-ins)
class TwoWire {
public:
    void begin() {}
    void end() {}
    void setSDA(uint8_t) {}
    void setSCL(uint8_t) {}
    void setClock(uint32_t) {}
    void beginTransmission(uint8_t) {}
    uint8_t endTransmission(bool = true) { return 0; }
    size_t write(uint8_t) { return 1; }
    uint8_t requestFrom(uint8_t, uint8_t) { return 0; }
    int available() { return 0; }
    int read() { return 0; }
};
extern TwoWire Wire;
extern TwoWire Wire1;
extern TwoWire Wire2;
