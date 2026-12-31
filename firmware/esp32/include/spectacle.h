#pragma once
// Mode spectacle (2026-12-03) : le Pi envoie des marques datées un peu en avance et l'heure du morceau ; l'ESP32
// les applique à l'instant exact sur sa propre horloge et dessine les bandes avec le moteur de zones (lib/zones).
// Référence : tools/choregraphies/SPECTACLE-PROTOCOLE.md (sections 5, 6, 8).
//
// Deux côtés :
//   - boucle principale (cœur 1) : spectacleMessage() pour les messages du Pi, spectacleTache() pour le statut ;
//   - tâche des LEDs (cœur 0) : spectacleActif() et spectacleRend(), appelés par led_strips.cpp.
// Le moteur de zones n'est touché que par la tâche des LEDs ; la file de marques et l'horloge sont protégées par
// un verrou court.
#include <Arduino.h>
#include <FastLED.h>

void spectacleInit();
void spectacleMessage(const String& sujet, const String& contenu);   // sujet : ce qui suit .../spectacle/
void spectacleTache();                                              // boucle principale : statut, lien perdu

// rave (2026-12-19) : où en est la mesure à cet instant, sur l'horloge du spectacle (pour l'écran OLED).
// false hors lecture ; sinon temps = position dans la mesure en temps (0 <= temps < parMesure).
bool spectacleMesure(unsigned long maintenant, float* temps, int* parMesure);

bool spectacleActif(unsigned long maintenant);                      // la tâche des LEDs doit-elle le dessiner ?
// dessine l'image de maintenant dans les 5 bandes (ordre du firmware : arche, oreille D, fin D, fin G, oreille G)
// gain : la luminosité de sortie (0..1), appliquée ici avant l'unique arrondi en 8 bits (FastLED reste à 255,
// sans son propre tramage) ; 1 pendant un fondu d'entrée/sortie du mode (FastLED applique alors la luminosité).
void spectacleRend(unsigned long maintenant, CRGB* const bandes[5], const int nb[5], float gain);
