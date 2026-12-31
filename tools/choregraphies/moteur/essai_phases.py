#!/usr/bin/env python3
"""Essai des réglages qui avancent avec le temps (2026-12-05) : rend chaque animation avec apercu/v2/essai_phases.html
(Chromium sans tête, shaders du dépôt) et compare à une référence.
    python3 moteur/essai_phases.py reference <ref.json>     avant de réécrire les shaders
    python3 moteur/essai_phases.py compare <ref.json>       après : les images doivent être les mêmes
Il faut le serveur de l'aperçu (python3 apercu/serveur.py 8765)."""
import base64, glob, json, os, re, subprocess, sys

def rend(port=8765, a=None):
    ch = (glob.glob(os.path.expanduser("~/.cache/ms-playwright/chromium-*/chrome-linux*/chrome")) or ["chromium"])[0]
    url = f"http://localhost:{port}/v2/essai_phases.html?depot" + (f"&a={a}" if a else "")
    out = subprocess.run([ch, "--headless=new", "--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
                          "--virtual-time-budget=600000", "--dump-dom", url], capture_output=True, text=True, timeout=900).stdout
    m = re.search(r'data-essai="([^"]*)"', out)
    if not m:
        sys.exit("pas de résultat (serveur ? Chromium ?)")
    return json.loads(m[1].replace("&quot;", '"').replace("&amp;", "&"))

def main():
    mode, ref = sys.argv[1], sys.argv[2]
    a = sys.argv[3] if len(sys.argv) > 3 else None
    r = rend(a=a)
    if mode == "reference":
        json.dump(r, open(ref, "w"))
        print(len(r), "images de référence ;", sum(1 for v in r.values() if v.startswith("ERREUR")), "erreurs")
        return
    R = json.load(open(ref))
    mauvais, bons = [], 0
    for k, v in sorted(r.items()):
        if k not in R:
            continue
        w = R[k]
        if v.startswith(("ERREUR", "vidéo")) or w.startswith(("ERREUR", "vidéo")):
            if v != w:
                mauvais.append((k, v[:200], "réf : " + w[:80]))
            continue
        x, y = base64.b64decode(v), base64.b64decode(w)
        d = [abs(p - q) for p, q in zip(x, y)]
        moy, mx = sum(d) / len(d), max(d)
        if moy > 1.0 or sum(1 for e in d if e > 24) > len(d) * 0.01:
            mauvais.append((k, f"écart moyen {moy:.2f}, max {mx}, {sum(1 for e in d if e > 24)} valeurs > 24", ""))
        else:
            bons += 1
    for m in mauvais:
        print("ÉCART", *m)
    print(f"{bons} images identiques, {len(mauvais)} différentes")
    sys.exit(1 if mauvais else 0)

if __name__ == "__main__":
    main()
