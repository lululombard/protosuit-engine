// Compile une mise en scène v2 en spectacle et l'enregistre comme le bouton « Enregistrer » de l'éditeur (2026-12-07) :
//   node apercu/v2/enregistre.js <morceau> [port]
// lit morceaux/<morceau>/<morceau>.mise.json, compile (mise.js, la même compilation que l'éditeur), puis POST
// /api/v2/enregistre/<morceau> au serveur de l'aperçu (python3 apercu/serveur.py, port 8765 par défaut) : il vérifie
// que chaque marque s'encode, garde les anciens fichiers dans historique/ et écrit <morceau>.spectacle.json.
// Rien ne part sur le proto (c'est « Envoyer au proto », après validation).
"use strict";
const fs = require("fs"), path = require("path"), http = require("http");
const MI = require(path.join(__dirname, "mise.js"));

const [, , nom, portArg] = process.argv;
if (!nom) { console.error("usage : node apercu/v2/enregistre.js <morceau> [port]"); process.exit(2); }
const port = +(portArg || 8765);
const fichier = path.join(__dirname, "..", "..", "morceaux", nom, nom + ".mise.json");
const mise = JSON.parse(fs.readFileSync(fichier, "utf8"));
const spectacle = MI.spectacle(mise);
const corps = JSON.stringify({ mise, spectacle });

const req = http.request({ host: "127.0.0.1", port, path: "/api/v2/enregistre/" + nom, method: "POST",
  headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(corps), Origin: `http://localhost:${port}` } }, (r) => {
  let s = "";
  r.on("data", (d) => (s += d));
  r.on("end", () => {
    let j;
    try { j = JSON.parse(s); } catch (e) { j = { erreur: s.slice(0, 300) }; }
    if (r.statusCode !== 200 || j.erreur) { console.error("refusé : " + (j.erreur || r.statusCode)); process.exit(1); }
    const ecr = (spectacle.ecrans || []).filter((e) => e[1].shader).length;
    console.log(`${nom} : ${j.marques} marques au spectacle (${j.taille_ko} Ko), ${spectacle.tete.length} entrées de tête, ` +
      `${ecr} changements d'animation -> http://localhost:${port}/v2/?m=${nom}`);
  });
});
req.on("error", (e) => {
  console.error(`serveur de l'aperçu injoignable sur le port ${port} (${e.code}) : lancer python3 apercu/serveur.py ${port}`);
  process.exit(1);
});
req.end(corps);
