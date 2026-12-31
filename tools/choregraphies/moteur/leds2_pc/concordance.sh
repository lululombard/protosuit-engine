#!/bin/bash
# Vérifie que le moteur LED v2 en JavaScript (aperçu, éditeur) et en C++ (ESP32) dessinent la même chose, et que
# le décodage / réencodage des marques est exact (2026-12-05).
#   ./concordance.sh [graine] [nb_hasard]
set -e
ICI="$(cd "$(dirname "$0")" && pwd)"
TMP="${TMPDIR:-/tmp}/concordance-leds2"
mkdir -p "$TMP"
make -s -C "$ICI"
python3 "$ICI/../../leds2/gen.py" --verifie
python3 "$ICI/essais.py" "$TMP/essai" "${1:-1}" "${2:-400}"
"$ICI/leds2-pc" retour "$TMP/essai.bin"
"$ICI/leds2-pc" rend "$TMP/essai.bin" 0 72000 37 "$TMP/cpp.rgb" 461.538 120
node "$ICI/concordance.js" "$TMP/essai.json" "$TMP/cpp.rgb" 0 72000 37 461.538 120
