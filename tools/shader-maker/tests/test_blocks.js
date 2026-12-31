// Tests for js/kit.js and js/blocks.js: the GLSL helpers, and every kind of
// layer with the code the tool writes for it.
//
//     node tests/test_blocks.js
//
// Every chunk a layer can print is put in a complete fragment program and
// handed to glslangValidator, so that has to be installed (brew install
// glslang, or apt install glslang-tools). Set SM_SKIP_GLSLANG=1 to run the
// rest without it.
//
// There is no GPU in here. To know what the code draws, a small GLSL runner
// further down runs the same programs in Node, one spot of the fin at a time.
'use strict';

var assert = require('assert');
var child = require('child_process');
var fs = require('fs');
var path = require('path');

var JS_DIR = path.join(__dirname, '..', 'js');
var SM = require(path.join(JS_DIR, 'core.js'));
var kit = require(path.join(JS_DIR, 'kit.js'));
var blocks = require(path.join(JS_DIR, 'blocks.js'));
var util = SM.util;

// ---- counting

var total = 0;
var failures = 0;
var current = null;

function check(ok, message) {
    total++;
    current.count++;
    if (!ok) { current.bad.push(typeof message === 'function' ? message() : String(message)); }
    return !!ok;
}

function same(actual, expected, what) {
    var ok = true;
    try { assert.deepStrictEqual(actual, expected); } catch (e) { ok = false; }
    return check(ok, function () {
        return (typeof what === 'function' ? what() : what) +
            '\n  expected ' + JSON.stringify(expected) + '\n  got      ' + JSON.stringify(actual);
    });
}

function report() {
    failures += current.bad.length;
    console.log((current.bad.length ? 'FAIL ' : 'ok   ') + current.name + ' (' + current.count + ' checks)');
    current.bad.slice(0, 12).forEach(function (m) { console.log('     ' + m.split('\n').join('\n     ')); });
    if (current.bad.length > 12) { console.log('     and ' + (current.bad.length - 12) + ' more like these'); }
}

function group(name, fn) {
    current = { name: name, count: 0, bad: [] };
    try { fn(); } catch (e) { check(false, 'stopped by ' + (e && e.stack ? e.stack : e)); }
    report();
}

// ---- small helpers

function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
function pad(text, column) { while (text.length < column) { text += ' '; } return text; }
function addNew(list, items) { (items || []).forEach(function (x) { if (list.indexOf(x) < 0) { list.push(x); } }); }
function near(a, b, tolerance) { return Math.abs(a - b) <= (tolerance === undefined ? 1e-9 : tolerance); }

// the em dash, the en dash and their look alikes, as escapes so that this file holds none
var DASHES = /[\u2012\u2013\u2014\u2015]/;

// true for a piece of text a person reads: not empty, tidy, and without the punctuation the house rules ban
function cleanWords(text) {
    return typeof text === 'string' && text.length > 0 && text === text.trim() && text.indexOf('  ') < 0 &&
        !DASHES.test(text) && text.indexOf(';') < 0;
}

function withoutComments(text) { return text.replace(/\/\/[^\n]*/g, ''); }

function identifiers(text) {
    var found = {};
    (withoutComments(text).match(/[A-Za-z_][A-Za-z0-9_]*/g) || []).forEach(function (id) { found[id] = true; });
    return found;
}

// ids and everything they lean on, in the order of the catalogue
function closure(ids, depsOf, catalogue) {
    var want = {};
    function add(id) {
        if (want[id]) { return; }
        want[id] = true;
        depsOf(id).forEach(add);
    }
    ids.forEach(add);
    return Object.keys(catalogue).filter(function (id) { return want[id]; });
}

function kitClosure(ids) { return closure(ids, function (id) { return kit.functions[id].deps; }, kit.functions); }
function signalClosure(ids) { return closure(ids, function (id) { return kit.signals[id].deps.signals; }, kit.signals); }

// ---- what the layers and the helpers should be, written out by hand

var SHAPES = ['circle', 'hexagon', 'triangle', 'square', 'star', 'heart', 'bar', 'arc'];
var PATTERNS = ['rings', 'shockwave', 'hexgrid', 'sweep', 'spectrum', 'sparks', 'backdrop', 'picture'];
var KIND_ORDER = SHAPES.concat(PATTERNS, ['trails', 'code']);

var DRIVER_ORDER = ['bass', 'mids', 'highs', 'level', 'beat', 'boop', 'kick', 'sway', 'spin'];
var PLAIN = DRIVER_ORDER.slice(0, 8);
var ANGLE = DRIVER_ORDER.slice();

var GROUP_OF = { filled: 'style', outline: 'style', over: 'blend', cut: 'blend', twinkle: 'drive', wave: 'drive', sound: 'drive' };
// a group that always has one of its flags ticked
var NEEDS_A_CHOICE = { style: true, blend: false, drive: true };

var SHAPE_FLAGS = 'filled outline glow around rainbow over cut';
var SHAPE_PARAMS = [['size', PLAIN], ['bright', PLAIN], ['turn', ANGLE], ['away', PLAIN], ['orbit', ANGLE]];
var AT = 'vec2 at = vec2(0.0, 0.0)';
var SHAPE_LIGHT = 'col += mainColor * bright * (fill(d, aa) + 0.6 * glow(d, glowSize));';
var TURNED = 'vec2 p = rot2D(uv - at, TAU * turn);';

// line: the words a new layer starts with. knobs: its numbers, in print order.
// code: the lines the tool writes under them. A file that holds one of these
// blocks is "the tool's own" only while the tool still prints the same code,
// so changing a line here turns every such layer in every saved file into a
// hand written one. Do that on purpose or not at all.
var EXPECT = {
    circle: {
        family: 'shape', flags: SHAPE_FLAGS, line: 'circle outline glow colour:mainColor',
        params: [['size', PLAIN], ['bright', PLAIN], ['away', PLAIN], ['orbit', ANGLE]],
        knobs: [AT, 'float size = 0.2', 'float thickness = 0.025', 'float glowSize = 0.04', 'float bright = 1.0'],
        code: ['vec2 p = uv - at;', 'float d = outline(length(p) - size, thickness);', SHAPE_LIGHT]
    },
    hexagon: {
        family: 'shape', flags: SHAPE_FLAGS, line: 'hexagon outline glow colour:mainColor', params: SHAPE_PARAMS,
        knobs: [AT, 'float size = 0.2', 'float thickness = 0.025', 'float glowSize = 0.04', 'float bright = 1.0', 'float turn = 0.0'],
        code: [TURNED, 'float d = outline(sdHexagon(p, size), thickness);', SHAPE_LIGHT]
    },
    triangle: {
        family: 'shape', flags: SHAPE_FLAGS, line: 'triangle outline glow colour:mainColor', params: SHAPE_PARAMS,
        knobs: [AT, 'float size = 0.15', 'float thickness = 0.025', 'float glowSize = 0.04', 'float bright = 1.0', 'float turn = 0.0'],
        code: [TURNED, 'float d = outline(sdTriangle(p, size), thickness);', SHAPE_LIGHT]
    },
    square: {
        family: 'shape', flags: SHAPE_FLAGS, line: 'square outline glow colour:mainColor', params: SHAPE_PARAMS,
        knobs: [AT, 'float size = 0.15', 'float corner = 0.0', 'float thickness = 0.025', 'float glowSize = 0.04', 'float bright = 1.0',
            'float turn = 0.0'],
        code: [TURNED, 'float d = outline(sdBox(p, vec2(size), corner * size), thickness);', SHAPE_LIGHT]
    },
    star: {
        family: 'shape', flags: SHAPE_FLAGS, line: 'star filled glow colour:mainColor', params: SHAPE_PARAMS,
        knobs: [AT, 'float size = 0.22', 'int points = 5', 'float inner = 0.45', 'float glowSize = 0.04', 'float bright = 1.0',
            'float turn = 0.0'],
        code: [TURNED, 'float d = sdStar(p, size, points, inner);', SHAPE_LIGHT]
    },
    heart: {
        family: 'shape', flags: SHAPE_FLAGS, line: 'heart filled glow colour:mainColor', params: SHAPE_PARAMS,
        knobs: [AT, 'float size = 0.18', 'float glowSize = 0.04', 'float bright = 1.0', 'float turn = 0.0'],
        code: [TURNED, 'float d = sdHeart(p, size);', SHAPE_LIGHT]
    },
    bar: {
        family: 'shape', flags: SHAPE_FLAGS, line: 'bar filled glow colour:mainColor', params: SHAPE_PARAMS,
        knobs: [AT, 'float size = 0.25', 'float width = 0.03', 'float glowSize = 0.04', 'float bright = 1.0', 'float turn = 0.0'],
        code: [TURNED, 'float d = sdBar(p, size, width);', SHAPE_LIGHT]
    },
    arc: {
        family: 'shape', flags: 'glow around rainbow over cut', line: 'arc glow colour:mainColor', params: SHAPE_PARAMS,
        knobs: [AT, 'float size = 0.3', 'float opening = 0.25', 'float thickness = 0.025', 'float glowSize = 0.04', 'float bright = 1.0',
            'float turn = 0.0'],
        code: [TURNED, 'float d = sdArc(p, size, opening, thickness);', SHAPE_LIGHT]
    },
    rings: {
        family: 'pattern', flags: 'hex inward glow rainbow over cut', line: 'rings glow colour:mainColor',
        params: [['bright', PLAIN], ['thickness', PLAIN]],
        knobs: ['float spacing = 0.12', 'float speed = 0.15', 'float thickness = 0.012', 'float fade = 0.6', 'float glowSize = 0.02',
            'float bright = 0.8'],
        code: [
            'float d = outline(mod(r - (speed * iTime), spacing) - 0.5 * spacing, thickness);',
            'float dim = 1.0 - fade * 2.0 * r;',
            'col += mainColor * bright * dim * (fill(d, aa) + 0.6 * glow(d, glowSize));'
        ]
    },
    shockwave: {
        family: 'pattern', flags: 'hex flash rainbow over cut', line: 'shockwave colour:mainColor', params: [],
        knobs: ['float speed = 0.8', 'float thickness = 0.02', 'float bright = 1.0'],
        code: ['float d = outline(r - speed * bt, thickness);', 'col += mainColor * bright * fill(d, aa);']
    },
    hexgrid: {
        family: 'pattern', flags: 'lines cells twinkle wave sound over cut', line: 'hexgrid lines cells twinkle colour:mainColor',
        params: [['bright', PLAIN]],
        knobs: ['float cells = 9.0', 'float line = 0.06', 'float speed = 0.5', 'float amount = 0.5', 'float bright = 0.8'],
        code: [
            'vec3 h = hexCell(uv * cells);',
            'float edge = fill(h.z - 0.5 * line, aa * cells);',
            'float wave = abs(fract(hash21(h.xy) + (speed * iTime)) * 2.0 - 1.0);',
            'float lit = clamp((wave + amount - 1.0) * 4.0, 0.0, 1.0) * (1.0 - edge);',
            'col += mainColor * bright * (edge + 0.6 * lit);'
        ]
    },
    sweep: {
        family: 'pattern', flags: 'glow over cut', line: 'sweep glow colour:mainColor', params: [['bright', PLAIN]],
        knobs: ['float turnSpeed = 0.25', 'float tail = 0.35', 'float inner = 0.05', 'float outer = 0.48', 'float glowSize = 0.02',
            'float bright = 0.9'],
        code: [
            'vec2 p = rot2D(uv, TAU * (turnSpeed * iTime));',
            'float d = length(vec2(p.x, p.y - clamp(p.y, inner, outer)));',
            'float behind = fract(atan(turnSpeed < 0.0 ? -p.x : p.x, p.y) / TAU);',
            'float beam = exp(-4.0 * behind / tail) * fill(max(inner - r, r - outer), aa);',
            'col += mainColor * bright * (max(beam, fill(d - aa, aa)) + 0.6 * glow(d, glowSize));'
        ]
    },
    spectrum: {
        family: 'pattern', flags: 'mirror rainbow over cut', line: 'spectrum mirror colour:mainColor',
        params: [['radius', PLAIN], ['bright', PLAIN], ['turn', ANGLE]],
        knobs: ['int bars = 48', 'float radius = 0.22', 'float height = 0.2', 'float gap = 0.35', 'float bright = 1.0', 'float turn = 0.0'],
        code: [
            'vec2 p = rot2D(uv, TAU * turn);',
            'float m = soundBars(p, bars, radius, height * audioReact, gap, true, aa);',
            'col += mainColor * bright * m;'
        ]
    },
    sparks: {
        family: 'pattern', flags: 'rainbow over cut', line: 'sparks colour:mainColor', params: [['bright', PLAIN]],
        knobs: ['int amount = 40', 'float size = 0.012', 'float speed = 0.08', 'float twinkle = 1.5', 'float bright = 1.0'],
        code: ['float m = sparks(uv, amount, size, (speed * iTime), (twinkle * iTime));', 'col += mainColor * bright * m;']
    },
    backdrop: {
        family: 'pattern', flags: '', line: 'backdrop', params: [['bright', PLAIN]],
        knobs: ['vec3 colour = vec3(0.02, 0.05, 0.12)', 'float centre = 0.6', 'float bright = 1.0'],
        code: ['col += colour * bright * (1.0 + centre * (1.0 - smoothstep(0.0, 0.5, r)));']
    },
    picture: {
        family: 'pattern', flags: 'tint over cut', line: 'picture over image:uPicture',
        params: [['size', PLAIN], ['bright', PLAIN], ['turn', ANGLE]],
        knobs: [AT, 'float size = 0.25', 'float turn = 0.0', 'float bright = 1.0'],
        code: [TURNED, 'vec4 pic = picture(uPicture, p, size);', 'col = mix(col, pic.rgb * bright, pic.a);']
    },
    trails: {
        family: 'effect', flags: '', line: 'trails', params: [],
        knobs: ['float keep = 0.9', 'float zoom = 1.02', 'float twist = 0.0'],
        code: [
            'vec2 q = rot2D(uv, TAU * twist) / zoom;',
            'vec3 old = texture(prevFrame, clamp(q + 0.5, 0.0, 1.0)).rgb;',
            'col = max(col, old * keep - 0.004);'
        ]
    },
    code: {
        family: 'code', flags: '', line: 'code', params: [],
        knobs: ['float amount = 0.5'],
        code: ['col += vec3(amount) * fill(r - 0.1, aa);']
    }
};

// how far a slider goes, for the ones that must not change
var SHAPE_RANGES = {
    count: [2, 24], away: [0, 0.5], orbit: [0, 1], size: [0.01, 0.6], thickness: [0.002, 0.2], glowSize: [0.005, 0.3],
    bright: [0, 3], turn: [0, 1]
};
var RANGES = {
    square: { corner: [0, 1] },
    star: { points: [2, 12], inner: [0.1, 0.95] },
    bar: { width: [0.005, 0.3] },
    arc: { opening: [0.02, 1] },
    rings: { spacing: [0.03, 0.5], speed: [0, 1.5], fade: [0, 1] },
    shockwave: { speed: [0.1, 3], flash: [0, 1.5] },
    hexgrid: { cells: [3, 30], line: [0.01, 0.4], amount: [0, 1] },
    sweep: { turnSpeed: [-2, 2], tail: [0.02, 1] },
    spectrum: { bars: [8, 128], radius: [0.05, 0.45], height: [0.02, 0.4], gap: [0, 0.9] },
    sparks: { amount: [5, 200], size: [0.003, 0.05], speed: [0, 0.6] },
    backdrop: { centre: [0, 2] },
    trails: { keep: [0, 0.99], zoom: [0.9, 1.1], twist: [-0.05, 0.05] }
};
// where the amount of a new follow starts, how far it goes either way, and its step
var FOLLOW_START = {
    size: [0.08, 0.5, 0.005], bright: [0.8, 3, 0.05], turn: [0.05, 1, 0.005], away: [0.08, 0.5, 0.005], orbit: [0.05, 1, 0.005],
    thickness: [0.02, 0.2, 0.001], radius: [0.05, 0.5, 0.005]
};
// the numbers that only show with a flag ticked
var HIDDEN_DEFAULTS = { count: 6, away: 0.25, orbit: 0, flash: 0.35 };
// the numbers that multiply time
var RATE = { rings: ['speed'], hexgrid: ['speed'], sweep: ['turnSpeed'], sparks: ['speed', 'twinkle'] };
// the dot a person drags for a number
var HANDLES = {
    shape: { at: 'move', away: 'distance', size: 'radius', turn: 'angle' },
    sweep: { inner: 'radius', outer: 'radius' },
    spectrum: { radius: 'radius', turn: 'angle' },
    picture: { at: 'move', size: 'radius', turn: 'angle' }
};

var SIGNAL_LINES = [
    ['beats', 'float beats = bpmPhase / 60.0;                 // goes up by 1 on every beat'],
    ['beat', 'float beat = beatPulse(beats);                 // 1 on every beat, then fades'],
    ['bass', 'float bass = loud(45.0, 150.0) * audioReact;   // the low sounds'],
    ['mids', 'float mids = loud(150.0, 800.0) * audioReact;  // the middle sounds'],
    ['highs', 'float highs = loud(800.0, AUDIO_TOP_HZ) * audioReact;   // the high sounds'],
    ['level', 'float level = loud(45.0, AUDIO_TOP_HZ) * audioReact;    // all the sound'],
    ['bt', 'float bt = (iBoopTime > 0.0 && iBoopTime < iTime) ? iBoopTime : 100.0;   // s since the boop, an old boop does not count'],
    ['kick', 'float kick = exp(-bt * 4.0);                   // 1 right when booped, then fades']
];

var DRIVER_WORDS = {
    bass: 'the low sounds', mids: 'the middle sounds', highs: 'the high sounds', level: 'all the sound', beat: 'every beat',
    boop: 'while booped', kick: 'a kick when booped', sway: 'sways back and forth', spin: 'keeps turning'
};

var STANDARD_SUIT = {
    mainColor: {
        name: 'mainColor', perFin: false, type: 'vec3', value: [0.0, 0.35, 1.0], min: 0.0, max: 1.0, step: 0.01,
        rainbow: true, externalColor: true
    },
    accentColor: {
        name: 'accentColor', perFin: false, type: 'vec3', value: [1.0, 0.2, 0.6], min: 0.0, max: 1.0, step: 0.01,
        rainbow: true, externalColorAnalogous: true
    },
    bpm: { name: 'bpm', perFin: false, type: 'float', value: 120.0, min: 40.0, max: 220.0, step: 1.0 },
    audioReact: { name: 'audioReact', perFin: false, type: 'float', value: 1.0, min: 0.0, max: 2.0, step: 0.05 }
};

var KIT_LISTED = ['AUDIO_TOP_HZ', 'rot2D', 'fill', 'outline', 'glow', 'hue', 'around', 'sdHexagon', 'sdTriangle', 'sdBox', 'sdStar',
    'sdHeart', 'sdBar', 'sdArc', 'hash21', 'noise21', 'loud', 'beatPulse', 'hexCell'];

var HELPER_SHAPES = [
    'vec2 rot2D(vec2 p, float a)', 'float fill(float d, float aa)', 'float outline(float d, float width)', 'float glow(float d, float size)',
    'vec3 hue(float t)', 'vec2 around(vec2 p, int n, int i)', 'float sdHexagon(vec2 p, float r)', 'float sdTriangle(vec2 p, float r)',
    'float sdBox(vec2 p, vec2 halfSize, float corner)', 'float sdStar(vec2 p, float r, int n, float inner)', 'float sdHeart(vec2 p, float r)',
    'float sdBar(vec2 p, float len, float width)', 'float sdArc(vec2 p, float r, float part, float width)', 'float hash21(vec2 p)',
    'float noise21(vec2 p)', 'float loud(float lowHz, float highHz)', 'float beatPulse(float beats)', 'vec3 hexCell(vec2 p)',
    'vec4 picture(sampler2D image, vec2 p, float size)', 'float sparks(vec2 p, int amount, float size, float drift, float blink)',
    'float soundBars(vec2 p, int n, float radius, float height, float gap, bool mirror, float aa)'
];

// the four lines main() starts with and the ones it ends with
var PRELUDE = [
    '    vec2 res = iResolution.xy;',
    '    vec2 uv = (v_fragCoord - 0.5 * res) / res.y;   // centre = 0, edge of the round screen = 0.5',
    '    float r = length(uv);',
    '    float aa = 1.5 / res.y;'
];
var FINISH = [
    '    // ---- finish',
    '    col *= smoothstep(0.5, 0.49, r);               // round screen edge',
    '    fragColor = vec4(col, 1.0);'
];

// one layer, as it stands in a saved file
var SPEC_EXAMPLE = [
    '    // ---- ring: hexagon outline that keeps turning',
    '    // @layer hexagon outline glow colour:mainColor turn=spin turnSpeed:spinSpeed',
    '    {',
    '        const vec2 at = vec2(0.0, 0.0);   // where its centre sits',
    '        const float size = 0.31;          // centre to flat side',
    '        const float thickness = 0.025;    // line width',
    '        const float glowSize = 0.04;      // how far the glow reaches',
    '        const float bright = 1.0;         // brightness',
    '        const float turn = 0.0;           // angle, 1.0 is a full turn',
    '        vec2 p = rot2D(uv - at, TAU * (turn + spinSpeedPhase));',
    '        float d = outline(sdHexagon(p, size), thickness);',
    '        col += mainColor * bright * (fill(d, aa) + 0.6 * glow(d, glowSize));',
    '    }'
].join('\n');

// ---- readers of their own, so the tool's text is not checked with the tool

var FLOAT = '-?\\d+\\.\\d*';
var LITERALS = {
    'float': new RegExp('^' + FLOAT + '$'),
    'int': /^-?\d+$/,
    'bool': /^(?:true|false)$/,
    'vec2': new RegExp('^vec2\\(' + FLOAT + ', ' + FLOAT + '\\)$'),
    'vec3': new RegExp('^vec3\\(' + FLOAT + ', ' + FLOAT + ', ' + FLOAT + '\\)$')
};
var KNOB_LINE = /^const (float|int|bool|vec2|vec3) ([A-Za-z][A-Za-z0-9]*) = (.+?);(?: +\/\/ (.*))?$/;

// one line of a block without its indent -> the knob it declares, or null
function readKnobLine(text) {
    var m = KNOB_LINE.exec(text);
    if (!m || !LITERALS[m[1]].test(m[3])) { return null; }
    return {
        type: m[1], name: m[2], literal: m[3], help: m[4] === undefined ? '' : m[4],
        decl: text.slice(0, text.indexOf(';') + 1), text: text
    };
}

// a printed chunk -> its lines, the knobs at its top and the lines after them
function readChunk(chunk) {
    var lines = chunk.split('\n');
    var body = lines.slice(3, -1);
    var knobs = [];
    var i = 0;
    for (; i < body.length; i++) {
        var k = body[i].slice(0, 8) === '        ' ? readKnobLine(body[i].slice(8)) : null;
        if (!k) { break; }
        knobs.push(k);
    }
    return { lines: lines, body: body, knobs: knobs, code: body.slice(i) };
}

// ---- a complete fragment program around one or more chunks, the way a
// tool-made file is laid out. Only what needs() asks for is declared, so a
// chunk that uses something it did not ask for does not compile.

function mergedNeeds(layers) {
    var need = { kit: [], signals: [], builtins: [], suit: [], sampler: [], sums: [] };
    var types = {};
    layers.forEach(function (l) {
        var n = blocks.kinds[l.spec.kind].needs(l.spec);
        Object.keys(need).forEach(function (k) { addNew(need[k], n[k]); });
        blocks.allKnobs(l.spec).forEach(function (k) { if (k.bound) { types[k.bound] = k.type; } });
    });
    return { need: need, types: types };
}

function fileHead(need, types) {
    var out = ['#version 300 es', 'precision highp float;', '', '// ---- inputs from the suit', 'uniform vec2 iResolution;'];
    Object.keys(SM.engine.builtins).forEach(function (name) {
        if (name !== 'iResolution' && need.builtins.indexOf(name) >= 0) {
            out.push('uniform ' + SM.engine.builtins[name].type + ' ' + name + ';');
        }
    });
    need.sampler.forEach(function (name) { out.push('uniform sampler2D ' + name + ';'); });
    out.push('', '// ---- suit sliders (their values live in config.yaml)');
    need.suit.forEach(function (name) {
        // bpm lives in the config entry only, the file reads bpmPhase
        if (name === 'bpm') { return; }
        var type = own(STANDARD_SUIT, name) ? STANDARD_SUIT[name].type : types[name];
        if (!type) { throw new Error('no type known for the suit slider ' + name); }
        out.push('uniform ' + type + ' ' + name + ';');
    });
    need.sums.forEach(function (name) { out.push('uniform float ' + name + ';'); });
    out.push('', 'in vec2 v_fragCoord;', 'out vec4 fragColor;', '', 'const float TAU = 6.28318530718;', '', '// ---- kit');
    return out;
}

// layers: [{spec, chunk}]
function assemble(layers) {
    var merged = mergedNeeds(layers);
    var need = merged.need;
    var signalIds = signalClosure(need.signals);
    var wanted = need.kit.slice();
    signalIds.forEach(function (id) { addNew(wanted, kit.signals[id].deps.kit); });
    var out = fileHead(need, merged.types);
    kitClosure(wanted).forEach(function (id) { out.push(kit.functions[id].text, ''); });
    out.push('void main() {');
    out = out.concat(PRELUDE);
    out.push('', '    // ---- signals');
    signalIds.forEach(function (id) { out.push('    ' + kit.signals[id].line); });
    out.push('', '    // ---- background', '    vec3 col = vec3(0.0);');
    layers.forEach(function (l) { out.push('', l.chunk); });
    out.push('');
    out = out.concat(FINISH);
    out.push('}', '');
    return out.join('\n');
}

// The preview form of a file: every knob of every layer
// becomes a uniform on the same line, and (knob * iTime) becomes a sum.
function previewTwin(text) {
    var lines = text.split('\n');
    var decls = [];
    var layer = -1;
    for (var i = 0; i < lines.length; i++) {
        if (!/^ {4}\/\/ @layer /.test(lines[i])) { continue; }
        layer++;
        var names = [];
        var j = i + 2;
        for (; j < lines.length; j++) {
            var k = lines[j].slice(0, 8) === '        ' ? readKnobLine(lines[j].slice(8)) : null;
            if (!k) { break; }
            var uniform = 'smk' + layer + cap(k.name);
            lines[j] = '        ' + k.type + ' ' + k.name + ' = ' + uniform + ';';
            decls.push('uniform ' + k.type + ' ' + uniform + ';');
            names.push(k.name);
        }
        for (; j < lines.length && lines[j] !== '    }'; j++) {
            for (var n = 0; n < names.length; n++) {
                var idiom = '(' + names[n] + ' * iTime)';
                if (lines[j].indexOf(idiom) < 0) { continue; }
                var sum = 'smk' + layer + cap(names[n]) + 'Phase';
                lines[j] = lines[j].split(idiom).join(sum);
                addNew(decls, ['uniform float ' + sum + ';']);
            }
        }
        i = j;
    }
    lines[1] += ' ' + decls.join(' ');
    return lines.join('\n');
}

// the helpers alone, with an empty picture
function kitProgram(ids, signalIds) {
    var need = { kit: [], signals: [], builtins: [], suit: [], sampler: [], sums: [] };
    signalIds = signalClosure(signalIds || []);
    var wanted = ids.slice();
    signalIds.forEach(function (id) {
        var deps = kit.signals[id].deps;
        addNew(wanted, deps.kit);
        addNew(need.builtins, deps.builtins);
        addNew(need.suit, deps.suit);
        addNew(need.sampler, deps.sampler);
        addNew(need.sums, deps.sums);
    });
    var all = kitClosure(wanted);
    all.forEach(function (id) {
        addNew(need.builtins, kit.functions[id].builtins);
        addNew(need.sampler, kit.functions[id].uses.sampler);
        addNew(need.suit, kit.functions[id].uses.suit);
    });
    var out = fileHead(need, {});
    all.forEach(function (id) { out.push(kit.functions[id].text, ''); });
    out.push('void main() {');
    out = out.concat(PRELUDE);
    out.push('', '    // ---- signals');
    signalIds.forEach(function (id) { out.push('    ' + kit.signals[id].line); });
    out.push('', '    // ---- background', '    vec3 col = vec3(0.0);', '');
    out = out.concat(FINISH);
    out.push('}', '');
    return out.join('\n');
}

// ---- a small GLSL runner. It knows just enough of the language to run the
// helpers and the layers of this tool, so the checks further down can ask
// which colour a file gives at one spot of the fin. The compiler has the last
// word on what is valid GLSL, this only says what valid code draws.

var GL_TYPES = { 'void': 1, 'float': 1, 'int': 1, 'bool': 1, 'vec2': 1, 'vec3': 1, 'vec4': 1, 'mat2': 1, 'sampler2D': 1 };
var GL_TOKEN = /\s+|\/\/[^\n]*|#[^\n]*|(\d+\.\d*|\.\d+|\d+)|([A-Za-z_]\w*)|(\+\+|--|[-+*\/]=|[<>=!]=|&&|\|\||[-+*\/<>=!?:.,;(){}])/y;
var GL_PARTS = { x: 0, y: 1, z: 2, w: 3, r: 0, g: 1, b: 2, a: 3 };
// what fwidth() answers: how much a picture coordinate changes from one pixel to the next
var GL_PIXEL = 0.003;

function glTokens(text) {
    var out = [];
    var pos = 0;
    while (pos < text.length) {
        GL_TOKEN.lastIndex = pos;
        var m = GL_TOKEN.exec(text);
        if (!m) { throw new Error('GLSL this test can not read: ' + text.slice(pos, pos + 40)); }
        pos = GL_TOKEN.lastIndex;
        if (m[1] !== undefined) { out.push({ num: Number(m[1]) }); }
        else if (m[2] !== undefined) { out.push({ id: m[2] }); }
        else if (m[3] !== undefined) { out.push({ op: m[3] }); }
    }
    return out;
}

// text of a program -> { functions: { name: { params, body } }, globals: [[name, value]] }
function glParse(text) {
    var toks = glTokens(text);
    var i = 0;

    function fail(what) {
        throw new Error('GLSL this test can not read, ' + what + ' at: ' +
            toks.slice(i, i + 8).map(function (t) { return t.id || t.op || String(t.num); }).join(' '));
    }
    function isOp(v) { return i < toks.length && toks[i].op === v; }
    function isId(v) { return i < toks.length && toks[i].id === v; }
    function op(v) { if (!isOp(v)) { fail('no ' + v); } i++; }
    function maybe(v) { if (isOp(v)) { i++; return true; } return false; }
    function word() { if (i >= toks.length || toks[i].id === undefined) { fail('no name'); } return toks[i++].id; }
    function isType() { return i < toks.length && toks[i].id !== undefined && own(GL_TYPES, toks[i].id); }

    function primary() {
        var t = toks[i];
        if (!t) { fail('the end'); }
        if (t.num !== undefined) { i++; return ['num', t.num]; }
        if (maybe('(')) { var inner = expr(); op(')'); return inner; }
        var name = word();
        if (name === 'true' || name === 'false') { return ['num', name === 'true']; }
        if (!maybe('(')) { return ['id', name]; }
        var args = [];
        while (!maybe(')')) { args.push(expr()); if (!isOp(')')) { op(','); } }
        return ['call', name, args];
    }
    function postfix() {
        var e = primary();
        for (;;) {
            if (maybe('.')) { e = ['dot', e, word()]; }
            else if (maybe('++')) { e = ['step', e, 1]; }
            else if (maybe('--')) { e = ['step', e, -1]; }
            else { return e; }
        }
    }
    function unary() {
        if (maybe('-')) { return ['neg', unary()]; }
        if (maybe('!')) { return ['not', unary()]; }
        if (maybe('+')) { return unary(); }
        return postfix();
    }
    // a run of the given signs, the tighter binding level is next()
    function level(next, signs) {
        return function () {
            var e = next();
            for (;;) {
                var t = toks[i];
                if (!t || t.op === undefined || signs.indexOf(t.op) < 0) { return e; }
                i++;
                e = ['bin', t.op, e, next()];
            }
        };
    }
    var either = level(level(level(level(level(level(unary, ['*', '/']), ['+', '-']), ['<', '>', '<=', '>=']), ['==', '!=']), ['&&']), ['||']);
    function expr() {
        var e = either();
        if (maybe('?')) { var yes = expr(); op(':'); return ['pick', e, yes, expr()]; }
        var t = toks[i];
        if (t && t.op !== undefined && ['=', '+=', '-=', '*=', '/='].indexOf(t.op) >= 0) { i++; return ['set', t.op, e, expr()]; }
        return e;
    }
    function statement() {
        if (maybe('{')) {
            var list = [];
            while (!maybe('}')) { list.push(statement()); }
            return ['block', list];
        }
        if (isId('if')) {
            i++;
            op('(');
            var test = expr();
            op(')');
            var yes = statement();
            var no = null;
            if (isId('else')) { i++; no = statement(); }
            return ['if', test, yes, no];
        }
        if (isId('for')) {
            i++;
            op('(');
            var first = statement();
            var goOn = expr();
            op(';');
            var after = expr();
            op(')');
            return ['for', first, goOn, after, statement()];
        }
        if (isId('return')) { i++; var value = isOp(';') ? null : expr(); op(';'); return ['return', value]; }
        if (isId('break')) { i++; op(';'); return ['break']; }
        if (isId('const')) { i++; }
        if (isType()) {
            i++;
            var names = [];
            do { var name = word(); names.push([name, maybe('=') ? expr() : null]); } while (maybe(','));
            op(';');
            return ['decl', names];
        }
        var e = expr();
        op(';');
        return ['expr', e];
    }

    var program = { functions: {}, globals: [] };
    while (i < toks.length) {
        if (isId('precision') || isId('uniform') || isId('in') || isId('out')) {
            while (!maybe(';')) { if (i >= toks.length) { fail('the end'); } i++; }
            continue;
        }
        if (isId('const')) { i++; }
        if (!isType()) { fail('no declaration'); }
        i++;
        var id = word();
        if (maybe('(')) {
            var params = [];
            while (!maybe(')')) {
                if (!isType()) { fail('no type'); }
                i++;
                params.push(word());
                if (!isOp(')')) { op(','); }
            }
            program.functions[id] = { params: params, body: statement() };
        } else {
            op('=');
            program.globals.push([id, expr()]);
            op(';');
        }
    }
    return program;
}

function glCopy(v) { return Array.isArray(v) ? v.slice() : v; }

// f for numbers -> f for numbers and vectors, part by part
function glEach(f) {
    return function (a, b) {
        var va = Array.isArray(a);
        var vb = Array.isArray(b);
        if (va && vb) {
            if (a.length !== b.length) { throw new Error('GLSL mixes vectors of two sizes'); }
            return a.map(function (x, n) { return f(x, b[n]); });
        }
        if (va) { return a.map(function (x) { return f(x, b); }); }
        if (vb) { return b.map(function (x) { return f(a, x); }); }
        return f(a, b);
    };
}

function glVec(n) {
    return function () {
        var parts = [];
        for (var a = 0; a < arguments.length; a++) { parts = parts.concat(arguments[a]); }
        if (parts.length === 1) { while (parts.length < n) { parts.push(parts[0]); } }
        if (parts.length !== n) { throw new Error('GLSL builds a vec' + n + ' from ' + parts.length + ' numbers'); }
        return parts;
    };
}

var glAdd = glEach(function (x, y) { return x + y; });
var glSub = glEach(function (x, y) { return x - y; });
var glMul = glEach(function (x, y) { return x * y; });
var glDiv = glEach(function (x, y) { return x / y; });
var glMin = glEach(function (x, y) { return Math.min(x, y); });
var glMax = glEach(function (x, y) { return Math.max(x, y); });

var GL = {
    abs: glEach(Math.abs), sign: glEach(Math.sign), floor: glEach(Math.floor), sqrt: glEach(Math.sqrt),
    sin: glEach(Math.sin), cos: glEach(Math.cos), exp: glEach(Math.exp), log: glEach(Math.log),
    fract: glEach(function (x) { return x - Math.floor(x); }),
    min: glMin, max: glMax,
    mod: glEach(function (x, y) { return x - y * Math.floor(x / y); }),
    atan: function (y, x) { return x === undefined ? Math.atan(y) : Math.atan2(y, x); },
    dot: function (a, b) { return [].concat(glMul(a, b)).reduce(function (sum, x) { return sum + x; }, 0); },
    length: function (v) { return Math.sqrt(GL.dot(v, v)); },
    clamp: function (x, low, high) { return glMin(glMax(x, low), high); },
    mix: function (a, b, t) { return glAdd(glMul(a, glSub(1, t)), glMul(b, t)); },
    smoothstep: function (from, to, x) {
        var t = GL.clamp(glDiv(glSub(x, from), glSub(to, from)), 0, 1);
        return glMul(glMul(t, t), glSub(3, glMul(2, t)));
    },
    'float': Number, 'int': Math.trunc,
    vec2: glVec(2), vec3: glVec(3), vec4: glVec(4),
    mat2: function (a, b, c, d) { return { mat: [a, b, c, d] }; },
    texture: function (sampler, st) { return sampler(st[0], st[1]); },
    textureSize: function (sampler) { return sampler.size; },
    fwidth: glEach(function () { return GL_PIXEL; })
};

function glSign(sign, a, b) {
    // a matrix times a vector, the columns of the matrix come first
    if (sign === '*' && a && a.mat) { return [a.mat[0] * b[0] + a.mat[2] * b[1], a.mat[1] * b[0] + a.mat[3] * b[1]]; }
    switch (sign) {
    case '+': return glAdd(a, b);
    case '-': return glSub(a, b);
    case '*': return glMul(a, b);
    case '/': return glDiv(a, b);
    case '<': return a < b;
    case '>': return a > b;
    case '<=': return a <= b;
    case '>=': return a >= b;
    case '==': return a === b;
    case '!=': return a !== b;
    }
    throw new Error('GLSL uses a sign this test does not know: ' + sign);
}

// which parts of a vector a name like .xy or .rgb asks for
function glParts(v, field) {
    if (!Array.isArray(v)) { throw new Error('GLSL asks for .' + field + ' of something that is not a vector'); }
    return field.split('').map(function (ch) {
        if (!own(GL_PARTS, ch) || GL_PARTS[ch] >= v.length) { throw new Error('GLSL asks for .' + field + ' of a vec' + v.length); }
        return GL_PARTS[ch];
    });
}

// A program with the values of its uniforms, ready to run. A sampler is a
// function (u, v) -> [r, g, b, a] with a size.
function glMachine(text, inputs) {
    var program = glParse(text);
    var globals = Object.create(null);
    var BREAK = {};

    function find(scope, name) {
        for (var s = scope; s; s = Object.getPrototypeOf(s)) { if (own(s, name)) { return s; } }
        throw new Error('GLSL names something this test did not set: ' + name);
    }
    function store(target, value, scope) {
        if (target[0] === 'id') {
            find(scope, target[1])[target[1]] = glCopy(value);
            return;
        }
        if (target[0] !== 'dot' || target[1][0] !== 'id') { throw new Error('GLSL assigns to something this test can not follow'); }
        var vec = find(scope, target[1][1])[target[1][1]];
        var parts = glParts(vec, target[2]);
        parts.forEach(function (p, n) { vec[p] = parts.length === 1 ? value : value[n]; });
    }
    function ev(e, scope) {
        var value;
        switch (e[0]) {
        case 'num': return e[1];
        case 'id': return find(scope, e[1])[e[1]];
        case 'dot':
            value = ev(e[1], scope);
            var parts = glParts(value, e[2]);
            return parts.length === 1 ? value[parts[0]] : parts.map(function (p) { return value[p]; });
        case 'neg': return glSub(0, ev(e[1], scope));
        case 'not': return !ev(e[1], scope);
        case 'bin':
            if (e[1] === '&&') { return ev(e[2], scope) && ev(e[3], scope); }
            if (e[1] === '||') { return ev(e[2], scope) || ev(e[3], scope); }
            return glSign(e[1], ev(e[2], scope), ev(e[3], scope));
        case 'pick': return ev(e[1], scope) ? ev(e[2], scope) : ev(e[3], scope);
        case 'set':
            value = e[1] === '=' ? ev(e[3], scope) : glSign(e[1].charAt(0), ev(e[2], scope), ev(e[3], scope));
            store(e[2], value, scope);
            return value;
        case 'step':
            value = ev(e[1], scope);
            store(e[1], value + e[2], scope);
            return value;
        case 'call':
            var args = e[2].map(function (a) { return glCopy(ev(a, scope)); });
            if (own(program.functions, e[1])) { return call(e[1], args); }
            if (!own(GL, e[1])) { throw new Error('GLSL calls something this test does not know: ' + e[1]); }
            return GL[e[1]].apply(null, args);
        }
        throw new Error('this test lost its way in an expression');
    }
    // runs a statement. Gives back nothing, BREAK, or { value } when the function returns.
    function run(s, scope) {
        var result;
        switch (s[0]) {
        case 'block':
            var inner = Object.create(scope);
            for (var n = 0; n < s[1].length; n++) {
                result = run(s[1][n], inner);
                if (result) { return result; }
            }
            return undefined;
        case 'decl':
            s[1].forEach(function (d) { scope[d[0]] = d[1] ? glCopy(ev(d[1], scope)) : 0; });
            return undefined;
        case 'expr':
            ev(s[1], scope);
            return undefined;
        case 'if':
            if (ev(s[1], scope)) { return run(s[2], scope); }
            return s[3] ? run(s[3], scope) : undefined;
        case 'for':
            var loop = Object.create(scope);
            run(s[1], loop);
            while (ev(s[2], loop)) {
                result = run(s[4], loop);
                if (result === BREAK) { break; }
                if (result) { return result; }
                ev(s[3], loop);
            }
            return undefined;
        case 'return': return { value: s[1] ? ev(s[1], scope) : undefined };
        case 'break': return BREAK;
        }
        throw new Error('this test lost its way in a statement');
    }
    function call(name, args) {
        var f = program.functions[name];
        if (!f) { throw new Error('the program has no function ' + name); }
        var scope = Object.create(globals);
        f.params.forEach(function (p, n) { scope[p] = args[n]; });
        var result = run(f.body, scope);
        return result ? result.value : undefined;
    }

    Object.keys(inputs).forEach(function (name) { globals[name] = glCopy(inputs[name]); });
    globals.v_fragCoord = [0, 0];
    globals.fragColor = [0, 0, 0, 0];
    program.globals.forEach(function (g) { globals[g[0]] = glCopy(ev(g[1], globals)); });

    return {
        // the answer of one function of the program
        call: function (name) { return call(name, Array.prototype.slice.call(arguments, 1).map(glCopy)); },
        // the colour at the spot (x, y) of the fin: 0, 0 is its middle and its edge is 0.5 away
        at: function (x, y) {
            var res = globals.iResolution;
            globals.v_fragCoord = [x * res[1] + 0.5 * res[0], y * res[1] + 0.5 * res[1]];
            call('main', []);
            return globals.fragColor.slice(0, 3);
        }
    };
}

// ---- what a fin feeds a program in these checks

function flatSound(level) {
    var f = function () { return [level, level, level, 1]; };
    f.size = [512, 2];
    return f;
}

// a spectrum row that is loud only between two pitches, laid out the way loud() reads it
function bandSound(lowHz, highHz) {
    var f = function (u) {
        var hz = 20 * Math.pow(kit.audioTopHz / 20, (u * 512 - 0.5) / 511);
        var on = hz >= lowHz && hz < highHz ? 1 : 0;
        return [on, on, on, 1];
    };
    f.size = [512, 2];
    return f;
}

// a spectrum row that gets louder with the pitch, and how loud loud() then finds it between two pitches
function rampSound() {
    var f = function (u) { return [u, u, u, 1]; };
    f.size = [512, 2];
    return f;
}

function rampLoud(lowHz, highHz) {
    var middle = (Math.log(lowHz / 20) + Math.log(highHz / 20)) / (2 * Math.log(kit.audioTopHz / 20));
    return (middle * 511 + 0.5) / 512;
}

// a picture twice as wide as high that shows where it was read: red grows to the right, green to the top
function testCard() {
    var f = function (u, v) { return [u, v, 0.5, 1]; };
    f.size = [200, 100];
    return f;
}

// no sound, no boop, between two beats, and a main colour whose red is 1 so the red of a spot says how lit it is
function suitInputs(extra) {
    return Object.assign({
        iResolution: [720, 720], iTime: 0, iBoop: 0, iBoopTime: -1,
        mainColor: [1, 0.5, 0.25], accentColor: [0.25, 0.5, 1], audioReact: 1, bpmPhase: 59.9,
        iChannel0: flatSound(0), prevFrame: flatSound(0), uPicture: testCard()
    }, extra);
}

// layers: [[words, numbers], ...] -> the program of a file with those layers, ready to run
function paint(layers, inputs) {
    return glMachine(assemble(layers.map(function (l, n) {
        var spec = specOf(l[0]);
        if (!spec) { throw new Error('a line of this test is not understood: ' + l[0]); }
        return { spec: spec, chunk: blocks.printChunk({ name: 'layer ' + (n + 1), spec: spec, values: l[1] }) };
    })), suitInputs(inputs));
}

function sayColour(c) { return '[' + c.map(function (x) { return Number(x).toFixed(4); }).join(', ') + ']'; }

// checks the colour a program gives at one spot
function shows(machine, spot, want, what, tolerance) {
    var got = machine.at(spot[0], spot[1]);
    return check(got.every(function (x, n) { return near(x, want[n], tolerance === undefined ? 1e-6 : tolerance); }), function () {
        return what + ': at ' + spot.join(', ') + ' it should show ' + sayColour(want) + ', it shows ' + sayColour(got);
    });
}

// checks how lit a spot is, which is the red of its colour
function lit(machine, spot, low, high, what) {
    var got = machine.at(spot[0], spot[1])[0];
    return check(got >= low && got <= high, function () {
        return what + ': at ' + spot.join(', ') + ' the light should be ' + low + ' to ' + high + ', it is ' + got.toFixed(4);
    });
}

// ---- plain geometry to hold the distance helpers against

function segmentDistance(p, a, b) {
    var ex = b[0] - a[0];
    var ey = b[1] - a[1];
    var t = ex || ey ? util.clamp(((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / (ex * ex + ey * ey), 0, 1) : 0;
    return Math.hypot(p[0] - a[0] - t * ex, p[1] - a[1] - t * ey);
}

// how far p is from a line through the points, and from a closed outline (negative inside)
function lineDistance(points, p) {
    var best = Infinity;
    for (var n = 1; n < points.length; n++) { best = Math.min(best, segmentDistance(p, points[n - 1], points[n])); }
    return best;
}

function outlineDistance(points, p) {
    var best = Infinity;
    var inside = false;
    for (var n = 0, last = points.length - 1; n < points.length; last = n++) {
        var a = points[n];
        var b = points[last];
        best = Math.min(best, segmentDistance(p, a, b));
        if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) { inside = !inside; }
    }
    return inside ? -best : best;
}

// points on a circle, the angle counts clockwise from straight up, in turns
function onCircle(radius, turns, centre) {
    return [(centre ? centre[0] : 0) + radius * Math.sin(2 * Math.PI * turns), (centre ? centre[1] : 0) + radius * Math.cos(2 * Math.PI * turns)];
}

// spots spread over the fin, away from its edge
function spots(count) {
    var out = [];
    for (var n = 0; n < count; n++) { out.push(onCircle(0.47 * Math.sqrt((n + 0.5) / count), n * 0.381966)); }
    return out;
}

// ---- the programs to compile, gathered by the groups below

var jobs = [];
var jobSeen = {};

function compileLater(what, line, form, text, mustFail) {
    if (own(jobSeen, text)) { return; }
    jobSeen[text] = true;
    jobs.push({ what: what, line: line, form: form, text: text, mustFail: !!mustFail });
}

// ---- the ways a layer can be set up

function specOf(line) { return blocks.parseSpecLine('// @layer ' + line); }

function specWith(kindId, flags, follows, binds, off) {
    return blocks.cleanSpec({ kind: kindId, flags: flags, follows: follows || {}, binds: binds || {}, off: !!off });
}

// every way to tick the flags of a kind
function flagCombos(kindId) {
    var loose = [];
    var groups = {};
    blocks.kinds[kindId].flags.forEach(function (f) {
        var g = GROUP_OF[f.id];
        if (g) { (groups[g] = groups[g] || []).push(f.id); } else { loose.push(f.id); }
    });
    var combos = [[]];
    loose.forEach(function (id) { combos = combos.concat(combos.map(function (c) { return c.concat([id]); })); });
    Object.keys(groups).forEach(function (g) {
        var choices = groups[g].map(function (id) { return [id]; });
        if (!NEEDS_A_CHOICE[g]) { choices.unshift([]); }
        var next = [];
        combos.forEach(function (c) { choices.forEach(function (choice) { next.push(c.concat(choice)); }); });
        combos = next;
    });
    return combos;
}

// a number that is not the knob's own, as the file would hold it
function otherLiteral(k) {
    if (k.type === 'int') { return String(k.def < k.max ? k.def + 1 : k.def - 1); }
    if (k.type === 'vec2') { return 'vec2(0.125, -0.2)'; }
    if (k.type === 'vec3') { return 'vec3(0.9, 0.5, 0.1)'; }
    return util.fmt(k.def < k.max ? (k.def + k.max) / 2 : (k.def + k.min) / 2);
}

function sliderFor(k) { return 'my' + cap(k.name); }

// Everything a kind is tried with. twin says whether the preview form is compiled too.
function variations(kindId) {
    var kind = blocks.kinds[kindId];
    var def = blocks.defaultSpec(kindId);
    var list = [];
    var seen = {};

    function add(spec, o) {
        o = o || {};
        var key = blocks.printSpecLine(spec) + ' ' + JSON.stringify(o.values || {});
        if (own(seen, key)) { return; }
        seen[key] = true;
        list.push({ spec: spec, values: o.values, twin: o.twin !== false });
    }
    function hasFlag(id) { return kind.flags.some(function (f) { return f.id === id; }); }
    function has(spec, name) { return blocks.allKnobs(spec).some(function (k) { return k.name === name; }); }

    add(def);

    // every way to tick the flags, and each flag flipped alone the way the page does it
    var combos = flagCombos(kindId).map(function (flags) { return specWith(kindId, flags, {}, def.binds); });
    combos.forEach(function (spec) { add(spec); });
    kind.flags.forEach(function (f) { add(blocks.setFlag(def, f.id, def.flags.indexOf(f.id) < 0)); });

    // each number that can follow something, with each thing it can follow
    var bases = [def];
    if (hasFlag('around')) { bases.push(blocks.setFlag(def, 'around', true)); }
    kind.params.forEach(function (p) {
        var base = bases.filter(function (b) { return has(b, p.id); })[0];
        if (!base) { throw new Error(kindId + ': no way found to show the number ' + p.id); }
        p.drivers.forEach(function (driver) {
            var follows = {};
            follows[p.id] = [driver];
            var spec = specWith(kindId, base.flags, follows, base.binds);
            add(spec, { twin: driver === 'sway' || driver === 'spin' });
            // the same with the numbers of that follow as suit sliders
            var binds = util.deepClone(base.binds);
            blocks.allKnobs(spec).forEach(function (k) { if (k.param === p.id) { binds[k.name] = sliderFor(k); } });
            add(specWith(kindId, base.flags, follows, binds), { twin: false });
        });
        var all = {};
        all[p.id] = p.drivers.slice();
        add(specWith(kindId, base.flags, all, base.binds));
    });

    // everything follows everything, in each way of mixing, also switched off
    if (kind.params.length) {
        var every = {};
        kind.params.forEach(function (p) { every[p.id] = p.drivers.slice(); });
        bases.forEach(function (b) {
            var busy = specWith(kindId, b.flags, every, b.binds);
            add(busy);
            ['over', 'cut', 'rainbow'].forEach(function (flag) { if (hasFlag(flag)) { add(blocks.setFlag(busy, flag, true)); } });
            add(specWith(kindId, b.flags, every, b.binds, true));
        });
    }

    // every number as a suit slider, alone and all at once, and none at all
    var covered = {};
    [def].concat(combos).forEach(function (spec) {
        var knobs = blocks.allKnobs(spec);
        if (!knobs.some(function (k) { return !covered[k.name]; })) { return; }
        var allBound = util.deepClone(spec.binds);
        knobs.forEach(function (k) {
            covered[k.name] = true;
            var one = util.deepClone(spec.binds);
            one[k.name] = sliderFor(k);
            allBound[k.name] = sliderFor(k);
            add(specWith(kindId, spec.flags, {}, one), { twin: k.rate });
        });
        add(specWith(kindId, spec.flags, {}, allBound), { twin: false });
        add(specWith(kindId, spec.flags, {}, {}));
    });

    // the colour: the suit's two colours, a slider of its own, and a number in the block
    combos.concat([def]).forEach(function (spec) {
        if (!has(spec, 'colour')) { return; }
        ['mainColor', 'accentColor', 'myColour'].forEach(function (name) {
            var binds = util.deepClone(spec.binds);
            binds.colour = name;
            add(specWith(kindId, spec.flags, {}, binds), { twin: false });
        });
        var loose = util.deepClone(spec.binds);
        delete loose.colour;
        add(specWith(kindId, spec.flags, {}, loose), { twin: false });
    });

    // switched off
    add(specWith(kindId, def.flags, {}, def.binds, true));

    // other numbers than the ones it starts with
    var values = {};
    blocks.knobList(def).forEach(function (k) { values[k.name] = otherLiteral(k); });
    add(def, { values: values });
    if (bases.length > 1) {
        var around = {};
        blocks.knobList(bases[1]).forEach(function (k) { around[k.name] = otherLiteral(k); });
        add(bases[1], { values: around });
    }
    return list;
}

// ---- one variation of one kind, checked from every side

function checkNeeds(kindId, spec, need, chunk, at) {
    same(Object.keys(need).sort(), ['builtins', 'kit', 'sampler', 'signals', 'suit', 'sums'], at('needs has its six lists'));
    var tidy = Object.keys(need).every(function (field) {
        return Array.isArray(need[field]) && need[field].every(function (x, i) { return typeof x === 'string' && need[field].indexOf(x) === i; });
    });
    if (!check(tidy, at('the lists of needs hold names, each once'))) { return; }

    same(need.kit, kitClosure(need.kit), at('the helpers come with what they lean on, in catalogue order'));
    same(need.signals, signalClosure(need.signals), at('the signals come with what they lean on, in catalogue order'));

    var used = identifiers(chunk.split('\n').slice(3, -1).join('\n'));
    // what somebody uses: the code itself, a signal or a helper that is needed
    var wanted = {};
    Object.keys(used).forEach(function (id) { wanted[id] = true; });
    need.signals.forEach(function (id) {
        var deps = kit.signals[id].deps;
        ['signals', 'kit', 'builtins', 'suit', 'sampler', 'sums'].forEach(function (field) {
            deps[field].forEach(function (x) { wanted[x] = true; });
        });
    });
    need.kit.forEach(function (id) {
        var item = kit.functions[id];
        item.deps.concat(item.builtins, item.uses.sampler, item.uses.suit).forEach(function (x) { wanted[x] = true; });
    });
    ['kit', 'signals', 'builtins', 'sampler', 'sums'].forEach(function (field) {
        need[field].forEach(function (name) { check(wanted[name], at('needs asks for ' + name + ' and nobody uses it')); });
    });
    need.suit.forEach(function (name) {
        check(wanted[name] || wanted[name + 'Phase'], at('needs asks for the suit slider ' + name + ' and nobody uses it'));
    });

    // and the other way round: what the code names from outside the block is asked for
    Object.keys(used).forEach(function (id) {
        if (own(kit.functions, id)) { check(need.kit.indexOf(id) >= 0, at('the code uses the helper ' + id + ', needs does not list it')); }
        if (own(kit.signals, id)) { check(need.signals.indexOf(id) >= 0, at('the code uses the signal ' + id + ', needs does not list it')); }
        if (own(SM.engine.builtins, id) && id !== 'iResolution') {
            check(need.builtins.indexOf(id) >= 0, at('the code uses ' + id + ', needs does not list it'));
        }
        if (own(STANDARD_SUIT, id)) { check(need.suit.indexOf(id) >= 0, at('the code uses ' + id + ', needs does not list it')); }
    });
    if (used.iChannel0) { check(need.sampler.indexOf('iChannel0') >= 0, at('the code reads iChannel0, needs does not list it')); }
    if (used.prevFrame) { check(need.sampler.indexOf('prevFrame') >= 0, at('the code reads prevFrame, needs does not list it')); }
    need.signals.forEach(function (id) {
        var deps = kit.signals[id].deps;
        check(deps.suit.every(function (x) { return need.suit.indexOf(x) >= 0; }) &&
            deps.sampler.every(function (x) { return need.sampler.indexOf(x) >= 0; }) &&
            deps.builtins.every(function (x) { return need.builtins.indexOf(x) >= 0; }), at('needs lists what the signal ' + id + ' needs'));
    });

    // a bound number that the code uses is a suit slider the file needs
    var sums = [];
    blocks.allKnobs(spec).forEach(function (k) {
        if (!k.bound) { return; }
        check(!used[k.name], at(k.name + ' is a suit slider here, the code still uses its own name'));
        var inCode = used[k.bound] || used[k.bound + 'Phase'];
        var list = k.type === 'sampler2D' ? need.sampler : need.suit;
        check(!inCode || list.indexOf(k.bound) >= 0, at('needs does not list the suit slider ' + k.bound));
        if (k.rate) {
            check(used[k.bound + 'Phase'], at(k.name + ' multiplies time, so bound it must read ' + k.bound + 'Phase'));
            sums.push(k.bound + 'Phase');
        }
    });
    if (need.signals.indexOf('beats') >= 0) { sums.push('bpmPhase'); }
    same(need.sums.slice().sort(), sums.filter(function (x, i) { return sums.indexOf(x) === i; }).sort(), at('the sums the file has to declare'));
    check(need.signals.indexOf('beats') < 0 || need.suit.indexOf('bpm') >= 0, at('counting beats needs the bpm suit slider'));
}

function checkVariation(kindId, v) {
    var kind = blocks.kinds[kindId];
    var spec = v.spec;
    var line = blocks.printSpecLine(spec);
    function at(what) { return function () { return kindId + ': ' + what + '\n  ' + line; }; }

    // the line of words
    var back = blocks.parseSpecLine(line);
    same(back, spec, at('the printed line reads back as the same spec'));
    check(back !== null && blocks.printSpecLine(back) === line, at('printing what was read gives the same line'));
    same(blocks.cleanSpec(spec), spec, at('a spec from the tool is already in its one shape'));
    check(/^\/\/ @layer [A-Za-z0-9=+: ]+$/.test(line) && line.indexOf('  ') < 0, at('the line holds plain words with single spaces'));
    check(!spec.off || / off$/.test(line), at('off is the last word'));

    // the chunk as a whole
    var chunk = blocks.printChunk({ name: 'test layer', spec: spec, values: v.values });
    var c = readChunk(chunk);
    var note = kind.describe(spec);
    check(cleanWords(note), at('the note reads well: ' + note));
    check(c.lines[0] === '    // ---- test layer: ' + note, at('the first line names the layer and says what it is'));
    check(c.lines[1] === '    ' + line, at('the second line is the line of words'));
    check(c.lines[2] === (spec.off ? '    if (false) {' : '    {'), at('the block opens the right way'));
    check(c.lines[c.lines.length - 1] === '    }', at('the block closes on its own line, with nothing after it'));
    check(c.lines.every(function (l) { return !/\s$/.test(l) && l.indexOf('\t') < 0; }), at('no line ends in a space, no tabs'));
    var inLoop = false;
    check(c.body.every(function (l) {
        if (/^ {8}\}$/.test(l)) { inLoop = false; }
        var fine = (inLoop ? /^ {12}\S/ : /^ {8}\S/).test(l);
        if (/\{$/.test(l)) { inLoop = true; }
        return fine;
    }) && !inLoop, at('everything inside the block is indented 8 spaces, and 4 more inside a loop'));

    // the knob lines read back as the knobs, with the numbers that were asked for
    var printed = blocks.knobList(spec);
    same(c.knobs.map(function (k) { return k.type + ' ' + k.name; }), printed.map(function (k) { return k.type + ' ' + k.name; }),
        at('the knob lines are the printed knobs, in order'));
    var column = 0;
    c.knobs.forEach(function (k) { column = Math.max(column, k.decl.length + 2); });
    printed.forEach(function (k, i) {
        var got = c.knobs[i];
        if (!got) { return; }
        var want = v.values && own(v.values, k.name) ? v.values[k.name] : blocks.formatValue(k.type, k.def);
        check(got.literal === want, at(k.name + ' should be printed as ' + want + ', it is ' + got.literal));
        check(got.help === k.help, at(k.name + ' carries its help as a comment'));
        check(got.text === pad(got.decl, column) + '// ' + k.help, at('the help comments start in one column, two spaces after the longest number'));
    });
    check(c.code.every(function (l) { return !readKnobLine(l.slice(8)); }), at('no line after the knobs reads as a knob'));

    // emit gives the lines after the knobs, and nothing else
    var code = c.code.map(function (l) { return l.slice(8); });
    same(kind.emit(spec), code, at('emit gives the lines after the knob lines'));
    var bare = kind.emit(spec, { comments: false });
    same(bare, code.filter(function (l) { return !/^\/\//.test(l); }), at('emit without comments gives the same code'));
    check(bare.length <= (/ around\b/.test(line) ? 9 : 6) && bare.every(function (l) { return l.indexOf('//') < 0; }),
        at('at most 6 lines of code, 9 with copies, and no comment behind one'));
    code.forEach(function (l) { if (/^\/\//.test(l)) { check(cleanWords(l.slice(3)), at('a comment line reads well: ' + l)); } });

    // code wins: printing again from the numbers in the chunk gives the very same text
    var values = {};
    c.knobs.forEach(function (k) { values[k.name] = k.literal; });
    check(back !== null && blocks.printChunk({ name: 'test layer', spec: back, values: values }) === chunk,
        at('printing again from what the chunk says gives the same chunk'));
    check(blocks.sameCode(chunk, blocks.printChunk({ name: 'x', note: 'y', spec: spec, values: v.values, comments: false })),
        at('names, notes and comments do not count as code'));

    // the knobs themselves
    var all = blocks.allKnobs(spec);
    same(kind.knobs(spec).map(function (k) { return k.name; }), all.map(function (k) { return k.name; }), at('knobs and allKnobs agree'));
    same(printed.map(function (k) { return k.name; }),
        all.filter(function (k) { return k.bound === undefined; }).map(function (k) { return k.name; }),
        at('knobList is allKnobs without the bound ones'));
    check(all.every(function (k, i) { return all.findIndex(function (o) { return o.name === k.name; }) === i; }), at('no knob name twice'));
    all.forEach(function (k) {
        check(k.bound === (own(spec.binds, k.name) ? spec.binds[k.name] : undefined), at(k.name + ' says what it is bound to'));
        check(cleanWords(k.label) && cleanWords(k.help) && k.label.indexOf('blocks.') < 0 && k.help.indexOf('blocks.') < 0,
            at(k.name + ' has a label and a help that read well'));
        if (k.type === 'sampler2D') { return; }
        var parts = Array.isArray(k.def) ? k.def : [k.def];
        check(typeof k.min === 'number' && typeof k.max === 'number' && k.min < k.max && k.step > 0 &&
            parts.every(function (x) { return typeof x === 'number' && x >= k.min && x <= k.max; }),
            at(k.name + ' starts inside its range'));
        check(LITERALS[k.type].test(blocks.formatValue(k.type, k.def)), at(k.name + ' starts as a number the file can hold'));
        if (k.param !== undefined) {
            check(own(spec.follows, k.param) && kind.params.some(function (p) { return p.id === k.param; }),
                at(k.name + ' belongs to a number that follows something'));
        }
    });
    // a number that is printed is a number the code uses (a honeycomb with nothing ticked draws nothing)
    var usedInCode = identifiers(bare.join('\n'));
    if (bare.length) {
        printed.forEach(function (k) { check(usedInCode[k.name], at('the code never uses its knob ' + k.name)); });
    }

    // a number that multiplies time is written exactly (knob * iTime)
    var text = bare.join('\n');
    printed.forEach(function (k) {
        if (!k.rate) { return; }
        var idiom = '(' + k.name + ' * iTime)';
        var rest = text.split(idiom).join('');
        var left = (rest.match(new RegExp('\\b' + k.name + '\\b', 'g')) || []).length;
        // the radar beam also asks which way it turns
        var allowed = kindId === 'sweep' && k.name === 'turnSpeed' ? 1 : 0;
        check(text.indexOf(idiom) >= 0 && left === allowed, at(k.name + ' multiplies time, so it is only ever written ' + idiom));
    });
    // apart from that idiom only the rainbow reads the time
    var timeless = text.split('+ 0.1 * iTime)').join(')');
    printed.forEach(function (k) { if (k.rate) { timeless = timeless.split('(' + k.name + ' * iTime)').join(''); } });
    check(timeless.indexOf('iTime') < 0, at('time is only ever read as (knob * iTime)'));

    checkNeeds(kindId, spec, kind.needs(spec), chunk, at);

    // and it has to compile, as a file and as the preview twin of that file
    var program = assemble([{ spec: spec, chunk: chunk }]);
    compileLater(kindId, line, 'file', program);
    if (v.twin) { compileLater(kindId, line, 'preview', previewTwin(program)); }
}

// ======================================================================
// the groups
// ======================================================================

group('kit: the helpers', function () {
    var ids = Object.keys(kit.functions);
    KIT_LISTED.forEach(function (id) { check(own(kit.functions, id), 'the helper ' + id + ' is missing'); });
    check(ids[0] === 'AUDIO_TOP_HZ', 'AUDIO_TOP_HZ comes first');
    same(kit.functions.AUDIO_TOP_HZ.text, 'const float AUDIO_TOP_HZ = 6000.0;   // audio_capture.max_freq_hz in config.yaml',
        'the AUDIO_TOP_HZ line');
    same(kit.textOf('AUDIO_TOP_HZ', { audioTopHz: 8000 }), 'const float AUDIO_TOP_HZ = 8000.0;   // audio_capture.max_freq_hz in config.yaml',
        'AUDIO_TOP_HZ printed from another max_freq_hz');

    same(ids.slice(1).map(function (id) { return headOf(id); }), HELPER_SHAPES,
        'what the helpers take and give back. Files keep the helpers they were saved with, so a change here needs a new name');
    function headOf(id) { return kit.functions[id].text.split('\n')[1].replace(/ \{$/, ''); }

    ids.forEach(function (id, index) {
        var item = kit.functions[id];
        check(Array.isArray(item.deps) && item.deps.every(function (d) { return ids.indexOf(d) >= 0 && ids.indexOf(d) < index; }),
            id + ' only leans on helpers that come before it');
        check(Array.isArray(item.builtins) && item.builtins.every(function (b) { return own(SM.engine.builtins, b); }),
            id + ' lists the built-ins it reads');
        check(item.uses && Array.isArray(item.uses.sampler) && Array.isArray(item.uses.suit), id + ' says which samplers and suit sliders it reads');
        var text = item.text;
        check(typeof text === 'string' && text.length > 0 && !/[ \t]$/m.test(text) && text.indexOf('\t') < 0 && !/\n\n/.test(text),
            id + ' is tidy text without blank lines');
        if (id === 'AUDIO_TOP_HZ') { return; }
        var lines = text.split('\n');
        check(/^\/\/ \S/.test(lines[0]) && !/^\/\//.test(lines[1]), id + ' has a one line comment above it');
        check(new RegExp('^(float|vec2|vec3|vec4) ' + id + '\\(').test(lines[1]) && lines[lines.length - 1] === '}',
            id + ' is one function of that name');
        lines.forEach(function (l) {
            var m = /\/\/ ?(.*)$/.exec(l);
            if (m) { check(cleanWords(m[1]), id + ' has a comment that does not read well: ' + m[1]); }
        });
        check(lines.every(function (l) { return l.length <= 120; }), id + ' has no line longer than 120');
        if (/^sd/.test(id)) { check(/negative inside/.test(lines[0]), id + ' says that inside is negative'); }
        // nothing in the kit loops for long, only loud and sparks loop at all
        var loops = (text.match(/\bfor\s*\(/g) || []).length;
        check(loops === (id === 'loud' || id === 'sparks' ? 1 : 0) && !/\bwhile\b/.test(text), id + ' does not loop, only loud and sparks may');
        // what it reads is what it says it reads
        var used = identifiers(lines.slice(1).join('\n'));
        check(!!used.iChannel0 === (item.uses.sampler.indexOf('iChannel0') >= 0), id + ' says so when it reads iChannel0');
        Object.keys(SM.engine.builtins).forEach(function (b) {
            check(!!used[b] === (item.builtins.indexOf(b) >= 0), id + ' says so when it reads ' + b);
        });
        ids.forEach(function (other) {
            if (other !== id && used[other]) {
                check(kitClosure(item.deps).indexOf(other) >= 0, id + ' uses ' + other + ' without listing it');
            }
        });
        compileLater('kit', id + ' alone with what it leans on', 'file', kitProgram([id]));
    });
    check(/i < 6;/.test(kit.functions.loud.text), 'loud reads the sound 6 times');
    check(/i < 200;/.test(kit.functions.sparks.text) && /if \(i >= amount\) break;/.test(kit.functions.sparks.text),
        'sparks stops at 200 and leaves early');
    compileLater('kit', 'every helper in one file', 'file', kitProgram(ids, Object.keys(kit.signals)));

    var need = kit.needsOf('float x = noise21(uv) + beat;');
    same(need.kit, ['hash21', 'noise21', 'beatPulse'], 'needsOf follows a helper to the ones it leans on');
    same(need.signals, ['beats', 'beat'], 'needsOf follows a signal to the ones it leans on');
    same([need.suit, need.sums], [['bpm'], ['bpmPhase']], 'needsOf knows what counting beats takes');
    same(kit.needsOf('// loud(1.0, 2.0) in a comment').kit, [], 'needsOf does not read comments');
    same(kit.stripComments('a; // b\nc; /* d\ne */ f;').split('\n').length, 3, 'stripComments keeps the line breaks');
    same(kit.stripComments('a; // from /* here\nb; // to */ here\nc;').replace(/ /g, ''), 'a;\nb;\nc;', 'a line comment can hold the start of a block comment');
    same(kit.stripComments('/* a // b */ c;').trim(), 'c;', 'and the other way round');
});

group('kit: signals, drivers and the suit sliders the tool makes', function () {
    same(Object.keys(kit.signals), SIGNAL_LINES.map(function (s) { return s[0]; }), 'the signals, in print order');
    SIGNAL_LINES.forEach(function (s) { same(kit.signals[s[0]].line, s[1], 'the line of ' + s[0] + ' is the one files have'); });
    var d = kit.signals;
    same([d.beats.deps.suit, d.beats.deps.sums], [['bpm'], ['bpmPhase']], 'beats needs the bpm slider and bpmPhase');
    same([d.beat.deps.signals, d.beat.deps.kit], [['beats'], ['beatPulse']], 'beat needs beats and beatPulse');
    ['bass', 'mids', 'highs', 'level'].forEach(function (id) {
        check(d[id].deps.kit.indexOf('loud') >= 0 && d[id].deps.sampler.indexOf('iChannel0') >= 0 && d[id].deps.suit.indexOf('audioReact') >= 0,
            id + ' needs loud, iChannel0 and audioReact');
    });
    same(d.bt.deps.builtins.slice().sort(), ['iBoopTime', 'iTime'], 'bt needs iBoopTime and iTime');
    same(d.kick.deps.signals, ['bt'], 'kick needs bt');
    Object.keys(d).forEach(function (id) {
        same(Object.keys(d[id].deps).sort(), ['builtins', 'kit', 'sampler', 'signals', 'suit', 'sums'], 'the deps of ' + id + ' have their lists');
        compileLater('kit', 'the signal ' + id + ' alone with what it leans on', 'file', kitProgram([], [id]));
    });

    same(Object.keys(kit.drivers), DRIVER_ORDER, 'the drivers, in the order they are printed');
    DRIVER_ORDER.forEach(function (id) {
        var driver = kit.drivers[id];
        same(driver.label, DRIVER_WORDS[id], 'how the driver ' + id + ' is shown');
        check(cleanWords(driver.hint), 'the driver ' + id + ' has a hint');
        check(driver.angleOnly === (id === 'spin'), 'only spin is for angles only');
        if (['boop', 'sway', 'spin'].indexOf(id) < 0) { same(driver.signal, id, 'the driver ' + id + ' reads the signal of that name'); }
    });
    same([kit.drivers.boop.builtin, kit.drivers.boop.signal], ['iBoop', undefined], 'boop reads the built-in iBoop');
    same([kit.drivers.sway.signal, kit.drivers.spin.signal], [undefined, undefined], 'sway and spin read no signal');

    same(JSON.parse(JSON.stringify(kit.standardSuit)), STANDARD_SUIT, 'the standard suit sliders and their config defaults');
});

group('kit: the helpers work out what their comments promise', function () {
    var text = kitProgram(Object.keys(kit.functions));
    var m = glMachine(text, suitInputs({ iChannel0: flatSound(1) }));
    var ROOT3 = Math.sqrt(3);

    function isPair(got, want, tolerance) {
        return near(got[0], want[0], tolerance === undefined ? 1e-6 : tolerance) && near(got[1], want[1], tolerance === undefined ? 1e-6 : tolerance);
    }

    // turning and copying
    check(isPair(m.call('rot2D', [0, 1], Math.PI / 2), [1, 0]),
        'rot2D by a quarter turn: the spot straight up is the right side of the shape, so the shape turned counter clockwise');
    check(isPair(m.call('rot2D', [0.3, -0.2], 0), [0.3, -0.2]), 'rot2D by nothing changes nothing');
    check(near(GL.length(m.call('rot2D', [0.3, -0.2], 1.234)), Math.hypot(0.3, 0.2)), 'rot2D keeps the distance to the middle');
    [1, 2, 3, 6, 24].forEach(function (n) {
        for (var k = 0; k < n; k++) {
            check(isPair(m.call('around', onCircle(0.3, k / n), n, 0), [0, 0.3]), 'around: copy ' + k + ' of ' + n + ' is seen as straight up');
        }
        check(isPair(m.call('around', onCircle(0.3, 2 / n + 0.3 / n), n, 0), onCircle(0.3, 0.3 / n)),
            'around: a spot beside a copy stays beside it, with ' + n + ' copies');
        check(isPair(m.call('around', onCircle(0.3, 2 / n + 0.3 / n), n, 1), onCircle(0.3, -0.7 / n)) &&
            isPair(m.call('around', onCircle(0.3, 2 / n - 0.3 / n), n, 1), onCircle(0.3, 0.7 / n)),
            'around: the next copy is the one on the other side of the spot, with ' + n + ' copies');
    });
    check(isPair(m.call('around', [0.1, 0.2], 0, 0), [0.1, 0.2]), 'around with no copies at all leaves the one shape alone');

    // the edge, the line and the glow of a shape
    same([m.call('fill', -1, 0.01), m.call('fill', 1, 0.01)], [1, 0], 'fill is 1 inside and 0 outside');
    check(near(m.call('fill', 0, 0.01), 0.5) && m.call('fill', -0.005, 0.01) > 0.5 && m.call('fill', 0.005, 0.01) < 0.5,
        'fill has a soft edge that is half way on the border');
    check(near(m.call('outline', 0.05, 0.1), 0) && near(m.call('outline', -0.05, 0.1), 0) && near(m.call('outline', 0, 0.1), -0.05),
        'outline makes a line of the given width along the border');
    check(m.call('glow', 0, 0.04) === 1 && m.call('glow', -0.3, 0.04) === 1 && near(m.call('glow', 0.04, 0.04), Math.exp(-1)),
        'glow is 1 on the shape and fades with the distance');
    check(m.call('glow', 0.1, 0) < 1e-6 && m.call('glow', 0, 0) === 1, 'a glow of no size is no glow, and it does not divide by nothing');

    // colours
    [[0, [1, 0, 0]], [1 / 6, [1, 1, 0]], [1 / 3, [0, 1, 0]], [2 / 3, [0, 0, 1]], [1, [1, 0, 0]], [-1 / 3, [0, 0, 1]]].forEach(function (pair) {
        var got = m.call('hue', pair[0]);
        check(got.every(function (x, n) { return near(x, pair[1][n], 1e-6); }),
            'hue(' + pair[0].toFixed(3) + ') should be ' + sayColour(pair[1]) + ', it is ' + sayColour(got));
    });

    // every distance helper against plain geometry, on a grid of spots
    var grid = [];
    for (var gx = -8; gx <= 8; gx++) {
        for (var gy = -8; gy <= 8; gy++) { grid.push([gx * 0.058 + 0.003, gy * 0.058 - 0.002]); }
    }
    function agrees(what, helper, plain) {
        var worst = 0;
        var where = grid[0];
        grid.forEach(function (p) {
            var off = Math.abs(helper(p) - plain(p));
            if (!(off <= worst)) { worst = off; where = p; }
        });
        check(worst < 0.0002, function () { return what + ' is off by ' + worst + ' at ' + where.join(', '); });
    }
    function arcLine(radius, part) {
        var points = [];
        for (var n = 0; n <= 720; n++) { points.push(onCircle(radius, (n / 720 - 0.5) * Math.min(part, 0.9999))); }
        return points;
    }
    function heartOutline(r) {
        // a square on its tip, with a half circle on each of its two upper sides
        var u = 0.9061 * r;
        var half = [[0, -1]];
        for (var n = 0; n <= 360; n++) { half.push(onCircle(Math.SQRT1_2, 0.375 - 0.5 * n / 360, [0.5, 0.5])); }
        var all = half.concat(half.slice().reverse().map(function (q) { return [-q[0], q[1]]; }));
        return all.map(function (q) { return [q[0] * u, (q[1] - 0.1036) * u]; });
    }
    [0.05, 0.2, 0.31].forEach(function (r) {
        var h = r / ROOT3;
        agrees('sdHexagon with size ' + r, function (p) { return m.call('sdHexagon', p, r); },
            function (p) { return outlineDistance([[h, r], [2 * h, 0], [h, -r], [-h, -r], [-2 * h, 0], [-h, r]], p); });
        agrees('sdTriangle with size ' + r, function (p) { return m.call('sdTriangle', p, r); },
            function (p) { return outlineDistance([[0, 2 * r], [ROOT3 * r, -r], [-ROOT3 * r, -r]], p); });
        var heart = heartOutline(r);
        agrees('sdHeart with size ' + r, function (p) { return m.call('sdHeart', p, r); }, function (p) { return outlineDistance(heart, p); });
        check(near(m.call('sdHeart', [0, -r], r), 0, 0.0002) && near(m.call('sdHeart', [0.5 * 0.9061 * r, r], r), 0, 0.0002),
            'a heart of size ' + r + ' reaches from ' + (-r) + ' to ' + r);
    });
    [[0.22, 5, 0.45], [0.3, 4, 0.2], [0.25, 12, 0.9], [0.2, 2, 0.5], [0.2, 3, 0.95], [0.3, 7, 0.1]].forEach(function (c) {
        var points = [];
        for (var k = 0; k < c[1]; k++) { points.push(onCircle(c[0], k / c[1]), onCircle(c[0] * c[2], (k + 0.5) / c[1])); }
        agrees('sdStar with ' + c.join(', '), function (p) { return m.call('sdStar', p, c[0], c[1], c[2]); },
            function (p) { return outlineDistance(points, p); });
    });
    [[[0.15, 0.15], 0], [[0.15, 0.15], 0.06], [[0.15, 0.15], 0.15], [[0.3, 0.1], 0.03]].forEach(function (c) {
        var w = c[0][0] - c[1];
        var h = c[0][1] - c[1];
        agrees('sdBox with ' + c.join(', '), function (p) { return m.call('sdBox', p, c[0], c[1]); },
            function (p) { return outlineDistance([[w, h], [w, -h], [-w, -h], [-w, h]], p) - c[1]; });
    });
    [[0.25, 0.03], [0.1, 0.2], [0.02, 0.1]].forEach(function (c) {
        var h = Math.max(c[0] - 0.5 * c[1], 0);
        agrees('sdBar with ' + c.join(', '), function (p) { return m.call('sdBar', p, c[0], c[1]); },
            function (p) { return lineDistance([[-h, 0], [h, 0]], p) - 0.5 * c[1]; });
    });
    [[0.3, 0.25, 0.025], [0.2, 0.6, 0.05], [0.25, 1.0, 0.02], [0.3, 0.02, 0.04]].forEach(function (c) {
        var line = arcLine(c[0], c[1]);
        agrees('sdArc with ' + c.join(', '), function (p) { return m.call('sdArc', p, c[0], c[1], c[2]); },
            function (p) { return lineDistance(line, p) - 0.5 * c[2]; });
    });

    // the honeycomb: the middle of the nearest cell, and how far the border of that cell is
    var wrongCells = 0;
    var worstBorder = 0;
    spots(300).forEach(function (s) {
        var p = [s[0] * 14, s[1] * 14];
        var near1 = Infinity;
        var near2 = Infinity;
        var middle = null;
        for (var cx = -9; cx <= 9; cx++) {
            for (var cy = -6; cy <= 6; cy++) {
                [[cx, cy * ROOT3], [cx + 0.5, (cy + 0.5) * ROOT3]].forEach(function (c) {
                    var far = Math.hypot(p[0] - c[0], p[1] - c[1]);
                    if (far < near1) { near2 = near1; near1 = far; middle = c; } else if (far < near2) { near2 = far; }
                });
            }
        }
        var got = m.call('hexCell', p);
        if (!isPair(got, middle)) { wrongCells++; }
        // the border is half way to the next nearest middle, which is 1 away from this one
        worstBorder = Math.max(worstBorder, Math.abs(got[2] - 0.5 * (near2 * near2 - near1 * near1)));
    });
    same(wrongCells, 0, 'hexCell finds the middle of the nearest cell');
    check(worstBorder < 1e-6, 'hexCell says how far the border of that cell is, off by ' + worstBorder);
    same(m.call('hexCell', [3, 0]), [3, 0, 0.5], 'the cells of hexCell are 1 wide');

    // random numbers
    var dice = [];
    for (var ix = -10; ix <= 10; ix++) {
        for (var iy = -10; iy <= 10; iy++) { dice.push(m.call('hash21', [ix, iy]), m.call('hash21', [ix + 0.5, (iy + 0.5) * ROOT3])); }
    }
    var mean = dice.reduce(function (sum, x) { return sum + x; }, 0) / dice.length;
    check(dice.every(function (x) { return x >= 0 && x < 1; }), 'hash21 stays from 0 to 1');
    check(mean > 0.45 && mean < 0.55, 'hash21 is fair, its mean over ' + dice.length + ' cells is ' + mean.toFixed(3));
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].forEach(function (tenth) {
        var share = dice.filter(function (x) { return Math.floor(x * 10) === tenth; }).length / dice.length;
        check(share > 0.05 && share < 0.15, 'hash21 uses the whole range, ' + (share * 100).toFixed(1) + ' percent fall in tenth ' + tenth);
    });
    same(m.call('hash21', [7, -3]), m.call('hash21', [7, -3]), 'hash21 gives the same number for the same spot');
    // a cell says nothing about the cell next to it, on a square grid and on the honeycomb
    function alike(step) {
        var here = [];
        var there = [];
        for (var jx = -10; jx <= 10; jx++) {
            for (var jy = -10; jy <= 10; jy++) {
                here.push(m.call('hash21', [jx, jy * step[2]]));
                there.push(m.call('hash21', [jx + step[0], (jy + step[1]) * step[2]]));
            }
        }
        var meanHere = here.reduce(function (sum, x) { return sum + x; }, 0) / here.length;
        var meanThere = there.reduce(function (sum, x) { return sum + x; }, 0) / there.length;
        var both = 0, spreadHere = 0, spreadThere = 0;
        here.forEach(function (x, n) {
            both += (x - meanHere) * (there[n] - meanThere);
            spreadHere += (x - meanHere) * (x - meanHere);
            spreadThere += (there[n] - meanThere) * (there[n] - meanThere);
        });
        return both / Math.sqrt(spreadHere * spreadThere);
    }
    [[1, 0, 1], [0, 1, 1], [1, 0, ROOT3], [0.5, 0.5, ROOT3]].forEach(function (step) {
        var c = alike(step);
        check(Math.abs(c) < 0.2,
            'hash21 of a cell and of the cell ' + step.slice(0, 2).join(', ') + ' further go together too much, by ' + c.toFixed(3));
    });
    check(near(m.call('noise21', [3, -2]), m.call('hash21', [3, -2])), 'noise21 is hash21 on whole numbers');
    check(near(m.call('noise21', [3.5, -2]), 0.5 * (m.call('hash21', [3, -2]) + m.call('hash21', [4, -2]))),
        'noise21 is half way between two whole numbers');
    check(spots(100).every(function (s) { var x = m.call('noise21', [s[0] * 40, s[1] * 40]); return x >= 0 && x <= 1; }),
        'noise21 stays from 0 to 1');
    var corners = [m.call('hash21', [3, -2]), m.call('hash21', [4, -2]), m.call('hash21', [3, -1]), m.call('hash21', [4, -1])];
    check(near(m.call('noise21', [3.5, -1.5]), 0.25 * (corners[0] + corners[1] + corners[2] + corners[3])),
        'noise21 in the middle of four whole numbers is the mean of the four');
    // eased: a quarter of the way it has gone 0.25 * 0.25 * (3 - 2 * 0.25) of the way, so it leaves a whole number gently
    check(near(m.call('noise21', [3.25, -2]), corners[0] + (corners[1] - corners[0]) * 0.15625),
        'noise21 changes gently, it leaves a whole number slowly');

    // the beat and the sound
    same([m.call('beatPulse', 0), m.call('beatPulse', 3), m.call('beatPulse', 0.5)], [1, 1, 0.125], 'beatPulse is 1 on the beat and fades');
    check(m.call('beatPulse', 2.999) < 1e-6, 'beatPulse is gone right before the next beat');
    check(near(glMachine(text, suitInputs({ iChannel0: flatSound(0.5) })).call('loud', 45, 150), 0.5), 'loud is the mean of what it reads');
    [[45, 150], [150, 800], [800, kit.audioTopHz]].forEach(function (band, n, bands) {
        var only = glMachine(text, suitInputs({ iChannel0: bandSound(band[0], band[1] + 1) }));
        bands.forEach(function (other) {
            same(only.call('loud', other[0], other[1]), other === band ? 1 : 0,
                'loud(' + other.join(', ') + ') with sound from ' + band.join(' to ') + ' Hz only');
        });
    });
    var half = glMachine(text, suitInputs({ iChannel0: flatSound(0.5) }));
    check(near(half.call('loud', 1, 10), 0.5) && near(half.call('loud', 10000, 20000), 0.5), 'loud outside of the row reads its ends');

    // the ring of bars
    function bar(machine, turns, radius, mirror) { return machine.call('soundBars', onCircle(radius, turns), 8, 0.2, 0.2, 0.5, mirror, 0.002); }
    for (var slot = 0; slot < 8; slot++) {
        same([bar(m, (slot + 0.5) / 8, 0.3, false), bar(m, slot / 8, 0.3, false)], [1, 0], 'soundBars: bar ' + slot + ' of 8 and the gap before it');
    }
    same([bar(m, 0.5 / 8, 0.41, false), bar(m, 0.5 / 8, 0.19, false)], [0, 0],
        'soundBars: a bar starts at the radius and is as tall as the sound is loud');
    same([bar(m, 0.0625, 0.3, true), bar(m, -0.0625, 0.3, true), bar(m, 0, 0.3, true)], [1, 1, 0], 'soundBars mirrored: 4 bars on each side');
    check(spots(60).every(function (s) {
        return near(m.call('soundBars', s, 48, 0.22, 0.2, 0.35, true, 0.002), m.call('soundBars', [-s[0], s[1]], 48, 0.22, 0.2, 0.35, true, 0.002));
    }), 'soundBars mirrored: left and right are the same');
    var lowOnly = glMachine(text, suitInputs({ iChannel0: bandSound(0, 150) }));
    same([bar(lowOnly, 0.5 / 8, 0.3, false), bar(lowOnly, 4.5 / 8, 0.3, false)], [1, 0], 'soundBars: the low sounds are at the top');
    check(bar(lowOnly, 4.5 / 8, 0.2015, false) > 0.9, 'soundBars: a bar with no sound stays a thin line');
    // with a sound that gets louder with the pitch, the height of a bar says which part of the row it read
    var rising = glMachine(text, suitInputs({ iChannel0: rampSound() }));
    for (slot = 0; slot < 8; slot++) {
        var top = 0.2 + 0.2 * (0.14 + 0.84 * (slot + 0.5) / 8);
        same([bar(rising, (slot + 0.5) / 8, top - 0.004, false), bar(rising, (slot + 0.5) / 8, top + 0.004, false)], [1, 0],
            'soundBars: bar ' + slot + ' of 8 reads its own part of the sound, from the low end of the row to the high end');
    }

    // sparks
    same(m.call('sparks', [0.1, 0.2], 0, 0.012, 0.3, 0.7), 0, 'no sparks, no light');
    var glitter = spots(80).map(function (s) { return m.call('sparks', s, 40, 0.012, 0.3, 0.7); });
    check(glitter.every(function (x) { return x >= 0 && x <= 40; }) && glitter.some(function (x) { return x > 0.05; }),
        'sparks give light at some spots and never less than none');
    // the first spark drifts straight up: find it, then walk away from it
    var peak = 0;
    var peakY = 0;
    for (var y = 0; y <= 0.6; y += 0.0005) {
        var light = m.call('sparks', [0, y], 1, 0.012, 0.25, 0);
        if (light > peak) { peak = light; peakY = y; }
    }
    check(near(peak, 1, 0.01) && peakY > 0.05 && peakY < 0.5, 'one spark is 1 in its middle, found ' + peak.toFixed(3) + ' at ' + peakY.toFixed(4));
    check(near(m.call('sparks', [0.012, peakY], 1, 0.012, 0.25, 0), 0.5, 0.03), 'a spark is half as bright one size away from its middle');
    same(m.call('sparks', [0.031, peakY], 1, 0.012, 0.25, 0), 0, 'and dark from 2.5 sizes on');
    check(m.call('sparks', [0, peakY], 1, 0.012, 0.25, 0.5) < 0.01, 'a spark blinks, half a blink later it is dark');
    // one spark alone: what the helper gives with it, minus what it gives without it
    var GOLDEN = 0.381966;
    function spark(k, spot, drift, blink) {
        return m.call('sparks', spot, k + 1, 0.012, drift, blink) - (k ? m.call('sparks', spot, k, 0.012, drift, blink) : 0);
    }
    // how far out spark k is: look along its ray, first in big steps, then in small ones around the best
    function reach(k, drift) {
        var best = 0;
        var bestLight = 0;
        function look(from, to, step) {
            for (var out = from; out <= to; out += step) {
                var found = spark(k, onCircle(out, -k * GOLDEN), drift, 0);
                if (found > bestLight) { bestLight = found; best = out; }
            }
        }
        look(0.02, 0.6, 0.004);
        look(best - 0.004, best + 0.004, 0.0002);
        return bestLight > 0.01 ? best : NaN;
    }
    var early = [0, 1, 2, 3].map(function (k) { return reach(k, 0.02); });
    var late = [0, 1, 2, 3].map(function (k) { return reach(k, 0.12); });
    check(early.concat(late).every(isFinite), 'every spark is a golden angle further around than the one before, found them at ' + late.join(', '));
    check([1, 2, 3].every(function (k) {
        var middle = onCircle(late[k], -k * GOLDEN);
        var side = onCircle(0.004, 0.25 - k * GOLDEN);
        var on = spark(k, middle, 0.12, 0);
        return on > spark(k, [middle[0] + side[0], middle[1] + side[1]], 0.12, 0) &&
            on > spark(k, [middle[0] - side[0], middle[1] - side[1]], 0.12, 0);
    }), 'the middle of every spark sits on its ray, not beside it');
    var moves = late.map(function (out, k) { return out - early[k]; });
    var closest = Infinity;
    moves.forEach(function (a, i) { moves.forEach(function (b, j) { if (i < j) { closest = Math.min(closest, Math.abs(a - b)); } }); });
    check(moves.every(function (x) { return x > 0; }) && closest > 0.005,
        'each spark drifts out at its own pace, in the same time they moved by ' + moves.map(function (x) { return x.toFixed(4); }).join(', '));
    var first = onCircle(late[0], 0);
    var second = onCircle(late[1], -GOLDEN);
    check(spark(0, first, 0.12, 0) > spark(0, first, 0.12, 0.5) && spark(1, second, 0.12, 0.5) > spark(1, second, 0.12, 0),
        'each spark blinks at its own moment, the second one is bright when the first one is dark');

    // pictures
    var card = testCard();
    same(m.call('picture', card, [0.4, 0.1], 0.25).map(function (x) { return Number(x.toFixed(6)); }), [0.9, 0.7, 0.5, 1],
        'picture: size is half the height, the width follows from the file, up is up');
    same(m.call('picture', card, [0, 0.3], 0.25)[3], 0, 'picture: nothing above the picture');
    same(m.call('picture', card, [0.55, 0], 0.25)[3], 0, 'picture: nothing beside the picture');
    check(isFinite(m.call('picture', card, [0.1, 0.1], 0)[3]), 'a picture of no size does not divide by nothing');
});

group('catalogue: the kinds with their flags, numbers and first look', function () {
    same(Object.keys(blocks.kinds), KIND_ORDER, 'the kinds, in the order of the add a layer dialog');
    same(blocks.families, ['shape', 'pattern', 'effect', 'code'], 'the families');
    same(blocks.defaultSpec('nothing'), null, 'no spec for a kind that does not exist');
    var icons = {};
    KIND_ORDER.forEach(function (id) {
        var kind = blocks.kinds[id];
        var want = EXPECT[id];
        same([kind.id, kind.family], [id, want.family], id + ' knows its id and family');
        check(cleanWords(kind.label) && cleanWords(kind.hint) && kind.label.indexOf('blocks.') < 0 && kind.hint.indexOf('blocks.') < 0,
            id + ' has a label and a one line hint');
        ['knobs', 'emit', 'needs', 'handles', 'describe'].forEach(function (fn) {
            check(typeof kind[fn] === 'function', id + ' has ' + fn + '()');
        });

        // flags
        var ids = want.flags ? want.flags.split(' ') : [];
        var on = want.line.split(' ').slice(1).filter(function (w) { return ids.indexOf(w) >= 0; });
        same(kind.flags.map(function (f) { return f.id; }), ids, id + ' has its flags, in order');
        kind.flags.forEach(function (f) {
            same([f.group, f.on], [GROUP_OF[f.id], on.indexOf(f.id) >= 0], id + ': the group and the start state of ' + f.id);
            check(cleanWords(f.label) && cleanWords(f.hint) && f.label.indexOf('blocks.') < 0 && f.hint.indexOf('blocks.') < 0,
                id + ': the flag ' + f.id + ' has a label and a hint');
        });
        Object.keys(kind.groups).forEach(function (g) {
            same(kind.groups[g].required, NEEDS_A_CHOICE[g], id + ': whether the group ' + g + ' always has a choice');
            check(cleanWords(kind.groups[g].label), id + ': the group ' + g + ' has a label');
            var none = kind.groups[g].none;
            check(NEEDS_A_CHOICE[g] ? none === undefined : cleanWords(none.label) && cleanWords(none.hint),
                id + ': the group ' + g + ' says what no choice means');
        });
        same(Object.keys(kind.groups).sort(), ids.map(function (f) { return GROUP_OF[f]; }).filter(function (g, i, list) {
            return g && list.indexOf(g) === i;
        }).sort(), id + ' lists the groups of its flags');

        // what can follow what
        same(kind.params.map(function (p) { return [p.id, p.drivers]; }), want.params, id + ': the numbers that can follow, and what');
        kind.params.forEach(function (p) {
            check(cleanWords(p.label) && p.label.indexOf('blocks.') < 0, id + ': the number ' + p.id + ' has a label');
            check(typeof p.amount === 'number' && p.span > 0 && Math.abs(p.amount) <= p.span, id + ': a new follow of ' + p.id + ' starts in range');
            same([p.amount, p.span, p.step], FOLLOW_START[p.id], id + ': where a new follow of ' + p.id + ' starts and how far it goes');
        });

        // the layer a person gets when they add one
        var def = blocks.defaultSpec(id);
        same(blocks.printSpecLine(def), '// @layer ' + want.line, id + ' starts with these words');
        same(def, blocks.parseSpecLine('// @layer ' + want.line), id + ': the start spec round trips');
        same([def.follows, def.off], [{}, false], id + ' starts following nothing, switched on');
        same(blocks.knobList(def).map(function (k) { return k.type + ' ' + k.name + ' = ' + blocks.formatValue(k.type, k.def); }), want.knobs,
            id + ' starts with these numbers');
        same(kind.emit(def, { comments: false }), want.code, id + ' starts with this code');
        var chunk = blocks.printChunk({ name: id, spec: def });
        check(chunk.split('\n').every(function (l) { return l.length <= 100; }), id + ': no line of a new layer is longer than 100');
        var comments = kind.emit(def).filter(function (l) { return /^\/\//.test(l); });
        check(comments.length >= 1 && comments.length <= 2 && /^\/\//.test(kind.emit(def)[0]), id + ' explains its code in a line or two');
        if (id !== 'backdrop' && id !== 'trails' && id !== 'code' && id !== 'picture') {
            same(def.binds, { colour: 'mainColor' }, id + ' starts in the main colour of the suit');
        }

        // icon
        var problem = iconProblem(kind.icon);
        check(problem === null, id + ': its icon ' + problem);
        check(!own(icons, kind.icon), id + ' has an icon of its own');
        icons[kind.icon] = true;

        // every number in every way to tick the flags
        var seen = {};
        flagCombos(id).forEach(function (flags) {
            var spec = specWith(id, flags, {}, {});
            blocks.allKnobs(spec).forEach(function (k) {
                seen[k.name] = true;
                var range = (RANGES[id] && RANGES[id][k.name]) || (want.family === 'shape' ? SHAPE_RANGES[k.name] : undefined);
                if (range) { same([k.min, k.max], range, id + ': how far ' + k.name + ' goes'); }
                if (own(HIDDEN_DEFAULTS, k.name)) { same(k.def, HIDDEN_DEFAULTS[k.name], id + ': where ' + k.name + ' starts'); }
                same(k.rate, (RATE[id] || []).indexOf(k.name) >= 0, id + ': whether ' + k.name + ' multiplies time');
                same(k.handle, (HANDLES[want.family === 'shape' ? 'shape' : id] || {})[k.name], id + ': the handle of ' + k.name);
                if (k.name === 'colour' && id !== 'backdrop') { same(k.def, [0.0, 0.35, 1.0], id + ': a loose colour starts as the main colour'); }
            });
            same(blocks.paramList(spec).map(function (p) { return p.id; }),
                kind.params.filter(function (p) { return blocks.allKnobs(spec).some(function (k) { return k.name === p.id; }); })
                    .map(function (p) { return p.id; }), id + ': paramList gives the numbers that are there');
        });
        Object.keys(RANGES[id] || {}).forEach(function (name) { check(seen[name], id + ' never shows its knob ' + name); });
    });

    // what the flags of a shape show and hide
    var hex = blocks.defaultSpec('hexagon');
    function names(spec) { return blocks.knobList(spec).map(function (k) { return k.name; }); }
    same(names(blocks.setFlag(hex, 'around', true)), ['count', 'away', 'orbit', 'size', 'thickness', 'glowSize', 'bright', 'turn'],
        'copies around the middle swap the place for a count, a distance and a ring turn');
    same(names(blocks.setFlag(hex, 'filled', true)), ['at', 'size', 'glowSize', 'bright', 'turn'], 'a filled shape has no line width');
    same(names(blocks.setFlag(hex, 'glow', false)), ['at', 'size', 'thickness', 'bright', 'turn'], 'no glow, no glow size');
    same(names(specOf('hexagon outline glow')), ['at', 'size', 'thickness', 'glowSize', 'bright', 'turn', 'colour'],
        'a loose colour is the last of the kind\'s own numbers');
    same(names(specOf('hexagon outline glow size=bass+sway turn=spin colour:mainColor')),
        ['at', 'size', 'thickness', 'glowSize', 'bright', 'turn', 'sizeBass', 'sizeSway', 'sizeSwaySpeed', 'turnSpeed'],
        'the numbers of a follow come last, number by number, driver by driver');
    var added = {};
    blocks.allKnobs(specOf('spectrum mirror radius=bass+sway bright=boop turn=spin+kick colour:mainColor')).forEach(function (k) {
        if (k.param !== undefined) { added[k.name] = [k.def, k.min, k.max, k.step, k.rate, k.param, k.driver]; }
    });
    same(added, {
        radiusBass: [0.05, -0.5, 0.5, 0.005, false, 'radius', 'bass'], radiusSway: [0.05, -0.5, 0.5, 0.005, false, 'radius', 'sway'],
        radiusSwaySpeed: [0.5, 0, 4, 0.05, true, 'radius', 'sway'], brightBoop: [0.8, -3, 3, 0.05, false, 'bright', 'boop'],
        turnKick: [0.05, -1, 1, 0.005, false, 'turn', 'kick'], turnSpeed: [0.1, -2, 2, 0.01, true, 'turn', 'spin']
    }, 'the numbers a follow adds: where they start, how far they go, and whether they multiply time');
    same(names(specOf('shockwave flash colour:mainColor')), ['speed', 'thickness', 'flash', 'bright'], 'the flash has a strength');
    same(names(specOf('hexgrid lines twinkle colour:mainColor')), ['cells', 'line', 'bright'], 'cell borders alone need no speed');
    same(names(specOf('hexgrid lines cells sound colour:mainColor')), ['cells', 'line', 'amount', 'bright'], 'the sound has no speed');
    same(names(specOf('picture tint image:uPicture')), ['at', 'size', 'turn', 'bright', 'colour'], 'a picture in one colour has a colour');
    same(blocks.allKnobs(blocks.defaultSpec('picture'))[0].bound, 'uPicture', 'the picture itself is a suit slider, never a number');
});

// One SVG path for a 24x24 box -> null when it is sound, else what is wrong with it.
function iconProblem(d) {
    if (typeof d !== 'string' || !d.trim()) { return 'is empty'; }
    if (!/^[Mm]/.test(d)) { return 'does not start with a move'; }
    if (/[^MmLlHhVvCcSsQqTtAaZz0-9\s,.\-]/.test(d)) { return 'holds something that is not path data'; }
    var COUNT = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
    var parts = d.match(/[A-Za-z][^A-Za-z]*/g);
    var x = 0, y = 0, startX = 0, startY = 0;
    for (var p = 0; p < parts.length; p++) {
        var cmd = parts[p].charAt(0);
        var lower = cmd.toLowerCase();
        var relative = cmd === lower;
        var nums = (parts[p].slice(1).match(/-?(?:\d+\.?\d*|\.\d+)/g) || []).map(Number);
        var n = COUNT[lower];
        if (n === 0) {
            if (nums.length) { return 'has numbers after a close'; }
            x = startX;
            y = startY;
            continue;
        }
        if (!nums.length || nums.length % n) { return 'has the wrong count of numbers after ' + cmd; }
        for (var i = 0; i < nums.length; i += n) {
            if (lower === 'h') { x = relative ? x + nums[i] : nums[i]; }
            else if (lower === 'v') { y = relative ? y + nums[i] : nums[i]; }
            else {
                x = relative ? x + nums[i + n - 2] : nums[i + n - 2];
                y = relative ? y + nums[i + n - 1] : nums[i + n - 1];
            }
            if (lower === 'm' && i === 0) { startX = x; startY = y; }
            if (!(x >= -0.01 && x <= 24.01 && y >= -0.01 && y <= 24.01)) { return 'leaves the 24x24 box at ' + x + ', ' + y; }
        }
    }
    return /[Zz]\s*$/.test(d) ? null : 'does not close its last shape, so it can not be filled';
}

group('words: every label, hint, help and note', function () {
    var table = SM.strings.tables.en;
    var keys = Object.keys(table).filter(function (k) { return /^(kit|blocks)\./.test(k); });
    check(keys.length > 250, 'the words of the kit and the catalogue are in the table');
    keys.forEach(function (k) {
        check(cleanWords(table[k]), 'the text of ' + k + ' is empty, untidy, or has a dash or a semicolon: ' + table[k]);
        // a display is a fin and a config uniform is a suit slider in what a person reads
        check(!/\b(bass band|angular velocity|uniforms?|displays?)\b/i.test(table[k]), 'the text of ' + k + ' is not in beginner words: ' + table[k]);
    });

    // the words follow SM.strings.lang at the moment they are read, and the code does not change with them
    var before = blocks.printChunk({ name: 'a', spec: blocks.defaultSpec('hexagon') });
    SM.strings.add('zz', {
        'blocks.kind.hexagon': 'Sechseck', 'blocks.flag.glow': 'Leuchten', 'blocks.help.bright': 'Helligkeit', 'kit.driver.bass': 'Tiefen',
        'kit.rot2D': 'Dreht eine Form', 'kit.signal.beats': 'zaehlt die Takte', 'blocks.noun.hexagon': 'Sechseck'
    });
    SM.strings.lang = 'zz';
    try {
        same(blocks.kinds.hexagon.label, 'Sechseck', 'a kind reads its label in the language of the moment');
        same(blocks.kinds.hexagon.flags.filter(function (f) { return f.id === 'glow'; })[0].label, 'Leuchten', 'so does a flag');
        same(kit.drivers.bass.label, 'Tiefen', 'so does a driver');
        same(kit.functions.rot2D.text.split('\n')[0], '// Dreht eine Form', 'so does the comment above a helper');
        check(/\/\/ zaehlt die Takte$/.test(kit.signals.beats.line), 'so does the comment of a signal');
        same(blocks.kinds.circle.label, 'Circle', 'a text that is not translated falls back on English');
        var after = blocks.printChunk({ name: 'a', spec: blocks.defaultSpec('hexagon') });
        check(after !== before && /\/\/ Helligkeit$/m.test(after), 'the help comments are in that language too');
        check(blocks.sameCode(before, after), 'and the code is the same in every language');
    } finally {
        SM.strings.lang = 'en';
        delete SM.strings.tables.zz;
    }
    same(blocks.kinds.hexagon.label, 'Hexagon', 'back in English');
});

group('the line of words: reading, printing, one true order, refusals', function () {
    // [what a person may have typed, what the tool prints for it]
    var CANON = [
        // a bind can stand before a follow, the tool prints follows first
        ['// @layer hexagon outline glow colour:mainColor turn=spin turnSpeed:spinSpeed',
            '// @layer hexagon outline glow turn=spin colour:mainColor turnSpeed:spinSpeed'],
        ['// @layer hexagon glow outline', '// @layer hexagon outline glow'],
        ['   //   @layer   hexagon   cut rainbow around glow filled  ', '// @layer hexagon filled glow around rainbow cut'],
        ['//@layer hexagon size=beat+bass colour:accentColor outline', '// @layer hexagon outline size=bass+beat colour:accentColor'],
        ['// @layer hexagon off outline', '// @layer hexagon outline off'],
        ['// @layer star turn=spin+sway bright=kick size=sway filled', '// @layer star filled size=sway bright=kick turn=sway+spin'],
        ['// @layer rings brightSwaySpeed:swing thickness=bass bright=sway', '// @layer rings bright=sway thickness=bass brightSwaySpeed:swing'],
        ['// @layer picture tint colour:accentColor image:uLogo', '// @layer picture tint image:uLogo colour:accentColor'],
        ['// @layer spectrum turn=spin bars:barCount radius=bass', '// @layer spectrum radius=bass turn=spin bars:barCount'],
        ['// @layer hexagon outline size:knob thickness:knob', '// @layer hexagon outline size:knob thickness:knob'],
        ['// @layer code off', '// @layer code off'],
        ['// @layer code', '// @layer code'],
        ['// @layer trails keep:trailKeep', '// @layer trails keep:trailKeep'],
        // a choice that has to be made is made for a line that leaves it out
        ['// @layer hexagon', '// @layer hexagon outline'],
        ['// @layer star glow', '// @layer star filled glow'],
        ['// @layer hexgrid lines cells', '// @layer hexgrid lines cells twinkle'],
        ['// @layer picture over', '// @layer picture over image:uPicture'],
        // words for something that is not showing right now are kept for when it comes back
        ['// @layer hexagon outline rainbow colour:mainColor', '// @layer hexagon outline rainbow colour:mainColor'],
        ['// @layer hexagon outline away=bass orbit=spin orbitSpeed:ringSpeed',
            '// @layer hexagon outline away=bass orbit=spin orbitSpeed:ringSpeed'],
        ['// @layer star filled thickness:lineWidth', '// @layer star filled thickness:lineWidth']
    ];
    CANON.forEach(function (pair) {
        var spec = blocks.parseSpecLine(pair[0]);
        if (!check(spec !== null, 'this line should be understood: ' + pair[0])) { return; }
        same(blocks.printSpecLine(spec), pair[1], 'the one true order of: ' + pair[0]);
        same(blocks.parseSpecLine(pair[1]), spec, 'reading the printed line gives the first reading: ' + pair[0]);
        var chunk = blocks.printChunk({ name: 'x', spec: spec });
        compileLater(spec.kind, pair[1], 'file', assemble([{ spec: spec, chunk: chunk }]));
    });

    var spec = blocks.parseSpecLine('// @layer hexagon outline glow turn=spin colour:mainColor turnSpeed:spinSpeed off');
    same(spec, {
        kind: 'hexagon', flags: ['outline', 'glow'], follows: { turn: ['spin'] },
        binds: { colour: 'mainColor', turnSpeed: 'spinSpeed' }, off: true
    }, 'the shape of a spec');

    // [a line the tool must not claim to understand, why]
    var REFUSED = [
        ['// @layer', 'no kind'],
        ['// @layer blob', 'a kind that does not exist'],
        ['// @layer Hexagon outline', 'a kind in the wrong case'],
        ['// @layer hexagon sparkle', 'a flag that does not exist'],
        ['// @layer hexagon hex', 'a flag of another kind'],
        ['// @layer backdrop over', 'a flag on a kind that has none'],
        ['// @layer hexagon filled outline', 'two flags of one group'],
        ['// @layer hexagon outline over cut', 'two flags of one group'],
        ['// @layer hexgrid lines twinkle wave', 'two flags of one group'],
        ['// @layer hexagon outline glow glow', 'a flag twice'],
        ['// @layer circle outline turn=spin', 'a follow on a number the kind does not have'],
        ['// @layer rings size=bass', 'a follow on a number the kind does not have'],
        ['// @layer shockwave bright=bass', 'a follow on a kind where nothing follows'],
        ['// @layer hexagon outline thickness=bass', 'a follow on a knob that can not follow'],
        ['// @layer hexagon outline size=spin', 'a driver the number does not accept'],
        ['// @layer hexagon outline bright=spin', 'a driver the number does not accept'],
        ['// @layer hexagon outline size=wobble', 'a driver that does not exist'],
        ['// @layer hexagon outline size=', 'a follow of nothing'],
        ['// @layer hexagon outline size=bass+', 'a follow that ends in a plus'],
        ['// @layer hexagon outline size=bass+bass', 'a driver twice'],
        ['// @layer hexagon outline size=bass size=beat', 'a number that follows twice'],
        ['// @layer hexagon outline size=bass,beat', 'drivers joined by a comma'],
        ['// @layer hexagon outline colour:main-color', 'a bind to a name that is not an identifier'],
        ['// @layer hexagon outline colour:main_color', 'a bind to a name with an underscore'],
        ['// @layer hexagon outline colour:9lives', 'a bind to a name that starts with a digit'],
        ['// @layer hexagon outline colour:', 'a bind to nothing'],
        ['// @layer hexagon outline colour:a:b', 'a bind with two colons'],
        ['// @layer hexagon outline colour:iTime', 'a bind to a name of the engine'],
        ['// @layer hexagon outline colour:prevFrame', 'a bind to a name of the engine'],
        ['// @layer hexagon outline colour:iMouse', 'a bind to a Shadertoy name'],
        ['// @layer hexagon outline colour:iChannel3', 'a bind to a channel'],
        ['// @layer hexagon outline size:spinPhase', 'a bind to a name that ends in Phase'],
        ['// @layer hexagon outline size:spinCycles', 'a bind to a name that ends in Cycles'],
        ['// @layer hexagon outline size:float', 'a bind to a word of GLSL'],
        ['// @layer hexagon outline size:smoothstep', 'a bind to a function of GLSL'],
        ['// @layer hexagon outline size:uv', 'a bind to a name of main()'],
        ['// @layer hexagon outline size:d', 'a bind to a name the block declares'],
        ['// @layer hexagon outline size:TAU', 'a bind to TAU'],
        ['// @layer hexagon outline size:sdHexagon', 'a bind to the name of a helper'],
        ['// @layer hexagon outline size:bass', 'a bind to the name of a signal'],
        ['// @layer hexagon outline wobble:mainColor', 'a bind of a knob the kind does not have'],
        ['// @layer circle outline turn:myTurn', 'a bind of a knob the kind does not have'],
        ['// @layer hexagon outline colour:mainColor colour:accentColor', 'a knob bound twice'],
        ['// @layer hexagon outline size:mainColor', 'a number bound to a colour of the suit'],
        ['// @layer hexagon outline colour:bpm', 'a colour bound to a number of the suit'],
        ['// @layer hexagon outline size:knob colour:knob', 'one suit slider as a number and as a colour'],
        ['// @layer hexagon outline size:bright', 'a suit slider named like a number the block prints'],
        ['// @layer hexgrid lines cells twinkle bright:amount', 'a suit slider named like a number the block prints'],
        ['// @layer picture over image:9', 'a picture from a name that is not an identifier'],
        ['// @layer picture over image:iChannel0', 'a picture from the sound'],
        ['// @layer code glow', 'words on a hand written layer'],
        ['// @layer code colour:mainColor', 'words on a hand written layer'],
        ['// @layer code amount:myAmount', 'words on a hand written layer'],
        ['// @layer hexagon outline off off', 'off twice'],
        ['// @layer hexagon outline OFF', 'off in capitals'],
        ['@layer hexagon outline', 'not a comment'],
        ['// @layers hexagon outline', 'not the @layer word'],
        ['// layer hexagon outline', 'not the @layer word'],
        ['// @layerhexagon', 'no space after @layer'],
        ['// ---- ring: hexagon outline', 'a name line'],
        ['        vec2 p = uv; // @layer hexagon outline', 'code before the comment'],
        ['', 'an empty line']
    ];
    REFUSED.forEach(function (pair) {
        same(blocks.parseSpecLine(pair[0]), null, 'this line has ' + pair[1] + ' and must not be understood: ' + pair[0]);
    });
    [null, undefined, 42, {}].forEach(function (x) { same(blocks.parseSpecLine(x), null, 'something that is not a line is not understood'); });

    // the same refusals when a spec comes from the page instead of a file: cleanSpec drops what does not hold
    same(blocks.cleanSpec({ kind: 'blob' }), null, 'no spec for a kind that does not exist');
    same(blocks.cleanSpec({ kind: 'hexagon' }), specOf('hexagon outline'), 'a bare kind gets its choices made');
    same(blocks.cleanSpec({
        kind: 'hexagon', flags: ['cut', 'sparkle', 'over', 'glow', 'outline', 'filled'],
        follows: { size: ['spin', 'beat', 'bass'], wobble: ['bass'] },
        binds: { colour: 'main-color', size: 'mySize', nothing: 'x', bright: 'float' }, off: 1
    }), specOf('hexagon filled glow over size=bass+beat size:mySize off'), 'cleanSpec keeps what holds, in order');
    var kept = { kind: 'hexagon', flags: ['glow', 'outline'], follows: { size: ['beat', 'bass'] }, binds: { colour: 'mainColor' }, off: false };
    var copy = JSON.stringify(kept);
    blocks.cleanSpec(kept);
    blocks.printSpecLine(kept);
    blocks.printChunk({ name: 'x', spec: kept });
    same(JSON.stringify(kept), copy, 'a spec that is handed in is never changed');
    var threw = false;
    try { blocks.printSpecLine({ kind: 'blob' }); } catch (e) { threw = true; }
    check(threw, 'printing a spec of a kind that does not exist is an error, not a guess');

    // why a name can't be a suit slider
    same(blocks.bindNameProblem('spinSpeed'), null, 'a plain name is fine');
    same(blocks.bindNameProblem('uLogo2'), null, 'a name with a digit is fine');
    [['', 'empty'], [undefined, 'empty'], ['a b', 'shape'], ['a_b', 'shape'], ['2fast', 'shape'], ['iBoop', 'engine'], ['fragColor', 'engine'],
        ['bpmPhase', 'engine'], ['iFrame', 'engine'], ['iChannel7', 'engine'], ['wobblePhase', 'sum'], ['wobbleCycles', 'sum'], ['vec3', 'glsl'],
        ['half', 'glsl'], ['sample', 'glsl'], ['texture', 'glsl'], ['glPosition', 'glsl'], ['col', 'tool'], ['aa', 'tool'], ['wave', 'tool'],
        ['hexCell', 'tool'], ['kick', 'tool'], ['AUDIO_TOP_HZ', 'shape']].forEach(function (pair) {
        var problem = blocks.bindNameProblem(pair[0]);
        check(problem !== null && problem.code === pair[1] && cleanWords(problem.message),
            'the name "' + pair[0] + '" should be refused as ' + pair[1] + ', got ' + JSON.stringify(problem));
    });
});

group('expressions: binds and follows go through one place', function () {
    function value(line, name) { return blocks.valueExpr(specOf(line), name); }
    function one(line, name) { return blocks.knobExpr(specOf(line), name); }
    same(value('hexagon outline size=bass+beat', 'size'), 'size + sizeBass * bass + sizeBeat * beat', 'base first, then driver by driver');
    same(value('hexagon outline size=beat+bass', 'size'), 'size + sizeBass * bass + sizeBeat * beat',
        'in the order of the table, whatever was typed');
    same(value('hexagon outline turn=spin', 'turn'), 'turn + (turnSpeed * iTime)', 'spin adds (speed * iTime)');
    same(value('hexagon outline turn=spin turnSpeed:spinSpeed', 'turn'), 'turn + spinSpeedPhase', 'a bound speed is the sum the suit keeps');
    same(value('hexagon outline bright=sway', 'bright'), 'bright + brightSway * sin(TAU * (brightSwaySpeed * iTime))', 'sway');
    same(value('hexagon outline bright=sway brightSwaySpeed:swing brightSway:far', 'bright'), 'bright + far * sin(TAU * swingPhase)', 'sway, bound');
    same(value('hexagon outline size=boop+kick', 'size'), 'size + sizeBoop * iBoop + sizeKick * kick', 'boop reads iBoop, kick the signal');
    same(value('hexagon outline size=mids+highs+level', 'size'), 'size + sizeMids * mids + sizeHighs * highs + sizeLevel * level', 'the sounds');
    same(value('hexagon outline size=bass size:mySize sizeBass:punch', 'size'), 'mySize + punch * bass', 'a bound base and a bound amount');
    same(value('hexagon outline turn=bass+beat+boop+kick+sway+spin', 'turn'),
        'turn + turnBass * bass + turnBeat * beat + turnBoop * iBoop + turnKick * kick + ' +
        'turnSway * sin(TAU * (turnSwaySpeed * iTime)) + (turnSpeed * iTime)',
        'everything at once');
    same(value('hexagon outline', 'size'), 'size', 'a number that follows nothing is its own name');
    same(value('hexagon outline colour:accentColor', 'colour'), 'accentColor', 'a bound colour is the suit slider');
    same(value('hexagon outline', 'colour'), 'colour', 'a loose colour is its own name');
    same(value('rings', 'speed'), '(speed * iTime)', 'a number that multiplies time is written in the idiom');
    same(value('rings speed:ringSpeed', 'speed'), 'ringSpeedPhase', 'and bound it is the sum');
    same(one('rings speed:ringSpeed', 'speed'), 'ringSpeedPhase', 'knobExpr gives one knob as the code uses it');
    same(one('hexagon outline size=bass', 'size'), 'size', 'knobExpr leaves the follows out');
    same(one('sparks twinkle:blink', 'twinkle'), 'blinkPhase', 'every rate knob can be a suit slider');
    same(one('picture over image:uLogo', 'image'), 'uLogo', 'the picture is the name of its sampler');
    same(value('hexagon outline rainbow size=bass away=beat', 'away'), 'away', 'a follow that is not showing adds nothing');

    // every kind writes every number through that one place (a hand written layer has no words)
    KIND_ORDER.forEach(function (id) {
        if (id === 'code') { return; }
        flagCombos(id).forEach(function (flags) {
            var binds = util.deepClone(specWith(id, flags, {}, {}).binds);
            var follows = {};
            blocks.kinds[id].params.forEach(function (p) { follows[p.id] = p.drivers.slice(); });
            var busy = specWith(id, flags, follows, {});
            blocks.allKnobs(busy).forEach(function (k) { if (k.type !== 'sampler2D') { binds[k.name] = sliderFor(k); } });
            var bound = specWith(id, flags, follows, binds);
            var code = blocks.kinds[id].emit(bound, { comments: false }).join('\n');
            var used = identifiers(code);
            check(blocks.knobList(bound).length === 0, id + ': with every number bound nothing is printed as a number');
            blocks.allKnobs(bound).forEach(function (k) {
                if (k.type === 'sampler2D') { return; }
                check(!used[k.name], id + ': ' + k.name + ' is bound and the code still says ' + k.name + ' (' + flags.join(' ') + ')');
                if (!code.length) { return; }
                check(k.rate ? used[k.bound + 'Phase'] && (!used[k.bound] || id === 'sweep') : used[k.bound],
                    id + ': the code does not read the suit slider of ' + k.name + ' (' + flags.join(' ') + ')');
            });
        });
    });
});

KIND_ORDER.forEach(function (id) {
    group('layers: ' + id, function () {
        var list = variations(id);
        check(list.length >= (id === 'code' || id === 'trails' ? 3 : 20), id + ' is tried in ' + list.length + ' ways');
        list.forEach(function (v) { checkVariation(id, v); });
        current.name += ' in ' + list.length + ' ways';
    });
});

group('layers: the code each flag gives', function () {
    var HEX = 'float d = outline(sdHexagon(p, size), thickness);';
    // the lines of a ring of copies: how the ring sits, how a copy is turned, how far its border is
    function copies(orbit, away, turned, d) {
        return ['float d = 10.0;', 'for (int i = 0; i < 2; i++) {',
            '    vec2 p = around(rot2D(uv, TAU * ' + orbit + '), count, i) - vec2(0.0, ' + away + ');'
        ].concat(turned ? ['    p = rot2D(p, TAU * turn);'] : [], ['    d = min(d, ' + d + ');', '}']);
    }
    var RAINBOW = 'vec3 c = hue(atan(uv.x, uv.y) / TAU + 0.1 * iTime);';
    var RING = 'float d = outline(mod(r - (speed * iTime), spacing) - 0.5 * spacing, thickness);';
    var DIM = 'float dim = 1.0 - fade * 2.0 * r;';
    var WAVE = 'float d = outline(r - speed * bt, thickness);';
    var CELL = 'vec3 h = hexCell(uv * cells);';
    var EDGE = 'float edge = fill(h.z - 0.5 * line, aa * cells);';
    var TWINKLE = 'float wave = abs(fract(hash21(h.xy) + (speed * iTime)) * 2.0 - 1.0);';
    var LIT = 'float lit = clamp((wave + amount - 1.0) * 4.0, 0.0, 1.0) * (1.0 - edge);';
    var BEAM = EXPECT.sweep.code.slice(0, 4);
    var BARS = 'float m = soundBars(p, bars, radius, height * audioReact, gap, true, aa);';
    var SPARKS = 'float m = sparks(uv, amount, size, (speed * iTime), (twinkle * iTime));';
    var PIC = 'vec4 pic = picture(uPicture, p, size);';
    var GREY = 'float m = dot(pic.rgb, vec3(0.299, 0.587, 0.114)) * pic.a;';
    // the same warning as above: these lines are what keeps a saved layer the tool's own
    var CASES = [
        ['hexagon filled colour:mainColor', [TURNED, 'float d = sdHexagon(p, size);', 'col += mainColor * bright * fill(d, aa);']],
        ['hexagon outline colour:mainColor', [TURNED, HEX, 'col += mainColor * bright * fill(d, aa);']],
        ['hexagon outline glow', [TURNED, HEX, 'col += colour * bright * (fill(d, aa) + 0.6 * glow(d, glowSize));']],
        ['hexagon outline glow rainbow', [TURNED, HEX, RAINBOW, 'col += c * bright * (fill(d, aa) + 0.6 * glow(d, glowSize));']],
        ['hexagon outline glow over colour:mainColor',
            [TURNED, HEX, 'col = mix(col, mainColor * bright, min(fill(d, aa) + 0.6 * glow(d, glowSize), 1.0));']],
        ['hexagon outline glow cut colour:mainColor',
            [TURNED, HEX, 'col *= 1.0 - clamp(bright * (fill(d, aa) + 0.6 * glow(d, glowSize)), 0.0, 1.0);']],
        ['hexagon filled over colour:mainColor', [TURNED, 'float d = sdHexagon(p, size);', 'col = mix(col, mainColor * bright, fill(d, aa));']],
        ['hexagon filled cut colour:mainColor', [TURNED, 'float d = sdHexagon(p, size);', 'col *= 1.0 - clamp(bright * fill(d, aa), 0.0, 1.0);']],
        ['hexagon outline glow around colour:mainColor',
            copies('orbit', 'away', true, 'outline(sdHexagon(p, size), thickness)').concat([SHAPE_LIGHT])],
        ['circle filled glow around colour:mainColor', copies('orbit', 'away', false, 'length(p) - size').concat([SHAPE_LIGHT])],
        ['square filled around size=bass colour:mainColor', ['float s = size + sizeBass * bass;'].concat(
            copies('orbit', 'away', true, 'sdBox(p, vec2(s), corner * s)'), ['col += mainColor * bright * fill(d, aa);'])],
        ['arc colour:mainColor', [TURNED, 'float d = sdArc(p, size, opening, thickness);', 'col += mainColor * bright * fill(d, aa);']],
        ['rings colour:mainColor', [RING, DIM, 'col += mainColor * bright * dim * fill(d, aa);']],
        ['rings hex glow colour:mainColor', [
            'vec2 q = abs(uv);',
            'float ring = max(q.y, 0.8660254 * q.x + 0.5 * q.y);',
            'float d = outline(mod(ring - (speed * iTime), spacing) - 0.5 * spacing, thickness);',
            'float dim = 1.0 - fade * 2.0 * ring;',
            'col += mainColor * bright * dim * (fill(d, aa) + 0.6 * glow(d, glowSize));'
        ]],
        ['rings inward glow colour:mainColor', [
            'float d = outline(mod(r + (speed * iTime), spacing) - 0.5 * spacing, thickness);', DIM,
            'col += mainColor * bright * dim * (fill(d, aa) + 0.6 * glow(d, glowSize));'
        ]],
        ['rings glow rainbow', [RING, DIM, RAINBOW, 'col += c * bright * dim * (fill(d, aa) + 0.6 * glow(d, glowSize));']],
        ['rings glow over colour:mainColor',
            [RING, DIM, 'col = mix(col, mainColor * bright, min(dim * (fill(d, aa) + 0.6 * glow(d, glowSize)), 1.0));']],
        ['rings glow cut colour:mainColor',
            [RING, DIM, 'col *= 1.0 - clamp(bright * dim * (fill(d, aa) + 0.6 * glow(d, glowSize)), 0.0, 1.0);']],
        ['shockwave hex colour:mainColor', ['float d = outline(sdHexagon(uv, speed * bt), thickness);', 'col += mainColor * bright * fill(d, aa);']],
        ['shockwave flash colour:mainColor', [WAVE, 'col += mainColor * bright * (fill(d, aa) + flash * exp(-6.0 * bt));']],
        ['shockwave rainbow', [WAVE, RAINBOW, 'col += c * bright * fill(d, aa);']],
        ['shockwave over colour:mainColor', [WAVE, 'col = mix(col, mainColor * bright, fill(d, aa));']],
        ['shockwave cut colour:mainColor', [WAVE, 'col *= 1.0 - clamp(bright * fill(d, aa), 0.0, 1.0);']],
        ['hexgrid lines twinkle colour:mainColor', [CELL, EDGE, 'col += mainColor * bright * edge;']],
        ['hexgrid cells twinkle colour:mainColor', [CELL, EDGE, TWINKLE, LIT, 'col += mainColor * bright * lit;']],
        ['hexgrid twinkle colour:mainColor', []],
        ['hexgrid lines cells wave colour:mainColor', [CELL, EDGE,
            'float wave = abs(fract(4.0 * length(h.xy) / cells - (speed * iTime)) * 2.0 - 1.0);', LIT,
            'col += mainColor * bright * (edge + 0.6 * lit);']],
        ['hexgrid lines cells sound colour:mainColor', [CELL, EDGE,
            'float wave = texture(iChannel0, vec2(0.14 + 1.7 * length(h.xy) / cells, 0.25)).r * audioReact;', LIT,
            'col += mainColor * bright * (edge + 0.6 * lit);']],
        ['hexgrid lines cells twinkle over colour:mainColor', [CELL, EDGE, TWINKLE, LIT, 'col = mix(col, mainColor * bright, edge + 0.6 * lit);']],
        ['hexgrid lines cells twinkle cut colour:mainColor',
            [CELL, EDGE, TWINKLE, LIT, 'col *= 1.0 - clamp(bright * (edge + 0.6 * lit), 0.0, 1.0);']],
        ['sweep colour:mainColor', BEAM.concat(['col += mainColor * bright * max(beam, fill(d - aa, aa));'])],
        ['sweep glow over colour:mainColor',
            BEAM.concat(['col = mix(col, mainColor * bright, min(max(beam, fill(d - aa, aa)) + 0.6 * glow(d, glowSize), 1.0));'])],
        ['sweep glow cut colour:mainColor',
            BEAM.concat(['col *= 1.0 - clamp(bright * (max(beam, fill(d - aa, aa)) + 0.6 * glow(d, glowSize)), 0.0, 1.0);'])],
        ['spectrum colour:mainColor', ['vec2 p = rot2D(uv, TAU * turn);',
            'float m = soundBars(p, bars, radius, height * audioReact, gap, false, aa);', 'col += mainColor * bright * m;']],
        ['spectrum mirror rainbow', ['vec2 p = rot2D(uv, TAU * turn);', BARS, RAINBOW, 'col += c * bright * m;']],
        ['spectrum mirror over colour:mainColor', ['vec2 p = rot2D(uv, TAU * turn);', BARS, 'col = mix(col, mainColor * bright, m);']],
        ['spectrum mirror cut colour:mainColor', ['vec2 p = rot2D(uv, TAU * turn);', BARS, 'col *= 1.0 - clamp(bright * m, 0.0, 1.0);']],
        ['sparks rainbow', [SPARKS, RAINBOW, 'col += c * bright * m;']],
        ['sparks over colour:mainColor', [SPARKS, 'col = mix(col, mainColor * bright, min(m, 1.0));']],
        ['sparks cut colour:mainColor', [SPARKS, 'col *= 1.0 - clamp(bright * m, 0.0, 1.0);']],
        ['picture image:uPicture', [TURNED, PIC, 'col += pic.rgb * bright * pic.a;']],
        ['picture cut image:uPicture', [TURNED, PIC, 'col *= 1.0 - clamp(bright * pic.a, 0.0, 1.0);']],
        ['picture tint image:uPicture colour:mainColor', [TURNED, PIC, GREY, 'col += mainColor * bright * m;']],
        ['picture tint over image:uPicture colour:mainColor', [TURNED, PIC, GREY, 'col = mix(col, mainColor * bright, m);']],
        ['picture tint cut image:uPicture colour:mainColor', [TURNED, PIC, GREY, 'col *= 1.0 - clamp(bright * m, 0.0, 1.0);']],
        // what follows and binds do to those lines
        ['hexagon outline glow size=bass+beat bright=kick turn=sway+spin colour:accentColor turnSpeed:spinSpeed', [
            'vec2 p = rot2D(uv - at, TAU * (turn + turnSway * sin(TAU * (turnSwaySpeed * iTime)) + spinSpeedPhase));',
            'float d = outline(sdHexagon(p, size + sizeBass * bass + sizeBeat * beat), thickness);',
            'col += accentColor * (bright + brightKick * kick) * (fill(d, aa) + 0.6 * glow(d, glowSize));'
        ]],
        ['heart filled glow around away=bass orbit=spin colour:mainColor',
            copies('(orbit + (orbitSpeed * iTime))', 'away + awayBass * bass', true, 'sdHeart(p, size)').concat([SHAPE_LIGHT])],
        ['rings glow thickness=bass speed:ringSpeed colour:mainColor', [
            'float d = outline(mod(r - ringSpeedPhase, spacing) - 0.5 * spacing, thickness + thicknessBass * bass);', DIM,
            'col += mainColor * bright * dim * (fill(d, aa) + 0.6 * glow(d, glowSize));'
        ]],
        ['sweep glow turnSpeed:radarSpeed colour:mainColor', [
            'vec2 p = rot2D(uv, TAU * radarSpeedPhase);',
            BEAM[1],
            'float behind = fract(atan(radarSpeed < 0.0 ? -p.x : p.x, p.y) / TAU);',
            BEAM[3],
            'col += mainColor * bright * (max(beam, fill(d - aa, aa)) + 0.6 * glow(d, glowSize));'
        ]],
        ['spectrum mirror radius=bass turn=spin colour:mainColor', [
            'vec2 p = rot2D(uv, TAU * (turn + (turnSpeed * iTime)));',
            'float m = soundBars(p, bars, radius + radiusBass * bass, height * audioReact, gap, true, aa);',
            'col += mainColor * bright * m;'
        ]],
        ['sparks speed:driftSpeed twinkle:blinkSpeed amount:sparkCount colour:mainColor', [
            'float m = sparks(uv, sparkCount, size, driftSpeedPhase, blinkSpeedPhase);', 'col += mainColor * bright * m;'
        ]],
        ['backdrop bright=level colour:accentColor', [
            'col += accentColor * (bright + brightLevel * level) * (1.0 + centre * (1.0 - smoothstep(0.0, 0.5, r)));'
        ]],
        ['picture over image:uLogo size=beat', [TURNED, 'vec4 pic = picture(uLogo, p, size + sizeBeat * beat);',
            'col = mix(col, pic.rgb * bright, pic.a);']],
        ['trails keep:trailKeep twist:trailTwist', [
            'vec2 q = rot2D(uv, TAU * trailTwist) / zoom;',
            'vec3 old = texture(prevFrame, clamp(q + 0.5, 0.0, 1.0)).rgb;',
            'col = max(col, old * trailKeep - 0.004);'
        ]]
    ];
    CASES.forEach(function (c) {
        var spec = specOf(c[0]);
        if (!check(spec !== null, 'this line should be understood: ' + c[0])) { return; }
        same(blocks.kinds[spec.kind].emit(spec, { comments: false }), c[1], 'the code of: ' + c[0]);
        compileLater(spec.kind, blocks.printSpecLine(spec), 'file', assemble([{ spec: spec, chunk: blocks.printChunk({ name: 'x', spec: spec }) }]));
    });
});

group('layers: what they draw, run in Node one spot at a time', function () {
    var MAIN = [1, 0.5, 0.25];
    var DARK = [0, 0, 0];
    var GREY = ['backdrop', { colour: 'vec3(0.5, 0.5, 0.5)', centre: '0.0', bright: '1.0' }];
    function times(colour, k) { return colour.map(function (x) { return x * k; }); }

    // a new shape: the dot a person drags for its size sits on its border
    SHAPES.forEach(function (id) {
        var spec = blocks.defaultSpec(id);
        var m = paint([[EXPECT[id].line]]);
        var handle = blocks.kinds[id].handles(spec).filter(function (h) { return h.type === 'radius'; })[0];
        var dot = blocks.handlePoint(spec, handle, {});
        var far = Math.hypot(dot[0], dot[1]);
        function shifted(by) { return [dot[0] * (far + by) / far, dot[1] * (far + by) / far]; }
        if (spec.flags.indexOf('filled') >= 0) {
            lit(m, shifted(-0.01), 1.59, 1.61, id + ': right inside of its size dot the shape is filled and glows');
            lit(m, shifted(0.006), 0.4, 0.6, id + ': right outside of its size dot only the glow is left');
            lit(m, [0, 0], 1.59, 1.61, id + ': it is filled to the middle');
        } else {
            lit(m, dot, 1.59, 1.61, id + ': its size dot sits on the bright line');
            lit(m, shifted(-0.03), 0.2, 0.6, id + ': the line is thin, inside of it only the glow is left');
            lit(m, shifted(0.03), 0.2, 0.6, id + ': the line is thin, outside of it only the glow is left');
            lit(m, [0, 0], 0, 0.1, id + ': it is hollow');
        }
        lit(m, [-0.33, -0.33], 0, 0.05, id + ': the glow is gone far from the shape');
    });

    // turning, moving, copying
    var triangle = 'triangle filled colour:mainColor';
    var up = paint([[triangle]]);
    shows(up, [0, 0.25], MAIN, 'a new triangle points up');
    shows(up, [-0.25, 0], DARK, 'a new triangle does not point left');
    var left = paint([[triangle, { turn: '0.25' }]]);
    shows(left, [-0.25, 0], MAIN, 'a quarter turn is counter clockwise, so the triangle points left');
    shows(left, [0, 0.25], DARK, 'a triangle that points left does not point up');
    shows(left, [0.25, 0], DARK, 'a triangle that points left does not point right');
    var moved = paint([['circle filled colour:mainColor', { at: 'vec2(0.1, -0.05)', size: '0.1' }]]);
    shows(moved, [0.1, -0.05], MAIN, 'at is where the middle of a shape sits');
    shows(moved, [0.19, -0.05], MAIN, 'size is the radius of a circle');
    shows(moved, [0.21, -0.05], DARK, 'size is the radius of a circle, no more');
    shows(moved, [0, 0.1], DARK, 'a moved circle is gone from where it was');

    var ring = { size: '0.03', count: '6', away: '0.25', orbit: '0.0' };
    var six = paint([['triangle filled around colour:mainColor', ring]]);
    for (var k = 0; k < 6; k++) { shows(six, onCircle(0.25, k / 6), MAIN, 'copy ' + k + ' of 6 sits on the ring, the first one straight up'); }
    shows(six, onCircle(0.25, 1 / 12), DARK, 'there is nothing between two copies');
    shows(six, [0, 0], DARK, 'there is nothing in the middle of the ring');
    shows(six, [0, 0.3], MAIN, 'the top of a copy points away from the middle');
    shows(six, [0, 0.2], DARK, 'the bottom of a copy points to the middle');
    shows(six, [0, -0.3], MAIN, 'the top of the copy at the bottom points down');
    shows(six, [0, -0.2], DARK, 'the bottom of the copy at the bottom points up');
    var orbit = paint([['triangle filled around colour:mainColor', Object.assign({}, ring, { orbit: '0.0833333' })]]);
    shows(orbit, onCircle(0.25, -1 / 12), MAIN, 'orbit turns the ring counter clockwise');
    shows(orbit, [0, 0.25], DARK, 'a turned ring has left its old place');
    var three = paint([['triangle filled around colour:mainColor', Object.assign({}, ring, { count: '3' })]]);
    shows(three, onCircle(0.25, 1 / 3), MAIN, 'count says how many copies there are');
    shows(three, onCircle(0.25, 1 / 6), DARK, 'count says how many copies there are, no more');
    // straight bars that are longer than a sixth of the ring
    var bars = paint([['bar filled around colour:mainColor', { size: '0.19', width: '0.02', count: '6', away: '0.25', orbit: '0.0' }]]);
    shows(bars, [0.18, 0.25], MAIN, 'a big copy goes on where the slice of the next one starts');
    shows(bars, [-0.18, 0.25], MAIN, 'a big copy goes on into the slice before it');
    shows(bars, [0.22, 0.25], DARK, 'a big copy ends where it should');

    // the three ways to mix with what is below, here a grey sheet
    var hexagon = 'hexagon filled glow';
    var added = paint([GREY, [hexagon + ' colour:mainColor']]);
    shows(added, [0, 0], [0.5 + 1.6, 0.5 + 0.8, 0.5 + 0.4], 'a layer adds its light to what is below');
    var over = paint([GREY, [hexagon + ' over colour:mainColor']]);
    shows(over, [0, 0], MAIN, 'over paints its own colour, no more and no less');
    lit(over, [0.45, 0], 0.5, 0.51, 'over leaves the rest alone');
    var cut = paint([GREY, [hexagon + ' cut colour:mainColor', { bright: '3.0' }]]);
    shows(cut, [0, 0], DARK, 'cut makes a hole, and never less than black');
    lit(cut, [0.45, 0], 0.49, 0.5, 'cut leaves the rest alone');
    shows(paint([GREY, ['rings glow over colour:mainColor']]), [0.06, 0], times(MAIN, 0.8),
        'rings painted over do not get brighter than their colour');
    shows(paint([GREY, ['sweep glow over colour:mainColor']]), [0, 0.25], times(MAIN, 0.9), 'a radar beam painted over does not either');
    var off = paint([GREY, [hexagon + ' colour:mainColor off']]);
    spots(12).forEach(function (s) { shows(off, s, [0.5, 0.5, 0.5], 'a layer that is switched off draws nothing'); });

    // colours
    var rainbow = paint([['circle filled rainbow', { size: '0.3' }]]);
    shows(rainbow, onCircle(0.1, 0), [1, 0, 0], 'a rainbow is red at the top');
    shows(rainbow, onCircle(0.1, 1 / 3), [0, 1, 0], 'a rainbow is green a third of the way around');
    shows(rainbow, onCircle(0.1, 2 / 3), [0, 0, 1], 'a rainbow is blue two thirds of the way around');
    shows(paint([['circle filled rainbow', { size: '0.3' }]], { iTime: 10 / 3 }), onCircle(0.1, 0), [0, 1, 0], 'a rainbow turns with the time');
    shows(paint([['circle filled colour:accentColor']]), [0, 0], [0.25, 0.5, 1], 'a colour can be the accent colour of the suit');
    shows(paint([['circle filled colour:paint']], { paint: [0.2, 0.4, 0.6] }), [0, 0], [0.2, 0.4, 0.6], 'or a suit slider of its own');
    shows(paint([['circle filled', { colour: 'vec3(0.9, 0.1, 0.3)' }]]), [0, 0], [0.9, 0.1, 0.3], 'or a number in the block');

    // what a number can follow: the circle has radius 0.2 and grows to 0.28 when its driver is 1
    function grows(driver, inputs) { return paint([['circle filled size=' + driver + ' colour:mainColor']], inputs).at(0, 0.25)[0]; }
    same([grows('bass', { iChannel0: flatSound(1) }), grows('bass', {}), grows('bass', { iChannel0: flatSound(1), audioReact: 0 })], [1, 0, 0],
        'bass follows the sound, and the audioReact slider of the suit can switch that off');
    [['bass', 0, 150], ['mids', 150, 800], ['highs', 800, 99999]].forEach(function (band, n, bands) {
        bands.forEach(function (sound) {
            same(grows(band[0], { iChannel0: bandSound(sound[1], sound[2]) }), sound === band ? 1 : 0,
                band[0] + ' with sound from ' + sound[1] + ' to ' + sound[2] + ' Hz only');
        });
    });
    same([grows('level', { iChannel0: flatSound(1) }), grows('level', {})], [1, 0], 'level follows all the sound');
    same([grows('beat', { bpmPhase: 120 }), grows('beat', { bpmPhase: 119.9 })], [1, 0], 'beat is 1 on the beat and gone before the next one');
    same([grows('boop', { iBoop: 1 }), grows('boop', {})], [1, 0], 'boop is on while the nose is booped');
    var kicks = [{ iBoopTime: 1e-9, iTime: 5 }, { iBoopTime: 1, iTime: 5 }, {}, { iBoopTime: 7, iTime: 5 }, { iBoopTime: 0, iTime: 5 }];
    same(kicks.map(function (inputs) { return grows('kick', inputs); }), [1, 0, 0, 0, 0],
        'kick is 1 right at the boop, fades fast, and neither a boop from before the start nor an input nobody fills counts');
    same([grows('sway', { iTime: 0.5 }), grows('sway', { iTime: 1.5 })], [1, 0], 'sway goes up and down in time');
    same([grows('bass+beat', { iChannel0: flatSound(0.5), bpmPhase: 120 }), grows('bass+beat', { iChannel0: flatSound(0.5) })], [1, 0],
        'two drivers add up');
    shows(paint([[triangle.replace('filled', 'filled turn=spin')]], { iTime: 2.5 }), [-0.25, 0], MAIN, 'spin turns with the time, counter clockwise');
    var spun = paint([['triangle filled turn=spin colour:mainColor turnSpeed:spinSpeed']], { iTime: 99, spinSpeed: 0.1, spinSpeedPhase: 0.25 });
    shows(spun, [-0.25, 0], MAIN, 'a spin whose speed is a suit slider turns by the sum the suit keeps for it');
    shows(paint([['circle filled size:mySize colour:mainColor']], { mySize: 0.3 }), [0, 0.28], MAIN, 'a size can be a suit slider');

    // rings
    var rings = paint([['rings colour:mainColor']]);
    shows(rings, [0.18, 0], times(MAIN, 0.8 * (1 - 0.6 * 2 * 0.18)), 'rings: one ring every spacing, dimmer toward the edge');
    shows(rings, [0.24, 0], DARK, 'rings: dark between two rings');
    var outward = paint([['rings colour:mainColor']], { iTime: 0.2 });
    same([outward.at(0.21, 0)[0] > 0.4, outward.at(0.15, 0)[0]], [true, 0], 'rings travel out');
    var inward = paint([['rings inward colour:mainColor']], { iTime: 0.2 });
    same([inward.at(0.15, 0)[0] > 0.4, inward.at(0.21, 0)[0]], [true, 0], 'rings travel in when asked to');
    var bound = paint([['rings speed:ringSpeed colour:mainColor']], { iTime: 99, ringSpeed: 0.15, ringSpeedPhase: 0.03 });
    same([bound.at(0.21, 0)[0] > 0.4, bound.at(0.15, 0)[0]], [true, 0], 'rings whose speed is a suit slider travel by the sum the suit keeps');
    var hexRings = paint([['rings hex colour:mainColor']]);
    same([hexRings.at(0, 0.18)[0] > 0.4, hexRings.at(0.18 / 0.8660254, 0)[0] > 0.4, hexRings.at(0.18, 0)[0]], [true, true, 0],
        'hexagon rings have a flat side up and a corner to the right');

    // shockwave
    var wave = 'shockwave colour:mainColor';
    spots(12).forEach(function (s) { shows(paint([[wave]]), s, DARK, 'no boop, no shockwave'); });
    var booped = paint([[wave]], { iBoopTime: 0.25, iTime: 10 });
    shows(booped, [0.2, 0], MAIN, 'a quarter second after the boop the ring is 0.2 out');
    shows(booped, [0.26, 0], DARK, 'the ring is thin');
    var hexWave = paint([['shockwave hex colour:mainColor']], { iBoopTime: 0.25, iTime: 10 });
    same([hexWave.at(0, 0.2)[0], hexWave.at(0.2 / 0.8660254, 0)[0], hexWave.at(0.2, 0)[0]], [1, 1, 0], 'a hexagon shockwave has a flat side up');
    shows(paint([['shockwave flash colour:mainColor']], { iBoopTime: 1e-9, iTime: 10 }), [0.3, 0], times(MAIN, 0.35),
        'the flash lights the whole fin at the boop');
    lit(paint([['shockwave flash colour:mainColor']], { iBoopTime: 0.25, iTime: 10 }), [0.3, 0], 0.07, 0.09, 'and fades fast');

    // honeycomb
    var comb = paint([['hexgrid lines twinkle colour:mainColor']]);
    shows(comb, [0.5 / 9, 0], times(MAIN, 0.8), 'honeycomb lines run between the cells, 9 cells across the fin');
    shows(comb, [0, 0], DARK, 'honeycomb lines leave the cells dark');
    var middles = [];
    for (var cx = -4; cx <= 4; cx++) {
        for (var cy = -3; cy <= 3; cy++) { middles.push([cx / 9, cy * Math.sqrt(3) / 9], [(cx + 0.5) / 9, (cy + 0.5) * Math.sqrt(3) / 9]); }
    }
    middles = middles.filter(function (c) { return Math.hypot(c[0], c[1]) < 0.45; });
    function cells(words, numbers, inputs) {
        var m = paint([[words, numbers]], inputs);
        return middles.map(function (c) { return m.at(c[0], c[1])[0] / 0.8; });
    }
    function mean(list) { return list.reduce(function (sum, x) { return sum + x; }, 0) / list.length; }
    var twinkle = cells('hexgrid cells twinkle colour:mainColor', { amount: '0.5' });
    check(twinkle.every(function (x) { return x >= 0 && x <= 1; }) && mean(twinkle) > 0.25 && mean(twinkle) < 0.65,
        'about half of the cells twinkle, lit on average: ' + mean(twinkle).toFixed(3));
    check(twinkle.some(function (x) { return x === 0; }) && twinkle.some(function (x) { return x === 1; }),
        'some cells are dark and some are fully lit');
    same(mean(cells('hexgrid cells twinkle colour:mainColor', { amount: '0.0' })), 0, 'amount 0 lights no cell');
    check(mean(cells('hexgrid cells twinkle colour:mainColor', { amount: '1.0' })) > 0.8, 'amount 1 lights nearly every cell');
    var later = cells('hexgrid cells twinkle colour:mainColor', { amount: '0.5' }, { iTime: 0.7 });
    check(later.some(function (x, n) { return Math.abs(x - twinkle[n]) > 0.3; }), 'the cells change with the time');
    var heard = 'hexgrid cells sound colour:mainColor';
    same([mean(cells(heard, {}, { iChannel0: flatSound(1) })), mean(cells(heard))], [1, 0],
        'with the sound drive loud sound lights the cells and silence does not');
    var ripple = paint([['hexgrid cells wave colour:mainColor']]);
    shows(ripple, [0, 0], times(MAIN, 0.8), 'the wave starts lit in the middle');
    shows(paint([['hexgrid cells wave colour:mainColor']], { iTime: 1 }), [0, 0], DARK, 'and has moved on a second later');

    // radar
    var radar = 'sweep colour:mainColor';
    var beam = paint([[radar]]);
    shows(beam, [0, 0.25], times(MAIN, 0.9), 'the radar beam starts pointing up');
    lit(beam, onCircle(0.25, 10 / 360), 0.64, 0.67, 'its tail is on the side the beam came from');
    lit(beam, onCircle(0.25, -10 / 360), 0, 0.001, 'ahead of the beam it is dark');
    lit(beam, [0, 0.03], 0, 0.001, 'the beam starts at inner');
    shows(paint([[radar]], { iTime: 1 }), [-0.25, 0], times(MAIN, 0.9), 'a quarter turn per second, counter clockwise');
    var back = paint([[radar, { turnSpeed: '-0.25' }]]);
    lit(back, onCircle(0.25, -10 / 360), 0.64, 0.67, 'a beam that turns the other way has its tail on the other side');
    lit(back, onCircle(0.25, 10 / 360), 0, 0.001, 'and is dark where the other one had its tail');
    var slider = paint([['sweep turnSpeed:radarSpeed colour:mainColor']], { radarSpeed: -0.25, radarSpeedPhase: -0.25 });
    shows(slider, [0.25, 0], times(MAIN, 0.9), 'a beam whose speed is a suit slider turns by the sum the suit keeps');
    lit(slider, onCircle(0.25, 80 / 360), 0.64, 0.67, 'and its tail knows which way that slider turns it');

    // sound bars
    var loud = { iChannel0: flatSound(1) };
    var bars = paint([['spectrum mirror colour:mainColor']], loud);
    shows(bars, onCircle(0.3, 0.5 / 48), MAIN, 'spectrum: a loud bar reaches from the radius out by the height');
    shows(bars, onCircle(0.3, -0.5 / 48), MAIN, 'spectrum: mirrored, the same bar is on the other side');
    shows(bars, onCircle(0.3, 1 / 48), DARK, 'spectrum: there is a gap between two bars');
    shows(bars, onCircle(0.43, 0.5 / 48), DARK, 'spectrum: a bar is no taller than the height');
    var quiet = paint([['spectrum mirror colour:mainColor']]);
    shows(quiet, onCircle(0.3, 0.5 / 48), DARK, 'spectrum: no sound, no bar');
    lit(quiet, onCircle(0.2215, 0.5 / 48), 0.9, 1, 'spectrum: a thin line stays where the bar would be');
    shows(paint([['spectrum mirror colour:mainColor']], { iChannel0: flatSound(1), audioReact: 0 }), onCircle(0.3, 0.5 / 48), DARK,
        'spectrum: the audioReact slider of the suit can switch the sound off');
    var lows = paint([['spectrum mirror colour:mainColor']], { iChannel0: bandSound(0, 150) });
    var top = onCircle(0.3, 0.5 / 48);
    var bottom = onCircle(0.3, 0.5 - 0.5 / 48);
    same([lows.at(top[0], top[1])[0], lows.at(bottom[0], bottom[1])[0]], [1, 0], 'spectrum: the low sounds are at the top');
    shows(paint([['spectrum mirror colour:mainColor', { turn: '0.25' }]], { iChannel0: bandSound(0, 150) }), onCircle(0.3, -0.25 + 0.5 / 48), MAIN,
        'spectrum: turn moves the low sounds counter clockwise');

    // sparks
    var sparkle = paint([['sparks colour:mainColor']], { iTime: 2 });
    var seen = spots(300).map(function (s) { return sparkle.at(s[0], s[1])[0]; });
    check(seen.every(function (x) { return x >= 0; }) && seen.filter(function (x) { return x > 0.05; }).length >= 3,
        'sparks light some spots of the fin, here ' + seen.filter(function (x) { return x > 0.05; }).length + ' of 300');
    var moving = paint([['sparks colour:mainColor']], { iTime: 2.5 });
    check(spots(300).some(function (s, n) { return Math.abs(moving.at(s[0], s[1])[0] - seen[n]) > 0.05; }), 'sparks move with the time');
    var unlit = paint([['sparks colour:mainColor', { bright: '0.0' }]], { iTime: 2 });
    same(mean(spots(300).map(function (s) { return unlit.at(s[0], s[1])[0]; })), 0, 'sparks with bright 0 are dark');

    // backdrop, picture, trails, the blank layer
    var sheet = paint([['backdrop']]);
    shows(sheet, [0, 0], times([0.02, 0.05, 0.12], 1.6), 'the backdrop is brighter in the middle by its centre knob');
    shows(sheet, [0.45, 0], times([0.02, 0.05, 0.12], 1 + 0.6 * (1 - 0.972)), 'the backdrop is nearly its plain colour at the edge');
    var photo = paint([['picture over image:uPicture']]);
    shows(photo, [0.4, 0.1], [0.9, 0.7, 0.5], 'a picture is as high as twice its size, as wide as the file says, and up is up');
    shows(photo, [0, 0.3], DARK, 'nothing is drawn above a picture');
    shows(paint([GREY, ['picture over image:uPicture']]), [0.1, 0.3], [0.5, 0.5, 0.5], 'a picture painted over leaves the rest alone');
    shows(paint([['picture over image:uPicture', { turn: '0.25' }]]), [-0.2, 0], [0.5, 0.9, 0.5], 'a picture turns counter clockwise too');
    shows(paint([['picture over image:uLogo']], { uLogo: flatSound(0.75) }), [0, 0], [0.75, 0.75, 0.75],
        'a picture can come from another suit slider');
    shows(paint([['picture tint over image:uPicture colour:mainColor']]), [0, 0], times(MAIN, 0.5),
        'a picture in one colour is as bright as the picture is');
    shows(paint([GREY, ['picture cut image:uPicture']]), [0, 0], DARK, 'a picture can cut a hole');
    var echo = paint([['trails']], { prevFrame: testCard() });
    shows(echo, [0.2, 0.1], [(0.5 + 0.2 / 1.02) * 0.9 - 0.004, (0.5 + 0.1 / 1.02) * 0.9 - 0.004, 0.5 * 0.9 - 0.004],
        'trails show the last frame, a bit closer to the middle, a bit darker');
    var twisted = paint([['trails', { twist: '0.05', zoom: '1.0' }]], { prevFrame: testCard() });
    var read = onCircle(0.2, 0.05, [0.5, 0.5]);
    shows(twisted, [0, 0.2], [read[0] * 0.9 - 0.004, read[1] * 0.9 - 0.004, 0.5 * 0.9 - 0.004],
        'trails with a twist read the last frame a bit turned');
    shows(paint([['circle filled colour:mainColor'], ['trails']], { prevFrame: flatSound(0.6) }), [0, 0], [1, 0.6 * 0.9 - 0.004, 0.6 * 0.9 - 0.004],
        'trails keep what is brighter, the layer below or the last frame');
    shows(paint([['trails']]), [0.2, 0.1], DARK, 'trails of a black frame stay black, they do not go below');
    var blank = paint([['code']]);
    shows(blank, [0, 0], [0.5, 0.5, 0.5], 'the blank layer starts as a dot in the middle');
    shows(blank, [0.2, 0], DARK, 'and nothing else');

    // the round edge of the fin
    var full = paint([GREY]);
    shows(full, [0.48, 0], [0.5, 0.5, 0.5], 'the fin is drawn up to its round edge');
    shows(full, [0.495, 0], [0.25, 0.25, 0.25], 'the edge is soft');
    shows(full, [0.36, 0.36], DARK, 'the corners of the square are black');

    // The same picture, whether a number stands in the block, comes from a suit
    // slider, or comes from the page while a person drags it (the preview form).
    // live is a fin with a lot going on, calm one where all the drivers together still leave the layer on the fin
    var live = { iTime: 1.1, iBoop: 0.7, iBoopTime: 0.3, bpmPhase: 75, iChannel0: rampSound(), prevFrame: testCard() };
    var calm = { iTime: 1.1, iBoop: 0.15, iBoopTime: 0.4, bpmPhase: 96, audioReact: 0.2, iChannel0: rampSound(), prevFrame: testCard() };
    var where = spots(36);
    function samePicture(a, b, what) {
        var worst = 0;
        where.forEach(function (s) {
            var ca = a.at(s[0], s[1]);
            var cb = b.at(s[0], s[1]);
            ca.forEach(function (x, n) { if (!(Math.abs(x - cb[n]) <= worst)) { worst = Math.abs(x - cb[n]); } });
        });
        check(worst < 1e-9, function () { return what + ', the colours differ by up to ' + worst; });
    }
    KIND_ORDER.forEach(function (id) {
        var kind = blocks.kinds[id];
        var def = blocks.defaultSpec(id);
        var follows = {};
        kind.params.forEach(function (p) { follows[p.id] = p.drivers.slice(); });
        var bases = [def];
        if (kind.flags.some(function (f) { return f.id === 'around'; })) { bases.push(blocks.setFlag(def, 'around', true)); }
        bases.forEach(function (base, n) {
            var what = id + (n ? ' with copies' : '');
            var loose = specWith(id, base.flags, follows, base.binds);
            var chunk = blocks.printChunk({ name: 'x', spec: loose });
            var file = assemble([{ spec: loose, chunk: chunk }]);
            var plain = glMachine(file, suitInputs(calm));
            check(where.some(function (s) { var c = plain.at(s[0], s[1]); return c[0] + c[1] + c[2] > 0.01; }), what + ': there is something to see');

            var binds = util.deepClone(loose.binds);
            var sliders = {};
            blocks.knobList(loose).forEach(function (k) {
                binds[k.name] = sliderFor(k);
                sliders[sliderFor(k)] = k.def;
                if (k.rate) { sliders[sliderFor(k) + 'Phase'] = k.def * calm.iTime; }
            });
            var bound = specWith(id, base.flags, follows, binds);
            check(id === 'code' || blocks.knobList(bound).length === 0, what + ': every number can be a suit slider');
            samePicture(plain, glMachine(assemble([{ spec: bound, chunk: blocks.printChunk({ name: 'x', spec: bound }) }]),
                suitInputs(Object.assign({}, calm, sliders))), what + ': with every number as a suit slider that holds the same value');

            var dragged = {};
            readChunk(chunk).knobs.forEach(function (k) {
                var numbers = k.literal.replace(/^vec\d/, '').match(/-?\d+\.?\d*/g).map(Number);
                dragged['smk0' + cap(k.name)] = numbers.length === 1 ? numbers[0] : numbers;
                if (numbers.length === 1) { dragged['smk0' + cap(k.name) + 'Phase'] = numbers[0] * calm.iTime; }
            });
            samePicture(plain, glMachine(previewTwin(file), suitInputs(Object.assign({}, calm, dragged))),
                what + ': in the preview form of the file');
        });
    });

    // A number that follows something is that number plus its amount times the
    // driver, at every place where the code uses it.
    var driven = {
        bass: rampLoud(45, 150), mids: rampLoud(150, 800), highs: rampLoud(800, kit.audioTopHz), level: rampLoud(45, kit.audioTopHz),
        beat: Math.pow(0.75, 3), boop: 0.7, kick: Math.exp(-0.3 * 4.0)
    };
    KIND_ORDER.forEach(function (id) {
        var kind = blocks.kinds[id];
        var def = blocks.defaultSpec(id);
        var bases = [def];
        if (kind.flags.some(function (f) { return f.id === 'around'; })) { bases.push(blocks.setFlag(def, 'around', true)); }
        kind.params.forEach(function (p) {
            var base = bases.filter(function (b) { return blocks.allKnobs(b).some(function (k) { return k.name === p.id; }); })[0];
            p.drivers.forEach(function (driver) {
                var what = id + ': ' + p.id + ' following ' + driver;
                var follows = {};
                follows[p.id] = [driver];
                var spec = specWith(id, base.flags, follows, base.binds);
                // the numbers a new layer has, but none of them 0, and copies small enough to tell apart
                var numbers = {};
                blocks.knobList(spec).forEach(function (k) {
                    if (k.param === undefined) { numbers[k.name] = k.def === 0 ? otherLiteral(k) : blocks.formatValue(k.type, k.def); }
                });
                if (base !== def && own(numbers, 'size')) { numbers.size = '0.06'; }
                var extra = blocks.knobList(spec).filter(function (k) { return k.param === p.id; });
                var value = Number(numbers[p.id]);
                if (driver === 'spin') { value += extra[0].def * live.iTime; }
                else if (driver === 'sway') { value += extra[0].def * Math.sin(6.28318530718 * (extra[1].def * live.iTime)); }
                else { value += extra[0].def * driven[driver]; }
                same(extra.length, driver === 'sway' ? 2 : 1, what + ' comes with its own numbers');

                var binds = util.deepClone(base.binds);
                binds[p.id] = 'heldValue';
                var held = specWith(id, base.flags, {}, binds);
                var plain = specWith(id, base.flags, {}, base.binds);
                function machine(s, inputs) {
                    return glMachine(assemble([{ spec: s, chunk: blocks.printChunk({ name: 'x', spec: s, values: numbers }) }]),
                        suitInputs(Object.assign({}, live, inputs)));
                }
                var following = machine(spec);
                samePicture(following, machine(held, { heldValue: value }), what + ' is ' + p.id + ' plus its amount times the driver');
                var still = machine(plain);
                check(where.some(function (s) {
                    var a = following.at(s[0], s[1]);
                    var b = still.at(s[0], s[1]);
                    return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) > 1e-6;
                }), what + ' changes the picture');
            });
        });
    });

    // Every slider can go to both ends of its range, alone or all at once, and
    // every follow can be turned all the way up or down: the picture stays a picture.
    var loudest = { iTime: 1.1, iBoop: 1, iBoopTime: 1e-9, bpmPhase: 60, iChannel0: flatSound(1), prevFrame: testCard() };
    var probes = spots(8).concat([[0, 0], [0.001, 0]]);
    function holds(machine, belowBlack) {
        return probes.every(function (s) {
            return machine.at(s[0], s[1]).every(function (x) { return isFinite(x) && (belowBlack || x >= 0); });
        });
    }
    KIND_ORDER.forEach(function (id) {
        var kind = blocks.kinds[id];
        var def = blocks.defaultSpec(id);
        var bases = [def];
        if (kind.flags.some(function (f) { return f.id === 'around'; })) { bases.push(blocks.setFlag(def, 'around', true)); }
        bases.forEach(function (base, n) {
            var what = id + (n ? ' with copies' : '');
            function machine(spec, numbers, inputs) {
                var chunk = blocks.printChunk({ name: 'x', spec: spec, values: numbers });
                return glMachine(assemble([{ spec: spec, chunk: chunk }]), suitInputs(inputs));
            }
            var loose = specWith(id, base.flags, {}, {});
            var ends = { min: {}, max: {} };
            blocks.knobList(loose).forEach(function (k) {
                ['min', 'max'].forEach(function (end) {
                    var one = {};
                    one[k.name] = ends[end][k.name] = blocks.formatValue(k.type, k[end]);
                    check(holds(machine(loose, one, live)),
                        what + ' with ' + k.name + ' at ' + one[k.name] + ' shows something that is not a colour');
                });
            });
            check(holds(machine(loose, ends.min, live)), what + ' with every number at its lowest shows something that is not a colour');
            check(holds(machine(loose, ends.max, live)), what + ' with every number at its highest shows something that is not a colour');
            if (!kind.params.length) { return; }
            var follows = {};
            kind.params.forEach(function (p) { follows[p.id] = p.drivers.slice(); });
            var busy = specWith(id, base.flags, follows, base.binds);
            ['min', 'max'].forEach(function (end) {
                var numbers = {};
                blocks.knobList(busy).forEach(function (k) { if (k.param !== undefined) { numbers[k.name] = blocks.formatValue(k.type, k[end]); } });
                check(holds(machine(busy, numbers, loudest), true),
                    what + ' with every follow turned all the way ' + (end === 'min' ? 'down' : 'up') + ' shows something that is not a number');
            });
        });
    });
});

group('layers: notes, switched off, numbers passed in', function () {
    function note(line) { return blocks.kinds[specOf(line).kind].describe(specOf(line)); }
    same(note('hexagon outline glow turn=spin colour:mainColor turnSpeed:spinSpeed'), 'hexagon outline that keeps turning',
        'the note of a layer that does several things');
    same(note('hexagon outline'), 'hexagon outline', 'a plain shape');
    same(note('star filled around'), 'filled stars around the middle', 'copies make it plural');
    same(note('heart filled size=beat+boop'), 'filled heart that follows the beat and reacts to boops', 'two things it does');
    same(note('hexagon filled size=bass+beat bright=boop+kick+sway turn=sway+spin'),
        'filled hexagon that follows the low sounds and the beat, reacts to boops, sways and keeps turning', 'everything it does, each said once');
    same(note('square outline around size=bass orbit=spin'), 'square outlines around the middle that follow the low sounds and keep turning',
        'plural verbs');
    same(note('circle filled rainbow'), 'rainbow filled circle', 'a rainbow');
    same(note('circle filled rainbow cut'), 'filled circle, cut out of what is below', 'a cut out has no colour to speak of');
    same(note('rings hex inward bright=beat'), 'hexagon rings that travel in and follow the beat', 'a pattern that already does something');
    same(note('rings thickness=bass bright=boop+sway'), 'rings that travel out, follow the low sounds, react to boops and sway',
        'one list, not a chain of ands');
    same(note('spectrum mirror turn=spin'), 'ring of bars that follow the music and keep turning', 'the bars');
    same(note('hexgrid lines twinkle'), 'honeycomb lines', 'cell borders only');
    same(note('hexgrid twinkle'), 'honeycomb with nothing ticked', 'a honeycomb that draws nothing says so');
    same(note('hexgrid lines cells sound bright=kick'), 'honeycomb that lights up with the sound and reacts to boops', 'the sound');
    same(note('shockwave hex flash'), 'hexagon ring and a flash on every boop', 'the shockwave');
    same(note('picture tint image:uLogo turn=spin'), 'image painted in one colour that keeps turning', 'a picture');
    same(note('hexagon outline away=bass'), 'hexagon outline', 'a follow that is not showing is not in the note');

    var hex = blocks.defaultSpec('hexagon');
    var lines = blocks.printChunk({ name: '  my   ring ', note: ' the  big one ', spec: hex }).split('\n');
    same(lines[0], '    // ---- my ring: the big one', 'the name and a note of one\'s own, tidied');
    same(blocks.printChunk({ name: 'ring', note: '', spec: hex }).split('\n')[0], '    // ---- ring', 'an empty note leaves the colon out');
    same(blocks.printChunk({ name: 'ring', spec: hex }).split('\n')[0], '    // ---- ring: hexagon outline',
        'no note given, the kind says what it is');
    same(blocks.printChunk({ name: 'ring', note: null, spec: hex }).split('\n')[0], '    // ---- ring: hexagon outline', 'null counts as not given');

    var off = blocks.printChunk({ name: 'ring', spec: specOf('hexagon outline glow colour:mainColor off') }).split('\n');
    var on = blocks.printChunk({ name: 'ring', spec: hex }).split('\n');
    same([off[1], off[2]], ['    // @layer hexagon outline glow colour:mainColor off', '    if (false) {'], 'a layer that is switched off');
    same(off.slice(3), on.slice(3), 'switching off changes nothing inside the block');

    // numbers: text as it should be printed, and plain values work too
    function knobLines(values, spec) { return readChunk(blocks.printChunk({ name: 'x', spec: spec || hex, values: values })).knobs; }
    function literal(values, name, spec) {
        return knobLines(values, spec).filter(function (k) { return k.name === name; }).map(function (k) { return k.literal; })[0];
    }
    same(literal({ size: '0.31' }, 'size'), '0.31', 'a number passed in is printed');
    same(literal({ size: '0.31' }, 'bright'), '1.0', 'the others keep their own');
    same(literal({ size: '-2.' }, 'size'), '-2.', 'text is printed as it stands, even past the slider\'s range');
    same(literal({ size: '0.3100' }, 'size'), '0.3100', 'and with the digits it has');
    same(literal({ size: 0.31 }, 'size'), '0.31', 'a plain number is written out');
    same(literal({ size: 1 }, 'size'), '1.0', 'always with a dot');
    same(literal({ at: [0.1, -0.25] }, 'at'), 'vec2(0.1, -0.25)', 'a pair of numbers');
    same(literal({ at: 'vec2(0.1, -0.25)' }, 'at'), 'vec2(0.1, -0.25)', 'a pair as text');
    same(literal({ colour: [1, 0.5, 0] }, 'colour', specOf('hexagon outline')), 'vec3(1.0, 0.5, 0.0)', 'a colour');
    same(literal({ points: 7 }, 'points', blocks.defaultSpec('star')), '7', 'a whole number');
    same(literal({ points: '7' }, 'points', blocks.defaultSpec('star')), '7', 'a whole number as text');
    ['31', 'big', '0.31;', '0.3 1', 'vec2(0.1, 0.2)', '', '1e3', '.5'].forEach(function (bad) {
        same(literal({ size: bad }, 'size'), '0.2', 'text that is not a number of that type falls back on the knob\'s own: "' + bad + '"');
    });
    same(literal({ points: '7.0' }, 'points', blocks.defaultSpec('star')), '5', 'a whole number can not have a dot');
    same(literal({ wobble: '1.0', size: '0.4' }, 'size'), '0.4', 'a number for a knob that is not there is left alone');
    same(literal({ colour: '0.5' }, 'colour'), undefined, 'a bound knob is not printed, whatever is passed in');

    // the text helpers the page shares with this file
    same([blocks.formatValue('float', 0.5), blocks.formatValue('int', 6.4), blocks.formatValue('bool', 1), blocks.formatValue('vec2', [1, 2]),
        blocks.formatValue('vec3', 0.5)], ['0.5', '6', 'true', 'vec2(1.0, 2.0)', 'vec3(0.5, 0.5, 0.5)'], 'formatValue');
    // whatever the page hands over, what is written is a number the tool can read back from the file
    var odd = [1e21, -1e21, 1e300, 3e9, -3e9, Infinity, -Infinity, NaN, 'abc', undefined, null, {}, 1e-12, -1e-12];
    ['float', 'int', 'vec2', 'vec3'].forEach(function (type) {
        odd.forEach(function (x) {
            [x, [x, x, x]].forEach(function (value) {
                var text = blocks.formatValue(type, value);
                check(blocks.isLiteral(type, text) && text.length < 60, 'formatValue of ' + String(x) + ' as ' + type + ' is not a number the file can hold: ' + text);
            });
        });
    });
    same([blocks.formatValue('float', 1e21), blocks.formatValue('int', Infinity), blocks.formatValue('int', -1e30), blocks.formatValue('vec2', [1e25, -Infinity])],
        ['1000000000.0', '1000000000', '-1000000000', 'vec2(1000000000.0, -1000000000.0)'], 'a number that would need an exponent stops at a billion');
    same([blocks.formatValue('float', 999999999.5), blocks.formatValue('int', -999999999), blocks.formatValue('float', -0.00001)], ['999999999.5', '-999999999', '0.0'],
        'below that nothing changes');
    same([literal({ size: 1e30 }, 'size'), literal({ points: Infinity }, 'points', blocks.defaultSpec('star'))], ['1000000000.0', '1000000000'], 'the same for a number passed in for a layer');
    var texts = [['float', '0.5'], ['int', '-6'], ['bool', 'false'], ['vec2', 'vec2(1.0, -2.5)'], ['vec3', 'vec3(0.0, 0.35, 1.0)'],
        ['float', '5'], ['int', '5.0']];
    same(texts.map(function (c) { return blocks.parseValue(c[0], c[1]); }), [0.5, -6, false, [1, -2.5], [0, 0.35, 1], null, null], 'parseValue');
    same(blocks.parseKnobLine('        const float size = 0.31;   // centre to flat side'),
        { type: 'float', name: 'size', literal: '0.31', help: 'centre to flat side' }, 'parseKnobLine reads a knob line');
    same(blocks.parseKnobLine('const vec3 colour = vec3(0.0, 0.35, 1.0);'),
        { type: 'vec3', name: 'colour', literal: 'vec3(0.0, 0.35, 1.0)', help: '' }, 'the help comment is optional');
    same(blocks.parseKnobLine('        const bool flip = true;   // 0..1 upside down'),
        { type: 'bool', name: 'flip', literal: 'true', help: '0..1 upside down' }, 'a knob a person wrote by hand');
    ['        float size = 0.31;', '        const float size = 31;', '        const int n = 3.0;', '        const float size = a + 0.31;',
        '        const vec4 c = vec4(1.0);', '        vec2 p = uv - at;', '        // const float size = 0.31;'].forEach(function (l) {
        same(blocks.parseKnobLine(l), null, 'not a knob line: ' + l.trim());
    });
});

group('code wins: what counts as the same code', function () {
    var spec = blocks.parseSpecLine(SPEC_EXAMPLE.split('\n')[1].trim());
    check(spec !== null, 'the example layer is understood');
    var values = {};
    readChunk(SPEC_EXAMPLE).knobs.forEach(function (k) { values[k.name] = k.literal; });
    var mine = blocks.printChunk({ name: 'ring', spec: spec, values: values });
    check(blocks.sameCode(mine, SPEC_EXAMPLE), 'the example layer is still the tool\'s own\n' + mine);
    same(readChunk(mine).knobs.map(function (k) { return k.decl + ' // ' + k.help; }),
        readChunk(SPEC_EXAMPLE).knobs.map(function (k) { return k.decl + ' // ' + k.help; }), 'with the same numbers and help comments');
    same(mine.split('\n')[0], SPEC_EXAMPLE.split('\n')[0], 'and the same name line');
    compileLater('hexagon', 'the example layer', 'file', assemble([{ spec: spec, chunk: SPEC_EXAMPLE }]));

    var a = blocks.printChunk({ name: 'ring', spec: spec, values: values });
    check(blocks.sameCode(a, a.replace(/\/\/[^\n]*/g, '')), 'comments do not count');
    check(blocks.sameCode(a, a.replace(/\/\/[^\n]*/g, '// something else')), 'other comments do not count');
    check(blocks.sameCode(a, a.replace(/\n/g, '\n\n')), 'blank lines do not count');
    check(blocks.sameCode(a, a.replace(/^ +/gm, '')), 'indentation does not count');
    check(blocks.sameCode(a, a.replace(/ +/g, '   ')), 'wider gaps do not count');
    check(blocks.sameCode(a, withoutComments(a).replace(/\s+/g, ' ')), 'one long line is the same code');
    check(blocks.sameCode(a, a.replace(/ ([-+*=,]) /g, '$1').replace(/, /g, ',')), 'spaces around signs do not count');
    check(blocks.sameCode(a, a + '\n/* a note\n over two lines */'), 'block comments do not count');
    check(blocks.sameCode('', '   // nothing\n'), 'nothing is the same as nothing');
    [
        [/0\.6 \* glow/, '0.7 * glow', 'a number in the code'],
        [/col \+= /, 'col = ', 'a sign'],
        [/sdHexagon/, 'sdTriangle', 'a helper'],
        [/const float size = 0\.31;/, 'const float size = 0.32;', 'the number of a knob'],
        [/const float size = 0\.31;/, 'const float size = 0.310;', 'the digits of a knob'],
        [/const float bright = 1\.0;[^\n]*\n/, '', 'a missing knob'],
        [/thickness\);/, 'thickness * 2.0);', 'something added'],
        [/\{/, 'if (false) {', 'switched off'],
        [/fill\(d, aa\)/, 'fill(d,aa))', 'a bracket'],
        [/float d =/, 'floatd =', 'two words run together'],
        [/uv - at/, 'uv -at + 0.0', 'more code']
    ].forEach(function (edit) {
        var b = a.replace(edit[0], edit[1]);
        check(b !== a && !blocks.sameCode(a, b), 'a change of ' + edit[2] + ' is a change of code');
    });
    check(!blocks.sameCode('a - -b', 'a--b') && !blocks.sameCode('a + +b', 'a++b'), 'signs that mean something else when they touch');
    check(blocks.sameCode('a - b', 'a-b') && blocks.sameCode('x=1.0;', 'x = 1.0 ;'), 'signs that do not');
    check(!blocks.sameCode('1.0', '1.00') && !blocks.sameCode('float ab', 'float a b'), 'numbers and names are compared as written');
    check(blocks.sameCode('a // b\nc', 'a\nc') && !blocks.sameCode('a // b\nc', 'a b\nc'), 'a comment ends at the end of its line');
    same(blocks.squeeze('  col   += a*( b -1.0 ) ;  // light'), 'col += a * ( b - 1.0 ) ;', 'squeeze shows what is compared');

    // the way the page decides: read the numbers of the block, print the kind again with them, compare
    KIND_ORDER.forEach(function (id) {
        var def = blocks.defaultSpec(id);
        var chunk = blocks.printChunk({ name: 'my layer', spec: def });
        var first = readChunk(chunk).knobs[0];
        var typed = chunk.replace(first.decl, first.decl.replace(first.literal, otherLiteral(blocks.knobList(def)[0])));
        var now = {};
        readChunk(typed).knobs.forEach(function (k) { now[k.name] = k.literal; });
        check(typed !== chunk && blocks.sameCode(typed, blocks.printChunk({ name: 'my layer', spec: def, values: now })),
            id + ': a number typed into the file keeps the layer the tool\'s own');
        var code = readChunk(chunk).code.filter(function (l) { return !/^\s*\/\//.test(l); });
        var edited = chunk.replace(code[code.length - 1], code[code.length - 1].replace(/;$/, ' * 0.5;'));
        check(edited !== chunk && !blocks.sameCode(edited, blocks.printChunk({ name: 'my layer', spec: def })),
            id + ': a line typed into the code makes it a hand written layer');
        check(blocks.sameCode(chunk, blocks.printChunk({ name: 'other name', note: 'other note', spec: def, comments: false })),
            id + ': the name, the note and the comments are free');
    });
});

group('flags and handles: what the page does with a layer', function () {
    var hex = blocks.defaultSpec('hexagon');
    function line(spec) { return blocks.printSpecLine(spec).slice(10); }
    same(line(blocks.setFlag(hex, 'filled', true)), 'hexagon filled glow colour:mainColor', 'ticking a style unticks the other');
    same(line(blocks.setFlag(hex, 'outline', false)), 'hexagon outline glow colour:mainColor', 'a style can not be unticked, there is always one');
    same(line(blocks.setFlag(hex, 'glow', false)), 'hexagon outline colour:mainColor', 'a plain flag goes off');
    same(line(blocks.setFlag(hex, 'glow', true)), 'hexagon outline glow colour:mainColor', 'ticking what is ticked changes nothing');
    var over = blocks.setFlag(hex, 'over', true);
    same(line(over), 'hexagon outline glow over colour:mainColor', 'paints over');
    same(line(blocks.setFlag(over, 'cut', true)), 'hexagon outline glow cut colour:mainColor', 'one way of mixing at a time');
    same(line(blocks.setFlag(over, 'over', false)), 'hexagon outline glow colour:mainColor', 'and none of them adds light');
    same(blocks.setFlag(hex, 'sparkle', true), hex, 'a flag the kind does not have changes nothing');
    same(line(blocks.setFlag(blocks.defaultSpec('hexgrid'), 'sound', true)), 'hexgrid lines cells sound colour:mainColor', 'what lights the cells');
    same(line(blocks.setFlag(blocks.defaultSpec('hexgrid'), 'twinkle', false)), 'hexgrid lines cells twinkle colour:mainColor',
        'something always lights the cells');
    var before = JSON.stringify(hex);
    blocks.setFlag(hex, 'around', true);
    same(JSON.stringify(hex), before, 'setFlag gives a new spec and leaves the old one alone');

    // words for what is not showing stay, and come back to life with it
    var rainbow = blocks.setFlag(hex, 'rainbow', true);
    same(line(rainbow), 'hexagon outline glow rainbow colour:mainColor', 'the colour bind stays while the rainbow is on');
    check(!blocks.allKnobs(rainbow).some(function (k) { return k.name === 'colour'; }), 'there is no colour knob under a rainbow');
    check(blocks.kinds.hexagon.needs(rainbow).suit.indexOf('mainColor') < 0, 'and the file does not need the main colour for it');
    same(blocks.setFlag(rainbow, 'rainbow', false), hex, 'the rainbow off again gives the layer it was');
    var ring = specOf('hexagon outline around away=bass orbit=spin orbitSpeed:ringSpeed');
    var single = blocks.setFlag(ring, 'around', false);
    same(line(single), 'hexagon outline away=bass orbit=spin orbitSpeed:ringSpeed', 'follows of the copies stay when the copies go');
    same(blocks.knobList(single).map(function (k) { return k.name; }), ['at', 'size', 'thickness', 'bright', 'turn', 'colour'],
        'without their numbers');
    same([blocks.kinds.hexagon.needs(single).signals, blocks.kinds.hexagon.needs(single).suit], [[], []], 'and without their needs');
    same(blocks.setFlag(single, 'around', true), ring, 'the copies back gives the layer it was');
    compileLater('hexagon', line(single), 'file', assemble([{ spec: single, chunk: blocks.printChunk({ name: 'x', spec: single }) }]));

    // a picture in one colour starts in the suit's main colour
    var pic = blocks.defaultSpec('picture');
    var tint = blocks.setFlag(pic, 'tint', true);
    same(line(tint), 'picture tint over image:uPicture colour:mainColor', 'ticking one colour binds it to the main colour');
    same(line(blocks.setFlag(specOf('picture over image:uLogo colour:accentColor'), 'tint', true)),
        'picture tint over image:uLogo colour:accentColor', 'unless the layer already says which');
    same(line(blocks.setFlag(tint, 'tint', false)), 'picture over image:uPicture colour:mainColor', 'and it is kept for the next time');

    // handles
    KIND_ORDER.forEach(function (id) {
        var kind = blocks.kinds[id];
        flagCombos(id).forEach(function (flags) {
            var spec = specWith(id, flags, {}, blocks.defaultSpec(id).binds);
            var knobs = {};
            blocks.allKnobs(spec).forEach(function (k) { knobs[k.name] = k; });
            var handles = kind.handles(spec);
            var what = id + ' (' + flags.join(' ') + ')';
            same(handles.map(function (h) { return h.knob + ' ' + h.type; }).sort(),
                Object.keys(knobs).filter(function (n) { return knobs[n].handle; }).map(function (n) { return n + ' ' + knobs[n].handle; }).sort(),
                what + ': one handle for every knob that has one');
            handles.forEach(function (h) {
                check(['move', 'radius', 'angle', 'distance'].indexOf(h.type) >= 0, what + ': the handle of ' + h.knob + ' has a type');
                check(h.origin === undefined || (h.origin === 'at' && own(knobs, 'at')),
                    what + ': the handle of ' + h.knob + ' starts from the middle or from at');
                var point = blocks.handlePoint(spec, h, {});
                check(Array.isArray(point) && point.length === 2 && isFinite(point[0]) && isFinite(point[1]) && Math.hypot(point[0], point[1]) < 0.75,
                    what + ': the dot of ' + h.knob + ' sits on the fin');
                // dropping the dot where it sits changes nothing
                var stay = blocks.handleDrag(spec, h, {}, point);
                Object.keys(stay).forEach(function (name) {
                    var was = knobs[name].def;
                    var now = [].concat(stay[name]);
                    var ok = [].concat(was).every(function (x, n) { return near(now[n], x, 1e-6); });
                    check(ok, what + ': dropping the dot of ' + h.knob + ' where it sits moved ' + name + ' from ' + was + ' to ' + stay[name]);
                });
                check(own(stay, h.knob), what + ': dragging the dot of ' + h.knob + ' sets ' + h.knob);
                // dragging it somewhere puts the dot there
                var origin = h.origin === 'at' ? [0.1, -0.05] : [0, 0];
                var start = h.origin === 'at' ? { at: origin } : {};
                var target = h.type === 'move' ? [0.12, -0.2] : [origin[0] - 0.12, origin[1] + 0.16];
                if (h.copy) { return; }
                var moved = blocks.handleDrag(spec, h, start, target);
                var values = Object.assign({}, start, moved);
                var dot = blocks.handlePoint(spec, h, values);
                if (h.type === 'angle') {
                    var want = Math.atan2(target[1] - origin[1], target[0] - origin[0]);
                    var got = Math.atan2(dot[1] - origin[1], dot[0] - origin[0]);
                    check(near(Math.cos(want - got), 1, 1e-3), what + ': the dot of ' + h.knob + ' follows the drag around');
                } else if (h.type === 'radius') {
                    check(near(Math.hypot(dot[0] - origin[0], dot[1] - origin[1]), util.clamp(0.2, knobs[h.knob].min, knobs[h.knob].max), 0.006),
                        what + ': the dot of ' + h.knob + ' ends as far out as the drag');
                } else {
                    check(near(dot[0], target[0], 0.006) && near(dot[1], target[1], 0.006),
                        what + ': the dot of ' + h.knob + ' ends where it was dragged');
                }
                Object.keys(moved).forEach(function (name) {
                    var parts = Array.isArray(moved[name]) ? moved[name] : [moved[name]];
                    check(parts.every(function (x) { return x >= knobs[name].min && x <= knobs[name].max; }),
                        what + ': a drag keeps ' + name + ' in its range');
                });
            });
        });
    });

    // the dots of a shape, in numbers
    var at = { at: [0.1, 0.05], size: 0.2, turn: 0.0 };
    var handles = {};
    blocks.kinds.hexagon.handles(hex).forEach(function (h) { handles[h.type] = h; });
    same(blocks.handlePoint(hex, handles.move, at), [0.1, 0.05], 'the move dot sits on the centre');
    var size = blocks.handlePoint(hex, handles.radius, at);
    check(near(size[0], 0.1) && near(size[1], 0.25), 'the size dot of a hexagon sits on its top side');
    var quarter = blocks.handlePoint(hex, handles.radius, { at: [0.1, 0.05], size: 0.2, turn: 0.25 });
    check(near(quarter[0], -0.1) && near(quarter[1], 0.05), 'and turns with it, a quarter turn puts it on the left');
    same(blocks.handleDrag(hex, handles.radius, at, [0.1, 0.35]), { size: 0.3 }, 'dragging it out makes the hexagon bigger');
    same(blocks.handleDrag(hex, handles.angle, at, [-0.3, 0.05]), { turn: 0.25 }, 'dragging the angle dot to the left is a quarter turn');
    same(blocks.handleDrag(hex, handles.angle, at, [0.1005, 0.35]), { turn: 0 }, 'a hair short of a full turn is no turn, not 1.0');
    same(blocks.handleDrag(hex, handles.move, at, [2, -2]), { at: [0.5, -0.5] }, 'a drag off the fin stops at the range of the knob');
    same(blocks.handleDrag(hex, handles.radius, { size: '0.2' }, [0, 0.105]), { size: 0.105 }, 'numbers may come as the text of the file');
    var copies = blocks.setFlag(hex, 'around', true);
    var far = blocks.kinds.hexagon.handles(copies).filter(function (h) { return h.type === 'distance'; })[0];
    same(blocks.handlePoint(copies, far, { away: 0.3, orbit: 0 }), [0, 0.3], 'the first copy sits straight up');
    var turned = blocks.handleDrag(copies, far, {}, [-0.2, 0]);
    same(turned, { away: 0.2, orbit: 0.25 }, 'dragging it to the left turns the ring a quarter');
    same(blocks.handleDrag(copies, far, {}, [0.0005, 0.2]), { away: 0.2, orbit: 0 }, 'and a hair short of a full turn leaves the ring as it was');
    var onCopy = blocks.kinds.hexagon.handles(copies).filter(function (h) { return h.type === 'radius'; })[0];
    var dot = blocks.handlePoint(copies, onCopy, { away: 0.3, orbit: 0.25, size: 0.1 });
    check(onCopy.copy === true && near(dot[0], -0.4) && near(dot[1], 0), 'the size dot sits on the first copy and turns with the ring');
});

group('house rules: the files of this part', function () {
    ['js/kit.js', 'js/blocks.js', 'tests/test_blocks.js'].forEach(function (name) {
        var text = fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
        check(!DASHES.test(text), name + ' holds an em dash or an en dash');
        check(text.indexOf('\t') < 0 && !/[ \t]+$/m.test(text), name + ' has a tab or a line that ends in a space');
        check(/^\s*'use strict';$/m.test(text), name + ' is in strict mode');
        var bad = text.split('\n').filter(function (l) { return /^\s*\/\//.test(l) && l.indexOf(';') >= 0; });
        check(bad.length === 0, name + ' has a comment line with a semicolon: ' + bad[0]);
        check(text.split('\n').every(function (l) { return (l.length - l.replace(/^ +/, '').length) % 4 === 0; }), name + ' is indented by 4 spaces');
    });
    check(typeof module === 'object' && require(path.join(JS_DIR, 'kit.js')) === SM.kit && require(path.join(JS_DIR, 'blocks.js')) === SM.blocks,
        'both files hand their part to require()');
});

// ---- a few files with several layers, the way a real one looks

(function () {
    function file(lines, values) {
        return lines.map(function (line, i) {
            var spec = specOf(line);
            if (!spec) { throw new Error('a line of this test is not understood: ' + line); }
            return { spec: spec, chunk: blocks.printChunk({ name: 'layer ' + (i + 1), spec: spec, values: values && values[i] }) };
        });
    }
    var everything = KIND_ORDER.map(function (id) {
        return { spec: blocks.defaultSpec(id), chunk: blocks.printChunk({ name: id, spec: blocks.defaultSpec(id) }) };
    });
    var files = [
        ['one new layer of every kind', everything],
        ['two layers of a kind side by side', file(['hexagon outline glow colour:mainColor', 'hexagon filled glow size=bass colour:accentColor',
            'rings glow colour:mainColor', 'rings hex inward rainbow', 'sparks colour:mainColor', 'sparks rainbow over'])],
        ['hex beacon', file(['backdrop', 'hexagon outline glow turn=spin colour:mainColor turnSpeed:spinSpeed',
            'hexagon filled glow size=bass+beat colour:accentColor', 'shockwave hex flash colour:mainColor'],
        [null, { size: '0.31' }, { size: '0.08' }])],
        ['sound ring', file(['spectrum mirror colour:mainColor', 'circle outline glow size=bass+beat colour:accentColor'])],
        ['honeycomb', file(['hexgrid lines cells sound colour:mainColor', 'hexagon outline glow bright=beat colour:accentColor'])],
        ['radar', file(['rings colour:mainColor', 'sweep glow turnSpeed:radarSpeed colour:mainColor', 'arc glow turn=spin colour:accentColor'])],
        ['hearts', file(['heart filled glow around size=beat+boop orbit=spin colour:accentColor', 'heart filled glow size=kick colour:mainColor'])],
        ['comet', file(['star filled glow around orbit=spin colour:mainColor', 'sparks colour:accentColor', 'trails'])],
        ['two pictures', file(['picture over image:uPicture', 'picture tint image:uPicture2 turn=spin colour:mainColor'])]
    ];
    files.forEach(function (f) {
        var text = assemble(f[1]);
        compileLater('a file', f[0], 'file', text);
        compileLater('a file', f[0], 'preview', previewTwin(text));
    });
    // the compiler has to be able to say no, or its yes means nothing
    compileLater('a file', 'a broken file is refused', 'file',
        assemble(everything).replace('float aa = 1.5 / res.y;', 'float aa = 1 / res.y;'), true);
    compileLater('a file', 'a file that uses what it did not ask for is refused', 'file',
        assemble(file(['hexagon outline glow'])).replace('uv - at', 'uv - at * bass'), true);
})();

// ---- compile everything that was gathered, a few at a time

function compileAll(list, done) {
    var results = new Array(list.length);
    var next = 0, running = 0, finished = 0;
    var limit = 6;

    function settle(i, status, text) {
        if (results[i]) { return; }
        results[i] = { status: status, text: text };
        running--;
        finished++;
        if (finished === list.length) { done(results); } else { launch(); }
    }
    function start(i) {
        running++;
        var out = '';
        var p = child.spawn('glslangValidator', ['--stdin', '-S', 'frag'], { stdio: ['pipe', 'pipe', 'pipe'] });
        p.stdout.on('data', function (d) { out += d; });
        p.stderr.on('data', function (d) { out += d; });
        p.on('error', function (e) { settle(i, -1, String(e)); });
        p.on('close', function (code) { settle(i, code, out); });
        p.stdin.on('error', function () {});
        p.stdin.end(list[i].text);
    }
    function launch() {
        while (running < limit && next < list.length) { start(next++); }
    }
    if (!list.length) { done(results); return; }
    launch();
}

// the message of the compiler with the line it points at
function compilerSays(job, result) {
    var lines = result.text.split('\n').filter(function (l) { return /ERROR|WARNING/.test(l) && !/compilation errors/.test(l); }).slice(0, 3);
    var source = job.text.split('\n');
    return lines.map(function (l) {
        var m = /0:(\d+):/.exec(l);
        return l.trim() + (m && source[Number(m[1]) - 1] !== undefined ? '\n    line ' + m[1] + ': ' + source[Number(m[1]) - 1].trim() : '');
    }).join('\n  ') || result.text.trim() || 'the compiler said nothing and left with ' + result.status;
}

function finish() {
    if (failures) {
        console.log('not ok, ' + failures + ' of ' + total + ' checks failed');
        process.exitCode = 1;
    } else {
        console.log('ok ' + total + ' checks');
    }
}

(function () {
    var probe = child.spawnSync('glslangValidator', ['--version'], { encoding: 'utf8' });
    if (probe.error) {
        current = { name: 'GLSL: every chunk compiles', count: 0, bad: [] };
        if (process.env.SM_SKIP_GLSLANG === '1') {
            console.log('SKIP GLSL: glslangValidator is not installed, ' + jobs.length + ' programs were NOT compiled');
        } else {
            check(false, 'glslangValidator is not installed, so the GLSL can not be checked.\n' +
                'Install it (brew install glslang, or apt install glslang-tools), or set SM_SKIP_GLSLANG=1 to leave this part out.');
            report();
        }
        finish();
        return;
    }
    compileAll(jobs, function (results) {
        current = { name: 'GLSL: ' + jobs.length + ' programs through glslangValidator, as a file and as its preview twin', count: 0, bad: [] };
        jobs.forEach(function (job, i) {
            var result = results[i];
            if (job.mustFail) {
                check(result.status !== 0 && /ERROR/.test(result.text), job.what + ', ' + job.line + ': the compiler let it pass');
                return;
            }
            check(result.status === 0 && !/WARNING/.test(result.text), function () {
                return job.what + ', ' + job.form + ' form: ' + job.line + '\n  ' + compilerSays(job, result);
            });
        });
        report();
        finish();
    });
})();
