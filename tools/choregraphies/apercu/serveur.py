#!/usr/bin/env python3
"""Aperçu des chorégraphies sur le PC (2026-12-03).

    python3 apercu/serveur.py [port]        puis ouvrir http://localhost:8765

Sert la page (index.html, app.js, style.css) et, en lecture seule :
    /api/morceaux             la liste des morceaux
    /api/morceau/<nom>        morceau.json + chorégraphie compilée + beatmap + sections résolues (cartes appliquées)
    /api/geometrie            pixels des panneaux du visage (WS35) et nombre de LEDs des bandes
    /api/styles               les cartes
    /api/visages              les visages capturés sur le Teensy (visages.json), s'ils existent
    /api/visage/<nom>         le visage du morceau rendu par le vrai firmware (<nom>.visage.bin, choreo.py visage)
    /api/visage/<nom>.json    sa description (images par seconde, nombre d'images)
    /tete/pieces.json         les pièces 3D du casque ; /tete/leds.json la position de chaque LED (geometrie_tete.py)
    /vendor/...               three.js, copié ici pour marcher hors ligne
    /media/<nom>              le média du morceau (avec Range, pour se déplacer dans la vidéo)
et pour l'éditeur (POST, corps JSON = la mise en scène entière) :
    /api/essai/<nom>          compile la mise en scène sans rien enregistrer -> chorégraphie + sections résolues ;
                              le visage de l'essai est rendu en arrière-plan (/api/essai-etat/<nom>, puis
                              /api/visage-essai/<nom>[.json])
    /api/enregistre/<nom>     direction.json (l'ancien est gardé dans morceaux/<nom>/historique/), compile pour de
                              vrai, rend le visage en arrière-plan
    /api/envoie/<nom>         choreo.py envoie <nom> : la chorégraphie enregistrée part sur le Pi
    /api/proposition/<nom>    une mise en scène tirée de la beatmap (moteur/depuis_osu.py), sans rien enregistrer
    /api/pi/<nom> (GET)       la chorégraphie du Pi est-elle celle du PC ?
éditeur v2 (2026-12-03, http://localhost:8765/v2/ ; le modèle : v2/mise.js) :
    /v2/...                   la page ; /leds2.js et /leds2_catalogue.js le moteur LED v2 et son catalogue
    /api/v2/mise/<nom>        la mise en scène v2 (<nom>.mise.json) et le spectacle (<nom>.spectacle.json)
    /api/v2/enregistre/<nom>  POST {mise, spectacle} : vérifie que chaque marque s'encode, garde l'ancien dans
                              historique/, écrit les deux
    /api/v2/envoie/<nom>      POST : le spectacle enregistré part sur le Pi (assets/video/<nom>.spectacle.json)
    /api/v2/pi/<nom>          le spectacle du Pi est-il celui du PC ?
    /ecrans_catalogue.json    les animations des écrans (moteur/ecrans_catalogue.py, depuis config.yaml)
    /ecrans/shader/<f>.glsl   la source d'un shader (celle du proto si on a synchronisé, sinon assets/shaders/
                              animations du dépôt) ; /ecrans/transition/<f>.glsl une transition ; /ecrans/ressource/<f>
                              ses textures (images du proto synchronisées, assets/images, assets/video, média d'un morceau)
    /api/proto/etat           ce qui diffère entre le proto et l'éditeur (moteur/proto.py : une lecture ssh)
    /api/proto/synchronise    POST {force} : met l'éditeur à jour sur le proto en arrière-plan (listes de la tête,
                              écrans, firmware de la tête) ; suivi : /api/proto/synchro ; /api/ecrans/synchro : la
                              dernière synchro des écrans
    /api/v2/verifie/<nom>     POST {mise} : les règles de moteur/verifie_mise.py sur la mise en cours (onglet
                              « Problèmes ») : [{niv, regle, texte, cibles: [{type, id, t}]}]
    /api/v2/visage/<nom>      POST {tete, duree} : le visage de cette tête, rendu en arrière-plan (état :
                              /api/essai-etat/<nom>-v2 ; image : /api/visage-essai/<nom>-v2[.json])
mode rave de l'éditeur (2026-12-19, RAVE-EDITEUR.md ; les sources : assets/rave/scenes/<id>.mise.json, compilées
par moteur/rave_compile.py en <id>.rave.json : seules les compilées vont sur le Pi) :
    /api/rave/scenes          la liste des scènes (id, nom, court) et les boutons de la manette
    /api/rave/scene/<id>      le fichier d'une scène
    /api/rave/boucle          POST {fichier, cadence, key, bpm} : ce que la régie tire de la scène pour cette boucle
                              (rave_compile.boucle : la scène compilée, jouée par rave.py) : tempo, longueur, sections,
                              palettes, tête (visage, palette), écrans, et les problèmes (calques vides, conseils) ; le
                              contenu de la boucle, l'éditeur le prend du fichier
    /api/rave/enregistre/<id> POST {fichier} : vérifie que chaque marque s'encode et que la scène se compile (garde-fou
                              de rave_scenes), garde l'ancien dans assets/rave/historique/, écrit la source et la compilée
    /api/rave/envoie/<id>     POST : la scène COMPILÉE (recompilée, vérifiée) et la banque compilée partent sur le Pi
                              (l'ancienne gardée dans assets/rave/historique/ du Pi) ; relue à la prochaine entrée en rave
    /api/rave/pi/<id>         la scène compilée du Pi est-elle celle du PC ?
    /api/rave/nouvelle/<id>   POST {depuis} : une nouvelle scène, copie d'une autre
N'écoute que sur 127.0.0.1 : rien n'est exposé au réseau.
"""
import http.server
import json
import mimetypes
import os
import re
import sys
import urllib.parse

ICI = os.path.dirname(os.path.abspath(__file__))
RACINE = os.path.dirname(ICI)
MORCEAUX = os.path.join(RACINE, "morceaux")
sys.path.insert(0, os.path.join(RACINE, "moteur"))
import compile_choreo  # noqa: E402
sys.path.insert(0, RACINE)
import choreo as CH  # noqa: E402
import rendu_visage  # noqa: E402
import depuis_osu  # noqa: E402
import proto as PX  # noqa: E402
import hashlib
import io
import contextlib
import shutil
import subprocess
import threading
import time

ESSAIS = os.path.join(ICI, ".essais")
os.makedirs(ESSAIS, exist_ok=True)

# ---------------------------------------------------------------- mode rave (2026-12-19, RAVE-EDITEUR.md)
V3 = os.path.abspath(os.path.join(RACINE, "..", ".."))
RAVE = os.path.join(V3, "assets", "rave")
sys.path.insert(0, os.path.join(V3, "engine", "choreo"))
import rave as RV  # noqa: E402
sys.path.insert(0, os.path.join(RACINE, "moteur"))
import rave_compile as RC  # noqa: E402       sources -> compiled (only the compiled goes to the Pi), preview, advice
import verifie_mise as VM  # noqa: E402       les règles d'un morceau (onglet « Problèmes »)
PI_RAVE = "protosuit-engine/assets/rave"


class _ProtoMuet:
    """ce que la régie demande au proto, sans proto : rien n'est envoyé ; les réglages de couleur des écrans
    viennent du catalogue (config.yaml du proto)"""
    class c:
        @staticmethod
        def publish(*a, **k):
            pass

    def set_head(self, *a):
        pass

    def apply(self, *a):
        return None, None

    def alerte(self):
        return None

    def config_uniforms(self, shader):
        cat = json.load(open(os.path.join(ICI, "ecrans_catalogue.json"), encoding="utf-8"))
        return (cat.get("animations", {}).get(shader) or {}).get("uniforms") or {}


def rave_commun():
    return json.load(open(os.path.join(RAVE, "banque.json"), encoding="utf-8"))


def rave_scenes_liste():
    out = []
    for sid in RC.ids_sources(RAVE):
        f = RC.lit_source(sid, RAVE)
        out.append({"id": sid, "nom": f.get("nom", sid), "court": f.get("court", sid)})
    b = rave_commun()
    return {"scenes": out, "boutons": b.get("boutons"), "tempo": b.get("tempo", 174)}


def rave_boucle(corps):
    f = corps["fichier"]
    b = dict(rave_commun(), scenes=[])
    rv = RV.Rave(_ProtoMuet(), b)
    bpm = float(corps.get("bpm") or b.get("tempo", 174))
    if not 40 <= bpm <= 300:
        raise ValueError("tempo hors de 40..300")
    out = RC.boucle(rv, f, float(corps.get("cadence", 1)), bool(corps.get("key")), bpm)
    vis = json.load(open(os.path.join(ICI, "tete_catalogue.json"), encoding="utf-8"))["visages"]
    tristes = {vis.index(n) for n in ("SAD", "FROWN", "DOUBT", "XEYES") if n in vis}
    out["problemes"] = RC.calques_vides(f) + RC.avertissements(f, bpm, tristes)   # onglet « Problèmes »
    return out


def _rave_chemin(sid):
    if not re.fullmatch(r"[a-z0-9_]+", sid):
        raise ValueError("nom de scène : lettres minuscules, chiffres, _")
    return os.path.join(RAVE, "scenes", sid + ".mise.json")


def rave_enregistre(sid, corps):
    f = (corps or {}).get("fichier")
    if not isinstance(f, dict) or f.get("genre") != "rave" or f.get("id") != sid:
        raise ValueError("il faut {fichier} : une scène rave de cet id")
    pal = {"c1": "ff0000", "c2": "0000ff"}
    rv = RV.Rave(_ProtoMuet(), dict(rave_commun(), scenes=[]))
    for p in f.get("presets") or []:                    # une scène qui ne s'encode pas n'est pas enregistrée
        for i, m in enumerate(p.get("marques") or []):
            try:
                MQ.encode({**{k: v for k, v in rv.resout(m, pal).items() if k not in ("dt", "pendant")}, "t": 0})
            except Exception as e:  # noqa: BLE001
                raise ValueError(f"preset {p.get('nom', p.get('id'))}, marque {i} : {e}")
    for var in ("normal", "key"):
        for c, lo in (((f.get("rave") or {}).get(var) or {}).get("boucles") or {}).items():
            if int(lo.get("mesures", 1)) not in (1, 2, 4):
                raise ValueError(f"boucle {c} : 1, 2 ou 4 mesures")
            for i, m in enumerate(lo.get("marques") or []):
                try:
                    MQ.encode({**{k: v for k, v in rv.resout(m, pal).items() if k not in ("b", "pendant")}, "t": 0})
                except Exception as e:  # noqa: BLE001
                    raise ValueError(f"boucle {c}{' du key time' if var == 'key' else ''}, marque {i} : {e}")
    for s in f.get("sections") or []:
        for i, d in enumerate(s.get("defauts") or []):
            try:
                MQ.encode({**rv.resout(d, pal), "t": 0})
            except Exception as e:  # noqa: BLE001
                raise ValueError(f"ambiance {s.get('id')}, réglage {i} : {e}")
    try:                                                # ce que le Pi jouera : compilé et vérifié, sinon rien n'est écrit
        compile_ = RC.texte(RC.compile_scene(f))
    except (RC.RS.Refus, KeyError, ValueError) as e:
        raise ValueError(f"la scène ne se compile pas : {e}")
    chemin = _rave_chemin(sid)
    if os.path.exists(chemin):
        h = os.path.join(RAVE, "historique")
        os.makedirs(h, exist_ok=True)
        shutil.copy2(chemin, os.path.join(h, f"{sid}-{time.strftime('%Y%m%d-%H%M%S')}.mise.json"))
    json.dump(f, open(chemin, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    open(RC.chemin_compile(sid, RAVE), "w", encoding="utf-8").write(compile_)
    return {"ok": True}


def rave_nouvelle(sid, corps):
    """une nouvelle scène : la copie d'une autre (depuis), sous un nouvel id ; pas encore sur un bouton de la manette"""
    chemin = _rave_chemin(sid)
    if os.path.exists(chemin):
        raise ValueError(f"la scène {sid} existe déjà")
    f = RC.lit_source((corps or {}).get("depuis") or "", RAVE)
    f.update({"id": sid, "court": sid[:12], "nom": f"{sid} (copie de {f['id']})"})
    json.dump(f, open(chemin, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    RC.ecrit_scene(sid, RAVE)
    return {"ok": True}


def rave_envoie(sid):
    """envoie au Pi la scène COMPILÉE (et la banque compilée), jamais la source : recompilée depuis la source
    enregistrée et vérifiée (le garde-fou de rave_scenes) juste avant ; l'ancienne du Pi va dans son historique"""
    chemin = _rave_chemin(sid)
    if not os.path.exists(chemin):
        return {"ok": False, "sortie": "pas de scène enregistrée"}
    try:
        RC.ecrit_scene(sid, RAVE)
        RC.ecrit_banque(RAVE)
    except (RC.RS.Refus, KeyError, ValueError) as e:
        return {"ok": False, "sortie": f"refusée : {e}"}
    quand = time.strftime("%Y%m%d-%H%M%S")
    r = subprocess.run(["ssh", "-o", "ConnectTimeout=3", CH.PI,
                        f"mkdir -p ~/{PI_RAVE}/historique ~/{PI_RAVE}/scenes && if [ -f ~/{PI_RAVE}/scenes/{sid}.rave.json ]; then "
                        f"cp ~/{PI_RAVE}/scenes/{sid}.rave.json ~/{PI_RAVE}/historique/{sid}-{quand}.rave.json; fi"],
                       capture_output=True, text=True, timeout=20)
    if r.returncode != 0:
        return {"ok": False, "sortie": (r.stdout + r.stderr).strip() or "Pi injoignable"}
    r = subprocess.run(["scp", "-q", RC.chemin_compile(sid, RAVE), f"{CH.PI}:{PI_RAVE}/scenes/{sid}.rave.json"],
                       capture_output=True, text=True, timeout=60)
    if r.returncode == 0:
        r = subprocess.run(["scp", "-q", os.path.join(RAVE, "banque.rave.json"), f"{CH.PI}:{PI_RAVE}/banque.rave.json"],
                           capture_output=True, text=True, timeout=60)
    vides = RC.calques_vides(RC.lit_source(sid, RAVE))
    msg = "envoyée (relue à la prochaine entrée en rave)" + ("" if not vides else " ; attention : " + " ; ".join(x["texte"] for x in vides))
    return {"ok": r.returncode == 0, "sortie": (r.stdout + r.stderr).strip() or msg}


def rave_etat_pi(sid):
    """la scène compilée du PC (à jour de sa source) comparée à celle du Pi"""
    try:
        RC.ecrit_scene(sid, RAVE)
    except (RC.RS.Refus, KeyError, ValueError, OSError):
        return {"etat": "ne se compile pas"}
    loc = CH.empreinte(RC.chemin_compile(sid, RAVE))
    r = subprocess.run(["ssh", "-o", "ConnectTimeout=3", CH.PI, f"sha1sum ~/{PI_RAVE}/scenes/{sid}.rave.json 2>/dev/null"],
                       capture_output=True, text=True, timeout=10)
    if r.returncode not in (0, 1):
        return {"etat": "injoignable"}
    pi = r.stdout.split()[0] if r.stdout.strip() else None
    return {"etat": "à jour" if pi == loc else ("absent" if pi is None else "différent")}


def ecrit_direction(d, path):
    """comme les fichiers écrits à la main : une clé par ligne, une section par ligne"""
    lignes = []
    for k, v in d.items():
        if k == "sections":
            secs = ",\n".join("    " + json.dumps(x, ensure_ascii=False) for x in v)
            lignes.append(f'  "sections": [\n{secs}\n  ]')
        else:
            lignes.append(f"  {json.dumps(k, ensure_ascii=False)}: {json.dumps(v, ensure_ascii=False)}")
    open(path, "w", encoding="utf-8").write("{\n" + ",\n".join(lignes) + "\n}\n")


def verifie(d):
    if not isinstance(d, dict) or not isinstance(d.get("sections"), list) or not d["sections"]:
        raise ValueError("il faut au moins une section")
    for sc in d["sections"]:
        if not isinstance(sc.get("t"), (int, float)):
            raise ValueError("chaque section a un début t (ms)")


def compile_vers(nom, d, sortie, dir_path):
    """compile la mise en scène d dans sortie ; renvoie (chorégraphie, sections résolues, texte du compilateur)"""
    verifie(d)
    m = CH.charge(nom)
    c = CH.chemins(m)
    ecrit_direction(d, dir_path)
    res = compile_choreo.load_direction(dir_path)        # lève une erreur lisible si une carte n'existe pas
    sortie_txt = io.StringIO()
    with contextlib.redirect_stdout(sortie_txt):
        compile_choreo.compile_choreo(c["beatmap"], c["media"], sortie, dir_path)
    return json.load(open(sortie)), res["sections"], sortie_txt.getvalue().strip()


# rendu du visage en arrière-plan : un seul à la fois, la dernière demande d'un morceau remplace les précédentes
RENDUS = {}            # nom -> {"demande": n, "fait": n, "en_cours": bool, "erreur": str|None, "cle": empreinte}
_attente = {}          # nom -> (n, choreo, sortie, cle)
_verrou = threading.Condition()


def demande_rendu(nom, choreo_path, sortie, cle):
    with _verrou:
        e = RENDUS.setdefault(nom, {"demande": 0, "fait": 0, "en_cours": False, "erreur": None, "cle": None})
        e["demande"] += 1
        _attente[nom] = (e["demande"], choreo_path, sortie, cle)
        _verrou.notify()
        return e["demande"]


def _rendeur():
    while True:
        with _verrou:
            while not _attente:
                _verrou.wait()
            nom = next(iter(_attente))
            n, ch, sortie, cle = _attente.pop(nom)
            RENDUS[nom]["en_cours"] = True
        err = None
        try:
            tmp = ch + ".rendu.json"                     # la chorégraphie peut changer pendant le rendu
            shutil.copy(ch, tmp)
            with contextlib.redirect_stdout(io.StringIO()):
                rendu_visage.rendu(tmp, sortie)
            os.unlink(tmp)
        except Exception as e:  # noqa: BLE001
            err = str(e)
        with _verrou:
            r = RENDUS[nom]
            r["en_cours"] = False
            r["erreur"] = err
            if not err:
                r["fait"] = n
                r["cle"] = cle


threading.Thread(target=_rendeur, daemon=True).start()


def cle_de(d):
    return hashlib.sha1(json.dumps(d, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def essai(nom, d):
    ch = os.path.join(ESSAIS, nom + ".choreo.json")
    choreo, secs, txt = compile_vers(nom, d, ch, os.path.join(ESSAIS, nom + ".direction.json"))
    n = demande_rendu(nom, ch, os.path.join(ESSAIS, nom + ".visage.bin"), cle_de(d))
    return {"choreo": choreo, "sections": secs, "compilateur": txt, "rendu": n}


def enregistre(nom, d):
    verifie(d)
    m = CH.charge(nom)
    c = CH.chemins(m)
    # vérifie d'abord sur une copie : un fichier qui ne compile pas n'est pas enregistré
    compile_vers(nom, d, os.path.join(ESSAIS, nom + ".verif.json"), os.path.join(ESSAIS, nom + ".verif.direction.json"))
    if os.path.exists(c["direction"]):
        h = os.path.join(m["dossier"], "historique")
        os.makedirs(h, exist_ok=True)
        shutil.copy2(c["direction"], os.path.join(h, time.strftime("direction-%Y%m%d-%H%M%S.json")))
    ecrit_direction(d, c["direction"])
    txt = io.StringIO()
    with contextlib.redirect_stdout(txt):
        compile_choreo.compile_choreo(c["beatmap"], c["media"], c["sortie"], c["direction"])
    # le visage de l'essai correspond déjà à cette mise en scène : on le reprend, sinon on le rend
    r = RENDUS.get(nom)
    eb = os.path.join(ESSAIS, nom + ".visage.bin")
    if r and r["cle"] == cle_de(d) and r["fait"] == r["demande"] and os.path.exists(eb):
        shutil.copy(eb, c["visage"])
        shutil.copy(eb[:-4] + ".json", c["visage"][:-4] + ".json")
        rendu = "repris de l'essai"
    else:
        demande_rendu(nom + "@vrai", c["sortie"], c["visage"], cle_de(d))
        rendu = "en cours"
    return {"ok": True, "compilateur": txt.getvalue().strip(), "visage": rendu}


def envoie(nom):
    r = subprocess.run([sys.executable, os.path.join(RACINE, "choreo.py"), "envoie", nom],
                       capture_output=True, text=True, timeout=60)
    return {"ok": r.returncode == 0, "sortie": (r.stdout + r.stderr).strip()}


def etat_pi(nom):
    c = CH.chemins(CH.charge(nom))
    loc = CH.empreinte(c["sortie"])
    try:
        pi = CH.etat_pi([nom]).get(nom)
    except Exception as e:  # noqa: BLE001
        return {"etat": "injoignable", "detail": str(e)}
    return {"etat": "à jour" if pi == loc else ("absent" if pi is None else "différent")}


# ---------------------------------------------------------------- éditeur v2
sys.path.insert(0, os.path.join(RACINE, "..", "..", "engine", "choreo"))
import marques2 as MQ  # noqa: E402  (moteur LED v2)


def chemins_v2(nom):
    m = CH.charge(nom)
    d = m["dossier"]
    return {"mise": os.path.join(d, nom + ".mise.json"), "spectacle": os.path.join(d, nom + ".spectacle.json"),
            "pi": f"{CH.PI_ASSETS}/{os.path.splitext(m['pi_media'])[0]}.spectacle.json", "dossier": d}


def mise_v2(nom):
    c = chemins_v2(nom)
    lit = lambda f: json.load(open(f, encoding="utf-8")) if os.path.exists(f) else None  # noqa: E731
    return {"mise": lit(c["mise"]), "spectacle": lit(c["spectacle"])}


def enregistre_v2(nom, corps):
    mise, sp = corps.get("mise"), corps.get("spectacle")
    if not isinstance(mise, dict) or not isinstance(sp, dict) or not isinstance(sp.get("marques"), list):
        raise ValueError("il faut {mise, spectacle}")
    for i, m in enumerate(sp["marques"]):              # un spectacle qui ne s'encode pas n'est pas enregistré
        try:
            MQ.encode(m)
        except Exception as e:  # noqa: BLE001
            raise ValueError(f"marque {i} ({json.dumps(m)[:120]}) : {e}")
    c = chemins_v2(nom)
    h = os.path.join(c["dossier"], "historique")
    os.makedirs(h, exist_ok=True)
    quand = time.strftime("%Y%m%d-%H%M%S")
    for k in ("mise", "spectacle"):
        if os.path.exists(c[k]):
            shutil.copy2(c[k], os.path.join(h, f"{k}-{quand}.json"))
    json.dump(mise, open(c["mise"], "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    json.dump(sp, open(c["spectacle"], "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    return {"ok": True, "marques": len(sp["marques"]), "taille_ko": os.path.getsize(c["spectacle"]) // 1024}


def visage_v2(nom, corps):
    """le visage de la tête éditée dans la v2, rendu en arrière-plan par le vrai firmware (comme les essais v1) :
    -> .essais/<nom>-v2.visage.bin, servi par /api/visage-essai/<nom>-v2"""
    tete, duree = corps.get("tete"), int(corps.get("duree") or 0)
    if not isinstance(tete, list) or duree <= 0:
        raise ValueError("il faut {tete, duree}")
    ch = os.path.join(ESSAIS, nom + "-v2.choreo.json")
    json.dump({"head": tete, "duration_ms": duree}, open(ch, "w"))
    n = demande_rendu(nom + "-v2", ch, os.path.join(ESSAIS, nom + "-v2.visage.bin"), cle_de(tete))
    return {"rendu": n}


# ---------------------------------------------------------------- le proto : ce que l'éditeur en a (moteur/proto.py)
PROTO = PX.PROTO
SYNCHRO = {"en_cours": False, "journal": [], "resultat": None, "erreur": None}


def synchronise_proto(force):
    """en arrière-plan (la recompilation du firmware prend une minute ou deux) ; suivi : /api/proto/synchro"""
    with _verrou:
        if SYNCHRO["en_cours"]:
            return {"deja": True}
        SYNCHRO.update(en_cours=True, journal=[], resultat=None, erreur=None)

    def tache():
        try:
            r = PX.synchronise(lambda t: SYNCHRO["journal"].append(t), force=force)
            if r["firmware"]:
                with _verrou:                          # les rendus en mémoire datent de l'ancien firmware
                    for e in RENDUS.values():
                        e["cle"] = None
            SYNCHRO["resultat"] = r
        except Exception as e:  # noqa: BLE001
            SYNCHRO["erreur"] = str(e)
        SYNCHRO["en_cours"] = False
    threading.Thread(target=tache, daemon=True).start()
    return {"lance": True}


def styles():
    """les cartes, avec les visages et effets de la tête tels que le proto les publie (tete_catalogue.json)"""
    d = json.load(open(os.path.join(RACINE, "styles", "styles.json"), encoding="utf-8"))
    t = json.load(open(PX.TETE_JSON, encoding="utf-8"))
    d["faces"] = {str(i): n for i, n in enumerate(t["visages"])}
    d["effets"] = {str(i): n for i, n in enumerate(t["effets"])}
    return d


def etat_synchro():
    f = os.path.join(PROTO, "synchro.json")
    return json.load(open(f, encoding="utf-8")) if os.path.exists(f) else {"quand": None}


def envoie_v2(nom):
    c = chemins_v2(nom)
    if not os.path.exists(c["spectacle"]):
        return {"ok": False, "sortie": "pas de spectacle enregistré"}
    r = subprocess.run(["scp", "-q", c["spectacle"], f"{CH.PI}:{c['pi']}"], capture_output=True, text=True, timeout=60)
    return {"ok": r.returncode == 0, "sortie": (r.stdout + r.stderr).strip() or f"-> {c['pi']} (relu au prochain lancement de la vidéo)"}


def etat_pi_v2(nom):
    c = chemins_v2(nom)
    loc = CH.empreinte(c["spectacle"])
    r = subprocess.run(["ssh", "-o", "ConnectTimeout=3", CH.PI, f"sha1sum ~/{c['pi']} 2>/dev/null"],
                       capture_output=True, text=True, timeout=10)
    if r.returncode not in (0, 1):
        return {"etat": "injoignable"}
    pi = r.stdout.split()[0] if r.stdout.strip() else None
    return {"etat": "à jour" if pi == loc else ("absent" if pi is None else "différent")}


def geometrie():
    s = open(os.path.join(RACINE, "moteur", "pi", "reference", "WS35Pixels.h")).read()
    pts = [[float(a), float(b)] for a, b in re.findall(r"Vector2D\(([-\d.]+)f,([-\d.]+)f\)", s)]
    return {"ws35": pts, "strips": {"arch": 123, "earL": 40, "earR": 40, "finL": 60, "finR": 60},
            "fin_rows": [11, 10, 9, 8, 7, 6, 5, 3, 1]}


def morceau(nom):
    d = os.path.join(MORCEAUX, nom)
    m = json.load(open(os.path.join(d, "morceau.json"), encoding="utf-8"))
    out = {"nom": nom, "morceau": m}
    c = os.path.join(d, nom + ".choreo.json")
    out["choreo"] = json.load(open(c)) if os.path.exists(c) else None
    b = os.path.join(d, m.get("beatmap", "beatmap.osu"))
    if os.path.exists(b):
        general, tps, objs, breaks = compile_choreo.parse_osu(b)
        out["beatmap"] = {"general": general, "timing": tps, "objets": objs, "pauses": breaks}
    dr = os.path.join(d, m.get("direction", "direction.json"))
    if os.path.exists(dr):
        raw = json.load(open(dr, encoding="utf-8"))
        res = compile_choreo.load_direction(dr)
        out["direction"] = {"brut": raw, "sections": res["sections"]}
    return out


_verrou_wav = threading.Lock()


def media_apercu(chemin):
    """Le média que lit l'éditeur (2026-12-04). Un MP3 en débit variable (VBR) ne se place pas exactement dans le
    navigateur : il estime la position avec la table grossière de l'en-tête Xing, et après un saut le son est décalé
    des effets (jusqu'à plusieurs centaines de ms). L'éditeur lit donc un WAV décodé une fois par ffmpeg (à côté du
    MP3, dans media/ qui n'est pas suivi par git) : le placement y est exact. ffmpeg retire le délai de l'encodeur
    comme le fait mpv sur le Pi, donc les deux sont alignés. Le Pi, lui, garde le MP3."""
    if not chemin.lower().endswith(".mp3") or not os.path.isfile(chemin) or not shutil.which("ffmpeg"):
        return chemin
    wav = chemin[:-4] + ".apercu.wav"
    with _verrou_wav:
        if not os.path.exists(wav) or os.path.getmtime(wav) < os.path.getmtime(chemin):
            tmp = wav + ".tmp.wav"
            r = subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", chemin, "-vn", "-c:a", "pcm_s16le", tmp],
                               capture_output=True, text=True)
            if r.returncode != 0:
                print("WAV de l'aperçu impossible :", r.stderr[-300:], file=sys.stderr)
                return chemin
            os.replace(tmp, wav)
    return wav


class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, fmt, *a):
        pass

    def envoie_json(self, obj, code=200):
        b = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(b)

    def envoie_fichier(self, path):
        if not os.path.isfile(path):
            return self.send_error(404)
        size = os.path.getsize(path)
        ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
        rng = self.headers.get("Range")
        start, end = 0, size - 1
        if rng and rng.startswith("bytes="):
            a, _, b = rng[6:].partition("-")
            start = int(a) if a else 0
            end = min(int(b), size - 1) if b else size - 1
            self.send_response(206)
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        else:
            self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        with open(path, "rb") as f:
            f.seek(start)
            left = end - start + 1
            while left > 0:
                chunk = f.read(min(1 << 20, left))
                if not chunk:
                    break
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    return
                left -= len(chunk)

    def do_GET(self):
        p = urllib.parse.unquote(urllib.parse.urlparse(self.path).path)
        try:
            if p in ("/", "/index.html"):
                return self.envoie_fichier(os.path.join(ICI, "index.html"))
            if p in ("/v2", "/v2/"):
                return self.envoie_fichier(os.path.join(ICI, "v2", "index.html"))
            if re.fullmatch(r"/v2/[\w-]+\.(js|css|html)", p):
                return self.envoie_fichier(os.path.join(ICI, "v2", p[4:]))
            if p == "/api/rave/scenes":
                return self.envoie_json(rave_scenes_liste())
            m4 = re.fullmatch(r"/api/rave/(scene|pi)/([a-z0-9_]+)", p)
            if m4:
                return self.envoie_json(RC.lit_source(m4[2], RAVE) if m4[1] == "scene" else rave_etat_pi(m4[2]))
            m2 = re.fullmatch(r"/api/v2/(mise|pi)/([\w-]+)", p)
            if m2:
                return self.envoie_json(mise_v2(m2[2]) if m2[1] == "mise" else etat_pi_v2(m2[2]))
            if p == "/ecrans_catalogue.json":
                return self.envoie_fichier(os.path.join(ICI, "ecrans_catalogue.json"))
            if p == "/api/ecrans/synchro":
                return self.envoie_json(etat_synchro())
            if p == "/api/proto/etat":
                return self.envoie_json(PX.etat())
            if p == "/api/proto/synchro":
                return self.envoie_json(SYNCHRO)
            m3 = re.fullmatch(r"/ecrans/(shader|transition|ressource)/([\w.-]+)", p)
            if m3:
                depot = os.path.abspath(os.path.join(RACINE, "..", ".."))
                if m3[1] in ("shader", "transition"):
                    sous = "animations" if m3[1] == "shader" else "transition"
                    ordre = (os.path.join(PROTO, "shaders", sous), os.path.join(depot, "assets", "shaders", sous))
                    if "depot" in urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query, keep_blank_values=True):
                        ordre = ordre[::-1]                  # ?depot : la version du dépôt d'abord (essais)
                    for d in ordre:
                        if os.path.isfile(os.path.join(d, m3[2])):
                            return self.envoie_fichier(os.path.join(d, m3[2]))
                    return self.send_error(404)
                for d in [os.path.join(PROTO, "images"), os.path.join(depot, "assets", "images"), os.path.join(depot, "assets", "video")] + \
                        [os.path.join(MORCEAUX, n, "media") for n in sorted(os.listdir(MORCEAUX))]:
                    if os.path.isfile(os.path.join(d, m3[2])):
                        return self.envoie_fichier(os.path.join(d, m3[2]))
                return self.send_error(404)
            if p in ("/app.js", "/style.css", "/tete3d.js", "/plat.js", "/editeur.js", "/timeline.js",
                     "/zones.js", "/effets_catalogue.js", "/leds2.js", "/leds2_catalogue.js", "/tete_catalogue.js",
                     "/proto_bandeau.js"):
                return self.envoie_fichier(os.path.join(ICI, p[1:]))
            if re.fullmatch(r"/(vendor|tete)/[\w.-]+", p):
                return self.envoie_fichier(os.path.join(ICI, *p[1:].split("/")))
            if p.startswith("/api/visage-essai/"):
                n = p.split("/")[-1]
                if not re.fullmatch(r"[\w-]+(\.json)?", n):
                    return self.send_error(400)
                base = n[:-5] if n.endswith(".json") else n
                return self.envoie_fichier(os.path.join(ESSAIS, base + ".visage." + ("json" if n.endswith(".json") else "bin")))
            if p.startswith("/api/essai-etat/"):
                n = p.split("/")[-1]
                with _verrou:
                    return self.envoie_json({"essai": dict(RENDUS.get(n, {})), "vrai": dict(RENDUS.get(n + "@vrai", {}))})
            if p.startswith("/api/pi/"):
                n = p.split("/")[-1]
                if not re.fullmatch(r"[\w-]+", n):
                    return self.send_error(400)
                return self.envoie_json(etat_pi(n))
            if p.startswith("/api/visage/"):
                n = p.split("/")[-1]
                if not re.fullmatch(r"[\w-]+(\.json)?", n):
                    return self.send_error(400)
                base = n[:-5] if n.endswith(".json") else n
                f = os.path.join(MORCEAUX, base, base + ".visage." + ("json" if n.endswith(".json") else "bin"))
                return self.envoie_fichier(f)
            if p == "/api/morceaux":
                out = []
                for n in sorted(os.listdir(MORCEAUX)):
                    f = os.path.join(MORCEAUX, n, "morceau.json")
                    if os.path.isfile(f):
                        out.append(dict(json.load(open(f, encoding="utf-8")), nom=n))
                return self.envoie_json(out)
            if p.startswith("/api/morceau/"):
                n = p.split("/")[-1]
                if not re.fullmatch(r"[\w-]+", n):
                    return self.send_error(400)
                return self.envoie_json(morceau(n))
            if p == "/api/geometrie":
                return self.envoie_json(geometrie())
            if p == "/api/styles":
                return self.envoie_json(styles())
            if p == "/api/visages":
                f = os.path.join(ICI, "visages.json")
                return self.envoie_json(json.load(open(f)) if os.path.exists(f) else {})
            if p.startswith("/media/"):
                n = p.split("/")[-1]
                if not re.fullmatch(r"[\w-]+", n):
                    return self.send_error(400)
                m = json.load(open(os.path.join(MORCEAUX, n, "morceau.json"), encoding="utf-8"))
                return self.envoie_fichier(media_apercu(os.path.join(MORCEAUX, n, m["media"])))
            self.send_error(404)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:
            self.envoie_json({"erreur": str(e)}, 500)

    def do_POST(self):
        p = urllib.parse.unquote(urllib.parse.urlparse(self.path).path)
        m = re.fullmatch(r"/api/(essai|enregistre|envoie|proposition|v2/enregistre|v2/envoie|v2/visage|v2/verifie|proto|rave/enregistre|rave/envoie|rave/nouvelle|rave)/([\w-]+)", p)
        if not m:
            return self.send_error(404)
        # seulement depuis la page elle-même (le serveur n'écoute que sur 127.0.0.1)
        orig = self.headers.get("Origin")
        if orig and not re.fullmatch(r"http://(localhost|127\.0\.0\.1):\d+", orig):
            return self.send_error(403)
        quoi, nom = m.groups()
        try:
            n = int(self.headers.get("Content-Length") or 0)
            corps = json.loads(self.rfile.read(n) or b"null")
            if quoi == "rave" and nom == "boucle":
                return self.envoie_json(rave_boucle(corps))
            if quoi == "rave/enregistre":
                return self.envoie_json(rave_enregistre(nom, corps))
            if quoi == "rave/nouvelle":
                return self.envoie_json(rave_nouvelle(nom, corps))
            if quoi == "rave/envoie":
                return self.envoie_json(rave_envoie(nom))
            if quoi == "rave":
                return self.send_error(404)
            if quoi == "v2/enregistre":
                return self.envoie_json(enregistre_v2(nom, corps))
            if quoi == "v2/verifie":                     # la mise en cours (pas enregistrée) : ses problèmes
                return self.envoie_json({"problemes": [x for x in VM.problemes(corps["mise"]) if x["niv"] != "info"]})
            if quoi == "v2/visage":
                return self.envoie_json(visage_v2(nom, corps))
            if quoi == "v2/envoie":
                return self.envoie_json(envoie_v2(nom))
            if quoi == "proto" and nom == "synchronise":
                return self.envoie_json(synchronise_proto(bool((corps or {}).get("force"))))
            if quoi == "essai":
                return self.envoie_json(essai(nom, corps))
            if quoi == "proposition":
                m = CH.charge(nom)
                return self.envoie_json(depuis_osu.proposition(CH.chemins(m)["beatmap"], f"{m.get('titre', nom)} ({m.get('artiste', '')})"))
            if quoi == "enregistre":
                return self.envoie_json(enregistre(nom, corps))
            return self.envoie_json(envoie(nom))
        except (BrokenPipeError, ConnectionResetError):
            pass
        except SystemExit as e:
            self.envoie_json({"erreur": str(e)}, 400)
        except Exception as e:  # noqa: BLE001
            self.envoie_json({"erreur": f"{type(e).__name__}: {e}"}, 400)


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), H)
    print(f"Aperçu des chorégraphies : http://localhost:{port}", flush=True)
    srv.serve_forever()
