"""espbridge: scene packets on time (2026-12-03). Run from ~/protosuit-engine/engine/espbridge."""
p = "espbridge.py"
s = open(p).read()
a = s.index("    def _serial_write_loop(self):")
b = s.index("                if self.serial and self.serial.is_open:", a)
new = '''    def _serial_write_loop(self):
        """Thread for writing to serial.
        Scene packets (stream) go out on time, every STREAM_GAP, even right after a command: the 50 ms pause
        after a command is for the ESP32 -> Teensy link, which stream packets do not use (2026-12-03: before,
        a pulse could arrive 0-130 ms late, by a varying amount, and the beat looked out of sync).
        Commands keep 50 ms between them. Status info (renderer performance...) waits while a scene plays."""
        STREAM_GAP = 0.04
        next_cmd = 0.0
        while self.running:
            try:
                now = time.time()
                is_stream = False
                topic = None
                with self.stream_lock:
                    if self.stream_latest and now - getattr(self, "_last_stream_t", 0.0) >= STREAM_GAP:
                        topic, payload = self.stream_latest.popitem()
                        is_stream = True
                if topic is None and now >= next_cmd:
                    try:
                        topic, payload = self.urgent_queue.get_nowait()
                    except Empty:
                        try:
                            topic, payload = self.mqtt_to_serial_queue.get_nowait()
                        except Empty:
                            scene_on = now - getattr(self, "_last_stream_t", 0.0) < 2.0
                            with self.stream_lock:
                                if self.info_latest and not scene_on:
                                    topic, payload = self.info_latest.popitem()
                if topic is None:
                    time.sleep(0.003)
                    continue
                if is_stream:
                    self._last_stream_t = now
                else:
                    next_cmd = now + 0.05

'''
s = s[:a] + new + s[b:]
a2 = '''                    self.serial.flush()  # Wait for write to complete
                    # Delay to let ESP32 process before next message (stream packets are tiny and quick)
                    time.sleep(0.004 if is_stream else 0.05)
'''
assert s.count(a2) == 1
s = s.replace(a2, '''                    self.serial.flush()  # Wait for write to complete
''')
open(p, "w").write(s)
print("patched")
