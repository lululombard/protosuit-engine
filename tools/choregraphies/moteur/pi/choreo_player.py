#!/usr/bin/env python3
"""Choreography player (2026-12-02): while a video plays, the head and the LED strips follow its choreography.

When the launcher starts a video X.mp4 and assets/video/X.choreo.json exists (made on the PC by
compile_choreo.py from an osu! beatmap), this service follows mpv's playback position (mpv IPC socket,
--input-ipc-server=/tmp/mpv-video.sock in video_launcher.py) and sends:
  - strips: the ESP32 scene mode, protogen/visor/esp/set/scene "1,<A>,<B>,<glitch>,<host>,<event>[,<arch>,
    <left ear>,<right ear>,<left fin>,<right fin>]" (zone brightnesses since 2026-12-03; the
    espbridge keeps only the latest packet, ~12 per second reach the ESP32), "0" at the end
  - head: protogen/visor/teensy/palette "front,back,mid" (head colour set to BASE during the video),
    protogen/visor/teensy/menu/set face (expressions), effect (GLITCHX, waves, blur...) and bright (relative to
    the user's brightness, at least CHOREO_MIN_BRIGHT so a dim head does not hide the choreography)
  - protogen/fins/choreo/active "1" / "0": the palette manager pauses its resends meanwhile and lays the
    preset's palette back afterwards
At the end (video stopped or finished) the head's face, colour, effect and brightness are restored.
Events are sent a little ahead (STRIP_LEAD / HEAD_LEAD) to make up for the way to the ESP32 / Teensy.
Seeking works (the position is read again every 40 ms).

Run: ~/protosuit-engine/env/bin/python3 choreo_player.py   (service: protosuit-choreo.service)
"""
import json
import os
import socket
import threading
import time

import paho.mqtt.client as mqtt

VIDEO_DIR = os.path.expanduser("~/protosuit-engine/assets/video")
SOCK = "/tmp/mpv-video.sock"
SCENE = "protogen/visor/esp/set/scene"
HEAD_PAL = "protogen/visor/teensy/palette"
TEENSY_SET = "protogen/visor/teensy/menu/set"
ACTIVE = "protogen/fins/choreo/active"
VIDEO_STATUS = "protogen/fins/launcher/status/video"
MENU_STATUS = "protogen/visor/teensy/menu/status/"
STRIP_LEAD = float(os.environ.get("CHOREO_STRIP_LEAD", "0.10"))   # s
HEAD_LEAD = float(os.environ.get("CHOREO_HEAD_LEAD", "0.15"))     # s
MIN_BRIGHT = int(os.environ.get("CHOREO_MIN_BRIGHT", "90"))       # brightness floor during a choreography (0..254)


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

    # ---------------------------------------------------------------- MQTT
    def on_connect(self, c, u, f, rc):
        c.subscribe(VIDEO_STATUS)
        for p in ("bright", "effect", "color", "face"):
            c.subscribe(MENU_STATUS + p)

    def on_message(self, c, u, m):
        try:
            payload = m.payload.decode()
            if m.topic == VIDEO_STATUS:
                playing = (json.loads(payload) or {}).get("playing")
                self.on_video(playing)
            elif m.topic.startswith(MENU_STATUS):
                p = m.topic[len(MENU_STATUS):]
                v = json.loads(payload).get("value")
                with self.lock:
                    if self.thread is None:          # only the user's own values, not ours
                        self.status[p] = v
        except Exception as e:
            print(f"[Choreo] {e}", flush=True)

    def set_head(self, param, value):
        self.c.publish(TEENSY_SET, json.dumps({"param": param, "value": value}))

    # ---------------------------------------------------------------- play / stop
    def on_video(self, playing):
        with self.lock:
            same = playing == self.want
            self.want = playing
        if same:
            return
        self.stop()
        if not playing:
            return
        path = os.path.join(VIDEO_DIR, os.path.splitext(playing)[0] + ".choreo.json")
        if not os.path.exists(path):
            print(f"[Choreo] {playing}: no choreography", flush=True)
            return
        data = json.load(open(path))
        self.stop_flag.clear()
        self.thread = threading.Thread(target=self.run, args=(playing, data), daemon=True)
        self.thread.start()

    def stop(self):
        t = self.thread
        if t is None:
            return
        self.stop_flag.set()
        t.join(timeout=2)

    def apply(self, p, v, show_bright, cur_effect, cur_face):
        """send one head event; returns the (effect, face) now shown"""
        if p == "palette":
            self.c.publish(HEAD_PAL, v)
        elif p == "bright":
            self.set_head("bright", max(1, int(round(show_bright * float(v)))))
        elif p == "effect" and v != cur_effect:
            self.set_head("effect", int(v))
            cur_effect = v
        elif p == "face" and v != cur_face:
            self.set_head("face", int(v))
            cur_face = v
        return cur_effect, cur_face

    def run(self, name, data):
        print(f"[Choreo] {name}: playing {data.get('source')}", flush=True)
        with self.lock:
            self.saved = dict(self.status)
        user_bright = max(int(self.saved.get("bright") or 120), 1)
        show_bright = max(user_bright, MIN_BRIGHT)     # a dim head would hide the choreography
        self.c.publish(ACTIVE, "1", retain=True)
        if self.saved.get("color", 0) != 0:
            self.set_head("color", 0)                 # BASE: the head follows the RGB palette
        mpv = Mpv(SOCK)
        strips, head = data["strips"], data["head"]
        fps, dur = data["fps"], data["duration_ms"]
        hi, last_frame, last_t, last_wall, lost_since = 0, None, -1.0, 0.0, None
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
                if last_t < 0 or abs(t - (last_t + (now - last_wall) * 1000)) > 1000:
                    tt = t + HEAD_LEAD * 1000
                    state = {}
                    hi = 0
                    while hi < len(head) and head[hi][0] <= tt:
                        state[head[hi][1]] = head[hi][2]
                        hi += 1
                    for p, v in state.items():
                        cur_effect, cur_face = self.apply(p, v, show_bright, cur_effect, cur_face)
                last_t, last_wall = t, now
                if t > dur:
                    break
                k = min(int((t + STRIP_LEAD * 1000) / 1000 * fps), len(strips) - 1)
                fr = strips[k]
                pkt = "1," + ",".join(str(x) for x in fr[1:])     # + 5 zone brightnesses in staged songs
                if pkt != last_frame:
                    self.c.publish(SCENE, pkt)
                    last_frame = pkt
                while hi < len(head) and head[hi][0] <= t + HEAD_LEAD * 1000:
                    _, p, v = head[hi]
                    hi += 1
                    cur_effect, cur_face = self.apply(p, v, show_bright, cur_effect, cur_face)
                time.sleep(0.04)
        finally:
            mpv.close()
            self.c.publish(SCENE, "0")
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

    def main(self):
        self.c.connect("localhost", 1883)
        self.c.loop_forever()


if __name__ == "__main__":
    Player().main()
