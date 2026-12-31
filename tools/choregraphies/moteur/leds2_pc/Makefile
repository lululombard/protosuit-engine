# Le moteur LED v2 de l'ESP32 compilé pour le PC (voir leds2_pc.cpp). Les sources sont celles du firmware.
LIB = ../../../../firmware/esp32/lib/leds2
CXXFLAGS = -O2 -std=c++17 -Wall -Wextra -Wno-unused-parameter -I$(LIB)

leds2-pc: leds2_pc.cpp $(LIB)/leds2.cpp $(LIB)/briques.cpp $(LIB)/leds2.h $(LIB)/bruit2.h $(LIB)/catalogue2.h
	$(CXX) $(CXXFLAGS) -o $@ leds2_pc.cpp $(LIB)/leds2.cpp $(LIB)/briques.cpp

clean:
	rm -f leds2-pc
