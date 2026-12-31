// COPIE FIGÉE de apercu/v2/mise.js au format v1 (2026-12-05), pour leds2/convertit.js seulement : ne pas modifier.
// La mise en scène v2 (2026-12-03) : le modèle de l'éditeur v2 et sa compilation en marques de spectacle.
// Référence : SPECTACLE-PROTOCOLE.md (sections 1 à 3). Sans interface : sert à l'éditeur (navigateur, window.Mise)
// et aux outils (node, module.exports) ; testé par v2/essai_mise.js.
//
// Une mise en scène (<morceau>.mise.json) :
//   sections : [{id, t, nom, mode: "bloc" | "herite", fondu: {du, cb}, defauts: [réglage, ...]}]
//      bloc   : au début de la section, chaque calque de chaque zone repart de ses réglages par défaut ; ce qui
//               n'est pas défini est remis à zéro (calque vide, A blanc, B noir, intensité pleine, mélange remplace).
//      herite : seuls les réglages donnés changent, le reste continue la section d'avant (redéfinition partielle).
//      fondu  : la transition vers ces réglages (durée ms, courbe).
//   marques  : [{id, t, so, ca, ef?, pa?, A?, B?, i?, me?, de?, du?, cb?}] (mêmes clés que le spectacle)
//      une marque avec « ef » pose un effet sur sa ou ses zones et tient jusqu'à la marque d'effet suivante sur
//      la même zone et le même calque ; une marque sans « ef » est un réglage (couleur, paramètre, intensité).
//   presets  : [{id, nom, couleur, marques: [{dt (en temps), so, ca, ...}]}]  des groupes de marques
//   poses    : [{id, preset, t, miroir?}]  un preset posé : lié (modifier le preset modifie toutes ses poses)
//   tete     : la piste de la tête, reprise telle quelle
//   ecrans   : [{id, t, shader?, tr?, trd?, r?: {u: {type, v}}, du?, cb?}] (2026-12-04) : une marque change
//              l'animation des écrans (shader, sa transition tr / trd) et / ou plusieurs de ses réglages (r), ceux-ci
//              sur une même rampe (du ms, courbe cb) ; dans le spectacle (inchangé) : [[t, {shader, tr?, trd?}],
//              [t, {u, type, v, du?, cb?}]…]. Les anciennes entrées ({shader} seul, {u, type, v…} seul) sont regroupées.
(function (racine) {
  "use strict";
  const NIVEAU = 7, TOUTES = 31, NB_SORTIES = 5, NB_CALQUES = 4;
  const ZONES = ["arche", "oreille G", "oreille D", "fin G", "fin D"];
  const MIROIR = [0, 2, 1, 4, 3];
  const CHAMPS = ["ef", "pa", "A", "B", "i", "me"];

  // ---------------------------------------------------------------- tempo : les lignes rouges de la beatmap
  // g = {lignes: [{t, bl, mesure, b0, m0}]} ; b0 = nombre de temps écoulés depuis le début de la première ligne ;
  // m0 = mesures avant cette ligne (2026-12-04 : la numérotation continue d'un tempo à l'autre, une mesure
  // entamée avant un changement de tempo compte pour une)
  function grille(lignes) {
    const L = (lignes && lignes.length ? lignes : [{ t: 0, bl: 500, mesure: 4 }])
      .map((l) => ({ t: l.t, bl: l.bl, mesure: l.mesure || l.meter || 4 }))
      .sort((a, b) => a.t - b.t);
    L[0].b0 = 0; L[0].m0 = 0;
    for (let i = 1; i < L.length; i++) {
      const n = (L[i].t - L[i - 1].t) / L[i - 1].bl;
      L[i].b0 = L[i - 1].b0 + n;
      L[i].m0 = L[i - 1].m0 + Math.ceil(n / L[i - 1].mesure - 1e-6);
    }
    return { lignes: L };
  }
  function ligneA(g, ms) {
    const L = g.lignes;
    let lo = 0, hi = L.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (L[m].t <= ms) lo = m; else hi = m - 1; }
    return L[lo];
  }
  const versTemps = (g, ms) => { const l = ligneA(g, ms); return l.b0 + (ms - l.t) / l.bl; };
  function versMs(g, b) {
    const L = g.lignes;
    let l = L[0];
    for (const x of L) { if (x.b0 <= b) l = x; else break; }
    return l.t + (b - l.b0) * l.bl;
  }
  // l'instant de la grille le plus proche (div : divisions du temps, 4 = doubles croches) ; div 0 : pas d'aimant
  function aimante(g, ms, div) {
    if (!div) return Math.round(ms);
    const l = ligneA(g, ms), pas = l.bl / div;
    return Math.round(l.t + Math.round((ms - l.t) / pas) * pas);
  }
  // les traits de la grille entre a et b : [{t, fort (premier temps de mesure), temps (sur un temps)}]
  function traits(g, a, b, div) {
    const out = [];
    const L = g.lignes;
    for (let i = 0; i < L.length; i++) {
      const l = L[i], fin = i + 1 < L.length ? L[i + 1].t : Infinity;
      const pas = l.bl / div;
      if (fin < a) continue;
      if (l.t > b) break;
      let k = Math.max(0, Math.ceil((a - l.t) / pas));
      for (let t = l.t + k * pas; t < Math.min(fin, b + 1); k++, t = l.t + k * pas) {
        const temps = k % div === 0, n = k / div;
        out.push({ t, temps, fort: temps && n % l.mesure === 0, mesure: (l.m0 || 0) + Math.floor(n / l.mesure) + 1 });
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- outils
  let compteur = 0;
  const id = (p) => p + Date.now().toString(36) + (compteur++).toString(36);
  const zonesDe = (so) => [0, 1, 2, 3, 4].filter((s) => so & (1 << s));
  const miroirMasque = (so) => zonesDe(so).reduce((m, s) => m | (1 << MIROIR[s]), 0);
  const estEffet = (m) => m.ef !== undefined;
  function contenu(m) { const o = {}; for (const c of CHAMPS) if (m[c] !== undefined) o[c] = m[c]; return o; }

  // ---------------------------------------------------------------- compilation : mise en scène -> spectacle
  function marquesSection(sec) {
    const fondu = sec.fondu || {};
    const regl = {};                               // "s,ca" -> contenu fusionné
    for (const d of sec.defauts || []) {
      for (const s of zonesDe(d.so)) {
        const k = s + "," + d.ca;
        regl[k] = Object.assign(regl[k] || {}, contenu(d));
        if (d.pa && regl[k].pa !== d.pa) regl[k].pa = Object.assign({}, regl[k].pa || {}, d.pa);
      }
    }
    const voulu = [];                              // [{s, ca, c}]
    if (sec.mode === "herite") {
      for (const k in regl) { const [s, ca] = k.split(",").map(Number); voulu.push({ s, ca, c: regl[k] }); }
    } else {
      for (let s = 0; s < NB_SORTIES; s++) {
        for (let ca = 0; ca < NB_CALQUES; ca++) {
          const v = regl[s + "," + ca] || {};
          const c = { ef: v.ef ?? 0, A: v.A ?? "ffffff", B: v.B ?? "000000", i: v.i ?? 255, me: v.me ?? 0 };
          if (v.pa && Object.keys(v.pa).length) c.pa = v.pa;
          voulu.push({ s, ca, c });
        }
        voulu.push({ s, ca: NIVEAU, c: { i: (regl[s + "," + NIVEAU] || {}).i ?? 255 } });
      }
    }
    // les zones aux réglages identiques partagent une marque
    const groupes = new Map();
    for (const v of voulu) {
      const k = v.ca + "|" + JSON.stringify(v.c, Object.keys(v.c).sort());
      const g = groupes.get(k);
      if (g) g.so |= 1 << v.s; else groupes.set(k, { so: 1 << v.s, ca: v.ca, c: v.c });
    }
    const out = [];
    for (const g of groupes.values()) {
      const m = { t: sec.t, so: g.so, ca: g.ca, ...g.c };
      if (fondu.du) m.du = fondu.du;
      if (fondu.cb) m.cb = fondu.cb;
      out.push(m);
    }
    return out;
  }

  // les marques d'une pose de preset, à leurs vrais instants
  function marquesPose(pose, preset, g) {
    const b0 = versTemps(g, pose.t);
    return preset.marques.map((pm) => {
      const m = { ...pm, t: Math.round(versMs(g, b0 + pm.dt)), so: pose.miroir ? miroirMasque(pm.so) : pm.so };
      delete m.dt;
      return m;
    });
  }

  function nettoie(m) {
    const o = { t: Math.max(0, Math.round(m.t)), so: m.so, ca: m.ca };
    for (const c of CHAMPS) if (m[c] !== undefined) o[c] = m[c];
    if (o.pa && !Object.keys(o.pa).length) delete o.pa;
    if (m.de) o.de = Math.round(m.de);
    if (m.du) o.du = Math.round(m.du);
    if (m.cb) o.cb = m.cb;
    return o;
  }

  // -> liste de marques du spectacle, triées : par instant ; à instant égal, sections d'abord, puis les marques
  // d'effet (elles remettent les paramètres), puis l'ordre du fichier
  function compile(mise, g) {
    g = g || grille(mise.tempo);
    const tmp = [];
    let n = 0;
    const presets = {};
    for (const p of mise.presets || []) presets[p.id] = p;
    for (const sec of mise.sections || []) for (const m of marquesSection(sec)) tmp.push({ m, p: 0, n: n++, src: { type: "section", obj: sec } });
    for (const m of mise.marques || []) tmp.push({ m, p: 1, n: n++, src: { type: "marque", obj: m } });
    for (const pose of mise.poses || []) {
      const pr = presets[pose.preset];
      if (pr) for (const m of marquesPose(pose, pr, g)) tmp.push({ m, p: 1, n: n++, src: { type: "pose", obj: pose } });
    }
    for (const x of tmp) x.t = Math.max(0, Math.round(x.m.t));
    tmp.sort((a, b) => a.t - b.t || a.p - b.p || (estEffet(b.m) - estEffet(a.m)) || a.n - b.n);
    // _src (invisible en JSON) : d'où vient chaque marque, pour l'éditeur
    return tmp.map((x) => Object.defineProperty(nettoie(x.m), "_src", { value: x.src }));
  }

  function spectacle(mise, g) {
    g = g || grille(mise.tempo);
    return {
      version: 1, source: mise.morceau ? mise.morceau + ".mise.json (éditeur v2)" : (mise.source || ""), duree_ms: mise.duree_ms || 0,
      tempo: g.lignes.map((l) => ({ t: l.t, temps_ms: l.bl, par_mesure: l.mesure })),
      marques: compile(mise, g), tete: teteSpectacle(mise.tete),
      ...(mise.ecrans && mise.ecrans.length ? { ecrans: ecransSpectacle(mise.ecrans) } : {}),
      _doc: "compilé par l'éditeur v2 depuis " + (mise.morceau || "") + ".mise.json : ne pas modifier à la main",
    };
  }

  // ---------------------------------------------------------------- les écrans
  // vers les marques (idempotent) : une ancienne entrée de réglage devient r ; les entrées d'un même instant sont
  // regroupées quand c'est possible (une seule animation, des réglages différents, la même rampe)
  const ecransMise = (l) => {
    const out = [], parT = new Map();
    for (const x0 of l || []) {
      const x = Array.isArray(x0) ? { id: id("e"), t: x0[0], ...x0[1] } : { ...x0 };
      if (x.u !== undefined) { x.r = { ...(x.r || {}), [x.u]: { type: x.type || "float", v: x.v } }; delete x.u; delete x.type; delete x.v; }
      if (x.r && !Object.keys(x.r).length) delete x.r;
      if (!x.r) { delete x.du; delete x.cb; }
      const meme = (parT.get(x.t) || []).find((y) => !(x.shader !== undefined && y.shader !== undefined)
        && !(x.r && y.r && Object.keys(x.r).some((k) => k in y.r))
        && !(x.r && y.r && ((x.du || 0) !== (y.du || 0) || (x.cb || 0) !== (y.cb || 0))));
      if (!meme) { out.push(x); parT.set(x.t, [...(parT.get(x.t) || []), x]); continue; }
      for (const k of ["shader", "tr", "trd"]) if (x[k] !== undefined) meme[k] = x[k];
      if (x.r) {
        if (!meme.r) { if (x.du !== undefined) meme.du = x.du; if (x.cb !== undefined) meme.cb = x.cb; }
        meme.r = { ...(meme.r || {}), ...x.r };
      }
    }
    return out;
  };
  const ecransSpectacle = (l) => {
    const sortie = [];
    (l || []).forEach((x, i) => {
      if (Array.isArray(x)) { sortie.push([x, i, 0]); return; }
      const t = Math.max(0, Math.round(x.t));
      const ancien = {};
      for (const k of ["u", "type", "v"]) if (x[k] !== undefined) ancien[k] = x[k];
      if (x.shader !== undefined && x.shader !== null) {
        const o = { shader: x.shader };
        if (x.tr) o.tr = x.tr;
        if (x.trd !== undefined && x.trd !== null) o.trd = x.trd;
        sortie.push([[t, o], i, 0]);
      }
      const r = { ...(x.r || {}) };
      if (ancien.u !== undefined) r[ancien.u] = { type: ancien.type || "float", v: ancien.v };
      Object.entries(r).forEach(([u, d], k) => {
        const o = { u, type: d.type || "float", v: d.v };
        if (x.du) { o.du = x.du; if (x.cb !== undefined && x.cb !== null) o.cb = x.cb; }
        sortie.push([[t, o], i, k + 1]);
      });
    });
    return sortie.sort((a, b) => a[0][0] - b[0][0] || ("shader" in b[0][1]) - ("shader" in a[0][1]) || a[1] - b[1] || a[2] - b[2]).map((x) => x[0]);
  };

  // ---------------------------------------------------------------- la tête
  // dans la mise en scène : [{id, t, p ("face" | "effect" | "bright" | "palette"), v}] ; dans le spectacle (lu par
  // la régie du Pi) : [[t, p, v]] triés
  const teteMise = (l) => (l || []).map((x) => (Array.isArray(x) ? { id: id("h"), t: x[0], p: x[1], v: x[2] } : x));
  const teteSpectacle = (l) => (l || []).map((x) => (Array.isArray(x) ? x : [Math.max(0, Math.round(x.t)), x.p, x.v]))
    .map((x, i) => [x, i]).sort((a, b) => a[0][0] - b[0][0] || a[1] - b[1]).map((x) => x[0]);

  // ---------------------------------------------------------------- import d'un spectacle existant
  // toutes ses marques deviennent des marques de l'éditeur, dans une section « héritée » sans réglages : la
  // compilation redonne exactement le même spectacle
  function depuisSpectacle(sp, morceau, tempo) {
    return {
      version: 2, morceau, source: sp.source || "", duree_ms: sp.duree_ms || 0,
      tempo: tempo || (sp.tempo || []).map((l) => ({ t: l.t, bl: l.temps_ms, mesure: l.par_mesure })),
      sections: [{ id: id("s"), t: 0, nom: "importé", mode: "herite", fondu: {}, defauts: [] }],
      marques: sp.marques.map((m) => ({ id: id("m"), ...m })),
      presets: [], poses: [], tete: teteMise(sp.tete), ecrans: ecransMise(sp.ecrans),
    };
  }
  function vide(morceau, duree, tempo) {
    return {
      version: 2, morceau, source: "", duree_ms: duree || 0, tempo: tempo || [],
      sections: [{ id: id("s"), t: 0, nom: "début", mode: "bloc", fondu: { du: 0, cb: 0 },
                   defauts: [{ so: TOUTES, ca: 0, ef: 1, A: "00a0ff", B: "ff2080" }] }],
      marques: [], presets: [], poses: [], tete: [],
    };
  }

  // ---------------------------------------------------------------- presets
  // des marques choisies -> un preset (instants en temps, depuis la première) et sa pose à leur place
  function creePreset(mise, marques, nom, g) {
    g = g || grille(mise.tempo);
    const t0 = Math.min(...marques.map((m) => m.t)), b0 = versTemps(g, t0);
    const p = {
      id: id("p"), nom, couleur: "#" + Math.floor(0x404040 + Math.random() * 0xbfbfbf).toString(16).padStart(6, "0"),
      marques: marques.map((m) => { const o = { ...m, dt: +(versTemps(g, m.t) - b0).toFixed(4) }; delete o.t; delete o.id; return o; }),
    };
    return { preset: p, pose: { id: id("q"), preset: p.id, t: t0 } };
  }
  // détacher une pose : ses marques deviennent des marques ordinaires
  function detache(mise, pose, g) {
    const p = (mise.presets || []).find((x) => x.id === pose.preset);
    if (!p) return [];
    return marquesPose(pose, p, g || grille(mise.tempo)).map((m) => ({ id: id("m"), ...m }));
  }

  // ---------------------------------------------------------------- lecture pour l'interface
  // les blocs d'effet d'une zone et d'un calque : [{m, t, fin}] (fin = marque d'effet suivante ou section en bloc)
  // et ses réglages (marques sans effet) ; sp = marques compilées
  function pistes(sp, finMorceau) {
    const P = {};
    for (let s = 0; s < NB_SORTIES; s++) for (const ca of [0, 1, 2, 3, NIVEAU]) P[s + "," + ca] = { blocs: [], reglages: [] };
    for (const m of sp) {
      for (const s of zonesDe(m.so)) {
        const p = P[s + "," + m.ca];
        if (!p) continue;
        if (m.ca !== NIVEAU && estEffet(m)) {
          const der = p.blocs[p.blocs.length - 1];
          if (der && der.fin === undefined) der.fin = m.t;
          p.blocs.push({ m, t: m.t });
        } else p.reglages.push(m);
      }
    }
    for (const k in P) for (const b of P[k].blocs) if (b.fin === undefined) b.fin = finMorceau;
    return P;
  }

  const api = { grille, versTemps, versMs, aimante, traits, compile, spectacle, depuisSpectacle, vide, creePreset,
                detache, marquesPose, marquesSection, pistes, teteMise, teteSpectacle, ecransMise, ecransSpectacle, zonesDe, miroirMasque, id, contenu,
                NIVEAU, TOUTES, ZONES, MIROIR, NB_SORTIES, NB_CALQUES, CHAMPS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else racine.Mise = api;
})(typeof window !== "undefined" ? window : globalThis);
