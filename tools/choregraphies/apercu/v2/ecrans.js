// Les écrans dans l'éditeur v2 (2026-12-03, transitions 2026-12-04) : l'animation (le vrai shader du Pi, en WebGL2 :
// les shaders sont déjà en GLSL ES 3.0) et ses réglages à l'instant t, calculés comme la régie
// (choreo_player.Ecrans) : le dernier changement d'animation avant t, puis les réglages posés depuis, en rampe sur
// leur durée. Les changements d'animation passent par la même transition que sur le Pi (le shader de
// assets/shaders/transition, choisi comme le renderer : celle imposée par le spectacle, sinon le graphe de
// config.yaml), l'ancienne animation continuant de tourner avec ses réglages figés, comme le renderer.
// window.Ecrans : init(conteneur), etat(piste, t), dessine(t, etat), transitionDe(de, vers), toile, catalogue.
(function (racine) {
  "use strict";
  let CAT = null, gl = null, toile = null, quad = null, enCours = null, fbos = null, T = 256;
  const sources = {}, progs = {}, textures = {}, erreurs = {};
  const DEPOT = new URLSearchParams(location.search).has("depot") ? "?depot" : "";   // essais : les shaders du dépôt
  let audio = null, audioTex = null, audioBuf = new Uint8Array(512 * 2);

  const courbe = (cb, x) => {
    x = Math.min(1, Math.max(0, x));
    switch (cb & 15) { case 1: return 0.5 - 0.5 * Math.cos(Math.PI * x); case 2: return x * x; case 3: return 1 - (1 - x) * (1 - x); case 4: return x >= 1 ? 1 : 0; default: return x; }
  };

  // les réglages à t, depuis le dernier changement d'animation (piste triée, comme mise.ecransSpectacle)
  function brut(piste, t, fin) {
    let shader = null, debut = 0, vals = {}, ev = null, i0 = -1;
    for (let i = 0; i < fin; i++) {
      const [te, e] = piste[i];
      if (te > t) break;
      if (e.shader !== undefined) { shader = e.shader; debut = te; vals = {}; ev = e; i0 = i; continue; }
      if (!e.u) continue;
      // avant le premier changement d'un réglage : sa valeur par défaut (la rampe en part, comme sur le Pi)
      const def = CAT && shader && CAT.animations[shader] && CAT.animations[shader].uniforms[e.u];
      const avant = vals[e.u] !== undefined ? vals[e.u] : def ? (def.type === "vec3" && typeof def.value === "string" ? versRvb(def.value) : def.value) : undefined;
      if (e.du && avant !== undefined && Array.isArray(avant) === Array.isArray(e.v)) {
        const k = courbe(e.cb || 0, (t - te) / e.du);
        vals[e.u] = Array.isArray(e.v) ? e.v.map((b, j) => avant[j] + (b - avant[j]) * k) : avant + (e.v - avant) * k;
      } else vals[e.u] = e.v;
    }
    return { shader, debut, vals, ev, i0 };
  }
  // l'état à t : {shader, debut, vals, prec: l'animation d'avant (réglages figés au changement) | null,
  // tr: {nom, duree (ms)} | null}
  function etat(piste, t) {
    piste = piste || [];
    const e = brut(piste, t, piste.length);
    let prec = null, tr = null;
    if (e.ev) {
      const p = brut(piste, e.debut, e.i0);
      if (p.shader && p.shader !== e.shader) prec = { shader: p.shader, debut: p.debut, vals: p.vals };
      tr = transitionDe(prec ? prec.shader : null, e.shader, e.ev);
    }
    // les sommes des réglages qui avancent avec le temps, calculées au dessin (on y connaît le programme)
    const ph = { piste, i0: e.i0, fin: piste.length, t };
    if (prec) prec.ph = { piste, i0: brut(piste, e.debut, e.i0).i0, fin: e.i0, t };
    return { shader: e.shader, debut: e.debut, vals: e.vals, prec, tr, ph };
  }

  // les réglages qui avancent avec le temps (2026-12-05) : un shader qui déclare « uniform float speedPhase » reçoit
  // ∫ speed dt depuis le début de l'animation, « periodCycles » ∫ dt / period, « bpm_speedPhase » ∫ bpm × speed dt.
  // Une vitesse qui change fait ralentir ou accélérer l'animation là où elle en est, sans saut (le renderer du Pi
  // fait la même somme, image par image). Ici, calculé exactement depuis la piste : de l'entrée i0 (le changement
  // d'animation) jusqu'à t, en ne lisant que les entrées < fin (l'animation sortante garde ses réglages figés).
  // noms : les uniforms que le programme déclare (sinon : xPhase et xCycles de chaque réglage).
  function phases(piste, i0, fin, t, nom, noms) {
    const a = nom && CAT && CAT.animations[nom];
    if (!a || i0 < 0 || !piste[i0]) return {};
    const debut = piste[i0][0], cur = {};
    for (const [u, d] of Object.entries(a.uniforms)) if (d.type === "float") cur[u] = { de: +d.value, v: +d.value, te: debut, du: 0, cb: 0 };
    const sorties = [];
    for (const n of noms || Object.keys(cur).flatMap((u) => [u + "Phase", u + "Cycles"])) {
      const m = n.match(/^(\w+?)(Phase|Cycles)$/);
      if (!m) continue;
      const parts = m[2] === "Cycles" ? [m[1]] : m[1].split("_");
      if (parts.length <= 2 && parts.every((p) => cur[p])) sorties.push({ n, inv: m[2] === "Cycles", parts, S: 0 });
    }
    if (!sorties.length) return {};
    const val = (c, x) => (c.du > 0 && x < c.te + c.du ? c.de + (c.v - c.de) * courbe(c.cb, (x - c.te) / c.du) : c.v);
    const taux = (o, x) => {
      if (o.inv) { const v = val(cur[o.parts[0]], x); return Math.abs(v) < 1e-3 ? 0 : 1 / v; }
      let r = 1; for (const p of o.parts) r *= val(cur[p], x); return r;
    };
    const avance = (a0, b0) => {                       // ajoute l'intégrale sur [a0, b0] (ms)
      if (b0 <= a0) return;
      for (const o of sorties) {
        const fr = Math.min(b0, Math.max(a0, ...o.parts.map((p) => cur[p].du > 0 ? cur[p].te + cur[p].du : a0)));   // fin des rampes
        if (fr > a0) {                                 // une rampe en cours : Simpson
          const n = 16, h = (fr - a0) / n;
          let sm = 0;
          for (let k = 0; k <= n; k++) sm += (k === 0 || k === n ? 1 : k % 2 ? 4 : 2) * taux(o, a0 + k * h);
          o.S += sm * h / 3 / 1000;
        }
        o.S += taux(o, b0) * (b0 - fr) / 1000;
      }
    };
    let tc = debut;
    for (let i = i0 + 1; i < fin && i < piste.length; i++) {
      const [te, e] = piste[i];
      if (te > t) break;
      if (!e.u || !cur[e.u] || Array.isArray(e.v)) continue;
      avance(tc, te); tc = te;
      const c = cur[e.u];
      c.de = val(c, te); c.v = +e.v; c.te = te; c.du = e.du || 0; c.cb = e.cb || 0;
    }
    avance(tc, t);
    const out = {};
    for (const o of sorties) out[o.n] = o.S;
    return out;
  }
  // l'horloge musicale (2026-12-06), comme la régie (choreo_player.HorlogeMusicale) et le renderer : pendant un
  // spectacle, une animation qui a un réglage « bpm » bat au tempo du morceau et son bpmPhase vaut la position du
  // morceau (temps × 60), les temps 1 sur les débuts de mesure (chaque point de timing commence une mesure).
  // tempo : [{t, bl | temps_ms, mesure | par_mesure}] ; vide = pas d'horloge.
  let lignes = [];
  function horloge(tempo) {
    lignes = (tempo || []).map((x) => ({ t: +x.t, bl: +(x.bl || x.temps_ms), m: +(x.mesure || x.par_mesure || 4) }))
      .filter((x) => x.bl > 0).sort((a, b) => a.t - b.t);
    let b = 0;
    lignes.forEach((x, i) => {
      if (i) { const p = lignes[i - 1]; b += Math.ceil(((x.t - p.t) / p.bl - 1e-6) / p.m) * p.m; }
      x.b0 = b;
    });
  }
  function musique(t) {                                // {beat, bpm} à t (ms), ou null
    if (!lignes.length) return null;
    let l = lignes[0];
    for (const x of lignes) { if (x.t <= t) l = x; else break; }
    return { beat: l.b0 + (t - l.t) / l.bl, bpm: 60000 / l.bl };
  }

  // les sommes qu'un programme demande (ses uniforms en …Phase / …Cycles)
  function demandes(P) {
    if (!P.phases) {
      P.phases = [];
      const n = gl.getProgramParameter(P.p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) { const u = gl.getActiveUniform(P.p, i); if (u && /(Phase|Cycles)$/.test(u.name)) P.phases.push(u.name); }
    }
    return P.phases;
  }

  // la transition d'un changement, choisie comme le renderer (renderer._pick_transition) : celle du spectacle
  // (tr, trd en ms ; trd 0 = coupe nette), sinon le graphe (paire exacte, spéciale, même boucle, entre boucles,
  // « between »), sinon celle de l'animation, sinon celle par défaut
  // la règle du graphe, avec sa raison (pour l'expliquer dans l'éditeur)
  function regle(de, vers) {
    const g = (CAT && CAT.graphe) || {};
    if (g.enabled === false || !de || de === vers) return null;
    const avec = (r, raison) => (r ? { ...r, raison } : null);
    if ((g.pairs || {})[de + ">" + vers]) return avec(g.pairs[de + ">" + vers], `la paire ${de} → ${vers}`);
    const sp = g.special || {};
    if (sp[vers]) return avec(sp[vers], `${vers} impose toujours sa transition, en entrée comme en sortie`);
    if (sp[de]) return avec(sp[de], `${de} impose toujours sa transition, en entrée comme en sortie`);
    const boucle = (n) => { for (const [k, b] of Object.entries(g.loops || {})) if ((b.members || []).includes(n)) return k; return null; };
    const lf = boucle(de), lt = boucle(vers);
    if (lf !== null && lf === lt) return avec(g.loops[lf], `les deux sont de la famille « ${lf} »`);
    if ((g.loop_pairs || {})[lf + ">" + lt]) return avec(g.loop_pairs[lf + ">" + lt], `de la famille « ${lf} » à « ${lt} »`);
    return avec(g.between, "entre deux familles (ou hors famille)");
  }
  function transitionDe(de, vers, ev = {}) {
    if (!CAT || !vers) return null;
    const r = regle(de, vers), a = CAT.animations[vers] || {}, def = CAT.transition_defaut || {};
    const nom = ev.tr || (r && r.transition) || a.transition || def.shader || "crossfade";
    // comme le renderer : une transition imposée sans durée prend la durée globale, pas celle du graphe
    const duree = ev.trd != null ? ev.trd : Math.round(1000 * ((!ev.tr && r && r.duration) || def.duree || 0.75));
    const raison = ev.tr ? "imposée par le spectacle" : r ? "graphe : " + r.raison : a.transition ? "celle de l'animation" : "celle par défaut";
    return { nom, duree, impose: ev.tr != null || ev.trd != null, graphe: !!r && !ev.tr, raison };
  }
  const ancre = (n) => { const g = (CAT && CAT.graphe) || {}; const a = (g.anchors || {})[n] || g.anchor_default || [0, 0, 0.15, 0]; return [0, 1, 2, 3].map((i) => +(a[i] ?? [0, 0, 0.15, 0][i])); };

  const VERT = `#version 300 es
precision highp float;
in vec2 in_position;
out vec2 v_fragCoord;
out vec2 uv;
uniform float uTaille;
void main() { gl_Position = vec4(in_position, 0.0, 1.0); v_fragCoord = (in_position + 1.0) * 0.5 * uTaille; uv = (in_position + 1.0) * 0.5; }`;

  // WebGL veut #version en toute première ligne (le Pi tolère un commentaire avant)
  const premiere = (src) => { const v = src.match(/^[ \t]*#version[^\n]*\n/m); return v && v.index > 0 ? v[0] + src.slice(0, v.index) + src.slice(v.index + v[0].length) : src; };
  function programme(cle, url) {
    if (progs[cle]) return progs[cle];
    if (!(url in sources)) {
      sources[url] = null;
      fetch(url).then((r) => (r.ok ? r.text() : Promise.reject(new Error("HTTP " + r.status)))).then((s) => { sources[url] = s; })
        .catch((e) => { erreurs[cle] = "source : " + e.message; progs[cle] = { err: erreurs[cle] }; });
      return null;
    }
    if (!sources[url]) return null;
    const sh = (type, code) => { const s = gl.createShader(type); gl.shaderSource(s, code); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    try {
      const p = gl.createProgram();
      gl.attachShader(p, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, premiere(sources[url])));
      gl.bindAttribLocation(p, 0, "in_position"); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      progs[cle] = { p, loc: {} }; delete erreurs[cle];
    } catch (e) { erreurs[cle] = e.message; progs[cle] = { err: e.message }; console.warn("écrans :", cle, e.message); }
    return progs[cle];
  }
  const U = (P, n) => (n in P.loc ? P.loc[n] : (P.loc[n] = gl.getUniformLocation(P.p, n)));

  function texture(nom, r) {
    const cle = r.type + ":" + (r.file || nom);
    if (textures[cle]) return textures[cle];
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    const o = { tex, video: null };
    textures[cle] = o;
    const regleTex = () => { gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT); };
    regleTex();
    if (r.type === "image" && r.file) {
      const im = new Image();
      im.onload = () => { gl.bindTexture(gl.TEXTURE_2D, tex); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); regleTex(); };
      im.src = "/ecrans/ressource/" + r.file;
    } else if (r.type === "video" && r.file) {
      const v = document.createElement("video");
      v.src = "/ecrans/ressource/" + r.file; v.muted = true; v.loop = true; v.playsInline = true; v.play().catch(() => {});
      o.video = v;
    }
    return o;
  }

  // la texture audio (512 x 2 : spectre, onde), remplie avec le son du morceau quand il joue
  function majAudio() {
    if (!audioTex) {
      audioTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, audioTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    if (audio) {
      const f = new Uint8Array(audio.frequencyBinCount), w = new Uint8Array(audio.fftSize);
      audio.getByteFrequencyData(f); audio.getByteTimeDomainData(w);
      for (let i = 0; i < 512; i++) { audioBuf[i] = f[Math.min(f.length - 1, i)]; audioBuf[512 + i] = w[Math.floor(i * w.length / 512)]; }
    }
    gl.bindTexture(gl.TEXTURE_2D, audioTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 512, 2, 0, gl.RED, gl.UNSIGNED_BYTE, audioBuf);
    return audioTex;
  }
  // brancher le son du média de l'éditeur (après un geste de l'utilisateur : la lecture)
  function ecoute(media) {
    if (audio || !media) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const src = ctx.createMediaElementSource(media);
      audio = ctx.createAnalyser(); audio.fftSize = 1024; audio.smoothingTimeConstant = 0.6;
      src.connect(audio); audio.connect(ctx.destination);
      media.addEventListener("play", () => ctx.resume());
    } catch (e) { console.warn("écrans : pas d'analyse du son", e); }
  }

  const versRvb = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

  // une animation dans le tampon courant ; false si elle n'est pas (encore) prête
  function anime(nom, t, debut, vals, ph) {
    const a = CAT.animations[nom];
    if (!a) return false;
    const P = programme("a:" + nom, "/ecrans/shader/" + a.gauche + DEPOT);
    if (!P || P.err) return false;
    gl.useProgram(P.p);
    const sec = Math.max(0, (t - (debut || 0)) / 1000);
    gl.uniform1f(U(P, "uTaille"), T);
    gl.uniform1f(U(P, "iTime"), sec); gl.uniform2f(U(P, "iResolution"), T, T); gl.uniform4f(U(P, "iMouse"), 0, 0, 0, 0);
    gl.uniform1f(U(P, "iBoop"), 0); gl.uniform1f(U(P, "iBoopTime"), -100); gl.uniform1i(U(P, "iFrame"), Math.floor(sec * 60)); gl.uniform1f(U(P, "iTimeDelta"), 1 / 60);
    for (const [u, d] of Object.entries(a.uniforms)) {
      const v = vals && vals[u] !== undefined ? vals[u] : d.value, loc = U(P, u);
      if (!loc) continue;
      if (d.type === "float") gl.uniform1f(loc, +v);
      else if (d.type === "int") gl.uniform1i(loc, Math.round(v));
      else if (d.type === "vec2") gl.uniform2fv(loc, v);
      else if (d.type === "vec3") gl.uniform3fv(loc, typeof v === "string" ? versRvb(v) : v);
      else if (d.type === "vec4") gl.uniform4fv(loc, v);
    }
    if (ph && ph.piste) {
      const mus = a.uniforms.bpm && a.uniforms.bpm.type === "float" ? musique(ph.t) : null;
      ph = phases(ph.piste, ph.i0, ph.fin, ph.t, nom, demandes(P));
      if (mus) {                                       // l'horloge musicale : le tempo et la position du morceau
        const loc = U(P, "bpm");
        if (loc) gl.uniform1f(loc, mus.bpm);
        if ("bpmPhase" in ph) ph.bpmPhase = mus.beat * 60;
      }
    }
    else if (ph && ph.constants) {                     // essais : des réglages fixes depuis 0 (somme = taux × sec)
      const o = {};
      for (const n of demandes(P)) {
        const m = n.match(/^(\w+?)(Phase|Cycles)$/), vs = ph.constants;
        if (!m) continue;
        const parts = m[2] === "Cycles" ? [m[1]] : m[1].split("_");
        if (!parts.every((p) => vs[p] !== undefined)) continue;
        o[n] = m[2] === "Cycles" ? (Math.abs(vs[m[1]]) < 1e-3 ? 0 : ph.sec / vs[m[1]]) : parts.reduce((r, p) => r * vs[p], 1) * ph.sec;
      }
      ph = o;
    }
    for (const [u, v] of Object.entries(ph || {})) { const loc = U(P, u); if (loc) gl.uniform1f(loc, v); }
    let unite = 0;
    for (const [u, r] of Object.entries(a.ressources || {})) {
      const loc = U(P, u);
      if (!loc) continue;
      gl.activeTexture(gl.TEXTURE0 + unite);
      if (r.type === "audio") gl.bindTexture(gl.TEXTURE_2D, majAudio());
      else {
        const o = texture(u, r);
        gl.bindTexture(gl.TEXTURE_2D, o.tex);
        if (o.video && o.video.readyState >= 2) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, o.video);
      }
      gl.uniform1i(loc, unite++);
    }
    gl.bindVertexArray(quad);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return true;
  }
  function noir() { gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
  function tampons() {
    if (fbos) return fbos;
    fbos = [0, 1].map(() => {
      const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, T, T, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { fb, tex };
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return fbos;
  }

  // dessine l'état à t dans la toile ; renvoie ce qui est à l'écran (pour l'affichage) : {shader, transition, alpha}
  function dessine(t, et) {
    if (!gl || !CAT) return null;
    gl.viewport(0, 0, T, T);
    const nom = et && et.shader;
    enCours = nom || null;
    if (!nom || !CAT.animations[nom]) { gl.bindFramebuffer(gl.FRAMEBUFFER, null); noir(); return null; }
    const tr = et.tr, dt = t - et.debut;
    const enTr = tr && tr.duree > 0 && dt < tr.duree && dt >= 0;
    if (!enTr) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (!anime(nom, t, et.debut, et.vals, et.ph)) { const P = progs["a:" + nom]; gl.clearColor(P && P.err ? 0.15 : 0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
      return { shader: nom };
    }
    // la transition : l'ancienne animation (ou du noir) et la nouvelle dans deux tampons, mêlées par le shader de transition
    const [A, B] = tampons(), alpha = dt / tr.duree;
    gl.bindFramebuffer(gl.FRAMEBUFFER, A.fb); noir();
    if (et.prec) anime(et.prec.shader, t, et.prec.debut, et.prec.vals, et.prec.ph);
    gl.bindFramebuffer(gl.FRAMEBUFFER, B.fb); noir();
    anime(nom, t, et.debut, et.vals, et.ph);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const P = programme("t:" + tr.nom, "/ecrans/transition/" + tr.nom + ".glsl");
    if (!P || P.err) {                                         // transition pas prête : la nouvelle animation
      gl.useProgram(null); anime(nom, t, et.debut, et.vals, et.ph);
      return { shader: nom, transition: tr.nom, alpha };
    }
    gl.useProgram(P.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, A.tex);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, B.tex);
    gl.uniform1i(U(P, "tex1"), 0); gl.uniform1i(U(P, "tex2"), 1);
    gl.uniform1f(U(P, "alpha"), alpha); gl.uniform2f(U(P, "resolution"), T, T); gl.uniform1f(U(P, "iTime"), dt / 1000);
    gl.uniform1f(U(P, "uTaille"), T); gl.uniform1f(U(P, "blurEnabled"), 0); gl.uniform1f(U(P, "blurStrengthMax"), 0); gl.uniform1f(U(P, "flipX"), 0);
    gl.uniform4fv(U(P, "fromHex"), ancre(et.prec && et.prec.shader)); gl.uniform4fv(U(P, "toHex"), ancre(nom));
    gl.bindVertexArray(quad);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return { shader: nom, transition: tr.nom, alpha };
  }

  // conteneur : où poser la toile (l'image des écrans, vue « globale ») ; elle sert aussi de texture aux écrans de la tête
  async function init(conteneur, taille = 256) {
    T = taille;
    try { CAT = await (await fetch("/ecrans_catalogue.json?" + Date.now())).json(); } catch (e) { console.warn("écrans : pas de catalogue", e); return false; }
    api.catalogue = CAT;
    toile = document.createElement("canvas"); toile.width = toile.height = T; toile.className = "ecran-global";
    toile.title = "les écrans : l'animation (shader du Pi) et ses transitions";
    gl = toile.getContext("webgl2", { preserveDrawingBuffer: true, antialias: false });
    if (!gl) { api.erreur = "WebGL2 indisponible"; return false; }
    quad = gl.createVertexArray(); gl.bindVertexArray(quad);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    if (conteneur) conteneur.append(toile);
    api.toile = toile; api.actif = true;
    return true;
  }
  // après une synchronisation avec le proto : tout relire (catalogue, sources, programmes)
  async function recharge() {
    CAT = await (await fetch("/ecrans_catalogue.json?" + Date.now())).json();
    api.catalogue = CAT;
    for (const k of Object.keys(sources)) delete sources[k];
    for (const k of Object.keys(progs)) { if (progs[k].p) gl.deleteProgram(progs[k].p); delete progs[k]; }
    for (const k of Object.keys(erreurs)) delete erreurs[k];
  }

  // pour les essais (essai_phases.html) : l'image d'une animation à sec secondes, réglages et phases donnés ;
  // null si le programme n'est pas encore prêt
  function image(nom, sec, vals, ph) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, T, T); noir();
    if (!anime(nom, sec * 1000, 0, vals, ph)) return null;
    const px = new Uint8Array(T * T * 4);
    gl.readPixels(0, 0, T, T, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return px;
  }
  const api = { init, recharge, etat, dessine, image, phases, horloge, ecoute, courbe, transitionDe, erreurs, catalogue: null, toile: null, actif: false, enCours: () => enCours };
  racine.Ecrans = api;
})(window);
