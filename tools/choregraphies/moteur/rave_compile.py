#!/usr/bin/env python3
"""Rave scenes: from the editor's sources to what the Pi plays (2026-12-20, RAVE-EDITEUR.md « Source et compilé »).

The editor writes SOURCES (assets/rave/banque.json, assets/rave/scenes/<id>.mise.json: presets, names, sections,
display data). This compiles them into the minimal files the show control loads (engine/choreo/rave_scenes.py
documents them and holds the guard, verifie_scene / verifie_banque, shared with the Pi):
    assets/rave/banque.rave.json, assets/rave/scenes/<id>.rave.json
Only compiled files go to the Pi. Also here, for the editor only (not in the Pi's engine): the advice on a scene
(avertissements, calques_vides) and the loop preview (boucle).

    python3 moteur/rave_compile.py            compile every scene and the bank, check them
    python3 moteur/rave_compile.py <id>...    those scenes only
"""
import json
import os
import sys

ICI = os.path.dirname(os.path.abspath(__file__))
V3 = os.path.abspath(os.path.join(ICI, "..", "..", ".."))
RAVE = os.path.join(V3, "assets", "rave")
sys.path.insert(0, os.path.join(V3, "engine", "choreo"))
import rave_scenes as RS  # noqa: E402
from rave import vec3  # noqa: E402

NB_ZONES = 5


def section(f, vid):
    for s in f.get("sections") or []:
        if s.get("id") == vid:
            return s
    return None


def _garde(d, permis):
    return {k: v for k, v in (d or {}).items() if k in permis}


def _boucle(lo, presets):
    ev = []
    for q in lo.get("poses") or []:
        ev.append([q["b"], "p", presets.get(q.get("preset"), [])])
    for m in lo.get("marques") or []:
        ev.append([m["b"], "p", [{"dt": 0, **_garde(m, RS.CHAMPS_REGLAGE)}]])
    for x in lo.get("tete") or []:
        ev.append([x["b"], "t", [x["p"], x["v"]]])
    ev.sort(key=lambda e: (float(e[0]), e[1]))
    pals = sorted(([p["b"], {"c1": p["c1"], "c2": p["c2"]}] for p in lo.get("palettes") or []), key=lambda x: float(x[0]))
    return {"L": 4 * max(1, int(lo.get("mesures", 1))), "ev": ev, "palettes": pals or None}


def _boucles(bs, presets):
    return {str(c): _boucle(lo, presets) for c, lo in (bs or {}).items()}


def compile_scene(f):
    """a scene source (.mise.json) -> the compiled scene (only what the show control plays)"""
    presets = {p["id"]: [_garde(m, RS.CHAMPS_MARQUE) for m in p.get("marques") or []] for p in f.get("presets") or []}
    rv = f.get("rave") or {}
    no, k = rv.get("normal") or {}, rv.get("key") or {}
    s_no = section(f, "normal") or {}
    c = {"format": RS.FORMAT_SCENE, "version": RS.VERSION, "id": f["id"],
         "court": f.get("court", f["id"]), "palette": no.get("palette"), "couleur": no.get("couleur"),
         "fond": [_garde(m, RS.CHAMPS_REGLAGE) for m in s_no.get("defauts") or []],
         "fondu": (s_no.get("fondu") or {}).get("du", 0),
         "tete": _garde(no.get("tete"), RS.CHAMPS_TETE), "ecran": _garde(no.get("ecran"), RS.CHAMPS_ECRAN),
         "boucles": _boucles(no.get("boucles"), presets)}
    s_re = section(f, "repos")
    if s_re and s_re.get("defauts"):
        c["repos"] = {"fond": [_garde(m, RS.CHAMPS_REGLAGE) for m in s_re["defauts"]]}
    kt = k.get("tete") or {}
    key = {"fond": [_garde(m, RS.CHAMPS_REGLAGE) for m in (section(f, "key") or {}).get("defauts") or []],
           "couleur": k.get("couleur"), "couleur_tete": kt.get("couleur"), "face": kt.get("face"),
           "boucles": _boucles(k.get("boucles"), presets)}
    if k.get("palette"):
        key["palette"] = k["palette"]
    if k.get("ecran"):
        key["ecran"] = _garde(k["ecran"], RS.CHAMPS_ECRAN)
    c["key"] = key
    RS.verifie_scene(c)
    return c


def compile_banque(b):
    """the bank source -> the compiled bank (the editor's template for new scenes, "key", stays on the PC)"""
    c = {"format": RS.FORMAT_BANQUE, "version": RS.VERSION, **_garde(b, RS.CHAMPS_BANQUE - {"format", "version"})}
    c["reactions"] = {rid: {**_garde(r, RS.CHAMPS_REACTION),
                            "marques": [_garde(m, RS.CHAMPS_MARQUE) for m in r.get("marques") or []]}
                      for rid, r in (b.get("reactions") or {}).items()}
    RS.verifie_banque(c)
    return c


def texte(c):
    """the compiled file's text: compact (one line), stable (a no-op compile gives the same bytes)"""
    return json.dumps(c, ensure_ascii=False, separators=(",", ":"))


def chemin_source(sid, dossier=RAVE):
    return os.path.join(dossier, "scenes", sid + ".mise.json")


def chemin_compile(sid, dossier=RAVE):
    return os.path.join(dossier, "scenes", sid + ".rave.json")


def lit_source(sid, dossier=RAVE):
    return json.load(open(chemin_source(sid, dossier), encoding="utf-8"))


def ids_sources(dossier=RAVE):
    d = os.path.join(dossier, "scenes")
    return sorted(n[:-len(".mise.json")] for n in os.listdir(d) if n.endswith(".mise.json")) if os.path.isdir(d) else []


def _ecrit(chemin, t):
    if os.path.exists(chemin) and open(chemin, encoding="utf-8").read() == t:
        return False
    open(chemin, "w", encoding="utf-8").write(t)
    return True


def ecrit_scene(sid, dossier=RAVE):
    """compile a scene source to its .rave.json; True if the file changed"""
    return _ecrit(chemin_compile(sid, dossier), texte(compile_scene(lit_source(sid, dossier))))


def ecrit_banque(dossier=RAVE):
    b = json.load(open(os.path.join(dossier, "banque.json"), encoding="utf-8"))
    return _ecrit(os.path.join(dossier, "banque.rave.json"), texte(compile_banque(b)))


def _cible_pose(var, c, q):
    return {"type": "pose", "var": var, "cad": str(c), "b": float(q["b"]), "preset": q.get("preset")}


def calques_vides(f):
    """errors: settings (marks without an effect) on a layer no effect is on, per loop: they light nothing.
    A layer counts as filled if the scene's layer settings (normal, rest or key) or anything in the loop put an
    effect on it (the loop turns: an effect posed later in the loop is still there at its start).
    -> [{"niv": "erreur", "regle": "calque_vide", "texte", "cibles": [poses / marks of the loop]}]"""
    out = []
    presets = {p["id"]: p.get("marques") or [] for p in f.get("presets") or []}
    rv = f.get("rave") or {}
    effet = lambda ms: {(z, m["ci"]) for m in ms if m.get("br") for z in range(NB_ZONES) if m["so"] >> z & 1}  # noqa: E731
    noms = ("Arche", "Oreille G", "Oreille D", "Fin G", "Fin D")
    for var in ("normal", "key"):
        fond = effet((section(f, "normal") or {}).get("defauts") or [])
        fond |= effet((section(f, "repos") or {}).get("defauts") or [])
        if var == "key":
            fond |= effet((section(f, "key") or {}).get("defauts") or [])
        for c, lo in ((rv.get(var) or {}).get("boucles") or {}).items():
            porteurs = [(m, _cible_pose(var, c, q)) for q in lo.get("poses") or [] for m in presets.get(q.get("preset"), [])]
            porteurs += [(m, {"type": "marque", "var": var, "cad": str(c), "b": float(m["b"]), "i": i})
                         for i, m in enumerate(lo.get("marques") or [])]
            plein = fond | effet([m for m, _ in porteurs])
            vides, cibles = set(), []
            for m, cb in porteurs:
                if "br" in m or m.get("ci", 0) >= 6:
                    continue
                v = {(z, m["ci"]) for z in range(NB_ZONES) if m["so"] >> z & 1} - plein
                if v:
                    vides |= v
                    if cb not in cibles:
                        cibles.append(cb)
            if vides:
                out.append({"niv": "erreur", "regle": "calque_vide", "cibles": cibles,
                            "texte": f"boucle {NOM_CAD.get(float(c), c)}{' en key time' if var == 'key' else ''} : calque vide, "
                                     f"ces réglages n'allument rien : " + ", ".join(f"{noms[z]} · calque {ca}" for z, ca in sorted(vides))})
    return out


NOM_NIV = {4.0: "à la mesure", 2.0: "à la demi-mesure", 1.0: "au temps", 0.5: "au « et »"}
NOM_CAD = {0.0: "repos", 4.0: "mesure", 2.0: "2 temps", 1.0: "temps", 0.5: "½ temps"}


def _niveau(b):
    for n in (4.0, 2.0, 1.0, 0.5):
        if abs(b / n - round(b / n)) < 1e-6:
            return n
    return 0.25


def _pos(b):
    """beat b of a loop as the editor writes it: bar.beat (from 1), with « et » for a half beat"""
    m, r = divmod(b, 4.0)
    t = int(r + 1e-6)
    return f"{int(m) + 1}.{t + 1}" + (" et" if abs(r - t - 0.5) < 1e-6 else ("" if abs(r - t) < 1e-6 else f"+{r - t:.2f}"))


def avertissements(f, bpm=174, tristes=()):
    """advice on a scene (the user's rules, 2026-12-19; body-parts roles); nothing is forbidden, a loop is free:
    - a loop looks like its cadence: hits on its points only, and the points of one level all alike (the bar, and
      at ½ beat the beat vs the « and », may differ), unless the scene is irregular ("rave": {"irregulier": true});
    - a hit's fall must not cover the next hit on the same LEDs and layer (the second barely shows);
    - no sad faces (SAD, FROWN, DOUBT, XEYES); a head effect once a bar at most.
    -> [{"niv": "avertissement", "regle", "texte", "cibles": [{"type": "boucle" | "pose" | "marque" | "tete" |
       "scene", "var", "cad"?, "b"?, "preset"? | "i"?}]}]"""
    out = []

    def avis(regle, texte, cibles):
        for x in out:
            if x["texte"] == texte:
                x["cibles"] += [c for c in cibles if c not in x["cibles"]]
                return
        out.append({"niv": "avertissement", "regle": regle, "texte": texte, "cibles": list(cibles)})
    rv = f.get("rave") or {}
    presets = {p["id"]: p for p in f.get("presets") or []}
    bl = 60000.0 / bpm
    for var in ("normal", "key"):
        ou = " en key time" if var == "key" else ""
        for c, lo in ((rv.get(var) or {}).get("boucles") or {}).items():
            cad = float(c)
            nom = f"boucle {NOM_CAD.get(cad, c)}{ou}"
            boucle_c = {"type": "boucle", "var": var, "cad": str(c)}
            poses = lo.get("poses") or []
            if cad and not rv.get("irregulier"):
                par = {}
                for q in poses:
                    b = float(q["b"])
                    if abs(b / cad - round(b / cad)) > 1e-6:
                        avis("cadence", f"{nom} : un coup en {_pos(b)}, entre deux points de la cadence", [_cible_pose(var, c, q)])
                        continue
                    par.setdefault(b, set()).add(q.get("preset"))
                # les points hors mesure se ressemblent tous (à ½ temps : les temps entre eux, les « et » entre eux)
                groupe = lambda b: "et" if cad == 0.5 and _niveau(b) == 0.5 else "temps"  # noqa: E731
                pts = [x * cad for x in range(int(round(4 * lo.get("mesures", 1) / cad))) if _niveau(x * cad) < 4.0]
                for g in ("temps", "et"):
                    jeux = {frozenset(par.get(b, set())) for b in pts if groupe(b) == g}
                    if len(jeux) > 1:
                        avis("cadence", f"{nom} : les {'« et »' if g == 'et' else 'temps'} ne jouent pas tous la même chose : "
                             "un temps de la mesure ne ressemble pas aux autres", [boucle_c])
            # retombées qui couvrent le coup suivant
            # (beat, mark, level of its pose, target): a stronger point's fall over a weaker point's hit (a preset's
            # own double hit is its design; one preset on two points is alike)
            coups = []
            for q in poses:
                for m in (presets.get(q.get("preset")) or {}).get("marques") or []:
                    coups.append((float(q["b"]) + float(m.get("dt", 0)), m, (_niveau(float(q["b"])), q.get("preset")),
                                  _cible_pose(var, c, q)))
            for i, m in enumerate(lo.get("marques") or []):
                coups.append((float(m["b"]), m, (_niveau(float(m["b"])), i),
                              {"type": "marque", "var": var, "cad": str(c), "b": float(m["b"]), "i": i}))
            L = 4.0 * lo.get("mesures", 1)
            for x, m, o, cb in coups:
                if not ("du" in m and m.get("i") == 0 and "br" not in m):
                    continue
                for x2, m2, o2, cb2 in coups:
                    ecart = (x2 - x) % L
                    if o2[0] < o[0] and o2[1] != o[1] and 0 < ecart and m2.get("i", 0) > 0 and "br" not in m2 \
                            and m["so"] & m2["so"] and m["ci"] == m2["ci"] and m["du"] > 0.8 * ecart * bl:
                        avis("retombee", f"{nom} : la retombée de {_pos(x % L)} ({m['du']} ms, calque {m['ci']}) couvre le "
                             f"coup de {_pos(x2 % L)} : il se verra à peine", [cb, cb2])
            effets = sorted(float(x["b"]) for x in lo.get("tete") or [] if x.get("p") == "effect")
            trop = [b2 for b1, b2 in zip(effets, effets[1:]) if b2 - b1 < 4 - 1e-6]
            if trop:
                avis("tete", f"{nom} : plus d'un effet de tête par mesure : c'est trop",
                     [{"type": "tete", "var": var, "cad": str(c), "b": b} for b in trop])
    for var in ("normal", "key"):
        te = (rv.get(var) or {}).get("tete") or {}
        for k in ("face", "face_micro"):
            if te.get(k) is not None and te[k] in tristes:
                avis("visage", f"tête{' du key time' if var == 'key' else ''} : un visage triste ou fatigué",
                     [{"type": "scene", "var": var}])
    return out


# -------------------------------------------------------------------- the editor's loop preview (RAVE-EDITEUR.md)
def boucle(rv, fichier, cadence, key, bpm, debut_ms=1000):
    """what the show control derives for a loop of a scene file, for the show editor's timeline (no clock, no
    sending): {"tempo", "mesures", "source" ("normal" | "key": whose loop it is), "sections", "palettes", "tete"
    (only what the scene gives: face, head palette; "auto": true), "ecrans", "duree_ms"}. The loop's own content
    (poses, marks, head effects) the editor takes from the file. rv: a Rave (rv.p.config_uniforms for the screens'
    colours); the scene is taken from the file, so unsaved edits show."""
    sc = RS.interne(compile_scene(fichier))
    rv.scenes[sc["id"]] = sc
    rv.cadence, rv.key = float(cadence), bool(key)
    rvf = fichier.get("rave") or {}
    ck = next((c for c in ((rvf.get("key") or {}).get("boucles") or {}) if abs(float(c) - rv.cadence) < 1e-9), None) \
        if rv.key else None
    source = "key" if ck is not None else "normal"
    bo = rv.boucle_de(sc)
    lo = next((v for c, v in ((rvf.get(source) or {}).get("boucles") or {}).items()
               if abs(float(c) - rv.cadence) < 1e-9), None)
    mesures = int((lo or {}).get("mesures") or (2 if rv.cadence == 0 else 1))
    bl = 60000.0 / bpm
    t_de = lambda b: round(debut_ms + b * bl)  # noqa: E731
    fin = 4 * mesures
    v = rv.vue(sc)
    sections = []
    for vid, mode in (("normal", "bloc"), ("repos", "remplace"), ("key", "remplace")):
        s = section(fichier, vid)
        if not s or (vid == "repos" and rv.cadence != 0) or (vid == "key" and not rv.key):
            continue
        sections.append({**s, "mode": mode, "t": debut_ms})
    tete, palettes, ecrans = [], [], []
    # le visage de la scène et les couleurs de départ de la tête sont posés à 0, avant la boucle (qui commence à
    # debut_ms) : le visage de l'aperçu est rendu d'avance par le firmware depuis DEFAULT, et la boucle rejouerait
    # sinon le passage DEFAULT → visage à chaque tour, alors que la régie ne l'envoie qu'une fois
    face = rv.face_maintenant(sc)
    if face is not None:
        tete.append({"t": 0, "p": "face", "v": face})
    tete.append({"t": 0, "p": "effect", "v": 0})
    ec = v.get("ecran") or {}
    uni = rv.p.config_uniforms(ec["shader"]) if ec.get("shader") else {}

    def couleurs_ecran(pal):
        r = {}
        for u, d in (uni or {}).items():
            if isinstance(d, dict) and d.get("externalColor"):
                r[u] = {"type": "vec3", "v": vec3(pal["c1"])}
            elif isinstance(d, dict) and d.get("externalColorAnalogous"):
                r[u] = {"type": "vec3", "v": vec3(pal["c2"])}
        return r

    def pas_de_couleur(b, pal, du):
        palettes.append({"t": t_de(b), "c1": pal["c1"], "c2": pal["c2"], "du": int(du)})
        if rv.couleur_tete(sc) is None:
            tete.append({"t": t_de(b) if b > 0 else 0, "p": "palette", "v": rv.palette_tete(sc, pal)})
        r = couleurs_ecran(pal)
        if r and b > 0:
            ecrans.append({"t": t_de(b), "r": r})

    pas_de_couleur(0.0, rv.palette_a(sc, 0.0), 80)
    if ec.get("shader"):
        # trd 0 : la boucle montre la scène installée (la transition d'entrée ne se rejoue pas à chaque tour)
        ecrans.insert(0, {"t": t_de(0), "shader": ec["shader"], "trd": 0,
                          "r": {**{u: {"type": "vec3" if isinstance(x, list) else "float", "v": x}
                                   for u, x in (ec.get("r") or {}).items()}, **couleurs_ecran(rv.palette_a(sc, 0.0))}})
    pc = rv.pas_couleur(sc)
    if bo and bo["palettes"]:
        for x, _ in bo["palettes"]:
            if 0 < x < fin:
                pas_de_couleur(x, rv.palette_a(sc, x), 80)
    elif pc:
        b = pc
        while b < fin - 1e-9:
            if rv.cadence == 0:
                pas_de_couleur(b, rv.palette_a(sc, b + pc), bl * pc)
            else:
                pas_de_couleur(b, rv.palette_a(sc, b), 80)
            b += pc
    for i, x in enumerate(tete):
        x["id"], x["auto"] = f"h{i}", True
    for i, x in enumerate(ecrans):
        x["id"] = f"e{i}"
    return {"tempo": [{"t": debut_ms, "bl": bl, "mesure": 4}], "mesures": mesures, "source": source,
            "sections": sections, "palettes": palettes, "tete": sorted(tete, key=lambda x: x["t"]), "ecrans": ecrans,
            "duree_ms": round(debut_ms + fin * bl)}


if __name__ == "__main__":
    voulues = sys.argv[1:] or ids_sources()
    erreurs = 0
    for sid in voulues:
        try:
            print(("compilé   " if ecrit_scene(sid) else "inchangé  ") + sid)
        except (RS.Refus, KeyError, ValueError) as e:
            erreurs += 1
            print(f"REFUSÉ    {sid} : {e}")
    if not sys.argv[1:]:
        print(("compilée  " if ecrit_banque() else "inchangée ") + "banque")
    sys.exit(1 if erreurs else 0)
