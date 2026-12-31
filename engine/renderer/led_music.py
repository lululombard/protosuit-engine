"""LED music mode: summarises the microphone for the ESP32 LED strips (2026-11-30).

Works on the RAW samples (last 1024, 23 ms), not on the shaders' FFT texture (smoothed, normalised per band,
made to look nice on screen, too slow and too flat for lights): 16 log bands 40 Hz - 8 kHz in dB, each with
a slowly adapting floor (room noise) and ceiling (loudest recently), so quiet passages stay low and drops
go up; kicks / snares are +4 dB jumps in the bass / upper mids.

~30 times per second, while the animation on screen is a "music" one (config.yaml `led_scenes`), publishes
protogen/visor/esp/set/music = "1,<lo>,<hi>,<kick>,<snare>,<16 spectrum bands as 32 hex chars>"
(values 0..255). The ESP32 renders the zones itself (fins = VU meters, arch = spectrum, ears = kick /
snare glow) and goes back to its normal display when the packets stop. "0" is sent once when leaving.
On a music animation the packets never stop: in silence the ESP32 shows a soft idle glow, so the mode is
visible as soon as the animation is chosen. Status every second on protogen/fins/renderer/status/led_music.

Stage light (boop sensor, protogen/visor/teensy/status/light, 10 readings per second): a flash of the
stage lights counts as a beat (kick), the light level pushes the fins and the arch, and the strips take
the colour of the light (hue sent in the packet). With a small microphone, the lights of the venue are often
the best image of the music. The mode also stays on while the light moves, even if the mic hears nothing.

config.yaml:
  led_scenes:
    light: {beats: true, level: true, hue: true}   # use the stage light (all on by default)
    enabled: true
    music_loops: [musique, hex_musique]      # transition_graph loops whose members are "music"
    music_shaders: [retrowave]               # extra animations
"""
import threading
import time

import numpy as np

TOPIC = "protogen/visor/esp/set/music"
STATUS_TOPIC = "protogen/fins/renderer/status/led_music"


class LedMusicPublisher:
    RATE_HZ = 30.0

    def __init__(self, renderer):
        self.r = renderer
        self._thread = None
        self._running = False
        self._was_active = False
        self._bass_avg = 0.0
        self._mid_avg = 0.0
        self._last_kick = 0.0
        self._last_snare = 0.0
        self._prev_bass = 0.0
        self._prev_mid = 0.0
        self._last_sound = 0.0                        # last time there was real sound
        # stage light (boop sensor)
        self._light_lvl = 0.0                         # latest brightness 0..1
        self._light_avg = 0.0                         # slow average
        self._light_env = 0.0                         # flash envelope 0..1
        self._light_flash = False                     # a flash since the last packet
        self._last_flash = 0.0
        self._light_hue = None                        # 0..255
        self._last_light_move = 0.0
        self._last_status = 0.0
        # raw-audio analysis (dB): per band a slowly adapting floor (room noise) and ceiling (loudest recently)
        self._db_floor = None
        self._db_ceil = None
        self._db_fast = None                          # short average, for onsets
        self._window = np.hanning(1024).astype(np.float32)
        freqs = np.fft.rfftfreq(1024, 1.0 / 44100.0)
        edges = np.geomspace(40.0, 8000.0, 17)        # 16 log-spaced bands, 40 Hz .. 8 kHz
        self._band_bins = [np.where((freqs >= edges[k]) & (freqs < edges[k + 1]))[0] for k in range(16)]
        self._band_bins = [b if len(b) else np.array([int(np.argmin(abs(freqs - edges[k])))]) for k, b in enumerate(self._band_bins)]
        self.last_levels = (0.0, 0.0)                 # (lo, hi) after gain, for the status

    def start(self):
        self._running = True
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()

    def stop(self):
        self._running = False

    # ---------------------------------------------------------------- stage light
    def on_light(self, payload):
        try:
            r, g, b = (int(v) for v in payload.split(","))
        except ValueError:
            return
        lvl = (r + g + b) / (3.0 * 255.0)
        now = time.time()
        # a flash: clearly brighter than the recent average, rising
        if lvl > self._light_avg * 1.3 + 0.02 and lvl > self._light_lvl and now - self._last_flash > 0.15:
            self._light_flash = True
            self._last_flash = now
            self._light_env = 1.0
        if abs(lvl - self._light_avg) > 0.015:
            self._last_light_move = now
        self._light_avg += (lvl - self._light_avg) * 0.15
        self._light_lvl = lvl
        # colour of the light (only meaningful when it is not too dark / not grey)
        mx, mn = max(r, g, b), min(r, g, b)
        if mx > 25 and mx - mn > 0.25 * mx:
            import colorsys
            h = colorsys.rgb_to_hsv(r / 255.0, g / 255.0, b / 255.0)[0] * 255.0
            if self._light_hue is None:
                self._light_hue = h
            else:                                     # ease towards it, the short way round the wheel
                d = ((h - self._light_hue + 128.0) % 256.0) - 128.0
                self._light_hue = (self._light_hue + d * 0.3) % 256.0

    def _light_cfg(self):
        ls = self.r.config_loader.config.get("led_scenes") or {}
        lc = ls.get("light") or {}
        return lc.get("beats", True), lc.get("level", True), lc.get("hue", True)

    # ---------------------------------------------------------------- which animations are "music"
    def _is_music(self, name):
        cfg = self.r.config_loader.config
        ls = cfg.get("led_scenes") or {}
        if not ls.get("enabled", False) or not name:
            return False
        if name in (ls.get("music_shaders") or []):
            return True
        loops = (cfg.get("transition_graph") or {}).get("loops") or {}
        for loop in ls.get("music_loops") or []:
            if name in ((loops.get(loop) or {}).get("members") or []):
                return True
        return False

    def _current(self):
        st = self.r.shaders.get("right") or {}
        return st.get("target_name") or st.get("current_name")

    # ---------------------------------------------------------------- audio summary
    def _raw_window(self):
        """The last 1024 microphone samples (23 ms), oldest first."""
        ac = self.r.audio_capture
        with ac._buffer_lock:
            return np.roll(ac._ring_buffer, -ac._buffer_pos).copy()

    def _packet(self, _fft=None):
        x = self._raw_window()
        spec = np.abs(np.fft.rfft(x * self._window)) ** 2
        e = np.array([spec[b].mean() for b in self._band_bins], dtype=np.float64)
        db_raw = 10.0 * np.log10(e + 1e-12)           # 16 band energies in dB
        tot_raw = 10.0 * np.log10(e.sum() + 1e-12)
        if self._db_floor is None:
            self._db_floor = db_raw.copy()
            self._db_ceil = db_raw + 25.0
            self._db_fast = db_raw.copy()
            self._db_s = db_raw.copy()
            self._tot_floor = tot_raw
        # a little smoothing (~3 windows): a small mic's noise jumps by several dB from one 23 ms window to the next
        self._db_s += (db_raw - self._db_s) * 0.5
        db = self._db_s
        # floor: follows quieter values quickly, creeps up slowly (room noise);
        # ceiling: jumps to louder values, falls ~1.5 dB/s, never closer than 22 dB above the floor
        self._db_floor = np.where(db < self._db_floor, self._db_floor + (db - self._db_floor) * 0.2, self._db_floor + 0.02)
        self._db_ceil = np.maximum(np.maximum(db, self._db_ceil - 0.05), self._db_floor + 22.0)
        MARGIN = 10.0                                 # dB above the room noise before anything moves
        lvl = np.clip((db - self._db_floor - MARGIN) / (self._db_ceil - self._db_floor - MARGIN), 0.0, 1.0)
        # global silence gate: the whole spectrum close to the room noise -> nothing moves
        self._tot_floor = self._tot_floor + (tot_raw - self._tot_floor) * 0.2 if tot_raw < self._tot_floor else self._tot_floor + 0.02
        if tot_raw < self._tot_floor + 8.0:
            lvl = lvl * 0.0
        # onsets: energy clearly above its short average (+4 dB), in the bass (kick) / upper mids (snare)
        rise = db_raw - self._db_fast
        self._db_fast += (db_raw - self._db_fast) * 0.35
        now = time.time()
        bass_rise, bass_lvl = rise[0:4].mean(), lvl[0:4].mean()
        mid_rise, mid_lvl = rise[8:12].mean(), lvl[8:12].mean()
        kick = bass_rise > 4.0 and bass_lvl > 0.25 and now - self._last_kick > 0.15
        snare = mid_rise > 4.0 and mid_lvl > 0.25 and now - self._last_snare > 0.12
        if kick:
            self._last_kick = now
        if snare:
            self._last_snare = now
        lo = float(np.clip(lvl[0:8].mean() * 1.3, 0, 1))
        hi = float(np.clip(lvl[8:16].mean() * 1.3, 0, 1))
        spec = lvl
        # stage light: flashes are beats, the flash envelope pushes the fins and the arch
        beats, level, use_hue = self._light_cfg()
        self._light_env *= 0.82                       # ~30 packets/s: fades in ~0.3 s
        if beats and self._light_flash:
            kick = True
        self._light_flash = False
        if level:
            e = self._light_env
            lo = max(lo, e * 0.9)
            hi = max(hi, e * 0.7)
            spec = np.maximum(spec, e * np.linspace(0.9, 0.4, 16))
        hue = int(self._light_hue) if (use_hue and self._light_hue is not None) else -1
        self.last_levels = (lo, hi)
        sb = (spec * 255).astype(np.uint8)
        return f"1,{int(lo * 255)},{int(hi * 255)},{int(kick)},{int(snare)},{sb.tobytes().hex()},{hue}"

    def _loop(self):
        period = 1.0 / self.RATE_HZ
        while self._running:
            t0 = time.time()
            try:
                active = self._is_music(self._current()) and self.r.audio_capture.available
                client = getattr(self.r, "mqtt_client", None)
                if client is not None:
                    if active:
                        fft = None
                        # always on for a music animation: in silence the ESP32 shows its idle "music" glow
                        client.publish(TOPIC, self._packet(fft))
                    elif self._was_active:
                        client.publish(TOPIC, "0")
                self._was_active = active
                # once per second: what the mode sees (protogen/fins/renderer/status/led_music), to tune thresholds
                if client is not None and time.time() - self._last_status > 1.0:
                    self._last_status = time.time()
                    with self.r.audio_capture._lock:
                        m = float(self.r.audio_capture._fft_data.mean())
                    import json
                    client.publish(STATUS_TOPIC, json.dumps({
                        "active": bool(active), "shader": self._current(), "mic": round(m, 3),
                        "lo": round(self.last_levels[0], 2), "hi": round(self.last_levels[1], 2),
                        "light": round(self._light_lvl, 3), "light_avg": round(self._light_avg, 3),
                        "light_hue": None if self._light_hue is None else int(self._light_hue)}))
            except Exception as e:
                print(f"[LedMusic] {e}")
            time.sleep(max(0.0, period - (time.time() - t0)))
