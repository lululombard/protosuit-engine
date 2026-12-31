#!/usr/bin/env python3
"""La beatmap osu d'un morceau, lue pour la mise en scène (2026-12-07).

    python3 moteur/beatmap.py <dossier du morceau | beatmap.osu> [--json sortie.json]

affiche la fiche du morceau : tempo, sections (une par point de timing commenté, avec son
commentaire, le kiai, les notes, claps, finish, whistles, notes tenues, montées), pauses. En module :

    from beatmap import Beatmap
    bm = Beatmap("morceaux/x")            # ou le chemin du .osu
    bm.tempo        [{t, bl, mesure}]     les lignes rouges (le format de mise.json)
    bm.objets       [Objet]               t, fin, hs, clap, finish, whistle, nc, tenue (slider), montee (spinner),
                                          temps (float, depuis le début), fort (1er temps de mesure), sur_temps,
                                          contretemps, rafale
    bm.sections     [Section]             t, fin, commentaire, kiai, objets
    bm.pauses       [(début, fin)]
    bm.temps(ms) / bm.ms(temps) / bm.mesure(ms) / bm.bl(ms)

Conventions de beatmap (LISEZMOI.md) : clap = un coup marqué ; finish = un climax ; whistle = notes légères,
motif ; slider = un moment TENU (sa durée compte : longueur / (SliderMultiplier x 100 x SV) temps) ; spinner = une
montée (sa fin tombe exactement sur la partie suivante) ; kiai = passage fort ; new combo = quelque chose de
nouveau ; les commentaires des points de timing (// …) décrivent l'ambiance : la mise en scène s'écrit d'après eux.
"""
import bisect
import json
import os
import sys


class Objet:
    __slots__ = ("t", "fin", "hs", "nc", "tenue", "montee", "temps", "fort", "sur_temps", "contretemps", "rafale")

    def __init__(self, **k):
        for a in self.__slots__:
            setattr(self, a, k.get(a))

    clap = property(lambda s: bool(s.hs & 8))
    finish = property(lambda s: bool(s.hs & 4))
    whistle = property(lambda s: bool(s.hs & 2))
    duree = property(lambda s: s.fin - s.t)

    def __repr__(self):
        k = "montée" if self.montee else ("tenue" if self.tenue else "note")
        return f"<{k} {self.t} ms, temps {self.temps:.2f}{' clap' if self.clap else ''}{' finish' if self.finish else ''}>"


class Section:
    def __init__(self, t, commentaire, kiai):
        self.t, self.commentaire, self.kiai, self.fin, self.objets = t, commentaire, kiai, None, []

    def __repr__(self):
        return f"<section {self.t} ms{' kiai' if self.kiai else ''} : {self.commentaire}>"


class Beatmap:
    def __init__(self, chemin):
        if os.path.isdir(chemin):
            m = os.path.join(chemin, "morceau.json")
            nom = json.load(open(m, encoding="utf-8")).get("beatmap", "beatmap.osu") if os.path.exists(m) else "beatmap.osu"
            chemin = os.path.join(chemin, nom)
        self.chemin = chemin
        self.sm = 1.4
        tps, objs, self.pauses = [], [], []
        partie = None
        for brut in open(chemin, encoding="utf-8-sig"):
            s = brut.strip()
            if s.startswith("["):
                partie = s
                continue
            if not s:
                continue
            if partie == "[Difficulty]" and s.startswith("SliderMultiplier:"):
                self.sm = float(s.split(":", 1)[1])
            elif partie == "[Events]" and s.startswith("2,") or partie == "[Events]" and s.startswith("Break,"):
                f = s.split(",")
                self.pauses.append((int(f[1]), int(f[2])))
            elif partie == "[TimingPoints]" and not s.startswith("//"):
                donnees, _, com = s.partition("//")
                f = [x.strip() for x in donnees.split(",")]
                if len(f) < 2:
                    continue
                t, bl = float(f[0]), float(f[1])
                mesure = int(f[2]) if len(f) > 2 and f[2] else 4
                rouge = (f[6] == "1") if len(f) > 6 else bl > 0
                effets = int(f[7]) if len(f) > 7 and f[7] else 0
                tps.append({"t": t, "bl": bl, "mesure": mesure, "rouge": rouge, "kiai": bool(effets & 1),
                            "commentaire": com.strip()})
            elif partie == "[HitObjects]":
                f = s.split(",")
                objs.append(f)
        tps.sort(key=lambda x: (x["t"], not x["rouge"]))
        self.tempo = [{"t": round(p["t"], 3), "bl": p["bl"], "mesure": p["mesure"]} for p in tps if p["rouge"]]
        if not self.tempo:
            raise ValueError(f"{chemin} : pas de ligne rouge (tempo)")
        for p in self.tempo:
            if p["bl"] <= 0:       # une ligne verte marquée rouge : l'éditeur bouclerait sans fin sur la grille
                raise ValueError(f"{chemin} : ligne rouge à {p['t']} ms avec une durée de temps {p['bl']} "
                                 "(une ligne verte « -100 » doit avoir 0 en 7e champ)")
        self._grille()
        self._tps = tps
        # SV au fil du morceau (lignes vertes : -100 / valeur ; une ligne rouge remet 1)
        sv = []
        for p in tps:
            sv.append((p["t"], 1.0 if p["rouge"] else -100.0 / p["bl"]))
        sv_t = [x[0] for x in sv]

        def sv_a(t):
            i = bisect.bisect_right(sv_t, t + 0.5) - 1
            return sv[i][1] if i >= 0 else 1.0

        self.objets = []
        for f in objs:
            t, ty, hs = int(f[2]), int(f[3]), int(f[4])
            fin = t
            if ty & 2:
                longueur, passes = float(f[7]), int(f[6])
                fin = t + longueur / (self.sm * 100 * sv_a(t)) * self.bl(t) * passes
            elif ty & 8:
                fin = int(f[5])
            b = self.temps(t)
            pres = abs(b - round(b)) < 0.06
            self.objets.append(Objet(t=t, fin=round(fin), hs=hs, nc=bool(ty & 4), tenue=bool(ty & 2),
                                     montee=bool(ty & 8), temps=b, sur_temps=pres,
                                     fort=pres and self._dans_mesure(t) == 0,
                                     contretemps=abs(b - round(b) - 0.5) < 0.06 or abs(b - round(b) + 0.5) < 0.06))
        self.objets.sort(key=lambda o: o.t)
        for i, o in enumerate(self.objets):
            av = self.objets[i - 1].t if i else -1e9
            ap = self.objets[i + 1].t if i + 1 < len(self.objets) else 1e9
            o.rafale = min(o.t - av, ap - o.t) < self.bl(o.t) * 0.3   # double-croches ou plus serré
        # sections : chaque point de timing commenté (ou qui change le kiai) en ouvre une
        self.sections = []
        kiai = None
        for p in tps:
            if p["commentaire"] or p["kiai"] != kiai or not self.sections:
                if self.sections and abs(self.sections[-1].t - p["t"]) < 1:
                    s = self.sections[-1]
                    s.commentaire = s.commentaire or p["commentaire"]
                    s.kiai = p["kiai"]
                else:
                    self.sections.append(Section(round(p["t"]), p["commentaire"], p["kiai"]))
            kiai = p["kiai"]
        if self.objets and self.objets[0].t < self.sections[0].t:
            self.sections.insert(0, Section(0, "(avant le premier point de timing)", False))
        for k, s in enumerate(self.sections):
            s.fin = self.sections[k + 1].t if k + 1 < len(self.sections) else (max(o.fin for o in self.objets) + 1 if self.objets else s.t)
            s.objets = [o for o in self.objets if s.t - 2 <= o.t < s.fin - 2]

    # ---------------------------------------------------------------- tempo (comme mise.js : grille, versTemps, versMs)
    def _grille(self):
        L = self.tempo
        L[0]["b0"], L[0]["m0"] = 0.0, 0
        for i in range(1, len(L)):
            n = (L[i]["t"] - L[i - 1]["t"]) / L[i - 1]["bl"]
            L[i]["b0"] = L[i - 1]["b0"] + n
            L[i]["m0"] = L[i - 1]["m0"] + int(-(-(n / L[i - 1]["mesure"] - 1e-6) // 1))
        self._lt = [x["t"] for x in L]

    def _ligne(self, ms):
        return self.tempo[max(0, bisect.bisect_right(self._lt, ms) - 1)]

    def bl(self, ms):
        """durée d'un temps (ms) à cet instant"""
        return self._ligne(ms)["bl"]

    def temps(self, ms):
        """temps écoulés depuis la première ligne rouge (float)"""
        l = self._ligne(ms)
        return l["b0"] + (ms - l["t"]) / l["bl"]

    def ms(self, temps):
        l = self.tempo[0]
        for x in self.tempo:
            if x["b0"] <= temps:
                l = x
        return l["t"] + (temps - l["b0"]) * l["bl"]

    def _dans_mesure(self, ms):
        l = self._ligne(ms)
        return round((ms - l["t"]) / l["bl"]) % l["mesure"]

    def mesure(self, ms):
        """numéro de mesure (1 = la première)"""
        l = self._ligne(ms)
        return l["m0"] + int(((ms - l["t"]) / l["bl"] + 1e-3) // l["mesure"]) + 1

    def tempo_json(self):
        return [{"t": x["t"], "bl": x["bl"], "mesure": x["mesure"]} for x in self.tempo]


def mmss(ms):
    return f"{int(ms // 60000)}:{ms % 60000 / 1000:04.1f}"


def fiche(bm):
    lignes = []
    for x in bm.tempo:
        lignes.append(f"tempo : {60000 / x['bl']:.2f} BPM ({x['bl']:.3f} ms le temps), {x['mesure']} temps par mesure, dès {mmss(x['t'])}")
    ten = sorted({round((o.fin - o.t) / bm.bl(o.t), 3) for o in bm.objets if o.tenue})
    lignes.append(f"{len(bm.objets)} objets ; notes tenues (sliders) : {sum(o.tenue for o in bm.objets)}"
                  f"{' de ' + ', '.join(f'{d:g}' for d in ten[:6]) + ' temps' if ten else ''} ; montées (spinners) : "
                  f"{sum(o.montee for o in bm.objets)} ; SliderMultiplier {bm.sm}")
    if bm.pauses:
        lignes.append("pauses : " + ", ".join(f"{mmss(a)}–{mmss(b)}" for a, b in bm.pauses))
    lignes.append("")
    lignes.append(f"{'début':>8} {'mes.':>5} {'nb m.':>5}  kiai  notes clap fin. whis. tenu mont. nc dens.  commentaire")
    for s in bm.sections:
        o = s.objets
        nm = max(1, round((bm.temps(s.fin) - bm.temps(s.t)) / bm._ligne(s.t)["mesure"]))
        lignes.append(f"{mmss(s.t):>8} {bm.mesure(s.t):>5} {nm:>5}  {'KIAI' if s.kiai else '    '}  {len(o):>5} {sum(x.clap for x in o):>4} "
                      f"{sum(x.finish for x in o):>4} {sum(x.whistle for x in o):>5} {sum(x.tenue for x in o):>4} "
                      f"{sum(x.montee for x in o):>5} {sum(x.nc for x in o):>2} {len(o) / nm:>5.1f}  {s.commentaire}")
    return "\n".join(lignes)


def en_json(bm):
    return {"tempo": bm.tempo_json(), "pauses": bm.pauses, "slider_multiplier": bm.sm,
            "sections": [{"t": s.t, "fin": s.fin, "mesure": bm.mesure(s.t), "kiai": s.kiai, "commentaire": s.commentaire,
                          "notes": len(s.objets), "claps": sum(o.clap for o in s.objets),
                          "finish": sum(o.finish for o in s.objets), "whistles": sum(o.whistle for o in s.objets),
                          "tenues": [[o.t, o.fin] for o in s.objets if o.tenue],
                          "montees": [[o.t, o.fin] for o in s.objets if o.montee]} for s in bm.sections]}


if __name__ == "__main__":
    a = sys.argv[1:]
    if not a:
        raise SystemExit(__doc__)
    bm = Beatmap(a[0])
    print(fiche(bm))
    if "--json" in a:
        json.dump(en_json(bm), open(a[a.index("--json") + 1], "w", encoding="utf-8"), ensure_ascii=False, indent=1)
