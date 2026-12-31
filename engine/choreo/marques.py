"""Les marques des spectacles au format du fil (2026-12-03), voir tools/choregraphies/SPECTACLE-PROTOCOLE.md 6.1.
Même encodage que encodeMarque() du firmware (firmware/esp32/lib/zones/zones.cpp). Utilisé par la régie
(choreo_player.py) et par les outils du PC (tools/choregraphies/moteur/spectacle.py).

Une marque JSON (clés courtes) :
    t instant ms ; so sorties (1 arche, 2 oreille G, 4 oreille D, 8 fin G, 16 fin D) ; ca calque (0..3, 7 = niveau) ;
    ef effet ; pa {numéro: valeur} ; A, B "rrggbb" ; i intensité 0..255 ; me mélange ;
    de délai ms ; du durée ms ; cb courbe (0..5 + 16 OKLab + 32 perçue)
"""
import base64
import bisect
import struct

CH_EFFET, CH_A, CH_B, CH_I, CH_PARAMS, CH_ME = 1, 2, 4, 8, 16, 32
NIVEAU = 7


def encode(m):
    ch = 0
    corps = b""
    if "ef" in m:
        ch |= CH_EFFET
        corps += bytes([int(m["ef"])])
    if "A" in m:
        ch |= CH_A
        corps += bytes.fromhex(m["A"])
    if "B" in m:
        ch |= CH_B
        corps += bytes.fromhex(m["B"])
    if "i" in m:
        ch |= CH_I
        corps += bytes([max(0, min(255, int(m["i"])))])
    if "pa" in m:
        ch |= CH_PARAMS
        pa = sorted((int(k), int(v)) for k, v in m["pa"].items())
        corps += bytes([len(pa)]) + b"".join(struct.pack("<BH", k, max(0, min(65535, v))) for k, v in pa)
    if "me" in m:
        ch |= CH_ME
        corps += bytes([int(m["me"])])
    tete = struct.pack("<IBBBBHH", max(0, int(m["t"])), int(m["so"]), int(m["ca"]), ch, int(m.get("cb", 0)),
                       max(0, min(65535, int(m.get("de", 0)))), max(0, min(65535, int(m.get("du", 0)))))
    return tete + corps


def paquets(marques, taille=280):
    """découpe une liste de marques en paquets base64 qui tiennent dans une ligne série (512 caractères)"""
    out, cur = [], b""
    for m in marques:
        b = encode(m)
        if cur and len(cur) + len(b) > taille:
            out.append(base64.b64encode(cur).decode())
            cur = b""
        cur += b
    if cur:
        out.append(base64.b64encode(cur).decode())
    return out


def cles(m):
    """ce que touche une marque : (sortie, calque, champ)"""
    out = []
    for s in range(5):
        if not m["so"] & (1 << s):
            continue
        ca = m["ca"]
        if ca == NIVEAU:
            out.append((s, ca, "i"))
            continue
        if "ef" in m:
            out.append((s, ca, "ef"))
            out += [(s, ca, ("p", n)) for n in range(8)]      # un changement d'effet remet les paramètres
        for c in ("A", "B", "i", "me"):
            if c in m:
                out.append((s, ca, c))
        for n in (m.get("pa") or {}):
            out.append((s, ca, ("p", int(n))))
    return out


def etat_a(marques, pos):
    """les marques qui font l'état à l'instant pos (pour un départ en cours de morceau ou un saut), dans l'ordre :
    pour chaque champ, sa dernière marque, et l'avant-dernière si la dernière est encore en transition à pos
    (sa valeur de départ en dépend). Renvoie (marques, indice de la première marque après pos)."""
    k = bisect.bisect_right([m["t"] for m in marques], pos)
    vu = {}
    garde = []
    for i in range(k - 1, -1, -1):
        m = marques[i]
        fini = m["t"] + m.get("de", 0) + m.get("du", 0) <= pos
        utile = False
        for c in cles(m):
            v = vu.get(c)
            if v is None:
                vu[c] = [1, fini]
                utile = True
            elif v[0] == 1 and not v[1]:
                vu[c] = [2, True]
                utile = True
        if utile:
            garde.append(i)
    garde.reverse()
    return [marques[i] for i in garde], k
