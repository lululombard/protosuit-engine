#!/usr/bin/env python3
"""Compiles an osu! beatmap + its music video into a choreography for the head and the LED strips (2026-12-02).

    python3 compile_choreo.py beatmap.osu video.mp4 [out.choreo.json]

Runs on the PC (pure Python + ffmpeg). The result goes next to the video on the Pi
(~/protosuit-engine/assets/video/<video>.choreo.json); choreo_player.py plays it while the video plays.

How the beatmap is read (generic rules, so other maps work too):
  - circles: a pulse on the strips; clap (hitsound 8) = a kick, stronger pulse; finish (4) = white flash +
    glitch on the strips, GLITCHX on the head
  - sliders: a held swell from start to end (the final slider of a song: fade to black)
  - spinners: build-up - the light rises and glitches more and more until the spinner's end
  - kiai sections: full energy, each new combo swaps the two colours
  - notes off the beat grid (syncopation, glitching lyrics): glitch bursts on the strips and the head
  - break periods: dim
  - timing point comments: "filter" -> muffled, dark section; "end" -> outro (soft single pulses)
Colours: every bar, the two dominant vivid colours of the video frame at that time (kept when the frame has no
vivid colour), so the head and the strips follow the clip.

Output: {"version", "duration_ms", "fps", "strips": [[t, "rrggbb", "rrggbb", glitch, host, event] ...] every
1/fps s, "head": [[t, topic, payload] ...]}. Times are in the video's time (the beatmap's audio must match the
video's soundtrack; check with an offset measurement first).
"""
import colorsys
import json
import math
import os
import re
import subprocess
import sys

# visages et effets de la tête par leur nom : le numéro est celui du menu publié par le proto
# (apercu/tete_catalogue.json, choreo.py synchro), il suit donc un changement de firmware
_TETE = {}


def _tete(liste, nom, quoi):
    if not _TETE:
        f = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "apercu", "tete_catalogue.json")
        if not os.path.exists(f):
            raise SystemExit("pas encore de apercu/tete_catalogue.json : lancer d'abord python3 choreo.py synchro")
        _TETE.update(json.load(open(f, encoding="utf-8")))
    if nom not in _TETE[liste]:
        raise SystemExit(f"la tête du proto n'a pas {quoi} {nom!r} (apercu/tete_catalogue.json, choreo.py synchro)")
    return _TETE[liste].index(nom)


def FACE(nom):
    return _tete("visages", nom, "de visage")


def FX(nom):
    return _tete("effets", nom, "d'effet")

FPS = 25                    # strip frames per second in the file (the ESP32 gets ~12 of them per second)


# ---------------------------------------------------------------- beatmap
def parse_osu(path):
    sec, tps, objs, breaks, comments = None, [], [], [], []
    general = {}
    for raw in open(path, encoding="utf-8-sig"):
        line = raw.rstrip("\n")
        s = line.strip()
        if not s:
            continue
        if s.startswith("[") and s.endswith("]"):
            sec = s
            continue
        if sec == "[Difficulty]" and ":" in s:
            k, v = s.split(":", 1)
            general[k.strip()] = float(v)
        elif sec == "[Events]" and s.startswith("2,"):
            p = s.split(",")
            breaks.append((int(p[1]), int(p[2])))
        elif sec == "[TimingPoints]":
            body, _, com = s.partition("//")
            p = [x.strip() for x in body.split(",")]
            if len(p) < 2:
                continue
            t, bl = float(p[0]), float(p[1])
            uninherited = (int(p[6]) == 1) if len(p) > 6 else bl > 0
            effects = int(p[7]) if len(p) > 7 else 0
            meter = int(p[2]) if len(p) > 2 and p[2].isdigit() and int(p[2]) > 0 else 4
            tps.append({"t": t, "bl": bl, "uninh": uninherited and bl > 0, "kiai": bool(effects & 1),
                        "comment": com.strip().lower(), "meter": meter})
        elif sec == "[HitObjects]":
            p = s.split(",")
            obj = {"t": int(p[2]), "type": int(p[3]), "hs": int(p[4]), "x": int(p[0])}
            if obj["type"] & 2:
                obj["slides"], obj["length"] = int(p[6]), float(p[7])
            if obj["type"] & 8:
                obj["end"] = int(p[5])
            objs.append(obj)
    return general, sorted(tps, key=lambda x: x["t"]), objs, breaks


def is_outro(com):
    """'end, beats mark piano notes' is the outro; 'end of gimmick ...' is not"""
    return re.match(r"^end\b(?! of)", com) is not None


def timing_at(tps, t, red=False):
    """(beat length, slider velocity multiplier, kiai, comment of the section, section start)
    [+ start of the current red line (uninherited point) when red=True: the beat grid after a tempo change]"""
    bl, sv, kiai, com, start, rstart = 500.0, 1.0, False, "", 0.0, 0.0
    for tp in tps:
        if tp["t"] > t + 1:
            break
        if tp["uninh"]:
            bl, sv, rstart = tp["bl"], 1.0, tp["t"]
        else:
            sv = -100.0 / tp["bl"]
        kiai, com, start = tp["kiai"], tp["comment"], tp["t"]
    if red:
        return bl, sv, kiai, com, start, rstart
    return bl, sv, kiai, com, start


# ---------------------------------------------------------------- video colours
def frame_colours(video, fps=4, size=40):
    """couleurs du clip, gardées dans <vidéo>.couleurs.json (l'analyse prend quelques secondes ; l'éditeur
    recompile souvent)"""
    import json as _json, os as _os
    cache = video + ".couleurs.json"
    cle = [_os.path.getsize(video), int(_os.path.getmtime(video)), fps, size]
    try:
        c = _json.load(open(cache))
        if c.get("cle") == cle:
            f, cs = c["couleurs"]
            return f, [None if x is None else (tuple(x[0]), tuple(x[1])) for x in cs]
    except (OSError, ValueError):
        pass
    out = _frame_colours_calc(video, fps, size)
    try:
        _json.dump({"cle": cle, "couleurs": out}, open(cache, "w"))
    except OSError:
        pass
    return out


def _frame_colours_calc(video, fps=4, size=40):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", video, "-vf", f"fps={fps},scale={size}:{size}",
                          "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], check=True, capture_output=True).stdout
    n = size * size * 3
    out = []
    for k in range(len(raw) // n):
        px = raw[k * n:(k + 1) * n]
        bins = [[0.0, 0.0, 0.0, 0.0] for _ in range(12)]     # weight, r, g, b
        for i in range(0, n, 3):
            r, g, b = px[i] / 255, px[i + 1] / 255, px[i + 2] / 255
            h, s, v = colorsys.rgb_to_hsv(r, g, b)
            w = s * v * v
            if w < 0.12:
                continue
            bb = bins[int(h * 12) % 12]
            bb[0] += w; bb[1] += r * w; bb[2] += g * w; bb[3] += b * w
        ranked = sorted(range(12), key=lambda j: -bins[j][0])
        total = sum(b[0] for b in bins)
        if total < size * size * 0.03:
            out.append(None)
            continue
        cols = []
        for j in ranked:
            if bins[j][0] < total * 0.08:
                break
            if all(min(abs(j - c[0]), 12 - abs(j - c[0])) >= 2 for c in cols):
                w = bins[j][0]
                cols.append((j, (bins[j][1] / w, bins[j][2] / w, bins[j][3] / w)))
            if len(cols) == 2:
                break
        def vivid(c):
            h, s, v = colorsys.rgb_to_hsv(*c)
            return colorsys.hsv_to_rgb(h, max(s, 0.75), 1.0)
        a = vivid(cols[0][1])
        if len(cols) > 1:
            b = vivid(cols[1][1])
        else:
            h, s, v = colorsys.rgb_to_hsv(*a)
            b = colorsys.hsv_to_rgb((h + 0.12) % 1, s, 1.0)
        out.append((a, b))
    return fps, out


# ---------------------------------------------------------------- choreography
def hexc(c):
    return "".join(f"{max(0, min(255, int(round(x * 255)))):02x}" for x in c)


def hue_mid(a, b):
    """middle colour round the hue circle (yellow + blue -> green-ish, not grey), like palette_manager.py"""
    ha, sa, va = colorsys.rgb_to_hsv(*a)
    hb, sb, vb = colorsys.rgb_to_hsv(*b)
    d = ((hb - ha + 0.5) % 1.0) - 0.5
    return colorsys.hsv_to_rgb((ha + d / 2) % 1.0, (sa + sb) / 2, max(va, vb))


def mix(a, b, k):
    return tuple(x + (y - x) * k for x, y in zip(a, b))


STYLES_PATH = os.environ.get("CHOREO_STYLES") or os.path.join(os.path.dirname(os.path.abspath(__file__)),
                                                             "..", "styles", "styles.json")


def load_styles(path=None):
    path = path or STYLES_PATH
    if not os.path.exists(path):
        return {}
    return json.load(open(path, encoding="utf-8")).get("styles", {})


def resolve_style(sc, styles, seen=()):
    """a section (or a style) may name one or more styles ("style": "voix_de_cyn" or a list): their settings come
    first, in order, then the section's own settings override them. Styles may build on other styles."""
    names = sc.get("style")
    if not names:
        return dict(sc)
    if isinstance(names, str):
        names = [names]
    out = {}
    for n in names:
        if n in seen:
            raise ValueError(f"style {n}: loop")
        if n not in styles:
            raise ValueError(f"unknown style {n!r} (styles: {', '.join(sorted(styles))})")
        st = resolve_style(styles[n].get("reglages", {}), styles, seen + (n,))
        out.update(st)
    out.update({k: v for k, v in sc.items() if k != "style"})
    return out


def load_direction(path, styles_path=None):
    """optional per-song staging (direction.json): sections by time, see choregraphies/LISEZMOI.md"""
    if not path or not os.path.exists(path):
        return None
    d = json.load(open(path, encoding="utf-8"))
    styles = load_styles(styles_path)
    d["sections"] = [resolve_style(sc, styles) for sc in d["sections"]]
    secs = sorted(d["sections"], key=lambda x: x["t"])
    for i, sc in enumerate(secs):
        sc["end"] = secs[i + 1]["t"] if i + 1 < len(secs) else 1e12
    d["sections"] = secs
    return d


def zone_weights(sc, role, n):
    """staged song: how much a note lights each zone [arch, left ear, right ear, left fin, right fin].
    arch = the mood, fins = the beat, ears = only the marked moments (section "ears": off | claps | beats | on);
    "alt": claps on the ears only and plain notes on the fins only (they take turns); "lr": left / right in turns;
    the light motive (whistles) always goes left / right on the fins."""
    ears = sc.get("ears", "off")
    side = n % 2
    if role == "finish":
        return [1.0, 1.0, 1.0, 1.0, 1.0]
    if role == "whistle":
        e = 0.6 if ears in ("beats", "on") else 0.0
        return [0.6, e * (side == 0), e * (side == 1), 1.0 * (side == 0), 1.0 * (side == 1)]
    if role == "clap":
        arch, fin = 0.5, (0.0 if sc.get("alt") else 1.0)
        ear = 1.0 if ears in ("claps", "beats", "on") else 0.0
    else:
        arch, fin = 0.35, 1.0
        ear = 0.7 if ears in ("beats", "on") else 0.0
    if sc.get("lr"):
        return [arch, ear * (side == 0), ear * (side == 1), fin * (side == 0), fin * (side == 1)]
    return [arch, ear, ear, fin, fin]


ZONES = {"arch": [0], "ears": [1, 2], "fins": [3, 4], "earL": [1], "earR": [2], "finL": [3], "finR": [4],
         "all": [0, 1, 2, 3, 4]}
CHASE = [3, 1, 0, 2, 4]          # around the head: left fin, left ear, arch, right ear, right fin


def zones_of(names):
    out = set()
    for n in names:
        out.update(ZONES[n])
    return out


def lumiere_evenement(lu, dt, d, bl):
    """lumière d'une zone pendant un effet posé (dt : temps depuis son début, d : sa durée, bl : un temps en ms)
    flash : s'allume puis s'éteint sur la durée ; allume : niveau fixe ; eteint : noir ; rampe : niveau -> vers ;
    strobo : allumé / éteint à chaque division ; battement : un flash à chaque division (division en temps)"""
    mode, n = lu.get("mode", "flash"), lu.get("niveau", 1.0)
    div = max(bl * lu.get("division", 0.25), 20)
    if mode == "flash":
        return n * math.exp(-dt / max(d / 3, 30))
    if mode == "allume":
        return n
    if mode == "eteint":
        return 0.0
    if mode == "rampe":
        return n + (lu.get("vers", 0.0) - n) * min(dt / max(d, 1), 1.0)
    if mode == "strobo":
        return n if int(dt // div) % 2 == 0 else 0.0
    if mode == "battement":
        return n * math.exp(-(dt % div) / max(div / 3, 15))
    return 0.0


def rgb(h):
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


def compile_choreo(osu, video, out, direction=None):
    general, tps, objs, breaks = parse_osu(osu)
    D = load_direction(direction)
    SECS = D["sections"] if D else []

    def sec_at(t):
        cur = {}
        for sc in SECS:
            if sc["t"] > t:
                break
            cur = sc
        return cur

    # sections that ask for a pulse on every beat (drum stomps with no notes in the map): fake clap notes
    for sc in SECS:
        if sc.get("beats"):
            bl, _, _, _, _, rs = timing_at(tps, sc["t"], red=True)
            k0 = math.ceil((sc["t"] - rs) / bl - 1e-6)
            tt = rs + k0 * bl
            have = {o["t"] for o in objs}
            while tt < sc["end"] - 5 and tt < 1e11:
                if all(abs(tt - h) > 30 for h in have):
                    objs.append({"t": int(round(tt)), "type": 1, "hs": 8, "x": 0})
                tt += bl
    objs.sort(key=lambda o: o["t"])
    smul = general.get("SliderMultiplier", 1.4)
    dur = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", video],
                               check=True, capture_output=True, text=True).stdout.strip()) * 1000
    cfps, cols = frame_colours(video)
    first = next(tp for tp in tps if tp["uninh"])
    beat0, beatlen0 = first["t"], first["bl"]

    # sections whose comment says their last notes glitch ("four last notes follows lyrics glitching"):
    # those notes get glitch bursts
    WORDS = {"two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "eight": 8}
    glitchy = set()
    starts = [tp["t"] for tp in tps] + [1e12]
    for i, tp in enumerate(tps):
        com = tp["comment"]
        if ("glitch" in com or "syncop" in com) and "last" in com:
            mm = re.search(r"(\d+|two|three|four|five|six|eight) last", com)
            cnt = int(mm.group(1)) if mm and mm.group(1).isdigit() else WORDS.get(mm.group(1), 4) if mm else 4
            inside = [o["t"] for o in objs if tp["t"] <= o["t"] < starts[i + 1] and not o["type"] & 8]
            glitchy.update(inside[-cnt:])

    # objects -> timed events (v2: strong contrast - nearly dark between the notes, full on the beats)
    pulses, holds, builds, glitches, accents, flips = [], [], [], [], [], []
    swaps = []                      # staged songs: (t, zones lit; None = no mask) - the other swap zones go black
    hit_t = [o["t"] for o in objs if not o["type"] & 8]
    run_n, run_k, prev_in_run = 0, 0, False
    last_slider_end = max([o["t"] for o in objs] + [0])
    for o in objs:
        t = o["t"]
        bl, sv, kiai, com, start, rstart = timing_at(tps, t, red=True)
        phase = ((t - rstart) / bl) % 1.0
        sc = sec_at(t)
        offbeat = min(phase, 1 - phase) > 0.15 and min(abs(phase - 0.5), 1) > 0.15
        if o["type"] & 8:                                   # spinner: build-up until its end
            builds.append((t, o["end"]))
            continue
        clap, finish = bool(o["hs"] & 8), bool(o["hs"] & 4)
        whistle = bool(o["hs"] & 2) and not finish and sc.get("whistle") == "sparkle"
        amp = 1.0 if finish else (0.9 if clap else 0.6)
        tau = 300 if finish else (150 if clap else 110)
        white = 1.0 if finish else (0.35 if clap else 0.0)
        if whistle and not clap:
            amp, tau, white = 0.55, 380, 0.2                # light motive: a soft, long sparkle
        if is_outro(com) and not D:
            amp, tau, white = 0.7, 900, 0.5                 # outro: soft single pulses
        if D:
            # staged song: the beat must read on the strips - every note fades over its whole beat
            # (the ESP32 smooths between packets), claps clearly stronger than plain notes, no white
            # except on a climax
            tb = sc.get("tau", 0.4) * bl
            if finish:
                amp, tau, white = 1.0, 0.8 * bl, 0.6
            elif clap:
                amp, tau, white = 0.75, tb, 0.0
            elif whistle:
                amp, tau, white = 0.45, 0.6 * bl, 0.15
            else:
                amp, tau, white = 0.35, tb, 0.0
        amp *= sc.get("pulse", 1.0)
        if D:
            role = "finish" if finish else "clap" if clap else "whistle" if whistle else "note"
            w = zone_weights(sc, role, len(pulses))
            # rolls: notes 1/4 beat apart run around the head, one zone each, the next roll the other way
            i_ = hit_t.index(t) if t in hit_t else -1
            dp = t - hit_t[i_ - 1] if i_ > 0 else 1e9
            dn = hit_t[i_ + 1] - t if 0 <= i_ < len(hit_t) - 1 else 1e9
            in_run = min(dp, dn) <= 0.3 * bl and not finish and not clap and not o["type"] & 2
            if in_run and not prev_in_run:
                run_n, run_k = run_n + 1, 0
            prev_in_run = in_run
            if in_run and sc.get("rolls") == "chase":
                order = CHASE if run_n % 2 else CHASE[::-1]
                z = order[run_k % 5]
                run_k += 1
                w = [1.0 if k == z else 0.0 for k in range(5)]
                amp, tau, white = 0.95, 0.15 * bl, 0.35
                swaps.append((t, None))
            elif sc.get("swap"):
                sw = sc["swap"]
                lit = zones_of(["all"]) if finish else zones_of(sw["clap"] if clap else sw["note"])
                w = [1.0 if k in lit else 0.0 for k in range(5)]
                white = max(white, 0.5)
                amp = max(amp, 0.75)                        # black / white: every hit is a real flash
                swaps.append((t, lit))
            pulses.append((t, amp, tau, white, w))
        else:
            pulses.append((t, amp, tau, white, None))
        if (not D and (kiai or clap or whistle)) or (D and sc.get("flip") == "note"):
            flips.append(t)                                 # the two colours swap on each note (kiai) / kick
        clap_acc = sc.get("clap", "none" if D else "pump")
        if finish:
            glitches.append((t, 0.8, 300))
            accents.append((t, 320, D.get("finish_face", FACE("XEYES")) if D else FACE("XEYES"), FX("GLITCHX")))
        elif (kiai and offbeat and (not D or sc.get("syncope"))) or t in glitchy:
            glitches.append((t, 0.9, 220))                  # syncopation: the lyrics glitch
            accents.append((t, 240, FACE("CROSS"), FX("GLITCHX")))
        elif whistle and sc.get("whistle_head"):
            accents.append((t, 300, None, FX("PHASEY")))    # head: a ripple on the light notes
        elif clap and not kiai and clap_acc == "pump":
            accents.append((t, 150, None, FX("PUMP")))      # head: a pump on the kick
        elif clap and not kiai and clap_acc == "glitch":
            glitches.append((t, 0.5, 160))
            accents.append((t, 160, None, FX("GLITCHX")))   # head: a short glitch on the kick
        if o["type"] & 2:                                   # slider: held swell
            d = o["length"] / (smul * 100 * sv) * bl * o["slides"]
            final = t >= last_slider_end and t > dur * 0.8
            holds.append((t, t + d, final))

    # staged song: colour swaps on bar lines, and the direction's own head accents ([t, ms, face, effect])
    for sc in SECS:
        if sc.get("flip") == "bar":
            bl = timing_at(tps, sc["t"])[0]
            tt = sc["t"]
            while tt < sc["end"] - 5:
                flips.append(tt)
                tt += 4 * bl * sc.get("flip_every", 1)
    flips.sort()
    for a in (D or {}).get("accents", []):
        accents.append(tuple(a))
        pulses.append((a[0], 0.9, 600, 0.3, [0.3, 1.0, 1.0, 0.3, 0.3]))   # the ears mark the accent
    # effects placed on the tracks by the editor ("evenements"): the head part is an accent of their duration
    EVTS = sorted((D or {}).get("evenements", []), key=lambda e: e["t"])
    for ev in EVTS:
        te = ev.get("tete")
        if te and (te.get("face") is not None or te.get("effet") is not None):
            accents.append((ev["t"], ev["d"], te.get("face"), te.get("effet", 0) or 0))
    pulses.sort(key=lambda p: p[0])

    def mood(t):
        if D:
            sc = sec_at(t)
            m = sc.get("mood", "groove")
            if m == "build":
                return "build", (t - sc["t"]) / max(sc["end"] - sc["t"], 1)
            return m, 0
        bl, sv, kiai, com, start = timing_at(tps, t)
        for b0, b1 in builds:
            if b0 <= t < b1:
                return "build", (t - b0) / max(b1 - b0, 1)
        if any(a <= t < b for a, b in breaks) or com.startswith("break"):
            return "break", 0
        if "filter" in com or "wall" in com:
            return "filter", 0
        if is_outro(com):
            return "outro", 0
        if kiai:
            return "kiai", 0
        if t < beat0 or re.search(r"(^|\W)(début|start|intro)(\W|$)", com):
            return "intro", 0
        return "groove", 0

    # face / effect of the head for each mood
    HEADMOOD = {"intro": (FACE("DEFAULT"), FX("NONE")), "groove": (FACE("SMUG"), FX("NONE")),
                "break": (FACE("DOUBT"), FX("NONE")), "build": (FACE("DOUBT"), FX("NONE")),
                "kiai": (FACE("HEART"), FX("PHASEY")), "filter": (FACE("STANK"), FX("VBLUR")),
                "outro": (FACE("DEFAULT"), FX("NONE"))}

    def head_mood(t):
        if D:
            m, prog = mood(t)
            sc = sec_at(t)
            bl = timing_at(tps, t)[0]
            faces = sc.get("faces", [0])
            n_bar = math.floor((t - sc.get("t", 0)) / (4 * bl * sc.get("every", 2)) + 1e-6)
            f, e = faces[n_bar % len(faces)], sc.get("effect", 0)
            if m == "build" and prog > 0.6 and "late" in sc:
                f, e = sc["late"]
            return f, e
        m, prog = mood(t)
        f, e = HEADMOOD.get(m, (0, 0))
        if m == "build" and prog > 0.6:
            f, e = 1, 3                                     # the build-up gets angry and wavy
        if m == "kiai":
            bar = math.floor((t - beat0) / (4 * beatlen0))
            f = 10 if bar % 2 == 0 else 11                  # HEART / SMUG every other bar
        return f, e

    BASE = {"intro": 0.12, "groove": 0.15, "break": 0.05, "kiai": 0.25, "filter": 0.1, "outro": 0.03}
    BRIGHT = {"intro": 1.0, "groove": 1.0, "break": 0.5, "build": 0.8, "kiai": 1.0, "filter": 0.45, "outro": 0.6}

    strips, last_cols = [], ((1, 0.2, 0.6), (0.2, 0.6, 1))
    flip_i, host = 0, 0
    head_events = []
    last_pal, last_mood, last_bar, last_fe = None, None, None, None
    n = int(dur / 1000 * FPS) + 1
    for k in range(n):
        t = k * 1000 / FPS
        m, prog = mood(t)
        sc = sec_at(t)
        bar = math.floor((t - beat0) / (4 * beatlen0)) if t >= beat0 else -1
        ci = min(int(t / 1000 * cfps), len(cols) - 1)
        if bar != last_bar:
            last_bar = bar
            if cols[ci]:
                last_cols = cols[ci]
        A, B = last_cols
        if m == "filter" and not D:
            A, B = mix(A, (0.15, 0.25, 0.6), 0.6), mix(B, (0.1, 0.15, 0.4), 0.6)
        if "colors" in sc:
            A, B = rgb(sc["colors"][0]), rgb(sc["colors"][1])
        elif D and sc:                                      # the clip's colours, once per section
            cj = min(int(sc.get("color_at", sc["t"] + 1000) / 1000 * cfps), len(cols) - 1)
            if cols[cj]:
                A, B = cols[cj]
        if "tint" in sc:
            k_ = sc.get("tint_k", 0.5)
            A, B = mix(A, rgb(sc["tint"]), k_), mix(B, rgb(sc["tint"]), k_)
        while flip_i < len(flips) and flips[flip_i] <= t:
            host = 255 - host
            flip_i += 1
        level = BASE.get(m, 0.15) if m != "build" else 0.05 + 0.65 * prog
        glitch, white = 0.0, 0.0
        if D:
            span = max(sc.get("end", 1e12) - sc.get("t", 0), 1)
            q = min(max((t - sc.get("t", 0)) / span, 0.0), 1.0)
            lv = sc.get("level", level)
            if "level_to" in sc:
                lv = lv + (sc["level_to"] - lv) * q
            if "breathe" in sc:                             # no rhythm: the light breathes slowly
                lv += sc.get("breathe_amp", 0.12) * 0.5 * (1 - math.cos(2 * math.pi * (t - sc["t"]) / sc["breathe"]))
            level = lv
            glitch = sc.get("glitch", 0.0)
        zl = None
        if D:
            # per zone: arch = mood level, fins = a little of it, ears dark unless the section says so
            zl = [level, 0.0, 0.0, level * 0.6, level * 0.6]
            if sc.get("ears") == "on":
                zl[1] = zl[2] = level
            if m == "build":
                zl[1] = zl[2] = 0.8 * max(0.0, (prog - 0.6) / 0.4) ** 1.5     # the ears join the end of a build-up
        for (pt, amp, tau, wh, zw) in pulses:
            if pt <= t < pt + 5 * tau:
                e = math.exp(-(t - pt) / tau)
                level += amp * e
                white = max(white, wh * e)
                if zl is not None:
                    for z in range(5):
                        zl[z] += amp * e * zw[z]
        for (a, b, final) in holds:
            if a <= t < b:
                level = 0.5 * (1 - (t - a) / (b - a)) if final else level + 0.3
                if zl is not None and sec_at(a).get("holds") == "arch":
                    zl[0] += 0.5 * (1 - 0.5 * (t - a) / (b - a))       # the arch swells on held notes
                elif zl is not None:
                    zl[0] += 0.3; zl[3] += 0.3; zl[4] += 0.3
        if m == "build":
            glitch = 0.5 * max(0.0, (prog - 0.6) / 0.4)
        for (gt, amp, gd) in glitches:
            if gt <= t < gt + gd:
                glitch = max(glitch, amp * (1 - (t - gt) / gd))
        if t > max([h[1] for h in holds] + [0]) and m == "outro" and not D:
            level = 0.0
        if zl is not None and sc.get("swap"):
            # take turns: the swap zones not lit by the latest note are black (rolls lift the mask)
            sw = sc["swap"]
            part = zones_of(sw["clap"]) | zones_of(sw["note"])
            last = None
            for (st, lit) in swaps:
                if st > t:
                    break
                if st >= sc["t"]:
                    last = lit
            if last is not None:
                for k in part - last:
                    zl[k] = 0.0
        if D and sc.get("silent"):
            level = sc.get("level", 0.0)                    # silence: nothing but the section's own level
            if zl is not None:
                zl = [level] * 5
        event = 1 if (m == "build" and prog > 0.92) or sc.get("flicker") else 0
        for ev in EVTS:                                     # effects placed on the tracks, over everything else
            if ev["t"] > t:
                break
            if t >= ev["t"] + ev["d"]:
                continue
            bd = ev.get("bandes")
            if bd:
                if bd.get("couleurs"):
                    A, B = rgb(bd["couleurs"][0]), rgb(bd["couleurs"][1])
                if bd.get("glitch"):
                    glitch = max(glitch, bd["glitch"])
                if bd.get("scintille"):
                    event = 1
            lu = ev.get("lumiere")
            if lu and zl is not None:
                v = lumiere_evenement(lu, t - ev["t"], ev["d"], timing_at(tps, ev["t"])[0])
                for z in zones_of(ev.get("zones", ["all"])):
                    zl[z] = max(zl[z], v) if lu.get("mode", "flash") in ("flash", "allume", "battement") else v
        level = max(0.0, min(level, 1.0))
        ca = mix(tuple(x * level for x in A), (level,) * 3, white)
        cb = mix(tuple(x * level for x in B), (level,) * 3, white)
        if zl is not None:
            # staged song: full colours, the zone brightnesses carry the light (the ESP32 scales each strip)
            ca = mix(A, (1.0, 1.0, 1.0), white)
            cb = mix(B, (1.0, 1.0, 1.0), white)
            strips.append([int(t), hexc(ca), hexc(cb), int(glitch * 255), host, event]
                          + [int(round(max(0.0, min(v, 1.0)) * 255)) for v in zl])
        else:
            strips.append([int(t), hexc(ca), hexc(cb), int(glitch * 255), host, event])
        pal = (hexc(A), hexc(B), hexc(hue_mid(A, B)))
        if pal != last_pal and (last_pal is None or k % 5 == 0):
            last_pal = pal
            head_events.append([int(t), "palette", ",".join(pal)])
        key = (m, sc.get("t")) if D else m
        if key != last_mood:
            last_mood = key
            head_events.append([int(t), "bright", sc.get("bright", BRIGHT.get(m, 1.0)) if D else BRIGHT.get(m, 1.0)])
        fe = head_mood(t)
        if any(at <= t < at + ad for (at, ad, _, _) in accents):
            continue                                        # an accent is on: its own end restores the mood
        if fe != last_fe:
            if last_fe is None or fe[0] != last_fe[0]:
                head_events.append([int(t), "face", fe[0]])
            if last_fe is None or fe[1] != last_fe[1]:
                head_events.append([int(t), "effect", fe[1]])
            last_fe = fe
    # accents over the mood: a face / effect for a moment, then back to the mood's
    for (t, d, face, eff) in accents:
        if face is not None:
            head_events.append([int(t), "face", face])
        head_events.append([int(t), "effect", eff])
        f, e = head_mood(t + d)
        if face is not None:
            head_events.append([int(t + d), "face", f])
        head_events.append([int(t + d), "effect", e])
    # the final fade: the head goes down with the last slider
    for (a, b, final) in holds:
        if final:
            for s_ in range(1, 6):
                head_events.append([int(a + (b - a) * s_ / 6), "bright", round(0.6 * (1 - s_ / 6), 2)])
    head_events.sort(key=lambda e: e[0])
    data = {"version": 2, "source": os.path.basename(osu), "video": os.path.basename(video),
            "duration_ms": int(dur), "fps": FPS, "strips": strips, "head": head_events}
    json.dump(data, open(out, "w"), separators=(",", ":"))
    print(f"{out}: {len(strips)} strip frames, {len(head_events)} head events, "
          f"{len(pulses)} pulses, {len(holds)} holds, {len(builds)} build-ups, {len(glitches)} glitches, {len(accents)} head accents")


if __name__ == "__main__":
    args = sys.argv[1:]
    direction = None
    if "--direction" in args:
        i = args.index("--direction")
        direction = args[i + 1]
        del args[i:i + 2]
    osu, video = args[0], args[1]
    out = args[2] if len(args) > 2 else os.path.splitext(video)[0] + ".choreo.json"
    if direction is None:
        direction = os.path.splitext(osu)[0] + ".direction.json"
    compile_choreo(osu, video, out, direction)
