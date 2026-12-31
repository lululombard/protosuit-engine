// Teensy simulator - shared state between the hardware stand-ins and the simulator main loop (2026-11-30).
#pragma once
#include <cstdint>
#include <deque>
#include <string>

namespace SimHW {
    extern std::deque<char> usbIn;      // bytes waiting on the USB serial (Serial)
    extern std::deque<char> espIn;      // bytes waiting on the ESP32 link (Serial4)
    extern int proximity;               // boop sensor proximity 0..255
    extern uint16_t ambient[4];         // boop sensor colour r, g, b, clear
    extern uint8_t leds[8 * 346 * 3];   // what the OctoWS2811 stand-in was given at the last show()
    extern uint32_t showCount;
    extern bool restartRequested;
    void ConsoleWrite(const char* prefix, const char* s, size_t n);
}
