"""Patch the launcher / renderer for the choreography player (run from ~/protosuit-engine/engine)."""
p = "launcher/launchers/video_launcher.py"
s = open(p).read()
a = '                    "--really-quiet",\n'
if "--input-ipc-server" not in s:
    assert s.count(a) == 1
    s = s.replace(a, a + '                    "--input-ipc-server=/tmp/mpv-video.sock",  # playback position for the choreography player\n')
    open(p, "w").write(s)

p = "renderer/palette_manager.py"
s = open(p).read()
if "def on_choreo" not in s:
    a = "    def on_presets(self, payload):"
    s = s.replace(a, '''    def on_choreo(self, payload):
        """a choreography (choreo_player.py) drives the head and the strips while a video plays: stop
        resending the palette, and lay it back when the choreography ends"""
        playing = payload.strip() == "1"
        with self._lock:
            if self.paused and not playing:
                self.applied_for = object()       # re-apply the active preset's palette
            self.paused = playing

''' + a, 1)
    a2 = "        self.applied_for = object()       # preset the palette was last applied for\n"
    assert a2 in s
    s = s.replace(a2, a2 + "        self.paused = False               # a choreography is playing (choreo_player.py)\n")
    a3 = '''                with self._lock:
                    active = self.active
                    preset = self.presets.get(active)
'''
    assert a3 in s
    s = s.replace(a3, a3 + '''                    paused = self.paused
                if paused:
                    continue
''')
    open(p, "w").write(s)

p = "renderer/renderer.py"
s = open(p).read()
if "choreo/active" not in s:
    a = '        self.mqtt_client.subscribe("protogen/fins/launcher/status/presets")\n'
    assert s.count(a) == 1
    s = s.replace(a, a + '        self.mqtt_client.subscribe("protogen/fins/choreo/active")      # choreography playing: palette paused\n')
    a = '            elif topic == "protogen/fins/launcher/status/presets":'
    assert s.count(a) == 1
    s = s.replace(a, '''            elif topic == "protogen/fins/choreo/active":
                if getattr(self, "palette_manager", None):
                    self.palette_manager.on_choreo(payload)
''' + a)
    open(p, "w").write(s)
print("patched")
