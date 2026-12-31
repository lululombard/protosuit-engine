// Essai automatique de l'éditeur v2 dans un vrai navigateur (2026-12-03) : http://localhost:8765/v2/?m=forever&autotest
// Joue des gestes (souris simulée sur la frise, boutons) puis annule tout ; n'enregistre JAMAIS. Le résultat est
// dans document.body.dataset.autotest (JSON) et en haut de la page. Lancé sans tête par v2/autotest.sh.
"use strict";
(async () => {
  const attend = (ms) => new Promise((r) => setTimeout(r, ms));
  document.body.dataset.etape = "attente";
  for (let i = 0; i < 100 && !(window.E2 && E2.mise && E2.lecteur); i++) await attend(100);
  document.body.dataset.etape = "chargé";
  const A = window.E2API, E = window.E2, fr = document.getElementById("frise");
  A.enregistre = () => { throw new Error("l'essai ne doit pas enregistrer"); };
  window.confirm = () => false;                       // pas de suppression confirmée (le brouillon : ?propre)
  const res = [], ok = (c, quoi) => { res.push([!!c, quoi]); document.body.dataset.etape = res.length + " " + quoi; };
  const depart = JSON.stringify(E.mise), n0 = E.sp.length;
  const souris = (type, x, y, o = {}) => {
    const r = fr.getBoundingClientRect();
    (type === "mousedown" || type === "dblclick" || type === "wheel" ? fr : window).dispatchEvent(
      type === "wheel" ? new WheelEvent("wheel", { clientX: r.left + x, clientY: r.top + y, deltaY: o.deltaY || 100, ctrlKey: !!o.ctrlKey, bubbles: true, cancelable: true })
        : new MouseEvent(type, { clientX: r.left + x, clientY: r.top + y, bubbles: true, button: o.button || 0, shiftKey: !!o.shiftKey, altKey: !!o.altKey }));
  };
  const piste = (s, ca) => { const L = A.lignes().find((l) => l.type === "piste" && l.s === s && l.ca === ca); return L ? L.y + L.h / 2 : null; };
  const ligneType = (t) => { const L = A.lignes().find((l) => l.type === t); return L.y + L.h / 2; };
  const frame = async () => A.dispose();          // la disposition de la frise (sans tête, pas d'images rendues)
  const vitrine = new URLSearchParams(location.search).get("vitrine");
  if (vitrine) {                                        // pour une capture : un état parlant, rien d'enregistré
    E.vue.t0 = 26000; E.vue.mspx = 12; E.t = 31000;
    A.nouvelleSection(30000);
    const sec = E.mise.sections.find((x) => Math.abs(x.t - 30000) < 300);
    A.modifie(() => { sec.nom = "refrain"; sec.mode = "bloc"; sec.fondu = { du: 960, cb: 1 | 16 }; sec.defauts = [{ so: 1, ci: 0, br: 2, A: "ff2080", B: "20a0ff" }, { so: 30, ci: 0, br: 1, A: "20a0ff", B: "ffffff" }]; });
    A.poseEffet(32000, 3, 0, 2);
    const m = E.mise.marques[E.mise.marques.length - 1];
    A.modifie(() => { m.so = 24; m.du = 480; m.cb = 1; });
    window.prompt = () => "coup de fins";
    E.sel = new Set([m.id]); A.creePresetSel();
    A.posePreset(34000, E.mise.presets[0].id);
    if (vitrine === "plat") {
      document.getElementById("modeplat").click(); E.t = 30600; A.choisit([sec.id]);
      setTimeout(() => {
        const c = document.getElementById("plat"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
        let mx = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) { const v = Math.max(d[i], d[i + 1], d[i + 2]); if (v > mx) mx = v; if (v > 60) n++; }
        const img = E.lecteur.image(E.t, {});
        document.body.dataset.plat = JSON.stringify({ mx, n, t: E.t, arche: img[10].map((v) => Math.round(v * 255)), w: c.width });
      }, 3000);
      return;
    }
    if (vitrine === "section") A.choisit([sec.id]); else { const q = E.mise.poses[0]; A.ouvrePreset(q); A.choisit([E.mise.marques[E.mise.marques.length - 1].id]); }
    return;
  }
  try {
    const attendu = (await fetch("/api/v2/mise/" + E.nom).then((r) => r.json())).spectacle;
    ok(!attendu || n0 === attendu.marques.length, `import : ${n0} marques compilées`);
    const libre = (a, b) => {               // le premier instant de [a, b] sans marque à 400 ms autour sur les fins
      const ts = E.sp.filter((m) => m.so & 24).map((m) => m.t);
      for (let t = a; t < b; t += 20) if (ts.every((u) => Math.abs(u - t) > 200)) return t;
      return a;
    };
    const tA = libre(15000, 200000), tB = libre(tA + 1500, 220000);
    E.vue.t0 = tA - 8000; E.vue.mspx = 20; await frame();
    // 0. outil sélection (par défaut) : un double-clic dans le vide ne pose rien ; puis l'outil « code »
    ok(E.effet == null, "outil sélection au départ");
    const nm0 = E.mise.marques.length, nt0 = E.mise.tete.length;
    souris("dblclick", A.X(tA + 13), piste(3, 0));
    souris("dblclick", A.X(tA + 13), A.lignes().find((l) => l.type === "tete").y + 5);
    ok(E.mise.marques.length === nm0 && E.mise.tete.length === nt0, "outil sélection : le double-clic ne pose rien");
    // 0b. un clic dans un bloc pâle (réglage par défaut d'une section) : la section s'ouvre, ce réglage en évidence
    {
      const BL = E.P["0,1"].blocs, k = BL.findIndex((b, i) => b.m._src.type === "section" && (BL[i + 1] ? BL[i + 1].t : E.duree) - b.t > 3000);
      if (k >= 0) {
        const b = BL[k]; E.vue.t0 = b.t - 2000; E.vue.mspx = 20; E.deplie.add(0); await frame();
        const y = piste(0, 1), tc = b.t + 1500;
        souris("mousedown", A.X(tc), y); souris("mouseup", A.X(tc), y);
        const u = E.parId.get([...E.sel][0]);
        ok(u && u.type === "section" && u.obj.id === b.m._src.obj.id && document.querySelector("#inspecteur .reglage.focus"), "clic dans un bloc pâle : sa section, le réglage en évidence");
        ok(/calque 1/.test(document.querySelector("#inspecteur h2").textContent) && document.querySelector("#inspecteur details"), "bloc pâle : l'inspecteur montre ce réglage seul, la section repliée");
        souris("mousedown", A.X(b.t + 1), A.lignes().find((l) => l.type === "sections").y + 5); souris("mouseup", A.X(b.t + 1), A.lignes().find((l) => l.type === "sections").y + 5);
        ok(!E.focusDefaut && !document.querySelector("#inspecteur details"), "clic sur la section elle-même : toute la section");
      } else ok(false, "bloc pâle introuvable pour l'essai");
      E.vue.t0 = tA - 8000; E.vue.mspx = 20; await frame();
    }
    [...document.querySelectorAll("#effets .carte")][2].click();   // sélection, vider, couleur
    ok(E.effet === 1, "outil : la brique « couleur » choisie à gauche");
    // 1. double-clic sur la piste « fin G » à 20 s : une marque « code » sur la fin G seule
    const nm = E.mise.marques.length;
    souris("dblclick", A.X(tA + 13), piste(3, 0));
    let m = E.mise.marques[E.mise.marques.length - 1];
    ok(E.mise.marques.length === nm + 1 && m.so === 8 && m.ci === 0 && m.br === 1, "double-clic : marque sur la fin G");
    ok(m.t !== tA + 13 && Math.abs(m.t - tA - 13) < 130, `aimant : posée à ${m.t} (double-clic à ${tA + 13})`);
    // 1b. moteur v2 : le bouton ∿ fait osciller un réglage ; la lecture se choisit (2026-12-05)
    A.choisit([m.id]);
    document.querySelector("#inspecteur button.onde").click();
    m = E.mise.marques.find((x) => x.id === m.id);
    ok(m.mod && m.mod.length === 1 && m.mod[0].c === 0 && E.sp.some((x) => x.t === m.t && x.mod && x.mod[0].c === 0), "∿ : le réglage oscille, et c'est dans le spectacle");
    ok(document.querySelector("#inspecteur .onde-panneau select"), "∿ : le panneau de l'oscillation s'affiche");
    const chLe = [...document.querySelectorAll("#inspecteur .champ")].find((c) => c.querySelector("label").textContent === "lecture");
    chLe.querySelector("input[type=checkbox]").click();
    const selLe = [...document.querySelectorAll("#inspecteur .champ")].find((c) => c.querySelector("label").textContent === "lecture").querySelector("select");
    selLe.value = "2"; selLe.dispatchEvent(new Event("change"));
    m = E.mise.marques.find((x) => x.id === m.id);
    ok(m.le === 2 && E.sp.some((x) => x.t === m.t && x.le === 2), "lecture : milieu vers bouts");
    E.lecteur.va(m.t + 10);
    ok(E.lecteur.moteur.sorties[3].calques[0].lecture === 2 && E.lecteur.moteur.sorties[3].calques[0].mods.some((d) => d.cible === 0), "le moteur a la lecture et l'oscillation");
    // 2. miroir : la même chose pose sur les deux fins
    document.getElementById("miroir").checked = true;
    souris("dblclick", A.X(tB), piste(3, 0));
    const m2 = E.mise.marques[E.mise.marques.length - 1];
    ok(m2.so === 24, "miroir : les deux fins");
    document.getElementById("miroir").checked = false;
    // 3. glisser la première marque de 100 px vers la droite (2 s à 20 ms/px)
    await frame();
    const t1 = m.t;
    souris("mousedown", A.X(m.t) + 1, piste(3, 0)); souris("mousemove", A.X(m.t) + 31, piste(3, 0)); souris("mousemove", A.X(t1) + 51, piste(3, 0)); souris("mouseup", A.X(t1) + 51, piste(3, 0));
    m = E.mise.marques.find((x) => x.id === m.id);
    ok(Math.abs(m.t - t1 - 1000) < 130, `glisser : ${t1} -> ${m.t}`);
    // 4. tirer la fin du fondu : donner une durée
    A.modifie(() => (m.du = 480)); await frame();
    const xf = A.X(m.t + 480);
    souris("mousedown", xf, piste(3, 0)); souris("mousemove", xf + 24, piste(3, 0)); souris("mouseup", xf + 24, piste(3, 0));
    m = E.mise.marques.find((x) => x.id === m.id);
    ok(m.du > 480, `durée du fondu tirée : ${m.du} ms`);
    // 5. sélection en rectangle sur les deux nouvelles marques
    await frame();
    let ta = Math.min(m.t, m2.t) - 100, tb = Math.max(m.t, m2.t) + 100;
    const occupe = (t) => E.sp.some((x) => (x.so & 24) && Math.abs(x.t - t) < 150);   // départ sur un point = l'attraper
    while (occupe(ta)) ta -= 20;
    while (occupe(tb)) tb += 20;
    souris("mousedown", A.X(ta), piste(3, 0) - 10); souris("mousemove", A.X(tb), piste(4, 0) + 5); souris("mouseup", A.X(tb), piste(4, 0) + 5);
    ok(E.sel.has(m.id) && E.sel.has(m2.id), `rectangle : ${E.sel.size} choisis`);
    ok(document.getElementById("inspecteur").textContent.includes("éléments choisis"), "inspecteur : sélection multiple");
    // 6. preset depuis la sélection (le morceau peut déjà avoir des presets : on ne regarde que le nouveau)
    E.sel = new Set([m.id, m2.id]);
    window.prompt = () => "flash";
    const nPr0 = E.mise.presets.length, nPo0 = E.mise.poses.length;
    A.creePresetSel();
    const pr = E.mise.presets[E.mise.presets.length - 1];
    const posesPr = () => E.mise.poses.filter((q) => q.preset === pr.id);
    ok(E.mise.presets.length === nPr0 + 1 && E.mise.poses.length === nPo0 + 1 && posesPr().length === 1, "preset créé avec sa première pose");
    ok(E.mise.marques.every((x) => x.id !== m.id), "les marques sont devenues le preset");
    const nPose = E.sp.length;
    A.posePreset(60000, pr.id);
    ok(E.sp.length === nPose + 2 && posesPr().length === 2, "deuxième pose : +2 marques");
    // 7. modifier le preset : toutes les poses suivent
    A.ouvrePreset(posesPr()[0]);
    ok(E.edition && E.mise.marques.filter((x) => x._edition).length === 2, "preset ouvert : ses marques sur la frise");
    const ed = E.mise.marques.find((x) => x._edition && x.br === 1);
    A.modifie(() => { ed.A = "123456"; ed.du = 480; });
    ok(E.sp.filter((x) => x.A === "123456" && x.du === 480).length === 2, "preset ouvert : l'autre pose suit en direct (couleur et durée)");
    A.fermePreset(true);
    ok(!E.edition && E.sp.filter((x) => x.A === "123456").length === 2, "preset validé : les deux poses changent");
    // 8. détacher la seconde pose
    const pose2 = posesPr().find((q) => q.t >= 59000);
    A.detachePose(pose2);
    ok(posesPr().length === 1 && E.mise.marques.filter((x) => x.A === "123456").length === 1, "pose détachée -> marques");
    // 8b. modifier un preset depuis sa carte (✎), puis par double-clic sur sa pose ; abandonner ne change rien
    const avantEd = JSON.stringify(pr.marques);
    const carteP = [...document.querySelectorAll("#presets .carte")].find((c) => c.querySelector(".n").textContent === pr.nom);
    [...carteP.querySelectorAll("button")].find((b) => b.textContent === "✎").click();
    ok(E.edition && E.edition.preset === pr.id && E.mise.marques.some((x) => x._edition === pr.id), "✎ sur la carte : le preset s'ouvre");
    const bV = [...[...document.querySelectorAll("#presets .carte")].find((c) => c.querySelector(".n").textContent === pr.nom).querySelectorAll("button")].find((b) => b.textContent === "✓");
    ok(bV && !bV.disabled, "pendant la modification : ✓ sur sa carte pour valider");
    A.fermePreset(false);
    ok(!E.edition && JSON.stringify(pr.marques) === avantEd && posesPr().length === 1, "abandonner : preset et poses inchangés");
    await frame();
    const qP = posesPr()[0], yPo = A.lignes().find((l) => l.type === "poses");
    E.vue.t0 = qP.t - 2000; await frame();
    const rgP = A.poses().items.find((u) => u.q === qP).rang;   // (2026-12-19) les poses sont en rangées
    souris("dblclick", A.X(qP.t) + 2, A.lignes().find((l) => l.type === "poses").y + 1 + (rgP + 0.5) * A.RANG_POSE);
    ok(E.edition && E.edition.preset === pr.id, "double-clic sur une pose : le preset s'ouvre");
    A.fermePreset(false);
    ok(!E.edition && posesPr().length === 1, "refermé");
    // 8c. pendant la modification, tout se concentre sur le preset (2026-12-05)
    {
      const vue0 = { ...E.vue }, nSec = E.mise.sections.length, nPo = E.mise.poses.length;
      A.ouvrePreset(qP);
      A.choisit(E.mise.marques.map((x) => x.id));
      ok(E.sel.size > 0 && [...E.sel].every((id) => (E.mise.marques.find((x) => x.id === id) || {})._edition === pr.id), `preset ouvert : seules ses marques se choisissent (${E.sel.size})`);
      A.nouvelleSection(qP.t + 5000); A.posePreset(qP.t + 5000, pr.id);
      ok(E.mise.sections.length === nSec && E.mise.poses.length === nPo - 1, "preset ouvert : ni section ni pose ajoutées");
      A.poseEffet(qP.t + 1000, 2, 1, 1);
      const nv = E.mise.marques[E.mise.marques.length - 1];
      ok(nv._edition === pr.id, "preset ouvert : un effet posé entre dans le preset");
      E.edition.seul = true; A.recompile();
      ok(E.lecteur && E.lecteur !== null, "preset ouvert : aperçu « preset seul »");
      E.edition.seul = false;
      A.fermePreset(false);
      ok(!E.edition && E.vue.mspx === vue0.mspx && E.vue.t0 === vue0.t0 && !E.mise.marques.some((x) => x.id === nv.id), "abandonné : la vue revient, l'effet ajouté est jeté");
    }
    // 9. inspecteurs : section, marque, pose, sans erreur
    A.choisit([E.mise.sections[0].id]);
    ok(document.getElementById("inspecteur").textContent.includes("Bloc"), "inspecteur : section");
    A.choisit([E.mise.marques[5].id]);
    ok(document.getElementById("inspecteur").textContent.includes("Transition"), "inspecteur : marque");
    A.choisit([E.mise.poses[0].id]);
    ok(document.getElementById("inspecteur").textContent.includes("Détacher"), "inspecteur : pose");
    // 10. une section en bloc avec un réglage par défaut : le moteur rend bien ce réglage
    A.nouvelleSection(90000);
    const sec = E.mise.sections.find((s) => Math.abs(s.t - 90000) < 300);
    A.modifie(() => { sec.mode = "bloc"; sec.defauts = [{ so: 31, ci: 0, br: 1, A: "ff0000", B: "ff0000", re: { 0: 0 } }]; });
    ok(E.sp.some((x) => x.t === sec.t && x.so === 31 && x.ci === 0 && x.br === 1 && x.A === "ff0000"), "section en bloc compilée");
    E.lecteur.va(sec.t);
    const c0 = E.lecteur.moteur.sorties[0].calques[0], c1 = E.lecteur.moteur.sorties[0].calques[1];
    ok(c0.brique === 1 && c1.brique === 0, `section en bloc appliquée : calque 0 brique ${c0.brique}, calque 1 vidé (${c1.brique})`);
    // 11. molette : la tête de lecture avance d'un pas d'aimant
    const t0 = E.t;
    souris("wheel", 400, piste(0, 0), { deltaY: 100 });
    ok(E.t > t0 && E.t - t0 < 200, `molette : ${Math.round(t0)} -> ${Math.round(E.t)}`);
    const z = E.vue.mspx;
    souris("wheel", 400, piste(0, 0), { deltaY: -100, ctrlKey: true });
    ok(E.vue.mspx < z, "Ctrl+molette : zoom");
    // 12. copier / coller, dupliquer, miroir
    A.choisit([E.mise.marques[E.mise.marques.length - 1].id]);
    const nAvant = E.mise.marques.length;
    A.copie(); A.colle(100000); A.duplique(); A.miroirSel();
    ok(E.mise.marques.length >= nAvant + 2, `copier/coller/dupliquer/miroir : ${E.mise.marques.length - nAvant} marques de plus`);
    // 12b. la tête : double-clic pose une expression, l'inspecteur la change, le spectacle la porte
    E.vue.t0 = tA - 8000; A.dispose();                    // la disposition d'abord : la ligne Presets a des rangées
    const yT = A.lignes().find((l) => l.type === "tete");
    const nT = E.mise.tete.length, avantT = new Set(E.mise.tete.map((x) => x.id));
    let tT = tA; while (E.mise.tete.some((x) => Math.abs(x.t - tT) < 300)) tT += 250;
    souris("dblclick", A.X(tT), yT.y + yT.h / 2);
    const hT = E.mise.tete.find((x) => !avantT.has(x.id));
    ok(E.mise.tete.length === nT + 1 && hT && hT.p === "face", "tête : expression posée au double-clic");
    A.modifie(() => (hT.v = 10));
    ok(window.Mise.spectacle(E.mise).tete.some((x) => x[0] === hT.t && x[1] === "face" && x[2] === 10), "tête : dans le spectacle");
    // 12b2. marques superposées : l'inspecteur les montre toutes, chacune dans un volet modifiable
    const avantS = new Set(E.mise.tete.map((x) => x.id));
    A.modifie(() => E.mise.tete.push({ id: window.Mise.id("h"), t: hT.t, p: "bright", v: 1 }));
    const hS = E.mise.tete.find((x) => !avantS.has(x.id));
    A.choisit([hT.id]);
    const volet = [...document.querySelectorAll("#inspecteur details.superposee")].find((d) => /luminosité/.test(d.textContent));
    ok(volet, "superposées : un volet pour l'autre marque de tête");
    volet.open = true; volet.dispatchEvent(new Event("toggle"));
    ok(volet.querySelector("h2") && /Tête/.test(volet.querySelector("h2").textContent) && !volet.querySelector(".boutons"), "superposées : le volet montre ses réglages");
    [...volet.querySelectorAll("summary button")].find((b) => b.textContent === "×").click();
    ok(!E.mise.tete.some((x) => x.id === hS.id) && E.mise.tete.some((x) => x.id === hT.id), "superposées : supprimer celle du volet seulement");
    // 12c. la palette de la tête, depuis l'inspecteur : passer à « les couleurs », changer « devant »
    A.choisit([hT.id]);
    const selP = [...document.querySelectorAll("#inspecteur select")].find((x) => [...x.options].some((o) => o.value === "palette"));
    selP.value = "palette"; selP.dispatchEvent(new Event("change"));
    const hP = E.mise.tete.find((x) => x.id === hT.id);
    ok(hP && hP.p === "palette" && String(hP.v).split(",").length === 3, "tête : palette proposée (" + (hP && hP.v) + ")");
    const hexP = document.querySelector("#inspecteur input.hex");
    hexP.value = "123456"; hexP.dispatchEvent(new Event("change"));
    ok(window.Mise.spectacle(E.mise).tete.some((x) => x[0] === hT.t && x[1] === "palette" && x[2].startsWith("123456,")), "tête : couleur « devant » modifiée");
    const bP = [...document.querySelectorAll("#inspecteur button.palette")].find((b) => !b.classList.contains("actif"));
    const vAvant = E.mise.tete.find((x) => x.id === hT.id).v;
    if (bP) bP.click();
    ok(bP && E.mise.tete.find((x) => x.id === hT.id).v !== vAvant && E.mise.tete.some((x) => x.id !== hT.id && x.p === "palette" && x.v === E.mise.tete.find((y) => y.id === hT.id).v), "tête : reprendre une palette déjà utilisée");
    // 12d. les écrans : une marque (vide au double-clic) change l'animation et plusieurs réglages, sur une rampe
    for (let i = 0; i < 50 && !(window.Ecrans && Ecrans.catalogue); i++) await attend(100);
    const yE = A.lignes().find((l) => l.type === "ecrans");
    const nE = E.mise.ecrans.length, avantE = new Set(E.mise.ecrans.map((x) => x.id));
    let tE = tA; while (E.mise.ecrans.some((x) => Math.abs(x.t - tE) < 300)) tE += 250;
    souris("dblclick", A.X(tE), yE.y + yE.h / 2);
    const eA = E.mise.ecrans.find((x) => !avantE.has(x.id));
    ok(yE && E.mise.ecrans.length === nE + 1 && eA && eA.shader === undefined && !eA.r, "écrans : marque vide posée au double-clic");
    A.choisit([eA.id]);
    const cases = () => [...document.querySelectorAll("#inspecteur input[type=checkbox]")];
    const caseAnim = cases().find((c) => /change d'animation/.test(c.parentNode.textContent));
    caseAnim.click();
    const selA = [...document.querySelectorAll("#inspecteur select")].find((x) => [...x.options].some((o) => o.value === "hex_corridor"));
    if (selA) { selA.value = "hex_corridor"; selA.dispatchEvent(new Event("change")); }
    ok(E.mise.ecrans.find((x) => x.id === eA.id).shader === "hex_corridor", "écrans : « change d'animation », animation choisie");
    const cU = () => cases().filter((c) => c.title === "réglé par cette marque");
    cU()[0].click(); cU()[1].click();
    const bTemps = [...document.querySelectorAll("#inspecteur button")].find((b) => b.textContent === "1 temps" && b.closest(".note") && !b.closest(".note").textContent.includes("≈"));
    if (bTemps) bTemps.click();
    const eR2 = E.mise.ecrans.find((x) => x.id === eA.id), uR = Object.keys(eR2.r || {});
    ok(uR.length === 2 && eR2.du > 0, `écrans : deux réglages cochés (${uR.join(", ")}), rampe ${eR2.du} ms`);
    const spE = window.Mise.spectacle(E.mise).ecrans || [];
    ok(spE.some(([t, e]) => t === eA.t && e.shader === "hex_corridor") && uR.every((u) => spE.some(([t, e]) => t === eA.t && e.u === u && e.du === eR2.du)), "écrans : dans le spectacle (animation, puis ses réglages sur la rampe)");
    // une marque de réglages seuls, plus loin
    souris("dblclick", A.X(tE + 2000), yE.y + yE.h / 2);
    const eR = E.mise.ecrans.find((x) => !avantE.has(x.id) && x.id !== eA.id);
    A.choisit([eR.id]);
    const tous = [...document.querySelectorAll("#inspecteur button")].find((b) => b.textContent === "tout cocher");
    if (tous) tous.click();
    const nR = Object.keys(E.mise.ecrans.find((x) => x.id === eR.id).r || {}).length;
    ok(nR >= 2 && E.mise.ecrans.find((x) => x.id === eR.id).shader === undefined, `écrans : réglages seuls, tout coché (${nR})`);
    // la transition vers l'animation : coupe nette, puis une imposée avec sa durée
    A.choisit([eA.id]);
    const selT = [...document.querySelectorAll("#inspecteur select")].find((x) => [...x.options].some((o) => o.value === "coupe"));
    selT.value = "coupe"; selT.dispatchEvent(new Event("change"));
    ok(E.mise.ecrans.find((x) => x.id === eA.id).trd === 0, "écrans : coupe nette");
    const selT2 = [...document.querySelectorAll("#inspecteur select")].find((x) => [...x.options].some((o) => o.value === "coupe"));
    selT2.value = "G05_corrupt"; selT2.dispatchEvent(new Event("change"));
    const eT = E.mise.ecrans.find((x) => x.id === eA.id);
    ok(eT.tr === "G05_corrupt" && eT.trd === undefined, "écrans : transition imposée, durée du graphe");
    const spT = (window.Mise.spectacle(E.mise).ecrans || []).find(([t, e]) => t === eT.t && e.shader);
    ok(spT && spT[1].tr === "G05_corrupt", "écrans : la transition est dans le spectacle");
    const et = Ecrans.etat(E.spEcrans, eR2.t + 1);
    ok(et.shader === "hex_corridor" && uR.every((u) => et.vals[u] !== undefined), "écrans : état à l'instant (animation et réglages)");
    // 13. proposition depuis la beatmap (puis annulée avec le reste)
    window.confirm = () => true;
    await A.propositionOsu();
    window.confirm = () => false;
    ok(E.mise.sections.length > 2 && E.mise.marques.length > 100 && E.sp.length > 100, `proposition osu! : ${E.mise.sections.length} sections, ${E.mise.marques.length} marques`);
    // 13b. revenir à l'enregistré (le brouillon abandonné), puis Ctrl+Z le rend
    const avantRetour = JSON.stringify(E.mise);
    document.getElementById("revenir").click();
    ok(!E.sale && JSON.stringify(E.mise) === E.enregistre && document.getElementById("revenir").disabled, "revenir à l'enregistré");
    A.annule();
    ok(E.sale && JSON.stringify(E.mise) === avantRetour, "revenir à l'enregistré, puis annuler : le brouillon revient");
    // 14. tout annuler : retour exact au départ ; refaire puis annuler
    let k = 0;
    while (E.undo.length && k++ < 200) A.annule();
    ok(JSON.stringify(E.mise) === depart && E.sp.length === n0, `tout annulé (${k} pas) : identique au départ`);
    A.refait(); A.annule();
    ok(JSON.stringify(E.mise) === depart, "refaire puis annuler");
    ok(!E.sale, "rien à enregistrer");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    ok(E.effet == null, "Échap : retour à l'outil sélection");
    // 13b. une oscillation à durée sur le niveau (stroboscope) : l'arrêt est tiré seul ; le champ « durée » le règle
    {
      const tS = tB + 3000, idS = "mautotestS";
      A.modifie(() => E.mise.marques.push({ id: idS, t: tS, so: 1, ci: 240, mod: [{ c: 8, f: 4, r: 38, pe: 24, de: 0, a: 255 }], pendant: 2 }));
      const arret = () => E.sp.find((m) => m.ci === 240 && m.fin && m._arret && m._src.obj.id === idS);
      const bl = A.lignes && E.g.lignes[0].bl;
      ok(arret() && Math.abs(arret().t - window.Mise.versMs(E.g, window.Mise.versTemps(E.g, tS) + 2)) < 2, "oscillation à durée : arrêt tiré 2 temps après");
      A.choisit([idS]);
      const champD = [...document.querySelectorAll("#inspecteur .champ")].find((c) => /durée/.test(c.textContent) && c.querySelector("input[type=number]"));
      const nD = champD && champD.querySelector("input[type=number]");
      if (nD) { nD.value = "4"; nD.dispatchEvent(new Event("change")); }
      ok(nD && E.mise.marques.find((m) => m.id === idS).pendant === 4 && arret() && Math.abs(arret().t - window.Mise.versMs(E.g, window.Mise.versTemps(E.g, tS) + 4)) < 2, "oscillation à durée : champ « durée » (4 temps)");
      A.annule(); A.annule();
      ok(!E.mise.marques.some((m) => m.id === idS), "oscillation à durée : annulée");
    }
    // 14. zones : replier (une ligne), défiler jusqu'à la dernière (les lignes du haut restent en place)
    {
      const zones = () => A.lignes().filter((l) => l.type === "zone");
      const h0 = zones()[0].h;
      E.replie.add(0); A.dispose();
      ok(zones()[0].replie && zones()[0].h === 20 && !A.lignes().some((l) => l.type === "piste" && l.s === 0), `zones : arche repliée sur une ligne (${h0} → 20 px)`);
      E.replie.delete(0); A.dispose();
      ok(zones()[0].h === h0, "zones : arche rouverte");
      const fr2 = document.getElementById("frise"), hauteur = fr2.clientHeight;
      E.defil = 1e6; A.dispose();
      const der = zones()[4], sections = A.lignes().find((l) => l.type === "ecrans");
      ok(der.y + der.h <= hauteur + 1 && sections.y < 140, `zones : défilées jusqu'à la dernière (bas ${Math.round(der.y + der.h)} ≤ ${hauteur}), lignes du haut fixes`);
      E.defil = 0; A.dispose();
      // une zone repliée montre le rendu réel ; « niveau ⇄ » bascule la ligne du niveau sur ce rendu
      for (let z = 0; z < 5; z++) E.replie.add(z);
      A.dispose(); A.dessine();
      const R = A.rendu();
      ok(R.cols.size > 0 && [...R.cols.values()].some((c) => c[3 * 4 + 3] > 0), `zone repliée : le rendu est calculé (${R.cols.size} colonnes)`);
      E.replie.clear(); A.dispose();
      const Ln = A.lignes().find((l) => l.type === "piste" && l.s === 0 && l.ca === 240);
      if (Ln) {
        souris("mousedown", 40, Ln.y + Ln.h / 2); souris("mouseup", 40, Ln.y + Ln.h / 2);
        const bascule = E.niveauRendu.has(0);
        souris("mousedown", 40, Ln.y + Ln.h / 2); souris("mouseup", 40, Ln.y + Ln.h / 2);
        ok(bascule && !E.niveauRendu.has(0), "« niveau ⇄ » : le rendu, puis le réglage");
      } else ok(false, "ligne niveau de l'arche introuvable");
    }
  } catch (e) {
    res.push([false, "exception : " + e.message + " " + (e.stack || "").split("\n")[1]]);
  }
  const echecs = res.filter((r) => !r[0]).length;
  document.body.dataset.autotest = JSON.stringify({ echecs, res });
  const b = document.createElement("pre");
  b.style.cssText = "position:fixed;z-index:99;top:40px;left:260px;background:#000d;color:#fff;padding:8px;font-size:11px;max-height:60vh;overflow:auto";
  b.textContent = res.map((r) => (r[0] ? "ok   " : "ÉCHEC ") + r[1]).join("\n");
  document.body.append(b);
})();
