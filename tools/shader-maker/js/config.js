// Shader maker, the "animations:" part of config.yaml.
// It finds the block in the file, reads the animations out of it and writes a
// changed animation back. Writing works on the text and makes the smallest edit
// it can: only the lines that differ are retyped, so comments, spacing and
// anything the tool does not know stay exactly as they were.
//
//   SM.config.extractBlocks(fullText, names) -> { name: {text, startLine, endLine, start, end} }
//   SM.config.replaceBlock(fullText, name, newBlockText) -> the full text with that block swapped, or null
//   SM.config.parseAnimations(blockText) -> { order: [key], byKey: {key: Animation}, problems: [string] }
//   SM.config.newAnimation(key) -> Animation with defaults
//   SM.config.renderEntry(animation) -> the entry in house style, every line ends with a line break
//   SM.config.updateBlock(blockText, animation) -> { text, isNew, diff, rewritten }
//   SM.config.finValue(uniform, fin) -> value, fin is 'left' or 'right'
//   SM.config.validateKey(key) -> null or a message
//
// Animation = { key, name, emoji, type, leftShader, rightShader, renderScale, transitionShader, resources, uniforms }
//   type and transitionShader are left out when the config has none. name is the key and emoji, leftShader
//   and rightShader are '' when the config has none. renderScale is 1 when the config has none.
//   resources: [ { name, type: 'audio' | 'image' | 'video', file } ], file is left out when there is none
//   uniforms:  [ Uniform ]
// Uniform, same on both fins: { name, perFin: false, type, value, min, max, step, rainbow, externalColor, externalColorAnalogous }
// Uniform, one value per fin:  { name, perFin: true, left: {type, value, min, max, step, flags}, right: {same} }
//   type is 'float', 'int', 'vec2', 'vec3' or 'vec4'. value is a number or a list of numbers.
//   min, max, step and the flags are left out when the config has none. A flag that is there is true.
// An object from here never has a name whose value is undefined, so a JSON copy of it is equal to it.
//
// diff: [ { kind: 'add' | 'remove' | 'change', line, before, after, oldLine, newLine } ]
//   Lines count from 1 inside the block text. line is the place in the new text for 'add' and 'change' and
//   the place in the old text for 'remove'. before and after are the line without its line break, or null.
// rewritten is true when the animation was written in a shape the small edits can't follow (inside braces,
//   or with nothing under its key) and had to be typed again in house style. Comments inside it are lost then.
// updateBlock throws an Error with a message for the user when the block has a mistake in it, when the
//   change can't be written without losing something, or when what it gets is not an animation in the
//   shape above. It never hands out a text that does not read back as that animation. renderEntry
//   throws the same kind of Error for something it can't write.
// parseAnimations never throws on bad text. It says what is wrong in problems and leaves those parts alone:
//   a slider or resource it can't hold is not in the model and stays in the text as typed.
(function (root) {
    'use strict';

    if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
        if (!(root.SM && root.SM.strings)) { require('./core.js'); }
        if (!(root.SM && root.SM.yaml)) { require('./yaml-lite.js'); }
    }
    var SM = root.SM = root.SM || {};
    var Y = SM.yaml;

    SM.strings.add('en', {
        'config.yamlLine': 'Line {line} of the animations: {message}',
        'config.noBlock': 'This text does not start with "animations:".',
        'config.notNamed': 'The animations must be a list of names, each with its settings under it.',
        'config.extra': 'There is something after the animations ("{key}") that is not part of them.',
        'config.entryEmpty': 'Animation "{key}" has no settings under it. The suit stops loading animations when it gets there.',
        'config.noShader': 'Animation "{key}" has no shader file for the {fin} fin.',
        'config.badScale': 'Animation "{key}" has a render_scale that is not a number above 0.',
        'config.badType': 'Animation "{key}" has the type "{type}". The suit knows "base" and "overlay".',
        'config.sectionEmpty': 'Animation "{key}" has a "{section}:" line with nothing under it. The suit trips on that. Remove the line or put something under it.',
        'config.sectionShape': 'The "{section}:" part of animation "{key}" must be a list of names, each with its settings.',
        'config.sliderShape': 'Suit slider "{name}" of animation "{key}" is not written as a group of settings. The tool leaves it alone.',
        'config.sliderOneFin': 'Suit slider "{name}" of animation "{key}" has settings for one fin only. The tool leaves it alone.',
        'config.sliderFins': 'Suit slider "{name}" of animation "{key}" has a different type on each fin. The tool leaves it alone.',
        'config.sliderNoValue': 'Suit slider "{name}" of animation "{key}" has no value. The tool leaves it alone.',
        'config.sliderValue': 'Suit slider "{name}" of animation "{key}" has a value that is not a number or a list of numbers. The tool leaves it alone.',
        'config.sliderType': 'Suit slider "{name}" of animation "{key}" has a type the tool does not know. It knows float, int, vec2, vec3 and vec4 and leaves this one alone.',
        'config.sliderFit': 'Suit slider "{name}" of animation "{key}" has a value that does not fit its type {type}. The tool leaves it alone.',
        'config.sliderNoType': 'Suit slider "{name}" of animation "{key}" has no type. The tool reads it as {type}.',
        'config.sliderNumber': 'Suit slider "{name}" of animation "{key}" has a {field} that is not a number. The tool ignores it.',
        'config.resourceShape': 'Resource "{name}" of animation "{key}" is not written as a group of settings. The tool leaves it alone.',
        'config.resourceType': 'Resource "{name}" of animation "{key}" needs a type: audio, image or video. The tool leaves it alone.',
        'config.resourceFile': 'Resource "{name}" of animation "{key}" has no file.',
        'config.finLeft': 'left',
        'config.finRight': 'right',
        'config.keyEmpty': 'Type a name for the animation.',
        'config.keyShape': 'Use small letters, digits and "_" only, and start with a letter. For example "hex_beacon".',
        'config.keyWord': '"{key}" has a meaning of its own in a config file. Pick another name.',
        'config.cantRead': 'The animations can\'t be changed while there is a mistake in them. {message}',
        'config.cantWrite': 'The tool could not write animation "{key}" back safely, so it changed nothing. Change this one in config.yaml by hand.'
    });

    // the order in which house style writes things
    var ENTRY_ORDER = ['type', 'name', 'emoji', 'left_shader', 'right_shader', 'render_scale', 'transition_shader',
        'resources', 'uniforms'];
    var SIDE_ORDER = ['type', 'value', 'min', 'max', 'step', 'rainbow', 'externalColor', 'externalColorAnalogous'];
    var RESOURCE_ORDER = ['type', 'file'];
    var RANGE = ['min', 'max', 'step'];
    var FLAGS = ['rainbow', 'externalColor', 'externalColorAnalogous'];
    var COUNT = { 'float': 0, 'int': 0, 'vec2': 2, 'vec3': 3, 'vec4': 4 };     // numbers in a list value, 0 for one number
    var RESOURCE_TYPES = ['audio', 'image', 'video'];

    // thrown inside when the fine edit meets a shape it does not handle, the coarse edit takes over
    var UNHANDLED = { name: 'unhandled' };

    function has(object, key) { return Object.prototype.hasOwnProperty.call(object, key); }

    // set a property under any name, also names like __proto__
    function put(object, key, value) {
        Object.defineProperty(object, key, { value: value, enumerable: true, writable: true, configurable: true });
    }

    function spaces(n) { return n > 0 ? ' '.repeat(n) : ''; }

    function eolOf(text) { return text.indexOf('\r\n') >= 0 ? '\r\n' : '\n'; }

    // equal values, lists and groups. NaN counts as equal to NaN.
    function sameValue(a, b) {
        if (a === b) { return true; }
        if (typeof a === 'number' && typeof b === 'number') { return a !== a && b !== b; }
        if (!a || !b || typeof a !== 'object' || typeof b !== 'object') { return false; }
        var list = Array.isArray(a), i;
        if (list !== Array.isArray(b)) { return false; }
        if (list) {
            if (a.length !== b.length) { return false; }
            for (i = 0; i < a.length; i++) { if (!sameValue(a[i], b[i])) { return false; } }
            return true;
        }
        var keys = Object.keys(a);
        if (keys.length !== Object.keys(b).length) { return false; }
        for (i = 0; i < keys.length; i++) {
            if (!has(b, keys[i]) || !sameValue(a[keys[i]], b[keys[i]])) { return false; }
        }
        return true;
    }

    // ---- finding the blocks in the whole file

    // the name of the top level key this line starts, or null
    function topKeyOf(line) {
        var c = line.charAt(0);
        if (c === '' || c === ' ' || c === '\t' || c === '#') { return null; }
        if (c === '"' || c === '\'') {
            var m = c === '"' ? /^"(?:[^"\\]|\\.)*"/.exec(line) : /^'(?:[^']|'')*'/.exec(line);
            if (!m || !/^ *:(?:[ \t]|$)/.test(line.slice(m[0].length))) { return null; }
            try { return String(Y.parse(m[0])); } catch (e) { return null; }
        }
        if ('[]{},&*!|>%@`'.indexOf(c) >= 0) { return null; }
        if ((c === '-' || c === '?' || c === ':') && (line.length === 1 || line.charAt(1) === ' ' || line.charAt(1) === '\t')) {
            return null;
        }
        if (/^(?:---|\.\.\.)(?:[ \t]|$)/.test(line)) { return null; }
        // the name ends at the first ":" that has a blank or the end of the line after it
        for (var i = 0; i < line.length; i++) {
            var ch = line.charAt(i);
            if (ch === '#' && (line.charAt(i - 1) === ' ' || line.charAt(i - 1) === '\t')) { return null; }
            if (ch === ':' && (i + 1 === line.length || line.charAt(i + 1) === ' ' || line.charAt(i + 1) === '\t')) {
                return line.slice(0, i).replace(/[ \t]+$/, '');
            }
        }
        return null;
    }

    // every top level key with the place where its block starts, and the number of lines
    function scanTop(text) {
        var keys = [], pos = text.charCodeAt(0) === 0xFEFF ? 1 : 0, lines = 0;
        while (pos < text.length) {
            var nl = text.indexOf('\n', pos);
            var stop = nl < 0 ? text.length : nl;
            lines++;
            var line = text.slice(pos, stop);
            if (line.charAt(line.length - 1) === '\r') { line = line.slice(0, -1); }
            var name = topKeyOf(line);
            if (name !== null) { keys.push({ name: name, start: pos, line: lines }); }
            pos = stop + 1;
        }
        return { keys: keys, lines: lines };
    }

    // A block runs from its "name:" line in column 0 up to the line before the next top level key,
    // comments and blank lines included. When a name is there twice the last one counts, as for the suit.
    function extractBlocks(fullText, names) {
        var text = String(fullText), scan = scanTop(text), out = {};
        var wanted = Array.isArray(names) ? names : [names];
        scan.keys.forEach(function (key, i) {
            if (wanted.indexOf(key.name) < 0) { return; }
            var next = scan.keys[i + 1];
            var end = next ? next.start : text.length;
            put(out, key.name, {
                text: text.slice(key.start, end),
                startLine: key.line,
                endLine: next ? next.line - 1 : scan.lines,
                start: key.start,
                end: end
            });
        });
        return out;
    }

    function replaceBlock(fullText, name, newBlockText) {
        var text = String(fullText), found = extractBlocks(text, [name]);
        if (!has(found, name)) { return null; }
        var block = String(newBlockText), after = text.slice(found[name].end);
        if (after !== '' && !/\n$/.test(block)) { block += eolOf(text); }
        return text.slice(0, found[name].start) + block + after;
    }

    // ---- from the tree of the YAML reader to animations

    function isMap(node) { return !!node && node.kind === 'map'; }

    // nothing written, or a written null
    function isEmpty(node) { return !node || (node.kind === 'scalar' && node.tag === 'null'); }

    function pairOf(map, name) {
        if (!isMap(map)) { return null; }
        for (var i = 0; i < map.pairs.length; i++) {
            if (map.pairs[i].name === name) { return map.pairs[i]; }
        }
        return null;
    }

    function valueOf(map, name) {
        var p = pairOf(map, name);
        return p ? p.value : null;
    }

    // what a text setting says, undefined when there is none. A bare number or yes stays as typed.
    function textOf(node) {
        if (!node || node.kind !== 'scalar' || node.tag === 'null') { return undefined; }
        return node.tag === 'str' ? node.value : node.text;
    }

    // a number the tool can hold. Infinity and "not a number" are left to the suit.
    function numberOf(node) {
        if (!node || node.kind !== 'scalar' || (node.tag !== 'int' && node.tag !== 'float')) { return undefined; }
        return isFinite(node.value) ? node.value : undefined;
    }

    // a flag the way the suit reads it: anything that Python takes for true
    function isOn(node) {
        if (!node) { return false; }
        if (node.kind === 'seq') { return node.items.length > 0; }
        if (node.kind === 'map') { return node.pairs.length > 0; }
        if (node.tag === 'null') { return false; }
        if (node.tag === 'bool') { return node.value; }
        if (node.tag === 'str') { return node.value !== ''; }
        return node.value !== 0;
    }

    function quiet() {}

    // One group of slider settings: the whole slider, or one fin of it. null when the tool can't hold it.
    function readSide(node, say) {
        if (!isMap(node)) { say('sliderShape'); return null; }
        var v = valueOf(node, 'value'), value;
        if (isEmpty(v)) { say('sliderNoValue'); return null; }
        if (v.kind === 'seq') {
            value = [];
            for (var i = 0; i < v.items.length; i++) {
                var n = numberOf(v.items[i]);
                if (n === undefined) { say('sliderValue'); return null; }
                value.push(n);
            }
        } else {
            value = numberOf(v);
            if (value === undefined) { say('sliderValue'); return null; }
        }
        var t = valueOf(node, 'type'), type;
        var count = Array.isArray(value) ? value.length : 0;
        if (isEmpty(t)) {
            // no type: what the suit makes of the value. A whole number written without a dot is an int there.
            type = count ? 'vec' + count : (v.tag === 'int' ? 'int' : 'float');
            if (!has(COUNT, type)) { say('sliderValue'); return null; }
            if (type !== 'float') { say('sliderNoType', { type: type }); }
        } else {
            type = textOf(t);
            if (type === undefined || !has(COUNT, type)) { say('sliderType'); return null; }
        }
        if (COUNT[type] !== count) { say('sliderFit', { type: type }); return null; }
        var side = { type: type, value: value };
        RANGE.forEach(function (field) {
            var f = valueOf(node, field);
            if (isEmpty(f)) { return; }
            var number = numberOf(f);
            if (number === undefined) { say('sliderNumber', { field: field }); return; }
            side[field] = number;
        });
        FLAGS.forEach(function (flag) {
            if (isOn(valueOf(node, flag))) { side[flag] = true; }
        });
        return side;
    }

    function readUniform(name, node, say) {
        if (!isMap(node)) { say('sliderShape'); return null; }
        var l = pairOf(node, 'left'), r = pairOf(node, 'right');
        if (!l && !r) {
            var side = readSide(node, say);
            if (!side) { return null; }
            var u = { name: name, perFin: false };
            Object.keys(side).forEach(function (k) { u[k] = side[k]; });
            return u;
        }
        if (!l || !r) { say('sliderOneFin'); return null; }
        var left = readSide(l.value, say), right = readSide(r.value, say);
        if (!left || !right) { return null; }
        if (left.type !== right.type) { say('sliderFins'); return null; }
        return { name: name, perFin: true, left: left, right: right };
    }

    function readResource(name, node, say) {
        if (!isMap(node)) { say('resourceShape'); return null; }
        var type = textOf(valueOf(node, 'type'));
        if (RESOURCE_TYPES.indexOf(type) < 0) { say('resourceType'); return null; }
        var res = { name: name, type: type };
        var file = textOf(valueOf(node, 'file'));
        if (file !== undefined) { res.file = file; } else if (type !== 'audio') { say('resourceFile'); }
        return res;
    }

    // null when the entry has no settings the tool could hold
    function readEntry(key, node, problems) {
        function say(code, vars) {
            var message = SM.t('config.' + code, Object.assign({ key: key }, vars || {}));
            // said once, also when both fins of a slider have the same thing wrong
            if (problems.indexOf(message) < 0) { problems.push(message); }
        }
        if (!isMap(node)) { say('entryEmpty'); return null; }

        function part(section, read) {
            var p = pairOf(node, section), list = [];
            if (!p) { return list; }
            if (isEmpty(p.value)) { say('sectionEmpty', { section: section }); return list; }
            if (!isMap(p.value)) { say('sectionShape', { section: section }); return list; }
            p.value.pairs.forEach(function (ip) {
                var item = read(ip.name, ip.value, function (code, vars) {
                    say(code, Object.assign({ name: ip.name }, vars || {}));
                });
                if (item) { list.push(item); }
            });
            return list;
        }

        var a = { key: key };
        var name = textOf(valueOf(node, 'name')), emoji = textOf(valueOf(node, 'emoji'));
        a.name = name === undefined ? key : name;
        a.emoji = emoji === undefined ? '' : emoji;
        var type = textOf(valueOf(node, 'type'));
        if (type !== undefined) {
            a.type = type;
            if (type !== 'base' && type !== 'overlay') { say('badType', { type: type }); }
        }
        var left = textOf(valueOf(node, 'left_shader')), right = textOf(valueOf(node, 'right_shader'));
        a.leftShader = left === undefined ? '' : left;
        a.rightShader = right === undefined ? '' : right;
        if (a.leftShader === '') { say('noShader', { fin: SM.t('config.finLeft') }); }
        if (a.rightShader === '') { say('noShader', { fin: SM.t('config.finRight') }); }
        a.renderScale = 1;
        var scale = valueOf(node, 'render_scale');
        if (!isEmpty(scale)) {
            var number = numberOf(scale);
            if (number === undefined || !(number > 0) || !isFinite(number)) { say('badScale'); } else { a.renderScale = number; }
        }
        var transition = textOf(valueOf(node, 'transition_shader'));
        if (transition !== undefined && transition !== '') { a.transitionShader = transition; }
        a.resources = part('resources', readResource);
        a.uniforms = part('uniforms', readUniform);
        return a;
    }

    // The block with its tree. error is set when nothing can be done with the text.
    function readBlock(blockText) {
        var text = String(blockText);
        var out = { text: text, root: null, head: null, anims: null, order: [], byKey: {}, problems: [], error: null };
        function stop(message) { out.error = message; out.problems.push(message); return out; }
        try {
            out.root = Y.compose(text);
        } catch (e) {
            if (!(e instanceof Y.YamlError)) { throw e; }
            return stop(SM.t('config.yamlLine', { line: e.line, message: e.message }));
        }
        var rootNode = out.root;
        if (!isMap(rootNode) || rootNode.flow || !rootNode.pairs.length || rootNode.pairs[0].name !== 'animations') {
            return stop(SM.t('config.noBlock'));
        }
        out.head = rootNode.pairs[0];
        if (rootNode.pairs.length > 1) { out.problems.push(SM.t('config.extra', { key: rootNode.pairs[1].name })); }
        var anims = out.head.value;
        if (isEmpty(anims)) { return out; }
        if (!isMap(anims)) { return stop(SM.t('config.notNamed')); }
        out.anims = anims;
        anims.pairs.forEach(function (p) {
            var a = readEntry(p.name, p.value, out.problems);
            if (a) { out.order.push(p.name); put(out.byKey, p.name, a); }
        });
        return out;
    }

    function parseAnimations(blockText) {
        var block = readBlock(blockText);
        return { order: block.order, byKey: block.byKey, problems: block.problems };
    }

    // updateBlock reads the same text again and again while someone edits. These are its own, nobody else sees them.
    var remembered = [];
    function recall(text) {
        for (var i = 0; i < remembered.length; i++) {
            if (remembered[i].text === text) { return remembered[i]; }
        }
        return remember(readBlock(text));
    }
    function remember(block) {
        remembered.unshift(block);
        if (remembered.length > 2) { remembered.pop(); }
        return block;
    }

    // ---- an animation that someone hands in, in the plain form the reader gives

    function tidySide(side) {
        var out = { type: String(side.type), value: Array.isArray(side.value) ? side.value.slice() : side.value };
        RANGE.forEach(function (f) { if (typeof side[f] === 'number') { out[f] = side[f]; } });
        FLAGS.forEach(function (f) { if (side[f]) { out[f] = true; } });
        return out;
    }

    function tidyUniform(u) {
        if (u.perFin) {
            return { name: String(u.name), perFin: true, left: tidySide(u.left), right: tidySide(u.right) };
        }
        var out = { name: String(u.name), perFin: false }, side = tidySide(u);
        Object.keys(side).forEach(function (k) { out[k] = side[k]; });
        return out;
    }

    function tidy(animation) {
        var a = animation, key = String(a.key);
        function text(v) { return v === undefined || v === null ? '' : String(v); }
        var out = { key: key };
        out.name = a.name === undefined || a.name === null ? key : String(a.name);
        out.emoji = text(a.emoji);
        if (a.type !== undefined && a.type !== null) { out.type = String(a.type); }
        out.leftShader = text(a.leftShader);
        out.rightShader = text(a.rightShader);
        out.renderScale = typeof a.renderScale === 'number' ? a.renderScale : 1;
        if (text(a.transitionShader) !== '') { out.transitionShader = String(a.transitionShader); }
        out.resources = (a.resources || []).map(function (r) {
            var res = { name: String(r.name), type: String(r.type) };
            if (r.file !== undefined && r.file !== null) { res.file = String(r.file); }
            return res;
        });
        out.uniforms = (a.uniforms || []).map(tidyUniform);
        return out;
    }

    // The same for something from outside. What is not an animation at all gets a message, not a crash.
    function modelOf(animation) {
        if (!animation || typeof animation.key !== 'string') { throw new Error(SM.t('config.keyEmpty')); }
        try {
            return tidy(animation);
        } catch (e) {
            throw new Error(SM.t('config.cantWrite', { key: animation.key }));
        }
    }

    // ---- house style

    // a number without an exponent
    function plainDecimal(x) {
        var s = String(x), m = /^(-?)(\d+)(?:\.(\d+))?e([+-]\d+)$/.exec(s);
        if (!m) { return s; }
        var digits = m[2] + (m[3] || ''), point = m[2].length + Number(m[4]);
        if (point <= 0) { return m[1] + '0.' + '0'.repeat(-point) + digits; }
        if (point >= digits.length) { return m[1] + digits + '0'.repeat(point - digits.length); }
        return m[1] + digits.slice(0, point) + '.' + digits.slice(point);
    }

    // Floats always get a dot. With whole set, a whole number is written without one (type int).
    function numberText(x, whole) {
        if (typeof x !== 'number' || !isFinite(x)) { throw UNHANDLED; }
        if (x === 0) { return whole ? '0' : '0.0'; }
        var s = plainDecimal(x);
        if (s.indexOf('.') >= 0 || (whole && Number.isInteger(x))) { return s; }
        return s + '.0';
    }

    function valueText(value, whole) {
        if (!Array.isArray(value)) { return numberText(value, whole); }
        return '[' + value.map(function (x) { return numberText(x, whole); }).join(', ') + ']';
    }

    var ESCAPES = {
        '\0': '\\0', '\x07': '\\a', '\b': '\\b', '\t': '\\t', '\n': '\\n', '\x0B': '\\v', '\f': '\\f', '\r': '\\r',
        '\x1B': '\\e', '"': '\\"', '\\': '\\\\', '\x85': '\\N', '\xA0': '\\_', '\u2028': '\\L', '\u2029': '\\P'
    };

    function hex(code, width) {
        var s = code.toString(16).toUpperCase();
        return '0'.repeat(Math.max(0, width - s.length)) + s;
    }

    // text in double quotes with the escapes it needs
    function quote(text) {
        var s = String(text), out = '"';
        for (var i = 0; i < s.length; i++) {
            var c = s.charAt(i), code = s.charCodeAt(i);
            if (has(ESCAPES, c)) {
                out += ESCAPES[c];
            } else if (code < 0x20 || (code >= 0x7F && code < 0xA0)) {
                out += '\\x' + hex(code, 2);
            } else if (code >= 0xD800 && code <= 0xDBFF && s.charCodeAt(i + 1) >= 0xDC00 && s.charCodeAt(i + 1) <= 0xDFFF) {
                out += c + s.charAt(i + 1);         // one character made of two halves, as it is
                i++;
            } else if ((code >= 0xD800 && code <= 0xDFFF) || code >= 0xFFFE || code === 0xFEFF) {
                out += '\\u' + hex(code, 4);
            } else {
                out += c;
            }
        }
        return out + '"';
    }

    // a word can go without quotes when it is a plain name and YAML reads it as text
    function isPlain(text) { return /^[A-Za-z_][A-Za-z0-9_]*$/.test(text) && Y.scalar(text).tag === 'str'; }

    function wordText(text) { return isPlain(text) ? text : quote(text); }

    function sideText(side) {
        var whole = side.type === 'int';
        var parts = ['type: ' + quote(side.type), 'value: ' + valueText(side.value, whole)];
        RANGE.forEach(function (f) { if (side[f] !== undefined) { parts.push(f + ': ' + numberText(side[f], whole)); } });
        FLAGS.forEach(function (f) { if (side[f]) { parts.push(f + ': true'); } });
        return '{' + parts.join(', ') + '}';
    }

    function uniformLines(u, col, step) {
        var pad = spaces(col), under = spaces(col + step);
        if (!u.perFin) { return [pad + wordText(u.name) + ': ' + sideText(u)]; }
        return [pad + wordText(u.name) + ':', under + 'left: ' + sideText(u.left), under + 'right: ' + sideText(u.right)];
    }

    function resourceText(r) {
        return '{type: ' + wordText(r.type) + (r.file !== undefined ? ', file: ' + quote(r.file) : '') + '}';
    }

    function resourceLines(r, col) { return [spaces(col) + wordText(r.name) + ': ' + resourceText(r)]; }

    // The lines under the key. cols and odd are for the coarse edit: where the items of a part go and
    // lines to keep as typed at the end of a part.
    function bodyLines(a, col, step, cols, odd) {
        var pad = spaces(col), lines = [];
        cols = cols || { resources: col + step, uniforms: col + step };
        odd = odd || { resources: [], uniforms: [] };
        if (a.type !== undefined) { lines.push(pad + 'type: ' + wordText(a.type)); }
        lines.push(pad + 'name: ' + quote(a.name));
        if (a.emoji !== '') { lines.push(pad + 'emoji: ' + quote(a.emoji)); }
        if (a.leftShader !== '') { lines.push(pad + 'left_shader: ' + quote(a.leftShader)); }
        if (a.rightShader !== '') { lines.push(pad + 'right_shader: ' + quote(a.rightShader)); }
        if (a.renderScale !== 1) { lines.push(pad + 'render_scale: ' + numberText(a.renderScale, false)); }
        if (a.transitionShader !== undefined) { lines.push(pad + 'transition_shader: ' + quote(a.transitionShader)); }
        if (a.resources.length || odd.resources.length) {
            lines.push(pad + 'resources:');
            a.resources.forEach(function (r) { lines = lines.concat(resourceLines(r, cols.resources)); });
            lines = lines.concat(odd.resources);
        }
        // never a bare "uniforms:" line, the suit trips on it
        if (a.uniforms.length || odd.uniforms.length) {
            lines.push(pad + 'uniforms:');
            a.uniforms.forEach(function (u) { lines = lines.concat(uniformLines(u, cols.uniforms, step)); });
            lines = lines.concat(odd.uniforms);
        }
        return lines;
    }

    function entryLines(a, col, step) {
        return [spaces(col) + wordText(a.key) + ':'].concat(bodyLines(a, col + step, step));
    }

    function renderEntry(animation) {
        var a = modelOf(animation);
        try {
            return entryLines(a, 2, 2).join('\n') + '\n';
        } catch (e) {
            if (e !== UNHANDLED) { throw e; }
            throw new Error(SM.t('config.cantWrite', { key: a.key }));
        }
    }

    function newAnimation(key) {
        var k = String(key);
        var name = k.split('_').filter(function (w) { return w !== ''; }).map(function (w) {
            return w.charAt(0).toUpperCase() + w.slice(1);
        }).join(' ');
        return {
            key: k, name: name || k, emoji: '\u2728', type: 'base', leftShader: k + '.glsl', rightShader: k + '.glsl',
            renderScale: 1, resources: [], uniforms: []
        };
    }

    function finValue(uniform, fin) {
        return uniform.perFin ? uniform[fin].value : uniform.value;
    }

    function validateKey(key) {
        if (typeof key !== 'string' || key === '') { return SM.t('config.keyEmpty'); }
        if (!/^[a-z][a-z0-9_]*$/.test(key)) { return SM.t('config.keyShape'); }
        if (Y.scalar(key).tag !== 'str') { return SM.t('config.keyWord', { key: key }); }
        return null;
    }

    // ---- text with its lines

    function openText(text) {
        var starts = [0];
        for (var i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) { starts.push(i + 1); }
        if (starts[starts.length - 1] === text.length) { starts.pop(); }
        return { text: text, starts: starts, eol: eolOf(text) };
    }

    // lines count from 1. lineStop is just after the line and its line break.
    function lineStart(d, n) { return d.starts[n - 1]; }
    function lineStop(d, n) { return n < d.starts.length ? d.starts[n] : d.text.length; }
    function lineBody(d, n) { return d.text.slice(lineStart(d, n), lineStop(d, n)).replace(/\r?\n$/, ''); }
    function bodyStop(d, n) { return lineStart(d, n) + lineBody(d, n).length; }

    function isComment(body) { return /^[ \t]*#/.test(body); }
    function indentOf(body) { return /^ */.exec(body)[0].length; }

    // the comment that follows this spot on its line, as typed, or ''
    function commentAt(d, offset, line) {
        var rest = d.text.slice(offset, bodyStop(d, line));
        if (!isComment(rest)) { return ''; }
        return /^[ \t]/.test(rest) ? rest : ' ' + rest;
    }

    function firstOnLine(d, node) { return /^ *$/.test(d.text.slice(lineStart(d, node.line), node.start)); }

    // changes to a text, each {at, end, text}. They must not overlap.
    function splice(text, list) {
        var sorted = list.slice().sort(function (a, b) { return b.at - a.at; });
        for (var i = 0; i < sorted.length; i++) {
            if (i > 0 && sorted[i].end > sorted[i - 1].at) { throw UNHANDLED; }
            text = text.slice(0, sorted[i].at) + sorted[i].text + text.slice(sorted[i].end);
        }
        return text;
    }

    function pairEnd(p) {
        if (p.value.style !== 'empty') { return p.value.end; }
        return p.colon >= 0 ? p.colon + 1 : p.key.end;
    }

    function pairLastLine(p) { return Math.max(p.key.endLine, p.value.endLine); }

    // the last line that goes with this pair: its own last line, then comments tucked in deeper under it
    function lineAfter(d, p) {
        var n = pairLastLine(p);
        while (n < d.starts.length) {
            var body = lineBody(d, n + 1);
            if (!isComment(body) || indentOf(body) <= p.key.col) { break; }
            n++;
        }
        return n;
    }

    // the lines of a pair as typed, with the comments tucked in under it
    function pairLines(d, p) {
        if (!firstOnLine(d, p.key)) { throw UNHANDLED; }
        var lines = [], last = lineAfter(d, p);
        for (var n = p.key.line; n <= last; n++) { lines.push(lineBody(d, n)); }
        return lines;
    }

    // the cut that takes a pair out of a group written with one name per line
    function cutOf(d, p) {
        if (!firstOnLine(d, p.key)) { throw UNHANDLED; }
        return { at: lineStart(d, p.key.line), end: lineStop(d, lineAfter(d, p)), text: '' };
    }

    // ---- small edits on one group. Each gives the new text.

    // The pair a new key goes after: the last one in the text that house style writes before it.
    // null means it goes first.
    function before(map, key, order) {
        var rank = order.indexOf(key), found = null;
        map.pairs.forEach(function (p) {
            var r = order.indexOf(p.name);
            if (r >= 0 && r < rank) { found = p; }
        });
        return found;
    }

    // Whole lines, after the pair `after` or before the first pair of the group. Comment lines right
    // above a pair stay right above it, new lines never get in between.
    function insertLines(d, map, after, lines) {
        var at;
        if (after) {
            at = lineStop(d, lineAfter(d, after));
        } else {
            var first = map.pairs[0];
            if (!first || !firstOnLine(d, first.key)) { throw UNHANDLED; }
            var n = first.key.line;
            while (n > 1 && isComment(lineBody(d, n - 1)) && indentOf(lineBody(d, n - 1)) === first.key.col) { n--; }
            at = lineStart(d, n);
        }
        return splice(d.text, [{ at: at, end: at, text: lines.join(d.eol) + d.eol }]);
    }

    function removePair(d, map, p) {
        if (!map.flow) { return splice(d.text, [cutOf(d, p)]); }
        // inside { }: the pair goes with one of the commas next to it
        var i = map.pairs.indexOf(p);
        if (map.pairs.length === 1) { return splice(d.text, [{ at: p.key.start, end: pairEnd(p), text: '' }]); }
        if (i > 0) { return splice(d.text, [{ at: pairEnd(map.pairs[i - 1]), end: pairEnd(p), text: '' }]); }
        return splice(d.text, [{ at: p.key.start, end: map.pairs[1].key.start, text: '' }]);
    }

    // a value that fits on the line of its name
    function replaceValue(d, p, text) {
        var v = p.value;
        if (v.style === 'empty') {
            if (p.colon < 0) { return splice(d.text, [{ at: p.key.end, end: p.key.end, text: ': ' + text }]); }
            return splice(d.text, [{ at: p.colon + 1, end: p.colon + 1, text: ' ' + text }]);
        }
        if (v.kind === 'scalar' || v.flow) { return splice(d.text, [{ at: v.start, end: v.end, text: text }]); }
        // the old value is a block under the name: it goes, the new value sits next to the name
        if (v.line <= p.key.line || p.colon < 0) { throw UNHANDLED; }
        return splice(d.text, [
            { at: p.colon + 1, end: p.colon + 1, text: ' ' + text },
            { at: lineStop(d, p.key.line), end: lineStop(d, v.endLine), text: '' }
        ]);
    }

    function setValue(d, map, key, text, order) {
        var p = pairOf(map, key);
        if (p) { return replaceValue(d, p, text); }
        if (!map.flow) {
            return insertLines(d, map, before(map, key, order), [spaces(map.col) + wordText(key) + ': ' + text]);
        }
        var item = wordText(key) + ': ' + text, prev = before(map, key, order), at;
        if (prev) { at = pairEnd(prev); return splice(d.text, [{ at: at, end: at, text: ', ' + item }]); }
        if (map.pairs.length) { at = map.pairs[0].key.start; return splice(d.text, [{ at: at, end: at, text: item + ', ' }]); }
        return splice(d.text, [{ at: map.start, end: map.end, text: '{' + item + '}' }]);
    }

    // lines under a name, in place of whatever value it had. A comment on the line of the name stays.
    function setBlock(d, p, lines) {
        var v = p.value, keyLine = p.key.line, block = lines.join(d.eol) + d.eol, at;
        if (p.colon < 0) { throw UNHANDLED; }
        if (v.style === 'empty') {
            at = lineStop(d, keyLine);
            return splice(d.text, [{ at: at, end: at, text: block }]);
        }
        if (v.line > keyLine) {
            return splice(d.text, [{ at: lineStop(d, keyLine), end: lineStop(d, v.endLine), text: block }]);
        }
        // the old value sits on the line of the name
        var rest = d.text.slice(v.end, bodyStop(d, v.endLine)), cutEnd = v.end;
        if (/^[ \t]*$/.test(rest)) { cutEnd = bodyStop(d, v.endLine); } else if (!isComment(rest)) { throw UNHANDLED; }
        at = lineStop(d, v.endLine);
        return splice(d.text, [{ at: p.colon + 1, end: cutEnd, text: '' }, { at: at, end: at, text: block }]);
    }

    // ---- one entry as a little document of its own: the key with its settings under it

    function openEntry(E) {
        var d = openText(E);
        d.root = Y.compose(E);
        if (!isMap(d.root) || d.root.flow || d.root.pairs.length !== 1) { throw UNHANDLED; }
        d.head = d.root.pairs[0];
        d.entry = d.head.value;
        return d;
    }

    // open the entry, walk down the names in path and let change work on the group found there
    function editAt(E, path, change) {
        var d = openEntry(E), node = d.entry;
        for (var i = 0; i < path.length; i++) {
            var p = pairOf(node, path[i]);
            if (!p) { throw UNHANDLED; }
            node = p.value;
        }
        if (!isMap(node)) { throw UNHANDLED; }
        return change(d, node);
    }

    function setter(path, order) {
        return function (E, key, text) {
            return editAt(E, path, function (d, map) { return setValue(d, map, key, text, order); });
        };
    }

    function dropper(path) {
        return function (E, key) {
            return editAt(E, path, function (d, map) {
                var p = pairOf(map, key);
                return p ? removePair(d, map, p) : d.text;
            });
        };
    }

    // In a list that keeps its length only the numbers that differ are retyped.
    function setNumbers(d, map, was, now, whole, all) {
        var p = pairOf(map, 'value');
        if (!p) { return setValue(d, map, 'value', valueText(now, whole), SIDE_ORDER); }
        var v = p.value;
        var fits = Array.isArray(was) && Array.isArray(now) && was.length === now.length && v.kind === 'seq' &&
            v.items.length === now.length &&
            v.items.every(function (item) { return item.kind === 'scalar' && item.style !== 'empty'; });
        if (!fits) { return replaceValue(d, p, valueText(now, whole)); }
        var list = [];
        now.forEach(function (x, i) {
            if (all || !sameValue(x, was[i])) { list.push({ at: v.items[i].start, end: v.items[i].end, text: numberText(x, whole) }); }
        });
        return splice(d.text, list);
    }

    function syncSide(E, path, was, now) {
        var set = setter(path, SIDE_ORDER), drop = dropper(path);
        var whole = now.type === 'int';
        var retype = (was.type === 'int') !== whole;        // numbers get or lose their dot
        if (was.type !== now.type) { E = set(E, 'type', quote(now.type)); }
        if (retype || !sameValue(was.value, now.value)) {
            E = editAt(E, path, function (d, map) { return setNumbers(d, map, was.value, now.value, whole, retype); });
        }
        RANGE.forEach(function (f) {
            if (now[f] === undefined) {
                if (was[f] !== undefined) { E = drop(E, f); }
            } else if (retype || !sameValue(was[f], now[f])) {
                E = set(E, f, numberText(now[f], whole));
            }
        });
        FLAGS.forEach(function (f) {
            if (was[f] && !now[f]) { E = drop(E, f); }
            if (!was[f] && now[f]) { E = set(E, f, 'true'); }
        });
        return E;
    }

    // what a part of an entry (resources or uniforms) needs to be kept in step with the model
    var UNIFORMS = {
        read: function (name, node) { return readUniform(name, node, quiet); },
        lines: uniformLines,
        sync: function (E, name, was, now, step) {
            var path = ['uniforms', name];
            if (was && was.perFin === now.perFin) {
                if (!now.perFin) { return syncSide(E, path, was, now); }
                E = syncSide(E, path.concat('left'), was.left, now.left);
                return syncSide(E, path.concat('right'), was.right, now.right);
            }
            // another shape: written again in house style, the comment on its first line stays
            return editAt(E, ['uniforms'], function (d, map) {
                var p = pairOf(map, name);
                if (!p || map.flow) { throw UNHANDLED; }
                if (!now.perFin) { return replaceValue(d, p, sideText(now)); }
                return setBlock(d, p, uniformLines(now, p.key.col, step).slice(1));
            });
        }
    };

    var RESOURCES = {
        read: function (name, node) { return readResource(name, node, quiet); },
        lines: resourceLines,
        sync: function (E, name, was, now) {
            var path = ['resources', name], set = setter(path, RESOURCE_ORDER), drop = dropper(path);
            if (!was) {
                return editAt(E, ['resources'], function (d, map) {
                    var p = pairOf(map, name);
                    if (!p || map.flow) { throw UNHANDLED; }
                    return replaceValue(d, p, resourceText(now));
                });
            }
            if (was.type !== now.type) { E = set(E, 'type', wordText(now.type)); }
            if (was.file !== now.file) { E = now.file === undefined ? drop(E, 'file') : set(E, 'file', quote(now.file)); }
            return E;
        }
    };

    // the longest run of names that come in the same order in both lists
    function commonOrder(a, b) {
        var n = a.length, m = b.length, t = [], i, j, out = [];
        for (i = 0; i <= n; i++) { t.push(new Array(m + 1).fill(0)); }
        for (i = n - 1; i >= 0; i--) {
            for (j = m - 1; j >= 0; j--) {
                t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
            }
        }
        i = 0;
        j = 0;
        while (i < n && j < m) {
            if (a[i] === b[j]) { out.push(a[i]); i++; j++; } else if (t[i + 1][j] >= t[i][j + 1]) { i++; } else { j++; }
        }
        return out;
    }

    // Make the part `key` of the entry (resources or uniforms) say what the list `want` says.
    // Items the tool can't hold stay where they are, as typed.
    function syncPart(E, key, want, kit) {
        var d = openEntry(E), entry = d.entry, sp = pairOf(entry, key);
        var step = Math.max(1, entry.col - d.head.key.col);
        var part = sp ? sp.value : null;

        // no such part yet, or nothing under its name
        if (!sp || isEmpty(part) || (isMap(part) && part.flow && !part.pairs.length)) {
            if (!want.length) { return E; }
            var fresh = [];
            want.forEach(function (item) { fresh = fresh.concat(kit.lines(item, entry.col + step, step)); });
            if (sp) { return setBlock(d, sp, fresh); }
            return insertLines(d, entry, before(entry, key, ENTRY_ORDER), [spaces(entry.col) + key + ':'].concat(fresh));
        }
        if (!isMap(part)) { throw UNHANDLED; }
        var inBraces = part.flow;       // items inside { } can be changed where they are, not added, removed or moved

        var col = part.col, names = want.map(function (item) { return item.name; });
        var have = {}, written = [];
        part.pairs.forEach(function (p) {
            put(have, p.name, kit.read(p.name, p.value));
            written.push(p.name);
        });

        // 0. an item that only got another name keeps its lines as typed, the name alone is retyped
        var renamed = [];
        want.forEach(function (item) {
            if (has(have, item.name)) { return; }
            for (var k = 0; k < written.length; k++) {
                var old = written[k], model = have[old];
                if (!model || names.indexOf(old) >= 0) { continue; }
                if (sameValue(Object.assign({}, model, { name: item.name }), item)) {
                    var p = pairOf(part, old);
                    renamed.push({ at: p.key.start, end: p.key.end, text: wordText(item.name) });
                    written[k] = item.name;
                    delete have[old];
                    put(have, item.name, item);
                    return;
                }
            }
        });
        if (renamed.length) { E = splice(d.text, renamed); }

        // 1. what stays is changed in place
        want.forEach(function (item) {
            if (has(have, item.name) && !sameValue(have[item.name], item)) {
                E = kit.sync(E, item.name, have[item.name], item, step);
            }
        });

        // 2. what leaves, and what has to move to get the wanted order
        var stay = commonOrder(written.filter(function (n) { return names.indexOf(n) >= 0; }), names);
        var out = written.filter(function (n) {
            return stay.indexOf(n) < 0 && (names.indexOf(n) >= 0 || have[n] !== null);
        });
        if (!out.length && stay.length === want.length) { return E; }
        if (inBraces) { throw UNHANDLED; }

        d = openEntry(E);
        sp = pairOf(d.entry, key);
        part = sp.value;
        var moved = {}, cuts = [], left = part.pairs.length;
        part.pairs.forEach(function (p) {
            if (out.indexOf(p.name) < 0) { return; }
            if (names.indexOf(p.name) >= 0) { put(moved, p.name, pairLines(d, p)); }
            cuts.push(cutOf(d, p));
            left--;
        });
        function linesOf(item) { return has(moved, item.name) ? moved[item.name] : kit.lines(item, col, step); }
        if (left === 0) {
            // nothing under the name stays in place: the line of the name goes too, or all of it is typed
            // again where the first one was
            if (!want.length) { return removePair(d, d.entry, sp); }
            var again = [];
            want.forEach(function (item) { again = again.concat(linesOf(item)); });
            cuts[0].text = again.join(d.eol) + d.eol;
            return splice(d.text, cuts);
        }
        E = splice(d.text, cuts);

        // 3. what is new or moved goes in, each after the one before it in the wanted order
        want.forEach(function (item, i) {
            if (stay.indexOf(item.name) >= 0) { return; }
            var now = openEntry(E), list = pairOf(now.entry, key).value, after;
            if (i === want.length - 1 && !has(moved, item.name)) {
                after = list.pairs[list.pairs.length - 1];         // a new last one goes to the very end
            } else if (i === 0) {
                after = null;
            } else {
                after = pairOf(list, names[i - 1]);
                if (!after) { throw UNHANDLED; }
            }
            E = insertLines(now, list, after, linesOf(item));
        });
        return E;
    }

    function syncFields(E, was, now) {
        var set = setter([], ENTRY_ORDER), drop = dropper([]);
        function text(key, a, b) {
            if (a === b) { return; }
            E = b === '' || b === undefined ? drop(E, key) : set(E, key, quote(b));
        }
        if (was.type !== now.type) { E = now.type === undefined ? drop(E, 'type') : set(E, 'type', wordText(now.type)); }
        if (was.name !== now.name) { E = set(E, 'name', quote(now.name)); }
        text('emoji', was.emoji, now.emoji);
        text('left_shader', was.leftShader, now.leftShader);
        text('right_shader', was.rightShader, now.rightShader);
        // Back at 1 the render_scale line goes, as house style has none then. A line with a comment
        // stays and says 1.0: the comment often tells why the line is there.
        if (!sameValue(was.renderScale, now.renderScale)) {
            var d = openEntry(E), scale = pairOf(d.entry, 'render_scale');
            if (now.renderScale === 1 && scale && commentAt(d, pairEnd(scale), pairLastLine(scale)) === '') {
                E = drop(E, 'render_scale');
            } else {
                E = set(E, 'render_scale', numberText(now.renderScale, false));
            }
        }
        text('transition_shader', was.transitionShader, now.transitionShader);
        return E;
    }

    // the fine edit: only what differs between the entry as written and the model is touched
    function fineEdit(E, now) {
        var d = openEntry(E);
        if (!isMap(d.entry) || d.entry.flow) { throw UNHANDLED; }
        var was = readEntry(d.head.name, d.entry, []);
        E = syncFields(E, was, now);
        E = syncPart(E, 'resources', now.resources, RESOURCES);
        return syncPart(E, 'uniforms', now.uniforms, UNIFORMS);
    }

    // The coarse edit: the entry is typed again in house style. Lines of things the tool does not
    // know are kept as typed. Used when the fine edit does not know the shape of the entry.
    function coarseEdit(E, now) {
        var d = openEntry(E), head = d.head, entry = d.entry;
        var blocky = isMap(entry) && !entry.flow;
        var col = blocky ? entry.col : head.key.col + 2, step = Math.max(1, col - head.key.col);
        var cols = { resources: col + step, uniforms: col + step }, odd = { resources: [], uniforms: [] }, extra = [];
        if (blocky) {
            entry.pairs.forEach(function (p) {
                if (ENTRY_ORDER.indexOf(p.name) < 0) { extra = extra.concat(pairLines(d, p)); return; }
                var kit = p.name === 'uniforms' ? UNIFORMS : (p.name === 'resources' ? RESOURCES : null);
                if (!kit || !isMap(p.value) || p.value.flow || !p.value.pairs.length) { return; }
                var names = now[p.name].map(function (item) { return item.name; });
                cols[p.name] = p.value.col;
                p.value.pairs.forEach(function (ip) {
                    if (!kit.read(ip.name, ip.value) && names.indexOf(ip.name) < 0) {
                        odd[p.name] = odd[p.name].concat(pairLines(d, ip));
                    }
                });
            });
        }
        // the first line stays as typed up to its ":" and keeps its comment
        var keyLine = head.key.line, tail = '';
        if (head.colon < 0) { throw UNHANDLED; }
        if (entry.style === 'empty' || entry.line > keyLine) {
            tail = commentAt(d, head.colon + 1, keyLine);
        } else if (entry.endLine === keyLine) {
            tail = commentAt(d, entry.end, keyLine);
        }
        var first = d.text.slice(lineStart(d, keyLine), head.colon + 1) + tail;
        return [first].concat(bodyLines(now, col, step, cols, odd), extra).join(d.eol) + d.eol;
    }

    // ---- a new entry at the end of the block

    function appendEntry(block, now) {
        var text = block.text, d = openText(text), head = block.head, anims = block.anims;
        var col = 2, step = 2, last, cuts = [];
        if (anims && !anims.flow) {
            var first = anims.pairs[0].value;
            col = anims.col;
            if (isMap(first) && !first.flow && first.col > col) { step = first.col - col; }
            last = pairLastLine(anims.pairs[anims.pairs.length - 1]);
        } else {
            // no animation yet. A written {} or ~ goes, so that the entry can sit under the name.
            var v = head.value;
            if (anims && anims.pairs.length) { throw UNHANDLED; }
            last = pairLastLine(head);
            if (v.style !== 'empty') {
                var rest = text.slice(v.end, bodyStop(d, v.endLine));
                cuts.push({ at: head.colon + 1, end: /^[ \t]*$/.test(rest) ? bodyStop(d, v.endLine) : v.end, text: '' });
            }
        }
        // Comments that are indented go with the animations, the entry lands after them. Blank lines
        // and comments in column 0 at the end stay at the end.
        var limit = block.root.pairs.length > 1 ? block.root.pairs[1].key.line - 1 : d.starts.length;
        var n = last;
        for (var j = last + 1; j <= limit; j++) {
            var body = lineBody(d, j);
            if (/^[ \t]+#/.test(body)) { n = j; } else if (!/^[ \t]*(?:#.*)?$/.test(body)) { break; }
        }
        var lines = entryLines(now, col, step);
        if (n !== head.key.line) { lines.unshift(''); }
        var at, added;
        if (n >= d.starts.length && !/\n$/.test(text)) {
            at = text.length;
            added = d.eol + lines.join(d.eol);
        } else {
            at = lineStop(d, n);
            added = lines.join(d.eol) + d.eol;
        }
        return {
            text: splice(text, cuts.concat([{ at: at, end: at, text: added }])),
            from: cuts.length ? head.key.line - 1 : n,
            to: n
        };
    }

    // ---- checking a new text before it is handed out

    // what an entry holds that the model does not: settings and items the tool does not know
    function restOf(entry, now) {
        if (!isMap(entry)) { return isEmpty(entry) ? {} : { whole: Y.value(entry) }; }
        var out = {};
        function unknown(map, known) {
            var extra = {}, any = false;
            map.pairs.forEach(function (p) {
                if (known.indexOf(p.name) < 0) { put(extra, p.name, Y.value(p.value)); any = true; }
            });
            return any ? extra : null;
        }
        function extrasOf(model, node) {
            if (!model.perFin) { return unknown(node, has(model, 'perFin') ? SIDE_ORDER : RESOURCE_ORDER); }
            var extra = {
                top: unknown(node, ['left', 'right']),
                left: unknown(valueOf(node, 'left'), SIDE_ORDER),
                right: unknown(valueOf(node, 'right'), SIDE_ORDER)
            };
            return extra.top || extra.left || extra.right ? extra : null;
        }
        entry.pairs.forEach(function (p) {
            if (ENTRY_ORDER.indexOf(p.name) < 0) { put(out, 'field ' + p.name, Y.value(p.value)); return; }
            var kit = p.name === 'uniforms' ? UNIFORMS : (p.name === 'resources' ? RESOURCES : null);
            if (!kit) { return; }
            if (!isMap(p.value)) {
                if (!isEmpty(p.value)) { put(out, 'part ' + p.name, Y.value(p.value)); }
                return;
            }
            var wanted = {};
            now[p.name].forEach(function (item) { put(wanted, item.name, item); });
            p.value.pairs.forEach(function (ip) {
                var model = kit.read(ip.name, ip.value), label = p.name + ' ' + ip.name;
                if (!model) {
                    // an item the tool can't hold has to stay, unless the model brings one of that name
                    if (!has(wanted, ip.name)) { put(out, 'item ' + label, Y.value(ip.value)); }
                    return;
                }
                var extra = extrasOf(model, ip.value);
                if (!extra) { return; }
                // an item that leaves or changes its shape takes its extras with it
                var stays = has(wanted, ip.name) && wanted[ip.name].perFin === model.perFin;
                put(out, (stays ? 'extra ' : 'gone ') + label, extra);
            });
        });
        return out;
    }

    // The new text must read back as: the same names in the same order, every other entry with the
    // same content, this entry saying what the model says, and nothing the tool does not know lost.
    function isSound(block, text, now, isNew) {
        var fresh = readBlock(text), i;
        if (fresh.error || !fresh.anims) { return false; }
        var olds = block.anims ? block.anims.pairs : [], news = fresh.anims.pairs;
        if (news.length !== olds.length + (isNew ? 1 : 0)) { return false; }
        for (i = 0; i < olds.length; i++) {
            if (news[i].name !== olds[i].name) { return false; }
            if (olds[i].name !== now.key && !sameValue(Y.value(olds[i].value), Y.value(news[i].value))) { return false; }
        }
        if (isNew && news[news.length - 1].name !== now.key) { return false; }
        if (fresh.root.pairs.length !== block.root.pairs.length) { return false; }
        for (i = 1; i < block.root.pairs.length; i++) {
            var a = block.root.pairs[i], b = fresh.root.pairs[i];
            if (a.name !== b.name || !sameValue(Y.value(a.value), Y.value(b.value))) { return false; }
        }
        if (!has(fresh.byKey, now.key) || !sameValue(fresh.byKey[now.key], now)) { return false; }
        var was = isNew ? {} : restOf(pairOf(block.anims, now.key).value, now);
        if (!keeps(was, restOf(pairOf(fresh.anims, now.key).value, now))) { return false; }
        remember(fresh);
        return true;
    }

    // Nothing the tool does not know may get lost, and nothing of that kind may turn up. One thing
    // may: a slider or resource that got another name brings along what was written inside it.
    function keeps(was, now) {
        var a = Object.keys(was), b = Object.keys(now), i;
        function broughtAlong(label) {
            var part = 'gone ' + label.split(' ')[1] + ' ';
            return label.indexOf('extra ') === 0 && a.some(function (old) {
                return old.indexOf(part) === 0 && sameValue(was[old], now[label]);
            });
        }
        for (i = 0; i < a.length; i++) {
            if (a[i].indexOf('gone ') === 0) { continue; }
            if (!has(now, a[i]) || !sameValue(was[a[i]], now[a[i]])) { return false; }
        }
        for (i = 0; i < b.length; i++) {
            if (!has(was, b[i]) && !broughtAlong(b[i])) { return false; }
        }
        return true;
    }

    // ---- which lines changed

    function plainLines(text) {
        var lines = text.split('\n');
        if (lines[lines.length - 1] === '') { lines.pop(); }
        return lines.map(function (l) { return l.charAt(l.length - 1) === '\r' ? l.slice(0, -1) : l; });
    }

    // the indent and the name of a line that says "name:", null for any other line
    function startOf(line) {
        var m = /^( *(?:"[^"]*"|'[^']*'|[^\s#:'"][^:#]*)):(?:[ \t]|$)/.exec(line);
        return m ? m[1] : null;
    }

    // from and to say which lines of the old text were touched (counted from 0, to is not included).
    // Everything outside is the same in both texts, so only that part is compared. This keeps the
    // result close to what was done: a new entry shows as its blank line first, then its lines.
    function lineDiff(oldText, newText, from, to) {
        var a = plainLines(oldText), b = plainLines(newText), out = [];
        var top = from, ea = to, eb = to + b.length - a.length, i, j;
        if (!(top >= 0 && top <= ea && ea <= a.length && top <= eb) ||
                a.slice(0, top).join('\n') !== b.slice(0, top).join('\n') || a.slice(ea).join('\n') !== b.slice(eb).join('\n')) {
            top = 0;
            ea = a.length;
            eb = b.length;
        }
        while (top < ea && top < eb && a[top] === b[top]) { top++; }
        while (ea > top && eb > top && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
        // lines of the middle that are in both texts, in order
        var n = ea - top, m = eb - top, same = [];
        if (n && m && n * m <= 4000000) {
            var t = [];
            for (i = 0; i <= n; i++) { t.push(new Array(m + 1).fill(0)); }
            for (i = n - 1; i >= 0; i--) {
                for (j = m - 1; j >= 0; j--) {
                    t[i][j] = a[top + i] === b[top + j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
                }
            }
            i = 0;
            j = 0;
            while (i < n && j < m) {
                if (a[top + i] === b[top + j]) { same.push([top + i, top + j]); i++; j++; } else if (t[i + 1][j] >= t[i][j + 1]) { i++; } else { j++; }
            }
        }
        same.push([ea, eb]);
        var gone = [], come = [];
        // old lines g0 to g1 of gone against new lines c0 to c1 of come: pairs are changed lines, the rest left or came
        function pairUp(g0, g1, c0, c1) {
            var both = Math.min(g1 - g0, c1 - c0), k;
            for (k = 0; k < both; k++) {
                out.push({ kind: 'change', line: come[c0 + k] + 1, before: a[gone[g0 + k]], after: b[come[c0 + k]],
                    oldLine: gone[g0 + k] + 1, newLine: come[c0 + k] + 1 });
            }
            for (k = g0 + both; k < g1; k++) {
                out.push({ kind: 'remove', line: gone[k] + 1, before: a[gone[k]], after: null, oldLine: gone[k] + 1, newLine: null });
            }
            for (k = c0 + both; k < c1; k++) {
                out.push({ kind: 'add', line: come[k] + 1, before: null, after: b[come[k]], oldLine: null, newLine: come[k] + 1 });
            }
        }
        // A run of lines that differ. Lines that start with the same name at the same depth belong
        // together, so "name: old" shows as changed into "name: new" whatever left or came around it.
        function flush() {
            var ka = gone.map(function (g) { return startOf(a[g]); }), kb = come.map(function (c) { return startOf(b[c]); });
            var gn = gone.length, cn = come.length, g = 0, c = 0, lastG = 0, lastC = 0;
            if (gn && cn && gn * cn <= 250000) {
                var u = [], x, y;
                for (x = 0; x <= gn; x++) { u.push(new Array(cn + 1).fill(0)); }
                for (x = gn - 1; x >= 0; x--) {
                    for (y = cn - 1; y >= 0; y--) {
                        u[x][y] = ka[x] !== null && ka[x] === kb[y] ? u[x + 1][y + 1] + 1 : Math.max(u[x + 1][y], u[x][y + 1]);
                    }
                }
                while (g < gn && c < cn) {
                    if (ka[g] !== null && ka[g] === kb[c]) {
                        pairUp(lastG, g, lastC, c);
                        pairUp(g, g + 1, c, c + 1);
                        g++;
                        c++;
                        lastG = g;
                        lastC = c;
                    } else if (u[g + 1][c] >= u[g][c + 1]) { g++; } else { c++; }
                }
            }
            pairUp(lastG, gn, lastC, cn);
            gone = [];
            come = [];
        }
        i = top;
        j = top;
        same.forEach(function (pair) {
            while (i < pair[0]) { gone.push(i++); }
            while (j < pair[1]) { come.push(j++); }
            flush();
            i++;
            j++;
        });
        return out;
    }

    // ---- the edit itself

    // A new key is added after the last entry, with one blank line before it. For a key that is
    // there, only the lines that differ are retyped. rewritten is true when the whole entry had to
    // be typed again in house style. Throws an Error with a message for the user when the block
    // can't be read or the change can't be written back safely.
    function updateBlock(blockText, animation) {
        var text = String(blockText), now = modelOf(animation);
        var block = recall(text);
        if (block.error) { throw new Error(SM.t('config.cantRead', { message: block.error })); }
        var pair = block.anims ? pairOf(block.anims, now.key) : null;
        var isNew = !pair, ways = [];
        if (isNew && now.key === '') { throw new Error(SM.t('config.keyEmpty')); }
        if (!isNew && has(block.byKey, now.key) && sameValue(block.byKey[now.key], now)) {
            // the text already says what the model says, however it is written: nothing is typed
            return { text: text, isNew: false, diff: [], rewritten: false };
        }
        if (isNew) {
            ways.push(function () { return appendEntry(block, now); });
        } else {
            var d = openText(text);
            var lastLine = lineAfter(d, pair);
            var from = lineStart(d, pair.key.line), to = lineStop(d, lastLine);
            var E = text.slice(from, to), bare = !/\n$/.test(E);
            if (bare) { E += d.eol; }
            var back = function (edited) {
                if (bare) { edited = edited.replace(/\r?\n$/, ''); }
                return { text: text.slice(0, from) + edited + text.slice(to), from: pair.key.line - 1, to: lastLine };
            };
            ways.push(function () { return back(fineEdit(E, now)); });
            ways.push(function () { return back(coarseEdit(E, now)); });
        }
        for (var i = 0; i < ways.length; i++) {
            var made;
            try {
                made = ways[i]();
            } catch (e) {
                if (e !== UNHANDLED && !(e instanceof Y.YamlError)) { throw e; }
                continue;
            }
            // a way that typed nothing did not do the job, the model differs from the text
            if (made.text !== text && isSound(block, made.text, now, isNew)) {
                return { text: made.text, isNew: isNew, diff: lineDiff(text, made.text, made.from, made.to), rewritten: i > 0 };
            }
        }
        throw new Error(SM.t('config.cantWrite', { key: now.key }));
    }

    SM.config = {
        extractBlocks: extractBlocks,
        replaceBlock: replaceBlock,
        parseAnimations: parseAnimations,
        newAnimation: newAnimation,
        renderEntry: renderEntry,
        updateBlock: updateBlock,
        finValue: finValue,
        validateKey: validateKey
    };

    if (typeof module !== 'undefined' && module.exports) { module.exports = SM.config; }
})(typeof window !== 'undefined' ? window : globalThis);
