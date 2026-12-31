// Runs js/suit-gl.js against the strict pretend WebGL2 context of mockgl.js.
// Nothing is drawn. What is checked is what the suit asks the context to do,
// and that no WebGL2 rule is broken on the way.
//
//     node tests/test_suit_gl.js
//
// The pretend context compiles with glslangValidator, so that has to be
// installed. Set SM_SKIP_GLSLANG=1 to leave this file out without it.
'use strict';

const fs = require('fs');
const path = require('path');
const child = require('child_process');
const TOOL = path.join(__dirname, '..');

if (child.spawnSync('glslangValidator', ['--version']).error) {
    const skip = process.env.SM_SKIP_GLSLANG === '1';
    console.log(skip ? 'SKIP all of it: glslangValidator is not installed' : 'glslangValidator is not installed, and nothing in here works without it.\n' +
        'Install it (brew install glslang, or apt install glslang-tools), or set SM_SKIP_GLSLANG=1 to leave this out.');
    process.exit(skip ? 0 : 1);
}

const mock = require('./mockgl.js');
const C = mock.C;

// ---- a pretend page

let nowMs = 1000;
let rafQueue = [];
let rafCount = 0;
globalThis.requestAnimationFrame = function (fn) { rafQueue.push({ id: ++rafCount, fn: fn }); return rafCount; };
globalThis.cancelAnimationFrame = function (id) { rafQueue = rafQueue.filter(function (r) { return r.id !== id; }); };
Object.defineProperty(globalThis, 'performance', {
    value: { now: function () { return nowMs; } }, configurable: true, writable: true
});

// one turn of the browser's frame clock
function tick(ms) {
    nowMs += ms;
    const batch = rafQueue;
    rafQueue = [];
    batch.forEach(function (r) { r.fn(nowMs); });
}

// a canvas the stand-in pictures are drawn on. It only remembers the text.
const pretendDocument = {
    createElement: function (tag) {
        if (tag !== 'canvas') { throw new Error('unexpected element ' + tag); }
        const c = { width: 0, height: 0, texts: [], rects: 0, drawn: [] };
        const g = {
            fillStyle: '', font: '', textAlign: '', textBaseline: '',
            drawImage: function (what, x, y) { c.drawn.push([what, x, y, c.width, c.height]); },
            fillRect: function () { c.rects += 1; },
            fillText: function (text) { c.texts.push(text); },
            measureText: function (text) { return { width: String(text).length * 7 }; }
        };
        c.getContext = function (kind) { return kind === '2d' ? g : null; };
        return c;
    }
};
globalThis.document = pretendDocument;

class ImageBitmap {
    constructor(w, h) { this.width = w; this.height = h; }
}
globalThis.ImageBitmap = ImageBitmap;

require(path.join(TOOL, 'js/core.js'));
require(path.join(TOOL, 'js/suit-state.js'));
require(path.join(TOOL, 'js/suit-gl.js'));
const SM = globalThis.SM;

// ---- checks

let checks = 0, failures = 0, where = '';

function ok(cond, what) {
    checks += 1;
    if (!cond) {
        failures += 1;
        console.log('FAIL [' + where + '] ' + what);
    }
}

function same(a, b) {
    if (a === b) { return true; }
    if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') { return false; }
    if (Array.isArray(a) !== Array.isArray(b)) { return false; }
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) { return false; }
    return ka.every(function (k) { return same(a[k], b[k]); });
}

function eq(got, want, what) {
    ok(same(got, want), what + ' (got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want) + ')');
}

function near(got, want, eps, what) {
    ok(typeof got === 'number' && Math.abs(got - want) <= eps, what + ' (got ' + got + ', want ' + want + ')');
}

function flush() { return new Promise(function (r) { setImmediate(r); }); }

// ---- helpers around one suit

function newSuit(mockOptions, suitOptions) {
    const canvas = mock.createCanvas(mockOptions || {});
    const suit = SM.suit.create(canvas, suitOptions === undefined ? { gap: 48 } : suitOptions);
    const env = {
        canvas: canvas, suit: suit, gl: canvas.gl, st: suit.state,
        frames: [], lost: 0, restored: 0, resources: [], errors: []
    };
    suit.on('frame', function (e) { env.frames.push(e); });
    suit.on('lost', function () { env.lost += 1; });
    suit.on('restored', function () { env.restored += 1; });
    suit.on('resources', function (e) { env.resources.push(e); });
    suit.on('error', function (e) { env.errors.push(e); });
    return env;
}

// no rule broken, no error inside a frame
function clean(env, what) {
    const m = env.gl.mock.takeMistakes();
    ok(m.length === 0, what + ': the context saw ' + m.length + ' mistake(s): ' + m.slice(0, 4).join(' | '));
    const e = env.errors.splice(0, env.errors.length);
    ok(e.length === 0, what + ': error event(s): ' + e.map(function (x) { return x && x.message; }).slice(0, 3).join(' | '));
}

// draws one frame and sorts what happened
function shot(env, dt) {
    env.gl.mock.takeOps();
    if (dt) { env.st.clock.tick(dt); }
    const before = env.frames.length;
    const done = env.suit.drawOnce();
    const ops = env.gl.mock.takeOps();
    const draws = ops.filter(function (o) { return o.op === 'draw'; });
    return {
        done: done,
        ops: ops,
        fins: draws.filter(function (o) { return o.target !== 'canvas'; }),
        blits: draws.filter(function (o) { return o.target === 'canvas'; }),
        clears: ops.filter(function (o) { return o.op === 'clear'; }),
        reads: ops.filter(function (o) { return o.op === 'read'; }),
        event: env.frames.length > before ? env.frames[env.frames.length - 1] : null
    };
}

function tex(env, id) { return env.gl.mock.object(id); }

// ---- shaders for the tests

function usage(decl) {
    const m = /^(?:(?:lowp|mediump|highp)\s+)?(\w+)\s+(\w+)(?:\[(\d+)\])?$/.exec(decl);
    if (!m) { throw new Error('bad declaration ' + decl); }
    // the last element of an array, so the whole array counts as used
    const type = m[1], name = m[3] ? m[2] + '[' + (parseInt(m[3], 10) - 1) + ']' : m[2];
    switch (type) {
    case 'float': case 'vec4': return '    c += vec4(' + name + ');';
    case 'int': case 'uint': return '    c.r += float(' + name + ');';
    case 'bool': return '    if (' + name + ') { c.r += 1.0; }';
    case 'vec2': return '    c.rg += ' + name + ';';
    case 'vec3': return '    c.rgb += ' + name + ';';
    case 'ivec2': case 'uvec2': case 'bvec2': return '    c.rg += vec2(' + name + ');';
    case 'ivec3': return '    c.rgb += vec3(' + name + ');';
    case 'mat2': return '    c.rg += ' + name + ' * vec2(1.0);';
    case 'mat3': return '    c.rgb += ' + name + ' * vec3(1.0);';
    case 'mat4': return '    c += ' + name + ' * vec4(1.0);';
    case 'mat2x3': return '    c.rgb += ' + name + ' * vec2(1.0);';
    case 'sampler2D': return '    c += texture(' + name + ', v_fragCoord / 720.0);';
    case 'samplerCube': return '    c += texture(' + name + ', vec3(1.0));';
    case 'sampler3D': return '    c += texture(' + name + ', vec3(0.5));';
    case 'isampler2D': return '    c += vec4(texture(' + name + ', vec2(0.5)));';
    default: throw new Error('no usage line for ' + type);
    }
}

let shaderCount = 0;

// a fragment shader that reads every uniform of the list. Each one is a new text.
function shader(list, o) {
    o = o || {};
    shaderCount += 1;
    return ['#version 300 es', 'precision highp float;', '// test shader ' + shaderCount + (o.note ? ' ' + o.note : '')]
        .concat(list.map(function (d) { return 'uniform ' + d + ';'; }))
        .concat(['in vec2 v_fragCoord;', 'out vec4 fragColor;', 'void main() {', '    vec4 c = vec4(v_fragCoord, 0.0, 1.0) * 0.001;'])
        .concat(list.map(usage))
        .concat(['    fragColor = c;', '}', ''])
        .join('\n');
}

const PLAIN = ['float iTime', 'vec2 iResolution', 'int frame'];

function anim(o) {
    return Object.assign({ key: 'test', name: 'Test', uniforms: [], resources: [] }, o || {});
}

function names(list) { return list.map(function (a) { return a.name; }).sort(); }

function picture(w, h, more) { return Object.assign({ naturalWidth: w, naturalHeight: h, width: w, height: h }, more || {}); }

function video(w, h) {
    return {
        videoWidth: w, videoHeight: h, readyState: 4, currentTime: 0, paused: true, plays: 0, pauses: 0,
        muted: false, loop: false, playsInline: false,
        play: function () { this.paused = false; this.plays += 1; return Promise.resolve(); },
        pause: function () { this.paused = true; this.pauses += 1; }
    };
}

// ---- the tests

const sections = [];
function section(name, fn) { sections.push({ name: name, fn: fn }); }

section('helpers', function () {
    const P = SM.suit.parseLog;
    eq(P('ERROR: 0:6: \'nothere\' : undeclared identifier \nERROR: 0:6: \'\' : compilation terminated \n'),
        [{ line: 6, message: '\'nothere\' : undeclared identifier' }, { line: 6, message: '\'\' : compilation terminated' }],
        'two error lines');
    eq(P('ERROR: 0:12: \'x\' : syntax error\r\n\u0000'), [{ line: 12, message: '\'x\' : syntax error' }], 'CRLF and a NUL at the end');
    eq(P('WARNING: 0:3: \'y\' : not used\nERROR: 0:40: boom'), [{ line: 40, message: 'boom' }], 'a warning is left out');
    eq(P('ERROR: 2:7: later string'), [{ line: 7, message: 'later string' }], 'any source number');
    eq(P('Varyings do not match'), [{ line: 0, message: 'Varyings do not match' }], 'text with no line');
    eq(P('ERROR: Linking fragment stage: no main'), [{ line: 0, message: 'Linking fragment stage: no main' }], 'a link error has line 0');
    eq(P('ERROR: 0:3: real\nsome other line'), [{ line: 3, message: 'real' }], 'loose text is dropped when a line was found');
    eq(P(''), [], 'empty log');
    eq(P(null), [], 'null log');
    eq(P(undefined), [], 'undefined log');
    eq(P('WARNING: 0:1: only a warning'), [], 'only warnings');

    // the disc
    const d = SM.suit.discVertices();
    eq(d.length, 192, '96 corners');
    const r = (1 + 4 / 720) / Math.cos(Math.PI / 96);
    let radiusOk = true;
    const angles = {};
    for (let i = 0; i < 96; i++) {
        const x = d[i * 2], y = d[i * 2 + 1];
        if (Math.abs(Math.hypot(x, y) - r) > 1e-6) { radiusOk = false; }
        let k = Math.round(Math.atan2(y, x) / (2 * Math.PI / 96));
        if (Math.abs(Math.atan2(y, x) / (2 * Math.PI / 96) - k) > 1e-4) { radiusOk = false; }
        angles[((k % 96) + 96) % 96] = true;
    }
    ok(radiusOk, 'every corner sits on the radius, on a multiple of 3.75 degrees');
    eq(Object.keys(angles).length, 96, 'all 96 corners are there, each once');
    near(r * Math.cos(Math.PI / 96) * 360, 362, 1e-9, 'the flat sides reach 2 pixels past the round screen');
    // as a strip the triangles tile the shape: same turn direction, areas add up to the whole
    let area = 0, turnOk = true;
    for (let i = 0; i + 2 < 96; i++) {
        const ax = d[i * 2], ay = d[i * 2 + 1], bx = d[i * 2 + 2], by = d[i * 2 + 3], cx = d[i * 2 + 4], cy = d[i * 2 + 5];
        let a = ((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) / 2;
        if (i % 2) { a = -a; }
        if (!(a > 0) && !(a < 0)) { turnOk = false; }
        if (i > 0 && (a > 0) !== (area > 0)) { turnOk = false; }
        area += a;
    }
    ok(turnOk, 'the strip never folds back');
    near(Math.abs(area), 0.5 * 96 * r * r * Math.sin(2 * Math.PI / 96), 1e-5, 'the strip covers the whole 96 sided shape, once');
    eq(Array.from(SM.suit.quadVertices()), [-1, -1, 1, -1, -1, 1, 1, 1], 'the full square');

    // the GLSL this file brings along
    const v720 = SM.suit.vertexSource(720), v503 = SM.suit.vertexSource(503);
    ok(v720.indexOf('#version 300 es\n') === 0, 'the vertex stage starts with the version line');
    ok(v720.indexOf('* 720.0;') > 0, 'the width is written into the vertex stage');
    ok(v503.indexOf('* 503.0;') > 0, 'another width');
    ok(mock.compileReal(v720, 'vert').ok && mock.compileReal(v503, 'vert').ok, 'the vertex stage compiles');
    const b = SM.suit.blitSources;
    ok(mock.compileReal(b.vertex, 'vert').ok && mock.compileReal(b.fragment, 'frag').ok, 'the copy shaders compile');
    const link = mock.linkReal(b.vertex, b.fragment);
    ok(link.ok, 'the copy program links');
    eq(link.uniforms.map(function (u) { return u.name; }).sort(), ['uFlip', 'uPicture'], 'the copy program has its two uniforms');
    ok(SM.t('suit.noWebgl') !== 'suit.noWebgl' && SM.t('suit.noPicture') === 'no picture', 'the strings are registered');
});

section('create', function () {
    let threw = null;
    try { SM.suit.create(mock.createCanvas({ noWebgl: true }), { gap: 48 }); } catch (e) { threw = e; }
    ok(threw instanceof Error && threw.message === SM.t('suit.noWebgl'), 'no WebGL2 throws a sentence');

    const env = newSuit();
    eq([env.canvas.width, env.canvas.height], [1488, 720], 'canvas size with a gap of 48');
    eq(env.gl.mock.attrs.antialias, false, 'no antialias');
    eq(env.gl.mock.attrs.alpha, false, 'no alpha');
    eq(env.gl.mock.attrs.depth, false, 'no depth');
    eq(env.canvas.listenerCount('webglcontextlost'), 1, 'listens for the loss');
    eq(env.canvas.listenerCount('webglcontextrestored'), 1, 'listens for the return');
    ok(env.st && typeof env.st.frame === 'function' && typeof env.st.clock.tick === 'function', 'suit.state is a suit state');
    eq(env.suit.missing, [], 'nothing missing');
    eq(env.suit.finRect('left'), { x: 0, y: 0, w: 720, h: 720 }, 'left fin rectangle');
    eq(env.suit.finRect('right'), { x: 768, y: 0, w: 720, h: 720 }, 'right fin rectangle');
    ['setProgram', 'setResourceLoader', 'setAudio', 'start', 'stop', 'drawOnce', 'setFpsCap', 'resetFeedback', 'on', 'finRect', 'dispose']
        .forEach(function (k) { ok(typeof env.suit[k] === 'function', 'suit.' + k + ' is there'); });
    clean(env, 'after create');

    // every texture so far is LINEAR, REPEAT, no mipmaps
    const textures = env.gl.mock.alive('texture');
    ok(textures.length >= 6, 'targets, sound and the clear pixel exist');
    ok(textures.every(function (t) {
        return t.min === C.LINEAR && t.mag === C.LINEAR && t.wrapS === C.REPEAT && t.wrapT === C.REPEAT && !t.mips;
    }), 'LINEAR and REPEAT everywhere');
    const targets = textures.filter(function (t) { return t.format === C.RGBA8 && t.w === 720; });
    eq(targets.length, 4, 'two pictures per fin, 720 wide');
    ok(targets.every(function (t) { return t.h === 720 && t.content.kind === 'clear' && same(t.content.color, [0, 0, 0, 0]); }),
        'they start cleared to nothing');
    const sound = textures.filter(function (t) { return t.format === C.R16F; });
    eq(sound.length, 1, 'one sound texture');
    eq([sound[0].w, sound[0].h], [512, 2], 'it is 512 by 2');
    eq([sound[0].data[0], sound[0].data[511], sound[0].data[512], sound[0].data[1023]], [0, 0, 0.5, 0.5], 'it starts silent');

    // a frame with nothing loaded: a black canvas
    const s = shot(env);
    ok(s.done, 'drawOnce says it drew');
    eq(s.fins.length + s.blits.length, 0, 'nothing to draw yet');
    eq(s.clears.map(function (c) { return [c.target, c.color]; }), [['canvas', [0, 0, 0, 1]]], 'the canvas is cleared to black');
    eq(s.event.mirror.reason, 'empty', 'frame event says nothing is loaded');
    eq([s.event.events, s.event.fps, s.event.time, s.event.drawn], [null, 0, 0, 0], 'frame event of an empty suit');
    clean(env, 'empty frame');

    const wide = newSuit({}, { gap: 0 });
    eq([wide.canvas.width, wide.suit.finRect('right').x], [1440, 720], 'gap 0');
    const dflt = newSuit({}, null);
    eq(dflt.canvas.width, 1488, 'the gap is 48 when none is given');
    const own = SM.suitState.create({ mirrorMode: 'off' });
    const mine = SM.suit.create(mock.createCanvas({}), { state: own });
    ok(mine.state === own, 'a state can be handed in');
    env.suit.dispose();
    wide.suit.dispose();
    dflt.suit.dispose();
    mine.dispose();
});

section('first program, mirror, redraw', function () {
    const env = newSuit();
    const src = shader(PLAIN);
    const r = env.suit.setProgram({ source: src, animation: anim(), keep: false });
    eq([r.ok, r.errors], [true, []], 'a good shader');
    eq(r.active.slice().sort(function (a, b) { return a.name < b.name ? -1 : 1; }),
        [{ name: 'frame', type: 'int' }, { name: 'iResolution', type: 'vec2' }, { name: 'iTime', type: 'float' }], 'the active uniforms with their types');

    let s = shot(env);
    eq(s.event.mirror, { on: true, flip: false, reason: 'same' }, 'mirror mode is on');
    eq(s.fins.length, 1, 'only one fin is drawn');
    eq(s.blits.length, 2, 'and shown twice');
    const fin = s.fins[0];
    eq([fin.mode, fin.count], [C.TRIANGLE_STRIP, 96], 'a plain shader is drawn on the disc');
    eq(fin.viewport, [0, 0, 720, 720], 'viewport of the picture');
    eq(fin.values, { iTime: [0], iResolution: [720, 720], frame: [0] }, 'first frame values');
    ok(fin.vertexSource === SM.suit.vertexSource(720) && fin.fragmentSource === src, 'the fragment goes in as it is, behind the engine vertex stage');
    // the order of a frame: clear the picture, draw it, clear the canvas, copy twice
    eq(s.ops.map(function (o) { return o.op + ':' + (o.target === 'canvas' ? 'canvas' : 'picture'); }),
        ['clear:picture', 'draw:picture', 'clear:canvas', 'draw:canvas', 'draw:canvas'], 'order of a frame');
    eq(s.clears[0].color, [0, 0, 0, 0], 'the picture is cleared to nothing');
    eq(s.clears[0].texture, fin.texture, 'the clear is for the picture that is drawn next');
    eq(s.clears[1].color, [0, 0, 0, 1], 'the canvas is cleared to black');
    eq(s.blits.map(function (b) { return b.viewport; }), [[0, 0, 720, 720], [768, 0, 720, 720]], 'left place then right place');
    eq(s.blits.map(function (b) { return b.count; }), [4, 4], 'the copy is a full square');
    eq(s.blits.map(function (b) { return b.values.uFlip; }), [[0], [0]], 'no flip');
    eq(s.blits.map(function (b) { return b.reads.uPicture.texture; }), [fin.texture, fin.texture], 'both places show the right fin picture');
    eq(s.blits[0].reads.uPicture.unit, 0, 'the copy reads unit 0');
    eq([s.event.drawn, s.event.size, s.event.redraw, s.event.time], [1, 720, false, 0], 'frame event extras');
    clean(env, 'first frame');

    // the same clock time again: the same frame, into the same picture
    const again = shot(env);
    eq(again.fins[0].values.frame, [0], 'frame number stays on a redraw');
    eq(again.fins[0].texture, fin.texture, 'a redraw goes into the same picture');
    eq(again.event.redraw, true, 'the event says redraw');

    s = shot(env, 0.1);
    eq(s.fins[0].values.frame, [1], 'frame number moves on');
    near(s.fins[0].values.iTime[0], 0.1, 1e-6, 'iTime follows the clock');
    ok(s.fins[0].texture !== fin.texture, 'a new frame goes into the other picture');
    near(s.event.time, 0.1, 1e-6, 'time in the frame event');
    clean(env, 'more frames');

    // mirror mode off: both fins are drawn, each shown in its place
    env.st.setMirrorMode('off');
    s = shot(env, 0.1);
    eq(s.event.mirror.reason, 'off', 'mirror off');
    eq(s.fins.length, 2, 'both fins are drawn');
    ok(s.fins[0].texture !== s.fins[1].texture, 'into two pictures');
    const shown = s.blits.map(function (b) { return b.reads.uPicture.texture; });
    ok(shown[0] !== shown[1] && s.fins.some(function (f) { return f.texture === shown[0]; }) &&
        s.fins.some(function (f) { return f.texture === shown[1]; }), 'each place shows its own picture');
    eq(s.event.drawn, 2, 'two fins drawn');
    eq(s.clears.length, 3, 'one clear per picture and one for the canvas');
    clean(env, 'mirror off');
    env.suit.dispose();
});

section('per fin values on one shared program', function () {
    const env = newSuit();
    const src = shader(PLAIN.concat(['float speed', 'float glow', 'vec3 tint']));
    const a = anim({
        uniforms: [
            { name: 'speed', perFin: true, left: { type: 'float', value: 1 }, right: { type: 'float', value: 2 } },
            { name: 'glow', perFin: true, left: { type: 'float', value: 0.7 } },
            { name: 'tint', type: 'vec3', value: [1, 0.5, 0.25] }
        ]
    });
    const r = env.suit.setProgram({ source: src, animation: a, keep: false });
    eq([r.ok, r.errors.length], [true, 0], 'compiles');
    let s = shot(env);
    eq([s.event.mirror.on, s.event.mirror.reason, s.event.mirror.setting], [false, 'values', 'speed'], 'the fins differ, so no mirror');
    eq(s.fins.length, 2, 'both drawn');
    // which draw is which fin: the left one is shown at x 0
    function byFin(sh) {
        const left = sh.blits.filter(function (b) { return b.viewport[0] === 0; })[0].reads.uPicture.texture;
        const out = {};
        sh.fins.forEach(function (f) { out[f.texture === left ? 'left' : 'right'] = f; });
        return out;
    }
    let f = byFin(s);
    eq([f.left.values.speed, f.right.values.speed], [[1], [2]], 'each fin gets its own speed');
    eq(f.left.values.glow, [0.7], 'the left fin has glow');
    ok(f.right.values.glow === undefined || same(f.right.values.glow, [0]), 'the right fin has no glow');
    eq(f.left.values.tint, [1, 0.5, 0.25], 'a vec3 goes in as three numbers');
    s = shot(env, 0.05);
    f = byFin(s);
    eq(f.right.values.glow, [0], 'the right fin still reads 0 after the left fin wrote the shared program');
    eq(f.left.values.glow, [0.7], 'and the left fin still has its own');
    eq([f.left.values.speed, f.right.values.speed], [[1], [2]], 'speeds stay apart');
    clean(env, 'per fin values');

    // The same text again. Kept, the program holds what was written to it. A fresh
    // start is a fresh program: what the sliders that are gone had written is gone.
    const bare = anim({ uniforms: [{ name: 'tint', type: 'vec3', value: [0, 0, 1] }] });
    env.suit.setProgram({ source: src, animation: bare, keep: true });
    s = shot(env, 0.05);
    eq(s.fins.length, 1, 'the fins are the same now, so only the right one is drawn');
    eq([s.fins[0].values.speed, s.fins[0].values.tint], [[2], [1, 0.5, 0.25]],
        'kept: the program still holds the speed of the slider that is gone, and the colour the person left');
    env.suit.setProgram({ source: src, animation: bare, keep: false });
    s = shot(env, 0.05);
    eq(s.fins.length, 1, 'the fins are the same now, so one is drawn');
    eq([s.fins[0].values.glow, s.fins[0].values.speed, s.fins[0].values.tint], [[0], [0], [0, 0, 1]], 'a fresh start: back to 0, like a new program');
    clean(env, 'the same text again');

    // only mirrorX differs and the shader reads it: one picture, the copy is flipped
    const flipSrc = shader(PLAIN.concat(['float mirrorX']));
    const flipAnim = anim({ uniforms: [{ name: 'mirrorX', perFin: true, left: { type: 'float', value: 1 }, right: { type: 'float', value: 0 } }] });
    env.suit.setProgram({ source: flipSrc, animation: flipAnim, keep: false });
    s = shot(env);
    eq(s.event.mirror, { on: true, flip: true, reason: 'mirrorX' }, 'mirror with a flip');
    eq(s.fins.length, 1, 'one fin drawn');
    eq(s.fins[0].values.mirrorX, [0], 'it is the right fin');
    eq(s.blits.map(function (b) { return [b.viewport[0], b.values.uFlip[0]]; }), [[0, 1], [768, 0]], 'the left place is flipped, the right is not');
    eq(s.blits.map(function (b) { return b.reads.uPicture.texture; }), [s.fins[0].texture, s.fins[0].texture], 'both from the right picture');

    // the shader does not read mirrorX: a plain copy
    env.suit.setProgram({ source: shader(PLAIN), animation: flipAnim, keep: false });
    s = shot(env);
    eq(s.event.mirror, { on: true, flip: false, reason: 'mirrorXUnused' }, 'mirror without a flip');
    eq(s.blits.map(function (b) { return b.values.uFlip[0]; }), [0, 0], 'no flip');
    clean(env, 'mirrorX');
    env.suit.dispose();
});

section('settings of every kind', function () {
    const env = newSuit();
    const list = PLAIN.concat(['float size', 'vec3 tint', 'int count', 'float wrong', 'mat2 turn', 'bool flag', 'uint steps',
        'ivec2 cell', 'vec4 box', 'vec2 at', 'mat3 big', 'mat2x3 odd', 'float list[3]']);
    const a = anim({
        uniforms: [
            { name: 'size', type: 'float', value: 0.5, min: 0, max: 1 },
            { name: 'tint', type: 'vec3', value: [1, 0.5, 0.25] },
            { name: 'count', type: 'int', value: 3 },
            { name: 'wrong', type: 'vec3', value: [1, 2, 3] },
            { name: 'box', type: 'vec4', value: [1, 2, 3, 4] },
            { name: 'at', type: 'vec2', value: [0.25, 0.75] },
            { name: 'list', type: 'float', value: 2 },
            { name: 'notInShader', type: 'float', value: 9 }
        ]
    });
    env.st.setExtra('turn', [1, 0, 0, 1]);
    env.st.setExtra('flag', 1);
    env.st.setExtra('steps', 4);
    env.st.setExtra('cell', [2, 3]);
    env.st.setExtra('big', [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    env.st.setExtra('odd', [1, 2, 3, 4, 5, 6]);
    const r = env.suit.setProgram({ source: shader(list), animation: a, keep: false });
    eq([r.ok, r.errors], [true, []], 'compiles, nothing to say');
    ok(r.active.some(function (u) { return u.name === 'list' && u.type === 'float' && u.size === 3; }), 'an array is listed once, without [0], with its size');
    ok(r.active.every(function (u) { return u.name.indexOf('[') < 0; }), 'no [0] in any name');
    const s = shot(env);
    const v = s.fins[0].values;
    eq(v.size, [0.5], 'float');
    eq(v.tint, [1, 0.5, 0.25], 'vec3');
    eq(v.count, [3], 'int');
    eq(v.box, [1, 2, 3, 4], 'vec4');
    eq(v.at, [0.25, 0.75], 'vec2');
    eq(v.turn, [1, 0, 0, 1], 'mat2');
    eq(v.flag, [1], 'bool');
    eq(v.steps, [4], 'uint');
    eq(v.cell, [2, 3], 'ivec2');
    eq(v.big, [1, 2, 3, 4, 5, 6, 7, 8, 9], 'mat3');
    eq(v.odd, [1, 2, 3, 4, 5, 6], 'mat2x3');
    ok(v.wrong === undefined, 'a vec3 value for a float uniform is skipped');
    ok(v.list === undefined, 'an array is never fed');
    ok(v.notInShader === undefined, 'a setting the shader does not read goes nowhere');
    clean(env, 'settings');

    // a live change shows on the next frame
    env.st.setValue('size', 0.9);
    eq(shot(env, 0.01).fins[0].values.size, [0.9], 'a moved slider');

    // a suit slider named like a built-in wins over it
    const r2 = env.suit.setProgram({
        source: shader(PLAIN), keep: false,
        animation: anim({ uniforms: [{ name: 'iTime', type: 'float', value: 5 }] })
    });
    eq(r2.errors, [], 'no complaint');
    const s2 = shot(env, 0.5);
    eq(s2.fins[0].values.iTime, [5], 'the setting takes the place of the built-in');
    near(s2.event.time, 0.5, 1e-6, 'the frame event still tells the time');
    clean(env, 'setting named like a built-in');
    env.suit.dispose();
});

section('every built-in with its engine type', function () {
    const env = newSuit();
    const list = ['float iTime', 'int frame', 'vec2 iResolution', 'float iBoop', 'float iBoopTime', 'float iFace', 'float iFacePrev',
        'float iFaceTime', 'vec4 iSensors', 'vec4 iSystem', 'vec4 iDate'];
    eq(list.map(function (d) { return d.split(' ')[1]; }).sort(), Object.keys(SM.engine.builtins).sort(), 'the test knows every built-in');
    list.forEach(function (d) {
        const p = d.split(' ');
        eq(SM.engine.builtins[p[1]].type, p[0], 'engine type of ' + p[1]);
    });
    const r = env.suit.setProgram({ source: shader(list), animation: anim(), keep: false });
    eq([r.ok, r.errors], [true, []], 'the engine types raise nothing');
    env.st.press();
    env.st.setFace(3);
    env.st.setSensors([20, 40, 1000, 5]);
    const v = shot(env, 0.25).fins[0].values;
    eq(Object.keys(v).sort(), list.map(function (d) { return d.split(' ')[1]; }).sort(), 'every built-in is written');
    eq(v.iResolution, [720, 720], 'iResolution');
    eq(v.frame, [0], 'frame is a whole number');
    ok(v.iBoop[0] > 0 && v.iBoop[0] <= 1, 'iBoop eases in');
    near(v.iBoopTime[0], 0.25, 1e-6, 'iBoopTime');
    eq([v.iFace, v.iFacePrev], [[3], [0]], 'face and the one before');
    eq(v.iSensors, [20, 40, 1000, 5], 'sensors');
    eq(v.iSystem, [-1, -1, -1, -1], 'system readings that are not known');
    eq(v.iDate.length, 4, 'date has four numbers');
    clean(env, 'built-ins');
    env.suit.dispose();
});

section('wrong types', function () {
    const env = newSuit();
    const list = ['int iTime', 'vec2 iBoop', 'int speedPhase', 'int bpm', 'float frame', 'vec3 prevFrame', 'float iResolution[2]',
        'float fine', 'vec2 turnCycles'];
    const a = anim({
        uniforms: [
            { name: 'speed', type: 'float', value: 2 },
            { name: 'bpm', type: 'float', value: 120 },
            { name: 'turn', type: 'float', value: 4 },
            { name: 'fine', type: 'float', value: 0.5 }
        ]
    });
    const r = env.suit.setProgram({ source: shader(list), animation: a, keep: false });
    eq(r.ok, true, 'the shader itself is fine, so it goes on screen');
    eq(names(r.errors.map(function (e) { return { name: e.uniform }; })),
        ['bpm', 'frame', 'iBoop', 'iResolution', 'iTime', 'prevFrame', 'speedPhase', 'turnCycles'], 'one error per wrong type');
    ok(r.errors.every(function (e) { return e.code === 'wrongType' && typeof e.message === 'string' && e.message.length > 20; }),
        'each is {code: wrongType, line, message}');
    // the helper puts the first uniform on line 4
    eq(r.errors.map(function (e) { return e.uniform + ' ' + e.line; }).sort(),
        ['bpm 7', 'frame 8', 'iBoop 5', 'iResolution 10', 'iTime 4', 'prevFrame 9', 'speedPhase 6', 'turnCycles 12'],
        'each sits on the line of its declaration');
    ok(r.errors.every(function (e) { return !/[;\u2014\u2013]/.test(e.message) && e.message.indexOf(e.uniform) >= 0; }),
        'the messages name the uniform and keep to the house punctuation');
    ok(r.errors.every(function (e) { return e.message.indexOf('{') < 0; }), 'no placeholder is left in a message');
    const byName = {};
    r.errors.forEach(function (e) { byName[e.uniform] = e; });
    eq([byName.iTime.declared, byName.iTime.expected], ['int', 'float'], 'iTime declared and expected');
    eq([byName.frame.declared, byName.frame.expected], ['float', 'int'], 'frame declared and expected');
    eq([byName.iResolution.declared, byName.iResolution.expected], ['float[2]', 'vec2'], 'an array of the right base type is wrong too');
    eq([byName.prevFrame.declared, byName.prevFrame.expected], ['vec3', 'sampler2D'], 'prevFrame has to be a sampler');
    eq([byName.turnCycles.declared, byName.turnCycles.expected], ['vec2', 'float'], 'a Cycles sum is float');
    env.st.setMusicClock({ beat: 8, bpm: 128 });
    const s = shot(env, 1);
    const v = s.fins[0].values;
    ['iTime', 'iBoop', 'speedPhase', 'bpm', 'frame', 'prevFrame', 'iResolution', 'turnCycles'].forEach(function (n) {
        ok(v[n] === undefined, n + ' is never uploaded');
    });
    eq(v.fine, [0.5], 'the others still are');
    eq(s.fins[0].count, 4, 'prevFrame is in the program, so the whole square is drawn');
    clean(env, 'wrong types');

    // the right types for sums and bpm raise nothing and are fed
    const good = ['float iTime', 'float speedPhase', 'float bpm', 'float bpmPhase', 'float turnCycles', 'float bpm_speedPhase'];
    const r2 = env.suit.setProgram({ source: shader(good), animation: a, keep: false });
    eq(r2.errors, [], 'float sums and a float bpm are fine');
    env.st.setMusicClock(null);
    let v2 = shot(env, 1).fins[0].values;
    near(v2.speedPhase[0], 2, 1e-6, 'speedPhase adds up speed');
    near(v2.turnCycles[0], 0.25, 1e-6, 'turnCycles adds up 1 / turn');
    near(v2.bpmPhase[0], 120, 1e-6, 'bpmPhase adds up bpm');
    near(v2.bpm_speedPhase[0], 240, 1e-6, 'bpm_speedPhase adds up bpm times speed');
    eq(v2.bpm, [120], 'bpm from the config');
    env.st.setMusicClock({ beat: 16, bpm: 90 });
    v2 = shot(env, 0.5).fins[0].values;
    eq(v2.bpm, [90], 'the song takes over bpm');
    near(v2.bpmPhase[0], (16 + 0.5 * 90 / 60) * 60, 1e-3, 'and bpmPhase follows the place in the song');
    clean(env, 'sums');

    // a name that only looks like a sum is a name like any other
    const r4 = env.suit.setProgram({
        source: shader(['int moonPhase', 'vec2 driftCycles', 'int bpm', 'int speedPhase', 'float iTime']), keep: false,
        animation: anim({
            uniforms: [
                { name: 'moonPhase', type: 'int', value: 3 },
                { name: 'driftCycles', type: 'vec2', value: [0.5, 0.25] },
                { name: 'tint', type: 'vec3', value: [1, 0, 0] }
            ]
        })
    });
    eq(r4.errors, [], 'no slider called moon, drift, bpm or speed: nothing is a sum, nothing is wrong');
    const v4 = shot(env, 0.5).fins[0].values;
    eq([v4.moonPhase, v4.driftCycles], [[3], [0.5, 0.25]], 'and the sliders of those names are fed like any other');
    ok(v4.bpm === undefined && v4.speedPhase === undefined, 'the others stay at 0');
    // a part that is a colour makes no sum either
    const r5 = env.suit.setProgram({
        source: shader(['int tintPhase', 'float iTime']), keep: false,
        animation: anim({ uniforms: [{ name: 'tint', type: 'vec3', value: [1, 0, 0] }] })
    });
    eq(r5.errors, [], 'a colour can not be added up, so tintPhase is no sum');
    // per fin sliders count
    const r6 = env.suit.setProgram({
        source: shader(['int spinPhase', 'float iTime']), keep: false,
        animation: anim({ uniforms: [{ name: 'spin', perFin: true, left: { type: 'float', value: 1 }, right: { type: 'float', value: -1 } }] })
    });
    eq(r6.errors.map(function (e) { return e.uniform; }), ['spinPhase'], 'a slider that is set per fin makes a sum too');
    shot(env, 0.1);
    // an entry that is not per fin is read the way the state reads it: its left and right do not count
    const r7 = env.suit.setProgram({
        source: shader(['int oddPhase', 'float iTime']), keep: false,
        animation: anim({ uniforms: [{ name: 'odd', perFin: false, type: 'vec3', value: [1, 2, 3], left: { type: 'float', value: 1 } }] })
    });
    eq(r7.errors, [], 'a stray left of an entry that is not per fin makes no sum');
    // true and false are numbers on the suit
    const r8 = env.suit.setProgram({
        source: shader(['int flagPhase', 'float iTime']), keep: false,
        animation: anim({ uniforms: [{ name: 'flag', type: 'bool', value: true }] })
    });
    eq(r8.errors.map(function (e) { return e.uniform; }), ['flagPhase'], 'a tick box counts as a number');
    shot(env, 0.1);
    clean(env, 'names that look like sums');

    // a setting the page gives the state later turns the name into a sum
    const moon = anim({ uniforms: [{ name: 'moonPhase', type: 'int', value: 3 }] });
    const r9 = env.suit.setProgram({ source: shader(['int moonPhase', 'float iTime'], { note: 'late' }), keep: false, animation: moon });
    eq(r9.errors, [], 'no moon yet');
    eq(shot(env, 0.5).fins[0].values.moonPhase, [3], 'the slider called moonPhase is shown');
    env.st.setExtra('moon', 2);                 // a preview only setting, the way the page sets one after a compile
    let late = shot(env, 0.5);
    ok(typeof env.st.frame().fins.right.values.moonPhase === 'number' && env.st.frame().fins.right.values.moonPhase !== 3,
        'the state now sends the sum under that name');
    eq(late.fins[0].values.moonPhase, [3], 'a float sum never goes into the int: it keeps what it had');
    eq(env.suit.inspect().errors.map(function (e) { return [e.uniform, e.code, e.expected]; }), [['moonPhase', 'wrongType', 'float']],
        'and inspect() tells');
    eq(env.suit.setProgram({ source: shader(['int moonPhase', 'float iTime'], { note: 'late 2' }), keep: true, animation: moon })
        .errors.map(function (e) { return e.uniform; }), ['moonPhase'], 'the next compile reports it');
    env.st.setExtra('moon', null);
    late = shot(env, 0.5);
    eq(late.fins[0].values.moonPhase, [3], 'without the moon it is a slider again');
    eq(env.suit.inspect().errors, [], 'and nothing is wrong any more');
    env.st.setValue('moon', 5, 'left');         // a live value on one fin only
    shot(env, 0.5);
    eq(env.suit.inspect().errors.map(function (e) { return e.uniform; }), ['moonPhase'], 'a value on one fin is enough');
    eq(env.suit.setProgram({ source: shader(['float moonPhase', 'float iTime']), keep: true, animation: moon }).errors, [],
        'declared as float it is fine');
    eq(shot(env, 0.5).fins[0].values.moonPhase, [3], 'a compile drops a live value that has no slider, so the slider shows');
    env.st.setExtra('moon', 2);
    const sumA = shot(env, 0.5).fins[0].values.moonPhase[0];
    const sumB = shot(env, 0.25).fins[0].values.moonPhase[0];
    near(sumB - sumA, 0.5, 1e-6, 'and with a moon the sum is shown, a quarter of a second at 2 adds a half');
    env.st.setExtra('moon', null);
    clean(env, 'a sum that comes later');

    // a state that can not be asked: the config entry alone decides
    const plainState = SM.suitState.create();
    const dumb = {};
    Object.keys(plainState).forEach(function (k) { if (k !== 'getValue') { dumb[k] = plainState[k]; } });
    const env2 = newSuit({}, { gap: 48, state: dumb });
    eq(env2.suit.setProgram({
        source: shader(['int speedPhase', 'int moonPhase', 'float iTime']), keep: false,
        animation: anim({ uniforms: [{ name: 'speed', type: 'float', value: 1 }] })
    }).errors.map(function (e) { return e.uniform; }), ['speedPhase'], 'without getValue the suit sliders decide');
    dumb.setExtra('moon', 2);
    shot(env2, 0.5);
    eq(env2.suit.inspect().errors.map(function (e) { return e.uniform; }), ['speedPhase'], 'and nothing is asked on the way');
    clean(env2, 'a state without getValue');
    env2.suit.dispose();

    // a resource name on something that is not a sampler
    const r3 = env.suit.setProgram({
        source: shader(['vec3 iChannel0', 'float iChannel1', 'float iTime']), keep: false,
        animation: anim({ resources: [{ name: 'iChannel0', type: 'audio' }, { name: 'iChannel1', type: 'audio' }] })
    });
    eq(r3.errors.map(function (e) { return [e.uniform, e.declared, e.expected]; }), [['iChannel0', 'vec3', 'sampler2D']],
        'a picture name declared as a vector is reported, as one number it is let through');
    eq(shot(env, 0.1).fins[0].values.iChannel1, [3], 'and that number is the texture unit, which is what the suit writes there');
    clean(env, 'picture name on a vector');

    // the unit number goes in after the settings, and only for a picture that is there
    env.suit.setResourceLoader(function (res) { return Promise.resolve(res.file === 'here.png' ? picture(8, 8) : null); });
    const numberAnim = anim({
        uniforms: [{ name: 'snd', type: 'int', value: 40 }, { name: 'gone', type: 'float', value: 0.5 }, { name: 'prevFrame', type: 'float', value: 7 }],
        resources: [{ name: 'gone', type: 'image', file: 'gone.png' }, { name: 'here', type: 'image', file: 'here.png' },
            { name: 'snd', type: 'audio' }, { name: 'odd', type: 'cube' }]
    });
    eq(env.suit.setProgram({
        source: shader(['int snd', 'float gone', 'uint here', 'bool odd', 'float prevFrame', 'float iTime']), keep: false, animation: numberAnim
    }).errors, [], 'plain numbers under picture names are fine on the suit');
    const numbersLoading = shot(env, 0.1).fins[0];
    eq([numbersLoading.values.here, numbersLoading.values.snd], [[3], [4]], 'while a picture is on its way it already has its unit');
    return flush().then(function () {
        const n = shot(env, 0.1).fins[0];
        eq([n.values.here, n.values.snd], [[2], [3]], 'the units of the pictures that are there, the missing one took none');
        eq(n.values.gone, [0.5], 'the missing one keeps its slider value, the suit writes nothing there');
        eq(n.values.prevFrame, [15], 'prevFrame as a number is 15, over its slider');
        ok(n.values.odd === undefined || same(n.values.odd, [0]), 'a resource of a kind the suit does not know writes nothing');
        eq(n.count, 4, 'and the name prevFrame alone asks for the whole square');
        clean(env, 'unit numbers');
        env.suit.setResourceLoader(null);
    }).then(function () {
        return afterNumbers();
    });

    function afterNumbers() {

    // a list of samplers under a picture name: the suit writes one unit number, and a list does not take that
    const r10 = env.suit.setProgram({
        source: shader(['sampler2D pics[2]', 'sampler2D prevFrame[2]', 'sampler2D fine', 'float iTime']), keep: false,
        animation: anim({ resources: [{ name: 'pics', type: 'audio' }, { name: 'fine', type: 'audio' }] })
    });
    eq(r10.errors.map(function (e) { return [e.uniform, e.declared, e.expected].join(' '); }).sort(),
        ['pics sampler2D[2] sampler2D', 'prevFrame sampler2D[2] sampler2D'], 'a list of samplers is reported under both names');
    const s10 = shot(env, 0.1);
    eq(s10.fins[0].count, 4, 'prevFrame is in the program, so the whole square is drawn');
    eq(s10.fins[0].reads.fine.unit, 3, 'the single sampler next to them still reads its sound, on its own unit');
    ok(s10.fins[0].reads.fine.texture !== undefined, 'with a texture behind it');
    eq(env.suit.inspect().resources.map(function (x) { return [x.name, x.unit, x.used]; }), [['pics', 2, false], ['fine', 3, true]],
        'the list is not counted as a reader of its resource');
    shot(env, 0.1);
    clean(env, 'a list of samplers');
    env.suit.dispose();
    }
});

section('where things are declared', function () {
    const lines = SM.suit.uniformLines;
    eq(lines('#version 300 es\nprecision highp float;\nuniform float a;\n\nuniform vec3 b;\n'), { a: 3, b: 5 }, 'one name per line');
    eq(lines('uniform float a, b[3],\n    c;\nuniform highp sampler2D d;\nuniform   lowp   float   e ;'), { a: 1, b: 1, c: 2, d: 3, e: 4 },
        'several names, a list, a second line, a precision');
    eq(lines('// uniform int a;\n/* uniform int b;\n   uniform int c; */ uniform float d;\nuniform float a; // uniform int e;\n'), { d: 3, a: 4 },
        'what sits in a comment does not count, and the lines after it stay right');
    eq(lines('uniform Block { float inside; };\nuniform Other {\n    float more;\n} other;\nuniform float plain;\n'), { plain: 5 },
        'names inside a block are left out');
    eq(lines('#define U(t, n) uniform t n;\nU(int, iTime)\n'), {}, 'a name that comes out of a #define is not found');
    eq(lines('#define LONG uniform float a; \\\n    uniform float b;\nuniform float c;\n  # define X uniform float d;\nuniform float e;'), { c: 3, e: 5 },
        'a #define that runs over two lines, and one with spaces around the #');
    eq(lines('uniform float a;\r\nuniform float b;\r\n\r\nuniform float c;'), { a: 1, b: 2, c: 4 }, 'Windows line ends');
    eq(lines('#define LONG uniform float a; \\\r\n    uniform float b;\r\nuniform float c;\r\n'), { c: 3 }, 'a #define over two lines with Windows line ends');
    eq(lines('uniform float a;\nuniform int a;\n'), { a: 1 }, 'the first declaration of a name is the one');
    eq(lines('float uniformity; int nonuniform;\nuniform float a;'), { a: 2 }, 'a word that only holds "uniform" is no declaration');
    eq(lines(''), {}, 'an empty shader has none');
    eq(lines(null), {}, 'and neither has no shader at all');

    const env = newSuit();
    const good = shader(PLAIN);
    env.suit.setProgram({ source: good, animation: anim(), keep: false });
    const before = env.suit.inspect().active.map(function (x) { return x.name; }).sort();

    // wrong types are found on their own lines, whatever sits around them
    const tricky = ['#version 300 es', 'precision highp float;', '// uniform int frame;', '/* uniform vec2 iTime;', '   still a comment */',
        'uniform vec2 iResolution, iBoop,', '    frame;', 'uniform int iTime; // the real one', 'in vec2 v_fragCoord;', 'out vec4 fragColor;',
        'void main() {', '    fragColor = vec4(iResolution + iBoop + frame + float(iTime), 0.0, 1.0);', '}', ''].join('\n');
    const r = env.suit.setProgram({ source: tricky, animation: anim(), keep: false });
    eq(r.ok, true, 'it compiles');
    eq(r.errors.map(function (e) { return e.uniform + ' ' + e.line; }).sort(), ['frame 7', 'iBoop 6', 'iTime 8'],
        'the line is the one of the name, comments and shared lines or not');
    shot(env, 0.02);
    clean(env, 'tricky declarations');

    const hidden = ['#version 300 es', 'precision highp float;', '#define U(t, n) uniform t n;', 'U(int, iTime)', 'in vec2 v_fragCoord;',
        'out vec4 fragColor;', 'void main() {', '    fragColor = vec4(float(iTime), 0.0, 0.0, 1.0);', '}', ''].join('\n');
    const h = env.suit.setProgram({ source: hidden, animation: anim(), keep: false });
    eq(h.errors.map(function (e) { return [e.uniform, e.declared, e.line]; }), [['iTime', 'int', 0]], 'a declaration that can not be found gives line 0');

    // a uniform block: the suit has nothing to fill it with, and a browser will not draw it
    env.suit.setProgram({ source: good, animation: anim(), keep: false });
    shot(env, 0.02);
    const programs = env.gl.mock.alive('program').length, shaders = env.gl.mock.alive('shader').length;
    const blocky = ['#version 300 es', 'precision highp float;', 'uniform float iTime;', '// uniform Decoy { float d; };', 'uniform Block {',
        '    float inside;', '};', 'uniform Second { float more; } second;', 'uniform struct { float own; } made;', 'in vec2 v_fragCoord;', 'out vec4 fragColor;',
        'void main() {', '    fragColor = vec4(inside + second.more + iTime + made.own, 0.0, 0.0, 1.0);', '}', ''].join('\n');
    const b = env.suit.setProgram({ source: blocky, animation: anim(), keep: false });
    eq(b.ok, false, 'a shader that reads a uniform block is turned down');
    eq(b.errors.map(function (e) { return [e.code, e.line]; }), [['uniformBlock', 5], ['uniformBlock', 8]],
        'one entry per block, on the line that opens it, and a struct is no block');
    // a uniform with a type of its own is a plain uniform, and fine
    const own = env.suit.setProgram({ source: blocky.replace('inside + second.more + ', '').replace(/uniform Block \{\n    float inside;\n\};\n/, '')
        .replace('uniform Second { float more; } second;\n', ''), animation: anim(), keep: false });
    eq([own.ok, own.errors], [true, []], 'a uniform struct alone is let through');
    shot(env, 0.02);
    clean(env, 'a uniform struct');
    env.suit.setProgram({ source: good, animation: anim(), keep: false });
    shot(env, 0.02);
    ok(b.errors.every(function (e) { return e.message.length > 40 && !/[;{\u2014\u2013]/.test(e.message); }), 'with a message in plain words');
    eq(b.active.map(function (x) { return x.name; }).sort(), before, 'the shader that worked is still the one on screen');
    eq([env.gl.mock.alive('program').length, env.gl.mock.alive('shader').length], [programs, shaders], 'and nothing of the refused one is left behind');
    eq(shot(env, 0.02).fins.length > 0, true, 'which still draws');
    clean(env, 'after a refused block');

    const macro = ['#version 300 es', 'precision highp float;', '#define BLOCK(n) uniform n { float inside; };', 'BLOCK(Hidden)', 'in vec2 v_fragCoord;',
        'out vec4 fragColor;', 'void main() {', '    fragColor = vec4(inside, 0.0, 0.0, 1.0);', '}', ''].join('\n');
    const m = env.suit.setProgram({ source: macro, animation: anim(), keep: false });
    eq([m.ok, m.errors.map(function (e) { return [e.code, e.line]; })], [false, [['uniformBlock', 0]]], 'a block that can not be found in the text gives line 0');
    env.suit.dispose();
});

section('compile errors keep the last program', function () {
    const env = newSuit();
    const good = shader(PLAIN);
    // nothing on screen yet and a broken shader
    const bad = ['#version 300 es', 'precision highp float;', 'in vec2 v_fragCoord;', 'out vec4 fragColor;', 'void main() {',
        '    float x = nothere * 2.0;', '    fragColor = vec4(x);', '}', ''].join('\n');
    let r = env.suit.setProgram({ source: bad, animation: anim(), keep: false });
    eq(r.ok, false, 'a broken shader is not ok');
    ok(r.errors.length >= 1 && r.errors[0].line === 6 && /nothere/.test(r.errors[0].message), 'the error has its line and its text');
    eq(r.active, [], 'nothing active');
    let s = shot(env);
    eq(s.fins.length, 0, 'nothing is drawn');
    eq(s.event.mirror.reason, 'empty', 'the state was not loaded');
    clean(env, 'broken first shader');

    r = env.suit.setProgram({ source: good, animation: anim(), keep: false });
    eq(r.ok, true, 'a good one');
    shot(env, 1);
    const compilesBefore = mock.counts.compiles;
    r = env.suit.setProgram({ source: bad, animation: anim(), keep: true });
    eq(r.ok, false, 'broken again');
    eq(names(r.active), ['frame', 'iResolution', 'iTime'], 'active is still the program on screen');
    s = shot(env, 1);
    eq(s.fins[0].fragmentSource, good, 'the last good program is still drawn');
    near(s.fins[0].values.iTime[0], 2, 1e-6, 'and time did not start over');
    ok(mock.counts.compiles > compilesBefore, 'the broken text was compiled');
    clean(env, 'broken second shader');

    // a check says the same about a text and changes nothing on screen
    const shaders = env.gl.mock.alive('shader').length;
    let c = env.suit.check(bad);
    eq([c.ok, c.errors[0].line, /nothere/.test(c.errors[0].message)], [false, 6, true], 'a check finds the error');
    c = env.suit.check(good.replace('void main() {', 'void main() { /* another text */'));
    eq(c, { ok: true, errors: [] }, 'a check of a good text');
    eq(env.gl.mock.alive('shader').length, shaders, 'a check leaves no shader behind');
    eq(shot(env, 0.1).fins[0].fragmentSource, good, 'a check leaves the picture alone');
    clean(env, 'after the checks');

    // no version line: the caller's problem, reported as it comes
    r = env.suit.setProgram({ source: 'precision highp float;\nout vec4 c;\nvoid main() { c = vec4(1.0); }\n', animation: anim(), keep: true });
    eq(r.ok, false, 'no version line does not compile');
    ok(r.errors.length >= 1 && typeof r.errors[0].message === 'string' && r.errors[0].message.length > 0, 'and says something');

    // a text that compiles but does not link with the vertex stage
    const noLink = ['#version 300 es', 'precision highp float;', 'in vec3 v_fragCoord;', 'out vec4 fragColor;',
        'void main() { fragColor = vec4(v_fragCoord, 1.0); }', ''].join('\n');
    r = env.suit.setProgram({ source: noLink, animation: anim(), keep: true });
    eq(r.ok, false, 'a link error is not ok');
    ok(r.errors.length >= 1 && r.errors.every(function (e) { return typeof e.line === 'number' && typeof e.message === 'string' && e.message.length > 0; }),
        'a link error is reported');
    eq(shot(env, 0.1).fins[0].fragmentSource, good, 'still the last good one');
    eq(env.gl.mock.alive('program').length, 2, 'no program is left behind (the copy program and the one on screen)');
    eq(env.gl.mock.alive('shader').length, 1, 'no shader is left behind');

    // the same text again is not compiled again
    const n = mock.counts.compiles, links = mock.counts.links;
    r = env.suit.setProgram({ source: good, animation: anim(), keep: true });
    eq([r.ok, mock.counts.compiles - n, mock.counts.links - links], [true, 0, 0], 'the text on screen is reused');
    r = env.suit.setProgram({ source: undefined, animation: anim(), keep: true });
    eq(r.ok, false, 'no source at all is an error, not a crash');
    clean(env, 'more broken shaders');
    env.suit.dispose();
});

section('feedback', function () {
    const env = newSuit();
    const src = shader(['sampler2D prevFrame', 'float iTime']);
    let r = env.suit.setProgram({ source: src, animation: anim(), keep: false });
    eq([r.ok, r.errors], [true, []], 'compiles');
    const f1 = shot(env).fins[0];
    eq(f1.count, 4, 'a shader that reads prevFrame is drawn on the whole square');
    eq(f1.reads.prevFrame.unit, 15, 'prevFrame is on unit 15');
    ok(f1.reads.prevFrame.texture !== f1.texture, 'it does not read the picture it draws into');
    eq(f1.reads.prevFrame.content, { kind: 'clear', color: [0, 0, 0, 0] }, 'the first frame reads nothing');
    const f2 = shot(env, 0.02).fins[0];
    eq([f2.texture, f2.reads.prevFrame.texture], [f1.reads.prevFrame.texture, f1.texture], 'the two pictures swap');
    eq(f2.reads.prevFrame.content.kind, 'drawn', 'the second frame reads the first');
    const f3 = shot(env, 0.02).fins[0];
    eq([f3.texture, f3.reads.prevFrame.texture], [f1.texture, f2.texture], 'and swap back');
    // a redraw holds still
    const f3b = shot(env).fins[0];
    eq([f3b.texture, f3b.reads.prevFrame.texture], [f3.texture, f3.reads.prevFrame.texture], 'a redraw reads the same last picture');
    clean(env, 'ping pong');

    // every draw out of sight is cleared first
    const s = shot(env, 0.02);
    eq([s.clears[0].texture, s.clears[0].color], [s.fins[0].texture, [0, 0, 0, 0]], 'the picture is cleared before it is drawn');

    // each fin has its own pair
    env.st.setMirrorMode('off');
    const both = shot(env, 0.02);
    eq(both.fins.length, 2, 'both fins');
    const four = [both.fins[0].texture, both.fins[0].reads.prevFrame.texture, both.fins[1].texture, both.fins[1].reads.prevFrame.texture];
    eq(four.filter(function (t, i) { return four.indexOf(t) === i; }).length, 4, 'four different pictures');
    const next = shot(env, 0.02);
    const pairOf = {};
    both.fins.forEach(function (f) { pairOf[f.texture] = f.reads.prevFrame.texture; });
    ok(next.fins.every(function (f) { return pairOf[f.reads.prevFrame.texture] === f.texture; }), 'each fin reads its own last picture');
    clean(env, 'two fins');

    // resetFeedback clears all four
    env.gl.mock.takeOps();
    env.suit.resetFeedback();
    const cleared = env.gl.mock.takeOps();
    eq(cleared.map(function (o) { return o.op; }), ['clear', 'clear', 'clear', 'clear'], 'four clears');
    eq(cleared.map(function (o) { return o.texture; }).sort(), four.slice().sort(), 'of the four pictures');
    ok(cleared.every(function (o) { return same(o.color, [0, 0, 0, 0]); }), 'to nothing');
    ok(shot(env, 0.02).fins.every(function (f) { return f.reads.prevFrame.content.kind === 'clear'; }), 'the next frame reads nothing');

    // keep: true keeps the last picture, keep: false starts clear
    shot(env, 0.02);
    env.suit.setProgram({ source: src, animation: anim(), keep: true });
    ok(shot(env, 0.02).fins.every(function (f) { return f.reads.prevFrame.content.kind === 'drawn'; }), 'keep: true keeps the last picture');
    env.suit.setProgram({ source: src, animation: anim(), keep: false });
    ok(shot(env, 0.02).fins.every(function (f) { return f.reads.prevFrame.content.kind === 'clear'; }), 'keep: false starts from nothing');
    clean(env, 'reset');

    // a plain shader after a feedback one: unit 15 is left alone and nothing breaks
    env.suit.setProgram({ source: shader(PLAIN), animation: anim(), keep: false });
    const plain = shot(env, 0.02);
    eq(plain.fins[0].count, 96, 'back on the disc');
    shot(env, 0.02);
    shot(env, 0.02);
    clean(env, 'plain after feedback');

    // a resource called prevFrame does not take the place of the last picture
    env.st.setMirrorMode('auto');
    env.suit.setProgram({
        source: src, keep: false,
        animation: anim({ resources: [{ name: 'prevFrame', type: 'audio' }] })
    });
    const named = shot(env, 0.02).fins[0];
    eq(named.reads.prevFrame.unit, 15, 'prevFrame wins over a resource of the same name');
    clean(env, 'resource named prevFrame');
    env.suit.dispose();
});

section('the event pixel', function () {
    const env = newSuit({ pixel: function () { return [128, 255, 170, 255]; } });
    const src = shader(PLAIN, { note: '@events' });
    const r = env.suit.setProgram({ source: src, animation: anim(), keep: false });
    eq(r.ok, true, 'compiles');
    const shots = [];
    for (let i = 0; i < 6; i++) { shots.push(shot(env, 0.02)); }
    eq(shots[0].fins[0].count, 4, 'the text @events asks for the whole square');
    const pattern = shots.map(function (s) { return s.reads.length; });
    ok(same(pattern, [1, 0, 1, 0, 1, 0]) || same(pattern, [0, 1, 0, 1, 0, 1]), 'the pixel is read every other frame (got ' + pattern.join('') + ')');
    shots.forEach(function (s, i) {
        if (s.reads.length) {
            const rd = s.reads[0];
            eq([rd.x, rd.y, rd.w, rd.h], [0, 0, 1, 1], 'one pixel at the bottom left, frame ' + i);
            eq(rd.texture, s.fins[0].texture, 'of the right fin picture of this frame, frame ' + i);
            eq(s.event.eventsRead, true, 'the event says it was read, frame ' + i);
        } else {
            eq(s.event.eventsRead, false, 'not read, frame ' + i);
        }
    });
    const first = shots[0].reads.length ? 0 : 1;
    if (first === 1) { eq(shots[0].event.events, null, 'no reading before the first read'); }
    for (let i = first; i < 6; i++) {
        const e = shots[i].event.events;
        ok(e && Math.abs(e.glitch - 128 / 255) < 1e-12 && e.host === 1 && e.event === 2, 'glitch, host and event from the pixel, frame ' + i);
    }
    // the read is the last thing of the frame
    const withRead = shots[first];
    eq(withRead.ops[withRead.ops.length - 1].op, 'read', 'the pixel is read after the canvas is drawn');
    clean(env, 'events');

    // with both fins drawn it is still the right one
    env.st.setMirrorMode('off');
    let s = shot(env, 0.02);
    if (!s.reads.length) { s = shot(env, 0.02); }
    const rightPicture = s.blits.filter(function (b) { return b.viewport[0] === 768; })[0].reads.uPicture.texture;
    eq(s.reads[0].texture, rightPicture, 'the right fin is the one that is read');
    env.st.setMirrorMode('auto');

    // only at render scale 1
    env.st.setRenderScale(0.5);
    const small = [shot(env, 0.02), shot(env, 0.02), shot(env, 0.02)];
    eq(small.map(function (x) { return x.reads.length; }), [0, 0, 0], 'no read below render scale 1');
    eq(small[2].event.events, null, 'and no events in the frame event');
    env.st.setRenderScale(1);

    // a shader without the text is never read
    env.suit.setProgram({ source: shader(PLAIN), animation: anim(), keep: false });
    const none = [shot(env, 0.02), shot(env, 0.02), shot(env, 0.02)];
    eq(none.map(function (x) { return x.reads.length; }), [0, 0, 0], 'no @events, no read');
    eq(none[2].event.events, null, 'events is null');
    eq(none[0].fins[0].count, 96, 'and it is back on the disc');
    clean(env, 'events off');

    // the three event numbers
    const levels = [[0, 0, 0, 0], [255, 0, 85, 255], [0, 128, 255, 255], [10, 20, 43, 255]];
    const wants = [0, 1, 3, 1];
    levels.forEach(function (px, i) {
        const e2 = newSuit({ pixel: function () { return px; } });
        e2.suit.setProgram({ source: src, animation: anim(), keep: false });
        let sh = shot(e2, 0.02);
        if (!sh.reads.length) { sh = shot(e2, 0.02); }
        eq(sh.event.events, { glitch: px[0] / 255, host: px[1] / 255, event: wants[i] }, 'pixel ' + px.join(','));
        e2.suit.dispose();
    });
    env.suit.dispose();
});

section('render scale', function () {
    const env = newSuit();
    const src = shader(PLAIN.concat(['sampler2D prevFrame']));
    const r = env.suit.setProgram({ source: src, animation: anim({ renderScale: 0.7 }), keep: false });
    eq(r.ok, true, 'compiles');
    let s = shot(env);
    eq(s.event.size, 503, 'trunc(720 * 0.7) is 503');
    eq(s.fins[0].viewport, [0, 0, 503, 503], 'viewport of the small picture');
    eq(s.fins[0].values.iResolution, [503, 503], 'iResolution');
    eq(s.fins[0].vertexSource, SM.suit.vertexSource(503), 'the vertex stage has the new width');
    const t = tex(env, s.fins[0].texture);
    eq([t.w, t.h, t.format], [503, 503, C.RGBA8], 'the picture is 503 wide, RGBA8');
    eq(s.blits.map(function (b) { return b.viewport; }), [[0, 0, 720, 720], [768, 0, 720, 720]], 'it is still shown 720 wide');
    eq(env.gl.mock.alive('framebuffer').length, 4, 'the old pictures are gone');
    eq(env.gl.mock.alive('program').length, 2, 'one program on screen');
    clean(env, 'scale 0.7');

    shot(env, 0.02);
    env.st.setRenderScale(1);
    s = shot(env, 0.02);
    eq([s.event.size, s.fins[0].viewport], [720, [0, 0, 720, 720]], 'back to 720');
    eq(s.fins[0].vertexSource, SM.suit.vertexSource(720), 'the vertex stage follows');
    eq(s.fins[0].reads.prevFrame.content.kind, 'clear', 'a new size starts with a clear last picture');
    eq(env.gl.mock.alive('framebuffer').length, 4, 'four pictures again');
    eq(env.gl.mock.alive('program').length, 2, 'the old program is gone');
    eq(env.gl.mock.alive('shader').length, 1, 'one fragment shader kept');
    clean(env, 'scale 1');

    [0.9, 0.75, 0.1, 0.5].forEach(function (scale) {
        env.st.setRenderScale(scale);
        const sh = shot(env, 0.02);
        eq(sh.event.size, Math.trunc(720 * scale), 'size at scale ' + scale);
        eq(sh.fins[0].viewport[2], Math.trunc(720 * scale), 'viewport at scale ' + scale);
    });
    // sizes the graphics card can't do are held in
    env.st.setRenderScale(0.001);
    eq(shot(env, 0.02).event.size, 1, 'never smaller than 1');
    env.st.setRenderScale(100);
    eq(shot(env, 0.02).event.size, 4096, 'never bigger than the card allows');
    clean(env, 'odd scales');

    // an animation without a render scale keeps the one in use
    env.st.setRenderScale(0.5);
    env.suit.setProgram({ source: shader(PLAIN), animation: anim(), keep: false });
    eq(shot(env).event.size, 360, 'no scale in the animation keeps the current one');
    env.suit.setProgram({ source: shader(PLAIN), animation: anim({ renderScale: 1 }), keep: false });
    eq(shot(env).event.size, 720, 'the animation says 1');
    clean(env, 'scale from the animation');
    env.suit.dispose();
});

section('resources', async function () {
    const env = newSuit();
    const imgA = picture(300, 200), imgB = picture(64, 64), clip = video(320, 240);
    const asked = [];
    env.suit.setResourceLoader(function (res) {
        asked.push(res);
        if (res.file === 'a.png') { return Promise.resolve(imgA); }
        if (res.file === 'b.png') { return Promise.resolve(imgB); }
        if (res.file === 'v.mp4') { return Promise.resolve(clip); }
        return Promise.resolve(null);
    });
    const a = anim({
        resources: [
            { name: 'iChannel0', type: 'image', file: 'a.png' },
            { name: 'lost', type: 'image', file: 'gone.png' },
            { name: 'audioTex', type: 'audio' },
            { name: 'clip', type: 'video', file: 'v.mp4' },
            { name: 'spare', type: 'image', file: 'b.png' },
            { name: 'strange', type: 'cubemap', file: 'x.png' }
        ]
    });
    const src = shader(['sampler2D iChannel0', 'sampler2D lost', 'sampler2D audioTex', 'sampler2D clip', 'sampler2D prevFrame',
        'sampler2D nothing', 'sampler2D strange', 'float iTime']);
    const r = env.suit.setProgram({ source: src, animation: a, keep: false });
    eq([r.ok, r.errors], [true, []], 'compiles');
    eq(asked.map(function (x) { return [x.name, x.type, x.file]; }),
        [['iChannel0', 'image', 'a.png'], ['lost', 'image', 'gone.png'], ['clip', 'video', 'v.mp4'], ['spare', 'image', 'b.png']],
        'the loader is asked for each picture and video, in order, not for sound or unknown kinds');

    // nothing has arrived yet: every sampler still reads something
    let s = shot(env);
    let rd = s.fins[0].reads;
    eq([rd.iChannel0.unit, rd.lost.unit, rd.audioTex.unit, rd.clip.unit, rd.prevFrame.unit, rd.nothing.unit, rd.strange.unit],
        [2, 3, 4, 5, 15, 0, 0], 'units while loading: from 2 in config order');
    eq([tex(env, rd.iChannel0.texture).w, tex(env, rd.iChannel0.texture).data], [1, [0, 0, 0, 0]], 'a picture on its way is one clear pixel');
    eq(env.suit.missing, [], 'nothing is called missing before the loader answered');
    clean(env, 'while loading');

    await flush();
    eq(env.suit.missing, ['lost'], 'the missing one is listed by name');
    ok(env.resources.length >= 1 && same(env.resources[env.resources.length - 1].missing, ['lost']), 'a resources event tells the page');
    s = shot(env, 0.02);
    rd = s.fins[0].reads;
    eq([rd.iChannel0.unit, rd.audioTex.unit, rd.clip.unit, rd.prevFrame.unit, rd.nothing.unit],
        [2, 3, 4, 15, 0], 'a missing file takes no unit, the ones after it move up');
    ok(rd.lost.unit >= 16, 'its stand-in sits above the units the suit uses (unit ' + rd.lost.unit + ')');
    const tA = tex(env, rd.iChannel0.texture);
    ok(tA.source === imgA, 'the picture is the one the loader gave');
    eq([tA.w, tA.h, tA.format], [300, 200, C.RGBA8], 'its real size, RGBA8');
    eq(tA.flags, { flipY: true, premultiply: false, colorspace: C.NONE }, 'flip Y on, no premultiply, no colour conversion');
    eq(tA.bottomFirst, true, 'bottom row first');
    eq([tA.min, tA.mag, tA.wrapS, tA.wrapT], [C.LINEAR, C.LINEAR, C.REPEAT, C.REPEAT], 'LINEAR and REPEAT');
    const tLost = tex(env, rd.lost.texture);
    eq([tLost.w, tLost.h], [256, 256], 'the stand-in is 256 by 256');
    ok(tLost.source && tLost.source.texts.indexOf('gone.png') >= 0 && tLost.source.rects >= 64, 'a checker with the file name on it');
    const tSound = tex(env, rd.audioTex.texture);
    eq([tSound.format, tSound.w, tSound.h, tSound.min, tSound.wrapS], [C.R16F, 512, 2, C.LINEAR, C.REPEAT], 'the sound texture');
    const tClip = tex(env, rd.clip.texture);
    ok(tClip.source === clip, 'the video frame went in');
    eq([tClip.w, tClip.h, tClip.bottomFirst], [320, 240, true], 'video size, bottom row first');
    eq([clip.muted, clip.loop, clip.playsInline], [true, true, true], 'the video is silent and loops');
    const tNothing = tex(env, rd.nothing.texture);
    ok(tNothing.source && tNothing.source.texts.indexOf('no picture') >= 0, 'a sampler with no resource reads a checker that says so');
    eq(rd.strange.texture, rd.nothing.texture, 'a resource of an unknown kind is no resource');
    const info = env.suit.inspect().resources;
    eq(info.map(function (x) { return [x.name, x.unit, x.used, x.state]; }),
        [['iChannel0', 2, true, 'ready'], ['lost', rd.lost.unit, true, 'missing'], ['audioTex', 3, true, 'ready'],
            ['clip', 4, true, 'ready'], ['spare', 5, false, 'ready'], ['strange', -1, false, 'unknown']], 'inspect lists the units');
    clean(env, 'after loading');

    // video: one upload per frame when the picture moved, none when it did not
    const ups = tClip.uploads;
    shot(env, 0.02);
    eq(tClip.uploads, ups, 'same video time, no upload');
    clip.currentTime = 0.04;
    env.st.setMirrorMode('off');
    shot(env, 0.02);
    eq(tClip.uploads, ups + 1, 'a new video frame goes in once, for both fins');
    clip.readyState = 1;
    clip.currentTime = 0.08;
    shot(env, 0.02);
    eq(tClip.uploads, ups + 1, 'a video that has no frame ready is left alone');
    clip.readyState = 4;
    env.st.setMirrorMode('auto');
    clean(env, 'video');

    // the same animation again: asked again, the same picture is not uploaded again
    const upsA = tA.uploads, askedBefore = asked.length;
    env.suit.setProgram({ source: src, animation: a, keep: true });
    await flush();
    eq(asked.length - askedBefore, 4, 'the loader is asked again');
    ok(tex(env, shot(env, 0.02).fins[0].reads.iChannel0.texture) === tA && tA.uploads === upsA, 'the same picture stays as it is');
    eq(env.suit.missing, ['lost'], 'still missing');

    // the file turns up later: the next compile picks it up
    const found = picture(32, 32);
    env.suit.setResourceLoader(function (res) {
        if (res.file === 'gone.png') { return Promise.resolve(found); }
        if (res.file === 'a.png') { return Promise.resolve(imgA); }
        if (res.file === 'b.png') { return Promise.resolve(imgB); }
        return Promise.resolve(clip);
    });
    await flush();
    eq(env.suit.missing, [], 'nothing missing any more');
    rd = shot(env, 0.02).fins[0].reads;
    eq([rd.iChannel0.unit, rd.lost.unit, rd.audioTex.unit, rd.clip.unit], [2, 3, 4, 5], 'it takes its unit in config order');
    ok(tex(env, rd.lost.texture).source === found, 'and shows the real picture');
    ok(tLost.deleted, 'the stand-in texture is deleted');
    clean(env, 'file found later');

    // an animation without resources lets go of everything
    env.suit.setProgram({ source: shader(PLAIN), animation: anim(), keep: false });
    await flush();
    ok(tA.deleted && tClip.deleted, 'textures of resources that are gone are deleted');
    eq(clip.paused, true, 'and the video is paused');
    eq(env.suit.missing, [], 'nothing missing');
    shot(env, 0.02);
    clean(env, 'no resources');
    env.suit.dispose();
});

section('more resources than the suit has room for below unit 15', function () {
    const env = newSuit();
    const many = [];
    for (let i = 0; i < 15; i++) { many.push({ name: 'r' + i, type: 'audio' }); }
    const a = anim({ resources: many });
    // without prevFrame: every one on its own unit, 15 included
    env.suit.setProgram({ source: shader(['sampler2D r12', 'sampler2D r13', 'sampler2D r14']), keep: false, animation: a });
    eq(env.suit.inspect().resources.map(function (x) { return x.unit; }), [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
        'units run on from 2 without a gap, like on the suit');
    let rd = shot(env, 0.02).fins[0].reads;
    eq([rd.r12.unit, rd.r13.unit, rd.r14.unit], [14, 15, 16], 'the fourteenth resource sits on unit 15');
    ok(rd.r13.texture === rd.r12.texture && rd.r13.texture !== undefined, 'and reads its own texture, the sound');
    // with prevFrame: both read unit 15 and the last picture wins, as it does on the suit
    env.suit.setProgram({ source: shader(['sampler2D r12', 'sampler2D r13', 'sampler2D r14', 'sampler2D prevFrame']), keep: false, animation: a });
    shot(env, 0.02);
    rd = shot(env, 0.02).fins[0].reads;
    eq([rd.r13.unit, rd.prevFrame.unit], [15, 15], 'the fourteenth resource and prevFrame share unit 15');
    ok(rd.r13.texture === rd.prevFrame.texture && rd.r13.texture !== rd.r12.texture, 'and prevFrame wins it');
    ok(rd.r14.texture === rd.r12.texture, 'the fifteenth still reads the sound');
    // a missing file next to them: its stand-in stays clear of all of it
    env.suit.setProgram({
        source: shader(['sampler2D r13', 'sampler2D gone', 'sampler2D prevFrame']), keep: false,
        animation: anim({ resources: many.slice(0, 14).concat([{ name: 'gone', type: 'image', file: 'gone.png' }]) })
    });
    rd = shot(env, 0.02).fins[0].reads;
    eq([rd.r13.unit, rd.gone.unit], [15, 16], 'a stand-in goes above unit 15');
    clean(env, 'many resources');
    env.suit.dispose();
});

section('resources that go wrong', async function () {
    const env = newSuit();
    const good = picture(16, 16);
    let tainted = picture(16, 16, { refuse: true });
    const huge = picture(10000, 16);
    let slow = null;
    env.suit.setResourceLoader(function (res) {
        switch (res.file) {
        case 'good.png': return Promise.resolve(good);
        case 'tainted.png': return Promise.resolve(tainted);
        case 'huge.png': return Promise.resolve(huge);
        case 'empty.png': return Promise.resolve(picture(0, 0));
        case 'reject.png': return Promise.reject(new Error('no'));
        case 'throw.png': throw new Error('boom');
        case 'slow.png': return new Promise(function (resolve) { slow = resolve; });
        case 'plain.png': return good;          // not even a promise
        default: return Promise.resolve(undefined);
        }
    });
    const files = ['first.png', 'good.png', 'tainted.png', 'huge.png', 'empty.png', 'reject.png', 'throw.png', 'plain.png'];
    const a = anim({
        resources: files.map(function (f, i) { return { name: 'p' + i, type: 'image', file: f }; })
            .concat([{ name: 'nofile', type: 'image' }, { name: 'p1', type: 'image', file: 'twice.png' }, null, { type: 'image', file: 'x.png' }])
    });
    const src = shader(files.map(function (f, i) { return 'sampler2D p' + i; }).concat(['sampler2D nofile']));
    const r = env.suit.setProgram({ source: src, animation: a, keep: false });
    eq(r.ok, true, 'compiles');
    await flush();
    eq(env.suit.missing, ['p0', 'p2', 'p3', 'p4', 'p5', 'p6', 'nofile'], 'every kind of failure ends as missing, in config order');
    const rd = shot(env).fins[0].reads;
    eq([rd.p1.unit, rd.p7.unit], [2, 3], 'the two that are there take units 2 and 3, whatever came before them');
    const spare = ['p0', 'p2', 'p3', 'p4', 'p5', 'p6', 'nofile'].map(function (n) { return rd[n].unit; });
    ok(spare.every(function (u) { return u >= 16; }) && spare.filter(function (u, i) { return spare.indexOf(u) === i; }).length === 7,
        'each stand-in has a unit of its own above 15 (' + spare.join(',') + ')');
    ok(tex(env, rd.nofile.texture).source.texts.indexOf('nofile') >= 0, 'a resource with no file shows its name');
    const made = env.gl.mock.objects('texture').length;
    env.suit.setProgram({ source: src, animation: a, keep: true });
    await flush();
    const rd2 = shot(env).fins[0].reads;
    const gone = ['p0', 'p2', 'p3', 'p4', 'p5', 'p6', 'nofile'];
    eq(gone.map(function (n) { return rd2[n].texture; }), gone.map(function (n) { return rd[n].texture; }),
        'a file that is still missing, or still the one that was refused, keeps its stand-in over a compile');
    eq(env.gl.mock.objects('texture').length, made, 'and no texture is made for it again');
    eq(env.suit.inspect().resources.filter(function (x) { return x.refused; }).map(function (x) { return x.name; }), ['p2', 'p3'],
        'inspect() tells the files that came but were refused from the ones that are not there');
    // another picture under the same name is tried
    tainted = picture(16, 16, { refuse: true });
    env.suit.setProgram({ source: src, animation: a, keep: true });
    await flush();
    ok(shot(env).fins[0].reads.p2.texture !== rd.p2.texture, 'a new picture for a refused file is tried again');
    eq(env.suit.missing, ['p0', 'p2', 'p3', 'p4', 'p5', 'p6', 'nofile'], 'and refused again');
    tainted = good;
    env.suit.setProgram({ source: src, animation: a, keep: true });
    await flush();
    eq(env.suit.missing, ['p0', 'p3', 'p4', 'p5', 'p6', 'nofile'], 'until one comes that works');
    ok(tex(env, shot(env).fins[0].reads.p2.texture).source === good, 'which is then shown');
    ok(tex(env, rd.p2.texture).source.texts.indexOf('tainted.png') >= 0, 'a picture the browser refuses shows its file name');
    ok(tex(env, rd.p1.texture).source === good && tex(env, rd.p7.texture).source === good, 'one file, one picture');
    clean(env, 'failures');

    // an answer that comes after the animation is gone is dropped
    env.suit.setProgram({ source: src, keep: false, animation: anim({ resources: [{ name: 'p0', type: 'image', file: 'slow.png' }] }) });
    await flush();
    ok(typeof slow === 'function', 'the slow one was asked for');
    const texturesBefore = env.gl.mock.alive('texture').length;
    env.suit.setProgram({ source: src, keep: false, animation: anim() });
    slow(picture(8, 8));
    await flush();
    eq(env.gl.mock.alive('texture').length <= texturesBefore, true, 'a late answer makes no texture');
    eq(env.suit.missing, [], 'and nothing is missing');
    shot(env);
    clean(env, 'late answer');

    // no loader at all: every picture is missing, then a loader arrives
    const bare = newSuit();
    bare.suit.setProgram({ source: src, keep: false, animation: anim({ resources: [{ name: 'p0', type: 'image', file: 'good.png' }] }) });
    await flush();
    eq(bare.suit.missing, ['p0'], 'no loader means missing');
    shot(bare);
    bare.suit.setResourceLoader(function () { return Promise.resolve(good); });
    await flush();
    eq(bare.suit.missing, [], 'a loader that comes later is asked');
    ok(tex(bare, shot(bare).fins[0].reads.p0.texture).source === good, 'and its picture is shown');
    clean(bare, 'late loader');

    // a long file name is cut in the middle, not dropped
    const long = 'a_very_long_file_name_that_does_not_fit_on_a_small_grey_square_at_all.png';
    bare.suit.setResourceLoader(null);
    bare.suit.setProgram({ source: src, keep: false, animation: anim({ resources: [{ name: 'p0', type: 'image', file: long }] }) });
    await flush();
    const label = tex(bare, shot(bare).fins[0].reads.p0.texture).source.texts[0];
    ok(label.length < long.length && label.indexOf('...') > 0 && label.slice(0, 4) === long.slice(0, 4) && label.slice(-4) === long.slice(-4),
        'a long name keeps its start and its end (' + label + ')');
    clean(bare, 'long name');

    // without a page to draw on the stand-in is a plain checker
    delete globalThis.document;
    const nodoc = newSuit();
    nodoc.suit.setProgram({ source: src, keep: false, animation: anim({ resources: [{ name: 'p0', type: 'image', file: 'x.png' }] }) });
    await flush();
    const plain = tex(nodoc, shot(nodoc).fins[0].reads.p0.texture);
    eq([plain.w, plain.h, plain.source], [256, 256, null], 'a 256 checker from bytes');
    ok(plain.data[0] !== plain.data[32 * 4] && plain.data[3] === 255, 'two shades of grey, solid');
    clean(nodoc, 'no document');
    globalThis.document = pretendDocument;
    env.suit.dispose();
    bare.suit.dispose();
    nodoc.suit.dispose();
});

section('ImageBitmap', async function () {
    for (const honours of [false, true]) {
        // on a page: the bitmap is drawn on a canvas and goes in like any canvas
        let env = newSuit({ bitmapHonoursFlip: honours });
        const bmp = new ImageBitmap(64, 32);
        env.suit.setResourceLoader(function () { return Promise.resolve(bmp); });
        const a = anim({ resources: [{ name: 'pic', type: 'image', file: 'b.png' }] });
        env.suit.setProgram({ source: shader(['sampler2D pic']), keep: false, animation: a });
        env.gl.mock.takeOps();
        await flush();
        eq(env.gl.mock.takeOps().filter(function (o) { return o.op === 'copy'; }).length, 0, 'no copy on the graphics card');
        let t = tex(env, shot(env).fins[0].reads.pic.texture);
        ok(t.source && t.source.drawn.length === 1 && t.source.drawn[0][0] === bmp, 'the bitmap is drawn on a canvas');
        eq(t.source.drawn[0].slice(1), [0, 0, 64, 32], 'of its own size, at its corner');
        eq([t.source.width, t.source.height], [0, 0], 'the canvas lets go of its pixels after the upload');
        eq([t.w, t.h, t.bottomFirst], [64, 32, true], 'bottom row first (' + honours + ')');
        eq(t.flags, { flipY: true, premultiply: false, colorspace: C.NONE }, 'with the flags of every picture');
        eq(env.suit.missing, [], 'not missing');
        clean(env, 'bitmap on a page ' + honours);
        env.suit.dispose();

        // with no page to make a canvas on: the graphics card turns it over
        delete globalThis.document;
        env = newSuit({ bitmapHonoursFlip: honours });
        env.suit.setResourceLoader(function () { return Promise.resolve(bmp); });
        env.suit.setProgram({ source: shader(['sampler2D pic']), keep: false, animation: a });
        env.gl.mock.takeOps();
        await flush();
        globalThis.document = pretendDocument;
        const copies = env.gl.mock.takeOps().filter(function (o) { return o.op === 'copy'; });
        eq(copies.length, 1, 'one copy on the graphics card');
        eq([copies[0].turned, copies[0].filter], [true, C.NEAREST], 'turned over, pixel for pixel');
        t = tex(env, shot(env).fins[0].reads.pic.texture);
        ok(t.source === bmp, 'the bitmap is what is shown');
        eq([t.w, t.h, t.bottomFirst], [64, 32, true], 'bottom row first, whatever the browser does with the flip flag (' + honours + ')');
        eq([t.min, t.mag, t.wrapS], [C.LINEAR, C.LINEAR, C.REPEAT], 'LINEAR and REPEAT');
        eq(env.gl.mock.alive('framebuffer').length, 4, 'the helpers are gone');
        eq(env.suit.missing, [], 'not missing');
        clean(env, 'bitmap without a page ' + honours);
        env.suit.dispose();
    }

    // a bitmap too large for a canvas takes the graphics card's way, page or not
    const env = newSuit({ maxSize: 8192 });
    const big = new ImageBitmap(8000, 3000);
    const edge = new ImageBitmap(4096, 4096);
    let give = big;
    env.suit.setResourceLoader(function () { return Promise.resolve(give); });
    const a = anim({ resources: [{ name: 'pic', type: 'image', file: 'big.png' }] });
    env.suit.setProgram({ source: shader(['sampler2D pic']), keep: false, animation: a });
    env.gl.mock.takeOps();
    await flush();
    eq(env.gl.mock.takeOps().filter(function (o) { return o.op === 'copy'; }).length, 1, '24 million pixels: turned over on the graphics card');
    let t = tex(env, shot(env).fins[0].reads.pic.texture);
    eq([t.source === big, t.w, t.h, t.bottomFirst], [true, 8000, 3000, true], 'in full and the right way up');
    give = edge;
    env.suit.setProgram({ source: shader(['sampler2D pic']), keep: true, animation: a });
    await flush();
    t = tex(env, shot(env).fins[0].reads.pic.texture);
    ok(t.source && t.source.drawn && t.source.drawn[0][0] === edge, '4096 by 4096 still goes through a canvas');
    eq(env.suit.missing, [], 'neither is missing');
    clean(env, 'large bitmaps');
    env.suit.dispose();
});

section('sound', function () {
    const env = newSuit();
    const a = anim({ resources: [{ name: 'audioTex', type: 'audio' }] });
    env.suit.setProgram({ source: shader(['sampler2D audioTex', 'float iTime']), animation: a, keep: false });
    let s = shot(env);
    const t = tex(env, s.fins[0].reads.audioTex.texture);
    eq(s.fins[0].reads.audioTex.unit, 2, 'the sound is the first resource, on unit 2');
    const start = t.uploads;
    shot(env, 0.02);
    shot(env, 0.02);
    eq(t.uploads, start, 'silence is not uploaded again and again');
    eq([t.data[0], t.data[512]], [0, 0.5], 'silence: spectrum 0, waveform 0.5');

    const data = new Float32Array(1024);
    const times = [];
    let give = data;
    env.suit.setAudio(function (clock) { times.push(clock); return give; });
    data[0] = 0.25; data[511] = 0.125; data[512] = 0.75; data[1023] = 1;
    shot(env, 0.02);
    eq(t.uploads, start + 1, 'the page data is uploaded');
    eq([t.data[0], t.data[511], t.data[512], t.data[1023]], [0.25, 0.125, 0.75, 1], 'spectrum in row 0, waveform in row 1');
    eq(times[times.length - 1], env.st.clock.elapsed(), 'the callback gets the clock time');
    data[0] = 0.5;
    shot(env, 0.02);
    eq([t.uploads, t.data[0]], [start + 2, 0.5], 'every frame');
    give = null;
    shot(env, 0.02);
    eq([t.uploads, t.data[0], t.data[512]], [start + 3, 0, 0.5], 'null gives silence');
    shot(env, 0.02);
    eq(t.uploads, start + 3, 'once');
    give = Array.from({ length: 1024 }, function (x, i) { return i < 512 ? 0.5 : 0.25; });
    shot(env, 0.02);
    eq([t.uploads, t.data[0], t.data[1023]], [start + 4, 0.5, 0.25], 'a plain list of 1024 numbers works too');
    give = new Float32Array(10);
    shot(env, 0.02);
    eq([t.data[0], t.data[512]], [0, 0.5], 'a list that is too short counts as no sound');
    clean(env, 'sound');

    // the callback also runs when the shader has no sound, the page keeps its music clock with it
    env.suit.setProgram({ source: shader(PLAIN), animation: a, keep: false });
    const calls = times.length, ups = t.uploads;
    give = data;
    shot(env, 0.02);
    eq([times.length - calls, t.uploads - ups], [1, 0], 'called, not uploaded');

    // a callback that throws does not stop the frame
    env.suit.setProgram({ source: shader(['sampler2D audioTex', 'float iTime']), animation: a, keep: false });
    env.suit.setAudio(function () { throw new Error('mic fell over'); });
    const quiet = console.error;
    console.error = function () {};
    s = shot(env, 0.02);
    console.error = quiet;
    eq(s.fins.length, 1, 'the frame is still drawn');
    eq(env.errors.length, 1, 'and the page hears about it');
    env.errors.length = 0;
    env.suit.setAudio(null);
    shot(env, 0.02);
    clean(env, 'sound callback');
    env.suit.dispose();
});

section('samplers nobody feeds', function () {
    const env = newSuit();
    const src = shader(['sampler2D plain', 'samplerCube sky', 'highp sampler3D fog', 'highp isampler2D ids', 'sampler2D pics[2]',
        'sampler2D prevFrame']);
    const r = env.suit.setProgram({ source: src, animation: anim({ resources: [{ name: 'sky', type: 'audio' }] }), keep: false });
    eq([r.ok, r.errors], [true, []], 'compiles');
    const s = shot(env);
    const rd = s.fins[0].reads;
    eq(rd.plain.unit, 0, 'a sampler2D with nothing behind it reads unit 0');
    eq([rd['pics[0]'].unit, rd['pics[1]'].unit], [0, 0], 'so does every element of a sampler array');
    const others = [rd.sky.unit, rd.fog.unit, rd.ids.unit];
    ok(others.every(function (u) { return u >= 16; }) && others[0] !== others[1] && others[1] !== others[2] && others[0] !== others[2],
        'every other kind of sampler has a unit of its own (' + others.join(',') + ')');
    shot(env, 0.02);
    shot(env, 0.02);
    clean(env, 'odd samplers');
    env.suit.dispose();
});

section('the frame loop', function () {
    const env = newSuit();
    env.suit.setProgram({ source: shader(PLAIN), animation: anim(), keep: false });
    const st = env.st;
    const step = 1000 / 60;
    rafQueue = [];
    env.suit.start();
    env.suit.start();
    eq(rafQueue.length, 1, 'start twice is one loop');
    env.frames.length = 0;
    tick(step);
    eq(env.frames.length, 1, 'the first frame is drawn');
    eq(st.clock.elapsed(), 0, 'and does not move the clock');
    for (let i = 0; i < 60; i++) { tick(step); }
    eq(env.frames.length, 61, 'one frame per animation frame');
    near(st.clock.elapsed(), 1, 1e-9, 'the clock moved one second');
    near(env.frames[60].fps, 60, 1, 'fps is about 60');
    near(env.frames[60].time, 1, 1e-6, 'time in the event');
    clean(env, 'loop');

    // a long gap is capped
    let before = st.clock.elapsed();
    tick(5000);
    near(st.clock.elapsed() - before, 0.25, 1e-9, 'a gap moves the clock by 0.25 s at most');
    eq(env.frames[env.frames.length - 1].fps, 0, 'fps starts over after a gap');

    // the caps
    [[30, 30], [20, 20], [60, 60]].forEach(function (c) {
        env.suit.setFpsCap(c[0]);
        tick(step);
        env.frames.length = 0;
        before = st.clock.elapsed();
        for (let i = 0; i < 120; i++) { tick(step); }
        near(env.frames.length, c[1] * 2, 1, 'cap ' + c[0] + ' on a 60 Hz screen');
        near(st.clock.elapsed() - before, 2, 0.06, 'the clock keeps real time under cap ' + c[0]);
        near(env.frames[env.frames.length - 1].fps, c[1], 1.5, 'fps says ' + c[1]);
    });
    env.suit.setFpsCap(60);
    tick(1000 / 120);
    env.frames.length = 0;
    for (let i = 0; i < 240; i++) { tick(1000 / 120); }
    near(env.frames.length, 120, 1, 'cap 60 on a 120 Hz screen');
    env.suit.setFpsCap(30);
    tick(1000 / 144);
    env.frames.length = 0;
    for (let i = 0; i < 288; i++) { tick(1000 / 144); }
    near(env.frames.length, 60, 2, 'cap 30 on a 144 Hz screen');
    env.suit.setFpsCap(0);
    tick(step);
    env.frames.length = 0;
    for (let i = 0; i < 30; i++) { tick(step); }
    eq(env.frames.length, 30, 'cap 0 draws every animation frame');
    clean(env, 'caps');

    // speed and pause
    st.clock.setSpeed(2);
    before = st.clock.elapsed();
    for (let i = 0; i < 30; i++) { tick(step); }
    near(st.clock.elapsed() - before, 1, 1e-6, 'speed 2 runs twice as fast');
    st.clock.setSpeed(1);
    st.clock.pause();
    tick(step);
    env.frames.length = 0;
    before = st.clock.elapsed();
    for (let i = 0; i < 10; i++) { tick(step); }
    eq(st.clock.elapsed(), before, 'a paused clock stands still');
    eq(env.frames.length, 10, 'frames are still drawn');
    ok(env.frames.every(function (f) { return f.redraw === true; }), 'as redraws');
    st.clock.resume();

    // stop
    env.suit.stop();
    eq(rafQueue.length, 0, 'stop cancels the animation frame');
    env.frames.length = 0;
    tick(step);
    eq(env.frames.length, 0, 'no frame after stop');
    env.suit.start();
    tick(step);
    before = st.clock.elapsed();
    tick(step);
    near(st.clock.elapsed() - before, step / 1000, 1e-9, 'it starts again');
    env.suit.stop();

    // drawOnce does not move the clock
    before = st.clock.elapsed();
    ok(env.suit.drawOnce(), 'drawOnce draws');
    eq(st.clock.elapsed(), before, 'without moving the clock');
    clean(env, 'loop end');
    env.suit.dispose();
});

section('videos follow the clock', async function () {
    const env = newSuit();
    const clip = video(320, 240);
    env.suit.setResourceLoader(function () { return Promise.resolve(clip); });
    // two names for one file, the shader only reads the second
    env.suit.setProgram({
        source: shader(['sampler2D clip']), keep: false,
        animation: anim({ resources: [{ name: 'unread', type: 'video', file: 'v.mp4' }, { name: 'clip', type: 'video', file: 'v.mp4' }] })
    });
    await flush();
    const frame = tex(env, shot(env).fins[0].reads.clip.texture);
    ok(frame.source === clip, 'a file two resources share is uploaded when the second one is the one in use');
    eq(env.suit.inspect().resources.map(function (x) { return [x.name, x.unit, x.used]; }), [['unread', 2, false], ['clip', 3, true]],
        'each name has its unit');
    const ups = frame.uploads;
    clip.currentTime = 1;
    shot(env, 0.02);
    eq(frame.uploads, ups + 1, 'once per frame');
    eq(clip.paused, true, 'a single frame does not start the video');
    // a shader that does not read the video costs no upload
    const vidAnim = anim({ resources: [{ name: 'unread', type: 'video', file: 'v.mp4' }, { name: 'clip', type: 'video', file: 'v.mp4' }] });
    env.suit.setProgram({ source: shader(PLAIN), keep: true, animation: vidAnim });
    await flush();
    clip.currentTime = 2;
    shot(env, 0.02);
    clip.currentTime = 3;
    shot(env, 0.02);
    eq(frame.uploads, ups + 1, 'a video the shader does not read is not uploaded');
    ok(!frame.deleted, 'but it is kept');
    env.suit.setProgram({ source: shader(['sampler2D clip']), keep: true, animation: vidAnim });
    await flush();
    shot(env, 0.02);
    eq(frame.uploads, ups + 2, 'read again, its frame goes in');
    rafQueue = [];
    env.suit.start();
    tick(16);
    eq([clip.paused, clip.plays], [false, 1], 'the video plays while the loop runs');
    tick(16);
    eq(clip.plays, 1, 'play is asked once');
    env.st.clock.pause();
    tick(16);
    eq(clip.paused, true, 'a paused clock pauses the video');
    env.st.clock.resume();
    tick(16);
    eq(clip.paused, false, 'and it goes on with the clock');
    eq(clip.playbackRate, 1, 'at the speed of the clock');
    env.st.clock.setSpeed(0.5);
    tick(16);
    eq(clip.playbackRate, 0.5, 'half speed');
    env.st.clock.setSpeed(100);
    tick(16);
    eq(clip.playbackRate, 4, 'never faster than a browser plays');
    env.st.clock.setSpeed(0);
    tick(16);
    eq(clip.paused, true, 'speed 0 is a pause');
    env.st.clock.setSpeed(1);
    tick(16);
    env.suit.stop();
    eq(clip.paused, true, 'stop pauses the video');
    clean(env, 'video and clock');

    // a video whose frames the browser will not hand over ends as missing
    const locked = video(320, 240);
    locked.refuse = true;
    let handed = locked;
    env.suit.setResourceLoader(function () { return Promise.resolve(handed); });
    const lockedAnim = anim({ resources: [{ name: 'clip', type: 'video', file: 'locked.mp4' }, { name: 'snd', type: 'audio' }] });
    env.suit.setProgram({ source: shader(['sampler2D clip', 'sampler2D snd']), keep: false, animation: lockedAnim });
    await flush();
    eq(env.suit.missing, [], 'a video is taken on trust');
    eq(env.suit.inspect().resources.map(function (x) { return x.unit; }), [2, 3], 'so the sound sits behind it');
    env.resources.length = 0;
    rafQueue = [];
    env.suit.start();
    tick(16);
    eq(env.suit.missing, ['clip'], 'the first frame that can not go in makes it missing');
    eq(locked.paused, true, 'and it is paused');
    const st2 = shot(env, 0.02).fins[0].reads;
    ok(tex(env, st2.clip.texture).source.texts.indexOf('locked.mp4') >= 0, 'its stand-in shows the name');
    eq([st2.snd.unit, st2.clip.unit >= 16], [2, true], 'the sound moves up to unit 2, like on the suit without the file');
    await flush();
    eq(env.resources.length >= 1 && env.resources[env.resources.length - 1].missing, ['clip'], 'the page is told');
    const tries = locked.plays;
    tick(16);
    tick(16);
    eq(locked.plays, tries, 'it is not started again');
    env.suit.setProgram({ source: shader(['sampler2D clip', 'sampler2D snd']), keep: true, animation: lockedAnim });
    await flush();
    tick(16);
    eq([env.suit.missing, locked.plays], [['clip'], tries], 'the same video is not tried again after a compile');
    handed = video(64, 64);
    env.suit.setProgram({ source: shader(['sampler2D clip', 'sampler2D snd']), keep: true, animation: lockedAnim });
    await flush();
    tick(16);
    eq([env.suit.missing, handed.paused], [[], false], 'another one is');
    handed = video(10000, 240);
    env.suit.setProgram({ source: shader(['sampler2D clip', 'sampler2D snd']), keep: true, animation: lockedAnim });
    await flush();
    tick(16);
    eq([env.suit.missing, handed.paused], [['clip'], true], 'a video wider than the graphics card takes is missing too');
    env.suit.stop();
    clean(env, 'a video that is refused');
    env.suit.dispose();
});

section('context loss', async function () {
    const env = newSuit();
    const img = picture(40, 30);
    env.suit.setResourceLoader(function (res) { return Promise.resolve(res.file === 'a.png' ? img : null); });
    const a = anim({
        renderScale: 0.75,
        resources: [{ name: 'pic', type: 'image', file: 'a.png' }, { name: 'gone', type: 'image', file: 'gone.png' }, { name: 'snd', type: 'audio' }]
    });
    const src = shader(['sampler2D pic', 'sampler2D gone', 'sampler2D snd', 'sampler2D prevFrame', 'sampler2D none', 'float iTime']);
    env.suit.setProgram({ source: src, animation: a, keep: false });
    await flush();
    shot(env, 0.5);
    clean(env, 'before the loss');

    let prevented = false;
    env.gl.mock.lose();
    env.canvas.fire('webglcontextlost', { preventDefault: function () { prevented = true; } });
    ok(prevented, 'preventDefault is called, or the context never comes back');
    eq(env.lost, 1, 'the lost event');
    eq(env.suit.drawOnce(), false, 'no frame while the context is lost');
    const r = env.suit.setProgram({ source: shader(PLAIN), animation: anim(), keep: true });
    eq([r.ok, r.errors.length, r.errors[0].code], [false, 1, 'lost'], 'a compile while lost says so');
    env.suit.resetFeedback();
    env.canvas.fire('webglcontextlost', { preventDefault: function () {} });
    eq(env.lost, 1, 'a second loss message is ignored');
    eq(env.suit.inspect().lost, true, 'inspect says lost');

    env.gl.mock.restore();
    env.gl.mock.takeOps();
    env.canvas.fire('webglcontextrestored', {});
    eq(env.restored, 1, 'the restored event');
    const s = shot(env, 0.5);
    eq(s.fins.length, 1, 'frames are drawn again');
    eq(s.fins[0].fragmentSource, src, 'with the shader that was on screen');
    near(s.fins[0].values.iTime[0], 1, 1e-6, 'time went on');
    eq(s.event.size, 540, 'at the size it had');
    const rd = s.fins[0].reads;
    ok(tex(env, rd.pic.texture).source === img && tex(env, rd.pic.texture).generation === env.gl.mock.generation(), 'the picture is uploaded again');
    ok(tex(env, rd.gone.texture).source.texts.indexOf('gone.png') >= 0, 'the stand-in is drawn again');
    eq([rd.pic.unit, rd.snd.unit, rd.prevFrame.unit, rd.none.unit], [2, 3, 15, 0], 'the same units');
    eq(env.suit.missing, ['gone'], 'still the same one missing');
    eq(rd.prevFrame.content.kind, 'clear', 'the last picture is gone with the context');
    shot(env, 0.02);
    clean(env, 'after the return');

    // the page compiles again on "restored", with keep
    const r2 = env.suit.setProgram({ source: src, animation: a, keep: true });
    await flush();
    eq(r2.ok, true, 'compile after the return');
    shot(env, 0.02);
    clean(env, 'compile after the return');

    // lost before anything was loaded
    const empty = newSuit();
    empty.gl.mock.lose();
    empty.canvas.fire('webglcontextlost', { preventDefault: function () {} });
    empty.gl.mock.restore();
    empty.canvas.fire('webglcontextrestored', {});
    ok(empty.suit.drawOnce(), 'an empty suit comes back too');
    eq(empty.suit.setProgram({ source: shader(PLAIN), animation: anim(), keep: false }).ok, true, 'and takes a shader');
    shot(empty);
    clean(empty, 'empty suit after a loss');

    // a context that is already lost when the suit is made
    const late = mock.createCanvas({});
    late.getContext('webgl2', {});
    late.gl.mock.lose();
    const born = SM.suit.create(late, { gap: 48 });
    eq(born.drawOnce(), false, 'a suit born on a lost context waits');
    late.gl.mock.restore();
    late.fire('webglcontextrestored', {});
    eq(born.setProgram({ source: shader(PLAIN), animation: anim(), keep: false }).ok, true, 'and works once the context is there');
    ok(born.drawOnce(), 'it draws');
    eq(late.gl.mock.takeMistakes(), [], 'without a mistake');
    env.suit.dispose();
    empty.suit.dispose();
    born.dispose();
});

section('dispose and leaks', async function () {
    const env = newSuit();
    const img = picture(40, 30), clip = video(64, 64);
    env.suit.setResourceLoader(function (res) { return Promise.resolve(res.type === 'video' ? clip : (res.file === 'a.png' ? img : null)); });
    const a = anim({
        resources: [{ name: 'pic', type: 'image', file: 'a.png' }, { name: 'gone', type: 'image', file: 'gone.png' },
            { name: 'snd', type: 'audio' }, { name: 'clip', type: 'video', file: 'v.mp4' }],
        uniforms: [{ name: 'speed', perFin: true, left: { type: 'float', value: 1 }, right: { type: 'float', value: 2 } }]
    });
    const list = ['sampler2D pic', 'sampler2D gone', 'sampler2D snd', 'sampler2D clip', 'sampler2D prevFrame', 'sampler2D none',
        'float iTime', 'float speed', 'float speedPhase'];
    env.suit.setProgram({ source: shader(list, { note: '@events' }), animation: a, keep: false });
    await flush();
    shot(env, 0.02);
    const count = function () {
        return ['texture', 'framebuffer', 'program', 'shader', 'buffer', 'vao'].map(function (k) { return env.gl.mock.alive(k).length; });
    };
    const steady = count();
    // a long run with everything switched around
    for (let i = 0; i < 200; i++) {
        if (i % 17 === 0) { env.st.setMirrorMode(i % 34 === 0 ? 'off' : 'auto'); }
        if (i % 23 === 0) { env.st.setRenderScale(i % 46 === 0 ? 0.75 : 1); }
        if (i % 29 === 0) { env.suit.setProgram({ source: shader(list, { note: '@events' }), animation: a, keep: i % 58 === 0 }); }
        if (i % 31 === 0) { env.suit.resetFeedback(); }
        if (i % 37 === 0) { await flush(); }
        clip.currentTime += 0.02;
        if (!env.suit.drawOnce()) { ok(false, 'frame ' + i + ' was not drawn'); }
        env.st.clock.tick(i % 5 === 0 ? 0 : 0.02);
    }
    await flush();
    env.st.setRenderScale(1);
    env.st.setMirrorMode('off');
    shot(env, 0.02);
    clean(env, '200 frames');
    eq(count(), steady, 'nothing piles up on the graphics card');

    env.suit.start();
    env.suit.dispose();
    eq(rafQueue.filter(function (r) { return true; }).length, 0, 'dispose stops the loop');
    eq(count(), [0, 0, 0, 0, 0, 0], 'dispose deletes everything');
    eq([env.canvas.listenerCount('webglcontextlost'), env.canvas.listenerCount('webglcontextrestored')], [0, 0], 'and stops listening');
    eq(env.suit.drawOnce(), false, 'nothing is drawn after dispose');
    eq(env.suit.setProgram({ source: shader(PLAIN), animation: anim(), keep: false }).ok, false, 'no compile after dispose');
    eq(env.suit.missing, [], 'missing is empty');
    eq(clip.paused, true, 'the video is paused');
    env.suit.dispose();
    env.suit.setResourceLoader(function () { return null; });
    env.suit.resetFeedback();
    env.suit.stop();
    clean(env, 'after dispose');
});

// ---- run

(async function () {
    for (const s of sections) {
        where = s.name;
        const checksBefore = checks, failuresBefore = failures;
        try {
            await s.fn();
        } catch (e) {
            failures += 1;
            console.log('FAIL [' + where + '] threw: ' + (e && e.stack ? e.stack : e));
        }
        console.log((failures === failuresBefore ? 'ok  ' : 'BAD ') + s.name + ' (' + (checks - checksBefore) + ' checks)');
    }
    if (failures) {
        console.log('FAILED ' + failures + ' of ' + checks + ' checks');
        process.exit(1);
    }
    console.log('ok ' + checks + ' checks');
})();
