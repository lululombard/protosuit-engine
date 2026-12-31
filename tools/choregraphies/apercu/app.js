// Aperçu des chorégraphies du proto (2026-12-03).
// Rejoue <morceau>.choreo.json sur la tête : les 5 bandes LED rendues comme le firmware de l'ESP32
// (renderSceneStrip + lissage des paquets + zones), le visage des deux panneaux tel que le vrai firmware de la
// Teensy le calcule (<morceau>.visage.bin, rendu par choreo.py visage), la vidéo sur les écrans ronds ; en 3D sur
// les pièces du casque (tete3d.js) ou à plat. Synchronisé avec le média. L'édition de la mise en scène est dans
// editeur.js (bouton « éditer »).
"use strict";

const $ = (id) => document.getElementById(id);
const video = $("video"), cv = $("tete"), ctx = cv.getContext("2d");
const vue = $("vue"), detail = $("detail");
let GEO = null, STY = null, VIS = {}, M = null;          // géométrie, cartes, visages capturés, morceau chargé
let zoomBars = 8;
let mode3d = true;

const FACES = TETE.visages;     // tete_catalogue.js : le menu publié par le proto (choreo.py synchro)
const EFFETS = TETE.effets;
const fmt = (ms) => { ms = Math.max(0, ms); const m = Math.floor(ms / 60000); return `${m}:${((ms % 60000) / 1000).toFixed(1).padStart(4, "0")}`; };
const hex = (h) => [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
const rgbs = (c, k = 1) => `rgb(${c[0] * k | 0},${c[1] * k | 0},${c[2] * k | 0})`;

// ------------------------------------------------------------------ chargement
async function api(p) { const r = await fetch(p); return r.json(); }

async function init() {
  [GEO, STY, VIS] = await Promise.all([api("/api/geometrie"), api("/api/styles"), api("/api/visages")]);
  const liste = await api("/api/morceaux");
  const sel = $("morceau");
  for (const m of liste) { const o = document.createElement("option"); o.value = m.nom; o.textContent = `${m.titre} - ${m.artiste}`; sel.appendChild(o); }
  sel.onchange = () => charge(sel.value);
  const depuis = new URLSearchParams(location.search).get("m");
  if (depuis) sel.value = depuis;
  construitTete();
  Plat.init(cv).catch((e) => console.error("vue à plat :", e));
  Tete3D.init($("vue3d"), video).then(() => (Tete3D.pieces.visible = $("pieces").checked)).catch((e) => { console.error(e); $("vue3d").textContent = "vue 3D indisponible : " + e; });
  await charge(sel.value);
  requestAnimationFrame(boucle);
}

async function charge(nom) {
  if (window.Ed && !Ed.peutQuitter()) { $("morceau").value = M.nom; return; }
  M = await api("/api/morceau/" + nom);
  M.nom = nom;
  history.replaceState(null, "", "?m=" + nom);
  video.src = "/media/" + nom;
  video.muted = !$("son").checked;
  appliqueDirection(M.direction ? M.direction.brut : null, M.direction ? M.direction.sections : null);
  M.redLines = (M.beatmap ? M.beatmap.timing : []).filter((t) => t.uninh);
  M.duree = M.choreo ? M.choreo.duration_ms : 1;
  M.notes = (M.beatmap ? M.beatmap.objets : []).map((o) => ({ ...o, fin: finObjet(o) }));
  M.visage = null;
  reinitLissage();
  if (window.Ed) Ed.charge();
  await chargeVisage(nom, "/api/visage/");
}

// le visage rendu par le firmware (571 pixels RGB par panneau et par image) ; l'éditeur charge celui de l'essai
async function chargeVisage(nom, base) {
  try {
    const q = "?" + Date.now();
    const [meta, buf] = await Promise.all([api(`${base}${nom}.json${q}`),
      fetch(`${base}${nom}${q}`).then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })]);
    if (M.nom === nom) M.visage = { ...meta, data: new Uint8Array(buf) };
  } catch (e) { console.warn("pas de visage rendu pour", nom, e); }
}

// sections triées avec leur version brute (_brut : la section telle qu'écrite, pour les cartes et l'éditeur)
function appliqueDirection(brut, resolues) {
  M.direction = brut ? { brut, sections: resolues } : null;
  M.sections = [];
  if (!brut) return;
  const b = [...brut.sections].sort((x, y) => x.t - y.t);
  const r = [...resolues].sort((x, y) => x.t - y.t);
  M.sections = r.map((s, i) => ({ ...s, _brut: b[i] }));
}

// ------------------------------------------------------------------ beatmap (comme compile_choreo.timing_at)
function timingAt(t) {
  let bl = 500, sv = 1, kiai = false, rs = 0;
  for (const tp of (M.beatmap ? M.beatmap.timing : [])) {
    if (tp.t > t + 1) break;
    if (tp.uninh) { bl = tp.bl; sv = 1; rs = tp.t; } else sv = -100 / tp.bl;
    kiai = tp.kiai;
  }
  return { bl, sv, kiai, rs };
}
function finObjet(o) {
  if (o.type & 8) return o.end;
  if (o.type & 2) {
    const { bl, sv } = timingAt(o.t);
    const sm = (M.beatmap.general.SliderMultiplier || 1.4);
    return o.t + o.length / (sm * 100 * sv) * bl * o.slides;
  }
  return o.t;
}

// ------------------------------------------------------------------ la tête : positions des LEDs
let LEDS = null;   // par bande (ordre du firmware) : [{x, y}], ids 0 arche, 1 oreille D, 2 fin D, 3 fin G, 4 oreille G

function construitTete() {
  const W = cv.width;
  const arche = [];
  for (let i = 0; i < 123; i++) {                       // arc au-dessus des panneaux
    const a = Math.PI * (1.08 + 0.84 * i / 122);
    arche.push({ x: W / 2 + 415 * Math.cos(a), y: 360 + 300 * Math.sin(a) });
  }
  const oreille = (cx, sens) => {                         // un triangle : base -> pointe -> base
    const p = [{ x: cx - 70 * sens, y: 130 }, { x: cx + 10 * sens, y: 18 }, { x: cx + 60 * sens, y: 120 }];
    const out = [];
    for (let i = 0; i < 40; i++) {
      const u = i / 39 * 2, k = Math.min(Math.floor(u), 1), f = u - k;
      out.push({ x: p[k].x + (p[k + 1].x - p[k].x) * f, y: p[k].y + (p[k + 1].y - p[k].y) * f });
    }
    return out;
  };
  const fin = (bx, sens) => {                             // 9 rangées de la base (11) à la pointe (1), en serpentin
    const out = [];
    GEO.fin_rows.forEach((n, r) => {
      const x = bx + sens * r * 13, col = [];
      for (let j = 0; j < n; j++) col.push({ x, y: 330 + (j - (n - 1) / 2) * 12 - r * 4 });
      if (r % 2) col.reverse();
      out.push(...col);
    });
    return out;
  };
  LEDS = [arche, oreille(W / 2 + 255, 1), fin(W - 38, 1).map((p) => ({ x: p.x - 0, y: p.y })), fin(38, -1), oreille(W / 2 - 255, -1)];
  // les fins vont vers l'extérieur : à droite la base est côté visage
  LEDS[2] = fin(W - 150, 1);
  LEDS[3] = fin(150, -1);
}

// ------------------------------------------------------------------ émulation du firmware ESP32 (mode scène)
const lis = { A: [0, 0, 0], B: [0, 0, 0], H: 0, Z: [255, 255, 255, 255, 255], t: 0 };
function reinitLissage() { lis.t = 0; }
const STRIP_OF_ZONE = [0, 4, 1, 3, 2];                  // paquet : arche, oreille G, oreille D, fin G, fin D

function lisse(fr, now) {
  const A = hex(fr[1]), B = hex(fr[2]), H = fr[4];
  const Zp = fr.length > 6 ? fr.slice(6, 11) : [255, 255, 255, 255, 255];
  const Z = [0, 0, 0, 0, 0];
  Zp.forEach((v, z) => (Z[STRIP_OF_ZONE[z]] = v));
  if (!lis.t) { lis.A = A.slice(); lis.B = B.slice(); lis.H = H; lis.Z = Z.slice(); }
  else {
    const dt = Math.min(now - lis.t, 200), up = 1 - Math.exp(-dt / 12), dn = 1 - Math.exp(-dt / 70), hk = 1 - Math.exp(-dt / 90);
    for (let c = 0; c < 3; c++) {
      lis.A[c] += (A[c] - lis.A[c]) * (A[c] > lis.A[c] ? up : dn);
      lis.B[c] += (B[c] - lis.B[c]) * (B[c] > lis.B[c] ? up : dn);
    }
    lis.H += (H - lis.H) * hk;
    for (let z = 0; z < 5; z++) lis.Z[z] += (Z[z] - lis.Z[z]) * (Z[z] > lis.Z[z] ? up : dn);
  }
  lis.t = now;
}

function bruit(x, y) {                                   // à la place d'inoise8 : bruit de valeur lisse, 0..255
  const h = (i, j) => { let n = (i * 374761393 + j * 668265263) | 0; n = (n ^ (n >>> 13)) * 1274126177 | 0; return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  const xi = Math.floor(x / 256), yi = Math.floor(y / 256), xf = (x % 256) / 256, yf = (y % 256) / 256;
  const s = (v) => v * v * (3 - 2 * v), u = s(xf), v = s(yf);
  const a = h(xi, yi) + (h(xi + 1, yi) - h(xi, yi)) * u, b = h(xi, yi + 1) + (h(xi + 1, yi + 1) - h(xi, yi + 1)) * u;
  return 30 + 195 * (a + (b - a) * v);
}
const hash32 = (x) => Math.imul(x >>> 0, 2654435761) >>> 0;
const blend = (a, b, k) => [a[0] + (b[0] - a[0]) * k / 255, a[1] + (b[1] - a[1]) * k / 255, a[2] + (b[2] - a[2]) * k / 255];

function couleursBande(id, n, fr, now) {
  const tick = Math.floor(now / 80), A = lis.A, B = lis.B, host = Math.round(lis.H);
  const base = blend(A, B, host), other = blend(A, B, 255 - host), g = fr[3] / 255, ev = fr[5];
  const seg = id === 0 ? 18 + ((tick * 7 + id * 13) % 30) : 5 + ((tick * 7 + id * 13) % 9);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    let c = base;
    const k = (200 + (bruit(i * 40 + id * 1000, now / 6) / 2) * 55 / 128) / 256;
    c = [c[0] * k, c[1] * k, c[2] * k];
    if (ev === 1) { c = (hash32(tick + Math.floor(i / 12) + id) >>> 31) ? A : B; if (Math.random() < 40 / 256) c = [0, 0, 0]; }
    else if (ev === 3) { const x = Math.abs(i - (n - 1) / 2) / (n / 2), w = 0.5 + 0.5 * Math.sin(now * 0.006 - x * 6); const kk = (70 + w * 185) / 255; c = [B[0] * kk, B[1] * kk, B[2] * kk]; }
    if (g > 0.03) {
      const r = (hash32(Math.floor(i / seg) + id * 97 + tick * 131) >>> 24) & 255;
      if (r < g * 45) c = [0, 0, 0];
      else if (r < g * 95) c = other;
      else if (r < g * 108) c = [255, 255, 255];
      else if (r < g * 140) c = out[(i + seg * 3) % n] || c;
    }
    out[i] = c;
  }
  const z = lis.Z[id] / 255;
  if (z < 1) for (let i = 0; i < n; i++) out[i] = [out[i][0] * z, out[i][1] * z, out[i][2] * z];
  return out;
}

// ------------------------------------------------------------------ état de la tête à l'instant t
function etatTete(t) {
  const st = { face: null, effect: 0, bright: 1, palette: null };
  if (!M.choreo) return st;
  for (const [et, p, v] of M.choreo.head) {
    if (et > t) break;
    st[p] = v;
  }
  return st;
}
function sectionA(t) {
  let s = null;
  for (const x of M.sections) { if (x.t > t) break; s = x; }
  return s;
}

// ------------------------------------------------------------------ dessin
// image du visage à l'instant t : [panneau droit (caméra 0), panneau gauche (caméra 1)], ordre de WS35Pixels.h
function imageVisage(t) {
  const V = M.visage;
  if (!V) return null;
  const n = V.pixels * 3, k = Math.max(0, Math.min(V.images - 1, Math.floor(t / 1000 * V.fps)));
  const o = k * n * (V.panneaux || 1);
  return [V.data.subarray(o, o + n), V.panneaux === 2 ? V.data.subarray(o + n, o + 2 * n) : V.data.subarray(o, o + n)];
}
// luminosité de la tête : celle de l'utilisateur, au moins 90 pendant une chorégraphie (le rendu est fait à 254)
const lumTete = () => Math.min(Math.max(+$("lumtete").value, 90), 254) / 254;
const GAMMA = Array.from({ length: 256 }, (_, i) => Math.round(255 * Math.pow(i / 255, 1 / 2.2)));

// les deux panneaux à plat, vus de face : à gauche le panneau droit du porteur (en miroir), à droite le gauche
let PAN = null;          // positions des LEDs des petits panneaux, et leur fond (LEDs éteintes) dessiné une fois
function dessinePanneaux(c, x0, y0, s, img, st) {
  const pts = GEO.ws35, k = lumTete();
  if (!PAN) {
    let xmin = 1e9, xmax = -1e9, ymax = -1e9;
    for (const [x, y] of pts) { xmin = Math.min(xmin, x); xmax = Math.max(xmax, x); ymax = Math.max(ymax, y); }
    const w = (xmax - xmin) * s, pos = [[], []];
    for (const [cam, gauche] of [[0, true], [1, false]])
      for (const [px, py] of pts) pos[cam].push([gauche ? x0 + w - (px - xmin) * s : x0 + w + 14 + (px - xmin) * s, y0 + (ymax - py) * s]);
    const f = document.createElement("canvas"); f.width = c.canvas.width; f.height = c.canvas.height;
    const g = f.getContext("2d"); g.fillStyle = "#000"; g.fillRect(0, 0, f.width, f.height); g.fillStyle = "#16161c";
    for (const l of pos) for (const [x, y] of l) { g.beginPath(); g.arc(x, y, s * 1.9, 0, 6.283); g.fill(); }
    PAN = { pos, f, w };
  }
  const w = PAN.w;
  c.drawImage(PAN.f, 0, 0);
  if (img) for (const cam of [0, 1]) {
    const a = img[cam], pos = PAN.pos[cam];
    for (let i = 0; i < pos.length; i++) {
      const r = a[i * 3] * k, g = a[i * 3 + 1] * k, b = a[i * 3 + 2] * k;
      if (r + g + b < 3) continue;
      c.fillStyle = `rgb(${GAMMA[r | 0]},${GAMMA[g | 0]},${GAMMA[b | 0]})`;
      c.beginPath(); c.arc(pos[i][0], pos[i][1], s * 1.9, 0, 6.283); c.fill();
    }
  }
  if (!img) {
    c.font = "600 20px system-ui"; c.textAlign = "center"; c.fillStyle = "#8a8aa0";
    c.fillText((st.face == null ? "(visage de l'utilisateur)" : FACES[st.face]) + " · pas de rendu : choreo.py visage", x0 + w + 7, y0 + 50);
  }
}

// Sur le Pi, le lecteur envoie les bandes 100 ms et la tête 150 ms en avance (STRIP_LEAD / HEAD_LEAD), pour
// compenser le trajet MQTT -> ESP32 -> Teensy ; ce trajet est plus court que l'avance, donc le vrai proto montre
// la lumière un peu avant la note. L'aperçu fait pareil : « avance » (ms), réglable en comparant avec la tête.
const avance = () => +$("avance").value;

function dessine(t0, now) {
  const t = t0 + avance();
  const st = etatTete(t);
  let fr = null;
  if (M.choreo && t <= M.choreo.duration_ms) {
    const k = Math.min(Math.floor(t / 1000 * M.choreo.fps), M.choreo.strips.length - 1);
    fr = M.choreo.strips[Math.max(k, 0)];
    lisse(fr, now);
  }
  // petits panneaux à plat sous la vidéo : ce que la Teensy affiche
  const pc = $("panneaux"), p2 = pc.getContext("2d");
  const img = imageVisage(t);
  dessinePanneaux(p2, 4, 6, 1.0, img, st);
  if (mode3d) {
    LEDS.forEach((pos, id) => Tete3D.remplit("b" + id, fr ? couleursBande(id, pos.length, fr, now) : [], 1));
    const k = lumTete();
    Tete3D.remplit("panneau_droit", img ? img[0] : [], k);
    Tete3D.remplit("panneau_gauche", img ? img[1] : [], k);
    Tete3D.dessine();
    return { st, fr };
  }
  // à plat : côté droit, face, côté gauche, tirés des positions 3D (plat.js)
  Plat.dessine(ctx, LEDS.map((pos, id) => (fr ? couleursBande(id, pos.length, fr, now) : [])), img, lumTete(), video);
  return { st, fr };
}

function etatTexte(t, st, fr) {
  const s = sectionA(t);
  const ligne = (k, v) => `<div class="ligne"><span class="k">${k}</span><span>${v}</span></div>`;
  let h = "";
  if (s) {
    const b = s._brut || {};
    const cartes = b.style ? [].concat(b.style).join(" + ") : "(réglages seuls)";
    h += `<div><b>${b._ || s.mood || ""}</b></div>` + ligne("section", fmt(s.t)) + ligne("cartes", cartes) + ligne("ambiance", s.mood || "");
  } else if (M.choreo) h += "<div><b>règles automatiques</b></div>";
  const tm = timingAt(t);
  h += ligne("tempo", (60000 / tm.bl).toFixed(1) + " BPM" + (tm.kiai ? " · kiai" : ""));
  h += `<div class="sous">tête</div>`;
  h += ligne("expression", st.face == null ? "celle de l'utilisateur" : FACES[st.face]) + ligne("effet", EFFETS[st.effect || 0]) + ligne("luminosité", Math.round((st.bright ?? 1) * 100) + " %");
  if (st.palette) h += ligne("palette", st.palette.split(",").map((c) => `<span class="pastille" style="background:#${c}"></span>`).join(""));
  if (fr) {
    h += `<div class="sous">bandes</div>` + ligne("couleurs", [fr[1], fr[2]].map((c) => `<span class="pastille" style="background:#${c}"></span>`).join("") + (fr[5] === 1 ? " scintille" : "") + (fr[3] > 8 ? ` glitch ${Math.round(fr[3] / 2.55)} %` : ""));
    const noms = ["arche", "oreille D", "fin D", "fin G", "oreille G"], ordre = [0, 4, 1, 3, 2];
    for (const id of ordre) h += `<div class="zone"><span class="k">${noms[id]}</span><div class="barre"><div style="width:${lis.Z[id] / 2.55}%"></div></div><span>${Math.round(lis.Z[id] / 2.55)}</span></div>`;
  }
  $("etat").innerHTML = h;
}

// les timelines et la navigation (souris, clavier) sont dans timeline.js

// ------------------------------------------------------------------ commandes
$("lecture").onclick = () => basculeLecture();
video.onplay = () => ($("lecture").textContent = "⏸ Pause");
video.onpause = () => ($("lecture").textContent = "▶ Lecture");
video.onseeked = () => reinitLissage();
$("son").onchange = () => (video.muted = !$("son").checked);
// volume du son de l'aperçu, bas par défaut (écouteurs)
$("volume").value = localStorage.getItem("volume") ?? 20;
const volume = () => { video.volume = +$("volume").value / 100; $("volumev").textContent = $("volume").value; localStorage.setItem("volume", $("volume").value); };
$("volume").oninput = volume;
volume();
$("vitesse").onchange = () => (video.playbackRate = +$("vitesse").value);
$("lumtete").oninput = () => ($("lumtetev").textContent = $("lumtete").value);
$("avance").value = localStorage.getItem("avance") ?? 60;
$("avancev").textContent = $("avance").value;
$("avance").oninput = () => { $("avancev").textContent = $("avance").value; localStorage.setItem("avance", $("avance").value); };
const choisitMode = (m3) => {
  mode3d = m3;
  $("vue3d").style.display = m3 ? "" : "none"; cv.style.display = m3 ? "none" : "";
  document.querySelectorAll("[data-vue]").forEach((b) => (b.disabled = !m3));
  $("mode3d").classList.toggle("actif", m3); $("modeplat").classList.toggle("actif", !m3);
};
$("mode3d").onclick = () => choisitMode(true);
$("pieces").onchange = () => (Tete3D.pieces.visible = $("pieces").checked);
$("modeplat").onclick = () => choisitMode(false);
document.querySelectorAll("[data-vue]").forEach((b) => (b.onclick = () => Tete3D.vue(b.dataset.vue)));
let dernierTexte = 0;
let derniereMesure = 0, images = 0, ips = 0;
function boucle(now) {
  if (M) {
    bordScrub(); appliqueScrub(now);
    const t = tempsCourant();
    majFenetre(t);
    const { st, fr } = dessine(t, now);
    if (now - dernierTexte > 100) { etatTexte(t, st, fr); dernierTexte = now; }
    dessineVue(t); dessineDetail(t);
    images++;
    if (now - derniereMesure > 1000) { ips = Math.round(images * 1000 / (now - derniereMesure)); images = 0; derniereMesure = now; }
    $("temps").textContent = `${fmt(t)} / ${fmt(M.duree)}`;
    $("ips").textContent = ips + " i/s";
  }
  requestAnimationFrame(boucle);
}
// lancé après le chargement de tous les scripts (timeline.js, editeur.js)
window.addEventListener("DOMContentLoaded", init);
