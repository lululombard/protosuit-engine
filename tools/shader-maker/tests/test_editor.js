// Tests for the code editor (js/editor.js) and its manual page
// (tests/editor_page.html). Run: node test_editor.js
// The plain functions are tested as they are. The DOM code runs against the
// strict stand-in of editor_fakedom.js, which throws on any DOM name it does
// not know. The files editor_checks_*.js and editor_fakedom.js belong to this
// one and are loaded by it.
'use strict';

const assert = require('assert');
const path = require('path');
const fs = require('fs');

const TOOL = path.join(__dirname, '..');
const SM = require(path.join(TOOL, 'js/core.js'));
const editor = require(path.join(TOOL, 'js/editor.js'));
const fake = require('./editor_fakedom.js');

let checks = 0;
function ok(cond, msg) {
    checks++;
    if (msg === undefined) { assert.ok(cond); } else { assert.ok(cond, msg); }
}
function eq(a, b, msg) {
    checks++;
    if (msg === undefined) { assert.deepStrictEqual(a, b); } else { assert.deepStrictEqual(a, b, msg); }
}
function group(name, fn) {
    fn();
    console.log('ok   ' + name);
}

function classesOf(line, inBlock) {
    return editor.tokenizeLine(line, !!inBlock).tokens.filter(function (t) { return t[0]; })
        .map(function (t) { return t[0] + ':' + t[1]; });
}
function apply(text, r) { return text.slice(0, r.from) + r.insert + text.slice(r.to); }
// "ab|cd" style: | is the caret, [ and ] wrap a selection
function mark(s) {
    var a = s.indexOf('['), b = s.indexOf(']');
    if (a >= 0) { return { text: s.replace('[', '').replace(']', ''), start: a, end: b - 1 }; }
    var c = s.indexOf('|');
    return { text: s.replace('|', ''), start: c, end: c };
}
function show(text, a, b) {
    if (a === b) { return text.slice(0, a) + '|' + text.slice(a); }
    return text.slice(0, a) + '[' + text.slice(a, b) + ']' + text.slice(b);
}
function run(fn, s) {
    var m = mark(s), r = fn(m.text, m.start, m.end);
    if (!r) { return null; }
    return show(apply(m.text, r), r.selStart, r.selEnd);
}

// ---------------------------------------------------------------- module shape
group('module shape', function () {
    ok(SM.editor === editor, 'module.exports is SM.editor');
    eq(typeof editor.create, 'function');
    eq(typeof editor.tokenizeLine, 'function');
    eq(SM.t('editor.label'), 'code');
    ok(SM.t('editor.markLine', { line: 3, message: 'x' }) === 'line 3: x');
});

// ---------------------------------------------------------------- colouring
group('colour classes', function () {
    eq(classesOf('// plain comment'), ['comment:// plain comment']);
    eq(classesOf('    // ---- ring: hexagon outline'), ['marker:// ---- ring: hexagon outline']);
    eq(classesOf('// ---- kit'), ['marker:// ---- kit']);
    eq(classesOf('    // @layer hexagon outline glow colour:mainColor'), ['layerline:// @layer hexagon outline glow colour:mainColor']);
    eq(classesOf('    // @layer'), ['layerline:// @layer']);
    eq(classesOf('    // @layers are fun'), ['comment:// @layers are fun'], 'a longer word is not a layer line');
    eq(classesOf('x = 1; // ---- not at the start'), ['number:1', 'comment:// ---- not at the start']);
    eq(editor.tokenizeLine('    // ---- a', false).kind, 'marker');
    eq(editor.tokenizeLine('    // @layer code', false).kind, 'layerline');
    eq(editor.tokenizeLine('    float a;', false).kind, '');
    eq(classesOf('#version 300 es'), ['preproc:#version 300 es']);
    eq(classesOf('  #define TAU 6.28 // two pi'), ['preproc:#define TAU 6.28 ', 'comment:// two pi']);
    eq(classesOf('precision highp float;'), ['keyword:precision', 'keyword:highp', 'type:float']);
    eq(classesOf('uniform sampler2D iChannel0;'), ['keyword:uniform', 'type:sampler2D', 'engine:iChannel0']);
    eq(classesOf('in vec2 v_fragCoord; out vec4 fragColor;'),
        ['keyword:in', 'type:vec2', 'engine:v_fragCoord', 'keyword:out', 'type:vec4', 'engine:fragColor']);
    eq(classesOf('vec4 old = texture(prevFrame, uv);'), ['type:vec4', 'builtinFn:texture', 'engine:prevFrame']);
    eq(classesOf('const bool on = true;'), ['keyword:const', 'type:bool', 'number:true']);
    eq(classesOf('float d = smoothstep(0.0, 1.0, length(uv)) * iBoop;'),
        ['type:float', 'builtinFn:smoothstep', 'number:0.0', 'number:1.0', 'builtinFn:length', 'engine:iBoop']);
    Object.keys(SM.engine.builtins).forEach(function (name) {
        eq(classesOf('x = ' + name + ';'), ['engine:' + name], name + ' is an engine input');
    });
    eq(classesOf('void main() {'), ['type:void']);
    eq(classesOf('constructor toString __proto__ hasOwnProperty valueOf'), [], 'object words stay plain');
    eq(classesOf('floaty vec22 iTimes mix_ _mix'), [], 'only whole words count');
});

group('numbers', function () {
    eq(classesOf('a = 12 + 12u + 0x1F + 0XaBu;'), ['number:12', 'number:12u', 'number:0x1F', 'number:0XaBu']);
    eq(classesOf('1.5 .5 1. 1e-3 2.0f 3.E+4 7e2'), ['number:1.5', 'number:.5', 'number:1.', 'number:1e-3', 'number:2.0f', 'number:3.E+4', 'number:7e2']);
    eq(classesOf('p.x + uv.y'), [], 'a dot before a letter is no number');
    eq(classesOf('size2 = smk3Size;'), [], 'digits inside a word are no number');
    eq(classesOf('1e'), ['number:1'], 'a lone e is not an exponent');
    eq(classesOf('-0.25'), ['number:0.25']);
    eq(classesOf('vec3(0.01, 0.015, 0.03)'), ['type:vec3', 'number:0.01', 'number:0.015', 'number:0.03']);
});

group('block comments', function () {
    eq(classesOf('a /* b */ c /* d'), ['comment:/* b */', 'comment:/* d']);
    eq(editor.tokenizeLine('a /* b */ c /* d', false).inBlock, true);
    eq(classesOf('still */ float x;', true), ['comment:still */', 'type:float']);
    eq(editor.tokenizeLine('all of it', true), { tokens: [['comment', 'all of it']], inBlock: true, kind: '' });
    eq(editor.tokenizeLine('', true), { tokens: [], inBlock: true, kind: '' });
    eq(editor.tokenizeLine('', false), { tokens: [], inBlock: false, kind: '' });
    eq(classesOf('// ---- marker', true), ['comment:// ---- marker'], 'inside a block comment nothing is a marker');
    eq(editor.tokenizeLine('/*/ x', false).inBlock, true, '/*/ does not close');
    eq(editor.tokenizeLine('//* x', false).inBlock, false, 'a line comment wins');
    eq(classesOf('#define A /* open'), ['preproc:#define A ', 'comment:/* open']);
    eq(editor.tokenizeLine('#define A /* open', false).inBlock, true);
    var all = editor.tokenize('a /*\nb\n*/ float c; // d');
    eq(all, [[['', 'a '], ['comment', '/*']], [['comment', 'b']], [['comment', '*/'], ['', ' '], ['type', 'float'], ['', ' c; '], ['comment', '// d']]]);
});

group('tokens lose nothing, blockAfter agrees (fuzz)', function () {
    var alphabet = ['/', '/', '*', '*', ' ', 'a', '1', '.', '#', '\t', 'e', '-', 'x', '0', 'float', 'iTime', '// ----', '// @layer', '{', ';'];
    var seed = 12345;
    function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
    var bad = 0;
    for (var n = 0; n < 30000; n++) {
        var len = Math.floor(rnd() * 12), line = '';
        for (var k = 0; k < len; k++) { line += alphabet[Math.floor(rnd() * alphabet.length)]; }
        for (var st = 0; st < 2; st++) {
            var r = editor.tokenizeLine(line, st === 1);
            var joined = r.tokens.map(function (t) { return t[1]; }).join('');
            if (joined !== line) { bad++; }
            if (r.inBlock !== editor.blockAfter(line, st === 1)) { bad++; }
            if (r.tokens.some(function (t) { return t[1] === ''; })) { bad++; }
        }
    }
    eq(bad, 0, 'every random line survives and both scanners agree');
});

// ---------------------------------------------------------------- key edits
group('Tab', function () {
    eq(run(editor.edits.indent, 'ab|cd'), 'ab    |cd');
    eq(run(editor.edits.indent, '|'), '    |');
    eq(run(editor.edits.indent, 'a[bc]d'), 'a    |d', 'a selection inside one line is replaced');
    eq(run(editor.edits.indent, 'on[e\ntw]o\nthree'), '    on[e\n    tw]o\nthree');
    eq(run(editor.edits.indent, '[one\ntwo\n]three'), '[    one\n    two\n]three', 'a line the selection only touches at its start stays');
    eq(run(editor.edits.indent, 'a\n[b\n\nc]\nd'), 'a\n[    b\n\n    c]\nd', 'empty lines get no spaces');
    eq(run(editor.edits.indent, '[a\n  \nb]'), '[    a\n      \n    b]', 'a line of spaces moves with the rest, so Shift Tab undoes it');
    eq(run(editor.edits.outdent, '[    a\n      \n    b]'), '[a\n  \nb]');
    eq(run(editor.edits.indent, '[\n\n]'), null, 'only blank lines: nothing to do');
});

group('Shift Tab', function () {
    eq(run(editor.edits.outdent, '    ab|cd'), 'ab|cd');
    eq(run(editor.edits.outdent, '  |ab'), '|ab');
    eq(run(editor.edits.outdent, '      a|b'), '  a|b', 'at most 4 spaces');
    eq(run(editor.edits.outdent, '\ta|b'), 'a|b', 'or one tab');
    eq(run(editor.edits.outdent, '  | ab'), '|ab', 'a caret inside the removed spaces goes to the line start');
    eq(run(editor.edits.outdent, 'ab|'), null);
    eq(run(editor.edits.outdent, '    on[e\n        two\n  thr]ee\nfour'), 'on[e\n    two\nthr]ee\nfour');
    eq(run(editor.edits.outdent, 'x\n[    a\n    b\n]    c'), 'x\n[a\nb\n]    c');
    eq(run(editor.edits.outdent, '\n|    a'), '\n|a', 'a text that starts with a newline');
});

group('Enter', function () {
    eq(run(editor.edits.newline, 'abc|'), 'abc\n|');
    eq(run(editor.edits.newline, '    abc|def'), '    abc\n    |def');
    eq(run(editor.edits.newline, '\tabc|'), '\tabc\n\t|', 'tabs are copied too');
    eq(run(editor.edits.newline, '    {|'), '    {\n        |');
    eq(run(editor.edits.newline, 'void main() {   |'), 'void main() {   \n    |');
    eq(run(editor.edits.newline, '    if (a) { // why|'), '    if (a) { // why\n        |', 'a comment after the brace does not hide it');
    eq(run(editor.edits.newline, '    {|}'), '    {\n        |\n    }', 'the closing brace gets its own line');
    eq(run(editor.edits.newline, '  ab[cd]ef'), '  ab\n  |ef', 'a selection is replaced');
    eq(run(editor.edits.newline, '    |abc'), '    \n    |abc', 'only the spaces before the caret are copied');
    eq(run(editor.edits.newline, '|    abc'), '\n|    abc');
    eq(run(editor.edits.newline, 'a\n  b|\nc'), 'a\n  b\n  |\nc');
    eq(run(editor.edits.newline, 'x = {1, 2}|'), 'x = {1, 2}\n|', 'a closed brace adds nothing');
});

group('comment toggle', function () {
    eq(run(editor.edits.toggleComment, 'float a|;'), '// float a|;');
    eq(run(editor.edits.toggleComment, '|float a;'), '// |float a;', 'the caret stays with its letter');
    eq(run(editor.edits.toggleComment, '    // float a|;'), '    float a|;');
    eq(run(editor.edits.toggleComment, '    //float a|;'), '    float a|;');
    eq(run(editor.edits.toggleComment, '    a[;\n        b;\n    c];'), '    // a[;\n    //     b;\n    // c];', 'the marks line up at the smallest indent');
    eq(run(editor.edits.toggleComment, '    // a[;\n    //     b;\n    // c];'), '    a[;\n        b;\n    c];');
    eq(run(editor.edits.toggleComment, '[a;\n\n// b;]'), '[// a;\n\n// // b;]', 'one line without marks: all get one, blank lines none');
    eq(run(editor.edits.toggleComment, '|'), '// |');
    eq(run(editor.edits.toggleComment, '    |'), '    // |');
    eq(run(editor.edits.toggleComment, 'a\n[b\n]c'), 'a\n[// b\n]c');
});

module.exports = { ok: ok, eq: eq, group: group, count: function () { return checks; }, editor: editor, SM: SM, fake: fake, TOOL: TOOL, fs: fs, path: path };

if (require.main === module) {
    require('./editor_checks_dom.js');
    require('./editor_checks_dom2.js');
    require('./editor_checks_page.js');
    console.log('ok ' + checks + ' checks');
}
