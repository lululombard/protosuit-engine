#!/usr/bin/env python3
"""Atelier des shaders (2026-12-15) : on compare des variantes d'un shader, côte à côte, et on donne son avis.

Lancer :  python3 serveur.py            puis ouvrir http://localhost:8766
          python3 serveur.py 8800       (autre port)

Un essai = un dossier de essais/ :
    essai.json      titre, question posée, variantes (fichier .glsl + ce qu'elle cherche), réglages en mots simples
    *.glsl          les variantes, au format exact des shaders du Pi (GLSL ES 3.0, in v_fragCoord, out fragColor) :
                    une variante retenue part telle quelle dans assets/shaders/animations
    avis.json       écrit par la page : les avis sur chaque variante (à lire pour la suite)

Routes :
    /                         la page
    /api/essais               la liste des essais (leur essai.json)
    /api/version              une empreinte des fichiers des essais : la page recharge ce qui a changé
    /essais/<id>/<fichier>    un fichier d'essai (.glsl, essai.json, avis.json)
    POST /api/avis/<id>       enregistre les avis de cet essai (l'ancien est gardé dans historique/)
N'écoute que sur 127.0.0.1 : rien n'est exposé au réseau.
"""
import hashlib
import http.server
import json
import os
import shutil
import sys
import time
import urllib.parse

ICI = os.path.dirname(os.path.abspath(__file__))
PAGE = os.path.join(ICI, "page")
ESSAIS = os.path.join(ICI, "essais")
TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
         ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
         ".glsl": "text/plain; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg"}


def liste_essais():
    res = []
    for nom in sorted(os.listdir(ESSAIS)):
        f = os.path.join(ESSAIS, nom, "essai.json")
        if os.path.isfile(f):
            try:
                with open(f, encoding="utf-8") as fh:
                    d = json.load(fh)
            except ValueError as e:
                d = {"titre": nom, "erreur": "essai.json illisible : %s" % e}
            d["id"] = nom
            res.append(d)
    return res


def version():
    h = hashlib.sha1()
    for racine, _, fichiers in os.walk(ESSAIS):
        if "historique" in racine:
            continue
        for f in sorted(fichiers):
            if f == "avis.json":
                continue
            p = os.path.join(racine, f)
            h.update(("%s:%s;" % (os.path.relpath(p, ESSAIS), os.stat(p).st_mtime_ns)).encode())
    return h.hexdigest()[:16]


def sur(base, rel):
    """chemin sous base, ou None (pas de ../)"""
    p = os.path.realpath(os.path.join(base, rel))
    return p if p.startswith(os.path.realpath(base) + os.sep) else None


class Gestion(http.server.BaseHTTPRequestHandler):
    def log_message(self, fmt, *a):
        pass

    def envoie(self, code, corps, type_="application/json; charset=utf-8"):
        if isinstance(corps, (dict, list)):
            corps = json.dumps(corps, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", type_)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(corps)))
        self.end_headers()
        self.wfile.write(corps)

    def fichier(self, p):
        if not p or not os.path.isfile(p):
            return self.envoie(404, {"erreur": "introuvable"})
        with open(p, "rb") as fh:
            self.envoie(200, fh.read(), TYPES.get(os.path.splitext(p)[1], "application/octet-stream"))

    def do_GET(self):
        chemin = urllib.parse.unquote(urllib.parse.urlparse(self.path).path)
        if chemin == "/":
            return self.fichier(os.path.join(PAGE, "index.html"))
        if chemin == "/api/essais":
            return self.envoie(200, liste_essais())
        if chemin == "/api/version":
            return self.envoie(200, {"version": version()})
        if chemin.startswith("/essais/"):
            return self.fichier(sur(ESSAIS, chemin[len("/essais/"):]))
        return self.fichier(sur(PAGE, chemin.lstrip("/")))

    def do_POST(self):
        chemin = urllib.parse.unquote(urllib.parse.urlparse(self.path).path)
        if not chemin.startswith("/api/avis/"):
            return self.envoie(404, {"erreur": "introuvable"})
        dossier = sur(ESSAIS, chemin[len("/api/avis/"):])
        if not dossier or not os.path.isfile(os.path.join(dossier, "essai.json")):
            return self.envoie(404, {"erreur": "essai inconnu"})
        try:
            avis = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        except ValueError:
            return self.envoie(400, {"erreur": "JSON invalide"})
        avis["enregistre"] = time.strftime("%Y-%m-%d %H:%M:%S")
        f = os.path.join(dossier, "avis.json")
        # historique : seulement quand l'utilisateur clique « Enregistrer » (l'enregistrement automatique toutes les
        # 4 s remplissait historique/ de versions intermédiaires)
        if avis.get("explicite") and os.path.isfile(f):
            hist = os.path.join(dossier, "historique")
            os.makedirs(hist, exist_ok=True)
            shutil.copy2(f, os.path.join(hist, "avis-%s.json" % time.strftime("%Y%m%d-%H%M%S")))
        with open(f, "w", encoding="utf-8") as fh:
            json.dump(avis, fh, ensure_ascii=False, indent=2)
        return self.envoie(200, {"ok": True, "enregistre": avis["enregistre"]})


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8766
    print("Atelier des shaders : http://localhost:%d" % port)
    http.server.ThreadingHTTPServer(("127.0.0.1", port), Gestion).serve_forever()
