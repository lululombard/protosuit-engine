#!/usr/bin/env node
// Convertit une mise en scène (.mise.json) ou un spectacle (.spectacle.json) du moteur LED v1 vers le v2
// (2026-12-05, MOTEUR-LED-V2.md §9). Les écrans et la tête ne changent pas.
//   node leds2/convertit.js <fichier> [--ecrit]      sans --ecrit : affiche le bilan seulement
// Correspondances (v1 -> v2) :
//   calque 0..3 -> 0..3 ; niveau (calque 7) -> cible 240
//   code (1)       -> couleur (1), mélange = réglage 0 ; son frémissement -> un calque 4 « frémissement » partout
//   alternance (2) -> blocs (3) : taille = bloc, cadence = période (ms), part de B 128 ; ses trous noirs -> un
//                     calque 5 « éclats » noirs (taille 1, densité = noirs, retirés toutes les 16 ms), retiré quand
//                     l'alternance est remplacée
//   glitch (3)     -> éclats (16) couleur A, en tranches (arche 30 LEDs, ailleurs 9), tous au même instant,
//                     cadence = période (ms), densité = force × 0,55 ; les tranches blanches imposées disparaissent
"use strict";
const fs = require("fs");
const path = require("path");
const MiseV1 = require("./mise_v1.js");

const NIV1 = 7, NIV2 = 240, FREM = 4, TROUS = 5, TOUTES = 31;
const ms = (v) => 0x8000 | Math.max(0, Math.min(32767, Math.round(v)));
const zonesDe = (so) => [0, 1, 2, 3, 4].filter((s) => so & (1 << s));
const masque = (zs) => zs.reduce((m, s) => m | (1 << s), 0);
const DEF1 = { 1: [0, 55], 2: [12, 40, 80], 3: [160, 80] };   // valeurs par défaut v1 (effets.json)

const trous = (noirs) => ({ br: 16, A: "000000", re: { 0: 1, 1: Math.round(noirs), 2: 0, 3: 0, 4: 0, 5: ms(16) } });
const frem = () => ({ br: 17 });

// réglages v1 d'un effet -> réglages v2 de la brique (pa : ceux donnés ; complet : ajouter les valeurs par défaut v1)
function reglages(ef, pa, so, complet) {
  const p = {};
  const d = DEF1[ef] || [];
  for (let i = 0; i < d.length; i++) if (complet) p[i] = d[i];
  for (const k in pa || {}) p[+k] = pa[k];
  const re = {};
  if (ef === 1) { if (p[0] !== undefined) re[0] = p[0]; }
  else if (ef === 2) { if (p[0] !== undefined) re[0] = p[0]; if (p[2] !== undefined) re[1] = ms(p[2]); if (complet) re[2] = 128; }
  else if (ef === 3) {
    if (p[0] !== undefined) re[1] = Math.min(255, Math.round(p[0] * 0.55));
    if (p[1] !== undefined) re[5] = ms(p[1]);
    if (complet) { re[0] = so & 1 ? 30 : 9; re[2] = 0; re[3] = 0; re[4] = 255; }
  }
  return { re, noirs: ef === 2 ? p[1] : undefined };
}
const BR = { 0: 0, 1: 1, 2: 3, 3: 16 };

// une marque v1 -> marques v2 (sans t ni id : le contenu). effetDe(s) : l'effet v1 en cours sur la zone s et ce calque
function convertit(m, effetDe) {
  const base = {};
  for (const k of ["de", "du", "cb"]) if (m[k]) base[k] = m[k];
  if (m.ca === NIV1) return [{ so: m.so, ci: NIV2, ...(m.i !== undefined ? { i: m.i } : {}), ...base }];
  const out = [];
  const commun = {};
  for (const k of ["A", "B", "i", "me"]) if (m[k] !== undefined) commun[k] = m[k];
  if (m.ef !== undefined) {
    // glitch : taille différente sur l'arche et ailleurs
    const groupes = m.ef === 3 ? [m.so & 1, m.so & ~1].filter(Boolean) : [m.so];
    for (const so of groupes) {
      const { re, noirs } = reglages(m.ef, m.pa, so, true);
      const x = { so, ci: m.ca, br: BR[m.ef] ?? 1, ...commun, ...base };
      if (Object.keys(re).length) x.re = re;
      out.push(x);
      if (m.ef === 2 && noirs > 0) out.push({ so, ci: TROUS, ...trous(noirs), ...base });
    }
    return out;
  }
  // réglages seuls : convertis selon l'effet en cours de chaque zone
  if (m.pa && Object.keys(m.pa).length) {
    const parEffet = new Map();
    for (const s of zonesDe(m.so)) {
      const ef = effetDe(s) ?? 0;
      parEffet.set(ef, (parEffet.get(ef) || 0) | (1 << s));
    }
    for (const [ef, so] of parEffet) {
      const groupes = ef === 3 ? [so & 1, so & ~1].filter(Boolean) : [so];
      for (const g of groupes) {
        const { re, noirs } = reglages(ef, m.pa, g, false);
        const x = { so: g, ci: m.ca, ...commun, ...base };
        if (Object.keys(re).length) x.re = re;
        if (Object.keys(x).length > 2) out.push(x);
        if (noirs !== undefined) out.push({ so: g, ci: TROUS, re: { 1: Math.round(noirs) }, ...base });
      }
    }
    return out;
  }
  return Object.keys(commun).length ? [{ so: m.so, ci: m.ca, ...commun, ...base }] : [];
}

// ---------------------------------------------------------------- un spectacle (marques compilées, dans l'ordre)
function convertitMarques(marques) {
  const eff = {}, trousDe = {};   // "s,ca" -> effet v1 ; s -> calques v1 en alternance avec trous
  const out = [{ t: 0, so: TOUTES, ci: FREM, ...frem() }];
  for (const m of marques) {
    const effetDe = (s) => eff[s + "," + m.ca];
    for (const x of convertit(m, effetDe)) out.push({ t: m.t, ...x });
    if (m.ef !== undefined && m.ca !== NIV1) {
      const fin = [];
      for (const s of zonesDe(m.so)) {
        eff[s + "," + m.ca] = m.ef;
        const set = trousDe[s] || (trousDe[s] = new Set());
        const avecTrous = m.ef === 2 && reglages(2, m.pa, 1 << s, true).noirs > 0;
        if (avecTrous) set.add(m.ca);
        else if (set.delete(m.ca) && set.size === 0) fin.push(s);
      }
      if (fin.length) out.push({ t: m.t, so: masque(fin), ci: TROUS, br: 0, ...(m.du ? { du: m.du } : {}) });
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

// ---------------------------------------------------------------- une mise en scène
function convertitMise(mise) {
  const sp = MiseV1.compile(mise);
  // l'effet en cours au moment de chaque marque « réglages seuls » de la liste, zone par zone
  const eff = {}, ctx = new Map(), finsTrous = [];
  const trousDe = {};
  for (const m of sp) {
    if (m.ca !== NIV1 && m.ef === undefined && m.pa && m._src.type === "marque") {
      const c = {};
      for (const s of zonesDe(m.so)) c[s] = eff[s + "," + m.ca];
      ctx.set(m._src.obj, c);
    }
    if (m.ef !== undefined && m.ca !== NIV1) {
      const blocSection = m._src.type === "section" && m._src.obj.mode !== "herite";
      const fin = [];
      for (const s of zonesDe(m.so)) {
        eff[s + "," + m.ca] = m.ef;
        const set = trousDe[s] || (trousDe[s] = new Set());
        if (blocSection) { set.clear(); }
        const avecTrous = m.ef === 2 && reglages(2, m.pa, 1 << s, true).noirs > 0;
        if (avecTrous) set.add(m.ca);
        else if (set.delete(m.ca) && set.size === 0 && !blocSection) fin.push(s);
      }
      // une section « bloc » remet le calque 5 d'elle-même ; ailleurs, il faut retirer les trous
      if (fin.length) finsTrous.push({ t: m.t, so: masque(fin) });
    }
  }
  const n = { marques: 0, defauts: 0, presets: 0, ajoutees: 0 };
  let k = 0;
  const nid = () => "m" + Date.now().toString(36) + (k++).toString(36) + "c";
  const marques = [];
  for (const m of mise.marques || []) {
    const c = ctx.get(m) || {};
    const xs = convertit(m, (s) => c[s]);
    xs.forEach((x, i) => marques.push({ id: i === 0 ? m.id : nid(), t: m.t, ...x }));
    n.marques++;
  }
  for (const f of finsTrous) { marques.push({ id: nid(), t: f.t, so: f.so, ci: TROUS, br: 0 }); n.ajoutees++; }
  marques.sort((a, b) => a.t - b.t);
  const sections = (mise.sections || []).map((sec) => {
    const defauts = [];
    for (const d of sec.defauts || []) { defauts.push(...convertit(d, () => d.ef)); n.defauts++; }
    if (sec.mode !== "herite") defauts.push({ so: TOUTES, ci: FREM, ...frem() });
    return { ...sec, defauts };
  });
  const presets = (mise.presets || []).map((p) => {
    const eP = {};
    const ms2 = [];
    for (const m of p.marques || []) {
      ms2.push(...convertit(m, (s) => eP[s + "," + m.ca]).map((x) => ({ dt: m.dt, ...x })));
      if (m.ef !== undefined) for (const s of zonesDe(m.so)) eP[s + "," + m.ca] = m.ef;
      n.presets++;
    }
    return { ...p, marques: ms2 };
  });
  return { mise: { ...mise, format_leds: 2, sections, marques, presets }, bilan: n };
}

function principal() {
  const f = process.argv[2], ecrit = process.argv.includes("--ecrit");
  if (!f) { console.log("usage : node leds2/convertit.js <fichier.mise.json | fichier.spectacle.json> [--ecrit]"); process.exit(2); }
  const d = JSON.parse(fs.readFileSync(f, "utf8"));
  let sortie, bilan;
  if (f.endsWith(".mise.json")) {
    if (d.format_leds === 2) { console.log(f, ": déjà au format v2"); return; }
    ({ mise: sortie, bilan } = convertitMise(d));
  } else {
    if (d.version === 2) { console.log(f, ": déjà au format v2"); return; }
    sortie = { ...d, version: 2, marques: convertitMarques(d.marques || []) };
    bilan = { avant: (d.marques || []).length, apres: sortie.marques.length };
  }
  console.log(path.basename(f), JSON.stringify(bilan));
  if (ecrit) {
    fs.copyFileSync(f, f + ".avant-leds2");
    fs.writeFileSync(f, JSON.stringify(sortie, null, f.endsWith(".mise.json") ? 1 : 0));
    console.log("écrit (sauvegarde :", path.basename(f) + ".avant-leds2)");
  }
}
if (require.main === module) principal();
module.exports = { convertit, convertitMarques, convertitMise };
