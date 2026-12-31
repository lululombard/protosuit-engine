// Essais de mise.js (node apercu/v2/essai_mise.js) : import puis compilation des spectacles existants = à
// l'identique ; sections en bloc / héritées ; presets liés, miroir, détachement ; grille de tempo.
"use strict";
const fs = require("fs"), path = require("path"), assert = require("assert");
const M = require("./mise.js");
const Z = require("../leds2.js");   // moteur LED v2 (2026-12-05)
const TP = { temps_ms: 500, origine_ms: 0, par_mesure: 4 };
const MORCEAUX = path.join(__dirname, "..", "..", "morceaux");
let ok = 0;
const vrai = (c, msg) => { assert.ok(c, msg); ok++; };
const egal = (a, b, msg) => { assert.deepStrictEqual(a, b, msg); ok++; };

// 1. non-régression : import -> compilation redonne les mêmes marques, dans le même ordre
for (const nom of fs.readdirSync(MORCEAUX)) {
  const f = path.join(MORCEAUX, nom, nom + ".spectacle.json");
  if (!fs.existsSync(f)) continue;
  const sp = JSON.parse(fs.readFileSync(f));
  if (sp.version !== 2) { console.log(`${nom} : spectacle au format ${sp.version}, ignoré (leds2/convertit.js)`); continue; }
  const mise = M.depuisSpectacle(sp, nom);
  const re = M.compile(JSON.parse(JSON.stringify(mise)));
  // même contenu à chaque instant (l'ordre de marques simultanées peut changer pour un spectacle fait de sections et
  // de presets), puis surtout : la même image, LED par LED, à 60 instants du morceau
  const tri = (o) => (o && typeof o === "object" && !Array.isArray(o) ? Object.fromEntries(Object.keys(o).sort().map((k) => [k, tri(k === "re" ? +o[k] || o[k] : o[k])])) : o);
  const norme = (l) => l.map((m) => { const o = { ...m, re: m.re && Object.fromEntries(Object.entries(m.re).map(([k, v]) => [k, +v])) }; if (!m.re) delete o.re; return [m.t, JSON.stringify(tri(o))]; })
    .sort((x, y) => x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0)).map((x) => x[1]);
  egal(norme(re), norme(sp.marques), nom + " : compilation de l'import");
  const La = new Z.Lecteur(sp.marques), Lb = new Z.Lecteur(re), fin = sp.duree_ms || 300000;
  let diff = 0;
  for (let k = 0; k < 60; k++) { const t = Math.round(fin * k / 60) + 7, a = La.image(t, TP), b = Lb.image(t, TP); for (let i = 0; i < a.length; i++) for (let j = 0; j < 3; j++) diff = Math.max(diff, Math.abs(a[i][j] - b[i][j])); }
  vrai(diff < 1e-9, nom + " : mêmes images après import (écart " + diff + ")");
  egal(M.spectacle(mise).tete, [...(sp.tete || [])].map((x, i) => [x, i]).sort((a, b) => a[0][0] - b[0][0] || a[1] - b[1]).map((x) => x[0]), nom + " : la tête");
  console.log(`${nom} : ${re.length} marques identiques`);
}

// 2. grille
const g = M.grille([{ t: 1000, bl: 500, mesure: 4 }, { t: 5000, bl: 400, mesure: 4 }]);
egal(M.versTemps(g, 1000), 0); egal(M.versTemps(g, 5000), 8); egal(M.versTemps(g, 5400), 9);
egal(M.versMs(g, 9), 5400); egal(M.versMs(g, -2), 0);
egal(M.aimante(g, 1130, 4), 1125); egal(M.aimante(g, 1130, 0), 1130); egal(M.aimante(g, 5190, 1), 5000);
const tr = M.traits(g, 1000, 3000, 1);
egal(tr.map((x) => x.t), [1000, 1500, 2000, 2500, 3000]); egal(tr.map((x) => x.fort), [true, false, false, false, true]);

// 3. sections : bloc remet tout, hérite ne touche que ce qui est donné, fondu porté par les marques
const mise = M.vide("essai", 10000, [{ t: 0, bl: 500 }]);
mise.sections.push({ id: "s2", t: 4000, nom: "refrain", mode: "herite", fondu: { du: 1000, cb: 1 },
                     defauts: [{ so: 24, ci: 0, A: "ff0000" }] });
let c = M.compile(mise);
const s0 = c.filter((m) => m.t === 0), s1 = c.filter((m) => m.t === 4000);
vrai(s0.some((m) => m.ci === 0 && m.so === 31 && m.br === 1 && m.A === "00a0ff"), "bloc : calque 0 de toutes les zones");
vrai(s0.some((m) => m.ci === 4 && m.so === 31 && m.br === 17), "bloc : frémissement sur le calque 4");
vrai(s0.every((m) => m.ci === M.NIVEAU ? m.fin.join() === "8" : m.fin.length === 9), "bloc : toutes les oscillations arrêtées");
vrai([1, 2, 3, 5].every((k) => s0.some((m) => m.ci === k && m.so === 31 && m.br === 0)), "bloc : calques non définis vidés");
vrai(s0.some((m) => m.ci === M.NIVEAU && m.so === 31 && m.i === 255), "bloc : niveaux pleins");
egal(s1, [{ t: 4000, so: 24, ci: 0, A: "ff0000", du: 1000, cb: 1 }], "hérite : seulement A des fins, avec le fondu");
mise.sections[1].mode = "bloc";
c = M.compile(mise);
vrai(c.filter((m) => m.t === 4000).some((m) => m.so === 24 && m.ci === 0 && m.br === 0 && m.A === "ff0000" && m.du === 1000), "bloc avec fondu");
vrai(c.filter((m) => m.t === 4000).some((m) => m.so === 7 && m.ci === 0 && m.br === 0 && m.A === "ffffff"), "bloc : le reste remis à zéro");

// 4. presets liés, miroir, détachement
mise.marques = [{ id: "a", t: 1000, so: 8, ci: 0, br: 2, A: "ffffff" }, { id: "b", t: 1250, so: 8, ci: 0, A: "00ff00", du: 250 }];
const { preset, pose } = M.creePreset(mise, mise.marques, "flash", M.grille(mise.tempo));
egal(preset.marques.map((m) => m.dt), [0, 0.5]);
mise.presets.push(preset);
mise.marques = [];
mise.poses = [pose, { id: "q2", preset: preset.id, t: 6000, miroir: true }];
c = M.compile(mise).filter((m) => m.ci === 0 && (m.br === 2 || m.A === "00ff00"));
egal(c.map((m) => [m.t, m.so]), [[1000, 8], [1250, 8], [6000, 16], [6250, 16]], "poses : instants et miroir");
preset.marques[1].A = "0000ff";                     // modifier le preset modifie toutes les poses
vrai(M.compile(mise).filter((m) => m.A === "0000ff").length === 2, "preset lié");
const det = M.detache(mise, mise.poses[1]);
egal(det.map((m) => [m.t, m.so, m.A]), [[6000, 16, "ffffff"], [6250, 16, "0000ff"]], "détacher");

// 5. pistes : un bloc tient jusqu'à la marque d'effet suivante
const P = M.pistes([{ t: 0, so: 1, ci: 0, br: 1 }, { t: 500, so: 1, ci: 0, A: "ff0000" }, { t: 900, so: 3, ci: 0, br: 2 }], 2000);
egal(P["0,0"].blocs.map((b) => [b.t, b.fin]), [[0, 900], [900, 2000]]);
egal(P["0,0"].reglages.length, 1); egal(P["1,0"].blocs.map((b) => [b.t, b.fin]), [[900, 2000]]);
// 6. oscillation à durée (« pendant », en temps) : l'arrêt est tiré à la compilation, avant un départ au même instant
{
  const st = { dt: 0, so: 31, ci: 240, mod: [{ c: 8, f: 4, r: 38, pe: 24, de: 0, a: 255 }], pendant: 2 };
  const mi = { tempo: [{ t: 0, bl: 500, mesure: 4 }], sections: [], marques: [], presets: [{ id: "p", nom: "strobe", marques: [st] }],
               poses: [{ id: "q2", preset: "p", t: 1000 }, { id: "q1", preset: "p", t: 0 }] };
  const sp = M.compile(mi);
  egal(sp.map((m) => [m.t, m.mod ? "mod" : m.fin ? "fin" : "?"]), [[0, "mod"], [1000, "fin"], [1000, "mod"], [2000, "fin"]]);
  egal(sp[1].fin, [8]); egal(sp.some((m) => "pendant" in m), false);
}
console.log(`mise.js : ${ok} vérifications passées`);
