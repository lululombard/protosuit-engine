#!/usr/bin/env python3
"""Ce qui est sur le proto, et ce que l'éditeur en a (2026-12-07).

L'éditeur (aperçu v1, éditeur v2, compilateur) montre ce que fait le proto : il doit avoir la même tête (visages,
effets, couleurs, rendu du firmware) et les mêmes écrans (animations, transitions, shaders). Ce module compare les
deux et met l'éditeur à jour. Rien ne tourne ni ne reste sur le Pi : une connexion ssh qui lit.

Sources sur le proto (ce qu'il publie lui-même, comme pour son interface web) :
  - protogen/visor/teensy/menu/schema (MQTT, retenu, publié par l'ESP32) : visages, effets et couleurs de la tête,
    dans l'ordre du menu ;
  - protogen/fins/renderer/status/shader (MQTT, retenu, publié par le renderer) : les animations et les transitions
    réellement chargées ;
  - ~/protosuit-engine/config.yaml et assets/shaders/ : le contenu (fichiers GLSL, réglages, graphe des transitions) ;
  - ~/protosuit-engine/firmware/prototracer : le firmware de la tête (celui qu'on compile et flashe), rejoué sur le
    PC par moteur/simulateur pour dessiner le visage.

Ce que l'éditeur en garde :
  - apercu/tete_catalogue.json et .js (GÉNÉRÉS) : visages, effets, couleurs ;
  - apercu/ecrans_catalogue.json et apercu/.proto/ (shaders, images) : les écrans ;
  - moteur/simulateur/firmware/ + sim-rendu : le firmware, recompilé entièrement quand il a changé ; les visages
    rendus des morceaux sont alors refaits ;
  - le simulateur Teensy de ProtoTracer-Helpers, s'il est là (variable PROTO_TEENSY_SIM, sinon le chemin habituel) ;
  - apercu/.proto-synchro.json : les empreintes du proto à la dernière synchronisation.

    python3 choreo.py proto          ce qui diffère entre le proto et l'éditeur
    python3 choreo.py synchro        met l'éditeur à jour (refusé pendant une lecture sur le proto, sauf --force)
"""
import glob
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import tarfile
import time

ICI = os.path.dirname(os.path.abspath(__file__))
RACINE = os.path.dirname(ICI)                                   # tools/choregraphies
APERCU = os.path.join(RACINE, "apercu")
PROTO = os.path.join(APERCU, ".proto")                          # écrans du proto (pas dans git)
ETAT = os.path.join(APERCU, ".proto-synchro.json")              # empreintes à la dernière synchro (pas dans git)
TETE_JSON = os.path.join(APERCU, "tete_catalogue.json")
TETE_JS = os.path.join(APERCU, "tete_catalogue.js")
ECRANS_JSON = os.path.join(APERCU, "ecrans_catalogue.json")
SIM = os.path.join(ICI, "simulateur")
TEENSY_SIM = os.environ.get("PROTO_TEENSY_SIM") or os.path.normpath(os.path.join(
    RACINE, "..", "..", "..", "..", "24 - ProtoTracer (Coelacanth)", "ProtoTracer-Helpers", "Teensy-Simulator"))

PI = os.environ.get("CHOREO_PI", "proto@protosuit.local")
PI_RACINE = "protosuit-engine"                                  # l'installation qui tourne
PI_ASSETS = PI_RACINE + "/assets"
PI_FIRMWARE = PI_RACINE + "/firmware/prototracer"

# lu par le python du Pi (passé sur l'entrée standard) : tout ce qu'il faut comparer, en un JSON
_LECTURE_PI = r'''
import hashlib, json, os, subprocess
R = os.path.expanduser("~/%(racine)s")
def mq(t):
    try:
        return subprocess.run(["mosquitto_sub", "-t", t, "-C", "1", "-W", "4"], capture_output=True, timeout=8).stdout
    except Exception:
        return b""
def h(b):
    return hashlib.sha1(b).hexdigest()[:16]
out = {}
s = mq("protogen/visor/teensy/menu/schema")
try:
    out["schema"] = json.loads(s)
except ValueError:
    out["schema"] = None
try:
    d = json.loads(mq("protogen/fins/renderer/status/shader"))
    out["ecrans"] = {"animations": sorted(a["id"] for a in d.get("animations", [])),
                     "transitions": sorted(d.get("transition_shaders", []))}
except (ValueError, KeyError, TypeError):
    out["ecrans"] = None
l = []
for sous in ("animations", "transition"):
    dd = os.path.join(R, "assets", "shaders", sous)
    for f in sorted(os.listdir(dd)) if os.path.isdir(dd) else []:
        p = os.path.join(dd, f)
        if os.path.isfile(p):
            l.append("%%s/%%s %%d %%d" %% (sous, f, os.path.getsize(p), int(os.path.getmtime(p))))
out["ecrans_fp"] = h(open(os.path.join(R, "config.yaml"), "rb").read() + "\n".join(l).encode())
fw = os.path.join(R, "firmware", "prototracer")
g = lambda *a: subprocess.run(["git", "-C", fw] + list(a), capture_output=True).stdout
tete = g("rev-parse", "HEAD") + g("diff", "HEAD", "--", "lib", "src", "platformio.ini")
for f in sorted(g("ls-files", "-o", "--exclude-standard", "--", "lib", "src").decode().split("\n")):
    if f and ".avant-" not in f and os.path.isfile(os.path.join(fw, f)):
        tete += f.encode() + open(os.path.join(fw, f), "rb").read()
out["teensy_fp"] = h(tete)
out["teensy_commit"] = g("rev-parse", "--short", "HEAD").decode().strip()
out["teensy_modifie"] = bool(g("status", "--porcelain", "--untracked-files=no", "--", "lib", "src").strip())
out["lecture"] = subprocess.run(["pgrep", "-x", "mpv"], capture_output=True).returncode == 0
print(json.dumps(out))
''' % {"racine": PI_RACINE}


def _ssh(cmd, entree=None, timeout=60):
    r = subprocess.run(["ssh", "-o", "ConnectTimeout=4", "-o", "BatchMode=yes", PI, cmd], input=entree,
                       capture_output=True, timeout=timeout)
    if r.returncode:
        raise RuntimeError((r.stderr or b"").decode(errors="replace").strip()[-300:] or f"ssh : code {r.returncode}")
    return r.stdout


def lit_pi():
    """ce que le proto publie et contient, en une connexion ; RuntimeError s'il est injoignable"""
    return json.loads(_ssh("python3 -", _LECTURE_PI.encode(), timeout=30))


def _charge(path, defaut):
    try:
        return json.load(open(path, encoding="utf-8"))
    except (OSError, ValueError):
        return defaut


def _plus_moins(quoi, pi, loc):
    plus, moins = [x for x in pi if x not in loc], [x for x in loc if x not in pi]
    if not plus and not moins:
        return None if list(pi) == list(loc) else f"{quoi} : même liste, ordre (numéros) différent"
    return f"{quoi} : " + " ; ".join(([f"sur le proto seulement : {', '.join(plus)}"] if plus else []) +
                                     ([f"plus sur le proto : {', '.join(moins)}"] if moins else []))


# ---------------------------------------------------------------- comparer
def differences(pi):
    """[(partie, texte)] : ce que l'éditeur n'a pas encore du proto"""
    vu = _charge(ETAT, {})
    out = []
    sch = pi.get("schema")
    if sch is None:
        out.append(("tête", "le proto ne publie pas le menu de la tête (ESP32 éteint ?) : listes non vérifiées"))
    else:
        tete = _charge(TETE_JSON, {})
        for cle, nom in (("face", "visages"), ("effect", "effets"), ("color", "couleurs")):
            d = _plus_moins(nom + " de la tête", (sch.get(cle) or {}).get("options") or [], tete.get(TETE_CLES[cle]) or [])
            if d:
                out.append(("tête", d))
    if pi.get("teensy_fp") != vu.get("teensy_fp"):
        out.append(("tête", f"firmware de la tête modifié (commit {pi.get('teensy_commit')}"
                            f"{', modifications non commitées' if pi.get('teensy_modifie') else ''}) : le rendu du visage date"))
    ec = pi.get("ecrans")
    cat = _charge(ECRANS_JSON, {})
    if ec is None:
        out.append(("écrans", "le renderer ne publie pas ses animations : listes non vérifiées"))
    else:
        for quoi, p, l in (("animations", ec["animations"], sorted(cat.get("animations") or {})),
                           ("transitions", ec["transitions"], sorted(cat.get("transitions") or []))):
            d = _plus_moins(quoi, p, l)
            if d:
                out.append(("écrans", d))
    if pi.get("ecrans_fp") != vu.get("ecrans_fp"):
        out.append(("écrans", "shaders ou config.yaml modifiés sur le proto"))
    return out


def etat():
    """pour l'éditeur : {joignable, a_jour, differences: [{partie, texte}], derniere, lecture}"""
    vu = _charge(ETAT, {})
    try:
        pi = lit_pi()
    except Exception as e:  # noqa: BLE001
        return {"joignable": False, "erreur": str(e)[-200:], "derniere": vu.get("quand")}
    d = differences(pi)
    return {"joignable": True, "a_jour": not d, "differences": [{"partie": p, "texte": t} for p, t in d],
            "derniere": vu.get("quand"), "lecture": pi.get("lecture", False)}


# ---------------------------------------------------------------- mettre à jour
TETE_CLES = {"face": "visages", "effect": "effets", "color": "couleurs"}


def ecrit_tete(schema):
    """visages, effets et couleurs de la tête, dans l'ordre du menu (= les numéros envoyés à la Teensy)"""
    cat = {"_doc": "GÉNÉRÉ par moteur/proto.py (choreo.py synchro) depuis le menu publié par l'ESP32 du proto "
                   "(protogen/visor/teensy/menu/schema) : ne pas modifier. L'indice dans chaque liste = le numéro "
                   "envoyé à la Teensy."}
    for cle, nom in TETE_CLES.items():
        opts = (schema.get(cle) or {}).get("options")
        if not opts:
            raise RuntimeError(f"le menu de la tête n'a pas de liste {cle!r}")
        cat[nom] = opts
    json.dump(cat, open(TETE_JSON, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    open(TETE_JS, "w", encoding="utf-8").write(
        "// GÉNÉRÉ par moteur/proto.py (choreo.py synchro) depuis le menu publié par le proto : ne pas modifier.\n"
        "window.TETE = " + json.dumps(cat, ensure_ascii=False, indent=1) + ";\n")
    return cat


def _detar(donnees, dest):
    os.makedirs(dest, exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(donnees), mode="r:gz") as t:
        t.extractall(dest, filter="data")


def synchronise_ecrans():
    """le catalogue (config.yaml lu par le python du Pi, le script passé sur l'entrée standard), les shaders des
    animations et des transitions, les images dont les animations ont besoin (sauf les images NFC : les données
    des participants restent sur le proto)"""
    script = open(os.path.join(ICI, "ecrans_catalogue.py"), "rb").read()
    cat = json.loads(_ssh(f"{PI_RACINE}/env/bin/python3 - --racine ~/{PI_RACINE}", script))
    if not cat.get("animations"):
        raise RuntimeError("catalogue vide")
    neuf = PROTO + ".neuf"
    shutil.rmtree(neuf, ignore_errors=True)
    _detar(_ssh(f"cd ~/{PI_ASSETS}/shaders && tar czf - animations transition"), os.path.join(neuf, "shaders"))
    images = sorted({r["file"] for a in cat["animations"].values() for r in (a.get("ressources") or {}).values()
                     if isinstance(r, dict) and r.get("type") == "image" and r.get("file")
                     and re.fullmatch(r"[\w.-]+", r["file"]) and not r["file"].startswith("nfc_")})
    if images:
        _detar(_ssh(f"cd ~/{PI_ASSETS}/images && tar czf - --ignore-failed-read " + " ".join(images), timeout=120),
               os.path.join(neuf, "images"))
    avant = _charge(ECRANS_JSON, {})
    etat_ = {"quand": time.strftime("%Y-%m-%d %H:%M:%S"), "animations": len(cat["animations"]),
             "transitions": len(cat.get("transitions") or []), "images": len(images),
             "ajoutees": sorted(set(cat["animations"]) - set(avant.get("animations") or {})),
             "retirees": sorted(set(avant.get("animations") or {}) - set(cat["animations"]))}
    json.dump(etat_, open(os.path.join(neuf, "synchro.json"), "w", encoding="utf-8"), ensure_ascii=False)
    shutil.rmtree(PROTO, ignore_errors=True)
    os.replace(neuf, PROTO)
    json.dump(cat, open(ECRANS_JSON, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    return etat_


def _make(dossier, *args):
    r = subprocess.run(["make", *args], cwd=dossier, capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(f"compilation ({os.path.basename(dossier)}) : " + (r.stderr or r.stdout).strip()[-400:])


def synchronise_firmware(journal):
    """recopie le firmware de la tête et recompile tout (une compilation partielle a déjà gardé l'ancien visage)"""
    src = f"{PI}:{PI_FIRMWARE}/"
    exclus = ["--exclude", ".pio", "--exclude", ".pio-analyse", "--exclude", "*.avant-*", "--exclude", ".git"]
    journal("firmware de la tête : copie du Pi, recompilation complète du simulateur de l'éditeur")
    subprocess.run(["rsync", "-a", "--delete", *exclus, src, os.path.join(SIM, "firmware") + "/"], check=True)
    _make(SIM, "clean")
    _make(SIM, f"-j{os.cpu_count() or 4}")
    if os.path.isdir(TEENSY_SIM):
        journal("simulateur Teensy de ProtoTracer-Helpers : même chose")
        subprocess.run(["rsync", "-a", "--delete", *exclus, src, os.path.join(TEENSY_SIM, "fw-effets") + "/"], check=True)
        shutil.rmtree(os.path.join(TEENSY_SIM, "build-effets"), ignore_errors=True)
        # chemins relatifs : make ne supporte pas les parenthèses du chemin complet
        _make(TEENSY_SIM, f"-j{os.cpu_count() or 4}", "FW=fw-effets", "BUILD=build-effets")
        try:                                           # sa visionneuse, si elle tourne : repart sur le nouveau binaire
            import urllib.request
            urllib.request.urlopen(urllib.request.Request("http://localhost:8099/restart", method="POST"), timeout=3)
        except Exception:  # noqa: BLE001
            pass
    # les visages déjà rendus des morceaux datent de l'ancien firmware : refaits
    import rendu_visage
    for ch in sorted(glob.glob(os.path.join(RACINE, "morceaux", "*", "*.choreo.json"))):
        nom = os.path.basename(ch)[:-len(".choreo.json")]
        journal(f"  visage de {nom} rendu à nouveau")
        import contextlib
        with contextlib.redirect_stdout(io.StringIO()):
            rendu_visage.rendu(ch, os.path.join(os.path.dirname(ch), nom + ".visage.bin"))
    for f in glob.glob(os.path.join(APERCU, ".essais", "*.visage.*")):
        os.unlink(f)                                   # les essais de l'éditeur seront rendus à nouveau


def synchronise(journal=print, force=False):
    """met l'éditeur à jour sur le proto ; renvoie {quand, fait: [...], firmware: bool, ecrans: {...}}"""
    pi = lit_pi()
    if pi.get("lecture") and not force:
        raise RuntimeError("une vidéo joue sur le proto : synchronisation reportée (pas de gros transfert pendant "
                           "une lecture ; --force pour passer outre)")
    vu = _charge(ETAT, {})
    fait = []
    if pi.get("schema"):
        avant = _charge(TETE_JSON, {})
        cat = ecrit_tete(pi["schema"])
        if any(cat[k] != avant.get(k) for k in TETE_CLES.values()):
            fait.append("listes de la tête (visages, effets, couleurs) mises à jour")
            journal(fait[-1])
        # un numéro qui change de sens : les cartes (styles.json) et les mises en scène qui l'utilisent jouent
        # désormais autre chose
        for k in TETE_CLES.values():
            sens = [f"{i} {a} → {b}" for i, (a, b) in enumerate(zip(avant.get(k) or [], cat[k])) if a != b]
            if sens:
                fait.append(f"ATTENTION, {k} renumérotés : {', '.join(sens)} — vérifier styles.json et les mises en scène")
                journal(fait[-1])
    else:
        journal("le menu de la tête n'est pas publié (ESP32 éteint ?) : listes de la tête gardées")
    journal("écrans : catalogue, shaders, transitions")
    ec = synchronise_ecrans()
    if ec["ajoutees"] or ec["retirees"] or pi.get("ecrans_fp") != vu.get("ecrans_fp"):
        fait.append(f"écrans : {ec['animations']} animations, {ec['transitions']} transitions"
                    + (f", nouvelles : {', '.join(ec['ajoutees'])}" if ec["ajoutees"] else "")
                    + (f", retirées : {', '.join(ec['retirees'])}" if ec["retirees"] else ""))
    fw = pi.get("teensy_fp") != vu.get("teensy_fp") or not os.path.exists(os.path.join(SIM, "sim-rendu"))
    if fw:
        synchronise_firmware(journal)
        fait.append(f"firmware de la tête (commit {pi.get('teensy_commit')}) recompilé, visages rendus à nouveau")
    quand = time.strftime("%Y-%m-%d %H:%M:%S")
    json.dump({"quand": quand, "teensy_fp": pi.get("teensy_fp"), "teensy_commit": pi.get("teensy_commit"),
               "ecrans_fp": pi.get("ecrans_fp")}, open(ETAT, "w", encoding="utf-8"), indent=1)
    reste = differences(lit_pi())
    return {"quand": quand, "fait": fait or ["rien à changer : l'éditeur était déjà à jour"], "firmware": fw,
            "ecrans": ec, "reste": [{"partie": p, "texte": t} for p, t in reste]}
