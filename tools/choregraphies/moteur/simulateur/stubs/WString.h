#pragma once
#include <string>
#include <cstdio>
// Teensy simulator - just enough of Arduino's String
class String {
    std::string s;
public:
    String() {}
    String(const char* c) : s(c ? c : "") {}
    String(const std::string& c) : s(c) {}
    String(char c) : s(1, c) {}
    String(int v) : s(std::to_string(v)) {}
    String(unsigned int v) : s(std::to_string(v)) {}
    String(long v) : s(std::to_string(v)) {}
    String(unsigned long v) : s(std::to_string(v)) {}
    String(float v, int d = 2) { char b[48]; snprintf(b, sizeof b, "%.*f", d, v); s = b; }
    String(double v, int d = 2) { char b[48]; snprintf(b, sizeof b, "%.*f", d, v); s = b; }
    const char* c_str() const { return s.c_str(); }
    unsigned int length() const { return (unsigned int)s.size(); }
    String operator+(const String& o) const { return String(s + o.s); }
    String& operator+=(const String& o) { s += o.s; return *this; }
    bool operator==(const String& o) const { return s == o.s; }
    char operator[](unsigned int i) const { return s[i]; }
    int toInt() const { return atoi(s.c_str()); }
    float toFloat() const { return (float)atof(s.c_str()); }
};
inline String operator+(const char* a, const String& b) { return String(a) + b; }
