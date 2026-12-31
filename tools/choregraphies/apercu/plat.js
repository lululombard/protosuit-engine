// La tête à plat (2026-12-03) : trois vues orthographiques tirées des vraies positions 3D (tete/leds.json) : le côté droit du porteur (museau vers le centre), la face, le côté gauche.
// Comme en 3D : panneaux avec le visage calculé par le firmware, arche dans son sillon, fins par leurs 3 zones de
// diffuseur, oreilles éclairées par en dessous par leur ruban, écrans ronds avec la vidéo.
"use strict";

const Plat = (() => {
  let L = null, W = 0, H = 0, vues = [], fond = null, nappe = null, nappeImg = null;
  const FOND_RES = 2;        // le fond (LEDs éteintes) est dessiné une fois, à la résolution du canevas
  // zoom : z, puis décalage (tx, ty) en unités de la vue ; le canevas est en haute résolution (RES)
  const Z = { z: 1, tx: 0, ty: 0 }, RES = 2;
  // (2026-12-05) la toile remplit tout son cadre, à sa vraie taille en pixels ; la scène (W × H) y est centrée à
  // l'échelle « contenir » (b, ox, oy). Avant, la toile avait le format de la scène et était réduite dans le cadre :
  // les bandes noires autour n'en faisaient pas partie, le zoom s'y arrêtait et la souris visait à côté.
  const B = { b: 1, ox: 0, oy: 0 };

  function zoomable(cv) {
    const pos = (e) => {
      const r = cv.getBoundingClientRect();
      const px = (e.clientX - r.left) * cv.width / r.width, py = (e.clientY - r.top) * cv.height / r.height;
      return [(px - B.ox) / B.b, (py - B.oy) / B.b];
    };
    cv.addEventListener("wheel", (e) => {
      e.preventDefault();
      const [x, y] = pos(e), k = Math.exp(-e.deltaY * 0.0015), z = Math.min(12, Math.max(1, Z.z * k));
      // le point sous la souris reste en place
      Z.tx = x - (x - Z.tx) * z / Z.z; Z.ty = y - (y - Z.ty) * z / Z.z; Z.z = z;
      if (z === 1) { Z.tx = 0; Z.ty = 0; }
    }, { passive: false });
    let glisse = null;
    cv.addEventListener("pointerdown", (e) => { glisse = [...pos(e), Z.tx, Z.ty]; cv.setPointerCapture(e.pointerId); cv.style.cursor = "grabbing"; });
    cv.addEventListener("pointermove", (e) => { if (!glisse) return; const [x, y] = pos(e); Z.tx = glisse[2] + x - glisse[0]; Z.ty = glisse[3] + y - glisse[1]; });
    const fin = () => { glisse = null; cv.style.cursor = "grab"; };
    cv.addEventListener("pointerup", fin); cv.addEventListener("pointercancel", fin);
    cv.addEventListener("dblclick", () => { Z.z = 1; Z.tx = 0; Z.ty = 0; });
    cv.style.cursor = "grab";
    cv.title = "molette : zoom · glisser : se déplacer · double-clic : vue entière";
  }
  const GAM = new Float32Array(256);
  for (let i = 0; i < 256; i++) GAM[i] = 255 * Math.pow(i / 255, 1 / 2.2);

  // les trois vues : projection (x, y, z) -> (px, py) et ce qui est du bon côté
  function definitVues(w, h) {
    const sc = 0.82, sf = 0.62;
    const xmin = -200, xmax = 295, zmax = 350, oy = 70;
    const cote = (droite) => ({
      nom: droite ? "côté droit" : "côté gauche",
      p: droite ? (x, y, z) => [10 + (x - xmin) * sc, oy + (zmax - z) * sc]
                : (x, y, z) => [w - 10 - (x - xmin) * sc, oy + (zmax - z) * sc],
      garde: droite ? (y) => y < 2 : (y) => y > -2,
      s: sc, centre: droite ? 10 + 248 * sc : w - 10 - 248 * sc,
    });
    const face = { nom: "face", p: (x, y, z) => [w / 2 + y * sf, oy + 40 + (zmax - z) * sf], garde: () => true, s: sf, centre: w / 2 };
    return [cote(true), face, cote(false)];
  }

  // grille de cellules couvertes par des triangles projetés (une fois) ; c : taille d'une cellule en pixels
  function cellules(v, idx, P, c = 2) {
    const vu = new Map();
    const pts = [];
    for (let i = 0; i < v.length; i += 3) pts.push(P(v[i], v[i + 1], v[i + 2]));
    for (let t = 0; t < idx.length; t += 3) {
      const a = pts[idx[t]], b = pts[idx[t + 1]], d = pts[idx[t + 2]];
      const x0 = Math.floor(Math.min(a[0], b[0], d[0]) / c), x1 = Math.ceil(Math.max(a[0], b[0], d[0]) / c);
      const y0 = Math.floor(Math.min(a[1], b[1], d[1]) / c), y1 = Math.ceil(Math.max(a[1], b[1], d[1]) / c);
      const den = (b[1] - d[1]) * (a[0] - d[0]) + (d[0] - b[0]) * (a[1] - d[1]);
      if (Math.abs(den) < 1e-6) continue;
      for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
        const px = (gx + 0.5) * c, py = (gy + 0.5) * c;
        const l1 = ((b[1] - d[1]) * (px - d[0]) + (d[0] - b[0]) * (py - d[1])) / den;
        const l2 = ((d[1] - a[1]) * (px - d[0]) + (a[0] - d[0]) * (py - d[1])) / den;
        if (l1 < -0.05 || l2 < -0.05 || l1 + l2 > 1.05) continue;
        const k = gx + "," + gy;
        if (!vu.has(k)) vu.set(k, [px, py]);
      }
    }
    return { c, pts: [...vu.values()] };
  }

  // poids de chaque cellule vers les LEDs (distance à l'écran) ; bas : seulement sous la LED (ruban des oreilles)
  function eclairage(cel, ledsPx, sig, bas = false) {
    const poids = [], norme = new Float32Array(cel.pts.length);
    cel.pts.forEach(([x, y], i) => {
      ledsPx.forEach(([lx, ly], j) => {
        if (bas && y < ly - 1) return;
        const d2 = (x - lx) ** 2 + (y - ly) ** 2;
        if (d2 > 9 * sig * sig) return;
        const w = Math.exp(-d2 / (2 * sig * sig));
        poids.push([i, j, w]); norme[i] += w;
      });
    });
    const tri = Array.from(norme).filter((n) => n > 0).sort((a, b) => a - b);
    return { cel, poids, norme, ref: tri[Math.floor(tri.length * 0.6)] || 1 };
  }

  const miroirV = (v) => { const o = Float32Array.from(v); for (let i = 1; i < o.length; i += 3) o[i] = -o[i]; return o; };

  async function init(canvas) {
    W = canvas.width; H = canvas.height;
    canvas.width = W * RES; canvas.height = H * RES;      // plus de pixels, pour zoomer net
    zoomable(canvas);
    const leds = await fetch("/tete/leds.json").then((r) => r.json());
    L = leds;
    vues = definitVues(W, H);
    const dec = (s) => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u.buffer; };
    // le fond : seulement le nom des vues (les pièces ne sont pas utiles ici : on regarde la lumière)
    fond = document.createElement("canvas"); fond.width = W * FOND_RES; fond.height = H * FOND_RES;
    const f = fond.getContext("2d");
    f.scale(FOND_RES, FOND_RES);
    // la lumière des diffuseurs : une image d'une cellule (2 px) par pixel, remplie à chaque image puis agrandie
    nappe = document.createElement("canvas"); nappe.width = W / 2; nappe.height = H / 2;
    nappeImg = nappe.getContext("2d").createImageData(nappe.width, nappe.height);
    const oreille = L.maillage_oreille_droite;
    f.fillStyle = "#6b6b80"; f.font = "13px system-ui"; f.textAlign = "center";
    for (const V of vues) f.fillText(V.nom, V.centre, H - 12);
    // ce qui s'éclaire, par vue
    for (const V of vues) {
      const pj = (a) => a.map(([x, y, z]) => V.p(x, y, z));
      V.panneaux = [["panneau_droit", 0], ["panneau_gauche", 1]].filter(([k]) => V.garde(L[k][300][1])).map(([k, cam]) => ({ cam, px: pj(L[k]) }));
      V.arche = L.arche.map((p, i) => [i, V.p(...p)]).filter(([i]) => V.garde(L.arche[i][1]));
      V.zones = [];
      for (const [k, id, miroir] of [["fin_droite", 2, true], ["fin_gauche", 3, false]]) {
        if (!V.garde(L[k][0][1])) continue;
        const ledsPx = pj(L[k]);
        // les 3 zones du diffuseur, en une seule nappe : la lumière passe d'une zone à l'autre
        const cels = { c: 2, pts: [] };
        for (const z of L.diffuseurs_fin_gauche) {
          const v = miroir ? miroirV(z.v) : z.v;
          cels.pts.push(...cellules(v, z.i, V.p, 2).pts);
        }
        V.zones.push({ id, fond: 0.05, ...eclairage(cels, ledsPx, 12 * V.s) });
      }
      for (const [k, id, miroir] of [["oreille_droite", 1, false], ["oreille_gauche", 4, true]]) {
        if (!V.garde(L[k][20][1])) continue;
        const v = miroir ? miroirV(oreille.v) : oreille.v;
        const ledsPx = pj(L[k]);
        V.zones.push({ id, fond: 0, leds: ledsPx, ...eclairage(cellules(v, oreille.i, V.p, 2), ledsPx, 22 * V.s, true) });
      }
      V.ecrans = [];
      for (const [k, e] of Object.entries(L.ecrans)) {
        if (!V.garde(e.centre[1])) continue;
        const n = e.normale, c = V.p(...e.centre);
        // un cercle vu de biais : une ellipse (axes approchés par la projection de deux diamètres)
        const haut = [0, 0, 1], dro = [n[1] * haut[2] - n[2] * haut[1], n[2] * haut[0] - n[0] * haut[2], n[0] * haut[1] - n[1] * haut[0]];
        const a = V.p(e.centre[0] + dro[0] * e.rayon, e.centre[1] + dro[1] * e.rayon, e.centre[2] + dro[2] * e.rayon);
        const b = V.p(e.centre[0], e.centre[1], e.centre[2] + e.rayon);
        V.ecrans.push({ c, rx: Math.hypot(a[0] - c[0], a[1] - c[1]), ry: Math.hypot(b[0] - c[0], b[1] - c[1]), miroir: k === "droit" });
      }
    }
    // précalculs pour chaque image : poids à plat, facteur d'atténuation rangé dedans, index des pixels de la nappe
    for (const V of vues) for (const Zn of V.zones) {
      const P = new Float32Array(Zn.poids.length * 3);
      Zn.poids.forEach(([i, j, w], q) => { const n = Zn.norme[i]; P[q * 3] = i; P[q * 3 + 1] = j; P[q * 3 + 2] = n > 0 ? w * Math.min(1, n / Zn.ref) / n : 0; });
      Zn.P = P;
      Zn.acc = new Float32Array(Zn.cel.pts.length * 3);
      Zn.pix = Int32Array.from(Zn.cel.pts, ([x, y]) => { const gx = Math.floor(x / 2), gy = Math.floor(y / 2); return gx >= 0 && gy >= 0 && gx < nappe.width && gy < nappe.height ? (gy * nappe.width + gx) * 4 : -1; });
      // fond des diffuseurs des fins (plastique blanc éteint) dans le fond
      if (Zn.fond) { f.fillStyle = "#15161c"; for (const [x, y] of Zn.cel.pts) f.fillRect(x - 1, y - 1, 2.5, 2.5); }
    }
    // LEDs des panneaux éteintes
    f.fillStyle = "#0e0f13";
    for (const V of vues) for (const P of V.panneaux) {
      const r = Math.max(1.2, 4.4 * V.s) / 2;
      for (const [x, y] of P.px) { f.beginPath(); f.arc(x, y, r, 0, 6.283); f.fill(); }
    }
  }
  const COUL = new Map();     // chaînes de couleur déjà construites

  const coul = (r, g, b, k = 1) => {
    const c = (GAM[Math.min(255, r * k | 0)] << 16) | (GAM[Math.min(255, g * k | 0)] << 8) | GAM[Math.min(255, b * k | 0)];
    let s = COUL.get(c);
    if (!s) { s = "#" + c.toString(16).padStart(6, "0"); if (COUL.size > 50000) COUL.clear(); COUL.set(c, s); }
    return s;
  };

  // bandes : couleurs par bande dans l'ordre du firmware ESP32 ; img : [caméra 0, caméra 1] ; k : luminosité tête
  function dessine(ctx, bandes, img, k, video) {
    if (!fond) return;
    const cv = ctx.canvas, dpr = window.devicePixelRatio || 1;
    if (cv.dataset.remplit !== undefined && cv.clientWidth > 0 && cv.clientHeight > 0) {   // <canvas data-remplit>
      const cw = Math.round(cv.clientWidth * dpr), ch = Math.round(cv.clientHeight * dpr);
      if (cv.width !== cw || cv.height !== ch) { cv.width = cw; cv.height = ch; }
    }
    B.b = Math.min(cv.width / W, cv.height / H); B.ox = (cv.width - W * B.b) / 2; B.oy = (cv.height - H * B.b) / 2;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#050507"; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.setTransform(B.b * Z.z, 0, 0, B.b * Z.z, B.ox + B.b * Z.tx, B.oy + B.b * Z.ty);
    ctx.drawImage(fond, 0, 0, W, H);
    ctx.globalCompositeOperation = "lighter";
    // diffuseurs des fins et intérieur des oreilles : écrits pixel par pixel dans la nappe, posée en une fois
    const D = nappeImg.data;
    D.fill(0);
    for (const V of vues) for (const Zn of V.zones) {
      const c = bandes[Zn.id] || [], acc = Zn.acc, P = Zn.P, pix = Zn.pix;
      acc.fill(0);
      for (let q = 0; q < P.length; q += 3) {
        const cc = c[P[q + 1]]; if (!cc) continue;
        const i = P[q] * 3, w = P[q + 2] * 0.85;
        acc[i] += w * cc[0]; acc[i + 1] += w * cc[1]; acc[i + 2] += w * cc[2];
      }
      for (let i = 0; i < pix.length; i++) {
        const o = pix[i]; if (o < 0) continue;
        const r = acc[i * 3] | 0, g = acc[i * 3 + 1] | 0, b = acc[i * 3 + 2] | 0;
        if (r + g + b < 2) continue;
        D[o] = Math.max(D[o], GAM[r > 255 ? 255 : r]); D[o + 1] = Math.max(D[o + 1], GAM[g > 255 ? 255 : g]); D[o + 2] = Math.max(D[o + 2], GAM[b > 255 ? 255 : b]); D[o + 3] = 255;
      }
    }
    nappe.getContext("2d").putImageData(nappeImg, 0, 0);
    ctx.drawImage(nappe, 0, 0, W, H);
    for (const V of vues) {
      for (const Zn of V.zones) {
        const c = bandes[Zn.id] || [];
        if (Zn.leds) Zn.leds.forEach(([x, y], j) => { const cc = c[j]; if (cc && cc[0] + cc[1] + cc[2] > 6) { ctx.fillStyle = coul(cc[0], cc[1], cc[2]); ctx.fillRect(x - 1, y - 1, 2, 2); } });
      }
      // arche, dans son sillon
      const a = bandes[0] || [];
      for (const [i, [x, y]] of V.arche) { const cc = a[i]; if (!cc || cc[0] + cc[1] + cc[2] < 6) continue; ctx.fillStyle = coul(cc[0], cc[1], cc[2], 0.6); ctx.fillRect(x - 1.2, y - 1.2, 2.4, 2.4); }
    }
    ctx.globalCompositeOperation = "source-over";
    for (const V of vues) {
      // panneaux : le visage calculé par le firmware, derrière la visière
      for (const P of V.panneaux) {
        const im = img ? img[P.cam] : null, r = Math.max(1.2, 4.4 * V.s);     // WS2812B : 5 mm, pas de 5 mm
        if (!im) continue;                     // les LEDs éteintes sont dans le fond
        P.px.forEach(([x, y], i) => {
          const R = im[i * 3], G = im[i * 3 + 1], B = im[i * 3 + 2];
          if (R + G + B < 3) return;
          ctx.fillStyle = coul(R, G, B, k * 0.8);
          ctx.beginPath(); ctx.arc(x, y, r / 2, 0, 6.283); ctx.fill();
        });
      }
      // écrans ronds : la vidéo
      for (const E of V.ecrans) {
        // video : la vidéo, ou une autre source (la toile des shaders de l'éditeur v2)
        const estVideo = video instanceof HTMLVideoElement;
        if (E.rx < 3 || !video || (estVideo && (video.readyState < 2 || !video.videoWidth))) continue;
        ctx.save();
        ctx.beginPath(); ctx.ellipse(E.c[0], E.c[1], E.rx, E.ry, 0, 0, 6.283); ctx.clip();
        const vw = estVideo ? video.videoWidth : video.width, vh = estVideo ? video.videoHeight : video.height, sc = Math.max(2 * E.rx / vw, 2 * E.ry / vh);
        ctx.translate(E.c[0], E.c[1]);
        ctx.drawImage(video, -vw * sc / 2, -vh * sc / 2, vw * sc, vh * sc);
        ctx.restore();
      }
    }
  }

  return { init, dessine };
})();
