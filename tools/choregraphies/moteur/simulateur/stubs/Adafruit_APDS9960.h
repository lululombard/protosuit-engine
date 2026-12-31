#pragma once
#include "Arduino.h"
// Teensy simulator - boop / ambient light sensor stand-in, driven by the simulator console ("S:BOOP", "S:LIGHT")
enum { APDS9960_AGAIN_1X, APDS9960_AGAIN_4X, APDS9960_AGAIN_16X, APDS9960_AGAIN_64X };
enum { APDS9960_PGAIN_1X, APDS9960_PGAIN_2X, APDS9960_PGAIN_4X, APDS9960_PGAIN_8X };
enum { APDS9960_LEDDRIVE_100MA, APDS9960_LEDDRIVE_50MA, APDS9960_LEDDRIVE_25MA, APDS9960_LEDDRIVE_12MA };
enum { APDS9960_LEDBOOST_100PCNT, APDS9960_LEDBOOST_150PCNT, APDS9960_LEDBOOST_200PCNT, APDS9960_LEDBOOST_300PCNT };
class TwoWire;
class Adafruit_APDS9960 {
public:
    bool begin(uint16_t = 10, int = 0, uint8_t = 0x39, TwoWire* = nullptr) { return true; }
    void enableProximity(bool = true) {}
    void enableColor(bool = true) {}
    void enableGesture(bool = true) {}
    uint8_t readProximity() { return (uint8_t)SimHW::proximity; }
    bool colorDataReady() { return true; }
    void getColorData(uint16_t* r, uint16_t* g, uint16_t* b, uint16_t* c) {
        *r = SimHW::ambient[0]; *g = SimHW::ambient[1]; *b = SimHW::ambient[2]; *c = SimHW::ambient[3];
    }
    void setADCGain(int) {}
    void setADCIntegrationTime(uint16_t) {}
    void setLED(int, int) {}
    void setProxGain(int) {}
    void setProxPulse(int, int) {}
};
