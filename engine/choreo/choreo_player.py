#!/usr/bin/env python3
"""Choreography player = the show control ("régie") (2026-12-02, spectacle mode 2026-12-03).

While a video plays, the head and the LED strips follow its choreography. Two ways to drive the strips:

  - spectacle mode (v3, preferred): assets/video/X.spectacle.json exists and the ESP32 knows the mode (it answers
    on protogen/visor/esp/status/spectacle). The player streams the show's marks ~1.5 s ahead and the song position
    10 times a second; the ESP32 applies each mark at its exact time on its own clock and draws the fades itself.
    See tools/choregraphies/SPECTACLE-PROTOCOLE.md.
  - scene mode (before v3, fallback): assets/video/X.choreo.json, one frame of colours every 40 ms
    (protogen/visor/esp/set/scene), exactly as before.

The head is driven the same way in both: protogen/visor/teensy/palette "front,back,mid", protogen/visor/teensy/menu/set
face / effect / bright (relative to the user's brightness, at least CHOREO_MIN_BRIGHT), restored at the end.
protogen/fins/choreo/active "1" / "0": the palette manager pauses its resends meanwhile.
The position is read from mpv (IPC socket /tmp/mpv-video.sock) every 40 ms; seeking works.

Audio (2026-12-03): an audio file of assets/audio with an X.spectacle.json next to it is played by the launcher
with mpv (socket /tmp/mpv-audio.sock) and followed the same way. A video has priority over an audio.
Screens: a spectacle may carry "ecrans" = [[t, {"shader": name}] | [t, {"u": uniform, "type", "v", "du"?, "cb"?}]]:
the animation and its uniforms change with the song (uniforms ramp over du ms, sent at most 20 times a second).
At the end the animation that was shown before comes back, with the uniforms of the active preset.
Music clock (2026-12-06): while a spectacle with a "tempo" map plays, the player tells the renderer where the music
is (protogen/fins/renderer/set/music_clock {"beat", "bpm", "meter", "at"}: beat number at wall time "at", downbeats
on multiples of meter, as in the beatmap: each tempo point starts a bar) at the start, on a seek, on a tempo change
and every 2 s, then {"off": true}. Shaders that beat with the music (a "bpm" setting) then land on the song's beats.

Rave mode (2026-12-19, rave.py): protogen/mode/rave/set "on" | "off" (gamepad action, the Pi's site); the state is
retained on protogen/mode/rave. While it is on, no choreography plays: the wearer plays the rave bank's scenes with
the gamepad (protogen/rave/input), on a tempo they tap; fan at full speed, everything put back when it ends.

Run: ~/protosuit-engine/env/bin/python3 choreo_player.py   (service: protosuit-choreo.service)
Env: CHOREO_STRIP_LEAD, CHOREO_HEAD_LEAD, CHOREO_MIN_BRIGHT, SPECTACLE (0 = never use the spectacle mode),
     SPECTACLE_AVANCE_MS (how far ahead of mpv's position the strips run, default 50 ms)
"""
import colorsys
import json
import os
import queue
import random
import socket
import sys
import threading
import time

import paho.mqtt.client as mqtt

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import marques2 as mq  # noqa: E402   (moteur LED v2, 2026-12-05)
from rave import Rave  # noqa: E402       (mode rave, 2026-12-19)
import rave_scenes  # noqa: E402

VIDEO_DIR = os.path.expanduser(os.environ.get("CHOREO_VIDEO_DIR", "~/protosuit-engine/assets/video"))
AUDIO_DIR = os.path.expanduser(os.environ.get("CHOREO_AUDIO_DIR", "~/protosuit-engine/assets/audio"))
SOCK = os.environ.get("CHOREO_MPV_SOCK", "/tmp/mpv-video.sock")
SOCK_AUDIO = os.environ.get("CHOREO_MPV_AUDIO_SOCK", "/tmp/mpv-audio.sock")
AUDIO_STATUS = "protogen/fins/launcher/status/audio"
RENDER_FILE = "protogen/fins/renderer/set/shader/file"
RENDER_UNIFORM = "protogen/fins/renderer/set/shader/uniform"
RENDER_STATUS = "protogen/fins/renderer/status/shader"
MUSIC_CLOCK = "protogen/fins/renderer/set/music_clock"
PRESETS_STATUS = "protogen/fins/launcher/status/presets"
SCENE = "protogen/visor/esp/set/scene"
HEAD_PAL = "protogen/visor/teensy/palette"
TEENSY_SET = "protogen/visor/teensy/menu/set"
ACTIVE = "protogen/fins/choreo/active"
VIDEO_STATUS = "protogen/fins/launcher/status/video"
MENU_STATUS = "protogen/visor/teensy/menu/status/"
SPECT = "protogen/visor/esp/spectacle/"
SPECT_STATUS = "protogen/visor/esp/status/spectacle"
STRIP_LEAD = float(os.environ.get("CHOREO_STRIP_LEAD", "0.10"))   # s (scene mode)
HEAD_LEAD = float(os.environ.get("CHOREO_HEAD_LEAD", "0.15"))     # s
MIN_BRIGHT = int(os.environ.get("CHOREO_MIN_BRIGHT", "90"))       # brightness floor during a choreography (0..254)
USE_SPECTACLE = os.environ.get("SPECTACLE", "1") != "0"
AVANCE_MS = float(os.environ.get("SPECTACLE_AVANCE_MS", "50"))
FENETRE_MS = 1500          # marks are sent up to this far ahead
HEURE_S = 0.1              # clock messages: 10 per second
RENVOI_S = 0.5             # a packet not acknowledged after this is sent again (with all the following ones)
RAVE_SET = "protogen/mode/rave/set"
RAVE_STATE = "protogen/mode/rave"
RAVE_INPUT = "protogen/rave/input"
RAVE_BANK = os.path.expanduser(os.environ.get("RAVE_BANK", "~/protosuit-engine/assets/rave"))   # a folder of compiled files (rave_scenes.py)
# the room's colour from the boop sensor, already made vivid and deduped by teensybridge (retained JSON r,g,b 0..1);
# its raw "light" topic is on hold (2026-12-19: rave ambient colours listened there and never got anything)
LIGHT = "protogen/visor/teensy/status/color"
METRICS = "protogen/fins/systembridge/status/metrics"
ESP_SENSORS = "protogen/visor/esp/status/sensors"
FANCURVE = "protogen/visor/esp/status/fancurve"
PERF = "protogen/fins/renderer/status/performance"
CONFIG = os.path.expanduser(os.environ.get("CHOREO_CONFIG", "~/protosuit-engine/config.yaml"))
ALERTE_PI_C = 75.0         # Pi temperature worth telling the wearer
ALERTE_TETE_C = 40.0       # head temperature (ESP32 sensor) worth telling
ALERTE_MHZ = 1200          # the Pi below this: really slowed down (the soft temperature cap at 1500 is deliberate)
ALERTE_IPS = 15.0          # screens below this many frames per second (16 is still fine)


class Mpv:
    """minimal mpv JSON IPC client: the playback position"""

    def __init__(self, path):
        self.path, self.sock, self.buf, self.rid = path, None, b"", 0

    def time_pos(self):
        try:
            if self.sock is None:
                self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
                self.sock.settimeout(0.3)
                self.sock.connect(self.path)
            self.rid += 1
            self.sock.sendall(json.dumps({"command": ["get_property", "time-pos"], "request_id": self.rid}).encode() + b"\n")
            t0 = time.time()
            while time.time() - t0 < 0.3:
                while b"\n" in self.buf:
                    line, self.buf = self.buf.split(b"\n", 1)
                    try:
                        msg = json.loads(line)
                    except ValueError:
                        continue
                    if msg.get("request_id") == self.rid:
                        d = msg.get("data")
                        return float(d) if isinstance(d, (int, float)) else None
                self.buf += self.sock.recv(4096)
        except OSError:
            self.close()
        return None

    def close(self):
        if self.sock:
            try:
                self.sock.close()
            except OSError:
                pass
        self.sock, self.buf = None, b""


class Scene:
    """strips, scene mode (before v3): one frame of colours per tick"""

    def __init__(self, player, data):
        self.p, self.strips, self.fps, self.last = player, data["strips"], data["fps"], None

    def start(self, t):
        pass

    def seek(self, t):
        pass

    def tick(self, t):
        k = min(int((t + STRIP_LEAD * 1000) / 1000 * self.fps), len(self.strips) - 1)
        pkt = "1," + ",".join(str(x) for x in self.strips[k][1:])
        if pkt != self.last:
            self.p.c.publish(SCENE, pkt)
            self.last = pkt

    def stop(self):
        self.p.c.publish(SCENE, "0")


class Spectacle:
    """strips, spectacle mode (v3): marks streamed ahead, the clock 10 times a second"""

    def __init__(self, player, data):
        self.p = player
        self.m = data["marques"]
        self.tempo = sorted(data.get("tempo") or [], key=lambda x: x["t"])
        self.session = f"{random.getrandbits(32):08x}"
        self.ki = 0                  # next mark to send
        self.seq = 0                 # next packet number
        self.sent = {}               # packet number -> (payload, time sent)
        self.next_heure = 0.0
        self.resync = False

    def pub(self, sujet, contenu):
        self.p.c.publish(SPECT + sujet, contenu)

    def send(self, marks):
        for b64 in mq.paquets(marks):
            payload = f"{self.session},{self.seq},{b64}"
            self.sent[self.seq] = (payload, time.time())
            self.pub("marques", payload)
            self.seq += 1

    def state_at(self, pos):
        marks, self.ki = mq.etat_a(self.m, pos)
        self.send(marks)

    def start(self, pos):
        self.pub("stop", "")
        self.pub("debut", self.session)
        self.state_at(pos)

    def seek(self, pos):
        self.sent.clear()
        self.pub("saut", f"{self.session},{int(pos)},{self.seq}")
        self.state_at(pos)

    def heure(self, pos):
        tp = {"temps_ms": 500.0, "t": 0, "par_mesure": 4}
        for x in self.tempo:
            if x["t"] <= pos:
                tp = x
        self.pub("heure", f"{self.session},{int(pos)},{int(tp['temps_ms'] * 1000)},{int(tp['t'])},{tp.get('par_mesure', 4)}")

    def tick(self, t):
        pos = t + AVANCE_MS
        now = time.time()
        st = self.p.esp_status()
        if st and st.get("session") == self.session:
            # the ESP32 gave control back (lost link) or lost packets: send the state again from here
            if st.get("etat") == "rendu" and not self.resync:
                self.resync = True
                self.seek(pos)
            elif st.get("etat") == "joue":
                self.resync = False
            recu = st.get("recu", -1)
            for n in [n for n in self.sent if n <= recu]:
                del self.sent[n]
            if self.sent:
                first = min(self.sent)
                if now - self.sent[first][1] > RENVOI_S:
                    for n in sorted(self.sent):
                        payload, _ = self.sent[n]
                        self.sent[n] = (payload, now)
                        self.pub("marques", payload)
        elif st and st.get("etat") == "arret" and st.get("_t", 0) > self.p.started_at + 1:
            # the ESP32 restarted (or someone stopped it): start again where we are
            self.session = f"{random.getrandbits(32):08x}"
            self.seq = 0
            self.sent.clear()
            self.start(pos)
        if now >= self.next_heure:
            self.heure(pos)
            self.next_heure = now + HEURE_S
        batch = []
        while self.ki < len(self.m) and self.m[self.ki]["t"] <= pos + FENETRE_MS and len(batch) < 60:
            batch.append(self.m[self.ki])
            self.ki += 1
        if batch:
            self.send(batch)

    def stop(self):
        self.pub("stop", self.session)


def courbe(cb, x):
    """the curves of the strips' engine (zones.js), for the screens' uniforms"""
    x = min(max(x, 0.0), 1.0)
    c = cb & 15
    if c == 1:
        import math
        return 0.5 - 0.5 * math.cos(math.pi * x)
    if c == 2:
        return x * x
    if c == 3:
        return 1 - (1 - x) * (1 - x)
    if c == 4:
        return 1.0 if x >= 1 else 0.0
    return x


def milieu_teinte(a, b):
    """the middle of two colours the short way round the hue circle (as palette_manager and mise2 do)"""
    ha, sa, va = colorsys.rgb_to_hsv(*(int(a[k:k + 2], 16) / 255 for k in (0, 2, 4)))
    hb, sb, vb = colorsys.rgb_to_hsv(*(int(b[k:k + 2], 16) / 255 for k in (0, 2, 4)))
    d = ((hb - ha + 0.5) % 1.0) - 0.5
    return "".join(f"{round(x * 255):02x}" for x in colorsys.hsv_to_rgb((ha + d * 0.5) % 1.0, (sa + sb) / 2, (va + vb) / 2))


class HorlogeMusicale:
    """the music clock for the renderer: the beat number of the song at a wall-clock time (2026-12-06)"""

    def __init__(self, player, tempo):
        self.p = player
        L = sorted(({"t": float(x["t"]), "bl": float(x["temps_ms"]), "m": int(x.get("par_mesure") or 4)}
                    for x in (tempo or []) if x.get("temps_ms")), key=lambda x: x["t"])
        b = 0.0                                   # each tempo point starts a bar: beats before it rounded up to a bar
        for i, x in enumerate(L):
            if i:
                prev = L[i - 1]
                n = (x["t"] - prev["t"]) / prev["bl"]
                b += -(-(n - 1e-6) // prev["m"]) * prev["m"]
            x["b0"] = b
        self.L = L
        self.used = bool(L)
        self.ligne = None
        self.envoye = 0.0

    def position(self, t):
        """(beat number, line) at song time t (ms)"""
        L = self.L
        l = L[0]
        for x in L:
            if x["t"] <= t:
                l = x
            else:
                break
        return l["b0"] + (t - l["t"]) / l["bl"], l

    def tick(self, t, now, force=False):
        if not self.used:
            return
        beat, l = self.position(t)
        if force or l is not self.ligne or now - self.envoye > 2.0:
            self.ligne, self.envoye = l, now
            self.p.c.publish(MUSIC_CLOCK, json.dumps({"beat": round(beat, 4), "bpm": round(60000.0 / l["bl"], 4),
                                                      "meter": l["m"], "at": now}))

    def stop(self):
        if self.used:
            self.p.c.publish(MUSIC_CLOCK, json.dumps({"off": True}))


class Ecrans:
    """screens: the animation and its uniforms follow the song (spectacle "ecrans")"""

    def __init__(self, player, events):
        self.p = player
        self.ev = sorted(events or [], key=lambda e: e[0])
        self.i = 0
        self.vals = {}        # uniform -> current value
        self.ramps = {}       # uniform -> (t0, du, cb, from, to, type)
        self.sent = {}        # uniform -> last time sent (wall clock)
        self.used = bool(self.ev)
        self.conf = None      # config.yaml's animations, read once per show

    def defaults(self, name):
        """the uniforms an animation starts with (config.yaml, what the renderer sets when it loads it): a ramp on
        a setting not yet set in the show starts from there, as in the editor (2026-12-06)"""
        if self.conf is None:
            self.conf = {}
            try:
                import yaml
                path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "config.yaml")
                with open(path, encoding="utf-8") as f:
                    self.conf = (yaml.safe_load(f) or {}).get("animations") or {}
            except Exception as e:
                print(f"[choreo] config.yaml unreadable, ramps start at their first value: {e}", flush=True)
        out = {}
        for u, d in ((self.conf.get(name) or {}).get("uniforms") or {}).items():
            v = d.get("value") if isinstance(d, dict) else None
            if isinstance(v, str) and len(v.lstrip("#")) == 6:          # "rrggbb"
                h = v.lstrip("#")
                try:
                    v = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
                except ValueError:
                    continue
            if isinstance(v, bool):
                v = float(v)
            if isinstance(v, int):
                v = float(v)
            if isinstance(v, (float, list)):
                out[u] = v
        return out

    def shader(self, name, e=None):
        """change of animation; the show may impose the transition (tr: its name, trd: its duration in ms, 0 = a
        clean cut), otherwise the renderer's transition graph chooses"""
        msg = {"display": "both", "name": name}
        if e and e.get("tr"):
            msg["transition_shader"] = e["tr"]
        if e and e.get("trd") is not None:
            msg["transition_duration"] = max(0, float(e["trd"])) / 1000.0
        self.p.c.publish(RENDER_FILE, json.dumps(msg))

    def uniform(self, u, typ, v):
        self.p.c.publish(RENDER_UNIFORM, json.dumps({"display": "both", "name": u, "type": typ, "value": v}))

    def state_at(self, t):
        """the animation and the uniform values at t (a jump, or the start)"""
        shader, vals, i = None, {}, 0
        while i < len(self.ev) and self.ev[i][0] <= t:
            e = self.ev[i][1]
            if "shader" in e:
                shader, vals = e["shader"], {}
            elif "u" in e:
                vals[e["u"]] = (e.get("type", "float"), e["v"])
            i += 1
        return shader, vals, i

    def start(self, t):
        if not self.used:
            return
        shader, vals, self.i = self.state_at(t)
        self.ramps = {}
        self.vals = self.defaults(shader) if shader else {}
        if shader:
            self.shader(shader)
        for u, (typ, v) in vals.items():
            self.vals[u] = v
            self.uniform(u, typ, v)

    seek = start

    def tick(self, t):
        if not self.used:
            return
        now = time.time()
        while self.i < len(self.ev) and self.ev[self.i][0] <= t:
            t0, e = self.ev[self.i]
            self.i += 1
            if "shader" in e:
                self.shader(e["shader"], e)
                self.ramps = {}
                self.vals = self.defaults(e["shader"])       # the renderer resets the uniforms too
            elif "u" in e:
                typ, v, du = e.get("type", "float"), e["v"], e.get("du", 0)
                old = self.vals.get(e["u"])
                if isinstance(old, (int, float)) and isinstance(v, (int, float)):
                    old, v = float(old), float(v)
                if du and old is not None and type(old) == type(v):
                    self.ramps[e["u"]] = (t0, du, e.get("cb", 0), old, v, typ)
                else:
                    self.ramps.pop(e["u"], None)
                    self.vals[e["u"]] = v
                    self.uniform(e["u"], typ, v)
        for u, (t0, du, cb, a, b, typ) in list(self.ramps.items()):
            x = (t - t0) / du
            if x >= 1:
                del self.ramps[u]
                self.vals[u] = b
                self.uniform(u, typ, b)
                continue
            if now - self.sent.get(u, 0) < 0.05:
                continue
            k = courbe(cb, x)
            v = [ai + (bi - ai) * k for ai, bi in zip(a, b)] if isinstance(a, list) else a + (b - a) * k
            self.vals[u] = v
            self.sent[u] = now
            self.uniform(u, typ, v)

    def restore(self, before):
        """the animation shown before the song, with the uniforms of the active preset if it is that one"""
        if not self.used:
            return
        name, preset = before
        if name:
            self.shader(name)
        if preset and preset.get("shader") == name:
            for u, d in (preset.get("uniforms") or {}).items():
                self.uniform(u, d.get("type", "float"), d.get("value"))


class Player:
    def __init__(self):
        try:
            self.c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION1)
        except AttributeError:
            self.c = mqtt.Client()
        self.c.on_connect = self.on_connect
        self.c.on_message = self.on_message
        self.lock = threading.Lock()
        self.status = {}          # head menu values reported by the ESP32 (outside choreographies)
        self.saved = None         # head values to restore at the end
        self.want = None          # video file that should be played with a choreography
        self.thread = None
        self.stop_flag = threading.Event()
        self.spect = None         # last spectacle status of the ESP32 (+ "_t": when)
        self.shown = None         # animation on the screens (renderer status), to put back after a song
        self.presets = None       # launcher presets status (active preset and its uniforms)
        self.started_at = 0.0
        self.rave = None          # the rave running (rave.Rave), or None
        self.rave_thread = None
        self.rave_stop = threading.Event()
        self.rave_inputs = queue.Queue()
        self.metrics = {}         # Pi metrics, head sensors, renderer fps (for the rave's alerts)
        self.fancurve = None
        self._config = None

    # ---------------------------------------------------------------- MQTT
    def on_connect(self, c, u, f, rc):
        c.subscribe(VIDEO_STATUS)
        c.subscribe(AUDIO_STATUS)
        c.subscribe(SPECT_STATUS)
        c.subscribe(RENDER_STATUS)
        c.subscribe(PRESETS_STATUS)
        for p in ("bright", "effect", "color", "face"):
            c.subscribe(MENU_STATUS + p)
        for s in (RAVE_SET, RAVE_INPUT, LIGHT, METRICS, ESP_SENSORS, FANCURVE, PERF):
            c.subscribe(s)
        if self.rave_thread is None:
            c.publish(RAVE_STATE, "off", retain=True)        # a restart ends the rave: the retained state follows

    def on_message(self, c, u, m):
        try:
            payload = m.payload.decode()
            if m.topic == RAVE_SET:
                self.rave_mode(payload.strip().lower() in ("on", "1", "true"))
                return
            if m.topic == RAVE_INPUT:
                if self.rave is not None:
                    d = json.loads(payload)
                    self.rave_inputs.put((str(d.get("b")), int(d.get("v", 0))))
                return
            if m.topic == LIGHT:
                r = self.rave
                if r is not None:
                    r.lumiere_ambiante(payload)
                return
            if m.topic in (METRICS, ESP_SENSORS, PERF):
                self.metrics[m.topic] = json.loads(payload)
                return
            if m.topic == FANCURVE:
                if self.rave is None:
                    self.fancurve = json.loads(payload)
                return
            if m.topic == VIDEO_STATUS:
                playing = (json.loads(payload) or {}).get("playing")
                self.on_media("video", playing)
            elif m.topic == AUDIO_STATUS:
                playing = (json.loads(payload) or {}).get("playing") or []
                if isinstance(playing, str):
                    playing = [playing]
                avec = [a for a in playing if os.path.exists(os.path.join(AUDIO_DIR, os.path.splitext(a)[0] + ".spectacle.json"))]
                self.on_media("audio", avec[0] if avec else None)
            elif m.topic == RENDER_STATUS:
                cur = (json.loads(payload) or {}).get("current") or {}
                with self.lock:
                    if self.thread is None:          # only what the user shows, not ours
                        self.shown = cur.get("left")
            elif m.topic == PRESETS_STATUS:
                with self.lock:
                    self.presets = json.loads(payload)
            elif m.topic == SPECT_STATUS:
                st = json.loads(payload)
                st["_t"] = time.time()
                with self.lock:
                    self.spect = st
            elif m.topic.startswith(MENU_STATUS):
                p = m.topic[len(MENU_STATUS):]
                v = json.loads(payload).get("value")
                with self.lock:
                    if self.thread is None:          # only the user's own values, not ours
                        self.status[p] = v
        except Exception as e:
            print(f"[Choreo] {e}", flush=True)

    def esp_status(self):
        with self.lock:
            return dict(self.spect) if self.spect else None

    def esp_knows_spectacle(self):
        """does the ESP32 firmware have the spectacle mode with the v2 LED engine (status "format": 2)? It answers its
        status within 1 s."""
        st = self.esp_status()
        if st and time.time() - st["_t"] < 30:
            return st.get("format") == 2
        self.c.publish(SPECT + "etat", "")
        t0 = time.time()
        while time.time() - t0 < 1.0:
            st = self.esp_status()
            if st and st["_t"] >= t0:
                return st.get("format") == 2
            time.sleep(0.05)
        return False

    def set_head(self, param, value):
        self.c.publish(TEENSY_SET, json.dumps({"param": param, "value": value}))

    # ---------------------------------------------------------------- play / stop
    def on_media(self, kind, playing):
        """kind "video" or "audio"; a video has priority: an audio change does not stop a video's choreography"""
        if self.rave is not None:
            return                                   # no choreography during a rave
        with self.lock:
            cur = self.want
            if playing is None:
                if not cur or cur[0] != kind:
                    return
                new = None
            else:
                if cur and cur[0] == "video" and kind == "audio":
                    return
                new = (kind, playing)
            if new == cur:
                return
            self.want = new
        self.stop()
        if not new:
            return
        base = os.path.join(VIDEO_DIR if kind == "video" else AUDIO_DIR, os.path.splitext(playing)[0])
        self.stop_flag.clear()
        self.thread = threading.Thread(target=self.choose_and_run, args=(playing, base, kind), daemon=True)
        self.thread.start()

    def on_video(self, playing):
        self.on_media("video", playing)

    def choose_and_run(self, playing, base, kind="video"):
        sp, ch = base + ".spectacle.json", base + ".choreo.json"
        sock = SOCK if kind == "video" else SOCK_AUDIO
        data = json.load(open(sp)) if USE_SPECTACLE and os.path.exists(sp) else None
        if data is not None and data.get("version") != 2:
            print(f"[Choreo] {playing}: spectacle in format {data.get('version')}, the LED engine needs 2: "
                  "convert it (tools/choregraphies/leds2/convertit.py)", flush=True)
            data = None
        if data is not None and self.esp_knows_spectacle():
            self.run(playing, data, Spectacle(self, data), "spectacle", sock)
        elif os.path.exists(ch):
            data = json.load(open(ch))
            self.run(playing, data, Scene(self, data), "scene", sock)
        else:
            print(f"[Choreo] {playing}: no choreography", flush=True)
            with self.lock:
                self.thread = None

    def stop(self):
        t = self.thread
        if t is None:
            return
        self.stop_flag.set()
        t.join(timeout=3)

    def apply(self, p, v, show_bright, cur_effect, cur_face):
        """send one head event; returns the (effect, face) now shown"""
        if p == "palette":
            cs = v.split(",")
            if len(cs) == 2:
                # (2026-12-19) the head keeps the last middle colour (RGB M) it was given: a palette without one
                # left the previous preset's middle on the face (red after Absolute Solver)
                v = f"{v},{milieu_teinte(cs[0], cs[1])}"
            self.c.publish(HEAD_PAL, v)
        elif p == "bright":
            self.set_head("bright", max(1, int(round(show_bright * float(v)))))
        elif p == "effect":
            # an effect is a trigger (Teensy patch 0021): the same one placed again plays again
            self.set_head("effect", int(v))
            cur_effect = v
        elif p == "face" and v != cur_face:
            self.set_head("face", int(v))
            cur_face = v
        return cur_effect, cur_face

    def run(self, name, data, strips, mode, sock=SOCK):
        print(f"[Choreo] {name}: playing {data.get('source')} ({mode} mode)", flush=True)
        self.started_at = time.time()
        with self.lock:
            self.saved = dict(self.status)
        user_bright = max(int(self.saved.get("bright") or 120), 1)
        show_bright = max(user_bright, MIN_BRIGHT)     # a dim head would hide the choreography
        self.c.publish(ACTIVE, "1", retain=True)
        if self.saved.get("color", 0) != 0:
            self.set_head("color", 0)                 # BASE: the head follows the RGB palette
        mpv = Mpv(sock)
        ecrans = Ecrans(self, data.get("ecrans"))
        horloge = HorlogeMusicale(self, data.get("tempo") if data.get("ecrans") else None)
        with self.lock:
            active = (self.presets or {}).get("active_preset")
            preset = next((p for p in (self.presets or {}).get("presets", []) if p.get("name") == active), None)
            before = (self.shown, preset)
        head = data["head"] if "head" in data else data.get("tete", [])
        dur = data.get("duration_ms") or data.get("duree_ms")
        hi, last_t, last_wall, lost_since, started = 0, -1.0, 0.0, None, False
        cur_effect = self.saved.get("effect", 0)
        cur_face = self.saved.get("face")
        try:
            while not self.stop_flag.is_set():
                pos = mpv.time_pos()
                if pos is None:
                    lost_since = lost_since or time.time()
                    if time.time() - lost_since > 5:
                        break                        # mpv gone
                    time.sleep(0.1)
                    continue
                lost_since = None
                t = pos * 1000
                now = time.time()
                # start, or a jump in the video (seek): set the head straight to the state of that moment
                # (last face / effect / palette / brightness before it) instead of replaying what came before
                jump = last_t >= 0 and abs(t - (last_t + (now - last_wall) * 1000)) > 1000
                if last_t < 0 or jump:
                    tt = t + HEAD_LEAD * 1000
                    state = {}
                    hi = 0
                    while hi < len(head) and head[hi][0] <= tt:
                        state[head[hi][1]] = head[hi][2]
                        hi += 1
                    for p, v in state.items():
                        cur_effect, cur_face = self.apply(p, v, show_bright, cur_effect, cur_face)
                    if not started:
                        strips.start(t + AVANCE_MS if mode == "spectacle" else t)
                        ecrans.start(t)
                        started = True
                    else:
                        strips.seek(t + AVANCE_MS if mode == "spectacle" else t)
                        ecrans.seek(t)
                    horloge.tick(t, now, force=True)
                last_t, last_wall = t, now
                if t > dur:
                    break
                strips.tick(t)
                ecrans.tick(t)
                horloge.tick(t, now)
                while hi < len(head) and head[hi][0] <= t + HEAD_LEAD * 1000:
                    _, p, v = head[hi]
                    hi += 1
                    cur_effect, cur_face = self.apply(p, v, show_bright, cur_effect, cur_face)
                time.sleep(0.04)
        finally:
            mpv.close()
            strips.stop()
            horloge.stop()
            ecrans.restore(before)
            sv = self.saved or {}
            self.set_head("effect", sv.get("effect", 0) or 0)
            if sv.get("face") is not None:
                self.set_head("face", sv.get("face"))
            self.set_head("bright", user_bright)
            if sv.get("color", 0) != 0:
                self.set_head("color", sv.get("color"))
            self.c.publish(ACTIVE, "0", retain=True)
            print(f"[Choreo] {name}: done", flush=True)
            with self.lock:
                self.thread = None

    # ---------------------------------------------------------------- rave
    def config_uniforms(self, shader):
        """an animation's uniforms in config.yaml (read once per rave)"""
        if self._config is None:
            try:
                import yaml
                with open(CONFIG, encoding="utf-8") as f:
                    self._config = (yaml.safe_load(f) or {}).get("animations") or {}
            except Exception as e:
                print(f"[Choreo] config.yaml unreadable: {e}", flush=True)
                self._config = {}
        return (self._config.get(shader) or {}).get("uniforms") or {}

    def alerte(self):
        """one short line for the wearer, only when something needs attention (else None)"""
        out = []
        m = self.metrics.get(METRICS) or {}
        if m.get("temperature", 0) >= ALERTE_PI_C:
            out.append(f"Pi {m['temperature']:.0f}C")
        fl = m.get("throttle_flags") or {}
        if fl.get("under_voltage_now"):
            out.append("Pi tension!")
        elif 0 < (m.get("cpu_freq_mhz") or 0) < ALERTE_MHZ:
            out.append(f"Pi lent {m['cpu_freq_mhz']}MHz")
        s = self.metrics.get(ESP_SENSORS) or {}
        if s.get("temperature", 0) >= ALERTE_TETE_C:
            out.append(f"tete {s['temperature']:.0f}C")
        f = (self.metrics.get(PERF) or {}).get("fps")
        if f is not None and f < ALERTE_IPS:
            out.append(f"ecrans {f:.0f}ips")
        return " ".join(out) or None

    def rave_mode(self, on):
        if on and self.rave_thread is None:
            self.stop()                              # a choreography playing stops
            with self.lock:
                self.want = None
            self.rave_stop.clear()
            self.rave_thread = threading.Thread(target=self.run_rave, daemon=True)
            self.rave_thread.start()
        elif not on and self.rave_thread is not None:
            self.rave_stop.set()
        elif not on:
            self.c.publish(RAVE_STATE, "off", retain=True)   # not in rave: say so (a stale "on" would keep the
                                                             # gamepad sending everything to the rave)

    def run_rave(self):
        try:
            banque = rave_scenes.charge(RAVE_BANK, log=lambda t: print(f"[Choreo] {t}", flush=True))   # compiled files only
        except Exception as e:
            print(f"[Choreo] rave: no bank ({RAVE_BANK}): {e}", flush=True)
            self.c.publish(RAVE_STATE, "off", retain=True)
            self.rave_thread = None
            return
        if not self.esp_knows_spectacle():
            print("[Choreo] rave: the ESP32 does not answer in spectacle mode", flush=True)
        print("[Choreo] rave: on", flush=True)
        self.c.publish(RAVE_STATE, "on", retain=True)
        self.started_at = time.time()
        with self.lock:
            self.saved = dict(self.status)
            active = (self.presets or {}).get("active_preset")
            preset = next((p for p in (self.presets or {}).get("presets", []) if p.get("name") == active), None)
            before = (self.shown, preset)
        fan_before = dict(self.fancurve or {})
        user_bright = max(int(self.saved.get("bright") or 120), 1)
        self.c.publish(ACTIVE, "1", retain=True)
        if self.saved.get("color", 0) != 0:
            self.set_head("color", 0)
        self.set_head("bright", max(user_bright, MIN_BRIGHT))
        self.c.publish("protogen/visor/esp/set/fan", "100")
        while not self.rave_inputs.empty():
            self.rave_inputs.get_nowait()
        r = Rave(self, banque)
        self.rave = r
        try:
            r.demarre()
            while not self.rave_stop.is_set():
                while not self.rave_inputs.empty():
                    b, v = self.rave_inputs.get_nowait()
                    r.entree(b, v)
                r.tick()
                time.sleep(0.02)
        except Exception as e:
            import traceback
            traceback.print_exc()
            print(f"[Choreo] rave stopped by an error: {e}", flush=True)
        finally:
            self.rave = None
            r.arrete()
            Ecrans(self, [[0, {}]]).restore(before)
            sv = self.saved or {}
            self.set_head("effect", sv.get("effect", 0) or 0)
            if sv.get("face") is not None:
                self.set_head("face", sv.get("face"))
            self.set_head("bright", user_bright)
            self.set_head("color", sv.get("color", 0) or 0)      # key time may have left RAINBOW
            if fan_before.get("mode") == "auto" or not fan_before:
                self.c.publish("protogen/visor/esp/set/fanmode", "auto")
            self.c.publish(ACTIVE, "0", retain=True)
            self.c.publish(RAVE_STATE, "off", retain=True)
            print("[Choreo] rave: off", flush=True)
            self.rave_thread = None

    def main(self):
        self.c.connect("localhost", 1883)
        self.c.loop_forever()


if __name__ == "__main__":
    Player().main()
