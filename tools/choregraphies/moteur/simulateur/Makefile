# Rendu du visage : le vrai firmware de la tête (copie de ~/protosuit-engine/firmware/prototracer du Pi, dans
# firmware/) compilé pour Linux avec une horloge virtuelle. make -j8 ; "make maj" recopie le firmware du Pi.
FW      ?= firmware
LIB     := $(FW)/lib/ProtoTracer
BUILD   ?= build
CXX     := g++
CXXFLAGS := -std=gnu++17 -O2 -DPROJECT_PROTOGEN_WS35 -DSIMULATOR -Istubs -I$(LIB) -include Arduino.h -w -fno-strict-aliasing -funsigned-char -MMD -MP
EXCLUDE := $(shell cat exclude.txt 2>/dev/null)
LIBSRC  := $(filter-out $(addprefix $(LIB)/,$(EXCLUDE)),$(shell find $(LIB) -name '*.cpp'))
LIBOBJS := $(patsubst $(LIB)/%.cpp,$(BUILD)/lib/%.o,$(LIBSRC))

sim-rendu: $(BUILD)/sim_rendu.o $(BUILD)/fw_main.o $(BUILD)/libprototracer.a
	$(CXX) $^ -o $@

$(BUILD)/libprototracer.a: $(LIBOBJS)
	rm -f $@
	ar rcs $@ $(LIBOBJS)

$(BUILD)/sim_rendu.o: sim_rendu.cpp stubs/*.h
	@mkdir -p $(dir $@)
	$(CXX) $(CXXFLAGS) -c $< -o $@
$(BUILD)/fw_main.o: $(FW)/src/main.cpp
	@mkdir -p $(dir $@)
	$(CXX) $(CXXFLAGS) -c $< -o $@
$(BUILD)/lib/%.o: $(LIB)/%.cpp
	@mkdir -p "$(dir $@)"
	$(CXX) $(CXXFLAGS) -c "$<" -o "$@"

maj:
	rsync -a --delete --exclude .pio --exclude .pio-analyse --exclude '*.avant-*' proto@protosuit.local:protosuit-engine/firmware/prototracer/ firmware/

clean:
	rm -rf $(BUILD) sim-rendu

.PHONY: maj clean
-include $(shell find $(BUILD) -name '*.d' 2>/dev/null)
