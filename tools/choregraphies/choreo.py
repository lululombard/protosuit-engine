#!/usr/bin/env python3
"""Chorégraphies du proto : une commande pour tout (2026-12-03).

    python3 choreo.py liste                      les morceaux, leur état (compilé ? à jour ? envoyé ?)
    python3 choreo.py compile <morceau>|tout     beatmap + mise en scène + cartes -> <morceau>.choreo.json
    python3 choreo.py calage <morceau>           vérifie sur le Pi que la beatmap tombe sur le son du média
    python3 choreo.py envoie <morceau>|tout      copie la chorégraphie à côté du média sur le Pi
    python3 choreo.py nouveau <morceau> <media> [beatmap]   crée le dossier d'un morceau
    python3 choreo.py visage <morceau>|tout       rend le visage du morceau par le vrai firmware de la tête (fait aussi
                                                 par compile) -> <morceau>.visage.bin, pour l'aperçu
    python3 choreo.py visages                    capture les vrais visages sur le Teensy pour l'aperçu (~1 min,
                                                 la tête change d'expression ; le preset est remis ensuite)
    python3 choreo.py proto                      ce qui diffère entre le proto et l'éditeur (tête, écrans, firmware)
    python3 choreo.py synchro [--force]          met l'éditeur à jour sur le proto : listes de la tête, écrans,
                                                 firmware de la tête (recompilé, visages rendus à nouveau) ;
                                                 à faire après chaque flash, nouveau shader ou changement du menu
                                                 (moteur/proto.py ; l'éditeur le signale aussi par un bandeau)
    python3 apercu/serveur.py                    l'aperçu, sur http://localhost:8765

Un morceau = un dossier morceaux/<morceau>/ :
    morceau.json      titre, artiste, média, nom du média sur le Pi
    beatmap.osu       le rythme (osu!, édité à la main)
    direction.json    la mise en scène, section par section, avec les cartes de styles/styles.json (facultatif :
                      sans elle, les règles automatiques du compilateur)
    media/            la vidéo ou la musique de référence (pour les couleurs du clip et le calage)
    <morceau>.choreo.json   le résultat, joué sur le Pi par protosuit-choreo
"""
import hashlib
import json
import os
import shutil
import subprocess
import sys

ICI = os.path.dirname(os.path.abspath(__file__))
MORCEAUX = os.path.join(ICI, "morceaux")
MOTEUR = os.path.join(ICI, "moteur")
PI = os.environ.get("CHOREO_PI", "proto@protosuit.local")
PI_ASSETS = "protosuit-engine/assets"

sys.path.insert(0, MOTEUR)
import compile_choreo  # noqa: E402
import proto  # noqa: E402
import rendu_visage  # noqa: E402


def charge(nom):
    d = os.path.join(MORCEAUX, nom)
    if not os.path.isdir(d):
        raise SystemExit(f"pas de morceau {nom!r} (morceaux : {', '.join(liste_noms())})")
    m = json.load(open(os.path.join(d, "morceau.json"), encoding="utf-8"))
    m["dossier"] = d
    m["nom"] = nom
    return m


def liste_noms():
    return sorted(n for n in os.listdir(MORCEAUX) if os.path.isfile(os.path.join(MORCEAUX, n, "morceau.json")))


def chemins(m):
    d = m["dossier"]
    return {
        "beatmap": os.path.join(d, m.get("beatmap", "beatmap.osu")),
        "direction": os.path.join(d, m.get("direction", "direction.json")),
        "media": os.path.join(d, m["media"]),
        "sortie": os.path.join(d, m["nom"] + ".choreo.json"),
        "visage": os.path.join(d, m["nom"] + ".visage.bin"),
        # sur le Pi, la chorégraphie se pose à côté du média, avec le même nom
        "pi": f"{PI_ASSETS}/{os.path.splitext(m['pi_media'])[0]}.choreo.json",
    }


def empreinte(path):
    return hashlib.sha1(open(path, "rb").read()).hexdigest() if os.path.exists(path) else None


def sources_plus_recentes(m):
    c = chemins(m)
    if not os.path.exists(c["sortie"]):
        return True
    t = os.path.getmtime(c["sortie"])
    deps = [c["beatmap"], c["direction"], os.path.join(ICI, "styles", "styles.json"),
            os.path.join(MOTEUR, "compile_choreo.py")]
    return any(os.path.exists(p) and os.path.getmtime(p) > t for p in deps)


def compile_un(nom):
    m = charge(nom)
    c = chemins(m)
    if not os.path.exists(c["media"]):
        raise SystemExit(f"{nom} : média introuvable ({c['media']})")
    compile_choreo.compile_choreo(c["beatmap"], c["media"], c["sortie"],
                                  c["direction"] if os.path.exists(c["direction"]) else None)
    visage_un(nom)


def visage_un(nom):
    c = chemins(charge(nom))
    if not os.path.exists(c["sortie"]):
        raise SystemExit(f"{nom} : pas encore compilé")
    rendu_visage.rendu(c["sortie"], c["visage"])


def envoie_un(nom):
    m = charge(nom)
    c = chemins(m)
    if not os.path.exists(c["sortie"]):
        raise SystemExit(f"{nom} : pas encore compilé")
    if subprocess.run(["ssh", PI, "pgrep -x mpv >/dev/null"]).returncode == 0:
        print(f"{nom} : une vidéo joue sur le Pi, envoi quand même (la chorégraphie est relue au prochain lancement)")
    subprocess.run(["scp", "-q", c["sortie"], f"{PI}:{c['pi']}"], check=True)
    print(f"{nom} -> {PI}:~/{c['pi']}")


def etat_pi(noms):
    """empreintes des chorégraphies présentes sur le Pi"""
    cs = {n: chemins(charge(n))["pi"] for n in noms}
    r = subprocess.run(["ssh", PI, "cd ~ && sha1sum " + " ".join(cs.values()) + " 2>/dev/null"],
                       capture_output=True, text=True)
    h = {}
    for line in r.stdout.splitlines():
        s, p = line.split(None, 1)
        h[p.strip()] = s
    return {n: h.get(p) for n, p in cs.items()}


def cmd_liste():
    noms = liste_noms()
    try:
        pi = etat_pi(noms)
    except Exception:
        pi = {}
    for n in noms:
        m = charge(n)
        c = chemins(m)
        loc = empreinte(c["sortie"])
        etat = "pas compilé" if not loc else ("à recompiler" if sources_plus_recentes(m) else "compilé")
        sur_pi = "?" if n not in pi else ("à jour sur le Pi" if pi[n] == loc else
                                          ("absent du Pi" if pi[n] is None else "différent sur le Pi"))
        mise = "mise en scène" if os.path.exists(c["direction"]) else "règles automatiques"
        print(f"  {n:20s} {m.get('artiste', '')} - {m.get('titre', '')}  [{mise}]  {etat}, {sur_pi}")


def cmd_calage(nom):
    """notes de la beatmap contre les attaques du son (sur le Pi, qui a numpy)"""
    m = charge(nom)
    c = chemins(m)
    _, tps, objs, _ = compile_choreo.parse_osu(c["beatmap"])
    notes = "\n".join(str(o["t"]) for o in objs if not o["type"] & 8)
    script = r'''
import subprocess, sys, numpy as np
SR, HOP, N = 22050, 128, 1024
x = np.frombuffer(subprocess.run(["ffmpeg","-v","error","-i",sys.argv[1],"-vn","-ac","1","-ar",str(SR),"-f","f32le","-"],capture_output=True,check=True).stdout, dtype=np.float32)
n = 1 + (len(x)-N)//HOP
fr = np.lib.stride_tricks.as_strided(x,(n,N),(4*HOP,4))
m = np.log1p(100*np.abs(np.fft.rfft(fr*np.hanning(N),axis=1)))
fl = np.concatenate([[0],np.maximum(m[1:]-m[:-1],0).sum(1)])
nt = np.array([float(l) for l in open(sys.argv[2]) if l.strip()])
best = []
for off in range(-100,101,2):
    idx = np.round((nt+off)/1000*SR/HOP).astype(int); idx = idx[(idx>=0)&(idx<len(fl))]
    best.append((fl[idx].mean(), off))
sc = sorted(best)[::-1]
print(sc[0][1], round(sc[0][0] / np.median([b[0] for b in best]), 1))
'''
    subprocess.run(["ssh", PI, "cat > /tmp/calage.py"], input=script, text=True, check=True)
    subprocess.run(["ssh", PI, "cat > /tmp/calage_notes.txt"], input=notes, text=True, check=True)
    r = subprocess.run(["ssh", PI, f"~/protosuit-engine/env/bin/python3 /tmp/calage.py ~/{PI_ASSETS}/{m['pi_media']} "
                        "/tmp/calage_notes.txt; rm -f /tmp/calage.py /tmp/calage_notes.txt"],
                       capture_output=True, text=True, check=True)
    off, nettete = r.stdout.split()
    off = int(off)
    verdict = "calé" if abs(off + 12) <= 15 else "DÉCALÉ : vérifier l'offset de la beatmap"
    print(f"{nom} : écart {off:+d} ms (la mesure a un biais d'environ -12 ms), netteté x{nettete} -> {verdict}")


def cmd_nouveau(nom, media, beatmap=None):
    d = os.path.join(MORCEAUX, nom)
    os.makedirs(os.path.join(d, "media"), exist_ok=True)
    dst = os.path.join(d, "media", os.path.basename(media))
    if os.path.abspath(media) != os.path.abspath(dst):
        shutil.copy2(media, dst)
    if beatmap:
        shutil.copy2(beatmap, os.path.join(d, "beatmap.osu"))
    m = {"titre": nom, "artiste": "", "media": "media/" + os.path.basename(media),
         "pi_media": ("video/" if media.lower().endswith((".mp4", ".mkv", ".webm")) else "audio/") + os.path.basename(media)}
    p = os.path.join(d, "morceau.json")
    if not os.path.exists(p):
        json.dump(m, open(p, "w", encoding="utf-8"), indent=2, ensure_ascii=False)
    print(f"{d} : créé ; écrire la mise en scène dans direction.json (cartes : styles/styles.json)")


def cmd_visages():
    """captures PIXDUMP de chaque expression sur les deux panneaux -> apercu/visages.json"""
    script = os.path.join(MOTEUR, "pi", "capture_visages.py")
    subprocess.run(["scp", "-q", script, f"{PI}:/tmp/capture_visages.py"], check=True)
    r = subprocess.run(["ssh", PI, "sudo systemctl stop protosuit-teensybridge; "
                        "~/protosuit-engine/env/bin/python3 /tmp/capture_visages.py /tmp/visages.json; e=$?; "
                        "sudo systemctl start protosuit-teensybridge; sleep 2; "
                        "A=$(timeout 5 mosquitto_sub -t protogen/fins/launcher/status/presets -C 1 | "
                        "python3 -c 'import json,sys; print(json.load(sys.stdin).get(\"active_preset\") or \"\")'); "
                        "[ -n \"$A\" ] && mosquitto_pub -t protogen/fins/launcher/preset/activate -m \"{\\\"name\\\":\\\"$A\\\"}\"; "
                        "echo \"preset remis : $A\"; exit $e"])
    if r.returncode:
        raise SystemExit("capture échouée")
    subprocess.run(["scp", "-q", f"{PI}:/tmp/visages.json", os.path.join(ICI, "apercu", "visages.json")], check=True)
    print("-> apercu/visages.json")


def cmd_proto():
    e = proto.etat()
    if not e["joignable"]:
        raise SystemExit(f"proto injoignable : {e.get('erreur')}")
    print(f"dernière synchro : {e['derniere'] or 'jamais'}")
    if e["a_jour"]:
        print("l'éditeur est à jour sur le proto")
    for d in e["differences"]:
        print(f"  {d['partie']} : {d['texte']}")
    if not e["a_jour"]:
        print("-> python3 choreo.py synchro")


def cmd_synchro(force=False):
    r = proto.synchronise(lambda t: print("  " + t), force=force)
    for f in r["fait"]:
        print(f)
    for d in r["reste"]:
        print(f"  encore différent : {d['partie']} : {d['texte']}")


def main(a):
    if not a or a[0] in ("-h", "--help", "aide"):
        print(__doc__)
        return
    cmd, rest = a[0], a[1:]
    tous = lambda: liste_noms() if rest and rest[0] == "tout" else rest
    if cmd == "liste":
        cmd_liste()
    elif cmd == "compile":
        for n in tous():
            compile_un(n)
    elif cmd == "envoie":
        for n in tous():
            envoie_un(n)
    elif cmd == "calage":
        for n in tous():
            cmd_calage(n)
    elif cmd == "visage":
        for n in tous():
            visage_un(n)
    elif cmd == "visages":
        cmd_visages()
    elif cmd == "proto":
        cmd_proto()
    elif cmd == "synchro":
        cmd_synchro("--force" in rest)
    elif cmd == "nouveau":
        cmd_nouveau(*rest)
    else:
        raise SystemExit(f"commande inconnue {cmd!r}\n{__doc__}")


if __name__ == "__main__":
    main(sys.argv[1:])
