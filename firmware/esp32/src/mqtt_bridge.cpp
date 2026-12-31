#include "mqtt_bridge.h"
#include "config.h"
#include "fan_curve.h"
#include "led_strips.h"
#include "spectacle.h"
#include <ArduinoJson.h>

static String inputBuffer;
static String currentShader;
static int controllerCount = 0;
static bool piAlive = false;
static unsigned long lastPiHeartbeat = 0;
static TeensyMenu teensyMenu;

// ESP hue overrides (-1 = follow teensy, 0-254 = override)
static int16_t espHueF = -1;
static int16_t espHueB = -1;

// External color mode: drives hueF/hueB from the Teensy's APDS9960 ambient
// color reading (relayed via teensybridge/espbridge) plus an analogous hue,
// reusing the same hue-override wave-blend rendering as manual hue.
static bool followExternalColor = false;
static uint8_t lastExternalHue = 0;
static bool haveExternalColor = false;

// RGB (0-255) -> hue (0-255). Saturation/value are ignored: the color
// arrives already pre-saturated (vivid) from teensybridge.
static uint8_t rgbToHue8(uint8_t r, uint8_t g, uint8_t b) {
    uint8_t maxV = max(r, max(g, b));
    uint8_t minV = min(r, min(g, b));
    uint8_t delta = maxV - minV;
    if (delta == 0) return 0;

    float hue;
    if (maxV == r) {
        hue = fmodf((float)(g - b) / delta, 6.0f);
        if (hue < 0) hue += 6.0f;
    } else if (maxV == g) {
        hue = (float)(b - r) / delta + 2.0f;
    } else {
        hue = (float)(r - g) / delta + 4.0f;
    }
    return (uint8_t)(hue * (255.0f / 6.0f));
}

static const uint8_t ANALOGOUS_OFFSET = 21;  // ~30 degrees on the 0-255 hue wheel

// The LED strips' own crossfade (led_strips.cpp beginTransition/blendFromSnapshot)
// blends per-pixel RGB values directly, not hue/saturation/value - crossfading
// between two very different (fully saturated) hues in RGB space desaturates
// through the middle, visible as flashes of white/gray. The renderer and Teensy
// both dodge this by easing the *hue angle* itself (staying fully saturated
// throughout) rather than relying on an RGB-space blend; do the same here so
// all three follow the sensed color the same way. See
// mqttBridgeUpdateExternalColorSmoothing() below for the per-loop() tick.
static float smoothExternalHue = -1.0f;  // 0-255, -1 = not yet initialized
static unsigned long lastHueSmoothMs = 0;
static const float HUE_SMOOTH_TIME_CONSTANT = 0.3f;  // seconds, matches renderer.py

static float lerpHue255(float current, float target, float t) {
    float delta = fmodf(target - current + 384.0f, 256.0f) - 128.0f;  // shortest signed delta
    float next = fmodf(current + delta * t, 256.0f);
    return next < 0.0f ? next + 256.0f : next;
}

static void applyExternalHue() {
    uint8_t hue = smoothExternalHue >= 0.0f ? (uint8_t)roundf(smoothExternalHue) : lastExternalHue;
    espHueF = hue;
    espHueB = (uint8_t)(hue + ANALOGOUS_OFFSET);  // analogous, not complementary
}

// Pi system metrics (from systembridge)
static float piTemp = 0;
static unsigned long piUptime = 0;
static int piFanPercent = 0;
static int piCpuFreqMhz = 0;

// Renderer
static float fps = 0;

// Launcher activity names
static String currentPreset;   // future
static String currentVideo;
static String currentExec;
static String currentAudio;

// Rave screen
static char raveTexte[160] = "";
static unsigned long raveRecu = 0;
static const unsigned long RAVE_TIMEOUT_MS = 3000;

bool mqttBridgeRaveActif() {
    return raveTexte[0] != '\0' && millis() - raveRecu < RAVE_TIMEOUT_MS;
}

const char* mqttBridgeRaveTexte() { return raveTexte; }

// Notification state
static bool notificationActive = false;
static unsigned long notificationTime = 0;
static char notificationTitle[32];
static char notificationMessage[128];

// CRC-8/SMBUS lookup table (polynomial 0x07)
static const uint8_t PROGMEM crc8Table[256] = {
    0x00,0x07,0x0E,0x09,0x1C,0x1B,0x12,0x15,0x38,0x3F,0x36,0x31,0x24,0x23,0x2A,0x2D,
    0x70,0x77,0x7E,0x79,0x6C,0x6B,0x62,0x65,0x48,0x4F,0x46,0x41,0x54,0x53,0x5A,0x5D,
    0xE0,0xE7,0xEE,0xE9,0xFC,0xFB,0xF2,0xF5,0xD8,0xDF,0xD6,0xD1,0xC4,0xC3,0xCA,0xCD,
    0x90,0x97,0x9E,0x99,0x8C,0x8B,0x82,0x85,0xA8,0xAF,0xA6,0xA1,0xB4,0xB3,0xBA,0xBD,
    0xC7,0xC0,0xC9,0xCE,0xDB,0xDC,0xD5,0xD2,0xFF,0xF8,0xF1,0xF6,0xE3,0xE4,0xED,0xEA,
    0xB7,0xB0,0xB9,0xBE,0xAB,0xAC,0xA5,0xA2,0x8F,0x88,0x81,0x86,0x93,0x94,0x9D,0x9A,
    0x27,0x20,0x29,0x2E,0x3B,0x3C,0x35,0x32,0x1F,0x18,0x11,0x16,0x03,0x04,0x0D,0x0A,
    0x57,0x50,0x59,0x5E,0x4B,0x4C,0x45,0x42,0x6F,0x68,0x61,0x66,0x73,0x74,0x7D,0x7A,
    0x89,0x8E,0x87,0x80,0x95,0x92,0x9B,0x9C,0xB1,0xB6,0xBF,0xB8,0xAD,0xAA,0xA3,0xA4,
    0xF9,0xFE,0xF7,0xF0,0xE5,0xE2,0xEB,0xEC,0xC1,0xC6,0xCF,0xC8,0xDD,0xDA,0xD3,0xD4,
    0x69,0x6E,0x67,0x60,0x75,0x72,0x7B,0x7C,0x51,0x56,0x5F,0x58,0x4D,0x4A,0x43,0x44,
    0x19,0x1E,0x17,0x10,0x05,0x02,0x0B,0x0C,0x21,0x26,0x2F,0x28,0x3D,0x3A,0x33,0x34,
    0x4E,0x49,0x40,0x47,0x52,0x55,0x5C,0x5B,0x76,0x71,0x78,0x7F,0x6A,0x6D,0x64,0x63,
    0x3E,0x39,0x30,0x37,0x22,0x25,0x2C,0x2B,0x06,0x01,0x08,0x0F,0x1A,0x1D,0x14,0x13,
    0xAE,0xA9,0xA0,0xA7,0xB2,0xB5,0xBC,0xBB,0x96,0x91,0x98,0x9F,0x8A,0x8D,0x84,0x83,
    0xDE,0xD9,0xD0,0xD7,0xC2,0xC5,0xCC,0xCB,0xE6,0xE1,0xE8,0xEF,0xFA,0xFD,0xF4,0xF3
};

static uint8_t crc8(const char* data, size_t len) {
    uint8_t crc = 0x00;
    for (size_t i = 0; i < len; i++) {
        crc = pgm_read_byte(&crc8Table[crc ^ (uint8_t)data[i]]);
    }
    return crc;
}

static const char hexChars[] = "0123456789ABCDEF";

static FanSpeedCallback onFanSpeed = nullptr;
static TeensyCommandCallback onTeensyCommand = nullptr;

// Value label arrays for params with named options
static const char* const faceLabels[] = {
    "DEFAULT","ANGRY","DOUBT","FROWN","STANK","SAD","AUDIO1","AUDIO2","CROSS","AUDIO3",
    "HEART","SMUG","XEYES"
};
static const int faceLabelsCount = sizeof(faceLabels) / sizeof(faceLabels[0]);

static const char* const colorLabels[] = {
    "BASE","YELLOW","ORANGE","WHITE","GREEN","PURPLE","RED","BLUE",
    "RAINBOW","RAINBOWNOISE","FLOWNOISE","HORIZONTALRAINBOW","BLACK"
};
static const int colorLabelsCount = sizeof(colorLabels) / sizeof(colorLabels[0]);

static const char* const effectLabels[] = {
    "NONE","PHASEY","PHASEX","PHASER","GLITCHX",
    "SHOCKWAVE","PUMP","HBLUR","VBLUR","RBLUR","SCAN","DISSOLVE"   // 2026-12-07: 5, 6 were MAGNET, FISHEYE
};
static const char* const toggleLabels[] = {"OFF","ON"};

// Mapping between Pi camelCase param names and Teensy protocol uppercase names
struct ParamMapping {
    const char* camel;
    const char* proto;
    uint8_t TeensyMenu::* field;
    uint8_t maxVal;
    const char* const* labels;  // NULL for numeric-only params
};

static const ParamMapping paramMap[] = {
    {"face",           "FACE",   &TeensyMenu::face,           12, faceLabels},
    {"bright",         "BRIGHT", &TeensyMenu::bright,         254, nullptr},
    {"accentBright",   "ABRIGHT",&TeensyMenu::accentBright,   254, nullptr},
    {"microphone",     "MIC",    &TeensyMenu::microphone,     1,  toggleLabels},
    {"micLevel",       "MICLVL", &TeensyMenu::micLevel,       10, nullptr},
    {"boopSensor",     "BOOP",   &TeensyMenu::boopSensor,     1,  toggleLabels},
    {"spectrumMirror", "SPEC",   &TeensyMenu::spectrumMirror, 1,  toggleLabels},
    {"faceSize",       "SIZE",   &TeensyMenu::faceSize,       10, nullptr},
    {"color",          "COLOR",  &TeensyMenu::color,          12, colorLabels},
    {"hueF",           "HUEF",   &TeensyMenu::hueF,           254, nullptr},
    {"hueB",           "HUEB",   &TeensyMenu::hueB,           254, nullptr},
    {"effect",         "EFFECT", &TeensyMenu::effect,          11, effectLabels},
};
static const int paramMapSize = sizeof(paramMap) / sizeof(paramMap[0]);

static const ParamMapping* findByCamel(const String& name) {
    for (int i = 0; i < paramMapSize; i++) {
        if (name == paramMap[i].camel) return &paramMap[i];
    }
    return nullptr;
}

static const ParamMapping* findByProto(const String& name) {
    String upper = name;
    upper.toUpperCase();
    for (int i = 0; i < paramMapSize; i++) {
        if (upper == paramMap[i].proto) return &paramMap[i];
    }
    return nullptr;
}

// Forward declaration: republishes a param's menu/status/<param> topic so the
// web UI's cache stays in sync. Defined further down, but also needed by the
// menu/set handler above it (that handler can't rely on the Teensy echoing a
// confirmation back — the Teensy->ESP32 UART is physically broken).
static void publishParamStatus(const ParamMapping* m, uint8_t value);

// Update LED strips with effective hue (respecting ESP overrides)
static void updateLedStrips() {
    bool hasOverride = (espHueF >= 0 && espHueF <= 254) || (espHueB >= 0 && espHueB <= 254);
    uint8_t hueF = (espHueF >= 0 && espHueF <= 254) ? (uint8_t)espHueF : teensyMenu.hueF;
    uint8_t hueB = (espHueB >= 0 && espHueB <= 254) ? (uint8_t)espHueB : teensyMenu.hueB;
    // Force BASE color mode when override is active so hue values take effect
    uint8_t color = hasOverride ? 0 : teensyMenu.color;
    ledStripsSetColor(color, hueF, hueB, teensyMenu.bright);
}

// Push the current external-color hue override to the Teensy's own face too.
// The Teensy's HUEF/HUEB menu values are the same raw 0-254 byte scale we use
// here (it converts to degrees internally, same as our own hue math) - send
// lastExternalHue straight through, no rescaling. Requires forcing the
// Teensy's COLOR param to BASE (0) first, otherwise HUEF/HUEB have no
// visible effect while a named color (RED, RAINBOW, ...) is selected.
//
// Deliberately uses the RAW lastExternalHue, not the ESP32-local
// smoothExternalHue: the Teensy already eases its own hueF/hueB internally
// (ProtogenProjectTemplate.cpp LerpHueDegrees). Feeding it an
// already-smoothed value would cascade two lags in series, compounding into
// a much slower combined response than either alone - single-stage
// smoothing on the Teensy's side is enough, same as the renderer.
static void applyExternalHueToTeensy() {
    if (!onTeensyCommand) return;
    uint8_t hueB = (uint8_t)(lastExternalHue + ANALOGOUS_OFFSET);
    onTeensyCommand(String("SET HUEF ") + lastExternalHue);
    onTeensyCommand(String("SET HUEB ") + hueB);
}

static void publishEspHueStatus() {
    JsonDocument doc;
    doc["hueF"] = espHueF;
    doc["hueB"] = espHueB;
    char buffer[48];
    serializeJson(doc, buffer);
    mqttBridgePublish("protogen/visor/esp/status/hue", buffer);
}

// Called every loop() iteration - keeps smoothExternalHue easing toward
// lastExternalHue regardless of mode, so it's already converged (not
// starting from a stale position) whenever Follow External Color turns on.
void mqttBridgeUpdateExternalColorSmoothing() {
    if (!haveExternalColor) return;

    unsigned long now = millis();
    if (smoothExternalHue < 0.0f) {
        smoothExternalHue = (float)lastExternalHue;
        lastHueSmoothMs = now;
        return;
    }

    float dt = (now - lastHueSmoothMs) / 1000.0f;
    lastHueSmoothMs = now;
    if (dt <= 0.0f) return;

    float t = 1.0f - expf(-dt / HUE_SMOOTH_TIME_CONSTANT);
    uint8_t before = (uint8_t)roundf(smoothExternalHue);
    smoothExternalHue = lerpHue255(smoothExternalHue, (float)lastExternalHue, t);
    uint8_t after = (uint8_t)roundf(smoothExternalHue);

    if (followExternalColor && after != before) {
        applyExternalHue();
        ledStripsSetHueDirect((uint8_t)espHueF, (uint8_t)espHueB);
        publishEspHueStatus();
    }
}

void mqttBridgeInit() {
    // 2026-12-03 : le tampon de réception par défaut de l'ESP32 ne fait que 256 octets (l'option
    // ARDUINO_SERIAL_RX_BUFFER_SIZE de platformio.ini ne s'applique pas à l'ESP32) : une rafale de lignes du Pi
    // le faisait déborder pendant que la boucle mettait l'écran à jour (lignes coupées, « CRC FAIL »).
    Serial.setRxBufferSize(16384);
    Serial.begin(PI_BAUD);
    inputBuffer.reserve(512);
    notificationTitle[0] = '\0';
    notificationMessage[0] = '\0';
}

void mqttBridgeSetCallbacks(FanSpeedCallback fanCb, TeensyCommandCallback teensyCb) {
    onFanSpeed = fanCb;
    onTeensyCommand = teensyCb;
}

void mqttBridgePublish(const char* topic, const char* payload) {
    // Build the body: topic\tpayload
    String body = String(topic) + MSG_SEPARATOR + payload;
    uint8_t crc = crc8(body.c_str(), body.length());

    Serial.print(MSG_TO_PI);
    Serial.print(body);
    Serial.print(MSG_CRC_DELIM);
    Serial.print(hexChars[crc >> 4]);
    Serial.print(hexChars[crc & 0x0F]);
    Serial.print('\n');
}

static void processMessage(const String& topic, const String& payload) {
    piAlive = true;
    lastPiHeartbeat = millis();

    if (topic == "protogen/visor/esp/set/fan") {
        int speed = payload.toInt();
        fanCurveSetAutoMode(false);  // Switch to manual when user sets speed
        fanCurveSave();
        if (onFanSpeed) onFanSpeed(speed);
        mqttBridgePublish("protogen/visor/esp/status/fancurve", fanCurveConfigToJson().c_str());
    }
    else if (topic == "protogen/visor/esp/set/fanmode") {
        bool autoMode = (payload == "auto");
        fanCurveSetAutoMode(autoMode);
        fanCurveSave();
        mqttBridgePublish("protogen/visor/esp/status/fancurve", fanCurveConfigToJson().c_str());
    }
    else if (topic == "protogen/visor/esp/config/fancurve") {
        if (fanCurveSetConfig(payload.c_str())) {
            fanCurveSave();
            mqttBridgePublish("protogen/visor/esp/status/fancurve", fanCurveConfigToJson().c_str());
        }
    }
    else if (topic == "protogen/visor/esp/set/hue") {
        JsonDocument doc;
        if (deserializeJson(doc, payload) == DeserializationError::Ok) {
            bool changed = false;
            if (doc.containsKey("hueF")) {
                int16_t val = doc["hueF"].as<int16_t>();
                if (val >= -1 && val <= 254 && val != espHueF) {
                    espHueF = val;
                    changed = true;
                }
            }
            if (doc.containsKey("hueB")) {
                int16_t val = doc["hueB"].as<int16_t>();
                if (val >= -1 && val <= 254 && val != espHueB) {
                    espHueB = val;
                    changed = true;
                }
            }
            if (changed) {
                updateLedStrips();
                publishEspHueStatus();
            }
        }
    }
    else if (topic == "protogen/visor/esp/set/external_color_mode") {
        bool enabled = (payload == "1" || payload == "true");
        if (enabled != followExternalColor) {
            followExternalColor = enabled;
            if (followExternalColor && haveExternalColor) {
                applyExternalHue();
                if (onTeensyCommand) onTeensyCommand("SET COLOR 0");  // force BASE
                applyExternalHueToTeensy();
            } else if (!followExternalColor) {
                espHueF = -1;
                espHueB = -1;
                // Best-effort restore - Teensy->ESP32 telemetry is broken, so
                // this is whatever color the ESP32 last knew about, which may
                // be stale if it changed locally on the Teensy meanwhile.
                if (onTeensyCommand) onTeensyCommand(String("SET COLOR ") + teensyMenu.color);
            }
            updateLedStrips();
            publishEspHueStatus();
        }
        mqttBridgePublish("protogen/visor/esp/status/external_color_mode", followExternalColor ? "1" : "0");
    }
    else if (topic == "protogen/visor/teensy/status/color") {
        JsonDocument doc;
        if (deserializeJson(doc, payload) == DeserializationError::Ok) {
            uint8_t r = (uint8_t)(doc["r"].as<float>() * 255.0f);
            uint8_t g = (uint8_t)(doc["g"].as<float>() * 255.0f);
            uint8_t b = (uint8_t)(doc["b"].as<float>() * 255.0f);
            uint8_t newHue = rgbToHue8(r, g, b);
            bool hueChanged = !haveExternalColor || newHue != lastExternalHue;
            lastExternalHue = newHue;
            haveExternalColor = true;

            // Teensy gets the raw hue immediately (it eases it internally).
            // Local LED strips instead ease via smoothExternalHue
            // (mqttBridgeUpdateExternalColorSmoothing(), every loop()) to
            // avoid their own RGB-space crossfade desaturating on big jumps.
            if (followExternalColor && hueChanged) {
                applyExternalHueToTeensy();
            }
        }
    }
    else if (topic.startsWith("protogen/fins/renderer/status/shader")) {
        JsonDocument doc;
        if (deserializeJson(doc, payload) == DeserializationError::Ok) {
            const char* shader = doc["current"]["left"];
            if (shader) {
                currentShader = shader;
            }
        }
    }
    else if (topic.startsWith("protogen/fins/bluetoothbridge/status/devices")) {
        JsonDocument doc;
        if (deserializeJson(doc, payload) == DeserializationError::Ok) {
            int count = 0;
            JsonArray devices = doc.as<JsonArray>();
            for (JsonObject device : devices) {
                if (device["connected"] == true) {
                    count++;
                }
            }
            controllerCount = count;
        }
    }
    else if (topic == "protogen/fins/systembridge/status/metrics") {
        JsonDocument doc;
        if (deserializeJson(doc, payload) == DeserializationError::Ok) {
            if (doc.containsKey("temperature") && !doc["temperature"].isNull()) {
                piTemp = doc["temperature"].as<float>();
            }
            if (doc.containsKey("uptime_seconds")) {
                piUptime = doc["uptime_seconds"].as<unsigned long>();
            }
            if (doc.containsKey("fan_percent") && !doc["fan_percent"].isNull()) {
                piFanPercent = doc["fan_percent"].as<int>();
            }
            if (doc.containsKey("cpu_freq_mhz") && !doc["cpu_freq_mhz"].isNull()) {
                piCpuFreqMhz = doc["cpu_freq_mhz"].as<int>();
            }
        }
    }
    else if (topic == "protogen/fins/renderer/status/performance") {
        JsonDocument doc;
        if (deserializeJson(doc, payload) == DeserializationError::Ok) {
            if (doc.containsKey("fps")) {
                fps = doc["fps"].as<float>();
            }
        }
    }
    else if (topic == "protogen/fins/launcher/status/video") {
        JsonDocument doc;
        if (deserializeJson(doc, payload) == DeserializationError::Ok) {
            const char* playing = doc["playing"];
            currentVideo = playing ? playing : "";
        }
    }
    else if (topic == "protogen/fins/launcher/status/exec") {
        JsonDocument doc;
        if (deserializeJson(doc, payload) == DeserializationError::Ok) {
            const char* running = doc["running"];
            currentExec = running ? running : "";
        }
    }
    else if (topic == "protogen/fins/launcher/status/audio") {
        JsonDocument doc;
        if (deserializeJson(doc, payload) == DeserializationError::Ok) {
            JsonArray playing = doc["playing"];
            if (playing && playing.size() > 0) {
                const char* first = playing[0];
                currentAudio = first ? first : "";
            } else {
                currentAudio = "";
            }
        }
    }
    else if (topic == "protogen/fins/launcher/status/presets") {
        JsonDocument doc;
        if (deserializeJson(doc, payload) == DeserializationError::Ok) {
            const char* name = doc["active_preset"];
            currentPreset = name ? name : "";
        }
    }
    else if (topic == "protogen/global/notifications") {
        JsonDocument doc;
        if (deserializeJson(doc, payload) == DeserializationError::Ok) {
            const char* ntype = doc["type"] | "";
            const char* event = doc["event"] | "";
            const char* service = doc["service"] | "";
            const char* message = doc["message"] | "";

            // Build title: "ntype service event"
            snprintf(notificationTitle, sizeof(notificationTitle), "%s %s %s", ntype, service, event);
            strncpy(notificationMessage, message, sizeof(notificationMessage) - 1);
            notificationMessage[sizeof(notificationMessage) - 1] = '\0';

            notificationActive = true;
            notificationTime = millis();
        }
    }
    else if (topic == "protogen/visor/teensy/menu/set") {
        JsonDocument doc;
        if (deserializeJson(doc, payload) == DeserializationError::Ok) {
            const char* param = doc["param"];
            int value = doc["value"];

            if (param) {
                const ParamMapping* m = findByCamel(String(param));
                if (m) {
                    teensyMenu.*(m->field) = value;

                    if (onTeensyCommand) {
                        String cmd = "SET " + String(m->proto) + " " + String(value);
                        onTeensyCommand(cmd);
                    }

                    // Publish optimistically - the Teensy->ESP32 UART is physically
                    // broken, so we can't wait for it to echo the value back before
                    // the web UI (and preset saves, which read from that cache) see it.
                    publishParamStatus(m, (uint8_t)value);

                    // Update LED strips when relevant params change
                    String p = String(param);
                    if (p == "color" || p == "hueF" || p == "hueB" || p == "bright") {
                        updateLedStrips();
                    } else if (p == "face") {
                        ledStripsSetFace(teensyMenu.face);
                    }
                }
            }
        }
    }
    else if (topic == "protogen/visor/teensy/menu/get") {
        mqttBridgePublishSchema();
        if (onTeensyCommand) onTeensyCommand("GET ALL");
    }
    else if (topic == "protogen/visor/teensy/menu/save") {
        if (onTeensyCommand) onTeensyCommand("SAVE");
    }
    else if (topic == "protogen/visor/teensy/status/booped") {
        // Relayed by TeensyBridge over MQTT since the direct Teensy->ESP32
        // UART is physically broken. Don't echo back to
        // protogen/visor/teensy/status/booped - that topic is owned by
        // TeensyBridge and re-publishing it would loop back via espbridge.
        ledStripsSetBooped(payload.toInt() != 0);
    }
#if 0   // LED music mode - ON HOLD (see LED_MUSIC_MODE in led_strips.cpp)
    else if (topic == "protogen/visor/esp/set/music") {
        // "0" = off, or "1,<lo>,<hi>,<kick>,<snare>,<32 hex chars = 16 spectrum bands>[,<hue>]" (0..255 each,
        // hue -1 or absent = palette hue)
        if (payload.length() < 2 || payload[0] == '0') {
            ledStripsSetMusic(false, 0, 0, false, false, nullptr);
        } else {
            int c1 = payload.indexOf(',');
            int c2 = payload.indexOf(',', c1 + 1);
            int c3 = payload.indexOf(',', c2 + 1);
            int c4 = payload.indexOf(',', c3 + 1);
            int c5 = payload.indexOf(',', c4 + 1);
            if (c1 > 0 && c2 > c1 && c3 > c2 && c4 > c3 && c5 > c4 && (int)payload.length() >= c5 + 33) {
                uint8_t spec[16];
                for (int b = 0; b < 16; b++) {
                    char hx[3] = {payload[c5 + 1 + b * 2], payload[c5 + 2 + b * 2], 0};
                    spec[b] = (uint8_t)strtoul(hx, nullptr, 16);
                }
                ledStripsSetMusic(true,
                    (uint8_t)payload.substring(c1 + 1, c2).toInt(),
                    (uint8_t)payload.substring(c2 + 1, c3).toInt(),
                    payload.substring(c3 + 1, c4).toInt() != 0,
                    payload.substring(c4 + 1, c5).toInt() != 0,
                    spec);
                int c6 = payload.indexOf(',', c5 + 1);
                ledStripsSetMusicHue(c6 > 0 ? payload.substring(c6 + 1).toInt() : -1);
            }
        }
    }
#endif
    else if (topic == "protogen/visor/esp/set/scene") {
        // "0" = off, or "1,<RRGGBB a>,<RRGGBB b>,<glitch>,<host>,<event>"
        if (payload.length() < 2 || payload[0] == '0') {
            ledStripsSetScene(false, CRGB::Black, CRGB::Black, 0, 0, 0);
        } else if (payload.length() >= 17) {
            uint32_t ca = strtoul(payload.substring(2, 8).c_str(), nullptr, 16);
            uint32_t cb = strtoul(payload.substring(9, 15).c_str(), nullptr, 16);
            int c3 = payload.indexOf(',', 16);
            int c4 = payload.indexOf(',', c3 + 1);
            if (c3 > 0 && c4 > c3) {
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
            }
        }
    }
    else if (topic == "protogen/visor/esp/set/palette") {
        // "off" or "<anim>,<10 x rrggbb>" : arch start,end / left ear / right ear / left fin / right fin
        if (payload.startsWith("off") || payload.length() < 2) {
            ledStripsSetPalette(false, 0, nullptr);
        } else if ((int)payload.length() >= 2 + 10 * 7 - 1) {
            CRGB z[10];
            int pos = payload.indexOf(',') + 1;
            for (int k = 0; k < 10; k++) {
                uint32_t v = strtoul(payload.substring(pos, pos + 6).c_str(), nullptr, 16);
                z[k] = CRGB(v >> 16, (v >> 8) & 255, v & 255);
                pos += 7;
            }
            ledStripsSetPalette(true, (uint8_t)payload.toInt(), z);
        }
    }
    else if (topic == "protogen/visor/teensy/palette") {
        // "off" or "rrggbb,rrggbb" (front, back): RGB colours for the face, relayed to the Teensy
        if (onTeensyCommand) {
            if (payload.startsWith("off")) {
                onTeensyCommand("RGB OFF");
            } else if (payload.length() >= 13) {
                onTeensyCommand(String("RGB F ") + payload.substring(0, 6));
                onTeensyCommand(String("RGB B ") + payload.substring(7, 13));
                // optional third colour: the middle of the gradient, chosen by the Pi round the hue circle
                if (payload.length() >= 20) onTeensyCommand(String("RGB M ") + payload.substring(14, 20));
            }
        }
    }
    else if (topic == "protogen/visor/esp/set/rave") {
        if (payload == "off") {
            raveTexte[0] = '\0';
        } else {
            strncpy(raveTexte, payload.c_str(), sizeof(raveTexte) - 1);
            raveTexte[sizeof(raveTexte) - 1] = '\0';
            raveRecu = millis();
        }
    }
    else if (topic.startsWith("protogen/visor/esp/spectacle/")) {
        // mode spectacle (2026-12-03) : marques datées + heure du morceau, voir spectacle.cpp
        spectacleMessage(topic.substring(29), payload);
    }
    else if (topic == "protogen/visor/esp/restart") {
        if (onTeensyCommand) onTeensyCommand("RESTART");
        delay(500);   // let UART transmit to Teensy
        ESP.restart();
    }
}

void mqttBridgeProcess() {
    while (Serial.available()) {
        char c = Serial.read();
        if (c == '\n') {
            if (inputBuffer.length() > 0 && inputBuffer[0] == MSG_FROM_PI) {
                // Strip direction marker for body parsing
                String body = inputBuffer.substring(1);

                // Require CRC
                int crcIdx = body.lastIndexOf(MSG_CRC_DELIM);
                if (crcIdx <= 0 || body.length() - crcIdx != 3) {
                    Serial.println("CRC MISSING");
                    inputBuffer = "";
                    continue;
                }

                String crcHex = body.substring(crcIdx + 1);
                String data = body.substring(0, crcIdx);
                uint8_t expected = (uint8_t)strtoul(crcHex.c_str(), nullptr, 16);
                uint8_t actual = crc8(data.c_str(), data.length());
                if (expected != actual) {
                    Serial.println("CRC FAIL");
                    inputBuffer = "";
                    continue;
                }

                int sepIndex = data.indexOf(MSG_SEPARATOR);
                if (sepIndex > 0) {
                    String topic = data.substring(0, sepIndex);
                    String payload = data.substring(sepIndex + 1);
                    processMessage(topic, payload);
                }
            }
            inputBuffer = "";
        } else if (c != '\r') {
            inputBuffer += c;
            if (inputBuffer.length() > 512) {
                inputBuffer = "";
            }
        }
    }
}

bool mqttBridgeIsPiAlive() {
    if (piAlive && (millis() - lastPiHeartbeat > PI_TIMEOUT)) {
        piAlive = false;
    }
    return piAlive;
}

unsigned long mqttBridgeGetLastHeartbeat() {
    return lastPiHeartbeat;
}

const String& mqttBridgeGetShader() {
    return currentShader;
}

int mqttBridgeGetControllerCount() {
    return controllerCount;
}

const TeensyMenu& mqttBridgeGetMenu() {
    return teensyMenu;
}

float mqttBridgeGetPiTemp() {
    return piTemp;
}

unsigned long mqttBridgeGetPiUptime() {
    return piUptime;
}

int mqttBridgeGetPiFanPercent() {
    return piFanPercent;
}

int mqttBridgeGetPiCpuFreqMhz() {
    return piCpuFreqMhz;
}

float mqttBridgeGetFps() {
    return fps;
}

const char* mqttBridgeGetActivityName() {
    if (currentPreset.length() > 0) return currentPreset.c_str();
    if (currentVideo.length() > 0) return currentVideo.c_str();
    if (currentExec.length() > 0) return currentExec.c_str();
    if (currentAudio.length() > 0) return currentAudio.c_str();
    return currentShader.c_str();
}

const char* mqttBridgeGetFaceLabel() {
    if (teensyMenu.face < faceLabelsCount) {
        return faceLabels[teensyMenu.face];
    }
    return "?";
}

const char* mqttBridgeGetColorLabel() {
    if (teensyMenu.color < colorLabelsCount) {
        return colorLabels[teensyMenu.color];
    }
    return "?";
}

bool mqttBridgeHasNotification() {
    if (notificationActive && (millis() - notificationTime >= NOTIFICATION_DURATION)) {
        notificationActive = false;
    }
    return notificationActive;
}

const char* mqttBridgeGetNotificationTitle() {
    return notificationTitle;
}

const char* mqttBridgeGetNotificationMessage() {
    return notificationMessage;
}

void mqttBridgeClearNotification() {
    notificationActive = false;
    notificationTitle[0] = '\0';
    notificationMessage[0] = '\0';
}

static void publishParamStatus(const ParamMapping* m, uint8_t value) {
    String topic = "protogen/visor/teensy/menu/status/" + String(m->camel);
    JsonDocument doc;
    doc["value"] = value;
    if (m->labels && value <= m->maxVal) {
        doc["label"] = m->labels[value];
    }
    char buffer[96];
    serializeJson(doc, buffer);
    mqttBridgePublish(topic.c_str(), buffer);
}

void mqttBridgeHandleTeensyResponse(const String& msg) {
    if (msg.startsWith("OK SAVED")) {
        mqttBridgePublish("protogen/visor/teensy/menu/saved", "true");
        return;
    }
    if (msg.startsWith("ERR")) {
        JsonDocument doc;
        doc["error"] = msg;
        char buffer[128];
        serializeJson(doc, buffer);
        mqttBridgePublish("protogen/visor/teensy/menu/error", buffer);
        return;
    }

    int eqIdx = msg.indexOf('=');
    if (eqIdx > 0) {
        String protoParam = msg.substring(0, eqIdx);
        protoParam.trim();
        int value = msg.substring(eqIdx + 1).toInt();

        // Handle boop state from ProtoTracer
        if (protoParam == "BOOPED") {
            ledStripsSetBooped(value != 0);
            mqttBridgePublish("protogen/visor/teensy/status/booped", value ? "1" : "0");
            return;
        }

        const ParamMapping* m = findByProto(protoParam);
        if (m) {
            teensyMenu.*(m->field) = value;

            publishParamStatus(m, value);

            // Sync LED strips when Teensy reports param values (boot sync)
            String proto = String(m->proto);
            if (proto == "COLOR" || proto == "HUEF" || proto == "HUEB" || proto == "BRIGHT") {
                updateLedStrips();
            } else if (proto == "FACE") {
                ledStripsSetFace(teensyMenu.face);
            }
        }
    }
}

void mqttBridgePublishSchema() {
    JsonDocument doc;
    for (int i = 0; i < paramMapSize; i++) {
        const ParamMapping& m = paramMap[i];
        JsonObject param = doc[m.camel].to<JsonObject>();
        param["min"] = 0;
        param["max"] = m.maxVal;
        if (m.labels) {
            param["type"] = (m.maxVal <= 1) ? "toggle" : "select";
            JsonArray options = param["options"].to<JsonArray>();
            for (int j = 0; j <= m.maxVal; j++) {
                options.add(m.labels[j]);
            }
        } else {
            param["type"] = "range";
        }
    }
    String output;
    serializeJson(doc, output);
    mqttBridgePublish("protogen/visor/teensy/menu/schema", output.c_str());
}

void mqttBridgeRequestTeensySync() {
    if (onTeensyCommand) onTeensyCommand("GET ALL");
}

void mqttBridgePublishEspHueStatus() {
    publishEspHueStatus();
}
