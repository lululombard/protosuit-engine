#pragma once

#include <Arduino.h>
#include <FastLED.h>

void ledStripsInit();
void ledStripsUpdate();
void ledStripsSetColor(uint8_t colorIndex, uint8_t hueF, uint8_t hueB, uint8_t bright);
void ledStripsSetHueDirect(uint8_t hueF, uint8_t hueB);
void ledStripsSetBooped(bool booped);
void ledStripsSetFace(uint8_t face);

// Music mode (2026-11-30): the Pi streams a compact audio summary ~30 times per second
// (protogen/visor/esp/set/music). While packets keep coming, each zone renders its own part:
// fins = VU meters rising row by row to the tip (left: low band, right: high band),
// arch = mirrored spectrum (bass in the middle, treble towards the fins),
// ears = glow pulsing on the kicks (left) and snares (right), diffused by the fur.
// Stops by itself (crossfade back) when packets stop for MUSIC_TIMEOUT_MS. Boop keeps priority.
void ledStripsSetMusic(bool on, uint8_t lo, uint8_t hi, bool kick, bool snare, const uint8_t* spectrum16);
void ledStripsSetMusicHue(int hue);   // -1 = palette hue

// Scene mode (2026-11-30): the Pi's scene director streams what happens in the shader (~30/s,
// protogen/visor/esp/set/scene). Two colours (host A / B), glitch 0..255, host mix 0..255, event
// (0 none, 1 flicker, 2 "MISS ME?" = dark, 3 [NULL] = colour B pulsing). Has priority over the boop
// rainbow (the scene plays the boop itself). Falls back to the normal display when packets stop.
void ledStripsSetScene(bool on, CRGB a, CRGB b, uint8_t glitch, uint8_t host, uint8_t event,
                       const uint8_t* zones5 = nullptr);   // arch, left ear, right ear, left fin, right fin

// Palette mode (2026-11-30): RGB colours per zone from the Pi's palette manager
// (protogen/visor/esp/set/palette). Each zone (arch, left ear, right ear, left fin, right fin) has a start
// and an end colour (gradient along the strip); anim 1 = a slow wave between them. Stays until "off".
// Priority: scene > boop > palette > the usual modes.
void ledStripsSetPalette(bool on, uint8_t anim, const CRGB* zones10);
