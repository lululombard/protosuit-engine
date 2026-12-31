# Le moteur de zones de l'ESP32 compilé pour le PC (voir zones_pc.cpp). Les sources sont celles du firmware.
LIB = ../../../../firmware/esp32/lib/zones
CXXFLAGS = -O2 -std=c++17 -Wall -Wextra -Wno-unused-parameter -I$(LIB)

zones-pc: zones_pc.cpp $(LIB)/zones.cpp $(LIB)/effets.cpp $(LIB)/zones.h $(LIB)/effets.h $(LIB)/bruit.h $(LIB)/effets_catalogue.h
	$(CXX) $(CXXFLAGS) -o $@ zones_pc.cpp $(LIB)/zones.cpp $(LIB)/effets.cpp

clean:
	rm -f zones-pc
