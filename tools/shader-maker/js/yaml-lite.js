// Shader maker, a small YAML reader for config.yaml.
// It reads the part of YAML the config uses and gives the same values as the
// suit gets from PyYAML (YAML 1.1). Anything else is refused with a YamlError
// that carries the line. It never guesses.
//
//   SM.yaml.parse(text)     -> value (maps are plain objects, lists are arrays)
//   SM.yaml.YamlError       message, line (1 based)
//   SM.yaml.compose(text)   -> the same document as a tree of nodes that know
//                              where they sit in the text, or null when empty
//   SM.yaml.value(node)     -> the value of a node
//   SM.yaml.scalar(word)    -> {tag, value}, what an unquoted word means
//
// Nodes:
//   scalar  { kind: 'scalar', style: 'plain' | 'single' | 'double' | 'empty',
//             tag: 'str' | 'int' | 'float' | 'bool' | 'null', value, text }
//   map     { kind: 'map', flow, pairs: [ { name, key: node, value: node, colon } ] }
//   seq     { kind: 'seq', flow, items: [ node ] }
// Every node has start and end (offsets in the text), line and endLine
// (1 based) and col (0 based). A pair's name is its key as a string, colon is
// the offset of its ':' (or -1 when it has none). flow is true for {} and [].
// A key that is not text gets the name JavaScript would give it: 1, true, null.
(function (root) {
    'use strict';

    if (typeof module !== 'undefined' && module.exports && typeof require === 'function' &&
            !(root.SM && root.SM.strings)) {
        require('./core.js');
    }
    var SM = root.SM = root.SM || {};

    SM.strings.add('en', {
        'yaml.char': 'There is a character here that a config file can\'t hold.',
        'yaml.lineEnd': 'This text uses line endings the tool can\'t read. Save it with normal line endings.',
        'yaml.tab': 'There is a tab here. Use spaces instead.',
        'yaml.anchor': 'Anchors and aliases (& and *) are not supported.',
        'yaml.tag': 'Tags (!) are not supported.',
        'yaml.textBlock': 'Text blocks (| and >) are not supported. Put the text in quotes on one line.',
        'yaml.directive': 'Lines that start with % are not supported.',
        'yaml.documents': 'Only one document is supported. There is a second "---" or something after the end.',
        'yaml.questionKey': 'Names that start with "?" are not supported.',
        'yaml.merge': 'Merge keys (<<) are not supported.',
        'yaml.equals': 'A lone "=" is not supported. Put it in quotes.',
        'yaml.date': 'This looks like a date. Put it in quotes to keep it as text.',
        'yaml.duplicate': 'The name "{key}" is there twice in the same place.',
        'yaml.keyKind': 'The name before a ":" must be plain text, not a list or a group.',
        'yaml.noColon': 'This line needs a ":" after its name.',
        'yaml.strayColon': 'There is a ":" here with nothing it can belong to. Check the spaces at the start of the line.',
        'yaml.strayDash': 'A list item ("- ") can\'t start here.',
        'yaml.indent': 'The spaces at the start of this line don\'t line up with the lines above.',
        'yaml.noValue': 'A value is missing or misplaced here.',
        'yaml.flowSep': 'A "," or a closing bracket is missing.',
        'yaml.unclosed': 'A bracket is opened and never closed.',
        'yaml.strayClose': 'There is a closing bracket here with no opening one.',
        'yaml.strayComma': 'There is a "," here outside of brackets.',
        'yaml.quote': 'A quote is opened and never closed.',
        'yaml.escape': 'The code "\\{char}" is not known inside double quotes.',
        'yaml.hex': 'The code "\\{char}" needs {count} hex digits after it.',
        'yaml.markInQuote': 'There is a "---" or "..." line inside quoted text.',
        'yaml.start': 'A value can\'t start with "{char}". Put it in quotes.',
        'yaml.number': 'This number can\'t be read.',
        'yaml.deep': 'This is nested too deep.'
    });

    // code is the short name of the problem (the part after "yaml." in the
    // strings above), handy for tests and for callers that want to react to it
    class YamlError extends Error {
        constructor(message, line, code) {
            super(message);
            this.name = 'YamlError';
            this.line = line;
            this.code = code;
        }
    }

    // ---- what an unquoted word means (the YAML 1.1 rules PyYAML follows)
    var RE_BOOL = /^(?:yes|Yes|YES|no|No|NO|true|True|TRUE|false|False|FALSE|on|On|ON|off|Off|OFF)$/;
    var RE_FLOAT = new RegExp('^(?:[-+]?[0-9][0-9_]*\\.[0-9_]*(?:[eE][-+][0-9]+)?' +
        '|\\.[0-9][0-9_]*(?:[eE][-+][0-9]+)?' +
        '|[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\\.[0-9_]*' +
        '|[-+]?\\.(?:inf|Inf|INF)' +
        '|\\.(?:nan|NaN|NAN))$');
    var RE_INT = new RegExp('^(?:[-+]?0b[0-1_]+' +
        '|[-+]?0[0-7_]+' +
        '|[-+]?(?:0|[1-9][0-9_]*)' +
        '|[-+]?0x[0-9a-fA-F_]+' +
        '|[-+]?[1-9][0-9_]*(?::[0-5]?[0-9])+)$');
    var RE_NULL = /^(?:~|null|Null|NULL)$/;
    var RE_DATE = new RegExp('^(?:[0-9]{4}-[0-9]{2}-[0-9]{2}' +
        '|[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}(?:[Tt]|[ \\t]+)[0-9]{1,2}:[0-9]{2}:[0-9]{2}(?:\\.[0-9]*)?' +
        '(?:[ \\t]*(?:Z|[-+][0-9]{1,2}(?::[0-9]{2})?))?)$');

    // base 60 numbers like 1:30, added up from the right like PyYAML does
    function base60(parts) {
        var total = 0, base = 1;
        for (var i = parts.length - 1; i >= 0; i--) {
            total += Number(parts[i]) * base;
            base *= 60;
        }
        return total;
    }

    function readInt(word) {
        var v = word.replace(/_/g, ''), sign = v.charAt(0) === '-' ? -1 : 1, n;
        if (v.charAt(0) === '-' || v.charAt(0) === '+') { v = v.slice(1); }
        if (v === '0') {
            n = 0;
        } else if (v.slice(0, 2) === '0b') {
            n = v.length > 2 ? parseInt(v.slice(2), 2) : NaN;
        } else if (v.slice(0, 2) === '0x') {
            n = v.length > 2 ? parseInt(v.slice(2), 16) : NaN;
        } else if (v.charAt(0) === '0') {
            n = parseInt(v, 8);
        } else if (v.indexOf(':') >= 0) {
            n = base60(v.split(':'));
        } else {
            n = Number(v);
        }
        return n === 0 ? 0 : sign * n;
    }

    function readFloat(word) {
        var v = word.replace(/_/g, '').toLowerCase(), sign = v.charAt(0) === '-' ? -1 : 1;
        if (v.charAt(0) === '-' || v.charAt(0) === '+') { v = v.slice(1); }
        if (v === '.inf') { return sign * Infinity; }
        if (v === '.nan') { return NaN; }
        if (v.indexOf(':') >= 0) { return sign * base60(v.split(':')); }
        return sign * Number(v);
    }

    // tag is 'str', 'int', 'float', 'bool' or 'null', or one of the kinds this
    // reader refuses: 'date', 'merge', 'equals' (value is then undefined)
    function scalar(word) {
        word = String(word);
        if (word === '') { return { tag: 'null', value: null }; }
        var c = word.charAt(0);
        if ('yYnNtTfFoO'.indexOf(c) >= 0 && RE_BOOL.test(word)) {
            var low = word.toLowerCase();
            return { tag: 'bool', value: low === 'yes' || low === 'true' || low === 'on' };
        }
        if ('-+0123456789.'.indexOf(c) >= 0) {
            if (RE_FLOAT.test(word)) { return { tag: 'float', value: readFloat(word) }; }
            if (RE_INT.test(word)) { return { tag: 'int', value: readInt(word) }; }
            if (RE_DATE.test(word)) { return { tag: 'date', value: undefined }; }
        }
        if (word === '<<') { return { tag: 'merge', value: undefined }; }
        if (RE_NULL.test(word)) { return { tag: 'null', value: null }; }
        if (word === '=') { return { tag: 'equals', value: undefined }; }
        return { tag: 'str', value: word };
    }

    // ---- characters the reader refuses before it starts
    var BAD_CHAR = /[^\x09\x0A\x0D\x20-\x7E\x85\xA0-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
    var ODD_BREAK = /\r(?!\n)|[\x85\u2028\u2029]/;

    function lineOfOffset(text, offset) {
        var n = 1;
        for (var i = text.indexOf('\n'); i >= 0 && i < offset; i = text.indexOf('\n', i + 1)) { n++; }
        return n;
    }

    function checkText(text) {
        var m = BAD_CHAR.exec(text);
        if (m) { throw new YamlError(SM.t('yaml.char'), lineOfOffset(text, m.index), 'char'); }
        m = ODD_BREAK.exec(text);
        if (m) { throw new YamlError(SM.t('yaml.lineEnd'), lineOfOffset(text, m.index), 'lineEnd'); }
    }

    var ESCAPES = {
        '0': '\0', 'a': '\x07', 'b': '\b', 't': '\t', '\t': '\t', 'n': '\n', 'v': '\x0B', 'f': '\f',
        'r': '\r', 'e': '\x1B', ' ': ' ', '"': '"', '\\': '\\', '/': '/', 'N': '\x85', '_': '\xA0',
        'L': '\u2028', 'P': '\u2029'
    };
    var ESCAPE_DIGITS = { 'x': 2, 'u': 4, 'U': 8 };
    var NOT_PLAIN_START = '-?:,[]{}#&*!|>\'"%@`';
    var MAX_DEPTH = 100;

    // ---- text to tree
    // Two steps in one pass: cut the text into tokens, then read the tokens.
    // The token rules (a name is found when its ':' shows up, blocks open and
    // close with the indentation) are the usual ones for YAML 1.1.
    function compose(source) {
        var text = String(source);
        checkText(text);

        var len = text.length;
        var pos = 0, line = 0, lineStart = 0;
        if (len > 0 && text.charCodeAt(0) === 0xFEFF) { pos = 1; lineStart = 1; }

        var flowLevel = 0;          // how many [ or { are open
        var indent = -1;            // column of the block we are in
        var indents = [];
        var allowKey = true;        // may a name start at this spot
        var keys = [];              // a word that may turn out to be a name, one slot per flow level
        var tokens = [];            // every token so far, the reader walks it with `taken`
        var taken = 0;
        var done = false;

        function fail(code, atLine, vars) {
            throw new YamlError(SM.t('yaml.' + code, vars), atLine + 1, code);
        }

        function blankAt(i) {
            if (i >= len) { return true; }
            var c = text.charAt(i);
            return c === ' ' || c === '\t' || c === '\n' || c === '\r';
        }

        function breakAt(i) {
            if (i >= len) { return false; }
            var c = text.charAt(i);
            return c === '\n' || c === '\r';
        }

        function eatBreak() {
            if (pos >= len) { return false; }
            var c = text.charAt(pos);
            if (c === '\n') { pos += 1; } else if (c === '\r') { pos += 2; } else { return false; }
            line += 1;
            lineStart = pos;
            return true;
        }

        // "---" or "..." at the start of a line, on its own or followed by a space
        function docMarkAt(i) {
            return (text.startsWith('---', i) || text.startsWith('...', i)) && blankAt(i + 3);
        }

        function add(type, start, end) {
            tokens.push({ t: type, s: start, e: end, line: line, col: start - lineStart, endLine: line });
        }

        // ---- names
        function removeKey() {
            var key = keys[flowLevel];
            if (key) {
                if (key.required) { fail('noColon', key.line); }
                keys[flowLevel] = undefined;
            }
        }

        function saveKey() {
            var required = !flowLevel && indent === pos - lineStart;
            if (allowKey) {
                removeKey();
                keys[flowLevel] = { index: tokens.length, required: required, pos: pos, line: line, col: pos - lineStart };
            }
        }

        // a name sits on one line and is at most 1024 characters long
        function tooFar(from) {
            if (pos - from <= 1024) { return false; }
            var pairs = 0;
            for (var i = from; i < pos; i++) {
                var c = text.charCodeAt(i);
                if (c >= 0xD800 && c <= 0xDBFF) { pairs++; }
            }
            return pos - from - pairs > 1024;
        }

        function dropStaleKeys() {
            for (var level = 0; level < keys.length; level++) {
                var key = keys[level];
                if (key && (key.line !== line || tooFar(key.pos))) {
                    if (key.required) { fail('noColon', key.line); }
                    keys[level] = undefined;
                }
            }
        }

        function firstKeyIndex() {
            var min = -1;
            for (var level = 0; level < keys.length; level++) {
                var key = keys[level];
                if (key && (min < 0 || key.index < min)) { min = key.index; }
            }
            return min;
        }

        // ---- blocks
        function unwind(col) {
            if (flowLevel) { return; }
            while (indent > col) {
                indent = indents.pop();
                add('block-end', pos, pos);
            }
        }

        function addIndent(col) {
            if (indent < col) {
                indents.push(indent);
                indent = col;
                return true;
            }
            return false;
        }

        // ---- one token at a time
        function skipToToken() {
            for (;;) {
                while (pos < len && text.charAt(pos) === ' ') { pos++; }
                if (pos < len && text.charAt(pos) === '#') {
                    while (pos < len && !breakAt(pos)) { pos++; }
                }
                if (!eatBreak()) { return; }
                if (!flowLevel) { allowKey = true; }
            }
        }

        function fetchEnd() {
            unwind(-1);
            removeKey();
            allowKey = false;
            keys = [];
            add('stream-end', pos, pos);
            done = true;
        }

        function fetchDocMark(type) {
            unwind(-1);
            removeKey();
            allowKey = false;
            add(type, pos, pos + 3);
            pos += 3;
        }

        function fetchOpen(type) {
            saveKey();
            flowLevel += 1;
            allowKey = true;
            add(type, pos, pos + 1);
            pos += 1;
        }

        function fetchClose(type) {
            if (!flowLevel) { fail('strayClose', line); }
            removeKey();
            flowLevel -= 1;
            allowKey = false;
            add(type, pos, pos + 1);
            pos += 1;
        }

        function fetchComma() {
            if (!flowLevel) { fail('strayComma', line); }
            allowKey = true;
            removeKey();
            add('flow-entry', pos, pos + 1);
            pos += 1;
        }

        function fetchDash() {
            if (flowLevel || !allowKey) { fail('strayDash', line); }
            if (addIndent(pos - lineStart)) { add('block-seq-start', pos, pos); }
            allowKey = true;
            removeKey();
            add('block-entry', pos, pos + 1);
            pos += 1;
        }

        function fetchColon() {
            var key = keys[flowLevel];
            if (!key) { fail('strayColon', line); }
            keys[flowLevel] = undefined;
            var keyToken = { t: 'key', s: key.pos, e: key.pos, line: key.line, col: key.col, endLine: key.line };
            if (!flowLevel && addIndent(key.col)) {
                tokens.splice(key.index, 0,
                    { t: 'block-map-start', s: key.pos, e: key.pos, line: key.line, col: key.col, endLine: key.line },
                    keyToken);
            } else {
                tokens.splice(key.index, 0, keyToken);
            }
            allowKey = false;
            add('value', pos, pos + 1);
            pos += 1;
        }

        // the gap after a piece of an unquoted word: spaces, or a line end that folds
        function plainGap() {
            var n = pos;
            while (n < len && text.charAt(n) === ' ') { n++; }
            var spaces = text.slice(pos, n);
            pos = n;
            if (!breakAt(pos)) { return spaces; }
            eatBreak();
            allowKey = true;
            if (docMarkAt(pos)) { return null; }
            var more = '';
            for (;;) {
                if (pos < len && text.charAt(pos) === ' ') {
                    pos++;
                } else if (breakAt(pos)) {
                    eatBreak();
                    more += '\n';
                    if (docMarkAt(pos)) { return null; }
                } else {
                    break;
                }
            }
            return more || ' ';
        }

        function scanPlain() {
            var start = pos, startLine = line, startCol = pos - lineStart;
            var need = indent + 1;
            var value = '', gap = '', end = pos, endLine = line;
            for (;;) {
                if (pos < len && text.charAt(pos) === '#') { break; }
                var n = pos;
                for (;;) {
                    if (n >= len) { break; }
                    var c = text.charAt(n);
                    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { break; }
                    if (c === ':') {
                        if (blankAt(n + 1)) { break; }
                        if (flowLevel && ',[]{}'.indexOf(text.charAt(n + 1)) >= 0) { break; }
                    } else if (flowLevel && ',?[]{}'.indexOf(c) >= 0) {
                        break;
                    }
                    n++;
                }
                if (n === pos) { break; }
                allowKey = false;
                value += gap + text.slice(pos, n);
                pos = n;
                end = pos;
                endLine = line;
                gap = plainGap();
                if (!gap || (pos < len && text.charAt(pos) === '#') || (!flowLevel && pos - lineStart < need)) { break; }
            }
            return { t: 'scalar', s: start, e: end, line: startLine, col: startCol, endLine: endLine,
                v: value, plain: true, style: 'plain' };
        }

        // line ends inside quotes, after the first one
        function quotedBreaks(startLine) {
            var out = '';
            for (;;) {
                if (docMarkAt(pos)) { fail('markInQuote', line); }
                while (pos < len && (text.charAt(pos) === ' ' || text.charAt(pos) === '\t')) { pos++; }
                if (!eatBreak()) { return out; }
                out += '\n';
            }
        }

        function scanQuoted() {
            var quote = text.charAt(pos), isDouble = quote === '"';
            var start = pos, startLine = line, startCol = pos - lineStart;
            var out = '';
            pos += 1;
            for (;;) {
                var n = pos;
                while (n < len) {
                    var c = text.charAt(n);
                    if (c === '\'' || c === '"' || c === '\\' || c === ' ' || c === '\t' || c === '\n' || c === '\r') { break; }
                    n++;
                }
                if (n > pos) { out += text.slice(pos, n); pos = n; }
                if (pos >= len) { fail('quote', startLine); }
                var ch = text.charAt(pos);
                if (ch === quote) {
                    if (!isDouble && text.charAt(pos + 1) === '\'') { out += '\''; pos += 2; continue; }
                    pos += 1;
                    break;
                }
                if (ch === '\'' || ch === '"') { out += ch; pos += 1; continue; }
                if (ch === '\\') {
                    if (!isDouble) { out += ch; pos += 1; continue; }
                    pos += 1;
                    var e = pos < len ? text.charAt(pos) : '';
                    if (e !== '' && Object.prototype.hasOwnProperty.call(ESCAPES, e)) {
                        out += ESCAPES[e];
                        pos += 1;
                    } else if (e !== '' && Object.prototype.hasOwnProperty.call(ESCAPE_DIGITS, e)) {
                        var count = ESCAPE_DIGITS[e];
                        var digits = text.substr(pos + 1, count);
                        if (digits.length !== count || !/^[0-9A-Fa-f]+$/.test(digits)) { fail('hex', line, { char: e, count: count }); }
                        var code = parseInt(digits, 16);
                        if (code > 0x10FFFF) { fail('hex', line, { char: e, count: count }); }
                        out += String.fromCodePoint(code);
                        pos += 1 + count;
                    } else if (breakAt(pos)) {
                        eatBreak();
                        out += quotedBreaks(startLine);
                    } else {
                        fail('escape', line, { char: e });
                    }
                    continue;
                }
                // spaces, tabs or a line end
                var m = pos;
                while (m < len && (text.charAt(m) === ' ' || text.charAt(m) === '\t')) { m++; }
                var spaces = text.slice(pos, m);
                pos = m;
                if (pos >= len) { fail('quote', startLine); }
                if (breakAt(pos)) {
                    eatBreak();
                    out += quotedBreaks(startLine) || ' ';
                } else {
                    out += spaces;
                }
            }
            return { t: 'scalar', s: start, e: pos, line: startLine, col: startCol, endLine: line,
                v: out, plain: false, style: isDouble ? 'double' : 'single' };
        }

        function fetchMore() {
            skipToToken();
            dropStaleKeys();
            unwind(pos - lineStart);
            if (pos >= len) { fetchEnd(); return; }
            var c = text.charAt(pos);
            if (pos === lineStart) {
                if (c === '%') { fail('directive', line); }
                if ((c === '-' || c === '.') && docMarkAt(pos)) {
                    fetchDocMark(c === '-' ? 'doc-start' : 'doc-end');
                    return;
                }
            }
            switch (c) {
                case '[': fetchOpen('flow-seq-start'); return;
                case '{': fetchOpen('flow-map-start'); return;
                case ']': fetchClose('flow-seq-end'); return;
                case '}': fetchClose('flow-map-end'); return;
                case ',': fetchComma(); return;
                case '-': if (blankAt(pos + 1)) { fetchDash(); return; } break;
                case '?': if (flowLevel || blankAt(pos + 1)) { fail('questionKey', line); } break;
                case ':': if (flowLevel || blankAt(pos + 1)) { fetchColon(); return; } break;
                case '*': case '&': fail('anchor', line); break;
                case '!': fail('tag', line); break;
                case '|': case '>': if (!flowLevel) { fail('textBlock', line); } break;
                case '\t': fail('tab', line); break;
                case '\'': case '"':
                    saveKey();
                    allowKey = false;
                    tokens.push(scanQuoted());
                    return;
            }
            if (NOT_PLAIN_START.indexOf(c) < 0 ||
                    (!blankAt(pos + 1) && (c === '-' || (!flowLevel && (c === '?' || c === ':'))))) {
                saveKey();
                allowKey = false;
                tokens.push(scanPlain());
                return;
            }
            fail('start', line, { char: c });
        }

        function peek() {
            for (;;) {
                if (!done) {
                    if (taken >= tokens.length) { fetchMore(); continue; }
                    dropStaleKeys();
                    if (firstKeyIndex() === taken) { fetchMore(); continue; }
                }
                return tokens[taken];
            }
        }

        function next() {
            var token = peek();
            taken += 1;
            return token;
        }

        // ---- tokens to nodes
        var depth = 0;

        function scalarNode(token) {
            var meaning = token.plain ? scalar(token.v) : { tag: 'str', value: token.v };
            if (meaning.tag === 'date') { fail('date', token.line); }
            if (meaning.tag === 'merge') { fail('merge', token.line); }
            if (meaning.tag === 'equals') { fail('equals', token.line); }
            if (meaning.tag === 'int' && !isFinite(meaning.value)) { fail('number', token.line); }
            return { kind: 'scalar', style: token.style, tag: meaning.tag, value: meaning.value, text: token.v,
                start: token.s, end: token.e, line: token.line + 1, col: token.col, endLine: token.endLine + 1 };
        }

        // a value that is not written at all, it sits right after the token before it
        function emptyNode(after) {
            return { kind: 'scalar', style: 'empty', tag: 'null', value: null, text: '',
                start: after.e, end: after.e, line: after.endLine + 1, col: after.col + (after.e - after.s),
                endLine: after.endLine + 1 };
        }

        function addPair(map, keyNode, valueNode, colon, seen) {
            if (keyNode.kind !== 'scalar') { fail('keyKind', keyNode.line - 1); }
            var name, same;
            if (keyNode.tag === 'str') {
                name = keyNode.value;
                same = 's:' + name;
            } else if (keyNode.tag === 'null') {
                name = 'null';
                same = 'null';
            } else if (keyNode.tag === 'bool') {
                name = keyNode.value ? 'true' : 'false';
                same = 'n:' + (keyNode.value ? 1 : 0);
            } else {
                name = String(keyNode.value);
                same = 'n:' + name;
            }
            // two names clash when they give the same property here, or the same key for Python
            if (seen['k:' + name] || seen[same]) { fail('duplicate', keyNode.line - 1, { key: name }); }
            seen['k:' + name] = true;
            seen[same] = true;
            map.pairs.push({ name: name, key: keyNode, value: valueNode, colon: colon });
            var last = valueNode.end > valueNode.start || colon < 0 ? valueNode : null;
            map.end = last ? Math.max(last.end, keyNode.end) : colon + 1;
            map.endLine = Math.max(keyNode.endLine, valueNode.endLine);
        }

        function expect(token, type, code) {
            if (token.t !== type) { fail(code, token.line); }
        }

        function parseBlockSeq() {
            var first = next();
            var node = { kind: 'seq', flow: false, items: [], start: first.s, end: first.s,
                line: first.line + 1, col: first.col, endLine: first.line + 1 };
            for (;;) {
                var token = peek();
                if (token.t !== 'block-entry') { break; }
                next();
                var after = peek();
                var item = after.t === 'block-entry' || after.t === 'block-end' ? emptyNode(token) : parseBlockNode(false);
                node.items.push(item);
                node.end = Math.max(item.end, token.e);
                node.endLine = item.endLine;
            }
            var closing = next();
            if (closing.t !== 'block-end') { fail(closing.t === 'stream-end' ? 'noValue' : 'indent', closing.line); }
            return node;
        }

        // list items that sit at the same column as the name they belong to
        function parseLooseSeq() {
            var first = peek();
            var node = { kind: 'seq', flow: false, items: [], start: first.s, end: first.s,
                line: first.line + 1, col: first.col, endLine: first.line + 1 };
            for (;;) {
                var token = peek();
                if (token.t !== 'block-entry') { break; }
                next();
                var after = peek();
                var empty = after.t === 'block-entry' || after.t === 'key' || after.t === 'value' || after.t === 'block-end';
                var item = empty ? emptyNode(token) : parseBlockNode(false);
                node.items.push(item);
                node.end = Math.max(item.end, token.e);
                node.endLine = item.endLine;
            }
            return node;
        }

        function parseBlockMap() {
            var first = next();
            var node = { kind: 'map', flow: false, pairs: [], start: first.s, end: first.s,
                line: first.line + 1, col: first.col, endLine: first.line + 1 };
            var seen = {};
            for (;;) {
                var token = next();
                if (token.t === 'block-end') { break; }
                if (token.t !== 'key') { fail(token.t === 'stream-end' ? 'noValue' : 'indent', token.line); }
                var keyNode = parseBlockNode(true);
                var colon = next();
                expect(colon, 'value', 'noColon');
                var after = peek();
                var empty = after.t === 'key' || after.t === 'value' || after.t === 'block-end';
                var valueNode = empty ? emptyNode(colon) : parseBlockNode(true);
                addPair(node, keyNode, valueNode, colon.s, seen);
            }
            return node;
        }

        function parseFlowSeq() {
            var open = next();
            var node = { kind: 'seq', flow: true, items: [], start: open.s, end: open.e,
                line: open.line + 1, col: open.col, endLine: open.line + 1 };
            var first = true;
            for (;;) {
                var token = peek();
                if (token.t === 'flow-seq-end') { break; }
                if (!first) {
                    if (token.t !== 'flow-entry') { fail(token.t === 'stream-end' ? 'unclosed' : 'flowSep', token.line); }
                    next();
                    token = peek();
                    if (token.t === 'flow-seq-end') { break; }
                }
                first = false;
                if (token.t === 'key') {
                    // "a: 1" inside a list is a group with that one pair
                    next();
                    var keyNode = parseFlowNode();
                    var colon = next();
                    expect(colon, 'value', 'noColon');
                    var after = peek();
                    var valueNode = after.t === 'flow-entry' || after.t === 'flow-seq-end' ? emptyNode(colon) : parseFlowNode();
                    var single = { kind: 'map', flow: true, pairs: [], start: keyNode.start, end: keyNode.end,
                        line: keyNode.line, col: keyNode.col, endLine: keyNode.endLine };
                    addPair(single, keyNode, valueNode, colon.s, {});
                    node.items.push(single);
                } else {
                    node.items.push(parseFlowNode());
                }
            }
            var close = next();
            node.end = close.e;
            node.endLine = close.line + 1;
            return node;
        }

        function parseFlowMap() {
            var open = next();
            var node = { kind: 'map', flow: true, pairs: [], start: open.s, end: open.e,
                line: open.line + 1, col: open.col, endLine: open.line + 1 };
            var seen = {};
            var first = true;
            for (;;) {
                var token = peek();
                if (token.t === 'flow-map-end') { break; }
                if (!first) {
                    if (token.t !== 'flow-entry') { fail(token.t === 'stream-end' ? 'unclosed' : 'flowSep', token.line); }
                    next();
                    token = peek();
                    if (token.t === 'flow-map-end') { break; }
                }
                first = false;
                if (token.t === 'key') {
                    next();
                    var keyNode = parseFlowNode();
                    var colon = next();
                    expect(colon, 'value', 'noColon');
                    var after = peek();
                    var valueNode = after.t === 'flow-entry' || after.t === 'flow-map-end' ? emptyNode(colon) : parseFlowNode();
                    addPair(node, keyNode, valueNode, colon.s, seen);
                } else {
                    // a name with no ":" has no value, the empty value sits right after the name
                    var lone = parseFlowNode();
                    var from = text.lastIndexOf('\n', lone.end - 1) + 1;
                    if (from === 0 && text.charCodeAt(0) === 0xFEFF) { from = 1; }
                    addPair(node, lone, emptyNode({ s: lone.end, e: lone.end, col: lone.end - from, endLine: lone.endLine - 1 }), -1, seen);
                }
            }
            var close = next();
            node.end = close.e;
            node.endLine = close.line + 1;
            return node;
        }

        function parseFlowNode() {
            var token = peek();
            if (token.t === 'scalar') { next(); return scalarNode(token); }
            depth += 1;
            if (depth > MAX_DEPTH) { fail('deep', token.line); }
            var node;
            if (token.t === 'flow-seq-start') {
                node = parseFlowSeq();
            } else if (token.t === 'flow-map-start') {
                node = parseFlowMap();
            } else {
                fail(token.t === 'stream-end' ? 'unclosed' : (token.t.slice(0, 3) === 'doc' ? 'documents' : 'noValue'), token.line);
            }
            depth -= 1;
            return node;
        }

        function parseBlockNode(looseSeq) {
            var token = peek();
            if (token.t === 'scalar') { next(); return scalarNode(token); }
            depth += 1;
            if (depth > MAX_DEPTH) { fail('deep', token.line); }
            var node;
            if (looseSeq && token.t === 'block-entry') {
                node = parseLooseSeq();
            } else if (token.t === 'flow-seq-start') {
                node = parseFlowSeq();
            } else if (token.t === 'flow-map-start') {
                node = parseFlowMap();
            } else if (token.t === 'block-seq-start') {
                node = parseBlockSeq();
            } else if (token.t === 'block-map-start') {
                node = parseBlockMap();
            } else {
                fail(token.t.slice(0, 3) === 'doc' ? 'documents' : 'noValue', token.line);
            }
            depth -= 1;
            return node;
        }

        // ---- the document
        var rootNode = null;
        var head = peek();
        var explicit = false;
        if (head.t === 'doc-start') {
            next();
            explicit = true;
            head = peek();
        }
        if (head.t === 'doc-end') {
            if (!explicit) { fail('noValue', head.line); }
        } else if (head.t !== 'stream-end') {
            rootNode = parseBlockNode(false);
        }
        while (peek().t === 'doc-end') { next(); }
        var tail = peek();
        if (tail.t !== 'stream-end') { fail('documents', tail.line); }
        return rootNode;
    }

    function value(node) {
        if (!node) { return null; }
        if (node.kind === 'scalar') { return node.value; }
        if (node.kind === 'seq') { return node.items.map(value); }
        var out = {};
        for (var i = 0; i < node.pairs.length; i++) {
            // defineProperty so that a name like __proto__ stays an ordinary entry
            Object.defineProperty(out, node.pairs[i].name, {
                value: value(node.pairs[i].value), enumerable: true, writable: true, configurable: true
            });
        }
        return out;
    }

    function parse(text) {
        return value(compose(text));
    }

    SM.yaml = {
        parse: parse,
        compose: compose,
        value: value,
        scalar: scalar,
        YamlError: YamlError
    };

    if (typeof module !== 'undefined' && module.exports) { module.exports = SM.yaml; }
})(typeof window !== 'undefined' ? window : globalThis);
