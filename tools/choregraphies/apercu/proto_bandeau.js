// Bandeau « le proto a changé » (2026-12-07), commun à l'aperçu v1 et à l'éditeur v2.
// À l'ouverture, le serveur compare le proto et l'éditeur (/api/proto/etat, moteur/proto.py : une lecture ssh,
// rien ne tourne sur le Pi). S'ils diffèrent (visages, effets ou couleurs de la tête, firmware, animations,
// transitions, shaders), un bandeau le dit, avec un bouton qui met l'éditeur à jour (/api/proto/synchronise).
// window.ProtoBandeau.synchronise() lance la même chose (bouton « ⟳ proto » de l'éditeur v2).
(function () {
  const css = `
  #protoBandeau { position: fixed; left: 50%; top: 8px; transform: translateX(-50%); z-index: 9999; max-width: min(760px, 94vw);
    background: #2a2210; color: #f3e6c4; border: 1px solid #c8961e; border-radius: 6px; padding: 8px 12px;
    font: 13px/1.4 system-ui, sans-serif; box-shadow: 0 4px 18px #0008; }
  #protoBandeau.ok { background: #13281a; border-color: #3fae62; color: #d4f3dd; }
  #protoBandeau.erreur { background: #2e1414; border-color: #d04a4a; color: #f6d6d6; }
  #protoBandeau b { color: #ffd27a; } #protoBandeau.ok b { color: #8fe2a8; }
  #protoBandeau ul { margin: 4px 0 6px 18px; padding: 0; } #protoBandeau li { margin: 1px 0; }
  #protoBandeau .boutons { display: flex; gap: 8px; align-items: center; margin-top: 4px; }
  #protoBandeau button { font: inherit; padding: 3px 10px; border-radius: 4px; border: 1px solid #c8961e; background: #4a3a14;
    color: inherit; cursor: pointer; } #protoBandeau button:disabled { opacity: .5; cursor: default; }
  #protoBandeau .fermer { margin-left: auto; background: none; border: none; font-size: 16px; padding: 0 4px; }
  #protoBandeau .journal { opacity: .8; font-size: 12px; }`;
  let el = null;
  const echappe = (t) => String(t).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

  function bandeau(classe, html) {
    if (!el) {
      const s = document.createElement("style"); s.textContent = css; document.head.append(s);
      el = document.createElement("div"); el.id = "protoBandeau"; document.body.append(el);
    }
    el.className = classe || ""; el.innerHTML = html; el.style.display = "";
    const f = el.querySelector(".fermer"); if (f) f.onclick = () => { el.style.display = "none"; };
    return el;
  }

  async function json(url, corps) {
    const r = await fetch(url, corps === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corps) });
    const j = await r.json();
    if (!r.ok || j.erreur && !("joignable" in j)) throw new Error(j.erreur || r.status);
    return j;
  }

  function liste(diffs) {
    return "<ul>" + diffs.map((d) => `<li><b>${echappe(d.partie)}</b> : ${echappe(d.texte)}</li>`).join("") + "</ul>";
  }

  async function verifie() {
    let e;
    try { e = await json("/api/proto/etat"); } catch (x) { return; }
    if (!e.joignable) return;                       // proto éteint ou loin : l'éditeur marche avec ce qu'il a
    if (e.a_jour) return;
    const b = bandeau("", `<div><b>Le proto a changé depuis la dernière synchronisation</b>
      ${e.derniere ? "(" + echappe(e.derniere) + ")" : "(jamais synchronisé)"} : l'éditeur n'en montre pas encore tout.</div>
      ${liste(e.differences)}
      <div class="boutons"><button class="synchro">Mettre l'éditeur à jour</button>
      <span class="journal">${e.lecture ? "une vidéo joue sur le proto : attendre la fin (gros transfert), ou forcer" : "une à deux minutes si le firmware a changé"}</span>
      <button class="fermer" title="plus tard">✕</button></div>`);
    b.querySelector(".synchro").onclick = () => synchronise(e.lecture);
  }

  async function synchronise(force) {
    const b = bandeau("", `<div><b>Mise à jour de l'éditeur sur le proto…</b></div><div class="journal">connexion</div>`);
    try {
      const r = await json("/api/proto/synchronise", { force: !!force });
      if (r.deja) b.querySelector(".journal").textContent = "déjà en cours";
      for (;;) {
        await new Promise((ok) => setTimeout(ok, 1000));
        const s = await json("/api/proto/synchro");
        if (s.journal.length) b.querySelector(".journal").textContent = s.journal[s.journal.length - 1];
        if (s.en_cours) continue;
        if (s.erreur) throw new Error(s.erreur);
        const res = s.resultat;
        bandeau(res.reste.length ? "" : "ok", `<div><b>Éditeur mis à jour sur le proto</b> (${echappe(res.quand)})</div>
          <ul>${res.fait.map((f) => `<li>${echappe(f)}</li>`).join("")}</ul>
          ${res.reste.length ? "<div>Encore différent :</div>" + liste(res.reste) : ""}
          <div class="boutons"><button class="recharger">Recharger la page</button>
          <span class="journal">pour reprendre les nouvelles listes, animations et visages${location.pathname.startsWith("/v2") ? " (le brouillon est gardé)" : ""}</span>
          <button class="fermer">✕</button></div>`).querySelector(".recharger").onclick = () => location.reload();
        return res;
      }
    } catch (x) {
      bandeau("erreur", `<div><b>Mise à jour impossible</b> : ${echappe(x.message)}</div>
        <div class="boutons"><button class="reessayer">Réessayer</button><button class="fermer">✕</button></div>`)
        .querySelector(".reessayer").onclick = () => synchronise(force);
    }
  }

  window.ProtoBandeau = { verifie, synchronise };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", verifie); else verifie();
})();
