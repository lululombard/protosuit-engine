// Une première mise en scène v2 tirée de la beatmap osu! (2026-12-03) : une aide pour ne pas partir de rien,
// à retoucher dans l'éditeur. Les sections viennent du découpage de moteur/depuis_osu.py (kiai, pauses,
// marque-pages, tempo, phrases de 16 mesures) ; les marques suivent les conventions de beatmap (LISEZMOI) :
//   arche = l'ambiance et les notes tenues (sliders) ; fins = le battement (chaque note s'allume et s'éteint sur
//   son temps, les claps plus forts que les notes, gauche / droite selon la position de la note) ; oreilles = les
//   moments marqués (claps, whistles légers) ; finish = un climax (tout s'allume, l'arche passe au blanc et revient) ;
//   spinner = une montée (un glitch qui grandit sur l'arche) ; new combo = quelque chose de nouveau (les fins
//   passent de A à B ou l'inverse) ; kiai = passage fort (noir et blanc).
// Sans interface : window.Osu dans le navigateur, module.exports sous node.
(function (racine) {
  "use strict";
  const ARCHE = 1, OG = 2, OD = 4, FG = 8, FD = 16, OREILLES = 6, FINS = 24, TOUTES = 31, NIV = 240;
  const COULEUR = 1, ECLATS = 16, FREMISSEMENT = 17;   // moteur LED v2 (2026-12-05)
  const RALENTIT = 3, DOUCE = 1, OKLAB = 16, PERCUE = 32;

  // les niveaux de chaque zone selon la carte de la section : [arche, oreilles, fins] (0..255)
  const AMBIANCES = {
    groove: { niv: [150, 0, 70], fin: 255, clap: 255 },
    refrain_noir_blanc: { niv: [230, 30, 110], fin: 255, clap: 255, noirBlanc: true },
    montee: { niv: [70, 0, 50], fin: 200, clap: 230, monte: true },
    pause_respire: { niv: [90, 0, 0], fin: 120, clap: 150 },
    fondu: { niv: [0, 0, 0], fin: 0, clap: 0, fin_du_morceau: true },
  };
  const ambiance = (style) => {
    const l = [].concat(style || "groove");
    for (const s of l) if (AMBIANCES[s]) return { ...AMBIANCES[s], gd: l.includes("gauche_droite"), nom: s };
    return { ...AMBIANCES.groove, gd: l.includes("gauche_droite"), nom: "groove" };
  };

  // comme compile_choreo.timing_at : durée d'un temps, multiplicateur de vitesse des sliders
  function timingAt(timing, t) {
    let bl = 500, sv = 1, kiai = false;
    for (const tp of timing) {
      if (tp.t > t + 1) break;
      if (tp.uninh) { bl = tp.bl; sv = 1; } else sv = -100 / tp.bl;
      kiai = tp.kiai;
    }
    return { bl, sv, kiai };
  }
  function finObjet(o, timing, general) {
    if (o.type & 8) return o.end || o.t;
    if (o.type & 2) {
      const { bl, sv } = timingAt(timing, o.t);
      return o.t + (o.length || 0) / ((general.SliderMultiplier || 1.4) * 100 * sv) * bl * (o.slides || 1);
    }
    return o.t;
  }

  // beatmap : {general, timing, objets, pauses} (l'API /api/morceau) ; coupe : les sections de depuis_osu ;
  // couleurs(t) -> ["rrggbb", "rrggbb"] (celles du clip) ; renvoie {sections, marques} pour une mise en scène v2
  function propose(beatmap, coupe, couleurs, duree, nouvelId) {
    const id = nouvelId || ((p) => p + Math.random().toString(36).slice(2, 9));
    const timing = beatmap.timing || [], general = beatmap.general || {};
    const objets = (beatmap.objets || []).slice().sort((a, b) => a.t - b.t);
    const secs = (coupe && coupe.length ? coupe : [{ t: 0, style: "groove" }]).slice().sort((a, b) => a.t - b.t);
    const sections = [], marques = [];
    const marque = (m) => { marques.push({ id: id("m"), ...m }); };

    // ---- sections : réglages par défaut des zones
    const ambs = secs.map((s) => ambiance(s.style));
    secs.forEach((s, k) => {
      const a = ambs[k], { bl } = timingAt(timing, s.t);
      let [A, B] = couleurs(s.t + 1);
      if (a.noirBlanc) { A = "ffffff"; B = "000000"; }
      const defauts = a.fin_du_morceau ? [] : [
        { so: TOUTES, ci: 0, br: COULEUR, A, B }, { so: TOUTES, ci: 4, br: FREMISSEMENT },
        { so: ARCHE, ci: NIV, i: a.niv[0] }, { so: OREILLES, ci: NIV, i: a.niv[1] }, { so: FINS, ci: NIV, i: a.niv[2] },
      ];
      sections.push({
        id: id("s"), t: Math.round(s.t), nom: s._ || a.nom, mode: "bloc",
        // un fondu d'entrée : long pour une pause ou la fin, une mesure sinon, net à l'arrivée d'un refrain
        fondu: { du: Math.round(a.fin_du_morceau ? bl * 8 : a.nom === "pause_respire" ? bl * 4 : a.noirBlanc ? 0 : bl), cb: DOUCE | OKLAB | PERCUE },
        defauts,
      });
      // une montée : l'arche grandit jusqu'à la section suivante
      if (a.monte && k + 1 < secs.length) {
        marque({ t: Math.round(s.t + bl), so: ARCHE, ci: NIV, i: 255, du: Math.min(65535, Math.round(secs[k + 1].t - s.t - bl)), cb: 2 | PERCUE });
      }
    });
    const secA = (t) => { let k = 0; for (let i = 0; i < secs.length; i++) if (secs[i].t <= t) k = i; return k; };

    // ---- notes
    let combo = 0;
    for (const o of objets) {
      const k = secA(o.t), a = ambs[k];
      if (a.fin_du_morceau) continue;
      const { bl } = timingAt(timing, o.t), hs = o.hs || 0, t = Math.round(o.t);
      const base = { fins: a.niv[2], oreilles: a.niv[1], arche: a.niv[0] };
      const descend = Math.min(65535, Math.round(bl * 0.9));
      // une impulsion de niveau : tout de suite à v, puis retour au niveau de la section sur presque un temps
      const impulsion = (so, v, retour, du = descend) => {
        marque({ t, so, ci: NIV, i: v });
        marque({ t: t + 15, so, ci: NIV, i: retour, du, cb: RALENTIT | PERCUE });
      };
      if (o.type & 4) combo++;
      if (o.type & 8) {                                   // spinner : une montée de glitch sur l'arche
        const fin = Math.round(finObjet(o, timing, general));
        // glitch : des tranches noires, toutes au même instant, de plus en plus denses
        marque({ t, so: ARCHE, ci: 1, br: ECLATS, re: { 0: 30, 1: 0, 2: 0, 3: 0, 4: 255, 5: 0x8000 | 80 }, A: "000000" });
        marque({ t: t + 15, so: ARCHE, ci: 1, re: { 1: 110 }, du: Math.min(65535, fin - t - 15), cb: 2 });
        marque({ t: fin, so: ARCHE, ci: 1, br: 0, du: Math.round(bl), cb: DOUCE });
        continue;
      }
      if (o.type & 2) {                                   // slider : l'arche tient la note
        const fin = Math.round(finObjet(o, timing, general));
        marque({ t, so: ARCHE, ci: NIV, i: 255, du: Math.round(Math.min(bl / 4, 60)) });
        marque({ t: fin, so: ARCHE, ci: NIV, i: base.arche, du: Math.round(bl), cb: RALENTIT | PERCUE });
      }
      // le battement sur les fins (gauche / droite selon la note quand la section le demande)
      const cote = a.gd ? ((o.x ?? 256) < 256 ? FG : FD) : FINS;
      if (hs & 8) {                                       // clap : un coup marqué, plus fort, avec les oreilles
        impulsion(FINS, a.clap, base.fins);
        impulsion(OREILLES, a.clap, base.oreilles);
      } else impulsion(cote, a.fin, base.fins);
      if (hs & 2 && !(hs & 8)) impulsion(OREILLES, 140, base.oreilles, Math.round(bl / 2));   // whistle : léger
      if (hs & 4) {                                       // finish : un climax
        marque({ t, so: TOUTES, ci: NIV, i: 255 });
        marque({ t: t + 15, so: ARCHE, ci: NIV, i: base.arche, du: Math.round(bl * 2), cb: RALENTIT | PERCUE });
        marque({ t: t + 15, so: OREILLES, ci: NIV, i: base.oreilles, du: Math.round(bl * 2), cb: RALENTIT | PERCUE });
        marque({ t: t + 15, so: FINS, ci: NIV, i: base.fins, du: Math.round(bl * 2), cb: RALENTIT | PERCUE });
        if (!a.noirBlanc) {
          const [A] = couleurs(t);
          marque({ t, so: ARCHE, ci: 0, A: "ffffff" });
          marque({ t: t + 15, so: ARCHE, ci: 0, A, du: Math.round(bl * 2), cb: DOUCE | OKLAB });
        }
      }
      // new combo : les fins passent de A à B ou l'inverse
      if (o.type & 4 && !a.noirBlanc) marque({ t, so: FINS, ci: 0, re: { 0: combo % 2 ? 255 : 0 }, du: Math.round(bl / 2), cb: DOUCE | OKLAB });
    }
    void duree;
    return { sections, marques };
  }

  // les couleurs du clip à l'instant t, d'après l'ancienne chorégraphie compilée (images [t, A, B, ...])
  function couleursDepuisChoreo(choreo) {
    const fr = (choreo && choreo.strips) || [];
    return (t) => {
      if (!fr.length) return ["00a0ff", "ff2080"];
      let lo = 0, hi = fr.length - 1;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (fr[m][0] <= t) lo = m; else hi = m - 1; }
      return [fr[lo][1], fr[lo][2]];
    };
  }

  const api = { propose, couleursDepuisChoreo, timingAt, finObjet, AMBIANCES };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else racine.Osu = api;
})(typeof window !== "undefined" ? window : globalThis);
