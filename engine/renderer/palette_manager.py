"""Palette manager: one colour palette per preset, shared (or not) by the head, the LED strips and the screen
(2026-11-30).

A preset may carry a "palette" block:

    "palette": {
      "source": "fixed",               # "fixed" (A/B below) or "sensor" (ambient light: A = what the boop
                                       #  sensor sees, B = a neighbour hue)
      "A": "#56b4ff", "B": "#1e40ff",  # main / accent colours (any RGB: pastels, white, dark tones)
      "head": "palette",               # "palette" = gradient A (front) -> B (back), facet shading kept
                                       # "suit"    = the fixed suit palette of the chat face
                                       # {"front": "A"|"B"|"#rrggbb", "back": ...}
                                       # absent    = leave the head alone (named colour of the preset)
      "mid": "A",                      # optional: middle of the head gradient ("A" | "B" | "#rrggbb"); default =
                                       # half-way round the hue circle (red -> blue would pass through purple)
      "strips": "palette",             # "palette" = A -> B on every zone, or per zone:
                                       # {"arch": ["A","B"], "earL": [...], "earR": [...], "finL": [...], "finR": [...]}
                                       # absent    = strips keep their usual mode (menu colours)
      "anim": 1,                       # 1 = slow wave on the strips, 0 = still gradient
      "screen": "palette"              # "palette" = the shader's colour uniforms flagged externalColor (A)
                                       # / externalColorAnalogous (B) take the palette; "own" / absent = untouched
    }

config.yaml `palette_calibration` (optional): per part [gain R, gain G, gain B, gamma], so that the same
colour looks alike on the WS35 head, the strips and the LCD screens:
    palette_calibration: {head: [1, 1, 1, 1], strips: [1, 1, 1, 1], screen: [1, 1, 1, 1]}

Outputs: protogen/visor/teensy/palette ("rrggbb,rrggbb,rrggbb" front, back, middle round the hue circle | "off"), protogen/visor/esp/set/palette
("<anim>,<10 x rrggbb>" | "off"), protogen/fins/renderer/set/shader/uniform. Sent when the active preset
changes, when the sensor colour moves (source "sensor"), and again every 10 s (an ESP32 / Teensy reboot
forgets them). Presets without a palette: head RGB off (suit palette in BASE), strips palette off.
"""
import colorsys
import json
import threading
import time

HEAD_TOPIC = "protogen/visor/teensy/palette"
STRIPS_TOPIC = "protogen/visor/esp/set/palette"
UNIFORM_TOPIC = "protogen/fins/renderer/set/shader/uniform"
TEENSY_SET = "protogen/visor/teensy/menu/set"
ZONES = ("arch", "earL", "earR", "finL", "finR")


def _rgb(v):
    """'#rrggbb' or [r, g, b] (0-255 or 0-1) -> (r, g, b) 0-255."""
    if isinstance(v, str):
        v = v.lstrip("#")
        return (int(v[0:2], 16), int(v[2:4], 16), int(v[4:6], 16))
    if isinstance(v, (list, tuple)) and len(v) >= 3:
        if all(isinstance(x, (int, float)) and x <= 1.0 for x in v[:3]):
            return tuple(int(round(x * 255)) for x in v[:3])
        return tuple(int(x) for x in v[:3])
    return (255, 255, 255)


def _hue_mid(a, b):
    """Middle of a -> b going round the hue circle (shortest way): the head gradient passes through it
    instead of a washed-out RGB mix (orange -> cyan via green, not grey)."""
    ha, sa, va = colorsys.rgb_to_hsv(*(x / 255.0 for x in a))
    hb, sb, vb = colorsys.rgb_to_hsv(*(x / 255.0 for x in b))
    if sa < 0.05: ha = hb
    if sb < 0.05: hb = ha
    d = ((hb - ha + 0.5) % 1.0) - 0.5
    return tuple(x * 255.0 for x in colorsys.hsv_to_rgb((ha + d * 0.5) % 1.0, (sa + sb) / 2, (va + vb) / 2))


def _hex(c):
    return "".join(f"{max(0, min(255, int(round(x)))):02x}" for x in c)


class PaletteManager:
    RESEND = 10.0

    def __init__(self, renderer):
        self.r = renderer
        self.presets = {}
        self.active = None
        self.applied_for = object()       # preset the palette was last applied for
        self.paused = False               # a choreography is playing (choreo_player.py)
        self.sensor_rgb = None
        self.last_sensor_apply = 0.0
        self.last_sent = {}
        self.last_resend = 0.0
        self._lock = threading.Lock()
        threading.Thread(target=self._loop, daemon=True).start()

    # ---------------------------------------------------------------- inputs (MQTT thread)
    def on_choreo(self, payload):
        """a choreography (choreo_player.py) drives the head and the strips while a video plays: stop
        resending the palette, and lay it back when the choreography ends"""
        playing = payload.strip() == "1"
        with self._lock:
            if self.paused and not playing:
                self.applied_for = object()       # re-apply the active preset's palette
            self.paused = playing

    def on_presets(self, payload):
        try:
            data = json.loads(payload)
        except ValueError:
            return
        with self._lock:
            self.presets = {p.get("name"): p for p in data.get("presets", []) if isinstance(p, dict)}
            self.active = data.get("active_preset")

    def on_sensor(self, payload):
        try:
            d = json.loads(payload)
            self.sensor_rgb = (d["r"] * 255.0, d["g"] * 255.0, d["b"] * 255.0)
        except (ValueError, KeyError, TypeError):
            pass

    # ---------------------------------------------------------------- helpers
    def _publish(self, topic, payload, key=None, force=False):
        client = getattr(self.r, "mqtt_client", None)
        if client is None:
            return
        if key and not force and self.last_sent.get(key) == payload:
            return
        if key:
            self.last_sent[key] = payload
        client.publish(topic, payload)

    def _calib(self, part, c):
        cal = (self.r.config_loader.config.get("palette_calibration") or {}).get(part) or [1, 1, 1, 1]
        g = float(cal[3]) if len(cal) > 3 else 1.0
        return tuple(255.0 * ((x / 255.0) ** g) * float(cal[k]) for k, x in enumerate(c))

    def _colors(self, pal):
        if pal.get("source") == "sensor" and self.sensor_rgb is not None:
            a = self.sensor_rgb
            h, s, v = colorsys.rgb_to_hsv(*(x / 255.0 for x in a))
            b = tuple(x * 255.0 for x in colorsys.hsv_to_rgb((h + 0.08) % 1.0, s, v))
            return a, b
        return _rgb(pal.get("A", "#ffffff")), _rgb(pal.get("B", pal.get("A", "#ffffff")))

    def _pick(self, ref, a, b):
        if ref == "A":
            return a
        if ref == "B":
            return b
        return _rgb(ref)

    # ---------------------------------------------------------------- apply
    def _apply(self, preset, force=False):
        pal = (preset or {}).get("palette")
        if not pal:
            # no palette: usual behaviour (suit palette on the head in BASE, strips on their menu colours)
            self._publish(HEAD_TOPIC, "off", "head", force)
            self._publish(STRIPS_TOPIC, "off", "strips", force)
            return
        a, b = self._colors(pal)

        head = pal.get("head")
        if head == "suit":
            self._publish(HEAD_TOPIC, "off", "head", force)
            self._publish(TEENSY_SET, json.dumps({"param": "color", "value": 0}), "headcolor", force)
        elif head:
            if head == "palette":
                f, bk = a, b
            else:
                f, bk = self._pick(head.get("front", "A"), a, b), self._pick(head.get("back", "B"), a, b)
            self._publish(TEENSY_SET, json.dumps({"param": "color", "value": 0}), "headcolor", force)
            m = self._pick(pal["mid"], a, b) if pal.get("mid") else _hue_mid(f, bk)
            self._publish(HEAD_TOPIC, f"{_hex(self._calib('head', f))},{_hex(self._calib('head', bk))},{_hex(self._calib('head', m))}",
                          "head", force)

        strips = pal.get("strips")
        if strips:
            zones = []
            for z in ZONES:
                pair = ["A", "B"] if strips == "palette" else (strips.get(z) or ["A", "B"])
                if isinstance(pair, str):
                    pair = [pair, pair]
                zones += [self._pick(pair[0], a, b), self._pick(pair[1], a, b)]
            body = ",".join(_hex(self._calib("strips", c)) for c in zones)
            self._publish(STRIPS_TOPIC, f"{int(pal.get('anim', 0))},{body}", "strips", force)
        else:
            self._publish(STRIPS_TOPIC, "off", "strips", force)

        if pal.get("screen") == "palette":
            self._screen(a, b, force)

    def _screen(self, a, b, force):
        st = self.r.shaders.get("right") or {}
        name = st.get("target_name") or st.get("current_name")
        meta = (getattr(self.r, "shader_metadata", {}) or {}).get(name) or {}
        ca, cb = self._calib("screen", a), self._calib("screen", b)
        for uname, ucfg in (meta.get("uniforms") or {}).items():
            if not isinstance(ucfg, dict) or ucfg.get("type") != "vec3":
                continue
            c = ca if ucfg.get("externalColor") else (cb if ucfg.get("externalColorAnalogous") else None)
            if c is None:
                continue
            val = [round(x / 255.0, 3) for x in c]
            self._publish(UNIFORM_TOPIC, json.dumps({"display": "both", "name": uname, "type": "vec3", "value": val}),
                          f"u:{name}:{uname}", force)

    def _loop(self):
        while True:
            time.sleep(0.05)
            try:
                with self._lock:
                    active = self.active
                    preset = self.presets.get(active)
                    paused = self.paused
                if paused:
                    continue
                now = time.time()
                if active != self.applied_for:
                    # let the launcher's own preset messages go first (it sends them all at once, within a
                    # few ms), then lay the palette over them; the espbridge sends colours before the rest
                    time.sleep(0.15)
                    self.applied_for = active
                    self.last_sent.clear()
                    self._apply(preset, force=True)
                    self.last_resend = now
                    continue
                pal = (preset or {}).get("palette") or {}
                st = self.r.shaders.get("right") or {}
                shader = st.get("target_name") or st.get("current_name")
                if shader != getattr(self, "last_shader", None):
                    self.last_shader = shader
                    if pal.get("screen") == "palette":       # new shader, same preset: give it the palette too
                        time.sleep(0.3)
                        a, b = self._colors(pal)
                        self._screen(a, b, True)
                if pal.get("source") == "sensor" and now - self.last_sensor_apply > 0.5:
                    self.last_sensor_apply = now
                    self._apply(preset)                  # only what changed is sent
                if now - self.last_resend > self.RESEND:
                    self.last_resend = now
                    self._apply(preset, force=True)
            except Exception as e:
                print(f"[Palette] {e}")
