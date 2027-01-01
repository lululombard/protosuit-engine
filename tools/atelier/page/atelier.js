// Atelier des shaders (2026-12-15) : les variantes d'un essai côte à côte, sur la même horloge, avec les mêmes
// réglages, le même boop. Les shaders sont ceux du Pi, tels quels (GLSL ES 3.0, v_fragCoord en pixels comme le
// vertex shader de engine/renderer/shader_compiler.py, fragColor en sortie).
// Uniforms fournis : iTime, iResolution, iBoop (0/1), iBoopTime (s depuis le début du dernier boop, -1 sinon),
// chaque réglage de essai.json, et pour chaque réglage X la somme « XPhase » = ∫ X dt (comme le renderer : une
// vitesse qui change ne fait pas sauter l'animation).
// Paramètres d'adresse (pour les captures) : ?essai=<id>&t=<s>&pause=1&boop=<s : début d'un boop de 2 s>&tft=1&loin=1
//   &seul=<id de variante>. window.atelier.pret passe à true quand tout est compilé et dessiné.
(function () {
  "use strict";
  const RES = 720;                       // la résolution du Pi (2 écrans ronds 720×720)
  const q = new URLSearchParams(location.search);
  const $ = (id) => document.getElementById(id);

  const VERTEX = `#version 300 es
precision highp float;
in vec2 in_position;
out vec2 v_fragCoord;
void main() { gl_Position = vec4(in_position, 0.0, 1.0); v_fragCoord = (in_position + 1.0) * 0.5 * ${RES.toFixed(1)}; }`;

  // ---------------------------------------------------------------- état
  let essais = [], essai = null, cartes = [], version = "";
  const horloge = { t: 0, lecture: true, cadence: 1, boopDebut: -1, boopFin: -1, boopTenu: false };
  let valeurs = {};      // réglage -> valeur courante
  let phases = {};       // réglage -> ∫ valeur dt
  let avis = { variantes: {}, commentaire: "" };

  // ---------------------------------------------------------------- WebGL : un contexte par écran
  function compile(gl, type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { const e = gl.getShaderInfoLog(s); gl.deleteShader(s); throw new Error(e); }
    return s;
  }
  function programme(carte, source) {
    const gl = carte.gl;
    const vs = compile(gl, gl.VERTEX_SHADER, VERTEX);
    const fs = compile(gl, gl.FRAGMENT_SHADER, source);
    const p = gl.createProgram();
    gl.attachShader(p, vs); gl.attachShader(p, fs);
    gl.bindAttribLocation(p, 0, "in_position");
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const unis = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const u = gl.getActiveUniform(p, i); unis[u.name] = gl.getUniformLocation(p, u.name); }
    if (carte.prog) gl.deleteProgram(carte.prog);
    carte.prog = p; carte.unis = unis;
  }
  function creeContexte(carte) {
    const gl = carte.toile.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error("WebGL2 indisponible dans ce navigateur");
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    carte.gl = gl;
  }

  async function chargeSource(carte) {
    const r = await fetch(`/essais/${essai.id}/${carte.v.fichier}`, { cache: "no-store" });
    const src = await r.text();
    if (src === carte.source && carte.prog) return;
    carte.source = src;
    try { programme(carte, src); carte.erreur.hidden = true; }
    catch (e) { carte.erreur.textContent = carte.v.fichier + " :\n" + e.message; carte.erreur.hidden = false; carte.prog = null; }
    await chargeTextures(carte);
  }

  // images d'un shader (essai.json « textures » : {uniform: fichier}, ou dans la variante) : comme le renderer du
  // Pi (type image) : image retournée (son bas en v = 0), filtrage linéaire, répétition, unités à partir de 2
  async function chargeTextures(carte) {
    const liste = Object.assign({}, essai.textures || {}, carte.v.textures || {});
    const gl = carte.gl;
    carte.textures = carte.textures || {};
    let unite = 2;
    for (const [nom, fichier] of Object.entries(liste)) {
      const u = unite++;
      if (carte.textures[nom] && carte.textures[nom].fichier === fichier) { carte.textures[nom].unite = u; continue; }
      const img = new Image();
      img.src = `/essais/${essai.id}/${fichier}?${Date.now()}`;
      try { await img.decode(); } catch (e) { carte.erreur.textContent = "image introuvable : " + fichier; carte.erreur.hidden = false; continue; }
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      carte.textures[nom] = { t, unite: u, fichier };
    }
  }

  function boopTemps() {
    const h = horloge;
    if (h.boopDebut < 0 || h.t < h.boopDebut) return { on: 0, temps: -1 };
    const fin = h.boopTenu ? Infinity : h.boopFin;
    return { on: h.t < fin ? 1 : 0, temps: h.t - h.boopDebut };
  }

  function dessine(carte) {
    if (!carte.prog) return;
    const gl = carte.gl, u = carte.unis;
    gl.viewport(0, 0, RES, RES);
    gl.useProgram(carte.prog);
    const b = boopTemps();
    const pose = (nom, v) => {
      const l = u[nom]; if (l === undefined) return;
      if (Array.isArray(v)) { if (v.length === 3) gl.uniform3f(l, v[0], v[1], v[2]); else if (v.length === 2) gl.uniform2f(l, v[0], v[1]); }
      else gl.uniform1f(l, v);
    };
    pose("iTime", horloge.t);
    pose("iResolution", [RES, RES]);
    pose("iBoop", b.on);
    pose("iBoopTime", b.temps);
    for (const [k, v] of Object.entries(valeurs)) pose(k, v);
    for (const [k, v] of Object.entries(phases)) pose(k + "Phase", v);
    for (const [k, v] of Object.entries(carte.v.valeurs || {})) pose(k, v);   // propres à cette variante (essai.json)
    for (const [nom, tx] of Object.entries(carte.textures || {})) {
      if (u[nom] === undefined) continue;
      gl.activeTexture(gl.TEXTURE0 + tx.unite); gl.bindTexture(gl.TEXTURE_2D, tx.t); gl.uniform1i(u[nom], tx.unite);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  // ---------------------------------------------------------------- les cartes (une par variante)
  function construitCartes() {
    const main = $("variantes");
    main.innerHTML = ""; main.classList.remove("focus");
    main.classList.toggle("planche", essai.variantes.length > 4);
    cartes = [];
    const seul = q.get("seul");
    for (const v of essai.variantes) {
      if (seul && v.id !== seul) continue;
      const el = document.createElement("div");
      el.className = "carte";
      el.innerHTML = `<h3>${v.id} · ${v.nom} <small>${v.sous_titre || ""}</small></h3>
        <p class="desc"></p>
        <div class="ecrans"><div class="ecran"><canvas width="${RES}" height="${RES}"></canvas><div class="erreur" hidden></div><div class="ips"></div></div>${v.image ? `<img class="ref" src="/essais/${essai.id}/${v.image}" title="Référence">` : ""}</div>
        <div class="verdict"><button data-v="vivant">Vivant</button><button data-v="bof">Bof</button><button data-v="mort">Mort</button></div>
        <textarea placeholder="Un mot sur celle-ci ?"></textarea>`;
      el.querySelector(".desc").textContent = v.description || "";
      main.appendChild(el);
      const carte = { v, el, toile: el.querySelector("canvas"), erreur: el.querySelector(".erreur"), ips: el.querySelector(".ips"), source: null, prog: null, images: 0, depuis: performance.now() };
      try { creeContexte(carte); } catch (e) { carte.erreur.textContent = e.message; carte.erreur.hidden = false; }
      el.querySelector(".ecran").addEventListener("click", () => {
        const deja = el.classList.contains("agrandie");
        cartes.forEach((c) => c.el.classList.remove("agrandie"));
        main.classList.toggle("focus", !deja);
        if (!deja) el.classList.add("agrandie");
      });
      const a = avis.variantes[v.id] || (avis.variantes[v.id] = { verdict: "", mot: "" });
      const boutons = el.querySelectorAll(".verdict button");
      const montre = () => boutons.forEach((x) => x.classList.toggle("choisi", x.dataset.v === a.verdict));
      boutons.forEach((x) => x.addEventListener("click", () => { a.verdict = a.verdict === x.dataset.v ? "" : x.dataset.v; montre(); aModifier(); }));
      const ta = el.querySelector("textarea");
      ta.value = a.mot || "";
      ta.addEventListener("input", () => { a.mot = ta.value; aModifier(); });
      montre();
      cartes.push(carte);
    }
  }

  // ---------------------------------------------------------------- réglages
  function valeurDepart(r) { return Array.isArray(r.valeur) ? r.valeur.slice() : r.valeur; }
  const versHex = (c) => "#" + c.map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, "0")).join("");
  const depuisHex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  function construitReglages() {
    const liste = $("listeReglages");
    liste.innerHTML = "";
    for (const r of essai.reglages || []) {
      if (valeurs[r.u] === undefined) valeurs[r.u] = valeurDepart(r);
      if (r.type !== "vec3" && phases[r.u] === undefined) phases[r.u] = valeurs[r.u] * horloge.t;
      const ligne = document.createElement("div");
      ligne.className = "reglage";
      const nom = document.createElement("span"); nom.textContent = r.nom; ligne.appendChild(nom);
      const sortie = document.createElement("output");
      let entree;
      if (r.type === "vec3") {
        entree = document.createElement("input"); entree.type = "color"; entree.value = versHex(valeurs[r.u]);
        entree.addEventListener("input", () => { valeurs[r.u] = depuisHex(entree.value); sortie.textContent = entree.value; });
        sortie.textContent = entree.value;
      } else {
        entree = document.createElement("input"); entree.type = "range";
        entree.min = r.min; entree.max = r.max; entree.step = r.pas || (r.max - r.min) / 100; entree.value = valeurs[r.u];
        const montre = () => { sortie.textContent = (+valeurs[r.u]).toFixed(2).replace(".", ","); };
        entree.addEventListener("input", () => { valeurs[r.u] = +entree.value; montre(); });
        montre();
      }
      ligne.appendChild(entree); ligne.appendChild(sortie);
      if (r.aide) { const a = document.createElement("div"); a.className = "aide"; a.textContent = r.aide; ligne.appendChild(a); }
      liste.appendChild(ligne);
    }
  }
  $("remiseReglages").addEventListener("click", () => {
    for (const r of essai.reglages || []) valeurs[r.u] = valeurDepart(r);
    construitReglages();
  });

  // ---------------------------------------------------------------- avis
  let minuterie = null;
  function aModifier() { $("etatAvis").textContent = "pas encore enregistré"; clearTimeout(minuterie); minuterie = setTimeout(enregistre, 4000); }
  async function enregistre(explicite) {
    clearTimeout(minuterie);
    avis.explicite = explicite === true;
    avis.commentaire = $("commentaire").value;
    avis.reglages = valeurs;
    avis.instant = +horloge.t.toFixed(2);
    try {
      const r = await fetch(`/api/avis/${essai.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(avis) });
      const d = await r.json();
      $("etatAvis").textContent = d.ok ? "enregistré à " + d.enregistre.slice(11) : "erreur : " + d.erreur;
    } catch (e) { $("etatAvis").textContent = "serveur injoignable"; }
  }
  $("enregistre").addEventListener("click", () => enregistre(true));
  $("commentaire").addEventListener("input", aModifier);

  // ---------------------------------------------------------------- chargement d'un essai
  async function ouvre(id) {
    essai = essais.find((e) => e.id === id) || essais[0];
    if (!essai) { $("question").textContent = "Aucun essai dans essais/."; return; }
    $("choixEssai").value = essai.id;
    $("question").textContent = essai.question || "";
    document.title = "Atelier · " + essai.titre;
    valeurs = {}; phases = {};
    avis = { variantes: {}, commentaire: "" };
    try { const r = await fetch(`/essais/${essai.id}/avis.json`, { cache: "no-store" }); if (r.ok) avis = Object.assign(avis, await r.json()); } catch (e) { /* pas encore d'avis */ }
    avis.variantes = avis.variantes || {};
    $("commentaire").value = avis.commentaire || "";
    $("etatAvis").textContent = avis.enregistre ? "dernier enregistrement : " + avis.enregistre : "";
    construitReglages();
    construitCartes();
    await Promise.all(cartes.map(chargeSource));
  }
  async function listeEssais() {
    essais = await (await fetch("/api/essais", { cache: "no-store" })).json();
    const sel = $("choixEssai");
    sel.innerHTML = "";
    for (const e of essais) { const o = document.createElement("option"); o.value = e.id; o.textContent = e.titre; sel.appendChild(o); }
  }
  $("choixEssai").addEventListener("change", (e) => { horloge.t = 0; ouvre(e.target.value); });

  // les fichiers changent (on écrit une nouvelle version) : on recharge sans perdre le temps ni les réglages
  async function surveille() {
    try {
      const v = (await (await fetch("/api/version", { cache: "no-store" })).json()).version;
      if (version && v !== version && essai) {
        const id = essai.id;
        await listeEssais();
        const neuf = essais.find((e) => e.id === id);
        const memes = neuf && JSON.stringify(neuf.variantes) === JSON.stringify(essai.variantes) && JSON.stringify(neuf.reglages) === JSON.stringify(essai.reglages);
        if (memes) { essai = neuf; $("question").textContent = essai.question || ""; await Promise.all(cartes.map(chargeSource)); }
        else { const vals = valeurs, ph = phases; await ouvre(id); for (const k in vals) if (k in valeurs) { valeurs[k] = vals[k]; phases[k] = ph[k]; } construitReglages(); }
      }
      version = v;
    } catch (e) { /* serveur arrêté : on réessaie */ }
    setTimeout(surveille, 1200);
  }

  // ---------------------------------------------------------------- horloge et transport
  function avance(dt) {
    horloge.t = Math.max(0, horloge.t + dt);
    for (const r of essai ? essai.reglages || [] : []) if (r.type !== "vec3") phases[r.u] = (phases[r.u] || 0) + valeurs[r.u] * dt;
    if (horloge.t < 1e-9) for (const k in phases) phases[k] = 0;
  }
  function vaA(t) { avance(t - horloge.t); }
  const temps = $("temps");
  temps.addEventListener("input", () => vaA(+temps.value));
  const bLecture = $("lecture");
  function lecture(on) { horloge.lecture = on; bLecture.textContent = on ? "⏸" : "▶"; }
  bLecture.addEventListener("click", () => lecture(!horloge.lecture));
  $("debut").addEventListener("click", () => { vaA(0); horloge.boopDebut = -1; });
  $("cadence").addEventListener("change", (e) => { horloge.cadence = +e.target.value; });

  const bBoop = $("boop");
  function boopPresse() { horloge.boopDebut = horloge.t; horloge.boopTenu = true; }
  function boopLache() { if (!horloge.boopTenu) return; horloge.boopTenu = false; horloge.boopFin = Math.max(horloge.t, horloge.boopDebut + 2); }
  bBoop.addEventListener("pointerdown", boopPresse);
  bBoop.addEventListener("pointerup", boopLache);
  bBoop.addEventListener("pointerleave", boopLache);

  document.addEventListener("keydown", (e) => {
    if (e.target.tagName === "TEXTAREA" || e.target.tagName === "INPUT" && e.target.type !== "range") return;
    if (e.code === "Space") { e.preventDefault(); lecture(!horloge.lecture); }
    else if (e.code === "KeyB" && !e.repeat) boopPresse();
    else if (e.code === "KeyR") { vaA(0); horloge.boopDebut = -1; }
    else if (e.code === "ArrowRight") { e.preventDefault(); vaA(horloge.t + 1); }
    else if (e.code === "ArrowLeft") { e.preventDefault(); vaA(horloge.t - 1); }
    else if (e.code === "Escape") { $("variantes").classList.remove("focus"); cartes.forEach((c) => c.el.classList.remove("agrandie")); }
  });
  document.addEventListener("keyup", (e) => { if (e.code === "KeyB") boopLache(); });

  $("tft").addEventListener("change", (e) => document.body.classList.toggle("tft", e.target.checked));
  $("loin").addEventListener("change", (e) => document.body.classList.toggle("loin", e.target.checked));

  let avant = performance.now();
  function image(maintenant) {
    const dt = Math.min(0.1, (maintenant - avant) / 1000);
    avant = maintenant;
    if (horloge.lecture) avance(dt * horloge.cadence);
    const fin = Math.max(60, Math.ceil(horloge.t / 30) * 30);
    if (+temps.max !== fin) temps.max = fin;
    temps.value = horloge.t;
    $("horloge").textContent = horloge.t.toFixed(1).replace(".", ",") + " s";
    bBoop.classList.toggle("actif", boopTemps().on === 1);
    for (const c of cartes) {
      dessine(c);
      c.images++;
      if (maintenant - c.depuis > 1000) { c.ips.textContent = Math.round(c.images * 1000 / (maintenant - c.depuis)) + " i/s (PC)"; c.images = 0; c.depuis = maintenant; }
    }
    requestAnimationFrame(image);
  }

  // ---------------------------------------------------------------- départ
  (async () => {
    await listeEssais();
    await ouvre(q.get("essai"));
    if (q.has("tft")) { $("tft").checked = true; document.body.classList.add("tft"); }
    if (q.has("loin")) { $("loin").checked = true; document.body.classList.add("loin"); }
    if (q.has("boop")) { horloge.boopDebut = +q.get("boop"); horloge.boopFin = horloge.boopDebut + 2; }
    if (q.has("t")) vaA(+q.get("t"));
    if (q.has("pause")) lecture(false);
    requestAnimationFrame(image);
    requestAnimationFrame(() => requestAnimationFrame(() => { window.atelier.pret = true; }));
    surveille();
  })();
  window.atelier = { pret: false, vaA, lecture, horloge, cartes: () => cartes };
})();
