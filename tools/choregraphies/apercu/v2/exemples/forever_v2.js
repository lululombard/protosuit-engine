// FOREVER écrit directement au format v2 (2026-12-03) : un exemple de ce qu'on fait avec les sections, les presets
// liés et les calques, à partir de la beatmap (les notes) et de direction.json (les intentions :
// couleurs, visages, ambiances, les trois « FOREVER »).
//   node apercu/v2/exemples/forever_v2.js <morceau.json de /api/morceau/forever> <sortie.json> [--ecrans]
// La sortie est {mise, spectacle}, à enregistrer par POST /api/v2/enregistre/forever-v2.
// Avec --ecrans (2026-12-04) : la même chose plus une piste « écrans » (les shaders des deux écrans ronds, une
// animation par section, accordée à ses couleurs, et des éclats sur les claps), pour forever-mp3 (le son seul).
//
// Organisation des calques (la même partout, c'est ce qui rend les presets réutilisables) :
//   calque 0 : l'ambiance de la section (« code », couleurs A / B, intensité = le niveau de fond de la zone)
//   calque 1 : les coupures (2026-12-04 : « alternance » blanc / noir en mélange « multiplie » : des blocs qui
//              S'ÉTEIGNENT, jamais de blanc ; l'ancien filtre glitch faisait toujours des tranches blanches, ce qui
//              fait mal aux yeux), intensité 0 au repos ; les spinners et la cassette la font monter
//   calque 2 : les coups (« code » de la couleur de la section, mélange « ajoute », intensité 0 au repos) : les
//              presets ne font que monter et redescendre son intensité, ils marchent donc dans toutes les sections
//   calque 3 : les motifs qui recouvrent tout (le motif des 5 notes, les FOREVER) ; dans les passages sombres et
//              ceux de Cyn, les glitches noirs (mêmes coupures, par rafales brèves, sur tout ce qui est dessous)
//   niveau   : 255, laissé aux fondus des sections
"use strict";
const fs = require("fs"), path = require("path");
// écrit au format du moteur LED v1, puis converti (leds2/convertit.js) et compilé au format v2 (2026-12-05)
const MI = require(path.join(__dirname, "..", "..", "..", "leds2", "mise_v1.js"));
const OSU = require(path.join(__dirname, "..", "..", "..", "leds2", "osu_v1.js"));
const CONV = require(path.join(__dirname, "..", "..", "..", "leds2", "convertit.js"));
const MI2 = require(path.join(__dirname, "..", "mise.js"));

const [, , entree, sortie] = process.argv;
const AVEC_ECRANS = process.argv.includes("--ecrans");
const M = JSON.parse(fs.readFileSync(entree));
const beatmap = M.beatmap;
const direction = M.direction.brut;

const ARCHE = 1, OG = 2, OD = 4, FG = 8, FD = 16, OREILLES = 6, FINS = 24, TOUTES = 31, NIV = 7;
const AUCUN = 0, CODE = 1, ALTERNANCE = 2, AJOUTE = 1, REMPLACE = 0, MULTIPLIE = 3, NOIR = "000000";
// les coupures : des blocs de LEDs qui s'éteignent (blanc = la couleur passe, noir = éteint), qui changent vite
const COUPE = (bloc = 8, periode = 70) => ({ ef: ALTERNANCE, A: "ffffff", B: NOIR, pa: { 0: bloc, 1: 0, 2: periode }, me: MULTIPLIE });
const LIN = 0, DOUCE = 1, ACCELERE = 2, RALENTIT = 3, OKLAB = 16, PERCUE = 32;
const FACE_CROIX = 8, FX_RBLUR = 9;
// Cyn : le doré du shader Absolute Solver (config.yaml, cynColor [1.0, 0.66, 0.12]) ; ses interventions (la tête en
// croix) prennent cette couleur, sur les bandes, dans le glitch et sur la tête
const OR = "ffa81f", OR_SOMBRE = "3a2200", PAL_CYN = [OR, "b06010", "ffc860"].join(",");

const tempo = beatmap.timing.filter((t) => t.uninh).map((t) => ({ t: t.t, bl: t.bl, mesure: t.meter || 4 }));
const g = MI.grille(tempo);
const bl = (t) => OSU.timingAt(beatmap.timing, t).bl;
const duree = 312000;
const id = MI.id;

// ------------------------------------------------------------------ les ambiances (une par style de direction.json)
// niveaux de fond du calque 0 : [arche, oreilles, fins] ; coup / clap : force des coups ; glitch : force du calque 1 ;
// fondu : entrée de la section, en temps
const AMB = {
  silence:            { fond: [0, 0, 0], coup: 0, clap: 0, fondu: 2 },
  montee:             { fond: [25, 0, 20], coup: 140, clap: 200, fondu: 1, monte: [25, 200] },
  groove:             { fond: [120, 0, 35], coup: 150, clap: 230, fondu: 1 },
  pause_respire:      { fond: [80, 0, 0], coup: 60, clap: 110, fondu: 4, respire: 0.35 },
  tambours_seuls:     { fond: [40, 0, 0], coup: 220, clap: 255, fondu: 1, tambours: true },
  voix_de_cyn:        { fond: [55, 0, 10], coup: 80, clap: 150, fondu: 2, glitch: 70, couleurs: [OR, OR_SOMBRE], face: FACE_CROIX, effet: 4, cyn: true },
  chuchotement_de_cyn:{ fond: [22, 0, 0], coup: 0, clap: 0, fondu: 0, glitch: 140, couleurs: [OR, OR_SOMBRE], face: FACE_CROIX, effet: 4, cyn: true },
  cassette:           { fond: [0, 0, 0], coup: 0, clap: 0, fondu: 0, cassette: true },
  sombre:             { fond: [90, 70, 35], coup: 120, clap: 200, fondu: 2, noirs: true },
  desespoir:          { fond: [70, 0, 20], coup: 110, clap: 170, fondu: 8, respire: 0.3 },
  kiai:               { fond: [200, 40, 90], coup: 200, clap: 255, fondu: 0, bascule: true },
  fondu:              { fond: [40, 0, 0], coup: 0, clap: 0, fondu: 8 },
};
function ambianceDe(s) {
  const st = [].concat(s.style || []);
  let a = s.mood === "dark" ? "sombre" : s.mood === "kiai" ? "kiai" : null;
  for (const x of st) if (AMB[x]) { a = a || x; if (x === "kicks_alternes") a = "kiai"; }
  if (st.includes("kicks_alternes")) a = "kiai";
  return { nom: a || "groove", ...AMB[a || "groove"], gd: st.includes("gauche_droite"), motif: st.includes("motif_leger") };
}

// ------------------------------------------------------------------ les presets (décalages en temps musicaux)
const presets = [];
const preset = (nom, couleur, marques) => { const p = { id: id("p"), nom, couleur, marques }; presets.push(p); return p; };
const retombe = (so, du = 420, ca = 2) => ({ dt: 0.03, so, ca, i: 0, du, cb: RALENTIT | PERCUE });
// un coup sur les fins (une note) : le calque des coups monte d'un coup puis retombe sur presque un temps
const P_COUP = preset("coup", "#4fa3ff", [{ dt: 0, so: FINS, ca: 2, i: 255 }, retombe(FINS)]);
// la même chose sur une seule fin (gauche) ; posé « en miroir » il tape à droite
const P_COUP_G = preset("coup gauche", "#46d1c8", [{ dt: 0, so: FG, ca: 2, i: 255 }, retombe(FG)]);
// un clap : un coup marqué, fins + oreilles, un peu d'arche
const P_CLAP = preset("clap", "#ff5050", [
  { dt: 0, so: FINS | OREILLES, ca: 2, i: 255 }, { dt: 0, so: ARCHE, ca: 2, i: 90 },
  retombe(FINS | OREILLES, 430), retombe(ARCHE, 430)]);
// un whistle hors motif : léger, sur une fin (alterné gauche / droite par le miroir)
const P_LEGER = preset("léger", "#a0e0ff", [{ dt: 0, so: FG, ca: 2, i: 140 }, retombe(FG, 240)]);
// un finish : le climax, tout s'allume et redescend sur deux temps
const P_CLIMAX = preset("climax", "#ffd23c", [{ dt: 0, so: TOUTES, ca: 2, i: 255 }, retombe(TOUTES, 960)]);
// le motif des 5 notes (choisi le 2026-12-03) : arche, fins, oreilles, arche (+ tête), noir, tout
const VIOLET = "a94eff";
const flash = (dt, so) => [{ dt, so, ca: 3, ef: CODE, A: VIOLET, B: VIOLET, pa: { 1: 0 }, me: REMPLACE, i: 255 },
  { dt: dt + 0.03, so, ca: 3, A: NOIR, B: NOIR, du: 410, cb: RALENTIT | OKLAB }];
const P_MOTIF = preset("motif 5 notes", "#e8e8ff", [
  ...flash(0, ARCHE), ...flash(1, FINS), ...flash(2, OREILLES), ...flash(3, ARCHE),
  { dt: 5, so: TOUTES, ca: 3, ef: CODE, A: VIOLET, B: VIOLET, pa: { 1: 0 }, me: REMPLACE, i: 255 },
  { dt: 5.03, so: TOUTES, ca: 3, ef: AUCUN, du: 465, cb: DOUCE | OKLAB }]);
// « FOREVER » chanté : un blanc qui s'ajoute à tout et s'efface (la tête passe en croix, piste de la tête)
const P_FOREVER = preset("FOREVER", "#ffffff", [
  { dt: 0, so: TOUTES, ca: 3, ef: CODE, A: "ffffff", B: "ffffff", pa: { 1: 0 }, me: AJOUTE, i: 255 },
  { dt: 0.03, so: TOUTES, ca: 3, i: 0, du: 680, cb: RALENTIT | PERCUE }]);
// le glitch posé à la main sur « forever » (29,87 s) : toutes les zones, force à fond, jusqu'à 30,71 s
const P_GLITCH = preset("glitch forever", "#ffa81f", [
  { dt: 0, so: TOUTES, ca: 1, ef: ALTERNANCE, A: OR, B: NOIR, pa: { 0: 6, 1: 40, 2: 60 }, me: REMPLACE, i: 255 },
  { dt: 1.75, so: TOUTES, ca: 1, i: 0, du: 60 }, { dt: 1.9, so: TOUTES, ca: 1, ...COUPE(), i: 0 }]);

// ------------------------------------------------------------------ sections
const secs = direction.sections.slice().sort((a, b) => a.t - b.t);
const sections = [], marques = [], poses = [], tete = [];
const marque = (m) => marques.push({ id: id("m"), ...m });
const pose = (p, t, miroir) => poses.push({ id: id("q"), preset: p.id, t: Math.round(t), ...(miroir ? { miroir: true } : {}) });
const finDe = (k) => (k + 1 < secs.length ? secs[k + 1].t : duree);
let couleurs = ["9a30ff", "ff30c8"], visage = 0, effet = 0, lum = 0.6;
const mix = (a, b) => { const x = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); const p = x(a), q = x(b); return p.map((v, i) => Math.round((v + q[i]) / 2).toString(16).padStart(2, "0")).join(""); };

secs.forEach((s, k) => {
  const a = ambianceDe(s), t = Math.round(s.t), fin = finDe(k), b = bl(t);
  if (s.colors) couleurs = s.colors;
  const [A, B] = a.couleurs || couleurs;
  const forceGlitch = a.noirs ? 0 : a.glitch ?? (s.glitch ? Math.round(s.glitch * 400) : s.flicker ? 45 : 0);
  const [fa, fo, ff] = a.fond;
  const defauts = [
    { so: ARCHE, ca: 0, ef: CODE, A, B, pa: { 0: 0, 1: 55 }, i: fa },
    { so: OREILLES, ca: 0, ef: CODE, A, B, pa: { 0: 0, 1: 55 }, i: s.ears === "on" ? Math.max(fo, 80) : fo },
    { so: FINS, ca: 0, ef: CODE, A: B, B: A, pa: { 0: 0, 1: 55 }, i: ff },
    { so: TOUTES, ca: 2, ef: CODE, A, B: A, pa: { 1: 0 }, me: AJOUTE, i: 0 },
  ];
  defauts.push({ so: TOUTES, ca: 1, ...COUPE(), i: 0 });   // les coupures, prêtes, à 0
  sections.push({ id: id("s"), t, nom: (s._ || a.nom).slice(0, 40), mode: "bloc",
    fondu: { du: Math.round(a.fondu * b), cb: DOUCE | OKLAB | PERCUE }, defauts });

  // la lumière qui monte sur toute la section
  if (a.monte) marque({ t: t + Math.round(b), so: ARCHE, ca: 0, i: a.monte[1], du: Math.min(65535, Math.round(fin - t - b)), cb: ACCELERE | PERCUE });
  if (a.monte) marque({ t: Math.round(fin - 8 * b), so: OREILLES, ca: 0, i: 120, du: Math.round(6 * b), cb: ACCELERE | PERCUE });
  // la respiration : l'arche monte et redescend toutes les deux mesures
  if (a.respire) for (let x = t + 4 * b, n = 0; x < fin - 4 * b; x += 4 * b, n++)
    marque({ t: Math.round(x), so: ARCHE, ca: 0, i: Math.round(fa * (n % 2 ? 1 - a.respire : 1 + a.respire)), du: Math.round(4 * b), cb: DOUCE | PERCUE });
  // le kiai : les fins échangent A et B toutes les deux mesures (le « flip » de direction.json)
  if (a.bascule) for (let x = t, n = 0; x < fin - 1; x += 8 * b, n++)
    marque({ t: Math.round(x), so: FINS, ca: 0, pa: { 0: n % 2 ? 255 : 0 }, du: Math.round(b / 4), cb: DOUCE | OKLAB });
  // passages sombres : des coupures noires brèves, au hasard (graine fixe), zone par zone ; plus serrées si la
  // section « scintille » (flicker), plus rares sinon. Calque 3 : du noir qui remplace tout, intensité 0 au repos.
  // 2026-12-04 : des glitches NOIRS (des blocs qui s'éteignent), aussi sur les voix de Cyn, à la place du filtre
  // glitch (tranches blanches) : plus sombre, plus prenant, et ça ne fait pas mal aux yeux.
  if (a.noirs || forceGlitch) {
    let graine = t;
    const hasard = () => ((graine = (graine * 1103515245 + 12345) % 2147483648) / 2147483648);
    const serre = s.flicker || forceGlitch > 100;                 // plus serré : « flicker », ou Cyn qui chuchote
    defauts.push({ so: TOUTES, ca: 3, ...COUPE(serre ? 6 : 10, serre ? 50 : 70), i: 0 });
    for (const so of [ARCHE, OREILLES, FG, FD]) {
      for (let x = t + b * (0.5 + hasard()); x < fin - b; x += b * (serre ? 0.6 + hasard() * 1.4 : 1.5 + hasard() * 3)) {
        const long = Math.round(60 + hasard() * 120);
        marque({ t: Math.round(x), so, ca: 3, i: 255 });
        marque({ t: Math.round(x) + long, so, ca: 3, i: 0, du: 40, cb: RALENTIT });
      }
    }
  }
  // la cassette : tout se brouille sur un temps, puis s'éteint
  if (a.cassette) {
    marque({ t, so: TOUTES, ca: 1, ...COUPE(5, 40), i: 255 });
    marque({ t, so: TOUTES, ca: 0, i: 120 });
    marque({ t: t + Math.round(b), so: TOUTES, ca: 0, i: 0, du: Math.round(b / 2), cb: RALENTIT });
    marque({ t: t + Math.round(b), so: TOUTES, ca: 1, i: 0, du: Math.round(b / 2), cb: RALENTIT });
  }

  // la tête : visage, effet, luminosité, palette de la section (seulement ce qui change)
  const v = a.face ?? (s.faces ? s.faces[0] : null), e = a.effet ?? s.effect ?? 0, l = s.bright ?? lum;
  if (v != null && v !== visage) { tete.push({ id: id("h"), t, p: "face", v }); visage = v; }
  if (e !== effet) { tete.push({ id: id("h"), t, p: "effect", v: e }); effet = e; }
  if (l !== lum || k === 0) { tete.push({ id: id("h"), t, p: "bright", v: l }); lum = l; }
  if (a.nom !== "silence" && a.nom !== "cassette") tete.push({ id: id("h"), t, p: "palette", v: a.cyn ? PAL_CYN : [A, B, mix(A, B)].join(",") });
  s._amb = a;
});
const ambA = (t) => { let k = 0; for (let i = 0; i < secs.length; i++) if (secs[i].t <= t) k = i; return secs[k]._amb; };

// ------------------------------------------------------------------ les notes
const objets = beatmap.objets.slice().sort((x, y) => x.t - y.t);
// les motifs de 5 notes un temps après l'autre : 5 whistles, ou 4 whistles et un finish (la fin du morceau)
const motifs = new Set();
const w = objets.filter((o, i) => (o.hs || 0) & 2 || ((o.hs || 0) & 4 && i > 0 && (objets[i - 1].hs || 0) & 2 && Math.abs(o.t - objets[i - 1].t - bl(o.t)) < 30));
for (let i = 0; i + 4 < w.length; i++) {
  const r = w.slice(i, i + 5);
  if (r.every((o, j) => j === 0 || Math.abs(o.t - r[j - 1].t - bl(o.t)) < 30) && (i + 5 >= w.length || Math.abs(w[i + 5].t - r[4].t - bl(r[4].t)) > 30)
      && (i === 0 || Math.abs(r[0].t - w[i - 1].t - bl(r[0].t)) > 30)) { pose(P_MOTIF, r[0].t); r.forEach((o) => motifs.add(o.t)); }
}
let cote = 0;
for (const o of objets) {
  const a = ambA(o.t), hs = o.hs || 0, t = o.t;
  if (motifs.has(t) || !a.coup && !a.clap) continue;
  if (o.type & 8) {                                            // spinner : une montée de glitch sur l'arche
    const fin = OSU.finObjet(o, beatmap.timing, beatmap.general);
    marque({ t, so: ARCHE, ca: 1, i: 0 });
    marque({ t: t + 15, so: ARCHE, ca: 1, i: 200, du: Math.min(65535, Math.round(fin - t - 15)), cb: ACCELERE });
    marque({ t: Math.round(fin), so: ARCHE, ca: 1, i: 0, du: Math.round(bl(t)), cb: DOUCE });
    continue;
  }
  if (o.type & 2) {                                            // slider : l'arche tient la note
    const fin = Math.round(OSU.finObjet(o, beatmap.timing, beatmap.general));
    marque({ t, so: ARCHE, ca: 2, i: 150, du: 40 });
    marque({ t: fin, so: ARCHE, ca: 2, i: 0, du: Math.round(bl(t)), cb: RALENTIT | PERCUE });
  }
  if (hs & 4) pose(P_CLIMAX, t);                               // finish
  else if (hs & 8) pose(P_CLAP, t);                            // clap
  else if (hs & 2) pose(P_LEGER, t, (cote++ % 2) === 1);       // whistle hors motif : gauche, droite...
  else if (a.gd || a.bascule) pose(P_COUP_G, t, (cote++ % 2) === 1);
  else if (!(o.type & 2)) pose(P_COUP, t);
}
// « FOREVER » x3 (direction.json, accents) : le blanc, et la tête en croix le temps du mot
for (const [t, du, face] of direction.accents || []) {
  pose(P_FOREVER, t);
  tete.push({ id: id("h"), t, p: "face", v: face }, { id: id("h"), t: t + du, p: "face", v: 0 });
}
// le glitch posé à la main sur « forever » (29,87 s), avec ce qui va sur la tête
pose(P_GLITCH, 29870);
tete.push({ id: id("h"), t: 29750, p: "effect", v: FX_RBLUR }, { id: id("h"), t: 29870, p: "face", v: FACE_CROIX },
  { id: id("h"), t: 30710, p: "face", v: 0 }, { id: id("h"), t: 30710, p: "effect", v: 0 });
{
  const avant = tete.filter((h) => h.p === "palette" && h.t <= 29870).sort((x, y) => x.t - y.t).pop();
  tete.push({ id: id("h"), t: 29870, p: "palette", v: PAL_CYN });
  if (avant) tete.push({ id: id("h"), t: 30710, p: "palette", v: avant.v });
}
// le motif des 5 notes : la tête flashe sur la 4e note, s'éteint, flashe sur la dernière, puis reprend sa palette
for (const q of poses.filter((x) => x.preset === P_MOTIF.id)) {
  const b = bl(q.t), t4 = q.t + 3 * b, t6 = q.t + 5 * b;
  const avant = [...tete].filter((h) => h.p === "palette" && h.t <= t6 + b).sort((x, y) => x.t - y.t).pop();
  const pal = (t, c) => tete.push({ id: id("h"), t: Math.round(t), p: "palette", v: [c, c, c].join(",") });
  pal(t4, VIOLET); pal(t4 + 120, "4c2373"); pal(t4 + 240, "190c26"); pal(t4 + 360, NOIR); pal(t6, VIOLET);
  if (avant) tete.push({ id: id("h"), t: Math.round(t6 + b), p: "palette", v: avant.v });
}
tete.sort((x, y) => x.t - y.t);

// ------------------------------------------------------------------ les écrans (--ecrans)
// Une animation par section (le renderer fond de l'une à l'autre en 0,75 s), ses couleurs prises dans celles de
// la section (les mêmes que les bandes), et des éclats sur les claps, les finish, le motif et les FOREVER : un
// réglage poussé d'un coup, qui redescend en 400 ms. Pas d'animation qui écoute le micro (il n'y en a pas encore
// sur le Pi), ni ascii_forever (sa vidéo ne serait pas calée sur le son).
const ecrans = [];
if (AVEC_ECRANS) {
  // 2026-12-04, retours : moins de changements d'animation (un petit jeu qui marche bien, une
  // animation par grand passage ; un changement de section n'est plus qu'un glissement de couleurs), et les
  // couleurs des écrans = celles de la tête (la palette de la section).
  const rvb = (h) => [0, 2, 4].map((i) => +(parseInt(h.slice(i, i + 2), 16) / 255).toFixed(3));
  const fonce = (h, k = 0.25) => rvb(h).map((v) => +(v * k).toFixed(3));
  const OR_V = rvb(OR), OR_F = fonce(OR, 0.3);
  const regle = (t, u, v, du, cb) => ecrans.push({ id: id("e"), t: Math.round(t), u, type: Array.isArray(v) ? "vec3" : "float", v, ...(du ? { du: Math.round(du), cb } : {}) });
  const kJoie = secs.findIndex((s) => s.t >= 241000);           // de « 126 BPM, ça remonte » à la fin : la galaxie
  // l'animation d'une section
  const animDe = (s, k) => {
    const a = s._amb;
    if (a.nom === "silence") return "blank";
    if (a.cyn || a.cassette) return "absolute_solver";
    if (a.nom === "sombre") return "cyn_forever";
    if (a.nom === "desespoir") return "noir_rain_window";
    if (k >= kJoie) return "galaxy_of_dreams";
    return "hex_corridor";
  };
  // ses couleurs (celles de la tête : A devant, B derrière) et son allure
  const reglagesDe = (sh, s, a, A, B) => {
    if (sh === "blank") return { backgroundColor: [0, 0, 0] };
    if (sh === "absolute_solver") return { host: 1, cynColor: OR_V, glitchIntensity: a.cassette || a.glitch > 100 ? 1 : 0.8, codeAmount: a.glitch > 100 ? 1.2 : 0.7 };
    if (sh === "cyn_forever") return { skyColor: fonce(B, 0.6), skyColor2: rvb(A), redColor: rvb(A), eyeColor: rvb(A), glitchColor1: rvb(A), glitchColor2: fonce(A, 0.4), glitchAmount: s.glitch ? 1.5 : 1 };
    if (sh === "noir_rain_window") return { neonColor: rvb(A), rainAmount: 0.9, neonFlicker: 0.7 };
    const calme = a.nom === "pause_respire" || a.nom === "fondu";
    if (sh === "galaxy_of_dreams") return { hexColor: rvb(A), colorB: rvb(B), colorC: fonce(A, 0.5), bgColor: fonce(B, 0.06), speed: calme ? 0.2 : 0.45, intensity: calme ? 0.7 : 1.1 };
    return { hexColor: rvb(A), colorB: rvb(B), colorC: fonce(B, 0.3), bgColor: [0, 0, 0], speed: calme ? 0.15 : a.nom === "tambours_seuls" ? 0.8 : 0.45, intensity: calme ? 0.6 : 1 };
  };
  const ECLAT = { hex_corridor: ["intensity", 0.8], galaxy_of_dreams: ["intensity", 0.7], cyn_forever: ["glitchAmount", 1], absolute_solver: ["glitchIntensity", 0.2] };
  const plages = [];                          // [t, fin, shader, repos de l'éclat (null : pas d'éclat)]
  let courant = null;
  secs.forEach((s, k) => {
    const a = s._amb, t = Math.round(s.t), fin = finDe(k), b = bl(t);
    const pal = tete.filter((h) => h.p === "palette" && h.t <= t && h.v !== "off").sort((x, y) => x.t - y.t).pop();
    const [A, B] = a.cyn ? [OR, OR_SOMBRE] : pal ? pal.v.split(",") : s.colors || ["a030ff", "ff30c8"];
    const sh = animDe(s, k), R = reglagesDe(sh, s, a, A, B);
    if (sh !== courant) {                                       // une autre animation : elle et ses réglages, d'un coup
      ecrans.push({ id: id("e"), t, shader: sh });
      for (const [u, v] of Object.entries(R)) regle(t, u, v);
      courant = sh;
    } else for (const [u, v] of Object.entries(R)) regle(t, u, v, Math.min(2 * b, fin - t), DOUCE);   // la même : on glisse
    let repos = ECLAT[sh] ? (R[ECLAT[sh][0]] ?? null) : null;
    if (a.monte) {                                              // les montées : l'animation s'allume peu à peu
      const u = sh === "hex_corridor" || sh === "galaxy_of_dreams" ? "intensity" : null;
      if (u) { regle(t, u, 0.2); regle(t + b, u, sh === "galaxy_of_dreams" ? 1.5 : 1.2, fin - t - 2 * b, ACCELERE); repos = null; }
    }
    if (a.nom === "fondu" && (sh === "galaxy_of_dreams" || sh === "hex_corridor")) { regle(t + b, "intensity", 0, fin - t - b, RALENTIT); repos = null; }
    if (a.respire && sh === "hex_corridor") {                   // les pauses respirent avec l'arche
      for (let x = t + 4 * b, n = 0; x < fin - 4 * b; x += 4 * b, n++) regle(x, "intensity", n % 2 ? 0.4 : 0.85, 4 * b, DOUCE);
      repos = null;
    }
    if (a.bascule && sh === "galaxy_of_dreams")                 // le kiai : les couleurs s'échangent au « flip »
      for (let x = t + 8 * b, n = 1; x < fin - 1; x += 8 * b, n++) { regle(x, "hexColor", rvb(n % 2 ? B : A), b / 2, DOUCE); regle(x, "colorB", rvb(n % 2 ? A : B), b / 2, DOUCE); }
    plages.push([t, fin, sh, repos]);
  });
  // la voix de Cyn sur « forever » (le glitch posé à la main, 29,87 s) : l'Absolute Solver jusqu'à la section suivante
  {
    const k = secs.findIndex((s) => s.t > 29870), fin = secs[k].t, avant = plages.find(([a, b]) => a <= 29750 && 29750 < b);
    ecrans.push({ id: id("e"), t: 29750, shader: "absolute_solver" });
    for (const [u, v] of Object.entries({ host: 1, cynColor: OR_V, glitchIntensity: 1 })) regle(29750, u, v);
    plages.push([29750, fin, "absolute_solver", null]);
    if (avant) avant[1] = 29750;
    // la section suivante reprend son animation d'un coup (elle était peut-être la même que celle d'avant)
    const s = secs[k], a = s._amb, pal = tete.filter((h) => h.p === "palette" && h.t <= s.t && h.v !== "off").sort((x, y) => x.t - y.t).pop();
    const [A, B] = pal ? pal.v.split(",") : s.colors;
    if (!ecrans.some((e) => e.t === Math.round(s.t) && e.shader)) {
      const sh = animDe(s, k);
      for (let i = ecrans.length - 1; i >= 0; i--) if (ecrans[i].t === Math.round(s.t)) ecrans.splice(i, 1);
      ecrans.push({ id: id("e"), t: Math.round(s.t), shader: sh });
      for (const [u, v] of Object.entries(reglagesDe(sh, s, a, A, B))) regle(s.t, u, v);
    }
  }
  const plageA = (t) => { let r = null; for (const p of plages) if (p[0] <= t && t < p[1]) r = p; return r; };
  const eclat = (t, fort = 1) => {
    const p = plageA(t), e = p && ECLAT[p[2]];
    if (!e || p[3] == null || plages.some(([a]) => Math.abs(a - t) < 60)) return;
    regle(t, e[0], +(p[3] + e[1] * fort).toFixed(3));
    regle(t + 30, e[0], p[3], 400, RALENTIT);
  };
  for (const o of objets) if (!motifs.has(o.t) && ((o.hs || 0) & 12)) eclat(o.t, (o.hs & 4) ? 1 : 0.7);
  for (const q of poses.filter((x) => x.preset === P_MOTIF.id)) { const b = bl(q.t); eclat(q.t + 3 * b); eclat(q.t + 5 * b); }
  for (const [t] of direction.accents || []) eclat(t, 1.3);
  ecrans.sort((x, y) => x.t - y.t);
}

const mise = { version: 2, morceau: AVEC_ECRANS ? "forever-mp3" : "forever-v2", source: "", duree_ms: duree, tempo, sections, marques, presets, poses, tete, ...(AVEC_ECRANS ? { ecrans } : {}) };
const sp = MI.spectacle(mise, g);
sp.duree_ms = duree;
{
  const mise2 = CONV.convertitMise(mise).mise;
  fs.writeFileSync(sortie, JSON.stringify({ mise: mise2, spectacle: MI2.spectacle(mise2) }));
}
const parPreset = presets.map((p) => `${p.nom} ×${poses.filter((q) => q.preset === p.id).length}`).join(", ");
console.log(`${sections.length} sections, ${presets.length} presets (${parPreset}), ${marques.length} marques libres, ${tete.length} entrées de tête${AVEC_ECRANS ? `, ${ecrans.length} entrées d'écrans (${ecrans.filter((e) => e.shader).length} animations)` : ""} -> ${sp.marques.length} marques au spectacle`);
