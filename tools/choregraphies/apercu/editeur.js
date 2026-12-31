// Éditeur de mise en scène (2026-12-03), sur l'aperçu (app.js).
//
// La mise en scène (direction.json) est éditée dans la page : sections sur la timeline (clic sur la bande du haut :
// choisir ; glisser une limite : la déplacer, calée sur les temps, Alt pour ne pas caler ; clic droit : menu ;
// N : nouvelle section à la mesure, A : accent), proposition de départ tirée de la beatmap, cartes, chaque réglage de
// styles/styles.json selon son type, accents de la tête. Chaque modification est compilée aussitôt par le serveur
// sans rien enregistrer (/api/essai) : les bandes et la timeline suivent tout de suite, le visage du vrai firmware
// suit quelques secondes après. « Enregistrer » écrit direction.json (l'ancien va dans historique/) et compile pour
// de vrai ; « Envoyer au Pi » pose la chorégraphie enregistrée à côté du média sur le Pi.
// Ctrl+Z / Ctrl+Maj+Z : annuler / refaire ; Ctrl+S : enregistrer.
"use strict";

const Ed = (() => {
  const E = {
    actif: localStorage.getItem("editer") !== "0",
    D: null,            // la mise en scène en cours d'édition (brute, comme dans direction.json)
    sel: null,          // la section choisie (un objet de D.sections)
    pile: [], refaire: [],
    sale: false,        // différente du fichier enregistré
    erreur: null, msg: "",
    rendu: 0,           // numéro du dernier rendu de visage demandé
    glisse: null,       // limite en cours de déplacement
    bloque: false,
  };
  const panneau = $("editeur");

  // ------------------------------------------------------------ libellés
  const NOMS = {
    mood: "ambiance", faces: "expressions", every: "mesures par expression", effect: "effet écran", late: "fin de montée",
    bright: "luminosité de la tête", clap: "accent sur les claps", whistle_head: "tête sur le motif léger", syncope: "syncopes",
    colors: "couleurs A / B", color_at: "couleurs du clip à", tint: "teinte", tint_k: "force de la teinte",
    flip: "inversion A / B", flip_every: "mesures par inversion",
    level: "lumière de fond", level_to: "fond à la fin", breathe: "respiration (période)", breathe_amp: "amplitude",
    glitch: "glitch de fond", flicker: "scintillement", silent: "silence",
    ears: "oreilles", alt: "claps / notes alternés", lr: "gauche / droite", swap: "noir / blanc", pulse: "force des notes",
    tau: "extinction d'une note", beats: "coup sur chaque temps", rolls: "rafales", holds: "notes tenues", whistle: "motif léger",
  };
  const GROUPES = [
    ["Partie", ["mood"]],
    ["Tête : expressions et effets", ["faces", "every", "effect", "late", "bright", "clap", "whistle_head", "syncope"]],
    ["Couleurs", ["colors", "color_at", "tint", "tint_k", "flip", "flip_every"]],
    ["Où et comment frappent les notes", ["ears", "alt", "lr", "swap", "pulse", "tau", "beats", "rolls", "holds", "whistle"]],
    ["Lumière de fond", ["level", "level_to", "breathe", "breathe_amp", "glitch", "flicker", "silent"]],
  ];
  const ZONES5 = [["arch", "arche"], ["earL", "oreille G"], ["earR", "oreille D"], ["finL", "fin G"], ["finR", "fin D"]];

  const copie = (x) => JSON.parse(JSON.stringify(x));
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const el = (tag, attrs = {}, ...enfants) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k.startsWith("on")) e[k] = v;
      else if (k === "class") e.className = v;
      else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? "" : v);
    }
    for (const x of enfants.flat()) if (x != null) e.append(x instanceof Node ? x : document.createTextNode(x));
    return e;
  };
  const sorted = () => E.D.sections.sort((a, b) => a.t - b.t);
  const cartes = (sc) => (sc.style ? [].concat(sc.style) : []);

  // ce que les cartes donnent (comme compile_choreo.resolve_style)
  function resout(noms, vu = []) {
    const out = {};
    for (const n of noms) {
      const st = STY.styles[n];
      if (!st || vu.includes(n)) continue;
      const r = st.reglages || {};
      Object.assign(out, r.style ? resout([].concat(r.style), [...vu, n]) : {});
      for (const [k, v] of Object.entries(r)) if (k !== "style") out[k] = v;
    }
    return out;
  }

  // temps calé sur le temps (ou la mesure) le plus proche, selon les lignes rouges de la beatmap
  function cale(ms, mesure = false) {
    const q = timingAt(ms), u = q.bl * (mesure ? 4 : 1);
    return Math.max(0, Math.round(q.rs + Math.round((ms - q.rs) / u) * u));
  }
  const ici = () => video.currentTime * 1000;

  // ------------------------------------------------------------ modifications, annulation
  function modifie(fn, { rendu = true } = {}) {
    E.pile.push(JSON.stringify({ D: E.D, sel: E.D ? E.D.sections.indexOf(E.sel) : -1 }));
    if (E.pile.length > 200) E.pile.shift();
    E.refaire = [];
    fn();
    sorted();
    E.sale = true;
    if (rendu) dessine();
    essaiBientot();
  }
  function restaure(pile, autre) {
    if (!pile.length) return;
    autre.push(JSON.stringify({ D: E.D, sel: E.D ? E.D.sections.indexOf(E.sel) : -1 }));
    const x = JSON.parse(pile.pop());
    E.D = x.D;
    E.sel = E.D ? E.D.sections[Math.max(0, x.sel)] || E.D.sections[0] : null;
    E.sale = true;
    dessine();
    essaiBientot();
  }

  // ------------------------------------------------------------ serveur
  let minuteur = null;
  function essaiBientot() { clearTimeout(minuteur); minuteur = setTimeout(essai, 250); }

  async function poste(quoi, corps) {
    const r = await fetch(`/api/${quoi}/${M.nom}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corps ?? null) });
    const j = await r.json();
    if (!r.ok || j.erreur) throw new Error(j.erreur || r.status);
    return j;
  }

  let numEssai = 0;
  async function essai() {
    const nom = M.nom, D = E.D, n = ++numEssai;
    if (!D) {                    // revenu à « pas de mise en scène » (annulation) : la chorégraphie automatique
      const m = await api("/api/morceau/" + nom);
      if (n !== numEssai) return;
      M.choreo = m.choreo; appliqueDirection(null, null); reinitLissage();
      await chargeVisage(nom, "/api/visage/");
      statut();
      return;
    }
    try {
      const r = await poste("essai", D);
      if (M.nom !== nom || n !== numEssai) return;     // une autre modification est déjà partie
      E.erreur = null;
      M.choreo = r.choreo;
      M.duree = r.choreo.duration_ms;
      appliqueDirection(D, r.sections);
      reinitLissage();
      E.rendu = r.rendu;
      E.msg = "visage : rendu en cours…";
      suitRendu(nom, r.rendu);
    } catch (e) {
      E.erreur = String(e.message || e);
    }
    statut();
  }

  let suivi = null;
  function suitRendu(nom, n) {
    clearTimeout(suivi);
    suivi = setTimeout(async () => {
      if (M.nom !== nom || n !== E.rendu) return;
      const r = await (await fetch(`/api/essai-etat/${nom}`)).json();
      const e = r.essai || {};
      if (e.erreur && !e.en_cours) { E.msg = "visage : " + e.erreur; statut(); return; }
      if ((e.fait || 0) >= n) {
        await chargeVisage(nom, "/api/visage-essai/");
        E.msg = "";
        statut();
      } else suitRendu(nom, n);
    }, 700);
  }

  async function enregistre() {
    if (!E.D) return;
    E.msg = "enregistrement…"; statut();
    try {
      const r = await poste("enregistre", E.D);
      E.sale = false;
      E.msg = "enregistré" + (r.visage === "en cours" ? " (visage en cours de rendu)" : "");
      etatPi();
    } catch (e) { E.erreur = "pas enregistré : " + (e.message || e); }
    statut();
  }

  async function envoie() {
    if (E.sale) {
      if (!confirm("Les modifications ne sont pas enregistrées. Les enregistrer, puis envoyer au Pi ?")) return;
      await enregistre();
      if (E.sale) return;
    } else if (!confirm(`Envoyer la chorégraphie de « ${M.morceau.titre} » au Pi ?\n(si une vidéo joue, elle prendra la nouvelle au prochain lancement)`)) return;
    E.msg = "envoi au Pi…"; statut();
    try {
      const r = await poste("envoie");
      E.msg = r.sortie || "envoyé";
      if (!r.ok) E.erreur = r.sortie;
    } catch (e) { E.erreur = "envoi : " + (e.message || e); }
    statut();
    etatPi();
  }

  async function propose() {
    if (E.D && !confirm("Remplacer toutes les sections par celles tirées de la beatmap (kiai, pauses, marque-pages, tempo) ?\nLes accents et le reste sont gardés ; Ctrl+Z pour revenir en arrière.")) return;
    try {
      const p = await poste("proposition");
      modifie(() => {
        if (!E.D) E.D = p;
        else E.D.sections = p.sections;
        E.sel = E.D.sections[0];
      });
      E.msg = `${p.sections.length} sections proposées depuis la beatmap`;
    } catch (e) { E.erreur = "proposition : " + (e.message || e); }
    statut();
  }

  // nouvelle section à la mesure la plus proche de ms, avec les cartes de la section où elle tombe
  function nouvelleSection(ms, mesure = true) {
    if (!E.D) return;
    const t = cale(ms, mesure);
    if (t <= 0 || E.D.sections.some((s) => Math.abs(s.t - t) < 50)) { E.msg = "il y a déjà une section qui commence là"; statut(); return; }
    const avant = [...E.D.sections].reverse().find((s) => s.t < t) || E.D.sections[0];
    const x = { t };
    if (avant.style) x.style = copie(avant.style);
    modifie(() => { E.D.sections.push(x); E.sel = x; });
    ouvre();
  }
  function accentA(ms) {
    if (!E.D) return;
    modifie(() => { (E.D.accents ||= []).push([cale(ms), 300, 12, 4]); E.D.accents.sort((a, b) => a[0] - b[0]); });
    ouvre();
    const d = panneau.querySelector("details.accents"); if (d) d.open = true;
  }
  function sectionA(ms) { return E.D ? [...E.D.sections].reverse().find((s) => s.t <= ms) || E.D.sections[0] : null; }
  function ouvre() {
    if (E.actif) return;
    E.actif = true; localStorage.setItem("editer", "1");
    $("editer").classList.add("actif"); panneau.style.display = "";
    dessine(); etatPi();
  }

  let pi = "";
  async function etatPi() {
    try { const r = await (await fetch(`/api/pi/${M.nom}`)).json(); pi = r.etat; } catch { pi = "?"; }
    statut();
  }

  // ------------------------------------------------------------ panneau
  function statut() {
    const s = panneau.querySelector(".statut");
    if (!s) return;
    s.innerHTML = "";
    s.append(
      el("span", { class: E.sale ? "sale" : "propre" }, E.sale ? "● modifié, pas enregistré" : "✓ enregistré"),
      el("span", { class: "doux" }, pi ? ` · Pi : ${pi}` : ""),
    );
    if (E.erreur) s.append(el("div", { class: "erreur" }, E.erreur));
    else if (E.msg) s.append(el("div", { class: "doux" }, E.msg));
    panneau.querySelector("#ed-enr").disabled = !E.sale;
    panneau.querySelector("#ed-annule").disabled = !E.pile.length;
    panneau.querySelector("#ed-refait").disabled = !E.refaire.length;
  }

  function dessine() {
    panneau.innerHTML = "";
    panneau.append(el("div", { class: "barre-ed" },
      el("button", { id: "ed-enr", title: "Ctrl+S : écrit direction.json (l'ancien va dans historique/) et compile", onclick: enregistre }, "💾 Enregistrer"),
      el("button", { title: "copie la chorégraphie enregistrée à côté du média sur le Pi", onclick: envoie }, "📡 Envoyer au Pi"),
      el("button", { id: "ed-annule", title: "Ctrl+Z", onclick: () => restaure(E.pile, E.refaire) }, "↶"),
      el("button", { id: "ed-refait", title: "Ctrl+Maj+Z", onclick: () => restaure(E.refaire, E.pile) }, "↷"),
      el("button", { title: "oublier les modifications et relire direction.json", onclick: async () => { if (!E.sale || confirm("Oublier les modifications ?")) { E.sale = false; await charge(M.nom); } } }, "⟲"),
    ), el("div", { class: "statut" }));

    panneau.append(aide());
    if (!E.D) {
      panneau.append(el("p", {}, "Ce morceau suit les règles automatiques du compilateur (pas de direction.json)."),
        el("button", { class: "principal", title: "sections coupées aux kiai, pauses, marque-pages d'osu! (Ctrl+B) et changements de tempo, avec une carte de départ chacune", onclick: propose }, "✨ Partir de la beatmap osu!"), " ",
        el("button", { onclick: () => {
          E.D = { _doc: `Mise en scène de ${M.morceau.titre} (${M.morceau.artiste}), commencée dans l'éditeur le ${new Date().toISOString().slice(0, 10)}.`, accents: [], sections: [{ t: 0, style: "groove" }] };
          E.sel = E.D.sections[0];
          modifie(() => {});
        } }, "Créer une mise en scène"));
      statut();
      return;
    }
    if (!E.D.sections.includes(E.sel)) E.sel = E.D.sections[0];
    panneau.append(section(E.sel), bibliotheque(), accents(),
      el("div", { class: "ligne-ed" }, el("button", { title: "remplace les sections par celles tirées de la beatmap (annulable)", onclick: propose }, "✨ Refaire les sections depuis la beatmap…")));
    statut();
  }

  function aide() {
    const ouvert = localStorage.getItem("aide-ed") !== "0";
    const d = el("details", { class: "groupe-ed aide", open: ouvert, ontoggle: (e) => localStorage.setItem("aide-ed", e.target.open ? "1" : "0") },
      el("summary", {}, "Comment faire"),
      el("ul", {},
        el("li", {}, el("b", {}, "Une section"), " = un moment du morceau (refrain, pause...) avec ses cartes et réglages. Elle dure jusqu'à la suivante."),
        el("li", {}, el("b", {}, "Pour commencer"), " : ✨ partir de la beatmap (coupe aux kiai, pauses, marque-pages osu! Ctrl+B, changements de tempo)."),
        el("li", {}, el("b", {}, "Couper"), " : place la tête de lecture, puis ", el("kbd", {}, "N"), " ou clic droit → nouvelle section (calée sur la mesure)."),
        el("li", {}, el("b", {}, "Recaler"), " : glisse la limite d'une section dans la bande du haut (calée sur les temps, Alt : libre)."),
        el("li", {}, el("b", {}, "Choisir"), " : clic sur une section dans la bande du haut ; survol : ce qui la forme."),
        el("li", {}, el("b", {}, "Accent"), " (un coup de la tête à un instant) : ", el("kbd", {}, "A"), " ou clic droit."),
        el("li", {}, "Tout est essayé tout de suite ; ", el("b", {}, "💾"), " pour garder, ", el("b", {}, "📡"), " pour le Pi. ", el("kbd", {}, "Ctrl+Z"), " annule.")));
    return d;
  }

  // -------- la section choisie
  function section(sc) {
    const i = E.D.sections.indexOf(sc), n = E.D.sections.length;
    const suiv = E.D.sections[i + 1];
    const fin = suiv ? suiv.t : M.duree;
    const bloc = el("div", { class: "bloc" });
    bloc.append(el("div", { class: "titre-sec" },
      el("button", { disabled: i === 0, title: "section précédente", onclick: () => { E.sel = E.D.sections[i - 1]; dessine(); } }, "◀"),
      el("b", {}, `Section ${i + 1} / ${n}`),
      el("button", { disabled: i === n - 1, title: "section suivante", onclick: () => { E.sel = E.D.sections[i + 1]; dessine(); } }, "▶"),
      el("span", { class: "doux" }, `${fmt(sc.t)} → ${fmt(fin)}`),
      el("button", { title: "aller au début de la section", onclick: () => { video.currentTime = sc.t / 1000; reinitLissage(); } }, "⏮"),
    ));
    bloc.append(el("input", { class: "nom", type: "text", value: sc._ ?? "", placeholder: "nom de la section (note libre)",
      onchange: (e) => modifie(() => { if (e.target.value) sc._ = e.target.value; else delete sc._; }) }));
    // début
    const debut = el("div", { class: "ligne-ed" }, el("label", { title: "début de la section (temps de la vidéo)" }, "début"));
    if (i === 0) debut.append(el("span", {}, `${sc.t} ms`));
    else {
      const bl = timingAt(sc.t).bl;
      debut.append(
        el("button", { title: "un temps plus tôt", onclick: () => modifie(() => (sc.t = Math.max(1, cale(sc.t - bl)))) }, "−1 t"),
        el("input", { type: "number", value: sc.t, step: 10, style: "width:90px", onchange: (e) => modifie(() => (sc.t = Math.max(1, Math.round(+e.target.value)))) }),
        el("button", { title: "un temps plus tard", onclick: () => modifie(() => (sc.t = cale(sc.t + bl))) }, "+1 t"),
        el("button", { title: "au temps le plus proche de la tête de lecture", onclick: () => modifie(() => (sc.t = Math.max(1, cale(ici())))) }, "⇤ ici"),
      );
    }
    bloc.append(debut);
    bloc.append(el("div", { class: "ligne-ed" },
      el("button", { title: "nouvelle section à la mesure la plus proche de la tête de lecture, avec les mêmes cartes", onclick: coupe }, "✂ couper ici"),
      el("button", { title: "copie de cette section juste après (au milieu)", onclick: () => {
        const t = cale(sc.t + (fin - sc.t) / 2, true);
        if (t <= sc.t || t >= fin) return;
        const x = copie(sc); x.t = t; modifie(() => { E.D.sections.push(x); E.sel = x; });
      } }, "⎘ dupliquer"),
      el("button", { disabled: n <= 1, title: "supprimer : la section précédente s'étend jusqu'à la suivante", onclick: () => {
        if (!confirm(`Supprimer la section ${i + 1}${sc._ ? " (" + sc._ + ")" : ""} ?`)) return;
        modifie(() => { E.D.sections.splice(i, 1); if (i === 0) E.D.sections[0].t = 0; E.sel = E.D.sections[Math.max(0, i - 1)]; });
      } }, "🗑 supprimer"),
    ));

    // cartes
    const cs = cartes(sc);
    const ligneCartes = el("div", { class: "cartes" });
    cs.forEach((nom, k) => {
      const st = STY.styles[nom];
      ligneCartes.append(el("span", { class: "carte" + (st ? "" : " inconnue"), title: st ? st.description : "carte inconnue" },
        k > 0 ? el("button", { class: "mini", title: "plus tôt (les suivantes l'emportent)", onclick: () => modifie(() => { const l = cartes(sc); [l[k - 1], l[k]] = [l[k], l[k - 1]]; ecritCartes(sc, l); }) }, "‹") : null,
        nom,
        el("button", { class: "mini", title: "retirer la carte", onclick: () => modifie(() => { const l = cartes(sc); l.splice(k, 1); ecritCartes(sc, l); }) }, "×")));
    });
    if (!cs.length) ligneCartes.append(el("span", { class: "doux" }, "aucune carte : seulement les réglages ci-dessous"));
    bloc.append(el("div", { class: "sous-ed" }, "cartes (dans l'ordre, puis les réglages de la section)"), ligneCartes);

    // réglages
    const herite = resout(cs);
    const P = STY.parametres;
    const vus = new Set(["t", "style", "_"]);
    for (const [titre, cles] of GROUPES) {
      const g = el("details", { class: "groupe-ed", open: true }, el("summary", {}, titre));
      for (const k of cles) if (P[k]) { g.append(reglage(sc, k, P[k], herite)); vus.add(k); }
      bloc.append(g);
    }
    const autres = Object.keys(P).filter((k) => !vus.has(k));
    if (autres.length) {
      const g = el("details", { class: "groupe-ed", open: true }, el("summary", {}, "Autres"));
      for (const k of autres) g.append(reglage(sc, k, P[k], herite));
      bloc.append(g);
    }
    const inconnus = Object.keys(sc).filter((k) => !P[k] && k !== "_" && k !== "style");
    if (inconnus.length) bloc.append(el("div", { class: "doux" }, "autres clés gardées telles quelles : " + inconnus.join(", ")));
    return bloc;
  }

  function ecritCartes(sc, l) {
    if (!l.length) delete sc.style; else sc.style = l.length === 1 ? l[0] : l;
  }

  function coupe() {
    const sc = E.sel, t = cale(ici(), true);
    if (E.D.sections.some((s) => Math.abs(s.t - t) < 50)) return alert("Il y a déjà une section qui commence là.");
    const avant = [...E.D.sections].reverse().find((s) => s.t < t) || sc;
    const x = { t };
    if (avant.style) x.style = copie(avant.style);
    modifie(() => { E.D.sections.push(x); E.sel = x; });
  }

  // une ligne de réglage : valeur de la section (surcharge) ou celle des cartes, ou le défaut
  function reglage(sc, k, p, herite) {
    const surcharge = Object.prototype.hasOwnProperty.call(sc, k);
    const v = surcharge ? sc[k] : (k in herite ? herite[k] : p.defaut);
    const origine = surcharge ? "réglé ici" : (k in herite ? "des cartes" : (p.defaut !== undefined ? "défaut" : "pas réglé"));
    const met = (val) => modifie(() => { if (val === undefined) delete sc[k]; else sc[k] = val; });
    const ligne = el("div", { class: "param" + (surcharge ? " surcharge" : "") + (v === undefined ? " absent" : "") });
    ligne.append(el("label", { title: `${k} : ${p.description || ""}` }, NOMS[k] || k, el("small", {}, k)));
    const ctl = el("div", { class: "ctl" });
    controle(ctl, k, p, v, met);
    ligne.append(ctl);
    ligne.append(el("span", { class: "origine", title: surcharge && k in herite ? "les cartes donnent : " + JSON.stringify(herite[k]) : "" }, origine,
      surcharge ? el("button", { class: "mini", title: "enlever ce réglage : revenir aux cartes / au défaut", onclick: () => met(undefined) }, "×") : null));
    return ligne;
  }

  function controle(ctl, k, p, v, met) {
    const opt = (val, txt, choisi) => el("option", { value: val, selected: choisi }, txt);
    switch (p.type) {
      case "choix": {
        const s = el("select", { onchange: (e) => met(e.target.value) });
        if (v === undefined) s.append(opt("", "—", true));
        for (const x of p.valeurs) s.append(opt(x, x, x === v));
        ctl.append(s); break;
      }
      case "nombre":
        ctl.append(el("input", { type: "number", min: p.min, max: p.max, step: 1, value: v ?? "", style: "width:70px", onchange: (e) => met(e.target.value === "" ? undefined : +e.target.value) }));
        break;
      case "fraction": {
        const max = p.max ?? 1, val = el("span", { class: "val" }, v === undefined ? "—" : (+v).toFixed(2));
        ctl.append(el("input", { type: "range", min: p.min ?? 0, max, step: max > 1 ? 0.02 : 0.01, value: v ?? 0,
          oninput: (e) => (val.textContent = (+e.target.value).toFixed(2)), onchange: (e) => met(+e.target.value) }), val);
        break;
      }
      case "ms":
        ctl.append(el("input", { type: "number", step: 10, value: v ?? "", style: "width:90px", onchange: (e) => met(e.target.value === "" ? undefined : Math.round(+e.target.value)) }), " ms");
        if (k !== "breathe") ctl.append(el("button", { class: "mini", title: "la tête de lecture", onclick: () => met(Math.round(ici())) }, "ici"));
        break;
      case "bool":
        ctl.append(el("input", { type: "checkbox", checked: !!v, onchange: (e) => met(e.target.checked) }));
        break;
      case "couleur":
        ctl.append(el("input", { type: "color", value: "#" + (v || "ffffff"), onchange: (e) => met(e.target.value.slice(1)) }));
        break;
      case "couleurs2": {
        const c = v || [null, null];
        const ch = (i) => el("input", { type: "color", value: "#" + (c[i] || "808080"), onchange: (e) => { const n = [c[0] || "808080", c[1] || "808080"]; n[i] = e.target.value.slice(1); met(n); } });
        ctl.append(ch(0), ch(1), el("button", { class: "mini", title: "échanger A et B", onclick: () => v && met([v[1], v[0]]) }, "⇄"));
        if (!v) ctl.append(el("span", { class: "doux" }, " celles du clip"));
        break;
      }
      case "faces": {
        const l = v || [];
        Object.entries(STY.faces).forEach(([id, nom]) => {
          const pos = l.indexOf(+id);
          ctl.append(el("button", { class: "puce" + (pos >= 0 ? " on" : ""), title: pos >= 0 ? `n° ${pos + 1} de l'alternance (clic : retirer)` : "ajouter à la fin de l'alternance",
            onclick: () => met(pos >= 0 ? l.filter((x) => x !== +id) : [...l, +id]) }, pos >= 0 && l.length > 1 ? `${pos + 1}·${nom}` : nom));
        });
        break;
      }
      case "effet": {
        const s = el("select", { onchange: (e) => met(+e.target.value) });
        for (const [id, nom] of Object.entries(STY.effets)) s.append(opt(id, nom, +id === v));
        ctl.append(s); break;
      }
      case "face_effet": {
        const fe = v || [null, 0];
        const sf = el("select", { onchange: (e) => met([e.target.value === "" ? null : +e.target.value, fe[1]]) }, opt("", "(garde)", fe[0] == null));
        for (const [id, nom] of Object.entries(STY.faces)) sf.append(opt(id, nom, +id === fe[0]));
        const se = el("select", { onchange: (e) => met([fe[0], +e.target.value]) });
        for (const [id, nom] of Object.entries(STY.effets)) se.append(opt(id, nom, +id === fe[1]));
        ctl.append(sf, se); break;
      }
      case "swap": {
        // {clap: [zones], note: [zones]} : les claps allument un groupe, les notes l'autre
        const sw = v || null, deplie = (l) => new Set((l || []).flatMap((z) => (z === "ears" ? ["earL", "earR"] : z === "fins" ? ["finL", "finR"] : z === "all" ? ZONES5.map((x) => x[0]) : [z])));
        const repli = (s) => { const out = []; if (s.has("arch")) out.push("arch");
          for (const [g, a, b] of [["ears", "earL", "earR"], ["fins", "finL", "finR"]]) { if (s.has(a) && s.has(b)) out.push(g); else { if (s.has(a)) out.push(a); if (s.has(b)) out.push(b); } } return out; };
        const grille = el("table", { class: "swap" }, el("tr", {}, el("th"), ...ZONES5.map(([, n]) => el("th", {}, n))));
        for (const role of ["clap", "note"]) {
          const s = deplie(sw && sw[role]);
          grille.append(el("tr", {}, el("th", {}, role === "clap" ? "claps" : "notes"), ...ZONES5.map(([z]) => el("td", {}, el("input", { type: "checkbox", checked: s.has(z), onchange: (e) => {
            const n = { clap: [...deplie(sw && sw.clap)], note: [...deplie(sw && sw.note)] };
            const ens = new Set(n[role]); if (e.target.checked) ens.add(z); else ens.delete(z);
            n[role] = [...ens];
            const r = { clap: repli(new Set(n.clap)), note: repli(new Set(n.note)) };
            met(r.clap.length || r.note.length ? r : undefined);
          } })))));
        }
        ctl.append(grille); break;
      }
      default:
        ctl.append(el("input", { type: "text", value: v === undefined ? "" : JSON.stringify(v), onchange: (e) => { try { met(e.target.value === "" ? undefined : JSON.parse(e.target.value)); } catch { alert("JSON invalide"); } } }));
    }
  }

  // -------- toutes les cartes
  function bibliotheque() {
    const g = el("details", { class: "groupe-ed" }, el("summary", {}, "Toutes les cartes (clic : ajouter à la section)"));
    const parCat = {};
    for (const [nom, st] of Object.entries(STY.styles)) (parCat[st.categorie || "autres"] ||= []).push([nom, st]);
    for (const [cat, l] of Object.entries(parCat)) {
      g.append(el("div", { class: "sous-ed" }, cat));
      for (const [nom, st] of l) {
        const deja = cartes(E.sel).includes(nom);
        g.append(el("div", { class: "biblio" + (deja ? " deja" : "") },
          el("button", { disabled: deja, onclick: () => modifie(() => ecritCartes(E.sel, [...cartes(E.sel), nom])) }, "+ " + nom),
          el("span", { class: "doux", title: JSON.stringify(st.reglages) }, st.description || "")));
      }
    }
    return g;
  }

  // -------- accents : [t, ms, face, effet], un coup de la tête à un instant précis
  function accents() {
    const l = E.D.accents || [];
    const g = el("details", { class: "groupe-ed accents", open: l.length > 0 }, el("summary", {}, `Accents de la tête (${l.length})`));
    if (E.D._accents) g.append(el("div", { class: "doux" }, E.D._accents));
    const opt = (val, txt, choisi) => el("option", { value: val, selected: choisi }, txt);
    l.forEach((a, i) => {
      const met = (j, v) => modifie(() => (E.D.accents[i][j] = v));
      const sf = el("select", { onchange: (e) => met(2, e.target.value === "" ? null : +e.target.value) }, opt("", "(garde)", a[2] == null));
      for (const [id, nom] of Object.entries(STY.faces)) sf.append(opt(id, nom, +id === a[2]));
      const se = el("select", { onchange: (e) => met(3, +e.target.value) });
      for (const [id, nom] of Object.entries(STY.effets)) se.append(opt(id, nom, +id === a[3]));
      g.append(el("div", { class: "accent" },
        el("button", { class: "mini", title: "y aller", onclick: () => { video.currentTime = a[0] / 1000; reinitLissage(); } }, fmt(a[0])),
        el("input", { type: "number", value: a[0], step: 10, style: "width:80px", title: "instant (ms)", onchange: (e) => met(0, Math.round(+e.target.value)) }),
        el("input", { type: "number", value: a[1], step: 10, min: 20, style: "width:60px", title: "durée (ms)", onchange: (e) => met(1, Math.round(+e.target.value)) }),
        sf, se,
        el("button", { class: "mini", title: "supprimer", onclick: () => modifie(() => E.D.accents.splice(i, 1)) }, "×")));
    });
    g.append(el("button", { title: "un accent à la tête de lecture (au temps le plus proche) : XEYES + GLITCHX pendant 300 ms, à régler",
      onclick: () => modifie(() => { (E.D.accents ||= []).push([cale(ici()), 300, 12, 4]); E.D.accents.sort((a, b) => a[0] - b[0]); }) }, "+ accent ici"));
    return g;
  }

  // ------------------------------------------------------------ timeline
  function limiteSous(x, W) {
    const { t0, span } = fenetreDetail(ici());
    const X = (ms) => (ms - t0) / span * W;
    for (const s of E.D.sections) if (s.t > 0 && Math.abs(X(s.t) - x) < 7 * devicePixelRatio) return s;
    return null;
  }
  function tempsSous(x, W) { const { t0, span } = fenetreDetail(ici()); return t0 + x / W * span; }
  const posDetail = (e) => { const r = detail.getBoundingClientRect(); return { x: (e.clientX - r.left) * devicePixelRatio, y: e.clientY - r.top, W: r.width * devicePixelRatio }; };

  detail.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || !E.D) return;
    const p = posDetail(e);
    if (p.y > DH.haut) return;
    ouvre();
    E.bloque = true;
    const s = limiteSous(p.x, p.W);
    if (s) { E.sel = s; E.glisse = { s, avant: JSON.stringify({ D: E.D, sel: E.D.sections.indexOf(s) }), bouge: false }; }
    else {
      const t = tempsSous(p.x, p.W);
      const x = [...E.D.sections].reverse().find((sc) => sc.t <= t);
      if (x) { E.sel = x; }
    }
    dessine();
  });
  window.addEventListener("mousemove", (e) => {
    if (!E.D) return;
    const p = posDetail(e);
    if (!E.glisse) { detail.style.cursor = p.y <= DH.haut && p.y >= 0 && limiteSous(p.x, p.W) ? "col-resize" : ""; return; }
    let t = tempsSous(p.x, p.W);
    t = e.altKey ? Math.round(t) : cale(t);
    const i = E.D.sections.indexOf(E.glisse.s), a = E.D.sections[i - 1], b = E.D.sections[i + 1];
    t = Math.max(a ? a.t + 1 : 1, Math.min(b ? b.t - 1 : M.duree, t));
    if (t !== E.glisse.s.t) {
      E.glisse.s.t = t; E.glisse.bouge = true;
      for (const m of M.sections) if (m._brut === E.glisse.s) m.t = t;     // la timeline suit pendant le geste
    }
  });
  window.addEventListener("mouseup", () => {
    if (!E.glisse) return;
    const g = E.glisse; E.glisse = null;
    if (g.bouge) { E.pile.push(g.avant); E.refaire = []; E.sale = true; sorted(); dessine(); essaiBientot(); }
  });

  // ------------------------------------------------------------ interface publique (appelée par app.js)
  const ed = {
    charge() {
      E.D = M.direction ? copie(M.direction.brut) : null;
      E.pile = []; E.refaire = []; E.sale = false; E.erreur = null; E.msg = ""; pi = "";
      E.sel = null;
      if (E.D) {
        sorted();
        appliqueDirection(E.D, M.direction.sections);    // _brut = les objets édités
        E.sel = [...E.D.sections].reverse().find((s) => s.t <= ici()) || E.D.sections[0];
      }
      if (E.actif) { dessine(); etatPi(); }
    },
    peutQuitter() { return !E.sale || confirm("Les modifications de la mise en scène ne sont pas enregistrées. Les oublier ?"); },
    clicPris() { const b = E.bloque; E.bloque = false; return b; },
    glisseEnCours() { return !!E.glisse; },
    menu(ms) {
      if (!E.D) return [{ txt: "✨ Créer la mise en scène depuis la beatmap", fn: () => { ouvre(); propose(); } }];
      const s = sectionA(ms), i = E.D.sections.indexOf(s), n = E.D.sections.length;
      const nom = `${i + 1}${s._ ? " · " + s._ : ""}`;
      return [
        { txt: `Éditer la section ${nom.length > 34 ? nom.slice(0, 33) + "…" : nom}`, fn: () => { ouvre(); E.sel = s; dessine(); } },
        { txt: "Nouvelle section ici (à la mesure)", raccourci: "N", fn: () => nouvelleSection(ms, true) },
        { txt: "Nouvelle section ici (au temps)", fn: () => nouvelleSection(ms, false) },
        { txt: "Faire commencer la section ici", off: i === 0, fn: () => { const t = cale(ms); const a = E.D.sections[i - 1]; if (a && t > a.t) modifie(() => (s.t = t)); } },
        { txt: "Dupliquer la section juste après", fn: () => { ouvre(); E.sel = s; dessine(); panneau.querySelector("button[title^='copie']").click(); } },
        { txt: "Supprimer la section", off: n <= 1, fn: () => { ouvre(); E.sel = s; dessine(); panneau.querySelector("button[title^='supprimer']").click(); } },
        "-",
        { txt: "Ajouter un accent de la tête ici", raccourci: "A", fn: () => accentA(ms) },
        { txt: "✨ Refaire les sections depuis la beatmap…", fn: () => { ouvre(); propose(); } },
      ];
    },
    suit(ms) {                              // un clic sur la timeline choisit aussi la section sous la tête de lecture
      if (!E.actif || !E.D) return;
      const x = [...E.D.sections].reverse().find((s) => s.t <= ms);
      if (x && x !== E.sel) { E.sel = x; dessine(); }
    },
    dessineDetail(c, X, dpr, W) {
      if (!E.actif || !E.sel) return;
      const i = M.sections.findIndex((m) => m._brut === E.sel);
      if (i < 0) return;
      const s = M.sections[i], n = M.sections[i + 1];
      const a = X(s.t), b = X(n ? n.t : M.duree);
      c.strokeStyle = "#fff"; c.lineWidth = 2 * dpr;
      c.strokeRect(Math.max(a, 1), 1, Math.min(b, W - 1) - Math.max(a, 1), DH.haut * dpr - 2);
      c.fillStyle = "rgba(255,255,255,.05)"; c.fillRect(a, DH.haut * dpr, b - a, 9999);
      // les accents écrits dans la mise en scène
      for (const ac of E.D.accents || []) {
        const x = X(ac[0]);
        c.fillStyle = "#ff5adc"; c.beginPath(); c.moveTo(x, DH.haut * dpr); c.lineTo(x - 5 * dpr, (DH.haut - 7) * dpr); c.lineTo(x + 5 * dpr, (DH.haut - 7) * dpr); c.fill();
      }
    },
    dessineVue(c, X, H) {
      if (!E.actif || !E.sel) return;
      const i = M.sections.findIndex((m) => m._brut === E.sel);
      if (i < 0) return;
      const n = M.sections[i + 1];
      c.strokeStyle = "#fff"; c.lineWidth = 2 * devicePixelRatio;
      c.strokeRect(X(M.sections[i].t) + 1, 1, X(n ? n.t : M.duree) - X(M.sections[i].t) - 2, H - 2);
    },
    clavier(e) {
      const k = e.key.toLowerCase(), texte = e.target.tagName === "INPUT" && /text|number/.test(e.target.type);
      if ((e.ctrlKey || e.metaKey) && k === "s") { e.preventDefault(); enregistre(); return true; }
      if (texte) return false;
      if ((e.ctrlKey || e.metaKey) && k === "z") { e.preventDefault(); e.shiftKey ? restaure(E.refaire, E.pile) : restaure(E.pile, E.refaire); return true; }
      if ((e.ctrlKey || e.metaKey) && k === "y") { e.preventDefault(); restaure(E.refaire, E.pile); return true; }
      if (e.ctrlKey || e.metaKey || e.altKey || /^(SELECT)$/.test(e.target.tagName)) return false;
      if (k === "n" && E.D) { e.preventDefault(); nouvelleSection(ici(), true); return true; }
      if (k === "a" && E.D) { e.preventDefault(); accentA(ici()); return true; }
      return false;
    },
  };

  $("editer").classList.toggle("actif", E.actif);
  panneau.style.display = E.actif ? "" : "none";
  $("editer").onclick = () => {
    E.actif = !E.actif;
    localStorage.setItem("editer", E.actif ? "1" : "0");
    $("editer").classList.toggle("actif", E.actif);
    panneau.style.display = E.actif ? "" : "none";
    if (E.actif) { if (E.D) E.sel = [...E.D.sections].reverse().find((s) => s.t <= ici()) || E.D.sections[0]; dessine(); etatPi(); }
    window.dispatchEvent(new Event("resize"));      // la vue 3D reprend sa place
  };
  window.addEventListener("beforeunload", (e) => { if (E.sale) { e.preventDefault(); e.returnValue = ""; } });
  if (typeof M !== "undefined" && M) ed.charge();     // le morceau était déjà chargé
  return ed;
})();
window.Ed = Ed;
