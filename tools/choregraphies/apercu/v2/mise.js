// La mise en scène v2 (2026-12-03) : le modèle de l'éditeur v2 et sa compilation en marques de spectacle.
// Référence : SPECTACLE-PROTOCOLE.md (sections 1 à 3). Sans interface : sert à l'éditeur (navigateur, window.Mise)
// et aux outils (node, module.exports) ; testé par v2/essai_mise.js.
//
// Une mise en scène (<morceau>.mise.json) :
//   sections : [{id, t, nom, mode: "bloc" | "remplace" | "herite", fondu: {du, cb}, defauts: [réglage, ...]}]
//      bloc     : au début de la section, chaque calque de chaque zone repart de ses réglages par défaut ; ce qui
//                 n'est pas défini est remis à zéro (calque vide, A blanc, B noir, intensité pleine, mélange remplace).
//      remplace : (2026-12-19) comme bloc, mais seulement pour les calques (zone, calque) que ses réglages nomment ;
//                 les autres continuent (les ambiances repos et key time d'une scène rave, par-dessus la sienne).
//      herite   : seuls les réglages donnés changent, le reste continue la section d'avant (redéfinition partielle).
//      Plusieurs sections au même instant s'appliquent dans l'ordre du fichier.
//      fondu  : la transition vers ces réglages (durée ms, courbe).
//   marques  : [{id, t, so, ci, br?, re?, A?, B?, i?, me?, le?, mod?, pendant?, fin?, de?, du?, cb?}] (mêmes clés que le
//      spectacle, moteur LED v2 : engine/choreo/marques2.py ; ci 0..5 = calque, 240 = niveau de la zone)
//      une marque avec « br » pose une brique sur sa ou ses zones et tient jusqu'à la marque de brique suivante sur
//      la même zone et le même calque ; une marque sans « br » est un réglage (couleur, réglage, intensité, lecture,
//      modulation). « pendant » (2026-12-05, en temps) : les oscillations de la marque (mod) s'arrêtent d'elles-mêmes
//      après cette durée (la compilation ajoute la marque d'arrêt) ; sans « pendant », elles durent jusqu'à une marque
//      qui les arrête (fin), une autre oscillation de la même cible ou la section suivante.
//   presets  : [{id, nom, couleur, marques: [{dt (en temps), so, ca, ...}]}]  des groupes de marques
//   poses    : [{id, preset, t, miroir?}]  un preset posé : lié (modifier le preset modifie toutes ses poses)
//   tete     : la piste de la tête, reprise telle quelle
//   palettes : (2026-12-19, optionnel) [{t, c1, c2, du?}] la palette au fil du temps. Une couleur (A, B) peut alors
//              être un RÔLE : "c1", "c2" (pleines), "c1m" / "c2m" (60 %), "c1s" / "c2s" (30 %), résolu à la compilation :
//              une section à son début, une pose de preset à son début (toutes ses marques), une marque à son instant.
//              À chaque changement, les calques en cours qui portent un rôle changent de couleur : le fond (calque 0)
//              en du ms (80 par défaut), les autres d'un coup 15 ms avant (un fondu pendant un flash le creuse).
//   ecrans   : [{id, t, shader?, tr?, trd?, r?: {u: {type, v}}, du?, cb?}] (2026-12-04) : une marque change
//              l'animation des écrans (shader, sa transition tr / trd) et / ou plusieurs de ses réglages (r), ceux-ci
//              sur une même rampe (du ms, courbe cb) ; dans le spectacle (inchangé) : [[t, {shader, tr?, trd?}],
//              [t, {u, type, v, du?, cb?}]…]. Les anciennes entrées ({shader} seul, {u, type, v…} seul) sont regroupées.
(function (racine) {
  "use strict";
  const NIVEAU = 240, TOUTES = 31, NB_SORTIES = 5, NB_CALQUES = 6;
  const ZONES = ["arche", "oreille G", "oreille D", "fin G", "fin D"];
  const MIROIR = [0, 2, 1, 4, 3];
  const CHAMPS = ["br", "re", "A", "B", "i", "me", "le", "mod", "fin"];
  const ROLES = { c1: 1, c2: 1, c1m: 0.6, c2m: 0.6, c1s: 0.3, c2s: 0.3 };
  const estRole = (c) => typeof c === "string" && c in ROLES;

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
  const estEffet = (m) => m.br !== undefined;
  function contenu(m) { const o = {}; for (const c of CHAMPS) if (m[c] !== undefined) o[c] = m[c]; return o; }

  // ---------------------------------------------------------------- palettes et rôles de couleur
  function paletteA(palettes, t) {
    let p = null;
    for (const x of palettes || []) { if (x.t <= t + 5) p = x; else break; }
    return p || (palettes && palettes[0]) || null;
  }
  const assombrit = (h, f) => [0, 2, 4].map((k) => Math.round(parseInt(h.substr(k, 2), 16) * f).toString(16).padStart(2, "0")).join("");
  function couleurRole(c, pal) {
    if (!estRole(c) || !pal) return c;
    const base = c.startsWith("c1") ? pal.c1 : (pal.c2 || pal.c1);
    return ROLES[c] === 1 ? base : assombrit(base, ROLES[c]);
  }
  function resoutRoles(m, pal) {
    if (!estRole(m.A) && !estRole(m.B)) return m;
    const o = { ...m };
    if (estRole(o.A)) o.A = couleurRole(o.A, pal);
    if (estRole(o.B)) o.B = couleurRole(o.B, pal);
    return o;
  }

  // ---------------------------------------------------------------- compilation : mise en scène -> spectacle
  // les réglages d'une section, fusionnés par zone et calque : {"s,ca": contenu}
  function reglagesSection(sec) {
    const regl = {};
    for (const d of sec.defauts || []) {
      for (const s of zonesDe(d.so)) {
        const k = s + "," + d.ci;
        const avant = regl[k] && regl[k].re;
        regl[k] = Object.assign(regl[k] || {}, contenu(d));
        if (d.re && avant) regl[k].re = Object.assign({}, avant, d.re);
      }
    }
    return regl;
  }
  // un calque qui repart de ses réglages (bloc, remplace) : ce qui n'est pas défini est remis à zéro
  function repart(v, ca) {
    if (ca === NIVEAU) return { i: v.i ?? 255, fin: [8], ...(v.mod && v.mod.length ? { mod: v.mod } : {}) };
    const c = { br: v.br ?? 0, A: v.A ?? "ffffff", B: v.B ?? "000000", i: v.i ?? 255, me: v.me ?? 0, le: v.le ?? 0,
                fin: [0, 1, 2, 3, 4, 5, 6, 7, 8] };
    if (v.re && Object.keys(v.re).length) c.re = v.re;
    if (v.mod && v.mod.length) c.mod = v.mod;
    return c;
  }
  function marquesSection(sec, opts) {
    const fondu = (opts && opts.sansFondu) ? {} : sec.fondu || {};
    const regl = reglagesSection(sec);             // "s,ca" -> contenu fusionné
    const voulu = [];                              // [{s, ca, c}]
    if (sec.mode === "herite") {
      for (const k in regl) { const [s, ca] = k.split(",").map(Number); voulu.push({ s, ca, c: regl[k] }); }
    } else if (sec.mode === "remplace") {
      for (const k in regl) { const [s, ca] = k.split(",").map(Number); voulu.push({ s, ca, c: repart(regl[k], ca) }); }
    } else {
      // une section « bloc » repart de zéro : brique, couleurs, intensité, mélange, lecture, et plus de modulation
      for (let s = 0; s < NB_SORTIES; s++) {
        for (let ca = 0; ca < NB_CALQUES; ca++) voulu.push({ s, ca, c: repart(regl[s + "," + ca] || {}, ca) });
        voulu.push({ s, ca: NIVEAU, c: repart(regl[s + "," + NIVEAU] || {}, NIVEAU) });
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
      const m = { t: sec.t, so: g.so, ci: g.ca, ...g.c };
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
    const o = { t: Math.max(0, Math.round(m.t)), so: m.so, ci: m.ci };
    for (const c of CHAMPS) if (m[c] !== undefined) o[c] = m[c];
    if (o.re && !Object.keys(o.re).length) delete o.re;
    if (o.mod && !o.mod.length) delete o.mod;
    if (o.fin && !o.fin.length) delete o.fin;
    if (m.de) o.de = Math.round(m.de);
    if (m.du) o.du = Math.round(m.du);
    if (m.cb) o.cb = m.cb;
    return o;
  }

  // -> liste de marques du spectacle, triées : par instant ; à instant égal, sections d'abord, puis les marques
  // d'effet (elles remettent les paramètres), puis l'ordre du fichier. opts.sansFondu : les sections s'appliquent
  // d'un coup (la boucle d'une scène rave : son fondu d'entrée sert entre deux scènes, pas dans la boucle)
  function compile(mise, g, opts) {
    g = g || grille(mise.tempo);
    const tmp = [];
    let n = 0;
    const presets = {};
    for (const p of mise.presets || []) presets[p.id] = p;
    const pals = (mise.palettes || []).slice().sort((a, b) => a.t - b.t);
    const pal = (t) => paletteA(pals, t);
    for (const sec of mise.sections || []) for (const m of marquesSection(sec, opts)) tmp.push({ m: resoutRoles(m, pal(sec.t)), p: 0, n: n++, src: { type: "section", obj: sec } });
    for (const m of mise.marques || []) tmp.push({ m: resoutRoles(m, pal(m.t)), p: 1, n: n++, src: { type: "marque", obj: m } });
    for (const pose of mise.poses || []) {
      const pr = presets[pose.preset];
      if (pr) marquesPose(pose, pr, g).forEach((m, i) => tmp.push({ m: resoutRoles(m, pal(pose.t)), p: 1, n: n++, src: { type: "pose", obj: pose, i } }));   // i : sa ligne dans le preset
    }
    for (const x of changementsPalette(mise.sections, pals)) tmp.push({ m: x.m, p: 0.2, n: n++, src: { type: "palette", obj: x.p } });
    // (2026-12-05) une oscillation à durée (« pendant », en temps) : l'arrêt est tiré ici, à l'instant voulu ; à instant
    // égal il passe avant les marques (p 0.5), pour ne pas couper une oscillation qui commence au même moment
    for (const x of tmp.slice()) {
      const m = x.m;
      if (!(m.pendant > 0) || !m.mod || !m.mod.length) continue;
      const t1 = versMs(g, versTemps(g, m.t + (m.de || 0)) + m.pendant);
      tmp.push({ m: { t: t1, so: m.so, ci: m.ci, fin: [...new Set(m.mod.map((d) => d.c))] }, p: 0.5, n: n++, src: x.src, arret: true });
    }
    for (const x of tmp) x.t = Math.max(0, Math.round(x.m.t));
    tmp.sort((a, b) => a.t - b.t || a.p - b.p || (estEffet(b.m) - estEffet(a.m)) || a.n - b.n);
    // _src (invisible en JSON) : d'où vient chaque marque, pour l'éditeur
    return tmp.map((x) => {
      const o = Object.defineProperty(nettoie(x.m), "_src", { value: x.src });
      if (x.arret) Object.defineProperty(o, "_arret", { value: true });   // l'arrêt tiré d'une oscillation à durée
      return o;
    });
  }

  // les marques de couleur de chaque changement de palette : les calques en cours (sections jusque-là) qui portent
  // un rôle prennent les nouvelles couleurs ; le fond en p.du ms, les autres d'un coup, 15 ms avant
  function changementsPalette(sections, pals) {
    const out = [];
    if (!pals.length) return out;
    const S = (sections || []).map((s, i) => ({ s, i })).sort((a, b) => a.s.t - b.s.t || a.i - b.i).map((x) => x.s);
    for (const p of pals) {
      const avant = S.filter((s) => s.t + 5 < p.t);
      if (!avant.length || S.some((s) => Math.abs(s.t - p.t) <= 5)) continue;   // une section à cet instant les résout
      const cour = {};                              // "s,ca" -> {A, B} en cours
      for (const sec of avant) {
        const regl = reglagesSection(sec);
        if (sec.mode !== "herite" && sec.mode !== "remplace") for (const k in cour) delete cour[k];
        for (const k in regl) {
          const r = regl[k], c = sec.mode === "herite" ? { ...(cour[k] || {}) } : {};
          if (r.A !== undefined) c.A = r.A;
          if (r.B !== undefined) c.B = r.B;
          cour[k] = c;
        }
      }
      const groupes = new Map();
      for (const k in cour) {
        const c = cour[k], [s, ca] = k.split(",").map(Number);
        if (!estRole(c.A) && !estRole(c.B)) continue;
        const o = {};
        if (estRole(c.A)) o.A = couleurRole(c.A, p);
        if (estRole(c.B)) o.B = couleurRole(c.B, p);
        const fond = ca === 0;
        const m = { t: fond ? p.t : p.t - 15, ci: ca, ...o, ...(fond ? { du: p.du ?? 80, cb: 49 } : {}) };
        const cle = JSON.stringify(m);
        const gr = groupes.get(cle);
        if (gr) gr.so |= 1 << s; else groupes.set(cle, { ...m, so: 1 << s });
      }
      for (const m of groupes.values()) out.push({ m, p });
    }
    return out;
  }

  function spectacle(mise, g) {
    g = g || grille(mise.tempo);
    return {
      version: 2, source: mise.morceau ? mise.morceau + ".mise.json (éditeur v2)" : (mise.source || ""), duree_ms: mise.duree_ms || 0,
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
                   defauts: [{ so: TOUTES, ci: 0, br: 1, A: "00a0ff", B: "ff2080" }, { so: TOUTES, ci: 4, br: 17 }] }],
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
    for (let s = 0; s < NB_SORTIES; s++) for (const ca of [0, 1, 2, 3, 4, 5, NIVEAU]) P[s + "," + ca] = { blocs: [], reglages: [] };
    for (const m of sp) {
      for (const s of zonesDe(m.so)) {
        const p = P[s + "," + m.ci];
        if (!p) continue;
        if (m.ci !== NIVEAU && estEffet(m)) {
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
                paletteA, couleurRole, resoutRoles, estRole, ROLES,
                detache, marquesPose, marquesSection, pistes, teteMise, teteSpectacle, ecransMise, ecransSpectacle, zonesDe, miroirMasque, id, contenu,
                NIVEAU, TOUTES, ZONES, MIROIR, NB_SORTIES, NB_CALQUES, CHAMPS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else racine.Mise = api;
})(typeof window !== "undefined" ? window : globalThis);
