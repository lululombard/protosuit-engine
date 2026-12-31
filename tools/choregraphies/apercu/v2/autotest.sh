#!/bin/bash
# Essais de l'éditeur v2 : mise.js sous node, puis l'éditeur dans un Chromium sans tête (gestes simulés, tout
# annulé, rien enregistré). Il faut le serveur de l'aperçu : python3 apercu/serveur.py [port]
#   apercu/v2/autotest.sh [port] [morceau]       (capture : /tmp/editeur-v2.png)
set -e
ICI="$(cd "$(dirname "$0")" && pwd)"
PORT="${1:-8765}"; M="${2:-forever-mp3}"
node "$ICI/essai_mise.js"
CH="${CHROME:-$(ls -d ~/.cache/ms-playwright/chromium-*/chrome-linux*/chrome 2>/dev/null | head -1)}"
[ -x "$CH" ] || CH="$(command -v chromium || command -v chromium-browser || command -v google-chrome)"
URL="http://localhost:$PORT/v2/?m=$M&autotest&propre"
R=$(timeout 120 "$CH" --headless=new --no-sandbox --disable-gpu --window-size=1600,1000 --virtual-time-budget=30000 \
    --dump-dom "$URL" 2>/dev/null | grep -o 'data-autotest="[^"]*"' | sed 's/^data-autotest="//; s/"$//; s/&quot;/"/g')
[ -n "$R" ] || { echo "pas de résultat (la page a-t-elle chargé ? serveur sur $PORT ?)"; exit 1; }
echo "$R" | python3 -c "
import json, sys
r = json.load(sys.stdin)
for okk, quoi in r['res']: print(('ok    ' if okk else 'ÉCHEC ') + quoi)
print(f\"éditeur v2 : {len(r['res']) - r['echecs']}/{len(r['res'])} vérifications passées\")
sys.exit(1 if r['echecs'] else 0)"
# les écrans : chaque animation du catalogue compilée et dessinée en WebGL2 (rendu logiciel)
E=$(timeout 200 "$CH" --headless=new --no-sandbox --use-angle=swiftshader --enable-unsafe-swiftshader --virtual-time-budget=120000 \
    --dump-dom "http://localhost:$PORT/v2/essai_ecrans.html" 2>/dev/null | grep -o 'data-essai="[^"]*"' | sed 's/^data-essai="//; s/"$//; s/&quot;/"/g')
echo "$E" | python3 -c "
import json, sys
r = json.load(sys.stdin)
mauvais = {k: v for k, v in r.items() if not v.startswith('ok')}
for k, v in mauvais.items(): print('ÉCHEC écran', k, ':', v[:200])
print(f'écrans : {len(r) - len(mauvais)}/{len(r)} animations et transitions compilées et dessinées')
sys.exit(1 if mauvais or not r else 0)"
timeout 120 "$CH" --headless=new --no-sandbox --disable-gpu --run-all-compositor-stages-before-draw --window-size=1600,1000 \
    --virtual-time-budget=8000 --screenshot=/tmp/editeur-v2.png "http://localhost:$PORT/v2/?m=$M" >/dev/null 2>&1 || true
