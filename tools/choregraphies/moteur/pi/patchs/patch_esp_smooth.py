"""ESP32 scene mode: smooth the packets (2026-12-03). Run from ~/protosuit-engine/firmware/esp32."""
p = "src/led_strips.cpp"
s = open(p).read()
assert "sceneSmooth" not in s
a = "static uint8_t sceneGlitch = 0, sceneHost = 0, sceneEvent = 0;\n"
assert s.count(a) == 1
s = s.replace(a, a + '''// packets arrive ~12 times a second: the colours glide to each new packet instead of jumping (a staircase
// on slow pulses). Rising is almost instant (keeps the punch of a kick), falling and host swaps are smoothed.
static CRGB sceneAT, sceneBT;
static uint8_t sceneHostT = 0;
static float sceneSA[3], sceneSB[3], sceneSH = 0;
static unsigned long sceneSmoothT = 0;
static void sceneSmooth(unsigned long now) {
    if (sceneSmoothT == 0) {
        for (int c = 0; c < 3; c++) { sceneSA[c] = sceneAT[c]; sceneSB[c] = sceneBT[c]; }
        sceneSH = sceneHostT;
    } else {
        float dt = (float)(now - sceneSmoothT);
        if (dt > 200.0f) dt = 200.0f;
        float up = 1.0f - expf(-dt / 12.0f), down = 1.0f - expf(-dt / 70.0f), hk = 1.0f - expf(-dt / 90.0f);
        for (int c = 0; c < 3; c++) {
            float ta = sceneAT[c], tb = sceneBT[c];
            sceneSA[c] += (ta - sceneSA[c]) * (ta > sceneSA[c] ? up : down);
            sceneSB[c] += (tb - sceneSB[c]) * (tb > sceneSB[c] ? up : down);
        }
        sceneSH += ((float)sceneHostT - sceneSH) * hk;
    }
    sceneSmoothT = now;
    sceneA = CRGB((uint8_t)(sceneSA[0] + 0.5f), (uint8_t)(sceneSA[1] + 0.5f), (uint8_t)(sceneSA[2] + 0.5f));
    sceneB = CRGB((uint8_t)(sceneSB[0] + 0.5f), (uint8_t)(sceneSB[1] + 0.5f), (uint8_t)(sceneSB[2] + 0.5f));
    sceneHost = (uint8_t)(sceneSH + 0.5f);
}
''')
a = '''static void renderSceneStrip(CRGB* leds, int count, int stripId, unsigned long now) {'''
assert s.count(a) == 1
a2 = '''static void renderSceneFrame(unsigned long now) {
'''
assert s.count(a2) == 1
s = s.replace(a2, a2 + "    sceneSmooth(now);\n")
a3 = "        c.nscale8_video(140 + (n >> 1) * 115 / 128);\n"
assert s.count(a3) == 1
s = s.replace(a3, "        c.nscale8_video(200 + (n >> 1) * 55 / 128);              // lighter than before: the beat shows\n")
a4 = '''    if (!on) { sceneLastPacket = 0; return; }'''
assert s.count(a4) == 1
s = s.replace(a4, '''    if (!on) { sceneLastPacket = 0; sceneSmoothT = 0; return; }
    if (!sceneActive(millis())) sceneSmoothT = 0;            // a new scene starts: no glide from old values''')
a5 = "    sceneA = a; sceneB = b; sceneGlitch = glitch; sceneHost = host; sceneEvent = event;\n"
assert s.count(a5) == 1
s = s.replace(a5, "    sceneAT = a; sceneBT = b; sceneGlitch = glitch; sceneHostT = host; sceneEvent = event;\n")
open(p, "w").write(s)
print("patched")
