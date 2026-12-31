// Shader maker, the code editor (SM.editor). No outside library, it only needs core.js.
//
// How it is built: one scroller holds a gutter and a body. In the body a <pre>
// shows the coloured text and a see-through <textarea> lies exactly on top of
// it, with the same font, line height, padding and tab size, and no wrapping.
// The caret and the selection are the textarea's own. Both layers live in the
// same scroller, so they can never drift apart. The textarea is as big as its
// text and never scrolls by itself.
//
// Colours come from CSS variables with fallbacks for a dark page:
//   --sm-bg, --sm-panel, --sm-text, --sm-dim, --sm-accent, --sm-error, --sm-warning
// and when the page has them --sm-info (else the accent), --sm-line, --sm-mono, --sm-font.
// Only for this editor:
//   --sm-ed-font, --sm-ed-size, --sm-ed-lh (a length, not a bare number), --sm-ed-pad,
//   --sm-ed-select (else the accent, thinned), --sm-ed-number, --sm-ed-keyword,
//   --sm-ed-type, --sm-ed-fn, --sm-ed-engine, --sm-ed-preproc, --sm-ed-layer
// The words are never bold or slanted, so both layers keep the same letter widths.
//
// The editor fills its parent. Give the parent a height (or make it a flex
// column), else the editor is as tall as its text and the page scrolls instead.
(function (root) {
    'use strict';

    if (!root.SM && typeof require === 'function') {
        try { require('./core.js'); } catch (e) { /* in a page core.js comes from its own script tag */ }
    }
    var SM = root.SM = root.SM || {};

    SM.strings.add('en', {
        'editor.label': 'code',
        'editor.keys': 'Tab moves the line to the right. To leave the code box, press Escape and then Tab.',
        'editor.markLine': 'line {line}: {message}'
    });

    var STYLE_ID = 'sm-ed-style';
    var INDENT = '    ';
    var MARGIN = 40;         // lines coloured above and below what is on screen
    var BUDGET = 500;        // most lines coloured in one frame
    var FIRST_ROWS = 200;    // lines coloured while the editor has no size yet
    var LONG_LINE = 5000;    // a longer line stays plain
    var QUICK = 64;          // up to this many changed lines are coloured at once, without waiting for a frame
    var CHUNK = 500;         // line numbers per block of the gutter
    var LEVELS = { info: 1, warning: 2, error: 3 };

    // ---- style, injected once per document and before the page's own sheets
    var FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", "DejaVu Sans Mono", monospace';
    var CSS = [
        '.sm-ed-root { position: relative; z-index: 0; display: flex; flex-direction: column; flex: 1 1 auto;',
        '  box-sizing: border-box; height: 100%; min-width: 0; min-height: 0; overflow: hidden;',
        '  background: var(--sm-bg, #14161b); color: var(--sm-text, #e7e9ee);',
        '  font-family: var(--sm-ed-font, var(--sm-mono, ' + FONT + '));',
        '  font-size: var(--sm-ed-size, 13px); line-height: var(--sm-ed-lh, 20px);',
        '  font-style: normal; font-weight: 400; font-stretch: normal; font-variant: normal;',
        '  font-variant-ligatures: none; font-kerning: none; font-feature-settings: normal;',
        '  letter-spacing: 0; word-spacing: 0; text-transform: none; text-indent: 0; text-align: left;',
        '  text-shadow: none; direction: ltr; -moz-tab-size: 4; tab-size: 4;',
        '  -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }',
        '.sm-ed-root:focus-within::after { content: ""; position: absolute; top: 0; right: 0; bottom: 0; left: 0;',
        '  z-index: 3; border: 1px solid var(--sm-accent, #5aa9ff); pointer-events: none; }',
        '.sm-ed-scroll { display: flex; flex-direction: column; flex: 1 1 auto; min-width: 0; min-height: 0;',
        '  overflow: auto; overflow-anchor: none; }',
        '.sm-ed-sizer { position: relative; display: flex; flex: 1 0 auto; align-self: flex-start;',
        '  box-sizing: border-box; min-width: 100%; width: -webkit-max-content; width: -moz-max-content;',
        '  width: max-content; }',
        '.sm-ed-body { position: relative; flex: 1 0 auto; }',
        '.sm-ed-mirror, .sm-ed-input { box-sizing: border-box; margin: 0; border: 0; border-radius: 0;',
        '  box-shadow: none; max-width: none; max-height: none; font: inherit; font-kerning: inherit;',
        '  font-variant-ligatures: inherit; font-feature-settings: inherit; letter-spacing: inherit;',
        '  word-spacing: inherit; text-transform: inherit; text-indent: inherit; text-align: inherit;',
        '  text-rendering: inherit; -moz-tab-size: inherit; tab-size: inherit; white-space: pre;',
        '  overflow-wrap: normal; word-wrap: normal; word-break: normal; }',
        '.sm-ed-mirror { display: block; min-width: 0; min-height: 0; overflow: visible; background: transparent;',
        '  color: inherit; padding: var(--sm-ed-pad, 8px) 0 calc(var(--sm-ed-lh, 20px) * 2) 0;',
        '  pointer-events: none; -webkit-user-select: none; user-select: none; }',
        '.sm-ed-line { display: block; min-height: var(--sm-ed-lh, 20px); padding: 0 3em 0 var(--sm-ed-pad, 8px); }',
        '.sm-ed-input { position: absolute; top: 0; left: 0; z-index: 1; display: block; width: 100%;',
        '  height: 100%; min-width: 0; min-height: 0; padding: var(--sm-ed-pad, 8px) 0 0 var(--sm-ed-pad, 8px);',
        '  outline: 0; resize: none; overflow: hidden; transition: none; -webkit-appearance: none;',
        '  appearance: none; background: transparent; color: transparent;',
        '  -webkit-text-fill-color: transparent; caret-color: var(--sm-text, #e7e9ee); }',
        '.sm-ed-input::selection { background: var(--sm-ed-select, rgba(110, 160, 255, 0.34));',
        '  color: transparent; -webkit-text-fill-color: transparent; }',
        '.sm-ed-input::-moz-selection { background: var(--sm-ed-select, rgba(110, 160, 255, 0.34));',
        '  color: transparent; }',
        '@supports (background: color-mix(in srgb, red 50%, transparent)) {',
        '  .sm-ed-input::selection { background: var(--sm-ed-select,',
        '    color-mix(in srgb, var(--sm-accent, #5aa9ff) 36%, transparent)); } }',
        '@media (forced-colors: active) { .sm-ed-input { forced-color-adjust: none; caret-color: CanvasText; } }',
        '.sm-ed-gutter { position: -webkit-sticky; position: sticky; left: 0; z-index: 2; order: -1;',
        '  flex: 0 0 auto; box-sizing: border-box; padding: var(--sm-ed-pad, 8px) 0 0 0;',
        '  background: var(--sm-panel, #1c1f26); color: var(--sm-dim, #868c9c);',
        '  border-right: 1px solid var(--sm-line, rgba(128, 128, 128, 0.25)); text-align: right;',
        '  white-space: pre;',
        '  cursor: default; -webkit-user-select: none; user-select: none; }',
        '.sm-ed-nums { box-sizing: content-box; padding: 0 10px 0 20px; min-width: 3ch; }',
        '.sm-ed-marks { position: absolute; top: 0; left: 0; width: 100%; height: 0; }',
        '.sm-ed-mark { position: absolute; left: 0; width: 100%; height: var(--sm-ed-lh, 20px); }',
        '.sm-ed-mark:hover, .sm-ed-mark:focus-within, .sm-ed-mark-caret { z-index: 2; }',
        '.sm-ed-dot { position: absolute; top: 0; left: 0; width: 100%; height: 100%; margin: 0; padding: 0;',
        '  border: 0; border-radius: 0; background: transparent; color: inherit; font: inherit;',
        '  cursor: pointer; -webkit-appearance: none; appearance: none; }',
        '.sm-ed-dot::before { content: ""; position: absolute; left: 6px; top: 50%; width: 8px; height: 8px;',
        '  margin-top: -4px; border-radius: 50%; background: var(--sm-info, var(--sm-accent, #5aa9ff)); }',
        '.sm-ed-mark-error .sm-ed-dot::before { background: var(--sm-error, #ff5d6c); }',
        '.sm-ed-mark-warning .sm-ed-dot::before { background: var(--sm-warning, #ffb84d); }',
        '.sm-ed-dot:focus { outline: 2px solid var(--sm-accent, #5aa9ff); outline-offset: -2px; }',
        '.sm-ed-dot:focus:not(:focus-visible) { outline: 0; }',
        '.sm-ed-note { display: none; position: absolute; top: 100%; left: 100%; z-index: 1;',
        '  box-sizing: border-box; width: -webkit-max-content; width: -moz-max-content; width: max-content;',
        '  max-width: var(--sm-ed-note-max, 34em); margin: 1px 0 0 8px; padding: 0; overflow: hidden;',
        '  border: 1px solid var(--sm-line, rgba(128, 128, 128, 0.3)); border-radius: 4px;',
        '  background: var(--sm-panel, #1c1f26); color: var(--sm-text, #e7e9ee);',
        '  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.45);',
        '  font-family: var(--sm-ed-note-font, var(--sm-font, system-ui, -apple-system, "Segoe UI", sans-serif));',
        '  font-size: 12px; line-height: 1.4; text-align: left; white-space: pre-wrap;',
        '  overflow-wrap: break-word; overflow-wrap: anywhere; pointer-events: none; }',
        '.sm-ed-mark-error .sm-ed-note, .sm-ed-mark:hover .sm-ed-note, .sm-ed-dot:focus + .sm-ed-note,',
        '  .sm-ed-mark-caret .sm-ed-note { display: block; }',
        '.sm-ed-mark-dim .sm-ed-note { opacity: 0.16; }',
        '.sm-ed-mark-dim:hover .sm-ed-note, .sm-ed-mark-dim .sm-ed-dot:focus + .sm-ed-note { opacity: 1; }',
        '.sm-ed-note-item { padding: 3px 8px 3px 7px;',
        '  border-left: 3px solid var(--sm-info, var(--sm-accent, #5aa9ff)); }',
        '.sm-ed-note-item + .sm-ed-note-item { border-top: 1px solid var(--sm-line, rgba(128, 128, 128, 0.25)); }',
        '.sm-ed-note-error { border-left-color: var(--sm-error, #ff5d6c); }',
        '.sm-ed-note-warning { border-left-color: var(--sm-warning, #ffb84d); }',
        '.sm-ed-line-marker { background: var(--sm-ed-marker-bg, rgba(128, 128, 128, 0.13)); }',
        '.sm-ed-line-info { background: var(--sm-ed-info-bg, rgba(90, 169, 255, 0.1));',
        '  box-shadow: inset 0 -1px 0 var(--sm-info, var(--sm-accent, #5aa9ff)); }',
        '.sm-ed-line-warning { background: var(--sm-ed-warning-bg, rgba(255, 184, 77, 0.11));',
        '  box-shadow: inset 0 -1px 0 var(--sm-warning, #ffb84d); }',
        '.sm-ed-line-error { background: var(--sm-ed-error-bg, rgba(255, 93, 108, 0.13));',
        '  box-shadow: inset 0 -1px 0 var(--sm-error, #ff5d6c); }',
        '.sm-ed-comment { color: var(--sm-dim, #868c9c); }',
        '.sm-ed-marker { color: var(--sm-accent, #5aa9ff); }',
        '.sm-ed-layerline { color: var(--sm-ed-layer, #d9a2ff); }',
        '.sm-ed-number { color: var(--sm-ed-number, #9be28a); }',
        '.sm-ed-keyword { color: var(--sm-ed-keyword, #ff86b0); }',
        '.sm-ed-type { color: var(--sm-ed-type, #6fd3e8); }',
        '.sm-ed-builtinFn { color: var(--sm-ed-fn, #8fb4ff); }',
        '.sm-ed-engine { color: var(--sm-ed-engine, #ffd866); }',
        '.sm-ed-preproc { color: var(--sm-ed-preproc, #a99bff); }',
        '.sm-ed-live, .sm-ed-hint { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0;',
        '  border: 0; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; }'
    ].join('\n');

    function ensureStyle(doc) {
        if (doc.getElementById(STYLE_ID)) { return; }
        var style = doc.createElement('style');
        style.id = STYLE_ID;
        style.textContent = CSS;
        var head = doc.head || doc.documentElement;
        head.insertBefore(style, head.firstChild);
    }

    // ---- GLSL words (GLSL ES 3.00)
    var KEYWORDS = 'const uniform in out inout centroid flat smooth layout invariant highp mediump lowp ' +
        'precision struct if else for while do switch case default break continue return discard ' +
        'attribute varying';
    var TYPES = 'void float int uint bool vec2 vec3 vec4 ivec2 ivec3 ivec4 uvec2 uvec3 uvec4 bvec2 bvec3 ' +
        'bvec4 mat2 mat3 mat4 mat2x2 mat2x3 mat2x4 mat3x2 mat3x3 mat3x4 mat4x2 mat4x3 mat4x4 sampler2D ' +
        'sampler3D samplerCube sampler2DShadow samplerCubeShadow sampler2DArray sampler2DArrayShadow ' +
        'isampler2D isampler3D isamplerCube isampler2DArray usampler2D usampler3D usamplerCube ' +
        'usampler2DArray';
    var FUNCTIONS = 'radians degrees sin cos tan asin acos atan sinh cosh tanh asinh acosh atanh pow exp ' +
        'log exp2 log2 sqrt inversesqrt abs sign floor trunc round roundEven ceil fract mod modf min max ' +
        'clamp mix step smoothstep isnan isinf floatBitsToInt floatBitsToUint intBitsToFloat ' +
        'uintBitsToFloat packSnorm2x16 unpackSnorm2x16 packUnorm2x16 unpackUnorm2x16 packHalf2x16 ' +
        'unpackHalf2x16 length distance dot cross normalize faceforward reflect refract matrixCompMult ' +
        'outerProduct transpose determinant inverse lessThan lessThanEqual greaterThan greaterThanEqual ' +
        'equal notEqual any all not textureSize texture textureProj textureLod textureOffset texelFetch ' +
        'texelFetchOffset textureProjOffset textureLodOffset textureProjLod textureProjLodOffset ' +
        'textureGrad textureGradOffset textureProjGrad textureProjGradOffset dFdx dFdy fwidth';
    var ENGINE_EXTRA = ['prevFrame', 'iChannel0', 'v_fragCoord', 'fragColor'];

    var wordTable = null;

    // word -> colour class. Built on first use, so it sees SM.engine as it is then.
    function words() {
        if (wordTable) { return wordTable; }
        var table = Object.create(null);
        function put(list, cls) {
            list.forEach(function (w) { if (w) { table[w] = cls; } });
        }
        put(FUNCTIONS.split(' '), 'builtinFn');
        put(TYPES.split(' '), 'type');
        put(KEYWORDS.split(' '), 'keyword');
        put(['true', 'false'], 'number');
        var engine = SM.engine || {};
        put(Object.keys(engine.builtins || {}), 'engine');
        put(ENGINE_EXTRA.concat(engine.feedbackSampler ? [engine.feedbackSampler] : []), 'engine');
        wordTable = table;
        return table;
    }

    function isDigit(c) { return c >= 48 && c <= 57; }
    function isHex(c) { return isDigit(c) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102); }
    function isWordStart(c) { return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95; }
    function isWordPart(c) { return isWordStart(c) || isDigit(c); }
    function isBlank(c) { return c === 32 || c === 9; }

    // where the number that starts at i ends: 12, 12u, 0x1F, 1.5, .5, 1., 1e-3, 2.0f
    function numberEnd(s, i) {
        var n = s.length, j = i, k;
        if (s.charCodeAt(j) === 48 && (s.charCodeAt(j + 1) | 32) === 120) {
            k = j + 2;
            while (k < n && isHex(s.charCodeAt(k))) { k++; }
            if (k > j + 2) { return (s.charCodeAt(k) | 32) === 117 ? k + 1 : k; }
        }
        while (j < n && isDigit(s.charCodeAt(j))) { j++; }
        if (s.charCodeAt(j) === 46) {
            j++;
            while (j < n && isDigit(s.charCodeAt(j))) { j++; }
        }
        if ((s.charCodeAt(j) | 32) === 101) {
            k = j + 1;
            if (s.charCodeAt(k) === 43 || s.charCodeAt(k) === 45) { k++; }
            if (isDigit(s.charCodeAt(k))) {
                while (k < n && isDigit(s.charCodeAt(k))) { k++; }
                j = k;
            }
        }
        var suffix = s.charCodeAt(j) | 32;
        return (suffix === 102 || suffix === 117) ? j + 1 : j;
    }

    // One line of GLSL cut into coloured pieces, in a single pass.
    // inBlock says whether the line starts inside a /* */ comment.
    // Gives { tokens: [[class or '', text], ...], inBlock: state after the line, kind }.
    // kind is 'marker' for a "// ----" line, 'layerline' for a "// @layer" line, else ''.
    function tokenizeLine(line, inBlock) {
        var out = [], n = line.length, i = 0, plain = -1, kind = '';
        var table = words();

        function flush(to) {
            if (plain >= 0 && to > plain) { out.push(['', line.slice(plain, to)]); }
            plain = -1;
        }
        function emit(cls, from, to) {
            flush(from);
            if (to > from) { out.push([cls, line.slice(from, to)]); }
        }

        var lead = 0;
        while (lead < n && isBlank(line.charCodeAt(lead))) { lead++; }

        if (inBlock) {
            var close = line.indexOf('*/');
            if (close < 0) {
                if (n) { out.push(['comment', line]); }
                return { tokens: out, inBlock: true, kind: '' };
            }
            emit('comment', 0, close + 2);
            i = close + 2;
            lead = -1;
        } else if (line.charCodeAt(lead) === 35) {
            // # : a preprocessor line, up to a comment if it has one
            var stop = n, c1 = line.indexOf('//', lead), c2 = line.indexOf('/*', lead);
            if (c1 >= 0) { stop = c1; }
            if (c2 >= 0 && c2 < stop) { stop = c2; }
            if (lead > 0) { plain = 0; }
            emit('preproc', lead, stop);
            i = stop;
            lead = -1;
        }

        while (i < n) {
            var c = line.charCodeAt(i), j;
            if (c === 47) {
                var d = line.charCodeAt(i + 1);
                if (d === 47) {
                    var cls = 'comment';
                    if (i === lead) {
                        var after = line.charCodeAt(i + 9);
                        if (line.startsWith('// ----', i)) {
                            cls = kind = 'marker';
                        } else if (line.startsWith('// @layer', i) && (i + 9 >= n || isBlank(after))) {
                            cls = kind = 'layerline';
                        }
                    }
                    emit(cls, i, n);
                    i = n;
                    break;
                }
                if (d === 42) {
                    var end = line.indexOf('*/', i + 2);
                    if (end < 0) {
                        emit('comment', i, n);
                        return { tokens: out, inBlock: true, kind: kind };
                    }
                    emit('comment', i, end + 2);
                    i = end + 2;
                    continue;
                }
                if (plain < 0) { plain = i; }
                i++;
                continue;
            }
            if (isDigit(c) || (c === 46 && isDigit(line.charCodeAt(i + 1)))) {
                j = numberEnd(line, i);
                emit('number', i, j);
                i = j;
                continue;
            }
            if (isWordStart(c)) {
                j = i + 1;
                while (j < n && isWordPart(line.charCodeAt(j))) { j++; }
                var wordClass = table[line.slice(i, j)];
                if (wordClass) { emit(wordClass, i, j); } else if (plain < 0) { plain = i; }
                i = j;
                continue;
            }
            if (plain < 0) { plain = i; }
            i++;
        }
        flush(n);
        return { tokens: out, inBlock: false, kind: kind };
    }

    // The same question as tokenizeLine(...).inBlock, without making the pieces.
    function blockAfter(line, inBlock) {
        if (line.indexOf('*') < 0) { return !!inBlock; }
        var i = 0, n = line.length;
        while (i < n) {
            if (inBlock) {
                var close = line.indexOf('*/', i);
                if (close < 0) { return true; }
                inBlock = false;
                i = close + 2;
            } else {
                var open = line.indexOf('/*', i), slashes = line.indexOf('//', i);
                if (open < 0 || (slashes >= 0 && slashes < open)) { return false; }
                inBlock = true;
                i = open + 2;
            }
        }
        return !!inBlock;
    }

    // A whole text, line by line: [[[class, text], ...], ...]
    function tokenize(text) {
        var inBlock = false;
        return String(text).split('\n').map(function (line) {
            var r = tokenizeLine(line, inBlock);
            inBlock = r.inBlock;
            return r.tokens;
        });
    }

    // ---- what the keys do, as plain functions
    // Text and selection in, one replacement and the new selection out, or null
    // when nothing changes. { from, to, insert, selStart, selEnd } means: put
    // insert in place of text[from, to), then select [selStart, selEnd).

    function lineStart(text, pos) { return pos <= 0 ? 0 : text.lastIndexOf('\n', pos - 1) + 1; }

    function lineEnd(text, pos) {
        var e = text.indexOf('\n', pos);
        return e < 0 ? text.length : e;
    }

    // The whole lines a selection touches. A selection that stops right at the
    // start of a line does not take that line.
    function touched(text, start, end) {
        var last = (end > start && text.charCodeAt(end - 1) === 10) ? end - 1 : end;
        var from = lineStart(text, start), to = lineEnd(text, last), list = [], pos = from;
        text.slice(from, to).split('\n').forEach(function (line) {
            list.push({ at: pos, text: line });
            pos += line.length + 1;
        });
        return { from: from, to: to, lines: list };
    }

    // Where a caret lands after small edits [{at, del, ins}], sorted by place.
    // With bias > 0 the caret stays after text that is put in right where it is.
    function mapPos(pos, list, bias) {
        var shift = 0;
        for (var i = 0; i < list.length; i++) {
            var e = list[i];
            if (pos < e.at) { break; }
            if (pos === e.at) {
                if (e.del === 0 && bias > 0) { shift += e.ins.length; }
                break;
            }
            if (pos < e.at + e.del) { return e.at + shift + e.ins.length; }
            shift += e.ins.length - e.del;
        }
        return pos + shift;
    }

    function applyEdits(text, range, list, start, end) {
        if (!list.length) { return null; }
        var out = '', pos = range.from;
        list.forEach(function (e) {
            out += text.slice(pos, e.at) + e.ins;
            pos = e.at + e.del;
        });
        out += text.slice(pos, range.to);
        return {
            from: range.from, to: range.to, insert: out,
            selStart: mapPos(start, list, start === end ? 1 : -1),
            selEnd: mapPos(end, list, 1)
        };
    }

    // Tab: 4 spaces at the caret, or every selected line one step to the right
    function indent(text, start, end) {
        var nl = text.indexOf('\n', start);
        if (start === end || nl < 0 || nl >= end) {
            return {
                from: start, to: end, insert: INDENT,
                selStart: start + INDENT.length, selEnd: start + INDENT.length
            };
        }
        var t = touched(text, start, end), list = [];
        t.lines.forEach(function (l) {
            if (l.text !== '') { list.push({ at: l.at, del: 0, ins: INDENT }); }
        });
        return applyEdits(text, t, list, start, end);
    }

    // Shift Tab: every touched line one step to the left (up to 4 spaces, or one tab)
    function outdent(text, start, end) {
        var t = touched(text, start, end), list = [];
        t.lines.forEach(function (l) {
            var m = /^(?: {1,4}|\t)/.exec(l.text);
            if (m) { list.push({ at: l.at, del: m[0].length, ins: '' }); }
        });
        return applyEdits(text, t, list, start, end);
    }

    // Enter: a new line that starts where the current one starts, one step
    // further in after an opening brace
    function newline(text, start, end) {
        var before = text.slice(lineStart(text, start), start);
        var pad = /^[ \t]*/.exec(before)[0];
        var opens = /\{\s*$/.test(before.replace(/\/\/.*$/, ''));
        var insert = '\n' + pad + (opens ? INDENT : '');
        var caret = start + insert.length;
        if (opens && text.charAt(end) === '}') { insert += '\n' + pad; }
        return { from: start, to: end, insert: insert, selStart: caret, selEnd: caret };
    }

    // Ctrl or Cmd and /: puts "// " in front of the touched lines, or takes it
    // away when they all have it
    function toggleComment(text, start, end) {
        var t = touched(text, start, end), list = [];
        var busy = t.lines.filter(function (l) { return l.text.trim() !== ''; });
        var all = busy.length > 0 && busy.every(function (l) { return /^\s*\/\//.test(l.text); });
        if (all) {
            busy.forEach(function (l) {
                var m = /^(\s*)\/\/ ?/.exec(l.text);
                list.push({ at: l.at + m[1].length, del: m[0].length - m[1].length, ins: '' });
            });
        } else {
            var lines = busy.length ? busy : t.lines, depth = Infinity;
            lines.forEach(function (l) { depth = Math.min(depth, /^\s*/.exec(l.text)[0].length); });
            lines.forEach(function (l) { list.push({ at: l.at + depth, del: 0, ins: '// ' }); });
        }
        return applyEdits(text, t, list, start, end);
    }

    var edits = { indent: indent, outdent: outdent, newline: newline, toggleComment: toggleComment };

    // \r\n and \r become \n, the way a textarea holds its text
    function toShown(text) { return text.indexOf('\r') < 0 ? text : text.replace(/\r\n?/g, '\n'); }

    // a text whose every line ends with \r\n keeps that when it is handed back
    function lineEndingOf(text) {
        if (text.indexOf('\r\n') < 0) { return '\n'; }
        return /(^|[^\r])\n/.test(text) || /\r(?!\n)/.test(text) ? '\n' : '\r\n';
    }

    // ---- the editor
    var made = 0;

    // work kept for the next animation frame
    var PAINT = 1, MARKS = 2, CARET = 4, REVEAL = 8, MOVED = 16, SIZE = 32;

    function create(parent, options) {
        options = options || {};
        var doc = parent.ownerDocument || root.document;
        var win = doc.defaultView || root;
        var id = 'sm-ed-' + (++made);
        ensureStyle(doc);

        function mk(tag, cls) {
            var node = doc.createElement(tag);
            if (cls) { node.className = cls; }
            return node;
        }

        // ---- the parts
        var wrap = mk('div', 'sm-ed-root');
        var scroller = mk('div', 'sm-ed-scroll');
        var sizer = mk('div', 'sm-ed-sizer');
        var body = mk('div', 'sm-ed-body');
        var mirror = mk('pre', 'sm-ed-mirror');
        var input = mk('textarea', 'sm-ed-input');
        var gutter = mk('div', 'sm-ed-gutter');
        var nums = mk('div', 'sm-ed-nums');
        var marksBox = mk('div', 'sm-ed-marks');
        var hint = mk('div', 'sm-ed-hint');
        var live = mk('div', 'sm-ed-live');

        mirror.setAttribute('aria-hidden', 'true');
        nums.setAttribute('aria-hidden', 'true');
        hint.id = id + '-keys';
        hint.textContent = SM.t('editor.keys');
        live.setAttribute('aria-live', 'polite');
        input.setAttribute('aria-label', options.ariaLabel || options['aria-label'] || SM.t('editor.label'));
        input.setAttribute('aria-describedby', hint.id);
        input.setAttribute('spellcheck', 'false');
        input.setAttribute('autocapitalize', 'off');
        input.setAttribute('autocomplete', 'off');
        input.setAttribute('autocorrect', 'off');
        input.setAttribute('wrap', 'off');
        input.setAttribute('data-gramm', 'false');

        // The gutter comes after the body in the page, so that Tab goes from the
        // code to the marks. The style sheet shows it first (order: -1).
        gutter.appendChild(nums);
        gutter.appendChild(marksBox);
        body.appendChild(mirror);
        body.appendChild(input);
        sizer.appendChild(body);
        sizer.appendChild(gutter);
        scroller.appendChild(sizer);
        wrap.appendChild(scroller);
        wrap.appendChild(hint);
        wrap.appendChild(live);
        parent.appendChild(wrap);

        // ---- what it knows
        var em = new SM.Emitter();
        var recs = [];              // one per line: { text, el, inBlock, out, done, tint, kind }
        var shown = '';             // the text as the textarea holds it, \n line ends
        var given = '';             // what setValue was handed, to hand the very same string back
        var givenShown = '';
        var lineEnding = '\n';
        var lastTold = '';          // the text the page already knows about
        var firstLine = 1;
        var readOnly = false, disposed = false, composing = false, tabOut = false;
        var marks = [];             // [{ line, level, message }], line is 1 based
        var cells = [];             // what is drawn for them: [{ line, level, el, note }]
        var tinted = [];            // the line records that carry a mark's tint
        var numNodes = [], numSigs = [];
        var listeners = [];
        var frame = 0, todo = 0;
        var keySel = null;          // the selection before the last key press
        var pendingReveal = -1;     // a line to show once the editor has a size
        var noteMax = '';           // the widest a message box may be, as last set
        var pinned = false;         // the height is the parent's, set in pixels (see fitHeight)
        var watcher = null;

        // ---- lines
        function rowClass(rec) {
            return 'sm-ed-line' + (rec.kind === 'marker' ? ' sm-ed-line-marker' : '') +
                (rec.tint ? ' sm-ed-line-' + rec.tint : '');
        }

        function makeRec(text, plain) {
            var el = mk('div', 'sm-ed-line');
            if (plain && text) { el.textContent = text; }
            return { text: text, el: el, inBlock: false, out: false, done: false, tint: '', kind: '' };
        }

        // colour one line. The text only ever goes in through textContent.
        function paintRow(rec) {
            var row = rec.el, text = rec.text, kind = '';
            if (text.length > LONG_LINE) {
                row.textContent = text;
            } else {
                var result = tokenizeLine(text, rec.inBlock), toks = result.tokens;
                kind = result.kind;
                row.textContent = '';
                for (var i = 0; i < toks.length; i++) {
                    if (toks[i][0]) {
                        var span = doc.createElement('span');
                        span.className = 'sm-ed-' + toks[i][0];
                        span.textContent = toks[i][1];
                        row.appendChild(span);
                    } else {
                        row.appendChild(doc.createTextNode(toks[i][1]));
                    }
                }
            }
            if (kind !== rec.kind) {
                rec.kind = kind;
                row.className = rowClass(rec);
            }
            rec.done = true;
        }

        // Bring the mirror in line with a new text. Only the lines between the
        // unchanged head and the unchanged tail are touched.
        // Gives { from, removed, added } in lines, or null when nothing changed.
        function applyText(text) {
            var next = text.split('\n');
            var oldN = recs.length, newN = next.length, most = Math.min(oldN, newN);
            var head = 0, tail = 0, i, rec;
            while (head < most && recs[head].text === next[head]) { head++; }
            while (tail < most - head && recs[oldN - 1 - tail].text === next[newN - 1 - tail]) { tail++; }
            var removed = oldN - head - tail, added = newN - head - tail;
            shown = text;
            if (!removed && !added) { return null; }

            var quick = added <= QUICK;   // few lines: colour them right away, no frame of plain text
            var same = Math.min(removed, added), mid = [];
            for (i = 0; i < same; i++) {
                rec = recs[head + i];
                rec.text = next[head + i];
                rec.done = false;
                if (!quick) { rec.el.textContent = rec.text; }
                mid.push(rec);
            }
            if (added > removed) {
                var frag = doc.createDocumentFragment();
                for (i = same; i < added; i++) {
                    rec = makeRec(next[head + i], !quick);
                    frag.appendChild(rec.el);
                    mid.push(rec);
                }
                mirror.insertBefore(frag, head + removed < oldN ? recs[head + removed].el : null);
            } else {
                for (i = same; i < removed; i++) { mirror.removeChild(recs[head + i].el); }
            }
            recs = recs.slice(0, head).concat(mid, recs.slice(head + removed));

            // which lines start inside a /* */ comment, from the first changed line on
            var inBlock = head > 0 ? recs[head - 1].out : false;
            for (i = head; i < recs.length; i++) {
                rec = recs[i];
                if (i >= head + added) {
                    if (rec.inBlock === inBlock) { break; }
                    rec.done = false;
                }
                rec.inBlock = inBlock;
                rec.out = blockAfter(rec.text, inBlock);
                inBlock = rec.out;
            }
            if (quick) {
                for (i = head; i < head + added; i++) { paintRow(recs[i]); }
            }
            if (added !== removed) {
                renderNums();
                schedule(SIZE);
            }
            return { from: head, removed: removed, added: added };
        }

        // the line numbers, in blocks so that a new line only rewrites the last one
        function renderNums() {
            var total = recs.length, want = Math.ceil(total / CHUNK), i, k;
            while (numNodes.length > want) {
                nums.removeChild(numNodes.pop());
                numSigs.pop();
            }
            for (i = 0; i < want; i++) {
                var from = i * CHUNK, n = Math.min(CHUNK, total - from);
                var sig = (firstLine + from) + ':' + n;
                if (numSigs[i] === sig) { continue; }
                if (i >= numNodes.length) { numNodes.push(nums.appendChild(mk('div'))); }
                var list = new Array(n);
                for (k = 0; k < n; k++) { list[k] = firstLine + from + k; }
                numNodes[i].textContent = list.join('\n');
                numSigs[i] = sig;
            }
        }

        function measure() {
            var style = win.getComputedStyle(mirror);
            var lh = parseFloat(style.lineHeight), top = parseFloat(style.paddingTop);
            if (!(lh > 0) && recs.length) { lh = recs[0].el.offsetHeight; }
            return { lh: lh > 0 ? lh : 20, top: top > 0 ? top : 0 };
        }

        // colour the lines on screen and a margin around them
        function paintVisible() {
            var m = measure(), view = scroller.clientHeight, top = scroller.scrollTop;
            var a = 0, b = Math.min(recs.length, FIRST_ROWS) - 1, left = BUDGET;
            if (view > 0) {
                a = Math.floor((top - m.top) / m.lh) - MARGIN;
                b = Math.ceil((top + view - m.top) / m.lh) + MARGIN;
            }
            a = Math.max(0, a);
            b = Math.min(recs.length - 1, b);
            for (var i = a; i <= b; i++) {
                if (recs[i].done) { continue; }
                if (left-- <= 0) {
                    schedule(PAINT);
                    break;
                }
                paintRow(recs[i]);
            }
        }

        // ---- places in the text
        function lineColOf(pos) {
            pos = Math.max(0, Math.min(shown.length, pos));
            var line = 0, at = 0, nl = shown.indexOf('\n');
            while (nl >= 0 && nl < pos) {
                line++;
                at = nl + 1;
                nl = shown.indexOf('\n', at);
            }
            return { line: line, col: pos - at };
        }

        function offsetOf(line, col) {
            var pos = 0;
            for (var i = 0; i < line; i++) { pos += recs[i].text.length + 1; }
            return pos + col;
        }

        // the end of the selection that moves
        function focusPos() {
            return input.selectionDirection === 'backward' ? input.selectionStart : input.selectionEnd;
        }

        // ---- marks
        // Each marked line gets a cell in the gutter: a dot (a real button) and a
        // box with the messages. The cell is placed by line number, above the
        // text, and takes no room in the page, so the two text layers never move.
        // quiet leaves the screen reader text alone (marks that only moved with
        // their lines are not read out again).
        function renderMarks(quiet) {
            var i, byLine = Object.create(null), order = [], said = [];
            for (i = 0; i < tinted.length; i++) {
                tinted[i].tint = '';
                tinted[i].el.className = rowClass(tinted[i]);
            }
            tinted = [];
            cells = [];
            marksBox.textContent = '';
            marks.forEach(function (m) {
                if (m.line < 1 || m.line > recs.length) { return; }
                if (!byLine[m.line]) {
                    byLine[m.line] = [];
                    order.push(m.line);
                }
                byLine[m.line].push(m);
            });
            order.sort(function (a, b) { return a - b; });
            order.forEach(function (line) {
                var group = byLine[line], level = 'info', label = [];
                group.forEach(function (m) {
                    if (LEVELS[m.level] > LEVELS[level]) { level = m.level; }
                });
                var rec = recs[line - 1];
                rec.tint = level;
                rec.el.className = rowClass(rec);
                tinted.push(rec);

                var cell = mk('div', 'sm-ed-mark sm-ed-mark-' + level);
                cell.style.top = 'calc(var(--sm-ed-pad, 8px) + var(--sm-ed-lh, 20px) * ' + (line - 1) + ')';
                var dot = mk('button', 'sm-ed-dot');
                dot.setAttribute('type', 'button');
                var note = mk('div', 'sm-ed-note');
                group.forEach(function (m) {
                    var item = mk('div', 'sm-ed-note-item sm-ed-note-' + m.level);
                    item.textContent = m.message;
                    note.appendChild(item);
                    label.push(SM.t('editor.markLine', { line: firstLine + line - 1, message: m.message }));
                });
                dot.setAttribute('aria-label', label.join(' '));
                dot.addEventListener('click', function () { goToLine(line); });
                cell.appendChild(dot);
                cell.appendChild(note);
                marksBox.appendChild(cell);
                cells.push({ line: line, level: level, el: cell, note: note });
                said = said.concat(label);
            });
            if (!quiet) { announce(said); }
        }

        // the marks as text for a screen reader. Lines that did not change stay,
        // so only what is new gets read out.
        function announce(texts) {
            var have = Object.create(null), node = live.firstChild, next;
            while (node) {
                next = node.nextSibling;
                var t = node.textContent;
                if (texts.indexOf(t) < 0 || have[t]) { live.removeChild(node); } else { have[t] = true; }
                node = next;
            }
            texts.forEach(function (t) {
                if (have[t]) { return; }
                have[t] = true;
                var line = mk('div');
                line.textContent = t;
                live.appendChild(line);
            });
        }

        // A user edit moves the marks with their lines until the page sends new ones.
        function shiftMarks(d) {
            if (!marks.length) { return; }
            var delta = d.added - d.removed, end = d.from + d.removed, kept = [], changed = false;
            marks.forEach(function (m) {
                var idx = m.line - 1;
                if (idx >= end) {
                    if (delta) {
                        m = { line: m.line + delta, level: m.level, message: m.message };
                        changed = true;
                    }
                } else if (idx >= d.from + d.added) {
                    changed = true;       // its line is gone
                    return;
                }
                kept.push(m);
            });
            marks = kept;
            if (changed || delta) { schedule(MARKS); }
        }

        // The message of a warning or a note shows while the caret is on its line.
        // The message of an error always shows, so it fades while the caret is on
        // a line it covers.
        function caretMarks() {
            if (!cells.length) { return; }
            var line = doc.activeElement === input ? lineColOf(focusPos()).line + 1 : -1;
            var lh = measure().lh;
            cells.forEach(function (c) {
                var on = c.line === line, dim = false;
                if (c.level === 'error' && line > c.line) {
                    var h = c.note.offsetHeight;
                    dim = h > 0 && line <= c.line + Math.ceil(h / lh);
                }
                if (on) { c.el.classList.add('sm-ed-mark-caret'); } else { c.el.classList.remove('sm-ed-mark-caret'); }
                if (dim) { c.el.classList.add('sm-ed-mark-dim'); } else { c.el.classList.remove('sm-ed-mark-dim'); }
            });
        }

        // The editor fills its parent through "height: 100%". A browser that
        // cannot work that percentage out leaves the editor as tall as its text,
        // and a parent that cuts off what sticks out then hides the end of the
        // code for good. When that shows, the editor takes the parent's height in
        // pixels and follows it from then on.
        function fitHeight() {
            var box = wrap.parentNode;
            if (!box || box.nodeType !== 1) { return; }
            var style = win.getComputedStyle(box);
            var room = Math.floor(box.clientHeight - (parseFloat(style.paddingTop) || 0) -
                (parseFloat(style.paddingBottom) || 0));
            if (!(room > 0) || (!pinned && wrap.offsetHeight <= room + 2)) { return; }
            if (!pinned) {
                pinned = true;
                if (watcher) { watcher.observe(box); }
            }
            if (wrap.style.height !== room + 'px') { wrap.style.height = room + 'px'; }
        }

        // a message box never gets wider than the part of the code that is on screen
        function fitNotes() {
            var room = scroller.clientWidth - gutter.offsetWidth - 28;
            if (!(room > 0)) { return; }
            var width = Math.max(120, Math.min(560, room)) + 'px';
            if (width !== noteMax) {
                noteMax = width;
                wrap.style.setProperty('--sm-ed-note-max', width);
            }
        }

        // ---- scrolling
        // the text node and the offset in it for a column of a line of the mirror
        function locate(row, col) {
            var node = row.firstChild, left = col;
            while (node) {
                var textNode = node.nodeType === 3 ? node : node.firstChild;
                var len = textNode ? textNode.nodeValue.length : 0;
                if (textNode && left <= len) { return { node: textNode, offset: left }; }
                left -= len;
                node = node.nextSibling;
            }
            return null;
        }

        // Scroll just enough to have a line and column on screen. The place is
        // measured on the mirror, so tabs and wide letters come out right, and the
        // part hidden under the gutter does not count as on screen.
        function showSpot(idx, col) {
            var rec = recs[idx], w = scroller.clientWidth, h = scroller.clientHeight;
            if (!rec || !(w > 0) || !(h > 0)) { return; }
            var view = scroller.getBoundingClientRect(), row = rec.el.getBoundingClientRect();
            var pad = parseFloat(win.getComputedStyle(rec.el).paddingLeft) || 0;
            var x = row.left + pad;
            if (col > 0) {
                var spot = locate(rec.el, col);
                if (spot) {
                    var range = doc.createRange();
                    range.setStart(rec.el, 0);
                    range.setEnd(spot.node, spot.offset);
                    var box = range.getBoundingClientRect();
                    if (box.width > 0) { x = box.right; }
                }
            }
            var left = view.left + scroller.clientLeft + gutter.offsetWidth;
            var right = view.left + scroller.clientLeft + w;
            var top = view.top + scroller.clientTop;
            var slack = Math.max(0, Math.min(28, (right - left) / 4));
            if (x < left + pad + slack) {
                scroller.scrollLeft += x - (left + pad + slack);
            } else if (x > right - slack) {
                scroller.scrollLeft += x - (right - slack);
            }
            if (row.top < top) {
                scroller.scrollTop += row.top - top - (idx === 0 ? measure().top : 0);
            } else if (row.bottom > top + h) {
                scroller.scrollTop += row.bottom - (top + h);
            }
        }

        function revealCaret() {
            var at = lineColOf(focusPos());
            showSpot(at.line, at.col);
        }

        // bring a line into view, a third of the way down, when it is not on screen
        function revealLine(idx) {
            var h = scroller.clientHeight;
            if (!(h > 0)) {
                pendingReveal = idx;
                return;
            }
            pendingReveal = -1;
            idx = Math.max(0, Math.min(recs.length - 1, idx));
            var view = scroller.getBoundingClientRect(), row = recs[idx].el.getBoundingClientRect();
            var top = view.top + scroller.clientTop;
            if (row.top < top || row.bottom > top + h) {
                scroller.scrollTop += row.top - top - Math.max(0, (h - row.height) / 3);
            }
            schedule(PAINT);
        }

        // ---- one pass per animation frame
        function schedule(what) {
            todo |= what;
            if (frame || disposed) { return; }
            frame = win.requestAnimationFrame ? win.requestAnimationFrame(runFrame) : win.setTimeout(runFrame, 16);
        }

        function runFrame() {
            frame = 0;
            if (disposed) { return; }
            var what = todo;
            todo = 0;
            if (what & SIZE) {
                fitHeight();
                fitNotes();
                if (pendingReveal >= 0) { revealLine(pendingReveal); }
            }
            if (what & MARKS) {
                renderMarks(true);
                what |= CARET;
            }
            if (what & MOVED) {
                // a key moved the caret: follow it, except after "select all"
                var a = input.selectionStart, b = input.selectionEnd;
                var moved = keySel && (keySel[0] !== a || keySel[1] !== b);
                keySel = null;
                if (moved && !(a === 0 && b === shown.length && b > 0)) { what |= REVEAL; }
            }
            // first go where the caret is, then colour what is on screen there
            if (what & REVEAL) { revealCaret(); }
            if (what & (PAINT | REVEAL)) { paintVisible(); }
            if (what & CARET) { caretMarks(); }
        }

        // ---- edits made by a person
        function outside(text) { return lineEnding === '\n' ? text : text.replace(/\n/g, lineEnding); }

        function tell() {
            if (composing || shown === lastTold) { return; }
            lastTold = shown;
            em.emit('change', outside(shown));
        }

        // the textarea's text changed: typing, paste, drop, or one of our own key edits
        function afterEdit() {
            if (disposed) { return; }
            var value = input.value;
            if (value !== shown) {
                var d = applyText(value);
                if (d) { shiftMarks(d); }
                schedule(PAINT | REVEAL | CARET);
            }
            tell();
        }

        // run one of the key functions on the text and put the caret where it says
        function runEdit(fn) {
            var back = input.selectionDirection === 'backward';
            var change = fn(input.value, input.selectionStart, input.selectionEnd);
            if (!change) { return; }
            input.setRangeText(change.insert, change.from, change.to, 'preserve');
            if (change.selStart === change.selEnd) {
                input.setSelectionRange(change.selStart, change.selEnd);
            } else {
                input.setSelectionRange(change.selStart, change.selEnd, back ? 'backward' : 'forward');
            }
            afterEdit();
        }

        // Page Up and Page Down. The textarea is as tall as the whole text, so the
        // browser's own idea of a page would be the whole file.
        function pageMove(dir, extend) {
            var m = measure(), page = Math.max(1, Math.floor(scroller.clientHeight / m.lh) - 1);
            if (!readOnly) {
                var a = input.selectionStart, b = input.selectionEnd;
                var back = input.selectionDirection === 'backward';
                var from = back ? a : b, anchor = back ? b : a;
                var at = lineColOf(from), target = at.line + dir * page, pos;
                if (target < 0) {
                    pos = 0;
                } else if (target > recs.length - 1) {
                    pos = shown.length;
                } else {
                    pos = offsetOf(target, Math.min(at.col, recs[target].text.length));
                }
                if (!extend) {
                    input.setSelectionRange(pos, pos);
                } else if (pos < anchor) {
                    input.setSelectionRange(pos, anchor, 'backward');
                } else {
                    input.setSelectionRange(anchor, pos, 'forward');
                }
            }
            scroller.scrollTop += dir * page * m.lh;
            schedule(readOnly ? PAINT : (PAINT | REVEAL | CARET));
        }

        // a click on a mark's dot: the caret goes to the start of the code on that line
        function goToLine(line) {
            if (disposed || line < 1 || line > recs.length) { return; }
            var pos = offsetOf(line - 1, /^\s*/.exec(recs[line - 1].text)[0].length);
            input.focus({ preventScroll: true });
            input.setSelectionRange(pos, pos);
            schedule(REVEAL | CARET);
        }

        // ---- events
        function halt(e) {
            e.preventDefault();
            e.stopPropagation();
        }

        function followKey() {
            if (!keySel) { keySel = [input.selectionStart, input.selectionEnd]; }
            schedule(MOVED | CARET);
        }

        function onKeyDown(e) {
            if (disposed || e.isComposing || e.keyCode === 229) { return; }
            var key = e.key || '';
            if (key === 'Shift' || key === 'Control' || key === 'Alt' || key === 'Meta' || key === 'CapsLock') { return; }
            var letter = key.length === 1 ? key.toLowerCase() : '';
            var leave = tabOut;
            tabOut = false;
            if ((e.ctrlKey || e.metaKey) && !e.altKey) {
                // undo and redo belong to the page. On a keyboard without Latin
                // letters the place of the key decides.
                var latin = letter >= 'a' && letter <= 'z';
                if (letter === 'z' || (!latin && e.code === 'KeyZ')) {
                    halt(e);
                    em.emit(e.shiftKey ? 'redo' : 'undo');
                    return;
                }
                // ctrl Y is redo as well. Not cmd Y, which belongs to the browser on a Mac.
                if ((letter === 'y' || (!latin && e.code === 'KeyY')) && e.ctrlKey && !e.metaKey && !e.shiftKey) {
                    halt(e);
                    em.emit('redo');
                    return;
                }
                // "/" itself, or the key that stands for it on a keyboard where "/"
                // needs Shift (key code 191, the same key other code editors use)
                if ((key === '/' || (e.keyCode === 191 && !e.shiftKey)) && !readOnly) {
                    e.preventDefault();
                    runEdit(toggleComment);
                    return;
                }
                followKey();
                return;
            }
            if (key === 'Escape') {
                tabOut = true;        // the next Tab leaves the editor
                return;
            }
            if (key === 'Tab') {
                if (readOnly || leave || e.altKey) { return; }
                e.preventDefault();
                runEdit(e.shiftKey ? outdent : indent);
                return;
            }
            if (key === 'Enter' && !readOnly && !e.altKey) {
                e.preventDefault();
                runEdit(newline);
                return;
            }
            if ((key === 'PageDown' || key === 'PageUp') && !e.altKey) {
                e.preventDefault();
                pageMove(key === 'PageDown' ? 1 : -1, e.shiftKey);
                return;
            }
            followKey();
        }

        // undo and redo picked from a menu
        function onBeforeInput(e) {
            if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') {
                e.preventDefault();
                em.emit(e.inputType === 'historyUndo' ? 'undo' : 'redo');
            }
        }

        function onCompositionStart() { composing = true; }

        // browsers do not agree on whether the last input event comes before or
        // after this one, so look again a moment later
        function onCompositionEnd() {
            composing = false;
            win.setTimeout(afterEdit, 0);
        }

        // the textarea must never scroll inside itself
        function onInnerScroll() {
            if (input.scrollTop) { input.scrollTop = 0; }
            if (input.scrollLeft) { input.scrollLeft = 0; }
        }

        function onScroll() { schedule(PAINT); }
        function onCaretEvent() { schedule(CARET); }
        // the caret moved in a way no key or mouse event tells about (a touch handle, a menu)
        function onSelectionChange() {
            if (doc.activeElement === input) { schedule(CARET); }
        }
        function onResize() { schedule(PAINT | SIZE | CARET); }

        // a click on the line numbers must not take the caret out of the code
        function onGutterDown(e) {
            if (e.target && e.target.tagName === 'BUTTON') { return; }
            e.preventDefault();
        }

        function listen(target, name, fn, opts) {
            target.addEventListener(name, fn, opts || false);
            listeners.push([target, name, fn, opts || false]);
        }

        listen(input, 'input', afterEdit);
        listen(input, 'keydown', onKeyDown);
        listen(input, 'beforeinput', onBeforeInput);
        listen(input, 'compositionstart', onCompositionStart);
        listen(input, 'compositionend', onCompositionEnd);
        listen(input, 'scroll', onInnerScroll);
        ['mouseup', 'focus', 'blur', 'select'].forEach(function (name) { listen(input, name, onCaretEvent); });
        listen(scroller, 'scroll', onScroll, { passive: true });
        listen(gutter, 'mousedown', onGutterDown);
        listen(doc, 'selectionchange', onSelectionChange);
        if (typeof win.ResizeObserver === 'function') {
            watcher = new win.ResizeObserver(onResize);
            watcher.observe(scroller);
        } else {
            listen(win, 'resize', onResize);
        }

        // ---- keeping the caret through a setValue
        function capture() {
            var a = input.selectionStart, b = input.selectionEnd;
            return { a: lineColOf(a), b: a === b ? null : lineColOf(b), dir: input.selectionDirection };
        }

        // Where a place of the old text sits in the new one. A line below the
        // changed part moves with its text. Anywhere else it is the same line and
        // column, or the nearest place that still exists.
        function carried(at, d) {
            var line = at.line;
            if (d && line >= d.from + d.removed) { line += d.added - d.removed; }
            line = Math.max(0, Math.min(recs.length - 1, line));
            return offsetOf(line, Math.min(at.col, recs[line].text.length));
        }

        // ---- what the page gets
        var api = {
            element: wrap,
            textarea: input,

            // Show a text. Never calls the onChange functions.
            // With keepScroll the view stays where it is and the caret keeps its line and column.
            setValue: function (text, opts) {
                if (disposed) { return; }
                text = text === undefined || text === null ? '' : String(text);
                var next = toShown(text);
                given = text;
                givenShown = next;
                lineEnding = lineEndingOf(text);
                lastTold = next;
                if (next === shown) { return; }        // same text: caret, selection and view stay as they are
                var keep = !!(opts && opts.keepScroll);
                var x = scroller.scrollLeft, y = scroller.scrollTop;
                var sel = keep ? capture() : null;
                var d = applyText(next);
                input.value = next;
                if (keep) {
                    var a = carried(sel.a, d), b = sel.b ? carried(sel.b, d) : a;
                    input.setSelectionRange(Math.min(a, b), Math.max(a, b), sel.dir === 'backward' ? 'backward' : 'forward');
                    scroller.scrollLeft = x;
                    scroller.scrollTop = y;
                } else {
                    input.setSelectionRange(0, 0);
                    scroller.scrollLeft = 0;
                    scroller.scrollTop = 0;
                }
                if (marks.length) { renderMarks(); }
                schedule(PAINT | CARET);
            },

            // The text. Untouched since setValue, it is the very string that was handed in.
            getValue: function () {
                return shown === givenShown ? given : outside(shown);
            },

            // fn(text) after every edit made by a person. Gives back a function that stops it.
            onChange: function (fn) { return em.on('change', fn); },
            // ctrl or cmd Z for undo, ctrl or cmd shift Z and ctrl Y for redo. The page owns undo.
            onUndo: function (fn) { return em.on('undo', fn); },
            onRedo: function (fn) { return em.on('redo', fn); },

            // [{ line, level: 'error' | 'warning' | 'info', message }], line is 1 based in this text
            setMarks: function (list) {
                if (disposed) { return; }
                marks = [];
                (list || []).forEach(function (m) {
                    var line = m ? Math.floor(Number(m.line)) : 0;
                    if (!(line >= 1)) { return; }
                    marks.push({
                        line: line,
                        level: m.level === 'error' || m.level === 'warning' ? m.level : 'info',
                        message: m.message === undefined || m.message === null ? '' : String(m.message)
                    });
                });
                renderMarks();
                schedule(CARET);
            },

            // the number shown for the first line
            setFirstLine: function (n) {
                if (disposed) { return; }
                n = Math.floor(Number(n));
                if (!(n >= 1)) { n = 1; }
                if (n === firstLine) { return; }
                firstLine = n;
                renderNums();
                if (marks.length) { renderMarks(); }
                schedule(SIZE | CARET);
            },

            setReadOnly: function (flag) {
                if (disposed) { return; }
                readOnly = !!flag;
                input.readOnly = readOnly;
                if (readOnly) { wrap.classList.add('sm-ed-readonly'); } else { wrap.classList.remove('sm-ed-readonly'); }
            },

            // Scroll a line (1 based) into view and put the caret at the start of
            // its code, so that typing or an arrow key goes on from the line that
            // was shown. It does not take the focus.
            reveal: function (line) {
                if (disposed) { return; }
                var idx = Math.max(0, Math.min(recs.length - 1, Math.floor(Number(line) || 1) - 1));
                var pos = offsetOf(idx, /^\s*/.exec(recs[idx].text)[0].length);
                input.setSelectionRange(pos, pos);
                revealLine(idx);
                schedule(CARET);
            },

            focus: function () {
                if (disposed) { return; }
                input.focus({ preventScroll: true });
                schedule(CARET);
            },

            // extra: put the caret on a line (1 based) and column (0 based) and show it
            setCaret: function (line, column) {
                if (disposed) { return; }
                var idx = Math.max(0, Math.min(recs.length - 1, Math.floor(Number(line) || 1) - 1));
                var col = Math.max(0, Math.min(recs[idx].text.length, Math.floor(Number(column) || 0)));
                var pos = offsetOf(idx, col);
                input.setSelectionRange(pos, pos);
                schedule(PAINT | REVEAL | CARET);
            },

            // extra: where the caret is, { line (1 based), column (0 based) }
            getCaret: function () {
                var at = lineColOf(focusPos());
                return { line: at.line + 1, column: at.col };
            },

            // extra: look again at the size of the editor and at what is on
            // screen. Call it when the editor was hidden and is shown again, on a
            // browser without ResizeObserver.
            refresh: function () {
                if (disposed) { return; }
                if (pinned) {
                    pinned = false;
                    wrap.style.height = '';
                }
                schedule(PAINT | SIZE | CARET);
            },

            dispose: function () {
                if (disposed) { return; }
                disposed = true;
                if (frame) {
                    if (win.requestAnimationFrame) { win.cancelAnimationFrame(frame); } else { win.clearTimeout(frame); }
                    frame = 0;
                }
                if (watcher) { watcher.disconnect(); }
                listeners.forEach(function (l) { l[0].removeEventListener(l[1], l[2], l[3]); });
                listeners = [];
                if (wrap.parentNode) { wrap.parentNode.removeChild(wrap); }
                recs = [];
                marks = [];
                cells = [];
                tinted = [];
            }
        };

        applyText('');
        if (options.readOnly) { api.setReadOnly(true); }
        if (options.firstLine !== undefined) { api.setFirstLine(options.firstLine); }
        if (typeof options.value === 'string') { api.setValue(options.value); }
        schedule(PAINT | SIZE);
        return api;
    }

    SM.editor = {
        create: create,
        tokenizeLine: tokenizeLine,
        tokenize: tokenize,
        blockAfter: blockAfter,
        edits: edits
    };

    if (typeof module !== 'undefined' && module.exports) { module.exports = SM.editor; }
})(typeof window !== 'undefined' ? window : globalThis);
