#pragma once
#include "Arduino.h"
// Teensy simulator - interval timer stand-in: callbacks are not run (the microphone stays silent)
class IntervalTimer {
public:
    template <class F> bool begin(F, double) { return true; }
    void end() {}
    void priority(uint8_t) {}
    void update(double) {}
};
