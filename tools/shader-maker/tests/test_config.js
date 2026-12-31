// Tests for js/config.js (SM.config).
// Run with: node tests/test_config.js
//
// The fixture config in tests/fixtures is made up, and what the tool should make of it
// is typed here by hand. config.yaml of this repo is used too when it is there, and more
// files can be named in the environment: SM_EXTRA_CONFIGS=/path/a.yaml:/path/b.yaml
// Nothing from those files is ever printed, they hold passwords. A message about them
// only says which animation (by its number) and which line.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const config = require('../js/config.js');
const SM = globalThis.SM;
const yaml = SM.yaml;
const clone = SM.util.deepClone;
const equal = SM.util.deepEqual;

let total = 0;
let failed = 0;

// a check that did not hold. Its message is written here, so it is safe to print.
class Failure extends Error {}

// hidden is for groups that read real config files: an error that is not one of ours is not printed
function group(name, fn, hidden) {
    const before = total;
    try {
        fn();
        console.log('ok   ' + name + ' (' + (total - before) + ')');
    } catch (e) {
        failed++;
        const text = e instanceof Failure || !hidden ? (e && e.message ? e.message : String(e)) :
            'an error was thrown (' + (e && e.name) + '). Its text is not shown, the file may hold private things.';
        console.log('FAIL ' + name + ': ' + text);
    }
}

function skip(name, why) { console.log('skip ' + name + ': ' + why); }

function check(ok, message) {
    total++;
    if (!ok) { throw new Failure(message); }
}

// never used on real config files, it prints both values
function same(actual, expected, message) {
    total++;
    try {
        assert.deepStrictEqual(actual, expected);
    } catch (e) {
        throw new Failure(message + '\n' + e.message);
    }
}

function throwsError(fn, pattern, message) {
    let error = null;
    try { fn(); } catch (e) { error = e; }
    check(error instanceof Error && typeof error.message === 'string' && error.message !== '', message + ': an Error with a message');
    check(!/^config\./.test(error.message) && pattern.test(error.message), message + ': the message is "' + error.message + '"');
}

// ---- helpers

// the lines of a text without their line breaks
function linesOf(text) {
    const lines = text.split('\n');
    if (lines[lines.length - 1] === '') { lines.pop(); }
    return lines.map(function (l) { return l.replace(/\r$/, ''); });
}

// the old lines with a diff applied
function applyDiff(oldLines, diff, count) {
    const gone = new Set(), come = new Map();
    for (const d of diff) {
        if (d.kind !== 'add') { gone.add(d.oldLine); }
        if (d.kind !== 'remove') { come.set(d.newLine, d.after); }
    }
    const out = [];
    let i = 0;
    for (let n = 1; n <= count; n++) {
        if (come.has(n)) { out.push(come.get(n)); continue; }
        while (gone.has(i + 1)) { i++; }
        out.push(oldLines[i++]);
    }
    return out;
}

// a diff in short: c17 is a changed line 17, a22 an added one, r19 a removed one
function short(diff) {
    return diff.map(function (d) { return d.kind.charAt(0) + d.line; }).join(' ');
}

// A text with some of its lines swapped. Each change is a list: the line, how many lines go, then the lines that come.
function patch(text, changes) {
    const lines = text.split('\n');
    changes.slice().sort(function (a, b) { return b[0] - a[0]; }).forEach(function (c) {
        lines.splice.apply(lines, [c[0] - 1, c[1]].concat(c.slice(2)));
    });
    return lines.join('\n');
}

function pairOf(map, name) {
    if (!map || map.kind !== 'map') { return null; }
    return map.pairs.find(function (p) { return p.name === name; }) || null;
}

function lastLineOf(pair) { return Math.max(pair.key.endLine, pair.value.endLine); }

// One edit through updateBlock, with everything that has to hold for any edit at all.
// where is a label for messages and must not hold anything from a config file.
function edit(block, key, change, where) {
    const before = config.parseAnimations(block);
    const model = clone(before.byKey[key]);
    change(model);
    let r = null;
    try { r = config.updateBlock(block, model); } catch (e) { r = null; }
    check(r !== null, where + ': updateBlock gave up');
    check(r.isNew === false, where + ': isNew for a key that is there');

    // the new text reads back as the model that was given, and nothing else moved
    const after = config.parseAnimations(r.text);
    check(equal(after.byKey[key], model), where + ': the new text does not read back as the model that was given');
    check(equal(after.order, before.order), where + ': the order of the animations changed');
    check(before.order.every(function (k) { return k === key || equal(after.byKey[k], before.byKey[k]); }),
        where + ': another animation changed');

    // the diff says what happened
    const oldLines = linesOf(block), newLines = linesOf(r.text);
    check(r.diff.every(function (d) {
        if (d.kind === 'add') { return d.oldLine === null && d.before === null && d.line === d.newLine && d.after === newLines[d.newLine - 1]; }
        if (d.kind === 'remove') { return d.newLine === null && d.after === null && d.line === d.oldLine && d.before === oldLines[d.oldLine - 1]; }
        return d.kind === 'change' && d.line === d.newLine && d.before === oldLines[d.oldLine - 1] &&
            d.after === newLines[d.newLine - 1] && d.before !== d.after;
    }), where + ': a diff item does not match the lines');
    check(applyDiff(oldLines, r.diff, newLines.length).join('\n') === newLines.join('\n'),
        where + ': the diff does not turn the old lines into the new lines');
    check((r.diff.length === 0) === (r.text === block), where + ': an empty diff must mean the same text');

    // no line outside this animation is touched
    const anims = yaml.compose(block).pairs[0].value;
    const at = anims.pairs.findIndex(function (p) { return p.name === key; });
    const first = anims.pairs[at].key.line;
    const next = at + 1 < anims.pairs.length ? anims.pairs[at + 1].key.line : oldLines.length + 1;
    check(oldLines.slice(0, first - 1).join('\n') === newLines.slice(0, first - 1).join('\n'),
        where + ': a line above the animation changed');
    const below = oldLines.length - (next - 1);
    check(oldLines.slice(next - 1).join('\n') === newLines.slice(newLines.length - below).join('\n'),
        where + ': a line below the animation changed');

    // line breaks stay the kind they were, and the text ends the way it did
    check(/\r\n/.test(block) || !/\r/.test(r.text), where + ': a Windows line break appeared');
    check(!/\r\n/.test(block) || !/[^\r]\n/.test(r.text), where + ': a line lost its Windows line break');
    check(/\n$/.test(block) === /\n$/.test(r.text), where + ': the end of the text changed');

    // handing in the same model again changes nothing
    let again = null;
    try { again = config.updateBlock(r.text, model); } catch (e) { again = null; }
    check(again !== null && again.text === r.text && again.diff.length === 0 && again.isNew === false,
        where + ': a second pass with the same model changed the text');
    return { r: r, model: model, after: after };
}

// ---- the fixture

const FIXTURE = path.join(__dirname, 'fixtures', 'suit_config.yaml');
const full = fs.readFileSync(FIXTURE, 'utf8');
const TOP = ['default_animation', 'display', 'mqtt', 'animations', 'audio_capture', 'transitions'];
const BLOCK = config.extractBlocks(full, ['animations']).animations.text;
const BLOCK_LINES = BLOCK.split('\n');

// the fixture's animations, typed by hand
const MODELS = {
    hex_beacon: {
        key: 'hex_beacon', type: 'base', name: 'Hex - Beacon', emoji: '\u{1F506}',
        leftShader: 'hex_beacon.glsl', rightShader: 'hex_beacon.glsl', renderScale: 0.75,
        resources: [{ name: 'iChannel0', type: 'audio' }, { name: 'uLogo', type: 'image', file: 'logo.png' }],
        uniforms: [
            { name: 'mainColor', perFin: false, type: 'vec3', value: [0, 0.35, 1], min: 0, max: 1, step: 0.01, rainbow: true, externalColor: true },
            { name: 'glow', perFin: false, type: 'float', value: 0.6, min: 0, max: 2, step: 0.05 },
            { name: 'rings', perFin: false, type: 'int', value: 3, min: 1, max: 8, step: 1 },
            {
                name: 'spinSpeed', perFin: true,
                left: { type: 'float', value: 0.05, min: -0.5, max: 0.5, step: 0.01 },
                right: { type: 'float', value: -0.05, min: -0.5, max: 0.5, step: 0.01 }
            }
        ]
    },
    tide_pool: {
        key: 'tide_pool', name: 'Tide pool', emoji: '\u{1F30A}',
        leftShader: 'tide_pool.glsl', rightShader: 'tide_pool_mirror.glsl', renderScale: 1,
        resources: [],
        uniforms: [
            { name: 'waterColor', perFin: false, type: 'vec3', value: [0.05, 0.4, 0.55], min: 0, max: 1, step: 0.01 },
            { name: 'waveHeight', perFin: false, type: 'float', value: 0.3, step: 0.01, rainbow: true },
            { name: 'drift', perFin: false, type: 'float', value: 1.5, min: 0, max: 4, step: 0.1 }
        ]
    },
    ember_trail: {
        key: 'ember_trail', type: 'overlay', name: 'Braises d\'\u00E9t\u00E9', emoji: '\u2744\uFE0F',
        leftShader: 'ember_trail.glsl', rightShader: 'ember_trail.glsl', renderScale: 0.5, transitionShader: 'soft_wipe',
        resources: [{ name: 'iChannel0', type: 'audio' }, { name: 'uClip', type: 'video', file: 'embers.mp4' }],
        uniforms: [
            { name: 'tint', perFin: false, type: 'vec4', value: [1, 0.45, 0.1, 1], min: 0, max: 1, step: 0.01, rainbow: true, externalColor: true },
            { name: 'origin', perFin: false, type: 'vec2', value: [0.5, -0.25], min: -1, max: 1, step: 0.05 },
            {
                name: 'sway', perFin: true,
                left: { type: 'float', value: 1, min: 0, max: 3, step: 0.1, rainbow: true },
                right: { type: 'float', value: 2, min: 0, max: 3, step: 0.1 }
            },
            { name: 'palette', perFin: false, type: 'vec3', value: [0.9, 0.2, 0.05], min: 0, max: 1, step: 0.01, externalColorAnalogous: true }
        ]
    },
    static_noise: {
        key: 'static_noise', type: 'base', name: 'Static', emoji: '\u{1F4FA}',
        leftShader: 'static_noise.glsl', rightShader: 'static_noise.glsl', renderScale: 1, resources: [], uniforms: []
    },
    plain_card: {
        key: 'plain_card', type: 'base', name: 'Plain card', emoji: '\u{1F0CF}',
        leftShader: 'plain_card.glsl', rightShader: 'plain_card.glsl', renderScale: 1, resources: [],
        uniforms: [{ name: 'amount', perFin: false, type: 'float', value: 1 }]
    }
};
const ORDER = ['hex_beacon', 'tide_pool', 'ember_trail', 'static_noise', 'plain_card'];

// a suit slider to add
const PULSE = { name: 'pulse', perFin: false, type: 'float', value: 0.5, min: 0, max: 1, step: 0.01 };
const PULSE_TEXT = 'pulse: {type: "float", value: 0.5, min: 0.0, max: 1.0, step: 0.01}';

// ---- 1. finding the blocks in the file

// the blocks of every top level name, with all that has to hold for any file
function tiles(text, names, where) {
    const found = config.extractBlocks(text, names);
    const list = names.filter(function (n) { return Object.prototype.hasOwnProperty.call(found, n); })
        .map(function (n) { return found[n]; }).sort(function (a, b) { return a.start - b.start; });
    check(list.length > 0, where + ': no block was found');
    let rebuilt = text.slice(0, list[0].start);
    const fileLines = text.replace(/^\uFEFF/, '').split('\n');      // a byte order mark is not part of the first line
    const lineCount = fileLines[fileLines.length - 1] === '' ? fileLines.length - 1 : fileLines.length;
    list.forEach(function (b, i) {
        check(text.slice(b.start, b.end) === b.text, where + ': start and end do not give the text of block ' + (i + 1));
        check(i === 0 || b.start === list[i - 1].end, where + ': there is a gap in front of block ' + (i + 1));
        check(i === 0 || b.startLine === list[i - 1].endLine + 1, where + ': the line numbers do not follow in front of block ' + (i + 1));
        // by lines: the lines startLine to endLine of the file are the block
        const piece = fileLines.slice(b.startLine - 1, b.endLine).join('\n');
        const closing = b.endLine < lineCount || /\n$/.test(text) ? '\n' : '';
        check(piece + closing === b.text, where + ': the lines of block ' + (i + 1) + ' are not its text');
        rebuilt += b.text;
    });
    check(list[list.length - 1].end === text.length && list[list.length - 1].endLine === lineCount, where + ': the last block does not run to the end');
    check(rebuilt === text, where + ': the blocks put together are not the file');
    names.forEach(function (n, i) {
        if (!Object.prototype.hasOwnProperty.call(found, n)) { return; }
        check(config.replaceBlock(text, n, found[n].text) === text, where + ': putting block ' + (i + 1) + ' back changes the file');
    });
    return found;
}

group('extractBlocks on the fixture', function () {
    const found = tiles(full, TOP, 'fixture');
    same(Object.keys(found).sort(), TOP.slice().sort(), 'every top level name is found');
    same(TOP.map(function (n) { return [found[n].startLine, found[n].endLine]; }),
        [[4, 5], [6, 13], [14, 26], [27, 106], [107, 113], [114, 120]], 'first and last line of each block');
    same(found.default_animation.text, 'default_animation: hex_beacon\n\n', 'a one line block with the blank line after it');
    same(found.audio_capture.text,
        'audio_capture:\n  enabled: on\n  device: "default"\n  gain: 2.5\n  max_freq_hz: 6000.0\n  band_edges_hz: [150.0, 800.0]\n\n',
        'the audio block');
    same(found.transitions.text,
        'transitions:\n  default: "crossfade"\n  duration: 1.25\n  between: {from: hex_beacon, to: tide_pool, shader: soft_wipe}\n' +
        '  speeds:\n    1: 10\n    2: 20\n', 'the last block');
    check(found.mqtt.text.indexOf('mqtt:\n  host: "localhost"\n') === 0, 'the mqtt block starts with its name');
    check(/\n\n# =+ Animations =+\n$/.test(found.mqtt.text), 'the comment above "animations:" belongs to the block before it');
    check(found.animations.text.indexOf('animations:\n  # Each animation has') === 0, 'the animations block starts with its name');
    check(/      amount: \{type: "float", value: 1\.0\}\n\n# =+ Audio =+\n$/.test(found.animations.text), 'the animations block ends with the comment above the next name');
    same(Object.keys(config.extractBlocks(full, ['nope', 'display', 'width', 'hex_beacon'])), ['display'], 'names that are not top level are absent');
    same(config.extractBlocks(full, []), {}, 'no names, no blocks');
    same(config.extractBlocks('', TOP), {}, 'an empty file');
    same(config.extractBlocks(full, 'display').display.startLine, 6, 'one name without a list');
    check(BLOCK === found.animations.text && BLOCK_LINES.length === 81 && BLOCK_LINES[80] === '', 'the animations block has 80 lines');

    // every block read alone says what the whole file says under that name
    const whole = yaml.parse(full);
    TOP.forEach(function (n) {
        const alone = yaml.parse(found[n].text);
        same(Object.keys(alone), [n], 'the block "' + n + '" holds one name');
        same(alone[n], whole[n], 'the block "' + n + '" read alone');
    });
});

group('extractBlocks on other shapes of file', function () {
    const crlf = full.replace(/\n/g, '\r\n');
    const win = tiles(crlf, TOP, 'Windows line breaks');
    same(TOP.map(function (n) { return [win[n].startLine, win[n].endLine]; }),
        [[4, 5], [6, 13], [14, 26], [27, 106], [107, 113], [114, 120]], 'the same lines with Windows line breaks');
    same(win.animations.text, BLOCK.replace(/\n/g, '\r\n'), 'the block keeps its Windows line breaks');

    const open = full.replace(/\n$/, '');
    const cut = tiles(open, TOP, 'no line break at the end');
    same([cut.transitions.startLine, cut.transitions.endLine], [114, 120], 'the last block without a final line break');
    check(/\n    2: 20$/.test(cut.transitions.text), 'the last block ends where the file ends');

    const bom = tiles('\uFEFF' + full, TOP, 'byte order mark');
    same([bom.default_animation.start, bom.default_animation.startLine], [full.indexOf('default_animation') + 1, 4], 'a byte order mark shifts the places by one');
    const first = tiles('\uFEFFanimations:\n  a: 1\nb: 2\n', ['animations', 'b'], 'byte order mark on the first name');
    same(first.animations.text, 'animations:\n  a: 1\n', 'the byte order mark is not part of the block');

    const doc = tiles('---\n# top\nanimations:\n  a: 1\n...\n', ['animations'], 'document marks');
    same([doc.animations.startLine, doc.animations.endLine], [3, 5], 'a file that starts with ---');

    same(config.extractBlocks('"animations":\n  a: 1\n\'display\' : {w: 1}\nmy key: 2\nanimations   : 3\n', ['animations', 'display', 'my key']), {
        animations: { text: 'animations   : 3\n', startLine: 5, endLine: 5, start: 50, end: 67 },
        display: { text: '\'display\' : {w: 1}\n', startLine: 3, endLine: 3, start: 21, end: 40 },
        'my key': { text: 'my key: 2\n', startLine: 4, endLine: 4, start: 40, end: 50 }
    }, 'quoted names, a name with a space, and the last one wins when a name is there twice');

    const tricky = [
        '# animations: not this one',
        ' animations: not in column 0',
        '- animations: a list item',
        'animations:x is one word',
        '[animations]: 1',
        '? animations',
        ': 1',
        'animations # : a comment starts before the colon',
        'real:',
        '  animations: nested',
        'animations: the one   # a comment',
        '  a: 1',
        '',
        '#end'
    ].join('\n');
    const t = config.extractBlocks(tricky, ['animations', 'real']);
    same([t.animations.startLine, t.animations.endLine, t.animations.text], [11, 14, 'animations: the one   # a comment\n  a: 1\n\n#end'],
        'only a name in column 0 with a blank or the line end after its colon starts a block');
    same([t.real.startLine, t.real.endLine], [9, 10], 'the block before it ends on the line above');

    same(config.replaceBlock(full, 'nope', 'x: 1\n'), null, 'replaceBlock for a name that is not there');
    const swapped = config.replaceBlock(full, 'display', 'display:\n  width: 1\n');
    same(swapped, full.slice(0, full.indexOf('display:')) + 'display:\n  width: 1\n' + full.slice(full.indexOf('mqtt:')), 'replaceBlock swaps that block only');
    same(config.replaceBlock('a: 1\nb: 2\n', 'a', 'a: 5'), 'a: 5\nb: 2\n', 'a new block without a line break does not swallow the next name');
    same(config.replaceBlock('a: 1\nb: 2', 'b', 'b: 3'), 'a: 1\nb: 3', 'the last block may end without a line break');
    same(config.replaceBlock('a: 1\r\nb: 2\r\n', 'a', 'a: 5'), 'a: 5\r\nb: 2\r\n', 'the added line break is the kind the file uses');
});

// ---- 2. reading the animations

group('parseAnimations on the fixture', function () {
    const parsed = config.parseAnimations(BLOCK);
    same(parsed.order, ORDER, 'the animations in the order of the file');
    same(parsed.problems, [], 'no problems');
    same(Object.keys(parsed.byKey), ORDER, 'byKey has every animation');
    ORDER.forEach(function (key) {
        same(parsed.byKey[key], MODELS[key], 'the animation "' + key + '"');
        check(equal(parsed.byKey[key], MODELS[key]) && equal(clone(parsed.byKey[key]), parsed.byKey[key]),
            '"' + key + '" is equal to its JSON copy, no name holds undefined');
    });
    check(!('type' in parsed.byKey.tide_pool) && !('transitionShader' in parsed.byKey.tide_pool), 'type and transitionShader are left out when the config has none');
    check(!('file' in parsed.byKey.hex_beacon.resources[0]), 'an audio resource has no file');
    check(!('min' in parsed.byKey.tide_pool.uniforms[1]) && !('max' in parsed.byKey.tide_pool.uniforms[1]), 'min and max are left out when the config has none');
    same(Object.keys(parsed.byKey.hex_beacon.uniforms[3]).sort(), ['left', 'name', 'perFin', 'right'], 'a per fin slider has name, perFin, left and right');

    // what comes back is the caller's own: changing it does not change the next read
    parsed.byKey.hex_beacon.uniforms[0].value[0] = 99;
    parsed.order.pop();
    same(config.parseAnimations(BLOCK).byKey.hex_beacon, MODELS.hex_beacon, 'a second read is fresh');
    same(config.parseAnimations(BLOCK).order, ORDER, 'a second read has its own order list');

    same(config.parseAnimations(BLOCK.replace(/\n/g, '\r\n')).byKey, config.parseAnimations(BLOCK).byKey, 'the same with Windows line breaks');
    same(config.parseAnimations(BLOCK.replace(/\n+$/, '')).order, ORDER, 'the same without a line break at the end');
});

const HEAD = 'animations:\n  a:\n    name: "A"\n    left_shader: "a.glsl"\n    right_shader: "a.glsl"\n';

group('parseAnimations says what is wrong and leaves it alone', function () {
    function t(code, vars) { return SM.t('config.' + code, Object.assign({ key: 'a' }, vars || {})); }
    function sliders(lines) { return config.parseAnimations(HEAD + '    uniforms:\n' + lines.map(function (l) { return '      ' + l + '\n'; }).join('')); }
    function one(line, code, vars, kept) {
        const name = line.slice(0, line.indexOf(':'));
        const p = sliders(['ok: {type: "float", value: 1.0}', line]);
        same(p.problems, [t(code, Object.assign({ name: name }, vars || {}))], 'the problem for: ' + line);
        check(p.problems[0].indexOf('"' + name + '"') >= 0 && p.problems[0].indexOf('"a"') >= 0 && !/^config\./.test(p.problems[0]),
            'the message names the slider and the animation: ' + line);
        same(p.byKey.a.uniforms.map(function (u) { return u.name; }), kept ? ['ok', name] : ['ok'], 'what is kept for: ' + line);
        return p.byKey.a.uniforms[1];
    }
    one('bare: 1.5', 'sliderShape');
    one('list: [1.0, 2.0]', 'sliderShape');
    one('onefin: {left: {type: "float", value: 1.0}}', 'sliderOneFin');
    one('other: {right: {type: "float", value: 1.0}}', 'sliderOneFin');
    one('twotypes: {left: {type: "float", value: 1.0}, right: {type: "int", value: 1}}', 'sliderFins');
    one('novalue: {type: "float"}', 'sliderNoValue');
    one('nullvalue: {type: "float", value: ~}', 'sliderNoValue');
    one('words: {type: "float", value: "abc"}', 'sliderValue');
    one('mixed: {type: "vec2", value: [1.0, x]}', 'sliderValue');
    one('nan: {type: "float", value: .nan}', 'sliderValue');
    one('endless: {type: "float", value: .inf}', 'sliderValue');
    one('nested: {type: "vec2", value: [[1.0], 2.0]}', 'sliderValue');
    one('five: {value: [1, 2, 3, 4, 5]}', 'sliderValue');
    one('matrix: {type: "mat4", value: 1.0}', 'sliderType');
    one('boolean: {type: bool, value: 1}', 'sliderType');
    one('short: {type: "vec3", value: [1.0, 2.0]}', 'sliderFit', { type: 'vec3' });
    one('long: {type: "float", value: [1.0, 2.0]}', 'sliderFit', { type: 'float' });
    one('whole: {type: "int", value: [1, 2]}', 'sliderFit', { type: 'int' });
    one('halffin: {left: {type: "float", value: 1.0}, right: {type: "float"}}', 'sliderNoValue');
    same(one('guessed: {value: [1.0, 2.0, 3.0]}', 'sliderNoType', { type: 'vec3' }, true),
        { name: 'guessed', perFin: false, type: 'vec3', value: [1, 2, 3] }, 'a list without a type is read as a vec of that size');
    same(one('counted: {value: 3, max: 8}', 'sliderNoType', { type: 'int' }, true),
        { name: 'counted', perFin: false, type: 'int', value: 3, max: 8 }, 'a whole number without a dot and without a type is read as an int, as the suit does');
    same(one('bothfins: {left: {value: 2}, right: {value: 5}}', 'sliderNoType', { type: 'int' }, true),
        { name: 'bothfins', perFin: true, left: { type: 'int', value: 2 }, right: { type: 'int', value: 5 } }, 'the same thing on both fins is said once');
    same(one('lowtext: {type: "float", value: 1.0, min: low, max: 2.0}', 'sliderNumber', { field: 'min' }, true),
        { name: 'lowtext', perFin: false, type: 'float', value: 1, max: 2 }, 'a min that is not a number is ignored');
    same(one('endstep: {type: "float", value: 1.0, step: .inf}', 'sliderNumber', { field: 'step' }, true),
        { name: 'endstep', perFin: false, type: 'float', value: 1 }, 'a step without end is ignored');

    const fine = sliders([
        'plain: {value: 0.5}',
        'whole: {type: int, value: 3.0, min: 0x10}',
        'flags: {type: float, value: 1, rainbow: yes, externalColor: 1, externalColorAnalogous: "x"}',
        'noflags: {type: float, value: 1, rainbow: no, externalColor: 0, externalColorAnalogous: ""}',
        'nullflag: {type: float, value: 1, rainbow: ~, externalColor: false, min: ~}',
        'fins: {left: {type: float, value: 1e3}, right: {type: float, value: 1.0e+3}}'.replace('1e3', '1000'),
        'extra: {type: float, value: 2, label: "not known", left_note: 1}'
    ]);
    same(fine.problems, [], 'these are all fine');
    same(fine.byKey.a.uniforms, [
        { name: 'plain', perFin: false, type: 'float', value: 0.5 },
        { name: 'whole', perFin: false, type: 'int', value: 3, min: 16 },
        { name: 'flags', perFin: false, type: 'float', value: 1, rainbow: true, externalColor: true, externalColorAnalogous: true },
        { name: 'noflags', perFin: false, type: 'float', value: 1 },
        { name: 'nullflag', perFin: false, type: 'float', value: 1 },
        { name: 'fins', perFin: true, left: { type: 'float', value: 1000 }, right: { type: 'float', value: 1000 } },
        { name: 'extra', perFin: false, type: 'float', value: 2 }
    ], 'a missing type is float, flags follow what the suit takes for true, unknown settings are not in the model');

    function res(lines) { return config.parseAnimations(HEAD + '    resources:\n' + lines.map(function (l) { return '      ' + l + '\n'; }).join('')); }
    let p = res(['iChannel0: {type: audio}', 'word: audio', 'sound: {type: sound}', 'notype: {file: "x.png"}', 'pic: {type: image}', 'clip: {type: "video", file: clip.mp4}']);
    same(p.problems, [t('resourceShape', { name: 'word' }), t('resourceType', { name: 'sound' }), t('resourceType', { name: 'notype' }),
        t('resourceFile', { name: 'pic' })], 'problems with resources');
    same(p.byKey.a.resources, [{ name: 'iChannel0', type: 'audio' }, { name: 'pic', type: 'image' }, { name: 'clip', type: 'video', file: 'clip.mp4' }],
        'the resources the tool can hold');

    // the animation itself
    p = config.parseAnimations('animations:\n  a:\n  b:\n    name: "B"\n    left_shader: "b.glsl"\n    right_shader: "b.glsl"\n');
    same([p.order, p.problems], [['b'], [t('entryEmpty')]], 'an animation with nothing under it');
    p = config.parseAnimations('animations:\n  a:\n    emoji: "x"\n');
    same(p.problems, [t('noShader', { fin: 'left' }), t('noShader', { fin: 'right' })], 'no shader files');
    same(p.byKey.a, { key: 'a', name: 'a', emoji: 'x', leftShader: '', rightShader: '', renderScale: 1, resources: [], uniforms: [] },
        'the name is the key when there is none, shader files are empty text');
    ['fast', '0', '-1', '.inf', '[1]'].forEach(function (scale) {
        p = config.parseAnimations(HEAD + '    render_scale: ' + scale + '\n');
        same([p.problems, p.byKey.a.renderScale], [[t('badScale')], 1], 'render_scale: ' + scale);
    });
    p = config.parseAnimations(HEAD + '    render_scale: 0.5\n    type: special\n    transition_shader: ""\n    emoji:\n');
    same([p.problems, p.byKey.a.type, p.byKey.a.renderScale, 'transitionShader' in p.byKey.a, p.byKey.a.emoji],
        [[t('badType', { type: 'special' })], 'special', 0.5, false, ''], 'a type the suit does not know is kept and reported');
    p = config.parseAnimations('animations:\n  a:\n    name: 42\n    emoji: yes\n    left_shader: 1.0\n    right_shader: a.glsl\n    type: overlay\n');
    same([p.problems, p.byKey.a.name, p.byKey.a.emoji, p.byKey.a.leftShader, p.byKey.a.type], [[], '42', 'yes', '1.0', 'overlay'],
        'text settings are taken as typed, also when YAML reads a number or yes');
    p = config.parseAnimations(HEAD + '    uniforms:\n    resources:   # none\n');
    same([p.problems, p.byKey.a.uniforms, p.byKey.a.resources],
        [[t('sectionEmpty', { section: 'resources' }), t('sectionEmpty', { section: 'uniforms' })], [], []], 'a "uniforms:" line with nothing under it');
    p = config.parseAnimations(HEAD + '    uniforms: [a, b]\n    resources: text\n');
    same(p.problems, [t('sectionShape', { section: 'resources' }), t('sectionShape', { section: 'uniforms' })], 'parts that are not a list of names');
    p = config.parseAnimations(HEAD + '    uniforms: {}\n    resources: {}\n');
    same([p.problems, p.byKey.a.uniforms], [[], []], 'empty braces are fine');

    // the block itself
    same(config.parseAnimations('animations:\n'), { order: [], byKey: {}, problems: [] }, 'no animations yet');
    same(config.parseAnimations('animations: {}\n'), { order: [], byKey: {}, problems: [] }, 'empty braces');
    same(config.parseAnimations('animations: ~   # none\n'), { order: [], byKey: {}, problems: [] }, 'a written null');
    same(config.parseAnimations('display:\n  a: 1\n'), { order: [], byKey: {}, problems: [SM.t('config.noBlock')] }, 'a text that is not the animations');
    same(config.parseAnimations(''), { order: [], byKey: {}, problems: [SM.t('config.noBlock')] }, 'an empty text');
    same(config.parseAnimations('animations: [a, b]\n'), { order: [], byKey: {}, problems: [SM.t('config.notNamed')] }, 'animations as a list');
    p = config.parseAnimations(HEAD + 'other:\n  k: 1\n');
    same([p.order, p.problems], [['a'], [SM.t('config.extra', { key: 'other' })]], 'something after the animations');
    p = config.parseAnimations(HEAD + '    name: "again"\n');
    same(p.order, [], 'a mistake in the YAML: nothing is read');
    check(p.problems.length === 1 && /6/.test(p.problems[0]) && !/^config\./.test(p.problems[0]), 'the problem names line 6: ' + p.problems[0]);
    p = config.parseAnimations('animations:\n\ta:\n');
    check(p.problems.length === 1 && /2/.test(p.problems[0]), 'a tab is reported with its line: ' + p.problems[0]);
});

// ---- 3. the small functions

group('newAnimation, validateKey, finValue', function () {
    same(config.newAnimation('hex_beacon'), {
        key: 'hex_beacon', name: 'Hex Beacon', emoji: '\u2728', type: 'base', leftShader: 'hex_beacon.glsl',
        rightShader: 'hex_beacon.glsl', renderScale: 1, resources: [], uniforms: []
    }, 'a new animation');
    same(config.newAnimation('x').name, 'X', 'a one letter key');
    same(config.newAnimation('a__b_').name, 'A B', 'extra underscores');
    check(config.newAnimation('a').uniforms !== config.newAnimation('a').uniforms, 'every new animation has its own lists');
    same(config.parseAnimations('animations:\n' + config.renderEntry(config.newAnimation('fresh_one'))).byKey.fresh_one,
        config.newAnimation('fresh_one'), 'a new animation written and read again is the same');

    ['a', 'hex_beacon', 'a1', 'a_', 'x9_y', 'y', 'n', 'nulls', 'trueish', 'e3'].forEach(function (key) {
        same(config.validateKey(key), null, 'a good key: ' + key);
    });
    ['', 'Hex', 'hexBeacon', '1abc', '_a', 'a-b', 'a b', 'a.b', ' a', 'a ', 'été', 'a:b', 'yes', 'no', 'on', 'off', 'true', 'false', 'null',
        undefined, null, 5, ['a']].forEach(function (key) {
        const message = config.validateKey(key);
        check(typeof message === 'string' && message !== '' && !/^config\./.test(message), 'a bad key gets a message: ' + JSON.stringify(key));
    });
    check(config.validateKey('') !== config.validateKey('Hex') && config.validateKey('Hex') !== config.validateKey('yes'),
        'empty, wrong letters and YAML words each get their own message');
    check(config.validateKey('yes').indexOf('"yes"') >= 0, 'the message for a YAML word names it');

    same(config.finValue(MODELS.hex_beacon.uniforms[1], 'left'), 0.6, 'one value, left fin');
    same(config.finValue(MODELS.hex_beacon.uniforms[1], 'right'), 0.6, 'one value, right fin');
    same(config.finValue(MODELS.hex_beacon.uniforms[3], 'left'), 0.05, 'per fin, left');
    same(config.finValue(MODELS.hex_beacon.uniforms[3], 'right'), -0.05, 'per fin, right');
    same(config.finValue(MODELS.hex_beacon.uniforms[0], 'right'), [0, 0.35, 1], 'a list value');
});

group('renderEntry writes house style', function () {
    const model = clone(MODELS.hex_beacon);
    model.uniforms.splice(1, 2);        // the example of the contract has two sliders
    same(config.renderEntry(model), [
        '  hex_beacon:',
        '    type: base',
        '    name: "Hex - Beacon"',
        '    emoji: "\u{1F506}"',
        '    left_shader: "hex_beacon.glsl"',
        '    right_shader: "hex_beacon.glsl"',
        '    render_scale: 0.75',
        '    resources:',
        '      iChannel0: {type: audio}',
        '      uLogo: {type: image, file: "logo.png"}',
        '    uniforms:',
        '      mainColor: {type: "vec3", value: [0.0, 0.35, 1.0], min: 0.0, max: 1.0, step: 0.01, rainbow: true, externalColor: true}',
        '      spinSpeed:',
        '        left: {type: "float", value: 0.05, min: -0.5, max: 0.5, step: 0.01}',
        '        right: {type: "float", value: -0.05, min: -0.5, max: 0.5, step: 0.01}',
        ''
    ].join('\n'), 'the example of the contract');

    // the first animation of the fixture is written in house style, so it comes out as it is in the file
    same(config.renderEntry(MODELS.hex_beacon), BLOCK_LINES.slice(4, 21).join('\n').replace(/ +# [a-z ]+$/gm, '') + '\n',
        'the first animation of the fixture, without its two comments');
    same(config.renderEntry(MODELS.plain_card), BLOCK_LINES.slice(70, 78).join('\n') + '\n', 'the last animation of the fixture');

    same(config.renderEntry({ key: 'bare', name: 'Bare', emoji: '', leftShader: '', rightShader: '', renderScale: 1, resources: [], uniforms: [] }),
        '  bare:\n    name: "Bare"\n', 'only what is set is written, never an empty "uniforms:" line');
    same(config.renderEntry({ key: 'few' }), '  few:\n    name: "few"\n', 'a model with only a key');
    same(config.renderEntry({
        key: 'all', type: 'overlay', name: 'All', emoji: 'x', leftShader: 'l.glsl', rightShader: 'r.glsl', renderScale: 2,
        transitionShader: 'wipe', resources: [{ name: 'uClip', type: 'video', file: 'a b.mp4' }], uniforms: []
    }), '  all:\n    type: overlay\n    name: "All"\n    emoji: "x"\n    left_shader: "l.glsl"\n    right_shader: "r.glsl"\n    render_scale: 2.0\n' +
        '    transition_shader: "wipe"\n    resources:\n      uClip: {type: video, file: "a b.mp4"}\n', 'every setting in its place');

    // numbers: floats always with a dot, never an exponent, whole numbers of type int without a dot
    function numberLine(type, value) {
        const text = config.renderEntry({ key: 'n', name: 'N', uniforms: [{ name: 'x', perFin: false, type: type, value: value }] });
        return /value: (.*)\}\n$/.exec(text)[1];
    }
    [[0, '0.0'], [-0, '0.0'], [1, '1.0'], [-1, '-1.0'], [0.5, '0.5'], [-0.05, '-0.05'], [0.30, '0.3'], [100, '100.0'],
        [1e-7, '0.0000001'], [1.5e-7, '0.00000015'], [-2.5e-9, '-0.0000000025'], [1e21, '1000000000000000000000.0'],
        [1.5e22, '15000000000000000000000.0'], [123456789.125, '123456789.125'], [0.1 + 0.2, '0.30000000000000004'],
        [1 / 3, '0.3333333333333333'], [5e-324, '0.' + '0'.repeat(323) + '5']].forEach(function (c) {
        same(numberLine('float', c[0]), c[1], 'the float ' + c[0]);
        same(yaml.parse('v: ' + c[1]).v, c[0] === 0 ? 0 : c[0], 'the float ' + c[0] + ' reads back as the same number');
    });
    [[0, '0'], [3, '3'], [-2, '-2'], [1e21, '1000000000000000000000'], [2.5, '2.5'], [1e-7, '0.0000001']].forEach(function (c) {
        same(numberLine('int', c[0]), c[1], 'the int ' + c[0]);
    });
    same(numberLine('vec3', [0, 0.35, 1]), '[0.0, 0.35, 1.0]', 'a list');
    same(numberLine('vec4', [-1, 1e-7, 2.5, 100]), '[-1.0, 0.0000001, 2.5, 100.0]', 'a list of four');

    // text: double quotes with the escapes it needs
    function nameLine(name) { return config.renderEntry({ key: 'n', name: name }).split('\n')[1]; }
    [['Say "hi"', '"Say \\"hi\\""'], ['back\\slash', '"back\\\\slash"'], ['two\nlines', '"two\\nlines"'], ['tab\there', '"tab\\there"'],
        ['été \u{1F506}', '"été \u{1F506}"'], ['it\'s', '"it\'s"'], ['a: b # c', '"a: b # c"'], ['', '""'], [' padded ', '" padded "'],
        ['yes', '"yes"'], ['123', '"123"'], ['bell\x07', '"bell\\a"'], ['\x01', '"\\x01"'], ['\x7F\x9F', '"\\x7F\\x9F"'],
        ['next\x85line', '"next\\Nline"'], ['hard\xA0space', '"hard\\_space"'], ['\u2028\u2029', '"\\L\\P"'], ['\uFEFF', '"\\uFEFF"'],
        ['\uD800', '"\\uD800"'], ['\uFFFE', '"\\uFFFE"'], ['\0\x1B\r\f\x0B\b', '"\\0\\e\\r\\f\\v\\b"']].forEach(function (c) {
        same(nameLine(c[0]), '    name: ' + c[1], 'the name ' + JSON.stringify(c[0]));
        if (!/[\uD800\uFFFE]/.test(c[0])) { same(yaml.parse('name: ' + c[1]).name, c[0], 'the name ' + JSON.stringify(c[0]) + ' reads back'); }
    });

    // names that YAML would read as something else get quotes
    same(config.renderEntry({ key: 'yes', name: 'Y', uniforms: [{ name: 'my speed', perFin: false, type: 'int', value: 1 },
        { name: 'null', perFin: false, type: 'float', value: 1 }, { name: '1x', perFin: false, type: 'float', value: 1 }],
    resources: [{ name: 'on', type: 'audio' }] }),
    '  "yes":\n    name: "Y"\n    resources:\n      "on": {type: audio}\n    uniforms:\n      "my speed": {type: "int", value: 1}\n' +
        '      "null": {type: "float", value: 1.0}\n      "1x": {type: "float", value: 1.0}\n', 'keys and names that need quotes');

    // whatever is written reads back as the same animation
    const odd = {
        key: 'odd_one', type: 'overlay', name: 'Odd "one" \\ \u{1F506}\n', emoji: '\u2744\uFE0F', leftShader: 'dir/left one.glsl',
        rightShader: 'right.glsl', renderScale: 0.333, transitionShader: 'glitch cut',
        resources: [{ name: 'iChannel0', type: 'audio' }, { name: 'uPic', type: 'image', file: 'my pic.png' }],
        uniforms: [
            { name: 'a', perFin: false, type: 'vec4', value: [1e-7, -2, 0.1 + 0.2, 1e21], min: -1e-9, max: 1e22, step: 1 / 3, externalColorAnalogous: true },
            { name: 'b', perFin: true, left: { type: 'int', value: -4, min: -10, max: 10, step: 2 }, right: { type: 'int', value: 7, rainbow: true } },
            { name: 'c', perFin: false, type: 'vec2', value: [0, -0.5] }
        ]
    };
    same(config.parseAnimations('animations:\n' + config.renderEntry(odd)), { order: ['odd_one'], byKey: { odd_one: odd }, problems: [] },
        'an odd animation written and read again');
    ORDER.forEach(function (key) {
        same(config.parseAnimations('animations:\n' + config.renderEntry(MODELS[key])).byKey[key], MODELS[key], 'written and read again: ' + key);
    });
    throwsError(function () { config.renderEntry({ key: 'bad', uniforms: [{ name: 'x', perFin: false, type: 'float', value: 'high' }] }); },
        /"bad"/, 'a value that is not a number');
    throwsError(function () { config.renderEntry({ key: 'bad', uniforms: [{ name: 'x', perFin: false, type: 'float', value: NaN }] }); },
        /"bad"/, 'a value that is not a number at all');
});

// ---- 4. writing a changed animation back, on the fixture

// The numbers below are lines of the animations block. Line 1 is "animations:", which is line 27 of the file.

group('updateBlock: an unchanged animation leaves every byte alone', function () {
    const parsed = config.parseAnimations(BLOCK);
    ORDER.forEach(function (key) {
        same(config.updateBlock(BLOCK, parsed.byKey[key]), { text: BLOCK, isNew: false, diff: [], rewritten: false }, 'as read: ' + key);
        same(config.updateBlock(BLOCK, MODELS[key]).text === BLOCK, true, 'as typed by hand: ' + key);
        same(config.updateBlock(BLOCK, clone(parsed.byKey[key])).diff, [], 'a JSON copy: ' + key);
    });
    [BLOCK.replace(/\n/g, '\r\n'), BLOCK.replace(/\n+$/, ''), BLOCK.replace(/\n/g, '\r\n').replace(/(\r\n)+$/, '')].forEach(function (text, i) {
        const p = config.parseAnimations(text);
        ORDER.forEach(function (key) {
            const r = config.updateBlock(text, p.byKey[key]);
            check(r.text === text && r.diff.length === 0 && !r.isNew && !r.rewritten, 'variant ' + (i + 1) + ' of the block, ' + key);
        });
    });
    // settings at their default may be given or left out
    const loose = clone(MODELS.tide_pool);
    loose.type = undefined;
    loose.transitionShader = '';
    loose.uniforms[1].min = undefined;
    loose.uniforms[1].externalColor = false;
    same(config.updateBlock(BLOCK, loose).diff, [], 'undefined, an empty transition and a false flag mean "not set"');
});

group('updateBlock: one changed value changes one line', function () {
    // [animation, change, line, text that goes, text that comes]
    const cases = [
        ['hex_beacon', function (a) { a.uniforms[1].value = 0.9; }, 17, 'value: 0.6,', 'value: 0.9,'],
        ['hex_beacon', function (a) { a.uniforms[0].value[1] = 0.5; }, 16, '[0.0, 0.35, 1.0]', '[0.0, 0.5, 1.0]'],
        ['hex_beacon', function (a) { a.uniforms[0].value = [1, 1, 1]; }, 16, '[0.0, 0.35, 1.0]', '[1.0, 1.0, 1.0]'],
        ['hex_beacon', function (a) { a.uniforms[2].value = 5; }, 18, 'value: 3,', 'value: 5,'],
        ['hex_beacon', function (a) { a.uniforms[3].right.value = -0.1; }, 21, 'value: -0.05,', 'value: -0.1,'],
        ['hex_beacon', function (a) { a.uniforms[3].left.max = 1; }, 20, 'max: 0.5,', 'max: 1.0,'],
        ['hex_beacon', function (a) { a.uniforms[1].max = 3; }, 17, 'max: 2.0,', 'max: 3.0,'],
        ['hex_beacon', function (a) { delete a.uniforms[1].step; }, 17, ', step: 0.05}', '}'],
        ['hex_beacon', function (a) { a.uniforms[1].rainbow = true; }, 17, 'step: 0.05}', 'step: 0.05, rainbow: true}'],
        ['hex_beacon', function (a) { delete a.uniforms[0].rainbow; }, 16, 'rainbow: true, ', ''],
        ['hex_beacon', function (a) { delete a.uniforms[0].externalColor; }, 16, ', externalColor: true', ''],
        ['hex_beacon', function (a) { a.uniforms[0].externalColorAnalogous = true; }, 16, 'externalColor: true}', 'externalColor: true, externalColorAnalogous: true}'],
        ['hex_beacon', function (a) { a.uniforms[2].type = 'float'; }, 18, '{type: "int", value: 3, min: 1, max: 8, step: 1}', '{type: "float", value: 3.0, min: 1.0, max: 8.0, step: 1.0}'],
        ['hex_beacon', function (a) { a.uniforms[1].type = 'int'; a.uniforms[1].value = 1; a.uniforms[1].step = 1; },
            17, '{type: "float", value: 0.6, min: 0.0, max: 2.0, step: 0.05}', '{type: "int", value: 1, min: 0, max: 2, step: 1}'],
        ['hex_beacon', function (a) { a.uniforms[0].type = 'vec4'; a.uniforms[0].value = [0, 0.35, 1, 1]; },
            16, '{type: "vec3", value: [0.0, 0.35, 1.0],', '{type: "vec4", value: [0.0, 0.35, 1.0, 1.0],'],
        ['hex_beacon', function (a) { a.name = 'Hex Beacon 2'; }, 7, '"Hex - Beacon"', '"Hex Beacon 2"'],
        ['hex_beacon', function (a) { a.renderScale = 0.5; }, 11, '0.75', '0.5'],
        ['hex_beacon', function (a) { a.renderScale = 1; }, 11, '0.75', '1.0'],
        ['hex_beacon', function (a) { a.type = 'overlay'; }, 6, 'base', 'overlay'],
        ['hex_beacon', function (a) { a.resources[1].file = 'new logo.png'; }, 14, '"logo.png"', '"new logo.png"'],
        ['hex_beacon', function (a) { a.resources[1].type = 'video'; }, 14, 'image', 'video'],
        ['hex_beacon', function (a) { a.resources[0].type = 'image'; a.resources[0].file = 'pic.png'; }, 13, '{type: audio}', '{type: image, file: "pic.png"}'],
        ['hex_beacon', function (a) { a.resources[1].type = 'audio'; delete a.resources[1].file; }, 14, '{type: image, file: "logo.png"}', '{type: audio}'],
        ['hex_beacon', function (a) { a.uniforms[1].name = 'shine'; }, 17, 'glow:', 'shine:'],
        ['hex_beacon', function (a) { a.uniforms[3].name = 'turn'; }, 19, 'spinSpeed:', 'turn:'],
        ['hex_beacon', function (a) { a.resources[1].name = 'uBadge'; }, 14, 'uLogo:', 'uBadge:'],
        ['tide_pool', function (a) { a.uniforms[0].value[2] = 0.6; }, 32, '0.55]', '0.6]'],
        ['tide_pool', function (a) { a.uniforms[0].min = 0.1; }, 33, 'min: 0.0', 'min: 0.1'],
        ['tide_pool', function (a) { a.uniforms[0].type = 'vec4'; a.uniforms[0].value.push(1); }, 31, 'type: vec3', 'type: "vec4"', 32, '0.55]', '0.55, 1.0]'],
        ['tide_pool', function (a) { a.uniforms[0].name = 'sea'; }, 30, 'waterColor:', 'sea:'],
        ['tide_pool', function (a) { a.uniforms[1].value = 0.45; }, 36, 'value: 0.30,', 'value: 0.45,'],
        ['tide_pool', function (a) { a.uniforms[1].step = 0.02; }, 36, 'step: 0.01,', 'step: 0.02,'],
        ['tide_pool', function (a) { a.uniforms[1].min = 0; }, 36, 'value: 0.30,step', 'value: 0.30, min: 0.0,step'],
        ['tide_pool', function (a) { delete a.uniforms[1].rainbow; }, 36, ',rainbow: true}', '}'],
        ['tide_pool', function (a) { a.uniforms[2].value = 2; }, 37, 'value: 1.5,', 'value: 2.0,'],
        ['tide_pool', function (a) { a.name = 'Tide Pool'; }, 25, 'Tide pool', '"Tide Pool"'],
        ['tide_pool', function (a) { a.emoji = '\u{1F41F}'; }, 26, '\'\u{1F30A}\'', '"\u{1F41F}"'],
        ['tide_pool', function (a) { a.leftShader = 'tide_pool_left.glsl'; }, 27, 'tide_pool.glsl', '"tide_pool_left.glsl"'],
        ['ember_trail', function (a) { a.uniforms[0].value[3] = 0.5; }, 51, '0.1, 1.0]', '0.1, 0.5]'],
        ['ember_trail', function (a) { delete a.uniforms[0].externalColor; }, 51, ', externalColor: true', ''],
        ['ember_trail', function (a) { delete a.uniforms[0].rainbow; }, 51, ' ,rainbow: true', ''],
        ['ember_trail', function (a) { a.uniforms[1].value[1] = 0.25; }, 52, '-0.25]', '0.25]'],
        ['ember_trail', function (a) { delete a.uniforms[2].left.rainbow; }, 54, ', rainbow: true}', '}'],
        ['ember_trail', function (a) { a.uniforms[3].value[0] = 0.8; }, 56, '[0.9,', '[0.8,'],
        ['ember_trail', function (a) { a.uniforms[3].value[2] = 0.1; }, 57, '0.05]', '0.1]'],
        ['ember_trail', function (a) { a.uniforms[3].value = [0.8, 0.3, 0.1]; }, 56, '[0.9,', '[0.8,', 57, '0.2, 0.05]', '0.3, 0.1]'],
        ['ember_trail', function (a) { a.uniforms[3].max = 2; }, 57, 'max: 1.0', 'max: 2.0'],
        ['ember_trail', function (a) { a.transitionShader = 'hard_cut'; }, 45, 'soft_wipe', 'hard_cut'],
        ['ember_trail', function (a) { a.resources[1].file = 'sparks.mp4'; }, 49, 'embers.mp4', 'sparks.mp4'],
        ['static_noise', function (a) { a.emoji = '\u{1F4E1}'; }, 63, '\u{1F4FA}', '\u{1F4E1}'],
        ['plain_card', function (a) { a.uniforms[0].value = 0; }, 78, '1.0', '0.0'],
        ['plain_card', function (a) { a.uniforms[0].min = -1; a.uniforms[0].max = 1; }, 78, 'value: 1.0}', 'value: 1.0, min: -1.0, max: 1.0}']
    ];
    cases.forEach(function (c, i) {
        const where = 'case ' + (i + 1) + ' (' + c[0] + ', line ' + c[2] + ')';
        const out = edit(BLOCK, c[0], c[1], where);
        const changes = [];
        for (let k = 2; k < c.length; k += 3) {
            const old = BLOCK_LINES[c[k] - 1];
            check(old.split(c[k + 1]).length === 2, where + ': the text that goes is on the line once');
            changes.push([c[k], 1, old.replace(c[k + 1], c[k + 2])]);
        }
        same(out.r.text, patch(BLOCK, changes), where + ': the new text');
        same(short(out.r.diff), changes.map(function (ch) { return 'c' + ch[0]; }).join(' '), where + ': the diff');
        check(out.r.rewritten === false, where + ': not typed again as a whole');
    });

    // the first case in full, with its comment kept
    const out = config.updateBlock(BLOCK, Object.assign(clone(MODELS.hex_beacon), {
        uniforms: MODELS.hex_beacon.uniforms.map(function (u) { return u.name === 'glow' ? Object.assign({}, u, { value: 0.9 }) : u; })
    }));
    same(out.diff, [{
        kind: 'change', line: 17,
        before: '      glow: {type: "float", value: 0.6, min: 0.0, max: 2.0, step: 0.05}   # how bright the edges are',
        after: '      glow: {type: "float", value: 0.9, min: 0.0, max: 2.0, step: 0.05}   # how bright the edges are',
        oldLine: 17, newLine: 17
    }], 'the diff item of a changed line');
});

group('updateBlock: adding a suit slider adds its line after the last one', function () {
    function add(key, at, lines, where, make) {
        const out = edit(BLOCK, key, make || function (a) { a.uniforms.push(clone(PULSE)); }, where);
        same(out.r.text, patch(BLOCK, [[at, 0].concat(lines)]), where + ': the new text');
        same(short(out.r.diff), lines.map(function (l, i) { return 'a' + (at + i); }).join(' '), where + ': the diff');
        check(out.r.rewritten === false, where + ': not typed again as a whole');
        return out;
    }
    const out = add('hex_beacon', 22, ['      ' + PULSE_TEXT], 'after a per fin slider');
    same(out.r.diff, [{ kind: 'add', line: 22, before: null, after: '      ' + PULSE_TEXT, oldLine: null, newLine: 22 }], 'the diff item of an added line');
    add('tide_pool', 38, ['      ' + PULSE_TEXT], 'after a slider with odd spacing');
    add('ember_trail', 58, ['      ' + PULSE_TEXT], 'after a slider that runs over two lines');
    add('plain_card', 79, ['      ' + PULSE_TEXT], 'in the last animation');
    add('static_noise', 66, ['    uniforms:', '      ' + PULSE_TEXT], 'the first slider of an animation, before the settings the tool does not know');
    add('hex_beacon', 22, ['      wobble:', '        left: {type: "vec2", value: [0.0, 1.0], max: 2.0}', '        right: {type: "vec2", value: [1.0, 0.0], max: 2.0, rainbow: true}'],
        'a per fin slider', function (a) {
            a.uniforms.push({ name: 'wobble', perFin: true, left: { type: 'vec2', value: [0, 1], max: 2 }, right: { type: 'vec2', value: [1, 0], max: 2, rainbow: true } });
        });
    add('hex_beacon', 17, ['      ' + PULSE_TEXT], 'in the middle', function (a) { a.uniforms.splice(1, 0, clone(PULSE)); });
    add('hex_beacon', 16, ['      ' + PULSE_TEXT], 'in front', function (a) { a.uniforms.unshift(clone(PULSE)); });
    add('ember_trail', 53, ['      ' + PULSE_TEXT], 'in front of a per fin slider', function (a) { a.uniforms.splice(2, 0, clone(PULSE)); });
    add('hex_beacon', 15, ['      uMask: {type: image, file: "mask.png"}'], 'a resource', function (a) { a.resources.push({ name: 'uMask', type: 'image', file: 'mask.png' }); });
    add('tide_pool', 29, ['    resources:', '      iChannel0: {type: audio}'], 'the first resource of an animation', function (a) { a.resources.push({ name: 'iChannel0', type: 'audio' }); });
    add('tide_pool', 25, ['    type: overlay'], 'a type for an animation that has none', function (a) { a.type = 'overlay'; });
    add('tide_pool', 29, ['    render_scale: 0.5', '    transition_shader: "soft_wipe"'], 'settings that were not there', function (a) { a.renderScale = 0.5; a.transitionShader = 'soft_wipe'; });
});

group('updateBlock: removing a suit slider removes its lines only', function () {
    function remove(key, lines, where, make) {
        const out = edit(BLOCK, key, make, where);
        same(out.r.text, patch(BLOCK, lines.map(function (n) { return [n, 1]; })), where + ': the new text');
        same(short(out.r.diff), lines.map(function (n) { return 'r' + n; }).join(' '), where + ': the diff');
        check(out.r.rewritten === false, where + ': not typed again as a whole');
        return out;
    }
    const out = remove('hex_beacon', [17], 'a slider on one line', function (a) { a.uniforms.splice(1, 1); });
    same(out.r.diff, [{
        kind: 'remove', line: 17, before: '      glow: {type: "float", value: 0.6, min: 0.0, max: 2.0, step: 0.05}   # how bright the edges are',
        after: null, oldLine: 17, newLine: null
    }], 'the diff item of a removed line');
    remove('hex_beacon', [16], 'the first slider', function (a) { a.uniforms.shift(); });
    remove('hex_beacon', [19, 20, 21], 'a per fin slider', function (a) { a.uniforms.pop(); });
    remove('tide_pool', [30, 31, 32, 33, 34, 35], 'a slider written over six lines', function (a) { a.uniforms.shift(); });
    remove('tide_pool', [37], 'the last slider', function (a) { a.uniforms.pop(); });
    remove('ember_trail', [56, 57], 'a slider that runs over two lines', function (a) { a.uniforms.pop(); });
    remove('ember_trail', [51, 53, 54, 55], 'two sliders at once', function (a) { a.uniforms.splice(2, 1); a.uniforms.shift(); });
    remove('plain_card', [77, 78], 'the only slider: the "uniforms:" line goes with it', function (a) { a.uniforms = []; });
    remove('hex_beacon', [15, 16, 17, 18, 19, 20, 21], 'all sliders', function (a) { a.uniforms = []; });
    remove('hex_beacon', [14], 'a resource', function (a) { a.resources.pop(); });
    remove('hex_beacon', [12, 13, 14], 'all resources', function (a) { a.resources = []; });
    remove('ember_trail', [47], 'a resource next to a comment, the comment stays', function (a) { a.resources.shift(); });
    remove('ember_trail', [45], 'the transition', function (a) { delete a.transitionShader; });
    remove('ember_trail', [42], 'the render scale back at 1: a line without a comment goes', function (a) { a.renderScale = 1; });
    remove('hex_beacon', [6, 8], 'type and emoji', function (a) { delete a.type; a.emoji = ''; });
    remove('tide_pool', [34], 'one setting of a slider written over six lines', function (a) { delete a.uniforms[0].max; });
});

group('updateBlock: a new key lands after the last animation', function () {
    const fresh = config.newAnimation('new_one');
    const lines = ['', '  new_one:', '    type: base', '    name: "New One"', '    emoji: "\u2728"', '    left_shader: "new_one.glsl"', '    right_shader: "new_one.glsl"'];
    const r = config.updateBlock(BLOCK, fresh);
    same(r.text, patch(BLOCK, [[79, 0].concat(lines)]), 'the entry sits after the last animation, one blank line before it');
    same([r.isNew, r.rewritten, short(r.diff)], [true, false, 'a79 a80 a81 a82 a83 a84 a85'], 'isNew and the diff');
    same(r.diff[0], { kind: 'add', line: 79, before: null, after: '', oldLine: null, newLine: 79 }, 'the blank line comes first');
    check(r.text.slice(0, BLOCK.indexOf('\n\n# ======================== Audio')) === BLOCK.slice(0, BLOCK.indexOf('\n\n# ======================== Audio')),
        'everything up to the last animation is as it was');
    check(/"new_one\.glsl"\n\n# =+ Audio =+\n$/.test(r.text), 'the block still ends with its blank line and the comment above the next name');
    const back = config.parseAnimations(r.text);
    same(back.order, ORDER.concat(['new_one']), 'the new key is last');
    same(back.byKey.new_one, fresh, 'it reads back as the model');
    check(equal(back.byKey.new_one, fresh), 'deepEqual agrees');
    ORDER.forEach(function (key) { same(back.byKey[key], MODELS[key], 'the others are as they were: ' + key); });
    same(config.updateBlock(r.text, fresh), { text: r.text, isNew: false, diff: [], rewritten: false }, 'handing it in again changes nothing');
    same(config.replaceBlock(full, 'animations', r.text), full.replace('\n\n# ======================== Audio', '\n' + lines.join('\n') + '\n\n# ======================== Audio'),
        'back in the file, the rest of the file is byte for byte the same');

    // with sliders, resources and both kinds of slider
    const rich = Object.assign(config.newAnimation('rich_one'), {
        renderScale: 0.5, resources: [{ name: 'iChannel0', type: 'audio' }],
        uniforms: [clone(PULSE), clone(MODELS.hex_beacon.uniforms[3])]
    });
    const r2 = config.updateBlock(r.text, rich);
    same(r2.text, patch(r.text, [[86, 0, ''].concat(config.renderEntry(rich).replace(/\n$/, '').split('\n'))]), 'a second new key goes after the first, in house style');
    same(config.parseAnimations(r2.text).order, ORDER.concat(['new_one', 'rich_one']), 'both are there');
    same(config.parseAnimations(r2.text).byKey.rich_one, rich, 'the second one reads back');
});

group('updateBlock: per fin sliders and sliders written over several lines', function () {
    // one value for both fins, then one per fin, and back
    let out = edit(BLOCK, 'hex_beacon', function (a) {
        const u = a.uniforms[3];
        a.uniforms[3] = Object.assign({ name: u.name, perFin: false }, u.left);
    }, 'per fin to one value');
    same(out.r.text, patch(BLOCK, [[19, 3, '      spinSpeed: {type: "float", value: 0.05, min: -0.5, max: 0.5, step: 0.01}']]), 'per fin to one value: the new text');
    same(short(out.r.diff), 'c19 r20 r21', 'per fin to one value: the diff');
    let back = config.updateBlock(out.r.text, MODELS.hex_beacon);
    same(back.text, BLOCK, 'and back to per fin: the block is byte for byte what it was');

    out = edit(BLOCK, 'hex_beacon', function (a) {
        const u = a.uniforms[1];
        a.uniforms[1] = { name: 'glow', perFin: true, left: { type: 'float', value: u.value, min: 0, max: 2, step: 0.05 }, right: { type: 'float', value: 0.1, min: 0, max: 2, step: 0.05 } };
    }, 'one value to per fin');
    same(out.r.text, patch(BLOCK, [[17, 1, '      glow:   # how bright the edges are',
        '        left: {type: "float", value: 0.6, min: 0.0, max: 2.0, step: 0.05}',
        '        right: {type: "float", value: 0.1, min: 0.0, max: 2.0, step: 0.05}']]), 'one value to per fin: the comment stays on the line of the name');
    same(short(out.r.diff), 'c17 a18 a19', 'one value to per fin: the diff');
    back = config.updateBlock(out.r.text, MODELS.hex_beacon);
    same(back.text, BLOCK, 'and back to one value: the block is byte for byte what it was');

    // both fins of a per fin slider
    out = edit(BLOCK, 'ember_trail', function (a) { a.uniforms[2].left.value = 1.5; a.uniforms[2].right.value = 2.5; a.uniforms[2].right.rainbow = true; }, 'both fins');
    same(out.r.text, patch(BLOCK, [
        [54, 1, '        left: {type: "float", value: 1.5, min: 0.0, max: 3.0, step: 0.1, rainbow: true}'],
        [55, 1, '        right: {type: "float", value: 2.5, min: 0.0, max: 3.0, step: 0.1, rainbow: true}']
    ]), 'both fins: the new text');

    // a slider written over several lines stays written that way
    out = edit(BLOCK, 'tide_pool', function (a) {
        const u = a.uniforms[0];
        u.value[1] = 0.45;
        delete u.max;
        u.rainbow = true;
    }, 'several lines');
    same(out.r.text, patch(BLOCK, [[32, 1, '        value: [0.05, 0.45, 0.55]'], [34, 1], [36, 0, '        rainbow: true']]), 'several lines: only the lines that differ');
    same(short(out.r.diff), 'c32 r34 a35', 'several lines: the diff');
    back = config.updateBlock(out.r.text, MODELS.tide_pool);
    same(back.text, BLOCK, 'and back: max returns between min and step, the block is byte for byte what it was');

    // from several lines to per fin: that one is typed again in house style
    out = edit(BLOCK, 'tide_pool', function (a) {
        const u = a.uniforms[0], side = { type: u.type, value: u.value, min: u.min, max: u.max, step: u.step };
        a.uniforms[0] = { name: u.name, perFin: true, left: side, right: Object.assign({}, side, { value: [0.5, 0.4, 0.05] }) };
    }, 'several lines to per fin');
    same(out.r.text, patch(BLOCK, [[31, 5, '        left: {type: "vec3", value: [0.05, 0.4, 0.55], min: 0.0, max: 1.0, step: 0.01}',
        '        right: {type: "vec3", value: [0.5, 0.4, 0.05], min: 0.0, max: 1.0, step: 0.01}']]), 'several lines to per fin: the new text');
    check(out.r.rewritten === false, 'only that slider is typed again, not the animation');

    // the order of the sliders follows the model, lines move as they are
    out = edit(BLOCK, 'hex_beacon', function (a) { a.uniforms.push(a.uniforms.shift()); }, 'the first slider moves to the end');
    same(out.r.text, patch(BLOCK, [[16, 1], [22, 0, BLOCK_LINES[15]]]), 'the first slider moves to the end: its line moves as it is');
    out = edit(BLOCK, 'hex_beacon', function (a) { a.uniforms.unshift(a.uniforms.pop()); }, 'the per fin slider moves to the front');
    same(out.r.text, patch(BLOCK, [[16, 0, BLOCK_LINES[18], BLOCK_LINES[19], BLOCK_LINES[20]], [19, 3]]), 'the per fin slider moves to the front: its three lines move');
    out = edit(BLOCK, 'hex_beacon', function (a) { a.uniforms.reverse(); a.resources.reverse(); }, 'everything turned around');
    same(out.after.byKey.hex_beacon.uniforms.map(function (u) { return u.name; }), ['spinSpeed', 'rings', 'glow', 'mainColor'], 'turned around: the order');
    check(out.r.text.indexOf('# how bright the edges are') > 0 && out.r.rewritten === false, 'turned around: the comment moved with its line');
});

group('updateBlock: what the tool does not know survives', function () {
    const comments = BLOCK_LINES.filter(function (l) { return /^\s*#/.test(l); });
    const unknown = BLOCK_LINES.slice(65, 69);       // notes and future of static_noise
    same(unknown[0], '    notes: "a setting the tool does not know"   # it has to survive every edit', 'the fixture has its unknown settings on lines 66 to 69');
    const edits = [
        ['static_noise', function (a) { a.name = 'Static 2'; a.emoji = ''; }],
        ['static_noise', function (a) { a.uniforms.push(clone(PULSE)); a.resources.push({ name: 'iChannel0', type: 'audio' }); }],
        ['static_noise', function (a) { a.renderScale = 0.25; a.transitionShader = 'soft_wipe'; delete a.type; }],
        ['static_noise', function (a) { a.leftShader = ''; a.rightShader = 'other.glsl'; }],
        ['hex_beacon', function (a) { a.uniforms = []; a.resources = []; }],
        ['tide_pool', function (a) { a.uniforms.reverse(); }],
        ['ember_trail', function (a) { a.resources = []; a.uniforms.pop(); }],
        ['plain_card', function (a) { a.uniforms = []; }]
    ];
    edits.forEach(function (e, i) {
        const where = 'edit ' + (i + 1) + ' (' + e[0] + ')';
        const out = edit(BLOCK, e[0], e[1], where);
        const lines = out.r.text.split('\n');
        const at = lines.indexOf(unknown[0]);
        check(at > 0 && lines.slice(at, at + 4).join('\n') === unknown.join('\n'), where + ': the unknown settings are there, byte for byte');
        same(yaml.parse(out.r.text).animations.static_noise.future, { level: 3, tags: ['a', 'b'] }, where + ': the unknown group reads the same');
        // comment lines stay, apart from the one that sits among the resources that all go
        const kept = lines.filter(function (l) { return /^\s*#/.test(l); });
        same(kept, i === 6 ? comments.filter(function (l) { return l.indexOf('uMask') < 0; }) : comments, where + ': the comment lines');
        check(out.r.rewritten === false, where + ': not typed again as a whole');
    });
    // the comments at the end of lines stay too, unless their line goes
    const out = edit(BLOCK, 'hex_beacon', function (a) { a.renderScale = 0.9; a.uniforms[1].value = 1; }, 'comments at line ends');
    check(out.r.text.indexOf('    render_scale: 0.9  # the hexes are heavy\n') > 0, 'the comment after render_scale stays');
    check(out.r.text.indexOf('value: 1.0, min: 0.0, max: 2.0, step: 0.05}   # how bright the edges are\n') > 0, 'the comment after a slider stays');

    // things the tool can't hold stay where they are, as typed
    const odd = HEAD + [
        '    uniforms:',
        '      bare: 1.5',
        '      first: {type: "float", value: 1.0}',
        '      onefin: {left: {type: "float", value: 1.0}}',
        '      words: {type: "float", value: "abc"}   # words',
        '      matrix: {type: "mat4", value: [1.0, 2.0]}',
        '      last: {type: "float", value: 2.0, label: "Last one"}',
        '    resources:',
        '      strange: {type: sound}',
        '      iChannel0: {type: audio}',
        ''
    ].join('\n');
    same(config.parseAnimations(odd).byKey.a.uniforms.map(function (u) { return u.name; }), ['first', 'last'], 'the tool holds two of the six sliders');
    let o = edit(odd, 'a', function (a) { a.uniforms[0].value = 3; a.uniforms[1].value = 9; a.uniforms.push(clone(PULSE)); }, 'next to things it can\'t hold');
    same(o.r.text, patch(odd, [[8, 1, '      first: {type: "float", value: 3.0}'], [12, 1, '      last: {type: "float", value: 9.0, label: "Last one"}'],
        [13, 0, '      ' + PULSE_TEXT]]), 'changes around them leave them alone, a setting inside a slider that the tool does not know stays');
    o = edit(odd, 'a', function (a) { a.uniforms = []; a.resources = []; }, 'removing all it holds');
    same(o.r.text, patch(odd, [[8, 1], [12, 1], [15, 1]]), 'what it can\'t hold stays when everything else goes');
    o = edit(odd, 'a', function (a) { a.uniforms.reverse(); }, 'turning around what it holds');
    same(o.r.text, patch(odd, [[8, 1], [13, 0, '      first: {type: "float", value: 1.0}']]), 'the others keep their places');
    o = edit(odd, 'a', function (a) { a.uniforms.push({ name: 'bare', perFin: false, type: 'float', value: 1.5 }); }, 'the model brings a slider of that name');
    same(o.r.text, patch(odd, [[7, 1], [13, 0, '      bare: {type: "float", value: 1.5}']]), 'a slider of the model takes the place of one the tool could not hold');
    o = edit(odd, 'a', function (a) { a.uniforms[1].name = 'final'; }, 'another name for a slider with a setting the tool does not know');
    same(o.r.text, patch(odd, [[12, 1, '      final: {type: "float", value: 2.0, label: "Last one"}']]), 'the slider keeps what is written inside it under its new name');
    check(o.r.rewritten === false, 'another name: not typed again as a whole');
    const tail = HEAD + '    uniforms:\n      first: {type: "float", value: 1.0}\n      words: {type: "float", value: "abc"}\n';
    o = edit(tail, 'a', function (a) { a.uniforms.push(clone(PULSE)); }, 'one the tool can\'t hold is last');
    same(o.r.text, tail + '      ' + PULSE_TEXT + '\n', 'a new last slider goes after the last line of the sliders, whatever that one is');
    o = edit(tail, 'a', function (a) { a.uniforms.unshift(clone(PULSE)); }, 'one in front of them');
    same(o.r.text, patch(tail, [[7, 0, '      ' + PULSE_TEXT]]), 'a new first slider goes in front');
});

// ---- 5. other shapes of block

group('updateBlock: empty blocks, line breaks, indentation', function () {
    const entry = ['  foo:', '    type: base', '    name: "Foo"', '    emoji: "\u2728"', '    left_shader: "foo.glsl"', '    right_shader: "foo.glsl"'];
    const foo = config.newAnimation('foo');
    function fresh(block, expected, diff, where) {
        const r = config.updateBlock(block, foo);
        same(r.text, expected, where + ': the new text');
        same([r.isNew, r.rewritten, short(r.diff)], [true, false, diff], where + ': isNew and the diff');
        same(config.parseAnimations(r.text).byKey.foo, foo, where + ': it reads back');
        check(applyDiff(linesOf(block), r.diff, linesOf(r.text).length).join('\n') === linesOf(r.text).join('\n'), where + ': the diff fits');
    }
    fresh('animations:\n', 'animations:\n' + entry.join('\n') + '\n', 'a2 a3 a4 a5 a6 a7', 'an empty block: no blank line under the name');
    fresh('animations:', 'animations:\n' + entry.join('\n'), 'a2 a3 a4 a5 a6 a7', 'an empty block without a line break');
    fresh('animations: {}\n', 'animations:\n' + entry.join('\n') + '\n', 'c1 a2 a3 a4 a5 a6 a7', 'empty braces go');
    fresh('animations: ~  # none yet\n\n# tail\n', 'animations:  # none yet\n' + entry.join('\n') + '\n\n# tail\n', 'c1 a2 a3 a4 a5 a6 a7', 'a written null goes, its comment stays');
    fresh('animations:\n\n# tail\nnext: 1\n', 'animations:\n' + entry.join('\n') + '\n\n# tail\nnext: 1\n', 'a2 a3 a4 a5 a6 a7', 'what follows the block stays after it');
    fresh(HEAD, HEAD + '\n' + entry.join('\n') + '\n', 'a6 a7 a8 a9 a10 a11 a12', 'a block that ends with its last animation');
    fresh(HEAD.replace(/\n$/, ''), HEAD + '\n' + entry.join('\n'), 'a6 a7 a8 a9 a10 a11 a12', 'the same without a line break at the end');
    fresh(HEAD + '\n', HEAD + '\n' + entry.join('\n') + '\n\n', 'a6 a7 a8 a9 a10 a11 a12', 'a block that ends with a blank line still ends with one');
    fresh(HEAD + '    # last words about a\n  # about all of them\n\n# tail\n',
        HEAD + '    # last words about a\n  # about all of them\n\n' + entry.join('\n') + '\n\n# tail\n', 'a8 a9 a10 a11 a12 a13 a14',
        'indented comments belong to the animations, a comment in column 0 at the end stays at the end');
    fresh(HEAD.replace(/\n/g, '\r\n') + '\r\n# tail\r\n', (HEAD + '\n' + entry.join('\n') + '\n\n# tail\n').replace(/\n/g, '\r\n'),
        'a6 a7 a8 a9 a10 a11 a12', 'Windows line breaks');
    fresh(HEAD + 'other:\n  k: 1\n', HEAD + '\n' + entry.join('\n') + '\nother:\n  k: 1\n', 'a6 a7 a8 a9 a10 a11 a12', 'before another name in the same text');

    // a block indented by four: the new entry and new lines follow what is there
    const wide = 'animations:\n    a:\n        name: "A"\n        left_shader: "a.glsl"\n        right_shader: "a.glsl"\n';
    let r = config.updateBlock(wide, Object.assign(config.newAnimation('foo'), { uniforms: [clone(PULSE), clone(MODELS.hex_beacon.uniforms[3])] }));
    same(r.text, wide + ['', '    foo:', '        type: base', '        name: "Foo"', '        emoji: "\u2728"', '        left_shader: "foo.glsl"',
        '        right_shader: "foo.glsl"', '        uniforms:', '            ' + PULSE_TEXT, '            spinSpeed:',
        '                left: {type: "float", value: 0.05, min: -0.5, max: 0.5, step: 0.01}',
        '                right: {type: "float", value: -0.05, min: -0.5, max: 0.5, step: 0.01}', ''].join('\n'), 'a new entry in a block indented by four');
    let o = edit(wide, 'a', function (a) { a.uniforms.push(clone(PULSE)); a.resources.push({ name: 'iChannel0', type: 'audio' }); a.type = 'base'; }, 'indented by four');
    same(o.r.text, patch(wide, [[3, 0, '        type: base'], [6, 0, '        resources:', '            iChannel0: {type: audio}', '        uniforms:', '            ' + PULSE_TEXT]]),
        'new settings in a block indented by four');

    // the end of the text
    const open = HEAD + '    uniforms:\n      x: {type: "float", value: 1.0}  # c';
    o = edit(open, 'a', function (a) { a.uniforms[0].value = 2; }, 'no final line break, a value');
    same(o.r.text, open.replace('1.0', '2.0'), 'a value on a last line without a line break');
    o = edit(open, 'a', function (a) { a.uniforms.push(clone(PULSE)); }, 'no final line break, one more');
    same(o.r.text, open + '\n      ' + PULSE_TEXT, 'a line added after a last line without a line break');
    o = edit(open, 'a', function (a) { a.uniforms = []; }, 'no final line break, all go');
    same(o.r.text, HEAD.replace(/\n$/, ''), 'the last lines go and the text still ends without a line break');
    o = edit(open.replace(/\n/g, '\r\n'), 'a', function (a) { a.uniforms[0].value = 2; a.uniforms.push(clone(PULSE)); }, 'Windows line breaks, no final one');
    same(o.r.text, (open.replace('1.0', '2.0') + '\n      ' + PULSE_TEXT).replace(/\n/g, '\r\n'), 'Windows line breaks without a final one');

    // settings in another order than house style
    const mixed = 'animations:\n  a:\n    uniforms:\n      x: {type: "float", value: 1.0}\n    right_shader: "a.glsl"\n    left_shader: "a.glsl"\n    name: "A"\n';
    o = edit(mixed, 'a', function (a) { a.type = 'base'; a.renderScale = 0.5; a.emoji = 'x'; a.resources.push({ name: 'iChannel0', type: 'audio' }); }, 'another order');
    same(o.r.text, patch(mixed, [[3, 0, '    type: base'], [8, 0, '    emoji: "x"', '    render_scale: 0.5', '    resources:', '      iChannel0: {type: audio}']]),
        'new settings go after the last one that house style writes before them');

    // comments among the sliders
    const noted = HEAD + ['    uniforms:   # the sliders', '      # about x', '      x: {type: "float", value: 1.0}', '      # about y',
        '      y: {type: "float", value: 2.0}', '        # tucked in under y', '      # z: {type: "float", value: 3.0}', '  b:', '    name: "B"',
        '    left_shader: "b.glsl"', '    right_shader: "b.glsl"', ''].join('\n');
    o = edit(noted, 'a', function (a) { a.uniforms.shift(); }, 'comments, the first goes');
    same(o.r.text, patch(noted, [[8, 1]]), 'a comment line above a slider that goes stays');
    o = edit(noted, 'a', function (a) { a.uniforms.pop(); }, 'comments, the last goes');
    same(o.r.text, patch(noted, [[10, 2]]), 'a comment tucked in under a slider goes with it');
    o = edit(noted, 'a', function (a) { a.uniforms.push(clone(PULSE)); }, 'comments, one more');
    same(o.r.text, patch(noted, [[12, 0, '      ' + PULSE_TEXT]]), 'a new last slider goes after the last one and what is tucked in under it');
    o = edit(noted, 'a', function (a) { a.uniforms.unshift(clone(PULSE)); }, 'comments, one in front');
    same(o.r.text, patch(noted, [[7, 0, '      ' + PULSE_TEXT]]), 'a new first slider does not get between a slider and the comment above it');
    o = edit(noted, 'a', function (a) { a.uniforms = []; }, 'comments, all go');
    same(o.r.text, patch(noted, [[6, 7]]), 'when all go, the part goes with the comments inside it');
    o = edit(noted, 'a', function (a) { a.uniforms.reverse(); }, 'comments, turned around');
    same(o.r.text, patch(noted, [[8, 1], [12, 0, '      x: {type: "float", value: 1.0}']]), 'a moved slider leaves the comment lines where they are');
});

group('updateBlock: shapes it types again, and what it refuses', function () {
    // sliders inside braces can be changed where they are
    const braces = HEAD + '    uniforms: {x: {type: float, value: 1.0}, y: {type: float, value: 2.0}}  # c\n';
    let o = edit(braces, 'a', function (a) { a.uniforms[1].value = 5; a.uniforms[0].max = 2; }, 'inside braces');
    same(o.r.text, HEAD + '    uniforms: {x: {type: float, value: 1.0, max: 2.0}, y: {type: float, value: 5.0}}  # c\n', 'inside braces: changed where they are');
    check(o.r.rewritten === false, 'inside braces: not typed again');
    o = edit(braces, 'a', function (a) { a.uniforms[1].name = 'z'; }, 'inside braces, another name');
    same(o.r.text, HEAD + '    uniforms: {x: {type: float, value: 1.0}, z: {type: float, value: 2.0}}  # c\n', 'inside braces: a name changed where it is');
    check(o.r.rewritten === false, 'inside braces, another name: not typed again');
    // adding one there means typing the animation again in house style
    o = edit(braces, 'a', function (a) { a.uniforms.push(clone(PULSE)); }, 'inside braces, one more');
    same(o.r.text, HEAD + '    uniforms:\n      x: {type: "float", value: 1.0}\n      y: {type: "float", value: 2.0}\n      ' + PULSE_TEXT + '\n', 'inside braces: one more types it again');
    check(o.r.rewritten === true, 'rewritten says so');

    // an animation written inside braces
    const flow = 'animations:\n  a: {name: "A", left_shader: "a.glsl", right_shader: "a.glsl"}  # c\n  b:\n    name: "B"\n    left_shader: "b.glsl"\n    right_shader: "b.glsl"\n';
    let r = config.updateBlock(flow, config.parseAnimations(flow).byKey.a);
    same([r.text === flow, r.diff, r.isNew, r.rewritten], [true, [], false, false], 'an animation inside braces is left alone when nothing changes');
    o = edit(flow, 'a', function (a) { a.name = 'AA'; }, 'an animation inside braces');
    same(o.r.text, patch(flow, [[2, 1, '  a:  # c', '    name: "AA"', '    left_shader: "a.glsl"', '    right_shader: "a.glsl"']]), 'an animation inside braces is typed again, its comment stays');
    check(o.r.rewritten === true, 'rewritten says so');

    // an animation with nothing under it
    const hollow = 'animations:\n  a:   # todo\n  b:\n    name: "B"\n    left_shader: "b.glsl"\n    right_shader: "b.glsl"\n';
    r = config.updateBlock(hollow, config.newAnimation('a'));
    same(r.text, patch(hollow, [[3, 0, '    type: base', '    name: "A"', '    emoji: "\u2728"', '    left_shader: "a.glsl"', '    right_shader: "a.glsl"']]),
        'an animation with nothing under it gets its settings');
    same([r.isNew, r.rewritten, short(r.diff)], [false, true, 'a3 a4 a5 a6 a7'], 'it is not new, the key was there');

    // parts with nothing under them
    const bare = HEAD + '    uniforms:   # none yet\n  b:\n    name: "B"\n    left_shader: "b.glsl"\n    right_shader: "b.glsl"\n';
    r = config.updateBlock(bare, config.parseAnimations(bare).byKey.a);
    same([r.text === bare, r.diff], [true, []], 'a bare "uniforms:" line is left alone when nothing changes');
    o = edit(bare, 'a', function (a) { a.uniforms.push(clone(PULSE)); }, 'a bare uniforms line');
    same(o.r.text, patch(bare, [[7, 0, '      ' + PULSE_TEXT]]), 'the first slider goes under a bare "uniforms:" line');
    const empty = HEAD + '    uniforms: {}   # none yet\n';
    o = edit(empty, 'a', function (a) { a.uniforms.push(clone(PULSE)); }, 'empty braces');
    same(o.r.text, HEAD + '    uniforms:   # none yet\n      ' + PULSE_TEXT + '\n', 'empty braces make room for the first slider');

    // values and settings written in other ways
    const lists = HEAD + ['    resources:', '      iChannel0:', '        type: audio', '      uPic:', '        type: image', '        file: pic.png   # the picture',
        '    uniforms:', '      color:', '        type: vec3', '        value:', '          - 0.1', '          - 0.2   # green', '          - 0.3', '        min: 0', ''].join('\n');
    o = edit(lists, 'a', function (a) { a.uniforms[0].value[1] = 0.9; }, 'a list written with dashes');
    same(o.r.text, patch(lists, [[17, 1, '          - 0.9   # green']]), 'one number of a list written with dashes');
    o = edit(lists, 'a', function (a) { a.uniforms[0].type = 'vec4'; a.uniforms[0].value.push(1); }, 'a longer list');
    same(o.r.text, patch(lists, [[14, 5, '        type: "vec4"', '        value: [0.1, 0.2, 0.3, 1.0]']]), 'a list that changes its size is typed on one line');
    o = edit(lists, 'a', function (a) { a.resources[1].file = 'new.png'; a.resources[0].type = 'video'; a.resources[0].file = 'clip.mp4'; }, 'resources over several lines');
    same(o.r.text, patch(lists, [[8, 1, '        type: video', '        file: "clip.mp4"'], [11, 1, '        file: "new.png"   # the picture']]), 'resources written over several lines');
    const numbers = HEAD + '    uniforms:\n      x: {type: float, value: 1.0e+3, min: +1, max: 0x10, step: 1_0}\n      y: {type: int, value: 3.0}\n';
    same(config.parseAnimations(numbers).byKey.a.uniforms, [{ name: 'x', perFin: false, type: 'float', value: 1000, min: 1, max: 16, step: 10 },
        { name: 'y', perFin: false, type: 'int', value: 3 }], 'numbers written in other ways');
    o = edit(numbers, 'a', function (a) { a.uniforms[0].max = 17; a.uniforms[1].value = 4; }, 'numbers written in other ways');
    same(o.r.text, numbers.replace('0x10', '17.0').replace('3.0', '4'), 'only the numbers that change are typed again');
    const typed = HEAD + '    uniforms:\n      v: {type: vec3, value: [0.30, 1, 5.0e+1]}\n      w: {type: "vec2", value: [ 1 ,2 ]}\n';
    o = edit(typed, 'a', function (a) { a.uniforms[0].value[2] = 60; a.uniforms[1].value[0] = 3; }, 'numbers in a list');
    same(o.r.text, typed.replace('5.0e+1', '60.0').replace('[ 1 ,', '[ 3.0 ,'), 'the other numbers of a list stay as typed');
    const long = 'animations:\n  a:\n    name: "a very long\n      name"\n    left_shader: a.glsl\n    right_shader: a.glsl\n';
    o = edit(long, 'a', function (a) { a.name = 'short'; }, 'a name over two lines');
    same(o.r.text, patch(long, [[3, 2, '    name: "short"']]), 'a name over two lines');
    const keys = 'animations:\n  1:\n    name: "One"\n    left_shader: "a.glsl"\n    right_shader: "a.glsl"\n  "two words":\n    name: "Two"\n    left_shader: "a.glsl"\n    right_shader: "a.glsl"\n';
    same(config.parseAnimations(keys).order, ['1', 'two words'], 'keys that are not plain words');
    o = edit(keys, '1', function (a) { a.name = 'Uno'; }, 'a number as key');
    same(o.r.text, keys.replace('"One"', '"Uno"'), 'a number as key');
    o = edit(keys, 'two words', function (a) { a.name = 'Dos'; }, 'a quoted key');
    same(o.r.text, keys.replace('"Two"', '"Dos"'), 'a quoted key');

    // what it refuses, with a message for the user, and without changing anything
    throwsError(function () { config.updateBlock(HEAD + '    name: "again"\n', config.newAnimation('zz')); }, /6/, 'a block with a mistake in it');
    throwsError(function () { config.updateBlock('animations:\n\ta:\n', config.newAnimation('zz')); }, /2/, 'a block with a tab');
    throwsError(function () { config.updateBlock('display:\n  a: 1\n', config.newAnimation('zz')); }, /animations/, 'a text that is not the animations');
    throwsError(function () { config.updateBlock('animations: [a, b]\n', config.newAnimation('zz')); }, /./, 'animations as a list');
    throwsError(function () { config.updateBlock('animations: {a: {name: "A"}}\n', config.newAnimation('zz')); }, /"zz"/, 'animations inside braces');
    throwsError(function () { config.updateBlock('animations:\n  a: {name: "A", left_shader: "a.glsl", right_shader: "a.glsl", zzz: 1}\n',
        { key: 'a', name: 'AA', leftShader: 'a.glsl', rightShader: 'a.glsl' }); }, /"a"/, 'typing it again would lose a setting the tool does not know');
    const oneLine = 'animations:\n  a: {name: "A", left_shader: "a.glsl", right_shader: "a.glsl", uniforms: {good: {type: "float", value: 1.0}, words: {type: "float", value: "abc"}}}\n';
    const inBraces = config.parseAnimations(oneLine).byKey.a;
    same(inBraces.uniforms, [{ name: 'good', perFin: false, type: 'float', value: 1 }], 'inside braces: the slider the tool can hold');
    r = config.updateBlock(oneLine, inBraces);
    same([r.text === oneLine, r.diff, r.rewritten], [true, [], false], 'inside braces: nothing changes when the model did not');
    inBraces.name = 'AA';
    throwsError(function () { config.updateBlock(oneLine, inBraces); }, /"a"/, 'typing it again would lose a slider the tool can\'t hold');
    const partly = HEAD + '    resources: {iChannel0: {type: audio, gain: 2.0}}\n    uniforms: {level: {type: "float", value: 1.0, unit: dB}}\n';
    o = edit(partly, 'a', function (a) { a.uniforms[0].value = 2; }, 'a value inside braces');
    same(o.r.text, partly.replace('1.0', '2.0'), 'a value inside braces changes where it is, what the tool does not know stays next to it');
    const grown = config.parseAnimations(partly).byKey.a;
    grown.uniforms.push(clone(PULSE));
    throwsError(function () { config.updateBlock(partly, grown); }, /"a"/, 'a new slider inside braces would lose a setting the tool does not know');
    const two = clone(MODELS.plain_card);
    two.uniforms.push(clone(two.uniforms[0]));
    throwsError(function () { config.updateBlock(BLOCK, two); }, /"plain_card"/, 'two sliders of the same name');
    const misfit = clone(MODELS.plain_card);
    misfit.uniforms[0].value = [1, 2];
    throwsError(function () { config.updateBlock(BLOCK, misfit); }, /"plain_card"/, 'a value that does not fit its type');
    const nan = clone(MODELS.plain_card);
    nan.uniforms[0].value = NaN;
    throwsError(function () { config.updateBlock(BLOCK, nan); }, /"plain_card"/, 'a value that is not a number');
    const strange = clone(MODELS.plain_card);
    strange.uniforms[0].type = 'mat4';
    throwsError(function () { config.updateBlock(BLOCK, strange); }, /"plain_card"/, 'a type the tool does not know');
    const sound = clone(MODELS.hex_beacon);
    sound.resources[0].type = 'sound';
    throwsError(function () { config.updateBlock(BLOCK, sound); }, /"hex_beacon"/, 'a resource type the tool does not know');
    // things that are not an animation at all get a message too, never a crash and never a line in the file
    const nameless = SM.t('config.keyEmpty');
    [undefined, null, {}, { key: 7 }, { key: '' }, 'hex_beacon'].forEach(function (thing, i) {
        throwsError(function () { config.updateBlock(BLOCK, thing); }, /./, 'not an animation, case ' + (i + 1));
        let said = '';
        try { config.updateBlock(BLOCK, thing); } catch (e) { said = e.message; }
        same(said, nameless, 'not an animation, case ' + (i + 1) + ': the message asks for a name');
    });
    throwsError(function () { config.renderEntry({}); }, /./, 'renderEntry without a key');
    [{ key: 'zz', uniforms: [{ name: 'x', perFin: true }] }, { key: 'zz', uniforms: 'none' }, { key: 'zz', resources: [null] },
        { key: 'zz', uniforms: [{ name: 'x', perFin: false }] }].forEach(function (thing, i) {
        throwsError(function () { config.updateBlock(BLOCK, thing); }, /"zz"/, 'a broken animation, case ' + (i + 1));
        throwsError(function () { config.renderEntry(thing); }, /"zz"/, 'a broken animation through renderEntry, case ' + (i + 1));
    });
});

// ---- 6. random edits, the same ones on every run

function mulberry(seed) {
    let s = seed >>> 0;
    return function () {
        s = (s + 0x6D2B79F5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// Random edits on one block. Returns how many were done. Every one goes through edit() above.
function randomEdits(block, rounds, seed, label) {
    const rnd = mulberry(seed);
    function int(n) { return Math.floor(rnd() * n); }
    function pick(list) { return list[int(list.length)]; }
    function chance(p) { return rnd() < p; }
    function num() {
        const r = rnd();
        if (r < 0.5) { return Math.round((rnd() * 4 - 2) * 100) / 100; }
        if (r < 0.7) { return int(20) - 10; }
        return pick([0, 1, -1, 0.5, 1e-7, 123456789.125, 1e21, 0.1 + 0.2, 1 / 3, -0.000015, 255]);
    }
    function valueFor(type) {
        if (type === 'float') { return num(); }
        if (type === 'int') { return int(20) - 5; }
        const v = [];
        for (let i = Number(type.slice(3)); i > 0; i--) { v.push(num()); }
        return v;
    }
    function side(type) {
        const s = { type: type, value: valueFor(type) };
        if (chance(0.7)) { s.min = num(); }
        if (chance(0.7)) { s.max = num(); }
        if (chance(0.6)) { s.step = num(); }
        if (chance(0.2)) { s.rainbow = true; }
        if (chance(0.15)) { s.externalColor = true; }
        if (chance(0.1)) { s.externalColorAnalogous = true; }
        return s;
    }
    let counter = 0;
    function freshName(a) {
        let n;
        do { n = 'smTest' + (++counter); } while (a.uniforms.some(function (u) { return u.name === n; }) || a.resources.some(function (x) { return x.name === n; }));
        return n;
    }
    function newUniform(a) {
        const type = pick(['float', 'float', 'int', 'vec2', 'vec3', 'vec3', 'vec4']);
        if (chance(0.2)) {
            const l = side(type), r = clone(l);
            r.value = valueFor(type);
            return { name: freshName(a), perFin: true, left: l, right: r };
        }
        return Object.assign({ name: freshName(a), perFin: false }, side(type));
    }
    function sides(u) { return u.perFin ? [u.left, u.right] : [u]; }
    const changes = [
        function (a) {
            if (!a.uniforms.length) { return false; }
            const s = pick(sides(pick(a.uniforms)));
            if (Array.isArray(s.value)) { s.value[int(s.value.length)] = num(); } else { s.value = s.type === 'int' ? int(30) : num(); }
            return true;
        },
        function (a) {
            if (!a.uniforms.length) { return false; }
            const u = pick(a.uniforms), f = pick(['min', 'max', 'step']);
            sides(u).forEach(function (s) { if (s[f] !== undefined && chance(0.3)) { delete s[f]; } else { s[f] = num(); } });
            return true;
        },
        function (a) {
            if (!a.uniforms.length) { return false; }
            const s = pick(sides(pick(a.uniforms))), f = pick(['rainbow', 'externalColor', 'externalColorAnalogous']);
            if (s[f]) { delete s[f]; } else { s[f] = true; }
            return true;
        },
        function (a) {
            if (!a.uniforms.length) { return false; }
            const u = pick(a.uniforms), type = pick(['float', 'int', 'vec2', 'vec3', 'vec4']);
            sides(u).forEach(function (s) { s.type = type; s.value = valueFor(type); });
            return true;
        },
        function (a) {
            if (!a.uniforms.length) { return false; }
            const i = int(a.uniforms.length), u = a.uniforms[i];
            if (u.perFin) {
                a.uniforms[i] = Object.assign({ name: u.name, perFin: false }, clone(pick([u.left, u.right])));
            } else {
                const s = clone(u);
                delete s.name;
                delete s.perFin;
                const r = clone(s);
                r.value = valueFor(r.type);
                a.uniforms[i] = { name: u.name, perFin: true, left: s, right: r };
            }
            return true;
        },
        function (a) { a.uniforms.push(newUniform(a)); return true; },
        function (a) { a.uniforms.splice(int(a.uniforms.length + 1), 0, newUniform(a)); return true; },
        function (a) {
            if (!a.uniforms.length) { return false; }
            a.uniforms.splice(int(a.uniforms.length), 1);
            return true;
        },
        function (a) {
            if (!a.uniforms.length) { return false; }
            pick(a.uniforms).name = freshName(a);
            return true;
        },
        function (a) {
            if (a.uniforms.length < 2) { return false; }
            const i = int(a.uniforms.length), j = int(a.uniforms.length);
            if (i === j) { return false; }
            const t = a.uniforms[i];
            a.uniforms[i] = a.uniforms[j];
            a.uniforms[j] = t;
            return true;
        },
        function (a) {
            if (!a.uniforms.length || !chance(0.3)) { return false; }
            a.uniforms = [];
            return true;
        },
        function (a) {
            const f = pick(['name', 'emoji', 'renderScale', 'type', 'transitionShader', 'rightShader']);
            if (f === 'name') { a.name = pick(['New name', 'Quote " inside', 'Back\\slash', 'accent \u00E9 \u{1F506}', 'yes', '123', ' padded ', 'a: b # c', 'tab\there']); }
            if (f === 'emoji') { a.emoji = pick(['', '\u{1F525}', '\u2744\uFE0F', 'x']); }
            if (f === 'renderScale') { a.renderScale = pick([1, 0.5, 0.75, 0.25, 2, 0.333]); }
            if (f === 'type') { if (chance(0.3)) { delete a.type; } else { a.type = pick(['base', 'overlay']); } }
            if (f === 'transitionShader') { if (chance(0.4)) { delete a.transitionShader; } else { a.transitionShader = pick(['soft_wipe', 'glitch cut']); } }
            if (f === 'rightShader') { a.rightShader = pick(['other.glsl', 'dir/right one.glsl']); }
            return true;
        },
        function (a) {
            const r = rnd();
            if (r < 0.3 && a.resources.length) { a.resources.splice(int(a.resources.length), 1); return true; }
            if (r < 0.5 && a.resources.length) {
                const res = pick(a.resources);
                if (res.type === 'audio') { res.type = 'image'; res.file = 'pic.png'; } else if (chance(0.5)) { res.file = 'other file.png'; } else { res.type = 'audio'; delete res.file; }
                return true;
            }
            if (r < 0.6 && a.resources.length > 1) { a.resources.reverse(); return true; }
            const type = pick(['audio', 'image', 'video']);
            const res = { name: freshName(a), type: type };
            if (type !== 'audio') { res.file = type === 'image' ? 'img.png' : 'clip.mp4'; }
            a.resources.splice(int(a.resources.length + 1), 0, res);
            return true;
        }
    ];
    const order = config.parseAnimations(block).order;
    let text = block, done = 0;
    for (let round = 0; round < rounds; round++) {
        if (chance(0.1)) { text = block; }
        const at = int(order.length);
        const where = label + ', random edit ' + (round + 1) + ' on animation ' + (at + 1);
        let any = false;
        const out = edit(text, order[at], function (a) {
            for (let k = 1 + int(3); k > 0; k--) { any = pick(changes)(a) || any; }
        }, where);
        check(out.r.rewritten === false, where + ': the animation was typed again as a whole');
        if (any) { done++; }
        text = out.r.text;
    }
    return done;
}

group('updateBlock: 400 random edits on the fixture', function () {
    [BLOCK, BLOCK.replace(/\n/g, '\r\n'), BLOCK.replace(/\n+$/, '')].forEach(function (text, i) {
        const done = randomEdits(text, i === 0 ? 200 : 100, 20260 + i, 'variant ' + (i + 1));
        check(done > 50, 'most random edits change something');
    });
});

// ---- 7. the real config files, when they are there. Nothing of them is printed.

function realFile(label, file) {
    const text = fs.readFileSync(file, 'utf8');
    let block = null;

    group('extractBlocks on ' + label, function () {
        let whole = null;
        try { whole = yaml.parse(text); } catch (e) { whole = null; }
        check(whole !== null && typeof whole === 'object' && !Array.isArray(whole), 'the file can be read');
        const names = Object.keys(whole);
        const found = tiles(text, names, label);
        check(Object.keys(found).length === names.length, 'the scan finds every top level name the YAML reader finds');
        names.forEach(function (n, i) {
            let alone = null;
            try { alone = yaml.parse(found[n].text); } catch (e) { alone = null; }
            check(alone !== null && Object.keys(alone).length === 1 && equal(alone[n], whole[n]), 'block ' + (i + 1) + ' read alone says what the file says under that name');
        });
        check(Object.prototype.hasOwnProperty.call(found, 'animations'), 'there is an animations block');
        block = found.animations.text;
        check(config.replaceBlock(text, 'animations', block) === text, 'putting the animations back gives the same file');
    }, true);
    if (block === null) { return; }

    group('updateBlock on the animations of ' + label, function () {
        const parsed = config.parseAnimations(block);
        const anims = yaml.compose(block).pairs[0].value;
        check(parsed.order.length > 0 && parsed.order.length <= anims.pairs.length, 'animations are read');
        const oldLines = linesOf(block);
        let values = 0, added = 0, removed = 0, fins = 0;

        parsed.order.forEach(function (key, i) {
            const where = 'animation ' + (i + 1);
            const model = parsed.byKey[key];
            const node = pairOf(anims, key).value;
            const part = pairOf(node, 'uniforms');

            // (1) nothing changes
            let r = null;
            try { r = config.updateBlock(block, model); } catch (e) { r = null; }
            check(r !== null && r.text === block && r.diff.length === 0 && r.isNew === false && r.rewritten === false,
                where + ': an unchanged model changed the text');

            if (model.uniforms.length) {
                const j = i % model.uniforms.length, u = model.uniforms[j];
                const pair = pairOf(part.value, u.name);
                const sideNode = u.perFin ? pairOf(pair.value, 'left').value : pair.value;
                const valueNode = pairOf(sideNode, 'value').value;
                const target = valueNode.kind === 'seq' ? valueNode.items[0] : valueNode;

                // (2) one value: that line changes, and on it only the number
                let out = edit(block, key, function (a) {
                    const s = a.uniforms[j].perFin ? a.uniforms[j].left : a.uniforms[j];
                    if (Array.isArray(s.value)) { s.value[0] += 1; } else { s.value += 1; }
                }, where + ', a value');
                check(out.r.diff.length === 1 && out.r.diff[0].kind === 'change' && out.r.diff[0].oldLine === target.line && out.r.diff[0].newLine === target.line,
                    where + ': a changed value is not exactly one changed line');
                const was = out.r.diff[0].before, now = out.r.diff[0].after;
                const rest = was.length - (target.col + (target.end - target.start));
                check(was.slice(0, target.col) === now.slice(0, target.col) && was.slice(was.length - rest) === now.slice(now.length - rest),
                    where + ': more than the number changed on the line, or its comment is gone');
                check(out.r.rewritten === false, where + ': typed again as a whole for one value');
                values++;

                // (4) removing it removes its lines only
                out = edit(block, key, function (a) { a.uniforms.splice(j, 1); }, where + ', one slider less');
                const firstLine = model.uniforms.length === 1 ? part.key.line : pair.key.line;
                const gone = out.r.diff.map(function (d) { return d.oldLine; });
                check(out.r.diff.every(function (d) { return d.kind === 'remove'; }) && gone[0] === firstLine &&
                    gone.every(function (n, k) { return n === firstLine + k; }) && gone[gone.length - 1] >= lastLineOf(pair),
                where + ': removing a slider did not remove exactly its lines');
                check(gone.every(function (n) { return n <= lastLineOf(pair) || /^\s*#/.test(oldLines[n - 1]); }),
                    where + ': removing a slider took a line that is not its own');
                removed++;

                // (6) one value for both fins, one per fin, and back: the same animation again
                if (u.perFin || i % 4 === 0) {
                    out = edit(block, key, function (a) {
                        const x = a.uniforms[j];
                        if (x.perFin) {
                            a.uniforms[j] = Object.assign({ name: x.name, perFin: false }, x.left);
                        } else {
                            const s = clone(x);
                            delete s.name;
                            delete s.perFin;
                            a.uniforms[j] = { name: x.name, perFin: true, left: s, right: clone(s) };
                        }
                    }, where + ', per fin switched');
                    let back = null;
                    try { back = config.updateBlock(out.r.text, model); } catch (e) { back = null; }
                    check(back !== null && equal(config.parseAnimations(back.text).byKey[key], model), where + ': switching per fin and back does not give the same animation');
                    fins++;
                }
            }

            // (3) one more slider: one line after the last one
            const out = edit(block, key, function (a) { a.uniforms.push(clone(PULSE)); }, where + ', one more slider');
            const lines = out.r.diff;
            if (model.uniforms.length && part && part.value.kind === 'map' && !part.value.flow) {
                const last = part.value.pairs[part.value.pairs.length - 1];
                check(lines.length === 1 && lines[0].kind === 'add' && lines[0].after === ' '.repeat(last.key.col) + PULSE_TEXT,
                    where + ': one more slider is not one added line in house style');
                check(lines[0].newLine > lastLineOf(last) && oldLines.slice(lastLineOf(last), lines[0].newLine - 1).every(function (l) { return /^\s*#/.test(l); }),
                    where + ': the new slider is not right after the last one');
            } else {
                check(lines.every(function (d) { return d.kind === 'add' || d.kind === 'change'; }) && lines[lines.length - 1].after.trim() === PULSE_TEXT,
                    where + ': the first slider of an animation is not added in house style');
            }
            added++;
        });

        // (5) a new key
        const fresh = Object.assign(config.newAnimation('sm_test_new_entry'), { uniforms: [clone(PULSE)] });
        let r = null;
        try { r = config.updateBlock(block, fresh); } catch (e) { r = null; }
        check(r !== null && r.isNew === true && r.rewritten === false, 'a new key is not taken');
        const after = config.parseAnimations(r.text);
        check(after.order.length === parsed.order.length + 1 && after.order[after.order.length - 1] === 'sm_test_new_entry', 'the new key is not the last animation');
        check(equal(after.byKey.sm_test_new_entry, fresh), 'the new animation does not read back as the model');
        check(parsed.order.every(function (k) { return equal(after.byKey[k], parsed.byKey[k]); }), 'a new key changed another animation');
        const newLines = linesOf(r.text);
        check(r.diff.length > 0 && r.diff.every(function (d, k) { return d.kind === 'add' && d.newLine === r.diff[0].newLine + k; }), 'a new key is not one run of added lines');
        check(applyDiff(oldLines, r.diff, newLines.length).join('\n') === newLines.join('\n'), 'the diff of a new key does not fit');
        const lastPair = anims.pairs[anims.pairs.length - 1];
        const firstAdded = r.diff[0].newLine, lastAdded = r.diff[r.diff.length - 1].newLine;
        check(firstAdded > lastLineOf(lastPair) && oldLines.slice(lastLineOf(lastPair), firstAdded - 1).every(function (l) { return /^\s+#/.test(l); }),
            'the new key is not right after the last animation');
        check(r.diff[0].after === '' && /^\s+sm_test_new_entry:$/.test(r.diff[1].after), 'the new key does not start with one blank line');
        check(newLines.slice(lastAdded).every(function (l) { return /^(#.*)?$/.test(l); }), 'something else than blank lines and comments in column 0 follows the new key');
        check(newLines.slice(lastAdded).join('\n') === oldLines.slice(firstAdded - 1).join('\n') && /\n$/.test(block) === /\n$/.test(r.text),
            'the block does not end the way it did');
        check(config.replaceBlock(text, 'animations', r.text).length === text.length + (r.text.length - block.length), 'back in the file the rest is not the same');

        check(values > 0 && added === parsed.order.length && removed === values, 'every property was tried');
        const done = randomEdits(block, 40, 4242, label);
        check(done > 10 && fins >= 0, 'random edits ran');
    }, true);
}

const files = [['config.yaml of this repo', path.resolve(__dirname, '..', '..', '..', 'config.yaml')]];
(process.env.SM_EXTRA_CONFIGS || '').split(path.delimiter).filter(Boolean).forEach(function (file, i) {
    files.push(['extra config ' + (i + 1), file]);
});
for (const [label, file] of files) {
    if (!fs.existsSync(file)) { skip('the animations of ' + label, 'the file is not there'); continue; }
    realFile(label, file);
}

if (failed) {
    console.log(failed + ' group(s) failed');
    process.exit(1);
}
console.log('ok ' + total + ' checks');
