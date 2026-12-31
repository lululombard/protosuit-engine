// Shader maker, the document: reads the .glsl text of one animation and
// changes it. The text is the only truth, so every edit here is a splice of
// text: text (and the config entry) in, new text (and config entry) out.
// Nothing here touches the page or the suit.
(function (root) {
    'use strict';

    if (typeof require !== 'undefined') {
        if (!root.SM) { require('./core.js'); }
        if (!root.SM.kit) { require('./kit.js'); }
        if (!root.SM.blocks) { require('./blocks.js'); }
    }
    var SM = root.SM = root.SM || {};
    var util = SM.util;
    var kit = SM.kit;
    var blocks = SM.blocks;

    SM.strings.add('en', {
        // ---- the comments the tool writes into a file
        'doc.file.intro1': 'A block in main() that starts with',
        'doc.file.intro2': 'an "@layer" line is one layer. The named numbers at its top are its sliders.',
        'doc.file.sliders': 'their values live in config.yaml',
        'doc.file.uv': 'centre = 0, edge of the round screen = 0.5',
        'doc.file.edge': 'round screen edge',
        'doc.file.sound': 'the sound: row 0 is the spectrum, row 1 the waveform',
        'doc.file.feedback': 'what this animation drew one frame ago',
        'doc.file.picture': 'a picture, its file is set in config.yaml',
        'doc.file.phase': '{name} added up over time by the engine',
        'doc.file.phase2': '{a} times {b} added up over time by the engine',
        'doc.file.cycles': 'goes up by 1 every {name} seconds, counted by the engine',
        'doc.file.bpmPhase': '60 per beat, added up by the engine from the bpm slider',
        'doc.file.untitled': 'Untitled',

        // ---- why a file is not read as a tool-made one
        'doc.problem.noMain': 'This file says it was made with the shader maker, but it has no "void main()" that opens and closes.',
        'doc.problem.noCol': 'This file says it was made with the shader maker, but the line "vec3 col = vec3(...)" of the background is gone.',
        'doc.problem.noFinish': 'This file says it was made with the shader maker, but the "// ---- finish" line after the layers is gone.',
        'doc.problem.crash': 'This file could not be read as a tool-made one, so it is shown as plain code.',

        // ---- why an edit is refused
        'doc.error.format': 'This file was not made with the shader maker, so it has no layers to change.',
        'doc.error.noLayer': 'There is no layer called "{name}".',
        'doc.error.noKnob': 'The layer "{layer}" has no number called "{knob}".',
        'doc.error.noBackground': 'The background colour of this file is not a plain vec3(r, g, b), so it can only be changed in the code.',
        'doc.error.kind': 'There is no kind of layer called "{kind}".',
        'doc.error.handWritten': 'The layer "{name}" was changed by hand, so its options can not be changed. Go back to the tool\'s version first.',
        'doc.error.notBound': 'The number "{knob}" of the layer "{layer}" is not a suit slider.',
        'doc.error.alwaysBound': 'A picture always comes from the suit, so "{knob}" can not be a plain number.',
        'doc.error.cantBind': 'The number "{knob}" is a switch ({type}), and a suit slider can not be one.',
        'doc.error.bindType': 'The suit slider "{name}" is of type {have}, and "{knob}" needs one of type {want}.',
        'doc.error.bindRefused': 'The number "{knob}" can not be the suit slider "{name}".',
        'doc.error.bindRefusedWhy': 'The number "{knob}" can not be the suit slider "{name}". {why}.',
        'doc.error.bindTaken': 'The name "{name}" is already used for something else in this file.',
        'doc.name.empty': 'A layer needs a name.',
        'doc.name.shape': 'Use letters, digits and spaces only, starting with a letter.',
        'doc.name.reserved': 'The name "{name}" is kept for a part of the file. Pick another one.',
        'doc.name.taken': 'There already is a layer called "{name}". Pick another name.',

        // ---- lint: what is wrong, and why it matters on the suit
        'doc.lint.builtinType': '{name} is written as {have} here, but the suit sends it as {want}. With the wrong type the suit stops drawing and both fins freeze.',
        'doc.lint.builtinType.fix': 'Write it as {want}',
        'doc.lint.feedbackType': 'prevFrame is written as {have} here. It is the picture of the frame before, so it has to be a sampler2D or the trails can not work.',
        'doc.lint.audioType': 'iChannel0 is written as {have} here. It is the sound of the suit, so it has to be a sampler2D or the shader can not hear anything.',
        'doc.lint.sumType': '{name} is written as {have} here. The suit fills it with a running total, which is always a float. With another type both fins freeze.',
        'doc.lint.sumType.bpm': 'bpm is written as {have} here, but the suit sets the tempo as a float. With another type both fins can freeze.',
        'doc.lint.sumType.fix': 'Write it as float',
        'doc.lint.noTexture': 'The shader reads the texture {name}, but the animation gives it no picture or sound in config.yaml. On the suit it would show whatever was drawn last.',
        'doc.lint.noTexture.file': 'The picture {name} has no file yet. On the suit it would show whatever was drawn last.',
        'doc.lint.noTexture.sound': 'The shader listens to the sound, but the animation has no entry for it in config.yaml. An older engine is fine with that, a newer one leaves the shader deaf.',
        'doc.lint.noTexture.fixAudio': 'Give it the sound of the suit',
        'doc.lint.noTexture.fixImage': 'Add it as a picture',
        'doc.lint.sumNoBase': '{name} is the running total of {base}, but {base} is not a suit slider of this animation. So {name} never moves.',
        'doc.lint.sumNoBase.type': '{name} is the running total of {base}, but {base} is not a plain number. So {name} never moves.',
        'doc.lint.sumNoBase.parts': 'The suit can add up one suit slider, or two with one underscore between them. It does not understand {name}, so it never moves.',
        'doc.lint.sumNoBase.fix': 'Add the suit slider {base}',
        'doc.lint.noSlider': '{name} has no suit slider in config.yaml. On the suit it keeps the value an earlier animation left behind, so the look changes from one time to the next.',
        'doc.lint.noSlider.type': '{name} is of type {type}. The suit can only fill float, int, vec2, vec3 and vec4, so nothing ever sets it.',
        'doc.lint.noSlider.fix': 'Add the suit slider {name}',
        'doc.lint.underscore': 'The name {name} has an underscore. The suit reads an underscore as "times" when it adds things up, and the web page of the suit trips over it. Use a name like {better}.',
        'doc.lint.shadertoyName': '{name} is a Shadertoy name. The suit never fills it, so it stays at 0.',
        'doc.lint.shadertoyName.frame': '{name} is a Shadertoy name. The suit never fills it, so it stays at 0. The suit counts frames in "frame".',
        'doc.lint.fragCoord': 'gl_FragCoord is not the same on both fins: on the right fin it can start at 720 instead of 0. Use v_fragCoord, which starts at 0 on each fin.',
        'doc.lint.fragCoord.fix': 'Use v_fragCoord',
        'doc.lint.eventsScale': 'This shader talks to the suit with @events, and the suit only listens at render scale 1. This animation runs at {scale}.',
        'doc.lint.eventsScale.fix': 'Set the render scale to 1',
        'doc.lint.audioTop': 'AUDIO_TOP_HZ is {have} in this file, but the suit listens up to {want} Hz (audio_capture.max_freq_hz). The sound would be read at the wrong pitches.',
        'doc.lint.audioTop.fix': 'Set it to {want}',
        'doc.lint.unusedSlider': 'The suit slider {name} is in config.yaml, but the shader never reads it. Moving it does nothing.',
        'doc.lint.unusedSlider.fix': 'Remove the suit slider {name}',
        'doc.lint.versionLine': 'The #version line is on line {line}, not on line 1. The suit is fine with that, a browser is not, so the preview moves it up.',
        'doc.lint.versionLine.fix': 'Move it to line 1',
        'doc.lint.oldRenderer': 'The renderer in this engine folder is an older one. It can not do this yet: {what}. On the suit those parts stand still or look wrong until it is updated.',
        'doc.lint.oldRenderer.boop': 'boops ({name})',
        'doc.lint.oldRenderer.sums': 'running totals ({name})',
        'doc.lint.oldRenderer.trails': 'trails ({name})',
        'doc.lint.oldRenderer.pictures': 'pictures ({name})',
        'doc.lint.oldRenderer.events': 'messages to the visor (@events)',
        'doc.lint.oldRenderer.inputs': 'faces, sensors and the date ({name})',
        'doc.lint.oldRenderer.rainbow': 'rainbow sliders',
        'doc.lint.oldRenderer.suitColour': 'the suit colour',
        'doc.lint.feedbackCost': 'This shader reads prevFrame. The suit then draws the whole square instead of the round screen and keeps every frame, which costs more.'
    });

    var doc = SM.doc = {};

    // the words that say a file was made by this tool. They are never translated.
    var MADE_WITH = 'Made with the shader maker, format 1';
    var RESERVED = ['inputs from the suit', 'suit sliders', 'kit', 'signals', 'background', 'finish'];
    var NAME_RE = /^[A-Za-z][A-Za-z0-9 ]*$/;
    var CONFIG_TYPES = ['float', 'int', 'vec2', 'vec3', 'vec4'];
    var FEEDBACK = SM.engine.feedbackSampler;
    var AUDIO = 'iChannel0';
    // the column the comments behind the uniform lines start in, when they fit
    var COMMENT_COLUMN = 31;

    var GL_TYPES = ('void float int uint bool vec2 vec3 vec4 ivec2 ivec3 ivec4 uvec2 uvec3 uvec4 bvec2 bvec3 bvec4 ' +
        'mat2 mat3 mat4 mat2x2 mat2x3 mat2x4 mat3x2 mat3x3 mat3x4 mat4x2 mat4x3 mat4x4 sampler2D sampler3D samplerCube ' +
        'sampler2DArray sampler2DShadow samplerCubeShadow sampler2DArrayShadow isampler2D isampler3D isamplerCube ' +
        'isampler2DArray usampler2D usampler3D usamplerCube usampler2DArray').split(' ');
    var DECL_RE = new RegExp('\\b(?:' + GL_TYPES.join('|') + ')\\b(?:\\s*\\[[^\\]]*\\])?\\s+([A-Za-z_][A-Za-z0-9_]*)', 'g');
    var WORD_RE = /(\d[\w.]*)|(\.\s*[A-Za-z_]\w*)|([A-Za-z_]\w*)/g;

    function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
    function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
    function isBlank(s) { return !/\S/.test(s); }

    // whatever comes in as the text of a file, as a string
    function asText(x) {
        if (typeof x === 'string') { return x; }
        if (x === undefined || x === null) { return ''; }
        try { return String(x); } catch (e) { return ''; }
    }

    // What a function that must never be in the way of the page gives back
    // when something in it broke: the neutral answer, with the error on it.
    function unharmed(answer, error) {
        Object.defineProperty(answer, 'crash', { enumerable: false, value: error });
        return answer;
    }

    // An edit that can not be done says so with an Error that has a code. as
    // is the code when the words have a key of their own.
    function fail(code, vars, as) {
        var e = new Error(SM.t('doc.error.' + code, vars));
        e.code = as || code;
        return e;
    }

    // ---- reading text: comments, lines, braces

    // The text with every comment turned into spaces, so it has the same length
    // and the same line breaks. lineComments maps the place where a // comment
    // starts to the place where it ends.
    function maskComments(text) {
        var out = [];
        var lineComments = {};
        var n = text.length;
        var i = 0;
        var from = 0;
        function blank(a, b) {
            out.push(text.slice(from, a));
            out.push(text.slice(a, b).replace(/[^\n\r]/g, ' '));
            from = b;
        }
        while (i < n) {
            var ch = text.charCodeAt(i);
            if (ch === 47 && i + 1 < n) {
                var next = text.charCodeAt(i + 1);
                if (next === 47) {
                    var end = text.indexOf('\n', i);
                    if (end < 0) { end = n; }
                    if (end > i && text.charCodeAt(end - 1) === 13) { end--; }
                    lineComments[i] = end;
                    blank(i, end);
                    i = end;
                    continue;
                }
                if (next === 42) {
                    var close = text.indexOf('*/', i + 2);
                    close = close < 0 ? n : close + 2;
                    blank(i, close);
                    i = close;
                    continue;
                }
            }
            i++;
        }
        out.push(text.slice(from));
        return { code: out.join(''), lineComments: lineComments };
    }

    // where every line starts, as offsets into the text
    function lineStarts(text) {
        var starts = [0];
        var at = text.indexOf('\n');
        while (at >= 0) {
            starts.push(at + 1);
            at = text.indexOf('\n', at + 1);
        }
        return starts;
    }

    // the index (0 based) of the line an offset is on
    function lineAt(starts, offset) {
        var lo = 0, hi = starts.length - 1;
        while (lo < hi) {
            var mid = (lo + hi + 1) >> 1;
            if (starts[mid] <= offset) { lo = mid; } else { hi = mid - 1; }
        }
        return lo;
    }

    // A text cut into its lines, with what is needed to go from one to the other.
    function Lines(text) {
        var m = maskComments(text);
        this.text = text;
        this.code = m.code;
        this.lineComments = m.lineComments;
        this.starts = lineStarts(text);
        this.count = this.starts.length;
        this.eol = text.indexOf('\r\n') >= 0 ? '\r\n' : '\n';
    }
    // where line i ends, before its line break
    Lines.prototype.endOf = function (i) {
        var end = i + 1 < this.count ? this.starts[i + 1] - 1 : this.text.length;
        if (end > this.starts[i] && this.text.charCodeAt(end - 1) === 13) { end--; }
        return end;
    };
    // where the line after line i starts, or the end of the text
    Lines.prototype.after = function (i) { return i + 1 < this.count ? this.starts[i + 1] : this.text.length; };
    Lines.prototype.raw = function (i) { return this.text.slice(this.starts[i], this.endOf(i)); };
    Lines.prototype.bare = function (i) { return this.code.slice(this.starts[i], this.endOf(i)); };
    Lines.prototype.at = function (offset) { return lineAt(this.starts, offset); };
    // true when line i holds nothing at all
    Lines.prototype.empty = function (i) { return isBlank(this.raw(i)); };
    // true when line i holds a comment that starts with // and nothing else
    Lines.prototype.commentOnly = function (i) {
        var raw = this.raw(i);
        var lead = raw.length - raw.replace(/^\s+/, '').length;
        return own(this.lineComments, this.starts[i] + lead) && isBlank(this.bare(i));
    };
    // the words of the comment behind the code of line i, '' when there is none
    Lines.prototype.commentOf = function (i) {
        var bare = this.bare(i);
        var raw = this.raw(i);
        var at = bare.replace(/\s+$/, '').length;
        var rest = raw.slice(at).replace(/^\s+/, '');
        return rest.slice(0, 2) === '//' ? rest.slice(2).trim() : '';
    };

    // the names a piece of comment free code uses, without the parts behind a dot
    function wordsOf(code) {
        var found = {};
        var m;
        WORD_RE.lastIndex = 0;
        while ((m = WORD_RE.exec(code)) !== null) {
            if (m[3] !== undefined) { found[m[3]] = true; }
        }
        return found;
    }

    // the names a piece of comment free code declares: locals, parameters, functions
    function declaredIn(code) {
        var found = {};
        var m;
        DECL_RE.lastIndex = 0;
        while ((m = DECL_RE.exec(code)) !== null) {
            found[m[1]] = true;
            // the other names of "float a = 1.0, b = 2.0"
            var depth = 0;
            for (var i = DECL_RE.lastIndex; i < code.length; i++) {
                var ch = code.charAt(i);
                if (ch === '(' || ch === '[') { depth++; }
                else if (ch === ')' || ch === ']') { if (depth === 0) { break; } depth--; }
                else if (ch === ';' || ch === '{' || ch === '}') { break; }
                else if (ch === ',' && depth === 0) {
                    var more = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?=[=,;\[])/.exec(code.slice(i + 1, i + 200));
                    if (more) { found[more[1]] = true; }
                }
            }
        }
        return found;
    }

    function minus(a, b) {
        var out = {};
        Object.keys(a).forEach(function (k) { if (!own(b, k)) { out[k] = true; } });
        return out;
    }

    function addAll(into, from) {
        Object.keys(from).forEach(function (k) { into[k] = true; });
        return into;
    }

    // Comment free code from `from` to `to`, cut into its statements. One ends
    // at a semicolon outside brackets, or at the bracket that closes its block.
    function statements(code, from, to) {
        var out = [];
        var i = from;
        while (i < to) {
            while (i < to && /\s/.test(code.charAt(i))) { i++; }
            if (i >= to) { break; }
            var start = i;
            if (code.charAt(i) === '#') {
                var eol = code.indexOf('\n', i);
                if (eol < 0 || eol > to) { eol = to; }
                out.push({ start: start, end: eol, pre: true, block: false, open: false });
                i = eol;
                continue;
            }
            var round = 0, curly = 0, block = false, firstCurly = -1;
            for (; i < to; i++) {
                var ch = code.charAt(i);
                if (ch === '(' || ch === '[') { round++; }
                else if (ch === ')' || ch === ']') { if (round > 0) { round--; } }
                else if (ch === '{') {
                    if (firstCurly < 0) { firstCurly = i; }
                    curly++;
                    block = true;
                } else if (ch === '}') {
                    if (curly === 0) { i++; break; }
                    curly--;
                    if (curly === 0) {
                        var j = i + 1;
                        while (j < to && /\s/.test(code.charAt(j))) { j++; }
                        if (code.charAt(j) === ';') { i = j + 1; break; }
                        // a struct or a block of uniforms goes on to its semicolon
                        if (!/^(?:struct\b|layout\b|uniform\s+[A-Za-z_]\w*\s*\{)/.test(code.slice(start, firstCurly + 1))) { i++; break; }
                    }
                } else if (ch === ';' && round === 0 && curly === 0) { i++; break; }
            }
            out.push({ start: start, end: i, pre: false, block: block, open: curly > 0, firstCurly: firstCurly });
        }
        return out;
    }

    // What a run of statements reads from outside of it. Names declared in a
    // block stay inside that block, names declared between the blocks are
    // known to all of them. skip(statement) leaves a statement out.
    function readsOf(code, from, to, known, skip) {
        var reads = {};
        var top = addAll({}, known || {});
        statements(code, from, to).forEach(function (s) {
            if (skip && skip(s)) { return; }
            var text = code.slice(s.start, s.end);
            var declared = declaredIn(text);
            var words = wordsOf(text);
            if (s.block) { addAll(reads, minus(words, declared)); }
            else { addAll(reads, words); addAll(top, declared); }
        });
        return minus(reads, top);
    }

    var QUALIFIERS = '(?:(?:const|highp|mediump|lowp|flat|smooth|centroid|invariant)\\s+)*';
    var FUNC_RE = new RegExp('^' + QUALIFIERS + '([A-Za-z_]\\w*)\\s+([A-Za-z_]\\w*)\\s*\\(');
    var UNIFORM_RE = /^uniform\s+(?:(?:highp|mediump|lowp)\s+)?([A-Za-z_]\w*)\b/;

    // The statements outside of every function, each with what it is.
    function topItems(L) {
        var code = L.code;
        return statements(code, 0, code.length).map(function (s) {
            var text = code.slice(s.start, s.end);
            var item = { start: s.start, end: s.end, kind: 'other', names: [], open: s.open };
            var m;
            if (s.pre) {
                m = /^#\s*define\s+([A-Za-z_]\w*)/.exec(text);
                if (m) { item.kind = 'define'; item.names = [m[1]]; }
                else if (/^#\s*version\b/.test(text)) { item.kind = 'version'; }
                else { item.kind = 'pre'; }
                return item;
            }
            m = UNIFORM_RE.exec(text);
            if (m && !s.block) {
                item.kind = 'uniform';
                item.type = m[1];
                item.typeStart = s.start + m[0].length - m[1].length;
                item.typeEnd = s.start + m[0].length;
                var rest = text.slice(m[0].length).replace(/;\s*$/, '');
                var depth = 0, piece = '';
                var pieces = [];
                for (var i = 0; i < rest.length; i++) {
                    var ch = rest.charAt(i);
                    if (ch === '(' || ch === '[') { depth++; }
                    else if (ch === ')' || ch === ']') { depth--; }
                    if (ch === ',' && depth === 0) { pieces.push(piece); piece = ''; } else { piece += ch; }
                }
                pieces.push(piece);
                item.arrays = [];
                pieces.forEach(function (p) {
                    var d = /^\s*([A-Za-z_]\w*)\s*(\[[^\]]*\])?/.exec(p);
                    if (d) { item.names.push(d[1]); item.arrays.push(!!d[2]); }
                });
                return item;
            }
            if (/^uniform\b/.test(text)) { return item; }
            m = FUNC_RE.exec(text);
            if (m && s.block && s.firstCurly > 0 && text.slice(0, s.firstCurly - s.start).indexOf(')') > 0 &&
                !/[=;]/.test(text.slice(0, s.firstCurly - s.start))) {
                item.kind = 'func';
                item.names = [m[2]];
                item.paramsStart = s.start + m[0].length;
                item.bodyStart = s.firstCurly + 1;
                item.bodyEnd = s.open ? s.end : s.end - 1;
                return item;
            }
            if (/^(?:in|out|precision|layout|struct)\b/.test(text)) { return item; }
            var declared = Object.keys(declaredIn(text));
            if (declared.length && !s.block) { item.kind = 'decl'; item.names = declared; }
            return item;
        });
    }

    // how deep in curly brackets every line starts
    function depthOfLines(L) {
        var depths = new Array(L.count);
        var code = L.code;
        var depth = 0, line = 0;
        depths[0] = 0;
        for (var i = 0; i < code.length; i++) {
            var ch = code.charCodeAt(i);
            if (ch === 123) { depth++; }
            else if (ch === 125) { depth--; }
            else if (ch === 10) { depths[++line] = depth; }
        }
        return depths;
    }

    // the '}' that closes the '{' at `open`, or -1
    function closerOf(code, open, limit) {
        var depth = 0;
        for (var i = open; i < limit; i++) {
            var ch = code.charCodeAt(i);
            if (ch === 123) { depth++; }
            else if (ch === 125) { depth--; if (depth === 0) { return i; } }
        }
        return -1;
    }

    var MARKER_RE = /^\s*\/\/ ?---- +(\S.*?)\s*$/;
    var SPEC_LINE_RE = /^\s*\/\/\s*@layer\b/;
    var OPEN_RE = /^\{$/;
    var OFF_RE = /^if\s*\(\s*false\s*\)\s*\{$/;
    var NUMBER = '-?(?:\\d+\\.?\\d*|\\.\\d+)';
    var NUMBER_RE = new RegExp('^' + NUMBER + '$');

    // the words of a "// ---- name: note" line, or null when the line is not one
    function markerOf(L, i) {
        if (!L.commentOnly(i)) { return null; }
        var m = MARKER_RE.exec(L.raw(i));
        if (!m) { return null; }
        var text = m[1];
        var cut = text.search(/[:(]/);
        var head = (cut < 0 ? text : text.slice(0, cut)).trim().toLowerCase().replace(/\s+/g, ' ');
        var colon = text.indexOf(':');
        return {
            line: i,
            name: (colon < 0 ? text : text.slice(0, colon)).trim(),
            note: colon < 0 ? '' : text.slice(colon + 1).trim(),
            reserved: RESERVED.indexOf(head) >= 0 ? head : null
        };
    }

    // ---- what a slider looks like for a number the catalogue does not know

    function niceStep(span) {
        var raw = span / 100;
        if (!(raw > 0)) { return 0.01; }
        var power = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
        var lead = raw / power;
        return Number(((lead < 1.5 ? 1 : (lead < 3.5 ? 2 : (lead < 7.5 ? 5 : 10))) * power).toPrecision(6));
    }

    function niceTop(x) {
        if (!(x > 0)) { return 1; }
        var power = Math.pow(10, Math.floor(Math.log(x) / Math.LN10));
        var lead = x / power;
        return Number(((lead <= 1 ? 1 : (lead <= 2 ? 2 : (lead <= 5 ? 5 : 10))) * power).toPrecision(6));
    }

    function guessMeta(k, rate) {
        var help = k.help;
        var min, max;
        var hint = new RegExp('^(' + NUMBER + ')\\s*\\.\\.\\s*(' + NUMBER + ')(?:\\s+|$)(.*)$').exec(help);
        if (hint && Number(hint[1]) < Number(hint[2])) {
            min = Number(hint[1]);
            max = Number(hint[2]);
            help = hint[3].trim();
        } else if (k.type === 'bool') {
            min = 0;
            max = 1;
        } else if (k.type === 'vec3') {
            var top = Math.max.apply(null, k.value.map(Math.abs));
            min = Math.min.apply(null, k.value) < 0 ? -niceTop(top) : 0;
            max = top > 1 ? niceTop(top) : 1;
        } else {
            var parts = [].concat(k.value);
            var far = Math.max.apply(null, parts.map(Math.abs));
            var low = Math.min.apply(null, parts);
            if (k.type === 'int') {
                max = Math.max(10, niceTop(2 * far));
                min = low < 0 ? -max : 0;
            } else if (k.type === 'vec2') {
                max = far <= 0.5 ? 0.5 : niceTop(far);
                min = -max;
            } else {
                max = far <= 1 ? 1 : niceTop(2 * far);
                min = low < 0 ? -max : 0;
            }
        }
        var label = util.camelToWords(k.name).replace(/_/g, ' ');
        return {
            label: cap(label), help: help, min: min, max: max,
            step: k.type === 'int' || k.type === 'bool' ? 1 : niceStep(max - min),
            handle: undefined, rate: rate
        };
    }

    // "(knob * iTime)", the way a number that multiplies time is written
    function rateIdiom(name) {
        return new RegExp('\\([ \\t]*' + name + '[ \\t]*\\*[ \\t]*iTime[ \\t]*\\)', 'g');
    }

    // ---- parse: text -> Doc

    function readUniforms(L, items) {
        var list = [];
        items.forEach(function (item) {
            if (item.kind !== 'uniform') { return; }
            var first = L.at(item.start);
            var last = L.at(Math.max(item.start, item.end - 1));
            var alone = item.names.length === 1 && first === last &&
                isBlank(L.text.slice(L.starts[first], item.start)) && isBlank(L.code.slice(item.end, L.endOf(last)));
            item.names.forEach(function (name, n) {
                list.push({
                    name: name, type: item.type, line: first + 1, comment: L.commentOf(last), sampler: /sampler/.test(item.type),
                    array: item.arrays[n], alone: alone, single: item.names.length === 1, start: item.start, end: item.end,
                    typeStart: item.typeStart, typeEnd: item.typeEnd
                });
            });
        });
        return list;
    }

    // the first comment line of the file, before any code, as {line, words}. line is -1 when there is none
    function titleOf(L) {
        var none = { line: -1, words: '' };
        for (var i = 0; i < L.count; i++) {
            var bare = L.bare(i).trim();
            if (bare) {
                if (bare.charAt(0) === '#' || /^precision\b[^;]*;$/.test(bare)) { continue; }
                return none;
            }
            if (!L.commentOnly(i)) { continue; }
            if (markerOf(L, i)) { return none; }
            var words = L.raw(i).trim().replace(/^\/\/+\s*/, '').trim();
            return words.indexOf(MADE_WITH) >= 0 ? none : { line: i, words: words };
        }
        return none;
    }

    function hasMadeWith(L) {
        var at = L.text.indexOf(MADE_WITH);
        while (at >= 0) {
            if (L.code.charAt(at) === ' ') { return true; }
            at = L.text.indexOf(MADE_WITH, at + 1);
        }
        return false;
    }

    // what the whole file reads: every function, with its own names left out
    function readsOfItems(L, items, skipItem, skipInMain) {
        var reads = {};
        items.forEach(function (item) {
            if (skipItem && skipItem(item)) { return; }
            if (item.kind === 'func') {
                var params = declaredIn(L.code.slice(item.paramsStart, item.bodyStart));
                var isMain = item.names[0] === 'main';
                addAll(reads, readsOf(L.code, item.bodyStart, item.bodyEnd, params, isMain ? skipInMain : null));
            } else if (item.kind === 'decl' || item.kind === 'define') {
                var text = L.code.slice(item.start, item.end);
                var mine = {};
                item.names.forEach(function (n) { mine[n] = true; });
                addAll(reads, minus(wordsOf(text), mine));
            }
        });
        return reads;
    }

    function readKnobs(L, from, to, spec, blockCode) {
        var known = {};
        if (spec) {
            try { blocks.allKnobs(spec).forEach(function (k) { known[k.name] = k; }); } catch (e) { known = {}; }
        }
        var knobs = [];
        for (var i = from; i < to; i++) {
            if (L.empty(i)) { continue; }
            var raw = L.raw(i);
            var k = /^const\b/.test(L.bare(i).trim()) ? blocks.parseKnobLine(raw) : null;
            if (!k) { break; }
            var at = L.starts[i] + raw.indexOf(k.literal, raw.indexOf('=') + 1);
            var knob = {
                name: k.name, type: k.type, value: blocks.parseValue(k.type, k.literal), literal: k.literal,
                start: at, end: at + k.literal.length, line: i + 1, help: k.help, meta: null
            };
            var cat = own(known, k.name) && known[k.name].type === k.type ? known[k.name] : null;
            knob.meta = cat ?
                { label: cat.label, help: cat.help, min: cat.min, max: cat.max, step: cat.step, handle: cat.handle, rate: !!cat.rate } :
                guessMeta(knob, rateIdiom(k.name).test(blockCode));
            knobs.push(knob);
        }
        return knobs;
    }

    // One layer that starts at the marker line `mark`, or null when no block follows it.
    function readLayer(L, depths, mark, lastLine) {
        var specLine = -1;
        var j = mark.line + 1;
        for (; j < lastLine; j++) {
            if (L.empty(j)) { continue; }
            if (!L.commentOnly(j) || markerOf(L, j)) { break; }
            if (specLine < 0 && SPEC_LINE_RE.test(L.raw(j))) { specLine = j; }
        }
        if (j >= lastLine || depths[j] !== 1) { return null; }
        var opener = L.bare(j).trim();
        var off = OFF_RE.test(opener);
        if (!off && !OPEN_RE.test(opener)) { return null; }
        var open = L.code.indexOf('{', L.starts[j]);
        var close = closerOf(L.code, open, L.starts[lastLine]);
        if (close < 0) { return null; }
        var last = L.at(close);
        if (L.bare(last).trim() !== '}') { return null; }

        var start = L.starts[mark.line];
        var end = L.endOf(last);
        var spec = null;
        var kind = 'code';
        if (specLine >= 0) {
            spec = blocks.parseSpecLine(L.raw(specLine));
            var word = /@layer\s+([A-Za-z]\w*)/.exec(L.raw(specLine));
            if (spec) { kind = spec.kind; } else if (word && own(blocks.kinds, word[1])) { kind = word[1]; }
        }
        // code wins: the block says whether the layer is switched off, not the word
        if (spec) { spec.off = off; }
        var layer = {
            name: mark.name, note: mark.note, index: 0, start: start, end: end, line: mark.line + 1, endLine: last + 1,
            spec: spec, kind: kind, managed: false, off: off,
            knobs: readKnobs(L, j + 1, last, spec, L.code.slice(open, close)),
            text: L.text.slice(start, end),
            specLine: specLine < 0 ? 0 : specLine + 1, openLine: j + 1
        };
        if (spec) {
            try {
                var values = {};
                layer.knobs.forEach(function (k) { if (!own(values, k.name)) { values[k.name] = k.literal; } });
                var printed = blocks.printChunk({ name: layer.name, note: layer.note, spec: spec, values: values });
                layer.managed = blocks.sameCode(L.code.slice(start, end), maskComments(printed).code);
            } catch (e) { layer.managed = false; }
        }
        return layer;
    }

    function read(text) {
        var L = new Lines(text);
        var items = topItems(L);
        var depths = depthOfLines(L);
        var uniforms = readUniforms(L, items);
        var out = {
            text: text, format: 0, problems: [], title: titleOf(L).words, uniforms: uniforms,
            usesEvents: text.indexOf('@events') >= 0, usesFeedback: false, background: null, layers: [],
            sections: { inputs: 0, sliders: 0, kit: 0, signals: 0, background: 0, finish: 0 }
        };
        // what the code reads from outside: the names it uses and does not make itself
        var defined = {};
        items.forEach(function (item) {
            if (item.kind === 'func' || item.kind === 'decl' || item.kind === 'define') {
                item.names.forEach(function (n) { defined[n] = true; });
            }
        });
        var inner = { L: L, items: items, depths: depths, main: null, col: null, marks: {}, reads: minus(readsOfItems(L, items), defined) };
        Object.defineProperty(out, '_', { enumerable: false, value: inner });
        out.usesFeedback = !!inner.reads[FEEDBACK] && uniforms.some(function (u) { return u.name === FEEDBACK && u.sampler; });

        var main = null;
        items.forEach(function (item) {
            if (!main && item.kind === 'func' && item.names[0] === 'main' && !item.open &&
                /^void\b/.test(L.code.slice(item.start, item.bodyStart))) { main = item; }
        });
        var mainLine = main ? L.at(main.start) : L.count;
        var i, mark;
        var topKeys = { 'inputs from the suit': 'inputs', 'suit sliders': 'sliders', 'kit': 'kit' };
        for (i = 0; i < mainLine; i++) {
            if (depths[i] !== 0) { continue; }
            mark = markerOf(L, i);
            if (mark && mark.reserved && own(topKeys, mark.reserved) && !own(inner.marks, topKeys[mark.reserved])) {
                inner.marks[topKeys[mark.reserved]] = i;
            }
        }

        var made = hasMadeWith(L);
        var col = null;
        var finish = -1;
        var marks = [];
        if (main) {
            inner.main = { start: main.start, end: main.end, bodyStart: main.bodyStart, bodyEnd: main.bodyEnd, line: mainLine, endLine: L.at(main.bodyEnd) };
            statements(L.code, main.bodyStart, main.bodyEnd).some(function (s) {
                var st = L.code.slice(s.start, s.end);
                var m = /^vec3\s+col\s*=\s*(vec3\s*\(([^;]*)\))\s*;$/.exec(st);
                if (!m) { return false; }
                var at = s.start + st.indexOf(m[1], st.indexOf('='));
                var parts = m[2].split(',').map(function (p) { return p.trim(); });
                var rgb = null;
                if (parts.every(function (p) { return NUMBER_RE.test(p); })) {
                    if (parts.length === 3) { rgb = parts.map(Number); }
                    else if (parts.length === 1) { rgb = [Number(parts[0]), Number(parts[0]), Number(parts[0])]; }
                }
                col = { start: s.start, end: s.end, line: L.at(s.start), lastLine: L.at(s.end - 1), literalStart: at, literalEnd: at + m[1].length, rgb: rgb };
                return true;
            });
            for (i = mainLine + 1; i < inner.main.endLine; i++) {
                if (depths[i] !== 1) { continue; }
                mark = markerOf(L, i);
                if (!mark) { continue; }
                marks.push(mark);
                if (mark.reserved === 'signals' && !own(inner.marks, 'signals')) { inner.marks.signals = i; }
                if (mark.reserved === 'background' && !own(inner.marks, 'background')) { inner.marks.background = i; }
                if (mark.reserved === 'finish' && finish < 0 && col && i > col.lastLine) { finish = i; }
            }
        }
        if (finish >= 0) { inner.marks.finish = finish; }
        inner.col = col;
        Object.keys(inner.marks).forEach(function (k) { out.sections[k] = inner.marks[k] + 1; });

        if (!made) { return out; }
        if (!main) { out.problems.push(SM.t('doc.problem.noMain')); }
        else if (!col) { out.problems.push(SM.t('doc.problem.noCol')); }
        else if (finish < 0) { out.problems.push(SM.t('doc.problem.noFinish')); }
        if (out.problems.length) { return out; }

        out.format = 1;
        if (col.rgb) { out.background = { rgb: col.rgb, start: col.literalStart, end: col.literalEnd }; }
        var done = col.lastLine;
        marks.forEach(function (m) {
            if (m.reserved || m.line <= done || m.line >= finish) { return; }
            var layer = readLayer(L, depths, m, finish);
            if (!layer) { return; }
            layer.index = out.layers.length;
            out.layers.push(layer);
            done = layer.endLine - 1;
        });
        return out;
    }

    // text -> Doc. Any text is fine: a file the tool did not make has no layers.
    doc.parse = function (text) {
        text = asText(text);
        try {
            return read(text);
        } catch (e) {
            var out = {
                text: text, format: 0, problems: [SM.t('doc.problem.crash')], title: '', uniforms: [],
                usesEvents: text.indexOf('@events') >= 0, usesFeedback: false, background: null, layers: [],
                sections: { inputs: 0, sliders: 0, kit: 0, signals: 0, background: 0, finish: 0 }
            };
            var inner = { L: null, items: [], depths: [], main: null, col: null, marks: {}, reads: {} };
            try { inner.L = new Lines(text); } catch (e2) { inner.L = null; }
            Object.defineProperty(out, '_', { enumerable: false, value: inner });
            return unharmed(out, e);
        }
    };

    // ---- the text the tool writes

    function pad(text, column) {
        while (text.length < column) { text += ' '; }
        return text;
    }

    var MARK = {
        inputs: '// ---- inputs from the suit',
        kit: '// ---- kit',
        signals: '    // ---- signals',
        finish: '    // ---- finish'
    };
    function slidersMark() { return '// ---- suit sliders (' + SM.t('doc.file.sliders') + ')'; }

    // "uniform float x", "uniform vec2  x": the types are padded so the names line up
    function declOf(type, name) { return 'uniform ' + pad(type, 5) + ' ' + name + ';'; }

    function withComment(decl, comment, column) {
        return comment ? pad(decl, Math.max(column || COMMENT_COLUMN, decl.length + 2)) + '// ' + comment : decl;
    }

    // A name that ends in Phase or Cycles, read the way the engine reads it.
    // parts is null when the engine would not understand the name.
    function sumOf(name) {
        if (/Phase$/.test(name) && name.length > 5) {
            var parts = name.slice(0, -5).split('_');
            var ok = parts.length <= 2 && parts.every(function (p) { return !!p; });
            return { kind: 'phase', parts: ok ? parts : null };
        }
        if (/Cycles$/.test(name) && name.length > 6) { return { kind: 'cycles', parts: [name.slice(0, -6)] }; }
        return null;
    }

    // the comment the tool writes behind the declaration of a uniform
    function commentFor(name, picture) {
        if (own(SM.engine.builtins, name)) { return SM.engine.builtins[name].help; }
        if (name === AUDIO) { return SM.t('doc.file.sound'); }
        if (name === FEEDBACK) { return SM.t('doc.file.feedback'); }
        if (picture) { return SM.t('doc.file.picture'); }
        if (name === 'bpmPhase') { return SM.t('doc.file.bpmPhase'); }
        var sum = sumOf(name);
        if (!sum || !sum.parts) { return ''; }
        if (sum.kind === 'cycles') { return SM.t('doc.file.cycles', { name: sum.parts[0] }); }
        return sum.parts.length === 2 ? SM.t('doc.file.phase2', { a: sum.parts[0], b: sum.parts[1] }) :
            SM.t('doc.file.phase', { name: sum.parts[0] });
    }

    function cleanTitle(title) {
        var t = String(title === undefined || title === null ? '' : title).replace(/\s+/g, ' ').trim().replace(/^[-\s]+/, '');
        return t || SM.t('doc.file.untitled');
    }

    // a colour as the file holds it. What is not a number counts as 0.
    function rgbText(rgb) { return blocks.formatValue('vec3', Array.isArray(rgb) ? rgb : [0, 0, 0]); }

    // a tool-made file with no layer in it
    function blankText(title, rgb) {
        return [
            '#version 300 es',
            'precision highp float;',
            '',
            '// ' + cleanTitle(title),
            '// ' + MADE_WITH + '. ' + SM.t('doc.file.intro1'),
            '// ' + SM.t('doc.file.intro2'),
            '',
            MARK.inputs,
            withComment(declOf('float', 'iTime'), commentFor('iTime')),
            withComment(declOf('vec2', 'iResolution'), commentFor('iResolution')),
            '',
            slidersMark(),
            '',
            'in vec2 v_fragCoord;',
            'out vec4 fragColor;',
            '',
            'const float TAU = 6.28318530718;',
            '',
            MARK.kit,
            '',
            'void main() {',
            '    vec2 res = iResolution.xy;',
            '    vec2 uv = (v_fragCoord - 0.5 * res) / res.y;   // ' + SM.t('doc.file.uv'),
            '    float r = length(uv);',
            '    float aa = 1.5 / res.y;',
            '',
            MARK.signals,
            '',
            '    // ---- background',
            '    vec3 col = ' + rgbText(rgb) + ';',
            '',
            MARK.finish,
            '    col *= smoothstep(0.5, 0.49, r);               // ' + SM.t('doc.file.edge'),
            '    fragColor = vec4(col, 1.0);',
            '}',
            ''
        ].join('\n');
    }

    // ---- what a file uses, and which of its lines are still the tool's own

    var squeezedKit = {};
    function kitCode(id) {
        if (!own(squeezedKit, id)) { squeezedKit[id] = blocks.squeeze(maskComments(kit.functions[id].text).code); }
        return squeezedKit[id];
    }
    var TOP_HZ_RE = /^const float AUDIO_TOP_HZ = (-?\d+\.?\d*) ;$/;

    // true when a piece of code sits on lines of its own
    function wholeLines(L, start, end) {
        var first = L.at(start);
        var last = L.at(Math.max(start, end - 1));
        return isBlank(L.text.slice(L.starts[first], start)) && isBlank(L.code.slice(end, L.endOf(last)));
    }

    // the first of the comment lines that sit right above a line, down to `floor`
    function leadOf(L, line, floor) {
        var i = line;
        while (i - 1 > floor && L.commentOnly(i - 1) && !markerOf(L, i - 1)) { i--; }
        return i;
    }

    function study(D) {
        var inner = D._;
        var L = inner.L;
        var code = L.code;
        var st = {
            kitItems: [], signalLines: [], defined: {}, foreign: {}, mainNames: {},
            used: {}, reads: {}, wantKit: {}, wantSignal: {}, sums: {}, bases: {}
        };
        var ownItems = [];
        var ownSignals = {};

        inner.items.forEach(function (item) {
            if (item.kind !== 'func' && item.kind !== 'decl' && item.kind !== 'define') { return; }
            var name = item.names[0];
            var mine = false;
            if (item.names.length === 1 && item.kind !== 'define' && own(kit.functions, name)) {
                var sq = blocks.squeeze(code.slice(item.start, item.end));
                mine = (name === 'AUDIO_TOP_HZ' ? TOP_HZ_RE.test(sq) : sq === kitCode(name)) && wholeLines(L, item.start, item.end);
                st.kitItems.push({ id: name, item: item, own: mine, line: L.at(item.start) });
            }
            if (mine) { ownItems.push(item); }
            item.names.forEach(function (n) {
                st.defined[n] = true;
                if (!mine) { st.foreign[n] = true; }
            });
        });

        var readsMain = {};
        if (inner.main) {
            statements(code, inner.main.bodyStart, inner.main.bodyEnd).forEach(function (s) {
                if (s.block) { return; }
                var text = code.slice(s.start, s.end);
                var m = /^float\s+([A-Za-z_]\w*)\s*=/.exec(text);
                if (m && own(kit.signals, m[1])) {
                    var mine = blocks.squeeze(text) === blocks.squeeze(kit.signals[m[1]].code) && wholeLines(L, s.start, s.end) &&
                        L.at(s.start) === L.at(s.end - 1);
                    st.signalLines.push({ id: m[1], line: L.at(s.start), own: mine });
                    if (mine) { ownSignals[s.start] = true; return; }
                }
                addAll(st.mainNames, declaredIn(text));
            });
            readsMain = readsOf(code, inner.main.bodyStart, inner.main.bodyEnd, {}, function (s) { return ownSignals[s.start] === true; });
        }
        var readsElse = readsOfItems(L, inner.items, function (item) {
            return ownItems.indexOf(item) >= 0 || (inner.main && item.start === inner.main.start);
        });
        var usedMain = minus(readsMain, st.foreign);
        st.used = addAll(minus(readsElse, st.foreign), usedMain);
        addAll(st.reads, st.used);

        // reads is everything the file reads once it is settled: what the
        // code above uses, plus what the tool's own helpers and signals use
        function mark(list) { list.forEach(function (n) { st.reads[n] = true; }); }
        function needKit(id) {
            if (!own(kit.functions, id) || st.wantKit[id] || st.foreign[id]) { return; }
            st.wantKit[id] = true;
            var item = kit.functions[id];
            item.deps.forEach(needKit);
            mark(item.builtins);
            mark(item.uses.suit);
            mark(item.uses.sampler);
        }
        function needSignal(id) {
            if (!own(kit.signals, id) || st.wantSignal[id] || st.mainNames[id]) { return; }
            st.wantSignal[id] = true;
            var deps = kit.signals[id].deps;
            deps.signals.forEach(needSignal);
            deps.kit.forEach(needKit);
            var words = wordsOf(kit.signals[id].code);
            delete words[id];
            addAll(st.reads, words);
        }
        Object.keys(st.used).forEach(needKit);
        Object.keys(usedMain).forEach(needSignal);

        Object.keys(st.reads).forEach(function (n) {
            var sum = sumOf(n);
            if (!sum) { return; }
            st.sums[n] = sum;
            (sum.parts || []).forEach(function (p) { st.bases[p] = true; });
        });
        return st;
    }

    // true when the code reads a suit slider, by its name or through one of its sums
    function readsSetting(st, name) { return !!st.reads[name] || !!st.bases[name]; }

    // ---- settle, one small step at a time. Each step gives the new text, or
    // null when it has nothing left to do.

    function splice(L, at, remove, lines) {
        var arr = L.text.split('\n');
        var cr = L.eol === '\r\n' ? '\r' : '';
        var args = [at, remove].concat((lines || []).map(function (l) { return l + cr; }));
        Array.prototype.splice.apply(arr, args);
        return arr.join('\n');
    }

    function kitSection(D) {
        var inner = D._;
        var mark = own(inner.marks, 'kit') ? inner.marks.kit : -1;
        return { mark: mark, end: inner.main ? leadOf(inner.L, inner.main.line, mark) : inner.L.count };
    }

    // The top of the sound the suit listens to, as the options say. A number
    // that makes no sense counts as not given, and the usual one is used.
    function topHzOf(opts) {
        var hz = opts ? opts.audioTopHz : undefined;
        return typeof hz === 'number' && hz > 20 && hz <= 1e6 ? hz : kit.audioTopHz;
    }

    function kitStep(D, st, opts) {
        var L = D._.L;
        var sec = kitSection(D);
        var order = Object.keys(kit.functions);
        var i, k;
        // a helper nobody uses any more goes, when it is still the tool's own text
        for (i = 0; i < st.kitItems.length; i++) {
            k = st.kitItems[i];
            if (!k.own || st.wantKit[k.id]) { continue; }
            var first = leadOf(L, k.line, sec.mark);
            var last = L.at(k.item.end - 1);
            var inside = sec.mark >= 0 && first > sec.mark && last < sec.end;
            var next = last + 1;
            while (next < L.count && L.empty(next)) { next++; }
            if (inside && next < sec.end) { return splice(L, first, next - first); }
            if (first > 0 && L.empty(first - 1) && (inside || (last + 1 < L.count && L.empty(last + 1)))) {
                return splice(L, first - 1, last - first + 2);
            }
            return splice(L, first, last - first + 1);
        }
        // a helper the code uses and nobody wrote comes in, in the order of the catalogue
        for (i = 0; i < order.length; i++) {
            var id = order[i];
            if (!st.wantKit[id] || st.defined[id]) { continue; }
            var lines = kit.textOf(id, { audioTopHz: topHzOf(opts) }).split('\n');
            // in front of the first helper that comes later in the catalogue, wherever
            // that one sits: a helper only ever uses helpers that come before it
            var before = -1;
            for (var n = 0; n < st.kitItems.length; n++) {
                k = st.kitItems[n];
                if (order.indexOf(k.id) > i && (before < 0 || k.line < before)) { before = k.line; }
            }
            if (before >= 0) { return splice(L, leadOf(L, before, before > sec.mark ? sec.mark : -1), 0, lines.concat([''])); }
            if (sec.mark < 0) {
                var head = sec.end > 0 && !L.empty(sec.end - 1) ? [''] : [];
                return splice(L, sec.end, 0, head.concat([MARK.kit], lines, ['']));
            }
            var lastContent = sec.end - 1;
            while (lastContent > sec.mark && L.empty(lastContent)) { lastContent--; }
            var block = lastContent === sec.mark ? lines : [''].concat(lines);
            if (lastContent + 1 >= L.count || !L.empty(lastContent + 1)) { block = block.concat(['']); }
            return splice(L, lastContent + 1, 0, block);
        }
        return null;
    }

    function signalSection(D) {
        var inner = D._;
        var L = inner.L;
        var stop = inner.col.line;
        if (own(inner.marks, 'background') && inner.marks.background < stop) { stop = inner.marks.background; }
        var mark = own(inner.marks, 'signals') && inner.marks.signals < stop ? inner.marks.signals : -1;
        var end = stop;
        if (mark >= 0) {
            for (var i = mark + 1; i < stop; i++) {
                if (inner.depths[i] === 1 && markerOf(L, i)) { end = i; break; }
            }
        }
        return { mark: mark, end: end, stop: stop };
    }

    function signalStep(D, st) {
        var L = D._.L;
        var sec = signalSection(D);
        var order = Object.keys(kit.signals);
        var i, s;
        for (i = 0; i < st.signalLines.length; i++) {
            s = st.signalLines[i];
            if (s.own && !st.wantSignal[s.id]) { return splice(L, s.line, 1); }
        }
        for (i = 0; i < order.length; i++) {
            var id = order[i];
            if (!st.wantSignal[id]) { continue; }
            if (st.signalLines.some(function (x) { return x.id === id; })) { continue; }
            var line = '    ' + kit.signals[id].line;
            // in front of the first signal that comes later in the catalogue, it may need this one
            var before = -1;
            for (var n = 0; n < st.signalLines.length; n++) {
                s = st.signalLines[n];
                if (order.indexOf(s.id) > i && (before < 0 || s.line < before)) { before = s.line; }
            }
            if (before >= 0) { return splice(L, before, 0, [line]); }
            if (sec.mark < 0) { return splice(L, sec.stop, 0, [MARK.signals, line, '']); }
            var lastContent = sec.end - 1;
            while (lastContent > sec.mark && L.empty(lastContent)) { lastContent--; }
            var block = lastContent + 1 >= L.count || !L.empty(lastContent + 1) ? [line, ''] : [line];
            return splice(L, lastContent + 1, 0, block);
        }
        return null;
    }

    // ---- the config entry of the animation

    // a copy that keeps every field, also the ones that hold undefined
    function clone(o) {
        if (Array.isArray(o)) { return o.map(clone); }
        if (o && typeof o === 'object') {
            var out = {};
            Object.keys(o).forEach(function (k) { out[k] = clone(o[k]); });
            return out;
        }
        return o;
    }

    function copyAnimation(animation) {
        var a = animation && typeof animation === 'object' && !Array.isArray(animation) ? clone(animation) : {};
        if (!Array.isArray(a.uniforms)) { a.uniforms = []; }
        if (!Array.isArray(a.resources)) { a.resources = []; }
        return a;
    }

    function indexIn(list, name) {
        for (var i = 0; i < list.length; i++) {
            if (list[i] && list[i].name === name) { return i; }
        }
        return -1;
    }
    function uniformOf(a, name) { var i = indexIn(a.uniforms, name); return i < 0 ? null : a.uniforms[i]; }
    function resourceOf(a, name) { var i = indexIn(a.resources, name); return i < 0 ? null : a.resources[i]; }

    // the type and the value of a suit slider. A per fin one answers for its left fin.
    function sideOf(u) { return u.perFin ? (u.left && typeof u.left === 'object' ? u.left : {}) : u; }
    function typeOfEntry(u) { var t = sideOf(u).type; return typeof t === 'string' ? t : ''; }

    var SIZES = { 'float': 1, 'int': 1, 'vec2': 2, 'vec3': 3, 'vec4': 4 };
    function fits(type, value) {
        if (!own(SIZES, type)) { return false; }
        if (SIZES[type] === 1) { return typeof value === 'number' && isFinite(value); }
        return Array.isArray(value) && value.length === SIZES[type] &&
            value.every(function (x) { return typeof x === 'number' && isFinite(x); });
    }

    var DEFAULTS = {
        'float': { value: 0.5, min: 0.0, max: 1.0, step: 0.01 },
        'int': { value: 0, min: 0, max: 10, step: 1 },
        'vec2': { value: [0.5, 0.5], min: 0.0, max: 1.0, step: 0.01 },
        'vec3': { value: [1.0, 1.0, 1.0], min: 0.0, max: 1.0, step: 0.01 },
        'vec4': { value: [1.0, 1.0, 1.0, 1.0], min: 0.0, max: 1.0, step: 0.01 }
    };

    // the suit slider a name gets when nothing says more about it
    function defaultEntry(name, type) {
        if (own(kit.standardSuit, name) && (!type || kit.standardSuit[name].type === type)) { return clone(kit.standardSuit[name]); }
        var d = DEFAULTS[own(DEFAULTS, type) ? type : 'float'];
        return { name: name, perFin: false, type: own(DEFAULTS, type) ? type : 'float', value: clone(d.value), min: d.min, max: d.max, step: d.step };
    }

    // the suit slider a number of a layer turns into: its value, and a range that holds it
    function entryFromKnob(name, type, value, range, perFin) {
        if (!fits(type, value)) { value = clone(DEFAULTS[type].value); }
        var parts = [].concat(value);
        var min = typeof range.min === 'number' ? range.min : Math.min.apply(null, parts.concat([0]));
        var max = typeof range.max === 'number' ? range.max : Math.max.apply(null, parts.concat([1]));
        min = Math.min.apply(null, parts.concat([min]));
        max = Math.max.apply(null, parts.concat([max]));
        var step = typeof range.step === 'number' && range.step > 0 ? range.step : (type === 'int' ? 1 : 0.01);
        var body = { type: type, value: clone(value), min: min, max: max, step: step };
        if (perFin) { return { name: name, perFin: true, left: body, right: clone(body) }; }
        return { name: name, perFin: false, type: type, value: body.value, min: min, max: max, step: step };
    }

    // true when two suit sliders say the same. A flag that is absent is a flag that is off.
    function sameEntry(a, b) {
        var keys = {};
        Object.keys(a).concat(Object.keys(b)).forEach(function (k) { keys[k] = true; });
        return Object.keys(keys).every(function (k) {
            var x = a[k], y = b[k];
            if ((x === undefined || x === false) && (y === undefined || y === false)) { return true; }
            return util.deepEqual(x, y);
        });
    }

    function isPicture(r) { return !!r && (r.type === 'image' || r.type === 'video'); }

    // ---- the uniform lines of a file

    // true when a uniform sits alone on its line, written the way the tool writes it
    function ownLine(L, u, type) {
        return u.alone && !u.array && u.type === type &&
            blocks.squeeze(L.code.slice(u.start, u.end)) === 'uniform ' + type + ' ' + u.name + ' ;';
    }

    // the type the tool itself would write for a name, '' when it would not write the line
    function toolType(name, a) {
        if (own(SM.engine.builtins, name)) { return SM.engine.builtins[name].type; }
        if (name === AUDIO || name === FEEDBACK) { return 'sampler2D'; }
        var entry = uniformOf(a, name);
        if (entry) { return typeOfEntry(entry); }
        if (own(kit.standardSuit, name)) { return kit.standardSuit[name].type; }
        if (resourceOf(a, name)) { return 'sampler2D'; }
        return sumOf(name) ? 'float' : '';
    }

    function isInput(name) { return own(SM.engine.builtins, name) || name === AUDIO || name === FEEDBACK; }

    // where a uniform line goes among the others of its section
    function rankOf(name, a) {
        if (own(SM.engine.builtins, name)) { return Object.keys(SM.engine.builtins).indexOf(name); }
        if (name === AUDIO) { return 1000; }
        if (name === FEEDBACK) { return 1001; }
        var at = indexIn(a.uniforms, name);
        if (at >= 0) { return 4 * at; }
        var res = indexIn(a.resources, name);
        if (res >= 0) { return 2e6 + res; }
        var sum = sumOf(name);
        if (sum && sum.parts) {
            at = indexIn(a.uniforms, sum.parts[0]);
            if (at >= 0) { return 4 * at + (sum.kind === 'cycles' ? 3 : sum.parts.length); }
        }
        return 1e6;
    }

    // The uniform lines the settled file has, by name: {type, comment}.
    function wantedUniforms(st, a) {
        var want = {};
        Object.keys(SM.engine.builtins).forEach(function (name) {
            if (st.reads[name]) { want[name] = { type: SM.engine.builtins[name].type }; }
        });
        [AUDIO, FEEDBACK].forEach(function (name) {
            if (st.reads[name]) { want[name] = { type: 'sampler2D' }; }
        });
        a.uniforms.forEach(function (u) {
            if (!u || typeof u.name !== 'string' || isInput(u.name) || sumOf(u.name)) { return; }
            var type = typeOfEntry(u);
            if (CONFIG_TYPES.indexOf(type) < 0) { return; }
            // the bpm slider is only ever read through bpmPhase
            if (st.reads[u.name] || (st.bases[u.name] && u.name !== 'bpm')) { want[u.name] = { type: type }; }
        });
        Object.keys(st.sums).forEach(function (name) {
            if (!own(want, name)) { want[name] = { type: 'float' }; }
        });
        a.resources.forEach(function (r) {
            if (!r || typeof r.name !== 'string' || isInput(r.name) || own(want, r.name)) { return; }
            if (st.reads[r.name]) { want[r.name] = { type: 'sampler2D', picture: isPicture(r) }; }
        });
        Object.keys(want).forEach(function (name) {
            var w = want[name];
            w.comment = w.type === 'sampler2D' && !w.picture && !isInput(name) ? SM.t('doc.file.sound') : commentFor(name, w.picture);
        });
        return want;
    }

    // The lines of one uniform section: from its marker to the first line that is something else.
    function uniformSection(D, key) {
        var inner = D._;
        var L = inner.L;
        if (!own(inner.marks, key)) { return null; }
        var mark = inner.marks[key];
        var covered = {};
        D.uniforms.forEach(function (u) {
            for (var i = L.at(u.start); i <= L.at(u.end - 1); i++) { covered[i] = true; }
        });
        var end = mark + 1;
        var last = mark;
        while (end < L.count) {
            if (covered[end]) { last = end; }
            else if (!L.empty(end) && !(L.commentOnly(end) && !markerOf(L, end))) { break; }
            end++;
        }
        return { mark: mark, end: end, last: last };
    }

    // What the tool writes for a uniform line it keeps: the ones the file
    // needs, and iTime and iResolution, which stay when nothing reads them.
    function keptLine(want, name) {
        if (own(want, name)) { return want[name]; }
        if (name === 'iTime' || name === 'iResolution') { return { type: SM.engine.builtins[name].type, comment: commentFor(name) }; }
        return null;
    }

    // the column the comments behind the tool's own uniform lines start in
    function commentColumn(D, want, extra) {
        var L = D._.L;
        var column = COMMENT_COLUMN;
        D.uniforms.forEach(function (u) {
            var w = keptLine(want, u.name);
            if (w && w.comment && ownLine(L, u, w.type) && u.comment === w.comment) {
                column = Math.max(column, declOf(w.type, u.name).length + 2);
            }
        });
        if (extra) { column = Math.max(column, extra.length + 2); }
        return column;
    }

    function uniformStep(D, st, a) {
        var inner = D._;
        var L = inner.L;
        var want = wantedUniforms(st, a);
        var declared = {};
        var i, u;
        D.uniforms.forEach(function (x) { declared[x.name] = true; });

        // a line of the tool that nobody needs any more goes
        for (i = 0; i < D.uniforms.length; i++) {
            u = D.uniforms[i];
            if (own(want, u.name) || u.name === 'iTime' || u.name === 'iResolution') { continue; }
            var gone = isInput(u.name) || !!sumOf(u.name) || (own(kit.standardSuit, u.name) && !uniformOf(a, u.name));
            if (gone && ownLine(L, u, toolType(u.name, a))) { return splice(L, L.at(u.start), 1); }
        }

        // a line that is missing comes in
        var names = Object.keys(want).filter(function (name) { return !own(declared, name); });
        if (!names.length) { return null; }
        names.sort(function (x, y) { return (isInput(x) ? 0 : 1) - (isInput(y) ? 0 : 1) || rankOf(x, a) - rankOf(y, a); });
        var name = names[0];
        var key = isInput(name) ? 'inputs' : 'sliders';
        var decl = declOf(want[name].type, name);
        var line = withComment(decl, want[name].comment, commentColumn(D, want, want[name].comment ? decl : ''));
        var sec = uniformSection(D, key);
        if (sec) {
            var rank = rankOf(name, a);
            var before = -1;
            D.uniforms.forEach(function (x) {
                var at = L.at(x.start);
                if (at > sec.mark && at < sec.end && isInput(x.name) === (key === 'inputs') && rankOf(x.name, a) > rank &&
                    (before < 0 || at < before)) { before = at; }
            });
            return splice(L, before >= 0 ? before : sec.last + 1, 0, [line]);
        }

        // the section itself is gone: it comes back where it belongs
        var head = key === 'inputs' ? MARK.inputs : slidersMark();
        var other = uniformSection(D, key === 'inputs' ? 'sliders' : 'inputs');
        var at = -1;
        var block;
        if (other && key === 'sliders') {
            at = other.last + 1;
            block = ['', head, line];
            if (at < L.count && !L.empty(at)) { block.push(''); }
            return splice(L, at, 0, block);
        }
        if (other) { at = other.mark; }
        for (i = 0; at < 0 && i < inner.items.length; i++) {
            var item = inner.items[i];
            if (item.kind === 'version' || item.kind === 'pre' || item.kind === 'define') { continue; }
            if (/^precision\b/.test(L.code.slice(item.start, item.end))) { continue; }
            at = leadOf(L, L.at(item.start), -1);
        }
        if (at < 0) { at = L.count; }
        block = [head, line, ''];
        if (at > 0 && !L.empty(at - 1)) { block.unshift(''); }
        return splice(L, at, 0, block);
    }

    // the comments behind the tool's own uniform lines go back into one column
    function padStep(D, st, a) {
        var L = D._.L;
        var want = wantedUniforms(st, a);
        var column = commentColumn(D, want, '');
        var lines = null;
        D.uniforms.forEach(function (u) {
            var w = keptLine(want, u.name);
            if (!w || !w.comment || !ownLine(L, u, w.type) || u.comment !== w.comment) { return; }
            var at = L.at(u.start);
            var good = withComment(declOf(w.type, u.name), w.comment, column);
            if (L.raw(at) === good) { return; }
            if (!lines) { lines = L.text.split('\n'); }
            lines[at] = good + (/\r$/.test(lines[at]) ? '\r' : '');
        });
        return lines ? lines.join('\n') : null;
    }

    // The config entry follows the file: what the code reads gets its suit
    // slider, and a standard slider nobody reads goes when it was never changed.
    function settleConfig(D, st, a) {
        var L = D._.L;
        var declared = {};
        D.uniforms.forEach(function (u) { if (!own(declared, u.name)) { declared[u.name] = u; } });

        // a number of a layer that is a suit slider needs that slider
        D.layers.forEach(function (layer) {
            if (!layer.spec) { return; }
            var knobs;
            try { knobs = blocks.allKnobs(layer.spec); } catch (e) { return; }
            knobs.forEach(function (k) {
                var target = k.bound;
                if (target === undefined || isInput(target)) { return; }
                if (k.type === 'sampler2D') {
                    if (st.reads[target] && !resourceOf(a, target)) { a.resources.push({ name: target, type: 'image', file: '' }); }
                    return;
                }
                if (!readsSetting(st, target) || uniformOf(a, target)) { return; }
                a.uniforms.push(own(kit.standardSuit, target) ? clone(kit.standardSuit[target]) : entryFromKnob(target, k.type, k.def, k, false));
            });
        });

        Object.keys(kit.standardSuit).forEach(function (name) {
            var at = indexIn(a.uniforms, name);
            if (readsSetting(st, name)) {
                if (at < 0) { a.uniforms.push(clone(kit.standardSuit[name])); }
                return;
            }
            var u = own(declared, name) ? declared[name] : null;
            if (at >= 0 && sameEntry(a.uniforms[at], kit.standardSuit[name]) && (!u || ownLine(L, u, kit.standardSuit[name].type))) {
                a.uniforms.splice(at, 1);
            }
        });

        // A uniform the file declares and the config entry does not know. One
        // that nobody reads needs no slider, the lint would only offer to take
        // it out again.
        D.uniforms.forEach(function (u) {
            if (isInput(u.name) || sumOf(u.name) || u.sampler || u.array || uniformOf(a, u.name)) { return; }
            if (SM.engine.shadertoyNames.indexOf(u.name) >= 0 || CONFIG_TYPES.indexOf(u.type) < 0) { return; }
            if (!readsSetting(st, u.name)) { return; }
            a.uniforms.push(defaultEntry(u.name, u.type));
        });

        // the sound
        var sound = indexIn(a.resources, AUDIO);
        if (st.reads[AUDIO]) {
            if (sound < 0) { a.resources.unshift({ name: AUDIO, type: 'audio' }); }
        } else if (sound >= 0 && a.resources[sound].type === 'audio') {
            a.resources.splice(sound, 1);
        }
    }

    // A suit slider or a picture that only one layer used goes with that use:
    // its config entry, and its line when that is still the tool's own.
    function dropOrphans(text, a, targets) {
        targets.forEach(function (t) {
            if (own(kit.standardSuit, t.name) || isInput(t.name)) { return; }
            var D = doc.parse(text);
            if (D.format !== 1 || readsSetting(study(D), t.name)) { return; }
            var at = indexIn(t.sampler ? a.resources : a.uniforms, t.name);
            if (at >= 0 && t.sampler && isPicture(a.resources[at])) { a.resources.splice(at, 1); }
            if (at >= 0 && !t.sampler) { a.uniforms.splice(at, 1); }
            var L = D._.L;
            for (var i = 0; i < D.uniforms.length; i++) {
                var u = D.uniforms[i];
                if (u.name === t.name && ownLine(L, u, u.type)) {
                    text = splice(L, L.at(u.start), 1);
                    break;
                }
            }
        });
        return text;
    }

    function settled(text, a, opts) {
        var D = doc.parse(text);
        if (D.format !== 1) {
            // a file the tool did not make is never changed. Only the sound it reads is seen to.
            if (D._.reads[AUDIO] && !resourceOf(a, AUDIO) &&
                D.uniforms.some(function (u) { return u.name === AUDIO && u.type === 'sampler2D'; })) {
                a.resources.unshift({ name: AUDIO, type: 'audio' });
            }
            return { text: text, animation: a };
        }
        for (var guard = 0; guard < 600; guard++) {
            var st = study(D);
            var next = kitStep(D, st, opts);
            if (next === null) { next = signalStep(D, st); }
            if (next === null) {
                settleConfig(D, st, a);
                next = uniformStep(D, st, a);
            }
            if (next === null) { next = padStep(D, st, a); }
            if (next === null || next === text) { break; }
            text = next;
            D = doc.parse(text);
            if (D.format !== 1) { break; }
        }
        return { text: text, animation: a };
    }

    // settle: the file and its config entry agree again. It adds
    // what the code uses and is missing, and takes out what nobody uses and is
    // still the tool's own text. A file the tool did not make keeps its text.
    doc.settle = function (text, animation, opts) {
        text = asText(text);
        try {
            return settled(text, copyAnimation(animation), opts || {});
        } catch (e) {
            // a file that can not be settled stays as it is, the lint says what it misses
            return unharmed({ text: text, animation: copyAnimation(animation) }, e);
        }
    };

    // ---- finding a layer and a number by name

    function need(text) {
        var D = doc.parse(text);
        if (D.format !== 1) { throw fail('format'); }
        return D;
    }

    function findLayer(D, name) {
        var want = String(name === undefined || name === null ? '' : name).replace(/\s+/g, ' ').trim();
        var i;
        for (i = 0; i < D.layers.length; i++) {
            if (D.layers[i].name === want) { return D.layers[i]; }
        }
        for (i = 0; i < D.layers.length; i++) {
            if (D.layers[i].name.toLowerCase() === want.toLowerCase()) { return D.layers[i]; }
        }
        return null;
    }

    function layerOf(D, name) {
        var layer = findLayer(D, name);
        if (!layer) { throw fail('noLayer', { name: String(name) }); }
        return layer;
    }

    function knobOf(layer, name) {
        for (var i = 0; i < layer.knobs.length; i++) {
            if (layer.knobs[i].name === name) { return layer.knobs[i]; }
        }
        throw fail('noKnob', { layer: layer.name, knob: String(name) });
    }

    function cleanName(name) {
        return String(name === undefined || name === null ? '' : name).replace(/\s+/g, ' ').trim();
    }

    function nameProblemIn(D, name, except) {
        var code = null;
        var low = name.toLowerCase();
        if (!name) { code = 'empty'; }
        else if (!NAME_RE.test(name)) { code = 'shape'; }
        else if (RESERVED.indexOf(low) >= 0) { code = 'reserved'; }
        else if (D.layers.some(function (l) { return l !== except && l.name.toLowerCase() === low; })) { code = 'taken'; }
        return code ? { code: code, message: SM.t('doc.name.' + code, { name: name }) } : null;
    }

    // null when a layer of this file can have this name, else why not as
    // {code, message}. Codes: empty, shape, reserved, taken. exceptName is the
    // layer that is being renamed, its own name is not in the way.
    doc.nameProblem = function (text, name, exceptName) {
        var D = doc.parse(text);
        return nameProblemIn(D, cleanName(name), exceptName === undefined || exceptName === null ? null : findLayer(D, exceptName));
    };

    // a layer name nobody has yet: "ring", then "ring 2", "ring 3"
    function freeName(D, wish) {
        var base = cleanName(wish).replace(/[^A-Za-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[0-9 ]+/, '');
        if (!base) { base = 'layer'; }
        if (!nameProblemIn(D, base, null)) { return base; }
        var m = /^(.*?) (\d+)$/.exec(base);
        var stem = m ? m[1] : base;
        var n = m ? Number(m[2]) + 1 : 2;
        while (nameProblemIn(D, stem + ' ' + n, null)) { n++; }
        return stem + ' ' + n;
    }

    // ---- small edits: one number, the background, the name, on and off

    // the text of one layer: from its "// ----" line to its closing bracket
    doc.layerText = function (text, name) { return layerOf(need(text), name).text; };

    // writes a new value into the number of a layer. Nothing else on its line changes.
    doc.setKnob = function (text, layerName, knobName, value) {
        var D = need(text);
        var k = knobOf(layerOf(D, layerName), knobName);
        return D.text.slice(0, k.start) + blocks.formatValue(k.type, value) + D.text.slice(k.end);
    };

    doc.setBackground = function (text, rgb) {
        var D = need(text);
        if (!D.background) { throw fail('noBackground'); }
        return D.text.slice(0, D.background.start) + rgbText(rgb) + D.text.slice(D.background.end);
    };

    function markLine(raw, name, note) {
        return /^\s*/.exec(raw)[0] + '// ---- ' + name + (note ? ': ' + note : '');
    }

    // Gives a layer another name. note undefined keeps its note, '' takes it away.
    // A name that is taken, kept for the file or badly shaped is refused.
    doc.renameLayer = function (text, name, newName, note) {
        var D = need(text);
        var layer = layerOf(D, name);
        var wish = cleanName(newName);
        var problem = nameProblemIn(D, wish, layer);
        if (problem) {
            var e = new Error(problem.message);
            e.code = problem.code;
            throw e;
        }
        var L = D._.L;
        var words = note === undefined || note === null ? layer.note : cleanName(note);
        return splice(L, layer.line - 1, 1, [markLine(L.raw(layer.line - 1), wish, words)]);
    };

    // Switches a layer off or on: its block opens with "if (false) {" or "{",
    // and the word "off" comes and goes on its @layer line.
    doc.setOff = function (text, name, off) {
        var D = need(text);
        var layer = layerOf(D, name);
        var L = D._.L;
        var lines = D.text.split('\n');
        var at = layer.openLine - 1;
        lines[at] = off ? lines[at].replace(/^(\s*)(?:if\s*\(\s*false\s*\)\s*)?\{/, '$1if (false) {') :
            lines[at].replace(/^(\s*)if\s*\(\s*false\s*\)\s*\{/, '$1{');
        if (layer.specLine) {
            at = layer.specLine - 1;
            var raw = L.raw(at).replace(/\s+off\s*$/, '').replace(/\s+$/, '');
            lines[at] = raw + (off ? ' off' : '') + (/\r$/.test(lines[at]) ? '\r' : '');
        }
        return lines.join('\n');
    };

    // ---- edits that move whole layers

    function linesOf(chunk) { return String(chunk).replace(/\r/g, '').split('\n'); }

    // puts a chunk in before line `at`, with one empty line on each side of it
    function insertChunk(L, at, chunk) {
        var block = linesOf(chunk);
        if (at > 0 && !L.empty(at - 1)) { block.unshift(''); }
        if (at >= L.count || !L.empty(at)) { block.push(''); }
        return splice(L, at, 0, block);
    }

    // takes a layer out, with one of the empty lines around it
    function cutChunk(L, layer) {
        var first = layer.line - 1;
        var last = layer.endLine - 1;
        if (last + 1 < L.count && L.empty(last + 1)) { last++; }
        else if (first > 0 && L.empty(first - 1)) { first--; }
        return splice(L, first, last - first + 1);
    }

    function swapChunk(L, layer, chunk) {
        return splice(L, layer.line - 1, layer.endLine - layer.line + 1, linesOf(chunk));
    }

    // the suit sliders and pictures the numbers of a layer are bound to
    function boundOf(layer) {
        var list = [];
        if (!layer.spec) { return list; }
        var types = {};
        try {
            blocks.allKnobs(layer.spec).forEach(function (k) { types[k.name] = k.type; });
        } catch (e) { return list; }
        Object.keys(layer.spec.binds).forEach(function (name) {
            list.push({ name: layer.spec.binds[name], sampler: types[name] === 'sampler2D' });
        });
        return list;
    }

    // every name the file and its config entry already use
    function namesIn(D, a) {
        var taken = wordsOf(D._.L.code);
        a.uniforms.concat(a.resources).forEach(function (x) {
            if (x && typeof x.name === 'string') { taken[x.name] = true; }
        });
        return taken;
    }

    function freeIdent(base, taken) {
        if (!own(taken, base)) { return base; }
        var n = 2;
        while (own(taken, base + n)) { n++; }
        return base + n;
    }

    // Adds a layer of a kind. Without opts.after it goes on top of the others,
    // with after: 'name' right above that layer, with after: '' or null to the
    // very bottom. A name that is taken gets a number behind it. opts.spec and
    // opts.values say what the layer starts with.
    doc.addLayer = function (text, animation, kind, opts) {
        opts = opts || {};
        var D = need(text);
        if (!own(blocks.kinds, kind)) { throw fail('kind', { kind: String(kind) }); }
        var a = copyAnimation(animation);
        var spec;
        if (opts.spec) {
            spec = blocks.cleanSpec({
                kind: kind, flags: opts.spec.flags, follows: opts.spec.follows, binds: opts.spec.binds, off: opts.spec.off
            });
        } else {
            spec = blocks.defaultSpec(kind);
            // a new picture gets a sampler of its own
            var taken = namesIn(D, a);
            blocks.allKnobs(spec).forEach(function (k) {
                if (k.type === 'sampler2D' && k.bound !== undefined) { spec.binds[k.name] = freeIdent(k.bound, taken); }
            });
        }
        // a number that starts as a suit slider hands its first value to the config entry
        blocks.allKnobs(spec).forEach(function (k) {
            if (k.bound === undefined || k.type === 'sampler2D' || isInput(k.bound) || uniformOf(a, k.bound)) { return; }
            if (own(kit.standardSuit, k.bound)) {
                a.uniforms.push(clone(kit.standardSuit[k.bound]));
                return;
            }
            var v = opts.values && own(opts.values, k.name) ? opts.values[k.name] : k.def;
            if (typeof v === 'string') { v = blocks.parseValue(k.type, v); }
            a.uniforms.push(entryFromKnob(k.bound, k.type, v === null ? k.def : v, k, false));
        });
        var wish = cleanName(opts.name);
        var name = freeName(D, wish || blocks.kinds[kind].label.toLowerCase());
        var chunk = blocks.printChunk({ name: name, spec: spec, values: opts.values });
        var at = D._.marks.finish;
        if (opts.after === null || opts.after === '') { at = D._.col.lastLine + 1; }
        else if (opts.after !== undefined) { at = layerOf(D, opts.after).endLine; }
        var done = settled(insertChunk(D._.L, at, chunk), a, opts);
        return { text: done.text, animation: done.animation, name: name };
    };

    // Takes a layer out. A suit slider that only this layer used goes with it.
    doc.removeLayer = function (text, animation, name, opts) {
        var D = need(text);
        var layer = layerOf(D, name);
        var a = copyAnimation(animation);
        return settled(dropOrphans(cutChunk(D._.L, layer), a, boundOf(layer)), a, opts || {});
    };

    // Moves a layer so that it is number toIndex of the layers, 0 being the
    // one that is drawn first. Code between the layers stays where it is.
    doc.moveLayer = function (text, name, toIndex) {
        var D = need(text);
        var layer = layerOf(D, name);
        var to = Math.max(0, Math.min(D.layers.length - 1, Math.round(Number(toIndex) || 0)));
        if (to === layer.index) { return D.text; }
        var without = doc.parse(cutChunk(D._.L, layer));
        if (without.format !== 1) { return D.text; }
        var rest = without.layers;
        var at = without._.marks.finish;
        if (to < rest.length) { at = rest[to].line - 1; }
        else if (rest.length) { at = rest[rest.length - 1].endLine; }
        return insertChunk(without._.L, at, layer.text);
    };

    // A copy of a layer right above it, called "<name> 2". The copy shares the
    // suit sliders of the first one.
    doc.duplicateLayer = function (text, animation, name, opts) {
        var D = need(text);
        var layer = layerOf(D, name);
        var copy = freeName(D, layer.name);
        var lines = linesOf(layer.text);
        lines[0] = markLine(lines[0], copy, layer.note);
        var done = settled(insertChunk(D._.L, layer.endLine, lines.join('\n')), copyAnimation(animation), opts || {});
        return { text: done.text, animation: done.animation, name: copy };
    };

    // A managed layer printed again with another spec. Its numbers keep their
    // values by name. A number that becomes a suit slider hands its value to
    // the config entry, one that stops being one takes it back.
    function respec(D, layer, a, wanted, o) {
        if (!layer.managed) { throw fail('handWritten', { name: layer.name }); }
        var spec = blocks.cleanSpec(wanted);
        if (!spec) { throw fail('kind', { kind: String(wanted && wanted.kind) }); }
        var old = layer.spec;
        var values = {};
        layer.knobs.forEach(function (k) { if (!own(values, k.name)) { values[k.name] = k.literal; } });
        var knobs = {};
        blocks.allKnobs(spec).forEach(function (k) { knobs[k.name] = k; });
        var oldTypes = {};
        blocks.allKnobs(old).forEach(function (k) { oldTypes[k.name] = k.type; });
        var orphans = [];

        Object.keys(old.binds).forEach(function (name) {
            var was = old.binds[name];
            if (own(spec.binds, name) && spec.binds[name] === was) { return; }
            orphans.push({ name: was, sampler: oldTypes[name] === 'sampler2D' });
            var entry = uniformOf(a, was);
            if (entry && own(knobs, name) && fits(knobs[name].type, sideOf(entry).value)) {
                values[name] = blocks.formatValue(knobs[name].type, sideOf(entry).value);
            }
        });
        Object.keys(spec.binds).forEach(function (name) {
            var target = spec.binds[name];
            var k = own(knobs, name) ? knobs[name] : null;
            if (!k || k.type === 'sampler2D' || (own(old.binds, name) && old.binds[name] === target)) { return; }
            if (isInput(target) || uniformOf(a, target)) { return; }
            if (own(kit.standardSuit, target)) {
                a.uniforms.push(clone(kit.standardSuit[target]));
                return;
            }
            var value = own(values, name) ? blocks.parseValue(k.type, values[name]) : null;
            a.uniforms.push(entryFromKnob(target, k.type, value === null ? k.def : value, k, !!(o && o.perFin)));
        });

        var auto = blocks.kinds[old.kind].describe(old);
        var chunk = blocks.printChunk({ name: layer.name, note: layer.note === auto ? undefined : layer.note, spec: spec, values: values });
        return settled(dropOrphans(swapChunk(D._.L, layer, chunk), a, orphans), a, o || {});
    }

    // Changes the options of a managed layer and prints it again.
    doc.setSpec = function (text, animation, name, spec, opts) {
        var D = need(text);
        return respec(D, layerOf(D, name), copyAnimation(animation), spec, opts);
    };

    // A layer that was changed by hand goes back to what the tool prints for
    // it. Its numbers keep their values.
    doc.resetLayer = function (text, animation, name, opts) {
        var D = need(text);
        var layer = layerOf(D, name);
        var spec = clone(layer.spec || blocks.defaultSpec(layer.kind) || blocks.defaultSpec('code'));
        spec.off = layer.off;
        var values = {};
        layer.knobs.forEach(function (k) { if (!own(values, k.name)) { values[k.name] = k.literal; } });
        var chunk = blocks.printChunk({ name: layer.name, note: layer.note || undefined, spec: spec, values: values });
        return settled(swapChunk(D._.L, layer, chunk), copyAnimation(animation), opts || {});
    };

    // Puts other text in the place of a layer, the way the code editor does.
    // The text is taken as it is, so the layer may be hand written after it.
    doc.replaceLayer = function (text, animation, name, chunkText, opts) {
        var D = need(text);
        var layer = layerOf(D, name);
        var lines = linesOf(chunkText === undefined || chunkText === null ? '' : chunkText);
        while (lines.length && isBlank(lines[0])) { lines.shift(); }
        while (lines.length && isBlank(lines[lines.length - 1])) { lines.pop(); }
        if (!lines.length) { return doc.removeLayer(text, animation, name, opts); }
        return settled(swapChunk(D._.L, layer, lines.join('\n')), copyAnimation(animation), opts || {});
    };

    // ---- a number of a layer becomes a suit slider, and back

    // the name the suit slider of a number gets when nobody picks one
    function sliderName(D, a, layer, knobName) {
        var name = util.joinCamel(layer.name, knobName);
        if (!util.isIdent(name)) { name = 'u' + cap(name.replace(/[^A-Za-z0-9]/g, '')); }
        if (blocks.bindNameProblem(name)) { name += 'Value'; }
        if (blocks.bindNameProblem(name)) { name = 'slider' + cap(knobName.replace(/[^A-Za-z0-9]/g, '')); }
        return freeIdent(name, namesIn(D, a));
    }

    // a name somebody picked: it has to be free, or a suit slider of the same type
    function checkSliderName(D, a, knob, name) {
        var problem = blocks.bindNameProblem(name);
        if (problem) { throw fail('bindRefusedWhy', { knob: knob.name, name: name, why: String(problem.message).replace(/[.\s]+$/, '') }, 'bindRefused'); }
        var entry = uniformOf(a, name);
        var declared = D.uniforms.filter(function (u) { return u.name === name; })[0];
        if (own(kit.standardSuit, name) && kit.standardSuit[name].type !== knob.type) {
            throw fail('bindType', { name: name, have: kit.standardSuit[name].type, want: knob.type, knob: knob.name });
        }
        if (declared && (declared.type !== knob.type || declared.array)) {
            throw fail('bindType', { name: name, have: declared.type, want: knob.type, knob: knob.name });
        }
        if (entry && typeOfEntry(entry) !== knob.type) {
            throw fail('bindType', { name: name, have: typeOfEntry(entry), want: knob.type, knob: knob.name });
        }
        if (!entry && !declared && own(namesIn(D, a), name)) { throw fail('bindTaken', { name: name }); }
    }

    function perFinOf(u) {
        var body = {};
        Object.keys(u).forEach(function (k) { if (k !== 'name' && k !== 'perFin') { body[k] = clone(u[k]); } });
        return { name: u.name, perFin: true, left: body, right: clone(body) };
    }

    // Makes a number of a layer a suit slider. opts.uniform picks its name,
    // opts.perFin gives each fin its own value. The config entry takes the
    // number's value and range.
    doc.bindKnob = function (text, animation, layerName, knobName, opts) {
        opts = opts || {};
        var D = need(text);
        var layer = layerOf(D, layerName);
        var a = copyAnimation(animation);
        var picked = opts.uniform === undefined || opts.uniform === null || opts.uniform === '' ? null : String(opts.uniform);
        var known = {};
        if (layer.spec) {
            try { blocks.allKnobs(layer.spec).forEach(function (k) { known[k.name] = k; }); } catch (e) { known = {}; }
        }
        var k = own(known, knobName) ? known[knobName] : null;
        var name, at;

        // a code layer has no words on its @layer line, so its numbers go the hand written way
        if (layer.managed && layer.spec.kind !== 'code') {
            if (!k) { throw fail('noKnob', { layer: layer.name, knob: String(knobName) }); }
            // a picture always is one, and a number that already is one stays as it is
            if (k.bound !== undefined && (k.type === 'sampler2D' || picked === null || picked === k.bound)) {
                return { text: D.text, animation: a, uniform: k.bound };
            }
            if (k.type === 'bool') { throw fail('cantBind', { knob: k.name, type: k.type }); }
            if (picked !== null) { checkSliderName(D, a, k, picked); }
            name = picked === null ? sliderName(D, a, layer, k.name) : picked;
            var spec = clone(layer.spec);
            spec.binds[k.name] = name;
            spec = blocks.cleanSpec(spec);
            if (!spec || !own(spec.binds, k.name) || spec.binds[k.name] !== name) { throw fail('bindRefused', { knob: k.name, name: name }); }
            if (opts.perFin) {
                at = indexIn(a.uniforms, name);
                if (at < 0 && own(kit.standardSuit, name)) { at = a.uniforms.push(clone(kit.standardSuit[name])) - 1; }
                if (at >= 0 && !a.uniforms[at].perFin) { a.uniforms[at] = perFinOf(a.uniforms[at]); }
            }
            var done = respec(D, layer, a, spec, opts);
            return { text: done.text, animation: done.animation, uniform: name };
        }

        // A layer that was changed by hand: the line of the number goes, and
        // the code reads the suit slider where it read the number.
        var knob = knobOf(layer, knobName);
        if (knob.type === 'bool') { throw fail('cantBind', { knob: knob.name, type: knob.type }); }
        if (picked !== null) { checkSliderName(D, a, knob, picked); }
        name = picked === null ? sliderName(D, a, layer, knob.name) : picked;
        var L = D._.L;
        var from = L.starts[layer.openLine - 1];
        var body = L.code.slice(from, layer.end);
        var lineStart = L.starts[knob.line - 1];
        var lineEnd = L.endOf(knob.line - 1);
        var edits = [];
        var m;
        var idiom = rateIdiom(knob.name);
        while ((m = idiom.exec(body)) !== null) {
            edits.push({ start: from + m.index, end: from + m.index + m[0].length, text: name + 'Phase' });
        }
        var word = new RegExp('(^|[^A-Za-z0-9_.])' + knob.name + '(?![A-Za-z0-9_])', 'g');
        while ((m = word.exec(body)) !== null) {
            var start = from + m.index + m[1].length;
            if (start >= lineStart && start < lineEnd) { continue; }
            if (edits.some(function (x) { return start >= x.start && start < x.end; })) { continue; }
            edits.push({ start: start, end: start + knob.name.length, text: name });
        }
        edits.sort(function (x, y) { return y.start - x.start; });
        var out = D.text;
        edits.forEach(function (x) { out = out.slice(0, x.start) + x.text + out.slice(x.end); });
        var lines = out.split('\n');
        if (layer.specLine && k && k.bound === undefined) {
            var next = clone(layer.spec);
            next.binds[knob.name] = name;
            next = blocks.cleanSpec(next);
            if (next && own(next.binds, knob.name) && next.binds[knob.name] === name) {
                at = layer.specLine - 1;
                lines[at] = /^\s*/.exec(lines[at])[0] + blocks.printSpecLine(next) + (/\r$/.test(lines[at]) ? '\r' : '');
            }
        }
        lines.splice(knob.line - 1, 1);
        if (!uniformOf(a, name) && !own(kit.standardSuit, name)) {
            a.uniforms.push(entryFromKnob(name, knob.type, knob.value, knob.meta, !!opts.perFin));
        }
        var res = settled(lines.join('\n'), a, opts);
        return { text: res.text, animation: res.animation, uniform: name };
    };

    // The suit slider of a managed layer becomes a number in the file again.
    // It takes the value the slider had (the left fin's when the fins differ).
    doc.unbindKnob = function (text, animation, layerName, knobName, opts) {
        var D = need(text);
        var layer = layerOf(D, layerName);
        if (!layer.managed) { throw fail('handWritten', { name: layer.name }); }
        var k = blocks.allKnobs(layer.spec).filter(function (x) { return x.name === knobName; })[0];
        if (!k) { throw fail('noKnob', { layer: layer.name, knob: String(knobName) }); }
        if (k.bound === undefined) { throw fail('notBound', { layer: layer.name, knob: k.name }); }
        if (k.type === 'sampler2D') { throw fail('alwaysBound', { knob: k.name }); }
        var spec = clone(layer.spec);
        delete spec.binds[k.name];
        return respec(D, layer, copyAnimation(animation), spec, opts);
    };

    // ---- a new file

    // A new tool-made file. layers: [{kind, name, spec, values}], first one is
    // drawn first. config holds the suit sliders and resources the file needs,
    // to merge into the animation's config entry.
    doc.newDocument = function (o) {
        o = o || {};
        var opts = { audioTopHz: o.audioTopHz };
        var text = blankText(o.title, o.background);
        var a = copyAnimation(null);
        (Array.isArray(o.layers) ? o.layers : []).forEach(function (l) {
            l = l && typeof l === 'object' ? l : {};
            var got = doc.addLayer(text, a, l.kind, { name: l.name, spec: l.spec, values: l.values, audioTopHz: o.audioTopHz });
            text = got.text;
            a = got.animation;
        });
        var done = settled(text, a, opts);
        return { text: done.text, config: { uniforms: done.animation.uniforms, resources: done.animation.resources } };
    };

    // The title comment of a file the tool made follows the name of its
    // animation, for as long as it still is that name.
    doc.retitle = function (text, was, name) {
        var D = doc.parse(text);
        var title = D.format === 1 ? titleOf(D._.L) : null;
        if (!title || title.line < 0 || title.words !== cleanTitle(was)) { return D.text; }
        var lines = D.text.split('\n');
        lines[title.line] = '// ' + cleanTitle(name) + (/\r$/.test(lines[title.line]) ? '\r' : '');
        return lines.join('\n');
    };

    // ---- the preview form

    function applyEdits(text, edits) {
        edits.slice().sort(function (x, y) { return y.start - x.start; }).forEach(function (x) {
            text = text.slice(0, x.start) + x.text + text.slice(x.end);
        });
        return text;
    }

    function versionLineOf(D) {
        var items = D._.items;
        for (var i = 0; i < items.length; i++) {
            if (items[i].kind === 'version') { return D._.L.at(items[i].start); }
        }
        return -1;
    }

    // Line `at` of a text becomes its first line. The last line of a file has
    // no line break of its own, so it takes the one of the line that is last now.
    function lineToTop(text, at) {
        var lines = text.split('\n');
        var line = lines.splice(at, 1)[0];
        if (at > 0 && at === lines.length && !/\r$/.test(line) && /\r$/.test(lines[at - 1])) {
            line += '\r';
            lines[at - 1] = lines[at - 1].slice(0, -1);
        }
        lines.unshift(line);
        return lines.join('\n');
    }

    function sameLine(n) { return n; }

    // The twin of the file that the page compiles: every number of a layer is
    // a uniform, so a slider moves without compiling again. It has the same
    // lines as the file, and line n of the twin is line toFileLine(n) of the file.
    // file is the text that gets saved, in the same order of lines as the twin. In
    // there the numbers are constants, so it can fail where the twin works.
    doc.preview = function (text) {
        text = asText(text);
        try {
            return twinOf(text);
        } catch (e) {
            // the file as it is still shows, only its sliders compile again when they move
            return unharmed({ source: text, file: text, knobs: [], sums: [], toFileLine: sameLine }, e);
        }
    };

    function twinOf(text) {
        var D = doc.parse(text);
        var L = D._.L;
        var out = { source: D.text, file: D.text, knobs: [], sums: [], toFileLine: sameLine };
        if (!L) { return out; }
        var edits = [];
        var decls = [];

        D.layers.forEach(function (layer) {
            if (!layer.knobs.length) { return; }
            var restStart = L.after(layer.knobs[layer.knobs.length - 1].line - 1);
            var rest = L.code.slice(restStart, layer.end);
            // a number that a constant or the size of an array is made from has to stay what it is
            var fixed = {};
            (rest.match(/\bconst\b[^;]*;|\[[^\]]*\]/g) || []).forEach(function (piece) { addAll(fixed, wordsOf(piece)); });
            var seen = {};
            layer.knobs.forEach(function (k) {
                if (own(fixed, k.name) || own(seen, k.name)) { return; }
                seen[k.name] = true;
                var uniform = 'smk' + layer.index + cap(k.name);
                var at = k.line - 1;
                edits.push({
                    start: L.starts[at], end: L.endOf(at),
                    text: /^\s*/.exec(L.raw(at))[0] + k.type + ' ' + k.name + ' = ' + uniform + ';'
                });
                decls.push('uniform ' + k.type + ' ' + uniform + ';');
                var rate = false;
                var idiom = rateIdiom(k.name);
                var m;
                while ((m = idiom.exec(rest)) !== null) {
                    rate = true;
                    edits.push({ start: restStart + m.index, end: restStart + m.index + m[0].length, text: uniform + 'Phase' });
                }
                if (rate) {
                    decls.push('uniform float ' + uniform + 'Phase;');
                    out.sums.push(uniform + 'Phase');
                }
                out.knobs.push({ uniform: uniform, type: k.type, value: k.value, layer: layer.name, index: layer.index, knob: k.name, rate: rate });
            });
        });

        if (decls.length) {
            // behind the precision line, which is line 2 of a tool-made file
            var spot = -1;
            var first = -1;
            D._.items.forEach(function (item) {
                if (item.kind === 'version' || item.kind === 'pre' || item.kind === 'define') { return; }
                if (spot < 0 && /^precision\b/.test(L.code.slice(item.start, item.end))) { spot = item.end; }
                if (first < 0) { first = item.start; }
            });
            if (spot >= 0) { edits.push({ start: spot, end: spot, text: ' ' + decls.join(' ') }); }
            else if (first >= 0) { edits.push({ start: first, end: first, text: decls.join(' ') + ' ' }); }
        }
        out.source = applyEdits(D.text, edits);

        // a browser wants the version line first, the suit does not mind
        var version = versionLineOf(D);
        if (version > 0) {
            out.source = lineToTop(out.source, version);
            out.file = lineToTop(out.file, version);
            out.toFileLine = function (n) { return n === 1 ? version + 1 : (n > 1 && n <= version + 1 ? n - 1 : n); };
        }
        return out;
    }

    // ---- lint: what would go wrong on the suit

    // the fixes. Each one reads the text it is given again and changes nothing it was handed.
    function fixRetype(name, type, opts) {
        return function (text, animation) {
            var D = doc.parse(text);
            var a = copyAnimation(animation);
            var u = D.uniforms.filter(function (x) { return x.name === name && x.single; })[0];
            if (!u) { return { text: D.text, animation: a }; }
            return settled(D.text.slice(0, u.typeStart) + type + D.text.slice(u.typeEnd), a, opts);
        };
    }

    function fixAddResource(name, type, opts) {
        return function (text, animation) {
            var a = copyAnimation(animation);
            if (!resourceOf(a, name)) {
                if (type === 'audio') { a.resources.unshift({ name: name, type: 'audio' }); }
                else { a.resources.push({ name: name, type: type, file: '' }); }
            }
            return settled(doc.parse(text).text, a, opts);
        };
    }

    function fixAddSlider(name, type, opts) {
        return function (text, animation) {
            var a = copyAnimation(animation);
            if (!uniformOf(a, name)) { a.uniforms.push(defaultEntry(name, type)); }
            return settled(doc.parse(text).text, a, opts);
        };
    }

    function fixDropSlider(name, opts) {
        return function (text, animation) {
            var D = doc.parse(text);
            var a = copyAnimation(animation);
            var at = indexIn(a.uniforms, name);
            if (at >= 0) { a.uniforms.splice(at, 1); }
            var out = D.text;
            var L = D._.L;
            for (var i = 0; L && i < D.uniforms.length; i++) {
                var u = D.uniforms[i];
                if (u.name === name && ownLine(L, u, u.type)) {
                    out = splice(L, L.at(u.start), 1);
                    break;
                }
            }
            return settled(out, a, opts);
        };
    }

    function fixFragCoord(opts) {
        return function (text, animation) {
            var D = doc.parse(text);
            var a = copyAnimation(animation);
            if (!D._.L) { return { text: D.text, animation: a }; }
            var edits = [];
            var re = /\bgl_FragCoord\b(?:\s*\.\s*([A-Za-z]+))?/g;
            var m;
            while ((m = re.exec(D._.L.code)) !== null) {
                // .xy and the like read the two numbers v_fragCoord has, anything else wants all four
                var flat = m[1] !== undefined && /^(?:[xy]+|[rg]+|[st]+)$/.test(m[1]);
                edits.push({ start: m.index, end: m.index + 12, text: flat ? 'v_fragCoord' : 'vec4(v_fragCoord, 0.0, 1.0)' });
            }
            return settled(applyEdits(D.text, edits), a, opts);
        };
    }

    function fixRenderScale() {
        return function (text, animation) {
            var a = copyAnimation(animation);
            a.renderScale = 1;
            return { text: doc.parse(text).text, animation: a };
        };
    }

    // the line "const float AUDIO_TOP_HZ = <number>" of a file: where its number is, and what it says
    function audioTopOf(D) {
        var L = D._.L;
        var found = null;
        D._.items.forEach(function (item) {
            if (found || item.kind !== 'decl' || item.names.length !== 1 || item.names[0] !== 'AUDIO_TOP_HZ') { return; }
            var code = L.code.slice(item.start, item.end);
            var m = /=\s*(-?\d+\.?\d*)\s*;$/.exec(code);
            if (!m || !TOP_HZ_RE.test(blocks.squeeze(code))) { return; }
            var start = item.start + m.index + m[0].indexOf(m[1]);
            found = { start: start, end: start + m[1].length, value: Number(m[1]), line: L.at(item.start) + 1 };
        });
        return found;
    }

    function fixAudioTop(hz, opts) {
        return function (text, animation) {
            var D = doc.parse(text);
            var a = copyAnimation(animation);
            var top = D._.L ? audioTopOf(D) : null;
            if (!top) { return { text: D.text, animation: a }; }
            return settled(D.text.slice(0, top.start) + util.fmt(hz, 1) + D.text.slice(top.end), a, opts);
        };
    }

    function fixVersionLine() {
        return function (text, animation) {
            var D = doc.parse(text);
            var a = copyAnimation(animation);
            var at = D._.L ? versionLineOf(D) : -1;
            if (at <= 0) { return { text: D.text, animation: a }; }
            return { text: lineToTop(D.text, at), animation: a };
        };
    }

    var NEWER_INPUTS = { iBoop: 'boop', iBoopTime: 'boop' };
    ['iFace', 'iFacePrev', 'iFaceTime', 'iSensors', 'iSystem', 'iDate'].forEach(function (n) { NEWER_INPUTS[n] = 'inputs'; });

    // What this animation uses that the renderer of the engine folder doesn't
    // have yet, each with the line it is on. knows comes from files.js.
    function lacking(D, a, reads, lineOf, knows) {
        var out = [];
        function uses(feature, line, name) {
            if (knows[feature] || out.some(function (x) { return x.feature === feature; })) { return; }
            out.push({ feature: feature, line: line || 0, name: name });
        }
        D.uniforms.forEach(function (u) {
            if (!reads[u.name]) { return; }
            if (own(NEWER_INPUTS, u.name)) { uses(NEWER_INPUTS[u.name], u.line, u.name); }
            if (u.sampler && u.name === FEEDBACK) { uses('trails', u.line, u.name); }
            if (u.sampler && isPicture(resourceOf(a, u.name) || {})) { uses('pictures', u.line, u.name); }
            if (!u.sampler && sumOf(u.name)) { uses('sums', u.line, u.name); }
        });
        if (D.usesEvents) { uses('events', 0); }
        a.uniforms.forEach(function (entry) {
            (entry.perFin ? [entry.left, entry.right] : [entry]).forEach(function (side) {
                if (side && side.rainbow) { uses('rainbow', lineOf[entry.name]); }
                if (side && (side.externalColor || side.externalColorAnalogous)) { uses('suitColour', lineOf[entry.name]); }
            });
        });
        return out;
    }

    var LEVELS = { error: 0, warning: 1, info: 2 };

    function camelOf(name) {
        var out = name.replace(/_+([A-Za-z0-9])?/g, function (m, c) { return c ? c.toUpperCase() : ''; });
        return out.charAt(0).toLowerCase() + out.slice(1);
    }

    function lintOf(D, a, opts) {
        var L = D._.L;
        var out = [];
        var st = D.format === 1 ? study(D) : null;
        var reads = st ? st.reads : D._.reads;
        var bases = {};
        Object.keys(reads).forEach(function (name) {
            var sum = sumOf(name);
            if (sum && sum.parts) { sum.parts.forEach(function (p) { bases[p] = true; }); }
        });
        var lineOf = {};
        D.uniforms.forEach(function (u) { if (!own(lineOf, u.name)) { lineOf[u.name] = u.line; } });

        function add(level, code, key, vars, line, fix) {
            out.push({ level: level, code: code, message: SM.t('doc.lint.' + key, vars), line: line || 0, fix: fix });
        }
        function fixOf(key, vars, apply) { return { label: SM.t('doc.lint.' + key, vars), apply: apply }; }

        var seen = {};
        function underscore(name, line) {
            if (name.indexOf('_') < 0 || own(seen, name)) { return; }
            seen[name] = true;
            add('warning', 'underscore', 'underscore', { name: name, better: camelOf(name) }, line);
        }

        D.uniforms.forEach(function (u) {
            var name = u.name;
            var have = u.type + (u.array ? '[]' : '');
            var read = !!reads[name];
            var sum = sumOf(name);
            var plain = u.single && !u.array;
            var want = own(SM.engine.builtins, name) ? SM.engine.builtins[name].type : (name === FEEDBACK || name === AUDIO ? 'sampler2D' : '');

            if (want) {
                if (read && (u.type !== want || u.array)) {
                    add('error', 'builtinType', name === FEEDBACK ? 'feedbackType' : (name === AUDIO ? 'audioType' : 'builtinType'),
                        { name: name, have: have, want: want }, u.line,
                        plain ? fixOf('builtinType.fix', { want: want }, fixRetype(name, want, opts)) : undefined);
                    return;
                }
                // the sound still needs its resource, the rest is in order
                if (name !== AUDIO) { return; }
            }
            if ((sum && sum.parts) || name === 'bpm') {
                if (read && (u.type !== 'float' || u.array)) {
                    add('error', 'sumType', name === 'bpm' ? 'sumType.bpm' : 'sumType', { name: name, have: have }, u.line,
                        plain ? fixOf('sumType.fix', {}, fixRetype(name, 'float', opts)) : undefined);
                }
            }
            if (!read) { return; }
            if (u.sampler) {
                var res = resourceOf(a, name);
                if (!res && name === AUDIO) {
                    // an older engine gives the sound to every shader that reads it
                    if (opts.knows && opts.knows.soundByName) { return; }
                    add(opts.knows ? 'error' : 'warning', 'noTexture', opts.knows ? 'noTexture' : 'noTexture.sound', { name: name }, u.line,
                        fixOf('noTexture.fixAudio', {}, fixAddResource(name, 'audio', opts)));
                } else if (!res) {
                    add('error', 'noTexture', 'noTexture', { name: name }, u.line,
                        fixOf('noTexture.fixImage', {}, fixAddResource(name, 'image', opts)));
                } else if (isPicture(res) && !res.file) {
                    add('error', 'noTexture', 'noTexture.file', { name: name }, u.line);
                }
                return;
            }
            if (sum) {
                if (!sum.parts) {
                    add('warning', 'sumNoBase', 'sumNoBase.parts', { name: name }, u.line);
                    return;
                }
                sum.parts.forEach(function (base) {
                    var entry = uniformOf(a, base);
                    if (!entry) {
                        add('warning', 'sumNoBase', 'sumNoBase', { name: name, base: base }, u.line,
                            fixOf('sumNoBase.fix', { base: base }, fixAddSlider(base, 'float', opts)));
                    } else if (typeOfEntry(entry) !== 'float' && typeOfEntry(entry) !== 'int') {
                        add('warning', 'sumNoBase', 'sumNoBase.type', { name: name, base: base }, u.line);
                    }
                });
                return;
            }
            if (SM.engine.shadertoyNames.indexOf(name) >= 0) {
                add('warning', 'shadertoyName', name === 'iFrame' ? 'shadertoyName.frame' : 'shadertoyName', { name: name }, u.line);
                return;
            }
            underscore(name, u.line);
            if (!uniformOf(a, name)) {
                if (CONFIG_TYPES.indexOf(u.type) >= 0 && !u.array) {
                    add('warning', 'noSlider', 'noSlider', { name: name }, u.line,
                        fixOf('noSlider.fix', { name: name }, fixAddSlider(name, u.type, opts)));
                } else {
                    add('warning', 'noSlider', 'noSlider.type', { name: name, type: have }, u.line);
                }
            }
        });

        a.uniforms.forEach(function (u) {
            if (!u || typeof u.name !== 'string') { return; }
            var line = own(lineOf, u.name) ? lineOf[u.name] : 0;
            underscore(u.name, line);
            if (!reads[u.name] && !bases[u.name]) {
                add('info', 'unusedSlider', 'unusedSlider', { name: u.name }, line,
                    fixOf('unusedSlider.fix', { name: u.name }, fixDropSlider(u.name, opts)));
            }
        });

        var hasFragCoord = /\bin\s+(?:(?:highp|mediump|lowp)\s+)?vec2\s+v_fragCoord\b/.test(L.code);
        for (var i = 0; i < L.count; i++) {
            if (/\bgl_FragCoord\b/.test(L.bare(i))) {
                add('warning', 'fragCoord', 'fragCoord', {}, i + 1, hasFragCoord ? fixOf('fragCoord.fix', {}, fixFragCoord(opts)) : undefined);
            }
        }

        var scale = typeof a.renderScale === 'number' ? a.renderScale : 1;
        if (D.usesEvents && scale !== 1) {
            add('warning', 'eventsScale', 'eventsScale', { scale: util.fmt(scale) }, L.at(D.text.indexOf('@events')) + 1,
                fixOf('eventsScale.fix', {}, fixRenderScale()));
        }

        var hz = topHzOf(opts);
        var top = audioTopOf(D);
        if (top && Math.abs(top.value - hz) >= 0.05) {
            add('warning', 'audioTop', 'audioTop', { have: util.fmt(top.value, 1), want: util.fmt(hz, 1) }, top.line,
                fixOf('audioTop.fix', { want: util.fmt(hz, 1) }, fixAudioTop(hz, opts)));
        }

        var version = versionLineOf(D);
        if (version > 0) {
            add('info', 'versionLine', 'versionLine', { line: version + 1 }, version + 1, fixOf('versionLine.fix', {}, fixVersionLine()));
        }
        if (D.usesFeedback) { add('info', 'feedbackCost', 'feedbackCost', {}, lineOf[FEEDBACK]); }
        var lacks = opts.knows ? lacking(D, a, reads, lineOf, opts.knows) : [];
        if (lacks.length) {
            add('warning', 'oldRenderer', 'oldRenderer', {
                what: lacks.map(function (x) { return SM.t('doc.lint.oldRenderer.' + x.feature, { name: x.name }); }).join(', ')
            }, lacks[0].line);
        }

        return out.sort(function (x, y) { return LEVELS[x.level] - LEVELS[y.level] || x.line - y.line; });
    }

    // What would go wrong on the suit, worst first. Each entry says what and
    // why, and fix.apply(text, animation) gives the repaired {text, animation}.
    doc.lint = function (text, animation, opts) {
        try {
            var D = doc.parse(text);
            // a file that could not be read has nothing that can be said about it
            if (D.crash || !D._.L) { return unharmed([], D.crash); }
            return lintOf(D, copyAnimation(animation), opts || {});
        } catch (e) {
            return unharmed([], e);
        }
    };

    if (typeof module !== 'undefined' && module.exports) { module.exports = SM.doc; }
})(typeof window !== 'undefined' ? window : globalThis);
