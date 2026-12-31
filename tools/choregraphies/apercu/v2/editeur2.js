// Éditeur de spectacles v2 (2026-12-03). Le modèle et sa compilation sont dans mise.js ; ici, l'interface :
// la frise (sections, repères osu!, presets, tête, une piste par zone et par calque), l'inspecteur, la
// bibliothèque, l'aperçu des bandes rendu par le vrai moteur (zones.js, le même que l'ESP32), annuler/refaire,
// brouillon automatique, enregistrement et envoi au proto.
"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  const CAT = window.LEDS2_CATALOGUE, MI = window.Mise, Z = window.Leds2;   // moteur LED v2 (2026-12-05)
  const EFF = {}; for (const e of CAT.briques) EFF[e.n] = { ...e, nom: e.titre || e.nom };   // noms affichés
  const COUL_EFF = { 0: "#555560", 1: "#3fa7ff", 2: "#ffb02e", 3: "#ff4d6d", 4: "#c77dff", 16: "#e8e8ff", 17: "#3fd0b0" };
  const couleurEffet = (n) => COUL_EFF[n] || `hsl(${(n * 67) % 360} 75% 60%)`;
  const NOMS_Z = ["Arche", "Oreille G", "Oreille D", "Fin G", "Fin D"];
  const COURT_Z = ["Arche", "Or. G", "Or. D", "Fin G", "Fin D"];
  const BANDE = [0, 4, 1, 3, 2];         // sortie du moteur -> bande des vues (0 arche, 1 or. D, 2 fin D, 3 fin G, 4 or. G)
  const EFFETS_TETE = window.TETE.effets;   // tete_catalogue.js : le menu publié par le proto (choreo.py synchro)
  const FACES = window.TETE.visages;
  const NIV = MI.NIVEAU;
  const video = $("video"), frise = $("frise"), fx = frise.getContext("2d");

  const fmt = (ms) => { const s = Math.max(0, ms) / 1000, m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(3).padStart(6, "0")}`; };
  // position musicale « mesure.temps » avec la fraction du temps : 16.2¼, 16.3½, 16.1⅛ (sinon 16.2.37)
  const FRAC = { 0: "", 125: "⅛", 250: "¼", 375: "⅜", 500: "½", 625: "⅝", 750: "¾", 875: "⅞" };
  const posMesure = (bb, mesure) => {
    const b = Math.round(bb * 1000) / 1000, m = Math.floor(b / mesure) + 1, tps = b - (m - 1) * mesure, e = Math.floor(tps + 1e-6);
    const f = Math.round((tps - e) * 1000), fr = FRAC[f] ?? "." + String(Math.round((tps - e) * 100)).padStart(2, "0");
    return `${m}.${e + 1}${fr}`;
  };
  const fmtCourt = (ms) => { const s = Math.max(0, ms) / 1000, m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(1).padStart(4, "0")}`; };
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const hexRgb = (h) => [0, 2, 4].map((i) => parseInt(h.substr(i, 2), 16));
  function h(tag, attrs, ...enfants) {
    const e = document.createElement(tag);
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (k.startsWith("on")) e[k] = v;
      else if (k === "style" && typeof v === "object") Object.assign(e.style, v);
      else if (v === true) e.setAttribute(k, "");
      else if (v !== false && v != null) e.setAttribute(k, v);
    }
    for (const c of enfants.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : String(c));
    return e;
  }
  function toast(txt, erreur) {
    let t = $("toast");
    if (!t) { t = h("div", { id: "toast" }); document.body.append(t); }
    t.textContent = txt; t.className = erreur ? "erreur" : ""; t.style.display = "";
    clearTimeout(toast.k); toast.k = setTimeout(() => (t.style.display = "none"), erreur ? 6000 : 2500);
  }

  // ---------------------------------------------------------------- état
  const E = {
    nom: null, M: null, mise: null, g: null, sp: [], P: {}, lecteur: null, duree: 1,
    sel: new Set(), parId: new Map(),
    vue: { t0: -500, mspx: 20 }, t: 0, suivre: true,
    cible: { s: 0, ca: 0 }, effet: null, presetChoisi: null, deplie: new Set(), replie: new Set(), defil: 0, niveauRendu: new Set(),
    undo: [], redo: [], sale: false, dernierUndo: { cle: null, quand: 0 },
    presse: null, edition: null, visage: null, mode3d: true,
    derniereA: "00a0ff", derniereB: "ff2080",
  };
  window.E2 = E;   // pour la console

  // l'aimant : une division de la grille (0 : libre), ou « éléments » (2026-12-19) : ce qui existe déjà sur les
  // autres lignes attire (débuts et fins des marques, poses, tête, écrans, sections, tête de lecture) à moins de 6 px
  const aimantElements = () => $("aimant").value === "e";
  const aimant = () => (aimantElements() ? 0 : +$("aimant").value);
  const aim = (t, sansLecture) => Math.max(0, aimantElements() ? aimElements(t, sansLecture) : MI.aimante(E.g, t, aimant()));
  function aimElements(t, sansLecture) {
    const tol = 6 * E.vue.mspx, hors = (o) => o && E.sel.has(o.id);
    let best = null, bd = tol;
    const essaie = (u) => { const d = Math.abs(u - t); if (d <= bd) { best = u; bd = d; } };
    for (const m of E.sp || []) {
      if (m._src && hors(m._src.obj)) continue;
      essaie(m.t);
      if (m.de || m.du) essaie(m.t + (m.de || 0) + (m.du || 0));
    }
    for (const L of [E.mise.sections, E.mise.poses, E.mise.tete, E.mise.ecrans]) for (const o of L || []) if (!hors(o)) essaie(o.t);
    if (!sansLecture) essaie(E.t);
    E.guide = best;
    return best === null ? Math.round(t) : Math.round(best);
  }
  function ligne(t) { let l = E.g.lignes[0]; for (const x of E.g.lignes) { if (x.t <= t) l = x; else break; } return l; }
  // « mesure.temps » à l'instant t, numérotée sans repartir à 1 aux changements de tempo
  function mesureA(t) { const l = ligne(t); return posMesure(Math.max(0, MI.versTemps(E.g, t) - l.b0) + (l.m0 || 0) * l.mesure, l.mesure); }

  // ---------------------------------------------------------------- chargement
  async function api(p, corps) {
    const r = await fetch(p, corps === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corps) });
    const j = await r.json();
    if (!r.ok || j.erreur) throw new Error(j.erreur || r.status);
    return j;
  }

  async function init() {
    Ecrans.init($("ecranGlobal"), 256).then(() => { const i = $("ecranInfo"); if (i) $("ecranGlobal").append(i); }).catch((e) => console.warn("écrans :", e));
    api("/api/ecrans/synchro").then((s) => { $("synchro").title += s.quand ? `\ndernière : ${s.quand}` : "\njamais synchronisé : ce sont les shaders du dépôt"; }).catch(() => {});
    const liste = await api("/api/morceaux");
    const sel = $("morceau");
    // un morceau marqué cache_v2 (une ancienne version remplacée) n'est pas proposé, sauf si on l'ouvre par ?m=
    const qm = new URLSearchParams(location.search).get("m");
    for (const m of liste) if (!m.cache_v2 || m.nom === qm) sel.append(h("option", { value: m.nom }, `${m.titre} - ${m.artiste}`));
    const q = new URLSearchParams(location.search).get("m");
    if (q && liste.some((m) => m.nom === q)) sel.value = q;
    try {                                            // les scènes rave (2026-12-19)
      E.ravesListe = await api("/api/rave/scenes");
      const og = h("optgroup", { label: "Scènes rave" });
      for (const r of E.ravesListe.scenes) og.append(h("option", { value: "rave:" + r.id }, "rave · " + r.court));
      sel.append(og);
      const qr = new URLSearchParams(location.search).get("rave");
      if (qr && E.ravesListe.scenes.some((r) => r.id === qr)) sel.value = "rave:" + qr;
    } catch (e) { console.warn("scènes rave", e); }
    sel.onchange = () => ouvre(sel.value);           // le brouillon du morceau quitté est gardé, et repris au retour
    Tete3D.init($("vue3d"), video).catch((e) => { console.error(e); $("vue3d").textContent = "vue 3D indisponible : " + e; });
    Plat.init($("plat")).catch((e) => console.error("vue à plat :", e));
    bibliotheque();
    await ouvre(sel.value);
    new ResizeObserver(tailleFrise).observe(frise); tailleFrise();
    requestAnimationFrame(boucle);
  }

  async function ouvre(v) {
    gardeBrouillon();
    if (v.startsWith("rave:")) return chargeRave(v.slice(5));
    return charge(v);
  }
  async function charge(nom) {
    const [M, V] = await Promise.all([api("/api/morceau/" + nom), api("/api/v2/mise/" + nom)]);
    Metro.arrete(); E.rave = null; panneauRave(); $("biblio").classList.remove("enrave");
    E.nom = nom; E.M = M;
    const q = new URLSearchParams(location.search); q.delete("rave"); q.set("m", nom);
    history.replaceState(null, "", "?" + q.toString().replace(/=(&|$)/g, "$1"));
    video.src = "/media/" + nom;
    const tempo = ((M.beatmap && M.beatmap.timing) || []).filter((t) => t.uninh).map((t) => ({ t: t.t, bl: t.bl, mesure: t.meter || 4 }));
    E.duree = (V.spectacle && V.spectacle.duree_ms) || (M.choreo && M.choreo.duration_ms) || 180000;
    let mise = V.mise;
    if (!mise && V.spectacle) mise = MI.depuisSpectacle(V.spectacle, nom, tempo.length ? tempo : null);
    if (!mise) mise = MI.vide(nom, E.duree, tempo);
    if (!mise.tempo || !mise.tempo.length) mise.tempo = tempo;
    mise.morceau = nom;
    mise.ecrans = MI.ecransMise(mise.ecrans);
    // dans l'ordre où l'éditeur les tient (recompile), sinon un fichier pas trié paraîtrait déjà modifié
    for (const k of ["sections", "tete", "ecrans"]) if (Array.isArray(mise[k])) mise[k].sort((a, b) => a.t - b.t);
    E.enregistre = JSON.stringify(mise);
    // le brouillon (2026-12-04) : les changements non enregistrés sont gardés dans le navigateur et repris sans
    // question ; le bouton « Brouillon » du bandeau le dit, et « revenir à l'enregistré » l'abandonne (Ctrl+Z possible).
    // ?propre : ignorer le brouillon (essais sans tête).
    const brouillon = new URLSearchParams(location.search).has("propre") ? null : localStorage.getItem("v2brouillon:" + nom);
    // Le brouillon garde la version du fichier sur laquelle il a été commencé (_base). Si le fichier a changé depuis
    // (un script, un autre onglet), les deux sont fusionnés : les changements du brouillon par-dessus le fichier.
    let repris = 0, fusionne = false, ancienBrouillon = null;
    if (brouillon && brouillon !== E.enregistre) {
      try {
        const b = JSON.parse(brouillon);
        const base = b._base; delete b._base;
        if (!base || base === E.enregistre) {
          if (!base && !confirm(`Un brouillon non enregistré (du ${new Date(b._quand || 0).toLocaleString()}) existe, mais le fichier a peut-être changé depuis (par exemple par un script).\n\nOK : reprendre le brouillon tel quel (ce qui a changé dans le fichier sera perdu en enregistrant).\nAnnuler : ouvrir le fichier enregistré (Ctrl+Z redonne le brouillon).`)) ancienBrouillon = b;
          else { mise = b; repris = b._quand || 1; }
        } else { mise = fusion(JSON.parse(base), b, mise); repris = b._quand || 1; fusionne = true; }
      } catch (e) { console.warn("brouillon illisible", e); localStorage.removeItem("v2brouillon:" + nom); }
    }
    // un brouillon gardé pendant la modification d'un preset : elle reprend (sa pose est hors de la frise, ses marques
    // dessus) ; sans ça ses marques restaient orphelines et la pose perdue
    // (2026-12-20) un preset disparu (supprimé pendant sa modification) : la modification se referme, ses marques
    // ouvertes partent avec lui
    if (mise._ouvert && !(mise.presets || []).some((p) => p.id === mise._ouvert.preset)) {
      mise.marques = mise.marques.filter((m) => m._edition !== mise._ouvert.preset); delete mise._ouvert;
    }
    const ouvert = mise._ouvert && mise.marques.some((m) => m._edition === mise._ouvert.preset) ? mise._ouvert : null;
    delete mise._quand; delete mise._base; delete mise._ouvert;
    if (!ouvert) for (const m of mise.marques) delete m._edition;
    mise.tete = MI.teteMise(mise.tete);
    mise.ecrans = MI.ecransMise(mise.ecrans);
    // un même id deux fois (le doublon d'avant ce correctif) : le second est retiré
    let doublons = 0;
    for (const k of ["sections", "marques", "poses", "tete", "ecrans"]) {
      if (!Array.isArray(mise[k])) continue;
      const vus = new Set();
      mise[k] = mise[k].filter((x) => { if (!x.id || !vus.has(x.id)) { vus.add(x.id); return true; } doublons++; return false; });
    }
    if (doublons) setTimeout(() => toast(`${doublons} doublon${doublons > 1 ? "s" : ""} retiré${doublons > 1 ? "s" : ""} (même id, ajouté deux fois) : enregistre pour corriger le fichier.`), 1500);
    E.probServeur = [];
    E.mise = mise; E.undo = []; E.redo = []; E.sel.clear(); E.edition = ouvert;
    if (ancienBrouillon) { delete ancienBrouillon._quand; delete ancienBrouillon._ouvert; E.undo = [JSON.stringify(ancienBrouillon)]; }
    E.sale = JSON.stringify(mise) !== E.enregistre;
    E.t = 0; E.vue.t0 = -500; E.vue.mspx = 20;
    const qt = +new URLSearchParams(location.search).get("t");   // ?t=ms : ouvrir à cet instant
    if (qt > 0) { E.t = qt; E.vue.t0 = qt - 3000; }
    recompile(); inspecteur(); presets(); couleurs(); majBoutons(); bandeau();
    etatPi();
    teteRendue = V.mise ? null : JSON.stringify(MI.spectacle({ ...E.mise, marques: [], sections: [], poses: [] }).tete);
    if (repris && E.sale) toast(fusionne ? `Brouillon repris et fusionné avec le fichier, qui avait changé depuis : tes changements par-dessus. Rien n'est enregistré tant que tu n'enregistres pas.`
      : `Brouillon repris (non enregistré, du ${new Date(repris).toLocaleString()}). ⤺ à côté d'Enregistrer pour revenir au fichier enregistré.`);
    else if (ancienBrouillon) toast("Fichier enregistré ouvert ; Ctrl+Z redonne ton ancien brouillon.");
    else if (repris) localStorage.removeItem("v2brouillon:" + nom);
    chargeVisage(nom).then(() => { if (!V.mise) return; demandeVisage(true); });
  }

  // fusion à trois (2026-12-04) : base = le fichier quand le brouillon a commencé, mien = le brouillon, fichier =
  // le fichier d'aujourd'hui. Par listes d'objets à id : ce que le brouillon a ajouté, changé ou retiré depuis la base
  // est rejoué sur le fichier (en cas de conflit, le brouillon gagne) ; les autres champs : ceux du brouillon s'il
  // les a changés.
  function fusion(base, mien, fichier) {
    const out = JSON.parse(JSON.stringify(fichier)), j = JSON.stringify;
    for (const k of Object.keys(mien)) {
      if (k.startsWith("_")) continue;
      const lb = base[k], lm = mien[k];
      const listeIds = Array.isArray(lm) && lm.every((x) => x && typeof x === "object" && x.id) && Array.isArray(lb);
      if (!listeIds) { if (j(lm) !== j(lb)) out[k] = JSON.parse(j(lm)); continue; }
      const parB = new Map(lb.map((x) => [x.id, x])), parM = new Map(lm.map((x) => [x.id, x]));
      let lo = Array.isArray(out[k]) ? out[k] : [];
      lo = lo.filter((x) => !(parB.has(x.id) && !parM.has(x.id)));            // retirés dans le brouillon
      const idx = new Map(lo.map((x, i) => [x.id, i]));
      for (const x of lm) {
        const b = parB.get(x.id);
        if (b && j(b) === j(x)) continue;                                     // pas touché dans le brouillon
        if (idx.has(x.id)) lo[idx.get(x.id)] = JSON.parse(j(x)); else lo.push(JSON.parse(j(x)));
      }
      out[k] = lo;
    }
    return out;
  }
  async function chargeVisage(nom, base = "/api/visage/", fichier = nom) {
    if (base === "/api/visage/") E.visage = null;
    try {
      const q = "?" + Date.now();
      const [meta, buf] = await Promise.all([api(`${base}${fichier}.json${q}`),
        fetch(`${base}${fichier}${q}`).then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })]);
      if (E.nom === nom) E.visage = { ...meta, data: new Uint8Array(buf) };
    } catch (e) { /* pas de visage rendu : les panneaux restent éteints */ }
  }
  // le visage de la tête éditée : rendu par le vrai firmware sur le PC (quelques secondes), puis rechargé
  let teteRendue = null, visageK = 0;
  // (2026-12-19) en rave, la boucle est rendue deux fois et l'aperçu montre le second tour : la tête y arrive dans
  // l'état où la laisse la fin de la boucle, comme sur le proto dès le deuxième tour (sinon chaque tour rejouait le
  // passage depuis le visage de la scène vers celui posé dans la boucle)
  const tourVisage = () => (E.rave && E.mise._mesures ? Math.round(E.mise._mesures * 4 * ligne(1000).bl) : 0);
  function demandeVisage(tout_de_suite) {
    let tete = MI.spectacle({ ...E.mise, marques: [], sections: [], poses: [] }).tete;
    const L = tourVisage();
    if (L) tete = [...tete, ...tete.filter((x) => x[0] >= 1000).map((x) => [x[0] + L, ...x.slice(1)])].sort((a, b) => a[0] - b[0]);
    const cle = JSON.stringify(tete);
    if (cle === teteRendue) return;
    clearTimeout(visageK);
    visageK = setTimeout(async () => {
      teteRendue = cle;
      const nom = E.nom;
      try {
        const { rendu } = await api("/api/v2/visage/" + nom, { tete: JSON.parse(cle), duree: E.duree + L });
        for (let i = 0; i < 60 && E.nom === nom; i++) {
          await new Promise((r) => setTimeout(r, 1000));
          const e = (await api("/api/essai-etat/" + nom + "-v2")).essai;
          if (e.erreur) { toast("Visage : " + e.erreur, true); return; }
          if (e.fait >= rendu) { await chargeVisage(nom, "/api/visage-essai/", nom + "-v2"); return; }
        }
      } catch (e) { console.warn("visage", e); }
    }, tout_de_suite ? 0 : 1200);
  }
  function imageVisage(t) {
    const V = E.visage;
    if (!V) return null;
    if (t >= 1000) t += tourVisage();                  // en rave : le second tour (voir demandeVisage)
    const n = V.pixels * 3, k = Math.max(0, Math.min(V.images - 1, Math.floor(t / 1000 * V.fps)));
    const o = k * n * (V.panneaux || 1);
    return [V.data.subarray(o, o + n), V.panneaux === 2 ? V.data.subarray(o + n, o + 2 * n) : V.data.subarray(o, o + n)];
  }

  // ---------------------------------------------------------------- preset en modification (2026-12-05)
  // tout se concentre sur le preset : seules ses marques se choisissent et se modifient, le reste est grisé mais
  // reste visible (le contexte) ; la tête de lecture est libre, la boucle sur le preset est un choix
  const dEdition = (o) => !!(E.edition && o && o._edition === E.edition.preset);              // une marque du preset
  const horsEdition = (m) => !!E.edition && !(m._src && m._src.type === "marque" && dEdition(m._src.obj));   // compilée
  function bloqueEdition() {
    if (!E.edition) return false;
    toast("Pendant la modification du preset, seules ses marques se modifient : « Valider » ou « Abandonner » en haut d'abord.", true);
    return true;
  }
  // du début de la pose à la fin de sa dernière marque (fondu et durée d'oscillation compris)
  function bornesEdition() {
    const ed = E.edition, ms = E.mise.marques.filter(dEdition);
    let fin = ed.pose.t;
    for (const m of ms) {
      const t1 = m.t + (m.de || 0);
      fin = Math.max(fin, t1 + (m.du || 0));
      if (m.pendant > 0) fin = Math.max(fin, MI.versMs(E.g, MI.versTemps(E.g, t1) + m.pendant));
    }
    const debut = Math.min(ed.pose.t, ...ms.map((m) => m.t));
    return { debut, fin: Math.max(fin, debut + 1) };
  }

  // ---------------------------------------------------------------- modifications, annuler, brouillon
  function recompile() {
    E.g = MI.grille(E.mise.tempo);
    Ecrans.horloge(E.mise.tempo);                        // les animations au rythme bpm battent avec le morceau
    // un preset en modification : ses autres poses suivent en direct (le preset enregistré ne change qu'en validant)
    const pe = E.edition && E.mise.presets.find((p) => p.id === E.edition.preset);
    const opts = { sansFondu: !!E.rave };
    E.sp = MI.compile(pe ? { ...E.mise, presets: E.mise.presets.map((p) => (p === pe ? { ...p, marques: marquesEdition(E.edition) } : p)) } : E.mise, E.g, opts);
    E.P = MI.pistes(E.sp, E.duree);
    // aperçu « preset seul » : les LED jouent ses marques sur le fond des sections, sans les autres marques ni poses
    // (un preset de niveau, le stroboscope, a besoin d'une couleur dessous) ; la frise montre toujours tout
    E.lecteur = new Z.Lecteur(pe && E.edition.seul
      ? MI.compile({ ...E.mise, marques: E.mise.marques.filter(dEdition), poses: [] }, E.g, opts)
      : E.sp);
    E.parId.clear();
    for (const s of E.mise.sections) E.parId.set(s.id, { type: "section", obj: s });
    for (const m of E.mise.marques) E.parId.set(m.id, { type: "marque", obj: m });
    for (const p of E.mise.poses) E.parId.set(p.id, { type: "pose", obj: p });
    for (const x of E.mise.tete) E.parId.set(x.id, { type: "tete", obj: x });
    E.mise.tete.sort((a, b) => a.t - b.t);
    if (!E.mise.ecrans) E.mise.ecrans = [];
    for (const x of E.mise.ecrans) E.parId.set(x.id, { type: "ecran", obj: x });
    E.mise.ecrans.sort((a, b) => a.t - b.t);
    E.spEcrans = MI.ecransSpectacle(E.mise.ecrans);
    for (const id of [...E.sel]) if (!E.parId.has(id)) E.sel.delete(id);
    E.mise.sections.sort((a, b) => a.t - b.t);
    majProblemes(); planifieVerif();
  }
  // fn change E.mise ; cle : des changements rapprochés de même clé (un curseur qu'on tire) font un seul « annuler »
  function modifie(fn, cle, sansInspecteur) {
    const now = performance.now();
    if (!(cle && E.dernierUndo.cle === cle && now - E.dernierUndo.quand < 1500)) {
      E.undo.push(instantane());
      if (E.undo.length > 80) E.undo.shift();
      E.redo = [];
    }
    E.dernierUndo = { cle, quand: now };
    const avant = E.edition ? new Set(E.mise.marques.map((m) => m.id)) : null;
    fn();
    if (avant && E.edition) for (const m of E.mise.marques) if (!avant.has(m.id)) m._edition = E.edition.preset;
    // un curseur ou une couleur qu'on tire envoie des dizaines de changements par seconde : un seul recalcul par image
    if (cle && sansInspecteur) { if (!modifie.k) modifie.k = requestAnimationFrame(() => { modifie.k = 0; apresModif(true); }); }
    else { if (modifie.k) { cancelAnimationFrame(modifie.k); modifie.k = 0; } apresModif(sansInspecteur); }
  }
  let brouillonK = 0;
  const gardeBrouillon = () => {
    clearTimeout(brouillonK);
    if (!E.nom || !E.mise) return;
    if (!E.sale) { localStorage.removeItem("v2brouillon:" + E.nom); return; }
    try { localStorage.setItem("v2brouillon:" + E.nom, JSON.stringify({ ...(E.rave ? E.mise : E.mise), _quand: Date.now(), _base: E.enregistre, _ouvert: E.edition || undefined })); }
    catch (e) { console.warn("brouillon trop gros pour le navigateur", e); }
  };
  window.addEventListener("pagehide", gardeBrouillon);
  function apresModif(sansInspecteur) {
    if (E.rave && E.mise._vue) Object.assign(E.rave, E.mise._vue);    // annuler remet aussi la vue (cadence, key, tempo)
    recompile();
    E.sale = estSale();
    majBoutons();
    if (!sansInspecteur) inspecteur();
    presets();
    if (E.rave) { panneauRave(); if (!E.edition) planifieBoucle(); }   // un preset ouvert : la boucle attend qu'il soit fermé
    if (teteRendue !== undefined) demandeVisage();
    clearTimeout(brouillonK);
    brouillonK = setTimeout(gardeBrouillon, 800);
  }
  // (2026-12-05) un instantané garde aussi le preset ouvert : annuler pendant (ou à travers) une modification de
  // preset la rouvre ou la referme avec le reste. Sans ça, annuler remettait la pose ouverte et « Valider » l'ajoutait
  // une seconde fois (deux poses de même id, liées).
  const instantane = () => JSON.stringify({ m: E.mise, ed: E.edition });
  function restaure(txt) {
    const o = JSON.parse(txt);
    if (o && o.m) { E.mise = o.m; E.edition = o.ed || null; } else { E.mise = o; E.edition = null; }
    bandeau();
  }
  function annule() {
    if (!E.undo.length) return;
    E.redo.push(instantane()); restaure(E.undo.pop());
    E.dernierUndo = { cle: null, quand: 0 }; apresModif();
  }
  function refait() {
    if (!E.redo.length) return;
    E.undo.push(instantane()); restaure(E.redo.pop());
    E.dernierUndo = { cle: null, quand: 0 }; apresModif();
  }
  function majBoutons() {
    $("annuler").disabled = !E.undo.length; $("refaire").disabled = !E.redo.length;
    $("enregistrer").classList.toggle("sale", E.sale);
    $("enregistrer").textContent = E.sale ? "Enregistrer •" : "Enregistré";
    $("revenir").disabled = !E.sale;
    document.title = (E.sale ? "• " : "") + "Éditeur v2 - " + (E.nom || "");
  }

  async function enregistre() {
    if (E.edition) { toast("Termine d'abord la modification du preset (bandeau en haut).", true); return; }
    if (E.rave) {
      try {
        await api("/api/rave/enregistre/" + E.rave.id, { fichier: pourFichier(E.mise) });
        E.enregistre = JSON.stringify(pourFichier(E.mise)); E.sale = false; majBoutons();
        localStorage.removeItem("v2brouillon:" + E.nom);
        toast("Scène enregistrée");
        etatPi();
      } catch (e) { toast("Pas enregistré : " + e.message, true); }
      return;
    }
    try {
      const sp = MI.spectacle(E.mise, E.g);
      sp.duree_ms = E.duree;
      const r = await api("/api/v2/enregistre/" + E.nom, { mise: E.mise, spectacle: sp });
      E.enregistre = JSON.stringify(E.mise); E.sale = false; majBoutons();
      localStorage.removeItem("v2brouillon:" + E.nom);
      toast(`Enregistré : ${r.marques} marques (${r.taille_ko} Ko)`);
      etatPi();
    } catch (e) { toast("Pas enregistré : " + e.message, true); }
  }
  // revenir au fichier enregistré : le brouillon est abandonné, mais c'est un changement comme un autre (Ctrl+Z le rend)
  function revient() {
    if (!E.sale) return;
    modifie(() => { E.mise = E.rave ? depuisFichier(JSON.parse(E.enregistre), E.mise._vue) : JSON.parse(E.enregistre); E.edition = null; });
    localStorage.removeItem("v2brouillon:" + E.nom);
    toast("Revenu au fichier enregistré (Ctrl+Z pour retrouver le brouillon).");
  }
  async function envoie() {
    if (E.sale && !confirm(`Il y a des changements non enregistrés : seul${E.rave ? "e la scène enregistrée part" : " le spectacle enregistré part"}. Continuer ?`)) return;
    $("envoyer").disabled = true;
    try {
      const r = await api(E.rave ? "/api/rave/envoie/" + E.rave.id : "/api/v2/envoie/" + E.nom, {});
      toast(r.ok ? "Envoyé au proto " + r.sortie : "Échec : " + r.sortie, !r.ok);
    } catch (e) { toast("Échec : " + e.message, true); }
    $("envoyer").disabled = false;
    etatPi();
  }
  async function etatPi() {
    $("etatpi").textContent = "proto : …";
    try { const r = await api(E.rave ? "/api/rave/pi/" + E.rave.id : "/api/v2/pi/" + E.nom); $("etatpi").textContent = "proto : " + r.etat; }
    catch (e) { $("etatpi").textContent = "proto : ?"; }
  }

  // ---------------------------------------------------------------- mode rave (2026-12-19, RAVE-EDITEUR.md)
  // Une scène rave s'ouvre comme un morceau : ses ambiances sont des sections (normal, repos, key, ces deux-là en
  // « remplace »), ses coups des presets. Chaque cadence a sa boucle (1, 2 ou 4 mesures) : la frise EST la boucle
  // affichée (poses, marques, effets de tête), éditée comme un morceau ; ses instants sont gardés en temps (b) dans le
  // fichier. Ce que la scène en tire (visage, palette, couleurs qui bougent, écrans) vient de la régie (serveur,
  // /api/rave/boucle) et ne s'enregistre pas (« auto »). La vue (cadence, key time, tempo) est dans la mise (_vue) :
  // annuler la remet aussi. La boucle affichée : _mesures, _pal (ses couleurs) et les poses, marques, têtes.
  const ORDRE_AMB = { normal: 0, repos: 1, key: 2 };
  const NOM_AMB = { normal: "ambiance", repos: "ambiance au repos", key: "ambiance du key time" };
  const CADS = [[0, "repos"], [4, "mesure"], [2, "2 temps"], [1, "temps"], [0.5, "½ temps"]];
  const MOUVEMENTS = [["", "fixes"], ["echange", "s'échangent"], ["complement", "complémentaires"], ["roue", "tournent (roue)"]];
  const tri = (l) => l.sort((a, b) => (ORDRE_AMB[a.id] ?? 9) - (ORDRE_AMB[b.id] ?? 9));
  const DEF_MES = (c) => (+c === 0 ? 2 : 1);
  const nomCad = (c) => (CADS.find((x) => x[0] === +c) || [0, String(c)])[1];
  // les instants : en ms sur la frise (la boucle part de 1 s), en temps dans le fichier
  const blDe = (mise) => 60000 / mise._vue.bpm;
  const versT = (mise, b) => 1000 + b * blDe(mise);
  const versB = (mise, t) => { let b = +((t - 1000) / blDe(mise)).toFixed(4); const r = Math.round(b * 100) / 100; if (Math.abs(b - r) < 0.002) b = r; return b; };
  const posB = (b) => { const m = Math.floor(b / 4 + 1e-9), r = b - 4 * m, t = Math.floor(r + 1e-6); return `${m + 1}.${t + 1}${Math.abs(r - t - 0.5) < 1e-6 ? " et" : ""}`; };
  // la boucle que montre la frise : celle du key time pour cette cadence s'il en a une, sinon la normale
  function cible(mise) {
    const c = String(mise._vue.cadence), kb = ((((mise.rave || {}).key) || {}).boucles) || {};
    return { var: mise._vue.key && kb[c] ? "key" : "normal", c };
  }
  const boucleStockee = (mise, w, c) => ((((mise.rave || {})[w]) || {}).boucles || {})[c];
  // la boucle affichée, telle que le fichier la garde
  function boucleCourante(mise) {
    const ed = mise === E.mise && E.edition && !E.edition.provisoire ? [E.edition.pose] : [];
    const parB = (a, b) => a.b - b.b;
    const poses = [...mise.poses, ...ed].map((q) => { const { id, t, preset, ...r } = q; return { b: versB(mise, t), preset, ...r }; }).sort(parB);
    const marques = mise.marques.filter((m) => !m._edition).map((m) => { const { id, t, _edition, ...r } = m; return { b: versB(mise, t), ...r }; }).sort(parB);
    const tete = mise.tete.filter((x) => !x.auto).map((x) => ({ b: versB(mise, x.t), p: x.p, v: x.v })).sort(parB);
    const lo = { mesures: mise._mesures };
    if (poses.length) lo.poses = poses;
    if (marques.length) lo.marques = marques;
    if (tete.length) lo.tete = tete;
    if ((mise._pal || []).length) lo.palettes = mise._pal.map((p) => ({ ...p })).sort(parB);
    return lo;
  }
  // le fichier de la scène : seules les ambiances normal, repos, key (la régie n'en connaît pas d'autres)
  function pourFichier(mise) {
    const S = tri([...(mise.sections || []), ...(mise.ambiances || [])].filter((s) => s.id in ORDRE_AMB).map((s) => { const o = { ...s }; delete o.t; return o; }));
    const rave = JSON.parse(JSON.stringify(mise.rave || {}));
    if (mise._vue) {
      const { var: w, c } = cible(mise), lo = boucleCourante(mise);
      rave[w] = rave[w] || {};
      const bs = rave[w].boucles = rave[w].boucles || {};
      const vide = !lo.poses && !lo.marques && !lo.tete && !lo.palettes && lo.mesures === DEF_MES(c);
      if (bs[c] || !vide) bs[c] = lo;
      if (!Object.keys(bs).length) delete rave[w].boucles;
    }
    return { version: 3, genre: "rave", id: mise.id, nom: mise.nom, court: mise.court, sections: S, presets: mise.presets, rave };
  }
  // la boucle de la vue sur la frise (depuis le fichier)
  function chargeBoucle(mise) {
    const { var: w, c } = cible(mise), lo = boucleStockee(mise, w, c) || {};
    mise._mesures = lo.mesures || DEF_MES(c);
    mise.poses = (lo.poses || []).map((q) => { const { b, ...r } = q; return { id: MI.id("q"), t: versT(mise, b), ...r }; });
    mise.marques = (lo.marques || []).map((m) => { const { b, ...r } = m; return { id: MI.id("m"), t: versT(mise, b), ...r }; });
    mise.tete = (mise.tete || []).filter((x) => x.auto).concat((lo.tete || []).map((x) => ({ id: MI.id("h"), t: versT(mise, x.b), p: x.p, v: x.v })));
    mise._pal = (lo.palettes || []).map((p) => ({ ...p }));
  }
  function depuisFichier(f, vue) {
    const c = JSON.parse(JSON.stringify(f));
    const mise = { ...c, morceau: "rave-" + f.id, sections: [], ambiances: c.sections || [], marques: [], poses: [], tete: [], ecrans: [],
                   palettes: [], _vue: { ...vue } };
    mise.tempo = [{ t: 1000, bl: blDe(mise), mesure: 4 }];
    chargeBoucle(mise);
    return mise;
  }
  const estSale = () => (E.rave ? JSON.stringify(pourFichier(E.mise)) : JSON.stringify(E.mise)) !== E.enregistre;
  // une autre vue (cadence, key time, tempo) : la boucle affichée est rangée, l'autre vient sur la frise
  function changeVue(fn) {
    if (E.edition) fermePreset(true);
    modifie(() => {
      E.mise.rave = pourFichier(E.mise).rave;
      const avant = E.mise._vue.bpm;
      fn(E.mise._vue);
      if (E.mise._vue.bpm !== avant) E.mise.tempo = [{ t: 1000, bl: blDe(E.mise), mesure: 4 }];
      chargeBoucle(E.mise);
    });
    E.sel.clear(); inspecteur();
  }
  // la longueur de la boucle : plus longue, son contenu se répète (elle joue pareil) ; plus courte, la fin part
  function longueurBoucle(n) {
    const m = E.mise, L0 = m._mesures;
    if (n === L0) return;
    if (E.edition) fermePreset(true);
    modifie(() => {
      const dt = 4 * L0 * blDe(m), fin = versT(m, 4 * n) - 0.5;
      if (n > L0) {
        for (let k = 1; k < n / L0; k++) {
          m.poses.push(...m.poses.filter((q) => q.t < 1000 + dt - 0.5).map((q) => ({ ...clone(q), id: MI.id("q"), t: q.t + k * dt })));
          m.marques.push(...m.marques.filter((q) => q.t < 1000 + dt - 0.5).map((q) => ({ ...clone(q), id: MI.id("m"), t: q.t + k * dt })));
          m.tete.push(...m.tete.filter((x) => !x.auto && x.t < 1000 + dt - 0.5).map((x) => ({ ...clone(x), id: MI.id("h"), t: x.t + k * dt })));
          m._pal.push(...m._pal.filter((p) => p.b < 4 * L0).map((p) => ({ ...p, b: p.b + k * 4 * L0 })));
        }
      } else {
        m.poses = m.poses.filter((q) => q.t < fin);
        m.marques = m.marques.filter((q) => q.t < fin);
        m.tete = m.tete.filter((x) => x.auto || x.t < fin);
        m._pal = m._pal.filter((p) => p.b < 4 * n);
      }
      m._mesures = n;
    });
  }

  async function chargeRave(id) {
    const f = await api("/api/rave/scene/" + id);
    const base = (E.ravesListe && E.ravesListe.tempo) || 174;
    const vue = { cadence: E.rave ? E.rave.cadence : 1, key: false, bpm: E.rave ? E.rave.bpm : base };
    E.rave = { id, ...vue };
    E.nom = "rave-" + id; E.M = { morceau: { titre: f.court }, beatmap: null, choreo: null };
    const q = new URLSearchParams(location.search); q.delete("m"); q.set("rave", id);
    history.replaceState(null, "", "?" + q.toString());
    let mise = depuisFichier(f, vue);
    E.enregistre = JSON.stringify(pourFichier(mise));
    const brouillon = new URLSearchParams(location.search).has("propre") ? null : localStorage.getItem("v2brouillon:" + E.nom);
    let repris = 0;
    if (brouillon) {
      try {
        const b = JSON.parse(brouillon);
        if (!b._vue) throw new Error("ancien brouillon");
        if (b._base === E.enregistre || confirm("Un brouillon non enregistré de cette scène existe, mais le fichier a changé depuis.\n\nOK : reprendre le brouillon (ce qui a changé dans le fichier sera perdu en enregistrant).\nAnnuler : ouvrir le fichier.")) {
          repris = b._quand || 1; delete b._quand; delete b._base; mise = b;
        }
      } catch (e) { localStorage.removeItem("v2brouillon:" + E.nom); }
    }
    // (2026-12-20) une modification de preset ouverte dans le brouillon : elle reprend, comme pour un morceau ; son
    // preset disparu : ses marques partent avec lui (avant : elles restaient sur la frise, jamais enregistrées)
    const ouv = mise._ouvert; delete mise._ouvert;
    const reprend = ouv && (mise.presets || []).some((p) => p.id === ouv.preset) && (mise.marques || []).some((m) => m._edition === ouv.preset);
    if (!reprend) mise.marques = (mise.marques || []).filter((m) => !m._edition);
    E.probServeur = [];
    E.mise = mise; E.undo = []; E.redo = []; E.sel.clear(); E.edition = reprend ? ouv : null;
    Object.assign(E.rave, E.mise._vue);
    E.t = 1000; E.vue.t0 = 500; E.vue.mspx = 8;
    $("biblio").classList.add("enrave");
    await majBoucle();
    E.sale = estSale();
    inspecteur(); presets(); couleurs(); majBoutons(); bandeau(); etatPi();
    if (repris && E.sale) toast("Brouillon repris (non enregistré). ⤺ à côté d'Enregistrer pour revenir au fichier.");
    teteRendue = null; demandeVisage(true);
  }

  let boucleN = 0, boucleK = 0;
  const planifieBoucle = () => { clearTimeout(boucleK); boucleK = setTimeout(majBoucle, 120); };
  async function majBoucle() {
    if (!E.rave) return;
    const n = ++boucleN, V = E.mise._vue;
    let r;
    try { r = await api("/api/rave/boucle", { fichier: pourFichier(E.mise), cadence: V.cadence, key: V.key, bpm: V.bpm }); }
    catch (e) { toast("Boucle : " + e.message, true); return; }
    if (n !== boucleN || !E.rave) return;
    const actifs = new Map(r.sections.map((s) => [s.id, s.t]));
    const tout = [...E.mise.sections, ...(E.mise.ambiances || [])];
    E.mise.sections = tri(tout.filter((s) => actifs.has(s.id))).map((s) => Object.assign(s, { t: actifs.get(s.id) }));
    E.mise.ambiances = tri(tout.filter((s) => !actifs.has(s.id)).map((s) => { delete s.t; return s; }));
    E.probServeur = r.problemes || [];
    // ce que la scène donne (auto) remplace l'ancien ; le contenu de la boucle reste
    Object.assign(E.mise, { tempo: r.tempo, palettes: r.palettes, ecrans: MI.ecransMise(r.ecrans),
                            tete: MI.teteMise(r.tete).concat(E.mise.tete.filter((x) => !x.auto)) });
    E.duree = r.duree_ms;
    if (!video.paused) video.pause();
    Metro.suit();
    recompile(); couleurs(); presets(); panneauRave(); majBoutons();
    if (E.sel.size) inspecteur();
    if (teteRendue !== undefined) demandeVisage();
  }

  // le panneau « Scène rave » (en haut à gauche)
  function panneauRave() {
    const el = $("rave");
    if (!E.rave) { el.style.display = "none"; return; }
    el.style.display = "";
    el.innerHTML = "";
    // (rien n'est créé ici : un réglage absent se crée quand on le change, sinon la scène paraîtrait modifiée)
    const R = E.mise._vue, rv = E.mise.rave || {}, no = rv.normal || {}, ky = rv.key || {};
    const cree = (var_, k, init) => { E.mise.rave = E.mise.rave || {}; const v = E.mise.rave[var_] = E.mise.rave[var_] || {}; if (v[k] == null) v[k] = init; return v[k]; };
    // jouer
    const btn = (txt, actif, titre, onclick) => h("button", { class: actif ? "actif" : "", title: titre, onclick }, txt);
    const bpm = h("input", { type: "number", min: 40, max: 300, step: 1, value: R.bpm, class: "ms", title: "tempo de l'aperçu (la scène suit le tempo tapé sur la manette)" });
    bpm.onchange = () => changeVue((x) => (x.bpm = Math.max(40, Math.min(300, Math.round(+bpm.value) || 174))));
    // une pastille sur une boucle qui a des problèmes (le détail : onglet « Problèmes »)
    const marque = (niv) => (niv ? h("span", { class: "pastille " + niv }) : "");
    const pireDe = (...ks) => ks.map((k) => E.probBoucles.get(k)).reduce((a, b) => (!a || (b && NIV_ORDRE[b] > NIV_ORDRE[a]) ? b : a), undefined);
    el.append(h("h3", {}, "Scène rave ", h("small", {}, "la boucle sur la frise")),
      h("div", { class: "ligne" }, ...CADS.map(([c, n]) => { const b = btn(n, R.cadence === c, c ? `la boucle de la cadence ${n} (L1 / R1)` : "la boucle du repos", () => changeVue((x) => (x.cadence = c)));
        b.append(marque(pireDe("normal|" + c, ...(R.key ? ["key|" + c] : [])))); return b; })),
      h("div", { class: "ligne" },
        (() => { const b = btn("key time", R.key, "key time (L3)", () => changeVue((x) => (x.key = !x.key)));
          b.append(marque(pireDe("scene|key", ...CADS.map(([c]) => "key|" + c)))); return b; })(),
        h("label", {}, "tempo ", bpm)));
    // la boucle
    const { var: w, c } = cible(E.mise);
    const propreKey = w === "key";
    el.append(h("h3", {}, `Boucle ${nomCad(c)}${propreKey ? " du key time" : ""}`,
      h("small", {}, R.key && !propreKey ? "le key time rejoue la boucle normale" : "poser, déplacer, supprimer sur la frise ; clic droit sur la piste Tête pour un effet")));
    el.append(champ("longueur", selecteur([[1, "1 mesure"], [2, "2 mesures"], [4, "4 mesures"]], E.mise._mesures, (v) => longueurBoucle(+v))));
    const ligneB = [
      h("button", { title: "un preset vide, posé à la tête de lecture (✎ pour le remplir)", onclick: () => {
        const nom = prompt("Nom du nouveau preset :", `${R.key ? "key · " : ""}${nomCad(c)} · `);
        if (!nom) return;
        const pr = { id: MI.id("p"), nom, couleur: "#" + Math.floor(0x404040 + Math.random() * 0xbfbfbf).toString(16).padStart(6, "0"), marques: [] };
        const q = { id: MI.id("q"), preset: pr.id, t: aim(Math.max(1000, Math.min(E.t, E.duree - 1))) };
        modifie(() => { E.mise.presets.push(pr); E.mise.poses.push(q); E.presetChoisi = pr.id; });
        choisit([q.id]);
        toast(`Preset « ${nom} » posé en ${posB(versB(E.mise, q.t))} : ✎ pour le remplir.`);
      } }, "+ preset")];
    if (R.key) ligneB.push(propreKey
      ? h("button", { title: "le key time rejoue la boucle normale de cette cadence (la sienne est jetée)", onclick: () => { if (confirm("Jeter la boucle du key time de cette cadence ?")) { if (E.edition) fermePreset(true); modifie(() => { delete E.mise.rave.key.boucles[c]; if (!Object.keys(E.mise.rave.key.boucles).length) delete E.mise.rave.key.boucles; chargeBoucle(E.mise); }); } } }, "rejouer la boucle normale")
      : h("button", { title: "une boucle propre au key time pour cette cadence, partie d'une copie de la normale", onclick: () => { if (E.edition) fermePreset(true); modifie(() => { const lo = boucleCourante(E.mise); const k = cree("key", "boucles", {}); k[c] = lo; chargeBoucle(E.mise); }); } }, "boucle propre au key time"));
    el.append(h("div", { class: "ligne" }, ...ligneB));
    // les couleurs de la boucle (par-dessus celles de la scène et leur mouvement)
    const pals = E.mise._pal || [];
    el.append(h("div", { class: "sous" }, "Couleurs de la boucle", h("small", {}, pals.length ? " : elles remplacent le mouvement de couleur" : " : celles de la scène")));
    pals.forEach((p, i) => {
      const ou = h("input", { value: posB(p.b), class: "ms", title: "mesure.temps (« 1.3 et » : le « et » du temps 3)" });
      ou.onchange = () => { const m = ou.value.trim().match(/^(\d+)\.(\d+)( et)?$/); if (!m) { ou.value = posB(p.b); return; }
        const b = (+m[1] - 1) * 4 + (+m[2] - 1) + (m[3] ? 0.5 : 0); if (b < 0 || b >= 4 * E.mise._mesures) { ou.value = posB(p.b); return; } modifie(() => (p.b = b)); };
      el.append(h("div", { class: "ligne" }, ou, ...couleurChamp(p.c1, (x) => modifie(() => (p.c1 = x), "lp1" + i, true)), ...couleurChamp(p.c2, (x) => modifie(() => (p.c2 = x), "lp2" + i, true)),
        h("button", { class: "danger", onclick: () => modifie(() => E.mise._pal.splice(i, 1)) }, "×")));
    });
    el.append(h("div", { class: "ligne" }, h("button", { title: "un changement de couleurs au temps de la tête de lecture", onclick: () => {
      const b = Math.max(0, Math.min(4 * E.mise._mesures - 1, Math.round(versB(E.mise, E.t))));
      const base = MI.paletteA(E.mise.palettes || [], versT(E.mise, b)) || (R.key && ky.palette) || no.palette || { c1: "1060ff", c2: "8fd0ff" };
      modifie(() => { E.mise._pal.push({ b, c1: base.c1, c2: base.c2 }); E.mise._pal.sort((x, y) => x.b - y.b); });
    } }, "+ changement de couleurs")));
    // couleurs
    const v = R.key ? ky : no;
    el.append(h("h3", {}, `Couleurs ${R.key ? "du key time" : ""}`));
    if (R.key && !ky.palette) el.append(champ("palette", h("span", { class: "discret" }, "celle de la scène"), h("button", { onclick: () => modifie(() => { ky.palette = { ...(no.palette || { c1: "1060ff", c2: "8fd0ff" }) }; }) }, "une palette à part")));
    else {
      const p = v.palette || { c1: "1060ff", c2: "8fd0ff" }, vv = R.key ? "key" : "normal";
      el.append(champ("c1", ...couleurChamp(p.c1, (x) => modifie(() => (cree(vv, "palette", { ...p }).c1 = x), "pal1", true))),
        champ("c2", ...couleurChamp(p.c2, (x) => modifie(() => (cree(vv, "palette", { ...p }).c2 = x), "pal2", true))));
      if (R.key) el.append(h("button", { onclick: () => modifie(() => { delete ky.palette; }) }, "garder celle de la scène"));
    }
    const mv = v.couleur || {};
    const vk = R.key ? "key" : "normal", vm = () => (cree(vk, "couleur", null), E.mise.rave[vk]);
    el.append(champ("mouvement", selecteur(MOUVEMENTS, mv.mouvement || "", (x) => modifie(() => { vm().couleur = x ? { mouvement: x, niveau: mv.niveau || 4, ...(x === "roue" ? { pas: mv.pas || 30 } : {}) } : null; }))));
    if (mv.mouvement) {
      el.append(champ("tous les", selecteur([[0.5, "½ temps"], [1, "temps"], [2, "2 temps"], [4, "mesure"], [8, "2 mesures"], [16, "4 mesures"]], mv.niveau || 4, (x) => modifie(() => (vm().couleur.niveau = +x)))));
      if (mv.mouvement === "roue") el.append(champ("d'un pas de", ...curseur(5, 180, mv.pas || 30, (x) => modifie(() => (vm().couleur.pas = x), "pas", true), "°", 5)));
    }
    // tête
    el.append(h("h3", {}, `Tête ${R.key ? "du key time" : ""}`));
    const te = v.tete || {}, tt = () => cree(vk, "tete", {});
    el.append(champ("visage", selecteur([["", R.key ? "celui de la scène" : "celui de l'utilisateur"], ...FACES.map((f, i) => [i, f])], te.face ?? "", (x) => modifie(() => { const t = tt(); if (x === "") { if (R.key) t.face = null; else delete t.face; } else t.face = +x; }))));
    if (R.key) el.append(champ("couleurs", selecteur([["", "la palette"], ...(window.TETE.couleurs || []).map((f, i) => [i, f])], te.couleur ?? "", (x) => modifie(() => (tt().couleur = x === "" ? null : +x)))));
    // écrans
    const anims = (Ecrans.catalogue && Ecrans.catalogue.animations) || {};
    const ec = v.ecran || {};
    const liste = Object.entries(anims).sort((a, b) => a[1].titre.localeCompare(b[1].titre)).map(([n, a]) => [n, (a.emoji ? a.emoji + " " : "") + a.titre]);
    el.append(h("h3", {}, `Écrans ${R.key ? "du key time" : ""}`),
      champ("animation", selecteur([["", R.key ? "celle de la scène" : "aucune"], ...liste], ec.shader || "", (x) => modifie(() => { const w = (cree(vk, "ecran", null), E.mise.rave[vk]); if (x) w.ecran = { shader: x }; else delete w.ecran; }))));
    // ambiances (sections) et nom
    el.append(h("h3", {}, "Ambiances ", h("small", {}, "sur la frise : celles qui jouent ici")));
    for (const aid of ["repos", "key"]) {
      const s = [...E.mise.sections, ...(E.mise.ambiances || [])].find((x) => x.id === aid);
      el.append(h("div", { class: "ligne" }, h("span", {}, NOM_AMB[aid] + (s ? ` : ${(s.defauts || []).length} réglage(s)` : " : aucune (celle de la scène)")),
        s ? h("button", { class: "danger", title: "supprimer cette ambiance", onclick: () => { if (confirm(`Supprimer l'${NOM_AMB[aid]} ?`)) modifie(() => { E.mise.sections = E.mise.sections.filter((x) => x !== s); E.mise.ambiances = (E.mise.ambiances || []).filter((x) => x !== s); }); } }, "×")
          : h("button", { title: "une ambiance vide par-dessus celle de la scène (les calques qu'elle nomme repartent de ses réglages)", onclick: () => modifie(() => { (E.mise.ambiances = E.mise.ambiances || []).push({ id: aid, nom: NOM_AMB[aid], mode: "remplace", defauts: [] }); }) }, "créer")));
    }
    const court = h("input", { value: E.mise.court || "", maxlength: 12, title: "le nom court (écran OLED du casque)" });
    court.onchange = () => modifie(() => (E.mise.court = court.value.trim() || E.mise.id));
    const nom = h("textarea", { rows: 3, title: "la description de la scène" }, E.mise.nom || "");
    nom.onchange = () => modifie(() => (E.mise.nom = nom.value.trim()));
    el.append(h("h3", {}, "Nom"), champ("court", court), nom,
      h("div", { class: "ligne" }, h("button", { title: "une nouvelle scène, copie de celle-ci (à mettre ensuite sur un bouton de la manette)", onclick: async () => {
        const id = (prompt("Identifiant de la nouvelle scène (minuscules, chiffres, _) :", "") || "").trim();
        if (!id) return;
        if (E.sale && !confirm("Les changements non enregistrés de cette scène restent dans son brouillon. Continuer ?")) return;
        try {
          await api("/api/rave/nouvelle/" + id, { depuis: E.rave.id });
          const sel = $("morceau"), og = sel.querySelector("optgroup");
          og.append(h("option", { value: "rave:" + id }, "rave · " + id)); sel.value = "rave:" + id;
          await ouvre(sel.value);
          toast(`Scène ${id} créée (copie). Elle n'est sur aucun bouton de la manette pour l'instant.`);
        } catch (e) { toast("Pas créée : " + e.message, true); }
      } }, "+ nouvelle scène (copie)")));
  }

  // ---------------------------------------------------------------- opérations
  const marquesSel = () => [...E.sel].map((id) => E.parId.get(id)).filter((x) => x && x.type === "marque").map((x) => x.obj);
  const selUnique = () => (E.sel.size === 1 ? E.parId.get([...E.sel][0]) : null);
  function choisit(ids, ajoute) {
    E.selDefauts = null; E.presetInspecte = null;
    if (!E.gardeFocus) E.focusDefaut = null;          // seul ouvreDefaut garde le bloc pâle choisi
    if (!ajoute) E.sel.clear();
    if (E.edition) ids = ids.filter((id) => { const u = E.parId.get(id); return u && u.type === "marque" && dEdition(u.obj); });
    for (const id of ids) { if (ajoute && E.sel.has(id) && ids.length === 1) E.sel.delete(id); else E.sel.add(id); }
    inspecteur();
  }
  function masqueAvecMiroir(so) { return $("miroir").checked ? so | MI.miroirMasque(so) : so; }

  // l'outil (2026-12-04) : E.effet null = « sélection » (un clic ou un double-clic choisit, rien n'est posé) ;
  // un effet choisi à gauche = « poser » (le double-clic pose). Échap revient à la sélection.
  function outil(n) {
    E.effet = n;
    frise.style.cursor = n == null ? "" : "copy";
    bibliotheque();
  }
  function poseEffet(t, s, ca, ef) {
    ef = ef ?? E.effet;
    if (ef == null && ca !== NIV) { toast("Choisis d'abord un effet à gauche (outil sélection en ce moment).", true); return; }
    const m = { id: MI.id("m"), t: aim(t), so: masqueAvecMiroir(1 << s), ci: ca };
    if (ca === NIV) { m.i = 255; }
    else {
      m.br = ef;
      if (ef !== 0 && EFF[ef] && EFF[ef].genre === "source") { m.A = E.derniereA; m.B = E.derniereB; }
      if (ef !== 0 && EFF[ef] && EFF[ef].genre === "modificateur") m.A = "ffffff";
    }
    modifie(() => E.mise.marques.push(m));
    choisit([m.id]);
  }
  function nouvelleSection(t) {
    if (bloqueEdition()) return;
    if (E.rave) { toast("Une scène rave n'a que ses ambiances : normal, repos, key time (panneau « Scène rave »)."); return; }
    t = aim(t);
    if (E.mise.sections.some((s) => Math.abs(s.t - t) < 5)) { toast("Il y a déjà une section ici.", true); return; }
    const s = { id: MI.id("s"), t, nom: "section " + (E.mise.sections.length + 1), mode: "herite", fondu: { du: 0, cb: 1 }, defauts: [] };
    modifie(() => E.mise.sections.push(s));
    choisit([s.id]);
  }
  // (2026-12-19) détacher un réglage de sa section / l'y attacher ; sortir une marque d'un preset / l'y mettre.
  // Dans une scène rave, ce qui sort d'une section devient un preset posé à chaque mesure de ses boucles ; ce qui sort
  // d'un preset, un preset à part posé partout où l'autre l'est.
  const nomZonesDe = (so) => NOMS_Z.filter((_, i) => so & (1 << i)).join(", ");
  const couleurAuHasard = () => "#" + Math.floor(0x404040 + Math.random() * 0xbfbfbf).toString(16).padStart(6, "0");
  // chaque boucle de la scène : fnStock(boucle du fichier, w, c) pour les autres, fnFrise() pour celle de la frise
  function chaqueBoucle(vars, cads, creeNormales, fnStock, fnFrise) {
    const m = E.mise, cour = cible(m);
    m.rave = m.rave || {};
    for (const w of vars) {
      for (const [cad] of CADS) {
        const c = String(cad);
        if (!cads.includes(cad)) continue;
        if (w === cour.var && c === cour.c) { fnFrise(); continue; }
        const v = m.rave[w] = m.rave[w] || {};
        if (!(v.boucles && v.boucles[c])) {
          if (!(creeNormales && w === "normal")) continue;
          v.boucles = v.boucles || {}; v.boucles[c] = { mesures: DEF_MES(c) };
        }
        fnStock(v.boucles[c], w, c);
      }
      if (m.rave[w] && m.rave[w].boucles && !Object.keys(m.rave[w].boucles).length) delete m.rave[w].boucles;
    }
  }
  // détacher un ou plusieurs réglages de la section (Maj + clic pour en choisir plusieurs) : un seul preset
  function detacheDefaut(s, d) { detacheDefauts(s, [d]); }
  function detacheDefauts(s, ds) {
    if (bloqueEdition()) return;
    ds = ds.filter((d) => d.ci !== NIV);
    if (!ds.length) return;
    E.selDefauts = null;
    if (!E.rave) {
      const ms = ds.map((d) => ({ id: MI.id("m"), t: s.t, ...clone(d) }));
      modifie(() => { s.defauts = s.defauts.filter((x) => !ds.includes(x)); E.mise.marques.push(...ms); });
      choisit(ms.map((m) => m.id));
      toast(`${ms.length > 1 ? "Les réglages sont" : "Le réglage est"} maintenant des marques au début de la section.`);
      return;
    }
    const kb = ((E.mise.rave || {}).key || {}).boucles || {};
    if (s.id === "key" && !Object.keys(kb).length) { toast("Le key time rejoue les boucles normales : donne-lui d'abord une boucle propre (panneau « Scène rave »).", true); return; }
    const so = ds.reduce((a, d) => a | d.so, 0), cas = [...new Set(ds.map((d) => d.ci))].sort();
    const pr = { id: MI.id("p"), nom: `fond · ${nomZonesDe(so)} · calque${cas.length > 1 ? "s" : ""} ${cas.join(", ")}`, couleur: couleurAuHasard(),
                 marques: ds.map((d) => ({ dt: 0, ...clone(d) })) };
    // l'ambiance normale joue partout ; celle du repos à la cadence repos ; celle du key time dans ses boucles
    const vars = s.id === "key" ? ["key"] : ["normal", "key"], cads = s.id === "repos" ? [0] : CADS.map((x) => x[0]);
    modifie(() => {
      s.defauts = s.defauts.filter((x) => !ds.includes(x));
      E.mise.presets.push(pr);
      chaqueBoucle(vars, cads, s.id !== "key",
        (lo) => { lo.poses = lo.poses || []; for (let b = 0; b < 4 * (lo.mesures || 1); b += 4) lo.poses.push({ b, preset: pr.id }); lo.poses.sort((x, y) => x.b - y.b); },
        () => { for (let b = 0; b < 4 * E.mise._mesures; b += 4) E.mise.poses.push({ id: MI.id("q"), preset: pr.id, t: versT(E.mise, b) }); });
    });
    toast(`${ds.length > 1 ? ds.length + " réglages détachés" : "Réglage détaché"} : le preset « ${pr.nom} » est posé au début de chaque mesure, dans toutes les boucles${s.id === "repos" ? " du repos" : s.id === "key" ? " du key time" : ""}. Un mouvement lent (respiration, vague) repart donc à chaque mesure.`);
  }
  function versDefaut(m) { const d = clone(m); delete d.t; delete d.id; delete d._edition; delete d.dt; return d; }
  function attacheSection(m) {
    if (m.ci === NIV) { toast("Un niveau de zone se règle dans la section elle-même.", true); return; }
    const s = sectionA(m.t);
    if (!s) return;
    modifie(() => {
      E.mise.marques = E.mise.marques.filter((x) => x.id !== m.id);
      s.defauts.push(versDefaut(m));
      if (m._edition && E.edition) E.edition.retire = true;
    });
    choisit([s.id]);
    toast(`Réglage attaché à ${E.rave ? "l'" + (NOM_AMB[s.id] || "ambiance") : "la section « " + (s.nom || "") + " »"} : il vaut pour toute ${E.rave ? "l'ambiance" : "la section"}${m._edition ? " ; valide le preset pour l'en retirer" : ""}.`);
  }
  function sortDuPreset(m) {
    const ed = E.edition;
    if (!ed || m._edition !== ed.preset) return;
    if (!E.rave) {
      modifie(() => { delete m._edition; ed.retire = true; });
      toast("La marque n'est plus dans le preset : elle reste ici seulement, ses autres poses ne l'ont plus (après validation).");
      return;
    }
    const pr0 = E.mise.presets.find((p) => p.id === ed.preset);
    let dt = +(MI.versTemps(E.g, m.t) - MI.versTemps(E.g, ed.pose.t)).toFixed(4);
    if (Math.abs(dt - Math.round(dt * 100) / 100) < 0.002) dt = Math.round(dt * 100) / 100;   // l'arrondi des ms
    const d = versDefaut(m);
    const pr = { id: MI.id("p"), nom: `${pr0 ? pr0.nom : "preset"} · ${nomZonesDe(m.so)}`, couleur: couleurAuHasard(), marques: [{ dt, ...d }] };
    modifie(() => {
      E.mise.marques = E.mise.marques.filter((x) => x.id !== m.id);
      E.mise.presets.push(pr); ed.retire = true;
      chaqueBoucle(["normal", "key"], CADS.map((x) => x[0]), false,
        (lo) => { if (lo.poses) { lo.poses.push(...lo.poses.filter((q) => q.preset === ed.preset).map((q) => ({ ...q, preset: pr.id }))); lo.poses.sort((x, y) => x.b - y.b); } },
        () => { const ps = [...E.mise.poses, ...(ed.provisoire ? [] : [ed.pose])].filter((q) => q.preset === ed.preset);
                E.mise.poses.push(...ps.map((q) => ({ ...clone(q), id: MI.id("q"), preset: pr.id }))); });
    });
    toast(`La marque est un preset à part, « ${pr.nom} », posé partout où l'est « ${pr0 ? pr0.nom : "?"} » (valide le preset).`);
  }
  function metDansPreset(m) {
    const ed = E.edition;
    if (!ed || m._edition) return;
    modifie(() => { m._edition = ed.preset; });
    toast("La marque fait partie du preset en cours (valide le preset).");
  }
  function supprimeSel() {
    if (!E.sel.size) return;
    const ids = new Set(E.sel);
    const secs = E.mise.sections.filter((s) => ids.has(s.id));
    if (E.rave) {
      const types = new Set([...ids].map((id) => E.parId.get(id)).filter(Boolean).map((u) => u.type));
      if (types.has("section")) { toast("Cette bande est l'ambiance de la scène : elle ne se supprime pas ici. Repos et key time s'ajoutent ou s'enlèvent dans le panneau « Scène rave ».", true); return; }
      const objs = [...ids].map((id) => E.parId.get(id)).filter(Boolean);
      if (objs.some((u) => u.type === "tete" && u.obj.auto)) { toast("Le visage et les couleurs de la tête viennent de la scène : ils se règlent dans le panneau « Scène rave », à gauche.", true); return; }
      if (types.has("ecran")) { toast("Les écrans se règlent dans le panneau « Scène rave », à gauche.", true); return; }
    }
    if (secs.length && E.mise.sections.length - secs.length < 1) { toast("Il faut garder au moins une section.", true); return; }
    modifie(() => {
      E.mise.marques = E.mise.marques.filter((m) => !ids.has(m.id));
      E.mise.poses = E.mise.poses.filter((p) => !ids.has(p.id));
      E.mise.sections = E.mise.sections.filter((s) => !ids.has(s.id));
      E.mise.tete = E.mise.tete.filter((x) => !ids.has(x.id));
      E.mise.ecrans = E.mise.ecrans.filter((x) => !ids.has(x.id));
    });
    E.sel.clear(); inspecteur();
  }
  let pressePapier = null;
  function copie() {
    const ms = marquesSel(), ps = [...E.sel].map((id) => E.parId.get(id)).filter((x) => x && x.type === "pose").map((x) => x.obj);
    if (!ms.length && !ps.length) return;
    const t0 = Math.min(...ms.map((m) => m.t), ...ps.map((p) => p.t));
    const b0 = MI.versTemps(E.g, t0);
    pressePapier = { marques: ms.map((m) => ({ ...clone(m), db: MI.versTemps(E.g, m.t) - b0 })), poses: ps.map((p) => ({ ...clone(p), db: MI.versTemps(E.g, p.t) - b0 })) };
    toast(`${ms.length + ps.length} copié${ms.length + ps.length > 1 ? "s" : ""}`);
  }
  function colle(tCible) {
    if (!pressePapier) return;
    const b0 = MI.versTemps(E.g, aim(tCible)), ids = [];
    modifie(() => {
      for (const m of pressePapier.marques) { const n = { ...clone(m), id: MI.id("m"), t: Math.round(MI.versMs(E.g, b0 + m.db)) }; delete n.db; E.mise.marques.push(n); ids.push(n.id); }
      if (!E.edition) for (const p of pressePapier.poses) { const n = { ...clone(p), id: MI.id("q"), t: Math.round(MI.versMs(E.g, b0 + p.db)) }; delete n.db; E.mise.poses.push(n); ids.push(n.id); }
    });
    choisit(ids);
  }
  function duplique() {
    const ms = marquesSel(), ps = [...E.sel].map((id) => E.parId.get(id)).filter((x) => x && x.type === "pose").map((x) => x.obj);
    if (!ms.length && !ps.length) return;
    const ts = [...ms.map((m) => m.t), ...ps.map((p) => p.t)];
    const a = Math.min(...ts), b = Math.max(...ts);
    const span = Math.max(MI.versTemps(E.g, b) - MI.versTemps(E.g, a), 0) + 1 / (aimant() || 4);
    const pas = Math.max(1, Math.ceil(span));          // décale d'un nombre entier de temps
    copie();
    colle(MI.versMs(E.g, MI.versTemps(E.g, a) + pas));
  }
  function decale(pas) {
    const ms = marquesSel();
    const autres = [...E.sel].map((id) => E.parId.get(id)).filter((x) => x && x.type !== "marque").map((x) => x.obj);
    if (!ms.length && !autres.length) return;
    const div = aimant() || 4;
    modifie(() => {
      for (const o of [...ms, ...autres]) o.t = Math.max(0, Math.round(MI.versMs(E.g, MI.versTemps(E.g, o.t) + pas / div)));
    }, "decale", true);
    inspecteurLeger();
  }
  function miroirSel() {
    const ms = marquesSel();
    if (!ms.length) return;
    const ids = [];
    modifie(() => {
      for (const m of ms) {
        const so = MI.miroirMasque(m.so) & ~m.so;
        if (!so) continue;
        const n = { ...clone(m), id: MI.id("m"), so };
        E.mise.marques.push(n); ids.push(n.id);
      }
    });
    if (ids.length) choisit(ids, true); else toast("Rien à refléter (l'arche est au milieu).");
  }
  function creePresetSel() {
    if (bloqueEdition()) return;
    const ms = marquesSel();
    if (!ms.length) { toast("Choisis d'abord des marques.", true); return; }
    const nom = prompt("Nom du preset :", "preset " + (E.mise.presets.length + 1));
    if (!nom) return;
    let pose;
    modifie(() => {
      const r = MI.creePreset(E.mise, ms.map(clone), nom, E.g);
      E.mise.presets.push(r.preset);
      E.mise.poses.push(r.pose);
      const ids = new Set(ms.map((m) => m.id));
      E.mise.marques = E.mise.marques.filter((m) => !ids.has(m.id));
      pose = r.pose; E.presetChoisi = r.preset.id;
    });
    choisit([pose.id]);
    toast(`Preset « ${nom} » créé : les marques sont devenues sa première pose.`);
  }
  function posePreset(t, pid) {
    if (bloqueEdition()) return;
    pid = pid || E.presetChoisi;
    if (!pid) { toast("Choisis un preset à gauche.", true); return; }
    const q = { id: MI.id("q"), preset: pid, t: aim(t) };
    modifie(() => E.mise.poses.push(q));
    choisit([q.id]);
  }
  function detachePose(pose) {
    if (bloqueEdition()) return;
    let ids = [];
    modifie(() => {
      const ms = MI.detache(E.mise, pose, E.g);
      E.mise.marques.push(...ms); ids = ms.map((m) => m.id);
      E.mise.poses = E.mise.poses.filter((p) => p.id !== pose.id);
    });
    choisit(ids);
  }
  // modifier un preset : sa pose devient des marques ordinaires le temps de la modification, puis « Valider »
  // réécrit le preset depuis ces marques (toutes ses poses suivent)
  function ouvrePreset(pose) {
    if (E.edition) { toast("Un preset est déjà en modification : valide-le ou abandonne (bandeau en haut).", true); return; }
    const pr = E.mise.presets.find((p) => p.id === pose.preset);
    const provisoire = !E.mise.poses.includes(pose);
    let ids = [];
    modifie(() => {
      const ms = MI.detache(E.mise, pose, E.g);
      for (const m of ms) m._edition = pr.id;
      E.mise.marques.push(...ms); ids = ms.map((m) => m.id);
      E.mise.poses = E.mise.poses.filter((p) => p.id !== pose.id);
      E.edition = { preset: pr.id, pose: clone(pose), provisoire };
    });
    // cadrer : le preset occupe le milieu de la frise, avec du contexte de chaque côté ; la vue d'avant revient en fermant
    E.edition.vueAvant = { ...E.vue };
    const b = bornesEdition(), larg = W - GAUCHE;
    E.vue.mspx = Math.max(0.5, Math.min(400, (b.fin - b.debut) / (larg * 0.45)));
    E.vue.t0 = b.debut - larg * 0.25 * E.vue.mspx; E.suivre = false;
    choisit(ids); bandeau();
  }
  // depuis la carte d'un preset : sa pose la plus proche de la tête de lecture
  function modifiePreset(pid) {
    const ps = E.mise.poses.filter((q) => q.preset === pid);
    const q = ps.length ? ps.reduce((a, b) => (Math.abs(b.t - E.t) < Math.abs(a.t - E.t) ? b : a)) : { id: MI.id("q"), preset: pid, t: aim(E.t) };
    ouvrePreset(q);
  }
  // les marques du preset telles qu'elles sont sur la frise pendant sa modification (instants en temps depuis la pose)
  function marquesEdition(ed) {
    const b0 = MI.versTemps(E.g, ed.pose.t);
    return E.mise.marques.filter((m) => m._edition === ed.preset)
      .map((m) => { const o = clone(m); o.dt = +(MI.versTemps(E.g, m.t) - b0).toFixed(4); delete o.t; delete o.id; delete o._edition; return o; });
  }
  function fermePreset(valide) {
    const ed = E.edition;
    if (!ed) return;
    if (ed.vueAvant) { E.vue.t0 = ed.vueAvant.t0; E.vue.mspx = ed.vueAvant.mspx; }
    modifie(() => {
      const ms = marquesEdition(ed);
      E.mise.marques = E.mise.marques.filter((m) => m._edition !== ed.preset);
      const pr = E.mise.presets.find((p) => p.id === ed.preset);
      if (!pr) { E.edition = null; return; }            // (2026-12-20) le preset a disparu : rien à valider
      // (2026-12-19) rien de changé (aux arrondis des instants près : un temps passé en ms et revenu) : le preset
      // garde ses marques telles quelles, sinon il paraît modifié
      const pareil = (a, b) => { const x = { ...a }, y = { ...b }; const d = Math.abs((x.dt || 0) - (y.dt || 0)); delete x.dt; delete y.dt;
        const t = (o) => JSON.stringify(o, Object.keys(o).sort()); return d < 0.002 && t(x) === t(y); };
      const inchange = ms.length === pr.marques.length && ms.every((m, i) => pareil(m, pr.marques[i]));
      if (valide && (ms.length || ed.retire) && !inchange) pr.marques = ms.map((m) => { const { dt, ...r } = m; return { dt, ...r }; });
      if (!ed.provisoire) E.mise.poses.push(ed.pose);
      E.edition = null;
    });
    if (!valide) { /* les marques ont été jetées : le preset est inchangé */ }
    choisit(ed.provisoire || !E.parId.has(ed.pose.id) ? [] : [ed.pose.id]); bandeau();
  }
  // supprimer un preset et ses poses ; celui en cours de modification : la modification est d'abord abandonnée
  function supprimePreset(pid) {
    const pr = E.mise.presets.find((p) => p.id === pid);
    if (!pr || !confirm(`Supprimer « ${pr.nom} » et ses poses (${ouJoue(pid)}) ?`)) return false;
    if (E.edition && E.edition.preset === pid) fermePreset(false);
    modifie(() => retirePreset(pid));
    if (E.presetInspecte === pid) E.presetInspecte = null;
    inspecteur();
    return true;
  }
  function bandeau() {
    const b = $("bandeau");
    if (!E.edition) { b.style.display = "none"; return; }
    const pr = E.mise.presets.find((p) => p.id === E.edition.preset);
    b.innerHTML = "";
    const n = E.mise.poses.filter((q) => q.preset === E.edition.preset).length + (E.edition.provisoire ? 0 : 1);
    const ed = E.edition;
    const bo = h("input", { type: "checkbox", checked: !!ed.boucle });
    bo.onchange = () => { ed.boucle = bo.checked; if (bo.checked) { const x = bornesEdition(); if (E.t < x.debut || E.t > x.fin) placeTete(x.debut); } };
    const se = h("input", { type: "checkbox", checked: !!ed.seul });
    se.onchange = () => { ed.seul = se.checked; recompile(); };
    b.append(h("span", {}, `Modification du preset « ${pr ? pr.nom : "?"} » : ses marques sont en clair, le reste est grisé.${n > 1 ? ` Ses ${n - 1} autre${n > 2 ? "s" : ""} pose${n > 2 ? "s" : ""} sui${n > 2 ? "vent" : "t"} en direct.` : ""}`),
      h("label", { class: "coche", title: "la lecture reprend au début du preset quand elle en sort" }, bo, "boucle"),
      h("label", { class: "coche", title: "les LED de l'aperçu jouent ce preset sur le fond des sections, sans les autres marques ni poses (la frise montre toujours tout)" }, se, "LED : preset seul"),
      h("button", { class: "actif", onclick: () => fermePreset(true) }, "Valider le preset"),
      h("button", { onclick: () => fermePreset(false) }, "Abandonner"));
    b.style.display = "";
  }

  // une première mise en scène tirée de la beatmap (osu.js) : remplace sections, marques et poses ; Ctrl+Z revient
  async function propositionOsu() {
    if (!E.M.beatmap || !E.M.beatmap.objets.length) { toast("Ce morceau n'a pas de beatmap.", true); return; }
    if (!confirm("Remplacer les sections, les marques et les poses par une proposition tirée de la beatmap ?\n(Les presets restent ; Ctrl+Z pour revenir.)")) return;
    try {
      const coupe = await api("/api/proposition/" + E.nom, {});
      const p = Osu.propose(E.M.beatmap, coupe.sections, Osu.couleursDepuisChoreo(E.M.choreo), E.duree, MI.id);
      modifie(() => { E.mise.sections = p.sections; E.mise.marques = p.marques; E.mise.poses = []; });
      E.sel.clear(); inspecteur();
      toast(`Proposition : ${p.sections.length} sections, ${p.marques.length} marques. À retoucher !`);
    } catch (e) { toast("Pas de proposition : " + e.message, true); }
  }

  // ---------------------------------------------------------------- bibliothèque
  function bibliotheque() {
    const el = $("effets");
    el.innerHTML = "";
    const sel = h("div", { class: "carte" + (E.effet == null ? " choisi" : ""), title: "sélection : un clic ou un double-clic choisit une marque, rien n'est posé (Échap)" },
      h("i", { style: { background: "transparent", textAlign: "center", lineHeight: "1" } }, "↖"), h("span", { class: "n" }, "sélection"), h("span", { class: "d" }, "Échap"));
    sel.onclick = () => outil(null);
    el.append(sel);
    let genre = null;
    for (const e of [...CAT.briques].sort((a, b) => (a.genre === "modificateur") - (b.genre === "modificateur") || a.n - b.n)) {
      if (e.n !== 0 && e.genre !== genre) {
        genre = e.genre;
        el.append(h("div", { class: "famille" }, genre === "modificateur" ? "Modificateurs (transforment le dessous)" : "Sources (donnent la couleur)"));
      }
      const c = h("div", { class: "carte" + (e.n === E.effet ? " choisi" : ""), draggable: "true", title: e.texte },
        h("i", { style: { background: couleurEffet(e.n) } }), h("span", { class: "n" }, EFF[e.n].nom),
        h("span", { class: "d" }, ""));
      c.onclick = () => outil(E.effet === e.n ? null : e.n);       // recliquer l'effet choisi : retour à la sélection
      c.ondragstart = (ev) => { ev.dataTransfer.setData("text/effet", String(e.n)); };
      el.append(c);
    }
  }
  function presets() {
    const el = $("presets");
    el.innerHTML = "";
    if (!E.mise.presets.length) el.append(h("div", { class: "discret" }, "Choisis des marques puis « Créer un preset » (clic droit). Un preset posé plusieurs fois se modifie en un seul endroit : ✎ sur sa carte, ou double-clic sur une de ses poses."));
    for (const p of E.mise.presets) {
      const n = E.mise.poses.filter((q) => q.preset === p.id).length;
      const c = h("div", { class: "carte" + (E.presetChoisi === p.id ? " choisi" : ""), draggable: "true", title: "clic : choisir (P pour poser) · ✎ : modifier (toutes ses poses suivent) · double-clic : renommer · glisser sur la frise : poser" },
        h("i", { style: { background: p.couleur } }), h("span", { class: "n" }, p.nom), h("span", { class: "d" }, `${p.marques.length} m. · ${n} pose${n > 1 ? "s" : ""}`),
        E.edition && E.edition.preset === p.id
          ? h("button", { class: "actif", title: "valider la modification de ce preset", onclick: (ev) => { ev.stopPropagation(); fermePreset(true); } }, "✓")
          : h("button", { title: E.edition ? "valider le preset en cours, puis modifier celui-ci" : "modifier ce preset : ses marques s'ouvrent sur la frise, toutes ses poses suivent",
              onclick: (ev) => { ev.stopPropagation(); if (E.edition) fermePreset(true); modifiePreset(p.id); } }, "✎"),
        h("button", { title: "supprimer le preset et ses poses", class: "danger", onclick: (ev) => {
          ev.stopPropagation();
          supprimePreset(p.id);
        } }, "×"));
      c.onclick = () => { E.effetMontre = null; inspectePreset(p.id); };   // (2026-12-19) ses options dans l'inspecteur
      c.ondblclick = () => { const nom = prompt("Nouveau nom :", p.nom); if (nom) modifie(() => (p.nom = nom)); };
      c.ondragstart = (ev) => ev.dataTransfer.setData("text/preset", p.id);
      // (2026-12-19) un effet glissé depuis la liste d'un autre preset : il vient dans celui-ci
      c.ondragover = (ev) => { if (ev.dataTransfer.types.includes("text/effet")) { ev.preventDefault(); c.classList.add("cible"); } };
      c.ondragleave = () => c.classList.remove("cible");
      c.ondrop = (ev) => {
        c.classList.remove("cible");
        const x = ev.dataTransfer.getData("text/effet");
        if (!x) return;
        ev.preventDefault();
        const { pid, i } = JSON.parse(x);
        deplaceEffet(pid, i, p.id);
      };
      const ouvert = (E.presetsOuverts = E.presetsOuverts || new Set()).has(p.id);
      c.prepend(h("button", { class: "plie", title: ouvert ? "replier" : "ses effets (à glisser sur un autre preset)",
        onclick: (ev) => { ev.stopPropagation(); if (ouvert) E.presetsOuverts.delete(p.id); else E.presetsOuverts.add(p.id); presets(); } }, ouvert ? "▾" : "▸"));
      el.append(c);
      if (ouvert) {
        const l = h("div", { class: "effets" });
        if (!p.marques.length) l.append(h("div", { class: "discret" }, "aucun effet"));
        p.marques.forEach((m, i) => {
          const montre = E.effetMontre && E.effetMontre.pid === p.id && E.effetMontre.i === i;
          const r = h("div", { class: "effet" + (montre ? " montre" : ""), draggable: "true", title: "glisser sur un autre preset pour l'y déplacer" },
            /^[0-9a-f]{6}$/i.test(m.A || "") ? h("i", { style: { background: "#" + m.A } }) : h("i", { class: "role" }, m.A ? String(m.A) : ""),
            h("span", {}, decritEffet(m)));
          r.ondragstart = (ev) => { ev.stopPropagation(); ev.dataTransfer.setData("text/effet", JSON.stringify({ pid: p.id, i })); };
          l.append(r);
        });
        el.append(l);
      }
    }
  }
  // (2026-12-19) clic droit sur un preset ou un de ses effets dans la frise : le montrer dans la liste
  function montreDansArbre(pid, i) {
    choisit([]); E.presetChoisi = pid; E.presetInspecte = pid; inspecteur();
    (E.presetsOuverts = E.presetsOuverts || new Set()).add(pid);
    E.effetMontre = i === undefined ? null : { pid, i };
    presets();
    const el = $("presets").querySelector(".effet.montre") || $("presets").querySelector(".carte.choisi");
    if (el) el.scrollIntoView({ block: "center" });
  }
  function decritEffet(m) {
    const dt = +(m.dt || 0), q = { 0: "0", 0.5: "½ temps", 1: "1 temps", 2: "2 temps", 4: "1 mesure" }[dt];
    const parts = [nomZonesDe(m.so) || "aucune zone", m.ci === NIV ? "niveau" : "calque " + m.ci];
    if (m.br !== undefined) parts.push(m.br === 0 ? "vide" : (EFF[m.br] ? EFF[m.br].nom : "effet " + m.br));
    if (m.i !== undefined) parts.push("intensité " + m.i);
    if (m.du) parts.push(`en ${m.du} ms`);
    parts.push("à +" + (q || dt + " t"));
    return parts.join(" · ");
  }
  // les boucles (ou poses) où un preset joue
  function ouJoue(pid) {
    if (!E.rave) { const n = E.mise.poses.filter((q) => q.preset === pid).length; return n ? `${n} pose${n > 1 ? "s" : ""}` : "nulle part (aucune pose)"; }
    const out = [], cour = cible(E.mise);
    for (const w of ["normal", "key"]) for (const [cad, nom] of CADS) {
      const c = String(cad);
      const ici = w === cour.var && c === cour.c ? E.mise.poses.some((q) => q.preset === pid)
        : ((boucleStockee(E.mise, w, c) || {}).poses || []).some((q) => q.preset === pid);
      if (ici) out.push(nom + (w === "key" ? " (key time)" : ""));
    }
    return out.length ? out.join(", ") : "nulle part (aucune pose)";
  }
  // retirer un preset et toutes ses poses (dans une scène rave : dans toutes les boucles)
  function retirePreset(pid) {
    E.mise.presets = E.mise.presets.filter((x) => x.id !== pid);
    E.mise.poses = E.mise.poses.filter((q) => q.preset !== pid);
    if (E.rave) for (const w of ["normal", "key"]) for (const lo of Object.values(((E.mise.rave || {})[w] || {}).boucles || {}))
      if (lo.poses) { lo.poses = lo.poses.filter((q) => q.preset !== pid); if (!lo.poses.length) delete lo.poses; }
  }
  function deplaceEffet(de, i, vers) {
    if (de === vers) return;
    if (bloqueEdition()) return;
    const src = E.mise.presets.find((x) => x.id === de), dst = E.mise.presets.find((x) => x.id === vers);
    if (!src || !dst || !src.marques[i]) return;
    const vide = src.marques.length === 1;
    const supprime = vide && confirm(`« ${src.nom} » n'aura plus d'effet : le supprimer, avec ses poses ?`);
    modifie(() => {
      const [m] = src.marques.splice(i, 1);
      dst.marques.push(m);
      dst.marques.sort((a, b) => (a.dt || 0) - (b.dt || 0));
      if (supprime) retirePreset(src.id);
    });
    toast(`Effet déplacé dans « ${dst.nom} » : il joue maintenant là où ce preset est posé (${ouJoue(dst.id)}).`);
  }
  function couleurs() {
    const n = {};
    for (const m of E.sp) for (const c of [m.A, m.B]) if (c) n[c] = (n[c] || 0) + 1;
    const top = Object.entries(n).sort((a, b) => b[1] - a[1]).map((x) => x[0])
      .filter((c, i, l) => l.slice(0, i).every((d) => hexRgb(c).reduce((s, v, k) => s + Math.abs(v - hexRgb(d)[k]), 0) > 40)).slice(0, 16);
    const el = $("couleurs");
    el.innerHTML = "";
    for (const c of top) {
      const s = h("span", { style: { background: "#" + c }, title: "#" + c });
      s.onclick = (ev) => {
        const ms = marquesSel().filter((m) => m.ci !== NIV);
        const pals = [...E.sel].map((id) => E.parId.get(id)).filter((u) => u && u.type === "tete" && u.obj.p === "palette" && u.obj.v && u.obj.v !== "off").map((u) => u.obj);
        if (pals.length) {
          modifie(() => { for (const y of pals) { const l = String(y.v).split(","); l[ev.shiftKey ? 1 : 0] = c; y.v = l.join(","); } });
          return;
        }
        if (ev.shiftKey) E.derniereB = c; else E.derniereA = c;
        if (!ms.length) { toast(`Couleur ${ev.shiftKey ? "B" : "A"} des prochaines marques : #${c}`); return; }
        modifie(() => { for (const m of ms) m[ev.shiftKey ? "B" : "A"] = c; });
      };
      el.append(s);
    }
  }

  // ---------------------------------------------------------------- inspecteur
  const champ = (titre, ...contenu) => h("div", { class: "champ" }, h("label", {}, titre), h("div", { class: "ligne" }, ...contenu));
  function selecteur(options, val, onchange) {
    const s = h("select", { onchange: () => onchange(s.value) });
    for (const [v, t] of options) s.append(h("option", { value: v, selected: String(v) === String(val) }, t));
    return s;
  }
  function curseur(min, max, val, oninput, unite = "", pas = 1) {
    const v = h("span", { class: "val" }, val + unite);
    const r = h("input", { type: "range", min, max, step: pas, value: val });
    r.oninput = () => { v.textContent = r.value + unite; oninput(+r.value); };
    return [r, v];
  }
  // roles (2026-12-19) : la mise a une piste de palettes (une scène rave) : la couleur peut être un rôle (c1, c2…)
  function couleurChamp(val, onchange, roles) {
    const R = roles && E.mise.palettes && E.mise.palettes.length;
    const role = R && MI.estRole(val);
    const vue = role ? MI.couleurRole(val, MI.paletteA(E.mise.palettes, E.t)) : (val || "ffffff");
    const c = h("input", { type: "color", value: "#" + vue });
    const x = h("input", { class: "hex", value: role ? val : vue, maxlength: 6, disabled: role });
    c.oninput = () => { x.value = c.value.slice(1); x.disabled = false; onchange(x.value); };
    x.onchange = () => { if (/^[0-9a-fA-F]{6}$/.test(x.value)) { c.value = "#" + x.value; onchange(x.value.toLowerCase()); } };
    if (!R) return [c, x];
    const s = selecteur([["", "fixe"], ["c1", "c1"], ["c2", "c2"], ["c1m", "c1 60 %"], ["c2m", "c2 60 %"], ["c1s", "c1 30 %"], ["c2s", "c2 30 %"]], role ? val : "",
      (v) => onchange(v || vue));
    s.title = "une couleur fixe, ou une couleur de la palette (elle suit le mouvement des couleurs, le key time, la lumière ambiante)";
    return [s, c, x];
  }
  function puces(so, onchange) {
    const box = h("div", { class: "puces" });
    COURT_Z.forEach((n, s) => {
      box.append(h("button", { class: so & (1 << s) ? "actif" : "", onclick: () => { const v = so ^ (1 << s); if (v) onchange(v); } }, n));
    });
    box.append(h("button", { title: "toutes", onclick: () => onchange(31) }, "tout"));
    box.append(h("button", { title: "ajouter le côté symétrique", onclick: () => onchange(so | MI.miroirMasque(so)) }, "⇋"));
    return box;
  }
  const DUREES = [[0, "aucune"], [0.25, "1/4 t"], [0.5, "1/2 t"], [1, "1 temps"], [2, "2 temps"], [4, "1 mesure"], [8, "2 mesures"], [16, "4 mesures"]];
  // la transition d'une marque (ou du fondu d'une section) : durée en temps ou en ms, courbe, OKLab, perçue
  function transition(o, t, maj, cle) {
    const bl = ligne(t).bl;
    const enTemps = (o.du || 0) / bl;
    const conn = DUREES.find(([d]) => Math.abs(d - enTemps) < 0.01);
    const ms = h("input", { class: "ms", type: "number", min: 0, max: 65535, step: 10, value: o.du || 0 });
    ms.onchange = () => maj(() => (o.du = Math.max(0, Math.min(65535, +ms.value || 0))), cle + "du");
    const sel = selecteur([...DUREES, ...(conn ? [] : [["x", "libre"]])], conn ? conn[0] : "x", (v) => { if (v !== "x") maj(() => (o.du = Math.round(+v * bl)), cle + "du"); });
    const cb = o.cb || 0;
    const courbe = selecteur(CAT.courbes.map((c, i) => [i, c]), cb & 15, (v) => maj(() => (o.cb = (cb & ~15) | +v), cle + "cb"));
    const coche = (bit, txt, titre) => {
      const i = h("input", { type: "checkbox", checked: !!(cb & bit) });
      i.onchange = () => maj(() => (o.cb = i.checked ? (o.cb || 0) | bit : (o.cb || 0) & ~bit), cle + "cb");
      return h("label", { class: "coche", title: titre }, i, txt);
    };
    const apercu = h("canvas", { width: 60, height: 26, title: "la courbe" });
    const g = apercu.getContext("2d");
    g.strokeStyle = "#4fa3ff"; g.lineWidth = 2; g.beginPath();
    for (let i = 0; i <= 30; i++) { const x = i / 30, y = Z.courbe(cb & 15, x); g.lineTo(2 + x * 56, 24 - y * 22); }
    g.stroke();
    const out = [champ("durée", sel, ms, h("span", { class: "discret" }, "ms"))];
    out[0].append(h("div", { class: "note" }, o.du ? `${(o.du / bl).toFixed(2).replace(/\.?0+$/, "")} temps à ${(60000 / bl).toFixed(0)} BPM` : "changement net"));
    if (o.de !== undefined || cle !== "fondu") {
      const de = h("input", { class: "ms", type: "number", min: 0, max: 65535, step: 10, value: o.de || 0 });
      de.onchange = () => maj(() => (o.de = Math.max(0, Math.min(65535, +de.value || 0))), cle + "de");
      if (cle !== "fondu") out.unshift(champ("délai", de, h("span", { class: "discret" }, "ms avant de commencer")));
    }
    out.push(champ("courbe", courbe, apercu));
    out.push(champ("", coche(16, "OKLab", "fondu des couleurs dans un espace perceptif : pas de passage par le gris"), coche(32, "perçue", "le fondu de l'intensité suit l'œil (gamma 2,2)")));
    return out;
  }
  // le tempo à l'instant t (pour le moteur LED : durées et modulations en temps), comme l'heure envoyée par la régie
  function tempoA(t) {
    let l = E.g.lignes[0];
    for (const x of E.g.lignes) { if (x.t <= t) l = x; else break; }
    return { temps_ms: l.bl, origine_ms: l.t, par_mesure: l.mesure };
  }

  // l'effet en cours sur (zone, calque) à l'instant t, d'après les marques compilées
  function effetEnCours(s, ca, t) {
    const p = E.P[s + "," + ca];
    if (!p) return 0;
    let ef = 0;
    for (const b of p.blocs) { if (b.t <= t) ef = b.m.br; else break; }
    return ef;
  }
  // (2026-12-20) un réglage (marque sans « change d'effet ») ne fait rien sur un calque sans effet : il est montré
  // en rouge. En rave, la boucle tourne : un calque vide au début de la boucle reprend l'effet laissé à sa fin.
  function calqueVide(s, ca, t) {
    if (ca === NIV) return false;
    let ef = effetEnCours(s, ca, t);
    if (!ef && E.rave && E.mise._mesures) ef = effetEnCours(s, ca, 1000 + E.mise._mesures * 4 * ligne(1000).bl - 1);
    return !ef;
  }
  const reglageVide = (m, s) => m.ci !== NIV && m.br === undefined && !m._arret && calqueVide(s, m.ci, m.t);
  // les champs d'une marque ou d'un réglage par défaut (o), dans le conteneur el ; maj(fn, cle) applique
  function champsMarque(o, maj, avecEffetOptionnel, tRef) {
    const out = [];
    const estNiv = o.ci === NIV;
    out.push(champ("zones", puces(o.so, (v) => maj(() => (o.so = v), null))));
    out.push(champ("calque", selecteur([[0, "0 (fond)"], [1, "1"], [2, "2"], [3, "3"], [4, "4"], [5, "5"], [NIV, "niveau de la zone"]], o.ci, (v) => maj(() => {
      o.ci = +v;
      if (o.ci === NIV) {
        // le niveau garde ce qui le concerne : son oscillation (cible intensité) et son arrêt
        for (const c of ["br", "re", "A", "B", "me", "le"]) delete o[c];
        if (o.mod) { o.mod = o.mod.filter((d) => d.c === MOD_I); if (!o.mod.length) delete o.mod; }
        if (o.fin) { o.fin = o.fin.filter((c) => c === MOD_I); if (!o.fin.length) delete o.fin; }
        if (o.i === undefined && !o.mod && !o.fin) o.i = 255;
      }
    }, null))));
    if (estNiv) {
      // niveau : une valeur (case « réglé par cette marque »), qui peut osciller (∿ : stroboscope, respiration…),
      // et l'arrêt d'une oscillation posée avant
      const i = h("input", { type: "checkbox", checked: o.i !== undefined, title: "réglé par cette marque" });
      i.onchange = () => maj(() => { if (i.checked) o.i = 255; else delete o.i; }, null);
      const val = o.i !== undefined ? curseur(0, 100, Math.round(o.i / 2.55), (x) => maj(() => (o.i = Math.round(x * 2.55)), "i", true), " %")
        : [h("span", { class: "discret" }, "inchangé")];
      out.push(champ("niveau", i, ...val, boutonOnde(o, MOD_I, maj)));
      if (o.mod && o.mod.some((d) => d.c === MOD_I)) out.push(panneauOnde(o, MOD_I, null, maj));
      const arret = h("input", { type: "checkbox", checked: !!(o.fin && o.fin.includes(MOD_I)) });
      arret.onchange = () => maj(() => {
        if (arret.checked) { o.fin = [MOD_I]; if (o.mod) { o.mod = o.mod.filter((d) => d.c !== MOD_I); if (!o.mod.length) delete o.mod; } }
        else delete o.fin;
      }, null);
      out.push(champ("arrête", h("label", { class: "coche" }, arret, "l'oscillation du niveau"),
        h("span", { class: "discret" }, o.fin && o.fin.includes(MOD_I) ? "(en fondu sur la durée de la marque)" : "")));
      return out;
    }
    // effet
    if (avecEffetOptionnel) {
      const i = h("input", { type: "checkbox", checked: o.br !== undefined });
      i.onchange = () => maj(() => { if (i.checked) o.br = effetEnCours(MI.zonesDe(o.so)[0], o.ci, tRef) || 1; else { delete o.br; } }, null);
      out.push(champ("type", h("label", { class: "coche" }, i, "change d'effet"), h("span", { class: "discret" }, o.br === undefined ? "(réglage de l'effet en cours)" : "")));
    }
    const ef = o.br !== undefined ? o.br : effetEnCours(MI.zonesDe(o.so)[0], o.ci, tRef);
    if (o.br !== undefined) {
      out.push(champ("effet", selecteur(CAT.briques.map((e) => [e.n, e.n === 0 ? "aucun (vider)" : EFF[e.n].nom]), o.br, (v) => maj(() => { o.br = +v; delete o.re; }, null))));
      if (EFF[o.br]) out.push(h("div", { class: "texte" }, EFF[o.br].texte));
    }
    // paramètres de l'effet (celui de la marque, sinon celui en cours)
    const e = EFF[ef];
    if (e && e.params.length) {
      for (const p of e.params) {
        const a = o.re && o.re[p.n] !== undefined;
        const val = a ? +o.re[p.n] : p.defaut;
        const coche = h("input", { type: "checkbox", checked: a, title: o.br !== undefined ? "réglé ici (sinon : valeur par défaut)" : "change ici" });
        const ctl = controleReglage(p, val, (x) => { coche.checked = true; maj(() => { o.re = Object.assign({}, o.re || {}); o.re[p.n] = x; }, "re" + p.n, true); });
        coche.onchange = () => maj(() => { o.re = Object.assign({}, o.re || {}); if (coche.checked) o.re[p.n] = val; else delete o.re[p.n]; if (!Object.keys(o.re).length) delete o.re; }, null);
        out.push(h("div", { class: "champ", title: p.texte }, h("label", {}, p.titre), h("div", { class: "ligne" }, coche, ...ctl, boutonOnde(o, p.n, maj))));
        if (o.mod && o.mod.some((d) => d.c === p.n)) out.push(panneauOnde(o, p.n, p, maj));
      }
    }
    // couleurs, intensité, mélange : une case = « réglé par cette marque »
    const optionnel = (titre, cle, defaut, contenu) => {
      const i = h("input", { type: "checkbox", checked: o[cle] !== undefined });
      i.onchange = () => maj(() => { if (i.checked) o[cle] = defaut; else delete o[cle]; }, null);
      return champ(titre, i, ...(o[cle] !== undefined ? contenu() : [h("span", { class: "discret" }, "inchangé")]));
    };
    out.push(optionnel("couleur A", "A", E.derniereA, () => couleurChamp(o.A, (v) => { E.derniereA = v; maj(() => (o.A = v), "A", true); }, true)));
    out.push(optionnel("couleur B", "B", E.derniereB, () => couleurChamp(o.B, (v) => { E.derniereB = v; maj(() => (o.B = v), "B", true); }, true)));
    out.push(optionnel("intensité", "i", 255, () => [...curseur(0, 100, Math.round((o.i ?? 255) / 2.55), (x) => maj(() => (o.i = Math.round(x * 2.55)), "i", true), " %"), boutonOnde(o, MOD_I, maj)]));
    if (o.mod && o.mod.some((d) => d.c === MOD_I)) out.push(panneauOnde(o, MOD_I, null, maj));
    out.push(optionnel("mélange", "me", 0, () => [selecteur(CAT.melanges.map((m, i) => [i, m]), o.me, (v) => maj(() => (o.me = +v), null))]));
    out.push(optionnel("lecture", "le", 0, () => [selecteur(CAT.lectures.map((l) => [l.n, l.icone + " " + l.nom]), o.le, (v) => maj(() => (o.le = +v), null))]));
    if (o.fin && o.fin.length) out.push(champ("arrête", h("span", { class: "discret" }, "l'oscillation de : " + o.fin.map((c) => (c === MOD_I ? "intensité" : (e && e.params.find((q) => q.n === c) || {}).titre || "réglage " + c)).join(", ")),
      h("button", { onclick: () => maj(() => delete o.fin, null) }, "×")));
    return out;
  }

  // ---------------------------------------------------------------- réglages des briques et oscillations (moteur LED v2)
  const MOD_I = Z.MOD_I, DUREE_MS = Z.DUREE_MS;
  // une durée musicale (16 bits : bit haut = ms, sinon 96es de temps) <-> {ms?, v}
  const dureeLue = (code) => (code & DUREE_MS ? { ms: true, v: code & 0x7fff } : { ms: false, v: +(code / 96).toFixed(3) });
  const dureeCode = (ms, v) => (ms ? DUREE_MS | Math.max(0, Math.min(32767, Math.round(v))) : Math.max(1, Math.min(32767, Math.round(v * 96))));
  function controleDuree(code, onv) {
    const d = dureeLue(code);
    const n = h("input", { type: "number", min: 0, step: d.ms ? 10 : 0.25, value: d.v, style: "width:5.5em" });
    const u = selecteur([["t", "temps"], ["ms", "ms"]], d.ms ? "ms" : "t", (x) => {
      const ms = x === "ms", bl = ligne(E.t).bl;
      onv(dureeCode(ms, ms ? (d.ms ? d.v : d.v * bl) : (d.ms ? d.v / bl : d.v)));
    });
    n.onchange = () => onv(dureeCode(d.ms, +n.value));
    const vite = d.ms ? [] : [0.25, 0.5, 1, 2, 4].map((x) => h("button", { class: "mini", onclick: () => onv(dureeCode(false, x)) }, x === 0.25 ? "¼" : x === 0.5 ? "½" : String(x)));
    return [n, u, ...vite];
  }
  function controleReglage(p, val, onv) {
    if (p.unite === "duree") return controleDuree(val, onv);
    if (p.unite === "choix") return [selecteur(p.choix.map((c, i) => [i, c]), val, (v) => onv(+v))];
    return curseur(p.min, p.max, val, onv, p.unite && p.unite !== "/255" ? " " + p.unite : "");
  }
  // le bouton ∿ : fait osciller ce réglage (c : numéro du réglage, ou MOD_I pour l'intensité)
  function boutonOnde(o, c, maj) {
    const actif = o.mod && o.mod.some((d) => d.c === c);
    return h("button", { class: "onde" + (actif ? " actif" : ""), title: actif ? "ne plus osciller" : "faire osciller ce réglage tout seul (calé sur le tempo)",
      onclick: () => maj(() => {
        if (actif) { o.mod = o.mod.filter((d) => d.c !== c); if (!o.mod.length) delete o.mod; return; }
        const p = c === MOD_I ? null : EFF[o.br ?? 0] && EFF[o.br ?? 0].params.find((q) => q.n === c);
        const haut = c === MOD_I ? 255 : p ? (p.unite === "/255" ? 255 : p.max) : 255;
        o.mod = [...(o.mod || []), { c, f: 0, r: 128, ph: 0, pe: 192, de: c === MOD_I ? 60 : (p ? p.min : 0), a: haut }];
        if (o.fin) { o.fin = o.fin.filter((x) => x !== c); if (!o.fin.length) delete o.fin; }
      }, null) }, "∿");
  }
  function panneauOnde(o, c, p, maj) {
    const d = o.mod.find((x) => x.c === c);
    const echelle = c === MOD_I ? 2.55 : 1, mini = c === MOD_I ? 0 : p.min, maxi = c === MOD_I ? 100 : p.max;
    const suffixe = c === MOD_I ? " %" : "";
    const change = (fn, cle) => maj(() => { o.mod = o.mod.map((x) => (x.c === c ? { ...x } : x)); fn(o.mod.find((x) => x.c === c)); }, cle, true);
    const [rDe, vDe] = curseur(mini, maxi, Math.round(d.de / echelle), (x) => change((y) => (y.de = Math.round(x * echelle)), "modde" + c), suffixe);
    const [rA, vA] = curseur(mini, maxi, Math.round(d.a / echelle), (x) => change((y) => (y.a = Math.round(x * echelle)), "moda" + c), suffixe);
    const els = [
      champ("forme", selecteur(CAT.formes.map((f) => [f.n, f.nom]), d.f, (v) => change((y) => (y.f = +v), null))),
      champ("période", ...controleDuree(d.pe, (v) => change((y) => (y.pe = v), null))),
      champ("de", rDe, vDe), champ("à", rA, vA),
    ];
    if (d.f === 4) { const [r, v] = curseur(1, 100, Math.round(d.r / 2.56), (x) => change((y) => (y.r = Math.round(x * 2.56)), "modr" + c), " % allumé"); els.push(champ("rapport", r, v)); }
    const [rP, vP] = curseur(0, 100, Math.round((d.ph || 0) / 2.56), (x) => change((y) => (y.ph = Math.round(x * 2.56)), "modph" + c), " %");
    els.push(champ("décalage", rP, vP));
    // durée (2026-12-05) : l'oscillation s'arrête d'elle-même (sinon : jusqu'à une marque d'arrêt ou la section suivante)
    const aDuree = o.pendant > 0;
    const cD = h("input", { type: "checkbox", checked: aDuree, title: "s'arrête d'elle-même après cette durée" });
    cD.onchange = () => maj(() => { if (cD.checked) o.pendant = 2; else delete o.pendant; }, null);
    const nD = h("input", { type: "number", min: 0.25, step: 0.25, value: aDuree ? o.pendant : 2, style: "width:4.5em", disabled: !aDuree });
    nD.onchange = () => maj(() => (o.pendant = Math.max(0.25, +nD.value || 0.25)), null);
    const vite = [0.5, 1, 2, 4, 8].map((x) => h("button", { class: "mini", onclick: () => maj(() => (o.pendant = x), null) }, x === 0.5 ? "½" : String(x)));
    els.push(champ("durée", cD, nD, h("span", { class: "discret" }, "temps"), ...vite));
    if (!aDuree) els.push(h("div", { class: "note" }, "sans durée : jusqu'à une marque qui l'arrête, ou la section suivante"));
    return h("div", { class: "onde-panneau", title: (CAT.formes[d.f] || {}).texte || "" }, ...els);
  }

  let inspecteurLeger = () => {};
  function inspecteur() {
    const el = $("inspecteur");
    el.innerHTML = "";
    inspecteurLeger = () => {};
    const u = selUnique();
    if (E.sel.size > 1) return inspecteurMulti(el);
    if (!u && E.edition) return el.append(h("h2", {}, "Modification du preset"), h("div", { class: "sous" }, "Choisis une de ses marques (en clair sur la frise), ou pose un effet : il s'ajoute au preset."));
    if (!u && E.presetInspecte && E.mise.presets.some((p) => p.id === E.presetInspecte)) return inspecteurPreset(el, E.mise.presets.find((p) => p.id === E.presetInspecte));
    if (!u) return inspecteurVide(el);
    inspecteurDe(el, u);
    const pb = boitesProblemes(u.obj.id);
    if (pb.length) el.firstChild && el.firstChild.nextSibling ? el.insertBefore(h("div", {}, ...pb), el.firstChild.nextSibling.nextSibling) : el.append(...pb);
    superposees(el, u);
  }
  function inspecteurDe(el, u) {
    if (u.type === "marque") return inspecteurMarque(el, u.obj);
    if (u.type === "section") return inspecteurSection(el, u.obj);
    if (u.type === "pose") return inspecteurPose(el, u.obj);
    if (u.type === "tete") return inspecteurTete(el, u.obj);
    if (u.type === "ecran") return inspecteurEcran(el, u.obj);
  }
  // les marques superposées à celle choisie (même ligne, à moins de 8 px à ce zoom) : chacune dans un volet
  // repliable sous l'inspecteur, modifiable sur place (2026-12-05)
  const ouverts = new Set();
  function voisines(u) {
    const tol = Math.max(1, 8 * E.vue.mspx), t = u.obj.t;
    const proche = (x) => x !== u.obj && Math.abs(x.t - t) <= tol;
    if (u.type === "tete") return E.mise.tete.filter(proche).map((obj) => ({ type: "tete", obj }));
    if (u.type === "ecran") return E.mise.ecrans.filter(proche).map((obj) => ({ type: "ecran", obj }));
    if (u.type === "marque") return E.mise.marques.filter((m) => proche(m) && (m.so & u.obj.so) && m.ci === u.obj.ci).map((obj) => ({ type: "marque", obj }));
    return [];
  }
  function libelle(u) {
    const x = u.obj;
    if (u.type === "tete") {
      const v = x.p === "face" ? (x.v == null ? "celle de l'utilisateur" : FACES[x.v] || x.v) : x.p === "effect" ? EFFETS_TETE[x.v] || x.v : x.v;
      return ({ face: "expression", effect: "effet du visage", bright: "luminosité", palette: "couleurs" }[x.p] || x.p) + " : " + v;
    }
    if (u.type === "ecran") return texteEcran(x);
    if (x.ci === NIV) return "niveau de zone";
    return x.br !== undefined ? (x.br === 0 ? "vider le calque" : "effet : " + (EFF[x.br] ? EFF[x.br].nom : "#" + x.br)) : "réglage";
  }
  function superposees(el, u) {
    const vs = voisines(u);
    if (!vs.length) return;
    const leger = inspecteurLeger;
    el.append(h("hr"), h("div", { class: "sous" }, `${vs.length} autre${vs.length > 1 ? "s" : ""} marque${vs.length > 1 ? "s" : ""} au même endroit (superposée${vs.length > 1 ? "s" : ""}) :`));
    for (const v of [...vs].sort((a, b) => a.obj.t - b.obj.t)) {
      const corps = h("div", { class: "corps" });
      const d = h("details", { class: "superposee", open: ouverts.has(v.obj.id) },
        h("summary", {}, h("span", {}, `${fmt(v.obj.t)} · ${libelle(v)}`),
          h("button", { class: "mini", title: "choisir celle-ci seule", onclick: (ev) => { ev.preventDefault(); choisit([v.obj.id]); } }, "choisir"),
          h("button", { class: "mini danger", title: "supprimer celle-ci", onclick: (ev) => { ev.preventDefault(); const id = v.obj.id; modifie(() => {
            for (const k of ["marques", "tete", "ecrans"]) E.mise[k] = E.mise[k].filter((x) => x.id !== id);
          }); } }, "×")),
        corps);
      const rend = () => { if (!corps.childNodes.length) { inspecteurDe(corps, v); corps.querySelectorAll(".boutons").forEach((b) => b.remove()); inspecteurLeger = leger; } };
      if (d.open) rend();
      d.ontoggle = () => { if (d.open) { ouverts.add(v.obj.id); rend(); } else ouverts.delete(v.obj.id); };
      el.append(d);
    }
  }
  function inspecteurTete(el, x) {
    const maj = (fn, cle, sans) => modifie(fn, cle ? x.id + cle : null, sans);
    el.append(h("h2", {}, "Tête"), h("div", { class: "sous" }, "joué par la régie du Pi en même temps que les bandes"));
    if (E.rave && x.auto) { el.append(h("div", { class: "texte" }, "Vient de la scène (visage, couleurs de la tête) : se règle dans le panneau « Scène rave », à gauche. Un effet de tête se pose sur la frise : clic droit sur la piste Tête.")); return; }
    el.append(instantChamp(x, maj));
    el.append(champ("change", selecteur([["face", "l'expression"], ["effect", "l'effet du visage"], ["bright", "la luminosité"], ["palette", "les couleurs"]], x.p, (v) => maj(() => {
      x.p = v; x.v = v === "face" ? 0 : v === "effect" ? 0 : v === "bright" ? 1 : paletteAvant(x.t, x);
    }))));
    if (x.p === "face") el.append(champ("expression", selecteur([["", "celle de l'utilisateur"], ...FACES.map((f, i) => [i, f])], x.v == null ? "" : x.v, (v) => maj(() => (x.v = v === "" ? null : +v)))));
    else if (x.p === "effect") el.append(champ("effet", selecteur(EFFETS_TETE.map((f, i) => [i, f]), x.v, (v) => maj(() => (x.v = +v)))));
    else if (x.p === "bright") el.append(champ("luminosité", ...curseur(0, 100, Math.round((x.v ?? 1) * 100), (v) => maj(() => (x.v = v / 100), "v", true), " %")));
    else {
      // la palette de la tête : "devant,derrière,milieu" (le firmware fait le tour du cercle des teintes entre
      // elles) ; "off" : RGB OFF, la tête reprend sa propre palette jusqu'à la fin du spectacle
      const off = x.v === "off" || !x.v;
      const i = h("input", { type: "checkbox", checked: off });
      i.onchange = () => maj(() => (x.v = i.checked ? "off" : paletteAvant(x.t, x)));
      el.append(champ("couleurs", h("label", { class: "coche" }, i, "aucune : la palette propre de la tête")));
      if (!off) {
        const cs = String(x.v).split(",");
        ["devant", "derrière", "milieu"].forEach((nom, k) => el.append(champ(nom, ...couleurChamp(cs[k] || "ffffff", (v) => maj(() => {
          const l = String(x.v).split(","); while (l.length < 3) l.push("ffffff"); l[k] = v; x.v = l.join(",");
        }, "pal" + k, true)))));
        // les palettes déjà utilisées dans le morceau (ordre d'apparition) : un clic la reprend
        const vues = [];
        for (const y of E.mise.tete) if (y.p === "palette" && y.v && y.v !== "off" && !vues.includes(y.v)) vues.push(y.v);
        if (vues.length) {
          const liste = h("div", { class: "palettes" });
          for (const v of vues) {
            const b = h("button", { class: "palette" + (v === x.v ? " actif" : ""), title: v.split(",").map((c) => "#" + c).join("  ") },
              ...v.split(",").map((c) => h("i", { style: { background: "#" + c } })));
            b.onclick = () => maj(() => (x.v = v));
            liste.append(b);
          }
          el.append(h("div", { class: "champ" }, h("label", {}, "déjà utilisées"), liste));
        }
        el.append(h("div", { class: "note", style: { gridColumn: "auto", marginTop: "2px" } }, "Les couleurs du morceau, à gauche : un clic met « devant », Maj+clic « derrière »."));
        el.append(h("div", { class: "boutons" },
          h("button", { title: "devant = A, derrière = B des bandes à cet instant", onclick: () => maj(() => {
            const [a, b] = couleursBandes(x.t); const l = String(x.v).split(","); x.v = [a, b, l[2] || a].join(",");
          }) }, "Prendre A / B des bandes")));
      }
    }
    el.append(h("div", { class: "texte" }, "L'aperçu du visage est recalculé par le vrai firmware de la tête une seconde après un changement (quelques secondes)."));
    el.append(h("div", { class: "boutons" }, h("button", { class: "danger", onclick: supprimeSel }, "Supprimer")));
  }
  // la dernière palette de la tête avant t (sinon les couleurs des bandes)
  function paletteAvant(t, sauf) {
    const p = [...E.mise.tete].filter((h) => h.p === "palette" && h !== sauf && h.t <= t && h.v && h.v !== "off").pop();
    if (p) return p.v;
    const [a, b] = couleursBandes(t); return [a, b, a].join(",");
  }
  // A et B du calque 0 de l'arche à l'instant t, d'après le spectacle compilé
  function couleursBandes(t) {
    let A = E.derniereA || "ffffff", B = E.derniereB || "000000";
    for (const m of E.sp) { if (m.t > t) break; if (m.so & 1 && m.ci === 0) { if (m.A) A = m.A; if (m.B) B = m.B; } }
    return [A, B];
  }
  function instantChamp(o, maj) {
    const x = h("input", { class: "ms", type: "number", min: 0, step: 1, value: Math.round(o.t) });
    x.onchange = () => maj(() => (o.t = Math.max(0, +x.value || 0)), null);
    const pos = mesureA(o.t);
    inspecteurLeger = () => { x.value = Math.round(o.t); };
    const c = champ("instant", x, h("span", { class: "discret" }, "ms"),
      h("button", { title: "aligner sur l'aimant", onclick: () => maj(() => (o.t = aim(o.t)), null) }, "⌖ aimant"));
    c.append(h("div", { class: "note" }, `${fmtCourt(o.t)} · mesure.temps ${pos}`));
    return c;
  }
  function inspecteurMarque(el, m) {
    const maj = (fn, cle, sans) => modifie(fn, cle ? m.id + cle : null, sans);
    const titre = m.ci === NIV ? "Niveau de zone" : m.br !== undefined ? (m.br === 0 ? "Vider le calque" : "Effet : " + (EFF[m.br] ? EFF[m.br].nom : "#" + m.br)) : "Réglage";
    el.append(h("h2", {}, titre),
      h("div", { class: "sous" }, m.br !== undefined ? "tient jusqu'à la marque d'effet suivante de la zone" : m.ci === NIV ? "la luminosité de toute la zone" : "change l'effet en cours sans le remplacer"));
    if (m._edition) el.append(h("div", { class: "texte" }, "Fait partie du preset en cours de modification."));
    el.append(instantChamp(m, maj));
    el.append(...champsMarque(m, maj, true, m.t));
    el.append(h("hr"), h("div", { class: "sous" }, "Transition"));
    el.append(...transition(m, m.t, maj, "tr"));
    el.append(h("div", { class: "boutons" },
      h("button", { onclick: duplique, title: "Ctrl+D" }, "Dupliquer"),
      h("button", { onclick: miroirSel, title: "une copie sur le côté symétrique" }, "Copie miroir"),
      zonesDe(m.so).length > 1 ? h("button", { title: "une marque par zone (" + nomZonesDe(m.so) + ")", onclick: () => separeMarque(m) }, "Séparer par zone") : "",
      m._edition ? "" : h("button", { onclick: creePresetSel }, "Créer un preset"),
      E.edition && !m._edition ? h("button", { title: "l'ajouter au preset en cours de modification", onclick: () => metDansPreset(m) }, "Mettre dans le preset") : "",
      m._edition ? h("button", { title: E.rave ? "en faire un preset à part, joué aux mêmes points" : "la garder ici seulement, hors du preset", onclick: () => sortDuPreset(m) }, "Sortir du preset") : "",
      m.ci === NIV ? "" : h("button", { title: "en faire un réglage de la section : il vaut pour toute la section", onclick: () => attacheSection(m) }, "Attacher à la section"),
      h("button", { class: "danger", onclick: supprimeSel, title: "Suppr" }, "Supprimer")));
  }
  function inspecteurMulti(el) {
    const ms = marquesSel();
    const n = E.sel.size;
    el.append(h("h2", {}, `${n} éléments choisis`), h("div", { class: "sous" }, `${ms.length} marque(s) : les réglages ci-dessous s'appliquent à toutes`));
    if (ms.length) {
      const coul = ms.filter((m) => m.ci !== NIV);
      const tous = (fn, cle) => modifie(() => ms.forEach(fn), "multi" + cle, true);
      el.append(champ("couleur A", ...couleurChamp(coul[0] && coul[0].A, (v) => modifie(() => coul.forEach((m) => (m.A = v)), "multiA", true), true)));
      el.append(champ("couleur B", ...couleurChamp(coul[0] && coul[0].B, (v) => modifie(() => coul.forEach((m) => (m.B = v)), "multiB", true), true)));
      const ref = { du: ms[0].du, cb: ms[0].cb, de: ms[0].de };
      el.append(...transition(ref, ms[0].t, (fn) => { fn(); tous((m) => { if (ref.du !== undefined) m.du = ref.du; if (ref.cb !== undefined) m.cb = ref.cb; if (ref.de !== undefined) m.de = ref.de; }, "tr"); }, "multi"));
      el.append(champ("zones", puces(ms.reduce((a, m) => a | m.so, 0), (v) => modifie(() => ms.forEach((m) => (m.so = v))))));
    }
    el.append(h("div", { class: "boutons" },
      h("button", { onclick: () => modifie(() => ms.forEach((m) => (m.t = aim(m.t)))) }, "Aligner sur l'aimant"),
      h("button", { onclick: duplique }, "Dupliquer"),
      h("button", { onclick: miroirSel }, "Copie miroir"),
      h("button", { onclick: creePresetSel }, "Créer un preset"),
      h("button", { class: "danger", onclick: supprimeSel }, "Supprimer")));
  }
  function sectionA(t) { let s = E.mise.sections[0]; for (const x of E.mise.sections) { if (x.t <= t) s = x; else break; } return s; }
  // (2026-12-19) un réglage de section : le dupliquer, ou en faire un par zone (pour en détacher une partie ensuite)
  const zonesDe = (so) => [0, 1, 2, 3, 4].filter((z) => so & (1 << z));
  function boutonsDefaut(s, d) {
    const zs = zonesDe(d.so);
    return [
      h("button", { title: "une copie dans la section, à régler ou détacher à part", onclick: () => modifie(() => s.defauts.splice(s.defauts.indexOf(d) + 1, 0, clone(d))) }, "Dupliquer"),
      zs.length > 1 ? h("button", { title: "un réglage par zone (" + nomZonesDe(d.so) + ")", onclick: () => modifie(() => s.defauts.splice(s.defauts.indexOf(d), 1, ...zs.map((z) => ({ ...clone(d), so: 1 << z })))) }, "Séparer par zone") : ""];
  }
  function separeMarque(m) {
    const zs = zonesDe(m.so);
    if (zs.length < 2) return;
    let ids = [];
    modifie(() => {
      const copies = zs.slice(1).map((z) => ({ ...clone(m), id: MI.id("m"), so: 1 << z }));
      m.so = 1 << zs[0];
      E.mise.marques.push(...copies); ids = [m.id, ...copies.map((c) => c.id)];
    });
    choisit(ids);
  }
  const boutonDetache = (s, d) => d.ci === NIV ? "" : h("button", {
    title: E.rave ? "en faire un preset joué à chaque mesure, à toutes les cadences : il s'édite à part" : "en faire une marque au début de la section : elle s'édite à part",
    onclick: () => detacheDefaut(s, d) }, "Détacher de la section");
  function inspecteurSection(el, s) {
    const maj = (fn, cle, sans) => modifie(fn, cle ? s.id + cle : null, sans);
    // un bloc pâle choisi : d'abord son réglage seul ; la section entière est repliée en dessous
    const fb = E.focusDefaut && E.focusDefaut.sec === s.id ? E.focusDefaut : null;
    if (fb) {
      const vises = s.defauts.filter((d) => d.ci === fb.ca && (d.so & (1 << fb.s)));
      el.append(h("h2", {}, `${NOMS_Z[fb.s]}, calque ${fb.ca}`),
        h("div", { class: "sous" }, `réglage par défaut de la section « ${s.nom || ""} » : il vaut pour toute la section`));
      for (const d of vises) {
        const i = s.defauts.indexOf(d);
        const box = h("div", { class: "reglage focus" });
        box.append(...champsMarque(d, maj, false, s.t),
          h("div", { class: "boutons" }, ...boutonsDefaut(s, d), boutonDetache(s, d), h("button", { class: "danger", onclick: () => maj(() => s.defauts.splice(i, 1)) }, "Retirer")));
        el.append(box);
      }
      if (!vises.length) el.append(h("div", { class: "texte" }, "Ce bloc vient d'une section d'avant (mode « hérite »)."));
      el.append(h("div", { class: "texte" }, "Pour ne changer qu'un moment : pose une marque par-dessus (un effet, ou un réglage sans « change d'effet »)."));
      const det = h("details", {}, h("summary", {}, `Toute la section « ${s.nom || ""} »`));
      el.append(det);
      el = det;
    }
    const nom = h("input", { value: s.nom || "", style: { width: "100%" } });
    nom.onchange = () => maj(() => (s.nom = nom.value));
    if (E.rave) {                    // (2026-12-19) une ambiance de scène rave : son instant et son départ sont fixés
      el.append(h("h2", {}, NOM_AMB[s.id] || "Ambiance"), h("div", { class: "sous" }, s.id === "normal"
        ? "les réglages de la scène : chaque calque repart d'ici (ce qui n'est pas réglé s'éteint)"
        : "par-dessus l'ambiance de la scène : les calques nommés ici repartent de ces réglages, les autres continuent"));
      if (s.id === "normal") { s.fondu = s.fondu || {}; el.append(h("div", { class: "sous" }, "Fondu à l'entrée de la scène"), ...transition(s.fondu, s.t, maj, "fondu")); }
    } else {
    el.append(h("h2", {}, "Section"), h("div", { class: "sous" }, "les réglages par défaut des zones, à partir d'ici"));
    el.append(champ("nom", nom), instantChamp(s, maj));
    const mode = (v, t, d) => h("button", { class: s.mode === v ? "actif" : "", onclick: () => maj(() => (s.mode = v)) }, t, h("small", {}, d));
    el.append(champ("départ", h("div", { class: "choix2" },
      mode("bloc", "Bloc", "repart de zéro : ce qui n'est pas réglé ici s'éteint"),
      mode("herite", "Hérite", "continue la section d'avant ; seuls les réglages ici changent"))));
    s.fondu = s.fondu || {};
    el.append(h("div", { class: "sous" }, "Fondu d'entrée"), ...transition(s.fondu, s.t, maj, "fondu"));
    }
    el.append(h("hr"), h("div", { class: "sous" }, `Réglages par défaut (${s.defauts.length})`));
    const f = E.focusDefaut && E.focusDefaut.sec === s.id ? E.focusDefaut : null;
    let premier = null;
    // Maj + clic sur des réglages : les choisir ensemble (pour les détacher en un seul preset)
    const sd = E.selDefauts && E.selDefauts.sec === s.id ? E.selDefauts.idx : new Set();
    if (sd.size > 1) el.append(h("div", { class: "boutons" }, h("button", { class: "actif", title: "un seul preset pour ces réglages",
      onclick: () => detacheDefauts(s, s.defauts.filter((_, k) => sd.has(k))) }, `Détacher les ${sd.size} réglages choisis (un preset)`),
      h("button", { onclick: () => { E.selDefauts = null; inspecteur(); } }, "aucun")));
    s.defauts.forEach((d, i) => {
      const vise = f && d.ci === f.ca && (d.so & (1 << f.s));
      const box = h("div", { class: "reglage" + (vise ? " focus" : "") + (sd.has(i) ? " multi" : ""), title: "Maj + clic : choisir plusieurs réglages" });
      box.addEventListener("click", (ev) => {
        if (!ev.shiftKey || /^(INPUT|SELECT|BUTTON|TEXTAREA|OPTION)$/.test(ev.target.tagName)) return;
        ev.preventDefault();
        if (!E.selDefauts || E.selDefauts.sec !== s.id) E.selDefauts = { sec: s.id, idx: new Set() };
        if (E.selDefauts.idx.has(i)) E.selDefauts.idx.delete(i); else E.selDefauts.idx.add(i);
        inspecteur();
      });
      if (vise && !premier) premier = box;
      box.append(...champsMarque(d, maj, false, s.t),
        h("div", { class: "boutons" }, ...boutonsDefaut(s, d), boutonDetache(s, d), h("button", { class: "danger", onclick: () => maj(() => s.defauts.splice(i, 1)) }, "Retirer")));
      el.append(box);
    });
    if (premier && !fb) requestAnimationFrame(() => premier.scrollIntoView({ block: "nearest" }));
    el.append(h("div", { class: "boutons" },
      h("button", { onclick: () => maj(() => s.defauts.push({ so: 31, ci: 0, br: E.effet || 1, A: E.derniereA, B: E.derniereB })) }, "+ Réglage"),
      h("button", { class: "danger", onclick: supprimeSel, disabled: E.mise.sections.length < 2 }, "Supprimer la section")));
  }
  function inspecteurPose(el, q) {
    const pr = E.mise.presets.find((p) => p.id === q.preset);
    const maj = (fn) => modifie(fn);
    el.append(h("h2", {}, "Preset : " + (pr ? pr.nom : "?")), h("div", { class: "sous" }, "pose liée : modifier le preset modifie toutes ses poses"));
    if (pr) {                            // (2026-12-19) le renommer ici aussi (le double-clic sur sa carte ne se devine pas)
      const nom = h("input", { value: pr.nom, style: { width: "100%" } });
      nom.onchange = () => { const v = nom.value.trim(); if (v) modifie(() => (pr.nom = v)); else nom.value = pr.nom; };
      el.append(champ("nom", nom));
    }
    el.append(instantChamp(q, maj));
    const mi = h("input", { type: "checkbox", checked: !!q.miroir });
    mi.onchange = () => maj(() => (q.miroir = mi.checked));
    el.append(champ("miroir", h("label", { class: "coche" }, mi, "gauche ⇋ droite pour cette pose")));
    if (pr) {
      const c = h("input", { type: "color", value: pr.couleur });
      c.oninput = () => modifie(() => (pr.couleur = c.value), pr.id + "c", true);
      el.append(champ("couleur", c));
      el.append(h("div", { class: "texte" }, `${pr.marques.length} marque(s), ${E.mise.poses.filter((x) => x.preset === pr.id).length} pose(s).`));
    }
    el.append(h("div", { class: "boutons" },
      h("button", { onclick: () => ouvrePreset(q), disabled: !!E.edition }, "Modifier le preset"),
      h("button", { onclick: () => detachePose(q), title: "ses marques deviennent indépendantes du preset" }, "Détacher"),
      h("button", { onclick: duplique }, "Dupliquer"),
      h("button", { class: "danger", onclick: supprimeSel }, "Supprimer la pose")));
  }
  // (2026-12-19) un preset choisi dans la liste : ses options, sans passer par une de ses poses
  function inspectePreset(pid) { choisit([]); E.presetChoisi = pid; E.presetInspecte = pid; presets(); inspecteur(); }
  function inspecteurPreset(el, pr) {
    el.append(h("h2", {}, "Preset : " + pr.nom), h("div", { class: "sous" }, "le modifier modifie toutes ses poses"));
    const nom = h("input", { value: pr.nom, style: { width: "100%" } });
    nom.onchange = () => { const v = nom.value.trim(); if (v) modifie(() => (pr.nom = v)); else nom.value = pr.nom; };
    el.append(champ("nom", nom));
    const c = h("input", { type: "color", value: pr.couleur });
    c.oninput = () => modifie(() => (pr.couleur = c.value), pr.id + "c", true);
    el.append(champ("couleur", c));
    el.append(h("div", { class: "texte" }, `${pr.marques.length} effet(s) · joue : ${ouJoue(pr.id)}`));
    el.append(h("div", { class: "boutons" },
      h("button", { onclick: () => { if (E.edition) fermePreset(true); modifiePreset(pr.id); }, title: "ses marques s'ouvrent sur la frise" }, "Modifier le preset"),
      h("button", { onclick: () => posePreset(E.t, pr.id), title: "le poser à la tête de lecture (P)" }, "Poser ici"),
      h("button", { title: "un nouveau preset avec les mêmes effets, posé nulle part", onclick: () => {
        const n = { ...clone(pr), id: MI.id("p"), nom: pr.nom + " (copie)", couleur: couleurAuHasard() };
        modifie(() => E.mise.presets.splice(E.mise.presets.indexOf(pr) + 1, 0, n));
        inspectePreset(n.id);
      } }, "Dupliquer le preset"),
      h("button", { class: "danger", onclick: () => supprimePreset(pr.id) }, "Supprimer le preset")));
  }
  function inspecteurVide(el) {
    const s = sectionA(E.t);
    el.append(h("h2", {}, E.M ? `${E.M.morceau.titre}` : ""), h("div", { class: "sous" }, E.M ? E.M.morceau.artiste : ""));
    el.append(h("div", { class: "texte" }, `${E.mise.sections.length} section(s), ${E.mise.marques.length} marque(s), ${E.mise.presets.length} preset(s), ${E.mise.poses.length} pose(s) → ${E.sp.length} marques au proto.`));
    if (s) el.append(h("div", { class: "reglage" }, h("b", {}, s.nom), h("div", { class: "discret" }, `${s.mode === "bloc" ? "bloc" : "hérite"} · ${s.defauts.length} réglage(s) par défaut`),
      h("div", { class: "boutons" }, h("button", { onclick: () => choisit([s.id]) }, "Voir la section"), E.rave ? "" : h("button", { onclick: () => nouvelleSection(E.t) }, "Nouvelle section ici (S)"))));
    if (!E.rave) el.append(h("div", { class: "boutons" }, h("button", { onclick: propositionOsu, title: "sections coupées sur la structure de la beatmap (kiai, pauses, marque-pages), battement sur les fins, claps et whistles sur les oreilles, sliders tenus par l'arche, spinners en montée, finish en climax" }, "Proposition depuis la beatmap osu!")));
    el.append(h("hr"), h("div", { class: "sous" }, "Lire la frise"), legende());
    el.append(h("div", { class: "texte" },
      "Double-clic sur une piste : poser l'effet choisi à gauche. Glisser un effet ou un preset sur la frise. ",
      "Clic sur une marque : la régler ici. Molette : la tête de lecture ; Ctrl+molette : zoom. « ? » : tous les gestes."));
  }

  // ce que montrent les pistes : une marque est un instant ; une marque d'effet tient jusqu'à la suivante (le bloc)
  function legende() {
    const ex = (dessin, txt) => {
      const cv = h("canvas", { width: 64, height: 18, style: { width: "64px", height: "18px", flex: "none" } });
      const c = cv.getContext("2d"); c.fillStyle = "#121219"; c.fillRect(0, 0, 64, 18); dessin(c);
      return h("div", { class: "ligne", style: { margin: "4px 0" } }, cv, h("span", { class: "texte", style: { margin: 0 } }, txt));
    };
    return h("div", {},
      ex((c) => { c.globalAlpha = 0.32; c.fillStyle = "#c050ff"; c.fillRect(8, 1, 56, 16); c.globalAlpha = 1; c.fillRect(8, 1, 2, 16); c.fillStyle = "#ffc140"; c.fillRect(8, 1, 14, 4); },
        "Marque d'effet : son début (le trait plein) pose l'effet, le bloc montre qu'il tient jusqu'à la marque d'effet suivante. Le petit carré : sa couleur A."),
      ex((c) => { c.globalAlpha = 0.18; c.fillStyle = "#c050ff"; c.fillRect(0, 1, 64, 16); c.globalAlpha = 1; },
        "Bloc pâle : l'effet vient de la section (ses réglages par défaut). Cliquer dedans ouvre la section, sur ce réglage (encadré) : le changer le change pour toute la section ; pour ne changer qu'un moment, pose une marque par-dessus."),
      ex((c) => { for (const [x, col] of [[12, "#ff30c8"], [26, "#ffa9e8"], [40, "#ff6ad8"]]) { c.fillStyle = col; c.fillRect(x, 5, 2, 9); } c.fillStyle = "#ffffff40"; c.fillRect(40, 15, 16, 2); },
        "Marque de réglage : un trait (de sa couleur A). Elle change la couleur, la force… de l'effet en cours sans le remplacer ; le trait gris en dessous : son fondu."),
      ex((c) => { c.fillStyle = "#3a6a9a66"; c.beginPath(); c.moveTo(0, 17); c.lineTo(0, 12); c.lineTo(20, 12); c.lineTo(22, 3); c.lineTo(40, 12); c.lineTo(64, 12); c.lineTo(64, 17); c.fill(); },
        "Piste niveau : la luminosité de toute la zone ; chaque marche est une marque de niveau."),
      ex((c) => { c.fillStyle = "hsl(200 40% 24%)"; c.fillRect(0, 1, 30, 16); c.fillStyle = "hsl(140 40% 24%)"; c.fillRect(31, 1, 33, 16);
        const g = c.createLinearGradient(31, 0, 50, 0); g.addColorStop(0, "#ffffffc0"); g.addColorStop(1, "#ffffff30"); c.fillStyle = g; c.fillRect(31, 2, 19, 14);
        c.strokeStyle = "#fff"; c.strokeRect(31.5, 2.5, 18, 13); },
        "Piste Écrans : un bloc par animation, il commence à sa marque. La bande claire au début d'un bloc est la transition qui y entre (depuis le bloc d'avant), sur sa durée ; bord jaune : transition imposée, bord blanc : choisie par le graphe du proto ; un trait blanc épais : coupe nette. Les petits traits jaunes : les réglages (couleurs, vitesse…)."),
      h("div", { class: "texte" }, "Survoler un trait ou un début de bloc dit ce que c'est ; cliquer dessus le règle ici."));
  }


  // ---------------------------------------------------------------- problèmes (2026-12-20) : onglet et pastilles
  // Ceux du serveur (les règles d'un morceau : moteur/verifie_mise.py ; d'une scène rave : rave_compile, toutes ses
  // boucles) et les calques vides de la vue, calculés ici. Chacun désigne ses objets (cibles) : une pastille sur
  // chacun (rouge : erreur, ça ne marchera pas ; jaune : avertissement, une règle de style), l'inspecteur de l'objet
  // dit lesquels, l'onglet « Problèmes » (sous l'inspecteur) les liste et un clic y mène, même dans une autre boucle.
  E.probServeur = []; E.problemes = []; E.probPar = new Map(); E.probBoucles = new Map();
  const NIV_ORDRE = { erreur: 2, avertissement: 1 };
  const boucleVue = () => { const x = cible(E.mise); return { var: x.var, cad: x.c }; };
  const memeBoucle = (cb, v) => cb.var === v.var && String(cb.cad) === String(v.cad);
  // une cible -> l'objet de la vue {id, t}, ou null (une autre boucle, toute une boucle ou toute la scène)
  function objetDe(cb) {
    if (cb.id && E.parId.has(cb.id)) return { id: cb.id, t: E.parId.get(cb.id).obj.t };
    if (!E.rave || cb.b === undefined || !memeBoucle(cb, boucleVue())) return null;
    const ici = (t) => Math.abs(versB(E.mise, t) - cb.b) < 0.01;
    const o = cb.type === "pose" ? E.mise.poses.find((q) => q.preset === cb.preset && ici(q.t))
      : cb.type === "marque" ? E.mise.marques.find((m) => !m._edition && ici(m.t))
      : cb.type === "tete" ? E.mise.tete.find((x) => !x.auto && x.p === "effect" && ici(x.t)) : null;
    return o ? { id: o.id, t: o.t } : null;
  }
  function problemesLocaux() {
    const par = new Map();
    for (const m of E.sp) {
      const o = m._src && m._src.obj;
      if (!o || !o.id || m._src.type === "palette") continue;
      for (const z of MI.zonesDe(m.so)) if (reglageVide(m, z)) {
        if (!par.has(o.id)) par.set(o.id, { type: m._src.type, id: o.id, t: o.t, det: new Set() });
        par.get(o.id).det.add(`${nomZonesDe(1 << z)} · calque ${m.ci}`);
      }
    }
    if (!par.size) return [];
    return [{ niv: "erreur", regle: "calque_vide", texte: "Calque vide : ces réglages n'allument rien, aucun effet n'est posé sur leur calque à cet instant. Pose un effet (une couleur…) sur ce calque, ou mets le réglage sur un calque qui en porte un.",
      cibles: [...par.values()].map((x) => ({ type: x.type, id: x.id, t: x.t, detail: [...x.det].join(", ") })) }];
  }
  let sigProblemes = "";
  function majProblemes() {
    let srv = E.probServeur || [];
    const v = E.rave ? boucleVue() : null;
    // la boucle affichée : ses calques vides, l'éditeur les calcule lui-même (au plus juste, dans le temps)
    if (v) srv = srv.filter((p) => !(p.regle === "calque_vide" && p.cibles.length && memeBoucle(p.cibles[0], v)));
    E.problemes = [...problemesLocaux(), ...srv].sort((a, b) => NIV_ORDRE[b.niv] - NIV_ORDRE[a.niv]);
    E.probPar = new Map(); E.probBoucles = new Map();
    const pire = (k, niv) => { const n = E.probBoucles.get(k); if (!n || NIV_ORDRE[niv] > NIV_ORDRE[n]) E.probBoucles.set(k, niv); };
    for (const p of E.problemes) for (const cb of p.cibles) {
      const o = objetDe(cb);
      if (o) { if (!E.probPar.has(o.id)) E.probPar.set(o.id, []); E.probPar.get(o.id).push({ p, cb }); }
      if (v) pire(cb.var ? (cb.cad !== undefined ? cb.var + "|" + cb.cad : "scene|" + cb.var) : v.var + "|" + v.cad, p.niv);
    }
    panneauProblemes();
  }
  // un morceau : ses règles, au serveur, un peu après le dernier changement
  let verifK = 0, verifN = 0;
  function planifieVerif() {
    if (E.rave || !E.nom) return;
    clearTimeout(verifK);
    verifK = setTimeout(async () => {
      const n = ++verifN, nom = E.nom;
      try {
        const r = await api("/api/v2/verifie/" + encodeURIComponent(nom), { mise: E.mise });
        if (n === verifN && !E.rave && E.nom === nom) { E.probServeur = r.problemes || []; majProblemes(); dessineFrise(); }
      } catch (e) { console.warn("vérification", e); }
    }, 700);
  }
  function texteCible(cb) {
    const nomP = (pid) => (E.mise.presets.find((p) => p.id === pid) || {}).nom;
    const o = objetDe(cb), u = o && E.parId.get(o.id);
    const quoi = { pose: "preset", marque: "marque", section: "section", tete: "tête", ecran: "écrans", boucle: "la boucle", scene: "la scène" }[cb.type] || cb.type;
    let t = "";
    if (E.rave && cb.var) {
      t = (cb.var === "key" ? "key · " : "") + (cb.cad !== undefined ? nomCad(String(cb.cad)) : "") + (cb.b !== undefined ? " · " + posB(cb.b) : "");
    } else if (o) t = E.rave ? posB(versB(E.mise, o.t)) : fmtCourt(o.t);
    const nom = cb.type === "pose" ? nomP(cb.preset || (u && u.obj.preset)) : cb.type === "section" && u ? u.obj.nom : "";
    return [t, quoi + (nom ? " « " + nom + " »" : ""), cb.detail || ""].filter(Boolean).join(" · ");
  }
  // aller à une cible : sa boucle d'abord (rave), puis l'objet choisi, dans la vue
  function vaA(cb) {
    if (E.rave && cb.var && cb.cad !== undefined && !memeBoucle(cb, boucleVue()))
      changeVue((x) => { x.cadence = +cb.cad; x.key = cb.var === "key"; });
    const o = objetDe(cb);
    if (!o) { if (cb.type === "scene") toast("Ça concerne toute la scène : son visage (panneau « Scène rave »)."); return; }
    if (o.t < T(GAUCHE) || o.t > T(W - 40)) E.vue.t0 = o.t - 200 * E.vue.mspx;
    choisit([o.id]);
  }
  function panneauProblemes() {
    const el = $("problemes");
    if (!el) return;
    const ouvert = localStorage.getItem("v2problemes") !== "ferme";
    const sig = ouvert + JSON.stringify(E.problemes.map((p) => [p.niv, p.texte, p.cibles.map(texteCible)]));
    if (sig === sigProblemes) return;
    sigProblemes = sig;
    const ne = E.problemes.filter((p) => p.niv === "erreur").length, na = E.problemes.length - ne;
    el.innerHTML = "";
    el.className = ouvert ? "ouvert" : "";
    el.append(h("div", { class: "entete", title: ouvert ? "replier l'onglet" : "déplier l'onglet",
      onclick: () => { localStorage.setItem("v2problemes", ouvert ? "ferme" : "ouvert"); sigProblemes = ""; panneauProblemes(); } },
      h("span", {}, (ouvert ? "▾" : "▸") + " Problèmes"),
      h("span", { class: "compte erreur" + (ne ? "" : " nul"), title: "erreurs : ne marchera pas sur le proto" }, "● " + ne),
      h("span", { class: "compte avertissement" + (na ? "" : " nul"), title: "avertissements : contraire à une règle de style" }, "● " + na)));
    if (!ouvert) return;
    const liste = h("div", { class: "liste" });
    if (!E.problemes.length) liste.append(h("div", { class: "discret" }, "Rien à signaler."));
    E.probTous = E.probTous || new Set();                 // les problèmes dont on a déplié toutes les cibles
    for (const p of E.problemes) {
      const tous = E.probTous.has(p.texte) || p.cibles.length <= 24;
      const cbs = (tous ? p.cibles : p.cibles.slice(0, 24)).map((cb) => h("button", { class: "cb", title: "y aller", onclick: () => vaA(cb) }, texteCible(cb)));
      if (!tous) cbs.push(h("button", { class: "cb plus", onclick: () => { E.probTous.add(p.texte); sigProblemes = ""; panneauProblemes(); } }, `+ ${p.cibles.length - 24} autres`));
      liste.append(h("div", { class: "prob " + p.niv }, h("div", { class: "txt" }, p.texte), h("div", { class: "cibles" }, ...cbs)));
    }
    el.append(liste);
  }
  function boitesProblemes(id) {
    return (E.probPar.get(id) || []).map(({ p, cb }) => h("div", { class: "texte probleme " + p.niv },
      (p.niv === "erreur" ? "Erreur : " : "Avertissement : ") + p.texte + (cb.detail ? " (" + cb.detail + ")" : "")));
  }
  function pastille(c, x, y, niv) {
    if (x < GAUCHE - 2 || x > W) return;
    c.fillStyle = niv === "erreur" ? "#ff4040" : "#ffc040";
    c.beginPath(); c.arc(x, y, 4, 0, 7); c.fill();
    c.strokeStyle = "#0b0b10"; c.lineWidth = 1.5; c.stroke(); c.lineWidth = 1;
  }
  function dessinePastilles(c) {
    const Lp = LIGNES.find((l) => l.type === "poses"), ligneDe = (t) => LIGNES.find((l) => l.type === t);
    for (const [id, l] of E.probPar) {
      const u = E.parId.get(id);
      if (!u) continue;
      const niv = l.some((x) => x.p.niv === "erreur") ? "erreur" : "avertissement";
      if (u.type === "pose") {
        const it = POSES.items.find((i) => i.q === u.obj);
        if (it && Lp) pastille(c, Math.max(it.x1, GAUCHE) + 4, Lp.y + 1 + it.rang * RANG_POSE + 4, niv);
      } else if (u.type === "tete" || u.type === "ecran" || u.type === "section") {
        const L = ligneDe({ tete: "tete", ecran: "ecrans", section: "sections" }[u.type]);
        if (L) pastille(c, X(u.obj.t) + 4, L.y + 5, niv);
      } else if (u.type === "marque") {
        for (const L of LIGNES) if (L.type === "piste" && L.ca === u.obj.ci && (u.obj.so >> L.s & 1) && L.y >= HAUT && L.y < H)
          pastille(c, X(u.obj.t) + 4, L.y + 5, niv);
      }
    }
  }

  // ---------------------------------------------------------------- frise : disposition
  const GAUCHE = 112;
  let LIGNES = [];       // [{type, y, h, s?, ca?}]
  // (2026-12-19) les poses de presets : chacune de son début à la fin de sa dernière marque (retombée comprise),
  // au moins 8 px ; celles qui se chevauchent vont sur des rangées l'une sous l'autre. Le dessin et le clic
  // lisent la même disposition (avant : une seule rangée, et un clic plus court que le dessin)
  const RANG_POSE = 14;
  let POSES = { items: [], n: 1 };
  function posesRangees() {
    const pr = {}; for (const p of E.mise.presets) pr[p.id] = p;
    const items = [];
    E.mise.poses.forEach((q, i) => {
      const p = pr[q.preset];
      if (!p) return;
      const dtMax = Math.max(0, ...p.marques.map((m) => m.dt + (m.du || 0) / ligne(q.t).bl));
      const t2 = MI.versMs(E.g, MI.versTemps(E.g, q.t) + dtMax);
      const x1 = X(q.t), x2 = Math.max(x1 + 8, X(t2));
      items.push({ q, p, x1, x2, i, t2: Math.max(t2, q.t + 1) });
    });
    // les rangées se décident sur le temps, pas sur les pixels : la ligne garde sa hauteur au zoom et au défilement
    items.sort((a, b) => a.q.t - b.q.t || a.i - b.i);
    const fins = [];
    for (const it of items) {
      let k = fins.findIndex((f) => f <= it.q.t);
      if (k < 0) { k = fins.length; fins.push(0); }
      fins[k] = it.t2; it.rang = k;
    }
    return { items, n: Math.max(1, fins.length) };
  }
  function disposition() {
    const L = [];
    let y = 0;
    const ajoute = (o) => { o.y = y; y += o.h; L.push(o); };
    ajoute({ type: "regle", h: 22 });
    ajoute({ type: "sections", h: 22 });
    ajoute({ type: "osu", h: 12 });
    POSES = posesRangees();
    ajoute({ type: "poses", h: Math.max(16, POSES.n * RANG_POSE + 2) });
    ajoute({ type: "tete", h: 18 });
    ajoute({ type: "ecrans", h: 18 });
    y += 4;
    // (2026-12-05) les zones défilent sous les lignes du haut, qui restent fixes ; une zone repliée tient sur une ligne
    HAUT = y;
    y -= E.defil;
    for (let s = 0; s < 5; s++) {
      if (E.replie.has(s)) {
        L.push({ type: "zone", s, y, h: 20, deplie: false, replie: true });
        y += 23;
        continue;
      }
      const dep = E.deplie.has(s);
      const cas = [0];
      for (const ca of [1, 2, 3, 4, 5]) if (dep || E.P[s + "," + ca].blocs.length || E.P[s + "," + ca].reglages.length) cas.push(ca);
      if (dep || E.P[s + "," + NIV].reglages.some((m) => m._src.type !== "section" || m.i !== 255)) cas.push(NIV);
      const y0 = y;
      for (const ca of cas) ajoute({ type: "piste", s, ca, h: ca === 0 ? 26 : ca === NIV ? 16 : 18 });
      L.push({ type: "zone", s, y: y0, h: y - y0, deplie: dep });
      y += 3;
    }
    // le défilement s'arrête quand la dernière zone est en bas de la frise
    const total = y + E.defil - HAUT, place = H - HAUT;
    const maxi = Math.max(0, total - place);
    if (E.defil > maxi) { E.defil = maxi; return disposition(); }
    DEFIL = { total, place, maxi };
    LIGNES = L;
    return y;
  }
  let HAUT = 0, DEFIL = { total: 0, place: 0, maxi: 0 };
  const BARRE = 8;   // la barre de défilement, à droite de la frise
  function defileZones(px) { E.defil = Math.max(0, Math.min(DEFIL.maxi, E.defil + px)); }
  const X = (t) => GAUCHE + (t - E.vue.t0) / E.vue.mspx;
  const T = (x) => E.vue.t0 + (x - GAUCHE) * E.vue.mspx;
  let W = 0, H = 0, DPR = 1;
  function tailleFrise() {
    DPR = devicePixelRatio || 1;
    W = frise.clientWidth; H = frise.clientHeight;
    frise.width = W * DPR; frise.height = H * DPR;
  }

  // premier indice i tel que liste[i].t >= t
  function bas(liste, t) { let lo = 0, hi = liste.length; while (lo < hi) { const m = (lo + hi) >> 1; if (liste[m].t < t) lo = m + 1; else hi = m; } return lo; }
  // un bloc pâle choisi (réglage par défaut d'une section) : seul le bloc de cette zone et de ce calque est encadré
  const estSel = (m, Lg) => {
    if (!(m._src && m._src.obj && E.sel.has(m._src.obj.id))) return false;
    const f = E.focusDefaut;
    if (m._src.type === "section" && f && f.sec === m._src.obj.id && Lg) return Lg.s === f.s && Lg.ca === f.ca;
    return true;
  };

  function dessineFrise() {
    disposition();
    const c = fx;
    c.setTransform(DPR, 0, 0, DPR, 0, 0);
    c.fillStyle = "#0b0b10"; c.fillRect(0, 0, W, H);
    const ta = T(GAUCHE), tb = T(W);
    // grille
    const bl = ligne(Math.max(0, ta)).bl, pxTemps = bl / E.vue.mspx;
    const div = pxTemps > 60 ? (aimant() || 4) : pxTemps > 14 ? 1 : 1;
    const tr = MI.traits(E.g, Math.max(ta, -1e9), tb, div);
    const montreTemps = pxTemps > 7;
    c.save(); c.beginPath(); c.rect(GAUCHE, 0, W - GAUCHE, H); c.clip();
    for (const x of tr) {
      if (!x.fort && !montreTemps) continue;
      if (!x.temps && !x.fort && pxTemps / div < 6) continue;
      const px = Math.round(X(x.t)) + 0.5;
      c.strokeStyle = x.fort ? "#2c2c3a" : x.temps ? "#1b1b25" : "#15151d";
      c.beginPath(); c.moveTo(px, 22); c.lineTo(px, H); c.stroke();
    }
    // fond des sections
    E.mise.sections.forEach((s, i) => {
      const fin = i + 1 < E.mise.sections.length ? E.mise.sections[i + 1].t : E.duree;
      if (i % 2) { c.fillStyle = "#ffffff05"; c.fillRect(X(s.t), 22, X(fin) - X(s.t), H); }
    });
    // fin du morceau
    c.fillStyle = "#00000088"; c.fillRect(X(E.duree), 0, W, H);
    for (const Lg of LIGNES) {
      if (Lg.type === "zone" && Lg.replie) {
        if (Lg.y + Lg.h <= HAUT || Lg.y >= H) continue;
        c.save(); c.beginPath(); c.rect(GAUCHE, HAUT, W - GAUCHE, H - HAUT); c.clip();
        dessineRendu(c, Lg, ta, tb);
        c.restore();
        continue;
      }
      if (Lg.type === "piste") {
        if (Lg.y + Lg.h <= HAUT || Lg.y >= H) continue;
        c.save(); c.beginPath(); c.rect(GAUCHE, HAUT, W - GAUCHE, H - HAUT); c.clip();
        if (Lg.ca === NIV && E.niveauRendu.has(Lg.s)) dessineRendu(c, Lg, ta, tb);   // le rendu réel à la place du réglage
        else { dessinePiste(c, Lg, ta, tb); dessineOscillations(c, Lg, ta, tb); }
        c.restore();
        continue;
      }
      c.globalAlpha = E.edition && Lg.type !== "regle" ? 0.3 : 1;
      if (Lg.type === "regle") dessineRegle(c, Lg, tr, pxTemps);
      else if (Lg.type === "sections") dessineSections(c, Lg);
      else if (Lg.type === "osu") dessineOsu(c, Lg, ta, tb);
      else if (Lg.type === "poses") dessinePoses(c, Lg);
      else if (Lg.type === "tete") dessineTete(c, Lg, ta, tb);
      else if (Lg.type === "ecrans") dessineEcrans(c, Lg, ta, tb);
      else if (Lg.type === "piste") dessinePiste(c, Lg, ta, tb);
      c.globalAlpha = 1;
    }
    // sélection en rectangle
    if (E.presse && E.presse.mode === "rect" && E.presse.bouge) {
      const r = E.presse;
      c.fillStyle = "#4fa3ff22"; c.strokeStyle = "#4fa3ff";
      c.fillRect(Math.min(r.x0, r.x1), Math.min(r.y0, r.y1), Math.abs(r.x1 - r.x0), Math.abs(r.y1 - r.y0));
      c.strokeRect(Math.min(r.x0, r.x1) + 0.5, Math.min(r.y0, r.y1) + 0.5, Math.abs(r.x1 - r.x0), Math.abs(r.y1 - r.y0));
    }
    // l'aimant « éléments » : ce à quoi le glisser s'est collé
    if (E.presse && E.guide != null && aimantElements()) {
      const gx = Math.round(X(E.guide)) + 0.5;
      c.strokeStyle = "#ffd25a"; c.setLineDash([4, 3]); c.beginPath(); c.moveTo(gx, 0); c.lineTo(gx, H); c.stroke(); c.setLineDash([]);
    }
    dessinePastilles(c);
    // tête de lecture
    const px = Math.round(X(E.t)) + 0.5;
    c.strokeStyle = "#ff3b5c"; c.lineWidth = 1.5; c.beginPath(); c.moveTo(px, 0); c.lineTo(px, H); c.stroke(); c.lineWidth = 1;
    c.fillStyle = "#ff3b5c"; c.beginPath(); c.moveTo(px - 6, 0); c.lineTo(px + 6, 0); c.lineTo(px, 8); c.fill();
    c.restore();
    // colonne des noms
    c.fillStyle = "#13131a"; c.fillRect(0, 0, GAUCHE, H);
    c.strokeStyle = "#262630"; c.beginPath(); c.moveTo(GAUCHE - 0.5, 0); c.lineTo(GAUCHE - 0.5, H); c.stroke();
    c.font = "11px system-ui"; c.textBaseline = "middle";
    // les zones d'abord (leur fond), puis les noms des pistes par-dessus
    const ordre = [...LIGNES.filter((l) => l.type === "zone"), ...LIGNES.filter((l) => l.type !== "zone")];
    for (const Lg of ordre) {
      const yc = Lg.y + Lg.h / 2;
      const defilante = Lg.type === "zone" || Lg.type === "piste";
      if (defilante && (Lg.y + Lg.h <= HAUT || Lg.y >= H)) continue;
      if (defilante) { c.save(); c.beginPath(); c.rect(0, HAUT, GAUCHE, H - HAUT); c.clip(); }
      c.fillStyle = "#8a8aa0";
      if (Lg.type === "sections") c.fillText("Sections", 8, yc);
      else if (Lg.type === "osu") c.fillText("repères osu!", 8, yc);
      else if (Lg.type === "poses") c.fillText("Presets", 8, yc);
      else if (Lg.type === "tete") c.fillText("Tête", 8, yc);
      else if (Lg.type === "ecrans") c.fillText("Écrans", 8, yc);
      else if (Lg.type === "zone") {
        c.fillStyle = E.cible.s === Lg.s ? "#1b2433" : "#17171f"; c.fillRect(0, Lg.y, GAUCHE - 1, Lg.h);
        c.fillStyle = "#d8d8e2"; c.font = "600 12px system-ui"; c.fillText((Lg.replie ? "▸ " : "▾ ") + NOMS_Z[Lg.s], 6, Lg.y + 11); c.font = "11px system-ui";
        if (!Lg.replie) {   // + / − : montrer aussi les calques vides (pour y poser un effet)
          c.fillStyle = Lg.deplie ? "#4fa3ff" : "#6a6a80"; c.fillText(Lg.deplie ? "−" : "+", GAUCHE - 16, Lg.y + 11);
        }
      } else if (Lg.type === "piste" && Lg.ca !== 0) {
        c.fillStyle = E.cible.s === Lg.s && E.cible.ca === Lg.ca ? "#4fa3ff" : "#a0a0b8";
        if (Lg.ca === NIV && E.niveauRendu.has(Lg.s)) { c.fillStyle = "#ffd78a"; c.fillText("rendu ⇄", 24, yc); }
        else c.fillText(Lg.ca === NIV ? "niveau ⇄" : "calque " + Lg.ca, 24, yc);
      } else if (Lg.type === "piste" && E.cible.s === Lg.s && E.cible.ca === 0) {
        c.fillStyle = "#4fa3ff"; c.fillRect(0, Lg.y, 3, Lg.h);
      }
      if (defilante) c.restore();
    }
    // barre de défilement des zones, quand elles ne tiennent pas
    if (DEFIL.maxi > 0) {
      const hb = Math.max(24, (H - HAUT) * DEFIL.place / DEFIL.total), yb = HAUT + (H - HAUT - hb) * E.defil / DEFIL.maxi;
      c.fillStyle = "#ffffff10"; c.fillRect(W - BARRE, HAUT, BARRE, H - HAUT);
      c.fillStyle = E.presse && E.presse.mode === "defil" ? "#8a8aa0" : "#4a4a5c"; c.fillRect(W - BARRE + 1, yb, BARRE - 2, hb);
    }
  }
  function dessineRegle(c, Lg, tr, pxTemps) {
    c.fillStyle = "#13131a"; c.fillRect(GAUCHE, Lg.y, W, Lg.h);
    c.font = "10px system-ui"; c.textBaseline = "top";
    let dernierX = -1e9;
    c.font = "600 10px system-ui";
    for (const x of tr) {
      if (!x.fort) continue;
      const px = X(x.t);
      c.fillStyle = "#3a3a4a"; c.fillRect(Math.round(px), Lg.y, 1, 11);
      if (px - dernierX > 26) { c.fillStyle = "#a8a8c0"; c.fillText(String(x.mesure), px + 3, Lg.y + 1); dernierX = px; }
    }
    // secondes, discrètes, en bas de la règle
    c.font = "9px system-ui"; c.fillStyle = "#5c5c72";
    const pas = [1000, 2000, 5000, 10000, 30000, 60000].find((p) => p / E.vue.mspx > 60) || 60000;
    for (let t = Math.ceil(Math.max(0, T(GAUCHE)) / pas) * pas; t < T(W); t += pas) {
      c.fillRect(Math.round(X(t)), Lg.y + 17, 1, 5);
      c.fillText(fmtCourt(t).replace(/\.0$/, ""), X(t) + 3, Lg.y + 12);
    }
    c.textBaseline = "middle";
  }
  function dessineSections(c, Lg) {
    const S = E.mise.sections;
    S.forEach((s, i) => {
      const fin = i + 1 < S.length ? S[i + 1].t : E.duree;
      const x1 = X(s.t), x2 = X(fin);
      if (x2 < GAUCHE || x1 > W) return;
      const sel = E.sel.has(s.id);
      c.fillStyle = `hsl(${(i * 47 + 200) % 360} 35% ${sel ? 34 : 22}%)`;
      c.fillRect(x1, Lg.y + 2, x2 - x1 - 1, Lg.h - 4);
      if (s.fondu && s.fondu.du) {
        const g = c.createLinearGradient(x1, 0, X(s.t + s.fondu.du), 0);
        g.addColorStop(0, "#ffffff40"); g.addColorStop(1, "#ffffff00");
        c.fillStyle = g; c.fillRect(x1, Lg.y + 2, X(s.t + s.fondu.du) - x1, Lg.h - 4);
      }
      if (sel) { c.strokeStyle = "#fff"; c.strokeRect(x1 + 0.5, Lg.y + 2.5, x2 - x1 - 2, Lg.h - 5); }
      c.fillStyle = "#e8e8f0"; c.font = "11px system-ui";
      c.save(); c.beginPath(); c.rect(x1, Lg.y, x2 - x1 - 4, Lg.h); c.clip();
      c.fillText((s.mode === "bloc" ? "■ " : "↳ ") + (s.nom || ""), Math.max(x1, GAUCHE) + 5, Lg.y + Lg.h / 2);
      c.restore();
    });
  }
  function dessineOsu(c, Lg, ta, tb) {
    const tm = (E.M.beatmap && E.M.beatmap.timing) || [];
    for (let i = 0; i < tm.length; i++) {                      // kiai
      if (!tm[i].kiai) continue;
      const fin = i + 1 < tm.length ? tm[i + 1].t : E.duree;
      c.fillStyle = "#ff78dc30"; c.fillRect(X(tm[i].t), Lg.y, X(fin) - X(tm[i].t), Lg.h);
    }
    const obj = (E.M.beatmap && E.M.beatmap.objets) || [];
    for (let i = bas(obj, ta - 2000); i < obj.length && obj[i].t <= tb; i++) {
      const o = obj[i], hs = o.hs || 0;
      c.fillStyle = hs & 8 ? "#ff5050" : hs & 4 ? "#ffd23c" : hs & 2 ? "#4fd8ff" : o.type & 8 ? "#b060ff" : o.type & 2 ? "#5c7cff" : "#9a9aa8";
      c.fillRect(Math.round(X(o.t)), Lg.y + 2, 1.5, Lg.h - 4);
    }
  }
  function dessinePoses(c, Lg) {
    for (const { q, p, x1, x2, rang } of POSES.items) {
      if (x2 < GAUCHE || x1 > W) continue;
      const y = Lg.y + 1 + rang * RANG_POSE, hh = RANG_POSE - 2;
      c.fillStyle = p.couleur + "aa"; c.fillRect(x1, y, x2 - x1, hh);
      if (E.sel.has(q.id)) { c.strokeStyle = "#fff"; c.strokeRect(x1 + 0.5, y + 0.5, x2 - x1 - 1, hh - 1); }
      if (x2 - x1 > 30) {               // le nom, coupé au bord de la pose
        c.save(); c.beginPath(); c.rect(x1, y, x2 - x1 - 2, hh); c.clip();
        c.fillStyle = "#fff"; c.font = "10px system-ui"; c.textBaseline = "middle"; c.fillText((q.miroir ? "⇋ " : "") + p.nom, x1 + 3, y + hh / 2);
        c.restore();
      }
    }
  }
  const COUL_TETE = { face: "#b8a0ff", effect: "#ffb02e", bright: "#6aa8e8", palette: "#46d17a" };
  const texteTete = (x) => x.p === "face" ? (x.v == null ? "(utilisateur)" : FACES[x.v] || String(x.v)) : x.p === "effect" ? "fx " + (EFFETS_TETE[x.v] || x.v)
    : x.p === "bright" ? "lum " + Math.round(x.v * 100) + "%" : "palette";
  function dessineTete(c, Lg, ta, tb) {
    c.font = "10px system-ui";
    let dernier = -1e9;
    for (const x of E.mise.tete) {
      if (x.t < ta - 5000 || x.t > tb) continue;
      const px = X(x.t), sel = E.sel.has(x.id);
      c.fillStyle = COUL_TETE[x.p] || "#888"; c.fillRect(px, Lg.y + 2, x.p === "face" ? 2 : 1, Lg.h - 4);
      if (sel) { c.strokeStyle = "#fff"; c.strokeRect(px - 2.5, Lg.y + 0.5, 6, Lg.h - 1); }
      if (x.p !== "bright" && (px - dernier > 46 || sel)) { c.fillStyle = sel ? "#fff" : "#a0a0b8"; c.fillText(texteTete(x), px + 4, Lg.y + Lg.h / 2); dernier = px; }
    }
  }
  // ---------------------------------------------------------------- piste des écrans : l'animation en blocs, ses réglages en traits
  const nomAnim = (n) => { const a = Ecrans.catalogue && Ecrans.catalogue.animations[n]; return a ? (a.emoji ? a.emoji + " " : "") + a.titre : n; };
  const valTexte = (v) => (Array.isArray(v) ? v.map((x) => +(+x).toFixed(2)).join(",") : typeof v === "number" ? String(+v.toFixed(3)) : String(v));
  const texteEcran = (x) => [
    x.shader !== undefined ? nomAnim(x.shader) + (x.trd === 0 ? " · coupe nette" : x.tr || x.trd != null ? ` · transition ${x.tr || "du graphe"}${x.trd != null ? " " + x.trd + " ms" : ""}` : "") : null,
    x.r && Object.keys(x.r).length ? Object.entries(x.r).map(([u, d]) => `${u} → ${valTexte(d.v)}`).join(", ") + (x.du ? ` (rampe ${x.du} ms)` : "") : null,
  ].filter(Boolean).join(" ; ") || "marque vide";
  function dessineEcrans(c, Lg, ta, tb) {
    c.fillStyle = "#121219"; c.fillRect(GAUCHE, Lg.y + 1, W, Lg.h - 2);
    c.font = "10px system-ui";
    const L = E.mise.ecrans, sh = L.filter((x) => x.shader !== undefined);
    sh.forEach((x, i) => {
      const fin = i + 1 < sh.length ? sh[i + 1].t : E.duree, x1 = X(x.t), x2 = X(fin);
      if (x2 < GAUCHE || x1 > W) return;
      const sel = E.sel.has(x.id), teinte = [...String(x.shader)].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) % 360;
      c.fillStyle = `hsl(${teinte} 40% ${sel ? 36 : 24}%)`; c.fillRect(x1, Lg.y + 2, x2 - x1 - 1, Lg.h - 4);
      if (sel) { c.strokeStyle = "#fff"; c.strokeRect(x1 + 0.5, Lg.y + 2.5, x2 - x1 - 2, Lg.h - 5); }
      c.save(); c.beginPath(); c.rect(x1, Lg.y, x2 - x1 - 3, Lg.h); c.clip();
      // la transition d'entrée : hachures sur sa durée (imposée : plus claires), une coupe nette : un trait épais
      const tr = i > 0 && sh[i - 1].shader !== x.shader && Ecrans.transitionDe ? Ecrans.transitionDe(sh[i - 1].shader, x.shader, x) : null;
      let xNom = x1;
      if (tr && tr.duree === 0) { c.fillStyle = "#fff"; c.fillRect(x1, Lg.y + 1, 3, Lg.h - 2); xNom = x1 + 3; }
      else if (tr) {
        // la transition : une bande claire en dégradé (de l'animation d'avant vers celle-ci), son nom dedans
        const xt = X(x.t + tr.duree), g = c.createLinearGradient(x1, 0, xt, 0);
        g.addColorStop(0, "#ffffffc0"); g.addColorStop(1, "#ffffff30");
        c.fillStyle = g; c.fillRect(x1, Lg.y + 2, xt - x1, Lg.h - 4);
        c.strokeStyle = tr.impose ? "#ffd23c" : "#ffffff"; c.strokeRect(x1 + 0.5, Lg.y + 2.5, xt - x1 - 1, Lg.h - 5);
        if (xt - x1 > 36) { c.fillStyle = "#101018"; c.fillText("→" + tr.nom.replace(/^([GT]\d\d)_.*/, "$1") + " " + +(tr.duree / 1000).toFixed(2) + "s", x1 + 2, Lg.y + Lg.h / 2); }
        xNom = xt;
      }
      c.fillStyle = Ecrans.erreurs["a:" + x.shader] ? "#ff8080" : "#e8e8f0"; c.fillText(nomAnim(x.shader), Math.max(xNom, GAUCHE) + 4, Lg.y + Lg.h / 2);
      c.restore();
    });
    for (const x of L) {
      const nr = x.r ? Object.keys(x.r).length : 0;
      if ((x.shader !== undefined && !nr) || x.t < ta - 60000 || x.t > tb) continue;
      const px = X(x.t) + (x.shader !== undefined ? 2 : 0), sel = E.sel.has(x.id) && x.shader === undefined;
      if (x.du) { c.fillStyle = "#ffd23c40"; c.fillRect(px, Lg.y + Lg.h - 5, x.du / E.vue.mspx, 3); }
      c.fillStyle = sel ? "#fff" : "#ffd23c"; c.fillRect(px, Lg.y + 3, 1.5, Lg.h - 6);
      if (sel) { c.strokeStyle = "#fff"; c.strokeRect(px - 2.5, Lg.y + 0.5, 6, Lg.h - 1); }
    }
  }
  // une marque Écrans (2026-12-04) : changer d'animation (case), et / ou plusieurs réglages cochés, sur une rampe
  function controleUniforme(d, val, onv) {
    if (d.type === "vec3") {
      const hex = Array.isArray(val) ? val.map((c) => Math.round(Math.max(0, Math.min(1, c)) * 255).toString(16).padStart(2, "0")).join("") : "ffffff";
      return couleurChamp(hex, (v) => onv([0, 2, 4].map((i) => +(parseInt(v.slice(i, i + 2), 16) / 255).toFixed(3))));
    }
    const ent = d.type === "int";
    const mn = d.min ?? 0, mx = d.max ?? Math.max(1, (+d.value || 0) * 2), pas = d.step ?? (ent ? 1 : (mx - mn) / 100);
    const i = h("input", { type: "number", step: pas, value: val, style: { width: "64px" } });
    const r = h("input", { type: "range", min: mn, max: mx, step: pas, value: val });
    i.onchange = () => { r.value = i.value; onv(ent ? Math.round(+i.value) : +i.value); };
    r.oninput = () => { i.value = r.value; onv(ent ? Math.round(+r.value) : +r.value); };
    return [r, i];
  }
  function inspecteurEcran(el, x) {
    const maj = (fn, cle, sans) => modifie(fn, cle ? x.id + cle : null, sans);
    const anims = (Ecrans.catalogue && Ecrans.catalogue.animations) || {};
    el.append(h("h2", {}, "Écrans"), h("div", { class: "sous" }, "une marque : changer d'animation et / ou plusieurs réglages, sur une même rampe"));
    if (E.rave) { el.append(h("div", { class: "texte" }, "Dans une scène rave, les écrans viennent de la scène : animation dans le panneau « Scène rave », couleurs de la palette.")); return; }
    el.append(instantChamp(x, maj));
    const avantEt = Ecrans.etat(E.spEcrans, x.t - 1), avant = avantEt.shader;
    // 1. l'animation
    const ca = h("input", { type: "checkbox", checked: x.shader !== undefined });
    ca.onchange = () => maj(() => {
      if (ca.checked) x.shader = avant || Object.keys(anims)[0] || "";
      else { delete x.shader; delete x.tr; delete x.trd; }
    });
    el.append(h("hr"), champ("animation", h("label", { class: "coche" }, ca, "change d'animation"), x.shader === undefined ? h("span", { class: "discret" }, avant ? `(${nomAnim(avant)} continue)` : "") : ""));
    if (x.shader !== undefined) {
      const liste = Object.entries(anims).sort((a, b) => a[1].titre.localeCompare(b[1].titre)).map(([n, a]) => [n, (a.emoji ? a.emoji + " " : "") + a.titre + (a.audio ? " (micro)" : "")]);
      if (x.shader && !anims[x.shader]) liste.unshift([x.shader, x.shader + " (inconnue)"]);
      el.append(champ("", selecteur(liste, x.shader, (v) => maj(() => {
        x.shader = v;
        const a = anims[v];             // les réglages qui n'existent pas dans la nouvelle animation partent
        if (x.r && a) { for (const u of Object.keys(x.r)) if (!a.uniforms[u]) delete x.r[u]; if (!Object.keys(x.r).length) { delete x.r; delete x.du; delete x.cb; } }
      }))));
      // la transition vers cette animation : celle du graphe du renderer (automatique), une imposée, ou une coupe nette
      const auto = Ecrans.transitionDe(avant, x.shader, {});
      const tNoms = (Ecrans.catalogue && Ecrans.catalogue.transitions) || [];
      el.append(champ("transition", selecteur([["", "automatique" + (auto && avant && avant !== x.shader ? ` (${auto.nom}, ${(auto.duree / 1000).toFixed(2)} s)` : "")],
        ["coupe", "coupe nette"], ...tNoms.map((n) => [n, n])], x.trd === 0 ? "coupe" : x.tr || "", (v) => maj(() => {
        if (v === "coupe") { delete x.tr; x.trd = 0; } else { if (v) x.tr = v; else delete x.tr; if (x.trd === 0) delete x.trd; }
      }))));
      const actu = Ecrans.transitionDe(avant, x.shader, x);
      if (avant && avant !== x.shader && actu) el.append(h("div", { class: "note" },
        actu.duree === 0 ? `Coupe nette depuis ${nomAnim(avant)}.` : `En ce moment : ${actu.nom}, ${(actu.duree / 1000).toFixed(2)} s, depuis ${nomAnim(avant)} — ${actu.raison}${x.trd != null ? " (durée imposée)" : ""}.`));
      if (x.trd !== 0) {
        const c = h("input", { type: "checkbox", checked: x.trd != null });
        c.onchange = () => maj(() => { if (c.checked) x.trd = (Ecrans.transitionDe(avant, x.shader, { tr: x.tr }) || {}).duree || 750; else delete x.trd; });
        el.append(champ("durée", h("label", { class: "coche" }, c, x.trd != null ? "imposée" : "celle du graphe")));
        if (x.trd != null) {
          const bl = ligne(x.t).bl;
          el.append(champ("", ...curseur(0, 4000, x.trd, (v) => maj(() => (x.trd = Math.round(v)), "trd", true), " ms (0 = coupe nette)", 10)));
          el.append(h("div", { class: "note" }, `≈ ${(x.trd / bl).toFixed(2)} temps ; `, ...[0.5, 1, 2].map((k) => h("button", { class: "discret", onclick: () => maj(() => (x.trd = Math.round(k * bl))) }, k === 0.5 ? "½ temps" : k + " temps"))));
        }
      }
      if (avant === x.shader) el.append(h("div", { class: "note" }, "La même animation qu'avant : pas de transition, ses réglages repartent de ceux de config.yaml (en fondu)."));
      if (anims[x.shader] && anims[x.shader].audio) el.append(h("div", { class: "note" }, "Celle-ci écoute le micro : sur le Pi il n'y en a pas encore, elle restera calme."));
      if (Ecrans.erreurs["a:" + x.shader]) el.append(h("div", { class: "note" }, "Aperçu impossible : " + Ecrans.erreurs["a:" + x.shader]));
    }
    // 2. les réglages : chacun coché est réglé par cette marque ; les autres montrent leur valeur du moment
    const shader = x.shader !== undefined ? x.shader : avant, a = anims[shader];
    const base = x.shader !== undefined ? {} : avantEt.vals || {};   // un changement d'animation repart de config.yaml
    const us = a ? Object.entries(a.uniforms).filter(([, d]) => ["float", "int", "vec3"].includes(d.type)) : [];
    for (const u of Object.keys(x.r || {})) if (!us.some(([v]) => v === u)) us.push([u, { type: x.r[u].type, value: x.r[u].v, inconnu: true }]);
    el.append(h("hr"), h("div", { class: "sous" }, shader ? `Réglages de ${nomAnim(shader)}` : "Réglages"));
    if (!us.length) el.append(h("div", { class: "texte" }, "Pas de réglage pour cette animation."));
    const regle = (u, d, v) => { x.r = x.r || {}; x.r[u] = { type: d.type, v }; };
    for (const [u, d] of us) {
      const r0 = x.r && x.r[u];
      const val = r0 ? r0.v : base[u] !== undefined ? base[u] : d.value;
      const c = h("input", { type: "checkbox", checked: !!r0, title: "réglé par cette marque" });
      const ligneU = h("div", { class: "champ" + (r0 ? "" : " pasregle") });
      c.onchange = () => maj(() => { if (c.checked) regle(u, d, val); else { delete x.r[u]; if (!Object.keys(x.r).length) { delete x.r; delete x.du; delete x.cb; } } });
      // toucher la valeur coche la case (sans tout redessiner pendant qu'on tire)
      const ctrl = controleUniforme(d, val, (v) => { c.checked = true; ligneU.classList.remove("pasregle"); maj(() => regle(u, d, v), "u:" + u, true); });
      ligneU.append(h("label", { class: "coche", title: d.inconnu ? "pas dans cette animation" : u }, c, u + (d.inconnu ? " ?" : "")), h("div", { class: "ligne" }, ...ctrl));
      el.append(ligneU);
    }
    if (us.length > 1) el.append(h("div", { class: "boutons" },
      h("button", { class: "discret", onclick: () => maj(() => { for (const [u, d] of us) if (!(x.r && x.r[u]) && !d.inconnu) regle(u, d, base[u] !== undefined ? base[u] : d.value); }) }, "tout cocher"),
      h("button", { class: "discret", onclick: () => maj(() => { delete x.r; delete x.du; delete x.cb; }) }, "tout décocher")));
    // 3. la rampe, commune aux réglages cochés
    if (x.r && Object.keys(x.r).length) {
      const bl = ligne(x.t).bl;
      el.append(champ("rampe", ...curseur(0, 8000, x.du || 0, (v) => maj(() => { if (v) x.du = Math.round(v); else { delete x.du; delete x.cb; } }, "du", true), " ms", 10)));
      el.append(h("div", { class: "note" }, ...[[0, "aucune"], [0.5, "½ temps"], [1, "1 temps"], [2, "2 temps"], [4, "1 mesure"], [8, "2 mesures"]].map(([k, t]) =>
        h("button", { class: "discret", onclick: () => maj(() => { if (k) x.du = Math.round(k * bl); else { delete x.du; delete x.cb; } }) }, t))));
      if (x.du) el.append(champ("courbe", selecteur(CAT.courbes.slice(0, 5).map((cn, k) => [k, cn]), (x.cb || 0) & 15, (v) => maj(() => (x.cb = +v)))));
      el.append(h("div", { class: "texte" }, `Chaque réglage coché part de sa valeur du moment${x.shader !== undefined ? " (celle de config.yaml : l'animation change ici)" : ""} et arrive à la sienne sur la rampe.`));
    } else el.append(h("div", { class: "texte" }, x.shader === undefined ? "Coche « change d'animation » ou un réglage : sinon cette marque ne fait rien." : "Coche des réglages pour les changer en même temps que l'animation."));
    el.append(h("div", { class: "boutons" }, h("button", { class: "danger", onclick: supprimeSel }, "Supprimer")));
  }
  function dessinePiste(c, Lg, ta, tb) {
    const p = E.P[Lg.s + "," + Lg.ca], y = Lg.y + 1, hh = Lg.h - 2;
    c.fillStyle = "#121219"; c.fillRect(GAUCHE, y, W, hh);
    if (Lg.ca === NIV) return dessineNiveau(c, Lg, p, ta, tb);
    // blocs d'effet
    const B = p.blocs;
    for (let i = Math.max(0, bas(B, ta) - 1); i < B.length && B[i].t <= tb; i++) {
      const b = B[i], m = b.m, k = horsEdition(m) ? 0.28 : 1;
      c.globalAlpha = k;
      if (m.br === 0) {
        if (m._src.type !== "section") { c.fillStyle = "#77778a"; c.fillRect(Math.round(X(b.t)), y, 2, hh); }
        continue;
      }
      const x1 = X(b.t), x2 = X(b.fin), col = couleurEffet(m.br), src = m._src.type;
      if (x2 < GAUCHE) continue;
      c.globalAlpha = (src === "section" ? 0.18 : 0.32) * k;
      c.fillStyle = col; c.fillRect(x1, y, x2 - x1, hh);
      c.globalAlpha = k;
      // couleurs A et B en haut du bloc
      if (m.A) { c.fillStyle = "#" + m.A; c.fillRect(x1, y, Math.min(x2 - x1, 14), 4); }
      if (m.B) { c.fillStyle = "#" + m.B; c.fillRect(x1 + 14, y, Math.max(0, Math.min(x2 - x1 - 14, 14)), 4); }
      // fondu d'entrée
      if (m.du) {
        const xa = X(b.t + (m.de || 0)), xb = X(b.t + (m.de || 0) + m.du);
        c.fillStyle = "#ffffff30"; c.beginPath(); c.moveTo(xa, y + hh); c.lineTo(xb, y + 4); c.lineTo(xa, y + 4); c.fill();
      }
      if (src === "pose") { c.setLineDash([3, 3]); c.strokeStyle = "#c8a0ff"; c.strokeRect(x1 + 0.5, y + 0.5, x2 - x1 - 1, hh - 1); c.setLineDash([]); }
      else if (src === "marque") { c.fillStyle = col; c.fillRect(x1, y, 2, hh); }
      if (estSel(m, Lg)) { c.strokeStyle = "#fff"; c.lineWidth = 1.5; c.strokeRect(x1 + 0.75, y + 0.75, Math.max(3, x2 - x1 - 1.5), hh - 1.5); c.lineWidth = 1; }
      if (x2 - x1 > 46 && Lg.ca === 0 || x2 - x1 > 60) {
        c.fillStyle = "#e8e8f0"; c.font = "11px system-ui";
        c.save(); c.beginPath(); c.rect(x1, y, x2 - x1 - 3, hh); c.clip();
        c.fillText(EFF[m.br] ? EFF[m.br].nom : "#" + m.br, Math.max(x1, GAUCHE) + 5, y + hh / 2 + 2);
        c.restore();
      }
    }
    // réglages : des traits de leur couleur (denses, ils dessinent l'évolution des couleurs)
    const R = p.reglages;
    let dernierX = -1;
    for (let i = bas(R, ta - 1000); i < R.length && R[i].t <= tb; i++) {
      const m = R[i], px = Math.round(X(m.t)), sel = estSel(m, Lg);
      if (px === dernierX && !sel) continue;
      c.globalAlpha = horsEdition(m) ? 0.28 : 1;
      dernierX = px;
      c.fillStyle = m.A ? "#" + m.A : m.B ? "#" + m.B : "#c8c8d8";
      c.fillRect(px, y + 5, 2, hh - 9);
      if (m.du && m.du / E.vue.mspx > 3) { c.fillStyle = "#ffffff40"; c.fillRect(px, y + hh - 3, m.du / E.vue.mspx, 2); }
      if (m._src.type === "pose") { c.fillStyle = "#c8a0ff"; c.fillRect(px, y + hh - 2, 2, 2); }
      if (reglageVide(m, Lg.s)) { c.fillStyle = "#ff4040"; c.fillRect(px, y + 5, 2, hh - 9); }   // calque vide : n'allume rien
      if (sel) { c.strokeStyle = "#fff"; c.strokeRect(px - 1.5, y + 3.5, 5, hh - 6); }
    }
    c.globalAlpha = 1;
  }
  function dessineNiveau(c, Lg, p, ta, tb) {
    const R = p.reglages, y = Lg.y + 2, hh = Lg.h - 4;
    c.fillStyle = "#3a6a9a66"; c.strokeStyle = "#6aa8e8";
    c.beginPath(); c.moveTo(GAUCHE, y + hh);
    let v = 1;
    const k0 = Math.max(0, bas(R, ta) - 1);
    for (let i = Math.min(k0, R.length - 1); i >= 0; i--) if (R[i].t <= ta && R[i].i !== undefined) { v = R[i].i / 255; break; }
    c.lineTo(GAUCHE, y + hh - v * hh);
    for (let i = k0; i < R.length && R[i].t <= tb; i++) {
      const m = R[i], n = m.i !== undefined ? m.i / 255 : v, t1 = m.t + (m.de || 0);   // sans « i » : niveau inchangé
      c.lineTo(X(t1), y + hh - v * hh); c.lineTo(X(t1 + (m.du || 0)), y + hh - n * hh);
      v = n;
    }
    c.lineTo(W, y + hh - v * hh); c.lineTo(W, y + hh); c.closePath();
    c.globalAlpha = E.edition ? 0.3 : 1; c.fill(); c.globalAlpha = 1;
    if (E.edition) for (let i = k0; i < R.length && R[i].t <= tb; i++) if (!horsEdition(R[i])) { c.fillStyle = "#c8c8d8"; c.fillRect(Math.round(X(R[i].t)), y, 2, hh); }
    for (let i = k0; i < R.length && R[i].t <= tb; i++) if (estSel(R[i], Lg)) { c.strokeStyle = "#fff"; c.strokeRect(X(R[i].t) - 2.5, y - 0.5, 5, hh + 1); }
  }

  // ---------------------------------------------------------------- rendu d'une zone repliée (2026-12-05)
  // replié = le résultat : ce que la zone sort vraiment, calculé par le moteur. Par colonne de pixels : la hauteur suit
  // la luminosité la plus forte de la colonne (un éclair de stroboscope ne passe pas entre deux échantillons), la
  // couleur est la teinte moyenne de la zone à cet instant. Calculé peu à peu (quelques ms par image), gardé tant que
  // la mise et le zoom ne changent pas ; un lecteur à part, la lecture de l'aperçu n'est pas dérangée.
  const RENDU = { sp: null, mspx: 0, cols: new Map(), lect: null };
  const PAS_RENDU = 6;   // ms entre deux échantillons d'une colonne
  function colonneRendu(k) {
    const n = Math.max(1, Math.min(8, Math.ceil(E.vue.mspx / PAS_RENDU))), t0 = k * E.vue.mspx;
    const out = new Float32Array(20);   // par zone : r, v, b (teinte), luminosité max
    const somme = new Float32Array(15);
    for (let j = 0; j < n; j++) {
      const t = t0 + (j + 0.5) * E.vue.mspx / n;
      if (t < 0 || t > E.duree) continue;
      const img = RENDU.lect.image(t, tempoA(t));
      for (let z = 0; z < 5; z++) {
        const d = Z.DEBUT[z], nb = Z.LEDS[z];
        let r = 0, v = 0, b = 0;
        for (let i = 0; i < nb; i++) { const x = img[d + i]; r += x[0]; v += x[1]; b += x[2]; }
        r /= nb; v /= nb; b /= nb;
        somme[z * 3] += r; somme[z * 3 + 1] += v; somme[z * 3 + 2] += b;
        const lum = 0.2126 * r + 0.7152 * v + 0.0722 * b;
        if (lum > out[z * 4 + 3]) out[z * 4 + 3] = lum;
      }
    }
    for (let z = 0; z < 5; z++) for (let c = 0; c < 3; c++) out[z * 4 + c] = somme[z * 3 + c];
    return out;
  }
  function dessineRendu(c, Lg, ta, tb) {
    const y = Lg.y + 1, hh = Lg.h - 2;
    c.fillStyle = "#0e0e14"; c.fillRect(GAUCHE, y, W - GAUCHE, hh);
    if (RENDU.sp !== E.sp || RENDU.mspx !== E.vue.mspx || RENDU.cols.size > 30000) {
      RENDU.sp = E.sp; RENDU.mspx = E.vue.mspx; RENDU.cols.clear(); RENDU.lect = new Z.Lecteur(E.sp);
    }
    // les colonnes manquantes, dans l'ordre du temps (le lecteur avance sans revenir en arrière), dans un budget
    const k0 = Math.floor(Math.max(0, ta) / E.vue.mspx), k1 = Math.ceil(Math.min(E.duree, tb) / E.vue.mspx);
    const fin = performance.now() + 6;
    for (let k = k0; k <= k1 && performance.now() < fin; k++) if (!RENDU.cols.has(k)) RENDU.cols.set(k, colonneRendu(k));
    const z = Lg.s;
    for (let k = k0; k <= k1; k++) {
      const col = RENDU.cols.get(k);
      if (!col) continue;
      const lum = col[z * 4 + 3];
      if (lum <= 0.002) continue;
      const m = Math.max(col[z * 4], col[z * 4 + 1], col[z * 4 + 2]) || 1;
      const ton = (x) => Math.round(255 * Math.pow(x / m, 1 / 2.2));
      const hp = Math.max(1, hh * Math.pow(Math.min(1, lum), 1 / 2.2));   // perçu : le bas de l'échelle se voit
      c.fillStyle = `rgb(${ton(col[z * 4])},${ton(col[z * 4 + 1])},${ton(col[z * 4 + 2])})`;
      c.fillRect(X(k * E.vue.mspx), y + hh - hp, 1.5, hp);
    }
  }

  // ---------------------------------------------------------------- oscillations (2026-12-05)
  // les oscillations d'une piste, d'après les marques compilées : une commence à la marque qui la porte (∿), finit à
  // la marque qui l'arrête, à une autre oscillation de la même cible, ou (réglages) quand l'effet change
  function oscillations(p) {
    if (p._osc) return p._osc;
    const ms = [...p.blocs.map((b) => b.m), ...p.reglages].sort((a, b) => a.t - b.t);
    const ouvertes = {}, fermees = {}, out = [];
    const ferme = (c, t, arret) => {
      const o = ouvertes[c];
      if (o) { o.t1 = t; o.arret = !!arret && arret._src === o.src; out.push(o); delete ouvertes[c]; fermees[c] = o; return; }
      // déjà en train de s'éteindre : un arrêt qui finit plus tôt l'emporte (comme le moteur)
      const f = fermees[c];
      if (f && t < f.t1) { f.t1 = t; f.arret = !!arret && arret._src === f.src; }
    };
    for (const m of ms) {
      const t = m.t + (m.de || 0);
      if (m.fin) for (const c of m.fin) ferme(c, t + (m.du || 0), m._arret ? m : null);
      if (m.br !== undefined) for (const c in ouvertes) if (+c !== MOD_I) ferme(+c, t);
      for (const d of m.mod || []) { ferme(d.c, t); delete fermees[d.c]; ouvertes[d.c] = { c: d.c, d, t0: t, src: m._src }; }
    }
    for (const c in ouvertes) ferme(+c, Math.max(E.duree, ouvertes[c].t0));
    return (p._osc = out.sort((a, b) => a.t0 - b.t0));
  }
  const dureeTexte = (code) => { const d = dureeLue(code); return d.ms ? d.v + " ms" : ({ 0.125: "⅛", 0.25: "¼", 0.5: "½" }[d.v] || String(d.v)) + " t"; };
  // niveau : pendant une oscillation, le bleu du niveau suit la valeur réelle (le stroboscope, c'est le niveau qui
  // s'allume et s'éteint) ; un liseré orange en haut la repère (étiquette, poignée d'une oscillation à durée).
  // calques : la forme, petite, en bas de la piste (l'intensité ou le réglage qui oscille)
  function dessineOscillations(c, Lg, ta, tb) {
    const p = E.P[Lg.s + "," + Lg.ca], niv = Lg.ca === NIV;
    const y0 = niv ? Lg.y + 2 : Lg.y + Lg.h - 7, hh = niv ? Lg.h - 4 : 6;
    for (const o of oscillations(p)) {
      if (o.t1 < ta || o.t0 > tb) continue;
      const xa = Math.max(GAUCHE, X(o.t0)), xb = Math.min(W, X(o.t1));
      if (xb - xa < 1) continue;
      c.globalAlpha = E.edition && !(o.src && o.src.type === "marque" && dEdition(o.src.obj)) ? 0.3 : 1;
      const d = o.d, pe = d.pe || 96, tp = tempoA(o.t0);
      const pePx = (pe & DUREE_MS ? pe & 0x7fff : pe * tp.temps_ms / 96) / E.vue.mspx;
      const section = o.src && o.src.type === "section";
      const lo = (d.de || 0) / 255, hi = (d.a ?? 255) / 255;   // la valeur va de « de » à « à »
      const plein = niv ? "#5a8ec4" : section ? "#ffb02e70" : "#ffb02e";
      if (niv) { c.fillStyle = "#121219"; c.fillRect(xa, y0, xb - xa, hh); }   // le niveau fixe ne vaut plus ici
      else { c.fillStyle = "#ffb02e14"; c.fillRect(xa, y0, xb - xa, hh); }
      const bas = (v) => y0 + hh - Math.max(0, Math.min(1, v)) * hh;
      if (pePx < 3) {   // trop serré pour être dessiné : la moyenne, hachurée
        const moy = lo + (hi - lo) * ((d.f || 0) === 4 ? (d.r ?? 128) / 256 : 0.5);
        c.fillStyle = niv ? "#3a6a9a99" : "#ffb02e30"; c.fillRect(xa, bas(moy), xb - xa, y0 + hh - bas(moy));
        c.strokeStyle = plein; c.beginPath();
        for (let x = xa - (xa % 4); x < xb; x += 4) { c.moveTo(x, y0 + hh); c.lineTo(Math.min(x + hh, xb), y0 + hh - hh * hi); }
        c.stroke();
      } else if ((d.f || 0) === 4) {   // carré : chaque éclair dessiné, au moins 1 px (l'échantillonnage en sautait)
        const per = pePx * E.vue.mspx, tpo = tempoA(o.t0), cyc0 = Z.cycles(pe, o.t0, tpo) + (d.ph || 0) / 256;
        const c0 = Math.floor(Z.cycles(pe, Math.max(o.t0, T(xa)), tpo) + (d.ph || 0) / 256) - 1;
        const debutCycle = (k) => o.t0 + (k - cyc0) * per;
        if (lo > 0) { c.fillStyle = niv ? "#3a6a9a99" : "#ffb02e30"; c.fillRect(xa, bas(lo), xb - xa, y0 + hh - bas(lo)); }
        c.fillStyle = plein;
        for (let k = c0; ; k++) {
          if (debutCycle(k) > o.t1 || X(debutCycle(k)) > xb) break;
          const ta0 = Math.max(o.t0, debutCycle(k)), ta1 = Math.min(o.t1, debutCycle(k) + per * (d.r ?? 128) / 256);
          if (ta1 <= ta0 || X(ta1) < xa) continue;
          c.fillRect(X(ta0), bas(hi), Math.max(1, X(ta1) - X(ta0)), Math.max(1, y0 + hh - bas(hi)));
        }
      } else {   // autres formes : la courbe, échantillonnée au pixel (remplie sous la courbe pour le niveau)
        c.beginPath();
        c.moveTo(xa, y0 + hh);
        for (let x = xa; x <= xb; x += 1) {
          const t = T(x), cyc = Z.cycles(pe, t, tempoA(t)) + (d.ph || 0) / 256;
          c.lineTo(x, bas(lo + (hi - lo) * Z.forme(d.f || 0, d.r ?? 128, cyc, 0)));
        }
        c.lineTo(xb, y0 + hh);
        if (niv) { c.fillStyle = "#3a6a9acc"; c.fill(); }
        c.strokeStyle = plein; c.stroke();
      }
      if (niv) {
        c.fillStyle = section ? "#ffb02e80" : "#ffb02e"; c.fillRect(xa, y0, xb - xa, 2);   // repère : une oscillation
        if (xb - xa > 60) {
          c.fillStyle = "#ffd78a"; c.font = "10px system-ui"; c.textBaseline = "middle";
          c.fillText("∿ " + ((CAT.formes[d.f || 0] || {}).nom || "") + " " + dureeTexte(pe) + (d.f === 4 ? " · " + Math.round((d.r ?? 128) / 2.56) + " %" : ""), xa + 4, y0 + hh / 2);
        }
        if (X(o.t1) <= W) { c.fillStyle = "#ffb02e"; c.fillRect(X(o.t1) - 1, y0, 2, hh); }   // l'arrêt
      }
      if (o.arret && X(o.t1) <= W) {   // une oscillation à durée : poignée pour la raccourcir ou l'allonger
        c.fillStyle = "#ffd78a"; c.fillRect(X(o.t1) - 3, y0, 3, hh);
      }
    }
    c.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- frise : souris
  function ligneSous(y) { return LIGNES.find((L) => L.type !== "zone" && y >= L.y && y < L.y + L.h); }
  // ce qui est sous la souris : {type: "marque"|"section"|"pose", obj, m?, bord?}
  function touche(x, y) {
    const r = toucheTout(x, y);
    if (E.edition && r.type && !(r.type === "marque" && dEdition(r.obj))) return { L: r.L };
    return r;
  }
  function toucheTout(x, y) {
    const L = ligneSous(y);
    if (!L || x < GAUCHE) return { L };
    const t = T(x), tol = 4 * E.vue.mspx;
    if (L.type === "sections") {
      const S = E.mise.sections;
      for (let i = S.length - 1; i >= 0; i--) if (S[i].t <= t) return { L, type: "section", obj: S[i], prise: Math.abs(X(S[i].t) - x) < 7 };
      return { L };
    }
    if (L.type === "poses") {
      const rang = Math.floor((y - L.y - 1) / RANG_POSE);
      const it = POSES.items.filter((u) => u.rang === rang && x >= u.x1 - 4 && x <= u.x2).sort((a, b) => b.x1 - a.x1)[0];
      return it ? { L, type: "pose", obj: it.q, prise: true } : { L };
    }
    if (L.type === "tete") {
      let best = null, bd = tol;
      for (const h of E.mise.tete) { const d = Math.abs(h.t - t); if (d <= bd) { best = h; bd = d; } }
      return best ? { L, type: "tete", obj: best, prise: true } : { L };
    }
    if (L.type === "ecrans") {
      // un changement d'animation passe avant ses réglages posés au même instant ; dans le corps d'un bloc, un
      // clic choisit son animation
      let best = null, bd = tol;
      for (const e of E.mise.ecrans) { const d = Math.abs(e.t - t); if (d < bd || (d === bd && best && best.shader === undefined && e.shader !== undefined) || (d <= bd && !best)) { best = e; bd = d; } }
      const anim = E.mise.ecrans.filter((e) => e.shader !== undefined && Math.abs(e.t - t) <= tol).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
      if (anim) best = anim;
      if (best) return { L, type: "ecran", obj: best, prise: true };
      const bloc = E.mise.ecrans.filter((e) => e.shader !== undefined && e.t <= t).pop();
      return bloc ? { L, type: "ecran", obj: bloc, prise: false } : { L };
    }
    if (L.type !== "piste") return { L };
    if (L.ca === NIV && E.niveauRendu.has(L.s)) return { L };
    const p = E.P[L.s + "," + L.ca];
    // le bout d'une oscillation à durée (stroboscope…) : tirer pour la raccourcir ou l'allonger
    for (const o of oscillations(p)) if (o.arret && o.src && Math.abs(X(o.t1) - x) < 5)
      return { L, type: o.src.type, obj: o.src.obj, bord: "pendant", osc: o };
    // réglages d'abord (petits, dessus)
    let best = null, bd = tol;
    for (let i = Math.max(0, bas(p.reglages, t - tol)); i < p.reglages.length && p.reglages[i].t <= t + tol; i++) {
      const m = p.reglages[i], d = Math.abs(m.t - t);
      if (d <= bd && m._src.type !== "section") { best = m; bd = d; }
    }
    if (best) return { L, type: best._src.type, obj: best._src.obj, m: best, prise: true };
    const B = p.blocs;
    const k = bas(B, t + 0.001) - 1;
    if (k >= 0) {
      const b = B[k];
      if (b.m._src.type === "section") return { L, type: "section", obj: b.m._src.obj, m: b.m, fond: true };
      // bord droit du fondu : tirer pour changer la durée
      const fin = b.t + (b.m.de || 0) + (b.m.du || 0);
      const bord = b.m._src.type === "marque" && Math.abs(X(fin) - x) < 5 && X(fin) - X(b.t) > 6 ? "duree" : null;
      return { L, type: b.m._src.type, obj: b.m._src.obj, m: b.m, bord, prise: Math.abs(X(b.t) - x) < 7 };
    }
    return { L };
  }

  frise.addEventListener("contextmenu", (ev) => ev.preventDefault());
  frise.addEventListener("mousedown", (ev) => {
    $("menu").style.display = "none";
    const r = frise.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
    if (DEFIL.maxi > 0 && x >= W - BARRE && y >= HAUT) { E.presse = { mode: "defil", y0: y, d0: E.defil }; return; }
    const hit = touche(x, y), L = hit.L;
    if (x < GAUCHE) {                                    // colonne des noms : choisir la piste, replier une zone
      const Zl = y >= HAUT ? LIGNES.find((l) => l.type === "zone" && y >= l.y && y < l.y + l.h) : null;
      if (Zl) {
        if (y < Zl.y + 20) {
          if (!Zl.replie && x >= GAUCHE - 22) { if (E.deplie.has(Zl.s)) E.deplie.delete(Zl.s); else E.deplie.add(Zl.s); }
          else if (E.replie.has(Zl.s)) E.replie.delete(Zl.s); else E.replie.add(Zl.s);
        }
        else if (L && L.type === "piste" && L.ca === NIV) {   // « niveau ⇄ » : le réglage ou le rendu réel de la zone
          if (E.niveauRendu.has(L.s)) E.niveauRendu.delete(L.s); else E.niveauRendu.add(L.s);
        }
        else if (L && L.type === "piste") E.cible = { s: L.s, ca: L.ca };
        else E.cible = { s: Zl.s, ca: 0 };
      }
      return;
    }
    if (L && L.type === "piste") E.cible = { s: L.s, ca: L.ca };
    if (ev.button === 2) {
      if (hit.type && hit.type !== "section" || (hit.type === "section" && !hit.fond)) { if (!E.sel.has(hit.obj.id)) choisit([hit.obj.id]); }
      return menuContexte(ev.clientX, ev.clientY, hit);
    }
    if (L && L.type === "regle") { E.presse = { mode: "lecture" }; placeTete(teteA(x, ev)); return; }
    if (hit.bord === "pendant" && ev.button === 0) {
      if (hit.type !== "marque") { choisit([hit.obj.id]); toast("Cette oscillation vient d'un preset : double-clic sur sa pose (ligne Presets) pour le modifier, puis tire ce bord.", true); return; }
      choisit([hit.obj.id]);
      E.presse = { mode: "pendant", obj: hit.obj, b0: MI.versTemps(E.g, hit.obj.t + (hit.obj.de || 0)) };
      return;
    }
    // la fin du fondu d'une marque choisie, sur cette piste : tirer pour changer sa durée (avant tout le reste)
    if (L && L.type === "piste" && !ev.shiftKey) {
      for (const id of E.sel) {
        const u = E.parId.get(id);
        if (!u || u.type !== "marque" || u.obj.ci !== L.ca || !(u.obj.so & (1 << L.s)) || !u.obj.du) continue;
        if (Math.abs(X(u.obj.t + (u.obj.de || 0) + u.obj.du) - x) < 5) { E.presse = { mode: "duree", obj: u.obj, x0: x, du0: u.obj.du }; return; }
      }
    }
    // on attrape une marque par son début (le bloc qui suit montre seulement qu'elle tient) ; dans le corps d'un
    // bloc : un clic la choisit, glisser trace un rectangle de sélection
    if (hit.type && !hit.fond && hit.prise) {
      const id = hit.obj.id;
      if (hit.type === "section" && E.focusDefaut) { E.focusDefaut = null; inspecteur(); }   // la section entière
      if (ev.shiftKey || ev.ctrlKey) choisit([id], true);
      else if (!E.sel.has(id)) choisit([id]);
      if (!E.sel.has(id)) return;
      if (hit.bord === "duree") { E.presse = { mode: "duree", obj: hit.obj, x0: x, du0: hit.obj.du || 0 }; return; }
      E.presse = { mode: "deplace", x0: x, ancre: hit.obj.t, copie: ev.altKey, origine: null, bouge: false };
      return;
    }
    E.presse = { mode: "rect", x0: x, y0: y, x1: x, y1: y, L, bouge: false, ajoute: ev.shiftKey || ev.ctrlKey, corps: hit.type && !hit.fond ? hit.obj.id : null,
      fond: hit.fond && L && L.type === "piste" ? { sec: hit.obj, s: L.s, ca: L.ca } : null };
  });
  window.addEventListener("mousemove", (ev) => {
    const r = frise.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
    const P = E.presse;
    if (!P) { bulle(ev, x, y); return; }
    $("bulle").style.display = "none";
    if (P.mode === "lecture") { placeTete(teteA(x, ev)); return; }
    if (P.mode === "defil") { E.defil = P.d0; defileZones((y - P.y0) * DEFIL.total / Math.max(1, DEFIL.place)); return; }
    if (P.mode === "rect") { P.x1 = x; P.y1 = y; P.bouge = P.bouge || Math.abs(x - P.x0) + Math.abs(y - P.y0) > 4; return; }
    if (P.mode === "pendant") {
      const o = P.obj, b = MI.versTemps(E.g, aim(T(x))) - P.b0;
      modifie(() => (o.pendant = Math.max(0.25, +b.toFixed(4))), "pendant" + o.id, true);
      inspecteur();
      return;
    }
    if (P.mode === "duree") {
      const o = P.obj;
      const fin = aim(o.t + (o.de || 0) + P.du0 + (x - P.x0) * E.vue.mspx);
      modifie(() => (o.du = Math.max(0, Math.min(65535, fin - o.t - (o.de || 0)))), "duree" + o.id, true);
      inspecteur();
      return;
    }
    if (P.mode === "deplace") {
      if (!P.bouge && Math.abs(x - P.x0) < 3) return;
      const objs = [...E.sel].map((id) => E.parId.get(id)).filter(Boolean).map((u) => u.obj);
      if (!P.bouge) {
        P.bouge = true;
        if (P.copie) {                                   // Alt : on déplace une copie, l'original reste
          const ids = [];
          modifie(() => {
            for (const id of E.sel) {
              const u = E.parId.get(id);
              if (!u || u.type === "section") continue;
              const n = { ...clone(u.obj), id: MI.id({ marque: "m", pose: "q", tete: "h", ecran: "e" }[u.type] || "q") };
              ({ marque: E.mise.marques, pose: E.mise.poses, tete: E.mise.tete, ecran: E.mise.ecrans }[u.type] || E.mise.poses).push(n); ids.push(n.id);
            }
          }, null, true);
          E.sel = new Set(ids);
        } else modifie(() => {}, null, true);
        P.origine = new Map([...E.sel].map((id) => [id, E.parId.get(id) ? E.parId.get(id).obj.t : 0]));
      }
      const dt = aim(P.ancre + (x - P.x0) * E.vue.mspx) - P.ancre;
      for (const id of E.sel) {
        const u = E.parId.get(id);
        if (!u) continue;
        if (u.type === "section" && P.origine.get(id) === 0 && E.mise.sections[0] === u.obj) continue;   // la première reste à 0
        u.obj.t = Math.max(0, P.origine.get(id) + dt);
      }
      void objs;
      recompile();
    }
  });
  window.addEventListener("mouseup", (ev) => {
    const P = E.presse;
    E.presse = null; E.guide = null;
    if (!P) return;
    if (P.mode === "rect") {
      if (!P.bouge) {                                    // un simple clic : la tête de lecture, et la marque du bloc cliqué
        placeTete(teteA(P.x0, ev));
        const proche = !P.corps && P.L && (P.L.type === "tete" || P.L.type === "piste" || P.L.type === "ecrans") ? plusProche(P.L, T(P.x0)) : null;
        if (P.corps) choisit([P.corps], P.ajoute);
        else if (proche) choisit([proche], P.ajoute);
        else if (P.fond && !P.ajoute) ouvreDefaut(P.fond);
        else { if (!P.ajoute) E.sel.clear(); inspecteur(); }
        return;
      }
      const ta = T(Math.min(P.x0, P.x1)), tb = T(Math.max(P.x0, P.x1)), ya = Math.min(P.y0, P.y1), yb = Math.max(P.y0, P.y1);
      const ids = new Set();
      for (const L of LIGNES) {
        if (L.y + L.h < ya || L.y > yb) continue;
        if ((L.type === "piste" || L.type === "zone") && L.y + L.h <= HAUT) continue;   // défilée sous l'en-tête : cachée
        if (L.type === "piste") {
          const p = E.P[L.s + "," + L.ca];
          for (const m of [...p.reglages, ...p.blocs.map((b) => b.m)]) if (m.t >= ta && m.t <= tb && m._src.type !== "section") ids.add(m._src.obj.id);
        } else if (L.type === "poses") for (const q of E.mise.poses) { if (q.t >= ta && q.t <= tb) ids.add(q.id); }
        else if (L.type === "sections") for (const s of E.mise.sections) { if (s.t >= ta && s.t <= tb) ids.add(s.id); }
        else if (L.type === "tete") for (const x of E.mise.tete) { if (x.t >= ta && x.t <= tb) ids.add(x.id); }
        else if (L.type === "ecrans") for (const x of E.mise.ecrans) { if (x.t >= ta && x.t <= tb) ids.add(x.id); }
      }
      choisit([...ids], P.ajoute);
      return;
    }
    if (P.mode === "deplace" && P.bouge) { apresModif(); return; }
    if (P.mode === "duree" || P.mode === "pendant") { apresModif(); }
  });
  frise.addEventListener("dblclick", (ev) => {
    const r = frise.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
    const hit = touche(x, y), L = hit.L;
    if (!L || x < GAUCHE) return;
    if (L.type === "sections" && !hit.type) return nouvelleSection(T(x));
    if (L.type === "sections") { nouvelleSection(T(x)); return; }
    if (L.type === "poses") return hit.type === "pose" ? ouvrePreset(hit.obj) : posePreset(T(x));
    // outil sélection : un double-clic choisit (la marque la plus proche sur la ligne), il ne pose jamais rien
    if (E.effet == null && (L.type === "tete" || L.type === "ecrans" || L.type === "piste")) {
      if (hit.type && !hit.fond) return choisit([hit.obj.id]);
      const proche = plusProche(L, T(x));
      if (proche) return choisit([proche]);
      if (hit.fond && L.type === "piste") return ouvreDefaut({ sec: hit.obj, s: L.s, ca: L.ca });
      return toast("Outil sélection : rien à choisir ici. Pour poser, choisis un effet à gauche (ou clic droit).");
    }
    if (L.type === "tete") {
      if (hit.type === "tete") return choisit([hit.obj.id]);
      return nouvelleTete(T(x));
    }
    if (L.type === "ecrans") {
      if (hit.type === "ecran" && hit.prise) return choisit([hit.obj.id]);   // sur une entrée : la choisir ; ailleurs : en poser une
      return nouvelEcran(T(x));
    }
    // sur le début d'une marque : la choisir ; ailleurs (même au milieu d'un bloc, qu'elle coupe) : en poser une
    if (L.type === "piste") {
      if (hit.m && !hit.fond && Math.abs(X(hit.m.t) - x) < 6) return choisit([hit.obj.id]);
      return poseEffet(T(x), L.s, L.ca);
    }
  });
  // un bloc pâle (réglage par défaut d'une section) : ouvrir la section et y montrer le réglage de ce calque
  function ouvreDefaut(f) {
    if (E.edition) return;
    E.focusDefaut = { sec: f.sec.id, s: f.s, ca: f.ca };
    E.gardeFocus = true; choisit([f.sec.id]); E.gardeFocus = false;
  }
  function nouvelleTete(t) {
    if (bloqueEdition()) return;
    const tt = aim(t), avant = [...E.mise.tete].reverse().find((h) => h.p === "face" && h.t <= tt);
    const n = { id: MI.id("h"), t: tt, p: "face", v: avant && avant.v != null ? avant.v : 0 };
    modifie(() => E.mise.tete.push(n));
    choisit([n.id]);
  }
  function nouvelEcran(t) {
    if (E.rave) { toast("Dans une scène rave, les écrans viennent de la scène (panneau « Scène rave »).", true); return; }
    if (bloqueEdition()) return;
    const tt = aim(t), et = Ecrans.etat(E.spEcrans, tt);
    const noms = Object.keys((Ecrans.catalogue || {}).animations || {});
    // pas d'animation encore : la marque en pose une ; sinon une marque vide, à cocher dans l'inspecteur
    const n = et.shader ? { id: MI.id("e"), t: tt } : { id: MI.id("e"), t: tt, shader: noms.includes("absolute_solver") ? "absolute_solver" : noms[0] || "" };
    modifie(() => E.mise.ecrans.push(n));
    choisit([n.id]);
  }
  // la marque (ou l'entrée) de cette ligne la plus proche de t, à 12 px au plus
  function plusProche(L, t) {
    const lim = 12 * E.vue.mspx;
    let best = null, bd = lim;
    const voit = (o, tt) => { const d = Math.abs(tt - t); if (d <= bd) { best = o.id; bd = d; } };
    if (L.type === "tete") for (const x of E.mise.tete) voit(x, x.t);
    else if (L.type === "ecrans") for (const x of E.mise.ecrans) voit(x, x.t);
    else if (L.type === "piste") {
      const p = E.P[L.s + "," + L.ca];
      for (const m of [...p.reglages, ...p.blocs.map((b) => b.m)]) if (m._src.type === "marque") voit(m._src.obj, m.t);
    }
    return best;
  }

  frise.addEventListener("dragover", (ev) => ev.preventDefault());
  frise.addEventListener("drop", (ev) => {
    ev.preventDefault();
    const r = frise.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
    const L = ligneSous(y);
    const pid = ev.dataTransfer.getData("text/preset");
    if (pid) return posePreset(T(x), pid);
    const ef = ev.dataTransfer.getData("text/effet");
    if (ef !== "" && L && L.type === "piste") poseEffet(T(x), L.s, L.ca === NIV ? 0 : L.ca, +ef);
    else if (ef !== "") toast("Pose l'effet sur une piste de zone.", true);
  });
  frise.addEventListener("wheel", (ev) => {
    ev.preventDefault();
    const r = frise.getBoundingClientRect(), x = ev.clientX - r.left;
    const n = Math.sign(ev.deltaY) * Math.max(1, Math.round(Math.abs(ev.deltaY) / 100));
    // molette sur les noms des zones (ou Alt + molette, ou sur la barre) : faire défiler les zones
    if ((x < GAUCHE || x >= W - BARRE || ev.altKey) && ev.clientY - r.top >= HAUT) { defileZones(n * 40); return; }
    if (ev.ctrlKey || ev.metaKey) {
      const tm = T(Math.max(x, GAUCHE));
      E.vue.mspx = Math.max(0.5, Math.min(400, E.vue.mspx * Math.pow(1.18, n)));
      E.vue.t0 = tm - (Math.max(x, GAUCHE) - GAUCHE) * E.vue.mspx;
    } else if (ev.shiftKey) {
      E.vue.t0 += n * 80 * E.vue.mspx;
    } else {
      const div = aimant() || 4;
      placeTete(MI.versMs(E.g, Math.round(MI.versTemps(E.g, E.t) * div + n) / div));
      E.suivre = true;
    }
  }, { passive: false });

  function bulle(ev, x, y) {
    const b = $("bulle");
    const hit = x >= GAUCHE ? touche(x, y) : {};
    if (!hit.m && hit.type !== "pose" && hit.type !== "section" && hit.type !== "tete" && hit.type !== "ecran") { b.style.display = "none"; frise.style.cursor = "default"; return; }
    const L = hit.L;
    const surFin = L && L.type === "piste" && [...E.sel].some((id) => { const u = E.parId.get(id); return u && u.type === "marque" && u.obj.du && u.obj.ci === L.ca && (u.obj.so & (1 << L.s)) && Math.abs(X(u.obj.t + (u.obj.de || 0) + u.obj.du) - x) < 5; });
    if (surFin) { frise.style.cursor = "ew-resize"; b.style.display = "none"; return; }
    frise.style.cursor = hit.bord === "duree" || hit.bord === "pendant" ? "ew-resize" : hit.prise && !hit.fond ? "grab" : "default";
    let txt = "";
    if (hit.m) {
      const m = hit.m;
      const enCours = EFF[effetEnCours(hit.L.s, hit.L.ca, m.t)];
      const genre = m.ci === NIV ? "Marque de niveau : " + [m.i !== undefined ? Math.round(m.i / 2.55) + " %" : "",
        m.mod && m.mod.some((d) => d.c === MOD_I) ? "oscille ∿ (" + (CAT.formes[m.mod.find((d) => d.c === MOD_I).f] || {}).nom + ")" : "",
        m.fin && m.fin.includes(MOD_I) ? "arrête l'oscillation" : ""].filter(Boolean).join(", ")
        : m.br === 0 ? "Marque d'effet : vider le calque"
        : m.br !== undefined ? `Marque d'effet : ${EFF[m.br] ? EFF[m.br].nom : "#" + m.br} (tient jusqu'à la suivante)`
        : `Marque de réglage${enCours ? " du " + enCours.nom : ""}`;
      txt = `${genre} · ${fmt(m.t)} · ${mesureA(m.t)}`;
      if (hit.L.ca !== NIV && reglageVide(m, hit.L.s)) txt += " · ⚠ calque vide : ce réglage n'allume rien";
      if (m.A) txt += ` · A #${m.A}`;
      if (m.B) txt += ` · B #${m.B}`;
      if (m.re) txt += " · " + Object.entries(m.re).map(([k, v]) => { const e = EFF[m.br ?? effetEnCours(hit.L.s, hit.L.ca, m.t)]; const p = e && e.params.find((q) => q.n === +k); return (p ? p.titre : "p" + k) + " " + v; }).join(", ");
      if (m.du) txt += ` · fondu ${m.du} ms ${CAT.courbes[m.cb & 15]}`;
      if (hit.type === "section") txt += ` · (section « ${hit.obj.nom} »)`;
      if (hit.type === "pose") txt += " · (preset)";
    } else if (hit.type === "tete") txt = `${fmt(hit.obj.t)} · tête : ${texteTete(hit.obj)}`;
    else if (hit.type === "ecran") txt = `${fmt(hit.obj.t)} · écrans : ${texteEcran(hit.obj)}`;
    else if (hit.type === "section") txt = `${hit.obj.nom} · ${hit.obj.mode} · ${fmt(hit.obj.t)}`;
    else if (hit.type === "pose") { const p = E.mise.presets.find((q) => q.id === hit.obj.preset); txt = `preset ${p ? p.nom : "?"} · ${fmt(hit.obj.t)}`; }
    b.textContent = txt; b.style.display = "";
    b.style.left = Math.min(ev.clientX + 14, innerWidth - 330) + "px"; b.style.top = (ev.clientY - 30) + "px";
  }

  function menuContexte(cx, cy, hit) {
    const el = $("menu");
    el.innerHTML = "";
    const item = (txt, fn) => el.append(h("div", { onclick: () => { el.style.display = "none"; fn(); } }, txt));
    const t = T(cx - frise.getBoundingClientRect().left);
    if (hit.type === "marque" || hit.type === "pose") {
      item("Dupliquer (Ctrl+D)", duplique);
      item("Copier (Ctrl+C)", copie);
      if (hit.type === "marque") { item("Copie miroir", miroirSel); item("Créer un preset", creePresetSel); }
      if (hit.type === "pose") {
        item("Modifier le preset", () => ouvrePreset(hit.obj));
        item(hit.m && hit.m._src && hit.m._src.i !== undefined ? "Montrer cet effet dans les presets" : "Montrer dans les presets",
          () => montreDansArbre(hit.obj.preset, hit.m && hit.m._src ? hit.m._src.i : undefined));
        item("Détacher", () => detachePose(hit.obj));
      }
      item("Aligner sur l'aimant", () => modifie(() => { for (const id of E.sel) { const u = E.parId.get(id); if (u && u.type !== "section") u.obj.t = aim(u.obj.t); } }));
      el.append(h("div", { class: "sep" }));
      item("Supprimer (Suppr)", supprimeSel);
    } else {
      if (hit.L && hit.L.type === "piste" && E.effet != null) item(`Poser « ${EFF[E.effet] ? EFF[E.effet].nom : E.effet} » ici`, () => poseEffet(t, hit.L.s, hit.L.ca));
      if (hit.L && hit.L.type === "tete") item("Nouvelle entrée Tête ici", () => nouvelleTete(t));
      if (hit.L && hit.L.type === "ecrans") item("Nouvelle entrée Écrans ici", () => nouvelEcran(t));
      if (pressePapier) item("Coller ici (Ctrl+V)", () => colle(t));
      if (E.presetChoisi) item("Poser le preset choisi ici", () => posePreset(t));
      item("Nouvelle section ici", () => nouvelleSection(t));
      if (hit.type === "section") { el.append(h("div", { class: "sep" })); item(`Régler la section « ${hit.obj.nom} »`, () => choisit([hit.obj.id])); }
    }
    el.style.display = ""; el.style.left = Math.min(cx, innerWidth - 210) + "px"; el.style.top = Math.min(cy, innerHeight - el.offsetHeight - 8) + "px";
  }
  document.addEventListener("mousedown", (ev) => { if (!$("menu").contains(ev.target) && ev.target !== frise) $("menu").style.display = "none"; });

  // ---------------------------------------------------------------- lecture
  // un clic place la tête de lecture sur l'aimant (Alt : au pixel près)
  const teteA = (x, ev) => (ev && ev.altKey ? T(x) : aim(T(x), true));
  function placeTete(t) {
    E.t = Math.max(0, Math.min(E.duree, t));
    if (E.rave) { Metro.place(E.t); return; }
    if (Math.abs(video.currentTime * 1000 - E.t) > 30) video.currentTime = E.t / 1000;
  }
  // (2026-12-19) la lecture d'une scène rave : un métronome Web Audio, sans fichier. L'heure d'un élément média avance
  // par à-coups (Firefox surtout) et un retour au début y coupe le son : la boucle perdait le tempo à chaque tour. Ici
  // les clics sont planifiés à l'échantillon près sur l'horloge audio, et l'heure de la frise en découle, repliée sur
  // la boucle.
  const Metro = {
    ctx: null, joue: false, a: null, prochain: 0, k: 0, prevus: [], cle: "",
    bl() { return ligne(1000).bl; },
    L() { return E.mise._mesures * 4 * this.bl(); },
    brut() { return this.a.t + (this.ctx.currentTime - this.a.c) * 1000; },
    t() { const r = this.brut(), L = this.L(); return r < 1000 ? r : 1000 + ((r - 1000) % L); },
    demarre(t) {
      this.ctx = this.ctx || new (window.AudioContext || window.webkitAudioContext)();
      this.ctx.resume();
      this.joue = true; this.place(t, 0.05);
      clearInterval(this.k); this.k = setInterval(() => this.planifie(), 25);
      $("lecture").textContent = "⏸";
    },
    arrete() {
      if (!this.joue) return;
      E.t = this.t(); this.joue = false; clearInterval(this.k); this.annule();
      $("lecture").textContent = "▶";
    },
    place(t, avance = 0) {             // repart de t (tête placée, tempo ou longueur changés)
      if (!this.joue) return;
      this.annule();                    // les clics déjà prévus d'après l'ancien point de départ
      this.cle = this.bl() + "/" + this.L();
      this.a = { c: this.ctx.currentTime + avance, t };
      this.prochain = Math.ceil((t - 1000) / this.bl() - 1e-6);
      this.planifie();
    },
    annule() {
      const now = this.ctx ? this.ctx.currentTime : 0;
      for (const p of this.prevus) if (p.quand > now) { try { p.o.stop(); } catch (e) { /* déjà fini */ } }
      this.prevus = [];
    },
    // après un recalcul de la boucle : on ne repart que si le tempo ou la longueur ont changé
    suit() { if (this.joue && this.cle !== this.bl() + "/" + this.L()) this.place(this.t()); },
    planifie() {                        // les clics des 150 prochaines ms (temps 1 de chaque mesure plus aigu)
      const bl = this.bl(), fin = this.brut() + 150, now = this.ctx.currentTime;
      this.prevus = this.prevus.filter((p) => p.quand > now - 1);
      for (; 1000 + this.prochain * bl <= fin; this.prochain++) {
        if (this.prochain < 0) continue;
        const quand = this.a.c + (1000 + this.prochain * bl - this.a.t) / 1000;
        if (quand < this.ctx.currentTime - 0.005) continue;
        const o = this.ctx.createOscillator(), g = this.ctx.createGain();
        o.frequency.value = this.prochain % 4 === 0 ? 1760 : 880;
        const v = video.muted ? 0 : 0.5 * video.volume;
        g.gain.setValueAtTime(v, quand); g.gain.setValueAtTime(0, quand + 0.03);
        o.connect(g).connect(this.ctx.destination); o.start(quand); o.stop(quand + 0.04);
        this.prevus.push({ o, quand });
      }
    },
  };
  function basculeLecture() {
    if (E.rave) { if (Metro.joue) Metro.arrete(); else { if (!video.paused) video.pause(); Metro.demarre(E.t); E.suivre = true; } return; }
    if (video.paused) { video.currentTime = E.t / 1000; video.play().catch(() => {}); E.suivre = true; }
    else video.pause();
  }
  video.onplay = () => { boucle.horloge = null; $("lecture").textContent = "⏸"; };
  video.onseeked = () => { boucle.horloge = null; };
  video.onpause = () => ($("lecture").textContent = "▶");
  $("lecture").onclick = basculeLecture;
  $("volume").value = localStorage.getItem("v2volume") ?? 15;
  const volume = () => { video.volume = +$("volume").value / 100; localStorage.setItem("v2volume", $("volume").value); };
  $("volume").oninput = volume; volume();

  // le moteur rend en linéaire 0..1 (comme l'ESP32 avant l'octet envoyé aux LEDs) ; les vues attendent 0..255
  const image = [];
  for (let s = 0; s < 5; s++) image[BANDE[s]] = Array.from({ length: Z.LEDS[s] }, () => [0, 0, 0]);
  function dessineVue(now) {
    const img = E.lecteur.image(E.t, tempoA(E.t));
    for (let s = 0; s < 5; s++) {
      const b = image[BANDE[s]], d = Z.DEBUT[s];
      for (let i = 0; i < b.length; i++) { const v = img[d + i], o = b[i]; o[0] = v[0] * 255; o[1] = v[1] * 255; o[2] = v[2] * 255; }
    }
    const vis = imageVisage(E.t), k = 0.6;
    if (E.mode3d) {
      Tete3D.sourceEcrans && Tete3D.sourceEcrans(sourceEcrans());
      image.forEach((c, id) => Tete3D.remplit("b" + id, c, 1));
      Tete3D.remplit("panneau_droit", vis ? vis[0] : [], k);
      Tete3D.remplit("panneau_gauche", vis ? vis[1] : [], k);
      Tete3D.dessine();
    } else Plat.dessine($("plat").getContext("2d"), image, vis, k, sourceEcrans());
    void now;
  }
  // ce que montrent les écrans : la vidéo du morceau (sur le Pi, mpv la passe sur les écrans) ; pour un son seul,
  // l'animation de la piste écrans et ses transitions (la toile WebGL), montrée aussi en haut à gauche
  function sourceEcrans() {
    const estVideo = video.videoWidth > 0;
    if (estVideo || !Ecrans.actif) { $("video").style.display = ""; $("ecranGlobal").style.display = "none"; return video; }
    const et = Ecrans.etat(E.spEcrans, E.t), a = et.shader && Ecrans.catalogue.animations[et.shader];
    if (a && a.audio) Ecrans.ecoute(video);
    const r = Ecrans.dessine(E.t, et);
    $("video").style.display = "none"; $("ecranGlobal").style.display = "";
    const info = $("ecranInfo");
    if (info) info.textContent = !r ? "écrans : rien" : r.transition ? `${nomAnim(r.shader)} · ${r.transition} ${Math.round(r.alpha * 100)} %` : nomAnim(r.shader);
    return Ecrans.toile;
  }
  // mettre l'éditeur à jour sur le proto (proto_bandeau.js : tête, firmware, écrans ; le bandeau suit et propose
  // de recharger la page, le brouillon est gardé)
  $("synchro").onclick = async () => {
    const b = $("synchro"); b.disabled = true; b.textContent = "⟳ …";
    const r = await window.ProtoBandeau.synchronise(false);
    if (r) { await Ecrans.recharge(); b.title = b.title.replace(/\n.*$/s, "") + "\ndernière : " + r.quand; }
    b.disabled = false; b.textContent = "⟳ proto";
  };
  let derniereSec = null;
  // ---------------------------------------------------------------- barre de défilement (tout le morceau)
  const defile = $("defile"), pouce = $("pouce"), repereLecture = h("div", { class: "repere" });
  defile.append(repereLecture);
  function majDefile() {
    const L = defile.clientWidth, d = Math.max(1, E.duree), vu = (W - GAUCHE) * E.vue.mspx;
    const x = Math.max(0, Math.min(L, (E.vue.t0 / d) * L)), w = Math.max(14, Math.min(L, (vu / d) * L));
    pouce.style.left = Math.min(x, L - w) + "px"; pouce.style.width = w + "px";
    repereLecture.style.left = Math.round((E.t / d) * L) + "px";
  }
  pouce.addEventListener("mousedown", (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    const x0 = ev.clientX, t00 = E.vue.t0, ech = E.duree / defile.clientWidth;
    pouce.classList.add("tire"); E.suivre = false;
    const bouge = (e) => { E.vue.t0 = Math.max(-500, Math.min(E.duree, t00 + (e.clientX - x0) * ech)); };
    const fin = () => { pouce.classList.remove("tire"); removeEventListener("mousemove", bouge); removeEventListener("mouseup", fin); };
    addEventListener("mousemove", bouge); addEventListener("mouseup", fin);
  });
  defile.addEventListener("mousedown", (ev) => {                 // un clic ailleurs sur la barre : y centrer la vue
    if (ev.target === pouce) return;
    const r = defile.getBoundingClientRect(), t = ((ev.clientX - r.left) / r.width) * E.duree;
    E.vue.t0 = t - (W - GAUCHE) * E.vue.mspx / 2; E.suivre = false;
  });
  function boucle(now) {
    if (E.mise) {
      if (E.rave && Metro.joue) {
        E.t = Metro.t();
        if (E.edition && E.edition.boucle) {
          const bo = bornesEdition(), marge = ligne(bo.debut).bl;
          if (E.t > bo.fin + marge) placeTete(bo.debut);
        }
        if (E.suivre) {
          const x = X(E.t);
          if (x > W - 80 || x < GAUCHE) E.vue.t0 = E.t - (W - GAUCHE) * 0.15 * E.vue.mspx;
        }
      } else if (!video.paused) {
        // (2026-12-05) l'heure de la vidéo avance par à-coups (souvent une image vidéo : 1/24 s) : l'aperçu tient sa
        // propre horloge, fluide, recalée sur la vidéo quand elle s'en écarte de plus de 60 ms. Sans ça, un éclair de
        // stroboscope (~18 ms) tombait une fois sur deux entre deux heures, et le résultat dépendait du départ.
        const vt = video.currentTime * 1000, H0 = boucle.horloge;
        const prevu = H0 ? H0.t + (now - H0.n) * video.playbackRate : NaN;
        if (!H0 || !(Math.abs(vt - prevu) <= 60)) boucle.horloge = { t: vt, n: now };
        E.t = boucle.horloge.t + (now - boucle.horloge.n) * video.playbackRate;
        if (E.edition && E.edition.boucle) {
          const bo = bornesEdition(), marge = ligne(bo.debut).bl;
          if (E.t > bo.fin + marge) { placeTete(bo.debut); boucle.horloge = null; }
        }
        if (E.suivre) {
          const x = X(E.t);
          if (x > W - 80 || x < GAUCHE) E.vue.t0 = E.t - (W - GAUCHE) * 0.15 * E.vue.mspx;
        }
      }
      try { dessineVue(now); } catch (e) { if (!boucle.err) { boucle.err = 1; console.error(e); toast("Aperçu : " + e.message, true); } }
      dessineFrise();
      majDefile();
      const l = ligne(E.t), b = MI.versTemps(E.g, E.t);
      $("temps").textContent = fmt(E.t);
      $("mesure").textContent = `mes. ${mesureA(E.t)} · ${(60000 / l.bl).toFixed(1)} BPM`;
      const s = sectionA(E.t);
      if (s !== derniereSec && !E.sel.size) { derniereSec = s; inspecteur(); }
    }
    requestAnimationFrame(boucle);
  }

  // ---------------------------------------------------------------- clavier et boutons
  document.addEventListener("keydown", (ev) => {
    const tag = ev.target.tagName;
    if (tag === "INPUT" && ev.target.type !== "range" && ev.target.type !== "checkbox" || tag === "SELECT" || tag === "TEXTAREA") {
      if (ev.key === "Escape") ev.target.blur();
      return;
    }
    const ctrl = ev.ctrlKey || ev.metaKey, k = ev.key.toLowerCase();
    let fait = true;
    if (k === " ") basculeLecture();
    else if (ctrl && k === "z" && !ev.shiftKey) annule();
    else if (ctrl && (k === "y" || (k === "z" && ev.shiftKey))) refait();
    else if (ctrl && k === "s") enregistre();
    else if (ctrl && k === "c") copie();
    else if (ctrl && k === "v") colle(E.t);
    else if (ctrl && k === "d") duplique();
    else if (ctrl && k === "a") choisit(E.mise.marques.map((m) => m.id));
    else if (k === "delete" || k === "backspace") supprimeSel();
    else if (k === "escape") { E.sel.clear(); inspecteur(); $("aidebox").style.display = "none"; if (E.effet != null) outil(null); }
    else if ((k === "arrowleft" || k === "arrowright") && ev.altKey) decale(k === "arrowright" ? 1 : -1);
    else if (k === "arrowleft" || k === "arrowright") {
      const l = ligne(E.t), pas = ev.shiftKey ? l.mesure : 1, sens = k === "arrowright" ? 1 : -1;
      placeTete(MI.versMs(E.g, Math.round(MI.versTemps(E.g, E.t)) + sens * pas)); E.suivre = true;
      const x = X(E.t); if (x > W - 40 || x < GAUCHE) E.vue.t0 = E.t - (W - GAUCHE) * 0.3 * E.vue.mspx;
    }
    else if (k === "m" && !ctrl) poseEffet(E.t, E.cible.s, E.cible.ca);
    else if (k === "s" && !ctrl) nouvelleSection(E.t);
    else if (k === "p" && !ctrl) posePreset(E.t);
    else if (k === "f" && !ctrl) { E.suivre = !E.suivre; toast(E.suivre ? "La frise suit la lecture" : "La frise ne suit plus la lecture"); }
    else if (k === "home") { placeTete(0); E.vue.t0 = -500; }
    else if (k === "?") $("aidebox").style.display = $("aidebox").style.display === "none" ? "" : "none";
    else fait = false;
    if (fait) ev.preventDefault();
  });
  $("annuler").onclick = annule; $("refaire").onclick = refait;
  $("enregistrer").onclick = enregistre; $("envoyer").onclick = envoie; $("revenir").onclick = revient;
  $("aide").onclick = () => ($("aidebox").style.display = $("aidebox").style.display === "none" ? "" : "none");
  $("aidebox").onclick = () => ($("aidebox").style.display = "none");
  const choisitMode = (m3) => {
    E.mode3d = m3;
    $("vue3d").style.display = m3 ? "" : "none"; $("plat").style.display = m3 ? "none" : "";
    $("mode3d").classList.toggle("actif", m3); $("modeplat").classList.toggle("actif", !m3);
  };
  $("mode3d").onclick = () => choisitMode(true); $("modeplat").onclick = () => choisitMode(false);
  // (2026-12-05) à plat par défaut ; le dernier choix est gardé ; ?vue=3d ou ?vue=plat pour forcer
  const vueDemandee = new URLSearchParams(location.search).get("vue") || localStorage.getItem("v2vue") || "plat";
  choisitMode(vueDemandee === "3d");
  $("mode3d").addEventListener("click", () => localStorage.setItem("v2vue", "3d"));
  $("modeplat").addEventListener("click", () => localStorage.setItem("v2vue", "plat"));
  // poignée : hauteur de la frise
  $("poignee").onmousedown = (ev) => {
    ev.preventDefault();
    const bouge = (e) => { const hpx = Math.max(160, Math.min(innerHeight - 200, innerHeight - e.clientY)); document.body.style.setProperty("--frise", hpx + "px"); localStorage.setItem("v2frise", hpx); };
    const fin = () => { removeEventListener("mousemove", bouge); removeEventListener("mouseup", fin); };
    addEventListener("mousemove", bouge); addEventListener("mouseup", fin);
  };
  if (localStorage.getItem("v2frise")) document.body.style.setProperty("--frise", localStorage.getItem("v2frise") + "px");
  // pour les essais automatiques (v2/autotest.js) et la console
  window.E2API = { pourFichier, detacheDefaut, attacheSection, sortDuPreset, metDansPreset, poseEffet, nouvelleSection, creePresetSel, choisit, modifie, annule, refait, ouvrePreset, modifiePreset, fermePreset,
                   detachePose, duplique, copie, colle, propositionOsu, supprimeSel, miroirSel, posePreset, decale, inspecteur,
                   X, T, lignes: () => LIGNES, poses: () => POSES, RANG_POSE, dispose: disposition, recompile, enregistre, rendu: () => RENDU, dessine: () => dessineFrise() };
  // une erreur se voit dans la page (une seule fois par message), pas seulement dans la console
  const vues = new Set();
  window.addEventListener("error", (ev) => { const m = ev.message + " (" + (ev.filename || "").split("/").pop() + ":" + ev.lineno + ")"; if (!vues.has(m)) { vues.add(m); toast("Erreur : " + m, true); } });
  // pas d'alerte en quittant la page : rien n'est perdu, le brouillon est repris au retour
  window.addEventListener("DOMContentLoaded", () => init().catch((e) => { console.error(e); toast("Erreur au chargement : " + e.message, true); }));
})();
