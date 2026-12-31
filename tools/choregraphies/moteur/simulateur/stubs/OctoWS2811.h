#pragma once
#include "Arduino.h"
// Teensy simulator - OctoWS2811 stand-in: keeps the pixels given at show() in SimHW::leds
#define WS2811_RGB 0
#define WS2811_RBG 1
#define WS2811_GRB 2
#define WS2811_GBR 3
#define WS2811_BRG 4
#define WS2811_BGR 5
#define WS2811_800kHz 0x00
#define WS2811_400kHz 0x10
#define WS2813_800kHz 0x20
class OctoWS2811 {
    uint32_t perStrip;
    uint8_t px[8 * 346 * 3] = {0};
public:
    OctoWS2811(uint32_t numPerStrip, void* frameBuf, void* drawBuf, uint8_t config = 0, uint8_t numPins = 8, const uint8_t* pinList = nullptr)
        : perStrip(numPerStrip) { (void)frameBuf; (void)drawBuf; (void)config; (void)numPins; (void)pinList; }
    void begin() {}
    void begin(uint32_t, void*, void*, uint8_t = 0) {}
    void setPixel(uint32_t num, int color) { setPixel(num, (color >> 16) & 255, (color >> 8) & 255, color & 255); }
    void setPixel(uint32_t num, uint8_t r, uint8_t g, uint8_t b) {
        if (num >= sizeof(px) / 3) return;
        px[num * 3] = r; px[num * 3 + 1] = g; px[num * 3 + 2] = b;
    }
    int getPixel(uint32_t num) { return num < sizeof(px) / 3 ? (px[num * 3] << 16) | (px[num * 3 + 1] << 8) | px[num * 3 + 2] : 0; }
    void show() { memcpy(SimHW::leds, px, sizeof(px)); SimHW::showCount++; }
    int busy() { return 0; }
    int numPixels() { return (int)(perStrip * 8); }
};
