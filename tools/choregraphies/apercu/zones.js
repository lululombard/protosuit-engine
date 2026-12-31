// Le moteur de zones en JavaScript (2026-12-03) : la même chose que firmware/esp32/lib/zones (zones.cpp,
// effets.cpp, bruit.h), ligne pour ligne, pour l'aperçu et l'éditeur. Sémantique : SPECTACLE-PROTOCOLE.md, section 3.
// Concordance avec le C++ vérifiée par moteur/zones_pc/concordance.sh. Fonctionne dans le navigateur (window.Zones)
// et sous node (module.exports).
(function (racine) {
  "use strict";
  const NB_SORTIES = 5, NB_CALQUES = 4, NIVEAU = 7, MAX_PARAMS = 8, TOTAL = 323;
  const LEDS = [123, 40, 40, 60, 60], DEBUT = [0, 123, 163, 203, 263], GRAINE = [0, 4, 1, 3, 2];
  const CH_EFFET = 1, CH_A = 2, CH_B = 4, CH_I = 8, CH_PARAMS = 16, CH_ME = 32;
  const OKLAB = 16, PERCUE = 32, GAMMA = 2.2;
  const AUCUN = 0, REMPLACE = 0, AJOUTE = 1, MAXI = 2, MULTIPLIE = 3;
  let CAT = null;   // catalogue : { n: {genre, defauts[8]} }

  function chargeCatalogue(cat) {
    CAT = {};
    for (const e of cat.effets) {
      const d = new Array(MAX_PARAMS).fill(0);
      for (const p of e.params) d[p.n] = p.defaut;
      CAT[e.n] = { nom: e.nom, genre: e.genre, defauts: d };
    }
  }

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

  // ---------------------------------------------------------------- effets (voir effets.cpp)
  const lerp3 = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  function effetCode(c, out) {
    const base = lerp3(c.A, c.B, c.p[0] / 255);
    let fr = Math.round(c.p[1]); fr = fr < 0 ? 0 : fr > 255 ? 255 : fr;
    const y = Math.floor(c.t / 6) & 0xffff;
    for (let i = 0; i < c.n; i++) {
      const nz = inoise8(i * 40 + c.graine * 1000, y);
      const k = 255 - fr + Math.trunc(((nz >> 1) * fr) / 128);
      const f = k / 255, o = out[i];
      o[0] = base[0] * f; o[1] = base[1] * f; o[2] = base[2] * f;
    }
  }
  function effetAlternance(c, out) {
    const bloc = c.p[0] < 1 ? 1 : Math.trunc(c.p[0] + 0.5);
    const noirs = c.p[1] < 0 ? 0 : c.p[1] > 255 ? 255 : Math.trunc(c.p[1] + 0.5);
    const periode = c.p[2] < 1 ? 1 : Math.trunc(c.p[2] + 0.5);
    const tick = Math.floor(c.t / periode), image = Math.floor(c.t / 16);
    for (let i = 0; i < c.n; i++) {
      const h = Math.imul((tick + Math.floor(i / bloc) + c.graine) >>> 0, 2654435761) >>> 0;
      const src = (h >>> 31) ? c.A : c.B, o = out[i];
      if (hasard8(i, c.graine, image) < noirs) { o[0] = o[1] = o[2] = 0; } else { o[0] = src[0]; o[1] = src[1]; o[2] = src[2]; }
    }
  }
  function filtreGlitch(c, poids, buf) {
    const g = (c.p[0] / 255) * poids;
    if (g <= 0.03) return;
    const periode = c.p[1] < 1 ? 1 : Math.trunc(c.p[1] + 0.5);
    const tick = Math.floor(c.t / periode), id = c.graine;
    const segLen = id === 0 ? 18 + ((tick * 7 + id * 13) % 30) : 5 + ((tick * 7 + id * 13) % 9);
    for (let i = 0; i < c.n; i++) {
      const seg = (Math.floor(i / segLen) + id * 97 + tick * 131) >>> 0;
      const r = (Math.imul(seg, 2654435761) >>> 0) >>> 24;
      const o = buf[i];
      if (r < g * 45) { o[0] = o[1] = o[2] = 0; }
      else if (r < g * 95) { o[0] = c.A[0]; o[1] = c.A[1]; o[2] = c.A[2]; }
      else if (r < g * 108) { o[0] = o[1] = o[2] = 1; }
      else if (r < g * 140) { const s = buf[(i + segLen * 3) % c.n]; o[0] = s[0]; o[1] = s[1]; o[2] = s[2]; }
    }
  }
  const SOURCES = { 1: effetCode, 2: effetAlternance };
  const FILTRES = { 3: filtreGlitch };
  const connu = (e) => CAT && CAT[e] !== undefined;
  const source = (e) => (connu(e) ? SOURCES[e] || null : effetCode);
  const filtre = (e) => (connu(e) ? FILTRES[e] || null : null);

  // ---------------------------------------------------------------- moteur
  function nouveauCalque() {
    return { effet: AUCUN, ancien: AUCUN, ancienParams: new Array(MAX_PARAMS).fill(0), fondu: glisse(1),
             params: Array.from({ length: MAX_PARAMS }, () => glisse(0)), A: glisseCouleur(), B: glisseCouleur(),
             intensite: glisse(1), melange: REMPLACE };
  }
  const tampon = (n) => Array.from({ length: n }, () => [0, 0, 0]);

  class Moteur {
    constructor() {
      this.image = tampon(TOTAL);
      this.t1 = tampon(Math.max(...LEDS)); this.t2 = tampon(Math.max(...LEDS));
      this.reinitialise();
    }
    reinitialise() {
      this.sorties = Array.from({ length: NB_SORTIES }, () => ({ niveau: glisse(1), calques: Array.from({ length: NB_CALQUES }, nouveauCalque) }));
      for (const o of this.image) { o[0] = o[1] = o[2] = 0; }
    }
    // m : marque au format du fil, décodée (voir depuisJson pour le JSON des spectacles)
    appliqueCalque(c, m) {
      if (m.champs & CH_EFFET) {
        const e = m.effet, def = connu(e) ? CAT[e].defauts : null;
        const voulu = []; for (let i = 0; i < MAX_PARAMS; i++) voulu.push(def ? def[i] : 0);
        if (m.champs & CH_PARAMS) for (const [n, v] of m.params) voulu[n] = v;
        if (e !== c.effet) {
          c.ancien = c.effet;
          for (let i = 0; i < MAX_PARAMS; i++) { c.ancienParams[i] = valeur(c.params[i], m.t); c.params[i] = glisse(voulu[i]); }
          c.effet = e;
          c.fondu = { de: 0, vers: 1, t0: m.t, delai: m.delai, duree: m.duree, courbe: m.courbe & 15 };
        } else {
          for (let i = 0; i < MAX_PARAMS; i++) vise(c.params[i], voulu[i], m);
        }
      } else if (m.champs & CH_PARAMS) {
        for (const [n, v] of m.params) vise(c.params[n], v, m);
      }
      if (m.champs & CH_A) viseCouleur(c.A, m.a.map((x) => x / 255), m);
      if (m.champs & CH_B) viseCouleur(c.B, m.b.map((x) => x / 255), m);
      if (m.champs & CH_I) vise(c.intensite, m.intensite / 255, m);
      if (m.champs & CH_ME) c.melange = m.melange & 3;
    }
    applique(m) {
      for (let s = 0; s < NB_SORTIES; s++) {
        if (!(m.sorties & (1 << s))) continue;
        if (m.calque === NIVEAU) { if (m.champs & CH_I) vise(this.sorties[s].niveau, m.intensite / 255, m); }
        else if (m.calque < NB_CALQUES) this.appliqueCalque(this.sorties[s].calques[m.calque], m);
      }
    }
    rendSortie(s, t, tempo) {
      const n = LEDS[s], comp = this.image.slice(DEBUT[s], DEBUT[s] + n), t1 = this.t1, t2 = this.t2;
      for (const o of comp) { o[0] = o[1] = o[2] = 0; }
      const cx = { t, tempo, sortie: s, graine: GRAINE[s], n, A: null, B: null, p: new Array(MAX_PARAMS).fill(0) };
      for (let k = 0; k < NB_CALQUES; k++) {
        const c = this.sorties[s].calques[k];
        const f = valeur(c.fondu, t);
        const ancienVisible = f < 1 && c.ancien !== AUCUN;
        if (c.effet === AUCUN && !ancienVisible) continue;
        const I = valeur(c.intensite, t);
        if (I <= 0) continue;
        cx.A = valeurCouleur(c.A, t); cx.B = valeurCouleur(c.B, t);
        const sN = c.effet !== AUCUN ? source(c.effet) : null, fN = c.effet !== AUCUN ? filtre(c.effet) : null;
        const sA = ancienVisible ? source(c.ancien) : null, fA = ancienVisible ? filtre(c.ancien) : null;
        if (sN && sA) {
          for (let i = 0; i < MAX_PARAMS; i++) cx.p[i] = valeur(c.params[i], t);
          sN(cx, t1);
          for (let i = 0; i < MAX_PARAMS; i++) cx.p[i] = c.ancienParams[i];
          sA(cx, t2);
          for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) t1[i][j] = t2[i][j] + (t1[i][j] - t2[i][j]) * f;
          compose(comp, t1, n, I, c.melange);
          continue;
        }
        if (ancienVisible) {
          for (let i = 0; i < MAX_PARAMS; i++) cx.p[i] = c.ancienParams[i];
          const w = I * (1 - f);
          if (sA) { sA(cx, t1); compose(comp, t1, n, w, c.melange); } else if (fA) fA(cx, w, comp);
        }
        if (c.effet !== AUCUN) {
          for (let i = 0; i < MAX_PARAMS; i++) cx.p[i] = valeur(c.params[i], t);
          const w = f < 1 ? I * f : I;
          if (sN) { sN(cx, t1); compose(comp, t1, n, w, c.melange); } else if (fN) fN(cx, w, comp);
        }
      }
      const niv = valeur(this.sorties[s].niveau, t);
      for (const o of comp) { o[0] = borne(o[0] * niv); o[1] = borne(o[1] * niv); o[2] = borne(o[2] * niv); }
    }
    rend(t, tempo) { for (let s = 0; s < NB_SORTIES; s++) this.rendSortie(s, t, tempo || {}); }
  }

  function compose(comp, buf, n, w, mode) {
    if (w <= 0) return;
    for (let i = 0; i < n; i++) {
      const o = comp[i], b = buf[i];
      for (let j = 0; j < 3; j++) {
        if (mode === AJOUTE) o[j] += b[j] * w;
        else if (mode === MAXI) o[j] = Math.max(o[j], b[j] * w);
        else if (mode === MULTIPLIE) o[j] *= 1 + (b[j] - 1) * w;
        else o[j] = w >= 1 ? b[j] : o[j] + (b[j] - o[j]) * w;
      }
    }
  }

  // marque JSON d'un spectacle (clés courtes, voir moteur/spectacle.py) -> marque du fil
  function depuisJson(j) {
    const hex = (h) => [0, 2, 4].map((i) => parseInt(h.substr(i, 2), 16));
    let champs = 0;
    if (j.ef !== undefined) champs |= CH_EFFET;
    if (j.A !== undefined) champs |= CH_A;
    if (j.B !== undefined) champs |= CH_B;
    if (j.i !== undefined) champs |= CH_I;
    if (j.pa !== undefined) champs |= CH_PARAMS;
    if (j.me !== undefined) champs |= CH_ME;
    return {
      t: j.t, sorties: j.so, calque: j.ca, champs, courbe: j.cb || 0,
      delai: Math.min(65535, j.de || 0), duree: Math.min(65535, j.du || 0), effet: j.ef || 0,
      a: j.A ? hex(j.A) : [0, 0, 0], b: j.B ? hex(j.B) : [0, 0, 0], intensite: j.i === undefined ? 255 : j.i,
      params: j.pa ? Object.entries(j.pa).map(([n, v]) => [Number(n), Number(v)]) : [], melange: j.me || 0,
    };
  }

  // Lecteur : rejoue une liste de marques à n'importe quel instant, en avant comme en arrière (l'aperçu saute
  // souvent) ; garde des instantanés pour ne pas tout refaire depuis le début à chaque saut en arrière.
  class Lecteur {
    constructor(marques) {
      this.m = marques.map(depuisJson);
      this.moteur = new Moteur();
      this.k = 0; this.t = -1;
      this.instants = [];   // [{k, t, etat}] tous les ~10 s
    }
    va(t) {
      if (t < this.t) {
        let best = null;
        for (const s of this.instants) if (s.t <= t && (!best || s.t > best.t)) best = s;
        if (best) { this.moteur.sorties = structuredCloneJson(best.etat); this.k = best.k; }
        else { this.moteur.reinitialise(); this.k = 0; }
      }
      while (this.k < this.m.length && this.m[this.k].t <= t) {
        this.moteur.applique(this.m[this.k++]);
        const dernier = this.instants.length ? this.instants[this.instants.length - 1].t : -1e9;
        if (this.m[this.k - 1].t - dernier > 10000 && (this.k >= this.m.length || this.m[this.k].t > this.m[this.k - 1].t)) {
          this.instants.push({ k: this.k, t: this.m[this.k - 1].t, etat: structuredCloneJson(this.moteur.sorties) });
        }
      }
      this.t = t;
    }
    image(t, tempo) { this.va(t); this.moteur.rend(t, tempo); return this.moteur.image; }
  }
  const structuredCloneJson = (x) => JSON.parse(JSON.stringify(x));

  const api = { Moteur, Lecteur, chargeCatalogue, depuisJson, inoise8, hasard8, courbe, versOklab, depuisOklab,
                LEDS, DEBUT, GRAINE, NB_SORTIES, NIVEAU, TOTAL };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else racine.Zones = api;
  if (racine && racine.CATALOGUE) chargeCatalogue(racine.CATALOGUE);
})(typeof window !== "undefined" ? window : globalThis);
