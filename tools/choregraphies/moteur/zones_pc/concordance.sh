#!/bin/bash
# Vérifie que le moteur JavaScript (aperçu, éditeur) et le moteur C++ (ESP32) dessinent la même chose (2026-12-03).
#   ./concordance.sh                  spectacle d'essai (toutes les courbes, OKLab, fondus enchaînés, mélanges)
#   ./concordance.sh <spectacle.json>  un spectacle donné (premières 60 s)
set -e
ICI="$(cd "$(dirname "$0")" && pwd)"
TMP="${TMPDIR:-/tmp}/concordance-zones"
mkdir -p "$TMP"
make -s -C "$ICI"
python3 "$ICI/../catalogue.py" --verifie
SP="$1"
if [ -z "$SP" ]; then
    SP="$TMP/essai.spectacle.json"
    python3 - "$SP" <<'EOF'
import json, sys
M = []
def m(**k): M.append(k)
# fond code, puis toutes les courbes de couleur, en RVB et en OKLab, en perçu, avec délai
m(t=0, so=31, ca=0, ef=1, A="ff0000", B="0000ff")
for i, cb in enumerate([0, 1, 2, 3, 4, 5, 16, 17, 32, 37, 48]):
    t = 500 + i * 900
    m(t=t, so=31, ca=0, A=["00ff40", "ff00c0", "2050ff"][i % 3], cb=cb, du=700, de=100 if i % 2 else 0)
    m(t=t + 50, so=1 << (i % 5), ca=7, i=[30, 255, 120][i % 3], cb=cb, du=600)
# fondus enchaînés entre effets, paramètres qui glissent, glitch qui apparaît et disparaît
m(t=11000, so=31, ca=0, ef=2, pa={"0": 6, "1": 90}, du=1200, cb=1)
m(t=13000, so=31, ca=1, ef=3, pa={"0": 220}, A="ffffff", du=800)
m(t=14000, so=31, ca=1, pa={"0": 20}, du=1500, cb=5)
m(t=16000, so=6, ca=0, ef=1, pa={"0": 128}, du=1000)
m(t=16500, so=31, ca=0, pa={"0": 255, "1": 200}, du=2000)
# calques et mélanges
m(t=18000, so=31, ca=2, ef=1, A="303000", B="303000", me=1, du=500)
m(t=19000, so=31, ca=2, me=2, i=200)
m(t=20000, so=31, ca=2, me=3, A="80ff80", B="80ff80")
m(t=21000, so=31, ca=2, ef=0, du=900)
m(t=22000, so=31, ca=0, ef=0, du=1500, cb=37)
m(t=24000, so=31, ca=0, ef=9, A="ffaa00")          # effet inconnu : dessiné comme « code »
M.sort(key=lambda x: x["t"])
json.dump({"version": 1, "marques": M}, open(sys.argv[1], "w"))
EOF
    FIN=26000
else
    FIN=60000
fi
python3 "$ICI/../spectacle.py" binaire "$SP" "$TMP/marques.bin"
"$ICI/zones-pc" rend "$TMP/marques.bin" 0 $FIN 37 "$TMP/cpp.rgb"
node "$ICI/concordance.js" "$SP" "$TMP/cpp.rgb" 0 $FIN 37
