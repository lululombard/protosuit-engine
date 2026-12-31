# Rendu du visage par le vrai firmware (2026-12-03)

Le firmware de la tête (ProtoTracer, projet WS35, visage chat) compilé pour Linux, avec une horloge virtuelle :
il rejoue les commandes d'une chorégraphie et enregistre les deux panneaux image par image. C'est ce que
`choreo.py visage` (et `choreo.py compile`) utilise ; environ 10 s de calcul pour 5 min de morceau.

- `firmware/` : copie de `~/protosuit-engine/firmware/prototracer` du Pi (le firmware flashé). `python3 choreo.py synchro`
  la recopie quand elle a changé et recompile tout (`make maj` ne fait que la copie).
- `make -j8` : compile `sim-rendu` (`build/` : les objets). Il faut g++ et make.
- `./sim-rendu commandes.txt sortie.bin fps durée_ms` : une commande par ligne, `<ms> SET FACE 8`, `<ms> RGB F ff8a00`...
- `stubs/` : Arduino, OctoWS2811, capteurs, EEPROM... imités (repris de ProtoTracer-Helpers/Teensy-Simulator).

À savoir :
- L'EEPROM simulée est vierge : sans `SET SIZE`, la taille du visage vaut 255 et le visage sort des panneaux (tout
  noir). `sim_rendu.cpp` envoie au démarrage les réglages de la vraie tête (SIZE 8...). Le simulateur d'origine
  (Teensy-Simulator, sur le Pi) avait ce défaut : il n'affichait pas le maillage du visage.
- `-funsigned-char` : comme sur ARM.
- Les deux caméras calculent la même image (la gauche dans l'ordre inverse) ; certains effets (glitch) les font
  diverger, donc les deux sont gardées.
