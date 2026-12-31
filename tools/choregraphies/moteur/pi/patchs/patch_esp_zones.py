"""ESP32 scene mode: one brightness per zone (2026-12-03). Run from ~/protosuit-engine/firmware/esp32.
Packet: "1,<A>,<B>,<glitch>,<host>,<event>[,<arch>,<left ear>,<right ear>,<left fin>,<right fin>]" (0..255 each;
missing = all 255, so older packets look the same)."""
def rep(s, a, b):
    assert s.count(a) == 1, a[:70]
    return s.replace(a, b)

p = "include/led_strips.h"
s = open(p).read()
s = rep(s, "void ledStripsSetScene(bool on, CRGB a, CRGB b, uint8_t glitch, uint8_t host, uint8_t event);",
        "void ledStripsSetScene(bool on, CRGB a, CRGB b, uint8_t glitch, uint8_t host, uint8_t event,\n"
        "                       const uint8_t* zones5 = nullptr);   // arch, left ear, right ear, left fin, right fin")
open(p, "w").write(s)

p = "src/led_strips.cpp"
s = open(p).read()
s = rep(s, "static unsigned long sceneSmoothT = 0;\n", '''static unsigned long sceneSmoothT = 0;
// brightness of each strip in strips[] order (arch, right ear, right fin, left fin, left ear), smoothed too
static uint8_t sceneZoneT[5] = {255, 255, 255, 255, 255};
static float sceneZS[5] = {255, 255, 255, 255, 255};
static uint8_t sceneZone[5] = {255, 255, 255, 255, 255};
''')
s = rep(s, '''        sceneSH = sceneHostT;
    } else {''', '''        sceneSH = sceneHostT;
        for (int z = 0; z < 5; z++) sceneZS[z] = sceneZoneT[z];
    } else {''')
s = rep(s, '''        sceneSH += ((float)sceneHostT - sceneSH) * hk;
    }''', '''        sceneSH += ((float)sceneHostT - sceneSH) * hk;
        for (int z = 0; z < 5; z++) {
            float tz = sceneZoneT[z];
            sceneZS[z] += (tz - sceneZS[z]) * (tz > sceneZS[z] ? up : down);
        }
    }
    for (int z = 0; z < 5; z++) sceneZone[z] = (uint8_t)(sceneZS[z] + 0.5f);''')
s = rep(s, '''        leds[i] = c;
    }
}''', '''        leds[i] = c;
    }
    uint8_t zl = sceneZone[stripId < 5 ? stripId : 0];
    if (zl < 255) for (int i = 0; i < count; i++) leds[i].nscale8_video(zl);
}''')
s = rep(s, "void ledStripsSetScene(bool on, CRGB a, CRGB b, uint8_t glitch, uint8_t host, uint8_t event) {",
        "void ledStripsSetScene(bool on, CRGB a, CRGB b, uint8_t glitch, uint8_t host, uint8_t event, const uint8_t* zones5) {")
s = rep(s, "    sceneAT = a; sceneBT = b; sceneGlitch = glitch; sceneHostT = host; sceneEvent = event;\n",
        '''    sceneAT = a; sceneBT = b; sceneGlitch = glitch; sceneHostT = host; sceneEvent = event;
    // packet order arch, left ear, right ear, left fin, right fin -> strips[] order
    static const uint8_t stripOfZone[5] = {0, 4, 1, 3, 2};
    for (int z = 0; z < 5; z++) sceneZoneT[stripOfZone[z]] = zones5 ? zones5[z] : 255;
''')
open(p, "w").write(s)

p = "src/mqtt_bridge.cpp"
s = open(p).read()
s = rep(s, '''            if (c3 > 0 && c4 > c3) {
                ledStripsSetScene(true, CRGB(ca >> 16, (ca >> 8) & 255, ca & 255), CRGB(cb >> 16, (cb >> 8) & 255, cb & 255),
                                  (uint8_t)payload.substring(16, c3).toInt(),
                                  (uint8_t)payload.substring(c3 + 1, c4).toInt(),
                                  (uint8_t)payload.substring(c4 + 1).toInt());
            }''', '''            if (c3 > 0 && c4 > c3) {
                // optional: 5 zone brightnesses after the event (arch, left ear, right ear, left fin, right fin)
                uint8_t zones[5];
                bool hasZones = true;
                int pos = payload.indexOf(',', c4 + 1);
                int evEnd = pos > 0 ? pos : (int)payload.length();
                for (int z = 0; z < 5; z++) {
                    if (pos < 0) { hasZones = false; break; }
                    int nx = payload.indexOf(',', pos + 1);
                    zones[z] = (uint8_t)payload.substring(pos + 1, nx > 0 ? nx : payload.length()).toInt();
                    pos = nx;
                    if (z < 4 && pos < 0) { hasZones = false; break; }
                }
                ledStripsSetScene(true, CRGB(ca >> 16, (ca >> 8) & 255, ca & 255), CRGB(cb >> 16, (cb >> 8) & 255, cb & 255),
                                  (uint8_t)payload.substring(16, c3).toInt(),
                                  (uint8_t)payload.substring(c3 + 1, c4).toInt(),
                                  (uint8_t)payload.substring(c4 + 1, evEnd).toInt(),
                                  hasZones ? zones : nullptr);
            }''')
open(p, "w").write(s)
print("patched")
