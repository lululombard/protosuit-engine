// Timelines et navigation de l'aperçu (2026-12-03) : la vue d'ensemble (en haut) et le détail, plus le clavier.
//
// Détail :
//   molette                       se promener dans le morceau (gauche / droite)
//   Ctrl ou Maj + molette         zoom, autour de la souris
//   clic tenu (sous les sections) se balader : la tête de lecture suit la souris (bord : ça défile)
//   bande des sections            clic : choisir la section à éditer ; glisser une limite : la déplacer
//                                 double-clic : zoomer sur la section ; survol : ce qui forme la section
//   clic droit                    menu (nouvelle section, accent, dupliquer, supprimer, zoom...)
// Vue d'ensemble : le cadre blanc montre ce que le détail affiche ; le glisser pour déplacer le détail ;
//   cliquer ailleurs (ou tenir) pour se déplacer dans le morceau.
// Clavier (partout sauf dans un champ de texte) : Espace lecture / pause, ← → un temps, Maj+← → une mesure,
//   Page↑ / Page↓ section précédente / suivante, Début / Fin, F : le détail suit la lecture.
"use strict";

const COUL_NOTE = (o) => (o.type & 8) ? "#b060ff" : (o.hs & 4) ? "#ffd23c" : (o.hs & 8) ? "#ff5050" : (o.hs & 2) ? "#4fd8ff" : (o.type & 2) ? "#5c7cff" : "#e8e8e8";
const TEINTES = ["#2b2f45", "#3a2b45", "#2b453a", "#45402b", "#452b2b", "#2b3f45"];
const DH = { haut: 40, notes: 56, voies: 5, voie: 13, tete: 22 };

// ------------------------------------------------------------------ la fenêtre du détail
// elle suit la tête de lecture tant qu'on ne la déplace pas ; pendant la lecture, elle la rattrape si elle sort
const V = { t0: 0, span: 4000, suit: true };
let scrub = null;                 // balade en cours : {fx, ms}
function majFenetre(t) {
  if (V.suit) { V.span = zoomBars * 4 * timingAt(t).bl; V.t0 = t - V.span * 0.35; return; }
  const c = V.t0 + V.span / 2, span = zoomBars * 4 * timingAt(c).bl;
  if (Math.abs(span - V.span) > 1) { V.span = span; V.t0 = c - span / 2; }
  if (!video.paused && !scrub && (t < V.t0 || t > V.t0 + V.span)) suivre();
}
function fenetreDetail() { return V; }
function suivre() { V.suit = true; }
function bornesFenetre() { V.t0 = Math.max(-V.span * 0.4, Math.min(M.duree - V.span * 0.6, V.t0)); }
function zoomAutour(ms, k) {
  const f = (ms - V.t0) / V.span;
  zoomBars = Math.min(64, Math.max(0.5, zoomBars * k));
  V.span = zoomBars * 4 * timingAt(ms).bl;
  if (!V.suit) { V.t0 = ms - f * V.span; bornesFenetre(); }
}
// temps affiché : pendant une balade, là où est la souris (la vidéo suit dès qu'elle peut)
const tempsCourant = () => (scrub ? scrub.ms : video.currentTime * 1000);
function vaA(ms) {
  ms = Math.max(0, Math.min(M.duree, ms));
  video.currentTime = ms / 1000;
  reinitLissage();
  if (window.Ed) Ed.suit(ms);
}

// ------------------------------------------------------------------ dessin
function tailleCanevas(c, h) {
  const dpr = devicePixelRatio, W = Math.round(c.clientWidth * dpr), H = Math.round(h * dpr);
  if (c.width !== W) c.width = W;                  // changer la taille efface et réalloue : seulement si besoin
  if (c.height !== H) c.height = H;
  if (c.style.height !== h + "px") c.style.height = h + "px";
  return [W, H];
}

// les 5 zones compilées, image par image : une image de (nombre d'images) x 6 pixels, faite une fois par chorégraphie
function imageVoies() {
  if (M._voies && M._voies.src === M.choreo) return M._voies.cv;
  const S = M.choreo.strips, n = S.length, cv = document.createElement("canvas");
  cv.width = n; cv.height = 6;
  const g = cv.getContext("2d"), im = g.createImageData(n, 6), d = im.data;
  for (let k = 0; k < n; k++) {
    const fr = S[k], A = hex(fr[1]), B = hex(fr[2]), base = blend(A, B, fr[4]);
    for (let z = 0; z < 5; z++) {
      const v = (fr.length > 6 ? fr[6 + z] : 255) / 255, o = (z * n + k) * 4;
      d[o] = base[0] * v; d[o + 1] = base[1] * v; d[o + 2] = base[2] * v; d[o + 3] = 255;
    }
    const o = (5 * n + k) * 4;
    d[o] = d[o + 1] = d[o + 2] = 255; d[o + 3] = fr[3] > 8 ? Math.min(255, fr[3] * 0.64) : 0;
  }
  g.putImageData(im, 0, 0);
  M._voies = { src: M.choreo, cv };
  return cv;
}

function sectionIndexA(t) {
  let i = -1;
  for (let k = 0; k < M.sections.length; k++) { if (M.sections[k].t > t) break; i = k; }
  return i;
}

// vue d'ensemble : le fond (sections, kiai, notes) est dessiné une fois par chorégraphie et par largeur
function dessineVue(t) {
  const [W, H] = tailleCanevas(vue, 44), c = vue.getContext("2d"), dpr = devicePixelRatio;
  const X = (ms) => ms / M.duree * W;
  const cle = [M.choreo, M.sections, W, H];
  if (!M._fondVue || M._fondVue.cle.some((x, i) => x !== cle[i])) {
    const f = document.createElement("canvas"); f.width = W; f.height = H;
    const g = f.getContext("2d");
    M.sections.forEach((s, i) => { const n = M.sections[i + 1]; g.fillStyle = TEINTES[i % TEINTES.length]; g.fillRect(X(s.t), 0, X(n ? n.t : M.duree) - X(s.t), H); g.fillStyle = "#ffffff30"; g.fillRect(X(s.t), 0, 1, H); });
    const tps = M.beatmap ? M.beatmap.timing : [];
    tps.forEach((tp, i) => { if (tp.kiai) { const n = tps.slice(i + 1).find((x) => !x.kiai); g.fillStyle = "rgba(255,120,220,.25)"; g.fillRect(X(tp.t), 0, X(n ? n.t : M.duree) - X(tp.t), H); } });
    for (const o of M.notes) { g.fillStyle = COUL_NOTE(o); g.fillRect(X(o.t), H * 0.55, Math.max(1, X(o.fin) - X(o.t)), H * 0.35); }
    M._fondVue = { cle, f };
  }
  c.clearRect(0, 0, W, H);
  c.drawImage(M._fondVue.f, 0, 0);
  // la section en cours, plus claire
  const i = sectionIndexA(t);
  if (i >= 0) { const s = M.sections[i], n = M.sections[i + 1]; c.fillStyle = "rgba(255,255,255,.10)"; c.fillRect(X(s.t), 0, X(n ? n.t : M.duree) - X(s.t), H); }
  if (window.Ed) Ed.dessineVue(c, X, H);
  // ce que le détail montre
  c.fillStyle = "rgba(255,255,255,.12)"; c.fillRect(X(V.t0), 0, X(V.t0 + V.span) - X(V.t0), H);
  c.strokeStyle = "#ffffffcc"; c.lineWidth = 1.5 * dpr; c.strokeRect(X(V.t0), 1, X(V.t0 + V.span) - X(V.t0), H - 2);
  c.fillStyle = "#fff"; c.fillRect(X(t) - 1, 0, 2 * dpr, H);
}

// Le détail : les sections (ce qui les forme : nom, cartes), la beatmap, puis ce que la chorégraphie compilée fait
// vraiment : les 5 zones (luminosité x couleur, image par image) et les changements de la tête. Le compilateur ajoute
// des choses que la beatmap ne note pas (pulsations sur chaque temps selon les cartes, respiration, alternances,
// glitchs...) : elles apparaissent ici.
function dessineDetail(t) {
  const Ht = DH.haut + DH.notes + DH.voies * DH.voie + DH.tete + 8;
  const [W, H] = tailleCanevas(detail, Ht), c = detail.getContext("2d"), dpr = devicePixelRatio;
  const { t0, span } = V, X = (ms) => (ms - t0) / span * W;
  c.clearRect(0, 0, W, H);
  const yN = DH.haut * dpr, yV = (DH.haut + DH.notes) * dpr, yT = yV + DH.voies * DH.voie * dpr;
  const cour = sectionIndexA(t);
  // sections : bande du haut (n°, nom, cartes), la section en cours plus claire, limites sur toute la hauteur
  M.sections.forEach((s, i) => {
    const n = M.sections[i + 1], a = Math.max(X(s.t), 0), b = Math.min(X(n ? n.t : M.duree), W);
    if (b <= 0 || a >= W) return;
    c.fillStyle = TEINTES[i % TEINTES.length]; c.fillRect(a, 0, b - a, yN);
    if (i === cour) { c.fillStyle = "rgba(255,255,255,.13)"; c.fillRect(a, 0, b - a, yN); c.fillStyle = "rgba(255,255,255,.035)"; c.fillRect(a, yN, b - a, H - yN); }
    c.save(); c.beginPath(); c.rect(a, 0, b - a - 4 * dpr, yN); c.clip();
    const br = s._brut || {}, x = Math.max(a, 0) + 6 * dpr;
    c.fillStyle = i === cour ? "#fff" : "#d8d8e4"; c.font = `600 ${12 * dpr}px system-ui`;
    c.fillText(`${i + 1} · ${br._ || s.mood || "section"}`, x, 16 * dpr);
    c.fillStyle = "#9a9ab4"; c.font = `${11 * dpr}px system-ui`;
    c.fillText(br.style ? [].concat(br.style).join(" + ") : "(réglages seuls)", x, 32 * dpr);
    c.restore();
    if (X(s.t) >= 0) { c.fillStyle = "#ffffff55"; c.fillRect(X(s.t), 0, 1 * dpr, H); }
  });
  // grille de temps (selon les lignes rouges)
  for (let ms = t0 - (t0 % 10); ms < t0 + span; ) {
    const q = timingAt(ms), k = Math.ceil((ms - q.rs) / q.bl - 1e-6), bt = q.rs + k * q.bl;
    if (bt >= t0 + span) break;
    const mesure = (k % 4 === 0);
    c.fillStyle = mesure ? "#3a3a4a" : "#24242e"; c.fillRect(X(bt), yN, mesure ? 2 : 1, H - yN);
    ms = bt + 1;
  }
  for (const o of M.notes) {
    if (o.fin < t0 || o.t > t0 + span) continue;
    const y = yN + DH.notes / 2 * dpr, col = COUL_NOTE(o);
    if (o.fin > o.t) { c.fillStyle = col + "88"; c.fillRect(X(o.t), y - 6 * dpr, X(o.fin) - X(o.t), 12 * dpr); }
    c.fillStyle = col; c.beginPath(); c.arc(X(o.t), y, ((o.hs & 12) ? 8 : 6) * dpr, 0, 6.283); c.fill();
    if (o.type & 4) { c.fillStyle = "#fff"; c.fillRect(X(o.t) - 1, yN + 4 * dpr, 2, 10 * dpr); }
  }
  const noms = ["arche", "oreille G", "oreille D", "fin G", "fin D"];
  if (M.choreo) {
    const img = imageVoies(), fps = M.choreo.fps, n = M.choreo.strips.length;
    const k0 = Math.max(0, Math.floor(t0 / 1000 * fps)), k1 = Math.min(n, Math.ceil((t0 + span) / 1000 * fps) + 1);
    if (k1 > k0) {
      const xa = X(k0 * 1000 / fps), xb = X(k1 * 1000 / fps);
      c.imageSmoothingEnabled = false;
      for (let z = 0; z < 5; z++) c.drawImage(img, k0, z, k1 - k0, 1, xa, yV + (z * DH.voie + 1) * dpr, xb - xa, (DH.voie - 2) * dpr);
      c.drawImage(img, k0, 5, k1 - k0, 1, xa, yV, xb - xa, 2 * dpr);
    }
    // la tête : expressions, effets, palette
    c.font = `${11 * dpr}px system-ui`;
    const libre = { face: -1e9, effect: -1e9 };       // pas d'étiquettes les unes sur les autres
    for (const [et, p, v] of M.choreo.head) {
      if (et < t0 || et > t0 + span || p === "bright") continue;
      const x = X(et);
      if (p === "palette") { v.split(",").forEach((h, i) => { c.fillStyle = "#" + h; c.fillRect(x + i * 6 * dpr, yT + 3 * dpr, 6 * dpr, 6 * dpr); }); continue; }
      c.fillStyle = p === "face" ? "#e8e8f0" : "#ffb04f"; c.fillRect(x, yT, 2, DH.tete * dpr);
      const txt = p === "face" ? FACES[v] : (v ? EFFETS[v] : "sans effet");
      if (x > libre[p]) { c.fillText(txt, x + 4 * dpr, yT + (p === "face" ? 19 : 9) * dpr); libre[p] = x + c.measureText(txt).width + 10 * dpr; }
    }
  }
  c.fillStyle = "#8a8aa0"; c.font = `${10 * dpr}px system-ui`;
  noms.forEach((nm, z) => c.fillText(nm, 4 * dpr, yV + (z * DH.voie + 10) * dpr));
  c.fillText("tête", 4 * dpr, yT + 19 * dpr);
  if (window.Ed) Ed.dessineDetail(c, X, dpr, W, H);
  c.fillStyle = "#fff"; c.fillRect(X(t) - 1, yN, 2 * dpr, H);
  if (!V.suit) { c.fillStyle = "#8a8aa0"; c.font = `${10 * dpr}px system-ui`; c.textAlign = "right"; c.fillText("F : suivre la lecture", W - 6 * dpr, yN + 12 * dpr); c.textAlign = "left"; }
}

// ------------------------------------------------------------------ ce qui forme une section (survol de la bande)
const bulle = document.createElement("div");
bulle.id = "bulle"; document.body.append(bulle);
const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
function decritSection(i) {
  const s = M.sections[i], br = s._brut || {}, n = M.sections[i + 1], fin = n ? n.t : M.duree;
  const r0 = M.redLines[0], mes = (fin - s.t) / (4 * timingAt(Math.max(s.t, r0 ? r0.t : 0)).bl);
  const P = STY.parametres || {}, cs = br.style ? [].concat(br.style) : [];
  const v = (k) => s[k];
  const pastille = (h) => `<span class="pastille" style="background:#${h}"></span>`;
  const lignes = [];
  lignes.push(`<b>${i + 1} · ${esc(br._ || s.mood || "section")}</b> <span class="doux">${fmt(s.t)} → ${fmt(fin)} · ${mes.toFixed(mes % 1 ? 1 : 0)} mesures</span>`);
  lignes.push(cs.length ? "cartes : " + cs.map((c) => `<b>${esc(c)}</b>${STY.styles[c] ? ` <span class="doux">(${esc(STY.styles[c].description)})</span>` : ""}`).join(" + ") : "<span class=doux>aucune carte</span>");
  const ici = Object.keys(br).filter((k) => !["t", "style", "_"].includes(k));
  if (ici.length) lignes.push("réglé dans la section : " + ici.map((k) => `<b>${esc(k)}</b>`).join(", "));
  const r = [];
  r.push(`ambiance <b>${esc(v("mood") || "-")}</b>`);
  if (v("faces")) r.push("expressions <b>" + v("faces").map((f) => FACES[f]).join(", ") + "</b>" + (v("faces").length > 1 ? ` (toutes les ${v("every") || 2} mesures)` : ""));
  if (v("effect")) r.push(`effet <b>${EFFETS[v("effect")]}</b>`);
  r.push("couleurs " + (v("colors") ? v("colors").map(pastille).join("") : "<b>du clip</b>"));
  r.push(`oreilles <b>${esc(v("ears") || "off")}</b>`);
  if (v("swap")) r.push(`noir / blanc : claps → ${v("swap").clap.join("+")}, notes → ${v("swap").note.join("+")}`);
  for (const [k, txt] of [["lr", "gauche / droite"], ["alt", "claps / notes alternés"], ["beats", "coup sur chaque temps"], ["flicker", "scintille"], ["silent", "silence"]]) if (v(k)) r.push(`<b>${txt}</b>`);
  if (v("rolls") && v("rolls") !== "none") r.push(`rafales <b>${v("rolls")}</b>`);
  if (v("holds") && v("holds") !== "default") r.push(`notes tenues <b>${v("holds")}</b>`);
  if (v("level") != null) r.push(`fond ${Math.round(v("level") * 100)} %`);
  lignes.push("résultat : " + r.join(" · "));
  return lignes.map((l) => `<div>${l}</div>`).join("");
}

// ------------------------------------------------------------------ menu du clic droit
const menu = document.createElement("div");
menu.id = "menu"; document.body.append(menu);
function ouvreMenu(x, y, items) {
  menu.innerHTML = "";
  for (const it of items) {
    if (it === "-") { menu.append(Object.assign(document.createElement("hr"))); continue; }
    const b = document.createElement("button");
    b.textContent = it.txt; b.disabled = !!it.off;
    if (it.raccourci) { const k = document.createElement("kbd"); k.textContent = it.raccourci; b.append(k); }
    b.onclick = () => { fermeMenu(); it.fn(); };
    menu.append(b);
  }
  menu.style.display = "block";
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.min(x, innerWidth - r.width - 4) + "px";
  menu.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 4)) + "px";
}
function fermeMenu() { menu.style.display = "none"; }
window.addEventListener("pointerdown", (e) => { if (!menu.contains(e.target)) fermeMenu(); }, true);

function itemsMenu(ms) {
  const i = sectionIndexA(ms), s = M.sections[i];
  const out = window.Ed ? Ed.menu(ms) : [];
  if (out.length) out.push("-");
  out.push({ txt: "Lire depuis ici", fn: () => { vaA(ms); suivre(); video.play(); } });
  if (s) out.push({ txt: "Zoomer sur cette section", fn: () => zoomSection(i) });
  out.push({ txt: "Suivre la lecture", raccourci: "F", fn: suivre, off: V.suit });
  return out;
}
function zoomSection(i) {
  const s = M.sections[i], n = M.sections[i + 1], fin = n ? n.t : M.duree;
  zoomBars = Math.min(64, Math.max(0.5, (fin - s.t) / (4 * timingAt(s.t).bl) * 1.15));
  V.suit = false; V.span = zoomBars * 4 * timingAt(s.t).bl; V.t0 = s.t - (V.span - (fin - s.t)) / 2;
}

// ------------------------------------------------------------------ souris : détail
const posDans = (cvs, e) => { const r = cvs.getBoundingClientRect(); return { fx: (e.clientX - r.left) / r.width, y: e.clientY - r.top }; };
const msDetail = (fx) => V.t0 + fx * V.span;

detail.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || !M) return;
  const p = posDans(detail, e);
  if (p.y <= DH.haut) return;                       // la bande des sections : editeur.js
  e.preventDefault();
  detail.setPointerCapture(e.pointerId);
  V.suit = false;
  scrub = { fx: p.fx, ms: msDetail(p.fx), lisait: !video.paused };
  vaA(scrub.ms);
});
detail.addEventListener("pointermove", (e) => {
  if (!M) return;
  const p = posDans(detail, e);
  if (scrub) { scrub.fx = p.fx; scrub.ms = Math.max(0, Math.min(M.duree, msDetail(p.fx))); return; }
  // survol de la bande : ce qui forme la section
  if (p.y >= 0 && p.y <= DH.haut && !(window.Ed && Ed.glisseEnCours())) {
    const i = sectionIndexA(msDetail(p.fx));
    if (i >= 0) {
      if (bulle.dataset.i !== String(i) || bulle.dataset.v !== String(M.sections.length)) { bulle.innerHTML = decritSection(i); bulle.dataset.i = i; bulle.dataset.v = M.sections.length; }
      bulle.style.display = "block";
      const r = bulle.getBoundingClientRect();
      bulle.style.left = Math.min(e.clientX + 14, innerWidth - r.width - 6) + "px";
      bulle.style.top = (detail.getBoundingClientRect().top - r.height - 8) + "px";
      return;
    }
  }
  bulle.style.display = "none";
});
detail.addEventListener("pointerleave", () => (bulle.style.display = "none"));
const finScrub = () => {
  if (!scrub) return;
  vaA(scrub.ms);
  scrub = null;
};
detail.addEventListener("pointerup", finScrub);
detail.addEventListener("pointercancel", finScrub);
detail.addEventListener("dblclick", (e) => {
  const p = posDans(detail, e);
  if (p.y <= DH.haut) { const i = sectionIndexA(msDetail(p.fx)); if (i >= 0) zoomSection(i); }
});
detail.addEventListener("wheel", (e) => {
  if (!M) return;
  e.preventDefault();
  const p = posDans(detail, e);
  if (e.ctrlKey || e.shiftKey) {
    const d = e.deltaY || e.deltaX;
    zoomAutour(msDetail(p.fx), d > 0 ? 1.2 : 1 / 1.2);
    return;
  }
  const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
  const px = e.deltaMode === 1 ? d * 33 : e.deltaMode === 2 ? d * 400 : d;
  V.suit = false;
  V.t0 += px / 100 * V.span * 0.12;
  bornesFenetre();
}, { passive: false });
detail.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  if (!M) return;
  ouvreMenu(e.clientX, e.clientY, itemsMenu(msDetail(posDans(detail, e).fx)));
});

// ------------------------------------------------------------------ souris : vue d'ensemble
let glisseVue = null;
vue.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || !M) return;
  const ms = posDans(vue, e).fx * M.duree;
  vue.setPointerCapture(e.pointerId);
  if (ms >= V.t0 && ms <= V.t0 + V.span) { glisseVue = { mode: "cadre", ecart: ms - V.t0 }; V.suit = false; }
  else { glisseVue = { mode: "tete" }; vaA(ms); suivre(); }
});
vue.addEventListener("pointermove", (e) => {
  if (!M) return;
  const ms = Math.max(0, Math.min(M.duree, posDans(vue, e).fx * M.duree));
  if (!glisseVue) { vue.style.cursor = ms >= V.t0 && ms <= V.t0 + V.span ? "grab" : "pointer"; return; }
  if (glisseVue.mode === "cadre") { V.t0 = ms - glisseVue.ecart; bornesFenetre(); vue.style.cursor = "grabbing"; }
  else vaA(ms);
});
const finVue = () => (glisseVue = null);
vue.addEventListener("pointerup", finVue);
vue.addEventListener("pointercancel", finVue);
vue.addEventListener("wheel", (e) => {
  if (!M) return;
  e.preventDefault();
  const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
  V.suit = false; V.t0 += Math.sign(d) * V.span * 0.5; bornesFenetre();
}, { passive: false });
vue.addEventListener("contextmenu", (e) => { e.preventDefault(); if (M) ouvreMenu(e.clientX, e.clientY, itemsMenu(posDans(vue, e).fx * M.duree)); });

// pendant une balade près d'un bord, le détail défile
function bordScrub() {
  if (!scrub) return;
  const v = scrub.fx < 0.04 ? -1 : scrub.fx > 0.96 ? 1 : 0;
  if (!v) return;
  V.t0 += v * V.span * 0.015; bornesFenetre();
  scrub.ms = Math.max(0, Math.min(M.duree, msDetail(Math.max(0, Math.min(1, scrub.fx)))));
}
let dernierSeek = 0;
function appliqueScrub(now) {        // la vidéo suit la souris, sans la noyer de demandes
  if (!scrub || now - dernierSeek < 50) return;
  if (Math.abs(video.currentTime * 1000 - scrub.ms) > 30) { video.currentTime = scrub.ms / 1000; reinitLissage(); }
  dernierSeek = now;
}

// ------------------------------------------------------------------ clavier
function basculeLecture() {
  if (video.paused) { suivre(); video.play(); } else video.pause();
}
const estTexte = (el) => (el.tagName === "INPUT" && /^(text|number|search|email|url)$/.test(el.type)) || el.tagName === "TEXTAREA" || el.isContentEditable;
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { fermeMenu(); bulle.style.display = "none"; }
  if (window.Ed && Ed.clavier(e)) return;
  if (estTexte(e.target) || !M) return;
  if (e.code === "Space") {
    // espace = lecture / pause, quel que soit l'élément qui a le focus (case à cocher, bouton, réglage...)
    e.preventDefault();
    if (e.target !== document.body && e.target.blur) e.target.blur();
    if (!e.repeat) basculeLecture();
    return;
  }
  if (e.target.tagName === "SELECT" || (e.target.tagName === "INPUT" && e.target.type === "range")) return;   // leurs flèches
  const t = video.currentTime * 1000, tm = timingAt(t);
  const saut = (ms) => { e.preventDefault(); vaA(ms); suivre(); };
  if (e.code === "ArrowLeft" || e.code === "ArrowRight") {
    const d = (e.code === "ArrowRight" ? 1 : -1) * tm.bl * (e.shiftKey ? 4 : 1);
    return saut(t + d);
  }
  if (e.code === "Home") return saut(0);
  if (e.code === "End") return saut(M.duree - 1000);
  if (e.code === "PageDown" || e.code === "PageUp") {
    const i = sectionIndexA(t + 1), j = e.code === "PageDown" ? i + 1 : (t - (M.sections[i] ? M.sections[i].t : 0) > 800 ? i : i - 1);
    if (M.sections[j]) return saut(M.sections[j].t);
    return;
  }
  if (e.code === "KeyF" && !e.ctrlKey) { e.preventDefault(); suivre(); }
}, true);
// la touche relâchée ne doit pas non plus cocher / cliquer l'élément qui avait le focus
window.addEventListener("keyup", (e) => { if (e.code === "Space" && !estTexte(e.target)) e.preventDefault(); }, true);
// après un clic sur un bouton ou une case, le focus repart (sinon espace « colle » à l'élément)
document.addEventListener("click", (e) => {
  const el = e.target.closest && e.target.closest("button, input[type=checkbox]");
  if (el && !el.closest("#menu")) setTimeout(() => el.blur(), 0);
});
