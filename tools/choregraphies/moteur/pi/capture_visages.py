#!/usr/bin/env python3
"""Sur le Pi (protosuit-teensybridge arrêté) : capture les deux panneaux du visage pour chaque expression, via les
commandes USB PIXDUMP (caméra 0) et PIXDUMP1 (caméra 1). Palette blanche (gestionnaire de palette en pause),
effet NONE. Pour chaque expression, 3 captures, la plus allumée gardée (évite un clignement).
    capture_visages.py sortie.json"""
import json, subprocess, sys, time
import serial

def mqtt(topic, payload, retain=False):
    subprocess.run(["mosquitto_pub", "-t", topic, "-m", payload] + (["-r"] if retain else []), check=True)

def menu(p, v):
    mqtt("protogen/visor/teensy/menu/set", json.dumps({"param": p, "value": v}))

def dump(s, cam):
    s.reset_input_buffer(); s.write(b"PIXDUMP1\n" if cam else b"PIXDUMP\n")
    pix, t0, started = [], time.time(), False
    while time.time() - t0 < 2:
        line = s.readline().decode(errors="ignore").strip()
        if line.startswith("PIXSTART"): started, pix = True, []
        elif started and line.startswith("P:"):
            h = line[2:]; pix += [h[j:j + 6] for j in range(0, len(h) - 5, 6)]
        elif started and line == "PIXEND": break
    return pix

def lit(p):
    return sum(1 for c in p if max(int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16)) > 8)

out_path = sys.argv[1]
s = serial.Serial("/dev/ttyACM0", 115200, timeout=0.3); time.sleep(0.5)
for _ in range(2): dump(s, 0)
mqtt("protogen/fins/choreo/active", "1", retain=True)       # le gestionnaire de palette se met en pause
menu("effect", 0); menu("color", 0)
mqtt("protogen/visor/teensy/palette", "ffffff,ffffff,ffffff")
out = {"_palette": "ffffff,ffffff,ffffff", "_date": time.strftime("%Y-%m-%d %H:%M")}
try:
    for f in range(13):
        menu("face", f); time.sleep(1.6)
        best = None
        for _ in range(3):
            c0, c1 = dump(s, 0), dump(s, 1)
            if len(c0) == 571 and len(c1) == 571 and (best is None or lit(c0) + lit(c1) > best[2]):
                best = (c0, c1, lit(c0) + lit(c1))
            time.sleep(0.25)
        if best:
            out[str(f)] = {"cam0": best[0], "cam1": best[1]}
            print(f"face {f}: {best[2]} pixels allumés", flush=True)
finally:
    menu("face", 0)
    mqtt("protogen/fins/choreo/active", "0", retain=True)     # le gestionnaire remet la palette du preset
json.dump(out, open(out_path, "w"))
