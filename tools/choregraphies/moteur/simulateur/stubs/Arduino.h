// Teensy simulator - minimal Arduino / Teensy core API for the ProtoTracer firmware on Linux (2026-11-30).
#pragma once
#include <cstdint>
#include <cstring>
#include <cstdlib>
#include <cstdio>
#include <cmath>
#include <string>
#include <algorithm>
#include "sim_hw.h"

typedef uint8_t byte;
typedef bool boolean;

#define PROGMEM
#define DMAMEM
#define FASTRUN
#define FLASHMEM
#define F(x) (x)
#define pgm_read_byte(a)  (*(const uint8_t*)(a))
#define pgm_read_word(a)  (*(const uint16_t*)(a))
#define pgm_read_dword(a) (*(const uint32_t*)(a))
#define pgm_read_float(a) (*(const float*)(a))
#define pgm_read_ptr(a)   (*(void* const*)(a))

#define HIGH 1
#define LOW 0
#define INPUT 0
#define OUTPUT 1
#define INPUT_PULLUP 2
#define INPUT_PULLDOWN 3
#define LED_BUILTIN 13
#ifndef PI
#define PI 3.14159265358979f
#endif
#define DEG_TO_RAD 0.017453292519943295f
#define RAD_TO_DEG 57.29577951308232f
#define DEC 10
#define HEX 16
#define BIN 2

uint32_t millis();
uint32_t micros();
void delay(uint32_t ms);
void delayMicroseconds(uint32_t us);
void yield();
long random(long max);
long random(long min, long max);
void randomSeed(unsigned long seed);
long map(long x, long in_min, long in_max, long out_min, long out_max);
void pinMode(uint8_t pin, uint8_t mode);
void digitalWrite(uint8_t pin, uint8_t val);
int digitalRead(uint8_t pin);
int analogRead(uint8_t pin);
void analogReadResolution(unsigned int bits);
inline void analogReadRes(unsigned int) {}
inline void analogReadAveraging(unsigned int) {}
inline void analogWrite(uint8_t, int) {}
inline void analogWriteResolution(unsigned int) {}
inline void analogWriteFrequency(uint8_t, float) {}
inline void noInterrupts() {}
inline void interrupts() {}
#define RISING 3
#define FALLING 2
#define CHANGE 4
inline int digitalPinToInterrupt(int p) { return p; }
inline void attachInterrupt(int, void (*)(), int) {}
inline void detachInterrupt(int) {}

template <class A, class B, class C> inline A constrain(A x, B lo, C hi) { return x < (A)lo ? (A)lo : (x > (A)hi ? (A)hi : x); }
using std::min;
using std::max;
using std::abs;

#include "WString.h"

struct SimCrashReport { explicit operator bool() const { return false; } };

// ---- serial ports: Serial = USB (console "U:"), Serial4 = ESP32 link (console "E:")
class SimSerial {
public:
    SimSerial(std::deque<char>* in, const char* prefix) : in(in), prefix(prefix) {}
    void begin(unsigned long) {}
    void end() {}
    int available() { return (int)in->size(); }
    int read() { if (in->empty()) return -1; char c = in->front(); in->pop_front(); return (unsigned char)c; }
    int peek() { return in->empty() ? -1 : (unsigned char)in->front(); }
    void flush() {}
    explicit operator bool() const { return true; }
    size_t write(uint8_t c) { char ch = (char)c; SimHW::ConsoleWrite(prefix, &ch, 1); return 1; }
    size_t write(const uint8_t* b, size_t n) { SimHW::ConsoleWrite(prefix, (const char*)b, n); return n; }
    size_t print(const char* s) { SimHW::ConsoleWrite(prefix, s, strlen(s)); return strlen(s); }
    size_t print(const String& s) { return print(s.c_str()); }
    size_t print(char c) { return write((uint8_t)c); }
    size_t print(int v, int base = DEC) { return printNum((long)v, base); }
    size_t print(unsigned int v, int base = DEC) { return printNum((unsigned long)v, base); }
    size_t print(long v, int base = DEC) { return printNum(v, base); }
    size_t print(unsigned long v, int base = DEC) { return printNum(v, base); }
    size_t print(long long v, int base = DEC) { return printNum((long)v, base); }
    size_t print(unsigned long long v, int base = DEC) { return printNum((unsigned long)v, base); }
    size_t print(double v, int digits = 2) { char b[64]; snprintf(b, sizeof b, "%.*f", digits, v); return print(b); }
    template <class T> size_t println(T v) { size_t n = print(v); return n + print("\n"); }
    template <class T> size_t println(T v, int a) { size_t n = print(v, a); return n + print("\n"); }
    size_t println() { return print("\n"); }
    template <class... Args> int printf(const char* fmt, Args... args) { char b[512]; int n = snprintf(b, sizeof b, fmt, args...); print(b); return n; }
    size_t print(const SimCrashReport&) { return 0; }
private:
    size_t printNum(long v, int base) { char b[40]; if (base == HEX) snprintf(b, sizeof b, "%lX", v); else snprintf(b, sizeof b, "%ld", v); return print(b); }
    size_t printNum(unsigned long v, int base) { char b[40]; if (base == HEX) snprintf(b, sizeof b, "%lX", v); else snprintf(b, sizeof b, "%lu", v); return print(b); }
    std::deque<char>* in;
    const char* prefix;
};
extern SimSerial Serial;
extern SimSerial Serial1;
extern SimSerial Serial2;
extern SimSerial Serial3;
extern SimSerial Serial4;

// ---- Teensy specifics
extern SimCrashReport CrashReport;
struct SimAircr { SimAircr& operator=(uint32_t) { SimHW::restartRequested = true; return *this; } };
extern SimAircr SCB_AIRCR;

class elapsedMillis {
    uint32_t ms;
public:
    elapsedMillis(uint32_t v = 0) { ms = millis() - v; }
    operator uint32_t() const { return millis() - ms; }
    elapsedMillis& operator=(uint32_t v) { ms = millis() - v; return *this; }
};
class elapsedMicros {
    uint32_t us;
public:
    elapsedMicros(uint32_t v = 0) { us = micros() - v; }
    operator uint32_t() const { return micros() - us; }
    elapsedMicros& operator=(uint32_t v) { us = micros() - v; return *this; }
};

#include "IntervalTimer.h"
