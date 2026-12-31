// Le moteur LED v2 en JavaScript (2026-12-05) : la même chose que firmware/esp32/lib/leds2 (leds2.cpp, briques.cpp,
// bruit2.h), ligne pour ligne, pour l'aperçu et l'éditeur. Conception : MOTEUR-LED-V2.md. Montage et briques :
// leds2/catalogue.json (leds2_catalogue.js). Concordance avec le C++ : moteur/leds2_pc/concordance.sh.
// Navigateur (window.Leds2, après leds2_catalogue.js) et node (module.exports).
(function (racine) {
  "use strict";
  const CAT = typeof module !== "undefined" && module.exports ? require("./leds2_catalogue.js") : racine.LEDS2_CATALOGUE;
  const SO = CAT.montage.sorties;
  const NB_SORTIES = SO.length, NB_CALQUES = 6, NB_MODS = 4, MAX_PARAMS = 8, NB_LECTURES = 4;
  const NIVEAU = 0xf0, MOD_I = 8, DUREE_MS = 0x8000;
  const LEDS = SO.map((s) => s.leds), MILIEU = SO.map((s) => s.milieu), GRAINE = SO.map((s) => s.graine);
  const DEBUT = []; { let d = 0; for (const n of LEDS) { DEBUT.push(d); d += n; } }
  const TOTAL = LEDS.reduce((a, b) => a + b, 0);
  const OKLAB = 16, PERCUE = 32, GAMMA = 2.2;
  const AUCUNE = 0, REMPLACE = 0, AJOUTE = 1, MAXI = 2, MULTIPLIE = 3;
  const BR = {};   // brique -> {genre, defauts[8]}
  for (const b of CAT.briques) {
    const d = new Array(MAX_PARAMS).fill(0);
    for (const p of b.params) d[p.n] = p.defaut;
    BR[b.n] = { nom: b.nom, genre: b.genre, defauts: d };
  }
  const connue = (b) => BR[b] !== undefined;

  // ---------------------------------------------------------------- bruit (FastLED inoise8, exact) et hasard
  const P = [151, 160, 137, 91, 90, 15, 131, 13, 201, 95, 96, 53, 194, 233, 7, 225, 140, 36, 103, 30, 69, 142, 8, 99, 37, 240, 21, 10, 23, 190, 6, 148, 247, 120, 234, 75, 0, 26, 197, 62, 94, 252, 219, 203, 117, 35, 11, 32, 57, 177, 33, 88, 237, 149, 56, 87, 174, 20, 125, 136, 171, 168, 68, 175, 74, 165, 71, 134, 139, 48, 27, 166, 77, 146, 158, 231, 83, 111, 229, 122, 60, 211, 133, 230, 220, 105, 92, 41, 55, 46, 245, 40, 244, 102, 143, 54, 65, 25, 63, 161, 1, 216, 80, 73, 209, 76, 132, 187, 208, 89, 18, 169, 200, 196, 135, 130, 116, 188, 159, 86, 164, 100, 109, 198, 173, 186, 3, 64, 52, 217, 226, 250, 124, 123, 5, 202, 38, 147, 118, 126, 255, 82, 85, 212, 207, 206, 59, 227, 47, 16, 58, 17, 182, 189, 28, 42, 223, 183, 170, 213, 119, 248, 152, 2, 44, 154, 163, 70, 221, 153, 101, 155, 167, 43, 172, 9, 129, 22, 39, 253, 19, 98, 108, 110, 79, 113, 224, 232, 178, 185, 112, 104, 218, 246, 97, 228, 251, 34, 242, 193, 238, 210, 144, 12, 191, 179, 162, 241, 81, 51, 145, 235, 249, 14, 239, 107, 49, 192, 214, 31, 181, 199, 106, 157, 184, 84, 204, 176, 115, 121, 50, 45, 127, 4, 150, 254, 138, 236, 205, 93, 222, 114, 67, 29, 24, 72, 243, 141, 128, 195, 78, 66, 215, 61, 156, 180, 151];
  const i8 = (x) => (x << 24) >> 24, u8 = (x) => x & 255;
  const scale8 = (i, s) => ((i * (1 + s)) >> 8) & 255;
  const avg7 = (i, j) => i8((i >> 1) + (j >> 1) + (i & 1));
  function ease8(i) {
    let j = i; if (j & 0x80) j = 255 - j;
    let jj2 = u8(scale8(j, j) << 1);
    if (i & 0x80) jj2 = 255 - jj2;
    return jj2;
  }
  function grad8(h, x, y) {
    let u, v;
    if (h & 4) { u = y; v = x; } else { u = x; v = y; }
    if (h & 1) u = i8(-u);
    if (h & 2) v = i8(-v);
    return avg7(u, v);
  }
  function lerp7by8(a, b, f) {
    if (b > a) return i8(a + scale8(u8(b - a), f));
    return i8(a - scale8(u8(a - b), f));
  }
  function inoise8(x, y) {
    x &= 0xffff; y &= 0xffff;
    const X = x >> 8, Y = y >> 8;
    const A = u8(P[X] + Y), AA = P[A], AB = P[u8(A + 1)];
    const B = u8(P[u8(X + 1)] + Y), BA = P[B], BB = P[u8(B + 1)];
    let u = x & 255, v = y & 255;
    const xx = (x & 255) >> 1, yy = (y & 255) >> 1;
    u = ease8(u); v = ease8(v);
    const X1 = lerp7by8(grad8(P[AA], xx, yy), grad8(P[BA], i8(xx - 128), yy), u);
    const X2 = lerp7by8(grad8(P[AB], xx, i8(yy - 128)), grad8(P[BB], i8(xx - 128), i8(yy - 128)), u);
    const n = u8(lerp7by8(X1, X2, v) + 64);
    return Math.min(255, n + n);
  }
  function hasard8(a, b, c) {
    let h = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) >>> 0;
    h = Math.imul(h, 2654435761) >>> 0;
    return h >>> 24;
  }

  // ---------------------------------------------------------------- courbes, glisses
  function courbe(c, x) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    switch (c & 15) {
      case 1: return 0.5 - 0.5 * Math.cos(Math.PI * x);
      case 2: return x * x;
      case 3: return 1 - (1 - x) * (1 - x);
      case 4: return 1;
      case 5: return (1 - Math.exp(-5 * x)) / (1 - Math.exp(-5));
      default: return x;
    }
  }
  function avancement(g, t) {
    const dt = (t - g.t0) - g.delai;
    if (dt < 0) return 0;
    if (g.duree === 0 || dt >= g.duree) return 1;
    return courbe(g.courbe, dt / g.duree);
  }
  function glisse(v) { return { de: v, vers: v, t0: 0, delai: 0, duree: 0, courbe: 0 }; }
  function valeur(g, t) {
    const e = avancement(g, t);
    if (e <= 0) return g.de;
    if (e >= 1) return g.vers;
    if (g.courbe & PERCUE) {
      const a = g.de > 0 ? Math.pow(g.de, 1 / GAMMA) : 0, b = g.vers > 0 ? Math.pow(g.vers, 1 / GAMMA) : 0;
      const v = a + (b - a) * e;
      return v > 0 ? Math.pow(v, GAMMA) : 0;
    }
    return g.de + (g.vers - g.de) * e;
  }
  function vise(g, v, m) {
    g.de = valeur(g, m.t); g.vers = v; g.t0 = m.t; g.delai = m.delai; g.duree = m.duree; g.courbe = m.courbe;
  }
  const cbrt = Math.cbrt;
  function versOklab(c) {
    const l = cbrt(0.4122214708 * c[0] + 0.5363325363 * c[1] + 0.0514459929 * c[2]);
    const m = cbrt(0.2119034982 * c[0] + 0.6806995451 * c[1] + 0.1073969566 * c[2]);
    const s = cbrt(0.0883024619 * c[0] + 0.2817188376 * c[1] + 0.6299787005 * c[2]);
    return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
            1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
            0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
  }
  function depuisOklab(c) {
    let l = c[0] + 0.3963377774 * c[1] + 0.2158037573 * c[2];
    let m = c[0] - 0.1055613458 * c[1] - 0.0638541728 * c[2];
    let s = c[0] - 0.0894841775 * c[1] - 1.2914855480 * c[2];
    l = l * l * l; m = m * m * m; s = s * s * s;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
            -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
            -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s];
  }
  const borne = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  function glisseCouleur() { return { de: [0, 0, 0], vers: [0, 0, 0], t0: 0, delai: 0, duree: 0, courbe: 0 }; }
  function valeurCouleur(g, t) {
    const e = avancement(g, t);
    let v = e <= 0 ? g.de.slice() : e >= 1 ? g.vers.slice() : [0, 1, 2].map((j) => g.de[j] + (g.vers[j] - g.de[j]) * e);
    if (g.courbe & OKLAB) v = depuisOklab(v);
    return [borne(v[0]), borne(v[1]), borne(v[2])];
  }
  function viseCouleur(g, c, m) {
    let now = valeurCouleur(g, m.t);
    g.courbe = m.courbe; g.t0 = m.t; g.delai = m.delai; g.duree = m.duree;
    if (g.courbe & OKLAB) { now = versOklab(now); c = versOklab(c); }
    g.de = now; g.vers = c.slice();
  }


  // ---------------------------------------------------------------- temps musical et formes
  function dureeMs(code, tp) { return code & DUREE_MS ? code & 0x7fff : code * tp.temps_ms / 96; }
  function cycles(per, t, tp) {
    if (per & DUREE_MS) { const ms = per & 0x7fff; return t / (ms || 1); }
    return ((t - tp.origine_ms) / tp.temps_ms) * 96 / (per || 1);
  }
  function forme(f, rapport, cyc, graine) {
    const c = Math.floor(cyc), x = cyc - c, ci = c >>> 0;
    switch (f) {
      case 1: return x < 0.5 ? 2 * x : 2 - 2 * x;
      case 2: return x;
      case 3: return 1 - x;
      case 4: return x < rapport / 256 ? 1 : 0;
      case 5: {
        const h0 = hasard8(ci, graine, 91) / 255, h1 = hasard8((ci + 1) >>> 0, graine, 91) / 255;
        const s = x * x * (3 - 2 * x);
        return h0 + (h1 - h0) * s;
      }
      case 6: return hasard8(ci, graine, 91) / 255;
      default: return 0.5 - 0.5 * Math.cos(2 * Math.PI * x);
    }
  }
  function module_(base, mods, cible, echelle, t, tp, graine) {
    for (const md of mods) {
      if (md.cible !== cible) continue;
      const w = valeur(md.poids, t);
      if (w <= 0) continue;
      const cyc = cycles(md.periode, t, tp) + md.phase / 256;
      const v = (md.de + (md.a - md.de) * forme(md.forme, md.rapport, cyc, (graine * 16 + cible) >>> 0)) * echelle;
      base += (v - base) * w;
    }
    return base;
  }
  const modVide = () => ({ cible: 0xff, forme: 0, rapport: 128, phase: 0, periode: 96, de: 0, a: 0, finie: false, poids: glisse(0) });
  function poseModulation(mods, mm, m) {
    let place = mods.find((x) => x.cible === mm.cible);
    const neuve = !place;
    if (!place) place = mods.find((x) => x.cible === 0xff || (x.finie && valeur(x.poids, m.t) <= 0));
    if (!place) return;
    if (neuve) place.poids = glisse(0);
    Object.assign(place, { cible: mm.cible, forme: mm.forme, rapport: mm.rapport, phase: mm.phase, periode: mm.periode,
                           de: mm.de, a: mm.a, finie: false });
    vise(place.poids, 1, m);
    place.poids.courbe &= 15;
  }
  // (2026-12-05) une modulation déjà en train de s'éteindre (un fondu de section) : un arrêt qui finit plus tôt
  // l'emporte (le stroboscope à durée s'arrête à sa durée, même si une section l'éteignait en douceur juste avant)
  function finModulation(mods, cible, m) {
    for (const x of mods) {
      if (x.cible !== cible) continue;
      if (x.finie && m.t + m.delai + m.duree >= x.poids.t0 + x.poids.delai + x.poids.duree) continue;
      x.finie = true;
      vise(x.poids, 0, m);
      x.poids.courbe &= 15;
    }
  }

  // ---------------------------------------------------------------- marques
  // une marque JSON (clés de engine/choreo/marques2.py) -> la marque telle que le firmware la décode
  const rgb = (h) => [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
  const u16 = (v) => Math.max(0, Math.min(65535, Math.round(v)));
  function depuisJson(j) {
    const m = { t: j.t >>> 0, sorties: j.so & 0xffff, cible: j.ci & 255, courbe: (j.cb || 0) & 255,
                delai: u16(j.de || 0), duree: u16(j.du || 0) };
    if (j.br !== undefined) m.brique = j.br & 255;
    if (j.A !== undefined) m.A = rgb(j.A);
    if (j.B !== undefined) m.B = rgb(j.B);
    if (j.i !== undefined) m.i = Math.max(0, Math.min(255, j.i | 0));
    if (j.me !== undefined) m.me = j.me & 3;
    if (j.le !== undefined && (j.le & 255) < NB_LECTURES) m.le = j.le & 255;
    m.re = [];
    for (const [k, v] of Object.entries(j.re || {}).map(([k, v]) => [+k, v]).sort((a, b) => a[0] - b[0]))
      if (k < MAX_PARAMS && m.re.length < MAX_PARAMS) m.re.push([k, u16(v)]);
    m.mods = (j.mod || []).slice(0, NB_MODS).map((d) => ({ cible: d.c & 255, forme: (d.f || 0) & 255,
      rapport: (d.r === undefined ? 128 : d.r) & 255, phase: (d.ph || 0) & 255, periode: u16(d.pe === undefined ? 96 : d.pe),
      de: u16(d.de || 0), a: u16(d.a || 0) }));
    m.fins = (j.fin || []).slice(0, 9).map((c) => c & 255);
    return m;
  }

  // ---------------------------------------------------------------- briques (voir briques.cpp)
  const MAX_LEDS = Math.max(...LEDS);
  const AUCUN_DEPART = 0xffffffff;
  const entier = (v, mini, maxi = 65535) => (v <= mini ? mini : v >= maxi ? maxi : Math.trunc(v + 0.5));
  const code16 = (v) => (v <= 0 ? 0 : v >= 65535 ? 65535 : Math.trunc(v + 0.5));
  function melangeOk(a, b, k) {
    const c = depuisOklab([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]);
    return [borne(c[0]), borne(c[1]), borne(c[2])];
  }
  function briqueCouleur(c, out) {
    const k = c.p[0] / 255;
    const v = k <= 0 ? c.A : k >= 1 ? c.B : melangeOk(versOklab(c.A), versOklab(c.B), k);
    for (let i = 0; i < c.n; i++) { out[i][0] = v[0]; out[i][1] = v[1]; out[i][2] = v[2]; }
  }
  function briqueDegrade(c, out) {
    const a = versOklab(c.A), b = versOklab(c.B), table = [];
    for (let j = 0; j <= 16; j++) table.push(melangeOk(a, b, j / 16));
    const rep = entier(c.p[0], 1, 16), dec = (c.p[2] - 1000 * Math.floor(c.p[2] / 1000)) / 1000, ar = c.p[1] >= 0.5, L = c.longueur > 0 ? c.longueur : 1;
    for (let i = 0; i < c.n; i++) {
      let x = (c.pos[i] + 0.5) / L * rep + dec;
      x -= Math.floor(x);
      if (ar) x = x < 0.5 ? 2 * x : 2 - 2 * x;
      const fx = x * 16;
      let j = Math.trunc(fx); if (j > 15) j = 15;
      const fr = fx - j, u = table[j], v = table[j + 1], o = out[i];
      o[0] = u[0] + (v[0] - u[0]) * fr; o[1] = u[1] + (v[1] - u[1]) * fr; o[2] = u[2] + (v[2] - u[2]) * fr;
    }
  }
  function briqueArcEnCiel(c, out) {
    const f = Math.fround, rep = entier(c.p[0], 1, 16), dec = f((c.p[1] - 1000 * Math.floor(c.p[1] / 1000)) / 1000);
    const sat = f((c.p[2] < 0 ? 0 : c.p[2] > 255 ? 255 : c.p[2]) / 255), L = c.longueur > 0 ? c.longueur : 1;
    const cl = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
    for (let i = 0; i < c.n; i++) {
      let x = f(f(f((c.pos[i] + 0.5) / L) * rep) + dec);
      x = f(x - Math.floor(x));
      const h = f(x * 6), o = out[i];
      const r = cl(f(Math.abs(h - 3) - 1)), g = cl(f(2 - Math.abs(h - 2))), b = cl(f(2 - Math.abs(h - 4)));
      o[0] = 1 - sat + sat * r; o[1] = 1 - sat + sat * g; o[2] = 1 - sat + sat * b;
    }
  }
  function briqueBlocs(c, out) {
    const taille = entier(c.p[0], 1, MAX_LEDS), cad = code16(c.p[1]) || 1;
    const tirage = Math.floor(cycles(cad, c.t, c.tempo)) >>> 0, partB = entier(c.p[2], 0, 255);
    for (let i = 0; i < c.n; i++) {
      const h = hasard8(Math.trunc(c.pos[i] / taille), tirage, c.graine);
      const s = partB >= 255 || h < partB ? c.B : c.A, o = out[i];
      o[0] = s[0]; o[1] = s[1]; o[2] = s[2];
    }
  }
  function briqueImpulsion(c, out) {
    for (let i = 0; i < c.n; i++) { out[i][0] = 0; out[i][1] = 0; out[i][2] = 0; }
    const larg = entier(c.p[0], 1, MAX_LEDS), train = entier(c.p[1], 0, MAX_LEDS);
    let pc = code16(c.p[2]);
    if ((pc & 0x7fff) === 0) pc |= 1;
    const parcours = dureeMs(pc, c.tempo), D = Math.fround(c.longueur + larg + train);
    const ages = [], cad = code16(c.p[3]);
    if ((cad & 0x7fff) === 0) {
      for (const d of c.departs) {
        if (d === AUCUN_DEPART) break;
        const a = c.t - d;
        if (a >= 0 && a < parcours) ages.push(a);
      }
    } else {
      const depart = c.departs[0] === AUCUN_DEPART ? 0 : c.departs[0];
      const per = dureeMs(cad, c.tempo);
      const cyc = cycles(cad, c.t, c.tempo) - (c.p[4] < 0 ? 0 : c.p[4] > 255 ? 255 : c.p[4]) / 256;
      for (let a = (cyc - Math.floor(cyc)) * per; ages.length < 8 && a < parcours; a += per)
        if (c.t - a >= depart) ages.push(a);
    }
    for (const a of ages) {
      const h = Math.fround(Math.fround(a / parcours) * D);
      for (let i = 0; i < c.n; i++) {
        const d = h - (c.pos[i] + 0.5);
        if (d <= -1) continue;
        let v, m = 0;
        if (d < 0) v = 1 + d;
        else if (d <= larg) v = 1;
        else if (d < larg + train) { m = (d - larg) / train; v = (1 - m) * (1 - m); }
        else continue;
        const o = out[i];
        for (let k = 0; k < 3; k++) { const x = (c.A[k] + (c.B[k] - c.A[k]) * m) * v; if (x > o[k]) o[k] = x; }
      }
    }
  }
  function modifEclats(c, poids, buf) {
    if (poids <= 0) return;
    const taille = entier(c.p[0], 1, MAX_LEDS), densite = entier(c.p[1], 0, 255);
    if (densite <= 0) return;
    const montee = dureeMs(code16(c.p[2]), c.tempo), descente = dureeMs(code16(c.p[3]), c.tempo);
    const desync = 1 - (c.p[4] < 0 ? 0 : c.p[4] > 255 ? 255 : c.p[4]) / 255;
    let cad = code16(c.p[5]); if ((cad & 0x7fff) === 0) cad |= 1;
    const periode = dureeMs(cad, c.tempo), cyc = cycles(cad, c.t, c.tempo);
    let dernier = -1, env = 0;
    for (let i = 0; i < c.n; i++) {
      const j = Math.trunc(c.pos[i] / taille);
      if (j !== dernier) {
        dernier = j;
        const cs = cyc + desync * (hasard8(j, 7, c.graine) / 256), ci = Math.floor(cs), tau = (cs - ci) * periode;
        env = 0;
        if (densite >= 255 || hasard8(j, ci >>> 0, (c.graine ^ 0xa5) >>> 0) < densite) {
          if (tau < montee) env = tau / montee;
          else if (descente <= 0) env = 1;
          else { env = 1 - (tau - montee) / descente; if (env < 0) env = 0; }
        }
      }
      const e = env * poids;
      if (e <= 0) continue;
      const o = buf[i];
      o[0] += (c.A[0] - o[0]) * e; o[1] += (c.A[1] - o[1]) * e; o[2] += (c.A[2] - o[2]) * e;
    }
  }
  function modifFremissement(c, poids, buf) {
    const prof = (c.p[0] < 0 ? 0 : c.p[0] > 255 ? 255 : c.p[0]) / 255 * (poids > 1 ? 1 : poids);
    if (prof <= 0) return;
    const taille = entier(c.p[1], 1, MAX_LEDS);
    let per = dureeMs(code16(c.p[2]), c.tempo); if (per < 1) per = 1;
    const y = Math.floor(c.t * 256 / per) & 0xffff;
    for (let i = 0; i < c.n; i++) {
      const x = (Math.trunc(c.pos[i] * 256 / taille) + c.graine * 1000) & 0xffff;
      const k = 1 - prof * (1 - inoise8(x, y) / 255), o = buf[i];
      o[0] *= k; o[1] *= k; o[2] *= k;
    }
  }
  const SOURCES = { 1: briqueCouleur, 2: briqueDegrade, 3: briqueBlocs, 4: briqueImpulsion, 5: briqueArcEnCiel };
  const MODIFS = { 16: modifEclats, 17: modifFremissement };

  // ---------------------------------------------------------------- le moteur
  const tampon = (n) => Array.from({ length: n }, () => [0, 0, 0]);
  function calqueVide() {
    return { brique: AUCUNE, ancienne: AUCUNE, anciensReglages: new Array(MAX_PARAMS).fill(0), ancienneLecture: 0,
             fondu: glisse(1), reglages: Array.from({ length: MAX_PARAMS }, () => glisse(0)),
             A: glisseCouleur(), B: glisseCouleur(), intensite: glisse(1), melange: REMPLACE, lecture: 0,
             departs: [AUCUN_DEPART, AUCUN_DEPART, AUCUN_DEPART, AUCUN_DEPART], anciensDeparts: [AUCUN_DEPART, AUCUN_DEPART, AUCUN_DEPART, AUCUN_DEPART], mods: Array.from({ length: NB_MODS }, modVide) };
  }
  function compose(comp, buf, n, w, mode) {
    if (w <= 0) return;
    for (let i = 0; i < n; i++) {
      const c = comp[i], b = buf[i];
      switch (mode) {
        case AJOUTE: c[0] += b[0] * w; c[1] += b[1] * w; c[2] += b[2] * w; break;
        case MAXI: for (let k = 0; k < 3; k++) { const v = b[k] * w; if (v > c[k]) c[k] = v; } break;
        case MULTIPLIE: for (let k = 0; k < 3; k++) c[k] *= 1 + (b[k] - 1) * w; break;
        default:
          if (w >= 1) { c[0] = b[0]; c[1] = b[1]; c[2] = b[2]; }
          else { c[0] += (b[0] - c[0]) * w; c[1] += (b[1] - c[1]) * w; c[2] += (b[2] - c[2]) * w; }
      }
    }
  }

  class Moteur {
    constructor() {
      this.pos = []; this.longueur = [];
      for (let s = 0; s < NB_SORTIES; s++) {
        const n = LEDS[s], mi = MILIEU[s], demi = Math.max(mi, n - mi), P = [[], [], [], []];
        for (let i = 0; i < n; i++) {
          const dist = i >= mi ? i - mi : mi - 1 - i;
          P[0].push(i); P[1].push(n - 1 - i); P[2].push(dist); P[3].push(demi - 1 - dist);
        }
        this.pos.push(P); this.longueur.push([n, n, demi, demi]);
      }
      this.t1 = tampon(Math.max(...LEDS)); this.t2 = tampon(Math.max(...LEDS));
      this.image = tampon(TOTAL);
      this.reinitialise();
    }
    reinitialise() {
      this.sorties = [];
      for (let s = 0; s < NB_SORTIES; s++)
        this.sorties.push({ niveau: glisse(1), mods: Array.from({ length: NB_MODS }, modVide),
                            calques: Array.from({ length: NB_CALQUES }, calqueVide) });
      for (const p of this.image) p[0] = p[1] = p[2] = 0;
    }
    appliqueCalque(c, m) {
      if (m.brique !== undefined) {
        const e = connue(m.brique) ? m.brique : AUCUNE;
        const voulu = BR[e].defauts.slice();
        for (const [k, v] of m.re) voulu[k] = v;
        if (e !== c.brique) {
          c.ancienne = c.brique; c.ancienneLecture = c.lecture; c.anciensDeparts = c.departs.slice();
          for (let i = 0; i < MAX_PARAMS; i++) { c.anciensReglages[i] = valeur(c.reglages[i], m.t); c.reglages[i] = glisse(voulu[i]); }
          for (const x of c.mods) if (x.cible < MOD_I) { x.cible = 0xff; x.finie = false; }
          c.brique = e;
          c.fondu = { de: 0, vers: 1, t0: m.t, delai: m.delai, duree: m.duree, courbe: m.courbe & 15 };
        } else {
          for (let i = 0; i < MAX_PARAMS; i++) vise(c.reglages[i], voulu[i], m);
        }
        c.departs = [m.t, c.departs[0], c.departs[1], c.departs[2]];   // une impulsion de plus
      } else {
        for (const [k, v] of m.re) vise(c.reglages[k], v, m);
      }
      if (m.A) viseCouleur(c.A, m.A, m);
      if (m.B) viseCouleur(c.B, m.B, m);
      if (m.i !== undefined) vise(c.intensite, m.i / 255, m);
      if (m.me !== undefined) c.melange = m.me;
      if (m.le !== undefined) c.lecture = m.le;
      for (const f of m.fins) finModulation(c.mods, f, m);
      for (const mm of m.mods) if (mm.cible <= MOD_I) poseModulation(c.mods, mm, m);
    }
    applique(m) {
      for (let s = 0; s < NB_SORTIES; s++) {
        if (!(m.sorties & (1 << s))) continue;
        const so = this.sorties[s];
        if (m.cible === NIVEAU) {
          if (m.i !== undefined) vise(so.niveau, m.i / 255, m);
          for (const f of m.fins) finModulation(so.mods, f, m);
          for (const mm of m.mods) if (mm.cible === MOD_I) poseModulation(so.mods, mm, m);
        } else if (m.cible < NB_CALQUES) this.appliqueCalque(so.calques[m.cible], m);
      }
    }
    rendSortie(s, t, tp) {
      const n = LEDS[s], comp = this.image.slice(DEBUT[s], DEBUT[s] + n), so = this.sorties[s];
      for (const p of comp) p[0] = p[1] = p[2] = 0;
      const cx = { t, tempo: tp, sortie: s, n, graine: 0, A: null, B: null, p: new Array(MAX_PARAMS).fill(0), pos: null, longueur: 0 };
      for (let k = 0; k < NB_CALQUES; k++) {
        const c = so.calques[k];
        const f = valeur(c.fondu, t), ancV = f < 1 && c.ancienne !== AUCUNE;
        if (c.brique === AUCUNE && !ancV) continue;
        const graine = GRAINE[s] * 8 + k;
        let I = module_(valeur(c.intensite, t), c.mods, MOD_I, 1 / 255, t, tp, graine);
        if (I <= 0) continue;
        if (I > 1) I = 1;
        cx.graine = graine; cx.A = valeurCouleur(c.A, t); cx.B = valeurCouleur(c.B, t);
        const sN = c.brique !== AUCUNE ? SOURCES[c.brique] : null, mN = c.brique !== AUCUNE ? MODIFS[c.brique] : null;
        const sA = ancV ? SOURCES[c.ancienne] : null, mA = ancV ? MODIFS[c.ancienne] : null;
        const nouveaux = () => {
          for (let i = 0; i < MAX_PARAMS; i++) cx.p[i] = module_(valeur(c.reglages[i], t), c.mods, i, 1, t, tp, graine);
          cx.pos = this.pos[s][c.lecture]; cx.longueur = this.longueur[s][c.lecture]; cx.departs = c.departs;
        };
        const anciens = () => {
          for (let i = 0; i < MAX_PARAMS; i++) cx.p[i] = c.anciensReglages[i];
          cx.pos = this.pos[s][c.ancienneLecture]; cx.longueur = this.longueur[s][c.ancienneLecture]; cx.departs = c.anciensDeparts;
        };
        if (sN && sA) {
          nouveaux(); sN(cx, this.t1);
          anciens(); sA(cx, this.t2);
          for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) this.t1[i][j] = this.t2[i][j] + (this.t1[i][j] - this.t2[i][j]) * f;
          compose(comp, this.t1, n, I, c.melange);
          continue;
        }
        if (ancV) {
          anciens();
          const w = I * (1 - f);
          if (sA) { sA(cx, this.t1); compose(comp, this.t1, n, w, c.melange); } else if (mA) mA(cx, w, comp);
        }
        if (c.brique !== AUCUNE) {
          nouveaux();
          const w = I * f;
          if (sN) { sN(cx, this.t1); compose(comp, this.t1, n, w, c.melange); } else if (mN) mN(cx, w, comp);
        }
      }
      let niv = module_(valeur(so.niveau, t), so.mods, MOD_I, 1 / 255, t, tp, GRAINE[s] * 8 + 7);
      if (niv < 0) niv = 0;
      for (const p of comp) { p[0] = borne(p[0] * niv); p[1] = borne(p[1] * niv); p[2] = borne(p[2] * niv); }
    }
    rend(t, tp) {
      // le tempo en flottants 32 bits, comme dans le firmware : mêmes frontières de cycle au millième près
      const tf = { temps_ms: Math.fround(tp.temps_ms), origine_ms: Math.fround(tp.origine_ms || 0), par_mesure: tp.par_mesure };
      for (let s = 0; s < NB_SORTIES; s++) this.rendSortie(s, t, tf);
    }
  }

  // Un lecteur : rejoue des marques JSON triées par instant, avec des instantanés pour revenir en arrière vite
  class Lecteur {
    constructor(marques) { this.m = marques.map(depuisJson); this.moteur = new Moteur(); this.k = 0; this.t = -1; this.instants = []; }
    va(t) {
      if (t < this.t) {
        let best = null;
        for (const s of this.instants) if (s.t <= t && (!best || s.t > best.t)) best = s;
        if (best) { this.moteur.sorties = structuredClone(best.etat); this.k = best.k; } else { this.moteur.reinitialise(); this.k = 0; }
      }
      while (this.k < this.m.length && this.m[this.k].t <= t) {
        this.moteur.applique(this.m[this.k++]);
        const dernier = this.instants.length ? this.instants[this.instants.length - 1].t : -1e9;
        if (this.m[this.k - 1].t - dernier > 10000 && (this.k >= this.m.length || this.m[this.k].t > this.m[this.k - 1].t))
          this.instants.push({ k: this.k, t: this.m[this.k - 1].t, etat: structuredClone(this.moteur.sorties) });
      }
      this.t = t;
    }
    image(t, tempo) { this.va(t); this.moteur.rend(t, tempo); return this.moteur.image; }
  }

  const api = { Moteur, Lecteur, depuisJson, CAT, LEDS, DEBUT, MILIEU, GRAINE, TOTAL, NB_SORTIES, NB_CALQUES, NIVEAU,
                MOD_I, DUREE_MS, dureeMs, cycles, forme, courbe, inoise8, hasard8, versOklab, depuisOklab };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else racine.Leds2 = api;
})(typeof window !== "undefined" ? window : globalThis);
