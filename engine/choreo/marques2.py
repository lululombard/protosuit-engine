"""Les marques du moteur LED v2 au format du fil (2026-12-05), voir tools/choregraphies/MOTEUR-LED-V2.md §5.
Même encodage que encodeMarque() de firmware/esp32/lib/leds2/leds2.cpp.

Une marque JSON (clés courtes) :
    t instant ms ; so sorties (masque : 1 arche, 2 oreille G, 4 oreille D, 8 fin G, 16 fin D) ;
    ci cible (calque 0..5, ou 240 = niveau de la sortie) ; de délai ms ; du durée ms ;
    cb courbe (0 linéaire, 1 douce, 2 accélère, 3 ralentit, 4 nette, 5 expo ; + 16 OKLab, + 32 perçue) ;
    br brique ; A, B "rrggbb" ; i intensité 0..255 ; me mélange (0 remplace, 1 ajoute, 2 max, 3 multiplie) ;
    le lecture (0 ruban, 1 inverse, 2 milieu vers bouts, 3 bouts vers milieu) ; re {numéro: valeur} réglages ;
    mod [{c cible (0..7 réglage, 8 intensité ou niveau), f forme, r rapport, ph phase, pe période, de, a}] ;
    fin [cible, ...] : fin des modulations de ces cibles (fondues sur la durée de la marque).
Durées musicales (pe, réglages « duree ») : 16 bits, bit haut = millisecondes, sinon 96es de temps.
"""
import base64
import bisect
import struct

T_BRIQUE, T_A, T_B, T_I, T_REGLAGE, T_ME, T_LE, T_MOD, T_FIN = 1, 2, 3, 4, 5, 6, 7, 8, 9
NIVEAU = 240
DUREE_MS = 0x8000


def ms(v):
    """une durée en millisecondes, au format des durées musicales"""
    return DUREE_MS | max(0, min(32767, int(v)))


def temps(n):
    """une durée en temps (1 = un temps, 0.25 = une double croche), au format des durées musicales"""
    return max(1, min(32767, round(n * 96)))


def _u16(v):
    return max(0, min(65535, int(round(v))))


def encode(m):
    ch = b""

    def champ(type_, data):
        nonlocal ch
        ch += bytes([type_, len(data)]) + data

    if "br" in m:
        champ(T_BRIQUE, bytes([int(m["br"])]))
    if "A" in m:
        champ(T_A, bytes.fromhex(m["A"]))
    if "B" in m:
        champ(T_B, bytes.fromhex(m["B"]))
    if "i" in m:
        champ(T_I, bytes([max(0, min(255, int(m["i"])))]))
    for k, v in sorted((int(k), v) for k, v in (m.get("re") or {}).items()):
        champ(T_REGLAGE, struct.pack("<BH", k, _u16(v)))
    if "me" in m:
        champ(T_ME, bytes([int(m["me"]) & 3]))
    if "le" in m:
        champ(T_LE, bytes([int(m["le"])]))
    for d in m.get("mod") or []:
        champ(T_MOD, struct.pack("<BBBBHHH", int(d["c"]), int(d.get("f", 0)), int(d.get("r", 128)), int(d.get("ph", 0)),
                                 _u16(d.get("pe", 96)), _u16(d.get("de", 0)), _u16(d.get("a", 0))))
    for c in m.get("fin") or []:
        champ(T_FIN, bytes([int(c)]))
    if len(ch) > 255:
        raise ValueError("marque trop longue")
    tete = struct.pack("<IHBBHHB", max(0, int(m["t"])), int(m["so"]), int(m["ci"]), int(m.get("cb", 0)),
                       _u16(m.get("de", 0)), _u16(m.get("du", 0)), len(ch))
    return tete + ch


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
    """ce que touche une marque : (sortie, cible, champ)"""
    out = []
    ci = m["ci"]
    for s in range(16):
        if not m["so"] & (1 << s):
            continue
        if ci == NIVEAU:
            if "i" in m:
                out.append((s, ci, "i"))
            for c in list(m.get("fin") or []) + [d["c"] for d in m.get("mod") or []]:
                out.append((s, ci, ("mod", int(c))))
            continue
        if "br" in m:
            out.append((s, ci, "br"))
            out += [(s, ci, ("re", n)) for n in range(8)]      # un changement de brique remet les réglages
            out += [(s, ci, ("mod", n)) for n in range(8)]     # et arrête leurs modulations
        for c in ("A", "B", "i", "me", "le"):
            if c in m:
                out.append((s, ci, c))
        for n in (m.get("re") or {}):
            out.append((s, ci, ("re", int(n))))
        for c in list(m.get("fin") or []) + [d["c"] for d in m.get("mod") or []]:
            out.append((s, ci, ("mod", int(c))))
    return out


def etat_a(marques, pos):
    """les marques qui font l'état à l'instant pos (départ en cours de morceau, saut), dans l'ordre : pour chaque
    champ, sa dernière marque, et l'avant-dernière si la dernière est encore en transition à pos (sa valeur de
    départ en dépend). Renvoie (marques, indice de la première marque après pos)."""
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
