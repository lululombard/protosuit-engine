// La tête du proto en 3D (2026-12-03) : les pièces du casque (fichiers 3D V3 / BoxCat), chaque LED à sa place
// (moteur/geometrie_tete.py) et les deux écrans ronds qui passent la vidéo. Repère des fichiers : X vers l'avant,
// Y vers la gauche du porteur, Z vers le haut, en mm.
"use strict";

const Tete3D = (() => {
  let R, scene, cam, ctl, el, pret = false;
  const couches = {};        // nom -> {points, couleurs (Float32Array), n}
  const diffus = {};         // bande -> [{geo, col, poids: [[sommet, led, w]...], norme}] : surfaces éclairées par en dessous
  const piecesG = new THREE.Group();

  // une LED vue sur un écran : la lumière émise est linéaire, l'écran attend du sRGB
  const LUT = new Float32Array(256);
  for (let i = 0; i < 256; i++) LUT[i] = Math.pow(i / 255, 1 / 2.2);

  function lueur() {
    const c = document.createElement("canvas"); c.width = c.height = 64;
    const g = c.getContext("2d"), d = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    d.addColorStop(0, "rgba(255,255,255,1)"); d.addColorStop(0.28, "rgba(255,255,255,.9)");
    d.addColorStop(0.5, "rgba(255,255,255,.25)"); d.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = d; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  }

  // une LED WS2812B : boîtier carré de 5 mm, presque jointif sur les panneaux, avec un peu de halo
  function carre() {
    const c = document.createElement("canvas"); c.width = c.height = 64;
    const g = c.getContext("2d");
    const d = g.createRadialGradient(32, 32, 10, 32, 32, 32);
    d.addColorStop(0, "rgba(255,255,255,.35)"); d.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = d; g.fillRect(0, 0, 64, 64);
    g.fillStyle = "rgba(255,255,255,.75)"; g.fillRect(14, 14, 36, 36);
    const e = g.createRadialGradient(32, 32, 0, 32, 32, 16);
    e.addColorStop(0, "rgba(255,255,255,1)"); e.addColorStop(1, "rgba(255,255,255,.75)");
    g.fillStyle = e; g.fillRect(14, 14, 36, 36);
    return new THREE.CanvasTexture(c);
  }

  function couche(nom, pos, taille, tex, profondeur = true) {
    const n = pos.length, g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos.flat()), 3));
    const col = new Float32Array(n * 3);
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const m = new THREE.PointsMaterial({ size: taille, map: tex, vertexColors: true, transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: profondeur, sizeAttenuation: true });
    const p = new THREE.Points(g, m);
    p.renderOrder = 12;          // après la visière teintée : les LEDs la traversent
    scene.add(p);
    couches[nom] = { p, col, n, gain: 1 };
  }

  // LEDs éteintes : de petits points sombres, pour voir où elles sont
  function eteintes(pos, taille) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos.flat()), 3));
    scene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: taille, color: 0x23252b, sizeAttenuation: true })));
  }

  // un diffuseur (les 3 zones d'une fin) : chaque sommet reçoit la lumière des LEDs proches (gaussienne de 12 mm) ;
  // les zones se touchent sans cloison, la lumière passe de l'une à l'autre
  // additif : la lueur s'ajoute à la pièce peinte (oreilles) au lieu de la remplacer (plastique blanc des fins)
  // versLeBas : les LEDs éclairent vers le bas (ruban des oreilles) : seules les faces tournées vers une LED et
  // plus basses qu'elle reçoivent sa lumière
  function diffuseur(bande, morceaux, leds, miroir, SIG = 12, additif = false, versLeBas = false) {
    const CUT = 3 * SIG, out = [];
    for (const z of morceaux) {
      const v = new Float32Array(z.v);
      if (miroir) for (let i = 1; i < v.length; i += 3) v[i] = -v[i];
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(v, 3));
      const nv = v.length / 3, col = new Float32Array(nv * 3);
      g.setAttribute("color", new THREE.BufferAttribute(col, 3));
      g.setIndex(new THREE.BufferAttribute(new Uint32Array(miroir ? z.i.map((x, k) => z.i[k - k % 3 + (2 - k % 3)]) : z.i), 1));
      // pour chaque sommet : les K LEDs les plus proches (la gaussienne rend les autres négligeables ; c'était le
      // gros du temps de calcul de chaque image), la somme complète gardée pour l'atténuation des bords
      const K = 6, poids = [], norme = new Float32Array(nv), normeK = new Float32Array(nv);
      let N = null;
      if (versLeBas) { g.computeVertexNormals(); N = g.attributes.normal.array; }
      const cand = [];
      for (let s = 0; s < nv; s++) {
        cand.length = 0;
        for (let j = 0; j < leds.length; j++) {
          const dx = v[s * 3] - leds[j][0], dy = v[s * 3 + 1] - leds[j][1], dz = v[s * 3 + 2] - leds[j][2];
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 > CUT * CUT) continue;
          if (N && (dz > 0.5 || -(dx * N[s * 3] + dy * N[s * 3 + 1] + dz * N[s * 3 + 2]) <= 0)) continue;
          const w = Math.exp(-d2 / (2 * SIG * SIG));
          cand.push([j, w]); norme[s] += w;
        }
        cand.sort((a, b) => b[1] - a[1]);
        for (let q = 0; q < Math.min(K, cand.length); q++) { poids.push(s, cand[q][0], cand[q][1]); normeK[s] += cand[q][1]; }
      }
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide,
        ...(additif ? { blending: THREE.AdditiveBlending, transparent: true, depthWrite: false } : {}) }));
      m.renderOrder = 3;
      scene.add(m);
      out.push({ g, col, poids: Float32Array.from(poids), norme, normeK, nv, fond: additif ? 0 : 0.035, acc: new Float32Array(nv * 3) });
    }
    // référence : la lumière reçue au milieu des zones, toutes LEDs allumées
    const tous = out.flatMap((o) => Array.from(o.norme)).filter((x) => x > 0).sort((a, b) => a - b);
    const ref = tous[Math.floor(tous.length * 0.6)] || 1;
    // moyenne des LEDs proches, atténuée là où il y en a peu (bords, pointe) : facteur rangé dans les poids
    for (const o of out) {
      const P = o.poids;
      for (let q = 0; q < P.length; q += 3) { const s = P[q]; P[q + 2] *= Math.min(1, o.norme[s] / ref) / Math.max(o.normeK[s], 1e-6); }
      o.vide = Array.from({ length: o.nv }, (_, s) => o.norme[s] === 0);
    }
    diffus[bande] = out;
  }

  function eclaire(bande, c, k) {
    for (const o of diffus[bande]) {
      const acc = o.acc, P = o.poids, col = o.col, fond = o.fond;
      acc.fill(0);
      for (let q = 0; q < P.length; q += 3) {
        const s = P[q] * 3, cc = c[P[q + 1]];
        if (!cc) continue;
        const w = P[q + 2] * k;
        acc[s] += w * cc[0]; acc[s + 1] += w * cc[1]; acc[s + 2] += w * cc[2];
      }
      for (let i = 0; i < acc.length; i++) { const v = acc[i] | 0; col[i] = fond + LUT[v > 255 ? 255 : v]; }
      o.g.attributes.color.needsUpdate = true;
    }
  }

  function maillageSombre(z, miroir) {
    const v = new Float32Array(z.v);
    if (miroir) for (let i = 1; i < v.length; i += 3) v[i] = -v[i];
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(v, 3));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(z.i), 1));
    g.computeVertexNormals();
    return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x0b2c8c, metalness: 0.65, roughness: 0.3, side: THREE.DoubleSide }));
  }

  // les écrans montrent la vidéo, ou une autre source (la toile des shaders de l'éditeur v2 : sourceEcrans)
  const ecrans = [];
  let sourceEc = null;   // null = la vidéo de départ
  function cadre(tex, el) {                       // l'image remplit le cercle sans être déformée
    const w = el.videoWidth || el.width || 1, h = el.videoHeight || el.height || 1, a = w / h;
    tex.repeat.set(a > 1 ? 1 / a : 1, a > 1 ? 1 : a);
    tex.offset.set((1 - tex.repeat.x) / 2, (1 - tex.repeat.y) / 2);
  }
  function sourceEcrans(el) {
    if (el === sourceEc) return;
    sourceEc = el;
    for (const E of ecrans) {
      let tex = E.tex0;                             // la vidéo de départ : sa texture, recadrée à son chargement
      if (el !== E.video) { tex = el instanceof HTMLVideoElement ? new THREE.VideoTexture(el) : new THREE.CanvasTexture(el); tex.encoding = THREE.sRGBEncoding; cadre(tex, el); }
      const ancien = E.m.material.map; E.m.material.map = tex; E.m.material.needsUpdate = true;
      if (ancien && ancien !== E.tex0) ancien.dispose();
    }
  }
  function ecran(info, video, miroir) {
    const tex = new THREE.VideoTexture(video);
    tex.encoding = THREE.sRGBEncoding;
    const g = new THREE.CircleGeometry(info.rayon, 72);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
    const n = new THREE.Vector3(...info.normale);
    m.position.set(...info.centre).addScaledVector(n, 7);
    // le haut de l'image vers le haut de la tête
    const haut = new THREE.Vector3(0, 0, 1).addScaledVector(n, -n.z).normalize();
    const droite = new THREE.Vector3().crossVectors(haut, n);
    if (miroir) droite.negate();
    m.matrixAutoUpdate = false;
    m.matrix.makeBasis(droite, haut, n).setPosition(m.position);
    const recadre = () => {                       // l'image remplit le cercle sans être déformée
      const a = (video.videoWidth || 1) / (video.videoHeight || 1);
      tex.repeat.set(a > 1 ? 1 / a : 1, a > 1 ? 1 : a);
      tex.offset.set((1 - tex.repeat.x) / 2, (1 - tex.repeat.y) / 2);
    };
    video.addEventListener("loadedmetadata", recadre); recadre();
    scene.add(m);
    ecrans.push({ m, tex0: tex, video });
  }

  async function init(conteneur, video) {
    el = conteneur;
    R = new THREE.WebGLRenderer({ antialias: true });
    R.setPixelRatio(devicePixelRatio);
    R.outputEncoding = THREE.sRGBEncoding;
    el.appendChild(R.domElement);
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x050507);
    cam = new THREE.PerspectiveCamera(35, 1, 5, 5000);
    cam.up.set(0, 0, 1);
    ctl = new THREE.OrbitControls(cam, R.domElement);
    ctl.enableDamping = true;
    vue("face");
    scene.add(new THREE.HemisphereLight(0x8890a0, 0x101014, 0.55));
    // un environnement simple (haut clair, bas sombre, deux bandes lumineuses) pour les reflets de la peinture
    const env = new THREE.Scene();
    const sph = new THREE.SphereGeometry(1000, 32, 16), cs = [];
    for (let i = 0; i < sph.attributes.position.count; i++) {
      const z = sph.attributes.position.getZ(i) / 1000, x = sph.attributes.position.getX(i) / 1000;
      const k = 0.08 + 0.5 * Math.max(0, z) ** 2 + (Math.abs(z - 0.35) < 0.08 && x > 0 ? 0.9 : 0);
      cs.push(k, k, k * 1.05);
    }
    sph.setAttribute("color", new THREE.Float32BufferAttribute(cs, 3));
    env.add(new THREE.Mesh(sph, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
    env.rotation.x = Math.PI / 2;
    scene.environment = new THREE.PMREMGenerator(R).fromScene(env, 0.02).texture;
    const dl = new THREE.DirectionalLight(0xffffff, 0.35); dl.position.set(500, -200, 600); scene.add(dl);
    scene.add(piecesG);

    // les maillages du casque et de la visière ne sont pas dans le dépôt : sans eux, on voit seulement les LEDs
    const lit = (u, vide) => fetch(u).then((r) => (r.ok ? r.json() : vide));
    const [pieces, L] = await Promise.all([lit("/tete/pieces.json", []), lit("/tete/leds.json", null)]);
    const dec = (s) => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u.buffer; };
    // la coque du proto : peinture bleu profond métallisée ; le casque intérieur et les supports, sombres
    const BLEU = new THREE.MeshStandardMaterial({ color: 0x0b2c8c, metalness: 0.65, roughness: 0.3, side: THREE.DoubleSide });
    const SOMBRE = new THREE.MeshStandardMaterial({ color: 0x15161a, metalness: 0.1, roughness: 0.85, side: THREE.DoubleSide });
    const SOMBRES = new Set(["mask", "helmb", "helmt", "wsl", "wsr", "scrl", "scrr", "oled", "boop"]);
    for (const m of pieces) {
      if (m.g === "elec") continue;                  // le Pi 5 dans la fin : pas utile ici
      const g = new THREE.BufferGeometry(), q = new Int16Array(dec(m.v)), p = new Float32Array(q.length);
      for (let i = 0; i < q.length; i++) p[i] = q[i] / 20;
      g.setAttribute("position", new THREE.BufferAttribute(p, 3));
      g.setIndex(new THREE.BufferAttribute(m.f === "H" ? new Uint16Array(dec(m.i)) : new Uint32Array(dec(m.i)), 1));
      g.computeVertexNormals();
      piecesG.add(new THREE.Mesh(g, SOMBRES.has(m.k) ? SOMBRE : BLEU));
    }
    const tex = lueur();
    const tc = carre();
    for (const k of ["panneau_droit", "panneau_gauche"]) { eteintes(L[k], 3.5); couche(k, L[k], 8.9, tc); couches[k].gain = 0.85; }
    // bandes dans l'ordre du firmware de l'ESP32 : 0 arche, 1 oreille D, 2 fin D, 3 fin G, 4 oreille G
    const bandes = [["arche", 2.4], ["oreille_droite", 10], ["fin_droite", 10], ["fin_gauche", 10], ["oreille_gauche", 10]];
    bandes.forEach(([k, s], id) => {
      if (k.startsWith("fin")) diffuseur("b" + id, L.diffuseurs_fin_gauche, L[k], k === "fin_droite");
      else if (k.startsWith("oreille")) {
        // la bande court dans l'oreille ; seul le dessus s'éclaire, le reste fait partie de la silhouette
        const g = k === "oreille_gauche";
        // l'oreille peinte ; le ruban, sous le dessus, éclaire vers le bas l'intérieur de l'oreille (pas le
        // dessus ni l'extérieur) ; les LEDs elles-mêmes se voient par en dessous
        piecesG.add(maillageSombre(L.maillage_oreille_droite, g));
        diffuseur("b" + id, [L.maillage_oreille_droite], L[k], g, 22, true, true);
        couche("p" + id, L[k], 6, tex);
      }
      // l'arche est au fond de son sillon : toujours dessinée, sinon les pièces la cachent
      else { couche("b" + id, L[k], s * 1.6, tex, k !== "arche"); }
      if (k === "arche") couches.b0.gain = 0.45;     // LEDs très serrées (~1 mm) : les lueurs se recouvrent
    });
    // la visière teintée devant les panneaux : on ne voit pas le visage du porteur, les LEDs passent au travers
    const Vz = await lit("/tete/visiere.json", { v: [], i: [] });
    const gv = new THREE.BufferGeometry();
    gv.setAttribute("position", new THREE.BufferAttribute(new Float32Array(Vz.v), 3));
    gv.setIndex(new THREE.BufferAttribute(new Uint32Array(Vz.i), 1));
    gv.computeVertexNormals();
    const visiere = new THREE.Mesh(gv, new THREE.MeshStandardMaterial({ color: 0x030304, metalness: 0.3, roughness: 0.08,
      transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide }));
    visiere.renderOrder = 10;
    piecesG.add(visiere);
    ecran(L.ecrans.gauche, video, false);
    ecran(L.ecrans.droit, video, true);
    new ResizeObserver(taille).observe(el); taille();
    pret = true;
  }

  function taille() {
    const w = el.clientWidth, h = el.clientHeight;
    if (!w || !h) return;
    R.setSize(w, h, false); R.domElement.style.width = w + "px"; R.domElement.style.height = h + "px";
    cam.aspect = w / h; cam.updateProjectionMatrix();
  }

  const VUES = { face: [720, 0, 260], troisquarts: [560, -460, 300], cote: [110, -760, 190], dessus: [160, 0, 900] };
  function vue(k) {
    cam.position.set(...VUES[k]);
    ctl.target.set(115, 0, 165);
    ctl.update();
  }

  // c : couleurs 0..255 [[r, g, b], ...] ou Uint8Array RGB à plat ; k : luminosité 0..1
  function remplit(nom, c, k) {
    if (nom[0] === "b" && couches["p" + nom.slice(1)]) remplit("p" + nom.slice(1), c, k);    // les LEDs du ruban des oreilles
    if (diffus[nom]) return eclaire(nom, c, k);
    const C = couches[nom];
    if (!C) return;
    const col = C.col, plat = !Array.isArray(c);
    for (let i = 0; i < C.n; i++) {
      for (let j = 0; j < 3; j++) {
        const v = plat ? c[i * 3 + j] : (c[i] ? c[i][j] : 0);
        col[i * 3 + j] = LUT[Math.max(0, Math.min(255, v * k | 0))] * C.gain;
      }
    }
    C.p.geometry.attributes.color.needsUpdate = true;
  }

  function dessine() {
    if (!pret) return;
    if (sourceEc && !(sourceEc instanceof HTMLVideoElement)) for (const E of ecrans) E.m.material.map.needsUpdate = true;
    ctl.update();
    R.render(scene, cam);
  }

  return { init, remplit, dessine, vue, sourceEcrans, pieces: piecesG, _cam: () => [cam, ctl], _diffus: diffus, _couches: couches };
})();
