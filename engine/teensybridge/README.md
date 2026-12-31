# TeensyBridge

Relays the Teensy 4.0's USB serial output to MQTT. Exists because the direct
Teensy<->ESP32 UART link (Serial4, on the Teensy TX side) is physically
broken, so boop state can no longer reach the ESP32 that way. The Teensy
already prints `BOOPED=0`/`BOOPED=1` over its USB port on every state
change; this service reads that and publishes it to MQTT, and `espbridge`
forwards it on to the ESP32 over the (working) Pi<->ESP32 link.

Read-only: this bridge never writes to the Teensy.

## Serial Protocol

Teensy -> Pi (USB CDC, `/dev/ttyACM0` by default): `BOOPED=0\n` / `BOOPED=1\n`

## MQTT Topics

### Publishes
- `protogen/visor/teensy/status/booped` - `"0"` or `"1"` (retained)
- `protogen/visor/teensy/status/usb_alive` - Teensy USB connection status (retained)

## Configuration

Reads from `config.yaml` section: `teensy` (serial_port, baud_rate, usb_vid_pid).

The configured `serial_port` is tried first; if it doesn't exist, the bridge
scans connected USB devices for `usb_vid_pid` (default `16c0:0483`, the
Teensyduino serial VID:PID) and uses whatever port it enumerates as. This is
needed because the Teensy<->Pi USB cable is physically two spliced cables
that can be noisy and drop the connection, causing the device to
disappear/reappear (potentially under a different `/dev/ttyACM*` name) —
replugging the Teensy is a normal recovery step.

Supports `--port`, `--baud`, `--vid-pid` CLI arguments.

## Dependencies

- paho-mqtt, pyserial

## Running Standalone

```bash
cd /home/proto/protosuit-engine
PYTHONPATH=engine env/bin/python engine/teensybridge/teensybridge.py
```
