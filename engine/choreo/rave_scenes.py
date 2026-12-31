"""The rave bank as the show control loads it (2026-12-20): COMPILED files only. The editor's sources (banque.json,
scenes/<id>.mise.json: presets, names, sections, display data) stay on the PC; tools/choregraphies/moteur/
rave_compile.py compiles them into these minimal files, and only these go to the Pi
(tools/choregraphies/RAVE-EDITEUR.md, « Source et compilé »).

    <dossier>/banque.rave.json : {"format": "rave-banque", "version": 1, "tempo", "palette": {c1, c2}, "micros",
                                  "attente": scene id, "strobe", "boutons", "reactions"}
    <dossier>/scenes/<id>.rave.json :
        {"format": "rave-scene", "version": 1, "id", "court" (its name on the OLED),
         "palette": {c1, c2}, "couleur": colour move | null, "fond": [layer settings], "fondu": ms,
         "tete": {"face", "face_micro"?, "palette"?}, "ecran": {"shader"?, "r"?},
         "boucles": {cadence: loop}, "repos"?: {"fond": [...]},
         "key": {"fond", "couleur", "couleur_tete", "face", "boucles", "palette"?, "ecran"?}}
    loop = {"L": beats, "ev": [[beat, "p", [marks, dt in beats from the event]] | [beat, "t", [param, value]]],
            "palettes": [[beat, {c1, c2}]] | null}

verifie_banque / verifie_scene are the guard: the PC runs them before sending, the Pi when loading; a file with an
unknown field, a wrong version or a wrong type is refused (the scene is left out, the bank does not load). A source
file (.mise.json) on the Pi is ignored.
"""
import json
import os

FORMAT_SCENE, FORMAT_BANQUE, VERSION = "rave-scene", "rave-banque", 1
CADENCES = ("0", "4", "2", "1", "0.5")
# a mark's fields (the editor's mise.js nettoie + dt): what the show control encodes to the ESP32
CHAMPS_MARQUE = {"dt", "so", "ci", "br", "re", "A", "B", "i", "me", "le", "mod", "fin", "de", "du", "cb", "pendant"}
CHAMPS_REGLAGE = CHAMPS_MARQUE - {"dt"}            # a section's default (fond): no time
CHAMPS_SCENE = {"format", "version", "id", "court", "palette", "couleur", "fond", "fondu", "tete", "ecran",
                "boucles", "repos", "key"}
CHAMPS_KEY = {"fond", "couleur", "couleur_tete", "face", "boucles", "palette", "ecran"}
CHAMPS_TETE = {"face", "face_micro", "palette"}
CHAMPS_ECRAN = {"shader", "r"}
CHAMPS_BANQUE = {"format", "version", "tempo", "palette", "micros", "attente", "strobe", "boutons", "reactions"}
CHAMPS_REACTION = {"marques", "tete"}
TETE_PARAMS = {"face", "effect", "palette", "bright"}


class Refus(ValueError):
    pass


def _cles(o, permis, ou):
    if not isinstance(o, dict):
        raise Refus(f"{ou} : un objet attendu")
    trop = set(o) - permis
    if trop:
        raise Refus(f"{ou} : champs inconnus {sorted(trop)} (une donnée d'éditeur ?)")


def _marques(ms, ou, permis=CHAMPS_MARQUE):
    if not isinstance(ms, list):
        raise Refus(f"{ou} : une liste de marques attendue")
    for i, m in enumerate(ms):
        _cles(m, permis, f"{ou}[{i}]")
        if not isinstance(m.get("so"), int) or not isinstance(m.get("ci"), int):
            raise Refus(f"{ou}[{i}] : so et ci (entiers) manquent")


def _palette(p, ou):
    _cles(p, {"c1", "c2"}, ou)


def _boucles(bs, ou):
    _cles(bs, set(CADENCES), ou)
    for c, lo in bs.items():
        o = f"{ou}.{c}"
        _cles(lo, {"L", "ev", "palettes"}, o)
        if lo.get("L") not in (4, 8, 16):
            raise Refus(f"{o} : longueur {lo.get('L')} (4, 8 ou 16 temps)")
        for j, e in enumerate(lo.get("ev") or []):
            if not (isinstance(e, list) and len(e) == 3 and isinstance(e[0], (int, float)) and e[1] in ("p", "t")):
                raise Refus(f"{o}.ev[{j}] : [temps, \"p\" | \"t\", contenu] attendu")
            if e[1] == "p":
                _marques(e[2], f"{o}.ev[{j}]")
            elif not (isinstance(e[2], list) and len(e[2]) == 2 and e[2][0] in TETE_PARAMS):
                raise Refus(f"{o}.ev[{j}] : [paramètre de tête, valeur] attendu")
        for j, x in enumerate(lo.get("palettes") or []):
            if not (isinstance(x, list) and len(x) == 2):
                raise Refus(f"{o}.palettes[{j}] : [temps, palette] attendu")
            _palette(x[1], f"{o}.palettes[{j}]")


def verifie_scene(c):
    """the guard on a compiled scene; raises Refus"""
    _cles(c, CHAMPS_SCENE, "scène")
    if c.get("format") != FORMAT_SCENE or c.get("version") != VERSION:
        raise Refus(f"scène : format {c.get('format')} v{c.get('version')} (attendu {FORMAT_SCENE} v{VERSION})")
    ou = f"scène {c.get('id')}"
    for k in ("id", "court"):
        if not isinstance(c.get(k), str):
            raise Refus(f"{ou} : {k} manque")
    if c.get("palette") is not None:
        _palette(c["palette"], f"{ou}.palette")
    _marques(c.get("fond") or [], f"{ou}.fond", CHAMPS_REGLAGE)
    _cles(c.get("tete") or {}, CHAMPS_TETE, f"{ou}.tete")
    _cles(c.get("ecran") or {}, CHAMPS_ECRAN, f"{ou}.ecran")
    _boucles(c.get("boucles") or {}, f"{ou}.boucles")
    if "repos" in c:
        _cles(c["repos"], {"fond"}, f"{ou}.repos")
        _marques(c["repos"].get("fond") or [], f"{ou}.repos.fond", CHAMPS_REGLAGE)
    k = c.get("key") or {}
    _cles(k, CHAMPS_KEY, f"{ou}.key")
    _marques(k.get("fond") or [], f"{ou}.key.fond", CHAMPS_REGLAGE)
    _boucles(k.get("boucles") or {}, f"{ou}.key.boucles")
    if k.get("palette") is not None:
        _palette(k["palette"], f"{ou}.key.palette")
    _cles(k.get("ecran") or {}, CHAMPS_ECRAN, f"{ou}.key.ecran")


def verifie_banque(b):
    """the guard on the compiled bank; raises Refus"""
    _cles(b, CHAMPS_BANQUE, "banque")
    if b.get("format") != FORMAT_BANQUE or b.get("version") != VERSION:
        raise Refus(f"banque : format {b.get('format')} v{b.get('version')} (attendu {FORMAT_BANQUE} v{VERSION})")
    for rid, r in (b.get("reactions") or {}).items():
        _cles(r, CHAMPS_REACTION, f"banque.reactions.{rid}")
        _marques(r.get("marques") or [], f"banque.reactions.{rid}.marques")


def _boucles_internes(bs):
    out = {}
    for k, lo in (bs or {}).items():
        ev = [(float(e[0]), e[1], tuple(e[2]) if e[1] == "t" else e[2]) for e in lo.get("ev") or []]
        pals = [(float(x), p) for x, p in lo["palettes"]] if lo.get("palettes") else None
        out[float(k)] = {"L": float(lo["L"]), "ev": ev, "palettes": pals}
    return out


def interne(c):
    """a compiled scene -> the show control's own shape (rave.py): cadences as floats, events as tuples"""
    sc = {k: v for k, v in c.items() if k not in ("format", "version")}
    sc["boucles"] = _boucles_internes(c.get("boucles"))
    sc["key"] = {**(c.get("key") or {}), "boucles": _boucles_internes((c.get("key") or {}).get("boucles"))}
    sc.setdefault("fond", [])
    sc.setdefault("tete", {})
    sc.setdefault("ecran", {})
    return sc


def ids(dossier):
    d = os.path.join(dossier, "scenes")
    return sorted(n[:-len(".rave.json")] for n in os.listdir(d) if n.endswith(".rave.json")) if os.path.isdir(d) else []


def charge(dossier, log=print):
    """the bank as rave.Rave takes it: the compiled bank, with its compiled scenes in the show control's shape.
    A scene the guard refuses is left out (and said); a refused bank raises Refus."""
    b = json.load(open(os.path.join(dossier, "banque.rave.json"), encoding="utf-8"))
    verifie_banque(b)
    scenes = []
    for sid in ids(dossier):
        try:
            c = json.load(open(os.path.join(dossier, "scenes", sid + ".rave.json"), encoding="utf-8"))
            verifie_scene(c)
            scenes.append(interne(c))
        except (Refus, ValueError, OSError) as e:
            log(f"rave: scène {sid} refusée : {e}")
    b = {k: v for k, v in b.items() if k not in ("format", "version")}
    b["scenes"] = scenes
    return b
