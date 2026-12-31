"""Scene director: makes the head (Teensy) and the LED strips (ESP32) follow what happens in a shader,
for the preset that is active (2026-11-30).

- A preset (launcher) names a scene: "scene": "absolute_solver". The scene is described in config.yaml:

    scenes:
      absolute_solver:
        esp: {colorA: [184, 77, 255], colorB: [255, 168, 31]}     # strips: host A / host B colours
        teensy:
          host_colors: [5, 2]        # head colour for host A / host B (PURPLE, ORANGE)
          missme_bright: 0           # head brightness during the "MISS ME?" event (restored after)
          glitch_effect: 4           # head effect during glitch bursts (GLITCHX)
          glitch_threshold: 0.3
      nfc_scanner:                   # no "esp": the strips keep the preset's palette
        teensy:
          event_faces: {1: 10}       # event 1 (a protogen found) -> HEART; back to the preset's face after

- Shaders marked "// @events" write what happens into their invisible bottom-left corner pixel
  (R = glitch 0..1, G = host 0..1, B = event / 3: 0 none, 1 flicker, 2 "MISS ME?", 3 [NULL]); the renderer
  reads it every other frame and calls on_events().
- Strips: protogen/visor/esp/set/scene "1,<RRGGBB A>,<RRGGBB B>,<glitch>,<host>,<event>" (~30/s, the ESP32
  renders the effect and falls back to its normal display when packets stop); "0" when the scene ends.
- Head: protogen/visor/teensy/menu/set, only on changes and rate-limited (it goes through the ESP32).
- When the preset changes, the new preset applies its own settings: nothing is restored here.
"""
import json
import time

SCENE_TOPIC = "protogen/visor/esp/set/scene"
EVENTS_TOPIC = "protogen/fins/renderer/status/events"
TEENSY_TOPIC = "protogen/visor/teensy/menu/set"


class SceneDirector:
    PACKET_HZ = 30.0
    STATUS_HZ = 5.0
    TIMEOUT = 0.6                 # no events for this long: the scene stops
    MIN_INTERVAL = 0.15           # minimum time between two changes of the same head parameter

    def __init__(self, renderer):
        self.r = renderer
        self.presets = {}
        self.active_preset = None
        self.running = False      # a scene is being played
        self.running_preset = None
        self.last_event_t = 0.0
        self.last_packet_t = 0.0
        self.last_status_t = 0.0
        self.sent = {}            # head param -> last value sent
        self.sent_t = {}          # head param -> time sent
        self.effect_on_since = 0.0
        self.glitch_low_since = 0.0
        self.user_bright = None   # head brightness chosen by the user (global, not in presets)
        self.dimmed = False       # head brightness lowered by the scene ("MISS ME?")
        self.reported_bright = None   # last brightness reported by the ESP32
        self.last_restore_t = 0.0

    # ---------------------------------------------------------------- inputs
    def on_presets(self, payload):
        try:
            data = json.loads(payload)
        except ValueError:
            return
        self.presets = {p.get("name"): p for p in data.get("presets", []) if isinstance(p, dict)}
        self.active_preset = data.get("active_preset")

    def on_bright(self, payload):
        """Head brightness as reported (menu/status/bright). The user's value is never taken while the scene
        lowered it, and 0 is never taken as the user's value (it is the "MISS ME?" one)."""
        try:
            v = int(json.loads(payload)["value"])
        except (ValueError, KeyError, TypeError):
            return
        self.reported_bright = v
        if not self.dimmed and v > 0:
            self.user_bright = v

    def _scene(self):
        preset = self.presets.get(self.active_preset) or {}
        name = preset.get("scene")
        if not name:
            return None, preset
        return (self.r.config_loader.config.get("scenes") or {}).get(name), preset

    def on_events(self, shader, r, g, b):
        """Called from the render loop with the event pixel (0..1 floats)."""
        now = time.time()
        scene, preset = self._scene()
        if not scene:
            self._stop(now, preset_changed=True)
            return
        if self.running and self.running_preset != self.active_preset:
            self._stop(now, preset_changed=True)
        self.running = True
        self.running_preset = self.active_preset
        self.last_event_t = now
        glitch, host, event = float(r), float(g), int(round(b * 3.0))
        self._strips(scene, glitch, host, event, now)
        self._head(scene, glitch, host, event, now)
        if now - self.last_status_t > 1.0 / self.STATUS_HZ:
            self.last_status_t = now
            self._publish(EVENTS_TOPIC, json.dumps({"shader": shader, "preset": self.active_preset,
                                                    "glitch": round(glitch, 2), "host": round(host, 2),
                                                    "event": event}))

    def tick(self):
        """Called every frame: ends the scene when the events stop (shader changed, transition...), and makes
        sure the head never stays dark: a lost restore (ESP32 rebooting, ...) is sent again every 2 s."""
        now = time.time()
        if self.running and now - self.last_event_t > self.TIMEOUT:
            self._stop(now, preset_changed=(self.running_preset != self.active_preset))
        if (not self.dimmed and self.reported_bright == 0 and self.user_bright
                and now - self.last_restore_t > 2.0):
            self.last_restore_t = now
            self.sent.pop("bright", None)
            self._set_head("bright", self.user_bright, now, force=True)

    # ---------------------------------------------------------------- outputs
    def _publish(self, topic, payload):
        client = getattr(self.r, "mqtt_client", None)
        if client is not None:
            client.publish(topic, payload)

    def _strips(self, scene, glitch, host, event, now):
        if "esp" not in scene:                    # this scene leaves the strips alone
            return
        if now - self.last_packet_t < 1.0 / self.PACKET_HZ:
            return
        self.last_packet_t = now
        esp = scene.get("esp") or {}
        ca = esp.get("colorA", [184, 77, 255])
        cb = esp.get("colorB", [255, 168, 31])
        hexa = "".join(f"{int(v) & 255:02x}" for v in ca)
        hexb = "".join(f"{int(v) & 255:02x}" for v in cb)
        self._publish(SCENE_TOPIC, f"1,{hexa},{hexb},{int(glitch * 255)},{int(host * 255)},{event}")

    def _set_head(self, param, value, now, force=False):
        if self.sent.get(param) == value:
            return
        if not force and now - self.sent_t.get(param, 0.0) < self.MIN_INTERVAL:
            return
        self.sent[param] = value
        self.sent_t[param] = now
        self._publish(TEENSY_TOPIC, json.dumps({"param": param, "value": int(value)}))

    def _head(self, scene, glitch, host, event, now):
        t = scene.get("teensy") or {}
        if not t:
            return
        colors = t.get("host_colors")
        if colors:
            color = colors[1] if host > 0.5 else colors[0]
            if event == 2 and t.get("missme_color") is not None:
                color = t["missme_color"]
            self._set_head("color", color, now)
        # "MISS ME?": the head brightness drops at once (a colour change fades, and keeps the white highlights)
        mb = t.get("missme_bright")
        if mb is not None and self.user_bright is not None:
            if event == 2 and not self.dimmed:
                self.dimmed = True
                self._set_head("bright", mb, now, force=True)
            elif event != 2 and self.dimmed:
                self.dimmed = False
                self._set_head("bright", self.user_bright, now, force=True)
        # expression per event ("event_faces": {event: face}), the preset's own face otherwise
        faces = t.get("event_faces")
        if faces:
            f = faces.get(event, faces.get(str(event)))
            if f is not None:
                self._set_head("face", f, now)
            elif "face" in self.sent:
                own = ((self.presets.get(self.active_preset) or {}).get("teensy") or {}).get("face", 0)
                self._set_head("face", own, now)
        fx = t.get("glitch_effect")
        if fx is not None:
            thr = float(t.get("glitch_threshold", 0.3))
            hot = glitch > thr or event == 1
            if hot:
                self.glitch_low_since = 0.0
                if self.sent.get("effect") != fx:
                    self.effect_on_since = now
                self._set_head("effect", fx, now)
            else:
                if not self.glitch_low_since:
                    self.glitch_low_since = now
                # keep the effect at least 0.25 s, and switch it off once the glitch has calmed 0.2 s
                if (self.sent.get("effect") == fx and now - self.effect_on_since > 0.25
                        and now - self.glitch_low_since > 0.2):
                    self._set_head("effect", 0, now)

    def _stop(self, now, preset_changed):
        if not self.running:
            return
        self.running = False
        self._publish(SCENE_TOPIC, "0")
        if self.dimmed and self.user_bright is not None:      # never leave the head dark
            self.dimmed = False
            self._set_head("bright", self.user_bright, now, force=True)
        # same preset, shader changed: put the head back to the preset's own values; a new preset
        # sends its own settings, so nothing is touched then
        if not preset_changed:
            preset = self.presets.get(self.running_preset) or {}
            tp = preset.get("teensy") or {}
            if self.sent.get("effect") not in (None, tp.get("effect", 0)):
                self._set_head("effect", tp.get("effect", 0), now, force=True)
            if "face" in tp and self.sent.get("face") not in (None, tp["face"]):
                self._set_head("face", tp["face"], now, force=True)
            if "color" in tp and self.sent.get("color") not in (None, tp["color"]):
                self._set_head("color", tp["color"], now, force=True)
        self.sent.clear()
        self.sent_t.clear()
