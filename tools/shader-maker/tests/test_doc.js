// Tests for js/doc.js and js/starters.js: reading a .glsl file, every edit
// the page can make to it, the preview twin, the lint and the starters.
//
//     node tests/test_doc.js
//
// Every text an edit gives back is handed to glslangValidator, so that has
// to be installed (brew install glslang, or apt install glslang-tools). Set
// SM_SKIP_GLSLANG=1 to run the rest without it. The programs go in through
// stdin, so this test writes no file anywhere.
//
// The hand written animations of the repo (assets/shaders/animations) are
// read when they are there. The test does not need them.
'use strict';

var assert = require('assert');
var child = require('child_process');
var fs = require('fs');
var path = require('path');

var JS_DIR = path.join(__dirname, '..', 'js');
var SM = require(path.join(JS_DIR, 'core.js'));
var kit = require(path.join(JS_DIR, 'kit.js'));
var blocks = require(path.join(JS_DIR, 'blocks.js'));
var doc = require(path.join(JS_DIR, 'doc.js'));
var starters = require(path.join(JS_DIR, 'starters.js'));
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

// two texts that should be equal, with the first line where they are not
function sameText(actual, expected, what) {
    return check(actual === expected, function () {
        var a = String(actual).split('\n');
        var b = String(expected).split('\n');
        var i = 0;
        while (i < a.length && i < b.length && a[i] === b[i]) { i++; }
        return what + '\n  first difference on line ' + (i + 1) + '\n  expected ' + JSON.stringify(b[i]) + '\n  got      ' + JSON.stringify(a[i]);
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
function json(x) { return JSON.stringify(x); }

// the em dash, the en dash and their look alikes, as escapes so that this file holds none
var DASHES = /[\u2012\u2013\u2014\u2015]/;

// true for a piece of text a person reads: not empty, tidy, and without the punctuation the house rules ban
function cleanWords(text) {
    return typeof text === 'string' && text.length > 0 && text === text.trim() && text.indexOf('  ') < 0 &&
        !DASHES.test(text) && text.indexOf(';') < 0;
}

// the error an edit refuses with, as its code. '' when it did not refuse.
function refusal(fn) {
    try { fn(); } catch (e) { return e && e.code ? String(e.code) : 'an error without a code: ' + e; }
    return '';
}

// a random number maker that gives the same numbers on every run
function dice(seed) {
    var s = seed >>> 0;
    return function () {
        s = (s + 0x6D2B79F5) >>> 0;
        var t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// an animation as config.yaml holds it, with nothing in it yet
function emptyAnimation() {
    return {
        key: 'test_animation', name: 'Test', emoji: '', type: 'base', leftShader: 'test_animation.glsl',
        rightShader: 'test_animation.glsl', renderScale: 1, transitionShader: undefined, resources: [], uniforms: []
    };
}

function uniformNamed(animation, name) {
    return animation.uniforms.filter(function (u) { return u.name === name; })[0];
}

function resourceNamed(animation, name) {
    return animation.resources.filter(function (r) { return r.name === name; })[0];
}

function layerNamed(text, name) {
    return doc.parse(text).layers.filter(function (l) { return l.name === name; })[0];
}

function layerNames(text) { return doc.parse(text).layers.map(function (l) { return l.name; }); }

// ---- the programs to compile, gathered by the groups below. A text that
// was already asked for is not compiled twice.

var jobs = [];
var asked = {};

function compileLater(what, text, mustFail) {
    var key = (mustFail ? '!' : '') + text;
    if (own(asked, key)) { return; }
    asked[key] = true;
    jobs.push({ what: what, text: text, mustFail: !!mustFail });
}

// ---- what every text an edit gives back has to be

// A tool-made text: it reads as format 1, every layer sits where the parser
// says, settling it changes nothing, and it goes to the compiler.
function checkFile(what, text, animation) {
    var D = doc.parse(text);
    if (!check(D.format === 1 && D.problems.length === 0, what + ': the text is no longer a tool-made file, ' + json(D.problems))) { return D; }
    D.layers.forEach(function (l, i) {
        check(l.index === i && text.slice(l.start, l.end) === l.text, what + ': layer ' + l.name + ' is not where the parser says');
        l.knobs.forEach(function (k) {
            check(text.slice(k.start, k.end) === k.literal, what + ': number ' + k.name + ' of ' + l.name + ' is not where the parser says');
        });
    });
    var names = D.layers.map(function (l) { return l.name.toLowerCase(); });
    check(names.every(function (n, i) { return names.indexOf(n) === i; }), what + ': two layers share a name, ' + json(names));
    var columns = text.split('\n').filter(function (l) { return /^uniform \S+ +\w+; +\/\/ /.test(l); }).map(function (l) { return l.indexOf('//'); });
    check(columns.every(function (c) { return c === columns[0]; }), what + ': the comments behind the uniform lines do not share a column, ' + json(columns));
    if (animation) {
        var again = doc.settle(text, animation);
        sameText(again.text, text, what + ': settling the result changes its text');
        same(again.animation, animation, what + ': settling the result changes its config entry');
        check(!again.crash, what + ': settle fell back on its safety net, ' + (again.crash && again.crash.stack));
    }
    compileLater(what, text);
    // and its twin for the page: line for line the same file, with the numbers as uniforms
    var twin = doc.preview(text);
    check(!twin.crash, what + ': preview fell back on its safety net, ' + (twin.crash && twin.crash.stack));
    check(twin.source.split('\n').length === text.split('\n').length, what + ': the preview twin has another number of lines');
    compileLater(what + ', the preview twin', twin.source);
    return D;
}

// every layer of `before` that is not named in `touched` is byte for byte the same in `after`
function untouched(what, before, after, touched) {
    var was = {};
    doc.parse(before).layers.forEach(function (l) { was[l.name] = l.text; });
    var now = {};
    doc.parse(after).layers.forEach(function (l) { now[l.name] = l.text; });
    Object.keys(was).forEach(function (name) {
        if (touched.indexOf(name) >= 0) { return; }
        check(own(now, name) && now[name] === was[name], what + ': the layer ' + name + ' was not touched and changed');
    });
}

// ---- two files written by hand for these checks

// an animation nobody made with the tool
var PLASMA = [
    '#version 300 es',
    'precision highp float;',
    '',
    '// Plasma, written by hand',
    '/* a block comment with a brace { and a',
    '   uniform float notReal; inside it */',
    'uniform float iTime;',
    'uniform vec2 iResolution;      // size of the picture',
    'uniform vec3 colorA, colorB;   // two colours in one line',
    'uniform highp float speed;',
    'uniform float bands[4];',
    'uniform sampler2D iChannel0;',
    'uniform vec4 iMouse;',
    '',
    '#define TWO_PI 6.28318530718',
    '',
    'in vec2 v_fragCoord;',
    'out vec4 fragColor;',
    '',
    'struct Wave { float amp; float freq; };',
    '',
    'float wave(vec2 p, float t) {',
    '    // } a brace in a comment',
    '    return sin(p.x * 6.0 + t) * cos(p.y * 4.0 - t);',
    '}',
    '',
    'void main() {',
    '    vec2 uv = v_fragCoord / iResolution.xy;',
    '    float w = wave(uv * TWO_PI, iTime * speed);',
    '    float snd = texture(iChannel0, vec2(uv.x, 0.25)).r;',
    '    vec3 col = mix(colorA, colorB, 0.5 + 0.5 * w) * (0.6 + 0.4 * snd) + bands[1] * 0.0;',
    '    fragColor = vec4(col, 1.0);',
    '}',
    ''
].join('\n');

// a tool-made file that a person went on with by hand
var LIGHTHOUSE = [
    '#version 300 es',
    'precision highp float;',
    '',
    '// Lighthouse',
    '// Made with the shader maker, format 1. A block in main() that starts with',
    '// an "@layer" line is one layer. The named numbers at its top are its sliders.',
    '',
    '// ---- inputs from the suit',
    'uniform float iTime;           // seconds since this animation started',
    'uniform vec2  iResolution;     // size of the picture in pixels',
    '',
    '// ---- suit sliders (their values live in config.yaml)',
    'uniform vec3  mainColor;',
    'uniform float glowAmount;',
    '',
    'in vec2 v_fragCoord;',
    'out vec4 fragColor;',
    '',
    'const float TAU = 6.28318530718;',
    '',
    '// ---- kit',
    '',
    'void main() {',
    '    vec2 res = iResolution.xy;',
    '    vec2 uv = (v_fragCoord - 0.5 * res) / res.y;   // centre = 0, edge of the round screen = 0.5',
    '    float r = length(uv);',
    '    float aa = 1.5 / res.y;',
    '',
    '    // ---- signals',
    '',
    '    // ---- background',
    '    vec3 col = vec3(0.02, 0.0, 0.05);',
    '',
    '    // ---- lamp: a dot that breathes',
    '    {',
    '        const float size = 0.2;        // 0.05..0.4 how big it is',
    '        const int petals = 5;          // how many petals',
    '',
    '        const bool hollow = false;',
    '        const vec2 at = vec2(0.1, -0.05);',
    '        const vec3 tint = vec3(1.0, 0.5, 0.25);   // its colour',
    '        // not a number any more',
    '        const float late = 0.5;',
    '        float d = length(uv - at) - size * (0.8 + 0.2 * sin(iTime * (hollow ? 2.0 : 1.0)));   // } a brace in a comment',
    '        /* { another one */',
    '        col += tint * mainColor * smoothstep(aa, -aa, d) * (1.0 + 0.1 * float(petals)) * late * glowAmount;',
    '    }',
    '',
    '    col *= 0.9;   // loose code between two layers',
    '',
    '    // ---- beam',
    '    // @layer nonsense words here',
    '    if (false) {',
    '        const float width = 0.02;',
    '        col += vec3(1.0 - smoothstep(0.0, width, abs(uv.x)));',
    '    }',
    '',
    '    // ---- note without a block: this is not a layer',
    '    col += 0.0;',
    '',
    '    // ---- finish',
    '    col *= smoothstep(0.5, 0.49, r);               // round screen edge',
    '    fragColor = vec4(col, 1.0);',
    '}',
    ''
].join('\n');

function lineOf(text, needle) {
    var lines = text.split('\n');
    for (var i = 0; i < lines.length; i++) { if (lines[i].indexOf(needle) >= 0) { return i + 1; } }
    return 0;
}

// every starter, built once
var BUILT = {};
starters.list.forEach(function (s) { BUILT[s.id] = s.build({}); });
var BLANK = BUILT.blank;

// a file with one new layer of every kind, and its config entry
var EVERYTHING = (function () {
    var text = BLANK.text;
    var animation = emptyAnimation();
    Object.keys(blocks.kinds).forEach(function (kind) {
        var got = doc.addLayer(text, animation, kind);
        text = got.text;
        animation = got.animation;
    });
    return { text: text, animation: animation };
})();

// ---- reading

group('parse: a file the tool did not make', function () {
    var D = doc.parse(PLASMA);
    same(D.format, 0, 'a hand written file is format 0');
    same(D.problems, [], 'and that is no problem');
    same(D.layers, [], 'it has no layers');
    same(D.background, null, 'and no background the tool can change');
    same(D.title, 'Plasma, written by hand', 'its first comment line is its title');
    same(D.text, PLASMA, 'the text comes back as it went in');
    same(D.uniforms.map(function (u) { return [u.name, u.type, u.line, u.comment, u.sampler]; }), [
        ['iTime', 'float', 7, '', false],
        ['iResolution', 'vec2', 8, 'size of the picture', false],
        ['colorA', 'vec3', 9, 'two colours in one line', false],
        ['colorB', 'vec3', 9, 'two colours in one line', false],
        ['speed', 'float', 10, '', false],
        ['bands', 'float', 11, '', false],
        ['iChannel0', 'sampler2D', 12, '', true],
        ['iMouse', 'vec4', 13, '', false]
    ], 'every uniform is found, also two in one line, one with a precision word and an array. The one in a comment is not');
    check(D.usesEvents === false && D.usesFeedback === false, 'it does not talk to the suit and does not read the last frame');
    compileLater('the hand written fixture', PLASMA);

    var events = doc.parse(PLASMA.replace('// Plasma, written by hand', '// @events: {"boop": true}'));
    check(events.usesEvents === true, 'a file that holds @events says so');
    var feedback = doc.parse(PLASMA.replace('uniform vec4 iMouse;', 'uniform sampler2D prevFrame;')
        .replace('bands[1] * 0.0', 'texture(prevFrame, uv).rgb * 0.5'));
    check(feedback.usesFeedback === true, 'a file that reads prevFrame says so');
    var declaredOnly = doc.parse(PLASMA.replace('uniform vec4 iMouse;', 'uniform sampler2D prevFrame;'));
    check(declaredOnly.usesFeedback === false, 'a file that only declares prevFrame does not use it');

    same(doc.parse('').format, 0, 'an empty text is format 0');
    same(doc.parse(undefined).text, '', 'no text at all is read as an empty one');
    same(doc.parse('// just a comment').title, 'just a comment', 'a file of one comment has a title');
    same(doc.parse('void main() {}\n// late').title, '', 'a comment behind the code is not a title');
});

group('parse: a tool-made file that a person went on with', function () {
    var D = doc.parse(LIGHTHOUSE);
    same(D.format, 1, 'it is format 1');
    same(D.problems, [], 'without problems');
    same(D.title, 'Lighthouse', 'the title is the first comment line');
    same(D.uniforms.map(function (u) { return [u.name, u.type, u.line, u.comment]; }), [
        ['iTime', 'float', 9, 'seconds since this animation started'],
        ['iResolution', 'vec2', 10, 'size of the picture in pixels'],
        ['mainColor', 'vec3', 13, ''],
        ['glowAmount', 'float', 14, '']
    ], 'the uniforms with their lines and comments');
    same(D.background.rgb, [0.02, 0, 0.05], 'the background colour');
    same(LIGHTHOUSE.slice(D.background.start, D.background.end), 'vec3(0.02, 0.0, 0.05)', 'and where it is written');
    same(D.layers.map(function (l) { return l.name; }), ['lamp', 'beam'], 'two layers. A marker without a block is not one');

    var lamp = D.layers[0];
    same([lamp.note, lamp.index, lamp.kind, lamp.spec, lamp.managed, lamp.off], ['a dot that breathes', 0, 'code', null, false, false],
        'a layer without an @layer line is hand written');
    same([lamp.line, lamp.endLine], [lineOf(LIGHTHOUSE, '---- lamp'), lineOf(LIGHTHOUSE, '* late * glowAmount') + 1],
        'it runs from its marker to its closing bracket');
    same(LIGHTHOUSE.slice(lamp.start, lamp.end), lamp.text, 'start and end are the offsets of its text');
    check(/^ {4}\/\/ ---- lamp: a dot that breathes\n/.test(lamp.text) && /\n {4}\}$/.test(lamp.text), 'the text starts at the marker and ends with the bracket');
    same(lamp.knobs.map(function (k) { return [k.name, k.type, k.value, k.literal, k.help]; }), [
        ['size', 'float', 0.2, '0.2', '0.05..0.4 how big it is'],
        ['petals', 'int', 5, '5', 'how many petals'],
        ['hollow', 'bool', false, 'false', ''],
        ['at', 'vec2', [0.1, -0.05], 'vec2(0.1, -0.05)', ''],
        ['tint', 'vec3', [1, 0.5, 0.25], 'vec3(1.0, 0.5, 0.25)', 'its colour']
    ], 'the numbers at the top of the block. An empty line does not end the run, a comment line does');
    lamp.knobs.forEach(function (k) {
        same(LIGHTHOUSE.slice(k.start, k.end), k.literal, 'the offsets of ' + k.name + ' are those of its literal');
        check(LIGHTHOUSE.split('\n')[k.line - 1].indexOf('const ' + k.type + ' ' + k.name + ' = ') >= 0, 'the line of ' + k.name);
    });
    var size = lamp.knobs[0].meta;
    same([size.label, size.help, size.min, size.max, size.rate], ['Size', 'how big it is', 0.05, 0.4, false], 'a range in the help comment is the range of the slider');
    check(size.step > 0 && size.step <= 0.01, 'with a step that fits it');
    var petals = lamp.knobs[1].meta;
    check(petals.min === 0 && petals.max >= 10 && petals.step === 1, 'a whole number gets whole steps and a range that holds it');
    var at = lamp.knobs[3].meta;
    check(at.min === -0.5 && at.max === 0.5, 'a place gets the range of the fin');
    var tint = lamp.knobs[4].meta;
    check(tint.min === 0 && tint.max === 1 && tint.label === 'Tint', 'a colour goes from 0 to 1');

    var beam = D.layers[1];
    same([beam.note, beam.index, beam.kind, beam.spec, beam.managed, beam.off], ['', 1, 'code', null, false, true],
        'an @layer line the tool does not understand makes a hand written layer, and "if (false) {" switches it off');
    same(beam.knobs.map(function (k) { return k.name; }), ['width'], 'it still shows its numbers');
    same(doc.layerText(LIGHTHOUSE, 'beam'), beam.text, 'layerText gives the same text');
    compileLater('the hand edited fixture', LIGHTHOUSE);
});

group('parse: what makes a file format 1', function () {
    function problems(text) { var D = doc.parse(text); return [D.format, D.problems.length, D.layers.length]; }
    same(problems(LIGHTHOUSE.replace('// Made with the shader maker, format 1. A', '// A')), [0, 0, 0],
        'without the "Made with" comment it is a hand written file, and that is fine');
    same(problems(LIGHTHOUSE.replace('void main() {', 'void paint() {')), [0, 1, 0], 'the comment without main() is a problem');
    same(doc.parse(LIGHTHOUSE.replace('void main() {', 'void paint() {')).problems[0], SM.t('doc.problem.noMain'), 'and it says which');
    same(doc.parse(LIGHTHOUSE.replace('vec3 col = vec3(0.02, 0.0, 0.05);', 'vec3 colour = vec3(0.02, 0.0, 0.05);')).problems,
        [SM.t('doc.problem.noCol')], 'the comment without the col line');
    same(doc.parse(LIGHTHOUSE.replace('    // ---- finish\n', '')).problems, [SM.t('doc.problem.noFinish')], 'the comment without the finish marker');
    var early = LIGHTHOUSE.replace('    // ---- finish\n', '').replace('    // ---- background\n', '    // ---- finish\n    // ---- background\n');
    same(doc.parse(early).problems, [SM.t('doc.problem.noFinish')], 'a finish marker in front of the col line does not count');
    same(problems(LIGHTHOUSE.replace('// Made with the shader maker, format 1. A', '/* Made with the shader maker, format 1. */ // A')), [1, 0, 2],
        'the words count in a block comment too');
    same(problems(LIGHTHOUSE.replace('const float TAU = 6.28318530718;', 'const float TAU = 6.28318530718; // not Made with the shader maker, format 1')
        .replace('// Made with the shader maker, format 1. A', '// A')), [1, 0, 2], 'and anywhere in the file');
    same(problems(LIGHTHOUSE.slice(0, LIGHTHOUSE.lastIndexOf('}'))), [0, 1, 0], 'a main() that never closes is not a main()');

    // the background the tool can and can not change
    same(doc.parse(LIGHTHOUSE.replace('vec3(0.02, 0.0, 0.05)', 'vec3(0.1)')).background.rgb, [0.1, 0.1, 0.1], 'vec3 of one number is a grey');
    var odd = doc.parse(LIGHTHOUSE.replace('vec3(0.02, 0.0, 0.05)', 'vec3(uv, 0.5)'));
    same([odd.format, odd.background], [1, null], 'a background that is not plain numbers is left to the code');
    same(refusal(function () { doc.setBackground(odd.text, [1, 0, 0]); }), 'noBackground', 'and setBackground says so');

    // layers
    var reserved = LIGHTHOUSE.replace('    // ---- beam\n', '    // ---- kit\n');
    same(layerNames(reserved), ['lamp'], 'a marker with the name of a section is never a layer');
    var bare = LIGHTHOUSE.replace('    // ---- lamp: a dot that breathes\n', '    // ---- lamp\n');
    same([layerNamed(bare, 'lamp').note, layerNamed(bare, 'lamp').text.split('\n')[0]], ['', '    // ---- lamp'], 'the note and its colon are optional');
    var nested = LIGHTHOUSE.replace('        const float width = 0.02;\n', '        const float width = 0.02;\n        if (uv.y > 0.0) { col *= 0.5; }\n        {\n            col *= 1.0;\n        }\n');
    var beam = layerNamed(nested, 'beam');
    check(beam && /col \*= 1\.0;\n {8}\}\n {8}col \+= vec3/.test(beam.text) && /\n {4}\}$/.test(beam.text), 'brackets inside a block are followed to the one that closes it');
    compileLater('a layer with brackets inside', nested);
    var trailing = LIGHTHOUSE.replace('    if (false) {\n', '    if (false) {   // off for now\n');
    same(layerNamed(trailing, 'beam').off, true, 'a comment behind the opening bracket is fine');
    var sameLine = LIGHTHOUSE.replace('        col += vec3(1.0 - smoothstep(0.0, width, abs(uv.x)));\n    }\n', '        col += vec3(1.0 - smoothstep(0.0, width, abs(uv.x))); }\n');
    same(layerNames(sameLine), ['lamp'], 'a block that does not close on a line of its own is not a layer');
    var deep = LIGHTHOUSE.replace('    // ---- beam\n', '    if (r < 0.5) {\n        // ---- beam\n').replace('    // ---- note without', '    }\n    // ---- note without');
    same(layerNames(deep), ['lamp'], 'a marker inside another block is not a layer');

    // numbers
    function knobsOf(block) {
        var text = LIGHTHOUSE.replace('        const float width = 0.02;\n', block);
        return layerNamed(text, 'beam').knobs.map(function (k) { return k.name + '=' + k.literal; });
    }
    same(knobsOf('        const float width = 0.02;\n        const float whole = 1;\n        const float after = 0.5;\n'), ['width=0.02'],
        'a float without a dot is not a number of the layer, and it ends the run');
    same(knobsOf('        const float width = .5;\n'), [], 'a float has a digit in front of its dot');
    same(knobsOf('        const float width = 2.;\n        const float neg = -0.25;\n        const int n = -3;\n        const bool on = true;\n'),
        ['width=2.', 'neg=-0.25', 'n=-3', 'on=true'], 'the literals the tool reads');
    same(knobsOf('        const vec2 a = vec2(1.0, 2.0);\n        const vec3 b = vec3( 0.5 ,0.25, 1.0 );\n        const vec3 c = vec3(0.5);\n        const vec2 width = vec2(0.0, 0.0);\n'),
        ['a=vec2(1.0, 2.0)', 'b=vec3( 0.5 ,0.25, 1.0 )'], 'a vector is written out in full');
    same(knobsOf('        float width = 0.02;\n        const float late = 0.5;\n'), [], 'a line without const is not one');
    same(knobsOf('        const float more = 0.5;\n        const float width = 0.02; /* a note */\n        const float last = 0.5;\n'), ['more=0.5'],
        'only a // comment may follow a number');
});

group('parse: code wins', function () {
    var hex = BUILT.hexBeacon.text;
    var D = doc.parse(hex);
    check(D.layers.length === 3 && D.layers.every(function (l) { return l.managed && l.spec && l.kind === l.spec.kind; }), 'the layers of a starter are the tool\'s own');
    var ring = D.layers[0];
    same(blocks.printSpecLine(ring.spec), '// @layer hexagon outline glow turn=spin colour:mainColor turnSpeed:spinSpeed', 'the spec is read from the @layer line');
    var catalogue = {};
    blocks.allKnobs(ring.spec).forEach(function (k) { catalogue[k.name] = k; });
    ring.knobs.forEach(function (k) {
        var c = catalogue[k.name];
        same(k.meta, { label: c.label, help: c.help, min: c.min, max: c.max, step: c.step, handle: c.handle, rate: !!c.rate },
            'the slider of ' + k.name + ' comes from the catalogue');
    });
    same(ring.knobs.map(function (k) { return k.name; }), blocks.knobList(ring.spec).map(function (k) { return k.name; }), 'the numbers are the ones the kind prints');

    function managed(text, name) { return layerNamed(text, name || 'ring').managed; }
    check(managed(hex.replace('// where its centre sits', '// my own words')), 'another help comment keeps the layer the tool\'s own');
    check(managed(hex.replace('const float size = 0.31;', 'const   float size=0.31 ;')), 'other spacing does too');
    check(managed(hex.replace('        vec2 p = rot2D(uv - at, TAU * (turn + spinSpeedPhase));', '        // a line of mine\n        vec2 p = rot2D(uv - at,\n            TAU * (turn + spinSpeedPhase));')),
        'a comment line and a line break do too');
    check(managed(doc.setKnob(hex, 'ring', 'size', 0.4)), 'a number changed in the file does too, the tool prints with the numbers as they stand');
    check(!managed(hex.replace('TAU * (turn + spinSpeedPhase)', 'TAU * (turn - spinSpeedPhase)')), 'changed code makes it hand written');
    check(!managed(hex.replace('        const float bright = 1.0;        // brightness\n        const float turn = 0.0;', '        const float turn = 0.0;        // brightness\n        const float bright = 1.0;')),
        'so do two numbers that changed places');
    check(!managed(hex.replace('        const float turn = 0.0;          // angle, 1.0 is a full turn\n', '')), 'and a number that is gone');
    var words = hex.replace('// @layer hexagon outline glow turn=spin', '// @layer hexagon outline wobble turn=spin');
    same([layerNamed(words, 'ring').spec, layerNamed(words, 'ring').kind, managed(words)], [null, 'hexagon', false],
        'a word the kind does not know: no spec, the kind is still known, hand written');
    var kind = hex.replace('// @layer hexagon outline glow turn=spin', '// @layer blob outline glow turn=spin');
    same([layerNamed(kind, 'ring').spec, layerNamed(kind, 'ring').kind], [null, 'code'], 'an unknown kind is shown as code');
    var gone = hex.replace('    // @layer hexagon outline glow turn=spin colour:mainColor turnSpeed:spinSpeed\n', '');
    same([layerNamed(gone, 'ring').spec, layerNamed(gone, 'ring').kind, managed(gone)], [null, 'code', false], 'no @layer line at all: hand written');

    // switched off: the block says it, the word follows
    var off = hex.replace('turnSpeed:spinSpeed\n    {', 'turnSpeed:spinSpeed\n    if (false) {');
    same([layerNamed(off, 'ring').off, layerNamed(off, 'ring').spec.off, managed(off)], [true, true, true],
        'the block is switched off and the word is missing: the block wins, and it stays the tool\'s own');
    var word = hex.replace('turnSpeed:spinSpeed\n', 'turnSpeed:spinSpeed off\n');
    same([layerNamed(word, 'ring').off, layerNamed(word, 'ring').spec.off, managed(word)], [false, false, true],
        'the word says off and the block is on: the block wins');

    var fresh = doc.addLayer(BLANK.text, emptyAnimation(), 'code');
    same([layerNamed(fresh.text, fresh.name).managed, layerNamed(fresh.text, fresh.name).kind], [true, 'code'], 'a new code layer is the tool\'s own until somebody writes in it');
});

group('parse: any text is fine, it never throws', function () {
    var roll = dice(20240601);
    var sources = [PLASMA, LIGHTHOUSE, EVERYTHING.text];
    starters.list.forEach(function (s) { sources.push(BUILT[s.id].text); });
    var tried = 0;

    // every function that reads has to live with whatever it is given
    function survives(text, what) {
        tried++;
        var D;
        try {
            D = doc.parse(text);
        } catch (e) {
            check(false, 'parse threw on ' + what + ': ' + (e && e.stack));
            return;
        }
        var shape = (D.format === 0 || D.format === 1) && Array.isArray(D.problems) && Array.isArray(D.uniforms) &&
            Array.isArray(D.layers) && typeof D.title === 'string' && D.text === String(text === undefined || text === null ? '' : text);
        if (!shape) { check(false, 'parse gave something else than a Doc on ' + what); return; }
        if (D.format === 0 && D.layers.length) { check(false, 'a format 0 file has layers on ' + what); return; }
        var placed = D.layers.every(function (l) {
            return D.text.slice(l.start, l.end) === l.text && l.knobs.every(function (k) { return D.text.slice(k.start, k.end) === k.literal; });
        });
        if (!placed) { check(false, 'a layer or a number is not where parse says on ' + what); return; }
        if (D.problems.indexOf(SM.t('doc.problem.crash')) >= 0) { check(false, 'the parser fell back on its safety net on ' + what + ': ' + (D.crash && D.crash.stack)); return; }
        try {
            var twin = doc.preview(text);
            var issues = doc.lint(text, emptyAnimation());
            var done = doc.settle(text, emptyAnimation());
            if (D.format === 0 && done.text !== D.text) { check(false, 'settle changed a format 0 text on ' + what); return; }
            var twice = doc.settle(done.text, done.animation);
            if (twice.text !== done.text) { check(false, 'settle is not done after one go on ' + what); return; }
            var net = twin.crash || issues.crash || done.crash || twice.crash;
            if (net) { check(false, 'preview, lint or settle fell back on its safety net on ' + what + ': ' + net.stack); return; }
            if (twin.source.split('\n').length !== D.text.split('\n').length) { check(false, 'the twin has another number of lines on ' + what); return; }
        } catch (e2) {
            check(false, 'preview, lint or settle threw on ' + what + ': ' + (e2 && e2.stack));
            return;
        }
        check(true, '');
    }

    sources.forEach(function (text, n) {
        var i, k;
        // cut off anywhere
        for (i = 0; i < 60; i++) { survives(text.slice(0, Math.floor(roll() * text.length)), 'source ' + n + ' cut off'); }
        // the lines in another order, some gone, some twice
        var lines = text.split('\n');
        for (i = 0; i < 25; i++) {
            var mixed = lines.slice();
            for (k = 0; k < 12; k++) {
                var a = Math.floor(roll() * mixed.length);
                var b = Math.floor(roll() * mixed.length);
                var what = roll();
                if (what < 0.4) { var keep = mixed[a]; mixed[a] = mixed[b]; mixed[b] = keep; }
                else if (what < 0.7) { mixed.splice(a, 1); }
                else { mixed.splice(a, 0, mixed[b]); }
            }
            survives(mixed.join('\n'), 'source ' + n + ' with its lines mixed');
        }
        // single characters gone or doubled, brackets most of all
        for (i = 0; i < 40; i++) {
            var chars = text;
            for (k = 0; k < 6; k++) {
                var at = Math.floor(roll() * chars.length);
                if (roll() < 0.5) {
                    var hits = ['{', '}', '(', ')', ';', '/', '*', '\n'];
                    var want = hits[Math.floor(roll() * hits.length)];
                    var found = chars.indexOf(want, at);
                    if (found >= 0) { at = found; }
                }
                chars = roll() < 0.6 ? chars.slice(0, at) + chars.slice(at + 1) : chars.slice(0, at) + chars.charAt(at) + chars.slice(at);
            }
            survives(chars, 'source ' + n + ' with characters gone or doubled');
        }
        // all of it shuffled
        var all = lines.slice();
        for (i = all.length - 1; i > 0; i--) {
            k = Math.floor(roll() * (i + 1));
            var swap = all[i]; all[i] = all[k]; all[k] = swap;
        }
        survives(all.join('\n'), 'source ' + n + ' shuffled');
        survives(text.replace(/\n/g, '\r\n'), 'source ' + n + ' with Windows line ends');
        survives(text.replace(/\n/g, '\r'), 'source ' + n + ' with old Mac line ends');
        survives(text.replace(/\n/g, ' '), 'source ' + n + ' on one line');
        survives(text.split('').reverse().join(''), 'source ' + n + ' backwards');
    });

    ['', ' ', '\n\n\n', '}', '{', '}}}}{{{{', '/*', '*/', '//', '/* never closed\nvoid main() {}', 'void main() {', 'void main() }{',
        'uniform', 'uniform float', 'uniform float ;', 'uniform float a,;', 'uniform float a[;', 'uniform ; float', '#version', '#',
        '// ---- ', '// ---- :', '    // ---- x\n    {', 'void main() {\n    // ---- a\n    {\n', 'const', 'const float = ;',
        '// Made with the shader maker, format 1', '// Made with the shader maker, format 1\nvoid main() {\n vec3 col = vec3();\n // ---- finish\n}',
        '// Made with the shader maker, format 1\nvoid main() {\n    vec3 col = vec3(0.0);\n    // ---- a\n    // @layer\n    {\n        const float x = 1.0;\n    }\n    // ---- finish\n}',
        '\uFEFF#version 300 es\nvoid main() {}', '\u0000\u0001\u0002', 'void main() { /* } */ }', new Array(3000).join('{'), new Array(3000).join('}'),
        new Array(2000).join('void f() {}\n'), 12, null, undefined, {}, [], true
    ].forEach(function (text, n) { survives(text, 'odd text ' + n); });
    check(tried > 1000, 'more than a thousand broken texts were tried, ' + tried);
});

// ---- settling

// a copy that keeps the keys that hold nothing, as config.js hands them over
function copyOf(x) {
    if (Array.isArray(x)) { return x.map(copyOf); }
    if (x && typeof x === 'object') {
        var o = {};
        Object.keys(x).forEach(function (k) { o[k] = copyOf(x[k]); });
        return o;
    }
    return x;
}

// a copy nobody can change: an edit that writes into what it was handed throws
function frozen(x) {
    var copy = copyOf(x);
    (function freeze(o) {
        if (o && typeof o === 'object') {
            Object.keys(o).forEach(function (k) { freeze(o[k]); });
            Object.freeze(o);
        }
    })(copy);
    return copy;
}

// the column every comment behind a uniform line starts in, -1 when they differ
function commentColumn(text) {
    var columns = text.split('\n').filter(function (l) { return /^uniform\b.*\/\//.test(l); }).map(function (l) { return l.indexOf('//'); });
    return columns.every(function (c) { return c === columns[0]; }) ? (columns.length ? columns[0] : 0) : -1;
}

function countOf(text, needle) { return text.split(needle).length - 1; }

group('settle: a file that is in order stays as it is', function () {
    starters.list.forEach(function (s) {
        var built = BUILT[s.id];
        var done = doc.settle(built.text, frozen(built.animation));
        sameText(done.text, built.text, s.id + ': settling a starter changes its text');
        same(done.animation, built.animation, s.id + ': settling a starter changes its config entry');
        check(done.animation !== built.animation && done.animation.uniforms !== built.animation.uniforms, s.id + ': the config entry that comes back is a copy');
    });
    var all = doc.settle(EVERYTHING.text, frozen(EVERYTHING.animation));
    sameText(all.text, EVERYTHING.text, 'a file with every kind of layer');
    same(all.animation, EVERYTHING.animation, 'and its config entry');

    // a hand edited file that misses nothing keeps every byte. Its config entry is completed.
    var light = doc.settle(LIGHTHOUSE, emptyAnimation());
    sameText(light.text, LIGHTHOUSE, 'a file a person went on with');
    same(light.animation.uniforms, [
        util.deepClone(kit.standardSuit.mainColor),
        { name: 'glowAmount', perFin: false, type: 'float', value: 0.5, min: 0, max: 1, step: 0.01 }
    ], 'a standard colour gets its standard entry, a uniform of the person gets the defaults');
    same(doc.settle(LIGHTHOUSE, light.animation).animation, light.animation, 'and that is done after one go');
    var tinted = doc.settle(LIGHTHOUSE.replace('uniform float glowAmount;', 'uniform float glowAmount;\nuniform vec3 myTint;\nuniform int steps;\nuniform vec2 spot;\nuniform vec4 box;\nuniform mat2 turnIt;')
        .replace('late * glowAmount', 'late * glowAmount * myTint * float(steps) * spot.x * box.w * turnIt[0][0]'), emptyAnimation());
    same(uniformNamed(tinted.animation, 'myTint'), { name: 'myTint', perFin: false, type: 'vec3', value: [1, 1, 1], min: 0, max: 1, step: 0.01 }, 'a vec3 starts white');
    same(uniformNamed(tinted.animation, 'steps').type, 'int', 'an int gets an int entry');
    same([uniformNamed(tinted.animation, 'spot').value.length, uniformNamed(tinted.animation, 'box').value.length], [2, 4], 'vec2 and vec4 too');
    same(uniformNamed(tinted.animation, 'turnIt'), undefined, 'a type the suit can not fill gets no entry');
    compileLater('the fixture with more uniforms', tinted.text);
    var idle = doc.settle(LIGHTHOUSE.replace('uniform float glowAmount;', 'uniform float glowAmount;\nuniform float notYet;'), emptyAnimation());
    same(uniformNamed(idle.animation, 'notYet'), undefined, 'a uniform nobody reads yet gets no suit slider, the lint would only offer to take it out again');
    check(idle.text.indexOf('uniform float notYet;') > 0, 'its line stays, it is the person\'s');

    same(doc.settle(BLANK.text, null).animation, { uniforms: [], resources: [] }, 'no config entry at all is an empty one');
    same(doc.settle(BLANK.text, undefined).text, BLANK.text, 'and the text is still settled');
});

group('settle: what is missing comes back, what nobody uses goes', function () {
    var hex = BUILT.hexBeacon;
    function back(what, text, animation) {
        var done = doc.settle(text, animation || hex.animation);
        sameText(done.text, hex.text, what + ': the text is whole again');
        if (!animation) { same(done.animation, hex.animation, what + ': the config entry is as it was'); }
        return done;
    }
    var fill = kit.functions.fill.text + '\n\n';
    check(hex.text.indexOf(fill) > 0, 'the starter holds the helper fill as the catalogue writes it');
    back('a helper that was deleted', hex.text.replace(fill, ''));
    back('the first thing of the kit deleted', hex.text.replace(kit.textOf('AUDIO_TOP_HZ') + '\n\n', ''));
    var last = kit.functions.beatPulse.text + '\n\n';
    back('the last helper deleted', hex.text.replace(last, ''));
    back('a built-in that was deleted', hex.text.replace(/uniform float iBoopTime;[^\n]*\n/, ''));
    back('the sound that was deleted', hex.text.replace(/uniform sampler2D iChannel0;[^\n]*\n/, ''));
    back('a suit slider that was deleted', hex.text.replace('uniform vec3  accentColor;\n', ''));
    back('a running total that was deleted', hex.text.replace(/uniform float spinSpeedPhase;[^\n]*\n/, ''));
    back('a signal that was deleted', hex.text.replace(/ {4}float beat = [^\n]*\n/, ''));
    back('the first signal deleted', hex.text.replace(/ {4}float beats = [^\n]*\n/, ''));
    back('the last signal deleted', hex.text.replace(/ {4}float bt = [^\n]*\n/, ''));
    back('iResolution deleted', hex.text.replace(/uniform vec2 {2}iResolution;[^\n]*\n/, ''));
    back('a helper nobody uses', hex.text.replace('void main() {', kit.functions.hue.text + '\n\nvoid main() {'));
    back('a signal nobody uses', hex.text.replace('    // ---- signals\n', '    // ---- signals\n    ' + kit.signals.mids.line + '\n'));
    back('a built-in nobody uses', hex.text.replace('uniform vec2  iResolution;', 'uniform float iFace;\nuniform vec2  iResolution;'));
    back('a running total nobody uses', hex.text.replace('uniform vec3  accentColor;', 'uniform float wobblePhase;\nuniform vec3  accentColor;'));
    back('a comment that left its column', hex.text.replace(/uniform float iTime; +\/\//, 'uniform float iTime; //'));

    var noSound = util.deepClone(hex.animation);
    noSound.resources = [];
    same(back('the sound gone from the config entry', hex.text, noSound).animation.resources, [{ name: 'iChannel0', type: 'audio' }], 'it is an audio resource again');
    var noColour = util.deepClone(hex.animation);
    noColour.uniforms = noColour.uniforms.filter(function (u) { return u.name !== 'accentColor' && u.name !== 'bpm' && u.name !== 'spinSpeed'; });
    var filled = back('three suit sliders gone from the config entry', hex.text, noColour).animation;
    same(uniformNamed(filled, 'accentColor'), util.deepClone(kit.standardSuit.accentColor), 'a standard one comes back with its defaults');
    same(uniformNamed(filled, 'bpm'), util.deepClone(kit.standardSuit.bpm), 'bpm is in the config entry, the file only reads bpmPhase');
    check(hex.text.indexOf('uniform float bpm;') < 0, 'so bpm itself is not declared');
    same(uniformNamed(filled, 'spinSpeed'), { name: 'spinSpeed', perFin: false, type: 'float', value: 0.1, min: -2, max: 2, step: 0.01 },
        'the suit slider of a number comes back with the number\'s default and range');

    // the order the tool writes things in
    var lines = hex.text.split('\n');
    var inputs = lines.filter(function (l) { return /^uniform /.test(l); }).map(function (l) { return /(\w+);/.exec(l)[1]; });
    same(inputs, ['iTime', 'iResolution', 'iBoopTime', 'iChannel0', 'mainColor', 'spinSpeed', 'spinSpeedPhase', 'accentColor', 'bpmPhase', 'audioReact'],
        'built-ins in the order of the engine, then the sound, then the suit sliders in the order of the config entry with their totals');
    same(commentColumn(hex.text), 31, 'the comments behind the uniforms share a column');
    check(hex.text.indexOf('uniform float spinSpeedPhase;  // spinSpeed added up over time by the engine') > 0 &&
        hex.text.indexOf('uniform float bpmPhase;        // 60 per beat, added up by the engine from the bpm slider') > 0 &&
        hex.text.indexOf('uniform vec2  iResolution;     // ' + SM.engine.builtins.iResolution.help) > 0 &&
        hex.text.indexOf('uniform sampler2D iChannel0;   // the sound: row 0 is the spectrum, row 1 the waveform') > 0, 'with a word about what is in it');
    var kitOrder = Object.keys(kit.functions).filter(function (id) { return hex.text.indexOf(kit.textOf(id)) >= 0; });
    var places = kitOrder.map(function (id) { return hex.text.indexOf(kit.textOf(id)); });
    check(kitOrder.length >= 8 && places.every(function (p, i) { return i === 0 || p > places[i - 1]; }), 'the helpers stand in the order of the catalogue');
});

group('settle: it leaves alone what a person changed', function () {
    var hex = BUILT.hexBeacon;
    // a helper with another body is the person's: it stays when nobody uses it, and it is not written twice
    var mine = BLANK.text.replace('// ---- kit\n', '// ---- kit\nfloat fill(float d, float aa) {\n    return step(d, 0.0);\n}\n');
    var kept = doc.settle(mine, emptyAnimation());
    sameText(kept.text, mine, 'a helper somebody rewrote stays although nobody uses it');
    var used = doc.addLayer(mine, emptyAnimation(), 'circle');
    same(countOf(used.text, 'float fill('), 1, 'and the tool does not write its own next to it');
    checkFile('a layer on top of a rewritten helper', used.text, used.animation);

    // a signal with another right side is the person's
    var bass = hex.text.replace(/ {4}float bass = [^\n]*\n/, '    float bass = 0.5;\n');
    var quiet = doc.settle(bass, hex.animation);
    check(quiet.text.indexOf('    float bass = 0.5;\n') > 0 && countOf(quiet.text, 'float bass =') === 1, 'a signal somebody rewrote stays, and only once');
    check(quiet.text.indexOf('float loud(') < 0 && quiet.text.indexOf('iChannel0') < 0 && quiet.text.indexOf('audioReact') < 0 && quiet.text.indexOf('AUDIO_TOP_HZ') < 0,
        'what only the tool\'s signal needed is gone from the file');
    same([resourceNamed(quiet.animation, 'iChannel0'), uniformNamed(quiet.animation, 'audioReact')], [undefined, undefined], 'and from the config entry');
    checkFile('a rewritten signal', quiet.text, quiet.animation);

    // a line the person changed is not taken out
    var typed = hex.text.replace('uniform vec2  iResolution;', 'uniform highp float iFace;\nuniform vec2  iResolution;');
    check(doc.settle(typed, hex.animation).text.indexOf('uniform highp float iFace;') > 0, 'a built-in with a precision word is the person\'s line and stays');
    var two = hex.text.replace('uniform vec2  iResolution;', 'uniform float iFace, iFaceTime;\nuniform vec2  iResolution;');
    check(doc.settle(two, hex.animation).text.indexOf('uniform float iFace, iFaceTime;') > 0, 'two uniforms in one line stay');

    // iTime may go when a person takes it out and nothing reads it. iResolution is always read.
    var noTime = BLANK.text.replace(/uniform float iTime;[^\n]*\n/, '');
    sameText(doc.settle(noTime, emptyAnimation()).text, noTime, 'iTime is not forced back into a file that does not read it');
    var unusedTime = doc.settle(BLANK.text, emptyAnimation());
    check(unusedTime.text.indexOf('uniform float iTime;') > 0, 'and it is never taken out');

    // standard suit sliders
    var colour = BLANK.text.replace('// ---- suit sliders (their values live in config.yaml)\n', '// ---- suit sliders (their values live in config.yaml)\nuniform vec3  mainColor;\n');
    var withDefault = emptyAnimation();
    withDefault.uniforms.push(util.deepClone(kit.standardSuit.mainColor));
    var dropped = doc.settle(colour, withDefault);
    sameText(dropped.text, BLANK.text, 'a standard colour nobody reads goes from the file');
    same(dropped.animation.uniforms, [], 'and from the config entry when it still has its defaults');
    var red = emptyAnimation();
    red.uniforms.push(util.deepClone(kit.standardSuit.mainColor));
    red.uniforms[0].value = [1, 0, 0];
    var stays = doc.settle(colour, red);
    sameText(stays.text, colour, 'a standard colour somebody changed stays in the file');
    same(stays.animation.uniforms, red.uniforms, 'and in the config entry');
    var flagged = emptyAnimation();
    flagged.uniforms.push(Object.assign(util.deepClone(kit.standardSuit.mainColor), { externalColorAnalogous: undefined }));
    same(doc.settle(colour, flagged).animation.uniforms, [], 'a flag that is listed and not set does not make an entry a changed one');

    // a suit slider of the person stays, used or not
    var own1 = emptyAnimation();
    own1.uniforms.push({ name: 'wobble', perFin: false, type: 'float', value: 0.3, min: 0, max: 1, step: 0.01 });
    var custom = BLANK.text.replace('// ---- suit sliders (their values live in config.yaml)\n', '// ---- suit sliders (their values live in config.yaml)\nuniform float wobble;\n');
    var left = doc.settle(custom, own1);
    sameText(left.text, custom, 'a suit slider of the person that nobody reads stays in the file');
    same(left.animation.uniforms, own1.uniforms, 'and in the config entry. The lint offers to take it out');

    // the number of AUDIO_TOP_HZ
    var bassy = { follows: { size: ['bass'] } };
    var loud = doc.addLayer(BLANK.text, emptyAnimation(), 'circle', { spec: bassy, audioTopHz: 8000 });
    check(loud.text.indexOf('const float AUDIO_TOP_HZ = 8000.0;') > 0, 'AUDIO_TOP_HZ is written with the number of the suit');
    sameText(doc.settle(loud.text, loud.animation, { audioTopHz: 6000 }).text, loud.text, 'a number that is already there is not rewritten');
    check(doc.addLayer(BLANK.text, emptyAnimation(), 'circle', { spec: bassy }).text.indexOf('const float AUDIO_TOP_HZ = 6000.0;') > 0, 'without a number from the suit it is 6000');
    checkFile('a layer that hears the bass on a suit that hears up to 8000 Hz', loud.text, loud.animation);
});

group('settle: sections, sums, built-ins and line ends', function () {
    var hex = BUILT.hexBeacon;
    // what a hand written layer reads is declared for it
    function withCode(code) {
        return doc.replaceLayer(hex.text, hex.animation, 'core', '    // ---- core\n    {\n        ' + code + '\n    }');
    }
    var sums = withCode('col += vec3(fract(spinSpeedCycles), fract(spinSpeed_bpmPhase), fract(iBoop + float(frame) * 0.01 + iDate.w));');
    var lines = sums.text.split('\n');
    check(lines.indexOf('uniform float spinSpeedCycles; // goes up by 1 every spinSpeed seconds, counted by the engine') > 0 ||
        /uniform float spinSpeedCycles; +\/\/ goes up by 1 every spinSpeed seconds, counted by the engine/.test(sums.text), 'a Cycles total is declared with what it is');
    check(/uniform float spinSpeed_bpmPhase; +\/\/ spinSpeed times bpm added up over time by the engine/.test(sums.text), 'a total of two sliders too');
    check(/uniform int {3}frame; +\/\/ /.test(sums.text) && /uniform float iBoop; +\/\/ /.test(sums.text) && /uniform vec4 {2}iDate; +\/\/ /.test(sums.text),
        'the built-ins it reads are declared with the type of the engine');
    var names = lines.filter(function (l) { return /^uniform /.test(l); }).map(function (l) { return /(\w+);/.exec(l)[1]; });
    same(names, ['iTime', 'frame', 'iResolution', 'iBoop', 'iBoopTime', 'iDate', 'mainColor', 'spinSpeed', 'spinSpeedPhase', 'spinSpeed_bpmPhase', 'spinSpeedCycles'],
        'each line goes where it belongs, and what only the old core needed is gone');
    check(commentColumn(sums.text) > 31, 'a long name moves the comments of all the tool\'s lines to one new column');
    checkFile('a layer that reads totals and built-ins', sums.text, sums.animation);
    var shorter = doc.replaceLayer(sums.text, sums.animation, 'core', '    // ---- core\n    {\n        col *= 1.0;\n    }');
    same(commentColumn(shorter.text), 31, 'and they come back when the long name is gone');

    // a marker that was deleted
    var noKit = hex.text.replace('// ---- kit\n', '');
    sameText(doc.settle(noKit, hex.animation).text, noKit, 'a file without its kit marker that misses nothing stays as it is');
    var noFill = doc.settle(noKit.replace(kit.functions.fill.text + '\n\n', ''), hex.animation);
    check(noFill.text.indexOf(kit.functions.fill.text) < noFill.text.indexOf(kit.functions.outline.text), 'a helper that comes back goes in front of the ones that may use it');
    checkFile('a file without its kit marker', noFill.text, noFill.animation);
    var bare = doc.addLayer(BLANK.text.replace('// ---- kit\n', '').replace('    // ---- signals\n', '')
        .replace('// ---- inputs from the suit\n', '').replace('// ---- suit sliders (their values live in config.yaml)\n', ''), emptyAnimation(), 'hexagon',
    { spec: { flags: ['outline', 'glow'], follows: { size: ['bass', 'kick'] }, binds: { colour: 'mainColor' } } });
    check(bare.text.indexOf('// ---- kit\n') > 0 && bare.text.indexOf('    // ---- signals\n') > 0 && bare.text.indexOf('// ---- suit sliders (their values live in config.yaml)\n') > 0,
        'a section that is gone and needed is made again');
    check(bare.text.indexOf('// ---- kit\n') < bare.text.indexOf('void main()') && bare.text.indexOf('    // ---- signals\n') < bare.text.indexOf('    // ---- background'),
        'in its place');
    checkFile('a file that lost all its markers', bare.text, bare.animation);
    var noInputs = doc.settle(hex.text.replace('// ---- inputs from the suit\n', '').replace(/uniform float iBoopTime;[^\n]*\n/, ''), hex.animation);
    check(/\/\/ ---- inputs from the suit\nuniform float iBoopTime;/.test(noInputs.text), 'the inputs section comes back with the line that was missing');
    checkFile('a file that lost its inputs marker', noInputs.text, noInputs.animation);

    // Windows line ends
    var crlf = hex.text.replace(/\n/g, '\r\n');
    var D = doc.parse(crlf);
    same([D.format, D.layers.length, D.layers.every(function (l) { return l.managed; })], [1, 3, true], 'a file with Windows line ends reads the same');
    check(D.layers.every(function (l) { return crlf.slice(l.start, l.end) === l.text && !/\r$/.test(l.text); }), 'its layers end before the line break');
    sameText(doc.settle(crlf, hex.animation).text, crlf, 'settling it changes nothing');
    var more = doc.addLayer(crlf, hex.animation, 'spectrum');
    check(!/[^\r]\n/.test(more.text) && more.text.indexOf('\r\r') < 0, 'every line the tool adds to it ends the Windows way');
    sameText(more.text.replace(/\r\n/g, '\n'), doc.addLayer(hex.text, hex.animation, 'spectrum').text, 'and it is the same file as without them');
    var moved = doc.moveLayer(doc.setOff(doc.renameLayer(crlf, 'core', 'heart of it'), 'ring', true), 'shockwave', 0);
    check(!/[^\r]\n/.test(moved) && moved.indexOf('\r\r') < 0, 'renaming, switching off and moving keep the line ends');
    sameText(doc.removeLayer(more.text, more.animation, more.name).text, crlf, 'and taking the new layer out gives the file back');
});

group('settle: a file the tool did not make keeps its text', function () {
    var done = doc.settle(PLASMA, frozen(emptyAnimation()));
    sameText(done.text, PLASMA, 'not one byte changes');
    same(done.animation.resources, [{ name: 'iChannel0', type: 'audio' }], 'the sound it reads becomes an audio resource');
    same(done.animation.uniforms, [], 'and no suit slider is added without asking, that is what the lint offers');
    var unread = PLASMA.replace('    float snd = texture(iChannel0, vec2(uv.x, 0.25)).r;\n', '    float snd = 1.0;\n');
    same(doc.settle(unread, emptyAnimation()).animation.resources, [], 'a sampler it only declares needs no resource');
    var full = emptyAnimation();
    full.uniforms.push({ name: 'leftover', perFin: false, type: 'float', value: 1, min: 0, max: 2, step: 0.1 });
    full.resources.push({ name: 'iChannel0', type: 'image', file: 'logo.png' });
    same(doc.settle(PLASMA, full).animation, full, 'what the config entry already holds is not touched');
    var broken = LIGHTHOUSE.replace('    // ---- finish\n', '');
    var kept = doc.settle(broken, emptyAnimation());
    sameText(kept.text, broken, 'a tool-made file that lost its structure is not touched either');
    same(kept.animation.uniforms, [], 'nor its config entry');
});

// ---- a new file and the starters

// the file with no layer in it, line for line. This is the format other parts rely on.
var BLANK_LINES = [
    '#version 300 es',
    'precision highp float;',
    '',
    '// Blank',
    '// Made with the shader maker, format 1. A block in main() that starts with',
    '// an "@layer" line is one layer. The named numbers at its top are its sliders.',
    '',
    '// ---- inputs from the suit',
    'uniform float iTime;           // ' + SM.engine.builtins.iTime.help,
    'uniform vec2  iResolution;     // ' + SM.engine.builtins.iResolution.help,
    '',
    '// ---- suit sliders (their values live in config.yaml)',
    '',
    'in vec2 v_fragCoord;',
    'out vec4 fragColor;',
    '',
    'const float TAU = 6.28318530718;',
    '',
    '// ---- kit',
    '',
    'void main() {',
    '    vec2 res = iResolution.xy;',
    '    vec2 uv = (v_fragCoord - 0.5 * res) / res.y;   // centre = 0, edge of the round screen = 0.5',
    '    float r = length(uv);',
    '    float aa = 1.5 / res.y;',
    '',
    '    // ---- signals',
    '',
    '    // ---- background',
    '    vec3 col = vec3(0.0, 0.0, 0.0);',
    '',
    '    // ---- finish',
    '    col *= smoothstep(0.5, 0.49, r);               // round screen edge',
    '    fragColor = vec4(col, 1.0);',
    '}',
    ''
];

// the keys an animation and a suit slider have in config.yaml
var ANIMATION_KEYS = ['key', 'name', 'emoji', 'type', 'leftShader', 'rightShader', 'renderScale', 'transitionShader', 'resources', 'uniforms'];
var SLIDER_KEYS = ['type', 'value', 'min', 'max', 'step'];
var SLIDER_FLAGS = ['rainbow', 'externalColor', 'externalColorAnalogous'];

function sliderShape(what, u) {
    function body(b, where) {
        var keys = Object.keys(b).filter(function (k) { return k !== 'name' && k !== 'perFin'; });
        check(SLIDER_KEYS.every(function (k) { return keys.indexOf(k) >= 0; }) &&
            keys.every(function (k) { return SLIDER_KEYS.indexOf(k) >= 0 || SLIDER_FLAGS.indexOf(k) >= 0; }), what + ': ' + where + ' has the keys of a suit slider, ' + json(keys));
        check(['float', 'int', 'vec2', 'vec3', 'vec4'].indexOf(b.type) >= 0, what + ': ' + where + ' has a type the suit knows');
        var parts = [].concat(b.value);
        check(parts.length === ({ 'float': 1, 'int': 1, vec2: 2, vec3: 3, vec4: 4 })[b.type] &&
            parts.every(function (x) { return typeof x === 'number' && x >= b.min && x <= b.max; }), what + ': the value of ' + where + ' fits its type and its range');
        check(typeof b.step === 'number' && b.step > 0 && b.min < b.max, what + ': ' + where + ' has a range and a step');
    }
    check(typeof u.name === 'string' && util.isIdent(u.name), what + ': a suit slider has a plain name, ' + json(u.name));
    if (u.perFin === true) {
        same(Object.keys(u), ['name', 'perFin', 'left', 'right'], what + ': a per fin slider has a left and a right side');
        body(u.left, u.name + ' left');
        body(u.right, u.name + ' right');
        check(u.left.type === u.right.type, what + ': both fins have the same type');
    } else {
        check(u.perFin === false, what + ': perFin is true or false');
        body(u, u.name);
    }
}

function animationShape(what, a) {
    same(Object.keys(a).sort(), ANIMATION_KEYS.slice().sort(), what + ': the keys of an animation');
    check(Array.isArray(a.uniforms) && Array.isArray(a.resources), what + ': uniforms and resources are lists');
    a.uniforms.forEach(function (u) { sliderShape(what, u); });
    a.resources.forEach(function (r) {
        check(typeof r.name === 'string' && ['audio', 'image', 'video'].indexOf(r.type) >= 0, what + ': a resource has a name and a type');
    });
    var names = a.uniforms.map(function (u) { return u.name; });
    check(names.every(function (n, i) { return names.indexOf(n) === i; }), what + ': no suit slider is listed twice');
}

group('newDocument: a file with no layer, and one with layers', function () {
    sameText(BLANK.text, BLANK_LINES.join('\n'), 'the blank starter is the blank file');
    same(doc.newDocument({ title: 'Blank' }), { text: BLANK_LINES.join('\n'), config: { uniforms: [], resources: [] } }, 'newDocument with a title and nothing else');
    checkFile('the blank file', BLANK.text, BLANK.animation);
    var untitled = doc.newDocument();
    same([doc.parse(untitled.text).format, doc.parse(untitled.text).title], [1, SM.t('doc.file.untitled')], 'without a title the file gets one');
    same(doc.parse(doc.newDocument({ title: '  My\n   first\tshader ' }).text).title, 'My first shader', 'a title is one tidy line');
    var tricky = doc.parse(doc.newDocument({ title: '---- kit' }).text);
    same([tricky.format, tricky.title, tricky.problems], [1, 'kit', []], 'a title can not pass for a section marker');
    same(doc.parse(doc.newDocument({ title: 'Blue', background: [0.1, 0.25, 1] }).text).background.rgb, [0.1, 0.25, 1], 'the background colour');

    // the title goes along when the animation gets another name
    var blue = doc.newDocument({ title: 'Blue' }).text;
    same(doc.retitle(blue, 'Blue', 'Red: "one" \\ two'), blue.replace('// Blue', '// Red: "one" \\ two'), 'the title follows the name');
    same(doc.retitle(doc.retitle(blue, 'Blue', ''), '', 'Blue'), blue, 'an empty name on the way there is fine');
    same(doc.retitle(blue.replace('// Blue', '// My own words'), 'Blue', 'Red'), blue.replace('// Blue', '// My own words'), 'a title somebody wrote stays');
    same(doc.retitle(blue.replace(/\n/g, '\r\n'), 'Blue', 'Red'), blue.replace('// Blue', '// Red').replace(/\n/g, '\r\n'), 'line breaks stay what they are');
    same(doc.retitle(PLASMA, doc.parse(PLASMA).title, 'Red'), PLASMA, 'a file the tool did not make keeps its title');
    check(doc.newDocument({ background: [0.1, 0.25, 1] }).text.indexOf('    vec3 col = vec3(0.1, 0.25, 1.0);\n') > 0, 'it is written with a dot in every number');
    same(doc.parse(doc.newDocument({ background: 'red' }).text).background.rgb, [0, 0, 0], 'a background that is no colour is black');
    same(doc.parse(doc.newDocument({ background: [1, 'x'] }).text).background.rgb, [1, 0, 0], 'a part that is no number is 0');

    var two = doc.newDocument({
        title: 'Two', background: [0, 0, 0.1], audioTopHz: 9000,
        layers: [
            { kind: 'circle' },
            { kind: 'hexagon', name: 'ring', spec: { flags: ['outline'], follows: { size: ['level'], turn: ['spin'] }, binds: { turnSpeed: 'spinSpeed' } }, values: { size: 0.3, turnSpeed: 0.25, colour: [1, 0.5, 0] } }
        ]
    });
    var D = checkFile('a new file with two layers', two.text, Object.assign(emptyAnimation(), two.config));
    same(D.layers.map(function (l) { return [l.name, l.kind, l.managed]; }), [['circle', 'circle', true], ['ring', 'hexagon', true]], 'the layers in the order they were given, the first is drawn first');
    same(blocks.printSpecLine(D.layers[1].spec), '// @layer hexagon outline size=level turn=spin turnSpeed:spinSpeed', 'with the options that were asked for');
    var ring = D.layers[1];
    same([ring.knobs.filter(function (k) { return k.name === 'size'; })[0].value, ring.knobs.filter(function (k) { return k.name === 'colour'; })[0].value], [0.3, [1, 0.5, 0]], 'and the values');
    same(two.config.uniforms.map(function (u) { return u.name; }), ['mainColor', 'spinSpeed', 'audioReact'], 'the suit sliders the file needs');
    same(uniformNamed(two.config, 'spinSpeed').value, 0.25, 'a number that starts as a suit slider hands its value over');
    same(two.config.resources, [{ name: 'iChannel0', type: 'audio' }], 'and the sound it listens to');
    check(two.text.indexOf('const float AUDIO_TOP_HZ = 9000.0;') > 0, 'AUDIO_TOP_HZ is the number of the suit');
    same(refusal(function () { doc.newDocument({ layers: [{ kind: 'blob' }] }); }), 'kind', 'a kind nobody knows is refused');
});

group('starters: each one is a valid tool-made file', function () {
    same(starters.list.map(function (s) { return s.id; }), ['blank', 'hexBeacon', 'soundRing', 'honeycomb', 'radar', 'hearts', 'comet'], 'the starters, in the order the page shows them');
    var keys = {};
    starters.list.forEach(function (s) {
        var built = BUILT[s.id];
        var what = s.id;
        same(Object.keys(s).sort(), ['build', 'emoji', 'hint', 'id', 'name'], what + ': what a starter is made of');
        check(cleanWords(s.name) && cleanWords(s.hint) && /[.!?]$/.test(s.hint), what + ': a name and a hint a person can read');
        same([s.name, s.hint], [SM.t('starters.' + s.id + '.name'), SM.t('starters.' + s.id + '.hint')], what + ': both come from the strings');
        check(typeof s.emoji === 'string' && s.emoji.length > 0 && s.emoji.length <= 4 && !/[\x00-\x7f]/.test(s.emoji), what + ': an emoji');
        same(Object.keys(built), ['text', 'animation'], what + ': build gives a text and a config entry');
        var a = built.animation;
        animationShape(what, a);
        check(/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/.test(a.key) && !own(keys, a.key), what + ': a key for config.yaml that no other starter has, ' + a.key);
        keys[a.key] = true;
        same([a.name, a.emoji, a.type, a.leftShader, a.rightShader, a.renderScale, a.transitionShader],
            [s.name, s.emoji, 'base', a.key + '.glsl', a.key + '.glsl', 1, undefined], what + ': the config entry of a new animation');
        var D = checkFile('starter ' + what, built.text, a);
        same(D.title, s.name, what + ': the title comment is the name');
        check(D.layers.every(function (l) { return l.managed && !l.off; }), what + ': every layer is the tool\'s own and switched on');
        check(s.id === 'blank' ? D.layers.length === 0 : D.layers.length >= 2 && D.layers.length <= 4, what + ': 2 to 4 layers, ' + D.layers.length);
        var table = SM.strings.tables.en;
        var words = Object.keys(table).filter(function (k) {
            return k.indexOf('starters.' + s.id + '.') === 0 && !/\.(name|hint)$/.test(k);
        }).map(function (k) { return table[k]; });
        same(D.layers.map(function (l) { return l.name; }).sort(), words.slice().sort(), what + ': the names of its layers come from the strings');
        D.layers.forEach(function (l) {
            check(cleanWords(l.note), what + ': the layer ' + l.name + ' says what it is');
        });
        same(doc.lint(built.text, a).filter(function (i) { return i.level !== 'info'; }), [], what + ': nothing to warn about');
        same(doc.lint(built.text, a).map(function (i) { return i.code; }), D.usesFeedback ? ['feedbackCost'] : [], what + ': and nothing to say at all, but for the cost of trails');

        // building twice gives the same, in new objects
        var again = s.build({});
        check(again.text === built.text && again.animation !== built.animation, what + ': every build is a new one');
        same(again.animation, a, what + ': and they are equal');
        same(s.build().text, built.text, what + ': build works without options');
        var loud = s.build({ audioTopHz: 8000 });
        sameText(loud.text, built.text.replace('AUDIO_TOP_HZ = 6000.0;', 'AUDIO_TOP_HZ = 8000.0;'), what + ': the number of the suit only changes AUDIO_TOP_HZ');
        same(loud.animation, a, what + ': and nothing in the config entry');
        compileLater('starter ' + what + ' at 8000 Hz', loud.text);
    });

    // what each one is made of, first layer first
    function layersOf(id) {
        return doc.parse(BUILT[id].text).layers.map(function (l) { return l.name + ' = ' + blocks.printSpecLine(l.spec).replace('// @layer ', ''); });
    }
    same(layersOf('hexBeacon'), [
        'ring = hexagon outline glow turn=spin colour:mainColor turnSpeed:spinSpeed',
        'core = hexagon filled glow size=bass+beat colour:accentColor',
        'shockwave = shockwave hex flash colour:mainColor'
    ], 'Hex beacon: a ring that keeps turning, a core on bass and beat, a shockwave');
    same(layersOf('soundRing'), ['bars = spectrum mirror colour:mainColor', 'pulse = circle outline glow size=bass+beat colour:accentColor'],
        'Sound ring: the spectrum and a circle that pulses');
    same(layersOf('honeycomb'), ['comb = hexgrid lines cells twinkle colour:mainColor', 'window = hexagon filled cut', 'centre = hexagon outline glow bright=beat colour:accentColor'],
        'Honeycomb: the grid and a hexagon in its middle');
    same(layersOf('radar'), ['rings = rings glow colour:mainColor', 'beam = sweep glow colour:mainColor', 'arc = arc glow turn=spin colour:accentColor'],
        'Radar: rings, the sweep and an arc');
    same(layersOf('hearts'), ['small hearts = heart filled glow around size=beat orbit=spin colour:accentColor', 'heart = heart filled glow size=beat+kick colour:mainColor'],
        'Hearts: hearts around one that beats and jumps when booped');
    same(layersOf('comet'), ['sparks = sparks colour:accentColor', 'stars = star filled glow around turn=spin orbit=spin colour:mainColor', 'trails = trails'],
        'Comet: trails, sparks and stars');
    same(uniformNamed(BUILT.hexBeacon.animation, 'spinSpeed'), {
        name: 'spinSpeed', perFin: true,
        left: { type: 'float', value: 0.05, min: -0.5, max: 0.5, step: 0.01 },
        right: { type: 'float', value: -0.05, min: -0.5, max: 0.5, step: 0.01 }
    }, 'the ring of Hex beacon turns the other way on the other fin');
    same(BUILT.hexBeacon.animation.uniforms.map(function (u) { return u.name; }), ['mainColor', 'spinSpeed', 'accentColor', 'bpm', 'audioReact'],
        'the suit sliders come in the order the layers ask for them');
    check(doc.parse(BUILT.comet.text).usesFeedback && !doc.parse(BUILT.radar.text).usesFeedback, 'Comet reads the last frame, Radar does not');
});

// ---- adding and taking out

group('addLayer and removeLayer: every kind on the blank file', function () {
    var text = BLANK.text;
    var animation = BLANK.animation;
    var kinds = Object.keys(blocks.kinds);
    var names = [];
    kinds.forEach(function (kind) {
        var before = text;
        var got = doc.addLayer(text, frozen(animation), kind);
        same(Object.keys(got), ['text', 'animation', 'name'], kind + ': addLayer gives a text, a config entry and the name');
        same(got.name, blocks.kinds[kind].label.toLowerCase(), kind + ': a new layer is called after its kind');
        var D = checkFile('the blank file plus ' + names.concat([kind]).join(', '), got.text, got.animation);
        var layer = D.layers[D.layers.length - 1];
        same([layer.name, layer.kind, layer.managed, layer.off], [got.name, kind, true, false], kind + ': it is on top, managed and on');
        same(layer.spec, kind === 'picture' ? Object.assign(blocks.defaultSpec(kind), { binds: { image: 'uPicture' } }) : blocks.defaultSpec(kind), kind + ': with the options a new one has');
        same(layer.note, blocks.kinds[kind].describe(layer.spec), kind + ': its note says what it is');
        layer.knobs.forEach(function (k) {
            var known = blocks.allKnobs(layer.spec).filter(function (x) { return x.name === k.name; })[0];
            same(k.value, known.def, kind + ': the number ' + k.name + ' starts at its default');
        });
        untouched(kind + ' added', before, got.text, []);
        animationShape('with ' + kind, got.animation);
        text = got.text;
        animation = got.animation;
        names.push(got.name);
    });
    same(layerNames(text), names, 'the layers stand in the order they were added');
    sameText(text, EVERYTHING.text, 'and it is the file the other groups use');
    same(animation.resources, [{ name: 'iChannel0', type: 'audio' }, { name: 'uPicture', type: 'image', file: '' }], 'the sound and the picture are resources');
    same(animation.uniforms.map(function (u) { return u.name; }), ['mainColor', 'audioReact'], 'two suit sliders are all it takes');

    // take them out in another order
    var roll = dice(99);
    var order = names.slice();
    for (var i = order.length - 1; i > 0; i--) {
        var k = Math.floor(roll() * (i + 1));
        var keep = order[i]; order[i] = order[k]; order[k] = keep;
    }
    order.forEach(function (name, n) {
        var before = text;
        var got = doc.removeLayer(text, frozen(animation), name);
        same(Object.keys(got), ['text', 'animation'], name + ': removeLayer gives a text and a config entry');
        check(layerNames(got.text).indexOf(name) < 0 && layerNames(got.text).length === names.length - n - 1, name + ': it is gone and the others are there');
        untouched(name + ' taken out', before, got.text, [name]);
        checkFile('every kind, ' + (n + 1) + ' taken out', got.text, got.animation);
        text = got.text;
        animation = got.animation;
    });
    sameText(text, BLANK.text, 'with every layer gone the file is the blank file again');
    same(animation, BLANK.animation, 'and so is its config entry');
});

group('addLayer: where it goes and what it is called', function () {
    var hex = BUILT.hexBeacon;
    var top = doc.addLayer(hex.text, hex.animation, 'circle');
    same(layerNames(top.text), ['ring', 'core', 'shockwave', 'circle'], 'without a place it goes on top');
    var above = doc.addLayer(hex.text, hex.animation, 'circle', { after: 'ring' });
    same(layerNames(above.text), ['ring', 'circle', 'core', 'shockwave'], 'after a layer it goes right above that one');
    var bottom = doc.addLayer(hex.text, hex.animation, 'circle', { after: null });
    same(layerNames(bottom.text), ['circle', 'ring', 'core', 'shockwave'], 'after null it goes to the bottom');
    same(layerNames(doc.addLayer(hex.text, hex.animation, 'circle', { after: '' }).text), ['circle', 'ring', 'core', 'shockwave'], 'after an empty name too');
    same(refusal(function () { doc.addLayer(hex.text, hex.animation, 'circle', { after: 'nobody' }); }), 'noLayer', 'after a layer that is not there it is refused');
    [top, above, bottom].forEach(function (got, i) {
        checkFile('a circle added in place ' + i, got.text, got.animation);
        untouched('a circle added in place ' + i, hex.text, got.text, []);
        check(!/\n\n\n/.test(got.text), 'one empty line on each side of the new layer, never two');
        sameText(doc.removeLayer(got.text, got.animation, 'circle').text, hex.text, 'taking it out again gives the file back');
    });

    // names
    same(doc.addLayer(hex.text, hex.animation, 'hexagon', { name: 'Ring' }).name, 'Ring 2', 'a name that is taken gets a number, whatever its case');
    var second = doc.addLayer(top.text, top.animation, 'circle');
    same(second.name, 'circle 2', 'the second new circle');
    same(doc.addLayer(second.text, second.animation, 'circle').name, 'circle 3', 'and the third');
    same(doc.addLayer(hex.text, hex.animation, 'circle', { name: '  my   big  dot ' }).name, 'my big dot', 'a name is tidied');
    same(doc.addLayer(hex.text, hex.animation, 'circle', { name: 'Finish' }).name, 'Finish 2', 'the name of a section gets a number too');
    same(doc.addLayer(hex.text, hex.animation, 'circle', { name: '3 dots: red & blue!' }).name, 'dots red blue', 'signs and a number in front are taken out');
    same(doc.addLayer(hex.text, hex.animation, 'circle', { name: '!!!' }).name, 'layer', 'a name with nothing left in it becomes "layer"');
    same(refusal(function () { doc.addLayer(hex.text, hex.animation, 'blob'); }), 'kind', 'a kind nobody knows is refused');
    same(refusal(function () { doc.addLayer(PLASMA, emptyAnimation(), 'circle'); }), 'format', 'a file the tool did not make takes no layers');

    // a second picture gets a sampler of its own
    var one = doc.addLayer(BLANK.text, BLANK.animation, 'picture');
    var both = doc.addLayer(one.text, one.animation, 'picture');
    same([layerNamed(both.text, 'picture').spec.binds.image, layerNamed(both.text, 'picture 2').spec.binds.image], ['uPicture', 'uPicture2'], 'every new picture has its own sampler');
    same(both.animation.resources, [{ name: 'uPicture', type: 'image', file: '' }, { name: 'uPicture2', type: 'image', file: '' }], 'and its own resource');
    checkFile('two pictures', both.text, both.animation);
    var less = doc.removeLayer(both.text, both.animation, 'picture');
    same(less.animation.resources, [{ name: 'uPicture2', type: 'image', file: '' }], 'a picture that goes takes its resource along');
    check(less.text.indexOf('uPicture;') < 0 && less.text.indexOf('uniform sampler2D uPicture2;') > 0, 'and its line');
    var withFile = copyOf(both.animation);
    withFile.resources[0].file = 'logo.png';
    same(doc.removeLayer(both.text, withFile, 'picture 2').animation.resources, [{ name: 'uPicture', type: 'image', file: 'logo.png' }], 'the other one keeps its file');

    // options and values
    var custom = doc.addLayer(hex.text, hex.animation, 'star', {
        name: 'spinner', spec: { flags: ['outline'], follows: { turn: ['spin'] }, binds: { turnSpeed: 'starSpin', colour: 'accentColor' } },
        values: { size: 0.12, points: 7, turnSpeed: -0.4 }
    });
    var star = layerNamed(custom.text, 'spinner');
    same(blocks.printSpecLine(star.spec), '// @layer star outline turn=spin colour:accentColor turnSpeed:starSpin', 'a layer can start with its own options');
    same([star.knobs.filter(function (k) { return k.name === 'size'; })[0].value, star.knobs.filter(function (k) { return k.name === 'points'; })[0].value], [0.12, 7], 'and its own values');
    same(uniformNamed(custom.animation, 'starSpin').value, -0.4, 'the value of a number that is a suit slider goes to the config entry');
    check(/uniform float starSpinPhase; +\/\/ starSpin added up over time by the engine/.test(custom.text) && custom.text.indexOf('TAU * (turn + starSpinPhase)') > 0,
        'and its running total is declared and used');
    checkFile('a star with its own slider', custom.text, custom.animation);
    var gone = doc.removeLayer(custom.text, custom.animation, 'spinner');
    sameText(gone.text, hex.text, 'taking it out takes its suit slider out of the file');
    same(gone.animation, hex.animation, 'and out of the config entry');
});

// ---- every edit on every layer of every starter

function knobNamed(layer, name) {
    return layer.knobs.filter(function (k) { return k.name === name; })[0];
}

// another value for a number of a layer, inside its range
function otherValue(k) {
    var m = k.meta;
    if (k.type === 'bool') { return !k.value; }
    if (k.type === 'int') { return k.value + 1 <= m.max ? k.value + 1 : k.value - 1; }
    if (k.type === 'float') {
        var v = Number(util.fmt(m.min + (m.max - m.min) * 0.37));
        return Math.abs(v - k.value) < 1e-3 ? Number(util.fmt(m.min + (m.max - m.min) * 0.61)) : v;
    }
    return k.type === 'vec2' ? [k.value[0] === 0.11 ? 0.12 : 0.11, -0.07] : [k.value[0] === 0.3 ? 0.35 : 0.3, 0.6, 0.9];
}

function sortedByName(list) {
    return copyOf(list).sort(function (x, y) { return x.name < y.name ? -1 : (x.name > y.name ? 1 : 0); });
}

function everyEdit(id, built, name) {
    var text = built.text;
    var animation = frozen(built.animation);
    var what = id + ' / ' + name;
    var D = doc.parse(text);
    var layer = layerNamed(text, name);
    var others = D.layers.map(function (l) { return l.name; }).filter(function (n) { return n !== name; });
    var count = text.split('\n').length;

    same(doc.layerText(text, name), layer.text, what + ': layerText');

    // one number
    layer.knobs.forEach(function (k) {
        var v = otherValue(k);
        var out = doc.setKnob(text, name, k.name, v);
        var literal = blocks.formatValue(k.type, v);
        check(out === text.slice(0, k.start) + literal + text.slice(k.end), what + ': setKnob ' + k.name + ' changes more than the number');
        var after = layerNamed(out, name);
        same(knobNamed(after, k.name).value, v, what + ': setKnob ' + k.name + ' is read back');
        check(after.managed, what + ': the layer is still the tool\'s own after setKnob ' + k.name);
        untouched(what + ' setKnob ' + k.name, text, out, [name]);
        compileLater(what + ' with ' + k.name + ' = ' + literal, out);
        sameText(doc.setKnob(out, name, k.name, k.value), text, what + ': setting ' + k.name + ' back gives the file back');
    });
    same(refusal(function () { doc.setKnob(text, name, 'nothingLikeIt', 1); }), 'noKnob', what + ': a number the layer does not have is refused');

    // the background
    var bg = doc.setBackground(text, [0.2, 0.1, 0.05]);
    same(doc.parse(bg).background.rgb, [0.2, 0.1, 0.05], what + ': setBackground');
    untouched(what + ' setBackground', text, bg, []);
    check(bg.split('\n').length === count, what + ': setBackground keeps the lines');

    // its name
    var renamed = doc.renameLayer(text, name, 'Other name 2', 'what it does now');
    var now = layerNamed(renamed, 'Other name 2');
    check(!!now && now.note === 'what it does now' && now.managed && now.index === layer.index, what + ': renameLayer gives the name and the note');
    same(now.text.split('\n').slice(1), layer.text.split('\n').slice(1), what + ': renameLayer changes the first line only');
    untouched(what + ' renameLayer', text, renamed, [name]);
    sameText(doc.renameLayer(renamed, 'Other name 2', name, layer.note), text, what + ': renaming back gives the file back');
    same(layerNamed(doc.renameLayer(text, name, 'Other name 2'), 'Other name 2').note, layer.note, what + ': without a note the note stays');
    same(layerNamed(doc.renameLayer(text, name, 'Other name 2', ''), 'Other name 2').note, '', what + ': an empty note takes it away');
    compileLater(what + ' renamed', renamed);

    // off and on
    var off = doc.setOff(text, name, true);
    var dark = layerNamed(off, name);
    same([dark.off, dark.spec.off, dark.managed], [true, true, true], what + ': setOff switches it off and it stays the tool\'s own');
    check(/^ {4}if \(false\) \{$/m.test(dark.text) && / off$/.test(dark.text.split('\n')[1]), what + ': the block and the @layer line both say so');
    untouched(what + ' setOff', text, off, [name]);
    check(off.split('\n').length === count, what + ': setOff keeps the lines');
    checkFile(what + ' switched off', off, animation);
    sameText(doc.setOff(off, name, true), off, what + ': switching off twice changes nothing');
    sameText(doc.setOff(off, name, false), text, what + ': switching on gives the file back');
    sameText(doc.setOff(text, name, false), text, what + ': switching on what is on changes nothing');

    // its place
    D.layers.forEach(function (other, to) {
        var moved = doc.moveLayer(text, name, to);
        var expected = others.slice();
        expected.splice(to, 0, name);
        same(layerNames(moved), expected, what + ': moveLayer to ' + to);
        untouched(what + ' moveLayer to ' + to, text, moved, []);
        check(moved.length === text.length && moved.split('\n').length === count, what + ': moveLayer to ' + to + ' keeps the size of the file');
        sameText(doc.moveLayer(moved, name, layer.index), text, what + ': moving back from ' + to + ' gives the file back');
        if (to !== layer.index) { checkFile(what + ' moved to ' + to, moved, animation); } else { check(moved === text, what + ': moving to where it is changes nothing'); }
    });
    same(layerNames(doc.moveLayer(text, name, 99)).pop(), name, what + ': a place past the end is the top');
    same(layerNames(doc.moveLayer(text, name, -3))[0], name, what + ': a place before the start is the bottom');

    // a copy
    var copy = doc.duplicateLayer(text, animation, name);
    same(Object.keys(copy), ['text', 'animation', 'name'], what + ': duplicateLayer gives a text, a config entry and the name');
    var twin = layerNamed(copy.text, copy.name);
    check(/ 2$/.test(copy.name) && twin.index === layer.index + 1 && twin.managed, what + ': the copy sits right above and is called ' + copy.name);
    same([twin.note, twin.text.split('\n').slice(1)], [layer.note, layer.text.split('\n').slice(1)], what + ': it is the same but for its name');
    same(copy.animation, built.animation, what + ': a copy shares the suit sliders, the config entry stays');
    untouched(what + ' duplicateLayer', text, copy.text, []);
    checkFile(what + ' duplicated', copy.text, copy.animation);
    var uncopied = doc.removeLayer(copy.text, copy.animation, copy.name);
    sameText(uncopied.text, text, what + ': taking the copy out gives the file back');
    same(uncopied.animation, built.animation, what + ': and the config entry');

    // its options
    var again = doc.setSpec(text, animation, name, layer.spec);
    sameText(again.text, text, what + ': setSpec with the options it has changes nothing');
    same(again.animation, built.animation, what + ': nor the config entry');
    var kind = blocks.kinds[layer.kind];
    var variants = [];
    kind.flags.forEach(function (flag) {
        var flipped = blocks.setFlag(layer.spec, flag.id, layer.spec.flags.indexOf(flag.id) < 0);
        if (blocks.printSpecLine(flipped) !== blocks.printSpecLine(layer.spec)) { variants.push({ what: 'flag ' + flag.id, spec: flipped }); }
    });
    if (Object.keys(layer.spec.follows).length) {
        variants.push({ what: 'follows nothing', spec: Object.assign(copyOf(layer.spec), { follows: {} }) });
    }
    blocks.paramList(layer.spec).forEach(function (p, i) {
        var driver = p.drivers[(i * 3 + layer.index) % p.drivers.length];
        var follows = copyOf(layer.spec.follows);
        follows[p.id] = [driver];
        variants.push({ what: p.id + ' follows ' + driver, spec: Object.assign(copyOf(layer.spec), { follows: follows }) });
    });
    variants.forEach(function (v) {
        var got = doc.setSpec(text, animation, name, v.spec);
        var after = layerNamed(got.text, name);
        var tag = what + ' setSpec ' + v.what;
        check(!!after && after.managed && after.index === layer.index, tag + ': the layer is printed again and is the tool\'s own');
        if (!after) { return; }
        same(blocks.printSpecLine(after.spec), blocks.printSpecLine(blocks.cleanSpec(v.spec)), tag + ': with the options that were asked for');
        after.knobs.forEach(function (k) {
            var was = knobNamed(layer, k.name);
            if (was) { same(k.literal, was.literal, tag + ': the number ' + k.name + ' keeps its value'); }
        });
        untouched(tag, text, got.text, [name]);
        checkFile(tag, got.text, got.animation);
        animationShape(tag, Object.assign(emptyAnimation(), { uniforms: got.animation.uniforms, resources: got.animation.resources }));
        // and back
        var back = doc.setSpec(got.text, got.animation, name, layer.spec);
        same(layerNamed(back.text, name).text.split('\n').slice(1, 3), layer.text.split('\n').slice(1, 3), tag + ': the old options come back');
        compileLater(tag + ' and back', back.text);
    });

    // changed by hand, and back to the tool's version
    var lines = layer.text.split('\n');
    var mine = lines.slice(0, -1).concat(['        col = clamp(col, 0.0, 4.0);   // a line of mine', lines[lines.length - 1]]).join('\n');
    var same1 = doc.replaceLayer(text, animation, name, layer.text);
    sameText(same1.text, text, what + ': replaceLayer with its own text changes nothing');
    var hand = doc.replaceLayer(text, animation, name, '\n\n' + mine + '\n\n');
    var written = layerNamed(hand.text, name);
    same([written.managed, written.kind, written.text], [false, layer.kind, mine], what + ': replaceLayer with changed code makes it hand written');
    same(written.knobs.map(function (k) { return [k.name, k.literal]; }), layer.knobs.map(function (k) { return [k.name, k.literal]; }), what + ': it keeps its numbers');
    same(hand.animation, built.animation, what + ': and its suit sliders');
    untouched(what + ' replaceLayer', text, hand.text, [name]);
    checkFile(what + ' hand written', hand.text, hand.animation);
    same(refusal(function () { doc.setSpec(hand.text, hand.animation, name, layer.spec); }), 'handWritten', what + ': a hand written layer takes no options');
    var reset = doc.resetLayer(hand.text, hand.animation, name);
    sameText(reset.text, text, what + ': resetLayer gives the tool\'s version back');
    same(reset.animation, built.animation, what + ': and the config entry is as it was');
    sameText(doc.resetLayer(text, animation, name).text, text, what + ': resetLayer on the tool\'s own layer changes nothing');
    if (layer.knobs.length) {
        var k0 = layer.knobs[0];
        var tuned = doc.setKnob(hand.text, name, k0.name, otherValue(k0));
        same(knobNamed(layerNamed(doc.resetLayer(tuned, hand.animation, name).text, name), k0.name).value, otherValue(k0), what + ': resetLayer keeps the numbers as they stand');
    }

    // a number becomes a suit slider, and comes back
    layer.knobs.forEach(function (k) {
        var tag = what + ' bindKnob ' + k.name;
        if (k.type === 'bool') {
            same(refusal(function () { doc.bindKnob(text, animation, name, k.name); }), 'cantBind', tag + ': a switch can not be a suit slider');
            return;
        }
        var got = doc.bindKnob(text, animation, name, k.name);
        same(Object.keys(got), ['text', 'animation', 'uniform'], tag + ': gives a text, a config entry and the name of the slider');
        check(util.isIdent(got.uniform) && !blocks.bindNameProblem(got.uniform), tag + ': a name the suit can use, ' + got.uniform);
        var after = layerNamed(got.text, name);
        if (layer.kind === 'code') {
            // a code layer has no words to say it with, so it is hand written from here on
            check(!after.managed && !knobNamed(after, k.name) && after.text.indexOf(got.uniform) > 0, tag + ': the number left the block and the code reads the suit slider');
            same(uniformNamed(got.animation, got.uniform).value, k.value, tag + ': which has its value');
            untouched(tag, text, got.text, [name]);
            checkFile(tag, got.text, got.animation);
            same(refusal(function () { doc.unbindKnob(got.text, got.animation, name, k.name); }), 'handWritten', tag + ': and it does not come back by itself');
            return;
        }
        check(after.managed && !knobNamed(after, k.name) && after.spec.binds[k.name] === got.uniform, tag + ': the number left the block and the @layer line says where it went');
        var entry = uniformNamed(got.animation, got.uniform);
        check(!!entry && entry.perFin === false && entry.type === k.type, tag + ': the config entry has a slider of its type');
        if (entry) {
            same(entry.value, k.value, tag + ': with its value');
            sliderShape(tag, entry);
        }
        var decl = doc.parse(got.text).uniforms.filter(function (u) { return u.name === got.uniform; })[0];
        check(!!decl && decl.type === k.type, tag + ': the file declares it');
        if (k.meta.rate) {
            check(after.text.indexOf(got.uniform + 'Phase') > 0 && after.text.indexOf('(' + k.name + ' * iTime)') < 0, tag + ': the code reads the running total');
            check(new RegExp('\\nuniform float ' + got.uniform + 'Phase; +// ' + got.uniform + ' added up over time by the engine\\n').test(got.text), tag + ': which is declared');
            check(layer.text.indexOf('(' + k.name + ' * iTime)') > 0, tag + ': where the number times the time was');
        } else {
            check(got.text.indexOf(got.uniform + 'Phase') < 0, tag + ': no running total for a number that does not multiply the time');
        }
        untouched(tag, text, got.text, [name]);
        checkFile(tag, got.text, got.animation);
        var back = doc.unbindKnob(got.text, got.animation, name, k.name);
        sameText(back.text, text, tag + ': unbindKnob gives the file back');
        same(back.animation, built.animation, tag + ': and the config entry');
    });

    // a number that is a suit slider from the start
    blocks.allKnobs(layer.spec).forEach(function (k) {
        if (k.bound === undefined || k.type === 'sampler2D') { return; }
        var tag = what + ' unbindKnob ' + k.name;
        var was = uniformNamed(built.animation, k.bound);
        var got = doc.unbindKnob(text, animation, name, k.name);
        var after = layerNamed(got.text, name);
        var number = knobNamed(after, k.name);
        check(after.managed && !!number && !own(after.spec.binds, k.name), tag + ': the number is back in the block');
        if (number) { same(number.value, was.perFin ? was.left.value : was.value, tag + ': with the value the suit slider had'); }
        if (k.rate) { check(after.text.indexOf('(' + k.name + ' * iTime)') > 0 && after.text.indexOf(k.bound + 'Phase') < 0, tag + ': the plain form is back'); }
        untouched(tag, text, got.text, [name]);
        checkFile(tag, got.text, got.animation);
        var back = doc.bindKnob(got.text, got.animation, name, k.name, { uniform: k.bound });
        same(back.uniform, k.bound, tag + ': binding to the same suit slider again');
        same(layerNamed(back.text, name).text, layer.text, tag + ': gives the layer back');
        checkFile(tag + ' and back', back.text, back.animation);
        same(sortedByName(back.animation.uniforms).map(function (u) { return u.name; }), sortedByName(built.animation.uniforms).map(function (u) { return u.name; }),
            tag + ': and the same suit sliders');
        same(refusal(function () { doc.unbindKnob(got.text, got.animation, name, k.name); }), 'notBound', tag + ': what is not a suit slider can not stop being one');
    });

    // out
    var gone = doc.removeLayer(text, animation, name);
    same(layerNames(gone.text), others, what + ': removeLayer');
    untouched(what + ' removeLayer', text, gone.text, [name]);
    checkFile(what + ' taken out', gone.text, gone.animation);
    sameText(doc.replaceLayer(text, animation, name, '  \n').text, gone.text, what + ': replaceLayer with nothing takes the layer out');
}

starters.list.forEach(function (s) {
    if (s.id === 'blank') { return; }
    group('edits: every one on every layer of ' + s.name, function () {
        layerNames(BUILT[s.id].text).forEach(function (name) { everyEdit(s.id, BUILT[s.id], name); });
    });
});

group('edits: every one on a new layer of every kind', function () {
    Object.keys(blocks.kinds).forEach(function (kind) {
        var made = doc.newDocument({ title: 'One ' + kind, layers: [{ kind: 'circle', name: 'under' }, { kind: kind, name: 'the one' }, { kind: 'star', name: 'over' }] });
        var built = { text: made.text, animation: Object.assign(emptyAnimation(), made.config) };
        everyEdit(kind, built, 'the one');
    });
});

// ---- the edits one by one, on files that are not as tidy

// the columns the comments behind the numbers of a layer start in
function commentColumnsOf(layerText) {
    var columns = {};
    layerText.split('\n').forEach(function (l) { if (/^\s*const .*;\s+\/\//.test(l)) { columns[l.indexOf('//')] = true; } });
    return Object.keys(columns);
}

// the lines of a file that belong to no layer and are not empty
function skeleton(text) {
    var inLayer = {};
    doc.parse(text).layers.forEach(function (l) {
        for (var n = l.line; n <= l.endLine; n++) { inLayer[n] = true; }
    });
    return text.split('\n').filter(function (line, i) { return !inLayer[i + 1] && line.trim() !== ''; });
}

group('moveLayer, duplicateLayer, setOff: code between the layers stays where it is', function () {
    var a = doc.settle(LIGHTHOUSE, emptyAnimation()).animation;
    var first = doc.moveLayer(LIGHTHOUSE, 'beam', 0);
    same(layerNames(first), ['beam', 'lamp'], 'the top layer goes to the bottom');
    same(skeleton(first), skeleton(LIGHTHOUSE), 'and every line that is no layer is where it was');
    untouched('beam moved down', LIGHTHOUSE, first, []);
    check(first.indexOf('    }\n\n    col *= 0.9;   // loose code between two layers\n\n    // ---- note without a block') > 0, 'the loose line is still behind the layer it followed');
    checkFile('the hand edited file with its layers swapped', first, a);
    var last = doc.moveLayer(LIGHTHOUSE, 'lamp', 1);
    same(layerNames(last), ['beam', 'lamp'], 'the bottom layer goes to the top');
    same(skeleton(last), skeleton(LIGHTHOUSE), 'again nothing else moves');
    check(last.indexOf('vec3 col = vec3(0.02, 0.0, 0.05);\n\n    col *= 0.9;   // loose code between two layers\n\n    // ---- beam') > 0, 'the loose line stays in front of the layer it was in front of');
    checkFile('the hand edited file with its bottom layer on top', last, a);
    same(refusal(function () { doc.moveLayer(LIGHTHOUSE, 'nobody', 0); }), 'noLayer', 'a layer that is not there can not move');
    same(refusal(function () { doc.moveLayer(PLASMA, 'lamp', 0); }), 'format', 'and a file the tool did not make has no layers to move');
    sameText(doc.moveLayer(LIGHTHOUSE, 'lamp', 'first'), LIGHTHOUSE, 'a place that is no number is place 0');

    var copy = doc.duplicateLayer(LIGHTHOUSE, a, 'lamp');
    same([copy.name, layerNames(copy.text)], ['lamp 2', ['lamp', 'lamp 2', 'beam']], 'a hand written layer can be copied too');
    same(layerNamed(copy.text, 'lamp 2').text.split('\n').slice(1), layerNamed(LIGHTHOUSE, 'lamp').text.split('\n').slice(1), 'the copy has the same code');
    same(skeleton(copy.text), skeleton(LIGHTHOUSE), 'and nothing else moves');
    checkFile('the hand edited file with a copy', copy.text, copy.animation);
    var third = doc.duplicateLayer(copy.text, copy.animation, 'lamp 2');
    same([third.name, layerNames(third.text)], ['lamp 3', ['lamp', 'lamp 2', 'lamp 3', 'beam']], 'the copy of a copy counts on');
    same(doc.duplicateLayer(copy.text, copy.animation, 'lamp').name, 'lamp 3', 'and so does a second copy of the first');

    var dark = doc.setOff(LIGHTHOUSE, 'LAMP', true);
    same([layerNamed(dark, 'lamp').off, layerNamed(dark, 'lamp').text.split('\n')[1]], [true, '    if (false) {'], 'a layer without an @layer line is switched off by its block alone');
    sameText(doc.setOff(dark, 'lamp', false), LIGHTHOUSE, 'and on again');
    checkFile('the hand edited file with its lamp off', dark, a);
    var lit = doc.setOff(LIGHTHOUSE, 'beam', false);
    same([layerNamed(lit, 'beam').off, layerNamed(lit, 'beam').text.split('\n').slice(1, 3)], [false, ['    // @layer nonsense words here', '    {']], 'a layer that was off is switched on');
    checkFile('the hand edited file with its beam on', lit, a);
    var spaced = LIGHTHOUSE.replace('    if (false) {\n', '    if( false ){   // off for now\n');
    same(layerNamed(spaced, 'beam').off, true, 'other spacing in "if (false) {" is read');
    check(doc.setOff(spaced, 'beam', false).indexOf('    {   // off for now\n') > 0, 'and switched on with its comment kept');
    same(refusal(function () { doc.setOff(LIGHTHOUSE, 'nobody', true); }), 'noLayer', 'a layer that is not there can not be switched');
});

group('renameLayer: a name that is taken is refused', function () {
    var hex = BUILT.hexBeacon.text;
    function why(name, newName) {
        try { doc.renameLayer(hex, name, newName); } catch (e) { return [e.code, e.message]; }
        return ['', ''];
    }
    same(why('core', 'ring'), ['taken', SM.t('doc.name.taken', { name: 'ring' })], 'the name of another layer');
    check(why('core', 'ring')[1].indexOf('"ring"') >= 0 && cleanWords(why('core', 'ring')[1]), 'the error says which name, in words a person can read');
    same(why('core', 'RING')[0], 'taken', 'in any case');
    same(why('core', '  Shockwave  ')[0], 'taken', 'and with spaces around it');
    ['kit', 'Finish', 'background', 'SIGNALS', 'suit sliders', 'inputs from the suit'].forEach(function (name) {
        same(why('core', name)[0], 'reserved', 'the name of a section: ' + name);
    });
    same([why('core', '')[0], why('core', '   ')[0], why('core', null)[0]], ['empty', 'empty', 'empty'], 'no name at all');
    ['2 fast', 'a:b', 'what?', 'my_layer', 'caf\u00e9', 'x // y', '---- x'].forEach(function (name) {
        same(why('core', name)[0], 'shape', 'a name with more than letters, digits and spaces: ' + name);
    });
    same(why('nobody', 'x')[0], 'noLayer', 'a layer that is not there can not be renamed');
    ['taken', 'reserved', 'empty', 'shape'].forEach(function (code) {
        check(cleanWords(SM.t('doc.name.' + code, { name: 'x' })) && SM.t('doc.name.' + code) !== 'doc.name.' + code, 'the refusal "' + code + '" has words of its own');
    });

    // what is fine
    same(layerNames(doc.renameLayer(hex, 'core', 'Core')), ['ring', 'Core', 'shockwave'], 'its own name in another case');
    same(layerNames(doc.renameLayer(hex, 'CORE', '  the   heart 2 ')), ['ring', 'the heart 2', 'shockwave'], 'a name is tidied, and the layer is found in any case');
    same(layerNamed(doc.renameLayer(hex, 'core', 'heart', 'beats\n  with the\tmusic'), 'heart').note, 'beats with the music', 'a note is one tidy line');
    sameText(doc.renameLayer(hex, 'core', 'core'), hex, 'the name it has changes nothing');
    var lamp = doc.renameLayer(LIGHTHOUSE, 'lamp', 'lantern');
    same([layerNames(lamp), layerNamed(lamp, 'lantern').note], [['lantern', 'beam'], 'a dot that breathes'], 'a hand written layer is renamed the same way');
    same(skeleton(lamp), skeleton(LIGHTHOUSE), 'and nothing else changes');

    // asking first
    same(doc.nameProblem(hex, 'ring'), { code: 'taken', message: SM.t('doc.name.taken', { name: 'ring' }) }, 'nameProblem says why a name can not be used');
    same(doc.nameProblem(hex, 'Ring', 'ring'), null, 'the layer that is being renamed is not in its own way');
    same(doc.nameProblem(hex, 'Ring', 'core').code, 'taken', 'another one is');
    same([doc.nameProblem(hex, 'halo'), doc.nameProblem(hex, 'kit').code, doc.nameProblem(hex, '').code, doc.nameProblem(hex, 'a-b').code],
        [null, 'reserved', 'empty', 'shape'], 'and the other answers');
    same(doc.nameProblem(PLASMA, 'anything'), null, 'in a file without layers every good name is free');
});

group('resetLayer and replaceLayer: hand written and back', function () {
    var hex = BUILT.hexBeacon;
    // code changed by hand, the options still readable
    var edited = hex.text.replace('float d = outline(sdHexagon(p, size), thickness);', 'float d = outline(sdHexagon(p, size * 1.1), thickness);')
        .replace('const float size = 0.31;', 'const float size = 0.4;');
    same([layerNamed(edited, 'ring').managed, layerNamed(edited, 'ring').kind], [false, 'hexagon'], 'a layer with changed code is hand written and still knows its kind');
    var back = doc.resetLayer(edited, hex.animation, 'ring');
    var ring = layerNamed(back.text, 'ring');
    same([ring.managed, knobNamed(ring, 'size').value], [true, 0.4], 'resetLayer prints it again and keeps the number that was changed');
    check(ring.text.indexOf('size * 1.1') < 0 && blocks.sameCode(ring.text, layerNamed(doc.setKnob(hex.text, 'ring', 'size', 0.4), 'ring').text), 'the code is the tool\'s again');
    same(commentColumnsOf(ring.text).length, 1, 'and the comments behind its numbers stand in one column again');
    untouched('resetLayer', edited, back.text, ['ring']);
    same(back.animation, hex.animation, 'the config entry does not change');

    // the @layer line broken: the kind is known, its words are not
    var broken = hex.text.replace('// @layer hexagon filled glow size=bass+beat colour:accentColor', '// @layer hexagon filled sparkle');
    same([layerNamed(broken, 'core').spec, layerNamed(broken, 'core').kind], [null, 'hexagon'], 'an @layer line with a word the kind does not know');
    var fresh = doc.resetLayer(broken, hex.animation, 'core');
    var core = layerNamed(fresh.text, 'core');
    same([blocks.printSpecLine(core.spec), core.managed], ['// @layer hexagon outline glow colour:mainColor', true], 'resetLayer falls back on the options of a new layer of that kind');
    same(knobNamed(core, 'size').value, 0.07, 'and keeps the numbers that still have a place');
    checkFile('a layer reset to the options of a new one', fresh.text, fresh.animation);

    // off stays off, a note of the person stays, an empty note is written again
    var dark = doc.setOff(edited, 'ring', true);
    var darkBack = layerNamed(doc.resetLayer(dark, hex.animation, 'ring').text, 'ring');
    same([darkBack.off, darkBack.managed], [true, true], 'a layer that is off stays off');
    var noted = doc.renameLayer(edited, 'ring', 'ring', 'my own words');
    same(layerNamed(doc.resetLayer(noted, hex.animation, 'ring').text, 'ring').note, 'my own words', 'a note stays');
    var bare = doc.renameLayer(edited, 'ring', 'ring', '');
    same(layerNamed(doc.resetLayer(bare, hex.animation, 'ring').text, 'ring').note, layerNamed(hex.text, 'ring').note, 'a note that is gone is written again');

    // a layer the tool never knew becomes the starting point of a code layer
    var a = doc.settle(LIGHTHOUSE, emptyAnimation()).animation;
    var lamp = doc.resetLayer(LIGHTHOUSE, a, 'lamp');
    var template = layerNamed(lamp.text, 'lamp');
    same([template.kind, template.managed, template.note, template.text.split('\n')[1]], ['code', true, 'a dot that breathes', '    // @layer code'],
        'resetLayer on a layer without a kind gives the code layer a new one starts with');
    function inMain(text) { var lines = skeleton(text); return lines.slice(lines.indexOf('void main() {')); }
    same(inMain(lamp.text), inMain(LIGHTHOUSE), 'and leaves the rest of main() alone');
    checkFile('a hand written layer reset to the code template', lamp.text, lamp.animation);
    same(uniformNamed(lamp.animation, 'mainColor'), undefined, 'a standard colour only that layer read goes with its code');
    check(!!uniformNamed(lamp.animation, 'glowAmount'), 'a suit slider of the person stays');

    // replaceLayer takes the text as it is and settles the file around it
    var typed = [
        '    // ---- core: typed by hand',
        '    {',
        '        const float reach = 0.2;   // 0.05..0.4 how far it reaches',
        '        float d = sdBox(uv, vec2(reach), 0.01) - 0.01 * mids;',
        '        col += hue(fract(iDate.w / 60.0)) * accentColor * fill(d, aa) * (1.0 + iBoop);',
        '    }'
    ].join('\n');
    var got = doc.replaceLayer(hex.text, frozen(hex.animation), 'core', typed);
    var core2 = layerNamed(got.text, 'core');
    same([core2.managed, core2.kind, core2.note, core2.text], [false, 'code', 'typed by hand', typed], 'the text is in the file as it was typed');
    same(core2.knobs.map(function (k) { return [k.name, k.value, k.meta.min, k.meta.max]; }), [['reach', 0.2, 0.05, 0.4]], 'with its number and the range of its hint');
    ['float sdBox(', 'vec3 hue(', '    float mids = ', 'uniform float iBoop;', 'uniform vec4  iDate;'].forEach(function (piece) {
        check(got.text.indexOf(piece) > 0 && hex.text.indexOf(piece) < 0, 'what the new code reads comes into the file: ' + piece);
    });
    ['    float bass = ', '    float beat = ', '    float beats = ', 'float beatPulse(', 'uniform float bpmPhase;'].forEach(function (piece) {
        check(got.text.indexOf(piece) < 0 && hex.text.indexOf(piece) > 0, 'what only the old code read goes: ' + piece);
    });
    same(uniformNamed(got.animation, 'bpm'), undefined, 'the bpm slider goes with the beat');
    check(!!uniformNamed(got.animation, 'accentColor') && !!uniformNamed(got.animation, 'audioReact'), 'the sliders the new code reads stay');
    untouched('replaceLayer', hex.text, got.text, ['core']);
    checkFile('a layer typed by hand', got.text, got.animation);

    // Windows line ends in what was typed, and a suit slider that is new
    var crlf = doc.replaceLayer(hex.text, hex.animation, 'core', typed.replace(/\n/g, '\r\n').replace('accentColor', 'accentColor * warmth'));
    check(crlf.text.indexOf('\r') < 0, 'typed text takes the line ends of the file');
    same(refusal(function () { doc.replaceLayer(hex.text, hex.animation, 'nobody', typed); }), 'noLayer', 'a layer that is not there can not be replaced');

    // a suit slider that was tuned is not lost while somebody types
    var tuned = copyOf(hex.animation);
    uniformNamed(tuned, 'spinSpeed').left.value = 0.2;
    var half = doc.replaceLayer(hex.text, tuned, 'ring', '    // ---- ring\n    {\n        col += 0.0;\n    }');
    same(uniformNamed(half.animation, 'spinSpeed'), uniformNamed(tuned, 'spinSpeed'), 'replaceLayer leaves a suit slider that lost its reader in the config entry');
    same(doc.lint(half.text, half.animation).filter(function (i) { return i.code === 'unusedSlider'; }).map(function (i) { return i.line; }).length, 1, 'the lint then offers to take it out');
    checkFile('a layer with its code typed away', half.text, half.animation);

    // text without a marker line is no layer any more
    var loose = doc.replaceLayer(hex.text, hex.animation, 'core', '    col *= 0.5;');
    same(layerNames(loose.text), ['ring', 'shockwave'], 'a text without a "// ----" line is loose code');
    check(loose.text.indexOf('\n    col *= 0.5;\n') > 0, 'it stays where the layer was');
    checkFile('a layer replaced by loose code', loose.text, loose.animation);
});

// ---- a number becomes a suit slider

group('bindKnob and unbindKnob: every number of a hexagon layer', function () {
    var made = doc.newDocument({
        title: 'Hex',
        layers: [{ kind: 'hexagon', name: 'big ring', spec: { flags: ['outline', 'glow'], follows: { turn: ['spin'], size: ['sway', 'bass'] }, binds: {} }, values: { size: 0.3, turnSpeed: 0.25 } }]
    });
    var text = made.text;
    var a = Object.assign(emptyAnimation(), made.config);
    var layer = layerNamed(text, 'big ring');
    same(layer.knobs.map(function (k) { return k.name; }),
        ['at', 'size', 'thickness', 'glowSize', 'bright', 'turn', 'colour', 'sizeBass', 'sizeSway', 'sizeSwaySpeed', 'turnSpeed'], 'the numbers of the layer');
    same(layer.knobs.filter(function (k) { return k.meta.rate; }).map(function (k) { return k.name; }), ['sizeSwaySpeed', 'turnSpeed'], 'two of them multiply the time');
    check(layer.text.indexOf('TAU * (turn + (turnSpeed * iTime))') > 0 && layer.text.indexOf('sin(TAU * (sizeSwaySpeed * iTime))') > 0, 'written the plain way');

    var names = {
        at: 'bigRingAt', size: 'bigRingSize', thickness: 'bigRingThickness', glowSize: 'bigRingGlowSize', bright: 'bigRingBright', turn: 'bigRingTurn',
        colour: 'bigRingColour', sizeBass: 'bigRingSizeBass', sizeSway: 'bigRingSizeSway', sizeSwaySpeed: 'bigRingSizeSwaySpeed', turnSpeed: 'bigRingTurnSpeed'
    };
    var types = { at: 'vec2 ', colour: 'vec3 ' };
    layer.knobs.forEach(function (k) {
        var got = doc.bindKnob(text, frozen(a), 'big ring', k.name);
        var u = names[k.name];
        same(got.uniform, u, k.name + ': the suit slider is called after the layer and the number');
        var after = layerNamed(got.text, 'big ring');
        check(after.managed && after.text.indexOf('const ' + k.type + ' ' + k.name + ' ') < 0, k.name + ': its line is gone from the block');
        check(after.text.split('\n')[1].split(' ').indexOf(k.name + ':' + u) > 0, k.name + ': the @layer line says ' + k.name + ':' + u);
        check(got.text.indexOf('\nuniform ' + (types[k.name] || 'float') + ' ' + u + ';\n') > 0, k.name + ': the file declares it with its type, in the tool\'s spacing');
        var known = blocks.allKnobs(layer.spec).filter(function (x) { return x.name === k.name; })[0];
        same(uniformNamed(got.animation, u), { name: u, perFin: false, type: k.type, value: k.value, min: known.min, max: known.max, step: known.step },
            k.name + ': the config entry takes its value and its range');
        if (k.meta.rate) {
            check(after.text.indexOf('(' + k.name + ' * iTime)') < 0 && after.text.indexOf(u + 'Phase') > 0, k.name + ': the Phase form is in the code');
            check(new RegExp('\\nuniform float ' + u + ';\\nuniform float ' + u + 'Phase; +// ' + u + ' added up over time by the engine\\n').test(got.text),
                k.name + ': and the running total is declared right behind the slider');
        } else {
            check(after.text.slice(after.text.indexOf('{')).indexOf(u) > 0 && got.text.indexOf(u + 'Phase') < 0, k.name + ': the code reads the slider by its name');
        }
        checkFile('the hexagon with ' + k.name + ' as a suit slider', got.text, got.animation);
        var back = doc.unbindKnob(got.text, frozen(got.animation), 'big ring', k.name);
        sameText(back.text, text, k.name + ': unbindKnob brings the plain form back, byte for byte');
        same(back.animation, a, k.name + ': and takes the suit slider out of the config entry');
        // the slider was moved on the suit in between
        var moved = copyOf(got.animation);
        var v = otherValue(k);
        uniformNamed(moved, u).value = v;
        same(knobNamed(layerNamed(doc.unbindKnob(got.text, moved, 'big ring', k.name).text, 'big ring'), k.name).value, v, k.name + ': the number takes the value the slider has now');
    });

    // both numbers that multiply the time at once: nothing reads iTime any more
    var one = doc.bindKnob(text, a, 'big ring', 'turnSpeed');
    var two = doc.bindKnob(one.text, one.animation, 'big ring', 'sizeSwaySpeed', { perFin: true });
    check(layerNamed(two.text, 'big ring').text.indexOf('iTime') < 0 && two.text.indexOf('uniform float iTime;') > 0, 'iTime stays declared when nothing reads it any more');
    checkFile('the hexagon with both rates as suit sliders', two.text, two.animation);
    same(uniformNamed(two.animation, 'bigRingSizeSwaySpeed'), {
        name: 'bigRingSizeSwaySpeed', perFin: true,
        left: { type: 'float', value: 0.5, min: 0, max: 4, step: 0.05 },
        right: { type: 'float', value: 0.5, min: 0, max: 4, step: 0.05 }
    }, 'perFin gives each fin its own value, the same to start with');
    var tilted = copyOf(two.animation);
    uniformNamed(tilted, 'bigRingSizeSwaySpeed').left.value = 1.5;
    uniformNamed(tilted, 'bigRingSizeSwaySpeed').right.value = 3;
    same(knobNamed(layerNamed(doc.unbindKnob(two.text, tilted, 'big ring', 'sizeSwaySpeed').text, 'big ring'), 'sizeSwaySpeed').value, 1.5,
        'a per fin slider that comes back hands over the value of the left fin');
    var plain = doc.unbindKnob(doc.unbindKnob(two.text, two.animation, 'big ring', 'sizeSwaySpeed').text,
        doc.unbindKnob(two.text, two.animation, 'big ring', 'sizeSwaySpeed').animation, 'big ring', 'turnSpeed');
    sameText(plain.text, text, 'both unbound gives the first file back');

    // picking the name
    var spin = doc.bindKnob(text, a, 'big ring', 'turnSpeed', { uniform: 'spin' });
    same([spin.uniform, uniformNamed(spin.animation, 'spin').value], ['spin', 0.25], 'a name can be picked');
    check(/\nuniform float spinPhase; +\/\/ spin added up over time by the engine\n/.test(spin.text), 'its running total follows the name');
    var again = doc.bindKnob(spin.text, spin.animation, 'big ring', 'turnSpeed');
    same([again.uniform, again.text === spin.text], ['spin', true], 'binding what is bound changes nothing and says what it is bound to');
    same(again.animation, spin.animation, 'nor the config entry');
    var other = doc.bindKnob(spin.text, spin.animation, 'big ring', 'turnSpeed', { uniform: 'whirl' });
    same([other.uniform, other.animation.uniforms.map(function (u) { return u.name; })], ['whirl', ['audioReact', 'whirl']], 'binding to another name moves it, the old slider goes');
    same(uniformNamed(other.animation, 'whirl').value, 0.25, 'and the value goes along');
    check(other.text.indexOf('spinPhase') < 0 && other.text.indexOf('uniform float spin;') < 0, 'the lines of the old one are gone');
    checkFile('the hexagon bound to another name', other.text, other.animation);

    function why(knob, uniform, t, an) {
        try { doc.bindKnob(t || text, an || a, 'big ring', knob, { uniform: uniform }); } catch (e) { return e.code + (cleanWords(e.message) ? '' : ' with a message that is not clean: ' + e.message); }
        return '';
    }
    same([why('size', 'iTime'), why('size', 'fragColor'), why('size', 'iMouse'), why('size', 'iChannel3')], ['bindRefused', 'bindRefused', 'bindRefused', 'bindRefused'],
        'a name of the engine is refused');
    same([why('size', 'sizePhase'), why('size', 'sizeCycles')], ['bindRefused', 'bindRefused'], 'a name that ends like a running total is refused');
    same([why('size', 'float'), why('size', 'mix'), why('size', 'uv'), why('size', 'bass'), why('size', 'fill')], ['bindRefused', 'bindRefused', 'bindRefused', 'bindRefused', 'bindRefused'],
        'a word of GLSL or of the tool is refused');
    same([why('size', 'my_size'), why('size', '2big'), why('size', 'big size')], ['bindRefused', 'bindRefused', 'bindRefused'], 'a name that is not letters and digits is refused');
    same([why('size', 'thickness'), why('size', 'sizeBass'), why('size', 'col'), why('size', 'TAU')], ['bindTaken', 'bindTaken', 'bindRefused', 'bindRefused'],
        'the name of a number the block prints, or of anything else in the file, is refused');
    same(why('size', 'audioReact'), '', 'a suit slider of the same type can be shared');
    same(why('colour', 'audioReact'), 'bindType', 'one of another type can not');
    same(why('size', 'mainColor'), 'bindType', 'a standard colour is not a number');
    same(why('colour', 'accentColor'), '', 'and is a colour');
    var declared = text.replace('uniform float audioReact;', 'uniform float audioReact;\nuniform vec2 spot;\nuniform float levels[4];');
    same([why('at', 'spot', declared), why('size', 'spot', declared), why('size', 'levels', declared)], ['', 'bindType', 'bindType'],
        'a uniform the file declares can be used when its type fits');
    var withLocal = doc.addLayer(text, a, 'code');
    same(why('size', 'amount', withLocal.text, withLocal.animation), 'bindTaken', 'a name another layer uses for something else is refused');
    same([refusal(function () { doc.bindKnob(text, a, 'big ring', 'nothingLikeIt'); }), refusal(function () { doc.bindKnob(text, a, 'nobody', 'size'); }),
        refusal(function () { doc.bindKnob(PLASMA, a, 'big ring', 'size'); })], ['noKnob', 'noLayer', 'format'], 'a number, a layer or a file that is not there');
    same([refusal(function () { doc.unbindKnob(text, a, 'big ring', 'size'); }), refusal(function () { doc.unbindKnob(text, a, 'big ring', 'nothingLikeIt'); })],
        ['notBound', 'noKnob'], 'unbindKnob wants a number that is a suit slider');

    // the default name stays out of the way of what is there
    var busy = copyOf(a);
    busy.uniforms.push({ name: 'bigRingSize', perFin: false, type: 'vec3', value: [1, 1, 1], min: 0, max: 1, step: 0.01 });
    busy.resources.push({ name: 'bigRingSize2', type: 'image', file: 'x.png' });
    same(doc.bindKnob(text, busy, 'big ring', 'size').uniform, 'bigRingSize3', 'a name the config entry already has gets a number');
    var odd = doc.renameLayer(text, 'big ring', 'i');
    same(doc.bindKnob(odd, a, 'i', 'size').uniform, 'iSize', 'a short layer name');
    var digits = doc.renameLayer(text, 'big ring', 'ring 2');
    same(doc.bindKnob(digits, a, 'ring 2', 'turnSpeed').uniform, 'ring2TurnSpeed', 'a layer name with a number');

    // perFin on a slider that is already there, and on a standard one
    var shared = doc.bindKnob(text, a, 'big ring', 'bright', { uniform: 'audioReact', perFin: true });
    same(uniformNamed(shared.animation, 'audioReact'), {
        name: 'audioReact', perFin: true,
        left: { type: 'float', value: 1, min: 0, max: 2, step: 0.05 },
        right: { type: 'float', value: 1, min: 0, max: 2, step: 0.05 }
    }, 'perFin turns a slider that is there into one with two sides, both with the value it had');
    var colour = doc.bindKnob(text, a, 'big ring', 'colour', { uniform: 'accentColor', perFin: true });
    same(Object.keys(uniformNamed(colour.animation, 'accentColor')), ['name', 'perFin', 'left', 'right'], 'a standard colour can be per fin from the start');
    same(uniformNamed(colour.animation, 'accentColor').right, { type: 'vec3', value: [1, 0.2, 0.6], min: 0, max: 1, step: 0.01, rainbow: true, externalColorAnalogous: true },
        'each side keeps the flags of the standard entry');
    checkFile('the hexagon with a per fin colour', colour.text, colour.animation);
    var std = doc.bindKnob(text, a, 'big ring', 'colour', { uniform: 'mainColor' });
    same(uniformNamed(std.animation, 'mainColor'), util.deepClone(kit.standardSuit.mainColor), 'a standard colour starts with its standard entry, not with the colour of the layer');
    same(knobNamed(layerNamed(doc.unbindKnob(std.text, std.animation, 'big ring', 'colour').text, 'big ring'), 'colour').value, [0, 0.35, 1], 'and hands that colour back');
    same(doc.unbindKnob(std.text, std.animation, 'big ring', 'colour').animation.uniforms.map(function (u) { return u.name; }), ['audioReact'], 'a standard colour nobody reads leaves the config entry');

    // a picture is always bound
    var pic = doc.addLayer(text, a, 'picture');
    var same1 = doc.bindKnob(pic.text, pic.animation, 'picture', 'image');
    same([same1.uniform, same1.text === pic.text], ['uPicture', true], 'the sampler of a picture is bound from the start');
    same(refusal(function () { doc.unbindKnob(pic.text, pic.animation, 'picture', 'image'); }), 'alwaysBound', 'and stays bound');
    var renamedPic = doc.bindKnob(pic.text, pic.animation, 'picture', 'image', { uniform: 'uLogo' });
    same([renamedPic.uniform, renamedPic.animation.resources.filter(function (r) { return r.type === 'image'; })], ['uPicture', [{ name: 'uPicture', type: 'image', file: '' }]],
        'bindKnob does not move a picture to another sampler');
});

group('bindKnob: a number of a hand written layer', function () {
    var a = doc.settle(LIGHTHOUSE, emptyAnimation()).animation;
    var size = doc.bindKnob(LIGHTHOUSE, frozen(a), 'lamp', 'size');
    var lamp = layerNamed(size.text, 'lamp');
    same([size.uniform, lamp.managed, lamp.knobs.map(function (k) { return k.name; })], ['lampSize', false, ['petals', 'hollow', 'at', 'tint']], 'the line of the number goes');
    check(lamp.text.indexOf('float d = length(uv - at) - lampSize * (0.8 + 0.2 * sin(iTime * (hollow ? 2.0 : 1.0)));   // } a brace in a comment') > 0, 'the code reads the suit slider, nothing else on the line changes');
    same(uniformNamed(size.animation, 'lampSize'), { name: 'lampSize', perFin: false, type: 'float', value: 0.2, min: 0.05, max: 0.4, step: 0.005 },
        'the config entry takes the value, and the range of the hint');
    check(size.text.indexOf('\nuniform float glowAmount;\nuniform float lampSize;\n') > 0, 'and the file declares it behind the sliders that are there');
    same(size.text.split('\n').length, LIGHTHOUSE.split('\n').length, 'one line out, one line in');
    untouched('bindKnob on lamp', LIGHTHOUSE, size.text, ['lamp']);
    same(skeleton(size.text).filter(function (l) { return l !== 'uniform float lampSize;'; }), skeleton(LIGHTHOUSE), 'nothing else in the file changes');
    checkFile('a hand written layer with a suit slider', size.text, size.animation);
    same(refusal(function () { doc.unbindKnob(size.text, size.animation, 'lamp', 'size'); }), 'handWritten', 'unbindKnob is for the tool\'s own layers');

    var petals = doc.bindKnob(LIGHTHOUSE, a, 'lamp', 'petals', { perFin: true });
    same(uniformNamed(petals.animation, 'lampPetals'), {
        name: 'lampPetals', perFin: true, left: { type: 'int', value: 5, min: 0, max: 10, step: 1 }, right: { type: 'int', value: 5, min: 0, max: 10, step: 1 }
    }, 'a whole number becomes an int slider, per fin when asked');
    check(petals.text.indexOf('\nuniform int   lampPetals;\n') > 0 && petals.text.indexOf('float(lampPetals)') > 0, 'declared as int and read by its name');
    checkFile('a hand written layer with an int slider', petals.text, petals.animation);
    var tint = doc.bindKnob(LIGHTHOUSE, a, 'lamp', 'tint', { uniform: 'accentColor' });
    same(uniformNamed(tint.animation, 'accentColor'), util.deepClone(kit.standardSuit.accentColor), 'a colour can go to a standard colour of the suit');
    check(tint.text.indexOf('col += accentColor * mainColor * smoothstep') > 0, 'and the code reads it');
    checkFile('a hand written layer on a standard colour', tint.text, tint.animation);
    var at = doc.bindKnob(LIGHTHOUSE, a, 'lamp', 'at');
    same(uniformNamed(at.animation, 'lampAt'), { name: 'lampAt', perFin: false, type: 'vec2', value: [0.1, -0.05], min: -0.5, max: 0.5, step: 0.01 }, 'a place becomes a vec2 slider that spans the fin');
    checkFile('a hand written layer with a vec2 slider', at.text, at.animation);
    same(refusal(function () { doc.bindKnob(LIGHTHOUSE, a, 'lamp', 'hollow'); }), 'cantBind', 'a switch can not be a suit slider');
    same(refusal(function () { doc.bindKnob(LIGHTHOUSE, a, 'lamp', 'late'); }), 'noKnob', 'a const further down is not a number of the layer');
    same(refusal(function () { doc.bindKnob(LIGHTHOUSE, a, 'beam', 'width', { uniform: 'mainColor' }); }), 'bindType', 'a slider of another type is refused');
    same(refusal(function () { doc.bindKnob(LIGHTHOUSE, a, 'beam', 'width', { uniform: 'petals' }); }), 'bindTaken', 'a name another layer uses is refused');
    same(refusal(function () { doc.bindKnob(LIGHTHOUSE, a, 'beam', 'width', { uniform: 'widthPhase' }); }), 'bindRefused', 'a name that ends like a running total is refused');
    var shared = doc.bindKnob(LIGHTHOUSE, a, 'beam', 'width', { uniform: 'glowAmount' });
    same([shared.uniform, shared.animation], ['glowAmount', a], 'a slider that is there is shared, the config entry does not change');
    check(shared.text.indexOf('smoothstep(0.0, glowAmount, abs(uv.x))') > 0 && layerNamed(shared.text, 'beam').knobs.length === 0, 'the code reads it');
    checkFile('a hand written layer sharing a slider', shared.text, shared.animation);

    // the number times the time, written with other spacing
    var rate = LIGHTHOUSE.replace('        const float width = 0.02;\n', '        const float width = 0.02;\n        const float speed = 0.5;   // 0..2 how fast\n')
        .replace('abs(uv.x)));', 'abs(uv.x + sin(TAU * ( speed*iTime )) * speed)));   // speed in a comment\n' +
            '        float speedy = speed; vec2 v = vec2(speedy); col.r += v.x * 0.0 + (speed\t*  iTime) * 0.0 + fract(iTime * speed) * 0.0;');
    var beam = layerNamed(rate, 'beam');
    same(beam.knobs.map(function (k) { return [k.name, k.meta.rate, k.meta.min, k.meta.max]; }), [['width', false, 0, 1], ['speed', true, 0, 2]], 'a number that multiplies the time is seen as one');
    var bound = doc.bindKnob(rate, a, 'beam', 'speed');
    var after = layerNamed(bound.text, 'beam').text;
    same(bound.uniform, 'beamSpeed', 'its suit slider');
    check(after.indexOf('sin(TAU * beamSpeedPhase) * beamSpeed)));   // speed in a comment') > 0, 'the idiom becomes the Phase form, another use reads the slider, a comment is left alone');
    check(after.indexOf('float speedy = beamSpeed; vec2 v = vec2(speedy); col.r += v.x * 0.0 + beamSpeedPhase * 0.0 + fract(iTime * beamSpeed) * 0.0;') > 0,
        'a longer word is not touched, a tab in the idiom is fine, and the time times the number the other way round is no idiom');
    check(/\nuniform float beamSpeed;\nuniform float beamSpeedPhase; +\/\/ beamSpeed added up over time by the engine\n/.test(bound.text), 'both are declared');
    same(uniformNamed(bound.animation, 'beamSpeed'), { name: 'beamSpeed', perFin: false, type: 'float', value: 0.5, min: 0, max: 2, step: 0.02 }, 'with the range of the hint');
    checkFile('a hand written layer with a rate slider', doc.setOff(bound.text, 'beam', false), bound.animation);

    // a use behind a dot is the part of something else
    var dotted = LIGHTHOUSE.replace('col += vec3(1.0 - smoothstep(0.0, width, abs(uv.x)));', 'vec2 width2 = vec2(width); col += vec3(1.0 - smoothstep(0.0, width, abs(uv.x))) * width2.x;')
        .replace('const float width = 0.02;', 'const float x = 0.02;').replace(/\bwidth\b(?=[,)])/g, 'x');
    var dot = doc.bindKnob(dotted, a, 'beam', 'x');
    check(layerNamed(dot.text, 'beam').text.indexOf('vec2 width2 = vec2(beamX); col += vec3(1.0 - smoothstep(0.0, beamX, abs(uv.x))) * width2.x;') > 0, 'uv.x and width2.x keep their x');
    compileLater('a number called x as a suit slider', doc.setOff(dot.text, 'beam', false));

    // a name that would read as a running total gets a word behind it
    var phase = LIGHTHOUSE.replace(/\bwidth\b/g, 'glowPhase');
    same(doc.bindKnob(phase, a, 'beam', 'glowPhase').uniform, 'beamGlowPhaseValue', 'a number called like a running total gets "Value" behind its name');

    // a layer that still has its @layer line gets the word, so that the tool's version knows it
    var hex = BUILT.hexBeacon;
    var edited = hex.text.replace('float d = outline(sdHexagon(p, size), thickness);', 'float d = outline(sdHexagon(p, size * 1.1), thickness);');
    var word = doc.bindKnob(edited, hex.animation, 'ring', 'size');
    var ring = layerNamed(word.text, 'ring');
    same([ring.managed, blocks.printSpecLine(ring.spec)], [false, '// @layer hexagon outline glow turn=spin size:ringSize colour:mainColor turnSpeed:spinSpeed'], 'the @layer line of a hand edited layer says where the number went');
    check(ring.text.indexOf('sdHexagon(p, ringSize * 1.1)') > 0 && !knobNamed(ring, 'size'), 'and its code reads the slider');
    checkFile('a hand edited layer with a suit slider', word.text, word.animation);
    var reset = doc.resetLayer(word.text, word.animation, 'ring');
    same([layerNamed(reset.text, 'ring').managed, layerNamed(reset.text, 'ring').spec.binds.size], [true, 'ringSize'], 'so resetLayer keeps the slider');
    checkFile('that layer reset', reset.text, reset.animation);

    // a new code layer has no words: binding makes it hand written
    var code = doc.addLayer(BLANK.text, BLANK.animation, 'code');
    var amount = doc.bindKnob(code.text, code.animation, code.name, 'amount');
    var mine = layerNamed(amount.text, code.name);
    same([amount.uniform, mine.managed, mine.text.split('\n')[1], mine.knobs.length], ['yourOwnCodeAmount', false, '    // @layer code', 0], 'the number of a code layer goes the same way');
    check(mine.text.indexOf('col += vec3(yourOwnCodeAmount) * fill(r - 0.1, aa);') > 0, 'its code reads the slider');
    same(uniformNamed(amount.animation, 'yourOwnCodeAmount'), { name: 'yourOwnCodeAmount', perFin: false, type: 'float', value: 0.5, min: 0, max: 1, step: 0.01 }, 'with the range of its hint');
    checkFile('a code layer with a suit slider', amount.text, amount.animation);
});

// ---- the preview twin

// Everything the twin of a file has to be. Gives the twin back.
function checkTwin(what, text) {
    var D = doc.parse(text);
    var p = doc.preview(text);
    same(Object.keys(p), ['source', 'file', 'knobs', 'sums', 'toFileLine'], what + ': what preview gives');
    check(!p.crash, what + ': preview fell back on its safety net, ' + (p.crash && p.crash.stack));
    var file = text.split('\n');
    var twin = p.source.split('\n');
    if (!check(twin.length === file.length, what + ': the twin has ' + twin.length + ' lines, the file ' + file.length)) { return p; }

    // the line map: every line of the file is the home of one line of the twin
    var homes = [];
    for (var n = 1; n <= twin.length; n++) { homes.push(p.toFileLine(n)); }
    same(homes.slice().sort(function (x, y) { return x - y; }), file.map(function (l, i) { return i + 1; }), what + ': toFileLine reaches every line of the file once');
    // the file itself comes along in the same order of lines, with nothing in it changed
    function bare(l) { return l.replace(/\r$/, ''); }
    same(p.file.split('\n').map(bare), homes.map(function (n) { return bare(file[n - 1]); }), what + ': the file comes along as it is');
    var version = -1;
    file.forEach(function (l, i) { if (version < 0 && /^\s*#\s*version\b/.test(l)) { version = i; } });
    if (version <= 0) {
        check(homes.every(function (h, i) { return h === i + 1; }), what + ': toFileLine is the identity when the version line did not move');
    } else {
        check(/^\s*#\s*version\b/.test(twin[0]) && homes[0] === version + 1, what + ': the version line is line 1 of the twin, and the map says where it came from');
    }

    // the lines that may differ: the numbers, the lines with the rate idiom, and the line the declarations go on
    var expected = [];
    var decls = [];
    var may = {};
    D.layers.forEach(function (l) {
        var seen = {};
        l.knobs.forEach(function (k) {
            if (seen[k.name]) { return; }
            seen[k.name] = true;
            var rest = file.slice(l.knobs[l.knobs.length - 1].line, l.endLine).join('\n');
            var uniform = 'smk' + l.index + cap(k.name);
            var rate = new RegExp('\\([ \\t]*' + k.name + '[ \\t]*\\*[ \\t]*iTime[ \\t]*\\)').test(rest.replace(/\/\/.*$/gm, ''));
            if (p.knobs.every(function (x) { return x.uniform !== uniform; })) { return; }
            expected.push({ uniform: uniform, type: k.type, value: k.value, layer: l.name, index: l.index, knob: k.name, rate: rate });
            decls.push('uniform ' + k.type + ' ' + uniform + ';');
            if (rate) { decls.push('uniform float ' + uniform + 'Phase;'); }
            may[k.line] = true;
            same(twin[homes.indexOf(k.line)], /^\s*/.exec(file[k.line - 1])[0] + k.type + ' ' + k.name + ' = ' + uniform + ';', what + ': the line of ' + l.name + ' / ' + k.name);
            if (k.meta.rate !== rate) { check(false, what + ': ' + l.name + ' / ' + k.name + ' is a rate for the catalogue and not in the code, or the other way round'); }
        });
        for (var i = l.line; i <= l.endLine; i++) {
            if (/\(\s*\w+\s*\*\s*iTime\s*\)/.test(file[i - 1])) { may[i] = true; }
        }
    });
    same(p.knobs, expected, what + ': the list of numbers that became uniforms');
    same(p.sums, expected.filter(function (k) { return k.rate; }).map(function (k) { return k.uniform + 'Phase'; }), what + ': the running totals the page has to feed');
    var precision = -1;
    file.forEach(function (l, i) { if (precision < 0 && /^\s*precision\b/.test(l)) { precision = i + 1; } });
    var changed = [];
    twin.forEach(function (line, i) {
        var home = homes[i];
        if (line === file[home - 1]) { return; }
        if (home === precision && decls.length) {
            same(line, file[home - 1].replace(/;/, '; ' + decls.join(' ')), what + ': the declarations sit behind the precision line');
            return;
        }
        if (!may[home]) { changed.push(home); }
    });
    same(changed, [], what + ': lines of the file that the twin should not have changed');
    expected.forEach(function (k) {
        if (!k.rate) { return; }
        var l = D.layers[k.index];
        var block = twin.filter(function (line, i) { return homes[i] >= l.line && homes[i] <= l.endLine; }).join('\n');
        check(block.indexOf(k.uniform + 'Phase') > 0 && !new RegExp('\\([ \\t]*' + k.knob + '[ \\t]*\\*[ \\t]*iTime[ \\t]*\\)').test(block.replace(/\/\/.*$/gm, '')),
            what + ': ' + k.layer + ' / ' + k.knob + ' times the time became its running total');
    });
    compileLater(what + ', the preview twin', p.source);
    return p;
}

group('preview: the same file line for line, with every number as a uniform', function () {
    starters.list.forEach(function (s) { checkTwin('starter ' + s.id, BUILT[s.id].text); });
    var all = checkTwin('every kind', EVERYTHING.text);
    check(all.knobs.length > 80 && all.sums.length >= 5, 'a file with every kind has many numbers and some running totals, ' + all.knobs.length + ' and ' + all.sums.length);
    same(doc.preview(BLANK.text).source, BLANK.text, 'a file without numbers is its own twin');

    var hex = BUILT.hexBeacon.text;
    var p = doc.preview(hex);
    same(p.knobs.slice(0, 2), [
        { uniform: 'smk0At', type: 'vec2', value: [0, 0], layer: 'ring', index: 0, knob: 'at', rate: false },
        { uniform: 'smk0Size', type: 'float', value: 0.31, layer: 'ring', index: 0, knob: 'size', rate: false }
    ], 'a number is called after the place of its layer and its name');
    check(p.source.indexOf('\n        float size = smk0Size;\n') > 0 && p.source.indexOf('\n        float size = smk1Size;\n') > 0, 'the same name in two layers gives two uniforms');
    check(p.source.split('\n')[1].indexOf('precision highp float; uniform vec2 smk0At; uniform float smk0Size;') === 0, 'the declarations start right behind the precision line');
    same(p.sums, [], 'the ring of Hex beacon turns on a suit slider, so the engine keeps its running total and the page has none to feed');
    check(p.source.indexOf('TAU * (turn + spinSpeedPhase)') > 0, 'the twin reads that one as the file does');
    var radar = BUILT.radar.text;
    var q = doc.preview(radar);
    same(q.sums, ['smk0SpeedPhase', 'smk1TurnSpeedPhase', 'smk2TurnSpeedPhase'], 'every layer of Radar runs on a number times the time');
    check(q.source.indexOf('(turnSpeed * iTime)') < 0 && q.source.indexOf('(speed * iTime)') < 0 && q.source.indexOf('TAU * (turn + smk2TurnSpeedPhase)') > 0, 'each one became its running total');
    same(q.knobs.filter(function (k) { return k.rate; }).map(function (k) { return [k.uniform, k.value]; }), [['smk0Speed', 0], ['smk1TurnSpeed', 0.3], ['smk2TurnSpeed', -0.12]],
        'the list says which numbers the totals are added up from');

    // the place of a layer is its place in the file as it stands
    var moved = doc.moveLayer(radar, 'arc', 0);
    same(doc.preview(moved).sums, ['smk0TurnSpeedPhase', 'smk1SpeedPhase', 'smk2TurnSpeedPhase'], 'a layer that moved gets the number of its new place');
    checkTwin('Radar with the arc first', moved);
    checkTwin('Hex beacon with the core off', doc.setOff(hex, 'core', true));

    // a hand edited file: its numbers are uniforms too, what feeds a constant stays a constant
    var light = checkTwin('the hand edited file', LIGHTHOUSE);
    same(light.knobs.map(function (k) { return k.uniform + ':' + k.type; }), ['smk0Size:float', 'smk0Petals:int', 'smk0Hollow:bool', 'smk0At:vec2', 'smk0Tint:vec3', 'smk1Width:float'],
        'whole numbers, switches, places and colours all become uniforms');
    var fixed = LIGHTHOUSE.replace('        const float late = 0.5;\n', '        const float late = size * 2.5;\n        float bins[petals];\n        bins[0] = 1.0;\n')
        .replace(' * late * glowAmount;', ' * late * glowAmount * bins[0];');
    var held = checkTwin('a file where numbers feed a constant and an array', fixed);
    same(held.knobs.map(function (k) { return k.knob; }), ['hollow', 'at', 'tint', 'width'], 'a number a constant or the size of an array is made from stays what it is');
    check(held.source.indexOf('        const float size = 0.2;        // 0.05..0.4 how big it is\n        const int petals = 5;          // how many petals\n') > 0, 'its line is not touched');

    // a rate in a hand written layer
    var rate = LIGHTHOUSE.replace('        const float width = 0.02;\n', '        const float width = 0.02;\n        const float speed = 0.5;   // 0..2 how fast\n')
        .replace('abs(uv.x)));', 'abs(uv.x + sin(TAU * ( speed*iTime )) * speed)));   // (speed * iTime) in a comment');
    var ran = checkTwin('a hand written layer with a rate', rate);
    same([ran.sums, ran.knobs.filter(function (k) { return k.rate; }).map(function (k) { return k.knob; })], [['smk1SpeedPhase'], ['speed']], 'a hand written rate is fed the same way');
    check(ran.source.indexOf('sin(TAU * smk1SpeedPhase) * speed)));   // (speed * iTime) in a comment') > 0, 'other spacing is fine, another use keeps the name, a comment is left alone');

    // the version line somewhere else
    var late = '// a note on top\n\n' + hex;
    var up = checkTwin('a file with its version line on line 3', late);
    same([up.toFileLine(1), up.toFileLine(2), up.toFileLine(3), up.toFileLine(4), up.toFileLine(50)], [3, 1, 2, 4, 50], 'the line map: the version line came from line 3, two lines moved down, the rest is where it was');
    same(up.source.split('\n').slice(0, 3), ['#version 300 es', '// a note on top', ''], 'the version line is first');
    compileLater('a file with its version line on line 3 is refused as it is, which is why the twin moves it', late, true);
    var plasmaLate = '\n' + PLASMA;
    var moved0 = checkTwin('a hand written file with its version line on line 2', plasmaLate);
    same([moved0.source, moved0.toFileLine(1), moved0.toFileLine(2), moved0.toFileLine(3)], [PLASMA.replace('#version 300 es\n', '#version 300 es\n\n'), 2, 1, 3],
        'a file the tool did not make gets the same help');

    // files the tool did not make, and odd ones
    var plain = checkTwin('a file the tool did not make', PLASMA);
    same([plain.source, plain.knobs, plain.sums], [PLASMA, [], []], 'it has no numbers, the twin is the file');
    var crlf = hex.replace(/\n/g, '\r\n');
    var win = doc.preview(crlf);
    check(win.source.split('\r\n').length === crlf.split('\r\n').length && !/[^\r]\n/.test(win.source), 'Windows line ends stay');
    sameText(win.source.replace(/\r\n/g, '\n'), p.source, 'and the twin is the same');
    var noPrecision = hex.replace('precision highp float;\n', '\n');
    var bare = doc.preview(noPrecision);
    check(bare.source.split('\n').length === noPrecision.split('\n').length && /^uniform vec2 smk0At; .* uniform float iTime;/m.test(bare.source), 'without a precision line the declarations go in front of the first declaration');
    var commented = hex.replace('precision highp float;\n', 'precision highp float;   // what every fin wants\n');
    check(doc.preview(commented).source.split('\n')[1].indexOf('precision highp float; uniform vec2 smk0At;') === 0 &&
        /uniform float smk2Bright; +\/\/ what every fin wants$/.test(doc.preview(commented).source.split('\n')[1]), 'a comment behind the precision line stays behind the declarations');
    compileLater('the twin of a file with a comment behind its precision line', doc.preview(commented).source);
    same(doc.preview('').source, '', 'an empty file has an empty twin');
    same(doc.preview(undefined).source, '', 'and so has no file at all');
    // the version line as the very last line, which has no line break of its own
    var tail = doc.preview('void main() {}\n#version 300 es');
    same([tail.source, tail.toFileLine(1), tail.toFileLine(2)], ['#version 300 es\nvoid main() {}', 2, 1], 'a version line at the very end moves up too');
    same(doc.preview('void main() {}\r\n#version 300 es').source, '#version 300 es\r\nvoid main() {}', 'with Windows line ends as well');
    var lateWin = doc.preview(late.replace(/\n/g, '\r\n'));
    sameText(lateWin.source.replace(/\r\n/g, '\n'), up.source, 'a Windows file with its version line on line 3 has the same twin');
    check(!/[^\r]\n/.test(lateWin.source) && !/\r(?!\n)/.test(lateWin.source) && lateWin.toFileLine(1) === 3, 'and every line keeps its line end');
});

// ---- lint

// a small complete shader: the uniform lines start on line 4, main() two lines behind them
function tiny(decls, body) {
    return ['#version 300 es', 'precision highp float;', ''].concat(decls, ['', 'in vec2 v_fragCoord;', 'out vec4 fragColor;', '', 'void main() {'],
        body.map(function (l) { return '    ' + l; }), ['}', '']).join('\n');
}

function slider(name, type, value) {
    var d = { 'float': 0.5, 'int': 1, vec2: [0.5, 0.5], vec3: [1, 1, 1], vec4: [1, 1, 1, 1] };
    return { name: name, perFin: false, type: type || 'float', value: value === undefined ? d[type || 'float'] : value, min: 0, max: 1, step: 0.01 };
}

function withSliders(list, resources, more) {
    return Object.assign(emptyAnimation(), { uniforms: list || [], resources: resources || [] }, more || {});
}

var NEWER = { boop: true, sums: true, trails: true, events: true, pictures: true, inputs: true, rainbow: true, suitColour: true, mirror: true, soundSettings: true, soundByName: false };
var OLDER = { boop: false, sums: false, trails: false, events: false, pictures: false, inputs: false, rainbow: false, suitColour: false, mirror: false, soundSettings: false, soundByName: true };

var LINT_LEVELS = {
    builtinType: 'error', sumType: 'error', noTexture: 'error', oldRenderer: 'warning',
    sumNoBase: 'warning', noSlider: 'warning', underscore: 'warning', shadertoyName: 'warning', fragCoord: 'warning', eventsScale: 'warning', audioTop: 'warning',
    unusedSlider: 'info', versionLine: 'info', feedbackCost: 'info'
};
var lintSeen = {};

// the issues of one code, each one checked for its shape
function issuesOf(what, code, text, animation, opts) {
    var all = doc.lint(text, animation || emptyAnimation(), opts);
    check(Array.isArray(all) && !all.crash, what + ': the lint fell back on its safety net, ' + (all.crash && all.crash.stack));
    var order = { error: 0, warning: 1, info: 2 };
    check(all.every(function (i, n) { return n === 0 || order[all[n - 1].level] < order[i.level] || (all[n - 1].level === i.level && all[n - 1].line <= i.line); }),
        what + ': the worst comes first, and inside a level the lines go down the file');
    var lines = String(text).split('\n').length;
    all.forEach(function (i) {
        same(Object.keys(i), ['level', 'code', 'message', 'line', 'fix'], what + ': what an entry of the lint is made of');
        var level = i.message === SM.t('doc.lint.noTexture.sound') ? 'warning' : LINT_LEVELS[i.code];
        check(own(LINT_LEVELS, i.code) && i.level === level, what + ': ' + i.code + ' is known and has the level it should, ' + i.level);
        check(cleanWords(i.message) && /[.]$/.test(i.message) && i.message.length > 40, what + ': the message of ' + i.code + ' is a sentence a person can read: ' + i.message);
        check(typeof i.line === 'number' && i.line >= 0 && i.line <= lines && i.line === Math.round(i.line), what + ': the line of ' + i.code + ' is in the file or 0, ' + i.line);
        check(i.fix === undefined || (cleanWords(i.fix.label) && !/[.]$/.test(i.fix.label) && typeof i.fix.apply === 'function' && Object.keys(i.fix).length === 2),
            what + ': a fix has a label for a button and a function');
        lintSeen[i.code] = true;
    });
    return all.filter(function (i) { return i.code === code; });
}

// one issue fires, on that line, with or without a fix. Gives the issue back.
function fires(what, code, line, hasFix, text, animation, opts) {
    var list = issuesOf(what, code, text, animation, opts);
    check(list.length >= 1, what + ': ' + code + ' should fire');
    if (!list.length) { return null; }
    same([list[0].line, list[0].fix !== undefined], [line, hasFix], what + ': the line and whether there is a fix');
    return list[0];
}

function quiet(what, code, text, animation, opts) {
    same(issuesOf(what, code, text, animation, opts).map(function (i) { return i.message; }), [], what + ': ' + code + ' should not fire');
}

// Applies a fix to copies nobody can change, and checks that the trouble is gone and that doing it twice changes nothing more.
function fixed(what, issue, text, animation, opts) {
    if (!issue || !issue.fix) { check(false, what + ': there is no fix to apply'); return { text: text, animation: animation || emptyAnimation() }; }
    var a = animation || emptyAnimation();
    var got = issue.fix.apply(text, frozen(a));
    same(Object.keys(got), ['text', 'animation'], what + ': a fix gives a text and a config entry');
    check(typeof got.text === 'string' && got.animation !== a, what + ': and they are new ones');
    var left = doc.lint(got.text, got.animation, opts).filter(function (i) { return i.code === issue.code && i.message === issue.message; });
    same(left.length, 0, what + ': after the fix the same trouble is gone');
    var twice = issue.fix.apply(got.text, got.animation);
    check(twice.text === got.text, what + ': the fix a second time changes nothing in the text');
    same(twice.animation, got.animation, what + ': nor in the config entry');
    return got;
}

group('lint: types the suit does not forgive (errors)', function () {
    // builtinType
    var wrong = tiny(['uniform vec2 iTime;'], ['fragColor = vec4(iTime.x);']);
    var issue = fires('iTime as vec2', 'builtinType', 4, true, wrong);
    check(issue.message.indexOf('iTime') === 0 && issue.message.indexOf('vec2') > 0 && issue.message.indexOf('float') > 0 && /freeze/.test(issue.message), 'it says what is there, what the suit sends, and what happens');
    same(issue.fix.label, SM.t('doc.lint.builtinType.fix', { want: 'float' }), 'the fix says what it will write');
    var got = fixed('iTime as vec2', issue, wrong);
    sameText(got.text, wrong.replace('uniform vec2 iTime;', 'uniform float iTime;'), 'the fix changes the type and nothing else');
    quiet('iTime as float', 'builtinType', tiny(['uniform float iTime;'], ['fragColor = vec4(iTime);']));
    quiet('a wrong type nobody reads', 'builtinType', tiny(['uniform vec2 iTime;'], ['fragColor = vec4(1.0);']));
    Object.keys(SM.engine.builtins).forEach(function (name) {
        var right = SM.engine.builtins[name].type;
        var other = right === 'float' ? 'vec3' : 'float';
        var use = { 'float': 'fragColor = vec4(X);', vec2: 'fragColor = vec4(X.x);', vec3: 'fragColor = vec4(X.x);', vec4: 'fragColor = vec4(X.x);', 'int': 'fragColor = vec4(float(X));' };
        var bad = tiny(['uniform ' + other + ' ' + name + ';'], [use[other].replace('X', name)]);
        var good = tiny(['uniform ' + right + ' ' + name + ';'], [use[right].replace('X', name)]);
        var i = fires(name + ' as ' + other, 'builtinType', 4, true, bad);
        sameText(fixed(name + ' as ' + other, i, bad).text, bad.replace('uniform ' + other, 'uniform ' + right), name + ': the fix writes the type of the engine');
        quiet(name + ' as ' + right, 'builtinType', good);
        compileLater('lint: ' + name + ' with its own type', good);
    });
    fires('two names in one line', 'builtinType', 4, false, tiny(['uniform int iBoop, extra;'], ['fragColor = vec4(float(iBoop + extra));']));
    fires('an array', 'builtinType', 4, false, tiny(['uniform float iTime[2];'], ['fragColor = vec4(iTime[0]);']));
    var frame = tiny(['uniform vec3 prevFrame;'], ['fragColor = vec4(prevFrame, 1.0);']);
    var f = fires('prevFrame as vec3', 'builtinType', 4, true, frame);
    same(f.message, SM.t('doc.lint.feedbackType', { have: 'vec3' }), 'prevFrame has words of its own');
    check(fixed('prevFrame as vec3', f, frame).text.indexOf('uniform sampler2D prevFrame;') > 0, 'the fix makes it a sampler2D');
    var sound = tiny(['uniform float iChannel0;'], ['fragColor = vec4(iChannel0);']);
    var s = fires('iChannel0 as float', 'builtinType', 4, true, sound);
    same(s.message, SM.t('doc.lint.audioType', { have: 'float' }), 'and so has the sound');
    same(fixed('iChannel0 as float', s, sound).animation.resources, [{ name: 'iChannel0', type: 'audio' }], 'once it is a sampler2D, settling gives it the sound');
    // in a tool-made file the fix gives the tool's line back
    var hex = BUILT.hexBeacon;
    var broken = hex.text.replace('uniform float iBoopTime;', 'uniform int   iBoopTime;');
    var b = fires('a starter with iBoopTime as int', 'builtinType', lineOf(hex.text, 'uniform float iBoopTime;'), true, broken, hex.animation);
    sameText(fixed('a starter with iBoopTime as int', b, broken, hex.animation).text, hex.text, 'the fix gives the starter back');

    // sumType
    var spin = withSliders([slider('spin'), slider('wobble'), util.deepClone(kit.standardSuit.bpm)]);
    var sums = tiny(['uniform vec3 spinPhase;', 'uniform int wobbleCycles;', 'uniform int bpm;', 'uniform vec2 bpmPhase;', 'uniform int spin_wobblePhase;'],
        ['fragColor = vec4(spinPhase.x + float(wobbleCycles) + float(bpm) + bpmPhase.x + float(spin_wobblePhase));']);
    var list = issuesOf('sums of other types', 'sumType', sums, spin);
    same(list.map(function (i) { return [i.line, i.fix !== undefined]; }), [[4, true], [5, true], [6, true], [7, true], [8, true]], 'a Phase, a Cycles, bpm and bpmPhase are all found');
    same(list[2].message, SM.t('doc.lint.sumType.bpm', { have: 'int' }), 'bpm has words of its own, it is the tempo and not a running total');
    check(/float/.test(list[0].message) && /freeze/.test(list[0].message), 'the others say that a running total is a float and what happens');
    var text = sums;
    list.forEach(function (i, n) { text = fixed('sum ' + n, i, text, spin).text; });
    sameText(text, sums.replace('uniform vec3 spinPhase;', 'uniform float spinPhase;').replace('uniform int wobbleCycles;', 'uniform float wobbleCycles;')
        .replace('uniform int bpm;', 'uniform float bpm;').replace('uniform vec2 bpmPhase;', 'uniform float bpmPhase;').replace('uniform int spin_wobblePhase;', 'uniform float spin_wobblePhase;'),
    'the fixes one after the other make every one a float');
    quiet('sums as floats', 'sumType', text, spin);
    quiet('a sum of another type nobody reads', 'sumType', tiny(['uniform vec3 spinPhase;'], ['fragColor = vec4(1.0);']), spin);
    fires('two sums in one line', 'sumType', 4, false, tiny(['uniform int spinPhase, wobblePhase;'], ['fragColor = vec4(float(spinPhase + wobblePhase));']), spin);

    // noTexture
    var tex = tiny(['uniform sampler2D iChannel0;', 'uniform sampler2D logo;', 'uniform sampler2D prevFrame;', 'uniform sampler2D spare;'],
        ['fragColor = texture(iChannel0, vec2(0.5)) + texture(logo, vec2(0.5)) + texture(prevFrame, vec2(0.5));']);
    var none = issuesOf('samplers without resources', 'noTexture', tex, undefined, { knows: NEWER });
    same(none.map(function (i) { return [i.line, i.fix.label]; }), [[4, SM.t('doc.lint.noTexture.fixAudio')], [5, SM.t('doc.lint.noTexture.fixImage')]],
        'the sound and a picture are missed. prevFrame is the suit\'s own, and a sampler nobody reads does not matter');
    var withSound = fixed('the sound', none[0], tex);
    same(withSound.animation.resources, [{ name: 'iChannel0', type: 'audio' }], 'the fix for iChannel0 adds the sound of the suit');
    var deaf = issuesOf('the sound, nobody knows for which engine', 'noTexture', tex)[1];
    same([deaf.level, deaf.line, deaf.fix.label], ['warning', 4, SM.t('doc.lint.noTexture.fixAudio')], 'without an engine folder it is a warning, an older engine needs no entry');
    same(issuesOf('the sound on an older engine', 'noTexture', tex, undefined, { knows: OLDER }).map(function (i) { return i.line; }), [5], 'an older engine gives the sound by its name');
    var withLogo = none[1].fix.apply(withSound.text, withSound.animation);
    same(withLogo.animation.resources, [{ name: 'iChannel0', type: 'audio' }, { name: 'logo', type: 'image', file: '' }], 'the fix for a picture adds it with no file yet');
    same(withLogo.text, tex, 'neither changes the file');
    var noFile = fires('a picture without a file', 'noTexture', 5, false, tex, withLogo.animation);
    same(noFile.message, SM.t('doc.lint.noTexture.file', { name: 'logo' }), 'then the lint asks for the file, which only the person can pick');
    var full = copyOf(withLogo.animation);
    full.resources[1].file = 'logo.png';
    quiet('a picture with a file', 'noTexture', tex, full);
    fires('a video without a file', 'noTexture', 5, false, tex, withSliders([], [{ name: 'iChannel0', type: 'audio' }, { name: 'logo', type: 'video', file: '' }]));
    quiet('a second sound', 'noTexture', tiny(['uniform sampler2D mic;'], ['fragColor = texture(mic, vec2(0.5));']), withSliders([], [{ name: 'mic', type: 'audio' }]));
    var pic = doc.addLayer(BLANK.text, BLANK.animation, 'picture');
    fires('a new picture layer', 'noTexture', lineOf(pic.text, 'uniform sampler2D uPicture;'), false, pic.text, pic.animation);
});

group('lint: what looks wrong on the suit (warnings)', function () {
    // sumNoBase
    var sums = tiny(['uniform float wobblePhase;', 'uniform float a_b_cPhase;', 'uniform float tintPhase;', 'uniform float bpmPhase;', 'uniform float x_yPhase;', 'uniform float restCycles;'],
        ['fragColor = vec4(wobblePhase + a_b_cPhase + tintPhase + bpmPhase + x_yPhase + restCycles);']);
    var a = withSliders([slider('tint', 'vec3'), slider('x')]);
    var list = issuesOf('sums without their sliders', 'sumNoBase', sums, a);
    same(list.map(function (i) { return [i.line, i.message, i.fix ? i.fix.label : '']; }), [
        [4, SM.t('doc.lint.sumNoBase', { name: 'wobblePhase', base: 'wobble' }), SM.t('doc.lint.sumNoBase.fix', { base: 'wobble' })],
        [5, SM.t('doc.lint.sumNoBase.parts', { name: 'a_b_cPhase' }), ''],
        [6, SM.t('doc.lint.sumNoBase.type', { name: 'tintPhase', base: 'tint' }), ''],
        [7, SM.t('doc.lint.sumNoBase', { name: 'bpmPhase', base: 'bpm' }), SM.t('doc.lint.sumNoBase.fix', { base: 'bpm' })],
        [8, SM.t('doc.lint.sumNoBase', { name: 'x_yPhase', base: 'y' }), SM.t('doc.lint.sumNoBase.fix', { base: 'y' })],
        [9, SM.t('doc.lint.sumNoBase', { name: 'restCycles', base: 'rest' }), SM.t('doc.lint.sumNoBase.fix', { base: 'rest' })]
    ], 'a sum whose slider is missing, one the suit can not read, one of a colour, the beat without bpm, half of a product, and a Cycles');
    var wobble = fixed('wobblePhase', list[0], sums, a);
    same([wobble.text, uniformNamed(wobble.animation, 'wobble')], [sums, { name: 'wobble', perFin: false, type: 'float', value: 0.5, min: 0, max: 1, step: 0.01 }],
        'the fix adds the slider to the config entry and leaves the file alone');
    same(uniformNamed(fixed('bpmPhase', list[3], sums, a).animation, 'bpm'), util.deepClone(kit.standardSuit.bpm), 'bpm comes with its standard range');
    var whole = withSliders([slider('wobble'), slider('tint'), slider('x'), slider('y'), slider('rest', 'int'), util.deepClone(kit.standardSuit.bpm)]);
    same(issuesOf('sums with their sliders', 'sumNoBase', sums, whole).map(function (i) { return i.line; }), [5], 'with every slider in place only the name the suit can not read is left');
    var perFin = withSliders([{ name: 'wobble', perFin: true, left: { type: 'float', value: 1, min: 0, max: 2, step: 0.1 }, right: { type: 'float', value: 2, min: 0, max: 2, step: 0.1 } }]);
    quiet('a per fin slider as the base', 'sumNoBase', tiny(['uniform float wobblePhase;'], ['fragColor = vec4(wobblePhase);']), perFin);
    quiet('a sum nobody reads', 'sumNoBase', tiny(['uniform float wobblePhase;'], ['fragColor = vec4(1.0);']));

    // noSlider
    var plain = tiny(['uniform float speed;', 'uniform vec3 tint;', 'uniform mat2 turnIt;', 'uniform float levels[4];', 'uniform int steps;', 'uniform float spare;', 'uniform float iTime;'],
        ['fragColor = vec4(speed + tint.x + turnIt[0][0] + levels[0] + float(steps) + iTime);']);
    var miss = issuesOf('uniforms without sliders', 'noSlider', plain);
    same(miss.map(function (i) { return [i.line, i.fix ? i.fix.label : '']; }), [
        [4, SM.t('doc.lint.noSlider.fix', { name: 'speed' })], [5, SM.t('doc.lint.noSlider.fix', { name: 'tint' })], [6, ''], [7, ''], [8, SM.t('doc.lint.noSlider.fix', { name: 'steps' })]
    ], 'every uniform the shader reads and the config entry does not know. A built-in and one nobody reads are fine');
    same([miss[2].message, miss[3].message], [SM.t('doc.lint.noSlider.type', { name: 'turnIt', type: 'mat2' }), SM.t('doc.lint.noSlider.type', { name: 'levels', type: 'float[]' })],
        'a type the suit can not fill is said to be one');
    var cfg = emptyAnimation();
    [miss[0], miss[1], miss[4]].forEach(function (i) { cfg = fixed('noSlider ' + i.line, i, plain, cfg).animation; });
    same(cfg.uniforms, [
        { name: 'speed', perFin: false, type: 'float', value: 0.5, min: 0, max: 1, step: 0.01 },
        { name: 'tint', perFin: false, type: 'vec3', value: [1, 1, 1], min: 0, max: 1, step: 0.01 },
        { name: 'steps', perFin: false, type: 'int', value: 0, min: 0, max: 10, step: 1 }
    ], 'the fixes add sliders with the usual defaults');
    same(issuesOf('uniforms with sliders', 'noSlider', plain, cfg).map(function (i) { return i.line; }), [6, 7], 'what is left are the two the suit can not fill');
    var settledLight = doc.settle(LIGHTHOUSE, emptyAnimation());
    quiet('a tool-made file after settling', 'noSlider', settledLight.text, settledLight.animation);
    same(issuesOf('a tool-made file before settling', 'noSlider', LIGHTHOUSE, emptyAnimation()).map(function (i) { return i.line; }),
        [lineOf(LIGHTHOUSE, 'uniform vec3  mainColor;'), lineOf(LIGHTHOUSE, 'uniform float glowAmount;')], 'before it, the lint sees the same two the settling adds');

    // underscore
    var under = tiny(['uniform float spin_speed;', 'uniform float my_other_one;'], ['fragColor = vec4(spin_speed);']);
    var named = withSliders([slider('spin_speed'), slider('in_config_only'), slider('fine')]);
    var u = issuesOf('names with an underscore', 'underscore', under, named);
    same(u.map(function (i) { return [i.line, i.message, i.fix]; }), [
        [0, SM.t('doc.lint.underscore', { name: 'in_config_only', better: 'inConfigOnly' }), undefined],
        [4, SM.t('doc.lint.underscore', { name: 'spin_speed', better: 'spinSpeed' }), undefined]
    ], 'a name of the config entry and one the file reads are each said once, with a better name. One nobody reads is left alone');
    quiet('names without one', 'underscore', tiny(['uniform float spinSpeed;', 'uniform float a_bPhase;'], ['fragColor = vec4(spinSpeed + a_bPhase);']), withSliders([slider('spinSpeed'), slider('a'), slider('b')]));

    // shadertoyName
    SM.engine.shadertoyNames.forEach(function (name) {
        var i = fires(name, 'shadertoyName', 4, false, tiny(['uniform float ' + name + ';'], ['fragColor = vec4(' + name + ');']));
        same(i.message, SM.t(name === 'iFrame' ? 'doc.lint.shadertoyName.frame' : 'doc.lint.shadertoyName', { name: name }), name + ': the message names it');
        quiet(name + ' nobody reads', 'shadertoyName', tiny(['uniform float ' + name + ';'], ['fragColor = vec4(1.0);']));
        quiet(name + ' needs no slider', 'noSlider', tiny(['uniform float ' + name + ';'], ['fragColor = vec4(' + name + ');']));
    });
    quiet('the names of the suit', 'shadertoyName', tiny(['uniform float iTime;', 'uniform vec2 iResolution;'], ['fragColor = vec4(iTime + iResolution.x);']));
    check(/"frame"/.test(SM.t('doc.lint.shadertoyName.frame', { name: 'iFrame' })), 'iFrame is told what the suit calls it');

    // fragCoord
    var frag = tiny(['uniform vec2 iResolution;'], [
        'vec2 uv = gl_FragCoord.xy / iResolution;   // gl_FragCoord in a comment',
        '// gl_FragCoord in a comment line',
        'float z = gl_FragCoord.z + gl_FragCoord.x + gl_FragCoord . y;',
        'vec4 all = gl_FragCoord;',
        'fragColor = vec4(uv, z, all.w);'
    ]);
    var fc = issuesOf('gl_FragCoord', 'fragCoord', frag, withSliders([]));
    same(fc.map(function (i) { return [i.line, i.fix.label]; }), [[10, SM.t('doc.lint.fragCoord.fix')], [12, SM.t('doc.lint.fragCoord.fix')], [13, SM.t('doc.lint.fragCoord.fix')]],
        'one warning for each line of code that reads it, none for a comment');
    var better = fixed('gl_FragCoord', fc[0], frag);
    sameText(better.text, frag.replace('vec2 uv = gl_FragCoord.xy / iResolution;', 'vec2 uv = v_fragCoord.xy / iResolution;')
        .replace('float z = gl_FragCoord.z + gl_FragCoord.x + gl_FragCoord . y;', 'float z = vec4(v_fragCoord, 0.0, 1.0).z + v_fragCoord.x + v_fragCoord . y;')
        .replace('vec4 all = gl_FragCoord;', 'vec4 all = vec4(v_fragCoord, 0.0, 1.0);'),
    'one fix changes every place: x and y are read from v_fragCoord, the rest from a vec4 made of it. Comments stay');
    quiet('v_fragCoord', 'fragCoord', better.text);
    compileLater('lint: gl_FragCoord before the fix', frag);
    compileLater('lint: gl_FragCoord after the fix', better.text);
    fires('gl_FragCoord in a file without v_fragCoord', 'fragCoord', 7, false,
        ['#version 300 es', 'precision highp float;', 'uniform vec2 iResolution;', 'out vec4 fragColor;', '', 'void main() {', '    fragColor = vec4(gl_FragCoord.xy / iResolution, 0.0, 1.0);', '}', ''].join('\n'));

    // eventsScale
    var events = tiny([], ['fragColor = vec4(1.0);']).replace('precision highp float;\n', 'precision highp float;\n// @events: {"boop": true}\n');
    var ev = fires('@events at half scale', 'eventsScale', 3, true, events, withSliders([], [], { renderScale: 0.5 }));
    check(ev.message.indexOf('0.5') > 0, 'the message says the scale of the animation');
    var full = fixed('@events at half scale', ev, events, withSliders([], [], { renderScale: 0.5 }));
    same([full.text, full.animation.renderScale], [events, 1], 'the fix sets the render scale to 1 and leaves the file alone');
    quiet('@events at scale 1', 'eventsScale', events, withSliders([], [], { renderScale: 1 }));
    quiet('@events without a scale', 'eventsScale', events, { uniforms: [], resources: [] });
    quiet('half scale without @events', 'eventsScale', tiny([], ['fragColor = vec4(1.0);']), withSliders([], [], { renderScale: 0.5 }));

    // audioTop
    var hex = BUILT.hexBeacon;
    var top = fires('a file made for 6000 Hz on a suit at 8000 Hz', 'audioTop', lineOf(hex.text, 'const float AUDIO_TOP_HZ'), true, hex.text, hex.animation, { audioTopHz: 8000 });
    check(top.message.indexOf('6000.0') > 0 && top.message.indexOf('8000.0') > 0, 'the message has both numbers');
    var tuned = fixed('AUDIO_TOP_HZ', top, hex.text, hex.animation, { audioTopHz: 8000 });
    sameText(tuned.text, hex.text.replace('AUDIO_TOP_HZ = 6000.0;', 'AUDIO_TOP_HZ = 8000.0;'), 'the fix writes the number of the suit');
    sameText(tuned.text, BUILT.hexBeacon.text === hex.text ? starters.list[1].build({ audioTopHz: 8000 }).text : '', 'which is what the starter gives for that suit');
    quiet('the number of the suit', 'audioTop', hex.text, hex.animation, { audioTopHz: 6000 });
    quiet('no number from the suit', 'audioTop', hex.text, hex.animation);
    quiet('a hair off', 'audioTop', hex.text, hex.animation, { audioTopHz: 6000.04 });
    quiet('a file that does not listen', 'audioTop', BUILT.radar.text, BUILT.radar.animation, { audioTopHz: 8000 });
    var own5 = tiny(['const float AUDIO_TOP_HZ = 5000.0;'], ['fragColor = vec4(AUDIO_TOP_HZ);']);
    var t5 = fires('a hand written file with its own number', 'audioTop', 4, true, own5);
    sameText(fixed('a hand written AUDIO_TOP_HZ', t5, own5).text, own5.replace('5000.0', '6000.0'), 'the fix changes the number and nothing else');
});

group('lint: good to know (info)', function () {
    // unusedSlider
    var hex = BUILT.hexBeacon;
    var more = copyOf(hex.animation);
    more.uniforms.push(slider('leftover'));
    var un = fires('a slider nobody reads', 'unusedSlider', 0, true, hex.text, more);
    same([un.message, un.fix.label], [SM.t('doc.lint.unusedSlider', { name: 'leftover' }), SM.t('doc.lint.unusedSlider.fix', { name: 'leftover' })], 'it is named, and so is its fix');
    var less = fixed('a slider nobody reads', un, hex.text, more);
    same([less.text, less.animation], [hex.text, hex.animation], 'the fix takes it out of the config entry');
    var declared = hex.text.replace('uniform float audioReact;\n', 'uniform float audioReact;\nuniform float leftover;\n');
    var un2 = fires('a slider that is declared and not read', 'unusedSlider', lineOf(declared, 'uniform float leftover;'), true, declared, more);
    sameText(fixed('a declared slider nobody reads', un2, declared, more).text, hex.text, 'the fix takes its line out too when it is written the tool\'s way');
    var mine = hex.text.replace('uniform float audioReact;\n', 'uniform float audioReact;\nuniform highp float leftover;   // mine\n');
    check(fixed('a slider on a line of the person', issuesOf('x', 'unusedSlider', mine, more)[0], mine, more).text.indexOf('uniform highp float leftover;   // mine') > 0,
        'a line the person wrote stays, only the config entry goes');
    quiet('the starter as it is', 'unusedSlider', hex.text, hex.animation);
    quiet('a slider read through its running total', 'unusedSlider', tiny(['uniform float spinPhase;', 'uniform float bpmPhase;', 'uniform float a_bPhase;', 'uniform float waitCycles;'],
        ['fragColor = vec4(spinPhase + bpmPhase + a_bPhase + waitCycles);']), withSliders([slider('spin'), util.deepClone(kit.standardSuit.bpm), slider('a'), slider('b'), slider('wait')]));
    same(issuesOf('a standard colour nobody reads', 'unusedSlider', BLANK.text, withSliders([Object.assign(util.deepClone(kit.standardSuit.mainColor), { value: [1, 0, 0] })])).length, 1,
        'a standard colour that was changed and is not read is reported, settling keeps it');

    // versionLine
    var late = '// a note on top\n\n' + hex.text;
    var v = fires('the version line on line 3', 'versionLine', 3, true, late, hex.animation);
    check(v.message.indexOf('line 3') > 0, 'the message says where it is');
    var first = fixed('the version line on line 3', v, late, hex.animation);
    sameText(first.text, '#version 300 es\n// a note on top\n\n' + hex.text.replace('#version 300 es\n', ''), 'the fix moves it to line 1 and keeps every other line');
    same(first.animation, hex.animation, 'and leaves the config entry alone');
    quiet('the version line on line 1', 'versionLine', hex.text, hex.animation);
    quiet('no version line', 'versionLine', hex.text.replace('#version 300 es\n', ''), hex.animation);
    var end = 'void main() {}\n#version 300 es';
    sameText(fixed('the version line as the last line', fires('the version line as the last line', 'versionLine', 2, true, end), end).text, '#version 300 es\nvoid main() {}', 'a version line at the very end moves too');
    var winEnd = 'void main() {}\r\n#version 300 es';
    sameText(doc.lint(winEnd, emptyAnimation())[0].fix.apply(winEnd, emptyAnimation()).text, '#version 300 es\r\nvoid main() {}', 'with Windows line ends as well');

    // feedbackCost
    var comet = BUILT.comet;
    var cost = fires('Comet', 'feedbackCost', lineOf(comet.text, 'uniform sampler2D prevFrame;'), false, comet.text, comet.animation);
    check(/prevFrame/.test(cost.message) && /costs more/.test(cost.message), 'it says what the suit does then');
    quiet('a file that only declares prevFrame', 'feedbackCost', tiny(['uniform sampler2D prevFrame;'], ['fragColor = vec4(1.0);']));
    quiet('a file without it', 'feedbackCost', hex.text, hex.animation);

    // oldRenderer
    function lacks(what, text, a) {
        quiet(what + ', newer engine', 'oldRenderer', text, a, { knows: NEWER });
        quiet(what + ', engine not known', 'oldRenderer', text, a);
        var list = issuesOf(what + ', older engine', 'oldRenderer', text, a, { knows: OLDER });
        same(list.length, 1, what + ': one entry says it all');
        return list[0];
    }
    var beacon = lacks('Hex beacon', hex.text, hex.animation);
    check(/yet: boops \(iBoopTime\), running totals \(spinSpeedPhase\), rainbow sliders, the suit colour\./.test(beacon.message) && beacon.line > 0 && !beacon.fix, 'it names what is missing: ' + beacon.message);
    check(/trails \(prevFrame\)/.test(lacks('Comet', comet.text, comet.animation).message), 'trails need the last frame');
    var pic = doc.addLayer(BLANK.text, BLANK.animation, 'picture');
    pic.animation.resources[0].file = 'logo.png';
    check(/yet: pictures \(uPicture\)\./.test(lacks('a picture', pic.text, pic.animation).message), 'pictures');
    var glow = slider('glow');
    glow.rainbow = true;
    glow.externalColor = true;
    check(/yet: rainbow sliders, the suit colour\./.test(lacks('flags of a slider', tiny(['uniform float glow;'], ['fragColor = vec4(glow);']), withSliders([glow])).message), 'and what a slider can do');
    check(/faces, sensors and the date \(iFace\)/.test(lacks('a face', tiny(['uniform float iFace;'], ['fragColor = vec4(iFace);'])).message), 'other inputs');
    quiet('a shader any engine can run', 'oldRenderer', tiny(['uniform float glow;'], ['fragColor = vec4(glow);']), withSliders([slider('glow')]), { knows: OLDER });

    // all of it
    same(Object.keys(lintSeen).sort(), Object.keys(LINT_LEVELS).sort(), 'every code there is fired in these checks');
    same(doc.lint(hex.text, hex.animation), [], 'a starter has nothing to report');
    function flat(list) { return list.map(function (i) { return [i.level, i.code, i.message, i.line, i.fix ? i.fix.label : '']; }); }
    same(flat(doc.lint(hex.text, null)), flat(doc.lint(hex.text, { uniforms: [], resources: [] })), 'no config entry is an empty one');
    check(doc.lint(hex.text, null).length >= 6, 'and then a starter misses everything it needs');
    same(doc.lint('', emptyAnimation()), [], 'an empty file has nothing to report');
    var before = copyOf(more);
    doc.lint(declared, more, { audioTopHz: 8000 }).forEach(function (i) { if (i.fix) { i.fix.apply(declared, more); } });
    same(more, before, 'neither the lint nor a fix writes into the config entry it is given');
    // a fix still works when the file changed after the lint ran
    var stale = un2.fix.apply(BLANK.text, more);
    same([stale.text, uniformNamed(stale.animation, 'leftover')], [BLANK.text, undefined], 'a fix reads the file it is given, not the one the lint saw');
    var gone = fires('iTime as vec2 again', 'builtinType', 4, true, tiny(['uniform vec2 iTime;'], ['fragColor = vec4(iTime.x);']));
    same(gone.fix.apply(PLASMA, emptyAnimation()).text, PLASMA, 'and does nothing when its trouble is not there');
});

// ---- the animations the repo already has, written by hand

// a text without its comments, done the plain way. It is here to check the
// parser against something that is not the parser.
function withoutComments(text) {
    var code = '';
    var i = 0;
    while (i < text.length) {
        var two = text.substr(i, 2);
        var end;
        if (two === '//') {
            end = text.indexOf('\n', i);
            i = end < 0 ? text.length : end;
        } else if (two === '/*') {
            end = text.indexOf('*/', i + 2);
            end = end < 0 ? text.length : end + 2;
            code += text.slice(i, end).replace(/[^\n]/g, ' ');
            i = end;
        } else {
            code += text.charAt(i);
            i++;
        }
    }
    return code;
}

// every uniform of a file, found with a pattern
function uniformsThePlainWay(text) {
    var code = withoutComments(text);
    var found = [];
    var re = /\buniform\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)\s+([^;]+);/g;
    var m;
    while ((m = re.exec(code)) !== null) {
        m[2].split(',').forEach(function (part) {
            var name = /^\s*(\w+)/.exec(part);
            if (name) { found.push(name[1] + ':' + m[1]); }
        });
    }
    return found;
}

var SHADER_DIR = path.join(__dirname, '..', '..', '..', 'assets', 'shaders');

function shaderFiles(folder) {
    var dir = path.join(SHADER_DIR, folder);
    var names;
    try { names = fs.readdirSync(dir); } catch (e) { return []; }
    return names.filter(function (n) { return /\.glsl$/.test(n); }).sort().map(function (n) { return { name: folder + '/' + n, text: fs.readFileSync(path.join(dir, n), 'utf8') }; });
}

(function () {
    var animations = shaderFiles('animations');
    var others = shaderFiles('transition');
    if (!animations.length) {
        console.log('SKIP the animations of the repo: assets/shaders/animations is not here, so no hand written file of the suit was read');
        return;
    }
    group('the ' + animations.length + ' animations of the repo: read as hand written files and left alone', function () {
        var withUniforms = 0;
        var listeners = 0;
        animations.concat(others).forEach(function (file) {
            var text = file.text;
            var D = doc.parse(text);
            same([D.format, D.problems, D.layers, D.background], [0, [], [], null], file.name + ': a file the tool did not make, and that is no problem');
            same(D.uniforms.map(function (u) { return u.name + ':' + u.type; }), uniformsThePlainWay(text), file.name + ': every uniform is found');
            D.uniforms.forEach(function (u) {
                check(text.slice(0, u.start).split('\n').length === u.line && /\buniform\b/.test(text.split('\n')[u.line - 1]), file.name + ': the line of ' + u.name + ' is the line its declaration starts on');
                check(new RegExp('\\b' + u.name + '\\b').test(text.slice(u.start, u.end)) && /^uniform\b/.test(text.slice(u.start, u.end)) && /;$/.test(text.slice(u.start, u.end)),
                    file.name + ': the offsets of ' + u.name + ' are those of its declaration');
                same(u.sampler, /^sampler/.test(u.type), file.name + ': ' + u.name + ' is a sampler or not');
            });
            if (D.uniforms.length) { withUniforms++; }
            var done = doc.settle(text, frozen(emptyAnimation()));
            check(done.text === text, file.name + ': settling changes its text');
            same(done.animation.uniforms, [], file.name + ': settling adds no suit slider without asking');
            var plain = withoutComments(text);
            var hears = /\buniform\s+sampler2D\s+iChannel0\s*;/.test(plain) && plain.split(/\biChannel0\b/).length > 2;
            same(done.animation.resources, hears ? [{ name: 'iChannel0', type: 'audio' }] : [], file.name + ': the only thing settling adds is the sound of a file that reads it');
            if (hears) { listeners++; }
            same(doc.settle(done.text, done.animation).animation, done.animation, file.name + ': and that is done after one go');
            var twin = doc.preview(text);
            same([twin.knobs, twin.sums, twin.source.split('\n').length], [[], [], text.split('\n').length], file.name + ': its twin has no numbers and the same lines');
            if (/^\s*#\s*version\b/.test(text.split('\n')[0])) { check(twin.source === text && twin.toFileLine(7) === 7, file.name + ': with the version line first the twin is the file'); }
            var issues = doc.lint(text, emptyAnimation());
            check(issues.every(function (i) { return own(LINT_LEVELS, i.code) && i.line >= 0 && i.line <= text.split('\n').length; }), file.name + ': the lint knows what it reports');
            issues.forEach(function (i) {
                if (!i.fix) { return; }
                var got = i.fix.apply(text, emptyAnimation());
                check(typeof got.text === 'string' && Array.isArray(got.animation.uniforms), file.name + ': the fix of ' + i.code + ' gives a text and a config entry');
            });
            ['setKnob', 'setBackground', 'renameLayer', 'setOff', 'moveLayer', 'layerText'].forEach(function (fn) {
                same(refusal(function () { doc[fn](text, 'x', 'y', 1); }), 'format', file.name + ': ' + fn + ' says that this file has no layers');
            });
        });
        check(withUniforms >= animations.length - 2, 'nearly every animation has uniforms, ' + withUniforms + ' of ' + (animations.length + others.length) + ' files');
        check(listeners >= 3, 'some of them listen to the sound, ' + listeners);
    });

    group('starters: a new file does not land on one the suit already has', function () {
        var taken = animations.map(function (f) { return f.name.replace(/^animations\//, ''); });
        starters.list.forEach(function (s) {
            var a = BUILT[s.id].animation;
            check(taken.indexOf(a.leftShader) < 0 && taken.indexOf(a.rightShader) < 0, s.id + ': ' + a.leftShader + ' is already an animation of the repo');
        });
    });
})();

// ---- the house rules, for the three files of this part

group('house rules: the files of this part', function () {
    ['js/doc.js', 'js/starters.js', 'tests/test_doc.js'].forEach(function (name) {
        var text = fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
        var lines = text.split('\n');
        check(!DASHES.test(text), name + ' holds an em dash or an en dash');
        check(text.indexOf('\t') < 0 && !/[ \t]+$/m.test(text), name + ' has a tab or a line that ends in a space');
        check(/^\s*'use strict';$/m.test(text), name + ' is in strict mode');
        var bad = lines.filter(function (l) { return /^\s*\/\//.test(l) && l.indexOf(';') >= 0; });
        check(bad.length === 0, name + ' has a comment line with a semicolon: ' + bad[0]);
        // a comment behind code: two slashes that no string holds
        var trailing = lines.filter(function (l) {
            var at = l.search(/\S\s+\/\/ /);
            if (at < 0 || /^\s*\/\//.test(l)) { return false; }
            var before = l.slice(0, at + 1);
            if ((before.match(/'/g) || []).length % 2 || (before.match(/"/g) || []).length % 2) { return false; }
            return l.slice(at + 1).indexOf(';') >= 0;
        });
        check(trailing.length === 0, name + ' has a comment behind code with a semicolon: ' + trailing[0]);
        check(lines.every(function (l) { return (l.length - l.replace(/^ +/, '').length) % 4 === 0; }), name + ' is indented by 4 spaces');
        check(text.charAt(text.length - 1) === '\n' && text.indexOf('\r') < 0, name + ' ends with a line break and has no Windows line ends');
        // plain ES2017, and nothing that runs text as code or writes it into the page
        check(!/\(\?<[=!]/.test(text.replace(/'[^'\n]*'/g, "''")), name + ' uses a lookbehind, which is newer than ES2017');
        check(!/\(\?<[A-Za-z]/.test(text.replace(/'[^'\n]*'/g, "''")), name + ' uses a named group, which is newer than ES2017');
        check(!/\?\?|\?\.[A-Za-z_(\[]/.test(text.replace(/'[^'\n]*'/g, "''").replace(/\/[^\/\n]+\/[gimsuy]*/g, '')), name + ' uses one of the question mark operators, which are newer than ES2017');
        if (name !== 'tests/test_doc.js') {
            check(!/\beval\s*\(|\bnew Function\b|\binnerHTML\b|\bfetch\s*\(|XMLHttpRequest|\bimport\s*\(/.test(text), name + ' runs text as code, writes it into the page or talks to the network');
            check(/^\(function \(root\) \{\n {4}'use strict';\n/m.test(text) && /\n {4}if \(typeof module !== 'undefined' && module\.exports\) \{ module\.exports = SM\.\w+; \}\n\}\)\(typeof window !== 'undefined' \? window : globalThis\);\n$/.test(text),
                name + ' is one function that adds to SM and hands its part to require()');
            // every word a person reads goes through SM.t, and every key that is asked for is there
            var asked = text.match(/SM\.t\('[^']+'/g) || [];
            asked.forEach(function (call) {
                var key = call.slice(6, -1);
                check(own(SM.strings.tables.en, key) || /\.$/.test(key), name + ' asks for the words "' + key + '", which nobody registered');
            });
        }
    });
    check(require(path.join(JS_DIR, 'doc.js')) === SM.doc && require(path.join(JS_DIR, 'starters.js')) === SM.starters, 'both files hand their part to require()');
    same(Object.keys(SM.doc).sort(), ['addLayer', 'bindKnob', 'duplicateLayer', 'layerText', 'lint', 'moveLayer', 'nameProblem', 'newDocument', 'parse', 'preview', 'removeLayer',
        'renameLayer', 'replaceLayer', 'resetLayer', 'retitle', 'setBackground', 'setKnob', 'setOff', 'setSpec', 'settle', 'unbindKnob'], 'SM.doc has the functions the page calls, and nameProblem');

    // the words of this part
    var table = SM.strings.tables.en;
    var keys = Object.keys(table).filter(function (k) { return /^(doc|starters)\./.test(k); });
    check(keys.length > 80, 'this part registered its words, ' + keys.length);
    keys.forEach(function (k) {
        var words = table[k];
        check(typeof words === 'string' && words.length > 0 && words === words.trim() && words.indexOf('  ') < 0 && !DASHES.test(words) && words.indexOf(';') < 0 && !/[\t\n\r]/.test(words),
            'the words of ' + k + ' are tidy and keep to the house rules: ' + words);
        check(!/\b(?:color|colors|colored|center|centered|gray|behavior|favorite|neighbor)\b/i.test(words), 'the words of ' + k + ' use British spelling: ' + words);
        check(!/\buniforms?\b|\bdisplays?\b|\bknobs?\b/i.test(words.replace(/\{\w+\}/g, '')), 'the words of ' + k + ' speak of suit sliders, numbers and fins: ' + words);
    });
    // every key that takes a name really uses it
    ['doc.error.noLayer', 'doc.error.noKnob', 'doc.error.kind', 'doc.error.handWritten', 'doc.error.notBound', 'doc.error.alwaysBound', 'doc.error.cantBind', 'doc.error.bindType',
        'doc.error.bindRefused', 'doc.error.bindTaken', 'doc.name.reserved', 'doc.name.taken'].forEach(function (k) {
        check(/\{\w+\}/.test(table[k]), k + ' names what it is about');
    });
    ['format', 'noLayer', 'noKnob', 'noBackground', 'kind', 'handWritten', 'notBound', 'alwaysBound', 'cantBind', 'bindType', 'bindRefused', 'bindTaken'].forEach(function (code) {
        check(own(table, 'doc.error.' + code), 'the refusal "' + code + '" has words');
    });
});

// what an edit refuses with is an Error with a code and words a person can read
group('edits: a refusal is an Error with a code and a message', function () {
    var hex = BUILT.hexBeacon;
    var hand = doc.replaceLayer(hex.text, hex.animation, 'core', '    // ---- core\n    {\n        col += 0.0;\n    }');
    var pic = doc.addLayer(hex.text, hex.animation, 'picture');
    var odd = hex.text.replace('vec3 col = vec3(0.01, 0.015, 0.03);', 'vec3 col = vec3(uv, 0.03);');
    var cases = {
        format: function () { doc.setKnob(PLASMA, 'ring', 'size', 1); },
        noLayer: function () { doc.layerText(hex.text, 'nobody'); },
        noKnob: function () { doc.setKnob(hex.text, 'ring', 'nothing', 1); },
        noBackground: function () { doc.setBackground(odd, [0, 0, 0]); },
        kind: function () { doc.addLayer(hex.text, hex.animation, 'blob'); },
        handWritten: function () { doc.setSpec(hand.text, hand.animation, 'core', blocks.defaultSpec('hexagon')); },
        notBound: function () { doc.unbindKnob(hex.text, hex.animation, 'ring', 'size'); },
        alwaysBound: function () { doc.unbindKnob(pic.text, pic.animation, 'picture', 'image'); },
        cantBind: function () { doc.bindKnob(LIGHTHOUSE, emptyAnimation(), 'lamp', 'hollow'); },
        bindType: function () { doc.bindKnob(hex.text, hex.animation, 'ring', 'size', { uniform: 'mainColor' }); },
        bindRefused: function () { doc.bindKnob(hex.text, hex.animation, 'ring', 'size', { uniform: 'iTime' }); },
        bindTaken: function () { doc.bindKnob(hex.text, hex.animation, 'ring', 'size', { uniform: 'sizeBass' }); },
        taken: function () { doc.renameLayer(hex.text, 'ring', 'core'); },
        reserved: function () { doc.renameLayer(hex.text, 'ring', 'kit'); },
        empty: function () { doc.renameLayer(hex.text, 'ring', ''); },
        shape: function () { doc.renameLayer(hex.text, 'ring', 'a+b'); }
    };
    Object.keys(cases).forEach(function (code) {
        var thrown = null;
        try { cases[code](); } catch (e) { thrown = e; }
        check(thrown instanceof Error && thrown.code === code, 'the refusal ' + code + ' is an Error with that code, got ' + (thrown ? thrown.code + ': ' + thrown.message : 'nothing'));
        check(!!thrown && cleanWords(thrown.message) && /[.]$/.test(thrown.message) && !/\{\w+\}/.test(thrown.message) && thrown.message.indexOf('doc.') < 0,
            'the refusal ' + code + ' has a message a person can read: ' + (thrown && thrown.message));
    });
    // every edit says so when the file is not the tool's, and none of them changes what it is handed
    var a = frozen(hex.animation);
    var edits = {
        setKnob: function (t) { return doc.setKnob(t, 'ring', 'size', 0.2); },
        setBackground: function (t) { return doc.setBackground(t, [0, 0, 0]); },
        addLayer: function (t) { return doc.addLayer(t, a, 'circle'); },
        removeLayer: function (t) { return doc.removeLayer(t, a, 'ring'); },
        moveLayer: function (t) { return doc.moveLayer(t, 'ring', 1); },
        duplicateLayer: function (t) { return doc.duplicateLayer(t, a, 'ring'); },
        renameLayer: function (t) { return doc.renameLayer(t, 'ring', 'halo'); },
        setSpec: function (t) { return doc.setSpec(t, a, 'ring', blocks.defaultSpec('hexagon')); },
        setOff: function (t) { return doc.setOff(t, 'ring', true); },
        resetLayer: function (t) { return doc.resetLayer(t, a, 'ring'); },
        layerText: function (t) { return doc.layerText(t, 'ring'); },
        replaceLayer: function (t) { return doc.replaceLayer(t, a, 'ring', '    // ---- ring\n    {\n    }'); },
        bindKnob: function (t) { return doc.bindKnob(t, a, 'ring', 'size'); },
        unbindKnob: function (t) { return doc.unbindKnob(t, a, 'ring', 'colour'); }
    };
    Object.keys(edits).forEach(function (name) {
        same(refusal(function () { edits[name](PLASMA); }), 'format', name + ' on a file the tool did not make');
        same(refusal(function () { edits[name](''); }), 'format', name + ' on an empty file');
        var out = null;
        try { out = edits[name](hex.text); } catch (e) { check(false, name + ' on a starter threw ' + e.stack); }
        check(out !== null && (typeof out === 'string' || typeof out.text === 'string'), name + ' on a starter gives a text');
    });
    same(a, hex.animation, 'no edit writes into the config entry it is handed');
});

// ---- what comes in from outside: config entries and options that are not what they should be

group('settle, lint and the edits: an odd config entry or odd options do not stop them', function () {
    var hex = BUILT.hexBeacon;
    var oddEntries = [
        undefined, null, 5, 'text', [], true,
        { uniforms: null, resources: null },
        { uniforms: 'x', resources: 7 },
        {
            uniforms: [null, 5, 'x', [], {}, { name: 5 }, { name: 'a' }, { name: 'b', perFin: true }, { name: 'c', perFin: true, left: null, right: 4 },
                { name: 'mainColor', type: 'float', value: 'x' }, { name: 'bpm', type: 'vec3', value: [1, 2, 3] }, { name: 'spinSpeed', perFin: true, left: { type: 'float', value: null } },
                { name: 'audioReact', value: {} }, { name: 'spin_speed' }, { name: '' }, { name: 'iTime', type: 'float', value: 1 }, { name: 'spinSpeedPhase', type: 'float', value: 1 },
                { name: 'iChannel0', type: 'float' }],
            resources: [null, 3, 'r', {}, { name: 7 }, { name: 'iChannel0' }, { name: 'iChannel0', type: 'image' }, { name: 'uPicture' }, { name: 'prevFrame', type: 'image', file: 'x.png' },
                { name: 'mainColor', type: 'image', file: '' }],
            renderScale: 'big', key: 5, name: null
        }
    ];
    var oddOptions = [undefined, null, 5, 'x', {}, { audioTopHz: 'abc' }, { audioTopHz: NaN }, { audioTopHz: -1 }, { audioTopHz: null }, { audioTopHz: 0 }, { audioTopHz: Infinity }, { audioTopHz: {} }];
    var texts = [hex.text, BUILT.comet.text, PLASMA, 'uniform sampler2D iChannel0; void main() { texture(iChannel0, vec2(0.0)); }', ''];
    var known = ['format', 'noLayer', 'noKnob', 'noBackground', 'kind', 'handWritten', 'notBound', 'alwaysBound', 'cantBind', 'bindType', 'bindRefused', 'bindTaken'];
    var calls = 0;
    // a call may refuse with one of its own errors, anything else is a bug
    function go(what, fn) {
        calls++;
        try { return fn(); } catch (e) {
            if (!e || known.indexOf(e.code) < 0) { check(false, what + ' threw ' + (e && e.stack)); }
            return null;
        }
    }
    texts.forEach(function (text, t) {
        oddEntries.forEach(function (entry, a) {
            var before = json(entry);
            oddOptions.forEach(function (o, n) {
                var tag = 'text ' + t + ', config entry ' + a + ', options ' + n + ': ';
                var done = go(tag + 'settle', function () { return doc.settle(text, entry, o); });
                if (done) {
                    check(!done.crash && Array.isArray(done.animation.uniforms) && Array.isArray(done.animation.resources), tag + 'settle gives a text and a config entry with its two lists');
                    var twice = go(tag + 'settle twice', function () { return doc.settle(done.text, done.animation, o); });
                    check(!!twice && twice.text === done.text && json(twice.animation) === json(done.animation), tag + 'settle is done after one go');
                }
                var issues = go(tag + 'lint', function () { return doc.lint(text, entry, o); }) || [];
                check(!issues.crash, tag + 'the lint did not fall back on its safety net');
                issues.forEach(function (i) {
                    if (i.fix) { go(tag + 'the fix of ' + i.code, function () { return i.fix.apply(text, entry); }); }
                });
                go(tag + 'addLayer', function () { return doc.addLayer(text, entry, 'spectrum', o); });
                go(tag + 'addLayer picture', function () { return doc.addLayer(text, entry, 'picture', o); });
                go(tag + 'removeLayer', function () { return doc.removeLayer(text, entry, 'ring', o); });
                go(tag + 'duplicateLayer', function () { return doc.duplicateLayer(text, entry, 'ring', o); });
                go(tag + 'setSpec', function () { return doc.setSpec(text, entry, 'ring', blocks.defaultSpec('hexagon'), o); });
                go(tag + 'resetLayer', function () { return doc.resetLayer(text, entry, 'core', o); });
                go(tag + 'replaceLayer', function () { return doc.replaceLayer(text, entry, 'core', '    // ---- core\n    {\n        col += vec3(bass);\n    }', o); });
                go(tag + 'bindKnob', function () { return doc.bindKnob(text, entry, 'ring', 'size', o); });
                go(tag + 'bindKnob on a name of the config entry', function () { return doc.bindKnob(text, entry, 'ring', 'thickness', { perFin: true, uniform: 'c' }); });
                go(tag + 'bindKnob per fin', function () { return doc.bindKnob(text, entry, 'ring', 'thickness', { perFin: true, uniform: 'spinSpeed' }); });
                go(tag + 'unbindKnob', function () { return doc.unbindKnob(text, entry, 'ring', 'turnSpeed', o); });
                go(tag + 'unbindKnob colour', function () { return doc.unbindKnob(text, entry, 'ring', 'colour', o); });
            });
            same(json(entry), before, 'text ' + t + ', config entry ' + a + ': nothing wrote into what was handed over');
        });
    });
    check(calls > 5000, 'many calls were made, ' + calls);

    // a suit that listens up to an odd number gets the usual one
    same(doc.settle(BLANK.text, null).animation, { uniforms: [], resources: [] }, 'no config entry at all gives one with its two empty lists');
    ['loud', NaN, 0, -8000, 20, Infinity, 1e21, null, {}].forEach(function (hz) {
        var heard = doc.addLayer(BLANK.text, null, 'circle', { spec: { flags: ['filled'], follows: { size: ['highs'] }, binds: {} }, audioTopHz: hz });
        check(heard.text.indexOf('const float AUDIO_TOP_HZ = 6000.0;') > 0, 'an odd number for the top of the sound falls back on 6000: ' + String(hz));
        same(doc.lint(heard.text, heard.animation, { audioTopHz: hz }), [], 'and the lint does the same: ' + String(hz));
    });
    var high = doc.addLayer(BLANK.text, null, 'circle', { spec: { flags: ['filled'], follows: { size: ['highs'] }, binds: {} }, audioTopHz: 12345.678 });
    check(high.text.indexOf('const float AUDIO_TOP_HZ = 12345.7;') > 0, 'a number that makes sense is written with one decimal');
    quiet('a file made for that suit', 'audioTop', high.text, high.animation, { audioTopHz: 12345.678 });

    // numbers that are far too big, or no numbers at all, are written as numbers the file can hold
    var big = doc.setKnob(hex.text, 'ring', 'size', 1e30);
    same([knobNamed(layerNamed(big, 'ring'), 'size').literal, layerNamed(big, 'ring').managed, layerNamed(big, 'ring').knobs.length], ['1000000000.0', true, layerNamed(hex.text, 'ring').knobs.length],
        'a number that would need an exponent stops at a billion, and the layer keeps all its numbers');
    checkFile('Hex beacon with a number that is far too big', big, hex.animation);
    [Infinity, -Infinity, NaN, 'much', null, undefined, {}].forEach(function (x) {
        var t = doc.setKnob(hex.text, 'ring', 'size', x);
        check(layerNamed(t, 'ring').managed && layerNamed(t, 'ring').knobs.length === layerNamed(hex.text, 'ring').knobs.length, 'the layer keeps all its numbers when size is set to ' + String(x));
        var back = doc.setBackground(hex.text, [x, 0.5, x]);
        check(doc.parse(back).background !== null && doc.parse(back).background.rgb[1] === 0.5, 'the background stays a plain colour when it is set to ' + String(x));
    });
    same(doc.parse(doc.setBackground(hex.text, [1e30, -1e30, 0.25])).background.rgb, [1e9, -1e9, 0.25], 'a colour that is far too big stops at a billion too');
    var bars = doc.setKnob(BUILT.soundRing.text, 'bars', 'bars', Infinity);
    same(knobNamed(layerNamed(bars, 'bars'), 'bars').literal, '1000000000', 'a whole number as well');
    compileLater('Sound ring with a billion bars', bars);

    // newDocument with things that are not layers
    same(doc.newDocument().text, BLANK.text.replace('// Blank', '// ' + SM.t('doc.file.untitled')), 'a new file without anything said is the blank file without a name');
    same(doc.newDocument(5).text, doc.newDocument().text, 'and so is one made from something that is no description');
    same(doc.newDocument({ title: 'Blank', layers: 'none', background: 'red' }).text, BLANK.text, 'layers that are no list and a colour that is none are left out');
    same(refusal(function () { doc.newDocument({ layers: [null] }); }), 'kind', 'a layer that is nothing is refused by its kind');
    same(refusal(function () { doc.newDocument({ layers: [{ kind: 'blob' }] }); }), 'kind', 'and so is a kind nobody knows');
    var odd = doc.newDocument({ title: {}, layers: [{ kind: 'circle', name: 5, spec: 'x', values: { size: 'abc', at: [1], colour: null, bright: {} } }], background: [1, 'a'] });
    checkFile('a new file from a description full of odd things', odd.text, Object.assign(emptyAnimation(), odd.config));
    same(layerNames(odd.text), ['layer'], 'a name that is no name becomes "layer"');
});

group('safety nets: settle, preview and lint give a neutral answer when something in them breaks', function () {
    var hex = BUILT.hexBeacon;
    // options that blow up when they are read, which is the only way in from outside
    var trap = {};
    Object.defineProperty(trap, 'audioTopHz', { enumerable: true, get: function () { throw new Error('the options blew up'); } });
    var missing = hex.text.replace(/const float AUDIO_TOP_HZ = 6000\.0;[^\n]*\n\n/, '');
    check(missing !== hex.text && doc.settle(missing, hex.animation).text === hex.text, 'the file for this check misses a line that settling brings back');
    var kept = doc.settle(missing, frozen(hex.animation), trap);
    same([kept.text, kept.animation], [missing, hex.animation], 'settle hands the file back as it was');
    check(kept.crash instanceof Error && kept.crash.message === 'the options blew up' && Object.keys(kept).join() === 'text,animation', 'and keeps the error on the answer, out of sight');
    var none = doc.lint(hex.text, frozen(hex.animation), trap);
    check(Array.isArray(none) && none.length === 0 && none.crash instanceof Error, 'the lint reports nothing, and keeps the error the same way');
    // text that can not even be turned into a string
    var hostile = { toString: function () { throw new Error('no text'); } };
    same([doc.parse(hostile).text, doc.parse(hostile).format, doc.preview(hostile).source, doc.lint(hostile, null), doc.settle(hostile, null).text], ['', 0, '', [], ''],
        'a thing that is no text reads as an empty file');
    same([doc.parse(Object.create(null)).text, doc.nameProblem(hostile, 'ring')], ['', null], 'everywhere');
    // the parser has its net too: a catalogue that breaks does not take the page down
    var real = blocks.parseSpecLine;
    var D, twin, issues, done, refused;
    try {
        blocks.parseSpecLine = function () { throw new Error('the catalogue blew up'); };
        D = doc.parse(hex.text);
        twin = doc.preview(hex.text);
        issues = doc.lint(hex.text, hex.animation);
        done = doc.settle(hex.text, hex.animation);
        refused = refusal(function () { doc.setKnob(hex.text, 'ring', 'size', 0.2); });
    } finally {
        blocks.parseSpecLine = real;
    }
    same([D.format, D.problems, D.layers, D.text === hex.text], [0, [SM.t('doc.problem.crash')], [], true], 'the file is then shown as plain code, with a problem that says so');
    check(D.crash instanceof Error && D.crash.message === 'the catalogue blew up', 'the error is kept on the Doc, out of sight');
    same([twin.source === hex.text, twin.knobs, twin.sums, twin.toFileLine(3)], [true, [], [], 3], 'its twin is the file itself');
    check(Array.isArray(issues) && issues.length === 0 && issues.crash instanceof Error, 'the lint says nothing about a file it could not read, instead of blaming its suit sliders');
    same([done.text === hex.text, done.animation], [true, hex.animation], 'settling leaves the file and its config entry alone');
    same(refused, 'format', 'and an edit is refused');
    same([doc.parse(hex.text).format, doc.lint(hex.text, hex.animation)], [1, []], 'the next read is fine again');
});

// ---- compile everything that was gathered, a few at a time

function compileAll(list, done) {
    var results = new Array(list.length);
    var next = 0, running = 0, finished = 0;
    var limit = 8;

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
        current = { name: 'GLSL: every text compiles', count: 0, bad: [] };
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
        current = { name: 'GLSL: ' + jobs.length + ' programs through glslangValidator', count: 0, bad: [] };
        jobs.forEach(function (job, i) {
            var result = results[i];
            if (job.mustFail) {
                check(result.status !== 0 && /ERROR/.test(result.text), job.what + ': the compiler let it pass');
                return;
            }
            check(result.status === 0 && !/WARNING/.test(result.text), function () {
                return job.what + '\n  ' + compilerSays(job, result);
            });
        });
        report();
        finish();
    });
})();
