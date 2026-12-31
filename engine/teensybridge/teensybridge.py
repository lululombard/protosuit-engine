"""
TeensyBridge - Relays Teensy USB serial state to MQTT

The Teensy 4.0 <-> ESP32 UART link (Serial4) is physically broken (Teensy TX
side), so the Teensy's boop state can no longer reach the ESP32 directly.
The Teensy also prints the same "BOOPED=0"/"BOOPED=1" line over its USB
serial port (used previously only for firmware uploads), which is wired to
the Pi. This service reads that port and republishes the state to MQTT so it
can be relayed to the ESP32 by espbridge over the (working) Pi<->ESP32 link.

Serial Protocol (Teensy -> Pi, USB CDC):
    BOOPED=0\n / BOOPED=1\n
    COLOR=r,g,b\n  (0-255 each, ambient color read off the APDS9960 every 0.1s)

MQTT Topics:
    Publishes:
        - protogen/visor/teensy/status/booped - "0" or "1" (retained)
        - protogen/visor/teensy/status/usb_alive - Teensy USB link status (retained)
        - protogen/visor/teensy/status/color - JSON {"r","g","b"} 0.0-1.0, vivid
          (hue only, saturation/value maxed out - see _vivid_color) (retained)
    Subscribes (to mask out the Teensy's own face LEDs bleeding into the
    color sensor reading, since they share a confined space):
        - protogen/visor/teensy/menu/status/hueF
        - protogen/visor/teensy/menu/status/hueB

Never writes to the Teensy's serial port itself - only reads.
"""

import colorsys
import json
import paho.mqtt.client as mqtt
import serial
import serial.tools.list_ports
import signal
import sys
import os
import time
from typing import Optional

# Add project root to path
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from config.loader import ConfigLoader

BOOP_TOPIC = "protogen/visor/teensy/status/booped"
ALIVE_TOPIC = "protogen/visor/teensy/status/usb_alive"
COLOR_TOPIC = "protogen/visor/teensy/status/color"
LIGHT_TOPIC = "protogen/visor/teensy/status/light"   # raw "r,g,b" 0-255, every reading
# The real current face, reported by the Teensy over USB ("FACE=n"), published on the same topic and in
# the same format as the ESP32 does (the Teensy->ESP32 UART is broken, so button changes never reached it).
FACE_TOPIC = "protogen/visor/teensy/menu/status/face"
FACE_LABELS = ["DEFAULT", "ANGRY", "DOUBT", "FROWN", "STANK", "SAD", "AUDIO1", "AUDIO2", "CROSS", "AUDIO3",
               "HEART", "SMUG", "XEYES"]

# Raw APDS9960 readings under normal ambient light are mostly washed-out
# grays - only treat a reading as a real color if it clears these, otherwise
# hue is meaningless noise and shouldn't be published. Kept low: the sensor
# sits behind a tinted visor (to stay hidden), so real readings are already
# dim - a strict floor here rejects legitimate color, not just noise.
COLOR_MIN_SATURATION = 0.06
COLOR_MIN_VALUE = 0.015

# The sensor shares a confined space with the Teensy's own face LEDs, so raw
# readings are biased by whatever color the face is currently showing (its
# BASE-mode wave blends between hueF and hueB, published retained as
# protogen/visor/teensy/menu/status/{hueF,hueB} - 0-254 on the same 0-255
# hue wheel as our readings). If the sensed hue is close to either, it's
# almost certainly the face bleeding through, not something external.
FACE_HUE_MASK_TOLERANCE = 1.0 / 12.0  # ~30 degrees

# Publishing on every 0.1s sample (even when the hue barely moved) floods
# the Pi->ESP32 serial link, which is throttled to protect the ESP32's small
# buffer - a growing backlog there is what caused the ESP32/Teensy multi-
# second lag (the renderer, subscribed directly to MQTT, has no such
# bottleneck and reacted instantly). Only publish on a real hue change.
COLOR_DEDUPE_TOLERANCE = 1.0 / 128.0  # ~2.8 degrees


def _hue_distance(a: float, b: float) -> float:
    d = abs(a - b) % 1.0
    return min(d, 1.0 - d)


def _vivid_color(r: int, g: int, b: int) -> tuple:
    """Extract hue from a raw 0-255 RGB reading - raw sensor data (no
    saturation/value/face-hue-mask filtering, that rejected real signal
    given how weak readings are behind the tinted visor). Only the hue is
    kept, reconstructed at full saturation/value for a clean color."""
    hue, saturation, value = colorsys.rgb_to_hsv(r / 255.0, g / 255.0, b / 255.0)
    return colorsys.hsv_to_rgb(hue, 1.0, 1.0)


class TeensyBridge:
    """
    Teensy USB Serial -> MQTT relay

    Read-only: the Teensy firmware does not expect anything back over this
    port, so this bridge only ever reads.
    """

    def __init__(self, serial_port: str = "/dev/ttyACM0", baud_rate: int = 115200, usb_vid_pid: str = "16c0:0483"):
        self.serial_port = serial_port
        self.baud_rate = baud_rate
        self.usb_vid_pid = usb_vid_pid.lower()
        self.serial: Optional[serial.Serial] = None
        self.mqtt_client: Optional[mqtt.Client] = None
        self.running = False

        self.teensy_connected = False
        self.last_booped: Optional[str] = None
        self.last_face: Optional[int] = None
        # Known Teensy face hues (0.0-1.0), from retained MQTT status - kept
        # around in case face-hue masking is re-enabled later, currently
        # unused (see _vivid_color).
        self.face_hues: dict = {"hueF": None, "hueB": None}
        self.last_published_hue: Optional[float] = None

        self.config_loader = ConfigLoader()

        print(f"[TeensyBridge] Initialized for {serial_port} @ {baud_rate} (VID:PID {usb_vid_pid})")

    def start(self):
        self.running = True
        self._init_mqtt()

        while self.running:
            try:
                if self.serial is None or not self.serial.is_open:
                    if self._init_serial():
                        self._set_connected(True)
                    else:
                        self._set_connected(False)
                        time.sleep(2)
                        continue

                self._read_loop()

            except serial.SerialException as e:
                print(f"[TeensyBridge] Serial error: {e}")
                self._close_serial()
                self._set_connected(False)
                time.sleep(2)
            except Exception as e:
                print(f"[TeensyBridge] Error in main loop: {e}")
                time.sleep(2)

        print("[TeensyBridge] Stopped")

    def stop(self):
        print("[TeensyBridge] Stopping...")
        self.running = False
        self._close_serial()
        if self.mqtt_client:
            self._set_connected(False)
            self.mqtt_client.loop_stop()
            self.mqtt_client.disconnect()

    def _find_port(self) -> Optional[str]:
        """Find the Teensy's serial port, preferring the configured path but
        falling back to scanning by USB VID:PID (survives replugging /
        device renumbering caused by the known flaky cable)."""
        if os.path.exists(self.serial_port):
            return self.serial_port

        for port in serial.tools.list_ports.comports():
            hwid = (port.hwid or "").lower()
            if self.usb_vid_pid in hwid:
                print(f"[TeensyBridge] {self.serial_port} not found, matched {port.device} by VID:PID")
                return port.device

        return None

    def _init_serial(self) -> bool:
        port = self._find_port()
        if not port:
            return False

        try:
            self.serial = serial.Serial(port=port, baudrate=self.baud_rate, timeout=0.5)
            print(f"[TeensyBridge] Serial connected to {port}")
            return True
        except serial.SerialException as e:
            print(f"[TeensyBridge] Failed to open {port}: {e}")
            self.serial = None
            return False

    def _close_serial(self):
        if self.serial and self.serial.is_open:
            self.serial.close()
        self.serial = None

    def _read_loop(self):
        buffer = ""
        while self.running and self.serial and self.serial.is_open:
            data = self.serial.read(self.serial.in_waiting or 1)
            if not data:
                continue

            buffer += data.decode("utf-8", errors="replace")
            while "\n" in buffer:
                line, buffer = buffer.split("\n", 1)
                self._process_line(line.strip())

    def _process_line(self, line: str):
        if line.startswith("BOOPED="):
            self._process_booped(line[len("BOOPED="):].strip())
        elif line.startswith("COLOR="):
            self._process_color(line[len("COLOR="):].strip())
        elif line.startswith("FACE="):
            self._process_face(line[len("FACE="):].strip())
        elif line and not line.startswith(("FPS:", "P:", "M:", "PIX", "MIC")):
            # anything else the Teensy says (boot messages, CrashReport...) goes to the journal
            print(f"[Teensy] {line}")

    def _process_face(self, value: str):
        try:
            face = int(value)
        except ValueError:
            return
        if face == self.last_face:
            return
        self.last_face = face
        label = FACE_LABELS[face] if 0 <= face < len(FACE_LABELS) else str(face)
        print(f"[TeensyBridge] FACE={face} ({label})")
        if self.mqtt_client:
            self.mqtt_client.publish(FACE_TOPIC, json.dumps({"value": face, "label": label}), retain=True)

    def _process_booped(self, value: str):
        if value not in ("0", "1"):
            return

        if value == self.last_booped:
            return
        self.last_booped = value

        print(f"[TeensyBridge] BOOPED={value}")
        if self.mqtt_client:
            self.mqtt_client.publish(BOOP_TOPIC, value, retain=True)

    def _process_color(self, value: str):
        parts = value.split(",")
        if len(parts) != 3:
            return
        try:
            r, g, b = (int(p) for p in parts)
        except ValueError:
            return

        # raw ambient light on every reading (10 per second), for the LED music mode: stage lights
        # flashing with the music are a better beat source than a small microphone
        # ON HOLD with the LED music mode:
        # if self.mqtt_client:
        #     self.mqtt_client.publish(LIGHT_TOPIC, f"{r},{g},{b}")

        vivid = _vivid_color(r, g, b)
        hue, _, _ = colorsys.rgb_to_hsv(*vivid)
        if self.last_published_hue is not None and _hue_distance(hue, self.last_published_hue) < COLOR_DEDUPE_TOLERANCE:
            return
        self.last_published_hue = hue

        print(f"[TeensyBridge] COLOR raw=({r},{g},{b}) vivid={vivid}")
        if self.mqtt_client:
            payload = json.dumps({k: round(v, 3) for k, v in zip("rgb", vivid)})
            self.mqtt_client.publish(COLOR_TOPIC, payload, retain=True)

    def _on_mqtt_message(self, client, userdata, msg):
        try:
            param = msg.topic.rsplit("/", 1)[-1]
            data = json.loads(msg.payload.decode("utf-8"))
            self.face_hues[param] = data["value"] / 255.0
        except Exception as e:
            print(f"[TeensyBridge] Error handling {msg.topic}: {e}")

    def _on_mqtt_connect(self, client, userdata, flags, reason_code, properties=None):
        client.subscribe("protogen/visor/teensy/menu/status/hueF")
        client.subscribe("protogen/visor/teensy/menu/status/hueB")

    def _init_mqtt(self):
        try:
            mqtt_config = self.config_loader.get_mqtt_config()

            self.mqtt_client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
            self.mqtt_client.on_connect = self._on_mqtt_connect
            self.mqtt_client.on_message = self._on_mqtt_message
            self.mqtt_client.connect(mqtt_config.broker, mqtt_config.port, mqtt_config.keepalive)
            self.mqtt_client.loop_start()

            print("[TeensyBridge] MQTT client initialized")
        except Exception as e:
            print(f"[TeensyBridge] MQTT error: {e}")

    def _set_connected(self, connected: bool):
        if connected == self.teensy_connected:
            return
        self.teensy_connected = connected
        if self.mqtt_client:
            self.mqtt_client.publish(ALIVE_TOPIC, "true" if connected else "false", retain=True)
        print(f"[TeensyBridge] Teensy USB {'connected' if connected else 'disconnected'}")


def main():
    import argparse

    config_loader = ConfigLoader()
    teensy_config = config_loader.get_teensy_config()

    parser = argparse.ArgumentParser(description="Teensy USB Serial Bridge")
    parser.add_argument("--port", default=teensy_config.serial_port, help=f"Serial port (default: {teensy_config.serial_port})")
    parser.add_argument("--baud", type=int, default=teensy_config.baud_rate, help=f"Baud rate (default: {teensy_config.baud_rate})")
    parser.add_argument("--vid-pid", default=teensy_config.usb_vid_pid, help=f"USB VID:PID fallback match (default: {teensy_config.usb_vid_pid})")
    args = parser.parse_args()

    bridge = TeensyBridge(serial_port=args.port, baud_rate=args.baud, usb_vid_pid=args.vid_pid)

    def signal_handler(sig, frame):
        bridge.stop()
        sys.exit(0)

    signal.signal(signal.SIGINT, signal_handler)
    signal.signal(signal.SIGTERM, signal_handler)

    bridge.start()


if __name__ == "__main__":
    main()
