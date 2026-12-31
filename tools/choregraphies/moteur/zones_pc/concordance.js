// Concordance JavaScript / C++ du moteur de zones (2026-12-03).
//   node concordance.js <spectacle.json> <rendu_cpp.rgb> <debut> <fin> <pas>
// rend le spectacle avec apercu/zones.js aux mêmes instants que zones-pc et compare LED par LED.
const fs = require("fs");
const path = require("path");
const outils = path.join(__dirname, "..", "..");
globalThis.CATALOGUE = JSON.parse(fs.readFileSync(path.join(outils, "effets.json"), "utf8"));
const Z = require(path.join(outils, "apercu", "zones.js"));
Z.chargeCatalogue(globalThis.CATALOGUE);
const [sp, rgb, d, f, p] = process.argv.slice(2);
const spect = JSON.parse(fs.readFileSync(sp, "utf8"));
const cpp = fs.readFileSync(rgb);
const debut = +d, fin = +f, pas = +p;
const lect = new Z.Lecteur(spect.marques);
let k = 0, pire = 0, somme = 0, n = 0, pireT = 0;
const octet = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
// avant comme en arrière : la moitié des instants est rejouée dans le désordre (instantanés du lecteur)
const instants = [];
for (let t = debut; t <= fin; t += pas) instants.push(t);
const ordre = instants.map((t, i) => i);
for (let i = ordre.length - 1; i > 0; i -= 7) { const j = (i * 31) % (i + 1); [ordre[i], ordre[j]] = [ordre[j], ordre[i]]; }
for (const i of ordre) {
  const t = instants[i];
  const img = lect.image(t, {});
  for (let l = 0; l < Z.TOTAL; l++) for (let c = 0; c < 3; c++) {
    const e = Math.abs(octet(img[l][c]) - cpp[i * Z.TOTAL * 3 + l * 3 + c]);
    somme += e; n++;
    if (e > pire) { pire = e; pireT = t; }
  }
  k++;
}
console.log(JSON.stringify({ images: k, ecart_moyen: +(somme / n).toFixed(4), pire, pire_t: pireT }));
process.exit(pire <= 2 ? 0 : 1);
