// Concordance du moteur LED v2 : le JavaScript (apercu/leds2.js) contre le C++ (leds2-pc) (2026-12-05).
//   node concordance.js <marques.json> <cpp.rgb> <debut> <fin> <pas> <temps_ms> <origine_ms>
const fs = require("fs");
const path = require("path");
const L = require(path.join(__dirname, "..", "..", "apercu", "leds2.js"));
const [, , fm, fr, d, f, p, tms, org] = process.argv;
const marques = JSON.parse(fs.readFileSync(fm, "utf8"));
const cpp = fs.readFileSync(fr);
const lec = new L.Lecteur(marques), tp = { temps_ms: +tms, origine_ms: +org, par_mesure: 4 };
const octet = (v) => Math.max(0, Math.min(255, Math.trunc(v * 255 + 0.5)));
let i = 0, pire = 0, pireT = -1, pireLed = -1, somme = 0, n = 0, hors = 0, allumees = 0, imagesHors = 0;
for (let t = +d; t <= +f; t += +p, i++) {
  const img = lec.image(t, tp);
  const avant = hors;
  for (let l = 0; l < L.TOTAL; l++) for (let c = 0; c < 3; c++) {
    const a = octet(img[l][c]), b = cpp[i * L.TOTAL * 3 + l * 3 + c];
    const e = Math.abs(a - b);
    somme += e; n++;
    if (a > 0) allumees++;
    if (e > 1) hors++;
    if (e > pire) { pire = e; pireT = t; pireLed = l; }
  }
  if (hors > avant) imagesHors++;
}
if (i * L.TOTAL * 3 !== cpp.length) { console.log("nombre d'images différent", i, cpp.length / L.TOTAL / 3); process.exit(1); }
console.log(JSON.stringify({ images: i, ecart_moyen: +(somme / n).toFixed(5), pire, pire_t: pireT, pire_led: pireLed,
                             valeurs_ecart_sup_1: hors, images_differentes: imagesHors, part_allumee: +(allumees / n).toFixed(3) }));
// Tolérance : un réglage entier (taille, durée) qui glisse ou oscille peut tomber pile sur un arrondi (x,5) et
// s'arrondir autrement en float (ESP32) qu'en double (JS) ; dans les marques tirées au hasard, une durée peut même
// glisser d'un codage en temps vers un codage en ms (absurde). Ça touche de rares images ; au-delà de 0,2 % des
// images, c'est une vraie différence. Le scénario (graine 1) doit, lui, concorder exactement.
const ok = imagesHors <= i * 0.002;
console.log(ok ? "concordance : ok" : "concordance : ÉCHEC");
process.exit(ok ? 0 : 1);
