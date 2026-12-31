// Tests for js/yaml-lite.js (SM.yaml).
// Run with: node tests/test_yaml.js
//
// The reader has to give what PyYAML's safe_load gives, because that is what the
// suit reads its config with. Every sample below has its expected value typed by
// hand. When python3 with PyYAML is around, the same samples and the real config
// files are also loaded there and compared, in memory only. Nothing from a real
// config file is ever printed, they hold passwords.
//
// config.yaml of this repo is checked when it is there. More files can be named
// in the environment: SM_EXTRA_CONFIGS=/path/a.yaml:/path/b.yaml
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const yaml = require('../js/yaml-lite.js');

let total = 0;
let failed = 0;

function group(name, fn) {
    const before = total;
    try {
        fn();
        console.log('ok   ' + name + ' (' + (total - before) + ')');
    } catch (e) {
        failed++;
        console.log('FAIL ' + name + ': ' + (e && e.message ? e.message : e));
    }
}

function skip(name, why) { console.log('skip ' + name + ': ' + why); }

function check(ok, message) {
    total++;
    if (!ok) { throw new Error(message); }
}

function same(actual, expected, message) {
    total++;
    try {
        assert.deepStrictEqual(actual, expected);
    } catch (e) {
        throw new Error(message + '\n' + e.message);
    }
}

// every sample that goes through the reader is kept, to be shown to PyYAML at the end
const seen = [];

// a made up config with the shapes a real one has
const FIXTURE = path.join(__dirname, 'fixtures', 'suit_config.yaml');
const fixtureText = fs.readFileSync(FIXTURE, 'utf8');

function parse(text) {
    seen.push(text);
    return yaml.parse(text);
}

// the reader must refuse this text, on that line, for that reason
function refuses(text, line, code) {
    seen.push(text);
    let error = null;
    try { yaml.parse(text); } catch (e) { error = e; }
    const label = JSON.stringify(text);
    check(error !== null, label + ' should be refused');
    check(error instanceof yaml.YamlError && error instanceof Error && error.name === 'YamlError', label + ' should throw a YamlError');
    check(typeof error.message === 'string' && error.message !== '' && !/^yaml\./.test(error.message), label + ' needs a message');
    if (code !== undefined) { check(error.code === code, label + ' refused as ' + error.code + ', expected ' + code); }
    if (line !== undefined) { check(error.line === line, label + ' refused on line ' + error.line + ', expected ' + line); }
}

// ---- 1. what an unquoted word means

// [word, kind, value]. kind is what PyYAML makes of it.
const WORDS = [
    // yes and no, in three casings each
    ['yes', 'bool', true], ['Yes', 'bool', true], ['YES', 'bool', true],
    ['no', 'bool', false], ['No', 'bool', false], ['NO', 'bool', false],
    ['true', 'bool', true], ['True', 'bool', true], ['TRUE', 'bool', true],
    ['false', 'bool', false], ['False', 'bool', false], ['FALSE', 'bool', false],
    ['on', 'bool', true], ['On', 'bool', true], ['ON', 'bool', true],
    ['off', 'bool', false], ['Off', 'bool', false], ['OFF', 'bool', false],
    // other casings and the one letter forms are text
    ['yEs', 'str', 'yEs'], ['tRue', 'str', 'tRue'], ['oN', 'str', 'oN'], ['nO', 'str', 'nO'], ['oFf', 'str', 'oFf'],
    ['y', 'str', 'y'], ['Y', 'str', 'Y'], ['n', 'str', 'n'], ['N', 'str', 'N'], ['yess', 'str', 'yess'], ['onn', 'str', 'onn'],
    // nothing
    ['~', 'null', null], ['null', 'null', null], ['Null', 'null', null], ['NULL', 'null', null],
    ['nUll', 'str', 'nUll'], ['none', 'str', 'none'], ['None', 'str', 'None'], ['nil', 'str', 'nil'], ['~~', 'str', '~~'],
    // whole numbers
    ['0', 'int', 0], ['1', 'int', 1], ['-1', 'int', -1], ['+1', 'int', 1], ['12345', 'int', 12345], ['-0', 'int', 0],
    ['1_000', 'int', 1000], ['1__0', 'int', 10], ['0_', 'int', 0], ['1_', 'int', 1], ['_1', 'str', '_1'],
    ['12345678901234567890', 'int', 12345678901234567890],
    // a leading 0 means octal, 0o does not exist here
    ['017', 'int', 15], ['-017', 'int', -15], ['+017', 'int', 15], ['00', 'int', 0], ['0_7', 'int', 7],
    ['0o17', 'str', '0o17'], ['08', 'str', '08'], ['09', 'str', '09'], ['018', 'str', '018'],
    // hex and binary
    ['0x1F', 'int', 31], ['0xff', 'int', 255], ['-0x1f', 'int', -31], ['+0x1F', 'int', 31], ['0x_1', 'int', 1],
    ['0x', 'str', '0x'], ['0X1F', 'str', '0X1F'], ['0xg', 'str', '0xg'],
    ['0b101', 'int', 5], ['-0b11', 'int', -3], ['0b2', 'str', '0b2'], ['0B1', 'str', '0B1'], ['0b', 'str', '0b'],
    // base 60
    ['1:30', 'int', 90], ['1:30:00', 'int', 5400], ['190:20:30', 'int', 685230], ['-1:30', 'int', -90], ['12:30:45', 'int', 45045],
    ['1:5', 'int', 65], ['1:05', 'int', 65], ['1:60', 'str', '1:60'], ['0:30', 'str', '0:30'], ['1:30:x', 'str', '1:30:x'],
    // numbers with a dot
    ['1.0', 'float', 1], ['1.5', 'float', 1.5], ['-1.5', 'float', -1.5], ['+1.5', 'float', 1.5], ['0.30', 'float', 0.3],
    ['.5', 'float', 0.5], ['5.', 'float', 5], ['0.', 'float', 0], ['-0.0', 'float', -0], ['0._', 'float', 0],
    ['1_000.5', 'float', 1000.5], ['1.5_0', 'float', 1.5], ['6000.0', 'float', 6000],
    ['-.5', 'str', '-.5'], ['+.5', 'str', '+.5'], ['._5', 'str', '._5'], ['1.2.3', 'str', '1.2.3'], ['.', 'str', '.'],
    // an exponent needs a dot before it and a sign after the e
    ['1e3', 'str', '1e3'], ['1E3', 'str', '1E3'], ['1e+3', 'str', '1e+3'], ['1e-3', 'str', '1e-3'], ['1.0e3', 'str', '1.0e3'],
    ['1.5e3', 'str', '1.5e3'], ['1.0e+3', 'float', 1000], ['1.0E+3', 'float', 1000], ['1.5e-3', 'float', 0.0015],
    ['1.e+2', 'float', 100], ['.5e+3', 'float', 500], ['-2.5e+2', 'float', -250], ['1.5e+', 'str', '1.5e+'],
    ['1:30.5', 'float', 90.5], ['-1:30.5', 'float', -90.5], ['1:30.', 'float', 90],
    // infinity and not a number
    ['.inf', 'float', Infinity], ['.Inf', 'float', Infinity], ['.INF', 'float', Infinity], ['-.inf', 'float', -Infinity],
    ['-.INF', 'float', -Infinity], ['+.inf', 'float', Infinity], ['.iNf', 'str', '.iNf'], ['inf', 'str', 'inf'],
    ['.nan', 'float', NaN], ['.NaN', 'float', NaN], ['.NAN', 'float', NaN], ['.Nan', 'str', '.Nan'],
    ['-.nan', 'str', '-.nan'], ['+.nan', 'str', '+.nan'], ['nan', 'str', 'nan'], ['NaN', 'str', 'NaN'], ['Infinity', 'str', 'Infinity'],
    // text
    ['hello', 'str', 'hello'], ['hello world', 'str', 'hello world'], ['a:b', 'str', 'a:b'], ['a#b', 'str', 'a#b'],
    ['-a', 'str', '-a'], ['a-', 'str', 'a-'], ['--', 'str', '--'], ['..', 'str', '..'], ['1 000', 'str', '1 000'],
    ['hex_beacon.glsl', 'str', 'hex_beacon.glsl'], ['http://suit.local:8080/x', 'str', 'http://suit.local:8080/x'],
    ['été', 'str', 'été'], ['\u{1F506}', 'str', '\u{1F506}'], ['2026-11-3', 'str', '2026-11-3'], ['2026-11-30x', 'str', '2026-11-30x'],
    ['<', 'str', '<'], ['<<<', 'str', '<<<'], ['==', 'str', '=='],
    // things the reader refuses, PyYAML turns them into dates or special keys
    ['2026-11-30', 'date'], ['2026-1-2 3:04:05', 'date'], ['2001-12-14t21:59:43.10-05:00', 'date'], ['2026-11-30 01:02:03Z', 'date'],
    ['<<', 'merge'], ['=', 'equals']
];

group('unquoted words, one by one', function () {
    for (const [word, kind, value] of WORDS) {
        const label = JSON.stringify(word);
        const read = yaml.scalar(word);
        check(read.tag === kind, label + ' is read as ' + read.tag + ', expected ' + kind);
        if (kind === 'date' || kind === 'merge' || kind === 'equals') {
            refuses('k: ' + word, 1, kind);
            continue;
        }
        try {
            same(read.value, value, 'value of ' + label);
            same(parse('k: ' + word), { k: value }, 'as a value: ' + label);
            same(parse('- ' + word + '\n'), [value], 'in a list: ' + label);
            same(parse('[' + word + ', ' + word + ']'), [value, value], 'inside brackets: ' + label);
            // in quotes it is always text
            same(parse('k: "' + word + '"'), { k: word }, 'in double quotes: ' + label);
            same(parse('k: \'' + word + '\''), { k: word }, 'in single quotes: ' + label);
        } catch (e) {
            throw new Error('the word ' + label + ': ' + e.message);
        }
    }
    check(yaml.scalar('').tag === 'null' && yaml.scalar('').value === null, 'no word at all is nothing');
    same(parse('k:'), { k: null }, 'no value at all');
    same(parse('k:   # nothing here'), { k: null }, 'no value, then a comment');
    same(parse('[a, b]'), ['a', 'b'], 'a plain list');
    same(parse('{a: , b: ~}'), { a: null, b: null }, 'no value inside braces');
});

// ---- 2. quoted text

group('quoted text and its escapes', function () {
    const escapes = [
        ['\\0', '\0'], ['\\a', '\x07'], ['\\b', '\b'], ['\\t', '\t'], ['\\n', '\n'], ['\\v', '\x0B'], ['\\f', '\f'],
        ['\\r', '\r'], ['\\e', '\x1B'], ['\\ ', ' '], ['\\"', '"'], ['\\\\', '\\'], ['\\/', '/'], ['\\N', '\x85'],
        ['\\_', '\xA0'], ['\\L', '\u2028'], ['\\P', '\u2029'], ['\\x41', 'A'], ['\\xe9', 'é'], ['\\u00e9', 'é'],
        ['\\u2744', '\u2744'], ['\\U0001F506', '\u{1F506}'], ['\\U0010FFFF', '\u{10FFFF}']
    ];
    for (const [written, value] of escapes) {
        same(parse('k: "a' + written + 'b"'), { k: 'a' + value + 'b' }, 'escape ' + written);
    }
    same(parse('k: "tab\there"'), { k: 'tab\there' }, 'a real tab inside double quotes');
    same(parse('k: \'tab\there\''), { k: 'tab\there' }, 'a real tab inside single quotes');
    same(parse('k: "say \\"hi\\""'), { k: 'say "hi"' }, 'escaped double quotes');
    same(parse('k: \'it\'\'s\''), { k: 'it\'s' }, 'a doubled single quote');
    same(parse('k: \'a\\nb\''), { k: 'a\\nb' }, 'a backslash means nothing in single quotes');
    same(parse('k: \'say "hi"\''), { k: 'say "hi"' }, 'double quotes inside single quotes');
    same(parse('k: "it\'s"'), { k: 'it\'s' }, 'a single quote inside double quotes');
    same(parse('k: ""'), { k: '' }, 'empty double quotes');
    same(parse('k: \'\''), { k: '' }, 'empty single quotes');
    same(parse('k: "  padded  "'), { k: '  padded  ' }, 'spaces at both ends stay');
    same(parse('k: "a # b"'), { k: 'a # b' }, 'a # inside double quotes');
    same(parse('k: \'a # b\'  # the real comment'), { k: 'a # b' }, 'a # inside single quotes, then a comment');
    same(parse('k: "a: b"'), { k: 'a: b' }, 'a colon inside quotes');
    same(parse('k: "[1, 2]"'), { k: '[1, 2]' }, 'brackets inside quotes');
    same(parse('k: "{a: 1}"'), { k: '{a: 1}' }, 'braces inside quotes');
    same(parse('k: "\u{1F506} \u2744\uFE0F"'), { k: '\u{1F506} \u2744\uFE0F' }, 'emoji as typed');
    same(parse('k: "one\n  two"'), { k: 'one two' }, 'a line end inside quotes folds to a space');
    same(parse('k: "one\n\n  two"'), { k: 'one\ntwo' }, 'an empty line inside quotes is a line end');
    same(parse('k: "one\\\n  two"'), { k: 'onetwo' }, 'a backslash at the line end joins the lines');
    same(parse('k: \'one  \n  two\''), { k: 'one two' }, 'spaces around the fold go');
    same(parse('"quoted key": 1'), { 'quoted key': 1 }, 'a name in double quotes');
    same(parse('\'k\' : 1'), { k: 1 }, 'a name in single quotes with a space before the colon');
    same(parse('"a"'), 'a', 'a document that is one quoted word');
    refuses('k: "a\\qb"', 1, 'escape');
    refuses('k: "\\x4"', 1, 'hex');
    refuses('k: "\\u12"', 1, 'hex');
    refuses('k: "\\U00110000"', 1, 'hex');
    refuses('k: "never closed', 1, 'quote');
    refuses('a: 1\nk: \'never closed\nb: 2\n', 2, 'quote');
    refuses('k: "a\n---\nb"', 2, 'markInQuote');
});

// ---- 3. comments and colons

group('comments and colons', function () {
    same(parse('k: a#b'), { k: 'a#b' }, 'a # glued to a word is part of it');
    same(parse('k: a #b'), { k: 'a' }, 'a # after a space starts a comment');
    same(parse('k: a # b: c'), { k: 'a' }, 'a comment can hold a colon');
    same(parse('k: [1, 2]#x'), { k: [1, 2] }, 'a comment right after a bracket');
    same(parse('k: "a"#x'), { k: 'a' }, 'a comment right after a quote');
    same(parse('# first\nk: 1 # one\n# last\n'), { k: 1 }, 'comment lines around');
    same(parse('a:\n  # under a name\n  b: 1\n# column 0\n  c: 2\n'), { a: { b: 1, c: 2 } }, 'comments at any column');
    same(parse('k: a:b'), { k: 'a:b' }, 'a colon with no space after it is part of the word');
    same(parse('a:b: c'), { 'a:b': 'c' }, 'the name ends at the colon that has a space after it');
    same(parse('k: 12:30'), { k: 750 }, 'digits around a colon are a base 60 number');
    same(parse('k: http://suit.local/x'), { k: 'http://suit.local/x' }, 'an address');
    same(parse('time: 10:5x'), { time: '10:5x' }, 'not a number after all');
    same(parse('{a:1}'), { 'a:1': null }, 'inside braces a colon needs a space too');
    same(parse('{a: 1}'), { a: 1 }, 'inside braces with a space');
    same(parse('{"a":1}'), { a: 1 }, 'after a quoted name no space is needed');
    same(parse('[a:b, c]'), ['a:b', 'c'], 'a colon inside a word in a list');
    refuses('k: a: b', 1, 'strayColon');
    refuses('k: 1\n  j: 2\n', 2, 'strayColon');
});

// ---- 4. blocks made with indentation

group('maps and lists by indentation', function () {
    same(parse('a: 1\nb:\n  c: 2\n  d:\n    e: 3\nf: 4\n'), { a: 1, b: { c: 2, d: { e: 3 } }, f: 4 }, 'nested names');
    same(parse('- 1\n- two\n- 3.5\n'), [1, 'two', 3.5], 'a list');
    same(parse('a:\n  - 1\n  - 2\nb: 3\n'), { a: [1, 2], b: 3 }, 'a list under a name');
    same(parse('a:\n- 1\n- 2\nb: 3\n'), { a: [1, 2], b: 3 }, 'a list at the same column as its name');
    same(parse('- a: 1\n  b: 2\n- c: 3\n'), [{ a: 1, b: 2 }, { c: 3 }], 'a list of groups');
    same(parse('- - 1\n  - 2\n- - 3\n'), [[1, 2], [3]], 'a list of lists');
    same(parse('-\n  a: 1\n-\n- 2\n'), [{ a: 1 }, null, 2], 'empty and late list items');
    same(parse('a:\nb:\n  c:\nd: 1\n'), { a: null, b: { c: null }, d: 1 }, 'names with nothing after them');
    same(parse('a: one\n  two\n  three\nb: 1\n'), { a: 'one two three', b: 1 }, 'a word that goes on over more lines');
    same(parse('a: one\n\n  two\n'), { a: 'one\ntwo' }, 'an empty line inside a long word');
    same(parse('a:\n  long text here\nb: 1\n'), { a: 'long text here', b: 1 }, 'the value on the next line');
    same(parse('a:   1   \nb:     # c  \n'), { a: 1, b: null }, 'spaces at the end');
    same(parse('---\na: 1\n'), { a: 1 }, 'a leading ---');
    same(parse('--- # with a comment\na: 1\n'), { a: 1 }, 'a leading --- with a comment');
    same(parse('--- text\n'), 'text', 'a value on the --- line');
    same(parse('a: 1\n...\n'), { a: 1 }, 'a closing ...');
    same(parse(''), null, 'an empty text');
    same(parse('\n\n# only a comment\n'), null, 'only comments');
    same(parse('---\n'), null, 'only ---');
    same(parse('plain'), 'plain', 'one word');
    same(parse('42'), 42, 'one number');
    same(parse('a: 1\r\nb:\r\n  - x\r\n  - y\r\n'), { a: 1, b: ['x', 'y'] }, 'Windows line ends');
    same(parse('\uFEFFa: 1\n'), { a: 1 }, 'a byte order mark at the start');
    same(parse('    a: 1\n    b: 2\n'), { a: 1, b: 2 }, 'everything indented');
    same(parse('a: 1\n\n\n\nb: 2'), { a: 1, b: 2 }, 'blank lines and no line end at the end');
    same(parse('key with spaces: v\n'), { 'key with spaces': 'v' }, 'a name with spaces');
    same(parse('a: -1\nb: -x\n'), { a: -1, b: '-x' }, 'a minus glued to a word is not a list item');
    refuses('a:\n  b: 1\n c: 2\n', 3, 'indent');
    refuses('a: 1\nb\n', 2, 'noColon');
    refuses('a\nb: 1\n', 2, 'strayColon');
    refuses('a: - b\n', 1, 'strayDash');
    refuses('- a\nb: 1\n', 2, 'indent');
    refuses('a: 1\n- b\n', 2, 'indent');
    refuses('a: @home\n', 1, 'start');
    refuses('a: `tick`\n', 1, 'start');
    refuses('...\n', 1, 'noValue');
});

// ---- 5. { } and [ ]

group('braces and brackets', function () {
    same(parse('a: [1, 2.5, x, "y", yes, ~]'), { a: [1, 2.5, 'x', 'y', true, null] }, 'a list on one line');
    same(parse('a: {b: 1, c: [2, 3], d: {e: f}}'), { a: { b: 1, c: [2, 3], d: { e: 'f' } } }, 'nested on one line');
    same(parse('a: []\nb: {}\n'), { a: [], b: {} }, 'empty ones');
    same(parse('a: [1, 2,]\nb: {c: 1,}\n'), { a: [1, 2], b: { c: 1 } }, 'a comma at the end');
    same(parse('a: [\n  1,   # one\n  2,\n  3\n]\n'), { a: [1, 2, 3] }, 'a list over several lines with a comment');
    same(parse('a: {b: 1,\n    c: 2}\nd: 3\n'), { a: { b: 1, c: 2 }, d: 3 }, 'braces over two lines');
    same(parse('a: [0.9,\n0.2, 0.05]\nb: 1\n'), { a: [0.9, 0.2, 0.05], b: 1 }, 'inside brackets the indentation is free');
    same(parse('{a, b: 1, c}'), { a: null, b: 1, c: null }, 'names without a value');
    same(parse('[a: 1, b]'), [{ a: 1 }, 'b'], 'a pair inside a list is a group of its own');
    same(parse('[{a: 1}, [2, [3]], {}]'), [{ a: 1 }, [2, [3]], {}], 'mixed nesting');
    same(parse('{type: "float", value: 0.30,step: 0.01,rainbow: true ,x: 1}'),
        { type: 'float', value: 0.3, step: 0.01, rainbow: true, x: 1 }, 'odd spacing around commas');
    same(parse('k:    {a: 1}   # c'), { k: { a: 1 } }, 'spaces before and a comment after');
    same(parse('[a b, c  d]'), ['a b', 'c  d'], 'words with spaces');
    same(parse('- [1, 2]\n- {a: b}\n'), [[1, 2], { a: 'b' }], 'as list items');
    same(parse('[-1, -a, -1.5]'), [-1, '-a', -1.5], 'minus signs');
    refuses('a: [1, 2\n', undefined, 'unclosed');
    refuses('a: {b: 1\n', undefined, 'unclosed');
    refuses('a: [1,, 2]\n', 1, 'noValue');
    refuses('a: [1 2: 3 4: 5]\n', 1, undefined);
    refuses('a: ]\n', 1, 'strayClose');
    refuses('a: }\n', 1, 'strayClose');
    refuses('a: 1, b\n,c\n', 2, 'strayComma');
    refuses('a: {b: 1} c\n', 1, undefined);
    refuses('a: [1] [2]\n', 1, undefined);
    refuses('[a, b]: 1\n', 1, 'keyKind');
    refuses('{a: 1}: 2\n', 1, 'keyKind');
    refuses('a: [- 1]\n', 1, 'strayDash');
});

// ---- 6. names that are not text

group('names', function () {
    same(parse('1: a\n2: b\n'), { 1: 'a', 2: 'b' }, 'numbers as names');
    same(Object.keys(parse('speeds: {1: 10, 20: x}').speeds), ['1', '20'], 'number names are text in JavaScript');
    same(parse('yes: 1\n'), { 'true': 1 }, 'yes as a name');
    same(parse('~: 1\n'), { 'null': 1 }, 'nothing as a name');
    same(parse('1.5: a\n'), { '1.5': 'a' }, 'a number with a dot as a name');
    same(parse('"yes": 1\n'), { yes: 1 }, 'a quoted name stays as typed');
    const odd = parse('__proto__: 1\nconstructor: 2\ntoString: 3\n');
    check(Object.prototype.hasOwnProperty.call(odd, '__proto__') && odd['__proto__'] === 1, '__proto__ is an ordinary name');
    check(Object.getPrototypeOf(odd) === Object.prototype, 'the group keeps its normal prototype');
    same(Object.keys(odd), ['__proto__', 'constructor', 'toString'], 'all three names are there');
    same(parse('k' + 'x'.repeat(1023) + ': 1\n')['k' + 'x'.repeat(1023)], 1, 'a name of 1024 characters');
    refuses('k' + 'x'.repeat(1024) + ': 1\n', 1, 'strayColon');
});

// ---- 7. refused on purpose

group('things the reader refuses, with the line', function () {
    refuses('a: &anchor 1\n', 1, 'anchor');
    refuses('a: 1\nb: *anchor\n', 2, 'anchor');
    refuses('a: 1\nb: 2\nc: !!str 3\n', 3, 'tag');
    refuses('a: !custom {b: 1}\n', 1, 'tag');
    refuses('a: 1\nb: |\n  text\n  more\n', 2, 'textBlock');
    refuses('a: >\n  folded\n', 1, 'textBlock');
    refuses('a: 1\n---\nb: 2\n', 2, 'documents');
    refuses('---\na: 1\n---\n', 3, 'documents');
    refuses('a: 1\n...\nb: 2\n', 3, 'documents');
    refuses('? a\n: b\n', 1, 'questionKey');
    refuses('{? a: b}\n', 1, 'questionKey');
    refuses('a:\n\tb: 1\n', 2, 'tab');
    refuses('a: 1\nb:\t2\n', 2, 'tab');
    refuses('a: [1,\t2]\n', 1, 'tab');
    refuses('a: 1\nb: 2\na: 3\n', 3, 'duplicate');
    refuses('a: {b: 1, c: 2, b: 3}\n', 1, 'duplicate');
    refuses('x:\n  k: 1\n  "k": 2\n', 3, 'duplicate');
    refuses('1: a\n"1": b\n', 2, 'duplicate');
    refuses('1: a\n1.0: b\n', 2, 'duplicate');
    refuses('yes: a\ntrue: b\n', 2, 'duplicate');
    refuses('1: a\ntrue: b\n', 2, 'duplicate');
    refuses('~: a\n"null": b\n', 2, 'duplicate');
    refuses('a:\n  <<: {b: 1}\n', 2, 'merge');
    refuses('a: 1\nb: =\n', 2, 'equals');
    refuses('a: 1\nwhen: 2026-11-30\n', 2, 'date');
    refuses('2026-11-30: a\n', 1, 'date');
    refuses('%YAML 1.1\n---\na: 1\n', 1, 'directive');
    refuses('a: 1\rb: 2\r', 1, 'lineEnd');
    refuses('a: 1\nb: x\u2028y\n', 2, 'lineEnd');
    refuses('a: 1\nb: x\x85y\n', 2, 'lineEnd');
    refuses('a: 1\nb: \x01\n', 2, 'char');
    refuses('a: \uFFFF\n', 1, 'char');
    refuses('a: \uD800\n', 1, 'char');
    refuses('a: 0b_\n', 1, 'number');
    refuses('a: 0x_\n', 1, 'number');
    refuses('a: ' + '9'.repeat(400) + '\n', 1, 'number');
    refuses('['.repeat(101) + ']'.repeat(101), 1, 'deep');
    same(parse('['.repeat(100) + ']'.repeat(100)) instanceof Array, true, '100 levels are fine');
    // the same things are fine as text
    same(parse('a: "&x"\nb: "*x"\nc: "!t"\nd: "|"\ne: "2026-11-30"\nf: "<<"\ng: "="\n'),
        { a: '&x', b: '*x', c: '!t', d: '|', e: '2026-11-30', f: '<<', g: '=' }, 'in quotes they are text');
    same(parse('a: x&y\nb: x*y\nc: x!y\nd: x|y\ne: x>y\nf: x%y\ng: x@y\n'),
        { a: 'x&y', b: 'x*y', c: 'x!y', d: 'x|y', e: 'x>y', f: 'x%y', g: 'x@y' }, 'inside a word they are text');
});

// ---- 8. where things are in the text

group('the tree knows where everything is', function () {
    const text = 'a: 1\nlist: [x, "y z"]   # c\nmap:\n  k: {p: 0.5, q}\n  e:\nlast: \'s\'\n';
    const root = yaml.compose(text);
    function cut(node) { return text.slice(node.start, node.end); }
    check(root.kind === 'map' && root.flow === false && root.line === 1 && root.col === 0 && root.start === 0, 'the root group');
    same(root.pairs.map(function (p) { return p.name; }), ['a', 'list', 'map', 'last'], 'names in order');
    const a = root.pairs[0];
    check(cut(a.key) === 'a' && a.colon === 1 && text.charAt(a.colon) === ':', 'name and colon of a');
    check(cut(a.value) === '1' && a.value.tag === 'int' && a.value.value === 1 && a.value.line === 1 && a.value.col === 3, 'value of a');
    const list = root.pairs[1].value;
    check(list.kind === 'seq' && list.flow === true && cut(list) === '[x, "y z"]' && list.line === 2 && list.endLine === 2, 'the list');
    check(cut(list.items[0]) === 'x' && list.items[0].style === 'plain', 'first item');
    check(cut(list.items[1]) === '"y z"' && list.items[1].style === 'double' && list.items[1].value === 'y z', 'second item');
    const map = root.pairs[2].value;
    check(map.kind === 'map' && map.flow === false && map.line === 4 && map.col === 2 && map.endLine === 5, 'the group under map');
    const k = map.pairs[0].value;
    check(k.flow === true && cut(k) === '{p: 0.5, q}', 'braces');
    check(cut(k.pairs[0].value) === '0.5' && k.pairs[0].value.tag === 'float', 'a number inside braces');
    check(k.pairs[1].name === 'q' && k.pairs[1].colon === -1 && k.pairs[1].value.style === 'empty' && k.pairs[1].value.value === null,
        'a name without colon');
    const e = map.pairs[1];
    check(e.value.style === 'empty' && e.value.tag === 'null' && e.value.start === e.colon + 1 && e.value.end === e.colon + 1 &&
        e.value.line === 5, 'a name with nothing after it');
    const last = root.pairs[3].value;
    check(last.style === 'single' && cut(last) === '\'s\'' && last.line === 6 && last.col === 6, 'single quotes');
    check(root.end === last.end && root.endLine === 6, 'the root ends with its last value');
    same(yaml.value(root), yaml.parse(text), 'value() of the tree is what parse() gives');
    check(yaml.compose('') === null && yaml.value(null) === null, 'an empty text has no tree');
    const long = yaml.compose('k: {a: [1,\n   2], b: "x\n  y"}\nn: one\n  two\n');
    const inner = long.pairs[0].value;
    check(inner.line === 1 && inner.endLine === 3 && inner.pairs[0].value.endLine === 2, 'braces over three lines');
    check(long.pairs[1].value.line === 4 && long.pairs[1].value.endLine === 5 && long.pairs[1].value.value === 'one two', 'a word over two lines');
    const crlf = yaml.compose('a: 1\r\nb: [2]\r\n');
    check(crlf.pairs[1].key.line === 2 && crlf.pairs[1].key.col === 0 && crlf.pairs[1].key.start === 6 && crlf.pairs[1].value.end === 12,
        'a Windows line end is one line end');

    // every node of a tree: line and col say where start is, endLine where end is, children sit inside
    function inPlace(source, label) {
        const starts = [source.charCodeAt(0) === 0xFEFF ? 1 : 0];
        for (let i = source.indexOf('\n'); i >= 0; i = source.indexOf('\n', i + 1)) { starts.push(i + 1); }
        function lineAt(offset) {
            let n = 0;
            while (n + 1 < starts.length && starts[n + 1] <= offset) { n++; }
            return n;
        }
        let count = 0, wrong = 0;
        function walk(node, lo, hi) {
            count++;
            const l = lineAt(node.start);
            const lastChar = node.end > node.start ? node.end - 1 : node.end;
            if (node.start < lo || node.end > hi || node.end < node.start || node.line !== l + 1 || node.col !== node.start - starts[l] ||
                    node.endLine !== lineAt(lastChar) + 1) { wrong++; }
            if (node.kind === 'seq') { node.items.forEach(function (item) { walk(item, node.start, node.end); }); }
            if (node.kind === 'map') {
                node.pairs.forEach(function (p) {
                    if (p.colon >= 0 ? source.charAt(p.colon) !== ':' || p.colon < p.key.end || p.value.start <= p.colon : p.value.style !== 'empty') { wrong++; }
                    if (p.value.style === 'empty' && p.value.start !== (p.colon >= 0 ? p.colon + 1 : p.key.end)) { wrong++; }
                    walk(p.key, node.start, node.end);
                    walk(p.value, node.start, node.end);
                });
            }
        }
        const tree = yaml.compose(source);
        walk(tree, 0, source.length);
        check(wrong === 0 && count > 0, label + ': ' + wrong + ' of ' + count + ' nodes are not where they say');
        return count;
    }
    check(inPlace(fixtureText, 'the fixture') > 300, 'the fixture has more than 300 nodes');
    inPlace(fixtureText.replace(/\n/g, '\r\n'), 'the fixture with Windows line ends');
    inPlace('\uFEFF' + fixtureText, 'the fixture after a byte order mark');
    inPlace(text, 'the small sample');
    ['{a, b: 1, c}', 'k: {a:1, b}\nl: [x, y: 1, {z}]\n', '- a\n-\n- - b\n  -\n- {p, q: }\n', 'a:\nb:\n  c:\nd: [1,\n  2, {e: f,\n g}]\n',
        'a: "one\n  two"\nb: \'x\'\nc: one\n  two\n', '\uFEFFa: {b, c}\n', 'a:\n- 1\n- b: 2\n  c:\nd: 3', '[a: 1, b: , c]', '  a: 1\n  b:\n      - x\n'].forEach(function (sample, i) {
        inPlace(sample, 'sample ' + (i + 1));
    });
});

// ---- 9. the fixture config, expected values typed by hand

const EXPECTED = {
    default_animation: 'hex_beacon',
    display: {
        width: 720, height: 720, mirror_mode: 'auto', fins: ['left', 'right'], rotation: { left: 90, right: -90 }
    },
    mqtt: {
        host: 'localhost', port: 1883, keepalive: 60, retain: true, client_id: 'shader-maker-fixture',
        topics: ['suit/status', 'suit/command', 'suit/uniforms']
    },
    animations: {
        hex_beacon: {
            type: 'base', name: 'Hex - Beacon', emoji: '\u{1F506}',
            left_shader: 'hex_beacon.glsl', right_shader: 'hex_beacon.glsl', render_scale: 0.75,
            resources: { iChannel0: { type: 'audio' }, uLogo: { type: 'image', file: 'logo.png' } },
            uniforms: {
                mainColor: { type: 'vec3', value: [0, 0.35, 1], min: 0, max: 1, step: 0.01, rainbow: true, externalColor: true },
                glow: { type: 'float', value: 0.6, min: 0, max: 2, step: 0.05 },
                rings: { type: 'int', value: 3, min: 1, max: 8, step: 1 },
                spinSpeed: {
                    left: { type: 'float', value: 0.05, min: -0.5, max: 0.5, step: 0.01 },
                    right: { type: 'float', value: -0.05, min: -0.5, max: 0.5, step: 0.01 }
                }
            }
        },
        tide_pool: {
            name: 'Tide pool', emoji: '\u{1F30A}', left_shader: 'tide_pool.glsl', right_shader: 'tide_pool_mirror.glsl',
            uniforms: {
                waterColor: { type: 'vec3', value: [0.05, 0.4, 0.55], min: 0, max: 1, step: 0.01 },
                waveHeight: { type: 'float', value: 0.3, step: 0.01, rainbow: true },
                drift: { type: 'float', value: 1.5, min: 0, max: 4, step: 0.1 }
            }
        },
        ember_trail: {
            type: 'overlay', name: 'Braises d\'\u00E9t\u00E9', emoji: '\u2744\uFE0F', render_scale: 0.5,
            left_shader: 'ember_trail.glsl', right_shader: 'ember_trail.glsl', transition_shader: 'soft_wipe',
            resources: { iChannel0: { type: 'audio' }, uClip: { type: 'video', file: 'embers.mp4' } },
            uniforms: {
                tint: { type: 'vec4', value: [1, 0.45, 0.1, 1], min: 0, max: 1, step: 0.01, externalColor: true, rainbow: true },
                origin: { type: 'vec2', value: [0.5, -0.25], min: -1, max: 1, step: 0.05 },
                sway: {
                    left: { type: 'float', value: 1, min: 0, max: 3, step: 0.1, rainbow: true },
                    right: { type: 'float', value: 2, min: 0, max: 3, step: 0.1 }
                },
                palette: { type: 'vec3', value: [0.9, 0.2, 0.05], min: 0, max: 1, step: 0.01, externalColorAnalogous: true }
            }
        },
        static_noise: {
            type: 'base', name: 'Static', emoji: '\u{1F4FA}', left_shader: 'static_noise.glsl', right_shader: 'static_noise.glsl',
            notes: 'a setting the tool does not know', future: { level: 3, tags: ['a', 'b'] }
        },
        plain_card: {
            type: 'base', name: 'Plain card', emoji: '\u{1F0CF}', left_shader: 'plain_card.glsl', right_shader: 'plain_card.glsl',
            uniforms: { amount: { type: 'float', value: 1 } }
        }
    },
    audio_capture: { enabled: true, device: 'default', gain: 2.5, max_freq_hz: 6000, band_edges_hz: [150, 800] },
    transitions: {
        'default': 'crossfade', duration: 1.25, between: { from: 'hex_beacon', to: 'tide_pool', shader: 'soft_wipe' },
        speeds: { 1: 10, 2: 20 }
    }
};

group('the fixture config against values typed by hand', function () {
    const value = yaml.parse(fixtureText);
    same(Object.keys(value), ['default_animation', 'display', 'mqtt', 'animations', 'audio_capture', 'transitions'], 'top level names in order');
    for (const name of Object.keys(EXPECTED)) { same(value[name], EXPECTED[name], 'the part "' + name + '"'); }
    same(Object.keys(value.animations), ['hex_beacon', 'tide_pool', 'ember_trail', 'static_noise', 'plain_card'], 'animations in order');
    same(Object.keys(value.animations.hex_beacon.uniforms), ['mainColor', 'glow', 'rings', 'spinSpeed'], 'suit sliders in order');
    same(Object.keys(value.animations.ember_trail.resources), ['iChannel0', 'uClip'], 'resources in order, the commented one is not there');
    same(yaml.parse(fixtureText.replace(/\n/g, '\r\n')), value, 'the same with Windows line ends');
    const tree = yaml.compose(fixtureText);
    const lines = fixtureText.split('\n');
    for (const pair of tree.pairs) {
        check(lines[pair.key.line - 1].indexOf(pair.name + ':') === 0, 'the name "' + pair.name + '" starts its line');
    }
    const glow = tree.pairs[3].value.pairs[0].value.pairs[7].value.pairs[1];
    check(glow.name === 'glow' && fixtureText.slice(glow.value.pairs[1].value.start, glow.value.pairs[1].value.end) === '0.6', 'a number deep inside is found where it is typed');
});

// ---- 10. the same things through PyYAML, when it is around

// Prints JSON on stdout and nothing else. Run isolated, with the file to read as an argument.
const PYTHON = [
    'import sys, json, struct',
    'try:',
    '    import yaml',
    'except Exception:',
    '    sys.stdout.write(json.dumps({"skip": "python3 has no PyYAML (it runs as python3 -I, which leaves out packages installed for one user only)"}))',
    '    sys.exit(0)',
    'def num(x):',
    '    try:',
    '        f = float(x)',
    '    except OverflowError:',
    '        return "huge"',
    '    if f != f:',
    '        return "nan"',
    '    return struct.pack(">d", f).hex()',
    'def name(k):',
    '    if isinstance(k, str):',
    '        return k',
    '    if k is None:',
    '        return "null"',
    '    if k is True:',
    '        return "true"',
    '    if k is False:',
    '        return "false"',
    '    if isinstance(k, int):',
    '        return str(k)',
    '    if isinstance(k, float) and k == k and abs(k) != float("inf") and k == int(k):',
    '        return str(int(k))',
    '    return repr(k)',
    'def enc(v):',
    '    if v is None:',
    '        return None',
    '    if v is True or v is False:',
    '        return v',
    '    if isinstance(v, int):',
    '        return ["i", num(v)]',
    '    if isinstance(v, float):',
    '        return ["f", num(v)]',
    '    if isinstance(v, str):',
    '        return ["s", v]',
    '    if isinstance(v, list):',
    '        return ["l", [enc(x) for x in v]]',
    '    if isinstance(v, dict):',
    '        return ["m", [[name(k), enc(x)] for k, x in v.items()]]',
    '    return ["x", type(v).__name__]',
    'if sys.argv[1] == "file":',
    '    with open(sys.argv[2], encoding="utf-8", newline="") as f:',
    '        docs = [f.read()]',
    'else:',
    '    docs = json.loads(sys.stdin.read())',
    'out = []',
    'for d in docs:',
    '    try:',
    '        out.append({"ok": enc(yaml.safe_load(d))})',
    '    except Exception as e:',
    '        out.append({"err": type(e).__name__})',
    'sys.stdout.write(json.dumps({"results": out}))'
].join('\n');

// What PyYAML makes of the documents: {results}, or {why} when python3 or PyYAML is missing.
// -I keeps Python from loading code out of the folder it runs in or from the environment.
function askPython(args, input) {
    const run = spawnSync('python3', ['-I', '-c', PYTHON].concat(args), {
        input: input === undefined ? '' : input, encoding: 'utf8', maxBuffer: 1 << 28, cwd: __dirname
    });
    if (run.error) { return { why: 'python3 is not there' }; }
    if (run.status !== 0) { return { why: 'python3 stopped with an error' }; }
    let answer;
    try { answer = JSON.parse(run.stdout); } catch (e) { return { why: 'python3 gave no answer' }; }
    if (answer.skip) { return { why: answer.skip }; }
    return { results: answer.results };
}

const bytes = new ArrayBuffer(8);
const asFloat = new Float64Array(bytes);
const asBytes = new Uint8Array(bytes);
function hexOf(x) {
    if (x !== x) { return 'nan'; }
    asFloat[0] = x;
    let out = '';
    for (let i = 7; i >= 0; i--) { out += (asBytes[i] < 16 ? '0' : '') + asBytes[i].toString(16); }
    return out;
}

// the tree in the same form the Python side prints
function encTree(node) {
    if (!node) { return null; }
    if (node.kind === 'scalar') {
        if (node.tag === 'null') { return null; }
        if (node.tag === 'bool') { return node.value; }
        if (node.tag === 'int') { return ['i', hexOf(node.value)]; }
        if (node.tag === 'float') { return ['f', hexOf(node.value)]; }
        return ['s', node.value];
    }
    if (node.kind === 'seq') { return ['l', node.items.map(encTree)]; }
    return ['m', node.pairs.map(function (p) { return [p.name, encTree(p.value)]; })];
}

// a plain value from parse() against the Python form. Names are compared without their order,
// JavaScript sorts number names on its own. The order is checked through the tree.
function plainMatches(value, py) {
    if (py === null || py === true || py === false) { return value === py; }
    const kind = py[0], body = py[1];
    if (kind === 'i' || kind === 'f') { return typeof value === 'number' && hexOf(value) === body; }
    if (kind === 's') { return value === body; }
    if (kind === 'l') {
        return Array.isArray(value) && value.length === body.length && body.every(function (item, i) { return plainMatches(value[i], item); });
    }
    if (kind === 'm') {
        if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== body.length) { return false; }
        return body.every(function (pair) {
            return Object.prototype.hasOwnProperty.call(value, pair[0]) && plainMatches(value[pair[0]], pair[1]);
        });
    }
    return false;
}

// things the reader refuses although PyYAML takes them
const REFUSED = ['anchor', 'tag', 'textBlock', 'directive', 'questionKey', 'merge', 'equals', 'date', 'duplicate', 'lineEnd', 'deep', 'number'];

const samples = askPython(['samples'], JSON.stringify(seen));
if (!samples.results) {
    skip('PyYAML agrees on every sample above', samples.why);
} else {
    group('PyYAML agrees on every sample above', function () {
        check(samples.results.length === seen.length, 'one answer for each sample');
        seen.forEach(function (text, i) {
            const py = samples.results[i], label = JSON.stringify(text.length > 80 ? text.slice(0, 80) + '...' : text);
            let tree = null, error = null;
            try { tree = yaml.compose(text); } catch (e) { error = e; }
            if ('ok' in py) {
                if (error) {
                    check(REFUSED.indexOf(error.code) >= 0, label + ' is fine for PyYAML but refused here as ' + error.code);
                } else {
                    check(JSON.stringify(encTree(tree)) === JSON.stringify(py.ok), label + ' reads differently in PyYAML');
                    check(plainMatches(yaml.parse(text), py.ok), label + ' gives another plain value than PyYAML');
                }
            } else {
                check(error !== null, label + ' is refused by PyYAML but read here');
            }
        });
    });
}

// A whole config file against PyYAML. Says how many top level parts differ and on which line the
// first one starts, never what is in them.
function compareFile(file) {
    const py = askPython(['file', file]);
    if (!py.results) { return { skip: py.why }; }
    const text = fs.readFileSync(file, 'utf8');
    return function () {
        check('ok' in py.results[0], 'PyYAML can read the file');
        let tree = null, value;
        try {
            tree = yaml.compose(text);
            value = yaml.parse(text);
        } catch (e) {
            if (!(e instanceof yaml.YamlError)) { throw e; }
            check(false, 'the reader refuses the file on line ' + e.line + ' (' + e.code + ')');
        }
        const mine = encTree(tree), theirs = py.results[0].ok;
        check(mine !== null && mine[0] === 'm' && theirs !== null && theirs[0] === 'm', 'the file is a group of names');
        check(mine[1].length === theirs[1].length, 'the same number of top level names');
        let differ = 0, firstLine = 0;
        theirs[1].forEach(function (pair, i) {
            const here = mine[1][i];
            const equal = here[0] === pair[0] && JSON.stringify(here[1]) === JSON.stringify(pair[1]) &&
                plainMatches(value[pair[0]], pair[1]);
            if (!equal) {
                differ++;
                if (!firstLine) { firstLine = tree.pairs[i].key.line; }
            }
            total++;
        });
        check(differ === 0, differ + ' top level part(s) differ from PyYAML, the first one starts on line ' + firstLine);
        check(JSON.stringify(mine) === JSON.stringify(theirs), 'the whole tree is the same, order included');
        check(plainMatches(value, theirs), 'parse() gives the same plain value');
    };
}

const files = [['the fixture config', FIXTURE], ['config.yaml of this repo', path.resolve(__dirname, '..', '..', '..', 'config.yaml')]];
(process.env.SM_EXTRA_CONFIGS || '').split(path.delimiter).filter(Boolean).forEach(function (file, i) {
    files.push(['extra config ' + (i + 1), file]);
});
for (const [label, file] of files) {
    const name = 'PyYAML agrees on ' + label;
    if (!fs.existsSync(file)) { skip(name, 'the file is not there'); continue; }
    const run = compareFile(file);
    if (typeof run !== 'function') { skip(name, run.skip); continue; }
    group(name, run);
}

if (failed) {
    console.log(failed + ' group(s) failed');
    process.exit(1);
}
console.log('ok ' + total + ' checks');
