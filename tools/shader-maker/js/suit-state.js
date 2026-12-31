// Shader maker, the suit's per frame logic with no drawing in it.
//
// SM.suitState.create() gives a state machine on a pretend clock. Every call
// to frame() says what the engine would hand to the shader on each fin: the
// built-ins, the suit sliders after their glide and colour overrides, the sums
// (Phase and Cycles), the music clock, and whether the left fin is drawn or is
// a copy of the right one. It follows engine/renderer/renderer.py.
//
// More than the listed API, all of it optional:
//   create({epoch})                  start the clock at a chosen epoch time (tests)
//   st.setMirrorMode(mode)           the display.mirror_mode of the config
//   st.setGlideSeconds(x)            the transition duration of the config
//   st.setDate(date, {run: true})    start at that date and run on with the clock
//   st.setExtra(name, null), st.clearExtras()
//   st.getValue(name, fin), st.forgetSums(names), st.resetBoop()
//   st.renderScale(), st.renderSize()
//   frame().readEvents               true when the engine reads the event pixel
//   frame().redraw                   true when the clock did not move since the last frame
//   frame().mirror.setting           the first setting that keeps the fins apart
//   inspect().effectiveLeft, inspect().misfits, inspect({extras: true})
//   SM.suitState.parseSumName, sumRequests, renderSize, fits, mirrorReasons
//
// Where it differs from the suit, on purpose:
// - Both fins start at the same instant. On the suit they start one compile apart.
// - load() starts from a clean table of values. The suit keeps what earlier
//   animations left behind. The preview only settings stay, they belong to the page.
// - The page edits while the animation runs (relink, setExtra). The engine
//   never does that.
// - Each sum remembers when it was last added to. A sum that could not run for
//   a while (its setting was missing, or its fin was a copy) catches up with the
//   whole gap at today's speed. A sum that is new counts from the start of the
//   animation, so it lands where "iTime * value" would be.
// - A frame asked for at the same clock time as the last one is that frame drawn
//   again: the frame counter stays, the sums stay. That is what a pause looks like.
// - load() and relink() take the render scale of the animation when it has one.
(function (root) {
    'use strict';

    if (typeof require === 'function' && !(root.SM && root.SM.engine)) { require('./core.js'); }
    var SM = root.SM = root.SM || {};
    var util = SM.util;

    // one sentence per mirror reason, for whoever wants to show why
    SM.strings.add('en', {
        'suitState.mirror.same': 'Both fins show the same thing, so the suit draws it once and copies it.',
        'suitState.mirror.mirrorX':
            'Only mirrorX differs, so the suit draws the right fin and flips the copy for the left fin.',
        'suitState.mirror.mirrorXUnused':
            'mirrorX differs but the code never reads it, so the suit draws it once and copies it.',
        'suitState.mirror.off': 'Mirror mode is off, so the suit draws each fin on its own.',
        'suitState.mirror.empty': 'Nothing is loaded yet.',
        'suitState.mirror.values':
            'The suit slider {setting} is not the same on both fins, so the suit draws each fin on its own. ' +
            'That is twice the work.',
        'suitState.mirror.glide':
            'The fins are gliding from different values of {setting}, so the suit draws each fin on its own for a moment.',
        'suitState.mirror.flags':
            'The colour options of {setting} are not the same on both fins, so the suit draws each fin on its own.'
    });

    var BUILTIN_NAMES = Object.keys(SM.engine.builtins);

    var BOOP_FADE = 0.5;        // seconds iBoop takes to ease in or out
    var BOOP_SAME = 0.6;        // a press this soon after a release is still the same boop
    var RAINBOW_TURNS = 0.3;    // turns of the colour wheel per second while booped
    var EXT_FADE = 0.5;         // seconds "follow the suit colour" takes to ease in or out
    var EXT_HUE_TIME = 0.3;     // how fast the hue closes in on a new reading, in seconds
    var ANALOGOUS = 1 / 12;     // the accent colour sits 30 degrees further round the wheel
    var MUSIC_STALE = 6;        // seconds without news before the music clock counts as off
    var MUSIC_GLIDE = 0.5;      // seconds a small drift takes to melt away
    var MUSIC_JUMP = 0.25;      // beats. A drift this big is a seek and jumps at once
    var CYCLES_FLOOR = 1e-3;    // a Cycles setting this close to 0 stops its sum

    // how many numbers a GLSL type holds
    var COUNTS = {
        float: 1, int: 1, uint: 1, bool: 1,
        vec2: 2, vec3: 3, vec4: 4, ivec2: 2, ivec3: 3, ivec4: 4,
        uvec2: 2, uvec3: 3, uvec4: 4, bvec2: 2, bvec3: 3, bvec4: 4,
        mat2: 4, mat3: 9, mat4: 16
    };
    var WHOLE_TYPE = /^(int|uint|bool|[iub]vec[234])$/;
    var FLOAT_CONFIG = /^(float|vec[234])$/;

    // ---- small helpers

    // A table keyed by uniform names. No prototype, so a uniform may be called "constructor".
    function dict() { return Object.create(null); }

    function hasOwn(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

    // write into a plain object that goes out of this file
    function put(o, name, value) {
        if (name === '__proto__') {
            Object.defineProperty(o, name, { value: value, enumerable: true, writable: true, configurable: true });
        } else {
            o[name] = value;
        }
    }

    function isObject(x) { return x !== null && typeof x === 'object' && !Array.isArray(x); }

    // Python's "x % 1.0": the fraction, never negative
    function mod1(x) {
        var m = x % 1;
        if (m < 0) { m += 1; }
        return m;
    }

    // the engine's ease, 0 to 1 over "duration" seconds
    function ease(elapsed, duration) {
        var a = Math.min(1, elapsed / duration);
        return a * a * (3 - 2 * a);
    }

    // round to the nearest whole number, a tie goes to the even one (what Python's round does)
    function roundHalfEven(x) {
        var r = Math.round(x);
        if (Math.abs(x % 1) === 0.5 && r % 2 !== 0) { r -= 1; }
        return r + 0;
    }

    // The engine's blend of two values. Two numbers blend, two lists blend number
    // by number over the shorter one, anything else snaps to b. "whole" is for int
    // settings: two whole numbers give a whole number.
    function lerpValue(a, b, t, whole) {
        var na = typeof a === 'number', nb = typeof b === 'number';
        if (na && nb) {
            var r = a + (b - a) * t;
            return (whole && Number.isInteger(a) && Number.isInteger(b)) ? roundHalfEven(r) : r;
        }
        if (!na && !nb) {
            var n = Math.min(a.length, b.length), out = new Array(n);
            for (var i = 0; i < n; i++) { out[i] = a[i] + (b[i] - a[i]) * t; }
            return out;
        }
        return b;
    }

    function sameNumber(a, b) { return a === b || (a !== a && b !== b); }

    // equal the way the engine compares stored values
    function sameValue(a, b) {
        var na = typeof a === 'number', nb = typeof b === 'number';
        if (na || nb) { return na && nb && sameNumber(a, b); }
        if (a.length !== b.length) { return false; }
        for (var i = 0; i < a.length; i++) {
            if (!sameNumber(a[i], b[i])) { return false; }
        }
        return true;
    }

    function sameRainbow(a, b) { return a.type === b.type && a.max === b.max && a.phase === b.phase; }

    function sameWord(a, b) { return a === b; }

    // the first name on which two tables differ, or null. "skip" is a name to leave out.
    function firstDifference(a, b, same, skip) {
        var k;
        for (k in a) {
            if (k === skip) { continue; }
            if (!(k in b) || !same(a[k], b[k])) { return k; }
        }
        for (k in b) {
            if (k === skip) { continue; }
            if (!(k in a)) { return k; }
        }
        return null;
    }

    // A value the way the table keeps it: a number or a list of numbers.
    // true and false count as 1 and 0. Anything else gives undefined.
    function clean(v) {
        if (typeof v === 'number') { return v; }
        if (typeof v === 'boolean') { return v ? 1 : 0; }
        var typed = typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(v) && typeof v.length === 'number';
        if (Array.isArray(v) || typed) {
            var out = [];
            for (var i = 0; i < v.length; i++) {
                var c = v[i];
                if (typeof c === 'boolean') { c = c ? 1 : 0; }
                if (typeof c !== 'number') { return undefined; }
                out.push(c);
            }
            return out;
        }
        return undefined;
    }

    // where a colour sits on the colour wheel, 0 to 1. A grey has no place and gives 0.
    function hueOf(rgb) {
        var r = rgb[0], g = rgb[1], b = rgb[2];
        var hi = Math.max(r, g, b), lo = Math.min(r, g, b), span = hi - lo;
        if (lo === hi) { return 0; }
        var rc = (hi - r) / span, gc = (hi - g) / span, bc = (hi - b) / span, h;
        if (r === hi) { h = bc - gc; } else if (g === hi) { h = 2 + rc - bc; } else { h = 4 + gc - rc; }
        return mod1(h / 6);
    }

    // Would the engine manage to write this value into a uniform of that GLSL type?
    // It packs the numbers by type. When they do not fit it gives up, the uniform
    // keeps what it had and the setting is left out of the sums for that frame.
    // An empty type means "not known" and lets everything through. "loose" only
    // looks at how many numbers there are (for the preview only settings, which
    // the engine never sees).
    function fits(glType, value, configType, loose) {
        if (!glType) { return true; }
        var n = COUNTS[glType];
        if (n === undefined) { return glType.indexOf('sampler') < 0; }
        var list = typeof value !== 'number';
        if (n === 1 ? list : (!list || value.length !== n)) { return false; }
        if (loose || !WHOLE_TYPE.test(glType)) { return true; }
        // a float in config.yaml is a Python float, and that never goes into a whole number uniform
        if (typeof configType === 'string' && FLOAT_CONFIG.test(configType)) { return false; }
        var low = glType.charAt(0) === 'u' ? 0 : -Infinity;
        for (var i = 0; i < n; i++) {
            var x = list ? value[i] : value;
            if (!Number.isInteger(x) || x < low) { return false; }
        }
        return true;
    }

    // A live value the way the engine takes one for a setting of that type: a
    // float or an int has to be one number, and an int drops what is behind the dot.
    function liveValue(type, v) {
        if (type !== 'float' && type !== 'int') { return v; }
        if (typeof v !== 'number') { return undefined; }
        if (type === 'float') { return v; }
        return isFinite(v) ? Math.trunc(v) + 0 : undefined;
    }

    // ---- the sums a shader can ask for

    // "speedPhase" adds up the setting speed over time, "bpm_speedPhase" adds up
    // bpm times speed, "periodCycles" adds up 1 / period. More than one underscore
    // or an empty part before Phase asks for nothing. Cycles takes the whole name
    // before it, underscores included. Returns null for any other name.
    function parseSumName(name) {
        if (typeof name !== 'string') { return null; }
        if (name.length > 5 && name.slice(-5) === 'Phase') {
            var parts = name.slice(0, -5).split('_');
            if (parts.length > 2) { return null; }
            for (var i = 0; i < parts.length; i++) {
                if (!parts[i]) { return null; }
            }
            return { name: name, kind: 'phase', parts: parts };
        }
        if (name.length > 6 && name.slice(-6) === 'Cycles') {
            return { name: name, kind: 'cycles', parts: [name.slice(0, -6)] };
        }
        return null;
    }

    // from the names of the active uniforms: the sums asked for and the settings they are made of
    function sumRequests(names) {
        var outputs = [], inputs = [], seen = dict();
        for (var i = 0; i < names.length; i++) {
            var req = parseSumName(names[i]);
            if (!req) { continue; }
            outputs.push(req);
            for (var j = 0; j < req.parts.length; j++) {
                if (!(req.parts[j] in seen)) {
                    seen[req.parts[j]] = true;
                    inputs.push(req.parts[j]);
                }
            }
        }
        return { outputs: outputs, inputs: inputs };
    }

    // the side of the square the shader is drawn in, for a render scale
    function renderSize(scale) { return Math.trunc(SM.engine.size * scale); }

    // ---- reading the config entry

    function isVec3Rainbow(cfg) { return isObject(cfg) && !!cfg.rainbow && cfg.type === 'vec3'; }

    // The uniforms of an animation as {name, split, left, right, phase}. left and
    // right are the entry for each fin (the same one when the setting is not per
    // fin). phase is the rainbow offset: every vec3 flagged rainbow takes the next
    // third of a turn, in the order of the config entry.
    function readEntries(animation) {
        var list = animation && Array.isArray(animation.uniforms) ? animation.uniforms : [];
        var out = [], rainbows = 0;
        for (var i = 0; i < list.length; i++) {
            var u = list[i];
            if (!isObject(u) || typeof u.name !== 'string' || !u.name) { continue; }
            var split = u.perFin === true || (u.perFin === undefined && (isObject(u.left) || isObject(u.right)));
            var left = split ? u.left : u, right = split ? u.right : u;
            var phase = 0;
            if (isVec3Rainbow(left) || isVec3Rainbow(right)) {
                phase = (rainbows % 3) / 3;
                rainbows += 1;
            }
            out.push({
                name: u.name,
                split: split,
                left: isObject(left) ? left : null,
                right: isObject(right) ? right : null,
                phase: phase
            });
        }
        return out;
    }

    function newFin() {
        return {
            vals: dict(),       // name -> number or list, the stored value of every setting
            types: dict(),      // name -> type word of its config entry
            split: dict(),      // name -> true when the config entry is per fin
            rainbow: dict(),    // name -> {type, max, phase} for settings flagged rainbow
            ext: dict(),        // name -> 'primary' or 'analogous' for settings that follow the suit colour
            from: dict(),       // name -> value at the start of the glide
            active: dict(),     // name -> GLSL type, for every active uniform of the program
            outputs: [],        // the sums the program asks for
            inputs: dict(),     // the settings those sums are made of
            sums: dict(),       // name -> the sum so far
            sumAt: dict(),      // name -> clock time it was last added to
            frames: 0,          // frames this fin went through since the start
            shown: 0,           // the frame number of the last one
            drawn: false,       // drawn in the last frame, or a copy
            eff: dict(),        // name -> value after the overrides, from the last draw
            misfits: []         // settings whose value did not fit the declared type
        };
    }

    // ---- the state machine

    function create(options) {
        options = options || {};

        var epoch0 = (typeof options.epoch === 'number' && isFinite(options.epoch)) ? options.epoch : Date.now() / 1000;
        var E = 0;                      // seconds on the pretend clock since create()

        var mirrorSetting = 'auto';
        var glideSeconds = 0.75;
        var scale = 1;

        var loaded = false;
        var entries = [];               // the config entry of the animation, see readEntries
        var fins = { left: newFin(), right: newFin() };
        var extras = dict();            // preview only settings, name -> value
        var startE = 0;                 // when the animation started
        var lastFrameE = null;          // clock time of the last frame() call
        var glideStart = null, glideDuration = 0.75;
        var usesEvents = false, eventsFrame = 0;

        var boop = { on: false, from: 0, edge: null, started: null, ended: null };
        var face = 0, facePrev = 0, faceAt = 0;
        var sensors = [-1, -1, -1, -1], system = [-1, -1, -1, -1];
        var dateSet = null;             // {ms, run, at} or null to follow the clock
        var ext = { on: false, from: 0, edge: null, rgb: null, hue: null, hueAt: null, leaving: false };
        var music = null;               // {beat, bpm, at, recv, glide}

        // ---- the clock. Everything in here reads time from it and nowhere else.
        var clock = {
            paused: false,
            speed: 1,
            now: function () { return epoch0 + E; },
            elapsed: function () { return E; },
            pause: function () { clock.paused = true; },
            resume: function () { clock.paused = false; },
            setSpeed: function (x) {
                if (typeof x === 'number' && isFinite(x)) { clock.speed = Math.max(0, x); }
            },
            // moves the clock by real seconds times the speed. Returns how far it moved.
            tick: function (realDt) {
                if (clock.paused || typeof realDt !== 'number' || !isFinite(realDt) || !(realDt > 0)) { return 0; }
                var s = clock.speed;
                if (typeof s !== 'number' || !isFinite(s) || !(s > 0)) { return 0; }
                var dt = realDt * s;
                E += dt;
                return dt;
            }
        };

        function eachFin(fn) {
            fn(fins.left, 'left');
            fn(fins.right, 'right');
        }

        // The engine makes lower case text of the config value and only the word
        // "off" switches mirror mode off. So a YAML false (an unquoted off) leaves it on.
        function setMirrorMode(mode) {
            mirrorSetting = String(mode === undefined ? 'auto' : mode).toLowerCase() === 'off' ? 'off' : 'auto';
        }

        function setGlideSeconds(x) {
            if (typeof x === 'number' && isFinite(x) && x >= 0) { glideSeconds = x; }
        }

        function setRenderScale(x) {
            if (typeof x === 'number' && isFinite(x) && x > 0) { scale = x; }
        }

        setMirrorMode(options.mirrorMode);
        setGlideSeconds(options.glideSeconds);

        // ---- the table of values

        // one config entry into one fin's table, the way the engine takes a default
        function writeDefault(f, name, cfg, phase, split) {
            var v = clean(cfg.value);
            if (v === undefined) { return false; }
            f.vals[name] = v;
            f.types[name] = cfg.type;
            f.split[name] = split;
            if (cfg.rainbow) {
                f.rainbow[name] = { type: cfg.type, max: typeof cfg.max === 'number' ? cfg.max : null, phase: phase };
            } else {
                delete f.rainbow[name];
            }
            // the two colour flags only work on a vec3, and the accent one wins
            if (cfg.type === 'vec3' && cfg.externalColorAnalogous) {
                f.ext[name] = 'analogous';
            } else if (cfg.type === 'vec3' && cfg.externalColor) {
                f.ext[name] = 'primary';
            } else {
                delete f.ext[name];
            }
            return true;
        }

        function writeDefaults() {
            eachFin(function (f, side) {
                for (var i = 0; i < entries.length; i++) {
                    var e = entries[i];
                    if (e[side]) { writeDefault(f, e.name, e[side], e.phase, e.split); }
                }
            });
        }

        // the preview only settings sit on top, the same on both fins, and never glide
        function writeExtras() {
            for (var name in extras) {
                fins.left.vals[name] = extras[name];
                fins.right.vals[name] = extras[name];
                delete fins.left.from[name];
                delete fins.right.from[name];
            }
        }

        function clearTable(f) {
            f.vals = dict();
            f.types = dict();
            f.split = dict();
            f.rainbow = dict();
            f.ext = dict();
        }

        // the active uniforms of the new program, and the sums they ask for.
        // A sum that is still asked for keeps its value.
        function link(o) {
            usesEvents = !!o.usesEvents;
            eachFin(function (f, side) {
                // {left: [...], right: [...]}, or one list for both fins
                var list = o.active;
                if (!Array.isArray(list)) { list = isObject(list) && Array.isArray(list[side]) ? list[side] : []; }
                var names = [];
                f.active = dict();
                for (var i = 0; i < list.length; i++) {
                    var a = list[i];
                    var name = typeof a === 'string' ? a : (a ? a.name : undefined);
                    if (typeof name !== 'string' || !name || name in f.active) { continue; }
                    f.active[name] = (a && typeof a.type === 'string') ? a.type : '';
                    names.push(name);
                }
                var req = sumRequests(names);
                var sums = dict(), sumAt = dict();
                f.outputs = req.outputs;
                f.inputs = dict();
                for (var j = 0; j < req.inputs.length; j++) { f.inputs[req.inputs[j]] = true; }
                for (var k = 0; k < req.outputs.length; k++) {
                    var n = req.outputs[k].name;
                    if (n in f.sums) {
                        sums[n] = f.sums[n];
                        if (n in f.sumAt) { sumAt[n] = f.sumAt[n]; }
                    }
                }
                f.sums = sums;
                f.sumAt = sumAt;
            });
        }

        function adoptScale(animation) {
            if (animation) { setRenderScale(animation.renderScale); }
        }

        function load(o) {
            o = o || {};
            entries = readEntries(o.animation);
            eachFin(function (f) {
                clearTable(f);
                f.from = dict();
                f.sums = dict();
                f.sumAt = dict();
                f.frames = 0;
                f.shown = 0;
                f.drawn = false;
                f.eff = dict();
                f.misfits = [];
            });
            writeDefaults();
            writeExtras();
            link(o);
            glideStart = null;
            startE = E;
            lastFrameE = null;
            adoptScale(o.animation);
            loaded = true;
        }

        function relink(o) {
            if (!loaded) { load(o); return; }
            o = o || {};
            entries = readEntries(o.animation);
            eachFin(function (f, side) {
                var old = f.vals, oldTypes = f.types, oldSplit = f.split;
                clearTable(f);
                for (var i = 0; i < entries.length; i++) {
                    var e = entries[i], cfg = e[side];
                    if (!cfg) { continue; }
                    if (!writeDefault(f, e.name, cfg, e.phase, e.split)) { continue; }
                    var same = e.name in old && typeof cfg.type === 'string' &&
                        oldTypes[e.name] === cfg.type && oldSplit[e.name] === e.split;
                    if (same) {
                        // still the same setting: the value the person left it at stays
                        f.vals[e.name] = old[e.name];
                    } else {
                        delete f.from[e.name];
                    }
                }
                for (var name in f.from) {
                    if (!(name in f.vals)) { delete f.from[name]; }
                }
            });
            writeExtras();
            link(o);
            adoptScale(o.animation);
        }

        function restart() {
            startE = E;
            lastFrameE = null;
            eachFin(function (f) {
                f.frames = 0;
                f.shown = 0;
                f.sums = dict();
                f.sumAt = dict();
            });
        }

        function setValue(name, value, fin) {
            var v = clean(value);
            if (typeof name !== 'string' || !name || v === undefined) { return false; }
            var sides = [];
            if (fin === 'left' || fin === 'right') {
                sides = [fin];
            } else if (fin === 'both' || fin === undefined) {
                sides = ['left', 'right'];
            }
            var done = false;
            for (var i = 0; i < sides.length; i++) {
                var f = fins[sides[i]];
                var live = liveValue(f.types[name], v);
                if (live !== undefined) {
                    f.vals[name] = live;
                    done = true;
                }
            }
            return done;
        }

        // extra: the stored value of a setting on one fin (not the overridden one)
        function getValue(name, fin) {
            var v = fins[fin === 'left' ? 'left' : 'right'].vals[name];
            return Array.isArray(v) ? v.slice() : v;
        }

        function setExtra(name, value) {
            if (typeof name !== 'string' || !name) { return false; }
            if (value === null || value === undefined) {
                if (name in extras) {
                    delete extras[name];
                    eachFin(function (f) {
                        if (f.types[name] === undefined) { delete f.vals[name]; }
                    });
                }
                return true;
            }
            var v = clean(value);
            if (v === undefined) { return false; }
            extras[name] = v;
            eachFin(function (f) {
                f.vals[name] = v;
                delete f.from[name];
            });
            return true;
        }

        // extra: forget every preview only setting
        function clearExtras() {
            for (var name in extras) { setExtra(name, null); }
        }

        // the table of one fin as it stands right now, a glide in progress worked out
        function resolved(f) {
            var out = dict(), name;
            if (glideStart === null) {
                for (name in f.vals) { out[name] = f.vals[name]; }
                return out;
            }
            var a = ease(E - glideStart, glideDuration);
            for (name in f.vals) {
                out[name] = name in f.from ? lerpValue(f.from[name], f.vals[name], a, f.types[name] === 'int') : f.vals[name];
            }
            return out;
        }

        function resetValues(o) {
            if (!loaded) { return; }
            if (o && o.glide && glideSeconds > 0) {
                eachFin(function (f) { f.from = resolved(f); });
                glideStart = E;
                glideDuration = glideSeconds;
            } else {
                glideStart = null;
                eachFin(function (f) { f.from = dict(); });
            }
            writeDefaults();
            writeExtras();
        }

        // extra: forget some sums (all of them without a list). A forgotten sum
        // counts again from the start of the animation at today's speed.
        function forgetSums(names) {
            eachFin(function (f) {
                if (!Array.isArray(names)) {
                    f.sums = dict();
                    f.sumAt = dict();
                    return;
                }
                for (var i = 0; i < names.length; i++) {
                    delete f.sums[names[i]];
                    delete f.sumAt[names[i]];
                }
            });
        }

        // ---- the boop line

        function boopBlend() {
            var target = boop.on ? 1 : 0;
            if (boop.edge === null) { return target; }
            return boop.from + (target - boop.from) * ease(E - boop.edge, BOOP_FADE);
        }

        function setBoop(on) {
            if (on === boop.on) { return; }
            boop.from = boopBlend();
            boop.edge = E;
            boop.on = on;
            if (on) {
                // the sensor flickers when a hand leaves. A press that comes back
                // soon enough carries on with the same boop.
                if (boop.ended === null || boop.started === null || E - boop.ended > BOOP_SAME) { boop.started = E; }
            } else {
                boop.ended = E;
            }
        }

        // extra: back to "never booped"
        function resetBoop() {
            boop = { on: false, from: 0, edge: null, started: null, ended: null };
        }

        // ---- the other inputs

        // a face that is already showing changes nothing
        function setFace(index) {
            var f = Math.fround(Number(index));
            if (!isFinite(f) || f === face) { return; }
            facePrev = face;
            face = f;
            faceAt = E;
        }

        // four numbers, -1 for each one that is not known
        function four(list) {
            var out = [-1, -1, -1, -1];
            if (list && typeof list.length === 'number') {
                for (var i = 0; i < 4; i++) {
                    if (typeof list[i] === 'number' && list[i] === list[i]) { out[i] = Math.fround(list[i]); }
                }
            }
            return out;
        }

        function setSensors(list) { sensors = four(list); }

        function setSystem(list) { system = four(list); }

        // A date pins the suit's date to it. With {run: true} (extra) it starts
        // there and moves on with the clock. null follows the clock.
        function setDate(date, o) {
            var ms = NaN;
            if (date !== null && date !== undefined) {
                ms = typeof date === 'number' ? date : (typeof date.getTime === 'function' ? date.getTime() : NaN);
            }
            dateSet = (typeof ms === 'number' && isFinite(ms)) ? { ms: ms, run: !!(o && o.run), at: E } : null;
        }

        // year, month 1 to 12, day, seconds since midnight, the way the engine builds iDate
        function suitDate() {
            var sec = dateSet === null ? epoch0 + E : dateSet.ms / 1000 + (dateSet.run ? E - dateSet.at : 0);
            var d = new Date(Math.floor(sec) * 1000);
            var s = sec % 60;
            if (s < 0) { s += 60; }
            var sinceMidnight = d.getHours() * 3600 + d.getMinutes() * 60 + s;
            return [d.getFullYear(), d.getMonth() + 1, d.getDate(), Math.fround(sinceMidnight)];
        }

        function extBlend() {
            var target = ext.on ? 1 : 0;
            if (ext.edge === null) { return target; }
            return ext.from + (target - ext.from) * ease(E - ext.edge, EXT_FADE);
        }

        function forgetReading() {
            ext.rgb = null;
            ext.hue = null;
            ext.hueAt = null;
            ext.leaving = false;
        }

        // a reading that was taken away during a fade out goes once the fade is over
        function settleReading() {
            if (ext.leaving && (ext.on || !(extBlend() > 0))) { forgetReading(); }
        }

        // "on" is the follow the suit colour switch, "rgb" the colour the suit reads
        // (null: no reading). A key that is left out stays as it was. On the suit a
        // reading never goes away, so one that is taken away while the switch is off
        // stays until the colours have eased back.
        function setExternalColor(o) {
            if (!isObject(o)) { return; }
            if (o.on !== undefined && !!o.on !== ext.on) {
                ext.from = extBlend();
                ext.edge = E;
                ext.on = !!o.on;
            }
            settleReading();
            if (o.rgb === null) {
                if (!ext.on && ext.rgb !== null && extBlend() > 0) { ext.leaving = true; } else { forgetReading(); }
            } else if (o.rgb !== undefined) {
                var c = clean(o.rgb);
                if (c !== undefined && c.length >= 3 && isFinite(c[0]) && isFinite(c[1]) && isFinite(c[2])) {
                    ext.rgb = [c[0], c[1], c[2]];
                    ext.leaving = false;
                }
            }
        }

        // The colour a flagged setting is pulled to: only the hue of the reading,
        // fully vivid. The hue closes in on a new reading the short way round.
        function externalValue(variant) {
            if (ext.rgb === null) { return null; }
            var target = hueOf(ext.rgb);
            if (ext.hue === null) {
                ext.hue = target;
                ext.hueAt = E;
            } else {
                var dt = E - ext.hueAt;
                ext.hueAt = E;
                if (dt > 0) {
                    var t = 1 - Math.exp(-dt / EXT_HUE_TIME);
                    var delta = mod1(target - ext.hue + 0.5) - 0.5;
                    ext.hue = mod1(ext.hue + delta * t);
                }
            }
            var hue = variant === 'analogous' ? mod1(ext.hue + ANALOGOUS) : ext.hue;
            return util.hsvToRgb(hue, 1, 1);
        }

        function rainbowValue(info, epoch) {
            if (info.type === 'vec3') { return util.hsvToRgb(mod1(epoch * RAINBOW_TURNS + info.phase), 1, 1); }
            if (info.type === 'float' && info.max !== null) { return info.max; }
            return null;
        }

        // ---- the music clock

        function musicBeats(c, at) {
            var beats = c.beat + (at - c.at) * c.bpm / 60;
            return beats + c.glide * Math.max(0, 1 - (at - c.recv) / MUSIC_GLIDE);
        }

        function liveMusic() {
            return (music !== null && E - music.recv > MUSIC_STALE) ? null : music;
        }

        // Where the song is right now: {beat, bpm}. null switches it off. A message
        // that makes no sense (no beat, a tempo of 0 or less) is left aside.
        function setMusicClock(o) {
            if (!isObject(o) || o.off) {
                music = null;
                return;
            }
            var beat = o.beat, bpm = o.bpm;
            if (typeof beat !== 'number' || typeof bpm !== 'number') { return; }
            if (!isFinite(beat) || !isFinite(bpm) || bpm <= 0) { return; }
            var next = { beat: beat, bpm: bpm, at: E, recv: E, glide: 0 };
            var old = liveMusic();
            if (old !== null) {
                var drift = musicBeats(old, E) - musicBeats(next, E);
                if (Math.abs(drift) < MUSIC_JUMP) { next.glide = drift; }
            }
            music = next;
        }

        // ---- one frame

        function decideMirror() {
            if (mirrorSetting === 'off') { return { on: false, flip: false, reason: 'off' }; }
            if (!loaded) { return { on: false, flip: false, reason: 'empty' }; }
            var L = fins.left, R = fins.right;
            var k = firstDifference(L.vals, R.vals, sameValue, 'mirrorX');
            if (k !== null) { return { on: false, flip: false, reason: 'values', setting: k }; }
            k = firstDifference(L.from, R.from, sameValue, 'mirrorX');
            if (k !== null) { return { on: false, flip: false, reason: 'glide', setting: k }; }
            k = firstDifference(L.rainbow, R.rainbow, sameRainbow, null);
            if (k === null) { k = firstDifference(L.ext, R.ext, sameWord, null); }
            if (k !== null) { return { on: false, flip: false, reason: 'flags', setting: k }; }
            var hasL = 'mirrorX' in L.vals, hasR = 'mirrorX' in R.vals;
            if (hasL === hasR && (!hasL || sameValue(L.vals.mirrorX, R.vals.mirrorX))) {
                return { on: true, flip: false, reason: 'same' };
            }
            // only mirrorX differs. A shader that reads it mirrors itself, so the copy is flipped.
            if ('mirrorX' in R.active) { return { on: true, flip: true, reason: 'mirrorX' }; }
            return { on: true, flip: false, reason: 'mirrorXUnused' };
        }

        // The frame number for this call. A frame at the same clock time as the last
        // one is the same frame again.
        function countFrame(f, again) {
            var same = again && f.frames > 0;
            f.shown = same ? f.frames - 1 : f.frames;
            if (!same) { f.frames += 1; }
            return f.shown;
        }

        function drawFin(f, c, again) {
            var builtins = Object.assign({}, c.builtins);
            builtins.frame = countFrame(f, again);

            var values = {}, eff = dict(), misfits = [];
            var name, v, i;

            // every setting the program reads, or that a sum is made of
            for (name in f.vals) {
                var type = f.active[name];
                if (type === undefined && !(name in f.inputs)) { continue; }
                v = f.vals[name];
                if (c.gliding && name in f.from) {
                    v = lerpValue(f.from[name], v, c.glide, f.types[name] === 'int');
                }
                var blend = c.ext;
                var info = f.rainbow[name];
                if (info !== undefined) {
                    if (c.boop > 0) {
                        var over = rainbowValue(info, c.epoch);
                        if (over !== null) { v = lerpValue(v, over, c.boop, false); }
                    }
                    blend = c.ext * (1 - c.boop);       // a boop wins over the suit colour
                }
                if (blend > 0 && f.ext[name] !== undefined) {
                    var colour = externalValue(f.ext[name]);
                    if (colour !== null) { v = lerpValue(v, colour, blend, false); }
                }
                if (type !== undefined) {
                    if (!fits(type, v, f.types[name], name in extras)) {
                        misfits.push(name);
                        continue;
                    }
                    if (v === f.vals[name] && typeof v !== 'number') { v = v.slice(); }     // the table keeps its own
                    put(values, name, v);
                }
                eff[name] = v;
            }

            // the song's tempo takes over a bpm setting
            var song = 'bpm' in eff ? c.music : null;
            if (song !== null) {
                eff.bpm = song.bpm;
                if (f.active.bpm !== undefined) { values.bpm = song.bpm; }
            }

            // the sums, from the values as they are shown in this frame
            for (i = 0; i < f.outputs.length; i++) {
                var out = f.outputs[i], rate = 1, ok = true;
                for (var j = 0; j < out.parts.length; j++) {
                    var part = out.parts[j];
                    if (!(part in eff) || typeof eff[part] !== 'number') {
                        ok = false;
                        break;
                    }
                    rate *= eff[part];
                }
                if (!ok) { continue; }
                if (out.kind === 'cycles') { rate = Math.abs(rate) > CYCLES_FLOOR ? 1 / rate : 0; }
                var last = out.name in f.sumAt ? f.sumAt[out.name] : startE;
                var sum = (out.name in f.sums ? f.sums[out.name] : 0) + rate * Math.max(0, E - last);
                f.sums[out.name] = sum;
                f.sumAt[out.name] = E;
                put(values, out.name, sum);
            }

            // and its place in the song takes over bpmPhase, so the beats land on the music
            if (song !== null && f.active.bpmPhase !== undefined) {
                f.sums.bpmPhase = c.beats * 60;
                f.sumAt.bpmPhase = E;
                values.bpmPhase = f.sums.bpmPhase;
            }

            // a setting named like a built-in is written after it on the suit, so it wins
            for (i = 0; i < BUILTIN_NAMES.length; i++) {
                if (hasOwn(values, BUILTIN_NAMES[i])) { delete builtins[BUILTIN_NAMES[i]]; }
            }

            f.eff = eff;
            f.misfits = misfits;
            f.drawn = true;
            return { draw: true, builtins: builtins, values: values };
        }

        function frame() {
            var size = renderSize(scale);
            if (!loaded) {
                return {
                    size: size,
                    mirror: decideMirror(),
                    fins: {
                        left: { draw: false, builtins: {}, values: {} },
                        right: { draw: false, builtins: {}, values: {} }
                    },
                    readEvents: false,
                    redraw: false
                };
            }
            var again = lastFrameE === E;
            lastFrameE = E;

            settleReading();
            var mirror = decideMirror();
            var gliding = glideStart !== null;
            var song = liveMusic();
            var c = {
                epoch: epoch0 + E,
                boop: boopBlend(),
                ext: extBlend(),
                gliding: gliding,
                glide: gliding ? ease(E - glideStart, glideDuration) : 0,
                music: song,
                beats: song !== null ? musicBeats(song, E) : 0,
                builtins: {
                    iTime: Math.fround(E - startE),
                    frame: 0,
                    iResolution: [size, size],
                    iBoop: 0,
                    iBoopTime: boop.started === null ? -1 : Math.fround(E - boop.started),
                    iFace: face,
                    iFacePrev: facePrev,
                    iFaceTime: Math.fround(E - faceAt),
                    iSensors: sensors.slice(),
                    iSystem: system.slice(),
                    iDate: suitDate()
                }
            };
            c.builtins.iBoop = Math.fround(c.boop);

            var left, right;
            if (mirror.on) {
                // the right fin is drawn and copied. The left one only counts its frames.
                right = drawFin(fins.right, c, again);
                countFrame(fins.left, again);
                fins.left.drawn = false;
                left = { draw: false, builtins: {}, values: {} };
            } else {
                left = drawFin(fins.left, c, again);
                right = drawFin(fins.right, c, again);
            }

            if (gliding && E - glideStart >= glideDuration) {
                glideStart = null;
                fins.left.from = dict();
                fins.right.from = dict();
            }

            // the engine reads the event pixel of the right fin on every other frame
            if (!again) { eventsFrame += 1; }
            var readEvents = usesEvents && scale === 1 && (again || eventsFrame % 2 === 0);

            return {
                size: size,
                mirror: mirror,
                fins: { left: left, right: right },
                // extras
                readEvents: readEvents,
                redraw: again
            };
        }

        // ---- a look inside, for a small "what the suit is sending" panel

        function plain(table, all) {
            var out = {};
            for (var name in table) {
                if (!all && name in extras) { continue; }
                var v = table[name];
                put(out, name, typeof v === 'number' ? v : v.slice());
            }
            return out;
        }

        function plainSums(f, all) {
            var out = {};
            for (var i = 0; i < f.outputs.length; i++) {
                var o = f.outputs[i];
                if (!(o.name in f.sums)) { continue; }
                var keep = all;
                for (var j = 0; j < o.parts.length && !keep; j++) {
                    if (!(o.parts[j] in extras)) { keep = true; }
                }
                if (keep) { put(out, o.name, f.sums[o.name]); }
            }
            return out;
        }

        // inspect({extras: true}) also lists the preview only settings and their sums
        function inspect(o) {
            var all = !!(o && o.extras);
            var L = fins.left, R = fins.right;
            var song = liveMusic();
            var beats = null;
            if (song !== null) {
                beats = musicBeats(song, E);
            } else if ('bpmPhase' in R.sums) {
                beats = R.sums.bpmPhase / 60;
            }
            var misfits = R.misfits.slice();
            if (L.drawn) {
                for (var i = 0; i < L.misfits.length; i++) {
                    if (misfits.indexOf(L.misfits[i]) < 0) { misfits.push(L.misfits[i]); }
                }
            }
            return {
                time: loaded ? Math.fround(E - startE) : 0,
                frame: R.shown,
                boop: Math.fround(boopBlend()),
                boopTime: boop.started === null ? -1 : Math.fround(E - boop.started),
                sums: { left: plainSums(L, all), right: plainSums(R, all) },
                effective: plain(R.eff, all),
                beats: beats,
                // extras
                effectiveLeft: L.drawn ? plain(L.eff, all) : null,
                misfits: misfits
            };
        }

        return {
            clock: clock,
            load: load,
            relink: relink,
            restart: restart,
            setValue: setValue,
            setExtra: setExtra,
            resetValues: resetValues,
            press: function () { setBoop(true); },
            release: function () { setBoop(false); },
            setFace: setFace,
            setSensors: setSensors,
            setSystem: setSystem,
            setDate: setDate,
            setExternalColor: setExternalColor,
            setMusicClock: setMusicClock,
            setRenderScale: setRenderScale,
            frame: frame,
            inspect: inspect,
            // extras
            getValue: getValue,
            clearExtras: clearExtras,
            forgetSums: forgetSums,
            resetBoop: resetBoop,
            setMirrorMode: setMirrorMode,
            setGlideSeconds: setGlideSeconds,
            renderScale: function () { return scale; },
            renderSize: function () { return renderSize(scale); }
        };
    }

    SM.suitState = {
        create: create,
        // extras
        parseSumName: parseSumName,
        sumRequests: sumRequests,
        renderSize: renderSize,
        fits: fits,
        mirrorReasons: ['same', 'mirrorX', 'mirrorXUnused', 'off', 'empty', 'values', 'glide', 'flags']
    };

    if (typeof module !== 'undefined' && module.exports) { module.exports = SM.suitState; }
})(typeof window !== 'undefined' ? window : globalThis);
