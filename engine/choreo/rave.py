"""Rave mode of the show control (2026-12-19): the wearer plays scenes live with the gamepad, on a tempo they tap.

A rave IS a spectacle session (tools/choregraphies/SPECTACLE-PROTOCOLE.md §9): the same marks to the ESP32, the same
music clock to the screens, the same head orders; only the clock changes: no song, a free clock that runs by itself,
on the tempo tapped on the gamepad (integer BPM, beat 1 = the first tap, nudged by 20 ms steps).

Scenes come from the rave bank (assets/rave/: banque.rave.json and scenes/<id>.rave.json, COMPILED on the PC from
the show editor's sources by tools/choregraphies/moteur/rave_compile.py; rave_scenes.py loads and checks them,
tools/choregraphies/RAVE-EDITEUR.md). The editor's preview and advice live with the compiler, not here. Rave takes
    {"tempo": 174, "palette": {"c1", "c2"}, "micros": false, "attente": scene id, "scenes": [scene],
     "reactions": {id: reaction}, "strobe": {...},
     "boutons": {"jeu": [{button: scene id} x 2], "tempo": {button: reaction id}}}
with its scenes in this shape (rave_scenes.interne):
    scene = {"id", "court" (OLED), "palette": {"c1", "c2"},
             "couleur": {"mouvement": "echange" | "complement" | "roue", "niveau": beats, "pas": degrees},
             "fond": [layer settings, as a section's defaults], "fondu": ms,
             "boucles": {cadence: loop} (rave_scenes.interne; a cadence it has no loop for plays nothing),
             "repos": {"fond": [layer settings over the scene's, at the rest cadence: it floats]},
             "tete": {"face", "face_micro" (with the mics), "palette": "c1,c2"},
             "key": {its whole key time: "fond" (layer settings that replace the scene's on the
                     zones and layers they name), "palette", "couleur" (colour move; null: none),
                     "boucles" (per cadence; else the normal loop), "face", "couleur_tete" (head colour index; null: the
                     palette),
                     "ecran"}, "ecran": {"shader", "r": {uniform: value}}}
    reaction = {"marques": [marks with dt], "tete": effect}
The loops (2026-12-19, RAVE-EDITEUR.md « Refonte »): a scene has one loop per cadence (L1 / R1), 1, 2 or 4 bars
long, drawn in the editor's timeline; it runs on the bars of the clock (beat 0 = a downbeat). Changing the cadence
or the key time switches the loop from the next beat not sent yet, in phase (no shift). Colours may be roles ("c1", "c2", "c1m", "c2m", "c1s", "c2s"), resolved with the scene's
palette at that beat (its colour move; the room's hue with the ambient light; turning every beat in key time).

Controls (from protogen/rave/input {"b": button, "v": 1 pressed | 0 released}, sent by the controllerbridge):
    OPTIONS switches the controls between "tempo" and "jeu" (only the controls: what plays does not change).
    tempo: CROIX tap (and a reaction), HAUT / BAS +/- 1 BPM, GAUCHE / DROITE +/- 20 ms, CARRE / TRIANGLE / ROND
           reactions, SHARE ambient light on / off.
    jeu:   the 8 buttons select a scene (SHARE: the second set), R2 held plays it from the next beat: that beat is 0,
           held up to beat 2 it stays, released before it goes away (a fake drop).
    both:  L1 / R1 cadence of the coups (bar, 2 beats, beat, half beat), L2 strobe while held, L3 key time
           (rainbow; on / off, ends when a new scene is validated).
    PS held 3 s leaves the rave (handled by the controllerbridge).
"""
import colorsys
import json
import math
import os
import random
import time

import marques2 as mq

CADENCES = [0.0, 4.0, 2.0, 1.0, 0.5]       # beats between two coups: rest (no coups: it floats), bar, 2 beats,
                                           # beat, half beat
NIVEAUX = (4.0, 2.0, 1.0, 0.5)
REPOS_COULEUR = 16.0                       # at rest, beats between two colour steps at least (they glide)
CADENCE_NOM = {0.0: "repos", 4.0: "1 mes", 2.0: "2 t", 1.0: "1 t", 0.5: "1/2 t"}
AVANCE_MS = 300                            # marks are sent this far ahead (short: a cancel must land fast)
RETARD_MIN_MS = 60                         # a "now" mark is placed this far ahead (transport to the ESP32)
HEAD_LEAD_MS = 120
ECRAN_LEAD_MS = 150
TAP_RESET_S = 2.0                          # a pause longer than this starts a new tap series
NUDGE_MS = 20
VALIDE_TEMPS = 2                           # R2 held up to this beat after the launch: the scene stays
NB_SORTIES, NB_CALQUES, NIVEAU = 5, 6, 240
ROLES = {"c1": 1.0, "c2": 1.0, "c1m": 0.6, "c2m": 0.6, "c1s": 0.3, "c2s": 0.3}
JEU_BOUTONS = ("HAUT", "DROITE", "BAS", "GAUCHE", "TRIANGLE", "ROND", "CROIX", "CARRE")


def assombrit(h, f):
    return "".join(f"{round(int(h[k:k + 2], 16) * f):02x}" for k in (0, 2, 4))


def vec3(h):
    return [round(int(h[k:k + 2], 16) / 255, 3) for k in (0, 2, 4)]


class Horloge:
    """the free clock: ms since the rave started, a tempo (integer BPM) and a downbeat"""

    def __init__(self, bpm):
        self.t0 = time.monotonic()
        self.bpm = int(bpm)
        self.origine = 0.0                 # pos (ms) of a downbeat
        self.taps = []
        self.ancrage = None                # set by the taps: the tempo was given by the wearer

    def pos(self):
        return (time.monotonic() - self.t0) * 1000.0

    @property
    def bl(self):
        return 60000.0 / self.bpm

    def temps(self, pos):
        return (pos - self.origine) / self.bl

    def ms(self, temps):
        return self.origine + temps * self.bl

    def regle_bpm(self, bpm):
        """a new tempo, keeping where we are in the bar"""
        pos = self.pos()
        b = self.temps(pos)
        self.bpm = max(40, min(250, int(bpm)))
        self.origine = pos - b * self.bl

    def decale(self, ms):
        self.origine += ms

    def tap(self):
        """a tap: beat 1 of the series is its first tap; from 3 taps on, the tempo (integer) and the phase that
        best fit them. Returns True when the tempo changed."""
        p = self.pos()
        if self.taps and p - self.taps[-1] > TAP_RESET_S * 1000:
            self.taps = []
        self.taps.append(p)
        self.taps = self.taps[-16:]
        if len(self.taps) < 3:
            if len(self.taps) == 1:        # the first tap is a downbeat already: the bar starts there
                self.origine = p
            return False
        n = len(self.taps)
        ecarts = sorted(self.taps[i + 1] - self.taps[i] for i in range(n - 1))
        med = ecarts[len(ecarts) // 2]
        self.bpm = max(40, min(250, int(round(60000.0 / med))))
        bl = self.bl
        # phase: the grid of this tempo that passes closest to the taps (beat 1 = first tap of the series)
        self.origine = sum(t - i * bl for i, t in enumerate(self.taps)) / n
        self.ancrage = time.time()
        return True


class SessionRave:
    """the ESP32 side: a spectacle session fed by the rave (same messages, see choreo_player.Spectacle)"""

    def __init__(self, player, rave):
        self.p, self.rave = player, rave
        self.session = f"{random.getrandbits(32):08x}"
        self.seq = 0
        self.sent = {}
        self.next_heure = 0.0
        self.resync = False

    def pub(self, sujet, contenu):
        self.p.c.publish("protogen/visor/esp/spectacle/" + sujet, contenu)

    def send(self, marks):
        for b64 in mq.paquets(marks):
            payload = f"{self.session},{self.seq},{b64}"
            self.sent[self.seq] = (payload, time.time())
            self.pub("marques", payload)
            self.seq += 1

    def start(self, pos):
        self.pub("stop", "")
        self.pub("debut", self.session)
        self.heure(pos)

    def saut(self, pos):
        """empty the ESP32's queue and its zones (they go dark), then the state is sent again"""
        self.sent.clear()
        self.pub("saut", f"{self.session},{int(pos)},{self.seq}")

    def heure(self, pos):
        h = self.rave.h
        # a FIXED downbeat: the ESP32 phases its modulations from it; the last downbeat (as before) moved every bar
        # and made a modulation longer than a bar jump on every 1 (2026-12-19)
        self.pub("heure", f"{self.session},{int(pos)},{int(h.bl * 1000)},{h.origine:.1f},4")

    def tick(self, pos):
        now = time.time()
        st = self.p.esp_status()
        if st and st.get("session") == self.session:
            if st.get("etat") == "rendu" and not self.resync:
                self.resync = True
                self.saut(pos)
                self.send(self.rave.etat(pos + RETARD_MIN_MS))
            elif st.get("etat") == "joue":
                self.resync = False
            recu = st.get("recu", -1)
            for n in [n for n in self.sent if n <= recu]:
                del self.sent[n]
            if self.sent:
                first = min(self.sent)
                if now - self.sent[first][1] > 0.5:
                    for n in sorted(self.sent):
                        payload, _ = self.sent[n]
                        self.sent[n] = (payload, now)
                        self.pub("marques", payload)
        if now >= self.next_heure:
            self.heure(pos)
            self.next_heure = now + 0.1

    def stop(self):
        self.pub("stop", self.session)



def remplace_fond(fond, dessus):
    """layer settings dessus over fond: on the zones and layers dessus names, fond's settings are dropped (not
    merged: a key time's layer starts from its own setting)"""
    pris = {}
    for d in dessus:
        pris[d["ci"]] = pris.get(d["ci"], 0) | d["so"]
    out = []
    for d in fond:
        reste = d["so"] & ~pris.get(d["ci"], 0)
        if reste:
            out.append({**d, "so": reste})
    return out + list(dessus)


def niveau(b):
    """the rhythmic level of beat b (beats from a downbeat): 4 bar, 2 half bar, 1 beat, 0.5 half beat"""
    for n in NIVEAUX:
        if abs(b / n - round(b / n)) < 1e-6:
            return n
    return 0.25


def _hsv(h):
    return colorsys.rgb_to_hsv(*(int(h[k:k + 2], 16) / 255 for k in (0, 2, 4)))


def _hex(hh, s, v):
    return "".join(f"{round(x * 255):02x}" for x in colorsys.hsv_to_rgb(hh % 1.0, s, v))


def tourne(h, deg):
    """the same colour, its hue turned by deg degrees"""
    hh, s, v = _hsv(h)
    return _hex(hh + deg / 360.0, s, v)


class Rave:
    def __init__(self, player, banque):
        self.p = player
        self.B = banque
        self.scenes = {s["id"]: s for s in banque["scenes"]}
        self.h = Horloge(banque.get("tempo", 174))
        self.esp = SessionRave(player, self)
        self.micros = bool(banque.get("micros"))
        self.ambiante = False              # colours follow the ambient light sensor
        self.lumiere = None                # last ambient colour (hex, bright and saturated)
        self.key = False                   # key time (L3): rainbow
        self.mode = "tempo"                # the controls: "tempo" or "jeu"
        self.jeu = 0                       # which set of 8 scenes
        self.cadence = 1.0
        self.selection = None              # scene id the wearer selected
        self.courante = None               # {"scene", "debut" (beat)}
        self.essai = None                  # R2 held: {"scene", "debut", "avant"}
        self.joue_jusqua = None            # the loop is played up to this beat (None: nothing plays)
        self.courante_debut = None         # beat the playing scene started
        self.couleur_suivante = None       # beat of the next colour step
        self.attente = []                  # [(t ms, mark)] marks to send later (stops of "pendant")
        self.tete_file = []                # [(t ms, param, value)]
        self.ecran_file = []               # [(t ms, kind, value)]: ("scene", sid) or ("couleurs", palette)
        self.strobe = False
        self.ecran_courant = None
        self.dernier_clock = 0.0
        self.oled_dernier = ""
        self.oled_t = 0.0
        self.ps_depuis = None

    # ---------------------------------------------------------------- colours
    def palette_base(self, sc, p=None):
        """the scene's palette (or p); with the ambient light on, its first colour takes the room's hue and the
        second keeps its distance on the hue circle (the scene's character stays)"""
        p = dict(p or (sc or {}).get("palette") or self.B.get("palette") or {"c1": "1060ff", "c2": "8fd0ff"})
        if self.ambiante and self.lumiere:
            h1, s1, v1 = _hsv(p["c1"])
            h2, s2, v2 = _hsv(p["c2"])
            hl = _hsv(self.lumiere)[0]
            p = {"c1": _hex(hl, s1, v1), "c2": _hex(hl + (h2 - h1), s2, v2)}
        return p

    # ---------------------------------------------------------------- key time
    def cle(self, sc):
        """the key time of scene sc (a scene file carries its whole key time)"""
        return (sc or {}).get("key") or {}

    def vue(self, sc):
        """the scene as it plays now: at the rest cadence, its rest ambiance over it; in key time, its key time
        over that"""
        if not sc or sc.get("_vue"):
            return sc
        if not self.key and self.cadence != 0:
            return sc
        v = dict(sc, _vue=True)
        repos = (sc.get("repos") or {}).get("fond") if self.cadence == 0 else None
        if repos:
            v["fond"] = remplace_fond(sc.get("fond") or [], repos)
        if self.key:
            self.vue_key(sc, v)
        mv = v.get("couleur") or {}
        if self.cadence == 0 and mv.get("mouvement"):
            # at rest the colours glide over 4 bars at least: a step on every bar would mark the time
            v["couleur"] = {**mv, "niveau": max(float(mv.get("niveau", 4)), REPOS_COULEUR)}
        return v

    def vue_key(self, sc, v):
        """the key time of sc over the view v"""
        k = self.cle(sc)
        if k.get("fond") is not None:
            v["fond"] = remplace_fond(v.get("fond") or [], k["fond"])
        for c in ("palette", "ecran"):
            if k.get(c):
                v[c] = k[c]
        if "couleur" in k:
            v["couleur"] = k["couleur"]
        return v

    def boucle_de(self, sc):
        """the loop playing now: the key time's for this cadence, else the scene's (None: nothing plays)"""
        if not sc:
            return None
        if self.key:
            b = ((self.cle(sc).get("boucles")) or {}).get(self.cadence)
            if b is not None:
                return b
        return (sc.get("boucles") or {}).get(self.cadence)

    def couleur_tete(self, sc):
        """the head's colour index now (None: the scene's palette)"""
        return self.cle(sc).get("couleur_tete") if self.key else None

    def palette_a(self, sc, b):
        """the palette at beat b: the scene's colour move (swap, wheel, complement) steps on its level (in key time,
        the key time's move)"""
        bo = self.boucle_de(sc)
        sc = self.vue(sc)
        if bo and bo["palettes"]:
            # the loop's own colours (over the colour move): the last change at or before b in the loop
            ph = b % bo["L"]
            pal = [p for x, p in bo["palettes"] if x <= ph + 1e-6]
            return self.palette_base(sc, pal[-1] if pal else bo["palettes"][-1][1])
        p = self.palette_base(sc)
        mv = (sc or {}).get("couleur") or {}
        sorte = mv.get("mouvement")
        if not sorte:
            return p
        n = math.floor(b / mv.get("niveau", 4) + 1e-6)
        if sorte == "echange" and n % 2:
            return {"c1": p["c2"], "c2": p["c1"]}
        if sorte == "complement" and n % 2:
            return {"c1": tourne(p["c1"], 180), "c2": tourne(p["c2"], 180)}
        if sorte == "roue":
            d = mv.get("pas", 30) * n
            return {"c1": tourne(p["c1"], d), "c2": tourne(p["c2"], d)}
        return p

    def pas_couleur(self, sc):
        """beats between two colour steps of the colour move (None: the colours do not move, or the loop gives its
        own)"""
        bo = self.boucle_de(sc)
        if bo and bo["palettes"]:
            return None
        sc = self.vue(sc)
        mv = (sc or {}).get("couleur") or {}
        return float(mv.get("niveau", 4)) if mv.get("mouvement") else None

    @staticmethod
    def couleur(c, pal):
        if c not in ROLES:
            return c
        base = pal["c1"] if c.startswith("c1") else pal["c2"]
        return base if ROLES[c] == 1.0 else assombrit(base, ROLES[c])

    def resout(self, m, pal):
        m = dict(m)
        for k in ("A", "B"):
            if k in m:
                m[k] = self.couleur(m[k], pal)
        return m

    def palette_tete(self, sc, pal):
        te = (sc or {}).get("tete") or {}
        return ",".join(self.couleur(x, pal) for x in (te.get("palette") or "c1,c2").split(","))

    # ---------------------------------------------------------------- marks
    def marques_fond(self, scene, t, fondu, pal):
        """a scene's background at t: like a "bloc" section of the editor (mise.js marquesSection): every layer of
        every zone starts again from its setting, or from nothing"""
        regl = {}
        for d in scene.get("fond") or []:
            for s in range(NB_SORTIES):
                if not d["so"] & (1 << s):
                    continue
                k = (s, d["ci"])
                avant = regl.get(k, {}).get("re")
                regl[k] = {**regl.get(k, {}), **{c: v for c, v in d.items() if c not in ("so", "ci")}}
                if d.get("re") and avant:
                    regl[k]["re"] = {**avant, **d["re"]}
        voulu = []
        for s in range(NB_SORTIES):
            for ca in range(NB_CALQUES):
                v = regl.get((s, ca), {})
                c = {"br": v.get("br", 0), "A": v.get("A", "ffffff"), "B": v.get("B", "000000"), "i": v.get("i", 255),
                     "me": v.get("me", 0), "le": v.get("le", 0), "fin": [0, 1, 2, 3, 4, 5, 6, 7, 8]}
                if v.get("re"):
                    c["re"] = v["re"]
                if v.get("mod"):
                    c["mod"] = v["mod"]
                voulu.append((s, ca, c))
            n = regl.get((s, NIVEAU), {})
            c = {"i": n.get("i", 255), "fin": [8]}
            if n.get("mod"):
                c["mod"] = n["mod"]
            voulu.append((s, NIVEAU, c))
        groupes = {}
        for s, ca, c in voulu:
            k = (ca, json.dumps(c, sort_keys=True))
            if k in groupes:
                groupes[k]["so"] |= 1 << s
            else:
                groupes[k] = {"so": 1 << s, "ci": ca, **c}
        out = []
        for g in groupes.values():
            m = self.resout({"t": int(t), **g}, pal)
            if fondu:
                m["du"], m["cb"] = int(fondu), 49
            out.append(m)
        return out

    def marques_couleurs(self, scene, t, pal, du, coups_avant=None):
        """only the colours of the scene's background (nothing restarts). coups_avant (ms): the hit layers (every
        calque but the ambiance, 0) take their new colours at once, that long before t: a colour that fades during
        a flash dips its brightness (orange to its complement passes through a dim mix) and the flash reads as two
        bumps (rebond, every bar, 2026-12-19)"""
        out = []
        for d in scene.get("fond") or []:
            m = {k: d[k] for k in ("so", "ci", "A", "B") if k in d}
            if any(m.get(k) in ROLES for k in ("A", "B")):
                if coups_avant is not None and m.get("ci", 0) != 0:
                    m.update({"t": int(t - coups_avant), "du": 0})
                else:
                    m.update({"t": int(t), "du": int(du), "cb": 49})
                out.append(self.resout(m, pal))
        return out

    def marques_preset(self, marks, b0, pal):
        """preset marks (dt in beats) placed from beat b0; their "pendant" become stop marks, kept for later"""
        out = []
        for pm in marks:
            m = {k: v for k, v in pm.items() if k not in ("dt", "pendant")}
            m["t"] = int(round(self.h.ms(b0 + pm.get("dt", 0))))
            out.append(self.resout(m, pal))
            if pm.get("pendant") and pm.get("mod"):
                t1 = int(round(self.h.ms(b0 + pm.get("dt", 0) + pm["pendant"])))
                self.attente.append((t1, {"t": t1, "so": pm["so"], "ci": pm["ci"],
                                          "fin": sorted({d["c"] for d in pm["mod"]})}))
        return out

    def maintenant_ms(self):
        return self.h.pos() + RETARD_MIN_MS

    def etat(self, t):
        """the marks that make the current state at t (after a "saut")"""
        sc = self.scenes.get(self.scene_active() or "")
        if not sc:
            return []
        return self.marques_fond(self.vue(sc), t, 150, self.palette_a(sc, self.h.temps(t)))

    # ---------------------------------------------------------------- the loop: what it plays
    def joue(self, sc, b_fin):
        """the loop's events after self.joue_jusqua up to beat b_fin: marks to send now, head orders queued; a pose
        sends all its marks at its beat (their roles resolved with the palette of that beat)"""
        b0, self.joue_jusqua = self.joue_jusqua, b_fin
        bo = self.boucle_de(sc)
        if not bo or b0 is None or b_fin <= b0:
            return []
        L, out = bo["L"], []
        for k in range(math.floor(b0 / L), math.floor(b_fin / L) + 1):
            for x, sorte, val in bo["ev"]:
                b = k * L + x
                if not b0 < b <= b_fin:
                    continue
                if sorte == "p":
                    out += self.marques_preset(val, b, self.palette_a(sc, b))
                elif sorte == "t":
                    self.tete_file.append((self.h.ms(b), val[0], val[1]))
            for x, _ in bo["palettes"] or []:
                b = k * L + x
                if b0 < b <= b_fin and b > (self.courante_debut or 0) + 1e-6:
                    out += self.pas_de_couleur(sc, b, 80)
        return out

    def pas_de_couleur(self, sc, b, du, vers=None):
        """the colours change at beat b (in du ms; toward the palette at beat vers): strips, head, screens"""
        pal = self.palette_a(sc, b)
        t = self.h.ms(b)
        if vers is not None:
            out = self.marques_couleurs(self.vue(sc), t, self.palette_a(sc, vers), du)
        else:
            out = self.marques_couleurs(self.vue(sc), t, pal, du, coups_avant=15)
        if self.couleur_tete(sc) is None:
            self.tete_file.append((t, "palette", self.palette_tete(sc, pal)))
        if sc.get("ecran"):
            self.ecran_file.append((t, "couleurs", pal))
        return out

    def apres_bascule(self, sc, avant):
        """after a change of loop (cadence, key time): it plays from the next beat; a loop with its own colours
        takes them there"""
        if self.joue_jusqua is None or self.boucle_de(sc) is avant:
            return
        # the new loop plays from the next beat, even if the old one was sent past it (what it sent stays)
        b = math.ceil(self.depuis_maintenant() - 1e-6)
        self.joue_jusqua = min(self.joue_jusqua, b - 1e-6)
        bo = self.boucle_de(sc)
        if sc and bo and bo["palettes"]:
            self.esp.send(self.pas_de_couleur(sc, b, 80))

    def depuis_maintenant(self):
        """the first beat a change can still reach (what is closer was sent already)"""
        return self.h.temps(self.maintenant_ms())

    # ---------------------------------------------------------------- scenes
    def face_de(self, sc):
        te = (sc or {}).get("tete") or {}
        if self.micros and te.get("face_micro") is not None:
            return te["face_micro"]
        return te.get("face")

    def face_maintenant(self, sc):
        f = self.face_key(sc) if self.key else None
        return f if f is not None else self.face_de(sc)

    def face_key(self, sc):
        return self.cle(sc).get("face")

    def lance(self, sid, debut, fondu=None):
        """scene sid from beat debut: background, head, screens; coups from that beat on"""
        sc = self.scenes[sid]
        t = self.h.ms(debut)
        pal = self.palette_a(sc, debut)
        self.esp.send(self.marques_fond(self.vue(sc), t, sc.get("fondu", 0) if fondu is None else fondu, pal))
        self.joue_jusqua = debut - 1e-6
        self.courante_debut = debut
        pas = self.pas_couleur(sc)
        self.couleur_suivante = (math.floor(debut / pas + 1e-6) + 1) * pas if pas else None
        face = self.face_key(sc) if self.key and self.face_key(sc) is not None else self.face_de(sc)
        if face is not None:
            self.tete_file.append((t, "face", face))
        if self.couleur_tete(sc) is None:
            self.tete_file.append((t, "palette", self.palette_tete(sc, pal)))
        self.tete_file.append((t, "effect", 0))
        if sc.get("ecran"):
            self.ecran_file.append((t, "scene", sid))
            self.ecran_file.append((t, "couleurs", pal))

    def reprend(self, sid):
        """back to scene sid at once (a fake drop): the ESP32 forgets what was sent, a short black, the scene"""
        pos = self.h.pos()
        self.esp.saut(pos)
        self.attente.clear()
        self.tete_file.clear()
        self.ecran_file.clear()
        b = self.h.temps(pos + RETARD_MIN_MS)
        self.lance(sid, b, fondu=200)

    def r2(self, appuye):
        if appuye:
            if self.mode != "jeu" or not self.selection or self.essai:
                return
            pos = self.h.pos()
            debut = math.ceil(self.h.temps(pos + RETARD_MIN_MS) - 1e-6)     # the next beat: it counts 0
            self.essai = {"scene": self.selection, "debut": debut,
                          "avant": (self.courante or {}).get("scene")}
            self.lance(self.selection, debut)
        elif self.essai:
            e = self.essai
            if self.h.temps(self.h.pos()) < e["debut"] + VALIDE_TEMPS:
                self.essai = None
                if e["avant"]:
                    self.reprend(e["avant"])
                else:
                    self.esp.saut(self.h.pos())
                    self.joue_jusqua = None
            else:
                self.valide()

    def valide(self):
        e, self.essai = self.essai, None
        self.courante = {"scene": e["scene"], "debut": e["debut"]}
        if self.key:
            self.key_on(False)                 # a new scene ends the key time

    def scene_active(self):
        if self.essai:
            return self.essai["scene"]
        return (self.courante or {}).get("scene")

    # ---------------------------------------------------------------- live effects
    def reaction(self, rid):
        r = (self.B.get("reactions") or {}).get(rid)
        if not r:
            return
        b = self.h.temps(self.maintenant_ms())
        sc = self.scenes.get(self.scene_active() or "")
        self.esp.send(self.marques_preset(r.get("marques") or [], b, self.palette_a(sc, b)))
        if r.get("tete"):
            self.p.set_head("effect", r["tete"])

    def strobe_on(self, on):
        if on == self.strobe:
            return
        self.strobe = on
        st = self.B.get("strobe") or {}
        t = int(self.maintenant_ms())
        carre = {"c": 8, "f": 4, "pe": st.get("pe", 24), "de": 0, "r": st.get("r", 64)}
        if on:
            # the level goes on and off (dark between the flashes), and a white layer on top of all the others
            # (layer 5) flashes in step: a scene made of black flashes too (2026-12-19)
            self.esp.send([{"t": t, "so": 31, "ci": NIVEAU, "mod": [dict(carre, a=255)]},
                           {"t": t, "so": 31, "ci": 5, "br": 1, "A": "ffffff", "B": "000000", "i": 0, "me": 1,
                            "le": 0, "mod": [dict(carre, a=st.get("blanc", 200))]}])
        else:
            self.esp.send([{"t": t, "so": 31, "ci": NIVEAU, "i": 255, "fin": [8]},
                           {"t": t, "so": 31, "ci": 5, "br": 0, "i": 0, "fin": [8]}])

    def key_on(self, on):
        """key time: the strips' ambiance turns rainbow, the colours turn every beat, the head goes rainbow (and
        maybe to an excited face); off: the scene as it was"""
        if on == self.key:
            return
        sc = self.scenes.get(self.scene_active() or "")
        bo_avant = self.boucle_de(sc)
        self.key = on
        t = int(self.maintenant_ms())
        b = self.h.temps(t)
        pal = self.palette_a(sc, b)
        if on:
            if sc:
                self.esp.send(self.marques_fond(self.vue(sc), t, 250, pal))
                ct = self.couleur_tete(sc)
                self.p.set_head("color", ct if ct is not None else 0)
                if ct is None:
                    self.p.apply("palette", self.palette_tete(sc, pal), 1, None, None)
            f = self.face_key(sc)
            if f is not None:
                self.p.set_head("face", f)
        else:
            self.p.set_head("color", 0)
            if sc:
                self.esp.send(self.marques_fond(sc, t, 300, pal))
                self.p.apply("palette", self.palette_tete(sc, pal), 1, None, None)
                if self.face_de(sc) is not None:
                    self.p.set_head("face", self.face_de(sc))
        if sc:
            pas = self.pas_couleur(sc)
            self.couleur_suivante = (math.floor(b / pas + 1e-6) + 1) * pas if pas else None
            if (self.vue(sc).get("ecran") or {}).get("shader") not in (None, self.ecran_courant):
                self.ecran(self.scene_active())
            if self.ecran_courant:
                self.ecran_couleurs(self.ecran_courant, pal)
            self.apres_bascule(sc, bo_avant)

    def change_cadence(self, sens):
        avant = self.cadence
        bo_avant = self.boucle_de(self.scenes.get(self.scene_active() or ""))
        k = CADENCES.index(self.cadence) + sens
        self.cadence = CADENCES[max(0, min(len(CADENCES) - 1, k))]
        sc = self.scenes.get(self.scene_active() or "")
        if sc and (avant == 0) != (self.cadence == 0):
            t = int(self.maintenant_ms())         # into or out of the rest: the scene's ambiance changes, slowly
            b = self.h.temps(t)
            if sc.get("repos"):
                self.esp.send(self.marques_fond(self.vue(sc), t, 1000, self.palette_a(sc, b)))
            pas = self.pas_couleur(sc)             # the colours step more slowly at rest
            self.couleur_suivante = (math.floor(b / pas + 1e-6) + 1) * pas if pas else None
        if sc:
            if (avant == 0) == (self.cadence == 0):
                pas = self.pas_couleur(sc)
                b = self.depuis_maintenant()
                if not pas:
                    self.couleur_suivante = None
                elif self.couleur_suivante is None:
                    self.couleur_suivante = (math.floor(b / pas + 1e-6) + 1) * pas
            self.apres_bascule(sc, bo_avant)

    def tempo_change(self):
        """after a tap, a BPM step or a nudge: the ESP32, the screens and the coups follow at once"""
        pos = self.h.pos()
        self.esp.heure(pos)
        self.clock(force=True)
        b = self.h.temps(pos + RETARD_MIN_MS)
        if self.joue_jusqua is not None:
            self.joue_jusqua = max(b - 1e-6, min(self.joue_jusqua, b + AVANCE_MS / self.h.bl))
        if self.couleur_suivante is not None:
            pas = self.pas_couleur(self.scenes.get(self.scene_active() or "")) or 4
            self.couleur_suivante = math.ceil(b / pas - 1e-6) * pas

    # ---------------------------------------------------------------- input
    def entree(self, b, v):
        appuye = bool(v)
        if b == "PS":
            self.ps_depuis = time.time() if appuye else None
            return
        if b == "L2":
            self.strobe_on(appuye)
            return
        if b == "R2":
            self.r2(appuye)
            return
        if not appuye:
            return
        if b == "OPTIONS":
            self.mode = "jeu" if self.mode == "tempo" else "tempo"
        elif b == "L1":
            self.change_cadence(-1)
        elif b == "R1":
            self.change_cadence(+1)
        elif b == "L3":
            self.key_on(not self.key)
        elif self.mode == "tempo":
            if b == "CROIX":
                if self.h.tap():
                    self.tempo_change()
                self.reaction((self.B["boutons"].get("tempo") or {}).get("CROIX"))
            elif b in ("HAUT", "BAS"):
                self.h.regle_bpm(self.h.bpm + (1 if b == "HAUT" else -1))
                self.tempo_change()
            elif b in ("GAUCHE", "DROITE"):
                self.h.decale(NUDGE_MS if b == "DROITE" else -NUDGE_MS)
                self.tempo_change()
            elif b == "SHARE":
                self.ambiante = not self.ambiante
                self.recolore()
            else:
                self.reaction((self.B["boutons"].get("tempo") or {}).get(b))
        else:
            if b == "SHARE":
                self.jeu = 1 - self.jeu
            elif b in JEU_BOUTONS:
                jeux = self.B["boutons"].get("jeu") or [{}, {}]
                sid = jeux[self.jeu % len(jeux)].get(b)
                if sid in self.scenes:
                    self.selection = sid

    # ---------------------------------------------------------------- ambient light
    def lumiere_ambiante(self, payload):
        """the room's colour from the boop sensor (teensybridge's JSON {"r","g","b"} 0..1): its hue, bright and
        saturated (a white or grey light gives none)"""
        try:
            d = json.loads(payload)
            r, g, b = (float(d[k]) for k in "rgb")
        except (ValueError, KeyError, TypeError):
            return
        m = max(r, g, b)
        if m <= 0:
            return
        hh, s, _ = colorsys.rgb_to_hsv(r / m, g / m, b / m)
        if s < 0.15:
            return
        c = _hex(hh, 1.0, 1.0)
        if c != self.lumiere:
            self.lumiere = c
            self._lumiere_neuve = True

    def recolore(self, du=600):
        """the current scene's colours again, now (only the colours: nothing restarts)"""
        sc = self.scenes.get(self.scene_active() or "")
        if not sc:
            return
        t = int(self.maintenant_ms())
        pal = self.palette_a(sc, self.h.temps(t))
        self.esp.send(self.marques_couleurs(self.vue(sc), t, pal, du))
        if self.couleur_tete(sc) is None:
            self.p.apply("palette", self.palette_tete(sc, pal), 1, None, None)
        if self.ecran_courant:
            self.ecran_couleurs(self.ecran_courant, pal)

    # ---------------------------------------------------------------- screens
    def ecran(self, sid):
        e = self.vue(self.scenes[sid]).get("ecran") or {}
        if not e.get("shader"):
            return
        if e.get("shader") != self.ecran_courant:
            self.p.c.publish("protogen/fins/renderer/set/shader/file",
                             json.dumps({"display": "both", "name": e["shader"]}))
            self.ecran_courant = e["shader"]
        for u, v in (e.get("r") or {}).items():
            self.p.c.publish("protogen/fins/renderer/set/shader/uniform", json.dumps(
                {"display": "both", "name": u, "type": "vec3" if isinstance(v, list) else "float", "value": v}))

    def ecran_couleurs(self, shader, pal):
        """the uniforms that follow the palette in config.yaml take these colours"""
        for u, d in (self.p.config_uniforms(shader) or {}).items():
            if not isinstance(d, dict):
                continue
            if d.get("externalColor"):
                v = vec3(pal["c1"])
            elif d.get("externalColorAnalogous"):
                v = vec3(pal["c2"])
            else:
                continue
            self.p.c.publish("protogen/fins/renderer/set/shader/uniform",
                             json.dumps({"display": "both", "name": u, "type": "vec3", "value": v}))

    def clock(self, force=False):
        now = time.time()
        if force or now - self.dernier_clock > 2.0:
            self.dernier_clock = now
            self.p.c.publish("protogen/fins/renderer/set/music_clock", json.dumps(
                {"beat": round(self.h.temps(self.h.pos()), 4), "bpm": self.h.bpm, "meter": 4, "at": now}))

    # ---------------------------------------------------------------- OLED
    def oled(self):
        """what the wearer needs, for the ESP32's screen (the beat itself comes from the ESP32's own clock)"""
        now = time.time()
        sid = self.scene_active()
        joue = self.scenes[sid].get("court", sid) if sid else "-"
        if self.essai:
            n = int(math.floor(self.h.temps(self.h.pos()) - self.essai["debut"]))
            joue = f"{joue} {max(0, n)}/{VALIDE_TEMPS}"
        sel = self.scenes[self.selection].get("court", self.selection) if self.selection else "-"
        sortie = 0
        if self.ps_depuis:
            sortie = max(1, 3 - int(now - self.ps_depuis))
        alerte = self.p.alerte() or ""
        drapeaux = ("K" if self.key else "") + ("A" if self.ambiante else "")
        champs = [self.mode, str(self.h.bpm), CADENCE_NOM[self.cadence], joue, sel, str(self.jeu + 1),
                  drapeaux, "S" if self.strobe else "", str(sortie), alerte]
        txt = "|".join(x.replace("|", "/") for x in champs)
        if txt != self.oled_dernier or now - self.oled_t > 1.0:
            self.oled_dernier, self.oled_t = txt, now
            self.p.c.publish("protogen/visor/esp/set/rave", txt)

    # ---------------------------------------------------------------- the loop
    def demarre(self):
        pos = self.h.pos()
        self.esp.start(pos)
        att = self.B.get("attente")
        if att in self.scenes:
            self.courante = {"scene": att, "debut": 0}
            self.lance(att, math.ceil(self.h.temps(pos + RETARD_MIN_MS)))
        self.clock(force=True)

    def tick(self):
        pos = self.h.pos()
        fen = pos + AVANCE_MS
        if self.essai and self.h.temps(pos) >= self.essai["debut"] + VALIDE_TEMPS:
            self.valide()                         # held long enough: it stays, even if still held
        if self.ambiante and getattr(self, "_lumiere_neuve", False):
            if time.time() - getattr(self, "_recolore_t", 0.0) > 2.0:
                self._recolore_t, self._lumiere_neuve = time.time(), False
                self.recolore()
        sid = self.scene_active()
        sc = self.scenes.get(sid) if sid else None
        out = []
        if sc and self.joue_jusqua is not None:
            out += self.joue(sc, self.h.temps(fen))
        if sc and self.couleur_suivante is not None:
            pas = self.pas_couleur(sc)
            while pas and self.h.ms(self.couleur_suivante) <= fen:
                b = self.couleur_suivante
                # a step lands in 80 ms; at rest the strips glide, over the whole step, to the next step's colours
                # (they reach them as it comes: nothing marks the time)
                if self.cadence == 0:
                    out += self.pas_de_couleur(sc, b, int(self.h.ms(b + pas) - self.h.ms(b)), vers=b + pas)
                else:
                    out += self.pas_de_couleur(sc, b, 80)
                self.couleur_suivante = b + pas
        prets = [m for t, m in self.attente if t <= fen]
        self.attente = [(t, m) for t, m in self.attente if t > fen]
        out += prets
        if out:
            out.sort(key=lambda m: m["t"])
            self.esp.send(out)
        for item in sorted([x for x in self.tete_file if x[0] - HEAD_LEAD_MS <= pos], key=lambda x: x[0]):
            self.tete_file.remove(item)
            _, p, v = item
            if p == "palette":
                self.p.apply("palette", v, 1, None, None)
            else:
                self.p.set_head(p, v)
        for item in sorted([x for x in self.ecran_file if x[0] - ECRAN_LEAD_MS <= pos], key=lambda x: x[0]):
            self.ecran_file.remove(item)
            if item[1] == "scene":
                self.ecran(item[2])
            elif self.ecran_courant:
                self.ecran_couleurs(self.ecran_courant, item[2])
        self.esp.tick(self.h.pos())        # fresh: the head or a screen change above can take a while
        self.clock()
        self.oled()

    def arrete(self):
        self.esp.stop()
        self.p.c.publish("protogen/fins/renderer/set/music_clock", json.dumps({"off": True}))
        self.p.c.publish("protogen/visor/esp/set/rave", "off")

